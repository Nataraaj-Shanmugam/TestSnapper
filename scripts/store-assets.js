/**
 * Generate the Chrome Web Store screenshots and promo tiles from the built
 * extension, using a fictional demo shop — so the images always show the
 * current UI and can be regenerated for every release.
 *
 *   npm run build && npm run store-assets
 *
 * Output: release/store-assets/*.png (1280×800 screenshots, 440×280 and
 * 1400×560 promo tiles). The store icon (store-icon-128.png) comes from
 * `npm run icons` and is left untouched here.
 *
 * Everything shown is made up: the shop ("Brightline Outfitters"), the
 * customer, and the card number (Stripe's public test number, which the
 * extension masks anyway).
 */
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXTENSION = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'release', 'store-assets');
// Uncaptioned UI captures for the project site (docs/index.html).
const SITE = path.join(ROOT, 'docs', 'assets', 'screens');
const SHOP = 'https://shop.brightline.test';
const W = 1280;
const H = 800;

const BRAND = { navy: '#0F172A', slate: '#1E293B', blue: '#3A6699', sky: '#4A7FB5', ice: '#E8F0F8' };

// ─── Demo shop ─────────────────────────────────────────────────────────────

const shopCss = `
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 "Segoe UI", system-ui, -apple-system, sans-serif; color: #1f2937; background: #f6f7f9; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 18px 48px; background: #fff; border-bottom: 1px solid #e5e7eb; }
  .logo { font-weight: 700; font-size: 20px; letter-spacing: -0.02em; }
  .logo span { color: #c2410c; }
  nav a { margin-left: 28px; color: #4b5563; text-decoration: none; }
  main { display: grid; grid-template-columns: 1fr 360px; gap: 32px; max-width: 1080px; margin: 36px auto; padding: 0 24px; }
  .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 28px 32px; }
  h1 { font-size: 24px; margin: 0 0 4px; }
  .muted { color: #6b7280; margin: 0 0 24px; }
  .steps { display: flex; gap: 10px; margin-bottom: 24px; font-size: 13px; color: #6b7280; }
  .steps b { color: #c2410c; }
  label { display: block; font-weight: 600; font-size: 13px; margin: 0 0 6px; }
  input[type=text], input[type=email], select { width: 100%; padding: 11px 12px; border: 1px solid #d1d5db; border-radius: 8px; font: inherit; margin-bottom: 18px; background: #fff; }
  .row { display: grid; grid-template-columns: 2fr 1fr; gap: 16px; }
  .check { display: flex; gap: 10px; align-items: center; font-weight: 400; margin: 4px 0 22px; }
  button { background: #c2410c; color: #fff; border: 0; border-radius: 8px; padding: 13px 22px; font: 600 15px inherit; cursor: pointer; }
  .item { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
  .total { display: flex; justify-content: space-between; font-weight: 700; padding-top: 14px; font-size: 17px; }
  .thumb { width: 44px; height: 44px; border-radius: 8px; background: linear-gradient(135deg,#fdba74,#c2410c); margin-right: 12px; }
  .item-left { display: flex; align-items: center; }
`;

const shopHeader = `<header><div class="logo">Brightline <span>Outfitters</span></div>
  <nav><a href="#">Shop</a><a href="#">Journal</a><a href="#">Help</a><a href="#">Cart (2)</a></nav></header>`;

