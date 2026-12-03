# Exploded layers (T-91)

Status: IN PROGRESS

## Phases
- [x] 1 Read and plan
- [x] 2 Vendor libs and fonts
- [ ] 3 Page shell and content
- [ ] 4 Scene beat 1
- [ ] 5 Beat 2
- [ ] 6 Beat 3
- [ ] 7 Fallback and accessibility
- [ ] 8 Verify and fix
- [ ] 9 Merge

Next: Phase 3, write index.html + style.css (page shell, captions, below-scene sections, static fallback).

## Decisions
- Files: index.html, style.css, app.js (theme, nav, gate), scene.js (three, lazy import). No addons needed; three.module.min.js only.
- Fonts: Inter 400/500/600, Inter Tight 800, JetBrains Mono 400 (woff2 from @fontsource 5.3.0).
- Hero popup is drawn on canvas (not walk-06-popup-live.png) because that frame has a red Stop button; red is reserved for Fail.
- Step pane and export panes are canvas textures drawn at 2x DPR from the sample wording, styled after walk-07b-steps.
- "Field 3" rename: the password step arrives unnamed ("Field 3", README: "If none is found ... you can name the step later") and is renamed "Password" in Review, so the result matches the sample text. Illustrative.
- Reorder demo: illustrative drag of the Manual screenshot step card (lift, move, drop) in the review pane.
- Fail: illustrative, on step 5 (expected vs actual). Samples labelled as the passing run (5 passed).

## Known gaps
