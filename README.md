# TestSnapper

> Record a UI test once. Get step-by-step documentation with screenshots.

[![Version](https://img.shields.io/badge/version-1.1.10-blue.svg)](CHANGELOG.md)
[![Chrome](https://img.shields.io/badge/chrome-105%2B-brightgreen.svg)](https://www.google.com/chrome/)
[![Manifest](https://img.shields.io/badge/manifest-v3-informational.svg)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-TestSnapper-4285F4.svg)](https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala)

TestSnapper is a Chrome extension for testers. Press **Start**, use the site, press **Stop**. Every
click, entry and page change becomes a numbered step with a readable field name. Tidy the steps,
mark each one Pass or Fail, and export to Word, PDF, CSV, JSON or Markdown.
Nothing leaves your computer.

| You do | TestSnapper writes |
|---|---|
| Click **Continue to Payment** | Click · Continue to Payment |
| Type `Jane Doe` into *Full Name* | Type · Full Name · "Jane Doe" |
| Type into *Card Number* | Type · Card Number · `••••••••` (masked before saving) |
| Choose *Canada* from *Country* | Select · Country · "Canada" |

## Install

**Chrome Web Store:** open
[TestSnapper](https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala),
click **Add to Chrome** and pin the icon.

**From source** (needs Node.js 18+ and Chrome 105+):

```bash
git clone https://github.com/Nataraaj-Shanmugam/TestSnapper
cd TestSnapper
npm run setup
```

Then go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose
the `dist/` folder.

## Use it

1. Open the page to test, click the TestSnapper icon, press **Start recording**.
2. Test as usual. Press `Ctrl+Shift+S` for a screenshot.
3. Press **Stop** (`Ctrl+Shift+E`). The review page opens.
4. Fix names, reorder, mark Pass/Fail, then **Export**.

Step-by-step guide: [QUICK_START.md](QUICK_START.md).

## Features

- **Record** — clicks, typing, dropdowns, checkboxes, right-clicks, drag and drop, Enter, Escape
  and page changes, inside iframes too. Pause, resume, and recovery after a browser restart.
- **Readable names** — taken from labels, ARIA and nearby text. If none is found, TestSnapper asks
  you, or you can name the step later.
- **Screenshots** — on demand, on a timer, or before each page change. Sensitive fields are blacked
  out, and *Hide an area* covers anything else.
- **Review** — edit, reorder, add and delete steps with undo. Mark Pass/Fail with the actual result.
  Add a test case ID, build, environment and ticket. *Copy steps* gives you a list to paste into a
  ticket.
- **Export** — Word, PDF or CSV, with your choice of screenshot size and quality. Markdown and
  JSON (text only) are under *More formats*.
- **API calls** (optional) — the method, URL and status of the tab's XHR/fetch requests.
- **Locators** (optional) — working ID, Name, CSS, XPath or Link text locators for each step,
  checked on the page before it changes, with a confidence score. Usable as-is in Selenium and
  Playwright, and included in every export.

## Privacy

- No servers, account, analytics or remote code. TestSnapper makes no network requests.
- Passwords, card numbers, security codes, ID numbers, dates of birth, phone numbers and email
  addresses are masked **before** they are saved. Tokens are removed from URLs.
- Screenshots only detect sensitive *form fields*. Check them before you share.

Full policy: [PRIVACY_POLICY.md](PRIVACY_POLICY.md).

## Permissions

| Permission | Why |
|---|---|
| `tabs` | Know which tab is recorded, and capture it |
| `scripting`, `<all_urls>` | Attach the recorder to the site you test, only while recording |
| `storage`, `unlimitedStorage` | Keep sessions and screenshots on your computer |
| `downloads` | Save exports and backups |
| `notifications` | Tell you if an interrupted recording couldn't be recovered, or stopped because its tab closed |
| `webRequest` | API call capture, off by default. Used only while a recording runs with the setting on |

## Develop

```bash
npm run build       # production build → dist/
npm run dev         # rebuild on change
npm test            # unit tests
npm run test:e2e    # end-to-end, against dist/
```

- [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md): how it works.
- [onboard.md](onboard.md): your first day.
- [TEST_PLAN.md](TEST_PLAN.md): what to test before a release.
- [RELEASE_GUIDE.md](RELEASE_GUIDE.md): how to publish.

Pull requests are welcome. Branch from `master` and run both test suites first.

## More

- [Changelog](CHANGELOG.md)
- [Report an issue](https://github.com/Nataraaj-Shanmugam/TestSnapper/issues)
- [Discussions](https://github.com/Nataraaj-Shanmugam/TestSnapper/discussions)
- License: MIT ([LICENSE](LICENSE))
