/**
 * Background Service Worker
 *
 * Manages extension lifecycle, recording state, message routing, screenshots,
 * API capture, and session export with crash recovery.
 */

import { StorageManager } from '../core/storage.js';
import { ExportService } from '../core/export-service.js';
import { Utils } from '../core/utils.js';
import { ImageProcessor } from '../core/image-processor.js';
import { addPendingFlush, removePendingFlush, getPendingFlush } from '../core/flush-utils.js';
import { Logger } from '../core/logger.js';
import { _isConsecutiveDuplicate, shouldRecordRequest, validateSettings } from '../core/recorder-utils.js';
import { sanitizeUrl, maskGenericPII, maskUrlPath } from '../core/privacy-utils.js';
import { sanitizeLocators } from '../core/locator-utils.js';

/**
 * SEC-1/SEC-2: server-side privacy pass applied to every step before it is
 * persisted. Strips sensitive query params from URLs at capture time (so tokens
 * never reach storage/backups) and runs a generic PII backstop over free-text
 * fields. Mutates and returns the step.
 */
function sanitizeStepForStorage(step) {
  if (!step || typeof step !== 'object') return step;
  if (typeof step.url === 'string') step.url = sanitizeUrl(step.url);
  if (step.action === 'navigate' && typeof step.value === 'string') {
    step.value = sanitizeUrl(step.value);
  } else if (step.action !== 'apicall' && typeof step.value === 'string') {
    // navigate handled above; apicall value is an HTTP method, not free text.
    step.value = maskGenericPII(step.value);
  }
  if (typeof step.targetLabel === 'string') step.targetLabel = maskGenericPII(step.targetLabel);
  // P0-6: fieldName was the one free-text field this pass skipped, and the
  // resolver's proximity strategies lift arbitrary page text into it (e.g. a
  // header reading "Signed in as jane@acme.com" becomes a nearby control's
  // field name). It reaches every export verbatim, routing around redaction
  // rather than failing it.
  if (typeof step.fieldName === 'string') step.fieldName = maskGenericPII(step.fieldName);
  // 1.1.11: locators are checked for shape and size, and any whose text the
  // PII backstop would change is dropped (a masked locator can't work).
  if ('locators' in step) {
    const locators = sanitizeLocators(step.locators, maskGenericPII);
    if (locators) step.locators = locators;
    else delete step.locators;
  }
  return step;
}

// ==================== Broadcast Helpers ====================

/**
 * Notify popup / review page that session data changed,
 * so they can sync to the file system.
 */
function broadcastSessionChange(sessionId, changeType) {
  chrome.runtime.sendMessage({
    action: 'sessionDataChanged',
    sessionId,
    changeType  // 'created' | 'updated' | 'deleted' | 'steps_changed'
  }).catch(() => { }); // Ignore if no listeners
}

// ==================== State Management ====================

class RecordingStateManager {
  constructor() {
    this.state = 'idle';
    this.session = null;
    this.stepSequence = 0;
    this.sequenceLock = Promise.resolve();
    this.lastScreenshotTime = 0;
    this.screenshotDebounceMs = 1000; // 1 second minimum between screenshots
    this.screenshotCount = 0;
  }

  startRecording(session) {
    this.state = 'recording';
    this.session = session;
    this.stepSequence = 0;
    this.lastScreenshotTime = 0;
    this.screenshotCount = 0;
  }

  pauseRecording() {
    if (this.state === 'recording') {
      this.state = 'paused';
    }
  }

  resumeRecording() {
    if (this.state === 'paused') {
      this.state = 'recording';
    }
  }

  stopRecording() {
    this.state = 'idle';
    const sessionId = this.session?.sessionId;
    this.session = null;
    this.stepSequence = 0;
    this.lastScreenshotTime = 0;
    return sessionId;
  }

  getState() {
    return {
      state: this.state,
      session: this.session,
      stepCount: this.session?.stepCount || 0,
      screenshotCount: this.screenshotCount
    };
  }

  /**
   * BUG FIX: Fixed missing releaseLock variable declaration
   * BUG-007 FIX: Added 10-second timeout to prevent deadlock if the lock chain
   * is ever broken (e.g. by an unhandled rejection replacing the promise).
   */
  async incrementStepCount() {
    const lockTimeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('sequenceLock timeout after 10s')), 10000)
    );
    await Promise.race([this.sequenceLock, lockTimeout]).catch((err) => {
      Logger.warn('[StateManager] sequenceLock timed out, resetting:', err.message);
      this.sequenceLock = Promise.resolve(); // reset so future calls aren't permanently stuck
    });

    let releaseLock;
    this.sequenceLock = new Promise(resolve => {
      releaseLock = resolve;
    });

    try {
      this.stepSequence++;
      if (this.session) {
        this.session.stepCount++;
      }
      return this.stepSequence;
    } finally {
      releaseLock();
    }
  }

  isRecording() {
    return this.state === 'recording';
  }

  setExporting() {
    this.state = 'exporting';
  }

  isIdle() {
    return this.state === 'idle';
  }

  /**
   * BUG FIX: BG-002 - Check if enough time has passed since last screenshot
   */
  canTakeScreenshot() {
    const now = Date.now();
    return (now - this.lastScreenshotTime) >= this.screenshotDebounceMs;
  }

  /**
   * BUG FIX: BG-002 - Mark screenshot taken
   */
  markScreenshotTaken() {
    this.lastScreenshotTime = Date.now();
  }
}

// ==================== Settings Management ====================

class SettingsManager {
  constructor() {
    this.cache = null;
    this.defaults = {
      includeTimestamp: true,
      autoSave: true,
      maxSessions: 25,
      screenshotSeconds: 5,
      captureApiCalls: false,
      captureFailedCalls: false,
      captureAllCalls: false,
      captureLocators: false,            // 1.1.11
      autoScreenshot: false,
      captureOnNavigation: true,
      smartDedup: true,
      askFieldNames: true,               // E-6
      hideSensitiveInScreenshots: true,  // E-4
      maskPersonalData: false,           // E-7
      imageQuality: 0.92,
      screenshotFormat: 'png',
      exportImageQuality: 'auto'
    };
  }

  async get() {
    if (this.cache) return this.cache;

    const result = await chrome.storage.local.get('settings');
    // This had its own copy of the validation, covering only six settings
    // and rebuilding the rest from defaults — so whenever the service worker
    // restarted (about 30s idle), autoSave, captureApiCalls, smartDedup,
    // captureOnNavigation, includeTimestamp and the API-capture filters
    // silently reverted, and the popup showed the reverted values. Use the
    // shared, tested validator, which keeps every known setting.
    this.cache = validateSettings(result.settings || {}, this.defaults);
    return this.cache;
  }

  /**
   * BUG FIX: BG-006 - Settings validation
   */
  async save(settings) {
    this.cache = validateSettings(settings || {}, this.defaults);
    await chrome.storage.local.set({ settings: this.cache });
  }

  clearCache() {
    this.cache = null;
  }
}

function sameOrigin(a, b) {
  try { return new URL(a).origin === new URL(b).origin; } catch { return false; }
}

// ==================== Initialize Services ====================

