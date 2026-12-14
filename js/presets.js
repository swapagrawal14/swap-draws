/* SwapDraws — presets.js : board style presets (background texture, ink, fonts, accents, hand, captions)
 *
 * Standalone, data-only module. It never edits engine internals; load it after assets.js / engine.js
 * (or on its own) with:  <script src="js/presets.js"></script>
 *
 * API (all on window.SD.presets):
 *   SD.presets.list()                 -> array of preset objects, in display order
 *   SD.presets.get(id)                -> one preset object (deep copy) or null
 *   SD.presets.ids                    -> array of preset ids
 *   SD.presets['chalkboard']          -> the frozen preset object itself (also every other id)
 *   SD.presets.apply(project, id)     -> plain settings object for that preset, sized to project.canvas.
 *                                        Pure: it reads project (may be null) and returns a new object;
 *                                        the caller decides what to write where. See docs/PRESETS.md.
 *   SD.presets.extraHands             -> hand configs for assets/hands/extra-*.png (SD.assets.HANDS shape)
 *   SD.presets.registerExtraHands()   -> adds extraHands into SD.assets.HANDS if present (idempotent,
 *                                        additive only). Returns the list of ids now available.
 *   SD.presets.resolveHand(id)        -> the preset's hand id if it is loadable, else its core fallback
 *
 * Preset shape:
 *   { id, name, description,
 *     background: { texture, color, fallbackType },   // texture = assets/boards/<id>.jpg (1920x1080 JPG)
 *     ink, lineWidthScale,                             // stroke colour + multiplier on layer stroke width
 *     fonts: { title, body, label },                   // each { family, weight } from assets/fonts
 *     accents: { marker, highlighter, highlighterAlpha, secondary },
 *     hand: { default, fallback },                     // hand ids (x-* = extra hands, hand1..4 = core)
 *     caption: { font, weight, fill, outline, outlineWidth, highlight, highlightText, box, boxAlpha },
 *     paper: { grain, vignette, blend },               // 0..1 amounts for an optional overlay pass
 *     sfx: { hint, gain } }                            // suggested drawing sound: marker|chalk|pen|pencil|stylus
 */
