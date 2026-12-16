/* SwapDraws — jsonio.js
   Import & export hand-authored JSON "scripts": describe scenes as data,
   get a whiteboard animation. Also accepts .swapdraws project backups.
   Script format v1 — see README.md for the full schema. */
(function () {
  const SD = (window.SD = window.SD || {});
  const U = SD.util;

  const STYLES = ['pro', 'writeon', 'wordpop', 'wordslide', 'scalein', 'maskwipe', 'draw', 'drawfill', 'chalk', 'sketch', 'handwrite', 'typewriter', 'scan', 'chunks', 'spiral', 'radial', 'wipe', 'fade', 'pop', 'slide', 'rise', 'none'];
  const EXITS = ['none', 'fade', 'shrink', 'slide', 'dissolve', 'erase'];
  const DIRS = ['ltr', 'rtl', 'ttb', 'btt', 'center', 'random'];
  const EASES = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'bounceSoft'];
  const TRANSITIONS = ['none', 'fade', 'erase', 'pan-left', 'pan-up', 'whip', 'zoom', 'wipe-left', 'wipe-right', 'wipe-up', 'wipe-down', 'slide-left', 'slide-right', 'slide-up', 'slide-down'];
  const HANDS = ['inherit', 'none', 'hand1', 'hand2', 'hand3', 'hand4'];
  const handOk = (h) => HANDS.includes(h) || !!(SD.assets && SD.assets.HANDS && SD.assets.HANDS[h] && !SD.assets.HANDS[h].none);
  const ANNOTATE_KINDS = ['arrow', 'ring', 'circle', 'ellipse', 'underline', 'highlight', 'highlighter', 'tick', 'check', 'cross', 'bracket', 'box', 'rect'];
  const presetOf = (id) => (id && SD.presets && SD.presets.ids && SD.presets.ids.includes(id) ? SD.presets.get(id) : null);
  const isDarkHex = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return false; const n = parseInt(m[1], 16); return (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) < 110; };
  /** caption style for a preset (karaoke, styled like the board) */
  function captionStyleFor(pr, over) {
    const st = { preset: 'bold', pop: 0.05 }; // small pop: a big one eats the word gaps
    if (pr && pr.caption && pr.caption.preset) return Object.assign({ preset: pr.caption.preset }, over || {});
    if (pr && pr.caption) {
      const c = pr.caption;
      // rough display faces (Permanent Marker…) break up under a caption outline: keep the clean bold caption face for those
      const clean = ['Nunito', 'DM Sans', 'Kalam', 'Patrick Hand', 'Space Mono'].includes(c.font);
      Object.assign(st, { fill: c.fill, highlight: c.highlight, outline: c.outline, outlineW: Math.round(74 * Math.min(0.12, c.outlineWidth || 0.12)) });
      if (clean) Object.assign(st, { font: c.font, weight: c.weight >= 600 ? 700 : 400 });
      if (c.boxAlpha > 0 && c.box) { const m = /^#?([0-9a-f]{6})$/i.exec(c.box); if (m) { const n = parseInt(m[1], 16); st.bg = `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${c.boxAlpha})`; } }
      if (/Kalam|Patrick|Caveat|Shadows/.test(c.font)) st.uppercase = false;
    }
    return Object.assign(st, over || {});
  }
  const FONTS = SD.assets && SD.assets.UI_FONTS ? SD.assets.UI_FONTS.map((f) => f.family) : ['Caveat', 'Patrick Hand', 'Permanent Marker', 'Shadows Into Light Two', 'Kalam', 'Nunito', 'DM Sans', 'Merriweather', 'Space Mono'];

  const fail = (msg) => { throw new Error(msg); };
  const camelize = (s) => String(s).replace(/[-_ ]([a-z])/g, (_, c) => c.toUpperCase());
  const libMatch = (lib, id) => (lib[id] ? id : (lib[camelize(id)] ? camelize(id) : null));

  /* ───────── value helpers ───────── */
  const num = (v) => (typeof v === 'number' && isFinite(v));
  const posN = (v, total, dflt = 0.5) => {
    if (v === 'center') return total / 2;
    if (v === 'left' || v === 'top') return total * 0.25;
    if (v === 'right' || v === 'bottom') return total * 0.75;
    if (num(v)) return (Math.abs(v) <= 1 ? v * total : v);
    return total * dflt;
  };
  const sizeN = (v, total, dfltFrac) => (!num(v) ? total * dfltFrac : (Math.abs(v) <= 1 ? v * total : v));

  /* ───────── v3 title / end cards ───────── */
  /** v3 title treatment: optional kicker (small accent caps) → title (hand-lettered, highlighter swept under it)
      → subtitle; motion: handwrite (default) | wordpop | wordslide | scalein | maskwipe | typewriter | writeon */
  function titleLayers(tc, y0) {
    if (typeof tc === 'string') tc = { title: tc };
    const motion = tc.motion || tc.style || 'handwrite', accent = tc.accent || 'sweep', out = [];
    const sub = !!tc.subtitle, kick = !!tc.kicker;
    const yT = num0(tc.y, y0 != null ? y0 : (sub ? 0.44 : 0.48));
    if (kick) out.push({ type: 'text', name: 'Kicker', role: 'label', accent: true, text: String(tc.kicker).toUpperCase(), size: tc.kickerSize || 0.042, y: yT - (tc.size || 0.12) * 0.95, style: motion === 'handwrite' ? 'wordslide' : motion, spacing: 3 });
    out.push({ type: 'text', name: tc.name || 'Title', role: 'title', text: String(tc.title || 'Title'), size: tc.size || 0.12, y: yT, style: motion, underline: accent === 'underline' ? 'line' : (accent === 'none' ? 'none' : accent), hlColor: tc.hlColor, font: tc.font });
    if (sub) out.push({ type: 'text', name: 'Subtitle', role: 'body', text: String(tc.subtitle), size: tc.subSize || 0.055, bold: false, y: yT + (tc.size || 0.12) * 1.15, style: motion === 'handwrite' ? 'handwrite' : 'wordslide' });
    return out;
  }
  function titleCardScene(tc, pr) {
    if (typeof tc === 'string') tc = { title: tc };
    return { name: 'Title card', preset: tc.preset, hold: num0(tc.hold, 1.0), transition: tc.transition || { type: 'fade', duration: 0.6 }, autoCamera: false, drift: 1, layers: titleLayers(tc) };
  }
  function endCardScene(ec, pr) {
    const brand = pr && pr.brand;
    const name = ec.name != null ? ec.name : (brand ? brand.credit : '');
    const handle = ec.handle != null ? ec.handle : (brand ? brand.handle : '');
    const cta = ec.cta != null ? ec.cta : (brand ? 'Follow for more!' : 'Thanks for watching!');
    const layers = [];
    if (cta) layers.push({ type: 'text', name: 'CTA', role: 'title', text: String(cta), size: 0.1, y: name ? 0.36 : 0.48, style: 'handwrite' });
    if (name) layers.push({ type: 'text', name: 'Credit', role: 'body', text: String(name), size: 0.085, y: 0.56, style: 'handwrite' });
    if (name) layers.push({ type: 'annotate', kind: 'highlight', target: 'Credit' });
    if (handle) layers.push({ type: 'text', name: 'Handle', role: 'label', accent: true, text: String(handle), size: 0.06, bold: false, y: 0.7, style: 'handwrite' });
    return { name: 'End card', preset: ec.preset, hold: num0(ec.hold, 1.6), transition: { type: 'fade', duration: 0.6 }, autoCamera: false, drift: 1, layers };
  }
  function num0(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }

  /* ───────── script → project ───────── */
  async function buildProject(spec, warn) {
    const S = SD.state, E = SD.engine;
    // every font face a text layer or caption may use must be loaded BEFORE measuring (else canvas falls back to serif)
    try { await Promise.race([Promise.all(FONTS.flatMap((f) => SD.assets.fontWeights(f).concat(['400', '700']).map((w) => document.fonts.load(`${w} 40px "${f}"`, 'aक')))), new Promise((r) => setTimeout(r, 5000))]); } catch (e) { /* offline fallback */ }
    const V3 = (+spec.swapdraws || 1) >= 3; // schema v3: pro defaults (keyed images drawn with "pro", photo hands…)
    const name = typeof spec.name === 'string' && spec.name.trim() ? spec.name.trim().slice(0, 80) : 'JSON storyboard';

    // build into a detached project object — the live project is swapped
    // only once everything exists, so no bus event ever sees an empty scene list
    const cw0 = spec.canvas || {};
    const aspect = ['16:9', '9:16', '1:1', '4:3'].includes(cw0.aspect) ? cw0.aspect : '16:9';
    const res = [720, 1080, 2160].includes(+cw0.resolution) ? +cw0.resolution : 1080;
    const p = { id: U.uid('prj'), name, created: Date.now(), modifiedAt: Date.now(), activeSceneIdx: 0, canvas: {}, scenes: [], _cv: 1 };
    S.setCanvasAspect(p, aspect, res);
    const CW = p.canvas.width, CH = p.canvas.height;

    if (!Array.isArray(spec.scenes) && !(V3 && (spec.titleCard || spec.endCard))) fail('Script needs a "scenes" array with at least one scene.');
    if (V3 && SD.presets && SD.presets.registerExtraHands) SD.presets.registerExtraHands();
    if (spec.preset != null && !presetOf(spec.preset)) warn.push(`unknown preset "${spec.preset}" (known: ${(SD.presets && SD.presets.ids || []).join(', ')})`);
    const PR0 = presetOf(spec.preset) || (V3 ? presetOf('pro-whiteboard') : null);
    let PR = PR0;
    // v3 title / end cards become ordinary scenes (fully editable after import)
    const scenesIn = (Array.isArray(spec.scenes) ? spec.scenes : []).slice();
    if (V3 && spec.titleCard) scenesIn.unshift(titleCardScene(spec.titleCard, PR0));
    if (V3 && spec.endCard !== false && (spec.endCard || (PR0 && PR0.brand))) scenesIn.push(endCardScene(spec.endCard || {}, PR0));
    if (!scenesIn.length) fail('Script needs a "scenes" array with at least one scene.');

    const mkCommon = (l, o, idx) => {
      const a = l.anim;
      if (o.name != null) l.name = String(o.name).slice(0, 40) || l.name;
      if (num(o.rot)) l.rot = o.rot;
      if (num(o.opacity)) l.opacity = U.clamp(o.opacity, 0, 100);
      if (o.flipX) l.flipX = true; if (o.flipY) l.flipY = true;
      if (o.hidden || o.visible === false) l.visible = false;
      l.start = num(o.delay) ? Math.max(0, o.delay) : (num(o.start) ? Math.max(0, o.start) : 0);
      if (num(o.duration)) l.duration = U.clamp(o.duration, 0.1, 600);
      if (o.style != null && l.type !== 'annotate') { if (STYLES.includes(o.style)) a.style = o.style; else warn.push(`layer ${idx}: unknown style "${o.style}" → draw`); } // annotate: style is the mark's own look (squiggle…)
      if (o.dir != null && DIRS.includes(o.dir)) a.dir = o.dir;
      if (o.easing != null && EASES.includes(o.easing)) a.easing = o.easing;
      const ink = o.ink || o.color;
      if (ink) a.strokeColor = String(ink);
      if (num(o.strokeWidth)) a.strokeWidth = U.clamp(o.strokeWidth, 1, 60);
      if (o.fillReveal != null) a.fillReveal = !!o.fillReveal;
      if (o.rainbow != null) a.rainbow = !!o.rainbow;
      if (num(o.jitter)) a.jitter = U.clamp(o.jitter, 0, 100);
      if (o.sfx != null) a.sfx = !!o.sfx;
      if (o.hand != null && handOk(o.hand)) a.hand = o.hand;
      if (o.handRotate != null) a.handRotate = !!o.handRotate;
      if (o.algo != null && ['edge', 'adaptive', 'chroma', 'log'].includes(o.algo)) a.algo = o.algo;
      if (num(o.sensitivity)) a.sensitivity = U.clamp(o.sensitivity, 0, 1);
      if (o.inkMode != null && ['dark', 'pen', 'light', 'alpha'].includes(o.inkMode)) a.inkMode = o.inkMode;
      if (typeof o.inkColor === 'string') a.inkColor = o.inkColor;
      if (num(o.lineFrac)) a.lineFrac = U.clamp(o.lineFrac, 0.2, 0.95);
      if (o.legacy) a.legacy = true;
      if (o.exit && EXITS.includes(o.exit.style)) { a.exitStyle = o.exit.style; if (num(o.exit.duration)) a.exitDur = o.exit.duration; }
    };

    const place = (l, o) => {
      // explicit w/h → fit content proportionally; then position center-x/y by x/y
      if (num(o.w) || num(o.h)) {
        const tw = num(o.w) ? sizeN(o.w, CW, 0.2) : 0, th = num(o.h) ? sizeN(o.h, CH, 0.2) : 0;
        const sc = tw && th ? Math.min(tw / l.w, th / l.h) : (tw ? tw / l.w : th / l.h);
        l.w = Math.max(10, Math.round(l.w * sc)); l.h = Math.max(10, Math.round(l.h * sc));
      }
      l.x = Math.round(posN(o.x, CW) - l.w / 2);
      l.y = Math.round(posN(o.y, CH) - l.h / 2);
    };

    const buildText = (o, idx) => {
      const size = sizeN(o.size, CH, 0.14);
      const role = ['title', 'label', 'body'].includes(o.role) ? o.role : 'body';
      const pf = PR && PR.fonts ? PR.fonts[role] : null;
      if (pf && !o.font) o = { ...o, font: pf.family, bold: o.bold != null ? o.bold : pf.weight >= 600 };
      if (PR && !o.color && !o.ink) { const rc = PR.roleColors && PR.roleColors[role]; o = { ...o, color: o.accent || rc === 'accent' ? PR.accents.marker : (rc || PR.ink) }; }
      const l = S.baseLayer('text', 0, 0, 40, 20, o.name || 'Text');
      l.text = {
        content: String(o.text ?? o.content ?? ''),
        font: FONTS.includes(o.font) ? o.font : (o.font ? (warn.push(`layer ${idx}: unknown font "${o.font}" → Caveat`), 'Caveat') : 'Caveat'),
        size: Math.round(U.clamp(size, 8, CH)),
        bold: o.bold !== false, italic: !!o.italic,
        color: String(o.color || o.ink || '#222831'),
        align: ['left', 'center', 'right'].includes(o.align) ? o.align : 'center',
        lineH: num(o.lineH) ? U.clamp(o.lineH, 0.8, 3) : 1.25,
        spacing: num(o.spacing) ? o.spacing : 0,
        underline: ['none', 'line', 'squiggle', 'highlight', 'sweep'].includes(o.underline) ? o.underline : 'none',
      };
      if (num(o.weight)) l.text.weight = String(o.weight);
      if (typeof o.hlColor === 'string' || typeof o.highlighter === 'string') l.text.hlColor = String(o.hlColor || o.highlighter);
      else if (l.text.underline === 'sweep' && PR) l.text.hlColor = PR.accents.highlighter;
      if (num(o.hlAlpha)) l.text.hlAlpha = U.clamp(o.hlAlpha, 0.1, 1);
      if (typeof o.barColor === 'string') l.text.barColor = o.barColor;
      let L = E.textLayout(l);
      if (V3 && o.fit !== false) { // v3: text auto-fits the canvas (no more off-canvas titles)
        const maxW = CW * (num(o.maxWidth) ? U.clamp(o.maxWidth, 0.1, 1) : 0.9);
        if (L.w > maxW) { l.text.size = Math.max(8, Math.floor(l.text.size * maxW / L.w)); L = E.textLayout(l); }
      }
      l.w = Math.max(24, Math.ceil(L.w)); l.h = Math.max(18, Math.ceil(L.h));
      l.anim.style = o.style || 'handwrite';
      l.anim.strokeColor = l.text.color;
      return l;
    };

    const buildIcon = (o, idx) => {
      const iconId = libMatch(SD.tools.ICONS, String(o.icon || ''));
      if (!iconId) { warn.push(`layer ${idx}: unknown icon "${o.icon}" → skipped`); return null; }
      const sz = Math.round(sizeN(o.size, CW, 0.16));
      const l = S.baseLayer('icon', 0, 0, sz, sz, o.name || ('Icon ' + iconId));
      l.icon = { iconId, color: String(o.color || o.ink || '#222831'), sw: num(o.sw) ? U.clamp(o.sw, 0.4, 8) : 2 };
      l.anim.style = o.style || 'draw';
      l.anim.strokeColor = l.icon.color;
      return l;
    };

    const buildShape = (o, idx) => {
      const shapeId = libMatch(SD.tools.SHAPES, String(o.shape || ''));
      if (!shapeId) { warn.push(`layer ${idx}: unknown shape "${o.shape}" → skipped`); return null; }
      const w = Math.round(sizeN(o.size, CW, 0.22)), h = Math.round(w * (13 / 22));
      const l = S.baseLayer('shape', 0, 0, w, h, o.name || SD.tools.SHAPES[shapeId].name);
      const fill = typeof o.fill === 'string' ? o.fill : (o.fill === true ? String(o.color || '#ffd166') : 'none');
      l.shape = { shapeId, stroke: String(o.color || o.ink || '#222831'), fill, sw: num(o.strokeWidth) ? U.clamp(o.strokeWidth, 1, 40) : Math.max(4, Math.round(CW / 240)) };
      l.anim.style = o.style || 'draw';
      l.anim.strokeColor = l.shape.stroke;
      return l;
    };

    const buildSvg = async (o, idx) => {
      let svgObj = null;
      try {
        let text;
        if (String(o.src).startsWith('data:image/svg+xml')) text = decodeURIComponent(String(o.src).split(',')[1] || '');
        else text = await (await fetch(String(o.src))).text();
        svgObj = await SD.tools.importSVG(new File([text], 'script.svg', { type: 'image/svg+xml' }));
      } catch (e) { warn.push(`layer ${idx}: SVG could not be loaded (${e.message || 'fetch failed'}) — skipped`); return null; }
      const { w, h } = (() => { const m = Math.min(CW * 0.55 / svgObj.vbW, CH * 0.55 / svgObj.vbH, 2); return { w: Math.round(svgObj.vbW * m), h: Math.round(svgObj.vbH * m) }; })();
      const l = S.baseLayer('svg', 0, 0, w, h, o.name || 'SVG');
      l.svg = svgObj;
      l.anim.fillReveal = svgObj.hasFills;
      return l;
    };

    const buildImage = async (o, idx) => {
      let reg = null;
      try {
        const src = String(o.src);
        if (src.startsWith('data:')) reg = await SD.assets.registerDataURL(src);
        else { const blob = await (await fetch(src)).blob(); reg = await SD.assets.registerImage(new File([blob], o.name || 'image.png', { type: blob.type || 'image/png' })); }
      } catch (e) { warn.push(`layer ${idx}: image could not be loaded (${e.message || 'fetch failed'}) — skipped`); return null; }
      const m = Math.min(CW * 0.6 / reg.width, CH * 0.6 / reg.height, 1.5);
      const l = S.baseLayer('image', 0, 0, Math.round(reg.width * m), Math.round(reg.height * m), o.name || 'Image');
      l.image = { assetId: reg.id, nw: reg.width, nh: reg.height, bgKey: o.bgKey != null ? !!o.bgKey : (V3 && !o.frame) };
      if (['circle', 'card'].includes(o.frame)) { l.image.frame = o.frame; if (typeof o.frameColor === 'string') l.image.frameColor = o.frameColor; if (o.frame === 'circle') { const m0 = Math.min(l.w, l.h); l.w = l.h = m0; } }
      l.anim.style = o.style || (l.image.frame ? 'pop' : (V3 ? 'pro' : 'drawfill'));
      // dark boards: the bold black outline is redrawn in the board's ink (chalk-white etc.), fills keep their colours
      if (PR && o.inkColor == null && !o.inkMode && isDarkHex(PR.background.color)) l.anim.inkColor = PR.ink;
      return l;
    };

    const buildAudio = async (o, idx) => {
      if (!o.src) { warn.push(`layer ${idx}: audio layer needs a "src" (data-URL or URL) — skipped`); return null; }
      let reg = null;
      try {
        const src = String(o.src);
        if (src.startsWith('data:')) reg = await SD.assets.registerAudioDataURL(src, { name: o.name || 'Audio clip' });
        else { const blob = await (await fetch(src)).blob(); reg = await SD.assets.registerAudio(blob, { name: o.name || 'Audio clip' }); }
        if (!reg.duration) throw new Error('could not read audio duration');
      } catch (e) { warn.push(`layer ${idx}: audio could not be loaded (${e.message || 'fetch failed'}) — skipped`); return null; }
      const l = S.baseLayer('audio', 0, 0, 0, 0, o.name || 'Audio clip');
      l.audio = {
        assetId: reg.id,
        volume: U.clamp(num(o.volume) ? o.volume : 1, 0, 1),
        loop: !!o.loop,
        mediaDuration: Math.round(reg.duration * 100) / 100,
      };
      l.duration = U.clamp(num(o.duration) ? o.duration : reg.duration, 0.1, 600);
      return l;
    };

    const buildDrawing = (o, idx) => {
      if (!Array.isArray(o.strokes) || !o.strokes.length) { warn.push(`layer ${idx}: drawing has no strokes — skipped`); return null; }
      const norm = !!o.normalized;
      const strokes = [];
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const s of o.strokes) {
        if (!Array.isArray(s.pts) || s.pts.length < 4) continue;
        const pts = s.pts.map((v, i) => (norm ? v * (i % 2 ? CH : CW) : +v));
        for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); y0 = Math.min(y0, pts[i + 1]); x1 = Math.max(x1, pts[i]); y1 = Math.max(y1, pts[i + 1]); }
        strokes.push({ color: String(s.color || o.ink || '#222831'), width: num(s.width) ? U.clamp(s.width, 1, 80) : 7, alpha: num(s.alpha) ? U.clamp(s.alpha, 0.05, 1) : 1, pts });
      }
      if (!strokes.length) { warn.push(`layer ${idx}: drawing had no valid strokes — skipped`); return null; }
      const pad = 26; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
      const l = S.baseLayer('drawing', x0, y0, (x1 + pad) - x0, (y1 + pad) - y0, o.name || 'Drawing');
      l.drawing = { strokes: strokes.map((s) => ({ color: s.color, width: s.width, alpha: s.alpha, pts: s.pts.map((v, i) => i % 2 ? v - y0 : v - x0) })) };
      l._jsonNoRepos = true; // keep authored coordinates
      return l;
    };

    /* v3 marker annotations: drawn by the hand, aimed at a layer by name ("target") or at explicit coords */
    const P2 = (v, tot) => (num(v) ? (Math.abs(v) <= 1 ? v * tot : v) : null);
    const tightBox = (l) => {
      let bx = [l.x, l.y, l.w, l.h];
      if (l.type === 'image' || l.type === 'text') {
        try {
          const c = E.layerContent(p, l), w = c.width, h = c.height, d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
          let x0 = w, y0 = h, x1 = -1, y1 = -1;
          for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (d[(y * w + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          if (x1 > x0) bx = [l.x + x0 * l.w / w, l.y + y0 * l.h / h, (x1 - x0) * l.w / w, (y1 - y0) * l.h / h];
        } catch (e) { /* keep layer box */ }
      }
      return bx;
    };
    const buildAnnotate = (o, idx, scene, li) => {
      if (!SD.annotate) { warn.push(`layer ${idx}: annotate module missing — skipped`); return null; }
      const kind = String(o.kind || o.mark || 'ring').toLowerCase();
      if (!ANNOTATE_KINDS.includes(kind)) { warn.push(`layer ${idx}: unknown annotate kind "${o.kind}" → skipped`); return null; }
      let box = null;
      if (o.target != null) {
        const tl = typeof o.target === 'number' ? scene.layers[o.target] : scene.layers.slice().reverse().find((x) => x.name === String(o.target));
        if (!tl) { warn.push(`layer ${idx}: annotate target "${o.target}" not found in this scene (targets must come earlier) — skipped`); return null; }
        box = tightBox(tl);
        if (Array.isArray(o.region) && o.region.length === 4) { const r = o.region; box = [box[0] + r[0] * box[2], box[1] + r[1] * box[3], r[2] * box[2], r[3] * box[3]]; }
      } else if (Array.isArray(o.box) && o.box.length === 4) {
        box = [P2(o.box[0], CW), P2(o.box[1], CH), P2(o.box[2], CW), P2(o.box[3], CH)];
      }
      const lw = num(o.width) ? o.width : Math.max(5, Math.round(CW / 250 * (PR ? PR.lineWidthScale : 1)));
      const isHi = kind === 'highlight' || kind === 'highlighter';
      const spec = { kind, seed: o.seed != null ? o.seed : `${idx}-${kind}`,
        color: String(o.color || o.ink || (isHi ? (PR ? PR.accents.highlighter : '#FFE14D') : (PR ? PR.accents.marker : '#D7263D'))) };
      if (isHi) spec.alpha = num(o.alpha) ? o.alpha : (PR ? PR.accents.highlighterAlpha : 0.38);
      if (!isHi || num(o.width)) spec.width = lw; // highlighter width follows the row height by default
      for (const k of ['curve', 'head', 'pad', 'overshoot', 'tilt', 'style', 'wavelength', 'amplitude', 'spacing', 'lines', 'side', 'gap', 'depth', 'wobble']) if (o[k] != null) spec[k] = o[k];
      const bxo = box ? { x: box[0], y: box[1], w: box[2], h: box[3] } : null;
      if (kind === 'arrow') {
        if (Array.isArray(o.from) && Array.isArray(o.to)) { spec.from = [P2(o.from[0], CW), P2(o.from[1], CH)]; spec.to = [P2(o.to[0], CW), P2(o.to[1], CH)]; }
        else if (bxo) {
          const side = o.from || o.side || 'left', L = Math.max(CW, CH) * (num(o.length) ? o.length : 0.11), cx = bxo.x + bxo.w / 2, cy = bxo.y + bxo.h / 2, g = 10;
          if (side === 'right') { spec.to = [bxo.x + bxo.w + g, cy]; spec.from = [spec.to[0] + L, cy + L * 0.45]; }
          else if (side === 'top') { spec.to = [cx, bxo.y - g]; spec.from = [cx - L * 0.45, spec.to[1] - L]; }
          else if (side === 'bottom') { spec.to = [cx, bxo.y + bxo.h + g]; spec.from = [cx + L * 0.45, spec.to[1] + L]; }
          else { spec.to = [bxo.x - g, cy]; spec.from = [spec.to[0] - L, cy + L * 0.45]; }
          if (spec.curve == null) spec.curve = side === 'right' || side === 'bottom' ? -0.25 : 0.25;
        } else { warn.push(`layer ${idx}: arrow needs "target" or "from"/"to" — skipped`); return null; }
      } else if (kind === 'tick' || kind === 'check' || kind === 'cross') {
        if (num(o.x) && num(o.y) && !bxo) { spec.x = P2(o.x, CW); spec.y = P2(o.y, CH); }
        else if (bxo) { const at = o.at || 'right'; spec.x = at === 'center' ? bxo.x + bxo.w / 2 : bxo.x + bxo.w + Math.min(bxo.w, bxo.h) * 0.3; spec.y = at === 'center' ? bxo.y + bxo.h / 2 : bxo.y + bxo.h * 0.3; if (kind === 'cross' && at === 'center') spec.box = bxo; }
        else { warn.push(`layer ${idx}: ${kind} needs "target" or "x"/"y" — skipped`); return null; }
        spec.size = num(o.size) ? P2(o.size, CH) : (bxo ? Math.max(40, Math.min(bxo.w, bxo.h) * 0.45) : CH * 0.08);
      } else if (bxo) spec.box = bxo;
      else { warn.push(`layer ${idx}: ${kind} needs "target" or "box" — skipped`); return null; }
      let st;
      try { st = SD.annotate.build(spec); } catch (e) { warn.push(`layer ${idx}: annotate failed (${e.message}) — skipped`); return null; }
      const b = SD.annotate.bounds(st);
      const pad = 6;
      const l = S.baseLayer('annotate', b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2, o.name || ('Mark ' + kind));
      spec._ox = b.x - pad; spec._oy = b.y - pad; spec._w = l.w; spec._h = l.h;
      l.annotate = spec;
      l._jsonNoRepos = true;
      l.anim.strokeColor = spec.color;
      return l;
    };

    // v3 voice block: Cartesia settings for the in-app Voice studio. Never an API key: keys live only in the browser.
    let VOICE = null;
    if (V3 && spec.voice && typeof spec.voice === 'object') {
      const v = spec.voice;
      if (Object.keys(v).some((k) => /key|token|secret/i.test(k))) warn.push('voice: API keys are never read from a script (paste the key in the Voice studio instead) — ignored');
      VOICE = { provider: 'cartesia' };
      if (typeof v.voiceId === 'string' || typeof v.voice === 'string') VOICE.voiceId = String(v.voiceId || v.voice).trim().slice(0, 80);
      if (typeof v.model === 'string') VOICE.model = v.model.trim().slice(0, 40);
      if (typeof v.lang === 'string' || typeof v.language === 'string') VOICE.lang = String(v.lang || v.language).trim().slice(0, 8);
      if (v.perScene != null) VOICE.perScene = !!v.perScene;
      if (v.captions != null) VOICE.captions = !!v.captions;
      if (Array.isArray(v.script)) VOICE.script = v.script.map((x) => (typeof x === 'string' ? x : ''));
      else if (typeof v.script === 'string') VOICE.script = v.script.split(/\n\s*\n/);
    }
    // captions words first: scenes can anchor layers to spoken words
    let WORDS = [];
    if (spec.captions && SD.captions) { try { const c0 = spec.captions; WORDS = SD.captions.normalize(Array.isArray(c0) ? c0 : (typeof c0 === 'string' ? c0 : (c0.words || c0.srt || []))); } catch (e) { WORDS = []; } }
    // scenes
    let layerCount = 0;
    for (let si = 0; si < scenesIn.length; si++) {
      const ss = scenesIn[si] || {};
      const scene = S.newScene(ss.name || `Scene ${si + 1}`);
      PR = ss.preset != null ? (presetOf(ss.preset) || (warn.push(`scene ${si + 1}: unknown preset "${ss.preset}"`), PR0)) : PR0;
      if (PR) {
        scene.preset = PR.id;
        scene.background = { type: PR.background.fallbackType === 'color' ? 'color' : PR.background.fallbackType, color: PR.background.color, texture: PR.background.texture || undefined, vignette: PR.paper ? PR.paper.vignette * 0.6 : 0, light: PR.background.light || 0 };
        if (!scene.background.texture) delete scene.background.texture;
      }
      // background: 'chalk' | '#1e2622' | {type:'chalk'} | {color:'#1e2622'}
      let bg = typeof ss.background === 'string' ? ss.background : (ss.background || {});
      if (typeof bg === 'string') bg = E.BG_DEFS[bg] ? { type: bg } : (/^#|^rgb|^hsl/i.test(bg) ? { color: bg } : { type: bg });
      if (ss.background != null) {
        const bo = typeof ss.background === 'object' ? ss.background : {};
        if (typeof bo.texture === 'string') { scene.background.texture = bo.texture; scene.background.vignette = num(bo.vignette) ? bo.vignette : 0; }
        else if (bo.light == null) { delete scene.background.texture; scene.background.vignette = 0; }
        if (num(bo.light)) scene.background.light = U.clamp(bo.light, 0, 1.5);
      }
      if (bg.type) { if (E.BG_DEFS[bg.type]) scene.background.type = bg.type; else warn.push(`scene ${si + 1}: unknown background "${bg.type}" → white`); }
      if (bg.color && bg.color !== 'auto') { scene.background.type = 'color'; scene.background.color = String(bg.color); }
      if (ss.hand != null && handOk(ss.hand) && ss.hand !== 'inherit') scene.defaultHand = ss.hand;
      else if (PR) scene.defaultHand = SD.presets.resolveHand(PR.id);
      const tr = typeof ss.transition === 'string' ? { type: ss.transition } : (ss.transition || null);
      if (tr && tr.type) scene.transition.type = TRANSITIONS.includes(tr.type) ? tr.type : (warn.push(`scene ${si + 1}: unknown transition "${tr.type}" → fade`), 'fade');
      if (tr && num(tr.duration)) scene.transition.duration = U.clamp(tr.duration, 0.1, 5);
      if (num(ss.hold)) scene.holdAfter = U.clamp(ss.hold, 0, 15);
      // v3 voice block: per-scene narration ("say") pre-fills the Voice studio, one paragraph per scene
      const say = ss.say != null ? ss.say : (ss.narration != null ? ss.narration : (VOICE && VOICE.script ? VOICE.script[si] : null));
      if (typeof say === 'string' && say.trim()) scene.notes = say.replace(/\s+/g, ' ').trim().slice(0, 4000);
      if (ss.camera && Array.isArray(ss.camera.keys)) {
        scene.camera.enabled = ss.camera.enabled !== false && ss.camera.keys.length >= 1;
        scene.camera.keys = ss.camera.keys.filter((k) => num(k.t)).map((k) => ({ t: U.clamp(k.t, 0, 3600), x: num(k.x) ? k.x : 0.5, y: num(k.y) ? k.y : 0.5, zoom: num(k.zoom) ? U.clamp(k.zoom, 0.4, 4) : 1 }));
      }

      // v3 macros: {"type":"title"|"titlecard", title, kicker, subtitle, motion, accent, y} → text layers
      const layers = [];
      for (const o of (Array.isArray(ss.layers) ? ss.layers : [])) {
        if (o && (o.type === 'title' || o.type === 'titlecard')) { const tl = titleLayers(o, num(o.y) ? o.y : null); if (num(o.delay)) tl[0].delay = o.delay; if (o.at != null) tl[0].at = o.at; layers.push(...tl); }
        else layers.push(o);
      }
      // v3 word anchors: "at": "plaque" | {word, n, offset, end} → start when the voiceover says that word
      const sceneStart = p.scenes.reduce((a, sc) => a + E.sceneDuration(p, sc), 0);
      const anchor = (spec0) => {
        if (!WORDS.length || spec0 == null) return null;
        const sp = typeof spec0 === 'string' ? { word: spec0 } : spec0;
        const want = String(sp.word || '').toLowerCase().replace(/[^\p{L}\p{N}'-]/gu, '');
        if (!want) return null;
        const hits = WORDS.filter((w) => w.start >= sceneStart - 0.05 && w.word.toLowerCase().replace(/[^\p{L}\p{N}'-]/gu, '').startsWith(want));
        const h = hits[Math.min(hits.length - 1, Math.max(0, (sp.n || 1) - 1))];
        if (!h) { warn.push(`scene ${si + 1}: anchor word "${sp.word}" not found after ${sceneStart.toFixed(2)}s`); return null; }
        return Math.max(0, (sp.end ? h.end : h.start) + (num(sp.offset) ? sp.offset : 0) - sceneStart);
      };
      let cursor = 0;
      for (let li = 0; li < layers.length; li++) {
        let o = layers[li] || {};
        // tick/check/cross use "at": "right" | "center" for placement; anything else is a word anchor
        const placeAt = (o.type === 'annotate' || o.type === 'mark') && ['right', 'center', 'left'].includes(o.at);
        if (o.at != null && !placeAt) { const ta = anchor(o.at); if (ta != null) o = { ...o, delay: Math.round(ta * 100) / 100 }; }
        let l = null;
        const type = o.type || (o.text != null ? 'text' : null);
        if (type === 'text') l = buildText(o, `${si + 1}.${li + 1}`);
        else if (type === 'icon') l = buildIcon(o, `${si + 1}.${li + 1}`);
        else if (type === 'shape') l = buildShape(o, `${si + 1}.${li + 1}`);
        else if (type === 'svg') l = await buildSvg(o, `${si + 1}.${li + 1}`);
        else if (type === 'image' || type === 'img') l = await buildImage(o, `${si + 1}.${li + 1}`);
        else if (type === 'drawing' || type === 'draw') l = buildDrawing(o, `${si + 1}.${li + 1}`);
        else if (type === 'audio' || type === 'sound') l = await buildAudio(o, `${si + 1}.${li + 1}`);
        else if (type === 'annotate' || type === 'mark') l = buildAnnotate(o, `${si + 1}.${li + 1}`, scene, li);
        else { warn.push(`scene ${si + 1}, layer ${li + 1}: unknown type "${o.type ?? '(missing)'}" — skipped`); continue; }
        if (!l) continue;
        mkCommon(l, o, `${si + 1}.${li + 1}`);
        if (!l._jsonNoRepos) place(l, o);
        if (l.type === 'annotate') { l.anim.fillReveal = false; if (!o.easing) l.anim.easing = 'easeOut'; l.anim.style = STYLES.includes(o.style) ? o.style : 'draw'; }
        delete l._jsonNoRepos;
        // sequencing: unless a delay was authored, chain layers in order.
        // audio underlays start with the scene and never shift the visual chain.
        if (!num(o.delay) && !num(o.start)) { l.start = l.type === 'audio' ? 0 : Math.round(cursor * 100) / 100; }
        if (!num(o.duration) && o.duration !== 0) l.duration = E.estimateDuration(p, l);
        if (l.type !== 'audio') cursor = l.start + l.duration + 0.25;
        scene.layers.push(l);
        layerCount++;
      }
      if (ss.until != null) { // scene lasts until that word is spoken (+ pad)
        const tu = anchor(typeof ss.until === 'string' ? { word: ss.until, end: true } : { end: true, ...ss.until });
        if (tu != null) scene.holdAfter = U.clamp(tu + (num(ss.pad) ? ss.pad : 0.5) - E.contentEnd(scene), 0.2, 30);
      }
      const wantAuto = ss.autoCamera === true || (V3 && ss.autoCamera !== false && !(ss.camera && Array.isArray(ss.camera.keys)));
      if (wantAuto && scene.layers.length) {
        scene.camera = { enabled: true, auto: true, keys: E.autoCamera(p, scene, { maxZoom: num(ss.maxZoom) ? U.clamp(ss.maxZoom, 1, 3) : undefined, captionBias: spec.captions ? 0.07 : 0, cropOk: ss.camera === 'beats' }) };
      }
      if (V3) scene.camera.drift = ss.drift === false ? 0 : (num(ss.drift) ? U.clamp(ss.drift, 0, 3) : 1);
      p.scenes.push(scene);
    }
    if (!p.scenes.length) fail('No scenes could be built from this script.');
    if (!layerCount) warn.push('No layers were created — check the "layers" arrays.');

    // optional full-track voiceover: "voiceover": "<data-URL>" | {src, volume, start, name}
    if (spec.voiceover != null) {
      const vo = typeof spec.voiceover === 'string' ? { src: spec.voiceover } : (spec.voiceover || {});
      try {
        if (!vo.src) throw new Error('missing "src"');
        const src = String(vo.src);
        let reg;
        if (src.startsWith('data:')) reg = await SD.assets.registerAudioDataURL(src, { name: vo.name || 'Voiceover' });
        else { const blob = await (await fetch(src)).blob(); reg = await SD.assets.registerAudio(blob, { name: vo.name || 'Voiceover' }); }
        if (!reg.duration) throw new Error('could not read audio duration');
        p.voiceover = {
          assetId: reg.id,
          volume: U.clamp(num(vo.volume) ? vo.volume : 1, 0, 1),
          start: num(vo.start) ? Math.max(0, vo.start) : 0,
          name: (vo.name || reg.name || 'Voiceover'),
          mediaDuration: Math.round(reg.duration * 100) / 100,
        };
      } catch (e) { warn.push(`voiceover could not be loaded (${e.message || 'fetch failed'}) — ignored`); }
    }

    // v3 karaoke captions: words JSON [{word,start,end}] (project-global seconds) or SRT text
    let captions = null;
    if (spec.captions) {
      const c = Array.isArray(spec.captions) ? { words: spec.captions } : (typeof spec.captions === 'string' ? { srt: spec.captions } : spec.captions);
      if (c.words || c.srt) captions = { enabled: c.enabled !== false, words: c.words || null, srt: c.srt || null, opts: c.opts || {}, style: captionStyleFor(PR0, typeof c.style === 'string' ? { preset: c.style } : c.style) };
      else warn.push('captions need "words" ([{word,start,end}]) or "srt"');
    }
    await E.preloadTextures(p);

    // atomic swap-in of the fully built project
    await S.createProject(name);
    S.project.scenes = p.scenes;
    S.project.canvas = p.canvas;
    S.project.voiceover = p.voiceover || null;
    S.project.captions = captions;
    S.project.preset = PR0 ? PR0.id : null;
    S.project.handScale = num(spec.handScale) ? U.clamp(spec.handScale, 0.4, 1.6) : (V3 ? 0.85 : 1);
    S.project.schema = V3 ? 3 : 1;
    S.project.voice = VOICE ? (({ script, ...rest }) => rest)(VOICE) : null;
    S.project.name = name;
    S.project.activeSceneIdx = 0;
    S.project._cv++;
    S._undo = []; S._redo = []; S.editTime = 0; S.selection = new Set();
    await S.afterLoad('import');
    S.saveNow();
    return { name, scenes: p.scenes.length, layers: layerCount };
  }

  /* ───────── entry points ───────── */
  async function importFile(file) {
    let payload;
    try { payload = JSON.parse(await file.text()); }
    catch (e) { U.toast('That file is not valid JSON (' + e.message.slice(0, 80) + ')', 'bad'); return false; }
    // project backup round-trip
    if (payload && payload.app === 'swapdraws' && payload.project) return SD.state.importProjectFile(file);
    const warn = [];
    try {
      const res = await buildProject(payload, warn);
      const wel = U.$('#welcomeOverlay'); if (wel) wel.hidden = true;
      if (warn.length) { console.warn('[SwapDraws JSON import]', warn); U.toast(`Imported "${res.name}" — ${res.scenes} scenes · ${res.layers} layers (${warn.length} warning${warn.length > 1 ? 's' : ''}, see console)`, 'ok'); }
      else U.toast(`Imported "${res.name}" — ${res.scenes} scenes · ${res.layers} layers 🎬`, 'ok');
      return true;
    } catch (e) {
      console.error('[SwapDraws JSON import]', e);
      U.toast('Import failed: ' + e.message, 'bad');
      return false;
    }
  }

  /* compact readable-script export of the current project (editable round trip) */
  function exportScript() {
    const p = SD.state.project, CW = p.canvas.width, CH = p.canvas.height;
    const px = (v, t) => Math.round((v / t) * 1000) / 1000;
    const audioSrc = (assetId) => {
      const meta = SD.assets.audioMetaSync(assetId);
      return (meta && meta.dataURL) || '(embedded audio — use project backup for fidelity)';
    };
    const layerOut = (l) => {
      if (l.type === 'audio' && l.audio) {
        return {
          type: 'audio', name: l.name, src: audioSrc(l.audio.assetId),
          delay: l.start, duration: Math.round(l.duration * 100) / 100,
          volume: l.audio.volume, loop: l.audio.loop || undefined,
        };
      }
      if (l.type === 'annotate' && l.annotate) { // v3: absolute-px spec (no target needed once placed)
        const sp = { ...l.annotate }; const ox = l.x - (sp._ox || 0), oy = l.y - (sp._oy || 0);
        const mv = (pt) => [Math.round(pt[0] + ox), Math.round(pt[1] + oy)];
        if (sp.box) sp.box = [Math.round(sp.box.x + ox), Math.round(sp.box.y + oy), Math.round(sp.box.w), Math.round(sp.box.h)];
        if (sp.from) sp.from = mv(sp.from); if (sp.to) sp.to = mv(sp.to);
        if (sp.x != null) sp.x = Math.round(sp.x + ox); if (sp.y != null) sp.y = Math.round(sp.y + oy);
        delete sp._ox; delete sp._oy; delete sp._w; delete sp._h;
        return { type: 'annotate', name: l.name, ...sp, delay: l.start, duration: Math.round(l.duration * 100) / 100 };
      }
      const o = { type: l.type, name: l.name, x: px(l.x + l.w / 2, CW), y: px(l.y + l.h / 2, CH), style: l.anim.style, delay: l.start, duration: Math.round(l.duration * 100) / 100 };
      if (l.anim.inkColor) o.inkColor = l.anim.inkColor;
      if (l.anim.inkMode) o.inkMode = l.anim.inkMode;
      if (l.type === 'image' && l.image) { o.w = px(l.w, CW); o.bgKey = !!l.image.bgKey; if (l.image.frame) { o.frame = l.image.frame; o.frameColor = l.image.frameColor; } }
      if (l.anim.hand !== 'inherit') o.hand = l.anim.hand;
      if (l.type === 'text') Object.assign(o, { text: l.text.content, font: l.text.font, size: l.text.size, color: l.text.color, bold: l.text.bold, italic: l.text.italic, align: l.text.align, underline: l.text.underline, weight: l.text.weight ? +l.text.weight : undefined, hlColor: l.text.hlColor, hlAlpha: l.text.hlAlpha, barColor: l.text.barColor, spacing: l.text.spacing || undefined, lineH: l.text.lineH !== 1.25 ? l.text.lineH : undefined, fit: false });
      if (l.type === 'icon') Object.assign(o, { icon: l.icon.iconId, color: l.icon.color, sw: l.icon.sw });
      if (l.type === 'shape') Object.assign(o, { shape: l.shape.shapeId, color: l.shape.stroke, fill: l.shape.fill, strokeWidth: l.shape.sw });
      if (l.type === 'drawing') o.strokes = l.drawing.strokes;
      if (l.type === 'image') o.src = '(embedded image — use project backup for fidelity)';
      return o;
    };
    const spec = {
      swapdraws: 3, name: p.name, preset: p.preset || undefined, handScale: p.handScale || undefined,
      captions: p.captions ? { words: p.captions.words || undefined, srt: p.captions.srt || undefined, style: p.captions.style, opts: p.captions.opts, enabled: p.captions.enabled } : undefined,
      canvas: { aspect: p.canvas.aspect === 'custom' ? '16:9' : p.canvas.aspect, resolution: p.canvas.res },
      voice: p.voice || undefined,
      voiceover: p.voiceover ? {
        src: audioSrc(p.voiceover.assetId),
        volume: p.voiceover.volume, start: p.voiceover.start || undefined,
        name: p.voiceover.name,
      } : undefined,
      scenes: p.scenes.map((s) => ({
        name: s.name, background: { type: s.background.type, color: s.background.type === 'color' ? s.background.color : undefined, texture: s.background.texture || undefined, vignette: s.background.vignette || undefined, light: s.background.light || undefined },
        transition: { type: s.transition.type, duration: s.transition.duration }, hold: s.holdAfter,
        say: s.notes || undefined,
        hand: s.defaultHand, preset: s.preset || undefined,
        camera: s.camera && s.camera.enabled ? { enabled: true, keys: s.camera.keys } : undefined,
        autoCamera: false, drift: s.camera && s.camera.drift ? s.camera.drift : false,
        layers: s.layers.map(layerOut),
      })),
    };
    U.download(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }), (p.name || 'project').replace(/\s+/g, '-').toLowerCase() + '.script.json');
    U.toast('Readable script JSON downloaded', 'ok');
  }

  /* sample script — showcases the format using live library ids */
  function sampleScript() {
    const icons = Object.keys(SD.tools.ICONS);
    const icon = icons.includes('rocket') ? 'rocket' : icons[0];
    const shp = Object.keys(SD.tools.SHAPES);
    const shape = shp.find((s) => /curly/i.test(s)) || shp.find((s) => /arrowright/i.test(s)) || shp[0];
    return {
      swapdraws: 1,
      name: 'My JSON Video',
      canvas: { aspect: '16:9', resolution: 1080 },
      scenes: [
        {
          name: 'Intro', background: 'dots', hand: 'hand1',
          transition: { type: 'fade', duration: 0.6 }, hold: 0.6,
          layers: [
            { type: 'text', text: 'Made from pure JSON!', font: 'Caveat', size: 0.15, color: '#222831', y: 0.4, style: 'handwrite', underline: 'squiggle' },
            { type: 'text', text: 'no clicks needed at all', font: 'Patrick Hand', size: 0.06, bold: false, color: '#5b6572', y: 0.6, style: 'handwrite', delay: 2.2 },
            { type: 'icon', icon, color: '#e85d3d', x: 0.82, y: 0.32, size: 0.13, style: 'draw', delay: 3.2, duration: 1.4 },
          ],
        },
        {
          name: 'Idea', background: 'chalk', hand: 'hand3',
          transition: { type: 'wipe-left', duration: 0.7 }, hold: 0.8,
          camera: { enabled: true, keys: [{ t: 0, x: 0.3, y: 0.55, zoom: 1.7 }, { t: 2.6, x: 0.6, y: 0.5, zoom: 1.7 }, { t: 5, x: 0.5, y: 0.5, zoom: 1 }] },
          layers: [
            { type: 'text', text: 'Edit → import → export', font: 'Patrick Hand', size: 0.09, color: '#f4f2e8', x: 0.3, y: 0.55, style: 'chalk', duration: 2.4 },
            { type: 'shape', shape, color: '#ffd166', x: 0.63, y: 0.45, size: 0.18, style: 'draw', delay: 2.6, duration: 1.4, handRotate: true },
          ],
        },
        {
          name: 'Outro', background: 'white', transition: { type: 'zoom', duration: 0.8 }, hold: 1,
          layers: [
            { type: 'text', text: 'Thanks for watching!', font: 'Caveat', size: 0.16, color: '#222831', y: 0.5, style: 'handwrite', underline: 'highlight', duration: 2 },
          ],
        },
      ],
    };
  }
  function downloadSample() {
    U.download(new Blob([JSON.stringify(sampleScript(), null, 2)], { type: 'application/json' }), 'sample.swapdraws.json');
    U.toast('Sample script downloaded — try importing it back!', 'ok');
  }

  SD.jsonio = { importFile, exportScript, sampleScript, downloadSample, FORMAT_VERSION: 3, captionStyleFor };
})();
