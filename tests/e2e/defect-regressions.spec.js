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
const fs = require('fs');
const path = require('path');
const { browserMode } = require('./launch-options');

const EXTENSION_PATH = path.join(__dirname, '../../dist');
const TEST_ORIGIN = 'http://testsnapper-e2e.test';

let context;
let extensionId;

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext('', {
    ...browserMode,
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
 * Serve `body` at a routed path (on `origin`, the test origin by default),
 * start recording on it, run `interact`, stop, and return the recorded steps
 * in sequence order.
 */
async function record(pathname, body, interact, { settings, origin = TEST_ORIGIN } = {}) {
  await context.route(`${origin}${pathname}`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: `<html><body>${body}</body></html>` }));

  const target = await context.newPage();
  await target.goto(`${origin}${pathname}`);
  await target.waitForLoadState();
  await target.waitForTimeout(400);

  const ctl = await extensionPage();
  const tabId = await ctl.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === url)?.id ?? null;
  }, `${origin}${pathname}`);
  expect(tabId, 'target tab should be found').not.toBeNull();

  // Optional settings for this recording; the previous ones are restored after.
  const previousSettings = settings ? (await send(ctl, { action: 'getSettings' })).settings : null;
  if (settings) await send(ctl, { action: 'saveSettings', settings: { ...previousSettings, ...settings } });

  const started = await send(ctl, {
    action: 'startRecording',
    tabId,
    tabInfo: { url: `${origin}${pathname}`, title: pathname, width: 1280, height: 800, tabId },
  });
  expect(started?.success, `startRecording failed: ${started?.error}`).toBe(true);
  const sessionId = started.sessionId;

  await target.bringToFront();
  await interact(target, { ctl, tabId, sessionId });

  // Stop through the background so the review tab it opens can be closed.
  const reviewOpened = context.waitForEvent('page', { timeout: 8_000 }).catch(() => null);
  const stopped = await send(ctl, { action: 'stopRecording', tabId });
  expect(stopped?.success, `stopRecording failed: ${stopped?.error}`).toBe(true);
  const review = await reviewOpened;

  const res = await send(ctl, { action: 'getSessionSteps', sessionId });
  if (previousSettings) await send(ctl, { action: 'saveSettings', settings: previousSettings });
  await review?.close().catch(() => {});
  await ctl.close().catch(() => {});
  await target.close().catch(() => {});
  const steps = res?.steps || [];
  steps.sessionId = sessionId; // for tests that open the review page afterwards
  return steps;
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

test('T-50: Enter inside a <form> is "Press Enter" — no phantom button click, no extra submit step', async () => {
  const steps = await record(
    '/enter-form',
    '<form onsubmit="event.preventDefault()"><label for="f">City</label><input id="f" name="city">' +
    '<input type="submit" id="go" value="Go"></form>',
    async (page) => {
      await page.locator('#f').fill('Leeds');
      await page.locator('#f').press('Enter');
      await page.waitForTimeout(1_200);
    }
  );
  const actions = steps.map((s) => `${s.action}:${s.value || ''}`);
  const typed = steps.findIndex((s) => s.action === 'type' && s.value === 'Leeds');
  const enter = steps.findIndex((s) => s.action === 'keypress' && s.value === 'Enter');
  expect(typed, `type step — got ${actions}`).toBeGreaterThanOrEqual(0);
  expect(enter, `Enter step after the text — got ${actions}`).toBeGreaterThan(typed);
  expect(steps.some((s) => s.action === 'click'), `no click on the submit button — got ${actions}`).toBe(false);
  expect(steps.some((s) => s.action === 'submit'), `no separate submit step — got ${actions}`).toBe(false);
  expect(steps.filter((s) => s.action === 'type'), `text recorded once — got ${actions}`).toHaveLength(1);
});

