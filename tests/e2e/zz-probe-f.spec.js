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
const inputs = {
  'M1 user name above an unlinked password': '<div><div>User name</div><input></div><div><div>Password</div><input type="password"></div>',
  'M2 bare divs in a row': '<div>User name</div><input><div>Password</div><input type="password">',
  'M3 sentence above an email box': '<p>Sign in with your email and password</p><input placeholder="you@company.com">',
  'M4 only a heading about passwords': '<h2>Forgot your password?</h2><input>',
  'M5 heading, then a labelled box': '<h2>Reset password</h2><label>Email <input></label>',
  'M6 help text under a box': '<div><input><small>Your password will be mailed to you</small></div>',
  'M7 token name': '<div>Token name</div><input>',
  'M8 boarding pass': '<div>Boarding pass holder</div><input>',
  'M9 PIN code, the Indian postcode, unlinked': '<div>PIN code</div><input>',
  'M11 table with a header': '<table><tr><th>Secret Santa</th><th>Gift</th></tr><tr><td><input></td><td><input></td></tr></table>',
  'M12 search under an account number': '<div>Account number</div><div>1234</div><input type="search">',
  'M13 author': '<div>Author</div><input>',
  'M14 floating label': '<div style="position:relative"><input><span style="position:absolute;left:4px;top:2px">Password</span></div>',
  'M15 two columns, user name left of password': '<div style="display:flex"><div><div>User name</div><input></div><div><div>Password</div><input type="password"></div></div>',
  'M16 placeholder user name under a heading Password reset': '<h3>Password reset</h3><input placeholder="User name">',
};
for (const [id, html] of Object.entries(inputs)) {
  test(id, async () => {
    await kit.settings({ askFieldNames: false });
    await run(id.split(' ')[0], html, async (page) => { await page.locator('input').first().click(); await ty(page, 'ordinary words'); });
  });
}
const more = {
  'E21 huge document, two places within half a second': [`<div id="ed" contenteditable="true" aria-label="Doc" ${box}><p id="a">Top.</p>${Array.from({ length: 12000 }, (_, i) => `<p>Colleague line <b>${i}</b> private</p>`).join('')}<p id="b">End.</p></div>`, async (p) => {
    await p.locator('#a').click(); await p.keyboard.press('End'); await p.keyboard.type(' one'); await p.evaluate(() => { const r = getSelection(); r.selectAllChildren(document.getElementById('b')); r.collapseToEnd(); }); await p.keyboard.type(' two'); await p.waitForTimeout(3000);
    say('E21 ms to read', await p.evaluate(() => { const t = performance.now(); void ed.innerText; return performance.now() - t; }));
  }],
  'E22 replace an emoji': [E('Mood 😀 today'), async (p) => { await p.locator('#ed').click(); await word(p, '😀'); await p.keyboard.insertText('😃'); await p.waitForTimeout(1200); }],
  'E23 move a word of somebody else\'s': [E('Meera leaves <b id="w" draggable="true">Friday</b> not Monday'), async (p) => { await p.locator('#ed').click(); await word(p, 'Friday'); const w = await p.locator('#w').boundingBox(); await p.mouse.move(w.x + 5, w.y + 5); await p.mouse.down(); await p.mouse.move(w.x + 100, w.y + 6, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(1200); }],
  'E24 rename on a click-to-edit title, Enter': [`${E('Sprint 14 plan')}<script>ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.contentEditable = 'false'; } });</script>`, async (p) => { await all(p); await p.keyboard.type('Sprint 15 plan', { delay: 12 }); await p.keyboard.press('Enter'); await p.waitForTimeout(1200); }],
  'E25 typing in a table cell that selects itself on click': [`${E('150')}<script>ed.addEventListener('focus', () => setTimeout(() => getSelection().selectAllChildren(ed), 0));</script>`, async (p) => { await p.locator('#ed').click(); await p.waitForTimeout(100); await ty(p, '175'); }],
};
for (const [id, [html, act]] of Object.entries(more)) {
  test(id, async () => {
    const steps = await run(id.split(' ')[0], html, async (page) => { await act(page); if (!id.startsWith('E21')) await shows(id.split(' ')[0], page); }).catch((e) => { say(id, String(e).slice(0, 300)); return []; });
    say(`${id.split(' ')[0]} lengths`, steps.map((s) => (s.v || '').length));
  });
}