const checkoutPage = `<!doctype html><html><head><meta charset="utf-8"><title>Checkout — Brightline Outfitters</title><style>${shopCss}</style></head><body>
${shopHeader}
<main>
  <section class="card">
    <div class="steps"><b>1 Details</b> › 2 Payment › 3 Review</div>
    <h1>Checkout</h1><p class="muted">Where should we send your order?</p>
    <form id="checkout" action="${SHOP}/confirmation" method="get" onsubmit="event.preventDefault(); location.href='${SHOP}/confirmation';">
      <label for="name">Full name</label><input type="text" id="name" name="fullName" autocomplete="name">
      <label for="email">Email address</label><input type="email" id="email" name="email" autocomplete="email">
      <div class="row">
        <div><label for="card">Card number</label><input type="text" id="card" name="cardNumber" autocomplete="cc-number"></div>
        <div><label for="exp">Expiry</label><input type="text" id="exp" name="expiry" autocomplete="cc-exp"></div>
      </div>
      <label for="country">Country</label>
      <select id="country" name="country"><option value="">Choose…</option><option>Canada</option><option>Germany</option><option>India</option><option>United Kingdom</option><option>United States</option></select>
      <label class="check"><input type="checkbox" id="terms" name="terms"> I agree to the terms of sale</label>
      <button type="submit" id="continue">Continue to payment</button>
    </form>
  </section>
  <aside class="card">
    <h1 style="font-size:18px;margin-bottom:12px">Your order</h1>
    <div class="item"><div class="item-left"><div class="thumb"></div>Trail Runner 2</div><div>$129.00</div></div>
    <div class="item"><div class="item-left"><div class="thumb" style="background:linear-gradient(135deg,#93c5fd,#1d4ed8)"></div>Merino Socks ×2</div><div>$36.00</div></div>
    <div class="item"><div>Shipping</div><div>Free</div></div>
    <div class="total"><div>Total</div><div>$165.00</div></div>
  </aside>
</main></body></html>`;

const confirmationPage = `<!doctype html><html><head><meta charset="utf-8"><title>Order confirmed — Brightline Outfitters</title><style>${shopCss}</style></head><body>
${shopHeader}
<main style="grid-template-columns:1fr"><section class="card" style="text-align:center;padding:56px">
  <h1>Thanks, Jordan — order BL-20481 is confirmed</h1><p class="muted">A receipt is on its way to your inbox.</p>
  <button id="track" type="button">Track your order</button>
</section></main></body></html>`;

// ─── Helpers ───────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dataUrl = (file) => `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;

/**
 * A project-site image. The browser runs at 2× device pixels, so this keeps
 * every pixel and stays sharp on high-DPI screens; store images use
 * `scale: 'css'` to stay at their exact 1× sizes. Pass `clip` to crop to the
 * part of the UI a site card is about, or `locator` for one element.
 */
async function siteShot(page, name, { clip, locator } = {}) {
  const options = { path: path.join(SITE, `${name}.jpg`), type: 'jpeg', quality: 90, scale: 'device' };
  if (locator) await locator.screenshot(options);
  else await page.screenshot({ ...options, clip });
}

function send(page, message) {
  return page.evaluate((m) => new Promise((resolve) => chrome.runtime.sendMessage(m, resolve)), message);
}

/** Render an HTML composition to a PNG of the given size. */
async function compose(context, html, file, width = W, height = H) {
  const page = await context.newPage();
  await page.setViewportSize({ width, height });
  await page.setContent(html, { waitUntil: 'load' });
  await sleep(150);
  await page.screenshot({ path: file, clip: { x: 0, y: 0, width, height }, scale: 'css' });
  await page.close();
}

/** A store screenshot: a caption band above a framed UI capture. */
function captioned(title, subtitle, imageFile, { crop = 'top' } = {}) {
  return `<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: linear-gradient(160deg, ${BRAND.slate}, ${BRAND.navy});
           font-family: "Segoe UI", system-ui, -apple-system, sans-serif; color: #fff; }
    .cap { height: 132px; padding: 30px 64px 0; }
    h1 { margin: 0; font-size: 34px; font-weight: 650; letter-spacing: -0.01em; }
    p { margin: 8px 0 0; font-size: 17px; color: #cbd5e1; }
    .frame { position: absolute; left: 64px; right: 64px; top: 132px; bottom: 0; border-radius: 12px 12px 0 0; overflow: hidden;
             box-shadow: 0 20px 60px rgba(0,0,0,.45); background: #fff; }
    .frame img { width: 100%; display: block; object-fit: cover; object-position: ${crop}; height: 100%; }
  </style></head><body>
    <div class="cap"><h1>${title}</h1><p>${subtitle}</p></div>
    <div class="frame"><img src="${dataUrl(imageFile)}"></div>
  </body></html>`;
}

