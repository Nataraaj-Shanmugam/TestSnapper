/**
 * Journeys with a save folder (BK05, BK07, BK08 in JOURNEYS.md).
 *
 * Chrome's folder picker and its permission question are browser windows no
 * test can press. The picker is answered with a folder in the browser's
 * private file system, and the permission with a set reply; everything after
 * that is the extension's own code writing and reading real files.
 */
const { test, expect } = require('@playwright/test');
const { JourneyKit, PANEL } = require('./helpers/journey-kit');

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

  // The second session is stopped with the panel, with no popup open (see the next test for why).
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

test('BK06 With a save folder, stopping in the popup opens the review page with the steps', async () => {
  test.setTimeout(180_000);
  let popup = await kit.popup('settings');
  if (await popup.locator('#syncFolderName').innerText() === 'No folder linked') {
    await popup.locator('#setStorageFolderBtn').click();
    await expect(popup.locator('#syncFolderName')).toHaveText('.TestSnapper (in My recordings)');
  }
  await popup.close();
  const seen = [];
  const stored = [];
  for (let i = 0; i < 6; i++) {
    const rec = await kit.start(`/bk06-${i}`, '<button type="button">Pay now</button>');
    await rec.target.getByRole('button', { name: 'Pay now' }).click();
    await rec.target.waitForTimeout(400);
    await rec.ctl.close();
    popup = await kit.popup();
    await popup.locator('#stopBtn').click();
    const review = await kit.reviewFor(rec.sessionId, { ready: false });
    const shows = async () => (await kit.sentences(review)).at(-1) || (await review.locator('#message').innerText()) || 'nothing';
    await review.locator('.step-card').first().waitFor({ timeout: 10_000 }).catch(() => {});
    const first = await shows();
    await review.reload();
    await review.waitForTimeout(2_500);
    seen.push([first, await shows()]);
    await review.close();
    await rec.target.close();
    popup = await kit.popup(); // opening the popup finishes any move to the folder that was cut short
    stored.push((await folder(popup))[rec.sessionId]?.steps.at(-1));
    await popup.close();
  }
  console.log(`stopped in the popup with a save folder, [at once, after a reload]: ${JSON.stringify(seen)}; in the folder: ${JSON.stringify(stored)}`);
  expect(stored, 'no recording is lost').toEqual(Array(6).fill('Pay now'));
  expect(seen.map(([first]) => first)).toEqual(Array(6).fill('Click "Pay now"'));
});
