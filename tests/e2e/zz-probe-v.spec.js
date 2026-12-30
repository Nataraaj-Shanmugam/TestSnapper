const { test, expect } = require('@playwright/test');
const { JourneyKit } = require('./helpers/journey-kit');
const kit = new JourneyKit();
test.beforeAll(async () => { await kit.open(); });
test.afterAll(async () => { await kit.close(); });
test.beforeEach(async () => { await kit.reset(); });
const say = (id, v) => console.log(`PROBE ${id} ${JSON.stringify(v)}`);
const box = 'style="min-height:60px;border:1px solid"';
const prompts = (page) => page.locator('[id^="testsnapper-modal-host-"]').count();
const run = async (id, body, act, title) => {
  const { review, sessionId } = await kit.record(`/${id}`, body, act, { title });
  const steps = (await kit.steps(sessionId)).slice(1).map((s) => ({ a: s.action, f: s.fieldName, v: s.value, t: s.targetLabel, n: s.needsName }));
  say(id, steps);
  await review.close();
  return steps;
};
const E = (inner, name = 'Title') => `<div id="ed" contenteditable="true" aria-label="${name}" ${box}>${inner}</div>`;
const TEXT = 'zq81 private words of a colleague';
for (const [id, keys] of [['V1', ['Control+B']], ['V2', ['Control+I']], ['V3', ['Control+U']]]) {
  test(`${id} ${keys} on selected text, through to the exports`, async () => {
    const { review, sessionId } = await kit.record(`/${id}`, `<div id="ed" contenteditable="true" aria-label="Reply" ${box}><p id="t">Hello</p><p id="p">${TEXT}</p></div>`, async (page) => {
      await page.locator('#p').click({ clickCount: 3 }); for (const k of keys) await page.keyboard.press(k); await page.waitForTimeout(1200);
    });
    const steps = await kit.steps(sessionId);
    const files = await kit.exportAll(review);
    say(id, { steps: steps.slice(1).map((s) => [s.action, s.fieldName, s.value]), exports: Object.keys(files).filter((f) => files[f].includes('zq81')) });
    await review.close();
  });
}
test('V4 the picture of a box under "What is your PIN?"', async () => {
  await kit.settings({ askFieldNames: false });
  for (const words of ['What is your PIN?', 'PIN']) {
    let at;
    const { review, sessionId } = await kit.record('/V4', `<section style="margin-top:160px"><p>${words}</p><input style="width:300px;height:40px;background:#fff;border:0"></section><button type="button">Elsewhere</button>`, async (page) => {
      await page.locator('input').click(); await page.keyboard.type('zq81', { delay: 12 }); await page.waitForTimeout(1100);
      await page.getByRole('button', { name: 'Elsewhere' }).click();
      const b = await page.locator('input').boundingBox(); at = [b.x + b.width - 10, b.y + 8];
      await page.locator('#testsnapper-control-panel-container').locator('#btn-screenshot').click(); await page.waitForTimeout(1500);
    });
    say(`V4 ${words}`, { colour: await kit.colourAt(review, await kit.picture(sessionId), ...at), covered: [31, 41, 55] });
    await review.close();
  }
});
