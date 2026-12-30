# Changelog

## 1.1.11 — unreleased

**Added**
- **Capture locators** (Settings, next to API call capture; off by default). Each step gets working
  locators for the element it acted on, checked on the live page before a click can navigate away:
  each has a type (ID, Name, CSS, XPath or Link text), a value usable as-is in Selenium and
  Playwright, and a confidence score with a Verified (70% and up) or Weak label. Up to four per step,
  best first. Repeated text such as two "Add to cart" buttons is scoped by its card's heading.
  Elements in open shadow roots and iframes carry the host chain or frame locator as well. In a
  nested iframe the frame path is not captured: those locators are Weak and say so. A drag step
  carries locators for the item and for where it was dropped.
- Word, PDF, Markdown, CSV and JSON include the locators of steps recorded with the setting on; CSV
  adds its locator columns only then, and JSON and CSV also give Selenium and Playwright snippets.
  The review page shows each step's best confidence and a Locators panel.
- With the setting off, recording, the review page and every export are unchanged.

**Fixed**
- With a save folder set, pressing Stop in the popup mostly opened a review page that said "Session
  not found" or had no steps. The popup was moving the recording to the folder while the page read
  it. The two now take turns, an edit made during the move is kept, and a popup closed halfway
  leaves the recording whole.
- A cleared Pass or Fail came back after a reload and in every export, and so did "Needs a name" on a
  step that was marked first and named after.
- The review page filled in your last author, but the export said "Author: N/A". A new recording now
  gets that name at Start. Opening a session without an author no longer puts yours on it: a
  colleague's, an older one or one you left blank stays blank, and the box offers the name instead.
- A step in a frame with a `data:` address kept that address, which is the frame's whole content, with
  any password already filled in. Now only its kind is kept (`data:text/html`). Older sessions lose
  the content too when they are exported, backed up, restored or saved to a folder.
- Nothing was recorded in frames without an address of their own, which some text editors use, when
  the page opened during a recording. This needs Chrome 119 or later; older versions work as before.
- Typing in a rich-text editor (chat boxes, mail, document editors) wasn't recorded. It now is, as in
  a text box: each pause of about a second adds a step with what you have typed there so far, in
  whole words. Text you didn't type, paste or drop is left out: what was there, what a button or
  template adds, and what others write in a shared document. A message is kept when Enter or Send
  empties the box or a click-to-edit field closes. A secret is masked there too, also when only the
  words next to a CKEditor or TinyMCE editor ask for it. An editor without a name is recorded as
  "Unnamed field", to name on the review page.
- With a save folder set, the test case ID, build, environment and ticket entered on the review page
  were lost, and so was the "Ended unexpectedly" mark. The folder now keeps every detail of a
  session. Details lost before this can't be brought back.
