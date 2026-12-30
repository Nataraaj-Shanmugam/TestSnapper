/**
 * Privacy Utilities — canonical, testable helpers for stripping sensitive data.
 *
 * Single source of truth so the background service worker, ExportService, and
 * the storage layer all sanitize identically (previously URL sanitization lived
 * only in export-service and ran ONLY at export time — SEC-1).
 *
 * NOTE: The content-script redactor (src/content/redactor.js) is a classic
 * script and cannot import this module, so it mirrors the PII patterns below.
 * Keep the two in sync — both are covered by tests.
 */

// T-76: query keys are compared after normalising — lower-cased, with `-`, `_`,
// `.` and spaces removed — so `access-token`, `accessToken` and `ACCESS_TOKEN`
// are one key. The old exact-match list missed every spelling but one.
// Short words that are only secret on their own (`code`, `key`, `sig`).
const SENSITIVE_KEY_EXACT = new Set([
  'code', 'key', 'sig', 'sid', 'auth', 'session', 'jwt', 'otp', 'pin', 'pass', 'reset', 'magic',
  'verify', 'verification', 'nonce', 'state', 'ticket', 'hash', 'hmac', 'saml', 'samlresponse',
  'samlrequest', 'ssn'
]);
// Any key containing one of these is a secret (`csrf_token`, `client_secret`, `X-Amz-Signature`).
const SENSITIVE_KEY_PART =
  /token|secret|passw|passwd|pwd|passcode|apikey|accesskey|privatekey|secretkey|signingkey|signature|credential|sessionid|sessionkey|authorization|authcode|authkey|codeverifier|codechallenge|otp|mfa|2fa|verificationcode|resetcode/;
// Cloud-signed URL parameters (S3, GCS) carry the signature across several keys.
const SENSITIVE_KEY_PREFIX = /^(xamz|xgoog)/;

function normaliseKey(key) {
  return String(key).toLowerCase().replace(/[-_.\s]/g, '');
}

/**
 * T-76: is this query or fragment parameter name one whose value is a secret?
 * @param {string} key
 * @returns {boolean}
 */
export function isSensitiveParamKey(key) {
  const k = normaliseKey(key);
  if (!k) return false;
  return SENSITIVE_KEY_EXACT.has(k) || SENSITIVE_KEY_PART.test(k) || SENSITIVE_KEY_PREFIX.test(k);
}

/**
 * Remove sensitive keys from a query string (without its leading `?`).
 * Returns the input unchanged when nothing was removed, so harmless URLs keep
 * their exact encoding.
 */
function stripSensitiveParams(query) {
  if (!query || query.indexOf('=') === -1) return query;
  const params = new URLSearchParams(query);
  const toDelete = [];
  params.forEach((_, key) => { if (isSensitiveParamKey(key)) toDelete.push(key); });
  if (toDelete.length === 0) return query;
  toDelete.forEach((k) => params.delete(k));
  return params.toString();
}

/**
 * A `data:` address is no address but the page itself: its text, and any value
 * already filled in. Only its kind is kept ("data:text/html"); every other
 * address comes back as it is.
 * @param {string} url
 * @returns {string}
 */
export function dropPageContent(url) {
  // What was kept before ("data:text/html") stays the same.
  // Browsers skip spaces and line breaks here, and capitals don't matter.
  const start = typeof url === 'string' ? url.slice(0, 200).replace(/^[\0-\x20]+|[\t\n\r]+/g, '') : '';
  if (!/^data:/i.test(start)) return url;
  const kind = /^data:([a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,60})(?:[;,]|$)/i.exec(start);
  return `data:${kind ? kind[1].toLowerCase() : ''}`;
}

/** The same for a stored step: its page address, and a Navigate step's value. */
export function dropPageContentOfStep(step) {
  if (!step || typeof step !== 'object') return step;
  const out = { ...step };
  if (typeof out.url === 'string') out.url = dropPageContent(out.url);
  if (out.action === 'navigate' && typeof out.value === 'string') out.value = dropPageContent(out.value);
  return out;
}

/** And for a session: the address the recording started on. */
export function dropPageContentOfSession(session) {
  if (!session || !session.env || typeof session.env.url !== 'string') return session;
  return { ...session, env: { ...session.env, url: dropPageContent(session.env.url) } };
}

/**
 * Strip sensitive query parameters from a URL, preserving everything else.
 * Applied at CAPTURE time (server-side, in the background) so tokens are never
 * written to storage/backups — not just masked at export (SEC-1 / SEC-6).
 *
 * T-76: also covers every fragment parameter (`#token_type=Bearer&access_token=…`),
 * a query inside a hash route (`#/reset?token=…`), and credentials written into
 * the URL itself (`https://user:pass@host`). Of a `data:` address only the kind
 * is left (dropPageContent).
 *
 * @param {string} url
 * @returns {string} URL with sensitive query params removed, or the original
 *                   string on parse failure (relative/non-URL values).
 */
