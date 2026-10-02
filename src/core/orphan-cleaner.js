/**
 * OrphanCleaner — removes storage keys that belong to deleted/missing sessions.
 *
 * Performs a two-phase cleanup:
 * 1. Within-session orphan sweep: removes assets whose stepId no longer exists
 * 2. Full key sweep: finds storage keys whose embedded sessionId is not in the live session set
 *
 * The weekly gate prevents unconditional runs and ensures adequate time between cleanups.
 */

import { Logger } from './logger.js';

const META_KEY = 'testsnapper_meta';
const SESSIONS_KEY = 'testsnapper_sessions';
const CLEANUP_INTERVAL_DAYS = 7;

// Regex to extract sessionId from orphan-candidate keys.
// Matches:
//   testsnapper_steps_{sessionId}
//   testsnapper_assets_{sessionId}          (legacy single-array key)
//   testsnapper_assetIndex_{sessionId}      (PERF-002 index key)
//   testsnapper_asset_{sessionId}_{assetId} (PERF-002 per-asset key)
const ORPHAN_KEY_RE = /^testsnapper_(?:steps|assets|assetIndex|asset)_([^_]+)/;

export class OrphanCleaner {
    /**
     * @param {StorageManager} storageManager
     */
    constructor(storageManager) {
        this._storage = storageManager;
    }

    /**
     * Find assets inside each known session that reference non-existent steps.
     * @returns {Promise<Array>} orphaned asset objects
     */
    async findOrphanedAssets() {
        const sessions = await this._storage._readSessions();
        const orphaned = [];

        for (const session of sessions) {
            const steps = await this._storage._readSteps(session.sessionId);
            const assets = await this._storage.getAssets(session.sessionId);
            const stepIds = new Set(steps.map(s => s.id));

            for (const asset of assets) {
                if (!stepIds.has(asset.stepId)) {
                    orphaned.push(asset);
                }
            }
        }

        return orphaned;
    }

    /**
     * Remove orphaned assets within known sessions AND sweep for keys whose
     * session was already deleted from the index (PERF-013 key sweep).
     *
     * Respects the weekly gate — only runs when CLEANUP_INTERVAL_DAYS have passed.
     *
     * @returns {Promise<number>} total number of orphaned items removed
     */
    async cleanupOrphans() {
        // ── Weekly gate ──────────────────────────────────────────────────────
        const metaResult = await chrome.storage.local.get(META_KEY);
        const meta = metaResult[META_KEY] || {};
        const daysSinceCleanup = (Date.now() - (meta.lastCleanup || 0)) / (1000 * 60 * 60 * 24);

        if (daysSinceCleanup < CLEANUP_INTERVAL_DAYS) {
            // Not yet time — skip silently
            return 0;
        }
        // ─────────────────────────────────────────────────────────────────────

        let totalRemoved = 0;

        // ── Phase 1: within-session orphan sweep (assets without a matching step) ──
        const sessions = await this._storage._readSessions();
        const liveSessionIds = new Set(sessions.map(s => s.sessionId));

        for (const session of sessions) {
            const steps = await this._storage._readSteps(session.sessionId);
            const assets = await this._storage.getAssets(session.sessionId);
            const stepIds = new Set(steps.map(s => s.id));

            const beforeCount = assets.length;
            const cleaned = assets.filter(a => stepIds.has(a.stepId));
            const removed = beforeCount - cleaned.length;

            if (removed > 0) {
                // Rewrite assets for this session using the current storage API
                await this._storage._writeAssetsFromArray(session.sessionId, cleaned);
                totalRemoved += removed;
            }
        }

        // ── Phase 2: key sweep for fully-orphaned sessions ───────────────────
        // Detect keys whose session was deleted.
        // T-14: only the key NAMES are needed. get(null) pulled every stored
        // screenshot into the service worker's heap to read them; getKeys()
        // (Chrome 130+) lists names alone. Older Chrome keeps the old path.
        let allKeys;
        try {
            allKeys = typeof chrome.storage.local.getKeys === 'function'
                ? await chrome.storage.local.getKeys()
                : Object.keys(await chrome.storage.local.get(null));
        } catch (err) {
            Logger.warn('OrphanCleaner: could not enumerate all keys:', err);
            allKeys = [];
        }

        // P1-4: liveSessionIds was snapshotted before Phase 1, which reads every
        // asset of every session — hundreds of MB, seconds of wall time. A
        // session created in that window (the user clicking Record is itself a
        // common trigger for the cold start that runs this sweep) was absent
        // from the stale snapshot, so its steps/assets keys were deleted out
        // from under an active recording. Re-read the index immediately before
        // the diff so the window is as narrow as possible.
        let currentLiveIds = liveSessionIds;
        try {
            const freshSessions = await this._storage._readSessions();
            currentLiveIds = new Set([
                ...liveSessionIds,
                ...freshSessions.map(s => s.sessionId)
            ]);
        } catch (err) {
            Logger.warn('OrphanCleaner: could not re-read session index; skipping key sweep:', err);
            currentLiveIds = null;
        }

        const keysToRemove = [];
        if (currentLiveIds) {
            for (const key of allKeys) {
                const match = ORPHAN_KEY_RE.exec(key);
                if (!match) continue;
                const sessionId = match[1];
                if (!currentLiveIds.has(sessionId)) {
                    keysToRemove.push(key);
                }
            }
        }

        if (keysToRemove.length > 0) {
            // Remove in batches to avoid a single massive call
            const BATCH = 50;
            for (let i = 0; i < keysToRemove.length; i += BATCH) {
                await chrome.storage.local.remove(keysToRemove.slice(i, i + BATCH));
            }
            Logger.info(`OrphanCleaner: removed ${keysToRemove.length} orphaned storage keys`);
            totalRemoved += keysToRemove.length;
        }

        // ── Update last cleanup timestamp ────────────────────────────────────
        meta.lastCleanup = Date.now();
        await chrome.storage.local.set({ [META_KEY]: meta });

        Logger.info(`OrphanCleaner: cleanup complete — ${totalRemoved} items removed`);
        return totalRemoved;
    }
}