const storage = new StorageManager();
const exportService = new ExportService(storage);
const stateManager = new RecordingStateManager();
const settingsManager = new SettingsManager();

// Shared content-script file list — both injection sites use this constant so they never drift.
// Note: field-name-resolver.js must be injected before content.js which depends on window.FieldNameResolver
const CONTENT_SCRIPT_FILES = [
  'src/content/logger.js',
  'src/content/selector.js',
  'src/content/locator-checker.js',
  'src/content/field-name-resolver.js',
  'src/content/redactor.js',
  'src/content/typed-text.js',
  'src/content/content.js'
];

// T-17: the recorder used to be a static manifest content script, so ~147 KB
// was parsed — and three engines constructed — in every frame of every page,
// whether or not anything was being recorded. It is now registered only for
// the lifetime of a recording. persistAcrossSessions keeps it registered
// through service-worker and browser restarts, so recovery and navigation
// mid-recording behave exactly as before.
const RECORDER_SCRIPT_ID = 'testsnapper-recorder';

async function registerRecorderScripts() {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [RECORDER_SCRIPT_ID] });
    if (existing.length) return;
    const recorder = {
      id: RECORDER_SCRIPT_ID,
      matches: ['<all_urls>'],
      js: CONTENT_SCRIPT_FILES,
      runAt: 'document_end',
      allFrames: true,
      persistAcrossSessions: true
    };
    try {
      // Also in frames without an address of their own (about:blank, srcdoc, blob:, data:),
      // which some rich-text editors use. Chrome has had this option since version 119.
      await chrome.scripting.registerContentScripts([{ ...recorder, matchOriginAsFallback: true }]);
    } catch (err) {
      // An older Chrome refuses an option it doesn't know: record there as before.
      Logger.debug('Recorder registered without matchOriginAsFallback:', err);
      await chrome.scripting.registerContentScripts([recorder]);
    }
  } catch (err) {
    Logger.warn('Could not register recorder content scripts:', err);
  }
}

async function unregisterRecorderScripts() {
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [RECORDER_SCRIPT_ID] });
  } catch (_) {
    // Not registered — nothing to do.
  }
}

/** The recording is over: drop its persisted state and the recorder scripts (T-17). */
async function clearActiveRecording() {
  await chrome.storage.local.remove('activeRecording');
  await unregisterRecorderScripts();
}

chrome.runtime.onInstalled.addListener((details) => {
  // T-01: earlier versions pointed this at forms.gle/testsnapper-feedback, a
  // short link that was never provisioned, so uninstalling opened a dead page
  // — and the privacy policy says the extension contacts no server. Chrome
  // keeps an uninstall URL across updates, so it has to be cleared explicitly;
  // removing the call would leave existing installs with the old link.
  chrome.runtime.setUninstallURL('');

  if (details.reason === 'install') {
    Logger.info('✅ TestSnapper installed successfully');
  } else if (details.reason === 'update') {
    Logger.info(`✅ TestSnapper updated from ${details.previousVersion} to ${chrome.runtime.getManifest().version}`);
  }
});

// storage.init() already calls _autoCleanupCheck() which enforces the 7-day gate —
// no unconditional cleanupOrphans() call needed here.
storage.init().catch(Logger.error);

// Setup storage quota monitoring
storage.onQuotaWarning((usage) => {
  // Notify all extension pages about quota warning
  chrome.runtime.sendMessage({
    action: 'storageQuotaWarning',
    usage: usage
  }).catch(() => {
    // No listeners, that's okay
  });
});

// ==================== Session Recovery ====================

/**
 * [CRIT] FUNC-003+PERF-001: Recovery is captured as a module-level promise.
 * onMessage and onCommand await this before touching stateManager so that the
 * waking message (addStep / getState) doesn't run while stateManager.session is
 * still null.
 *
 * BUG FIX: BUG-005 - Complete Session Recovery
 * Fixed to properly validate tab existence and re-inject content scripts
 */
const recoveryReady = (async () => {
  try {
    const { activeRecording } = await chrome.storage.local.get('activeRecording');
    if (!activeRecording) {
      await unregisterRecorderScripts(); // T-17: nothing is recording
      return;
    }

    Logger.debug('🔄 Recovering active recording:', activeRecording.sessionId);

    // Validate that the recording data is complete
    if (!activeRecording.session || !activeRecording.session.sessionId) {
      Logger.warn('⚠️ Invalid active recording data, clearing...');
      await clearActiveRecording();
      return;
    }

    // Try to find the tab that was being recorded
    const session = activeRecording.session;
    let recordingTab = null;

    try {
      // Check if we stored the tab ID
      if (session.tabId) {
        const tab = await chrome.tabs.get(session.tabId);
        if (tab && sameOrigin(tab.url, session.env?.url)) {
          recordingTab = tab;
        }
      }

      // If tab not found by ID, try to find by URL
      if (!recordingTab && session.env?.url) {
        const tabs = await chrome.tabs.query({ url: session.env.url });
        if (tabs.length > 0) {
          recordingTab = tabs[0];
        }
      }
    } catch (err) {
      Logger.warn('Tab from recording session no longer exists');
    }

    if (recordingTab) {
      // Tab still exists — ping first to check if content scripts are already loaded
      Logger.debug('✅ Found recording tab, checking for existing content scripts...');

      let alreadyInjected = false;
      try {
        await chrome.tabs.sendMessage(recordingTab.id, { action: 'ping' });
        alreadyInjected = true;
        Logger.debug('Content scripts already present, skipping re-injection');
      } catch (_pingErr) {
        // No response — need to inject
      }

      if (!alreadyInjected) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: recordingTab.id, allFrames: true }, // T-17
            files: CONTENT_SCRIPT_FILES
          });
          Logger.debug('Content scripts re-injected');
        } catch (injectErr) {
          if (!injectErr.message?.includes('already')) {
            // Injection failed (e.g. chrome:// page) — mark incomplete and bail
            Logger.error('Failed to re-inject content scripts:', injectErr);
            await addPendingFlush(session.sessionId);
            await markSessionIncomplete(session.sessionId);
            await clearActiveRecording();
            return;
          }
        }
      }

      try {
        // Wait a moment for scripts to initialize
        await new Promise(resolve => setTimeout(resolve, 200));

        // Restore recording state in content script
        let restoreSettings = {};
        try {
          restoreSettings = await settingsManager.get();
        } catch (settingsErr) {
          Logger.warn('[BG] Failed to load settings during restore, using defaults:', settingsErr);
        }
        await chrome.tabs.sendMessage(recordingTab.id, {
          action: 'restoreRecording',
          sessionId: session.sessionId,
          session: session,
          state: activeRecording.state,
          settings: restoreSettings
        });

        // Restore state manager — must happen before any queued messages are processed
        stateManager.state = activeRecording.state;
        stateManager.session = activeRecording.session;
        stateManager.session.tabId = recordingTab.id; // Update tab ID
        stateManager.stepSequence = activeRecording.stepSequence;
        storage.markLive(session.sessionId); // T-13

        // Restore badge
        if (activeRecording.state === 'recording') {
          await BadgeManager.setRecording(recordingTab.id);
        } else if (activeRecording.state === 'paused') {
          await BadgeManager.setPaused(recordingTab.id);
        }

        // P1-7: chrome.webRequest listeners are registered at runtime and are
        // NOT persisted across a service-worker restart. Recovery restored the
        // state manager, badge and content scripts but never re-armed API
        // capture, so ~30s of idle silently ended it for the rest of the
        // session with nothing in the UI to say so.
        try {
          const recoveredSettings = await settingsManager.get();
          if (recoveredSettings.captureApiCalls && activeRecording.state === 'recording') {
            ApiCapture.start(recordingTab.id, recoveredSettings);
            Logger.debug('🔄 API capture re-armed after worker restart');
          }
        } catch (apiErr) {
          Logger.warn('Could not re-arm API capture on recovery:', apiErr);
        }

        Logger.debug('✅ Recording session fully recovered');
      } catch (err) {
        Logger.error('Failed to restore recording state:', err);
        await addPendingFlush(session.sessionId);
        await markSessionIncomplete(session.sessionId);
        await clearActiveRecording();
      }
    } else {
      // Tab is gone - mark session as incomplete
      Logger.warn('⚠️ Recording tab no longer exists, marking session incomplete');
      await addPendingFlush(session.sessionId);
      await markSessionIncomplete(session.sessionId);
      await clearActiveRecording();

      try {
        await chrome.notifications.create('session-recovery-failed', {
          type: 'basic',
          iconUrl: 'src/assets/icons/icon128.png',
          title: 'TestSnapper - Recording Recovery Failed',
          message: `TestSnapper stopped when the tab closed. The steps recorded before that are saved — open TestSnapper to review or export them.`,
          priority: 1
        });
      } catch (notifErr) {
        Logger.warn('Could not show notification:', notifErr);
      }
    }
  } catch (err) {
    Logger.error('Failed to recover active recording:', err);
    // Clear corrupt active recording data
    await clearActiveRecording();
  }
})();

