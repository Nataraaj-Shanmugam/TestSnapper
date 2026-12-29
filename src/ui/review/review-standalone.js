/**
 * Review Session Page - WITH ADD STEP FEATURE + DND + FILTER + HISTORY + PROGRESS
 * Proper export flow through background script
 *
 * Fixes applied:
 *  1. Screenshot rendering: chrome.storage.local serialises to JSON, so Blob
 *     objects come back as plain `{}`.  The code now falls back to `asset.data`
 *     (the persisted base64 data-URL string) when `asset.blob` is missing or
 *     not a real Blob.
 *  2. Step-card alignment: `.step-top` now uses `align-items: flex-start`
 *     instead of `center` so the checkbox, drag-handle, and delete button
 *     stay pinned to the top of the card regardless of screenshot height.
 */

import { FSStorageManager } from '../../core/fs-storage.js';
import { ExportService, exportCancelledError } from '../../core/export-service.js';
import { Utils } from '../../core/utils.js';
import { hasLocators, describeLocatorContext, statusLabel } from '../../core/locator-utils.js';
import { Logger } from '../../core/logger.js';
import { ImageProcessor } from '../../core/image-processor.js';
import { setupTheme, applyTheme } from '../theme.js';

// ==================== Initialize Services ====================

const storage = new FSStorageManager();
const exportService = new ExportService(storage);

let sessionId = null;
let sessionData = null;
let stepsData = [];

// Filters
let searchTerm = '';
let filterAction = 'all';

// History (undo/redo)
let history = [];
let historyIndex = -1;
const MAX_HISTORY = 50;

// UX-017: screenshot assets captured at delete time, keyed by stepId, so an
// undo can restore one even if it's since been swept by the orphan cleaner.
// Deliberately independent of the history array index — deleteStep() never
// actually removes the asset immediately (it's an orphan-cleanup candidate),
// so this only ever does real work in that edge case; it's a no-op otherwise.
const _recentlyDeletedAssets = new Map();

// Drag state
let draggedStepId = null;

// PERF-008: Screenshot asset cache — loaded once per session, invalidated on add/delete
let _assetCache = null;

// ==================== UI Elements ====================

const messageDiv = document.getElementById('message');
const sessionNameInput = document.getElementById('sessionName');
const sessionAuthorInput = document.getElementById('sessionAuthor');
const sessionStartTimeInput = document.getElementById('sessionStartTime');
const sessionEndTimeInput = document.getElementById('sessionEndTime');
// E-2: optional report fields — [input id, session key].
const REPORT_INPUTS = [
  ['sessionTestCaseId', 'testCaseId'],
  ['sessionBuild', 'buildVersion'],
  ['sessionTestEnvironment', 'testEnvironment'],
  ['sessionTicket', 'ticketRef']
];
const sessionStepCount = document.getElementById('sessionStepCount');
const stepsContainer = document.getElementById('stepsContainer');
const bulkDeleteBtn = document.getElementById('bulkDeleteBtn');
const saveExportBtn = document.getElementById('saveExportBtn');
const cancelBtn = document.getElementById('cancelBtn');
const exportFormatSelect = document.getElementById('exportFormat');

// Add Step Modal elements
const addStepModal = document.getElementById('addStepModal');
const newStepDescription = document.getElementById('newStepDescription');
const newStepAction = document.getElementById('newStepAction');
const screenshotUpload = document.getElementById('screenshotUpload');
const screenshotInput = document.getElementById('screenshotInput');
const screenshotPreview = document.getElementById('screenshotPreview');
const cancelAddStep = document.getElementById('cancelAddStep');
const confirmAddStep = document.getElementById('confirmAddStep');

// Filters UI
const stepSearchInput = document.getElementById('stepSearch');
const actionFilterSelect = document.getElementById('actionFilter');
const clearFiltersBtn = document.getElementById('clearFiltersBtn');
const stepResultsSummary = document.getElementById('stepResultsSummary');
const noResultsMsg = document.getElementById('noResultsMsg');

// Undo/Redo UI
const undoBtn = document.getElementById('undoBtn');

// Export progress UI
const progressModal = document.getElementById('progressModal');
const progressStatus = document.getElementById('progressStatus');
const progressPercent = document.getElementById('progressPercent');
const cancelExportBtn = document.getElementById('cancelExportBtn');
// Set by the Cancel button; checked before a finished export is downloaded.
let exportCancelRequested = false;

let newStepScreenshotBlob = null;
let insertAfterStepId = null;
// UX-012: Track the trigger element so focus can be restored on modal close
let _modalTriggerElement = null;

// ==================== Utils ====================

/**
 * F-20: saves that are still in flight. Edits save on blur, asynchronously, and
 * "Done" used to call window.close() immediately — the tab could die before the
 * write landed and the edit was silently lost. Done now waits for these.
 */
const _pendingWrites = new Set();
function trackWrite(promise) {
  const p = Promise.resolve(promise);
  _pendingWrites.add(p);
  p.finally(() => _pendingWrites.delete(p));
  return p;
}

