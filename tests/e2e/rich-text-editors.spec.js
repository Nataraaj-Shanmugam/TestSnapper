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

const OTHERS = 'zq81 a line by Meera';
const pause = (page) => page.waitForTimeout(1_100);
const type = async (page, text) => { await page.keyboard.type(text, { delay: 15 }); };
/** Select the last `n` characters with the keyboard. */
const selectBack = async (page, n) => { for (let i = 0; i < n; i++) await page.keyboard.press('Shift+ArrowLeft'); };

/** Some editors put it in a moment later. */
const paste = async (page) => { await page.waitForTimeout(100); await page.keyboard.press('Control+V'); await page.waitForTimeout(150); };

/** [what the user does, the lines at first, the doing, the steps] */
const SITUATIONS = [
  ['type, pause, type on', [''], async (p) => { await type(p, 'Hello team'); await pause(p); await type(p, ' again'); }, ['Hello team', 'Hello team again']],
  ['type behind others\' words', [OTHERS, 'Agenda'], async (p) => { await type(p, ' for Monday'); }, ['for Monday']],
  ['type over a selection', [OTHERS, 'Draft 1'], async (p) => { await selectBack(p, 7); await type(p, 'Draft 2'); }, ['Draft 2']],
  ['correct a word', [OTHERS, 'mail recieve'], async (p) => { await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await selectBack(p, 2); await type(p, 'ei'); }, ['receive']],
  ['delete and type on', [OTHERS, ''], async (p) => { await type(p, 'helo'); await p.keyboard.press('Backspace'); await type(p, 'lo'); }, ['hello']],
  ['two lines', [''], async (p) => { await type(p, 'One'); await p.keyboard.press('Enter'); await type(p, 'Two'); }, ['One\nTwo']],
  ['paste', [OTHERS, ''], async (p) => { await p.keyboard.press('Control+V'); }, ['Order 7 is late']],
  ['paste behind one\'s own words', [OTHERS, ''], async (p) => { await type(p, 'see '); await pause(p); await p.keyboard.press('Control+V'); }, ['see', 'see Order 7 is late']],
  ['paste behind others\' words, then type', [OTHERS, 'Agenda'], async (p) => { await type(p, ' '); await paste(p); await type(p, ' ok'); }, ['Order 7 is late ok']],
  ['paste twice, on new lines', [OTHERS, 'Agenda'], async (p) => { for (let i = 0; i < 2; i++) { await p.keyboard.press('Enter'); await paste(p); } }, ['Order 7 is late\nOrder 7 is late']],
  ['paste over one\'s own word', [OTHERS, ''], async (p) => { await type(p, 'own three'); await pause(p); await selectBack(p, 5); await paste(p); await type(p, ' ok'); }, ['own three', 'own Order 7 is late ok']],
  ['paste over one\'s own word at once', [OTHERS, ''], async (p) => { await type(p, 'own three'); await selectBack(p, 5); await paste(p); }, ['own Order 7 is late']],
  ['paste over one\'s own word in the middle', [OTHERS, ''], async (p) => { await type(p, 'own three more'); for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowLeft'); await selectBack(p, 5); await paste(p); }, ['own Order 7 is late more']],
  ['paste over one\'s own word, a colleague\'s line below', [''], async (p) => { await type(p, 'own three'); await pause(p); await p.evaluate((t) => window.Editor.below(t), OTHERS); await selectBack(p, 5); await paste(p); }, ['own three', 'own Order 7 is late']],
  ['paste over others\' word', [OTHERS, 'Agenda word'], async (p) => { await selectBack(p, 4); await paste(p); await type(p, ' ok'); }, ['Order 7 is late ok']],
  ['paste over everything one typed', [OTHERS, ''], async (p) => { await type(p, 'three'); await pause(p); await selectBack(p, 5); await paste(p); }, ['three', 'Order 7 is late']],
  ['a composition given up', [OTHERS, ''], async (p) => {
    await type(p, 'ok ');
    const devtools = await p.context().newCDPSession(p);
    for (const t of ['か', '']) { await devtools.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await p.waitForTimeout(60); }
    await type(p, 'then');
  }, ['ok then']],
  ['undo, then type', [OTHERS, 'Agenda'], async (p) => { await type(p, ' wrong'); await pause(p); for (let i = 0; i < 6; i++) await p.keyboard.press('Control+Z'); await p.waitForTimeout(100); await p.keyboard.press('Control+End'); await type(p, ' right'); }, null],
  ['bold, others\' words and one\'s own', [OTHERS, 'Agenda'], async (p) => { await p.keyboard.press('Control+A'); await p.keyboard.press('Control+B'); await pause(p); await p.keyboard.press('Control+End'); await type(p, ' ok'); await p.keyboard.press('Control+B'); await type(p, ' now'); }, ['ok now']],
  ['a line shown below, then type on', [''], async (p) => { await type(p, 'Thanks'); await pause(p); await p.evaluate((t) => window.Editor.below(t), OTHERS); await type(p, ' Tom'); }, ['Thanks', 'Thanks Tom']],
  ['a line shown above while typing', ['Agenda'], async (p) => { await type(p, ' one'); await p.evaluate((t) => window.Editor.above(t), OTHERS); await type(p, ' two'); }, ['one two']],
  ['a colleague adds lines all the while', ['Agenda'], async (p) => {
    await p.evaluate((t) => { let n = 0; const timer = setInterval(() => { if (++n > 12) clearInterval(timer); else window.Editor[n % 2 ? 'above' : 'below'](`${t} ${n}`); }, 70); }, OTHERS);
    await type(p, ' my own words, typed at the same time');
    await p.waitForTimeout(500);
  }, ['my own words, typed at the same time']],
  ['the page empties it, as a chat box does', [''], async (p) => { await type(p, 'ok'); await p.evaluate(() => window.Editor.set([''])); await p.waitForTimeout(50); await type(p, 'no'); }, ['ok', 'no']],
  ['a list', [''], async (p) => { await type(p, '- milk'); }, null],
  ['quotes', [''], async (p) => { await type(p, 'say "hi" now'); }, null],
];

for (const name of ['Quill 2', 'TinyMCE 8, in its frame', 'CKEditor 5', 'Lexical']) {
  test(`Not in the list: a secret typed in ${name} is kept nowhere`, async () => {
    const [body, where] = EDITORS[name];
    await kit.settings({ captureLocators: true });
    const { review, sessionId } = await kit.record(`/secret-${Object.keys(EDITORS).indexOf(name)}`, body.replaceAll("'Body'", "'Password'"), async (page) => {
      await where(page).click();
      await type(page, 'zq81-');
      await pause(page);
      await type(page, 'secret');
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Control+B');
      await pause(page);
    }, { ready: async (page) => {
      await page.waitForFunction(() => !!window.Editor);
      if (name === 'Lexical') await page.evaluate(() => document.getElementById('editor').setAttribute('aria-label', 'Password'));
    } });
    const steps = await kit.steps(sessionId);
    const typed = steps.filter((s) => s.action === 'type').map((s) => s.value);
    expect(typed.length).toBeGreaterThan(0);
    expect(new Set(typed)).toEqual(new Set(['••••••••']));
    const kept = { steps: JSON.stringify(steps), ...(await kit.exportAll(review)) };
    for (const [place, text] of Object.entries(kept)) expect(text, place).not.toMatch(/zq81-|-secret/);
  });
}

test('Not in the list: TinyMCE in its frame on a page opened while recording', async () => {
  const [body, where] = EDITORS['TinyMCE 8, in its frame'];
  const go = (name, label) => kit.serve(`/late-${name}`, body.replaceAll("'Body'", `'${label}'`) + (name === 'one' ? `<p><a href="${kit.base}/late-two">Go on</a></p>` : ''));
  const [one, two] = [go('one', 'Body'), go('two', 'Password')];
  const { review, sessionId } = await kit.record('/late', `<a href="${one}">Go on</a>`, async (page) => {
    await page.getByRole('link').click();
    await page.waitForURL(one);
    await page.waitForFunction(() => !!window.Editor);
    await page.waitForTimeout(500);
    await where(page).click();
    await type(page, 'Hello team');
    await pause(page);
    await page.getByRole('link').click();
    await page.waitForURL(two);
    await page.waitForFunction(() => !!window.Editor);
    await page.waitForTimeout(500);
    await where(page).click();
    await type(page, 'zq81-secret');
    await pause(page);
  });
  const steps = await kit.steps(sessionId);
  expect(steps.filter((s) => s.action === 'type').map((s) => [s.fieldName, s.value])).toEqual([['Body', 'Hello team'], ['Password', '••••••••']]);
  const kept = { steps: JSON.stringify(steps), ...(await kit.exportAll(review)) };
  for (const [place, text] of Object.entries(kept)) expect(text, place).not.toMatch(/zq81-|-secret/);
});

// CKEditor and TinyMCE name an editor themselves when the page doesn't.
for (const [name, words, hidden] of [
  ['CKEditor 5', '<p>What is your PIN?</p>', true],
  ['CKEditor 5', '<label for="editor">Password</label>', true],
  ['CKEditor 5', '<p>What is your view?</p>', false],
  ['TinyMCE 8, in its frame', '<p>What is your PIN?</p>', true],
  ['TinyMCE 8, in its frame', '<label for="editor">Password</label>', true],
  ['TinyMCE 8, in its frame', '<p>What is your view?</p>', false],
]) {
  test(`Not in the list: in ${name} without a name, ${words} ${hidden ? 'hides' : 'does not hide'} the text`, async () => {
    const [body, where] = EDITORS[name];
    const at = `${name}${words}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const bare = body.replace(/^.*setAttribute\('aria-label', 'Body'.*$/m, '');
    expect(bare).not.toBe(body);
    const { review, sessionId } = await kit.record(`/bare-${at}`, words + bare, async (page) => {
      await where(page).click();
      await type(page, 'zq81-secret');
      await pause(page);
    }, { ready: (page) => page.waitForFunction(() => !!window.Editor) });
    const steps = await kit.steps(sessionId);
    expect(steps.filter((s) => s.action === 'type').map((s) => s.value)).toEqual([hidden ? '••••••••' : 'zq81-secret']);
    if (!hidden) return;
    const kept = { steps: JSON.stringify(steps), ...(await kit.exportAll(review)) };
    for (const [place, text] of Object.entries(kept)) expect(text, place).not.toMatch(/zq81-|-secret/);
  });
}

for (const [name, [body, where]] of Object.entries(EDITORS)) {
  test(`Not in the list: typing in ${name}`, async () => {
    test.setTimeout(150_000);
    const at = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const shown = {};
    const { review, sessionId } = await kit.record(`/editor-${at}`, `${body}<p><button type="button" id="next">Next</button></p>`, async (page) => {
      const editor = where(page);
      for (const [what, lines, act] of SITUATIONS) {
        if (what === 'paste') {
          await page.evaluate(() => {
            const from = document.body.appendChild(document.createElement('textarea'));
            from.value = 'Order 7 is late';
            from.select();
            document.execCommand('copy');
            from.remove();
          });
        }
        await page.evaluate((l) => window.Editor.set(l), lines);
        await editor.click();
        await page.keyboard.press('Control+End');
        await page.waitForTimeout(150); // CKEditor takes the new cursor place over a moment later
        await act(page);
        await pause(page);
        shown[what] = (await editor.innerText()).trim();
        await page.locator('#next').click();
      }
    }, { ready: (page) => page.waitForFunction(() => !!window.Editor) });
    const steps = await kit.steps(sessionId);
    const said = [[]];
    for (const step of steps) {
      if (step.action === 'type') said[said.length - 1].push(step.value);
      else if (step.action === 'click' && step.fieldName === 'Next') said.push([]);
    }
    SITUATIONS.forEach(([what], i) => console.log(`EDITOR ${name} | ${what} | page: ${JSON.stringify(shown[what])} | steps: ${JSON.stringify(said[i])}`));
    // Whatever an editor makes of it, nobody else's words are in a step or an export.
    expect(JSON.stringify(steps)).not.toMatch(/zq81|Meera/i);
    for (const [format, text] of Object.entries(await kit.exportAll(review))) expect(text, format).not.toMatch(/zq81|Meera/i);
    const wanted = Object.fromEntries(SITUATIONS.filter(([, , , s]) => s).map(([what, , , s]) => [what, s]));
    const got = Object.fromEntries(SITUATIONS.map(([what], i) => [what, said[i]]).filter(([what]) => wanted[what]));
    expect(got).toEqual(wanted);
  });
}
