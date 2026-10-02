/**
 * Regression tests for content-script defects fixed on fix/remaining-defects.
 *
 * These drive the real extension on a real page (via a routed test origin) and
 * read the recorded steps back from the background, so they assert on exact
 * actions, order and fields rather than on a rendered card count.
 *
 *   Q-1  Enter in a form-less input (a JS search box) was never recorded, and
 *        the 800ms input debounce would have recorded it BEFORE the typed text.
 *   F-4  "Skip" on the field-name prompt discarded the step itself.
 */
const { test, expect, chromium } = require('@playwright/test');
const path = require('path');

const EXTENSION_PATH = path.join(__dirname, '../../dist');
const TEST_ORIGIN = 'http://testsnapper-e2e.test';

let context;
let extensionId;

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  });
  let sw = context.serviceWorkers()[0];
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
  extensionId = new URL(sw.url()).hostname;
});

test.afterAll(async () => {
  await context?.close();
});

/** An extension page we can use to talk to the background. */
async function extensionPage() {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/ui/popup/popup.html`);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(600);
  return page;
}

function send(page, message) {
  return page.evaluate((m) => new Promise((resolve) => chrome.runtime.sendMessage(m, resolve)), message);
}

/**
 * Serve `body` at a routed path, start recording on it, run `interact`, stop,
 * and return the recorded steps in sequence order.
 */
async function record(pathname, body, interact) {
  await context.route(`${TEST_ORIGIN}${pathname}`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: `<html><body>${body}</body></html>` }));

  const target = await context.newPage();
  await target.goto(`${TEST_ORIGIN}${pathname}`);
  await target.waitForLoadState();
  await target.waitForTimeout(400);

  const ctl = await extensionPage();
  const tabId = await ctl.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === url)?.id ?? null;
  }, `${TEST_ORIGIN}${pathname}`);
  expect(tabId, 'target tab should be found').not.toBeNull();

  const started = await send(ctl, {
    action: 'startRecording',
    tabId,
    tabInfo: { url: `${TEST_ORIGIN}${pathname}`, title: pathname, width: 1280, height: 800, tabId },
  });
  expect(started?.success, `startRecording failed: ${started?.error}`).toBe(true);
  const sessionId = started.sessionId;

  await target.bringToFront();
  await interact(target);

  // Stop through the background so the review tab it opens can be closed.
  const reviewOpened = context.waitForEvent('page', { timeout: 8_000 }).catch(() => null);
  const stopped = await send(ctl, { action: 'stopRecording', tabId });
  expect(stopped?.success, `stopRecording failed: ${stopped?.error}`).toBe(true);
  const review = await reviewOpened;

  const res = await send(ctl, { action: 'getSessionSteps', sessionId });
  await review?.close().catch(() => {});
  await ctl.close().catch(() => {});
  await target.close().catch(() => {});
  return res?.steps || [];
}

test('Q-1: Enter in a form-less input is recorded, after the text it submits', async () => {
  const steps = await record(
    '/enter-search',
    '<label for="q">Search</label><input id="q" name="q" type="search">',
    async (page) => {
      const q = page.locator('#q');
      await q.click();
      await q.fill('shoes');
      // Press Enter well inside the 800ms input debounce: before the fix the
      // Enter step would have been sent first (or the text lost on navigation).
      await q.press('Enter');
      await page.waitForTimeout(1_200);
    }
  );

  const typed = steps.find((s) => s.action === 'type' && s.value === 'shoes');
  const enter = steps.find((s) => s.action === 'keypress' && s.value === 'Enter');
  expect(typed, `a type step with "shoes" — got ${JSON.stringify(steps.map((s) => s.action))}`).toBeTruthy();
  expect(enter, 'a keypress step for Enter').toBeTruthy();
  expect(typed.sequence).toBeLessThan(enter.sequence);
});

test('Q-1: Enter inside a <form> is left to the submit step (no duplicate keypress)', async () => {
  const steps = await record(
    '/enter-form',
    '<form onsubmit="event.preventDefault()"><label for="f">City</label><input id="f" name="city"></form>',
    async (page) => {
      await page.locator('#f').fill('Leeds');
      await page.locator('#f').press('Enter');
      await page.waitForTimeout(1_200);
    }
  );
  expect(steps.some((s) => s.action === 'keypress'), 'no keypress step inside a form').toBe(false);
  expect(steps.some((s) => s.action === 'submit'), 'the form submission is recorded').toBe(true);
});

test('F-4: "Name later" on the field-name prompt keeps the step', async () => {
  const steps = await record(
    '/unnamed-field',
    // No label, id, name, placeholder or nearby text: the resolver cannot name
    // this field, so the prompt appears.
    '<input>',
    async (page) => {
      await page.locator('input').fill('blue');
      const later = page.getByRole('button', { name: 'Name later' });
      await later.waitFor({ state: 'visible', timeout: 5_000 });
      await later.click();
      await page.waitForTimeout(800);
    }
  );

  const typed = steps.find((s) => s.action === 'type' && s.value === 'blue');
  expect(typed, `the typed step survives — got ${JSON.stringify(steps.map((s) => s.action))}`).toBeTruthy();
  expect(typed.fieldName).toBe('Unnamed field');
  expect(typed.needsName).toBe(true);
});

test('Stop right after typing keeps the text (pending input is flushed first)', async () => {
  const steps = await record(
    '/stop-while-typing',
    '<label for="note">Note</label><input id="note" name="note" type="text">',
    async (page) => {
      const note = page.locator('#note');
      await note.click();
      await note.fill('last words');
      // No wait: stop arrives well inside the 800ms input debounce, the way
      // the stop keyboard shortcut does. Before the fix the stop cleared the
      // debounce timer and the text was never recorded.
    }
  );

  const typed = steps.find((s) => s.action === 'type' && s.value === 'last words');
  expect(typed, `a type step with "last words" — got ${JSON.stringify(steps.map((s) => [s.action, s.value]))}`).toBeTruthy();
});

test('Q-2: deliberate repeated clicks are each recorded', async () => {
  const steps = await record(
    '/repeat-click',
    '<button id="add" type="button">Add item</button>',
    async (page) => {
      for (let i = 0; i < 3; i++) {
        await page.locator('#add').click();
        await page.waitForTimeout(700); // clearly deliberate, outside the double-fire window
      }
    }
  );

  const clicks = steps.filter((s) => s.action === 'click');
  expect(clicks.length, `three click steps — got ${JSON.stringify(steps.map((s) => s.action))}`).toBe(3);
});

test('T-03: a focused card field inside a payment iframe blocks the screenshot', async () => {
  const PAY_ORIGIN = 'http://pay.testsnapper-e2e.test';
  await context.route(`${PAY_ORIGIN}/frame`, (route) => route.fulfill({
    status: 200, contentType: 'text/html',
    body: '<html><body><label for="cc">Card number</label><input id="cc" autocomplete="cc-number"></body></html>',
  }));
  await context.route(`${TEST_ORIGIN}/checkout-iframe`, (route) => route.fulfill({
    status: 200, contentType: 'text/html',
    body: `<html><body><label for="note">Order note</label><input id="note">
           <iframe id="pay" src="${PAY_ORIGIN}/frame" width="400" height="120"></iframe></body></html>`,
  }));

  const target = await context.newPage();
  await target.goto(`${TEST_ORIGIN}/checkout-iframe`);
  await target.waitForLoadState();
  await target.waitForTimeout(600);

  const ctl = await extensionPage();
  const tabId = await ctl.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === url)?.id ?? null;
  }, `${TEST_ORIGIN}/checkout-iframe`);
  const started = await send(ctl, {
    action: 'startRecording', tabId,
    tabInfo: { url: `${TEST_ORIGIN}/checkout-iframe`, title: 'checkout', width: 1280, height: 800, tabId },
  });
  expect(started?.success, `startRecording failed: ${started?.error}`).toBe(true);

  try {
    await target.bringToFront();
    await target.frameLocator('#pay').locator('#cc').click();
    const blocked = await send(ctl, { action: 'captureScreenshot', tabId });
    expect(blocked?.success, 'screenshot must be skipped while the card field is focused').toBe(false);
    expect(blocked?.error).toBe('Sensitive field active');

    // And the guard must not over-block: with an ordinary field focused the
    // capture goes ahead. (The old first-reply check was a race between frames,
    // so this test guards the new rule rather than reproducing the old failure.)
    await target.bringToFront();
    await target.locator('#note').click();
    const allowed = await send(ctl, { action: 'captureScreenshot', tabId });
    expect(allowed?.success, `capture should succeed with a plain field focused: ${allowed?.error}`).toBe(true);
  } finally {
    const reviewOpened = context.waitForEvent('page', { timeout: 8_000 }).catch(() => null);
    await send(ctl, { action: 'stopRecording', tabId });
    (await reviewOpened)?.close().catch(() => {});
    await ctl.close().catch(() => {});
    await target.close().catch(() => {});
  }
});

test('T-05: a failed screenshot does not leave the floating panel hidden', async () => {
  await context.route(`${TEST_ORIGIN}/burst`, (route) => route.fulfill({
    status: 200, contentType: 'text/html', body: '<html><body><h1>Burst</h1></body></html>',
  }));
  const target = await context.newPage();
  await target.goto(`${TEST_ORIGIN}/burst`);
  await target.waitForLoadState();
  await target.waitForTimeout(400);

  const ctl = await extensionPage();
  const tabId = await ctl.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === url)?.id ?? null;
  }, `${TEST_ORIGIN}/burst`);
  const started = await send(ctl, {
    action: 'startRecording', tabId,
    tabInfo: { url: `${TEST_ORIGIN}/burst`, title: 'burst', width: 1280, height: 800, tabId },
  });
  expect(started?.success, `startRecording failed: ${started?.error}`).toBe(true);

  try {
    await target.bringToFront();
    await target.waitForSelector('#testsnapper-control-panel-container', { state: 'attached' });

    // Manual captures skip TestSnapper's own rate limit, so back-to-back ones
    // run into Chrome's limit of two captureVisibleTab calls per second and the
    // later ones throw. Sequential on purpose: the LAST capture has to be the
    // failing one, or a later success restores the panel and hides the bug.
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await send(ctl, { action: 'captureScreenshot', tabId }));
    expect(results[results.length - 1]?.success,
      `the last capture should hit Chrome's quota — got ${JSON.stringify(results.map((r) => r?.success))}`).toBe(false);

    await target.waitForTimeout(800);
    const display = await target.evaluate(() =>
      document.getElementById('testsnapper-control-panel-container')?.style.display);
    expect(display, 'panel must be visible again after the failed captures').not.toBe('none');
  } finally {
    const reviewOpened = context.waitForEvent('page', { timeout: 8_000 }).catch(() => null);
    await send(ctl, { action: 'stopRecording', tabId });
    (await reviewOpened)?.close().catch(() => {});
    await ctl.close().catch(() => {});
    await target.close().catch(() => {});
  }
});

