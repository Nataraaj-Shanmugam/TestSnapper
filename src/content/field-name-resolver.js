/**
 * Field Name Resolver - Smart, prioritized field name extraction
 * with Shadow DOM penetration, form group awareness, proximity scoring,
 * and cross-frame label resolution.
 *
 * Strategies (in priority order):
 *   1. Explicit Label (label[for], parent label, sibling, adjacent)
 *   2. ARIA Attributes (aria-label, aria-labelledby, aria-describedby)
 *   3. Placeholder text
 *   4. Form Group (fieldset/legend, role="group", framework form groups)
 *   5. Meaningful Attributes (name, id — skip auto-generated)
 *   6. Button Context (text, aria-label, SVG title, img alt, icon class)
 *   7. Proximity Text (spatial distance scoring via getBoundingClientRect)
 *   8. Shadow DOM Labels (walk shadow boundaries for labels)
 *   9. Frame Context (cross-frame label via cached message passing)
 */

/* global CSS */

// Use var for top-level to avoid SyntaxError on content-script re-injection
var FieldNameResolver = (function () {
  'use strict';

  // ── Generic name blocklist ─────────────────────────────────────────
  // Q-7: 'email', 'password', 'tel', 'url', 'search', 'number', 'date' and
  // 'time' used to be here. They are input *type* names, but they are also
  // perfectly good field names — "Type into Email" is what a reader wants —
  // and rejecting them sent a plain name="email" field down to the proximity
  // strategy, which returns nearby page text (often the site's brand name).
  // Only names that tell a reader nothing remain.
  var GENERIC_NAMES = new Set([
    'text',
    'button', 'submit', 'reset', 'input', 'field', 'div', 'span',
    'form', 'select', 'textarea', 'checkbox', 'radio',
    'hidden', 'file', 'image', 'range', 'color',
    'click here', 'enter', 'type here', 'unknown field',
    'click', 'type', 'option', 'label', 'a', 'li', 'td', 'th',
    'section', 'article', 'main', 'header', 'footer', 'nav'
  ]);

  // ── Auto-generated ID patterns (from selector.js) ─────────────────
  var GENERATED_ID_PATTERNS = [
    /^ember\d+/i,
    /^react-/i,
    /^__next/i,
    /^mui-\d+/i,
    /^:[a-z0-9]+:$/i,           // React 18+ useId
    /^[a-f0-9]{8,}$/i,          // hex hashes
    /^\d+$/,                     // pure numbers
    /^ng-/i,                     // Angular
    /^v-/i,                      // Vue
    /^svelte-/i,
    /^radix-/i,
    /^headlessui-/i,
    /^downshift-/i,
    /^rc_/i,                     // Ant Design
    /^ext-comp-\d+/i             // ExtJS
  ];

  // ── Meaningful prefix allowlist (overrides generated detection) ────
  var MEANINGFUL_PREFIXES = [
    'header', 'nav', 'form', 'login', 'signup', 'register', 'search',
    'user', 'email', 'password', 'name', 'phone', 'address', 'btn',
    'submit', 'cancel', 'save', 'delete', 'edit', 'menu', 'sidebar',
    'modal', 'dialog', 'tab', 'panel', 'card', 'list', 'table',
    'filter', 'sort', 'page', 'content', 'main', 'footer', 'title',
    'description', 'comment', 'message', 'chat', 'notification'
  ];

  // A sibling label search stops at any of these: further back is another field.
  var CONTROL_SELECTOR = 'input, select, textarea, button';

  /**
   * Initialize the field name resolver
   * @constructor
   * @param {Object} [selectorEngine] - Optional reference to the SelectorEngine instance
   */
  function FieldNameResolver(selectorEngine) {
    this._selectorEngine = selectorEngine || null;
    this._cache = new WeakMap();
    this._nearby = new WeakSet(); // elements named after text that only stands near them
    this._cachedFrameLabel = null;
  }

  var BUTTON_INPUT_TYPES = ['submit', 'button', 'reset', 'image'];

  var KNOWN_ACRONYMS = [
    'SSN', 'IBAN', 'VAT', 'DOB', 'URL', 'ID', 'ZIP', 'EIN', 'PIN', 'CVV',
    'CVC', 'PO', 'NHS', 'TIN', 'ABN', 'GST', 'VIN', 'IMEI', 'ITIN', 'SIN',
    'BSB', 'NIF', 'API', 'OTP', 'IP', 'PAN', 'UPI', 'IFSC', 'SWIFT', 'BIC'
  ];

  /** The rich-text editor an element is or sits in (see selector.js, loaded first), else null. */
  function editorOf(element) {
    var editors = window.TestSnapperEditors;
    if (editors) return editors.host(element);
    return element.isContentEditable ? element : null;
  }

  /** T-53: inputs, selects and textareas that hold a value (not button-like inputs). */
  function isFormField(element) {
    var tag = element.tagName ? element.tagName.toLowerCase() : '';
    if (tag === 'select' || tag === 'textarea' || element.isContentEditable || editorOf(element) === element) return true;
    var role = element.getAttribute && element.getAttribute('role');
    if (role && /^(textbox|searchbox|combobox|spinbutton|slider|listbox)$/.test(role)) return true;
    if (tag !== 'input') return false;
    return BUTTON_INPUT_TYPES.indexOf((element.type || 'text').toLowerCase()) === -1;
  }

  /**
   * T-53: how a strategy's result should be cleaned. Only identifiers (name,
   * id) are rewritten into words; text the page author wrote is kept as
   * written, so "playwright-core" and "T-Shirt" are not turned into
   * "Playwright core" and "T Shirt".
   */
  function sourceKind(resolver, strategy, element) {
    if (strategy === resolver._fromMeaningfulAttributes) return 'identifier';
    if (strategy === resolver._fromButtonContext || strategy === resolver._fromElementText) return 'text';
    // The aria-label of a link or button stands in for its text ("playwright-core,
    // (Directory)" on GitHub); a field's aria-label is a label.
    if (strategy === resolver._fromAriaAttributes && !isFormField(element)) return 'text';
    return 'label';
  }

  /**
   * T-53: what a control says, as the author wrote it. innerText applies CSS
   * text-transform, so an uppercase-styled "Bespoke AI" read "BESPOKE AI" and
   * was then title-cased to "Bespoke Ai". When the source text differs only in
   * case, use the source; otherwise keep innerText (it drops hidden text).
   */
  function visibleText(element) {
    var editors = window.TestSnapperEditors;
    if (editors && editors.holdsSecret(element)) return editors.textOutside(element);
    var shown = (element.innerText || '').replace(/\s+/g, ' ').trim();
    var source = (element.textContent || '').replace(/\s+/g, ' ').trim();
    if (!shown) return source;
    return source && source.toLowerCase() === shown.toLowerCase() ? source : shown;
  }

  /**
   * T-53: a <label> tied to a different control (by `for` or by wrapping it)
   * is that control's name, not a neighbour's.
   */
  function belongsToAnotherControl(label, element) {
    if (!label) return false;
    if (label.control) return label.control !== element;
    return !!label.htmlFor;
  }

  // Strategies that take a name from text which isn't the element's own or a label.
  var NEARBY = [];

  /** Was the element named (by resolve) after text that only stands near it? */
  FieldNameResolver.prototype.isNearbyText = function (element) {
    return this._nearby.has(element);
  };

  /**
   * Main entry point. Returns a cleaned, meaningful field name or null.
   * Tries multiple strategies in priority order until one succeeds
   * @param {Element} element - Form element to resolve name for
   * @returns {string|null} Cleaned field name or null if not found
   */
  FieldNameResolver.prototype.resolve = function (element) {
    if (!element) return null;

    if (this._cache.has(element)) return this._cache.get(element);

    // A form field is named like assistive tech names it: aria-label /
    // aria-labelledby first (they override <label>), then its label,
    // placeholder and group, and only then its name/id. T-53: aria used to come
    // after the label strategy, whose sibling fallbacks then named an
    // aria-labelled field after the field before it.
    var strategies = [
      this._fromAriaAttributes,
      this._fromExplicitLabel,
      this._fromPlaceholder,
      this._fromFormGroup,
      this._fromMeaningfulAttributes,
      this._fromButtonContext,
      this._fromElementText,
      this._fromProximityText,
      this._fromShadowDOMLabels,
      this._fromFrameContext
    ];

    // T-46: a button or link is named by its aria-label, then its own text —
    // what a reader of the exported document will look for. T-53: the same
    // goes for <input type="submit" value="Go"> (was named from its id, "Nav
    // Search Submit Button") and for anything else clickable that is not a
    // form field (a heading with id="pay-title" read "Pay Title", not "Payment").
    if (!isFormField(element)) {
      strategies = [
        this._fromAriaAttributes,
        this._fromButtonContext,
        this._fromExplicitLabel,
        this._fromElementText,
        this._fromMeaningfulAttributes,
        this._fromFormGroup,
        this._fromProximityText,
        this._fromShadowDOMLabels,
        this._fromFrameContext
      ];
    }

    for (var i = 0; i < strategies.length; i++) {
      try {
        var name = strategies[i].call(this, element);
        var kind = sourceKind(this, strategies[i], element);
        // A control's own visible text is its name even when it is a common
        // word: a button that says "Submit" is called "Submit". The generic
        // list is for attribute values and guesses ("submit", "text", "field").
        var ok = kind === 'text'
          ? function (n) { return !!n && n.trim().length > 0 && n.length <= 200; }
          : this._isQualityName.bind(this);
        if (name && ok(name)) {
          var cleaned = this._cleanFieldName(name, kind);
          if (cleaned && ok(cleaned)) {
            this._cache.set(element, cleaned);
            if (NEARBY.indexOf(strategies[i]) !== -1) this._nearby.add(element);
            else this._nearby.delete(element);
            return cleaned;
          }
        }
      } catch (e) {
        // Continue to next strategy
      }
    }

    this._cache.set(element, null);
    return null;
  };

  /**
   * Name a form submission. Prefers the button that submitted it ("Sign in"),
   * then the form's own accessible name. Never falls back to the form's text,
   * which strings every label and button together ("Username Password Sign In").
   * @param {HTMLFormElement} form - The submitted form
   * @param {Element|null} [submitter] - SubmitEvent.submitter, if known
   * @returns {string} A field name; 'Form' when nothing better exists
   */
  FieldNameResolver.prototype.resolveForm = function (form, submitter) {
    if (submitter) {
      var byButton = this.resolve(submitter);
      if (byButton) return byButton;
    }
    if (!form) return 'Form';

    var name = form.getAttribute('name');
    var id = form.id;
    // T-53: author-written names are kept as written; only name/id are
    // rewritten into words.
    var candidates = [
      [this._fromAriaAttributes(form), 'label'],
      [form.getAttribute('title'), 'label'],
      [name && !this._isGenerated(name) ? name : null, 'identifier'],
      [id && !this._isGenerated(id) ? id : null, 'identifier']
    ];
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i][0];
      if (c && this._isQualityName(c)) {
        var cleaned = this._cleanFieldName(c, candidates[i][1]);
        if (cleaned && this._isQualityName(cleaned)) return cleaned;
      }
    }
    return 'Form';
  };

  /**
   * Clear the resolution cache (call on navigation or DOM mutation)
   */
  FieldNameResolver.prototype.clearCache = function () {
    this._cache = new WeakMap();
  };

  /**
   * Pre-fetch iframe label context (async, call at recording start)
   * @async
   */
  FieldNameResolver.prototype.initFrameContext = async function () {
    if (window === window.top) return;

    try {
      var response = await chrome.runtime.sendMessage({
        action: 'getFrameLabel',
        frameUrl: window.location.href
      });
      if (response && response.label) {
        this._cachedFrameLabel = response.label;
      }
      // 1.1.11: the frame's locator in the top page (or why there is none).
      if (response && (response.locator || response.note)) {
        this._cachedFrameLocator = { locator: response.locator || null, note: response.note || null };
      }
    } catch (e) {
      window.Logger?.debug('Frame context initialization note:', e);
    }
  };

  /**
   * Try to get label from explicit <label> element
   * Checks: label[for=id], label[for=name], parent label, sibling label, adjacent label
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Label text or null
   */
  FieldNameResolver.prototype._fromExplicitLabel = function (element) {
    // 1a. label[for=id]
    if (element.id) {
      var label = this._safeQuery('label[for="' + CSS.escape(element.id) + '"]');
      if (label) return this._extractLabelText(label);
    }

    // 1b. label[for=name] — some sites use name instead of id
    if (element.name) {
      var labelByName = this._safeQuery('label[for="' + CSS.escape(element.name) + '"]');
      if (labelByName) return this._extractLabelText(labelByName);
    }

    // 1c. Wrapping <label>
    var parentLabel = element.closest('label');
    if (parentLabel) return this._extractLabelText(parentLabel);

    // 1d. Previous sibling label — T-53: one that isn't another field's label.
    // Stop at the first label or form control: anything further back belongs
    // to another field (label, input, input → the second input has no label).
    var prev = element.previousElementSibling;
    while (prev) {
      if (prev.tagName === 'LABEL') {
        if (!belongsToAnotherControl(prev, element)) return this._extractLabelText(prev);
        break; // the nearest label belongs to a different field: stop here
      }
      if (prev.matches(CONTROL_SELECTOR) || prev.querySelector(CONTROL_SELECTOR)) break;
      prev = prev.previousElementSibling;
    }

    // 1e. Adjacent label in parent/sibling structure (Bootstrap, Tailwind)
    var parent = element.parentElement;
    if (parent) {
      // Only return a label that is explicitly associated with this element
      var siblingLabel = element.id
        ? parent.querySelector('label[for="' + element.id + '"]')
        : null;
      if (!siblingLabel) {
        // Fall back to first label whose .control points here
        var allLabels = parent.querySelectorAll('label');
        for (var li = 0; li < allLabels.length; li++) {
          if (allLabels[li].control === element) { siblingLabel = allLabels[li]; break; }
        }
      }
      if (siblingLabel) {
        return this._extractLabelText(siblingLabel);
      }

      // Check parent's previous sibling for label — T-53: a free-standing one.
      // The previous form group's label (First name) used to name a
      // placeholder-only Last name field.
      var parentPrev = parent.previousElementSibling;
      if (parentPrev) {
        if (parentPrev.tagName === 'LABEL' && !belongsToAnotherControl(parentPrev, element)) {
          return this._extractLabelText(parentPrev);
        }
        var labelInPrev = parentPrev.tagName === 'LABEL' ? null : parentPrev.querySelector('label');
        if (labelInPrev && !belongsToAnotherControl(labelInPrev, element)) return this._extractLabelText(labelInPrev);
      }
    }

    return null;
  };

  /**
   * Try to get label from ARIA attributes
   * Checks: aria-label, aria-labelledby, aria-describedby
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Label text or null
   */
  FieldNameResolver.prototype._fromAriaAttributes = function (element) {
    var ariaLabel = element.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

    var ariaLabelledBy = element.getAttribute('aria-labelledby');
    if (ariaLabelledBy) {
      var labelText = ariaLabelledBy.trim().split(/\s+/).map(function(id) {
        var el = document.getElementById(id);
        return el ? (el.innerText || el.textContent || '').trim() : '';
      }).filter(Boolean).join(' ');
      if (labelText) return labelText;
    }

    return null;
  };

  /**
   * Try to get label from placeholder attribute
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Placeholder text or null
   */
  /**
   * Q-7: placeholders are often example DATA, not labels. This strategy runs
   * before name/id, so `<input name="workEmail" placeholder="you@company.com">`
   * was named "You@company.com" and `placeholder="e.g. 555-0123"` became
   * "E.g. 555 0123". Reordering would hurt forms whose placeholder IS the
   * label ("Search products", "Enter your email"), so instead reject only
   * placeholders that look like a sample value, and let name/id answer.
   */
  function looksLikeExampleValue(s) {
    if (/@/.test(s)) return true;                                        // you@company.com
    if (/^(e\.g\.|eg\b|ex[:.]|example\b|for example\b)/i.test(s)) return true; // e.g. 555-0123
    if (/^(https?:\/\/|www\.)/i.test(s)) return true;                     // https://…
    if (/^[dmy]{1,4}([\/.\- ][dmy]{1,4}){2}$/i.test(s)) return true;      // MM/DD/YYYY
    var compact = s.replace(/\s/g, '');
    var digits = (s.match(/\d/g) || []).length;
    return digits > 0 && digits / compact.length > 0.4;                   // 555-0123, 12/31/1999
  }

  FieldNameResolver.prototype._fromPlaceholder = function (element) {
    var ph = element.placeholder || element.getAttribute('placeholder');
    // Rich-text editors carry theirs in one of these.
    if (!ph && editorOf(element)) ph = element.getAttribute('aria-placeholder') || element.getAttribute('data-placeholder');
    ph = ph && ph.trim();
    if (!ph || looksLikeExampleValue(ph)) return null;
    return ph;
  };

  /**
   * Try to get label from form group context
   * Checks: fieldset/legend, role="group", framework form groups
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Form group label or null
   */
  FieldNameResolver.prototype._fromFormGroup = function (element) {
    // Fieldset + legend
    var fieldset = element.closest('fieldset');
    if (fieldset) {
      var legend = fieldset.querySelector('legend');
      if (legend) {
        return legend.innerText || legend.textContent;
      }
    }

    // role="group" with aria-label or aria-labelledby (LOW-013)
    var groupRole = element.closest('[role="group"]');
    if (groupRole) {
      var groupLabel = groupRole.getAttribute('aria-label');
      if (groupLabel) return groupLabel;
      var groupLabelledBy = groupRole.getAttribute('aria-labelledby');
      if (groupLabelledBy) {
        var groupLabelText = groupLabelledBy.trim().split(/\s+/).map(function(id) {
          var el = document.getElementById(id);
          return el ? (el.innerText || el.textContent || '').trim() : '';
        }).filter(Boolean).join(' ');
        if (groupLabelText) return groupLabelText;
      }
    }

    return null;
  };

  /**
   * Try to get label from name or id attributes (skip auto-generated)
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Name or ID or null
   */
  FieldNameResolver.prototype._fromMeaningfulAttributes = function (element) {
    if (element.name && !this._isGenerated(element.name)) {
      return element.name;
    }

    if (element.id && !this._isGenerated(element.id)) {
      return element.id;
    }

    return null;
  };

  /**
   * Try to get label from button context (for buttons, links, etc)
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Button text or null
   */
  FieldNameResolver.prototype._fromButtonContext = function (element) {
    var tag = element.tagName.toLowerCase();

    // T-53: <input type="submit" value="Go"> shows its value as its text.
    if (tag === 'input') {
      var type = (element.type || '').toLowerCase();
      if (type === 'image') return element.getAttribute('alt') || null;
      if (type === 'submit' || type === 'button' || type === 'reset') {
        var shown = (element.value || '').trim();
        if (shown) return shown;
        return type === 'submit' ? 'Submit' : (type === 'reset' ? 'Reset' : null);
      }
    }

    if (tag === 'button' || tag === 'a') {
      var raw = visibleText(element);
      // Strip PUA characters used by icon fonts (FontAwesome, Material Icons, etc.) (MED-009)
      var cleaned = raw.replace(/[-]/g, '').trim();
      return cleaned.length > 0 ? cleaned : null;
    }

    // SVG icon label from title
    if (tag === 'svg') {
      var title = element.querySelector('title');
      if (title) return title.textContent;
    }

    // img alt text
    if (tag === 'img') {
      return element.getAttribute('alt');
    }

    return null;
  };

  /**
   * Try to get label from element text content (fallback for any element)
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Text content or null
   */
  FieldNameResolver.prototype._fromElementText = function (element) {
    var title = element.getAttribute('title');
    if (title && title.trim()) return title.trim();

    // A rich-text editor's text is what the user typed into it, not its name.
    if (editorOf(element) === element) return null;

    var text = visibleText(element);
    if (text && text.trim()) {
      var trimmed = text.trim();
      if (trimmed.length < 50) return trimmed; // 50-char cap prevents paragraph-length labels (LOW-014)
    }

    return null;
  };

  /**
   * Try to get label from nearby text (proximity scoring)
   * Looks for nearby text nodes based on spatial distance
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Nearby text or null
   */
  FieldNameResolver.prototype._fromProximityText = function (element) {
    var rect = element.getBoundingClientRect();
    var candidates = [];

    // Limit root to closest form/fieldset/section ancestor (max 3 levels) to avoid
    // walking large subtrees on complex pages (MED-007).
    var root = element.parentElement;
    for (var lvl = 0; lvl < 3 && root && root.parentElement; lvl++) {
      if (/^(form|fieldset|section|article|aside|main|header|footer|li)$/i.test(root.tagName)) break;
      root = root.parentElement;
    }

    var walker = document.createTreeWalker(
      root || document.body,
      NodeFilter.SHOW_TEXT,
      null,
      false
    );

    // PERF-015: getBoundingClientRect() forces a synchronous layout; calling
    // it per text node on a large subtree (no cap previously) is expensive
    // on every event this strategy runs for. Capping the number of *measured*
    // candidates bounds the cost — nearby label text is almost always close
    // in document order too, so this rarely changes the winning candidate.
    var MAX_CANDIDATES = 40;
    var node;
    while ((node = walker.nextNode()) && candidates.length < MAX_CANDIDATES) {
      // Skip text nodes that belong to the element itself (MED-032)
      if (element.contains(node.parentElement)) continue;
      // Text typed into a rich-text editor nearby is content, not a label.
      if (editorOf(node.parentElement)) continue;
      // T-53: a button's or link's text names that control, not a bare input
      // beside it ("Type SAVE10 in Apply"); likewise another field's label.
      if (node.parentElement.closest('button, a, select, option, textarea, [role="button"], [role="link"]')) continue;
      if (belongsToAnotherControl(node.parentElement.closest('label'), element)) continue;
      var text = node.textContent.trim();
      if (text && text.length > 2 && text.length < 100 && !GENERIC_NAMES.has(text.toLowerCase())) {
        // T-53: measure the text itself. The parent's box was used, and every
        // text node directly inside a <form> shares the form's box, so all the
        // unlabelled checkboxes in it were named after the first text.
        var nodeRect = textRect(node);
        if (!nodeRect) continue;
        var distance = Math.hypot(
          nodeRect.left - rect.left,
          nodeRect.top - rect.top
        );
        candidates.push({ text: text, distance: distance });
      }
    }

    if (candidates.length > 0) {
      // Sort by distance and return closest
      candidates.sort((a, b) => a.distance - b.distance);
      return candidates[0].text;
    }

    return null;
  };

  NEARBY.push(FieldNameResolver.prototype._fromProximityText);

  /** The on-screen box of a text node, or null when it isn't rendered. */
  function textRect(node) {
    try {
      var range = document.createRange();
      range.selectNodeContents(node);
      var r = range.getBoundingClientRect();
      if (r && (r.width || r.height)) return r;
    } catch (e) { /* fall through */ }
    var parentRect = node.parentElement && node.parentElement.getBoundingClientRect();
    return parentRect && (parentRect.width || parentRect.height) ? parentRect : null;
  }

  /**
   * Try to get label from Shadow DOM boundaries
   * Walks shadow roots for labels
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Label text or null
   */
  FieldNameResolver.prototype._fromShadowDOMLabels = function (element) {
    var parent = element.parentElement;
    while (parent) {
      if (parent.shadowRoot) {
        var label = parent.shadowRoot.querySelector('label');
        if (label) return this._extractLabelText(label);
      }
      parent = parent.parentElement;
    }

    return null;
  };

  /**
   * Try to get label from cached iframe context
   * @private
   * @param {Element} element - Form element
   * @returns {string|null} Frame label or null
   */
  FieldNameResolver.prototype._fromFrameContext = function (element) {
    return this._cachedFrameLabel || null;
  };

  /**
   * Safe querySelector wrapper (handles errors gracefully)
   * @private
   * @param {string} selector - CSS selector
   * @returns {Element|null} Element or null
   */
  FieldNameResolver.prototype._safeQuery = function (selector) {
    try {
      return document.querySelector(selector);
    } catch {
      return null;
    }
  };

  /**
   * Extract meaningful text from label element
   * @private
   * @param {Element} label - Label element
   * @returns {string|null} Label text or null
   */
  FieldNameResolver.prototype._extractLabelText = function (label) {
    if (!label) return null;
    var editors = window.TestSnapperEditors;
    // A label can wrap the editor it names; what is typed there is no part of the name.
    var text = editors && label.querySelector('[contenteditable]')
      ? editors.textOutside(label) : label.innerText || label.textContent;
    return text && text.trim() ? text.trim() : null;
  };

  /**
   * Check if a name is quality/meaningful
   * @private
   * @param {string} name - Name to check
   * @returns {boolean} true if name is quality
   */
  FieldNameResolver.prototype._isQualityName = function (name) {
    if (!name || name.length === 0) return false;
    if (name.length > 200) return false;
    var lower = name.toLowerCase();
    return !GENERIC_NAMES.has(lower);
  };

  /**
   * Check if a string looks auto-generated
   * @private
   * @param {string} str - String to check
   * @returns {boolean} true if string appears auto-generated
   */
  FieldNameResolver.prototype._isGenerated = function (str) {
    if (!str || str.length < 3) return false;
    return GENERATED_ID_PATTERNS.some(pattern => pattern.test(str));
  };

  /**
   * Clean and normalize field name
   * Converts to Title Case, removes special chars, etc.
   * @private
   * @param {string} text - Raw field name
   * @returns {string} Cleaned field name
   */
  FieldNameResolver.prototype._cleanFieldName = function (text, kind) {
    // T-53: visible text and labels are kept as written: only required-field
    // markers, a trailing colon and extra whitespace go. Shouted ALL-CAPS
    // phrases still become Title Case. Labels also get a capital first letter
    // and upper-case acronyms; a button's or link's own text is untouched.
    if (kind === 'text' || kind === 'label') {
      var kept = String(text).replace(/^\*+|\*+$/g, '').replace(/:\s*$/g, '').replace(/\s+/g, ' ').trim();
      var letters = kept.replace(/[^A-Za-z]/g, '');
      var shouted = letters.length > 3 && kept === kept.toUpperCase() && (/\s/.test(kept) || kind === 'label');
      if (shouted) {
        return kept.split(' ').map(function (word) {
          if (KNOWN_ACRONYMS.indexOf(word.toUpperCase()) !== -1) return word.toUpperCase();
          return word.charAt(0) + word.slice(1).toLowerCase();
        }).join(' ');
      }
      if (kind === 'text') return kept;
      var labelled = kept.split(' ').map(function (word) {
        return KNOWN_ACRONYMS.indexOf(word.toUpperCase()) !== -1 ? word.toUpperCase() : word;
      }).join(' ');
      return labelled.charAt(0).toUpperCase() + labelled.slice(1);
    }

    var cleaned = text
      .replace(/^\*+|\*+$/g, '')                     // Remove leading/trailing asterisks
      .replace(/:\s*$/g, '')                         // Remove trailing colons
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')       // camelCase to spaces
      // Q-7: the rule above only splits lower→upper, so an acronym butted
      // against a word stayed fused: customerPONumber → "customer PONumber",
      // which then title-cased to the meaningless "Customer Ponumber". Split
      // ACRONYM+Word too, so it becomes "Customer PO Number".
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')                        // Underscores/hyphens to spaces
      .replace(/\s+/g, ' ')                          // Multiple spaces to single
      .trim();

    // Q-7: the mapper below used to lowercase the tail of every word
    // unconditionally, destroying acronyms — SSN became "Ssn", IBAN "Iban",
    // VAT ID "Vat Id", DOB "Dob", customerPONumber "Customer Ponumber". Those
    // are unrecognisable in an exported document.
    //
    // "All-caps token = acronym" is too broad: an all-caps LABEL is usually
    // just shouting ("FIRST NAME" must still become "First Name"). Two narrower
    // signals are used instead:
    //   1. a known form-field acronym, in any input casing; and
    //   2. an all-caps run inside otherwise mixed-case text — which only
    //      arises from camelCase splitting (userURL, customerPONumber), never
    //      from a shouted label.
    var isAllCapsInput = cleaned === cleaned.toUpperCase();

    // Text the page author wrote as words ("I agree to the terms of sale",
    // "Email address") keeps its own casing — Title Casing every word turned
    // labels into "I Agree To The Terms Of Sale". Identifiers (workEmail,
    // first_name) and shouted labels (FIRST NAME) are still Title Cased.
    var authoredAsWords = /\s/.test(String(text).trim()) && !isAllCapsInput;
    if (authoredAsWords) {
      var words = cleaned.split(' ').map(function (word) {
        return KNOWN_ACRONYMS.indexOf(word.toUpperCase()) !== -1 ? word.toUpperCase() : word;
      }).join(' ');
      return words.charAt(0).toUpperCase() + words.slice(1);
    }

    return cleaned
      .split(' ')
      .map(function (word) {
        if (KNOWN_ACRONYMS.indexOf(word.toUpperCase()) !== -1) return word.toUpperCase();
        if (!isAllCapsInput && /^[A-Z0-9]{2,5}$/.test(word)) return word;
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(' ');
  };

  // Export
  return FieldNameResolver;
})();

// Make globally available for content script
if (typeof window !== 'undefined') {
  if (!window.FieldNameResolver) {
    window.FieldNameResolver = FieldNameResolver;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { FieldNameResolver };
}
