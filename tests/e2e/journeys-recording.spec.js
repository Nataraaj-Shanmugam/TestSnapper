/**
 * Journeys: recording control (RC) and what the recorder captures (AC).
 * IDs are those in JOURNEYS.md.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JourneyKit, PANEL } = require('./helpers/journey-kit');
const { HEADLESS } = require('./launch-options');

const kit = new JourneyKit();
test.beforeAll(() => kit.open());
test.afterAll(() => kit.close());
test.beforeEach(() => kit.reset());

const button = (name) => `<p><button type="button">${name}</button></p>`;
const actions = (steps) => steps.map((s) => s.action);

// ── Recording control ────────────────────────────────────────────────────────

test('RC02 Start on a Chrome page is refused with a message', async () => {
  const internal = await kit.context.newPage();
  await internal.goto('chrome://version');
  const popup = await kit.popup();
  await internal.bringToFront();
  await popup.evaluate(() => document.getElementById('startBtn').click()); // the tab in front is the Chrome page
  await expect(popup.locator('#message')).toContainText('Cannot record on Chrome internal pages');
  await expect(popup.locator('#stateText')).toHaveText('Ready');
  await expect(popup.locator('#startBtn')).toBeVisible();
});

test('RC04 Pause and Resume with the popup\'s buttons', async () => {
  const rec = await kit.start('/rc04', button('Before') + button('During') + button('After'));
  await rec.target.getByRole('button', { name: 'Before' }).click();
  const popup = await kit.popup();
  await popup.locator('#pauseBtn').click();
  await expect(popup.locator('#message')).toContainText('Recording paused');
  await expect(popup.locator('#stateText')).toHaveText('Paused');
  await expect(popup.locator('#pauseBtn')).toBeHidden();
  await expect(popup.locator('#resumeBtn')).toBeVisible();
  await expect(popup.locator('#screenshotBtn')).toBeDisabled();
  await rec.target.bringToFront();
  await rec.target.getByRole('button', { name: 'During' }).click();
  await popup.bringToFront();
  await popup.locator('#resumeBtn').click();
  await expect(popup.locator('#stateText')).toHaveText('Recording');
  await expect(popup.locator('#pauseBtn')).toBeVisible();
  await rec.target.bringToFront();
  await rec.target.getByRole('button', { name: 'After' }).click();
  await rec.target.waitForTimeout(400);
  const review = await kit.stop(rec);
  expect(await kit.sentences(review)).toEqual([kit.opens('/rc04'), 'Click "Before"', 'Click "After"']);
});

test('RC07 RC08 The popup\'s Screenshot button works, and its counters follow the recording', async () => {
  const rec = await kit.start('/rc08', button('One') + button('Two'));
  await rec.target.getByRole('button', { name: 'One' }).click();
  await rec.target.getByRole('button', { name: 'Two' }).click();
  await rec.target.waitForTimeout(600);
  const popup = await kit.popup();
  await popup.waitForTimeout(800); // the numbers count up when the popup opens
  await expect(popup.locator('#stepCount')).toHaveText('3'); // opening the page, and two clicks
  await expect(popup.locator('#screenshotCount')).toHaveText('0');
  await popup.locator('#screenshotBtn').click();
  await expect(popup.locator('#message')).toContainText('Screenshot captured');
  await expect(popup.locator('#stepCount')).toHaveText('4', { timeout: 8_000 });
  await expect(popup.locator('#screenshotCount')).toHaveText('1');
  await expect(popup.locator('#screenshotCount + .stat-label')).toHaveText('screenshot');
  const seconds = (await popup.locator('#sessionDuration').innerText()).split(':').reduce((m, s) => m * 60 + Number(s), 0);
  expect(seconds, 'the time runs').toBeGreaterThan(0);
  const review = await kit.stop(rec);
  await expect(review.locator('.step-card').nth(3).locator('.step-thumb img')).toBeVisible();
});

test('RC10 The floating panel appears with a running timer and goes away on Stop', async () => {
  const rec = await kit.start('/rc10', button('One'));
  const panel = rec.target.locator(PANEL);
  await expect(panel.locator('.panel')).toBeVisible();
  for (const id of ['btn-pause', 'btn-screenshot', 'btn-stop']) await expect(panel.locator(`#${id}`)).toBeVisible();
  const first = await panel.locator('#time-display').innerText();
  expect(first).toMatch(/^\d\d:\d\d$/);
  await expect(panel.locator('#time-display')).not.toHaveText(first, { timeout: 4_000 });
  await rec.target.getByRole('button', { name: 'One' }).click();
  await kit.send(rec.ctl, { action: 'stopRecording' });
  await expect(panel).toHaveCount(0);
});

test('RC11 RC13 Pause, resume and stop with the floating panel', async () => {
  const rec = await kit.start('/rc11', button('Before') + button('During') + button('After'));
  const panel = rec.target.locator(PANEL);
  await rec.target.getByRole('button', { name: 'Before' }).click();
  await panel.locator('#btn-pause').click();
  await expect(panel.locator('#btn-resume')).toBeVisible();
  await expect(panel.locator('#btn-pause')).toBeHidden();
  const frozen = await panel.locator('#time-display').innerText();
  await rec.target.getByRole('button', { name: 'During' }).click();
  await rec.target.waitForTimeout(2_200);
  await expect(panel.locator('#time-display'), 'the timer stands still while paused').toHaveText(frozen);
  await panel.locator('#btn-resume').click();
  await expect(panel.locator('#btn-pause')).toBeVisible();
  await rec.target.getByRole('button', { name: 'After' }).click();
  await rec.target.waitForTimeout(400);
  await panel.locator('#btn-stop').click();
  const review = await kit.reviewFor(rec.sessionId);
  expect(await kit.sentences(review)).toEqual([kit.opens('/rc11'), 'Click "Before"', 'Click "After"']);
  await expect(panel).toHaveCount(0);
});

test('RC14 The panel moves by mouse and arrow keys, and stays there on the next page', async () => {
  const next = kit.serve('/rc14-next', button('Next page button'));
  const rec = await kit.start('/rc14', `<a id="go" href="${next}">Go on</a>`);
  const page = rec.target;
  const box = () => page.locator(PANEL).boundingBox();
  const start = await box();
  const grip = await page.locator(PANEL).locator('#time-display').boundingBox();
  await page.mouse.move(grip.x + 5, grip.y + 5);
  await page.mouse.down();
  await page.mouse.move(grip.x - 295, grip.y + 405, { steps: 8 });
  await page.mouse.up();
  const dragged = await box();
  expect(dragged.x).toBeCloseTo(start.x - 300, -1);
  expect(dragged.y).toBeCloseTo(start.y + 400, -1);

  await page.locator(PANEL).locator('.panel').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  const nudged = await box();
  expect(Math.round(nudged.x - dragged.x)).toBe(10);
  expect(Math.round(nudged.y - dragged.y)).toBe(50);
  await page.waitForTimeout(300);

  await page.click('#go');
  await page.waitForURL(next);
  await page.waitForSelector(PANEL, { state: 'attached' });
  await expect.poll(async () => Math.round((await box()).x)).toBe(Math.round(nudged.x));
  expect(Math.round((await box()).y)).toBe(Math.round(nudged.y));
});

/**
 * Press a Chrome keyboard shortcut. Playwright's own key events go to the page
 * and never reach Chrome's shortcuts, so on a Linux display with xdotool the
 * keys are pressed for real. Elsewhere the command is delivered to the
 * background, after checking that Chrome has the keys bound to it.
 */
let realKeys = null;
async function shortcut(rec, command, keys) {
  if (realKeys === null) {
    realKeys = false;
    if (!HEADLESS && process.platform === 'linux') {
      try { execFileSync('xdotool', ['version'], { stdio: 'ignore' }); realKeys = true; } catch { /* not installed */ }
    }
    console.log(`keyboard shortcuts: ${realKeys ? 'real key presses (xdotool)' : 'command delivered to the background'}`);
  }
  if (realKeys) {
    await rec.target.bringToFront();
    const windows = execFileSync('xdotool', ['search', '--onlyvisible', '--class', 'chrom']).toString().trim().split('\n');
    execFileSync('xdotool', ['windowfocus', '--sync', windows[windows.length - 1]]);
    execFileSync('xdotool', ['key', '--clearmodifiers', keys.toLowerCase()]);
    return;
  }
  const bound = await rec.ctl.evaluate((c) => chrome.commands.getAll().then((all) => all.find((x) => x.name === c)?.shortcut), command);
  expect(bound.replace(/\s/g, ''), `${command} is bound`).toMatch(/Ctrl\+Shift\+|⇧⌘|⌘⇧/);
  const sw = kit.context.serviceWorkers()[0] || await kit.context.waitForEvent('serviceworker');
  await sw.evaluate((c) => chrome.commands.onCommand.dispatch(c), command);
}

