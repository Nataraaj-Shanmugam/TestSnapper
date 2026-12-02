# LinkedIn carousel: TestSnapper

Upload `TestSnapper-carousel.pdf` as a document post (10 slides, 1080×1350). Suggested document
title: *The browser writes my test steps now*. The `slide-*.png` files are the same slides as images.

**Post it once 1.1.10 is live on the Web Store.** Slides 3, 4, 6, 7 and 9 show its redesigned popup
and review page (T-70); 1.1.9 looks different.

## Post text (1,382 characters)

```text
Writing test steps by hand was the slowest part of my QA day, so I made the browser write them.

I've spent 11+ years in fintech QA, and the routine never changed. Run the test, then retype every click into a test case. Capture screenshots, crop them, paste them in order. Then watch two testers describe the same step two different ways.

So I built TestSnapper, a free Chrome extension, for my own testing. It's been on the Chrome Web Store since December 2025, and people in 14 countries have installed it.

I press Start and test as usual. Every click, entry, selection and page change becomes a numbered step, named the way a person would write it: Click "Place order", not a CSS selector.

When I stop, I tidy the steps, mark each one Pass or Fail, and export Word or PDF with screenshots for sign-off, or CSV, JSON and Markdown for tools and tickets.

Fintech taught me to treat test data carefully. Passwords, card numbers and tokens are masked before they're saved, and nothing leaves my machine.

It's open source under MIT. Try it on your next test:
https://chromewebstore.google.com/detail/testsnapper/bmfadpkojaocmadfomifleaghfnipala

If you find it useful, a rating on the Web Store helps other testers find it. Bugs and ideas are welcome as GitHub issues, and I'm happy to connect.

What's the most tedious part of your test documentation?

#SoftwareTesting #QA #SDET
```

## Notes

- Screenshots are real captures from the 1.1.10 build, recorded on a fictional demo shop
  (Brightline Outfitters).
- Slide 3 numbers are from the Chrome Web Store on 29 Nov 2026: live since Dec 2025 (first user
  9 Dec), users in 14 countries over the year, and the 4.7★ rating. The dashboard's "Installs" export
  counts users per day, not new installs, so its yearly total is user-days, not an install count.
- To re-render, run `node source/build.cjs` from this folder. After a UI change, first run
  `npm run build` in the repo and `node source/capture.cjs` here: it records the demo flow again and
  writes fresh 2× screenshots to `source/shots/`. Check the crops in `build.cjs` against the new
  `shots/layout.json`. For a headshot, set `photo` in `BRAND` at the top of `build.cjs`.
