// Captures pieces of the project site (docs/index.html) at 2× for the carousel, so the slides
// show exactly what the site shows. Writes shots/site-*.png and shots/site-layout.json (sizes in CSS px).
// usage: node source/capture-site.cjs
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const DIR = __dirname;
const SHOTS = path.join(DIR, 'shots');
const SITE = 'file:///' + path.resolve(DIR, '../../../../docs/index.html').replace(/\\/g, '/');

async function open(b, theme, reduce) {
  const c = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  await c.addInitScript((t) => localStorage.setItem('ts-theme', t), theme);
  const p = await c.newPage();
  await p.goto(SITE);
  await p.evaluate(() => document.fonts.ready);
  return { c, p };
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const layout = {};
  const grab = async (p, sel, name) => {
    const el = p.locator(sel).first();
    await el.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    const box = await el.boundingBox();
    const radius = await el.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0);
    await el.screenshot({ path: path.join(SHOTS, `site-${name}.png`) });
    layout[name] = { file: `shots/site-${name}.png`, w: Math.round(box.width), h: Math.round(box.height), radius };
    console.log(`  site-${name}.png  ${layout[name].w}×${layout[name].h}`);
  };
  const b = await chromium.launch();

  // Still pieces: reduced motion shows the finished panel and a still globe
  {
    const { c, p } = await open(b, 'light', true);
    await p.evaluate(() => document.getElementById('how').scrollIntoView());
    await p.waitForFunction(() => document.querySelector('.rs .ts').dataset.state === 'stopped');
    await p.waitForTimeout(400);
    await grab(p, '.rs .ts', 'panel');
    await grab(p, '.proof3d', 'proof');
    await grab(p, '#feat .face.on .ticket', 'ticket');
    await c.close();
  }

  // The screenshot moment: the toolbar's camera, and the saved screenshot with the card hidden
  {
    const { c, p } = await open(b, 'light', false);
    await p.evaluate(() => document.getElementById('how').scrollIntoView());
    await p.waitForFunction(() => document.querySelector('.rs .cap').classList.contains('on'), null, { timeout: 40000 });
    await p.waitForTimeout(450);
    await grab(p, '.rs .bw', 'browser-cap');
    await c.close();
  }
  await b.close();
  fs.writeFileSync(path.join(SHOTS, 'site-layout.json'), JSON.stringify(layout, null, 2) + '\n');
})().catch((e) => { console.error(e); process.exit(1); });