(function () {
  'use strict';
  const SD = (window.SD = window.SD || {});

  const F = (family, weight) => ({ family, weight });

  /* ── extra hands (assets/hands/extra-*.png, MIT, see assets/hands/LICENSE-extra-hands) ──
     Same fields the core hand renderer reads: file, w, h, tipX, tipY, penAngle. */
  const extraHands = {
    'x-marker-wheatish': { name: 'Marker (wheatish)', file: 'assets/hands/extra-marker-wheatish.png', w: 799, h: 1450, tipX: 2.2, tipY: 90.1, penAngle: -149.5, kind: 'marker' },
    'x-chalk-wheatish': { name: 'Chalk (wheatish)', file: 'assets/hands/extra-chalk-wheatish.png', w: 859, h: 1413, tipX: 2.7, tipY: 74.6, penAngle: -149.7, kind: 'chalk' },
    'x-pen-wheatish': { name: 'Ballpoint (wheatish)', file: 'assets/hands/extra-pen-wheatish.png', w: 710, h: 1348, tipX: 3.4, tipY: 99.4, penAngle: -150.1, kind: 'pen' },
    'x-bluemarker-dark': { name: 'Blue marker (dark)', file: 'assets/hands/extra-bluemarker-dark.png', w: 799, h: 1451, tipX: 2.0, tipY: 88.4, penAngle: -149.4, kind: 'marker' },
    'x-redmarker-wheatish-sleeve': { name: 'Red marker (sleeve)', file: 'assets/hands/extra-redmarker-wheatish-sleeve.png', w: 801, h: 1427, tipX: 2.0, tipY: 92.9, penAngle: -150.2, kind: 'marker' },
  };

  const PRESETS = [
    {
      id: 'studio-whiteboard', name: 'Studio Whiteboard',
      description: 'Whiteboard-pro look: soft grey board under studio light, black marker, red marks, pink highlighter titles.',
      background: { texture: null, color: '#E7E7E5', fallbackType: 'studio', light: 1 },
      ink: '#1A1A1A', lineWidthScale: 1.0,
      fonts: { title: F('Patrick Hand', 400), body: F('Patrick Hand', 400), label: F('Permanent Marker', 400) },
      roleColors: { label: 'accent' },
      accents: { marker: '#C9302C', highlighter: '#F2A1B4', highlighterAlpha: 0.55, secondary: '#2B5D80' },
      hand: { default: 'x-marker-wheatish', fallback: 'hand2' },
      caption: { preset: 'pro', font: 'Fredoka', weight: 600, fill: '#1A1A1A', outline: null, outlineWidth: 0, highlight: '#FFFFFF', highlightText: '#FFFFFF', box: '#C9302C', boxAlpha: 0 },
      paper: { grain: 0.1, vignette: 0, light: 1, blend: 'multiply' },
      sfx: { hint: 'marker', gain: 0.6 },
    },
    {
      id: 'studio-blue', name: 'Studio Blue',
      description: 'Cool blue-grey studio board, slate-blue headings, blue marker hand, red marks, karaoke-sweep captions.',
      background: { texture: null, color: '#DCE2E6', fallbackType: 'studio', light: 1 },
      ink: '#1B2630', lineWidthScale: 1.0,
      fonts: { title: F('Patrick Hand', 400), body: F('Patrick Hand', 400), label: F('Permanent Marker', 400) },
      roleColors: { title: '#2B5D80', label: 'accent' },
      accents: { marker: '#C9302C', highlighter: '#F5E3A3', highlighterAlpha: 0.6, secondary: '#2B5D80' },
      hand: { default: 'x-bluemarker-dark', fallback: 'hand2' },
      caption: { preset: 'sweep', font: 'Baloo 2', weight: 800, fill: '#FFFFFF', outline: '#1A1A1A', outlineWidth: 0.1, highlight: '#C9302C', highlightText: '#FFFFFF', box: '#1A1A1A', boxAlpha: 0 },
      paper: { grain: 0.1, vignette: 0, light: 1, blend: 'multiply' },
      sfx: { hint: 'marker', gain: 0.6 },
    },
    {
      id: 'pro-whiteboard', name: 'Pro Whiteboard',
      description: 'Clean bright melamine board, crisp black marker. The classic explainer look.',
      background: { texture: 'assets/boards/pro-whiteboard.jpg', color: '#F5F5F2', fallbackType: 'white' },
      ink: '#1A1A1A', lineWidthScale: 1.0,
      fonts: { title: F('Permanent Marker', 400), body: F('Patrick Hand', 400), label: F('Caveat', 600) },
      accents: { marker: '#E23B3B', highlighter: '#FFE45C', highlighterAlpha: 0.45, secondary: '#2563EB' },
      hand: { default: 'x-marker-wheatish', fallback: 'hand2' },
      caption: { font: 'Permanent Marker', weight: 400, fill: '#FFFFFF', outline: '#111111', outlineWidth: 0.12, highlight: '#FFE45C', highlightText: '#111111', box: '#111111', boxAlpha: 0 },
      paper: { grain: 0.15, vignette: 0.08, blend: 'multiply' },
      sfx: { hint: 'marker', gain: 0.6 },
    },
    {
      id: 'chalkboard', name: 'Chalkboard',
      description: 'Green-black school slate with chalk dust and eraser swipes, soft chalk lines.',
      background: { texture: 'assets/boards/chalkboard.jpg', color: '#22382D', fallbackType: 'chalk' },
      ink: '#F4F1E6', lineWidthScale: 1.25,
      fonts: { title: F('Kalam', 700), body: F('Kalam', 400), label: F('Shadows Into Light Two', 400) },
      accents: { marker: '#FF8A80', highlighter: '#FFE27A', highlighterAlpha: 0.35, secondary: '#9ED8F0' },
      hand: { default: 'x-chalk-wheatish', fallback: 'hand3' },
      caption: { font: 'Kalam', weight: 700, fill: '#F4F1E6', outline: '#132A1F', outlineWidth: 0.10, highlight: '#FFE27A', highlightText: '#1F3B2D', box: '#132A1F', boxAlpha: 0.55 },
      paper: { grain: 0.45, vignette: 0.28, blend: 'screen', chalkDust: 0.35 },
      sfx: { hint: 'chalk', gain: 0.7 },
    },
    {
      id: 'blackboard', name: 'Blackboard',
      description: 'Neutral charcoal slate, white chalk with yellow and pink chalk accents.',
      background: { texture: 'assets/boards/blackboard.jpg', color: '#1E2023', fallbackType: 'black' },
      ink: '#F2F2EE', lineWidthScale: 1.2,
      fonts: { title: F('Shadows Into Light Two', 400), body: F('Kalam', 400), label: F('Caveat', 600) },
      accents: { marker: '#FF9EC4', highlighter: '#FFE27A', highlighterAlpha: 0.35, secondary: '#A7E3FF' },
      hand: { default: 'x-chalk-wheatish', fallback: 'hand3' },
      caption: { font: 'Kalam', weight: 700, fill: '#F2F2EE', outline: '#0E0F11', outlineWidth: 0.10, highlight: '#FFE27A', highlightText: '#1E2023', box: '#0E0F11', boxAlpha: 0.55 },
      paper: { grain: 0.4, vignette: 0.3, blend: 'screen', chalkDust: 0.3 },
      sfx: { hint: 'chalk', gain: 0.7 },
    },
    {
      id: 'glassboard', name: 'Glassboard',
      description: 'Dark smoked glass with a reflection band; glowing neon ink, tech-talk look.',
      background: { texture: 'assets/boards/glassboard.jpg', color: '#0C1118', fallbackType: 'neon' },
      ink: '#E8F4FF', lineWidthScale: 1.1,
      fonts: { title: F('DM Sans', 700), body: F('DM Sans', 500), label: F('Space Mono', 400) },
      accents: { marker: '#FF2BD6', highlighter: '#00E5FF', highlighterAlpha: 0.30, secondary: '#7CFF6B', glow: 0.55 },
      hand: { default: 'hand4', fallback: 'hand4' },
      caption: { font: 'DM Sans', weight: 700, fill: '#FFFFFF', outline: '#0B1026', outlineWidth: 0.08, highlight: '#00E5FF', highlightText: '#0B1026', box: '#0B1026', boxAlpha: 0.6 },
      paper: { grain: 0.1, vignette: 0.35, blend: 'screen', inkGlow: 0.55 },
      sfx: { hint: 'stylus', gain: 0.4 },
    },
    {
      id: 'notebook', name: 'Notebook',
      description: 'Warm lined paper with a red margin line, blue ballpoint ink.',
      background: { texture: 'assets/boards/notebook.jpg', color: '#FBF8EF', fallbackType: 'ruled', marginX: 228, ruleStep: 54, ruleStart: 162 },
      ink: '#1F3A8A', lineWidthScale: 0.85,
      fonts: { title: F('Caveat', 700), body: F('Caveat', 600), label: F('Patrick Hand', 400) },
      accents: { marker: '#D93636', highlighter: '#FFF36B', highlighterAlpha: 0.5, secondary: '#16A34A' },
      hand: { default: 'x-pen-wheatish', fallback: 'hand1' },
      caption: { font: 'Patrick Hand', weight: 400, fill: '#1F3A8A', outline: '#FBF8EF', outlineWidth: 0.10, highlight: '#FFF36B', highlightText: '#1F3A8A', box: '#FBF8EF', boxAlpha: 0.85 },
      paper: { grain: 0.25, vignette: 0.08, blend: 'multiply' },
      sfx: { hint: 'pen', gain: 0.5 },
    },
    {
      id: 'blueprint', name: 'Blueprint',
      description: 'Cyanotype blue with a white engineering grid, white technical ink.',
      background: { texture: 'assets/boards/blueprint.jpg', color: '#1D4C88', fallbackType: 'blueprint', gridMinor: 30, gridMajor: 150 },
      ink: '#F4F9FF', lineWidthScale: 0.9,
      fonts: { title: F('Space Mono', 700), body: F('Space Mono', 400), label: F('Patrick Hand', 400) },
      accents: { marker: '#FFD166', highlighter: '#8FD3FF', highlighterAlpha: 0.30, secondary: '#FF8FA3' },
      hand: { default: 'hand3', fallback: 'hand3' },
      caption: { font: 'Space Mono', weight: 700, fill: '#FFFFFF', outline: '#0E2E57', outlineWidth: 0.10, highlight: '#FFD166', highlightText: '#0E2E57', box: '#0E2E57', boxAlpha: 0.6 },
      paper: { grain: 0.3, vignette: 0.25, blend: 'screen' },
      sfx: { hint: 'pencil', gain: 0.5 },
    },
    {
      id: 'kraft', name: 'Kraft',
      description: 'Brown wrapping paper with fibres; dark brown marker and white paint-pen accents.',
      background: { texture: 'assets/boards/kraft.jpg', color: '#B98A5C', fallbackType: 'kraft' },
      ink: '#3B2A17', lineWidthScale: 1.1,
      fonts: { title: F('Permanent Marker', 400), body: F('Kalam', 400), label: F('Caveat', 600) },
      accents: { marker: '#B3261E', highlighter: '#FFF4D6', highlighterAlpha: 0.45, secondary: '#FFFFFF' },
      hand: { default: 'x-marker-wheatish', fallback: 'hand2' },
      caption: { font: 'Permanent Marker', weight: 400, fill: '#FFF4D6', outline: '#3B2A17', outlineWidth: 0.12, highlight: '#FFF4D6', highlightText: '#3B2A17', box: '#3B2A17', boxAlpha: 0 },
      paper: { grain: 0.5, vignette: 0.18, blend: 'multiply' },
      sfx: { hint: 'marker', gain: 0.6 },
    },
    {
      id: 'edu-made-fun', name: 'Edu Made Fun',
      description: 'Brand look: cream paper, hot pink #F0509A + yellow #FFD94A, bold doodle ink.',
      background: { texture: 'assets/boards/edu-made-fun.jpg', color: '#FFF8EC', fallbackType: 'color' },
      ink: '#141414', lineWidthScale: 1.35,
      fonts: { title: F('Permanent Marker', 400), body: F('Patrick Hand', 400), label: F('Caveat', 700) },
      accents: { marker: '#F0509A', highlighter: '#FFD94A', highlighterAlpha: 0.6, secondary: '#F0509A' },
      hand: { default: 'x-redmarker-wheatish-sleeve', fallback: 'hand2' },
      caption: { font: 'Permanent Marker', weight: 400, fill: '#FFFFFF', outline: '#141414', outlineWidth: 0.14, highlight: '#FFD94A', highlightText: '#141414', box: '#F0509A', boxAlpha: 0 },
      paper: { grain: 0.12, vignette: 0.05, blend: 'multiply' },
      sfx: { hint: 'marker', gain: 0.65 },
      brand: { primary: '#F0509A', secondary: '#FFD94A', credit: 'Dr. Swapnil Agrawal', handle: '@edumadefun' },
    },
  ];

  /* ── helpers ── */
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const deepFreeze = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === 'object') deepFreeze(v); }); return Object.freeze(o); };
  const byId = {};
  PRESETS.forEach((p) => { byId[p.id] = deepFreeze(p); });
  const fontCss = (f, px) => `${f.weight} ${Math.round(px)}px "${f.family}"`;

  function registerExtraHands() {
    const A = SD.assets;
    if (!A || !A.HANDS) return [];
    Object.keys(extraHands).forEach((id) => { if (!A.HANDS[id]) A.HANDS[id] = { ...extraHands[id] }; });
    return Object.keys(A.HANDS).filter((k) => !A.HANDS[k].none);
  }

  function resolveHand(id) {
    const p = byId[id];
    if (!p) return 'hand1';
    const want = p.hand.default;
    const A = SD.assets;
    if (!want.startsWith('x-')) return want;
    if (A && A.HANDS && A.HANDS[want]) return want;
    return p.hand.fallback;
  }

  /**
   * apply(project, id) -> settings object. Never mutates project or engine state.
   *   project: a SwapDraws project (only project.canvas.{width,height} is read; may be null → 1920x1080)
   *   returns {
   *     presetId, name,
   *     background: { texture, color, fallbackType, scaleX, scaleY },   // scale = canvas / 1920x1080 texture
   *     scene: { background: { type, color }, defaultHand },           // drop-in for a scene, using core bg types
   *     ink, lineWidthScale, strokeWidth,                              // strokeWidth = suggested px for a 1x stroke
   *     fonts: { title, body, label } each + css (e.g. '400 72px "Permanent Marker"') at canvas scale,
   *     accents, hand, caption (+ fontCss, sizePx), paper, sfx, brand?
   *   }
   */
  function apply(project, id) {
    const p = byId[id];
    if (!p) throw new Error('SD.presets.apply: unknown preset "' + id + '" (known: ' + PRESETS.map((x) => x.id).join(', ') + ')');
    const cw = (project && project.canvas && project.canvas.width) || 1920;
    const ch = (project && project.canvas && project.canvas.height) || 1080;
    const k = Math.min(cw, ch) / 1080; // type & line scale follows the short side (16:9, 9:16, 1:1 alike)
    const out = clone(p);
    out.presetId = p.id;
    delete out.id;
    out.background.scaleX = cw / 1920;
    out.background.scaleY = ch / 1080;
    out.background.cover = Math.max(cw / 1920, ch / 1080); // draw texture with object-fit: cover
    const bgType = p.background.fallbackType;
    out.scene = {
      background: { type: bgType, color: p.background.color, light: p.background.light || 0 },
      defaultHand: resolveHand(id),
    };
    out.hand = { ...out.hand, resolved: resolveHand(id) };
    out.strokeWidth = Math.max(1, Math.round(6 * p.lineWidthScale * k * 10) / 10); // suggested px for a 1x stroke
    out.fonts.title.css = fontCss(p.fonts.title, 96 * k);
    out.fonts.body.css = fontCss(p.fonts.body, 56 * k);
    out.fonts.label.css = fontCss(p.fonts.label, 40 * k);
    out.caption.sizePx = Math.round(64 * k);
    out.caption.fontCss = fontCss({ family: p.caption.font, weight: p.caption.weight }, out.caption.sizePx);
    out.caption.outlinePx = Math.round(out.caption.sizePx * p.caption.outlineWidth * 10) / 10;
    return out;
  }

  const api = {
    ids: PRESETS.map((p) => p.id),
    list: () => PRESETS.map((p) => byId[p.id]),
    get: (id) => (byId[id] ? clone(byId[id]) : null),
    apply,
    extraHands: deepFreeze(clone(extraHands)),
    registerExtraHands,
    resolveHand,
  };
  // expose presets by id too: SD.presets['chalkboard']
  SD.presets = Object.assign(Object.create(null), byId, api);
})();
