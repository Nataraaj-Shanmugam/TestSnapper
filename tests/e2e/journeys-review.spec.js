/**
 * Journeys on the review page (RV), screenshots (SH) and privacy (PR).
 * IDs are those in JOURNEYS.md.
 */
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { JourneyKit, PANEL, readable } = require('./helpers/journey-kit');

const kit = new JourneyKit();
test.beforeAll(() => kit.open());
test.afterAll(() => kit.close());
test.beforeEach(() => kit.reset());

const card = (review, n) => review.locator('.step-card').nth(n - 1);

async function reload(review) {
  await review.reload();
  await kit.reviewReady(review);
}

// ── Session details ──────────────────────────────────────────────────────────

test('RV04 RV06 Report details and times are saved', async () => {
  const { review } = await kit.fourSteps('/rv04');
  const values = {
    sessionAuthor: 'Asha Tester', sessionTestCaseId: 'TC-142', sessionBuild: '2.4.1 (build 318)',
    sessionTestEnvironment: 'Staging', sessionTicket: 'QA-2281',
    sessionStartTime: '2026-03-04T09:15', sessionEndTime: '2026-03-04T10:45',
  };
  for (const [id, v] of Object.entries(values)) {
    await review.locator(`#${id}`).fill(v);
    await review.locator(`#${id}`).blur();
  }
  await review.waitForTimeout(800);
  await reload(review);
  for (const [id, v] of Object.entries(values)) await expect(review.locator(`#${id}`)).toHaveValue(v);
});

test('RV05 The last author is filled in for the next session and goes into its export', async () => {
  const first = await kit.fourSteps('/rv05-a');
  await first.review.locator('#sessionAuthor').fill('Asha Tester');
  await first.review.locator('#sessionAuthor').blur();
  await first.review.waitForTimeout(600);
  await first.review.close();
  const second = await kit.fourSteps('/rv05-b');
  await expect(second.review.locator('#sessionAuthor')).toHaveValue('Asha Tester');
  // What the page shows as the author is what the file should say.
  expect(readable('markdown', await kit.exportReview(second.review, 'markdown'))).toContain('Author:** Asha Tester');
});

test('RV05 Opening a session without an author leaves it without one', async ({}, info) => {
  const author = (review) => review.locator('#sessionAuthor');
  const exported = async (review) => readable('markdown', await kit.exportReview(review, 'markdown'));
  // A colleague's session, from their backup file.
  const colleague = '5e551011-aaaa-4bbb-8ccc-000000000001';
  const file = info.outputPath('from-a-colleague.json');
  fs.writeFileSync(file, JSON.stringify({ meta: { version: 2, sessionCount: 1 }, sessions: [{
    sessionId: colleague, sessionName: 'From a colleague', createdAt: '2026-12-01T10:00:00.000Z', stepCount: 1, assets: [],
    steps: [{ id: 'step-0', sessionId: colleague, sequence: 1, action: 'click', fieldName: 'Save', url: 'http://127.0.0.1/x' }],
  }] }));
  const popup = await kit.popup('settings');
  popup.once('dialog', (d) => d.accept());
  await popup.locator('#restoreFileInput').setInputFiles(file);
  await expect(popup.locator('#message')).toContainText('Restored 1 session');

  const older = await kit.fourSteps('/rv05-older'); // recorded before any author was known
  await older.review.close();
  const blank = await kit.fourSteps('/rv05-blank');
  await author(blank.review).fill('Asha Tester');
  await author(blank.review).blur();
  await author(blank.review).fill('');
  await author(blank.review).blur();
  await blank.review.waitForTimeout(600);
  await blank.review.close();
  const named = await kit.fourSteps('/rv05-named');
  await author(named.review).fill('Asha Tester');
  await author(named.review).blur();
  await named.review.waitForTimeout(600);
  await named.review.close();

  for (const id of [older.sessionId, blank.sessionId, colleague]) {
    const review = await kit.review(id);
    await expect(author(review), id).toHaveValue('');
    await expect(review.locator('#lastAuthor option'), 'the last author is offered').toHaveAttribute('value', 'Asha Tester');
    await author(review).click(); // passing through the box changes nothing either
    await author(review).blur();
    await review.waitForTimeout(400);
    expect(await exported(review)).not.toContain('Asha');
    await reload(review);
    await expect(author(review), id).toHaveValue('');
    expect((await kit.send(review, { action: 'getSession', sessionId: id })).session.author || '', 'stored').toBe('');
    await review.close();
  }
  // And the next recording still gets it.
  const next = await kit.fourSteps('/rv05-next');
  await expect(author(next.review)).toHaveValue('Asha Tester');
  expect(await exported(next.review)).toContain('Author:** Asha Tester');
});