test('T-17: the recorder is registered only while recording, and follows navigation', async () => {
  await context.route(`${TEST_ORIGIN}/nav-a`, (route) => route.fulfill({
    status: 200, contentType: 'text/html', body: `<html><body><a id="go" href="${TEST_ORIGIN}/nav-b">Next page</a></body></html>`,
  }));
  await context.route(`${TEST_ORIGIN}/nav-b`, (route) => route.fulfill({
    status: 200, contentType: 'text/html', body: '<html><body><button id="done" type="button">Finish</button></body></html>',
  }));

  const ctl = await extensionPage();
  const registered = () => ctl.evaluate(async () =>
    (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id));
  expect(await registered(), 'nothing registered while idle').toEqual([]);

  const target = await context.newPage();
  await target.goto(`${TEST_ORIGIN}/nav-a`);
  await target.waitForLoadState();
  const tabId = await ctl.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === url)?.id ?? null;
  }, `${TEST_ORIGIN}/nav-a`);
  const started = await send(ctl, {
    action: 'startRecording', tabId,
    tabInfo: { url: `${TEST_ORIGIN}/nav-a`, title: 'nav', width: 1280, height: 800, tabId },
  });
  expect(started?.success, `startRecording failed: ${started?.error}`).toBe(true);
  expect(await registered()).toEqual(['testsnapper-recorder']);

  await target.bringToFront();
  await target.click('#go');
  await target.waitForURL(`${TEST_ORIGIN}/nav-b`);
  await target.waitForTimeout(1_000);
  await target.click('#done');
  await target.waitForTimeout(800);

  const reviewOpened = context.waitForEvent('page', { timeout: 8_000 }).catch(() => null);
  const stopped = await send(ctl, { action: 'stopRecording', tabId });
  expect(stopped?.success).toBe(true);
  (await reviewOpened)?.close().catch(() => {});
  expect(await registered(), 'unregistered after Stop').toEqual([]);

  const res = await send(ctl, { action: 'getSessionSteps', sessionId: started.sessionId });
  const finish = (res?.steps || []).find((s) => s.action === 'click' && s.fieldName === 'Finish'); // T-46: visible text, not id
  expect(finish, `click on the second page recorded — got ${JSON.stringify((res?.steps || []).map((s) => [s.action, s.fieldName]))}`).toBeTruthy();

  await ctl.close().catch(() => {});
  await target.close().catch(() => {});
});

