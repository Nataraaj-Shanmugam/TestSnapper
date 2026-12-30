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

const LOG = `(ed) => { const w = ed.ownerDocument.defaultView; w.log = []; const s = () => (ed.innerText || '').replace(/\\u00a0/g, '_'); for (const t of ['keydown', 'paste', 'beforeinput', 'input']) w.addEventListener(t, (e) => { w.log.push([t, e.isTrusted, e.inputType || e.key || '', e.data === undefined ? undefined : e.data, s(), e.defaultPrevented]); if (t !== 'keydown') w.setTimeout(() => w.log.push(['0ms after ' + t, s()]), 0); }, true); }`;
const CASES = [
  ['behind own words', [O, ''], async (p) => { await type(p, 'see '); await pause(p); await p.keyboard.press('Control+V'); }],
  ['behind own words, no space', [O, ''], async (p) => { await type(p, 'see:'); await pause(p); await p.keyboard.press('Control+V'); }],
  ['in an empty line', [O, ''], async (p) => { await p.keyboard.press('Control+V'); }],
  ['behind others\' words', [O, 'Agenda'], async (p) => { await p.keyboard.press('Control+V'); }],
  ['in the middle', [O, 'one three'], async (p) => { for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowLeft'); await p.keyboard.press('Control+V'); }],
  ['over a word', [O, 'one three'], async (p) => { for (let i = 0; i < 5; i++) await p.keyboard.press('Shift+ArrowLeft'); await p.keyboard.press('Control+V'); }],
  ['then type on after a moment', [O, ''], async (p) => { await type(p, 'see '); await p.waitForTimeout(150); await p.keyboard.press('Control+V'); await p.waitForTimeout(150); await type(p, ' please'); }],
  ['twice', [O, ''], async (p) => { await p.keyboard.press('Control+V'); await pause(p); await p.keyboard.press('Control+V'); }],
];
for (const [name, [body, where]] of Object.entries(EDITORS)) {
  const at = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  test(`T ${name}`, async () => {
    test.setTimeout(150_000);
    const shown = {}; let log;
    const { review, sessionId } = await kit.record(`/t-${at}`, `${body}<p><button type="button" id="next">Next</button></p>`, async (page) => {
      const editor = where(page);
      for (const [what, lines, act] of CASES) {
        await plain(page, 'Order 7'); await page.evaluate((l) => window.Editor.set(l), lines);
        await editor.click(); await page.keyboard.press('Control+End');
        if (what === 'behind own words') await editor.evaluate((ed, f) => eval(f)(ed), LOG);
        await act(page); await pause(page);
        if (what === 'behind own words') log = await editor.evaluate((ed) => ed.ownerDocument.defaultView.log.filter((x) => !(x[0] === 'keydown' && x[2] !== 'v')).slice(-14));
        shown[what] = (await editor.innerText()).trim(); await page.locator('#next').click();
      }
    }, { ready: (page) => page.waitForFunction(() => !!window.Editor) });
    const said = [[]];
    for (const s of await kit.steps(sessionId)) { if (s.action === 'type') said[said.length - 1].push(s.value); else if (s.action === 'click' && s.fieldName === 'Next') said.push([]); }
    CASES.forEach(([what], i) => say(`T ${name} | ${what}`, { page: shown[what].split('\n').pop(), steps: said[i] }));
    if (name.startsWith('Tiny')) say(`T ${name} log`, log);
    await review.close();
  });
}
test('X CKEditor 5 named', async () => {
  await kit.settings({ captureLocators: true, askFieldNames: false });
  const [body, where] = EDITORS['CKEditor 5']; let spot;
  const { review, sessionId } = await kit.record('/x-ck', `${body.replaceAll("'Body'", "'Password'")}<p><button type="button" id="next">Next</button></p>`, async (page) => {
    const ed = where(page); await ed.click(); await type(page, 'zq81-'); await pause(page); await type(page, 'secret'); await plain(page, 'zq81-pasted'); await ed.click(); await page.keyboard.press('Control+End'); await page.keyboard.press('Control+V'); await pause(page); await ed.click({ button: 'right' }); await page.keyboard.press('Escape'); await page.locator('#next').click();
    const b = await ed.boundingBox(); spot = [b.x + b.width - 8, b.y + 5]; await page.locator('#testsnapper-control-panel-container').locator('#btn-screenshot').click(); await page.waitForTimeout(1500);
  }, { ready: (page) => page.waitForFunction(() => !!window.Editor) });
  const steps = await kit.steps(sessionId); const files = await kit.exportAll(review); const all = { steps: JSON.stringify(steps), ...files };
  say('X CKEditor 5 named', { leaks: Object.keys(all).filter((k) => /zq81-|-secret|pasted/.test(all[k])), steps: steps.slice(1).map((s) => [s.action, s.fieldName, s.value]), colour: await kit.colourAt(review, await kit.picture(sessionId), ...spot) });
  await review.close();
});
