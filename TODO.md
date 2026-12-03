# TestSnapper — TODO

The single list of open work. Items T-49 onward come from the 1.1.8 release test run on 2026-10-03
(TEST_PLAN.md, Layer 2: 16 scenarios on real sites and local fixtures). Each was reproduced twice.
T-84 comes from the 1.1.10 security, functional and performance pass on 2026-12-02; T-76 to
T-83 and T-85 from it are fixed (see CHANGELOG.md).
Older review reports (`ALL_ISSUES.md`, `AUDIT_REPORT.md`, `FINDINGS*.md` and others) are in git
history.

When you pick something up, put its `T-` id in the commit message. When it's done, delete it here.

**Priority** — **P1** fix before the next store release · **P2** should fix · **P3** hygiene / polish

---

## P1 — Fix before the next release

_Nothing open._ T-76 and T-77 were fixed on 2026-12-02.

---

## P2 — Should fix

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

- **T-75** The PDF shows emoji and non-Latin scripts (Arabic) as `?`, with a note saying so `[S15]`;
  Word, Markdown, CSV and JSON keep them exactly. Accepted for 1.1.10 (release test run,
  2026-12-02). jsPDF's built-in fonts have no such glyphs; fixing it means embedding a Unicode font
  in `libs/`.

- **T-84** Left from the 2026-12-02 pass:
  - Content scripts can still read and write all of `chrome.storage.local` (the panel position and
    the recovery check use it). Only matters after a renderer compromise; moving those reads behind
    worker messages would close it.
  - `<all_urls>` is a permanent host permission. Requesting it when Record is pressed
    (`optional_host_permissions`) would shrink what the install grants.
  - The worker heap grows about 60 KB per recording and doesn't fully drop after clearing (459 KB
    to 793 KB over 3 recordings). Watch it.

- T-87: Review 3D concept Paper studio at docs/3DDesign/paper-studio/; pick the concept that replaces docs/index.html
- T-88: Review 3D concept Editorial paper at docs/3DDesign/editorial/; pick the concept that replaces docs/index.html
- T-91: Review 3D concept Exploded layers at docs/3DDesign/exploded-layers/; pick the concept that replaces docs/index.html

---

## Enhancements

E-1 to E-7 are done. Left out on purpose, with the reason, so they are not re-proposed blindly:

- **Tab, scroll and hover capture** `[Q-1, rest of E-5]` — deliberately not recorded: every Tab
  press, scroll and hover would bury the meaningful steps. Worth revisiting only as an opt-in
  ("record keyboard navigation") if testers ask for it.
- **Closed shadow roots for the panel and prompts** `[T-84]` — they stay `open`: the e2e suite drives
  the panel buttons and checks the naming prompt through them, which a closed root would block, and
  a page can find the panel's host element by its id either way.
- **Covering sensitive text outside form fields** `[rest of E-4]` — screenshots cover form fields
  automatically and the review page can hide any area by hand; detecting PII in arbitrary page text
  (tables, messages) is not attempted.
