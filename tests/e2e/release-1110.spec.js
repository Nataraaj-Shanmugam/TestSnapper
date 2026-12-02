/**
 * Release coverage for 1.1.10: the fixes from the 2026-12-02 security pass
 * (T-76 to T-84) driven through the real extension, plus the scenarios the
 * first test pass could not cover — shadow DOM, date inputs, pause/resume,
 * the red "Stopped" state, files actually landing on disk, backup restore,
 * and the pages' content security policy.
 *
 * Pages and API endpoints come from a local HTTP server, so nothing here
 * leaves the machine. Runs headed by default; HEADLESS=1 runs it headless.
 */
const { test, expect, chromium } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { browserMode } = require('./launch-options');

const EXTENSION_PATH = path.join(__dirname, '../../dist');

let context;
let extensionId;
let server;
let base;
const pages = new Map();
const hits = new Map(); // path → request count (beacons, API calls)

// Tests run in file order (one worker); the restore tests at the end rely on that.

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    hits.set(p, (hits.get(p) || 0) + 1);
    if (p.startsWith('/api/')) {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end('{}');
    } else if (pages.has(p)) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(pages.get(p));
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  context = await chromium.launchPersistentContext('', {
    ...browserMode,
    acceptDownloads: true,
    viewport: { width: 1280, height: 800 },
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  });
  let sw = context.serviceWorkers()[0];
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
  extensionId = new URL(sw.url()).hostname;
});

test.afterAll(async () => {
  await context?.close();
  await new Promise((r) => server?.close(r));
});

// ── helpers ──────────────────────────────────────────────────────────────────

const page = (body, title = 'Release test') =>
  `<!doctype html><html><head><title>${title}</title></head><body style="padding-top:140px">${body}</body></html>`;

async function extensionPage(rel = 'src/ui/popup/popup.html') {
  const p = await context.newPage();
  await p.goto(`chrome-extension://${extensionId}/${rel}`);
  await p.waitForLoadState('domcontentloaded');
  await p.waitForTimeout(500);
  return p;
}

function send(p, message) {
  return p.evaluate((m) => new Promise((resolve) => chrome.runtime.sendMessage(m, resolve)), message);
}

async function tabIdFor(ctl, url) {
  return ctl.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id ?? null, url);
}

/**
 * Serve `body` at `pathname` (+ `query`), start recording on it, run
 * `interact`, then stop unless `interact` returns { stopped: true }.
 * Returns { steps, sessionId, review } with review left open when asked.
 */
async function record(pathname, body, interact, { settings, query = '', keepReview = false } = {}) {
  pages.set(pathname, body);
  const url = `${base}${pathname}${query}`;
  const target = await context.newPage();
  await target.goto(url);
  await target.waitForLoadState();
  await target.waitForTimeout(300);

  const ctl = await extensionPage();
  const tabId = await tabIdFor(ctl, url);
  expect(tabId, 'target tab should be found').not.toBeNull();

  const previous = settings ? (await send(ctl, { action: 'getSettings' })).settings : null;
  if (settings) await send(ctl, { action: 'saveSettings', settings: { ...previous, ...settings } });

  try {
    const started = await send(ctl, { action: 'startRecording', tabId, tabInfo: { url, title: pathname, width: 1280, height: 800, tabId } });
    expect(started?.success, `startRecording failed: ${started?.error}`).toBe(true);
    const sessionId = started.sessionId;
    await target.waitForSelector('#testsnapper-control-panel-container', { state: 'attached', timeout: 10_000 });

    await target.bringToFront();
    const outcome = (await interact(target, { ctl, tabId, sessionId })) || {};
    if (!outcome.stopped) {
      const stopped = await send(ctl, { action: 'stopRecording', tabId });
      expect(stopped?.success, `stopRecording failed: ${stopped?.error}`).toBe(true);
    }
    // The review tab Stop opens, found by its URL (interact may open other pages).
    let review = null;
    await expect.poll(() => {
      review = context.pages().find((pg) => pg.url().includes(`review-standalone.html?sessionId=${sessionId}`)) || null;
      return !!review;
    }, { timeout: 10_000, message: 'review page opened' }).toBe(true);
    await review.waitForLoadState();
    const steps = (await send(ctl, { action: 'getSessionSteps', sessionId }))?.steps || [];
    if (!keepReview) await review?.close().catch(() => {});
    return { steps, sessionId, review: keepReview ? review : null, target };
  } finally {
    if (previous) await send(ctl, { action: 'saveSettings', settings: previous });
    await ctl.close().catch(() => {});
    if (!target.isClosed()) await target.close().catch(() => {});
  }
}

