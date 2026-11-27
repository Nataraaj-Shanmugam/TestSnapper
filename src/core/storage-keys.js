/**
 * Storage key names for chrome.storage.local — the one place they are spelled.
 *
 * T-35: these strings were repeated in storage.js, schema-migrator.js,
 * orphan-cleaner.js, flush-utils.js and popup.js; renaming one meant finding
 * every copy. Content scripts can't import modules, so the one key they use
 * (`testsnapper_panel_position`) is written inline there.
 */

/** Array of session metadata rows. */
export const SESSIONS_KEY = 'testsnapper_sessions';
/** Schema version and maintenance timestamps. */
export const META_KEY = 'testsnapper_meta';
/** Pre-v2 single-key store; read once by SchemaMigrator, then removed. */
export const V1_DATA_KEY = 'testsnapper_data';
/** Sessions not yet flushed to the sync folder. */
export const PENDING_INDEX_KEY = 'testsnapper_pending_index';

/** Steps of one session (gzip once recording ends). */
export const stepsKey = (sessionId) => `testsnapper_steps_${sessionId}`;
/** Asset ids of one session. */
export const assetIndexKey = (sessionId) => `testsnapper_assetIndex_${sessionId}`;
/** One screenshot. */
export const assetKey = (sessionId, assetId) => `testsnapper_asset_${sessionId}_${assetId}`;
/** Legacy single-array asset store, migrated on first read. */
export const legacyAssetsKey = (sessionId) => `testsnapper_assets_${sessionId}`;

/** Matches any per-session key; group 1 is the session id. */
export const SESSION_SCOPED_KEY_RE = /^testsnapper_(?:steps|assets|assetIndex|asset)_([^_]+)/;
