/**
 * Comprehensive functionality tests for TestSnapper Chrome extension.
 *
 * Tests run against a real extension in a real Chromium browser — NO mocking.
 * All data lives in chrome.storage.local (buffer mode) since the
 * File System Access API folder picker requires a real user gesture.
 *
 * Coverage:
 *  - Popup tab navigation
 *  - Recording lifecycle (start → interact → stop → auto-open review)
 *  - Session appears in popup Export tab dropdown after recording
 *  - Review page: steps render, session name edit, step deletion, undo, filter
 *  - Export from review page (JSON) triggers download
 *  - Export from popup (JSON) triggers download
 *  - Settings save and persist across popup reopens
 *  - Session delete from popup removes session from dropdown
 */

const { test, expect, chromium } = require('@playwright/test');
const path = require('path');
const { browserMode } = require('./launch-options');

const EXTENSION_PATH = path.join(__dirname, '../../dist');

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function launchWithExtension() {
  const context = await chromium.launchPersistentContext('', {
    ...browserMode,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  });

  let extensionId = '';
  const existingSW = context.serviceWorkers();
  if (existingSW.length > 0) {
    extensionId = new URL(existingSW[0].url()).hostname;
  } else {
    try {
      const sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
      extensionId = new URL(sw.url()).hostname;
    } catch {
      const sws = context.serviceWorkers();
      if (sws.length > 0) extensionId = new URL(sws[0].url()).hostname;
    }
  }

  return { context, extensionId };
}

async function openPopup(context, extensionId) {
  const popupUrl = `chrome-extension://${extensionId}/src/ui/popup/popup.html`;
  const page = await context.newPage();
  await page.goto(popupUrl);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(800); // let init() finish
  return page;
}

async function openReviewPage(context, extensionId, sessionId) {
  const reviewUrl = `chrome-extension://${extensionId}/src/ui/review/review-standalone.html?sessionId=${sessionId}`;
  const page = await context.newPage();
  await page.goto(reviewUrl);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1_500); // let loadSession() finish
  return page;
}

/** Open the Export tab in the popup and return the page. */
async function openPopupExportTab(context, extensionId) {
  const popup = await openPopup(context, extensionId);
  await popup.locator('[data-tab="export"]').click();
  await popup.waitForTimeout(400);
  return popup;
}

// Unique test domain intercepted by Playwright so content scripts inject properly.
// data: and chrome-extension: URLs don't support content script injection.
const TEST_ORIGIN = 'http://testsnapper-e2e.test';

/** Serve a real HTML page at TEST_ORIGIN so content scripts can be injected. */
async function setupTestRoute(context, html) {
  await context.route(`${TEST_ORIGIN}/**`, route =>
    route.fulfill({ status: 200, contentType: 'text/html', body: html })
  );
}

/** Stop a recording a failed test left running, so the tests after it can start their own. */
async function stopIfRecording(context, extensionId) {
  const page = await openPopup(context, extensionId);
  const reviewOpened = context.waitForEvent('page', { timeout: 5_000 }).catch(() => null);
  const stopped = await page.evaluate(() =>
    new Promise(resolve => chrome.runtime.sendMessage({ action: 'stopRecording' }, resolve))).catch(() => null);
  if (stopped?.success) (await reviewOpened)?.close().catch(() => {});
  await page.close().catch(() => {});
}

/**
 * Record a quick session on a real HTTP URL (via route interception), then stop
 * it from a fresh popup. Start is sent with an explicit tabId so the background
 * records the target even though the popup here is a tab of its own.
 *
 * Every step is asserted (T-71): this helper used to return null when Start,
 * Stop or the review page failed, and the tests built on it then returned early
 * and passed without recording anything.
 *
 * Returns { sessionId, reviewPage }: the review page the background opens on
 * Stop, showing the recorded steps.
 */