test('RC15 RC16 RC17 Keyboard shortcuts take a screenshot, pause, resume and stop', async () => {
  const rec = await kit.start('/rc15', button('Before') + button('During') + button('After'));
  const panel = rec.target.locator(PANEL);
  await rec.target.getByRole('button', { name: 'Before' }).click();
  await shortcut(rec, 'capture_screenshot', 'Ctrl+Shift+S');
  await expect.poll(async () => actions((await kit.send(rec.ctl, { action: 'getSessionSteps', sessionId: rec.sessionId })).steps), { timeout: 8_000 })
    .toEqual(['navigate', 'click', 'screenshot']);
  await shortcut(rec, 'toggle_recording', 'Ctrl+Shift+U');
  await expect(panel.locator('#btn-resume')).toBeVisible();
  await rec.target.getByRole('button', { name: 'During' }).click();
  await shortcut(rec, 'toggle_recording', 'Ctrl+Shift+U');
  await expect(panel.locator('#btn-pause')).toBeVisible();
  await rec.target.getByRole('button', { name: 'After' }).click();
  await rec.target.waitForTimeout(400);
  await shortcut(rec, 'stop_recording', 'Ctrl+Shift+E');
  const review = await kit.reviewFor(rec.sessionId);
  expect(await kit.sentences(review)).toEqual([kit.opens('/rc15'), 'Click "Before"', 'Manual screenshot', 'Click "After"']);
});

test('RC18 The toolbar badge shows recording, paused and off', async () => {
  const rec = await kit.start('/rc18', button('One'));
  const badge = () => rec.ctl.evaluate(async (tabId) => ({
    text: await chrome.action.getBadgeText({ tabId }), title: await chrome.action.getTitle({ tabId }),
  }), rec.tabId);
  expect(await badge()).toEqual({ text: '●', title: 'TestSnapper - Recording' });
  await kit.send(rec.ctl, { action: 'pauseRecording' });
  expect(await badge()).toEqual({ text: '❚❚', title: 'TestSnapper - Paused' });
  await kit.send(rec.ctl, { action: 'resumeRecording' });
  expect((await badge()).text).toBe('●');
  await kit.send(rec.ctl, { action: 'stopRecording' });
  expect(await badge()).toEqual({ text: '', title: 'TestSnapper - Record UI Tests' });
});

test('RC20 A paused recording stays paused after the page changes', async () => {
  const next = kit.serve('/rc20-next', button('Paused click') + button('Resumed click'));
  const rec = await kit.start('/rc20', `${button('First')}<a id="go" href="${next}">Go on</a>`);
  const panel = rec.target.locator(PANEL);
  await rec.target.getByRole('button', { name: 'First' }).click();
  await panel.locator('#btn-pause').click();
  await expect(panel.locator('#btn-resume')).toBeVisible();
  await rec.target.click('#go');
  await rec.target.waitForURL(next);
  await expect(panel.locator('#btn-resume')).toBeVisible({ timeout: 8_000 });
  await rec.target.getByRole('button', { name: 'Paused click' }).click();
  await panel.locator('#btn-resume').click();
  await expect(panel.locator('#btn-pause')).toBeVisible();
  await rec.target.getByRole('button', { name: 'Resumed click' }).click();
  await rec.target.waitForTimeout(400);
  const review = await kit.stop(rec);
  const said = await kit.sentences(review);
  expect(said).toContain('Click "First"');
  expect(said).toContain('Click "Resumed click"');
  expect(said.join('\n')).not.toMatch(/Paused click|Go on/);
});

test('RC21 Nothing done in other tabs is recorded', async () => {
  const rec = await kit.start('/rc21', button('Recorded tab'));
  const other = await kit.context.newPage();
  await other.goto(kit.serve('/rc21-other', button('Other tab')));
  await other.waitForTimeout(500);
  await expect(other.locator(PANEL), 'no panel in the other tab').toHaveCount(0);
  await other.getByRole('button', { name: 'Other tab' }).click();
  await other.waitForTimeout(500);
  await rec.target.bringToFront();
  await rec.target.getByRole('button', { name: 'Recorded tab' }).click();
  await rec.target.waitForTimeout(400);
  const review = await kit.stop(rec);
  expect(await kit.sentences(review)).toEqual([kit.opens('/rc21'), 'Click "Recorded tab"']);
});

test('RC23 A recording carries on after Chrome restarts the background worker', async () => {
  const rec = await kit.start('/rc23', button('Before restart') + button('After restart'));
  await rec.target.getByRole('button', { name: 'Before restart' }).click();
  await rec.target.waitForTimeout(500);
  const cdp = await kit.context.newCDPSession(rec.ctl);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await rec.target.waitForTimeout(500);
  await rec.target.getByRole('button', { name: 'After restart' }).click();
  await rec.target.waitForTimeout(1_500);
  const popup = await kit.popup();
  await expect(popup.locator('#stateText')).toHaveText('Recording');
  await popup.close();
  const review = await kit.stop(rec);
  expect(await kit.sentences(review)).toEqual([kit.opens('/rc23'), 'Click "Before restart"', 'Click "After restart"']);
});

