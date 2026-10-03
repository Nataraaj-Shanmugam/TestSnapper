/**
 * Render the extension and store icons from the SVG sources.
 *
 *   npm run icons
 *
 *   src/assets/icons/icon.svg        → icon48.png, icon128.png, the store icon, site icons
 *                                      (full-bleed, matching the published store icon)
 *   src/assets/icons/icon-small.svg  → icon16.png, icon32.png (heavier strokes for the toolbar)
 */
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ICONS = path.join(ROOT, 'src', 'assets', 'icons');
const svg = (name) => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(ICONS, name)).toString('base64');

const OUTPUTS = [
  // [file, source, canvas size, artwork size]
  [path.join(ICONS, 'icon16.png'), 'icon-small.svg', 16, 16],
  [path.join(ICONS, 'icon32.png'), 'icon-small.svg', 32, 32],
  [path.join(ICONS, 'icon48.png'), 'icon.svg', 48, 48],
  // Full-bleed, like the icon already published on the Web Store.
  [path.join(ICONS, 'icon128.png'), 'icon.svg', 128, 128],
  [path.join(ROOT, 'release', 'store-assets', 'store-icon-128.png'), 'icon.svg', 128, 128],
  [path.join(ROOT, 'docs', 'assets', 'icon-128.png'), 'icon.svg', 128, 128],
  [path.join(ROOT, 'docs', 'assets', 'icon-32.png'), 'icon-small.svg', 32, 32],
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const [file, source, size, art] of OUTPUTS) {
    await page.setViewportSize({ width: size, height: size });
    const pad = (size - art) / 2;
    await page.setContent(`<html><body style="margin:0;background:transparent">
      <img src="${svg(source)}" width="${art}" height="${art}" style="display:block;margin:${pad}px"></body></html>`);
    await page.waitForFunction(() => document.images[0].complete);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    console.log(path.relative(ROOT, file), `${size}px`);
  }
  await browser.close();
})().catch((err) => { console.error(err); process.exit(1); });
