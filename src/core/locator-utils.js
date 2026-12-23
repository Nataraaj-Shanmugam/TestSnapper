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
 *   frameNote: 'nested' | 'unmatched' | 'ambiguous' | undefined,
 *   shadow: string[],                       // CSS of each shadow host, outermost first
 *   seleniumContext: string | null,         // Java to reach the frame or shadow root
 *   budgetHit: boolean | undefined,
 *   ms: number | undefined,                 // time the check took, in milliseconds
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

export const LOCATOR_TYPES = ['ID', 'Name', 'CSS', 'XPath', 'Link text'];
export const VERIFIED_AT = 70;
export const MAX_ITEMS = 4;
const MAX_VALUE = 500;
const MAX_SNIPPET = 1200;
const MAX_CONTEXT = 2000;
const CHECKED_AT = ['click', 'key', 'change', 'submit', 'drag', 'rightclick'];
const FRAME_NOTES = ['nested', 'unmatched', 'ambiguous'];
const FLAG_RE = /^[a-z0-9-]{1,40}$/;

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
 * worker's PII backstop (maskGenericPII): any string it would change is
 * dropped rather than masked, because a masked locator cannot work.
 * @param {*} raw
 * @param {(s: string) => string} [mask]
 * @returns {Object|null}
 */
export function sanitizeLocators(raw, mask) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null;
  const unchanged = (s) => typeof mask !== 'function' || mask(s) === s;

  const items = [];
  for (const it of raw.items.slice(0, 10)) {
    if (!it || typeof it !== 'object' || !LOCATOR_TYPES.includes(it.type)) continue;
    const value = cleanString(it.value, MAX_VALUE);
    const selenium = cleanString(it.selenium, MAX_SNIPPET);
    const playwright = cleanString(it.playwright, MAX_SNIPPET);
    if (!value || !selenium || !playwright) continue;
    if (!unchanged(value) || !unchanged(selenium) || !unchanged(playwright)) continue;
    const confidence = clampConfidence(it.confidence);
    const matches = Number.isInteger(it.matches) && it.matches >= 0 ? it.matches : 0;
    items.push({
      type: it.type,
      value,
      confidence,
      status: confidenceStatus(confidence),
      matches,
      flags: Array.isArray(it.flags) ? it.flags.filter(f => typeof f === 'string' && FLAG_RE.test(f)).slice(0, 8) : [],
      selenium,
      playwright
    });
    if (items.length >= MAX_ITEMS) break;
  }
  items.sort((a, b) => b.confidence - a.confidence);

  let frame = cleanString(raw.frame, MAX_VALUE);
  if (frame && !unchanged(frame)) frame = null;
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
  if (FRAME_NOTES.includes(raw.frameNote)) out.frameNote = raw.frameNote;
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
 * One line per locator: "CSS: #email (92%, Verified)".
 * @param {Object} item
 * @returns {string}
 */
export function describeLocator(item) {
  if (!item) return '';
  // The label follows the confidence, so it can never disagree with it.
  const confidence = clampConfidence(item.confidence);
  return `${item.type}: ${item.value} (${confidence}%, ${statusLabel(confidenceStatus(confidence))})`;
}

/**
 * Where the locator applies, or '' for the main page:
 * "Inside frame iframe#pay" / "Inside shadow root of app-shell > login-form".
 * @param {Object} locators
 * @returns {string}
 */
export function describeLocatorContext(locators) {
  if (!locators) return '';
  const parts = [];
  if (locators.frame) parts.push(`Inside frame ${locators.frame}`);
  else if (locators.frameNote === 'nested') parts.push('Inside a nested frame (frame path not captured)');
  else if (locators.frameNote) parts.push('Inside a frame (frame locator not found)');
  if (Array.isArray(locators.shadow) && locators.shadow.length) {
    parts.push(`Inside shadow root of ${locators.shadow.join(' > ')}`);
  }
  return parts.join('; ');
}

/**
 * Lines for document exports (Word, PDF, Markdown): the best locator, the
 * frame or shadow context when there is one, then the alternatives.
 * @param {Object} locators
 * @returns {string[]}
 */
export function locatorLines(locators) {
  if (!locators || typeof locators !== 'object') return [];
  const items = Array.isArray(locators.items) ? locators.items : [];
  if (items.length === 0) return ['Locator: none found (' + statusLabel('none') + ')'];
  const lines = items.map((it, i) => (i === 0 ? 'Locator: ' : 'Alternative: ') + describeLocator(it));
  const ctx = describeLocatorContext(locators);
  if (ctx) lines.splice(1, 0, ctx);
  return lines;
}
