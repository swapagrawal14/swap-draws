/* SwapDraws — prodraw.js : PRO raster draw-on (v2).
   For bold-outline PNG illustrations (image-model art) and for text:
     1. the dark OUTLINE is drawn first by ONE moving pen tip — the line art is thinned to its centre line,
        split into a stroke graph, chained straight through junctions and ordered (major silhouette strokes
        first, then details, always to the nearest next stroke), with eased pen-up travel between strokes;
        the ORIGINAL line pixels are revealed as the tip passes (so the line looks exactly like the art);
     2. then the image's own flat colours are COLOURED IN area by area with slanted back-and-forth marker
        rows that settle from streaky to flat.
   p >= 1 shows the source exactly. Pure function of p (cached incremental painting, safe to scrub).
   Ported from the whiteboard-pro engine in video-director-skill (hd.py DrawOn.pro) by Dr. Swapnil Agrawal. */
(function () {
  const SD = (window.SD = window.SD || {});
  const U = SD.util;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

  /* ── source pixels: white-background key + ink masks ───────────────── */
  function keyWhite(d, W, H) {
    // flood fill near-white from the border → transparent (closed outlines stop it, so white teeth stay)
    const N = W * H, bg = new Uint8Array(N);
    const white = (i) => { const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]; const mn = Math.min(r, g, b), mx = Math.max(r, g, b); return mn > 226 && mx - mn < 30; };
    const q = new Int32Array(N); let qh = 0, qt = 0;
    const push = (i) => { if (!bg[i] && white(i)) { bg[i] = 1; q[qt++] = i; } };
    for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
    while (qh < qt) {
      const i = q[qh++], x = i % W, y = (i / W) | 0;
      if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (y > 0) push(i - W); if (y < H - 1) push(i + W);
    }
    if (qt < N * 0.05) return false; // border isn't white: leave the picture alone
    for (let i = 0; i < N; i++) {
      if (bg[i]) { d[i * 4 + 3] = 0; continue; }
      // soft anti-aliased rim: pixels touching the background fade by whiteness
      const x = i % W, y = (i / W) | 0;
      if ((x > 0 && bg[i - 1]) || (x < W - 1 && bg[i + 1]) || (y > 0 && bg[i - W]) || (y < H - 1 && bg[i + W])) {
        const mn = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
        if (mn > 160) d[i * 4 + 3] = Math.round(d[i * 4 + 3] * clamp((255 - mn) / 95, 0, 1));
      }
    }
    return true;
  }

  function dilate(m, W, H, r) {
    let cur = m;
    for (let k = 0; k < r; k++) {
      const out = cur.slice();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x; if (cur[i]) continue;
        if ((x > 0 && cur[i - 1]) || (x < W - 1 && cur[i + 1]) || (y > 0 && cur[i - W]) || (y < H - 1 && cur[i + W]) ||
          (x > 0 && y > 0 && cur[i - W - 1]) || (x < W - 1 && y < H - 1 && cur[i + W + 1]) || (x > 0 && y < H - 1 && cur[i + W - 1]) || (x < W - 1 && y > 0 && cur[i - W + 1])) out[i] = 1;
      }
      cur = out;
    }
    return cur;
  }
  function closeMask(m, W, H) { // 3x3 closing (dilate then erode) — heals 1px gaps in the line art
    const d = dilate(m, W, H, 1), out = new Uint8Array(W * H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x; if (!d[i]) continue;
      if (d[i - 1] && d[i + 1] && d[i - W] && d[i + W] && d[i - W - 1] && d[i - W + 1] && d[i + W - 1] && d[i + W + 1]) out[i] = 1;
    }
    for (let i = 0; i < W * H; i++) if (m[i]) out[i] = 1;
    return out;
  }

  /* ── stroke graph from a 1-px skeleton ─────────────────────────────── */
  const NB = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
  function skeletonStrokes(sk, W, H) {
    const deg = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (!sk[i]) continue; let n = 0;
      for (const [dx, dy] of NB) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && sk[yy * W + xx]) n++; }
      deg[i] = n;
    }
    const isNode = (i) => deg[i] !== 2;
    const usedEdge = new Set(); // "a|b" pixel pairs already walked
    const ek = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a);
    const segs = [];
    const nbrs = (i) => { const x = i % W, y = (i / W) | 0, o = []; for (const [dx, dy] of NB) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && sk[yy * W + xx]) o.push(yy * W + xx); } return o; };
    const walk = (a, b) => { // from node a through b until next node
      const path = [a, b]; usedEdge.add(ek(a, b)); let prev = a, cur = b, guard = 0;
      while (!isNode(cur) && guard++ < 100000) {
        const nx = nbrs(cur).filter((n) => n !== prev && !usedEdge.has(ek(cur, n)));
        if (!nx.length) break;
        // prefer 4-neighbours (avoid diagonal shortcuts skipping a pixel)
        nx.sort((p, q) => (Math.abs(p - cur) === 1 || Math.abs(p - cur) === W ? 0 : 1) - (Math.abs(q - cur) === 1 || Math.abs(q - cur) === W ? 0 : 1));
        const n = nx[0]; usedEdge.add(ek(cur, n)); path.push(n); prev = cur; cur = n;
      }
      return path;
    };
    for (let i = 0; i < W * H; i++) if (sk[i] && isNode(i)) {
      if (deg[i] === 0) { segs.push([i]); continue; }
      for (const n of nbrs(i)) if (!usedEdge.has(ek(i, n))) segs.push(walk(i, n));
    }
    // pure loops (every pixel degree 2)
    const seen = new Uint8Array(W * H);
    for (const s of segs) for (const p of s) seen[p] = 1;
    for (let i = 0; i < W * H; i++) if (sk[i] && !seen[i]) {
      const n = nbrs(i).filter((k) => !usedEdge.has(ek(i, k)));
      if (!n.length) { seen[i] = 1; continue; }
      const path = walk(i, n[0]);
      // close the loop
      path.push(i);
      for (const p of path) seen[p] = 1;
      segs.push(path);
    }
    return { segs, deg };
  }

  function segLen(pts) { let d = 0; for (let k = 1; k < pts.length; k += 1) d += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]); return d; }

  /* chain segments through junctions (keep going straight) and order the strokes like a pro artist */
  function buildStrokes(segPix, W, order, lineH) {
    let segs = segPix.map((s) => s.map((i) => [i % W, (i / W) | 0]));
    // drop tiny dangling spurs (skeleton whiskers)
    const endCount = new Map();
    const key = (p) => p[1] * W + p[0];
    for (const s of segs) { const a = key(s[0]), b = key(s[s.length - 1]); endCount.set(a, (endCount.get(a) || 0) + 1); endCount.set(b, (endCount.get(b) || 0) + 1); }
    segs = segs.filter((s) => { const L = segLen(s); if (L >= 4 || s.length === 1) return true; const a = endCount.get(key(s[0])), b = endCount.get(key(s[s.length - 1])); return !(a === 1 || b === 1) || segs.length < 4; });
    // adjacency by end pixels (junction pixels are shared ends)
    const ends = new Map();
    segs.forEach((s, si) => { for (const e of [0, 1]) { const p = e ? s[s.length - 1] : s[0]; const k = key(p); if (!ends.has(k)) ends.set(k, []); ends.get(k).push({ si, e }); } });
    const used = new Uint8Array(segs.length);
    const dirAt = (s, atEnd) => { // unit direction pointing OUT of the segment at that end
      const n = s.length; if (n < 2) return [0, 0];
      const k = Math.min(n - 1, 5);
      const a = atEnd ? s[n - 1] : s[0], b = atEnd ? s[n - 1 - k] : s[k];
      const dx = a[0] - b[0], dy = a[1] - b[1], L = Math.hypot(dx, dy) || 1; return [dx / L, dy / L];
    };
    const chains = [];
    const nearKeys = (p) => { const out = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push((p[1] + dy) * W + p[0] + dx); return out; };
    const extend = (chain, atTail) => {
      for (let guard = 0; guard < 5000; guard++) {
        const s = chain.pts; const tip = atTail ? s[s.length - 1] : s[0];
        const dOut = atTail ? dirAt(s, true) : dirAt(s, false);
        let best = null, bestDot = 0.15; // only continue if roughly straight on
        for (const k of nearKeys(tip)) for (const c of (ends.get(k) || [])) {
          if (used[c.si]) continue;
          const t = segs[c.si];
          const dIn = dirAt(t, c.e === 1); // t's direction leaving that end, reversed = into t
          const dot = -(dOut[0] * dIn[0] + dOut[1] * dIn[1]);
          if (dot > bestDot) { bestDot = dot; best = c; }
        }
        if (!best) return;
        used[best.si] = 1;
        let t = segs[best.si].slice(); if (best.e === 1) t.reverse(); // t now starts at the junction
        if (atTail) chain.pts = s.concat(t.slice(1)); else { t.reverse(); chain.pts = t.slice(0, -1).concat(s); }
      }
    };
    // longest segments seed chains first → long flowing strokes
    const idx = segs.map((s, i) => i).sort((a, b) => segLen(segs[b]) - segLen(segs[a]));
    for (const si of idx) {
      if (used[si]) continue; used[si] = 1;
      const chain = { pts: segs[si].slice() };
      extend(chain, true); extend(chain, false);
      chain.len = Math.max(1, segLen(chain.pts));
      chains.push(chain);
    }
    // bounding boxes
    for (const c of chains) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const p of c.pts) { if (p[0] < x0) x0 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[0] > x1) x1 = p[0]; if (p[1] > y1) y1 = p[1]; }
      c.box = [x0, y0, x1, y1];
    }
    return orderChains(chains, order, lineH);
  }

  function orderChains(chains, order, lineH) {
    if (!chains.length) return chains;
    const out = [];
    const take = (pool, pen, bias) => {
      while (pool.length) {
        let bi = 0, bc = Infinity, brev = false;
        for (let i = 0; i < pool.length; i++) {
          const c = pool[i], a = c.pts[0], b = c.pts[c.pts.length - 1];
          const da = Math.hypot(a[0] - pen[0], a[1] - pen[1]), db = Math.hypot(b[0] - pen[0], b[1] - pen[1]);
          const lb = bias ? bias(c, pen) : 0, lbb = lb;
          if (da + lb < bc) { bc = da + lb; bi = i; brev = false; }
          if (db + lbb < bc) { bc = db + lbb; bi = i; brev = true; }
        }
        const c = pool.splice(bi, 1)[0];
        if (brev) c.pts.reverse();
        out.push(c); pen = c.pts[c.pts.length - 1];
      }
      return pen;
    };
    if (order === 'ltr') {
      // writing: cluster into text lines, then glyph groups left→right, each group nearest-next
      const lh = Math.max(6, lineH || 20);
      const sorted = chains.slice().sort((a, b) => (a.box[1] + a.box[3]) - (b.box[1] + b.box[3]));
      const lines = []; let cur = null;
      for (const c of sorted) {
        const cy = (c.box[1] + c.box[3]) / 2;
        if (!cur || cy - cur.cy > lh * 0.6) { cur = { cy, items: [] }; lines.push(cur); }
        cur.items.push(c);
      }
      let pen = [0, 0];
      for (const L of lines) {
        const pool = L.items;
        pen = [Math.min(...pool.map((c) => c.box[0])) - 2, Math.min(...pool.map((c) => c.box[1]))];
        // strong left-to-right bias: what lies to the left of the pen comes first
        pen = take(pool, pen, (c, pn) => Math.max(0, c.box[0] - pn[0]) * 0.6);
      }
      return out;
    }
    // illustrations: big silhouette strokes first (nearest-next), then the details (nearest-next)
    const maxL = Math.max(...chains.map((c) => c.len));
    const major = chains.filter((c) => c.len >= maxL * 0.18), minor = chains.filter((c) => c.len < maxL * 0.18);
    // start at the top-left end of the biggest stroke
    let pen = [0, 0];
    {
      let bx = Infinity; for (const c of major) for (const p of [c.pts[0], c.pts[c.pts.length - 1]]) { const v = p[0] + p[1] * 0.6; if (v < bx) { bx = v; pen = p; } }
    }
    pen = take(major, pen);
    take(minor, pen);
    return out;
  }

  /* ── plan ──────────────────────────────────────────────────────────── */
  /** opts: ink 'dark'|'pen'|'light'|'alpha', order 'rows'|'ltr', key 'auto'|false, inkColor '#hex' (recolour outline),
   *        lineH (text line height in content px), lineFrac (portion of p spent on the outline) */
  function buildPlan(content, opts = {}) {
    const W = content.width, H = content.height, N = W * H;
    const cctx = content.getContext('2d', { willReadFrequently: true });
    const img = cctx.getImageData(0, 0, W, H);
    const d = img.data;
    const ink = opts.ink || 'dark';
    let opaque = true; for (let i = 3; i < d.length; i += 4 * 7) if (d[i] < 250) { opaque = false; break; }
    if (opts.key !== false && ink !== 'light' && ink !== 'alpha' && opaque) keyWhite(d, W, H);
    // ink masks
    const line = new Uint8Array(N);
    let lightBg = 0;
    if (ink === 'light' && opaque) { // chalk drawing on an opaque board: alpha from brightness above the board
      const lum = new Float32Array(N); for (let i = 0; i < N; i++) lum[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
      const s = Array.from(lum.filter((_, i) => i % 13 === 0)).sort((a, b) => a - b); lightBg = s[(s.length / 2) | 0];
      for (let i = 0; i < N; i++) d[i * 4 + 3] = clamp((lum[i] - lightBg - 12) * 4, 0, 255);
    }
    for (let i = 0; i < N; i++) {
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], a = d[i * 4 + 3];
      if (a <= 120) continue;
      const lum = (r + g + b) / 3, sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (ink === 'alpha') line[i] = 1;
      else if (ink === 'light') line[i] = lum > 150 ? 1 : 0;
      else if (ink === 'pen') line[i] = lum < 110 ? 1 : 0;
      else line[i] = lum < 95 && sat < 60 ? 1 : 0;
    }
    const lineC = ink === 'alpha' ? line : closeMask(line, W, H);
    // anti-aliased rim around the line: appears with the line (as ink), coloured properly once the fill reaches it
    const rim = new Float32Array(N);
    if (ink !== 'alpha') {
      const near = dilate(lineC, W, H, 2);
      for (let i = 0; i < N; i++) if (near[i] && !lineC[i] && d[i * 4 + 3] > 10) {
        const lum = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
        rim[i] = ink === 'light' ? clamp((lum - lightBg - 20) / 110, 0, 1) : clamp((215 - lum) / 120, 0, 1);
      }
    } else {
      for (let i = 0; i < N; i++) if (!line[i] && d[i * 4 + 3] > 0) rim[i] = 1; // text AA edge
    }
    // recolour the outline (e.g. chalk-white lines on a dark board); fills keep their own colours
    const src = new Uint8ClampedArray(d);
    if (opts.inkColor && ink !== 'alpha') {
      const c = U.hexToRgb(opts.inkColor);
      for (let i = 0; i < N; i++) {
        const w = lineC[i] ? 1 : rim[i];
        if (w > 0) { src[i * 4] = src[i * 4] * (1 - w) + c.r * w; src[i * 4 + 1] = src[i * 4 + 1] * (1 - w) + c.g * w; src[i * 4 + 2] = src[i * 4 + 2] * (1 - w) + c.b * w; }
      }
    }

    // ── centre-line strokes at detection scale
    const maxDim = opts.detectSize || 460;
    const sc = Math.min(1, maxDim / Math.max(W, H));
    const sw = Math.max(4, Math.round(W * sc)), sh = Math.max(4, Math.round(H * sc));
    const small = new Uint8Array(sw * sh);
    { // area-ish downsample: any line pixel in the cell (thin lines must survive)
      for (let y = 0; y < H; y++) { const yy = Math.min(sh - 1, (y * sc) | 0); for (let x = 0; x < W; x++) if (lineC[y * W + x]) small[yy * sw + Math.min(sw - 1, (x * sc) | 0)] = 1; }
    }
    const sk = SD.ink.skeletonize(small, sw, sh, 80);
    // keep at least one pixel for components the thinning erased entirely
    const { segs } = skeletonStrokes(sk, sw, sh);
    const lineHs = opts.lineH ? opts.lineH * sc : 0;
    let chains = buildStrokes(segs, sw, opts.order || 'rows', lineHs);
    // skeleton whiskers / junction connectors / staircase duplicates: a chain that runs (almost) entirely beside a
    // longer stroke already kept is not a stroke of its own. Drawn later it would claim strips of the finished line
    // and leave dashed gaps + specks along long lines (e.g. a toothbrush handle); its pixels take the nearest kept rank.
    {
      const occ = new Uint8Array(sw * sh); const TINY = 12;
      const stamp = (c, r) => { for (const p of c.pts) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const x = p[0] + dx, y = p[1] + dy; if (x >= 0 && y >= 0 && x < sw && y < sh) occ[y * sw + x] = 1; } };
      const near = new Uint8Array(sw * sh); // 1px band around kept strokes (redundancy test)
      const stampNear = (c) => { for (const p of c.pts) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const x = p[0] + dx, y = p[1] + dy; if (x >= 0 && y >= 0 && x < sw && y < sh) near[y * sw + x] = 1; } };
      const byLen = chains.map((c, i) => i).sort((a, b) => chains[b].len - chains[a].len);
      const drop = new Uint8Array(chains.length);
      for (const ci of byLen) {
        const c = chains[ci];
        if (c.len >= TINY) {
          let inside = 0; for (const p of c.pts) if (near[p[1] * sw + p[0]]) inside++;
          if (c.len < maxDim * 0.25 && inside >= c.pts.length * 0.8) { drop[ci] = 1; continue; }
          stampNear(c); stamp(c, 2);
        }
      }
      const kept = chains.filter((c, ci) => !drop[ci] && (c.len >= TINY || !c.pts.some((p) => occ[p[1] * sw + p[0]])));
      if (kept.length) chains = kept;
    }

    // ── ranks along the walk (0..1 of total ink length), pen-up travel plan
    let total = 0; for (const c of chains) total += c.len;
    total = Math.max(1, total);
    const rankS = new Float32Array(sw * sh).fill(2);
    const tipPts = []; // [x,y,rank] in content px
    let acc = 0;
    const runs = [];
    for (const c of chains) {
      const r0 = acc / total;
      let prev = null;
      for (const p of c.pts) {
        if (prev) acc += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
        const r = acc / total; const k = p[1] * sw + p[0];
        if (rankS[k] > r) rankS[k] = r;
        tipPts.push([(p[0] + 0.5) / sc, (p[1] + 0.5) / sc, r]);
        prev = p;
      }
      if (c.pts.length === 1) acc += 1;
      runs.push({ r0, r1: acc / total, a: c.pts[0], b: c.pts[c.pts.length - 1] });
    }
    // spread ranks over the (small) line mask: multi-source BFS keeps the nearest walked rank
    const smallD = dilate(small, sw, sh, 1);
    spread(rankS, smallD, sw, sh);
    // full resolution: line + rim pixels take the rank of their small cell, gaps filled by BFS
    const rank = new Float32Array(N).fill(2);
    const mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (lineC[i] || rim[i] > 0) mask[i] = 1;
    for (let y = 0; y < H; y++) { const yy = Math.min(sh - 1, (y * sc) | 0); for (let x = 0; x < W; x++) { const i = y * W + x; if (mask[i]) rank[i] = rankS[yy * sw + Math.min(sw - 1, (x * sc) | 0)]; } }
    spread(rank, mask, W, H);
    for (let i = 0; i < N; i++) if (mask[i] && rank[i] >= 2) rank[i] = 1;
    // specks: a pixel (or 1–3px cluster) mostly surrounded by line already drawn joins it instead of popping in late
    for (let pass = 0; pass < 2; pass++) {
      const R0 = rank.slice();
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x; if (!mask[i]) continue;
        const r = R0[i]; let n = 0, m = -1;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const j = i + dy * W + dx; if (mask[j] && R0[j] < r - 0.01) { n++; if (R0[j] > m) m = R0[j]; } }
        if (n >= 6) rank[i] = m;
      }
    }
    // rim pixels appear together with their adjacent line pixels (no late specks along a finished line)
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x; if (!mask[i] || lineC[i]) continue;
      let m = 2; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const j = i + dy * W + dx; if (lineC[j] && rank[j] < m) m = rank[j]; }
      if (m < 2) rank[i] = m;
    }

    // sorted reveal order for the outline
    const lineIdx = []; for (let i = 0; i < N; i++) if (mask[i]) lineIdx.push(i);
    lineIdx.sort((a, b) => rank[a] - rank[b]);
    const lineOrder = Uint32Array.from(lineIdx);
    const lineRanks = new Float32Array(lineOrder.length); for (let k = 0; k < lineOrder.length; k++) lineRanks[k] = rank[lineOrder[k]];

    // pen-up moves between runs (travel time grows with distance)
    const diag = Math.hypot(sw, sh); const plan = []; let prevEnd = null;
    for (const r of runs) {
      if (prevEnd) {
        const dd = Math.hypot(r.a[0] - prevEnd[0], r.a[1] - prevEnd[1]);
        if (dd > 4) plan.push({ kind: 'move', r0: r.r0, r1: r.r0, A: [(prevEnd[0] + 0.5) / sc, (prevEnd[1] + 0.5) / sc], B: [(r.a[0] + 0.5) / sc, (r.a[1] + 0.5) / sc], wgt: Math.min(0.05, 0.1 * dd / diag) + 0.004 });
      }
      plan.push({ kind: 'ink', r0: r.r0, r1: r.r1, wgt: Math.max(0.0005, r.r1 - r.r0) });
      prevEnd = r.b;
    }
    let tw = 0; for (const s of plan) tw += s.wgt;
    let c0 = 0; for (const s of plan) { s.c0 = c0 / tw; c0 += s.wgt; s.c1 = c0 / tw; }

    // ── colour-in plan: each colour area (nearest-next) filled by slanted serpentine marker rows
    const fillIdx = [];
    const fillMask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (src[i * 4 + 3] > 30 && !lineC[i]) fillMask[i] = 1;
    const fill = fillPlan(fillMask, W, H, tipPts.length ? tipPts[tipPts.length - 1] : [0, 0]);

    const hasFill = fill.order.length > N * 0.004 && ink !== 'alpha';
    const inkLen = total / sc;
    const nMoves = plan.filter((x) => x.kind === 'move').length;
    const lineS = inkLen / 1500 + nMoves * 0.05, fillS = 0.5 + Math.sqrt(fill.order.length) / 700;
    const lineFrac = opts.lineFrac != null ? opts.lineFrac : (hasFill ? clamp(lineS / (lineS + fillS), 0.35, 0.72) : 1);
    // streak texture (wet marker rows) — one value per pixel, deterministic
    const streak = new Uint8Array(N);
    if (hasFill) {
      const rnd = U.mulberry32(11);
      const rowv = new Float32Array(H); for (let y = 0; y < H; y++) rowv[y] = rnd();
      for (let y = 0; y < H; y++) { const a = rowv[y], b = rowv[Math.min(H - 1, y + 1)]; for (let x = 0; x < W; x++) { const n = (Math.sin(x * 0.045 + a * 20) * 0.5 + 0.5) * 0.6 + (a * 0.7 + b * 0.3) * 0.4; streak[y * W + x] = (n * 255) | 0; } }
    }
    return {
      W, H, src, rim, lineC, lineOrder, lineRanks, tipPts, plan, fill, hasFill: hasFill && lineFrac < 1, lineFrac: hasFill ? lineFrac : 1,
      streak, buf: null, state: null, ink, inkLen,
    };
  }

  function spread(R, m, W, H) { // multi-source BFS: unranked mask pixels take the rank of the nearest ranked one
    const q = new Int32Array(W * H); let qh = 0, qt = 0;
    for (let i = 0; i < W * H; i++) if (m[i] && R[i] < 2) q[qt++] = i;
    while (qh < qt) {
      const i = q[qh++], x = i % W, y = (i / W) | 0, r = R[i];
      const t = (j) => { if (m[j] && R[j] >= 2) { R[j] = r; q[qt++] = j; } };
      if (x > 0) t(i - 1); if (x < W - 1) t(i + 1); if (y > 0) t(i - W); if (y < H - 1) t(i + W);
      if (x > 0 && y > 0) t(i - W - 1); if (x < W - 1 && y < H - 1) t(i + W + 1); if (x > 0 && y < H - 1) t(i + W - 1); if (x < W - 1 && y > 0) t(i - W + 1);
    }
  }

  function fillPlan(fm, W, H, startTip) {
    const N = W * H, lab = new Int32Array(N); const comps = [];
    const q = new Int32Array(N);
    for (let s = 0; s < N; s++) {
      if (!fm[s] || lab[s]) continue;
      const id = comps.length + 1; let qh = 0, qt = 0; q[qt++] = s; lab[s] = id;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, sx = 0, sy = 0;
      const px = [];
      while (qh < qt) {
        const i = q[qh++], x = i % W, y = (i / W) | 0; px.push(i);
        sx += x; sy += y; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
        if (x > 0 && fm[i - 1] && !lab[i - 1]) { lab[i - 1] = id; q[qt++] = i - 1; }
        if (x < W - 1 && fm[i + 1] && !lab[i + 1]) { lab[i + 1] = id; q[qt++] = i + 1; }
        if (y > 0 && fm[i - W] && !lab[i - W]) { lab[i - W] = id; q[qt++] = i - W; }
        if (y < H - 1 && fm[i + W] && !lab[i + W]) { lab[i + W] = id; q[qt++] = i + W; }
      }
      comps.push({ px, cx: sx / px.length, cy: sy / px.length, box: [x0, y0, x1, y1], n: px.length });
    }
    // nearest next colour area — the hand travels little between areas
    const left = comps.slice(); const ordered = []; let cur = [startTip[0], startTip[1]];
    while (left.length) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < left.length; i++) { const c = left[i]; const dd = (c.cx - cur[0]) ** 2 + (c.cy - cur[1]) ** 2; if (dd < bd) { bd = dd; bi = i; } }
      const c = left.splice(bi, 1)[0]; ordered.push(c); cur = [c.cx, c.cy];
    }
    let total = 0; for (const c of comps) total += c.n;
    const order = new Uint32Array(total); const big = new Uint8Array(total);
    const tiny = Math.max(60, 0.004 * total);
    const rowH = (c) => clamp(Math.round((c.box[3] - c.box[1] + 1) / 3), 8, Math.max(14, Math.round(Math.max(W, H) / 26)));
    let k = 0;
    for (const c of ordered) {
      const sh = rowH(c), y0 = c.box[1];
      const rows = new Map();
      for (const i of c.px) { const y = (i / W) | 0, r = ((y - y0) / sh) | 0; if (!rows.has(r)) rows.set(r, []); rows.get(r).push(i); }
      const rk = [...rows.keys()].sort((a, b) => a - b);
      const isBig = c.n >= tiny ? 1 : 0;
      for (const r of rk) {
        const arr = rows.get(r);
        const u = (i) => { const x = i % W, y = (i / W) | 0; return (r % 2 === 0 ? x : -x) + (y - y0) * 0.35; };
        arr.sort((a, b) => u(a) - u(b));
        for (const i of arr) { order[k] = i; big[k] = isBig; k++; }
      }
    }
    const bigIdx = []; for (let i = 0; i < total; i++) if (big[i]) bigIdx.push(i);
    return { order, bigIdx: Uint32Array.from(bigIdx) };
  }

  /* ── evaluate ───────────────────────────────────────────────────────── */
  function upper(arr, v) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= v) lo = m + 1; else hi = m; } return lo; }

  function tipAtRank(P, r) {
    const T = P.tipPts; if (!T.length) return null;
    let lo = 0, hi = T.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (T[m][2] <= r) lo = m; else hi = m - 1; }
    // small average → no pixel jitter
    let x = 0, y = 0, n = 0; for (let k = Math.max(0, lo - 2); k <= lo; k++) { x += T[k][0]; y += T[k][1]; n++; }
    return { x: x / n, y: y / n };
  }

  /** outline progress q (0..1, incl. pen-up travel) → {rank, tip, down} */
  function warp(P, q) {
    const plan = P.plan;
    if (!plan.length) return { rank: q, tip: null, down: false };
    if (q >= 1) return { rank: 1, tip: tipAtRank(P, 1), down: true };
    let lo = 0, hi = plan.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (plan[m].c1 < q) lo = m + 1; else hi = m; }
    const s = plan[lo]; const u = clamp((q - s.c0) / Math.max(1e-9, s.c1 - s.c0), 0, 1);
    if (s.kind === 'move') {
      const e = ease(u); const lift = Math.sin(Math.PI * u);
      return { rank: s.r0 - 1e-7, tip: { x: s.A[0] + (s.B[0] - s.A[0]) * e, y: s.A[1] + (s.B[1] - s.A[1]) * e }, down: false, lift };
    }
    const r = s.r0 + (s.r1 - s.r0) * u; return { rank: r, tip: tipAtRank(P, r), down: true };
  }

  function fillTip(P, fp) {
    const { order, bigIdx } = P.fill; const W = P.W;
    if (fp <= 0 || fp >= 1 || !bigIdx.length) return null;
    const i = Math.floor(fp * (order.length - 1));
    let j = upper(bigIdx, i) - 1; if (j < 0) j = 0;
    const win = Math.max(30, Math.floor(0.01 * bigIdx.length));
    let x = 0, y = 0, n = 0;
    for (let k = Math.max(0, j - win); k <= j; k += 3) { const pi = order[bigIdx[k]]; x += pi % W; y += (pi / W) | 0; n++; }
    return n ? { x: x / n, y: y / n } : null;
  }

  /** where is the tool at p? (pure, no painting) → {x,y,down,lift,phase} | null */
  function tipAt(P, p) {
    if (p <= 0 || p >= 1) return null;
    const lf = P.lineFrac;
    if (p < lf || !P.hasFill) { const w = warp(P, Math.min(1, p / lf)); return w.tip ? { x: w.tip.x, y: w.tip.y, down: w.down, lift: w.lift || 0, phase: 'line' } : null; }
    const fp = (p - lf) / (1 - lf); const t = fillTip(P, fp);
    return t ? { x: t.x, y: t.y, down: true, lift: 0, phase: 'fill' } : null;
  }

  /** paint state at p into ctx (content coords). Incremental between calls; resets on scrub back. */
  function render(P, p, ctx) {
    if (p >= 1) { if (!P._full) { P._full = U.makeCanvas(P.W, P.H); P._full.getContext('2d').putImageData(new ImageData(P.src, P.W, P.H), 0, 0); } ctx.drawImage(P._full, 0, 0); return; }
    if (p <= 0) return;
    const W = P.W, N = W * P.H;
    if (!P.buf) {
      P.canvas = U.makeCanvas(W, P.H); P.cctx = P.canvas.getContext('2d');
      P.buf = new ImageData(W, P.H); P.state = { nl: 0, nf: 0, ns: 0 };
    }
    const lf = P.lineFrac;
    const lineQ = Math.min(1, p / lf);
    const rank = warp(P, lineQ).rank;
    const fp = P.hasFill && p > lf ? (p - lf) / (1 - lf) : 0;
    const nlT = upper(P.lineRanks, rank);
    const F = P.fill.order, NF = F.length;
    const nfT = Math.floor(clamp(fp, 0, 1) * NF);
    const settleLag = Math.floor(0.12 * NF);
    const nsT = Math.max(0, nfT - settleLag);
    const st = P.state, b = P.buf.data, s = P.src;
    if (nlT < st.nl || nfT < st.nf) { b.fill(0); st.nl = 0; st.nf = 0; st.ns = 0; }
    let x0 = W, y0 = P.H, x1 = -1, y1 = -1;
    const mark = (i) => { const x = i % W, y = (i / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    // outline pixels
    for (let k = st.nl; k < nlT; k++) {
      const i = P.lineOrder[k], o = i * 4;
      if (b[o + 3] && P.lineC[i] === 0 && b[o + 3] >= s[o + 3]) continue; // already coloured by the fill
      const a = P.lineC[i] ? s[o + 3] : s[o + 3] * P.rim[i];
      if (P.lineC[i] || !P.rim[i]) { b[o] = s[o]; b[o + 1] = s[o + 1]; b[o + 2] = s[o + 2]; }
      else { // rim shown as ink colour until the colour reaches it
        const ic = P._inkRGB || (P._inkRGB = inkRGB(P)); b[o] = ic[0]; b[o + 1] = ic[1]; b[o + 2] = ic[2];
      }
      b[o + 3] = a; mark(i);
    }
    st.nl = Math.max(st.nl, nlT);
    // colour-in: fresh rows streaky, settled rows flat
    for (let k = st.nf; k < nfT; k++) {
      const i = F[k], o = i * 4;
      const a = s[o + 3] * (1 - 0.32 * P.streak[i] / 255);
      b[o] = s[o]; b[o + 1] = s[o + 1]; b[o + 2] = s[o + 2]; b[o + 3] = Math.max(a, P.lineC[i] ? s[o + 3] : 0); mark(i);
    }
    st.nf = nfT;
    for (let k = st.ns; k < nsT; k++) { const i = F[k], o = i * 4; b[o + 3] = s[o + 3]; mark(i); }
    st.ns = Math.max(st.ns, nsT);
    if (x1 >= 0) P.cctx.putImageData(P.buf, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    ctx.drawImage(P.canvas, 0, 0);
  }
  function inkRGB(P) {
    let r = 0, g = 0, bl = 0, n = 0; const s = P.src;
    for (let k = 0; k < P.lineOrder.length; k += 7) { const i = P.lineOrder[k]; if (!P.lineC[i]) continue; r += s[i * 4]; g += s[i * 4 + 1]; bl += s[i * 4 + 2]; n++; }
    return n ? [r / n, g / n, bl / n] : [20, 20, 20];
  }

  SD.prodraw = { buildPlan, render, tipAt, keyWhite, skeletonStrokes, buildStrokes };
})();
