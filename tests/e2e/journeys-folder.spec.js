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

test('BK05 BK07 BK08 A save folder takes the existing sessions, follows edits and deletes, and can be re-authorized', async () => {
  test.setTimeout(120_000);
  const first = await kit.fourSteps('/bk-first');
  await first.review.close();

  // BK05: choose the folder; the session recorded before is moved into it.
  let popup = await kit.popup();
  await expect(popup.locator('#storageOnboarding')).toBeVisible();
  await popup.locator('#onboardingPickFolderBtn').click();
  await expect(popup.locator('#message')).toContainText('1 session(s) migrated to My recordings/.TestSnapper');
  await expect(popup.locator('#storageOnboarding')).toBeHidden();
  await popup.locator('#tab-settings').click();
  await expect(popup.locator('#syncFolderName')).toHaveText('.TestSnapper (in My recordings)');
  expect(await folder(popup)).toEqual({ [first.sessionId]: { name: '', steps: NAMES } });
  await popup.locator('#tab-export').click();
  await expect(popup.locator(`#sessionDropdown option[value="${first.sessionId}"]`)).toHaveCount(1);
  await popup.close();

  // BK07: rename on the review page; the popup's next opening brings it to the folder.
  const review = await kit.review(first.sessionId);
  await review.locator('#sessionName').fill('Renamed in the folder');
  await review.locator('#sessionName').blur();
  await review.waitForTimeout(500);
  popup = await kit.popup();
  await expect.poll(async () => (await folder(popup))[first.sessionId]?.name).toBe('Renamed in the folder');
  await popup.close();
  // From here on the session lives in the folder only, and edits are written there at once.
  await review.reload();
  await kit.reviewReady(review);
  await review.locator('.step-card').nth(1).locator('.delete-btn').click();
  await expect(review.locator('.step-card')).toHaveCount(3);
  await expect.poll(async () => (await folder(review))[first.sessionId]?.steps).toEqual(['Page Navigation', 'Step three', 'Step four']);
  await review.reload();
  await kit.reviewReady(review);
  await expect(review.locator('#sessionName')).toHaveValue('Renamed in the folder');
  await expect(review.locator('.step-card')).toHaveCount(3);
  await review.close();

  // The second session is stopped with the panel, with no popup open.
  const second = await kit.start('/bk-second', '<button type="button">Only step</button>');
  await second.target.getByRole('button', { name: 'Only step' }).click();
  await second.target.waitForTimeout(400);
  await second.ctl.close();
  await second.target.locator(PANEL).locator('#btn-stop').click();
  await (await kit.reviewFor(second.sessionId)).close();
  popup = await kit.popup('export'); // opening the popup moves the new recording into the folder
  await expect.poll(async () => Object.keys(await folder(popup)).sort()).toEqual([first.sessionId, second.sessionId].sort());
  popup.on('dialog', (d) => d.accept());
  await popup.locator('#sessionDropdown').selectOption(second.sessionId);
  await popup.locator('#deleteSessionBtn').click();
  await expect.poll(async () => Object.keys(await folder(popup))).toEqual([first.sessionId]);
  await popup.close();

  // BK08: Chrome has withdrawn the folder permission.
  popup = await kit.popup();
  await popup.evaluate(() => localStorage.setItem('test-folder-access', 'lost'));
  await popup.close();
  popup = await kit.popup('export');
  await expect(popup.locator('#storageReauthBanner')).toContainText('Folder access lost');
  await expect(popup.locator('#sessionDropdown')).toContainText('Re-authorize to view sessions');
  await expect(popup.locator('#exportBtn')).toBeDisabled();
  await popup.locator('#onboardingReauthBtn').click();
  await expect(popup.locator('#message')).toContainText('Folder access restored');
  await expect(popup.locator('#storageReauthBanner')).toBeHidden();
  await expect(popup.locator(`#sessionDropdown option[value="${first.sessionId}"]`)).toContainText('Renamed in the folder (3 steps)');
});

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

test('BK06 With a save folder, a recording stopped in the popup is in the folder and opens from "View steps"', async () => {
  await useFolder();
  const { review, sessionId } = await stopInPopup('/bk06-safe');
  await review.close();
  const popup = await kit.popup('export');
  await expect.poll(async () => (await folder(popup))[sessionId]?.steps).toEqual(['Page Navigation', 'Pay now']);
  await popup.locator('#sessionDropdown').selectOption(sessionId);
  await popup.locator('#viewStepsBtn').click();
  const again = await kit.reviewFor(sessionId);
  expect(await kit.sentences(again)).toEqual([kit.opens('/bk06-safe'), 'Click "Pay now"']);
  await again.close();
});

