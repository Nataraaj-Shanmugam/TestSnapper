# TestSnapper Developer Guide

The technical reference: how the code is laid out, how a recording flows through it, and the rules
that keep it working. New here? Start with [onboard.md](onboard.md).

## 1. Layout

```
src/background/background.js   Service worker — the only owner of recording state
src/content/                   Recorder, attached to pages only while recording (all frames)
  logger.js                    window.Logger
  selector.js                  Selector engine (internal only — dedup, never shown or exported)
  locator-checker.js           Capture locators (1.1.11): builds and live-checks step.locators
  field-name-resolver.js       Readable field names: ordered strategies (form fields by label,
                               buttons and links by their own text); form submits (resolveForm)
  typed-text.js                What the user typed in a rich-text editor, from their own input events
  redactor.js                  Sensitive-field detection, value masks, screenshot covers
  content.js                   Event capture, floating panel, field-name prompt
src/core/                      ES modules shared by the worker and the extension pages
  storage.js                   StorageManager: split keys, batching, quota, migration hook
  fs-storage.js, file-sync.js  Optional "save to a folder" (Proxy + File System Access API)
  flush-utils.js               Which sessions still need flushing to the folder
  export-service.js            DOCX / PDF / CSV / JSON / Markdown
  image-processor.js           Compression, PNG/JPEG choice
  privacy-utils.js             Worker-side masking backstop, URL sanitising (`data:` addresses: kind only)
  recorder-utils.js            Duplicate detection, API-call filter, settings validation
  storage-keys.js              Every storage key name
  compression.js, logger.js, utils.js, quota-monitor.js, schema-migrator.js, orphan-cleaner.js
src/ui/popup/, src/ui/review/  Extension pages (ES modules)
src/ui/theme.js, theme-init.js Light/dark theme
libs/                          Vendored docx and jsPDF (see libs/README.md)
scripts/                       download-libs, build-icons, store-assets, capture-site-screens
tests/                         Vitest unit tests; tests/e2e = Playwright
```

**Build:** Webpack bundles only `background.js`. Everything else is copied to `dist/` unchanged.
The version comes from `package.json`.

**Content scripts:** `manifest.json` has no `content_scripts` entry. The recorder files are listed
once, in `CONTENT_SCRIPT_FILES` in `background.js`, in load order. `content.js` must stay last.

### Constraints

| Where | Constraint | So the code… |
|---|---|---|
| Content scripts | Can be injected twice into one frame | Uses top-level `var`, `if (!window.X)` around classes, init guards |
| Service worker | No DOM; can be killed at any time | Persists `activeRecording` on every change; uses `OffscreenCanvas` |
| Extension pages | CSP `script-src 'self'`, `connect-src 'self'`, `img-src 'self' data: blob:` (T-79: no network) | Loads vendored libraries with `chrome.runtime.getURL()` |
| Everywhere | No network requests | Has no web fonts, analytics or CDN fallbacks |

## 2. A recording, end to end

```
Popup ──startRecording──▶ Background ──startRecording──▶ Content script (recorded tab, all frames)
                             ▲                               │ DOM events
                             │◀──────────── addStep ─────────┘
                             │  dedup → sequence → sanitise → store
Popup ──stopRecording───▶ Background ──flushPendingInputs──▶ Content (commits pending typing)
                             │──stopRecording──▶ Content (removes listeners, panel, timers)
                             └── opens the review page
```

### Start
1. Create the session and persist `{ sessionId, tabId, state }` as `activeRecording`.
2. Register the recorder (`registerRecorderScripts`, all frames) and inject it into the open tab.
   `matchOriginAsFallback` adds frames without an address of their own (`about:blank`, `srcdoc`,
   `blob:`, `data:`). Chrome before 119 refuses the option, so it is then registered without it.
3. Attach API capture if it's on, then message the tab.

`clearActiveRecording()` unregisters the recorder whenever a recording ends: on stop, on a failed
start and on a failed recovery. Idle browsing never runs TestSnapper code.

### Capture (`content.js`)
Listeners use `{ capture: true, signal }`; one `AbortController` removes them all.

