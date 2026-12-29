/**
 * Privacy Redactor - Filters and masks sensitive data
 *
 * Key implementation details:
 *  1. Removed /g flag from instance-level RegExp properties.
 *  2. Removed the .test() → .replace() two-step pattern entirely.
 *  3. Pre-compile /g regex variants once in constructor.
 *  4. Guard against re-injection SyntaxError.
 */

// Guard against re-injection SyntaxError — same pattern as selector.js.
if (typeof window !== 'undefined' && window.Redactor) {
  // Already defined — skip re-declaration entirely.
} else {

class Redactor {
  constructor() {
    // Keywords that flag a field as sensitive (no /g needed — used with .some/.test on short strings)
    // Enhanced with PIN, routing, account, DOB patterns
    this.sensitivePatterns = [
      /password/i,
      /passwd/i,
      /pwd/i,
      /secret/i,
      /token/i,
      /api[_-]?key/i,
      // T-77: was /auth/, which also masked "Author" fields. Auth tokens,
      // keys and codes are caught here and by the word lists below.
      /auth[_-]?(?:code|key|token)|authori[sz]ation/i,
      /credit[_-]?card/i,
      // Q-8: /credit[_-]?card/ never matched the names payment forms actually
      // use — cardNumber, cc-number, card_number — so those fields were not
      // classified sensitive at all.
      /card[_-]?number/i,
      /\bcc[_-]?(number|num|csc|cvc|exp)/i,
      /cardnumber/i,
      /cvv/i,
      // Q-8: /cvv/ misses every other spelling of the same field, and a bare
      // "123" matches no PII pattern, so the CVC reached the export in clear.
      /\bcvc\b/i,
      /\bcsc\b/i,
      /security[_-]?code/i,
      /card[_-]?verification/i,
      /ssn/i,
      /social[_-]?security/i,
      /\bpin\b/i,
      /routing[_-]?number/i,
      /account[_-]?number/i,
      /bank[_-]?account/i,
      /dob/i,
      /date[_-]?of[_-]?birth/i,
      /birthdate/i,
      // Q-8: neither /birthdate/ nor /date[_-]?of[_-]?birth/ matches the very
      // common `birth_date` / `birthDate`, so a DOB picker named that exported
      // the exact date of birth.
      /birth[_-]?date/i,
      /birth[_-]?day/i,
      /tax[_-]?id/i,
      /\bein\b/i,
      /driver[_-]?license/i,
      /passport/i
    ];

    // T-77: the patterns above run on the raw attribute text, where `\b` and
    // `[_-]?` miss `pin_code`, `pinCode`, `cardCvc` and every other spelling a
    // developer may choose. These two lists run on a normalised form of the
    // field's naming text instead: camelCase split, separators turned into
    // spaces, lower-cased.
    // Whole words that mark a secret only on their own ("pass", not "passenger").
    this._sensitiveWords = new Set([
      'pin', 'cvc', 'cvv', 'cvv2', 'csc', 'ssn', 'ein', 'otp', 'totp', 'hotp', 'mfa', '2fa',
      'pass', 'pwd', 'iban', 'dob', 'auth', 'pincode', 'passcode', 'passphrase'
    ]);
    // Substrings of the separator-free form ("verificationcode", "accesskey").
    this._sensitiveCompact = /password|passwd|passcode|passphrase|secret|token|apikey|accesskey|privatekey|secretkey|signingkey|creditcard|cardnumber|ccnumber|ccnum|cccsc|cccvc|ccexp|cardcvc|cardcvv|securitycode|cardverification|socialsecurity|routingnumber|accountnumber|bankaccount|dateofbirth|birthdate|birthday|taxid|driverlicense|driverslicense|passport|verificationcode|onetimecode|onetimepass|authcode|authorization|authkey|mfacode|twofactor|securitypin|pincode/;

    // T-77: a field that was a password once stays sensitive when a
    // "show password" toggle turns it into type=text.
    this._wasPassword = typeof WeakSet !== 'undefined' ? new WeakSet() : null;

    // T-84: masking is quadratic in the worst case (the email pattern rescans
    // from every start position). The worker caps values at 5,000 characters,
    // so nothing beyond that is ever stored; scanning more only blocks the page.
    this.MAX_SCAN_LENGTH = 5000;

    // PII detection patterns — stored WITHOUT /g to avoid lastIndex state.
    // /g is added inline only where .replace() needs global replacement.
    // SEC-3: broadened to mirror src/core/privacy-utils.js — keep the two in sync.
    // Negative lookbehind: skip emails in URLs (//user@host) and templates ({{email@…}})
    this.emailPattern = /(?<![/:{])\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
    // Phone: optional +CC, optional (area code), space/dot/hyphen separators.
    this.phonePattern = /(\+\d{1,3}[\s.-]?)?(\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/;
    // Card candidate: 13–16 digits, optional space/hyphen grouping (Amex 15 + Visa/MC 16).
    // Validated with Luhn before masking to avoid corrupting order ids.
    // Q-8: was {13,16}, which let 19-digit PANs (UnionPay, some Maestro)
    // through unmasked. Luhn still guards against masking plain long ids.
    // Shaped digit-(sep-digit)*, so a match always ENDS on a digit. The old
    // (?:\d[ -]?){n} let the last digit swallow a trailing space, gluing the
    // mask onto the next word ("**** **** **** ****end").
    this.creditCardPattern = /\b\d(?:[ -]?\d){12,18}\b/;
    this.ssnPattern = /\b\d{3}-\d{2}-\d{4}\b/;
    this._routingPattern = /\b\d{9}\b/; // private — only valid in financial field context (LOW-016)
    this.dobPattern = /\b(0?[1-9]|1[0-2])[\/\-](0?[1-9]|[12]\d|3[01])[\/\-](\d{4}|\d{2})\b/; // MM/DD/YYYY or MM-DD-YY

    // Pre-compile /g variants once to avoid per-call RegExp construction.
    this._emailPatternG = new RegExp(this.emailPattern.source, 'g');
    this._phonePatternG = new RegExp(this.phonePattern.source, 'g');
    this._creditCardPatternG = new RegExp(this.creditCardPattern.source, 'g');
    this._ssnPatternG = new RegExp(this.ssnPattern.source, 'g');
    this._routingPatternG = new RegExp(this._routingPattern.source, 'g');
    this._dobPatternG = new RegExp(this.dobPattern.source, 'g');
  }

  /**
   * Luhn checksum — gate for credit-card masking so arbitrary 13–16 digit
   * strings (order ids, etc.) aren't masked. Mirrors privacy-utils.luhnValid.
   * @param {string} digits - digits only
   * @returns {boolean}
   */
  _luhnValid(digits) {
    if (!/^\d{13,19}$/.test(digits)) return false;
    let sum = 0;
    let alt = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let d = digits.charCodeAt(i) - 48;
      if (alt) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
      alt = !alt;
    }
    return sum % 10 === 0;
  }

  /**
   * Check if an input field should be ignored / fully redacted.
   */
  shouldIgnoreField(element) {
    if (!element) return false;

    if (element.type === 'password') {
      if (this._wasPassword) this._wasPassword.add(element);
      return true;
    }
    if (this._wasPassword && this._wasPassword.has(element)) return true;

    if (element.dataset && (element.dataset.sensitive === 'true' || element.dataset.sensitive === '')) return true;

    // Q-8: `autocomplete` is the single most reliable sensitivity signal in
    // HTML and was not consulted at all. These tokens are standardised, so an
    // exact-match check has no false-positive risk — unlike the name/id
    // heuristics below, which depend on whatever the developer happened to
    // call the field.
    const AUTOCOMPLETE_SENSITIVE = new Set([
      'cc-number', 'cc-csc', 'cc-exp', 'cc-exp-month', 'cc-exp-year',
      'cc-name', 'cc-given-name', 'cc-family-name', 'cc-type',
      'current-password', 'new-password', 'one-time-code',
      'bday', 'bday-day', 'bday-month', 'bday-year'
    ]);
    const autocomplete = (element.getAttribute('autocomplete') || '').trim().toLowerCase();
    if (autocomplete) {
      // The attribute may carry section/billing/shipping prefixes and, after
      // the field name, a `webauthn` token. T-77: check every token, not just the last.
      if (autocomplete.split(/\s+/).some((t) => AUTOCOMPLETE_SENSITIVE.has(t))) return true;
    }

    // Q-8: <input type="date"> reports .value as an ISO string (1985-03-14),
    // which matches no DOB regex — the heuristics are structurally unable to
    // catch it. Treat date inputs whose naming hints at a birth date as
    // sensitive regardless of value format.
    if (element.type === 'date' && /birth|dob|\bbday\b/i.test(
      [element.name, element.id, element.getAttribute('aria-label')].filter(Boolean).join(' ')
    )) {
      return true;
    }

    // E-7: names and postal addresses, only when the user opted in — test
    // documents usually want the (test) name typed into "Full name" visible.
    if (this.maskPersonalData && this._isPersonalField(element, autocomplete)) return true;

    // Concatenate labeling attributes only — class names excluded to avoid
    // false positives on utility classes like "auth-button" or "token-input-wrapper"
    // T-77: read `name` as an attribute too — a custom element has no `.name`.
    const attributes = [
      element.getAttribute('name') || (typeof element.name === 'string' ? element.name : ''),
      element.id,
      element.getAttribute('placeholder') || element.placeholder,
      element.getAttribute('aria-label'),
      // Where rich-text editors keep their placeholder
      element.getAttribute('aria-placeholder'),
      element.getAttribute('data-placeholder')
    ].filter((v) => typeof v === 'string' && v).join(' ');

    if (this.sensitivePatterns.some(pattern => pattern.test(attributes))) return true;

    // T-77: the visible label ("Password", "CVV") and aria-labelledby text
    // name the field as surely as its attributes do.
    const naming = [attributes].concat(this._labelTexts(element)).join(' ');
    return this._namingIsSensitive(naming);
  }

  /**
   * T-77: text of the field's <label>s and aria-labelledby targets, each
   * capped so a long paragraph used as a label can't flag a field by chance.
   * @param {Element} element
   * @returns {string[]}
   */
  _labelTexts(element) {
    const out = [];
    const push = (t) => {
      if (typeof t !== 'string') return;
      const s = t.replace(/\s+/g, ' ').trim();
      if (s && s.length <= 120) out.push(s);
    };
    try {
      if (element.labels) {
        for (let i = 0; i < element.labels.length && i < 3; i++) push(element.labels[i].textContent);
      }
      const ids = (element.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
      if (ids.length) {
        const root = typeof element.getRootNode === 'function' ? element.getRootNode() : document;
        ids.slice(0, 3).forEach((id) => {
          const el = (root && typeof root.getElementById === 'function' ? root.getElementById(id) : null) ||
            (typeof document !== 'undefined' ? document.getElementById(id) : null);
          if (el) push(el.textContent);
        });
      }
    } catch (_) { /* detached or exotic element — attributes alone decide */ }
    return out;
  }

  /**
   * T-77: does this naming text (attributes plus labels) mark a secret?
   * @param {string} text
   * @returns {boolean}
   */
  _namingIsSensitive(text) {
    if (!text) return false;
    const spaced = text
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (!spaced) return false;
    const words = spaced.split(' ');
    if (words.some((w) => this._sensitiveWords.has(w))) return true;
    // Adjacent pairs catch split compounds ("pass word", "pin code") without
    // letting words from unrelated labels join up across the whole string.
    for (let i = 0; i < words.length; i++) {
      const pair = words[i] + (words[i + 1] || '') + (words[i + 2] || '');
      if (this._sensitiveCompact.test(pair)) return true;
    }
    return false;
  }

  /**
   * Does text that stands near a field, and isn't its label, name the field as
   * a secret? "Password" and "Enter your API key" do. "Forgot your password?",
   * "Sign in with your email and password", "Token name" and "Boarding pass
   * holder" only mention one. When it isn't clear, the answer is yes.
   * @param {string} text - text that _namingIsSensitive flagged
   * @returns {boolean}
   */
  namesSecret(text) {
    const t = text.toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ').trim();
    if (/\?$/.test(t) || /^(forgot|forgotten|lost)\b/.test(t)) return false;
    if (/\bsecret santa\b/.test(t)) return false;
    const words = t.split(/[^a-z0-9-]+/).filter(Boolean);
    // Where the secret is named: one to three words, like "one-time code" or "api key".
    let first = -1;
    let last = -1;
    const flagged = (from, to) => from < to && this._namingIsSensitive(words.slice(from, to).join(' '));
    words.forEach((w, i) => {
      const length = [1, 2, 3].find((n) => i + n <= words.length && flagged(i, i + n));
      if (!length || flagged(i + 1, i + length)) return; // the name starts at a later word
      if (first === -1) first = i;
      last = Math.max(last, i + length - 1);
    });
    if (first === -1) return true;
    // What the text is really about: the token's name, the pass's holder.
    if (/^(names?|holders?|owners?|titles?|types?|descriptions?|managers?|policy|policies)$/.test(words[last + 1] || '')) return false;
    // Another field comes first ("email and password"): the text is about a whole form.
    const before = t.slice(0, t.indexOf(words[first]));
    if (/\b(e-?mail|user ?name|user ?id|phone|mobile)\b.*(\band\b|\bor\b|[&/,+])/.test(before)) return false;
    // A sentence that gets to the secret late is about something else.
    const lead = words.slice(0, first).filter((w) => !/^(please|enter|re-?enter|type|your|the|a|an|new|old|current|confirm|repeat|choose|create|set|this|my|account)$/.test(w));
    return lead.length < 4;
  }

  /**
   * E-7: does this field hold a person's name or postal address?
   * The standard autocomplete tokens decide when present; otherwise the
   * field's name, id, placeholder, aria-label and label text are checked.
   * Email fields are excluded (their values are partially masked anyway).
   * @param {Element} element
   * @param {string} autocomplete - lower-cased autocomplete attribute
   * @returns {boolean}
   */
  _isPersonalField(element, autocomplete) {
    const PERSONAL_AUTOCOMPLETE = new Set([
      'name', 'given-name', 'additional-name', 'family-name', 'honorific-prefix', 'honorific-suffix',
      'nickname', 'street-address', 'address-line1', 'address-line2', 'address-line3',
      'address-level1', 'address-level2', 'address-level3', 'address-level4', 'postal-code'
    ]);
    const token = (autocomplete || '').split(/\s+/).pop();
    if (token && PERSONAL_AUTOCOMPLETE.has(token)) return true;
    if (element.type === 'email') return false;
    const texts = [
      element.name, element.id, element.placeholder,
      element.getAttribute && element.getAttribute('aria-label'),
      element.labels && element.labels[0] && element.labels[0].textContent
    ].filter(Boolean).map((t) => String(t).trim());
    if (texts.some((t) => /mail/i.test(t))) return false;
    const NAME = /^(?:your\s+)?(?:full[_\s-]?|first[_\s-]?|last[_\s-]?|middle[_\s-]?|given[_\s-]?|family[_\s-]?|sur)?name$/i;
    const ADDRESS = /address|street|post[_\s-]?code|postal[_\s-]?code|\bzip\b|\bcity\b|\btown\b/i;
    return texts.some((t) => NAME.test(t.replace(/[*:]/g, '').trim()) || ADDRESS.test(t));
  }

  /**
   * Mask sensitive value.
   *
   * If the field itself is sensitive (password, etc.) the entire value is
   * replaced with dots. Otherwise each replacement runs unconditionally —
   * .replace() is a no-op when the pattern doesn't match, so no .test()
   * guard is needed.
   */
  // PERF-017: callers that also need to know whether the field itself is
  // "ignored" (fully sensitive) can pass that as isIgnored so it's computed
  // once per event instead of once here and again by the caller. Omit it to
  // have this method compute it itself.
  maskValue(value, element, isIgnored) {
    if (!value) return '';

    // Fully redact sensitive fields
    if (isIgnored === undefined ? this.shouldIgnoreField(element) : isIgnored) {
      // T-43: always 8 dots. One per character (up to 8) disclosed the
      // length of short secrets such as PINs and CVCs.
      return '\u2022'.repeat(8);
    }

    // FUNC-014: Apply PII pattern masking unconditionally for ALL fields.
    // Previously this block was only reached when shouldIgnoreField was false,
    // but callers only called maskValue when shouldIgnoreField was true \u2014
    // making the PII patterns unreachable dead code. Now callers always invoke
    // maskValue and this function handles the full masking logic.
    // PERF-017: Use pre-compiled /g regex variants; reset lastIndex before each
    // use since they are stored as instance properties shared across calls.

    // T-84: scan at most MAX_SCAN_LENGTH characters. The worker keeps only
    // that many anyway, so the tail is never stored.
    const scanned = value.length > this.MAX_SCAN_LENGTH
      ? value.slice(0, this.MAX_SCAN_LENGTH) + '…'
      : value;
    let result = scanned;

    // Mask emails - full masking for email fields, partial for others
    this._emailPatternG.lastIndex = 0;
    result = result.replace(
      this._emailPatternG,
      (email) => {
        // Check if element is an email input field - use full masking
        if (element && (element.type === 'email' ||
            /email|e-mail|mail/i.test(element.name || '') ||
            /email|e-mail|mail/i.test(element.id || '') ||
            /email|e-mail|mail/i.test(element.placeholder || ''))) {
          return '***@***.com'; // Full masking for email fields
        }
        // Partial masking for other contexts
        const [name, domain] = email.split('@');
        return `${name.substring(0, 2)}***@${domain}`;
      }
    );

    // Mask phone numbers unconditionally — same policy as SSN and credit card
    this._phonePatternG.lastIndex = 0;
    result = result.replace(this._phonePatternG, '***-***-****');

    // Mask credit card numbers — only when the digit run passes the Luhn check,
    // so order ids / long numeric strings aren't corrupted (SEC-3).
    this._creditCardPatternG.lastIndex = 0;
    result = result.replace(this._creditCardPatternG, (match) => {
      const digits = match.replace(/[ -]/g, '');
      return this._luhnValid(digits) ? '**** **** **** ****' : match;
    });

    // Mask SSN
    this._ssnPatternG.lastIndex = 0;
    result = result.replace(this._ssnPatternG, '***-**-****');

    // Mask routing numbers (9 digits) — ONLY when the field context looks
    // bank/routing related. A blind \b\d{9}\b mask would corrupt legitimate
    // 9-digit values (IDs, unseparated phone numbers, etc.).
    const looksFinancial = element && /rout|aba|account|bank/i.test(
      [
        element.name,
        element.id,
        element.placeholder,
        element.getAttribute && element.getAttribute('aria-label')
      ].filter(Boolean).join(' ')
    );
    if (looksFinancial) {
      this._routingPatternG.lastIndex = 0;
      result = result.replace(this._routingPatternG, '*********');
    }

    // Q-8: the phone pattern requires a separator, so a number typed the way
    // people type on mobile — 5551234567 — passed through. Masking every
    // 10-15 digit run would corrupt order ids, so, like the routing-number
    // rule above, only do it where the field itself says it holds a phone.
    const looksLikePhone = element && (
      element.type === 'tel' ||
      /^tel(-|$)/i.test((element.getAttribute && element.getAttribute('autocomplete')) || '') ||
      /phone|mobile|\btel\b|cell/i.test([
        element.name,
        element.id,
        element.placeholder,
        element.getAttribute && element.getAttribute('aria-label')
      ].filter(Boolean).join(' '))
    );
    if (looksLikePhone) {
      result = result.replace(/\+?\d{10,15}\b/g, (m) => m.replace(/\d/g, '*'));
    }

    // Mask dates of birth with length-accurate year mask (LOW-015)
    this._dobPatternG.lastIndex = 0;
    result = result.replace(this._dobPatternG, (match, month, day, year) =>
      `**/**/${'*'.repeat(year.length)}`);

    // Nothing masked: hand back the original so callers' "was it masked?"
    // comparison isn't tripped by the truncation alone.
    return result === scanned ? value : result;
  }

  // NOTE: the former redactStep() was removed (SEC-2). It was never called, so
  // it gave a false sense of a "redact stored steps" safety net. The real
  // server-side backstop now lives in background.js sanitizeStepForStorage()
  // (via src/core/privacy-utils.js maskGenericPII), which runs on every step
  // before it is persisted.
}

if (typeof window !== 'undefined') {
  window.Redactor = Redactor;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { Redactor };
}

} // end of FUNC-001 guard: if (!window.Redactor)