- **Delete selection** stayed on after a bulk delete, with nothing selected.
- Choosing a file recorded `C:\fakepath\` and one name. The step now has the file's own name, or all
  the names when several are chosen.

**Privacy**
- A sensitive field (password, card, PIN and the like) keeps only test-id, ID and name locators, and
  page text that the privacy masks would change is never used in a locator. Neither is a link or
  frame address with a token, signature, password or other secret in it. Backups still carry no
  locators.
- A text box under a "Password" label that the page didn't link to it was saved and exported as
  typed. Such a box is now masked, and covered in screenshots, like any password field. A box with
  no name of its own is masked as well when the words next to it have a secret in them, even if it
  holds something else ("Token name").

## 1.1.10 — unreleased

**Fixed**
- API Call Capture recorded nothing until Chrome was restarted after turning it on (T-57). Chrome
  delivers no request events for an optional `webRequest` grant until the browser restarts, so
  `webRequest` is now a regular permission. It adds no install warning, and requests are still
  observed only while a recording runs with the setting on.
- Settings applied only after **Save Settings**, so turning a setting on and pressing Start ignored
  it (T-67). Changes are now saved as you make them; an imported settings file still waits for Save.
- CSV gave an API call's method but not its status, so a failed call looked like a successful one
  (T-68). The value is now `POST → 500`, as in the other formats.
- The popup's Live Steps list showed each step's internal selector, appeared only for a moment after
  Start, and opened scrolled to the oldest steps (T-69). It now shows whenever a recording is active,
  without selectors, with the newest step in view.
- **Restore from backup** said it had restored the sessions, but none of them appeared in the popup
  or on the review page (T-72). The restore wiped the list those pages find saved sessions by; it
  now rebuilds it.
- A backup made with a save folder set had no screenshots, though the popup said it did, so a
  restore brought back steps only (T-73). Backups now carry every screenshot, and restoring an older
  one over a session still in the folder keeps that session's screenshots. A backup that would pass
  50MB stops and suggests copying the folder instead.
- On Google and Bing, Enter in the search box wasn't recorded, and pressing it right after typing
  lost the query too (T-74). Their search box is a textarea, where the recorder ignored Enter; a
  textarea the page marks as a search box now records the text, then Enter.
- Typing a date recorded one step per segment ("0002-12-03", "0020-12-03", … "2026-12-03"), because
  Chrome reports a change after each one (T-85). Date and time fields now give one step, with the
  final value.
- Restoring a backup also saved the Settings form, and its "Settings saved." note could hide the
  restore result (T-86).

**Security and privacy** (from the release security pass)
- Secrets in URLs are removed under any spelling — `accessToken`, `api-key`, `X-Amz-Signature`,
  every `#…` parameter, `#/reset?token=` — and a username or password in the URL is dropped (T-76).
- More sensitive fields are masked: `pin_code`, `otp`, `mfa_code`, `cardCvc`, IBANs, private and
  access keys, a field known only by its label ("Password", "CVV") or `aria-labelledby`, and a
  password shown with a "show password" button. Fields inside web components are now recorded and
  masked; before, they were missed or recorded as a click on the component (T-77).
- Screenshots also cover a field whose value the step text masks (a card number in a plain field),
  and fields inside web components (T-77).
- Restoring a backup checks it the same way with or without a save folder: session and step ids,
  step numbers, text lengths and screenshot data. A crafted backup can no longer put HTML in the
  review page or the Markdown export, or overwrite another session's folder; files over 512MB are
  refused (T-78).
- The extension's pages may connect to and load images from the extension only (T-79).
- A web page can no longer use the recorder's messages to list, delete or restore sessions or change
  settings, nor add a "Submit" step by submitting a form from script (T-80).
- Recorded API calls mask emails and long tokens in the URL path (T-81).
- Closing the recorded tab stops the recording, keeps its steps and opens the review page (T-83).
- Backups no longer carry internal element locators. The unused `activeTab` permission and the
  icons exposed to other extensions are removed (T-84).

**Changed**
- New look for the popup and the review page (T-70), in the icon's blue, light and dark. The popup
  shows only the controls that apply: Start, then Pause or Resume, Stop and Screenshot. Word, PDF
  and Spreadsheet are up front; Markdown and JSON, which carry no screenshots, are under
  **More formats**. Each review step card puts the action, Pass/Fail and the screenshot on one row.
  Features, flows and shortcuts are unchanged.
- No more false "Failed to load image" error in the console for each screenshot in a Word or PDF
  export (T-82).
- End-to-end tests run headless with `npm run test:e2e:headless` (T-84).
- New project site (`docs/`), replacing the 3D concepts (T-87, T-88, T-91). It shows how TestSnapper
  works with an animated checkout recording, and the sample report now has a screenshot with the card
  hidden. It also adds an FAQ on permissions and an About section. `npm run site:screens` now writes
  only the samples, `og.png` and the version.

## 1.1.9 — 2026-11-28

Brings together the 1.1.8 store release and the 1.1.9 work on GitHub `master`, which had
branched from an earlier 1.1.8.

