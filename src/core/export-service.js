/**
 * Export Service
 *
 * Fix applied (screenshots never appearing in exported .doc / review page):
 *
 *   background.js stores every screenshot asset as:
 *       { …, dataUrl: "data:image/jpeg;base64,…" }
 *
 *   The old export-service loop checked ONLY `asset.blob`.
 *   A Blob is a live runtime object — it does NOT survive the JSON
 *   round-trip through chrome.storage.local (it becomes `{}`).
 *   So `asset.blob` was always falsy on every read-back and the entire
 *   screenshot-loading loop was silently skipped.
 *
 *   The fix: read `asset.dataUrl` first (what background.js writes).
 *   Fall back to `asset.data`, then to `asset.blob` (live-session only)
 *   so every possible write-path is covered.
 *
 * Export memory optimization: process screenshots one at a time, null
 * out references immediately, use URL.createObjectURL for downloads.
 *
 * PDF fix — load jsPDF from local lib via chrome.runtime.getURL
 * instead of CDN (blocked by extension CSP). DOCX fix — detect lib availability
 * before the image pipeline to avoid wasted CPU+memory.
 *
 * URL sanitization at export time — strips sensitive query params
 * from step.url and navigate step.value in all export formats.
 *
 * Image export quality — DOCX and PDF route every screenshot through
 * ImageProcessor.processForExport (content-aware PNG/JPEG, lossless for text-heavy UI)
 * instead of the old forced JPEG-0.85 downscale. PDF now embeds screenshots via
 * jsPDF addImage; DOCX sizes images with a single unit and avoids page splits.
 */

import { ImageProcessor } from './image-processor.js';
import { Logger } from './logger.js';
import { sanitizeUrl, sanitizeSessionEnv } from './privacy-utils.js';
import { Utils } from './utils.js';
import { anyStepHasLocators, describeLocator, describeLocatorContext, locatorLines, statusLabel } from './locator-utils.js';

/**
 * T-36: cancellation is identified by `name === 'ExportCancelled'`. Callers
 * used to match /cancel/i against the message, and four different message
 * strings were thrown — rewording one would have turned a cancel into an
 * "Export failed" error.
 * @returns {Error}
 */
/** E-2: optional session fields shown in every report header, in this order. */
/** T-54: the Windows-1252 characters outside Latin-1 that jsPDF's standard fonts can draw. */
const WIN_ANSI_EXTRA = new Set([0x20AC, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017D, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC,
  0x2122, 0x0161, 0x203A, 0x0153, 0x017E, 0x0178]);

/** T-54: ASCII stand-ins for common symbols the PDF fonts lack. */
const PDF_STAND_INS = {
  '\u2192': '->', '\u2190': '<-', '\u2194': '<->', '\u21D2': '=>', '\u2212': '-', '\u2010': '-',
  '\u2011': '-', '\u2012': '-', '\u2015': '-', '\u2713': 'v', '\u2714': 'v', '\u2715': 'x', '\u2717': 'x',
  '\u2009': ' ', '\u200A': ' ', '\u202F': ' ', '\u2007': ' '
};

export const REPORT_FIELDS = [
  ['Test Case ID', 'testCaseId'],
  ['Build', 'buildVersion'],
  ['Environment', 'testEnvironment'],
  ['Ticket', 'ticketRef']
];

export function exportCancelledError() {
  const error = new Error('Export cancelled');
  error.name = 'ExportCancelled';
  return error;
}

export class ExportService {
  static CSV_LOCATOR_HEADERS = ['Locator Type', 'Locator Value', 'Confidence', 'Locator Status',
    'Frame / Shadow', 'Selenium Context', 'Selenium', 'Playwright', 'Other Locators'];

  constructor(storage) {
    this.storage = storage;
    this.cancelledExports = new Set();
    this._imgOptsMap = new Map(); // per-session imgOpts, prevents cross-export races (MED-020)
    this._exportOptsMap = new Map(); // per-session export options (v1.2 R-004)
    Logger.debug('ExportService initialized');
  }

  /**
   * Cancel an ongoing export
   */
  cancelExport(sessionId) {
    this.cancelledExports.add(sessionId);
    Logger.debug('Export cancelled for session:', sessionId);
  }

  /**
   * FUNC-009: release a cancellation flag once an export attempt has settled
   * (succeeded, failed, or been cancelled). Without this, a cancelExport()
   * that lands after the last internal _isCancelled() checkpoint would leak
   * into — and silently kill — the caller's *next* export of this session.
   */
  resetCancellation(sessionId) {
    this._clearCancellation(sessionId);
  }

  /**
   * Check if export was cancelled
   */
  _isCancelled(sessionId) {
    return this.cancelledExports.has(sessionId);
  }

  /**
   * Clear cancellation flag
   */
  _clearCancellation(sessionId) {
    this.cancelledExports.delete(sessionId);
  }

  /**
   * Sanitize a URL by stripping sensitive query parameters.
   * Applies to step.url and navigate step.value at export time (SEC-003).
   *
   * @param {string} url - Original URL
   * @returns {string} URL with sensitive params removed, or original on parse error
   */
  _sanitizeUrl(url) {
    // Delegate to the canonical implementation (privacy-utils) so capture-time
    // and export-time sanitization can never diverge (SEC-1).
    return sanitizeUrl(url);
  }

  /**
   * The step's sentence, as the review page shows it ("Click "Sign in"",
   * "Navigate to https://…"), with the navigation URL sanitised (SEC-003).
   * Used by the document formats; CSV and JSON keep their columns.
   */
  _stepSentence(step) {
    if (step.action === 'navigate' && !step.description) {
      return Utils.describeStep({ ...step, value: this._sanitizeUrl(step.value || step.url) });
    }
    return Utils.describeStep(step);
  }

  /**
   * T-54: make text drawable with jsPDF's built-in Helvetica, which only has
   * the WinAnsi (Windows-1252) character set. Arrows and a few common symbols
   * get ASCII stand-ins; any other unsupported run (emoji, Arabic, CJK)
   * becomes one "?", and `state.lostChars` is set so the PDF can say so.
   * Without this, jsPDF wrote the whole line as 2-byte text: letter-spaced
   * gibberish ("6 . G E T  h t t p ...").
   * @param {*} text
   * @param {{lostChars: boolean}} [state]
   * @returns {string}
   */
  _pdfSafe(text, state) {
    let out = '';
    let lastWasLost = false;
    for (const ch of String(text ?? '').normalize('NFC')) {
      const cp = ch.codePointAt(0);
      let mapped = null;
      if (PDF_STAND_INS[ch] !== undefined) mapped = PDF_STAND_INS[ch];
      else if (cp === 9 || cp === 10 || (cp >= 0x20 && cp <= 0x7E) || (cp >= 0xA0 && cp <= 0xFF) || WIN_ANSI_EXTRA.has(cp)) mapped = ch;
      if (mapped !== null) { out += mapped; lastWasLost = false; continue; }
      // Joiners and variation selectors belong to the character before them.
      if (cp === 0x200D || (cp >= 0xFE00 && cp <= 0xFE0F)) continue;
      if (!lastWasLost) out += '?';
      lastWasLost = true;
      if (state) state.lostChars = true;
    }
    return out;
  }

