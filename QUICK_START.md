# TestSnapper Quick Start

From install to your first exported test document in about five minutes. Not installed yet? See
[README.md](README.md#install).

## 1. Record

1. Open the site you want to test, click the TestSnapper icon and press **Start recording**.
   A floating panel appears on the page with a green **Recording** indicator.
2. Test as you normally would. Every click, entry, choice and page change becomes a step. Open the
   popup any time to see them under **Live steps**.
3. For a screenshot, press `Ctrl+Shift+S`, the camera button on the panel, or **Screenshot**
   in the popup.
4. If a field has no clear name, TestSnapper asks for one. Type a name, or choose **Name later**.

In a message or document editor, a step holds the words you typed or replaced, not the whole text or
where in it they are. If that matters, add it to the step on the review page.

Want to set up data or log in without recording it? Press **Pause**, do it, then **Resume**.

## 2. Review

Press **Stop** (`Ctrl+Shift+E`). The review page opens, and your changes save as you go.

| To | Do this |
|---|---|
| Name the session and add report details | Top of the page: the name, then author, times, test case ID, build, environment and ticket. The next recording starts with the same author |
| Record the outcome | **Pass** / **Fail** on each step; a failed step asks what actually happened |
| Fix a step | Edit the field name or value in place |
| Reorder | Drag the dotted handle, or use the up and down arrows beside it |
| Add or remove steps | **+** between steps; tick steps, then **Delete selection**; **Undo** reverses any of it |
| Hide something in a screenshot | Open it, **Hide an area**, drag boxes, save |
| Paste into a ticket | **Copy steps** |
| Check what was masked | **Privacy Audit**. Words next to a field can hide its text too: a text editor under a heading like "How to reset your password" is masked, to be safe |

You can reopen a session later from the popup: **Export** tab → pick it → **View steps**.

## 3. Export

Pick a format at the top of the page and press **Export**.

| Format | Best for |
|---|---|
| **Word (.docx)** | Test cases and bug reports you will edit further |
| **PDF** | A fixed copy to share or archive |
| **Spreadsheet (.csv)** | Spreadsheets and test-management tools |

Under **More formats**: **Markdown** for wikis, tickets and pull requests, and **JSON** for your own
scripts. Neither includes screenshots.

**Configure export** lets you leave screenshots out or make them smaller. **Preview** shows the first
five steps.

## Keyboard shortcuts

| Action | Windows / Linux | macOS |
|---|---|---|
| Screenshot | `Ctrl+Shift+S` | `Cmd+Shift+S` |
| Pause / resume | `Ctrl+Shift+U` | `Cmd+Shift+U` |
| Stop | `Ctrl+Shift+E` | `Cmd+Shift+E` |

Change them at `chrome://extensions/shortcuts`.

## Settings

Popup → **Settings**. Start from a **Profile**: *Fast* takes the fewest screenshots, *Documentation*
gathers the most evidence. Change any setting below to make your own. Changes are saved as you make
them and apply to the next recording you start; an imported settings file waits for **Save now**.

| Setting | Effect |
|---|---|
| Auto-capture screenshots | A screenshot every 1–60 seconds |
| Screenshot before navigation | Captures each page before you leave it |
| Ask for missing field names | Off: no prompts; name fields on the review page instead |
| Cover sensitive fields in screenshots | Blacks out password, card and ID fields (on by default) |
| Also mask names and addresses | Masks those fields too (off by default) |
| API call capture | Records the method, URL and status of the tab's requests: all of them, or only failures (status 400+ or no response) |
| Keep recordings after stopping | Off: each recording is discarded when you press Stop |
| Delete oldest recordings beyond | Keep 10, 25, 50 or 100 sessions |

**Backup all data** saves every session and its screenshots to one file, up to 50MB. **Pick
folder** also saves recordings to a folder on your computer; copy that folder to keep a copy of any
size.

## If something goes wrong

| Problem | Fix |
|---|---|
| Nothing is recorded | Reload the page and start again. `chrome://` pages and the Web Store can't be recorded. |
| A local `file://` page doesn't record | `chrome://extensions` → TestSnapper → Details → **Allow access to file URLs** |
| A screenshot is missing | Keep the recorded tab in front. Screenshots are skipped while a password or card field is focused. |
| The Word file has no formatting | The Word library failed to load, so a basic `.doc` was saved. Reinstall the extension. |
| Storage warning | Export what you need, then **Clean up > 30 days** or **Delete selected** |
| API calls you didn't expect | Security software or other extensions can add scripts to pages that make their own requests. Choose **Failed requests only**, or delete those steps on the review page. |

## Tips

- **One flow per session** — "Login", "Checkout". Name it on the review page.
- **Name fields the way readers think** — "Billing ZIP code", not "input1".
- **Screenshot the result**, not the click. The outcome is usually the evidence.
- **To capture an open dropdown or menu**, use `Ctrl+Shift+S` or the panel's camera button. Opening
  the popup takes focus from the page, and many dropdowns close when that happens.
- **Check screenshots before sharing.** Only form fields are covered automatically; use *Hide an
  area* for anything else. See [PRIVACY_POLICY.md](PRIVACY_POLICY.md).
