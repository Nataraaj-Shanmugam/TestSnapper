# TestSnapper user journeys and their end-to-end tests

Every journey the extension offers on master c19fe18 (1.1.11), listed from the code before any new test was written. The total is fixed at 148.

**At the start: 60 of 148 covered (41%).**

How a journey counts as covered:
- a test in `npm run test:e2e` drives the built extension in a real Chromium, and
- it checks the result the user would see: the page, the popup, a file on disk or the stored step they show.

Unit tests don't count, and neither does `npm run test:live`, which isn't part of the normal run. A test that only touches part of a journey doesn't count either.


## Recording control

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| RC01 | Start in the popup records the tab in front, and the popup closes | extension: clicking Start records the active tab (T-70) | same |
| RC02 | Start on a Chrome page is refused with a message | – | **not covered** |
| RC03 | The popup shows Ready, Recording or Stopped, with only the buttons that apply | extension: T-70; release-1110: popup state | same |
| RC04 | Pause and Resume with the popup's buttons | – | **not covered** |
| RC05 | Nothing done while paused is recorded | release-1110: pause and resume | same |
| RC06 | Stop in the popup opens the review page with the steps | extension: full workflow | same |
| RC07 | Screenshot with the popup's button | – | **not covered** |
| RC08 | The popup counts steps, screenshots and time during a recording | – | **not covered** |
| RC09 | The popup lists the live steps, newest in view | defect-regressions: T-69 | same |
| RC10 | The floating panel appears with a running timer and goes away on Stop | – | **not covered** |
| RC11 | Pause and Resume with the panel's buttons | – | **not covered** |
| RC12 | Screenshot with the panel's button, leaving open menus as they are | defect-regressions: T-66 | same |
| RC13 | Stop with the panel's button | – | **not covered** |
| RC14 | Move the panel by mouse or arrow keys; it stays there on the next page | – | **not covered** |
| RC15 | Keyboard shortcut: screenshot | – | **not covered** |
| RC16 | Keyboard shortcut: pause and resume | – | **not covered** |
| RC17 | Keyboard shortcut: stop | – | **not covered** |
| RC18 | The toolbar badge shows recording, paused and off | – | **not covered** |
| RC19 | Recording carries on after the page changes | defect-regressions: T-17 | same |
| RC20 | A paused recording stays paused after the page changes | – | **not covered** |
| RC21 | Nothing done in other tabs is recorded | – | **not covered** |
| RC22 | Closing the recorded tab stops the recording and keeps the steps | release-1110: T-83 | same |
| RC23 | A recording carries on after Chrome restarts the background worker | – | **not covered** |
| RC24 | After a browser crash the steps are kept and marked "Ended unexpectedly" | – | **not covered** |
| RC25 | Text typed just before Stop is kept | defect-regressions: Stop right after typing | same |

## Capturing actions

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| AC01 | Click, named by the visible text | defect-regressions: A button after label/input pairs | same |
| AC02 | Typing in a labelled field | defect-regressions: Q-1, T-50 | same |
| AC03 | Enter in a search box or form comes after its text, once | defect-regressions: Q-1, T-50, T-74 | same |
| AC04 | Sending a form with its button is one step | defect-regressions: A button after label/input pairs | same |
| AC05 | Choosing from a dropdown | – | **not covered** |
| AC06 | Ticking and unticking a checkbox | – | **not covered** |
| AC07 | Choosing a radio button | – | **not covered** |
| AC08 | Typing a date is one step with the final date | release-1110: T-85 | same |
| AC09 | Typing several lines in a text box | – | **not covered** |
| AC10 | Choosing a file to upload | – | **not covered** |
| AC11 | Escape | defect-regressions: E-5 | same |
| AC12 | Right-click | defect-regressions: E-5 | same |
| AC13 | Drag and drop, naming the item and the target | defect-regressions: E-5 | same |
| AC14 | Repeated clicks are each recorded | defect-regressions: Q-2 | same |
| AC15 | Following a link adds a Navigate step | – | **not covered** |
| AC16 | A route change in a single-page app, and Back, add Navigate steps | – | **not covered** |
| AC17 | Fields and buttons inside web components | release-1110: T-77 | same |
| AC18 | Actions inside an iframe | locator-screens: review page | same |
| AC19 | Naming a field at the prompt | defect-regressions: T-22 | same |
| AC20 | "Name later" at the prompt keeps the step | defect-regressions: F-4 | same |
| AC21 | Clicks and submits made by page scripts are not recorded | defect-regressions: T-25; release-1110: T-80 | same |