/** Type with real (trusted) key events, then let the 800 ms input debounce commit. */
async function typeInto(p, selector, text) {
  await p.locator(selector).click();
  await p.keyboard.type(text, { delay: 15 });
  await p.waitForTimeout(1_100);
}

/** Generate an export in an extension page with the product's own ExportService; returns bytes. */
async function exportBytes(sessionId, format) {
  const p = await extensionPage();
  try {
    const b64 = await p.evaluate(async ({ id, fmt }) => {
      const { FSStorageManager } = await import('/src/core/fs-storage.js');
      const { ExportService } = await import('/src/core/export-service.js');
      const storage = new FSStorageManager();
      await storage.init();
      const result = await new ExportService(storage).exportSession(id, fmt, () => {});
      const blob = result.blob || new Blob([result.content], { type: result.mimeType });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(s);
    }, { id: sessionId, fmt: format });
    return Buffer.from(b64, 'base64');
  } finally {
    await p.close().catch(() => {});
  }
}

/** Minimal ZIP reader (central directory + deflate) for checking .docx contents. */
function unzip(buf) {
  const files = {};
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    const lname = buf.readUInt16LE(local + 26);
    const lextra = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lname + lextra, local + 30 + lname + lextra + csize);
    files[name] = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    off += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

/** Text of an export in each format, for leak checks. */
async function allExportTexts(sessionId) {
  const out = {};
  for (const fmt of ['csv', 'json', 'markdown']) out[fmt] = (await exportBytes(sessionId, fmt)).toString('utf8');
  const docx = await exportBytes(sessionId, 'docx');
  expect(docx.subarray(0, 2).toString(), 'docx is a zip').toBe('PK');
  out.docx = unzip(docx)['word/document.xml'].toString('utf8');
  const pdf = await exportBytes(sessionId, 'pdf');
  expect(pdf.subarray(0, 5).toString(), 'pdf header').toBe('%PDF-');
  out.pdf = pdf.toString('latin1');
  return out;
}

// ── T-77: sensitive fields and shadow DOM ────────────────────────────────────

test('T-77: fields the redactor used to miss are masked in steps and in all five exports', async () => {
  const secrets = {
    pin: 'PIN-73519', otp: 'OTP-88412', cvc: 'CVC-6631', pw: 'LBL-Pw-9921', mfa: 'MFA-55120',
    shadowPw: 'SHD-Pw-4410', card: '4242 4242 4242 4242',
  };
  const body = page(`
    <p><label for="pin">PIN</label><input id="pin" name="pin_code"></p>
    <p><label for="otp">Code</label><input id="otp" name="otp"></p>
    <p><label for="cvc">Card code</label><input id="cvc" name="cardCvc"></p>
    <p><label for="pw">Password</label><input id="pw" type="text"></p>
    <p><span id="mfaL">Verification code</span><input id="mfa" aria-labelledby="mfaL"></p>
    <p><label for="notes">Notes</label><input id="notes" name="notes"></p>
    <secure-field></secure-field>
    <script>
      customElements.define('secure-field', class extends HTMLElement {
        connectedCallback() {
          this.attachShadow({ mode: 'open' }).innerHTML =
            '<label>Account password <input id="spw" type="password"></label>';
        }
      });
    </script>`);
  const { steps, sessionId } = await record('/t77-fields', body, async (p) => {
    await typeInto(p, '#pin', secrets.pin);
    await typeInto(p, '#otp', secrets.otp);
    await typeInto(p, '#cvc', secrets.cvc);
    await typeInto(p, '#pw', secrets.pw);
    await typeInto(p, '#mfa', secrets.mfa);
    await typeInto(p, '#notes', secrets.card);
    await typeInto(p, '#spw', secrets.shadowPw);
    await p.locator('body').click({ position: { x: 5, y: 5 } });
    await p.waitForTimeout(500);
  });

  const typed = steps.filter((s) => s.action === 'type');
  expect(typed.length, `type steps: ${JSON.stringify(steps.map((s) => [s.action, s.fieldName]))}`).toBeGreaterThanOrEqual(7);
  const stored = JSON.stringify(steps);
  for (const v of Object.values(secrets)) expect(stored, `stored steps leak ${v}`).not.toContain(v);
  // The shadow-DOM password is recorded (not dropped) and named after its label.
  expect(typed.some((s) => /Account password/i.test(s.fieldName) && s.isSensitive)).toBe(true);

  const texts = await allExportTexts(sessionId);
  for (const [fmt, text] of Object.entries(texts)) {
    for (const v of Object.values(secrets)) expect(text, `${fmt} export leaks ${v}`).not.toContain(v);
  }
});

