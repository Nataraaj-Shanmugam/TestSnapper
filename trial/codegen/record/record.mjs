/**
 * Records journeys with the built extension (dist/) in Chromium.
 *   node trial/codegen/record/record.mjs practice|journeys [ids]
 * Writes trial/codegen/recordings/<id>.json: { journey, start, recording: <TestSnapper JSON export>, notes }.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOURNEYS, PRACTICE } from './journeys.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = path.join(ROOT, 'trial/codegen/recordings');
const EXT = path.join(ROOT, 'dist');
const WALL = /captcha|not a robot|verify you are human|unusual traffic|access denied|checking your browser|just a moment\.\.\./i;
const read = (f) => readFileSync(path.join(ROOT, 'src/content', f), 'utf8');
const CHECKER = `${read('selector.js')}\n;${read('locator-checker.js')}`;

const [set = 'practice', ids] = process.argv.slice(2);
const list = (set === 'journeys' ? JOURNEYS : PRACTICE).filter((j) => !ids || ids.split(',').includes(j.id));
mkdirSync(OUT, { recursive: true });

async function recordOne(j) {
  const ctx = await chromium.launchPersistentContext('', {
    headless: false, viewport: { width: 1366, height: 900 }, locale: 'en-US', bypassCSP: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
    const extId = new URL(sw.url()).hostname;
    const page = await ctx.newPage();
    await page.goto(j.url, { waitUntil: 'load', timeout: 60000 });
    await page.waitForTimeout(2500);
    const seen = await page.evaluate(() => `${document.title}\n${document.body.innerText.slice(0, 3000)}`);
    if (WALL.test(seen)) throw new Error(`BLOCKED: ${seen.match(WALL)[0]}`);

    const ctl = await ctx.newPage();
    await ctl.goto(`chrome-extension://${extId}/src/ui/popup/popup.html`);
    await ctl.waitForTimeout(500);
    const send = (m) => ctl.evaluate((x) => new Promise((ok) => chrome.runtime.sendMessage(x, ok)), m);
    const tabId = await ctl.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, page.url());
    const { settings } = await send({ action: 'getSettings' });
    await send({ action: 'saveSettings', settings: { ...settings, captureLocators: true, askFieldNames: false, autoScreenshot: false, captureOnNavigation: false } });
    const title = await page.title();
    const started = await send({ action: 'startRecording', tabId, tabInfo: { url: page.url(), title, width: 1366, height: 900, tabId } });
    if (!started?.success) throw new Error(`startRecording: ${started?.error}`);
    await page.bringToFront();
    await page.waitForTimeout(800);

    const notes = [];
    const steps = async () => (await send({ action: 'getSessionSteps', sessionId: started.sessionId }))?.steps || [];
    const last = async () => (await steps()).reduce((n, s) => Math.max(n, s.sequence || 0), 0);
    const settle = async () => { await page.waitForTimeout(1500); await page.waitForLoadState('load').catch(() => {}); };
    /** Locators of an element nobody clicked, from the product's own checker. */
    const locatorsOf = async (loc) => {
      const h = await loc.elementHandle();
      const f = await h.ownerFrame();
      await f.evaluate((code) => { if (!window.LocatorChecker) (0, eval)(code); }, CHECKER);
      return h.evaluate((el) => new window.LocatorChecker(new window.SelectorEngine()).collect(el, { checkedAt: 'click', budgetMs: 200 }));
    };
    /** The plan's F7 stores each field's kind with the step; 1.1.11 doesn't, so it is noted for every field. */
    const noteField = async (loc) => {
      const f = await loc.evaluate((el) => ({ tag: el.localName, type: el.getAttribute('type') || '' }));
      const s = (await steps()).filter((x) => ['type', 'select', 'check', 'select_radio'].includes(x.action)).at(-1);
      notes.push({ kind: 'field', onStep: s?.sequence, ...f });
    };
    const verify = async (where, sel, on, kind) => {
      const loc = on.locator(sel).first();
      await loc.waitFor({ state: 'visible', timeout: 15000 });
      const got = await loc.evaluate((el) => ({ rendered: (el.innerText ?? el.textContent).replace(/\s+/g, ' ').trim(), source: el.textContent.replace(/\s+/g, ' ').trim(), value: el.localName === 'select' ? el.options[el.selectedIndex]?.text : el.value }));
      notes.push({ kind: 'verify', check: kind, after: await last(), tab: where, expected: kind === 'value' ? got.value : got.rendered, source: got.source, locators: await locatorsOf(loc) });
    };
    const t = {
      wait: (ms) => page.waitForTimeout(ms),
      async click(sel) { await page.locator(sel).first().click({ timeout: 15000 }); await settle(); },
      async type(sel, text, opts = {}) {
        await page.locator(sel).first().click({ timeout: 15000 });
        await page.waitForTimeout(600);
        await page.keyboard.type(text, { delay: 60 });
        await page.waitForTimeout(1300);
        await noteField(page.locator(sel).first());
        if (opts.enter) { await page.keyboard.press('Enter'); await page.waitForTimeout(1500); }
        await settle();
      },
      async typeInFrame(frame, sel, text) {
        await page.frameLocator(frame).locator(sel).click();
        await page.keyboard.type(text, { delay: 40 });
        await page.waitForTimeout(1300);
        await noteField(page.frameLocator(frame).locator(sel));
        await settle();
      },
      // Arrow keys, as a keyboard user does: selectOption() fires script events, which the recorder ignores.
      async select(sel, label) {
        const loc = page.locator(sel).first();
        await loc.waitFor({ state: 'visible', timeout: 15000 });
        const steps = await loc.evaluate((el, want) => { const o = [...el.options].filter((x) => !x.disabled); return o.findIndex((x) => x.text.trim() === want) - o.findIndex((x) => x === el.options[el.selectedIndex]); }, label);
        await loc.focus();
        for (let i = 0; i < Math.abs(steps); i++) { await page.keyboard.press(steps > 0 ? 'ArrowDown' : 'ArrowUp'); await page.waitForTimeout(1000); }
        const now = await loc.evaluate((el) => el.options[el.selectedIndex].text.trim());
        if (now !== label) throw new Error(`select ${sel}: wanted ${label}, got ${now}`);
        await settle();
        await noteField(page.locator(sel).first());
      },
      async drag(a, b) { await page.locator(a).dragTo(page.locator(b)); await settle(); },
      async hover(sel) {
        const loc = page.locator(sel).first();
        notes.push({ kind: 'hover', after: await last(), locators: await locatorsOf(loc) });
        await loc.hover();
        await page.waitForTimeout(500);
      },
      async goto(url) { notes.push({ kind: 'typedAddress', after: await last(), url }); await page.goto(url, { waitUntil: 'load' }); await settle(); },
      async clickWithDialog(sel, answer) {
        const got = page.waitForEvent('dialog', { timeout: 15000 }).then(async (d) => { const r = { type: d.type(), message: d.message() }; await d[answer](); return r; });
        await page.locator(sel).first().click({ timeout: 15000 });
        const d = await got;
        await settle();
        const click = (await steps()).filter((s) => s.action === 'click').at(-1);
        notes.push({ kind: 'dialog', onStep: click?.sequence, answer, ...d });
      },
      async clickOpensTab(sel, inside) {
        const pop = ctx.waitForEvent('page', { timeout: 15000 });
        await page.locator(sel).first().click({ timeout: 15000 });
        const tab = await pop;
        await tab.waitForLoadState('load');
        await page.waitForTimeout(1500);
        const click = (await steps()).filter((s) => s.action === 'click').at(-1);
        notes.push({ kind: 'opensTab', onStep: click?.sequence, url: tab.url() });
        await inside(tab);
        await tab.close();
        notes.push({ kind: 'closeTab', after: await last() });
        await page.bringToFront();
      },
      verifyText: (sel, where, tab) => verify(where === 'popup' ? 'opened' : 'main', sel, tab || page, 'text'),
      verifyVisible: (sel) => verify('main', sel, page, 'visible'),
      verifyValue: (sel) => verify('main', sel, page, 'value'),
      async verifyAddress() { notes.push({ kind: 'verify', check: 'address', after: await last(), tab: 'main', expected: page.url() }); },
    };

    let error = null;
    try { await j.run(t); } catch (e) { error = String(e.message).split('\n').slice(0, 6).join('\n'); }
    await page.screenshot({ path: path.join(OUT, `${j.id}-end.png`) }).catch(() => {});
    const review = ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null);
    await send({ action: 'updateSessionName', sessionId: started.sessionId, sessionName: j.name }).catch(() => null);
    await send({ action: 'stopRecording', tabId });
    await review;
    const exported = await ctl.evaluate(async (id) => {
      const { FSStorageManager } = await import('/src/core/fs-storage.js');
      const { ExportService } = await import('/src/core/export-service.js');
      const storage = new FSStorageManager();
      await storage.init();
      return (await new ExportService(storage).exportSession(id, 'json', () => {})).content;
    }, started.sessionId);
    const recording = JSON.parse(exported);
    writeFileSync(path.join(OUT, `${j.id}.json`), JSON.stringify({ journey: { id: j.id, name: j.name }, start: j.url, viewport: { width: 1366, height: 900 }, locale: 'en-US', recording, notes }, null, 2));
    console.log(`${j.id} ${j.name}: ${recording.steps.length} steps, ${notes.length} notes${error ? `\n  STOPPED: ${error}` : ''}`);
    for (const s of recording.steps) console.log(`  ${s.sequence} ${s.action} ${s.fieldName} = ${s.value ?? ''} | ${s.locators ? (s.locators.items[0] ? `${s.locators.items[0].type} ${s.locators.items[0].value} ${s.locators.items[0].confidence}` : 'NO LOCATOR') : '-'}`);
    return !error;
  } finally { await ctx.close(); }
}

let ok = true;
for (const j of list) {
  try { ok = (await recordOne(j)) && ok; } catch (e) { ok = false; console.log(`${j.id} ${j.name}: ${e.message}`); }
}
process.exit(ok ? 0 : 1);
