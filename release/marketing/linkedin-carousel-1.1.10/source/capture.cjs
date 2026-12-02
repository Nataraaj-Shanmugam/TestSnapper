// Real 2× screens of the built extension for the carousel: the idle popup, a checkout test recorded on a
// fictional shop (the page with the in-page toolbar, the popup mid-recording with Live steps), then the
// review page and its screenshot viewer. Also writes layout.json, the CSS-pixel boxes the slides crop to.
// usage (from the folder above source/): node source/capture.cjs [extDir] [outDir]
//   defaults: the repo's dist/ (run `npm run build` first) and source/shots
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const DIR = __dirname;
const EXT = path.resolve(process.argv[2] || path.join(DIR, '../../../../dist'));
const OUT = path.resolve(process.argv[3] || path.join(DIR, 'shots'));
const SHOP = 'https://shop.brightline.test';

// Fictional shop: button "Place order", fields with real labels.
const css = `
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 "Segoe UI", system-ui, sans-serif; color: #1f2937; background: #f6f7f9; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 18px 48px; background: #fff; border-bottom: 1px solid #e5e7eb; }
  .logo { font-weight: 700; font-size: 20px; letter-spacing: -0.02em; } .logo span { color: #c2410c; }
  nav a { margin-left: 28px; color: #4b5563; text-decoration: none; }
  main { display: grid; grid-template-columns: 1fr 340px; gap: 28px; max-width: 1080px; margin: 28px auto; padding: 0 24px; }
  .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px 30px; }
  h1 { font-size: 24px; margin: 0 0 4px; } .muted { color: #6b7280; margin: 0 0 18px; }
  label { display: block; font-weight: 600; font-size: 13px; margin: 0 0 6px; }
  input[type=text], input[type=email], select { width: 100%; padding: 10px 12px; border: 1px solid #d1d5db; border-radius: 8px; font: inherit; margin-bottom: 14px; background: #fff; }
  .row { display: grid; grid-template-columns: 2fr 1fr; gap: 16px; }
  .check { display: flex; gap: 10px; align-items: center; font-weight: 400; margin: 2px 0 18px; }
  button { background: #c2410c; color: #fff; border: 0; border-radius: 8px; padding: 12px 22px; font: 600 15px "Segoe UI", sans-serif; cursor: pointer; }
  .item { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
  .total { display: flex; justify-content: space-between; font-weight: 700; padding-top: 14px; font-size: 17px; }
  .thumb { width: 44px; height: 44px; border-radius: 8px; background: linear-gradient(135deg,#fdba74,#c2410c); margin-right: 12px; }
  .item-left { display: flex; align-items: center; }`;
const header = `<header><div class="logo">Brightline <span>Outfitters</span></div>
  <nav><a href="#">Shop</a><a href="#">Journal</a><a href="#">Help</a><a href="#">Cart (2)</a></nav></header>`;
const CHECKOUT = `<!doctype html><html><head><meta charset="utf-8"><title>Checkout — Brightline Outfitters</title><style>${css}</style></head><body>${header}
<main><section class="card"><h1>Checkout</h1><p class="muted">Where should we send your order?</p>
  <form id="checkout" onsubmit="event.preventDefault(); location.href='${SHOP}/confirmation';">
    <label for="name">Full name</label><input type="text" id="name" name="fullName" autocomplete="off">
    <label for="email">Email</label><input type="email" id="email" name="email" autocomplete="off">
    <div class="row"><div><label for="card">Card number</label><input type="text" id="card" name="cardNumber" autocomplete="off"></div>
      <div><label for="exp">Expiry</label><input type="text" id="exp" name="expiry" autocomplete="off"></div></div>
    <label for="country">Country</label>
    <select id="country" name="country"><option value="">Choose…</option><option>Canada</option><option>Germany</option><option>India</option><option>United Kingdom</option><option>United States</option></select>
    <label class="check"><input type="checkbox" id="terms" name="terms"> I agree to the terms of sale</label>
    <button type="submit" id="place">Place order</button>
  </form></section>
  <aside class="card"><h1 style="font-size:18px;margin-bottom:12px">Your order</h1>
    <div class="item"><div class="item-left"><div class="thumb"></div>Trail Runner 2</div><div>$129.00</div></div>
    <div class="item"><div class="item-left"><div class="thumb" style="background:linear-gradient(135deg,#93c5fd,#1d4ed8)"></div>Merino Socks ×2</div><div>$36.00</div></div>
    <div class="item"><div>Shipping</div><div>Free</div></div><div class="total"><div>Total</div><div>$165.00</div></div></aside>
</main></body></html>`;
const CONFIRMATION = `<!doctype html><html><head><meta charset="utf-8"><title>Order confirmed — Brightline Outfitters</title><style>${css}</style></head><body>${header}
<main style="grid-template-columns:1fr"><section class="card" style="text-align:center;padding:56px">
  <h1>Thanks, Jordan — order BL-20481 is confirmed</h1><p class="muted">A receipt is on its way to your inbox.</p>
  <button id="track" type="button">Track your order</button></section></main></body></html>`;