// ── Editing steps ────────────────────────────────────────────────────────────

test('RV07 Editing a step\'s description', async () => {
  const { review, said } = await kit.fourSteps('/rv07');
  await card(review, 2).locator('.step-description-area').fill('Open the order list');
  await card(review, 2).locator('.step-description-area').blur();
  await expect(review.locator('#message')).toContainText('Step updated');
  await reload(review);
  expect(await kit.sentences(review)).toEqual([said[0], 'Open the order list', said[2], said[3]]);
});

test('RV08 Pass and Fail with an actual result, and the summary', async () => {
  const { review } = await kit.fourSteps('/rv08');
  await expect(review.locator('#sessionResult')).toHaveText('Not checked');
  const press = (n, name) => card(review, n).getByRole('button', { name, exact: true }).click();
  await press(1, 'Pass');
  await press(2, 'Fail');
  await card(review, 2).locator('.step-actual').fill('The list stayed empty');
  await card(review, 2).locator('.step-actual').press('Enter');
  await expect(review.locator('#sessionResult')).toHaveText('1 passed, 1 failed, 2 not checked');
  await review.waitForTimeout(500);
  await reload(review);
  await expect(review.locator('#sessionResult')).toHaveText('1 passed, 1 failed, 2 not checked');
  await expect(card(review, 1).locator('[data-verdict="pass"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(review, 2).locator('.step-actual')).toHaveValue('The list stayed empty');
  await expect(card(review, 3).locator('[aria-pressed="true"]')).toHaveCount(0);
});

test('RV08 Pressing Pass again clears it for good', async () => {
  const { review } = await kit.fourSteps('/rv08b');
  const pass = card(review, 1).getByRole('button', { name: 'Pass', exact: true });
  await pass.click();
  await expect(review.locator('#sessionResult')).toHaveText('1 passed, 0 failed, 3 not checked');
  await pass.click();
  await expect(review.locator('#sessionResult')).toHaveText('Not checked');
  await review.waitForTimeout(500);
  const file = readable('markdown', await kit.exportReview(review, 'markdown'));
  await reload(review);
  console.log(`after clearing Pass: export says ${file.match(/PASS\w*/)?.[0] || 'nothing'}, page says "${await review.locator('#sessionResult').innerText()}"`);
  expect.soft(file, 'the export').not.toContain('PASS');
  await expect(review.locator('#sessionResult'), 'the page after a reload').toHaveText('Not checked');
});

/** A session with "Send" clicked and an unnamed field answered with "Name later" (step 3). */
const withUnnamedField = (pathname) => kit.record(pathname, '<p><button type="button">Send</button></p><input>', async (page) => {
  await page.getByRole('button', { name: 'Send' }).click();
  await page.locator('input').click();
  await page.keyboard.type('blue', { delay: 12 });
  await page.getByRole('button', { name: 'Name later' }).click({ timeout: 8_000 });
  await page.waitForTimeout(800);
});

/** Name step 3's field in the table, and go back to the cards. */
async function nameField(review) {
  await review.locator('#viewTableBtn').click();
  const cell = review.locator('#tableContainer tbody tr').nth(2).locator('[data-field="fieldName"]');
  await cell.fill('Colour');
  await cell.press('Enter');
  await review.waitForTimeout(500);
  await review.locator('#viewCardsBtn').click();
}

test('RV11 Filtering by "Failed steps" and "Needs a name", and Clear', async () => {
  const { review } = await withUnnamedField('/rv11');
  await card(review, 2).getByRole('button', { name: 'Fail', exact: true }).click();
  await review.waitForTimeout(400);
  await review.locator('#actionFilter').selectOption('failed');
  expect(await kit.sentences(review)).toEqual(['Click "Send"']);
  await expect(review.locator('#stepResultsSummary')).toHaveText('Showing 1 of 3 steps');
  await review.locator('#actionFilter').selectOption('needs-name');
  expect(await kit.sentences(review)).toEqual(['Type "blue" in Unnamed field']);
  await review.locator('#clearFiltersBtn').click();
  await expect(review.locator('#actionFilter')).toHaveValue('all');
  expect(await kit.sentences(review)).toHaveLength(3);
});

test('RV19 Naming a "Needs a name" step', async () => {
  const { review } = await withUnnamedField('/rv19');
  await expect(card(review, 3)).toContainText('Needs a name');
  await nameField(review);
  expect((await kit.sentences(review))[2]).toBe('Type "blue" in Colour');
  await expect(review.locator('.step-needs-name')).toHaveCount(0);
  await review.locator('#actionFilter').selectOption('needs-name');
  await expect(review.locator('#noResultsMsg')).toBeVisible();
  await reload(review);
  expect((await kit.sentences(review))[2], 'the name is saved').toBe('Type "blue" in Colour');
});

test('RV19 A step that was marked Pass and then named no longer asks for a name after a reload', async () => {
  const { review } = await withUnnamedField('/rv19b');
  await card(review, 3).getByRole('button', { name: 'Pass', exact: true }).click();
  await review.waitForTimeout(400);
  await nameField(review);
  await reload(review);
  await expect(review.locator('.step-needs-name')).toHaveCount(0);
});

test('RV12 Deleting a step, then Undo by link, button and Ctrl+Z', async () => {
  const { review, said } = await kit.fourSteps('/rv12');
  const removeSecond = async () => {
    await card(review, 2).locator('.delete-btn').click();
    await expect(review.locator('.step-card')).toHaveCount(3);
    expect(await kit.sentences(review)).toEqual([said[0], said[2], said[3]]);
    expect(await kit.numbers(review)).toEqual(['1', '2', '3']);
    await expect(review.locator('#sessionStepCount')).toHaveText('3');
  };
  const undos = {
    'the Undo link': () => review.locator('#message .link-button').click(),
    'the Undo button': () => review.locator('#undoBtn').click(),
    'Ctrl+Z': async () => { await review.locator('#stepsContainer').click({ position: { x: 2, y: 2 } }); await review.keyboard.press('ControlOrMeta+z'); },
  };
  for (const [how, undo] of Object.entries(undos)) {
    await removeSecond();
    await undo();
    await expect(review.locator('.step-card'), how).toHaveCount(4);
    expect(await kit.sentences(review), how).toEqual(said);
    expect(await kit.numbers(review), how).toEqual(['1', '2', '3', '4']);
  }
  await review.waitForTimeout(300);
  await reload(review);
  expect(await kit.sentences(review), 'saved').toEqual(said);
});

test('RV13 Deleting several selected steps', async () => {
  const { review, said } = await kit.fourSteps('/rv13');
  review.on('dialog', (d) => d.accept());
  await card(review, 1).locator('.step-checkbox').check();
  await card(review, 3).locator('.step-checkbox').check();
  await review.locator('#bulkDeleteBtn').click();
  await expect(review.locator('#message')).toContainText('Selected steps deleted');
  expect(await kit.sentences(review)).toEqual([said[1], said[3]]);
  expect(await kit.numbers(review)).toEqual(['1', '2']);
  await reload(review);
  expect(await kit.sentences(review)).toEqual([said[1], said[3]]);
});

test('RV13 After a bulk delete nothing is selected, so "Delete selection" is off again', async () => {
  const { review } = await kit.fourSteps('/rv13b');
  review.on('dialog', (d) => d.accept());
  await card(review, 1).locator('.step-checkbox').check();
  await review.locator('#bulkDeleteBtn').click();
  await expect(review.locator('.step-card')).toHaveCount(3);
  await expect(review.locator('.step-checkbox:checked')).toHaveCount(0);
  await expect(review.locator('#bulkDeleteBtn')).toBeDisabled();
});

/** A solid red PNG, made in the page. */
async function redPicture(p) {
  const b64 = await p.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 320; c.height = 200;
    const g = c.getContext('2d');
    g.fillStyle = '#ff0000';
    g.fillRect(0, 0, 320, 200);
    return c.toDataURL('image/png').split(',')[1];
  });
  return { name: 'red.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

test('RV14 RV15 Adding a step at the end, and one in the middle with a picture', async () => {
  const { review, said } = await kit.fourSteps('/rv14');
  await review.locator('#addStepAtEndBtn').click();
  await review.locator('#confirmAddStep').click();
  await expect(review.locator('#message')).toContainText('Please enter a step description');
  await review.locator('#newStepDescription').fill('Check the confirmation email');
  await review.locator('#newStepAction').selectOption('custom');
  await review.locator('#confirmAddStep').click();
  await expect(review.locator('#message')).toContainText('Step added');
  await expect(review.locator('#addStepModal')).toBeHidden();

  await card(review, 2).hover();
  await review.getByRole('button', { name: 'Add step before step 2' }).click();
  await review.locator('#newStepDescription').fill('Look at the red banner');
  await review.locator('#screenshotInput').setInputFiles(await redPicture(review));
  await expect(review.locator('#screenshotPreview')).toBeVisible();
  await review.locator('#confirmAddStep').click();
  await expect(review.locator('.step-card')).toHaveCount(6);

  await reload(review);
  expect(await kit.sentences(review)).toEqual([said[0], 'Look at the red banner', said[1], said[2], said[3], 'Check the confirmation email']);
  expect(await kit.numbers(review)).toEqual(['1', '2', '3', '4', '5', '6']);
  await expect(review.locator('.step-thumb')).toHaveCount(1);
  const size = await card(review, 2).locator('.step-thumb img').evaluate(async (img) => { await img.decode(); return [img.naturalWidth, img.naturalHeight]; });
  expect(size).toEqual([320, 200]);
});

test('RV16 Reordering with the arrow buttons and arrow keys', async () => {
  const { review, said } = await kit.fourSteps('/rv16');
  await card(review, 1).getByRole('button', { name: 'Move step 1 down' }).click();
  await expect(review.locator('#message')).toContainText('Step moved to position 2 of 4');
  expect(await kit.sentences(review)).toEqual([said[1], said[0], said[2], said[3]]);
  await card(review, 4).locator('.step-handle').focus();
  await review.keyboard.press('ArrowUp');
  await expect(review.locator('#message')).toContainText('Step moved to position 3 of 4');
  const expected = [said[1], said[0], said[3], said[2]];
  expect(await kit.sentences(review)).toEqual(expected);
  expect(await kit.numbers(review)).toEqual(['1', '2', '3', '4']);
  await reload(review);
  expect(await kit.sentences(review)).toEqual(expected);
});

test('RV17 Reordering by dragging', async () => {
  const { review, said } = await kit.fourSteps('/rv17');
  const target = card(review, 3);
  const { height } = await target.boundingBox();
  await card(review, 1).locator('.step-handle').hover();
  await review.mouse.down();
  await card(review, 2).hover({ position: { x: 120, y: 10 } });
  await target.hover({ position: { x: 120, y: height - 6 } });
  await target.hover({ position: { x: 125, y: height - 5 } });
  await review.mouse.up();
  const expected = [said[1], said[2], said[0], said[3]];
  await expect.poll(() => kit.sentences(review)).toEqual(expected);
  expect(await kit.numbers(review)).toEqual(['1', '2', '3', '4']);
  await review.waitForTimeout(400);
  await reload(review);
  expect(await kit.sentences(review)).toEqual(expected);
});

test('RV18 Table view: editing a cell, and the view is remembered', async () => {
  const { review } = await kit.record('/rv18', '<label for="c">City</label> <input id="c">', async (page) => {
    await kit.type(page, '#c', 'Leeds');
  });
  await review.locator('#viewTableBtn').click();
  await expect(review.locator('#stepsContainer')).toBeHidden();
  const row = review.locator('#tableContainer tbody tr').nth(1);
  await expect(row.locator('[data-field="value"]')).toHaveText('Leeds');
  await row.locator('[data-field="value"]').fill('York');
  await row.locator('[data-field="value"]').press('Enter');
  await review.waitForTimeout(500);
  await reload(review);
  await expect(review.locator('#viewTableBtn')).toHaveAttribute('aria-pressed', 'true');
  await expect(row.locator('[data-field="value"]')).toHaveText('York');
  await expect(row.locator('[data-field="description"]')).toHaveText('Type "York" in City');
});

test('RV20 "Copy steps" puts the numbered list on the clipboard', async () => {
  const { review, said } = await kit.fourSteps('/rv20');
  await review.locator('#sessionName').fill('Order smoke test');
  await review.locator('#sessionName').blur();
  await card(review, 1).getByRole('button', { name: 'Pass', exact: true }).click();
  await card(review, 2).getByRole('button', { name: 'Fail', exact: true }).click();
  await card(review, 2).locator('.step-actual').fill('Nothing opened');
  await card(review, 2).locator('.step-actual').press('Enter');
  await review.locator('#copyStepsBtn').click();
  await expect(review.locator('#message')).toContainText('Copied 4 steps to the clipboard');
  // Paste it, as into a ticket.
  const ticket = await kit.context.newPage();
  await ticket.goto(kit.serve('/ticket', '<textarea id="t" rows="20" cols="90"></textarea>'));
  await ticket.locator('#t').focus();
  await ticket.keyboard.press('ControlOrMeta+v');
  const lines = (await ticket.locator('#t').inputValue()).split('\n');
  expect(lines[0]).toBe('Order smoke test');
  expect(lines).toContain('Result: FAILED — 1 passed, 1 failed, 2 not checked');
  expect(lines.slice(-4)).toEqual([
    `1. ${said[0]} — PASS`, `2. ${said[1]} — FAIL — actual result: Nothing opened`, `3. ${said[2]}`, `4. ${said[3]}`,
  ]);
});

test('RV21 "Done" saves the last edit and closes the page', async () => {
  const { review, sessionId } = await kit.fourSteps('/rv21');
  await card(review, 1).locator('.step-description-area').fill('Edited just before Done');
  const closed = review.waitForEvent('close', { timeout: 10_000 });
  await review.locator('#cancelBtn').click();
  await closed;
  const again = await kit.review(sessionId);
  expect((await kit.sentences(again))[0]).toBe('Edited just before Done');
});

test('RV22 The theme switch on the review page is remembered and shared with the popup', async () => {
  const { review } = await kit.fourSteps('/rv22');
  const theme = (p) => p.evaluate(() => document.body.dataset.theme);
  const before = await theme(review);
  const background = (p) => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const colour = await background(review);
  await review.locator('#themeToggle').click();
  const after = await theme(review);
  expect([before, after].sort()).toEqual(['dark', 'light']);
  await expect.poll(() => background(review)).not.toBe(colour);
  await reload(review);
  expect(await theme(review)).toBe(after);
  const popup = await kit.popup();
  expect(await theme(popup)).toBe(after);
});

// ── Screenshots ──────────────────────────────────────────────────────────────

test('SH01 A screenshot becomes a step whose thumbnail opens the full picture', async () => {
  const { review } = await kit.record('/sh01', '<div style="height:500px;background:rgb(0,120,60)">Green area</div>', async (page) => {
    await page.locator(PANEL).locator('#btn-screenshot').click();
    await page.waitForTimeout(1_500);
  });
  expect(await kit.sentences(review)).toEqual([kit.opens('/sh01'), 'Manual screenshot']);
  await review.locator('.step-thumb').click();
  await expect(review.locator('#screenshotViewerTitle')).toHaveText('Step 2 — screenshot');
  const img = review.locator('#screenshotViewerImg');
  await expect(img).toBeVisible();
  const seen = await img.evaluate(async (el) => {
    await el.decode();
    const c = document.createElement('canvas');
    c.width = el.naturalWidth; c.height = el.naturalHeight;
    c.getContext('2d').drawImage(el, 0, 0);
    return { width: el.naturalWidth, colour: [...c.getContext('2d').getImageData(600, 400, 1, 1).data].slice(0, 3) };
  });
  expect(seen).toEqual({ width: 1280, colour: [0, 120, 60] });
  await review.keyboard.press('Escape');
  await expect(review.locator('#screenshotViewer')).toBeHidden();
});

/** Change settings the way a person does: in the popup, with nothing else pressed. */
async function inSettings(change) {
  const popup = await kit.popup('settings');
  await change(popup);
  await expect(popup.locator('#message')).toContainText('Settings saved');
  await popup.waitForTimeout(300);
  await popup.close();
}

test('SH02 Automatic screenshots every few seconds', async () => {
  await inSettings(async (popup) => {
    await popup.locator('#autoScreenshot').check();
    await popup.locator('#screenshotSeconds').fill('2');
    await popup.locator('#screenshotSeconds').blur();
  });
  const { review } = await kit.record('/sh02', '<h1>Auto</h1>', async (page) => { await page.waitForTimeout(7_000); });
  const [first, ...said] = await kit.sentences(review);
  expect(first).toBe(kit.opens('/sh02'));
  expect(said.length, 'about one every 2 seconds in 7 seconds').toBeGreaterThanOrEqual(2);
  expect(said.length).toBeLessThanOrEqual(4);
  expect(new Set(said)).toEqual(new Set(['Automatic screenshot']));
  await expect(review.locator('.step-thumb')).toHaveCount(said.length);
});

test('SH03 An automatic screenshot when the page changes', async () => {
  await inSettings(async (popup) => {
    await popup.locator('#autoScreenshot').check();
    await popup.locator('#screenshotSeconds').fill('60');
    await popup.locator('#screenshotSeconds').blur();
  });
  const next = kit.serve('/sh03-next', '<h1>Next</h1>');
  const { review } = await kit.record('/sh03', `<a id="go" href="${next}">Go on</a>`, async (page) => {
    await page.click('#go');
    await page.waitForURL(next);
    await page.waitForTimeout(2_500);
  });
  const said = await kit.sentences(review);
  expect(said.slice(said.indexOf('Click "Go on"'))).toEqual(['Click "Go on"', `Navigate to ${next}`, 'Navigation screenshot']);
  await expect(review.locator('.step-card').last().locator('.step-thumb')).toBeVisible();
});

test('SH04 The JPEG capture format is used for the pictures', async () => {
  const shoot = (pathname) => kit.record(pathname, '<h1>Format</h1>', async (page) => {
    await page.locator(PANEL).locator('#btn-screenshot').click();
    await page.waitForTimeout(1_500);
  });
  const png = await shoot('/sh04-png');
  expect(await kit.picture(png.sessionId)).toMatch(/^data:image\/png/);
  await inSettings((popup) => popup.locator('#screenshotFormat').selectOption('jpeg-high'));
  const jpeg = await shoot('/sh04-jpeg');
  expect(await kit.picture(jpeg.sessionId)).toMatch(/^data:image\/jpeg/);
  await expect(jpeg.review.locator('.step-thumb img')).toBeVisible();
});

// ── Privacy ──────────────────────────────────────────────────────────────────

test('PR02 Card numbers, emails, phone numbers and SSNs typed in ordinary fields are masked', async () => {
  const typed = { card: '4242 4242 4242 4242', email: 'jane.roe@example.com', phone: '(415) 555-0132', ssn: '219-09-9999' };
  const { review } = await kit.record('/pr02', Object.keys(typed).map((k, i) =>
    `<p><label for="n${i}">Note ${i + 1}</label> <input id="n${i}"></p>`).join(''), async (page) => {
    for (const [i, v] of Object.values(typed).entries()) await kit.type(page, `#n${i}`, v);
  });
  expect((await kit.sentences(review)).filter((s) => s.startsWith('Type'))).toHaveLength(4);
  const shown = [(await kit.sentences(review)).join('\n'), await review.locator('body').innerText(),
    (await kit.exportReview(review, 'json')).toString('utf8'), (await kit.exportReview(review, 'csv')).toString('utf8')].join('\n');
  for (const [what, v] of Object.entries(typed)) expect(shown, what).not.toContain(v);
});

test('PR06 With "Cover sensitive fields in screenshots" off, fields are not covered', async () => {
  const body = '<div style="padding:40px"><label for="pw">Password</label> <input id="pw" type="password" style="width:300px;height:40px;background:#fff;border:0"> <p><button type="button">Elsewhere</button></p></div>';
  const shoot = async (pathname) => {
    let at;
    const { sessionId } = await kit.record(pathname, body, async (page) => {
      await kit.type(page, '#pw', 'hunter22');
      await page.getByRole('button', { name: 'Elsewhere' }).click();
      const b = await page.locator('#pw').boundingBox();
      at = [b.x + b.width - 20, b.y + 6]; // clear of the dots
      await page.locator(PANEL).locator('#btn-screenshot').click();
      await page.waitForTimeout(1_500);
    });
    const p = await kit.ext('src/ui/popup/popup.html');
    return kit.colourAt(p, await kit.picture(sessionId), ...at);
  };
  expect(await shoot('/pr06-on'), 'covered by default').toEqual([31, 41, 55]);
  await inSettings((popup) => popup.locator('#hideSensitiveInScreenshots').uncheck());
  expect(await shoot('/pr06-off'), 'not covered').toEqual([255, 255, 255]);
});

test('PR08 The Privacy Audit lists what was masked', async () => {
  const { review } = await kit.record('/pr08', '<p><label for="u">User name</label> <input id="u"></p><p><label for="p">Password</label> <input id="p" type="password"></p>', async (page) => {
    await kit.type(page, '#u', 'robin');
    await kit.type(page, '#p', 'hunter22');
  });
  await review.locator('#privacyAuditBtn').click();
  const audit = review.locator('#privacyAuditModal');
  await expect(audit.locator('.audit-summary')).toHaveText('1 value masked before saving.');
  await expect(audit.locator('tbody tr')).toHaveCount(1);
  await expect(audit.locator('tbody tr td').nth(1)).toHaveText('Password');
  await expect(audit.locator('tbody tr td').nth(2)).toHaveText(/^•+$/);
  await review.locator('#closePrivacyAudit').click();
  await expect(audit).toBeHidden();
});

test('PR10 "Remove last box" and "Cancel" leave the screenshot alone', async () => {
  const { review, sessionId } = await kit.record('/pr10', '<div style="height:600px">Plain</div>', async (page) => {
    await page.locator(PANEL).locator('#btn-screenshot').click();
    await page.waitForTimeout(1_500);
  });
  const before = await kit.picture(sessionId);
  await review.bringToFront();
  await review.locator('.step-thumb').click();
  await review.locator('#redactStartBtn').click();
  const layer = await review.locator('#redactLayer').boundingBox();
  const draw = async (x, y) => {
    await review.mouse.move(layer.x + x, layer.y + y);
    await review.mouse.down();
    await review.mouse.move(layer.x + x + 80, layer.y + y + 60, { steps: 4 });
    await review.mouse.up();
  };
  await draw(20, 20);
  await draw(150, 100);
  await expect(review.locator('.redact-box')).toHaveCount(2);
  await review.locator('#redactUndoBtn').click();
  await expect(review.locator('.redact-box')).toHaveCount(1);
  await review.locator('#redactCancelBtn').click();
  await expect(review.locator('#redactLayer')).toBeHidden();
  await expect(review.locator('#redactStartBtn')).toBeVisible();
  expect(await kit.picture(sessionId)).toBe(before);
});
