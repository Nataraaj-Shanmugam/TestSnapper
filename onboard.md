# Onboarding Guide: TestSnapper

**Project type**: Chrome Extension (Manifest V3)
**Primary language**: JavaScript
**Date generated**: 2026-03-21 · **Updated for**: 1.1.8 (2026-10-03)

---

## Project Overview

TestSnapper is a Chrome browser extension that records UI test sessions with automated field name detection, multi-strategy selector generation (used internally — selectors are not shown or exported), screenshot capture, and export to JSON, CSV, Markdown, DOCX, and PDF. The architecture is split across three isolated JavaScript environments — a service worker (background), content scripts (page context), and extension UI pages (popup/review) — each with different capabilities dictated by Chrome's security sandbox rules. Recording state is persisted to `chrome.storage.local` during a session, then optionally flushed to disk via the File System Access API when recording stops.

---

## First Day Checklist

- [ ] `git clone https://github.com/Nataraaj-Shanmugam/TestSnapper && cd TestSnapper`
- [ ] `npm run setup` — installs deps, downloads vendored libs into `libs/`, builds to `dist/`
- [ ] Open `chrome://extensions`, enable Developer Mode, click "Load unpacked", select `dist/`
- [ ] Verify the TestSnapper icon appears in the Chrome toolbar
- [ ] Read `manifest.json` — permissions, optional `webRequest`, CSP (`script-src 'self'`); note there is no `content_scripts` entry
- [ ] Read `src/background/background.js` — the orchestration hub for all recording actions
- [ ] Read `src/content/content.js` — event capture, modal queue, floating panel (note: uses `var`, not `let`)
- [ ] Read `src/core/storage.js` — split-key storage architecture and why it exists
- [ ] Read `src/core/fs-storage.js` — the storage proxy used by popup and review page
- [ ] Run `npm test` — all unit tests should pass
- [ ] Start watch mode: `npm run dev`, make a small change in `src/`, reload extension at `chrome://extensions`

---

## Environment Setup

### Prerequisites

| Tool | Version | Why | How to install |
|------|---------|-----|----------------|
| Node.js | >= 18 (LTS recommended) | Runs webpack, babel, vitest, download scripts | https://nodejs.org or `brew install node` |
| npm | >= 9 (bundled with Node 18+) | Package management and all script commands | Bundled with Node.js |
| Google Chrome | >= 105 | Required to load and test the extension; minimum version set in `manifest.json` | https://www.google.com/chrome |
| zip (CLI) | Any | Used by `release/create-release-zip.sh` to package for Chrome Web Store | Pre-installed on macOS; `sudo apt install zip` on Ubuntu; not in Git Bash — use `release\create-release-zip.bat` on Windows |
| git | Any | Version control | `brew install git` or https://git-scm.com |

No Docker, no databases, no cloud accounts, and no environment variables are required.

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/Nataraaj-Shanmugam/TestSnapper
cd TestSnapper

# 2. One-command setup: installs deps, downloads vendored libs, and builds to dist/
npm run setup

# --- OR step by step ---

# 2a. Install npm dependencies
npm install

# 2b. Download third-party libs (docx 7.8.2 and jsPDF 4.2.1) into libs/
#     libs/ is gitignored — must be run on every fresh clone
npm run setup-libs

# 2c. Production build → dist/
npm run build

# 3. Load the extension in Chrome
#    - Open chrome://extensions
#    - Enable "Developer mode" (toggle top-right)
#    - Click "Load unpacked"
#    - Select the dist/ folder
#    - TestSnapper icon will appear in your toolbar

