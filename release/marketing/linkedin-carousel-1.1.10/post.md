# LinkedIn carousel: TestSnapper

Upload `TestSnapper-carousel.pdf` as a document post (10 slides, 1080×1350). Suggested document
title: *Stop writing test steps by hand*. The `slide-*.png` files are the same slides as images.

The slides follow the project site (`docs/index.html`): its order, headlines, Inter type and
components. **Post it once 1.1.10 is live on the Web Store**; the site's panel shows the 1.1.10 look.
Best timing is around 9 December, the one-year mark the post opens with.

## Post text (1,626 characters)

```text
One year ago I released a free Chrome extension that writes your test steps while you do manual testing. It's used globally now.

If you've written test documentation, you know the routine. You run the test, then do it all again in a document: retype every click, take a screenshot, crop it, paste it under the right step. Then a colleague words the same step differently and the test cases stop matching.

I've been writing test automation since 2015, and that part of QA never got faster. So I built TestSnapper for my own testing.

Press Start and test the way you always do. Every click and entry becomes a numbered step named after the field you used, like Type "Jane Doe" in Full name. Take screenshots with Ctrl+Shift+S, press Stop, and mark each step Pass or Fail, with the actual result when it fails.

PDF and Word exports keep the screenshots, so each regression run has its test evidence in one file. CSV, JSON and Markdown export the steps alone, and Copy steps pastes a numbered list into a bug report in any tracker.

Testers record real logins and checkouts, so passwords and card numbers are masked before anything is saved and blacked out in screenshots. The extension makes no network requests and needs no account.

It's free, open source (MIT) and rated 4.7. The carousel follows one recording from the first click to the ticket. Happy to connect and discuss.

Testers, after a test run, how many minutes does writing it up take you?

Try it on the Chrome Web Store:
https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala

#SoftwareTesting #ManualTesting #QA #TestAutomation
```

## First comment

Post it yourself straight after publishing.

```text
Source code (MIT): github.com/Nataraaj-Shanmugam/TestSnapper
If it's useful to you, a rating on the Web Store helps the next tester find it. Bugs and ideas are welcome as GitHub issues.
```

## Posting checklist

- Visibility *Anyone*: only public posts can be indexed by search engines.
- Your LinkedIn headline should mention software testing; reach partly depends on it matching the post.
- Reply to early comments, ideally with a follow-up question.
- Slide 10's question matches the post's last question; change both together.

## Notes

- Slides 1, 3, 4 and 5 are captures of the site's own components (the ticket, the rating and globe
  cards, the recording panel, the checkout with the card hidden), not of the extension. The demo shop,
  Northside Supply, is fictional.
- Slide 3 numbers are from the Chrome Web Store on 29 Nov 2026: live since Dec 2025 (first user
  9 Dec), users in 14 countries over the year, and the 4.7★ rating. The dashboard's "Installs" export
  counts users per day, not new installs, so its yearly total is user-days, not an install count.
- Slide 9 is the site's About text; keep the two in step.
- To re-render, run `node source/build.cjs` from this folder. After a site change, first run
  `node source/capture-site.cjs`: it opens `docs/index.html` and writes fresh 2× captures and their
  sizes to `source/shots/`. For a headshot, set `photo` in `BRAND` at the top of `build.cjs`.
