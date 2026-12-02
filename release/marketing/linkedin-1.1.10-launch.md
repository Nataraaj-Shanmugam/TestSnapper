# LinkedIn post — TestSnapper 1.1.10 launch

Post once 1.1.10 is live on the Chrome Web Store. Attach `linkedin-carousel-1.1.10/TestSnapper-carousel.pdf`
as a document (its slides show the 1.1.10 UI). If the carousel post already went out, attach
`slide-4.png` or `slide-6.png` instead. Put the links in the first comment; LinkedIn shows posts with
outside links to fewer people.

## Post

```text
TestSnapper 1.1.10 is live. Most of this release is about what it doesn't record.

Before shipping, I tested it the way I'd test any product going to production: functional, security and performance, in headed and headless Chrome. The security pass found gaps, so I closed them before release.

New in 1.1.10:
→ A redesigned popup and review page
→ Close the tab you're recording and your steps are kept; the review page opens
→ A date or time field gives one step with the final value, not one per segment typed
→ Pressing Enter in a search box is recorded, with the query

Privacy, tightened:
→ Tokens and keys are removed from recorded URLs, however the site spells them
→ More sensitive fields are masked: OTPs, PINs, CVCs, IBANs, fields known only by their label, and fields inside web components
→ Screenshots black out anything the step text masks
→ A web page can't talk to the recorder or fake a form submit
→ Backups are checked before they're restored

Behind it: 589 unit tests and 80 end-to-end tests that drive the real extension in Chrome.

Still free and open source, and nothing leaves your machine. No account, no servers, no tracking.

If you test web apps, try it on your next test and tell me what to build next 👇 Links in the first comment.

#SoftwareTesting #QA #SDET #ChromeExtension #Privacy
```

## First comment

```text
Get TestSnapper (free): https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala
Source code (MIT): https://github.com/Nataraaj-Shanmugam/TestSnapper
What changed: https://github.com/Nataraaj-Shanmugam/TestSnapper/blob/master/CHANGELOG.md
```

## Other opening lines

The first two lines are all LinkedIn shows before "…see more".

- I security-tested my own Chrome extension before release. Here's what I fixed.
- A test recorder sees everything you type. 1.1.10 makes sure it keeps less of it.

## Notes

- Test counts are from the 1.1.10 release run on 2–3 Dec 2026 (build 045fd68): 589/589 unit,
  80/80 e2e, headed and headless.
- Every feature line maps to CHANGELOG.md 1.1.10 (T-70, T-74, T-76 to T-81, T-83, T-85).
- No user or rating counts. If you want a store line, use only the 4.7★ rating or "users in 14
  countries" (Web Store, 29 Nov 2026).
- The CHANGELOG link works only once V1.1.10 is merged to master.
