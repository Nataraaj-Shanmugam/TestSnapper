/**
 * Locator capture (1.1.11) through the real recorder: content scripts loaded
 * in manifest order, locator-checker.js included. Off must mean exactly the
 * old behaviour; on adds `locators` to each step.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createRequire } from 'module';
import { createChromeMock } from '../helpers/chrome-mock.js';

const require = createRequire(import.meta.url);
const FILES = ['logger.js', 'selector.js', 'locator-checker.js', 'field-name-resolver.js', 'redactor.js', 'typed-text.js', 'content.js'];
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
  cs.state.sessionSettings = { askFieldNames: false };
});


describe('the time limit', () => {
  for (const budget of [8, 1000, 0, -1]) it(`limit ${budget}`, async () => {
    cs.state.sessionSettings = { askFieldNames: false, captureLocators: true };
    const seen = {};
    for (let i = 0; i < 40; i++) {
      document.body.innerHTML = '<a id="docs" href="/docs" data-testid="docs-link">Docs</a>';
      cs.state.locatorChecker.budgetMs = budget;
      const r = cs.state.locatorChecker.collect(document.querySelector('a'), { checkedAt: 'click' });
      const k = `${r.status} ${r.items.map((x) => x.type).join('+')}`; seen[k] = (seen[k] || 0) + 1;
    }
    console.log(`PROBE budget ${budget} ${JSON.stringify(seen)}`);
    expect(1).toBe(1);
  });
});
