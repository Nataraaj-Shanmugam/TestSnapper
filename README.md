# TestSnapper

> Record a UI test once. Get step-by-step documentation with screenshots — in Word, PDF, CSV, JSON or Markdown.

[![Version](https://img.shields.io/badge/version-1.1.8-blue.svg)](https://github.com/Nataraaj-Shanmugam/TestSnapper/tree/V1.1.8)
[![Chrome](https://img.shields.io/badge/chrome-105%2B-brightgreen.svg)](https://www.google.com/chrome/)
[![Manifest](https://img.shields.io/badge/manifest-v3-informational.svg)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-TestSnapper-4285F4.svg)](https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala)

TestSnapper is a Chrome extension for testers who have to write down what they did. Press **Start**,
use the site as normal, press **Stop** — TestSnapper records each click, entry, selection and page
change with a readable field name and an optional screenshot, then lets you tidy the steps and export
a finished document. Everything stays on your computer.

---

## Contents

- [What it does](#what-it-does)
- [Install](#install)
- [Quick start](#quick-start)
- [Features](#features)
- [Privacy](#privacy)
- [Permissions](#permissions)
- [Development](#development)
- [Architecture](#architecture)
- [Troubleshooting](#troubleshooting)
- [Version history](#version-history)

---

## What it does

| You do | TestSnapper records |
|---|---|
| Click **Continue to Payment** | `Click` · Continue to Payment |
| Type `Jane Doe` into *Full Name* | `Type` · Full Name · "Jane Doe" |
| Type a card number into *Card Number* | `Type` · Card Number · `••••••••` (masked before saving) |
| Choose *Canada* from *Country* | `Select` · Country · "Canada" |
| Move to another page | `Navigate` · the new URL (tokens stripped from the query string) |
| Press **Ctrl+Shift+S** | a screenshot step |

**Who it's for**
- **QA and testers** — manual test cases, bug reproduction steps and UAT evidence without retyping.
- **Developers** — a clean record of the exact path to a bug, in JSON if you want to process it.
- **Trainers and writers** — click-by-click guides with screenshots, exported to Word or PDF.

---

## Install

### Chrome Web Store (recommended)
1. Open [TestSnapper on the Chrome Web Store](https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala).
2. Click **Add to Chrome**.
3. Pin the TestSnapper icon from the puzzle-piece menu so it's one click away.

### From source
Requires Chrome 105+ (or another Chromium browser) and Node.js 18+.

```bash
git clone https://github.com/Nataraaj-Shanmugam/TestSnapper
cd TestSnapper
npm run setup        # npm install + download libs + production build
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the
**`dist/`** folder (not the repository root).

---

## Quick start

1. **Start** — open the page you want to test, click the TestSnapper icon and press **Start**.
   A small floating panel appears on the page with a green *Recording* indicator.
2. **Test as usual** — click, type, choose options, move between pages. Steps appear in the popup's
   *Live Steps* list. If TestSnapper can't work out a field's name it asks you; you can answer,
   or choose *Name later*.
3. **Screenshots** — press **Capture Screenshot** (or `Ctrl+Shift+S`). Turn on *Auto-Capture* in
   Settings for timed shots, and *Screenshot Before Navigation* to capture each page you leave.
4. **Stop** — press **Stop** in the popup or floating panel, or `Ctrl+Shift+E`. The review page opens.
5. **Review** — rename the session, set author and times, fix step names, reorder, delete or add
   steps, then run the **Privacy Audit** to see what was masked.
6. **Export** — pick a format at the top of the review page and press **Export Documentation**.

| Shortcut | Windows / Linux | macOS |
|---|---|---|
| Capture screenshot | `Ctrl+Shift+S` | `Cmd+Shift+S` |
| Pause / resume | `Ctrl+Shift+U` | `Cmd+Shift+U` |
| Stop recording | `Ctrl+Shift+E` | `Cmd+Shift+E` |

Change them at `chrome://extensions/shortcuts`.

---

## Features

### Recording
- Captures clicks, typing, dropdown selections, checkboxes and radios, form submits, Enter and
  Escape, right-clicks, drag and drop, and page navigation — including inside iframes.
- **Readable field names** from labels, ARIA attributes, placeholders, legends, table headers and
  nearby text, with a prompt when nothing reliable is found — or, if you turn the prompt off, the
  step is kept as "Unnamed field" and you name it on the review page (filter: *Needs a name*).
- **Pause, resume and stop** from the popup, the on-page floating panel or keyboard shortcuts.
  Text typed just before you stop is still saved.
- **Smart duplicate detection** drops events that fire twice, while deliberate repeated clicks
  (a "+" button, "Next page") are each recorded.
- **Session recovery** — if the browser or extension restarts mid-recording, the session is resumed
  or, if that isn't possible, kept and flagged *Ended unexpectedly*.
- **API call capture** (off by default) — records the method, URL and status of XHR/fetch calls made
  by the recorded tab, either all of them or only failures. Request and response bodies are never read.

### Screenshots
- Manual, timed (every 1–60 seconds) and before-navigation capture.
- PNG (lossless, default) or high-quality JPEG.
- TestSnapper's own panels are hidden while the screenshot is taken.
- **Sensitive fields are covered**: password, card, ID (and, if you opt in, name and address)
  fields that hold a value are blacked out in every screenshot. On by default.
- **Hide an area** on the review page: drag boxes over anything else in a screenshot (a customer
  name in a table, an account number) and save — the boxes are burned into the image.
- Skipped automatically while a password or payment field is focused.

### Review page
- Session details and export options in a panel at the top: name, author, start and end time, and
  optional **test case ID, build, environment and ticket** — all carried into every export.
- **Pass / Fail per step**, with an "actual result" note on failures; the panel shows the totals
  (e.g. *3 passed · 1 failed · 6 not checked*) and every export includes them.
- **Copy steps** puts a numbered list (with results) on the clipboard, ready to paste into a ticket.
- **Card and table views**, search, and filters by action type, failed steps, or steps that need a name.
- Edit field names and values inline; drag and drop or use the move buttons to reorder.
- Add a manual step anywhere, with an optional uploaded image.
- Select several steps and delete them together; **undo and redo** for edits, additions, deletions and reordering.
- **Privacy Audit** lists every masked value and warns which of those steps also have a screenshot.
- **Preview** the first five steps as they will be exported.
- Light and dark themes.

### Export
| Format | Contents |
|---|---|
| **Word (.docx)** | Title, report details, pass/fail summary, numbered steps with their results and full-width screenshots in step order |
| **PDF** | The same layout as Word, generated locally with jsPDF |
| **CSV** | Report-details header, then *Step, Action, Field Name, Value, URL, Result, Actual Result* — safe against spreadsheet formula injection |
| **JSON** | Session metadata (with report fields and result counts) and every step (action, field name, value, URL, timestamp, verdict) |
| **Markdown** | A readable step list, with values escaped so they can't break the formatting |

Export options: include or leave out screenshots, screenshot size (full, 800px or 400px), and image
quality (*Auto*, *High*, *Standard*). Sessions with more than 25 screenshots are exported at a capped
resolution to keep memory in check. Long exports show progress and can be cancelled.

Element selectors are still generated internally (they drive duplicate detection and field naming)
but are deliberately left out of the review page and all exports, which are written for people.

### Sessions and storage
- Popup session list with search and a summary card for the selected session.
- **Settings profiles** — *Fast* (fewest screenshots), *Documentation* (most evidence) or *Custom*.
- **Export and import settings** as a JSON file.
- **Storage breakdown** per session, *Clean up > 30 days*, *Delete Selected* and *Clear All*.
- Keep up to 10, 25, 50 or 100 sessions (oldest removed first), or discard each recording on Stop.
- **Backup / restore** all sessions to a single file.
- **Save to a folder** (optional) — also write recordings to a folder you choose on this computer.

---

## Privacy

- **Nothing leaves your computer.** TestSnapper makes no network requests: no servers, analytics,
  tracking or remote code. The two document libraries (docx, jsPDF) ship inside the extension.
- **Typed values are masked before they are saved** — in the page, and again in the background as a
  backstop:

  | Detected | Stored as |
  |---|---|
  | Password, PIN, CVC/CVV, card-number, SSN, tax-ID, passport, date-of-birth and similar fields (by type, `autocomplete`, name, id, placeholder or label) | `••••••••` |
  | Card numbers that pass the Luhn check (13–19 digits) | `**** **** **** ****` |
  | Social Security numbers (`123-45-6789`) | `***-**-****` |
  | Phone numbers | `***-***-****` |
  | Email addresses | `***@***.com` in email fields, `ja***@example.com` elsewhere |
  | Dates like `03/14/1985` | `**/**/****` |
  | 9-digit numbers in bank/routing/account fields | `*********` |
  | Tokens, keys and codes in URLs (`?token=`, `#access_token=`…) | removed |

- **Screenshots**: sensitive form fields are covered automatically, but text shown elsewhere on the
  page (a table, a confirmation message) is not detected. The Privacy Audit points out masked steps
  that have a screenshot; use *Hide an area* for anything else before sharing an export.
- **Names and addresses** are recorded as typed unless you turn on *Also mask names and addresses*.
- Not detected: a bare 9-digit number with no label.

Full policy: [PRIVACY_POLICY.md](PRIVACY_POLICY.md).

---

## Permissions

| Permission | Why TestSnapper needs it |
|---|---|
| `tabs`, `activeTab` | Know which tab is being recorded, and its URL and title |
| `scripting` | Attach the recorder to pages only while a recording runs, and check for a focused password or payment field before each screenshot |
| `<all_urls>` host access | Record on whichever site you are testing. The recorder is only attached to pages while a recording is running |
| `storage`, `unlimitedStorage` | Keep sessions and screenshots locally; screenshots outgrow the default quota |
| `downloads` | Save exported files and backups |
| `notifications` | Tell you when an interrupted recording could not be recovered |
| `webRequest` *(optional)* | API call capture (method, URL, status only). Not granted at install — Chrome asks when you turn the setting on, and it's released when you turn it off |

To record on local `file://` pages, open `chrome://extensions` → TestSnapper → **Details** → turn on
**Allow access to file URLs**.

---

## Development

```bash
npm install          # dependencies
npm run setup-libs   # download docx and jsPDF into libs/ (SHA-384 verified)
npm run build        # production build → dist/
npm run build:dev    # development build with source maps
npm run dev          # rebuild on change
npm run clean        # remove dist/
npm run icons        # render the SVG icons to the PNG sizes
npm run store-assets # re-capture store screenshots, promo tiles and site images (build first)
```

### Tests
```bash
npm test                            # unit tests (Vitest, jsdom)
npm run build && npm run test:e2e   # end-to-end (Playwright, Chromium with the built extension)
```
The e2e suite loads `dist/` into a headed Chromium, so build first. GitHub Actions
(`.github/workflows/ci.yml`) runs both, plus the build, on pull requests and on pushes to `master`, `V*` and `fix/` branches.

### Releasing
Bump `version` in `package.json` (the build writes it into `dist/manifest.json`; keep
`manifest.json` matching), build, then run
`release/create-release-zip.sh` (or `.bat` on Windows) to produce the Web Store zip. Store listing
images and copy live in `release/store-assets/`. See [RELEASE_GUIDE.md](RELEASE_GUIDE.md).

More detail: [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md) and [onboard.md](onboard.md).

---

## Architecture

- **Manifest V3.** The background service worker (`src/background/background.js`) is an ES module
  bundled by Webpack; it owns recording state, screenshots, storage and recovery.
- **Content scripts** are plain scripts, registered with `chrome.scripting.registerContentScripts`
  only while a recording is running (all frames, `document_end`) and injected into the recorded tab
  when it starts. Nothing is injected into pages while you aren't recording. They use `var` at the
  top level and guard against double injection.
- **Extension pages** (popup, review) are ES modules under a strict CSP (`script-src 'self'`) and are
  copied into `dist/` as-is.
- **Storage** uses separate keys per session — `testsnapper_sessions`, `testsnapper_steps_{id}`
  (GZIP via `CompressionStream`), `testsnapper_assetIndex_{id}` plus one key per screenshot, and
  `testsnapper_meta` — with schema migration, quota warnings and a weekly orphan sweep.

```
src/
├── background/background.js     Service worker: state, screenshots, API capture, recovery
├── content/
│   ├── content.js               Event capture, floating panel, field-name prompts
│   ├── selector.js              Multi-strategy selector engine (CSS, XPath, framework-aware)
│   ├── field-name-resolver.js   Field-name extraction strategies
│   ├── redactor.js              In-page masking of sensitive values
│   └── logger.js                Logger for content scripts
├── core/
│   ├── storage.js               StorageManager (split keys, batching, migration hook)
│   ├── fs-storage.js            chrome.storage + optional folder, via a Proxy
│   ├── file-sync.js             File System Access API wrapper
│   ├── flush-utils.js           Coordinates flushing between storage and folder
│   ├── export-service.js        DOCX / PDF / CSV / JSON / Markdown export
│   ├── image-processor.js       Compression and PNG/JPEG choice (OffscreenCanvas or DOM canvas)
│   ├── compression.js           GZIP helpers
│   ├── schema-migrator.js       v1 → v2 migration and legacy-name cleanup
│   ├── quota-monitor.js         Storage quota warnings
│   ├── orphan-cleaner.js        Removes screenshots whose step is gone
│   ├── privacy-utils.js         Background masking backstop and URL sanitising
│   ├── recorder-utils.js        Duplicate detection, API-call filtering, settings validation
│   ├── storage-keys.js          Storage key names, in one place
│   ├── logger.js                Levelled logging
│   └── utils.js                 Shared helpers (UUID, escaping, data URLs, messages, dates)
├── ui/
│   ├── popup/                   Toolbar popup
│   ├── review/                  Review and export page
│   └── theme.js, theme-init.js  Shared light/dark theme
└── assets/icons/                icon.svg + icon-small.svg sources; PNGs from `npm run icons`
libs/                            Vendored docx.min.js and jspdf.umd.min.js (+ licence notices)
tests/                           Vitest unit tests; tests/e2e for Playwright
scripts/                         download-libs, build-icons, store-assets
release/                         Packaging scripts and Web Store assets
docs/                            Project web page
```

### Third-party libraries
Both are MIT licensed and shipped with their notices in `libs/*.LICENSE.txt`.

| Library | Version | Used for |
|---|---|---|
| [docx](https://github.com/dolanmiu/docx) | 7.8.2 | Word export |
| [jsPDF](https://github.com/parallax/jsPDF) | 4.2.1 | PDF export |

---

## Troubleshooting

**Nothing is recorded on a page that was already open.** Reload the page, or start recording again —
TestSnapper re-injects its recorder, but some pages (the Chrome Web Store, `chrome://` pages) can't be
recorded at all.

**A screenshot is missing.** Screenshots are skipped while a password or payment field is focused, and
Chrome can only capture the visible tab — keep the recorded tab in front.

**Word export has no formatting.** The docx library didn't load, so TestSnapper fell back to a basic
`.doc`. Rebuild with `npm run setup-libs` (from source) or reinstall the extension.

**Storage warning in the popup.** Export what you need, then use *Clean up > 30 days*, *Delete
Selected* or *Clear All*, or switch screenshots to JPEG in Settings.

**Local files don't record.** Turn on *Allow access to file URLs* for TestSnapper in
`chrome://extensions`.

---

## Version history

### v1.1.8 (2026-09-26) — New design, review fixes, refactor restored
**Interface**
- New popup and review-page design (light and dark), with session search, summary card, settings
  profiles, settings export/import and a storage breakdown
- Review page: session details and export options in a panel at the top of the page
- Green *Recording* indicator; *Stopped* shows red
- Dialogs take focus when they open; errors stay until dismissed and are announced; the export
  progress bar is readable by screen readers

**Recording**
- Enter in a search box is recorded after the text it submits
- Text typed just before stopping (including via the keyboard shortcut) is no longer lost
- Deliberate repeated clicks are each recorded
- Skipping the field-name prompt keeps the step ("Unnamed field") instead of deleting it
- Screenshots, manual ones included, are skipped while a password or payment field is focused
- More card-number, CVC, birth-date and phone formats are masked

**Data**
- Sessions that ended unexpectedly are flagged instead of renamed; old "[INCOMPLETE] …" names are
  cleaned up automatically
- Search, filters and table view no longer lose edits or reorder the wrong step
- Consistent step numbering across formats; Markdown escaping; screenshot-size options; reliable cancel

**Privacy and permissions**
- `webRequest` is now optional — asked for only when you turn on API call capture
- The recorder is attached to pages only while a recording runs (no content script on everyday browsing)
- Screenshots are blocked while a card or password field is focused inside an iframe too
- Tokens are stripped from the session's start URL; masked values no longer reveal their length
- The uninstall page link (a dead Google Forms URL) is removed

**Test evidence**
- Pass / Fail per step with the actual result, totals on the review page and in every export
- Report fields — test case ID, build, environment, ticket — in every export header
- *Copy steps* for pasting a numbered repro list into a ticket
- Escape, right-click and drag-and-drop are recorded; field naming can be left for the review page
- Sensitive fields are blacked out in screenshots; *Hide an area* covers anything else
- Optional masking of names and addresses

**Reliability**
- Settings no longer reset to defaults after the extension's background worker restarts
- A full storage pauses the recording and says so, instead of silently dropping steps
- A failed screenshot no longer hides the floating panel; exports can be cancelled at any point
- Faster long sessions: no per-step re-compression, screenshots stored at up to 1920px
- Buttons and links are named by their visible text; labels keep the page's own casing

**Code**
- Restores the v1.1.6 refactor (storage, selector and redaction performance work; Logger throughout)
  that the v1.1.7 store-package sync had reverted
- jsPDF 4.2.1 (from 2.5.1); vendored libraries ship byte-identical to their pinned hashes
- GitHub Actions CI runs unit tests, the build and the end-to-end suite

### v1.1.7
The version published to the Chrome Web Store before 1.1.8.

### v1.1.5 (2026-03-21) — Architecture refactoring
- ImageProcessor, QuotaMonitor, SchemaMigrator and OrphanCleaner extracted from StorageManager
- Proxy-based FSStorageManager, shared flush coordination, shared theme module, Logger
- JSDoc across the core modules

### v1.1.3 (2026-02-08)
- GZIP compression for step data
- Light and dark themes
- Expanded privacy redaction
- Backup/restore, undo/redo, search and filtering on the review page

### v1.1.2 (2026-01-28)
- UI refresh, floating-panel and prompt improvements, theme toggle

### v1.1.0 (2025-12-15)
- Session recovery after browser restart, better selector scoring, CSV improvements, quota monitoring

### v1.0.0 (2025-11-30)
- First release: recording, screenshots, DOCX/PDF/JSON/CSV export, basic redaction

---

## Contributing

Issues and pull requests are welcome. Please read [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md) first, run
`npm test` and the e2e suite before opening a PR, and branch from `master` using a `fix/` or feature
prefix.

## Support

- [Report an issue](https://github.com/Nataraaj-Shanmugam/TestSnapper/issues)
- [Discussions](https://github.com/Nataraaj-Shanmugam/TestSnapper/discussions)
- Privacy questions: see [PRIVACY_POLICY.md](PRIVACY_POLICY.md)

## License

MIT — see [LICENSE](LICENSE).
