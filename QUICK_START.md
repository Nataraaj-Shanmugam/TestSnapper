# TestSnapper Quick Start

From install to your first exported test document in about five minutes.

---

## 1. Install

**From the Chrome Web Store** — open
[TestSnapper](https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala),
click **Add to Chrome**, then pin the icon from the puzzle-piece menu.

**From source**
```bash
npm run setup        # install, download libs, build → dist/
```
Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `dist/`.

---

## 2. Record

1. Open the site you want to test.
2. Click the TestSnapper icon and press **Start**.
   The status turns **green — Recording**, and a small floating panel appears on the page with
   Pause, Stop and Screenshot buttons.
3. Test as normal. TestSnapper records:
   - clicks on buttons, links and other controls
   - what you type (recorded once you pause typing, or press Enter)
   - dropdown choices, checkboxes and radio buttons
   - form submits, Enter and Escape, right-clicks, drag and drop, and page changes
4. Take a screenshot whenever the screen shows something worth keeping: **Capture Screenshot** in the
   popup, the camera button on the floating panel, or `Ctrl+Shift+S`.
5. If TestSnapper can't find a field's name it asks you. Type a name, or choose **Name later** to keep
   the step as "Unnamed field" and fix it on the review page.

Need to do something you don't want recorded (logging in, setting up data)? Press **Pause**, do it,
then **Resume**.

---

## 3. Stop and review

Press **Stop** (popup, floating panel, or `Ctrl+Shift+E`). The review page opens.

- **Top panel** — session name, author, start and end time, and optional test case ID, build,
  environment and ticket; export format and options.
- **Pass / Fail** — mark each step; a failed step gets a box for what actually happened. The
  panel totals them, and the exports include them.
- **Copy steps** — a numbered list for pasting into a ticket.
- **Hide an area** — open a screenshot, drag boxes over anything that shouldn't be shared, save.
- **Steps** — edit a field name or value in place; drag the `⋮⋮` handle or use ▲/▼ to reorder;
  the **+** between steps adds one there; tick several and **Delete Selection**.
- **Undo / redo** any edit, addition, deletion or reorder.
- **Search and filters** narrow the list by text, action type, failed steps or steps that need a name;
  **Cards / Table** switches the view.
- **Privacy Audit** lists every value that was masked and flags masked steps that also have a
  screenshot. Sensitive form fields are covered in screenshots automatically; use **Hide an area**
  for anything else on the page.

Changes save as you go. You can reopen any session later from the popup's **Export** tab → **View Steps**.

---

## 4. Export

Choose a format in the top panel and press **Export Documentation**.

| Format | Good for |
|---|---|
| **Word (.docx)** | Test cases, bug reports, anything you'll edit further |
| **PDF** | Sharing and archiving a fixed copy |
| **CSV** | Spreadsheets and test-management imports (*Step, Action, Field Name, Value, URL, Result, Actual Result*) |
| **JSON** | Processing steps in your own tools |
| **Markdown** | Wikis, tickets and pull requests |

Under **Configure Export** you can leave screenshots out or shrink them (Full, 800px, 400px), and
**Preview** shows the first five steps as they'll appear. Files are named after the session.

You can also export from the popup: **Export** tab → pick a session → choose a format → **Export Session**.

---

## Keyboard shortcuts

| Action | Windows / Linux | macOS |
|---|---|---|
| Capture screenshot | `Ctrl+Shift+S` | `Cmd+Shift+S` |
| Pause / resume | `Ctrl+Shift+U` | `Cmd+Shift+U` |
| Stop recording | `Ctrl+Shift+E` | `Cmd+Shift+E` |

The keyboard icon in the popup header lists them; change them at `chrome://extensions/shortcuts`.

---

## Settings worth knowing

Popup → **Settings**:

| Setting | What it does |
|---|---|
| **Profile** | *Fast* (fewest screenshots), *Documentation* (most evidence) or *Custom* |
| **Auto-Capture Screenshots** | A screenshot every 1–60 seconds while recording |
| **Screenshot Before Navigation** | Captures each page as you leave it |
| **Smart Duplicate Detection** | Drops events that fire twice; deliberate repeat clicks are kept |
| **Ask for missing field names** | Off: no prompt while recording; name the fields afterwards (review filter *Needs a name*) |
| **Cover sensitive fields in screenshots** | Blacks out password, card and ID fields that hold a value (on by default) |
| **Also mask names and addresses** | Masks name, address and postcode fields too (off by default) |
| **Screenshot Capture Format** | PNG (sharpest) or JPEG (smaller) |
| **API Call Capture** | Records method, URL and status of the tab's XHR/fetch calls — all, or failures only |
| **Keep recordings after stopping** | Turn off to discard each recording when you press Stop |
| **Delete oldest recordings beyond** | Keep 10, 25, 50 or 100 sessions |
| **Export Image Quality** | Auto, High or Standard for Word/PDF screenshots |

Settings can be exported and imported as a file (**Export** / **Import** next to *Profile*), and
**Backup All Data** saves every session to one file.

---

## Privacy in one paragraph

Everything stays in your browser; TestSnapper makes no network requests. Passwords, card numbers,
SSNs, security codes, dates of birth, phone numbers and email addresses are masked **before** they
are saved, and tokens are stripped from URLs. In screenshots, sensitive form fields are blacked out
automatically; text shown elsewhere on the page is not detected, so check screenshots before sharing
and use **Hide an area** where needed. See [PRIVACY_POLICY.md](PRIVACY_POLICY.md).

---

## Troubleshooting

| Problem | Try |
|---|---|
| Nothing is recorded | Reload the page and start again. `chrome://` pages and the Chrome Web Store can't be recorded. |
| Local `file://` page doesn't record | `chrome://extensions` → TestSnapper → Details → **Allow access to file URLs** |
| A screenshot is missing | Keep the recorded tab in front; screenshots are skipped while a password or payment field is focused |
| Word file has no formatting | The docx library didn't load and a basic `.doc` was produced — reinstall, or run `npm run setup-libs` and rebuild |
| Storage warning in the popup | Export what you need, then *Clean up > 30 days*, *Delete Selected* or *Clear All*; or switch screenshots to JPEG |

---

## Tips

- **Name fields clearly** when prompted — "Billing ZIP code", not "input1". It's what readers see.
- **Record one flow per session** ("Login", "Checkout") and give it a name on the review page.
- **Pause for setup** so the document contains only the steps you're describing.
- **Take screenshots at checkpoints** — the result of an action is usually more useful than the action.

---

More: [README.md](README.md) · [PRIVACY_POLICY.md](PRIVACY_POLICY.md) ·
[Report an issue](https://github.com/Nataraaj-Shanmugam/TestSnapper/issues)

*TestSnapper 1.1.8*
