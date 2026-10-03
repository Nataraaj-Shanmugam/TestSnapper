# TestSnapper Developer Guide

How the extension is put together, how a recording flows through it, and how to change it safely.
For a first-day walkthrough see [onboard.md](onboard.md); for user-facing behaviour see
[README.md](README.md).

---

## 1. Layout

```
src/background/background.js   Service worker — the only owner of recording state
src/content/*.js               Classic scripts, registered only while recording (all frames)
src/core/*.js                  ES modules shared by the worker and the extension pages
src/ui/popup/                  Toolbar popup (ES module page)
src/ui/review/                 Review & export page (ES module page)
src/ui/theme.js, theme-init.js Shared light/dark theme
libs/                          Vendored docx.min.js and jspdf.umd.min.js
tests/                         Vitest unit tests; tests/e2e = Playwright against dist/
```

Only `background.js` is bundled by Webpack. Everything else is copied to `dist/` unchanged by
CopyPlugin, so extension pages import `src/core/*.js` directly. There is no `content_scripts` entry
in `manifest.json`: the recorder files are listed once, in `CONTENT_SCRIPT_FILES` in
`background.js`, and load in that order — `logger.js → selector.js → field-name-resolver.js →
redactor.js → content.js`. `content.js` must stay last.

### Constraints that shape the code

| Where | Constraint | Consequence |
|---|---|---|
| Content scripts | Can be injected more than once into the same frame (registration + explicit injection at start) | Top-level `var`, class definitions wrapped in `if (!window.X)`, `__testSnapperInitialized` / `__testSnapperListenerBound` guards |
| Service worker | No `document`, `window`, `FileReader` or DOM canvas; can be killed at any time | State is persisted on every change (`activeRecording` key) and restored on wake; images use `OffscreenCanvas` |
| Extension pages | CSP `script-src 'self'`, no remote code | Libraries are vendored in `libs/` and loaded with `chrome.runtime.getURL()` |
| Everywhere | No network egress | No web fonts, analytics or CDN fallbacks |

---

## 2. A recording, end to end

```
Popup ──startRecording──▶ Background ──startRecording──▶ Content script (recorded tab, all frames)
                             ▲                               │ click / input / change / submit / keydown
                             │◀──────────── addStep ─────────┘
                             │  dedup → sequence → sanitise → storage.addStep
Popup ──stopRecording──▶ Background ──flushPendingInputs──▶ Content (commits debounced typing)
                             │──stopRecording──▶ Content (tears down listeners, panel, timers)
                             └── opens review page
```

### Start
`startRecording` (popup → background) creates a session (`StorageManager.createSession`), stores
`{ sessionId, tabId, state }` in the `StateManager`, persists it as `activeRecording`, sets the
badge, registers the recorder content scripts (`registerRecorderScripts`, id
`testsnapper-recorder`, all frames, persisted across restarts), injects them into the recorded tab's
frames with `chrome.scripting.executeScript`, optionally attaches API capture, and messages the tab.
There is no static `content_scripts` entry: pages get the recorder only while a recording runs, and
`clearActiveRecording()` unregisters it whenever the recording ends (stop, failed start, failed
recovery). On page load a content script reads `activeRecording` from storage and only messages
the worker when it exists, so idle browsing never wakes the service worker.

### Capture (content.js)
Listeners are attached with `{ capture: true, signal }` so an `AbortController` removes them all on
stop:

| Event | Handler | Records |
|---|---|---|
| `click` | `handleClick` | `click` — skips inputs whose `change` will be recorded |
| `input` | `handleInput` | debounced 800ms per element, then `commitInput` → `type` |
| `change` | `handleChange` | `select`, `check`, `uncheck` (radios and checkboxes) |
| `submit` | `handleSubmit` | `submit` |
| `keydown` | `handleKeydown` | Enter outside a form (commits pending text first) and Escape → `keypress` |
| `contextmenu` | `handleContextMenu` | `rightclick` |
| `dragstart` / `drop` | `handleDragStart` / `handleDrop` | `drag` — source and drop target in one step |

Navigation is detected by polling `location.href` (SPAs included) and recorded as `navigate`.

For each event the content script:
1. resolves a field name with `FieldNameResolver` (strategies, in order: explicit `<label>`, ARIA,
   placeholder, form-group label, meaningful attributes, button context, element text, nearby text,
   shadow-DOM labels, frame context). A `null` verdict means "no reliable name" and opens the
   field-name prompt; *Name later* keeps the step as "Unnamed field" with `needsName: true`;
2. generates selectors with `SelectorEngine` (used for duplicate detection; never shown or exported);
3. masks the value with `Redactor.maskValue` (see §4);
4. sends `addStep` and, for `type`, awaits the reply so ordering is guaranteed.

### addStep (background)
1. Rejects steps from any tab other than the recorded one (`Wrong tab`).
2. Drops consecutive duplicates (`recorder-utils._isConsecutiveDuplicate`), unless *Smart Duplicate
   Detection* is off. Repeated identical clicks count as duplicates only within
   `CLICK_REPEAT_WINDOW_MS` (500ms).
