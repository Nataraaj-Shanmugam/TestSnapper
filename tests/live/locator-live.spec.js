/**
 * Locator capture (1.1.11) against live, complex pages, in a real Chromium
 * with the built extension loaded. Not part of `npm run test:e2e`: it opens
 * public websites, so it runs on its own (`npm run test:live`, and the
 * "Locator live check" workflow).
 *
 * For every page it records real clicks and typing with Capture locators on,
 * then checks each locator TestSnapper saved:
 *   - Playwright: the saved `playwright` snippet, evaluated as written, must
 *     match exactly one element, the one acted on.
 *   - Selenium: the saved type and value, looked up with By.<type> semantics
 *     (inside the saved frame and shadow hosts), must do the same.
 *   - Reload: after the page is loaded again, does the locator still find one
 *     element that looks like the original? Verified locators should hold far
 *     better than Weak ones, or the confidence score is wrong.
 * It also records the same clicks on the fixture with the setting off, to
 * check that recording is unchanged, and times the capture-phase work.
 *
 * Only public pages, no sign-in, no cart or checkout. In the per-page runs,
 * navigations caused by clicks are aborted so the page stays put. The
 * "navigation" journeys at the end let every click really leave the page
 * (full loads, redirects, in-app route changes, a link the page sends on at
 * once) and check that the step and its locators were saved first. A page that shows a bot or human
 * check is recorded as blocked and skipped: nothing is done to get past it.
 *
 * The last test fails the run when the own pages show a wrong locator, a lost
 * step or a difference between setting on and off. Public sites change by the
 * day, so they are only reported. LOCATOR_LIVE_SITES=0 leaves them out (in the
 * workflow: put "[own pages only]" in the last commit message of a push).
 *
 * Results: live-results/results.json and live-results/summary.md, and the
 * summary is printed to the log.
 */

const { test, expect, chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { browserMode } = require('../e2e/launch-options');

const EXTENSION_PATH = path.join(__dirname, '../../dist');
const OUT_DIR = path.join(__dirname, '../../live-results');
const FIXTURE_ORIGIN = 'http://testsnapper-live.test';
const PAY_ORIGIN = 'http://testsnapper-pay.test';
const TARGETS_PER_SITE = 14;
const CANDIDATES_PER_SITE = 80;
const LIVE_SITES_ON = process.env.LOCATOR_LIVE_SITES !== '0';
// Stands for a secret in the own page's addresses; no locator may hold it.
const SECRET = 'dummyS3cretValue';

const LIVE_SITES = [
  { name: 'Amazon search results', url: 'https://www.amazon.com/s?k=usb+c+cable' },
  { name: 'Amazon home', url: 'https://www.amazon.com/' },
  { name: 'eBay search results', url: 'https://www.ebay.com/sch/i.html?_nkw=usb+c+cable' },
  { name: 'Wikipedia article', url: 'https://en.wikipedia.org/wiki/Software_testing' },
  { name: 'GitHub trending', url: 'https://github.com/trending' },
  { name: 'BBC News', url: 'https://www.bbc.com/news' },
  { name: 'MDN reference', url: 'https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input' },
  { name: 'Polymer shop (shadow DOM)', url: 'https://shop.polymer-project.org/list/mens_outerwear' },
  { name: 'W3Schools (iframes)', url: 'https://www.w3schools.com/html/html_iframe.asp' },
  { name: 'npm search (React)', url: 'https://www.npmjs.com/search?q=playwright' },
  { name: 'Angular Material components', url: 'https://material.angular.dev/components/categories' },
  { name: 'Apple store page', url: 'https://www.apple.com/shop/buy-mac/macbook-air' },
  { name: 'IKEA search results', url: 'https://www.ikea.com/us/en/search/?q=desk%20lamp' },
];

const BOT_WALL = /\berror page\b|captcha|are you a robot|not a robot|verify you are human|unusual traffic|access denied|request blocked|pardon our interruption|checking your browser|attention required|sorry! something went wrong|continue shopping|just a moment\.\.\./i;

// Targets on our own fixture, chosen to hit every awkward case.
const FIXTURE_TARGETS = [
  { label: 'nav link with test id', sel: '[data-testid="nav-home"]' },
  { label: 'link with tracking query', sel: '#deals-link' },
  { label: 'CSS-uppercased link text', sel: 'a.upper' },
  { label: 'link with a number in its text', sel: '#cart-count' },
  { label: 'search box with React useId id', sel: 'input[name="q"]', type: 'usb' },
  { label: 'SVG-only icon button', sel: 'button[aria-label="Search"]' },
  // Chrome fires no click when the page replaces the button on mousedown, so
  // no step is recorded, with the setting on or off. Kept to show it.
  { label: 'button replaced on mousedown (expect no step)', sel: '#account-menu', noStep: true },
  { label: 'tab with a state class', sel: '[role=tab]:nth-of-type(2)' },
  { label: 'checkbox in a label', sel: '#in-stock' },
  { label: 'button enabled by the checkbox', sel: '#apply-filters' },
  { label: 'select', sel: '#sort', select: 1 },
  { label: 'radio', sel: 'input[value="fast"]' },
  { label: 'button with a changing number', sel: '#stock-btn' },
  { label: 'button whose id changes on load', sel: 'aside button:last-of-type' },
  { label: 'repeated "Add to cart" (card 6)', sel: '.ProductCard_card__x9a2b:nth-of-type(6) .btn-primary' },
  { label: 'repeated "Add to cart" (card 300)', sel: '.ProductCard_card__x9a2b:nth-of-type(300) .btn-primary' },
  { label: 'product link', sel: '.ProductCard_card__x9a2b:nth-of-type(42) a' },
  { label: 'wishlist icon button', sel: '.ProductCard_card__x9a2b:nth-of-type(7) .icon-btn' },
  { label: 'repeated "View" link in a table', sel: '#orders tbody tr:nth-of-type(4) a' },
  { label: 'button in an open shadow root', sel: 'promo-banner >> [data-testid="promo-dismiss"]' },
  { label: 'input two shadow roots deep', sel: 'promo-banner >> newsletter-form >> input', type: 'a@b' },
  { label: 'button two shadow roots deep', sel: 'promo-banner >> newsletter-form >> button.subscribe' },
  { label: 'button in a closed shadow root', sel: 'chat-widget', closedShadow: true },
  { label: 'input in a same-origin iframe', frame: 'iframe[title="Shipping calculator"]', sel: '#postcode', type: '560076' },
  { label: 'button in a same-origin iframe', frame: 'iframe[title="Shipping calculator"]', sel: 'button' },
  { label: 'button in a cross-origin iframe', frame: 'iframe[title="Payment"]', sel: '#pay-btn' },
  { label: 'card field in a cross-origin iframe (sensitive)', frame: 'iframe[title="Payment"]', sel: '#card', type: '4242' },
  // The cases of the PR #8 review.
  { label: 'link with a reset token in its address', sel: '#review-cases a.reset-link' },
  { label: 'icon link with a token in its path', sel: '#review-cases a.invite-link' },
  { label: 'control named "children"', sel: '#booking input[name="children"]', type: '2' },
  { label: 'nameless control beside one named "children"', sel: '#booking input:nth-of-type(2)', type: 'sea' },
  { label: 'button with a React 19 useId id', sel: '[id="_R_2em6_"]', notBest: '_R_2em6_' },
  { label: 'button under a React 19 useId ancestor', sel: '[id="«r1a»"] button', notBest: 'r1a' },
  { label: 'field the page replaces while typing', sel: '#swap-q', type: 'usb', replaced: true, best: 'swap-q' },
  { label: 'sortable item dragged to another list', sel: '#board-todo li:nth-of-type(2)', dropOn: '#board-done', moved: true, drop: 'board-done' },
  { label: 'button in a frame with a secret in its address', frame: 'iframe[src*="client_secret"]', sel: 'button' },
  { label: 'input in a nested frame (weak: no frame path)', frame: 'iframe[title="Outer"]', nested: 'iframe[title="Inner"]', sel: '#postcode', type: '560076', noFramePath: true },
];

const FRAME_HTML = '<html><body><h4>Shipping calculator</h4>' +
  '<label for="postcode">Postcode</label><input id="postcode" name="postcode">' +
  '<button type="button">Estimate</button></body></html>';
const OUTER_HTML = '<html><body><p>Outer</p><iframe title="Inner" src="/frame"></iframe></body></html>';
const PAY_HTML = '<html><body><h4>Payment</h4>' +
  '<label for="card">Card number</label><input id="card" name="cardnumber" autocomplete="cc-number">' +
  '<button type="button" id="pay-btn">Pay now</button></body></html>';

let context;
let extensionId;
const results = { startedAt: new Date().toISOString(), sites: [], offMode: null, timing: null, nav: [] };

// ───────────────────────────── browser and extension ─────────────────────────────

async function launchWithExtension() {
  const ctx = await chromium.launchPersistentContext('', {
    ...browserMode,
    viewport: { width: 1366, height: 900 },
    locale: 'en-US',
    // The checks below run page-side lookups; a strict page CSP must not block them.
    bypassCSP: true,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  });
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15_000 });
  return { ctx, id: new URL(sw.url()).hostname };
}

