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

### T-01 · Uninstall opens a Google Forms link that probably doesn't exist `[CONS-78]`
`background.js` → `chrome.runtime.setUninstallURL('https://forms.gle/testsnapper-feedback')`.
It isn't a real short link format, so uninstalling likely opens a 404, and the privacy policy says
the extension makes no network requests.
**Fix:** remove the call, or point it at a real page on the project site and mention it in
`PRIVACY_POLICY.md`.

### T-02 · The session's start URL keeps tokens and is exported `[CONS-32]`
`background.js` → `createSession()` stores `env.url: tabInfo.url` raw, and
`export-service.js` → `_formatSessionData()` exports it as `environment` in JSON. Every step URL goes
through `sanitizeUrl`; the start URL doesn't.
**Fix:** `sanitizeUrl(tabInfo.url)` in `createSession`, and sanitise `env.url` in `exportAllData` for
sessions already stored.

### T-03 · The "sensitive field focused" screenshot guard is answered by the wrong frame `[CONS-37]`
`background.js` → `captureScreenshot()` asks `isSensitiveFieldActive` with `chrome.tabs.sendMessage`,
which goes to every frame; the first reply wins. On a page with an embedded payment iframe the top
frame answers "not sensitive" (its `activeElement` is the `<iframe>`), so the card form is captured.
**Fix:** in `content.js`, reply only from the frame where `document.hasFocus()` is true (other frames
`return false` without responding); treat "no reply" as not sensitive.

### T-04 · When storage fills up, steps are dropped while the UI still says Recording `[CONS-02]`
`storage.addStep()` throws `StorageQuotaExceeded`; `background.addStep` returns `{ success: false }`;
`content.js` → `sendStepToBackground()` only handles `No active session` and `Wrong tab`, so it logs
and carries on.
**Fix:** on a quota error, pause the recording, show a toast in the page and a banner in the popup.

