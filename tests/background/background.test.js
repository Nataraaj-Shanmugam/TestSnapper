/**
 * background.js, loaded for real against an in-memory chrome (T-47).
 * Each test starts a fresh module instance; passing the same `store` to the
 * next load simulates the service worker being stopped and restarted.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createChromeMock, EXTENSION_ID } from '../helpers/chrome-mock.js';
import { installCompressionPolyfill } from '../helpers/compression-polyfill.js';

const TAB = 7;
let mock;

async function loadBackground(opts = {}) {
  vi.resetModules();
  mock = createChromeMock(opts);
  vi.stubGlobal('chrome', mock.chrome);
  await import('../../src/background/background.js');
  return mock;
}

const send = (message) => mock.dispatchMessage(message);
const fromContent = (message, tabId = TAB) => mock.dispatchMessage(message, mock.fromTab(tabId));

async function start(url = 'https://app.test/start') {
  const reply = await send({ action: 'startRecording', tabId: TAB, tabInfo: { url, title: 'Start', width: 1280, height: 800, tabId: TAB } });
  expect(reply?.success, `startRecording: ${reply?.error}`).toBe(true);
  return reply.sessionId;
}

const click = (fieldName = 'Save', extra = {}) =>
  ({ action: 'click', fieldName, url: 'https://app.test/start', selector: { css: '#save' }, value: null, targetLabel: fieldName, ...extra });

beforeAll(() => installCompressionPolyfill());
beforeEach(async () => { await loadBackground(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('background — install', () => {
  it('T-01: clears the uninstall URL', () => {
    mock.listeners.onInstalled.forEach((fn) => fn({ reason: 'update', previousVersion: '1.1.7' }));
    expect(mock.chrome.runtime.setUninstallURL).toHaveBeenCalledWith('');
  });
});

describe('background — recording lifecycle', () => {
  it('records steps, masks values in the backstop and returns them in order', async () => {
    const sessionId = await start();
    await fromContent({ action: 'addStep', stepData: click('Save') });
    await fromContent({ action: 'addStep', stepData: { action: 'type', fieldName: 'Notes', value: 'card 4242 4242 4242 4242', url: 'https://app.test/start' } });

    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect(steps.map((s) => s.action)).toEqual(['click', 'type']);
    expect(steps.map((s) => s.sequence)).toEqual([1, 2]);
    expect(steps[1].value).not.toContain('4242 4242');
  });

  it('puts the scripts in every frame at each Start, also when the page still has them', async () => {
    const injected = () => mock.chrome.scripting.executeScript.mock.calls.map(([o]) => o).filter((o) => o.files);
    for (const n of [1, 2]) { // the page answers every message, as one does after an earlier recording
      await start();
      expect(injected()).toHaveLength(n);
      expect(injected().at(-1)).toMatchObject({ target: { tabId: TAB, allFrames: true }, files: expect.arrayContaining(['src/content/content.js']) });
      await send({ action: 'stopRecording' });
    }
  });

  it('T-02: strips tokens from the session start URL', async () => {
    const sessionId = await start('https://app.test/callback?code=SECRET&page=2');
    const { session } = await send({ action: 'getSession', sessionId });
    expect(session.env.url).toBe('https://app.test/callback?page=2');
  });

  it('T-17: registers the recorder while recording and removes it on stop', async () => {
    await start();
    expect([...mock.registered.keys()]).toEqual(['testsnapper-recorder']);
    await send({ action: 'stopRecording', tabId: TAB });
    expect(mock.registered.size).toBe(0);
  });

  it('registers the recorder for frames without an address of their own too', async () => {
    await start();
    expect(mock.registered.get('testsnapper-recorder')).toMatchObject({ allFrames: true, matches: ['<all_urls>'], matchOriginAsFallback: true });
  });

  it('records as before in a Chrome that does not know that option (before 119)', async () => {
    const { registerContentScripts } = mock.chrome.scripting;
    const register = registerContentScripts.getMockImplementation();
    registerContentScripts.mockImplementation((list) => {
      if ('matchOriginAsFallback' in list[0]) throw new TypeError("Error at parameter 'scripts': Error at index 0: Unexpected property: 'matchOriginAsFallback'.");
      return register(list);
    });
    await start();
    const recorder = mock.registered.get('testsnapper-recorder');
    expect(recorder).toMatchObject({ allFrames: true, matches: ['<all_urls>'], persistAcrossSessions: true });
    expect(recorder).not.toHaveProperty('matchOriginAsFallback');
    await send({ action: 'stopRecording', tabId: TAB });
    expect(mock.registered.size).toBe(0);
  });

  it('gives a new recording the author last entered, and none when there is none', async () => {
    const authorOf = async (sessionId) => (await send({ action: 'getSession', sessionId })).session.author;
    expect(await authorOf(await start())).toBe('');
    await send({ action: 'stopRecording', tabId: TAB });
    await mock.chrome.storage.local.set({ lastAuthor: 'Asha Tester' });
    expect(await authorOf(await start())).toBe('Asha Tester');
  });

  it('asks the page to flush pending typing before it stops (text typed just before Stop)', async () => {
    await start();
    mock.chrome.tabs.sendMessage.mockClear();
    await send({ action: 'stopRecording', tabId: TAB });
    const actions = mock.chrome.tabs.sendMessage.mock.calls.map(([, m]) => m.action);
    expect(actions.indexOf('flushPendingInputs')).toBeGreaterThanOrEqual(0);
    expect(actions.indexOf('flushPendingInputs')).toBeLessThan(actions.indexOf('stopRecording'));
  });

  it('T-13: stores steps uncompressed while recording and compressed after stop', async () => {
    const sessionId = await start();
    await fromContent({ action: 'addStep', stepData: click() });
    expect(Array.isArray(mock.store.get(`testsnapper_steps_${sessionId}`))).toBe(true);
    await send({ action: 'stopRecording', tabId: TAB });
    expect(typeof mock.store.get(`testsnapper_steps_${sessionId}`)).toBe('string');
  });

  it('opens the review page when recording stops', async () => {
    await start();
    await send({ action: 'stopRecording', tabId: TAB });
    expect(mock.chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining('review-standalone.html') }));
  });
});

describe('background — addStep guards', () => {
  it('T-36: rejects a step with NOT_RECORDING when idle or paused', async () => {
    expect(await fromContent({ action: 'addStep', stepData: click() })).toMatchObject({ success: false, code: 'NOT_RECORDING' });
    await start();
    await send({ action: 'pauseRecording', tabId: TAB });
    expect(await fromContent({ action: 'addStep', stepData: click() })).toMatchObject({ success: false, code: 'NOT_RECORDING' });
  });

  it('T-36: rejects a step from another tab with WRONG_TAB', async () => {
    await start();
    mock.tabs.set(8, { id: 8, url: 'https://other.test/', windowId: 1 });
    const reply = await fromContent({ action: 'addStep', stepData: click() }, 8);
    expect(reply).toMatchObject({ success: false, code: 'WRONG_TAB' });
  });

  it('T-25: step data cannot overwrite id, session or sequence, and long text is capped', async () => {
    const sessionId = await start();
    await fromContent({ action: 'addStep', stepData: { ...click(), id: 'forged', sessionId: 'other', sequence: 99, value: 'x'.repeat(9000) } });
    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect(steps[0].id).not.toBe('forged');
    expect(steps[0].sessionId).toBe(sessionId);
    expect(steps[0].sequence).toBe(1);
    expect(steps[0].value.length).toBeLessThanOrEqual(5001);
  });

  it('Q-2/T-52: a repeated click is a duplicate only when it fires twice at once', async () => {
    const sessionId = await start();
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    await fromContent({ action: 'addStep', stepData: click() });
    now += 20; // a double-fired event
    expect(await fromContent({ action: 'addStep', stepData: click() })).toMatchObject({ skipped: true });
    now += 100; // a deliberate quick second click (was merged under the 500 ms window)
    await fromContent({ action: 'addStep', stepData: click() });
    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect(steps.filter((s) => s.action === 'click')).toHaveLength(2);
  });

  it('T-04: a full store pauses the recording and reports STORAGE_FULL', async () => {
    await start();
    mock.state.bytesInUse = 1000 * 1024 * 1024; // past 95% of the 1 GB budget (unlimitedStorage)
    const realNow = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => realNow + 6_000); // past the 5 s quota-reading reuse (T-13)
    const reply = await fromContent({ action: 'addStep', stepData: click('Late') });
    expect(reply).toMatchObject({ success: false, code: 'STORAGE_FULL' });
    expect((await send({ action: 'getState', tabId: TAB })).state).toBe('paused');
    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'storageFull' });
  });
});

describe('background — screenshots', () => {
  it('stores a manual screenshot as a step with an asset', async () => {
    const sessionId = await start();
    const reply = await send({ action: 'captureScreenshot', tabId: TAB });
    expect(reply?.success, reply?.error).toBe(true);
    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect(steps.at(-1)).toMatchObject({ action: 'screenshot', hasScreenshot: true });
  });

  it('T-03: skips the capture when the focused frame holds a sensitive field', async () => {
    await start();
    mock.state.frameResults = [
      { result: { sensitive: false, focused: true } },  // top frame (activeElement is the iframe)
      { result: { sensitive: true, focused: true } },   // payment iframe
    ];
    expect(await send({ action: 'captureScreenshot', tabId: TAB })).toMatchObject({ success: false, error: 'Sensitive field active' });
  });

  it('T-03: ignores a sensitive field in a frame that does not have focus', async () => {
    await start();
    mock.state.frameResults = [
      { result: { sensitive: false, focused: true } },
      { result: { sensitive: true, focused: false } },
    ];
    expect((await send({ action: 'captureScreenshot', tabId: TAB })).success).toBe(true);
  });

  it('T-05: restores the page UI even when the capture fails', async () => {
    await start();
    mock.state.captureError = new Error('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND');
    mock.chrome.tabs.sendMessage.mockClear();
    expect((await send({ action: 'captureScreenshot', tabId: TAB })).success).toBe(false);
    const actions = mock.chrome.tabs.sendMessage.mock.calls.map(([, m]) => m.action);
    expect(actions).toContain('beforeScreenshot');
    expect(actions).toContain('afterScreenshot');
  });
});

describe('background — settings', () => {
  it('keep every setting across a service-worker restart', async () => {
    const { settings } = await send({ action: 'getSettings' });
    const custom = { autoSave: false, smartDedup: false, captureOnNavigation: false, includeTimestamp: false, captureApiCalls: true, maxSessions: 50 };
    await send({ action: 'saveSettings', settings: { ...settings, ...custom } });

    await loadBackground({ store: mock.store }); // new worker, same storage
    expect((await send({ action: 'getSettings' })).settings).toMatchObject(custom);
  });

  it('clamp out-of-range values', async () => {
    await send({ action: 'saveSettings', settings: { screenshotSeconds: 999, maxSessions: -4, screenshotFormat: 'gif' } });
    const { settings } = await send({ action: 'getSettings' });
    expect(settings.screenshotSeconds).toBe(60);
    expect(settings.maxSessions).toBe(1);
    expect(settings.screenshotFormat).toBe('png');
  });
});

describe('background — API call capture', () => {
  // A minimal chrome.webRequest: keeps listeners so tests can fire events.
  function installWebRequest() {
    const make = () => {
      const fns = [];
      return { fns, addListener: vi.fn((fn, filter) => fns.push({ fn, filter })),
        removeListener: vi.fn((fn) => { const i = fns.findIndex((l) => l.fn === fn); if (i >= 0) fns.splice(i, 1); }) };
    };
    mock.chrome.webRequest = { onCompleted: make(), onErrorOccurred: make() };
    return mock.chrome.webRequest;
  }
  // The listeners start an async save without returning it; give it time to land.
  const fire = async (ev, details) => {
    ev.fns.forEach((l) => l.fn({ tabId: TAB, type: 'xmlhttprequest', ...details }));
    await new Promise((r) => setTimeout(r, 50));
  };
  const apiSteps = async (sessionId) =>
    (await send({ action: 'getSessionSteps', sessionId })).steps.filter((s) => s.action === 'apicall');

  async function record(flags) {
    const wr = installWebRequest();
    const { settings } = await send({ action: 'getSettings' });
    await send({ action: 'saveSettings', settings: { ...settings, captureApiCalls: true, ...flags } });
    const sessionId = await start();
    return { wr, sessionId };
  }

  it('listens only to XHR/fetch on the recorded tab', async () => {
    const { wr } = await record({});
    expect(wr.onCompleted.fns[0].filter).toMatchObject({ tabId: TAB, types: ['xmlhttprequest'] });
    expect(wr.onErrorOccurred.fns).toHaveLength(1);
  });

  it('"Failed calls only" records 4xx/5xx and network errors, not successes', async () => {
    const { wr, sessionId } = await record({ captureFailedCalls: true, captureAllCalls: false });
    await fire(wr.onCompleted, { method: 'GET', url: 'https://app.test/api/ok', statusCode: 200 });
    await fire(wr.onCompleted, { method: 'POST', url: 'https://app.test/api/orders?token=abc', statusCode: 500 });
    await fire(wr.onCompleted, { method: 'GET', url: 'https://app.test/api/missing', statusCode: 404 });
    await fire(wr.onErrorOccurred, { method: 'GET', url: 'https://app.test/api/down', error: 'net::ERR_CONNECTION_REFUSED' });

    const steps = await apiSteps(sessionId);
    expect(steps.map((s) => s.apiStatus)).toEqual([500, 404, 'failed']);
    expect(steps[0].description).toBe('POST https://app.test/api/orders → 500');
    expect(steps[0].url).not.toContain('abc'); // tokens stripped from the URL
    expect(steps[2].description).toBe('GET https://app.test/api/down → failed');
  });

  it('"All calls" records successes and failures', async () => {
    const { wr, sessionId } = await record({ captureAllCalls: true });
    await fire(wr.onCompleted, { method: 'GET', url: 'https://app.test/api/ok', statusCode: 200 });
    await fire(wr.onCompleted, { method: 'GET', url: 'https://app.test/api/bad', statusCode: 503 });
    expect((await apiSteps(sessionId)).map((s) => s.apiStatus)).toEqual([200, 503]);
  });

  it('records nothing while capture is off, and detaches on stop', async () => {
    const { wr, sessionId } = await record({ captureApiCalls: false });
    expect(wr.onCompleted.fns).toHaveLength(0);
    await send({ action: 'stopRecording', tabId: TAB });
    expect(await apiSteps(sessionId)).toEqual([]);

    const on = await record({ captureFailedCalls: true });
    await send({ action: 'stopRecording', tabId: TAB });
    expect(on.wr.onCompleted.fns).toHaveLength(0);
    expect(on.wr.onErrorOccurred.fns).toHaveLength(0);
  });
});

describe('background — messages from other extensions', () => {
  it('are ignored', async () => {
    const reply = await Promise.race([
      mock.dispatchMessage({ action: 'getState' }, { id: 'someone-else', url: 'chrome-extension://someone-else/x.html' }),
      new Promise((r) => setTimeout(() => r('no reply'), 200)),
    ]);
    expect(reply === 'no reply' || reply?.success === false).toBe(true);
  });

  it('own extension id is accepted', async () => {
    expect((await send({ action: 'getState' })).state).toBe('idle');
    expect(EXTENSION_ID).toBe(mock.chrome.runtime.id);
  });
});

describe('background — 1.1.10 security pass (T-80, T-83)', () => {
  it('T-80: a content script cannot delete, list, restore or reconfigure', async () => {
    const sessionId = await start();
    for (const action of ['clearAllSessions', 'deleteSession', 'getAllSessions', 'importAllData', 'exportAllData', 'saveSettings', 'updateAllSteps', 'startRecording']) {
      const reply = await fromContent({ action, sessionId, data: { meta: {}, sessions: [] }, settings: {} });
      expect(reply, action).toMatchObject({ success: false, error: 'Not allowed from a web page' });
    }
    // Still recording, and the extension's own pages are unaffected.
    expect((await send({ action: 'getState' })).state).toBe('recording');
    expect((await send({ action: 'getAllSessions' })).success).toBe(true);
  });

  it('T-80: a content script may read only the session being recorded', async () => {
    const sessionId = await start();
    expect((await fromContent({ action: 'getSession', sessionId })).success).toBe(true);
    expect(await fromContent({ action: 'getSession', sessionId: 'someone-elses' }))
      .toMatchObject({ success: false });
  });

  it('T-80: recording messages from content scripts still work', async () => {
    const sessionId = await start();
    expect((await fromContent({ action: 'addStep', stepData: click() })).success).toBe(true);
    expect((await fromContent({ action: 'getState' })).state).toBe('recording');
    expect((await fromContent({ action: 'stopRecording' })).success).toBe(true);
    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect(steps.length).toBe(1);
  });

  it('T-83: closing the recorded tab stops the recording, keeps the steps and says so', async () => {
    const sessionId = await start();
    await fromContent({ action: 'addStep', stepData: click() });
    await Promise.all(mock.listeners.onTabRemoved.map((fn) => fn(TAB, { isWindowClosing: false })));
    expect((await send({ action: 'getState' })).state).toBe('idle');
    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect(steps.length).toBe(1);
    expect(mock.chrome.notifications.create).toHaveBeenCalledWith('recorded-tab-closed', expect.objectContaining({ title: expect.stringMatching(/stopped/i) }));
  });

  it('T-83: closing some other tab changes nothing', async () => {
    await start();
    await Promise.all(mock.listeners.onTabRemoved.map((fn) => fn(99, { isWindowClosing: false })));
    expect((await send({ action: 'getState' })).state).toBe('recording');
  });
});