async function extensionPage() {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/ui/popup/popup.html`);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(500);
  return page;
}

function send(page, message) {
  return page.evaluate((m) => new Promise((resolve) => chrome.runtime.sendMessage(m, resolve)), message);
}

async function startRecording(target, url, captureLocators) {
  const ctl = await extensionPage();
  const tabId = await ctl.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    return (tabs.find((t) => t.url === u) || tabs.find((t) => t.url && t.url.startsWith(u.split('?')[0])))?.id ?? null;
  }, target.url());
  if (tabId == null) throw new Error(`no tab for ${target.url()} (wanted ${url})`);
  const { settings } = await send(ctl, { action: 'getSettings' });
  await send(ctl, { action: 'saveSettings', settings: { ...settings, captureLocators, askFieldNames: false, autoScreenshot: false, captureOnNavigation: false } });
  const started = await send(ctl, {
    action: 'startRecording', tabId,
    tabInfo: { url: target.url(), title: 'live', width: 1366, height: 900, tabId },
  });
  if (!started?.success) throw new Error(`startRecording failed: ${started?.error}`);
  await target.bringToFront();
  await target.waitForTimeout(600);
  return { ctl, tabId, sessionId: started.sessionId };
}

async function stopRecording(rec) {
  const reviewOpened = context.waitForEvent('page', { timeout: 8_000 }).catch(() => null);
  await send(rec.ctl, { action: 'stopRecording', tabId: rec.tabId }).catch(() => null);
  const review = await reviewOpened;
  await review?.close().catch(() => {});
}

async function steps(rec) {
  const res = await send(rec.ctl, { action: 'getSessionSteps', sessionId: rec.sessionId });
  return res?.steps || [];
}

/**
 * Keep the page in place while recording. A link's or form's default action
 * is cancelled in the page after every listener has run (so the recorder and
 * the page's own handlers see the click as usual), and any navigation that
 * still starts is cancelled ('aborted', which leaves the page as it was; a
 * failed navigation would replace it with an error page).
 */
async function holdNavigation(page) {
  const state = { on: true };
  await page.evaluate(() => {
    if (window.__tsHold) return;
    window.__tsHold = true;
    window.addEventListener('click', (e) => {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
      if (path.some((n) => n && n.localName === 'a' && n.hasAttribute && n.hasAttribute('href'))) e.preventDefault();
    }, false);
    window.addEventListener('submit', (e) => e.preventDefault(), false);
  }).catch(() => {});
  await page.route('**/*', (route) => {
    const req = route.request();
    if (state.on && req.isNavigationRequest() && req.frame() === page.mainFrame()) return route.abort('aborted');
    return route.fallback();
  });
  return state;
}

/** Choose the most private option on a cookie or consent banner, if one is in the way. */
async function dismissConsent(page) {
  const RE = /^\s*(reject all|reject|reject additional cookies|necessary only|only necessary|use necessary cookies only|decline|decline all|deny|refuse|continue without accepting|i do not agree|do not consent|disagree|no,? thanks|ok(ay)?,? got it|got it)\s*$/i;
  for (const frame of page.frames()) {
    try {
      const buttons = frame.locator('button, [role=button], a[role=button], input[type=button]');
      const n = Math.min(await buttons.count(), 200);
      for (let i = 0; i < n; i++) {
        const b = buttons.nth(i);
        const text = ((await b.innerText({ timeout: 500 }).catch(() => '')) || (await b.getAttribute('value').catch(() => '')) || '').trim();
        if (RE.test(text) && await b.isVisible().catch(() => false)) {
          await b.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(800);
          return text;
        }
      }
    } catch { /* next frame */ }
  }
  return null;
}

// ───────────────────────────── page helpers ─────────────────────────────

/** In-page fingerprint, used to recognise an element after a re-render or reload. */
const FP_FN = `(el) => el ? ({
  tag: el.localName,
  id: el.id || '',
  name: el.getAttribute('name') || '',
  href: el.getAttribute('href') || '',
  label: el.getAttribute('aria-label') || '',
  text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60)
}) : null`;

function sameFingerprint(a, b) {
  if (!a || !b || a.tag !== b.tag) return false;
  // Nothing to tell them apart by (a closed shadow host): the tag is all there is.
  const empty = (f) => !f.text && !f.label && !f.href && !f.name && !f.id;
  if (empty(a) && empty(b)) return true;
  if (a.text && a.text === b.text) return true;
  if (a.label && a.label === b.label) return true;
  if (a.href && a.href === b.href) return true;
  if (a.name && a.name === b.name) return true;
  return !!(a.id && a.id === b.id);
}

async function fingerprint(handle) {
  return handle.evaluate(new Function(`return (${FP_FN})`)()).catch(() => null);
}

async function detectBotWall(page) {
  const text = await page.evaluate(() => `${document.title}\n${(document.body && document.body.innerText || '').slice(0, 3000)}`).catch(() => '');
  const m = text.match(BOT_WALL);
  return m ? m[0] : null;
}

/**
 * Interactive elements a user could really click, spread over the first
 * screens of the page, open shadow roots included. Each is taken only while
 * it is in the viewport and is the element at its own centre point, so
 * clipped menus, hidden drawers and covered elements are left out (round 3
 * picked mostly those, and almost every pick was skipped).
 */
async function pickTargets(page, max) {
  const arr = await page.evaluateHandle(async (maxCount) => {
    const SEL = 'a[href], button, input:not([type=hidden]):not([type=password]):not([type=file]), select, textarea, ' +
      '[role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], summary';
    const AVOID = /sign ?in|log ?in|sign ?up|register|cart|basket|buy|checkout|order|account|subscribe|delete|remove|log ?out|sign ?out|donate|\bpay\b|cookie|consent|accept|reject/i;
    const all = [];
    // TestSnapper's own floating panel lives in a shadow root too: round 6
    // clicked its Pause, Stop and Screenshot buttons. Never pick inside it.
    const ownUi = (el) => !!(el.id && el.id.indexOf('testsnapper-') === 0);
    const visit = (root) => {
      root.querySelectorAll(SEL).forEach((el) => all.push(el));
      root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot && !ownUi(el)) visit(el.shadowRoot); });
    };
    visit(document);
    const topAt = (x, y) => {
      let hit = document.elementFromPoint(x, y);
      while (hit && hit.shadowRoot) {
        const inner = hit.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === hit) break;
        hit = inner;
      }
      return hit;
    };
    const within = (hit, el) => {
      let n = hit;
      while (n) { if (n === el) return true; const rt = n.getRootNode(); n = n.parentNode || (rt && rt.host) || null; }
      return false;
    };
    const picked = new Set();
    const good = [];
    const screens = 4;
    for (let k = 0; k < screens; k++) {
      window.scrollTo({ top: k * window.innerHeight * 0.85, behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 250));
      for (const el of all) {
        if (picked.has(el) || !el.isConnected) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 6 || r.height < 6 || r.top < 0 || r.bottom > window.innerHeight || r.left < 0 || r.right > window.innerWidth) continue;
        if (el.disabled) continue;
        const label = `${el.innerText || ''} ${el.value || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('href') || ''}`;
        if (AVOID.test(label) || /^skip to|^jump to/i.test((el.innerText || '').trim())) continue;
        if (!within(topAt(r.left + r.width / 2, r.top + r.height / 2), el)) continue;
        picked.add(el);
        good.push(el);
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    const step = Math.max(1, Math.floor(good.length / maxCount));
    const out = [];
    for (let i = 0; i < good.length && out.length < maxCount; i += step) out.push(good[i]);
    return out;
  }, max);
  const props = await arr.getProperties();
  return [...props.values()].map((h) => h.asElement()).filter(Boolean);
}

/** Time spent between window-capture and the target for one click (capture listeners, ours included). */
async function armTiming(handle) {
  await handle.evaluate((el) => {
    window.__tsT0 = null; window.__tsT1 = null;
    if (!window.__tsArmed) {
      window.addEventListener('click', () => { window.__tsT0 = performance.now(); }, true);
      window.__tsArmed = true;
    }
    el.addEventListener('click', () => { window.__tsT1 = performance.now(); }, { once: true, capture: true });
  }).catch(() => {});
}

async function readTiming(page) {
  return page.evaluate(() => (window.__tsT0 != null && window.__tsT1 != null ? window.__tsT1 - window.__tsT0 : null)).catch(() => null);
}

async function act(page, handle, spec) {
  if (spec && spec.dropOn) {
    await page.locator(spec.sel).first().dragTo(page.locator(spec.dropOn), { timeout: 5000 });
    return { action: 'drag', wait: 800 };
  }
  const tag = await handle.evaluate((el) => el.localName).catch(() => '');
  const type = await handle.evaluate((el) => (el.getAttribute('type') || '').toLowerCase()).catch(() => '');
  await handle.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
  if ((spec && spec.select != null) || tag === 'select') {
    // selectOption() fires script events, which the recorder ignores as
    // untrusted; a key press changes the choice the way a user does.
    const n = await handle.evaluate((el) => el.options.length).catch(() => 0);
    if (n > 1) {
      await handle.focus();
      await page.keyboard.press('ArrowDown');
    }
    return { action: 'select', wait: 900 };
  }
  const textual = (tag === 'input' && !['checkbox', 'radio', 'submit', 'button', 'image', 'reset', 'range', 'color'].includes(type)) || tag === 'textarea';
  if (textual) {
    await handle.click({ timeout: 3000 });
    await handle.type(spec && spec.type ? spec.type : 'usb', { delay: 30 });
    return { action: 'type', wait: 1500 };
  }
  await armTiming(handle);
  await handle.click({ timeout: 3000 });
  return { action: 'click', wait: 800, timed: true };
}

// ───────────────────────────── locator checks ─────────────────────────────

/** Selenium By.<type> semantics, run inside the frame the step was in. */
const SELENIUM_FN = `([type, value, hosts, target]) => {
  const fp = ${FP_FN};
  let root = document;
  for (const h of hosts) {
    const hs = root.querySelectorAll(h);
    if (hs.length !== 1 || !hs[0].shadowRoot) return { count: 0, error: 'shadow host not found: ' + h };
    root = hs[0].shadowRoot;
  }
  const inShadow = hosts.length > 0;
  let list = [];
  try {
    if (type === 'ID') list = [...root.querySelectorAll('#' + CSS.escape(value))];
    else if (type === 'Name') list = [...root.querySelectorAll('*[name="' + value.replace(/(["\\\\])/g, '\\\\$1') + '"]')];
    else if (type === 'CSS') list = [...root.querySelectorAll(value)];
    else if (type === 'XPath') {
      if (inShadow) return { count: 0, error: 'XPath inside a shadow root' };
      const r = document.evaluate(value, document, null, 7, null);
      for (let i = 0; i < r.snapshotLength; i++) list.push(r.snapshotItem(i));
    } else if (type === 'Link text') {
      if (inShadow) return { count: 0, error: 'link text inside a shadow root' };
      // WebDriver link text: an <a> whose rendered text, trimmed, equals the value.
      list = [...document.querySelectorAll('a')].filter((a) => (a.innerText || '').trim() === value);
    }
  } catch (e) { return { count: 0, error: String(e && e.message || e) }; }
  const first = list[0] || null;
  return {
    count: list.length,
    same: !!target && list.length === 1 && first === target,
    related: !!target && list.length === 1 && first !== target && (first.contains(target) || target.contains(first) ||
      target.control === first || (first.labels && [...first.labels].includes(target)) ||
      (target.closest && target.closest('label') && target.closest('label').control === first)),
    fp: fp(first)
  };
}`;

async function seleniumCheck(page, loc, item, target) {
  let frame = page.mainFrame();
  if (loc.frame) {
    const fe = await page.$(loc.frame);
    const cf = fe && await fe.contentFrame();
    if (!cf) return { count: 0, error: 'frame not found: ' + loc.frame };
    frame = cf;
  }
  const tgt = target && (await target.ownerFrame()) === frame ? target : null;
  return frame.evaluate(new Function(`return (${SELENIUM_FN})`)(), [item.type, item.value, loc.shadow || [], tgt])
    .catch((e) => ({ count: 0, error: String(e.message || e).slice(0, 200) }));
}

async function playwrightCheck(page, item, target) {
  let locator;
  try {
    // The snippet exactly as TestSnapper saved it.
    locator = new Function('page', `return ${item.playwright};`)(page);
  } catch (e) {
    return { count: 0, error: 'snippet does not parse: ' + String(e.message || e).slice(0, 120) };
  }
  try {
    const count = await locator.count();
    if (count !== 1) return { count };
    const fp = await locator.first().evaluate(new Function(`return (${FP_FN})`)(), null, { timeout: 3000 });
    let same = false;
    let related = false;
    if (target) {
      const rel = await locator.first().evaluate((el, t) => ({
        same: el === t,
        // A click on a label (or a label styled as a button) records its control.
        related: el !== t && !!t && (el.contains(t) || t.contains(el) || t.control === el ||
          (el.labels && [...el.labels].includes(t)) || (t.closest && t.closest('label') && t.closest('label').control === el))
      }), target, { timeout: 3000 }).catch(() => null);
      same = !!(rel && rel.same);
      related = !!(rel && rel.related);
    }
    return { count, same, related, fp };
  } catch (e) {
    return { count: 0, error: String(e.message || e).slice(0, 200) };
  }
}

/** Grade one result: exact element, related element, re-rendered lookalike, or wrong. */
function grade(r, targetConnected, fp0) {
  if (!r || r.count !== 1) return r && r.count > 1 ? 'not-unique' : 'no-match';
  if (r.same) return 'exact';
  if (r.related) return 'related';
  if (!targetConnected && sameFingerprint(fp0, r.fp)) return 'rerendered';
  return 'wrong';
}

async function checkStep(page, step, target, fp0) {
  const loc = step.locators;
  const connected = target ? await target.evaluate((el) => el.isConnected).catch(() => false) : false;
  const items = [];
  for (const item of loc.items) {
    const pw = await playwrightCheck(page, item, connected ? target : null);
    const se = await seleniumCheck(page, loc, item, connected ? target : null);
    items.push({
      type: item.type, value: item.value.slice(0, 160), confidence: item.confidence, status: item.status,
      flags: item.flags, playwright: grade(pw, connected, fp0), selenium: grade(se, connected, fp0),
      pwCount: pw.count, seCount: se.count, error: pw.error || se.error || undefined
    });
  }
  return { connected, items };
}

async function reloadCheck(page, url, recorded) {
  // Each element is checked on a fresh load of the URL it was on (an SPA
  // may have changed the URL without a page load).
  const byUrl = new Map();
  for (const rec of recorded) {
    const u = rec.urlAtAction || url;
    if (!byUrl.has(u)) byUrl.set(u, []);
    byUrl.get(u).push(rec);
  }
  for (const [u, group] of byUrl) {
    await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForTimeout(3000);
    await reloadGroup(page, group);
  }
}

async function reloadGroup(page, recorded) {
  for (const rec of recorded) {
    for (let i = 0; i < rec.items.length; i++) {
      const item = rec.locators.items[i];
      const pw = await playwrightCheck(page, item, null);
      const se = await seleniumCheck(page, rec.locators, item, null);
      rec.items[i].afterReload = pw.count === 1 && se.count === 1 && sameFingerprint(rec.fp, pw.fp) && sameFingerprint(rec.fp, se.fp)
        ? 'holds' : (pw.count > 1 || se.count > 1 ? 'not-unique' : (pw.count === 1 ? 'different-element' : 'no-match'));
    }
  }
}

// ───────────────────────────── one page ─────────────────────────────

async function runPage({ name, url, fixture = false, targets = null, captureLocators = true, reload = true }) {
  const site = { name, url, run: captureLocators ? 'capture on' : 'capture off', blocked: null, error: null, steps: [], timings: [] };
  const page = await context.newPage();
  const extraPages = [];
  let rec = null;
  // Popups a click opens (target=_blank) are closed; the control page is kept.
  const onPage = (p) => { if (p !== page && (!rec || p !== rec.ctl)) extraPages.push(p); };
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForTimeout(fixture ? 800 : 3500);
    site.title = (await page.title().catch(() => '')).slice(0, 120);
    const wall = await detectBotWall(page);
    if (wall) { site.blocked = `bot or access check ("${wall}")`; return site; }
    if (!fixture) site.consent = await dismissConsent(page);

    const nav = await holdNavigation(page);
    rec = await startRecording(page, url, captureLocators);
    context.on('page', onPage);

    const plan = [];
    if (targets) {
      for (const t of targets) {
        let handle = null;
        try {
          let scope = t.frame ? page.frameLocator(t.frame) : page;
          if (t.nested) scope = scope.frameLocator(t.nested);
          handle = await scope.locator(t.sel).first().elementHandle({ timeout: 4000 });
        } catch { handle = null; }
        plan.push({ spec: t, handle, label: t.label });
      }
    } else {
      for (const h of await pickTargets(page, CANDIDATES_PER_SITE)) plan.push({ spec: null, handle: h, label: null });
    }
    site.targetsFound = plan.filter((p) => p.handle).length;

    let seen = (await steps(rec)).length;
    let acted = 0;
    site.covered = 0;
    for (const p of plan) {
      if (!targets && acted >= TARGETS_PER_SITE) break;
      const entry = { label: p.label, target: null, action: null, result: null };
      if (!p.handle) { entry.result = 'target not found on the page'; site.steps.push(entry); continue; }
      entry.target = await fingerprint(p.handle);
      if (!entry.label) entry.label = `${entry.target?.tag || '?'} "${(entry.target?.text || entry.target?.label || entry.target?.name || '').slice(0, 40)}"`;
      // A picked element that another element covers (sticky header, banner)
      // would hand the click to that element: skip it rather than mislabel.
      if (!targets) {
        await p.handle.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
        let onTop = await p.handle.evaluate((el) => {
          // Instant scroll: pages with smooth scrolling were still moving
          // when the point was tested, so almost everything read as covered.
          el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2; const y = r.top + r.height / 2;
          let hit = document.elementFromPoint(x, y);
          while (hit && hit.shadowRoot) {
            const inner = hit.shadowRoot.elementFromPoint(x, y);
            if (!inner || inner === hit) break;
            hit = inner;
          }
          if (!hit) return 'nothing at its centre';
          if (hit === el || el.contains(hit)) return true;
          let n = hit;
          while (n) { if (n === el) return true; const rt = n.getRootNode(); n = n.parentNode || (rt && rt.host) || null; }
          const cls = typeof hit.className === 'string' ? hit.className.split(/\s+/).slice(0, 2).join('.') : '';
          return `${hit.localName}${hit.id ? '#' + hit.id : ''}${cls ? '.' + cls : ''}`.slice(0, 60);
        }).catch(() => 'check failed');
        if (onTop !== true && /backdrop|overlay|modal|dialog|curtain|flyout|dropdown|allnav|drawer/i.test(String(onTop))) {
          // An earlier click opened a menu or dialog: close it the way a user would.
          await page.keyboard.press('Escape').catch(() => {});
          await page.waitForTimeout(500);
          onTop = await p.handle.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const x = r.left + r.width / 2; const y = r.top + r.height / 2;
            let hit = document.elementFromPoint(x, y);
            while (hit && hit.shadowRoot) { const inner = hit.shadowRoot.elementFromPoint(x, y); if (!inner || inner === hit) break; hit = inner; }
            let n = hit;
            while (n) { if (n === el) return true; const rt = n.getRootNode(); n = n.parentNode || (rt && rt.host) || null; }
            if (!hit) return 'nothing at its centre';
            const cls = typeof hit.className === 'string' ? hit.className.split(/\s+/).slice(0, 2).join('.') : '';
            return `${hit.localName}${hit.id ? '#' + hit.id : ''}${cls ? '.' + cls : ''}`.slice(0, 60);
          }).catch(() => 'check failed');
          if (onTop === true) site.escapes = (site.escapes || 0) + 1;
        }
        if (onTop !== true) {
          site.covered++;
          site.coveredBy = site.coveredBy || {};
          site.coveredBy[onTop] = (site.coveredBy[onTop] || 0) + 1;
          continue;
        }
      }
      acted++;
      entry.urlAtAction = page.url();
      try {
        const a = await act(page, p.handle, p.spec);
        entry.action = a.action;
        await page.waitForTimeout(a.wait);
        if (a.timed) {
          const ms = await readTiming(page);
          if (ms != null) site.timings.push(ms);
        }
        // The page may have been replaced; close any popup windows it opened.
        for (const xp of extraPages.splice(0)) await xp.close().catch(() => {});
        if (page.isClosed()) throw new Error('page closed');
      } catch (e) {
        entry.result = 'could not act: ' + String(e.message || e).split('\n')[0].slice(0, 120);
        site.steps.push(entry);
        continue;
      }
      // Blur typing so its step is committed.
      if (entry.action === 'type') { await page.keyboard.press('Tab').catch(() => {}); await page.waitForTimeout(500); }
      // The worker stores steps one at a time; give a slow page a moment.
      const RELEVANT = ['click', 'type', 'select', 'check', 'select_radio', 'keypress', 'submit', 'rightclick', 'drag'];
      let fresh = [];
      for (let tries = 0; tries < 6; tries++) {
        const all = await steps(rec);
        fresh = all.slice(seen);
        if (fresh.some((x) => RELEVANT.includes(x.action))) { seen = all.length; break; }
        if (tries === 5) seen = all.length;
        await page.waitForTimeout(400);
      }
      entry.freshActions = fresh.map((x) => x.action);
      // One action can record two steps (a click on a radio's label: click,
      // then select_radio). Prefer the step of the kind just performed.
      const KIND = { click: ['click', 'check', 'select_radio', 'rightclick'], type: ['type', 'keypress'], select: ['select'], drag: ['drag'] };
      const step = [...fresh].reverse().find((x) => (KIND[entry.action] || []).includes(x.action) && x.action === (entry.action === 'click' ? 'click' : x.action)) ||
        [...fresh].reverse().find((x) => RELEVANT.includes(x.action));
      if (!step) {
        const st = await send(rec.ctl, { action: 'getState' }).catch(() => null);
        entry.result = `no step recorded (recorder state: ${st && st.state}; other steps: ${entry.freshActions.join(',') || 'none'})`;
        site.steps.push(entry);
        continue;
      }
      entry.stepAction = step.action;
      if (!captureLocators) {
        entry.result = 'locators' in step ? 'LOCATORS PRESENT WITH CAPTURE OFF' : 'ok (no locators)';
        site.steps.push(entry);
        continue;
      }
      if (!step.locators) { entry.result = 'step has no locators'; site.steps.push(entry); continue; }
      entry.status = step.locators.status;
      entry.checkMs = step.locators.ms;
      entry.confidence = step.locators.confidence;
      entry.checkedAt = step.locators.checkedAt;
      entry.frame = step.locators.frame || step.locators.frameNote || null;
      entry.shadow = step.locators.shadow || [];
      entry.locators = step.locators;
      entry.fp = entry.target;
      entry.leak = JSON.stringify(step.locators).includes(SECRET);
      entry.drop = step.locators.drop && step.locators.drop.items[0] ? step.locators.drop.items[0].value : null;
      const check = await checkStep(page, step, p.handle, entry.target);
      entry.connected = check.connected;
      entry.items = check.items;
      // The drag itself moved the item: its position is checked on a fresh load.
      if (p.spec && p.spec.moved) {
        for (const it of entry.items) if (it.playwright !== 'exact' || it.selenium !== 'exact') it.playwright = it.selenium = 'moved';
      }
      entry.result = 'checked';
      site.steps.push(entry);
    }
    context.off('page', onPage);
    await stopRecording(rec);
    await rec.ctl.close().catch(() => {});
    rec = null;
    nav.on = false;
    await page.unroute('**/*').catch(() => {});

    if (captureLocators && reload) {
      const checked = site.steps.filter((s) => s.result === 'checked');
      try { await reloadCheck(page, url, checked); } catch (e) { site.reloadError = String(e.message || e).slice(0, 200); }
    }
  } catch (e) {
    site.error = String(e.message || e).split('\n')[0].slice(0, 300);
  } finally {
    context.off('page', onPage);
    if (rec) await stopRecording(rec).catch(() => {});
    if (rec?.ctl) await rec.ctl.close().catch(() => {});
    for (const xp of extraPages) await xp.close().catch(() => {});
    await page.close().catch(() => {});
    for (const s of site.steps) { delete s.locators; delete s.fp; }
  }
  return site;
}

// ───────────────────────────── summary ─────────────────────────────

function pct(n, d) { return d ? `${Math.round((100 * n) / d)}%` : 'n/a'; }

const OK_GRADES = ['exact', 'related', 'rerendered'];
const foundNow = (it) => OK_GRADES.includes(it.playwright) && OK_GRADES.includes(it.selenium);
/** The action changed or moved the element, and a fresh load finds it. */
const foundOnFreshLoad = (it) => it.playwright === it.selenium && ['no-match', 'moved'].includes(it.playwright) && it.afterReload === 'holds';

function summarize() {
  const lines = ['# Locator capture: live check', '', `Run ${results.startedAt}`, ''];
  const totals = { steps: 0, items: 0, exactBoth: 0, wrong: 0, verified: 0, verifiedHolds: 0, weak: 0, weakHolds: 0, bestOk: 0 };
  lines.push('| Page | Run | Steps checked | Locators | Resolve to the element (both forms) | Wrong element | Best locator OK | Verified hold after reload | Weak hold after reload | Median capture-phase ms | Locator check ms (median / max) |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const s of results.sites) {
    if (s.blocked || s.error) {
      lines.push(`| ${s.name} | ${s.run} | ${s.blocked ? 'BLOCKED: ' + s.blocked : 'ERROR: ' + s.error} | | | | | | | | |`);
      continue;
    }
    const checked = s.steps.filter((x) => x.result === 'checked');
    let items = 0; let exactBoth = 0; let wrong = 0; let bestOk = 0; let changed = 0;
    let ver = 0; let verHold = 0; let weak = 0; let weakHold = 0;
    for (const st of checked) {
      // The click itself can change what it clicked (an "Open menu" button
      // becomes "Close menu"). A locator that found nothing right after the
      // click but finds the element on a fresh load counts as working.
      const works = (it) => foundNow(it) || foundOnFreshLoad(it);
      if (st.items[0] && works(st.items[0])) bestOk++;
      for (const it of st.items) {
        items++;
        if (works(it)) exactBoth++;
        if (works(it) && !foundNow(it)) changed++;
        if (it.playwright === 'wrong' || it.selenium === 'wrong') wrong++;
        if (it.afterReload) {
          if (it.status === 'verified') { ver++; if (it.afterReload === 'holds') verHold++; }
          else { weak++; if (it.afterReload === 'holds') weakHold++; }
        }
      }
    }
    const t = [...s.timings].sort((a, b) => a - b);
    const med = t.length ? t[Math.floor(t.length / 2)].toFixed(1) : 'n/a';
    const cm = checked.map((x) => x.checkMs).filter((x) => typeof x === 'number').sort((a, b) => a - b);
    const cmMed = cm.length ? cm[Math.floor(cm.length / 2)].toFixed(1) : 'n/a';
    const cmMax = cm.length ? cm[cm.length - 1].toFixed(1) : 'n/a';
    totals.changed = (totals.changed || 0) + changed;
    totals.steps += checked.length; totals.items += items; totals.exactBoth += exactBoth; totals.wrong += wrong;
    totals.verified += ver; totals.verifiedHolds += verHold; totals.weak += weak; totals.weakHolds += weakHold; totals.bestOk += bestOk;
    lines.push(`| ${s.name} | ${s.run} | ${checked.length}/${s.steps.length} | ${items} | ${exactBoth} (${pct(exactBoth, items)})${changed ? `, ${changed} changed by the click` : ''} | ${wrong} | ${bestOk}/${checked.length} | ${verHold}/${ver} (${pct(verHold, ver)}) | ${weakHold}/${weak} (${pct(weakHold, weak)}) | ${med} | ${cmMed} / ${cmMax} |`);
  }
  lines.push('');
  lines.push(`**Totals (capture on):** ${totals.steps} steps, ${totals.items} locators; ${totals.exactBoth} (${pct(totals.exactBoth, totals.items)}) resolve to the acted-on element in both Playwright and Selenium form (${totals.changed || 0} of them only on a fresh load, because the click changed the element); ${totals.wrong} point at a different element; best locator OK on ${totals.bestOk}/${totals.steps} steps. After reload: Verified hold ${pct(totals.verifiedHolds, totals.verified)} (${totals.verifiedHolds}/${totals.verified}), Weak hold ${pct(totals.weakHolds, totals.weak)} (${totals.weakHolds}/${totals.weak}).`);
  if (results.offMode) lines.push('', `**Capture off:** ${results.offMode}`);
  if (results.timing) lines.push('', `**Timing on the fixture (median click, window capture to target):** ${results.timing}`);
  lines.push('', '## Pages', '');
  for (const s of results.sites) {
    lines.push(`- ${s.name} (${s.run}): title "${s.title || ''}", ${s.targetsFound ?? 0} candidates, ${s.covered || 0} skipped as covered${s.consent ? `, consent banner answered "${s.consent}"` : ''}${s.reloadError ? `, reload error: ${s.reloadError}` : ''}${s.escapes ? `, ${s.escapes} menus or dialogs closed with Escape` : ''}${s.coveredBy ? `, covered by: ${Object.entries(s.coveredBy).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} x${v}`).join(', ')}` : ''}`);
  }
  lines.push('', '## Problems', '');
  let any = false;
  for (const s of results.sites) {
    for (const st of s.steps) {
      const bad = st.result !== 'checked' && !String(st.result).startsWith('ok') ? [`${st.result}`] : [];
      for (const it of st.items || []) {
        if (!foundOnFreshLoad(it) && !foundNow(it)) {
          bad.push(`${it.type} \`${it.value}\` (${it.confidence}% ${it.status}): Playwright ${it.playwright} (${it.pwCount}), Selenium ${it.selenium} (${it.seCount})${it.error ? ' — ' + it.error : ''}`);
        }
        if (it.status === 'verified' && it.afterReload && it.afterReload !== 'holds') {
          bad.push(`Verified but ${it.afterReload} after reload: ${it.type} \`${it.value}\` (${it.confidence}%)`);
        }
      }
      if (st.result === 'checked' && st.status === 'none') bad.push('no locator found (status None)');
      if (bad.length) {
        any = true;
        lines.push(`- **${s.name} — ${st.label}** [${st.stepAction || st.action || ''}${st.checkedAt ? ', ' + st.checkedAt : ''}${st.shadow && st.shadow.length ? ', shadow' : ''}${st.frame ? ', frame ' + st.frame : ''}]`);
        for (const b of bad) lines.push(`  - ${b}`);
      }
    }
  }
  if (!any) lines.push('None.');
  return lines.join('\n');
}

