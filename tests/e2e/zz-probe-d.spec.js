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
const all = async (page) => { await page.locator('#ed').click(); await page.keyboard.press('Control+A'); };
const ty = async (page, t, wait = 1200) => { await page.keyboard.type(t, { delay: 12 }); await page.waitForTimeout(wait); };
const word = (page, w) => page.evaluate((x) => {
  const walk = document.createTreeWalker(document.getElementById('ed'), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) { const i = walk.currentNode.data.indexOf(x); if (i >= 0) { const r = document.createRange(); r.setStart(walk.currentNode, i); r.setEnd(walk.currentNode, i + x.length); getSelection().removeAllRanges(); getSelection().addRange(r); return; } }
}, w);
const shows = async (id, page) => say(`${id} page shows`, await page.locator('#ed').innerText());
const paste = (page, text) => page.evaluate((t) => {
  // A trusted paste needs the clipboard; copy from a text box, then press Ctrl+V.
  const a = document.createElement('textarea'); a.value = t; a.id = 'clip'; document.body.append(a); a.select(); document.execCommand('copy'); a.remove();
}, text);
const cases = {
  'E1 replace all, same first letter': [E('Draft 1'), async (p) => { await all(p); await ty(p, 'Draft 2'); }],
  'E2 replace a word, same first letter': [E('Meet on Tuesday at noon'), async (p) => { await p.locator('#ed').click(); await word(p, 'Tuesday'); await ty(p, 'Thursday'); }],
  'E3 replace all, other first letter': [E('Draft 1'), async (p) => { await all(p); await ty(p, 'Final'); }],
  'E4 paste over all, alike': [E('Order 1001 is late'), async (p) => { await paste(p, 'Order 1002 is late'); await all(p); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
  'E5 paste into empty': [E(''), async (p) => { await paste(p, 'Order 1002 is late'); await p.locator('#ed').click(); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
  'E6 type, pause, undo': [E('Base'), async (p) => { await p.locator('#ed').click(); await p.keyboard.press('End'); await ty(p, ' wrong words'); for (let i = 0; i < 3; i++) await p.keyboard.press('Control+Z'); await p.waitForTimeout(1200); }],
  'E7 type, undo in the same pause, type again': [E('Base'), async (p) => { await p.locator('#ed').click(); await p.keyboard.press('End'); await ty(p, ' wrong', 200); for (let i = 0; i < 3; i++) await p.keyboard.press('Control+Z'); await ty(p, ' right'); }],
  'E8 fix a letter inside own text': [E('Base'), async (p) => { await p.locator('#ed').click(); await p.keyboard.press('End'); await ty(p, ' helo'); await p.keyboard.press('ArrowLeft'); await ty(p, 'l'); }],
  'E9 fix a letter in somebody else\'s text': [E('I recieve mail'), async (p) => { await p.locator('#ed').click(); await word(p, 'ie'); await ty(p, 'ei'); }],
  'E10 delete own text after a pause': [E(''), async (p) => { await p.locator('#ed').click(); await ty(p, 'hello world'); for (let i = 0; i < 6; i++) await p.keyboard.press('Backspace'); await p.waitForTimeout(1200); }],
  'E11 delete all own text after a pause': [E(''), async (p) => { await p.locator('#ed').click(); await ty(p, 'hello'); await p.keyboard.press('Control+A'); await p.keyboard.press('Delete'); await p.waitForTimeout(1200); }],
  'E12 delete somebody else\'s text only': [E('Meera moves to Pune'), async (p) => { await all(p); await p.keyboard.press('Delete'); await p.waitForTimeout(1200); }],
  'E13 replace a word through the browser (autocorrect)': [E('I recieve mail'), async (p) => { await p.locator('#ed').click(); await word(p, 'recieve'); await p.evaluate(() => document.execCommand('insertText', false, 'receive')); await p.waitForTimeout(1200); }],
  'E14 autocorrect of own text': [E(''), async (p) => { await p.locator('#ed').click(); await ty(p, 'I recieve', 200); await word(p, 'recieve'); await p.evaluate(() => document.execCommand('insertText', false, 'receive')); await p.waitForTimeout(1200); }],
  'E15 mention picked with a click': [`${E('')}<button type="button" id="pick">Meera Nair</button><script>pick.addEventListener('mousedown', (e) => e.preventDefault()); pick.addEventListener('click', () => { ed.textContent = ed.textContent.replace('@me', '@Meera Nair'); getSelection().selectAllChildren(ed); getSelection().collapseToEnd(); });</script>`, async (p) => { await p.locator('#ed').click(); await ty(p, 'Hi @me', 200); await p.locator('#pick').click(); await ty(p, ' ok'); }],
  'E16 a colleague types elsewhere meanwhile': [`<div id="ed" contenteditable="true" aria-label="Doc" ${box}><p id="a">Top line</p><p id="b">Other line</p></div><script>let n = 0; setInterval(() => { if (n < 40) b.textContent += ' w' + (n++); }, 60);</script>`, async (p) => { await p.locator('#a').click(); await p.keyboard.press('End'); await ty(p, ' and my own words here', 1300); }],
  'E17 bold and a list made from "- "': [`${E('')}<script>ed.addEventListener('input', () => { if (/^-\\s/.test(ed.textContent)) { ed.innerHTML = '<ul><li id="li"><br></li></ul>'; getSelection().collapse(li, 0); } });</script>`, async (p) => { await p.locator('#ed').click(); await ty(p, '- milk', 100); await p.keyboard.press('Control+B'); await ty(p, ' and tea'); }],
  'E18 several lines': [E(''), async (p) => { await p.locator('#ed').click(); await p.keyboard.type('One', { delay: 12 }); await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await ty(p, 'Two'); }],
  'E19 cut and paste a sentence of one\'s own': [E(''), async (p) => { await p.locator('#ed').click(); await ty(p, 'alpha beta'); await word(p, 'alpha '); await p.keyboard.press('Control+X'); await p.keyboard.press('End'); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
};
for (const [id, [html, act]] of Object.entries(cases)) {
  test(id, async () => { await run(id.replace(/[^\w]+/g, '-'), html, async (page) => { await act(page); await shows(id.split(' ')[0], page); }); });
}
test('E20 composition, as Tamil, Hindi and Japanese keyboards do', async () => {
  await run('E20', E('Note: ', 'Message'), async (page) => {
    await page.locator('#ed').click(); await page.keyboard.press('End');
    const c = await page.context().newCDPSession(page);
    for (const t of ['வ', 'வண', 'வணக்', 'வணக்கம்']) { await c.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await page.waitForTimeout(60); }
    await c.send('Input.insertText', { text: 'வணக்கம்' });
    await ty(page, ' ok');
    await shows('E20', page);
  });
});