function debounce(fn, delay = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

/**
 * Grow a textarea to fit its content.
 *
 * The previous version set `height = scrollHeight`. scrollHeight excludes the
 * border, but these textareas are `box-sizing: border-box`, so the height it
 * set included the border and left the content permanently 2px short — every
 * description was clipped by exactly its border width. Add the border back.
 */
function autosizeTextarea(textarea) {
  textarea.style.height = 'auto';
  const border = textarea.offsetHeight - textarea.clientHeight;
  textarea.style.height = (textarea.scrollHeight + border) + 'px';
}

// ==================== Initialization ====================

async function init() {
  // UX-006: Apply theme BEFORE loading session to prevent flash of wrong theme
  setupTheme();
  showMessage('Initializing...', 'info');

  try {
    await storage.init();

    const urlParams = new URLSearchParams(window.location.search);
    sessionId = urlParams.get('sessionId');

    if (!sessionId) {
      showMessage('No session ID provided in URL', 'error');
      return;
    }

    await loadSession();
    setupEventListeners();
  } catch (error) {
    Logger.error('Initialization failed:', error);
    showMessage('Failed to initialize: ' + error.message, 'error');
  }
}

function setupEventListeners() {
  setupV12Features();
  bulkDeleteBtn.addEventListener('click', handleBulkDelete);
  saveExportBtn.addEventListener('click', handleSaveAndExport);
  cancelBtn.addEventListener('click', async () => {
    // The field being edited blurs on this button's mousedown, so its save has
    // already started by the time this click runs; wait for it (F-20).
    cancelBtn.disabled = true;
    await Promise.allSettled([..._pendingWrites]);
    window.close();
  });

  // UX-008: Persistent keyboard-accessible "Add Step" button
  const addStepAtEndBtn = document.getElementById('addStepAtEndBtn');
  if (addStepAtEndBtn) {
    addStepAtEndBtn.addEventListener('click', () => {
      openAddStepModal(stepsData[stepsData.length - 1]?.id, addStepAtEndBtn);
    });
  }

  // UX-009: Drag reordering is handled at the container level (not per-card)
  // so dropping past the last card still resolves to "insert at end" instead
  // of silently doing nothing.
  stepsContainer.addEventListener('dragover', handleContainerDragOver);
  stepsContainer.addEventListener('drop', handleContainerDrop);

  // Session name / author / start / end time auto-save
  sessionNameInput.addEventListener('blur', () => trackWrite(saveSessionName()));
  sessionAuthorInput.addEventListener('blur', () => trackWrite(saveSessionAuthor()));
  sessionStartTimeInput.addEventListener('change', () => trackWrite(saveSessionStartTime()));
  sessionEndTimeInput.addEventListener('change', () => trackWrite(saveSessionEndTime()));
  for (const [inputId, key] of REPORT_INPUTS) {
    document.getElementById(inputId)?.addEventListener('blur', (e) => trackWrite(saveReportField(e.target, key)));
  }
  document.getElementById('copyStepsBtn')?.addEventListener('click', () => copyStepsToClipboard());
  setupRedactTool();

  // Add Step Modal
  screenshotUpload.addEventListener('click', () => screenshotInput.click());
  // UX-012: Make screenshot dropzone keyboard accessible
  screenshotUpload.setAttribute('tabindex', '0');
  screenshotUpload.setAttribute('role', 'button');
  screenshotUpload.setAttribute('aria-label', 'Upload screenshot (Enter or Space to open file dialog)');
  screenshotUpload.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      screenshotInput.click();
    }
  });

  screenshotInput.addEventListener('change', handleScreenshotUpload);
  cancelAddStep.addEventListener('click', closeAddStepModal);
  confirmAddStep.addEventListener('click', handleConfirmAddStep);

  // Click outside modal to close
  addStepModal.addEventListener('click', (e) => {
    if (e.target === addStepModal) {
      closeAddStepModal();
    }
  });

  // Drag & drop for screenshot upload
  screenshotUpload.addEventListener('dragover', (e) => {
    e.preventDefault();
    screenshotUpload.style.borderColor = 'var(--color-primary)';
  });

  screenshotUpload.addEventListener('dragleave', (e) => {
    e.preventDefault();
    screenshotUpload.style.borderColor = 'var(--border-color)';
  });

  screenshotUpload.addEventListener('drop', (e) => {
    e.preventDefault();
    screenshotUpload.style.borderColor = 'var(--border-color)';
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) {
      processScreenshotFile(file);
    }
  });

  // Filters — PERF-008: applyFilters() toggles existing card visibility
  // instead of renderSteps() rebuilding the whole list on every keystroke.
  if (stepSearchInput) {
    stepSearchInput.addEventListener(
      'input',
      debounce((e) => {
        searchTerm = e.target.value.trim().toLowerCase();
        applyFilters();
      }, 300)
    );
  }

  if (actionFilterSelect) {
    actionFilterSelect.addEventListener('change', (e) => {
      filterAction = e.target.value;
      applyFilters();
    });
  }

  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener('click', () => {
      searchTerm = '';
      filterAction = 'all';
      if (stepSearchInput) stepSearchInput.value = '';
      if (actionFilterSelect) actionFilterSelect.value = 'all';
      applyFilters();
    });
  }

  // Undo button
  if (undoBtn) undoBtn.addEventListener('click', undo);

  // Keyboard shortcuts: Ctrl/Cmd+Z and UX-012: Escape to close modal
  document.addEventListener('keydown', (e) => {
    const meta = e.metaKey;
    const ctrl = e.ctrlKey;

    if ((ctrl || meta) && !e.altKey) {
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      }
    }

    // UX-012: Escape closes the Add Step modal
    if (e.key === 'Escape' && addStepModal.classList.contains('active')) {
      e.preventDefault();
      closeAddStepModal();
    }

    // A-7 (WCAG 2.1.2): Escape was scoped to the Add Step modal only, so during
    // an export the user was inside a dialog with no keyboard way out.
    if (e.key === 'Escape' && progressModal && progressModal.classList.contains('active')) {
      e.preventDefault();
      cancelExportBtn?.click();
    }
  });

  // UX-012: Focus trap inside modal
  addStepModal.addEventListener('keydown', (e) => {
    if (!addStepModal.classList.contains('active')) return;
    if (e.key !== 'Tab') return;

    const focusable = Array.from(addStepModal.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter(el => el.offsetParent !== null);

    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  // FUNC-009: cancel the LOCAL exportService instance (not a background
  // message — this page owns its own ExportService and background has no
  // export in flight to cancel). exportSession() checks this flag at each
  // stage and throws, so the download never fires. The dialog is also closed
  // here so Cancel feels immediate even if the export is past its last check.
  if (cancelExportBtn) {
    cancelExportBtn.addEventListener('click', () => {
      exportCancelRequested = true;
      try {
        exportService.cancelExport(sessionId);
      } catch (err) {
        Logger.error('Cancel export failed:', err);
      }
      hideProgressModal();
      showMessage('Export cancelled.', 'info');
    });
  }
}

// ==================== Session Management ====================

async function loadSession() {
  try {
    showMessage('Loading session...', 'info');

    sessionData = await storage.getSession(sessionId);

    if (!sessionData) {
      throw new Error('Session not found');
    }

    stepsData = await storage.getSteps(sessionId);
    // T-78: `sequence` is printed into the page as the step number; anything
    // but a positive integer (a crafted backup) falls back to the position.
    stepsData.forEach((s) => {
      const n = Number(s.sequence);
      s.sequence = Number.isInteger(n) && n > 0 ? n : 0;
    });
    stepsData.sort((a, b) => (a.sequence || 0) - (b.sequence || 0));

    // Update UI
    sessionNameInput.value = sessionData.sessionName ||
      `Session ${Utils.formatTimestamp(sessionData.createdAt)}`;
    sessionStepCount.textContent = stepsData.length;
    // Session panel: when the session was recorded.
    const sessionDateEl = document.getElementById('sessionDate');
    if (sessionDateEl) {
      const created = sessionData.createdAt ? new Date(sessionData.createdAt) : null;
      sessionDateEl.textContent = created && !isNaN(created)
        ? created.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
        : '-';
    }

    // E-2: report fields.
    for (const [inputId, key] of REPORT_INPUTS) {
      const input = document.getElementById(inputId);
      if (input) input.value = sessionData[key] || '';
    }

    // Author — default to the last-used author (convenience) when this
    // session doesn't have one set yet.
    let author = sessionData.author || '';
    if (!author) {
      try {
        const stored = await chrome.storage.local.get('lastAuthor');
        author = stored.lastAuthor || '';
      } catch (_) { /* ignore — leave blank */ }
    }
    sessionAuthorInput.value = author;

    // Start/End Time — Start defaults to createdAt, End defaults to now for
    // legacy sessions recorded before these fields existed (new sessions
    // already have both set by background.js).
    sessionStartTimeInput.value = Utils.toDatetimeLocalValue(sessionData.startTime || sessionData.createdAt);
    sessionEndTimeInput.value = Utils.toDatetimeLocalValue(sessionData.endTime || new Date().toISOString());

    // PERF-008: Build asset cache once on session load
    invalidateAssetCache(); // revoke any stale object URLs first
    await buildAssetCache();

    // Initialize history with initial state
    history = [];
    historyIndex = -1;
    if (stepsData.length > 0) {
      sessionData.stepCount = stepsData.length; // LOW-027: sync stepCount before initial snapshot
      saveToHistory('initial');
    } else {
      updateHistoryButtons();
    }

    await renderSteps();
    if (author && !sessionData.author) await saveFilledInAuthor(author);
    hideMessage();

    // F-7: the incomplete flag replaces the old "[INCOMPLETE]" name prefix.
    // Shown AFTER hideMessage() — shown any earlier, the line above clears it
    // along with "Loading session…" and the user never sees it.
    if (sessionData.incomplete) {
      showMessage(
        `This recording ended unexpectedly — the tab was closed. The ${stepsData.length} step${stepsData.length === 1 ? '' : 's'} captured before that are all here.`,
        'warning'
      );
    }

    Logger.info('✅ Session loaded:', sessionId, 'Steps:', stepsData.length);
  } catch (error) {
    Logger.error('Failed to load session:', error);
    showMessage('Failed to load session: ' + error.message, 'error');
  }
}

async function saveSessionName() {
  try {
    let newName = sessionNameInput.value.trim();

    // SEC-009: Sanitize session name
    // Remove control characters and limit length
    newName = newName.replace(/[\x00-\x1F\x7F]/g, ''); // Remove control characters
    newName = newName.substring(0, 200); // Limit to 200 characters

    if (newName && sessionData) {
      sessionData.sessionName = newName;
      sessionNameInput.value = newName; // Update input with sanitized value
      await storage.updateSession(sessionData);

      await chrome.runtime.sendMessage({
        action: 'updateSessionName',
        sessionId: sessionData.sessionId,
        sessionName: newName
      });

      Logger.info('✅ Session name saved:', newName, sessionData.sessionId);
    }
  } catch (error) {
    Logger.error('Failed to save session name:', error);
  }
}

async function saveSessionAuthor() {
  try {
    let author = sessionAuthorInput.value.trim();
    // Same defensive sanitization as saveSessionName (SEC-009).
    author = author.replace(/[\x00-\x1F\x7F]/g, '').substring(0, 200);
    sessionAuthorInput.value = author;

    if (sessionData) {
      sessionData.author = author;
      await storage.updateSession(sessionData);
      // Remember as a convenience default for the next session.
      try { await chrome.storage.local.set({ lastAuthor: author }); } catch (_) { /* non-critical */ }
    }
  } catch (error) {
    Logger.error('Failed to save author:', error);
  }
}

/**
 * The last author is filled in for a session that has none. What the page
 * shows has to be what the session holds: the name was only put in the box, so
 * exports said "N/A" unless the field was clicked and left.
 */
async function saveFilledInAuthor(author) {
  sessionData.author = author;
  try {
    await trackWrite(storage.updateSession(sessionData));
  } catch (error) {
    Logger.error('Failed to save the filled-in author:', error);
  }
}

async function saveSessionStartTime() {
  try {
    if (!sessionData) return;
    sessionData.startTime = Utils.fromDatetimeLocalValue(sessionStartTimeInput.value) || sessionData.createdAt;
    await storage.updateSession(sessionData);
  } catch (error) {
    Logger.error('Failed to save start time:', error);
  }
}

async function saveSessionEndTime() {
  try {
    if (!sessionData) return;
    sessionData.endTime = Utils.fromDatetimeLocalValue(sessionEndTimeInput.value);
    await storage.updateSession(sessionData);
  } catch (error) {
    Logger.error('Failed to save end time:', error);
  }
}

// ==================== Filters & History ====================

// PERF-008: shared per-step predicate so applyFilters() (toggle visibility)
// and filterSteps() (get the matching array) can never drift apart.
function stepMatchesFilters(step) {
  if (searchTerm) {
    const fields = [step.description, step.fieldName, step.value, step.action, step.url];
    if (!fields.some((v) => v && String(v).toLowerCase().includes(searchTerm))) return false;
  }

  if (filterAction === 'failed') return step.verdict === 'fail';          // E-1
  if (filterAction === 'needs-name') return !!step.needsName;             // E-6
  if (filterAction && filterAction !== 'all') {
    if ((step.action || 'click').toLowerCase() !== filterAction.toLowerCase()) return false;
  }

  return true;
}

function filterSteps() {
  return stepsData.filter(stepMatchesFilters);
}

// PERF-008: toggle existing card visibility instead of calling renderSteps()
// (full innerHTML rebuild + listener re-attach + asset cache work) on every
// debounced search keystroke and every filter change.
function applyFilters() {
  updateResultSummary();
  const visibleSteps = filterSteps();
  const visibleIds = new Set(visibleSteps.map(s => s.id));

  document.querySelectorAll('.step-card').forEach(card => {
    card.classList.toggle('is-filtered-out', !visibleIds.has(card.dataset.stepId));
  });

  if (stepResultsSummary) {
    stepResultsSummary.textContent = visibleSteps.length === stepsData.length
      ? `${stepsData.length} step${stepsData.length === 1 ? "" : "s"}`
      : `Showing ${visibleSteps.length} of ${stepsData.length} steps`;
  }

  if (noResultsMsg) {
    noResultsMsg.classList.toggle('hidden', visibleSteps.length !== 0);
  }

  // R-001: Table view has no persistent cards to hide — re-render it from the
  // same filtered list, so search and the action filter work in both views.
  if (currentView === 'table') {
    renderTableView(visibleSteps);
    return;
  }

  // A-3: "first"/"last" for the Move up/down buttons means first/last VISIBLE
  // card. With PERF-008 hiding cards rather than removing them, computing this
  // over every card left Move up enabled on the first visible card.
  updateMoveButtonEdges();
}

function updateMoveButtonEdges() {
  const visibleCards = [...document.querySelectorAll('.step-card:not(.is-filtered-out)')];
  document.querySelectorAll('.step-card').forEach(card => {
    const i = visibleCards.indexOf(card);
    const up = card.querySelector('.step-move[data-dir="up"]');
    const down = card.querySelector('.step-move[data-dir="down"]');
    if (up) up.setAttribute('aria-disabled', String(i <= 0));
    if (down) down.setAttribute('aria-disabled', String(i === -1 || i === visibleCards.length - 1));
  });
}

function saveToHistory(actionLabel) {
  // PERF-018: structuredClone is faster and handles more types than JSON round-trip
  const snapshot = structuredClone(stepsData);
  history.push({ action: actionLabel, steps: snapshot });

  // Adaptive cap: keep fewer snapshots for large sessions
  const cap = stepsData.length > 200 ? 20 : MAX_HISTORY;
  if (history.length > cap) history.shift();

  historyIndex = history.length - 1;
  updateHistoryButtons();
}

function updateHistoryButtons() {
  if (!undoBtn) return;
  undoBtn.disabled = historyIndex <= 0;
}

// UX-017: snapshot each stepId's screenshot asset before a delete goes
// through, so a later undo can put it back even if the orphan cleaner has
// since swept it (deleteStep() itself never touches assets, so this is
// normally a no-op safety net rather than the common path).
async function captureAssetsForUndo(stepIds) {
  for (const stepId of stepIds) {
    try {
      const assets = await storage.getAssetsByStepId(stepId, sessionId);
      for (const asset of assets) {
        _recentlyDeletedAssets.set(asset.stepId, asset);
      }
    } catch (err) {
      Logger.warn('Failed to snapshot asset for undo:', stepId, err);
    }
  }
  // Bound the cache the same way history itself is bounded.
  while (_recentlyDeletedAssets.size > MAX_HISTORY) {
    _recentlyDeletedAssets.delete(_recentlyDeletedAssets.keys().next().value);
  }
}

// UX-017: re-insert any captured screenshot asset that's missing for a step
// that just reappeared via undo.
async function restoreMissingAssets(steps) {
  const candidates = steps.filter(s => s.hasScreenshot && _recentlyDeletedAssets.has(s.id));
  if (!candidates.length) return;

  let restoredAny = false;
  for (const step of candidates) {
    const asset = _recentlyDeletedAssets.get(step.id);
    const stillPresent = (await storage.getAssetsByStepId(step.id, sessionId)).length > 0;
    if (!stillPresent) {
      await storage.addAsset(asset);
      restoredAny = true;
    }
  }
  if (restoredAny) invalidateAssetCache();
}

async function restoreFromHistory(targetIndex) {
  if (targetIndex < 0 || targetIndex >= history.length) return;

  historyIndex = targetIndex;
  // PERF-018: reuse the already-frozen snapshot; clone so live edits don't corrupt history
  stepsData = structuredClone(history[historyIndex].steps);

  await restoreMissingAssets(stepsData);

  // Persist to DB
  await storage.updateAllSteps(sessionId, stepsData);
  if (sessionData) {
    sessionData.stepCount = stepsData.length;
    await storage.updateSession(sessionData);
    sessionStepCount.textContent = stepsData.length;
  }

  await renderSteps();
  updateHistoryButtons();
}

async function undo() {
  // P1-1: saveToHistory() snapshots state BEFORE each mutation and leaves
  // historyIndex pointing at that snapshot — so history[historyIndex] IS the
  // one-step-back state. Restoring historyIndex - 1 went one further and
  // reverted TWO operations, then persisted the result via updateAllSteps().
  // It looked correct only because history[0] and history[1] are duplicates.
  //
  // restoreFromHistory() sets historyIndex = targetIndex, so we walk the
  // pointer back afterwards; otherwise a second Undo would replay the same
  // snapshot forever.
  if (historyIndex <= 0 || !history[historyIndex]) return;
  const snapshotIndex = historyIndex;
  await restoreFromHistory(snapshotIndex);
  historyIndex = snapshotIndex - 1;
  updateHistoryButtons();
}

// ==================== Asset Cache ====================

/**
 * PERF-008: Build screenshot asset cache once per session load.
 * Only re-runs when assets are explicitly added or deleted.
 */
async function buildAssetCache() {
  const screenshotAssets = await storage.getAllAssets(sessionId);
  _assetCache = new Map();
  for (const asset of screenshotAssets) {
    const url = await resolveScreenshotUrl(asset);
    if (url) {
      _assetCache.set(asset.stepId, url);
    }
  }
}

// PERF-008: object URLs from a previous cache must be revoked before the
// cache is dropped/rebuilt, or every add/delete/undo leaks the blob it
// backed for the lifetime of the page.
function invalidateAssetCache() {
  if (_assetCache) {
    for (const url of _assetCache.values()) {
      if (typeof url === 'string' && url.startsWith('blob:')) {
        URL.revokeObjectURL(url);
      }
    }
  }
  _assetCache = null;
}

// ==================== Step Rendering ====================

/**
 * Resolve a usable image URL from a storage asset.
 *
 * chrome.storage.local round-trips through JSON, so Blob objects are
 * deserialised as plain empty objects `{}`.  The reliable persisted
 * representation is `asset.data`/`asset.dataUrl` (a base64 data-URL string
 * written at capture time).  This helper tries both paths so it works
 * regardless of whether the asset was captured in the current session (blob
 * still live) or loaded from a previous one (only data survives).
 *
 * PERF-008: the result is always a `blob:` object URL, never a raw base64
 * data URL — a multi-MB base64 string held as innerHTML + a DOM attribute +
 * this cache Map is 2-3x the image's actual size in memory; a blob: URL is
 * a short string backed by a single browser-managed buffer. Callers that
 * invalidate the cache must call invalidateAssetCache() so these get revoked.
 */
const SAFE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

async function resolveScreenshotUrl(asset) {
  // 1. Live Blob (only valid in the same session before a storage round-trip)
  //    — already exactly what we want, no base64 round-trip needed.
  if (asset.blob && asset.blob instanceof Blob && asset.blob.size > 0) {
    try {
      return URL.createObjectURL(asset.blob);
    } catch (err) {
      Logger.warn('createObjectURL failed for live blob:', err);
    }
  }

  // 2. asset.dataUrl — what background.js writes for EVERY captured screenshot
  //    and what FileSync.readAssets() returns (P0-3: this field was never
  //    checked, so recorded screenshots never rendered in the review page).
  // 3. asset.data — manually-added screenshots from this review page
  // SEC-001: only accept well-formed image data URLs to prevent HTML injection
  const dataUrl =
    (typeof asset.dataUrl === 'string' && SAFE_DATA_URL_RE.test(asset.dataUrl) && asset.dataUrl) ||
    (typeof asset.data === 'string' && SAFE_DATA_URL_RE.test(asset.data) && asset.data) ||
    null;
  if (!dataUrl) return null; // nothing usable or failed validation

  try {
    return URL.createObjectURL(ImageProcessor._dataUrlToBlob(dataUrl));
  } catch (err) {
    Logger.warn('Failed to convert screenshot to a blob URL, falling back to the data URL:', err);
    return dataUrl;
  }
}

async function renderSteps() {
  const container = stepsContainer;
  // Every delete, undo and add ends here, and each can change what is selected.
  updateBulkDeleteButton();

  if (!stepsData || stepsData.length === 0) {
    container.innerHTML = '<div class="loading" style="text-align: center; padding: 40px;">No steps recorded. Start a session to see steps here!</div>';
    if (stepResultsSummary) stepResultsSummary.textContent = '';
    if (noResultsMsg) noResultsMsg.classList.add('hidden');
    return;
  }

  // PERF-008: Use cached screenshot map; only rebuild if cache is missing
  if (!_assetCache) {
    await buildAssetCache();
  }
  const screenshotMap = _assetCache;

  // R-001: Table view renders the filtered list itself (a table rebuild is
  // cheap and has no per-card listeners), so branch off before building cards.
  const tableContainer = document.getElementById('tableContainer');
  if (currentView === 'table') {
    container.hidden = true;
    if (tableContainer) tableContainer.hidden = false;
    applyFilters();
    return;
  }
  container.hidden = false;
  if (tableContainer) tableContainer.hidden = true;

  // PERF-008: build cards for the FULL list, not just what currently
  // matches search/filter. applyFilters() (below) then hides non-matching
  // cards via a CSS class instead of rebuilding the DOM — search keystrokes
  // and filter changes no longer touch innerHTML, listeners, or storage at all.
  container.innerHTML = stepsData.map((step, index) => {
    const description = step.description || generateStepDescription(step);
    const screenshotData = screenshotMap.get(step.id) || null;
    const safeDescription = Utils.escapeHtml(description);
    // SEC-001: escape step.id before use in HTML attributes
    const safeId = Utils.escapeHtml(step.id);
    // UX-016: Show step.sequence (stable position), not filtered list index
    const badgeNum = step.sequence || (index + 1);

    // T-70: one grid per card (rail, checkbox, number, step, result,
    // screenshot, delete). The class hooks are unchanged.
    return `
      <div class="add-between">
         <button class="btn-add" data-before-step-id="${safeId}" title="Add step here" aria-label="Add step before step ${badgeNum}">${ICONS.plus}<span>Add step</span></button>
      </div>
      <div class="step-card" data-step-id="${safeId}">
        <!-- A-3 (WCAG 2.5.7): the Move up/down buttons are the single-pointer
             alternative to dragging; they share moveStep() with drag and the
             arrow keys. UX-009: only the handle is draggable. -->
        <div class="step-reorder">
          <button type="button" class="step-move" data-dir="up" data-step-id="${safeId}"
                  aria-label="Move step ${badgeNum} up" title="Move up">${ICONS.up}</button>
          <div class="step-handle" draggable="true" tabindex="0" role="button"
               aria-roledescription="sortable step handle"
               aria-label="Reorder step ${badgeNum}"
               aria-keyshortcuts="ArrowUp ArrowDown"
               title="Drag to reorder, or press Arrow Up / Arrow Down">${ICONS.grip}</div>
          <button type="button" class="step-move" data-dir="down" data-step-id="${safeId}"
                  aria-label="Move step ${badgeNum} down" title="Move down">${ICONS.down}</button>
        </div>

        <input type="checkbox" class="step-checkbox" data-step-id="${safeId}"
               ${step.selected ? 'checked' : ''}
               draggable="false"
               aria-label="Select step ${badgeNum} for bulk actions">

        <div class="step-number-badge">${badgeNum}</div>

        <div class="step-main">
          ${renderActionChip(step)}
          <textarea
            class="step-description-area"
            data-step-id="${safeId}"
            placeholder="Describe this step…"
            aria-label="Description for step ${badgeNum}"
            draggable="false"
            rows="1">${safeDescription}</textarea>
          <!-- P2-4: action, field and URL are shown; the selector never is. -->
          ${renderStepMeta(step)}
          ${renderLocators(step)}
        </div>

        ${renderVerdict(step, badgeNum)}

        <!-- P2-3: a thumbnail, not a full-width image; it opens the viewer. -->
        ${screenshotData ? `
          <button type="button" class="step-thumb" data-step-id="${safeId}"
                  aria-label="View screenshot for step ${badgeNum}" title="View screenshot">
            <img src="${screenshotData}" alt="" loading="lazy" decoding="async">
          </button>
        ` : ''}

        <div class="step-actions">
          <button class="icon-btn delete-btn" title="Delete step" aria-label="Delete step ${badgeNum}"
                  data-step-id="${safeId}">${ICONS.x}</button>
        </div>
      </div>
      ${index === stepsData.length - 1 ? `
        <div class="add-between">
           <button class="btn-add" data-after-last="true" title="Add step at the end" aria-label="Add step at the end">${ICONS.plus}<span>Add step</span></button>
        </div>
      ` : ''}
    `;
  }).join('');

  attachStepEventListeners();
  applyFilters();
}

/**
 * v1.2 design: the badge/label shown for each recorded action.
 *
 * A fixed map rather than interpolating step.action, for two reasons: the
 * value feeds a CSS attribute selector and visible text, so it must never be
 * attacker-influenced; and several raw actions intentionally share one visual
 * style (select, select_radio and check are all "a choice was made").
 */
// T-70: stroke icons for the step cards (static strings, no user data).
const svg = (body) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const ICONS = {
  up: svg('<path d="m7 14 5-5 5 5"/>'),
  down: svg('<path d="m7 10 5 5 5-5"/>'),
  grip: '<svg class="ic ic-fill" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6.5" r="1.5"/><circle cx="15" cy="6.5" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="17.5" r="1.5"/><circle cx="15" cy="17.5" r="1.5"/></svg>',
  plus: svg('<path d="M12 5.5v13M5.5 12h13"/>'),
  x: svg('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>'),
  check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  lock: svg('<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
  // per action style
  navigate: svg('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.2 2.4 3.3 5.2 3.3 8.5s-1.1 6.1-3.3 8.5c-2.2-2.4-3.3-5.2-3.3-8.5s1.1-6.1 3.3-8.5z"/>'),
  type: svg('<path d="M5 6.5h14M12 6.5v11.5M9 18h6"/>'),
  click: svg('<path d="M6 4.5 18.5 10l-5.4 1.9-2.2 5.6z"/><path d="m13.2 12 5 5"/>'),
  select: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),
  submit: svg('<path d="M19 5v6.5a2.5 2.5 0 0 1-2.5 2.5H6"/><path d="m9.5 10.5-3.5 3.5 3.5 3.5"/>'),
  screenshot: svg('<path d="M4 8.6A1.6 1.6 0 0 1 5.6 7h2.1l1.5-2.2h5.6L16.3 7h2.1A1.6 1.6 0 0 1 20 8.6v8.8a1.6 1.6 0 0 1-1.6 1.6H5.6A1.6 1.6 0 0 1 4 17.4z"/><circle cx="12" cy="12.8" r="3.3"/>'),
  apicall: svg('<path d="M5 12a7 7 0 0 1 7 7"/><path d="M5 5.5A13.5 13.5 0 0 1 18.5 19"/><circle cx="6" cy="18" r="1.2"/>'),
  default: svg('<circle cx="12" cy="12" r="3"/>')
};

const ACTION_BADGES = {
  click:        { style: 'click',      label: 'Click' },
  type:         { style: 'type',       label: 'Type' },
  navigate:     { style: 'navigate',   label: 'Navigate' },
  select:       { style: 'select',     label: 'Select' },
  select_radio: { style: 'select',     label: 'Radio' },
  check:        { style: 'select',     label: 'Check' },
  submit:       { style: 'submit',     label: 'Submit' },
  keypress:     { style: 'submit',     label: 'Key' },
  rightclick:   { style: 'click',      label: 'Right-click' },
  drag:         { style: 'select',     label: 'Drag' },
  screenshot:   { style: 'screenshot', label: 'Screenshot' },
  apicall:      { style: 'apicall',    label: 'API call' }
};

/** Path + query of a URL, for a compact meta line. Falls back to the raw string. */
function shortUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw);
    return (u.pathname + u.search) || '/';
  } catch (_) {
    return raw;
  }
}

