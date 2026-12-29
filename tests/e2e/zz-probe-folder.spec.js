/**
 * Journeys with a save folder (BK05, BK07, BK08 in JOURNEYS.md).
 *
 * Chrome's folder picker and its permission question are browser windows no
 * test can press. The picker is answered with a folder in the browser's
 * private file system, and the permission with a set reply; everything after
 * that is the extension's own code writing and reading real files.
 */
const { test, expect } = require('@playwright/test');
const { JourneyKit, PANEL, readable } = require('./helpers/journey-kit');

const kit = new JourneyKit();
test.beforeAll(async () => {
  await kit.open();
  await kit.context.addInitScript(() => {
    if (location.protocol !== 'chrome-extension:') return;
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('My recordings', { create: true });
    const lost = () => localStorage.getItem('test-folder-access') === 'lost';
    const granted = FileSystemHandle.prototype.queryPermission;
    FileSystemHandle.prototype.queryPermission = function (o) { return lost() ? Promise.resolve('prompt') : granted.call(this, o); };
    FileSystemHandle.prototype.requestPermission = () => { localStorage.removeItem('test-folder-access'); return Promise.resolve('granted'); };
  });
});
test.afterAll(() => kit.close());

/** Every session in the save folder: { id: { name, steps } }. */
const folder = (p) => p.evaluate(async () => {
  const out = {};
  const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle('My recordings');
  const root = await parent.getDirectoryHandle('.TestSnapper');
  for await (const [, dir] of root.entries()) {
    if (dir.kind !== 'directory') continue;
    const file = await dir.getFileHandle('session.json').catch(() => null);
    if (!file) continue;
    const { session, steps } = JSON.parse(await (await file.getFile()).text());
    out[session.sessionId] = { name: session.sessionName || '', steps: steps.map((s) => s.fieldName) };
  }
  return out;
});

const NAMES = ['Page Navigation', 'Step two', 'Step three', 'Step four'];

/** Choose the save folder unless an earlier test already has. */
async function useFolder() {
  const popup = await kit.popup('settings');
  if (!(await popup.locator('#syncFolderName').innerText()).startsWith('.TestSnapper')) {
    await popup.locator('#setStorageFolderBtn').click();
    await expect(popup.locator('#syncFolderName')).toHaveText('.TestSnapper (in My recordings)');
  }
  await popup.close();
}

/** Record one click and some pictures, press Stop in the popup, and return the review page that opens, loaded or not. */
async function stopInPopup(pathname, pictures = 0) {
  const rec = await kit.start(pathname, '<button type="button">Pay now</button>');
  await rec.target.getByRole('button', { name: 'Pay now' }).click();
  await rec.target.waitForTimeout(400);
  for (let i = 0; i < pictures; i++) {
    const taken = await kit.send(rec.ctl, { action: 'captureScreenshot' });
    expect(taken?.success, `picture failed: ${taken?.error}`).toBe(true);
    await rec.target.waitForTimeout(700); // Chrome allows two a second
  }
  await rec.ctl.close();
  const popup = await kit.popup();
  await popup.locator('#stopBtn').click();
  const review = await kit.reviewFor(rec.sessionId, { ready: false });
  await review.locator('.step-card').first().waitFor({ timeout: 6_000 }).catch(() => {});
  await rec.target.close();
  return { review, sessionId: rec.sessionId };
}


const say = (id, v) => console.log(`PROBE ${id} ${JSON.stringify(v)}`);
const leftovers = (p, id) => p.evaluate(async (sid) => {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.includes(sid)).map((k) => k.replace(sid, 'ID').replace(/[0-9a-f-]{30,}/g, 'x'));
  return { keys, listed: (all.testsnapper_sessions || []).some((s) => s.sessionId === sid), pending: (all.testsnapper_pending_index || []).includes(sid) };
}, id);

test('F1 popup closed at many moments of the move', async () => {
  test.setTimeout(600_000);
  await useFolder();
  const out = [];
  for (const ms of [0, 5, 10, 15, 20, 25, 30, 40, 50, 65, 80, 100, 130, 170, 220, 300]) {
    const rec = await kit.start(`/f1-${ms}`, '<button type="button">Pay now</button>');
    await rec.target.getByRole('button', { name: 'Pay now' }).click();
    await rec.target.waitForTimeout(300);
    for (let i = 0; i < 2; i++) { await kit.send(rec.ctl, { action: 'captureScreenshot' }); await rec.target.waitForTimeout(700); }
    await rec.ctl.close();
    const popup = await kit.popup();
    await popup.locator('#stopBtn').click();
    const review = await kit.reviewFor(rec.sessionId, { ready: false });
    await review.waitForTimeout(ms);
    await popup.close();
    await review.locator('.step-card').first().waitFor({ timeout: 8_000 }).catch(() => {});
    const cards = await review.locator('.step-card').count();
    const before = await leftovers(review, rec.sessionId);
    const again = await kit.popup();
    await again.waitForTimeout(600);
    const after = await leftovers(again, rec.sessionId);
    await review.reload();
    await review.locator('.step-card').first().waitFor({ timeout: 8_000 }).catch(() => {});
    out.push({ ms, cards, afterReload: await review.locator('.step-card').count(), pics: await review.locator('.step-thumb').count(), before: `${before.keys.length} keys listed=${before.listed} pending=${before.pending}`, after: `${after.keys.length} keys listed=${after.listed} pending=${after.pending}` });
    await again.close(); await review.close(); await rec.target.close();
  }
  for (const o of out) say('F1', o);
});

