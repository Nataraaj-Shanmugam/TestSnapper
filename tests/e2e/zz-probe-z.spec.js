/**
 * Typing in real rich-text editors (bug 4 in JOURNEYS.md): Quill, TinyMCE in a
 * frame and inline, CKEditor 5, ProseMirror and Lexical. They come from npm,
 * for these tests only: `npm ci --prefix tests/e2e/editors`. Each runs on a
 * page of the test's own server; nothing goes to the makers' sites.
 */
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { JourneyKit } = require('./helpers/journey-kit');

const HERE = path.join(__dirname, 'editors');
const INSTALLED = fs.existsSync(path.join(HERE, 'node_modules'));
const kit = new JourneyKit();

test.skip(!INSTALLED, 'the editors are not installed: npm ci --prefix tests/e2e/editors');
test.beforeAll(async ({}, info) => {
  if (!INSTALLED) return;
  test.setTimeout(180_000);
  const out = path.join(info.project.outputDir, 'editor-pages');
  await new Promise((resolve, reject) => {
    require('webpack')({
      mode: 'production',
      context: HERE,
      entry: { prosemirror: './prosemirror.js', lexical: './lexical.js' },
      output: { path: out, filename: '[name].js' },
      performance: { hints: false },
    }, (error, stats) => (error || stats.hasErrors() ? reject(error || new Error(stats.toString('errors-only'))) : resolve()));
  });
  kit.folder('/lib/', path.join(HERE, 'node_modules'));
  kit.folder('/built/', out);
  await kit.open();
});
test.afterAll(() => INSTALLED && kit.close());
test.beforeEach(() => INSTALLED && kit.reset());

const P = '(t) => { const p = document.createElement("p"); p.textContent = t; return p.outerHTML; }';
const TINY = (inline) => `<div id="editor"></div><script src="/lib/tinymce/tinymce.min.js"></script><script>
  const html = ${P};
  tinymce.init({ selector: '#editor', inline: ${inline}, license_key: 'gpl', menubar: false, height: 260, promotion: false, branding: false,
    plugins: 'lists', toolbar: 'bold italic bullist', init_instance_callback(ed) {
      ed.getBody().setAttribute('aria-label', 'Body');
      window.Editor = {
        set: (lines) => ed.setContent(lines.map(html).join('')),
        below: (t) => ed.getBody().insertAdjacentHTML('beforeend', html(t)),
        above: (t) => ed.getBody().insertAdjacentHTML('afterbegin', html(t)),
      };
    } });</script>`;

/** name: [the page, where to type] */
const EDITORS = {
  'Quill 2': [`<link rel="stylesheet" href="/lib/quill/dist/quill.snow.css"><div id="editor"></div><script src="/lib/quill/dist/quill.js"></script><script>
    const q = new Quill('#editor', { theme: 'snow' });
    q.root.setAttribute('aria-label', 'Body');
    window.Editor = {
      set: (lines) => q.setText(lines.join('\\n') + '\\n', 'api'),
      below: (t) => { const at = q.getSelection(); q.insertText(q.getLength() - 1, '\\n' + t, 'api'); q.setSelection(at); },
      above: (t) => q.insertText(0, t + '\\n', 'api'),
    };</script>`, (page) => page.locator('.ql-editor')],
  'TinyMCE 8, in its frame': [TINY(false), (page) => page.frameLocator('iframe').locator('body')],
  'TinyMCE 8, inline': [TINY(true), (page) => page.locator('#editor')],
  'CKEditor 5': [`<link rel="stylesheet" href="/lib/ckeditor5/dist/browser/ckeditor5.css"><div id="editor"></div><script src="/lib/ckeditor5/dist/browser/ckeditor5.umd.js"></script><script>
    const { ClassicEditor, Essentials, Paragraph, Bold, Italic, List, Autoformat } = CKEDITOR;
    const html = ${P};
    ClassicEditor.create(document.getElementById('editor'), { licenseKey: 'GPL', plugins: [Essentials, Paragraph, Bold, Italic, List, Autoformat], toolbar: ['bold', 'italic', 'bulletedList'] }).then((ed) => {
      ed.editing.view.change((w) => w.setAttribute('aria-label', 'Body', ed.editing.view.document.getRoot()));
      const add = (t, where) => ed.model.change((w) => { const p = w.createElement('paragraph'); w.insertText(t, p); w.insert(p, ed.model.document.getRoot(), where); });
      window.Editor = { set: (lines) => ed.setData(lines.map(html).join('')), below: (t) => add(t, 'end'), above: (t) => add(t, 0) };
    });</script>`, (page) => page.locator('.ck-editor__editable')],
  ProseMirror: ['<div id="editor"></div><script src="/built/prosemirror.js"></script>', (page) => page.locator('.ProseMirror')],
  Lexical: ['<div id="editor" style="min-height:120px;border:1px solid"></div><script src="/built/lexical.js"></script>', (page) => page.locator('#editor')],
};