### T-05 · A failed screenshot leaves the floating panel hidden for the rest of the recording `[CONS-03]`
`background.js` → `captureScreenshot()` sends `beforeScreenshot` (hides TestSnapper's UI), but
`afterScreenshot` is sent only after `captureVisibleTab` succeeds. If capture throws (rate limit,
tab closed, protected page) the panel — and its Stop button — never comes back.
**Fix:** send `afterScreenshot` in a `finally`.

### T-06 · The field-name prompt opens inside iframes `[CONS-04]`
`content.js` → `processStepWithManualEntry()` → `showManualEntryModalInternal()` runs in whichever
frame the event came from. In a small embed the full-screen overlay covers only the iframe, often off
screen, while the top-frame panel keeps saying Recording.
**Fix:** in sub-frames, skip the prompt and record the step as "Unnamed field" with `needsName: true`
(the review page already handles that), or relay the prompt to frame 0 through the background.

### T-07 · Every page load, in every frame, wakes the service worker `[CONS-55]`
`content.js` (end of file) sends `getState` unconditionally on load — now from sub-frames too — even
when nothing is being recorded. Each message starts the MV3 worker, so it stays resident for normal
browsing.
**Fix:** read `activeRecording` from `chrome.storage.local` first (content scripts can) and only
message the background when a recording exists.

### T-08 · Popup export progress never moves `[CONS-23]`
`popup.js` → `handleExport` passes `(pct) => { if (typeof pct === 'number') … }`, but
`ExportService` always reports `{ percent, status }`. The popup shows no progress for any export.
**Fix:** read `progress.percent` / `progress.status`, as the review page does.

### T-09 · PDF export can't be cancelled and shows no progress `[CONS-48]`
`export-service.js` → `_exportPDF(exportData, sessionId)` takes no progress callback and never calls
`_isCancelled()`. The DOCX builders check both. Pressing Cancel during a PDF export does nothing until
the file is finished.
**Fix:** pass `progressCallback` through and check cancellation per step, like `_exportDOCX`.

### T-10 · `package-lock.json` is gitignored `[CONS-13]`
`.gitignore` excludes it, so builds of the published package aren't reproducible.
**Fix:** remove it from `.gitignore` and commit it.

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

### Storage and performance
- **T-13 · Each step re-compresses the whole session and measures the whole store**
  `[CONS-05, CONS-57]` — `storage.addStep()` calls `_checkQuota()` (a `getBytesInUse` over everything)
  and `_writeSteps()` gzips the full steps array on every step: O(n²) work per session. Cache the
  quota result for a few seconds; keep steps in memory while recording and flush every few seconds
  and on stop/suspend.
- **T-14 · Weekly orphan sweep loads the entire store** `[CONS-06]` — `orphan-cleaner.js` calls
  `chrome.storage.local.get(null)`, pulling every screenshot into the worker. Work from the session
  and asset indexes instead.
- **T-15 · Screenshots are stored exactly as captured** `[CONS-07]` — full-resolution PNG data URLs
  go straight into storage; nothing downsizes them before export. Consider downscaling above ~1920px
  at capture, or storing JPEG when PNG gives no benefit.
- **T-16 · Review page loads every screenshot at once and rebuilds every card on reorder**
  `[CONS-35, CONS-60]` — `buildAssetCache()` resolves all assets on load; `resequenceAndPersist()`
  ends in a full `renderSteps()`. Lazy-load images (`loading="lazy"` or an IntersectionObserver) and
  move the one card instead of re-rendering the list.

### Permissions and packaging
- **T-17 · Permissions for features that are off by default** `[P2-10, CONS-38, SEC-8]` —
  `webRequest` is always requested though API capture defaults off (a common store-review flag), and
  the static `content_scripts` entry parses ~147 KB in every frame of every page even when not
  recording. Move `webRequest` to `optional_permissions` and request it when the setting is turned
  on; consider injecting the content scripts only when recording starts.
- **T-18 · jsPDF 2.5.1 has a published advisory** `[P2-9]` — CVE-2025-29907 (ReDoS, fixed in 3.0.1).
  Input is self-generated, so exposure is low, but scanners flag it. Upgrade, re-pin the SHA-384 in
  `scripts/download-libs.js`, and regression-test PDF export.
- **T-19 · Build output isn't clean or faithful** `[CONS-14, CONS-15]` — `webpack.config.js` has
  `clean: false`, so stale files survive in `dist/`; Terser minifies the copied `libs/*.min.js`, so the
  shipped bytes aren't the SHA-verified ones (it also generates the `.LICENSE.txt` files). Set
  `clean: true` and exclude `libs/` from minification (keeping the licence notices in `libs/`).
- **T-20 · Test coverage can't be measured** `[CONS-09]` — `npm run test:coverage` fails:
  *"vitest/node does not provide an export named BaseCoverageProvider"* (coverage plugin and Vitest
  versions don't match). Once it runs, the known gaps are `background.js`, `content.js` and the
  review page, DOCX/PDF output, mid-export cancellation, and redaction end to end into a stored step
  `[CONS-10–12, 39, 43, 66]`.

### On-page UI (floating panel and field-name prompt)
- **T-21 · Prompt text and buttons fail contrast** `[CONS-31]` — help text and Skip are `#868e96` on
  white (3.3:1) and `#71717a` on `#1E293B` (3.0:1); Confirm is white on `#4A7FB5` (4.2:1). All need 4.5:1.
- **T-22 · Typing a field name can trigger the host page's shortcuts** `[CONS-89]` — the prompt's
  input handles Enter/Escape only; other keys bubble out of the shadow root to the page, so sites with
  single-key shortcuts (`/`, `j`, `k`, `?`) react. Stop propagation of key events from the dialog.
- **T-23 · Injected UI misbehaves on some pages** `[CONS-08, CONS-68, CONS-69]` — the panel's
  shadow root lacks the `:host { all: initial }` reset the prompt and toast have, so host fonts and
  text transforms leak in; all three surfaces are appended to `document.body` with
  `position: fixed`, which breaks when the page puts a `transform` or `filter` on `body`; the panel
  sits centred over the page header and can only be moved with a mouse. Append to
  `document.documentElement`, add the reset, and allow keyboard nudging.
- **T-24 · Floating panel's recording dot pulses forever** `[CONS-70]` — `content.js` panel styles
  have `animation: pulse 2s infinite` and no `prefers-reduced-motion` rule (the extension pages have
  one).
- **T-25 · Pages can forge steps** `[CONS-54]` — no capture listener checks `event.isTrusted`, and
  `value` has no length limit, so a page can inject fake steps into a recording or flood storage.
  Ignore untrusted events and cap value length.

### Extension pages
- **T-26 · Drag handles are hard to see** `[CONS-71]` — `.step-handle` uses `--text-disabled`:
  `#94A3B8` on white (2.6:1) and `#475569` on `#1E293B` (1.9:1); controls need 3:1.
- **T-27 · No empty state for zero sessions, and load failures are silent** `[CONS-73, CONS-72]` —
  the popup's Export tab shows a full, disabled form with an empty dropdown; `loadSessions()` failures
  are only logged. Show "No recordings yet — press Start on the Recording tab" and an error message.
- **T-28 · Backups don't warn that screenshots aren't redacted** `[SEC-5]` — *Backup All Data* writes
  every screenshot to one file with no notice.

### Build config
- **T-29 · Logger stays at `info` in production** `[CONS-61]` — `src/core/logger.js` only drops to
  `warn` when `typeof process !== 'undefined'`, which is never true in a browser or service worker.
- **T-30 · Babel targets Chrome 88; the manifest requires 105** `[CONS-62]` — align
  `webpack.config.js` `targets.chrome` with `minimum_chrome_version`.
- **T-31 · Manifest has no `homepage_url` or `short_name`** `[CONS-64]` — add both.

---

## P3 — Hygiene and polish

- **T-32 · Dead code that tests still cover** `[CONS-45, CONS-19]` — `step-utils.js` (whole file),
  `recorder-utils.validateSettings` (the background validates settings itself in `SettingsManager`),
  `recorder-utils.shouldCaptureNavigationScreenshot`, `SelectorEngine.isStepDuplicate`, and
  `Utils.generateStepDescription` (the review page has its own). Delete, or make production use them.
- **T-33 · Two field-name cleaners** `[CONS-22]` — `selector.js` `_cleanFieldName` (used via
  `extractFieldName` for fallbacks and form names) lacks the acronym handling added to
  `field-name-resolver.js`. Delegate to the resolver.
- **T-34 · `fs-storage.getAssetsByStepId` ignores `sessionId`** `[CONS-21]` — the review page passes
  it, but the folder path scans every session.
- **T-35 · Storage key names are spelled out in four files** `[CONS-25]` — `storage.js`,
  `schema-migrator.js`, `orphan-cleaner.js`, `popup.js`. Export them from one module.
- **T-36 · Control flow keyed to English messages** `[CONS-47]` — `content.js` retries on
  `response.error === 'No active session'`; cancellation is detected with `/cancel/i`. Use error codes.
- **T-37 · Folder sync writes screenshots one at a time** `[CONS-79]` — `file-sync.js` loops with
  `await` per file; write in parallel batches of ~8.
- **T-38 · Click highlight timer can remove the wrong highlight** `[CONS-81]` —
  `setTimeout(removeHighlight, 1000)` removes whatever overlay is current; bind the timer to its own.
- **T-39 · Leftover and ineffective tests** `[CONS-82, CONS-83]` — `tests/__init__.py`,
  `tests/debug_export.js`, `tests/verify_*.js`, `tests/test_compression.mjs` are run by nothing; the
  `stepCount` test in `tests/export/export-service.test.js` passes with any value because the
  timestamp contains a `7`.
- **T-40 · Stale comment** `[CONS-84]` — `quota-monitor.js` opens "With unlimitedStorage removed from
  manifest.json…"; it is in the manifest.
- **T-41 · Popup headings skip a level** `[CONS-90]` — `<h1>` then `<h3>` throughout `popup.html`.
- **T-42 · Library download hardening** `[CONS-63]` — `scripts/download-libs.js` follows redirects
  with no limit or host allow-list, and the docx hash is trust-on-first-use.
- **T-43 · Sensitive values reveal their length** `[SEC-7]` — `redactor.maskValue` writes one `•` per
  character up to 8; use a fixed-length mask.
- **T-44 · Unescaped attribute selectors** `[CONS-77]` — `selector.js` builds `[name="…"]`,
  `[aria-label="…"]`, `[placeholder="…"]` without `CSS.escape`. Selectors are internal only now, so
  the impact is wrong duplicate detection, not bad exports.
- **T-45 · No CI, linter or formatter** `[CONS-18]` — a GitHub Actions job running `npm test` and
  the build would catch most regressions; e2e needs a headed Chrome (xvfb).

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
