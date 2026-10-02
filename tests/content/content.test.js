/**
 * The real content scripts, loaded into jsdom in manifest order (T-47).
 * They are classic scripts, so their top-level functions and `var` state
 * become globals the tests can call and set directly. jsdom events are never
 * trusted (isTrusted === false), so capture handlers are exercised through the
 * functions they call; the untrusted-event gate itself is tested as such.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createRequire } from 'module';
import { createChromeMock } from '../helpers/chrome-mock.js';

const require = createRequire(import.meta.url);
const FILES = ['logger.js', 'selector.js', 'field-name-resolver.js', 'redactor.js', 'content.js'];
let mock;
let cs; // content.js exports (functions + state accessors)

const sentSteps = () => mock.chrome.runtime.sendMessage.mock.calls
  .map(([m]) => m).filter((m) => m && m.action === 'addStep').map((m) => m.stepData);
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

// jsdom has no CSS.escape (Chrome does); the resolver's label lookup needs it.
// Serialisation per https://drafts.csswg.org/cssom/#serialize-an-identifier.
function cssEscape(value) {
  const s = String(value);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0) { out += '�'; continue; }
    if ((c >= 1 && c <= 31) || c === 127 || (i === 0 && c >= 48 && c <= 57) || (i === 1 && c >= 48 && c <= 57 && s.charCodeAt(0) === 45)) {
      out += '\\' + c.toString(16) + ' '; continue;
    }
    if (i === 0 && c === 45 && s.length === 1) { out += '\\' + s[i]; continue; }
    if (c >= 128 || c === 45 || c === 95 || (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) { out += s[i]; continue; }
    out += '\\' + s[i];
  }
  return out;
}

beforeAll(() => {
  if (!globalThis.CSS?.escape) globalThis.CSS = { ...(globalThis.CSS || {}), escape: cssEscape };
  mock = createChromeMock();
  globalThis.chrome = mock.chrome;
  window.chrome = mock.chrome;
  // require() (not eval) so coverage is attributed to the source files.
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
  cs.state.pendingInputs.clear();
});

function input(html) {
  document.body.innerHTML = html;
  return document.body.querySelector('input, select, button');
}

describe('content — typed input', () => {
  it('commitInput sends a type step with the field name and value', async () => {
    const el = input('<label for="n">Full name</label><input id="n" value="Jordan Avery">');
    await cs.commitInput(el);
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'type', fieldName: 'Full name', value: 'Jordan Avery' })]);
  });

  it('T-43: a sensitive field is masked with a fixed-length mask', async () => {
    const el = input('<label for="p">PIN</label><input id="p" name="pin" value="1234">');
    await cs.commitInput(el);
    const [step] = sentSteps();
    expect(step.value).toBe('••••••••');
    expect(step.isSensitive).toBe(true);
  });

  it('flushPendingInputs commits text still waiting on its debounce', async () => {
    const el = input('<label for="q">Search</label><input id="q" value="shoes">');
    cs.state.pendingInputs.set(el, setTimeout(() => {}, 10_000));
    await cs.flushPendingInputs();
    expect(sentSteps().map((s) => s.value)).toEqual(['shoes']);
    expect(cs.state.pendingInputs.size).toBe(0);
  });
});

describe('content — event gates', () => {
  it('T-25: ignores clicks a page script dispatched', async () => {
    input('<button id="b">Save</button>');
    await cs.handleClick({ isTrusted: false, target: document.getElementById('b') });
    await tick();
    expect(sentSteps()).toEqual([]);
  });

  it('records a trusted click, named by the button text (T-46)', async () => {
    input('<button id="done">Finish</button>');
    await cs.handleClick({ isTrusted: true, target: document.getElementById('done') });
    await tick();
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'click', fieldName: 'Finish' })]);
  });

  it('ignores everything while not recording', async () => {
    cs.state.isRecording = false;
    input('<button id="b">Save</button>');
    await cs.handleClick({ isTrusted: true, target: document.getElementById('b') });
    await tick();
    expect(sentSteps()).toEqual([]);
  });
});

describe('content — screenshot guard and messages', () => {
  it('T-03: testSnapperFocusState reports a focused password field as sensitive', () => {
    const el = input('<input type="password" id="pw">');
    el.focus();
    expect(cs.testSnapperFocusState()).toMatchObject({ sensitive: true });
    input('<input type="text" id="t">').focus();
    expect(cs.testSnapperFocusState()).toMatchObject({ sensitive: false });
  });

  it('flushPendingInputs: a frame with nothing pending stays silent', () => {
    const listener = mock.listeners.onMessage.at(-1);
    let replied = false;
    const keepOpen = listener({ action: 'flushPendingInputs' }, {}, () => { replied = true; });
    expect(keepOpen).toBe(false);
    expect(replied).toBe(false);
  });

  it('T-04: storageFull shows a toast in the page', async () => {
    const listener = mock.listeners.onMessage.at(-1);
    listener({ action: 'storageFull' }, {}, () => {});
    await tick();
    const hosts = [...document.documentElement.children].filter((el) => el.shadowRoot);
    const text = hosts.map((h) => h.shadowRoot.textContent).join(' ');
    expect(text).toMatch(/storage is full/i);
  });
});

describe('content — floating panel placement (T-23)', () => {
  it('placePanel keeps the panel inside the viewport', () => {
    const el = document.createElement('div');
    el.style.width = '200px';
    document.documentElement.appendChild(el);
    cs.placePanel(el, -500, 99_999);
    expect(el.style.left).toBe('0px');
    expect(parseInt(el.style.top, 10)).toBeGreaterThanOrEqual(0);
    expect(el.style.transform).toBe('none');
    el.remove();
  });
});

describe('content — change, Enter and submit', () => {
  const trusted = (target, extra = {}) => ({ isTrusted: true, target, preventDefault() {}, ...extra });

  it('records a dropdown choice by its visible text', async () => {
    document.body.innerHTML = '<label for="c">Country</label><select id="c"><option value="ca">Canada</option><option value="de" selected>Germany</option></select>';
    await cs.handleChange(trusted(document.getElementById('c')));
    await tick();
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'select', fieldName: 'Country', value: 'Germany' })]);
  });

  it('records a checkbox as check / uncheck', async () => {
    document.body.innerHTML = '<label><input type="checkbox" id="t" checked> Send me updates</label>';
    await cs.handleChange(trusted(document.getElementById('t')));
    await tick();
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'check', value: 'checked', fieldName: 'Send me updates' })]);
  });

  it('Q-1: Enter in a form-less search box records the text, then the key', async () => {
    document.body.innerHTML = '<label for="q">Search</label><input id="q" value="boots">';
    const el = document.getElementById('q');
    cs.state.pendingInputs.set(el, setTimeout(() => {}, 10_000));
    await cs.handleKeydown(trusted(el, { key: 'Enter' }));
    await tick(30);
    expect(sentSteps().map((s) => [s.action, s.value])).toEqual([['type', 'boots'], ['keypress', 'Enter']]);
  });

  it('records a form submit', async () => {
    document.body.innerHTML = '<form id="f" aria-label="Sign in"><button>Go</button></form>';
    cs.handleSubmit(trusted(document.getElementById('f')));
    await tick(30);
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'submit' })]);
  });
});