/**
 * BUG FIX: BUG-005 - Mark session as incomplete when recovery fails
 */
async function markSessionIncomplete(sessionId) {
  try {
    const session = await storage.getSession(sessionId);
    if (session) {
      // UX F-7: this used to prefix the name with "[INCOMPLETE] ". The name is
      // the session's identity everywhere — the popup list, the review page,
      // the export FILENAME and the title inside the DOCX/PDF — so a crash
      // stamped every deliverable. The flag below carries the same fact; the
      // popup and review page now surface it without touching the name.
      session.incomplete = true;
      await storage.updateSession(session);
    }
  } catch (err) {
    Logger.error('Failed to mark session incomplete:', err);
  }
}

// ==================== Badge Management ====================

/**
 * P0-3: every chrome.action.* call here rejects with "No tab with id: N." once
 * the tab is gone. These were awaited unguarded on the stop/pause/resume paths,
 * where the badge update sits BEFORE the session flush and the review-tab open —
 * so closing the recorded tab and then pressing Stop threw, and the session was
 * never written to disk (`addPendingFlush` and `tabs.create` are downstream of
 * the badge call). A cosmetic badge must never be able to abort a data path, so
 * failures are swallowed here rather than at six call sites.
 */
class BadgeManager {
  static async _apply(ops) {
    try {
      for (const op of ops) await op();
    } catch (err) {
      Logger.debug('Badge update skipped (tab likely closed):', err?.message);
    }
  }

  static async setRecording(tabId) {
    await BadgeManager._apply([
      () => chrome.action.setBadgeText({ text: '●', tabId }),
      // Recording = green (was red). #15803D keeps the white ● at 5.02:1.
      () => chrome.action.setBadgeBackgroundColor({ color: '#15803D', tabId }),
      () => chrome.action.setTitle({ title: 'TestSnapper - Recording', tabId })
    ]);
  }

  static async setPaused(tabId) {
    await BadgeManager._apply([
      () => chrome.action.setBadgeText({ text: '❚❚', tabId }),
      () => chrome.action.setBadgeBackgroundColor({ color: '#d97706', tabId }),
      () => chrome.action.setTitle({ title: 'TestSnapper - Paused', tabId })
    ]);
  }

  static async clear(tabId) {
    await BadgeManager._apply([
      () => chrome.action.setBadgeText({ text: '', tabId }),
      () => chrome.action.setTitle({ title: 'TestSnapper - Record UI Tests', tabId })
    ]);
  }
}

// ==================== Pending Flush Management ====================
// addPendingFlush / removePendingFlush imported from ../core/flush-utils.js

async function clearBufferForSession(sessionId) {
  await storage.clearSession(sessionId);
  await removePendingFlush(sessionId);
  Logger.debug(`[Background] Cleared buffer for session ${sessionId}`);
}

// ==================== Session Management ====================

/** The author last entered on a review page: the default for a new recording. */
async function lastAuthor() {
  try {
    const { lastAuthor: author } = await chrome.storage.local.get('lastAuthor');
    return typeof author === 'string' ? author : '';
  } catch (_) {
    return '';
  }
}

async function createSession(tabInfo) {
  const sessionId = Utils.generateUUID();
  const session = {
    sessionId,
    createdAt: new Date().toISOString(),
    // Report metadata (user-editable on the review page): startTime defaults
    // to the moment recording began; endTime is set when recording stops.
    startTime: new Date().toISOString(),
    author: await lastAuthor(),
    env: {
      url: sanitizeUrl(tabInfo.url), // T-02: the start URL skipped the SEC-1 sanitiser
      title: tabInfo.title,
      ua: navigator.userAgent,
      viewport: {
        width: tabInfo.width,
        height: tabInfo.height
      }
    },
    stepCount: 0,
    tabId: tabInfo.tabId
  };

  await storage.createSession(session);
  return session;
}

async function persistActiveRecording() {
  if (stateManager.state !== 'idle' && stateManager.session) {
    await chrome.storage.local.set({
      activeRecording: {
        state: stateManager.state,
        session: stateManager.session,
        stepSequence: stateManager.stepSequence
      }
    });
  } else {
    await clearActiveRecording();
  }
}

// ==================== Screenshot Management ====================

/**
 * Captures the current viewport screenshot and adds it as a step asset.
 *
 * @param {number} tabId - The tab ID to capture
 * @param {boolean} [isManual=true] - If true, bypass rate limiting; if false, apply 1-second debounce
 * @param {boolean} [forceAnyTab=false] - If true, allow screenshot from any tab; otherwise only recorded tab
 * @returns {Promise<{success: boolean, error?: string, step?: Object, skipped?: boolean}>}
 *
 * @note Captures the full visible viewport; redaction applies to recorded values only — on-screen PII in screenshots is not masked.
 */
