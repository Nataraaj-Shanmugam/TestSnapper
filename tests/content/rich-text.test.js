/**
 * Typing in rich-text editors and choosing files (bugs 4 and 6 in
 * tests/e2e/JOURNEYS.md), through the real recorder in manifest order.
 * jsdom has no isContentEditable and no innerText, so the first is added here
 * and the recorder falls back to textContent for the second.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createRequire } from 'module';
import { createChromeMock } from '../helpers/chrome-mock.js';

const require = createRequire(import.meta.url);
const FILES = ['logger.js', 'selector.js', 'locator-checker.js', 'field-name-resolver.js', 'redactor.js', 'typed-text.js', 'content.js'];
let mock;
let cs;

const sentSteps = () => mock.chrome.runtime.sendMessage.mock.calls
  .map(([m]) => m).filter((m) => m && m.action === 'addStep').map((m) => m.stepData);
const said = () => sentSteps().map((s) => [s.action, s.fieldName, s.value]);
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const trusted = (target, extra = {}) => ({ isTrusted: true, target, button: 0, preventDefault() {}, ...extra });
const $ = (selector) => document.querySelector(selector);

beforeAll(() => {
  if (!globalThis.CSS?.escape) {
    globalThis.CSS = { ...(globalThis.CSS || {}), escape: (v) => String(v).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`) };
  }
  Object.defineProperty(window.HTMLElement.prototype, 'isContentEditable', {
    configurable: true,
    get() {
      if (document.designMode === 'on') return true;
      const near = this.closest('[contenteditable]');
      return !!near && near.getAttribute('contenteditable') !== 'false';
    },
  });
  mock = createChromeMock();
  globalThis.chrome = mock.chrome;
  window.chrome = mock.chrome;
  for (const f of FILES) {
    const exported = require(`../../src/content/${f}`);
    if (f === 'content.js') cs = exported;
  }
});

beforeEach(() => {
  document.body.replaceWith(document.createElement('body')); // the recorder remembers the editors it has seen
  document.designMode = 'off';
  document.getSelection().removeAllRanges();
  mock.chrome.runtime.sendMessage.mockClear();
  cs.state.isRecording = true;
  cs.state.isModalOpen = false;
  cs.state.currentSessionId = 'session-1';
  cs.state.lastInteraction = { element: null, action: null, timestamp: 0, value: null };
  cs.state.pendingInputs.forEach((t) => clearTimeout(t));
  cs.state.pendingInputs.clear();
  cs.state.isPaused = false;
  cs.state.recordedValues = new WeakMap();
  cs.state.enterSubmit = null;
  cs.state.submitTrigger = null;
  cs.state.sessionSettings = { askFieldNames: false };
});

const EDITOR = '<div id="ed" contenteditable="true" role="textbox" aria-label="Message"></div>';

/**
 * Add to the end of `el` the way key presses do: beforeinput, the text, then
 * input, both events trusted and sent to the editor itself.
 */
function type(el, text, editor = el) {
  for (const key of text) {
    cs.handleBeforeInput?.(trusted(editor, { type: 'beforeinput', inputType: 'insertText', data: key }));
    el.textContent += key;
    cs.handleInput(trusted(editor, { type: 'input', inputType: 'insertText', data: key }));
  }
}

/** Type at a place in the editor's only text, with the cursor behind each letter. */
function typeAt(el, at, text) {
  for (const key of text) {
    cs.handleBeforeInput?.(trusted(el, { type: 'beforeinput', inputType: 'insertText', data: key }));
    el.firstChild.data = el.firstChild.data.slice(0, at) + key + el.firstChild.data.slice(at);
    document.getSelection().collapse(el.firstChild, ++at);
    cs.handleInput(trusted(el, { type: 'input', inputType: 'insertText', data: key }));
  }
}

/**
 * Do something to a selected part of the editor's only text, the way Chrome
 * does it: one beforeinput and input for each letter typed, one for the rest.
 */
function edit(ed, [start, end], inputType, text, { ownKeys = false } = {}) {
  if (!ed.firstChild) ed.append('');
  const node = ed.firstChild;
  const select = (a, b) => { document.getSelection().setBaseAndExtent(node, a, node, b); };
  select(start, end);
  const pieces = inputType === 'insertText' ? Array.from(text) : [text];
  for (const piece of pieces) {
    cs.handleBeforeInput(trusted(ed, { type: 'beforeinput', inputType, data: piece }));
    node.data = node.data.slice(0, start) + piece + node.data.slice(end);
    start = end = start + piece.length;
    select(start, end);
    if (!ownKeys) cs.handleInput(trusted(ed, { type: 'input', inputType, data: piece }));
  }
}

const values = () => sentSteps().filter((s) => s.action === 'type').map((s) => s.value);
/** Everything the recorder keeps, to look for a secret in. */
const kept = () => JSON.stringify(mock.chrome.runtime.sendMessage.mock.calls);