// ───────────────────────────── tests ─────────────────────────────

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  ({ ctx: context, id: extensionId } = await launchWithExtension());
  const shop = fs.readFileSync(path.join(__dirname, 'fixtures', 'complex-shop.html'), 'utf8');
  await context.route(`${FIXTURE_ORIGIN}/**`, (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/frame' || p === '/pay-frame') return route.fulfill({ status: 200, contentType: 'text/html', body: FRAME_HTML });
    if (p === '/outer') return route.fulfill({ status: 200, contentType: 'text/html', body: OUTER_HTML });
    if (p === '/shop') return route.fulfill({ status: 200, contentType: 'text/html', body: shop });
    if (p === '/nav/redirect') return route.fulfill({ status: 302, headers: { Location: '/nav/b?via=redirect' }, contentType: 'text/html', body: '<html><body>Moved</body></html>' });
    if (p.startsWith('/nav/')) return route.fulfill({ status: 200, contentType: 'text/html', body: NAV_HTML });
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>stub</body></html>' });
  });
  await context.route(`${PAY_ORIGIN}/**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: PAY_HTML }));
});

test.afterAll(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
  const summary = summarize() + '\n\n' + summarizeNav();
  fs.writeFileSync(path.join(OUT_DIR, 'summary.md'), summary);
  console.log('\n===== LOCATOR LIVE SUMMARY START =====\n' + summary + '\n===== LOCATOR LIVE SUMMARY END =====\n');
  const detail = [];
  for (const s of results.sites) {
    detail.push(`## ${s.name} (${s.run})`);
    s.steps.forEach((st, i) => {
      const best = st.items && st.items[0];
      detail.push(`${i + 1}. ${st.label} | ${st.action || ''} -> ${st.stepAction || ''} | ${st.result}` +
        (best ? ` | best ${best.type} ${best.value} ${best.confidence}% pw:${best.playwright} se:${best.selenium} reload:${best.afterReload || '-'} | ${st.checkMs ?? ''}ms` : '') +
        (st.freshActions ? ` | steps: ${st.freshActions.join(',')}` : ''));
    });
  }
  fs.writeFileSync(path.join(OUT_DIR, 'detail.md'), detail.join('\n'));
  console.log('\n===== LOCATOR LIVE DETAIL START =====\n' + detail.join('\n') + '\n===== LOCATOR LIVE DETAIL END =====\n');
  await context?.close();
});