# 4. (Optional) Install Playwright browsers for e2e tests
npx playwright install chromium
```

### Environment Variables

No environment variables are required. The only variable used at build time is `NODE_ENV`, set automatically via `cross-env` in every npm script.

---

## Architecture & Structure

### Architecture Pattern

**Manifest V3 Chrome Extension with a split execution context design.** The codebase is divided into three isolated JavaScript environments, each with different capabilities enforced by Chrome's security sandbox:

| Context | Files | Capabilities | Restrictions |
|---------|-------|-------------|--------------|
| Service worker (background) | `src/background/background.js` | Privileged chrome APIs (`chrome.tabs.captureVisibleTab`, `chrome.downloads`), ES `import` | No DOM access |
| Content scripts (page context) | `src/content/*.js` | DOM access, shares page JS context | Cannot use ES `import`; must use `window.*` globals; `var` only at top-level |
| Extension UI pages | `src/ui/popup/`, `src/ui/review/` | ES `import`, same-origin DOM | Strict CSP blocks CDN scripts — vendored libs required |

### Directory Map

| Directory | Purpose | Key Files |
|-----------|---------|-----------|
| `src/background/` | Service worker — recording orchestration, chrome API calls, session recovery | `background.js` |
| `src/content/` | Scripts attached to the recorded tab's pages while a recording runs; use globals, not ES imports | `logger.js`, `selector.js`, `field-name-resolver.js`, `redactor.js`, `content.js` |
| `src/core/` | Shared business logic; can use ES modules; imported by background and UI pages (not content scripts) | `storage.js`, `fs-storage.js`, `export-service.js`, `file-sync.js`, `image-processor.js`, `compression.js`, `utils.js`, `logger.js`, `quota-monitor.js`, `schema-migrator.js`, `orphan-cleaner.js`, `flush-utils.js`, `privacy-utils.js`, `recorder-utils.js`, `storage-keys.js` |
| `src/ui/popup/` | Small popup that appears on extension icon click — start/stop/pause controls | `popup.js`, `popup.html` |
| `src/ui/review/` | Full browser tab opened after recording stops — step editing, reordering, export | `review-standalone.js`, `review-standalone.html` |
| `src/ui/` | Shared light/dark theme | `theme.js`, `theme-init.js` |
| `libs/` | Vendored `docx.min.js` and `jspdf.umd.min.js` — required because extension pages may only run their own scripts | `docx.min.js`, `jspdf.umd.min.js` |
| `scripts/` | Build-time helpers: vendored libs (SHA-384 checked), icon PNGs, store and site images | `download-libs.js`, `build-icons.js`, `store-assets.js` |
| `dist/` | Build output — load this folder in Chrome; not committed to git | — |
| `tests/` | Unit tests (`background/`, `content/`, `core/`, `export/`, `ui/`, shared `helpers/`) and e2e tests (`e2e/`) | `helpers/chrome-mock.js` |

### Entry Points

| File | Role | What it initializes |
|------|------|---------------------|
| `src/background/background.js` | Service worker — registered in `manifest.json` | `StorageManager`, `ExportService`, `RecordingStateManager`, `SettingsManager`; all `chrome.runtime.onMessage` handlers; session recovery on startup |
| `src/content/content.js` | Content script, registered only while recording (all frames, `document_end`) | DOM event listeners (click/input/select), floating recording panel, modal queue for field name entry |
| `src/ui/popup/popup.html` | Extension popup (`default_popup` in manifest) | Loads `popup.js` — wires UI controls, sends messages to service worker |
| `src/ui/review/review-standalone.html` | Full-page review UI — opened programmatically by `background.js` after stop | Loads `review-standalone.js` — fetches session data, renders step cards |

### Data Flow

**Scenario 1 — User clicks a button on a recorded page:**

```
DOM click event
  └─> src/content/content.js (captureEvent handler)
        ├─> src/content/field-name-resolver.js → "Submit Button"
        │     (no reliable name → a modal asks, or "Unnamed field" when prompts are off)
        ├─> src/content/selector.js       → { primary, alternatives, css, xpath } (internal only)
        ├─> src/content/redactor.js        → masks PII
        └─> chrome.runtime.sendMessage({ action: 'addStep', stepData })
              └─> src/background/background.js (addStep handler)
                    ├─> _isConsecutiveDuplicate() check (recorder-utils.js)
                    ├─> RecordingStateManager.incrementStepCount() (sequence lock)
                    ├─> sanitizeStepForStorage() (privacy-utils.js backstop)
                    ├─> src/core/storage.js → chrome.storage.local.set({ testsnapper_steps_{id} })
                    └─> persistActiveRecording()
```

**Scenario 2 — User stops recording and exports to DOCX:**

```
Popup → { action: 'stopRecording' }
  └─> src/background/background.js (stopRecording)
        ├─> flushPendingInputs → content.js commits text typed in the last 800 ms
        ├─> content.js removes event listeners, hides floating panel
        ├─> broadcastSessionChange(...) + flushRecordingBuffer broadcast
        └─> chrome.tabs.create({ url: review-standalone.html?sessionId=... })

Popup / review page (only when "Save to a folder" is on)
  └─> FSStorageManager flushes the session → src/core/file-sync.js writes it to the folder

Review page loads
  └─> src/ui/review/review-standalone.js
        ├─> FSStorageManager.getSession() + getSteps() (folder copy if synced, else chrome.storage)
        ├─> Renders step cards with screenshots
        └─> User clicks Export → { format: 'docx' }
              └─> src/core/export-service.js
                    ├─> Reads asset.dataUrl (NOT asset.blob — Blobs don't survive storage)
                    ├─> src/core/image-processor.js — processes screenshots
                    ├─> Loads libs/docx.min.js (local; CDN blocked on extension pages)
                    └─> the page itself calls chrome.downloads.download() — the worker has no export path
```

**Scenario 3 — Service worker restarts mid-recording:**

```
Chrome restarts the service worker
  └─> src/background/background.js (startup IIFE)
        ├─> chrome.storage.local.get('activeRecording')
        ├─> Validates session data and tab existence (chrome.tabs.get)
        ├─> If tab still exists → pings it, re-injects the recorder if nothing answers,
        │   then sends restoreRecording
        └─> If tab is gone → marks session incomplete + chrome.notifications.create(...)
```

---

## Development Workflow

### Running Locally

This is not a web app — there is no dev server. The loop is:

1. Start the file watcher: `npm run dev`
2. Edit source files under `src/` — webpack rebuilds `dist/` automatically on every save
3. In Chrome, go to `chrome://extensions`, find TestSnapper, click the **reload** icon (circular arrow) — this is always a manual step; there is no hot reload
4. Click the TestSnapper icon to test your change
5. For popup/UI changes, close and reopen the popup after reloading the extension
6. Run unit tests before committing: `npm test`

### Available Commands

| Command | What it does | When to use |
|---------|-------------|-------------|
| `npm run setup` | `npm install` + `npm run setup-libs` + `npm run build` | First-time setup on a fresh clone |
| `npm run build` | Minified production build to `dist/` | Before loading/reloading extension for testing or release |
| `npm run build:dev` | Unminified build with source maps to `dist/` | One-off dev builds when you need readable output |
| `npm run dev` | Watch mode — rebuilds `dist/` on every file save | Active development session |
| `npm run clean` | Deletes `dist/` entirely | Clean slate before rebuilding |
| `npm run setup-libs` | Downloads `docx.min.js` and `jspdf.umd.min.js` into `libs/` (SHA-384 verified) | After a fresh clone, or if `libs/` is deleted |
| `npm test` | Runs all unit tests once and exits | Pre-commit checks, CI |
| `npm run test:watch` | Runs unit tests in watch mode | Active TDD development |
| `npm run test:coverage` | Runs unit tests with v8 coverage report | Reviewing test coverage |
| `npm run test:e2e` | Runs Playwright e2e tests against the built extension in Chrome | Integration testing after a build |
| `npm run test:e2e:report` | Opens the HTML report from the last Playwright run | Reviewing e2e test results |
| `bash release/create-release-zip.sh` (or `release\create-release-zip.bat` on Windows) | Verifies `dist/` and zips it into `testsnapper-v{version}-{timestamp}.zip` | Packaging a release for Chrome Web Store |

### Testing

| Aspect | Details |
|--------|---------|
| Unit test framework | Vitest 3.x |
| Unit test environment | jsdom (DOM simulation — no real browser needed) |
| Run all unit tests | `npm test` |
| Watch mode | `npm run test:watch` |
| Run single test file | `npx vitest run tests/core/utils.test.js` |
| Coverage | `npm run test:coverage` (v8 provider, covers `src/**/*.js`) |
| Unit test locations | `tests/background/`, `tests/content/`, `tests/core/`, `tests/export/`, `tests/ui/` |
| `chrome.*` in unit tests | `tests/helpers/chrome-mock.js` — in-memory storage, tabs, scripting and messaging |
| E2e framework | Playwright 1.58+ |
| E2e environment | Playwright's Chromium with the extension loaded from `dist/` (headed, 1 worker) |
| Run e2e tests | `npm run build && npm run test:e2e` |
| E2e test location | `tests/e2e/` |

### CI/CD

GitHub Actions (`.github/workflows/ci.yml`) runs on pull requests and on pushes to `master`, `V*`
and `fix/**` branches: `npm ci` → `npm run setup-libs` → `npm test` → `npm run build` → the
Playwright suite under `xvfb-run`; the Playwright report is uploaded as an artifact. Publishing to
the Chrome Web Store is manual — see [RELEASE_GUIDE.md](RELEASE_GUIDE.md).

### Deployment

Full checklist: [RELEASE_GUIDE.md](RELEASE_GUIDE.md). In short:

```bash
# 1. Bump version in package.json (the build writes it into dist/manifest.json)
#    and keep manifest.json matching

# 2. Production build
npm run build

# 3. Package for Chrome Web Store
bash release/create-release-zip.sh      # or release\create-release-zip.bat on Windows
# Outputs: testsnapper-vX.Y.Z-YYYYMMDD-HHMMSS.zip in project root

# 4. Upload at https://chrome.google.com/webstore/devconsole
```

---

## Conventions & Patterns

### Naming Conventions

| What | Convention | Example |
|------|-----------|---------|
| Files | kebab-case | `export-service.js`, `field-name-resolver.js` |
| Classes | PascalCase | `StorageManager`, `SelectorEngine`, `RecordingStateManager` |
| Singleton instances | camelCase | `storageManager`, `exportService`, `stateManager` |
| Constants | SCREAMING_SNAKE_CASE | `META_KEY`, `SESSIONS_KEY`, `COMPRESSION_PREFIX`, `MAX_HISTORY` |
| Private methods | `_` prefix | `_readMeta()`, `_writeSteps()`, `_isGeneratedId()` |
| Storage keys | `testsnapper_` prefix | `testsnapper_meta`, `testsnapper_sessions`, `testsnapper_steps_{id}` |
| Chrome message actions | camelCase strings | `'startRecording'`, `'addStep'`, `'captureScreenshot'` |
| Window globals (content scripts) | PascalCase on `window` | `window.SelectorEngine`, `window.Redactor`, `window.FieldNameResolver` |
| Content script top-level vars | `var` only — never `let`/`const` | see `src/content/content.js` |
| Fix references in comments | The finding's id — `T-NN` from `TODO.md` (older code also has `Q-`, `BUG-`, `MED-` ids) | `// T-46: …` |

### Code Patterns

**Error handling:** All async functions return `{ success: true, ... }` or `{ success: false, error: message }` — never throw across the message boundary. Storage operations use a 3-attempt retry with exponential backoff via `_retryOperation(fn, operationName, retries = 3)` in `src/core/storage.js`. Fire-and-forget broadcasts use `.catch(() => {})` to suppress "no listeners" errors.

**Data validation:** Settings are validated on both save and load (`SettingsManager.get()` / `SettingsManager.save()` in `background.js`). Numeric fields are clamped with `Math.max`/`Math.min`. Screenshot `dataUrl` is validated with `dataUrl.startsWith('data:image/')` plus a regex before storage.

**Logging:** all logging goes through `Logger` — `src/core/logger.js` (`{ setLevel, debug, info, warn, error }`, `[TestSnapper]` prefix, `'warn'` in production) or `window.Logger` from `src/content/logger.js` in content scripts. There are no raw `console.*` calls in `src/`; keep it that way.

**Theme:** Theme state is tracked via `document.body.dataset.theme` — NOT `classList`. The canonical check is `document.body.dataset.theme === 'dark'`. CSS uses `[data-theme="dark"]` attribute selectors.

**State machine:** Recording lifecycle states: `'idle'` → `'recording'` → `'paused'` → `'idle'` (or `'exporting'`). Step sequencing uses a promise-chain lock (`sequenceLock`) in `RecordingStateManager` to prevent race conditions.

### Key Abstractions

| Abstraction | What it does | Defined in |
|-------------|-------------|-----------|
| `StorageManager` | All CRUD for sessions/steps/assets via `chrome.storage.local`; compression, retry, quota, migration | `src/core/storage.js` |
| `FSStorageManager` | Proxy that routes calls to buffer or FileSync; same API as `StorageManager` — used by popup and review page | `src/core/fs-storage.js` |
| `ExportService` | Multi-format export (DOCX, PDF, CSV, JSON, Markdown) with progress callbacks and cancellation | `src/core/export-service.js` |
| `SelectorEngine` | Generates and scores CSS/XPath selectors (internal only — used for duplicate detection); WeakMap cache | `src/content/selector.js` |
| `FieldNameResolver` | Resolves a human-readable name for a DOM element via 10 ordered strategies (buttons and links use their own order) | `src/content/field-name-resolver.js` |
| `Redactor` | Detects sensitive fields and masks PII before recording | `src/content/redactor.js` |
| `RecordingStateManager` | In-memory state machine for recording lifecycle with step sequencing lock | `background.js` (local class) |
| `Utils` | Shared helpers available as ES module export and `window.TestSnapperUtils` | `src/core/utils.js` |
| `ImageProcessor` | Compresses screenshots using OffscreenCanvas (service worker) or DOM canvas (window) | `src/core/image-processor.js` |
| `compress` / `decompress` | GZIP compress/decompress step arrays; auto-detects `COMPRESSED::GZIP::` prefix | `src/core/compression.js` |
| `QuotaMonitor` | Fires listeners at 80% (warning) and 95% (error) of `chrome.storage.local` usage | `src/core/quota-monitor.js` |
| `FileSync` | File System Access API wrapper — window contexts only, never import in `background.js` | `src/core/file-sync.js` |
| `Logger` | Configurable log levels with `[TestSnapper]` prefix; silences debug/info in production | `src/core/logger.js` |

### Chrome Runtime Message API

Every handler replies `{ success: true, … }` or `{ success: false, error }`. The most used ones:

| Action (to the background) | Sent by | Does |
|--------|---------|------|
| `startRecording` / `pauseRecording` / `resumeRecording` / `stopRecording` | Popup, floating panel | Recording lifecycle (keyboard shortcuts are handled in the worker directly) |
| `getState` | Popup, content scripts | Current state, session and step count |
| `addStep` | Content scripts | Dedup, sequence, sanitise and store one step |
| `captureScreenshot` | Popup, floating panel | One screenshot step (skipped while a sensitive field is focused) |
| `getAllSessions` / `getSession` / `getSessionSteps` | Popup, review page | Read sessions and steps |
| `updateAllSteps` / `updateSessionName` / `deleteSession` / `clearAllSessions` | Review page, popup | Write back edits |
| `getSettings` / `saveSettings` | Popup | Settings (validated on save and load) |
| `getStorageUsage`, `exportAllData` / `importAllData` | Popup | Storage breakdown, backup and restore |

**Background → extension pages (broadcast, no reply):** `sessionDataChanged`, `sessionNameUpdated`,
`storageQuotaWarning`, `storageFull`, `flushRecordingBuffer`.

Exports run inside the popup or review page — there is no export message. The complete list, including
the messages sent to content scripts, is in [DEVELOPER_GUIDE.md §7](DEVELOPER_GUIDE.md#7-messages).

---

## Domain Concepts

| Concept | What it is | Where in code | Relationships |
|---------|-----------|---------------|---------------|
| Session | A single recorded test run with metadata (URL, viewport, timestamps) | `testsnapper_sessions` key in `src/core/storage.js` | Has many Steps, has many Assets |
| Step | A single recorded user action (click, type, select, screenshot, navigate) | `testsnapper_steps_{sessionId}` in storage | Belongs to a Session; may have Assets |
| Asset | A screenshot stored as a `dataUrl` string tied to a Step | `testsnapper_assetIndex_{sessionId}` (ids) + one `testsnapper_asset_{sessionId}_{assetId}` key each | Belongs to a Step — linked by `stepId` |
| Selector | `{ primary, alternatives[], all[], element: {tag, text, role, path} }` for locating a DOM element | `src/content/selector.js` | Used in Steps; `selector.css` is the primary locator |
| FieldName | Human-readable label for the interacted element (e.g. "Email Address") | Resolved by `FieldNameResolver` | Stored on Step as `step.fieldName` |
| Recording State | Lifecycle of a recording: idle → recording → paused → idle (or exporting) | `RecordingStateManager` in `background.js` | Controls badge, content script notifications, `activeRecording` persistence |
| Active Recording | Persisted snapshot of in-progress recording for crash recovery | `chrome.storage.local` key `'activeRecording'` | Written after every state change; read on service worker startup |
| Pending Flush | List of sessionIds recorded but not yet flushed to the sync folder | `chrome.storage.local` key `testsnapper_pending_index`; `src/core/flush-utils.js` | Written on stop; consumed by popup/review to trigger the FileSync flush |
| Modal Queue | Serialized queue of field-name entry dialogs injected into the page | `modalQueue` in `content.js` | Prevents race condition when multiple interactions need manual field name entry |
| Duplicate Detection | Two layers, both at capture time — the content script (same element within 300/800 ms) and the background (same as the last stored step; repeated clicks only within 500 ms) | `isDuplicateInteraction` in `content.js`; `_isConsecutiveDuplicate` in `recorder-utils.js` | `screenshot` and `navigate` actions are never deduplicated |
| Sequence | Monotonically increasing integer assigned to each step under a `sequenceLock` | `stateManager.stepSequence` in `background.js` | Used to re-sort steps after storage round-trips |

---

## Key Dependencies

| Package | Purpose |
|---------|---------|
| `webpack 5` + `babel-loader` | Bundles `background.js` so the service worker can use ES `import`. Only background is bundled; all other files are copied verbatim to `dist/`. |
| `copy-webpack-plugin` | Copies `src/content/`, `src/ui/`, `src/core/`, `src/assets/` and `libs/` into `dist/` unchanged, and writes `package.json`'s version into `dist/manifest.json`. |
| `cross-env` | Makes `NODE_ENV=production` work on Windows, macOS, and Linux in npm scripts. |
| `libs/docx.min.js` (vendored) | Generates `.docx` files in the browser. Must be local — extension CSP blocks CDN scripts. Downloaded via `npm run setup-libs`. |
| `libs/jspdf.umd.min.js` (vendored) | Generates PDF files in the browser. Same CSP constraint. |
| `vitest` + `jsdom` | Unit tests for the core modules, content scripts, background worker and popup, with `chrome.*` mocked in memory. |
| `fake-indexeddb` | IndexedDB for unit tests (folder-sync handles are kept there). |
| `@playwright/test` | End-to-end tests against the real extension in Chrome. |

---

## Common Pitfalls

1. **Using `let` or `const` at the top level of content scripts causes a silent SyntaxError on re-injection.** Content scripts can be injected multiple times. Always use `var` for top-level declarations in `src/content/`.

2. **Only call the pure helpers of `utils.js` from `background.js`.** `dom-utils.js` was merged into `utils.js` (FUNC-021), so it now holds both pure helpers (`generateUUID`, `escapeHtml`, `blobToDataURL`, `truncate`) and the DOM helper `showMessage`. Importing it in the service worker is fine; calling a DOM helper there throws, because `document` does not exist.

3. **Screenshot assets must be stored as `dataUrl` strings, never as `Blob` objects.** `Blob` objects do not survive `chrome.storage.local` JSON serialization — they come back as `{}`. Always write `{ dataUrl: '...' }` to storage.

4. **Never store a regex with the `/g` flag on an instance property.** In `src/content/redactor.js`, PII patterns are stored without `/g`. Use `new RegExp(pattern.source, 'g')` inline — storing `/g` on a reused regex causes `lastIndex` to advance, producing false negatives on every second call.

5. **There is no CDN fallback for the DOCX and PDF libraries.** Extension pages may only run their own scripts, and the extension makes no network requests. If `libs/docx.min.js` is missing from `dist/libs/`, Word export degrades to a basic HTML `.doc` (with a warning); if `jspdf.umd.min.js` is missing, PDF export fails. Run `npm run setup-libs` before building.

6. **Content scripts load in order and `content.js` must come last.** The order lives in `CONTENT_SCRIPT_FILES` in `background.js` (used for both registration and injection — the manifest has no `content_scripts`): `logger.js` → `selector.js` → `field-name-resolver.js` → `redactor.js` → `content.js`. `content.js` calls `new window.SelectorEngine()` etc. in `initModules()`, so a new dependency goes before it in that list.

7. **The extension loads from `dist/`, not `src/`.** Editing files in `src/` has no effect until you rebuild. Run `npm run dev` for watch mode or `npm run build:dev` for a one-off dev build.

8. **Never call `new StorageManager()` outside of `storage.js`.** Use the exported `storageManager` singleton in `background.js`, or `FSStorageManager` in popup/review page.

9. **Duplicate detection happens at capture time, in two layers.** `isDuplicateInteraction` in `content.js` drops the same event on the same element within a short window (300ms for clicks, 800ms for typing); `_isConsecutiveDuplicate` in `src/core/recorder-utils.js`, called from `background.js`, compares against the last stored step — repeated identical clicks count as duplicates only within `CLICK_REPEAT_WINDOW_MS` (500ms).

10. **Theme state uses `document.body.dataset.theme`, not `classList`.** Checking `classList.contains('dark-mode')` will produce invisible UI bugs. The canonical check is `document.body.dataset.theme === 'dark'`.

---

## Recommended Reading Order

| # | File | Why read it |
|---|------|-------------|
| 1 | `manifest.json` | Permissions, optional `webRequest`, CSP and shortcuts — explains why many patterns exist |
| 2 | `src/background/background.js` | The "brain" — all recording orchestration, every message handler, session recovery |
| 3 | `src/content/content.js` | Most complex content script — event capture, modal queue, floating panel; demonstrates `var` and `window.*` patterns |
| 4 | `src/core/storage.js` | Split-key storage: each write touches one session's steps or one screenshot instead of rewriting everything |
| 5 | `src/core/fs-storage.js` | Storage proxy used by popup and review page — the "storage bridge" |
| 6 | `src/core/file-sync.js` | File System Access API wrapper; explains the dual-storage design (chrome.storage.local during recording, disk after stop) |
| 7 | `src/core/export-service.js` | Export orchestration across 5 formats; contains the `asset.dataUrl` vs `asset.blob` fix |
| 8 | `src/content/selector.js` | Selector engine with strategy scoring (ID=95, data-testid=90, absolute XPath=10) |
| 9 | `src/content/field-name-resolver.js` | 10-strategy field name extractor; proximity scoring via `getBoundingClientRect` |
| 10 | `webpack.config.js` | Why only `background.js` is bundled; how `CopyPlugin` keeps `dist/` in sync with `src/` |
