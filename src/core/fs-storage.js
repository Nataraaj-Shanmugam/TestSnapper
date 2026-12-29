/**
 * FSStorageManager — Storage abstraction that routes to filesystem or chrome.storage buffer
 *
 * In window contexts (popup, review page): reads/writes directly to the filesystem
 * via FileSync using the File System Access API.
 *
 * In service worker context (background.js): reads/writes to chrome.storage.local
 * as a temporary buffer during active recording.
 *
 * Provides the same public API as StorageManager so callers need minimal changes.
 *
 * A Proxy wraps the instance so any method not explicitly defined here is
 * auto-routed: service-worker → buffer, window → filesystem (or buffer fallback).
 * This future-proofs the class against new methods added to StorageManager/FileSync.
 *
 * updateStep/deleteStep use the sessionId parameter for direct lookup
 * instead of scanning all session files.
 *
 * exportAllData() no longer routes through the runtime message bus.
 * In filesystem mode it reads directly from FileSync, screenshots included (T-73).
 * In either mode it aborts with a user-friendly error if the payload would exceed ~50MB.
 */

import { FileSync } from './file-sync.js';
import { StorageManager } from './storage.js';
import { getPendingFlush, addPendingFlush, removePendingFlush } from './flush-utils.js';
import { Logger } from './logger.js';
import { sanitizeUrl, sanitizeSessionEnv } from './privacy-utils.js';
import { validateBackup, stripStepForBackup } from './backup-validator.js';
import { normalizeLegacyIncompleteName } from './schema-migrator.js';

/**
 * SEC-1 backstop: strip sensitive query params from a step's URLs in
 * exported/backed-up data (covers sessions recorded before capture-time
 * sanitization existed).
 */
function sanitizeStepUrlsForExport(step) {
  const out = stripStepForBackup(step); // T-84: no selectors in backups
  if (typeof out.url === 'string') out.url = sanitizeUrl(out.url);
  if (out.action === 'navigate' && typeof out.value === 'string') out.value = sanitizeUrl(out.value);
  return out;
}

// Abort threshold for chrome.storage bulk export (bytes)
const EXPORT_SIZE_LIMIT_BYTES = 50 * 1024 * 1024; // 50 MB

/**
 * One Web Lock around everything a page does with recordings.
 *
 * The popup moves a finished recording from chrome.storage to the save folder
 * while the review page that opens on Stop is reading it. Each check ("still
 * in the buffer?") and the read or write that follows it were separate steps,
 * so the review page could be sent to a buffer the popup had just emptied:
 * "Session not found", or a page with no steps. An edit made in that moment
 * was written to the copy about to be deleted.
 *
 * Readers share the lock; the move and every write hold it alone. It is one
 * lock for all sessions because they share the session list and sessions.json.
 * Chrome releases it when a page closes, so a popup closed in mid-move can't
 * block anyone. The service worker doesn't take it: it can't reach the folder,
 * and marks a recording as waiting only once it has finished writing it.
 */
const LOCK_NAME = 'testsnapper-recordings';
const LOCK_MODES = {
  getSession: 'shared',
  getSteps: 'shared',
  getAllAssets: 'shared',
  getAssetsByStepId: 'shared',
  getAllSessions: 'shared',
  exportAllData: 'shared',
  createSession: 'exclusive',
  updateSession: 'exclusive',
  updateSessionName: 'exclusive',
  clearSession: 'exclusive',
  flushSession: 'exclusive',
  addStep: 'exclusive',
  updateStep: 'exclusive',
  deleteStep: 'exclusive',
  updateAllSteps: 'exclusive',
  batchUpdateSteps: 'exclusive',
  batchDeleteSteps: 'exclusive',
  addAsset: 'exclusive',
  replaceAsset: 'exclusive',
  deleteAssets: 'exclusive',
  importData: 'exclusive'
};

/** Run `fn` holding the lock. Not re-entrant: never call it from inside `fn`. */
function withLock(mode, fn) {
  const locks = globalThis.navigator?.locks;
  return locks?.request ? locks.request(LOCK_NAME, { mode }, fn) : fn();
}

