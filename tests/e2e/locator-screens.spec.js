/**
 * How Capture locators looks (1.1.11): records a short session with the
 * setting on and saves pictures of the review page (Verified, Weak, None, a
 * frame, a missing frame path, a long XPath, a drag step) and of the popup's
 * setting, off and on, each in light and dark, to locator-screens/. It also
 * checks what a picture can hide: the labels, text contrast and overflow.
 *
 * Pages come from a local server; nothing here leaves the machine.
 */
const { test, expect, chromium } = require('@playwright/test');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { browserMode } = require('./launch-options');

const EXTENSION_PATH = path.join(__dirname, '../../dist');
const OUT = path.join(__dirname, '../../locator-screens');

const doc = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>Locator screens</title></head><body style="padding-top:140px">${body}</body></html>`;
const PAGES = {
  '/shop': doc(`<button id="save-order" type="button">Save order</button>
    ${'<div><section>'.repeat(14)}<div role="button" tabindex="0" title="Deep item" style="width:30px;height:30px;background:#ccc"></div>${'</section></div>'.repeat(14)}
    <p><input type="password" title="Passcode"></p>
    <div id="card" draggable="true" style="width:120px;height:30px;background:#ddd">Task A</div>
    <div id="lane" aria-label="Done column" style="width:200px;height:80px;background:#eef" ondragover="event.preventDefault()" ondrop="event.preventDefault()"></div>
    <iframe title="Payment" src="/pay" style="height:70px"></iframe><iframe title="Outer" src="/outer" style="height:150px"></iframe>`),
  '/pay': '<!doctype html><button id="pay-now">Pay now</button>',
  '/outer': '<!doctype html><iframe title="Inner" src="/inner" style="height:70px"></iframe>',
  '/inner': '<!doctype html><button id="confirm">Confirm code</button>',
};

let context;
let extensionId;
let server;
let base;

test.beforeAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  server = http.createServer((req, res) => {
    const body = PAGES[req.url.split('?')[0]];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body || '');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  context = await chromium.launchPersistentContext('', {
    ...browserMode,
    viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`, '--no-sandbox', '--disable-dev-shm-usage'],
  });
  const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 10_000 });
  extensionId = new URL(sw.url()).hostname;
});

test.afterAll(async () => {
  await context?.close();
  await new Promise((r) => server?.close(r));
});

async function extensionPage(rel) {
  const p = await context.newPage();
  await p.goto(`chrome-extension://${extensionId}/${rel}`);
  await p.waitForLoadState('domcontentloaded');
  await p.waitForTimeout(500);
  return p;
}
const send = (p, message) => p.evaluate((m) => new Promise((resolve) => chrome.runtime.sendMessage(m, resolve)), message);

async function setTheme(p, theme) {
  await p.evaluate((t) => localStorage.setItem('theme', t), theme);
  await p.reload();
  await p.waitForLoadState('domcontentloaded');
  await p.waitForTimeout(600);
}

/** Lowest text contrast among the visible elements matching sel, with what it was measured on. */
function lowestContrast(p, sel) {
  return p.evaluate((s) => {
    const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const over = (colors) => { // painted back to front
      cv.clearRect(0, 0, 1, 1);
      for (const c of colors) { cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); }
      return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (rgb) => {
      const [r, g, b] = rgb.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    let low = { ratio: 99, on: '' };
    for (const el of document.querySelectorAll(s)) {
      if (!el.getClientRects().length || !el.textContent.trim()) continue;
      const back = [];
      for (let n = el; n; n = n.parentElement) back.unshift(getComputedStyle(n).backgroundColor);
      const bg = ['#fff', ...back];
      const [a, b] = [lum(over(bg)), lum(over([...bg, getComputedStyle(el).color]))];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < low.ratio) low = { ratio: Math.round(ratio * 100) / 100, on: `${el.className || el.tagName}: ${el.textContent.trim().slice(0, 40)}` };
    }
    return low;
  }, sel);
}

const overflow = (p) => p.evaluate(() => {
  const wide = [...document.querySelectorAll('.step-locators, .step-locators *')].filter((el) => {
    const card = el.closest('.step-card');
    return card && el.getClientRects().length && el.getBoundingClientRect().right > card.getBoundingClientRect().right + 1;
  }).map((el) => el.className || el.tagName);
  return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, wide };
});