test('T-77: an input inside a web component is recorded with its label (was "Click Host", no value)', async () => {
  const body = page(`
    <div id="host"></div>
    <script>
      host.attachShadow({ mode: 'open' }).innerHTML =
        '<label>Shadow field <input id="si" placeholder="Shadow input"></label><button id="sb">Shadow save</button>';
    </script>`);
  const { steps } = await record('/t77-shadow', body, async (p) => {
    await typeInto(p, '#si', 'shadow value');
    await p.locator('#sb').click();
    await p.waitForTimeout(600);
  });
  expect(steps.find((s) => s.action === 'type'), JSON.stringify(steps.map((s) => [s.action, s.fieldName, s.value])))
    .toMatchObject({ fieldName: 'Shadow field', value: 'shadow value' });
  expect(steps.find((s) => s.action === 'click')?.fieldName).toMatch(/Shadow save/);
});

// ── T-76: URL secrets ────────────────────────────────────────────────────────

test('T-76: tokens in the page URL never reach storage or exports', async () => {
  const body = page('<p><label for="n">Name</label><input id="n"></p><a id="next" href="/t76-next?accessToken=TKN-NEXT-1&page=2#/reset?token=TKN-NEXT-2">Next</a>');
  pages.set('/t76-next', page('<p>Next page</p>'));
  const { steps, sessionId } = await record('/t76-start', body, async (p) => {
    await typeInto(p, '#n', 'Robin');
    await p.locator('#next').click();
    await p.waitForLoadState();
    await p.waitForTimeout(1_200);
  }, { query: '?api-key=TKN-START-1&X-Amz-Signature=TKN-START-2&lang=en#token_type=Bearer&access_token=TKN-START-3' });

  const session = await (async () => {
    const p = await extensionPage();
    try { return (await send(p, { action: 'getSession', sessionId })).session; } finally { await p.close(); }
  })();
  const stored = JSON.stringify({ steps, session });
  expect(stored).not.toMatch(/TKN-/);
  expect(stored, 'harmless parameters are kept').toContain('lang=en');
  const texts = await allExportTexts(sessionId);
  for (const [fmt, text] of Object.entries(texts)) expect(text, `${fmt} export`).not.toMatch(/TKN-/);
});

// ── T-81: API-call paths ─────────────────────────────────────────────────────

test('T-81: a recorded API call masks emails and tokens in its path', async () => {
  const body = page(`<button id="go">Load</button><pre id="out"></pre><script>
    go.onclick = async () => {
      const r = await fetch('/api/users/jane.doe@acme.test/reset/eyJhbGciOiJIUzI1NiJ9a1b2c3d4e5?token=QS-SECRET');
      out.textContent = 'done ' + r.status;
    };</script>`);
  const { steps } = await record('/t81-api', body, async (p) => {
    await p.locator('#go').click();
    await expect(p.locator('#out')).toContainText('done', { timeout: 10_000 });
    await p.waitForTimeout(800);
  }, { settings: { captureApiCalls: true, captureAllCalls: true, captureFailedCalls: false } });
  const calls = steps.filter((s) => s.action === 'apicall' && s.url.includes('/api/users/'));
  expect(calls.length, JSON.stringify(steps.map((s) => s.description || s.action))).toBe(1);
  const text = JSON.stringify(calls[0]);
  expect(text).not.toContain('jane.doe@');
  expect(text).not.toContain('eyJhbGci');
  expect(text).not.toContain('QS-SECRET');
});

