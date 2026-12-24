/**
 * Journeys: exports (EX), API calls (AP) and locator capture (LC).
 * Every check reads the file Chrome saved to disk. IDs are those in JOURNEYS.md.
 */
const { test, expect } = require('@playwright/test');
const { JourneyKit, PANEL, readable, docxPictures, pictureInfo, csvRows } = require('./helpers/journey-kit');

const kit = new JourneyKit();
test.beforeAll(() => kit.open());
test.afterAll(() => kit.close());
test.beforeEach(() => kit.reset());

const DOCUMENTS = ['docx', 'pdf', 'markdown']; // written as sentences; CSV and JSON are data

const shot = async (page) => { await page.locator(PANEL).locator('#btn-screenshot').click(); await page.waitForTimeout(1_500); };

/** The rows of the step table in a CSV, as { header: cell }. */
function csvSteps(buf) {
  const rows = csvRows(buf);
  const at = rows.findIndex((r) => r[0] === 'Step');
  return rows.slice(at + 1).map((r) => Object.fromEntries(rows[at].map((h, i) => [h, r[i]])));
}

test('EX06 Every format has the same steps, in order, with the review page\'s numbers', async () => {
  const next = kit.serve('/ex06-next', '<p><button type="button">Place order</button></p>');
  const { review } = await kit.record('/ex06', `<p><label for="c">City</label> <input id="c"></p><p><label><input type="checkbox" id="g"> Gift wrap</label></p><a id="go" href="${next}">Basket</a>`, async (page) => {
    await kit.type(page, '#c', 'Leeds');
    await page.locator('#g').click();
    await page.waitForTimeout(600);
    await shot(page);
    await page.click('#go');
    await page.waitForURL(next);
    await page.waitForSelector(PANEL, { state: 'attached' });
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Place order' }).click();
    await page.waitForTimeout(400);
  });
  const said = await kit.sentences(review);
  expect(said).toEqual([kit.opens('/ex06'), 'Type "Leeds" in City', 'Check "Gift wrap"', 'Manual screenshot', 'Click "Basket"', `Navigate to ${next}`, 'Click "Place order"']);

  for (const f of DOCUMENTS) {
    const text = readable(f, await kit.exportReview(review, f));
    let from = 0;
    for (const [i, s] of said.entries()) {
      const at = text.indexOf(`${i + 1}. ${s}`, from);
      expect(at, `${f}: "${i + 1}. ${s}" in order\n${text}`).toBeGreaterThanOrEqual(0);
      from = at + 1;
    }
  }
  const rows = csvSteps(await kit.exportReview(review, 'csv'));
  expect(rows.map((r) => [r.Step, r.Action, r['Field Name'], r.Value])).toEqual([
    ['1', 'navigate', 'Page Navigation', `${kit.base}/ex06`], ['2', 'type', 'City', 'Leeds'], ['3', 'check', 'Gift wrap', 'checked'],
    ['5', 'click', 'Basket', ''], ['6', 'navigate', 'Page Navigation', next], ['7', 'click', 'Place order', ''],
  ]);
  const json = JSON.parse((await kit.exportReview(review, 'json')).toString('utf8'));
  expect(json.steps.map((s) => [s.sequence, s.action])).toEqual([[1, 'navigate'], [2, 'type'], [3, 'check'], [4, 'screenshot'], [5, 'click'], [6, 'navigate'], [7, 'click']]);
  expect(JSON.stringify(json)).not.toContain('"selector"');
});