/**
 * The meta line under a step's description: action badge, field, URL and —
 * when the value was masked — a redaction marker.
 *
 * UX F-22: every step carries isSensitive, but no UI read it, so a compliance
 * user exporting audit evidence could neither confirm masking happened nor
 * spot a value that should have been masked and wasn't. The marker also warns
 * that screenshots are NOT redacted, since the text column looking clean makes
 * the screenshot beside it look trustworthy when it is not.
 */
/**
 * E-2: save one of the optional report fields (test case ID, build,
 * environment, ticket). Same sanitising as the author field.
 */
async function saveReportField(input, key) {
  if (!sessionData) return;
  const value = input.value.trim().replace(/[\x00-\x1F\x7F]/g, '').substring(0, 200);
  input.value = value;
  if ((sessionData[key] || '') === value) return;
  const previous = sessionData[key];
  sessionData[key] = value;
  try {
    await storage.updateSession(sessionData);
  } catch (error) {
    sessionData[key] = previous;
    Logger.error(`Failed to save ${key}:`, error);
    showMessage(`Couldn't save that field — ${error.message}`, 'error');
  }
}

/** E-1: "Pass", "Fail: <actual result>" or "—". */
function verdictLabel(step) {
  if (step.verdict === 'pass') return 'Pass';
  if (step.verdict === 'fail') return step.actualResult ? `Fail: ${step.actualResult}` : 'Fail';
  return '—';
}

