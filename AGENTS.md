# AGENTS.md: read this first (for any AI agent or LLM)

SwapDraws is a static, in-browser whiteboard-animation app by **Dr. Swapnil Agrawal** (live: https://swap-draws.vercel.app). Videos are described as a **SwapDraws JSON storyboard** and imported into the app.

- **To write a storyboard:** read and follow [`AI-STORYBOARD-PROMPT.md`](AI-STORYBOARD-PROMPT.md). It is the full director system prompt and schema, with its hard rules.
- **To render, add branding, and the full video pipeline** (image-model illustrations, edge-tts voiceover, frame-perfect render, branded intro, captions and end card): see **https://github.com/swapagrawal14/swap-studio** and its `AGENTS.md`.
- **Brand musts:** hot pink `#F0509A` + yellow `#FFD94A`, bold-outline cartoon illustrations from an image model (never hand-coded SVG illustrations), credit "Dr. Swapnil Agrawal" for Edu Made Fun (`@edumadefun`) videos.
- **Pro engine (v2, schema 3):** images use style `"pro"` (outline traced by one hand, then colour-in; `js/prodraw.js`), board looks come from `preset` (`js/presets.js`), marks are `annotate` layers (`js/annotate.js`), karaoke `captions` (`js/captions.js`), auto camera + hand director live in `js/engine.js`, frame-exact export in `js/export.js` (WebCodecs + `js/vendor/*-muxer.js`). Docs: `docs/PRESETS.md`, `docs/CAPTIONS_ANNOTATE.md`.
- **Engine v3:** text motions + stroke-by-stroke handwriting live in `js/textfx.js` (fonts in `assets/fonts`, 19 families incl. Devanagari), the Voice studio in `js/voice.js` (Cartesia key in localStorage only, never in a project or script). v3 storyboard fields (title macro, insets, `at`/`until` word anchors, `voice` + `say`, studio presets, caption presets, transitions) are listed in README → *v3 storyboard fields*. Examples: `examples/how-fluoride-protects-teeth*.v3.swapdraws.json`.
- **Never** add a "made with SwapDraws/AI/<tool>" credit or a watermark to videos.
- **Testing:** serve the folder (`python3 -m http.server`), drive it headless with Playwright (Chromium): import an old v1 JSON and a v3 JSON via `#impJsonInput`, render frames with `SD.engine.renderProjectFrame`, export through the Export dialog, and require zero console errors.
- **Changing app code:** it's plain HTML/CSS/JS with no build step (`index.html`, `js/`, `css/`). Keep the JSON import/export format backward compatible, and test in a browser with no console errors.