// ── T-80: untrusted submit ───────────────────────────────────────────────────

test('T-80: a form the page submits by script adds no "Submit" step', async () => {
  // The page submits on its own timers, with no user gesture behind them, 8 s
  // after load: Playwright's own page calls (evaluate, waitForSelector, expect
  // polling) count as user gestures, and an activation lasts about 5 s.
  const body = page(`<form id="f" onsubmit="event.preventDefault()" aria-label="Wire transfer">
      <label for="a">Amount</label><input id="a"><button id="send" type="submit">Send</button></form>
    <pre id="log"></pre>
    <script>
      const f = document.getElementById('f');
      f.addEventListener('submit', () => { log.textContent += 'submitted '; });
      setTimeout(() => f.requestSubmit(), 8000);
      setTimeout(() => f.dispatchEvent(new Event('submit', { cancelable: true })), 8200);
    </script>`);
  const { steps } = await record('/t80-submit', body, async (p) => {
    // A plain wait: Playwright's own polling (toHaveText) runs with a user gesture.
    await p.waitForTimeout(9_000);
    expect(await p.locator('#log').textContent()).toBe('submitted submitted ');
    // A real click on the submit button is still recorded.
    await p.locator('#send').click();
    await p.waitForTimeout(800);
  });
  const fake = steps.filter((s) => s.action === 'submit');
  expect(fake, JSON.stringify(steps.map((s) => [s.action, s.fieldName]))).toEqual([]);
  expect(steps.some((s) => s.action === 'click' && /Send/.test(s.fieldName))).toBe(true);
});

// ── T-83: closing the recorded tab ───────────────────────────────────────────

test('T-83: closing the recorded tab stops the recording, keeps the steps and opens the review', async () => {
  const body = page('<p><label for="c">City</label><input id="c"></p>');
  const { steps } = await record('/t83-close', body, async (p, { ctl }) => {
    await typeInto(p, '#c', 'Leeds');
    await p.close();
    await expect.poll(async () => (await send(ctl, { action: 'getState' })).state, { timeout: 10_000 }).toBe('idle');
    return { stopped: true };
  });
  expect(steps.map((s) => [s.action, s.value])).toContainEqual(['type', 'Leeds']);
});

// ── Not covered by the first pass ────────────────────────────────────────────

test('T-85: a typed date is one step with the final date, not one per segment', async () => {
  const body = page('<p><label for="d">Start date</label><input id="d" type="date"></p>');
  const { steps } = await record('/date-input', body, async (p) => {
    // A click lands on the picker icon; focus puts the caret in the first segment.
    await p.locator('#d').focus();
    // Segment order follows the browser locale; 03 and 12 are valid either way.
    await p.keyboard.type('03122026', { delay: 60 });
    await expect(p.locator('#d')).toHaveValue(/^2026-(03-12|12-03)$/);
    await p.waitForTimeout(1_100);
    await p.locator('body').click({ position: { x: 5, y: 5 } });
    await p.waitForTimeout(600);
  });
  const dates = steps.filter((s) => s.action === 'type' && /Start date/.test(s.fieldName));
  expect(dates.map((s) => s.value), JSON.stringify(steps.map((s) => [s.action, s.fieldName, s.value])))
    .toEqual([expect.stringMatching(/^2026-(03-12|12-03)$/)]);
});

test('pause and resume: only text typed while recording is kept', async () => {
  const body = page('<p><label for="a">First</label><input id="a"></p><p><label for="b">Second</label><input id="b"></p><p><label for="c">Third</label><input id="c"></p>');
  const { steps } = await record('/pause-resume', body, async (p, { ctl, tabId }) => {
    await typeInto(p, '#a', 'before');
    expect((await send(ctl, { action: 'pauseRecording', tabId })).success).toBe(true);
    await p.bringToFront();
    await typeInto(p, '#b', 'while-paused');
    expect((await send(ctl, { action: 'resumeRecording', tabId })).success).toBe(true);
    await p.bringToFront();
    await typeInto(p, '#c', 'after');
    await p.locator('body').click({ position: { x: 5, y: 5 } });
    await p.waitForTimeout(600);
  });
  const values = steps.filter((s) => s.action === 'type').map((s) => s.value);
  expect(values).toEqual(['before', 'after']);
});