test('Chromium: a control named "children" hides the form\'s own children', async () => {
  const page = await context.newPage();
  await page.goto(`${FIXTURE_ORIGIN}/shop`);
  // Why the checker reads DOM properties through the prototype getters.
  expect(await page.evaluate(() => document.getElementById('booking').children.localName)).toBe('input');
  await page.close();
});

test('complex fixture, capture on', async () => {
  test.setTimeout(240_000);
  const site = await runPage({ name: 'Own complex fixture', url: `${FIXTURE_ORIGIN}/shop`, fixture: true, targets: FIXTURE_TARGETS });
  results.sites.push(site);
  expect(site.error, site.error || '').toBeNull();
});

test('complex fixture, capture off: recording unchanged', async () => {
  test.setTimeout(240_000);
  const site = await runPage({ name: 'Own complex fixture', url: `${FIXTURE_ORIGIN}/shop`, fixture: true, targets: FIXTURE_TARGETS, captureLocators: false, reload: false });
  results.sites.push(site);
  const on = results.sites.find((s) => s.name === 'Own complex fixture' && s.run === 'capture on');
  const offActions = site.steps.map((s) => s.stepAction || '-');
  const onActions = on ? on.steps.map((s) => s.stepAction || '-') : [];
  const leaked = site.steps.filter((s) => s.result === 'LOCATORS PRESENT WITH CAPTURE OFF').length;
  const median = (arr) => { const t = [...arr].sort((a, b) => a - b); return t.length ? t[Math.floor(t.length / 2)] : null; };
  const mOn = on ? median(on.timings) : null;
  const mOff = median(site.timings);
  results.offMode = `${leaked} of ${site.steps.length} steps had locators (should be 0); step actions ${JSON.stringify(offActions) === JSON.stringify(onActions) ? 'identical to' : 'DIFFER from'} the capture-on run.` +
    (JSON.stringify(offActions) === JSON.stringify(onActions) ? '' : ` Off: ${offActions.join(',')} On: ${onActions.join(',')}`);
  results.timing = `capture off ${mOff != null ? mOff.toFixed(1) : 'n/a'} ms, capture on ${mOn != null ? mOn.toFixed(1) : 'n/a'} ms (${site.timings.length}/${on ? on.timings.length : 0} clicks timed).`;
  expect(leaked).toBe(0);
});