async function captureScreenshot(tabId, isManual = true, forceAnyTab = false, trigger = null) {
  Logger.debug('📸 Screenshot capture requested for tab:', tabId, 'manual:', isManual);

  if (!stateManager.isRecording()) {
    Logger.error('❌ Not recording, cannot capture screenshot');
    return { success: false, error: 'Not recording' };
  }

  if (!stateManager.session) {
    Logger.error('❌ No active session');
    return { success: false, error: 'No active session', code: 'NO_SESSION' };
  }

  const recordedTabId = stateManager.session.tabId;
  if (!forceAnyTab && recordedTabId && tabId !== recordedTabId) {
    Logger.warn(`Screenshot skipped: tab ${tabId} is not the recorded tab ${recordedTabId}`);
    return { success: false, error: 'Tab mismatch' };
  }

  // Rate limiting applies to auto-screenshots only; manual screenshots bypass it
  if (!isManual && !stateManager.canTakeScreenshot()) {
    Logger.debug('⏸️ Auto-screenshot rate limited');
    // CNT-MED-003: Notify content script to show visual feedback
    chrome.tabs.sendMessage(tabId, { action: 'screenshotRateLimited' }).catch(() => {});
    return { success: false, error: 'Rate limited' };
  }

  // SEC-002: this used to only guard auto-screenshots — a manual capture
  // (Ctrl+Shift+S) taken while a password/token field is focused recorded
  // the plaintext value on-screen just as unredacted as an auto one. Manual
  // captures still get a clear toast explaining the skip, since silently
  // doing nothing to an explicit user action reads as broken.
  if (await isSensitiveFieldFocused(tabId)) {
    Logger.debug(`🔒 ${isManual ? 'Manual' : 'Auto'}-screenshot suppressed — sensitive field is active`);
    if (isManual) {
      chrome.tabs.sendMessage(tabId, { action: 'screenshotBlockedSensitive' }).catch(() => {});
    }
    return { success: false, error: 'Sensitive field active' };
  }

  try {
    const tab = await chrome.tabs.get(tabId);

    if (!tab || !tab.windowId) {
      throw new Error('Invalid tab or window ID');
    }

    if (isManual) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } else if (!tab.active) {
      // FD-1: captureVisibleTab captures whatever tab is VISIBLE in the window.
      // If the recorded tab is backgrounded, an auto capture would photograph an
      // unrelated tab (mail, banking, …) into the session. Skip instead.
      Logger.debug('⏸️ Auto-screenshot skipped — recorded tab is not the active tab');
      return { success: false, error: 'Recorded tab not visible' };
    }

    await chrome.tabs.sendMessage(tabId, { action: 'beforeScreenshot' }).catch(() => { });

    // T-05: beforeScreenshot hides the floating panel. afterScreenshot used to
    // be sent only after a successful capture, so any failure in between
    // (Chrome's captures-per-second limit, the tab closing, a protected page)
    // left the panel — and its Stop button — hidden for the rest of the
    // recording. Always restore it.
    let settings;
    let dataUrl;
    try {
      await new Promise(resolve => setTimeout(resolve, 150));

      settings = await settingsManager.get();

      // Smart capture: PNG (lossless) by default, JPEG-high as user option
      let captureOptions;
      if (settings.screenshotFormat === 'jpeg-high') {
        const quality = Math.round((settings.imageQuality || 0.92) * 100);
        captureOptions = { format: 'jpeg', quality: quality };
      } else {
        captureOptions = { format: 'png' };
      }

      dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, captureOptions);
    } finally {
      chrome.tabs.sendMessage(tabId, { action: 'afterScreenshot' }).catch(() => { });
    }

    // Validate screenshot data URL format
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      throw new Error('Screenshot capture returned invalid data URL format');
    }

    // Additional validation
    const base64Match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
    if (!base64Match) {
      throw new Error('Screenshot data URL has invalid format');
    }

    stateManager.markScreenshotTaken();
    stateManager.screenshotCount++;

    const sequence = await stateManager.incrementStepCount();

    const step = {
      id: Utils.generateUUID(),
      sessionId: stateManager.session.sessionId,
      sequence: sequence,
      action: 'screenshot',
      fieldName: 'Screenshot',
      // Distinguish the automatic sources so a navigation-triggered capture is
      // never mislabeled "Auto Screenshot" (the periodic auto-capture).
      targetLabel: isManual
        ? 'Manual Screenshot'
        : (trigger === 'navigation' ? 'Navigation Screenshot' : 'Auto Screenshot'),
      screenshotTrigger: isManual ? 'manual' : (trigger || 'auto'),
      url: sanitizeUrl(tab.url), // SEC-1: strip tokens from the captured tab URL
      value: null,
      isSensitive: false,
      isManual: isManual,
      hasScreenshot: true
    };

    if (settings.includeTimestamp !== false) {
      step.timestamp = new Date().toISOString();
    }

    await storage.addStep(step);

    // T-15: no export uses more than 1920px, so don't store more than that.
    const storedDataUrl = await ImageProcessor.downscaleForStorage(dataUrl, {
      quality: settings.imageQuality || 0.92
    });

    await storage.addAsset({
      id: Utils.generateUUID(),
      sessionId: stateManager.session.sessionId,
      stepId: step.id,
      type: 'screenshot',
      dataUrl: storedDataUrl,
      createdAt: new Date().toISOString()
    });

    await storage.updateSession(stateManager.session);
    await persistActiveRecording();

    return { success: true, stepId: step.id };
  } catch (error) {
    Logger.error('❌ Screenshot capture failed:', error);
    if (isStorageFull(error)) return await handleStorageFull();
    return { success: false, error: error.message };
  }
}

/**
 * T-04: true for the error StorageManager throws once the store is past the
 * critical quota threshold (QuotaMonitor names it StorageQuotaExceeded), and
 * for Chrome's own quota error should a write get that far.
 * @param {Error} error
 * @returns {boolean}
 */
function isStorageFull(error) {
  return error?.name === 'StorageQuotaExceeded' || /QUOTA_BYTES|quota exceeded/i.test(error?.message || '');
}

/**
 * T-04: storage is full, so nothing more can be saved. Every step used to be
 * dropped with only a log line while the panel and popup kept saying
 * Recording. Pause instead, and tell the page and the popup why.
 * @returns {Promise<{success: false, error: string, code: string}>}
 */
async function handleStorageFull() {
  const tabId = stateManager.session?.tabId;
  if (tabId && stateManager.isRecording()) {
    await pauseRecording(tabId);
    chrome.tabs.sendMessage(tabId, { action: 'storageFull' }).catch(() => {});
  }
  chrome.runtime.sendMessage({ action: 'storageFull' }).catch(() => {});
  return { success: false, error: 'Storage full', code: 'STORAGE_FULL' };
}

// ==================== API Call Capture (webRequest) ====================

/**
 * Captures XHR/fetch requests on the recorded tab as 'apicall' steps while
 * recording, gated by the captureApiCalls / captureFailedCalls / captureAllCalls
 * settings. Observation-only — reads method/url/status/type, never request or
 * response bodies, so payloads are not captured.
 *
 * Decision logic (master captureApiCalls must be on):
 *   captureFailedCalls (and not captureAllCalls) → record only failures
 *   captureAllCalls, or neither sub-flag          → record all requests
 *
 * Listeners are attached at runtime, so they last only as long as this worker.
 * They are re-attached on resume and, after a worker restart mid-recording,
 * by the recovery path (P1-7). While recording, the content script's 15 s
 * session check keeps the worker awake.
 */