test('RC24 After a browser crash the steps are kept and marked "Ended unexpectedly"', async () => {
  test.skip(process.platform === 'win32', 'ends the browser with a POSIX signal');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-crash-'));
  const crash = new JourneyKit();
  await crash.open({ userDataDir: dir });
  let sessionId;
  try {
    const rec = await crash.start('/rc24', button('Before the crash'));
    sessionId = rec.sessionId;
    await rec.target.getByRole('button', { name: 'Before the crash' }).click();
    await rec.target.waitForTimeout(1_000);
    const closed = crash.context.waitForEvent('close', { timeout: 15_000 });
    const pids = execFileSync('ps', ['-axww', '-o', 'pid=,args=']).toString().split('\n')
      .filter((l) => l.includes(`--user-data-dir=${dir}`) && !l.includes('--type=')).map((l) => parseInt(l, 10));
    expect(pids.length, 'the browser process is found').toBeGreaterThan(0);
    for (const pid of pids) process.kill(pid, 'SIGKILL');
    await closed;

    fs.rmSync(path.join(dir, 'SingletonLock'), { force: true });
    await crash.open({ userDataDir: dir });
    const popup = await crash.popup('export');
    await popup.locator('#sessionDropdown').selectOption(sessionId);
    await expect(popup.locator('#sessionSummary')).toContainText('Ended unexpectedly');
    const review = await crash.review(sessionId);
    await expect(review.locator('#message')).toContainText('ended unexpectedly');
    expect(await crash.sentences(review)).toEqual([crash.opens('/rc24'), 'Click "Before the crash"']);
  } finally {
    await crash.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── Capturing actions ────────────────────────────────────────────────────────

test('AC05 AC06 AC07 Dropdowns, checkboxes and radio buttons read as a person would say them', async () => {
  const { review } = await kit.record('/ac05', `
    <p><label for="country">Country</label> <select id="country"><option value="">Choose</option><option value="in">India</option><option value="ae">United Arab Emirates</option></select></p>
    <p><label><input type="checkbox" id="terms"> Send me updates</label></p>
    <p><label><input type="radio" name="ship" value="std"> Standard delivery</label>
       <label><input type="radio" name="ship" value="exp" id="exp"> Express delivery</label></p>`,
  async (page) => {
    // Picked by typing its first letter: selectOption() sends events the recorder rightly ignores.
    await page.locator('#country').focus();
    await page.keyboard.press('u');
    await expect(page.locator('#country')).toHaveValue('ae');
    await page.waitForTimeout(1_000);
    await page.locator('#terms').click();
    await page.waitForTimeout(700);
    await page.locator('#terms').click();
    await page.waitForTimeout(700);
    await page.locator('#exp').click();
    await page.waitForTimeout(700);
  });
  const said = await kit.sentences(review);
  expect(said).toEqual([
    kit.opens('/ac05'), 'Select "United Arab Emirates" from Country', 'Check "Send me updates"', 'Uncheck "Send me updates"', 'Select "Express delivery"',
  ]);
});

test('AC09 Several lines typed in a text box are one step, line breaks included', async () => {
  const { review, sessionId } = await kit.record('/ac09', '<label for="c">Comment</label><br><textarea id="c" rows="4"></textarea>', async (page) => {
    await page.locator('#c').click();
    await page.keyboard.type('First line', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second line', { delay: 12 });
    await page.waitForTimeout(1_200);
  });
  const steps = await kit.steps(sessionId);
  expect(steps.slice(1).map((s) => [s.action, s.fieldName, s.value])).toEqual([['type', 'Comment', 'First line\nSecond line']]);
  const said = (await kit.sentences(review))[1];
  expect(said).toContain('First line');
  expect(said).toContain('Second line');
});

test('AC10 Choosing a file to upload is a step that names the file and the field', async ({}, info) => {
  const file = info.outputPath('invoice-march.pdf');
  fs.writeFileSync(file, 'test');
  const { review } = await kit.record('/ac10', '<label for="f">Attachment</label> <input type="file" id="f">', async (page) => {
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#f').click();
    await (await chooser).setFiles(file);
    await page.waitForTimeout(1_200);
  });
  const said = (await kit.sentences(review)).slice(1);
  expect(said).toHaveLength(1);
  expect(said[0]).toContain('invoice-march.pdf');
  expect(said[0]).toContain('Attachment');
});

test('AC10 The file step shows the file\'s name, not Chrome\'s made-up folder', async ({}, info) => {
  const file = info.outputPath('photo.png');
  fs.writeFileSync(file, 'test');
  const { review } = await kit.record('/ac10b', '<label for="f">Photo</label> <input type="file" id="f">', async (page) => {
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#f').click();
    await (await chooser).setFiles(file);
    await page.waitForTimeout(1_200);
  });
  const said = (await kit.sentences(review)).slice(1);
  console.log(`file step: ${said}`);
  expect(said[0]).not.toContain('fakepath');
  expect(said).toEqual(['Type "photo.png" in Photo']);
});

test('Not in the list: typing in a rich-text editor is recorded', async () => {
  const { review } = await kit.record('/rich-text', '<div id="ed" contenteditable="true" role="textbox" aria-label="Message" style="min-height:60px;border:1px solid"></div>', async (page) => {
    await kit.type(page, '#ed', 'Hello team');
  });
  const said = await kit.sentences(review);
  console.log(`rich-text steps: ${JSON.stringify(said)}`);
  expect(said.join('\n')).toContain('Hello team');
  expect(said).toEqual([kit.opens('/rich-text'), 'Click "Message"', 'Type "Hello team" in Message']);
});

/** A chat page: Enter or Send puts the message in the list and empties the editor. */
const CHAT = `<div id="ed" contenteditable="true" role="textbox" aria-label="Message" style="min-height:40px;border:1px solid"></div>
  <button type="button" id="send">Send</button><ul id="list"></ul><script>
  const ed = document.getElementById('ed');
  const send = () => { const li = document.createElement('li'); li.textContent = ed.innerText; list.append(li); ed.textContent = ''; };
  ed.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  document.getElementById('send').addEventListener('click', send);</script>`;

test('Not in the list: messages sent with Enter or a Send button right after typing are recorded in order', async () => {
  const { review } = await kit.record('/rich-chat', CHAT, async (page) => {
    await page.locator('#ed').focus();
    await page.keyboard.type('On my way', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.keyboard.type('Two minutes', { delay: 12 });
    await page.locator('#send').click();
    await expect(page.locator('#list li')).toHaveText(['On my way', 'Two minutes']);
    await page.waitForTimeout(1_100);
  });
  expect((await kit.sentences(review)).slice(1)).toEqual(['Type "On my way" in Message', 'Type "Two minutes" in Message', 'Click "Send"']);
});

test('Not in the list: lines typed in a rich-text editor just before Stop are one step', async () => {
  const { review } = await kit.record('/rich-lines', CHAT.replace(/<script>[\s\S]*/, ''), async (page) => {
    await page.locator('#ed').focus();
    await page.keyboard.type('First line', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second line', { delay: 12 });
  });
  expect((await kit.sentences(review)).slice(1)).toEqual(['Type "First line\nSecond line" in Message']);
});

test('Not in the list: a secret typed in a rich-text editor is stored nowhere', async () => {
  await kit.settings({ captureLocators: true });
  const { review, sessionId } = await kit.record('/rich-secret', '<p id="l">API key</p><div id="ed" contenteditable="true" aria-labelledby="l" style="min-height:40px;border:1px solid"></div><button type="button">Save</button>', async (page) => {
    await kit.type(page, '#ed', 'zq81-secret-77');
    await page.locator('#ed').click();
    await page.getByRole('button', { name: 'Save' }).click();
    await page.waitForTimeout(400);
  });
  expect((await kit.sentences(review)).slice(1)).toContain('Type "••••••••" in API key');
  expect(await kit.steps(sessionId)).not.toHaveLength(0);
  const stored = await review.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
  expect(JSON.stringify(await kit.steps(sessionId)) + stored).not.toContain('zq81');
});

// ── Rich-text editors: secrets, other people's words, pages that take over ────

const BOX = 'style="min-height:60px;border:1px solid"';
/** Click-to-edit: Enter, or leaving the field, turns the editor into plain text. */
const LOCKS = `<script>
  for (const type of ['keydown', 'blur']) ed.addEventListener(type, (e) => {
    if (type === 'blur' || e.key === 'Enter') { e.preventDefault(); ed.contentEditable = 'false'; }
  });</script>`;
/** The older kind of editor: a frame whose whole document is in design mode. */
const designFrame = (attrs, style = '') => `<iframe id="f" title="Editor" style="width:500px;height:160px"></iframe><script>
  const d = f.contentDocument; d.open(); d.write("<body ${attrs} style='margin:0;min-height:150px;${style}'></body>"); d.close(); d.designMode = 'on';</script>`;
const typed = (steps) => steps.filter((s) => s.action === 'type').map((s) => s.value);

/** The words are in no stored step, nowhere else in Chrome's storage, and in none of the five export formats. */
async function expectNowhere(review, sessionId, words) {
  const steps = await kit.steps(sessionId);
  // Steps are stored packed, so this session's are unpacked to look inside. Pictures and other
  // tests' packed steps are left out: four letters turn up in such an encoding by chance.
  const stored = await review.evaluate(async (id) => {
    const PACKED = 'COMPRESSED::GZIP::';
    const all = await chrome.storage.local.get(null);
    for (const [key, value] of Object.entries(all)) {
      if (typeof value !== 'string' || !value.startsWith(PACKED)) continue;
      const bytes = Uint8Array.from(atob(value.slice(PACKED.length)), (c) => c.charCodeAt(0));
      all[key] = key.includes(id) ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : 'packed';
    }
    return JSON.stringify(all, (key, value) => (typeof value !== 'string' ? value : value.startsWith('data:image/') ? 'picture' : value.startsWith(PACKED) ? 'packed' : value));
  }, sessionId);
  expect(stored, 'this session is in the storage, readable').toContain(sessionId);
  const places = { steps: JSON.stringify(steps), stored, ...(await kit.exportAll(review)) };
  expect(Object.keys(places)).toEqual(['steps', 'stored', 'docx', 'pdf', 'csv', 'markdown', 'json']);
  for (const word of words) {
    const found = Object.keys(places).filter((name) => places[name].includes(word));
    expect(found.map((name) => `${name}: ${places[name].slice(Math.max(0, places[name].indexOf(word) - 60), places[name].indexOf(word) + 60)}`), word).toEqual([]);
  }
  return steps;
}

test('Not in the list: a secret in an editor that locks itself on Enter is stored and exported nowhere', async () => {
  await kit.settings({ captureLocators: true });
  const { review, sessionId } = await kit.record('/rich-lock-secret', `<div id="ed" contenteditable="true" aria-label="Password" ${BOX}></div>${LOCKS}`, async (page) => {
    await kit.type(page, '#ed', 'zq81-');
    await page.keyboard.type('wxq-77', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1_100);
  });
  const steps = await expectNowhere(review, sessionId, ['zq81-', 'wxq-77']);
  expect(new Set(typed(steps))).toEqual(new Set(['••••••••']));
});

test('Not in the list: a secret in a design-mode editor is stored and exported nowhere, and covered in screenshots', async () => {
  await kit.settings({ captureLocators: true });
  let at;
  const { review, sessionId } = await kit.record('/rich-design-secret', `${designFrame("aria-label='Password'", 'background:#fff')}${button('Elsewhere')}`, async (page) => {
    await page.frameLocator('#f').locator('body').click();
    await page.keyboard.type('zq81-secret', { delay: 12 });
    await page.waitForTimeout(1_100);
    await page.getByRole('button', { name: 'Elsewhere' }).click();
    const b = await page.locator('#f').boundingBox();
    at = [b.x + b.width - 30, b.y + 20]; // clear of the text
    await page.locator(PANEL).locator('#btn-screenshot').click();
    await page.waitForTimeout(1_500);
  });
  expect(await kit.colourAt(review, await kit.picture(sessionId), ...at), 'covered').toEqual([31, 41, 55]);
  const steps = await expectNowhere(review, sessionId, ['zq81-']);
  expect(typed(steps)).toEqual(['••••••••']);
});

test('Not in the list: text typed in a nameless design-mode editor is not its name, and is masked everywhere', async () => {
  await kit.settings({ captureLocators: true });
  const { review, sessionId } = await kit.record('/rich-design-plain', designFrame(''), async (page) => {
    await page.frameLocator('#f').locator('body').click();
    await page.keyboard.type('Card 4242 4242 4242 4242 jo.bloggs@site.io', { delay: 12 });
    await page.waitForTimeout(1_100);
  });
  const step = (await expectNowhere(review, sessionId, ['4242 4242', 'jo.bloggs'])).find((s) => s.action === 'type');
  expect(step.value).toBe('Card **** **** **** **** jo***@site.io');
  expect(step.fieldName).not.toContain('Card');
  expect(step.targetLabel).toBe('');
});

test('Not in the list: typing with pauses in a nameless editor opens no prompt and stays as typed', async () => {
  const { review, sessionId } = await kit.record('/rich-nameless', `<div class="editor">${button('Bold')}<div class="ProseMirror" contenteditable="true" ${BOX}><p><br></p></div></div>`, async (page) => {
    await page.locator('.ProseMirror').click();
    for (const words of ['One', ' two', ' three']) {
      await page.keyboard.type(words, { delay: 12 });
      await page.waitForTimeout(1_300);
      await expect(page.locator('[id^="testsnapper-modal-host-"]')).toHaveCount(0);
    }
    expect((await page.locator('.ProseMirror').innerText()).trim()).toBe('One two three');
  });
  const steps = (await kit.steps(sessionId)).filter((s) => s.action === 'type');
  expect(steps.map((s) => [s.fieldName, s.needsName, s.value])).toEqual(
    ['One', 'One two', 'One two three'].map((value) => ['Unnamed field', true, value]));
  for (const [format, text] of Object.entries(await kit.exportAll(review))) expect(text, format).toContain('One two three');
});

test('Not in the list: text typed in a click-to-edit field is recorded when it locks on Enter or when left', async () => {
  for (const leave of ['Enter', 'Tab']) {
    const { review, sessionId } = await kit.record(`/rich-lock-${leave}`, `<div id="ed" contenteditable="true" aria-label="Title" ${BOX}>Old title</div>${LOCKS}${button('Next')}`, async (page) => {
      await page.locator('#ed').click();
      await page.keyboard.press('Control+A');
      await page.keyboard.type('New name', { delay: 12 });
      await page.keyboard.press(leave);
      await page.waitForTimeout(1_100);
    });
    expect(typed(await kit.steps(sessionId)), leave).toEqual(['New name']);
    await review.close();
  }
});

test('Not in the list: a step holds what was typed in an editor, not the mail or document already in it', async () => {
  const mail = `<div id="ed" contenteditable="true" aria-label="Reply" ${BOX}><p id="top"><br></p><blockquote>From: Ravi<br>Meera moves to Pune on Friday.</blockquote><p id="sig">Regards</p></div>`;
  const reply = await kit.record('/rich-reply', mail, async (page) => {
    await kit.type(page, '#top', 'Ok');
    await page.keyboard.type(', thanks', { delay: 12 });
    await page.locator('#sig').click(); // the end of the text, within the same pause
    await page.keyboard.press('End');
    await page.keyboard.type(' Jo', { delay: 12 });
    await page.waitForTimeout(1_100);
  });
  expect(typed(await expectNowhere(reply.review, reply.sessionId, ['Meera', 'Ravi']))).toEqual(['Ok', 'Ok, thanks', 'Jo']);
  await reply.review.close();

  const long = await kit.record('/rich-long', `<div id="ed" contenteditable="true" aria-label="Page" ${BOX}><p>${'word '.repeat(1_200)}</p><p id="end">End.</p></div>`, async (page) => {
    await page.locator('#end').click();
    await page.keyboard.press('Control+End');
    for (const words of [' First edit.', ' Second edit.']) { await page.keyboard.type(words, { delay: 12 }); await page.waitForTimeout(1_100); }
  });
  expect(typed(await kit.steps(long.sessionId))).toEqual(['First edit.', 'First edit. Second edit.']);
});

/** An editor that cancels each change and makes it itself, as many frameworks do. */
const OWN_KEYS = `<script>
  for (const ed of document.querySelectorAll('[contenteditable]')) for (const type of ['beforeinput', 'paste']) ed.addEventListener(type, (e) => {
    e.preventDefault();
    const range = getSelection().getRangeAt(0);
    range.deleteContents();
    range.insertNode(document.createTextNode((type === 'paste' ? e.clipboardData.getData('text') : e.data) || ''));
    range.collapse(false);
    ed.normalize();
  });</script>`;

for (const [kind, script] of [['an ordinary editor', ''], ['an editor that handles its own keys', OWN_KEYS]]) {
  test(`Not in the list: replacing selected text records whole words, in ${kind}`, async () => {
    test.setTimeout(90_000);
    // name: [text before, the part selected, typed (or pasted, deleted, undone), the page's text after, the steps]
    const rows = {
      Whole: ['Draft 1', 'Draft 1', 'Draft 2', 'Draft 2', ['Draft 2']],
      Word: ['Meet on Tuesday at noon', 'Tuesday', 'Thursday', 'Meet on Thursday at noon', ['Thursday']],
      Cell: ['150', null, '175', '175', ['175']],
      Paste: ['Order 1001 is late', 'Order 1001 is late', { paste: 'Order 1002 is late' }, 'Order 1002 is late', ['Order 1002 is late']],
      Part: ['I recieve mail', 'ie', 'ei', 'I receive mail', ['receive']],
      Emoji: ['Mood 😀 today', '😀', '😃', 'Mood 😃 today', ['😃']],
      Middle: ['one three', '', 'two ', 'one two three', ['two']],
      Repeated: ['banana', 'banana', 'ban', 'ban', ['ban']],
      Letter: ['hello world', 'hello world', 'h', 'h', ['h']],
      Delete: ['Meet on Tuesday at noon', 'Tuesday ', { press: 'Delete' }, 'Meet on at noon', []],
      ...(script ? {} : { Undo: ['Base', 'Base', { undo: 'Bold' }, 'Base', ['Bold']] }),
    };
    const body = Object.entries(rows).map(([name, [before]]) => `<div contenteditable="true" id="${name}" aria-label="${name}" style="border:1px solid">${before}</div>`).join('') +
      `<script>Cell.addEventListener('focus', () => setTimeout(() => getSelection().selectAllChildren(Cell), 0));</script>${script}`;
    const { review, sessionId } = await kit.record(`/rich-replace-${script ? 'own' : 'plain'}`, body, async (page) => {
      for (const [name, [before, part, act, after]] of Object.entries(rows)) {
        const ed = page.locator(`#${name}`);
        if (act.paste) {
          await page.evaluate((text) => {
            const from = document.body.appendChild(document.createElement('textarea'));
            from.value = text;
            from.select();
            document.execCommand('copy');
            from.remove();
          }, act.paste);
        }
        await ed.click();
        await page.waitForTimeout(100);
        if (part !== null) {
          await ed.evaluate((el, at) => { getSelection().setBaseAndExtent(el.firstChild, at[0], el.firstChild, at[1]); },
            part ? [before.indexOf(part), before.indexOf(part) + part.length] : [4, 4]);
        }
        if (act.paste) await page.keyboard.press('Control+V');
        else if (act.press) await page.keyboard.press(act.press);
        else await page.keyboard.type(act.undo || act, { delay: 12 });
        if (act.undo) {
          await page.waitForTimeout(1_100);
          for (let i = 0; i < 6 && (await ed.innerText()) !== before; i++) await page.keyboard.press('Control+Z');
        }
        expect((await ed.innerText()).replace(/\s+/g, ' '), name).toBe(after);
      }
      await page.waitForTimeout(1_100);
    });
    const steps = (await kit.steps(sessionId)).filter((s) => s.action === 'type');
    const said = Object.fromEntries(Object.keys(rows).map((name) => [name, steps.filter((s) => s.fieldName === name).map((s) => s.value)]));
    expect(said).toEqual(Object.fromEntries(Object.entries(rows).map(([name, row]) => [name, row[4]])));
    const files = await kit.exportAll(review);
    for (const format of ['csv', 'markdown', 'json']) expect(files[format], format).toContain('Order 1002 is late');
  });
}

test('Not in the list: a title renamed in a click-to-edit field is recorded whole', async () => {
  const { sessionId } = await kit.record('/rich-rename', `<div id="ed" contenteditable="true" aria-label="Title" ${BOX}>Sprint 14 plan</div>${LOCKS}`, async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Sprint 15 plan', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1_100);
  });
  expect(typed(await kit.steps(sessionId))).toEqual(['Sprint 15 plan']);
});

test('Not in the list: a secret already in an editor is stored and exported nowhere when the card around it is clicked', async () => {
  await kit.settings({ captureLocators: true });
  const { review, sessionId } = await kit.record('/rich-card-secret', `<div id="card" tabindex="0" style="padding:30px;border:1px solid">Login <div contenteditable="true" aria-label="Password" ${BOX}>zq81-filled</div></div>`, async (page) => {
    await page.locator('#card').click({ position: { x: 10, y: 10 } });
    await page.locator('#card').click({ position: { x: 10, y: 10 }, button: 'right' });
    await page.waitForTimeout(400);
  });
  const steps = await expectNowhere(review, sessionId, ['zq81-']);
  expect(steps.slice(1).map((s) => [s.action, s.fieldName])).toEqual([['click', 'Login'], ['rightclick', 'Login']]);
});

test('Not in the list: words the page or a colleague puts next to the typing are in no step', async () => {
  test.setTimeout(150_000);
  const MAIL = 'On Monday Meera wrote: zq81 salary goes to 42 lakh.';
  // name: [the editor's content, what a button does (`ed` is the editor, `own` its first line), what the user does, the steps]
  const add = `const q = document.createElement('blockquote'); q.textContent = '${MAIL}';`;
  const line = '<div class="own"><br></div>';
  const rows = {
    QuoteBelow: [line, `${add} ed.append(q);`, async (t) => { await t.type('Thanks'); await t.press(); await t.type(' Tom'); }, ['Thanks', 'Thanks Tom']],
    QuoteAtOnce: [line, `${add} ed.append(q);`, async (t) => { await t.type('Thanks', 100); await t.press(); }, ['Thanks']],
    QuoteShown: [`${line}<blockquote hidden>${MAIL}</blockquote>`, `ed.querySelector('blockquote').hidden = false;`, async (t) => { await t.type('Thanks'); await t.press(); await t.type(' Tom'); }, ['Thanks', 'Thanks Tom']],
    QuoteHidden: [`${line}<blockquote>${MAIL}</blockquote>`, `ed.querySelector('blockquote').hidden = true;`, async (t) => { await t.type('Thanks'); await t.press(); await t.type(' Tom'); }, ['Thanks', 'Thanks Tom']],
    LineBelow: ['<p class="own">Agenda</p>', `${add} ed.append(q);`, async (t) => { await t.type(' one', 0); await t.run(); await t.type(' two'); }, ['one two']],
    LineAbove: [line, `${add} ed.prepend(q);`, async (t) => { await t.type('one'); await t.run(); await t.type(' two'); }, ['one', 'one two']],
    LineBetween: [line, `${add} own.after(q);`, async (t) => { await t.type('one', 0); await t.key('Enter'); await t.type('two', 0); await t.run(); await t.type(' three'); }, ['one … two three']],
    Template: [line, `own.append(document.createTextNode(', zq81 template')); getSelection().selectAllChildren(own); getSelection().collapseToEnd();`, async (t) => { await t.type('Hi Tom'); await t.press(); await t.type(' ok'); }, ['Hi Tom', 'ok']],
    TemplateInstead: [line, `ed.textContent = 'Dear zq81,'; getSelection().selectAllChildren(ed); getSelection().collapseToEnd();`, async (t) => { await t.type('Hi Tom'); await t.press(); await t.type(' ok'); }, ['Hi Tom', 'ok']],
    TemplateCommand: [line, `document.execCommand('insertHTML', false, 'zq81 <b>template</b>');`, async (t) => { await t.type('Hi '); await t.press(); await t.type(' ok'); }, ['Hi', 'ok']],
    TextCommand: [line, `document.execCommand('insertText', false, ' zq81');`, async (t) => { await t.type('Hi'); await t.press(); await t.type(' ok'); }, ['Hi', 'ok']],
    WordReplaced: [line, `own.textContent = own.textContent.replace('two', 'zq81'); getSelection().selectAllChildren(own); getSelection().collapseToEnd();`, async (t) => { await t.type('one two'); await t.run(); await t.type(' three'); }, ['one two', 'three']],
    Capitals: ['<p class="own">zq81 numbers</p>', `document.execCommand('formatBlock', false, 'h1');`, async (t) => { await t.type(' ok'); await t.press(); await t.type(' now'); }, ['ok', 'OK NOW']],
    Rebuilt: ['<p class="own">zq81 numbers</p>', `ed.innerHTML = '<p>zq81 new</p>' + ed.innerHTML; getSelection().selectAllChildren(ed); getSelection().collapseToEnd();`, async (t) => { await t.type(' one'); await t.run(); await t.type(' two'); }, ['one', 'one two']],
    Name: [line, `own.textContent = own.textContent.replace('@Me', '@Meena Nair'); getSelection().selectAllChildren(own); getSelection().collapseToEnd();`, async (t) => { await t.type('Ask @Me', 100); await t.press(); await t.type(' today'); }, ['Ask @Me', 'Ask @Meena Nair', 'Ask @Meena Nair today']],
  };
  const body = `<style>h1 { text-transform: uppercase; font-size: 14px } [contenteditable] { border: 1px solid; min-height: 20px; margin: 2px } .own { margin: 0 }</style>${
    Object.entries(rows).map(([name, [html, act]]) => `<button type="button" id="b${name}">Act</button><div id="${name}" contenteditable="true" aria-label="${name}">${html}</div>
      <script>(() => { const ed = document.getElementById('${name}'); const b = document.getElementById('b${name}');
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.act = () => { const own = ed.querySelector('.own') || ed; ${act} };
        b.addEventListener('click', b.act); })();</script>`).join('')}`;
  const { review, sessionId } = await kit.record('/rich-others', body, async (page) => {
    for (const [name, [, , act]] of Object.entries(rows)) {
      const own = page.locator(`#${name} .own`);
      await own.click();
      await page.keyboard.press('End');
      await act({
        type: async (text, wait = 1_100) => { await page.keyboard.type(text, { delay: 12 }); await page.waitForTimeout(wait); },
        key: (key) => page.keyboard.press(key),
        press: async () => { await page.locator(`#b${name}`).click(); await page.waitForTimeout(1_100); },
        run: () => page.locator(`#b${name}`).evaluate((b) => b.act()),
      });
    }
  });
  const steps = (await expectNowhere(review, sessionId, ['zq81', 'Meera', 'ZQ81'])).filter((s) => s.action === 'type');
  const said = Object.fromEntries(Object.keys(rows).map((name) => [name, steps.filter((s) => s.fieldName === name).map((s) => s.value)]));
  expect(said).toEqual(Object.fromEntries(Object.entries(rows).map(([name, row]) => [name, row[3]])));
});

test('Not in the list: text composed, dropped, pasted as HTML or picked with a key is recorded as it reads', async () => {
  const { sessionId } = await kit.record('/rich-ways', `
    <div id="Composed" contenteditable="true" aria-label="Composed" ${BOX}>zq81&nbsp;</div>
    <p id="from">Dropped words</p><div id="Dropped" contenteditable="true" aria-label="Dropped" ${BOX}></div>
    <div id="Pasted" contenteditable="true" aria-label="Pasted" ${BOX}></div>
    <div id="Mixed" contenteditable="true" aria-label="Mixed" ${BOX}><b>Draft one</b> of <a href="#x">the plan</a> for us zq81</div>
    <div id="Picked" contenteditable="true" aria-label="Picked" ${BOX}></div>
    <div id="Late" contenteditable="true" aria-label="Late" ${BOX}></div>
    <div id="Corrected" contenteditable="true" aria-label="Corrected" ${BOX}></div><script>
    const end = (el) => { getSelection().selectAllChildren(el); getSelection().collapseToEnd(); };
    const pick = (el, wait) => el.addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; e.preventDefault();
      const now = () => { el.textContent = el.textContent.replace('@Me', '@Meena Nair'); end(el); }; if (wait) setTimeout(now, 40); else now(); });
    pick(Picked); pick(Late, true);
    Corrected.addEventListener('input', () => { if (/teh\\s$/.test(Corrected.textContent)) { Corrected.textContent = 'the\\u00a0'; end(Corrected); } });
    </script>`, async (page) => {
    await page.locator('#Composed').click();
    await page.keyboard.press('End');
    const devtools = await page.context().newCDPSession(page);
    for (const t of ['வ', 'வண', 'வணக்', 'வணக்கம்']) { await devtools.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await page.waitForTimeout(60); }
    await devtools.send('Input.insertText', { text: 'வணக்கம்' });
    await page.waitForTimeout(1_100);
    await page.evaluate(() => getSelection().selectAllChildren(document.getElementById('from')));
    const from = await page.locator('#from').boundingBox();
    const to = await page.locator('#Dropped').boundingBox();
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + from.height, { steps: 4 });
    await page.mouse.move(to.x + 60, to.y + 20, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(1_100);
    expect((await page.locator('#Dropped').innerText()).trim()).toBe('Dropped words');
    await page.evaluate(() => getSelection().setBaseAndExtent(document.querySelector('#Mixed b').firstChild, 0, document.querySelector('#Mixed').lastChild, 7));
    await page.keyboard.type('Draft two of the', { delay: 12 });
    await page.waitForTimeout(1_100);
    await page.evaluate(() => navigator.clipboard.write([new ClipboardItem({
      'text/plain': new Blob(['* one\n* two'], { type: 'text/plain' }), 'text/html': new Blob(['<ul><li>one</li><li>two</li></ul>'], { type: 'text/html' }),
    })]).then(() => null, (e) => String(e)));
    await page.locator('#Pasted').click();
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(1_100);
    for (const name of ['Picked', 'Late']) {
      await page.locator(`#${name}`).click();
      await page.keyboard.type('Ask @Me', { delay: 12 });
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);
      await page.keyboard.type(' today', { delay: 12 });
      await page.waitForTimeout(1_100);
    }
    await page.locator('#Corrected').click();
    await page.keyboard.type('teh cat', { delay: 30 });
    await page.waitForTimeout(1_100);
  });
  const steps = (await kit.steps(sessionId)).filter((s) => s.action === 'type');
  const said = Object.fromEntries(['Composed', 'Dropped', 'Mixed', 'Pasted', 'Picked', 'Late', 'Corrected'].map((name) => [name, steps.filter((s) => s.fieldName === name).map((s) => s.value.replace(/\s+/g, ' '))]));
  expect(said).toEqual({
    Composed: ['வணக்கம்'], Dropped: ['Dropped words'], Mixed: ['Draft two of the'], Pasted: ['one two'], Picked: ['Ask @Meena Nair today'], Late: ['Ask @Meena Nair today'], Corrected: ['the cat'],
  });
});

test('Not in the list: formatting text in an editor is not typing', async () => {
  const { review, sessionId } = await kit.record('/rich-format', `<div>${['bold', 'insertUnorderedList', 'justifyCenter'].map((c) => `<button type="button" class="cmd" data-c="${c}">${c}</button>`).join('')}<button type="button" id="smile">Smile</button></div>
    <div id="ed" contenteditable="true" aria-label="Reply" ${BOX}><p id="top">Hello</p><p id="p">zq81 private words of a colleague</p><p id="own">Bye</p></div><script>
    for (const b of document.querySelectorAll('button')) b.addEventListener('mousedown', (e) => e.preventDefault());
    for (const b of document.querySelectorAll('.cmd')) b.addEventListener('click', () => document.execCommand(b.dataset.c));
    smile.addEventListener('click', () => document.execCommand('insertText', false, ' :)'));</script>`, async (page) => {
    const all = async () => { await page.locator('#own').click(); await page.keyboard.press('Control+A'); };
    for (const keys of ['Control+B', 'Control+I', 'Control+U']) {
      await page.locator('#p').click({ clickCount: 3 });
      await page.keyboard.press(keys);
      await page.waitForTimeout(1_100);
      await all();
      await page.keyboard.press(keys);
      await page.waitForTimeout(1_100);
    }
    // Copied, and then a button adds something elsewhere.
    await page.getByText('zq81').first().click({ clickCount: 3 });
    await page.keyboard.press('Control+C');
    await page.getByText('Bye').click();
    await page.keyboard.press('Control+End');
    await page.locator('#smile').click();
    await page.waitForTimeout(1_100);
    // One's own words, then everything, with the keys and the toolbar.
    await page.keyboard.type(' Ok', { delay: 12 });
    await page.waitForTimeout(1_100);
    await page.keyboard.press('Control+Shift+ArrowLeft');
    await page.keyboard.press('Control+B');
    await page.waitForTimeout(1_100);
    for (const name of ['bold', 'insertUnorderedList', 'justifyCenter']) {
      await page.keyboard.press('Control+A');
      await page.locator(`[data-c=${name}]`).click();
      await page.waitForTimeout(1_100);
    }
  });
  expect(typed(await expectNowhere(review, sessionId, ['zq81', 'colleague']))).toEqual(['Ok']);
});

test('Not in the list: a secret under words that ask for it in any way is hidden in steps, screenshots and exports', async () => {
  await kit.settings({ captureLocators: true, askFieldNames: false });
  const WORDS = [
    'What is your PIN?', 'What is your password?', "What's your social security number?", 'What is your date of birth?',
    'Password. Forgot?', 'Lost card PIN', 'Mobile number / PIN', 'Check your phone, then enter the OTP',
    'Password (type it twice)', "To continue, confirm it's you with your password", 'Step 2 of 3: choose a password',
    'Password', 'Forgot your password?',
  ];
  const cell = (attrs, words, field) => `<section ${attrs} style="height:58px;overflow:hidden"><p style="margin:0;font:11px sans-serif">${words}</p>${field}</section>`;
  const look = 'display:block;box-sizing:border-box;width:200px;height:28px;background:#fff;border:0;margin:0';
  const body = `<div style="display:grid;grid-template-columns:repeat(5,230px)">${[
    ...WORDS.map((w) => cell('', w, `<input class="field" style="${look}">`)),
    ...WORDS.map((w) => cell('', w, `<div class="field" contenteditable="true" style="${look}"></div>`)),
    ...WORDS.map((w) => cell('class="card" tabindex="0"', w, `<div class="field" contenteditable="true" style="${look}">zq81</div>`)),
  ].join('')}</div>${button('Elsewhere')}`;
  let spots;
  const { review, sessionId } = await kit.record('/secret-words', body, async (page) => {
    for (let i = 0; i < WORDS.length * 2; i++) {
      await page.locator('.field').nth(i).click();
      await page.keyboard.type('zq81', { delay: 12 });
    }
    for (let i = 0; i < WORDS.length; i++) await page.locator('.card p').nth(i).click();
    await page.getByRole('button', { name: 'Elsewhere' }).click();
    spots = await page.locator('.field').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.right - 6, r.top + 4]; }));
    await page.locator(PANEL).locator('#btn-screenshot').click();
    await page.waitForTimeout(1_500);
  });
  const picture = await kit.picture(sessionId);
  const colours = [];
  for (const at of spots) colours.push((await kit.colourAt(review, picture, ...at)).join());
  expect(colours, 'covered').toEqual(Array(WORDS.length * 3).fill('31,41,55'));
  const steps = await expectNowhere(review, sessionId, ['zq81']);
  expect(typed(steps)).toEqual(Array(WORDS.length * 2).fill('••••••••'));
  expect(steps.filter((s) => s.action === 'click').map((s) => s.targetLabel)).toEqual(expect.arrayContaining(WORDS));
});

