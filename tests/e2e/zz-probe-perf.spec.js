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

for (const kb of [2, 50, 400]) test(`F ${kb} KB`, async () => {
  test.setTimeout(150_000);
  const lines = Array.from({ length: kb * 10 }, (_, i) => `<p>${`zq81 other words in line ${i} `.repeat(4)}</p>`).join('');
  const { review, sessionId } = await kit.record(`/F${kb}`, `${E(`<p id="z">Top</p>${lines}`)}<script>window.log = []; let t0; ed.addEventListener('keydown', () => { t0 = performance.now(); setTimeout(() => log.push(performance.now() - t0), 0); }, true);</script>`, async (page) => {
    await page.locator('#z').click(); await page.keyboard.press('End');
    await page.keyboard.type(' my own words typed at the usual pace here', { delay: 60 });
    await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await page.keyboard.type('re again', { delay: 60 });
    await page.waitForTimeout(1500);
    const l = await page.evaluate(() => log.sort((a, b) => a - b)); say(`F${kb} ms per key: middle, 90%, most`, [l[l.length >> 1], l[Math.floor(l.length * 0.9)], l[l.length - 1]].map((x) => Math.round(x * 10) / 10));
  });
  say(`F${kb}`, (await kit.steps(sessionId)).filter((s) => s.action === 'type').map((s) => s.value.slice(0, 200)));
  await review.close();
});
