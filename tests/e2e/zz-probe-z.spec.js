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
const left = async (p, n, k = 'Shift+ArrowLeft') => { for (let i = 0; i < n; i++) await p.keyboard.press(k); await p.waitForTimeout(100); };
const paste = async (p, t) => { await plain(p, t); };
const over = (t) => async (p) => { await left(p, 5); await p.keyboard.press('Control+V'); };
const CASES = [
  ['over the last word', 'Aaa 1', [O, 'one three'], over()],
  ['over the last word again, other text', 'Bbb 2', [O, 'one three'], over()],
  ['over the last word, the same text as before', 'Bbb 2', [O, 'one three'], over()],
  ['over a word in the middle', 'Ccc 3', [O, 'one three four'], async (p) => { await left(p, 5, 'ArrowLeft'); await left(p, 5); await p.keyboard.press('Control+V'); }],
  ['over a whole line', 'Ddd 4', [O, 'one three'], async (p) => { await left(p, 9); await p.keyboard.press('Control+V'); }],
  ['over everything', 'Eee 5', [O, 'one three'], async (p) => { await p.keyboard.press('Control+A'); await p.waitForTimeout(100); await p.keyboard.press('Control+V'); }],
  ['over own words', 'Fff 6', [O, ''], async (p) => { await type(p, 'own three'); await pause(p); await left(p, 5); await p.keyboard.press('Control+V'); }],
  ['in the middle of a line', 'Ggg 7', [O, 'one three'], async (p) => { await left(p, 5, 'ArrowLeft'); await p.keyboard.press('Control+V'); }],
  ['over a word with a word of it', 'three', [O, 'one three two'], async (p) => { await left(p, 3); await p.keyboard.press('Control+V'); }],
  ['over a word, then type on', 'Hhh 8', [O, 'one three'], async (p) => { await left(p, 5); await p.keyboard.press('Control+V'); await p.waitForTimeout(200); await type(p, ' ok'); }],
];
for (const [name, [body, where]] of Object.entries(EDITORS)) {
  const at = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  test(`Z ${name}`, async () => {
    test.setTimeout(170_000);
    const shown = {};
    const { review, sessionId } = await kit.record(`/z-${at}`, `${body}<p><button type="button" id="next">Next</button></p>`, async (page) => {
      const editor = where(page);
      for (const [what, clipText, lines, act] of CASES) {
        await plain(page, clipText); await page.evaluate((l) => window.Editor.set(l), lines);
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