for (const s of LIVE_SITES) {
  test(`live: ${s.name}`, async () => {
    test.skip(!LIVE_SITES_ON, 'LOCATOR_LIVE_SITES=0');
    test.setTimeout(240_000);
    const site = await runPage({ name: s.name, url: s.url });
    results.sites.push(site);
  });
}

// ───────────────────────────── clicks that leave the page ─────────────────────────────
//
// The runs above hold navigation so each page stays put. These don't: each
// click really loads a new page (or changes the route in a single-page app),
// and the recording carries on there. For every click the check is that the
// step and its locators were saved before the page went away, and that the
// saved locators find the clicked element when the original URL is loaded
// again.

const NAV_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Nav fixture</title>
<style>body{font:15px sans-serif;margin:20px} a,button,[role=button]{display:inline-block;margin:6px;padding:6px 10px} .card{border:1px solid #ccc;margin:6px;padding:6px;display:inline-block;width:160px}</style>
</head><body>
<header><a id="home" href="/nav/a">Home</a> <a id="spa-products" href="/nav/a/products" data-spa>Products</a></header>
<main id="app"></main>
<script>
  var rnd = function () { return Math.random().toString(36).slice(2, 8); };
  function render() {
    var p = location.pathname, app = document.getElementById('app'), html = '';
    if (p === '/nav/a') {
      html = '<h1>Page A</h1>' +
        '<a id="to-b" href="/nav/b">Go to page B</a>' +
        '<a id="fast" href="/nav/b?via=fast">Fast link</a>' +
        '<a id="redirect" href="/nav/redirect">Redirected link</a>' +
        '<a class="lnk-' + rnd() + '" href="/nav/b?via=classonly"><span>Open details</span></a>' +
        '<div role="button" id="js-nav" tabindex="0">Open B with script</div>' +
        '<a id="md-nav" href="/nav/b?via=mousedown">Navigates on mousedown</a>' +
        '<form action="/nav/b" method="get"><label for="q">Search</label><input name="q" id="q"><button id="go" type="submit">Search</button></form>';
    } else if (p === '/nav/a/products') {
      html = '<h1>Products</h1>';
      for (var i = 1; i <= 12; i++) {
        html += '<div class="card" id="card-' + rnd() + '"><h3>Product ' + i + '</h3><a data-spa href="/nav/a/products/' + i + '">View product</a></div>';
      }
    } else if (p.indexOf('/nav/a/products/') === 0) {
      html = '<h1>Product ' + p.split('/').pop() + '</h1><button id="r' + rnd() + '">Add review</button>' +
        '<a data-spa href="/nav/a/products">Back to products</a>';
    } else {
      html = '<h1>Page B</h1><p>via ' + location.search + '</p><button id="b-button">Like</button><a id="back-a" href="/nav/a">Back to page A</a>';
    }
    app.innerHTML = html;
  }
  // In-app route changes, as a single-page app does them.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-spa]');
    if (a) { e.preventDefault(); history.pushState({}, '', a.getAttribute('href')); render(); }
  });
  window.addEventListener('popstate', render);
  // A window capture listener runs before TestSnapper's document listener and
  // starts the navigation straight away.
  window.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('#fast')) { e.preventDefault(); location.assign('/nav/b?via=fast'); }
  }, true);
  // Navigation started on mousedown, before any click.
  document.addEventListener('mousedown', function (e) {
    var a = e.target.closest && e.target.closest('#md-nav');
    if (a) location.href = a.href;
  });
  // A non-link element that navigates from script.
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('#js-nav')) location.href = '/nav/b?via=script';
  });
  render();
