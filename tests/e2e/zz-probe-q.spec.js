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
const WRITE = (id, html) => `{ const d = ${id}.contentDocument; d.open(); d.write(${J(html)}); d.close(); }`;

for (const [name, loc] of [['locators off', false], ['locators on', true]]) test(`Q1 data frame ${name}`, async () => {
  const html = `<title>x</title><p>Your key: zq81-key</p><p>Dear Meera, wxq-letter</p><input type="password" aria-label="Password" value="zq81-pw"><button type="button">Ok</button>`;
  const { review, sessionId, steps } = await late(`Q1-${loc}`, `<iframe id="f" style="width:500px;height:200px" src="data:text/html,${encodeURIComponent(html).replace(/'/g, '%27')}"></iframe>`, async (page) => { await F(page).getByRole('button').click(); await page.waitForTimeout(500); }, { captureLocators: loc });
  say(`Q1 ${name} found in`, where(await all(review, sessionId), ['zq81-key', 'wxq-letter', 'zq81-pw']));
  say(`Q1 ${name} click`, steps.filter((s) => s.action === 'click').slice(-1)); await review.close();
});
test('Q1b data frame, base64 and nested in srcdoc', async () => {
  const html = '<p>zq81-key</p><button type="button">Ok</button>';
  const { review, sessionId } = await late('Q1b', `<iframe id="f" src="data:text/html;base64,${Buffer.from(html).toString('base64')}"></iframe>`, async (page) => { await F(page).getByRole('button').click(); await page.waitForTimeout(500); });
  say('Q1b found in', where(await all(review, sessionId), ['zq81-key', Buffer.from(html).toString('base64').slice(0, 30)])); await review.close();
});
const panels = (page) => page.locator(PANEL).count().catch(() => 'x');
test('Q2 the tab itself goes to about:blank, and on', async () => {
  const next = kit.serve('/q2-next', IN(2));
  const { review } = await late('Q2', `<button type="button" id="g" onclick="location.href='about:blank'">Leave</button>`, async (page) => {
    await page.locator('#g').click(); await page.waitForTimeout(1500); say('Q2 at', [page.url(), await panels(page)]);
    await page.evaluate(() => { document.body.innerHTML = '<input id="t" aria-label="Loose"><button type="button">Blank press</button>'; }); await page.locator('#t').click(); await ty(page, 'word'); await page.getByRole('button').first().click(); await page.waitForTimeout(400);
    await page.goto(next); await page.waitForTimeout(1000); await page.locator('#t').click(); await ty(page, 'after'); await page.locator('#b').click(); await page.waitForTimeout(300); say('Q2 panel', await panels(page));
  }); await review.close();
});
test('Q2b the tab itself goes to a blob page, and back', async () => {
  const { review } = await late('Q2b', `<button type="button" id="g" onclick="location.href=URL.createObjectURL(new Blob([${J(`<title>Blob</title>${IN(7)}`).replace(/"/g, '&quot;')}],{type:'text/html'}))">Leave</button>`, async (page) => {
    await page.locator('#g').click(); await page.waitForTimeout(1500); say('Q2b at', [page.url().slice(0, 12), await panels(page)]);
    await page.locator('#t').click(); await ty(page, 'word7'); await page.locator('#b').click(); await page.waitForTimeout(300);
    await page.goBack(); await page.waitForTimeout(1500); say('Q2b back', [page.url(), await panels(page)]); await page.locator('#g').focus(); await page.waitForTimeout(100);
  }); await review.close();
});
test('Q2c start on about:blank', async () => {
  const target = await kit.context.newPage(); await target.goto('about:blank'); const ctl = await kit.ext('src/ui/popup/popup.html').catch(() => null);
  if (!ctl) return; const tabId = await kit.tabIdOf(ctl, 'about:blank'); const r = await kit.send(ctl, { action: 'startRecording', tabId, tabInfo: { url: 'about:blank', title: 'B', width: 100, height: 100, tabId } }); say('Q2c', { ok: r?.success, error: r?.error }); await kit.send(ctl, { action: 'stopRecording' });
});
test('Q3 another window the page writes', async () => {
  const { review } = await late('Q3', `<button type="button" id="g">Print</button><script>g.onclick = () => { const w = open('', 'p', 'width=500,height=300'); w.document.write(${J(IN(3))}); w.document.close(); };</script>`, async (page) => {
    const [pop] = await Promise.all([page.waitForEvent('popup'), page.locator('#g').click()]); await pop.waitForTimeout(1200); say('Q3 panel in the other window', await panels(pop)); await pop.locator('#t').click(); await ty(pop, 'word3'); await pop.locator('#b').click(); await pop.waitForTimeout(300); await pop.close();
  }); await review.close();
});
test('Q4 rewritten while one types', async () => {
  const { review } = await late('Q4', `<iframe id="f"></iframe><button type="button" id="r">Again</button><script>${WRITE('f', IN(4))} r.onclick = () => ${WRITE('f', IN(44))}; window.again = () => ${WRITE('f', IN(444))};</script>`, async (page) => {
    await F(page).locator('#t').click(); await ty(page, 'one', 100); await page.locator('#r').click(); await page.waitForTimeout(600);
    await F(page).locator('#t').click(); await ty(page, 'two', 100); await page.evaluate(() => window.again()); await page.waitForTimeout(1300);
    await F(page).locator('#t').click(); await ty(page, 'three'); await F(page).locator('#b').click(); await page.waitForTimeout(300);
  }); await review.close();
});
test('Q5 a button in the frame rewrites it', async () => {
  const inner = `<input id="t" aria-label="Note"><button type="button" id="b">Next</button><scr` + `ipt>b.onclick = () => { const n = (parent.n = (parent.n || 0) + 1); const h = parent.html.replace('Next', 'Next ' + n); document.open(); document.write(h); document.close(); };</scr` + `ipt>`;
  const { review } = await late('Q5', `<iframe id="f"></iframe><script>window.html = ${J(inner).replace(/<\//g, '<\\/')}; const d = f.contentDocument; d.open(); d.write(html); d.close();</script>`, async (page) => {
    for (const w of ['one', 'two', 'three']) { await F(page).locator('#t').click(); await ty(page, w, 100); await F(page).locator('#b').click(); await page.waitForTimeout(500); }
  }); await review.close();
});
test('Q6 Enter in a chat frame that writes itself anew', async () => {
  const inner = '<div id="ed" contenteditable="true" aria-label="Message" style="min-height:40px;border:1px solid"></div>';
  const { review } = await late('Q6', `<iframe id="f"></iframe><script>const go = () => { const d = f.contentDocument; d.open(); d.write(${J(inner)}); d.close(); d.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }); }; go();</script>`, async (page) => {
    for (const w of ['Hello one', 'Hello two']) { await F(page).locator('#ed').click(); await ty(page, w, 60); await page.keyboard.press('Enter'); await page.waitForTimeout(1000); }
  }); await review.close();
});
test('Q7 Stop right after typing in such a frame', async () => {
  const { review } = await late('Q7', `<iframe id="f"></iframe><iframe id="g" srcdoc="${IN(72).replace(/"/g, '&quot;')}"></iframe><script>${WRITE('f', IN(71))}</script>`, async (page) => { await F(page, 'g').locator('#t').click(); await ty(page, 'word72', 0); await F(page).locator('#t').click(); await ty(page, 'word71', 0); }); await review.close();
});
test('Q8 paused, rewritten meanwhile, resumed', async () => {
  const { review } = await late('Q8', `<iframe id="f"></iframe><script>${WRITE('f', IN(8))} window.again = () => ${WRITE('f', IN(88))};</script>`, async (page, rec) => {
    await F(page).locator('#t').click(); await ty(page, 'before'); await kit.send(rec.ctl, { action: 'pauseRecording' }); await page.waitForTimeout(400);
    await ty(page, 'paused-a'); await page.evaluate(() => window.again()); await page.waitForTimeout(400); await F(page).locator('#t').click(); await ty(page, 'paused-b'); await F(page).locator('#b').click();
    await page.evaluate(() => { const g = document.createElement('iframe'); g.id = 'g'; g.srcdoc = '<input id="t" aria-label="New"><button id="b" type="button">Press new</button>'; document.body.append(g); }); await page.waitForTimeout(600); await F(page, 'g').locator('#t').click(); await ty(page, 'paused-c');
    const back = await kit.send(rec.ctl, { action: 'resumeRecording' }); say('Q8 resumed', back?.success); await page.waitForTimeout(500);
    await F(page).locator('#b').click(); await F(page, 'g').locator('#b').click(); await page.waitForTimeout(400); await F(page, 'g').locator('#t').click(); await ty(page, ' after');
  }); await review.close();
});
test('Q9 a second recording on the same page, and stop leaves nothing listening', async () => {
  const body = `<iframe id="f"></iframe><iframe id="g" srcdoc="${IN(92).replace(/"/g, '&quot;')}"></iframe><script>${WRITE('f', IN(91))} window.again = () => ${WRITE('f', IN(93))};</script>`;
  const rec = await kit.start('/q9', body); const page = rec.target; const use = async (w) => { for (const x of ['f', 'g']) { await F(page, x).locator('#t').click(); await ty(page, w); await F(page, x).locator('#b').click(); await page.waitForTimeout(200); } };
  await use('one'); await kit.send(rec.ctl, { action: 'stopRecording' }); await page.waitForTimeout(600); await page.bringToFront(); await use('between'); await page.evaluate(() => window.again()); await use('still');
  const again = await kit.send(rec.ctl, { action: 'startRecording', tabId: rec.tabId, tabInfo: { url: rec.url, title: 'x', width: 1, height: 1, tabId: rec.tabId } }); await page.waitForTimeout(1200); await page.bringToFront(); await use('two'); await page.evaluate(() => window.again()); await page.waitForTimeout(300); await use('three'); await kit.send(rec.ctl, { action: 'stopRecording' });
  say('Q9 first', brief(await kit.steps(rec.sessionId)).slice(1)); say('Q9 second', brief(await kit.steps(again.sessionId)).slice(1));
});
test('Q11 written and never closed', async () => {
  const { review } = await late('Q11', `<iframe id="f"></iframe><script>const d = f.contentDocument; d.open(); d.write(${J(IN(11))});</script>`, async (page) => { await F(page).locator('#t').click(); await ty(page, 'word11'); await F(page).locator('#b').click(); await page.waitForTimeout(300); }); await review.close();
});
test('Q12 such a frame goes to a page and back, and to another address', async () => {
  kit.serve('/q12-in', `${IN(12)}<a href="/q12-two">on</a>`); kit.serve('/q12-two', IN(122));
  const { review } = await late('Q12', `<iframe id="f" srcdoc="<a href='/q12-in'>open</a>"></iframe>`, async (page) => { const f = F(page); await f.getByRole('link').click(); await page.waitForTimeout(600); await f.locator('#t').click(); await ty(page, 'word12'); await f.locator('#b').click(); await f.getByRole('link').click(); await page.waitForTimeout(600); await f.locator('#t').click(); await ty(page, 'word122'); await f.locator('#b').click(); await page.waitForTimeout(300); }); await review.close();
});
test('Q13 a javascript: address, as old editors do', async () => {
  const { review } = await late('Q13', `<iframe id="f" src="javascript:'<label>Note 13 <input id=t></label><button type=button id=b>Press 13</button>'"></iframe><iframe id="g" src="javascript:void(0)"></iframe><iframe id="h" src="about:blank"></iframe><script>setTimeout(() => { for (const [x, n] of [[g, 131], [h, 132]]) x.contentDocument.body.innerHTML = '<input id="t" aria-label="Note ' + n + '"><button type="button" id="b">Press ' + n + '</button>'; }, 300);</script>`, async (page) => { for (const [x, n] of [['f', 13], ['g', 131], ['h', 132]]) { await F(page, x).locator('#t').click(); await ty(page, `word${n}`); await F(page, x).locator('#b').click(); await page.waitForTimeout(200); } }); await review.close();
});
test('Q14 a frame moved in the page', async () => {
  const { review } = await late('Q14', `<div id="a"><iframe id="f" srcdoc="${IN(14).replace(/"/g, '&quot;')}"></iframe></div><div id="z"></div><button id="m" type="button">Move</button><script>m.onclick = () => z.append(f);</script>`, async (page) => { await F(page).locator('#t').click(); await ty(page, 'one', 100); await page.locator('#m').click(); await page.waitForTimeout(700); await F(page).locator('#t').click(); await ty(page, 'two'); await F(page).locator('#b').click(); await page.waitForTimeout(200); }); await review.close();
});
test('Q15 what the recorder leaves in the document of an editor frame', async () => {
  const { review, sessionId, steps } = await late('Q15', `<iframe id="f" title="Editor"></iframe><iframe id="g"></iframe><button type="button" id="e">Elsewhere</button><script>${WRITE('f', '<body><p>Agenda</p></body>')} f.contentDocument.designMode = 'on'; ${WRITE('g', '<body><div id="x" style="height:40px;width:100px;background:#eee"></div><input id="t" type="password" value="zq81-there"></body>')}</script>`, async (page) => {
    const html = () => page.evaluate(() => [f, g].map((x) => x.contentDocument.documentElement.outerHTML)); const before = await html(); await F(page).locator('p').click(); await ty(page, ' plus'); await F(page, 'g').locator('#x').click(); await page.waitForTimeout(500); say('Q15 while', await html()); await F(page, 'g').locator('#t').click(); await ty(page, 'x9-secret'); await page.locator('#e').click(); await page.locator(PANEL).locator('#btn-screenshot').click(); await page.waitForTimeout(1500); say('Q15 before', before); say('Q15 after', await html());
  }, { captureLocators: true }); say('Q15 found', where(await all(review, sessionId), ['zq81-there', 'x9-secret'])); say('Q15 steps', steps.slice(3).map(({ selector, id, sessionId: s, timestamp, ...r }) => r)); await review.close();
});
test('Q16 a secret asked for outside the frame', async () => {
  const { review, sessionId } = await late('Q16', `<p>What is your PIN?</p><iframe id="f" title="Password"></iframe><script>${WRITE('f', '<body contenteditable="true"></body>')}</script><iframe id="g" srcdoc="<input id=t>" title="Card security code"></iframe>`, async (page) => { await F(page).locator('body').click(); await ty(page, 'zq81-a'); await F(page, 'g').locator('#t').click(); await ty(page, 'zq81-b'); }); say('Q16 found', where(await all(review, sessionId), ['zq81-a', 'zq81-b'])); await review.close();
});
test('Q17 sixty such frames, time to load', async () => {
  const body = `<h1>Ads</h1><script>const t0 = performance.now(); for (let i = 0; i < 60; i++) { const f = document.createElement('iframe'); f.style = 'width:40px;height:20px'; document.body.append(f); const d = f.contentDocument; d.open(); d.write('<p>ad ' + i + '</p>'); d.close(); } window.blocked = performance.now() - t0;</script><input id="t" aria-label="Note">`;
  const { review } = await late('Q17', body, async (page) => { const times = []; for (let i = 0; i < 3; i++) { const t = Date.now(); await page.reload(); times.push([Date.now() - t, Math.round(await page.evaluate(() => window.blocked))]); await page.waitForTimeout(800); } say('Q17 load ms, script ms', times); await page.locator('#t').click(); await ty(page, 'word17'); }); await review.close();
});
test('Q18 the page itself is written anew', async () => {
  const { review } = await late('Q18', `<button type="button" id="g">Anew</button><script>g.onclick = () => { document.open(); document.write(${J(IN(18))}); document.close(); };</script>`, async (page) => { await page.locator('#g').click(); await page.waitForTimeout(1200); say('Q18 panel', await panels(page)); await page.locator('#t').click(); await ty(page, 'word18'); await page.locator('#b').click(); await page.waitForTimeout(300); }); await review.close();
});
test('Q19 other actions in a frame written twice', async () => {
  const inner = '<select id="s" aria-label="Size"><option>S</option><option>M</option></select><label><input type="checkbox" id="c">Agree</label><form><input id="t" aria-label="Find"></form><button type="button" id="b">Press</button>';
  const { review } = await late('Q19', `<iframe id="f" style="width:600px;height:200px"></iframe><script>${WRITE('f', inner)} setTimeout(() => ${WRITE('f', inner)}, 300);</script>`, async (page) => { const f = F(page); await page.waitForTimeout(400); await f.locator('#s').selectOption('M'); await f.locator('#c').check(); await f.locator('#b').click({ button: 'right' }); await page.keyboard.press('Escape'); await f.locator('#t').click(); await page.keyboard.type('shoes', { delay: 12 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1200); }); await review.close();
});
test('Q20 two frames, each with a frame name, and nested', async () => {
  const { steps, review } = await late('Q20', `<iframe id="f" src="about:blank" title="Ads"></iframe><iframe id="g" title="Editor"></iframe><script>setTimeout(() => { for (const x of [f, g]) x.contentDocument.body.innerHTML = '<input id="t">'; }, 200);</script>`, async (page) => { for (const x of ['f', 'g']) { await F(page, x).locator('#t').click(); await ty(page, `word-${x}`); } }, { captureLocators: true }); say('Q20 names', steps.slice(3).map((s) => [s.action, s.fieldName, s.locators?.frame ?? s.locators?.note ?? Object.keys(s.locators || {})])); await review.close();
});
// ── the author ──
const author = (r) => r.locator('#sessionAuthor');
const last = (r) => r.evaluate(async () => (await chrome.storage.local.get('lastAuthor')).lastAuthor);
const set = async (r, v) => { await author(r).fill(v); await author(r).blur(); await r.waitForTimeout(500); };
const held = async (r, id) => (await kit.send(r, { action: 'getSession', sessionId: id })).session.author;
test('Q30 author, several ways', async () => {
  const old = await kit.fourSteps('/q30-old'); const one = await kit.fourSteps('/q30-one'); await set(one.review, 'Asha'); say('Q30 last', await last(one.review));
  // open the old one, press through every detail box, change another detail and a step, reload, close
  let r = await kit.review(old.sessionId); await author(r).focus(); for (let i = 0; i < 6; i++) await r.keyboard.press('Tab'); await r.locator('#sessionName').fill('Renamed').catch(() => {}); await r.keyboard.press('Tab'); await r.waitForTimeout(500); await r.locator('.step-card:visible .step-description-area').nth(1).fill('Changed'); await r.keyboard.press('Tab'); await r.waitForTimeout(700); say('Q30 old after edits', [await held(r, old.sessionId), await last(r)]); await r.reload(); await kit.reviewReady(r); say('Q30 old box', await author(r).inputValue()); await r.close();
  const two = await kit.fourSteps('/q30-two'); say('Q30 new gets', [await author(two.review).inputValue(), await held(two.review, two.sessionId), await last(two.review)]);
  await set(two.review, '   '); say('Q30 cleared', [await held(two.review, two.sessionId), await last(two.review)]);
  const three = await kit.fourSteps('/q30-three'); say('Q30 after clearing, new gets', [await author(three.review).inputValue(), await last(three.review)]);
  await set(one.review, 'Asha'); say('Q30 same name again', await last(one.review)); await set(one.review, 'Asha R'); say('Q30 changed', await last(one.review));
  // name with odd letters
  await set(three.review, '<b>"Zoë" & சு</b>'); const four = await kit.fourSteps('/q30-four'); say('Q30 odd', [await author(four.review).inputValue(), await held(four.review, four.sessionId)]);
  // recorder's own Start twice at once
  const rec = await kit.start('/q30-twice', '<button type="button">x</button>'); const both = await Promise.all([1, 2].map(() => kit.send(rec.ctl, { action: 'startRecording', tabId: rec.tabId, tabInfo: { url: rec.url, title: 'x', width: 1, height: 1, tabId: rec.tabId } }))); say('Q30 start while recording', both.map((b) => [b?.success, b?.error])); await kit.send(rec.ctl, { action: 'stopRecording' }); await rec.target.waitForTimeout(400);
  const n0 = (await kit.send(rec.ctl, { action: 'getAllSessions' }))?.sessions?.length; const pair = await Promise.all([1, 2].map(() => kit.send(rec.ctl, { action: 'startRecording', tabId: rec.tabId, tabInfo: { url: rec.url, title: 'x', width: 1, height: 1, tabId: rec.tabId } }))); const n1 = (await kit.send(rec.ctl, { action: 'getAllSessions' }))?.sessions?.length; say('Q30 two starts at once', [pair.map((b) => [b?.success, b?.error, b?.sessionId?.slice(0, 4)]), n0, n1]); await kit.send(rec.ctl, { action: 'stopRecording' });
});
