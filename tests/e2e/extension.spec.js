/**
 * E2E tests for TestSnapper Chrome extension.
 *
 * Tests flow:
 *  1. Load extension → open popup → verify UI renders
 *  2. Start recording on a routed http page → perform actions → stop from a fresh popup
 *  3. Verify the review page that opens lists the recorded steps
 *
 * NOTE: The File System Access API folder picker cannot be automated (requires
 *       real user gesture), so recording tests verify UI state in buffer mode.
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

  // Extract extension id from service worker
  let extensionId = '';
  const existingSW = context.serviceWorkers();
  if (existingSW.length > 0) {
    extensionId = new URL(existingSW[0].url()).hostname;
  } else {
    try {
      const sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
      extensionId = new URL(sw.url()).hostname;
    } catch {
      // Fallback: check again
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
  return page;
}

async function openReviewPage(context, extensionId, sessionId) {
  const reviewUrl = `chrome-extension://${extensionId}/src/ui/review/review-standalone.html?session=${sessionId}`;
  const page = await context.newPage();
  await page.goto(reviewUrl);
  await page.waitForLoadState('domcontentloaded');
  return page;
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared browser context (one instance across all tests)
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
// Tests: Popup UI
// ─────────────────────────────────────────────────────────────────────────────

test('popup loads without uncaught exceptions', async () => {
  const errors = [];
  const popup = await openPopup(context, extensionId);
  popup.on('pageerror', err => errors.push(err.message));

  await popup.waitForTimeout(1_500);
  expect(errors).toHaveLength(0);
  await popup.close();
});

test('popup renders extension header', async () => {
  const popup = await openPopup(context, extensionId);

  // Look for any heading-like element in the header area
  const header = popup.locator('.header, header, .app-header, #header').first();
  await expect(header).toBeVisible({ timeout: 5_000 });

  await popup.close();
});

test('popup shows recording tab with start button', async () => {
  const popup = await openPopup(context, extensionId);

  // The default active tab is the recording tab
  const recordingTab = popup.locator('#recording-tab');
  await expect(recordingTab).toBeVisible({ timeout: 5_000 });

  // Start button should exist in the recording tab
  const startBtn = popup.locator('#startBtn');
  await expect(startBtn).toBeVisible({ timeout: 5_000 });

  await popup.close();
});

test('popup shows storage status or onboarding banner', async () => {
  const popup = await openPopup(context, extensionId);

  await popup.waitForTimeout(500);

  // Either onboarding (first launch) or sync status (configured) should appear
  const onboarding = popup.locator('#storageOnboarding, .storage-onboarding');
  const syncStatus = popup.locator('#fileSyncStatus, .file-sync-status, #syncStatus, .sync-status');

  const onboardingExists = (await onboarding.count()) > 0;
  const syncExists = (await syncStatus.count()) > 0;

  expect(onboardingExists || syncExists).toBe(true);
  await popup.close();
});

test('popup theme toggle changes body data-theme attribute', async () => {
  const popup = await openPopup(context, extensionId);
  await popup.waitForTimeout(300);

  const themeBtn = popup.locator('#themeToggle').first();
  await expect(themeBtn).toBeVisible(); // T-71: a missing toggle used to return early and pass

  // Theme is tracked via data-theme attribute per CLAUDE.md
  const themeBefore = await popup.evaluate(() =>
    document.body.dataset.theme || document.body.getAttribute('data-theme') || document.body.className
  );
  await themeBtn.click();
  await popup.waitForTimeout(200);
  const themeAfter = await popup.evaluate(() =>
    document.body.dataset.theme || document.body.getAttribute('data-theme') || document.body.className
  );

  expect(themeAfter).not.toBe(themeBefore);
  await popup.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// Tests: Recording Controls
// ─────────────────────────────────────────────────────────────────────────────

test('start recording button is present or onboarding shown', async () => {
  const popup = await openPopup(context, extensionId);
  await popup.waitForTimeout(500);

  const startBtn = popup.locator('#startBtn, #startRecordingBtn, [id*="startRecord"]').first();
  const onboardingBtn = popup.locator('#onboardingPickFolderBtn, .storage-onboarding button').first();

  const startVisible = await startBtn.isVisible().catch(() => false);
  const onboardingVisible = await onboardingBtn.isVisible().catch(() => false);

  // One of them must be present
  expect(startVisible || onboardingVisible).toBe(true);
  await popup.close();
});

test('clicking Start records the active tab; the popup then shows Pause and Stop, not Start (T-70)', async () => {
  // A routed http page: Start refuses chrome:// and extension pages, and content scripts need a real origin.
  const origin = 'http://testsnapper-start.test';
  await context.route(`${origin}/**`, (route) => route.fulfill({
    status: 200, contentType: 'text/html', body: '<h1>Test Target</h1><input id="q"><button type="button">Go</button>'
  }));
  const targetPage = await context.newPage();
  await targetPage.goto(`${origin}/start`);
  await targetPage.waitForLoadState();

  const popup = await openPopup(context, extensionId);
  await popup.waitForTimeout(500);
  await expect(popup.locator('#startBtn')).toBeVisible();
  await expect(popup.locator('#stopBtn')).toBeHidden(); // T-70: only the controls that apply are shown

  // Here the popup is a tab of its own; Start records the active tab, so put the target in front.
  await targetPage.bringToFront();
  const closed = popup.waitForEvent('close', { timeout: 10_000 });
  await popup.evaluate(() => document.getElementById('startBtn').click());
  await closed; // the popup closes itself only after the recording has started

  const popup2 = await openPopup(context, extensionId);
  try {
    await expect(popup2.locator('#stateText')).toHaveText('Recording');
    await expect(popup2.locator('#stopBtn')).toBeVisible();
    await expect(popup2.locator('#stopBtn')).toBeEnabled();
    await expect(popup2.locator('#pauseBtn')).toBeVisible();
    await expect(popup2.locator('#startBtn')).toBeHidden();
  } finally {
    await popup2.evaluate(() => new Promise((r) => chrome.runtime.sendMessage({ action: 'stopRecording' }, r))).catch(() => {});
    await popup2.close().catch(() => {});
    await targetPage.close().catch(() => {});
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Tests: Review Page
// ─────────────────────────────────────────────────────────────────────────────

test('review page loads without crash for unknown session', async () => {
  const review = await openReviewPage(context, extensionId, 'nonexistent-000');

  const errors = [];
  review.on('pageerror', e => errors.push(e.message));
  await review.waitForTimeout(1_000);

  // Page should have rendered something
  const bodyText = await review.textContent('body');
  expect(bodyText.length).toBeGreaterThan(0);
  expect(errors).toHaveLength(0);

  await review.close();
});

// ─────────────────────────────────────────────────────────────────────────────
// Tests: Full Record → Review Workflow
// ─────────────────────────────────────────────────────────────────────────────

test('full workflow: record actions, stop, view session in review page', async () => {
  // T-71: a routed http page. This test used a data: URL and clicked Start with the popup tab
  // in front, so Start refused ("Chrome internal pages"), nothing was recorded, and guards
  // skipped every assertion. type="button" keeps the click from submitting the form.
  const origin = 'http://testsnapper-workflow.test';
  await context.route(`${origin}/**`, (route) => route.fulfill({
    status: 200, contentType: 'text/html',
    body: '<html><body><form>' +
      '<label for="email">Email</label><input id="email" type="email">' +
      '<label for="pass">Password</label><input id="pass" type="password">' +
      '<button type="button" id="login">Login</button>' +
      '</form></body></html>',
  }));
  const targetPage = await context.newPage();
  await targetPage.goto(`${origin}/login`);
  await targetPage.waitForLoadState();

  // Start records the active tab, and here the popup is a tab of its own: put the target in front.
  const popup = await openPopup(context, extensionId);
  await popup.waitForTimeout(500);
  await expect(popup.locator('#startBtn')).toBeVisible();
  await targetPage.bringToFront();
  const closed = popup.waitForEvent('close', { timeout: 10_000 });
  await popup.evaluate(() => document.getElementById('startBtn').click());
  await closed; // the popup closes itself only after the recording has started

  let stopped = false;
  let review = null;
  try {
    // The content scripts record these.
    await targetPage.bringToFront();
    await targetPage.locator('#email').click();
    await targetPage.locator('#email').fill('user@example.com');
    await targetPage.locator('#pass').click();
    await targetPage.locator('#pass').fill('secret');
    await targetPage.locator('#login').click();
    await targetPage.waitForTimeout(1_000); // past the 800ms input debounce

    // Stop from a fresh popup; the background then opens the review page for the session.
    const popup2 = await openPopup(context, extensionId);
    await expect(popup2.locator('#stateText')).toHaveText('Recording');
    const reviewOpened = context.waitForEvent('page', { timeout: 10_000 });
    await popup2.locator('#stopBtn').click();
    review = await reviewOpened;
    stopped = true;
    await popup2.close().catch(() => {});

    await review.waitForLoadState('domcontentloaded');
    expect(review.url()).toMatch(/review-standalone\.html\?sessionId=/);
    const errors = [];
    review.on('pageerror', (e) => errors.push(e.message));

    // The review page lists the recorded steps: Email and Password typed, Login clicked.
    const steps = review.locator('#stepsContainer .step-card');
    await expect.poll(() => steps.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
    await expect(review.locator('#stepsContainer')).toContainText('Email');
    await expect(review.locator('#stepsContainer')).toContainText('Login');
    expect(errors).toHaveLength(0);
  } finally {
    if (!stopped) {
      // Don't leave a recording running into the tests that follow.
      const ctl = await openPopup(context, extensionId);
      await ctl.evaluate(() => new Promise((r) => chrome.runtime.sendMessage({ action: 'stopRecording' }, r))).catch(() => {});
      await ctl.close().catch(() => {});
    }
    await review?.close().catch(() => {});
    await targetPage.close().catch(() => {});
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Tests: No console errors on page load
// ─────────────────────────────────────────────────────────────────────────────

test('popup produces no critical console errors', async () => {
  const errors = [];
  const popup = await openPopup(context, extensionId);

  popup.on('console', msg => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Filter known benign messages
      if (
        !txt.includes('net::ERR') &&           // network errors in data: pages
        !txt.includes('favicon') &&
        !txt.includes('showDirectoryPicker') && // FSAPI not available in all contexts
        !txt.includes('FileSystem')
      ) {
        errors.push(txt);
      }
    }
  });

  await popup.waitForTimeout(1_500);
  expect(errors).toHaveLength(0);
  await popup.close();
});