/**
 * E-1: Pass / Fail controls for a step, plus an "actual result" box once it
 * has failed. A document without a verdict is a walkthrough; with one it is
 * test evidence. Screenshots have nothing to pass or fail.
 */
function renderVerdict(step, n) {
  if (step.action === 'screenshot') return '';
  const id = Utils.escapeHtml(step.id);
  const btn = (verdict, label, icon) =>
    `<button type="button" class="verdict-btn" data-verdict="${verdict}" data-step-id="${id}" aria-pressed="${step.verdict === verdict}">${icon}${label}</button>`;
  // T-70: the buttons sit in the card's result column and the actual result
  // under the step, so .step-verdict wraps both (CSS display: contents).
  const actual = step.verdict === 'fail'
    ? `<div class="step-actual-wrap"><span class="step-actual-label" aria-hidden="true">Actual result</span>
         <input type="text" class="step-actual" data-step-id="${id}" value="${Utils.escapeHtml(step.actualResult || '')}"
         placeholder="What happened instead?" aria-label="Actual result for step ${n}" maxlength="1000"></div>`
    : '';
  return `<div class="step-verdict"><div class="verdict-buttons" role="group" aria-label="Result for step ${n}">${btn('pass', 'Pass', ICONS.check)}${btn('fail', 'Fail', ICONS.x)}</div>${actual}</div>`;
}

function bindVerdictControls(root) {
  root.querySelectorAll('.verdict-btn').forEach(btn =>
    btn.addEventListener('click', () => setVerdict(btn.dataset.stepId, btn.dataset.verdict)));
  root.querySelectorAll('.step-actual').forEach(input => {
    input.addEventListener('blur', () => trackWrite(saveActualResult(input)));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
  });
}

/** E-1: set (or, clicking the active one again, clear) a step's verdict. */
async function setVerdict(stepId, verdict) {
  const step = stepsData.find(s => s.id === stepId);
  if (!step) return;
  const next = step.verdict === verdict ? null : verdict;
  const previous = step.verdict;
  saveToHistory('edit');
  // undefined, not deleted: updateStep merges, so a missing field would stay stored.
  step.verdict = next || undefined;
  try {
    await trackWrite(storage.updateStep(step));
  } catch (err) {
    step.verdict = previous;
    showMessage(`Couldn't save the result — ${err.message}`, 'error');
  }
  const card = document.querySelector(`.step-card[data-step-id="${CSS.escape(stepId)}"]`);
  const group = card?.querySelector('.step-verdict');
  if (group) {
    const n = card.querySelector('.step-number-badge')?.textContent || step.sequence;
    group.outerHTML = renderVerdict(step, n);
    const fresh = card.querySelector('.step-verdict');
    bindVerdictControls(fresh);
    if (step.verdict === 'fail') fresh.querySelector('.step-actual')?.focus();
    else fresh.querySelector(`.verdict-btn[data-verdict="${verdict}"]`)?.focus();
  }
  applyFilters();
}

async function saveActualResult(input) {
  const step = stepsData.find(s => s.id === input.dataset.stepId);
  if (!step) return;
  const value = input.value.trim().substring(0, 1000);
  if ((step.actualResult || '') === value) return;
  const previous = step.actualResult;
  saveToHistory('edit');
  step.actualResult = value;
  try {
    await storage.updateStep(step);
  } catch (err) {
    step.actualResult = previous;
    input.value = previous || '';
    showMessage(`Couldn't save the actual result — ${err.message}`, 'error');
  }
  if (currentView === 'table') applyFilters();
}

/** E-1: "3 passed · 1 failed · 6 not checked" in the session panel. */
function updateResultSummary() {
  const el = document.getElementById('sessionResult');
  if (!el) return;
  let passed = 0, failed = 0, unchecked = 0;
  for (const step of stepsData) {
    if (step.action === 'screenshot') continue;
    if (step.verdict === 'pass') passed++;
    else if (step.verdict === 'fail') failed++;
    else unchecked++;
  }
  // T-70: chips with a coloured dot; the hidden commas keep the announced
  // text readable ("3 passed, 1 failed, 1 not checked").
  const chip = (dot, text) => {
    const c = document.createElement('span');
    c.className = 'rchip';
    const i = document.createElement('i');
    i.className = dot;
    i.setAttribute('aria-hidden', 'true');
    c.append(i, text);
    return c;
  };
  const comma = () => {
    const s = document.createElement('span');
    s.className = 'visually-hidden';
    s.textContent = ', ';
    return s;
  };
  el.replaceChildren(...((passed || failed)
    ? [chip('d-pass', `${passed} passed`), comma(), chip('d-fail', `${failed} failed`), comma(), chip('d-none', `${unchecked} not checked`)]
    : [chip('d-none', 'Not checked')]));
  el.dataset.state = failed ? 'failed' : (passed && !unchecked ? 'passed' : '');
}

/**
 * E-3: put the steps on the clipboard as a numbered plain-text list, ready to
 * paste into a ticket. Screenshots are left out; verdicts are included.
 *
 * T-55: header rows, step numbers and verdict wording come from the exporter,
 * so the pasted text says exactly what the Word/PDF report says. It used to
 * renumber after skipping screenshots ("step 9" here was step 10 everywhere
 * else) and word verdicts and labels its own way.
 */
async function copyStepsToClipboard() {
  const name = sessionNameInput.value.trim() || 'Steps';
  const session = exportService._formatSessionData({ ...(sessionData || {}), sessionName: name }, stepsData.length);
  const lines = [name];
  for (const [label, value] of exportService._reportHeaderRows(session, stepsData)) {
    lines.push(`${label}: ${value}`);
  }
  lines.push('');
  let n = 0;
  for (const step of stepsData) {
    if (step.action === 'screenshot') continue;
    n++;
    let line = `${step.sequence || n}. ${exportService._stepSentence(step)}`;
    const verdict = exportService._verdictText(step);
    if (verdict) line += ` — ${verdict}`;
    lines.push(line);
  }
  const text = lines.join('\n');
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    // Fallback for a document without clipboard permission/focus.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand && document.execCommand('copy');
    area.remove();
    if (!ok) { showMessage("Couldn't copy to the clipboard.", 'error'); return; }
  }
  showMessage(`Copied ${n} step${n === 1 ? '' : 's'} to the clipboard.`, 'success');
}

/** T-70: the action chip, with its icon. Used by the cards, table and preview. */
function renderActionChip(step) {
  const badge = ACTION_BADGES[step.action] || { style: 'default', label: 'Step' };
  return `<span class="step-action" data-action="${badge.style}">${ICONS[badge.style] || ICONS.default}${badge.label}</span>`;
}

function renderStepMeta(step) {
  const parts = [];

  if (step.fieldName && step.action !== 'navigate' && step.action !== 'screenshot') {
    parts.push(`<span class="step-field">${Utils.escapeHtml(step.fieldName)}</span>`);
  }

  const url = step.action === 'navigate' ? (step.value || step.url) : step.url;
  const path = shortUrl(url);
  if (path) {
    parts.push(`<span class="step-url" title="${Utils.escapeHtml(url)}">${Utils.escapeHtml(path)}</span>`);
  }

  // F-4: steps whose naming prompt was deferred ("Name later").
  if (step.needsName) {
    parts.push(`<span class="step-needs-name" title="Name this field in Table view or edit the description.">Needs a name</span>`);
  }

  if (step.isSensitive) {
    parts.push(
      `<span class="step-redacted" title="This value was masked before saving. Screenshots are not redacted — check them before sharing.">` +
      `${ICONS.lock}Redacted</span>`
    );
  }

  // 1.1.11: best captured locator, when "Capture locators" was on.
  if (step.locators && typeof step.locators === 'object') {
    parts.push(renderLocatorBadge(step));
  }

  return parts.length ? `<div class="step-meta">${parts.join('')}</div>` : '';
}

