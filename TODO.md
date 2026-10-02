# TestSnapper — TODO

The single list of open work. Every item was re-checked against the code on branch `V1.1.8`
(2026-09-26); anything already fixed was left out. It replaces the earlier review reports
(`ALL_ISSUES.md`, `AUDIT_REPORT.md`, `audit-production-readiness.md`, `security-audit.md`,
`FINDINGS.md`, `FINDINGS-v1.1.7.md`), which are still in git history. The id in brackets is the
item's id in those reports.

When you pick something up, put its `T-` id in the commit message. When it's done, delete it here.

**Priority** — **P1** fix before the next store release · **P2** should fix · **P3** hygiene / polish

---

## P1 — Fix before the next release

### T-11 · Release paperwork is out of date
- `RELEASE_GUIDE.md` still describes 1.1.3 and html2pdf; `release/RELEASE_GUIDE.md` is an identical
  copy — keep one.
- `docs/index.html` (project site) claims IndexedDB storage, a TXT export and 95% JPEG screenshots,
  and says to load the repository root instead of `dist/`.
- No `LICENSE` file, although the README and the site say MIT and `package.json` has no `license`
  field. Needs an owner decision.

### T-12 · Chrome Web Store assets for 1.1.8
Put in `release/store-assets/` (the README and developer guide already point there):
- store icon: 128×128 PNG with ~16px transparent padding (`icon128.png` fills the whole square);
- up to five 1280×800 screenshots with realistic demo data (recording with the floating panel,
  popup, review page, export options, dark theme);
- small promo tile 440×280 (and optionally a 1400×560 marquee);
- listing text: summary (≤132 characters), description, a justification for each permission —
  `webRequest` especially — matching `PRIVACY_POLICY.md`.

---

## P2 — Should fix

_Nothing open._

---

## P3 — Hygiene and polish

- **T-47 · Unit coverage of the three biggest files is 0%** — `npm run test:coverage` now runs
  (37% overall), but `background.js`, `content.js` and `popup.js` are covered only by the e2e suite.
  `background.js` in particular would benefit from extracting its message handlers into testable
  modules (the pattern `recorder-utils.js` already follows).

---

## Enhancements

Ranked by value for the target user (a tester whose deliverable is a Word/PDF document with
screenshots).

- **E-1 · Pass/fail per step** — a verdict and an optional "actual result" note on each step, shown
  in every export. Turns a walkthrough into test evidence.
- **E-2 · Report header** — Test ID, build/version, environment and ticket reference alongside
  Author / Start / End, carried into every format.
- **E-3 · Copy repro steps** — one click on the review page puts a numbered plain-text/Markdown list
  on the clipboard for pasting into a ticket.
- **E-4 · Screenshot redaction and annotation** `[CONS-53, SEC-4]` — blur or box sensitive fields
  before capture (the `beforeScreenshot` hook already hides TestSnapper's own UI), plus manual
  blur/arrows on the review page. Closes the biggest privacy gap.
- **E-5 · More capture** `[Q-1]` — Tab and Escape keys, right-click, drag and drop, scrolling to an
  element, hover menus.
- **E-6 · Name fields at review time** — record unnamed fields as "Unnamed field" and batch-name
  them on the review page instead of interrupting the recording.
- **E-7 · Detect more personal data** — names, postal addresses, and bare 9–10 digit numbers without
  a helpful label are recorded as typed today.