test('Not in the list: words typed before the same letters, and an emoji picked with Enter, are recorded as they read', async () => {
  const { sessionId } = await kit.record('/rich-edges', `<div id="ed" contenteditable="true" aria-label="Note" ${BOX}>hello</div><script>
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.textContent = ed.textContent.replace(':thumbsup', 'OK!'); getSelection().selectAllChildren(ed); getSelection().collapseToEnd(); } });</script>`, async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.press('Home');
    await page.keyboard.type('hey ', { delay: 12 });
    await page.waitForTimeout(1_100);
    await page.keyboard.press('End');
    await page.keyboard.type(' :thumbsup', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1_100);
  });
  expect(typed(await kit.steps(sessionId))).toEqual(['hey', 'OK!']);
});

test('Not in the list: an editor that handles every key itself is recorded', async () => {
  const { sessionId } = await kit.record('/rich-own-keys', `<div id="ed" contenteditable="true" aria-label="Message" ${BOX}></div><script>
    ed.addEventListener('beforeinput', (e) => { e.preventDefault(); if (e.data) ed.textContent += e.data; });
    ed.addEventListener('paste', (e) => { e.preventDefault(); ed.textContent += e.clipboardData.getData('text'); });
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.textContent = ''; } });</script>`, async (page) => {
    await page.locator('#ed').click();
    await page.keyboard.type('Hi there', { delay: 12 });
    await page.waitForTimeout(1_100);
    await page.keyboard.press('Enter');
    await page.keyboard.type('Bye', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1_100);
  });
  expect(typed(await kit.steps(sessionId))).toEqual(['Hi there', 'Bye']);
});

