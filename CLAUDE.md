# TestSnapper — project instructions

Chrome extension (Manifest V3, plain JavaScript) that records UI test sessions — readable field
names, screenshots, Pass/Fail — and exports them to DOCX, PDF, CSV, JSON and Markdown. Everything
stays on the user's device. Full technical reference: `DEVELOPER_GUIDE.md`.

## Commands
- `npm run setup` — first time: install, download `libs/`, build
- `npm run build` / `npm run build:dev` / `npm run dev` (watch) — output in `dist/`
- `npm test` — unit tests (Vitest, jsdom, `tests/helpers/chrome-mock.js`)
- `npm run test:e2e` — Playwright against `dist/` (build first)
- `npm run icons` — PNGs from `src/assets/icons/*.svg`; `npm run store-assets` — store and site images
- Load in Chrome: `chrome://extensions` → Load unpacked → `dist/`

## Architecture
- **Worker** `src/background/background.js` — the only owner of recording state; the only file
  Webpack bundles. Persists `activeRecording` for recovery.
- **Content scripts** `src/content/` — no `content_scripts` in the manifest. Registered with
  `chrome.scripting.registerContentScripts` only while recording (all frames) and injected at start.
  Load order is `CONTENT_SCRIPT_FILES` in `background.js`; `content.js` stays last.
- **Extension pages** `src/ui/popup/`, `src/ui/review/` — ES modules, CSP `script-src 'self'`.
- **Core** `src/core/` — storage (split keys, names in `storage-keys.js`), export, image processing,
  privacy backstop (`privacy-utils.js`), recorder helpers, logging.
- **Libraries** `libs/` — docx 7.8.2 and jsPDF 4.2.1, vendored and SHA-384 pinned by
  `scripts/download-libs.js`; copied, never minified. No CDN, no remote code.

## Rules
- Content scripts: top-level `var`, re-injection guards, `AbortController` for listeners.
- No DOM in the worker; screenshots are stored as data-URL strings, never Blobs.
- All logging through `Logger`; no raw `console.*` in `src/`.
- Masking lives in two places — `redactor.js` (page) and `privacy-utils.js` (worker). Change both.
- Element selectors are internal only: never shown in the UI or written to an export.
- Theme state is `document.body.dataset.theme` (plus `dark-mode` / `light-mode` classes).
- Green is only for the live *Recording* indicator; *Stopped* is red; no green buttons.
- The version is single-sourced from `package.json` (written into `dist/manifest.json` at build);
  keep `manifest.json` matching.
- No network requests anywhere. Keep `PRIVACY_POLICY.md` in step with permissions and features.

## Work tracking
- `TODO.md` is the only backlog. Put the `T-` id in commits and code comments; delete the item
  when it's fixed.
- `CHANGELOG.md` gets an entry for every release.
- Branches: `master` is main; version branches `V1.1.x`; fixes `fix/…`. Current version: 1.1.8.
- Never commit `node_modules/`, `dist/` or release zips.

## Docs
| File | For |
|---|---|
| `README.md` | What it is, install, features |
| `QUICK_START.md` | Using it |
| `DEVELOPER_GUIDE.md` | How it works — flows, data, messages, privacy, export |
| `onboard.md` | A new developer's first day |
| `TEST_PLAN.md` | Release testing: scenarios on real sites, export checklist, exit criteria |
| `RELEASE_GUIDE.md` | Packaging and Web Store upload |
| `PRIVACY_POLICY.md` | Published policy |
| `CHANGELOG.md`, `TODO.md` | History; open work |