## Screenshots

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| SH01 | A screenshot becomes a step whose thumbnail opens the full picture | – | **not covered** |
| SH02 | Automatic screenshots every few seconds | – | **not covered** |
| SH03 | Automatic screenshot when the page changes | – | **not covered** |
| SH04 | JPEG capture format | – | **not covered** |
| SH05 | The floating panel comes back even when a capture fails | defect-regressions: T-05 | same |

## Privacy

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| PR01 | Passwords, PINs, codes and card fields are masked in steps and all exports | release-1110: T-77 | same |
| PR02 | Card numbers, emails, phone numbers and SSNs typed in ordinary fields are masked | – | **not covered** |
| PR03 | Names and addresses are masked only when the option is on | defect-regressions: E-7 | same |
| PR04 | Tokens in page addresses never reach storage or exports | release-1110: T-76 | same |
| PR05 | Sensitive fields are covered in screenshots | defect-regressions: E-4 | same |
| PR06 | With that option off, fields are not covered | – | **not covered** |
| PR07 | No screenshot while a password or card field has focus | defect-regressions: T-03 | same |
| PR08 | The Privacy Audit lists what was masked | – | **not covered** |
| PR09 | "Hide an area" is burned into the stored screenshot | defect-regressions: E-4 "Hide an area" | same |
| PR10 | "Remove last box" and "Cancel" leave the screenshot alone | – | **not covered** |
| PR11 | The extension's pages can't reach the web | release-1110: T-79 | same |

## API call capture

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| AP01 | Every request is recorded with its status | defect-regressions: T-57 | same |
| AP02 | "Failed requests only" drops the successful ones | defect-regressions: T-57 | same |
| AP03 | Emails and tokens in a request address are masked | release-1110: T-81 | same |
| AP04 | API calls show on the review page and in every export with their status | – | **not covered** |

## Locator capture

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| LC01 | The popup's switch turns it on for the next recording, and the review page shows confidence, Selenium and Playwright | – | **not covered** |
| LC02 | Iframes, drag targets and steps without a locator are labelled | locator-screens: review page | same |
| LC03 | Switched off, steps, review page and CSV have no locators | – | **not covered** |
| LC04 | Saved locators find the right element when the page is opened again | – | **not covered** |
| LC05 | Locators are in all five exports | – | **not covered** |
| LC06 | Locators for a password field never hold what was typed | locator-screens: review page | same |

## Review page

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| RV01 | Opens with every step and the right count | functionality: step count | same |
| RV02 | An unknown or missing session gives an error message | functionality: invalid sessionId, no sessionId | same |
| RV03 | Renaming the session is saved | functionality: session name | same |
| RV04 | Report details (author, test case, build, environment, ticket) are saved | – | **not covered** |
| RV05 | The last author is filled in for the next session and goes into its export | – | **not covered** |
| RV06 | Editing the start and end time | – | **not covered** |
| RV07 | Editing a step's description | – | **not covered** |
| RV08 | Pass and Fail with an actual result, and the summary | – | **not covered** |
| RV09 | Searching the steps | functionality: filter input | same |
| RV10 | Filtering by action | functionality: action filter | same |
| RV11 | Filtering by "Failed steps" and "Needs a name", and Clear | – | **not covered** |
| RV12 | Deleting a step, then Undo by link, button and Ctrl+Z | – | **not covered** |
| RV13 | Deleting several selected steps | – | **not covered** |
| RV14 | Adding a step at the end | – | **not covered** |
| RV15 | Adding a step in the middle with a picture | – | **not covered** |
| RV16 | Reordering with the arrow buttons and arrow keys | – | **not covered** |
| RV17 | Reordering by dragging | – | **not covered** |
| RV18 | Table view: editing a cell, and the view is remembered | – | **not covered** |
| RV19 | Naming a "Needs a name" step | – | **not covered** |
| RV20 | "Copy steps" puts the numbered list on the clipboard | – | **not covered** |
| RV21 | "Done" saves the last edit and closes the page | – | **not covered** |
| RV22 | Theme switch on the review page is remembered and shared with the popup | – | **not covered** |