test('T-50: Enter that navigates straight after typing keeps both steps, once each', async () => {
  await context.route(`${TEST_ORIGIN}/results*`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Results</body></html>' }));
  const steps = await record(
    '/enter-nav',
    '<label for="q">Search</label><input id="q">' +
    `<script>q.addEventListener('keydown', e => { if (e.key === 'Enter') location.href = '${TEST_ORIGIN}/results?q=' + q.value; });</script>`,
    async (page) => {
      await page.locator('#q').pressSequentially('tablet', { delay: 30 });
      await page.locator('#q').press('Enter');
      await page.waitForTimeout(2_000);
    }
  );
  const actions = steps.map((s) => `${s.action}:${s.value || ''}`);
  expect(steps.filter((s) => s.action === 'type' && s.value === 'tablet'), `got ${actions}`).toHaveLength(1);
  expect(steps.some((s) => s.action === 'keypress' && s.value === 'Enter'), `got ${actions}`).toBe(true);
});

test('T-74: a <textarea> search box (Google, Bing) keeps the query and the Enter, though the page leaves at once', async () => {
  await context.route(`${TEST_ORIGIN}/results*`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Results</body></html>' }));
  const steps = await record(
    '/textarea-search',
    // Like Google's: a one-line combobox textarea whose own script runs the search on Enter
    '<form action="/results"><textarea id="q" name="q" rows="1" role="combobox" aria-label="Search"></textarea></form>' +
    `<script>q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); location.href = '${TEST_ORIGIN}/results?q=' + q.value; } });</script>`,
    async (page) => {
      await page.locator('#q').pressSequentially('blue suede shoes', { delay: 25 });
      await page.locator('#q').press('Enter'); // at once, before the 800 ms commit
      await page.waitForTimeout(2_000);
    }
  );
  const seq = steps.filter((s) => s.action !== 'navigate').map((s) => `${s.action}:${s.fieldName}:${s.value}`);
  expect(seq).toEqual(['type:Search:blue suede shoes', 'keypress:Search:Enter']);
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

test('Stop while the field-name prompt is open keeps the step as "Unnamed field"', async () => {
  const steps = await record(
    '/stop-during-prompt',
    '<input>',
    async (page) => {
      await page.locator('input').fill('pending');
      // Wait until the prompt is on screen, then stop WITHOUT answering it.
      // Before the fix the stop cleared the session first and the step that
      // was waiting on the prompt was dropped ("No active session").
      await page.getByRole('button', { name: 'Name later' }).waitFor({ state: 'visible', timeout: 5_000 });
    }
  );

  const typed = steps.find((s) => s.action === 'type' && s.value === 'pending');
  expect(typed, `the prompted step survives Stop — got ${JSON.stringify(steps.map((s) => [s.action, s.value]))}`).toBeTruthy();
  expect(typed.fieldName).toBe('Unnamed field');
});

// A step queued behind an open prompt is covered in tests/content/content.test.js:
// real typing can't leave two fields pending at once (moving to the second
// commits the first), and T-25 ignores page-dispatched input events.

test('A button after label/input pairs is named by its own text', async () => {
  const steps = await record(
    '/button-naming',
    '<form onsubmit="event.preventDefault()">' +
      '<label for="u">Username</label><input id="u" name="username">' +
      '<label for="p">Password</label><input id="p" name="password" type="password">' +
      '<button type="submit">Sign in</button></form>',
    async (page) => {
      await page.locator('#u').fill('qa_lead');
      await page.locator('#p').fill('hunter22');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.waitForTimeout(900);
    }
  );

  const got = JSON.stringify(steps.map((s) => [s.action, s.fieldName]));
  const click = steps.find((s) => s.action === 'click');
  // The button's own text, as written — not "Password", the label before it.
  expect(click?.fieldName, `click step — got ${got}`).toBe('Sign in');
  // T-50: the click already records the submission; no separate submit step.
  expect(steps.some((s) => s.action === 'submit'), `no submit step — got ${got}`).toBe(false);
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
  expect(clicks).toEqual(['Real button']);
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

/** Colour of the stored screenshot for `stepId` at page coordinates (x, y). */
async function screenshotPixel(ctl, sessionId, stepId, x, y) {
  return ctl.evaluate(async ({ sessionId, stepId, x, y }) => {
    const all = await chrome.storage.local.get(null);
    const asset = Object.entries(all).find(([k, v]) => k.startsWith(`testsnapper_asset_${sessionId}_`) && v.stepId === stepId)?.[1];
    if (!asset) return null;
    const img = new Image();
    img.src = asset.dataUrl;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3);
  }, { sessionId, stepId, x, y });
}

test('E-4: sensitive fields are covered in screenshots, and the covers are removed afterwards', async () => {
  let pixels;
  let leftover;
  await record(
    '/cover-fields',
    `<div style="padding:40px;background:#fff">
       <label for="pw">Password</label><input id="pw" type="password" style="width:300px;height:40px;background:#fff;border:1px solid #ccc">
       <label for="note">Note</label><input id="note" style="width:300px;height:40px;background:#fff;border:1px solid #ccc">
     </div>`,
    async (page, { ctl, tabId, sessionId }) => {
      await page.locator('#pw').fill('hunter22');
      await page.locator('#note').fill('visible text');
      await page.locator('#note').focus(); // a focused password field would skip the capture (T-03)
      await page.waitForTimeout(900);
      const shot = await send(ctl, { action: 'captureScreenshot', tabId });
      expect(shot?.success, shot?.error).toBe(true);
      await page.bringToFront();
      const pw = await page.locator('#pw').boundingBox();
      const note = await page.locator('#note').boundingBox();
      pixels = {
        password: await screenshotPixel(ctl, sessionId, shot.stepId, pw.x + pw.width / 2, pw.y + 8),
        note: await screenshotPixel(ctl, sessionId, shot.stepId, note.x + note.width - 6, note.y + note.height / 2),
      };
      leftover = await page.evaluate(() => [...document.documentElement.children].filter((el) => /Hidden by TestSnapper|•••/.test(el.textContent || '')).length);
    }
  );
  expect(pixels.password, 'password field is covered (#1f2937)').toEqual([31, 41, 55]);
  expect(pixels.note, 'an ordinary field is not covered').toEqual([255, 255, 255]);
  expect(leftover, 'covers are removed after the capture').toBe(0);
});

test('E-5: Escape, right-click and drag-and-drop are recorded', async () => {
  const steps = await record(
    '/more-capture',
    `<div id="card" draggable="true" style="width:120px;height:40px;background:#ddd">Task A</div>
     <div id="lane" aria-label="Done column" style="width:200px;height:120px;margin-top:20px;background:#eef"
          ondragover="event.preventDefault()" ondrop="event.preventDefault()"></div>
     <button id="menu" type="button" style="margin-top:20px">Row actions</button>`,
    async (page) => {
      await page.keyboard.press('Escape');
      await page.click('#menu', { button: 'right' });
      await page.keyboard.press('Escape'); // close the native context menu
      await page.dragAndDrop('#card', '#lane');
      await page.waitForTimeout(800);
    }
  );
  const summary = steps.map((s) => [s.action, s.fieldName, s.value]);
  expect(summary).toContainEqual(['keypress', 'Page', 'Escape']);
  expect(summary).toContainEqual(['rightclick', 'Row actions', null]);
  expect(steps.find((s) => s.action === 'drag'), JSON.stringify(summary)).toMatchObject({ fieldName: 'Task A', value: 'Done column' });
});

test('E-6: with "Ask for missing field names" off, no prompt appears and the step waits for a name', async () => {
  const steps = await record(
    '/no-prompt',
    '<input>',
    async (page) => {
      await page.locator('input').fill('blue');
      await page.waitForTimeout(1_500);
      expect(await page.getByRole('dialog').count(), 'no naming prompt').toBe(0);
    },
    { settings: { askFieldNames: false } }
  );
  expect(steps.find((s) => s.action === 'type')).toMatchObject({ value: 'blue', fieldName: 'Unnamed field', needsName: true });
});

test('E-7: names and addresses are masked only when the option is on', async () => {
  const body = `<label for="n">Full name</label><input id="n" autocomplete="name">
                <label for="a">Street address</label><input id="a">`;
  const type = async (page) => {
    await page.locator('#n').fill('Jordan Avery');
    await page.locator('#a').fill('12 High Street');
    await page.locator('#n').focus();
    await page.waitForTimeout(1_200);
  };
  const plain = await record('/personal-off', body, type);
  expect(plain.filter((s) => s.action === 'type').map((s) => s.value)).toEqual(['Jordan Avery', '12 High Street']);

  const masked = await record('/personal-on', body, type, { settings: { maskPersonalData: true } });
  expect(masked.filter((s) => s.action === 'type').map((s) => s.value)).toEqual(['••••••••', '••••••••']);
});

test('E-4: "Hide an area" burns a box into the stored screenshot', async () => {
  let stepId;
  const steps = await record(
    '/redact-tool',
    '<div style="height:600px;background:#fff"><h1 style="margin:0;padding:40px">Account 12-3456-7890</h1></div>',
    async (page, { ctl, tabId }) => {
      await page.waitForTimeout(600);
      const shot = await send(ctl, { action: 'captureScreenshot', tabId });
      expect(shot?.success, shot?.error).toBe(true);
      stepId = shot.stepId;
    }
  );

  const review = await context.newPage();
  await review.setViewportSize({ width: 1280, height: 900 });
  await review.goto(`chrome-extension://${extensionId}/src/ui/review/review-standalone.html?sessionId=${steps.sessionId}`);
  await review.locator(`.step-thumb[data-step-id="${stepId}"]`).click();
  await review.click('#redactStartBtn');
  const layer = await review.locator('#redactLayer').boundingBox();
  // A box over the top-left quarter of the image.
  await review.mouse.move(layer.x + 5, layer.y + 5);
  await review.mouse.down();
  await review.mouse.move(layer.x + layer.width / 2, layer.y + layer.height / 2, { steps: 5 });
  await review.mouse.up();
  await review.click('#redactSaveBtn');
  await expect(review.locator('#message')).toContainText('hidden areas blacked out');

  const ctl = await extensionPage();
  const pixel = await screenshotPixel(ctl, steps.sessionId, stepId, 60, 60);
  expect(pixel, 'the box is in the stored image').toEqual([17, 24, 39]);
  await ctl.close();
  await review.close();
});

test('T-66: the panel\'s Screenshot button leaves an open dropdown as it is', async () => {
  let pageState;
  const steps = await record(
    '/dropdown-shot',
    // A searchable dropdown that, like React-Select, clears unconfirmed text
    // when it loses focus, and a menu that closes on any outside mousedown.
    '<label for="combo">Country</label><input id="combo" autocomplete="off">' +
    '<ul id="list" hidden><li>Canada</li></ul>' +
    '<button id="menu-btn" type="button">Size</button><ul id="menu" hidden><li>Large</li></ul>' +
    '<script>' +
    'combo.addEventListener("input", () => { list.hidden = !combo.value; });' +
    'combo.addEventListener("blur", () => { combo.value = ""; list.hidden = true; });' +
    'document.addEventListener("mousedown", e => { if (e.target !== menuBtn()) menu.hidden = true; }, true);' +
    'function menuBtn() { return document.getElementById("menu-btn"); }' +
    '</script>',
    async (page) => {
      const shot = page.locator('#testsnapper-control-panel-container').locator('#btn-screenshot');
      await shot.waitFor({ timeout: 5_000 });
      await page.locator('#combo').click();
      await page.keyboard.type('Can', { delay: 30 });
      await shot.click();
      await page.waitForTimeout(1_500);
      pageState = await page.evaluate(() => ({
        text: document.getElementById('combo').value,
        listOpen: !document.getElementById('list').hidden,
        focused: document.activeElement && document.activeElement.id
      }));
      await page.locator('#menu-btn').click();
      await page.evaluate(() => { document.getElementById('menu').hidden = false; });
      await shot.click();
      await page.waitForTimeout(1_500);
      pageState.menuOpen = await page.evaluate(() => !document.getElementById('menu').hidden);
    }
  );
  expect(pageState, 'typed text, open list and focus survive the click').toMatchObject({ text: 'Can', listOpen: true, focused: 'combo' });
  expect(pageState.menuOpen, 'an open menu stays open').toBe(true);
  expect(steps.filter((s) => s.action === 'screenshot'), 'both screenshots were taken').toHaveLength(2);
  expect(steps.some((s) => s.action === 'click' && /screenshot/i.test(s.fieldName || '')), 'the panel click is not a step').toBe(false);
});

// T-57: API calls, in real Chromium. The endpoints are a real local server
// (not a routed fake) so the requests go through Chrome's network stack, where
// webRequest sees them. Only this server's calls are asserted: other software
// (antivirus scripts injected into pages) can add XHRs of its own.
async function withApiServer(run) {
  const http = require('http');
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    const code = p === '/api/fail' ? 500 : p === '/api/missing' ? 404 : 200;
    res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try { return await run(`http://127.0.0.1:${server.address().port}`); }
  finally { server.close(); }
}

// Served from the API server's own origin: Chrome blocks a public page (the
// routed test origin) from calling 127.0.0.1.
const apiPage = () =>
  `<button id="go">Load</button><pre id="out"></pre><script>
    go.onclick = async () => {
      for (const u of ['/api/ok', '/api/fail?token=s3cret', '/api/missing']) {
        const r = await fetch(u); out.textContent += r.status + ' ';
      }
      // No server on port 9: a network error, reported without a status
      fetch('http://127.0.0.1:9/api/down').catch(() => { out.textContent += 'down'; });
    };
  </script>`;

async function recordApiCalls(base, settings) {
  const steps = await record(`/api-calls-${Date.now()}`, apiPage(), async (page) => {
    await page.locator('#go').click();
    await expect(page.locator('#out')).toContainText('down', { timeout: 10_000 });
    await page.waitForTimeout(800);
  }, { settings: { captureApiCalls: true, ...settings }, origin: base });
  return steps.filter((s) => s.action === 'apicall' && (s.url.startsWith(base) || s.url.includes('127.0.0.1:9')));
}

test('T-57: API calls are recorded as soon as capture is on (no browser restart)', async () => {
  await withApiServer(async (base) => {
    const calls = await recordApiCalls(base, { captureAllCalls: true, captureFailedCalls: false });
    expect(calls.map((s) => s.apiStatus), `got ${JSON.stringify(calls.map((s) => s.description))}`)
      .toEqual([200, 500, 404, 'failed']);
    expect(calls[1].description).toBe(`GET ${base}/api/fail → 500`);
    expect(calls[1].url, 'tokens are stripped from the stored URL').not.toContain('s3cret');
  });
});

test('T-57: "Failed requests only" keeps 4xx/5xx and network errors, not the 200', async () => {
  await withApiServer(async (base) => {
    const calls = await recordApiCalls(base, { captureAllCalls: false, captureFailedCalls: true });
    expect(calls.map((s) => s.apiStatus)).toEqual([500, 404, 'failed']);
  });
});

test('T-67: API capture ticked in the popup applies without pressing Save Settings', async () => {
  const popup = await extensionPage();
  const before = (await send(popup, { action: 'getSettings' })).settings;
  try {
    await popup.locator('#tab-settings').click();
    await popup.locator('#captureApiCalls').check();
    await popup.locator('#captureAllCalls').check();
    // No Save Settings click: the change itself is saved
    await expect.poll(async () => (await send(popup, { action: 'getSettings' })).settings.captureApiCalls).toBe(true);
    await withApiServer(async (base) => {
      const steps = await record(`/api-no-save-${Date.now()}`, apiPage(), async (page) => {
        await page.locator('#go').click();
        await expect(page.locator('#out')).toContainText('down', { timeout: 10_000 });
        await page.waitForTimeout(800);
      }, { origin: base });
      const calls = steps.filter((s) => s.action === 'apicall' && s.url.startsWith(base));
      expect(calls.map((s) => s.apiStatus), `got ${JSON.stringify(calls.map((s) => s.description))}`).toEqual([200, 500, 404]);
    });
  } finally {
    await send(popup, { action: 'saveSettings', settings: before });
    await popup.close().catch(() => {});
  }
});

test('T-69: a popup opened mid-recording shows Live Steps, newest step in view, no selectors', async () => {
  let panel;
  const steps = await record(
    '/live-steps',
    // Stacked below the floating panel, which sits top centre
    '<div style="margin-top:140px"><p><label for="a">Full name</label><br><input id="a"></p>' +
    '<p><label for="b">City</label><br><input id="b"></p><p><label for="c">Notes</label><br><input id="c"></p>' +
    '<p><button id="go" type="button">Save</button></p></div>',
    async (page) => {
      for (const [sel, text] of [['#a', 'Jordan'], ['#b', 'Leeds'], ['#c', 'Smoke test']]) {
        await page.locator(sel).click();
        await page.keyboard.type(text, { delay: 20 });
      }
      await page.locator('#go').click();
      await page.waitForTimeout(1200);

      const pop = await context.newPage();
      await pop.goto(`chrome-extension://${extensionId}/src/ui/popup/popup.html`);
      await expect(pop.locator('#liveStepsViewer')).toBeVisible();
      await expect.poll(() => pop.locator('#liveStepsList .step-item').count()).toBe(5);
      panel = await pop.evaluate(() => {
        const list = document.getElementById('liveStepsList');
        return { text: list.textContent, scrollable: list.scrollHeight > list.clientHeight,
          atNewest: list.scrollTop + list.clientHeight >= list.scrollHeight - 2 };
      });
      await pop.close();
    }
  );
  expect(steps).toHaveLength(5);
  expect(panel.text, 'selectors are never shown').not.toMatch(/Selector/);
  expect(panel.scrollable && panel.atNewest, `the newest step is in view: ${JSON.stringify({ ...panel, text: undefined })}`).toBe(true);
});

// T-73 helpers. A save folder without the folder picker: FileSync keeps the folder's handle in
// IndexedDB, and an origin-private (OPFS) folder reports "granted" like a picked one, so the real
// FileSync code reads and writes it.
const FOLDER_DB = { name: 'testsnapper_filesync', store: 'handles' };
async function setSaveFolder(page) {
  await page.evaluate(async ({ name, store }) => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('.TestSnapper', { create: true });
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(folder, 'directoryHandle');
      tx.objectStore(store).put({ migrated: true, migratedAt: Date.now() }, 'migrationComplete');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, FOLDER_DB);
}
async function clearSaveFolder(page) {
  await page.evaluate(async ({ name, store }) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete('directoryHandle');
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
    db.close();
    await (await navigator.storage.getDirectory()).removeEntry('.TestSnapper', { recursive: true }).catch(() => {});
  }, FOLDER_DB);
}
/** A session's files in the save folder: its steps and the names in screenshots/, or null. `remove` deletes it. */
async function folderSession(page, sessionId, { remove = false } = {}) {
  return page.evaluate(async ({ id, remove }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('.TestSnapper');
    for await (const [name, dir] of root.entries()) {
      if (dir.kind !== 'directory') continue;
      const file = await dir.getFileHandle('session.json').catch(() => null);
      const data = file && JSON.parse(await (await file.getFile()).text());
      if (data?.session?.sessionId !== id) continue;
      if (remove) { await root.removeEntry(name, { recursive: true }); return null; }
      const screenshots = [];
      const shotsDir = await dir.getDirectoryHandle('screenshots').catch(() => null);
      if (shotsDir) for await (const [shotName] of shotsDir.entries()) screenshots.push(shotName);
      return { steps: data.steps, screenshots };
    }
    return null;
  }, { id: sessionId, remove });
}

test('T-73: with a save folder, a backup keeps the screenshots and a restore puts them back', async () => {
  const setup = await extensionPage();
  await setSaveFolder(setup);
  await setup.close();
  try {
    const steps = await record('/folder-backup', '<p><label for="q">Search</label><input id="q"></p>', async (page) => {
      await page.locator('#q').click();
      await page.keyboard.type('folder check', { delay: 20 });
      await page.waitForTimeout(900);
      await page.locator('#btn-screenshot').click(); // the floating panel's Screenshot button
      await page.waitForTimeout(1500);
    });
    const shot = steps.find((s) => s.action === 'screenshot');
    expect(shot, 'a manual screenshot step was recorded').toBeTruthy();
    const { sessionId } = steps;
    const shotFile = async (page) => (await folderSession(page, sessionId))?.steps.find((s) => s.id === shot.id)?.screenshotFile;
    const restore = async (page, file) => {
      await page.evaluate(() => { document.querySelector('#message').textContent = ''; });
      await page.setInputFiles('#restoreFileInput', file);
      await expect(page.locator('#message')).toContainText('Restored');
    };

    const pop = await extensionPage(); // opening the popup moves the recording into the folder
    pop.on('dialog', (dialog) => dialog.accept());
    try {
      await expect.poll(() => shotFile(pop), { timeout: 10_000 }).toBeTruthy();

      // The backup carries the screenshot itself, not the folder's file name
      await pop.click('#tab-settings');
      const [download] = await Promise.all([pop.waitForEvent('download'), pop.click('#backupAllBtn')]);
      const backupPath = test.info().outputPath('folder-backup.json');
      await download.saveAs(backupPath);
      const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
      const saved = backup.sessions.find((s) => s.sessionId === sessionId);
      expect(saved.assets.map((a) => a.stepId)).toEqual([shot.id]);
      expect(saved.assets[0].dataUrl).toMatch(/^data:image\/(png|jpeg);base64,/);
      expect(saved.steps.some((s) => 'screenshotFile' in s)).toBe(false);

      // Restored into a folder that no longer has the session, the screenshot is written back
      await folderSession(pop, sessionId, { remove: true });
      await restore(pop, backupPath);
      expect(await shotFile(pop)).toBeTruthy();
      expect((await folderSession(pop, sessionId)).screenshots).toHaveLength(1);

      // A backup made before the fix (no screenshots) restored over the session keeps the one in the folder
      const oldPath = test.info().outputPath('old-folder-backup.json');
      fs.writeFileSync(oldPath, JSON.stringify({ ...backup, sessions: backup.sessions.map((s) => ({ ...s, assets: [] })) }));
      await restore(pop, oldPath);
      expect(await shotFile(pop)).toBeTruthy();
    } finally {
      await pop.close();
    }
  } finally {
    const cleanup = await extensionPage();
    await clearSaveFolder(cleanup);
    await cleanup.close();
  }
});

// Last in the file: it clears every session before restoring them.
test('T-72: Restore from backup brings the sessions back to the popup and the review page', async () => {
  const steps = await record('/restore', '<p><label for="q">Search</label><input id="q"></p>', async (page) => {
    await page.locator('#q').click();
    await page.keyboard.type('backup check', { delay: 20 });
    await page.waitForTimeout(900);
  });
  expect(steps.length).toBeGreaterThan(0);
  const { sessionId } = steps;
  const listed = (page) => page.locator(`#sessionDropdown option[value="${sessionId}"]`);

  const pop = await extensionPage();
  pop.on('dialog', (dialog) => dialog.accept()); // Clear all and Restore both ask first
  let backedUp;
  try {
    await pop.click('#tab-settings');
    const [download] = await Promise.all([pop.waitForEvent('download'), pop.click('#backupAllBtn')]);
    const backupPath = test.info().outputPath('backup.json');
    await download.saveAs(backupPath);
    backedUp = JSON.parse(fs.readFileSync(backupPath, 'utf8')).sessions.length;

    await pop.click('#tab-export');
    await expect(listed(pop)).toHaveCount(1);
    await pop.click('#clearAllBtn');
    await expect(listed(pop)).toHaveCount(0);

    await pop.click('#tab-settings');
    await pop.setInputFiles('#restoreFileInput', backupPath);
    await expect(pop.locator('#message')).toContainText(`Restored ${backedUp} session`);
    await pop.click('#tab-export');
    await expect(listed(pop)).toHaveCount(1);
    await expect(pop.locator('#sessionDropdown option:not([value=""])')).toHaveCount(backedUp);
  } finally {
    await pop.close();
  }

  const fresh = await extensionPage();
  await fresh.click('#tab-export');
  await expect(listed(fresh)).toHaveCount(1);
  await fresh.close();

  const review = await context.newPage();
  await review.goto(`chrome-extension://${extensionId}/src/ui/review/review-standalone.html?sessionId=${sessionId}`);
  await expect(review.locator('.step-card')).toHaveCount(steps.length);
  await review.close();
});
