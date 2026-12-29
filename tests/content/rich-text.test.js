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
const FILES = ['logger.js', 'selector.js', 'locator-checker.js', 'field-name-resolver.js', 'redactor.js', 'content.js'];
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
  document.body.innerHTML = '';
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

/** Add to the editor's text the way a key press does: the text first, then a trusted event. */
function type(el, text) {
  for (const key of text) {
    el.textContent += key;
    cs.handleInput(trusted(el, { inputType: 'insertText', data: key }));
  }
}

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
    document.body.innerHTML = '<h2>Notes</h2><div contenteditable="true"><p>zebra crossing</p></div>';
    const ed = $('[contenteditable]');
    cs.handleInput(trusted(ed, { inputType: 'insertText', data: 'g' }));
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