test('EX07 Report details and Pass/Fail results are in every format', async () => {
  const { review } = await kit.fourSteps('/ex07');
  const details = { sessionName: 'Order smoke test', sessionAuthor: 'Asha Tester', sessionTestCaseId: 'TC-142', sessionBuild: 'build 318', sessionTestEnvironment: 'Staging', sessionTicket: 'QA-2281' };
  for (const [id, v] of Object.entries(details)) { await review.locator(`#${id}`).fill(v); await review.locator(`#${id}`).blur(); }
  await review.locator('#sessionStartTime').fill('2026-03-04T09:15');
  await review.locator('#sessionStartTime').blur();
  const card = (n) => review.locator('.step-card').nth(n - 1);
  await card(1).getByRole('button', { name: 'Pass', exact: true }).click();
  await card(2).getByRole('button', { name: 'Fail', exact: true }).click();
  await card(2).locator('.step-actual').fill('The list stayed empty');
  await card(2).locator('.step-actual').press('Enter');
  await review.waitForTimeout(500);

  const files = await kit.exportAll(review);
  for (const [f, text] of Object.entries(files)) {
    for (const v of Object.values(details)) expect(text, `${f}: ${v}`).toContain(v);
    expect(text, `${f}: actual result`).toContain('The list stayed empty');
  }
  for (const f of [...DOCUMENTS, 'csv']) {
    expect(files[f], `${f}: summary`).toMatch(/FAILED \S 1 passed, 1 failed, 2 not checked/);
    expect(files[f], `${f}: start time`).toMatch(/0[34]\/0[34]\/2026,? 0?9:15\s?AM/i);
    expect(files[f], `${f}: pass`).toMatch(/PASS\b/);
  }
  const json = JSON.parse((await kit.exportReview(review, 'json')).toString('utf8'));
  expect(json.session.results).toEqual({ passed: 1, failed: 1, notChecked: 2 });
  expect(json.steps.map((s) => s.verdict || null)).toEqual(['pass', 'fail', null, null]);
});

test('EX08 Special characters come out as typed', async () => {
  const typed = ['Tom & Jerry "quoted" <b>bold</b>', 'Ünïcödé 50% *stars* _under_ [x](y) | pipe', 'مرحبا 🎉 日本'];
  const { review } = await kit.record('/ex08', typed.map((_, i) => `<p><label for="i${i}">Field ${i}</label> <input id="i${i}" size="60"></p>`).join(''), async (page) => {
    for (const [i, v] of typed.entries()) {
      await page.locator(`#i${i}`).click();
      await page.keyboard.insertText(v);
      await page.waitForTimeout(1_100);
    }
  });
  expect(await kit.sentences(review)).toEqual([kit.opens('/ex08'), ...typed.map((v, i) => `Type "${v}" in Field ${i}`)]);
  const files = await kit.exportAll(review);
  for (const f of ['docx', 'csv', 'markdown', 'json']) for (const v of typed) expect(files[f], `${f}: ${v}`).toContain(v);
  // The PDF's built-in font has no Arabic, Japanese or emoji (TODO T-75): it shows "?" and says so.
  expect(files.pdf).toContain(typed[0]);
  expect(files.pdf).toContain(typed[1]);
  expect(files.pdf).toMatch(/Word|Markdown/); // the note names a format that keeps them
});

test('EX09 A value starting with "=" can\'t run as a formula in the spreadsheet', async () => {
  const formula = '=HYPERLINK("http://127.0.0.1/x","Open")';
  const { review } = await kit.record('/ex09', '<label for="n">Remark</label> <input id="n" size="60">', async (page) => { await kit.type(page, '#n', formula); });
  const [, row] = csvSteps(await kit.exportReview(review, 'csv'));
  expect(row.Value).toBe(`'${formula}`);
});

test('EX10 EX11 Leaving screenshots out, or making them smaller', async () => {
  const { review } = await kit.record('/ex10', '<div style="height:500px;background:#0a7">Picture</div>', async (page) => { await shot(page); });
  const full = docxPictures(await kit.exportReview(review, 'docx'));
  expect(full).toHaveLength(1);
  expect(pictureInfo(full[0]).width).toBe(1280);
  const pdfPictures = (b) => (b.toString('latin1').match(/\/Subtype \/Image/g) || []).length;
  expect(pdfPictures(await kit.exportReview(review, 'pdf'))).toBeGreaterThan(0);

  await review.locator('#exportConfigDetails > summary').click();
  for (const [size, width] of [['medium', 800], ['small', 400]]) {
    await review.locator('#ecScreenshotSize').selectOption(size);
    expect(pictureInfo(docxPictures(await kit.exportReview(review, 'docx'))[0]).width, size).toBe(width);
  }
  await review.locator('#ecIncludeScreenshots').uncheck();
  const without = await kit.exportReview(review, 'docx');
  expect(docxPictures(without)).toHaveLength(0);
  expect(readable('docx', without)).toContain('2. Manual screenshot');
  expect(pdfPictures(await kit.exportReview(review, 'pdf'))).toBe(0);
});