const compose = async (page, stages, commit) => { const d = await page.context().newCDPSession(page); for (const t of stages) { await d.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await page.waitForTimeout(40); } await d.send('Input.insertText', { text: commit === undefined ? stages[stages.length - 1] : commit }); await page.waitForTimeout(60); await d.detach(); };

const say = (id, v) => console.log(`PROBE ${id} ${JSON.stringify(v)}`);
const O = 'zq81 a line by Meera';
const pause = (p) => p.waitForTimeout(1100);
const type = (p, t, delay = 12) => p.keyboard.type(t, { delay });
const clip = (p, html) => p.evaluate((h) => { const d = document.createElement('div'); d.innerHTML = h; document.body.append(d); getSelection().selectAllChildren(d); document.execCommand('copy'); d.remove(); }, html);
const plain = (p, text) => p.evaluate((t) => { const a = document.body.appendChild(document.createElement('textarea')); a.value = t; a.select(); document.execCommand('copy'); a.remove(); }, text);

const T = (s) => ` ${s}`;
const V = (p) => p.keyboard.press('Control+V');
const CASES = [
  ['two pastes at once', [O, ''], async (p) => { await V(p); await V(p); }],
  ['two pastes 80 ms apart behind own words', [O, ''], async (p) => { await type(p, 'see '); await p.waitForTimeout(150); await V(p); await p.waitForTimeout(80); await V(p); }],
  ['three pastes, each on a new line, 200 ms apart', [O, 'Agenda'], async (p) => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Enter'); await p.waitForTimeout(100); await V(p); await p.waitForTimeout(200); } }],
  ['one text and then another', [O, 'Agenda'], async (p) => { await type(p, ' '); await V(p); await p.waitForTimeout(200); await type(p, ' and '); await plain(p, 'Order 8'); await p.waitForTimeout(100); await V(p); }],
  ['paste, Backspace, type', [O, 'Agenda '], async (p) => { await V(p); await p.waitForTimeout(200); await p.keyboard.press('Backspace'); await type(p, '9'); }],
  ['paste and undo, then type', [O, 'Agenda'], async (p) => { await V(p); await p.waitForTimeout(300); await p.keyboard.press('Control+Z'); await p.waitForTimeout(200); await type(p, ' ok'); }],
  ['the same words typed and then pasted', [O, ''], async (p) => { await type(p, 'Order 7 '); await pause(p); await V(p); }],
  ['pasted with a pause, and again', [O, 'Agenda'], async (p) => { await V(p); await pause(p); await V(p); await pause(p); }],
  ['a colleague adds a line at the moment of the paste', [O, 'Agenda'], async (p) => { await p.evaluate((t) => { let n = 0; const i = setInterval(() => { if (++n > 8) clearInterval(i); else window.Editor.above(`${t} ${n}`); }, 20); }, O); await p.waitForTimeout(50); await V(p); await p.waitForTimeout(300); await type(p, ' ok'); }],
  ['composition given up twice, then right', [O, ''], async (p) => { await type(p, 'ok '); await compose(p, ['k', 'か', ''], ''); await compose(p, ['き', ''], ''); await compose(p, ['あ', '明日']); }],
  ['composition given up over others\' words', [O, 'keep word'], async (p) => { for (let i = 0; i < 4; i++) await p.keyboard.press('Shift+ArrowLeft'); await compose(p, ['か', ''], ''); await type(p, 'then'); }],
  ['composition given up inside own words', [O, ''], async (p) => { await type(p, 'one two'); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowLeft'); await compose(p, ['か', 'かき', ''], ''); await type(p, 'x '); }],
  ['composition emptied first, then put in (as some input methods do)', [O, ''], async (p) => { await type(p, 'ok '); await compose(p, ['க', 'கா', ''], 'காலை'); await type(p, ' ok'); }],
  ['composition given up after a pause', [O, ''], async (p) => { await type(p, 'ok '); const d = await p.context().newCDPSession(p); await d.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 }); await pause(p); await d.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 }); await type(p, 'then'); }],
];
for (const [name, [body, where]] of Object.entries(EDITORS)) {
  const at = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  test(`Z ${name}`, async () => {
    test.setTimeout(170_000);
    const shown = {};
    const { review, sessionId } = await kit.record(`/z-${at}`, `${body}<p><button type="button" id="next">Next</button></p>`, async (page) => {
      const editor = where(page);
      for (const [what, lines, act] of CASES) {
        await plain(page, 'Order 7'); await page.evaluate((l) => window.Editor.set(l), lines);
        await editor.click(); await page.keyboard.press('Control+End'); await page.waitForTimeout(150);
        await act(page); await pause(page);
        shown[what] = (await editor.innerText()).replace(/zq81 a line by Meera( \d)?\s*/g, '').trim(); await page.locator('#next').click();
      }
    }, { ready: (page) => page.waitForFunction(() => !!window.Editor) });
    const said = [[]];
    for (const s of await kit.steps(sessionId)) { if (s.action === 'type') said[said.length - 1].push(s.value); else if (s.action === 'click' && s.fieldName === 'Next') said.push([]); }
    CASES.forEach(([what], i) => say(`Z ${name} | ${what}`, { page: shown[what], steps: said[i], alien: /zq81|Meera/.test(JSON.stringify(said[i])) }));
    await review.close();
  });
}
// Names: an editor that the page didn't name
const bare = (name) => EDITORS[name][0].replace(/^.*setAttribute\('aria-label', 'Body'.*$/m, '');
const twice = (name, a, b) => name.startsWith('CK')
  ? `<link rel="stylesheet" href="/lib/ckeditor5/dist/browser/ckeditor5.css"><section>${a}<div id="editor"></div></section><section>${b}<div id="other"></div></section><script src="/lib/ckeditor5/dist/browser/ckeditor5.umd.js"></script><script>
    const { ClassicEditor, Essentials, Paragraph } = CKEDITOR; const go = (id) => ClassicEditor.create(document.getElementById(id), { licenseKey: 'GPL', plugins: [Essentials, Paragraph], toolbar: ['undo'] });
    go('editor').then(() => go('other')).then(() => { window.Editor = {}; });</script>`
  : `<section>${a}<textarea id="editor"></textarea></section><section>${b}<textarea id="other"></textarea></section><script src="/lib/tinymce/tinymce.min.js"></script><script>
    tinymce.init({ selector: 'textarea', license_key: 'gpl', menubar: false, height: 160, promotion: false, branding: false, toolbar: 'bold' }).then(() => { window.Editor = {}; });</script>`;
const nth = (page, name, i) => (name.startsWith('CK') ? page.locator('.ck-editor__editable').nth(i) : page.frameLocator('iframe >> nth=' + i).locator('body'));
for (const name of ['CKEditor 5', 'TinyMCE 8, in its frame']) {
  test(`Y1 ${name}: two editors, one asks for a secret`, async () => {
    await kit.settings({ captureLocators: true, askFieldNames: false });
    for (const [i, [a, b]] of [['<label for="editor">Notes</label>', '<label for="other">Password</label>'], ['<p>What is your PIN?</p>', '<p>Notes</p>'], ['<label for="editor">Message</label><p>Forgot your password?</p>', '<h3>How to reset your password</h3>']].entries()) {
      let spots;
      const { review, sessionId } = await kit.record(`/y1-${i}-${name[0]}`, twice(name, a, b), async (page) => {
        for (const j of [0, 1]) { await nth(page, name, j).click(); await type(page, `zq81-${j}`); await pause(page); await nth(page, name, j).click({ button: 'right' }); await page.keyboard.press('Escape'); }
        spots = []; for (const j of [0, 1]) { const r = await nth(page, name, j).boundingBox(); spots.push([r.x + r.width - 8, r.y + 5]); }
        await page.locator('#testsnapper-control-panel-container').locator('#btn-screenshot').click(); await page.waitForTimeout(1500);
      }, { ready: (page) => page.waitForFunction(() => !!window.Editor) });
      const steps = await kit.steps(sessionId); const pic = await kit.picture(sessionId); const c = []; for (const s of spots) c.push((await kit.colourAt(review, pic, ...s)).join());
      const files = await kit.exportAll(review);
      say(`Y1 ${name} | ${a} | ${b}`, { typed: steps.filter((s) => s.action === 'type').map((s) => [s.fieldName, s.value]), covered: c.map((x) => x === '31,41,55'), exports: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v.includes('zq81-0'), v.includes('zq81-1')]])) });
      await review.close();
    }
  });
  test(`Y2 ${name}: a secret that was there before, the card around it clicked`, async () => {
    await kit.settings({ captureLocators: true, askFieldNames: false });
    const html = `<section id="card" tabindex="0" style="padding:20px"><p>What is your PIN?</p>${bare(name)}</section><p><button type="button" id="next">Next</button></p>`;
    const { review, sessionId } = await kit.record(`/y2-${name[0]}`, html, async (page) => {
      await page.locator('#card > p').click(); await page.locator('#card').click({ position: { x: 5, y: 5 } }); await page.locator('#card > p').click({ button: 'right' });
      const w = EDITORS[name][1](page); await w.click(); await type(page, '-more'); await pause(page); await page.locator('#card > p').click(); await page.locator('#next').click();
    }, { ready: async (page) => { await page.waitForFunction(() => !!window.Editor); await page.evaluate(() => window.Editor.set(['zq81-before'])); await page.waitForTimeout(200); } });
    const steps = await kit.steps(sessionId); const files = await kit.exportAll(review); const all = { steps: JSON.stringify(steps), ...files };
    say(`Y2 ${name}`, { leaks: Object.keys(all).filter((k) => /zq81|-more/.test(all[k])), steps: steps.slice(1).map((s) => [s.action, s.fieldName, s.value, s.targetLabel]) });
    await review.close();
  });
}
for (const kind of ['InlineEditor', 'BalloonEditor']) test(`Y3 ${kind}`, async () => {
  await kit.settings({ captureLocators: true, askFieldNames: false });
  const html = `<link rel="stylesheet" href="/lib/ckeditor5/dist/browser/ckeditor5.css"><section><p>What is your PIN?</p><div class="ed" style="border:1px solid"></div></section><script src="/lib/ckeditor5/dist/browser/ckeditor5.umd.js"></script><script>
    CKEDITOR.${kind}.create(document.querySelector('.ed'), { licenseKey: 'GPL', plugins: [CKEDITOR.Essentials, CKEDITOR.Paragraph], toolbar: ['undo'] }).then(() => { window.Editor = {}; });</script>`;
  const { review, sessionId } = await kit.record(`/y3-${kind}`, html, async (page) => { await page.locator('.ed').click(); await type(page, 'zq81-x'); await pause(page); }, { ready: (page) => page.waitForFunction(() => !!window.Editor) });
  say(`Y3 ${kind}`, (await kit.steps(sessionId)).slice(1).map((s) => [s.action, s.fieldName, s.value])); await review.close();
});
test('Y4 the storage search of the suite sees words in the packed steps', async () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, 'journeys-recording.spec.js'), 'utf8');
  const fn = src.slice(src.indexOf('async function expectNowhere'), src.indexOf('\n}\n', src.indexOf('async function expectNowhere')) + 2);
  const expectNowhere = new Function('kit', 'expect', `return (${fn})`)(kit, expect);
  const { review, sessionId } = await kit.record('/y4', '<div id="ed" contenteditable="true" aria-label="Reply" style="min-height:40px;border:1px solid"></div>', async (page) => { await page.locator('#ed').click(); await type(page, 'Ravi was here'); await pause(page); });
  const keys = await review.evaluate((id) => chrome.storage.local.get(null).then((a) => Object.entries(a).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k.replace(id, '<id>'), v.slice(0, 18), v.length])), sessionId);
  let message = 'nothing thrown'; try { await expectNowhere(review, sessionId, ['Ravi']); } catch (e) { message = e.message; }
  say('Y4', { keys, places: [...message.matchAll(/(steps|stored|docx|pdf|csv|markdown|json): /g)].map((m) => m[1]) });
  await expectNowhere(review, sessionId, ['Meera']);
  await review.close();
});
