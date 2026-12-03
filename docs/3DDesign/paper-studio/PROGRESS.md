# Paper studio (T-87) — build progress

Status: IN PROGRESS

## Phases
- [x] 1 Read and plan
- [x] 2 Vendor libs and fonts
- [x] 3 Page shell and content
- [ ] 4 Scene beat 1 (hero intro + record)
- [ ] 5 Beat 2 (masking + review)
- [ ] 6 Beat 3 (verdict + export)
- [ ] 7 Fallback and accessibility
- [ ] 8 Verify and fix
- [ ] 9 Merge

Next: Phase 4-6 tuning. scene.js draft has all beats; serve docs/ and screenshot each beat with Playwright, then fix framing.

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
- (none yet)
