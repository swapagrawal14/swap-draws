/* SwapDraws — annotate.js : hand-drawn marker annotations.
   Pure, seed-deterministic generators that return engine-format strokes:
     { pts: Float32Array[x,y,...], cum: Float32Array, len, start, color, width, alpha,
       wts?: Float32Array (per-point width multiplier, 0..1 — pressure taper) }
   The engine's paintStrokes() ignores `wts` (draws constant width), so these
   plug straight into a plan. SD.annotate.paint() honours the taper.
   Exposes window.SD.annotate. */
(function () {
  const SD = (window.SD = window.SD || {});
  const U = SD.util || {};

  const RED = '#D7263D';
  const YELLOW = '#FFE14D';
  const STEP = 3; // resample spacing in px

  /* ───────────── RNG + smooth noise ───────────── */
  function mulberry32(seed) {
    if (U.mulberry32) return U.mulberry32(seed);
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seedOf(s) {
    if (typeof s === 'number' && isFinite(s)) return (s * 2654435761) >>> 0;
    const str = String(s == null ? 'sd' : s);
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  /** low-frequency 1D noise: sum of 3 sines with random phase, range ≈ -1..1 */
  function noise(rnd) {
    const ph = [rnd() * 6.283, rnd() * 6.283, rnd() * 6.283];
    const fr = [1 + rnd() * 0.6, 2.3 + rnd() * 0.8, 4.7 + rnd() * 1.2];
    return (u) => (Math.sin(u * fr[0] * 6.283 + ph[0]) * 0.6 + Math.sin(u * fr[1] * 6.283 + ph[1]) * 0.3 + Math.sin(u * fr[2] * 6.283 + ph[2]) * 0.1);
  }
  const rr = (rnd, a, b) => a + (b - a) * rnd();

  /* ───────────── polyline helpers ───────────── */
  function resample(pts, step = STEP) {
    // pts: flat [x,y,...] → evenly spaced flat array
    const out = [pts[0], pts[1]];
    let carry = 0;
    for (let i = 2; i < pts.length; i += 2) {
      const x0 = pts[i - 2], y0 = pts[i - 1], x1 = pts[i], y1 = pts[i + 1];
      const d = Math.hypot(x1 - x0, y1 - y0);
      if (d === 0) continue;
      let pos = step - carry;
      while (pos <= d) { const k = pos / d; out.push(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k); pos += step; }
      carry = d - (pos - step);
    }
    const lx = pts[pts.length - 2], ly = pts[pts.length - 1];
    if (out[out.length - 2] !== lx || out[out.length - 1] !== ly) out.push(lx, ly);
    return out;
  }
  /** offset points along their normal by amp*noise(u) — gentle hand wobble */
  function wobble(pts, amp, rnd) {
    if (!amp) return pts;
    const n = pts.length / 2, f = noise(rnd), out = pts.slice();
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      let tx = pts[b * 2] - pts[a * 2], ty = pts[b * 2 + 1] - pts[a * 2 + 1];
      const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      const o = f(i / Math.max(1, n - 1)) * amp;
      out[i * 2] = pts[i * 2] - ty * o; out[i * 2 + 1] = pts[i * 2 + 1] + tx * o;
    }
    return out;
  }
  function cumOf(pts) {
    const n = pts.length / 2, cum = new Float32Array(n);
    let d = 0;
    for (let i = 1; i < n; i++) { d += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]); cum[i] = d; }
    return cum;
  }
  function quad(p0, c, p1, n) {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, m = 1 - t;
      out.push(m * m * p0[0] + 2 * m * t * c[0] + t * t * p1[0], m * m * p0[1] + 2 * m * t * c[1] + t * t * p1[1]);
    }
    return out;
  }
  function cubic(p0, c0, c1, p1, n) {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, m = 1 - t;
      out.push(m * m * m * p0[0] + 3 * m * m * t * c0[0] + 3 * m * t * t * c1[0] + t * t * t * p1[0],
        m * m * m * p0[1] + 3 * m * m * t * c0[1] + 3 * m * t * t * c1[1] + t * t * t * p1[1]);
    }
    return out;
  }

  /** build one engine stroke from raw points */
  function mk(raw, o, extra = {}) {
    const pts = resample(raw, extra.step || STEP);
    const n = pts.length / 2;
    const cum = cumOf(pts);
    const len = n > 1 ? cum[n - 1] : 0;
    // pressure taper: quick press-in, longer lift-off; ends never fully vanish
    const tin = extra.taperIn ?? 0.35, tout = extra.taperOut ?? 0.5;
    const inPx = Math.min(len * 0.18, (o.width || 6) * 2.2), outPx = Math.min(len * 0.3, (o.width || 6) * 4);
    const wts = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const d = cum[i];
      let w = 1;
      if (inPx > 0 && d < inPx) w = Math.min(w, 1 - tin * (1 - d / inPx) ** 2);
      if (outPx > 0 && len - d < outPx) w = Math.min(w, 1 - tout * (1 - (len - d) / outPx) ** 1.6);
      wts[i] = w;
    }
    return {
      pts: new Float32Array(pts), cum, len, start: 0, wts,
      color: extra.color || o.color, width: extra.width || o.width, alpha: extra.alpha ?? o.alpha ?? 1,
      kind: o.kind,
    };
  }
  /** assign cumulative `start` offsets; returns the same array with .totalLen */
  function finalize(strokes) {
    let t = 0;
    for (const s of strokes) { s.start = t; t += s.len; }
    strokes.totalLen = t;
    return strokes;
  }

  /* ───────────── option normalising ───────────── */
  function opts(p, kind, defColor, defWidth) {
    const seed = seedOf(p.seed ?? kind);
    return {
      kind,
      color: p.color || defColor || RED,
      width: p.width || defWidth || 6,
      alpha: p.alpha,
      rnd: mulberry32(seed ^ seedOf(kind)),
      wob: p.wobble ?? 1, // wobble multiplier (0 = perfectly clean)
    };
  }
  function boxOf(p) {
    const b = p.box || p.target || p;
    if (Array.isArray(b)) return { x: b[0], y: b[1], w: b[2], h: b[3] };
    return { x: +b.x || 0, y: +b.y || 0, w: +b.w || 100, h: +b.h || 60 };
  }
  const P = (v) => (Array.isArray(v) ? v : [v.x, v.y]);

  /* ═══════════════ generators ═══════════════ */

  /** arrow({from:[x,y], to:[x,y], curve?:-1..1 (bend, 0 straight; default 0.18), head?:px}) */
  function arrow(p = {}) {
    const o = opts(p, 'arrow');
    const r = o.rnd;
    const a = P(p.from || [0, 0]), b = P(p.to || [200, 0]);
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L, ny = dx / L;
    const bend = (p.curve ?? 0.18) * L * 0.5;
    const c = [a[0] + dx * rr(r, 0.42, 0.55) + nx * bend, a[1] + dy * rr(r, 0.42, 0.55) + ny * bend];
    // hand stops a hair short of the target (head covers the gap)
    const tip = [b[0] - dx / L * o.width * 0.3, b[1] - dy / L * o.width * 0.3];
    let shaft = quad(a, c, tip, Math.max(12, Math.round(L / 6)));
    shaft = wobble(resample(shaft), Math.min(2.2, L * 0.008) * o.wob, r);
    const n = shaft.length / 2;
    const ex = shaft[(n - 1) * 2], ey = shaft[(n - 1) * 2 + 1];
    const k = Math.max(0, n - 1 - Math.max(3, Math.round(12 / STEP)));
    const ang = Math.atan2(ey - shaft[k * 2 + 1], ex - shaft[k * 2]);
    const hs = p.head || Math.max(14, Math.min(46, L * 0.14 + o.width * 1.4));
    const spread = rr(r, 0.42, 0.5);
    const l1 = hs * rr(r, 0.92, 1.05), l2 = hs * rr(r, 0.85, 1.0);
    const B1 = [ex - Math.cos(ang - spread) * l1, ey - Math.sin(ang - spread) * l1];
    const B2 = [ex - Math.cos(ang + spread) * l2, ey - Math.sin(ang + spread) * l2];
    // head as one stroke: barb → tip → barb, slight bow on each side
    const bow = (pA, pB, s) => { const mx = (pA[0] + pB[0]) / 2, my = (pA[1] + pB[1]) / 2, ddx = pB[0] - pA[0], ddy = pB[1] - pA[1]; return [mx - ddy * s, my + ddx * s]; };
    const head = quad(B1, bow(B1, [ex, ey], 0.06), [ex, ey], 8).concat(quad([ex, ey], bow([ex, ey], B2, 0.06), B2, 8).slice(2));
    return finalize([mk(shaft, o), mk(head, o, { taperIn: 0.25, taperOut: 0.45 })]);
  }

  /** ring({box, pad?, overshoot?:radians (default ~0.5), tilt?}) — loose ellipse around a box */
  function ring(p = {}) {
    const o = opts(p, 'ring');
    const r = o.rnd, B = boxOf(p);
    const pad = p.pad ?? Math.max(8, o.width * 1.5);
    const cx = B.x + B.w / 2, cy = B.y + B.h / 2;
    // ellipse that clears the box corners: a superellipse-ish blend
    const rx = B.w / 2 * 1.12 + pad + B.h * 0.08, ry = B.h / 2 * 1.22 + pad + Math.min(B.w, 400) * 0.02;
    const tilt = p.tilt ?? rr(r, -0.05, 0.05);
    const a0 = rr(r, -2.3, -1.7); // start top-left-ish, like most right-handers
    const over = p.overshoot ?? rr(r, 0.38, 0.62);
    const sweep = Math.PI * 2 + over;
    const N = Math.max(48, Math.round((rx + ry) * Math.PI / 5));
    const f = noise(r);
    const drift = rr(r, 0.04, 0.07); // radius grows so the ends don't meet
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const raw = [];
    for (let i = 0; i <= N; i++) {
      const u = i / N, a = a0 + sweep * u;
      const m = 1 - drift / 2 + drift * u + f(u) * 0.018 * o.wob;
      const ex = Math.cos(a) * rx * m, ey = Math.sin(a) * ry * m;
      raw.push(cx + ex * ct - ey * st, cy + ex * st + ey * ct);
    }
    return finalize([mk(raw, o, { taperIn: 0.3, taperOut: 0.6 })]);
  }

  /** underline({x1,x2,y} | {box}, style:'straight'|'squiggle'|'double', gap?) */
  function underline(p = {}) {
    const o = opts(p, 'underline');
    const r = o.rnd;
    let x1, x2, y;
    if (p.box || p.target) { const B = boxOf(p); x1 = B.x; x2 = B.x + B.w; y = B.y + B.h + (p.gap ?? Math.max(6, o.width)); }
    else { x1 = p.x1 ?? 0; x2 = p.x2 ?? 200; y = p.y ?? 0; }
    const style = p.style || 'straight';
    const L = x2 - x1;
    const line = (yy, sx, ex, sag) => {
      const rise = rr(r, -0.025, 0.01) * L; // hands drift slightly upward
      const a = [sx - rr(r, 0.01, 0.04) * L, yy + rr(r, -1, 1)], b = [ex + rr(r, 0.0, 0.04) * L, yy + rise];
      const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + sag];
      return wobble(resample(quad(a, c, b, 24)), 1.1 * o.wob, r);
    };
    const out = [];
    if (style === 'squiggle') {
      const wl = p.wavelength || Math.max(18, o.width * 4), amp = p.amplitude || Math.max(3.5, o.width * 0.8);
      const raw = [], rise = rr(r, -0.02, 0.008) * L, f = noise(r);
      for (let x = x1; x <= x2 + 0.01; x += 2) {
        const u = (x - x1) / L;
        raw.push(x, y + rise * u + Math.sin((x - x1) / wl * Math.PI * 2) * amp * (0.85 + 0.25 * f(u)));
      }
      out.push(mk(raw, o));
    } else {
      out.push(mk(line(y, x1, x2, rr(r, 0.5, 2.5)), o));
      if (style === 'double') {
        const g = p.spacing || Math.max(7, o.width * 1.6);
        out.push(mk(line(y + g, x1 + L * rr(r, 0.06, 0.14), x2 - L * rr(r, 0.0, 0.08), rr(r, 0.5, 2)), o));
      }
    }
    return finalize(out);
  }

  /** highlight({box, lines?:n, color? (default yellow), alpha? (0.38)}) — wide translucent sweep(s) */
  function highlight(p = {}) {
    const o = opts(p, 'highlight', YELLOW);
    const r = o.rnd, B = boxOf(p);
    const lines = Math.max(1, p.lines || 1);
    const lh = B.h / lines;
    const w = p.width || lh * 0.86;
    const out = [];
    for (let i = 0; i < lines; i++) {
      const yc = B.y + lh * (i + 0.5);
      const a = [B.x - rr(r, 2, 8), yc + rr(r, -1.5, 2)], b = [B.x + B.w + rr(r, 0, 8), yc + rr(r, -4, 1)];
      const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + rr(r, -1.5, 2)];
      const raw = wobble(resample(quad(a, c, b, 20)), 0.8 * o.wob, r);
      out.push(mk(raw, o, { width: w, alpha: p.alpha ?? 0.38, taperIn: 0.08, taperOut: 0.12 }));
    }
    finalize(out);
    out.forEach((s) => (s.highlight = true));
    return out;
  }

  /** tick({x,y,size}) — x,y = centre; one stroke: short dip then long flick */
  function tick(p = {}) {
    const o = opts(p, 'tick');
    const r = o.rnd;
    const s = p.size || 60, x = p.x ?? 0, y = p.y ?? 0;
    const A = [x - s * 0.42, y + s * 0.02 + rr(r, -2, 2)];
    const Bt = [x - s * 0.1 + rr(r, -2, 2), y + s * 0.36];
    const C = [x + s * 0.48 + rr(r, -3, 3), y - s * 0.46 + rr(r, -3, 3)];
    const raw = quad(A, [A[0] + s * 0.12, Bt[1] - s * 0.05], Bt, 8).concat(
      quad(Bt, [x + s * 0.12, y - s * 0.02], C, 14).slice(2));
    return finalize([mk(wobble(resample(raw), 0.6 * o.wob, r), o, { taperIn: 0.2, taperOut: 0.7 })]);
  }

  /** cross({x,y,size} | {box}) — two strokes, top-left→bottom-right then top-right→bottom-left */
  function cross(p = {}) {
    const o = opts(p, 'cross');
    const r = o.rnd;
    let x, y, sw, sh;
    if (p.box || p.target) { const B = boxOf(p); x = B.x + B.w / 2; y = B.y + B.h / 2; sw = B.w; sh = B.h; }
    else { x = p.x ?? 0; y = p.y ?? 0; sw = sh = p.size || 60; }
    const hw = sw / 2, hh = sh / 2;
    const seg = (a, b) => { const c = [(a[0] + b[0]) / 2 + rr(r, -0.04, 0.04) * sw, (a[1] + b[1]) / 2 + rr(r, -0.04, 0.04) * sh]; return wobble(resample(quad(a, c, b, 16)), 0.9 * o.wob, r); };
    const j = () => rr(r, -0.06, 0.06);
    return finalize([
      mk(seg([x - hw * (1 + j()), y - hh * (1 + j())], [x + hw * (1 + j()), y + hh * (1 + j())]), o),
      mk(seg([x + hw * (1 + j()), y - hh * (1 + j())], [x - hw * (1 + j()), y + hh * (1 + j())]), o),
    ]);
  }

  /** bracket({box, side:'left'|'right'|'top'|'bottom', style:'curly'|'square', gap?, depth?}) */
  function bracket(p = {}) {
    const o = opts(p, 'bracket');
    const r = o.rnd, B = boxOf(p);
    const side = p.side || 'right', style = p.style || 'curly';
    const gap = p.gap ?? Math.max(8, o.width * 1.5);
    const vert = side === 'left' || side === 'right';
    const span = vert ? B.h : B.w;
    const dep = p.depth || Math.max(14, Math.min(40, span * 0.09));
    const sgn = side === 'left' || side === 'top' ? -1 : 1;
    // build in local frame: u along span (0..span), v outward
    const loc = [];
    if (style === 'square') {
      const pts = [[dep * 0.1, -2], [dep, rr(r, -1, 2)], [dep + rr(r, -1, 1), span + rr(r, -2, 1)], [0, span + 2]];
      let raw = [];
      for (let i = 0; i < 3; i++) raw = raw.concat(quad([pts[i][0], pts[i][1]], [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2], [pts[i + 1][0], pts[i + 1][1]], 8).slice(i ? 2 : 0));
      loc.push(...raw);
    } else {
      const m = span / 2, d = dep;
      const segs = [
        [[0, 0], [d * 0.55, 0], [d * 0.5, m * 0.15], [d * 0.5, m * 0.6]],
        [[d * 0.5, m * 0.6], [d * 0.5, m * 0.9], [d * 0.7, m], [d, m]],
        [[d, m], [d * 0.7, m], [d * 0.5, m * 1.1], [d * 0.5, m * 1.4]],
        [[d * 0.5, m * 1.4], [d * 0.5, m * 1.85], [d * 0.55, span], [0, span]],
      ];
      segs.forEach((s, i) => loc.push(...cubic(s[0], s[1], s[2], s[3], 12).slice(i ? 2 : 0)));
    }
    const raw = [];
    for (let i = 0; i < loc.length; i += 2) {
      const v = loc[i] * sgn, u = loc[i + 1];
      if (vert) raw.push((sgn > 0 ? B.x + B.w + gap : B.x - gap) + v, B.y + u);
      else raw.push(B.x + u, (sgn > 0 ? B.y + B.h + gap : B.y - gap) + v);
    }
    return finalize([mk(wobble(resample(raw), 0.7 * o.wob, r), o, { taperIn: 0.3, taperOut: 0.55 })]);
  }

  /** box({box, pad?}) — rough rectangle in one stroke, overshooting at corners and close */
  function box(p = {}) {
    const o = opts(p, 'box');
    const r = o.rnd, B = boxOf(p);
    const pad = p.pad ?? Math.max(8, o.width * 1.5);
    const x0 = B.x - pad, y0 = B.y - pad, x1 = B.x + B.w + pad, y1 = B.y + B.h + pad;
    const j = (s) => rr(r, -s, s);
    const c = [[x0 + j(3), y0 + j(3)], [x1 + j(3), y0 + j(4)], [x1 + j(4), y1 + j(3)], [x0 + j(3), y1 + j(4)]];
    let raw = [];
    const W = x1 - x0, H = y1 - y0;
    for (let i = 0; i < 4; i++) {
      const a = c[i], b = c[(i + 1) % 4];
      const mid = [(a[0] + b[0]) / 2 + j(1.5), (a[1] + b[1]) / 2 + j(1.5)];
      raw = raw.concat(quad(a, mid, b, 14).slice(i ? 2 : 0));
    }
    // overshoot past the start corner along the top edge
    const ov = Math.min(W * 0.12, 26) + rr(r, 0, 8);
    raw.push(c[0][0] + ov, c[0][1] + j(2) - 1.5);
    void H;
    return finalize([mk(wobble(resample(raw), 0.9 * o.wob, r), o, { taperIn: 0.3, taperOut: 0.6 })]);
  }

  const GEN = { arrow, ring, circle: ring, ellipse: ring, underline, highlight, highlighter: highlight, tick, check: tick, cross, bracket, box, rect: box };

  /** build(spec) — dispatch on spec.kind; returns finalized strokes (array with .totalLen) */
  function build(spec = {}) {
    const g = GEN[spec.kind || spec.type];
    if (!g) throw new Error('annotate: unknown kind ' + (spec.kind || spec.type));
    return g(spec);
  }
  /** build a list of specs into one combined plan, in order */
  function buildAll(specs) {
    const all = [];
    for (const s of specs || []) all.push(...build(s));
    return finalize(all);
  }

  /** bounding box of strokes incl. half stroke width */
  function bounds(strokes) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of strokes) {
      const hw = (s.width || 6) / 2;
      for (let i = 0; i < s.pts.length; i += 2) {
        x0 = Math.min(x0, s.pts[i] - hw); x1 = Math.max(x1, s.pts[i] + hw);
        y0 = Math.min(y0, s.pts[i + 1] - hw); y1 = Math.max(y1, s.pts[i + 1] + hw);
      }
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  /** shift strokes by -dx,-dy (e.g. to make them layer-local); returns new array */
  function translate(strokes, dx, dy) {
    const out = strokes.map((s) => {
      const pts = new Float32Array(s.pts.length);
      for (let i = 0; i < pts.length; i += 2) { pts[i] = s.pts[i] + dx; pts[i + 1] = s.pts[i + 1] + dy; }
      return Object.assign({}, s, { pts });
    });
    out.totalLen = strokes.totalLen;
    return out;
  }
  /** JSON-safe form for layer.drawing.strokes ({pts:[...], color, width, alpha}) */
  function toDrawing(strokes) {
    return strokes.map((s) => ({ pts: Array.from(s.pts, (v) => Math.round(v * 10) / 10), color: s.color, width: s.width, alpha: s.alpha ?? 1 }));
  }

  /* ───────────── painter (honours taper + translucent strokes) ───────────── */
  let scratch = null;
  function bisect(cum, v) { let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < v) lo = m + 1; else hi = m; } return lo; }

  function strokePart(ctx, s, upTo) {
    const pts = s.pts, n = s.cum.length;
    const iEnd = Math.min(n - 1, bisect(s.cum, upTo));
    if (iEnd < 1) { // just a dot
      ctx.beginPath(); ctx.arc(pts[0], pts[1], s.width * (s.wts ? s.wts[0] : 1) / 2, 0, 6.283); ctx.fill(); return;
    }
    if (!s.wts || s.highlight) {
      ctx.lineWidth = s.width;
      ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
      for (let i = 1; i <= iEnd; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
      ctx.stroke(); return;
    }
    // variable width: short overlapping segments grouped in width bands
    let i = 0;
    while (i < iEnd) {
      const w = s.wts[i];
      let j = i + 1;
      while (j < iEnd && Math.abs(s.wts[j] - w) < 0.04) j++;
      ctx.lineWidth = s.width * (w + s.wts[j]) / 2;
      ctx.beginPath(); ctx.moveTo(pts[i * 2], pts[i * 2 + 1]);
      for (let k = i + 1; k <= j; k++) ctx.lineTo(pts[k * 2], pts[k * 2 + 1]);
      ctx.stroke();
      i = j;
    }
  }

  /** paint(ctx, strokes, dist?) — draw strokes up to `dist` px of total length (default: all).
      Returns the pen head {x,y,angle} or null when complete. */
  function paint(ctx, strokes, dist) {
    const total = strokes.totalLen ?? strokes.reduce((a, s) => a + s.len, 0);
    if (dist == null) dist = total;
    let head = null;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const s of strokes) {
      if (s.start >= dist) break;
      const upTo = Math.min(s.len, dist - s.start);
      const a = s.alpha ?? 1;
      if (a < 1) {
        // render opaque on scratch, composite once → no darker overlaps
        const cw = ctx.canvas.width, ch = ctx.canvas.height;
        if (!scratch || scratch.width !== cw || scratch.height !== ch) { scratch = document.createElement('canvas'); scratch.width = cw; scratch.height = ch; }
        const sc = scratch.getContext('2d');
        sc.setTransform(1, 0, 0, 1, 0, 0); sc.clearRect(0, 0, cw, ch);
        sc.setTransform(ctx.getTransform());
        sc.lineCap = 'round'; sc.lineJoin = 'round';
        sc.strokeStyle = sc.fillStyle = s.color;
        strokePart(sc, s, upTo);
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha *= a;
        if (s.highlight) ctx.globalCompositeOperation = 'multiply';
        ctx.drawImage(scratch, 0, 0); ctx.restore();
      } else {
        ctx.strokeStyle = ctx.fillStyle = s.color;
        strokePart(ctx, s, upTo);
      }
      if (upTo < s.len) {
        const i = Math.min(s.cum.length - 1, bisect(s.cum, upTo)), i0 = Math.max(0, i - 2);
        head = { x: s.pts[i * 2], y: s.pts[i * 2 + 1], angle: Math.atan2(s.pts[i * 2 + 1] - s.pts[i0 * 2 + 1], s.pts[i * 2] - s.pts[i0 * 2]) };
      }
    }
    ctx.restore();
    return head;
  }

  SD.annotate = {
    RED, YELLOW,
    arrow, ring, underline, highlight, tick, cross, bracket, box,
    build, buildAll, finalize, bounds, translate, toDrawing, paint,
    kinds: Object.keys(GEN),
  };
})();
