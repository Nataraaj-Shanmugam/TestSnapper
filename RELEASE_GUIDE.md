# TestSnapper Release Guide

How to build, check and publish a new version to the Chrome Web Store.
Store item: `bmfadpkojaocmadfomifleaghfnipala` ·
[Developer Dashboard](https://chrome.google.com/webstore/devconsole)

---

## 1. Before you start

- [ ] Everything for the release is merged into the release branch (`V1.1.x`) and `TODO.md` has no
      P1 items left.
- [ ] CI is green (`.github/workflows/ci.yml`: unit tests, build, e2e).
- [ ] `PRIVACY_POLICY.md` still matches what the extension does — permissions, what is recorded,
      where data goes. The store listing links to it, and reviewers compare the two.

## 2. Version

The store refuses a version it has already seen, so every upload needs a higher number.

1. Set `version` in `package.json` — the build writes it into `dist/manifest.json` — and set the same
   number in `manifest.json` so the source never disagrees with the package.
2. Add an entry to `CHANGELOG.md` and update the version badge in `README.md` (and *Current
   version* in your local `CLAUDE.md`, which is not committed).
3. `npm install` so `package-lock.json` picks up the version.

## 3. Build and test

```bash
npm ci                 # exact dependencies from package-lock.json
npm run setup-libs     # verifies libs/ against the pinned SHA-384 hashes
npm run build          # cleans and rebuilds dist/
npm test               # unit tests
npm run test:e2e       # end-to-end, real Chromium with dist/ loaded
```

All must pass. The build fails on its own if `libs/docx.min.js` or `libs/jspdf.umd.min.js` is
missing.

## 4. Test the output (about 60 minutes)

Follow [TEST_PLAN.md](TEST_PLAN.md). Record its scenarios on real sites, then read every export
against its document checklist. Paste the filled-in results table into the release pull request.
Don't package until its exit criteria are met.

## 5. Package

```bash
bash release/create-release-zip.sh      # macOS / Linux (needs the zip CLI)
release\create-release-zip.bat          # Windows
```

Both check `dist/` and write `testsnapper-v<version>-<timestamp>.zip` to the project root from its
contents (the zip must have `manifest.json` at its root, not inside a `dist/` folder). Git Bash on
Windows has no `zip` — use the `.bat`, which waits for a key press when it finishes.

Check the zip before uploading: no `_harness.html`, `.map` or test files; `libs/` contains only the
two libraries and their `.LICENSE.txt` files.

## 6. Store listing

Everything the dashboard asks for is in `release/store-assets/`. If the UI or icon changed,
regenerate the images first: `npm run icons`, then `npm run build && npm run store-assets`.

The project site (GitHub Pages, `docs/`) has its own sample exports. Refresh them with
`npm run build && npm run site:screens`, which rewrites `docs/samples/`, `docs/img/og.png` and
`docs/site-data.js` (the version the site shows).

| Dashboard field | File |
|---|---|
| Store icon (128×128) | `store-icon-128.png` (from `npm run icons`) |
| Screenshots (1280×800, up to 5) | `screenshot-1-….png` … `screenshot-5-….png` |
| Small promo tile (440×280) | `promo-small-440x280.png` |
| Marquee promo tile (1400×560, optional) | `promo-marquee-1400x560.png` |
| Summary, description, single purpose, permission justifications | `STORE_LISTING.md` |

Privacy practices tab: link the published privacy policy, declare no data collection, and paste the
permission justifications from `STORE_LISTING.md`. Explain `webRequest` even though it adds no
install warning: reviewers ask why an off-by-default feature needs it.

## 7. Upload and submit

1. Dashboard → TestSnapper → **Package** → **Upload new package** → choose the zip.
2. Update the **Store listing** tab if text or images changed.
3. **Submit for review**. Updates usually take hours to a few days; a rejection email names the
   policy and the file.

## 8. After it is published

```bash
VERSION=$(node -p "require('./package.json').version")   # the version you just published
git tag -a "v$VERSION" -m "TestSnapper $VERSION"
git push origin "v$VERSION"
```

Give its `CHANGELOG.md` entry the release date. Merge the release branch into `master`, and create a GitHub release with the zip attached if you
want one.

## If something goes wrong

The store has no one-click rollback: build the previous tag with a **higher** version number and
submit that. Keep the previous release zip until the new version has been live for a while.

## Common rejection reasons

| Reason | What to check |
|---|---|
| Permission not justified | Every permission in `manifest.json` is listed with a reason in `STORE_LISTING.md` and the privacy policy |
| Remote code | Nothing is loaded from a CDN; `libs/` is local and the CSP is `script-src 'self'` |
| Listing doesn't match behaviour | Description and screenshots show the current version |
| Privacy policy mismatch | `PRIVACY_POLICY.md` covers screenshots, API capture, folder sync and storage |
