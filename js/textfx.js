/* SwapDraws — textfx.js : text animation engine (v3).
   Every function here is a pure function of progress p (0..1), so preview, scrubbing and export stay frame-exact.
     handwrite   real stroke-by-stroke handwriting: each glyph is thinned to its centre line, split into strokes,
                 ordered like a writer (top-left first, nearest next), and drawn with a round nib that reveals the
                 exact glyph pixels. Pen speed eases in and out of every stroke, the pen lifts between strokes, pauses
                 between words. Returns the nib position so the hand follows it.
     writeon     ragged ink edge running left→right line by line (the hand rides the edge)
     wordpop     words pop in one by one with overshoot
     wordslide   words slide up into place one by one
     scalein     the whole line slams in and settles with a small squash
     maskwipe    an accent bar sweeps across and leaves the text behind
   Plus the highlighter band ("sweep" accent): a rough raster marker swipe drawn behind the text.
   Raster only (canvas fillText + masks), no SVG. By Dr. Swapnil Agrawal. */
(function () {
  const SD = (window.SD = window.SD || {});
  const U = SD.util;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sstep = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const easeOutBack = (x) => { x = clamp(x, 0, 1); const c = 1.6; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };

  /* ── segmentation: grapheme clusters for Latin, whole words for complex scripts (Devanagari keeps its shaping) ── */
  const COMPLEX = /[\u0900-\u0DFF\u0E00-\u0FFF\u1000-\u109F\u0600-\u06FF]/;
  let seg = null;
  try { seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' }); } catch (e) { seg = null; }
  function units(line) {
    if (COMPLEX.test(line)) return line.split(/( )/).filter((s) => s.length);
    if (seg) return Array.from(seg.segment(line), (s) => s.segment);
    return Array.from(line);
  }

  /* ── glyph centre-line strokes ── */
  function unitStrokes(ch, fontStr, size, color) {
    const m = U.makeCanvas(8, 8).getContext('2d'); m.font = fontStr;
    const mt = m.measureText(ch);
    const pad = Math.ceil(size * 0.12) + 4;
    const left = Math.ceil(mt.actualBoundingBoxLeft || 0), right = Math.ceil(mt.actualBoundingBoxRight || mt.width);
    const asc = Math.ceil(mt.actualBoundingBoxAscent || size * 0.8), desc = Math.ceil(mt.actualBoundingBoxDescent || size * 0.2);
    const cw = left + right + pad * 2, chh = asc + desc + pad * 2;
    // full-res glyph (for the per-glyph completion stamp)
    const full = U.makeCanvas(Math.max(2, cw), Math.max(2, chh)); const fx = full.getContext('2d');
    fx.font = fontStr; fx.fillStyle = '#fff'; fx.textBaseline = 'alphabetic'; fx.fillText(ch, pad + left, pad + asc);
    // detection scale: glyph about 96 px tall
    const ds = Math.min(1, 96 / Math.max(1, asc + desc));
    const w = Math.max(4, Math.round(cw * ds)), h = Math.max(4, Math.round(chh * ds));
    const dc = U.makeCanvas(w, h), dx = dc.getContext('2d', { willReadFrequently: true });
    dx.scale(ds, ds); dx.drawImage(full, 0, 0);
    const d = dx.getImageData(0, 0, w, h).data;
    const mask = new Uint8Array(w * h); let area = 0;
    for (let i = 0; i < w * h; i++) if (d[i * 4 + 3] > 110) { mask[i] = 1; area++; }
    const out = { ox: -(pad + left), oy: -(pad + asc), full, strokes: [], sw: Math.max(2, size * 0.08) };
    if (!area) return out;
    const sk = SD.ink.skeletonize(mask, w, h, 60);
    let skN = 0; for (let i = 0; i < w * h; i++) if (sk[i]) skN++;
    out.sw = clamp((area / Math.max(1, skN)) / ds, 1.5, size * 0.4);
    const { segs } = SD.prodraw.skeletonStrokes(sk, w, h);
    let chains = SD.prodraw.buildStrokes(segs, w, 'rows', 0).map((c) => c.pts.map((p) => [(p[0] + 0.5) / ds, (p[1] + 0.5) / ds]));
    const len = (pts) => { let L = 0; for (let k = 1; k < pts.length; k++) L += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]); return L; };
    const minL = out.sw * 0.6;
    const big = chains.filter((c) => len(c) >= minL);
    if (big.length) chains = big.concat(chains.filter((c) => len(c) < minL && !big.some((b) => near(b, c[0], out.sw * 1.5))));
    else chains = chains.slice(0, 1);
    // writer's order: natural start (top, then left) of each stroke, nearest next from the pen
    const natural = (c) => { const a = c[0], b = c[c.length - 1]; const ka = a[1] + a[0] * 0.55, kb = b[1] + b[0] * 0.55; return kb < ka - 2 ? c.slice().reverse() : c; };
    chains = chains.map(natural);
    const ordered = []; let pen = [0, 0]; const pool = chains.slice();
    while (pool.length) {
      let bi = 0, bc = Infinity;
      for (let i = 0; i < pool.length; i++) { const s = pool[i][0]; const cst = Math.hypot(s[0] - pen[0], s[1] - pen[1]) * 0.7 + s[1] * 0.5 + s[0] * 0.25; if (cst < bc) { bc = cst; bi = i; } }
      const c = pool.splice(bi, 1)[0]; ordered.push(c); pen = c[c.length - 1];
    }
    out.strokes = ordered.map((c) => smooth(c)).map((pts) => { const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1])); return { pts, cum, len: cum[cum.length - 1] }; });
    return out;
  }
  function near(chain, p, r) { for (const q of chain) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < r) return true; return false; }
  function smooth(pts) { // kill the pixel staircase, keep the ends
    if (pts.length < 5) return pts;
    const o = [pts[0]];
    for (let k = 1; k < pts.length - 1; k++) { const a = pts[Math.max(0, k - 2)], b = pts[k - 1], c = pts[k], d = pts[k + 1], e = pts[Math.min(pts.length - 1, k + 2)]; o.push([(a[0] + b[0] + c[0] * 2 + d[0] + e[0]) / 6, (a[1] + b[1] + c[1] * 2 + d[1] + e[1]) / 6]); }
    o.push(pts[pts.length - 1]); return o;
  }

  /* ── handwriting plan ── */
  function buildHandwrite(layer, L) {
    const t = layer.text, size = t.size;
    const speed = size * (layer.text.penSpeed || 30);               // nib speed in px/s at natural pace
    const items = []; let glyphs = 0;
    let prevEnd = null;
    for (const U0 of L.units) {
      if (/^\s+$/.test(U0.s)) continue;
      const G = unitStrokes(U0.s, L.fontStr, size);
      const gx = U0.x, gy = U0.baseY;
      if (!G.strokes.length) continue;
      const brush = clamp(G.sw * 1.55 + 2, 3, size * 0.55);
      G.strokes.forEach((s, si) => {
        const pts = s.pts.map((p) => [p[0] + gx + G.ox, p[1] + gy + G.oy]);
        if (prevEnd) {
          const dd = Math.hypot(pts[0][0] - prevEnd[0], pts[0][1] - prevEnd[1]);
          let wgt = 0.022 + dd / (size * 45);
          if (si === 0) wgt += U0.wordStart ? (U0.lineStart ? 0.22 : 0.1) : 0.012;
          items.push({ kind: 'move', A: prevEnd, B: pts[0], wgt });
        }
        items.push({ kind: 'ink', pts, cum: s.cum, len: s.len, brush, wgt: 0.018 + Math.max(s.len, 2) / speed, g: glyphs, last: si === G.strokes.length - 1, glyph: G.full, gox: gx + G.ox, goy: gy + G.oy });
        prevEnd = pts[pts.length - 1];
      });
      glyphs++;
    }
    let tw = 0; for (const it of items) tw += it.wgt;
    // each finished glyph's leftover pixels (serif tips, hairline corners the nib missed) fade in over ~0.2 s
    // instead of popping; the ink plan ends early enough that the last glyph's fade completes by q = 1
    const fade = clamp(0.2 / Math.max(0.2, tw + 0.2), 0, 0.12), span = 1 - fade;
    let c = 0; for (const it of items) { it.c0 = c / Math.max(1e-9, tw) * span; c += it.wgt; it.c1 = c / Math.max(1e-9, tw) * span; }
    const stamps = []; items.forEach((it, k) => { if (it.kind === 'ink' && it.last) stamps.push(k); });
    return { kind: 'handwrite', items, stamps, fade, natural: tw, w: L.w, h: L.h, mask: null, mctx: null, done: -1, part: 0, buf: null, stampN: 0 };
  }
  function findItem(P, q) { const it = P.items; let lo = 0, hi = it.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (it[m].c1 < q) lo = m + 1; else hi = m; } return lo; }
  const nib = (u) => 0.2 * u + 0.8 * sstep(u); // eases in and out of each stroke, never stops dead
  function pointAt(it, d) {
    if (it.pts.length < 2) return [it.pts[0][0], it.pts[0][1], 1];
    const cum = it.cum; let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < d) lo = m + 1; else hi = m; }
    const k = Math.max(1, lo), a = it.pts[k - 1], b = it.pts[k], seg = cum[k] - cum[k - 1] || 1, f = clamp((d - cum[k - 1]) / seg, 0, 1);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, k];
  }
  function inkSegment(ctx, it, d0, d1) {
    ctx.lineWidth = it.brush; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (it.len < 1.5) { ctx.beginPath(); ctx.arc(it.pts[0][0], it.pts[0][1], it.brush / 2, 0, Math.PI * 2); ctx.fill(); return; }
    const a = pointAt(it, d0), b = pointAt(it, d1);
    if (it.pts.length < 2) { ctx.beginPath(); ctx.arc(a[0], a[1], it.brush / 2, 0, Math.PI * 2); ctx.fill(); return; }
    ctx.beginPath(); ctx.moveTo(a[0], a[1]);
    for (let k = a[2]; k < b[2]; k++) ctx.lineTo(it.pts[k][0], it.pts[k][1]);
    ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  function renderHandwrite(P, content, q, ctx) {
    if (q >= 1 || !P.items.length) { ctx.drawImage(content, 0, 0); return null; }
    if (q <= 0) return null;
    if (!P.mask) { P.mask = U.makeCanvas(P.w, P.h); P.mctx = P.mask.getContext('2d'); P.buf = U.makeCanvas(P.w, P.h); P.bctx = P.buf.getContext('2d'); }
    const m = P.mctx; m.fillStyle = '#fff'; m.strokeStyle = '#fff';
    const idx = findItem(P, q), cur = P.items[idx];
    const u = clamp((q - cur.c0) / Math.max(1e-9, cur.c1 - cur.c0), 0, 1);
    const curD = cur.kind === 'ink' ? nib(u) * cur.len : 0;
    // scrubbed back → repaint from scratch
    const fin = (k) => k < idx || q >= P.items[k].c1;
    const stampAt = (k) => clamp((q - P.items[k].c1) / Math.max(1e-9, P.fade), 0, 1); // 0..1 fade of a finished glyph
    if (idx <= P.done || (P.partIdx === idx && curD < P.part - 0.01) || (P.stampN > 0 && stampAt(P.stamps[P.stampN - 1]) < 1)) { m.clearRect(0, 0, P.w, P.h); P.done = -1; P.part = 0; P.partIdx = -1; P.stampN = 0; }
    for (let k = P.done + 1; k < idx; k++) { // finish everything before the current item
      const it = P.items[k];
      if (it.kind === 'ink') inkSegment(m, it, P.partIdx === k ? P.part : 0, it.len);
      P.done = k; P.part = 0; P.partIdx = -1;
    }
    while (P.stampN < P.stamps.length && fin(P.stamps[P.stampN]) && stampAt(P.stamps[P.stampN]) >= 1) { // fully faded in → bake into the mask
      const it = P.items[P.stamps[P.stampN++]]; m.drawImage(it.glyph, it.gox, it.goy);
    }
    let tip = null;
    if (cur.kind === 'ink') {
      const from = P.partIdx === idx ? P.part : 0;
      if (curD > from) inkSegment(m, cur, from, curD);
      P.part = Math.max(from, curD); P.partIdx = idx;
      const pt = pointAt(cur, curD); tip = { x: pt[0], y: pt[1], down: true, lift: 0 };
    } else {
      const e = sstep(u); tip = { x: cur.A[0] + (cur.B[0] - cur.A[0]) * e, y: cur.A[1] + (cur.B[1] - cur.A[1]) * e - Math.sin(Math.PI * u) * 3, down: false, lift: Math.sin(Math.PI * u) * 0.5 };
    }
    const b = P.bctx; b.globalCompositeOperation = 'source-over'; b.clearRect(0, 0, P.w, P.h);
    let msk = P.mask;
    for (let n = P.stampN; n < P.stamps.length && fin(P.stamps[n]); n++) { // glyphs still fading in
      const a = sstep(stampAt(P.stamps[n])); if (a <= 0) continue;
      if (msk === P.mask) { if (!P.mask2) { P.mask2 = U.makeCanvas(P.w, P.h); P.m2ctx = P.mask2.getContext('2d'); } P.m2ctx.clearRect(0, 0, P.w, P.h); P.m2ctx.drawImage(P.mask, 0, 0); msk = P.mask2; }
      const it = P.items[P.stamps[n]]; P.m2ctx.globalAlpha = a; P.m2ctx.drawImage(it.glyph, it.gox, it.goy); P.m2ctx.globalAlpha = 1;
    }
    b.drawImage(content, 0, 0); b.globalCompositeOperation = 'destination-in'; b.drawImage(msk, 0, 0); b.globalCompositeOperation = 'source-over';
    ctx.drawImage(P.buf, 0, 0);
    return tip;
  }
  function tipHandwrite(P, q) {
    if (q <= 0 || q >= 1 || !P.items.length) return null;
    const cur = P.items[findItem(P, q)], u = clamp((q - cur.c0) / Math.max(1e-9, cur.c1 - cur.c0), 0, 1);
    if (cur.kind === 'ink') { const pt = pointAt(cur, nib(u) * cur.len); return { x: pt[0], y: pt[1], down: true, lift: 0 }; }
    const e = sstep(u); return { x: cur.A[0] + (cur.B[0] - cur.A[0]) * e, y: cur.A[1] + (cur.B[1] - cur.A[1]) * e - Math.sin(Math.PI * u) * 3, down: false, lift: Math.sin(Math.PI * u) * 0.5 };
  }

  /* ── write-on: ragged ink edge, line by line ── */
  function lineSpans(L) {
    const spans = [];
    for (const ln of L.laid) { if (!ln.units.length) continue; const x0 = ln.units[0].x, last = ln.units[ln.units.length - 1]; spans.push({ x0, x1: last.x + last.w, y: ln.baseY, li: ln.li }); }
    let tot = 0; for (const s of spans) tot += s.x1 - s.x0 + 40;
    let c = 0; for (const s of spans) { s.c0 = c / Math.max(1, tot); c += s.x1 - s.x0 + 40; s.c1 = c / Math.max(1, tot); }
    return spans;
  }
  function renderWriteOn(layer, L, content, p, ctx, P) {
    if (p >= 1) { ctx.drawImage(content, 0, 0); return null; }
    if (!P.spans) P.spans = lineSpans(L);
    if (!P.mask) { P.mask = U.makeCanvas(L.w, L.h); P.mctx = P.mask.getContext('2d'); P.buf = U.makeCanvas(L.w, L.h); P.bctx = P.buf.getContext('2d'); }
    const size = layer.text.size, soft = Math.max(8, size * 0.22), m = P.mctx;
    m.clearRect(0, 0, L.w, L.h);
    let tip = null;
    const rnd = U.mulberry32(U.hashStr(layer.id || 'w'));
    const jag = []; for (let k = 0; k < 64; k++) jag.push(rnd() - 0.5);
    for (const s of P.spans) {
      const u = clamp((p - s.c0) / Math.max(1e-9, s.c1 - s.c0), 0, 1);
      if (u <= 0) break;
      const top = s.y - size * 1.05, bot = s.y + size * 0.4, w = s.x1 - s.x0;
      const edge = s.x0 - soft + u * (w + soft * 2);
      for (let y = Math.max(0, top); y < Math.min(L.h, bot); y += 2) {
        const f = (y - top) / (bot - top) * 7, k = Math.floor(f), fr = f - k;
        const j = (jag[k % 64] * (1 - fr) + jag[(k + 1) % 64] * fr) * size * 0.16;
        const e = u >= 1 ? L.w : edge + j;
        m.fillStyle = '#fff'; m.fillRect(0, y, Math.max(0, e - soft), 2);
        for (let a = 0; a < 4; a++) { m.globalAlpha = 1 - (a + 1) / 5; m.fillRect(e - soft + a * soft / 4, y, soft / 4 + 0.5, 2); }
        m.globalAlpha = 1;
      }
      if (u < 1) tip = { x: clamp(edge, s.x0, s.x1), y: s.y - size * 0.32 + Math.sin(edge * 0.09) * size * 0.12, down: true, lift: 0 };
    }
    const b = P.bctx; b.globalCompositeOperation = 'source-over'; b.clearRect(0, 0, L.w, L.h);
    b.drawImage(content, 0, 0); b.globalCompositeOperation = 'destination-in'; b.drawImage(P.mask, 0, 0); b.globalCompositeOperation = 'source-over';
    ctx.drawImage(P.buf, 0, 0);
    return tip;
  }
  function tipWriteOn(layer, L, p, P) {
    if (p <= 0 || p >= 1) return null;
    if (!P.spans) P.spans = lineSpans(L);
    const size = layer.text.size, soft = Math.max(8, size * 0.22);
    for (const s of P.spans) { const u = clamp((p - s.c0) / Math.max(1e-9, s.c1 - s.c0), 0, 1); if (u > 0 && u < 1) { const edge = s.x0 - soft + u * (s.x1 - s.x0 + soft * 2); return { x: clamp(edge, s.x0, s.x1), y: s.y - size * 0.32 + Math.sin(edge * 0.09) * size * 0.12, down: true, lift: 0 }; } }
    return null;
  }

  /* ── word-based kinetic styles ── */
  function words(L) {
    const out = [];
    for (const ln of L.laid) {
      let cur = null;
      for (const u of ln.units) {
        if (/^\s+$/.test(u.s)) { cur = null; continue; }
        if (!cur) { cur = { units: [], x0: u.x, x1: u.x + u.w, y: ln.baseY }; out.push(cur); }
        cur.units.push(u); cur.x1 = u.x + u.w;
      }
    }
    return out;
  }
  function drawWord(ctx, layer, L, w) { ctx.font = L.fontStr; ctx.fillStyle = layer.text.color; ctx.textBaseline = 'alphabetic'; for (const u of w.units) ctx.fillText(u.s, u.x, u.baseY); }
  function renderWords(kind, layer, L, content, p, ctx, P) {
    if (p >= 1) { ctx.drawImage(content, 0, 0); return; }
    const W = P.words || (P.words = words(L)); const n = Math.max(1, W.length), size = layer.text.size;
    const span = kind === 'wordpop' ? 0.32 : 0.4, step = (1 - span) / Math.max(1, n - 1);
    W.forEach((w, k) => {
      const v = clamp((p - (n > 1 ? k * step : 0)) / span, 0, 1);
      if (v <= 0) return;
      const cx = (w.x0 + w.x1) / 2, cy = w.y - size * 0.35;
      ctx.save(); ctx.globalAlpha *= clamp(v * 3, 0, 1);
      if (kind === 'wordpop') { const s = v < 0.55 ? 0.35 + 0.8 * sstep(v / 0.55) : 1.15 - 0.15 * sstep((v - 0.55) / 0.45); ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-cx, -cy); }
      else { ctx.translate(0, (1 - easeOutBack(v)) * size * 0.55); }
      drawWord(ctx, layer, L, w); ctx.restore();
    });
  }
  function renderScaleIn(layer, L, content, p, ctx) {
    if (p >= 1) { ctx.drawImage(content, 0, 0); return; }
    let sx, sy;
    if (p < 0.45) { const v = p / 0.45; sx = sy = 1.7 - 0.7 * v * v; }
    else { const v = (p - 0.45) / 0.55, k = 1 - 0.07 * Math.exp(-v * 4.5) * Math.cos(v * 9.5); sy = k; sx = 2 - k; }
    ctx.save(); ctx.globalAlpha *= clamp(p * 5, 0, 1);
    ctx.translate(L.w / 2, L.h / 2); ctx.scale(sx, sy); ctx.drawImage(content, -L.w / 2, -L.h / 2); ctx.restore();
  }
  function renderMaskWipe(layer, L, content, p, ctx, accent) {
    if (p >= 1) { ctx.drawImage(content, 0, 0); return; }
    const W = L.w, H = L.h;
    const e1 = sstep(clamp(p / 0.5, 0, 1)) * W, e2 = sstep(clamp((p - 0.45) / 0.55, 0, 1)) * W;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, e2, H); ctx.clip(); ctx.drawImage(content, 0, 0); ctx.restore();
    if (e1 > e2) { ctx.fillStyle = accent || layer.text.color; const y0 = L.pad * 0.6, hh = H - L.pad * 1.2; ctx.fillRect(e2, y0, e1 - e2, hh); }
  }

  /* ── highlighter band (rough raster marker swipe) ── */
  function buildBand(layer, L, color, alpha) {
    const size = layer.text.size, rows = [];
    for (const ln of L.laid) {
      if (!ln.units.length) continue;
      const x0 = ln.units[0].x - size * 0.12, last = ln.units[ln.units.length - 1], x1 = last.x + last.w + size * 0.12;
      const y0 = ln.baseY - size * 0.42, y1 = ln.baseY + size * 0.1;
      rows.push({ x0, x1, y0, y1 });
    }
    let tot = 0; for (const r of rows) tot += r.x1 - r.x0; let c = 0;
    const rnd = U.mulberry32(U.hashStr((layer.id || '') + 'band'));
    for (const r of rows) {
      r.c0 = c / Math.max(1, tot); c += r.x1 - r.x0; r.c1 = c / Math.max(1, tot);
      const w = Math.max(2, Math.ceil(r.x1 - r.x0)), h = Math.max(2, Math.ceil(r.y1 - r.y0) + 8);
      const cv = U.makeCanvas(w, h), x = cv.getContext('2d'); const id = x.createImageData(w, h), d = id.data;
      const rgb = U.hexToRgb(color);
      const knots = (n) => { const a = []; for (let k = 0; k <= n; k++) a.push(rnd() - 0.5); return a; };
      const kt = knots(10), kb = knots(10), rowN = []; for (let y = 0; y < h; y++) rowN.push(0.86 + 0.14 * rnd());
      const at = (arr, f) => { const k = Math.min(arr.length - 2, Math.floor(f * (arr.length - 1))), fr = f * (arr.length - 1) - k; return arr[k] * (1 - fr) + arr[k + 1] * fr; };
      for (let xx = 0; xx < w; xx++) {
        const f = xx / Math.max(1, w - 1), top = 4 + at(kt, f) * h * 0.18, bot = h - 4 + at(kb, f) * h * 0.18;
        const endFade = clamp(Math.min(xx, w - 1 - xx) / 6, 0, 1);
        for (let y = 0; y < h; y++) {
          const body = clamp(Math.min(y - top, bot - y) / 2.5, 0, 1); if (body <= 0) continue;
          const o = (y * w + xx) * 4; d[o] = rgb.r; d[o + 1] = rgb.g; d[o + 2] = rgb.b; d[o + 3] = 255 * alpha * body * rowN[y] * (0.6 + 0.4 * endFade);
        }
      }
      x.putImageData(id, 0, 0); r.cv = cv;
    }
    return { rows, dark: !U.isLightColor(layer.text.color) };
  }
  function drawBand(B, ctx, ap) {
    let tip = null;
    ctx.save(); ctx.globalCompositeOperation = B.dark ? 'multiply' : 'source-over';
    for (const r of B.rows) {
      const u = clamp((ap - r.c0) / Math.max(1e-9, r.c1 - r.c0), 0, 1);
      if (u <= 0) break;
      const w = r.cv.width * sstep(u);
      if (w > 1) ctx.drawImage(r.cv, 0, 0, w, r.cv.height, r.x0, r.y0 - 4, w, r.cv.height);
      if (u < 1) tip = { x: r.x0 + w, y: (r.y0 + r.y1) / 2, down: true, lift: 0 };
    }
    ctx.restore();
    return tip;
  }
  function bandTip(B, ap) {
    for (const r of B.rows) { const u = clamp((ap - r.c0) / Math.max(1e-9, r.c1 - r.c0), 0, 1); if (u > 0 && u < 1) return { x: r.x0 + r.cv.width * sstep(u), y: (r.y0 + r.y1) / 2, down: true, lift: 0 }; }
    return null;
  }

  SD.textfx = {
    units, buildHandwrite, renderHandwrite, tipHandwrite, renderWriteOn, tipWriteOn,
    renderWords, renderScaleIn, renderMaskWipe, buildBand, drawBand, bandTip,
    STYLES: ['handwrite', 'writeon', 'typewriter', 'wordpop', 'wordslide', 'scalein', 'maskwipe'],
  };
})();
