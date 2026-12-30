# TestSnapper user journeys and their end-to-end tests

Every journey the extension offers on master c19fe18 (1.1.11), listed from the code before any new test was written. The total was fixed at 148 then and hasn't changed.

| | Journeys with an end-to-end test |
|---|---|
| Before | 60 of 148 (41%) |
| Now | 148 of 148 (100.0%) |

Writing them turned up six product bugs, in six of these journeys, and fixing those turned up a seventh. All are fixed on this branch and described at the end; every test here now has to pass.

How a journey counts:
- a test in `npm run test:e2e` drives the built extension in a real Chromium, and
- it checks the result the user would see: the page, the popup, a file on disk or the stored step they show.

Unit tests don't count, and neither does `npm run test:live`, which isn't part of the normal run. A test that only touches part of a journey didn't count at the start either.

Test titles in the `journeys-*.spec.js` files begin with the IDs below.

## Recording control

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| RC01 | Start in the popup records the tab in front, and the popup closes | extension: clicking Start records the active tab (T-70) | same |
| RC02 | Start on a Chrome page is refused with a message | – | journeys-recording: RC02 |
| RC03 | The popup shows Ready, Recording or Stopped, with only the buttons that apply | extension: T-70; release-1110: popup state | same |
| RC04 | Pause and Resume with the popup's buttons | – | journeys-recording: RC04 |
| RC05 | Nothing done while paused is recorded | release-1110: pause and resume | same |
| RC06 | Stop in the popup opens the review page with the steps | extension: full workflow | same |
| RC07 | Screenshot with the popup's button | – | journeys-recording: RC07 RC08 |
| RC08 | The popup counts steps, screenshots and time during a recording | – | journeys-recording: RC07 RC08 |
| RC09 | The popup lists the live steps, newest in view | defect-regressions: T-69 | same |
| RC10 | The floating panel appears with a running timer and goes away on Stop | – | journeys-recording: RC10 |
| RC11 | Pause and Resume with the panel's buttons | – | journeys-recording: RC11 RC13 |
| RC12 | Screenshot with the panel's button, leaving open menus as they are | defect-regressions: T-66 | same |
| RC13 | Stop with the panel's button | – | journeys-recording: RC11 RC13 |
| RC14 | Move the panel by mouse or arrow keys; it stays there on the next page | – | journeys-recording: RC14 |
| RC15 | Keyboard shortcut: screenshot | – | journeys-recording: RC15 RC16 RC17 |
| RC16 | Keyboard shortcut: pause and resume | – | journeys-recording: RC15 RC16 RC17 |
| RC17 | Keyboard shortcut: stop | – | journeys-recording: RC15 RC16 RC17 |
| RC18 | The toolbar badge shows recording, paused and off | – | journeys-recording: RC18 |
| RC19 | Recording carries on after the page changes | defect-regressions: T-17 | same |
| RC20 | A paused recording stays paused after the page changes | – | journeys-recording: RC20 |
| RC21 | Nothing done in other tabs is recorded | – | journeys-recording: RC21 |
| RC22 | Closing the recorded tab stops the recording and keeps the steps | release-1110: T-83 | same |
| RC23 | A recording carries on after Chrome restarts the background worker | – | journeys-recording: RC23 |
| RC24 | After a browser crash the steps are kept and marked "Ended unexpectedly" | – | journeys-recording: RC24 |
| RC25 | Text typed just before Stop is kept | defect-regressions: Stop right after typing | same |