test('popup state: grey Ready, green Recording, red Stopped after a recording ends', async () => {
  const body = page('<p><label for="a">Field</label><input id="a"></p>');
  let popup;
  await record('/popup-states', body, async (p, { ctl, tabId }) => {
    popup = await extensionPage();
    await expect(popup.locator('#stateText')).toHaveText('Recording');
    await expect(popup.locator('#stateDot')).toHaveClass(/recording/);
    await send(ctl, { action: 'stopRecording', tabId });
    return { stopped: true };
  });
  await expect(popup.locator('#stateText')).toHaveText('Stopped', { timeout: 8_000 });
  await expect(popup.locator('#stateDot')).toHaveClass(/stopped/);
  const red = await popup.locator('#stateDot').evaluate((el) => getComputedStyle(el).backgroundColor);
  const [r, g] = red.match(/\d+/g).map(Number);
  expect(r, `Stopped dot is red: ${red}`).toBeGreaterThan(g);
  await popup.close();

  const fresh = await extensionPage();
  await expect(fresh.locator('#stateText')).toHaveText('Ready');
  await fresh.close();
});

test('exports from the review page land on disk, complete and non-empty, with no console errors', async () => {
  const body = page('<p><label for="a">Customer name</label><input id="a"></p><button id="b" type="button">Save order</button>');
  const { review } = await record('/downloads', body, async (p, { ctl, tabId }) => {
    await typeInto(p, '#a', 'Robin');
    await p.locator('#b').click();
    await p.waitForTimeout(400);
    await send(ctl, { action: 'captureScreenshot', tabId });
    await p.waitForTimeout(800);
  }, { keepReview: true });
  expect(review, 'review page opened').toBeTruthy();
  const errors = [];
  review.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await review.waitForLoadState();

  // Playwright stores downloads under a GUID name, so check what each file IS.
  const expected = {
    docx: (b) => b.subarray(0, 2).toString() === 'PK',
    pdf: (b) => b.subarray(0, 5).toString() === '%PDF-',
    csv: (b) => b.toString('utf8').includes('Step'),
    markdown: (b) => /^#\s/m.test(b.toString('utf8')),
    json: (b) => !!JSON.parse(b.toString('utf8')).steps,
  };
  for (const [fmt, looksRight] of Object.entries(expected)) {
    const before = await review.evaluate(() => new Promise((r) => chrome.downloads.search({}, (items) => r(items.length))));
    await review.locator('#exportFormat').selectOption(fmt);
    await review.locator('#saveExportBtn').click();
    await expect(review.locator('#message')).toContainText(/Exported as/i, { timeout: 30_000 });
    let item = null;
    await expect.poll(async () => {
      const items = await review.evaluate(() => new Promise((r) => chrome.downloads.search({ orderBy: ['-startTime'] }, r)));
      item = items.length > before && items[0].state !== 'in_progress' ? items[0] : null;
      return !!item;
    }, { timeout: 20_000, message: `${fmt} download finished` }).toBe(true);
    expect(item.state, `${fmt}: ${item.error || ''}`).toBe('complete');
    expect(fs.existsSync(item.filename), `${fmt} file on disk: ${item.filename}`).toBe(true);
    const bytes = fs.readFileSync(item.filename);
    expect(bytes.length, `${fmt} size`).toBeGreaterThan(100);
    expect(looksRight(bytes), `${fmt} content`).toBe(true);
  }
  expect(errors.filter((e) => !/favicon/i.test(e)), 'console errors during export').toEqual([]);
  await review.close();
});

// ── T-79: the pages' content security policy ─────────────────────────────────

test('T-79: extension pages cannot load or fetch anything from the web', async () => {
  const p = await extensionPage();
  hits.delete('/csp-img');
  hits.delete('/csp-fetch');
  const result = await p.evaluate(async (origin) => {
    const violations = [];
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective));
    const img = new Image();
    const loaded = new Promise((r) => { img.onload = () => r('loaded'); img.onerror = () => r('blocked'); });
    img.src = `${origin}/csp-img`;
    document.body.appendChild(img);
    let fetched;
    try { await fetch(`${origin}/csp-fetch`); fetched = 'fetched'; } catch { fetched = 'blocked'; }
    const imgState = await loaded;
    await new Promise((r) => setTimeout(r, 300));
    return { imgState, fetched, violations };
  }, base);
  await p.close();
  expect(result.imgState).toBe('blocked');
  expect(result.fetched).toBe('blocked');
  expect(result.violations.join(' ')).toMatch(/img-src/);
  expect(result.violations.join(' ')).toMatch(/connect-src/);
  expect(hits.get('/csp-img') || 0, 'no image request reached the server').toBe(0);
  expect(hits.get('/csp-fetch') || 0, 'no fetch reached the server').toBe(0);
});