const ApiCapture = {
  _attached: false,
  _tabId: null,
  _settings: null,
  _onCompleted: null,
  _onError: null,

  start(tabId, settings) {
    this.stop();
    if (!settings || !settings.captureApiCalls) return;
    if (typeof chrome === 'undefined' || !chrome.webRequest) return;

    this._tabId = tabId;
    this._settings = settings;

    const filter = { urls: ['<all_urls>'], tabId, types: ['xmlhttprequest'] };

    this._onCompleted = (details) => {
      const ok = details.statusCode < 400;
      this._maybeRecord(details, details.statusCode, ok);
    };
    this._onError = (details) => {
      this._maybeRecord(details, 0, false);
    };

    try {
      chrome.webRequest.onCompleted.addListener(this._onCompleted, filter);
      chrome.webRequest.onErrorOccurred.addListener(this._onError, filter);
      this._attached = true;
      Logger.debug('🌐 API capture attached for tab', tabId);
    } catch (err) {
      Logger.warn('API capture failed to attach:', err);
    }
  },

  stop() {
    if (this._attached) {
      try {
        if (this._onCompleted) chrome.webRequest.onCompleted.removeListener(this._onCompleted);
        if (this._onError) chrome.webRequest.onErrorOccurred.removeListener(this._onError);
      } catch (_) { /* listeners already gone */ }
    }
    this._attached = false;
    this._tabId = null;
    this._settings = null;
    this._onCompleted = null;
    this._onError = null;
  },

  _shouldRecord(ok) {
    return shouldRecordRequest(null, this._settings, ok);
  },

  async _maybeRecord(details, status, ok) {
    if (!stateManager.isRecording()) return;
    if (!this._shouldRecord(ok)) return;
    try {
      const method = (details.method || 'GET').toUpperCase();
      // T-81: the path can carry personal data and tokens too (/users/jane@acme.com, /reset/<token>).
      const displayUrl = maskUrlPath(ApiCapture._stripQuery(details.url));
      const sequence = await stateManager.incrementStepCount();
      const step = {
        id: Utils.generateUUID(),
        sessionId: stateManager.session.sessionId,
        sequence,
        action: 'apicall',
        fieldName: 'API Call',
        targetLabel: method,
        url: maskUrlPath(sanitizeUrl(details.url)), // SEC-6 + T-81: tokens and PII out of request URLs
        value: method,
        apiStatus: ok ? status : (status || 'failed'),
        isSensitive: false,
        isManual: false,
        hasScreenshot: false,
        description: `${method} ${displayUrl} → ${ok ? status : (status || 'failed')}`
      };
      if (this._settings && this._settings.includeTimestamp !== false) {
        step.timestamp = new Date().toISOString();
      }

      await storage.addStep(step);
      await storage.updateSession(stateManager.session);
      await persistActiveRecording();
      broadcastSessionChange(stateManager.session.sessionId, 'steps_changed');
    } catch (err) {
      Logger.warn('API capture step failed:', err);
    }
  },

  _stripQuery(url) {
    try {
      const u = new URL(url);
      return u.origin + u.pathname;
    } catch (_) {
      return (url || '').split('?')[0];
    }
  }
};

// ==================== Recording Actions ====================

async function startRecording(tabId, tabInfo) {
  if (!stateManager.isIdle()) {
    return { success: false, error: 'Already recording' };
  }

  // Reset duplicate tracker for new session
  _lastAddedStep = null;

  // P1-5: hoisted out of the try so the catch can clean up the session row it
  // created before the failure point.
  let session = null;

  try {
    // Add tabId to tabInfo
    tabInfo.tabId = tabId;

    session = await createSession(tabInfo);
    stateManager.startRecording(session);
    storage.markLive(session.sessionId); // T-13
    await persistActiveRecording();

    await BadgeManager.setRecording(tabId);
    await registerRecorderScripts(); // T-17: pages loaded from now on get the recorder

    // Ping first to skip re-injection if content scripts are already loaded
    let alreadyLoaded = false;
    try {
      await chrome.tabs.sendMessage(tabId, { action: 'ping' });
      alreadyLoaded = true;
    } catch (_) {
      // Not loaded yet
    }

    if (!alreadyLoaded) {
      try {
        await chrome.scripting.executeScript({
          // T-17: no static content script exists in iframes any more either.
          target: { tabId, allFrames: true },
          files: CONTENT_SCRIPT_FILES
        });
      } catch (injectErr) {
        if (!injectErr.message?.includes('already')) {
          throw injectErr;
        }
      }
    }

    await new Promise(resolve => setTimeout(resolve, 100));

    const settings = await settingsManager.get();
    await chrome.tabs.sendMessage(tabId, {
      action: 'startRecording',
      sessionId: session.sessionId,
      session: session,
      settings: settings
    });

    // API call capture (gated on captureApiCalls inside start())
    ApiCapture.start(tabId, settings);

    Logger.debug('✅ Recording started:', session.sessionId);
    return { success: true, sessionId: session.sessionId };

  } catch (error) {
    Logger.error('Failed to start recording:', error);
    stateManager.stopRecording();
    await persistActiveRecording();
    // P1-5: the session row and the badge were both created before the throw
    // point, and neither was undone — so a failed start (e.g. a file:// page
    // without "Allow access to file URLs") left the tab showing a red
    // RECORDING badge indefinitely and an empty session in the export dropdown,
    // counting against maxSessions forever.
    await BadgeManager.clear(tabId);
    ApiCapture.stop();
    if (session?.sessionId) {
      try {
        await storage.clearSession(session.sessionId);
      } catch (cleanupErr) {
        Logger.warn('Could not clean up orphaned session after failed start:', cleanupErr);
      }
    }
    return { success: false, error: error.message };
  }
}

async function pauseRecording(tabId) {
  if (!stateManager.isRecording()) {
    return { success: false, error: 'Not recording' };
  }

  // T-51: commit text typed just before Pause while addStep still accepts it
  // (as stopRecording does); it used to arrive after the pause and be dropped.
  await flushPendingInputs(stateManager.session?.tabId ?? tabId);
  if (!stateManager.isRecording()) {
    return { success: false, error: 'Not recording' };
  }

  stateManager.pauseRecording();
  await persistActiveRecording();
  await BadgeManager.setPaused(tabId);
  ApiCapture.stop();

  try {
    await chrome.tabs.sendMessage(tabId, { action: 'pauseRecording' });
  } catch (err) {
    Logger.warn('Could not notify content script of pause:', err);
  }

  return { success: true };
}

async function resumeRecording(tabId) {
  if (stateManager.state !== 'paused') {
    return { success: false, error: 'Not paused' };
  }

  stateManager.resumeRecording();
  await persistActiveRecording();
  await BadgeManager.setRecording(tabId);
  ApiCapture.start(tabId, await settingsManager.get());

  try {
    await chrome.tabs.sendMessage(tabId, { action: 'resumeRecording' });
  } catch (err) {
    Logger.warn('Could not notify content script of resume:', err);
  }

  return { success: true };
}

/**
 * Ask the recorded tab to commit typed input still waiting on its debounce.
 * Resolves after the content script has stored those steps, when no frame has
 * anything pending, or after FLUSH_TIMEOUT_MS — whichever comes first.
 * @param {number} tabId
 * @returns {Promise<void>}
 */
