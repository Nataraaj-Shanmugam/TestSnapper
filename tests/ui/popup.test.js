/**
 * The real popup (popup.html + popup.js) in jsdom with an in-memory chrome
 * (T-47). The background is played by mock.state.runtimeReply.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createChromeMock } from '../helpers/chrome-mock.js';
import 'fake-indexeddb/auto'; // jsdom has no IndexedDB; folder sync keeps its handle there

const POPUP = path.join(__dirname, '..', '..', 'src', 'ui', 'popup', 'popup.html');
let mock;
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const DEFAULT_SETTINGS = {
  includeTimestamp: true, autoSave: true, maxSessions: 25, screenshotSeconds: 5,
  captureApiCalls: true, captureFailedCalls: false, captureAllCalls: true, autoScreenshot: false,
  captureOnNavigation: true, smartDedup: true, imageQuality: 0.92, screenshotFormat: 'png', exportImageQuality: 'auto',
};

beforeAll(async () => {
  const html = fs.readFileSync(POPUP, 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body') + html.slice(html.indexOf('<body')).indexOf('>') + 1, html.lastIndexOf('</body>'));

  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
  mock = createChromeMock();
  mock.state.runtimeReply = (msg) => {
    switch (msg?.action) {
      case 'getState': return { state: 'idle', session: null };
      case 'getSettings': return { success: true, settings: { ...DEFAULT_SETTINGS } };
      case 'getAllSessions': return { success: true, sessions: [] };
      case 'getStorageUsage': return { success: true, usage: { used: 0, total: 1, percentage: 0 } };
      default: return { success: true };
    }
  };
  mock.chrome.permissions.request = vi.fn(async () => true);
  mock.chrome.permissions.remove = vi.fn(async () => true);
  vi.stubGlobal('chrome', mock.chrome);
  window.chrome = mock.chrome;

  await import('../../src/ui/popup/popup.js');
  document.dispatchEvent(new Event('DOMContentLoaded'));
  await tick(300);
});

describe('popup', () => {
  it('shows a neutral Ready (not a red Stopped) when nothing is recording', () => {
    expect(document.getElementById('stateText')?.textContent).toBe('Ready');
    expect(document.getElementById('stateDot')?.className).toBe('state-dot ready');
  });

  it('T-27: says there are no recordings yet instead of a bare empty form', async () => {
    document.querySelector('[data-tab="export"]')?.click();
    await tick(200);
    expect(document.getElementById('sessionSearchStatus').textContent).toMatch(/no recordings yet/i);
  });

  it('T-57: shows API capture as saved; webRequest is a regular permission', async () => {
    await tick(50);
    expect(document.getElementById('captureApiCalls').checked).toBe(true);
    expect(document.getElementById('apiCallsOptions').style.display).toBe('block');
  });

  it('T-57: toggling API capture asks for and releases no permission', async () => {
    const box = document.getElementById('captureApiCalls');
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(20);
    expect(document.getElementById('apiCallsOptions').style.display).toBe('none');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(20);
    expect(box.checked).toBe(true);
    expect(document.getElementById('apiCallsOptions').style.display).toBe('block');
    expect(mock.chrome.permissions.request).not.toHaveBeenCalled();
    expect(mock.chrome.permissions.remove).not.toHaveBeenCalled();
  });

  it('1.1.11: Capture locators is a switch in Settings, off unless saved on, and saved when changed', async () => {
    const box = document.getElementById('captureLocators');
    expect(box).toBeTruthy();
    expect(box.checked).toBe(false);
    mock.chrome.runtime.sendMessage.mockClear();
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(100);
    const saved = mock.chrome.runtime.sendMessage.mock.calls.map(([m]) => m).find((m) => m?.action === 'saveSettings');
    expect(saved?.settings?.captureLocators).toBe(true);
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(100);
  });

  it('T-67: a changed setting is saved straight away, without Save Settings', async () => {
    mock.chrome.runtime.sendMessage.mockClear();
    const box = document.getElementById('autoScreenshot');
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(50);
    const saves = mock.chrome.runtime.sendMessage.mock.calls.map(([m]) => m).filter((m) => m?.action === 'saveSettings');
    expect(saves).toHaveLength(1);
    expect(saves[0].settings.autoScreenshot).toBe(box.checked);
  });

  it('T-67: an out-of-range interval is not saved', async () => {
    mock.chrome.runtime.sendMessage.mockClear();
    const input = document.getElementById('screenshotSeconds');
    const before = input.value;
    input.value = '99';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(50);
    expect(mock.chrome.runtime.sendMessage.mock.calls.some(([m]) => m?.action === 'saveSettings')).toBe(false);
    expect(document.getElementById('message').textContent).toMatch(/between 1-60/);
    input.value = before;
  });

  it('T-57: the manifest declares webRequest as a regular permission', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'manifest.json'), 'utf8'));
    expect(manifest.permissions).toContain('webRequest');
    expect(manifest.optional_permissions || []).not.toContain('webRequest');
  });

  it('T-04: a storageFull message is shown as an error', async () => {
    const listener = mock.listeners.onMessage.at(-1);
    listener({ action: 'storageFull' }, { id: mock.chrome.runtime.id }, () => {});
    await tick(50);
    const msg = document.getElementById('message');
    expect(msg.textContent).toMatch(/storage is full/i);
    expect(msg.className).toMatch(/error/);
  });

  it('T-70: the round controls show only the buttons that apply, with "1 step" / "2 screenshots"', async () => {
    const reply = mock.state.runtimeReply;
    const ids = ['startBtn', 'pauseBtn', 'resumeBtn', 'stopBtn', 'screenshotBtn'];
    const shown = () => ids.filter((id) => !document.getElementById(id).hidden);
    const label = (id) => document.getElementById(id).parentElement.querySelector('.stat-label').textContent;
    let state = 'idle';
    mock.state.runtimeReply = (msg) => {
      if (msg?.action === 'getState') {
        return { state, session: state === 'idle' ? null : { sessionId: 'live-2', startTime: Date.now() }, stepCount: 1, screenshotCount: 2 };
      }
      if (msg?.action === 'getSessionSteps') return { success: true, steps: [] };
      return reply(msg);
    };
    const refresh = async () => { mock.listeners.onMessage.at(-1)({ action: 'storageFull' }, { id: mock.chrome.runtime.id }, () => {}); await tick(80); };
    try {
      await refresh();
      expect(shown()).toEqual(['startBtn']);
      expect(document.getElementById('stopBtn').disabled).toBe(true);

      state = 'recording';
      await refresh();
      expect(shown()).toEqual(['pauseBtn', 'stopBtn', 'screenshotBtn']);
      expect(document.getElementById('stopBtn').disabled).toBe(false);
      expect(label('stepCount')).toBe('step');
      expect(label('screenshotCount')).toBe('screenshots');

      state = 'paused';
      await refresh();
      expect(shown()).toEqual(['resumeBtn', 'stopBtn', 'screenshotBtn']);
      expect(document.getElementById('screenshotBtn').disabled).toBe(true);

      state = 'idle';
      await refresh();
      expect(shown()).toEqual(['startBtn']);
    } finally {
      mock.state.runtimeReply = reply;
    }
  });

  it('T-70: Word, PDF and Spreadsheet are up front; Markdown and JSON sit under More formats', () => {
    const tiles = [...document.querySelectorAll('.format-tiles input[name="format"]')].map((r) => r.value);
    expect(tiles).toEqual(['docx', 'pdf', 'csv']);
    const more = document.getElementById('moreFormats');
    expect([...more.querySelectorAll('input[name="format"]')].map((r) => r.value)).toEqual(['markdown', 'json']);
    expect(more.open).toBe(false); // the saved format is Word, so it stays closed
  });

  it('T-41: section headings are h2 under the h1', () => {
    expect(document.querySelectorAll('h1').length).toBe(1);
    expect(document.querySelectorAll('h3').length).toBe(0);
    expect(document.querySelectorAll('h2').length).toBeGreaterThan(5);
  });

  it('T-69: Live Steps shows during a recording, without selectors, and is not rebuilt when nothing changed', async () => {
    const reply = mock.state.runtimeReply;
    const steps = Array.from({ length: 6 }, (_, i) => ({
      id: `s${i}`, sequence: i + 1, action: 'type', fieldName: `Field ${i + 1}`, value: `v${i}`, selector: { css: `#field-${i}` }
    }));
    let state = 'recording';
    mock.state.runtimeReply = (msg) => {
      if (msg?.action === 'getState') return { state, session: state === 'idle' ? null : { sessionId: 'live-1', startTime: Date.now() }, stepCount: 6 };
      if (msg?.action === 'getSessionSteps') return { success: true, steps };
      return reply(msg);
    };
    // storageFull is one of the paths that re-reads the recording state
    const refresh = async () => { mock.listeners.onMessage.at(-1)({ action: 'storageFull' }, { id: mock.chrome.runtime.id }, () => {}); await tick(80); };
    try {
      await refresh();
      const viewer = document.getElementById('liveStepsViewer');
      const list = document.getElementById('liveStepsList');
      expect(viewer.style.display).toBe('block');
      expect(list.querySelectorAll('.step-item')).toHaveLength(6);
      expect(list.textContent).not.toMatch(/Selector|#field-/);

      const first = list.querySelector('.step-item');
      await refresh(); // same steps: the list (and its scroll position) is left alone
      expect(list.querySelector('.step-item')).toBe(first);

      state = 'idle';
      await refresh();
      expect(viewer.style.display).toBe('none');
    } finally {
      mock.state.runtimeReply = reply;
    }
  });
});
