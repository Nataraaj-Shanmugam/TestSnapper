/**
 * Shared kit for the journeys-*.spec.js files (the list is in JOURNEYS.md).
 *
 * Each spec file gets its own Chromium profile with the built extension and
 * its own local web server, so nothing leaves the machine and the files don't
 * depend on each other. Tests use the popup, the floating panel and the review
 * page the way a person does. Messages to the background are used only to set
 * the scene (default settings, starting a recording that isn't the subject).
 */
const { expect, chromium } = require('@playwright/test');
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');
const { browserMode } = require('../launch-options');

const EXTENSION_PATH = path.join(__dirname, '../../../dist');
const POPUP = 'src/ui/popup/popup.html';
const REVIEW = 'src/ui/review/review-standalone.html';
const PANEL = '#testsnapper-control-panel-container';

/** A page whose content sits below the floating panel's default place. */
const doc = (body, title = 'Journey') =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="padding-top:140px;background:#fff">${body}</body></html>`;

class JourneyKit {
  constructor() {
    this.pages = new Map(); // path → html, or (req, res) handler
    this.folders = []; // [path prefix, folder on disk]
  }

  async open({ userDataDir = '' } = {}) {
    if (!this.server) {
      this.server = http.createServer((req, res) => {
        const p = req.url.split('?')[0];
        const file = this.fileFor(p);
        if (file) { this.sendFile(res, file); return; }
        const page = this.pages.get(p);
        if (typeof page === 'function') { page(req, res); return; }
        res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
        res.end(page || 'not found');
      });
      await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
      this.base = `http://127.0.0.1:${this.server.address().port}`;
    }
    this.context = await chromium.launchPersistentContext(userDataDir, {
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
    let sw = this.context.serviceWorkers()[0];
    if (!sw) sw = await this.context.waitForEvent('serviceworker', { timeout: 15_000 });
    this.extensionId = new URL(sw.url()).hostname;
    return this;
  }

  async close() {
    await this.context?.close().catch(() => {});
    await new Promise((r) => (this.server ? this.server.close(r) : r()));
  }

  /** Serve the files of a folder under a path that ends with a slash. */
  folder(prefix, dir) { this.folders.push([prefix, dir]); }

  fileFor(p) {
    const [prefix, dir] = this.folders.find(([start]) => p.startsWith(start)) || [];
    if (!dir) return null;
    const file = path.join(dir, decodeURIComponent(p.slice(prefix.length)));
    return file.startsWith(dir + path.sep) ? file : null;
  }

  sendFile(res, file) {
    const kinds = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
    fs.readFile(file, (error, data) => {
      res.writeHead(error ? 404 : 200, { 'content-type': `${kinds[path.extname(file)] || 'application/octet-stream'}; charset=utf-8` });
      res.end(error ? 'not found' : data);
    });
  }

  /** Default settings, no recording left running, no tabs left over from a failed test. */
  async reset() {
    const p = await this.ext(POPUP);
    await this.send(p, { action: 'stopRecording' });
    await this.send(p, { action: 'saveSettings', settings: {} });
    await p.evaluate(async () => { localStorage.clear(); await chrome.storage.local.remove(['exportFormat', 'lastAuthor', 'testsnapper_panel_position']); });
    for (const other of this.context.pages()) if (other !== p) await other.close().catch(() => {});
    const keep = await this.context.newPage(); // closing the last tab would close the browser
    await p.close();
    return keep;
  }

  // ── extension pages ────────────────────────────────────────────────────────

  async ext(rel) {
    const p = await this.context.newPage();
    await p.goto(`chrome-extension://${this.extensionId}/${rel}`);
    await p.waitForLoadState('domcontentloaded');
    return p;
  }

  /** The popup, once its start-up has finished (the version footer is its last act). */
  async popup(tab) {
    const p = await this.ext(POPUP);
    await expect(p.locator('#versionFooter')).toContainText(/v\d/, { timeout: 15_000 });
    if (tab) {
      await p.locator(`#tab-${tab}`).click();
      await p.waitForTimeout(400); // opening Export reads the session list again
    }
    return p;
  }

  async review(sessionId) {
    const p = await this.ext(`${REVIEW}?sessionId=${sessionId}`);
    await this.reviewReady(p);
    return p;
  }

  async reviewReady(p) {
    await p.waitForLoadState('domcontentloaded');
    await expect(p.locator('#sessionStepCount')).toHaveText(/^\d+$/, { timeout: 15_000 });
    await expect(p.locator('#stepsContainer .step-card, #tableContainer tbody tr').first()).toBeAttached({ timeout: 15_000 });
    await p.waitForTimeout(250); // listeners are attached right after the first render
  }

  send(p, message) {
    return p.evaluate((m) => new Promise((resolve) => chrome.runtime.sendMessage(m, resolve)), message);
  }

  async settings(changes) {
    const p = await this.ext(POPUP);
    await this.send(p, { action: 'saveSettings', settings: changes });
    await p.close();
  }

  // ── recording ──────────────────────────────────────────────────────────────

  async tabIdOf(p, url) {
    return p.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id ?? null, url);
  }

  serve(pathname, body, title) {
    this.pages.set(pathname, typeof body === 'function' ? body : doc(body, title));
    return `${this.base}${pathname}`;
  }

  /** Open `body` in a tab, wait until it is `ready`, and start recording it. */
  async start(pathname, body, { title, ready } = {}) {
    const url = this.serve(pathname, body, title);
    const target = await this.context.newPage();
    await target.goto(url);
    if (ready) await ready(target);
    return this.startOn(target, title);
  }

  /** Start recording a page that is open, as it stands. */
  async startOn(target, title) {
    const url = target.url();
    const ctl = await this.ext(POPUP);
    const tabId = await this.tabIdOf(ctl, url);
    expect(tabId, 'the page to record is open').not.toBeNull();
    const started = await this.send(ctl, {
      action: 'startRecording', tabId, tabInfo: { url, title: title || 'Journey', width: 1280, height: 800, tabId },
    });
    expect(started?.success, `start failed: ${started?.error}`).toBe(true);
    await target.waitForSelector(PANEL, { state: 'attached', timeout: 10_000 });
    await target.bringToFront();
    return { target, ctl, tabId, url, sessionId: started.sessionId };
  }

  /** Stop and return the review page the extension opens. */
  async stop(rec) {
    const stopped = await this.send(rec.ctl, { action: 'stopRecording' });
    expect(stopped?.success, `stop failed: ${stopped?.error}`).toBe(true);
    const review = await this.reviewFor(rec.sessionId);
    await rec.ctl.close().catch(() => {});
    if (!rec.target.isClosed()) await rec.target.close().catch(() => {});
    return review;
  }

  /** The review tab that opened by itself for this session. */
  async reviewFor(sessionId, { ready = true } = {}) {
    let review = null;
    await expect.poll(() => {
      review = this.context.pages().find((p) => p.url().includes(`${REVIEW}?sessionId=${sessionId}`)) || null;
      return !!review;
    }, { timeout: 10_000, message: 'the review page opens' }).toBe(true);
    if (ready) await this.reviewReady(review);
    return review;
  }

  /** Record `act` on a page and return the review page, with the session id. */
  async record(pathname, body, act, options) {
    const rec = await this.start(pathname, body, options);
    await act(rec.target, rec);
    const review = await this.stop(rec);
    return { review, sessionId: rec.sessionId };
  }

  /** The sentence of the Navigate step every recording begins with. */
  opens(pathname) {
    return `Navigate to ${this.base}${pathname}`;
  }

  /**
   * A session of four steps: opening the page, then clicks on "Step two" to
   * "Step four". `said` holds their sentences.
   */
  async fourSteps(pathname) {
    const names = ['Step two', 'Step three', 'Step four'];
    const session = await this.record(pathname, names.map((n) => `<p><button type="button">${n}</button></p>`).join(''), async (page) => {
      for (const n of names) { await page.getByRole('button', { name: n }).click(); await page.waitForTimeout(150); }
    });
    const said = [this.opens(pathname), ...names.map((n) => `Click "${n}"`)];
    expect(await this.sentences(session.review)).toEqual(said);
    return { ...session, said };
  }

  /** Type with real key events, then let the recorder's 800 ms wait end. */
  async type(p, selector, text) {
    await p.locator(selector).click();
    await p.keyboard.type(text, { delay: 12 });
    await p.waitForTimeout(1_100);
  }

  // ── reading what the user sees ─────────────────────────────────────────────

  /** The sentences on the review page's visible cards, top to bottom. */
  sentences(review) {
    return review.locator('.step-card:visible .step-description-area').evaluateAll((els) => els.map((e) => e.value));
  }

  numbers(review) {
    return review.locator('.step-card:visible .step-number-badge').allInnerTexts();
  }

  /** The stored steps of a session, for details no page shows. */
  async steps(sessionId) {
    const p = await this.ext(POPUP);
    const res = await this.send(p, { action: 'getSessionSteps', sessionId });
    await p.close();
    return res?.steps || [];
  }

  /** The stored picture of a step (or of the first picture): its data URL. */
  async picture(sessionId, stepId) {
    const p = await this.ext(POPUP);
    const url = await p.evaluate(async ({ id, step }) => {
      const all = await chrome.storage.local.get(null);
      return Object.entries(all).find(([k, v]) => k.startsWith(`testsnapper_asset_${id}_`) && (!step || v.stepId === step))?.[1]?.dataUrl || null;
    }, { id: sessionId, step: stepId });
    await p.close();
    return url;
  }

  /** Colour of a data-URL picture at (x, y), as [r, g, b]. */
  async colourAt(p, dataUrl, x, y) {
    return p.evaluate(async ({ dataUrl, x, y }) => {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      return [...c.getContext('2d').getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3);
    }, { dataUrl, x, y });
  }

  // ── exports: always the file Chrome saved to disk ──────────────────────────

  downloads(p) {
    return p.evaluate(() => new Promise((r) => chrome.downloads.search({ orderBy: ['-startTime'] }, r)));
  }

  /** Press `press` on page `p` and return the bytes of the file it saves. */
  async savedFile(p, press) {
    const seen = new Set((await this.downloads(p)).map((d) => d.id));
    await press();
    let item = null;
    await expect.poll(async () => {
      item = (await this.downloads(p)).find((d) => !seen.has(d.id) && d.state !== 'in_progress') || null;
      return !!item;
    }, { timeout: 30_000, message: 'the file is saved' }).toBe(true);
    expect(item.state, `download: ${item.error || ''}`).toBe('complete');
    return fs.readFileSync(item.filename);
  }

  async exportReview(review, format) {
    await review.locator('#exportFormat').selectOption(format);
    const bytes = await this.savedFile(review, () => review.locator('#saveExportBtn').click());
    await expect(review.locator('#message')).toContainText(/Exported as/i);
    return bytes;
  }

  /** Every format from the review page: { docx, pdf, csv, markdown, json } as readable text. */
  async exportAll(review) {
    const out = {};
    for (const f of ['docx', 'pdf', 'csv', 'markdown', 'json']) out[f] = readable(f, await this.exportReview(review, f));
    return out;
  }
}

