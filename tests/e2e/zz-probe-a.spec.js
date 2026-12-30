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

test('R1 one key in a mail reply that already holds the thread', async () => {
  await run('R1', `<div id="ed" contenteditable="true" aria-label="Message body" ${box}><p>&nbsp;</p><blockquote>From: Ravi<br>Please keep this between us: Meera's salary goes to 42 lakh and Tom is being let go on Friday.</blockquote></div>`, async (page) => {
    await page.locator('#ed p').click();
    await page.keyboard.type('Ok', { delay: 12 });
    await page.waitForTimeout(1100);
  });
});
test('R2 typing with pauses of over 0.8 s', async () => {
  await run('R2', `<div id="ed" contenteditable="true" aria-label="Notes" ${box}></div>`, async (page) => {
    await page.locator('#ed').click();
    for (const w of ['The first sentence.', ' Then a second one.', ' And a third.', ' Done.']) { await page.keyboard.type(w, { delay: 12 }); await page.waitForTimeout(1200); }
  });
});
test('R2b the same in a text box', async () => {
  await run('R2b', `<textarea id="ed" aria-label="Notes"></textarea>`, async (page) => {
    await page.locator('#ed').click();
    for (const w of ['The first sentence.', ' Then a second one.', ' And a third.', ' Done.']) { await page.keyboard.type(w, { delay: 12 }); await page.waitForTimeout(1200); }
  });
});
for (const [id, field] of [['R3', `<div id="ed" class="ProseMirror" contenteditable="true" ${box}></div>`], ['R3b', '<textarea id="ed" rows="4"></textarea>']]) {
  test(`${id} typing with pauses in an unnamed ${id === 'R3' ? 'editor' : 'text box'}, prompts on`, async () => {
    const seen = [];
    await run(id, `<div>${field}</div>`, async (page) => {
      await page.locator('#ed').click();
      seen.push(await prompts(page));
      for (const w of ['One', ' two', ' three']) {
        await page.keyboard.type(w, { delay: 12 });
        await page.waitForTimeout(1300);
        const n = await prompts(page);
        seen.push(n);
        if (n) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
      }
      say(`${id} prompts`, seen);
      say(`${id} text in the page`, await page.locator('#ed').evaluate((e) => e.value ?? e.innerText));
    });
  });
}
test('R4 Ctrl+Enter saves and takes the editor off the page', async () => {
  await run('R4', `<div id="wrap"><div id="ed" contenteditable="true" aria-label="Comment" ${box}></div></div><ul id="list"></ul><script>
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { const li = document.createElement('li'); li.textContent = ed.innerText; list.append(li); wrap.remove(); } });</script>`, async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.type('Looks good to me', { delay: 12 });
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(1300);
  });
});
test('R4b Enter saves and the page hides the editor (contenteditable turned off)', async () => {
  await run('R4b', `<div id="ed" contenteditable="true" aria-label="Title" ${box}>Old title</div><script>
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.contentEditable = 'false'; } });</script>`, async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('New title', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1300);
  });
});
test('R4c an editor whose text was saved once, then edited and removed', async () => {
  await run('R4c', `<div id="wrap"><div id="ed" contenteditable="true" aria-label="Comment" ${box}></div></div><script>
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) wrap.remove(); });</script>`, async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.type('First', { delay: 12 });
    await page.waitForTimeout(1200);
    await page.keyboard.type(' and more', { delay: 12 });
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(1300);
  });
});
test('R5 Enter picks an emoji or a name from a list, and the text gets shorter', async () => {
  await run('R5', `<div id="ed" contenteditable="true" aria-label="Message" ${box}></div><script>
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.textContent = ed.textContent.replace(':thumbsup', 'OK!'); getSelection().selectAllChildren(ed); getSelection().collapseToEnd(); } });</script>`, async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.type('Great :thumbsup', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1300);
  });
});
for (const [id, html] of [
  ['R6-srcdoc', `<iframe id="f" title="Editor" srcdoc="<body contenteditable='true' aria-label='Body' style='min-height:80px'></body>"></iframe>`],
  ['R6-blank', `<iframe id="f" title="Editor"></iframe><script>const d=f.contentDocument;d.open();d.write("<body contenteditable='true' aria-label='Body' style='min-height:80px'></body>");d.close();</script>`],
  ['R6-design', `<iframe id="f" title="Editor"></iframe><script>const d=f.contentDocument;d.open();d.write("<body style='min-height:80px'></body>");d.close();d.designMode='on';</script>`],
]) {
  test(`${id} an editor in a frame, as TinyMCE and CKEditor 4 have`, async () => {
    await run(id, html, async (page) => {
      await page.waitForTimeout(500);
      await page.frameLocator('#f').locator('body').click();
      await page.keyboard.type('Framed text', { delay: 12 });
      await page.waitForTimeout(1200);
    });
    // The same with the frame already on a page that loads while recording.
    const { review, sessionId } = await kit.record(`/${id}-start`, '<a href="/' + id + '">go</a>', async (page) => {
      await page.getByRole('link').click();
      await page.waitForURL(`**/${id}`);
      await page.waitForTimeout(1000);
      await page.frameLocator('#f').locator('body').click();
      await page.keyboard.type('Framed later', { delay: 12 });
      await page.waitForTimeout(1200);
    });
    say(`${id} after navigation`, (await kit.steps(sessionId)).map((s) => [s.action, s.fieldName, s.value]));
    await review.close();
  });
}
test('R7 an editor inside a fixed block inside an editor', async () => {
  await run('R7', `<div id="out" contenteditable="true" aria-label="Page" ${box}><p>Intro</p><figure contenteditable="false"><figcaption id="in" contenteditable="true" aria-label="Caption" ${box}></figcaption></figure></div>`, async (page) => {
    await kit.type(page, '#in', 'A caption');
  });
});
test('R8 secrets in editors: named by a heading, and by an ordinary paragraph', async () => {
  await run('R8a', `<h3>Password</h3><div id="ed" contenteditable="true" ${box}></div>`, (page) => kit.type(page, '#ed', 'hunter2-aa'));
  await run('R8b', `<div><div>Recovery phrase</div><div><div id="ed" contenteditable="true" ${box}></div></div></div>`, (page) => kit.type(page, '#ed', 'hunter2-bb'));
  await run('R8c', `<div id="ed" contenteditable="true" aria-label="Password" ${box}><p>x</p></div>`, async (page) => {
    await kit.type(page, '#ed p', 'hunter2-cc');
    await page.locator('#ed p').click({ button: 'right' });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  });
  await run('R8d', `<div id="ed" contenteditable="true" aria-label="Password" ${box}>see <a href="#a" id="lnk">hunter2-link</a> <span tabindex="0" id="chip">hunter2-chip</span></div>`, async (page) => {
    await page.locator('#chip').click();
    await page.locator('#lnk').click();
    await page.waitForTimeout(400);
  });
});
test('R9 drag inside and out of an editor', async () => {
  await run('R9', `<div id="ed" contenteditable="true" aria-label="Doc" ${box}><p id="p1" draggable="true">private words</p><p id="p2">other private</p></div><div id="z" ${box}>Zone</div><script>
    for (const el of [p2, z, ed]) el.addEventListener('dragover', (e) => e.preventDefault());</script>`, async (page) => {
    await page.locator('#p1').dragTo(page.locator('#z'));
    await page.waitForTimeout(500);
  });
});
test('R10 the same message pasted and sent twice', async () => {
  await run('R10', `<div id="ed" contenteditable="true" aria-label="Message" ${box}></div><script>
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.textContent = ''; } });</script>`, async (page) => {
    await page.locator('#ed').click();
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => 0);
      await page.keyboard.insertText('ping');
      await page.waitForTimeout(1200);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
    }
  });
});
test('R11 ordinary fields and buttons, for comparison with the old code', async () => {
  await run('R11', `<label>Name <input id="n"></label><textarea id="t" aria-label="Note"></textarea><select id="s" aria-label="Size"><option>S</option><option>M</option></select>
    <label><input type="checkbox" id="c">Agree</label><button type="button">Go</button><input type="file" id="f" aria-label="Doc" multiple><p>Some text</p><div tabindex="0">Card</div>`, async (page) => {
    await kit.type(page, '#n', 'Ann');
    await kit.type(page, '#t', 'line');
    await page.locator('#s').selectOption('M');
    await page.locator('#c').check();
    await page.getByRole('button', { name: 'Go' }).click();
    await page.getByText('Card').click();
    await page.getByText('Some text').click();
    await page.waitForTimeout(500);
  });
});