test('BK06 With a save folder, the review page that opens on Stop in the popup shows the steps', async () => {
  test.setTimeout(120_000);
  await useFolder();
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const { review } = await stopInPopup(`/bk06-${i}`);
    seen.push((await kit.sentences(review)).at(-1) || await review.locator('#message').innerText());
    await review.close();
  }
  console.log(`stopped in the popup with a save folder: ${JSON.stringify(seen)}`);
  expect(seen).toEqual(Array(4).fill('Click "Pay now"'));
});

test('BK06 With a save folder, a recording with pictures stopped in the popup opens with all of them', async () => {
  test.setTimeout(120_000);
  await useFolder();
  for (let i = 0; i < 2; i++) { // pictures make the move to the folder take longer
    const { review } = await stopInPopup(`/bk06-pictures-${i}`, 4);
    await expect(review.locator('.step-card'), `try ${i + 1}`).toHaveCount(6);
    await expect(review.locator('.step-thumb'), `try ${i + 1}`).toHaveCount(4);
    await review.close();
  }
});

test('BK06 With a save folder, an edit made as soon as the review page opens is kept', async () => {
  test.setTimeout(120_000);
  await useFolder();
  for (let i = 0; i < 3; i++) {
    const { review, sessionId } = await stopInPopup(`/bk06-edit-${i}`);
    await kit.reviewReady(review);
    await review.locator('.step-card').nth(1).getByRole('button', { name: 'Pass', exact: true }).click();
    await expect(review.locator('#sessionResult')).toHaveText('1 passed, 0 failed, 1 not checked');
    await review.waitForTimeout(500);
    await (await kit.popup()).close(); // anything still waiting is moved to the folder now
    await review.reload();
    await kit.reviewReady(review);
    await expect(review.locator('#sessionResult'), `try ${i + 1}`).toHaveText('1 passed, 0 failed, 1 not checked');
    expect((await folder(review))[sessionId].steps).toEqual(['Page Navigation', 'Pay now']);
    await review.close();
  }
});

const REPORT = {
  sessionAuthor: 'Asha Tester', sessionTestCaseId: 'TC-142', sessionBuild: '2.4.1 (build 318)',
  sessionTestEnvironment: 'Staging', sessionTicket: 'QA-2281',
};
const reportShows = async (review) => {
  for (const [id, v] of Object.entries(REPORT)) await expect(review.locator(`#${id}`)).toHaveValue(v);
};
async function fillReport(review) {
  for (const [id, v] of Object.entries(REPORT)) {
    await review.locator(`#${id}`).fill(v);
    await review.locator(`#${id}`).blur();
  }
  await review.waitForTimeout(800);
}

/** Rewrite a session's file in the save folder as 1.1.10 wrote it: these fields and no others. */
const asSavedBefore = (p, id) => p.evaluate(async (sessionId) => {
  const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle('My recordings');
  const root = await parent.getDirectoryHandle('.TestSnapper');
  for await (const [, dir] of root.entries()) {
    if (dir.kind !== 'directory') continue;
    const file = await dir.getFileHandle('session.json');
    const data = JSON.parse(await (await file.getFile()).text());
    if (data.session.sessionId !== sessionId) continue;
    const kept = ['sessionId', 'sessionName', 'createdAt', 'lastModified', 'env', 'stepCount', 'author', 'startTime', 'endTime'];
    data.session = Object.fromEntries(kept.filter((k) => k in data.session).map((k) => [k, data.session[k]]));
    const out = await file.createWritable();
    await out.write(JSON.stringify(data));
    await out.close();
    return true;
  }
  return false;
}, id);

test('BK06 RV04 With a save folder, the report details are saved, survive later edits and are in every export', async () => {
  test.setTimeout(120_000);
  await useFolder();
  const { review, sessionId } = await stopInPopup('/bk06-report');
  await kit.reviewReady(review);
  await fillReport(review);
  await review.reload();
  await kit.reviewReady(review);
  await reportShows(review);
  await review.locator('#sessionName').fill('Report in the folder');
  await review.locator('#sessionName').blur();
  await review.locator('.step-card').nth(1).getByRole('button', { name: 'Pass', exact: true }).click();
  await review.locator('.step-card').nth(0).locator('.delete-btn').click();
  await expect(review.locator('.step-card')).toHaveCount(1);
  await review.waitForTimeout(500);
  await (await kit.popup()).close();
  await review.reload();
  await kit.reviewReady(review);
  await reportShows(review);
  for (const [format, text] of Object.entries(await kit.exportAll(review))) {
    for (const v of Object.values(REPORT)) expect(text, format).toContain(v);
  }
  // The popup exports the folder's copy itself.
  const popup = await kit.popup('export');
  await popup.locator('#sessionDropdown').selectOption(sessionId);
  await popup.locator('#moreFormats summary').click();
  await popup.locator('.format-row', { hasText: 'Markdown' }).click();
  await expect(popup.locator('input[name="format"][value="markdown"]')).toBeChecked();
  const bytes = await kit.savedFile(popup, () => popup.locator('#exportBtn').click());
  for (const v of Object.values(REPORT)) expect(readable('markdown', bytes), 'from the popup').toContain(v);
  await popup.close();
  await review.close();
});