/** 1.1.11: a step's locator status as 'verified' | 'weak' | 'none' (fixed set, safe for attributes). */
function locatorStatusKey(step) {
  if (!hasLocators(step)) return 'none';
  return step.locators.items[0].status === 'verified' ? 'verified' : 'weak';
}

/** 1.1.11: "Locator 92% · Verified" / "Locator · None". Every value is escaped. */
function renderLocatorBadge(step) {
  const key = locatorStatusKey(step);
  const text = key === 'none'
    ? `Locator · ${statusLabel('none')}`
    : `Locator ${Number(step.locators.items[0].confidence) || 0}% · ${statusLabel(key)}`;
  return `<span class="step-locator-badge" data-status="${key}">${Utils.escapeHtml(text)}</span>`;
}

/**
 * 1.1.11: collapsed list of the captured locators. Locator values come from
 * the recorded page, so every one is escaped (T-78) — nothing raw reaches
 * innerHTML.
 */
function renderLocators(step) {
  const loc = step.locators;
  if (!loc || typeof loc !== 'object') return '';
  return `<details class="step-locators">
      <summary>Locators</summary>
      ${renderLocatorSet(loc)}
      ${loc.drop ? `<p class="locator-drop">Drop target</p>${renderLocatorSet(loc.drop)}` : ''}
    </details>`;
}

/** 1.1.11: one element's context and locators (a drag step has two: source and drop target). */
function renderLocatorSet(loc) {
  const esc = Utils.escapeHtml;
  const ctx = describeLocatorContext(loc);
  const items = Array.isArray(loc.items) ? loc.items : [];
  const rows = items.map((it) => {
    const key = it.status === 'verified' ? 'verified' : 'weak';
    return `<li class="locator-item">
        <div class="locator-head">
          <span class="locator-type">${esc(it.type)}</span>
          <code class="locator-value">${esc(it.value)}</code>
          <span class="step-locator-badge" data-status="${key}">${esc(`${Number(it.confidence) || 0}% · ${statusLabel(key)}`)}</span>
        </div>
        <div class="locator-snippet"><span class="locator-snippet-label">Selenium</span><code>${esc(it.selenium)}</code></div>
        <div class="locator-snippet"><span class="locator-snippet-label">Playwright</span><code>${esc(it.playwright)}</code></div>
      </li>`;
  }).join('');
  return `${ctx ? `<p class="locator-context">${esc(ctx)}</p>` : ''}
      ${loc.seleniumContext ? `<div class="locator-snippet"><span class="locator-snippet-label">First, in Selenium</span><code>${esc(loc.seleniumContext)}</code></div>` : ''}
      ${rows ? `<ul class="locator-list">${rows}</ul>` : `<p class="locator-none">${esc(statusLabel('none'))} — no working locator was found for this step.</p>`}`;
}

/**
 * Plain-text description of a step. Returns UNESCAPED text: every caller
 * escapes at the point it inserts into HTML (card textarea, table cell, export
 * preview), and one compares against a textarea's already-decoded value.
 * This used to escape field and value here as well, so they were escaped twice
 * and "Terms & Conditions" displayed as "Terms &amp; Conditions" — and saving
 * the card persisted the "&amp;" into the description and every export.
 */
function generateStepDescription(step) {
  // The sentence is shared with every export (Utils.describeStep). T-70: the
  // card's action chip carries the icon, so the text no longer starts with
  // an emoji (which a saved edit used to copy into every export).
  return Utils.describeStep(step);
}

function attachStepEventListeners() {
  bindVerdictControls(document);
  document.querySelectorAll('.delete-btn').forEach(btn =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleDeleteStep(btn.dataset.stepId);
    })
  );

  document.querySelectorAll('.step-checkbox').forEach(box =>
    box.addEventListener('change', handleCheckboxChange)
  );

  document.querySelectorAll('.btn-add').forEach(btn =>
    btn.addEventListener('click', () => {
      const stepId = btn.dataset.beforeStepId;
      const isLast = btn.dataset.afterLast === 'true';
      if (isLast) {
        // UX-012: pass btn as trigger for focus restore
        openAddStepModal(stepsData[stepsData.length - 1]?.id, btn);
      } else {
        const index = stepsData.findIndex(s => s.id === stepId);
        const targetId = index > 0 ? stepsData[index - 1].id : null;
        openAddStepModal(targetId, btn);
      }
    })
  );

  // Auto-resize textareas
  document.querySelectorAll('.step-description-area').forEach(textarea => {
    textarea.addEventListener('input', () => autosizeTextarea(textarea));
    autosizeTextarea(textarea); // Initial

    textarea.addEventListener('blur', async (e) => {
      const stepId = e.target.dataset.stepId;
      const step = stepsData.find(s => s.id === stepId);
      if (!step) return;

      const newText = e.target.value.trim();
      const oldText = step.description || generateStepDescription(step);

      if (newText && newText !== oldText) {
        const previousDescription = step.description;
        try {
          saveToHistory('edit');
          step.description = newText;
          await trackWrite(storage.updateStep(step));
          showMessage('Step updated', 'success');
        } catch (err) {
          Logger.error('Failed to update step:', err);
          // Restore the in-memory step too — only resetting the textarea left
          // stepsData disagreeing with storage (the P1-6 failure shape).
          step.description = previousDescription;
          showMessage('Failed to update step: ' + err.message, 'error');
          e.target.value = oldText;
        }
      }
    });
  });

  // UX-009: Drag events on the handle only; drop target remains the card
  document.querySelectorAll('.step-handle').forEach(handle => {
    handle.addEventListener('dragstart', handleDragStart);
    handle.addEventListener('dragend', handleDragEnd);

    // UX-009: Keyboard reorder via ArrowUp/Down on focused handle
    handle.addEventListener('keydown', async (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const card = handle.closest('.step-card');
      if (!card) return;
      await moveStep(card.dataset.stepId, e.key === 'ArrowUp' ? -1 : 1);
    });
  });

  // A-3: pointer alternative to dragging. Delegated so it survives re-render.
  document.querySelectorAll('.step-move').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      const b = e.currentTarget;
      await moveStep(b.dataset.stepId, b.dataset.dir === 'up' ? -1 : 1);
      // Focus the equivalent button on the card in its new position, so
      // repeated clicks keep working without re-aiming.
      const moved = document.querySelector(
        `.step-card[data-step-id="${CSS.escape(b.dataset.stepId)}"] .step-move[data-dir="${b.dataset.dir}"]`
      );
      if (moved) moved.focus();
    });
  });

  // v1.2: thumbnails open the full-size screenshot.
  document.querySelectorAll('.step-thumb').forEach(btn => {
    btn.addEventListener('click', () => openScreenshotViewer(btn.dataset.stepId));
  });

  // A-3: edge (first/last visible) state is set by applyFilters(), which runs
  // after every render and every filter change. aria-disabled rather than
  // disabled, so the control keeps its place in the tab order.

  // UX-009: dragover/drop are handled once at the container level (see
  // setupEventListeners) so dropping past the last card still works.
}

/**
 * A-4: move one step relative to its neighbours in the VISIBLE list.
 *
 * The previous inline handler took `currentIndex` from the full `stepsData`
 * but then focused `handles[targetIndex]` from `querySelectorAll`, which only
 * returns the cards a filter left on screen. With any search term or action
 * filter active the two index spaces diverge: the move swapped against hidden
 * neighbours (so the visible order appeared not to change) and focus landed on
 * an unrelated step or was dropped to <body> entirely. Nothing was announced.
 *
 * Operating on the filtered list makes "up" and "down" mean what the user sees,
 * and re-querying by data-step-id removes the index/DOM race the 50ms
 * setTimeout was papering over.
 *
 * @param {string} stepId - id of the step to move
 * @param {number} delta  - -1 to move up, +1 to move down
 */
async function moveStep(stepId, delta) {
  const visible = filterSteps();
  const vIdx = visible.findIndex(s => s.id === stepId);
  if (vIdx === -1) return;

  const neighbour = visible[vIdx + delta];
  if (!neighbour) return; // already at the edge of the visible list

  const from = stepsData.findIndex(s => s.id === stepId);
  const to = stepsData.findIndex(s => s.id === neighbour.id);
  if (from === -1 || to === -1) return;

  saveToHistory('reorder');
  const [moved] = stepsData.splice(from, 1);
  stepsData.splice(to, 0, moved);
  await resequenceAndPersist({ reorderOnly: true });

  // Re-query by identity, never by index — the card may have been re-created.
  const handle = document.querySelector(
    `.step-card[data-step-id="${CSS.escape(stepId)}"] .step-handle`
  );
  if (handle) handle.focus();

  // A-4 (WCAG 4.1.3): the move used to be completely silent.
  showMessage(`Step moved to position ${vIdx + delta + 1} of ${visible.length}.`, 'info');
}

// ==================== Add Step Modal ====================

function openAddStepModal(afterStepId, triggerElement) {
  // UX-012: Save trigger so focus can be restored on close
  _modalTriggerElement = triggerElement || document.activeElement;
  insertAfterStepId = afterStepId;
  newStepDescription.value = '';
  newStepAction.value = 'click';
  newStepScreenshotBlob = null;
  // v1.2 port: toggled via the `hidden` attribute rather than style.display,
  // so the markup and the script agree on one mechanism.
  screenshotPreview.hidden = true;
  screenshotPreview.removeAttribute('src');
  addStepModal.classList.add('active');
  newStepDescription.focus();
}

function closeAddStepModal() {
  addStepModal.classList.remove('active');
  insertAfterStepId = null;
  newStepScreenshotBlob = null;
  // UX-012: Restore focus to the element that triggered the modal
  if (_modalTriggerElement && typeof _modalTriggerElement.focus === 'function') {
    _modalTriggerElement.focus();
  }
  _modalTriggerElement = null;
}

function handleScreenshotUpload(event) {
  const file = event.target.files[0];
  if (file && file.type.startsWith('image/')) {
    processScreenshotFile(file);
  }
}

function processScreenshotFile(file) {
  // Store the File directly so handleConfirmAddStep doesn't race on an async fetch (LOW-025)
  newStepScreenshotBlob = file;
  const reader = new FileReader();
  reader.onload = (e) => {
    screenshotPreview.src = e.target.result;
    screenshotPreview.hidden = false;
    screenshotUpload.classList.add('has-image');
  };
  reader.readAsDataURL(file);
}