</script></body></html>`;

const NAV_JOURNEYS = [
  {
    name: 'Own navigation fixture', url: `${FIXTURE_ORIGIN}/nav/a`, fixture: true,
    steps: [
      { label: 'link to page B (full load)', sel: ['#to-b'], expect: 'full' },
      { label: 'button on the new page', sel: ['#b-button'], expect: 'none' },
      { label: 'link back to page A', sel: ['#back-a'], expect: 'full' },
      { label: 'link the page sends on at once', sel: ['#fast'], expect: 'full' },
      { label: 'link back to page A', sel: ['#back-a'], expect: 'full' },
      { label: 'link with only a generated class', sel: ['a[class^="lnk-"]'], expect: 'full' },
      { label: 'link back to page A', sel: ['#back-a'], expect: 'full' },
      { label: 'div that navigates from script', sel: ['#js-nav'], expect: 'full' },
      { label: 'link back to page A', sel: ['#back-a'], expect: 'full' },
      { label: 'search box, Enter submits', sel: ['#q'], type: 'shoes', enter: true, expect: 'full' },
      { label: 'link back to page A', sel: ['#back-a'], expect: 'full' },
      { label: 'search box', sel: ['#q'], type: 'lamp', expect: 'none' },
      { label: 'submit button', sel: ['#go'], expect: 'full' },
      { label: 'link back to page A', sel: ['#back-a'], expect: 'full' },
      { label: 'in-app link to products (route change)', sel: ['#spa-products'], expect: 'spa' },
      { label: 'third product link (route change)', sel: ['.card:nth-of-type(3) a'], expect: 'spa' },
      { label: 'button with a random id', sel: ['main button'], expect: 'none', randomId: true },
      { label: 'back to products (route change)', sel: ['main a[data-spa]'], expect: 'spa' },
      { label: 'home link (full load)', sel: ['#home'], expect: 'full' },
      { label: 'link that navigates on mousedown', sel: ['#md-nav'], expect: 'full' },
      { label: 'button after that', sel: ['#b-button'], expect: 'none' },
      { label: 'link back to page A', sel: ['#back-a'], expect: 'full' },
      { label: 'link that redirects', sel: ['#redirect'], expect: 'full' },
    ],
  },
  {
    name: 'Amazon: search to product and on', url: 'https://www.amazon.com/',
    steps: [
      { label: 'search box, Enter submits', sel: ['#twotabsearchtextbox'], type: 'usb c cable', enter: true, expect: 'full' },
      { label: 'first search result title', sel: ['[data-component-type="s-search-result"] [data-cy="title-recipe"] a', '[data-component-type="s-search-result"] h2 a', '[data-component-type="s-search-result"] a.a-link-normal.s-no-outline'], expect: 'full' },
      { label: 'brand link on the product page', sel: ['#bylineInfo'], expect: 'full' },
      { label: 'Amazon logo', sel: ['#nav-logo-sprites', '#nav-logo a'], expect: 'full' },
      { label: 'search box on the home page, Enter submits', sel: ['#twotabsearchtextbox'], type: 'desk lamp', enter: true, expect: 'full' },
      { label: 'second search result title', sel: ['[data-component-type="s-search-result"] [data-cy="title-recipe"] a', '[data-component-type="s-search-result"] h2 a'], nth: 1, expect: 'full' },
      { label: 'customer reviews link', sel: ['#acrCustomerReviewLink'], expect: 'any' },
    ],
  },
  {
    name: 'Wikipedia: article links and tabs', url: 'https://en.wikipedia.org/wiki/Software_testing',
    steps: [
      { label: 'first link in the article text', sel: ['#mw-content-text p a[href^="/wiki/"]:not([href*=":"])', '#bodyContent a[href^="/wiki/"]:not([href*=":"]):not([href*="Main_Page"])', 'main a[href^="/wiki/"]:not([href*=":"])'], expect: 'full' },
      { label: 'Talk tab', sel: ['#ca-talk a'], expect: 'full' },
      { label: 'Article tab', sel: ['#ca-nstab-main a'], expect: 'full' },
      { label: 'third link in the article text', sel: ['#mw-content-text p a[href^="/wiki/"]:not([href*=":"])', '#bodyContent a[href^="/wiki/"]:not([href*=":"]):not([href*="Main_Page"])', 'main a[href^="/wiki/"]:not([href*=":"])'], nth: 2, expect: 'full' },
      { label: 'search box, Enter submits', sel: ['#searchInput', 'input[name="search"]'], type: 'Unit testing', enter: true, expect: 'full' },
      { label: 'View history tab', sel: ['#ca-history a'], expect: 'full' },
    ],
  },
  {
    name: 'GitHub: trending to a repository (in-app navigation)', url: 'https://github.com/trending',
    steps: [
      { label: 'first trending repository', sel: ['article.Box-row h2 a'], expect: 'any' },
      { label: 'first folder or file in the repository', sel: ['table[aria-labelledby="folders-and-files"] a.Link--primary', '[aria-labelledby="folders-and-files"] a[href*="/tree/"]', '[aria-labelledby="folders-and-files"] a[href*="/blob/"]'], expect: 'any' },
      { label: 'Pull requests tab', sel: ['#pull-requests-tab', 'nav[aria-label="Repository"] a[href$="/pulls"]', 'a[data-tab-item="i2pull-requests-tab"]'], expect: 'any' },
      { label: 'Code tab', sel: ['#code-tab', 'nav[aria-label="Repository"] a[data-tab-item="i0code-tab"]', 'nav[aria-label="Repository"] li:first-child a'], expect: 'any' },
      { label: 'Issues or Actions tab', sel: ['#issues-tab', '#actions-tab', 'nav[aria-label="Repository"] a[href$="/issues"]', 'nav[aria-label="Repository"] a[href$="/actions"]'], expect: 'any' },
    ],
  },
  {
    name: 'React docs (in-app navigation)', url: 'https://react.dev/learn',
    steps: [
      { label: 'sidebar: Describing the UI', sel: ['nav a[href="/learn/describing-the-ui"]', 'a[href="/learn/describing-the-ui"]'], expect: 'any' },
      { label: 'sidebar: Your First Component', sel: ['nav a[href="/learn/your-first-component"]', 'a[href="/learn/your-first-component"]'], expect: 'any' },
      { label: 'header: Reference', sel: ['header a[href="/reference/react"]', 'a[href="/reference/react"]'], expect: 'any' },
      { label: 'link to Hooks', sel: ['a[href="/reference/react/hooks"]', 'a[href="/reference/react/useState"]'], expect: 'any' },
      { label: 'link to useState', sel: ['article a[href="/reference/react/useState"]', 'a[href="/reference/react/useState"]'], expect: 'any' },
    ],
  },
];

const NAV_AVOID = /sign ?in|log ?in|sign ?up|register|cart|basket|buy now|checkout|subscribe|delete|log ?out|sign ?out|donate/i;

/** First visible, safe element for a step (the nth when asked), with how it was found. */
async function findNavTarget(page, spec) {
  for (const sel of spec.sel) {
    const loc = page.locator(sel);
    const n = Math.min(await loc.count().catch(() => 0), 40);
    let seen = 0;
    for (let i = 0; i < n; i++) {
      const h = await loc.nth(i).elementHandle({ timeout: 2000 }).catch(() => null);
      if (!h) continue;
      const ok = await h.evaluate((el, avoid) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        const st = getComputedStyle(el);
        if (st.visibility === 'hidden' || st.display === 'none') return false;
        if (el.getAttribute('target') === '_blank') return false;
        const text = `${el.innerText || ''} ${el.getAttribute('aria-label') || ''}`;
        return !new RegExp(avoid, 'i').test(text);
      }, NAV_AVOID.source).catch(() => false);
      if (!ok) continue;
      if (seen === (spec.nth || 0)) return { handle: h, sel, index: i };
      seen++;
    }
  }
  return null;
}

async function waitForSteps(rec, before, kinds) {
  let all = [];
  for (let tries = 0; tries < 12; tries++) {
    all = await steps(rec).catch(() => all);
    const fresh = all.slice(before);
    if (fresh.some((x) => kinds.includes(x.action))) return fresh;
    await new Promise((r) => setTimeout(r, 400));
  }
  return all.slice(before);
}

async function runJourney(j, captureLocators = true) {
  const out = { name: j.name, url: j.url, run: captureLocators ? 'capture on' : 'capture off', blocked: null, error: null, steps: [] };
  const page = await context.newPage();
  let rec = null;
  const extra = [];
  const onPage = (p) => { if (p !== page && (!rec || p !== rec.ctl)) extra.push(p); };
  try {
    await page.goto(j.url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForTimeout(j.fixture ? 600 : 3500);
    const wall = await detectBotWall(page);
    if (wall) { out.blocked = `bot or access check ("${wall}")`; return out; }
    if (!j.fixture) out.consent = await dismissConsent(page);
    rec = await startRecording(page, j.url, captureLocators);
    context.on('page', onPage);
    let count = (await steps(rec)).length;

    for (const spec of j.steps) {
      const entry = { label: spec.label, expect: spec.expect };
      out.steps.push(entry);
      if (!j.fixture) {
        const w = await detectBotWall(page);
        if (w) { entry.result = `bot or access check ("${w}") on ${page.url()}`; break; }
      }
      if (page.url().startsWith('chrome-error')) {
        out.recovered = (out.recovered || 0) + 1;
        await page.goto(j.url, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
        await page.waitForTimeout(j.fixture ? 600 : 3000);
      }
      const found = await findNavTarget(page, spec);
      if (!found) {
        const counts = [];
        for (const sel of spec.sel) counts.push(await page.locator(sel).count().catch(() => -1));
        entry.result = `target not found on ${page.url().slice(0, 100)} (matches per selector: ${counts.join('/')})`;
        continue;
      }
      entry.sel = found.sel; entry.index = found.index;
      entry.fp = await fingerprint(found.handle);
      entry.urlBefore = page.url();
      await page.evaluate(() => { window.__tsDocMark = 1; }).catch(() => {});
      const navigated = page.waitForEvent('framenavigated', { predicate: (f) => f === page.mainFrame(), timeout: 12_000 }).catch(() => null);
      const t0 = Date.now();
      try {
        await found.handle.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
        if (spec.type != null) {
          await found.handle.click({ timeout: 5000 });
          await found.handle.type(spec.type, { delay: 25 });
          if (spec.enter) await page.keyboard.press('Enter'); else { await page.keyboard.press('Tab'); }
          entry.action = spec.enter ? 'type+enter' : 'type';
        } else {
          await found.handle.click({ timeout: 5000, noWaitAfter: true });
          entry.action = 'click';
        }
      } catch (e) {
        entry.result = 'could not act: ' + String(e.message || e).split('\n')[0].slice(0, 120);
        continue;
      }
      if (spec.expect !== 'none') await navigated; else await page.waitForTimeout(700);
      await page.waitForLoadState('domcontentloaded', { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(j.fixture ? 700 : 2500);
      for (const xp of extra.splice(0)) await xp.close().catch(() => {});
      entry.urlAfter = page.url();
      const markGone = await page.evaluate(() => window.__tsDocMark === undefined).catch(() => true);
      entry.nav = markGone ? 'full' : (entry.urlAfter !== entry.urlBefore ? 'spa' : 'none');
      entry.navMs = Date.now() - t0;

      const kinds = entry.action === 'click' ? ['click', 'check', 'select_radio'] : ['type', 'keypress', 'submit'];
      const fresh = await waitForSteps(rec, count, kinds);
      count += fresh.length;
      entry.freshActions = fresh.map((x) => x.action);
      const st = await send(rec.ctl, { action: 'getState' }).catch(() => null);
      entry.recorderState = st && st.state;
      // The step for this action: the one recorded on the page it happened on.
      const mine = fresh.filter((x) => kinds.includes(x.action));
      const step = mine.reverse().find((x) => x.url === entry.urlBefore) || mine[0] || null;
      if (!step) { entry.result = 'no step recorded'; continue; }
      entry.stepAction = step.action;
      entry.stepUrlMatches = step.url === entry.urlBefore;
      entry.allFresh = fresh.map((x) => ({ action: x.action, hasLocators: !!x.locators, checkedAt: x.locators && x.locators.checkedAt, n: x.locators ? x.locators.items.length : 0 }));
      if (!captureLocators) {
        entry.result = fresh.some((x) => 'locators' in x) ? 'LOCATORS PRESENT WITH CAPTURE OFF' : 'ok (no locators)';
        continue;
      }
      if (!step.locators) { entry.result = 'step saved without locators'; continue; }
      entry.locators = step.locators;
      entry.status = step.locators.status;
      entry.checkedAt = step.locators.checkedAt;
      entry.checkMs = step.locators.ms;
      entry.result = 'saved';
    }
    context.off('page', onPage);
    await stopRecording(rec);
    await rec.ctl.close().catch(() => {});
    rec = null;

    // Load each original page again and look the saved locators up there.
    if (captureLocators) {
      for (const e of out.steps.filter((x) => x.result === 'saved')) {
        try {
          await page.goto(e.urlBefore, { waitUntil: 'domcontentloaded', timeout: 45_000 });
          await page.waitForTimeout(j.fixture ? 500 : 3000);
          const ref = await findNavTarget(page, { sel: [e.sel], nth: 0 }).catch(() => null);
          // The element the test clicked, found again the same way (when it
          // still looks the same; on pages whose content changes, by look only).
          let refHandle = null;
          if (ref) {
            const l = page.locator(e.sel).nth(e.index);
            refHandle = await l.elementHandle({ timeout: 2000 }).catch(() => null);
            const fp2 = refHandle ? await fingerprint(refHandle) : null;
            if (!sameFingerprint(e.fp, fp2)) refHandle = null;
          }
          // A test types after clicking the field, and some pages swap the
          // field for a richer one on that first click (Wikipedia's search).
          if (e.action && e.action.startsWith('type') && refHandle) {
            await refHandle.click({ timeout: 3000 }).catch(() => {});
            await page.waitForTimeout(1200);
            if (!(await refHandle.evaluate((el) => el.isConnected).catch(() => false))) refHandle = null;
            e.clickedFirst = true;
          }
          e.items = [];
          for (const item of e.locators.items) {
            const pw = await playwrightCheck(page, item, refHandle);
            const se = await seleniumCheck(page, e.locators, item, refHandle);
            const g = (r) => {
              if (!r || r.count !== 1) return r && r.count > 1 ? 'not-unique' : 'no-match';
              if (r.same) return 'exact';
              if (r.related) return 'related';
              if (sameFingerprint(e.fp, r.fp)) return refHandle ? 'lookalike' : 'same-look';
              return 'wrong';
            };
            e.items.push({ type: item.type, value: item.value.slice(0, 160), confidence: item.confidence, status: item.status,
              playwright: g(pw), selenium: g(se), pwCount: pw.count, seCount: se.count, error: pw.error || se.error || undefined });
          }
        } catch (err) {
          e.reloadError = String(err.message || err).split('\n')[0].slice(0, 160);
        }
      }
    }
  } catch (e) {
    out.error = String(e.message || e).split('\n')[0].slice(0, 300);
  } finally {
    context.off('page', onPage);
    if (rec) await stopRecording(rec).catch(() => {});
    if (rec?.ctl) await rec.ctl.close().catch(() => {});
    for (const xp of extra) await xp.close().catch(() => {});
    await page.close().catch(() => {});
    for (const s of out.steps) { delete s.locators; }
  }
  return out;
}

function summarizeNav() {
  const L = ['# Clicks that leave the page', '',
    '| Journey | Run | Actions | Full loads / route changes / none | Steps saved | Saved with locators | Locators | Find the element on the original page again | Wrong element | Recording continued |',
    '|---|---|---|---|---|---|---|---|---|---|'];
  const OK = ['exact', 'related', 'lookalike', 'same-look'];
  const tot = { actions: 0, saved: 0, withLoc: 0, items: 0, ok: 0, wrong: 0 };
  for (const j of results.nav) {
    if (j.blocked || j.error) { L.push(`| ${j.name} | ${j.run} | ${j.blocked ? 'BLOCKED: ' + j.blocked : 'ERROR: ' + j.error} | | | | | | | |`); continue; }
    const acted = j.steps.filter((s) => s.action);
    const nav = { full: 0, spa: 0, none: 0 };
    acted.forEach((s) => { if (s.nav) nav[s.nav]++; });
    const saved = acted.filter((s) => s.stepAction);
    const withLoc = j.steps.filter((s) => s.result === 'saved');
    let items = 0; let ok = 0; let wrong = 0;
    for (const s of withLoc) for (const it of s.items || []) {
      items++;
      if (OK.includes(it.playwright) && OK.includes(it.selenium)) ok++;
      if (it.playwright === 'wrong' || it.selenium === 'wrong') wrong++;
    }
    const cont = acted.filter((s) => s.recorderState === 'recording').length;
    if (j.run === 'capture on') { tot.actions += acted.length; tot.saved += saved.length; tot.withLoc += withLoc.length; tot.items += items; tot.ok += ok; tot.wrong += wrong; }
    L.push(`| ${j.name} | ${j.run} | ${acted.length}/${j.steps.length} | ${nav.full} / ${nav.spa} / ${nav.none} | ${saved.length} | ${j.run === 'capture on' ? withLoc.length : 'n/a'} | ${items} | ${ok} (${pct(ok, items)}) | ${wrong} | ${cont}/${acted.length} |`);
  }
  L.push('', `**Totals (capture on):** ${tot.actions} actions, ${tot.saved} steps saved, ${tot.withLoc} with locators; ${tot.ok} of ${tot.items} locators (${pct(tot.ok, tot.items)}) find the clicked element when its page is loaded again; ${tot.wrong} find a different element.`);
  if (results.navOff) L.push('', `**Capture off (navigation fixture):** ${results.navOff}`);
  L.push('', '## Problems', '');
  let any = false;
  for (const j of results.nav) for (const s of j.steps) {
    const bad = [];
    if (s.result && s.result !== 'saved' && !String(s.result).startsWith('ok')) bad.push(s.result);
    if (s.expect && s.nav && s.expect !== 'any' && s.expect !== s.nav) bad.push(`expected ${s.expect}, saw ${s.nav}`);
    if (s.recorderState && s.recorderState !== 'recording') bad.push(`recorder state after: ${s.recorderState}`);
    if (s.stepAction && s.stepUrlMatches === false) bad.push('step URL is not the page it was clicked on');
    if (s.reloadError) bad.push('reload: ' + s.reloadError);
    for (const it of s.items || []) {
      if (!OK.includes(it.playwright) || !OK.includes(it.selenium)) bad.push(`${it.type} \`${it.value}\` (${it.confidence}% ${it.status}): Playwright ${it.playwright} (${it.pwCount}), Selenium ${it.selenium} (${it.seCount})${it.error ? ' — ' + it.error : ''}`);
    }
    if (bad.length) { any = true; L.push(`- **${j.name} (${j.run}) — ${s.label}**`); bad.forEach((b) => L.push(`  - ${b}`)); }
  }
  if (!any) L.push('None.');
  L.push('', '## Detail', '');
  for (const j of results.nav) {
    L.push(`### ${j.name} (${j.run})`);
    j.steps.forEach((s, i) => {
      const best = s.items && s.items[0];
      L.push(`${i + 1}. ${s.label} | ${s.action || '-'} | ${s.nav || '-'} ${s.navMs != null ? s.navMs + 'ms' : ''} | ${s.result || ''} | ${(s.urlBefore || '').slice(0, 70)} -> ${(s.urlAfter || '').slice(0, 70)}` +
        (best ? ` | best ${best.type} ${best.value.slice(0, 90)} ${best.confidence}% pw:${best.playwright} se:${best.selenium}` : '') +
        (s.checkMs != null ? ` | ${s.checkMs}ms` : '') + (s.freshActions ? ` | steps: ${s.freshActions.join(',')}` : ''));
    });
  }
  return L.join('\n');
}

