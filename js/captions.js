/* SwapDraws — captions.js : word-timed karaoke captions on a 2D canvas.
   Input: [{word,start,end}] (seconds) | {words:[...]} | SRT text.
   API:   SD.captions.load(words, opts?) → instance (also becomes the default)
          SD.captions.draw(ctx, t, W, H, style?)  — draws the default instance
          SD.captions.create(words, opts?)        — independent instance
          SD.captions.parseSRT(text) → words
          SD.captions.presets / resolveStyle(style, W, H)
   Pure function of t (no internal clock) → scrubbing/export safe.
   Exposes window.SD.captions. */
(function () {
  const SD = (window.SD = window.SD || {});

  /* ───────────── presets ─────────────
     size: px at a 1080px short side (scaled to the canvas: size * min(W,H)/1080)
     safeMargin: fraction of H (≤1) or px (>1) from the top/bottom edge
     highlightMode: 'sweep' (spoken words stay lit, active word fills L→R) | 'word' (only active word lit)
     highlightBg: colour of a rounded box behind the active word (null = none)
     bg: colour of a rounded pill behind the whole chunk (null = none) */
  const presets = {
    classic: { font: 'DM Sans', weight: 700, size: 58, fill: '#FFFFFF', outline: '#111111', outlineW: 7, highlight: '#FFD94A', highlightMode: 'sweep', highlightBg: null, position: 'bottom', safeMargin: 0.08, bg: null, uppercase: false, lineH: 1.18, shadow: 'rgba(0,0,0,0.35)' },
    bold: { font: 'Nunito', weight: 900, size: 74, fill: '#FFFFFF', outline: '#000000', outlineW: 10, highlight: '#FFD94A', highlightMode: 'word', highlightBg: null, position: 'bottom', safeMargin: 0.1, bg: null, uppercase: true, lineH: 1.1, shadow: 'rgba(0,0,0,0.45)', pop: 0.12 },
    pill: { font: 'DM Sans', weight: 700, size: 54, fill: '#FFFFFF', outline: null, outlineW: 0, highlight: '#F0509A', highlightMode: 'word', highlightBg: '#FFD94A', highlightBgText: '#111111', position: 'bottom', safeMargin: 0.08, bg: 'rgba(17,17,17,0.72)', uppercase: false, lineH: 1.25 },
    marker: { font: 'Permanent Marker', weight: 400, size: 64, fill: '#222831', outline: '#FFFFFF', outlineW: 8, highlight: '#D7263D', highlightMode: 'sweep', highlightBg: null, position: 'bottom', safeMargin: 0.08, bg: null, uppercase: false, lineH: 1.2 },
    // v3 whiteboard-pro looks (single line, sentence case)
    pro: { font: 'Fredoka', weight: 600, size: 46, fill: '#1A1A1A', outline: null, outlineW: 0, highlight: '#FFFFFF', highlightMode: 'word', highlightBg: '#C9302C', highlightBgText: '#FFFFFF', position: 'bottom', safeMargin: 0.07, bg: null, uppercase: false, lineH: 1.2, shadow: null, glow: 'rgba(255,255,255,0.85)', maxLines: 1, maxChars: 36 },
    sweep: { font: 'Baloo 2', weight: 800, size: 52, fill: '#FFFFFF', outline: '#1A1A1A', outlineW: 7, highlight: '#D7263D', highlightMode: 'sweep', highlightBg: null, position: 'bottom', safeMargin: 0.07, bg: null, uppercase: false, lineH: 1.15, shadow: 'rgba(0,0,0,0.25)', maxLines: 1, maxChars: 32 },
    lower: { font: 'Inter', weight: 600, size: 40, fill: '#FFFFFF', outline: null, outlineW: 0, highlight: '#FFC857', highlightMode: 'sweep', highlightBg: null, position: 'bottom', safeMargin: 0.06, bg: 'rgba(20,22,28,0.78)', uppercase: false, lineH: 1.25, maxLines: 2, maxChars: 40 },
    minimal: { font: 'DM Sans', weight: 500, size: 46, fill: 'rgba(255,255,255,0.75)', outline: null, outlineW: 0, highlight: '#FFFFFF', highlightMode: 'sweep', highlightBg: null, position: 'bottom', safeMargin: 0.07, bg: 'rgba(0,0,0,0.5)', uppercase: false, lineH: 1.2 },
  };
  const DEF_OPTS = { maxChars: null, maxLines: 2, maxGap: 0.7, maxDur: 4.5, hold: 0.35, fadeIn: 0.12, fadeOut: 0.18, lead: 0.05 };

  /* ───────────── parsing ───────────── */
  function tsToSec(s) {
    const m = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(s) || /(\d{2}):(\d{2})[,.](\d{1,3})/.exec(s);
    if (!m) return NaN;
    if (m.length === 5) return +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000;
    return +m[1] * 60 + +m[2] + +m[3].padEnd(3, '0') / 1000;
  }
  /** SRT/VTT → words; each cue's span is split across its words by character weight */
  function parseSRT(text) {
    const words = [];
    const blocks = String(text || '').replace(/\r/g, '').split(/\n\s*\n/);
    for (const b of blocks) {
      const lines = b.split('\n').map((l) => l.trim()).filter(Boolean);
      const ti = lines.findIndex((l) => l.includes('-->'));
      if (ti < 0) continue;
      const [a, z] = lines[ti].split('-->');
      const st = tsToSec(a), en = tsToSec(z);
      if (!isFinite(st) || !isFinite(en) || en <= st) continue;
      const body = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, '');
      const toks = body.split(/\s+/).filter(Boolean);
      if (!toks.length) continue;
      const wts = toks.map((w) => w.length + 1), tot = wts.reduce((x, y) => x + y, 0);
      let acc = st;
      toks.forEach((w, i) => { const d = (en - st) * wts[i] / tot; words.push({ word: w, start: acc, end: acc + d }); acc += d; });
    }
    return words;
  }
  function normalize(input) {
    if (typeof input === 'string') {
      const s = input.trim();
      if (s.startsWith('[') || s.startsWith('{')) return normalize(JSON.parse(s));
      return parseSRT(s);
    }
    const arr = Array.isArray(input) ? input : (input && (input.words || input.segments)) || [];
    // also accept whisper-style segments [{words:[...]}]
    const flat = [];
    for (const w of arr) {
      if (w && Array.isArray(w.words)) flat.push(...w.words);
      else flat.push(w);
    }
    return flat
      .map((w) => ({ word: String(w.word ?? w.text ?? w.w ?? '').trim(), start: +(w.start ?? w.s ?? w.from), end: +(w.end ?? w.e ?? w.to) }))
      .filter((w) => w.word && isFinite(w.start))
      .map((w) => ({ ...w, end: isFinite(w.end) && w.end > w.start ? w.end : w.start + 0.3 }))
      .sort((a, b) => a.start - b.start);
  }

  /* ───────────── chunking (by characters; measured fit happens at draw) ───────────── */
  function chunkWords(words, o) {
    const maxChars = o.maxChars || 32, maxLines = Math.max(1, o.maxLines || 2);
    const clen = (ws) => ws.reduce((a, x) => a + x.word.length, 0) + Math.max(0, ws.length - 1);
    // 1) phrases: break on sentence ends, long pauses, and max duration
    const phrases = [];
    let ph = [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i], prev = words[i - 1];
      // unpunctuated transcripts (TTS word boundaries drop punctuation): a pause before a Capitalised word is a sentence end
      const capStart = ph.length && prev && !/[.!?…,;:]["')\]]?$/.test(prev.word) && w.start - prev.end >= 0.2 && /^[A-Z][a-z]/.test(w.word);
      if (ph.length && (capStart || w.start - prev.end > o.maxGap || w.end - ph[0].start > o.maxDur * 2.5)) { phrases.push(ph); ph = []; }
      ph.push(w);
      if (/[.!?…]["')\]]?$/.test(w.word)) { phrases.push(ph); ph = []; }
    }
    if (ph.length) phrases.push(ph);
    // best split of ws into n balanced groups by chars (greedy on target length, prefers punctuation)
    const balance = (ws, n) => {
      if (n <= 1) return [ws];
      const target = clen(ws) / n, out = [];
      let cur = [];
      for (let i = 0; i < ws.length; i++) {
        cur.push(ws[i]);
        const left = n - out.length - 1, rest = ws.length - i - 1;
        if (left > 0 && rest >= left) {
          const L = clen(cur), nextL = L + 1 + ws[i + 1].word.length;
          const punct = /[,;:]$/.test(ws[i].word);
          const nextPunct = /[,;:]$/.test(ws[i + 1].word) && nextL <= target * 1.4;
          if (rest === left || (punct && L > target * 0.6) || (!nextPunct && Math.abs(L - target) <= Math.abs(nextL - target))) { out.push(cur); cur = []; }
        }
      }
      if (cur.length) out.push(cur);
      return out;
    };
    // 2) chunks per phrase, 3) lines per chunk
    const chunks = [];
    for (const p of phrases) {
      const L = clen(p);
      let k = Math.max(1, Math.ceil(L / (maxChars * maxLines)));
      // also cap on-screen time per chunk
      k = Math.max(k, Math.ceil((p[p.length - 1].end - p[0].start) / o.maxDur));
      k = Math.min(k, p.length);
      for (const g of balance(p, k)) {
        const nl = Math.min(maxLines, g.length, Math.max(1, Math.ceil(clen(g) / maxChars)));
        chunks.push({ lines: balance(g, nl), start: g[0].start, end: g[g.length - 1].end, count: g.length });
      }
    }
    // display windows: show from start-lead until next chunk (capped by hold)
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i], nx = chunks[i + 1];
      c.showFrom = Math.max(0, c.start - o.lead);
      c.showTo = Math.min(c.end + o.hold, nx ? nx.start - o.lead : Infinity);
      if (c.showTo < c.end) c.showTo = c.end;
    }
    return chunks;
  }

  /* ───────────── style ───────────── */
  function resolveStyle(style, W, H) {
    let s = style;
    if (typeof s === 'string') s = { preset: s };
    s = s || {};
    const base = presets[s.preset] || presets.classic;
    const r = Object.assign({}, base, s);
    const k = Math.min(W, H) / 1080;
    r.px = Math.max(8, (r.size || 58) * k);
    r.ow = (r.outlineW || 0) * k;
    r.margin = r.safeMargin > 1 ? r.safeMargin : (r.safeMargin ?? 0.08) * H;
    r.side = r.sidePad > 1 ? r.sidePad : (r.sidePad ?? (W < H ? 0.07 : 0.1)) * W;
    return r;
  }

  function roundRect(ctx, x, y, w, h, rad) {
    rad = Math.min(rad, h / 2, w / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad); ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad); ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }
  const easeOut = (x) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);

  /* ───────────── instance ───────────── */
  function create(input, opts) {
    const o = Object.assign({}, DEF_OPTS, opts || {});
    const words = normalize(input || []);
    let cache = { key: '', chunks: [] };
    const chunksFor = (W, H, S) => {
      const ml = (S && S.maxLines) || o.maxLines;
      let mc = o.maxChars || (S && S.maxChars) || (W < H ? 18 : 32);
      if (W < H && S && S.maxChars && !o.maxChars) mc = Math.min(mc, Math.round(S.maxChars * 0.62));
      const key = mc + '|' + ml;
      if (cache.key !== key) cache = { key, chunks: chunkWords(words, Object.assign({}, o, { maxChars: mc, maxLines: ml })) };
      return cache.chunks;
    };

    function activeChunk(t, W, H, S) {
      const ch = chunksFor(W, H, S);
      let lo = 0, hi = ch.length - 1, f = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (ch[m].showFrom <= t) { f = m; lo = m + 1; } else hi = m - 1; }
      if (f < 0) return null;
      const c = ch[f];
      return t <= c.showTo ? c : null;
    }

    function draw(ctx, t, W, H, style) {
      W = W || ctx.canvas.width; H = H || ctx.canvas.height;
      const S = resolveStyle(style, W, H);
      const c = activeChunk(t, W, H, S);
      if (!c) return null;
      const fin = (t - c.showFrom) / Math.max(0.001, o.fadeIn), fout = (c.showTo - t) / Math.max(0.001, o.fadeOut);
      const alpha = Math.max(0, Math.min(1, fin, fout));
      if (alpha <= 0) return null;

      ctx.save();
      const txt = (w) => (S.uppercase ? w.word.toUpperCase() : w.word);
      let px = S.px;
      const setFont = () => (ctx.font = `${S.italic ? 'italic ' : ''}${S.weight || 700} ${px}px "${S.font}", "DM Sans", sans-serif`);
      setFont();
      // measure, shrink to fit the safe width
      const maxW = W - S.side * 2;
      let space, lines;
      const measure = () => {
        // a real gap between words: outlines (ow/2 each side) + shadow eat into a bare ' ' width
        space = Math.max(ctx.measureText(' ').width, px * 0.26) + (S.outline ? S.ow : 0);
        lines = c.lines.map((ln) => {
          const ws = ln.map((w) => ({ w, s: txt(w), width: ctx.measureText(txt(w)).width }));
          return { ws, width: ws.reduce((a, x) => a + x.width, 0) + space * (ws.length - 1) };
        });
      };
      measure();
      const widest = Math.max(...lines.map((l) => l.width));
      if (widest > maxW) { px = px * maxW / widest; setFont(); measure(); }
      const lh = px * (S.lineH || 1.2);
      const blockH = lh * lines.length;
      let top;
      if (S.position === 'top') top = S.margin;
      else if (S.position === 'center' || S.position === 'middle') top = (H - blockH) / 2;
      else top = H - S.margin - blockH;
      // entrance: slight rise
      const rise = (1 - easeOut(fin)) * px * 0.25;
      top += rise;
      ctx.globalAlpha *= alpha;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;

      if (S.bg) {
        const bw = Math.max(...lines.map((l) => l.width)) + px * 0.9, bh = blockH + px * 0.45;
        ctx.fillStyle = S.bg;
        roundRect(ctx, (W - bw) / 2, top - px * 0.225, bw, bh, px * 0.42);
        ctx.fill();
      }

      const activeIdx = { li: -1, wi: -1 };
      lines.forEach((ln, li) => ln.ws.forEach((x, wi) => { if (t >= x.w.start && t < x.w.end + 0.001) { activeIdx.li = li; activeIdx.wi = wi; } }));
      // the popped (scaled-up) active word gets its own room, so it never runs into its neighbours
      const popScale = (w) => { const prog = Math.max(0, Math.min(1, (t - w.start) / Math.max(0.05, w.end - w.start))); return 1 + S.pop * Math.sin(Math.min(1, prog * 3) * Math.PI) * 0.6 + S.pop * 0.4; };
      let popSc = 1, popExtra = 0;
      if (S.pop && activeIdx.li >= 0) { const it = lines[activeIdx.li].ws[activeIdx.wi]; popSc = popScale(it.w); popExtra = it.width * (popSc - 1); }

      lines.forEach((ln, li) => {
        const y = top + lh * (li + 0.5);
        const lineExtra = li === activeIdx.li ? popExtra : 0;
        let x = (W - ln.width - lineExtra) / 2;
        ln.ws.forEach((it, wi) => {
          const w = it.w;
          const isActive = li === activeIdx.li && wi === activeIdx.wi;
          if (isActive) x += popExtra / 2;
          const spoken = t >= w.end;
          const prog = Math.max(0, Math.min(1, (t - w.start) / Math.max(0.05, w.end - w.start)));
          ctx.save();
          let fill = S.fill;
          // pop scale on active word
          if (isActive && S.pop) {
            const sc = popSc;
            ctx.translate(x + it.width / 2, y); ctx.scale(sc, sc); ctx.translate(-(x + it.width / 2), -y);
          }
          if (isActive && S.highlightBg) {
            ctx.fillStyle = S.highlightBg;
            const padX = px * 0.16, bh = px * 1.08;
            const grow = easeOut(Math.min(1, prog * 4));
            const bw = (it.width + padX * 2) * (0.85 + 0.15 * grow);
            roundRect(ctx, x + it.width / 2 - bw / 2, y - bh / 2, bw, bh, px * 0.22);
            ctx.fill();
            fill = S.highlightBgText || S.fill;
          }
          if (S.glow && !S.bg && !(isActive && S.highlightBg)) { ctx.save(); ctx.shadowColor = S.glow; ctx.shadowBlur = px * 0.35; ctx.fillStyle = S.glow; ctx.fillText(it.s, x, y); ctx.fillText(it.s, x, y); ctx.restore(); }
          if (S.shadow && !S.bg) { ctx.shadowColor = S.shadow; ctx.shadowBlur = px * 0.18; ctx.shadowOffsetY = px * 0.06; }
          if (S.outline && S.ow > 0) {
            ctx.strokeStyle = S.outline; ctx.lineWidth = S.ow;
            ctx.strokeText(it.s, x, y);
            ctx.shadowColor = 'transparent';
          }
          ctx.shadowColor = 'transparent';
          const lit = S.highlightMode === 'word' ? isActive : spoken;
          ctx.fillStyle = lit && !(isActive && S.highlightBg) ? S.highlight : fill;
          ctx.fillText(it.s, x, y);
          if (S.highlightMode !== 'word' && isActive && !S.highlightBg && prog > 0) {
            // karaoke sweep: clip L→R over the word's duration
            ctx.beginPath(); ctx.rect(x - 2, y - px, (it.width + 4) * prog, px * 2); ctx.clip();
            ctx.fillStyle = S.highlight; ctx.fillText(it.s, x, y);
          }
          ctx.restore();
          x += it.width + space + (isActive ? popExtra / 2 : 0);
        });
      });
      ctx.restore();
      return { chunk: c, alpha };
    }

    return {
      words,
      opts: o,
      chunks: (W = 1920, H = 1080) => chunksFor(W, H),
      duration: () => (words.length ? words[words.length - 1].end : 0),
      activeChunk,
      draw,
    };
  }

  let current = create([]);
  SD.captions = {
    presets,
    parseSRT,
    normalize,
    resolveStyle,
    create,
    load(input, opts) { current = create(input, opts); return current; },
    draw(ctx, t, W, H, style) { return current.draw(ctx, t, W, H, style); },
    get current() { return current; },
  };
})();