async function handleConfirmAddStep() {
  const description = newStepDescription.value.trim();

  if (!description) {
    showMessage('Please enter a step description', 'error');
    return;
  }

  try {
    showMessage('Adding step...', 'info');

    // Find the position to insert
    const afterStepIndex = stepsData.findIndex(s => s.id === insertAfterStepId);
    const newSequence = afterStepIndex + 2;

    // Create new step
    const newStep = {
      id: Utils.generateUUID(),
      sessionId: sessionId,
      sequence: newSequence,
      action: newStepAction.value,
      description: description,
      fieldName: 'Manual Step',
      // The page of the step it follows (the session's start page used to put
      // a wrong "Page:" line under a step added after a page change).
      url: stepsData[afterStepIndex]?.url || stepsData[afterStepIndex + 1]?.url || sessionData.env?.url || '',
      timestamp: new Date().toISOString(),
      isSensitive: false,
      hasScreenshot: !!newStepScreenshotBlob
    };

    // Add step to database
    await storage.addStep(newStep);

    // If screenshot provided, save it as both blob AND data URL so it
    // survives the chrome.storage.local JSON round-trip.
    if (newStepScreenshotBlob) {
      let dataUrl = null;
      try {
        dataUrl = await Utils.blobToDataURL(newStepScreenshotBlob);
      } catch (err) {
        Logger.warn('Failed to convert new screenshot to data URL:', err);
      }

      await storage.addAsset({
        id: Utils.generateUUID(),
        sessionId: sessionId,
        stepId: newStep.id,
        type: 'screenshot',
        blob: newStepScreenshotBlob,   // live-session use (won't survive reload)
        data: dataUrl,                  // persisted base64 string (survives reload)
        createdAt: new Date().toISOString()
      });
      // PERF-008: Invalidate cache so new screenshot is picked up
      invalidateAssetCache();
    }

    // Save history BEFORE mutation
    saveToHistory('add');

    // Insert into array and resequence + persist
    stepsData.splice(afterStepIndex + 1, 0, newStep);
    await resequenceAndPersist();

    closeAddStepModal();
    showMessage('Step added successfully!', 'success');
  } catch (error) {
    Logger.error('Failed to add step:', error);
    showMessage('Failed to add step: ' + error.message, 'error');
  }
}

// ==================== Step Actions ====================

async function handleDeleteStep(stepId) {
  try {
    // Save history BEFORE mutation
    saveToHistory('delete');

    // UX-017: capture the screenshot asset before deleting so undo can
    // restore it if it's no longer in storage by the time the user clicks undo.
    await captureAssetsForUndo([stepId]);

    // PERF-007: pass sessionId — the review page always knows it, and
    // deleteStep() only scans every session on disk when it isn't given.
    await storage.deleteStep(stepId, sessionId);
    stepsData = stepsData.filter(s => s.id !== stepId);

    // PERF-008: Invalidate asset cache if step had a screenshot
    invalidateAssetCache();

    await resequenceAndPersist();

    // UX-017: Show undo hint in the toast
    showMessageWithUndo('Step deleted');
  } catch (error) {
    Logger.error('Failed to delete step:', error);
    showMessage('Failed to delete: ' + error.message, 'error');
  }
}

async function handleBulkDelete() {
  const selectedSteps = stepsData.filter(s => s.selected);

  if (!selectedSteps.length) {
    showMessage('No steps selected.', 'error');
    return;
  }

  if (!confirm(`Delete ${selectedSteps.length} selected step(s)?`)) return;

  try {
    // Save history BEFORE mutation
    saveToHistory('bulk-delete');

    // STR-MED-002: Use batch delete for better performance
    const stepIds = selectedSteps.map(s => s.id);

    // UX-017: capture screenshot assets before deleting (see handleDeleteStep)
    await captureAssetsForUndo(stepIds);

    // PERF-007: pass sessionId so this doesn't scan every session on disk.
    await storage.batchDeleteSteps(stepIds, sessionId);

    stepsData = stepsData.filter(s => !s.selected);

    // PERF-008: invalidate asset cache — same reasoning as handleDeleteStep.
    invalidateAssetCache();

    await resequenceAndPersist();
    showMessage('Selected steps deleted.', 'success');
  } catch (error) {
    Logger.error('Bulk delete failed:', error);
    showMessage('Failed to delete: ' + error.message, 'error');
  }
}

function handleCheckboxChange(e) {
  const stepId = e.target.dataset.stepId;
  const isChecked = e.target.checked;
  const step = stepsData.find(s => s.id === stepId);
  if (step) {
    step.selected = isChecked;
    Logger.info('Step checkbox changed:', stepId, isChecked);
  }
  updateBulkDeleteButton();
}

function updateBulkDeleteButton() {
  // From the steps, as handleBulkDelete reads them, not from the checkboxes:
  // the cards may be about to be redrawn, or hidden behind the table.
  if (bulkDeleteBtn) {
    bulkDeleteBtn.disabled = !stepsData.some(s => s.selected);
  }
}

// ==================== Drag & Drop Reordering ====================

function handleDragStart(event) {
  // UX-009: drag starts from .step-handle; find parent card for stepId
  const handle = event.currentTarget;
  const card = handle.closest('.step-card');
  if (!card) return;
  draggedStepId = card.dataset.stepId;
  card.classList.add('dragging');
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
  }
}

// UX-009 fix: find the card whose vertical midpoint the cursor is currently
// above. Returns null when the cursor is below every remaining card, which
// means "insert at the end" — previously that case had no drop target at
// all (per-card dragover only), so dropping past the last step silently
// did nothing.
function getDragAfterElement(container, y) {
  // PERF-008: cards now stay in the DOM (display:none) when filtered out by
  // search, so they must be excluded here too — their getBoundingClientRect()
  // would otherwise return a zeroed rect and skew the distance calculation.
  const cards = [...container.querySelectorAll('.step-card:not(.dragging):not(.is-filtered-out)')];
  return cards.reduce((closest, card) => {
    const box = card.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > closest.offset) {
      return { offset, element: card };
    }
    return closest;
  }, { offset: Number.NEGATIVE_INFINITY, element: null }).element;
}

function clearDropIndicator() {
  document.querySelectorAll('.add-between.drag-target').forEach(el =>
    el.classList.remove('drag-target')
  );
}

// The insertion point is shown as an overlay on the existing `.add-between`
// strip (the same one used for the "+" add-step button) instead of a dashed
// border around the whole target card, so the drop point reads as "insert
// here" rather than a card-to-card swap.
function showDropIndicator(afterElement) {
  clearDropIndicator();
  const indicator = afterElement
    ? afterElement.previousElementSibling
    : document.querySelectorAll('.add-between')[document.querySelectorAll('.add-between').length - 1];
  if (indicator && indicator.classList.contains('add-between')) {
    indicator.classList.add('drag-target');
  }
}

function handleContainerDragOver(event) {
  if (!draggedStepId) return;
  event.preventDefault();
  const afterElement = getDragAfterElement(stepsContainer, event.clientY);
  showDropIndicator(afterElement);
}

async function handleContainerDrop(event) {
  if (!draggedStepId) return;
  event.preventDefault();

  const afterElement = getDragAfterElement(stepsContainer, event.clientY);
  clearDropIndicator();

  const fromIndex = stepsData.findIndex(s => s.id === draggedStepId);
  if (fromIndex === -1) return;

  // toIndex is where the dragged step should land relative to the
  // PRE-removal array; null afterElement means "past the last card".
  const toIndex = afterElement
    ? stepsData.findIndex(s => s.id === afterElement.dataset.stepId)
    : stepsData.length;
  if (toIndex === -1) return;

  const insertIndex = toIndex > fromIndex ? toIndex - 1 : toIndex;
  if (insertIndex === fromIndex) return;

  // Save history BEFORE mutation
  saveToHistory('reorder');

  const [moved] = stepsData.splice(fromIndex, 1);
  stepsData.splice(insertIndex, 0, moved);

  await resequenceAndPersist({ reorderOnly: true });
}

function handleDragEnd(event) {
  // UX-009: handle is currentTarget; remove classes from parent card
  const handle = event.currentTarget;
  const card = handle ? handle.closest('.step-card') : null;
  if (card) card.classList.remove('dragging');
  draggedStepId = null;
  clearDropIndicator();
  document.querySelectorAll('.step-card.dragging').forEach(el =>
    el.classList.remove('dragging')
  );
}

async function resequenceAndPersist({ reorderOnly = false } = {}) {
  stepsData.forEach((step, index) => {
    step.sequence = index + 1;
  });

  await storage.updateAllSteps(sessionId, stepsData);

  if (sessionData) {
    sessionData.stepCount = stepsData.length;
    await storage.updateSession(sessionData);
    sessionStepCount.textContent = stepsData.length;
  }

  // T-16: a reorder used to rebuild every card (and re-decode every
  // screenshot), losing scroll position; now the existing cards are moved.
  if (reorderOnly && currentView !== 'table' && reorderCardsInDom()) return;
  await renderSteps();
}

/**
 * T-16: put the existing step cards (each with the "+" strip before it) in
 * stepsData order and renumber them, without re-rendering.
 * @returns {boolean} false when the DOM doesn't match stepsData — the caller
 *   then falls back to a full render
 */
function reorderCardsInDom() {
  const container = stepsContainer;
  const pairs = [];
  for (const step of stepsData) {
    const card = container.querySelector(`.step-card[data-step-id="${CSS.escape(step.id)}"]`);
    const strip = card?.previousElementSibling;
    if (!card || !strip?.classList.contains('add-between')) return false;
    pairs.push({ step, card, strip });
  }
  const endStrip = container.querySelector('.btn-add[data-after-last]')?.closest('.add-between');

  for (const { strip, card } of pairs) {
    container.appendChild(strip);
    container.appendChild(card);
  }
  if (endStrip) container.appendChild(endStrip);

  for (const { step, card, strip } of pairs) {
    const n = step.sequence;
    const badge = card.querySelector('.step-number-badge');
    if (badge) badge.textContent = n;
    for (const el of [...card.querySelectorAll('[aria-label]'), ...strip.querySelectorAll('[aria-label]')]) {
      el.setAttribute('aria-label', el.getAttribute('aria-label').replace(/\bstep \d+\b/, `step ${n}`));
    }
  }
  applyFilters(); // re-applies search/filter and recomputes the move-button edges
  return true;
}

// ==================== Export + Progress ====================

// ==================== v1.2 features (ported) ====================
//
// Re-implemented on the current code rather than copied: v1.2's own versions
// interpolated step.id into attributes unescaped, numbered rows by filtered
// index instead of step.sequence, called a storage variable (fsStorage) that
// does not exist here, and mutated steps before writes with no rollback.

// R-001: current view. Per-viewer convenience, so localStorage (guarded —
// the accessor itself can throw in some contexts).
let currentView = 'cards';
try {
  if (localStorage.getItem('testsnapper_view') === 'table') currentView = 'table';
} catch (_) { /* default to cards */ }

