#!/usr/bin/env node

/**
 * Build the project site's sample exports and share card from the real extension.
 *
 * Loads the built extension (dist/) in Playwright's Chromium, records a short
 * checkout session on a sample shop (TC-208, the one the site's demo shows),
 * and writes:
 *   docs/samples/*             the real Word, PDF, CSV, JSON and Markdown exports
 *   docs/img/og.png            the social share card (built from the review screen)
 *   docs/site-data.js          the version docs/index.html shows as the latest release
 *
 * The screenshots taken along the way (popup, page, review UI) go to a temp
 * folder; only og.png uses one of them.
 *
 * Re-run after any UI change so the site always shows the current screens:
 *   npm run build && npm run site:screens
 *
 * The sample page is served by request interception, so nothing touches the
 * network and the session contains only the fixture data below.
 */

const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const IMG_DIR = path.join(ROOT, 'docs', 'img');
const FRAME_DIR = path.join(require('os').tmpdir(), 'testsnapper-site-frames');
const SAMPLE_DIR = path.join(ROOT, 'docs', 'samples');
const ORIGIN = 'https://shop.example.com';
const SESSION_NAME = 'Checkout with a new card';
const SAMPLE_BASE = 'checkout-with-a-new-card';
// Keep "HeadlessChrome" out of the sample exports' environment field
// (the flag also covers the extension's service worker).
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';