| Event | Records |
|---|---|
| `click` | `click` (skipped for inputs whose `change` is recorded) |
| `input` | `type`, after 800 ms without typing |
| `change` | `select`, `check` (value `checked` / `unchecked`), `select_radio` |
| `keydown` | `keypress` for Enter in a single-line field (pending text first) and Escape |
| `submit` | `submit`, only when no recorded click or Enter triggered it; named after the button that sent it, then the form's own name, else "Form" |
| `contextmenu` | `rightclick` |
| `dragstart` + `drop` | `drag`, with source and target in one step |
| `location.href` poll | `navigate` (SPAs included) |

For each event the content script:

1. Names the field with `FieldNameResolver`. No reliable name → the prompt; *Name later* keeps
   "Unnamed field" with `needsName: true`.
2. Masks the value with `Redactor`.
3. Sends `addStep`. The worker stores steps one at a time, in arrival order.

Rules that keep the steps honest:

- **A field's text is recorded once.** `recordedValues` holds the text last recorded for each
  field. A later `change` (Chrome fires one on blur and on Enter) with the same text adds
  nothing. Text typed while paused becomes the baseline, so it is never recorded.
- **Enter sends its steps synchronously.** It commits the pending text with no prompt and no
  await, then records `Press Enter`, before the page can navigate. In a form, Chrome's
  synthetic click on the submit button and the submit event that follow belong to that step.
- **A click that may navigate doesn't prompt.** A link or submit button with no name is kept as
  "Unnamed field", because the page would unload while the prompt waited.
- **Some events don't prompt at all.** A text field's `change` fires on the mousedown of the
  next click, and an overlay there would swallow that click. The step is kept as "Unnamed
  field" instead.
- **The floating panel is invisible to the page.** A window-level capture listener stops every
  pointer, mouse and click event aimed at the panel before page listeners run, cancels the
  mousedown (focus stays put), and runs the panel's buttons and drag itself. Otherwise its
  Screenshot button closed the very dropdown being captured.
- **Some clicks aren't steps.** A click on a `<label>` is passed on to its control, which is
  recorded. A click on plain content with nothing to name it by is empty space.

### `addStep` (background)
1. Rejects steps from any other tab.
2. Drops consecutive duplicates (`_isConsecutiveDuplicate`). Identical clicks count as duplicates
   only within 60 ms (a double-fired event); a checkbox with a new value is a new step.
3. Assigns `id`, `sequence`, and `timestamp` (if *Include Timestamps* is on).
4. Runs `sanitizeStepForStorage` (privacy backstop), stores the step and persists
   `activeRecording`.

### Locator capture (1.1.11)
With *Capture locators* on (`settings.captureLocators`, off by default), `attachLocators()` in
`content.js` runs `LocatorChecker.collect()` for the element of each click, right-click, type,
select, check, Enter, Escape, drag and submit step. Rules:

- **Before the first `await`.** The listeners are capture-phase on `document`, so the check sees
  the element before the page's own handlers run and before a link is followed. A click inside
  a web component points the locators at the nearest interactive ancestor across shadow roots
  (`locatorTarget`); the step itself is recorded as before.
- **Candidates**, best first, at most four: test id, ID, name, aria-label, placeholder, link text,
  `normalize-space(.)` text XPath, attribute CSS, stable classes, heading-scoped text XPath, CSS
  anchored on a stable-ID ancestor, then a positional path. Each records its match count; only
  locators matching exactly the acted-on element are kept, unless none does. Both forms are
  checked: Selenium's `By` lookup, and Playwright's, whose CSS engine pierces open shadow roots
  (so a value must be unique across the page, or under the last shadow host). Link text's
  Playwright form is the equivalent XPath, since `getByRole`'s accessible name can differ.
- **Live check.** `npm run test:live` (after `npm run build`) records on real public sites and a
  complex fixture, and resolves every saved locator in both forms, then again after a reload. The
  "Locator live check" workflow runs it on the locator branch; results go to `live-results/`.
- **Confidence** starts from the kind (test id 95 … positional 25) and loses points for a
  generated-looking ID, digits in text, length, a disabled or hidden element. 70 and up is
  Verified. Matching several elements caps it at 20, a missing frame path at 50.