function switchView(view) {
  currentView = view === 'table' ? 'table' : 'cards';
  try { localStorage.setItem('testsnapper_view', currentView); } catch (_) { /* non-critical */ }
  const cardsBtn = document.getElementById('viewCardsBtn');
  const tableBtn = document.getElementById('viewTableBtn');
  cardsBtn?.classList.toggle('active', currentView === 'cards');
  tableBtn?.classList.toggle('active', currentView === 'table');
  cardsBtn?.setAttribute('aria-pressed', String(currentView === 'cards'));
  tableBtn?.setAttribute('aria-pressed', String(currentView === 'table'));
  // "Add step at end" belongs to the card layout.
  const addFooter = document.querySelector('.add-step-footer');
  if (addFooter) addFooter.hidden = currentView === 'table';
}

// Columns a user may edit in the table. A fixed allowlist — data-field is read
// back from the DOM on blur and used as a property key, so it must never be
// free-form.
const TABLE_EDITABLE = {
  fieldName: 'Field name',
  value: 'Value',
  description: 'Description'
};

function tableCellValue(step, field) {
  return field === 'description'
    ? (step.description || generateStepDescription(step))
    : (step[field] || '');
}

function editableCell(step, field, n) {
  return `<td contenteditable="true" class="table-editable" role="textbox"
      data-step-id="${Utils.escapeHtml(step.id)}" data-field="${field}"
      aria-label="${TABLE_EDITABLE[field]} for step ${n}">${Utils.escapeHtml(tableCellValue(step, field))}</td>`;
}

function renderTableView(steps) {
  const container = document.getElementById('tableContainer');
  if (!container) return;
  if (!steps.length) { container.innerHTML = ''; return; }

  const rows = steps.map((s, i) => {
    const n = s.sequence || (i + 1);
    const badge = ACTION_BADGES[s.action] || { style: 'default', label: 'Step' };
    const url = s.action === 'navigate' ? (s.value || s.url) : s.url;
    // Redacted values are read-only. v1.2 made them editable, so correcting a
    // "••••" cell would have overwritten the stored value with mask characters.
    const valueCell = s.isSensitive
      ? `<td class="table-sensitive">${Utils.escapeHtml(s.value || '')} <span class="step-redacted">Redacted</span></td>`
      : editableCell(s, 'value', n);
    return `<tr>
      <td class="table-time">${n}</td>
      <td>${renderActionChip(s)}</td>
      ${editableCell(s, 'fieldName', n)}
      ${valueCell}
      ${editableCell(s, 'description', n)}
      <td class="table-url" title="${Utils.escapeHtml(url || '')}">${Utils.escapeHtml(shortUrl(url))}</td>
      <td class="table-time">${s.timestamp ? Utils.escapeHtml(new Date(s.timestamp).toLocaleTimeString()) : '—'}</td>
      <td class="table-verdict" data-verdict="${s.verdict === 'pass' || s.verdict === 'fail' ? s.verdict : ''}">${Utils.escapeHtml(verdictLabel(s))}</td>
    </tr>`;
  }).join('');

  // No Selector column — acd82c4 removed locators, reconfirmed for this port.
  container.innerHTML = `
    <table class="review-table">
      <caption class="visually-hidden">Recorded steps</caption>
      <thead><tr>
        <th scope="col">#</th><th scope="col">Action</th><th scope="col">Field name</th>
        <th scope="col">Value</th><th scope="col">Description</th><th scope="col">URL</th><th scope="col">Time</th><th scope="col">Result</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;

  container.querySelectorAll('.table-editable').forEach(cell => {
    cell.addEventListener('blur', handleTableCellEdit);
    // Enter commits rather than inserting a line break into a single-line field.
    cell.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); cell.blur(); }
    });
  });
}

async function handleTableCellEdit(e) {
  const cell = e.currentTarget;
  const field = cell.dataset.field;
  if (!Object.prototype.hasOwnProperty.call(TABLE_EDITABLE, field)) return;
  const step = stepsData.find(s => s.id === cell.dataset.stepId);
  if (!step) return;

  const newVal = cell.innerText.trim();
  const oldVal = tableCellValue(step, field);
  if (newVal === oldVal) return;

  saveToHistory('edit');
  const previous = step[field];
  const previousNeedsName = step.needsName;
  step[field] = newVal;
  // Naming the field resolves a deferred "Name later" (F-4).
  // undefined, not deleted: updateStep merges, so a missing field would stay stored.
  if (field === 'fieldName' && newVal) step.needsName = undefined;
  try {
    await trackWrite(storage.updateStep(step));
  } catch (err) {
    // Roll back — otherwise the table shows an edit that was never persisted
    // (the same failure shape as P1-6).
    step[field] = previous;
    if (previousNeedsName) step.needsName = previousNeedsName;
    cell.innerText = oldVal;
    showMessage(`Couldn't save that edit — ${err.message}. The previous value was restored.`, 'error');
  }
}

// R-004: export configuration. Per-viewer convenience, so localStorage.
const SCREENSHOT_SIZES = ['full', 'medium', 'small'];

function readExportConfig() {
  const size = document.getElementById('ecScreenshotSize')?.value;
  const config = {
    includeScreenshots: document.getElementById('ecIncludeScreenshots')?.checked !== false,
    screenshotSize: SCREENSHOT_SIZES.includes(size) ? size : 'full'
  };
  try { localStorage.setItem('testsnapper_export_config', JSON.stringify(config)); } catch (_) { /* non-critical */ }
  return config;
}

function restoreExportConfig() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('testsnapper_export_config') || 'null'); } catch (_) { /* ignore */ }
  if (!saved || typeof saved !== 'object') return;
  const include = document.getElementById('ecIncludeScreenshots');
  const size = document.getElementById('ecScreenshotSize');
  if (include && typeof saved.includeScreenshots === 'boolean') include.checked = saved.includeScreenshots;
  if (size && SCREENSHOT_SIZES.includes(saved.screenshotSize)) size.value = saved.screenshotSize;
}

function showExportPreview() {
  const config = readExportConfig();
  const content = document.getElementById('exportPreviewContent');
  if (!content) return;
  // Exports include every step in sequence order regardless of on-screen
  // filters, so the preview does too — otherwise it would misrepresent the file.
  const preview = [...stepsData]
    .sort((a, b) => (a.sequence || 0) - (b.sequence || 0))
    .slice(0, 5);
  const sizeLabel = { full: 'full size', medium: '800px', small: '400px' }[config.screenshotSize];
  const rows = preview.map(s => {
    const badge = ACTION_BADGES[s.action] || { style: 'default', label: 'Step' };
    return `<tr>
      <td class="table-time">${s.sequence || ''}</td>
      <td>${renderActionChip(s)}</td>
      <td>${Utils.escapeHtml(s.description || generateStepDescription(s))}</td>
    </tr>`;
  }).join('');
  content.innerHTML = `
    <p class="preview-note">Screenshots: ${config.includeScreenshots ? `included (${sizeLabel})` : 'omitted'} ·
      ${stepsData.length} step${stepsData.length === 1 ? '' : 's'} in the full export.</p>
    <table class="review-table">
      <thead><tr><th scope="col">#</th><th scope="col">Action</th><th scope="col">Step</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  openDialog(document.getElementById('exportPreviewModal'));
}

// R-003: privacy audit, driven by the authoritative isSensitive flag. v1.2
// counted redactions by matching the literal strings '[REDACTED]' and '***',
// but the redactor writes '••••••••', '***-**-****', '**** **** **** ****' and
// others — so its count was effectively always zero.
function showPrivacyAudit() {
  const content = document.getElementById('privacyAuditContent');
  if (!content) return;
  const redacted = [...stepsData]
    .filter(s => s.isSensitive)
    .sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
  const withShots = redacted.filter(s => _assetCache && _assetCache.has(s.id)).length;

  let html = `<p class="audit-summary"><strong>${redacted.length}</strong> value${redacted.length === 1 ? '' : 's'} masked before saving.</p>`;
  if (withShots) {
    html += `<p class="audit-warning">Of these, <strong>${withShots}</strong> ${withShots === 1 ? 'has' : 'have'} a screenshot.
      Screenshots are <strong>not</strong> redacted — the value may be visible in the image. Review them before sharing.</p>`;
  }
  if (redacted.length) {
    html += `<table class="review-table">
      <thead><tr><th scope="col">#</th><th scope="col">Field</th><th scope="col">Stored value</th><th scope="col">Screenshot</th></tr></thead>
      <tbody>${redacted.map(s => `<tr>
        <td class="table-time">${s.sequence || ''}</td>
        <td>${Utils.escapeHtml(s.fieldName || '—')}</td>
        <td class="table-sensitive">${Utils.escapeHtml(s.value || '—')}</td>
        <td>${_assetCache && _assetCache.has(s.id) ? 'Yes — review' : '—'}</td>
      </tr>`).join('')}</tbody>
    </table>`;
  } else {
    html += '<p class="audit-empty">No values in this session were identified as sensitive.</p>';
  }
  content.innerHTML = html;
  openDialog(document.getElementById('privacyAuditModal'));
}

function setupV12Features() {
  switchView(currentView);
  restoreExportConfig();

  // Descriptions were sized once at render and never again, so resizing the
  // window re-wrapped the text inside a fixed height and clipped it.
  window.addEventListener('resize', debounce(() => {
    document.querySelectorAll('.step-description-area').forEach(autosizeTextarea);
  }, 150));

  document.getElementById('viewCardsBtn')?.addEventListener('click', () => { switchView('cards'); renderSteps(); });
  document.getElementById('viewTableBtn')?.addEventListener('click', () => { switchView('table'); renderSteps(); });
  document.getElementById('previewExportBtn')?.addEventListener('click', showExportPreview);
  document.getElementById('privacyAuditBtn')?.addEventListener('click', showPrivacyAudit);
  document.getElementById('ecIncludeScreenshots')?.addEventListener('change', readExportConfig);
  document.getElementById('ecScreenshotSize')?.addEventListener('change', readExportConfig);

  wireDialog(document.getElementById('screenshotViewer'), document.getElementById('closeScreenshotViewer'));
  wireDialog(document.getElementById('exportPreviewModal'), document.getElementById('closeExportPreview'));
  wireDialog(document.getElementById('privacyAuditModal'), document.getElementById('closePrivacyAudit'));

}

// ==================== Generic dialog helper (v1.2 port) ====================
//
// The v1.2 design adds three dialogs (screenshot viewer, export preview,
// privacy audit). v1.2's own versions were bare <div>s shown with inline
// display:flex — no role, no focus management, no Escape, background still
// tabbable. Rather than repeat A-7's fix three times, they share this helper.

const _dialogReturnFocus = new WeakMap();

function openDialog(overlay) {
  if (!overlay) return;
  _dialogReturnFocus.set(overlay, document.activeElement);
  overlay.classList.add('active');
  const appWrapper = document.querySelector('.app-wrapper');
  if (appWrapper) appWrapper.inert = true;
  const first = overlay.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (first) first.focus();
}

function closeDialog(overlay) {
  if (!overlay || !overlay.classList.contains('active')) return;
  overlay.classList.remove('active');
  // Only release inert when no other dialog is still open.
  if (!document.querySelector('.modal-overlay.active')) {
    const appWrapper = document.querySelector('.app-wrapper');
    if (appWrapper) appWrapper.inert = false;
  }
  const back = _dialogReturnFocus.get(overlay);
  if (back && typeof back.focus === 'function') back.focus();
}

/** Wire close button, backdrop click and Escape for a dialog overlay. */
function wireDialog(overlay, closeBtn) {
  if (!overlay) return;
  if (closeBtn) closeBtn.addEventListener('click', () => closeDialog(overlay));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeDialog(overlay); });
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDialog(overlay); }
  });
}

// ==================== E-4: hide parts of a screenshot ====================
// The automatic covers only know about form fields. Here the user can black
// out anything else (an account number in a table, a customer's name) before
// exporting. The boxes are burned into the stored image.

let _redactStepId = null;
let _redactBoxes = [];

function setRedactMode(on) {
  const layer = document.getElementById('redactLayer');
  layer.hidden = !on;
  layer.innerHTML = '';
  _redactBoxes = [];
  document.getElementById('redactStartBtn').hidden = on;
  for (const id of ['redactHint', 'redactUndoBtn', 'redactCancelBtn', 'redactSaveBtn']) {
    document.getElementById(id).hidden = !on;
  }
}

function setupRedactTool() {
  const layer = document.getElementById('redactLayer');
  const img = document.getElementById('screenshotViewerImg');
  if (!layer || !img) return;
  let start = null;
  let box = null;

  document.getElementById('redactStartBtn').addEventListener('click', () => setRedactMode(true));
  document.getElementById('redactCancelBtn').addEventListener('click', () => setRedactMode(false));
  document.getElementById('redactUndoBtn').addEventListener('click', () => {
    _redactBoxes.pop();
    layer.lastElementChild?.remove();
  });
  document.getElementById('redactSaveBtn').addEventListener('click', () => trackWrite(saveRedactedScreenshot()));

  layer.addEventListener('pointerdown', (e) => {
    const r = layer.getBoundingClientRect();
    start = { x: e.clientX - r.left, y: e.clientY - r.top };
    box = document.createElement('div');
    box.className = 'redact-box';
    layer.appendChild(box);
    layer.setPointerCapture(e.pointerId);
  });
  layer.addEventListener('pointermove', (e) => {
    if (!start || !box) return;
    const r = layer.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - r.left, r.width));
    const y = Math.max(0, Math.min(e.clientY - r.top, r.height));
    Object.assign(box.style, {
      left: `${Math.min(start.x, x)}px`, top: `${Math.min(start.y, y)}px`,
      width: `${Math.abs(x - start.x)}px`, height: `${Math.abs(y - start.y)}px`
    });
  });
  layer.addEventListener('pointerup', () => {
    if (!box) return;
    const w = parseFloat(box.style.width) || 0;
    const h = parseFloat(box.style.height) || 0;
    if (w < 4 || h < 4) { box.remove(); }
    else {
      // Store in the image's own pixels so the result does not depend on how
      // large the viewer happened to show it.
      const scale = img.naturalWidth / img.clientWidth;
      _redactBoxes.push({
        x: parseFloat(box.style.left) * scale, y: parseFloat(box.style.top) * scale,
        w: w * scale, h: h * scale
      });
    }
    start = null;
    box = null;
  });
}

async function saveRedactedScreenshot() {
  const img = document.getElementById('screenshotViewerImg');
  if (!_redactStepId || !_redactBoxes.length) { setRedactMode(false); return; }
  try {
    const assets = await storage.getAssetsByStepId(_redactStepId, sessionId);
    const asset = assets && assets[0];
    if (!asset) throw new Error('screenshot not found');
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    ctx.fillStyle = '#111827';
    for (const b of _redactBoxes) ctx.fillRect(b.x, b.y, b.w, b.h);
    const original = asset.dataUrl || asset.data || '';
    const mime = /^data:image\/jpe?g/i.test(original) ? 'image/jpeg' : 'image/png';
    const dataUrl = canvas.toDataURL(mime, 0.92);
    await storage.replaceAsset({ ...asset, dataUrl, data: undefined, redacted: true });
    invalidateAssetCache();
    await renderSteps();
    img.src = dataUrl;
    setRedactMode(false);
    showMessage('Screenshot saved with the hidden areas blacked out.', 'success');
  } catch (err) {
    Logger.error('Failed to save redacted screenshot:', err);
    showMessage(`Couldn't save the screenshot — ${err.message}`, 'error');
  }
}

