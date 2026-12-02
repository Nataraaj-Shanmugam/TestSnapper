# TestSnapper — Chrome Web Store listing (1.1.10)

Copy for the Developer Dashboard. Images are in this folder; regenerate the screenshots and promo
tiles with `npm run build && npm run store-assets`.

---

## Store listing tab

**Name**
TestSnapper

**Summary** (126 / 132 characters — same as `manifest.json` `description`)
Record UI tests as you click through them, then export step-by-step docs with screenshots to Word, PDF, CSV, JSON or Markdown.

**Category**
Developer Tools

**Language**
English

**Description**

```
Click through your test once. TestSnapper writes it down.

Press Start, use the site the way you normally would, and press Stop. Every click, entry,
dropdown choice, checkbox and page change becomes a numbered step with a readable field name —
"Type 'Jordan Avery' in Full name", "Click 'Continue to payment'" — ready to tidy up and export.

WHAT YOU GET
• Step-by-step recording with readable field names, including inside iframes
• Screenshots on demand (Ctrl+Shift+S), on a timer, or before each page change
• A review page to rename, edit, reorder, add or delete steps — with undo
• Pass / Fail on every step, with the actual result for failures, in every export
• Report details (test case ID, build, environment, ticket) and "Copy steps" for tickets
• Export to Word (.docx), PDF, CSV, JSON or Markdown
• Session details (name, author, start and end time) carried into every export
• Pause, resume and stop from the popup, the on-page panel or keyboard shortcuts
• Optional capture of the page's API calls (method, URL and status only)
• Light and dark themes

PRIVATE BY DESIGN
• Everything stays on your computer. TestSnapper makes no network requests: no servers,
  no account, no analytics, no tracking.
• Passwords, card numbers, security codes, ID numbers, dates of birth, phone numbers and email
  addresses are masked before they are saved.
• Password, card and ID fields are blacked out in screenshots, and "Hide an area" lets you cover
  anything else. The Privacy Audit shows what was masked and which steps have a screenshot.

GOOD FOR
• Manual test cases and UAT evidence
• Bug reports with exact reproduction steps
• Click-by-click guides and training material

Keyboard shortcuts: Ctrl+Shift+S screenshot · Ctrl+Shift+U pause/resume · Ctrl+Shift+E stop
(Cmd on macOS; change them at chrome://extensions/shortcuts).

Open source (MIT): https://github.com/Nataraaj-Shanmugam/TestSnapper
```

**Graphics**

| Slot | File |
|---|---|
| Store icon (128×128) | `store-icon-128.png` |
| Screenshot 1 — "Record a test by just doing it" | `screenshot-1-record.png` |
| Screenshot 2 — "Start, pause and stop from the toolbar" | `screenshot-2-popup.png` |
| Screenshot 3 — "Review, tidy and reorder" | `screenshot-3-review.png` |
| Screenshot 4 — "Sensitive values are masked before saving" | `screenshot-4-privacy.png` |
| Screenshot 5 — "Export to Word, PDF, CSV, JSON or Markdown" | `screenshot-5-export.png` |
| Small promo tile (440×280) | `promo-small-440x280.png` |
| Marquee promo tile (1400×560, optional) | `promo-marquee-1400x560.png` |

All demo data in the images is fictional (shop, customer and Stripe's public test card number).

**Additional fields**
- Homepage URL: https://github.com/Nataraaj-Shanmugam/TestSnapper
- Support URL: https://github.com/Nataraaj-Shanmugam/TestSnapper/issues

---

## Privacy practices tab

**Single purpose**
TestSnapper records the user's interactions with a web page during a recording they start, and
turns them into step-by-step test documentation with screenshots that the user can review and
export.

**Permission justifications**

| Permission | Justification |
|---|---|
| `tabs` | Identify the tab being recorded and read its URL and title for the session details, capture screenshots of it when the user asks, and open the review page when recording stops. |
| `scripting` | Attach the recorder to the recorded tab's pages only while a recording runs, and check whether a password or payment field is focused before taking a screenshot. |
| `storage` | Keep recorded sessions, steps and settings on the user's device. |
| `unlimitedStorage` | Screenshots are stored locally with the session; recordings with many screenshots exceed the default storage quota. |
| `downloads` | Save the exported Word, PDF, CSV, JSON or Markdown file and backups to the user's computer. |
| `notifications` | Tell the user when a recording interrupted by a browser or extension restart could not be recovered, or was stopped because the recorded tab was closed. |
| `webRequest` | Only for the off-by-default "API Call Capture" setting: records the method, URL and status code of XHR/fetch requests made by the recorded tab. Observed only while a recording runs with the setting on, and only for the recorded tab. It is a regular permission because Chrome delivers no request events for an optional grant until the browser restarts. Adds no install warning beyond the host permission. Request and response bodies and headers are never read. |
| Host permission `<all_urls>` | The user decides which site to test; the recorder must be able to run on that site. It is attached only to pages of a recording in progress. |

**Remote code**
No. All code, including the two document libraries (docx, jsPDF), is packaged in the extension.

**Data usage** — tick nothing under "collects". Certify:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

TestSnapper handles page content and user activity only on the user's device, to produce the
user's own documentation; nothing is transmitted to the developer or anyone else.

**Privacy policy URL**
https://github.com/Nataraaj-Shanmugam/TestSnapper/blob/master/PRIVACY_POLICY.md
(publish `PRIVACY_POLICY.md` on `master` before submitting, so the link shows the policy for the
version under review)
