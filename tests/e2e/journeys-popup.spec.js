/**
 * Journeys in the popup: sessions and storage (SE), settings (ST), backup and
 * the save folder (BK). IDs are those in JOURNEYS.md.
 */
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { JourneyKit, PANEL } = require('./helpers/journey-kit');

const kit = new JourneyKit();
test.beforeAll(() => kit.open());
test.afterAll(() => kit.close());
test.beforeEach(async () => {
  await kit.reset();
  const p = await kit.ext('src/ui/popup/popup.html');
  await kit.send(p, { action: 'clearAllSessions' });
  await p.close();
});

const DAY = 86_400_000;

/** A backup file with made-up sessions of the given ages in days, one step each. */
function backupFile(info, sessions) {
  const file = info.outputPath(`backup-${Date.now()}.json`);
  const list = sessions.map(({ name, days }, i) => {
    const sessionId = `5e551011-aaaa-4bbb-8ccc-${String(i + 1).padStart(12, '0')}`;
    return {
      sessionId, sessionName: name, createdAt: new Date(Date.now() - days * DAY).toISOString(), stepCount: 1,
      steps: [{ id: `step-${i}`, sessionId, sequence: 1, action: 'click', fieldName: `Button ${name}`, url: 'http://127.0.0.1/x' }], assets: [],
    };
  });
  fs.writeFileSync(file, JSON.stringify({ meta: { version: 2, sessionCount: list.length }, sessions: list }));
  return file;
}

/** Restore a file through the popup. `answer` is the reply to its question. */
async function restore(popup, file, answer = true) {
  popup.once('dialog', (d) => (answer ? d.accept() : d.dismiss()));
  await popup.locator('#tab-settings').click();
  await popup.locator('#restoreFileInput').setInputFiles(file);
}

async function restored(info, sessions) {
  const popup = await kit.popup('settings');
  await restore(popup, backupFile(info, sessions));
  await expect(popup.locator('#message')).toContainText(`Restored ${sessions.length} session`);
  return popup;
}

/** The sessions the Export tab lists, without their "(n steps)". */
const listed = (popup) => popup.locator('#sessionDropdown option').evaluateAll((os) =>
  os.filter((o) => o.value && !o.hidden).map((o) => o.textContent.replace(/ \(\d+ steps\)$/, '')));

const saved = async (popup) => { await expect(popup.locator('#message')).toContainText(/saved/i); await popup.waitForTimeout(200); };
const stored = async (popup) => (await kit.send(popup, { action: 'getSettings' })).settings;

// ── Sessions ─────────────────────────────────────────────────────────────────

test('SE02 SE03 Searching the sessions, and the summary of the selected one', async ({}, info) => {
  const popup = await restored(info, [{ name: 'Checkout flow', days: 2 }, { name: 'Login flow', days: 1 }, { name: 'Refund', days: 3 }]);
  await popup.locator('#tab-export').click();
  await expect.poll(() => listed(popup)).toEqual(['Login flow', 'Checkout flow', 'Refund']);
  await popup.locator('#sessionSearch').fill('FLOW');
  expect(await listed(popup)).toEqual(['Login flow', 'Checkout flow']);
  await expect(popup.locator('#sessionSearchStatus')).toHaveText('2 of 3 sessions match');
  await popup.locator('#sessionSearch').fill('');
  expect(await listed(popup)).toHaveLength(3);

  await popup.locator('#sessionDropdown').selectOption({ label: 'Checkout flow (1 steps)' });
  const chips = popup.locator('#sessionSummary .session-meta-badge');
  await expect(chips).toHaveCount(3);
  await expect(chips.nth(0)).toHaveText('1 step');
  const day = await popup.evaluate((t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }), Date.now() - 2 * DAY);
  await expect(chips.nth(1)).toHaveText(day);
  await expect(chips.nth(2)).toHaveText(/^\d+ KB$/);
});