describe('typing in a rich-text editor', () => {
  it('is one step with the whole text, once typing stops', async () => {
    document.body.innerHTML = EDITOR;
    type($('#ed'), 'Hello team');
    await tick();
    expect(said()).toEqual([]);
    await cs.flushPendingInputs(); // Stop
    expect(said()).toEqual([['type', 'Message', 'Hello team']]);
    await cs.commitInput($('#ed'));
    expect(sentSteps()).toHaveLength(1); // the same text again is not a new step
  });

  it('keeps the typed text out of every other part of the step', async () => {
    cs.state.sessionSettings = { askFieldNames: false, captureLocators: true };
    document.body.innerHTML = '<h2>Notes</h2><div contenteditable="true"><p></p></div>';
    type($('p'), 'zebra crossing', $('[contenteditable]'));
    await cs.flushPendingInputs();
    const [step] = sentSteps();
    expect(step.value).toBe('zebra crossing');
    expect(JSON.stringify({ ...step, value: '' })).not.toContain('zebra');
  });

  it('is masked when the editor is named as a secret, by its label, its placeholder or an attribute', async () => {
    for (const html of [
      '<label>API key</label><div contenteditable="true"></div>',
      '<div contenteditable="true" data-placeholder="Your password"></div>',
      '<div contenteditable="true" data-sensitive aria-label="Note"></div>',
      '<div contenteditable="true" aria-label="Recovery passphrase"></div>',
    ]) {
      mock.chrome.runtime.sendMessage.mockClear();
      cs.state.sessionSettings = { askFieldNames: false, captureLocators: true };
      document.body.innerHTML = html;
      const ed = $('[contenteditable]');
      type(ed, 'hunter2hunter2');
      await cs.handleClick(trusted(ed));
      await cs.flushPendingInputs();
      const steps = sentSteps();
      const typed = steps.find((s) => s.action === 'type');
      expect(typed.value, html).toBe('••••••••');
      expect(typed.isSensitive, html).toBe(true);
      expect(JSON.stringify(steps), html).not.toContain('hunter2');
    }
  });

  it('masks card numbers and email addresses inside ordinary text', async () => {
    document.body.innerHTML = EDITOR;
    type($('#ed'), 'Card 4242 4242 4242 4242 for jane@example.com');
    await cs.flushPendingInputs();
    const [step] = sentSteps();
    expect(step.value).toBe('Card **** **** **** **** for ja***@example.com');
    expect(step.isSensitive).toBe(true);
  });

  it('comes before the click on Send, even when Send empties the editor', async () => {
    document.body.innerHTML = `${EDITOR}<button id="send">Send</button>`;
    type($('#ed'), 'On my way');
    cs.handleFocusOut(trusted($('#ed'), { relatedTarget: $('#send') }));
    $('#ed').textContent = '';
    await cs.handleClick(trusted($('#send')));
    await tick();
    expect(said()).toEqual([['type', 'Message', 'On my way'], ['click', 'Send', null]]);
  });

  it('comes before a toolbar button that leaves the focus in the editor', async () => {
    document.body.innerHTML = `${EDITOR}<button id="bold">Bold</button>`;
    type($('#ed'), 'Hi');
    await cs.handleClick(trusted($('#bold')));
    await tick();
    expect(said()).toEqual([['type', 'Message', 'Hi'], ['click', 'Bold', null]]);
  });

  it('keeps each message of a chat box that sends on Enter and empties itself', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    const send = async () => { await cs.handleKeydown(trusted(ed, { key: 'Enter' })); ed.textContent = ''; };
    type(ed, 'First one');
    await send();
    type(ed, 'ok');
    await send();
    type(ed, 'no');
    await send();
    type(ed, 'ok');
    await send();
    await cs.flushPendingInputs();
    expect(said().map(([, , v]) => v)).toEqual(['First one', 'ok', 'no', 'ok']);
  });

  it('is one text when Enter adds a line', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    type(ed, 'One');
    await cs.handleKeydown(trusted(ed, { key: 'Enter' }));
    ed.textContent += '\n';
    cs.handleInput(trusted(ed, { inputType: 'insertParagraph', data: null }));
    type(ed, 'Two');
    await cs.flushPendingInputs();
    expect(said()).toEqual([['type', 'Message', 'One\nTwo']]);
  });

  it('while paused is not recorded, then or after Resume', async () => {
    document.body.innerHTML = EDITOR;
    cs.state.isRecording = false;
    cs.state.isPaused = true;
    type($('#ed'), 'private');
    cs.state.isRecording = true;
    cs.state.isPaused = false;
    cs.handleFocusOut(trusted($('#ed')));
    await cs.commitInput($('#ed'));
    expect(sentSteps()).toEqual([]);
  });

  it('a page script cannot type for the user', () => {
    document.body.innerHTML = EDITOR;
    cs.handleInput({ isTrusted: false, target: $('#ed') });
    expect(cs.state.pendingInputs.size).toBe(0);
  });

  it('a click in the text names the editor, not the text, and a link in it keeps its own name', async () => {
    document.body.innerHTML = '<div contenteditable="true" aria-label="Message"><p>Dear Ms Okafor</p><a href="#x">the invoice</a></div>';
    await cs.handleClick(trusted($('p')));
    await cs.handleClick(trusted($('a')));
    await tick();
    expect(said()).toEqual([['click', 'Message', null], ['click', 'the invoice', null]]);
    expect(JSON.stringify(sentSteps())).not.toContain('Okafor');
  });

  it('a real input inside an editor is still an input', async () => {
    document.body.innerHTML = '<div contenteditable="true" aria-label="Page"><p>Title</p><input aria-label="Due" value="Friday"></div>';
    cs.handleInput(trusted($('input'), { inputType: 'insertText', data: 'y' }));
    await cs.flushPendingInputs();
    expect(said()).toEqual([['type', 'Due', 'Friday']]);
  });

  it('screenshots cover an editor named as a secret, and skip when it has the focus', () => {
    const rect = { left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 };
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
    try {
      document.body.innerHTML = '<div contenteditable="true" aria-label="Password" tabindex="0">hunter2</div>' +
        '<div contenteditable="true" aria-label="Message">hello</div><div contenteditable="false">fixed</div>';
      const masks = cs.coverSensitiveFields();
      expect(masks).toHaveLength(1);
      masks.forEach((m) => m.remove());
      $('[aria-label="Password"]').focus();
      expect(cs.testSnapperFocusState().sensitive).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('a secret typed in an editor', () => {
  // The editor may be locked by the time its step is made, on Enter or when the focus leaves.
  const lock = (ed, attrs = []) => { ed.setAttribute('contenteditable', 'false'); attrs.forEach((a) => ed.removeAttribute(a)); };

  it('is kept nowhere when the page locks the editor, whatever happens to its name', async () => {
    for (const [html, removed] of [
      ['<div contenteditable="true" aria-label="Password"></div>', []],
      ['<div contenteditable="true" aria-label="Password"></div>', ['aria-label', 'contenteditable']],
      ['<div contenteditable="true" data-placeholder="Your password"></div>', ['data-placeholder']],
      ['<label>API key</label><div contenteditable="true"></div>', []],
    ]) {
      mock.chrome.runtime.sendMessage.mockClear();
      cs.state.sessionSettings = { askFieldNames: false, captureLocators: true };
      document.body.innerHTML = html;
      const ed = $('[contenteditable]');
      type(ed, 'zq81');
      await cs.commitInput(ed); // a pause in the typing
      type(ed, '-77');
      await cs.handleKeydown(trusted(ed, { key: 'Enter' }));
      lock(ed, removed);
      await cs.flushPendingInputs();
      await cs.handleClick(trusted(ed));
      await tick();
      expect(values().length, html).toBeGreaterThan(0);
      expect(new Set(values()), html).toEqual(new Set(['••••••••']));
      expect(kept(), html).not.toMatch(/zq81|-77/);
    }
  });

  it('is kept nowhere when the whole document is the editor (design mode)', async () => {
    cs.state.sessionSettings = { askFieldNames: false, captureLocators: true };
    document.body.setAttribute('aria-label', 'Password');
    document.designMode = 'on';
    type(document.body, 'zq81-secret', document.documentElement);
    await cs.flushPendingInputs();
    expect(values()).toEqual(['••••••••']);
    expect(kept()).not.toContain('zq81');
  });

  it('in a nameless document in design mode, the text does not become the name or a locator', async () => {
    cs.state.sessionSettings = { captureLocators: true };
    document.designMode = 'on';
    type(document.body, 'Card 4242 4242 4242 4242 jo@site.io');
    await cs.flushPendingInputs();
    const [step] = sentSteps();
    expect([step.fieldName, step.needsName, step.targetLabel, step.selector.text]).toEqual(['Unnamed field', true, '', '']);
    expect(step.value).toBe('Card **** **** **** **** jo***@site.io');
    expect(kept()).not.toMatch(/4242|jo@site/);
  });

  it('is covered in screenshots in design mode, and after the page has locked the editor', () => {
    const rect = { left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 };
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
    const covers = () => { const m = cs.coverSensitiveFields(); m.forEach((el) => el.remove()); return m.length; };
    try {
      document.body.innerHTML = '<div contenteditable="true" aria-label="Password"></div>';
      const ed = $('[contenteditable]');
      type(ed, 'hunter2');
      ed.removeAttribute('contenteditable');
      expect(covers()).toBe(1);
      document.designMode = 'on';
      for (const [name, covered] of [['Password', 1], ['Message', 0]]) {
        document.body.replaceWith(document.createElement('body'));
        document.body.textContent = 'hunter2';
        document.body.setAttribute('aria-label', name);
        expect(covers(), name).toBe(covered);
      }
    } finally {
      spy.mockRestore();
    }
  });

  it('is not the name of the card around it either, open or locked', async () => {
    cs.state.sessionSettings = { askFieldNames: false, captureLocators: true };
    document.body.innerHTML = '<div id="card" tabindex="0">Login <div contenteditable="true" aria-label="Password"></div></div>';
    const ed = $('[contenteditable]');
    type(ed, 'zq81');
    await cs.handleClick(trusted($('#card')));
    ed.removeAttribute('contenteditable');
    cs.state.lastInteraction = { element: null, action: null, timestamp: 0, value: null };
    await cs.handleContextMenu(trusted($('#card')));
    await tick();
    expect(sentSteps().map((s) => [s.action, s.fieldName, s.targetLabel])).toEqual(
      [['type', 'Password', 'Password'], ['click', 'Login', 'Login'], ['rightclick', 'Login', 'Login']]);
    expect(kept()).not.toContain('zq81');
  });

  it('is hidden whole when only its second half was typed', async () => {
    document.body.innerHTML = EDITOR;
    $('#ed').textContent = 'Card 4242 4242 4242 ';
    type($('#ed'), '4242');
    await cs.flushPendingInputs();
    expect(sentSteps().map((s) => [s.value, s.isSensitive])).toEqual([['••••••••', true]]);
  });
});

describe('an editor whose page changes it', () => {
  it('that has no name is never asked about: a prompt would take the cursor', async () => {
    document.body.innerHTML = '<div contenteditable="true"></div>';
    cs.state.sessionSettings = {};
    const ed = $('[contenteditable]');
    type(ed, 'One');
    cs.commitInput(ed); // the timer's call
    await tick();
    expect(cs.state.isModalOpen).toBe(false);
    expect($('[id^="testsnapper-modal-host-"]')).toBeNull();
    expect(sentSteps().map((s) => [s.fieldName, s.needsName, s.value])).toEqual([['Unnamed field', true, 'One']]);
  });

  it('a click-to-edit field that locks on Enter or when left keeps its text, and is ordinary text after', async () => {
    for (const leave of [
      async (ed) => { await cs.handleKeydown(trusted(ed, { key: 'Enter' })); ed.setAttribute('contenteditable', 'false'); await cs.flushPendingInputs(); },
      async (ed) => { ed.setAttribute('contenteditable', 'false'); cs.handleFocusOut(trusted(ed, { relatedTarget: null })); },
      async (ed) => { ed.removeAttribute('contenteditable'); ed.textContent += ' (saved)'; await cs.commitInput(ed); },
    ]) {
      mock.chrome.runtime.sendMessage.mockClear();
      cs.state.lastInteraction = { element: null, action: null, timestamp: 0, value: null };
      document.body.innerHTML = '<h1 contenteditable="true"></h1>';
      const ed = $('h1');
      type(ed, 'New title');
      await leave(ed);
      await tick();
      expect(values()).toEqual(['New title']);
      ed.textContent = 'New title';
      await cs.handleClick(trusted(ed));
      await tick();
      expect(said()[1]).toEqual(['click', 'New title', null]);
    }
  });

  it('text the page puts back as it was is still a step', async () => {
    document.body.innerHTML = '<div contenteditable="true" aria-label="Title">Old</div>';
    const ed = $('[contenteditable]');
    type(ed, ' and new');
    ed.textContent = 'Old';
    await cs.flushPendingInputs();
    expect(values()).toEqual(['and new']);
  });

  it('a pick from a list with Enter records what was picked', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    type(ed, 'Great :thumbsup');
    await cs.handleKeydown(trusted(ed, { key: 'Enter' }));
    ed.textContent = 'Great OK!';
    await cs.flushPendingInputs();
    expect(values()).toEqual(['Great OK!']);
  });

  it('that makes each change itself, with no input event, is recorded; so is a paste, and emptying it is not', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    const press = (event, next) => {
      cs.handleBeforeInput(trusted(ed, { type: 'beforeinput', ...event }));
      ed.textContent = next;
    };
    press({ inputType: 'insertText', data: 'H' }, 'H');
    press({ inputType: 'insertText', data: 'i' }, 'Hi');
    const clipboardData = { getData: (kind) => (kind === 'text/plain' ? ', see order 7' : '') };
    press({ type: 'paste', clipboardData }, 'Hi, see order 7');
    await cs.flushPendingInputs();
    expect(values()).toEqual(['Hi, see order 7']);
    press({ inputType: 'deleteContentBackward' }, '');
    await cs.flushPendingInputs();
    expect(values()).toHaveLength(1);
  });
});

describe('an editor that already holds text', () => {
  const MAIL = "From: Ravi. Meera's salary goes to 42 lakh.";

  it('gives a step with what was typed, not with what was there', async () => {
    document.body.innerHTML = `<div id="ed" contenteditable="true" aria-label="Reply"><p></p>\n<blockquote>${MAIL}</blockquote></div>`;
    type($('p'), 'Ok', $('#ed'));
    await cs.commitInput($('#ed'));
    type($('p'), ' then', $('#ed'));
    await cs.flushPendingInputs();
    expect(values()).toEqual(['Ok', 'Ok then']);
    expect(kept()).not.toContain('Meera');
  });

  it('is named by the label around it, without the text that was there', async () => {
    document.body.innerHTML = `<label>Comment <div contenteditable="true">${MAIL}</div></label>`;
    type($('[contenteditable]'), ' Ok');
    await cs.flushPendingInputs();
    expect(said()).toEqual([['type', 'Comment', 'Ok']]);
  });

  it('gives edits near the end of a long document their own text', async () => {
    document.body.innerHTML = EDITOR;
    $('#ed').textContent = 'word '.repeat(1200) + 'end';
    for (const text of [' one', ' two']) { type($('#ed'), text); await cs.commitInput($('#ed')); }
    expect(values()).toEqual(['one', 'one two']);
  });

  it('is not read at every key when reading it is slow, and still gives the whole of what was typed', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    ed.textContent = MAIL;
    let reads = 0;
    Object.defineProperty(ed, 'innerText', { configurable: true, get: () => { reads++; return ed.textContent; } });
    let clock = 0;
    const slow = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 20));
    try {
      type(ed, ' Received, thanks');
    } finally {
      slow.mockRestore();
    }
    expect(reads).toBeLessThan(10); // two for each of the 17 keys otherwise
    await cs.flushPendingInputs();
    expect(values()).toEqual(['Received, thanks']);
  });

  it('finds the typed letters when the text around them starts or ends the same', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    ed.textContent = 'hello hello';
    typeAt(ed, 0, 'hey ');
    await cs.commitInput(ed);
    typeAt(ed, 10, 'lo lo');
    await cs.commitInput(ed);
    expect(ed.textContent).toBe('hey hello lo lohello');
    expect(values()).toEqual(['hey', 'lo lohello'] /* whole words */);
  });

  it('gives typing in two places within one pause two steps, and nothing in between', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    ed.textContent = `[] ${MAIL} []`;
    typeAt(ed, 1, 'x');
    typeAt(ed, ed.textContent.length - 1, 'yes');
    await cs.flushPendingInputs();
    expect(values()).toEqual(['[x]', '[yes]']);
  });

  it('gives no step for deleting what was there, or for bringing it back with Undo', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    ed.textContent = MAIL;
    for (const [inputType, next] of [['deleteContentBackward', 'From: Ravi.'], ['historyUndo', MAIL]]) {
      cs.handleBeforeInput(trusted(ed, { type: 'beforeinput', inputType }));
      ed.textContent = next;
      cs.handleInput(trusted(ed, { type: 'input', inputType }));
      await cs.flushPendingInputs();
    }
    expect(sentSteps()).toEqual([]);
  });

  it('gives no step for what a page button puts in by command, before or after typing', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    const command = (text) => { // execCommand sends input, but no beforeinput
      ed.textContent += text;
      cs.handleInput(trusted(ed, { type: 'input', inputType: 'insertText', data: text }));
    };
    ed.textContent = MAIL;
    command(' :)');
    await cs.commitInput(ed);
    expect(sentSteps()).toEqual([]);
    type(ed, ' Ok');
    command(' zq81 a template');
    await cs.flushPendingInputs();
    expect(values()).toEqual(['Ok']);
  });
});