export function sanitizeUrl(url) {
  if (!url || typeof url !== 'string') return url || '';
  const kind = dropPageContent(url);
  if (kind !== url) return kind;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
    }
    if (parsed.search) {
      const query = stripSensitiveParams(parsed.search.slice(1));
      if (query !== parsed.search.slice(1)) parsed.search = query;
    }
    if (parsed.hash) {
      const frag = parsed.hash.slice(1);
      const q = frag.indexOf('?');
      let next = frag;
      if (q !== -1) {
        // Hash route with its own query: #/reset?token=…
        const query = stripSensitiveParams(frag.slice(q + 1));
        next = query ? `${frag.slice(0, q)}?${query}` : frag.slice(0, q);
      } else if (frag.indexOf('=') !== -1) {
        // Parameter-shaped fragment: #access_token=…&token_type=Bearer
        next = stripSensitiveParams(frag);
      }
      if (next !== frag) parsed.hash = next;
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * T-81: mask personal data and secrets in a URL's path, for request URLs the
 * page made (API capture). Query and fragment secrets are removed by
 * sanitizeUrl; this covers `/users/jane@acme.com` and `/reset/<long token>`.
 * Long opaque path segments (20+ characters of letters, digits, `-` and `_`
 * with at least one digit) are replaced with `{redacted}`; UUID-length ids
 * are kept readable only when they are plain UUIDs.
 * @param {string} url
 * @returns {string}
 */
export function maskUrlPath(url) {
  if (!url || typeof url !== 'string') return url || '';
  let parsed;
  try { parsed = new URL(url); } catch { return maskGenericPII(url); }
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const segments = parsed.pathname.split('/').map((seg) => {
    if (!seg) return seg;
    let decoded = seg;
    try { decoded = decodeURIComponent(seg); } catch { /* keep raw */ }
    if (UUID.test(decoded)) return seg;
    if (decoded.length >= 20 && /^[A-Za-z0-9._~+=-]+$/.test(decoded) && /\d/.test(decoded) && /[A-Za-z]/.test(decoded)) {
      return '{redacted}';
    }
    const masked = maskGenericPII(decoded);
    return masked === decoded ? seg : encodeURIComponent(masked).replace(/%2A/gi, '*').replace(/%40/g, '@');
  });
  const path = segments.join('/');
  if (path === parsed.pathname) return parsed.toString();
  return `${parsed.origin}${path}${parsed.search}${parsed.hash}`;
}

/**
 * T-02: return a copy of a session whose recorded start URL (`env.url`) has
 * sensitive query/fragment keys removed. Steps were sanitised at capture time
 * from SEC-1 on, but the session's own start URL never was — so a recording
 * started on an OAuth callback or a magic-link page kept its token and the
 * JSON export published it as `environment.url`. Used at capture, in exports
 * and in backups (the latter two also cover sessions stored before the fix).
 * @param {Object} session
 * @returns {Object} the same object when there is nothing to change
 */
export function sanitizeSessionEnv(session) {
  if (!session || !session.env || typeof session.env.url !== 'string') return session;
  const url = sanitizeUrl(session.env.url);
  if (url === session.env.url) return session;
  return { ...session, env: { ...session.env, url } };
}

// ── PII patterns (SEC-3: broadened) ──────────────────────────────────────────
// Stored WITHOUT the /g flag; add /g inline where global replace is needed.
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
// Phone: optional +CC, optional (area), separators space/dot/hyphen. Requires at
// least one separator or parentheses so bare 10-digit ids aren't over-masked here.
const PHONE_RE = /(\+\d{1,3}[\s.-]?)?(\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/g;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
// Candidate card numbers: 13–16 digits, optional space/hyphen grouping.
// Q-8: 13–19 digits (was 16), matching the content-script redactor.
// Ends on a digit so the mask never swallows the following space.
const CARD_CANDIDATE_RE = /\b\d(?:[ -]?\d){12,18}\b/g;

/**
 * Luhn checksum — used to avoid masking arbitrary 13–16 digit numbers (order
 * ids, etc.) that merely look card-shaped. Only real card numbers pass.
 * @param {string} digits - digits only
 * @returns {boolean}
 */
function luhnValid(digits) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    alt = !alt;
  }
  return sum % 10 === 0 && digits.length >= 13;
}

/**
 * Generic, context-free PII masking backstop (SEC-2). Applied server-side in the
 * background to step.value / step.targetLabel so PII is masked even for step
 * paths that never ran the content-script field-aware redactor.
 *
 * Deliberately conservative to avoid corrupting legitimate data:
 *  - cards masked only when they pass the Luhn check
 *  - phones masked only when separated/parenthesized
 *  - bare 9-digit SSNs are NOT masked here (no field context → would hit order
 *    ids); those stay the content-script redactor's job in financial fields.
 *
 * @param {*} text
 * @returns {*} masked string, or the input unchanged when not a string
 */
export function maskGenericPII(text) {
  if (typeof text !== 'string' || text.length === 0) return text;

  let out = text.replace(EMAIL_RE, (email) => {
    const at = email.indexOf('@');
    const name = email.slice(0, at);
    const domain = email.slice(at + 1);
    return `${name.slice(0, 2)}***@${domain}`;
  });

  out = out.replace(CARD_CANDIDATE_RE, (match) => {
    const digits = match.replace(/[ -]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) {
      return '**** **** **** ****';
    }
    return match; // not a real card — leave untouched
  });

  out = out.replace(PHONE_RE, '***-***-****');
  out = out.replace(SSN_RE, '***-**-****');

  return out;
}
