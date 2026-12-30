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
const crypto = require('crypto');
const strip = (o) => JSON.parse(JSON.stringify(o, (k, v) => (['ms', 'id', 'sessionId', 'timestamp', 'path'].includes(k) ? undefined : v)).replace(/127\.0\.0\.1:\d+/g, 'HOST'));
for (const on of [false, true]) {
  test(`G1 ordinary recording, Capture locators ${on ? 'on' : 'off'}`, async () => {
    await kit.settings({ captureLocators: on });
    const { review, sessionId } = await kit.record('/G1', `<label>Name <input id="n"></label><textarea id="t" aria-label="Note"></textarea><select id="s" aria-label="Size"><option>S</option><option>M</option></select>
      <label><input type="checkbox" id="c">Agree</label><label><input type="radio" name="r" value="a">A</label><button type="button" id="go">Go</button><input type="password" id="pw" aria-label="Password"><input type="date" id="d" aria-label="Day">
      <p>Some text</p><div tabindex="0" id="card">Card <b>two</b></div><ul><li><h3>Phone</h3><button type="button">Add</button></li><li><h3>Tablet</h3><button type="button">Add</button></li></ul><form onsubmit="return false"><input id="q" name="q" aria-label="Search"><button>Find</button></form><div role="textbox" id="fake" aria-label="Fake">x</div>`, async (page) => {
      await kit.type(page, '#n', 'Ann'); await kit.type(page, '#t', 'line'); await page.locator('#s').selectOption('M'); await page.locator('#c').check(); await page.locator('[type=radio]').check();
      await page.locator('#go').click(); await kit.type(page, '#pw', 'abc'); await page.locator('#d').fill('2026-03-04'); await page.locator('#card').click(); await page.getByText('Some text').click();
      await page.getByRole('button', { name: 'Add' }).nth(1).click(); await page.locator('#q').click(); await page.keyboard.type('tea', { delay: 12 }); await page.keyboard.press('Enter'); await page.waitForTimeout(400);
      await page.locator('#card').click({ button: 'right' }); await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    });
    const steps = strip(await kit.steps(sessionId));
    say(`G1 ${on}`, steps.slice(1).map((s) => [s.action, s.fieldName, s.value, s.targetLabel]));
    steps.forEach((s, i) => say(`G1HASH ${on} ${i}`, [s.action, crypto.createHash('md5').update(JSON.stringify(s)).digest('hex')]));
    await review.close();
  });
}
const inputs = {
  'M1 user name above an unlinked password': '<div><div>User name</div><input id="i"></div><div><div>Password</div><input type="password"></div>',
  'M2 bare divs in a row': '<div>User name</div><input id="i"><div>Password</div><input type="password">',
  'M3 sentence above an email box': '<p>Sign in with your email and password</p><input id="i" placeholder="you@company.com">',
  'M4 only a heading about passwords': '<h2>Forgot your password?</h2><input id="i">',
  'M5 heading, then a labelled box': '<h2>Reset password</h2><label>Email <input id="i"></label>',
  'M6 help text under a box': '<input id="i"><small>Your password will be mailed to you</small>',
  'M7 token name': '<div>Token name</div><input id="i">',
  'M8 boarding pass': '<div>Boarding pass holder</div><input id="i">',
  'M9 PIN code, the Indian postcode, unlinked': '<div>PIN code</div><input id="i">',
  'M10 PIN code, linked': '<label>PIN code <input id="i"></label>',
  'M11 table with a header': '<table><tr><th>Secret Santa</th><th>Gift</th></tr><tr><td><input id="i"></td><td><input></td></tr></table>',
  'M12 search next to an account number': '<div>Account number</div><div>1234</div><input id="i" type="search">',
  'M13 comment under an author line': '<div>Author</div><input id="i">',
  'M14 floating label after the box': '<div style="position:relative"><input id="i"><span style="position:absolute;left:4px;top:2px">Password</span></div>',
};
for (const [id, html] of Object.entries(inputs)) {
  test(id, async () => {
    await kit.settings({ askFieldNames: false });
    await run(id.split(' ')[0], html, (page) => kit.type(page, '#i', 'ordinary words'));
  });
}
const secretNowhere = async (id, body, act, settings = {}) => {
  await kit.settings({ captureLocators: true, ...settings });
  const { review, sessionId } = await kit.record(`/${id}`, body, act);
  const steps = await kit.steps(sessionId);
  const stored = await review.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
  const places = { steps: JSON.stringify(steps), stored, ...(await kit.exportAll(review)) };
  say(id, { leaksIn: Object.keys(places).filter((k) => places[k].includes('zq81')), steps: steps.slice(1).map((s) => [s.action, s.fieldName, s.value, s.targetLabel]) });
  await review.close();
};
const pw = (extra = '') => `<div id="ed" contenteditable="true" aria-label="Password" ${box}></div>${extra}`;
const lockIt = (how) => `<script>ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ${how} } });</script>`;
const typeIt = async (page) => { await page.locator('#ed').click(); await page.keyboard.type('zq81', { delay: 12 }); await page.waitForTimeout(1100); await page.keyboard.type('-77', { delay: 12 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1200); };
test('K1 locked, name removed, then clicked, right-clicked, dragged, Escape', async () => {
  await secretNowhere('K1', `<div id="card" draggable="true" tabindex="0"><b>Vault</b>${pw()}</div><div id="z" ${box}>Zone</div>${lockIt("ed.contentEditable = 'false'; ed.removeAttribute('aria-label');")}<script>z.addEventListener('dragover', (e) => e.preventDefault());</script>`, async (page) => {
    await typeIt(page);
    await page.locator('#ed').click(); await page.locator('#card b').click(); await page.locator('#card').click({ button: 'right' }); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.locator('#card b').dragTo(page.locator('#z')); await page.waitForTimeout(500);
  });
});
test('K2 the page swaps the editor for a new element with the text', async () => {
  await secretNowhere('K2', `${pw()}${lockIt("const s = document.createElement('div'); s.id = 'shown'; s.tabIndex = 0; s.textContent = ed.textContent; ed.replaceWith(s);")}`, async (page) => { await typeIt(page); });
});
test('K3 the editor is in a web component inside a card', async () => {
  await secretNowhere('K3', `<div id="card" tabindex="0"><b>Vault</b><x-ed></x-ed></div><script>customElements.define('x-ed', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<div id="ed" contenteditable="true" aria-label="Password" style="min-height:40px;border:1px solid"></div>'; } });</script>`, async (page) => {
    await page.locator('#ed').click(); await page.keyboard.type('zq81-77', { delay: 12 }); await page.waitForTimeout(1100); await page.locator('#card b').click(); await page.waitForTimeout(400);
  });
});
test('K4 a secret already in the editor, never typed in; the card around it is clicked', async () => {
  await secretNowhere('K4', `<div id="card" tabindex="0"><b>Vault</b><div id="ed" contenteditable="true" aria-label="Password" ${box}>zq81-77</div></div>`, async (page) => { await page.locator('#card b').click(); await page.waitForTimeout(500); });
});
test('K5 replacing part of a secret, undo, paste', async () => {
  await secretNowhere('K5', pw(), async (page) => { await typeIt(page); await page.keyboard.press('Control+A'); await page.keyboard.press('Control+C'); await page.keyboard.press('End'); await page.keyboard.press('Control+V'); await page.waitForTimeout(1100); await page.keyboard.press('Control+Z'); await page.waitForTimeout(1100); });
});
test('K6 unlinked Password label over a text box, clicked around, Enter in a form', async () => {
  await secretNowhere('K6', `<form onsubmit="return false"><div tabindex="0" id="card"><label>Password</label><input id="pw" type="text"></div><button>Go</button></form>`, async (page) => { await kit.type(page, '#pw', 'zq81-77'); await page.keyboard.type('x'); await page.keyboard.press('Enter'); await page.locator('#card label').click(); await page.waitForTimeout(500); });
});
