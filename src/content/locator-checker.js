/**
 * Locator capture (1.1.11).
 *
 * Builds locator candidates for the element a step acts on and checks each
 * one on the live page: does it match exactly one element, and is that the
 * element the user acted on? Runs only when the "Capture locators" setting is
 * on. The recorder calls collect() synchronously inside its capture-phase
 * listeners, before the page's own handlers run and before a link is
 * followed, so the page checked is the page the user clicked on.
 *
 * Every locator has a type that Selenium's By and Playwright both accept
 * (ID, Name, CSS, XPath, Link text), a value usable as-is, and a confidence
 * percentage. The shape is documented in src/core/locator-utils.js.
 */

// Re-injection guard: a class declaration can't be repeated in one context.
if (typeof window !== 'undefined' && window.LocatorChecker) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { LocatorChecker: window.LocatorChecker };
  }
} else {

var LOCATOR_VERIFIED_AT = 70;
var LOCATOR_MAX_ITEMS = 4;
var LOCATOR_MAX_VALUE = 500;
var TEST_ID_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-qa', 'data-cy'];
var STATE_CLASS_RE = /^(?:ng-|is-|has-|Mui-)|(?:^|--)(?:is-|has-)?(?:active|selected|focus|focused|focus-visible|focus-within|hover|hovered|disabled|open|show|visible|hidden|value)$/i;
// A step in a frame whose own path is unknown can't run as saved: below Verified.
var FRAME_PATH_MISSING_MAX = 50;
// What tells the words of an id (step2of3) from random letters (areda9tv). The
// letters that often follow each letter in English and in the common words of
// forms in nine other European languages, and short words and abbreviations.
var ID_LETTER_PAIRS = {};
('a:abcdeghijklmnoprstuvwxy b:aeijlmorstuy c:acehiklorstuy d:adefgilmorstu e:abcdefghiklmnopqrstuvwxy f:aefilorstu ' +
 'g:aeghilnorstu h:aeilnort i:abcdefgklmnoprstvxz j:aeou k:aeilnorstu l:abdeilostuwy m:abegilmnopsu n:acdefghiklmnopstuvw ' +
 'o:abcdefgiklmnoprstuvwx p:adefhiloprstuy q:tu r:abcdefgiklmnoprstuvyz s:acehiklmopstuvwyz t:acdefhilmnoprstuwxyz ' +
 'u:abcdefgiklmnprstu v:aegio w:aehinors x:aceimpt y:ceklmopst z:aeiouyz').split(' ').forEach(function (group) { ID_LETTER_PAIRS[group[0]] = group.slice(2); });
var ID_SHORT_WORDS = new Set(('of to in on by no id up at px em pt ok my us me we is it as an or do go if vs ui db ip os js ts tv pc mp kb mb gb ms ' +
  'cm mm km kg am pm st nd rd th lo hi le be xs sm md lg xl fn hr pw de di da du la el av en et es nr na ve ft gt lt row col ' +
  'tab btn img txt num qty min max top box nav svg pdf csv xml url app web key tag css sql php jwt api utf asn ipv crc ' +
  'sha aes des rsa rgb hsl usd eur gbp inr lbl fld chk ddl hdr ftr msg pwd src ref idx str int len val var obj arr ptr ' +
  'buf cfg ctx err evt sec hrs xxl zip pin otp sso faq tls ssl von van sur und bit hex dec char html json rgba xlsx docx pptx ' +
  'http https tcp udp dns gps sms usb vat gst cvv ssn iban addr args prev').split(' '));
// A vowel, a consonant and a vowel, or two consonants that words begin with.
var ID_WORD_START_RE = /^(?:[aeiouy]|[^aeiouy][aeiouy]|b[lr]|c[hlrz]|d[rwz]|f[lr]|g[hlnr]|k[lnr]|p[hlrs]|qu|r[hz]|s[chjklmnpqtwz]|t[hrsw]|v[lr]|w[hr]|zw)/;
var TEXT_TAGS = ['a', 'button', 'label', 'span', 'li', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'summary', 'option'];

// Base confidence by kind, before penalties.
var KIND_SCORES = {
  testid: 95,
  id: 92,
  name: 88,
  aria: 85,
  linktext: 80,
  placeholder: 78,
  text: 75,
  attr: 70,
  scoped: 72,
  'class': 62,
  anchored: 58,
  positional: 25
};

function nowMs() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

function cssEscape(value) {
  var text = String(value);
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(text);
  return text.replace(/[^a-zA-Z0-9_-]/g, function (c) { return '\\' + c; });
}

/** A CSS attribute value in double quotes (newlines as CSS escapes). */
function cssAttrValue(value) {
  return '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    .replace(/\n/g, '\\a ').replace(/\r/g, '\\d ').replace(/\f/g, '\\c ') + '"';
}

/** Control characters and line separators, which can't stand raw in a string literal. */
function escapeLineBreaks(s) {
  return s.replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** An XPath string literal; concat() when the text holds both quote kinds. */
function xpathLiteral(value) {
  var s = String(value);
  if (s.indexOf('"') === -1) return '"' + s + '"';
  if (s.indexOf("'") === -1) return "'" + s + "'";
  return 'concat("' + s.split('"').join('", \'"\', "') + '")';
}

/** A Java string literal. */
function javaString(value) {
  return '"' + escapeLineBreaks(String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')) + '"';
}

/** A single-quoted JavaScript string literal. */
function jsString(value) {
  return "'" + escapeLineBreaks(String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")) + "'";
}

function normalizeText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/** XPath's normalize-space() collapses only space, tab, CR and LF (not a no-break space). */
function xpathSpace(text) {
  return String(text || '').replace(/[ \t\r\n]+/g, ' ').trim();
}

/**
 * WebDriver's link text is the link's rendered text (innerText: CSS
 * text-transform and hidden children applied), trimmed. jsdom has no
 * innerText, so tests fall back to textContent.
 */
function renderedText(el) {
  var t = typeof el.innerText === 'string' ? el.innerText : textContentOf(el);
  return String(t || '').trim();
}

/**
 * DOM properties read through their prototype getters. A form exposes its
 * controls as properties, so on a form with <input name="children"> (or "id",
 * "parentElement"...) form.children is that input, not the list of children.
 */
function protoGetter(proto, name) {
  var d = proto && Object.getOwnPropertyDescriptor(proto, name);
  if (!d || !d.get) return function (node) { return node[name]; };
  return function (node) {
    // Documents and shadow roots aren't Elements; they have no such controls.
    try { return d.get.call(node); } catch (e) { return node[name]; }
  };
}
var ELEMENT_PROTO = typeof Element !== 'undefined' ? Element.prototype : null;
var NODE_PROTO = typeof Node !== 'undefined' ? Node.prototype : null;
var childrenOf = protoGetter(ELEMENT_PROTO, 'children');
var localNameOf = protoGetter(ELEMENT_PROTO, 'localName');
var parentElementOf = protoGetter(NODE_PROTO, 'parentElement');
var parentNodeOf = protoGetter(NODE_PROTO, 'parentNode');
var textContentOf = protoGetter(NODE_PROTO, 'textContent');
var isConnectedOf = protoGetter(NODE_PROTO, 'isConnected');

function attrOf(el, name) {
  return ELEMENT_PROTO ? ELEMENT_PROTO.getAttribute.call(el, name) : el.getAttribute(name);
}

function idOf(el) {
  return attrOf(el, 'id') || '';
}

function tagOf(el) {
  return String(localNameOf(el) || '').toLowerCase();
}

/** Is an element's text typed by the user, or does it hold a secret that was (see selector.js)? */
function isEditorText(el) {
  var editors = window.TestSnapperEditors;
  return el.isContentEditable || !!(editors && (editors.host(el) || editors.holdsSecret(el)));
}

// ==================== Secrets and personal data in locator text ====================
//
// A locator is dropped, never masked: a masked one can't work. This is the
// page-side copy of locatorTextIsUnsafe() in src/core/locator-utils.js, whose
// key lists come from src/core/privacy-utils.js. Keep the two in step; a test
// runs both over the same addresses.

var SENSITIVE_KEY_EXACT = ['code', 'key', 'sig', 'sid', 'auth', 'session', 'jwt', 'otp', 'pin', 'pass', 'reset', 'magic',
  'verify', 'verification', 'nonce', 'state', 'ticket', 'hash', 'hmac', 'saml', 'samlresponse', 'samlrequest', 'ssn'];
var SENSITIVE_KEY_PART = /token|secret|passw|passwd|pwd|passcode|apikey|accesskey|privatekey|secretkey|signingkey|signature|credential|sessionid|sessionkey|authorization|authcode|authkey|codeverifier|codechallenge|otp|mfa|2fa|verificationcode|resetcode/;
var SENSITIVE_KEY_PREFIX = /^(xamz|xgoog)/;
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The page's mask skips an email after / : or { (it is written for field values); the worker's doesn't.
var EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
// An address attribute in a selector, up to its closing quote.
var ADDRESS_ATTR_RE = /\[\s*(?:[\w-]+:)?(?:data-)?(?:href|src|action|formaction|url|link|poster|cite)\s*[~|^$*]?=\s*(["'])([\s\S]*?)\1\s*(?:[is]\s*)?\]/gi;
var ABSOLUTE_URL_RE = /(?:^|[\s"'(=])((?:[a-z][a-z0-9+.-]*:)?\/\/[^\s"'<>]*[^\s"'<>)\]])/gi;

function isSensitiveParamKey(key) {
  var k = String(key).toLowerCase().replace(/[-_.+\s]/g, '');
  return !!k && (SENSITIVE_KEY_EXACT.indexOf(k) !== -1 || SENSITIVE_KEY_PART.test(k) || SENSITIVE_KEY_PREFIX.test(k));
}

/** The text as written, then with CSS/string escapes and URL encoding undone, layer by layer. */
function decodedForms(text) {
  var forms = [String(text)];
  for (var i = 0; i < forms.length && forms.length < 24; i++) {
    var next = [
      forms[i].replace(/\\(?:([0-9a-f]{1,6})\s?|([\s\S]))/gi, function (m, hex, ch) {
        if (!hex) return ch;
        var n = parseInt(hex, 16);
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
      }),
      forms[i].replace(/(?:%[0-9a-f]{2})+/gi, function (m) {
        try { return decodeURIComponent(m); } catch (e) { return m; }
      })
    ];
    for (var j = 0; j < next.length; j++) if (forms.indexOf(next[j]) === -1) forms.push(next[j]);
  }
  return forms;
}

/** An address holding a sign-in, a secret parameter or a long opaque token. */
function addressIsUnsafe(address) {
  if (/^\s*(?:data|blob):/i.test(address)) return true;
  if (/^\s*(?:[a-z][a-z0-9+.-]*:)?\/\/[^\/?#]*@/i.test(address)) return true;
  var params = address.split(/[?&#;]/).slice(1);
  for (var i = 0; i < params.length; i++) {
    var eq = params[i].indexOf('=');
    if (eq > 0 && isSensitiveParamKey(params[i].slice(0, eq))) return true;
  }
  // maskUrlPath's rule for path segments, and the same for query and fragment values.
  var rest = address.replace(/^\s*(?:[a-z][a-z0-9+.-]*:)?\/\/[^\/?#]*/i, '');
  var path = rest.split(/[?#]/)[0];
  return path.split('/').concat(rest.slice(path.length).split(/[\/?&#;=]/)).some(isOpaqueToken);
}

function isOpaqueToken(part) {
  return part.length >= 20 && !UUID_RE.test(part) && /^[A-Za-z0-9._~+=-]+$/.test(part) && /\d/.test(part) && /[A-Za-z]/.test(part);
}

/** "?token=" or "#access_token=" anywhere in the text (link text that is an address). */
function hasSecretParam(text) {
  var re = /[?&]([^=&#?\s"'<>]+)=|#([\w.~%+-]+)=/g;
  var m;
  while ((m = re.exec(text))) if (isSensitiveParamKey(m[1] || m[2])) return true;
  return false;
}

function addressesIn(text) {
  var out = [];
  var m;
  ADDRESS_ATTR_RE.lastIndex = 0;
  while ((m = ADDRESS_ATTR_RE.exec(text))) out.push(m[2]);
  ABSOLUTE_URL_RE.lastIndex = 0;
  while ((m = ABSOLUTE_URL_RE.exec(text))) if (!/^\/\/[\w-]+\[/.test(m[1])) out.push(m[1]); // not an XPath
  return out;
}

function isUnsafeText(text, mask) {
  return decodedForms(text).some(function (form) {
    if (typeof mask === 'function') {
      try { if (mask(form) !== form) return true; } catch (e) { return true; }
    }
    return EMAIL_RE.test(form) || hasSecretParam(form) || addressesIn(form).some(addressIsUnsafe);
  });
}

function isShadowRoot(node) {
  return !!node && typeof ShadowRoot !== 'undefined' && node instanceof ShadowRoot;
}

class LocatorChecker {
  /**
   * @param {Object} [selectorEngine] - window.SelectorEngine instance; its
   *   generated-id and generated-class rules are reused.
   */
  constructor(selectorEngine) {
    this.engine = selectorEngine || null;
    this.budgetMs = 8;
  }

  // ==================== Public API ====================

  /**
   * Build and check locators for one element.
   * @param {Element} element
   * @param {Object} [opts]
   * @param {string} [opts.checkedAt] - 'click', 'press', 'key', 'change', 'submit', 'drag', 'rightclick'
   * @param {boolean} [opts.sensitive] - the field holds a secret: attribute locators only
   * @param {Function} [opts.mask] - privacy mask; text a mask would change is not used
   * @param {Object} [opts.frame] - { locator, note } of the frame this document is in
   * @param {number} [opts.budgetMs]
   * @returns {Object|null} the step.locators object
   */
  collect(element, opts) {
    opts = opts || {};
    if (!element || element.nodeType !== 1) return null;
    // Removed from the page: a lookup inside the detached piece would "match".
    if (isConnectedOf(element) === false) {
      return { v: 1, checkedAt: opts.checkedAt || 'click', status: 'none', confidence: 0, frame: null, shadow: [], seleniumContext: null, items: [], ms: 0 };
    }
    var started = nowMs();
    var budget = typeof opts.budgetMs === 'number' ? opts.budgetMs : this.budgetMs;
    var root = element.getRootNode ? element.getRootNode() : element.ownerDocument;
    var inShadow = isShadowRoot(root);
    var ctx = {
      element: element,
      root: root,
      inShadow: inShadow,
      doc: element.ownerDocument || document,
      sensitive: !!opts.sensitive,
      mask: typeof opts.mask === 'function' ? opts.mask : null,
      framePathMissing: !!(opts.frame && !opts.frame.locator),
      hostCache: typeof Map !== 'undefined' ? new Map() : null
    };
    // Shadow hosts first: Playwright's form of each locator is checked
    // inside the last host, so the chain must be known before the checks.
    var shadowHosts = [];
    if (inShadow) {
      var chain = this._shadowHostChain(ctx, element);
      shadowHosts = chain.selectors;
      ctx.lastHost = chain.lastHost;
      ctx.chainOk = chain.ok;
    }

    // A field that holds a secret keeps only attribute locators (test id, ID,
    // name): none that is built from page text or position.
    var builders = ctx.sensitive
      ? [this._testIdCandidates, this._idCandidates, this._nameCandidates]
      : [
        this._testIdCandidates, this._idCandidates, this._nameCandidates,
        this._ariaCandidates, this._placeholderCandidates, this._linkTextCandidates,
        this._textCandidates, this._attrCandidates, this._classCandidates,
        this._scopedCandidates, this._anchoredCandidates, this._positionalCandidates
      ];

    var checked = [];
    var seen = {};
    var budgetHit = false;
    for (var b = 0; b < builders.length; b++) {
      // The positional fallback always runs so there is something to report.
      var last = !ctx.sensitive && b === builders.length - 1;
      if (!last && nowMs() - started > budget) { budgetHit = true; continue; }
      var cands;
      try { cands = builders[b].call(this, ctx) || []; } catch (e) { cands = []; }
      for (var c = 0; c < cands.length; c++) {
        var cand = cands[c];
        if (!last && nowMs() - started > budget) { budgetHit = true; break; }
        var key = cand.type + '\u0000' + cand.value;
        if (seen[key] || !cand.value || cand.value.length > LOCATOR_MAX_VALUE) continue;
        seen[key] = true;
        if (!this._passesMask(ctx, cand)) continue;
        this._check(ctx, cand);
        checked.push(cand);
      }
      // Two strong, unique locators are plenty; skip the slower kinds.
      if (this._strongCount(checked) >= 3 && b >= 2) break;
    }

    var frame = opts.frame || null;
    var items = this._rank(ctx, checked, shadowHosts, frame);
    var best = items[0];
    var out = {
      v: 1,
      checkedAt: opts.checkedAt || 'click',
      status: best ? best.status : 'none',
      confidence: best ? best.confidence : 0,
      frame: frame && frame.locator ? frame.locator : null,
      shadow: shadowHosts,
      seleniumContext: this._seleniumContext(frame, shadowHosts),
      items: items
    };
    if (frame && frame.note) out.frameNote = frame.note;
    if (budgetHit) out.budgetHit = true;
    out.ms = Math.round((nowMs() - started) * 10) / 10;
    return out;
  }

  /**
   * The best unique CSS locator for an <iframe> in this document, for the
   * frame chain of steps recorded inside it.
   * @param {HTMLIFrameElement} frameEl
   * @param {Function} [mask] - privacy mask; an attribute it would change is skipped
   * @returns {string|null}
   */
  frameLocator(frameEl, mask) {
    if (!frameEl) return null;
    var tag = tagOf(frameEl);
    var root = frameEl.getRootNode ? frameEl.getRootNode() : document;
    var tries = [];
    var self = this;
    if (frameEl.id && !this._isGeneratedId(frameEl.id)) tries.push(tag + '#' + cssEscape(frameEl.id));
    ['name', 'title', 'aria-label'].forEach(function (a) {
      var v = frameEl.getAttribute(a);
      if (v && !(a === 'name' && self._isGeneratedId(v))) tries.push(tag + '[' + a + '=' + cssAttrValue(v) + ']');
    });
    var src = frameEl.getAttribute('src');
    if (src && src.length < 300) tries.push(tag + '[src=' + cssAttrValue(src) + ']');
    for (var i = 0; i < tries.length; i++) {
      if (isUnsafeText(tries[i], mask)) continue;
      try {
        var m = root.querySelectorAll(tries[i]);
        if (m.length === 1 && m[0] === frameEl) return tries[i];
      } catch (e) { /* try the next */ }
    }
    return this._cssPath(frameEl, root);
  }

  // ==================== Candidate builders ====================

  _testIdCandidates(ctx) {
    var out = [];
    var el = ctx.element;
    for (var i = 0; i < TEST_ID_ATTRS.length; i++) {
      var v = attrOf(el, TEST_ID_ATTRS[i]);
      if (v) {
        out.push(this._css('testid', '[' + TEST_ID_ATTRS[i] + '=' + cssAttrValue(v) + ']',
          this._isGeneratedId(v) ? ['generated-value'] : []));
      }
    }
    return out;
  }

  _idCandidates(ctx) {
    var id = idOf(ctx.element);
    if (!id) return [];
    var flags = this._isGeneratedId(id) ? ['generated-id'] : [];
    // Selenium's shadow roots take CSS only, so an ID there is written as CSS.
    if (ctx.inShadow) return [this._css('id', '#' + cssEscape(id), flags)];
    return [{ kind: 'id', type: 'ID', value: id, check: { css: '#' + cssEscape(id) }, flags: flags }];
  }

  _nameCandidates(ctx) {
    var el = ctx.element;
    var name = attrOf(el, 'name');
    if (!name || ['input', 'select', 'textarea', 'button', 'form', 'iframe'].indexOf(tagOf(el)) === -1) return [];
    var flags = this._isGeneratedId(name) ? ['generated-value'] : [];
    var css = '[name=' + cssAttrValue(name) + ']';
    if (ctx.inShadow) return [this._css('name', tagOf(el) + css, flags)];
    return [{ kind: 'name', type: 'Name', value: name, check: { css: css }, flags: flags }];
  }

  _ariaCandidates(ctx) {
    if (ctx.sensitive) return [];
    var v = attrOf(ctx.element, 'aria-label');
    if (!v || v.length > 80) return [];
    return [this._css('aria', tagOf(ctx.element) + '[aria-label=' + cssAttrValue(v) + ']', this._textFlags(v), v)];
  }

  _placeholderCandidates(ctx) {
    if (ctx.sensitive) return [];
    var el = ctx.element;
    var tag = tagOf(el);
    var v = attrOf(el, 'placeholder');
    if (!v || (tag !== 'input' && tag !== 'textarea') || v.length > 80) return [];
    return [this._css('placeholder', tag + '[placeholder=' + cssAttrValue(v) + ']', this._textFlags(v), v)];
  }

  _linkTextCandidates(ctx) {
    var el = ctx.element;
    if (ctx.sensitive || ctx.inShadow || tagOf(el) !== 'a' || !el.hasAttribute('href')) return [];
    var text = renderedText(el);
    if (!text || text.length > 60 || /[\r\n]/.test(text)) return [];
    // Playwright's form is getByRole('link', { name }), which matches the
    // accessible name. Offer Link text only where that name is this same
    // text: no aria-label(ledby), no image alt, no CSS text-transform.
    if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.querySelector('img[alt], [aria-label]')) return [];
    if (text !== normalizeText(text) || normalizeText(textContentOf(el)) !== text) return [];
    // Playwright has no link-text lookup, and getByRole's accessible name
    // differed from WebDriver's link text on live pages (W3Schools, Amazon).
    // Its form is the equivalent XPath, and both lookups must hold.
    var xp = '//a[normalize-space(.)=' + xpathLiteral(xpathSpace(textContentOf(el))) + ']';
    return [{ kind: 'linktext', type: 'Link text', value: text, check: { linkText: text, pwXPath: xp },
      flags: this._textFlags(text), text: text }];
  }

  _textCandidates(ctx) {
    var el = ctx.element;
    var tag = tagOf(el);
    if (ctx.sensitive || ctx.inShadow || isEditorText(el) || TEXT_TAGS.indexOf(tag) === -1) return [];
    var text = xpathSpace(textContentOf(el));
    if (!text || text.length > 60) return [];
    var xp = '//' + tag + '[normalize-space(.)=' + xpathLiteral(text) + ']';
    return [{ kind: 'text', type: 'XPath', value: xp, check: { xpath: xp }, flags: this._textFlags(text), text: text }];
  }

  _attrCandidates(ctx) {
    var el = ctx.element;
    var tag = tagOf(el);
    var out = [];
    var type = attrOf(el, 'type');
    var role = attrOf(el, 'role');
    if (tag === 'input' && type && attrOf(el, 'name')) {
      out.push(this._css('attr', 'input[type=' + cssAttrValue(type) + '][name=' + cssAttrValue(attrOf(el, 'name')) + ']', []));
    }
    if (role && attrOf(el, 'title') && !ctx.sensitive) {
      var t = attrOf(el, 'title');
      out.push(this._css('attr', tag + '[role=' + cssAttrValue(role) + '][title=' + cssAttrValue(t) + ']', this._textFlags(t), t));
    }
    if (tag === 'a') {
      var href = attrOf(el, 'href');
      if (href && href.length < 150 && href.charAt(0) !== '#' && !/^javascript:/i.test(href)) {
        out.push(this._css('attr', 'a[href=' + cssAttrValue(href) + ']', /\d{4,}|[?&]/.test(href) ? ['dynamic-value'] : [], href));
      }
    }
    return out;
  }

  _classCandidates(ctx) {
    var el = ctx.element;
    var tag = tagOf(el);
    var classes = this._stableClasses(el);
    if (!classes.length) return [];
    var out = [];
    for (var i = 0; i < classes.length && i < 4; i++) {
      out.push(this._css('class', tag + '.' + cssEscape(classes[i]), []));
    }
    if (classes.length > 1) {
      out.push(this._css('class', tag + '.' + classes.slice(0, 3).map(cssEscape).join('.'), []));
    }
    return out;
  }

  /**
   * Text that repeats (two "Add to cart" buttons) scoped by the nearest
   * container with a heading: //div[h3[normalize-space(.)="Boots"]]//button[...].
   */
  _scopedCandidates(ctx) {
    var el = ctx.element;
    if (ctx.sensitive || ctx.inShadow || isEditorText(el)) return []; // typed text is no locator
    var tag = tagOf(el);
    var text = xpathSpace(textContentOf(el));
    // Only needed when the text alone matches more than this element.
    if (ctx.textUnique || TEXT_TAGS.indexOf(tag) === -1 || !text || text.length > 60) return [];
    var container = parentElementOf(el);
    for (var depth = 0; container && depth < 5; depth++, container = parentElementOf(container)) {
      if (container === ctx.doc.body) break;
      // The container must have exactly one heading, or the heading says
      // nothing about this element (a <main> full of product cards).
      var headings = container.querySelectorAll('h1, h2, h3, h4, h5, h6, legend, [role="heading"]');
      if (headings.length > 1) break;
      var heading = headings[0];
      if (!heading || heading === el || heading.contains(el) || isEditorText(heading)) continue;
      var htext = xpathSpace(heading.textContent);
      if (!htext || htext.length > 60) continue;
      var htag = tagOf(heading);
      var hpred = htag + '[normalize-space(.)=' + xpathLiteral(htext) + ']';
      var direct = parentElementOf(heading) === container;
      var xp = '//' + tagOf(container) + '[' + (direct ? '' : './/') + hpred + ']//' + tag +
        '[normalize-space(.)=' + xpathLiteral(text) + ']';
      var flags = this._textFlags(htext + ' ' + text);
      return [{ kind: 'scoped', type: 'XPath', value: xp, check: { xpath: xp }, flags: flags, text: htext + ' ' + text }];
    }
    return [];
  }

  _anchoredCandidates(ctx) {
    var el = ctx.element;
    var anchor = parentElementOf(el);
    var depth = 0;
    while (anchor && depth < 5) {
      var anchorSel = this._anchorSelector(anchor, ctx.mask);
      if (anchorSel) {
        var path = this._childPath(anchor, el);
        if (!path) return [];
        var flags = path.indexOf(':nth-of-type(') !== -1 ? ['positional'] : [];
        return [this._css('anchored', anchorSel + ' ' + path, flags)];
      }
      anchor = parentElementOf(anchor);
      depth++;
    }
    return [];
  }

  _positionalCandidates(ctx) {
    if (ctx.inShadow) {
      return [this._css('positional', this._cssPath(ctx.element, ctx.root), ['positional'])];
    }
    var xp = this._absoluteXPath(ctx.element);
    return xp ? [{ kind: 'positional', type: 'XPath', value: xp, check: { xpath: xp }, flags: ['positional'] }] : [];
  }

  // ==================== Checks and ranking ====================

  _css(kind, selector, flags, text) {
    var c = { kind: kind, type: 'CSS', value: selector, check: { css: selector }, flags: flags || [] };
    if (text) c.text = text;
    return c;
  }

  /** Text holding a secret, or that a privacy mask would change, is page data, not a locator. */
  _passesMask(ctx, cand) {
    return !isUnsafeText(cand.value, ctx.mask) && !(cand.text && isUnsafeText(cand.text, ctx.mask));
  }

  _isUnsafeText(text, mask) {
    return isUnsafeText(text, mask);
  }

  /** Elements with an open shadow root in node's own tree (not crossing into shadows). */
  _hostsUnder(ctx, node) {
    if (ctx.hostCache && ctx.hostCache.has(node)) return ctx.hostCache.get(node);
    var out = [];
    var all = node.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) if (all[i].shadowRoot) out.push(all[i]);
    if (ctx.hostCache) ctx.hostCache.set(node, out);
    return out;
  }

  /** querySelectorAll that also searches every open shadow root below node. */
  _deepAll(ctx, node, css, out) {
    var found = node.querySelectorAll(css);
    for (var i = 0; i < found.length; i++) out.push(found[i]);
    var hosts = this._hostsUnder(ctx, node);
    for (var j = 0; j < hosts.length; j++) this._deepAll(ctx, hosts[j].shadowRoot, css, out);
    return out;
  }

  /**
   * Playwright's CSS engine pierces open shadow roots: page.locator(css)
   * searches the whole page, and host.locator(css) searches the host's
   * children and its shadow tree. Matches in that scope, for the strict
   * one-element rule Playwright applies.
   */
  _playwrightMatches(ctx, css, scopeHost) {
    var out = [];
    if (scopeHost) {
      this._deepAll(ctx, scopeHost, css, out);
      if (scopeHost.shadowRoot) this._deepAll(ctx, scopeHost.shadowRoot, css, out);
      return out;
    }
    return this._deepAll(ctx, ctx.doc, css, out);
  }

  _pageHasShadow(ctx) {
    if (ctx.pageHasShadow === undefined) ctx.pageHasShadow = this._hostsUnder(ctx, ctx.doc).length > 0;
    return ctx.pageHasShadow;
  }

  _check(ctx, cand) {
    var matches = 0;
    var same = false;
    try {
      if (cand.check.css) {
        var found = ctx.root.querySelectorAll(cand.check.css);
        matches = found.length;
        same = matches === 1 && found[0] === ctx.element;
      } else if (cand.check.xpath) {
        var res = ctx.doc.evaluate(cand.check.xpath, ctx.doc, null, 7 /* ORDERED_NODE_SNAPSHOT_TYPE */, null);
        matches = res.snapshotLength;
        same = matches === 1 && res.snapshotItem(0) === ctx.element;
      } else if (cand.check.linkText) {
        // WebDriver matches every <a>, with or without href.
        var links = ctx.root.querySelectorAll('a');
        var hit = null;
        for (var i = 0; i < links.length; i++) {
          if (renderedText(links[i]) === cand.check.linkText) { matches++; hit = links[i]; }
        }
        same = matches === 1 && hit === ctx.element;
        if (same && cand.check.pwXPath) {
          var px = ctx.doc.evaluate(cand.check.pwXPath, ctx.doc, null, 7, null);
          if (!(px.snapshotLength === 1 && px.snapshotItem(0) === ctx.element)) {
            same = false;
            matches = Math.max(matches, px.snapshotLength);
            cand.flags.push('playwright-not-unique');
          }
        }
      }
    } catch (e) {
      matches = 0;
      same = false;
    }
    // Selenium's lookup is checked above; Playwright's can see more.
    if (same && (ctx.inShadow || this._pageHasShadow(ctx))) {
      try {
        var pw = null;
        if (cand.check.css) {
          pw = this._playwrightMatches(ctx, cand.check.css, ctx.inShadow ? ctx.lastHost : null);
        }
        if (pw && !(pw.length === 1 && pw[0] === ctx.element)) {
          same = false;
          matches = Math.max(matches, pw.length);
          cand.flags.push('playwright-not-unique');
        }
      } catch (e) { /* keep the Selenium result */ }
    }
    if (same && ctx.inShadow && ctx.chainOk === false && cand.flags.indexOf('host-chain-positional') === -1) {
      cand.flags.push('host-chain-positional');
    }
    cand.matches = matches;
    cand.same = same;
    if (cand.kind === 'text' && same) ctx.textUnique = true;
  }

  _strongCount(list) {
    var n = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].same && !list[i].flags.length && KIND_SCORES[list[i].kind] >= 85) n++;
    }
    return n;
  }

  _confidence(ctx, cand) {
    var score = KIND_SCORES[cand.kind] || 50;
    var flags = cand.flags;
    for (var i = 0; i < flags.length; i++) {
      var f = flags[i];
      if (f === 'generated-id' || f === 'generated-value') score -= 40;
      else if (f === 'positional') score -= (cand.kind === 'positional' ? 0 : 20);
      else if (f === 'has-digits' || f === 'dynamic-value') score -= 20;
      else if (f === 'long') score -= 10;
      else if (f === 'host-chain-positional') score -= 30;
    }
    if (cand.value.length > 100 && flags.indexOf('long') === -1) {
      flags.push('long');
      score -= 10;
    }
    if (ctx.actionFlags) {
      for (var j = 0; j < ctx.actionFlags.length; j++) {
        if (flags.indexOf(ctx.actionFlags[j]) === -1) flags.push(ctx.actionFlags[j]);
        score -= 10;
      }
    }
    if (ctx.framePathMissing) {
      if (flags.indexOf('frame-path-missing') === -1) flags.push('frame-path-missing');
      score = Math.min(score, FRAME_PATH_MISSING_MAX);
    }
    if (!cand.same) {
      if (flags.indexOf('not-unique') === -1) flags.push(cand.matches > 1 ? 'not-unique' : 'no-match');
      score = Math.min(score, cand.matches > 1 ? 20 : 0);
    }
    return Math.max(0, Math.min(99, Math.round(score)));
  }

  _rank(ctx, checked, shadowHosts, frame) {
    ctx.actionFlags = this._actionFlags(ctx.element);
    var self = this;
    var scored = checked.map(function (cand) {
      return { cand: cand, confidence: self._confidence(ctx, cand) };
    });
    var unique = scored.filter(function (s) { return s.cand.same; });
    // Matching several elements is kept only when nothing unique was found,
    // so the step still says what came closest.
    var pool = unique.length ? unique : scored.filter(function (s) { return s.cand.matches > 1; }).slice(0, 2);
    pool.sort(function (a, b) { return b.confidence - a.confidence; });
    return pool.slice(0, LOCATOR_MAX_ITEMS).map(function (s) {
      var c = s.cand;
      return {
        type: c.type,
        value: c.value,
        confidence: s.confidence,
        status: s.confidence >= LOCATOR_VERIFIED_AT ? 'verified' : 'weak',
        matches: c.matches,
        flags: c.flags.slice(0, 8),
        selenium: self._seleniumBy(c),
        playwright: self._playwright(c, shadowHosts, frame)
      };
    });
  }

  _actionFlags(el) {
    var flags = [];
    try {
      if (el.disabled === true || attrOf(el, 'aria-disabled') === 'true') flags.push('disabled');
      var view = el.ownerDocument && el.ownerDocument.defaultView;
      if (view && view.getComputedStyle) {
        var st = view.getComputedStyle(el);
        if (st && (st.display === 'none' || st.visibility === 'hidden')) flags.push('hidden');
      }
    } catch (e) { /* no flags */ }
    return flags;
  }

  // ==================== Snippets ====================

  _seleniumBy(c) {
    switch (c.type) {
      case 'ID': return 'By.id(' + javaString(c.value) + ')';
      case 'Name': return 'By.name(' + javaString(c.value) + ')';
      case 'XPath': return 'By.xpath(' + javaString(c.value) + ')';
      case 'Link text': return 'By.linkText(' + javaString(c.value) + ')';
      default: return 'By.cssSelector(' + javaString(c.value) + ')';
    }
  }

  _playwrightSelector(c) {
    switch (c.type) {
      case 'ID': return '#' + cssEscape(c.value);
      case 'Name': return '[name=' + cssAttrValue(c.value) + ']';
      case 'XPath': return 'xpath=' + c.value;
      default: return c.value;
    }
  }

  _playwright(c, shadowHosts, frame) {
    var base = 'page';
    if (frame && frame.locator) base += '.frameLocator(' + jsString(frame.locator) + ')';
    if (c.type === 'Link text') {
      return base + '.locator(' + jsString('xpath=' + c.check.pwXPath) + ')';
    }
    // Playwright's CSS engine pierces open shadow roots, but chaining from
    // each host keeps a value that is unique only inside its root correct.
    var chain = '';
    for (var i = 0; i < shadowHosts.length; i++) chain += '.locator(' + jsString(shadowHosts[i]) + ')';
    return base + chain + '.locator(' + jsString(this._playwrightSelector(c)) + ')';
  }

  _seleniumContext(frame, shadowHosts) {
    var parts = [];
    if (frame && frame.locator) {
      parts.push('driver.switchTo().frame(driver.findElement(By.cssSelector(' + javaString(frame.locator) + ')))');
    }
    if (shadowHosts.length) {
      var s = 'driver';
      for (var i = 0; i < shadowHosts.length; i++) {
        s += '.findElement(By.cssSelector(' + javaString(shadowHosts[i]) + ')).getShadowRoot()';
      }
      parts.push(s);
    }
    return parts.length ? parts.join(';\n') : null;
  }

  // ==================== Helpers ====================

  _isGeneratedId(value) {
    var v = String(value);
    if (this._isReactUseId(v)) return true;
    // Seen on live pages, and kept here so the recorder's own selector
    // engine (and so recording with the setting off) is unchanged:
    // Amazon a-autoid-2, jQuery UI ui-id-3, GWT gwt-uid-7, JSF j_id12,
    // ExtJS ext-gen123, YUI yui_3_..., and random per-load suffixes such
    // as btn-k3j9x2 (letters and digits mixed, 5+ characters).
    if (/autoid|auto-id|^ui-id-\d+$|^gwt-uid-\d+$|^j_id|^ext-(?:gen|comp)\d+|^yui_|^uid[-_]?\d+$|^id\d{3,}$/i.test(v)) return true;
    // A random tail mixes letters and digits inside it (h1dqtf, 3c10rx),
    // unlike a word followed by a number (item123).
    var tail = v.split(/[-_:]/).pop();
    if (tail && tail.length >= 5 && tail.length <= 16 && /^[a-z0-9]+$/i.test(tail) &&
        /\d/.test(tail) && /[a-z]/i.test(tail) && !/^[a-z]+\d+$/i.test(tail) && !/^\d+[a-z]+$/i.test(tail) &&
        (/[a-z]\d+[a-z]/i.test(tail) || /\d[a-z]+\d/i.test(tail)) && !this._isWordsWithNumber(tail)) return true;
    // Not detected: a random tail of letters only (btn-jzirwf). It can't be
    // told from a word or an abbreviation reliably; see DEVELOPER_GUIDE.md.
    if (this.engine && typeof this.engine._isGeneratedId === 'function') {
      try { return this.engine._isGeneratedId(v); } catch (e) { /* fall through */ }
    }
    return /^[a-f0-9]{12,}$/i.test(value) || /:r[a-z0-9]+:/.test(value) || /[-_][a-f0-9]{8,}$/i.test(value) || /^\d{4,}$/.test(value);
  }

  /**
   * React's useId, alone or inside a longer id. React 18 :r1a: and :R2em6:
   * (with H1 for a second hook), 19.0 «r1a», 19.1+ _r_1a_ and _R_2em6_. The
   * part after r/R is base 32 (0-9a-v). An identifierPrefix goes inside the
   * marks, so an id wrapped in them is generated whatever it starts with.
   */
  _isReactUseId(v) {
    return /:(?:r[0-9a-v]{1,4}|R[0-9a-v]*(?:H[0-9a-v]+)?):/.test(v) || /^:[^:\s]+:$/.test(v) || /«[^»]*»/.test(v) ||
      /(?:^|[^A-Za-z0-9])_[rR]_[0-9a-v]+(?:H[0-9a-v]+)?_(?![A-Za-z0-9])/.test(v) ||
      /(?:_|^_[\w-]*)[rR]_[0-9a-v]+(?:H[0-9a-v]+)?_$/.test(v);
  }

  /** Words around a number (oauth2client, sha256sum, step2of3), not a random mix (h1dqtf). */
  _isWordsWithNumber(tail) {
    var words = tail.split(/\d+/).filter(Boolean);
    var numbers = tail.match(/\d+/g) || [];
    if (!/^[a-z]/i.test(tail) || words.some(function (w) { return w.length < 2; })) return false;
    if (numbers.length <= 2 && words.some(function (w) { return w.length >= 4 && /[aeiouy]/i.test(w) && !/[^aeiouy]{5}/i.test(w); }) &&
        this._readsAsWords(words)) return true;
    return numbers.length === 1 && words[0].length >= 3 && /^(?:16|32|64|128|256|384|512|1024|2048)$/.test(numbers[0]);
  }

  /**
   * Whether the letters between an id's numbers are words. Every pair of
   * letters that words use counts for it, every other pair, an unknown
   * two-letter piece and a start no word has count against it.
   */
  _readsAsWords(parts) {
    var score = 0;
    parts.forEach(function (part) {
      // ClientId is two words, IPv and HTML are one.
      var words = ID_SHORT_WORDS.has(part.toLowerCase()) ? [part]
        : part.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').split(' ');
      words.forEach(function (word) {
        var w = word.toLowerCase();
        if (ID_SHORT_WORDS.has(w)) { score += w.length > 2 ? 3 : 0; return; }
        if (w.length < 3 || !ID_WORD_START_RE.test(w) || !/[aeiouy]/.test(w)) score -= 3;
        for (var i = 1; w.length > 2 && i < w.length; i++) score += (ID_LETTER_PAIRS[w[i - 1]].indexOf(w[i]) === -1 ? -2 : 1);
      });
    });
    return score >= 3;
  }

  _isGeneratedClass(cls) {
    if (this.engine && typeof this.engine._isGeneratedClass === 'function') {
      try { return this.engine._isGeneratedClass(cls); } catch (e) { /* fall through */ }
    }
    return /^(_|css-|sc-|jss\d|emotion-)/.test(cls);
  }

  _textFlags(text) {
    return /\d/.test(text) ? ['has-digits'] : [];
  }

  _stableClasses(el) {
    var raw = attrOf(el, 'class') || '';
    var self = this;
    return raw.trim().split(/\s+/).filter(function (c) {
      return c && c.length < 50 && !STATE_CLASS_RE.test(c) && !self._isGeneratedClass(c) && !/\d{3,}/.test(c);
    });
  }

  _anchorSelector(node, mask) {
    for (var i = 0; i < TEST_ID_ATTRS.length; i++) {
      var v = attrOf(node, TEST_ID_ATTRS[i]);
      if (v && !this._isGeneratedId(v) && !isUnsafeText(v, mask)) return '[' + TEST_ID_ATTRS[i] + '=' + cssAttrValue(v) + ']';
    }
    var id = idOf(node);
    if (id && !this._isGeneratedId(id) && !isUnsafeText(id, mask)) return '#' + cssEscape(id);
    return null;
  }

  /** "form > div:nth-of-type(2) > button" from ancestor (exclusive) to target. */
  _childPath(ancestor, target) {
    var parts = [];
    var cur = target;
    while (cur && cur !== ancestor) {
      var parent = parentElementOf(cur);
      if (!parent) return null;
      parts.unshift(this._nthOfType(cur, parent));
      cur = parent;
    }
    return cur === ancestor ? parts.join(' > ') : null;
  }

  /** A positional CSS path from the root (document or shadow root). */
  _cssPath(el, root) {
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1) {
      var parent = parentElementOf(cur);
      if (!parent) {
        var top = parentNodeOf(cur);
        parts.unshift(isShadowRoot(top) ? this._nthOfType(cur, top) : tagOf(cur));
        break;
      }
      parts.unshift(this._nthOfType(cur, parent));
      cur = parent;
    }
    return parts.join(' > ');
  }

  /** Place of el among parent's children with its tag: { index, count }. */
  _place(el, parent) {
    var tag = tagOf(el);
    var kids = childrenOf(parent);
    var count = 0;
    var index = 0;
    for (var i = 0; i < kids.length; i++) {
      if (tagOf(kids[i]) === tag) {
        count++;
        if (kids[i] === el) index = count;
      }
    }
    return { index: index, count: count };
  }

  _nthOfType(el, parent) {
    var p = this._place(el, parent);
    return p.count > 1 ? tagOf(el) + ':nth-of-type(' + p.index + ')' : tagOf(el);
  }

  _absoluteXPath(el) {
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1) {
      var tag = tagOf(cur);
      var parent = parentNodeOf(cur);
      if (!parent || parent.nodeType !== 1) {
        parts.unshift(tag);
        break;
      }
      var place = this._place(cur, parent);
      parts.unshift(place.count > 1 ? tag + '[' + place.index + ']' : tag);
      cur = parent;
    }
    // SVG children need local-name() in XPath on an HTML page.
    if (parts.some(function (p) { return /^(svg|path|g|use|circle|rect)(?:\[|$)/.test(p); })) return null;
    return '/' + parts.join('/');
  }

  /**
   * CSS locators of each shadow host from the outermost in. Each one must be
   * unique in its own root (Selenium: findElement then getShadowRoot) and in
   * Playwright's pierced scope (page, then the previous host). ok is false
   * when a host could only be located by position.
   */
  _shadowHostChain(ctx, el) {
    var hosts = [];
    var root = el.getRootNode();
    while (isShadowRoot(root)) {
      hosts.unshift(root.host);
      root = root.host.getRootNode();
    }
    var self = this;
    var ok = true;
    var selectors = hosts.map(function (host, idx) {
      var r = host.getRootNode();
      var scope = idx === 0 ? null : hosts[idx - 1];
      var tag = tagOf(host);
      var tries = [];
      var tid = self._anchorSelector(host, ctx.mask);
      if (tid) tries.push(tag + tid);
      ['name', 'role', 'aria-label', 'title', 'type'].forEach(function (a) {
        var v = attrOf(host, a);
        if (v && v.length < 80) tries.push(tag + '[' + a + '=' + cssAttrValue(v) + ']');
      });
      var classes = self._stableClasses(host);
      for (var c = 0; c < classes.length && c < 3; c++) tries.push(tag + '.' + cssEscape(classes[c]));
      tries.push(tag);
      for (var i = 0; i < tries.length; i++) {
        if (isUnsafeText(tries[i], ctx.mask)) continue;
        try {
          var m = r.querySelectorAll(tries[i]);
          if (m.length !== 1 || m[0] !== host) continue;
          var pw = self._playwrightMatches(ctx, tries[i], scope);
          if (pw.length === 1 && pw[0] === host) return tries[i];
        } catch (e) { /* next */ }
      }
      ok = false;
      return self._cssPath(host, r);
    });
    return { selectors: selectors, lastHost: hosts[hosts.length - 1] || null, ok: ok };
  }
}

if (typeof window !== 'undefined') {
  window.LocatorChecker = LocatorChecker;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { LocatorChecker };
}

} // end re-injection guard