test('review page: Verified, Weak, None, frame, missing frame path, long XPath and drag, light and dark', async () => {
  const url = `${base}/shop`;
  const target = await context.newPage();
  await target.goto(url);
  await target.waitForTimeout(400);
  const ctl = await extensionPage('src/ui/popup/popup.html');
  const tabId = await ctl.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id ?? null, url);
  const { settings } = await send(ctl, { action: 'getSettings' });
  await send(ctl, { action: 'saveSettings', settings: { ...settings, captureLocators: true, askFieldNames: false, autoScreenshot: false } });
  const started = await send(ctl, { action: 'startRecording', tabId, tabInfo: { url, title: 'Locator screens', width: 1280, height: 900, tabId } });
  expect(started?.success, started?.error).toBe(true);
  await target.waitForSelector('#testsnapper-control-panel-container', { state: 'attached', timeout: 10_000 });
  await target.bringToFront();
  await target.waitForTimeout(600);

  await target.click('#save-order');
  await target.waitForTimeout(600);
  await target.click('[title="Deep item"]');
  await target.waitForTimeout(600);
  await target.click('input[type=password]');
  await target.keyboard.type('hunter2', { delay: 20 });
  await target.waitForTimeout(1300);
  await target.dragAndDrop('#card', '#lane');
  await target.waitForTimeout(600);
  await target.frameLocator('iframe[title="Payment"]').locator('#pay-now').click();
  await target.waitForTimeout(600);
  await target.frameLocator('iframe[title="Outer"]').frameLocator('iframe[title="Inner"]').locator('#confirm').click();
  await target.waitForTimeout(900);

  await send(ctl, { action: 'stopRecording', tabId });
  const { steps } = await send(ctl, { action: 'getSessionSteps', sessionId: started.sessionId });
  await send(ctl, { action: 'saveSettings', settings });
  const said = steps.map((s) => [s.action, s.locators?.status, s.locators?.frame || s.locators?.frameNote || null]);
  expect(said).toContainEqual(['click', 'verified', null]);
  expect(said).toContainEqual(['click', 'weak', null]);
  expect(said).toContainEqual(['type', 'none', null]);
  expect(said).toContainEqual(['click', 'verified', 'iframe[title="Payment"]']);
  expect(said).toContainEqual(['click', 'weak', 'nested']);
  expect(steps.find((s) => s.action === 'drag').locators.drop.items[0]).toMatchObject({ type: 'ID', value: 'lane' });
  expect(JSON.stringify(steps)).not.toContain('hunter2');

  const review = await extensionPage(`src/ui/review/review-standalone.html?sessionId=${started.sessionId}`);
  const problems = [];
  for (const theme of ['light', 'dark']) {
    await setTheme(review, theme);
    await expect(review.locator('.step-locator-badge').first()).toBeVisible({ timeout: 10_000 });
    await review.screenshot({ path: path.join(OUT, `review-${theme}-closed.png`), fullPage: true });
    await review.evaluate(() => document.querySelectorAll('details.step-locators').forEach((d) => { d.open = true; }));
    await review.waitForTimeout(300);
    await review.screenshot({ path: path.join(OUT, `review-${theme}-open.png`), fullPage: true });
    // Long page: one picture per step as well, at a readable size.
    const cards = review.locator('.step-card:has(.step-locators)');
    for (let i = 0; i < await cards.count(); i++) await cards.nth(i).screenshot({ path: path.join(OUT, `review-${theme}-step-${i + 1}.png`) });

    const text = await review.locator('.step-locators').allInnerTexts();
    expect(text.join('\n')).toMatch(/frame path is missing/);
    expect(text.join('\n')).toMatch(/Drop target/);
    expect(text.join('\n')).toMatch(/no working locator was found/);
    const over = await overflow(review);
    if (over.page > 0 || over.wide.length) problems.push(`${theme}: overflow ${JSON.stringify(over)}`);
    const low = await lowestContrast(review, '.step-locator-badge, .step-locators summary, .step-locators p, .step-locators code, .locator-type, .locator-snippet-label');
    console.log(`review ${theme}: lowest contrast ${low.ratio} (${low.on})`);
    if (low.ratio < 4.5) problems.push(`${theme}: contrast ${low.ratio} on ${low.on}`);
  }
  await review.setViewportSize({ width: 480, height: 900 });
  await review.waitForTimeout(300);
  const narrow = await overflow(review);
  if (narrow.wide.length) problems.push(`480 px wide: overflow ${JSON.stringify(narrow)}`);
  await review.screenshot({ path: path.join(OUT, 'review-dark-narrow.png'), fullPage: true });
  await review.close();
  await ctl.close();
  await target.close();
  expect(problems).toEqual([]);
});

test('popup: the Capture locators setting, off and on, light and dark', async () => {
  const popup = await extensionPage('src/ui/popup/popup.html');
  await popup.setViewportSize({ width: 420, height: 640 });
  const { settings } = await send(popup, { action: 'getSettings' });
  expect(settings.captureLocators, 'off by default').toBe(false);
  const problems = [];
  for (const theme of ['light', 'dark']) {
    for (const on of [false, true]) {
      await send(popup, { action: 'saveSettings', settings: { ...settings, captureLocators: on } });
      await setTheme(popup, theme);
      await popup.click('#tab-settings');
      const card = popup.locator('section:has(#captureLocators)');
      await card.scrollIntoViewIfNeeded();
      expect(await popup.locator('#captureLocators').isChecked()).toBe(on);
      const name = `popup-${theme}-${on ? 'on' : 'off'}`;
      await popup.screenshot({ path: path.join(OUT, `${name}.png`) });
      await card.screenshot({ path: path.join(OUT, `${name}-card.png`) });
      const low = await lowestContrast(popup, 'section:has(#captureLocators) h2, section:has(#captureLocators) span, section:has(#captureLocators) p');
      console.log(`popup ${name}: lowest contrast ${low.ratio} (${low.on})`);
      if (low.ratio < 4.5) problems.push(`${name}: contrast ${low.ratio} on ${low.on}`);
      const wide = await card.evaluate((el) => el.scrollWidth - el.clientWidth);
      if (wide > 0) problems.push(`${name}: ${wide} px too wide`);
    }
  }
  await send(popup, { action: 'saveSettings', settings });
  await popup.close();
  expect(problems).toEqual([]);
});
