# Exploded layers (T-91)

Status: IN PROGRESS

## Phases
- [x] 1 Read and plan
- [x] 2 Vendor libs and fonts
- [x] 3 Page shell and content
- [x] 4 Scene beat 1
- [x] 5 Beat 2
- [x] 6 Beat 3
- [ ] 7 Fallback and accessibility
- [ ] 8 Verify and fix
- [ ] 9 Merge

Next: Phase 7/8, check fallback (375x812, reduced motion), verify render loop idles, run full viewport/theme matrix with scratchpad Playwright script (shot.js: loads page with swiftshader, scrollToProgress + scene.settle(), screenshots, metrics()), then npm test.

## Decisions
- Files: index.html, style.css, app.js (theme, nav, gate), scene.js (three, lazy import). No addons needed; three.module.min.js only.
- Fonts: Inter 400/500/600, Inter Tight 800, JetBrains Mono 400 (woff2 from @fontsource 5.3.0).
- Hero popup is drawn on canvas (not walk-06-popup-live.png) because that frame has a red Stop button; red is reserved for Fail.
- Step pane and export panes are canvas textures drawn at 2x DPR from the sample wording, styled after walk-07b-steps.
- "Field 3" rename: the password step arrives unnamed ("Field 3", README: "If none is found ... you can name the step later") and is renamed "Password" in Review, so the result matches the sample text. Illustrative.
- Reorder demo: the renamed Password card is dragged above Username (illustrative; typing order on a sign-in form is free). Samples keep the recorded order.
- Fail: illustrative, on step 5: expected "the account menu shows", actual "no account menu on the page" (true of the real dashboard frame). Samples labelled as the passing run (5 passed).

## Known gaps
- Page pane crops the 1200x750 screenshot to the sign-in card (x 270-930, y 0-470) under a drawn browser bar, so the page is not a grey slab.
- Page pane stays on walk-04-password after the click (dashboard frame has a green banner; green is reserved for Recording). Step 6 thumbnail is drawn in greyscale for the same reason.
- Camera auto-fits (binary search on distance) the panes that matter per beat into the right part of the viewport; in Record it tracks each action (field + its card). Step pane grows as steps print.
- Export fan: focused pane in front, neighbours recede on both sides along the same diagonal; far panes fade out; draw order by depth.
- Capture/mask callouts drawn at 18-19px because those layers sit further back (~0.55-0.65x).