describe('replacing selected text in an editor', () => {
  // before, the part selected, what the user does, what the page shows, the steps
  const ROWS = [
    ['a whole text', 'Draft 1', 'Draft 1', 'insertText', 'Draft 2', 'Draft 2', ['Draft 2']],
    ['a word', 'Meet on Tuesday at noon', 'Tuesday', 'insertText', 'Thursday', 'Meet on Thursday at noon', ['Thursday']],
    ['a cell that selects itself', '150', '150', 'insertText', '175', '175', ['175']],
    ['a number in a number', '1500', '5', 'insertText', '7', '1700', ['1700']],
    ['a title', 'Sprint 14 plan', 'Sprint 14 plan', 'insertText', 'Sprint 15 plan', 'Sprint 15 plan', ['Sprint 15 plan']],
    ['by pasting', 'Order 1001 is late', 'Order 1001 is late', 'insertFromPaste', 'Order 1002 is late', 'Order 1002 is late', ['Order 1002 is late']],
    ['words by pasting', 'See Order 1001 is late, ok', 'Order 1001 is late', 'insertFromPaste', 'Order 1002 is late', 'See Order 1002 is late, ok', ['Order 1002 is late,']],
    ['part of a word', 'I recieve mail', 'ie', 'insertText', 'ei', 'I receive mail', ['receive']],
    ['a word through autocorrect', 'I recieve mail', 'recieve', 'insertReplacementText', 'receive', 'I receive mail', ['receive']],
    ['an emoji', 'Mood 😀 today', '😀', 'insertText', '😃', 'Mood 😃 today', ['😃']],
    ['by one letter it began with', 'hello world', 'hello world', 'insertText', 'h', 'h', ['h']],
    ['repeated letters', 'aaaa', 'aaaa', 'insertText', 'aa', 'aa', ['aa']],
    ['the end of a repeating word', 'banana', 'ana', 'insertText', 'ana na', 'bana nana', ['bana nana']],
    ['words in a text without spaces', '明日の会議は中止です', '中止', 'insertFromPaste', '中国', '明日の会議は中国です', ['中国']],
    ['nothing: a word in the middle', 'one three', '', 'insertText', 'two ', 'one two three', ['two'], 4],
    ['with nothing: deleting', 'Meet on Tuesday at noon', 'Tuesday ', 'deleteContentBackward', '', 'Meet on at noon', []],
  ];
  it.each(ROWS)('%s', async (_, before, part, inputType, text, after, steps, at) => {
    for (const ownKeys of [false, true]) {
      mock.chrome.runtime.sendMessage.mockClear();
      cs.state.lastInteraction = { element: null, action: null, timestamp: 0, value: null };
      document.body.innerHTML = EDITOR;
      const ed = $('#ed');
      ed.textContent = before;
      const from = at ?? before.indexOf(part);
      edit(ed, [from, from + part.length], inputType, text, { ownKeys });
      expect(ed.textContent).toBe(after);
      await cs.flushPendingInputs();
      expect(values(), ownKeys ? 'an editor that handles its own keys' : 'an ordinary editor').toEqual(steps);
    }
  });

  it('with the same text is no step when the page did it, and is one when typed letter by letter', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    ed.textContent = 'on';
    edit(ed, [0, 2], 'insertText', 'on', { ownKeys: true });
    await cs.flushPendingInputs();
    expect(values()).toEqual(['on']);
    edit(ed, [2, 2], 'insertText', ' and off');
    ed.textContent = 'on'; // put back by the page
    await cs.flushPendingInputs();
    expect(values()).toEqual(['on', 'on and off']);
  });

  it('leaves out the rest of the text, also when the page hides some of it', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    ed.textContent = "Tuesday. Meera's salary goes to 42 lakh. Tuesday.";
    // Hidden words make the page's own text shorter than what a selection counts.
    Object.defineProperty(ed, 'innerText', { configurable: true, get: () => ed.textContent.replace('salary ', '') });
    edit(ed, [0, 7], 'insertText', 'Thursday');
    await cs.flushPendingInputs();
    expect(values()).toEqual(['Thursday.']);
  });

  it('and then undoing part of it shows what is left; undoing all of it adds nothing', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    ed.textContent = 'Base';
    edit(ed, [4, 4], 'insertText', ' one two');
    await cs.commitInput(ed);
    edit(ed, [8, 12], 'historyUndo', '');
    await cs.commitInput(ed);
    edit(ed, [4, 8], 'historyUndo', '');
    await cs.commitInput(ed);
    expect(ed.textContent).toBe('Base');
    expect(values()).toEqual(['one two', 'one']);
    edit(ed, [0, 4], 'insertText', 'Bold');
    await cs.commitInput(ed);
    edit(ed, [0, 4], 'historyUndo', 'Base');
    await cs.commitInput(ed);
    expect(values()).toEqual(['one two', 'one', 'Bold']); // "Base" is not the user's
  });

  it('a sign that the page turns into a list is not a step, and one that is sent is', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    type(ed, '- ');
    ed.textContent = '';
    type(ed, 'milk');
    await cs.commitInput(ed);
    expect(values()).toEqual(['milk']);
    ed.textContent = '';
    type(ed, '-');
    await cs.handleKeydown(trusted(ed, { key: 'Enter' }));
    ed.textContent = '';
    await cs.commitInput(ed);
    expect(values()).toEqual(['milk', '-']);
  });

  it('typing in two places of a document that is slow to read takes in nothing in between', async () => {
    let clock = 0;
    for (const go of [
      (ed) => cs.handleKeydown(trusted(ed, { key: 'End', ctrlKey: true })),
      (ed) => cs.handleClick(trusted(ed)),
    ]) {
      mock.chrome.runtime.sendMessage.mockClear();
      document.body.innerHTML = EDITOR;
      const ed = $('#ed');
      ed.textContent = "Top. Meera's salary goes to 42 lakh. End.";
      const slow = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 20));
      try {
        edit(ed, [4, 4], 'insertText', ' one');
        await go(ed);
        edit(ed, [ed.textContent.length, ed.textContent.length], 'insertText', ' two');
      } finally {
        slow.mockRestore();
      }
      await cs.flushPendingInputs();
      expect(values()).toEqual(['one', 'two']);
    }
  });
});

