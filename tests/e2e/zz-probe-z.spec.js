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
      const { review, sessionId } = await kit.record(`/y1-${i}-${name[0]}`, `${twice(name, a, b)}<p><button type="button" id="next">Next</button></p>`, async (page) => {
        for (const j of [0, 1]) { await nth(page, name, j).click(); await type(page, `zq81-${j}`); await pause(page); await nth(page, name, j).click({ button: 'right' }); await page.keyboard.press('Escape'); }
        await page.locator('#next').click(); spots = []; for (const j of [0, 1]) { const r = await nth(page, name, j).boundingBox(); spots.push([r.x + r.width - 8, r.y + 5]); }
        await page.locator('#testsnapper-control-panel-container').locator('#btn-screenshot').click(); await page.waitForTimeout(1500);
      }, { ready: (page) => page.waitForFunction(() => !!window.Editor) });
      const steps = await kit.steps(sessionId); const pic = await kit.picture(sessionId); const c = []; for (const s of spots) c.push((await kit.colourAt(review, pic, ...s)).join());
      const files = await kit.exportAll(review);
      say(`Y1 ${name} | ${a} | ${b}`, { typed: steps.filter((s) => s.action === 'type').map((s) => [s.fieldName, s.value]), covered: c.map((x) => x === '31,41,55'), exports: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v.includes('zq81-0'), v.includes('zq81-1')]])) });
      await review.close();
    }
  });
}

for (const gap of [80, 1200]) test(`Y5 pastes that a page puts in 300 ms later, ${gap} ms apart`, async () => {
  const { review, sessionId } = await kit.record(`/y5-${gap}`, `<div id="ed" contenteditable="true" aria-label="Reply" style="min-height:40px;border:1px solid"></div><script>ed.addEventListener('paste', (e) => { e.preventDefault(); const t = e.clipboardData.getData('text/plain'); setTimeout(() => { ed.append(t + ' '); getSelection().selectAllChildren(ed); getSelection().collapseToEnd(); }, 300); });</script>`, async (page) => {
    await plain(page, 'Order 7'); await page.locator('#ed').click(); await page.keyboard.press('Control+V'); await page.waitForTimeout(gap); await page.evaluate(() => 0); await page.keyboard.press('Control+V'); await page.waitForTimeout(1500);
  });
  say(`Y5 ${gap}`, (await kit.steps(sessionId)).filter((x) => x.action === 'type').map((x) => x.value)); await review.close();
});
