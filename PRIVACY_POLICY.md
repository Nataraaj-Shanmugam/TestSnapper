# Privacy Policy for TestSnapper

_Last updated: 30 December 2026_

TestSnapper is a Chrome extension that records your interactions with web pages while you test them
and turns them into step-by-step documentation. This policy explains what it handles and where that
data goes. In short: **everything stays on your device.**

## 1. What TestSnapper records

Only while you are recording, and only in the tab you started recording in, TestSnapper records:

- the actions you take — clicks and right-clicks, typing, selections, checkbox changes, form
  submits, Enter and Escape key presses, drag and drop, and page navigation;
- the name of the field or button involved, the value you typed or chose, and the page URL (of a
  `data:` address, which holds the page itself, only its kind). In a
  rich-text editor (the kind used for messages and documents) that is the part you typed, pasted
  or dropped, with the whole of any word you changed, not text that was already there
  or that the page or another person adds. A name you pick from a list the page shows is included;
- screenshots of the visible tab, when you take one or turn on automatic capture;
- if you turn on **API Call Capture** (off by default): the HTTP method, URL and status code of
  XHR/fetch requests made by the recorded tab, with tokens removed from the URL and personal data
  and long tokens in its path masked. Request and response bodies and headers are never read.
- if you turn on **Capture locators** (off by default): locators for the element each step acted
  on, built from its attributes, its visible text and its position in the page. For password,
  payment and other sensitive fields only the element's ID, name or test-id attribute is used, and
  text that looks like personal data (emails, phone or card numbers), or a link or frame address
  with a token or password in it, is never used.

It also keeps what you add yourself on the review page — step names, Pass/Fail results and notes,
report details (test case ID, build, environment, ticket) and any image you attach to a step.

It records nothing when you are not recording and nothing from other tabs. While a recording runs,
the recorder is attached to the pages and frames that load (from Chrome 119 also frames without an
address of their own), but only the recorded tab's actions are
kept. If you close the recorded tab, the recording stops and its steps are saved.

## 2. What is masked before saving

Values TestSnapper recognises as sensitive are masked before they are stored, both in the page and
again in the extension's background process:

- passwords (including one shown with a "show password" button), PINs, one-time and verification
  codes, security codes, and fields named or labelled as card numbers, IBANs, SSNs, tax IDs,
  passports, driver's licences, bank or routing numbers, private or access keys, or dates of birth —
  including fields inside web components and fields without a name of their own next to such words;
- card numbers that pass a checksum, Social Security numbers, phone numbers, email addresses and dates
  written like `03/14/1985`, wherever they appear;
- tokens, keys, signatures and codes in page URLs, under any spelling (for example `?token=`,
  `?accessToken=`, `?api-key=`, `X-Amz-Signature`, `#access_token=`, `#/reset?token=`), and a
  username or password written into a URL.

**Screenshots.** By default, form fields TestSnapper recognises as sensitive (passwords, card
numbers, security codes, ID numbers — and names and addresses if you turn that option on), and
fields holding a value the step text masks (such as a card number or email address), are
covered with a black box in every screenshot, and screenshots are skipped while such a field is
focused. A rich-text editor is covered when its name marks
it as sensitive; a card number or email address inside other text there is masked in the step but not
covered in a screenshot. Sensitive text shown elsewhere on the page — in a table or a message — is not detected, so
a screenshot can still show it. The review page's Privacy Audit lists masked steps that have a
screenshot, and *Hide an area* lets you black out anything else before you export.

**Names and addresses** typed into ordinary fields are recorded as typed unless you turn on *Also
mask names and addresses*. Review your session before sharing an export.

## 3. Where your data is stored

- In the extension's local storage in your browser (`chrome.storage.local`), until you delete it.
  You choose how many sessions to keep (10–100), can delete sessions at any time, and can set
  TestSnapper to discard each recording as soon as you press Stop.
- Optionally, in a folder on your computer that you choose (*Save to a folder*). TestSnapper can only
  access the folder you pick.
- In files you export or back up, saved through Chrome's downloads to wherever you choose.
  Backups do not include element locators, including those saved by *Capture locators*; exports of
  steps recorded with it on do.

## 4. What TestSnapper does not do

TestSnapper makes **no network requests**. It does not:

- send any data to the developer or to any server;
- use analytics, telemetry, advertising or tracking;
- sell or share data with anyone;
- load remote code — its document libraries (docx and jsPDF) are packaged inside the extension.

Its pages' content security policy allows connections and images only from the extension itself
(and embedded screenshots), so even a crafted backup can't make them load anything from the web.

## 5. Permissions

| Permission | Used for |
|---|---|
| `tabs` | Identifying the tab being recorded and its URL and title |
| `scripting` | Attaching the recorder to the pages of a recording while it runs, and checking for a focused password or payment field before a screenshot |
| Access to all sites | Recording on whichever site you choose to test. TestSnapper's recorder is attached to pages only while a recording is running |
| `storage`, `unlimitedStorage` | Keeping sessions and screenshots on your device |
| `downloads` | Saving exports and backups |
| `notifications` | Telling you when an interrupted recording could not be recovered, or was stopped because its tab was closed |
| `webRequest` | API Call Capture described in section 1, off by default. TestSnapper observes requests only while a recording runs with the setting on, and only for the recorded tab |

## 6. Your control

You can pause or stop recording at any time, delete individual sessions or all data from the
TestSnapper popup, and remove all data stored in the browser by uninstalling the extension. Files
in a save folder you chose, and exports and backups you saved, stay on your computer until you
delete them.

## 7. Changes

If this policy changes, the updated version will be published with the extension and the date above
will change.

## 8. Contact

Questions about this policy: **nataraajshanmugam08@gmail.com**
