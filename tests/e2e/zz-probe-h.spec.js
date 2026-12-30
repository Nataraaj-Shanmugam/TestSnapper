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
const secretNowhere = async (id, body, act, settings = {}) => {
  await kit.settings({ captureLocators: true, ...settings });
  const { review, sessionId } = await kit.record(`/${id}`, body, act);
  const steps = await kit.steps(sessionId);
  const stored = await review.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
  const places = { steps: JSON.stringify(steps), stored, ...(await kit.exportAll(review)) };
  say(id, { leaksIn: Object.keys(places).filter((k) => places[k].includes('zq81')), steps: steps.slice(1).map((s) => [s.action, s.fieldName, s.value, s.targetLabel]) });
  await review.close();
};
const names = ['What is your PIN?', 'What is your password?', "What's your social security number?", 'What is your date of birth?', 'Password. Forgot?', 'Password (type it twice)', "To continue, confirm it's you with your password",
  'Step 2 of 3: choose a password', 'Check your phone, then enter the OTP', 'Mobile number / PIN', 'Lost card PIN', 'Password', 'Enter your OTP', 'Transaction password'];
test('P1 text boxes and editors under words that name a secret but are not linked to them', async () => {
  await kit.settings({ askFieldNames: false });
  for (const kind of ['input', 'editor']) {
    const field = kind === 'input' ? '<input>' : `<div contenteditable="true" ${box}></div>`;
    await run(`P1-${kind}`, names.map((n) => `<section><p>${n}</p>${field}</section>`).join(''), async (page) => {
      const all = page.locator(kind === 'input' ? 'input' : '[contenteditable]');
      for (let i = 0; i < names.length; i++) { await all.nth(i).click(); await page.keyboard.type(`zq81-${i}`, { delay: 8 }); }
      await page.waitForTimeout(1200);
    });
  }
});
test('P2 "What is your PIN?" through to the exports', async () => {
  await secretNowhere('P2', '<section><p>What is your PIN?</p><input></section><button type="button">Next</button>', async (page) => { await page.locator('input').click(); await page.keyboard.type('zq81-4', { delay: 12 }); await page.getByRole('button', { name: 'Next' }).click(); await page.waitForTimeout(500); }, { askFieldNames: false });
});
const card = (inner, attrs = '') => `<div id="card" tabindex="0" ${attrs} style="padding:30px;border:1px solid"><b>Vault</b>${inner}</div><div id="z" ${box}>Zone</div><script>z.addEventListener('dragover', (e) => e.preventDefault());</script>`;
const around = async (page) => { const at = { position: { x: 8, y: 8 } }; await page.locator('#card').click(at); await page.waitForTimeout(100); await page.locator('#card').click({ ...at, button: 'right' }); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.locator('#card b').dragTo(page.locator('#z')); await page.waitForTimeout(500); };
const filled = {
  Q1: `<div contenteditable="true" aria-label="Password" ${box}>zq81-77</div>`,
  Q2: `<p>API key</p><div contenteditable="true" ${box}>zq81-77</div>`,
  Q3: `<p id="l">Secret key</p><div contenteditable="true" aria-labelledby="l" ${box}>zq81-77</div>`,
  Q4: `<div contenteditable="plaintext-only" data-placeholder="Your password" ${box}>zq81-77</div>`,
  Q5: `<div contenteditable="true" aria-label="Notes" ${box}>notes<div contenteditable="false"><div contenteditable="true" aria-label="Password">zq81-77</div></div></div>`,
  Q6: `<div contenteditable="true" aria-label="Password" ${box}><p>zq81-77</p><p>zq81-78</p></div>`,
  Q7: `<p>What is your PIN?</p><div contenteditable="true" ${box}>zq81-77</div>`,
};
for (const [id, inner] of Object.entries(filled)) test(`${id} a secret already in an editor, the card around it used`, async () => { await secretNowhere(id, card(inner, 'draggable="true"'), around, { askFieldNames: false }); });
test('Q8 a heading or label beside a filled secret editor names another control', async () => {
  await secretNowhere('Q8', `<section aria-labelledby="h"><h3 id="h">Key <span contenteditable="true" aria-label="Secret key">zq81-77</span></h3><button type="button" aria-labelledby="h">x</button><fieldset><legend>Vault <span contenteditable="true" aria-label="Password">zq81-78</span></legend><input id="i"><button type="button">Add</button></fieldset></section><section><h3>Other</h3><button type="button">Add</button></section>`, async (page) => {
    await page.getByRole('button').first().click(); await page.locator('#i').click(); await page.keyboard.type('plain', { delay: 12 }); await page.getByRole('button', { name: 'Add' }).first().click(); await page.waitForTimeout(500);
  }, { askFieldNames: false });
});
