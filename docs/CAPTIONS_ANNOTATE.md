# Annotations + karaoke captions (`js/annotate.js`, `js/captions.js`)

Two self-contained modules for SwapDraws v2. They only need `js/util.js` (and fall back gracefully without it), use no SVG, and are pure functions of their inputs and time, so scrubbing and export stay exact.

Load order in `index.html` (after `util.js`, before `engine.js` is fine):

```html
<script src="js/annotate.js"></script>
<script src="js/captions.js"></script>
```

Live demo: `docs/demo-annotate.html` (`?t=4.2&preset=bold` freezes a frame). Headless check: `python3 tests/annotate_test.py` writes `docs/screenshots/annotate-{1,2,3}.png` and fails if there are console errors.

---

## 1. `SD.annotate`: hand-drawn marker annotations

Every generator returns an **array of engine-format strokes** with a `.totalLen` property:

```js
{ pts: Float32Array[x,y,...], cum: Float32Array, len, start, color, width, alpha,
  wts: Float32Array,   // optional: per-point width multiplier 0..1 (pressure taper)
  highlight?: true,    // highlighter strokes
  kind: 'ring' }       // generator name
```

`start` is already cumulative within the returned array, which is the same contract as `plan.strokes` in `engine.js`. So `plan.strokes = strokes; plan.totalLen = strokes.totalLen` works as-is with `paintStrokes`, `drawStrokesTo` and `headAt`, and the hand overlay follows the pen. `paintStrokes` ignores `wts` and draws constant width, which still looks fine. Use `SD.annotate.paint` to get the taper.

Points are 3 px apart and come out in a natural pen order: the arrow shaft first, then the head as one barb→tip→barb stroke; a ring starts at the top-left and overshoots; the tick dips, then flicks; the cross goes TL→BR, then TR→BL.

### Generators (all params optional; coords in the target space, e.g. layer-local or scene)

| kind (aliases) | params |
|---|---|
| `arrow` | `from:[x,y]`, `to:[x,y]`, `curve` (-1..1, default 0.18, 0 = straight; sign picks the side), `head` (px) |
| `ring` (`circle`, `ellipse`) | `box:{x,y,w,h}` (or `[x,y,w,h]`), `pad`, `overshoot` (radians, ~0.5), `tilt` |
| `underline` | `{x1,x2,y}` or `box` (+`gap`); `style:'straight'\|'squiggle'\|'double'`; `wavelength`, `amplitude`, `spacing` |
| `highlight` (`highlighter`) | `box`, `lines` (n rows), `alpha` (default 0.38); default colour `#FFE14D`, width = row height × 0.86 |
| `tick` (`check`) | `x,y` (centre), `size` |
| `cross` | `x,y,size` or `box` |
| `bracket` | `box`, `side:'left'\|'right'\|'top'\|'bottom'`, `style:'curly'\|'square'`, `gap`, `depth` |
| `box` (`rect`) | `box`, `pad` |

Common to all: `color` (default marker red `#D7263D`), `width` (default 6), `alpha`, `seed` (number or string; the same seed gives identical strokes), `wobble` (multiplier; 0 = clean).

### Helpers

- `SD.annotate.build(spec)` takes `{kind, ...params}` and returns strokes.
- `SD.annotate.buildAll([spec, ...])` merges several specs into one plan in order (one combined pen path).
- `SD.annotate.bounds(strokes)` returns `{x,y,w,h}` including half the stroke width, which is useful for sizing a layer.
- `SD.annotate.translate(strokes, dx, dy)` returns a shifted copy (scene to layer-local).
- `SD.annotate.toDrawing(strokes)` returns JSON-safe `[{pts:[...], color, width, alpha}]` in the existing `layer.drawing.strokes` shape.
- `SD.annotate.paint(ctx, strokes, dist?)` draws up to `dist` px of total length (all if omitted). It honours the taper and composites translucent (highlighter) strokes in one pass with `multiply`, so there are no darker blobs where segments overlap. It returns the pen head `{x,y,angle}`, or `null` once the drawing is complete.

### Suggested wiring: layer type `"annotate"`

Storyboard JSON (scene coords, like other layers):

```json
{ "type": "annotate", "kind": "ring", "box": [120, 230, 260, 110],
  "color": "#D7263D", "width": 7, "seed": 11, "start": 1.4, "duration": 1.1 }
```

```json
{ "type": "annotate", "kind": "arrow", "from": [410, 300], "to": [500, 300], "curve": 0.35 }
```

Engine side (minimal):

1. **Import (`jsonio.js`):** `const s = SD.annotate.build(o); const b = SD.annotate.bounds(s);` then create the layer at `b.x,b.y,b.w,b.h` and store the **spec** in `layer.annotate = {kind, ...params}`, with coordinates made layer-local (subtract `b.x/b.y`) or kept with an `origin:[b.x,b.y]`. Storing the spec rather than the points keeps the JSON small and editable. Export writes the spec back.
2. **Plan (`buildPlan`):** `if (layer.type === 'annotate') { const s = SD.annotate.translate(SD.annotate.build(layer.annotate), -ox, -oy); plan.strokes = s; plan.totalLen = s.totalLen; }`. Add `JSON.stringify(layer.annotate)` to `contentKey`/`planKey`.
3. **Content (`buildContent`):** paint the finished still with `SD.annotate.paint(ctx, strokes)` so `p >= 1` frames and fill reveal look the same as the animated strokes.
4. **Animate:** default `anim.style = 'draw'`, `fillReveal = false`, `easing = 'easeOut'`. To get the taper and the clean highlighter while animating, the `draw` style can call `SD.annotate.paint(ctx, plan.strokes, dist)` for annotate layers instead of `drawStrokesTo` (it repaints from 0 each frame; the cost is trivial).
5. **Fallback with no new layer type:** convert to an ordinary drawing layer with `layer.drawing = { strokes: SD.annotate.toDrawing(strokes) }`. You lose only the taper.