- **Generated IDs.** Every form of React's `useId` (`:r1a:`, `«r1a»`, `_r_1a_`, and the `R…` ones
  from server rendering), common framework counters and random tails that mix letters and digits
  are flagged and never used as an anchor. Limit: a random tail of letters only (`btn-jzirwf`),
  or of letters then digits (`btn-h28905`), can't be told from a word or a numbered name, so it can
  still read Verified and be gone after a reload.
- **Element gone.** An element no longer on the page gets status none. Typing is saved 800 ms after
  the last key, so the field is checked at the first key of a burst and that check is used when the
  page has replaced the field by then.
- **Form controls named like DOM properties** (`children`, `id`) hide those properties on their
  form, so the checker reads them through the prototype getters (`childrenOf`, `idOf`, ...).
- **Drag steps** are read at `dragstart`, before a sortable list moves the item; the drop target's
  locators are in `locators.drop`, in the same shape.
- **Budget** 8 ms, checked before each candidate; the positional fallback always runs.
- **Shadow DOM and frames.** Uniqueness is checked in `element.getRootNode()`; the host chain goes in
  `shadow`, and only CSS is used there. A step inside an iframe gets the frame's own locator from the
  top frame through the `getFrameLabel` relay (one level). In a nested, unmatched or ambiguous frame
  the locators are Weak and flagged `frame-path-missing`, and the review page and exports say so.
- **Privacy.** A sensitive field (`Redactor.shouldIgnoreField`) gets test id, ID and name locators
  only. A candidate whose text `Redactor.maskValue` would change is dropped, and so is one with an
  address (`href`, `src`, or a URL in text) that holds a secret parameter, a `user:password@` or a
  long opaque token, by the rules of `sanitizeUrl` and `maskUrlPath`; escaped and URL-encoded forms
  are checked too. That includes a readable slug of 20 or more characters with a digit in it. Frame,
  shadow host and anchor locators fall back to the next safe one. The worker repeats all this
  with `maskGenericPII` in `sanitizeLocators()` (`src/core/locator-utils.js`), validates the shape,
  and deletes `locators` when the setting is off. Backups strip them (`stripStepForBackup`).
- **Exports.** Word, PDF, Markdown and the review page use `locatorLines()`; CSV adds nine columns
  only when a step has locators; JSON keeps the object. The shape is documented at the top of
  `locator-utils.js`.

### Screenshots
- Rate-limited to one per second; manual shots bypass this.
- Skipped while a sensitive field has focus in any frame (`isSensitiveFieldFocused`).
- `beforeScreenshot` hides TestSnapper's UI and covers sensitive fields.
  `afterScreenshot` always restores the page, even when the capture fails.

### API calls (`ApiCapture`, background)
- Attached on start and resume only when *API Call Capture* is on: `webRequest.onCompleted` and
  `onErrorOccurred`, filtered to `xmlhttprequest` on the recorded tab. Detached on pause and stop.
- *All requests* records every call; *Failed requests only* records HTTP status ≥ 400 and network
  errors (`apiStatus: 'failed'`). The rule is `shouldRecordRequest` in `recorder-utils.js`.
- A step is `apicall`, described as `POST https://host/path → 500`: method, URL without its query,
  status. Tokens are stripped from the stored URL; bodies are never read.
- `webRequest` is a regular permission (T-57). As an optional one, granted when the setting was
  turned on, Chrome delivered no events until the browser restarted, so nothing was recorded.
- The listeners live only as long as the worker. The recorder's 15 s session check keeps it awake
  while recording, and if it restarts anyway, recovery re-attaches them (P1-7).

### Pause and Stop
Both first commit pending typing (`flushPendingInputs`, max 1.5 s), while `addStep` still accepts
it. The flush also answers an open naming prompt, and any queued behind it, with *Name later*, so
those steps are saved as "Unnamed field" rather than lost. Stop then:

1. Stamps `endTime`.
2. Clears state and badge, stops API capture, tears down the content script.
3. Applies *Keep recordings after stopping*, then opens the review page.

### Recovery
On worker start, `activeRecording` is read back:
- **Tab still open:** ping it, re-inject the recorder if nothing answers, then send
  `restoreRecording`.
- **Tab gone:** mark the session `incomplete` (*Ended unexpectedly*) and show a notification.

## 3. Data

