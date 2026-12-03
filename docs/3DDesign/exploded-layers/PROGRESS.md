# Exploded layers (T-91)

Status: IN PROGRESS

## Phases
- [x] 1 Read and plan
- [x] 2 Vendor libs and fonts
- [x] 3 Page shell and content
- [x] 4 Scene beat 1
- [x] 5 Beat 2
- [x] 6 Beat 3
- [x] 7 Fallback and accessibility
- [x] 8 Verify and fix
- [ ] 9 Merge

Next: Phase 9, squash-merge into V1.1.10 (drop PROGRESS.md), add T-91 line to TODO.md, push.

## Decisions
- Files: index.html, style.css, app.js (theme, nav, gate), scene.js (three, lazy import). No addons needed; three.module.min.js only.
- Fonts: Inter 400/500/600, Inter Tight 800, JetBrains Mono 400 (woff2 from @fontsource 5.3.0).
- Hero popup is drawn on canvas (not walk-06-popup-live.png) because that frame has a red Stop button; red is reserved for Fail.
- Step pane and export panes are canvas textures drawn at 2x DPR from the sample wording, styled after walk-07b-steps.
- "Field 3" rename: the password step arrives unnamed ("Field 3", README: "If none is found ... you can name the step later") and is renamed "Password" in Review, so the result matches the sample text. Illustrative.
- Reorder demo: the renamed Password card is dragged above Username (illustrative; typing order on a sign-in form is free). Samples keep the recorded order.
- Fail: illustrative, on step 5: expected "the account menu shows", actual "no account menu on the page" (true of the real dashboard frame). Samples labelled as the passing run (5 passed).

## Verification (phase 8)
- Headless Chromium + SwiftShader, 1440x900 and 1024x768 light/dark: 12 scroll points each, screenshots reviewed. 375x812 and reduced-motion get the static layout. No console errors (only SwiftShader "GPU stall due to ReadPixels" driver warnings from screenshots). Zero third-party requests.
- Render loop: 0 rAF while idle after the intro, 0 off screen; runs only while scroll/pointer ease.
- Page weight: ~1.12 MB total incl. shared ../../img frames; own files ~0.88 MB (three 692 KB, fonts 118 KB, html/css/js ~70 KB).
- npm test: 21 files, 589 tests pass.

## Known gaps
- Text inside the page screenshot (labels, browser bar) shows at ~0.55-0.65x in Record (about 7-9 px); drawn callouts on the capture/mask layers are 18-19 px so they land near 11-12 px. Step pane and export panes measure 0.85-1.3x.
- At 1024x768 the hero popup is ~0.67x (its 13 px text ~9 px); 1440x900 is 1.0x.
- Only verified in headless Chromium with SwiftShader, not on real GPUs, Safari or Firefox.
- The review drag puts Password above Username, so the reviewed order differs from the sample files (which are labelled as the passing run).
- Page pane crops the 1200x750 screenshot to the sign-in card (x 270-930, y 0-470) under a drawn browser bar, so the page is not a grey slab.
- Page pane stays on walk-04-password after the click (dashboard frame has a green banner; green is reserved for Recording). Step 6 thumbnail is drawn in greyscale for the same reason.
- Camera auto-fits (binary search on distance) the panes that matter per beat into the right part of the viewport; in Record it tracks each action (field + its card). Step pane grows as steps print.
- Export fan: focused pane in front, neighbours recede on both sides along the same diagonal; far panes fade out; draw order by depth.
- Capture/mask callouts drawn at 18-19px because those layers sit further back (~0.55-0.65x).