describe('formatting an editor\'s text', () => {
  const OTHERS = "Hi. Meera's salary goes to 42 lakh. Bye.";
  it.each([
    ['formatBold'], ['formatItalic'], ['formatUnderline'], ['formatFontColor'], ['formatJustifyCenter'], ['formatBlock'],
    ['insertUnorderedList'], ['insertOrderedList'], ['insertLink'],
  ])('%s is not typing, on part of it, all of it or the user\'s own words', async (inputType) => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    ed.textContent = OTHERS;
    for (const [from, to] of [[4, 35], [0, OTHERS.length]]) {
      edit(ed, [from, to], inputType, OTHERS.slice(from, to));
      await cs.commitInput(ed);
    }
    expect(sentSteps()).toEqual([]);
    edit(ed, [OTHERS.length, OTHERS.length], 'insertText', ' Ok');
    await cs.commitInput(ed);
    edit(ed, [OTHERS.length + 1, OTHERS.length + 3], inputType, 'Ok');
    edit(ed, [0, OTHERS.length + 3], inputType, `${OTHERS} Ok`);
    await cs.commitInput(ed);
    expect(values()).toEqual(['Ok']);
  });

  it('is not typing when it changes the line breaks', async () => {
    document.body.innerHTML = EDITOR;
    $('#ed').textContent = 'Private words here';
    edit($('#ed'), [0, 13], 'insertUnorderedList', 'Private\nwords');
    await cs.flushPendingInputs();
    expect(sentSteps()).toEqual([]);
  });

  it('takes nothing from typing that was not read yet, in a document that is slow to read', async () => {
    for (const byButton of [false, true]) {
      mock.chrome.runtime.sendMessage.mockClear();
      cs.state.lastInteraction = { element: null, action: null, timestamp: 0, value: null };
      document.body.innerHTML = EDITOR;
      const ed = $('#ed');
      ed.textContent = OTHERS;
      let clock = 0;
      const slow = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 20));
      try {
        edit(ed, [OTHERS.length, OTHERS.length], 'insertText', ' Ok');
        if (byButton) cs.handleInput(trusted(ed, { type: 'input', inputType: 'formatBold' }));
        else edit(ed, [0, OTHERS.length], 'formatBold', OTHERS);
      } finally {
        slow.mockRestore();
      }
      await cs.flushPendingInputs();
      expect(values(), byButton ? 'button' : 'keys').toEqual(['Ok']);
    }
  });

  it('or copying leaves no selection behind for what a toolbar button adds elsewhere', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    ed.textContent = OTHERS;
    const text = ed.firstChild;
    document.getSelection().setBaseAndExtent(text, 0, text, 35);
    await cs.handleKeydown(trusted(ed, { key: 'c', ctrlKey: true }));
    text.data += ' :)';
    document.getSelection().collapse(text, text.data.length);
    cs.handleInput(trusted(ed, { type: 'input', inputType: 'insertText', data: ':)' })); // no beforeinput
    await cs.flushPendingInputs();
    expect(values()).toEqual([]);
  });
});