test('Not in the list: a text box under a Password label that is not linked to it is masked everywhere', async () => {
  const { review, sessionId } = await kit.record('/unlinked-password', `<div><div><label>Password</label></div><div><input type="text" id="pw"></div></div>${button('Next')}`, async (page) => {
    await kit.type(page, '#pw', 'hunter2-ee');
    await page.keyboard.type('-wxq', { delay: 12 });
    await page.getByRole('button', { name: 'Next' }).click();
    await page.waitForTimeout(400);
  });
  const steps = await expectNowhere(review, sessionId, ['hunter2', '-wxq']);
  expect(new Set(typed(steps))).toEqual(new Set(['••••••••']));
  expect((await kit.sentences(review))[1]).toBe('Type "••••••••" in Password');
});

test('AC15 Following a link adds a Navigate step', async () => {
  const next = kit.serve('/ac15-next', button('Continue'));
  const { review } = await kit.record('/ac15', `<a href="${next}">Open the next page</a>`, async (page) => {
    await page.getByRole('link', { name: 'Open the next page' }).click();
    await page.waitForURL(next);
    await page.waitForSelector(PANEL, { state: 'attached' });
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.waitForTimeout(400);
  });
  expect(await kit.sentences(review)).toEqual([kit.opens('/ac15'), 'Click "Open the next page"', `Navigate to ${next}`, 'Click "Continue"']);
});