## Capturing actions

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| AC01 | Click, named by the visible text | defect-regressions: A button after label/input pairs | same |
| AC02 | Typing in a labelled field | defect-regressions: Q-1, T-50 | same |
| AC03 | Enter in a search box or form comes after its text, once | defect-regressions: Q-1, T-50, T-74 | same |
| AC04 | Sending a form with its button is one step | defect-regressions: A button after label/input pairs | same |
| AC05 | Choosing from a dropdown | – | journeys-recording: AC05 AC06 AC07 |
| AC06 | Ticking and unticking a checkbox | – | journeys-recording: AC05 AC06 AC07 |
| AC07 | Choosing a radio button | – | journeys-recording: AC05 AC06 AC07 |
| AC08 | Typing a date is one step with the final date | release-1110: T-85 | same |
| AC09 | Typing several lines in a text box | – | journeys-recording: AC09 |
| AC10 | Choosing a file to upload | – | journeys-recording: AC10 |
| AC11 | Escape | defect-regressions: E-5 | same |
| AC12 | Right-click | defect-regressions: E-5 | same |
| AC13 | Drag and drop, naming the item and the target | defect-regressions: E-5 | same |
| AC14 | Repeated clicks are each recorded | defect-regressions: Q-2 | same |
| AC15 | Following a link adds a Navigate step | – | journeys-recording: AC15 |
| AC16 | A route change in a single-page app, and Back, add Navigate steps | – | journeys-recording: AC16 |
| AC17 | Fields and buttons inside web components | release-1110: T-77 | same |
| AC18 | Actions inside an iframe | locator-screens: review page | same; also journeys-recording: "every kind of frame" |
| AC19 | Naming a field at the prompt | defect-regressions: T-22 | same |
| AC20 | "Name later" at the prompt keeps the step | defect-regressions: F-4 | same |
| AC21 | Clicks and submits made by page scripts are not recorded | defect-regressions: T-25; release-1110: T-80 | same |

## Screenshots

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| SH01 | A screenshot becomes a step whose thumbnail opens the full picture | – | journeys-review: SH01 |
| SH02 | Automatic screenshots every few seconds | – | journeys-review: SH02 |
| SH03 | Automatic screenshot when the page changes | – | journeys-review: SH03 |
| SH04 | JPEG capture format | – | journeys-review: SH04 |
| SH05 | The floating panel comes back even when a capture fails | defect-regressions: T-05 | same |

## Privacy

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| PR01 | Passwords, PINs, codes and card fields are masked in steps and all exports | release-1110: T-77 | same |
| PR02 | Card numbers, emails, phone numbers and SSNs typed in ordinary fields are masked | – | journeys-review: PR02 |
| PR03 | Names and addresses are masked only when the option is on | defect-regressions: E-7 | same |
| PR04 | Tokens in page addresses never reach storage or exports | release-1110: T-76 | same |
| PR05 | Sensitive fields are covered in screenshots | defect-regressions: E-4 | same |
| PR06 | With that option off, fields are not covered | – | journeys-review: PR06 |
| PR07 | No screenshot while a password or card field has focus | defect-regressions: T-03 | same |
| PR08 | The Privacy Audit lists what was masked | – | journeys-review: PR08 |
| PR09 | "Hide an area" is burned into the stored screenshot | defect-regressions: E-4 "Hide an area" | same |
| PR10 | "Remove last box" and "Cancel" leave the screenshot alone | – | journeys-review: PR10 |
| PR11 | The extension's pages can't reach the web | release-1110: T-79 | same |

## API call capture

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| AP01 | Every request is recorded with its status | defect-regressions: T-57 | same |
| AP02 | "Failed requests only" drops the successful ones | defect-regressions: T-57 | same |
| AP03 | Emails and tokens in a request address are masked | release-1110: T-81 | same |
| AP04 | API calls show on the review page and in every export with their status | – | journeys-exports: AP04 |

## Locator capture

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| LC01 | The popup's switch turns it on for the next recording, and the review page shows confidence, Selenium and Playwright | – | journeys-exports: LC01 |
| LC02 | Iframes, drag targets and steps without a locator are labelled | locator-screens: review page | same |
| LC03 | Switched off, steps, review page and CSV have no locators | – | journeys-exports: LC03 |
| LC04 | Saved locators find the right element when the page is opened again | – | journeys-exports: LC04 |
| LC05 | Locators are in all five exports | – | journeys-exports: LC05 |
| LC06 | Locators for a password field never hold what was typed | locator-screens: review page | same |

