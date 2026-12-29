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