**Fixed**
- A form submit is named after the button that sent it ("Sign in"), then the form's own name,
  never the text of the whole form ("Username Password Sign in").
- A field with no label of its own is no longer named after a label further back, past another
  field.
- Stopping while the field-name prompt is open keeps that step, and any queued behind it, as
  "Unnamed field" instead of dropping them.

**Changed**
- `npm install` works on a clean checkout and `package-lock.json` is committed.
- New GitHub Pages site with a walkthrough, sample exports and an FAQ.

## 1.1.8 — 2026-09-26

**Added**
- Pass/Fail on each step, with the actual result. Totals appear on the review page and in every export.
- Report details (test case ID, build, environment, ticket) in every export header.
- *Copy steps*: a numbered list ready to paste into a ticket.
- Sensitive fields are blacked out in screenshots. *Hide an area* covers anything else.
- Escape, right-clicks, and drag and drop are recorded. Field names can be left for later.
- Optional masking of names and addresses.
- New popup and review page (light and dark). Includes session search, settings profiles,
  settings import/export and a storage breakdown.

**Changed**
- `webRequest` is optional. Chrome asks for it only when you turn on API call capture.
- The recorder is attached to pages only while a recording runs.
- Sessions that end unexpectedly are flagged instead of renamed.
- jsPDF 4.2.1 (was 2.5.1). CI runs the unit tests, the build and the end-to-end suite.

**Fixed**
- Text typed just before stopping was lost.
- Deliberate repeated clicks were dropped. Enter in a search box was recorded before its text.
- Screenshots weren't skipped while a card or password field inside an iframe had focus.
- Settings reset after the background worker restarted. A full storage dropped steps silently.
- Search, filters and table view could lose edits or reorder the wrong step.
- Buttons were named after nearby labels instead of their own text.
- PDF and Markdown repeated the page URL under every step. Documents now use the review page's
  sentences and show a URL only when the page changes.
- Unticking a checkbox was written "Check", and radio choices showed an internal code.
- Enter: typed text could be recorded twice or the Enter step lost. In a form, Enter showed as a
  click on the search button plus "Submit the form"; it is now "Press Enter in …".
- Text typed just before Pause was lost, and text typed while paused appeared after Resume.
- Quick repeated clicks, double-clicks and re-toggled checkboxes were merged into one step.
- Field names: submit buttons use their label ("Go"); page text keeps its hyphens and case;
  a field is no longer named after the field before it or a nearby button.
- PDF: emoji, Arabic and "→" garbled the whole line; long titles ran off the page; a screenshot
  could land on the next page without its step.
- "Copy steps" numbered and worded steps differently from the exports.
- CSV opened in Excel with garbled accents and symbols (now saved with a UTF-8 BOM).
- Clicking a label recorded two steps, and the naming prompt could swallow the click on a form's
  submit button.
- The panel's Screenshot button closed open dropdowns and cleared text typed into searchable ones,
  so the screenshot showed an empty field. Panel clicks no longer reach the page or move focus.
- Restores the v1.1.6 performance refactor that the 1.1.7 store sync had reverted.

## 1.1.7
The version published on the Chrome Web Store before 1.1.8.

## 1.1.5 — 2026-03-21
- Internal refactor: storage split into smaller modules, shared theme and logging, JSDoc.

## 1.1.3 — 2026-02-08
- GZIP-compressed steps, light and dark themes, more redaction patterns.
- Backup and restore, undo and redo, search and filters on the review page.

## 1.1.2 — 2026-01-28
- UI refresh, floating-panel and prompt improvements, theme toggle.

## 1.1.0 — 2025-12-15
- Recovery after a browser restart, better selectors, CSV improvements, storage warnings.

## 1.0.0 — 2025-11-30
- First release: recording, screenshots, DOCX/PDF/JSON/CSV export, basic redaction.