## Review page

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| RV01 | Opens with every step and the right count | functionality: step count | same |
| RV02 | An unknown or missing session gives an error message | functionality: invalid sessionId, no sessionId | same |
| RV03 | Renaming the session is saved | functionality: session name | same |
| RV04 | Report details (author, test case, build, environment, ticket) are saved | – | journeys-review: RV04 RV06; with a save folder, journeys-folder: BK06 RV04 |
| RV05 | The last author is filled in for the next recording and goes into its export; an older, restored or blank session stays without one | – | journeys-review: RV05 |
| RV06 | Editing the start and end time | – | journeys-review: RV04 RV06 |
| RV07 | Editing a step's description | – | journeys-review: RV07 |
| RV08 | Pass and Fail with an actual result, and the summary | – | journeys-review: RV08 |
| RV09 | Searching the steps | functionality: filter input | same |
| RV10 | Filtering by action | functionality: action filter | same |
| RV11 | Filtering by "Failed steps" and "Needs a name", and Clear | – | journeys-review: RV11 |
| RV12 | Deleting a step, then Undo by link, button and Ctrl+Z | – | journeys-review: RV12 |
| RV13 | Deleting several selected steps | – | journeys-review: RV13 |
| RV14 | Adding a step at the end | – | journeys-review: RV14 RV15 |
| RV15 | Adding a step in the middle with a picture | – | journeys-review: RV14 RV15 |
| RV16 | Reordering with the arrow buttons and arrow keys | – | journeys-review: RV16 |
| RV17 | Reordering by dragging | – | journeys-review: RV17 |
| RV18 | Table view: editing a cell, and the view is remembered | – | journeys-review: RV18 |
| RV19 | Naming a "Needs a name" step | – | journeys-review: RV19 |
| RV20 | "Copy steps" puts the numbered list on the clipboard | – | journeys-review: RV20 |
| RV21 | "Done" saves the last edit and closes the page | – | journeys-review: RV21 |
| RV22 | Theme switch on the review page is remembered and shared with the popup | – | journeys-review: RV22 |

## Exports

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| EX01 | Word file from the review page | release-1110: exports land on disk | same |
| EX02 | PDF file from the review page | release-1110: exports land on disk | same |
| EX03 | Spreadsheet file from the review page | release-1110: exports land on disk | same |
| EX04 | Markdown file from the review page | release-1110: exports land on disk | same |
| EX05 | JSON file from the review page | release-1110: exports land on disk | same |
| EX06 | Every format has the same steps, in order, with the review page's numbers | – | journeys-exports: EX06 |
| EX07 | Report details and Pass/Fail results are in every format | – | journeys-exports: EX07 |
| EX08 | Special characters come out as typed | – | journeys-exports: EX08 |
| EX09 | A value starting with "=" can't run as a formula in the spreadsheet | – | journeys-exports: EX09 |
| EX10 | Leaving screenshots out | – | journeys-exports: EX10 EX11 |
| EX11 | Smaller screenshots | – | journeys-exports: EX10 EX11 |
| EX12 | Preview shows the first five steps | – | journeys-exports: EX12 |
| EX13 | Cancelling an export | – | journeys-exports: EX13 |
| EX14 | JSON export from the popup | functionality: popup export JSON | same |
| EX15 | Word, PDF, spreadsheet and Markdown export from the popup | – | journeys-exports: EX15 EX16 |
| EX16 | The popup remembers the last format | – | journeys-exports: EX15 EX16 |
| EX17 | Ctrl+Enter exports the selected session | – | journeys-exports: EX17 |
| EX18 | Export image quality | – | journeys-exports: EX18 |

## Sessions in the popup

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| SE01 | A finished recording is listed | functionality: session appears | same |
| SE02 | Searching the sessions | – | journeys-popup: SE02 SE03 |
| SE03 | The selected session shows its steps, date and size | – | journeys-popup: SE02 SE03 |
| SE04 | "View steps" opens the review page | functionality: view steps | same |
| SE05 | Deleting a session | functionality: deleting a session | same |
| SE06 | "Clear all" | defect-regressions: T-72 | same |
| SE07 | Storage used and the breakdown by session | – | journeys-popup: SE07 |
| SE08 | "Clean up > 30 days" deletes only old sessions | – | journeys-popup: SE08 |
| SE09 | With no recordings, the Export tab says so | – | journeys-popup: SE09 |
| SE10 | A warning shows above 85% storage | – | journeys-storage: SE10 SE11 |
| SE11 | When storage is full, the recording pauses and says why | – | journeys-storage: SE10 SE11 |