test('AC16 Route changes in a single-page app, and Back, add Navigate steps', async () => {
  const { review } = await kit.record('/ac16', `${button('Orders')}<p id="view">Home</p><script>
    document.querySelector('button').addEventListener('click', () => { history.pushState({}, '', '/ac16/orders'); view.textContent = 'Orders'; });
    addEventListener('popstate', () => { view.textContent = 'Home'; });</script>`, async (page) => {
    await page.getByRole('button', { name: 'Orders' }).click();
    await page.waitForTimeout(1_500); // the address is checked once a second
    await page.goBack();
    await expect(page.locator('#view')).toHaveText('Home');
    await page.waitForTimeout(1_500);
  });
  expect(await kit.sentences(review)).toEqual([
    kit.opens('/ac16'), 'Click "Orders"', `Navigate to ${kit.base}/ac16/orders`, `Navigate to ${kit.base}/ac16`,
  ]);
});

// ── Frames without an address of their own ───────────────────────────────────

/** What each frame holds: a box and a button of its own. */
const inFrame = (n) => `<label>Note ${n} <input id="t"></label> <button type="button">Press ${n}</button>`;
/**
 * [what kind, when Chrome before 119 records it, how the page makes it]
 * 'open': only in a page already open at Start; 'always'; or 'never'.
 */
const FRAMES = [
  ['srcdoc', 'open', 'f.srcdoc = html;'],
  ['empty, filled at once', 'open', 'add(); f.contentDocument.body.innerHTML = html;'],
  ['empty, filled later', 'open', 'add(); later(() => { f.contentDocument.body.innerHTML = html; });'],
  ['written at once', 'open', 'add(); write();'],
  ['written later', 'open', 'add(); later(write);'],
  ['written twice', 'open', 'add(); write(); later(write);'],
  ['added later', 'open', 'f.srcdoc = html; later(add);'],
  ['sandboxed', 'open', 'f.sandbox = "allow-scripts"; f.srcdoc = html;'],
  ['blob', 'never', 'f.src = URL.createObjectURL(new Blob([html], { type: "text/html" }));'],
  ['data', 'never', 'f.src = "data:text/html," + encodeURIComponent(html);'],
  ['in another frame', 'open', 'f.srcdoc = `<iframe></iframe><scr${"ipt"}>document.querySelector("iframe").contentDocument.body.innerHTML = ${JSON.stringify(html)};</scr${"ipt"}>`;'],
  ['same site', 'always', 'f.src = `/in-frame-${n}`;'],
  ['empty, then the same site', 'always', 'add(); later(() => { f.src = `/in-frame-${n}`; });'],
];
const framesPage = () => `<div id="all"></div><script>const later = (what) => setTimeout(what, 700);
  ${FRAMES.map(([kind, , how], n) => `{ const n = ${n}; const html = ${JSON.stringify(inFrame(n))}; const f = document.createElement('iframe');
    f.id = 'f${n}'; f.title = ${JSON.stringify(kind)}; f.style = 'width:420px;height:60px';
    const add = () => all.append(f); const write = () => { const d = f.contentDocument; d.open(); d.write(html); d.close(); };
    ${how} ${how.includes('add') ? '' : 'add();'} }`).join('\n')}</script>`;
const chromeVersion = () => Number(kit.context.browser()?.version().split('.')[0] || 999);

