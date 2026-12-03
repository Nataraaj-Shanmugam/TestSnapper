# Editorial paper (T-88) — build progress

Status: IN PROGRESS

## Phases
- [x] 1 Read and plan
- [x] 2 Vendor libs and fonts
- [x] 3 Page shell and content
- [x] 4 Scene beat 1 (hero + record)
- [x] 5 Beat 2 (review and verdict)
- [x] 6 Beat 3 (export)
- [x] 7 Fallback and accessibility
- [x] 8 Verify and fix
- [ ] 9 Merge

Next: Phase 9, squash-merge claude/3d-editorial into V1.1.10 (drop PROGRESS.md), add T-88 line to TODO.md, push.

## Decisions
- No CLAUDE.md in repo (checked); followed the task spec, onboard.md and .impeccable config.
- Files: index.html, style.css, app.js (theme, beat nav, scroll, loader gate), scene.js (three.js paper scene), vendor/.
- Fonts (self-hosted from @fontsource 5.3.0): Instrument Serif 400 + italic (display), Hanken Grotesk 400/600 (text), IBM Plex Mono 400 (receipt strips).
- Accent: vermilion (#E0401C light / #FF5A36 dark); Fail uses the accent. Green only for the "Recording" dot.
- three.js 0.170.0 three.module.min.js only, no addons (custom ShaderMaterial for paper bend/grain/shade).
- Screenshots are cropped via UV to the top 800x470 of each 1200x750 frame so the printed page isn't mostly empty.
- Text in 3D is drawn into canvas textures at 2x DPR; captions are HTML.
- Fallback = HTML/CSS composition of the real frames, same captions; scene only on >860px + WebGL2 + no reduced motion.

- Layout: two-column scrollytelling; captions scroll in the left 5/12, the canvas is sticky in the right 7/12. Same caption markup in fallback, with HTML/CSS stills beside it.
- Record order: receipt strips push older ones down (newest nearest the page); Review reorders them 1-4 top to bottom. "Field 3" is renamed to "Password".
- Illustrative Fail is on step 4 (Click "Sign in"): expected dashboard, actual "Session expired" banner. Caption says the samples are the passing run.
- Sheets stay off-white paper in dark theme (paper on an ink desk).

- Verified (Playwright + SwiftShader): 1440x900 and 1024x768 light/dark (3D), 375x812 (fallback, touch), reduced motion (fallback). No console errors (only SwiftShader "GPU stall due to ReadPixels" driver warnings from screenshot readback). No third-party requests. Render loop idles (0 rAF over 2 s when settled). npm test: 589 passed.
- Page weight: ~820 KB own files (three.module.min.js 691 KB raw / ~175 KB gzip, fonts 85 KB, page code ~50 KB) plus ~52 KB of shared ../../img frames.

## Known gaps
- Verified only in headless Chromium with SwiftShader, not on real GPUs, Safari or Firefox.
- Export sheets in the fan overlap; only the featured (scroll-cycled, hovered or focused) sheet is fully readable.
- Sheet hover/click picking uses the flat plane, not the bent surface (bend is at most 1 unit there).