## Settings and popup

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| ST01 | A changed setting applies without "Save now" | defect-regressions: T-67 | same |
| ST02 | Settings survive a restart of the background worker | defect-regressions: Settings survive | same |
| ST03 | Settings are still there when the popup reopens | functionality: maxSessions, autoScreenshot | same |
| ST04 | The Fast and Documentation profiles | – | journeys-popup: ST04 ST12 |
| ST05 | Exporting settings and importing them, saved only on "Save now" | – | journeys-popup: ST05 |
| ST06 | A wrong settings file is refused | – | journeys-popup: ST06 |
| ST07 | "Keep recordings after stopping" off discards the recording and says so | – | journeys-popup: ST07 |
| ST08 | The oldest recordings beyond the limit are deleted, and the popup says so | – | journeys-popup: ST08 |
| ST09 | "Include timestamps" off | – | journeys-popup: ST09 |
| ST10 | "Smart duplicate detection" on and off | – | journeys-popup: ST10 |
| ST11 | "Ask for missing field names" off | defect-regressions: E-6 | same |
| ST12 | "Screenshot before navigation" is available only with auto-capture on | – | journeys-popup: ST04 ST12 |
| ST13 | A screenshot interval outside 1 to 60 is refused | – | journeys-popup: ST13 |
| ST14 | Theme switch in the popup | extension: popup theme toggle | same |
| ST15 | The keyboard shortcuts list opens and closes | – | journeys-popup: ST15 ST17 |
| ST16 | Switching tabs by mouse | functionality: Export tab, Settings tab | same |
| ST17 | Switching tabs by keyboard | – | journeys-popup: ST15 ST17 |

## Backup and save folder

| ID | Journey | Covered at the start by | Covered now by |
|---|---|---|---|
| BK01 | Backup, "Clear all", restore | defect-regressions: T-72 | same |
| BK02 | A crafted backup is refused or made safe | release-1110: T-78 | same |
| BK03 | A file that isn't a backup is refused and nothing is lost | – | journeys-popup: BK03 BK04 |
| BK04 | Saying no to the restore question changes nothing | – | journeys-popup: BK03 BK04 |
| BK05 | Choosing a save folder moves the existing sessions into it | – | journeys-folder: BK05 BK07 BK08 |
| BK06 | With a folder, recordings and screenshots are saved there and in backups | defect-regressions: T-73 | same, and journeys-folder: BK06 |
| BK07 | With a folder, renaming, deleting a step and deleting a session reach the folder | – | journeys-folder: BK05 BK07 BK08 |
| BK08 | Lost folder access shows a banner, and "Re-authorize" brings the sessions back | – | journeys-folder: BK05 BK07 BK08 |

## Bugs the tests found, and their fixes

Each has a test that failed before the fix. Priorities use the scale in TODO.md.

| # | Priority | What happened | Steps | Test | Cause | Fix |
|---|---|---|---|---|---|---|
| 1 | P1 | With a save folder set, pressing Stop in the popup mostly opened a review page that said "Session not found" or had no steps. It happened in 27 of 32 tries. A reload showed the steps | 1. Choose a save folder. 2. Record a click. 3. Open the popup and press Stop | journeys-folder: BK06; unit: stop-with-save-folder | The popup moves the session from Chrome's storage to the folder while the review page is reading it. "Is it still in Chrome's storage?" and the read after it were separate steps | Everything a page does with recordings takes one Web Lock (`withLock` in fs-storage.js), and the move switches to the folder's copy before it empties the other, so a popup closed halfway loses nothing. Edits go to the copy that is being read |
| 2 | P2 | A cleared Pass or Fail came back after a reload, and the export still had it. In the same way, "Needs a name" came back on a step that was marked first and named after | 1. Press Pass on a step. 2. Press Pass again to clear it. 3. Export, or reload the page | journeys-review: RV08, RV19 | `updateStep` merges the step into the stored one, so a field missing from it stayed | The review page sets a removed field to `undefined`, which the merge carries over and saving drops |
| 3 | P2 | The review page filled in the last author, but the export said "Author: N/A" unless the field was clicked and left | 1. Enter an author on one session. 2. Record another. 3. Export it without touching Author | journeys-review: RV05 | The remembered name was only put in the box, never saved | A new recording is created with it, so the page and the exports show the same |
| 4 | P2 | Typing in a rich-text editor (contenteditable) was not recorded; only the click into it was. The app didn't say so | 1. Record on a page with such an editor. 2. Type in it. 3. Stop | journeys-recording and rich-text-editors: "Not in the list"; unit: rich-text, typed-text | `commitInput` read `element.value`, which these editors don't have | The user's own input events say what goes in, and the editor's text is read to see where it landed (typed-text.js). That part is masked like a field's and recorded when typing stops, the focus leaves, or the page empties or locks the editor. Its text is kept out of names, labels and locators |
| 5 | P3 | "Delete selection" stayed on after a bulk delete, with nothing selected | 1. Select a step. 2. Press "Delete selection" | journeys-review: RV13 | Nothing refreshed the button after the delete | Every redraw of the steps sets it from the steps that are selected |
| 6 | P3 | Choosing a file read `Type "C:\fakepath\photo.png" in Photo` | 1. Record choosing a file. 2. Stop | journeys-recording: AC10; unit: rich-text | Chrome's stand-in path was recorded as typed text | The names come from the chosen files |
| 7 | P1 | With a save folder set, the test case ID, build, environment and ticket entered on the review page were lost, and so was "Ended unexpectedly" on a recording cut short | 1. Choose a save folder. 2. Record and stop. 3. Enter a test case ID. 4. Reload the page, or export | journeys-folder: BK06 RV04, BK06 RC24; unit: file-sync, stop-with-save-folder | `writeSession` in file-sync.js copied a fixed list of the session's fields, and these came later | It saves everything the session holds, except the steps and screenshots (stored on their own) and the old tab number |