async function recordSession(context, extensionId, label = 'Functionality Test') {
  // 1. Serve real HTML at intercepted URL so content scripts inject
  const html =
    `<html><body><h1>${label}</h1>` +
    '<form><input id="name" type="text" placeholder="Name" />' +
    '<input id="email" type="email" placeholder="Email" />' +
    '<button type="button" id="submit">Submit</button>' +
    '</form></body></html>';
  await setupTestRoute(context, html);

  const target = await context.newPage();
  await target.goto(`${TEST_ORIGIN}/record`);
  await target.waitForLoadState();
  await target.waitForTimeout(300); // let content scripts settle

  // 2. Start recording on the target tab
  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#startBtn')).toBeVisible();
  const targetTabId = await popup.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find(t => t.url === url)?.id ?? null;
  }, `${TEST_ORIGIN}/record`);
  expect(targetTabId, 'target tab should be found').not.toBeNull();

  const started = await popup.evaluate(({ tid, url }) => new Promise(resolve => {
    chrome.runtime.sendMessage({
      action: 'startRecording',
      tabId: tid,
      tabInfo: { url, title: 'E2E Test', width: 1280, height: 800, tabId: tid }
    }, resolve);
  }), { tid: targetTabId, url: `${TEST_ORIGIN}/record` });
  await popup.close().catch(() => {});
  expect(started?.success, `startRecording failed: ${started?.error}`).toBe(true);

  let reviewPage = null;
  try {
    // 3. Interact with target page (content script records these)
    await target.bringToFront();
    await target.locator('#name').click();
    await target.locator('#name').fill('Alice');
    await target.waitForTimeout(200);
    await target.locator('#email').click();
    await target.locator('#email').fill('alice@example.com');
    await target.waitForTimeout(200);
    await target.locator('#submit').click();
    await target.waitForTimeout(500);

    // 4. Stop from a fresh popup; the background then opens the review page
    const popup2 = await openPopup(context, extensionId);
    await expect(popup2.locator('#stopBtn')).toBeEnabled();
    const reviewOpened = context.waitForEvent('page', { timeout: 10_000 });
    await popup2.locator('#stopBtn').click();
    reviewPage = await reviewOpened;
    await popup2.close().catch(() => {});
  } finally {
    if (!reviewPage) await stopIfRecording(context, extensionId);
    await target.close().catch(() => {});
  }

  await reviewPage.waitForLoadState('domcontentloaded');
  const sessionId = new URL(reviewPage.url()).searchParams.get('sessionId');
  expect(sessionId, 'the review page is for the recorded session').toBe(started.sessionId);
  await expect(reviewPage.locator('#stepsContainer .step-card').first()).toBeVisible({ timeout: 10_000 });
  return { sessionId, reviewPage };
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared browser context
// ─────────────────────────────────────────────────────────────────────────────

let context;
let extensionId;

test.beforeAll(async () => {
  ({ context, extensionId } = await launchWithExtension());
});