// ── T-78: backup restore (last: a successful restore replaces all data) ──────

function writeBackup(name, data) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-backup-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

async function restore(file) {
  const popup = await extensionPage();
  popup.on('dialog', (d) => d.accept());
  await popup.locator('#tab-settings').click().catch(() => {});
  // T-86: record every popup message, to check a restore never also saves the Settings form.
  await popup.evaluate(() => {
    window.__messages = [];
    const el = document.getElementById('message');
    new MutationObserver(() => window.__messages.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
  });
  await popup.locator('#restoreFileInput').setInputFiles(file);
  return popup;
}

async function expectNoSettingsSave(popup) {
  await popup.waitForTimeout(2000); // an auto-save would have shown by now
  const seen = await popup.evaluate(() => window.__messages.join(' | '));
  expect(seen, 'restoring a backup must not save the Settings form').not.toMatch(/Settings saved/i);
}

test('T-78: a backup with an unsafe session id is refused and nothing is lost', async () => {
  // A session of its own to protect, so this test doesn't depend on the others.
  await record('/t78-keep', page('<p><label for="k">Order number</label><input id="k"></p>'), async (p) => {
    await typeInto(p, '#k', 'A-1001');
  });
  const ctl = await extensionPage();
  const before = (await send(ctl, { action: 'getAllSessions' })).sessions.length;
  await ctl.close();
  expect(before).toBeGreaterThan(0);

  const file = writeBackup('bad-id.json', {
    meta: { version: 2, sessionCount: 1 },
    sessions: [{ sessionId: '../../escape', sessionName: 'Evil', createdAt: new Date().toISOString(), steps: [], assets: [] }],
  });
  const popup = await restore(file);
  await expect(popup.locator('#message')).toContainText(/Error restoring backup/i, { timeout: 10_000 });
  await expectNoSettingsSave(popup);
  const after = (await send(popup, { action: 'getAllSessions' })).sessions.length;
  expect(after).toBe(before);
  await popup.close();
});

test('T-78: a crafted step number restores as a plain number and loads nothing remote', async () => {
  hits.delete('/beacon');
  const sessionId = '5e551011-aaaa-4bbb-8ccc-000000000001';
  const file = writeBackup('crafted-sequence.json', {
    meta: { version: 2, sessionCount: 1 },
    sessions: [{
      sessionId, sessionName: 'Crafted', createdAt: new Date().toISOString(), stepCount: 2,
      steps: [
        { id: 'aaaa0001', sessionId, sequence: `1"><img src="${base}/beacon">`, action: 'click', fieldName: 'Save', url: `${base}/x` },
        { id: 'aaaa0002', sessionId, sequence: 2, action: 'click', fieldName: 'Pay', url: `${base}/x` },
      ],
      assets: [],
    }],
  });
  const popup = await restore(file);
  await expect(popup.locator('#message')).toContainText(/Restored 1 session/i, { timeout: 10_000 });
  await expectNoSettingsSave(popup);
  await popup.close();

  const review = await extensionPage(`src/ui/review/review-standalone.html?sessionId=${sessionId}`);
  await expect(review.locator('.step-number-badge').first()).toBeVisible({ timeout: 10_000 });
  const badges = await review.locator('.step-number-badge').allTextContents();
  badges.forEach((b) => expect(b.trim()).toMatch(/^\d+$/));
  expect(await review.locator(`img[src*="/beacon"]`).count()).toBe(0);
  await review.close();

  const md = (await exportBytes(sessionId, 'markdown')).toString('utf8');
  expect(md).not.toContain('<img');
  expect(hits.get('/beacon') || 0, 'no request reached the beacon').toBe(0);
});