Bug 1 is a matter of timing, so its first four tests were run ten times over: 100 recordings stopped in the popup with a save folder, 20 of them with four pictures each, and every review page opened with all its steps. The unit tests also run the move and the reading in 40 different orders and close the popup after each of its first 60 storage calls.

Not covered by fix 4:
- Google Docs and other editors that draw their own text, where the page has no text to read.
- In Chrome before 119: frames without an address of their own (`about:blank`, `srcdoc`, `blob:`, `data:`), as in older TinyMCE and CKEditor setups, on a page that loads while a recording runs. From 119 on they are recorded (journeys-recording: "every kind of frame"). To run the tests in an older Chromium, put `[playwright: 1.38.1]` in the commit message or set `CHROME_PATH`.
- Enter in a chat box is not a step of its own, though the message it sent is.
- The same message sent twice in a row is one step, even minutes apart: "Smart duplicate detection" (ST10) has no time limit for typing.
- A step says what was typed in an editor, not where, or what it replaced: `Type "Thursday" in Title`.
- When everything typed is undone or deleted after its step was made, the step stays and no later one says that the text is gone. Undoing or deleting part of it adds a step with what is left.
- Text that a page button puts in by itself, also an emoji: the click is a step, the text is not. The same goes for a suggestion that the page writes behind the cursor and the user accepts.
- Editors that act on the key press itself and stop the browser's own input events: nothing is recorded there.
- A pick from a list counts as the user's when it takes the place of a word that starts with a sign like @ or :, within half a second of a click, Enter or Tab, on one line of up to 60 characters. Otherwise the step holds what was typed.
- In a sheet made of inline boxes with no space between them, a step can include the text of the boxes next to it (P3).
- A button or group named after a heading or legend that has a filled secret editor inside it takes the secret into its name. Rare in real pages (P3).

In a step, " … " stands for text that the page or a colleague put between the user's own words.

The ways an editor's text can change are listed, with the step each gives, in tests/content/typed-text.test.js (`SITUATIONS`); the same file makes thousands of random edits and checks that no letter of anybody else's is taken for the user's. tests/e2e/rich-text-editors.spec.js types in Quill 2, TinyMCE 8 (framed and inline), CKEditor 5, ProseMirror and Lexical, from npm (`npm ci --prefix tests/e2e/editors`; without it those tests are skipped). They are for the tests only and never part of the extension.

Masked on purpose, though not always a secret: a field without a name, id, label or placeholder takes its name from the words next to it, and any secret word in those hides its value ("Forgot your password?", "Token name", "Boarding pass holder"). A looser rule was tried and showed real secrets ("What is your PIN?"), found by the third review as a P1.

A separate review of these fixes then found the following, each now with a test that failed before its fix (journeys-recording: "Not in the list"; unit: rich-text):