const PAGE_CSS = `
  body { margin: 0; font: 15px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif; background: #f4f6fb; color: #1d2433; }
  header { display: flex; align-items: center; gap: 10px; padding: 14px 32px; background: #fff; border-bottom: 1px solid #e3e8f2; font-weight: 700; }
  header i { width: 22px; height: 22px; border-radius: 6px; background: #5b6cff; }
  main { max-width: 380px; margin: 56px auto; background: #fff; border: 1px solid #e3e8f2; border-radius: 12px; padding: 28px; }
  h1 { font-size: 20px; margin: 0 0 18px; }
  label { display: block; font-size: 13px; color: #5b6478; margin: 14px 0 6px; }
  input, select { width: 100%; box-sizing: border-box; height: 38px; padding: 0 10px; border: 1px solid #cfd6e4; border-radius: 8px; font: inherit; background: #fff; }
  button, .btn { display: block; text-align: center; text-decoration: none; line-height: 40px; margin-top: 20px; width: 100%; height: 40px; border: 0; border-radius: 8px; background: #5b6cff; color: #fff; font: 600 15px/40px system-ui; }
  .row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #eef1f7; }
  .row.total { font-weight: 700; border: 0; }
  .banner { padding: 14px 16px; border-radius: 8px; background: #eef2fb; color: #2b3a67; font-weight: 600; }
`;
const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>Shop: ${title}</title><style>${PAGE_CSS}</style></head><body>
  <header><i></i>Example Shop</header><main>${body}</main></body></html>`;
const CART = page('Cart', `<h1>Your order</h1>
  <div class="row"><span>Trail running shoes</span><span>CA$74.20</span></div>
  <div class="row"><span>Shipping</span><span>CA$10.00</span></div>
  <div class="row total"><span>Total</span><span>CA$84.20</span></div>
  <a class="btn" href="/checkout/payment" id="continue">Continue to Payment</a>`);
const PAYMENT = page('Payment', `<h1>Payment</h1>
  <form action="/checkout/confirmation" method="post">
    <label for="fullName">Full name</label><input id="fullName" name="fullName" autocomplete="off">
    <label for="cardNumber">Card number</label><input id="cardNumber" name="cardNumber" autocomplete="cc-number" inputmode="numeric">
    <label for="country">Country</label><select id="country" name="country"><option value="">Select a country</option><option>United States</option><option>Canada</option><option>United Kingdom</option></select>
    <button type="submit" id="placeOrder">Place order · CA$84.20</button>
  </form>`);
// The bug the sample session catches: the confirmation shows $0.00
const CONFIRMATION = page('Order placed', `<h1>Order placed</h1>
  <p class="banner">Thanks, Jane. Your order is confirmed.</p>
  <div class="row"><span>Order</span><span>#100482</span></div>
  <div class="row total"><span>Total charged</span><span>$0.00</span></div>`);

/**
 * Screenshot a page into the temp frame folder. The captions and targets the
 * callers pass describe each moment of the session; only the image is kept.
 * A `quick` frame is one keystroke of typing.
 */
async function frame(page, file, { quick = false } = {}) {
  await page.waitForTimeout(quick ? 60 : 250);
  await page.screenshot({ path: path.join(FRAME_DIR, file) });
}

/**
 * Type into the focused field one key at a time, keeping a quick frame every
 * `every` keys (the finished text is the next normal frame). Each key lands
 * well inside the recorder's 800 ms input debounce, so it is still one step.
 */
async function typeFrames(page, text, prefix, meta, every = 1) {
  for (let i = 1; i <= text.length; i++) {
    await page.keyboard.type(text[i - 1]);
    if (i < text.length && i % every === 0) {
      await frame(page, `${prefix}${String(i).padStart(2, '0')}.png`, { ...meta, quick: true });
    }
  }
}

async function send(page, message) {
  return page.evaluate((m) => new Promise((resolve) => chrome.runtime.sendMessage(m, resolve)), message);
}

async function main() {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) {
    throw new Error('dist/ not found. Run "npm run build" first.');
  }
  fs.mkdirSync(IMG_DIR, { recursive: true });
  fs.mkdirSync(FRAME_DIR, { recursive: true });
  fs.mkdirSync(SAMPLE_DIR, { recursive: true });

  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    // Optional: point at an already-installed Chromium instead of the one
    // matching this Playwright version (`npx playwright install chromium`).
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    acceptDownloads: true,
    // A real 1200×750 page (the window adds 16×95 px of frame), not an emulated
    // viewport: headless chrome.tabs.captureVisibleTab captures the window, so
    // with emulation the recorded screenshots showed only a corner of the page.
    viewport: null,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--user-agent=${USER_AGENT}`,
      '--window-size=1216,845']
  });

  try {
    await context.route(`${ORIGIN}/**`, (route) => {
      const url = new URL(route.request().url());
      const body = url.pathname.endsWith('/confirmation') ? CONFIRMATION
        : url.pathname.endsWith('/payment') ? PAYMENT : CART;
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
    });

    let sw = context.serviceWorkers()[0];
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extId = new URL(sw.url()).hostname;
    const popupUrl = `chrome-extension://${extId}/src/ui/popup/popup.html`;

    // The page under test
    const site = await context.newPage();
    await site.goto(`${ORIGIN}/checkout/cart`);
    await site.waitForTimeout(500);

    // 1. Popup, ready to record
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 380, height: 600 });
    await popup.goto(popupUrl);
    await popup.waitForTimeout(800);
    await frame(popup, 'walk-01-popup.png', {
      chapter: 0, caption: 'Open TestSnapper and press Start', target: '#startBtn', url: 'TestSnapper popup'
    });

    const tabId = await popup.evaluate(async (origin) => {
      const tabs = await chrome.tabs.query({});
      return tabs.find((t) => t.url && t.url.startsWith(origin)).id;
    }, ORIGIN);
    const started = await send(popup, {
      action: 'startRecording', tabId,
      tabInfo: { url: `${ORIGIN}/checkout/cart`, title: SESSION_NAME, width: 1200, height: 750, tabId }
    });
    if (!started || !started.success) throw new Error('startRecording failed: ' + JSON.stringify(started));
    await popup.close();

    // 2. Use the site
    await site.bringToFront();
    await site.waitForTimeout(600);
    const PAY = `${ORIGIN}/checkout/payment`;
    await frame(site, 'walk-02-page.png', {
      chapter: 1, caption: 'Use the site as normal', target: '#continue', url: `${ORIGIN}/checkout/cart`
    });
    await site.locator('#continue').click();
    await site.waitForURL('**/checkout/payment');
    await site.waitForTimeout(1200);
    await site.locator('#fullName').focus();
    await typeFrames(site, 'Jane Doe', 'walk-02-type-',
      { chapter: 1, caption: 'Use the site as normal', url: PAY });
    await site.locator('#cardNumber').focus();
    await frame(site, 'walk-03-typed.png', {
      chapter: 1, caption: 'Each action is recorded as a step', target: '#cardNumber', url: PAY
    });
    // Stripe's public test card number, not a real card
    await typeFrames(site, '4242424242424242', 'walk-03-type-',
      { chapter: 1, caption: 'Each action is recorded as a step', url: PAY }, 2);
    await site.waitForTimeout(300);
    // Typed, not selectOption(): the recorder ignores untrusted (script) events
    await site.locator('#country').focus();
    await site.keyboard.type('Can');
    await site.keyboard.press('Tab');
    await site.waitForTimeout(900);
    await frame(site, 'walk-04-card.png', {
      chapter: 1, caption: 'Card numbers are masked as they are recorded', target: '#placeOrder', url: PAY
    });
    // A screenshot of the filled form, so the sample shows the card blacked out
    await site.locator('#country').blur();
    await site.locator('#btn-screenshot').click();
    await site.waitForTimeout(1500);
    await site.locator('#placeOrder').click();
    await site.waitForURL('**/checkout/confirmation');
    await site.waitForTimeout(1200);
    await frame(site, 'walk-05-dashboard.png', {
      chapter: 1, caption: 'Page changes are captured too', url: `${ORIGIN}/checkout/confirmation`
    });
    await frame(site, 'walk-05b-screenshot.png', {
      chapter: 1, caption: 'Take a screenshot any time from the toolbar', target: '#btn-screenshot', url: `${ORIGIN}/checkout/confirmation`
    });
    await site.locator('#btn-screenshot').click();
    await site.waitForTimeout(1500);

    // 3. Popup with live steps, then stop
    const popup2 = await context.newPage();
    await popup2.setViewportSize({ width: 380, height: 600 });
    await popup2.goto(popupUrl);
    await popup2.waitForTimeout(1000);
    await frame(popup2, 'walk-06-popup-live.png', {
      chapter: 2, caption: 'Press Stop when you are done', target: '#stopBtn', url: 'TestSnapper popup'
    });
    const reviewOpened = context.waitForEvent('page', { timeout: 15000 });
    await send(popup2, { action: 'stopRecording', tabId });
    const review = await reviewOpened;
    await review.setViewportSize({ width: 1200, height: 750 });
    await review.waitForLoadState('domcontentloaded');
    await review.waitForTimeout(2000);
    await popup2.close().catch(() => {});

    // 4. Review page: report details (they head every export), then Pass/Fail
    const details = [
      ['#sessionName', SESSION_NAME], ['#sessionAuthor', 'QA team'],
      ['#sessionTestCaseId', 'TC-208'], ['#sessionBuild', '4.12'],
      ['#sessionTestEnvironment', 'Staging'], ['#sessionTicket', 'QA-1412']
    ];
    for (const [sel, value] of details) {
      await review.locator(sel).fill(value);
      await review.locator(sel).press('Tab'); // saves on change
    }
    await review.evaluate(() => { document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); });
    await frame(review, 'walk-07-review.png', {
      chapter: 2, caption: 'Add the test case details for the report', target: '#sessionTestCaseId', url: 'TestSnapper review'
    });
    const passes = review.locator('.verdict-btn[data-verdict="pass"]');
    for (let i = 0, n = await passes.count(); i < n; i++) {
      await passes.nth(i).click();
      await review.waitForTimeout(150);
    }
    // The check that fails: a manual step at the end, marked Fail with what happened
    await review.locator('#addStepAtEndBtn').click();
    await review.locator('#newStepDescription').fill('Confirmation shows the order total');
    await review.locator('#newStepAction').selectOption('check');
    await review.locator('#confirmAddStep').click();
    await review.waitForTimeout(1200);
    await review.locator('.verdict-btn[data-verdict="fail"]').last().click();
    await review.waitForTimeout(400);
    const actual = review.locator('.step-actual').last();
    await actual.fill('Shows "$0.00" instead of "CA$84.20"');
    await actual.press('Enter');
    await review.waitForTimeout(400);
    // Scroll down to the later steps, including the screenshot step
    await review.evaluate(() => {
      const shots = document.querySelectorAll('#stepsContainer img');
      const target = shots.length ? shots[shots.length - 1] : document.querySelector('#stepsContainer');
      target.scrollIntoView({ block: 'center' });
    });
    await review.waitForTimeout(600);
    await frame(review, 'walk-07b-steps.png', {
      chapter: 2, caption: 'Mark each step Pass or Fail', target: '.verdict-btn[aria-pressed="true"]', url: 'TestSnapper review'
    });
    // Hide an area: draw one box on the screenshot, show it, then cancel (nothing saved)
    await review.locator('#stepsContainer img').last().click();
    await review.locator('#redactStartBtn').click();
    // Over the confirmation's order banner
    await review.waitForTimeout(400);
    const stage = await review.locator('#screenshotViewerImg').boundingBox();
    await review.mouse.move(stage.x + stage.width * 0.34, stage.y + stage.height * 0.255);
    await review.mouse.down();
    await review.mouse.move(stage.x + stage.width * 0.66, stage.y + stage.height * 0.345, { steps: 8 });
    await review.mouse.up();
    await frame(review, 'walk-07c-hide.png', {
      chapter: 2, caption: 'Hide anything else in a screenshot', target: '#redactSaveBtn', url: 'TestSnapper review'
    });
    await review.locator('#redactCancelBtn').click();
    await review.locator('#closeScreenshotViewer').click();
    await review.waitForTimeout(300);
    await review.evaluate(() => window.scrollTo(0, 0));
    await review.locator('#privacyAuditBtn').click();
    await review.waitForTimeout(600);
    await frame(review, 'walk-08-privacy.png', {
      chapter: 2, caption: 'The privacy audit lists what was masked', url: 'TestSnapper review'
    });
    await review.locator('#closePrivacyAudit').click();

    // 5. Export
    await review.locator('#exportFormat').selectOption('docx');
    await review.evaluate(() => window.scrollTo(0, 0));
    await frame(review, 'walk-09-export.png', {
      chapter: 3, caption: 'Pick a format and export', target: '#saveExportBtn', url: 'TestSnapper review'
    });
    await review.locator('#exportConfigDetails summary').click();
    await review.waitForTimeout(300);
    await review.locator('#previewExportBtn').click();
    await review.waitForTimeout(800);
    await frame(review, 'walk-10-preview.png', {
      chapter: 3, caption: 'Preview the document before you save it', url: 'TestSnapper review'
    });
    await review.locator('#closeExportPreview').click();

    // Real export files for the site's samples section
    const exts = { docx: 'docx', pdf: 'pdf', csv: 'csv', json: 'json', markdown: 'md' };
    for (const [fmt, ext] of Object.entries(exts)) {
      await review.locator('#exportFormat').selectOption(fmt);
      const dl = review.waitForEvent('download', { timeout: 30000 });
      await review.locator('#saveExportBtn').click();
      const file = await dl;
      await file.saveAs(path.join(SAMPLE_DIR, `${SAMPLE_BASE}.${ext}`));
      console.log(`  samples/${SAMPLE_BASE}.${ext}`);
      await review.waitForTimeout(500);
    }

    // Social share card (og:image), built from the icon and the review screen
    const b64 = (f) => fs.readFileSync(f).toString('base64');
    const card = await context.newPage();
    await card.setViewportSize({ width: 1200, height: 630 });
    await card.setContent(`<!doctype html><html><body style="margin:0;width:1200px;height:630px;overflow:hidden;
      background:#2F5FC4;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#fff;position:relative">
      <div style="position:absolute;left:72px;top:72px;display:flex;align-items:center;gap:18px;font-size:34px;font-weight:700">
        <img src="data:image/png;base64,${b64(path.join(ROOT, 'docs', 'icon.png'))}" style="width:64px;height:64px;border-radius:14px;box-shadow:0 0 0 3px rgba(255,255,255,.45)">TestSnapper</div>
      <div style="position:absolute;left:72px;top:190px;width:470px;font-size:54px;line-height:1.1;font-weight:800">
        Stop writing test steps by hand.</div>
      <div style="position:absolute;left:72px;bottom:72px;font-size:24px;opacity:.9">Free Chrome extension</div>
      <img src="data:image/png;base64,${b64(path.join(FRAME_DIR, 'walk-07-review.png'))}"
        style="position:absolute;left:600px;top:90px;width:760px;border-radius:14px;box-shadow:0 30px 60px rgba(0,0,0,.35)">
      </body></html>`);
    await card.screenshot({ path: path.join(IMG_DIR, 'og.png') });
    console.log('  og.png');

    // A plain script, not JSON, so it also works when index.html is opened
    // straight from disk (file:// blocks fetch()).
    const siteData = {
      generated: new Date().toISOString().slice(0, 10),
      version: require(path.join(ROOT, 'package.json')).version
    };
    fs.writeFileSync(
      path.join(ROOT, 'docs', 'site-data.js'),
      '// Generated by scripts/capture-site-screens.js. Do not edit by hand.\n' +
      'window.SITE_DATA = ' + JSON.stringify(siteData, null, 2) + ';\n'
    );
    console.log('  site-data.js');
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
