/**
 * The real content scripts, loaded into jsdom in manifest order (T-47).
 * They are classic scripts, so their top-level functions and `var` state
 * become globals the tests can call and set directly. jsdom events are never
 * trusted (isTrusted === false), so capture handlers are exercised through the
 * functions they call; the untrusted-event gate itself is tested as such.
 */
import { describe, it, expect, beforeAll, beforeEach, onTestFinished, vi } from 'vitest';
import { createRequire } from 'module';
import { createChromeMock } from '../helpers/chrome-mock.js';

const require = createRequire(import.meta.url);
const FILES = ['logger.js', 'selector.js', 'field-name-resolver.js', 'redactor.js', 'typed-text.js', 'content.js'];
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
  cs.state.isPaused = false;
  cs.state.recordedValues = new WeakMap();
  cs.state.enterSubmit = null;
  cs.state.submitTrigger = null;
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

  it('Stop keeps a step waiting on the name prompt and the one queued behind it', async () => {
    document.body.innerHTML = '<input value="first"><br><input value="second">';
    const [a, b] = document.querySelectorAll('input');
    // The background flushes before it ends the session, so it is still live.
    const reply = mock.state.runtimeReply;
    mock.state.runtimeReply = (msg) =>
      msg.action === 'getState' ? { session: { sessionId: 'session-1' } } : { success: true };
    onTestFinished(() => { mock.state.runtimeReply = reply; });
    // Both debounce timers fire together: the first step opens the prompt,
    // the second queues behind it. Stop used to empty the queue unresolved.
    const commits = [cs.commitInput(a), cs.commitInput(b)];
    const promptHosts = () => document.querySelectorAll('[id^="testsnapper-modal-host-"]');
    await tick(50);
    expect(promptHosts()).toHaveLength(1); // the second prompt is queued, not shown
    await cs.flushPendingInputs();
    await Promise.all(commits);
    const steps = sentSteps();
    expect(steps.map((s) => s.value)).toEqual(expect.arrayContaining(['first', 'second']));
    expect(steps.every((s) => s.fieldName === 'Unnamed field' && s.needsName)).toBe(true);
    await tick(250); // the prompt fades out for 200ms
    expect(promptHosts()).toHaveLength(0); // no prompt left open, none opened from the queue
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

  it('T-74: a <textarea> search box (Google, Bing) records the text, then Enter, before the debounce', async () => {
    document.body.innerHTML = '<form action="/search"><textarea id="q" name="q" rows="1" role="combobox" aria-label="Search">testsnapper</textarea></form>';
    const el = document.getElementById('q');
    cs.state.pendingInputs.set(el, setTimeout(() => {}, 10_000));   // Enter comes before the 800 ms commit
    await cs.handleKeydown(trusted(el, { key: 'Enter' }));
    await tick(30);
    expect(sentSteps().map((s) => [s.action, s.fieldName, s.value])).toEqual([['type', 'Search', 'testsnapper'], ['keypress', 'Search', 'Enter']]);
  });

  it('T-74: Enter in an ordinary multi-line textarea is a new line, not a step', async () => {
    document.body.innerHTML = '<label for="a">Address</label><textarea id="a">1 High Street</textarea>';
    const el = document.getElementById('a');
    const timer = setTimeout(() => {}, 10_000);
    cs.state.pendingInputs.set(el, timer);
    await cs.handleKeydown(trusted(el, { key: 'Enter' }));
    await tick(30);
    expect(sentSteps()).toEqual([]);
    expect(cs.state.pendingInputs.get(el)).toBe(timer);   // the text is still committed later, with its new line
    clearTimeout(timer);
    cs.state.pendingInputs.delete(el);
  });
});

describe('content — 1.1.8 release-test fixes (T-50, T-51, T-52)', () => {
  const trusted = (target, extra = {}) => ({ isTrusted: true, target, preventDefault() {}, ...extra });
  const steps = () => sentSteps().map((s) => `${s.action}:${s.value ?? ''}`);

  it('T-50: Enter after a pause in typing records the text once (change after Enter is not a new step)', async () => {
    document.body.innerHTML = '<label for="q">Search</label><input id="q" value="laptop">';
    const el = document.getElementById('q');
    await cs.commitInput(el);              // the 800 ms debounce already fired
    await cs.handleKeydown(trusted(el, { key: 'Enter' }));
    await cs.handleChange(trusted(el));    // Chrome fires change on Enter
    await tick(30);
    expect(steps()).toEqual(['type:laptop', 'keypress:Enter']);
  });

  it('T-50: Enter in a form is "Press Enter"; the synthetic button click and the submit event add nothing', async () => {
    document.body.innerHTML = '<form id="f"><label for="c">City</label><input id="c" value="Leeds"><input type="submit" id="go" value="Go"></form>';
    const el = document.getElementById('c');
    cs.state.pendingInputs.set(el, setTimeout(() => {}, 10_000));
    await cs.handleKeydown(trusted(el, { key: 'Enter' }));
    await cs.handleClick(trusted(document.getElementById('go'), { detail: 0 }));
    cs.handleSubmit(trusted(document.getElementById('f')));
    await tick(30);
    expect(steps()).toEqual(['type:Leeds', 'keypress:Enter']);
  });

  it('T-50: a real click on a submit button is one step, without "Submit the form"', async () => {
    document.body.innerHTML = '<form id="f"><input type="submit" id="go" value="Sign in"></form>';
    await cs.handleClick(trusted(document.getElementById('go'), { detail: 1 }));
    cs.handleSubmit(trusted(document.getElementById('f')));
    await tick(30);
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'click', fieldName: 'Sign in' })]);
  });

  it('T-51: text typed while paused is not recorded after Resume', async () => {
    document.body.innerHTML = '<label for="n">Notes</label><input id="n">';
    const el = document.getElementById('n');
    cs.state.isPaused = true;
    cs.state.isRecording = false;
    el.value = 'typed while paused';
    cs.handleInput(trusted(el));
    cs.state.isPaused = false;
    cs.state.isRecording = true;
    await cs.handleChange(trusted(el));    // blur after Resume
    await tick(30);
    expect(sentSteps()).toEqual([]);
  });

  it('T-51: a link with no name is kept as "Unnamed field" without waiting on the prompt', async () => {
    document.body.innerHTML = '<a href="/next"><span></span></a>';
    await cs.handleClick(trusted(document.querySelector('a'), { detail: 1 }));
    await tick(30);
    expect(cs.state.isModalOpen).toBe(false);
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'click', fieldName: 'Unnamed field', needsName: true })]);
  });

  it('T-52: a checkbox ticked and quickly unticked is two steps', async () => {
    document.body.innerHTML = '<label><input type="checkbox" id="t"> Dark mode</label>';
    const el = document.getElementById('t');
    el.checked = true;
    await cs.handleChange(trusted(el));
    el.checked = false;
    await cs.handleChange(trusted(el));
    await tick(30);
    expect(steps()).toEqual(['check:checked', 'check:unchecked']);
  });
});