| Priority | What happened | Fix |
|---|---|---|
| P1 | A secret typed in an editor that locks itself on Enter or when left, or in a frame in design mode, was stored as the step's label and exported in JSON. Without a name on the editor, the text became the field's name too, and a click on a card holding the editor took it as well | One test for "is this an editor" (`TestSnapperEditors` in selector.js) for all content scripts. It knows design mode and remembers the editors typed in. Screenshots cover both kinds |
| P1 | In an editor without a name, the naming prompt opened at every pause and put the cursor back at the start, so the rest was typed in front | An editor never opens the prompt. Its step is "Unnamed field", to name on the review page |
| P2 | Text typed in a click-to-edit field was lost when the page closed the field within 0.8 seconds | The text is kept at each change |
| P2 | A step held the editor's whole text: the mail being answered, or the first 5,000 characters of a document | Only the part that was typed is recorded |
| P2 | A text box under a "Password" label that isn't linked to it was saved in the clear (also in older versions) | The name the step shows is checked too, not only the field's own attributes and linked labels |
| P1 | Replacing selected text recorded only the letters that differed: "raft 2" for "Draft 2" typed over "Draft 1", "75" for 175 over 150 (from the row above; found by the second review) | Typing over a selection counts as replacing all of it, and a step always starts and ends with a whole word, never inside an emoji |
| P2 | Clicking the card around an editor named "Password" that already held a secret when the recording began saved the secret as the card's name (second review) | The names of the editors inside what was clicked are checked as well |
| P1 | Making selected text bold, italic or underlined recorded it as typed (from the row on replaced text; found by the third review) | A change that only formats is never typing, and neither is one that leaves the text as it was |
| P1 | Text that the page or a colleague added right next to the typing was recorded as typed: a quoted mail, a template, a line in a shared document (fourth review) | The code compared the text before and after and guessed whose the difference was. It now records only what an input event of the user's own accounts for; every other change is the page's |
| P2 | Opening a session without an author wrote the last author into it, also into a colleague's from a backup (first review) | A new recording gets the last author at Start. The review page shows what the session holds and only offers the name |
| P2 | Nothing was recorded in frames without an address of their own that load during a recording (first review) | The recorder is registered with `matchOriginAsFallback`. It also listens again when the page fills such a frame later |
| P2 | A step in a frame with a `data:` address stored the frame's whole content, a filled password included (seventh review; on master too) | `sanitizeUrl` keeps only the kind of such an address. Restoring a backup and writing to the save folder do the same for older sessions |
| P3 | One word that a page's button put in place of the word just typed, in the instant of the click, was taken for an automatic correction and recorded (found by the editor tests of the sixth round) | Only the instant after a key press or paste counts as a correction, not after a click |
| P2 | Plain text pasted in TinyMCE over one's own word kept the old word in the step (sixth review) | The paste lands in TinyMCE's own box first. When the text then reads as before the paste with just the pasted piece put in, that alone counts as what the user did |
| P1 | Plain text pasted in TinyMCE gave a second step with the pasted words (fifth review) | TinyMCE puts a box of its own in the text between the two events of a paste. When the second event comes, what the first one had put aside is taken back |
| P2 | Letters composed for Japanese, Tamil or Hindi and then given up were recorded, and the sentence was split (fifth review) | A composition left empty is the user's own deletion |
| P3 | A secret asked for only by the words next to a CKEditor or TinyMCE editor was not masked (fifth review) | These editors name themselves when the page doesn't. For those names, the words beside the editor and the label of the field it replaced also count, for masking only |
| P3 | A line made into a heading that the page shows in capitals was recorded whole (fourth review) | Capitals and white space don't count as a change |
| P3 | Picking from a list with Enter recorded the text before the pick when the pick was shorter (":thumbsup" to an emoji) | Only text that the page took away counts as sent |

Seen on the way, without a test: export image quality "Auto" looks only at the top left 200 by 200 pixels to tell text from photos, so a page of text with an empty corner is saved as JPEG (`detectContentType` in image-processor.js, P3).

## What the tests stand in for

- **Folder picker and folder permission (BK05 to BK08):** these are Chrome's own windows. The picker is answered with a folder in the browser's private file system and the permission with a set reply. The files are really written and read, but a folder on a real disk may be slower or faster.
- **Keyboard shortcuts (RC15 to RC17):** pressed for real on Linux with xdotool, as in the `End-to-end journeys` workflow. Without xdotool the test checks that Chrome has the keys bound and hands the command to the background.
- **Start in the popup:** a test can't open the real popup bubble, so the popup page is opened in a tab, as in the older tests.
- **Old sessions (SE02, SE08, ST08):** come from a made-up backup file restored in the popup.
- **Crash (RC24):** the browser process is killed. Not run on Windows.

## Running them

`npm run build && npm run test:e2e` runs everything. The `End-to-end journeys` workflow does the same on this branch and by hand, split over four jobs. In the last commit message, `[only: words]` runs just the matching tests, `[repeat: n]` runs each n times, and `[source: full commit id]` runs them on an older commit's source, to show that a new test fails without its fix.