const send = (page, m) => page.evaluate((msg) => new Promise((r) => chrome.runtime.sendMessage(msg, r)), m);
const hiDpi = async (context, page, width, height) => {
  const cdp = await context.newCDPSession(page);   // --force-device-scale-factor alone doesn't reach these pages
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
};
const shot = async (page, name, opts = {}) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(OUT, name), ...opts }); console.log('  ' + name); };
// Document-relative CSS-pixel boxes, keyed by name; nth picks one of several matches.
const boxes = (page, wanted) => page.evaluate((w) => Object.fromEntries(Object.entries(w).map(([k, [sel, nth = 0]]) => {
  const el = document.querySelectorAll(sel)[nth];
  if (!el) return [k, null];
  const r = el.getBoundingClientRect();
  return [k, [Math.round(r.left + scrollX), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)]];
})), wanted);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const layout = {};
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, viewport: null, acceptDownloads: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--window-size=1216,845', '--force-device-scale-factor=2']
  });
  try {
    await context.route(`${SHOP}/**`, (route) => route.fulfill({ status: 200, contentType: 'text/html',
      body: new URL(route.request().url()).pathname.startsWith('/confirmation') ? CONFIRMATION : CHECKOUT }));
    let sw = context.serviceWorkers()[0];
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const id = new URL(sw.url()).hostname;
    const popupUrl = `chrome-extension://${id}/src/ui/popup/popup.html`;
    const popupBoxes = { band: ['header.band'], tabs: ['.tabs'], hero: ['#recordingHero'], live: ['#liveStepsViewer'], start: ['#startBtn'] };

    // 1. The popup as a new user first sees it
    const idle = await context.newPage();
    await hiDpi(context, idle, 380, 640);
    await idle.goto(popupUrl);
    await idle.waitForTimeout(1500);
    const version = await idle.evaluate(() => chrome.runtime.getManifest().version);
    await shot(idle, 'popup-idle.png');
    layout.popupIdle = { w: 380, h: 640, ...(await boxes(idle, popupBoxes)) };
    const { settings } = await send(idle, { action: 'getSettings' });
    await send(idle, { action: 'saveSettings', settings: { ...settings, captureApiCalls: false, autoScreenshot: false, captureOnNavigation: true } });

    // 2. Record the checkout test
    const site = await context.newPage();
    await site.goto(`${SHOP}/checkout`);
    await site.waitForTimeout(500);
    const tabId = await idle.evaluate(async (o) => (await chrome.tabs.query({})).find((t) => t.url && t.url.startsWith(o)).id, SHOP);
    const started = await send(idle, { action: 'startRecording', tabId, tabInfo: { url: `${SHOP}/checkout`, title: 'Checkout smoke test', width: 1200, height: 750, tabId } });
    if (!started || !started.success) throw new Error('start failed ' + JSON.stringify(started));
    await idle.close();

    await site.bringToFront();
    await site.waitForTimeout(700);
    const type = async (sel, text) => { await site.locator(sel).click(); await site.keyboard.type(text, { delay: 25 }); await site.waitForTimeout(150); };
    await type('#name', 'Jordan Rivera');
    await type('#email', 'jordan@example.com');
    await type('#card', '4242 4242 4242 4242');
    await type('#exp', '12/29');
    await site.locator('#country').focus();
    await site.keyboard.type('United K', { delay: 60 });   // real key presses give a trusted change event
    await site.keyboard.press('Tab');
    await site.locator('#terms').check();
    await site.waitForTimeout(900);
    await site.locator('#btn-screenshot').click();          // evidence before submitting
    await site.waitForTimeout(1500);
    await shot(site, 'page-checkout-recording.png');
    await site.locator('#place').click();
    await site.waitForURL('**/confirmation**');
    await site.waitForTimeout(2500);

    // 3. The popup opened mid-recording, as a user would
    const pop = await context.newPage();
    await hiDpi(context, pop, 380, 900);
    await pop.goto(popupUrl);
    await pop.waitForTimeout(3000);
    await shot(pop, 'popup-recording.png');
    layout.popupRecording = { w: 380, h: 900, ...(await boxes(pop, popupBoxes)) };

    // 4. Stop: the review page opens
    const reviewOpened = context.waitForEvent('page', { timeout: 15000 });
    await send(pop, { action: 'stopRecording', tabId });
    const review = await reviewOpened;
    await hiDpi(context, review, 1200, 900);
    await review.waitForLoadState('domcontentloaded');
    await review.waitForTimeout(2000);
    await pop.close().catch(() => {});
    for (const [sel, v] of [['#sessionName', 'Checkout smoke test'], ['#sessionAuthor', 'Nataraaj'], ['#sessionTestCaseId', 'TC-118'],
      ['#sessionBuild', '4.2.0'], ['#sessionTestEnvironment', 'Staging'], ['#sessionTicket', 'QA-512']]) {
      await review.locator(sel).fill(v); await review.locator(sel).press('Tab');
    }
    const passes = review.locator('.verdict-btn[data-verdict="pass"]');
    for (let i = 0, n = await passes.count(); i < n; i++) { await passes.nth(i).click(); await review.waitForTimeout(120); }
    await review.evaluate(() => { document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); });
    await review.waitForTimeout(400);
    await review.screenshot({ path: path.join(OUT, 'review-full.png'), fullPage: true }); console.log('  review-full.png');
    const full = await review.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
    layout.review = { w: full[0], h: full[1], ...(await boxes(review, {
      step2: ['.step-card', 1], step3: ['.step-card', 2], copy: ['#copyStepsBtn'], audit: ['#privacyAuditBtn'] })) };

    await review.locator('#stepsContainer img').last().click();
    await review.waitForTimeout(900);
    await shot(review, 'review-screenshot-viewer.png');
    layout.viewer = { w: 1200, h: 900, ...(await boxes(review, { image: ['#screenshotViewer img'] })) };
    await review.locator('#closeScreenshotViewer').click();

    fs.writeFileSync(path.join(OUT, 'layout.json'), JSON.stringify(layout, null, 1));
    console.log(`captured from extension ${version}; layout.json written`);
  } finally {
    await context.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