describe('a secret that was in an editor before anyone typed', () => {
  it('is not the name of a card, button, link or label around it', async () => {
    cs.state.sessionSettings = { askFieldNames: false, captureLocators: true };
    document.body.innerHTML = '<div id="card" tabindex="0">Login <div contenteditable="true" aria-label="Password">zq81</div></div>' +
      '<button id="b">Copy <span contenteditable="true" data-placeholder="API key">zq82</span></button>' +
      '<div id="open" tabindex="0">Board <div contenteditable="true" aria-label="Heading">Plans</div></div>';
    await cs.handleClick(trusted($('#card')));
    await cs.handleContextMenu(trusted($('#card')));
    await cs.handleClick(trusted($('#b')));
    await cs.handleClick(trusted($('#open')));
    await tick();
    expect(sentSteps().map((s) => [s.action, s.fieldName, s.targetLabel])).toEqual([
      ['click', 'Login', 'Login'], ['rightclick', 'Login', 'Login'], ['click', 'Copy', 'Copy'], ['click', 'Board Plans', 'Board Plans']]);
    expect(kept()).not.toMatch(/zq8/);
  });
});

describe('words near a nameless field that have a secret in them', () => {
  // Hiding an ordinary value by mistake costs little; a secret that is shown can't be taken back.
  it.each([
    'What is your PIN?', 'What is your password?', "What's your social security number?", 'What is your date of birth?',
    'Password. Forgot?', 'Lost card PIN', 'Mobile number / PIN', 'Check your phone, then enter the OTP',
    'Password (type it twice)', "To continue, confirm it's you with your password", 'Step 2 of 3: choose a password',
    'Password', 'Enter your API key', 'PIN code', 'Forgot your password?', 'Sign in with your email and password',
  ])('%s: the value is hidden everywhere', async (words) => {
    const rect = { left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 };
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
    try {
      cs.state.sessionSettings = { askFieldNames: false, captureLocators: true };
      document.body.innerHTML = `<section><p>${words}</p><input></section>` +
        `<section><p>${words}</p><div contenteditable="true"></div></section>` +
        `<section id="card" tabindex="0"><p>${words}</p><div contenteditable="true">zq81</div></section>`;
      $('input').value = 'zq81';
      cs.handleInput(trusted($('input')));
      type($('[contenteditable]'), 'zq81');
      await cs.flushPendingInputs();
      await cs.handleClick(trusted($('#card p')));
      await tick();
      expect(sentSteps().map((s) => [s.action, s.value])).toEqual([['type', '••••••••'], ['type', '••••••••'], ['click', null]]);
      expect(kept()).not.toContain('zq81');
      const masks = cs.coverSensitiveFields();
      masks.forEach((m) => m.remove());
      expect(masks).toHaveLength(3);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('a text box under a label the page did not link to it', () => {
  it('named Password is masked, when typing stops and on change', async () => {
    document.body.innerHTML = '<div><label>Password</label></div><div><input type="text"></div>' +
      '<div><label>City</label></div><div><input type="text" id="c"></div>';
    const [pw, city] = document.querySelectorAll('input');
    pw.value = 'hunter2-ee';
    cs.handleInput(trusted(pw));
    await cs.flushPendingInputs();
    pw.value = 'hunter2-ff';
    await cs.handleChange(trusted(pw));
    city.value = 'Pune';
    await cs.handleChange(trusted(city));
    await tick();
    expect(values()).toContain('••••••••');
    expect(kept()).not.toContain('hunter2');
    expect(sentSteps().at(-1)).toMatchObject({ value: 'Pune', isSensitive: false });
    pw.focus();
    expect(cs.testSnapperFocusState().sensitive).toBe(true);
  });
});

describe('two events about the same words', () => {
  const event = (inputType, data, clip) => ({
    type: inputType === 'paste' ? 'paste' : 'beforeinput', ...(inputType === 'paste' ? {} : { inputType }), data,
    ...(clip ? { clipboardData: { getData: (t) => (t === 'text/plain' ? clip : '') } } : {}),
  });
  const typed = () => sentSteps().filter((s) => s.action === 'type').map((s) => s.value);

  it('a paste that the editor takes through a box of its own is recorded once', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    type(ed, 'see ');
    cs.handleBeforeInput(trusted(ed, event('paste', undefined, 'Order 7')));
    ed.textContent = 'see %zq81BIN%';
    cs.handleBeforeInput(trusted(ed, event('insertFromPaste', null, 'Order 7')));
    ed.textContent = 'see Order 7';
    cs.handleInput(trusted(ed, { type: 'input', inputType: 'insertFromPaste', data: null }));
    await tick(1200);
    expect(typed()).toEqual(['see Order 7']);
  });

  it('a word that a button of the page puts in place of one\'s own is not recorded', async () => {
    document.body.innerHTML = `${EDITOR}<button id="b">Reset</button>`;
    const ed = $('#ed');
    type(ed, 'right');
    await tick(1200);
    cs.handleClick(trusted($('#b')));
    ed.textContent = 'Agenda'; // in the click, before anything is read again
    await tick(1200);
    expect(typed()).toEqual(['right']);
  });

  it('a composition that is given up leaves nothing, and the sentence whole', async () => {
    document.body.innerHTML = EDITOR;
    const ed = $('#ed');
    type(ed, 'ok ');
    for (const data of ['か', '']) {
      cs.handleBeforeInput(trusted(ed, event('insertCompositionText', data)));
      ed.textContent = `ok ${data}`;
      cs.handleInput(trusted(ed, { type: 'input', inputType: 'insertCompositionText', data }));
    }
    type(ed, 'then');
    await tick(1200);
    expect(typed()).toEqual(['ok then']);
  });
});

describe('choosing files', () => {
  const choose = async (files, attrs = '') => {
    document.body.innerHTML = `<label for="f">Photo</label><input type="file" id="f" ${attrs}>`;
    Object.defineProperty($('#f'), 'files', { value: files });
    Object.defineProperty($('#f'), 'value', { value: files.length ? `C:\\fakepath\\${files[0].name}` : '' });
    cs.handleInput(trusted($('#f')));
    await cs.handleChange(trusted($('#f')));
    await tick();
    return sentSteps().map((s) => s.value);
  };

  it('is a step with the file\'s name, not Chrome\'s made-up path', async () => {
    expect(await choose([{ name: 'photo.png' }])).toEqual(['photo.png']);
    expect(said()).toEqual([['type', 'Photo', 'photo.png']]);
  });

  it('names several files, and counts the rest', async () => {
    expect(await choose([{ name: 'a.png' }, { name: 'b.png' }], 'multiple')).toEqual(['a.png, b.png']);
    mock.chrome.runtime.sendMessage.mockClear();
    const many = Array.from({ length: 8 }, (_, i) => ({ name: `${i + 1}.png` }));
    expect(await choose(many, 'multiple')).toEqual(['1.png, 2.png, 3.png, 4.png, 5.png and 3 more']);
  });

  it('names the folder when a folder was chosen', async () => {
    expect(await choose([{ name: 'x.png', webkitRelativePath: 'Holiday/day 1/x.png' }], 'webkitdirectory')).toEqual(['Holiday']);
  });
});
