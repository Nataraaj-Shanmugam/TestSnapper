# TestSnapper — TODO

The single list of open work. Items T-49 onward come from the 1.1.8 release test run on 2026-10-03
(TEST_PLAN.md, Layer 2: 16 scenarios on real sites and local fixtures). Each was reproduced twice.
Older review reports (`ALL_ISSUES.md`, `AUDIT_REPORT.md`, `FINDINGS*.md` and others) are in git
history.

When you pick something up, put its `T-` id in the commit message. When it's done, delete it here.

**Priority** — **P1** fix before the next store release · **P2** should fix · **P3** hygiene / polish

---

## P1 — Fix before the next release

These fail the test plan's exit criteria: wrong output every user sees, or lost steps.

- **T-49 Wrong sentences for checkboxes and radios** `[S7]`
  - Unticking is written `Check "…"`. The recorder stores action `check` with value `unchecked`, and
    `Utils.describeStep` ignores the value (`content.js:848`, `:1253`; `utils.js`).
  - A radio prints the raw code and value: `select_radio Express delivery "exp"`. `describeStep` has
    no `select_radio` case.
- **T-50 Enter key recorded wrongly** `[S4]`
  - No form: typing, pausing, then Enter records the text twice. Chrome fires `change` on Enter,
    and the duplicate checks compare only against the keypress (`content.js` `handleChange`).
  - No form: when Enter navigates straight after typing, the Enter step is lost. `handleKeydown`
    awaits the worker's reply to the type step before sending the Enter step.
  - In a form: Enter is recorded as a click on the submit button (Chrome fires a trusted click with
    `detail: 0`), followed by `Submit the form`. Expected `Press Enter in …`.
  - A real submit-button click is followed by a redundant `Submit the form`.
- **T-51 Steps lost or leaked around pause and the name prompt** `[S16, S9]`
  - Text typed while paused is recorded after Resume, when `change` fires on blur.
  - Text typed just before Pause is lost: `pauseRecording` doesn't flush the 800 ms input debounce,
    unlike `stopRecording`.
  - A click that opens the name prompt is lost if the page navigates, because the awaited prompt
    never resolves (`content.js` `showManualEntryModal`).
- **T-52 Repeated actions dropped** `[S6, S7]`
  - Identical clicks under 500 ms apart, or a double-click, are merged into one step
    (`CLICK_REPEAT_WINDOW_MS`). Real duplicate events arrive within a few milliseconds.
  - A second toggle of the same checkbox is dropped at any interval: `_isConsecutiveDuplicate`
    treats `check` with a new value as a duplicate.
- **T-53 Field names wrong** `[S2, S5, S7]` (all in `field-name-resolver.js`)
  - `<input type="submit" value="Go">`: the value is ignored, so the name comes from the id ("Nav
    Search Submit Button") or the prompt opens.
  - The page's own text is rewritten: hyphens and underscores become spaces and the first letter is
    capitalised, so "playwright-core" becomes "Playwright core" and "T-Shirt" becomes "T Shirt"
    (`_cleanFieldName`).
  - A placeholder-only or aria-label field takes the label of the field before it (`_fromFormGroup`
    looks in the previous group). An explicit `aria-label` should win.
  - A bare input is named after a nearby button ("in Apply").
  - Unlabelled checkboxes in one parent all get the first one's text, because `_fromProximityText`
    measures the parent's rectangle.
  - A clickable non-button is named from its id before its visible text ("Pay Title").
- **T-54 PDF layout** `[S15, S10, S12]`
  - A line containing an emoji, Arabic text or `→` (every API-call step) is written as 2-byte text
    in the built-in Helvetica font. The whole line comes out letter-spaced and garbled.
  - The title and report-header rows don't wrap and run off the page.
  - A screenshot can move to the next page and leave its step line behind. The page-fit check
    ignores the image height.
- **T-55 "Copy steps" disagrees with the exports** `[S10]`
  - It skips screenshots and renumbers the steps, so failed step 10 is pasted as step 9.
  - Wording also differs from the exports: `— FAIL: …` vs `FAIL — actual result: …`, "Test case" vs
    "Test Case ID", and there's no Author or Result line.
- **T-56 CSV has no UTF-8 BOM** `[S10, S15]` — Excel on Windows opens it in the ANSI code page, so
  "—", "Ünïcödé", emoji and Arabic show as mojibake. Prepend `﻿`.

---

## P2 — Should fix

- **T-57 API capture records nothing until Chrome restarts** `[S14]`
  - After the optional `webRequest` permission is granted at runtime, no events arrive until the
    browser restarts. A minimal test extension behaved the same way.
  - Confirm in desktop Chrome first. Then either reload the extension after the grant (while idle)
    or tell the user to restart Chrome.
  - The grant also showed no prompt, so TEST_PLAN S14's "Chrome asks for permission" may need
    rewording.
- **T-58 Identical buttons can't be told apart** `[S2]` — two "Add to cart" buttons both read
  `Click "Add to cart"`. Add context such as the product or card heading.
- **T-59 Popup export of a never-renamed session is titled "Untitled Session"** `[S12, S13]` — the
  popup and review page show "Session <date>" without storing it. Crashed sessions are reached this
  way.

---

## P3 — Hygiene and polish

- **T-60** Word stores JPEG screenshots under `.png` names. docx 7.8.2 ignores the `type` option.
- **T-61** A page that rewrites its URL right after loading gets two Navigate steps (Amazon search).
- **T-62** The floating panel's default spot (top centre) covers centred header search boxes, such
  as Amazon's.
- **T-63** Export dates use the browser's en-US format (`10/03/2026`), which is ambiguous to dd/mm
  readers. Use a month name or ISO 8601.
- **T-64** Smaller items:
  - CSV and JSON put "Page Navigation" in the Field Name column of navigation rows.
  - An iframe step adds a `Page:` line, and the parent URL is then repeated.
  - Escape on a focused button reads "Press Escape in Close".
  - The panel timer counts paused time after a page load.
  - Word says "Test Execution Steps" and "– Test Document"; the PDF says "Test Steps".
  - A recovered session shows "End Time: N/A", and its banner says the tab was closed even after a
    crash.
  - Renaming through the description doesn't clear `needsName` or the CSV/JSON Field Name.
  - Pass/Fail silently fails to save when IndexedDB can't open (`FSStorageManager.updateStep`
    checks the folder before `isInBuffer`).
  - The worker's step cache goes stale after edits on the review page.

---

## Enhancements

E-1 to E-7 are done. Left out on purpose, with the reason, so they are not re-proposed blindly:

- **Tab, scroll and hover capture** `[Q-1, rest of E-5]` — deliberately not recorded: every Tab
  press, scroll and hover would bury the meaningful steps. Worth revisiting only as an opt-in
  ("record keyboard navigation") if testers ask for it.
- **Covering sensitive text outside form fields** `[rest of E-4]` — screenshots cover form fields
  automatically and the review page can hide any area by hand; detecting PII in arbitrary page text
  (tables, messages) is not attempted.