async function flushPendingInputs(tabId) {
  const FLUSH_TIMEOUT_MS = 1500;
  if (!tabId || stateManager.state !== 'recording') return;
  try {
    await Promise.race([
      chrome.tabs.sendMessage(tabId, { action: 'flushPendingInputs' }),
      new Promise(resolve => setTimeout(resolve, FLUSH_TIMEOUT_MS))
    ]);
  } catch (err) {
    // "Receiving end does not exist" / "message port closed": nothing pending.
    Logger.debug('flushPendingInputs: no pending input to commit', err?.message);
  }
}

/**
 * T-03: is a password/payment field focused anywhere in the tab, including
 * inside iframes (embedded card forms)?
 *
 * Every frame reports { sensitive, focused } via testSnapperFocusState().
 * When the page has keyboard focus, only the focused frame chain reports
 * `focused`, and only its innermost frame's activeElement is a real field —
 * so that frame decides. When no frame has focus (e.g. the popup does), fall
 * back to "any frame with a sensitive field selected": it may skip a capture
 * that would have been safe, which is the right way to be wrong here.
 * @param {number} tabId
 * @returns {Promise<boolean>}
 */
async function isSensitiveFieldFocused(tabId) {
  let states;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => (typeof testSnapperFocusState === 'function' ? testSnapperFocusState() : null)
    });
    states = results.map(r => r.result).filter(Boolean);
  } catch (err) {
    // Page we can't script (chrome://, Web Store) — fall back to asking the tab.
    try {
      const reply = await chrome.tabs.sendMessage(tabId, { action: 'isSensitiveFieldActive' });
      return !!reply?.sensitive;
    } catch (_) {
      return false; // no content script at all: nothing we could have masked either
    }
  }
  const focused = states.filter(s => s.focused);
  return (focused.length ? focused : states).some(s => s.sensitive);
}

async function stopRecording(tabId) {
  if (stateManager.isIdle()) {
    return { success: false, error: 'Not recording' };
  }

  // Let the page commit text typed within the last 800ms (still debounced)
  // while addStep will still accept it. Bounded: a field-name prompt opened by
  // that commit must not hold the stop hostage.
  await flushPendingInputs(stateManager.session?.tabId ?? tabId);
  // A second stop (double-click, shortcut + panel) may have finished while
  // this one waited on the page.
  if (stateManager.isIdle()) {
    return { success: false, error: 'Not recording' };
  }

  try {
    // Capture the session reference BEFORE stopRecording() clears it, so we
    // can stamp the true stop moment as the report's default End Time.
    const endingSession = stateManager.session;
    const sessionId = stateManager.stopRecording();

    // T-13: steps were stored uncompressed while recording; compress them now.
    try {
      await storage.finalizeSession(sessionId);
    } catch (err) {
      Logger.warn('Failed to compress session steps (kept uncompressed):', err);
    }

    if (endingSession) {
      endingSession.endTime = new Date().toISOString();
      try {
        await storage.updateSession(endingSession);
      } catch (err) {
        Logger.warn('Failed to persist session endTime:', err);
      }
    }

    await persistActiveRecording();
    await BadgeManager.clear(tabId);
    ApiCapture.stop();

    try {
      await chrome.tabs.sendMessage(tabId, { action: 'stopRecording' });
    } catch (err) {
      Logger.debug('Content script not responding, continuing...');
    }

    // Do NOT call cleanupOrphans() here. storage.init() already invokes _autoCleanupCheck()
    // which enforces the 7-day gate. Unconditional cleanup would spike memory usage.

    // Check autoSave — if disabled, discard the session immediately
    const settings = await settingsManager.get();
    if (settings.autoSave === false) {
      Logger.debug('⚠️ autoSave=false — discarding session:', sessionId);
      try {
        await storage.clearSession(sessionId);
      } catch (err) {
        Logger.warn('Failed to discard session after stop:', err);
      }
      broadcastSessionChange(sessionId, 'deleted');
      return { success: true, sessionId, discarded: true };
    }

    // Enforce maxSessions limit — delete oldest sessions beyond the cap
    let prunedCount = 0;
    try {
      const allSessions = await storage.getAllSessions();
      const maxSessions = settings.maxSessions || 25;
      if (allSessions.length > maxSessions) {
        const sorted = allSessions.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
        const toDelete = sorted.slice(0, allSessions.length - maxSessions);
        for (const old of toDelete) {
          Logger.warn(`⚠️ maxSessions limit (${maxSessions}) reached — pruning session: ${old.sessionId} (created: ${old.createdAt})`);
          await storage.clearSession(old.sessionId);
          broadcastSessionChange(old.sessionId, 'deleted');
          Logger.debug('🗑️ Pruned old session:', old.sessionId);
        }
        // P2-12: this pruning was visible only in a Logger.warn nobody reads.
        // The setting is labelled as a retention cap, so lowering it from 100
        // to 10 silently destroyed 90 finished recordings at the next Stop —
        // no prompt, no undo, no notification. Say it happened.
        prunedCount = toDelete.length;
      }
    } catch (err) {
      Logger.warn('Session limit enforcement failed:', err);
    }

    // Add to pending flush list so window contexts know to flush to disk
    if (sessionId) {
      await addPendingFlush(sessionId);
      // Broadcast flush request to any already-open popup/review pages.
      // The review tab created below opens AFTER this broadcast and will not
      // receive it; instead it reads PENDING_FLUSH_KEY via getPendingFlush on
      // load, which is why addPendingFlush must be awaited before tab creation.
      chrome.runtime.sendMessage({
        action: 'flushRecordingBuffer',
        sessionId
      }).catch(() => { }); // No listeners is fine — safety net on next popup open
    }

    Logger.debug('✅ Recording stopped:', sessionId);
    broadcastSessionChange(sessionId, 'created');

    if (sessionId) {
      const reviewUrl = chrome.runtime.getURL(
        `src/ui/review/review-standalone.html?sessionId=${sessionId}`
      );
      await chrome.tabs.create({ url: reviewUrl });
    }

    return { success: true, sessionId, prunedCount };
  } catch (error) {
    Logger.error('Failed to stop recording:', error);
    stateManager.stopRecording();
    await persistActiveRecording();
    return { success: false, error: error.message };
  }
}

// T-83: closing the recorded tab left the recording running with nowhere to
// record and nothing on screen to say so. Stop it, which keeps every step and
// opens the review page, and say why.
chrome.tabs?.onRemoved?.addListener(async (tabId) => {
  try {
    await recoveryReady;
    if (stateManager.isIdle() || stateManager.session?.tabId !== tabId) return;
    const result = await stopRecording(tabId);
    if (result && result.success) {
      chrome.notifications?.create('recorded-tab-closed', {
        type: 'basic',
        iconUrl: 'src/assets/icons/icon128.png',
        title: 'TestSnapper - Recording stopped',
        message: 'The recorded tab was closed, so the recording was stopped. Your steps are saved.'
      })?.catch?.(() => { });
    }
  } catch (err) {
    Logger.warn('Stopping after the recorded tab closed failed:', err);
  }
});

