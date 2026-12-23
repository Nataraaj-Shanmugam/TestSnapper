/**
 * Locator capture (1.1.11): shared helpers for the worker, the review page
 * and the exports. The content script builds `step.locators` with
 * src/content/locator-checker.js; everything here only checks, labels and
 * formats that object.
 *
 * step.locators (only present when the "Capture locators" setting was on):
 * {
 *   v: 1,
 *   checkedAt: 'click' | 'key' | 'change' | 'submit' | 'drag' | 'rightclick',
 *   status: 'verified' | 'weak' | 'none',   // the best item's label, or none
 *   confidence: 0-100,                      // the best item's confidence
 *   frame: string | null,                   // CSS of the <iframe> in the top page
 *   frameNote: 'nested' | 'unmatched' | 'ambiguous' | undefined, // frame path missing: never Verified
 *   shadow: string[],                       // CSS of each shadow host, outermost first
 *   seleniumContext: string | null,         // Java to reach the frame or shadow root
 *   budgetHit: boolean | undefined,
 *   ms: number | undefined,                 // time the check took, in milliseconds
 *   drop: {...} | undefined,                // drag steps: the same object for the drop target
 *   items: [{                               // best first, at most MAX_ITEMS
 *     type: 'ID' | 'Name' | 'CSS' | 'XPath' | 'Link text',
 *     value: string,                        // exactly what Selenium's By.<type> takes
 *     confidence: 0-100,
 *     status: 'verified' | 'weak',
 *     matches: number,                      // elements the value matched when checked
 *     flags: string[],
 *     selenium: string,                     // e.g. By.id("email")
 *     playwright: string                    // e.g. page.locator('#email')
 *   }]
 * }
 */

import { isSensitiveParamKey } from './privacy-utils.js';

export const LOCATOR_TYPES = ['ID', 'Name', 'CSS', 'XPath', 'Link text'];
export const VERIFIED_AT = 70;
export const MAX_ITEMS = 4;
const MAX_VALUE = 500;
const MAX_SNIPPET = 1200;
const MAX_CONTEXT = 2000;
const CHECKED_AT = ['click', 'key', 'change', 'submit', 'drag', 'rightclick'];
const FRAME_NOTES = ['nested', 'unmatched', 'ambiguous'];
const FLAG_RE = /^[a-z0-9-]{1,40}$/;
const FRAME_PATH_MISSING_MAX = 50;

// ── Secrets and personal data in locator text ────────────────────────────────
// The page checks first (isUnsafeText in src/content/locator-checker.js, a
// classic script that can't import this module); this is the worker's repeat.
// Keep the two in step: a test runs both over the same addresses.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS_ATTR_RE = /\[\s*(?:[\w-]+:)?(?:data-)?(?:href|src|action|formaction|url|link|poster|cite)\s*[~|^$*]?=\s*(["'])([\s\S]*?)\1\s*(?:[is]\s*)?\]/gi;
const ABSOLUTE_URL_RE = /(?:^|[\s"'(=])((?:[a-z][a-z0-9+.-]*:)?\/\/[^\s"'<>]*[^\s"'<>)\]])/gi;

