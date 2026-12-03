# Editorial paper (T-88) — build progress

Status: IN PROGRESS

## Phases
- [x] 1 Read and plan
- [x] 2 Vendor libs and fonts
- [x] 3 Page shell and content
- [x] 4 Scene beat 1 (hero + record) — written, not yet verified
- [x] 5 Beat 2 (review and verdict) — written, not yet verified
- [x] 6 Beat 3 (export) — written, not yet verified
- [ ] 7 Fallback and accessibility
- [ ] 8 Verify and fix
- [ ] 9 Merge

Next: Phase 7/8, serve docs/ and screenshot every beat with Playwright (scratch script outside repo), fix framing, a11y and fallback.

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

## Known gaps
