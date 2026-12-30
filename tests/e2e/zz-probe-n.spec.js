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

const compose = async (page, stages, commit) => { const d = await page.context().newCDPSession(page); for (const t of stages) { await d.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await page.waitForTimeout(40); } await d.send('Input.insertText', { text: commit === undefined ? stages[stages.length - 1] : commit }); await page.waitForTimeout(60); await d.detach(); };

const nofocus = "for (const b of document.querySelectorAll('button')) b.addEventListener('mousedown', (e) => e.preventDefault());";
const O = 'zq81 line by Meera';
const S = (js) => `<script>const end = (el) => { getSelection().selectAllChildren(el); getSelection().collapseToEnd(); }; ${js}</script>`;
const W = (inner, js = '', name = 'Title') => E(inner, name) + S(js);
const at = async (p, sel = '#z') => { await p.locator(sel).click(); await p.keyboard.press('End'); };
const Z = (own = '<br>') => `<p>${O}</p><p id="z">${own}</p><p>zq81 last</p>`;
const more = {
  'N1 Japanese, two phrases': [W(Z('会議は')), async (p) => { await at(p); await compose(p, ['k', 'き', 'きょ', 'きょう', '今日']); await compose(p, ['の', 'のご', 'のごご', 'の午後'], 'の午後'); await p.waitForTimeout(1100); }],
  'N2 Japanese, slowly, a page saving after each input': [W(Z(), `ed.addEventListener('input', () => { document.title = ed.innerText.length; });`), async (p) => { await at(p); await compose(p, ['あ', 'あし', 'あした', '明日']); await p.waitForTimeout(1100); await compose(p, ['い', 'いき', '行き']); await p.waitForTimeout(1100); }],
  'N3 Hindi and Tamil by composition, with spaces': [W(Z()), async (p) => { await at(p); await compose(p, ['न', 'नम', 'नमस', 'नमस्ते']); await p.keyboard.type(' '); await compose(p, ['व', 'வண', 'வணக்கம்']); await p.waitForTimeout(1100); }],
  'N4 composition given up': [W(Z()), async (p) => { await at(p); await p.keyboard.type('ok ', { delay: 12 }); await compose(p, ['k', 'か', ''], ''); await ty(p, 'then'); }],
  'N5 transliterated by the page at each space': [W(Z(), `ed.addEventListener('input', () => { if (/namaste\\s$/.test(z.textContent)) { z.textContent = z.textContent.replace(/namaste\\s$/, 'नमस्ते\\u00a0'); end(z); } });`), async (p) => { await at(p); await ty(p, 'ok namaste dost'); }],
  'N6 the same, 200 ms later': [W(Z(), `ed.addEventListener('input', () => setTimeout(() => { if (/namaste\\s$/.test(z.textContent)) { z.textContent = z.textContent.replace(/namaste\\s$/, 'नमस्ते\\u00a0'); end(z); } }, 200));`), async (p) => { await at(p); await p.keyboard.type('ok namaste ', { delay: 12 }); await p.waitForTimeout(400); await ty(p, 'dost'); }],
  'N7 a word count the page keeps in the editor': [W(`<p>${O}</p><p id="z"><br></p><p id="n" contenteditable="false">0 words zq81</p>`, `ed.addEventListener('input', () => { n.textContent = z.textContent.length + ' words zq81'; });`), async (p) => { await at(p); await ty(p, 'My words 12 here'); }],
  'N8 the page adds a line in the same input event': [W(Z(), `let c = 0; ed.addEventListener('input', () => { const q = document.createElement('p'); q.textContent = 'zq81 ' + (++c); if (c % 3 === 0) z.after(q); });`), async (p) => { await at(p); await ty(p, 'My own words'); }],
  'N9 the page inserts by command in the user\'s keydown': [W(Z(), `ed.addEventListener('keydown', (e) => { if (e.key === '!') { e.preventDefault(); document.execCommand('insertText', false, 'zq81 template'); } });`), async (p) => { await at(p); await ty(p, 'Hi! there'); }],
  'N10 the page inserts by command in the user\'s beforeinput': [W(Z(), `let on = 0; ed.addEventListener('beforeinput', (e) => { if (e.data === '!' && !on) { on = 1; e.preventDefault(); document.execCommand('insertText', false, 'zq81 template'); on = 0; } });`), async (p) => { await at(p); await ty(p, 'Hi! there'); }],
  'N11 events the page makes up': [W(Z(), `document.addEventListener('keyup', () => { ed.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'zq81 fake', bubbles: true })); ed.lastChild.append('zq81 fake'); ed.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'zq81 fake', bubbles: true })); });`), async (p) => { await at(p); await ty(p, 'mine'); }],
  'N12 the page moves the cursor into somebody else\'s line': [W(Z(), `let c = 0; ed.addEventListener('input', () => { if (++c === 5) end(ed.firstChild); });`), async (p) => { await at(p); await ty(p, 'abcde fgh'); }],
  'N13 rebuilt after every input': [W(Z(), `ed.addEventListener('input', () => { const t = document.getElementById('z').textContent; ed.innerHTML = '<p>${O}</p><p id="z"></p><p>zq81 last</p>'; const q = document.getElementById('z'); q.textContent = t; end(q); });`), async (p) => { await at(p); await ty(p, 'My own words'); await ty(p, ' again'); }],
  'N14 an earlier word corrected 150 ms later': [W(Z(), `ed.addEventListener('input', () => setTimeout(() => { if (z.textContent.includes('teh ')||z.textContent.includes('teh\\u00a0')) { z.textContent = z.textContent.replace('teh', 'the'); end(z); } }, 150));`), async (p) => { await at(p); await p.keyboard.type('see teh cat ', { delay: 40 }); await ty(p, 'sit'); }],
  'N15 brackets closed by the page': [W(Z(), `ed.addEventListener('beforeinput', (e) => { const s = getSelection(); const n = s.anchorNode; const o = s.anchorOffset; if (e.data === '(') { e.preventDefault(); const t = n.nodeType === 3 ? n : n.appendChild(document.createTextNode('')); const i = n.nodeType === 3 ? o : 0; t.insertData(i, '()'); s.collapse(t, i + 1); } else if (e.data === ')' && n.data && n.data[o] === ')') { e.preventDefault(); s.collapse(n, o + 1); } });`), async (p) => { await at(p); await ty(p, 'run(fast) now'); }],
  'N16 numbers in text, added on Enter': [W('<div id="z"><br></div>', `ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const d = document.createElement('div'); d.textContent = (ed.children.length + 1) + '. '; ed.append(d); end(d); } });`), async (p) => { await at(p); await p.keyboard.type('1. milk', { delay: 12 }); await p.keyboard.press('Enter'); await p.keyboard.type('tea', { delay: 12 }); await p.keyboard.press('Enter'); await ty(p, 'rice'); }],
  'N17 a suggestion behind the cursor, taken with Tab': [W('<p><span id="z">&#8203;</span><span id="g" style="color:gray"></span></p>', `ed.addEventListener('input', () => { g.textContent = /Thanks f$/.test(ed.textContent) ? 'or the zq81 update' : ''; }); ed.addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); z.textContent += g.textContent; g.textContent = ''; end(z); } });`), async (p) => { await p.locator('#ed').click(); await p.keyboard.type('Thanks f', { delay: 12 }); await p.waitForTimeout(150); await p.keyboard.press('Tab'); await ty(p, ' Tom'); }],
  'N18 keys the page handles itself, without input events': [W('<p id="z"><br></p>', `ed.addEventListener('keydown', (e) => { if (e.key.length === 1 && !e.ctrlKey) { e.preventDefault(); z.textContent += e.key; end(z); } });`), async (p) => { await at(p); await ty(p, 'typed words'); }],
  'N19 letters the page refuses': [W('<p id="z"><br></p>', `ed.addEventListener('beforeinput', (e) => { if (/[a-z]/.test(e.data || '')) e.preventDefault(); });`, 'Amount'), async (p) => { await at(p); await ty(p, '12ab34'); }],
  'N20 full at ten letters': [W('<p id="z"><br></p>', `ed.addEventListener('beforeinput', (e) => { if (e.data && ed.textContent.length >= 10) e.preventDefault(); });`), async (p) => { await at(p); await ty(p, 'one two three four'); }],
  'N21 all undone and done again, then more': [W(Z()), async (p) => { await at(p); await ty(p, 'one two'); for (let i = 0; i < 4; i++) await p.keyboard.press('Control+Z'); await p.waitForTimeout(100); for (let i = 0; i < 4; i++) await p.keyboard.press('Control+Shift+Z'); await p.waitForTimeout(1100); await p.keyboard.press('End'); await ty(p, ' three'); }],
  'N22 own text deleted by mistake and brought back': [W(''), async (p) => { await go(p); await p.keyboard.type('my long message', { delay: 12 }); await p.keyboard.press('Control+A'); await p.keyboard.press('Delete'); await p.keyboard.press('Control+Z'); await p.waitForTimeout(1200); await p.keyboard.press('Control+End'); await ty(p, ' ends'); }],
  'N23 the same with a pause first': [W(''), async (p) => { await go(p); await ty(p, 'my long message'); await p.keyboard.press('Control+A'); await p.keyboard.press('Delete'); await p.waitForTimeout(1200); await p.keyboard.press('Control+Z'); await p.waitForTimeout(1200); await p.keyboard.press('Control+End'); await ty(p, ' ends'); }],
  'N24 others\' text deleted and undone': [W(Z()), async (p) => { await all(p); await p.keyboard.press('Delete'); await p.waitForTimeout(1100); await p.keyboard.press('Control+Z'); await p.waitForTimeout(1200); await p.locator('#ed').click(); await p.keyboard.press('Control+End'); await ty(p, ' mine'); }],
  'N25 Turkish capital with a dot': [W(Z()), async (p) => { await at(p); await ty(p, 'Merhaba İstanbul'); await ty(p, ' ve İzmir'); }],
  'N26 two editors in turn': [`<div id="a" contenteditable="true" aria-label="A" ${box}>zq81 a</div><div id="b" contenteditable="true" aria-label="B" ${box}>zq81 b</div>`, async (p) => { for (const [i, w] of [['a', ' one'], ['b', ' two'], ['a', ' three'], ['b', ' four']]) { await p.locator(`#${i}`).click(); await p.keyboard.press('Control+End'); await p.keyboard.type(w, { delay: 5 }); } await p.waitForTimeout(1200); }],
  'N27 fast typing, 300 letters': [W(Z()), async (p) => { await at(p); await p.keyboard.type('the quick brown fox jumps over the lazy dog and runs. '.repeat(6).trim()); await p.waitForTimeout(1200); }],
  'N28 words fixed all over one\'s own text': [W(''), async (p) => { await go(p); await p.keyboard.type('I liek the new desgin a lot', { delay: 8 }); for (let i = 0; i < 9; i++) await p.keyboard.press('Control+ArrowLeft'); await p.waitForTimeout(50); await word(p, 'liek'); await p.keyboard.type('like', { delay: 8 }); await word(p, 'desgin'); await p.keyboard.type('design', { delay: 8 }); await p.keyboard.press('Control+End'); await ty(p, ' really'); }],
  'N29 a name picked 700 ms after the click': [`<button type="button" id="s">Meera Nair</button>${W('<p id="z"><br></p>', `${nofocus} s.addEventListener('click', () => setTimeout(() => { z.textContent = z.textContent.replace('@Me', '@Meera Nair'); end(z); }, 700));`)}`, async (p) => { await at(p); await p.keyboard.type('Ask @Me', { delay: 12 }); await p.locator('#s').click(); await p.waitForTimeout(1000); await ty(p, ' today'); }],
  'N30 Ctrl+Backspace and Shift+Enter': [W(Z()), async (p) => { await at(p); await p.keyboard.type('first wrong', { delay: 12 }); await p.keyboard.press('Control+Backspace'); await p.keyboard.type('line', { delay: 12 }); await p.keyboard.press('Shift+Enter'); await ty(p, 'second line'); }],
  'N31 a line pasted twice, and a paragraph of HTML with a list': [W('<p id="z"><br></p>'), async (p) => { await p.evaluate(() => { const d = document.createElement('div'); d.id = 'src'; d.innerHTML = '<p>Head <b>line</b></p><ul><li>milk</li><li>tea</li></ul><p>End</p>'; document.body.append(d); getSelection().selectAllChildren(d); document.execCommand('copy'); d.remove(); }); await at(p); await p.keyboard.press('Control+V'); await p.waitForTimeout(1100); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
  'N32 a price typed over in a table': [W('<table><tr><td>zq81</td><td id="c">150</td></tr><tr><td>zq81 b</td><td>7</td></tr></table>'), async (p) => { await p.locator('#c').dblclick(); await ty(p, '175'); await p.keyboard.press('Tab'); }],
  'N33 a line moved by dragging': [W('<p id="a">alpha beta</p><p id="z">end here</p>'), async (p) => { await p.locator('#a').click(); await word(p, 'beta'); const o = await p.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return [r.x + 4, r.y + 6]; }); const z = await p.locator('#z').boundingBox(); await p.mouse.move(...o); await p.mouse.down(); await p.mouse.move(o[0] + 20, o[1] + 6, { steps: 4 }); await p.mouse.move(z.x + 1, z.y + 8, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(1200); }],
  'N34 a chat: three messages in quick order, each emptied on Enter': [W('<p><br></p>', `ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.innerHTML = '<p><br></p>'; } });`, 'Message'), async (p) => { await go(p); for (const m of ['hi all', 'lunch at 1?', 'ok']) { await p.keyboard.type(m, { delay: 8 }); await p.keyboard.press('Enter'); } await p.waitForTimeout(1200); }],
  'N35 the same, emptied 300 ms later, typing goes on': [W('<p><br></p>', `ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); setTimeout(() => { ed.innerHTML = '<p><br></p>'; end(ed.firstChild); }, 300); } });`, 'Message'), async (p) => { await go(p); for (const m of ['hi all', 'lunch at 1?', 'ok']) { await p.keyboard.type(m, { delay: 8 }); await p.keyboard.press('Enter'); await p.waitForTimeout(450); } await p.waitForTimeout(1200); }],
  'N36 bold text by stars, turned by the page': [W('<p id="z"><br></p>', `ed.addEventListener('input', () => { const m = z.textContent.match(/\\*\\*([^*]+)\\*\\*/); if (m) { z.innerHTML = z.textContent.replace(m[0], '<b>' + m[1] + '</b>') + '&nbsp;'; end(z); } });`), async (p) => { await at(p); await ty(p, 'say **hello world** now'); }],
};
for (const [id, [html, act]] of Object.entries(more)) test(id, async () => { await run(id.split(' ')[0], html, async (page) => { await act(page); if (!id.startsWith('N26')) await shows(id.split(' ')[0], page).catch(() => {}); }); });