test('SE07 Storage used, and the breakdown by session with the largest first', async () => {
  const small = await kit.fourSteps('/se07-small');
  await small.review.locator('#sessionName').fill('Small one');
  await small.review.locator('#sessionName').blur();
  await small.review.waitForTimeout(500);
  const big = await kit.record('/se07-big', '<div style="height:600px;background:repeating-linear-gradient(33deg,#0a7 0 3px,#70a 3px 7px,#fa0 7px 12px)"></div>', async (page) => {
    await page.locator(PANEL).locator('#btn-screenshot').click();
    await page.waitForTimeout(1_500);
  });
  await big.review.locator('#sessionName').fill('Big one');
  await big.review.locator('#sessionName').blur();
  await big.review.waitForTimeout(500);
  const popup = await kit.popup('export');
  await expect(popup.locator('#storageUsageText')).toHaveText(/^\d+\.\d MB used$/);
  await popup.locator('#tab-settings').click();
  await expect(popup.locator('.breakdown-name')).toHaveText(['Big one', 'Small one']);
  await expect(popup.locator('.breakdown-size').first()).toHaveText(/^\d+(\.\d)? (KB|MB)$/);
});

test('SE08 "Clean up > 30 days" deletes only old sessions, after asking', async ({}, info) => {
  const popup = await restored(info, [{ name: 'Old', days: 45 }, { name: 'Recent', days: 5 }]);
  await expect(popup.locator('.breakdown-name')).toHaveCount(2);
  let question = '';
  popup.once('dialog', (d) => { question = d.message(); d.accept(); });
  await popup.locator('#smartCleanupBtn').click();
  await expect(popup.locator('#message')).toContainText('Deleted 1 of 1 old session.');
  expect(question).toContain('Permanently delete 1 session older than 30 days');
  await popup.locator('#tab-export').click();
  await expect.poll(() => listed(popup)).toEqual(['Recent']);
  await popup.locator('#tab-settings').click();
  await popup.locator('#smartCleanupBtn').click();
  await expect(popup.locator('#message')).toContainText('No sessions older than 30 days');
});

test('SE09 With no recordings, the Export tab says so', async () => {
  const popup = await kit.popup('export');
  await expect(popup.locator('#sessionSearchStatus')).toHaveText('No recordings yet. Press Start on the Recording tab to make one.');
  for (const id of ['exportBtn', 'viewStepsBtn', 'deleteSessionBtn']) await expect(popup.locator(`#${id}`)).toBeDisabled();
});

// ── Settings ─────────────────────────────────────────────────────────────────

test('ST04 ST12 The Fast and Documentation profiles, and the navigation switch that follows auto-capture', async () => {
  const popup = await kit.popup('settings');
  const nav = popup.locator('#captureOnNavigation');
  await expect(popup.locator('#settingsProfile')).toHaveValue('custom');
  await expect(nav, 'off limits while auto-capture is off').toBeDisabled();

  await popup.locator('#settingsProfile').selectOption('docs');
  await saved(popup);
  await expect(popup.locator('#autoScreenshot')).toBeChecked();
  await expect(popup.locator('#screenshotSeconds')).toHaveValue('5');
  await expect(nav).toBeEnabled();
  await expect(nav).toBeChecked();
  expect(await stored(popup)).toMatchObject({ autoScreenshot: true, screenshotSeconds: 5, captureOnNavigation: true, includeTimestamp: true });

  await popup.locator('#settingsProfile').selectOption('fast');
  await expect.poll(async () => (await stored(popup)).autoScreenshot).toBe(false);
  await expect(popup.locator('#autoScreenshot')).not.toBeChecked();
  await expect(nav).toBeDisabled();
  await popup.close();

  const again = await kit.popup('settings');
  await expect(again.locator('#settingsProfile')).toHaveValue('fast');
  await again.locator('#autoScreenshot').check();
  await expect(again.locator('#settingsProfile')).toHaveValue('custom');
  await expect(again.locator('#captureOnNavigation')).toBeEnabled();
});