for (const j of NAV_JOURNEYS) {
  test(`navigation: ${j.name}`, async () => {
    test.skip(!j.fixture && !LIVE_SITES_ON, 'LOCATOR_LIVE_SITES=0');
    test.setTimeout(300_000);
    const out = await runJourney(j);
    results.nav.push(out);
    if (j.fixture) expect(out.error, out.error || '').toBeNull();
  });
}

test('navigation fixture, capture off: recording unchanged', async () => {
  test.setTimeout(240_000);
  const j = NAV_JOURNEYS.find((x) => x.fixture);
  const out = await runJourney(j, false);
  results.nav.push(out);
  const on = results.nav.find((x) => x.name === j.name && x.run === 'capture on');
  const a = out.steps.map((s) => s.stepAction || '-').join(',');
  const b = on ? on.steps.map((s) => s.stepAction || '-').join(',') : '';
  const leaked = out.steps.filter((s) => s.result === 'LOCATORS PRESENT WITH CAPTURE OFF').length;
  results.navOff = `${leaked} of ${out.steps.length} steps had locators (should be 0); recorded steps ${a === b ? 'identical to' : 'DIFFER from'} the capture-on run.${a === b ? '' : ` Off: ${a} On: ${b}`}`;
  expect(leaked).toBe(0);
});