async function useFrames(page) {
  await page.waitForTimeout(1_500);
  for (const [n, [kind]] of FRAMES.entries()) {
    let frame = page.frameLocator(`#f${n}`);
    if (kind === 'in another frame') frame = frame.frameLocator('iframe');
    await frame.locator('#t').click();
    await page.keyboard.type(`word${n}`, { delay: 12 });
    await frame.getByRole('button', { name: `Press ${n}` }).click();
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(1_000);
}
const inFrames = (steps) => Object.fromEntries(FRAMES.map(([kind], n) => [kind, steps
  .filter((s) => (s.action === 'type' && s.value === `word${n}`) || (s.action === 'click' && s.fieldName === `Press ${n}`)).map((s) => s.action)]));

for (const [when, opened] of [['opened while recording', true], ['already open at Start', false]]) {
  test(`Not in the list: actions in every kind of frame are recorded once, on a page ${when}`, async () => {
    for (const n of FRAMES.keys()) kit.serve(`/in-frame-${n}`, inFrame(n));
    let url = kit.serve('/frames', framesPage());
    const { sessionId } = opened
      ? await kit.record('/before-frames', `<a href="${url}">Go on</a>`, async (page) => {
        await page.getByRole('link').click();
        await page.waitForURL(url);
        await useFrames(page);
      })
      : await kit.record('/frames', framesPage(), useFrames, { ready: (page) => page.waitForTimeout(1_500) });
    const steps = await kit.steps(sessionId);
    const got = inFrames(steps);
    console.log(`FRAMES ${when}, Chrome ${chromeVersion()} ${JSON.stringify(got)}`);
    const recorded = (before) => chromeVersion() >= 119 || before === 'always' || (before === 'open' && !opened);
    expect(got).toEqual(Object.fromEntries(FRAMES.map(([kind, before]) => [kind, recorded(before) ? ['type', 'click'] : []])));
    // The frames' own loading is no step, and nothing is there twice.
    expect(steps.filter((s) => s.action === 'navigate')).toHaveLength(opened ? 2 : 1);
  });
}

/** End a recording and close its review page, but leave the recorded page open. */
async function endAndStay(rec) {
  const stopped = await kit.send(rec.ctl, { action: 'stopRecording' });
  expect(stopped?.success).toBe(true);
  await (await kit.reviewFor(rec.sessionId)).close();
  await rec.ctl.close();
  await expect(rec.target.locator(PANEL)).toHaveCount(0);
  await rec.target.bringToFront();
}

test('Not in the list: a second recording on the same page also records frames that loaded a new page in between', async () => {
  const city = (n) => `<label>City ${n} <input id="t"></label> <button type="button">Press ${n}</button>`;
  for (const n of [0, 1, 2]) kit.serve(`/gap-frame-${n}`, inFrame(n));
  kit.serve('/gap-frame-new', city(1));
  const rec = await kit.start('/gap-frames', `<div id="all">${[0, 1, 2].map((n) => `<iframe id="f${n}" src="/gap-frame-${n}" style="width:420px;height:60px"></iframe>`).join('')}</div>${button('On the page')}`);
  await rec.target.frameLocator('#f1').getByRole('button').click();
  await rec.target.waitForTimeout(300);
  await endAndStay(rec);

  // Frame 0 stays as it is, 1 goes to another page, 2 becomes a page without an address, 3 is new.
  await rec.target.evaluate((html) => {
    f1.src = '/gap-frame-new';
    f2.srcdoc = html[0];
    const f = document.createElement('iframe'); f.id = 'f3'; f.style = 'width:420px;height:60px'; f.srcdoc = html[1]; all.append(f);
  }, [city(2), city(3)]);
  await expect(rec.target.frameLocator('#f1').getByLabel('City 1')).toBeVisible();
  await rec.target.waitForTimeout(500);
  await kit.settings({ maskPersonalData: true, captureLocators: true });

  const again = await kit.startOn(rec.target);
  await expect(rec.target.locator(PANEL)).toHaveCount(1);
  for (const n of [0, 1, 2, 3]) {
    const frame = rec.target.frameLocator(`#f${n}`);
    await frame.locator('#t').click();
    await rec.target.keyboard.type(`zqv${n}town`, { delay: 12 });
    await frame.getByRole('button').click();
    await rec.target.waitForTimeout(150);
  }
  await rec.target.getByRole('button', { name: 'On the page' }).click();
  await rec.target.waitForTimeout(400);
  const review = await kit.stop(again);
  const steps = await kit.steps(again.sessionId);
  expect(steps.map((s) => [s.action, s.fieldName])).toEqual([['navigate', 'Page Navigation'],
    ['type', 'Note 0'], ['click', 'Press 0'], ['type', 'City 1'], ['click', 'Press 1'], ['type', 'City 2'], ['click', 'Press 2'],
    ['type', 'City 3'], ['click', 'Press 3'], ['click', 'On the page']]);
  // The settings of this recording hold in every frame.
  expect(steps.slice(1).every((s) => s.locators?.items.length > 0), 'locators').toBe(true);
  await expectNowhere(review, again.sessionId, ['zqv1', 'zqv2', 'zqv3']);
});

test('Not in the list: a frame that goes from empty to a page of the same site keeps names and addresses masked', async () => {
  await kit.settings({ maskPersonalData: true });
  kit.serve('/late-frame', '<label>City <input id="t"></label>');
  const page2 = kit.serve('/late', `<iframe id="f0" style="width:420px;height:60px"></iframe><script>setTimeout(() => { f0.src = '/late-frame'; }, 900);</script>`);
  const { review, sessionId } = await kit.record('/before-late', `<a href="${page2}">Go on</a>`, async (page) => {
    await page.getByRole('link').click();
    await page.waitForURL(page2);
    await page.frameLocator('#f0').locator('#t').click();
    await page.waitForTimeout(400);
    await page.keyboard.type('zqvtown', { delay: 12 });
    await page.waitForTimeout(1_100);
  });
  expect(actions(await kit.steps(sessionId))).toEqual(['navigate', 'click', 'navigate', 'type']);
  await expectNowhere(review, sessionId, ['zqvtown']);
});

// ── Pages that write themselves anew ─────────────────────────────────────────

const REWRITTEN = `<body style="padding-top:140px;background:#fff"><label>New note <input id="n"></label>${button('New button')}</body>`;
/** [how, the page's own code; `html` is what it writes] */
const REWRITES = [
  ['at once', 'document.open(); document.write(html); document.close();'],
  ['without open', 'document.write(html); document.close();'],
  ['opened now, written later', 'document.open(); setTimeout(() => { document.write(html); document.close(); }, 500);'],
  ['twice', 'document.open(); document.write("<p>Wait</p>"); document.close(); setTimeout(() => { document.open(); document.write(html); document.close(); }, 500);'],
  ['in pieces', 'document.open(); document.write("<!doctype html><html><head><title>New</title></head>"); setTimeout(() => { document.write(html); document.close(); }, 500);'],
  ['by a new root element', 'const root = document.createElement("html"); root.innerHTML = html; document.replaceChild(root, document.documentElement);'],
];
const rewriting = (how) => `<label>Old note <input id="o"></label>${button('Rewrite')}<script>
  const html = ${JSON.stringify(REWRITTEN).replace(/</g, '\\u003c')};
  document.querySelector('button').addEventListener('click', () => { ${how} });</script>`;

for (const [how, code] of REWRITES) {
  test(`Not in the list: a page that writes itself anew (${how}) goes on being recorded, with the panel`, async () => {
    const rec = await kit.start('/rewrite', rewriting(code));
    const page = rec.target;
    const panel = page.locator(PANEL);
    await page.locator('#o').click();
    await page.keyboard.type('first', { delay: 12 });
    await page.getByRole('button', { name: 'Rewrite' }).click();
    await expect(page.getByRole('button', { name: 'New button' })).toBeVisible();
    await expect(panel).toHaveCount(1);
    await page.getByRole('button', { name: 'New button' }).click();
    // Clicks on the panel are still its own, and its buttons still work.
    await panel.locator('#btn-pause').click();
    await expect(panel.locator('#btn-resume')).toBeVisible();
    await page.getByRole('button', { name: 'New button' }).click();
    await panel.locator('#btn-resume').click();
    await expect(panel.locator('#btn-pause')).toBeVisible();
    await kit.type(page, '#n', 'second');
    await panel.locator('#btn-stop').click();
    const review = await kit.reviewFor(rec.sessionId);
    expect(await kit.sentences(review)).toEqual([kit.opens('/rewrite'), 'Type "first" in Old note', 'Click "Rewrite"',
      'Click "New button"', 'Type "second" in New note']);
    await expect(panel).toHaveCount(0);
  });
}

test('Not in the list: a page that writes itself anew stays paused when paused, and left alone after Stop', async () => {
  const rec = await kit.start('/rewrite-paused', rewriting('document.open(); document.write(html); document.close();'));
  const page = rec.target;
  const panel = page.locator(PANEL);
  await page.waitForTimeout(3_200);
  await panel.locator('#btn-pause').click();
  await page.getByRole('button', { name: 'Rewrite' }).click();
  await expect(panel.locator('#btn-resume')).toBeVisible();
  await expect(panel.locator('#btn-pause')).toBeHidden();
  expect(await panel.locator('#time-display').innerText(), 'the clock goes on from where it was').toMatch(/^00:0[3-9]$/);
  await page.getByRole('button', { name: 'New button' }).click();
  await panel.locator('#btn-resume').click();
  await page.getByRole('button', { name: 'New button' }).click();
  await page.waitForTimeout(300);
  await endAndStay(rec);
  expect((await kit.steps(rec.sessionId)).map((s) => s.fieldName)).toEqual(['Page Navigation', 'New button']);
  await page.evaluate(() => { document.open(); document.write('<p>Third</p>'); document.close(); });
  await page.waitForTimeout(500);
  await expect(panel).toHaveCount(0);
});

test('Not in the list: a page that writes itself anew while a name is asked for keeps that step and the next ones', async () => {
  const rec = await kit.start('/rewrite-prompt', rewriting('document.open(); document.write(html); document.close();')
    .replace('>Rewrite<', ' style="width:80px;height:40px"><'));
  await rec.target.locator('button[style]').click();
  await rec.target.getByRole('button', { name: 'New button' }).click();
  await rec.target.waitForTimeout(400);
  const review = await kit.stop(rec);
  expect((await kit.steps(rec.sessionId)).map((s) => [s.action, s.fieldName])).toEqual([
    ['navigate', 'Page Navigation'], ['click', 'Unnamed field'], ['click', 'New button']]);
  await review.close();
});

test('Not in the list: a page opened while recording that writes itself anew after loading is recorded', async () => {
  const page2 = kit.serve('/rewrite-late', `<p>Loading</p><script>addEventListener('load', () => {
    for (const wait of [0, 300]) setTimeout(() => { document.open(); document.write(${JSON.stringify(REWRITTEN).replace(/</g, '\\u003c')}); document.close(); }, wait); });</script>`);
  const rec = await kit.start('/before-rewrite', `<a href="${page2}">Go on</a>`);
  await rec.target.getByRole('link').click();
  await rec.target.waitForURL(page2);
  await rec.target.waitForTimeout(800);
  await expect(rec.target.locator(PANEL)).toHaveCount(1);
  await rec.target.getByRole('button', { name: 'New button' }).click();
  await rec.target.waitForTimeout(400);
  const review = await kit.stop(rec);
  expect(await kit.sentences(review)).toEqual([kit.opens('/before-rewrite'), 'Click "Go on"', kit.opens('/rewrite-late'), 'Click "New button"']);
});

test('Not in the list: an ID with a random ending is never Verified, one made of words and a number is', async () => {
  await kit.settings({ captureLocators: true });
  const RANDOM = ['field-areda9tv', 'field-one1txed', 'btn-pobenb8hlo', 'menu-tr8aoneplt', 'x-maunabu8qo'];
  const READABLE = ['oauth2client', 'go-step2of3', 'pay-card1button', 'line-address2zip', 'schritt2von3'];
  const ids = [...RANDOM, ...READABLE];
  const { sessionId } = await kit.record('/random-ids', ids.map((id, n) => `<p><button type="button" id="${id}">Button ${'abcdefghij'[n]}</button></p>`).join(''), async (page) => {
    for (const id of ids) { await page.locator(`#${id}`).click(); await page.waitForTimeout(120); }
  });
  const steps = (await kit.steps(sessionId)).slice(1);
  expect(steps).toHaveLength(ids.length);
  const idOf = (step) => step.locators.items.find((i) => i.type === 'ID');
  expect(Object.fromEntries(ids.map((id, n) => [id, idOf(steps[n])?.status || 'none']))).toEqual(
    Object.fromEntries(ids.map((id) => [id, RANDOM.includes(id) ? expect.stringMatching(/^(?:weak|none)$/) : 'verified'])));
  for (const [n, id] of RANDOM.entries()) expect(steps[n].locators.items[0].value, id).not.toContain(id);
});

test('Not in the list: secrets in frames without an address are stored and exported nowhere, and covered in screenshots', async () => {
  test.skip(chromeVersion() < 119, 'nothing in these frames is recorded before Chrome 119');
  await kit.settings({ captureLocators: true });
  const page2 = kit.serve('/frame-secrets', `<iframe id="box" style="width:500px;height:90px"></iframe><iframe id="ed" style="width:500px;height:160px"></iframe>${button('Elsewhere')}<script>
    box.contentDocument.body.innerHTML = '<label>Password <input id="t" type="password" style="width:300px;height:40px"></label>';
    const d = ed.contentDocument; d.open(); d.write("<body aria-label='API key' style='margin:0;min-height:150px;background:#fff'></body>"); d.close(); d.designMode = 'on';</script>`);
  const spots = [];
  let refused;
  const { review, sessionId } = await kit.record('/before-secrets', `<a href="${page2}">Go on</a>`, async (page) => {
    await page.getByRole('link').click();
    await page.waitForURL(page2);
    await page.waitForTimeout(600);
    await page.frameLocator('#box').locator('#t').click();
    await page.keyboard.type('zq81-secret', { delay: 12 });
    await page.keyboard.press('Control+Shift+S');
    refused = await kit.context.serviceWorkers()[0].evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => (typeof testSnapperFocusState === 'function' ? testSnapperFocusState() : null) });
      return frames.some((f) => f.result && f.result.focused && f.result.sensitive);
    });
    await page.frameLocator('#ed').locator('body').click();
    await page.keyboard.type('wxq-77-key', { delay: 12 });
    await page.waitForTimeout(1_100);
    await page.getByRole('button', { name: 'Elsewhere' }).click();
    for (const inner of [page.frameLocator('#box').locator('#t'), page.locator('#ed')]) {
      const b = await inner.boundingBox();
      spots.push([b.x + b.width - 30, b.y + b.height / 2]);
    }
    await page.locator(PANEL).locator('#btn-screenshot').click();
    await page.waitForTimeout(1_500);
  });
  expect(refused, 'the background sees that the focused field is a secret').toBe(true);
  const picture = await kit.picture(sessionId);
  for (const at of spots) expect(await kit.colourAt(review, picture, ...at), 'covered').toEqual([31, 41, 55]);
  const steps = await expectNowhere(review, sessionId, ['zq81-', 'wxq-77']);
  expect(typed(steps)).toEqual(['••••••••', '••••••••']);
});