Default timing: about 0.6 s for a tick, cross or underline, 0.9–1.2 s for a ring, box or arrow. Something like `0.35 + totalLen / 900` s works well.

---

## 2. `SD.captions`: karaoke captions

### Input

- Words JSON: `[{ "word": "Enamel", "start": 1.20, "end": 1.62 }, ...]` in seconds. Aliases `text`/`w`, `s`/`from`, `e`/`to` are accepted; `{words:[...]}` and Whisper-style `[{words:[...]}]` segments work too.
- SRT/VTT text: each cue's time span is split across its words by character count (`SD.captions.parseSRT(text)`).
- A JSON string is parsed automatically.

### API

```js
SD.captions.load(wordsOrSrt, opts?)        // sets the default instance, returns it
SD.captions.draw(ctx, t, W, H, style?)     // draws the default instance at time t (seconds)
const cap = SD.captions.create(words, opts) // independent instance: cap.draw(...) / cap.chunks(W,H) / cap.duration() / cap.activeChunk(t,W,H)
SD.captions.presets                         // classic | bold | pill | marker | minimal | v3: pro | sweep | lower
SD.captions.resolveStyle(style, W, H)
```

`draw` returns `{chunk, alpha}`, or `null` when nothing is on screen. Call it **last** in the frame, after the camera transform has been reset to identity, so captions sit in screen space.

### Chunking `opts` (defaults)

`maxChars` (32 for landscape, 18 for portrait, picked automatically from W/H), `maxLines: 2`, `maxGap: 0.7` (a pause longer than this starts a new chunk), `maxDur: 4.5` (s per chunk), `hold: 0.35` (s the chunk stays after its last word), `fadeIn: 0.12`, `fadeOut: 0.18`, `lead: 0.05`.

Words are split into phrases at sentence ends and long pauses. Each phrase is cut into balanced chunks of 1–2 lines, preferring to break after commas so there are no single orphaned words. Text that is too wide for the safe area shrinks to fit.

### Style object (pass a preset name, or `{preset:'bold', ...overrides}`)

| field | meaning |
|---|---|
| `font`, `weight`, `italic` | any family from `assets/fonts/fonts.css` |
| `size` | px at a **1080 px short side**, scaled by `min(W,H)/1080`, so the same value works for 1920×1080 and 1080×1920 |
| `fill` | colour of words not yet spoken |
| `highlight` | colour of the spoken/active word |
| `highlightMode` | `'sweep'`: spoken words stay lit and the active word fills left to right over its duration. `'word'`: only the active word is lit |
| `highlightBg`, `highlightBgText` | rounded box behind the active word, plus the text colour on it |
| `outline`, `outlineW` | text stroke colour and width (scaled like `size`) |
| `shadow` | drop-shadow colour (ignored when `bg` is set) |
| `bg` | rounded pill behind the whole chunk (`null` = none) |
| `position` | `'bottom'` \| `'top'` \| `'center'` |
| `safeMargin` | distance from the edge: a fraction of H (≤1) or px (>1). Use about 0.16–0.22 for 9:16 so captions clear the Shorts/Reels UI |
| `sidePad` | horizontal safe pad: a fraction of W or px (default 0.1 landscape, 0.07 portrait) |
| `uppercase`, `lineH`, `pop` | all caps, line height, and an active-word scale bump (e.g. 0.12) |

### Suggested project JSON: `project.captions`

```json
"captions": {
  "enabled": true,
  "words": [{ "word": "Every", "start": 0.30, "end": 0.57 }],
  "srt": null,
  "style": { "preset": "bold", "highlight": "#FFD94A", "safeMargin": 0.1 },
  "opts": { "maxLines": 2 }
}
```

`words` and `srt` are alternatives; take `words` first and fall back to `srt`. Times are **project-global** seconds, the same clock as `renderProjectFrame(project, t, ...)`.

Engine side: when the project loads (or `captions` changes), call `SD.captions.load(c.words || c.srt, c.opts)`. At the end of `renderProjectFrame`, after scene transitions, add `if (c && c.enabled) { ctx.setTransform(1,0,0,1,0,0); SD.captions.draw(ctx, t, cw, ch, c.style); }`. Export uses the same function, so the preview matches the exported video exactly. Brand-friendly defaults for Edu Made Fun: `{preset:'bold', highlight:'#FFD94A'}` or `{preset:'pill', highlightBg:'#FFD94A', highlight:'#F0509A'}`.

## 3. v3 additions

- **Caption presets `pro`, `sweep`, `lower`** (single line, sentence case): `pro` = Fredoka on the board with the spoken
  word boxed in red (Studio Whiteboard default); `sweep` = Baloo 2, white with a dark outline, red sweep on the spoken
  word (Studio Blue default); `lower` = Inter on a dark lower-third bar. Pick one with `"captions": { "style": "sweep" }`.
- **Word anchors** use the same caption words: a layer's `"at": "plaque"` (or `{ "word", "n", "offset", "end" }`) starts
  it when that word is spoken; a scene's `"until": "plaque"` (+ `"pad"`) holds the scene until the word ends. Words are
  matched from the scene's own start onward, case- and punctuation-insensitive, by prefix. A word that is not found
  leaves the layer on its `delay` and adds an import warning.
- **Annotate `at`**: on `tick` / `check` / `cross`, `"at": "right" | "center" | "left"` is still placement, not a word anchor.
- **Annotate `style`** (`straight` / `squiggle` / `double` on underlines) is the mark's own look; it is not a reveal style.