// ==================== Step Management ====================

// Track the last step to detect consecutive duplicates at the background level
/** T-25: longest stored text per step field; longer values are truncated. */
const STEP_TEXT_LIMITS = { value: 5000, fieldName: 200, targetLabel: 500, url: 2048 };

let _lastAddedStep = null;
let _lastAddedAt = 0;
let _addStepQueue = Promise.resolve();

/** T-50: run addStep calls one at a time, in the order the messages arrived. */
function enqueueAddStep(stepData, senderTabId) {
  const run = _addStepQueue.then(() => addStep(stepData, senderTabId));
  _addStepQueue = run.catch(() => {});
  return run;
}

async function addStep(stepData, senderTabId) {
  // Reject steps when not actively recording (e.g. paused) — MED-001
  if (stateManager.state !== 'recording') {
    return { success: false, error: 'Not recording', code: 'NOT_RECORDING' };
  }

  // [FUNC-002]: Only accept steps from the recorded tab
  if (senderTabId && stateManager.session?.tabId && senderTabId !== stateManager.session.tabId) {
    Logger.warn(`addStep: ignored step from tab ${senderTabId}, recorded tab is ${stateManager.session.tabId}`);
    return { success: false, error: 'Wrong tab', code: 'WRONG_TAB' };
  }

  if (!stateManager.session) {
    Logger.error('❌ No active session - rejecting step');
    return { success: false, error: 'No active session', code: 'NO_SESSION' };
  }

  try {
    const settings = await settingsManager.get();

    // Server-side consecutive duplicate detection (gated on smartDedup setting)
    if (settings.smartDedup !== false && _isConsecutiveDuplicate(stepData, _lastAddedStep, Date.now() - _lastAddedAt)) {
      Logger.debug('⏭️ Skipping consecutive duplicate step:', stepData.action, stepData.fieldName);
      return { success: true, skipped: true };
    }
    const sequence = await stateManager.incrementStepCount();

    // T-25: the caller's data used to be spread LAST, so a page could
    // overwrite the step's own id, session and sequence. Identity fields win
    // now, and free-text fields are capped so synthetic multi-MB values can't
    // flood storage.
    const step = {
      ...stepData,
      id: Utils.generateUUID(),
      sessionId: stateManager.session.sessionId,
      sequence: sequence
    };
    for (const [field, max] of Object.entries(STEP_TEXT_LIMITS)) {
      if (typeof step[field] === 'string' && step[field].length > max) {
        step[field] = step[field].slice(0, max) + '…';
      }
    }

    if (settings.includeTimestamp !== false) {
      step.timestamp = new Date().toISOString();
    }

    // 1.1.11: locators are kept only while Capture locators is on.
    if (settings.captureLocators !== true) delete step.locators;

    // SEC-1/SEC-2: sanitize URLs + PII backstop before the step touches storage.
    sanitizeStepForStorage(step);

    _lastAddedStep = stepData;
    _lastAddedAt = Date.now();

    await storage.addStep(step);
    await storage.updateSession(stateManager.session);
    await persistActiveRecording();

    return { success: true, step };
  } catch (error) {
    Logger.error('Failed to add step:', error);
    if (isStorageFull(error)) return await handleStorageFull();
    return { success: false, error: error.message };
  }
}

// ==================== Export Management ====================
// FUNC-017: there is no background export path. Both the popup and the
// review page export locally through their own ExportService instance
// (src/core/export-service.js); nothing in this file's message handler is
// ever invoked for exports. The dead exportSession()/getScreenshot()
// handlers and the write-only 'activeExport' key were removed here.

// ==================== Message Handler Helpers ====================

/**
 * [MED] FUNC-016 + [LOW] SEC-005:
 * - For content-script senders, always use sender.tab.id (never trust message.tabId).
 * - For popup/review-page senders (no sender.tab), honour message.tabId only when
 *   sender.id === chrome.runtime.id (own extension), otherwise fall back to
 *   stateManager.session?.tabId to avoid acting on the active tab instead of the
 *   recorded tab.
 */
async function getSenderTabId(sender, message) {
  // Extension page hosted in a TAB (popup.html or review page opened/pinned as
  // a tab, or e2e tests): it has sender.tab like a content script, but it is
  // our own trusted UI. This check must come BEFORE the "trust sender.tab.id"
  // branch below — otherwise a popup/review page that happens to be hosted in
  // a real tab gets misread as "a content script reporting on itself", and a
  // tabId-less call like getState() resolves to the popup's OWN tab instead
  // of the recorded tab (FUNC-002 regression: a fresh popup polling getState()
  // saw its own idle tab instead of the actual recording).
  const extensionOrigin = chrome.runtime.getURL('');
  const isExtensionUI = sender?.id === chrome.runtime.id && sender?.url?.startsWith(extensionOrigin);
  if (isExtensionUI) {
    // Honor an explicit tabId (e.g. startRecording targeting a specific tab).
    if (message?.tabId) return message.tabId;
    // No explicit tabId (e.g. getState()) — fall back to the recorded tab
    // rather than this page's own hosting tab.
    if (stateManager.session?.tabId) return stateManager.session.tabId;
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return activeTab?.id;
  }

  // Content script — always trust the sender's own tab (never message.tabId — SEC-005)
  if (sender?.tab?.id) return sender.tab.id;

  // Fall back to the recorded tab instead of the active tab to avoid FUNC-016 issues
  if (stateManager.session?.tabId) return stateManager.session.tabId;

  // Last resort: active tab (legacy behaviour, rarely hit now)
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return activeTab?.id;
}

// ==================== Runtime Message Handler ====================