  /**
   * T-48: the page a step happened on, only when a reader needs it.
   * Every step carries its page URL, and the documents used to print it under
   * each one — a click repeated the long URL its navigation had just shown.
   * Now a step gets a "Page" line only when it happened somewhere the
   * document hasn't shown yet (the first page, or a change no navigation step
   * recorded). Navigation steps name their URL in the sentence; API calls
   * carry the request URL, not the page, so they are skipped.
   * @param {Object} step
   * @param {{page: string|null}} state - per-export tracker, start with { page: null }
   * @returns {string|null} sanitised URL to print, or null
   */
  _pageChange(step, state) {
    if (step.action === 'navigate') {
      state.page = this._sanitizeUrl(step.value || step.url) || state.page;
      return null;
    }
    if (step.action === 'apicall' || step.action === 'screenshot' || !step.url) return null;
    const url = this._sanitizeUrl(step.url);
    if (!url || url === state.page) return null;
    state.page = url;
    return url;
  }

  /**
   * Main export orchestrator
   */
  async exportSession(sessionId, format, progressCallback, options = {}) {
    const notify =
      typeof progressCallback === 'function' ? progressCallback : () => { };

    // R-004 "Configure Export": per-session export options. Image options are
    // resolved further down, after steps load (PERF-003).
    this._exportOptsMap.set(sessionId, {
      includeScreenshots: options.includeScreenshots !== false
    });

    Logger.info('Starting export:', format, 'for session:', sessionId);

    // Check pre-cancellation (must come before _clearCancellation so
    // cancelExport() called before exportSession() is actually honoured).
    if (this._isCancelled(sessionId)) {
      this._clearCancellation(sessionId);
      throw exportCancelledError();
    }

    notify({ percent: 5, status: 'Loading session...' });

    const session = await this.storage.getSession(sessionId);
    notify({ percent: 10, status: 'Session loaded' });

    let steps = await this.storage.getSteps(sessionId);
    // T-78: every format prints `sequence` as the step number (Markdown and the
    // HTML fallback unescaped); keep it a positive integer or fall back to the position.
    steps = steps.map((s) => {
      const n = Number(s && s.sequence);
      return { ...s, sequence: Number.isInteger(n) && n > 0 ? n : 0 };
    });
    steps.sort((a, b) => (a.sequence || 0) - (b.sequence || 0));

    // PERF-003: resolve per-session so concurrent exports don't share state
    // (MED-020) — done after steps load so a large session can cap its own
    // resolution/format regardless of the user's quality setting.
    const screenshotCount = steps.filter(s => s.hasScreenshot).length;
    const imgOpts = await this._resolveExportImageOpts(screenshotCount);
    // R-004 screenshot size composes with PERF-003's large-session cap: take
    // whichever is smaller, so choosing "Full" can never lift that memory cap.
    // Every image call site spreads these options AFTER its hardcoded
    // defaults, so maxWidth here wins everywhere (DOCX, DOCX-HTML, PDF).
    const SIZE_CAPS = { full: null, medium: 800, small: 400 };
    const cap = SIZE_CAPS[options.screenshotSize];
    if (cap) {
      imgOpts.maxWidth = Math.min(imgOpts.maxWidth || Infinity, cap);
      imgOpts.displayWidth = Math.min(600, cap);
    }
    this._imgOptsMap.set(sessionId, imgOpts);

    notify({
      percent: 20,
      status: 'Steps loaded',
      totalSteps: steps.length
    });

    const exportData = {
      session: { ...this._formatSessionData(session, steps.length), results: this._resultCounts(steps) },
      steps: steps
    };

    try {
      const result = await (async () => { switch (format.toLowerCase()) {
        case 'json':
          notify({ percent: 90, status: 'Preparing JSON export...' });
          return this._exportJSON(exportData, sessionId);

        case 'csv':
          notify({ percent: 90, status: 'Preparing CSV export...' });
          return this._exportCSV(exportData, sessionId);

        case 'docx':
          return await this._exportDOCX(exportData, sessionId, notify);

        case 'pdf':
          notify({ percent: 30, status: 'Building PDF...' });
          return await this._exportPDF(exportData, sessionId, notify);

        case 'markdown':
          notify({ percent: 90, status: 'Preparing Markdown export...' });
          return this._exportMarkdown(exportData, sessionId);

        default:
          throw new Error(`Unsupported format: ${format}`);
      } })();

      // A Cancel that arrives after a builder's last checkpoint (while the
      // final file is being assembled) used to let the download go ahead
      // while the page said "Export cancelled.". Honour it here too.
      if (this._isCancelled(sessionId)) {
        throw exportCancelledError();
      }
      return result;
    } finally {
      this._clearCancellation(sessionId);
      this._imgOptsMap.delete(sessionId);
      this._exportOptsMap.delete(sessionId);
    }
  }

  // ==================== Private Helpers ====================

  /**
   * Resolve the export image format/quality from the user's
   * `exportImageQuality` setting. Falls back to 'auto' (recommended) if the
   * setting is missing or chrome.storage is unavailable (e.g. tests).
   *   'auto'     → content-aware PNG/JPEG, quality 0.92 (sharp text, balanced)
   *   'high'     → content-aware, quality 0.95 (largest, best fidelity)
   *   'standard' → JPEG ~0.85 (smallest files)
   *
   * PERF-003: for sessions with more than LARGE_SESSION_THRESHOLD
   * screenshots, this overrides the user's preference to a smaller
   * resolution/format regardless of setting — every screenshot still has to
   * be held in memory at some point during export, so a 100+ screenshot
   * session at "high" quality risks an OOM crash the setting itself can't
   * protect against.
   * @private
   * @param {number} [screenshotCount=0]
   * @returns {Promise<{format: string, quality: number, maxWidth?: number, maxHeight?: number}>}
   */
  /**
   * Screenshot assets for an export, honouring "Include screenshots".
   *
   * All three document builders (DOCX, DOCX-HTML fallback, PDF) index assets
   * by stepId from this one call, so returning [] here omits every screenshot
   * uniformly without touching each builder's layout code.
   *
   * @param {string} sessionId - export key for the per-session option maps
   * @param {string} storageSessionId - id used by the storage layer
   * @returns {Promise<Array>}
   */
  async _getExportAssets(sessionId, storageSessionId) {
    const opts = this._exportOptsMap.get(sessionId);
    if (opts && opts.includeScreenshots === false) return [];
    return this.storage.getAllAssets(storageSessionId);
  }

