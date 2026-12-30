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
const more = {
  // formatting and other commands that change no words
  'H1 bold somebody else\'s sentence': [E(`<p>${MAIL}</p>`), async (p) => { await go(p); await sel(p, 'Meera', 'Friday'); await p.keyboard.press('Control+B'); await p.waitForTimeout(1200); }],
  'H2 bold the whole of a long mail': [E(`<p>Dear all</p><p>${MAIL}</p>`), async (p) => { await all(p); await p.keyboard.press('Control+B'); await p.waitForTimeout(1200); }],
  'H3 bold from a toolbar button': [`<button type="button" id="b">B</button>${E(`<p>${MAIL}</p>`)}<script>b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', () => document.execCommand('bold'));</script>`, async (p) => { await go(p); await sel(p, 'Meera', 'Friday'); await p.locator('#b').click(); await p.waitForTimeout(1200); }],
  'H4 type, then select a mail and press italic on the toolbar': [`<button type="button" id="b">I</button>${E(`<p id="t"><br></p><p>${MAIL}</p>`)}<script>b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', () => document.execCommand('italic'));</script>`, async (p) => { await p.locator('#t').click(); await ty(p, 'Ok'); await sel(p, 'Meera', 'Friday'); await p.locator('#b').click(); await p.waitForTimeout(1200); }],
  'H5 a link put on a selected word by the page on Ctrl+K': [`${E(`<p>${MAIL}</p>`)}<script>ed.addEventListener('keydown', (e) => { if (e.key === 'k' && e.ctrlKey) { e.preventDefault(); document.execCommand('createLink', false, 'https://x.test/'); } });</script>`, async (p) => { await go(p); await sel(p, 'Meera', 'lakh'); await p.keyboard.press('Control+K'); await p.waitForTimeout(1200); }],
  'H6 own words made bold': [E(''), async (p) => { await go(p); await ty(p, 'my own words'); await p.keyboard.press('Control+A'); await p.keyboard.press('Control+B'); await p.waitForTimeout(1200); }],
  'H7 copy somebody else\'s sentence': [E(`<p>${MAIL}</p>`), async (p) => { await go(p); await sel(p, 'Meera', 'Friday'); await p.keyboard.press('Control+C'); await p.waitForTimeout(1200); }],
  'H8 select, then change of mind, type at the end': [E(`<p>${MAIL}</p><p id="z">End</p>`), async (p) => { await go(p); await sel(p, 'Meera', 'Friday'); await p.keyboard.press('Control+C'); await p.locator('#z').click(); await p.keyboard.press('End'); await ty(p, ' noted'); }],
  // replacing across formatted parts
  'J1 a phrase over bold, link and plain': [E(`<p>${MAIL}</p><p>See <b>Draft</b> <a href="#x">one</a> of the plan today</p>`), async (p) => { await go(p); await sel(p, 'Draft', 'of the'); await ty(p, 'Draft two of the'); }],
  'J2 half a bold word': [E(`<p>${MAIL}</p><p>Tues<b>day</b> at noon</p>`), async (p) => { await go(p); await sel(p, 'Tues', 'day'); await ty(p, 'Thursday'); }],
  'J3 across two paragraphs': [E(`<p>${MAIL}</p><p>First line old</p><p>Second line old</p>`), async (p) => { await go(p); await sel(p, 'line old', 'Second'); await ty(p, 'line new and Second'); }],
  'J4 across a list': [E(`<p>${MAIL}</p><ul><li>milk</li><li>tea</li><li>rice</li></ul>`), async (p) => { await go(p); await sel(p, 'tea', 'tea'); await ty(p, 'toast'); }],
  'J5 upper-case style and a hidden word': [E(`<p>${MAIL}</p><p style="text-transform:uppercase">straße alt</p><p>Meet <span style="display:none">hidden</span> Tuesday noon</p>`), async (p) => { await go(p); await sel(p, 'Tuesday noon', 'Tuesday noon'); await ty(p, 'Thursday noon'); }],
  'J6 family emoji': [E(`Us 👨‍👩‍👧 here`), async (p) => { await go(p); await word(p, '👨‍👩‍👧'); await p.keyboard.insertText('👨‍👩‍👦'); await p.waitForTimeout(1200); }],
  // scripts without spaces, and with
  'L1 Japanese': [E('明日の会議は中止です'), async (p) => { await go(p); await word(p, '中止'); await p.keyboard.insertText('中国'); await p.waitForTimeout(1200); }],
  'L2 Thai': [E('ฉันไปโรงเรียนวันจันทร์'), async (p) => { await go(p); await word(p, 'วันจันทร์'); await p.keyboard.insertText('วันอังคาร'); await p.waitForTimeout(1200); }],
  'L3 Chinese, whole': [E('第一版草稿'), async (p) => { await all(p); await p.keyboard.insertText('第二版草稿'); await p.waitForTimeout(1200); }],
  'L4 Tamil': [E('நாளை கூட்டம் உண்டு'), async (p) => { await go(p); await word(p, 'கூட்டம்'); await p.keyboard.insertText('கூடுதல்'); await p.waitForTimeout(1200); }],
  'L5 Hindi': [E('कल बैठक है'), async (p) => { await go(p); await word(p, 'बैठक'); await p.keyboard.insertText('बैठकें'); await p.waitForTimeout(1200); }],
  'L6 Arabic': [E('الاجتماع يوم الثلاثاء'), async (p) => { await go(p); await word(p, 'الثلاثاء'); await p.keyboard.insertText('الاربعاء'); await p.waitForTimeout(1200); }],
  // words beside it with no space in the markup
  'N1 cells side by side, a neighbour with a private word': [`<div id="ed" contenteditable="true" aria-label="Sheet" ${box}><span style="display:inline-block;width:90px">Salary42</span><span id="c" style="display:inline-block;width:90px">x</span><span style="display:inline-block;width:90px">Private</span></div>`, async (p) => { await p.locator('#c').click(); await word(p, 'x'); await ty(p, 'mine'); }],
  'N2 text dropped from outside while a sentence is selected': [`<div id="out" draggable="true">OUTSIDE</div>${E(`<p>Top</p><p>${MAIL}</p><p id="z">Bottom end here</p>`)}<script>out.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'dropped words'));</script>`, async (p) => { await go(p); await sel(p, 'Top', 'Top'); const o = await p.locator('#out').boundingBox(); const z = await p.locator('#z').boundingBox(); await p.mouse.move(o.x + 5, o.y + 5); await p.mouse.down(); await p.mouse.move(o.x + 30, o.y + 10, { steps: 4 }); await p.mouse.move(z.x + 40, z.y + 8, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(1200); }],
  'N3 a chat message that is only a sign': [`${E('', 'Message')}<button type="button" id="s">Send</button><script>s.addEventListener('mousedown', (e) => e.preventDefault()); s.addEventListener('click', () => { ed.textContent = ''; });</script>`, async (p) => { await go(p); await p.keyboard.type('1.', { delay: 12 }); await p.locator('#s').click(); await p.waitForTimeout(1200); }],
};
for (const [id, [html, act]] of Object.entries(more)) test(id, async () => { await run(id.split(' ')[0], html, async (page) => { await act(page); await shows(id.split(' ')[0], page).catch(() => {}); }); });