// ── file readers ─────────────────────────────────────────────────────────────

/** Minimal ZIP reader (central directory, stored or deflated). */
function unzip(buf) {
  const files = {};
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  let off = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    const method = buf.readUInt16LE(off + 10);
    const size = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(from, from + size);
    files[name] = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    off += 46 + nameLen + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
  }
  return files;
}

/** The pictures inside a Word file. */
const docxPictures = (buf) => Object.entries(unzip(buf)).filter(([n, b]) => n.startsWith('word/media/') && b.length).map(([, b]) => b);

/** Kind and pixel size of a PNG or JPEG. */
function pictureInfo(b) {
  if (b.subarray(1, 4).toString() === 'PNG') return { type: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  for (let i = 2; i < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error('not a PNG or JPEG');
}

const xmlText = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/**
 * What a reader sees in the file, as one line of text: Word paragraphs, PDF
 * text, CSV and JSON with their escapes undone, Markdown with its backslashes
 * and code marks removed.
 */
function readable(format, buf) {
  let text;
  if (format === 'docx') {
    text = unzip(buf)['word/document.xml'].toString('utf8').split('</w:p>').map(xmlText).join('\n');
  } else if (format === 'pdf') {
    text = [...buf.toString('latin1').matchAll(/\(((?:\\[\s\S]|[^\\()])*)\) Tj/g)]
      .map((m) => m[1].replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\([\s\S])/g, '$1')).join('\n');
  } else if (format === 'csv') {
    text = buf.toString('utf8').replace(/""/g, '"');
  } else if (format === 'json') {
    const strings = [];
    JSON.parse(buf.toString('utf8'), (k, v) => { if (typeof v === 'string' || typeof v === 'number') strings.push(String(v)); return v; });
    text = strings.join('\n');
  } else {
    text = buf.toString('utf8').replace(/\\([\\`*_{}[\]<>()#|!~])/g, '$1').replace(/`/g, '');
  }
  return text.replace(/\s+/g, ' ');
}

/** The rows of a CSV file, unquoted. */
function csvRows(buf) {
  return buf.toString('utf8').replace(/^\ufeff/, '').split('\n').filter(Boolean)
    .map((line) => [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map((m) => m[1].replace(/""/g, '"')));
}

module.exports = { JourneyKit, PANEL, doc, readable, unzip, docxPictures, pictureInfo, csvRows };
