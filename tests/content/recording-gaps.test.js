/**
 * The gaps closed in 1.1.11 after the review: scripts that run a second time in
 * a page, and a page that writes itself anew. The scripts run here the way
 * Chrome runs them, as classic scripts in one window, so they can run twice.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { createChromeMock } from '../helpers/chrome-mock.js';

const FILES = ['logger.js', 'selector.js', 'locator-checker.js', 'field-name-resolver.js', 'redactor.js', 'typed-text.js', 'content.js'];
const PANEL = 'testsnapper-control-panel-container';
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
let mock;

const inject = () => { for (const f of FILES) (0, eval)(readFileSync(new URL(`../../src/content/${f}`, import.meta.url), 'utf8')); };
/** A message from the background; every listener hears it, as in Chrome. */
const tell = (message) => mock.listeners.onMessage.forEach((fn) => fn(message, { id: mock.chrome.runtime.id }, () => {}));
const startIt = (settings = {}, id = 'session-1') => tell({ action: 'startRecording', sessionId: id, session: { sessionId: id, createdAt: new Date().toISOString() }, settings });
const panels = () => document.querySelectorAll(`#${PANEL}`).length;
const button = (id) => document.getElementById(PANEL).shadowRoot.getElementById(id);
const sentSteps = () => mock.chrome.runtime.sendMessage.mock.calls.map(([m]) => m).filter((m) => m?.action === 'addStep').map((m) => m.stepData);
/** What document.open() and document.write() leave: other content under the same document. */
const rewrite = (html = '<body><button>New</button></body>') => {
  document.documentElement.remove();
  const root = document.createElement('html');
  root.innerHTML = html;
  document.appendChild(root);
};

beforeAll(() => {
  mock = createChromeMock();
  mock.state.runtimeReply = (m) => (m.action === 'getState' ? { state: 'recording', session: { sessionId: 'session-1' } } : { success: true });
  globalThis.chrome = mock.chrome;
  window.chrome = mock.chrome;
  inject();
});
afterEach(async () => { tell({ action: 'stopRecording' }); mock.store.clear(); await tick(); mock.chrome.runtime.sendMessage.mockClear(); });

describe('the scripts run a second time in a page', () => {
  it('answer each message once, and add one panel and one Navigate step', async () => {
    inject();
    expect(mock.listeners.onMessage).toHaveLength(1);
    mock.store.set('activeRecording', { sessionId: 'session-1' });
    inject();
    await tick(50);
    startIt();
    await tick();
    expect(panels()).toBe(1);
    expect(sentSteps().map((s) => s.action)).toEqual(['navigate']);
  });

  it('while recording, they keep the settings: names and addresses stay masked', async () => {
    startIt({ maskPersonalData: true });
    expect(globalThis.redactor.maskPersonalData).toBe(true);
    inject();
    await tick();
    expect(globalThis.isRecording).toBe(true);
    expect(globalThis.redactor.maskPersonalData).toBe(true);
    expect(panels()).toBe(1);
  });

  it('a new recording takes its own settings', async () => {
    startIt({ maskPersonalData: true });
    tell({ action: 'stopRecording' });
    inject();
    startIt({});
    expect(globalThis.redactor.maskPersonalData).toBe(false);
  });
});

describe('a page that writes itself anew', () => {
  it('gets the listeners and one panel back', async () => {
    startIt();
    const before = globalThis.eventListenerController;
    rewrite();
    await tick();
    expect(before.signal.aborted).toBe(true);
    expect(globalThis.eventListenerController.signal.aborted).toBe(false);
    expect(panels()).toBe(1);
    rewrite();
    await tick();
    expect(panels()).toBe(1);
  });

  it('gets the panel only once something is written, and listens before that', async () => {
    startIt();
    const before = globalThis.eventListenerController;
    document.documentElement.remove();
    await tick();
    expect(before.signal.aborted).toBe(true);
    expect(panels()).toBe(0);
    rewriteEmpty();
    await tick();
    expect(panels()).toBe(1);
  });

  it('can be empty at Start', async () => {
    document.documentElement.remove();
    startIt();
    rewriteEmpty();
    await tick();
    expect(panels()).toBe(1);
    expect(globalThis.sessionValidationInterval).not.toBeNull();
  });

  it('stays paused, and its clock goes on from where it was', async () => {
    startIt();
    globalThis.recordingSeconds = 75;
    tell({ action: 'pauseRecording' });
    rewrite();
    await tick();
    expect(button('btn-resume').style.display).toBe('flex');
    expect(button('btn-pause').style.display).toBe('none');
    expect(button('time-display').textContent).toBe('01:15');
  });

  it('is left alone after Stop', async () => {
    startIt();
    tell({ action: 'stopRecording' });
    rewrite();
    await tick();
    expect(panels()).toBe(0);
    expect(globalThis.eventListenerController).toBeNull();
  });

  it('is not taken for one when a comment is added next to <html>', async () => {
    startIt();
    const before = globalThis.eventListenerController;
    document.appendChild(document.createComment('x'));
    await tick();
    expect(globalThis.eventListenerController).toBe(before);
    expect(panels()).toBe(1);
  });

  it('settles a name prompt that went with the old page, and keeps its step', async () => {
    startIt();
    document.body.innerHTML = '<input value="kept">';
    const saved = globalThis.commitInput(document.querySelector('input'));
    await tick();
    expect(globalThis.isModalOpen).toBe(true);
    rewrite();
    await saved;
    await tick();
    expect(globalThis.isModalOpen).toBe(false);
    expect(sentSteps().at(-1)).toMatchObject({ action: 'type', value: 'kept', fieldName: 'Unnamed field' });
  });

  function rewriteEmpty() {
    const root = document.createElement('html');
    root.innerHTML = '<body></body>';
    document.appendChild(root);
  }
});
