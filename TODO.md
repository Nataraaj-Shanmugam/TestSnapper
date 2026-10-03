# TestSnapper — TODO

The single list of open work. Items T-49 onward come from the 1.1.8 release test run on 2026-10-03
(TEST_PLAN.md, Layer 2: 16 scenarios on real sites and local fixtures). Each was reproduced twice.
Older review reports (`ALL_ISSUES.md`, `AUDIT_REPORT.md`, `FINDINGS*.md` and others) are in git
history.

When you pick something up, put its `T-` id in the commit message. When it's done, delete it here.

**Priority** — **P1** fix before the next store release · **P2** should fix · **P3** hygiene / polish

---

## P1 — Fix before the next release

_Nothing open._ T-49 to T-56 were fixed and re-tested on 2026-10-03.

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

- **T-65** Left over from the re-test:
  - A bare input outside any form can be named after the page heading (the nearby-text search
    has no distance limit).
  - A double-click whose two clicks arrive in the same millisecond (automation) is one step;
    `event.detail > 1` could exempt it.
  - On one fixture the first `#a` hash link added no Navigate step; later ones did.
  - The naming prompt can open after a pause in typing and take the Enter meant for the page.

---

## Enhancements

E-1 to E-7 are done. Left out on purpose, with the reason, so they are not re-proposed blindly:

- **Tab, scroll and hover capture** `[Q-1, rest of E-5]` — deliberately not recorded: every Tab
  press, scroll and hover would bury the meaningful steps. Worth revisiting only as an opt-in
  ("record keyboard navigation") if testers ask for it.
- **Covering sensitive text outside form fields** `[rest of E-4]` — screenshots cover form fields
  automatically and the review page can hide any area by hand; detecting PII in arbitrary page text
  (tables, messages) is not attempted.
