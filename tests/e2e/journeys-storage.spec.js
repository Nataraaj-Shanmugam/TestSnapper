/**
 * Journeys with nearly full storage (SE10, SE11 in JOURNEYS.md). The profile is
 * really filled: 900 MB, then 990 MB of the 1 GB the extension allows itself.
 */
const { test, expect } = require('@playwright/test');
const { JourneyKit, PANEL } = require('./helpers/journey-kit');

const kit = new JourneyKit();
test.beforeAll(() => kit.open());
test.afterAll(() => kit.close());

/** Fill chrome.storage.local up to `mb` megabytes with throwaway keys. */
const fill = (p, mb) => p.evaluate(async (goal) => {
  const chunk = 'x'.repeat(30 * 1024 * 1024);
  for (let i = 0; (await chrome.storage.local.getBytesInUse(null)) / 1048576 < goal; i++) await chrome.storage.local.set({ [`filler_${Date.now()}_${i}`]: chunk });
  return (await chrome.storage.local.getBytesInUse(null)) / 1048576;
}, mb);

const empty = (p) => p.evaluate(async () => {
  const keys = await (chrome.storage.local.getKeys ? chrome.storage.local.getKeys() : chrome.storage.local.get(null).then(Object.keys));
  for (const k of keys.filter((x) => x.startsWith('filler_'))) await chrome.storage.local.remove(k);
});

test('SE10 SE11 A warning above 85%, and a full store pauses the recording and says why', async () => {
  test.setTimeout(300_000);
  let popup = await kit.popup('settings');
  await expect(popup.locator('#storageWarningBanner')).toBeHidden();
  const rec = await kit.start('/se11', '<p><button type="button">Before</button></p><p><button type="button">When full</button></p><p><button type="button">After</button></p>');
  await rec.target.getByRole('button', { name: 'Before' }).click();
  await rec.target.waitForTimeout(500);

  console.log(`filled to ${await fill(rec.ctl, 900)} MB`);
  await popup.close();
  popup = await kit.popup('settings');
  await expect(popup.locator('#storageWarningBanner')).toBeVisible();
  await expect(popup.locator('#storageWarningBanner')).toContainText('Storage is above 85%');

  console.log(`filled to ${await fill(rec.ctl, 990)} MB`);
  await rec.target.waitForTimeout(6_000); // a measurement is reused for 5 seconds
  await rec.target.bringToFront();
  await rec.target.getByRole('button', { name: 'When full' }).click();
  await expect(rec.target.locator(PANEL).locator('#btn-resume')).toBeVisible({ timeout: 15_000 });
  await expect(rec.target.getByText(/storage is full — recording paused/i)).toBeVisible();
  await expect(popup.locator('#message')).toContainText('Storage is full — recording paused');
  await expect(popup.locator('#stateText')).toHaveText('Paused');

  await empty(rec.ctl);
  await rec.target.waitForTimeout(6_000);
  await popup.locator('#tab-recording').click();
  await popup.locator('#resumeBtn').click();
  await expect(popup.locator('#stateText')).toHaveText('Recording');
  await rec.target.bringToFront();
  await rec.target.getByRole('button', { name: 'After' }).click();
  await rec.target.waitForTimeout(800);
  const review = await kit.stop(rec);
  const said = await kit.sentences(review);
  expect(said.slice(0, 2)).toEqual([kit.opens('/se11'), 'Click "Before"']);
  expect(said[said.length - 1]).toBe('Click "After"');
});
