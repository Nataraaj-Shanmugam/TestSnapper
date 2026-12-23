/**
 * Locator capture (1.1.11) in the service worker: locators are stored only
 * while the setting is on, validated, and anything the PII backstop would
 * change is dropped. Backups never carry them.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createChromeMock } from '../helpers/chrome-mock.js';
import { installCompressionPolyfill } from '../helpers/compression-polyfill.js';
import { sanitizeLocators, locatorLines, describeLocator, confidenceStatus, anyStepHasLocators } from '../../src/core/locator-utils.js';
import { stripStepForBackup } from '../../src/core/backup-validator.js';
import { validateSettings } from '../../src/core/recorder-utils.js';
import { maskGenericPII } from '../../src/core/privacy-utils.js';

const TAB = 7;
let mock;

async function loadBackground() {
  vi.resetModules();
  mock = createChromeMock();
  vi.stubGlobal('chrome', mock.chrome);
  await import('../../src/background/background.js');
}
const send = (message) => mock.dispatchMessage(message);
const fromContent = (message) => mock.dispatchMessage(message, mock.fromTab(TAB));

async function start(captureLocators) {
  const { settings } = await send({ action: 'getSettings' });
  await send({ action: 'saveSettings', settings: { ...settings, captureLocators } });
  const reply = await send({ action: 'startRecording', tabId: TAB, tabInfo: { url: 'https://app.test/', title: 'T', width: 1280, height: 800, tabId: TAB } });
  expect(reply?.success, reply?.error).toBe(true);
  return reply.sessionId;
}

const item = (over = {}) => ({
  type: 'ID', value: 'email', confidence: 92, status: 'verified', matches: 1, flags: [],
  selenium: 'By.id("email")', playwright: "page.locator('#email')", ...over
});
const locators = (items = [item()], over = {}) => ({
  v: 1, checkedAt: 'click', status: 'verified', confidence: 92, frame: null, shadow: [], seleniumContext: null, items, ...over
});
const step = (extra = {}) => ({ action: 'click', fieldName: 'Email', url: 'https://app.test/', value: null, targetLabel: 'Email', ...extra });

beforeAll(() => installCompressionPolyfill());
beforeEach(async () => { await loadBackground(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('worker — storing locators', () => {
  it('keeps locators while Capture locators is on', async () => {
    const sessionId = await start(true);
    await fromContent({ action: 'addStep', stepData: step({ locators: locators() }) });
    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect(steps[0].locators.items[0]).toMatchObject({ type: 'ID', value: 'email', confidence: 92, status: 'verified' });
  });

  it('drops locators when the setting is off, even if a step sends them', async () => {
    const sessionId = await start(false);
    await fromContent({ action: 'addStep', stepData: step({ locators: locators() }) });
    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect('locators' in steps[0]).toBe(false);
  });

  it('drops a locator whose text holds an email, keeps the rest', async () => {
    const sessionId = await start(true);
    const leaky = item({ type: 'Link text', value: 'jane.doe@acme.com', confidence: 80,
      selenium: 'By.linkText("jane.doe@acme.com")', playwright: "page.getByRole('link', { name: 'jane.doe@acme.com', exact: true })" });
    await fromContent({ action: 'addStep', stepData: step({ locators: locators([leaky, item({ confidence: 70 })]) }) });
    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect(JSON.stringify(steps[0].locators)).not.toContain('jane.doe');
    expect(steps[0].locators.items).toHaveLength(1);
    expect(steps[0].locators.confidence).toBe(70);
  });

  it('a malformed locators object is dropped without losing the step', async () => {
    const sessionId = await start(true);
    await fromContent({ action: 'addStep', stepData: step({ locators: { items: 'nope' } }) });
    const { steps } = await send({ action: 'getSessionSteps', sessionId });
    expect(steps).toHaveLength(1);
    expect('locators' in steps[0]).toBe(false);
  });
});

describe('locator-utils', () => {
  it('sanitizeLocators recomputes labels, sorts, caps and rejects unknown types', () => {
    const out = sanitizeLocators(locators([
      item({ confidence: 40, status: 'verified' }),
      item({ type: 'Bogus' }),
      item({ type: 'CSS', value: '#a', confidence: 95, selenium: 'By.cssSelector("#a")', playwright: "page.locator('#a')" }),
      item({ type: 'XPath', value: '//a', confidence: 150, flags: ['ok', 'BAD FLAG <x>'], selenium: 'By.xpath("//a")', playwright: "page.locator('xpath=//a')" }),
    ]));
    expect(out.items.map((i) => [i.type, i.confidence, i.status])).toEqual([
      ['XPath', 100, 'verified'], ['CSS', 95, 'verified'], ['ID', 40, 'weak']
    ]);
    expect(out.items[0].flags).toEqual(['ok']);
    expect(out.status).toBe('verified');
  });

  it('sanitizeLocators keeps an empty capture as status none', () => {
    const out = sanitizeLocators(locators([], { status: 'none', confidence: 0 }));
    expect(out).toMatchObject({ status: 'none', confidence: 0, items: [] });
  });

  it('a shadow host the backstop would mask drops the whole object', () => {
    expect(sanitizeLocators(locators([item()], { shadow: ['user-card[title="bob@x.com"]'] }), maskGenericPII)).toBe(null);
  });

  it('labels and lines read the same everywhere', () => {
    expect(confidenceStatus(70)).toBe('verified');
    expect(confidenceStatus(69)).toBe('weak');
    expect(describeLocator(item())).toBe('ID: email (92%, Verified)');
    expect(locatorLines(locators([item(), item({ type: 'CSS', value: '#email', confidence: 60 })], { frame: 'iframe#pay' })))
      .toEqual(['Locator: ID: email (92%, Verified)', 'Inside frame iframe#pay', 'Alternative: CSS: #email (60%, Weak)']);
    expect(locatorLines(locators([], { status: 'none' }))).toEqual(['Locator: none found (None)']);
    expect(anyStepHasLocators([{}, { locators: locators() }])).toBe(true);
    expect(anyStepHasLocators([{}, {}])).toBe(false);
  });
});

describe('settings and backups', () => {
  it('Capture locators is off by default and validated as a boolean', async () => {
    const { settings } = await send({ action: 'getSettings' });
    expect(settings.captureLocators).toBe(false);
    expect(validateSettings({ captureLocators: 'yes' }, { captureLocators: false }).captureLocators).toBe(true);
    expect(validateSettings({}, { captureLocators: false }).captureLocators).toBe(false);
  });

  it('backups never carry locators', () => {
    const out = stripStepForBackup(step({ selector: { css: '#x' }, locators: locators() }));
    expect('locators' in out).toBe(false);
    expect('selector' in out).toBe(false);
    expect(out.fieldName).toBe('Email');
  });
});