### Storage keys (`chrome.storage.local`)

| Key | Contents |
|---|---|
| `testsnapper_sessions` | All session metadata |
| `testsnapper_steps_{sessionId}` | One session's steps, GZIP-compressed |
| `testsnapper_assetIndex_{sessionId}` | Screenshot ids for the session |
| `testsnapper_asset_{sessionId}_{assetId}` | One screenshot (data URL) |
| `testsnapper_meta` | Schema version, last orphan cleanup |
| `testsnapper_pending_index` | Sessions not yet flushed to the folder |
| `testsnapper_export_config`, `testsnapper_view` | Review-page preferences |
| `testsnapper_filesync`, `testsnapper_panel_position` | Folder state; floating-panel position |
| `settings`, `activeRecording` | Settings; the live recording, for recovery |

`SchemaMigrator` migrates the legacy keys (`testsnapper_data`, `testsnapper_assets_{id}`) on
first read.

### Session and step

```js
// Session
{ sessionId, sessionName, author, createdAt, startTime, endTime, tabId,
  env: { url, title, ua, viewport }, stepCount,
  incomplete,                                        // recording ended without a clean stop
  testCaseId, buildVersion, testEnvironment, ticketRef }

// Step
{ id, sessionId, sequence, timestamp,
  action,     // click rightclick drag type select check uncheck submit keypress
              // navigate screenshot apicall custom
  fieldName, targetLabel, value, url,
  selector,   // internal only — never shown, stripped from JSON export
  locators,   // only with Capture locators on — see "Locator capture" below
  isSensitive, needsName, isManual,
  hasScreenshot, screenshotTrigger,                  // manual | auto | navigation
  apiStatus,                                         // apicall: value holds the method
  verdict, actualResult }                            // 'pass' | 'fail' | unset
```

### Folder sync
`FSStorageManager` wraps `StorageManager` in a Proxy. In the worker it passes straight through.
In the extension pages it reads from the chosen folder, unless the session is still in
`testsnapper_pending_index`. Until it has been flushed, `chrome.storage` is the source of truth.

## 4. Privacy

Three layers, in order:

1. **In the page.** `Redactor.shouldIgnoreField` marks a field sensitive based on:
   - its type (`password`) or a `data-sensitive` attribute;
   - its `autocomplete` value;
   - its name, id, placeholder or label.

   A sensitive field's value is saved as `••••••••`. Every other value goes through the masks below.
2. **In the worker.** `sanitizeStepForStorage` applies the same masks again before storage, so a
   content-script bug can't write clear text.
3. **In screenshots.** Capture is skipped while a sensitive field has focus. Otherwise
   `coverSensitiveFields()` puts black boxes over filled sensitive fields in every frame
   (`hideSensitiveInScreenshots`, on by default). *Hide an area* burns boxes the user draws into the
   image (`storage.replaceAsset`).

| Value | Saved as |
|---|---|
| Card number passing Luhn (13–19 digits) | `**** **** **** ****` |
| SSN `123-45-6789` | `***-**-****` |
| Phone number | `***-***-****` |
| Email | `***@***.com` in email fields, `ja***@example.com` elsewhere |
| Date like `03/14/1985` | `**/**/****` |
| 9 digits in a bank or routing field | `*********` |
| `?token=`, `#access_token=`… in URLs | removed |

Names and addresses (`_isPersonalField`) are masked only when `maskPersonalData` is on. Text
outside form fields is not detected. When you add a pattern, update both `redactor.js` and
`privacy-utils.js`.

## 5. Export

The popup and the review page each run their own `ExportService`. The worker never exports.

`exportSession(sessionId, format, onProgress, options)`:

1. Loads the session, its steps and screenshots, 50 steps at a time.
2. Picks image settings. More than 25 screenshots → JPEG capped at 1280×720. Then the review page's
   size choice (800 or 400 px) applies.
3. Builds the file. If the docx library fails to load, Word falls back to an HTML `.doc`, and both
   pages warn about it.

Word, PDF and Markdown print each step as the review page's sentence (`Utils.describeStep`), with a
*Page* line only where the page changed without a navigation step. CSV and JSON keep a URL on every
step; an API call's CSV value is its method and status (`POST → 500`). Step numbers come from
`step.sequence`, so a step left out of the export leaves a gap. CSV cells are
protected against formula injection, and Markdown values are escaped. `cancelExport` stops between
chunks; call `resetCancellation` afterwards.

