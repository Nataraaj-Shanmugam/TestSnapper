# TestSnapper Release Test Plan

What to test before a version goes to the Chrome Web Store, and how to tell it passed.

**Why this exists.** In 1.1.8 the PDF printed the page URL under every step, which made it unreadable
(T-48). All unit and end-to-end tests passed. Nobody had read an exported document from a real site.
So this plan adds a human **output review** on top of the automated suites.

## When to run it

| Change | Run |
|---|---|
| Any store release | Everything below |
| Recording, field names or masking changed | Layer 1, plus scenarios S1–S9 |
| Export or review page changed | Layer 1, plus S1, S10–S12 and the document checklist for every format |

## Layer 1 — automated (must be green)

```bash
npm test                            # unit
npm run build && npm run test:e2e   # end-to-end, real Chromium with dist/ (headed)
npm run test:e2e:headless           # the same suite in new headless mode
```

CI runs both on every pull request. A red build stops the release; don't go on to Layer 2.

## Layer 2 — output review (about 60 minutes)

**Setup**
1. Use a fresh Chrome profile. Load `dist/`. Keep the default settings unless a scenario says
   otherwise.
2. For each scenario, record, stop, then run the checks on the review page.
3. Export **Word, PDF and Markdown** and open each file. For S1 and S12, also export **CSV and
   JSON**.
