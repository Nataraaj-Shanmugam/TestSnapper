# Editorial paper (T-88) — build progress

Status: IN PROGRESS

## Phases
- [x] 1 Read and plan
- [x] 2 Vendor libs and fonts
- [ ] 3 Page shell and content
- [ ] 4 Scene beat 1 (hero + record)
- [ ] 5 Beat 2 (review and verdict)
- [ ] 6 Beat 3 (export)
- [ ] 7 Fallback and accessibility
- [ ] 8 Verify and fix
- [ ] 9 Merge

Next: Phase 3, write index.html + style.css (page shell, captions, below-scene content).

## Decisions
- No CLAUDE.md in repo (checked); followed the task spec, onboard.md and .impeccable config.
- Files: index.html, style.css, app.js (theme, beat nav, scroll, loader gate), scene.js (three.js paper scene), vendor/.
- Fonts (self-hosted from @fontsource 5.3.0): Instrument Serif 400 + italic (display), Hanken Grotesk 400/600 (text), IBM Plex Mono 400 (receipt strips).
- Accent: vermilion (#E0401C light / #FF5A36 dark); Fail uses the accent. Green only for the "Recording" dot.
- three.js 0.170.0 three.module.min.js only, no addons (custom ShaderMaterial for paper bend/grain/shade).
- Screenshots are cropped via UV to the top 800x470 of each 1200x750 frame so the printed page isn't mostly empty.
- Text in 3D is drawn into canvas textures at 2x DPR; captions are HTML.
- Fallback = HTML/CSS composition of the real frames, same captions; scene only on >860px + WebGL2 + no reduced motion.

## Known gaps
