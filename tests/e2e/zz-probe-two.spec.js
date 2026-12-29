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
const lock = `ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.contentEditable = 'false'; } });`;
test('T1 a secret editor that locks itself on Enter after an earlier pause', async () => {
  const { review, sessionId } = await kit.record('/T1', `<div id="ed" contenteditable="true" aria-label="Password" ${box}></div><script>${lock}</script>`, async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.type('zq81', { delay: 12 });
    await page.waitForTimeout(1200);
    await page.keyboard.type('-77', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1300);
  });
  say('T1 steps', (await kit.steps(sessionId)).slice(1).map((s) => ({ a: s.action, f: s.fieldName, v: s.value, t: s.targetLabel, sel: s.selector?.element?.text ?? s.selector?.text })));
  const files = await kit.exportAll(review);
  say('T1 exports holding the secret', Object.entries(files).filter(([, t]) => t.includes('zq81')).map(([f]) => f));
  await review.close();
});
test('T2 a secret in a design-mode editor: what is stored', async () => {
  const { review, sessionId } = await kit.record('/T2', `<iframe id="f" title="Editor"></iframe><script>const d=f.contentDocument;d.open();d.write("<body aria-label='Password' style='min-height:80px'></body>");d.close();d.designMode='on';</script>`, async (page) => {
    await page.frameLocator('#f').locator('body').click();
    await page.keyboard.type('zq81-secret', { delay: 12 });
    await page.waitForTimeout(1200);
  });
  say('T2', (await kit.steps(sessionId)).slice(1).map((s) => ({ f: s.fieldName, v: s.value, t: s.targetLabel, sel: s.selector?.element?.text ?? s.selector?.text })));
  const files = await kit.exportAll(review);
  say('T2 exports holding the secret', Object.entries(files).filter(([, t]) => t.includes('zq81')).map(([f]) => f));
  await review.close();
});
for (const [id, html, sel] of [
  ['T3', `<div class="editor"><div class="toolbar"><button type="button">Bold</button><button type="button">Italic</button></div><div class="ProseMirror" contenteditable="true" ${box}><p><br></p></div></div>`, '.ProseMirror'],
  ['T3b', `<div class="editor"><div class="toolbar"><button type="button">Bold</button></div><textarea rows="4"></textarea></div>`, 'textarea'],
  ['T3c', `<h1>New article</h1><p>Write below.</p><div class="editor"><div class="toolbar"><button type="button">Bold</button></div><div class="ProseMirror" contenteditable="true" ${box}><p><br></p></div></div>`, '.ProseMirror'],
]) {
  test(`${id} an editor with a toolbar, no name; the person goes on typing after "Name later"`, async () => {
    await run(id, html, async (page) => {
      await page.locator(sel).click();
      const seen = [];
      for (const w of ['One', ' two', ' three']) {
        await page.keyboard.type(w, { delay: 12 });
        await page.waitForTimeout(1300);
        const n = await prompts(page);
        seen.push(n);
        if (n) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
      }
      say(`${id} prompts and the page's text`, [seen, await page.locator(sel).evaluate((e) => e.value ?? e.innerText)]);
    });
  });
}
