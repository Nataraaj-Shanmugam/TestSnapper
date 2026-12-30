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
const MAIL = "Meera's salary goes to 42 lakh and Tom leaves on Friday.";
const sel = (page, from, to) => page.evaluate(([a, b]) => { // select from the start of text a to the end of text b, across elements
  const ed = document.getElementById('ed'); const find = (x) => { const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const i = w.currentNode.data.indexOf(x); if (i >= 0) return [w.currentNode, i]; } };
  const s = find(a), e = find(b); getSelection().setBaseAndExtent(s[0], s[1], e[0], e[1] + b.length);
}, [from, to]);
const go = async (p) => { await p.locator('#ed').click(); };

const nofocus = "for (const b of document.querySelectorAll('button')) b.addEventListener('mousedown', (e) => e.preventDefault());";
const MAILS = 'On Monday Meera wrote: zq81 salary goes to 42 lakh.';
const reply = (script, inner = '<div id="z"><br></div>', extra = '') => `<button type="button" id="s">Show quoted text</button>${E(inner + extra, 'Reply')}<script>${nofocus} s.addEventListener('click', () => { ${script} });</script>`;
const ADD = `const q = document.createElement('blockquote'); q.textContent = '${MAILS}'; ed.append(q);`;
const press = async (p, id, wait = 1200) => { await p.locator(`#${id}`).click(); await p.waitForTimeout(wait); };
const start = async (p, t, wait) => { await p.locator('#z').click(); await ty(p, t, wait); };
const more = {
  'A1 type, show the quoted mail, type on': [reply(ADD), async (p) => { await start(p, 'Thanks'); await press(p, 's'); await ty(p, ' Tom'); }],
  'A2 type and show the quoted mail at once, nothing more typed': [reply(ADD), async (p) => { await start(p, 'Thanks', 100); await press(p, 's'); }],
  'A3 type, show the quoted mail, nothing more typed': [reply(ADD), async (p) => { await start(p, 'Thanks'); await press(p, 's'); }],
  'A4 show the quoted mail first, then type': [reply(ADD), async (p) => { await p.locator('#z').click(); await press(p, 's'); await ty(p, 'Thanks'); await ty(p, ' Tom'); }],
  'A5 the mail was there, hidden, and is shown': [reply(`q.hidden = false;`, '<div id="z"><br></div>', `<blockquote id="q" hidden>${MAILS}</blockquote>`), async (p) => { await start(p, 'Thanks'); await press(p, 's'); await ty(p, ' Tom'); }],
  'A6 the same with a details element the user opens': [E(`<div id="z"><br></div><details><summary>more</summary>${MAILS}</details>`, 'Reply'), async (p) => { await start(p, 'Thanks'); await p.locator('summary').click(); await p.waitForTimeout(1200); await p.locator('#z').click(); await p.keyboard.press('End'); await ty(p, ' Tom'); }],
  'A7 hiding the quoted mail again': [reply(`q.hidden = true;`, '<div id="z"><br></div>', `<blockquote id="q">${MAILS}</blockquote>`), async (p) => { await start(p, 'Thanks'); await press(p, 's'); await ty(p, ' Tom'); }],
  'A8 an empty line between': [reply(ADD, '<div id="z"><br></div><div><br></div><div>-- </div>'), async (p) => { await start(p, 'Thanks'); await press(p, 's'); await ty(p, ' Tom'); }],
  'B1 somebody else adds a line below while one types': [E('<p id="z">Agenda</p>', 'Shared notes'), async (p) => { await p.locator('#z').click(); await p.keyboard.press('End'); await p.keyboard.type(' one', { delay: 12 }); await p.evaluate(() => { const n = document.createElement('p'); n.textContent = 'zq81 a line by Meera'; ed.append(n); }); await ty(p, ' two'); }],
  'B2 the same between two bursts': [E('<p id="z">Agenda</p>', 'Shared notes'), async (p) => { await p.locator('#z').click(); await p.keyboard.press('End'); await ty(p, ' one'); await p.evaluate(() => { const n = document.createElement('p'); n.textContent = 'zq81 a line by Meera'; ed.append(n); }); await ty(p, ' two'); }],
  'B3 above': [E('<p id="z"><br></p>', 'Shared notes'), async (p) => { await p.locator('#z').click(); await ty(p, 'one'); await p.evaluate(() => { const n = document.createElement('p'); n.textContent = 'zq81 a line by Meera'; ed.prepend(n); }); await ty(p, ' two'); }],
  'B4 two lines down, with a line of others between': [E('<p id="z">Agenda</p><p>Old line</p>', 'Shared notes'), async (p) => { await p.locator('#z').click(); await p.keyboard.press('End'); await ty(p, ' one'); await p.evaluate(() => { const n = document.createElement('p'); n.textContent = 'zq81 a line by Meera'; ed.append(n); }); await ty(p, ' two'); }],
  'C1 the same reply in a plain text area': [`<button type="button" id="s">q</button><textarea id="ed" aria-label="Reply" rows="5"></textarea><script>${nofocus} s.addEventListener('click', () => { ed.value += '\\n${MAILS}'; });</script>`, async (p) => { await p.locator('#ed').click(); await ty(p, 'Thanks'); await press(p, 's'); await p.keyboard.press('Control+Home'); await p.keyboard.press('End'); await ty(p, ' Tom'); }],
  'C2 a name picked from a list': [`<button type="button" id="s">Meera Nair</button>${E('<p id="z"><br></p>', 'Reply')}<script>${nofocus} s.addEventListener('click', () => { z.textContent = z.textContent.replace('@Me', '@Meera Nair'); getSelection().selectAllChildren(z); getSelection().collapseToEnd(); });</script>`, async (p) => { await start(p, 'Ask @Me'); await press(p, 's'); await ty(p, ' today'); }],
};
for (const [id, [html, act]] of Object.entries(more)) test(id, async () => { await run(id.split(' ')[0], html, async (page) => { await act(page); await shows(id.split(' ')[0], page).catch(() => {}); }); });
test('D1 the quoted mail and the capitals heading, through to the exports', async () => {
  for (const [name, html, act] of [
    ['quote', reply(ADD), async (p) => { await start(p, 'Thanks'); await press(p, 's'); await ty(p, ' Tom'); }],
    ['quote at once', reply(ADD), async (p) => { await start(p, 'Thanks', 100); await press(p, 's'); }],
    ['capitals', `<style>h1{text-transform:uppercase}</style><button type="button" id="s">h1</button>${E('<p id="z">zq81 numbers</p>')}<script>${nofocus} s.addEventListener('click', () => document.execCommand('formatBlock', false, 'h1'));</script>`, async (p) => { await p.locator('#z').click(); await p.keyboard.press('End'); await ty(p, ' ok'); await press(p, 's'); }],
  ]) {
    const { review, sessionId } = await kit.record('/D1', html, act);
    const steps = await kit.steps(sessionId); const files = await kit.exportAll(review);
    say(`D1 ${name}`, { steps: steps.filter((s) => s.action === 'type').map((s) => s.value), exports: Object.keys(files).filter((f) => /zq81/i.test(files[f])) });
    await review.close();
  }
});