// Last, so the results above are complete and written out even when it fails.
test('own pages: every step saved, no wrong locator, the same steps with the setting off', () => {
  const problems = [];
  const actions = (run) => run.steps.map((s) => s.stepAction || '-').join(',');

  const [shopOn, shopOff] = ['capture on', 'capture off'].map((r) => results.sites.find((s) => s.name === 'Own complex fixture' && s.run === r));
  expect(shopOn?.steps.length, 'steps on the own page').toBe(FIXTURE_TARGETS.length);
  FIXTURE_TARGETS.forEach((t, i) => {
    const s = shopOn.steps[i];
    const bad = (why) => problems.push(`${t.label}: ${why}`);
    if (t.noStep) { if (!/^no step recorded/.test(s.result)) bad(`expected no step, got ${s.result}`); return; }
    if (s.result !== 'checked') { bad(s.result); return; }
    if (s.leak) bad('a locator holds the secret');
    if (t.noFramePath) {
      if (s.status !== 'weak' || s.frame !== 'nested') bad(`expected Weak in a nested frame, got ${s.status}, ${s.frame}`);
      return;
    }
    for (const it of s.items) if (it.playwright === 'wrong' || it.selenium === 'wrong') bad(`wrong element: ${it.type} ${it.value}`);
    const best = s.items[0];
    if (!best) { bad('no locator'); return; }
    if (!foundNow(best) && !foundOnFreshLoad(best)) bad(`best locator ${best.type} ${best.value}: Playwright ${best.playwright}, Selenium ${best.selenium}, reload ${best.afterReload}`);
    if (t.best && best.value !== t.best) bad(`best locator is ${best.value}, expected ${t.best}`);
    if (t.notBest && best.value.includes(t.notBest)) bad(`best locator uses a generated id: ${best.value}`);
    if (t.drop && s.drop !== t.drop) bad(`drop target is ${s.drop}, expected ${t.drop}`);
  });
  if (actions(shopOn) !== actions(shopOff)) problems.push(`own page, off differs from on: ${actions(shopOff)} / ${actions(shopOn)}`);

  const j = NAV_JOURNEYS.find((x) => x.fixture);
  const [navOn, navOff] = ['capture on', 'capture off'].map((r) => results.nav.find((x) => x.name === j.name && x.run === r));
  expect(navOn?.steps.length, 'steps on the navigation page').toBe(j.steps.length);
  j.steps.forEach((t, i) => {
    const s = navOn.steps[i];
    const bad = (why) => problems.push(`navigation, ${i + 1}. ${t.label}: ${why}`);
    if (s.result !== 'saved') { bad(s.result); return; }
    const found = (it) => ['exact', 'related', 'lookalike', 'same-look'].includes(it.playwright) && ['exact', 'related', 'lookalike', 'same-look'].includes(it.selenium);
    for (const it of s.items || []) if (it.playwright === 'wrong' || it.selenium === 'wrong') bad(`wrong element: ${it.type} ${it.value}`);
    // An id that is new on every load can come out all letters, which can't be recognised.
    if (!t.randomId && !(s.items && s.items[0] && found(s.items[0]))) bad(`best locator not found again: ${JSON.stringify(s.items && s.items[0])}`);
  });
  if (actions(navOn) !== actions(navOff)) problems.push(`navigation, off differs from on: ${actions(navOff)} / ${actions(navOn)}`);

  expect(problems, problems.join('\n')).toEqual([]);
});