3. Assigns `id`, `sessionId`, `sequence` and (if enabled) `timestamp`.
4. Runs `sanitizeStepForStorage` — URL token stripping and the PII backstop from `privacy-utils.js`.
5. Writes the step, updates the session, persists `activeRecording`.

### Screenshots
`captureScreenshot(tabId, isManual, trigger)` in the worker: rate-limited to one per second unless
manual; skipped when a sensitive field is focused in any frame (`isSensitiveFieldFocused` reads
`testSnapperFocusState()` from every frame with `chrome.scripting.executeScript({ allFrames })` —
the frame that has focus decides, so card forms in iframes count); hides TestSnapper's own UI with
`beforeScreenshot` and always restores it with `afterScreenshot`, even when the capture fails; calls
`chrome.tabs.captureVisibleTab` in the chosen format; stores a `screenshot` step plus an asset.

### Stop
`stopRecording` first asks the tab to `flushPendingInputs` (bounded to 1.5s) so text typed inside the
debounce window is kept, re-checks that another stop didn't win meanwhile, then stamps `endTime`,
clears state and badge, stops API capture, tells the content script to tear down, applies
*Keep recordings after stopping*, and opens the review page.

### Recovery
On worker start, `activeRecording` is read back. If the tab still exists the worker pings it,
re-injects the recorder if nothing answers, and sends `restoreRecording`; otherwise the session is marked `incomplete: true` (shown as *Ended
unexpectedly*) and a notification is raised.

---

## 3. Data model

### Storage keys (`chrome.storage.local`)

| Key | Contents |
|---|---|
| `testsnapper_sessions` | Array of session metadata |
| `testsnapper_steps_{sessionId}` | Steps for one session, GZIP-compressed |
| `testsnapper_assetIndex_{sessionId}` | Asset ids for the session |
| `testsnapper_asset_{sessionId}_{assetId}` | One screenshot (data URL) |
| `testsnapper_meta` | Schema version, last orphan-cleanup time |
| `testsnapper_pending_index` | Sessions not yet flushed to the sync folder |
| `testsnapper_export_config`, `testsnapper_view` | Review-page preferences |
| `testsnapper_filesync` | Folder-sync state |
| `settings`, `activeRecording` | Settings; live recording state for recovery |
| `testsnapper_panel_position` | Where the user dragged the floating panel |

Legacy keys (`testsnapper_data`, `testsnapper_assets_{id}`) are migrated on first read by
`SchemaMigrator` and `StorageManager`. The migrator also strips pre-1.1.8 `"[INCOMPLETE] "` name
prefixes on every init.

### Session
```js
{
  sessionId, sessionName, author, createdAt, startTime, endTime,
  tabId,
  env: { url, title, ua, viewport: { width, height } },
  stepCount,
  incomplete,                   // true when recording ended without a clean stop
  testCaseId, buildVersion, testEnvironment, ticketRef   // optional report fields (review page)
}
```

### Step
```js
{
  id, sessionId, sequence, timestamp,
  action,        // click | rightclick | drag | type | select | check | uncheck | submit | keypress
                 // | navigate | screenshot | apicall | custom
  fieldName, targetLabel, value, url,
  selector,      // internal only — stripped from JSON export, never shown
  isSensitive, needsName, isManual,
  hasScreenshot, screenshotTrigger,   // screenshot steps: manual | auto | navigation
  apiStatus,                          // apicall steps (value holds the HTTP method)
  verdict, actualResult               // 'pass' | 'fail' | unset; note shown for failures
}
```

### Folder sync (optional)
`FSStorageManager` (`fs-storage.js`) wraps `StorageManager` in a Proxy. In the worker it is a
pass-through. In extension pages it reads a session from the chosen folder (via `FileSync`, the File
System Access API wrapper) unless the session is still in `testsnapper_pending_index`, in which case
`chrome.storage` is authoritative. `flush-utils.js` owns that index.

---

## 4. Privacy layers

1. **In the page** — `Redactor.shouldIgnoreField(element)` treats a field as sensitive by
   `type=password`, `data-sensitive`, standard `autocomplete` tokens (`cc-*`, `*-password`,
   `one-time-code`, `bday*`), birth-date `type=date` inputs, and name/id/placeholder/label patterns.
   Sensitive fields become `••••••••`. Every other value still goes through the pattern masks
   (Luhn-checked cards, SSN, phone, email, dates, and 9-digit numbers in bank fields).
2. **In the worker** — `sanitizeStepForStorage` re-applies `maskGenericPII` and `sanitizeUrl` to
   every step before storage, so a content-script bug can't write clear text.
3. **Screenshots** are skipped while a sensitive field is focused. Otherwise `beforeScreenshot`
   runs `coverSensitiveFields()` in every frame (setting `hideSensitiveInScreenshots`, default
   on): fixed-position black boxes over each visible field `shouldIgnoreField()` flags that holds a
   value; `afterScreenshot` removes them. Text outside form fields is not detected — the review
   page's *Hide an area* tool (`storage.replaceAsset`) burns user-drawn boxes into the image.
4. **Names and addresses** (`Redactor._isPersonalField`) are masked only when
   `maskPersonalData` is on.

