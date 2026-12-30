// Throwaway: recording in frames without an address, and the author.
const { test, expect } = require('@playwright/test');
const { JourneyKit, PANEL } = require('./helpers/journey-kit');
const kit = new JourneyKit();
test.beforeAll(async () => { await kit.open(); });
test.afterAll(async () => { await kit.close(); });
test.beforeEach(async () => { await kit.reset(); });
const say = (id, v) => console.log(`PROBE ${id} ${JSON.stringify(v)}`);
const brief = (steps) => steps.map((s) => `${s.action}|${s.fieldName || ''}|${String(s.value ?? '').slice(0, 90)}|${String(s.url || '').slice(0, 60)}`);
const ty = async (p, t, wait = 1200) => { await p.keyboard.type(t, { delay: 12 }); await p.waitForTimeout(wait); };
const IN = (n) => `<label>Note ${n} <input id="t"></label> <button type="button" id="b">Press ${n}</button>`;
const J = JSON.stringify;
/** Record on a page that is opened while the recording runs. */
const late = async (id, body, act, settings) => {
  if (settings) await kit.settings(settings);
  const url = kit.serve(`/q-${id}`, body, 'Late page');
  const r = await kit.record(`/q-before-${id}`, `<a href="${url}">Go on</a>`, async (page, rec) => { await page.getByRole('link').click(); await page.waitForURL(url); await page.waitForTimeout(700); await act(page, rec); });
  const steps = await kit.steps(r.sessionId); say(id, brief(steps.slice(3))); return { ...r, steps };
};
const all = async (review, sessionId) => {
  const stored = await review.evaluate(async (id) => { const P = 'COMPRESSED::GZIP::'; const a = await chrome.storage.local.get(null); const out = {}; for (const [k, v] of Object.entries(a)) { if (!k.includes(id)) continue; out[k] = typeof v === 'string' && v.startsWith(P) ? await new Response(new Blob([Uint8Array.from(atob(v.slice(P.length)), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : v; } return JSON.stringify(out, (k, v) => (typeof v === 'string' && v.startsWith('data:image/') ? 'pic' : v)); }, sessionId);
  return { stored, ...(await kit.exportAll(review)) };
};
const where = (places, words) => Object.fromEntries(words.map((w) => [w, Object.keys(places).filter((k) => places[k].includes(w) || places[k].includes(encodeURIComponent(w)))]));
const F = (page, id = 'f') => page.frameLocator(`#${id}`);
const panels = (page) => page.locator(PANEL).count().catch(() => 'x');
const author = (r) => r.locator('#sessionAuthor');
const WRITE = (id, html) => `{ const d = ${id}.contentDocument; d.open(); d.write(${J(html)}); d.close(); }`;


const DATA = (html, attrs = 'id="f"') => `<iframe ${attrs} style="width:500px;height:200px" src="data:text/html,${encodeURIComponent(html).replace(/'/g, '%27')}"></iframe>`;
const SECRET = `<p>Your key: zq81-key</p><p>Dear Meera, wxq-letter</p><input type="password" aria-label="Password" value="zq81-pw"><input id="t" aria-label="Note"><button type="button">Ok</button>`;
const WORDS = ['zq81-key', 'wxq-letter', 'zq81-pw'];
test('S1 data frame already open at Start', async () => {
  const { review, sessionId } = await kit.record('/s1', DATA(SECRET), async (page) => { await F(page).getByRole('button').click(); await page.waitForTimeout(500); }, { ready: (p) => p.waitForTimeout(700) });
  say('S1 steps', brief(await kit.steps(sessionId))); say('S1 found in', where(await all(review, sessionId), WORDS)); await review.close();
});
test('S2 data frame, the page opened while recording, no id, locators on, folder of files', async () => {
  const { review, sessionId, steps } = await late('S2', DATA(SECRET, ''), async (page) => { await page.frameLocator('iframe').locator('#t').click(); await ty(page, 'hello'); }, { captureLocators: true });
  say('S2 found in', where(await all(review, sessionId), WORDS)); say('S2 frame locator', steps.slice(3).map((s) => [s.url.slice(0, 40), s.locators && s.locators.frame, s.locators && s.locators.frameNote])); await review.close();
});
test('S2b the data frame is there, nobody touches it', async () => {
  const { review, sessionId } = await late('S2b', DATA(SECRET) + '<button type="button" id="o">Outside</button>', async (page) => { await page.locator('#o').click(); await page.waitForTimeout(300); }); say('S2b found in', where(await all(review, sessionId), WORDS)); await review.close();
});
test('S2c the Word file, as read', async () => {
  const { review, sessionId } = await late('S2c', DATA('<p>Dear Meera, wxq-letter</p><button type="button">Ok</button>'), async (page) => { await F(page).getByRole('button').click(); await page.waitForTimeout(400); });
  const files = await all(review, sessionId); for (const k of ['docx', 'markdown', 'csv']) { const at = files[k].indexOf('wxq-letter'); say(`S2c ${k}`, files[k].slice(Math.max(0, at - 160), at + 60)); } await review.close();
});
test('S3 a blob frame', async () => {
  const { review, sessionId } = await late('S3', `<iframe id="f"></iframe><script>f.src = URL.createObjectURL(new Blob([${J(SECRET)}], { type: 'text/html' }));</script>`, async (page) => { await F(page).getByRole('button').click(); await page.waitForTimeout(400); }); say('S3 found in', where(await all(review, sessionId), WORDS)); await review.close();
});
test('S4 a frame named for a secret, open at Start and opened later', async () => {
  const body = `<iframe id="f" title="Password"></iframe><script>${WRITE('f', '<body><div id="t" contenteditable="true" style="min-height:40px;border:1px solid"></div></body>')}</script>`;
  const act = async (page) => { await F(page).locator('#t').click(); await ty(page, 'zq81-a'); };
  const a = await kit.record('/s4', body, act, { ready: (p) => p.waitForTimeout(500) }); say('S4 at Start', brief(await kit.steps(a.sessionId)).slice(1)); await a.review.close();
  const b = await late('S4b', body, act); await b.review.close();
  kit.serve('/s4-in', '<div id="t" contenteditable="true" style="min-height:40px;border:1px solid"></div>');
  const c = await kit.record('/s4c', '<iframe id="f" title="Password" src="/s4-in"></iframe>', act, { ready: (p) => p.waitForTimeout(500) }); say('S4 with an address', brief(await kit.steps(c.sessionId)).slice(1)); await c.review.close();
});
test('S5 a second recording, typing at once', async () => {
  for (const [name, body] of [['written', `<iframe id="f"></iframe><script>${WRITE('f', IN(5))} window.again = () => ${WRITE('f', IN(55))};</script>`], ['same site', '<iframe id="f" src="/s5-in"></iframe><script>window.again = () => { f.src = "/s5-in?2"; };</script>'], ['top', `${IN(5)}<script>window.again = () => {};</script>`]]) for (const write of [false, true]) {
    kit.serve('/s5-in', IN(5)); const id = `${name}, ${write ? 'anew between' : 'as it was'}`;
    const rec = await kit.start('/s5', body, { ready: (p) => p.waitForTimeout(500) }); const page = rec.target; const at = name === 'top' ? page : F(page); const use = async (w) => { await at.locator('#t').click(); await page.keyboard.press('End'); await ty(page, w); await at.locator('#b').click(); await page.waitForTimeout(200); };
    await use('one'); await kit.send(rec.ctl, { action: 'stopRecording' }); await page.waitForTimeout(600); await page.bringToFront(); if (write) { await page.evaluate(() => window.again()); await page.waitForTimeout(500); } await use('mid');
    const again = await kit.send(rec.ctl, { action: 'startRecording', tabId: rec.tabId, tabInfo: { url: rec.url, title: 'x', width: 1, height: 1, tabId: rec.tabId } }); await page.waitForTimeout(1200); await page.bringToFront(); await use('two'); await use('three'); await kit.send(rec.ctl, { action: 'stopRecording' }); say(`S5 ${id}`, brief(await kit.steps(again.sessionId)).slice(1));
    for (const p of kit.context.pages()) if (/review/.test(p.url())) await p.close(); await rec.target.close(); await rec.ctl.close();
  }
});
test('S6 the tab itself goes to a blob page, and back', async () => {
  test.setTimeout(60_000);
  const { review } = await late('S6', `<button type="button" id="g">Leave</button><script>g.onclick = () => { location.href = URL.createObjectURL(new Blob([${J(`<title>Blob</title>${IN(7)}`)}], { type: 'text/html' })); };</script>`, async (page) => {
    await page.locator('#g').click(); await page.waitForTimeout(1500); say('S6 at', [page.url().slice(0, 12), await panels(page)]); if (!page.url().startsWith('blob:')) return;
    await page.locator('#t').click({ timeout: 5000 }); await ty(page, 'word7'); await page.locator('#b').click({ timeout: 5000 }); await page.waitForTimeout(300); await page.goBack().catch((e) => say('S6 back', e.message.slice(0, 80))); await page.waitForTimeout(1500); say('S6 back at', [page.url(), await panels(page)]);
  }); await review.close();
});
test('S7 a frame written and never closed', async () => {
  test.setTimeout(60_000);
  const url = kit.serve('/s7', `<iframe id="f"></iframe><button type="button" id="o">Outside</button><script>setTimeout(() => { const d = f.contentDocument; d.open(); d.write(${J(IN(11))}); }, 300);</script>`);
  const rec = await kit.start('/s7-before', `<button type="button" onclick="location.href='${url}'">Go on</button>`); const page = rec.target; await page.getByRole('button').click(); await page.waitForTimeout(2500);
  const f = page.frames().find((x) => x !== page.mainFrame()); say('S7 frame', !!f); const b = await page.locator('#f').boundingBox(); await f.evaluate(() => { const t = document.getElementById('t'); t.style = 'position:fixed;left:0;top:0;width:120px'; const x = document.getElementById('b'); x.style = 'position:fixed;left:0;top:60px'; }); await page.mouse.click(b.x + 20, b.y + 12); await ty(page, 'word11'); await page.mouse.click(b.x + 20, b.y + 72); await page.waitForTimeout(400);
  await kit.send(rec.ctl, { action: 'stopRecording' }); say('S7', brief(await kit.steps(rec.sessionId)).slice(1));
});
test('S8 a colleague\'s own recording is opened with an author of another, and the box is only passed', async () => {
  const one = await kit.fourSteps('/s8-one'); await author(one.review).fill('Ravi'); await author(one.review).blur(); await one.review.waitForTimeout(400);
  const two = await kit.fourSteps('/s8-two'); await author(two.review).fill('Asha'); await author(two.review).blur(); await two.review.waitForTimeout(400);
  const r = await kit.review(one.sessionId); await author(r).click(); await author(r).blur(); await r.waitForTimeout(400); say('S8', [await author(r).inputValue(), await r.evaluate(async () => (await chrome.storage.local.get('lastAuthor')).lastAuthor)]);
});
