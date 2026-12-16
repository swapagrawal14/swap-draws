# Board style presets

`js/presets.js` adds `window.SD.presets`: ten ready-made board looks (v3 added the two lit studio boards). Each preset is a coherent set of
background texture, ink, fonts, accent colours, drawing hand, caption style, paper grain and a sound hint.

![All presets](screenshots/presets.png)

| id | look | background | ink | hand (fallback) | sfx |
|---|---|---|---|---|---|
| `studio-whiteboard` (v3) | soft grey board under studio light, black marker, red marks, pink highlighter titles, `pro` captions | procedural studio board `#E7E7E5` (lit) | `#1A1A1A` | `x-marker-wheatish` (`hand2`) | marker |
| `studio-blue` (v3) | cool blue-grey studio board, slate-blue headings, red marks, `sweep` captions | procedural studio board `#DCE2E6` (lit) | `#1B2630` | `x-bluemarker-dark` (`hand2`) | marker |
| `pro-whiteboard` | bright melamine whiteboard, black marker | `assets/boards/pro-whiteboard.jpg` `#F5F5F2` | `#1A1A1A` | `x-marker-wheatish` (`hand2`) | marker |
| `chalkboard` | green-black slate, chalk dust | `assets/boards/chalkboard.jpg` `#22382D` | `#F4F1E6` | `x-chalk-wheatish` (`hand3`) | chalk |
| `blackboard` | charcoal slate, white chalk | `assets/boards/blackboard.jpg` `#1E2023` | `#F2F2EE` | `x-chalk-wheatish` (`hand3`) | chalk |
| `glassboard` | dark smoked glass, neon ink | `assets/boards/glassboard.jpg` `#0C1118` | `#E8F4FF` | `hand4` | stylus |
| `notebook` | lined paper, red margin, blue ballpoint | `assets/boards/notebook.jpg` `#FBF8EF` | `#1F3A8A` | `x-pen-wheatish` (`hand1`) | pen |
| `blueprint` | blue grid, white ink | `assets/boards/blueprint.jpg` `#1D4C88` | `#F4F9FF` | `hand3` | pencil |
| `kraft` | brown kraft paper | `assets/boards/kraft.jpg` `#B98A5C` | `#3B2A17` | `x-marker-wheatish` (`hand2`) | marker |
| `edu-made-fun` | brand: hot pink `#F0509A` + yellow `#FFD94A`, bold doodle | `assets/boards/edu-made-fun.jpg` `#FFF8EC` | `#141414` | `x-redmarker-wheatish-sleeve` (`hand2`) | marker |

## Loading

```html
<script src="js/presets.js"></script>   <!-- after assets.js / engine.js; works on its own too -->
```

The module is data only. It does not change engine state when loaded.

## API

| call | returns |
|---|---|
| `SD.presets.ids` | `['studio-whiteboard', 'studio-blue', 'pro-whiteboard', 'chalkboard', …]` in display order |
| `SD.presets.list()` | the preset objects (frozen) |
| `SD.presets.get(id)` | a deep copy of one preset, or `null` |
| `SD.presets[id]` | the frozen preset itself |
| `SD.presets.apply(project, id)` | a new **settings object** for that preset, sized to `project.canvas` (see below). Pure: never mutates `project`. Throws on an unknown id. |
| `SD.presets.extraHands` | configs for the extra raster hands in `assets/hands/extra-*.png`, in the same shape as `SD.assets.HANDS` (`file, w, h, tipX, tipY, penAngle`) |
| `SD.presets.registerExtraHands()` | opt-in: adds the extra hands to `SD.assets.HANDS` (additive, idempotent). Returns the hand ids now available. |
| `SD.presets.resolveHand(id)` | the preset's hand id if it is registered, otherwise its core fallback (`hand1`…`hand4`) |

### Preset object

```js
{
  id, name, description,
  background: { texture, color, fallbackType },   // fallbackType = closest core scene bg type (white|chalk|black|neon|ruled|blueprint|kraft|color)
  ink, lineWidthScale,                             // stroke colour; multiplier on stroke width
  fonts: { title, body, label },                   // { family, weight }, all from assets/fonts (no new fonts)
  accents: { marker, highlighter, highlighterAlpha, secondary, glow? },
  hand: { default, fallback },
  caption: { font, weight, fill, outline, outlineWidth /* x font size */, highlight, highlightText, box, boxAlpha },
  paper: { grain, vignette, blend, chalkDust?, inkGlow? },   // 0..1 amounts for an optional overlay pass
  sfx: { hint /* marker|chalk|pen|pencil|stylus */, gain },
  brand?                                           // edu-made-fun only: colours, credit, handle
}
```

### `apply(project, id)` result

Everything in the preset, minus `id`, plus:

- `presetId`
- `background.scaleX / scaleY / cover`: canvas size over the 1920x1080 texture; draw the texture with `cover`
  scale (object-fit: cover) for 9:16 and 1:1 canvases.
- `scene`: `{ background: { type, color }, defaultHand }`, a drop-in for a scene that only uses the core
  background types. This is how the engine can use a preset before it learns to draw textures.
- `hand.resolved`: same as `resolveHand(id)`.
- `strokeWidth`: suggested px for a 1x stroke at this canvas size.
- `fonts.title.css / body.css / label.css`: canvas font strings (96 / 56 / 40 px at 1080p).
- `caption.sizePx`, `caption.fontCss`, `caption.outlinePx`.

Sizes scale with the canvas's short side, so 16:9, 9:16 and 1:1 all get the same visual weight.

### Example

```js
SD.presets.registerExtraHands();                         // optional, once
const s = SD.presets.apply(SD.state.project, 'chalkboard');
scene.background = { ...scene.background, ...s.scene.background };
scene.defaultHand = s.scene.defaultHand;
// engine with texture support: draw s.background.texture at s.background.cover, then layers in s.ink
```

## Assets

- `assets/boards/*.jpg`: 1920x1080 procedural textures (numpy + Pillow noise on a wrapping lattice, so they tile
  reasonably). Each is under 400 KB. Regenerate with `python3 tools/make_boards.py`.
- `assets/hands/extra-*.png`: five raster drawing hands from Dr. Swapnil Agrawal's video-director-skill repo
  (MIT). They are scaled, the forearm is faded out past the wrist, and there is transparent padding at the bottom
  so the existing hand renderer draws them at a natural size. See `assets/hands/LICENSE-extra-hands`.
- `docs/screenshots/presets.png`: contact sheet. Regenerate with `python3 tools/make_contact_sheet.py`
  (needs `pillow numpy fonttools brotli` and `node`).

## Studio boards (v3)

`studio-whiteboard` and `studio-blue` have no texture file: the board is drawn procedurally with studio lighting
(`background.light`, 0–1.5; a scene can override it with `"background": { "light": 0.6 }`). Their `caption.preset`
picks a whole caption look (`pro` = dark sentence-case words with a red box on the spoken word, `sweep` = white
outlined words with a red sweep), and `roleColors` give labels the marker red (`label: 'accent'`) and, on Studio Blue,
headings a slate blue. In a storyboard: `"preset": "studio-whiteboard"` at the top level, or per scene.