describe('content — release re-test follow-ups', () => {
  const trusted = (target, extra = {}) => ({ isTrusted: true, target, preventDefault() {}, ...extra });

  it('a click on a label is left to its control (no extra "Click" step)', async () => {
    document.body.innerHTML = '<input type="checkbox" id="nl"><label for="nl" id="lb">Newsletter</label>';
    await cs.handleClick(trusted(document.getElementById('lb'), { detail: 1 }));
    await tick(30);
    expect(sentSteps()).toEqual([]);
  });

  it('a blur-triggered change on an unnamed field keeps the step without opening the prompt', async () => {
    document.body.innerHTML = '<form><input value="lamp"><input type="submit"></form>';
    await cs.handleChange(trusted(document.querySelector('input')));
    await tick(30);
    expect(cs.state.isModalOpen).toBe(false);
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'type', fieldName: 'Unnamed field', needsName: true })]);
  });

  it('a button whose text is a common word keeps it as its name', async () => {
    document.body.innerHTML = '<button id="b">Submit</button>';
    await cs.handleClick(trusted(document.getElementById('b'), { detail: 1 }));
    await tick(30);
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'click', fieldName: 'Submit' })]);
  });
});

describe('content — 1.1.10 security pass (T-77, T-80)', () => {
  const trusted = (target, extra = {}) => ({ isTrusted: true, target, preventDefault() {}, ...extra });

  function shadowField(html) {
    document.body.innerHTML = '<div id="host"></div>';
    const host = document.getElementById('host');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = html;
    return { host, root };
  }

  it('T-80: a page-dispatched (untrusted) submit adds no step', async () => {
    document.body.innerHTML = '<form id="f" aria-label="Transfer funds"><button>Go</button></form>';
    cs.handleSubmit({ isTrusted: false, target: document.getElementById('f'), preventDefault() {} });
    await tick(30);
    expect(sentSteps()).toEqual([]);
  });

  it('T-77: typing into an input inside an open shadow root is recorded with its label', async () => {
    const { host, root } = shadowField('<label>Shadow field <input id="i" value="shadow value"></label>');
    const input = root.getElementById('i');
    await cs.handleChange(trusted(host, { composedPath: () => [input, root, host, document.body] }));
    await tick(30);
    expect(sentSteps()).toEqual([expect.objectContaining({ action: 'type', fieldName: 'Shadow field', value: 'shadow value' })]);
  });

  it('T-77: a password inside a shadow root is masked', async () => {
    const { host, root } = shadowField('<label>Password <input id="p" type="password" value="Hunter2!"></label>');
    const input = root.getElementById('p');
    await cs.handleChange(trusted(host, { composedPath: () => [input, root, host, document.body] }));
    await tick(30);
    const [step] = sentSteps();
    expect(step.value).not.toContain('Hunter2');
    expect(step.isSensitive).toBe(true);
  });

  it('T-77: screenshots cover a card number in a plain field and a password in a shadow root', () => {
    const rect = { left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 };
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
    try {
      document.body.innerHTML = '<input id="notes" name="notes" value="4242 4242 4242 4242"><input id="city" name="city" value="Paris"><div id="host"></div>';
      const root = document.getElementById('host').attachShadow({ mode: 'open' });
      root.innerHTML = '<input type="password" value="Hunter2!">';
      const masks = cs.coverSensitiveFields();
      expect(masks.length).toBe(2);
      masks.forEach((m) => m.remove());
    } finally {
      spy.mockRestore();
    }
  });
});

describe('content — T-85 date and time fields', () => {
  const trusted = (target, extra = {}) => ({ isTrusted: true, target, preventDefault() {}, ...extra });

  it('a change on a date field waits for typing to stop instead of recording each segment', async () => {
    document.body.innerHTML = '<label for="d">Start date</label><input id="d" type="date" value="0002-12-03">';
    const el = document.getElementById('d');
    await cs.handleChange(trusted(el));
    el.value = '0020-12-03';
    await cs.handleChange(trusted(el));
    el.value = '2026-12-03';
    await cs.handleChange(trusted(el));
    await tick(30);
    expect(sentSteps()).toEqual([]);
    expect(cs.state.pendingInputs.has(el)).toBe(true);
    clearTimeout(cs.state.pendingInputs.get(el));
    await cs.commitInput(el);
    await tick(30);
    expect(sentSteps().map((s) => [s.action, s.fieldName, s.value])).toEqual([['type', 'Start date', '2026-12-03']]);
  });
});
