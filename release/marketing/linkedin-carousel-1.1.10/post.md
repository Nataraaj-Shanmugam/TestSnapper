# LinkedIn carousel: TestSnapper

Upload `TestSnapper-carousel.pdf` as a document post (10 slides, 1080×1350). Suggested document
title: *Stop writing test steps by hand*. The `slide-*.png` files are the same slides as images.

The slides follow the project site (`docs/index.html`): its order, headlines, Inter type and
components. 1.1.10 is live on the Web Store, matching the site's panel.
Best slot: Wednesday 9 December 2026, 7:00 PM IST (the one-year mark of the first user; Europe's
afternoon and US East's morning). If most followers are in India, 4:00 PM IST instead.

## Post text (1,791 characters)

```text
I 𝗱𝗶𝗱𝗻'𝘁 𝘁𝘆𝗽𝗲 a single one of these test steps:

1. Click "Continue to Payment"
2. Type "Jane Doe" in Full name
3. Type "••••••••" in Card number
4. Select "Canada" from Country

TestSnapper wrote them from a recorded checkout. It masked the card number, and the screenshot has the card field blacked out.

I built it for my own manual testing. I've been writing test automation since 2015, and test documentation was the part that 𝘯𝘦𝘷𝘦𝘳 𝘨𝘰𝘵 𝘧𝘢𝘴𝘵𝘦𝘳: retype every click, take a screenshot, crop it, paste it under the right step. Then a colleague words the same step differently and the test cases stop matching.

Now I press Start and test the way I always do. Each click and entry becomes a numbered step named after the field I used. I take screenshots with Ctrl+Shift+S, press Stop, and mark each step Pass or Fail, with the actual result when it fails.

PDF and Word exports keep the screenshots, so a regression run has its test evidence in one file. CSV, JSON and Markdown take the steps alone, and Copy steps pastes a numbered list into a bug report in any tracker.

Passwords, card numbers and tokens are 𝗺𝗮𝘀𝗸𝗲𝗱 𝗯𝗲𝗳𝗼𝗿𝗲 𝗮𝗻𝘆𝘁𝗵𝗶𝗻𝗴 𝗶𝘀 𝘀𝗮𝘃𝗲𝗱. There's no account, and the extension makes no network requests.

It's a 𝗳𝗿𝗲𝗲 Chrome extension, open source (MIT), rated 4.7 and used globally a year after launch. The carousel shows the same checkout, from recording to export. Happy to connect and discuss.

After a test run, 𝗵𝗼𝘄 𝗺𝗮𝗻𝘆 𝗺𝗶𝗻𝘂𝘁𝗲𝘀 does writing it up take you?

#SoftwareTesting #ManualTesting #QualityAssurance #TestAutomation #OpenSource

Try TestSnapper, and if it helps, rate it on the Chrome Web Store:
https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala

Source code, bugs and ideas on GitHub:
https://github.com/Nataraaj-Shanmugam/TestSnapper
```

## Posting checklist

- Visibility *Anyone*: only public posts can be indexed by search engines.
- Your LinkedIn headline should mention software testing; reach partly depends on it matching the post.
- Both links are in the post; no first comment is needed.
- Reply to early comments, ideally with a follow-up question.
- Slide 10's question matches the post's last question; change both together.
- The four steps in the hook are copied from the real export in `docs/samples/checkout-with-a-new-card.md`;
  keep them in step if that sample is re-recorded.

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