function openScreenshotViewer(stepId) {
  const overlay = document.getElementById('screenshotViewer');
  const img = document.getElementById('screenshotViewerImg');
  const title = document.getElementById('screenshotViewerTitle');
  const thumb = document.querySelector(`.step-thumb[data-step-id="${CSS.escape(stepId)}"] img`);
  if (!overlay || !img || !thumb) return;
  const step = stepsData.find(s => s.id === stepId);
  const n = step?.sequence || '';
  img.src = thumb.src;
  img.alt = `Screenshot for step ${n}`;
  img.hidden = false;
  _redactStepId = stepId; // E-4
  setRedactMode(false);
  if (title) title.textContent = n ? `Step ${n} — screenshot` : 'Screenshot';
  openDialog(overlay);
}

// A-7: remembers what to hand focus back to when the export modal closes.
let _progressTriggerElement = null;

function showProgressModal() {
  if (!progressModal) return;
  _progressTriggerElement = document.activeElement;
  progressModal.classList.add('active');
  updateProgressUI(0, 'Starting export...');

  // A-7 (WCAG 2.4.3/2.1.2): focus stayed on the Export button BEHIND the scrim,
  // and Tab walked every step textarea underneath the overlay. Move focus in
  // and make the rest of the page inert for the duration.
  const appWrapper = document.querySelector('.app-wrapper') || document.querySelector('main');
  if (appWrapper) appWrapper.inert = true;
  if (cancelExportBtn) cancelExportBtn.focus();
}

function hideProgressModal() {
  if (!progressModal) return;
  progressModal.classList.remove('active');
  const appWrapper = document.querySelector('.app-wrapper') || document.querySelector('main');
  if (appWrapper) appWrapper.inert = false;
  if (_progressTriggerElement && typeof _progressTriggerElement.focus === 'function') {
    _progressTriggerElement.focus();
  }
  _progressTriggerElement = null;
}

// FUNC-009: shared by the local export's progressCallback (exportSession runs
// in-process now — there is no background 'exportProgress' message to listen for).
function updateProgressUI(percent, status) {
  const circle = document.getElementById('progressCircle');
  const pct = Math.round(percent || 0);
  if (progressPercent) {
    progressPercent.textContent = `${pct}%`;
    // A-7: expose progress to assistive tech, not just to sighted users.
    progressPercent.setAttribute('aria-valuenow', String(pct));
    progressPercent.setAttribute('aria-valuetext', `${pct} percent`);
  }
  if (progressStatus) progressStatus.textContent = status || 'Exporting...';
  if (circle) circle.style.strokeDashoffset = 125.6 - (pct / 100) * 125.6;
}

async function handleSaveAndExport() {
  // P1-9: saveExportBtn was never disabled, so the natural response to an
  // apparently-hung export (click it again) launched a SECOND concurrent export
  // of the same session.
  if (saveExportBtn.disabled) return;
  saveExportBtn.disabled = true;

  try {
    showMessage('Saving changes...', 'info');
    await saveSessionName();

    const format = exportFormatSelect.value;
    showProgressModal();

    // R-004: the Configure Export panel's choices reach the export.
    exportCancelRequested = false;
    const result = await exportService.exportSession(sessionId, format, (progress) => {
      updateProgressUI(progress.percent || 0, progress.status);
    }, readExportConfig());

    // The user may press Cancel in the moment between the file being built
    // and the download starting; the dialog has already said "cancelled".
    if (exportCancelRequested) throw exportCancelledError();

    let downloadUrl;
    const filename = result.filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');

    if (result.blob) {
      downloadUrl = URL.createObjectURL(result.blob);
    } else {
      const utf8Bytes = new TextEncoder().encode(result.content);
      let binary = '';
      for (let i = 0; i < utf8Bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, utf8Bytes.subarray(i, i + 0x8000));
      }
      downloadUrl = `data:${result.mimeType};charset=utf-8;base64,${btoa(binary)}`;
    }

    await chrome.downloads.download({ url: downloadUrl, filename, saveAs: false, conflictAction: 'uniquify' });
    // P1-9: revoking on the next line races the download's own read of the
    // blob. chrome.downloads.download resolves when the item is CREATED, not
    // when the bytes have been consumed.
    if (result.blob) setTimeout(() => URL.revokeObjectURL(downloadUrl), 60000);

    hideProgressModal();
    // P2-6: .docx is built with the bundled docx library; if that fails to
    // load, the service falls back to a Word-compatible HTML .doc. Say so.
    if (format === 'docx' && !/\.docx$/i.test(filename)) {
      showMessage('Exported as a Word-compatible .doc — the .docx library could not load. Word opens it, but tools that read .docx may not.', 'warning');
    } else {
      showMessage(`Exported as ${format.toUpperCase()} successfully!`, 'success');
    }
  } catch (error) {
    hideProgressModal();
    // FUNC-009: a user-triggered cancelExport() surfaces here as a thrown
    // error from exportSession — show it as a neutral cancellation, not a failure.
    if (error?.name === 'ExportCancelled') {
      showMessage('Export cancelled.', 'info');
    } else {
      Logger.error('Save and export failed:', error);
      showMessage(
        `Export failed — ${error.message}. Your session is safe; CSV and JSON don't need the Word/PDF libraries.`,
        'error'
      );
    }
  } finally {
    // FUNC-009: clear the cancel flag, or the NEXT export would be treated as
    // pre-cancelled and abort before it starts.
    exportService.resetCancellation(sessionId);
    saveExportBtn.disabled = false;
  }
}

// ==================== UI Helpers ====================

function showMessage(text, type = 'info') {
  Utils.showMessage(messageDiv, text, type);
}

/**
 * UX-017: Show a message with a clickable Undo link.
 */
function showMessageWithUndo(text) {
  // Clear any previous timer
  if (messageDiv._msgTimer) {
    clearTimeout(messageDiv._msgTimer);
    messageDiv._msgTimer = null;
  }
  messageDiv.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = text + ' — ';
  // A-1 (4.1.2): a real <button>, not <a href="#"> with a click handler.
  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'link-button';
  undoBtn.textContent = 'Undo';
  undoBtn.addEventListener('click', () => {
    messageDiv.style.display = 'none';
    undo();
  });
  messageDiv.appendChild(span);
  messageDiv.appendChild(undoBtn);
  messageDiv.className = 'message success';
  messageDiv.style.display = 'block';
  // F-18 / WCAG 2.2.1: this vanished after 6 seconds, and it is the one
  // affordance for recovering deleted steps — a slower reader, or anyone who
  // glanced away, lost it for good. It now stays until the next message
  // replaces it. (Ctrl+Z / the header Undo button still work regardless.)
}

function hideMessage() {
  messageDiv.style.display = 'none';
}

// ==================== Initialize ====================

document.addEventListener('DOMContentLoaded', init);