/** T-80: the messages a content script may send. */
const CONTENT_SCRIPT_ACTIONS = new Set([
  'addStep', 'getState', 'captureScreenshot', 'pauseRecording', 'resumeRecording',
  'stopRecording', 'getFrameLabel'
]);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (sender.id !== chrome.runtime.id) {
      Logger.warn('Rejected message from unknown sender:', sender.id);
      sendResponse({ success: false, error: 'Unauthorized' });
      return;
    }

    // T-80: content scripts run inside every page and frame loaded while
    // recording. They get only the messages recording needs; deleting,
    // restoring, listing or reading other sessions and changing settings is
    // for the extension's own pages.
    const extensionOrigin = chrome.runtime.getURL('');
    const fromExtensionUI = typeof sender.url === 'string' && sender.url.startsWith(extensionOrigin);
    if (!fromExtensionUI) {
      const allowed = CONTENT_SCRIPT_ACTIONS.has(message?.action) ||
        (message?.action === 'getSession' && !!stateManager.session &&
          message.sessionId === stateManager.session.sessionId);
      if (!allowed) {
        Logger.warn('Rejected message from a content script:', message?.action);
        sendResponse({ success: false, error: 'Not allowed from a web page' });
        return;
      }
    }

    try {
      await recoveryReady;

      let response;
      const tabId = await getSenderTabId(sender, message);

      switch (message.action) {
        case 'startRecording':
          response = await startRecording(tabId, message.tabInfo);
          break;

        case 'pauseRecording':
          response = await pauseRecording(tabId);
          break;

        case 'resumeRecording':
          response = await resumeRecording(tabId);
          break;

        case 'stopRecording':
          response = await stopRecording(tabId);
          break;

        case 'addStep':
          // Pass content-script's tab ID for FUNC-002 validation. T-50: steps
          // are stored strictly in arrival order (Enter sends its text and the
          // keypress back to back).
          response = await enqueueAddStep(message.stepData, sender?.tab?.id);
          break;

        case 'getState': {
          // Include settings so content scripts can re-arm auto-screenshot and
          // navigation options after a page load (P0-6: settings were lost on
          // every navigation because getState never carried them).
          let stateSettings = {};
          try {
            stateSettings = await settingsManager.get();
          } catch (_) { /* defaults */ }

          // FUNC-002: a content script in a tab that isn't the recorded tab
          // must not be told a session is active — addStep already rejects
          // its steps server-side, but without this check its panel/heartbeat
          // would still light up first. The popup has no real tabId of its
          // own (getSenderTabId falls back to the recorded tab for it), so
          // this only ever filters out foreign content-script tabs.
          const rawState = stateManager.getState();
          const isRecordedTab = !rawState.session || rawState.session.tabId === tabId;
          response = {
            ...(isRecordedTab ? rawState : { state: 'idle', session: null, stepCount: 0, screenshotCount: 0 }),
            settings: stateSettings
          };
          break;
        }

        case 'captureScreenshot':
          if (!tabId) throw new Error('No tab context for screenshot');
          // message.isManual is false for auto/navigation captures, true (default) for manual.
          // message.trigger ('navigation') distinguishes the automatic sources for labeling.
          response = await captureScreenshot(tabId, message.isManual !== false, false, message.trigger || null);
          break;

        case 'getAllSessions': {
          let sessions = await storage.getAllSessions();
          sessions.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
          response = { success: true, sessions };
          break;
        }

        case 'getSession': {
          const session = await storage.getSession(message.sessionId);
          // session may be null if it was deleted; only enrich a real object.
          if (session && stateManager.session && stateManager.session.sessionId === message.sessionId) {
            session.startTime = stateManager.session.createdAt;
          }
          response = { success: true, session };
          break;
        }

        case 'getSessionSteps': {
          let steps = await storage.getSteps(message.sessionId);
          steps.sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
          response = { success: true, steps };
          break;
        }

        case 'deleteSession':
          await storage.clearSession(message.sessionId);
          broadcastSessionChange(message.sessionId, 'deleted');
          response = { success: true };
          break;

        case 'clearAllSessions': {
          const allSessions = await storage.getAllSessions();
          for (const sessionItem of allSessions) {
            await storage.clearSession(sessionItem.sessionId);
            broadcastSessionChange(sessionItem.sessionId, 'deleted');
          }
          response = { success: true };
          break;
        }

        case 'updateSessionName':
          await storage.updateSessionName(message.sessionId, message.sessionName);
          chrome.runtime.sendMessage({
            action: 'sessionNameUpdated',
            sessionId: message.sessionId,
            sessionName: message.sessionName
          }).catch(() => { });
          broadcastSessionChange(message.sessionId, 'updated');
          response = { success: true };
          break;

        case 'updateAllSteps':
          await storage.updateAllSteps(message.sessionId, message.steps);
          broadcastSessionChange(message.sessionId, 'steps_changed');
          response = { success: true };
          break;

        case 'getSettings': {
          const settings = await settingsManager.get();
          response = { success: true, settings };
          break;
        }

        case 'saveSettings':
          await settingsManager.save(message.settings);
          response = { success: true };
          break;

        // New action for storage usage monitoring
        case 'getStorageUsage': {
          const usage = await storage.getStorageUsage();
          response = { success: true, usage };
          break;
        }

        // STR-MED-003: Backup/Restore functionality
        case 'exportAllData': {
          const exportData = await storage.exportAllData();
          response = { success: true, data: exportData };
          break;
        }

        case 'importAllData':
          if (!message.data || !message.data.sessions || !message.data.meta) {
            response = { success: false, error: 'Invalid import data: missing required fields' };
            break;
          }
          await storage.importData(message.data);
          response = { success: true };
          break;

        // Filesystem storage: clear buffer after successful flush to disk
        case 'clearBuffer':
          await clearBufferForSession(message.sessionId);
          response = { success: true };
          break;

        // Filesystem storage: get buffered session data for flushing
        case 'getBufferedSession': {
          const bufferedSession = await storage.getSession(message.sessionId);
          if (bufferedSession) {
            const bufferedSteps = bufferedSession.steps || await storage.getSteps(message.sessionId);
            const bufferedAssets = bufferedSession.assets || await storage.getAllAssets(message.sessionId);
            response = { success: true, session: bufferedSession, steps: bufferedSteps, assets: bufferedAssets };
          } else {
            response = { success: false, error: 'Session not found in buffer' };
          }
          break;
        }

        // Filesystem storage: get pending flush list
        case 'getPendingFlush': {
          const pending = await getPendingFlush();
          response = { success: true, pending };
          break;
        }

        // Cross-frame label resolution: relay request to main frame
        case 'getFrameLabel':
          try {
            const frameTab = sender.tab;
            if (frameTab && frameTab.id) {
              const frameResult = await chrome.tabs.sendMessage(frameTab.id, {
                action: 'getIframeLabel',
                frameUrl: message.frameUrl
              }, { frameId: 0 });
              response = frameResult || { label: null };
            } else {
              response = { label: null };
            }
          } catch (frameErr) {
            response = { label: null };
          }
          break;

        default:
          response = { success: false, error: 'Unknown action' };
      }

      sendResponse(response);
    } catch (error) {
      Logger.error('Error handling message:', error);
      sendResponse({ success: false, error: error.message });
    }
  })();

  return true;
});

// ==================== Keyboard Shortcut Handler ====================

chrome.commands?.onCommand.addListener(async (command) => {
  await recoveryReady;

  const recordedTabId = stateManager.session?.tabId;

  if (command === 'capture_screenshot' || command === '_execute_action') {
    try {
      // Screenshot must target the recorded tab, not the currently active tab
      if (!recordedTabId) {
        Logger.warn('No recorded tab for screenshot command');
        return;
      }
      const result = await captureScreenshot(recordedTabId, true);
      if (!result.success) {
        Logger.warn('Screenshot command failed:', result.error);
      }
    } catch (err) {
      Logger.error('Error handling screenshot command:', err);
    }
  }

  if (command === 'toggle_recording') {
    if (!recordedTabId) return;
    if (stateManager.state === 'recording') {
      await pauseRecording(recordedTabId);
    } else if (stateManager.state === 'paused') {
      await resumeRecording(recordedTabId);
    }
  }

  if (command === 'stop_recording') {
    if (!recordedTabId) return;
    await stopRecording(recordedTabId);
  }
});

chrome.runtime.onSuspend.addListener(() => {
  Logger.debug('⚠️ Service worker suspending - persisting state');
  // Best-effort: onSuspend cannot be awaited; state changes persist eagerly on each mutation
  persistActiveRecording();
});

Logger.debug('✅ TestSnapper background service worker initialized');