test('BK06 A session an older version saved in the folder without report details opens, and takes them', async () => {
  await useFolder();
  const { review, sessionId } = await stopInPopup('/bk06-older');
  await kit.reviewReady(review);
  expect(await asSavedBefore(review, sessionId)).toBe(true);
  await review.reload();
  await kit.reviewReady(review);
  expect(await kit.sentences(review)).toEqual([kit.opens('/bk06-older'), 'Click "Pay now"']);
  await expect(review.locator('#sessionTestCaseId')).toHaveValue('');
  await fillReport(review);
  await review.reload();
  await kit.reviewReady(review);
  await reportShows(review);
  expect(await kit.sentences(review)).toEqual([kit.opens('/bk06-older'), 'Click "Pay now"']);
  await review.close();
});

test('BK06 RC24 With a save folder, a recording that ended unexpectedly still says so', async () => {
  await useFolder();
  const sessionId = '5e551011-aaaa-4bbb-8ccc-0000000000f7';
  const session = {
    sessionId, sessionName: 'Cut short', createdAt: new Date().toISOString(), incomplete: true, testCaseId: 'TC-7', stepCount: 1,
    steps: [{ id: 'cut-1', sessionId, sequence: 1, action: 'click', fieldName: 'Save', url: 'http://127.0.0.1/x' }], assets: [],
  };
  let popup = await kit.popup('settings');
  popup.on('dialog', (d) => d.accept());
  await popup.locator('#restoreFileInput').setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ meta: { version: 2, sessionCount: 1 }, sessions: [session] })),
  });
  await expect(popup.locator('#message')).toContainText('Restored 1 session');
  await popup.close();
  const review = await kit.review(sessionId);
  await expect(review.locator('#message')).toContainText('ended unexpectedly');
  await expect(review.locator('#sessionTestCaseId')).toHaveValue('TC-7');
  await review.locator('.step-card').first().getByRole('button', { name: 'Pass', exact: true }).click();
  await review.locator('#sessionTicket').fill('QA-7');
  await review.locator('#sessionTicket').blur();
  await review.waitForTimeout(500);
  await review.reload();
  await kit.reviewReady(review);
  await expect(review.locator('#message')).toContainText('ended unexpectedly');
  await review.close();
  popup = await kit.popup('export');
  await popup.locator('#sessionDropdown').selectOption(sessionId);
  await expect(popup.locator('#sessionSummary')).toContainText('Ended unexpectedly');
  await popup.close();
});

// ── A frame whose address is its own content ─────────────────────────────────

const CONTENT = '<p>Your key: zq81-key</p><input type="password" value="zq81-pw"><button type="button">Ok</button>';
const ADDRESSES = [`data:text/html,${CONTENT}`, `data:text/html;base64,${Buffer.from(CONTENT).toString('base64')}`, `DATA:text/html,${encodeURIComponent(CONTENT)}`];
const LEAK = new RegExp(`zq81|Your.{1,3}key|${Buffer.from(CONTENT).toString('base64').slice(0, 24)}`);
const OLD_ID = '5e551011-aaaa-4bbb-8ccc-0000000000da';
/** A session as a version before this fix recorded it. */
const oldSession = () => ({
  sessionId: OLD_ID, sessionName: 'Before the fix', createdAt: new Date().toISOString(), stepCount: 5, env: { url: ADDRESSES[0], title: 'Page' },
  steps: [
    { id: 'old-0', action: 'navigate', fieldName: 'Page Navigation', url: 'http://127.0.0.1/x?page=2', value: 'http://127.0.0.1/x?page=2' },
    ...ADDRESSES.map((url, i) => ({ id: `old-${i + 1}`, action: 'click', fieldName: `Ok ${i + 1}`, url })),
    { id: 'old-4', action: 'navigate', fieldName: 'Page Navigation', url: ADDRESSES[1], value: ADDRESSES[1] },
  ].map((step, i) => ({ ...step, sessionId: OLD_ID, sequence: i + 1 })),
  assets: [],
});
const URLS = ['http://127.0.0.1/x?page=2', ...Array(4).fill('data:text/html')];

