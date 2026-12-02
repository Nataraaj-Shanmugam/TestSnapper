/**
 * In-memory chrome.* for unit tests that load the real background, content
 * and popup scripts (T-47). Listeners are captured so tests can drive the
 * scripts through the same entry points Chrome would use.
 *
 *   const mock = createChromeMock();
 *   vi.stubGlobal('chrome', mock.chrome);
 *   await import('../../src/background/background.js');
 *   const reply = await mock.dispatchMessage({ action: 'getState' });
 */
import { vi } from 'vitest';

export const EXTENSION_ID = 'test-extension-id';
export const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/**
 * @param {Object} [opts]
 * @param {Map} [opts.store] - storage to share across mock instances (simulates a worker restart)
 * @param {Array} [opts.tabs] - tabs that exist: [{ id, url, windowId, active }]
 * @param {number} [opts.bytesInUse] - what getBytesInUse reports
 */
export function createChromeMock(opts = {}) {
  const store = opts.store || new Map();
  const tabs = new Map((opts.tabs || [{ id: 7, url: 'https://app.test/start', windowId: 1, active: true }]).map((t) => [t.id, t]));
  const listeners = { onMessage: [], onInstalled: [], onSuspend: [], onCommand: [], onTabRemoved: [] };
  const registered = new Map();
  const state = {
    bytesInUse: opts.bytesInUse || 0,
    /** Reply for chrome.tabs.sendMessage(tabId, msg); override per test. */
    tabReply: async () => ({ success: true }),
    /** Per-frame results for scripting.executeScript({ func }). */
    frameResults: [{ result: { sensitive: false, focused: true } }],
    captureError: null,
    /** Reply for chrome.runtime.sendMessage(msg); override per test. */
    runtimeReply: () => ({ success: true }),
  };

  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const storageGet = async (keys) => {
    if (keys === null || keys === undefined) return Object.fromEntries([...store].map(([k, v]) => [k, clone(v)]));
    const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    const out = {};
    for (const k of list) if (store.has(k)) out[k] = clone(store.get(k));
    return out;
  };

  const event = (bucket) => ({ addListener: vi.fn((fn) => listeners[bucket].push(fn)), removeListener: vi.fn() });

  const chrome = {
    runtime: {
      id: EXTENSION_ID,
      lastError: undefined,
      onMessage: event('onMessage'),
      onInstalled: event('onInstalled'),
      onSuspend: event('onSuspend'),
      // Promise style (background, pages) and callback style (content scripts).
      sendMessage: vi.fn((msg, cb) => {
        const reply = state.runtimeReply(msg);
        if (typeof cb === 'function') { setTimeout(() => cb(reply), 0); return undefined; }
        return Promise.resolve(reply);
      }),
      getURL: (p) => `chrome-extension://${EXTENSION_ID}/${p}`,
      getManifest: () => ({ version: '1.1.8' }),
      setUninstallURL: vi.fn(),
    },
    storage: {
      local: {
        get: vi.fn(storageGet),
        set: vi.fn(async (obj) => { for (const [k, v] of Object.entries(obj)) store.set(k, clone(v)); }),
        remove: vi.fn(async (keys) => { for (const k of [].concat(keys)) store.delete(k); }),
        getKeys: vi.fn(async () => [...store.keys()]),
        getBytesInUse: vi.fn((keys, cb) => { cb?.(state.bytesInUse); return Promise.resolve(state.bytesInUse); }),
      },
    },
    tabs: {
      get: vi.fn(async (id) => { if (!tabs.has(id)) throw new Error(`No tab with id: ${id}`); return { ...tabs.get(id) }; }),
      query: vi.fn(async () => [...tabs.values()]),
      sendMessage: vi.fn((tabId, msg) => state.tabReply(tabId, msg)),
      update: vi.fn(async () => ({})),
      create: vi.fn(async (o) => ({ id: 999, ...o })),
      captureVisibleTab: vi.fn(async () => { if (state.captureError) throw state.captureError; return TINY_PNG; }),
      onRemoved: event('onTabRemoved'),
    },
    windows: { update: vi.fn(async () => ({})) },
    scripting: {
      executeScript: vi.fn(async ({ func }) => (func ? state.frameResults : [])),
      registerContentScripts: vi.fn(async (list) => { for (const s of list) registered.set(s.id, s); }),
      unregisterContentScripts: vi.fn(async ({ ids }) => { for (const id of ids) registered.delete(id); }),
      getRegisteredContentScripts: vi.fn(async ({ ids } = {}) => [...registered.values()].filter((s) => !ids || ids.includes(s.id))),
    },
    action: {
      setBadgeText: vi.fn(async () => {}),
      setBadgeBackgroundColor: vi.fn(async () => {}),
      setTitle: vi.fn(async () => {}),
    },
    notifications: { create: vi.fn(async () => 'id') },
    permissions: {
      contains: vi.fn((q, cb) => { cb?.(true); return Promise.resolve(true); }),
      request: vi.fn(async () => true),
      remove: vi.fn(async () => true),
    },
    commands: { onCommand: event('onCommand') },
    downloads: { download: vi.fn(async () => 1) },
  };

  /** Deliver a runtime message the way Chrome would and resolve with the reply. */
  function dispatchMessage(message, sender = { id: EXTENSION_ID, url: `chrome-extension://${EXTENSION_ID}/src/ui/popup/popup.html` }) {
    return new Promise((resolve) => {
      let replied = false;
      const reply = (r) => { replied = true; resolve(r); };
      for (const fn of listeners.onMessage) {
        const keepOpen = fn(message, sender, reply);
        if (!keepOpen && !replied) { /* sync listener already replied or ignores */ }
      }
    });
  }

  /** Sender object for a content script in `tabId`. */
  const fromTab = (tabId, url = tabs.get(tabId)?.url) => ({ id: EXTENSION_ID, tab: { id: tabId, url }, url, frameId: 0 });

  return { chrome, store, tabs, listeners, registered, state, dispatchMessage, fromTab };
}
