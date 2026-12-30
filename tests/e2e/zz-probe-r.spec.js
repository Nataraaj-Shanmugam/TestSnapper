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
const DO = [
  ['fast', [O, ''], async (p) => { await type(p, 'the quick brown fox jumps over the lazy dog and runs away home', 0); }],
  ['japanese', [O, '会議'], async (p) => { await compose(p, ['は', 'はき', 'はきょう', 'は今日']); }],
  ['tamil and more', [O, ''], async (p) => { await compose(p, ['வ', 'வண', 'வணக்கம்']); await type(p, ' ok'); }],
  ['tamil while a colleague adds lines', [O, ''], async (p) => { await compose(p, ['வ', 'வண']); await p.evaluate((t) => window.Editor.above(t), O); await type(p, ' ok'); }],
  ['four lines', [O, ''], async (p) => { for (const t of ['One', 'Two', 'Three', 'Four']) { await type(p, t); await p.keyboard.press('Enter'); } }],
  ['replace over two lines', [O, 'First line', 'Second line'], async (p) => { for (let i = 0; i < 16; i++) await p.keyboard.press('Shift+ArrowLeft'); await type(p, 'joined'); }],
  ['insert in the middle', [O, 'one three four'], async (p) => { for (let i = 0; i < 10; i++) await p.keyboard.press('ArrowLeft'); await type(p, 'two '); }],
  ['paste html', [O, ''], async (p) => { await p.keyboard.press('Control+V'); }, '<p>Head <b>line</b></p><ul><li>milk</li><li>tea</li></ul><p>Tail</p>'],
  ['paste over a selection', [O, 'Order 1001 is late'], async (p) => { for (let i = 0; i < 18; i++) await p.keyboard.press('Shift+ArrowLeft'); await p.keyboard.press('Control+V'); }, 'Order 1002 is late'],
  ['paste between words, type on', [O, ''], async (p) => { await type(p, 'see '); await p.keyboard.press('Control+V'); await type(p, ' please'); }, 'Order 7'],
  ['bold in the middle', [O, ''], async (p) => { await type(p, 'this is '); await p.keyboard.press('Control+B'); await type(p, 'very'); await p.keyboard.press('Control+B'); await type(p, ' good'); }],
  ['undo one, type on', [O, ''], async (p) => { await type(p, 'keep this'); await pause(p); await type(p, ' drop'); await pause(p); await p.keyboard.press('Control+Z'); await pause(p); await p.keyboard.press('Control+End'); await type(p, ' end'); }],
  ['undo and redo', [O, ''], async (p) => { await type(p, 'words'); await pause(p); await p.keyboard.press('Control+Z'); await p.waitForTimeout(200); await p.keyboard.press('Control+Y'); await pause(p); await p.keyboard.press('Control+End'); await type(p, ' more'); }],
  ['delete a word', [O, ''], async (p) => { await type(p, 'first wrong'); await p.keyboard.press('Control+Backspace'); await type(p, 'right'); }],
  ['cut and paste own words', [O, ''], async (p) => { await type(p, 'alpha beta '); for (let i = 0; i < 5; i++) await p.keyboard.press('Shift+ArrowLeft'); await p.keyboard.press('Control+X'); await pause(p); await p.keyboard.press('Home'); await p.keyboard.press('Control+V'); }],
  ['stars', [O, ''], async (p) => { await type(p, 'say **hello world** now'); }],
  ['quoted line added at the cursor\'s line end, type on', [O, 'Agenda'], async (p) => { await type(p, ' one'); await p.evaluate((t) => { window.Editor.below(t); window.Editor.above(t); }, O); await type(p, ' two'); await pause(p); await type(p, ' three'); }],
];
for (const [name, [body, where]] of Object.entries(EDITORS)) {
  const at = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  test(`U ${name}`, async () => {
    test.setTimeout(170_000);
    const shown = {};
    const { review, sessionId } = await kit.record(`/u-${at}`, `${body}<p><button type="button" id="next">Next</button></p>`, async (page) => {
      const editor = where(page);
      for (const [what, lines, act, paste] of DO) {
        if (paste) await (paste[0] === '<' ? clip : plain)(page, paste);
        await page.evaluate((l) => window.Editor.set(l), lines);
        await editor.click(); await page.keyboard.press('Control+End');
        await act(page); await pause(page);
        shown[what] = (await editor.innerText()).trim();
        await page.locator('#next').click();
      }
    }, { ready: (page) => page.waitForFunction(() => !!window.Editor) });
    const said = [[]];
    for (const s of await kit.steps(sessionId)) { if (s.action === 'type') said[said.length - 1].push(s.value); else if (s.action === 'click' && s.fieldName === 'Next') said.push([]); }
    DO.forEach(([what], i) => say(`U ${name} | ${what}`, { page: shown[what], steps: said[i], alien: /zq81|Meera/.test(JSON.stringify(said[i])) }));
    await review.close();
  });
  for (const how of ['named', 'nearby']) test(`X ${name} secret, ${how}`, async () => {
    await kit.settings({ captureLocators: true, askFieldNames: false });
    const html = how === 'named' ? body : `<section id="card" tabindex="0"><p>What is your PIN?</p>${body.replaceAll("ed.getBody().setAttribute('aria-label', 'Body');", '').replaceAll("q.root.setAttribute('aria-label', 'Body');", '').replaceAll("ed.editing.view.change((w) => w.setAttribute('aria-label', 'Body', ed.editing.view.document.getRoot()));", '')}</section>`;
    let spot;
    const { review, sessionId } = await kit.record(`/x-${how}-${at}`, `${html}<p><button type="button" id="next">Next</button></p>`, async (page) => {
      const ed = where(page);
      await ed.click(); await type(page, 'zq81-'); await pause(page); await type(page, 'secret'); await page.keyboard.press('Control+A'); await page.keyboard.press('Control+B'); await pause(page);
      await plain(page, 'zq81-pasted'); await ed.click(); await page.keyboard.press('Control+End'); await page.keyboard.press('Control+V'); await pause(page);
      await ed.click({ button: 'right' }); await page.keyboard.press('Escape');
      if (how === 'nearby') await page.locator('#card > p').click();
      await page.locator('#next').click();
      const b = await ed.boundingBox(); spot = [b.x + b.width - 8, b.y + 5];
      await page.locator('#testsnapper-control-panel-container').locator('#btn-screenshot').click(); await page.waitForTimeout(1500);
    }, { ready: async (page) => { await page.waitForFunction(() => !!window.Editor); if (how === 'named') await where(page).evaluate((el) => el.setAttribute('aria-label', 'Password')); else await where(page).evaluate((el) => el.removeAttribute('aria-label')); await page.waitForTimeout(200); } });
    const steps = await kit.steps(sessionId); const files = await kit.exportAll(review); const all = { steps: JSON.stringify(steps), ...files };
    say(`X ${name} ${how}`, { leaks: Object.keys(all).filter((k) => /zq81-|-secret|pasted/.test(all[k])), steps: steps.slice(1).map((s) => [s.action, s.fieldName, s.value]), colour: await kit.colourAt(review, await kit.picture(sessionId), ...spot) });
    await review.close();
  });
}