4. Read every document against the [checklist](#document-checklist). Record the result in the
   [results table](#results).

The sites below are public practice sites, or ordinary shops browsed without an account. Never use
real personal or payment data. Use the sites' own demo logins and Stripe's test card
`4242 4242 4242 4242`.

### Scenarios

| # | Scenario | Where | Do | Expect in the document |
|---|---|---|---|---|
| S1 | **Multi-page shopping** | amazon.in or any large shop | Open a product, take a screenshot, click the brand store, click a category, take a screenshot | Each URL appears once, in its *Navigate to …* sentence. Clicks read *Click "Visit the Samsung Store"*. Screenshots sit under their own step |
| S2 | **Login and checkout form** | saucedemo.com (`standard_user` / `secret_sauce`) | Log in, add 2 items, check out, fill name and postcode, finish | Password is `••••••••`. Field names come from their labels. Order of steps matches what you did |
| S3 | **Card form inside an iframe** | checkout.stripe.dev | Type the test card and expiry, take a screenshot while the card field has focus | Card is masked. The screenshot is **skipped** while the card field is focused. Card fields are blacked out in other screenshots |
| S4 | **Search box without a form** | google.com, amazon.in | Type a query, press Enter | *Type "query" in Search* comes **before** *Press Enter* |
| S5 | **Single-page app navigation** | github.com (browse a repo's folders) | Click through 3 folders, then use the browser's Back button | A navigation step for each route. Any *Page:* line appears only where a page change wasn't recorded |
| S6 | **Repeated and double clicks** | the-internet.herokuapp.com/add_remove_elements/ | Click *Add Element* 3 times, slowly, then delete one | 3 separate clicks are recorded; none is lost and none is doubled |
| S7 | **Choices** | the-internet.herokuapp.com/dropdown and /checkboxes | Choose an option; tick and untick boxes | *Select "Option 2" from …*, *Check …*, *Uncheck …* |
| S8 | **Right-click, drag, Escape** | the-internet.herokuapp.com/context_menu, /drag_and_drop | Right-click the box, drag A onto B, press Escape on a dialog | *Right-click "…"*, *Drag "A" to "B"*, *Press Escape* |
| S9 | **Fields with no name** | demoqa.com/text-box (or any form with bare inputs) | Choose **Name later** at the prompt; then repeat with *Ask for missing field names* off | The step says "Unnamed field". The review filter *Needs a name* finds it. After renaming, the export uses the new name |
| S10 | **Test evidence** | the S2 session | Mark steps Pass and one Fail with an actual result. Fill in test case ID, build, environment and ticket. Use *Copy steps* | All of it appears in every format's header and steps. The pasted *Copy steps* text matches |
| S11 | **Hide an area** | the S1 session | On a screenshot, cover a product name, then save | The box is burned into the screenshot in Word and PDF. The original isn't recoverable |
| S12 | **Long session** | any site, 10 minutes | Record 100+ steps and 30+ screenshots (auto-capture every 5 s) | Export finishes and **Cancel** works part-way. Screenshots are reduced but still readable. Storage warning only near the limit |
| S13 | **Browser restart** | any site | While recording, quit Chrome and reopen it | The recording resumes, or the session is flagged *Ended unexpectedly*. No steps are lost before the restart |
| S14 | **API calls** | any site that loads data, e.g. github.com | Tick API Call Capture and record straight away (no **Save now**, no restart), browse; repeat with *Failed requests only* and force a failure (DevTools → Network → block a request URL) | Method, URL and status only; no bodies. *Failed only* keeps the blocked/4xx/5xx calls (blocked shows "failed") and drops the 200s. With the setting off, no API calls are recorded |
| S15 | **Special characters** | any form | Type `Tom & Jerry "quoted" <b>`, `Ünïcödé`, an emoji and an Arabic word | Shown exactly as typed in every format. No `&amp;`, no HTML, no broken Markdown table or list |
| S16 | **Pause** | any site | Pause, click and type, resume, click once | Nothing from the paused stretch is recorded |
| S17 | **Backup and restore** | the sessions above | Settings → **Backup all data**; Export → **Clear all**; Settings → **Restore from backup** with that file. Repeat with a save folder set | Every session is listed again and opens on the review page with its steps and screenshots |

## Document checklist

Read each exported file as the person receiving it would. Every box must be ticked.

**Steps**
- [ ] Each step is one readable sentence, the same as on the review page. No ALL-CAPS action codes
      ("NAVIGATE"), no "Page Navigation", no CSS selectors.
- [ ] A URL appears once per page, in its *Navigate to …* step. Other steps don't repeat it.
- [ ] Numbering matches the review page, and is the same in Word, PDF and Markdown.
- [ ] No duplicate steps, and none missing compared with what you did.

**Privacy**
- [ ] No password, card number, security code or ID number in clear text.
- [ ] No `token=`, `code=`, `session=` or similar in any URL.
- [ ] Sensitive fields are covered in every screenshot that shows them.

**Layout**
- [ ] The header has the session name, author, times, any report fields and the Pass/Fail summary.
- [ ] Screenshots are sharp and sit directly under the step they belong to.
- [ ] Long URLs and values wrap inside the page (PDF) and don't run off the edge.
- [ ] Word opened as a real `.docx`. No "basic .doc" warning appeared.

**Data formats**
- [ ] CSV opens in Excel with the columns *Step, Action, Field Name, Value, URL, Result, Actual
      Result*. A value starting with `=` shows as text and doesn't run.
- [ ] API calls (S14) appear in every format with their status; in CSV the value reads
      `METHOD → status` (`POST → 500`).
- [ ] JSON parses and has no `selector` fields.

## Exit criteria

The release can go ahead when:

1. Layer 1 is green.
2. S1–S4, S10 and S15 pass. These are the outputs every user sees.
3. No other scenario has a privacy failure or data loss.
4. Every other failure is a `T-` item in `TODO.md`: either fixed, or recorded there as accepted for
   this release.

## Results

Copy this table into the release's pull request description and fill it in.

| # | Result | Notes / `T-` id |
|---|---|---|
| S1 | | |
| S2 | | |
| S3 | | |
| S4 | | |
| S5 | | |
| S6 | | |
| S7 | | |
| S8 | | |
| S9 | | |
| S10 | | |
| S11 | | |
| S12 | | |
| S13 | | |
| S14 | | |
| S15 | | |
| S16 | | |
| S17 | | |
| Checklist (Word / PDF / Markdown / CSV / JSON) | | |

## Making it automatic

Each failure you find should become an automated test, so the same problem is caught by CI next
time. The pattern used for T-48:

1. Serve the scenario's pages from `context.route()` (as `tests/e2e/defect-regressions.spec.js`
   does).
2. Record the session through the real extension.
3. On the review page, call `ExportService.exportSession()` for each format.
4. Check the text of the output: sentences present, each URL counted once, no secrets.

Candidates in order: S1 (URLs and sentences), S15 (escaping), S4 (search order), S6 (repeated clicks),
S10 (evidence in every format).