Keep `redactor.js` and `privacy-utils.js` in step when adding patterns.

---

## 5. Export (`export-service.js`)

The popup and the review page each create their own `ExportService`; the worker has no export path.

`exportSession(sessionId, format, onProgress, options)`:
1. loads the session, steps and asset index (documents are built 50 steps at a time);
2. resolves image options from *Export Image Quality* and the screenshot count (more than 25
   screenshots → JPEG 1280×720 cap), then applies the review page's size cap (800/400px);
3. builds the document — `_exportDOCX` (docx library, or a basic HTML `.doc` if the library fails to
   load), `_exportPDF` (jsPDF), `_exportCSV`, `_exportJSON`, `_exportMarkdown`;
4. returns `{ content | blob, filename, mimeType }` — `application/msword` means the `.doc` fallback
   was used, and the popup and review page both warn about it.

`cancelExport(sessionId)` stops between chunks; callers must call `resetCancellation(sessionId)`
afterwards. Step numbers come from `step.sequence` in every format, so omitted steps leave gaps rather
than renumbering. CSV cells are protected against formula injection; Markdown values are escaped.

---

## 6. UI pages

- **Popup** (`popup.js`) — Recording, Export and Settings tabs. Gets live state with `getState`
  (other tabs get `idle`). Settings are validated against `SETTINGS_SCHEMA` on import.
- **Review** (`review-standalone.js`) — renders every step card once; search and filters toggle
  `.is-filtered-out` rather than re-rendering, and move-button state is recomputed against the visible
  cards. Every mutation calls `saveToHistory()` for undo/redo, then `updateAllSteps`.
- **Theme** — `theme-init.js` sets `data-theme` before first paint; `theme.js` handles the toggle.
  State lives in `document.body.dataset.theme`, with `light-mode` / `dark-mode` classes kept in sync.

Accessibility rules the pages follow: dialogs are `inert`-isolated and focus their first control on
open; errors and warnings persist and are announced through `#a11yAlerts`; colour pairs are checked
for WCAG AA in both themes. Green is reserved for the live *Recording* indicator.

---

## 7. Messages

**To the background** (`chrome.runtime.sendMessage`): `startRecording`, `pauseRecording`,
`resumeRecording`, `stopRecording`, `getState`, `addStep`, `captureScreenshot`, `getSettings`,
`saveSettings`, `getAllSessions`, `getSession`, `getSessionSteps`, `updateAllSteps`,
`updateSessionName`, `deleteSession`, `clearAllSessions`, `getStorageUsage`, `exportAllData`,
`importAllData`, `getBufferedSession`, `getPendingFlush`, `clearBuffer`, `getFrameLabel`.

**To content scripts** (`chrome.tabs.sendMessage`): `startRecording`, `restoreRecording`,
`pauseRecording`, `resumeRecording`, `stopRecording`, `flushPendingInputs`, `beforeScreenshot`,
`afterScreenshot`, `isSensitiveFieldActive`, `screenshotBlockedSensitive`, `screenshotRateLimited`,
`storageFull`, `getIframeLabel`, `ping`.

**Broadcasts to extension pages** (no reply expected): `sessionDataChanged`, `sessionNameUpdated`,
`storageQuotaWarning`, `storageFull`, `flushRecordingBuffer`.

Content-script senders are always identified by `sender.tab.id`; a `tabId` in the message is honoured
only from the extension's own pages.

---

## 8. Build and test

```bash
npm run setup          # first time: install, download libs, build
npm run build          # production build → dist/
npm run dev            # watch
npm test               # Vitest unit tests
npm run test:e2e       # Playwright: launches Chromium with dist/ loaded (build first)
```

- Unit tests run in jsdom against `tests/helpers/chrome-mock.js`, an in-memory `chrome.*` (storage,
  tabs, scripting, runtime messaging). It loads `background.js`, the content scripts and `popup.js`
  for real, so message handlers are tested end to end without a browser.
- E2E tests drive the real extension on routed pages (`http://testsnapper-e2e.test/...`) and read
  steps back through the background — see `tests/e2e/defect-regressions.spec.js` for the pattern.
- New behaviour gets a test that fails without the change.

### Releasing
1. Bump `version` in `package.json` — the build writes it into `dist/manifest.json` — and keep
   `manifest.json` matching.
2. `npm run clean && npm run build`, then `npm test` and `npm run test:e2e`.
3. `release/create-release-zip.sh` (or `.bat`) → upload the zip in the Chrome Web Store dashboard.
4. Store images and listing text: `release/store-assets/`. Full checklist: [RELEASE_GUIDE.md](RELEASE_GUIDE.md).

---

## 9. Conventions

- Logging goes through `Logger` (`src/core/logger.js`, or `window.Logger` in content scripts) — no
  raw `console.*` in shipped code.
- Comments explain *why*; tag fixes with their finding id (e.g. `// Q-2:`) so history is traceable.
- Branches: `fix/…` or a feature prefix off `master`; version branches are named `V1.1.x`.
- Never commit `node_modules/`, `dist/` or release zips.