test('ST05 Exporting settings and importing them, saved only on "Save now"', async ({}, info) => {
  const popup = await kit.popup('settings');
  await popup.locator('#maskPersonalData').check();
  await popup.locator('#maxSessions').selectOption('50');
  await saved(popup);
  const [download] = await Promise.all([popup.waitForEvent('download'), popup.locator('#exportSettingsBtn').click()]);
  const file = info.outputPath('settings.json');
  await download.saveAs(file);
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).settings).toMatchObject({ maskPersonalData: true, maxSessions: 50 });

  await popup.locator('#maskPersonalData').uncheck();
  await popup.locator('#maxSessions').selectOption('10');
  await expect.poll(async () => (await stored(popup)).maxSessions).toBe(10);
  await popup.locator('#importSettingsFile').setInputFiles(file);
  await expect(popup.locator('#message')).toContainText('press Save now');
  await expect(popup.locator('#maskPersonalData')).toBeChecked();
  await expect(popup.locator('#maxSessions')).toHaveValue('50');
  await popup.waitForTimeout(1_000);
  expect(await stored(popup), 'not saved yet').toMatchObject({ maskPersonalData: false, maxSessions: 10 });
  await popup.locator('#saveSettingsBtn').click();
  await expect.poll(async () => (await stored(popup)).maxSessions).toBe(50);
  expect((await stored(popup)).maskPersonalData).toBe(true);
});

test('ST06 A wrong settings file is refused', async ({}, info) => {
  const popup = await kit.popup('settings');
  const before = await stored(popup);
  const bad = (name, text) => { const f = info.outputPath(name); fs.writeFileSync(f, text); return f; };
  await popup.locator('#importSettingsFile').setInputFiles(bad('not-json.json', 'hello'));
  await expect(popup.locator('#message')).toContainText("isn't valid JSON");
  await popup.locator('#importSettingsFile').setInputFiles(bad('other.json', '{"colour":"blue","maxSessions":"many"}'));
  await expect(popup.locator('#message')).toContainText("doesn't contain any TestSnapper settings");
  await popup.locator('#saveSettingsBtn').click();
  await saved(popup);
  expect(await stored(popup)).toEqual(before);
});

test('ST07 "Keep recordings after stopping" off discards the recording and says so', async () => {
  const settings = await kit.popup('settings');
  await settings.locator('#autoSave').uncheck();
  await saved(settings);
  await settings.close();
  const rec = await kit.start('/st07', '<button type="button">One</button>');
  await rec.target.getByRole('button', { name: 'One' }).click();
  await rec.target.waitForTimeout(400);
  const popup = await kit.popup();
  await popup.locator('#stopBtn').click();
  await expect(popup.locator('#message')).toContainText('Recording discarded');
  await popup.waitForTimeout(1_000);
  expect(kit.context.pages().some((p) => p.url().includes('review-standalone')), 'no review page').toBe(false);
  const after = await kit.popup('export');
  expect(await listed(after)).toEqual([]);
});

test('ST08 The oldest recordings beyond the limit are deleted, and the popup says so', async ({}, info) => {
  const settings = await restored(info, Array.from({ length: 12 }, (_, i) => ({ name: `Session ${i + 1}`, days: i + 1 }))); // 12 is the oldest
  await settings.locator('#maxSessions').selectOption('10');
  await expect.poll(async () => (await stored(settings)).maxSessions).toBe(10);
  await settings.close();
  const rec = await kit.start('/st08', '<button type="button">One</button>');
  await rec.target.getByRole('button', { name: 'One' }).click();
  await rec.target.waitForTimeout(400);
  const popup = await kit.popup();
  await popup.locator('#stopBtn').click();
  await expect(popup.locator('#message')).toContainText('3 oldest recordings were deleted', { timeout: 5_000 });
  const after = await kit.popup('export');
  const left = await listed(after);
  expect(left).toHaveLength(10);
  expect(left.slice(1)).toEqual(Array.from({ length: 9 }, (_, i) => `Session ${i + 1}`));
});