  async _resolveExportImageOpts(screenshotCount = 0) {
    let pref = 'auto';
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const r = await chrome.storage.local.get('settings');
        pref = r?.settings?.exportImageQuality || 'auto';
      }
    } catch (_) { /* default */ }

    // Validate against the known set; fall back to 'auto' for unknown/invalid
    // values so a corrupted setting can't diverge into an invalid state.
    const ALLOWED = ['auto', 'high', 'standard'];
    if (!ALLOWED.includes(pref)) pref = 'auto';

    let opts;
    switch (pref) {
      case 'high': opts = { format: 'auto', quality: 0.95 }; break;
      case 'standard': opts = { format: 'jpeg-standard', quality: 0.85 }; break;
      case 'auto':
      default: opts = { format: 'auto', quality: 0.92 };
    }

    const LARGE_SESSION_THRESHOLD = 25;
    if (screenshotCount > LARGE_SESSION_THRESHOLD) {
      Logger.warn(
        `Export has ${screenshotCount} screenshots (>${LARGE_SESSION_THRESHOLD}); ` +
        `capping resolution/format to reduce peak memory regardless of the ${pref} quality setting.`
      );
      return { format: 'jpeg-standard', quality: 0.85, maxWidth: 1280, maxHeight: 720 };
    }

    return opts;
  }

  /**
   * E-2: rows for the report header shared by every document format —
   * author and times, then the optional test-evidence fields the review page
   * collects, then the pass/fail summary (E-1) when any step has a verdict.
   * @param {Object} session - formatted session (see _formatSessionData)
   * @param {Array} steps
   * @returns {Array<[string, string]>}
   */
  _reportHeaderRows(session, steps = []) {
    const rows = [
      ['Author', session.author || 'N/A'],
      ['Start Time', this._formatExportTime(session.startTime)],
      ['End Time', this._formatExportTime(session.endTime)]
    ];
    for (const [label, key] of REPORT_FIELDS) {
      if (session[key]) rows.push([label, session[key]]);
    }
    const summary = this._resultSummary(steps);
    if (summary) rows.push(['Result', summary]);
    return rows;
  }

  /**
   * E-1: verdict counts over the steps that can have one (not screenshots).
   * @returns {{passed: number, failed: number, notChecked: number}}
   */
  _resultCounts(steps = []) {
    const counts = { passed: 0, failed: 0, notChecked: 0 };
    for (const step of steps) {
      if (step.action === 'screenshot') continue;
      if (step.verdict === 'pass') counts.passed++;
      else if (step.verdict === 'fail') counts.failed++;
      else counts.notChecked++;
    }
    return counts;
  }

  /** E-1: "FAILED — 3 passed, 1 failed, 2 not checked", or '' when nothing was checked. */
  _resultSummary(steps = []) {
    const { passed, failed, notChecked } = this._resultCounts(steps);
    if (!passed && !failed) return '';
    const overall = failed ? 'FAILED' : (notChecked ? 'IN PROGRESS' : 'PASSED');
    return `${overall} — ${passed} passed, ${failed} failed, ${notChecked} not checked`;
  }

  /** E-1: "PASS", "FAIL — actual result: …", or '' for a step without a verdict. */
  _verdictText(step) {
    if (step.verdict === 'pass') return 'PASS';
    if (step.verdict === 'fail') return step.actualResult ? `FAIL — actual result: ${step.actualResult}` : 'FAIL';
    return '';
  }

  _formatSessionData(session, stepCount) {
    return {
      id: session.sessionId,
      name: session.sessionName || 'Untitled Session',
      createdAt: session.createdAt,
      // Report metadata — editable on the review page (Author, Start Time,
      // End Time); startTime falls back to createdAt for pre-existing
      // sessions recorded before this field existed.
      author: session.author || '',
      startTime: session.startTime || session.createdAt,
      endTime: session.endTime || '',
      environment: sanitizeSessionEnv(session).env, // T-02: also covers sessions stored before the fix
      // E-2: test-evidence fields from the review page's session panel.
      testCaseId: session.testCaseId || '',
      buildVersion: session.buildVersion || '',
      testEnvironment: session.testEnvironment || '',
      ticketRef: session.ticketRef || '',
      stepCount
    };
  }

  /**
   * Format an ISO timestamp for display in export headers, or 'N/A' when absent.
   * Explicit 12-hour AM/PM with no seconds, matching what the native
   * datetime-local picker shows in the review page UI — plain
   * toLocaleString() with no options falls back to a 24-hour-with-seconds
   * format in some runtimes/locales, which read as "different" from the UI
   * even though the underlying timestamp was identical.
   * @private
   */
  _formatExportTime(isoString) {
    if (!isoString) return 'N/A';
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return 'N/A';
    return d.toLocaleString(undefined, {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: 'numeric', minute: '2-digit', hour12: true
    });
  }

  async _blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result;
        reader.abort();
        resolve(result);
      };
      reader.onerror = () => {
        reader.abort();
        reject(reader.error);
      };
      reader.readAsDataURL(blob);
    });
  }

  /**
   * Resolve a usable base64 data-URL from a storage asset.
   *
   * Priority:
   *   1. asset.dataUrl  — what background.js writes for every captured screenshot
   *   2. asset.data     — what review-standalone writes for manually-added screenshots
   *   3. asset.blob     — only valid while the session is still live in memory
   *                        (becomes {} after chrome.storage.local JSON round-trip)
   *
   * Returns a data-URL string, or null if nothing usable is found.
   */
  async _resolveAssetUrl(asset) {
    // 1. dataUrl string (primary path — background.js captureScreenshot)
    if (typeof asset.dataUrl === 'string' && asset.dataUrl.length > 0) {
      return asset.dataUrl;
    }

    // 2. data string (secondary path — manually added via review page)
    if (typeof asset.data === 'string' && asset.data.length > 0) {
      return asset.data;
    }

    // 3. Live Blob (only works in the same session before storage round-trip)
    if (asset.blob && asset.blob instanceof Blob && asset.blob.size > 0) {
      try {
        return await this._blobToDataURL(asset.blob);
      } catch (err) {
        Logger.warn('blobToDataURL failed for asset', asset.id, err);
      }
    }

    return null;
  }

  /** 1.1.11: locator lines for the HTML .doc fallback, styled like the Page line. */
  _htmlLocatorLines(locators) {
    return locatorLines(locators)
      .map(l => `<br><small style="color:#6B7280">${this._escapeHtml(l)}</small>`)
      .join('');
  }

  _escapeHtml(text) {
    if (!text) return '';
    const map = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    };
    return String(text).replace(/[&<>"']/g, m => map[m]);
  }

  // ==================== Format Exporters ====================

  /**
   * Export to JSON. Sanitizes URLs for SEC-003.
   */
  _exportJSON(exportData, sessionId) {
    // Apply URL sanitization to all steps (SEC-003).
    // Unified export: drop the CSS/XPath locator so JSON matches the Word doc
    // (which never included it) — step, action, field, value, url only.
    const sanitizedSteps = exportData.steps.map(step => {
      // 1.1.11: `locators` (Capture locators) is kept as stored — it was
      // sanitized at storage time; `selector` stays internal and is stripped.
      const { selector, ...sanitized } = step;
      if (sanitized.url) sanitized.url = this._sanitizeUrl(sanitized.url);
      if (sanitized.action === 'navigate' && sanitized.value) {
        sanitized.value = this._sanitizeUrl(sanitized.value);
      }
      return sanitized;
    });

    const content = JSON.stringify({ session: exportData.session, steps: sanitizedSteps }, null, 2);
    const sessionName = (exportData.session.name || 'Untitled_Session').replace(/[^a-z0-9]/gi, '_');
    const filename = `${sessionName}_${Date.now()}.json`;

    return {
      content,
      filename,
      mimeType: 'application/json'
    };
  }

  /**
   * Neutralize CSV formula injection. A cell whose first character is one of
   * `= + - @` (or a leading tab/CR) is interpreted as a formula by Excel /
   * Google Sheets. Prefixing it with a single apostrophe defuses execution
   * while keeping the visible value intact. (CSV Injection / CWE-1236)
   * @private
   * @param {*} value - raw cell value
   * @returns {string}
   */
  _csvSafeCell(value) {
    const str = String(value).replace(/[\r\n]+/g, ' ');
    if (/^[=+\-@\t\r]/.test(str)) {
      return `'${str}`;
    }
    return str;
  }

  /**
   * 1.1.11: the nine locator cells for one CSV row (empty for a step without
   * `locators`). Every cell still goes through _csvSafeCell in toLine.
   * @private
   */
  _csvLocatorCells(locators) {
    if (!locators || typeof locators !== 'object') return ['', '', '', '', '', '', '', '', ''];
    const items = Array.isArray(locators.items) ? locators.items : [];
    const best = items[0];
    const others = items.slice(1).map(i => describeLocator(i));
    if (locators.drop) others.push(...locatorLines({ ...locators, items: [], drop: locators.drop }).slice(1)); // drag steps
    if (!best) return ['', '', '', statusLabel('none'), describeLocatorContext(locators), locators.seleniumContext || '', '', '', others.join(' | ')];
    return [
      best.type,
      best.value,
      `${best.confidence}%`,
      statusLabel(best.status),
      describeLocatorContext(locators),
      locators.seleniumContext || '',
      best.selenium || '',
      best.playwright || '',
      others.join(' | ')
    ];
  }

  /**
   * Export to CSV. Sanitizes URLs for SEC-003 and defuses formula injection.
   */
  _exportCSV(exportData, sessionId) {
    const { session = {}, steps } = exportData;

    // Metadata preamble (Author / Start Time / End Time), then a blank line,
    // then the step table. Every value is run through _csvSafeCell (CWE-1236).
    const metaRows = [['Session', session.name || 'Untitled Session'], ...this._reportHeaderRows(session, steps)]; // E-2

    // Unified export: no locator column (matches the Word doc).
    const headers = ['Step', 'Action', 'Field Name', 'Value', 'URL', 'Result', 'Actual Result'];
    // 1.1.11: locator columns only when some step was recorded with
    // "Capture locators" on, so older/feature-off CSVs stay byte-identical.
    const withLocators = anyStepHasLocators(steps);
    if (withLocators) headers.push(...ExportService.CSV_LOCATOR_HEADERS);
    const rows = steps
      .filter(s => s.action !== 'screenshot')
      .map((step, index) => {
        // Sanitize URL and navigate value
        const safeUrl = this._sanitizeUrl(step.url);
        // T-68: an API call's value is its method; add the status, as every
        // other format does, or a 500 reads the same as a 200.
        const safeValue = (step.action === 'navigate' && step.value)
          ? this._sanitizeUrl(step.value)
          : (step.action === 'apicall' && step.apiStatus !== undefined && step.apiStatus !== null)
            ? `${step.value || ''} → ${step.apiStatus}`.trim()
            : (step.value || '');

        return [
          // Q-9: was index + 1 AFTER screenshot rows were filtered out, so CSV
          // numbering drifted from Word/PDF. Gaps now mark omitted steps.
          step.sequence || index + 1,
          // The readable action (radio and untick were internal codes).
          step.action === 'select_radio' ? 'select'
            : (step.action === 'check' && step.value === 'unchecked') ? 'uncheck' : step.action,
          step.fieldName || 'N/A',
          safeValue,
          safeUrl,
          // E-1
          step.verdict === 'pass' ? 'PASS' : step.verdict === 'fail' ? 'FAIL' : '',
          step.verdict === 'fail' ? (step.actualResult || '') : '',
          ...(withLocators ? this._csvLocatorCells(step.locators) : [])
        ];
      });

    const toLine = (row) => row.map(cell => `"${this._csvSafeCell(cell).replace(/"/g, '""')}"`).join(',');
    // T-56: a UTF-8 byte-order mark, so Excel on Windows reads the file as
    // UTF-8 rather than the ANSI code page ("—", "Ü" and emoji were mojibake).
    const content = '﻿' + [...metaRows.map(toLine), '', headers, ...rows].map(row => Array.isArray(row) ? toLine(row) : row).join('\n');

    // Unified filename: same session-name convention as DOCX/PDF/JSON (was
    // previously the outlier using testsnapper_<id>_<timestamp>).
    const sessionName = (session.name || 'Untitled_Session').replace(/[^a-z0-9]/gi, '_');
    const filename = `${sessionName}_${Date.now()}.csv`;

    return {
      content,
      filename,
      mimeType: 'text/csv'
    };
  }

  /**
   * Export to Markdown.
   */
  /**
   * Escape text for inline Markdown.
   *
   * Q-9: this export used _escapeHtml on the title only — which is the wrong
   * escaping for Markdown ("Login & Checkout" became "Login &amp; Checkout" in
   * the raw file) — while fieldName and value, which are lifted from arbitrary
   * page text, got no escaping at all. A field labelled `<img src=x onerror=…>`
   * went into the file as raw HTML, and `**` or `[x](…)` in page text became
   * live formatting or links. Backslash-escape Markdown's inline punctuation
   * instead; CommonMark renders "\<" as a literal "<", never as a tag.
   */
  _mdText(text) {
    return String(text ?? '')
      .replace(/[\r\n]+/g, ' ')
      // `&` is left alone: an entity can never form a tag, and escaping it
      // made the raw file read "Login \& Checkout".
      .replace(/([\\`*_{}[\]<>()#|!~])/g, '\\$1');
  }

  /**
   * A code span that cannot be broken out of: the fence is one backtick longer
   * than the longest backtick run in the value (CommonMark §6.1). The old
   * single-backtick span ended early on any value containing a backtick.
   */
  _mdCode(text) {
    const value = String(text ?? '').replace(/[\r\n]+/g, ' ');
    const longest = Math.max(0, ...(value.match(/`+/g) || []).map(run => run.length));
    const fence = '`'.repeat(longest + 1);
    const pad = /^`|`$/.test(value) || /^ .* $/.test(value) ? ' ' : '';
    return `${fence}${pad}${value}${pad}${fence}`;
  }

  _exportMarkdown(exportData, sessionId) {
    const { session, steps } = exportData;
    const sessionName = session.name || 'Untitled Session';
    const lines = [
      `# ${this._mdText(sessionName)}`,
      '',
      ...this._reportHeaderRows(session, steps).map(([label, value]) => `**${label}:** ${this._mdText(value)}  `), // E-2
      `**Steps:** ${steps.length}`,
      '',
      '---',
      ''
    ];

    const pages = { page: null }; // T-48
    steps.forEach((step, i) => {
      // Q-9: numbered by sequence, like every other format and the review page.
      // T-48: the step's sentence, as on the review page, instead of a bare
      // action name plus Field / Value / URL lines.
      const sentence = step.action === 'navigate' && !step.description
        ? `Navigate to ${this._mdCode(this._sanitizeUrl(step.value || step.url))}` // a URL stays verbatim, in code
        : this._mdText(this._stepSentence(step));
      lines.push(`### ${step.sequence || i + 1}. ${sentence}`);
      // URLs go in a code span so page-controlled text cannot form a link.
      const verdict = this._verdictText(step); // E-1
      if (verdict)        lines.push(`- **Result:** ${this._mdText(verdict)}`);
      const page = this._pageChange(step, pages);
      if (page)           lines.push(`- **Page:** ${this._mdCode(page)}`);
      // 1.1.11: the locator itself is in a code span, so it can be copied from the raw file.
      for (const l of locatorLines(step.locators, { text: t => this._mdText(t), code: c => this._mdCode(c) })) lines.push(`- ${l}`);
      lines.push('');
    });

    const content = lines.join('\n');
    const filename = `${sessionName.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.md`;

    return { content, filename, mimeType: 'text/markdown' };
  }

  /**
   * Load the local jsPDF library via chrome.runtime.getURL (FUNC-005).
   * CDN loading is intentionally removed — extension CSP blocks it.
   * @private
   * @returns {Promise<boolean>} true if jsPDF loaded successfully
   */
  async _loadJsPDF() {
    // Already loaded?
    if (typeof window !== 'undefined' && window.jspdf && window.jspdf.jsPDF) {
      return true;
    }

    // Load local lib via chrome.runtime.getURL (CSP-safe)
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
      return new Promise((resolve) => {
        const localUrl = chrome.runtime.getURL('libs/jspdf.umd.min.js');
        const script = document.createElement('script');
        script.src = localUrl;
        script.onload = () => resolve(true);
        script.onerror = () => {
          Logger.warn('[ExportService] Failed to load local jsPDF lib');
          resolve(false);
        };
        document.head.appendChild(script);
      });
    }

    return false;
  }

  /**
   * Export to DOCX.
   *
   * EXP-IMG-005: prefer a real OOXML `.docx` built with the bundled `docx`
   * library — images embed as binary `ImageRun` parts (no fragile base64
   * data-URLs), sized in EMUs (deterministic across Word versions). Falls
   * back to the legacy HTML `.doc` builder when the library can't load
   * (e.g. a non-window/service-worker context).
   *
   * @returns {Promise<{ blob?: Blob, content?: string, filename: string, mimeType: string }>}
   */
  async _exportDOCX(exportData, sessionId, progressCallback) {
    const notify = typeof progressCallback === 'function' ? progressCallback : () => { };
    const loaded = await this._loadDocx();
    if (loaded) {
      try {
        return await this._buildDocxBlob(exportData, sessionId, notify);
      } catch (err) {
        if (err?.name === 'ExportCancelled') throw err; // T-36: a cancel must not fall back to .doc
        Logger.warn('[ExportService] docx-library build failed, falling back to HTML .doc:', err);
      }
    }
    return this._exportDOCXHtml(exportData, sessionId, notify);
  }

  /**
   * Load the bundled `docx` library via chrome.runtime.getURL (CSP-safe).
   * Returns false in non-window contexts (no document to inject into) so the
   * caller can fall back to the HTML `.doc` path.
   * @private
   * @returns {Promise<boolean>}
   */
  async _loadDocx() {
    if (typeof window !== 'undefined' && window.docx && window.docx.Packer) return true;
    if (typeof document === 'undefined' || typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.getURL) {
      return false;
    }
    return new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = chrome.runtime.getURL('libs/docx.min.js');
      script.onload = () => resolve(!!(window.docx && window.docx.Packer));
      script.onerror = () => {
        Logger.warn('[ExportService] Failed to load local docx lib');
        resolve(false);
      };
      document.head.appendChild(script);
    });
  }

  /**
   * Build a true `.docx` Blob with the `docx` library (EXP-IMG-005).
   * Mirrors the HTML builder's structure: numbered execution steps with inline
   * manual screenshots, then an "Automated Screenshots" section. Each image is
   * embedded as a binary ImageRun via {@link _docxImageParagraph}.
   * @private
   */
  async _buildDocxBlob(exportData, sessionId, notify) {
    const { session, steps } = exportData;
    const { Document, Packer, Paragraph, TextRun, HeadingLevel } = window.docx;

    notify({ percent: 30, status: 'Building DOCX...' });

    // stepId → asset index; images are loaded lazily as each step is reached.
    const screenshotAssets = await this._getExportAssets(sessionId, session.id);
    const assetIndex = new Map();
    for (const asset of screenshotAssets) {
      if (asset.stepId) assetIndex.set(asset.stepId, asset);
    }
    screenshotAssets.length = 0;

    // Q-9: automatic screenshots used to be moved into an "Automated
    // Screenshots" appendix, away from the steps they show. Every step,
    // screenshots included, now stays in recorded order (as in the PDF).
    const regularSteps = steps;

    const children = [];
    children.push(new Paragraph({ text: `${session.name || 'Untitled Session'} - Test Document`, heading: HeadingLevel.HEADING_1 }));
    for (const [label, value] of this._reportHeaderRows(session, steps)) { // E-2
      children.push(new Paragraph({ children: [new TextRun({ text: `${label}: `, bold: true }), new TextRun(String(value))] }));
    }
    children.push(new Paragraph({ children: [new TextRun({ text: 'Total Steps: ', bold: true }), new TextRun(String(session.stepCount))] }));
    children.push(new Paragraph({ text: 'Test Execution Steps', heading: HeadingLevel.HEADING_2 }));

    const total = regularSteps.length;
    const pages = { page: null }; // T-48
    let stepNumber = 0;
    for (const step of regularSteps) {
      if (this._isCancelled(session.id)) { this._clearCancellation(session.id); throw exportCancelledError(); }
      stepNumber++;
      // Q-9: print the number the user sees on the review page. Each format
      // used to run its own counter over a differently-filtered list, so
      // "Step 7" named a different step in Word, PDF, CSV and Markdown.
      const shownNumber = step.sequence || stepNumber;

      let text = `${shownNumber}. ${this._stepSentence(step)}`; // T-48
      if (step.action === 'screenshot' && !step.isManual && step.timestamp) {
        text += ` (${new Date(step.timestamp).toLocaleTimeString()})`;
      }
      // T-54: a step's lines stay on the same page as its image.
      const keepNext = assetIndex.has(step.id);
      children.push(new Paragraph({ children: [new TextRun(text)], spacing: { before: 120 }, keepNext }));
      if (step.verdict === 'pass' || step.verdict === 'fail') { // E-1
        const failed = step.verdict === 'fail';
        const runs = [new TextRun({ text: failed ? 'FAIL' : 'PASS', bold: true, color: failed ? 'B91C1C' : '15803D' })];
        if (failed && step.actualResult) runs.push(new TextRun(` — actual result: ${step.actualResult}`));
        children.push(new Paragraph({ children: runs, indent: { left: 360 }, keepNext }));
      }
      const page = this._pageChange(step, pages);
      if (page) {
        children.push(new Paragraph({ children: [new TextRun({ text: `Page: ${page}`, size: 16, color: '6B7280' })], indent: { left: 360 }, keepNext }));
      }
      for (const l of locatorLines(step.locators)) { // 1.1.11
        children.push(new Paragraph({ children: [new TextRun({ text: l, size: 16, color: '6B7280' })], indent: { left: 360 }, keepNext }));
      }

      const imgPara = await this._docxImageParagraph(assetIndex.get(step.id), this._imgOptsMap.get(sessionId));
      if (imgPara) children.push(imgPara);
      assetIndex.delete(step.id);

      if (stepNumber % 10 === 0) {
        notify({ percent: 30 + Math.floor((stepNumber / Math.max(total, 1)) * 55), status: `Processing step ${stepNumber}/${total}...` });
      }
    }

    assetIndex.clear();

    notify({ percent: 90, status: 'Finalizing DOCX...' });
    const doc = new Document({ sections: [{ children }] });
    const blob = await Packer.toBlob(doc);
    notify({ percent: 95, status: 'DOCX generated' });

    const sessionName = (session.name || 'Untitled_Session').replace(/[^a-z0-9]/gi, '_');
    return {
      blob,
      filename: `${sessionName}_${Date.now()}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    };
  }

  /**
   * Build a docx Paragraph holding one screenshot as a binary ImageRun, or
   * null if the asset has no usable image. Runs the image through the
   * content-aware ImageProcessor (lossless PNG for text) and embeds the bytes
   * directly. Display size is in pixels (docx converts px → EMU).
   * @private
   */
  async _docxImageParagraph(asset, imgOpts) {
    if (!asset) return null;
    const rawUrl = await this._resolveAssetUrl(asset);
    if (!rawUrl) return null;
    try {
      const { Paragraph, ImageRun } = window.docx;
      const imgObj = await ImageProcessor.processForExport(rawUrl, {
        maxWidth: 1920, maxHeight: 1080, displayWidth: 600, displayHeight: 450,
        ...(imgOpts || { format: 'auto', quality: 0.92 })
      });
      // Decode the data URL to bytes WITHOUT fetch(): extension-page CSP
      // (connect-src 'self') blocks fetching data: URLs, which silently
      // dropped every screenshot from the Word export (PDF was unaffected
      // because jsPDF decodes the data URL itself). atob-decode instead.
      const type = /^data:image\/png/i.test(imgObj.dataUrl) ? 'png' : 'jpg';
      const _commaIdx = imgObj.dataUrl.indexOf(',');
      const bytes = Uint8Array.from(atob(imgObj.dataUrl.slice(_commaIdx + 1)), c => c.charCodeAt(0));
      imgObj.dataUrl = null;
      return new Paragraph({
        children: [new ImageRun({ type, data: bytes, transformation: { width: imgObj.width, height: imgObj.height } })],
        spacing: { after: 200 }
      });
    } catch (err) {
      Logger.warn('[ExportService] docx image embed failed:', err);
      return null;
    }
  }

  /**
   * Legacy HTML-based `.doc` export (fallback when the docx library is
   * unavailable). Processes screenshots one at a time (PERF-003) and embeds
   * them via the content-aware ImageProcessor pipeline. SEC-003: sanitizes URLs.
   */
  async _exportDOCXHtml(exportData, sessionId, progressCallback) {
    const notify =
      typeof progressCallback === 'function' ? progressCallback : () => { };

    const { session, steps } = exportData;

    notify({ percent: 30, status: 'Building DOCX template...' });

    let html = `
<!DOCTYPE html>
<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
<head>
  <meta charset='utf-8'>
  <title>Test Documentation</title>
  <style>
    body { font-family: Calibri, Arial, sans-serif; margin: 40px; }
    h1 { color: #2c3e50; border-bottom: 3px solid #3498db; padding-bottom: 10px; margin-bottom: 30px; }
    h2 { color: #34495e; margin-top: 30px; margin-bottom: 15px; font-size: 18px; }
    .info { margin: 20px 0 30px 0; }
    .info p { margin: 8px 0; font-size: 14px; color: #333; }
    .divider { border-top: 2px solid #ddd; margin: 30px 0; }
    ol { line-height: 1.8; padding-left: 30px; margin-top: 20px; }
    li { margin: 15px 0; color: #333; font-size: 14px; }
    .screenshot-img {
      max-width: 7.29in !important;
      height: auto !important;
      margin-top: 15px;
      border: 1px solid #ccc;
      display: block;
      page-break-inside: avoid;
    }
    .automated-screenshots { margin-top: 40px; padding-top: 20px; border-top: 2px solid #3498db; }
    .auto-screenshot { margin: 30px 0; text-align: center; page-break-inside: avoid; }
    .auto-screenshot img {
      max-width: 7.29in !important;
      height: auto !important;
      margin: 15px auto;
      border: 1px solid #ccc;
      display: block;
      page-break-inside: avoid;
    }
  </style>
</head>
<body>
  <h1>${this._escapeHtml(session.name)} - Test Document</h1>

  <div class='info'>
    ${this._reportHeaderRows(session, steps).map(([label, value]) => `<p><b>${this._escapeHtml(label)}:</b> ${this._escapeHtml(value)}</p>`).join('\n    ')}
    <p><b>Total Steps:</b> ${session.stepCount}</p>
  </div>

  <div class='divider'></div>

  <h2>Test Execution Steps</h2>
`;

    // ------------------------------------------------------------------
    // Build a lookup: stepId -> asset (reference only, don't load yet)
    // Load images one at a time as we encounter each step
    // ------------------------------------------------------------------
    const screenshotAssets = await this._getExportAssets(sessionId, session.id);
    // Build a stepId → asset index (not the data URLs themselves)
    const assetIndex = new Map();
    for (const asset of screenshotAssets) {
      if (asset.stepId) {
        assetIndex.set(asset.stepId, asset);
      }
    }
    // screenshotAssets array no longer needed — release reference
    screenshotAssets.length = 0;
    // ------------------------------------------------------------------

    const automatedScreenshots = [];
    const regularSteps = [];

    steps.forEach(step => {
      if (step.action === 'screenshot' && step.isManual) {
        regularSteps.push(step);
      } else if (step.action === 'screenshot' && !step.isManual) {
        automatedScreenshots.push(step);
      } else {
        regularSteps.push(step);
      }
    });

    html += `<ol>`;

    const CHUNK_SIZE = 50;
    const totalSteps = regularSteps.length;
    const pages = { page: null }; // T-48
    let processedCount = 0;

    for (let chunkStart = 0; chunkStart < totalSteps; chunkStart += CHUNK_SIZE) {
      const chunkEnd = Math.min(chunkStart + CHUNK_SIZE, totalSteps);
      const chunk = regularSteps.slice(chunkStart, chunkEnd);

      for (const step of chunk) {
        if (this._isCancelled(session.id)) {
          this._clearCancellation(session.id);
          throw exportCancelledError();
        }

        let oneliner;

        if (step.action === 'screenshot') {
          oneliner = 'Manual screenshot captured';
          // Q-9: explicit number — <ol> would count this list's own items.
          html += `<li value="${Number(step.sequence) || ''}">${oneliner}`;
          html += this._htmlLocatorLines(step.locators); // 1.1.11

          // Load + process this one asset, then null it out
          const asset = assetIndex.get(step.id);
          if (asset) {
            const rawUrl = await this._resolveAssetUrl(asset);
            if (rawUrl) {
              // EXP-IMG-002/003: content-aware, lossless-for-text pipeline.
              // EXP-IMG-004: single unit — set display width only, omit height (aspect follows).
              const imgObj = await ImageProcessor.processForExport(rawUrl, {
                maxWidth: 1920, maxHeight: 1080, displayWidth: 700, displayHeight: 525,
                ...(this._imgOptsMap.get(sessionId) || { format: 'auto', quality: 0.92 })
              });
              html += `<br><img src="${imgObj.dataUrl}" width="${imgObj.width}" class="screenshot-img" alt="Manual Screenshot"/>`;
              // Null out immediately after use
              imgObj.dataUrl = null;
            }
            // Remove from index so GC can collect
            assetIndex.delete(step.id);
          }

          html += `</li>`;
        } else {
          oneliner = this._escapeHtml(this._stepSentence(step)); // T-48
          const page = this._pageChange(step, pages);
          const pageLine = page ? `<br><small style="color:#6B7280">Page: ${this._escapeHtml(page)}</small>` : '';

          const verdict = this._verdictText(step); // E-1
          html += `<li>${oneliner}${verdict ? ` <b>[${this._escapeHtml(verdict)}]</b>` : ''}${pageLine}${this._htmlLocatorLines(step.locators)}</li>`;
        }

        processedCount++;

        if (processedCount % 10 === 0) {
          notify({
            percent: 30 + Math.floor((processedCount / totalSteps) * 60),
            status: `Processing step ${processedCount}/${totalSteps}...`
          });
        }
      }

      // Release chunk memory
      chunk.length = 0;

      if (chunkEnd < totalSteps) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    }

    html += `</ol>`;

    if (automatedScreenshots.length > 0) {
      html += `
  <div class='automated-screenshots'>
    <h2>Automated Screenshots</h2>`;

      for (let i = 0; i < automatedScreenshots.length; i++) {
        if (this._isCancelled(session.id)) {
          this._clearCancellation(session.id);
          throw exportCancelledError();
        }

        const screenshot = automatedScreenshots[i];
        const asset = assetIndex.get(screenshot.id);
        if (asset) {
          const rawUrl = await this._resolveAssetUrl(asset);
          if (rawUrl) {
            // EXP-IMG-002/003/004: lossless-for-text pipeline, display-width only.
            const imgObj = await ImageProcessor.processForExport(rawUrl, {
              maxWidth: 1920, maxHeight: 1080, displayWidth: 700, displayHeight: 525,
              ...(this._imgOptsMap.get(sessionId) || { format: 'auto', quality: 0.92 })
            });
            html += `
    <div class='auto-screenshot'>
      <p><b>Auto Screenshot ${i + 1}</b> - ${new Date(screenshot.timestamp).toLocaleTimeString()}</p>
      <img src="${imgObj.dataUrl}" width="${imgObj.width}" alt="Automated Screenshot ${i + 1}"/>
    </div>`;
            imgObj.dataUrl = null;
          }
          assetIndex.delete(screenshot.id);
        }
      }

      html += `</div>`;
    }

    html += `
</body>
</html>`;

    // Clear the asset index map
    assetIndex.clear();

    notify({ percent: 90, status: 'Finalizing DOCX content...' });

    const sessionName = (session.name || 'Untitled_Session').replace(/[^a-z0-9]/gi, '_');
    const filename = `${sessionName}_${Date.now()}.doc`;

    notify({ percent: 95, status: 'DOCX generated' });

    // Return a Blob — both callers (popup, background) consume result.blob and
    // create their own object URL / data URL. Text fallback for non-Blob ctx.
    if (typeof Blob !== 'undefined') {
      return {
        blob: new Blob([html], { type: 'application/msword' }),
        filename,
        mimeType: 'application/msword'
      };
    }

    return {
      content: html,
      filename,
      mimeType: 'application/msword'
    };
  }

  /**
   * Export to PDF using local jsPDF (FUNC-005).
   *
   * CDN loading has been removed — extension CSP (script-src 'self') always
   * blocks it. Instead we load jsPDF from libs/jspdf.umd.min.js via
   * chrome.runtime.getURL, which is CSP-safe.
   *
   * If the local lib is unavailable, returns a user-friendly error blob
   * instead of a junk file containing "null".
   *
   * SEC-003: sanitizes step URLs.
   */
  async _exportPDF(exportData, sessionId, progressCallback) {
    const { session, steps } = exportData;

    // Load local jsPDF, NOT CDN
    const loaded = await this._loadJsPDF();
    if (!loaded || typeof window === 'undefined' || !window.jspdf || !window.jspdf.jsPDF) {
      Logger.error('[ExportService] jsPDF library not available. Ensure libs/jspdf.umd.min.js is present.');
      // Return a user-friendly error text file rather than a junk "null" PDF
      const errorMsg = 'PDF export failed: jsPDF library not found.\n\nPlease run "npm run setup-libs" to download the required library, then reload the extension.';
      const sessionName = (session.name || 'Session').replace(/[^a-z0-9]/gi, '_');
      return {
        content: errorMsg,
        filename: `${sessionName}_${Date.now()}_ERROR.txt`,
        mimeType: 'text/plain'
      };
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4'
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 15;
    const contentWidth = pageWidth - (2 * margin);
    let yPosition = margin;

    // T-54: the built-in Helvetica only has WinAnsi glyphs; anything else
    // (emoji, Arabic, "→") made jsPDF write the whole line as garbled 2-byte
    // text. Every string goes through _pdfSafe, and the PDF says so at the end.
    const pdfState = { lostChars: false };
    const safe = (text) => this._pdfSafe(text, pdfState);

    // T-54: the title and header rows wrap instead of running off the page.
    doc.setFontSize(24);
    doc.setFont('helvetica', 'bold');
    for (const line of doc.splitTextToSize(safe(session.name || 'Test Documentation'), contentWidth)) {
      doc.text(line, pageWidth / 2, yPosition, { align: 'center' });
      yPosition += 10;
    }
    yPosition += 5;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    for (const [label, value] of [...this._reportHeaderRows(session, steps), ['Total Steps', session.stepCount]]) { // E-2
      for (const line of doc.splitTextToSize(safe(`${label}: ${value}`), contentWidth)) {
        if (yPosition > pageHeight - margin) { doc.addPage(); yPosition = margin; }
        doc.text(line, margin, yPosition);
        yPosition += 5;
      }
      yPosition += 1;
    }
    yPosition += 4;

    // T-54: say up front when some text can't be shown (it used to be a
    // last line that could land alone on an extra page).
    const probe = { lostChars: pdfState.lostChars };
    for (const step of steps) {
      this._pdfSafe(this._stepSentence(step), probe);
      this._pdfSafe(this._verdictText(step), probe);
      for (const l of locatorLines(step.locators)) this._pdfSafe(l, probe); // 1.1.11
    }
    if (probe.lostChars) {
      doc.setFontSize(8);
      doc.setFont('helvetica', 'italic');
      doc.setTextColor(100, 100, 100);
      const note = 'Some characters (emoji or non-Latin scripts) can\'t be shown in a PDF and appear as "?". ' +
        'The Word, Markdown and JSON exports contain the exact text.';
      doc.splitTextToSize(note, contentWidth).forEach(line => {
        doc.text(line, margin, yPosition);
        yPosition += 4;
      });
      doc.setTextColor(0, 0, 0);
    }
    yPosition += 5;

    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text('Test Steps', margin, yPosition);
    yPosition += 10;

    // EXP-IMG-001: build a stepId → asset index so every screenshot step can
    // embed its image. PERF-003: keep only one asset's bytes live at a time —
    // load + embed + null out + delete from the index as we go.
    const screenshotAssets = await this._getExportAssets(sessionId, session.id);
    const assetIndex = new Map();
    for (const asset of screenshotAssets) {
      if (asset.stepId) assetIndex.set(asset.stepId, asset);
    }
    screenshotAssets.length = 0;

    // T-09: the dispatcher passed a progress callback this method never
    // accepted, and the loop never checked for cancellation — the PDF export
    // sat on one percentage and ignored Cancel until the file was finished.
    const notify = typeof progressCallback === 'function' ? progressCallback : () => {};
    const pages = { page: null }; // T-48
    let stepNumber = 0;
    for (const step of steps) {
      if (this._isCancelled(session.id)) {
        this._clearCancellation(session.id);
        throw exportCancelledError();
      }
      const isScreenshot = step.action === 'screenshot';
      stepNumber++;
      notify({
        percent: 30 + Math.round((stepNumber / steps.length) * 60),
        status: `Building PDF — step ${stepNumber} of ${steps.length}`
      });

      // T-54: work out the step's text and its screenshot first, so a step
      // line and its image always land on the same page. The image used to
      // move to the next page alone, leaving "7. Manual screenshot" behind.
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      // Q-9: same number as the review page and every other format.
      const lines = doc.splitTextToSize(safe(`${step.sequence || stepNumber}. ${this._stepSentence(step)}`), contentWidth);
      const verdict = this._verdictText(step); // E-1
      doc.setFontSize(9);
      const verdictLines = verdict ? doc.splitTextToSize(safe(verdict), contentWidth - 5) : [];
      // T-48: a Page line only where the page changed without a navigation step.
      const page = isScreenshot ? null : this._pageChange(step, pages);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      const pageLines = page ? doc.splitTextToSize(safe(`Page: ${page}`), contentWidth - 5) : [];
      // 1.1.11: locator lines, wrapped like the Page line (long XPaths wrap).
      const locLines = locatorLines(step.locators).flatMap(l => doc.splitTextToSize(safe(l), contentWidth - 5));
      const textHeight = lines.length * 5 + verdictLines.length * 4.5 + pageLines.length * 4 + locLines.length * 4 + (isScreenshot ? 0 : 4);

      // EXP-IMG-001: this step's screenshot, if any, processed before layout.
      let image = null;
      const asset = assetIndex.get(step.id);
      if (asset) {
        const rawUrl = await this._resolveAssetUrl(asset);
        if (rawUrl) {
          // Content-aware, lossless-for-text pipeline (PNG stays PNG)
          const result = await ImageProcessor.processForExport(rawUrl, {
            maxWidth: 1920, maxHeight: 1080,
            ...(this._imgOptsMap.get(sessionId) || { format: 'auto', quality: 0.92 })
          });
          const ratio = result.actualHeight / result.actualWidth;
          let w = contentWidth;
          let h = w * ratio;
          // Leave room for the step line above it on a fresh page.
          const maxImgH = pageHeight - (2 * margin) - textHeight;
          if (h > maxImgH) { h = maxImgH; w = h / ratio; }
          // jsPDF needs 'PNG' or 'JPEG'; derive from the actual mime type
          image = { result, fmt: /^data:image\/png/i.test(result.dataUrl) ? 'PNG' : 'JPEG', w, h };
        }
        assetIndex.delete(step.id);
      }

      const blockHeight = textHeight + (image ? image.h + 6 : 0);
      if (yPosition > margin && yPosition + blockHeight > pageHeight - margin) {
        doc.addPage();
        yPosition = margin;
      }

      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(0, 0, 0);
      lines.forEach(line => {
        doc.text(line, margin, yPosition);
        yPosition += 5;
      });

      if (verdictLines.length) {
        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        if (step.verdict === 'fail') doc.setTextColor(185, 28, 28); else doc.setTextColor(21, 128, 61);
        verdictLines.forEach(line => {
          doc.text(line, margin + 5, yPosition);
          yPosition += 4.5;
        });
        doc.setTextColor(0, 0, 0);
      }

      if (!isScreenshot) {
        if (pageLines.length) {
          doc.setFontSize(8);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(100, 100, 100);
          pageLines.forEach(line => {
            doc.text(line, margin + 5, yPosition);
            yPosition += 4;
          });
          doc.setTextColor(0, 0, 0);
        }

        if (locLines.length) {
          doc.setFontSize(8);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(100, 100, 100);
          locLines.forEach(line => {
            if (yPosition > pageHeight - margin) { doc.addPage(); yPosition = margin; }
            doc.text(line, margin + 5, yPosition);
            yPosition += 4;
          });
          doc.setTextColor(0, 0, 0);
        }
        yPosition += 4;
      }

      if (image) {
        try {
          doc.addImage(image.result.dataUrl, image.fmt, margin, yPosition, image.w, image.h, undefined, 'SLOW');
          yPosition += image.h + 6;
        } catch (err) {
          Logger.warn('PDF addImage failed for step', step.id, err);
        }
        image.result.dataUrl = null;
      }
    }

    assetIndex.clear();

    const sessionName = (session.name || 'Session').replace(/[^a-z0-9]/gi, '_');
    const filename = `${sessionName}_${Date.now()}.pdf`;

    // Return a Blob — both callers (popup, background) consume result.blob and
    // build their own object URL / data URL for chrome.downloads.
    return {
      blob: doc.output('blob'),
      filename,
      mimeType: 'application/pdf'
    };
  }
}