## Exports

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| EX01 | Word file from the review page | release-1110: exports land on disk | same |
| EX02 | PDF file from the review page | release-1110: exports land on disk | same |
| EX03 | Spreadsheet file from the review page | release-1110: exports land on disk | same |
| EX04 | Markdown file from the review page | release-1110: exports land on disk | same |
| EX05 | JSON file from the review page | release-1110: exports land on disk | same |
| EX06 | Every format has the same steps, in order, with the review page's numbers | – | **not covered** |
| EX07 | Report details and Pass/Fail results are in every format | – | **not covered** |
| EX08 | Special characters come out as typed | – | **not covered** |
| EX09 | A value starting with "=" can't run as a formula in the spreadsheet | – | **not covered** |
| EX10 | Leaving screenshots out | – | **not covered** |
| EX11 | Smaller screenshots | – | **not covered** |
| EX12 | Preview shows the first five steps | – | **not covered** |
| EX13 | Cancelling an export | – | **not covered** |
| EX14 | JSON export from the popup | functionality: popup export JSON | same |
| EX15 | Word, PDF, spreadsheet and Markdown export from the popup | – | **not covered** |
| EX16 | The popup remembers the last format | – | **not covered** |
| EX17 | Ctrl+Enter exports the selected session | – | **not covered** |
| EX18 | Export image quality | – | **not covered** |

## Sessions in the popup

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| SE01 | A finished recording is listed | functionality: session appears | same |
| SE02 | Searching the sessions | – | **not covered** |
| SE03 | The selected session shows its steps, date and size | – | **not covered** |
| SE04 | "View steps" opens the review page | functionality: view steps | same |
| SE05 | Deleting a session | functionality: deleting a session | same |
| SE06 | "Clear all" | defect-regressions: T-72 | same |
| SE07 | Storage used and the breakdown by session | – | **not covered** |
| SE08 | "Clean up > 30 days" deletes only old sessions | – | **not covered** |
| SE09 | With no recordings, the Export tab says so | – | **not covered** |
| SE10 | A warning shows above 85% storage | – | **not covered** |
| SE11 | When storage is full, the recording pauses and says why | – | **not covered** |

## Settings and popup

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| ST01 | A changed setting applies without "Save now" | defect-regressions: T-67 | same |
| ST02 | Settings survive a restart of the background worker | defect-regressions: Settings survive | same |
| ST03 | Settings are still there when the popup reopens | functionality: maxSessions, autoScreenshot | same |
| ST04 | The Fast and Documentation profiles | – | **not covered** |
| ST05 | Exporting settings and importing them, saved only on "Save now" | – | **not covered** |
| ST06 | A wrong settings file is refused | – | **not covered** |
| ST07 | "Keep recordings after stopping" off discards the recording and says so | – | **not covered** |
| ST08 | The oldest recordings beyond the limit are deleted, and the popup says so | – | **not covered** |
| ST09 | "Include timestamps" off | – | **not covered** |
| ST10 | "Smart duplicate detection" on and off | – | **not covered** |
| ST11 | "Ask for missing field names" off | defect-regressions: E-6 | same |
| ST12 | "Screenshot before navigation" is available only with auto-capture on | – | **not covered** |
| ST13 | A screenshot interval outside 1 to 60 is refused | – | **not covered** |
| ST14 | Theme switch in the popup | extension: popup theme toggle | same |
| ST15 | The keyboard shortcuts list opens and closes | – | **not covered** |
| ST16 | Switching tabs by mouse | functionality: Export tab, Settings tab | same |
| ST17 | Switching tabs by keyboard | – | **not covered** |

## Backup and save folder

| ID | Journey | Covered at the start by | Now |
|---|---|---|---|
| BK01 | Backup, "Clear all", restore | defect-regressions: T-72 | same |
| BK02 | A crafted backup is refused or made safe | release-1110: T-78 | same |
| BK03 | A file that isn't a backup is refused and nothing is lost | – | **not covered** |
| BK04 | Saying no to the restore question changes nothing | – | **not covered** |
| BK05 | Choosing a save folder moves the existing sessions into it | – | **not covered** |
| BK06 | With a folder, recordings and screenshots are saved there and in backups | defect-regressions: T-73 | same |
| BK07 | With a folder, renaming, deleting a step and deleting a session reach the folder | – | **not covered** |
| BK08 | Lost folder access shows a banner, and "Re-authorize" brings the sessions back | – | **not covered** |