test.afterAll(async () => {
  await context.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: Popup Tab Navigation
// ─────────────────────────────────────────────────────────────────────────────

test('popup has three tabs: Recording, Export, Settings', async () => {
  const popup = await openPopup(context, extensionId);

  await expect(popup.locator('[data-tab="recording"]')).toBeVisible();
  await expect(popup.locator('[data-tab="export"]')).toBeVisible();
  await expect(popup.locator('[data-tab="settings"]')).toBeVisible();

  await popup.close();
});

test('clicking Export tab shows session dropdown and export button', async () => {
  const popup = await openPopupExportTab(context, extensionId);

  await expect(popup.locator('#sessionDropdown')).toBeVisible();
  await expect(popup.locator('#exportBtn')).toBeVisible();
  await expect(popup.locator('#viewStepsBtn')).toBeVisible();
  await expect(popup.locator('#deleteSessionBtn')).toBeVisible();

  await popup.close();
});

test('clicking Settings tab shows settings controls', async () => {
  const popup = await openPopup(context, extensionId);
  await popup.locator('[data-tab="settings"]').click();
  await popup.waitForTimeout(300);

  await expect(popup.locator('#autoScreenshot')).toBeVisible();
  await expect(popup.locator('#maxSessions')).toBeVisible();
  await expect(popup.locator('#saveSettingsBtn')).toBeVisible();

  await popup.close();
});

test('export tab shows storage usage section', async () => {
  const popup = await openPopupExportTab(context, extensionId);

  // Either FS status or onboarding should be visible
  const fileSyncStatus = popup.locator('#fileSyncStatus');
  const onboarding = popup.locator('#storageOnboarding');
  const fsVisible = await fileSyncStatus.isVisible().catch(() => false);
  const onboardingVisible = await onboarding.isVisible().catch(() => false);

  expect(fsVisible || onboardingVisible).toBe(true);
  await popup.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: Settings Persistence
// ─────────────────────────────────────────────────────────────────────────────

test('settings: changing maxSessions and saving persists across popup reopens', async () => {
  // Open settings and change maxSessions
  const popup1 = await openPopup(context, extensionId);
  await popup1.locator('[data-tab="settings"]').click();
  await popup1.waitForTimeout(300);

  const select = popup1.locator('#maxSessions');
  const currentVal = await select.inputValue();
  const newVal = currentVal === '25' ? '50' : '25';

  await select.selectOption(newVal);
  await popup1.locator('#saveSettingsBtn').click();
  await popup1.waitForTimeout(500);
  await popup1.close();

  // Reopen and verify
  const popup2 = await openPopup(context, extensionId);
  await popup2.locator('[data-tab="settings"]').click();
  await popup2.waitForTimeout(300);

  const persistedVal = await popup2.locator('#maxSessions').inputValue();
  expect(persistedVal).toBe(newVal);

  // Restore original value
  await popup2.locator('#maxSessions').selectOption(currentVal);
  await popup2.locator('#saveSettingsBtn').click();
  await popup2.waitForTimeout(300);
  await popup2.close();
});

test('settings: autoScreenshot checkbox toggles and saves', async () => {
  const popup1 = await openPopup(context, extensionId);
  await popup1.locator('[data-tab="settings"]').click();
  await popup1.waitForTimeout(300);

  const checkbox = popup1.locator('#autoScreenshot');
  const wasChecked = await checkbox.isChecked();
  await checkbox.setChecked(!wasChecked);
  await popup1.locator('#saveSettingsBtn').click();
  await popup1.waitForTimeout(400);
  await popup1.close();

  const popup2 = await openPopup(context, extensionId);
  await popup2.locator('[data-tab="settings"]').click();
  await popup2.waitForTimeout(300);

  const persistedChecked = await popup2.locator('#autoScreenshot').isChecked();
  expect(persistedChecked).toBe(!wasChecked);

  // Restore
  await popup2.locator('#autoScreenshot').setChecked(wasChecked);
  await popup2.locator('#saveSettingsBtn').click();
  await popup2.waitForTimeout(300);
  await popup2.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 3: Full Recording → Review Workflow (real data, no mocking)
// ─────────────────────────────────────────────────────────────────────────────

test('recording: start button transitions to recording state', async () => {
  // Use a real intercepted HTTP URL so content scripts can inject
  await context.route(`${TEST_ORIGIN}/state-test`, route =>
    route.fulfill({ status: 200, contentType: 'text/html',
      body: '<html><body><h1>Record State Test</h1><button type="button" id="btn">Click</button></body></html>' })
  );

  const target = await context.newPage();
  await target.goto(`${TEST_ORIGIN}/state-test`);
  await target.waitForLoadState();
  await target.waitForTimeout(300);

  const popup = await openPopup(context, extensionId);

  // Before start: startBtn shown and enabled, stopBtn disabled
  await expect(popup.locator('#startBtn')).toBeVisible();
  await expect(popup.locator('#startBtn')).toBeEnabled();
  await expect(popup.locator('#stopBtn')).toBeDisabled();

  // Get target tab ID and send startRecording with explicit tabId
  const targetTabId = await popup.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find(t => t.url === url)?.id ?? null;
  }, `${TEST_ORIGIN}/state-test`);
  expect(targetTabId, 'target tab should be found').not.toBeNull();

  const startResult = await popup.evaluate(({ tid, url }) => new Promise(resolve => {
    chrome.runtime.sendMessage({
      action: 'startRecording',
      tabId: tid,
      tabInfo: { url, title: 'Record State Test', width: 1280, height: 800, tabId: tid }
    }, resolve);
  }), { tid: targetTabId, url: `${TEST_ORIGIN}/state-test` });
  await popup.close().catch(() => {});
  expect(startResult?.success, `startRecording failed: ${startResult?.error}`).toBe(true);

  // A fresh popup shows the recording: both the state and an enabled Stop (T-71: was either)
  const popup2 = await openPopup(context, extensionId);
  try {
    await expect(popup2.locator('#stateText')).toHaveText('Recording');
    await expect(popup2.locator('#stopBtn')).toBeEnabled();
  } finally {
    await popup2.close().catch(() => {});
    await stopIfRecording(context, extensionId);
    await target.close().catch(() => {});
  }
});

test('full record → stop → review page auto-opens with session data', async () => {
  const { reviewPage } = await recordSession(context, extensionId, 'Auto Review Test');

  // Review page should not show error
  const errors = [];
  reviewPage.on('pageerror', e => errors.push(e.message));
  await reviewPage.waitForTimeout(500);

  // Session name input should be populated
  await expect(reviewPage.locator('#sessionName')).not.toHaveValue('');

  // Steps visible (recordSession waited for the first one)
  await expect(reviewPage.locator('#stepsContainer')).toBeVisible({ timeout: 5_000 });

  // No unfiltered JS errors
  const criticalErrors = errors.filter(e =>
    !e.includes('favicon') &&
    !e.includes('net::ERR') &&
    !e.includes('showDirectoryPicker')
  );
  expect(criticalErrors).toHaveLength(0);

  await reviewPage.close().catch(() => {});
});

test('recorded steps appear in review page stepsContainer', async () => {
  const { reviewPage } = await recordSession(context, extensionId, 'Steps Visibility Test');

  // The steps replaced the loading placeholder, and the Submit click is among them.
  // (T-71: this compared against a placeholder text the page no longer uses, so it
  // passed even while the page was still loading.)
  const stepItems = reviewPage.locator('#stepsContainer .step-card');
  expect(await stepItems.count()).toBeGreaterThan(0);
  await expect(reviewPage.locator('#stepsContainer .loading')).toHaveCount(0);
  await expect(reviewPage.locator('#stepsContainer')).toContainText('Submit');

  await reviewPage.close().catch(() => {});
});

test('session appears in popup Export tab dropdown after recording', async () => {
  const { sessionId, reviewPage } = await recordSession(context, extensionId, 'Dropdown Visibility Test');
  await reviewPage.close().catch(() => {});

  // This session, not just any: earlier tests leave sessions behind (T-71)
  const popup = await openPopupExportTab(context, extensionId);
  await expect(popup.locator(`#sessionDropdown option[value="${sessionId}"]`)).toHaveCount(1);

  await popup.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 4: Review Page Interactions
// ─────────────────────────────────────────────────────────────────────────────

test('review page: session name can be edited and persists on reload', async () => {
  const { reviewPage } = await recordSession(context, extensionId, 'Name Edit Test');

  const nameInput = reviewPage.locator('#sessionName');
  const newName = `Edited Name ${Date.now()}`;
  await nameInput.click({ clickCount: 3 });
  await nameInput.fill(newName);
  // Trigger blur to auto-save
  await reviewPage.locator('#sessionStepCount').click();
  await reviewPage.waitForTimeout(600);

  // Reload the review page to verify persistence
  await reviewPage.reload();
  await expect(reviewPage.locator('#sessionName')).toHaveValue(newName, { timeout: 5_000 });

  await reviewPage.close().catch(() => {});
});

test('review page: step count displays correctly in sidebar', async () => {
  const { reviewPage } = await recordSession(context, extensionId, 'Step Count Test');

  // The count matches the step cards. The "steps" label is in the surrounding
  // text; this element holds only the number (no duplicated "Steps: Steps: 3").
  const cards = await reviewPage.locator('#stepsContainer .step-card').count();
  expect(cards).toBeGreaterThan(0);
  await expect(reviewPage.locator('#sessionStepCount')).toHaveText(String(cards));

  await reviewPage.close().catch(() => {});
});

test('review page: filter input narrows displayed steps', async () => {
  const { reviewPage } = await recordSession(context, extensionId, 'Filter Test');

  // Filtered-out cards stay in the DOM, hidden (PERF-008), so count the visible ones.
  const visibleSteps = reviewPage.locator('#stepsContainer .step-card:visible');
  const initialCount = await visibleSteps.count();
  expect(initialCount).toBeGreaterThan(0);

  // Type a search term that won't match anything
  const searchInput = reviewPage.locator('#stepSearch');
  await searchInput.fill('zzz_no_match_xyz_999');
  await expect(visibleSteps).toHaveCount(0);
  await expect(reviewPage.locator('#noResultsMsg')).toBeVisible();

  // Clear filter — steps return
  await searchInput.fill('');
  await expect(visibleSteps).toHaveCount(initialCount);

  await reviewPage.close().catch(() => {});
});

test('review page: action filter dropdown works', async () => {
  const { reviewPage } = await recordSession(context, extensionId, 'Action Filter Test');

  const actionFilter = reviewPage.locator('#actionFilter');
  await expect(actionFilter).toBeVisible({ timeout: 3_000 });
  const visibleSteps = reviewPage.locator('#stepsContainer .step-card:visible');
  const total = await visibleSteps.count();

  // 'click' keeps the Submit click and hides the typed fields
  await actionFilter.selectOption('click');
  await expect(visibleSteps.filter({ hasText: 'Submit' })).toHaveCount(1);
  await expect.poll(() => visibleSteps.count()).toBeLessThan(total);

  // Reset to 'all'
  await actionFilter.selectOption('all');
  await expect(visibleSteps).toHaveCount(total);

  await reviewPage.close().catch(() => {});
});

test('review page: bulk delete requires steps to be selected first', async () => {
  const { reviewPage } = await recordSession(context, extensionId, 'Bulk Delete Test');

  // Disabled until a step is selected
  const bulkDeleteBtn = reviewPage.locator('#bulkDeleteBtn');
  await expect(bulkDeleteBtn).toBeVisible({ timeout: 3_000 });
  await expect(bulkDeleteBtn).toBeDisabled();

  const stepCheckboxes = reviewPage.locator('#stepsContainer .step-checkbox');
  expect(await stepCheckboxes.count()).toBeGreaterThan(0);
  await stepCheckboxes.first().check();
  await expect(bulkDeleteBtn).toBeEnabled();

  await reviewPage.close().catch(() => {});
});

test('review page: undo button is visible and labelled', async () => {
  const { reviewPage } = await recordSession(context, extensionId, 'Undo Button Test');

  const undoBtn = reviewPage.locator('#undoBtn');
  await expect(undoBtn).toBeVisible({ timeout: 3_000 });
  await expect(undoBtn).toHaveAttribute('aria-label', /undo/i);

  await reviewPage.close().catch(() => {});
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 5: Export
// ─────────────────────────────────────────────────────────────────────────────

test('review page: export as JSON triggers chrome download', async () => {
  const { reviewPage } = await recordSession(context, extensionId, 'Export JSON Test');

  await reviewPage.locator('#exportFormat').selectOption('json');

  const exportBtn = reviewPage.locator('#saveExportBtn');
  await expect(exportBtn).toBeVisible({ timeout: 3_000 });
  await exportBtn.click();

  // The success message appears only once chrome.downloads.download has taken the
  // file. (T-71: this read the message after a fixed 3 s wait and skipped the
  // check whenever it had already gone.)
  await expect(reviewPage.locator('#message')).toContainText('Exported as JSON', { timeout: 15_000 });
  await expect(reviewPage.locator('#progressModal')).toBeHidden();

  await reviewPage.close().catch(() => {});
});

test('popup: export selected session as JSON triggers download', async () => {
  // First record a session so there is one to export
  const { sessionId, reviewPage } = await recordSession(context, extensionId, 'Popup Export Test');
  await reviewPage.close().catch(() => {});

  const popup = await openPopupExportTab(context, extensionId);
  const dropdown = popup.locator('#sessionDropdown');
  await expect(dropdown.locator(`option[value="${sessionId}"]`)).toHaveCount(1);
  await dropdown.selectOption(sessionId);

  // JSON sits under "More formats" (T-70), and the radios are drawn over, so
  // check it with force. (T-71: the old check skipped the hidden radio and
  // exported the default Word file.)
  await popup.locator('#moreFormats > summary').click();
  const jsonRadio = popup.locator('input[name="format"][value="json"]');
  await jsonRadio.check({ force: true });
  await expect(jsonRadio).toBeChecked();

  await popup.locator('#exportBtn').click();
  await expect(popup.locator('#message')).toContainText(/Exported as .*\.json/, { timeout: 15_000 });

  await popup.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 6: Session Management
// ─────────────────────────────────────────────────────────────────────────────

test('popup: recorded session appears in Export tab dropdown', async () => {
  const { sessionId, reviewPage } = await recordSession(context, extensionId, 'Session List Test');
  await reviewPage.close().catch(() => {});

  const popup = await openPopupExportTab(context, extensionId);
  await expect(popup.locator(`#sessionDropdown option[value="${sessionId}"]`)).toHaveCount(1);

  await popup.close();
});

test('popup: deleting a session removes it from the dropdown', async () => {
  // Record a fresh session to delete
  const { sessionId, reviewPage } = await recordSession(context, extensionId, 'Delete Me Session');
  await reviewPage.close().catch(() => {});

  const popup = await openPopupExportTab(context, extensionId);
  const dropdown = popup.locator('#sessionDropdown');
  const option = dropdown.locator(`option[value="${sessionId}"]`);
  await expect(option).toHaveCount(1);
  const beforeOptions = await dropdown.locator('option[value]').count();

  await dropdown.selectOption(sessionId);

  // Click delete — use page dialog handler to auto-confirm
  popup.on('dialog', dialog => dialog.accept());
  await popup.locator('#deleteSessionBtn').click();

  await expect(option).toHaveCount(0);
  expect(await dropdown.locator('option[value]').count()).toBeLessThan(beforeOptions);

  await popup.close();
});

test('popup: view steps button opens review page for selected session', async () => {
  const { sessionId, reviewPage } = await recordSession(context, extensionId, 'View Steps Test');
  await reviewPage.close().catch(() => {});

  const popup = await openPopupExportTab(context, extensionId);
  const dropdown = popup.locator('#sessionDropdown');
  await expect(dropdown.locator(`option[value="${sessionId}"]`)).toHaveCount(1);
  await dropdown.selectOption(sessionId);

  // Click View Steps — new tab opens. (T-71: a try/catch here also swallowed the
  // assertions below, so a wrong page or none at all passed.)
  const newPagePromise = context.waitForEvent('page', { timeout: 8_000 });
  await popup.locator('#viewStepsBtn').click();
  const newPage = await newPagePromise;
  await newPage.waitForLoadState('domcontentloaded');

  expect(newPage.url()).toContain('review-standalone.html');
  expect(newPage.url()).toContain(sessionId);
  await expect(newPage.locator('#stepsContainer .step-card').first()).toBeVisible({ timeout: 10_000 });

  await newPage.close().catch(() => {});
  await popup.close().catch(() => {}); // the popup closes itself after opening the tab
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 7: Review Page - Unknown/Invalid Session
// ─────────────────────────────────────────────────────────────────────────────

test('review page with invalid sessionId shows error gracefully', async () => {
  const review = await openReviewPage(context, extensionId, 'invalid-session-id-xyz-999');

  const errors = [];
  review.on('pageerror', e => errors.push(e.message));
  await review.waitForTimeout(1_000);

  // Should show an error message (session not found)
  const messageEl = review.locator('#message');
  await expect(messageEl).toBeVisible({ timeout: 3_000 });
  const messageText = await messageEl.textContent().catch(() => '');
  expect(messageText.length).toBeGreaterThan(0);

  // Should NOT crash the page
  const criticalErrors = errors.filter(e =>
    !e.includes('favicon') && !e.includes('net::ERR')
  );
  expect(criticalErrors).toHaveLength(0);

  await review.close();
});

test('review page with no sessionId shows error message', async () => {
  const url = `chrome-extension://${extensionId}/src/ui/review/review-standalone.html`;
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1_500);

  const messageEl = page.locator('#message');
  const messageText = await messageEl.textContent().catch(() => '');
  expect(messageText.toLowerCase()).toMatch(/no session|session id|invalid/i);

  await page.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 8: Content Script - Actions Captured
// ─────────────────────────────────────────────────────────────────────────────

test('content script captures click and type interactions during recording', async () => {
  // Use real HTTP URL so content scripts inject correctly
  await context.route(`${TEST_ORIGIN}/content-script-test`, route =>
    route.fulfill({ status: 200, contentType: 'text/html', body:
      '<html><body>' +
      '<input id="field1" type="text" placeholder="First Name" />' +
      '<input id="field2" type="email" placeholder="Email" />' +
      '<button type="button" id="btn1">Click Me</button>' +
      '<select id="sel1"><option value="">Choose</option><option value="a">Option A</option><option value="b">Option B</option></select>' +
      '</body></html>'
    })
  );

  const target = await context.newPage();
  await target.goto(`${TEST_ORIGIN}/content-script-test`);
  await target.waitForLoadState();
  await target.waitForTimeout(400);

  // Start recording via explicit tabId
  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#startBtn')).toBeVisible();

  const targetTabId = await popup.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find(t => t.url === url)?.id ?? null;
  }, `${TEST_ORIGIN}/content-script-test`);
  expect(targetTabId, 'target tab should be found').not.toBeNull();

  const startResult = await popup.evaluate(({ tid, url }) => new Promise(resolve => {
    chrome.runtime.sendMessage({
      action: 'startRecording',
      tabId: tid,
      tabInfo: { url, title: 'Content Script Test', width: 1280, height: 800, tabId: tid }
    }, resolve);
  }), { tid: targetTabId, url: `${TEST_ORIGIN}/content-script-test` });
  await popup.close().catch(() => {});
  expect(startResult?.success, `startRecording failed: ${startResult?.error}`).toBe(true);

  let reviewPage = null;
  try {
    // Perform actions on target
    await target.bringToFront();
    await target.locator('#field1').click();
    await target.locator('#field1').fill('John');
    await target.waitForTimeout(300);
    await target.locator('#field2').fill('john@test.com');
    await target.waitForTimeout(300);
    await target.locator('#btn1').click();
    await target.waitForTimeout(300);
    await target.locator('#sel1').selectOption('a');
    await target.waitForTimeout(300);

    // Stop recording; the background opens the review page
    const popup2 = await openPopup(context, extensionId);
    await expect(popup2.locator('#stopBtn')).toBeEnabled();
    const newPagePromise = context.waitForEvent('page', { timeout: 10_000 });
    await popup2.locator('#stopBtn').click();
    reviewPage = await newPagePromise;
    await popup2.close().catch(() => {});
  } finally {
    if (!reviewPage) await stopIfRecording(context, extensionId);
    await target.close().catch(() => {});
  }

  await reviewPage.waitForLoadState('domcontentloaded');

  // We performed 4 distinct interactions (type ×2, click, select). The button
  // click and the select change are captured synchronously; the two typed
  // fields land via the 800ms input debounce. Require at least the two
  // synchronous captures — 0 here means interaction capture is broken.
  const stepItems = reviewPage.locator('#stepsContainer .step-card');
  await expect.poll(() => stepItems.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  console.log(`Steps captured for click+type+select test: ${await stepItems.count()}`);

  await reviewPage.close().catch(() => {});
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 9: Background Service Worker
// ─────────────────────────────────────────────────────────────────────────────

test('background: getState returns idle when not recording', async () => {
  const popup = await openPopup(context, extensionId);

  // Use evaluate to call chrome.runtime.sendMessage
  const state = await popup.evaluate(async () => {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({ action: 'getState' }, response => {
        resolve(response);
      });
    });
  });

  expect(state).toBeTruthy();
  expect(state.state).toBeDefined();
  console.log('Background state:', state.state);

  await popup.close();
});

test('background: getAllSessions returns an array', async () => {
  const popup = await openPopup(context, extensionId);

  const response = await popup.evaluate(async () => {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({ action: 'getAllSessions' }, res => resolve(res));
    });
  });

  expect(response).toBeTruthy();
  expect(response.success).toBe(true);
  expect(Array.isArray(response.sessions)).toBe(true);
  console.log(`getAllSessions returned ${response.sessions.length} session(s)`);

  await popup.close();
});

test('background: getSettings returns settings object', async () => {
  const popup = await openPopup(context, extensionId);

  const response = await popup.evaluate(async () => {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({ action: 'getSettings' }, res => resolve(res));
    });
  });

  expect(response).toBeTruthy();
  expect(response.success).toBe(true);
  expect(response.settings).toBeDefined();
  console.log('Settings:', JSON.stringify(response.settings));

  await popup.close();
});

test('background: getStorageUsage returns usage data', async () => {
  const popup = await openPopup(context, extensionId);

  const response = await popup.evaluate(async () => {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({ action: 'getStorageUsage' }, res => resolve(res));
    });
  });

  expect(response).toBeTruthy();
  expect(response.success).toBe(true);
  expect(response.usage).toBeDefined();
  expect(typeof response.usage.percentage).toBe('number');
  console.log('Storage usage:', response.usage.percentage * 100, '%');

  await popup.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 10: No errors on any page load
// ─────────────────────────────────────────────────────────────────────────────

test('review page produces no critical console errors on load', async () => {
  const errors = [];
  const review = await openReviewPage(context, extensionId, 'nonexistent-check-errors');

  review.on('console', msg => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (
        !txt.includes('net::ERR') &&
        !txt.includes('favicon') &&
        !txt.includes('showDirectoryPicker') &&
        !txt.includes('FileSystem') &&
        !txt.includes('Session not found') // expected for nonexistent session
      ) {
        errors.push(txt);
      }
    }
  });

  await review.waitForTimeout(1_500);
  expect(errors).toHaveLength(0);

  await review.close();
});

test('popup settings tab produces no critical console errors', async () => {
  const errors = [];
  const popup = await openPopup(context, extensionId);

  popup.on('console', msg => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('net::ERR') && !txt.includes('favicon') && !txt.includes('FileSystem')) {
        errors.push(txt);
      }
    }
  });

  await popup.locator('[data-tab="settings"]').click();
  await popup.waitForTimeout(600);

  expect(errors).toHaveLength(0);
  await popup.close();
});
