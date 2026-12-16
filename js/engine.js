/* SwapDraws — engine.js : deterministic scene renderer.
   Every layer animation is a pure function of time → exact scrubbing,
   reliable export, and smooth preview all share this one engine.
   Styles: draw · drawfill · chalk · sketch · handwrite · typewriter ·
   scan · chunks · spiral · radial · wipe · fade · pop · slide · rise · none */
(function () {
  const SD = (window.SD = window.SD || {});
  const U = SD.util;

  /* ═══════════════ defaults ═══════════════ */
  function defaultAnim() {
    return {
      style: 'draw', dir: 'ltr', easing: 'linear',
      strokeColor: '#222831', strokeWidth: 6,
      fillReveal: true, rainbow: false,
      jitter: 0, sfx: false,
      hand: 'inherit', handRotate: false,
      exitStyle: 'none', exitDur: 0.7,
      algo: 'edge', sensitivity: 0.5,
    };
  }

  /* ═══════════════ layer content canvases ═══════════════ */
  function contentKey(layer) {
    return [layer.type, layer._cv || 0, layer.w, layer.h, layer.type === 'text' ? JSON.stringify(layer.text) : '',
      layer.type === 'shape' ? JSON.stringify([layer.shape.shapeId, layer.shape.sw, layer.shape.stroke, layer.shape.fill]) : '',
      layer.type === 'icon' ? JSON.stringify([layer.icon.iconId, layer.icon.color, layer.icon.sw]) : '',
      layer.type === 'image' && layer.image && layer.image.bgKey ? 'key' : '', layer.type === 'image' && layer.image && layer.image.frame ? layer.image.frame + (layer.image.frameColor || '') : '',
      layer.type === 'annotate' ? JSON.stringify(layer.annotate) : ''].join('|');
  }

  function layerContent(project, layer) {
    const key = contentKey(layer);
    if (layer._content && layer._contentKey === key) return layer._content;
    const c = buildContent(project, layer);
    layer._content = c; layer._contentKey = key; layer._plan = null; // content change kills plan
    return c;
  }

  function buildContent(project, layer) {
    const w = Math.max(2, Math.round(layer.w)), h = Math.max(2, Math.round(layer.h));
    const c = U.makeCanvas(w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (layer.type === 'image') {
      const img = SD.assets.getImageSync(layer.image.assetId);
      if (img && layer.image.frame) { // v3 inset: circular badge / white card with shadow (mini-map, close-up)
        const fr = layer.image.frame, bw = Math.max(3, Math.round(Math.min(w, h) * 0.035)), sh = Math.round(Math.min(w, h) * 0.04);
        const path = (c, ins) => { c.beginPath(); if (fr === 'circle') c.arc(w / 2, h / 2, Math.min(w, h) / 2 - ins, 0, Math.PI * 2); else { const r = Math.min(w, h) * 0.06, x0 = ins, y0 = ins, x1 = w - ins, y1 = h - ins; c.moveTo(x0 + r, y0); c.arcTo(x1, y0, x1, y1, r); c.arcTo(x1, y1, x0, y1, r); c.arcTo(x0, y1, x0, y0, r); c.arcTo(x0, y0, x1, y0, r); c.closePath(); } };
        ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.22)'; ctx.shadowBlur = sh; ctx.shadowOffsetY = sh * 0.3; path(ctx, sh * 0.8); ctx.fillStyle = layer.image.frameColor || '#FFFFFF'; ctx.fill(); ctx.restore();
        ctx.save(); path(ctx, sh * 0.8 + bw); ctx.clip(); const sc = Math.max(w / img.width, h / img.height); ctx.drawImage(img, (w - img.width * sc) / 2, (h - img.height * sc) / 2, img.width * sc, img.height * sc); ctx.restore();
        ctx.save(); path(ctx, sh * 0.8); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.stroke(); ctx.restore();
      } else if (img) {
        ctx.drawImage(img, 0, 0, w, h);
        if (layer.image.bgKey && SD.prodraw) { // v2: white image-model background → transparent
          const id = ctx.getImageData(0, 0, w, h);
          if (SD.prodraw.keyWhite(id.data, w, h)) ctx.putImageData(id, 0, 0);
        }
      } else { placeholder(ctx, w, h); SD.assets.getImage(layer.image.assetId).then(() => { layer._cv = (layer._cv || 0) + 1; U.bus.emit('layer-ready', layer); }).catch(() => {}); }
    } else if (layer.type === 'svg') {
      if (layer.svg.contentURL && layer.svg._img) ctx.drawImage(layer.svg._img, 0, 0, w, h);
      else if (layer.svg.contentURL) {
        const img = new Image();
        img.onload = () => { layer.svg._img = img; layer._cv = (layer._cv || 0) + 1; U.bus.emit('layer-ready', layer); };
        img.src = layer.svg.contentURL;
        placeholder(ctx, w, h);
      }
    } else if (layer.type === 'text') {
      renderTextContent(ctx, layer, w, h);
    } else if (layer.type === 'drawing') {
      renderDrawingContent(ctx, layer);
    } else if (layer.type === 'shape') {
      SD.tools.renderShape(ctx, layer);
    } else if (layer.type === 'icon') {
      SD.tools.renderIcon(ctx, layer);
    } else if (layer.type === 'annotate' && SD.annotate) {
      SD.annotate.paint(ctx, annotateStrokes(layer));
    }
    return c;
  }

  /** v2 marker annotation (arrow/ring/underline/highlight/tick/cross/bracket/box): spec in layer-local px */
  function annotateStrokes(layer) {
    const k = JSON.stringify(layer.annotate) + '|' + layer.w + '|' + layer.h;
    if (layer._annStrokes && layer._annKey === k) return layer._annStrokes;
    const sp = layer.annotate || {};
    // spec is authored for the layer's original size; rescale if the layer was resized in the editor
    const sx = sp._w ? layer.w / sp._w : 1, sy = sp._h ? layer.h / sp._h : 1;
    let st = SD.annotate.build(sp);
    if (sp._ox || sp._oy) st = SD.annotate.translate(st, -(sp._ox || 0), -(sp._oy || 0));
    if (sx !== 1 || sy !== 1) {
      st = st.map((q) => { const pts = new Float32Array(q.pts.length); for (let i = 0; i < pts.length; i += 2) { pts[i] = q.pts[i] * sx; pts[i + 1] = q.pts[i + 1] * sy; } return { ...q, pts }; });
      let tot = 0; for (const q of st) { const cum = cumOf(q.pts); q.cum = cum; q.len = cum[cum.length - 1] || 0; q.start = tot; tot += q.len; } st.totalLen = tot;
    }
    layer._annStrokes = st; layer._annKey = k;
    return st;
  }

  function placeholder(ctx, w, h) {
    ctx.fillStyle = '#cfd6e0'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#8a94a6'; ctx.font = `600 ${Math.max(12, Math.min(w, h) / 10)}px "DM Sans", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('loading…', w / 2, h / 2);
  }

  /* ── text layout (shared by content + typewriter + measurements) ── */
  function textLayout(layer) {
    const t = layer.text;
    const meas = U.makeCanvas(8, 8).getContext('2d');
    const fontStr = `${t.italic ? 'italic ' : ''}${t.weight || (t.bold ? '700' : '400')} ${t.size}px "${t.font}", "Kalam", "Baloo 2", sans-serif`;
    meas.font = fontStr;
    const lines = String(t.content || ' ').split('\n');
    let maxW = 1;
    const laid = [];
    const spacing = t.spacing || 0;
    lines.forEach((line, li) => {
      let x = 0;
      const chars = [];
      for (const ch of (SD.textfx ? SD.textfx.units(line) : Array.from(line))) {
        const w0 = meas.measureText(ch).width;
        chars.push({ ch, x, w: w0 });
        x += w0 + spacing;
      }
      const lineW = Math.max(1, x - (line.length ? spacing : 0));
      maxW = Math.max(maxW, lineW);
      laid.push({ line, chars, w: lineW, li });
    });
    const lh = t.size * (t.lineH || 1.25);
    const pad = Math.ceil(t.size * 0.16) + 6;
    // v3: absolute unit positions (content px) shared by every text style
    const units = [];
    for (const line of laid) {
      let x0 = pad;
      if (t.align === 'center') x0 = pad + (maxW - line.w) / 2;
      else if (t.align === 'right') x0 = pad + (maxW - line.w);
      line.x0 = x0; line.baseY = pad + t.size * 0.82 + line.li * lh;
      let prevSpace = true;
      line.units = line.chars.map((c, k) => { const u = { s: c.ch, x: x0 + c.x, w: c.w, baseY: line.baseY, li: line.li, wordStart: prevSpace && !/^\s+$/.test(c.ch), lineStart: k === 0 }; prevSpace = /^\s+$/.test(c.ch); return u; });
      units.push(...line.units);
    }
    return { laid, units, fontStr, lh, maxW, pad, w: maxW + pad * 2, h: lines.length * lh + pad * 2, totalChars: laid.reduce((a, l) => a + l.chars.length, 0) };
  }

  function renderTextContent(ctx, layer, w, h) {
    const t = layer.text;
    const L = textLayout(layer);
    ctx.clearRect(0, 0, w, h);
    ctx.font = L.fontStr;
    ctx.fillStyle = t.color;
    ctx.textBaseline = 'alphabetic';
    for (const u of L.units) ctx.fillText(u.s, u.x, u.baseY);
  }

  function renderDrawingContent(ctx, layer) {
    ctx.clearRect(0, 0, layer.w, layer.h);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const s of layer.drawing.strokes) {
      ctx.strokeStyle = s.color;
      ctx.globalAlpha = s.alpha ?? 1;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      const p = s.pts;
      ctx.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /* ═══════════════ plan building (strokes & reveal orders) ═══════════════ */
  function planKey(layer) {
    const a = layer.anim;
    return [contentKey(layer), a.style, a.dir, a.algo, a.sensitivity, a.strokeWidth, layer.type === 'text' && layer.text ? layer.text.underline : '', a.inkMode || '', a.inkColor || '', a.lineFrac || ''].join('|');
  }

  function planFor(project, layer) {
    const key = planKey(layer);
    if (layer._plan && layer._planKey === key) return layer._plan;
    const plan = buildPlan(project, layer);
    layer._plan = plan; layer._planKey = key;
    return plan;
  }

  function buildPlan(project, layer) {
    const content = layerContent(project, layer);
    const a = layer.anim;
    const plan = { content, strokes: [], totalLen: 0, dabs: null, tiles: null, text: null, w: content.width, h: content.height };
    const style = a.style;

    if (useTfx(layer)) {
      // v3 text animation engine (textfx.js): handwriting, write-on, kinetic word styles, highlighter band
      const L = textLayout(layer);
      plan.text = L; plan.accentStrokes = underlineStrokes(plan, layer);
      if (layer.text.underline === 'sweep') plan.band = SD.textfx.buildBand(layer, L, layer.text.hlColor || '#FFE45C', layer.text.hlAlpha ?? 0.5);
      plan.tfx = style === 'pro' ? 'handwrite' : style;
      if (plan.tfx === 'handwrite') plan.hw = SD.textfx.buildHandwrite(layer, L);
      return plan;
    }

    if (usePro(layer)) {
      // v2 PRO draw-on: outline traced by one moving tip, then colour-in (see prodraw.js)
      const isText = layer.type === 'text';
      const tl = isText ? textLayout(layer) : null;
      plan.pro = SD.prodraw.buildPlan(content, {
        ink: isText ? 'alpha' : (a.inkMode || 'dark'), order: isText ? 'ltr' : 'rows',
        lineH: tl ? tl.lh : undefined, inkColor: isText ? null : (a.inkColor || null),
        lineFrac: a.lineFrac || undefined,
      });
      plan.totalLen = plan.pro.inkLen;
      if (isText) { plan.text = tl; plan.accentStrokes = underlineStrokes(plan, layer); }
      return plan;
    }

    if (layer.type === 'annotate' && SD.annotate) {
      const st = annotateStrokes(layer);
      plan.strokes = st; plan.totalLen = st.totalLen || 0; plan.annotate = true;
      return plan;
    }
    if (layer.type === 'drawing') {
      // replay the user's own strokes with their colors & widths
      let total = 0;
      plan.strokes = layer.drawing.strokes.map((s) => {
        const n = s.pts.length / 2;
        const cum = new Float32Array(n);
        let d = 0;
        for (let i = 1; i < n; i++) { d += Math.hypot(s.pts[i * 2] - s.pts[i * 2 - 2], s.pts[i * 2 + 1] - s.pts[i * 2 - 1]); cum[i] = d; }
        const st = { pts: new Float32Array(s.pts), cum, len: d, start: total, color: s.color, width: s.width, alpha: s.alpha ?? 1 };
        total += d;
        return st;
      });
      plan.totalLen = total;
    } else if (layer.type === 'shape' || layer.type === 'icon') {
      const vec = layer.type === 'shape' ? SD.tools.shapeStrokes(layer) : SD.tools.iconStrokes(layer);
      let total = 0;
      plan.strokes = vec.map((v) => {
        const n = v.pts.length / 2;
        const cum = new Float32Array(n);
        let d = 0;
        for (let i = 1; i < n; i++) { d += Math.hypot(v.pts[i * 2] - v.pts[i * 2 - 2], v.pts[i * 2 + 1] - v.pts[i * 2 - 1]); cum[i] = d; }
        const st = { pts: new Float32Array(v.pts), cum, len: d, start: total, color: v.color, width: v.width, alpha: v.alpha ?? 1 };
        total += d;
        return st;
      });
      plan.totalLen = total;
    } else if (layer.type === 'svg' && layer.svg.strokes && layer.svg.strokes.length) {
      // traced SVG path data — real pen order from the file
      const sx = layer.w / layer.svg.vbW, sy = layer.h / layer.svg.vbH;
      let total = 0;
      plan.strokes = layer.svg.strokes.map((v) => {
        const n = v.pts.length / 2;
        const pts = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) { pts[i * 2] = v.pts[i * 2] * sx; pts[i * 2 + 1] = v.pts[i * 2 + 1] * sy; }
        const cum = new Float32Array(n);
        let d = 0;
        for (let i = 1; i < n; i++) { d += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]); cum[i] = d; }
        const st = { pts, cum, len: d, start: total, color: v.color, width: (v.width || a.strokeWidth) * Math.max(sx, sy) };
        total += d;
        return st;
      });
      plan.totalLen = total;
    } else {
      // raster content (image / text) → detect & trace
      const order = layer.type === 'text' ? 'text' : (a.dir === 'random' ? 'random' : a.dir);
      let inkPlan;
      if (layer.type === 'text') {
        // text: skeletonize the exact glyph fill → genuine handwriting strokes
        const tl = textLayout(layer);
        inkPlan = SD.ink.buildInkPlan(content, { order, fillAlpha: true, skeleton: true, textLineH: tl.lh || undefined });
        if (inkPlan.strokeW) for (const st of inkPlan.strokes) st.width = inkPlan.strokeW;
      } else {
        inkPlan = SD.ink.buildInkPlan(content, { algo: a.algo, sensitivity: a.sensitivity, order });
      }
      plan.strokes = inkPlan.strokes;
      plan.totalLen = inkPlan.totalLen;
      if (layer.type === 'text') {
        plan.text = textLayout(layer);
        plan.accentStrokes = underlineStrokes(plan, layer); // drawn over the revealed color at the end
      }
    }
    return plan;
  }

  const TFX = new Set(['handwrite', 'pro', 'writeon', 'wordpop', 'wordslide', 'scalein', 'maskwipe']);
  function useTfx(layer) { return !!(SD.textfx && layer.type === 'text' && layer.anim && !layer.anim.legacy && TFX.has(layer.anim.style)); }
  function accentHas(plan) { return !!(plan.band || (plan.accentStrokes && plan.accentStrokes.length)); }
  function renderTfx(layer, plan, q, ctx) {
    const F = SD.textfx, L = plan.text;
    switch (plan.tfx) {
      case 'handwrite': return F.renderHandwrite(plan.hw, plan.content, q, ctx);
      case 'writeon': return F.renderWriteOn(layer, L, plan.content, q, ctx, plan);
      case 'wordpop': case 'wordslide': F.renderWords(plan.tfx, layer, L, plan.content, q, ctx, plan); return null;
      case 'scalein': F.renderScaleIn(layer, L, plan.content, q, ctx); return null;
      case 'maskwipe': F.renderMaskWipe(layer, L, plan.content, q, ctx, layer.text.barColor || layer.text.hlColor); return null;
    }
    ctx.drawImage(plan.content, 0, 0); return null;
  }
  function tfxTip(layer, plan, p) {
    const wp = accentHas(plan) ? 1 - ACCENT_PORTION : 1;
    if (p < wp) { const q = p / wp; if (plan.tfx === 'handwrite') return SD.textfx.tipHandwrite(plan.hw, q); if (plan.tfx === 'writeon') return SD.textfx.tipWriteOn(layer, plan.text, q, plan); return null; }
    const ap = U.clamp((p - wp) / ACCENT_PORTION, 0, 1);
    if (ap <= 0 || ap >= 1) return null;
    if (plan.band) return SD.textfx.bandTip(plan.band, ap);
    const ac = accentPlan(layer, plan); return headAt(ac, ap * ac.totalLen);
  }
  function drawTfxFinal(layer, plan, ctx) {
    if (plan.band) SD.textfx.drawBand(plan.band, ctx, 1);
    ctx.drawImage(plan.content, 0, 0);
    drawAccentFull(layer, plan, ctx);
  }

  /** layers drawn by the v2 PRO engine: style "pro" (images/raster), and text "handwrite" */
  function usePro(layer) {
    if (!SD.prodraw || !layer.anim) return false;
    if (layer.anim.legacy) return false; // opt-out: v1 stroke renderer
    const st = layer.anim.style;
    if (st === 'pro') return layer.type === 'image' || layer.type === 'text' || (layer.type === 'svg' && !(layer.svg && layer.svg.strokes && layer.svg.strokes.length));
    return st === 'handwrite' && layer.type === 'text';
  }

  function underlineStrokes(plan, layer) {
    const t = layer.text;
    if (!t || t.underline === 'none' || t.underline === 'sweep') return [];
    const L = plan.text;
    const y = L.h - L.pad * 0.5;
    const pts = [];
    if (t.underline === 'squiggle') {
      const amp = t.size * 0.06, wl = t.size * 0.28;
      for (let x = L.pad; x <= L.w - L.pad; x += 3) pts.push(x, y + Math.sin((x - L.pad) / wl * Math.PI * 2) * amp);
    } else if (t.underline === 'highlight') {
      const hy = L.pad + (L.laid.length * L.lh) / 2;
      for (let x = L.pad; x <= L.w - L.pad; x += 4) pts.push(x, hy);
      const len = Math.max(1, L.w - L.pad * 2);
      return [{ pts: new Float32Array(pts), cum: cumOf(pts), len, start: 0, width: L.laid.length * L.lh * 0.72, alpha: 0.42, color: t.color, highlight: true }];
    } else {
      for (let x = L.pad; x <= L.w - L.pad; x += 4) pts.push(x, y);
    }
    const len = Math.max(1, L.w - L.pad * 2);
    return [{ pts: new Float32Array(pts), cum: cumOf(pts), len, start: 0, width: Math.max(2, t.size * 0.05), color: t.color, alpha: 1 }];
  }
  function cumOf(pts) {
    const n = pts.length / 2, cum = new Float32Array(n);
    let d = 0;
    for (let i = 1; i < n; i++) { d += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]); cum[i] = d; }
    return cum;
  }

  /* ═══════════════ incremental stroke painter ═══════════════ */
  function strokeColorFor(layer, stroke, distAlong) {
    if (stroke.color) return stroke.color;
    const a = layer.anim;
    if (a.rainbow) return U.hsl((distAlong * 0.35) % 360, 85, 55);
    return a.strokeColor;
  }

  /** draw stroke segments of plan into ctx until `limit` px of total path length; from `fromDist` (skip earlier) */
  function paintStrokes(ctx, plan, layer, fromDist, limit, opts = {}) {
    const a = layer.anim;
    const jit = (opts.jitter ?? a.jitter) / 100 * 3;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let si = 0; si < plan.strokes.length; si++) {
      const s = plan.strokes[si];
      const sEnd = s.start + s.len;
      if (sEnd <= fromDist || s.len <= 0) continue;
      if (s.start >= limit) break;
      const localFrom = Math.max(0, fromDist - s.start);
      const localTo = Math.min(s.len, limit - s.start);
      if (localTo <= localFrom) continue;
      const pts = s.pts, n = s.cum.length;
      // binary search the index range
      let i0 = bisect(s.cum, localFrom), i1 = bisect(s.cum, localTo);
      ctx.strokeStyle = strokeColorFor(layer, s, s.start);
      ctx.globalAlpha = (s.alpha ?? 1) * (opts.alpha ?? 1);
      ctx.lineWidth = s.width || a.strokeWidth;
      const rndSeed = U.hashStr(layer.id + ':' + si);
      const rnd = U.mulberry32(rndSeed);
      ctx.beginPath();
      ctx.moveTo(pts[i0 * 2], pts[i0 * 2 + 1]);
      for (let i = Math.max(1, i0); i <= i1 && i < n; i++) {
        const jx = jit ? (rnd() - 0.5) * jit : 0, jy = jit ? (rnd() - 0.5) * jit : 0;
        ctx.lineTo(pts[i * 2] + jx, pts[i * 2 + 1] + jy);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  function bisect(cum, v) {
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < v) lo = mid + 1; else hi = mid; }
    return lo;
  }

  /** point + tangent at `distAlong` total path distance */
  function headAt(plan, distAlong) {
    if (!plan.strokes.length || plan.totalLen <= 0) return null;
    distAlong = U.clamp(distAlong, 0, plan.totalLen - 0.001);
    for (const s of plan.strokes) {
      if (distAlong > s.start + s.len) continue;
      const local = distAlong - s.start;
      const i = Math.min(bisect(s.cum, local), s.cum.length - 1);
      const i0 = Math.max(0, i - 1), i1 = Math.min(s.cum.length - 1, i + 1);
      return {
        x: s.pts[i * 2], y: s.pts[i * 2 + 1],
        angle: Math.atan2(s.pts[i1 * 2 + 1] - s.pts[i0 * 2 + 1], s.pts[i1 * 2] - s.pts[i0 * 2]),
        stroke: s,
      };
    }
    const last = plan.strokes[plan.strokes.length - 1];
    const n = last.cum.length;
    return { x: last.pts[(n - 1) * 2], y: last.pts[(n - 1) * 2 + 1], angle: 0, stroke: last };
  }

  /* ═══════════════ style renderers ═══════════════ */
  /* Each returns {head:{x,y,angle}|null, still:boolean} — head feeds the hand overlay */

  function getProg(layer, plan) {
    // persistent progress canvas for incremental styles, keyed per plan object
    if (!plan._prog) {
      plan._prog = U.makeCanvas(plan.w, plan.h);
      plan._progP = -1;
      plan._progCtx = plan._prog.getContext('2d', { willReadFrequently: true });
    }
    return plan;
  }

  function drawStrokesTo(layer, plan, dist) {
    const P = getProg(layer, plan);
    const ctx = P._progCtx;
    if (P._progP < 0 || dist < P._progP - 0.5) { ctx.clearRect(0, 0, plan.w, plan.h); P._progP = 0; }
    if (dist > P._progP) paintStrokes(ctx, plan, layer, P._progP, dist);
    P._progP = dist;
    return P._prog;
  }

  function dabList(plan, optKey) {
    if (!plan._dabLists) plan._dabLists = {};
    let d = plan._dabLists[optKey];
    if (!d) { d = SD.ink.revealOrder(plan.w, plan.h, DAB_ORDERS[optKey](plan)); plan._dabLists[optKey] = d; }
    return d;
  }
  function dabMaskTo(plan, count, optKey) {
    if (!plan._masks) plan._masks = {};
    let M = plan._masks[optKey];
    if (!M) {
      M = plan._masks[optKey] = { canvas: U.makeCanvas(plan.w, plan.h), ctx: null, p: -1 };
      M.ctx = M.canvas.getContext('2d', { willReadFrequently: true });
    }
    const dabs = dabList(plan, optKey);
    count = Math.min(count, dabs.length);
    if (M.p < 0 || count < M.p) { M.ctx.clearRect(0, 0, plan.w, plan.h); M.p = 0; }
    if (count > M.p) {
      const c = M.ctx;
      c.fillStyle = '#fff';
      c.beginPath();
      for (let i = M.p; i < count; i++) {
        const d = dabs[i];
        c.moveTo(d.x + d.r, d.y);
        c.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      }
      c.fill();
      M.p = count;
    }
    return M;
  }
  const DAB_ORDERS = {
    spiral: (p) => ({ type: 'spiral' }),
    radial: (p) => ({ type: 'radial' }),
    scatter: (p) => ({ type: 'scatter' }),
    fill: (p) => ({ type: 'serpentine', step: Math.max(12, Math.min(p.w, p.h) / 22) }),
    ltr: (p) => ({ type: 'ltr' }), rtl: (p) => ({ type: 'rtl' }), ttb: (p) => ({ type: 'ttb' }), btt: (p) => ({ type: 'btt' }),
  };

  /** stateless: content visible through a dab mask at progress */
  function paintMaskedContent(ctx, plan, layer, dabKey, p) {
    const dabs = dabList(plan, dabKey);
    const M = dabMaskTo(plan, Math.ceil(dabs.length * U.clamp(p, 0, 1)), dabKey);
    if (!plan._maskedBuf) { plan._maskedBuf = U.makeCanvas(plan.w, plan.h); plan._maskedCtx = plan._maskedBuf.getContext('2d'); }
    const b = plan._maskedCtx;
    b.clearRect(0, 0, plan.w, plan.h);
    b.globalCompositeOperation = 'source-over';
    b.drawImage(plan.content, 0, 0);
    b.globalCompositeOperation = 'destination-in';
    b.drawImage(M.canvas, 0, 0);
    b.globalCompositeOperation = 'source-over';
    ctx.drawImage(plan._maskedBuf, 0, 0);
    const d = dabs[Math.max(0, Math.min(dabs.length - 1, Math.ceil(dabs.length * p) - 1))];
    return d ? { x: d.x, y: d.y, angle: 0 } : null;
  }

  /** stateless tiles count helper */
  function tilesFor(plan) {
    if (!plan._tiles) plan._tiles = SD.ink.tileOrder(plan.w, plan.h, { cols: 5, rows: 4 });
    return plan._tiles;
  }

  const DRAW_PORTION = 0.72; // for draw styles: how much of p is stroke-drawing
  const ACCENT_PORTION = 0.22; // underline/highlight swipe at the end (text layers)

  /* accessory plan for text underline/highlight accents */
  function accentPlan(layer, plan) {
    if (!plan._accentPlan) {
      let total = 0;
      for (const s of plan.accentStrokes) { s.start = total; total += s.len; }
      plan._accentPlan = { strokes: plan.accentStrokes, totalLen: total, w: plan.w, h: plan.h };
    }
    return plan._accentPlan;
  }
  function paintAccentTo(layer, plan, ap) {
    const acc = accentPlan(layer, plan);
    if (!plan._accentCanvas) {
      plan._accentCanvas = U.makeCanvas(plan.w, plan.h);
      plan._accentP = -1;
      plan._accentCtx = plan._accentCanvas.getContext('2d');
    }
    const c = plan._accentCtx;
    const dist = U.clamp(ap, 0, 1) * acc.totalLen;
    if (plan._accentP < 0 || dist < plan._accentP - 0.5) { c.clearRect(0, 0, plan.w, plan.h); plan._accentP = 0; }
    if (dist > plan._accentP) paintStrokes(c, acc, layer, plan._accentP, dist);
    plan._accentP = dist;
    return plan._accentCanvas;
  }
  function drawAccentFull(layer, plan, ctx) {
    if (!plan.accentStrokes || !plan.accentStrokes.length) return;
    ctx.drawImage(paintAccentTo(layer, plan, 1), 0, 0);
  }

  const styles = {
    none(layer, plan, p, ctx) { ctx.drawImage(plan.content, 0, 0); return {}; },

    draw(layer, plan, p, ctx) {
      const a = layer.anim;
      if (plan.annotate) {
        const dist = U.clamp(p, 0, 1) * plan.totalLen;
        SD.annotate.paint(ctx, plan.strokes, dist);
        return p < 1 ? { head: headAt(plan, dist) } : {};
      }
      const hasAccent = layer.type === 'text' && plan.accentStrokes && plan.accentStrokes.length;
      const reveal = a.fillReveal;
      const accentP = hasAccent ? ACCENT_PORTION : 0;
      const split = (reveal ? DRAW_PORTION : 1) * (1 - accentP);
      let out;
      if (p < split) {
        const dist = U.clamp(p / split, 0, 1) * plan.totalLen;
        ctx.drawImage(drawStrokesTo(layer, plan, dist), 0, 0);
        out = { head: headAt(plan, dist) };
      } else {
        if (reveal) {
          const q = U.smoothstep(U.clamp((p - split) / (1 - split - accentP), 0, 1));
          ctx.globalAlpha = 1 - q; ctx.drawImage(drawStrokesTo(layer, plan, plan.totalLen), 0, 0);
          ctx.globalAlpha = q; ctx.drawImage(plan.content, 0, 0);
          ctx.globalAlpha = 1;
        } else {
          ctx.drawImage(drawStrokesTo(layer, plan, plan.totalLen), 0, 0);
        }
        if (hasAccent) {
          const ap = U.clamp((p - (1 - accentP)) / accentP, 0, 1);
          if (ap > 0) {
            ctx.drawImage(paintAccentTo(layer, plan, ap), 0, 0);
            out = { head: headAt(accentPlan(layer, plan), ap * accentPlan(layer, plan).totalLen) };
          }
        }
      }
      return out || {};
    },

    drawfill(layer, plan, p, ctx) {
      const split = 0.6;
      const dp = U.clamp(p / split, 0, 1);
      const dist = dp * plan.totalLen;
      ctx.drawImage(drawStrokesTo(layer, plan, dist), 0, 0);
      if (p >= split) {
        const q = (p - split) / (1 - split);
        paintMaskedContent(ctx, plan, layer, 'fill', U.smoothstep(q));
        if (q > 0.97) { ctx.save(); ctx.globalAlpha = (q - 0.97) / 0.03; ctx.drawImage(plan.content, 0, 0); ctx.restore(); }
        if (q < 1) { // redraw outlines crisply on top of partial fill
          ctx.globalAlpha = Math.max(0, 1 - q * 0.6);
          ctx.drawImage(drawStrokesTo(layer, plan, plan.totalLen), 0, 0);
          ctx.globalAlpha = 1;
        } else ctx.drawImage(plan.content, 0, 0);
        return {};
      }
      return { head: headAt(plan, dist) };
    },

    chalk(layer, plan, p, ctx) {
      // two-pass jittered stroke = chalk texture
      const dist = p * plan.totalLen;
      const P = getProg(layer, plan);
      const c = P._progCtx;
      if (P._progP < 0 || dist < P._progP - 0.5) { c.clearRect(0, 0, plan.w, plan.h); P._progP = 0; }
      if (dist > P._progP) {
        paintStrokes(c, plan, layer, P._progP, dist, { jitter: Math.max(layer.anim.jitter, 28), alpha: 0.92 });
        paintStrokes(c, plan, layer, P._progP, dist, { jitter: 55, alpha: 0.35 });
      }
      P._progP = dist;
      ctx.save();
      if (layer.anim.fillReveal && p > 0.8) {
        const q = U.smoothstep((p - 0.8) / 0.2);
        ctx.globalAlpha = 1 - q; ctx.drawImage(P._prog, 0, 0);
        ctx.globalAlpha = q; ctx.drawImage(plan.content, 0, 0);
      } else ctx.drawImage(P._prog, 0, 0);
      ctx.restore();
      if (p < 0.98) return { head: headAt(plan, dist) };
      return {};
    },

    sketch(layer, plan, p, ctx) {
      // pass 1: loose light lines · pass 2: confident dark lines · optional settle to color
      const a = layer.anim;
      const p1 = U.clamp(p / 0.5, 0, 1), p2 = U.clamp((p - 0.4) / 0.5, 0, 1);
      const P = plan._sketchBuf || (plan._sketchBuf = U.makeCanvas(plan.w, plan.h));
      const c = P.getContext('2d');
      c.clearRect(0, 0, plan.w, plan.h);
      if (p1 > 0) paintStrokes(c, plan, layer, 0, p1 * plan.totalLen, { jitter: 60, alpha: 0.28 });
      if (p2 > 0) paintStrokes(c, plan, layer, 0, p2 * plan.totalLen, { jitter: 10, alpha: 1 });
      if (a.fillReveal && p > 0.9) {
        const q = (p - 0.9) / 0.1;
        ctx.drawImage(P, 0, 0);
        ctx.globalAlpha = q; ctx.drawImage(plan.content, 0, 0); ctx.globalAlpha = 1;
      } else ctx.drawImage(P, 0, 0);
      if (p < 0.9) return { head: headAt(plan, plan.totalLen * (p < 0.4 ? p1 : p2)) };
      return {};
    },

    /* v3 text engine: animate, then the accent (underline / highlighter band) with the hand */
    tfx(layer, plan, p, ctx) {
      const has = accentHas(plan), wp = has ? 1 - ACCENT_PORTION : 1;
      if (p < wp || !has) { const h = renderTfx(layer, plan, U.clamp(p / wp, 0, 1), ctx); return h ? { head: h } : {}; }
      const ap = U.clamp((p - wp) / ACCENT_PORTION, 0, 1);
      let h = null;
      if (plan.band) { h = SD.textfx.drawBand(plan.band, ctx, ap); ctx.drawImage(plan.content, 0, 0); }
      else { ctx.drawImage(plan.content, 0, 0); ctx.drawImage(paintAccentTo(layer, plan, ap), 0, 0); if (ap < 1) h = headAt(accentPlan(layer, plan), ap * accentPlan(layer, plan).totalLen); }
      return h && ap < 1 ? { head: h } : {};
    },

    handwrite(layer, plan, p, ctx) { return plan.pro ? styles.pro(layer, plan, p, ctx) : styles.draw(layer, plan, p, ctx); },

    /* v2 PRO: outline by one moving pen, pen lifts between strokes, then colour-in rows (text: writes letter by letter) */
    pro(layer, plan, p, ctx) {
      if (!plan.pro) return styles.drawfill(layer, plan, p, ctx);
      const hasAccent = layer.type === 'text' && plan.accentStrokes && plan.accentStrokes.length;
      const wp = hasAccent ? 1 - ACCENT_PORTION : 1;
      const q = U.clamp(p / wp, 0, 1);
      SD.prodraw.render(plan.pro, q, ctx);
      if (q < 1) { const tp = SD.prodraw.tipAt(plan.pro, q); return tp ? { head: { x: tp.x, y: tp.y, angle: 0, down: tp.down, lift: tp.lift } } : {}; }
      if (hasAccent) {
        const ap = U.clamp((p - wp) / ACCENT_PORTION, 0, 1);
        if (ap > 0) {
          ctx.drawImage(paintAccentTo(layer, plan, ap), 0, 0);
          if (ap < 1) return { head: headAt(accentPlan(layer, plan), ap * accentPlan(layer, plan).totalLen) };
        }
      }
      return {};
    },

    typewriter(layer, plan, p, ctx, tSec) {
      const L = plan.text || (plan.text = textLayout(layer));
      const n = Math.floor(p * L.totalChars);
      const t = layer.text;
      ctx.font = L.fontStr;
      ctx.fillStyle = t.color;
      ctx.textBaseline = 'alphabetic';
      let count = 0, caret = null;
      outer: for (const line of L.laid) {
        let x0 = L.pad;
        if (t.align === 'center') x0 = L.pad + (L.maxW - line.w) / 2;
        else if (t.align === 'right') x0 = L.pad + (L.maxW - line.w);
        const y = L.pad + t.size * 0.82 + line.li * L.lh;
        for (const ch of line.chars) {
          if (count >= n) { caret = { x: x0 + ch.x, y, size: t.size }; break outer; }
          ctx.fillText(ch.ch, x0 + ch.x, y);
          count++;
          caret = { x: x0 + ch.x + ch.w + (t.spacing || 0), y, size: t.size };
        }
      }
      // blinking caret
      if (caret && p < 1 && (tSec * 2.2) % 1 < 0.75) {
        ctx.fillRect(caret.x + 1, caret.y - caret.size * 0.85, Math.max(2, caret.size * 0.045), caret.size * 0.95);
      }
      // underline/highlight swipe in the last stretch
      if (plan.accentStrokes && plan.accentStrokes.length && p > 0.85) {
        ctx.drawImage(paintAccentTo(layer, plan, (p - 0.85) / 0.15), 0, 0);
      }
      return caret && p < 1 ? { head: { x: caret.x, y: caret.y - caret.size * 0.4, angle: 0 }, noHand: true } : {};
    },

    scan(layer, plan, p, ctx) {
      const a = layer.anim;
      const horiz = a.dir === 'ltr' || a.dir === 'rtl' || a.dir === 'random' || a.dir === 'center';
      const rev = a.dir === 'rtl' || a.dir === 'btt';
      ctx.save();
      ctx.beginPath();
      let head;
      if (horiz) {
        const x = rev ? plan.w * (1 - p) : plan.w * p;
        if (rev) ctx.rect(x, 0, plan.w - x, plan.h); else ctx.rect(0, 0, x, plan.h);
        head = { x, y: plan.h / 2, angle: rev ? Math.PI : 0 };
      } else {
        const y = rev ? plan.h * (1 - p) : plan.h * p;
        if (rev) ctx.rect(0, y, plan.w, plan.h - y); else ctx.rect(0, 0, plan.w, y);
        head = { x: plan.w / 2, y, angle: rev ? -Math.PI / 2 : Math.PI / 2 };
      }
      ctx.clip();
      ctx.drawImage(plan.content, 0, 0);
      ctx.restore();
      // scan glow line
      if (p > 0 && p < 1) {
        ctx.save();
        ctx.strokeStyle = U.rgba(layer.anim.strokeColor, 0.55);
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        if (horiz) { ctx.moveTo(head.x, 0); ctx.lineTo(head.x, plan.h); } else { ctx.moveTo(0, head.y); ctx.lineTo(plan.w, head.y); }
        ctx.stroke();
        ctx.restore();
      }
      return p < 1 ? { head } : {};
    },

    chunks(layer, plan, p, ctx) {
      const tiles = tilesFor(plan);
      const n = tiles.length;
      for (let i = 0; i < n; i++) {
        const t0 = (i / n) * 0.82;
        const q = U.clamp((p - t0) / 0.12, 0, 1);
        if (q <= 0) continue;
        const t = tiles[i];
        ctx.save();
        ctx.globalAlpha = q;
        const grow = U.lerp(0.6, 1, U.applyEase('bounceSoft', q));
        ctx.translate(t.x + t.w / 2, t.y + t.h / 2);
        ctx.scale(grow, grow);
        ctx.drawImage(plan.content, t.x, t.y, t.w, t.h, -t.w / 2, -t.h / 2, t.w, t.h);
        ctx.restore();
      }
      const i = Math.min(n - 1, Math.floor(p * n));
      const t = tiles[i];
      return p < 1 ? { head: { x: t.x + t.w / 2, y: t.y + t.h / 2, angle: 0 } } : {};
    },

    spiral(layer, plan, p, ctx) { const head = paintMaskedContent(ctx, plan, layer, 'spiral', U.smoothstep(p)); return p < 1 ? { head } : {}; },
    radial(layer, plan, p, ctx) { const head = paintMaskedContent(ctx, plan, layer, 'radial', U.smoothstep(p)); return p < 1 ? { head } : {}; },

    wipe(layer, plan, p, ctx) {
      const a = layer.anim;
      const horiz = a.dir === 'ltr' || a.dir === 'rtl' || a.dir === 'center' || a.dir === 'random';
      const rev = a.dir === 'rtl' || a.dir === 'btt';
      const len = horiz ? plan.w : plan.h;
      const feather = Math.min(plan.w, plan.h) * 0.12 + 20;
      const v = p * (len + feather); // visible frontier incl. feather
      if (!plan._wipeBuf) { plan._wipeBuf = U.makeCanvas(plan.w, plan.h); plan._wipeCtx = plan._wipeBuf.getContext('2d'); }
      const b = plan._wipeCtx;
      b.clearRect(0, 0, plan.w, plan.h);
      b.globalCompositeOperation = 'source-over';
      b.drawImage(plan.content, 0, 0);
      b.globalCompositeOperation = 'destination-in';
      // alpha mask: fully visible behind frontier, feathered edge at frontier
      const x0 = rev ? len - v : v - feather, x1 = rev ? len - v + feather : v;
      let g;
      if (horiz) g = b.createLinearGradient(rev ? plan.w : 0, 0, rev ? 0 : plan.w, 0);
      else g = b.createLinearGradient(0, rev ? plan.h : 0, 0, rev ? 0 : plan.h);
      const s0 = U.clamp(x0 / len, 0, 1), s1 = U.clamp(x1 / len, 0, 1);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(s0, 'rgba(255,255,255,1)');
      g.addColorStop(s1, 'rgba(255,255,255,0)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      b.fillStyle = g;
      b.fillRect(0, 0, plan.w, plan.h);
      b.globalCompositeOperation = 'source-over';
      ctx.drawImage(plan._wipeBuf, 0, 0);
      const headPos = horiz ? { x: rev ? plan.w - v : v, y: plan.h / 2 } : { x: plan.w / 2, y: rev ? plan.h - v : v };
      return p < 1 ? { head: { ...headPos, angle: 0 } } : {};
    },

    fade(layer, plan, p, ctx) { ctx.globalAlpha = U.smoothstep(p); ctx.drawImage(plan.content, 0, 0); ctx.globalAlpha = 1; return {}; },

    pop(layer, plan, p, ctx) {
      const q = U.clamp(p, 0, 1);
      const s = q < 0.7 ? U.smoothstep(q / 0.7) * 1.06 : 1.06 - (q - 0.7) / 0.3 * 0.06;
      ctx.save();
      ctx.translate(plan.w / 2, plan.h / 2);
      ctx.scale(s, s);
      ctx.globalAlpha = U.clamp(q * 2.5, 0, 1);
      ctx.drawImage(plan.content, -plan.w / 2, -plan.h / 2);
      ctx.restore();
      return {};
    },

    slide(layer, plan, p, ctx) {
      const a = layer.anim;
      const e = U.applyEase('easeOut', p);
      const off = (1 - e);
      let dx = 0, dy = 0;
      if (a.dir === 'rtl') dx = plan.w * off; else if (a.dir === 'ttb') dy = -plan.h * off; else if (a.dir === 'btt') dy = plan.h * off; else dx = -plan.w * off;
      ctx.globalAlpha = U.clamp(p * 3, 0, 1);
      ctx.drawImage(plan.content, dx, dy);
      ctx.globalAlpha = 1;
      return p < 0.85 ? { head: { x: dx + plan.w / 2, y: dy + plan.h / 2, angle: 0 } } : {};
    },

    rise(layer, plan, p, ctx) {
      const e = U.applyEase('easeOut', p);
      ctx.globalAlpha = U.clamp(p * 2.5, 0, 1);
      ctx.drawImage(plan.content, 0, plan.h * 0.25 * (1 - e));
      ctx.globalAlpha = 1;
      return {};
    },
  };

  /* exit animations (applied during scene tail) */
  function applyExit(layer, plan, exitP, ctx) {
    const style = layer.anim.exitStyle;
    if (exitP <= 0 || style === 'none') return;
    if (style === 'fade') { ctx.globalAlpha = 1 - exitP; }
    else if (style === 'shrink') {
      const s = 1 - exitP;
      ctx.translate(plan.w / 2, plan.h / 2); ctx.scale(Math.max(0.001, s), Math.max(0.001, s)); ctx.translate(-plan.w / 2, -plan.h / 2);
      ctx.globalAlpha = 1 - exitP * exitP;
    } else if (style === 'slide') { ctx.translate(plan.w * exitP, 0); ctx.globalAlpha = 1 - exitP * 0.4; }
    else if (style === 'dissolve' || style === 'erase') {
      ctx.globalAlpha = 1 - U.smoothstep(exitP);
    }
  }

  /* ═══════════════ camera ═══════════════ */
  function evalCamera(project, scene, t) {
    const cam = scene.camera;
    const neutral = { x: 0.5, y: 0.5, zoom: 1 };
    let out = neutral;
    if (cam && cam.enabled && cam.keys && cam.keys.length) {
      const keys = cam._sorted && cam._sortedSrc === cam.keys ? cam._sorted : (cam._sortedSrc = cam.keys, cam._sorted = cam.keys.slice().sort((a, b) => a.t - b.t));
      const last = keys[keys.length - 1];
      if (t <= keys[0].t) out = { x: keys[0].x, y: keys[0].y, zoom: keys[0].zoom };
      else if (t >= last.t) out = { x: last.x, y: last.y, zoom: last.zoom };
      else for (let i = 0; i < keys.length - 1; i++) {
        const k0 = keys[i], k1 = keys[i + 1];
        if (t >= k0.t && t <= k1.t) {
          const p = U.applyEase('easeInOut', (t - k0.t) / Math.max(0.001, k1.t - k0.t));
          out = { x: U.lerp(k0.x, k1.x, p), y: U.lerp(k0.y, k1.y, p), zoom: U.lerp(k0.zoom, k1.zoom, p) };
          break;
        }
      }
    }
    if (cam && cam.drift) { // v2: gentle hand-held drift so the board never sits dead still
      const amp = typeof cam.drift === 'number' ? cam.drift : 1;
      out = { x: out.x + 0.0025 * amp * Math.sin(t * 0.37 + 1.3), y: out.y + 0.002 * amp * Math.sin(t * 0.29), zoom: out.zoom * (1 + 0.006 * amp * (0.5 + 0.5 * Math.sin(t * 0.21 - 1.57))) };
    }
    if (cam && (cam.drift || cam.auto) && out.zoom >= 1) { // keep the view on the board (no empty edges)
      const h = 0.5 / out.zoom;
      out.x = U.clamp(out.x, h, 1 - h); out.y = U.clamp(out.y, h, 1 - h);
    }
    return out;
  }

  /* v2 auto camera: eased push-ins to each drawing beat (annotations keep the camera on what they mark),
     never a punch-in at t=0, slow push during long static holds, and back to wide for the scene's end. */
  function autoCamera(project, scene, opts = {}) {
    const cw = project.canvas.width, ch = project.canvas.height;
    const maxZ = opts.maxZoom || 1.32;
    const bias = opts.captionBias || 0; // keep the subject above a caption band
    const layers = scene.layers.filter((l) => l.visible !== false && l.type !== 'audio').slice().sort((a, b) => a.start - b.start);
    const keys = [{ t: 0, x: 0.5, y: 0.5, zoom: 1 }];
    if (!layers.length) return keys;
    const beats = [];
    for (const l of layers) {
      const box = [l.x, l.y, l.x + l.w, l.y + l.h];
      const b = { t0: l.start, t1: l.start + l.duration, box };
      const prev = beats[beats.length - 1];
      // an annotation (or a layer overlapping the previous beat) joins it: union box, camera stays
      const overlap = prev && !(box[2] < prev.box[0] || box[0] > prev.box[2] || box[3] < prev.box[1] || box[1] > prev.box[3]);
      if (prev && (l.type === 'annotate' || (overlap && b.t0 - prev.t1 < 0.6))) {
        prev.box = [Math.min(prev.box[0], box[0]), Math.min(prev.box[1], box[1]), Math.max(prev.box[2], box[2]), Math.max(prev.box[3], box[3])];
        prev.t1 = Math.max(prev.t1, b.t1);
      } else beats.push(b);
    }
    const end = sceneDuration(project, scene);
    const fit = (b) => {
      const bw = Math.max(40, b.box[2] - b.box[0]), bh = Math.max(40, b.box[3] - b.box[1]);
      const z = U.clamp(Math.min(cw / (bw * 1.35), ch / (bh * (1.35 + bias * 2))), 1, maxZ);
      return { x: U.clamp((b.box[0] + b.box[2]) / 2 / cw, 0, 1), y: U.clamp((b.box[1] + b.box[3]) / 2 / ch + bias / z, 0, 1), zoom: z };
    };
    let lastT = 0, cur = keys[0];
    let seen = null; // v3: the camera follows the build and never crops what is already on the board
    beats.forEach((b, i) => {
      const u = seen ? [Math.min(seen[0], b.box[0]), Math.min(seen[1], b.box[1]), Math.max(seen[2], b.box[2]), Math.max(seen[3], b.box[3])] : b.box.slice();
      seen = u;
      const f = opts.cropOk ? fit(b) : fit({ box: u });
      const arrive = Math.max(lastT + 0.9, b.t0 + 0.35, i === 0 ? 0.9 : 0);
      const leave = Math.max(lastT + 0.05, arrive - 1.1);
      if (leave > lastT + 0.05) keys.push({ t: leave, x: cur.x, y: cur.y, zoom: cur.zoom });
      keys.push({ t: arrive, ...f });
      lastT = arrive; cur = f;
      const next = beats[i + 1];
      const idleTo = next ? next.t0 - 0.9 : end - 1.6;
      if (idleTo - Math.max(b.t1, arrive) > 1.6) { // board static for a while: slow push keeps it alive
        const t2 = idleTo; const z2 = Math.min(maxZ + 0.08, f.zoom * 1.035);
        keys.push({ t: t2, x: f.x, y: f.y, zoom: z2 }); lastT = t2; cur = { ...f, zoom: z2 };
      }
    });
    const wideT = Math.max(lastT + 0.9, end - 1.4);
    if (wideT < end + 0.01) keys.push({ t: wideT, x: 0.5, y: 0.5, zoom: 1 });
    return keys;
  }

  /* ═══════════════ backgrounds ═══════════════ */
  const BG_DEFS = {
    white: { name: 'White', color: '#fdfcf9', ink: '#222831' },
    black: { name: 'Black', color: '#14161c', ink: '#f2f4f8' },
    chalk: { name: 'Chalkboard', color: '#1e2622', ink: '#f4f2e8' },
    blueprint: { name: 'Blueprint', color: '#123f63', ink: '#eaf4ff' },
    kraft: { name: 'Kraft', color: '#c8a87b', ink: '#4a3721' },
    neon: { name: 'Neon dark', color: '#0a0c16', ink: '#41f2e8' },
    grid: { name: 'Grid paper', color: '#fdfcf9', ink: '#222831', grid: 'rgba(80,120,200,.18)' },
    dots: { name: 'Dot paper', color: '#fdfcf9', ink: '#222831', dots: 'rgba(80,120,200,.25)' },
    ruled: { name: 'Ruled', color: '#fdfcf9', ink: '#222831', ruled: 'rgba(80,120,200,.22)' },
    color: { name: 'Custom', color: '#f7f3ea', ink: '#222831' },
    studio: { name: 'Studio board', color: '#E8E8E6', ink: '#1A1A1A' },
  };

  function sceneBgColor(scene) {
    const def = BG_DEFS[scene.background.type] || BG_DEFS.white;
    return scene.background.type === 'color' ? (scene.background.color || '#f7f3ea') : def.color;
  }

  /* v2 board textures (presets): loaded once, drawn object-fit: cover */
  const texCache = new Map();
  function textureSync(url) {
    const e = texCache.get(url);
    if (e && e.ok) return e.img;
    if (!e) {
      const img = new Image(); const rec = { img, ok: false, p: null };
      rec.p = new Promise((res) => { img.onload = () => { rec.ok = true; U.bus.emit('layer-ready', null); res(img); }; img.onerror = () => res(null); });
      img.src = url; texCache.set(url, rec);
    }
    return null;
  }
  async function preloadTextures(project) {
    const urls = new Set();
    for (const sc of project.scenes) if (sc.background && sc.background.texture) urls.add(sc.background.texture);
    await Promise.all([...urls].map((u) => { textureSync(u); return texCache.get(u).p; }));
  }

  function backgroundCanvas(project, scene) {
    const bgt = scene.background.texture;
    const tex = bgt ? textureSync(bgt) : null;
    const key = [project.canvas.width, project.canvas.height, scene.background.type, scene.background.color, bgt || '', tex ? 1 : 0, scene.background.vignette || 0, scene.background.light || 0].join('|');
    if (scene._bg && scene._bgKey === key) return scene._bg;
    const cw = project.canvas.width, ch = project.canvas.height;
    const c = U.makeCanvas(cw, ch);
    const ctx = c.getContext('2d');
    const type = scene.background.type;
    ctx.fillStyle = sceneBgColor(scene);
    ctx.fillRect(0, 0, cw, ch);
    const def = BG_DEFS[type];
    if (def && def.grid) { drawGrid(ctx, cw, ch, 46 * (cw / 1920), def.grid, 'lines'); }
    if (def && def.dots) { drawGrid(ctx, cw, ch, 42 * (cw / 1920), def.dots, 'dots'); }
    if (def && def.ruled) { drawRuled(ctx, cw, ch, 52 * (cw / 1920), def.ruled); }
    if (type === 'blueprint') drawGrid(ctx, cw, ch, 60 * (cw / 1920), 'rgba(255,255,255,.14)', 'lines', 1.5);
    if (type === 'chalk') {
      drawGrid(ctx, cw, ch, 0, '', 'chalk');
      speckle(ctx, cw, ch, 900, 'rgba(255,255,255,.028)');
      smudges(ctx, cw, ch, 7, 'rgba(255,255,255,.04)');
    }
    if (type === 'kraft') { speckle(ctx, cw, ch, 2600, 'rgba(90,60,20,.05)'); speckle(ctx, cw, ch, 1600, 'rgba(255,240,210,.05)'); }
    if (type === 'neon') vignette(ctx, cw, ch, 'rgba(70,120,255,.10)');
    if (tex) {
      const sc = Math.max(cw / tex.naturalWidth, ch / tex.naturalHeight);
      const dw = tex.naturalWidth * sc, dh = tex.naturalHeight * sc;
      ctx.drawImage(tex, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
    }
    if (type === 'studio' && !tex) paintStudio(ctx, cw, ch);
    if (scene.background.light) studioLight(ctx, cw, ch, U.clamp(scene.background.light, 0, 1.5));
    if (scene.background.vignette) vignette(ctx, cw, ch, `rgba(0,0,0,${U.clamp(scene.background.vignette, 0, 1) * 0.5})`);
    scene._bg = c; scene._bgKey = key;
    return c;
  }
  /* v3 studio board: soft marker ghosting + fine grain (deterministic raster noise, no shapes) */
  function paintStudio(ctx, w, h) {
    const rnd = U.mulberry32(17);
    const sm = U.makeCanvas(14, 8), sx = sm.getContext('2d'), id = sx.createImageData(14, 8);
    for (let i = 0; i < 14 * 8; i++) { const v = 128 + (rnd() - 0.5) * 60; id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
    sx.putImageData(id, 0, 0);
    ctx.save(); ctx.globalAlpha = 0.07; ctx.globalCompositeOperation = 'overlay'; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(sm, 0, 0, w, h); ctx.restore();
    const gw = 512, gh = 512, g = U.makeCanvas(gw, gh), gx = g.getContext('2d'), gd = gx.createImageData(gw, gh);
    for (let i = 0; i < gw * gh; i++) { const v = 128 + (rnd() - 0.5) * 34; gd.data[i * 4] = gd.data[i * 4 + 1] = gd.data[i * 4 + 2] = v; gd.data[i * 4 + 3] = 255; }
    gx.putImageData(gd, 0, 0);
    ctx.save(); ctx.globalAlpha = 0.09; ctx.globalCompositeOperation = 'overlay'; ctx.fillStyle = ctx.createPattern(g, 'repeat'); ctx.fillRect(0, 0, w, h); ctx.restore();
  }
  /* v3 lighting: off-centre key light + soft studio falloff to the edges (works on any board) */
  function studioLight(ctx, w, h, k) {
    ctx.save();
    const g = ctx.createRadialGradient(w * 0.44, h * 0.36, 0, w * 0.44, h * 0.36, Math.max(w, h) * 0.75);
    g.addColorStop(0, `rgba(255,255,255,${0.22 * k})`); g.addColorStop(0.45, `rgba(255,255,255,${0.06 * k})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.globalCompositeOperation = 'soft-light'; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const v = ctx.createRadialGradient(w * 0.46, h * 0.42, Math.min(w, h) * 0.25, w * 0.5, h * 0.5, Math.hypot(w, h) * 0.62);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, `rgba(40,40,46,${0.26 * k})`);
    ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = v; ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
  function drawGrid(ctx, w, h, step, color, mode, lw = 1) {
    if (mode === 'chalk') return;
    ctx.strokeStyle = color; ctx.lineWidth = lw;
    if (mode === 'dots') {
      ctx.fillStyle = color;
      for (let y = step; y < h; y += step) for (let x = step; x < w; x += step) { ctx.beginPath(); ctx.arc(x, y, lw, 0, Math.PI * 2); ctx.fill(); }
      return;
    }
    ctx.beginPath();
    for (let x = step; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
  }
  function drawRuled(ctx, w, h, step, color) {
    ctx.strokeStyle = color; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = step * 2; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(230,90,90,.25)';
    ctx.beginPath(); ctx.moveTo(step * 1.6, 0); ctx.lineTo(step * 1.6, h); ctx.stroke();
  }
  function speckle(ctx, w, h, n, color) {
    const rnd = U.mulberry32(9);
    ctx.fillStyle = color;
    for (let i = 0; i < n; i++) ctx.fillRect(rnd() * w, rnd() * h, 1.5, 1.5);
  }
  function smudges(ctx, w, h, n, color) {
    const rnd = U.mulberry32(31);
    for (let i = 0; i < n; i++) {
      const x = rnd() * w, y = rnd() * h, r1 = (0.08 + rnd() * 0.2) * Math.min(w, h), r2 = r1 * (0.25 + rnd() * 0.4);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r1);
      g.addColorStop(0, color); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save(); ctx.translate(x, y); ctx.scale(1, r2 / r1); ctx.translate(-x, -y);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r1, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
  }
  function vignette(ctx, w, h, color) {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.72);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, color);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }

  /* ═══════════════ durations & timing ═══════════════ */
  function contentEnd(scene) { return scene.layers.reduce((m, l) => Math.max(m, (l.start || 0) + (l.duration || 0)), 0); }
  function exitTail(scene) {
    return scene.layers.reduce((m, l) => (l.anim && l.anim.exitStyle !== 'none' ? Math.max(m, l.anim.exitDur || 0.7) : m), 0);
  }
  function sceneDuration(project, scene) {
    const hold = scene.holdAfter ?? 0.8;
    return Math.max(0.8, contentEnd(scene) + Math.max(hold, exitTail(scene)));
  }
  function sceneStarts(project) {
    const starts = []; let acc = 0;
    for (const s of project.scenes) { starts.push(acc); acc += sceneDuration(project, s); }
    return starts;
  }
  function projectDuration(project) {
    return project.scenes.reduce((a, s) => a + sceneDuration(project, s), 0);
  }
  function timeToScene(project, t) {
    const starts = sceneStarts(project);
    for (let i = starts.length - 1; i >= 0; i--) {
      if (t >= starts[i] - 1e-6) return { idx: i, local: t - starts[i], start: starts[i] };
    }
    return { idx: 0, local: t, start: 0 };
  }

  /* estimate draw-on duration from path length */
  const PEN_SPEED = 1500; // px per second for full-length drawing
  function estimateDuration(project, layer) {
    if (layer.type === 'audio') return U.clamp(layer.duration || (layer.audio && layer.audio.mediaDuration) || 1, 0.1, 600);
    const plan = planFor(project, layer);
    const a = layer.anim;
    if (plan.tfx) {
      const acc = accentHas(plan) ? 1 / (1 - ACCENT_PORTION) : 1, n = plan.text ? plan.text.totalChars : 10;
      let base = 0.9;
      if (plan.tfx === 'handwrite') base = plan.hw.natural;
      else if (plan.tfx === 'writeon') base = 0.3 + n * 0.055;
      else if (plan.tfx === 'wordpop' || plan.tfx === 'wordslide') base = 0.35 + (plan.text.units.filter((u) => u.wordStart).length) * 0.22;
      else if (plan.tfx === 'maskwipe') base = 1.0;
      return U.clamp(base * acc, 0.4, 20);
    }
    if (a.style === 'typewriter') return U.clamp((plan.text ? plan.text.totalChars : 10) / 9, 0.6, 30);
    if (a.style === 'fade' || a.style === 'pop' || a.style === 'none') return a.style === 'none' ? 0.01 : 0.8;
    if (a.style === 'slide' || a.style === 'rise') return 1.1;
    if (a.style === 'scan' || a.style === 'wipe') return U.clamp(Math.max(layer.w, layer.h) / 900 + 0.6, 0.8, 6);
    if (a.style === 'chunks') return 2.2;
    if (plan.annotate) return U.clamp(0.35 + plan.totalLen / 900, 0.4, 3);
    if (a.style === 'spiral' || a.style === 'radial') return 2.6;
    if (plan.pro) {
      const P = plan.pro;
      if (layer.type === 'text') return U.clamp(0.35 + (plan.text ? plan.text.totalChars : 10) * 0.085 + (plan.accentStrokes && plan.accentStrokes.length ? 0.4 : 0), 0.6, 12);
      const lineS = P.inkLen / 1500 + P.plan.filter((x) => x.kind === 'move').length * 0.05;
      const fillS = P.hasFill ? 0.5 + Math.sqrt(P.fill.order.length) / 700 : 0;
      return U.clamp(lineS + fillS, 1.2, 9);
    }
    const est = plan.totalLen / PEN_SPEED;
    return U.clamp(est, 0.8, 15);
  }

  /* ═══════════════ scene rendering ═══════════════ */
  /* ═══════════════ hand director (v2) ═══════════════
     One hand per scene. While a layer draws, its tool tip is pinned to the drawing tip (rotation wobble and a
     lagging lean pivot ABOUT the tip, so it never leaves the line). Between close draws it glides lifted to the
     next start; across longer gaps it exits back along its forearm and re-enters from off-frame. */
  const DRAW_STYLES = new Set(['draw', 'drawfill', 'chalk', 'sketch', 'handwrite', 'writeon', 'pro', 'scan', 'chunks', 'spiral', 'radial', 'wipe', 'slide']);
  function handIdFor(scene, layer) {
    const a = layer.anim;
    const id = !a || a.hand === 'inherit' || !a.hand ? (scene.defaultHand || 'hand1') : a.hand;
    return id;
  }
  function handSegments(project, scene) {
    const key = scene.layers.map((l) => [l.id, l.start, l.duration, l.anim && l.anim.style, l.anim && l.anim.hand, l.visible, l.x, l.y, l.w, l.h, l.rot].join(':')).join('|') + '|' + scene.defaultHand;
    if (scene._handSeg && scene._handSegKey === key) return scene._handSeg;
    const segs = [];
    for (const l of scene.layers) {
      if (l.visible === false || l.type === 'audio' || !l.anim) continue;
      if (!DRAW_STYLES.has(l.anim.style)) continue;
      const hid = handIdFor(scene, l);
      if (hid === 'none') continue;
      segs.push({ layer: l, t0: l.start || 0, t1: (l.start || 0) + Math.max(0.01, l.duration || 1), hand: hid });
    }
    segs.sort((a, b) => a.t0 - b.t0);
    scene._handSeg = segs; scene._handSegKey = key;
    return segs;
  }
  /** world tip of a layer at scene time t without painting (null when the style has no defined tip there) */
  function layerTip(project, layer, t) {
    const start = layer.start || 0, dur = Math.max(0.01, layer.duration || 1);
    const p0 = (t - start) / dur;
    if (p0 <= 0 || p0 >= 1) return null;
    const a = layer.anim, plan = planFor(project, layer);
    const p = U.applyEase(a.easing, p0);
    let h = null;
    if (plan.tfx) h = tfxTip(layer, plan, p);
    else if (plan.pro) {
      const hasAccent = layer.type === 'text' && plan.accentStrokes && plan.accentStrokes.length;
      const wp = hasAccent ? 1 - ACCENT_PORTION : 1;
      if (p < wp) { const tp = SD.prodraw.tipAt(plan.pro, p / wp); if (tp) h = { x: tp.x, y: tp.y, down: tp.down, lift: tp.lift }; }
      else if (hasAccent) { const ac = accentPlan(layer, plan); const hh = headAt(ac, (p - wp) / ACCENT_PORTION * ac.totalLen); if (hh) h = hh; }
    } else if (plan.strokes && plan.strokes.length && plan.totalLen > 0) {
      let f = null;
      if (plan.annotate) f = p;
      else if (a.style === 'draw' || a.style === 'handwrite') { const sp = (a.fillReveal ? DRAW_PORTION : 1) * (layer.type === 'text' && plan.accentStrokes && plan.accentStrokes.length ? 1 - ACCENT_PORTION : 1); if (p < sp) f = p / sp; }
      else if (a.style === 'drawfill') { if (p < 0.6) f = p / 0.6; }
      else if (a.style === 'chalk') { if (p < 0.98) f = p; }
      if (f != null) h = headAt(plan, f * plan.totalLen);
    }
    if (!h) return null;
    const w = localToWorld(layer, h.x, h.y);
    return { x: w.x, y: w.y, down: h.down !== false, lift: h.lift || 0 };
  }
  function segTip(project, seg, t, dirSign) { // nearest defined tip around t inside the segment
    for (let k = 0; k < 30; k++) {
      for (const tt of dirSign ? [t + dirSign * k / 40] : [t - k / 40, t + k / 40]) {
        if (tt <= seg.t0 || tt >= seg.t1) continue;
        const h = layerTip(project, seg.layer, tt); if (h) return h;
      }
    }
    return null;
  }
  function handRest(conf, tip, cw, ch, reach) { // off-frame, back along the forearm
    const ang = ((conf.penAngle ?? -90) + 180) * Math.PI / 180;
    const d = Math.max(cw, ch) * 0.9 + reach;
    return { x: tip.x + Math.cos(ang) * d, y: tip.y + Math.sin(ang) * d };
  }
  const GLIDE = 1.2, ENTER = 0.55, EXIT = 0.5;
  function drawSceneHand(ctx, project, scene, t, heads, opts) {
    const segs = handSegments(project, scene);
    if (!segs.length) return;
    const cw = project.canvas.width, ch = project.canvas.height;
    let pose = null, hid = null;
    // 1 · drawing right now
    for (let i = segs.length - 1; i >= 0; i--) {
      const sg = segs[i];
      if (t > sg.t0 && t < sg.t1) {
        const live = heads.get(sg.layer.id);
        const h = live || segTip(project, sg, t, 0);
        if (!h) continue;
        const prev = layerTip(project, sg.layer, t - 0.08);
        const lean = prev ? U.clamp(-(h.x - prev.x) * 0.05, -4, 4) : 0;
        pose = { x: h.x, y: h.y, lift: h.lift || 0, lean, angle: h.angle }; hid = sg.hand; break;
      }
    }
    if (!pose) {
      // 2 · between draws: glide, enter, exit
      let prev = null, next = null;
      for (const sg of segs) { if (sg.t1 <= t && (!prev || sg.t1 > prev.t1)) prev = sg; if (sg.t0 >= t && (!next || sg.t0 < next.t0)) next = sg; }
      const H0 = (id) => SD.assets.getHandSync(id, ch > cw);
      if (prev && next && next.hand === prev.hand && next.t0 - prev.t1 <= GLIDE) {
        const a = segTip(project, prev, prev.t1, -1), b = segTip(project, next, next.t0, 1);
        if (a && b) {
          const u = U.smoothstep(U.clamp((t - prev.t1) / Math.max(0.01, next.t0 - prev.t1), 0, 1));
          // lifted glide on a gentle arc (a real hand never travels in a ruler-straight line)
          const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, arc = Math.min(d * 0.14, ch * 0.05) * Math.sin(Math.PI * u);
          pose = { x: a.x + dx * u + (dy / d) * arc, y: a.y + dy * u - (dx / d) * arc * (dx >= 0 ? 1 : -1), lift: Math.sin(Math.PI * u), lean: 0 }; hid = prev.hand;
        }
      }
      if (!pose && next && t >= next.t0 - ENTER) {
        const b = segTip(project, next, next.t0, 1); const Hn = H0(next.hand);
        if (b && Hn) { const r = handRest(Hn.conf, b, cw, ch, handReach(Hn, cw, ch)); const u = U.applyEase('easeOut', (t - (next.t0 - ENTER)) / ENTER); pose = { x: r.x + (b.x - r.x) * u, y: r.y + (b.y - r.y) * u, lift: 0.6 * (1 - u), lean: 0 }; hid = next.hand; }
      }
      if (!pose && prev && t <= prev.t1 + EXIT) {
        const a = segTip(project, prev, prev.t1, -1); const Hp = H0(prev.hand);
        if (a && Hp) { const r = handRest(Hp.conf, a, cw, ch, handReach(Hp, cw, ch)); const u = U.applyEase('easeIn', U.clamp((t - prev.t1 - 0.1) / (EXIT - 0.1), 0, 1)); /* short dwell, then away */ pose = { x: a.x + (r.x - a.x) * u, y: a.y + (r.y - a.y) * u, lift: 0.6 * u, lean: 0 }; hid = prev.hand; }
      }
    }
    if (!pose || !hid) return;
    const H = SD.assets.getHandSync(hid, ch > cw);
    if (!H) return;
    drawHand(ctx, H, pose, t, cw, ch);
  }
  function isPhotoHand(H) { return !!(H.conf && (H.conf.photo || H.conf.kind)); }
  let HAND_SCALE = 1;
  function handReach(H, cw, ch) {
    if (isPhotoHand(H)) return Math.min(cw, ch) * (H.conf.reachFrac || 0.62) * HAND_SCALE;
    return ch * 1.0667;
  }
  /** cached photo-hand sprite: forearm faded out, soft drop shadow */
  function handSprite(H) {
    if (H._sprite) return H._sprite;
    const img = H.img, w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    const conf = H.conf, tx = conf.tipX * w / (conf.w || w), ty = conf.tipY * h / (conf.h || h);
    const c = U.makeCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, w, h);
    let reach = 0;
    try {
      const d = x.getImageData(0, 0, w, h); const px = d.data;
      for (let y = 0; y < h; y += 3) for (let xx = 0; xx < w; xx += 3) if (px[(y * w + xx) * 4 + 3] > 128) { const r = Math.hypot(xx - tx, y - ty); if (r > reach) reach = r; }
      // forearm fade: last 28% of the reach fades out (never a hard cut-off arm on the board)
      const f0 = reach * 0.72;
      if (isPhotoHand(H)) for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
        const r = Math.hypot(xx - tx, y - ty); if (r > f0) { const o = (y * w + xx) * 4 + 3; px[o] = px[o] * U.clamp(1 - (r - f0) / (reach - f0), 0, 1); }
      }
      x.putImageData(d, 0, 0);
    } catch (e) { reach = Math.hypot(w, h); }
    // shadow silhouette
    const sh = U.makeCanvas(w, h), sx = sh.getContext('2d');
    try { sx.filter = 'blur(10px)'; } catch (e) {}
    sx.drawImage(c, 0, 0);
    sx.filter = 'none';
    sx.globalCompositeOperation = 'source-in'; sx.fillStyle = 'rgba(20,20,30,1)'; sx.fillRect(0, 0, w, h);
    H._sprite = { canvas: c, shadow: sh, tx, ty, reach: Math.max(1, reach) };
    return H._sprite;
  }
  function drawHand(ctx, H, pose, t, cw, ch) {
    const conf = H.conf;
    const sp = handSprite(H);
    let scale, rotDeg = 0;
    if (isPhotoHand(H)) {
      scale = handReach(H, cw, ch) / sp.reach;
      const seed = (conf.tipX | 0) % 7;
      rotDeg = 1.4 * Math.sin(t * 1.9 + seed) + 0.7 * Math.sin(t * 4.7 + 2 * seed) + (pose.lean || 0);
    } else {
      scale = ch * 1.0667 / (sp.canvas.height || conf.h);
      rotDeg = 0.8 * Math.sin(t * 1.7) + (pose.lean || 0) * 0.5;
    }
    const lift = U.clamp(pose.lift || 0, 0, 1);
    const s = scale * (1 + 0.045 * lift);
    ctx.save();
    // soft shadow, offset grows as the hand lifts off the board
    const off = (10 + 26 * lift) * scale / 0.6;
    ctx.save();
    ctx.translate(pose.x + off, pose.y + off * 1.2);
    ctx.rotate(rotDeg * Math.PI / 180);
    ctx.globalAlpha = 0.22 * (1 - 0.35 * lift);
    ctx.drawImage(sp.shadow, -sp.tx * s, -sp.ty * s, sp.canvas.width * s, sp.canvas.height * s);
    ctx.restore();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(rotDeg * Math.PI / 180);
    ctx.drawImage(sp.canvas, -sp.tx * s, -sp.ty * s, sp.canvas.width * s, sp.canvas.height * s);
    ctx.restore();
  }

  /** render one layer at scene-local time into ctx (ctx is in scene coords) */
  function renderLayer(ctx, project, scene, layer, t, opts) {
    if (layer.visible === false) return null;
    if (layer.type === 'audio') return null; // audio layers are heard, not drawn
    const start = layer.start || 0, dur = Math.max(0.01, layer.duration || 1);
    const cEnd = contentEnd(scene);
    const plan = planFor(project, layer);
    const a = layer.anim;
    const p = U.clamp((t - start) / dur, 0, 1);

    // exit progress (during the tail after all content finished)
    let exitP = 0;
    if (a.exitStyle !== 'none' && t > cEnd) exitP = U.clamp((t - cEnd) / Math.max(0.01, a.exitDur || 0.7), 0, 1);
    if (exitP >= 1) return null;

    ctx.save();
    // layer transform
    ctx.translate(layer.x + layer.w / 2, layer.y + layer.h / 2);
    if (layer.rot) ctx.rotate(layer.rot * Math.PI / 180);
    if (layer.flipX || layer.flipY) ctx.scale(layer.flipX ? -1 : 1, layer.flipY ? -1 : 1);
    ctx.globalAlpha *= (layer.opacity ?? 100) / 100;
    ctx.translate(-layer.w / 2, -layer.h / 2);
    if (exitP > 0) applyExit(layer, plan, exitP, ctx);

    let head = null;
    const styleFn = plan.tfx ? styles.tfx : (styles[a.style] || styles.draw);
    if (t < start) {
      // edit-mode ghost: show where the not-yet-animated layer will land
      if (opts.editMode) {
        ctx.globalAlpha *= 0.32;
        if (plan.pro) SD.prodraw.render(plan.pro, 1, ctx); else ctx.drawImage(plan.content, 0, 0);
      }
      ctx.restore();
      return null;
    }
    if (p >= 1) {
      // steady state: if a "strokes only" style, keep strokes as the still
      if (plan.tfx) { drawTfxFinal(layer, plan, ctx); ctx.restore(); return null; }
      if (plan.pro) SD.prodraw.render(plan.pro, 1, ctx);
      else if (plan.annotate) ctx.drawImage(plan.content, 0, 0);
      else if ((a.style === 'draw' || a.style === 'handwrite') && !a.fillReveal) ctx.drawImage(drawStrokesTo(layer, plan, plan.totalLen), 0, 0);
      else if (a.style === 'chalk' && !a.fillReveal) ctx.drawImage(drawStrokesTo(layer, plan, plan.totalLen), 0, 0);
      else if (a.style === 'sketch' && !a.fillReveal) ctx.drawImage(drawStrokesTo(layer, plan, plan.totalLen), 0, 0);
      else ctx.drawImage(plan.content, 0, 0);
      drawAccentFull(layer, plan, ctx);
    } else if (p > 0) {
      const eased = U.applyEase(a.easing, p);
      const res = styleFn(layer, plan, eased, ctx, t);
      if (res && res.head) head = res.head;
    }
    ctx.restore();

    // the hand is drawn once per frame by the scene's hand director (natural approach / lift / exit)
    if (head && !head.noHand && exitP <= 0) {
      const world = localToWorld(layer, head.x, head.y);
      return { x: world.x, y: world.y, angle: (head.angle || 0) + (layer.rot || 0) * Math.PI / 180, down: head.down !== false, lift: head.lift || 0 };
    }
    return null;
  }

  function localToWorld(layer, x, y) {
    const cx = layer.x + layer.w / 2, cy = layer.y + layer.h / 2;
    let lx = x - layer.w / 2, ly = y - layer.h / 2;
    if (layer.flipX) lx = -lx;
    if (layer.flipY) ly = -ly;
    if (layer.rot) {
      const r = layer.rot * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
      const rx = lx * cos - ly * sin, ry = lx * sin + ly * cos;
      lx = rx; ly = ry;
    }
    return { x: cx + lx, y: cy + ly };
  }

  /** full scene frame at scene-local time t */
  function renderSceneFrame(project, sceneIdx, t, ctx, opts = {}) {
    const scene = project.scenes[sceneIdx];
    HAND_SCALE = U.clamp(project.handScale || 1, 0.4, 1.6);
    const cw = project.canvas.width, ch = project.canvas.height;
    ctx.save();
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(backgroundCanvas(project, scene), 0, 0);
    const cam = evalCamera(project, scene, t);
    const portrait = ch > cw;
    ctx.save();
    if (cam.zoom !== 1 || cam.x !== 0.5 || cam.y !== 0.5) {
      ctx.translate(cw / 2, ch / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x * cw, -cam.y * ch);
      ctx.drawImage(backgroundCanvas(project, scene), 0, 0); // the board moves with the camera
    }
    const ropts = { showHand: opts.showHand !== false && !opts.editMode ? true : opts.showHand, defaultHand: scene.defaultHand || 'hand1', portrait, canvasH: ch, editMode: opts.editMode };
    if (opts.editMode) ropts.showHand = false;
    // layers sequentially
    ctx.save();
    if (scene.background.type === 'neon') { ctx.shadowColor = 'rgba(70,240,230,.55)'; }
    const heads = new Map();
    for (const layer of scene.layers) { const h = renderLayer(ctx, project, scene, layer, t, ropts); if (h) heads.set(layer.id, h); }
    ctx.restore();
    if (ropts.showHand) drawSceneHand(ctx, project, scene, t, heads, ropts);
    ctx.restore();
    ctx.restore();
    if (!opts.noCaptions) drawCaptions(project, sceneStarts(project)[sceneIdx] + t, ctx);
    return { camera: cam };
  }

  /* ── v2 karaoke captions (project-global clock, screen space, styled per preset) ── */
  function drawCaptions(project, gt, ctx) {
    const c = project.captions;
    if (!c || c.enabled === false || !SD.captions) return;
    const src = c.words || c.srt;
    if (!src) return;
    const k = (c._k || (c._k = U.uid('cap')));
    if (!c._inst || c._instKey !== k) { try { c._inst = SD.captions.create(src, c.opts || {}); c._instKey = k; } catch (e) { console.warn('[captions]', e); c.enabled = false; return; } }
    ctx.save();
    // screen space for the project canvas (callers may have scaled ctx for export resolution)
    try { c._inst.draw(ctx, gt, project.canvas.width, project.canvas.height, c.style || 'bold'); } catch (e) { console.warn('[captions]', e); }
    ctx.restore();
  }

  /* ── transitions ── */
  function frameCanvasOf(project, sceneIdx, t, reuse) {
    const cw = project.canvas.width, ch = project.canvas.height;
    const c = reuse || U.makeCanvas(cw, ch);
    renderSceneFrame(project, sceneIdx, t, c.getContext('2d'), { showHand: false, noCaptions: true });
    return c;
  }

  function renderProjectFrame(project, t, ctx, opts = {}) {
    const cw = project.canvas.width, ch = project.canvas.height;
    const { idx, local } = timeToScene(project, t);
    const scene = project.scenes[idx];
    const tr = scene.transition || { type: 'none', duration: 0 };
    if (idx > 0 && tr.type !== 'none' && tr.duration > 0 && local < tr.duration) {
      const p = U.smoothstep(local / tr.duration);
      const prevIdx = idx - 1;
      const prevDur = sceneDuration(project, project.scenes[prevIdx]);
      const A = frameCanvasOf(project, prevIdx, prevDur, project._transA ? project._transA : (project._transA = U.makeCanvas(cw, ch)));
      const B = frameCanvasOf(project, idx, local, project._transB ? project._transB : (project._transB = U.makeCanvas(cw, ch)));
      ctx.clearRect(0, 0, cw, ch);
      const type = tr.type;
      if (type === 'fade') {
        ctx.globalAlpha = 1; ctx.drawImage(A, 0, 0);
        ctx.globalAlpha = p; ctx.drawImage(B, 0, 0); ctx.globalAlpha = 1;
      } else if (type === 'erase') {
        // v3: a board eraser zig-zags across and wipes the old board away to reveal the new one
        const M = project._trM || (project._trM = U.makeCanvas(cw, ch)), mx = M.getContext('2d');
        const C = project._trC || (project._trC = U.makeCanvas(cw, ch)), cx = C.getContext('2d');
        const rows = 4, pts = [];
        for (let r = 0; r < rows; r++) { const y = ch * (r + 0.5) / rows; const l = -cw * 0.1, rr = cw * 1.1; if (r % 2) pts.push([rr, y - ch * 0.04], [l, y + ch * 0.04]); else pts.push([l, y - ch * 0.04], [rr, y + ch * 0.04]); }
        const segL = []; let tot = 0; for (let k = 1; k < pts.length; k++) { const L = Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]); segL.push(L); tot += L; }
        mx.clearRect(0, 0, cw, ch); mx.strokeStyle = '#fff'; mx.lineCap = 'round'; mx.lineJoin = 'round'; mx.lineWidth = ch / rows * 1.35;
        mx.filter = 'blur(' + Math.round(ch / 60) + 'px)';
        let left = tot * U.clamp(local / tr.duration * 1.05, 0, 1); mx.beginPath(); mx.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length && left > 0; k++) { const f = Math.min(1, left / segL[k - 1]); mx.lineTo(pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * f, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * f); left -= segL[k - 1]; }
        mx.stroke(); mx.filter = 'none';
        cx.globalCompositeOperation = 'source-over'; cx.clearRect(0, 0, cw, ch); cx.drawImage(B, 0, 0); cx.globalCompositeOperation = 'destination-in'; cx.drawImage(M, 0, 0); cx.globalCompositeOperation = 'source-over';
        ctx.drawImage(A, 0, 0); ctx.drawImage(C, 0, 0);
      } else if (type === 'pan-left' || type === 'pan-up' || type === 'whip') {
        // v3: the camera pans across one long board (slight pull-back mid-move); whip = fast pan with motion blur
        const whip = type === 'whip', up = type === 'pan-up';
        const q = whip ? (local / tr.duration < 0.5 ? 16 * Math.pow(local / tr.duration, 5) : 1 - Math.pow(-2 * local / tr.duration + 2, 5) / 2) : p;
        const z = 1 - (whip ? 0.03 : 0.07) * Math.sin(Math.PI * q);
        const vel = whip ? Math.abs(Math.cos(Math.PI * (local / tr.duration - 0.5))) : 0;
        const n = whip ? 6 : 1;
        for (let k = 0; k < n; k++) {
          const qq = U.clamp(q - k * 0.018 * vel, 0, 1);
          ctx.save(); ctx.globalAlpha = n > 1 ? (k === 0 ? 1 : 0.22) : 1;
          ctx.translate(cw / 2, ch / 2); ctx.scale(z, z); ctx.translate(-cw / 2, -ch / 2);
          if (up) { ctx.drawImage(A, 0, -ch * qq); ctx.drawImage(B, 0, ch * (1 - qq)); } else { ctx.drawImage(A, -cw * qq, 0); ctx.drawImage(B, cw * (1 - qq), 0); }
          ctx.restore();
        }
      } else if (type.startsWith('wipe')) {
        ctx.drawImage(A, 0, 0);
        ctx.save(); ctx.beginPath();
        if (type === 'wipe-left') ctx.rect(cw * (1 - p), 0, cw * p, ch);
        else if (type === 'wipe-right') ctx.rect(0, 0, cw * p, ch);
        else if (type === 'wipe-up') ctx.rect(0, ch * (1 - p), cw, ch * p);
        else ctx.rect(0, 0, cw, ch * p);
        ctx.clip(); ctx.drawImage(B, 0, 0); ctx.restore();
      } else if (type.startsWith('slide')) {
        let ax = 0, ay = 0, bx = 0, by = 0;
        if (type === 'slide-left') { ax = -cw * p; bx = cw * (1 - p); }
        else if (type === 'slide-right') { ax = cw * p; bx = -cw * (1 - p); }
        else if (type === 'slide-up') { ay = -ch * p; by = ch * (1 - p); }
        else { ay = ch * p; by = -ch * (1 - p); }
        ctx.drawImage(A, ax, ay); ctx.drawImage(B, bx, by);
      } else if (type === 'zoom') {
        ctx.save();
        ctx.globalAlpha = 1 - p * 0.7;
        ctx.translate(cw / 2, ch / 2); ctx.scale(1 + p * 0.35, 1 + p * 0.35); ctx.drawImage(A, -cw / 2, -ch / 2);
        ctx.restore();
        ctx.save();
        ctx.globalAlpha = p;
        ctx.translate(cw / 2, ch / 2); ctx.scale(1.25 - p * 0.25, 1.25 - p * 0.25); ctx.drawImage(B, -cw / 2, -ch / 2);
        ctx.restore();
      } else ctx.drawImage(B, 0, 0);
      drawCaptions(project, t, ctx);
      return { idx, local };
    }
    renderSceneFrame(project, idx, local, ctx, opts);
    return { idx, local };
  }

  /* ═══════════════ exports of the module ═══════════════ */
  /* ═══════════════ playback audio sync (HTMLAudioElements vs playhead) ═══════════════ */
  const pbEls = new Map(); // layerId | 'voiceover' -> HTMLAudioElement

  function driveAudioEl(key, conf, rel) {
    const mediaDur = conf.mediaDuration || 0;
    if (!conf.loop && mediaDur > 0 && rel >= mediaDur) { pauseAudioKey(key); return; }
    let el = SD.assets.audioElSync(conf.assetId);
    if (!el) { SD.assets.ensureAudio(conf.assetId).then(() => { if (SD.assets.audioElSync(conf.assetId)) SD.assets.audioElSync(conf.assetId).volume = U.clamp(conf.volume ?? 1, 0, 1); }).catch(() => {}); return; }
    el.volume = U.clamp(conf.volume ?? 1, 0, 1);
    el.loop = !!conf.loop;
    const dur = el.duration || mediaDur;
    pbEls.set(key, el);
    if (dur > 0) {
      const want = conf.loop ? (rel % dur) : rel;
      if (Math.abs(el.currentTime - want) > 0.15 || (el.paused && want > 0.02 && el.currentTime === 0)) {
        try { el.currentTime = Math.min(want, Math.max(0, dur - 0.04)); } catch {}
      }
    }
    if (el.paused) el.play().catch(() => {});
  }
  function pauseAudioKey(key) {
    const el = pbEls.get(key);
    if (el) { try { el.pause(); } catch {} }
  }
  /** keep audio aligned with the playhead: call each playback tick, and with playing=false on pause/stop */
  function syncAudio(project, sceneIdx, localT, playing) {
    if (!project || !project.scenes) return;
    const active = new Set();
    const scene = project.scenes[sceneIdx];
    if (playing && scene) {
      for (const l of scene.layers) {
        if (l.type !== 'audio' || !l.audio || l.visible === false) continue;
        const key = l.id, rel = localT - (l.start || 0);
        if (rel >= 0 && rel < Math.max(0.01, l.duration || 0)) { active.add(key); driveAudioEl(key, l.audio, rel); }
        else pauseAudioKey(key);
      }
      const vo = project.voiceover;
      if (vo && vo.assetId) {
        const gRel = (sceneStarts(project)[sceneIdx] + localT) - (vo.start || 0);
        const vDur = vo.mediaDuration || 0;
        if (gRel >= 0 && (!vDur || gRel < vDur)) { active.add('voiceover'); driveAudioEl('voiceover', vo, gRel); }
        else pauseAudioKey('voiceover');
      }
    }
    for (const [key] of pbEls) if (!active.has(key)) pauseAudioKey(key);
  }
  function stopAllAudio() { for (const [key] of pbEls) pauseAudioKey(key); }

  SD.engine = {
    defaultAnim, BG_DEFS, sceneBgColor, backgroundCanvas,
    layerContent, planFor, estimateDuration,
    evalCamera, autoCamera, preloadTextures, layerTip, drawCaptions, usePro, useTfx,
    contentEnd, sceneDuration, sceneStarts, projectDuration, timeToScene,
    syncAudio, stopAllAudio,
    renderSceneFrame, renderProjectFrame, renderLayer, localToWorld,
    styles, textLayout, headAt, paintStrokes, drawStrokesTo,
    invalidateLayer(layer) { layer._content = null; layer._plan = null; },
    invalidateScene(scene) { scene._bg = null; scene.layers.forEach((l) => SD.engine.invalidateLayer(l)); },
  };
})();