test('EX12 Preview shows the first five steps', async () => {
  const names = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'];
  const { review } = await kit.record('/ex12', names.map((n) => `<p><button type="button">${n}</button></p>`).join(''), async (page) => {
    for (const n of names) { await page.getByRole('button', { name: n }).click(); await page.waitForTimeout(150); }
  });
  await review.locator('#exportConfigDetails > summary').click();
  await review.locator('#previewExportBtn').click();
  const dialog = review.locator('#exportPreviewModal');
  await expect(dialog.locator('.preview-note')).toContainText('7 steps in the full export');
  expect(await dialog.locator('tbody tr td:nth-child(3)').allInnerTexts()).toEqual([kit.opens('/ex12'), ...names.slice(0, 4).map((n) => `Click "${n}"`)]);
  await review.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('EX13 Cancelling an export', async () => {
  const { review } = await kit.record('/ex13', '<div style="height:500px;background:linear-gradient(90deg,#0a7,#70a,#fa0)">Picture</div>', async (page) => {
    for (let i = 0; i < 3; i++) await shot(page);
  });
  // Cancel is pressed the moment the progress window opens: a small export is over in well under a second.
  await review.evaluate(() => new MutationObserver((_, o) => {
    if (document.getElementById('progressModal').classList.contains('active')) { o.disconnect(); document.getElementById('cancelExportBtn').click(); }
  }).observe(document.getElementById('progressModal'), { attributes: true }));
  const before = (await kit.downloads(review)).length;
  await review.locator('#exportFormat').selectOption('docx');
  await review.locator('#saveExportBtn').click();
  await expect(review.locator('#message')).toContainText('Export cancelled');
  await expect(review.locator('#progressModal')).toBeHidden();
  await review.waitForTimeout(2_500);
  expect((await kit.downloads(review)).length, 'no file was saved').toBe(before);
  // And the next export works.
  expect(docxPictures(await kit.exportReview(review, 'docx'))).toHaveLength(3);
});

async function popupOn(sessionId, format) {
  const popup = await kit.popup('export');
  await popup.locator('#sessionDropdown').selectOption(sessionId);
  if (format) await pickFormat(popup, format);
  return popup;
}
async function pickFormat(popup, format) {
  const radio = popup.locator(`input[name="format"][value="${format}"]`);
  if (['markdown', 'json'].includes(format) && !(await popup.locator('#moreFormats').getAttribute('open').then((o) => o !== null))) {
    await popup.locator('#moreFormats > summary').click();
  }
  await popup.locator('label', { has: radio }).click();
  await expect(radio).toBeChecked();
}

test('EX15 EX16 Word, PDF, spreadsheet and Markdown export from the popup, which remembers the format', async () => {
  const { review, sessionId } = await kit.record('/ex15', '<div style="height:400px;background:linear-gradient(90deg,#0a7,#70a,#fa0)"><button type="button">Pay now</button></div>', async (page) => {
    await page.getByRole('button', { name: 'Pay now' }).click();
    await page.waitForTimeout(300);
    for (let i = 0; i < 3; i++) await shot(page);
  });
  await review.close();
  const popup = await popupOn(sessionId);
  for (const [format, ext] of [['docx', 'docx'], ['pdf', 'pdf'], ['csv', 'csv'], ['markdown', 'md']]) {
    await pickFormat(popup, format);
    const bytes = await kit.savedFile(popup, () => popup.locator('#exportBtn').click());
    await expect(popup.locator('#message')).toContainText(new RegExp(`Exported as .*\\.${ext}`));
    expect(readable(format, bytes), format).toContain('Pay now');
    if (format === 'docx') expect(docxPictures(bytes)).toHaveLength(3);
  }
  await popup.close();
  const again = await kit.popup('export');
  await expect(again.locator('input[name="format"][value="markdown"]')).toBeChecked();
  await expect(again.locator('#moreFormats')).toHaveAttribute('open', '');
});

test('EX17 Ctrl+Enter exports the selected session', async () => {
  const { review, sessionId } = await kit.fourSteps('/ex17');
  await review.close();
  const popup = await popupOn(sessionId, 'csv');
  const bytes = await kit.savedFile(popup, () => popup.keyboard.press('ControlOrMeta+Enter'));
  expect(csvSteps(bytes).map((r) => r['Field Name'])).toEqual(['Page Navigation', 'Step two', 'Step three', 'Step four']);
});

test('EX18 Export image quality', async () => {
  const { review } = await kit.record('/ex18', `<style>body{padding:0!important;margin:0}</style><div style="font:11px/11px monospace;font-weight:bold">${'WWMM#### '.repeat(900)}</div>`, async (page) => { await shot(page); });
  const kind = async () => pictureInfo(docxPictures(await kit.exportReview(review, 'docx'))[0]).type;
  expect(await kind(), 'Auto keeps text sharp').toBe('png');
  const popup = await kit.popup('settings');
  await popup.locator('#exportImageQuality').selectOption('standard');
  await expect(popup.locator('#message')).toContainText('Settings saved');
  await popup.close();
  expect(await kind(), 'Standard makes smaller files').toBe('jpeg');
});

// ── API calls ────────────────────────────────────────────────────────────────

test('AP04 API calls show on the review page and in every export with their status', async () => {
  kit.pages.set('/api/orders', (req, res) => { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"secret":"body-text"}'); });
  const popup = await kit.popup('settings');
  await popup.locator('#captureApiCalls').check();
  await popup.locator('#captureAllCalls').check();
  await popup.waitForTimeout(500);
  await popup.close();
  const { review } = await kit.record('/ap04', '<button type="button">Load orders</button><p id="out"></p><script>document.querySelector("button").onclick = async () => { const r = await fetch("/api/orders?page=2", { method: "POST" }); out.textContent = r.status; };</script>', async (page) => {
    await page.getByRole('button', { name: 'Load orders' }).click();
    await expect(page.locator('#out')).toHaveText('500');
    await page.waitForTimeout(800);
  });
  const call = `POST ${kit.base}/api/orders → 500`;
  const said = await kit.sentences(review);
  expect(said).toContain(call);
  await expect(review.locator('.step-action[data-action="apicall"]')).toHaveText('API call');
  const files = await kit.exportAll(review);
  for (const f of ['docx', 'markdown', 'json']) expect(files[f], f).toContain(call);
  expect(files.pdf.replace(/ /g, '')).toContain(`POST${kit.base}/api/orders->500`); // PDF text has "->" for the arrow
  expect(files.csv).toContain('POST → 500');
  expect(JSON.stringify(files)).not.toContain('body-text');
});

// ── Locator capture ──────────────────────────────────────────────────────────

const SHOP = `
  <p><button id="save-order" type="button">Save order</button></p>
  <p><label for="email">Contact</label> <input id="email" name="contact"></p>
  <p><button type="button" data-testid="apply-coupon">Apply coupon</button></p>
  <p><a href="#terms" id="t">Read the terms</a></p>
  <p><button type="button" aria-label="Close banner" class="x">×</button></p>`;

async function useShop(page) {
  await page.click('#save-order');
  await kit.type(page, '#email', 'Robin');
  await page.click('[data-testid="apply-coupon"]');
  await page.click('.x');
  await page.waitForTimeout(500);
}

async function turnOnLocators() {
  const popup = await kit.popup('settings');
  await popup.locator('#captureLocators').check();
  await expect(popup.locator('#message')).toContainText('Settings saved');
  await popup.close();
}

test('LC01 The popup\'s switch turns it on for the next recording, and the review page shows confidence, Selenium and Playwright', async () => {
  await turnOnLocators();
  const { review } = await kit.record('/lc01', SHOP, useShop);
  const first = review.locator('.step-card').nth(1); // the first step opens the page
  await expect(first.locator('.step-meta .step-locator-badge')).toHaveText(/^Locator \d+% · Verified$/);
  await first.locator('.step-locators > summary').click();
  const best = first.locator('.locator-item').first();
  await expect(best.locator('.locator-type')).toHaveText('ID');
  await expect(best.locator('.locator-value')).toHaveText('save-order');
  await expect(best.locator('.locator-snippet').nth(0)).toHaveText(/Selenium\s*By\.id\("save-order"\)/);
  await expect(best.locator('.locator-snippet').nth(1)).toHaveText(/Playwright\s*page\.locator\('#save-order'\)/);
  await expect(review.locator('.step-meta .step-locator-badge')).toHaveCount(await review.locator('.step-card').count() - 1);
});

test('LC03 Switched off, steps, review page and CSV have no locators', async () => {
  const { review, sessionId } = await kit.record('/lc03', SHOP, useShop);
  expect((await kit.steps(sessionId)).some((s) => 'locators' in s)).toBe(false);
  await expect(review.locator('.step-card')).toHaveCount(5);
  await expect(review.locator('.step-locator-badge, .step-locators')).toHaveCount(0);
  const rows = csvRows(await kit.exportReview(review, 'csv'));
  expect(rows.find((r) => r[0] === 'Step')).toEqual(['Step', 'Action', 'Field Name', 'Value', 'URL', 'Result', 'Actual Result']);
});

test('LC04 Saved locators find the right element when the page is opened again', async () => {
  await turnOnLocators();
  const { sessionId } = await kit.record('/lc04', SHOP, useShop);
  const steps = (await kit.steps(sessionId)).slice(1); // the first step opens the page
  const wanted = ['#save-order', '#email', '[data-testid="apply-coupon"]', '.x'];
  expect(steps).toHaveLength(wanted.length);
  const page = await kit.context.newPage();
  await page.goto(`${kit.base}/lc04`);
  let checked = 0;
  for (const [i, css] of wanted.entries()) {
    expect(steps[i].locators.items.length, `step ${i + 1} has locators`).toBeGreaterThan(0);
    for (const item of steps[i].locators.items) {
      const found = new Function('page', `return ${item.playwright}`)(page); // the snippet, pasted into a test
      await expect(found, item.playwright).toHaveCount(1);
      expect(await found.evaluate((el, sel) => el === document.querySelector(sel), css), `${item.playwright} is ${css}`).toBe(true);
      const how = { ID: `[id="${item.value}"]`, Name: `[name="${item.value}"]`, CSS: item.value, XPath: `xpath=${item.value}`, 'Link text': `a:text-is("${item.value}")` }[item.type];
      await expect(page.locator(how), `${item.type} ${item.value}`).toHaveCount(1);
      checked++;
    }
  }
  expect(checked).toBeGreaterThanOrEqual(wanted.length);
});

test('LC05 Locators are in all five exports', async () => {
  await turnOnLocators();
  const { review } = await kit.record('/lc05', SHOP, useShop);
  const files = await kit.exportAll(review);
  for (const [f, text] of Object.entries(files)) {
    expect(text, f).toContain('save-order');
    expect(text, f).toContain('apply-coupon');
    expect(text, f).toMatch(/verified/i);
  }
  for (const f of ['csv', 'json']) {
    expect(files[f], f).toContain('By.id("save-order")');
    expect(files[f], f).toContain("page.locator('#save-order')");
  }
});