export class FSStorageManager {
  /**
   * Initialize the FSStorageManager with auto-routing Proxy
   * @returns {Proxy} Proxy instance for auto-routing unknown methods
   */
  constructor() {
    this._isServiceWorker = (typeof window === 'undefined' ||
      typeof ServiceWorkerGlobalScope !== 'undefined');
    this._buffer = new StorageManager();
    this._fileSync = this._isServiceWorker ? null : new FileSync();
    this._initialized = false;

    /**
     * Auto-routing Proxy for method dispatch
     *
     * Unknown method calls are routed based on context:
     * - Service worker: all unknown methods route to `this._buffer` (StorageManager)
     * - Window contexts: methods attempt filesystem first (FileSync), fall back to `this._buffer`
     *
     * Explicit `_fileSync`-only methods must be called directly on `this._fileSync`;
     * the Proxy will not redirect them to the filesystem if they're not defined on
     * the FSStorageManager instance.
     *
     * Note: background.js uses StorageManager directly; only window contexts
     * (popup, review page) use FSStorageManager for hybrid storage.
     */
    return new Proxy(this, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value === 'function' && Object.hasOwn(LOCK_MODES, prop)) {
          // Runs on the target, not the proxy, so a locked method that calls
          // another (replaceAsset → addAsset) doesn't wait for its own lock.
          return (...args) => (target._isServiceWorker
            ? value.apply(target, args)
            : withLock(LOCK_MODES[prop], () => value.apply(target, args)));
        }
        if (value !== undefined) return value;

        // Auto-route unknown methods: service-worker → buffer only.
        // Window context: try filesystem first, fall back to buffer.
        if (typeof target._buffer[prop] === 'function') {
          return async (...args) => {
            if (target._isServiceWorker) {
              return target._buffer[prop](...args);
            }
            return withLock('exclusive', async () => {
              const fsReady = await target.isFilesystemReady();
              if (!fsReady) {
                return target._buffer[prop](...args);
              }
              // For methods whose first argument is a sessionId, honour the buffer
              // if the session hasn't been flushed to disk yet.
              const sessionId = args[0];
              if (sessionId && typeof sessionId === 'string') {
                const inBuffer = await target.isInBuffer(sessionId);
                if (inBuffer) return target._buffer[prop](...args);
              }
              if (target._fileSync && typeof target._fileSync[prop] === 'function') {
                return target._fileSync[prop](...args);
              }
              return target._buffer[prop](...args);
            });
          };
        }

        return undefined;
      }
    });
  }

  // ════════════════════════════════════════════════════════════════
  // Accessors
  // ════════════════════════════════════════════════════════════════

  /**
   * Get the FileSync instance (window contexts only)
   * @returns {FileSync|null} FileSync instance or null in service worker context
   */
  get fileSync() {
    return this._fileSync;
  }

  /**
   * Check if the filesystem is available and configured
   * @async
   * @returns {Promise<boolean>} true if filesystem is ready for use
   */
  async isFilesystemReady() {
    if (this._isServiceWorker) return false;
    if (!this._fileSync) return false;
    const handle = await this._fileSync.getHandle();
    return handle !== null;
  }

  // ════════════════════════════════════════════════════════════════
  // Initialization
  // ════════════════════════════════════════════════════════════════

  /**
   * Initialize the storage manager.
   * Initializes both buffer and filesystem if available.
   * @async
   * @returns {Promise<boolean>} true if successful
   */
  async init() {
    // Always init the buffer (chrome.storage) for service worker or fallback.
    await this._buffer.init();
    this._initialized = true;
    return true;
  }

  // ════════════════════════════════════════════════════════════════
  // Pending flush management
  // ════════════════════════════════════════════════════════════════

  /**
   * Check if a session is in the pending flush buffer
   * @async
   * @param {string} sessionId - Session identifier
   * @returns {Promise<boolean>} true if session is buffered
   */
  async isInBuffer(sessionId) {
    const pending = await getPendingFlush();
    return pending.includes(sessionId);
  }

  /**
   * Move a buffered session from chrome.storage to the filesystem.
   * Called from window contexts after recording stops.
   *
   * Taking the session off the pending list is what makes the folder's copy
   * the real one, so it happens after the copy is complete and before the
   * buffer is emptied. The popup can close at any point: until then the buffer
   * is still whole and still used, and afterwards the folder is. The other
   * order left a pending session whose steps were already gone.
   * @async
   * @param {string} sessionId - Session identifier
   * @returns {Promise<boolean>} true if flushed successfully
   */
  async flushSession(sessionId) {
    if (this._isServiceWorker || !this._fileSync) return false;

    const fsReady = await this.isFilesystemReady();
    if (!fsReady) return false;

    // Another page may have moved it while this one waited for the lock.
    // Moving it again would put the old copy over edits made since.
    if (!(await this.isInBuffer(sessionId))) return false;

    try {
      // This page may have read the steps while they were still being recorded.
      this._buffer._stepsCache?.delete(sessionId);

      // Read from chrome.storage buffer
      const session = await this._buffer.getSession(sessionId);
      if (!session) return false;

      const steps = session.steps || await this._buffer.getSteps(sessionId);
      const assets = session.assets || await this._buffer.getAllAssets(sessionId);

      // Write to filesystem
      await this._fileSync.writeSession(session, steps, assets);

      await removePendingFlush(sessionId);
    } catch (error) {
      Logger.error(`[FSStorage] Failed to flush session ${sessionId}:`, error);
      return false;
    }

    try {
      await this._buffer.clearSession(sessionId);
    } catch (error) {
      // The move is done; what's left behind only takes up space.
      Logger.warn(`[FSStorage] Couldn't clear the buffered copy of ${sessionId}:`, error);
    }
    Logger.info(`[FSStorage] Flushed session ${sessionId} to disk`);
    return true;
  }

  /**
   * Clear a session's data from the chrome.storage buffer
   * @async
   * @param {string} sessionId - Session identifier
   * @returns {Promise<void>}
   */
  async clearBuffer(sessionId) {
    await this._buffer.clearSession(sessionId);
    await removePendingFlush(sessionId);
  }

  /**
   * Flush all pending sessions from buffer to disk
   * @async
   * @returns {Promise<void>}
   */
  async flushAllPending() {
    if (this._isServiceWorker || !this._fileSync) return;

    const pending = await getPendingFlush();
    for (const sessionId of pending) {
      await this.flushSession(sessionId);
    }
  }

  async addPendingFlush(sessionId) { return addPendingFlush(sessionId); }
  async getPendingFlush() { return getPendingFlush(); }
  async removePendingFlush(sessionId) { return removePendingFlush(sessionId); }

  // ════════════════════════════════════════════════════════════════
  // Session operations
  // ════════════════════════════════════════════════════════════════

  /**
   * Create a new session.
   * Service worker: creates in buffer and marks pending flush.
   * Window: writes directly to filesystem (falls back to buffer).
   * @async
   * @param {Object} sessionData - Session metadata
   * @returns {Promise<Object>} Created session object
   */
  async createSession(sessionData) {
    if (this._isServiceWorker) {
      // createSession must succeed before we mark pending flush — if it throws,
      // no stale entry is added (MED-003).
      const session = await this._buffer.createSession(sessionData);
      await addPendingFlush(sessionData.sessionId).catch(e =>
        Logger.warn('Failed to mark pending flush for session:', sessionData.sessionId, e)
      );
      return session;
    }

    // Window context: write directly to filesystem
    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const session = { ...sessionData, stepCount: 0 };
      await this._fileSync.writeSession(session, [], []);
      return session;
    }

    // Fallback to buffer if filesystem not ready
    return await this._buffer.createSession(sessionData);
  }

  /**
   * Get a session by ID.
   * Window: reads from filesystem (or buffer if pending flush).
   * Service worker: reads from buffer.
   * @async
   * @param {string} sessionId - Session identifier
   * @returns {Promise<Object|null>} Session object with steps and assets, or null
   */
  async getSession(sessionId) {
    if (this._isServiceWorker) {
      return await this._buffer.getSession(sessionId);
    }

    // Check if this session is still in the buffer (not yet flushed)
    const inBuffer = await this.isInBuffer(sessionId);
    if (inBuffer) {
      const buffered = await this._buffer.getSession(sessionId);
      if (buffered) return buffered;
      // Listed as waiting but gone from the buffer: a version before 1.1.11
      // was closed after emptying it. The folder has the recording.
      await removePendingFlush(sessionId);
    }

    // Read from filesystem
    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const data = await this._fileSync.readSession(sessionId);
      if (data) {
        // Steps are already clean (no screenshot data in new format)
        // Strip any legacy screenshot field just in case
        const steps = (data.steps || []).map(s => {
          const { screenshot, ...stepData } = s;
          return stepData;
        });
        const assets = await this._fileSync.readAssets(sessionId);

        return {
          ...normalizeLegacyIncompleteName(data.session),
          steps,
          assets
        };
      }
    }

    return null;
  }

  /**
   * Update session metadata.
   * Reads existing filesystem data, merges the update, and rewrites.
   * @async
   * @param {Object} sessionData - Updated session metadata
   * @returns {Promise<Object>} Updated session object
   */
  async updateSession(sessionData) {
    if (this._isServiceWorker) {
      return await this._buffer.updateSession(sessionData);
    }

    const inBuffer = await this.isInBuffer(sessionData.sessionId);
    if (inBuffer) {
      return await this._buffer.updateSession(sessionData);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const existing = await this._fileSync.readSession(sessionData.sessionId);
      if (existing) {
        const session = { ...existing.session, ...sessionData };
        const steps = existing.steps || [];
        const assets = this._extractAssets(sessionData.sessionId, steps);
        await this._fileSync.writeSession(session, steps, assets);
        return session;
      }
    }

    return await this._buffer.updateSession(sessionData);
  }

  /**
   * Get all sessions (metadata only).
   * Merges filesystem index with any sessions still in the pending-flush buffer.
   * @async
   * @returns {Promise<Array>} Array of session metadata
   */
  async getAllSessions() {
    if (this._isServiceWorker) {
      return await this._buffer.getAllSessions();
    }

    const fsReady = await this.isFilesystemReady();
    const sessions = [];

    if (fsReady) {
      const index = await this._fileSync.readSessionIndex();
      sessions.push(...index.map(normalizeLegacyIncompleteName));
    }

    // Overlay buffered sessions that haven't been flushed yet
    const pending = await getPendingFlush();
    if (pending.length > 0) {
      const bufferedSessions = await this._buffer.getAllSessions();
      for (const bs of bufferedSessions) {
        if (pending.includes(bs.sessionId)) {
          const existIdx = sessions.findIndex(s => s.sessionId === bs.sessionId);
          if (existIdx >= 0) {
            sessions[existIdx] = bs;
          } else {
            sessions.push(bs);
          }
        }
      }
    }

    return sessions;
  }

  /**
   * Update session name.
   * Reads existing filesystem data, patches the name field, and rewrites.
   * @async
   * @param {string} sessionId - Session identifier
   * @param {string} sessionName - New session name
   * @returns {Promise<Object>} Updated session object
   */
  async updateSessionName(sessionId, sessionName) {
    if (this._isServiceWorker) {
      return await this._buffer.updateSessionName(sessionId, sessionName);
    }

    const inBuffer = await this.isInBuffer(sessionId);
    if (inBuffer) {
      return await this._buffer.updateSessionName(sessionId, sessionName);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const data = await this._fileSync.readSession(sessionId);
      if (data) {
        const session = { ...data.session, sessionName };
        const assets = this._extractAssets(sessionId, data.steps || []);
        await this._fileSync.writeSession(session, data.steps || [], assets);
        return session;
      }
    }

    return await this._buffer.updateSessionName(sessionId, sessionName);
  }

  /**
   * Delete a session and all its data from both filesystem and buffer.
   * @async
   * @param {string} sessionId - Session identifier
   * @returns {Promise<boolean>} true if successful
   */
  async clearSession(sessionId) {
    if (this._isServiceWorker) {
      return await this._buffer.clearSession(sessionId);
    }

    // Clear from buffer if pending
    const inBuffer = await this.isInBuffer(sessionId);
    if (inBuffer) {
      await this.clearBuffer(sessionId);
    }

    // Clear from filesystem
    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      await this._fileSync.deleteSession(sessionId);
    }

    return true;
  }

  // ════════════════════════════════════════════════════════════════
  // Step operations
  // ════════════════════════════════════════════════════════════════

  /**
   * Add a step to a session.
   * On the filesystem this requires a full read-modify-write cycle.
   * @async
   * @param {Object} step - Step object with sessionId
   * @returns {Promise<Object>} The added step
   */
  async addStep(step) {
    if (this._isServiceWorker) {
      return await this._buffer.addStep(step);
    }

    const inBuffer = await this.isInBuffer(step.sessionId);
    if (inBuffer) {
      return await this._buffer.addStep(step);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const data = await this._fileSync.readSession(step.sessionId);
      if (data) {
        // Preserve all step fields; only strip raw image data
        const { dataUrl: _du, screenshot: _sc, ...stepFields } = step;
        const steps = [...(data.steps || []), stepFields];
        const assets = this._extractAssets(step.sessionId, steps);
        const session = { ...data.session, stepCount: steps.length };
        await this._fileSync.writeSession(session, steps, assets);
        return step;
      }
    }

    return await this._buffer.addStep(step);
  }

  /**
   * Get all steps for a session.
   * Strips the inline screenshot field — screenshots are accessed via getAllAssets.
   * @async
   * @param {string} sessionId - Session identifier
   * @returns {Promise<Array>} Array of step objects
   */
  async getSteps(sessionId) {
    if (this._isServiceWorker) {
      return await this._buffer.getSteps(sessionId);
    }

    const inBuffer = await this.isInBuffer(sessionId);
    if (inBuffer) {
      return await this._buffer.getSteps(sessionId);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const steps = await this._fileSync.readSteps(sessionId);
      // Strip on-disk-only fields from step objects returned to callers
      return steps.map(s => {
        const { screenshot, screenshotFile, ...stepData } = s;
        return stepData;
      });
    }

    return await this._buffer.getSteps(sessionId);
  }

  /**
   * Delete a single step by ID.
   * PERF-007: if sessionId is provided, opens the session file directly.
   * Falls back to scan if sessionId is not known.
   * @async
   * @param {string} stepId - Step identifier
   * @param {string} [sessionId] - Optional session identifier for direct lookup
   * @returns {Promise<boolean>} true if deleted, false if not found
   */
  async deleteStep(stepId, sessionId) {
    if (this._isServiceWorker) {
      return await this._buffer.deleteStep(stepId);
    }

    // A session can be in both places (choosing a folder copies what is
    // already there). While it is pending, the buffer is the one that's read.
    if (sessionId && await this.isInBuffer(sessionId)) {
      return await this._buffer.deleteStep(stepId);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      // If sessionId given, go directly to that session
      if (sessionId) {
        const deleted = await this._fileSync.deleteStep(sessionId, stepId);
        if (deleted) return true;
      }

      // Fallback: scan all sessions (legacy path, slower)
      const allSessions = await this._fileSync.readSessionIndex();
      for (const sessionMeta of allSessions) {
        const deleted = await this._fileSync.deleteStep(sessionMeta.sessionId, stepId);
        if (deleted) return true;
      }
    }

    return await this._buffer.deleteStep(stepId);
  }

  /**
   * Update a single step's fields.
   * PERF-007: if step.sessionId is provided, opens the file directly.
   * Falls back to scan if sessionId not in step.
   * FUNC-015: all step fields preserved via spread.
   * @async
   * @param {Object} step - Step object with id and updated fields; a field set
   *   to undefined is removed, one left out stays as it was
   * @returns {Promise<Object>} Updated step object
   */
  async updateStep(step) {
    if (this._isServiceWorker) {
      return await this._buffer.updateStep(step);
    }

    // As in deleteStep: an edit written only to the folder's copy was lost.
    if (step.sessionId && await this.isInBuffer(step.sessionId)) {
      return await this._buffer.updateStep(step);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      // Prefer direct lookup using step.sessionId
      if (step.sessionId) {
        const updated = await this._fileSync.updateStep(step.sessionId, step.id, step);
        if (updated) return updated;
      }

      // Fallback: scan all sessions
      const allSessions = await this._fileSync.readSessionIndex();
      for (const sessionMeta of allSessions) {
        const updated = await this._fileSync.updateStep(sessionMeta.sessionId, step.id, step);
        if (updated) return updated;
      }
    }

    return await this._buffer.updateStep(step);
  }

  /**
   * Replace all steps for a session.
   * Preserves existing screenshot file references by matching on step ID.
   * @async
   * @param {string} sessionId - Session identifier
   * @param {Array} steps - New array of step objects
   * @returns {Promise<boolean>} true if successful
   */
  async updateAllSteps(sessionId, steps) {
    if (this._isServiceWorker) {
      return await this._buffer.updateAllSteps(sessionId, steps);
    }

    const inBuffer = await this.isInBuffer(sessionId);
    if (inBuffer) {
      return await this._buffer.updateAllSteps(sessionId, steps);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const data = await this._fileSync.readSession(sessionId);
      if (data) {
        // Preserve existing screenshot file references — match by step id
        const existingScreenshots = new Map();
        for (const s of (data.steps || [])) {
          if (s.screenshotFile) {
            existingScreenshots.set(s.id, s.screenshotFile);
          } else if (s.screenshot) {
            // Legacy inline screenshot — keep it
            existingScreenshots.set(s.id, s.screenshot);
          }
        }
        // Preserve all step fields, restore screenshot reference
        const stepsWithScreenshots = steps.map(s => {
          const existing = existingScreenshots.get(s.id);
          if (!existing) return s;
          // Determine whether it's a file reference or legacy inline
          if (typeof existing === 'string' && existing.startsWith('screenshots/')) {
            return { ...s, screenshotFile: existing };
          } else if (typeof existing === 'string' && existing.startsWith('data:')) {
            return { ...s, screenshot: existing };
          }
          return s;
        });
        const session = { ...data.session, stepCount: steps.length };
        const assets = this._extractAssets(sessionId, stepsWithScreenshots);
        await this._fileSync.writeSession(session, stepsWithScreenshots, assets);
        return true;
      }
    }

    return await this._buffer.updateAllSteps(sessionId, steps);
  }

  /**
   * Apply partial updates to a subset of steps in a session.
   * @async
   * @param {string} sessionId - Session identifier
   * @param {Array<Object>} stepUpdates - Array of step objects with id and updated fields
   * @returns {Promise<Array>} Updated steps array
   */
  async batchUpdateSteps(sessionId, stepUpdates) {
    if (this._isServiceWorker) {
      return await this._buffer.batchUpdateSteps(sessionId, stepUpdates);
    }

    if (await this.isInBuffer(sessionId)) {
      return await this._buffer.batchUpdateSteps(sessionId, stepUpdates);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const data = await this._fileSync.readSession(sessionId);
      if (data) {
        const updateMap = new Map(stepUpdates.map(s => [s.id, s]));
        // Spread preserves all fields
        const steps = (data.steps || []).map(step => {
          const update = updateMap.get(step.id);
          return update ? { ...step, ...update } : step;
        });
        const assets = this._extractAssets(sessionId, steps);
        await this._fileSync.writeSession(data.session, steps, assets);
        return steps;
      }
    }

    return await this._buffer.batchUpdateSteps(sessionId, stepUpdates);
  }

  /**
   * Delete multiple steps by ID.
   * PERF-007: groups by session to minimize file rewrites. If the caller
   * already knows the session (the review page always does), pass it to
   * skip reading every other session's file looking for a match.
   * @async
   * @param {Array<string>} stepIds - Array of step IDs to delete
   * @param {string} [sessionId] - Optional session identifier for direct lookup
   * @returns {Promise<number>} Total number of steps deleted
   */
  async batchDeleteSteps(stepIds, sessionId) {
    if (this._isServiceWorker) {
      return await this._buffer.batchDeleteSteps(stepIds);
    }

    if (sessionId && await this.isInBuffer(sessionId)) {
      return await this._buffer.batchDeleteSteps(stepIds);
    }

    const stepIdSet = new Set(stepIds);
    let totalDeleted = 0;

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      // PERF-007: try the hinted session directly first — no full scan.
      if (sessionId) {
        totalDeleted += await this._batchDeleteStepsInSession(sessionId, stepIdSet);
      }

      // Fallback: only scan remaining (not-yet-found) ids, and skip the
      // session we already checked above.
      if (stepIdSet.size > 0) {
        const allSessions = await this._fileSync.readSessionIndex();
        for (const sessionMeta of allSessions) {
          if (sessionMeta.sessionId === sessionId) continue;
          if (stepIdSet.size === 0) break;
          totalDeleted += await this._batchDeleteStepsInSession(sessionMeta.sessionId, stepIdSet);
        }
      }
    }

    return totalDeleted;
  }

  /**
   * Delete every step in `stepIdSet` found within one session's file,
   * removing matched ids from the set as they're found. @private
   */
  async _batchDeleteStepsInSession(sessionId, stepIdSet) {
    const data = await this._fileSync.readSession(sessionId);
    if (!data) return 0;
    const steps = data.steps || [];
    const toDelete = steps.filter(s => stepIdSet.has(s.id));
    if (toDelete.length === 0) return 0;

    // Delete screenshot files for removed steps (PERF-007)
    const handle = await this._fileSync.getHandle();
    if (handle) {
      const sessionDir = await this._fileSync._findSessionFolder(handle, sessionId);
      if (sessionDir) {
        for (const step of toDelete) {
          if (step.screenshotFile) {
            await this._fileSync._deleteScreenshot(sessionDir, step.screenshotFile);
          }
        }
      }
    }

    const filtered = steps.filter(s => !stepIdSet.has(s.id));
    const session = { ...data.session, stepCount: filtered.length };
    const assets = this._extractAssets(sessionId, filtered);
    await this._fileSync.writeSession(session, filtered, assets);

    for (const step of toDelete) stepIdSet.delete(step.id);
    return toDelete.length;
  }

  // ════════════════════════════════════════════════════════════════
  // Asset operations
  // ════════════════════════════════════════════════════════════════

  /**
   * Add (embed) an asset screenshot into the owning step on the filesystem.
   * @async
   * @param {Object} asset - Asset object with sessionId, stepId, dataUrl
   * @returns {Promise<Object>} The added asset
   */
  async addAsset(asset) {
    if (this._isServiceWorker) {
      return await this._buffer.addAsset(asset);
    }

    const inBuffer = await this.isInBuffer(asset.sessionId);
    if (inBuffer) {
      return await this._buffer.addAsset(asset);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const data = await this._fileSync.readSession(asset.sessionId);
      if (data) {
        // FD-3: accept both field spellings — background writes `dataUrl`,
        // the review page's Add Step writes `data`. Requiring only dataUrl
        // silently discarded manually-uploaded screenshots in FS mode.
        const assetUrl = asset.dataUrl || asset.data || null;
        // Write screenshot to binary file and update the step's screenshotFile field
        const steps = [...(data.steps || [])];
        let updated = false;
        for (let i = 0; i < steps.length; i++) {
          if (steps[i].id === asset.stepId && assetUrl) {
            const handle = await this._fileSync.getHandle();
            if (handle) {
              const sessionDir = await this._fileSync._findSessionFolder(handle, asset.sessionId);
              if (sessionDir) {
                const screenshotFile = await this._fileSync._writeScreenshot(sessionDir, asset.stepId, assetUrl);
                // Preserve all step fields
                const { screenshot: _sc, ...stepFields } = steps[i];
                steps[i] = { ...stepFields, screenshotFile };
                updated = true;
              }
            }
            break;
          }
        }
        if (updated) {
          const assets = this._extractAssets(asset.sessionId, steps);
          await this._fileSync.writeSession(data.session, steps, assets);
        }
        return asset;
      }
    }

    return await this._buffer.addAsset(asset);
  }

  /**
   * Get all assets for a session.
   * On the filesystem, assets are loaded from binary screenshot files.
   * @async
   * @param {string} sessionId - Session identifier
   * @returns {Promise<Array>} Array of asset objects
   */
  async getAllAssets(sessionId) {
    if (this._isServiceWorker) {
      return await this._buffer.getAllAssets(sessionId);
    }

    const inBuffer = await this.isInBuffer(sessionId);
    if (inBuffer) {
      return await this._buffer.getAllAssets(sessionId);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      return await this._fileSync.readAssets(sessionId);
    }

    return await this._buffer.getAllAssets(sessionId);
  }

  /**
   * Get all assets associated with a specific step ID.
   * @async
   * @param {string} stepId - Step identifier
   * @returns {Promise<Array>} Array of asset objects for the step
   */
  /**
   * E-4: overwrite a screenshot. In the folder the file is named after its
   * step, so writing it again through addAsset() replaces it.
   * @async
   * @param {Object} asset
   * @returns {Promise<Object>}
   */
  async replaceAsset(asset) {
    if (this._isServiceWorker || await this.isInBuffer(asset.sessionId) || !(await this.isFilesystemReady())) {
      return await this._buffer.replaceAsset(asset);
    }
    return await this.addAsset(asset);
  }

  async getAssetsByStepId(stepId, sessionId = null) {
    // T-34: callers pass the sessionId (the review page always does); it was
    // dropped here, so the folder path read every session's assets to find one.
    if (this._isServiceWorker) {
      return await this._buffer.getAssetsByStepId(stepId, sessionId);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      if (sessionId && !(await this.isInBuffer(sessionId))) {
        const assets = await this._fileSync.readAssets(sessionId);
        return assets.filter(a => a.stepId === stepId);
      }
      if (!sessionId) {
        const allSessions = await this._fileSync.readSessionIndex();
        for (const sessionMeta of allSessions) {
          const assets = await this._fileSync.readAssets(sessionMeta.sessionId);
          const matched = assets.filter(a => a.stepId === stepId);
          if (matched.length > 0) return matched;
        }
      }
    }

    // Buffered (not yet flushed) sessions, or no folder configured
    return await this._buffer.getAssetsByStepId(stepId, sessionId);
  }

  /**
   * Delete all assets for a session by removing screenshot files and clearing references.
   * @async
   * @param {string} sessionId - Session identifier
   * @returns {Promise<boolean>} true if successful
   */
  async deleteAssets(sessionId) {
    if (this._isServiceWorker) {
      return await this._buffer.deleteAssets(sessionId);
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      const data = await this._fileSync.readSession(sessionId);
      if (data) {
        const handle = await this._fileSync.getHandle();
        if (handle) {
          const sessionDir = await this._fileSync._findSessionFolder(handle, sessionId);
          if (sessionDir) {
            // Delete all screenshot binary files
            for (const step of (data.steps || [])) {
              if (step.screenshotFile) {
                await this._fileSync._deleteScreenshot(sessionDir, step.screenshotFile);
              }
            }
          }
        }

        // Remove screenshotFile references from steps
        const steps = (data.steps || []).map(s => {
          const { screenshotFile, screenshot, ...rest } = s;
          return rest;
        });
        await this._fileSync.writeSession(data.session, steps, []);
        return true;
      }
    }

    return await this._buffer.deleteAssets(sessionId);
  }

  // ════════════════════════════════════════════════════════════════
  // Storage usage
  // ════════════════════════════════════════════════════════════════

  /**
   * Get storage usage statistics.
   * @async
   * @returns {Promise<Object>} Usage object { used, total, percentage, warning, error, filesystem }
   */
  async getStorageUsage() {
    if (this._isServiceWorker) {
      return await this._buffer.getStorageUsage();
    }

    // Filesystem has no meaningful quota — return a safe indicator
    return {
      used: 0,
      total: Infinity,
      percentage: 0,
      warning: false,
      error: false,
      filesystem: true
    };
  }

  // ════════════════════════════════════════════════════════════════
  // Export / Import (PERF-016)
  // ════════════════════════════════════════════════════════════════

  /**
   * Export all data for backup.
   *
   * PERF-016 fix:
   * - Filesystem path: reads directly from FileSync in the window context —
   *   no runtime message bus involved, no 64MB message limit.
   * - chrome.storage path: estimates payload size first. If it would exceed
   *   50MB, aborts with a user-friendly error instead of silently crashing.
   *
   * @async
   * @returns {Promise<Object>} Complete data export with meta and sessions
   * @throws {Error} If payload would exceed the safe size limit (chrome.storage path)
   */
  async exportAllData() {
    if (this._isServiceWorker) {
      return await this._buffer.exportAllData();
    }

    const fsReady = await this.isFilesystemReady();
    if (fsReady) {
      // Read directly via FileSync — no message bus.
      // T-73: this wrote `assets: []`, so a backup made with a save folder had no
      // screenshots though the popup says it includes every one, and restoring it
      // brought back steps only. Each session's screenshot files now come back as
      // assets, in the shape the chrome.storage path writes ({ stepId, dataUrl, … }).
      const allData = await this._fileSync.readAllSessionsFull();
      const sessionPayloads = [];
      let estimatedSize = 0;
      for (const data of allData) {
        const payload = {
          ...sanitizeSessionEnv(data.session), // T-02
          steps: (data.steps || []).map(s => {
            // Strip on-disk-only fields; the screenshots travel as assets
            const { screenshotFile, screenshot, ...stepData } = s;
            return sanitizeStepUrlsForExport(stepData); // SEC-1
          }),
          assets: await this._fileSync.readAssets(data.session.sessionId)
        };
        estimatedSize += JSON.stringify(payload).length;
        if (estimatedSize > EXPORT_SIZE_LIMIT_BYTES) {
          throw new Error(
            `The backup would be larger than ${Math.round(EXPORT_SIZE_LIMIT_BYTES / 1024 / 1024)}MB. ` +
            'Your recordings and screenshots are already saved as files in your save folder; copy that folder to keep a full copy.'
          );
        }
        sessionPayloads.push(payload);
      }
      return {
        meta: { version: 2, sessionCount: sessionPayloads.length },
        sessions: sessionPayloads
      };
    }

    // chrome.storage fallback — guard against oversized payload (PERF-016)
    const allSessions = await this._buffer.getAllSessions();
    let estimatedSize = 0;
    const sessionPayloads = [];

    for (const session of allSessions) {
      const steps = (await this._buffer.getSteps(session.sessionId)).map(sanitizeStepUrlsForExport); // SEC-1
      const assets = await this._buffer.getAllAssets(session.sessionId);
      const payload = { ...sanitizeSessionEnv(session), steps, assets }; // T-02
      const serialized = JSON.stringify(payload);
      estimatedSize += serialized.length;

      if (estimatedSize > EXPORT_SIZE_LIMIT_BYTES) {
        throw new Error(
          `Export aborted: payload would exceed ${Math.round(EXPORT_SIZE_LIMIT_BYTES / 1024 / 1024)}MB safe limit. ` +
          'Choose a save folder under Settings → File sync: recordings are then saved as files you can copy.'
        );
      }
      sessionPayloads.push(payload);
    }

    return {
      meta: { version: 2, sessionCount: sessionPayloads.length },
      sessions: sessionPayloads
    };
  }

  /**
   * Import data from backup.
   * @async
   * @param {Object} data - Backup data with meta and sessions
   * @returns {Promise<boolean>} true if successful
   * @throws {Error} If data structure is invalid
   */
  async importData(data) {
    // T-78: the save-folder path wrote backups to disk unchecked.
    validateBackup(data);

    const fsReady = await this.isFilesystemReady();
    if (fsReady && !this._isServiceWorker) {
      for (const session of data.sessions) {
        const { steps, assets, ...meta } = session;
        // T-73: a backup made with a save folder before the fix has no screenshots,
        // and writing its steps over the same session in the folder dropped the
        // screenshots already there. Keep a step's file unless the backup brings one.
        const fromBackup = new Set((assets || []).map(a => a && a.stepId).filter(Boolean));
        const inFolder = new Map((await this._fileSync.readSteps(meta.sessionId))
          .filter(s => s && s.id && s.screenshotFile)
          .map(s => [s.id, s.screenshotFile]));
        const merged = (steps || []).map(s => (s && !s.screenshotFile && !fromBackup.has(s.id) && inFolder.has(s.id))
          ? { ...s, screenshotFile: inFolder.get(s.id) }
          : s);
        await this._fileSync.writeSession(meta, merged, assets || []);
      }
      return true;
    }

    return await this._buffer.importData(data);
  }

  // ════════════════════════════════════════════════════════════════
  // Cleanup (filesystem doesn't need orphan cleanup the same way)
  // ════════════════════════════════════════════════════════════════

  /**
   * Cleanup orphaned assets (no-op for filesystem storage).
   * @async
   * @returns {Promise<number>} Always 0 for filesystem
   */
  async cleanupOrphans() {
    return 0;
  }

  /**
   * Find orphaned assets (no-op for filesystem storage).
   * @async
   * @returns {Promise<Array>} Always empty for filesystem
   */
  async findOrphanedAssets() {
    return [];
  }

  /** Add quota warning listener (no-op for filesystem) */
  onQuotaWarning() {}

  /** Remove quota warning listener (no-op for filesystem) */
  offQuotaWarning() {}

  // ════════════════════════════════════════════════════════════════
  // Internal helpers
  // ════════════════════════════════════════════════════════════════

  /**
   * Extract assets from steps that have embedded screenshots.
   * Handles both new screenshotFile references and legacy inline screenshots.
   * Returns in the asset format expected by writeSession.
   * @private
   * @param {string} sessionId - Session identifier
   * @param {Array} steps - Array of step objects
   * @returns {Array} Array of asset objects
   */
  _extractAssets(sessionId, steps) {
    const assets = [];
    for (const step of steps) {
      // New format: screenshotFile reference — no dataUrl inline
      // Old format: screenshot inline base64
      if (step.screenshot) {
        assets.push({
          id: `asset_${step.id}`,
          sessionId,
          stepId: step.id,
          type: 'screenshot',
          dataUrl: step.screenshot
        });
      }
      // Note: steps with screenshotFile are already on disk — no asset object needed
    }
    return assets;
  }
}