test('ST09 "Include timestamps" off', async () => {
  const times = async (pathname) => {
    const { review } = await kit.fourSteps(pathname);
    await review.locator('#viewTableBtn').click();
    const cells = await review.locator('#tableContainer tbody tr td:nth-child(7)').allInnerTexts();
    const json = JSON.parse((await kit.exportReview(review, 'json')).toString('utf8'));
    await review.locator('#viewCardsBtn').click();
    return { cells, inFile: json.steps.filter((s) => s.timestamp).length };
  };
  const on = await times('/st09-on');
  expect(on.inFile).toBe(4);
  for (const c of on.cells) expect(c).toMatch(/\d:\d\d/);
  const popup = await kit.popup('settings');
  await popup.locator('#includeTimestamp').uncheck();
  await saved(popup);
  expect(await times('/st09-off')).toEqual({ cells: ['—', '—', '—', '—'], inFile: 0 });
});

test('ST10 "Smart duplicate detection" on and off', async () => {
  const twice = async (pathname) => {
    const { review } = await kit.record(pathname, '<button type="button" oncontextmenu="event.preventDefault()">Row actions</button>', async (page) => {
      for (let i = 0; i < 2; i++) { await page.getByRole('button', { name: 'Row actions' }).click({ button: 'right' }); await page.waitForTimeout(900); }
    });
    return (await kit.sentences(review)).slice(1);
  };
  expect(await twice('/st10-on')).toEqual(['Right-click "Row actions"']);
  const popup = await kit.popup('settings');
  await popup.locator('#smartDedup').uncheck();
  await saved(popup);
  expect(await twice('/st10-off')).toEqual(['Right-click "Row actions"', 'Right-click "Row actions"']);
});

test('ST13 A screenshot interval outside 1 to 60 is refused', async () => {
  const popup = await kit.popup('settings');
  await popup.locator('#autoScreenshot').check();
  await saved(popup);
  await popup.locator('#screenshotSeconds').fill('90');
  await popup.locator('#screenshotSeconds').blur();
  await expect(popup.locator('#message')).toContainText('Screenshot interval must be between 1-60 seconds');
  expect((await stored(popup)).screenshotSeconds).toBe(5);
  await popup.close();
  const again = await kit.popup('settings');
  await expect(again.locator('#screenshotSeconds')).toHaveValue('5');
});

test('ST15 ST17 The keyboard shortcuts list, and switching tabs by keyboard', async () => {
  const popup = await kit.popup();
  await popup.locator('#keyboardShortcutsHelp').click();
  const rows = popup.locator('#message .key-row');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText('Capture screenshot');
  await expect(rows.first().locator('kbd')).toHaveText(/Ctrl\+Shift\+S|⌘⇧S/);
  await popup.locator('#keyboardShortcutsHelp').click();
  await expect(popup.locator('#message')).toBeHidden();

  await popup.locator('#tab-recording').focus();
  await popup.keyboard.press('ArrowRight');
  await expect(popup.locator('#tab-export')).toBeFocused();
  await popup.keyboard.press('Enter');
  await expect(popup.locator('#export-tab')).toBeVisible();
  await expect(popup.locator('#recording-tab')).toBeHidden();
  await popup.keyboard.press('End');
  await expect(popup.locator('#tab-settings')).toBeFocused();
  await popup.keyboard.press('Space');
  await expect(popup.locator('#settings-tab')).toBeVisible();
  await popup.keyboard.press('ArrowRight'); // wraps round
  await expect(popup.locator('#tab-recording')).toBeFocused();
});

// ── Backup ───────────────────────────────────────────────────────────────────

test('BK03 BK04 A file that isn\'t a backup is refused, and saying no to the question changes nothing', async ({}, info) => {
  const popup = await restored(info, [{ name: 'Precious', days: 1 }]);
  const bad = (name, text) => { const f = info.outputPath(name); fs.writeFileSync(f, text); return f; };
  const still = async () => { await popup.locator('#tab-export').click(); await popup.waitForTimeout(300); expect(await listed(popup)).toEqual(['Precious']); };

  await restore(popup, bad('notes.json', 'not json at all'));
  await expect(popup.locator('#message')).toContainText('Error restoring backup');
  await still();
  await restore(popup, bad('other.json', '{"hello":"world"}'));
  await expect(popup.locator('#message')).toContainText('Invalid backup file format');
  await still();
  await restore(popup, backupFile(info, [{ name: 'Replacement', days: 1 }]), false);
  await popup.waitForTimeout(1_000);
  await still();
});