/** The text of every session.json and of the list in the save folder. */
const folderText = (p) => p.evaluate(async () => {
  const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle('My recordings');
  const read = async (dir) => {
    let out = '';
    for await (const [name, entry] of dir.entries()) out += entry.kind === 'directory' ? await read(entry) : name.endsWith('.json') ? await (await entry.getFile()).text() : '';
    return out;
  };
  return read(await parent.getDirectoryHandle('.TestSnapper'));
});
async function backup(popup, info) {
  await popup.locator('#tab-settings').click();
  const [download] = await Promise.all([popup.waitForEvent('download'), popup.locator('#backupAllBtn').click()]);
  const file = info.outputPath(`backup-${Date.now()}.json`);
  await download.saveAs(file);
  return { file, text: require('fs').readFileSync(file, 'utf8') };
}
const restoreFile = async (popup, file) => {
  await popup.locator('#tab-settings').click();
  await popup.evaluate(() => { document.getElementById('message').textContent = ''; });
  await popup.locator('#restoreFileInput').setInputFiles(file);
  await expect(popup.locator('#message')).toContainText('Restored');
};
const asFile = (session) => ({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ meta: { version: 2, sessionCount: 1 }, sessions: [session] })) });

test('Not in the list: the content of a data: frame is not in the save folder, a backup or what is restored from one', async ({}, info) => {
  test.setTimeout(120_000);
  await useFolder();
  const url = kit.serve('/data-folder', `<iframe style="width:500px;height:120px" src="${ADDRESSES[0].replaceAll('"', '&quot;')}"></iframe>`);
  const { review, sessionId } = await kit.record('/before-folder', `<a href="${url}">Go on</a>`, async (page) => {
    await page.getByRole('link').click();
    await page.waitForURL(url);
    await page.waitForTimeout(600);
    await page.frameLocator('iframe').getByRole('button', { name: 'Ok' }).click();
    await page.waitForTimeout(500);
  });
  await review.close();
  const popup = await kit.popup('export');
  popup.on('dialog', (d) => d.accept());
  await expect.poll(async () => (await folder(popup))[sessionId]?.steps.at(-1)).toBe('Ok');
  expect(await folderText(popup)).toContain('"url":"data:text/html"');
  expect(await folderText(popup)).not.toMatch(LEAK);
  const made = await backup(popup, info);
  expect(made.text).toContain('data:text/html');
  expect(made.text).not.toMatch(LEAK);
  await restoreFile(popup, made.file);
  expect(await folderText(popup)).not.toMatch(LEAK);

  // A backup from before the fix, restored into the folder.
  await restoreFile(popup, asFile(oldSession()));
  expect((await folder(popup))[OLD_ID].steps).toHaveLength(5);
  expect(await folderText(popup)).not.toMatch(LEAK);
  await popup.close();
  const again = await kit.review(OLD_ID);
  for (const [format, text] of Object.entries(await kit.exportAll(again))) expect(text, format).not.toMatch(LEAK);
  await again.close();
});

test('Not in the list: a session recorded before the fix loses the content of a data: frame when it is exported, backed up or moved to a folder', async ({}, info) => {
  test.setTimeout(120_000);
  const fresh = new JourneyKit(); // no save folder yet
  await fresh.open();
  try {
    await fresh.context.addInitScript(() => {
      if (location.protocol === 'chrome-extension:') window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('My recordings', { create: true });
    });
    let popup = await fresh.popup('settings');
    popup.on('dialog', (d) => d.accept());
    // Restored in Chrome's own storage.
    await restoreFile(popup, asFile(oldSession()));
    const urls = async () => (await fresh.steps(OLD_ID)).map((s) => s.url);
    expect(await urls()).toEqual(URLS);
    // And as the older version left it there.
    await popup.evaluate(async ([id, { steps, assets, ...session }]) => {
      const { testsnapper_sessions: list } = await chrome.storage.local.get('testsnapper_sessions');
      await chrome.storage.local.set({ testsnapper_sessions: list.map((s) => (s.sessionId === id ? { ...s, ...session } : s)), [`testsnapper_steps_${id}`]: `PLAIN::${JSON.stringify(steps)}` });
    }, [OLD_ID, oldSession()]);
    await fresh.context.serviceWorkers()[0].evaluate(() => chrome.storage.local.get(null)).then((all) => expect(JSON.stringify(all), 'the content is there to begin with').toMatch(LEAK));
    await popup.reload();
    await expect(popup.locator('#versionFooter')).toContainText(/v\d/);
    const review = await fresh.review(OLD_ID);
    for (const [format, text] of Object.entries(await fresh.exportAll(review))) {
      expect(text, format).not.toMatch(LEAK);
      expect(text, format).toContain('127.0.0.1/x?page=2');
    }
    await review.close();
    const made = await backup(popup, info);
    expect(made.text).toContain('Before the fix');
    expect(made.text).not.toMatch(LEAK);
    await popup.locator('#setStorageFolderBtn').click();
    await expect(popup.locator('#syncFolderName')).toHaveText('.TestSnapper (in My recordings)');
    await expect.poll(async () => (await folder(popup))[OLD_ID]?.steps.length).toBe(5);
    expect(await folderText(popup)).not.toMatch(LEAK);
  } finally {
    await fresh.close();
  }
});