/** A page as a data: address: text, a filled password box, a box and a button. */
const DATA_PAGE = '<p>Your key: zq81-key</p><input type="password" value="zq81-pw"><input id="t" aria-label="Note"><button type="button">Ok</button>';
/** What must not be found, plain or in base64 at any of its three places in a group. */
const DATA_WORDS = ['zq81', 'Your key', 'Your%20key', ...['', ' ', '  '].map((pad) => Buffer.from(`${pad}Your key: zq81`).toString('base64').slice(4, 16))];

for (const opened of [true, false]) {
  test(`Not in the list: a data: frame ${opened ? 'on a page opened while recording' : 'already open at Start'} leaves none of its content behind`, async () => {
    test.skip(chromeVersion() < 119, 'nothing in these frames is recorded before Chrome 119');
    await kit.settings({ captureLocators: true });
    // Without a name or an id, so that the frame's own locator could only come from its address.
    const page2 = `<div id="all"></div>${button('Elsewhere')}<script>const html = ${JSON.stringify(DATA_PAGE)};
      for (const src of ['data:text/html,' + html, 'data:text/html;charset=utf-8;base64,' + btoa(html), 'DATA:TEXT/HTML,' + encodeURIComponent(html)]) {
        const f = document.createElement('iframe'); f.src = src; f.style = 'width:600px;height:110px'; all.append(f);
      }</script>`;
    const url = kit.serve('/data-frames', page2);
    const act = async (page) => {
      await page.waitForTimeout(700);
      for (let n = 0; n < 3; n++) {
        const frame = page.frameLocator('iframe').nth(n);
        await frame.locator('#t').click();
        await page.keyboard.type(`word${n}`, { delay: 12 });
        await frame.getByRole('button', { name: 'Ok' }).click();
        await page.waitForTimeout(300);
      }
      await page.getByRole('button', { name: 'Elsewhere' }).click();
      await page.locator(PANEL).locator('#btn-screenshot').click();
      await page.waitForTimeout(1_200);
    };
    const { review, sessionId } = opened
      ? await kit.record('/before-data', `<a href="${url}">Go on</a>`, async (page) => { await page.getByRole('link').click(); await page.waitForURL(url); await act(page); })
      : await kit.record('/data-frames', page2, act, { ready: (page) => page.waitForTimeout(700) });
    const steps = await expectNowhere(review, sessionId, DATA_WORDS);
    const inside = steps.filter((s) => s.url.startsWith('data:'));
    expect(typed(inside)).toEqual(['word0', 'word1', 'word2']);
    expect(inside.filter((s) => s.action === 'click' && s.fieldName === 'Ok')).toHaveLength(3);
    expect(new Set(inside.map((s) => s.url))).toEqual(new Set(['data:text/html']));
    expect(inside.every((s) => s.locators), 'they have locators').toBe(true);
    expect(await kit.exportAll(review).then((all) => all.docx)).toContain('Page: data:text/html');
  });
}

test('Not in the list: a recording can\'t start on a data: page, and leaves nothing of it behind', async () => {
  const url = `data:text/html,${encodeURIComponent(DATA_PAGE)}`;
  const target = await kit.context.newPage();
  await target.goto(url);
  const ctl = await kit.ext('src/ui/popup/popup.html');
  const tabId = await kit.tabIdOf(ctl, target.url());
  expect(tabId).not.toBeNull();
  const reply = await kit.send(ctl, { action: 'startRecording', tabId, tabInfo: { url: target.url(), title: target.url(), width: 1280, height: 800, tabId } });
  expect(reply.success).toBe(false);
  const all = await ctl.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null), (key, value) => (typeof value === 'string' && /^(data:image|COMPRESSED)/.test(value) ? '' : value)));
  for (const word of DATA_WORDS) expect(all).not.toContain(word);
  await ctl.close();
});