## 6. UI pages

- **Popup** — Recording, Export and Settings tabs. The round controls show only the buttons that
  apply to the state (`updateButtonStates` sets `hidden` as well as `disabled`; T-70). A changed
  setting is saved at once (T-67) and Start waits for that save; imported settings are validated
  against `SETTINGS_SCHEMA` and wait for *Save now* (`#saveSettingsBtn`). *Live steps* shows while a
  recording is active; the 3 s state poll redraws it only when the steps change (T-69). The Markdown
  and JSON radios sit in a `<details>` (*More formats*) that opens when one of them is the saved
  format.
- **Review page** — step cards are rendered once, each a CSS grid; `.step-verdict` is
  `display: contents` so its Pass/Fail buttons and actual-result field land in their own columns.
  Search and filters toggle `.is-filtered-out` instead of re-rendering. Every change calls `saveToHistory()` (undo and redo) and then
  `updateAllSteps`.
- **Theme** — `theme-init.js` sets `data-theme` before the first paint, and `theme.js` handles the
  toggle. The state lives in `document.body.dataset.theme`. Both pages share the Cobalt tokens at
  the top of `popup.css` and `review-standalone.css` (`--b-50` … `--b-900`; the icon blue is
  `--b-600`), with dark values under `[data-theme="dark"]`. System fonts only.
- **Accessibility:**
  - Dialogs are `inert`-isolated and focus their first control.
  - Errors stay on screen until dismissed and are announced through `#a11yAlerts`.
  - Colours meet WCAG AA in both themes. Green is used only for the live *Recording* indicator.

## 7. Messages

**To the background:**
- Recording: `startRecording`, `pauseRecording`, `resumeRecording`, `stopRecording`, `getState`,
  `addStep`, `captureScreenshot`.
- Settings and sessions: `getSettings`, `saveSettings`, `getAllSessions`, `getSession`,
  `getSessionSteps`, `updateAllSteps`, `updateSessionName`, `deleteSession`, `clearAllSessions`.
- Storage and backup: `getStorageUsage`, `exportAllData`, `importAllData`.
- Folder flush and frames: `getBufferedSession`, `getPendingFlush`, `clearBuffer`, `getFrameLabel`.

**To content scripts:**
- Recording: `startRecording`, `restoreRecording`, `pauseRecording`, `resumeRecording`,
  `stopRecording`, `flushPendingInputs`.
- Screenshots: `beforeScreenshot`, `afterScreenshot`, `isSensitiveFieldActive`,
  `screenshotBlockedSensitive`, `screenshotRateLimited`.
- Other: `storageFull`, `getIframeLabel`, `ping`.

**Broadcast to extension pages:** `sessionDataChanged`, `sessionNameUpdated`,
`storageQuotaWarning`, `storageFull`, `flushRecordingBuffer`.

Every handler replies `{ success, … }` or `{ success: false, error }`. Content scripts are
identified by `sender.tab.id`. A `tabId` in a message is trusted only from extension pages.

## 8. Tests

```bash
npm test            # unit (Vitest, jsdom)
npm run test:e2e    # Playwright, Chromium with dist/ loaded — build first
```

- **Unit tests** use `tests/helpers/chrome-mock.js`, an in-memory `chrome.*`. The real
  `background.js`, content scripts and `popup.js` are loaded, so message handlers are tested without
  a browser.
- **E2E tests** drive the built extension on routed pages (`http://testsnapper-e2e.test/…`). See
  `tests/e2e/defect-regressions.spec.js` for the pattern.
- **New behaviour** needs a test that fails without the change.

Releasing: [RELEASE_GUIDE.md](RELEASE_GUIDE.md).

## 9. Conventions

- **Logging:** everything goes through `Logger`. No raw `console.*` in `src/`.
- **Comments:** explain *why*. Tag a fix with its id (`// T-46:`).
- **Branches:** `fix/…` or a feature prefix, off `master`. Version branches are `V1.1.x`.
- **Never commit** `node_modules/`, `dist/` or release zips.
