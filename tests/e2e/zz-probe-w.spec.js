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
const bar = (cmds) => cmds.map(([id, c, v]) => `<button type="button" id="${id}" onclick="document.execCommand('${c}', false, ${v ? `'${v}'` : 'null'})">${id}</button>`).join('');
const CMDS = [['bold', 'bold'], ['ul', 'insertUnorderedList'], ['ol', 'insertOrderedList'], ['h1', 'formatBlock', 'h1'], ['quote', 'formatBlock', 'blockquote'], ['indent', 'indent'], ['outdent', 'outdent'], ['right', 'justifyRight'],
  ['color', 'foreColor', '#c00'], ['back', 'hiliteColor', '#ff0'], ['size', 'fontSize', '5'], ['link', 'createLink', 'https://x.test/'], ['unlink', 'unlink'], ['clear', 'removeFormat'], ['strike', 'strikeThrough'], ['sup', 'superscript'], ['font', 'fontName', 'serif'], ['hr', 'insertHorizontalRule']];
const BAR = bar(CMDS);
const T = (inner, css = '') => `<style>${css}</style>${BAR}${E(inner)}<script>${nofocus} window.log = []; ed.addEventListener('beforeinput', (e) => log.push('b:' + e.inputType)); ed.addEventListener('input', (e) => log.push('i:' + e.inputType));</script>`;
const CAPS = 'h1{text-transform:uppercase}';
// An editor in the manner of ProseMirror: the browser types, shortcuts and "# " are the page's own DOM changes.
const PM = `<script>
  const block = () => { let n = getSelection().anchorNode; while (n && n.parentNode !== ed) n = n.parentNode; return n; };
  const turn = (tag) => { const b = block(); const s = getSelection(); const at = [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset]; const h = document.createElement(tag); h.append(...b.childNodes); b.replaceWith(h); try { s.setBaseAndExtent(...at); } catch {} };
  ed.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.altKey && e.code === 'Digit1') { e.preventDefault(); turn('h1'); }
    if (e.ctrlKey && !e.altKey && e.key === 'b') { e.preventDefault(); const r = getSelection().getRangeAt(0); if (!r.collapsed) { const b = document.createElement('b'); b.append(r.extractContents()); r.insertNode(b); getSelection().selectAllChildren(b); } }
    if (e.ctrlKey && e.shiftKey && e.code === 'Digit8') { e.preventDefault(); const ul = document.createElement('ul'); const ps = [...ed.children]; for (const p of ps) { const li = document.createElement('li'); li.append(...p.childNodes); ul.append(li); p.remove(); } ed.append(ul); getSelection().selectAllChildren(ul); }
  });
  ed.addEventListener('input', () => { const b = block(); if (b && /^#[ \\u00a0]/.test(b.textContent)) { b.firstChild.deleteData(0, 2); turn('h1'); } });
</script>`;
const MINE = `<p id="l">quarterly numbers from Meera</p><p>${MAIL}</p><p id="z">End</p>`;
const press = async (p, id, wait = 1100) => { await p.locator(`#${id}`).click(); await p.waitForTimeout(wait); };
const more = {
  'W1 every toolbar command on a colleague\'s sentence': [T(`<p>Top</p><p>${MAIL}</p><p id="z">End</p>`), async (p) => {
    await go(p); for (const [id] of CMDS.slice(0, -1)) { await sel(p, 'Meera', 'Friday'); await press(p, id, 950); } say('W1 events', await p.evaluate(() => log)); }],
  'W2 every toolbar command with a cursor only': [T(`<p>Top</p><p id="l">${MAIL}</p><p id="z">End</p>`), async (p) => {
    for (const [id] of CMDS) { await p.locator('#ed').getByText('leaves').first().click(); await press(p, id, 950); } }],
  'W3 everything selected, every command': [T(`<p>Top</p><p>${MAIL}</p><ul><li>milk</li><li>tea</li></ul><table><tr><td>a1</td><td>b2</td></tr></table>`), async (p) => {
    await go(p); for (const [id] of CMDS.slice(0, -1)) { await p.keyboard.press('Control+A'); await press(p, id, 950); } }],
  'W4 bold switched on and off in the middle of typing': [T(`<p>${MAIL}</p><p id="z">End</p>`), async (p) => {
    await p.locator('#z').click(); await p.keyboard.press('End'); await p.keyboard.type(' this is ', { delay: 12 }); await p.keyboard.press('Control+B'); await p.keyboard.type('very', { delay: 12 }); await p.keyboard.press('Control+B'); await ty(p, ' good'); }],
  'W5 own words formatted between two bursts': [T(`<p>${MAIL}</p><p id="z">End</p>`), async (p) => {
    await p.locator('#z').click(); await p.keyboard.press('End'); await ty(p, ' one two'); await word(p, 'one two'); await p.keyboard.press('Control+B'); await p.waitForTimeout(1000); await p.keyboard.press('End'); await ty(p, ' three'); }],
  'W6 typing, then a list, more items, then a heading': [T(`<p>${MAIL}</p><p id="z"><br></p>`), async (p) => {
    await p.locator('#z').click(); await press(p, 'ul'); await p.keyboard.type('milk', { delay: 12 }); await p.keyboard.press('Enter'); await p.keyboard.type('tea', { delay: 12 }); await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await press(p, 'h1'); await ty(p, 'Shopping'); }],
  'W7 format, then undo and redo': [T(`<p>${MAIL}</p><p id="z">End</p>`), async (p) => {
    await go(p); await sel(p, 'Meera', 'Friday'); await p.keyboard.press('Control+B'); await p.waitForTimeout(900); await p.keyboard.press('Control+Z'); await p.waitForTimeout(900); await p.keyboard.press('Control+Shift+Z'); await p.waitForTimeout(900); }],
  'W8 select a sentence, bold it, then type over it': [T(`<p>${MAIL}</p><p id="z">End of it</p>`), async (p) => {
    await go(p); await sel(p, 'End', 'it'); await p.keyboard.press('Control+B'); await ty(p, 'End of all'); }],
  'W9 bold a word quickly right after typing': [T(`<p>${MAIL}</p><p id="z">End</p>`), async (p) => {
    await p.locator('#z').click(); await p.keyboard.press('End'); await p.keyboard.type(' mine', { delay: 12 }); await sel(p, 'Meera', 'Friday'); await p.keyboard.press('Control+B'); await p.waitForTimeout(1200); }],
  'W10 rule and link in the middle of one\'s words': [T(`<p>${MAIL}</p><p id="z">End</p>`), async (p) => {
    await p.locator('#z').click(); await p.keyboard.press('End'); await ty(p, ' see the plan'); await word(p, 'plan'); await press(p, 'link'); await p.locator('#ed').press('Control+End'); await press(p, 'hr'); await ty(p, 'Bye now'); }],
  // headings shown in capitals
  'X1 toolbar heading on a colleague\'s line, nothing typed': [T(MINE, CAPS), async (p) => { await p.locator('#l').click(); await press(p, 'h1'); say('X1 events', await p.evaluate(() => log)); }],
  'X2 type at the end of the line, wait, heading': [T(MINE, CAPS), async (p) => { await p.locator('#l').click(); await p.keyboard.press('End'); await ty(p, ' ok'); await press(p, 'h1'); }],
  'X3 the same and type on': [T(MINE, CAPS), async (p) => { await p.locator('#l').click(); await p.keyboard.press('End'); await ty(p, ' ok'); await press(p, 'h1'); await ty(p, ' now'); }],
  'X4 heading first, then type': [T(MINE, CAPS), async (p) => { await p.locator('#l').click(); await press(p, 'h1'); await p.keyboard.press('End'); await ty(p, ' ok'); }],
  'X5 page shortcut, nothing typed': [E(MINE) + PM + `<style>${CAPS}</style>`, async (p) => { await p.locator('#l').click(); await p.keyboard.press('Control+Alt+Digit1'); await p.waitForTimeout(1200); }],
  'X6 page shortcut after typing in the line, then type on': [E(MINE) + PM + `<style>${CAPS}</style>`, async (p) => { await p.locator('#l').click(); await p.keyboard.press('End'); await ty(p, ' ok'); await p.keyboard.press('Control+Alt+Digit1'); await p.waitForTimeout(1200); await p.keyboard.press('End'); await ty(p, ' now'); }],
  'X7 page shortcut right after typing': [E(MINE) + PM + `<style>${CAPS}</style>`, async (p) => { await p.locator('#l').click(); await p.keyboard.press('End'); await p.keyboard.type(' ok', { delay: 12 }); await p.keyboard.press('Control+Alt+Digit1'); await p.waitForTimeout(1200); }],
  'X8 "# " in front of a colleague\'s line, capitals': [E(MINE) + PM + `<style>${CAPS}</style>`, async (p) => { await p.locator('#l').click(); await p.keyboard.press('Home'); await ty(p, '# '); }],
  'X9 "# " in front of a colleague\'s line, ordinary heading': [E(MINE) + PM, async (p) => { await p.locator('#l').click(); await p.keyboard.press('Home'); await ty(p, '# '); }],
  'X10 ordinary headings, typing before and after': [T(MINE), async (p) => { await p.locator('#l').click(); await p.keyboard.press('End'); await ty(p, ' ok'); await press(p, 'h1'); await ty(p, ' now'); }],
  'X11 page list and bold shortcuts over everything': [E(MINE) + PM, async (p) => { await all(p); await p.keyboard.press('Control+Shift+Digit8'); await p.waitForTimeout(1000); await p.keyboard.press('Control+A'); await p.keyboard.press('Control+B'); await p.waitForTimeout(1200); }],
  'X12 page bold on a colleague\'s words after typing next to them': [E(MINE) + PM, async (p) => { await p.locator('#l').click(); await p.keyboard.press('End'); await ty(p, ' ok'); await word(p, 'numbers from'); await p.keyboard.press('Control+B'); await p.waitForTimeout(1000); await p.keyboard.press('Control+End'); await ty(p, ' bye'); }],
  'X13 own heading in capitals, typed after the button': [T(`<p>${MAIL}</p><p id="z"><br></p>`, CAPS), async (p) => { await p.locator('#z').click(); await press(p, 'h1'); await ty(p, 'My title'); }],
  // the tester's own copying and pasting
  'Y1 copy a word with the keys and paste it at the end': [T(`<p>${MAIL}</p><p id="z">End</p>`), async (p) => { await go(p); await word(p, 'Friday'); await p.keyboard.press('Control+C'); await p.waitForTimeout(900); await p.locator('#z').click(); await p.keyboard.press('End'); await p.keyboard.type(' ', { delay: 12 }); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
  'Y2 copy, then paste over a selection': [T(`<p>Plan A for Tuesday noon</p><p id="z">Friday noon</p>`), async (p) => { await go(p); await word(p, 'Friday noon'); await p.keyboard.press('Control+C'); await word(p, 'Tuesday noon'); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
  'Y3 cut and paste elsewhere': [T(`<p id="l">one two three</p><p id="z">End</p>`), async (p) => { await go(p); await word(p, 'two '); await p.keyboard.press('Control+X'); await p.waitForTimeout(900); await p.locator('#z').click(); await p.keyboard.press('Home'); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
  'Y4 paste plain with Shift': [T(`<p>${MAIL}</p><p id="z">End</p>`), async (p) => { await paste(p, 'from the clipboard '); await p.locator('#z').click(); await p.keyboard.press('Home'); await p.keyboard.press('Control+Shift+V'); await p.waitForTimeout(1200); }],
  'Y5 the page pastes by itself': [T(`<p>${MAIL}</p><p id="z">End</p>`) + `<script>ed.addEventListener('paste', (e) => { e.preventDefault(); const r = getSelection().getRangeAt(0); r.deleteContents(); r.insertNode(document.createTextNode(e.clipboardData.getData('text/plain'))); r.collapse(false); });</script>`, async (p) => { await paste(p, 'from the clipboard'); await p.locator('#z').click(); await p.keyboard.press('End'); await p.keyboard.type(' ', { delay: 12 }); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
  'Y6 the page pastes by itself over a selection': [T(`<p>${MAIL}</p><p id="z">Draft 1</p>`) + `<script>ed.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });</script>`, async (p) => { await paste(p, 'Draft 2'); await go(p); await word(p, 'Draft 1'); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
  'Y7 paste, format all, paste again': [T(`<p>${MAIL}</p><p id="z">End</p>`), async (p) => { await paste(p, ' clip'); await p.locator('#z').click(); await p.keyboard.press('End'); await p.keyboard.press('Control+V'); await p.waitForTimeout(1000); await p.keyboard.press('Control+A'); await p.keyboard.press('Control+B'); await p.waitForTimeout(1000); await p.keyboard.press('Control+End'); await p.keyboard.press('Control+V'); await p.waitForTimeout(1200); }],
  // text a page button adds, after a copy or a selection
  'Z1 copy a sentence, then a button adds words by itself': [`<button type="button" id="s">add</button>${E(`<p>${MAIL}</p><p id="z">End</p>`)}<script>${nofocus} s.addEventListener('click', () => { z.append(' added by the page'); });</script>`, async (p) => { await go(p); await sel(p, 'Meera', 'Friday'); await p.keyboard.press('Control+C'); await press(p, 's', 1200); }],
  'Z2 the same, then type after it': [`<button type="button" id="s">add</button>${E(`<p>${MAIL}</p><p id="z">End</p>`)}<script>${nofocus} s.addEventListener('click', () => { z.append(' added by the page'); });</script>`, async (p) => { await go(p); await sel(p, 'Meera', 'Friday'); await p.keyboard.press('Control+C'); await press(p, 's', 1200); await p.locator('#z').click(); await p.keyboard.press('End'); await ty(p, ' mine'); }],
  'Z3 copy, then a button inserts at the end': [`<button type="button" id="s">add</button>${E(`<p>${MAIL}</p><p id="z">End</p>`)}<script>${nofocus} s.addEventListener('click', () => { getSelection().selectAllChildren(z); getSelection().collapseToEnd(); document.execCommand('insertText', false, ' :)'); });</script>`, async (p) => { await go(p); await sel(p, 'Meera', 'Friday'); await p.keyboard.press('Control+C'); await press(p, 's', 1200); }],
  'Z4 a button inserts over the selected words': [`<button type="button" id="s">add</button>${E(`<p>${MAIL}</p><p id="z">Draft 1</p>`)}<script>${nofocus} s.addEventListener('click', () => document.execCommand('insertText', false, 'Draft 2'));</script>`, async (p) => { await go(p); await word(p, 'Draft 1'); await press(p, 's', 1200); }],
  'Z5 type, a button adds a template below, type on': [`<button type="button" id="s">Template</button>${E(`<p id="z">Hi</p>`)}<script>${nofocus} s.addEventListener('click', () => { const t = document.createElement('p'); t.id = 't'; t.textContent = 'Template words by the page'; ed.append(t); });</script>`, async (p) => { await p.locator('#z').click(); await p.keyboard.press('End'); await ty(p, ' Tom'); await press(p, 's', 1200); await p.locator('#t').click(); await p.keyboard.press('End'); await ty(p, ' mine'); }],
  'Z6 a button puts a template in with insertHTML': [`<button type="button" id="s">Template</button>${E(`<p>${MAIL}</p><p id="z">Hi</p>`)}<script>${nofocus} s.addEventListener('click', () => document.execCommand('insertHTML', false, '<b>Template words</b>'));</script>`, async (p) => { await p.locator('#z').click(); await p.keyboard.press('End'); await press(p, 's', 1200); }],
};
for (const [id, [html, act]] of Object.entries(more)) test(id, async () => { await run(id.split(' ')[0], html, async (page) => { await act(page); await shows(id.split(' ')[0], page).catch(() => {}); }); });