/** The text as written, then with CSS/string escapes and URL encoding undone, layer by layer. */
function decodedForms(text) {
  const forms = [String(text)];
  for (let i = 0; i < forms.length && forms.length < 24; i++) {
    const unescaped = forms[i].replace(/\\(?:([0-9a-f]{1,6})\s?|([\s\S]))/gi, (m, hex, ch) => {
      if (!hex) return ch;
      const n = parseInt(hex, 16);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
    const decoded = forms[i].replace(/(?:%[0-9a-f]{2})+/gi, (m) => {
      try { return decodeURIComponent(m); } catch { return m; }
    });
    for (const f of [unescaped, decoded]) if (!forms.includes(f)) forms.push(f);
  }
  return forms;
}

const isOpaqueToken = (part) => part.length >= 20 && !UUID_RE.test(part) &&
  /^[A-Za-z0-9._~+=-]+$/.test(part) && /\d/.test(part) && /[A-Za-z]/.test(part);
const isSecretKey = (key) => isSensitiveParamKey(key.replace(/\+/g, ''));

/** An address holding a sign-in, a secret parameter or a long opaque token. */
function addressIsUnsafe(address) {
  if (/^\s*(?:data|blob):/i.test(address)) return true;
  if (/^\s*(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]*@/i.test(address)) return true;
  for (const param of address.split(/[?&#;]/).slice(1)) {
    const eq = param.indexOf('=');
    if (eq > 0 && isSecretKey(param.slice(0, eq))) return true;
  }
  // maskUrlPath's rule for path segments, and the same for query and fragment values.
  const rest = address.replace(/^\s*(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]*/i, '');
  const path = rest.split(/[?#]/)[0];
  return [...path.split('/'), ...rest.slice(path.length).split(/[/?&#;=]/)].some(isOpaqueToken);
}

function addressesIn(text) {
  return [
    ...[...text.matchAll(ADDRESS_ATTR_RE)].map((m) => m[2]),
    ...[...text.matchAll(ABSOLUTE_URL_RE)].map((m) => m[1]).filter((u) => !/^\/\/[\w-]+\[/.test(u)) // not an XPath
  ];
}

/** "?token=" or "#access_token=" anywhere in the text (link text that is an address). */
function hasSecretParam(text) {
  return [...text.matchAll(/[?&]([^=&#?\s"'<>]+)=|#([\w.~%+-]+)=/g)].some((m) => isSecretKey(m[1] || m[2]));
}

/**
 * True when a locator, snippet or frame path holds a secret in an address
 * (query, fragment, path or user:password@) or text the mask would change,
 * escaped or URL-encoded forms included.
 * @param {string} text
 * @param {(s: string) => string} [mask]
 * @returns {boolean}
 */
export function locatorTextIsUnsafe(text, mask) {
  return decodedForms(text).some((form) => (typeof mask === 'function' && mask(form) !== form) ||
    hasSecretParam(form) || addressesIn(form).some(addressIsUnsafe));
}

/** 'verified' at VERIFIED_AT and above, otherwise 'weak'. */
export function confidenceStatus(confidence) {
  return confidence >= VERIFIED_AT ? 'verified' : 'weak';
}

/** "Verified", "Weak" or "None". */
export function statusLabel(status) {
  if (status === 'verified') return 'Verified';
  if (status === 'weak') return 'Weak';
  return 'None';
}

function clampConfidence(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

function cleanString(s, max) {
  return typeof s === 'string' && s.length > 0 && s.length <= max ? s : null;
}

/**
 * Validate and privacy-check a `locators` object before it is stored.
 * Returns a fresh object, or null when nothing usable is left. `mask` is the
 * worker's PII backstop (maskGenericPII): any string it would change, or that
 * holds a secret in an address, is dropped rather than masked, because a
 * masked locator cannot work.
 * @param {*} raw
 * @param {(s: string) => string} [mask]
 * @returns {Object|null}
 */
export function sanitizeLocators(raw, mask) {
  const out = sanitizeOne(raw, mask);
  // A drag step carries the drop target's locators too (one level).
  const drop = out && raw.drop ? sanitizeOne(raw.drop, mask) : null;
  if (drop) out.drop = drop;
  return out;
}

function sanitizeOne(raw, mask) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null;
  const unchanged = (s) => !locatorTextIsUnsafe(s, mask);

  let frame = cleanString(raw.frame, MAX_VALUE);
  if (frame && !unchanged(frame)) frame = null;
  // In a frame whose path is unknown, or was just dropped, the locators don't
  // work as saved: they stay, below Verified and flagged.
  const frameNote = frame ? null
    : FRAME_NOTES.includes(raw.frameNote) ? raw.frameNote
      : raw.frame ? 'unmatched' : null;

  const items = [];
  for (const it of raw.items.slice(0, 10)) {
    if (!it || typeof it !== 'object' || !LOCATOR_TYPES.includes(it.type)) continue;
    const value = cleanString(it.value, MAX_VALUE);
    const selenium = cleanString(it.selenium, MAX_SNIPPET);
    const playwright = cleanString(it.playwright, MAX_SNIPPET);
    if (!value || !selenium || !playwright) continue;
    if (!unchanged(value) || !unchanged(selenium) || !unchanged(playwright)) continue;
    const confidence = Math.min(clampConfidence(it.confidence), frameNote ? FRAME_PATH_MISSING_MAX : 100);
    const flags = Array.isArray(it.flags) ? it.flags.filter(f => typeof f === 'string' && FLAG_RE.test(f)).slice(0, 8) : [];
    if (frameNote && !flags.includes('frame-path-missing')) flags.unshift('frame-path-missing');
    const matches = Number.isInteger(it.matches) && it.matches >= 0 ? it.matches : 0;
    items.push({
      type: it.type,
      value,
      confidence,
      status: confidenceStatus(confidence),
      matches,
      flags,
      selenium,
      playwright
    });
    if (items.length >= MAX_ITEMS) break;
  }
  items.sort((a, b) => b.confidence - a.confidence);

  const shadow = Array.isArray(raw.shadow)
    ? raw.shadow.map(s => cleanString(s, MAX_VALUE)).filter(Boolean).slice(0, 10)
    : [];
  if (shadow.some(s => !unchanged(s))) return null;
  let seleniumContext = cleanString(raw.seleniumContext, MAX_CONTEXT);
  if (seleniumContext && !unchanged(seleniumContext)) seleniumContext = null;

  const best = items[0];
  const out = {
    v: 1,
    checkedAt: CHECKED_AT.includes(raw.checkedAt) ? raw.checkedAt : 'click',
    status: best ? best.status : 'none',
    confidence: best ? best.confidence : 0,
    frame,
    shadow,
    seleniumContext,
    items
  };
  if (frameNote) out.frameNote = frameNote;
  if (raw.budgetHit === true) out.budgetHit = true;
  if (typeof raw.ms === 'number' && Number.isFinite(raw.ms) && raw.ms >= 0) out.ms = Math.round(raw.ms * 10) / 10;
  return out;
}

/** True when the step carries at least one captured locator. */
export function hasLocators(step) {
  return !!(step && step.locators && Array.isArray(step.locators.items) && step.locators.items.length > 0);
}

/** True when any step in the list has locators (exports add columns only then). */
export function anyStepHasLocators(steps) {
  return Array.isArray(steps) && steps.some(s => s && s.locators && typeof s.locators === 'object');
}

/**
 * How a format writes a line's own words (`text`) and the locator, copied by
 * readers as it stands (`code`). Plain by default.
 */
const PLAIN = { text: (s) => s, code: (s) => s };

/**
 * One line per locator: "CSS: #email (92%, Verified)".
 * @param {Object} item
 * @param {{text: Function, code: Function}} [fmt]
 * @returns {string}
 */
export function describeLocator(item, fmt = PLAIN) {
  if (!item) return '';
  // The label follows the confidence, so it can never disagree with it.
  const confidence = clampConfidence(item.confidence);
  return fmt.text(`${item.type}: `) + fmt.code(item.value) + fmt.text(` (${confidence}%, ${statusLabel(confidenceStatus(confidence))})`);
}

/**
 * Where the locator applies, or '' for the main page:
 * "Inside frame iframe#pay" / "Inside shadow root of app-shell > login-form".
 * @param {Object} locators
 * @param {{text: Function, code: Function}} [fmt]
 * @returns {string}
 */
export function describeLocatorContext(locators, fmt = PLAIN) {
  if (!locators) return '';
  const parts = [];
  if (locators.frame) parts.push(fmt.text('Inside frame ') + fmt.code(locators.frame));
  else if (locators.frameNote) {
    const where = locators.frameNote === 'nested' ? 'a nested frame' : 'a frame';
    parts.push(fmt.text(`Inside ${where}; the frame path is missing, so switch to the frame before using these locators`));
  }
  if (Array.isArray(locators.shadow) && locators.shadow.length) {
    parts.push(fmt.text('Inside shadow root of ') + fmt.code(locators.shadow.join(' > ')));
  }
  return parts.join('; ');
}

/**
 * Lines for document exports (Word, PDF, Markdown): the best locator, the
 * frame or shadow context when there is one, then the alternatives. A drag
 * step's drop target follows, in the same order.
 * @param {Object} locators
 * @param {{text: Function, code: Function}} [fmt]
 * @returns {string[]}
 */
export function locatorLines(locators, fmt = PLAIN) {
  if (!locators || typeof locators !== 'object') return [];
  const lines = linesFor(locators, fmt, 'Locator: ', 'Alternative: ');
  if (locators.drop) lines.push(...linesFor(locators.drop, fmt, 'Drop target: ', 'Drop target alternative: '));
  return lines;
}

function linesFor(locators, fmt, first, other) {
  const items = Array.isArray(locators.items) ? locators.items : [];
  if (items.length === 0) return [fmt.text(`${first}none found (${statusLabel('none')})`)];
  const lines = items.map((it, i) => fmt.text(i === 0 ? first : other) + describeLocator(it, fmt));
  const ctx = describeLocatorContext(locators, fmt);
  if (ctx) lines.splice(1, 0, ctx);
  return lines;
}
