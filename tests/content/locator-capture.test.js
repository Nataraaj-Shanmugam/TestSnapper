/**
 * Locator capture (1.1.11) through the real recorder: content scripts loaded
 * in manifest order, locator-checker.js included. Off must mean exactly the
 * old behaviour; on adds `locators` to each step.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createRequire } from 'module';
import { createChromeMock } from '../helpers/chrome-mock.js';

const require = createRequire(import.meta.url);
const FILES = ['logger.js', 'selector.js', 'locator-checker.js', 'field-name-resolver.js', 'redactor.js', 'content.js'];
let mock;
let cs;

const sentSteps = () => mock.chrome.runtime.sendMessage.mock.calls
  .map(([m]) => m).filter((m) => m && m.action === 'addStep').map((m) => m.stepData);
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const trusted = (target, extra = {}) => ({ isTrusted: true, target, button: 0, preventDefault() {}, ...extra });

function cssEscape(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
}

beforeAll(() => {
  if (!globalThis.CSS?.escape) globalThis.CSS = { ...(globalThis.CSS || {}), escape: cssEscape };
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
  cs.state.pendingInputs.clear();
  cs.state.isPaused = false;
  cs.state.recordedValues = new WeakMap();
  cs.state.enterSubmit = null;
  cs.state.submitTrigger = null;
  cs.state.locatorPress = null;
  cs.state.sessionSettings = { askFieldNames: false };
});

describe('locator capture — setting off', () => {
  it('a click step has no locators and the pointerdown pre-check does nothing', async () => {
    document.body.innerHTML = '<a id="next" href="/step-2">Next</a>';
    const el = document.getElementById('next');
    cs.handleLocatorPress(trusted(el));
    expect(cs.state.locatorPress).toBe(null);
    await cs.handleClick(trusted(el));
    await tick();
    const [step] = sentSteps();
    expect(step.action).toBe('click');
    expect('locators' in step).toBe(false);
  });
});

describe('locator capture — setting on', () => {
  beforeEach(() => { cs.state.sessionSettings = { askFieldNames: false, captureLocators: true }; });

  it('the recorder loaded the checker', () => {
    expect(cs.state.locatorChecker).toBeTruthy();
  });

  it('a click on a link that navigates carries checked locators', async () => {
    document.body.innerHTML = '<a id="next" href="/step-2">Next</a>';
    await cs.handleClick(trusted(document.getElementById('next')));
    await tick();
    const [step] = sentSteps();
    expect(step.locators.checkedAt).toBe('click');
    expect(step.locators.status).toBe('verified');
    expect(step.locators.items[0]).toMatchObject({ type: 'ID', value: 'next', selenium: 'By.id("next")' });
  });

  it('locators are attached before the first await (before the page can react)', () => {
    document.body.innerHTML = '<button id="go">Go</button>';
    const el = document.getElementById('go');
    const pending = cs.handleClick(trusted(el));
    // The page removes the button in its own click handler, after ours.
    el.remove();
    return pending.then(async () => {
      await tick();
      const [step] = sentSteps();
      expect(step.locators.items[0]).toMatchObject({ type: 'ID', value: 'go', matches: 1 });
    });
  });

  it('a typed value carries locators, and the typed text is never in them', async () => {
    document.body.innerHTML = '<label for="q">Search</label><input id="q" name="q" value="red boots">';
    await cs.commitInput(document.getElementById('q'));
    const [step] = sentSteps();
    expect(step.locators.checkedAt).toBe('change');
    expect(JSON.stringify(step.locators)).not.toContain('red boots');
  });

  it('a password field keeps only ID and name locators', async () => {
    document.body.innerHTML = '<label for="pw">Password</label><input type="password" id="pw" name="password" placeholder="Enter password" value="hunter2">';
    await cs.commitInput(document.getElementById('pw'));
    const [step] = sentSteps();
    expect(step.locators.items.map((i) => i.type).sort()).toEqual(['ID', 'Name']);
    expect(JSON.stringify(step.locators)).not.toContain('hunter2');
  });

  it('uses the press-time check when the page replaced the element before the click', async () => {
    document.body.innerHTML = '<div id="menu"><button data-testid="open-menu">Menu</button></div>';
    const pressed = document.querySelector('button');
    cs.handleLocatorPress(trusted(pressed));
    expect(cs.state.locatorPress.result.items[0].value).toBe('[data-testid="open-menu"]');
    // An SPA re-renders on mousedown: the pressed button is gone, a new one is clicked.
    document.getElementById('menu').innerHTML = '<button>Menu</button>';
    await cs.handleClick(trusted(document.querySelector('button')));
    await tick(30);
    const [step] = sentSteps();
    expect(step.locators.checkedAt).toBe('press');
    expect(step.locators.items[0].value).toBe('[data-testid="open-menu"]');
  });

  it('a submit step gets the form\'s locators', async () => {
    document.body.innerHTML = '<form id="login" aria-label="Sign in"><button>Go</button></form>';
    cs.handleSubmit(trusted(document.getElementById('login')));
    await tick(30);
    const [step] = sentSteps();
    expect(step.action).toBe('submit');
    expect(step.locators.checkedAt).toBe('submit');
    expect(step.locators.items[0]).toMatchObject({ type: 'ID', value: 'login' });
  });

  it('a click inside a web component inside a link points the locators at the link', async () => {
    document.body.innerHTML = '<a id="product" href="/p/1"><shop-image></shop-image></a>';
    document.querySelector('shop-image').attachShadow({ mode: 'open' }).innerHTML = '<img id="img" alt="">';
    const img = document.querySelector('shop-image').shadowRoot.getElementById('img');
    const step = {};
    cs.attachLocators(step, img, 'click');
    expect(step.locators.shadow).toEqual([]);
    expect(step.locators.items[0]).toMatchObject({ type: 'ID', value: 'product' });
  });

  it('a broken checker never breaks recording', async () => {
    const real = cs.state.locatorChecker;
    cs.state.locatorChecker = { collect() { throw new Error('boom'); } };
    try {
      document.body.innerHTML = '<button id="b">Save</button>';
      await cs.handleClick(trusted(document.getElementById('b')));
      await tick();
      const [step] = sentSteps();
      expect(step.action).toBe('click');
      expect('locators' in step).toBe(false);
    } finally {
      cs.state.locatorChecker = real;
    }
  });
});