test('T-25: clicks dispatched by page script are not recorded', async () => {
  const steps = await record(
    '/synthetic-click',
    '<button id="real" type="button">Real button</button><button id="fake" type="button">Fake button</button>',
    async (page) => {
      await page.evaluate(() => document.getElementById('fake').click()); // untrusted
      await page.click('#real'); // trusted
      await page.waitForTimeout(700);
    }
  );
  const clicks = steps.filter((s) => s.action === 'click').map((s) => s.fieldName);
  expect(clicks).toEqual(['Real Button']);
});

test('T-22: typing a field name does not reach the page\'s keyboard shortcuts', async () => {
  const steps = await record(
    '/shortcut-page',
    // Unnamed field, so the prompt appears. (The page's shortcut listener is
    // added from the test: inline <script> text would give the field a name.)
    '<input>',
    async (page) => {
      await page.evaluate(() => {
        window.__pageKeys = 0;
        document.addEventListener('keydown', () => { window.__pageKeys++; });
      });
      await page.locator('input').first().fill('blue');
      const dialogInput = page.getByRole('dialog').getByRole('textbox');
      await dialogInput.waitFor({ state: 'visible', timeout: 5_000 });
      const before = await page.evaluate(() => window.__pageKeys);
      await dialogInput.pressSequentially('Colour');
      const after = await page.evaluate(() => window.__pageKeys);
      expect(after - before, 'keys typed into the prompt must not reach the page').toBe(0);
      await dialogInput.press('Enter');
      await page.waitForTimeout(800);
    }
  );
  const typed = steps.find((s) => s.action === 'type' && s.value === 'blue');
  expect(typed?.fieldName).toBe('Colour');
});

test('Settings survive a service-worker restart', async () => {
  const ctl = await extensionPage();
  const custom = { autoSave: false, smartDedup: false, captureOnNavigation: false, includeTimestamp: false, maxSessions: 50 };
  const saved = await send(ctl, { action: 'saveSettings', settings: { ...(await send(ctl, { action: 'getSettings' })).settings, ...custom } });
  expect(saved?.success, `saveSettings failed: ${saved?.error}`).toBe(true);

  // Stop the worker so the next message starts it cold and reloads settings
  // from storage. (Chrome does this by itself after ~30 s idle.)
  const cdp = await context.newCDPSession(ctl);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await ctl.waitForTimeout(500);

  const after = await send(ctl, { action: 'getSettings' });
  expect(after?.settings).toMatchObject(custom);

  // Put the defaults back for the tests that follow.
  await send(ctl, { action: 'saveSettings', settings: { ...after.settings, autoSave: true, smartDedup: true, captureOnNavigation: true, includeTimestamp: true, maxSessions: 25 } });
  await ctl.close().catch(() => {});
});