// ─── Main ──────────────────────────────────────────────────────────────────

(async () => {
  if (!fs.existsSync(path.join(EXTENSION, 'manifest.json'))) {
    throw new Error('dist/ is missing — run "npm run build" first.');
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(SITE, { recursive: true });
  const raw = (name) => path.join(OUT, `_raw-${name}.png`);

  const context = await chromium.launchPersistentContext('', {
    headless: false,
    viewport: { width: W, height: H },
    deviceScaleFactor: 2, // site images keep it; store images use scale: 'css'
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--no-sandbox'],
  });

  try {
    let sw = context.serviceWorkers()[0];
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
    const extensionId = new URL(sw.url()).hostname;
    const ext = (p) => `chrome-extension://${extensionId}/${p}`;

    const html = 'text/html; charset=utf-8';
    await context.route(`${SHOP}/checkout`, (r) => r.fulfill({ contentType: html, body: checkoutPage }));
    await context.route(`${SHOP}/confirmation`, (r) => r.fulfill({ contentType: html, body: confirmationPage }));

    const shop = await context.newPage();
    await shop.goto(`${SHOP}/checkout`);
    await sleep(500);

    const ctl = await context.newPage();
    await ctl.goto(ext('src/ui/popup/popup.html'));
    await sleep(600);
    const tabId = await ctl.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)?.id, `${SHOP}/checkout`);
    // Settings that make a good-looking session: screenshots on each page.
    const { settings } = await send(ctl, { action: 'getSettings' });
    await send(ctl, { action: 'saveSettings', settings: { ...settings, captureOnNavigation: true, autoScreenshot: false } });
    const started = await send(ctl, {
      action: 'startRecording', tabId,
      tabInfo: { url: `${SHOP}/checkout`, title: 'Checkout — Brightline Outfitters', width: W, height: H, tabId },
    });
    if (!started?.success) throw new Error(`startRecording failed: ${started?.error}`);

    // ── Record a realistic checkout ──
    await shop.bringToFront();
    await sleep(400);
    await shop.locator('#name').pressSequentially('Jordan Avery', { delay: 25 });
    await shop.locator('#email').pressSequentially('jordan.avery@example.com', { delay: 15 });
    await shop.locator('#card').pressSequentially('4242 4242 4242 4242', { delay: 15 });
    await shop.locator('#exp').pressSequentially('08/29', { delay: 25 });
    await shop.selectOption('#country', 'Canada');
    await shop.check('#terms');
    await sleep(900);
    await send(ctl, { action: 'captureScreenshot', tabId });
    await shop.bringToFront();
    await sleep(600);
    // Screenshot 1 raw: the shop with TestSnapper's floating panel.
    await shop.screenshot({ path: raw('recording'), scale: 'css' });
    await siteShot(shop, 'recording');
    // The site's "Record" card: the form and the floating panel, close up.
    await siteShot(shop, 'recording-card', { clip: { x: 40, y: 0, width: 800, height: 550 } });

    // Popup during the recording. It is opened as a tab here, so tell it which
    // tab is being recorded (the toolbar popup gets that from the active tab).
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 400, height: 600 });
    await popup.addInitScript((id) => {
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = (msg, ...rest) =>
        original(msg && msg.action === 'getState' ? { ...msg, tabId: id } : msg, ...rest);
    }, tabId);
    await popup.goto(ext('src/ui/popup/popup.html'));
    await sleep(1200);
    await popup.screenshot({ path: raw('popup'), scale: 'css' });
    await siteShot(popup, 'popup');
    await popup.close();

    await shop.bringToFront();
    await shop.click('#continue');
    await shop.waitForURL(`${SHOP}/confirmation`);
    await sleep(1500);
    await shop.click('#track');
    await sleep(700);

    const reviewOpened = context.waitForEvent('page', { timeout: 10_000 });
    await send(ctl, { action: 'stopRecording', tabId });
    const review = await reviewOpened;
    await review.setViewportSize({ width: W, height: H });
    await review.waitForLoadState();
    await sleep(1800);
    // Name the session the way a tester would (saved on blur).
    await review.fill('#sessionName', 'Guest checkout — happy path');
    await review.fill('#sessionAuthor', 'QA — Sprint 14');
    await review.locator('#sessionAuthor').blur();
    // E-2 report fields and E-1 verdicts, so the screenshots show test evidence.
    for (const [id, value] of [['#sessionTestCaseId', 'TC-142'], ['#sessionBuild', '2.4.1 (build 318)'],
      ['#sessionTestEnvironment', 'Staging · Chrome'], ['#sessionTicket', 'QA-2281']]) {
      await review.fill(id, value);
      await review.locator(id).blur();
    }
    const passButtons = review.locator('.verdict-btn[data-verdict="pass"]');
    for (let i = 0; i < Math.min(8, await passButtons.count()); i++) {
      await passButtons.nth(i).click();
      await sleep(80);
    }
    await review.locator('#sessionName').focus();
    await review.locator('#sessionName').blur();
    await sleep(600);
    await review.screenshot({ path: raw('review'), scale: 'css' });
    // The site's "Export" card: session details, report fields and export, light theme.
    await siteShot(review, 'export-card', { clip: { x: 170, y: 20, width: 930, height: 639 } });

    // Scrolled so a step with its screenshot is in view.
    await review.evaluate(() => {
      const withShot = [...document.querySelectorAll('.step-card')].find((c) => c.querySelector('img'));
      const cards = [...document.querySelectorAll('.step-card')];
      const target = withShot ? cards[Math.max(0, cards.indexOf(withShot) - 2)] : cards[0];
      target?.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -20);
    });
    await sleep(800);
    await review.screenshot({ path: raw('steps'), scale: 'css' });
    await siteShot(review, 'review');
    // The site's "Review" card: the step cards with Pass / Fail, close up.
    await siteShot(review, 'review-card', { clip: { x: 170, y: 160, width: 930, height: 639 } });

    // Privacy Audit.
    await review.evaluate(() => window.scrollTo(0, 0));
    await review.click('#privacyAuditBtn');
    await sleep(700);
    await review.screenshot({ path: raw('audit'), scale: 'css' });
    // The site shows just the dialog: the blurred page behind it is noise there.
    await siteShot(review, 'privacy-audit', { locator: review.locator('#privacyAuditModal .modal-card') });
    await review.keyboard.press('Escape');
    await sleep(300);

    // Dark theme, table view.
    await review.evaluate(() => { localStorage.setItem('theme', 'dark'); localStorage.setItem('testsnapper_view', 'table'); });
    await review.reload();
    await sleep(1800);
    await review.evaluate(() => { const d = document.getElementById('exportConfigDetails'); if (d) d.open = true; });
    await sleep(400);
    await review.screenshot({ path: raw('dark'), scale: 'css' });
    await review.evaluate(() => { localStorage.setItem('theme', 'light'); localStorage.setItem('testsnapper_view', 'cards'); });

    // ── Compose ──
    await compose(context, captioned('Record a test by just doing it',
      'Clicks, typing, choices and page changes become numbered steps with readable field names.', raw('recording')),
      path.join(OUT, 'screenshot-1-record.png'));

    await compose(context, `<!doctype html><html><head><style>
        body { margin:0; width:${W}px; height:${H}px; overflow:hidden; position:relative; font-family:"Segoe UI",system-ui,sans-serif; }
        .page { position:absolute; inset:0; background:url(${dataUrl(raw('recording'))}) top left / cover; filter: blur(2px) brightness(.6); }
        .shade { position:absolute; inset:0; background:linear-gradient(90deg, ${BRAND.navy} 0%, ${BRAND.navy}f0 46%, transparent 72%); }
        .cap { position:absolute; left:64px; top:250px; width:560px; color:#fff; }
        .cap h1 { font-size:38px; margin:0 0 14px; font-weight:650; line-height:1.15; }
        .cap p { font-size:18px; color:#e2e8f0; margin:0; line-height:1.5; }
        .popup { position:absolute; right:72px; top:40px; width:400px; height:600px; border-radius:12px; overflow:hidden;
                 box-shadow:0 24px 70px rgba(0,0,0,.55); background:#fff url(${dataUrl(raw('popup'))}) top left / 400px 600px no-repeat; }
      </style></head><body><div class="page"></div><div class="shade"></div>
      <div class="cap"><h1>Start, pause and stop from the toolbar</h1>
        <p>Watch steps arrive as you test, take screenshots with Ctrl+Shift+S, and pick up your recordings any time.</p></div>
      <div class="popup"></div></body></html>`, path.join(OUT, 'screenshot-2-popup.png'));

    await compose(context, captioned('Review, tidy and reorder',
      'Rename steps, fix values, drag to reorder, add notes and screenshots — with undo.', raw('steps')),
      path.join(OUT, 'screenshot-3-review.png'));

    await compose(context, captioned('Sensitive values are masked before saving',
      'Card numbers, passwords and IDs never reach the export. The Privacy Audit shows what was masked.', raw('audit')),
      path.join(OUT, 'screenshot-4-privacy.png'));

    await compose(context, captioned('Export to Word, PDF, CSV, JSON or Markdown',
      'Session details at the top, export one click away. Light and dark themes. Nothing leaves your computer.', raw('dark')),
      path.join(OUT, 'screenshot-5-export.png'));

    // Full-bleed mark (icon128.png carries Chrome's 16px padding).
    const icon = dataUrl(path.join(ROOT, 'docs', 'assets', 'icon-128.png'));
    await compose(context, `<!doctype html><html><head><style>
        body { margin:0; width:440px; height:280px; overflow:hidden; background:linear-gradient(150deg, ${BRAND.blue}, ${BRAND.navy});
               font-family:"Segoe UI",system-ui,sans-serif; color:#fff; display:flex; flex-direction:column; justify-content:center; padding:0 36px; box-sizing:border-box; }
        .row { display:flex; align-items:center; gap:16px; }
        img { width:76px; height:76px; }
        h1 { font-size:36px; margin:0; font-weight:700; letter-spacing:-.02em; }
        p { font-size:18px; margin:18px 0 0; color:#dbeafe; line-height:1.35; }
      </style></head><body><div class="row"><img src="${icon}"><h1>TestSnapper</h1></div>
      <p>Click through your test.<br>Get step-by-step docs with screenshots.</p></body></html>`,
      path.join(OUT, 'promo-small-440x280.png'), 440, 280);

    await compose(context, `<!doctype html><html><head><style>
        body { margin:0; width:1400px; height:560px; overflow:hidden; position:relative; background:linear-gradient(150deg, ${BRAND.blue}, ${BRAND.navy});
               font-family:"Segoe UI",system-ui,sans-serif; color:#fff; }
        .text { position:absolute; left:80px; top:150px; width:520px; }
        .row { display:flex; align-items:center; gap:18px; }
        img.icon { width:84px; height:84px; }
        h1 { font-size:46px; margin:0; font-weight:700; letter-spacing:-.02em; }
        p { font-size:22px; color:#dbeafe; line-height:1.4; margin:24px 0 0; }
        .shot { position:absolute; left:660px; top:70px; width:820px; height:520px; border-radius:14px; overflow:hidden;
                box-shadow:0 30px 80px rgba(0,0,0,.5); background:#fff url(${dataUrl(raw('steps'))}) top left / 1066px auto no-repeat; }
      </style></head><body><div class="text"><div class="row"><img class="icon" src="${icon}"><h1>TestSnapper</h1></div>
      <p>Record a UI test once. Get a Word or PDF document with every step and screenshot — offline, no account.</p></div>
      <div class="shot"></div></body></html>`,
      path.join(OUT, 'promo-marquee-1400x560.png'), 1400, 560);

    for (const name of ['recording', 'popup', 'review', 'steps', 'audit', 'dark']) fs.rmSync(raw(name), { force: true });
    console.log(`Store assets written to ${path.relative(ROOT, OUT)}`);
  } finally {
    await context.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
