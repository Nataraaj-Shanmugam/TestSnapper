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
const toggle = (how) => `<div id="ed" contenteditable="true" aria-label="Title" ${box}>Old title</div><button type="button" id="o">Other</button><script>${how}</script>`;
const onEnter = `ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.contentEditable = 'false'; } });`;
const onBlur = `ed.addEventListener('blur', () => { ed.contentEditable = 'false'; });`;
test('S1 click-to-edit title locked on Enter, after an earlier pause', async () => {
  await run('S1', toggle(onEnter), async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('New', { delay: 12 });
    await page.waitForTimeout(1200);
    await page.keyboard.type(' title', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1300);
  });
});
test('S2 click-to-edit title locked on blur', async () => {
  await run('S2', toggle(onBlur), async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('New title', { delay: 12 });
    await page.locator('#o').click();
    await page.waitForTimeout(1300);
  });
});
test('S3 labels that name a secret editor which has an id', async () => {
  await run('S3a', `<label>Password</label><div id="editor-1" contenteditable="true" ${box}></div>`, (p) => kit.type(p, '#editor-1', 'hunter2-aa'));
  await run('S3b', `<label for="editor-1">Password</label><div id="editor-1" contenteditable="true" ${box}></div>`, (p) => kit.type(p, '#editor-1', 'hunter2-bb'));
  await run('S3c', `<label>Password <span id="editor-1" contenteditable="true" style="display:block;min-height:40px"></span></label>`, (p) => kit.type(p, '#editor-1', 'hunter2-cc'));
  await run('S3d', `<label for="i1">Password</label><input id="i1"><label>Password</label><input id="i2">`, async (p) => { await kit.type(p, '#i1', 'hunter2-dd'); await kit.type(p, '#i2', 'hunter2-ee'); });
});
test('S4 personal data in a design-mode editor', async () => {
  await kit.settings({ captureLocators: true });
  const { review, sessionId } = await kit.record('/S4', `<iframe id="f" title="Editor"></iframe><script>const d=f.contentDocument;d.open();d.write("<body style='min-height:80px'></body>");d.close();d.designMode='on';</script>`, async (page) => {
    await page.frameLocator('#f').locator('body').click();
    await page.keyboard.type('jane.doe@example.com 4242 4242 4242 4242', { delay: 12 });
    await page.waitForTimeout(1200);
  });
  const steps = await kit.steps(sessionId);
  say('S4', steps.slice(1).map((s) => ({ f: s.fieldName, v: s.value, t: s.targetLabel, sel: JSON.stringify(s.selector || {}).slice(0, 400), loc: JSON.stringify(s.locators || {}).slice(0, 500) })));
  say('S4 on the page', await kit.sentences(review));
  await review.close();
});
test('S5 a document of 6,000 characters, edited twice near its end', async () => {
  const steps = await run('S5x', `<div id="ed" contenteditable="true" aria-label="Doc" ${box}>${'lorem ipsum '.repeat(500)}<p id="end">End</p></div>`, async (page) => {
    await page.locator('#end').click();
    for (const w of [' one', ' two', ' three']) { await page.keyboard.type(w, { delay: 12 }); await page.waitForTimeout(1200); }
  }).catch((e) => { say('S5 failed', String(e).slice(0, 300)); return []; });
  say('S5', steps.map((s) => ({ a: s.a, len: (s.v || '').length, tail: (s.v || '').slice(-20), hasOne: /one/.test(s.v || '') })));
  say('S5 distinct texts', new Set(steps.filter((s) => s.a === 'type').map((s) => s.v)).size);
});
for (const [id, field, sel] of [['S6', `<div class="ProseMirror" contenteditable="true" ${box}></div>`, '.ProseMirror'], ['S6b', '<textarea rows="4"></textarea>', 'textarea']]) {
  test(`${id} no name and no id, prompts on`, async () => {
    const seen = [];
    await run(id, field, async (page) => {
      await page.locator(sel).click();
      seen.push(await prompts(page));
      for (const w of ['One', ' two', ' three']) {
        await page.keyboard.type(w, { delay: 12 });
        await page.waitForTimeout(1300);
        const n = await prompts(page);
        seen.push(n);
        if (n) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
      }
      say(`${id} prompts`, seen);
    });
  });
}
test('S7 text boxes in a frame that loads during the recording', async () => {
  kit.serve('/S7', `<iframe id="f" title="Frame" srcdoc="<input aria-label='City'>"></iframe>`);
  const { review, sessionId } = await kit.record('/S7-start', '<a href="/S7">go</a>', async (page) => {
    await page.getByRole('link').click();
    await page.waitForURL('**/S7');
    await page.waitForTimeout(1000);
    await page.frameLocator('#f').locator('input').click();
    await page.keyboard.type('Pune', { delay: 12 });
    await page.waitForTimeout(1200);
  });
  say('S7', (await kit.steps(sessionId)).map((s) => [s.action, s.fieldName, s.value]));
  await review.close();
});
