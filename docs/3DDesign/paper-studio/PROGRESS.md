# Paper studio (T-87) — build progress

Status: IN PROGRESS

## Phases
- [x] 1 Read and plan
- [x] 2 Vendor libs and fonts
- [x] 3 Page shell and content
- [x] 4 Scene beat 1 (hero intro + record)
- [x] 5 Beat 2 (masking + review)
- [x] 6 Beat 3 (verdict + export)
- [x] 7 Fallback and accessibility
- [ ] 8 Verify and fix
- [ ] 9 Merge

Next: Phase 8, finish the verify matrix (1024 dark, 375, reduced motion), then Phase 9 merge.

## Decisions
- The repo has no CLAUDE.md (checked at root and recursively); followed the task's rules instead.

- Plan: one DOM. Beats are HTML articles (caption + static fallback figure). When the 3D module
  loads it adds `html.has-3d`: the story becomes a 290vh section with a sticky stage (canvas right,
  captions left). If it fails or is not eligible, the static figures stay.
- Scene files: index.html, style.css, app.js (eligibility, theme, nav), scene.js (three.js).
- Scene has no three addons: sweep backdrop, card meshes and blob contact shadows are built by hand.
- Vendor: three 0.170.0 three.module.min.js (692 KB), Inter 400/600 and JetBrains Mono 400 latin woff2.
- Review beat story: the rename is the password card "Field 3" -> "Password"; the reorder is a
  check step added at the end ("Check the welcome message") dragged up above the manual screenshot.
  That added check is the ONE illustrative Fail (expected vs actual). Captions say so; the samples
  are labelled as the passing run.
- Export sheets are drawn into canvases from the real sample text. Pass marks are drawn in ink/blue,
  not the green the real PDF uses (site rule: green only for Recording).

- Fail step (illustrative): "Check the last sign-in time is shown"; expected "Dashboard shows the last
  sign-in time", actual "Only the welcome message is shown" (consistent with walk-05-dashboard).

## Known gaps
- Body text on the five export sheets is a thumbnail of the real file (below 12px on screen); the
  format names on them are large, and the HTML links in the Export caption carry the meaning.
- In the hero wide shot the single step card on the sheet renders at about 11px; close-ups are 13-18px.
- Verified only in headless Chromium with SwiftShader, not on a real GPU.
