# Onboarding: your first day on TestSnapper

A Chrome extension (Manifest V3, plain JavaScript) that records UI tests and exports them as
documents. This page gets you set up and points out what usually trips people up. Details are in
[DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md).

## Set up (15 minutes)

You need Node.js 18+, Chrome 105+ and git. No services, databases or environment variables.

```bash
git clone https://github.com/Nataraaj-Shanmugam/TestSnapper
cd TestSnapper
npm run setup                     # install, download docx/jsPDF into libs/, build dist/
npx playwright install chromium   # only for the e2e tests
```

1. In `chrome://extensions`, turn on **Developer mode** → **Load unpacked** → choose `dist/`.
2. Record a short session on any site and export it to Word. You now know the product.
3. Run `npm test`. Everything should pass.

## The one idea to hold

The code runs in three separate places, and each has different rules:

| Place | Files | Can | Can't |
|---|---|---|---|
| Service worker | `src/background/background.js` | Use Chrome APIs (screenshots, storage) and ES imports | Touch the DOM. Chrome can also stop it at any time |
| Content scripts | `src/content/*.js` | Read and listen to the page | Use ES imports (they share `window.*` globals) |
| Extension pages | `src/ui/popup/`, `src/ui/review/` | Use ES imports and the DOM | Load any script that isn't packaged (strict CSP) |

The popup starts a recording. The worker attaches the content scripts. They send each step back to
the worker, which stores it. The review page reads it back for editing and export.

## Daily loop

1. `npm run dev`: rebuilds `dist/` on save.
2. Reload the extension at `chrome://extensions`. There is no hot reload.
3. Reopen the popup or review page to see the change.
4. Before you commit, run `npm test`, plus `npm run build && npm run test:e2e` if you touched
   recording.

CI (`.github/workflows/ci.yml`) runs both suites on pull requests.

## Read in this order

1. `manifest.json`: permissions (`webRequest` is for API call capture) and the CSP.
2. `src/background/background.js`: recording state and every message handler.
3. `src/content/content.js`: event capture, the floating panel and the field-name prompt.
4. `src/core/storage.js`: the split keys.
5. `src/core/export-service.js`: the five export formats.

## Pitfalls

1. **Use `var` at the top level of content scripts.** They can be injected twice, and a repeated
   `let`/`const` throws a `SyntaxError`.
2. **Load order lives in `CONTENT_SCRIPT_FILES`** in `background.js`, not in the manifest.
   `content.js` must stay last.
3. **No DOM in the worker.** `utils.js` mixes pure helpers with the DOM helper `showMessage`; never
   call the DOM one from `background.js`.
4. **Store screenshots as data-URL strings.** A `Blob` comes back from `chrome.storage` as `{}`.
5. **Don't keep a `/g` regex on an object.** Its `lastIndex` carries over, so every second test
   fails. Create it where you use it.
6. **No CDN fallback.** If `libs/` is missing, Word export becomes a plain `.doc` and PDF export
   fails. Run `npm run setup-libs`.
7. **Chrome runs `dist/`, not `src/`.** Rebuild after every change.
8. **Theme state is `document.body.dataset.theme`**, not a class.
9. **Use the existing storage instance:** `storageManager` in the worker, `FSStorageManager` in the
   extension pages. Never create a second `StorageManager`.

## Where things are written down

| Need | Read |
|---|---|
| How it works: flows, data, messages, privacy | [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md) |
| What's open | [TODO.md](TODO.md); put the `T-` id in your commit |
| Testing a release | [TEST_PLAN.md](TEST_PLAN.md) |
| Publishing | [RELEASE_GUIDE.md](RELEASE_GUIDE.md) |
| What users see | [QUICK_START.md](QUICK_START.md) |
