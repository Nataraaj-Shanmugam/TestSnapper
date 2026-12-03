# LinkedIn carousel: TestSnapper

Upload `TestSnapper-carousel.pdf` as a document post (10 slides, 1080×1350). Suggested document
title: *Stop writing test steps by hand*. The `slide-*.png` files are the same slides as images.

The slides follow the project site (`docs/index.html`): its order, headlines, Inter type and
components. **Post it once 1.1.10 is live on the Web Store**; the site's panel shows the 1.1.10 look.

## Post text (1,285 characters)

```text
Writing test steps by hand was the slowest part of my QA day, so I made the browser write them.

The routine never changed. Run the test, then retype every click into a test case. Capture screenshots, crop them, paste them in order. Then watch two testers word the same step two different ways.

So I built TestSnapper, a free, open-source Chrome extension. It's been on the Chrome Web Store since December 2025, it's used in 14 countries, and it's rated 4.7.

Press Start, test the way you always do, press Stop. Every click and entry becomes a numbered step named after the field you used: Type "Jane Doe" in Full name, not a CSS selector. Take screenshots where you need them, mark each step Pass or Fail, then export to PDF, Word, CSV, JSON or Markdown.

Card numbers never get stored. Passwords, cards and tokens are masked before they're saved, those fields are blacked out in screenshots, and nothing leaves your computer.

Try it on your next test:
https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala

A rating on the Web Store helps other testers find it, and bugs and ideas are welcome on GitHub. If you're building AI-assisted testing too, let's connect.

What's the most tedious part of your test documentation?

#SoftwareTesting #QA #SDET
```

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
