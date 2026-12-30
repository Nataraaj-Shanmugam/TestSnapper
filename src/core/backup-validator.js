/**
 * T-78: one check for a backup before it is restored, used by both storage
 * modes. The save-folder path used to write a backup straight to disk with no
 * checks at all, and the browser-storage path checked step ids, field names,
 * session names and screenshot data URLs but not session ids or `sequence`
 * (which the review page and the Markdown export print as given).
 *
 * The backup is normalised in place: wrong-typed text becomes '', over-long
 * text is cut, a bad `sequence` is dropped (renderers fall back to the
 * position). Anything that can't be made safe — an unsafe session or step id,
 * a screenshot that isn't a base64 PNG/JPEG/WebP/GIF — rejects the backup.
 */

import { dropPageContentOfSession, dropPageContentOfStep } from './privacy-utils.js';

/**
 * Session and step ids become folder and file names in the save folder:
 * letters, digits, `-` and `_` only (no dots, slashes or spaces), and not a
 * name Windows reserves.
 */
export const SAFE_ID_RE = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)$)[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/i;
/** A step's screenshot in the save folder: `screenshots/<file>`. */
const SAFE_SCREENSHOT_FILE_RE = /^screenshots\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;
/** Screenshots: raster images only (no SVG, which can carry script). */
export const SAFE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

/** A backup file larger than this is refused before it is parsed. */
export const MAX_BACKUP_BYTES = 512 * 1024 * 1024;

const MAX_SESSION_NAME_LEN = 500;
const MAX_FIELD_NAME_LEN = 500;
const MAX_TEXT_LEN = 10000;
const MAX_URL_LEN = 2048;
const MAX_SESSIONS = 10000;
const MAX_STEPS_PER_SESSION = 20000;

// Free-text step fields: strings only, length-capped.
const STEP_TEXT_FIELDS = {
  fieldName: MAX_FIELD_NAME_LEN,
  targetLabel: MAX_TEXT_LEN,
  value: MAX_TEXT_LEN,
  description: MAX_TEXT_LEN,
  actualResult: MAX_TEXT_LEN,
  notes: MAX_TEXT_LEN,
  url: MAX_URL_LEN,
  action: 64,
  result: 32
};
const SESSION_TEXT_FIELDS = {
  sessionName: MAX_SESSION_NAME_LEN,
  author: MAX_SESSION_NAME_LEN,
  testCaseId: MAX_SESSION_NAME_LEN,
  buildVersion: MAX_SESSION_NAME_LEN,
  testEnvironment: MAX_SESSION_NAME_LEN,
  ticketRef: MAX_SESSION_NAME_LEN
};

function capText(obj, field, max) {
  if (obj[field] === undefined || obj[field] === null) return;
  if (typeof obj[field] !== 'string') obj[field] = '';
  else if (obj[field].length > max) obj[field] = obj[field].slice(0, max);
}

/**
 * Validate and normalise a parsed backup in place.
 * @param {Object} data - { meta, sessions: [{ sessionId, steps?, assets?, ... }] }
 * @returns {Object} the same object
 * @throws {Error} when the backup can't be restored safely
 */
export function validateBackup(data) {
  if (!data || typeof data !== 'object' || !data.meta || typeof data.meta !== 'object' ||
      !Array.isArray(data.sessions)) {
    throw new Error('Invalid backup data structure');
  }
  if (data.sessions.length > MAX_SESSIONS) {
    throw new Error(`Backup has too many sessions (${data.sessions.length})`);
  }

  const seen = new Set();
  for (const [i, s] of data.sessions.entries()) {
    if (!s || typeof s !== 'object' || typeof s.sessionId !== 'string' || !SAFE_ID_RE.test(s.sessionId)) {
      throw new Error(`Invalid session at index ${i}: missing or invalid sessionId`);
    }
    if (seen.has(s.sessionId)) throw new Error(`Duplicate session ${s.sessionId}`);
    seen.add(s.sessionId);
    if (s.steps !== undefined && !Array.isArray(s.steps)) {
      throw new Error(`Invalid session ${s.sessionId}: steps must be an array`);
    }
    if (s.assets !== undefined && !Array.isArray(s.assets)) {
      throw new Error(`Invalid session ${s.sessionId}: assets must be an array`);
    }
    for (const [field, max] of Object.entries(SESSION_TEXT_FIELDS)) capText(s, field, max);
    if (s.incomplete !== undefined) s.incomplete = s.incomplete === true;
    Object.assign(s, dropPageContentOfSession(s));

    if (Array.isArray(s.steps)) {
      if (s.steps.length > MAX_STEPS_PER_SESSION) {
        throw new Error(`Invalid session ${s.sessionId}: too many steps`);
      }
      for (const [j, step] of s.steps.entries()) {
        if (!step || typeof step !== 'object') {
          throw new Error(`Invalid step at session ${s.sessionId} step ${j}`);
        }
        if (step.id !== undefined && (typeof step.id !== 'string' || !SAFE_ID_RE.test(step.id))) {
          throw new Error(`Invalid step id at session ${s.sessionId} step ${j}`);
        }
        if (step.sessionId !== undefined && step.sessionId !== s.sessionId) step.sessionId = s.sessionId;
        // `sequence` is printed as the step number; it must be a positive integer.
        if (step.sequence !== undefined) {
          const n = Number(step.sequence);
          if (Number.isInteger(n) && n > 0 && n <= MAX_STEPS_PER_SESSION * 10) step.sequence = n;
          else delete step.sequence;
        }
        for (const [field, max] of Object.entries(STEP_TEXT_FIELDS)) capText(step, field, max);
        Object.assign(step, dropPageContentOfStep(step)); // a backup made before that was done on recording
        if (step.screenshotFile !== undefined &&
            (typeof step.screenshotFile !== 'string' || !SAFE_SCREENSHOT_FILE_RE.test(step.screenshotFile) ||
             step.screenshotFile.includes('..'))) {
          delete step.screenshotFile;
        }
      }
    }

    if (Array.isArray(s.assets)) {
      for (const [j, asset] of s.assets.entries()) {
        if (!asset || typeof asset !== 'object') {
          throw new Error(`Invalid asset at session ${s.sessionId} asset ${j}`);
        }
        if (asset.stepId !== undefined && (typeof asset.stepId !== 'string' || !SAFE_ID_RE.test(asset.stepId))) {
          throw new Error(`Invalid asset step id at session ${s.sessionId} asset ${j}`);
        }
        const url = asset.dataUrl || asset.data;
        if (url !== undefined && (typeof url !== 'string' || !SAFE_DATA_URL_RE.test(url))) {
          throw new Error(`Invalid asset dataUrl at session ${s.sessionId} asset ${j}`);
        }
      }
    }
  }
  return data;
}

/**
 * T-78 / T-84: a step as written to a backup — no element selector. The
 * selector carries element text and attribute values that the privacy
 * backstop never sees, and nothing restored needs it. 1.1.11: captured
 * locators are left out of backups too.
 * @param {Object} step
 * @returns {Object}
 */
export function stripStepForBackup(step) {
  if (!step || typeof step !== 'object') return step;
  const { selector, xpath, selectors, locators, ...rest } = step;
  return rest;
}