test('F2 leftovers when the popup closes between "off the list" and "emptied", then the session is deleted', async () => {
  test.setTimeout(120_000);
  await useFolder();
  const rec = await kit.start('/f2', '<button type="button">Pay now</button>');
  await rec.target.getByRole('button', { name: 'Pay now' }).click();
  await rec.target.waitForTimeout(300);
  await kit.send(rec.ctl, { action: 'captureScreenshot' });
  await kit.send(rec.ctl, { action: 'stopRecording' });
  await rec.ctl.close();
  // A popup whose tab dies the moment the pending mark is gone.
  const p = await kit.context.newPage();
  await p.addInitScript(() => {
    const { local } = chrome.storage;
    const set = local.set.bind(local);
    let dead = false;
    const never = new Promise(() => {});
    const remove = local.remove.bind(local);
    local.remove = (...a) => (dead ? never : remove(...a));
    local.set = async (items) => {
      if (dead) return never;
      await set(items);
      if ('testsnapper_pending_index' in items) { dead = true; window.__dead = true; return never; }
    };
  });
  await p.goto(`chrome-extension://${kit.extensionId}/src/ui/popup/popup.html`);
  await p.waitForFunction(() => window.__dead, null, { timeout: 15_000 }).catch(() => say('F2', 'never reached'));
  await p.close();
  const popup = await kit.popup('export');
  say('F2 after the next popup', await leftovers(popup, rec.sessionId));
  popup.on('dialog', (d) => d.accept());
  await popup.locator('#sessionDropdown').selectOption(rec.sessionId);
  await popup.locator('#deleteSessionBtn').click();
  await popup.waitForTimeout(1500);
  say('F2 after deleting the session', { ...(await leftovers(popup, rec.sessionId)), inFolder: rec.sessionId in (await folder(popup)) });
});

test('F3 a page that holds the lock and never lets go', async () => {
  await useFolder();
  const { review, sessionId } = await stopInPopup('/f3');
  await kit.reviewReady(review);
  await review.close();
  const holder = await kit.popup();
  await holder.evaluate(() => { navigator.locks.request('testsnapper-recordings', () => new Promise(() => {})); });
  await holder.waitForTimeout(200);
  const second = await kit.ext(`src/ui/review/review-standalone.html?sessionId=${sessionId}`);
  await second.waitForTimeout(6000);
  say('F3 held', { cards: await second.locator('.step-card').count(), message: await second.locator('#message').innerText() });
  await holder.close();
  await second.waitForTimeout(2000);
  say('F3 holder closed', { cards: await second.locator('.step-card').count() });
});

test('F4 opening a restored session of somebody else puts my name on it', async () => {
  await useFolder();
  const sessionId = '5e551011-aaaa-4bbb-8ccc-0000000000f9';
  const session = { sessionId, sessionName: 'From a colleague', createdAt: '2024-01-02T10:00:00.000Z', stepCount: 1, junk: { deep: ['<img src=x onerror=alert(1)>'] }, incomplete: '<img src=x onerror=alert(1)>',
    steps: [{ id: 'c-1', sessionId, sequence: 1, action: 'click', fieldName: 'Save', url: 'http://127.0.0.1/x' }], assets: [] };
  const popup = await kit.popup('settings');
  popup.on('dialog', (d) => d.accept());
  await popup.evaluate(() => chrome.storage.local.set({ lastAuthor: 'Me Myself' }));
  await popup.locator('#restoreFileInput').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ meta: { version: 2, sessionCount: 1 }, sessions: [session] })) });
  await expect(popup.locator('#message')).toContainText('Restored 1 session');
  const read = () => popup.evaluate(async (id) => {
    const root = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('My recordings')).getDirectoryHandle('.TestSnapper');
    for await (const [, d] of root.entries()) {
      if (d.kind !== 'directory') continue;
      const s = JSON.parse(await (await (await d.getFileHandle('session.json')).getFile()).text()).session;
      if (s.sessionId === id) return s;
    }
    return null;
  }, sessionId);
  say('F4 before opening', await read());
  const review = await kit.review(sessionId);
  await review.waitForTimeout(800);
  say('F4 after only opening', await read());
  await review.close();
});
