/**
 * Enhanced Selector Engine - Multi-Strategy Locator Generation
 * Generates multiple selector candidates with scoring
 */

// Guard against re-injection SyntaxError — class declaration is lexical (not hoisted),
// so re-running this script in the same context would throw "Identifier already declared".
// Wrap with a guard so injection is idempotent.
if (typeof window !== 'undefined' && window.SelectorEngine && window.TestSnapperEditors) {
  // Already defined — skip re-declaration entirely.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { SelectorEngine: window.SelectorEngine };
  }
} else {

/**
 * Rich-text editors (contenteditable, or a document in design mode). The one
 * test for them, used by every content script: their text is what the user
 * typed, so it must never serve as a name, a label or a locator.
 *
 * An editor the user typed in is remembered. Click-to-edit fields turn
 * contenteditable off on Enter or when the focus leaves, before the typing
 * step is made; asking the page again then took the typed text for a label.
 */
const TestSnapperEditors = {
  _typedIn: new WeakSet(),

  /** The outermost editor an element is, or sits in; else null. A real input inside one is an input. */
  host(element) {
    if (!element || element.nodeType !== 1 || /^(input|textarea|select)$/i.test(element.tagName)) return null;
    if (element.isContentEditable) {
      let host = element;
      while (host.parentElement && host.parentElement.isContentEditable) host = host.parentElement;
      // A document in design mode is editable from <html> down; the body is the editor.
      const doc = host.ownerDocument;
      return host === doc.documentElement ? doc.body : host;
    }
    for (let node = element; node; node = node.parentElement) {
      if (this._typedIn.has(node)) return node.isContentEditable ? null : node;
    }
    return null;
  },

  isEditor(element) {
    return !!element && this.host(element) === element;
  },

  remember(editor) { this._typedIn.add(editor); },
  forget(editor) { this._typedIn.delete(editor); },

  /**
   * Editors that were typed in and are named as a secret. The page can take the
   * name away when it locks the editor; what was typed is a secret all the same.
   */
  secrets() { return this._secrets.map((ref) => ref.deref()).filter(Boolean); },
  isSecret(editor) { return this.secrets().includes(editor); },
  keepSecret(editor) {
    if (!this.isSecret(editor)) this._secrets = this.secrets().concat(editor).map((e) => new WeakRef(e));
  },
  _secrets: [],

  /** Set by content.js: does an editor's name mark a secret? */
  isNamedSecret: null,
  _asking: false,

  /**
   * Is a secret in an editor inside this element (a clicked card), so that the
   * element's text would give it away? It may have been there before anyone typed.
   */
  holdsSecret(element) {
    if (this.secrets().some((editor) => element.contains(editor))) return true;
    if (!this.isNamedSecret || this._asking) return false; // finding an editor's name asks for texts around it
    const inside = element.querySelectorAll('[contenteditable]');
    if (inside.length > 200) return true; // too many to ask about one by one: a sheet of editable cells
    this._asking = true;
    try {
      return Array.from(inside).some((el) => this.host(el) === el && el.textContent.trim() && this.isNamedSecret(el));
    } catch (e) {
      return true;
    } finally {
      this._asking = false;
    }
  },

  /** An element's text without that of the editors in it. */
  textOutside(element) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let text = '';
    while (walker.nextNode()) if (!this.host(walker.currentNode.parentElement)) text += walker.currentNode.data;
    return text.replace(/\s+/g, ' ').trim();
  }
};

class SelectorEngine {
  constructor() {
    this.strategies = [
      'id',
      'data-testid',
      'name',
      'aria-label',
      'placeholder',
      'framework-attrs',
      'type-based',
      'class-based',
      'text-based',
      'relative-css',
      'xpath-absolute',
      'xpath-relative',
      'parent-child'
    ];

    this.selectorCache = new WeakMap();
    this.cacheHits = 0;
    this.cacheMisses = 0;
  }

  /**
   * Generate multiple selector candidates for an element
   * Returns array of {selector, type, score, isUnique}
   */
  generateSelectors(element) {
    if (!element || !element.tagName) return null;

    if (this.selectorCache.has(element)) {
      this.cacheHits++;
      return this.selectorCache.get(element);
    }

    this.cacheMisses++;

    const candidates = [];

    // Wrap each strategy in try/catch so one failing strategy
    // degrades gracefully without aborting the others. Also break early after finding
    // a high-confidence unique candidate to avoid unnecessary DOM work.

    // Strategy 1: ID-based (highest priority)
    try { this._addIdSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Early exit: if we found a unique, non-generated ID selector, skip remaining strategies
    if (candidates.some(c => c.isUnique && c.type === 'css-id' && !c.penalty)) {
      // Still score and return early
      candidates.forEach(c => { c.score = this._scoreSelector(c, element); });
      candidates.sort((a, b) => b.score - a.score);
      const earlyResult = {
        primary: candidates[0] || this._getFallbackSelector(element),
        alternatives: candidates.slice(0, 5),
        all: candidates,
        element: {
          tag: element.tagName.toLowerCase(),
          text: this.getElementText(element),
          role: element.getAttribute('role') || element.tagName.toLowerCase(),
          path: this._getElementPath(element)
        }
      };
      this.selectorCache.set(element, earlyResult);
      return earlyResult;
    }

    // Strategy 2: data-testid
    try { this._addTestIdSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Early exit: unique data-testid is almost as good as ID
    if (candidates.some(c => c.isUnique && c.type === 'css-testid')) {
      candidates.forEach(c => { c.score = this._scoreSelector(c, element); });
      candidates.sort((a, b) => b.score - a.score);
      const earlyResult = {
        primary: candidates[0] || this._getFallbackSelector(element),
        alternatives: candidates.slice(0, 5),
        all: candidates,
        element: {
          tag: element.tagName.toLowerCase(),
          text: this.getElementText(element),
          role: element.getAttribute('role') || element.tagName.toLowerCase(),
          path: this._getElementPath(element)
        }
      };
      this.selectorCache.set(element, earlyResult);
      return earlyResult;
    }

    // Strategy 3: name attribute
    try { this._addNameSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Early exit: unique name attribute
    if (candidates.some(c => c.isUnique && c.type === 'css-name')) {
      candidates.forEach(c => { c.score = this._scoreSelector(c, element); });
      candidates.sort((a, b) => b.score - a.score);
      const earlyResult = {
        primary: candidates[0] || this._getFallbackSelector(element),
        alternatives: candidates.slice(0, 5),
        all: candidates,
        element: {
          tag: element.tagName.toLowerCase(),
          text: this.getElementText(element),
          role: element.getAttribute('role') || element.tagName.toLowerCase(),
          path: this._getElementPath(element)
        }
      };
      this.selectorCache.set(element, earlyResult);
      return earlyResult;
    }

    // Strategy 4: aria-label
    try { this._addAriaSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Strategy 5: placeholder + type
    try { this._addPlaceholderSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Strategy 5.5: Framework attributes (React/Vue/Angular)
    try { this._addFrameworkSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Strategy 6: class-based
    try { this._addClassSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Strategy 7: text-based (for buttons, links)
    try { this._addTextSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Strategy 8: relative CSS (parent context)
    try { this._addRelativeCssSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Strategy 9: XPath absolute
    try { this._addXPathAbsolute(element, candidates); } catch(e) { /* ignore */ }

    // Strategy 10: XPath relative (smart parent)
    try { this._addXPathRelative(element, candidates); } catch(e) { /* ignore */ }

    // Strategy 11: nth-of-type fallback
    try { this._addNthSelectors(element, candidates); } catch(e) { /* ignore */ }

    // Score and sort candidates
    candidates.forEach(c => {
      c.score = this._scoreSelector(c, element);
    });

    candidates.sort((a, b) => b.score - a.score);

    // Cache result
    const result = {
      primary: candidates[0] || this._getFallbackSelector(element),
      alternatives: candidates.slice(0, 5),
      all: candidates,
      element: {
        tag: element.tagName.toLowerCase(),
        text: this.getElementText(element),
        role: element.getAttribute('role') || element.tagName.toLowerCase(),
        path: this._getElementPath(element)
      }
    };

    this.selectorCache.set(element, result);
    return result;
  }

  /**
   * Legacy method for backward compatibility
   */
  generateSelector(element) {
    const result = this.generateSelectors(element);
    return result ? {
      css: result.primary.selector,
      xpath: result.alternatives.find(a => a.type.includes('xpath'))?.selector,
      text: result.element.text,
      role: result.element.role
    } : null;
  }

  // ==================== Strategy Implementations ====================

  _addIdSelectors(element, candidates) {
    if (element.id) {
      // UPDATED: Check if ID looks auto-generated
      if (this._isGeneratedId(element.id)) {
        // Still add but with lower score
        const selector = `#${CSS.escape(element.id)}`;
        candidates.push({
          selector: selector,
          type: 'css-id',
          strategy: 'ID (auto-generated)',
          isUnique: this._isUnique(selector, element),
          length: selector.length,
          penalty: 30 // Score penalty for generated IDs
        });
      } else {
        const selector = `#${CSS.escape(element.id)}`;
        candidates.push({
          selector: selector,
          type: 'css-id',
          strategy: 'ID',
          isUnique: this._isUnique(selector, element),
          length: selector.length
        });
      }

      // XPath version
      const xpathId = `//*[@id=${this._escapeXPathValue(element.id)}]`;
      candidates.push({
        selector: xpathId,
        type: 'xpath-id',
        strategy: 'ID (XPath)',
        isUnique: this._isUniqueXPath(xpathId, element), // verify — pages may have duplicate IDs (LOW-017)
        length: 8 + element.id.length,
        penalty: this._isGeneratedId(element.id) ? 30 : 0
      });
    }
  }

  /**
   * Detect if ID looks auto-generated
   * Less aggressive - only matches clearly generated patterns.
   * Short IDs (< 4 chars) are never considered generated.
   * Human-readable IDs with hyphens/underscores are allowed.
   */
  _isGeneratedId(id) {
    // Short IDs are almost always human-authored
    if (id.length < 4) return false;

    const patterns = [
      /^[a-f0-9]{12,}$/i,          // Long hex strings (12+ chars, was 8)
      /^ember\d+$/,                 // Ember.js (exact match)
      /^react-[a-z0-9]{6,}$/,      // React (6+ random chars after prefix)
      /^__next[-_]/,                // Next.js internal
      /^\d{4,}$/,                   // 4+ digit numbers only
      /^[a-z]{1,2}-\d+-\d+$/,      // Short prefix + two number groups
      /^:r[a-z0-9]+:$/,            // React 18+ useId
      /^mui-\d+$/,                  // Material-UI
      /^[a-z]{1,3}\d{6,}$/i,       // 1-3 letter prefix + 6+ digits
      /^_[a-f0-9]{8,}$/i,          // Underscore + hex (CSS modules)
      /^css-[a-z0-9]{6,}$/,        // Emotion/styled-components

      // Q-6: the two schemes that churn hardest were both missed. Radix and
      // Headless UI emit a useId suffix behind a readable prefix, so the bare
      // /^:r…:$/ rule never fired; Angular Material's mat-input-3 has only one
      // number group, so the two-group rule never fired either. Both scored the
      // engine's maximum of 200 and are dead on the next mount.
      /^(?:radix|headlessui|reach|rc)[-_]/i,            // Radix, Headless UI, Reach, rc-*
      /^mat-[a-z-]+-\d+$/i,                             // Angular Material
      /^downshift-\d+/i,                                // Downshift
      /^(?:svelte|v)-[a-z0-9]{6,}$/i,                   // Svelte / Vue scope hashes
      /:r[a-z0-9]+:/,                                   // any embedded useId token
      /[-_][a-f0-9]{8,}$/i,                             // trailing hash after a readable prefix
      /[-_]\d{10,}$/                                    // trailing epoch timestamp
    ];

    // Q-6: this allowlist used to run BEFORE the pattern list and return early,
    // so ids like "input-a1b2c3d4e5f6", "modal-9f8e7d6c5b4a" and
    // "menu-1738294857392" were classified as human-authored purely because of
    // their prefix — even though the very next block would have caught the
    // hash. Patterns win; the allowlist now only rescues ids nothing matched.
    if (patterns.some(pattern => pattern.test(id))) return true;

    // IDs with meaningful words are likely human-authored
    if (/^(header|footer|nav|main|sidebar|content|menu|form|login|search|modal|dialog|btn|button|input|container|wrapper)[-_]/i.test(id)) {
      return false;
    }

    return false;
  }

  _addTestIdSelectors(element, candidates) {
    const attrs = [
      ['data-testid', element.getAttribute('data-testid') || element.dataset.testid],
      ['data-test-id', element.getAttribute('data-test-id')],
      ['data-cy', element.getAttribute('data-cy')],
    ];

    for (const [attrName, testId] of attrs) {
      if (!testId) continue;
      const cssSelector = `[${attrName}="${this._attr(testId)}"]`;
      const xpathSelector = `//*[@${attrName}=${this._escapeXPathValue(testId)}]`;
      candidates.push({
        selector: cssSelector,
        type: 'css-testid',
        strategy: attrName,
        isUnique: this._isUnique(cssSelector, element),
        length: cssSelector.length
      });
      candidates.push({
        selector: xpathSelector,
        type: 'xpath-testid',
        strategy: `${attrName} (XPath)`,
        isUnique: this._isUniqueXPath(xpathSelector, element),
        length: xpathSelector.length
      });
      break; // use the first matched attribute
    }
  }

  _addNameSelectors(element, candidates) {
    if (element.name) {
      const tag = element.tagName.toLowerCase();
      const selector = `${tag}[name="${this._attr(element.name)}"]`;
      candidates.push({
        selector: selector,
        type: 'css-name',
        strategy: 'name',
        isUnique: this._isUnique(selector, element),
        length: selector.length
      });

      candidates.push({
        selector: `//${tag}[@name=${this._escapeXPathValue(element.name)}]`,
        type: 'xpath-name',
        strategy: 'name (XPath)',
        isUnique: this._isUnique(selector, element),
        length: selector.length + 2
      });
    }
  }

  _addAriaSelectors(element, candidates) {
    const ariaLabel = element.getAttribute('aria-label');
    const ariaLabelledBy = element.getAttribute('aria-labelledby');
    const tag = element.tagName.toLowerCase();

    if (ariaLabel) {
      candidates.push({
        selector: `${tag}[aria-label="${this._attr(ariaLabel)}"]`,
        type: 'css-aria',
        strategy: 'aria-label',
        isUnique: this._isUnique(`[aria-label="${this._attr(ariaLabel)}"]`, element),
        length: 16 + ariaLabel.length
      });
    }

    if (ariaLabelledBy) {
      candidates.push({
        selector: `${tag}[aria-labelledby="${this._attr(ariaLabelledBy)}"]`,
        type: 'css-aria-ref',
        strategy: 'aria-labelledby',
        isUnique: this._isUnique(`[aria-labelledby="${this._attr(ariaLabelledBy)}"]`, element),
        length: 22 + ariaLabelledBy.length
      });
    }
  }

  _addPlaceholderSelectors(element, candidates) {
    const tag = element.tagName.toLowerCase();
    if (tag === 'input' && element.placeholder) {
      const selector = `input[placeholder="${this._attr(element.placeholder)}"]`;
      candidates.push({
        selector: selector,
        type: 'css-placeholder',
        strategy: 'placeholder',
        isUnique: this._isUnique(selector, element),
        length: selector.length
      });

      if (element.type) {
        const typeSelector = `input[type="${this._attr(element.type)}"][placeholder="${this._attr(element.placeholder)}"]`;
        candidates.push({
          selector: typeSelector,
          type: 'css-type-placeholder',
          strategy: 'type+placeholder',
          isUnique: this._isUnique(typeSelector, element),
          length: typeSelector.length
        });
      }
    }
  }

  /**
   * Framework attribute support
   */
  _addFrameworkSelectors(element, candidates) {
    // React detection
    const hasReactProps = Object.keys(element).some(k => k.startsWith('__react'));
    if (hasReactProps) {
      // React 15 attributes (data-reactid, data-reactroot) are obsolete since React 16 (2017).
      // Modern React uses __reactFiber — detected above; no attribute candidates needed (LOW-012).
    }

    // Vue detection
    const hasVue = element.__vue__ || element.hasAttribute('v-bind') ||
      element.hasAttribute('v-model') || element.hasAttribute('v-for');
    if (hasVue) {
      // v-model is most stable
      if (element.hasAttribute('v-model')) {
        const vModel = element.getAttribute('v-model');
        candidates.push({
          selector: `[v-model="${this._attr(vModel)}"]`,
          type: 'vue-model',
          strategy: 'Vue',
          isUnique: this._isUnique(`[v-model="${this._attr(vModel)}"]`, element),
          length: vModel.length + 12
        });
      }

      // Other v- attributes (skip `:` shorthand — colon is invalid in CSS selectors)
      Array.from(element.attributes).forEach(attr => {
        if (attr.name.startsWith('v-') && !attr.name.startsWith(':')) {
          const sel = `[${attr.name}="${this._attr(attr.value)}"]`;
          candidates.push({
            selector: sel,
            type: 'vue-attr',
            strategy: 'Vue',
            isUnique: this._isUnique(sel, element),
            length: sel.length
          });
        }
      });
    }

    // Angular detection
    const hasAngular = element.hasAttribute('ng-model') ||
      element.hasAttribute('[ngModel]') ||
      element.hasAttribute('ng-click') ||
      element.hasAttribute('(click)');
    if (hasAngular) {
      // ng-model / [ngModel] is most stable — escape brackets for valid CSS
      const ngModel = element.getAttribute('ng-model') || element.getAttribute('[ngModel]');
      if (ngModel) {
        const sel = `[ng-model="${this._attr(ngModel)}"]`;
        candidates.push({
          selector: sel,
          type: 'angular-model',
          strategy: 'Angular',
          isUnique: this._isUnique(sel, element),
          length: sel.length
        });
      }

      // Other ng- attributes (escape special chars using CSS.escape)
      const cssEscape = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape.bind(CSS) : (s) => s;
      Array.from(element.attributes).forEach(attr => {
        // Skip bracket-syntax (e.g. [ngModel]) and event-binding (e.g. (click)) —
        // these contain [ ] ( ) which produce invalid CSS selectors.
        if (attr.name.startsWith('ng-') || attr.name.startsWith('*ng')) {
          const sel = `[${cssEscape(attr.name)}="${this._attr(attr.value)}"]`;
          candidates.push({
            selector: sel,
            type: 'angular-attr',
            strategy: 'Angular',
            isUnique: this._isUnique(sel, element),
            length: sel.length
          });
        }
      });
    }

    // Svelte detection — escape colon in attribute names for valid CSS
    const hasSvelte = element.__svelte_meta ||
      element.hasAttribute('bind:value') ||
      element.hasAttribute('on:click') ||
      element.hasAttribute('use:');
    if (hasSvelte) {
      const cssEscSvelte = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape.bind(CSS) : (s) => s;
      Array.from(element.attributes).forEach(attr => {
        if (attr.name.startsWith('bind:') || attr.name.startsWith('on:') ||
            attr.name.startsWith('use:') || attr.name.startsWith('class:')) {
          const sel = `[${cssEscSvelte(attr.name)}="${this._attr(attr.value)}"]`;
          candidates.push({
            selector: sel,
            type: 'svelte-attr',
            strategy: 'Svelte',
            isUnique: this._isUnique(sel, element),
            length: sel.length
          });
        }
      });
    }

    // Solid.js detection — escape colon in attribute names for valid CSS
    const hasSolid = element._$owner || // Solid's internal marker
      element.hasAttribute('use:') ||
      Array.from(element.attributes).some(attr => attr.name.startsWith('prop:'));
    if (hasSolid) {
      const cssEscSolid = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape.bind(CSS) : (s) => s;
      Array.from(element.attributes).forEach(attr => {
        if (attr.name.startsWith('use:') || attr.name.startsWith('prop:') ||
            attr.name.startsWith('on:') || attr.name.startsWith('attr:')) {
          const sel = `[${cssEscSolid(attr.name)}="${this._attr(attr.value)}"]`;
          candidates.push({
            selector: sel,
            type: 'solid-attr',
            strategy: 'Solid',
            isUnique: this._isUnique(sel, element),
            length: sel.length
          });
        }
      });
    }
  }

  _addClassSelectors(element, candidates) {
    // Handle both regular elements and SVG elements
    let className = '';
    if (typeof element.className === 'string') {
      className = element.className;
    } else if (element.className && typeof element.className.baseVal === 'string') {
      // SVG elements use SVGAnimatedString for className
      className = element.className.baseVal;
    }

    if (!className) return;

    // Case-insensitive, unanchored filter to catch state classes in compound names (LOW-018)
    // Q-5: this was unanchored, so substring matching silently deleted ordinary
    // semantic classes — "ng-" matches inside booki[ng-]form, prici[ng-]card,
    // rati[ng-]stars, shippi[ng-]address; "active" matches inside
    // interactive-card. Those elements lost every class and fell through to
    // XPath. Anchor the framework prefixes and require exact matches for the
    // state words.
    const STATE_CLASS_RE = /^(?:ng-|is-|has-)|^(?:active|selected|focus|focused|hover|hovered|disabled)$/i;
    const classes = className.trim().split(/\s+/)
      .filter(c => c && !STATE_CLASS_RE.test(c));

    if (classes.length === 0) return;

    const tag = element.tagName.toLowerCase();

    // Single most unique class
    for (const cls of classes) {
      const selector = `${tag}.${CSS.escape(cls)}`;
      if (this._isUnique(selector, element)) {
        candidates.push({
          selector: selector,
          type: 'css-class-single',
          strategy: 'single-class',
          isUnique: true,
          length: selector.length
        });
        break;
      }
    }

    // All classes combined
    const allClassSelector = `${tag}.${classes.map(c => CSS.escape(c)).join('.')}`;
    candidates.push({
      selector: allClassSelector,
      type: 'css-class-full',
      strategy: 'multi-class',
      isUnique: this._isUnique(allClassSelector, element),
      length: allClassSelector.length
    });
  }

  _addTextSelectors(element, candidates) {
    // An editor's text is typed, private and about to change
    if (TestSnapperEditors.isEditor(element) || TestSnapperEditors.holdsSecret(element)) return;
    const tag = element.tagName.toLowerCase();
    const text = (element.innerText || element.textContent || '').trim();

    if (!text || text.length > 50) return;

    // Broadened tag list: rely on 50-char limit for quality control (LOW-019)
    if (['button', 'a', 'span', 'div', 'li', 'td', 'th', 'label', 'p', 'h1', 'h2', 'h3'].includes(tag)) {
      // CSS with :contains-like approach (not standard, but documented)
      const xpathText = `//${tag}[contains(text(), ${this._escapeXPathValue(text.substring(0, 30))})]`;
      candidates.push({
        selector: xpathText,
        type: 'xpath-text',
        strategy: 'text-content',
        isUnique: this._isUniqueXPath(xpathText, element),
        length: xpathText.length
      });

      // Exact text match
      const xpathExact = `//${tag}[text()=${this._escapeXPathValue(text)}]`;
      candidates.push({
        selector: xpathExact,
        type: 'xpath-text-exact',
        strategy: 'text-exact',
        isUnique: this._isUniqueXPath(xpathExact, element),
        length: xpathExact.length
      });
    }
  }

  _addRelativeCssSelectors(element, candidates) {
    // Find nearest parent with stable ID or class
    let parent = element.parentElement;
    let depth = 0;
    const maxDepth = 3;

    while (parent && depth < maxDepth) {
      if (parent.id && !this._isGeneratedId(parent.id)) {
        const childPath = this._getChildPath(parent, element);
        const selector = `#${CSS.escape(parent.id)} ${childPath}`;

        candidates.push({
          selector: selector,
          type: 'css-relative-id',
          strategy: 'parent-id + child',
          isUnique: this._isUnique(selector, element),
          length: selector.length
        });
        break;
      }

      let className = '';
      if (typeof parent.className === 'string') {
        className = parent.className;
      } else if (parent.className && typeof parent.className.baseVal === 'string') {
        // Handle SVGAnimatedString
        className = parent.className.baseVal;
      }

      if (className) {
        const firstClass = className.trim().split(/\s+/)[0];
        if (firstClass && !firstClass.match(/^(ng-|is-|has-)/)) {
          const childPath = this._getChildPath(parent, element);
          const selector = `.${CSS.escape(firstClass)} ${childPath}`;

          if (this._isUnique(selector, element)) {
            candidates.push({
              selector: selector,
              type: 'css-relative-class',
              strategy: 'parent-class + child',
              isUnique: true,
              length: selector.length
            });
            break;
          }
        }
      }

      parent = parent.parentElement;
      depth++;
    }
  }

  _addXPathAbsolute(element, candidates) {
    const xpath = this._generateAbsoluteXPath(element);
    // CAUTION (LOW-020): positional indexes ([2]) break when siblings are added/removed.
    // Presented as last-resort fallback only — use attribute-based selectors when available.
    candidates.push({
      selector: xpath,
      type: 'xpath-absolute',
      strategy: 'absolute-xpath',
      isUnique: true,
      isStable: false, // positional XPath is fragile
      length: xpath.length
    });
  }

  /**
   * Semantic XPath with attributes over positions
   */
  _addXPathRelative(element, candidates) {
    const parts = [];
    let current = element;
    let depth = 0;
    const maxDepth = 5;

    while (current && current !== document.body && depth < maxDepth) {
      const tag = current.tagName.toLowerCase();
      let part = tag;

      // Prefer stable attributes over positional indexes
      if (current.id && !this._isGeneratedId(current.id)) {
        // Found ID - use as anchor point
        part = `${tag}[@id='${current.id}']`;
        parts.unshift('//' + part);
        break; // Stop here, ID is stable anchor
      } else if (current.name && current.tagName.toLowerCase() === 'input') {
        part = `${tag}[@name='${current.name}']`;
      } else if (current.getAttribute('data-testid')) {
        part = `${tag}[@data-testid='${current.getAttribute('data-testid')}']`;
      } else if (current.className && !this._isGeneratedClass(current.className)) {
        // Normalize SVGAnimatedString to plain string before calling .trim()
        const clsStr = typeof current.className === 'string'
          ? current.className
          : (current.className.baseVal || current.getAttribute('class') || '');
        const firstClass = clsStr.trim().split(' ')[0];
        part = `${tag}[contains(@class, '${firstClass}')]`;
      } else if (current.getAttribute('type')) {
        part = `${tag}[@type='${current.getAttribute('type')}']`;
      } else if (current.getAttribute('role')) {
        part = `${tag}[@role='${current.getAttribute('role')}']`;
      } else {
        // Fallback to position, but make it more resilient
        const parent = current.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children)
            .filter(el => el.tagName === current.tagName);
          if (siblings.length === 1) {
            // Only child of this type - no index needed
            part = tag;
          } else {
            const index = siblings.indexOf(current) + 1;
            part = `${tag}[${index}]`;
          }
        }
      }

      parts.unshift(part);
      current = current.parentElement;
      depth++;
    }

    const xpath = parts.length > 0 ? '/' + parts.join('/') : null;
    if (xpath) {
      candidates.push({
        selector: xpath,
        type: 'xpath-relative',
        strategy: 'XPath (Semantic)',
        isUnique: this._testXPath(xpath, element),
        length: xpath.length
      });
    }
  }

  /**
   * Test if XPath is unique and finds the element
   */
  _testXPath(xpath, element) {
    try {
      const result = document.evaluate(
        xpath,
        document,
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
        null
      );
      return result.singleNodeValue === element;
    } catch {
      return false;
    }
  }

  /**
   * Safely wrap a value for use in an XPath string literal (MED-011).
   * Handles values containing single quotes, double quotes, or both.
   */
  _escapeXPathValue(str) {
    if (!str.includes("'")) return `'${str}'`;
    if (!str.includes('"')) return `"${str}"`;
    return "concat('" + str.split("'").join("',\"'\",'") + "')";
  }

  /**
   * Check if class looks generated/dynamic (MED-012).
   * Checks each class individually; catches CSS Modules, emotion, styled-components,
   * MUI, Ant Design, and hash-suffixed class names.
   */
  _isGeneratedClass(className) {
    const clsStr = typeof className === 'string' ? className : (className.baseVal || '');
    return clsStr.trim().split(/\s+/).some(cls =>
      /^(_|css-|sc-|makeStyles|jss\d|emotion-|chakra-|ant-|Mui[A-Z])/.test(cls) ||
      /^[a-zA-Z][a-zA-Z0-9_-]*_[a-zA-Z0-9]{5,}$/.test(cls) // CSS Modules: Name_class__hash
    );
  }

  _addNthSelectors(element, candidates) {
    const tag = element.tagName.toLowerCase();
    const parent = element.parentElement;
    if (!parent) return;

    const siblings = Array.from(parent.children).filter(c => c.tagName.toLowerCase() === tag);

    const index = siblings.indexOf(element) + 1;

    if (siblings.length === 1) {
      candidates.push({
        selector: tag,
        type: 'css-tag',
        strategy: 'tag-only',
        isUnique: this._isUnique(tag, element),
        length: tag.length
      });
    } else {
      candidates.push({
        selector: `${tag}:nth-of-type(${index})`,
        type: 'css-nth',
        strategy: 'nth-of-type',
        isUnique: false,
        length: tag.length + 15
      });
    }
  }

  // ==================== Helper Methods ====================

  _getChildPath(parent, target) {
    const path = [];
    let current = target;

    while (current && current !== parent) {
      const tag = current.tagName.toLowerCase();
      const siblings = Array.from((current.parentElement || parent).children)
        .filter(c => c.tagName.toLowerCase() === tag);

      if (siblings.length > 1) {
        const index = siblings.indexOf(current) + 1;
        path.unshift(`${tag}:nth-of-type(${index})`);
      } else {
        path.unshift(tag);
      }

      current = current.parentElement;
    }

    return path.join(' > ');
  }

  _getRelativeXPath(parent, target) {
    const path = [];
    let current = target;

    while (current && current !== parent) {
      const tag = current.tagName.toLowerCase();
      const siblings = Array.from((current.parentElement || parent).children)
        .filter(c => c.tagName.toLowerCase() === tag);

      if (siblings.length > 1) {
        const index = siblings.indexOf(current) + 1;
        path.unshift(`/${tag}[${index}]`);
      } else {
        path.unshift(`/${tag}`);
      }

      current = current.parentElement;
    }

    return path.join('');
  }

  _generateAbsoluteXPath(element) {
    const paths = [];
    let current = element;

    while (current && current.nodeType === Node.ELEMENT_NODE) {
      let index = 0;
      let sibling = current.previousSibling;

      while (sibling) {
        if (sibling.nodeType === Node.ELEMENT_NODE && sibling.nodeName === current.nodeName) {
          index++;
        }
        sibling = sibling.previousSibling;
      }

      const tagName = current.nodeName.toLowerCase();
      const pathIndex = index > 0 ? `[${index + 1}]` : '';
      paths.unshift(`${tagName}${pathIndex}`);

      current = current.parentNode;
    }

    return '/' + paths.join('/');
  }

  _getElementPath(element) {
    const path = [];
    let current = element;
    let depth = 0;

    while (current && current.tagName && depth < 5) {
      const tag = current.tagName.toLowerCase();
      const id = current.id ? `#${current.id}` : '';
      const classes = current.className && typeof current.className === 'string'
        ? `.${current.className.trim().split(/\s+/)[0]}`
        : '';

      path.unshift(`${tag}${id}${classes}`);
      current = current.parentElement;
      depth++;
    }

    return path.join(' > ');
  }

  _isUnique(selector, element) {
    try {
      const matches = document.querySelectorAll(selector);
      return matches.length === 1 && matches[0] === element;
    } catch (e) {
      return false;
    }
  }

  _isUniqueXPath(xpath, element) {
    try {
      const result = document.evaluate(
        xpath,
        document,
        null,
        XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
        null
      );
      return result.snapshotLength === 1 && result.snapshotItem(0) === element;
    } catch (e) {
      return false;
    }
  }

  _scoreSelector(candidate, element) {
    let score = 0;

    // Uniqueness is most important
    if (candidate.isUnique) score += 100;

    // Q-4: _addXPathAbsolute pushes isUnique:true unconditionally and so
    // collected the full +100, making the most brittle possible locator
    // (/html/body/div[1]/div[3]/form/button[2]/svg/path) outrank every honest
    // candidate that admits it is not unique. It is explicitly a last-resort
    // fallback — `isStable: false` was set on it and read by nothing. Penalize
    // positional selectors so they rank below any attribute-based option while
    // still remaining available when nothing else resolves.
    if (candidate.isStable === false) score -= 90;

    // Comprehensive strategy priority scores
    const strategyScores = {
      'ID': 95,
      'data-testid': 90,
      'name': 85,
      'aria-label': 80,
      'aria-labelledby': 78,
      'type+placeholder': 75,
      'placeholder': 70,
      'Vue': 68,
      'Angular': 67,
      'React': 66,
      'Svelte': 65,
      'Solid': 64,
      'single-class': 60,
      'parent-id + child': 55,
      'text-exact': 50,
      'XPath (Semantic)': 48,
      'relative-xpath (id)': 50,
      'parent-class + child': 45,
      'text-content': 40,
      'ID (auto-generated)': 40,
      'ID (XPath)': 38,
      'multi-class': 35,
      'relative-xpath (role)': 30,
      'tag-only': 25,
      'nth-of-type': 20,
      'absolute-xpath': 10,
      'fallback': 1
    };

    score += strategyScores[candidate.strategy] || 0;

    // Apply penalty if exists
    if (candidate.penalty) score -= candidate.penalty;

    // Penalize long selectors
    if (candidate.length > 100) score -= 20;
    else if (candidate.length > 50) score -= 10;

    // Prefer CSS over XPath (generally more readable)
    if (candidate.type.startsWith('css')) score += 5;

    return score;
  }

  _getFallbackSelector(element) {
    const xpath = this._generateAbsoluteXPath(element);
    return {
      selector: xpath,
      type: 'xpath-absolute',
      strategy: 'fallback',
      isUnique: true,
      length: xpath.length,
      score: 1
    };
  }

  // ==================== Field Name Extraction ====================

  extractFieldName(element) {
    const sources = [
      () => element.getAttribute('aria-label'),
      () => element.getAttribute('aria-labelledby') && this._getTextFromId(element.getAttribute('aria-labelledby')),
      () => element.placeholder,
      () => element.name && !this._isGeneratedId(element.name) ? element.name : null,
      () => element.id && !this._isGeneratedId(element.id) ? element.id : null,
      () => this._getLabelText(element),
      () => element.title,
      () => this.getElementText(element),
      () => element.getAttribute('data-testid')
    ];

    for (const source of sources) {
      try {
        const name = source();
        if (name && name.trim()) {
          // Clean up the field name
          return this._cleanFieldName(name.trim());
        }
      } catch (e) {
        // Continue to next source
      }
    }

    return element.tagName.toLowerCase();
  }

  /**
   * NEW: Clean and format field names for better readability
   */
  /**
   * T-44: escape a page-controlled value for use inside a quoted attribute
   * selector. ID and class strategies already escaped; these didn't, so a
   * data-testid like `a" i], [type="password` built a valid selector that
   * matched a different element (and threw for values with a backslash).
   * @param {*} value
   * @returns {string}
   */
  _attr(value) {
    const text = String(value);
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(text);
    return text.replace(/["\\]/g, '\\$&');
  }

  _cleanFieldName(text) {
    // T-33: the resolver's cleaner keeps acronyms (SSN, IBAN, VAT ID) and
    // splits ACRONYMWord runs; this copy didn't, so fallback and form names
    // came out as "Ssn". Delegate when the resolver is loaded (it always is in
    // the extension — it is injected right after this file).
    if (typeof window !== 'undefined' && window.FieldNameResolver) {
      this._nameCleaner = this._nameCleaner || new window.FieldNameResolver();
      return this._nameCleaner._cleanFieldName(text);
    }
    return text
      .replace(/[*:]/g, '')                          // Remove asterisks and colons
      .replace(/([a-z])([A-Z])/g, '$1 $2')          // camelCase to spaces
      .replace(/[_-]/g, ' ')                         // Underscores and hyphens to spaces
      .replace(/\s+/g, ' ')                          // Multiple spaces to single
      .split(' ')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())  // Title Case
      .join(' ')
      .trim();
  }

  getElementText(element) {
    if (!element) return '';

    const tag = element.tagName.toLowerCase();

    if (tag === 'input') {
      const type = (element.type || '').toLowerCase();
      // Button-like inputs: value is an author-provided label, not user data.
      if (type === 'button' || type === 'submit' || type === 'reset') {
        return element.value || '';
      }
      // PRIVACY (P0-4): never return element.value for data-entry inputs —
      // this string flows into step.targetLabel and step.selector.text
      // UNREDACTED (passwords, SSNs, emails). Use author-provided text only.
      return element.placeholder || element.getAttribute('aria-label') || '';
    }

    if (tag === 'textarea') {
      // textContent of a textarea is its (possibly user-edited) value — same
      // privacy rule as inputs: author-provided text only.
      return element.placeholder || element.getAttribute('aria-label') || '';
    }

    // An editor's text is what the user typed: the same privacy rule.
    if (TestSnapperEditors.isEditor(element)) {
      return element.getAttribute('aria-label') || '';
    }
    if (TestSnapperEditors.holdsSecret(element)) return TestSnapperEditors.textOutside(element).slice(0, 50);

    if (tag === 'button') {
      return (element.innerText || element.textContent || '').trim();
    }

    const text = (element.innerText || element.textContent || '').trim();
    return text.length > 50 ? text.substring(0, 50) + '...' : text;
  }

  _getLabelText(element) {
    if (element.id) {
      const label = document.querySelector(`label[for="${this._attr(element.id)}"]`);
      if (label) {
        return label.innerText || label.textContent;
      }
    }

    const parentLabel = element.closest('label');
    if (parentLabel) {
      return parentLabel.innerText || parentLabel.textContent;
    }

    let prev = element.previousElementSibling;
    while (prev) {
      if (prev.tagName.toLowerCase() === 'label') {
        return prev.innerText || prev.textContent;
      }
      prev = prev.previousElementSibling;
    }

    return null;
  }

  _getTextFromId(id) {
    const element = document.getElementById(id);
    return element ? (element.innerText || element.textContent || '').trim() : null;
  }

  isInteractable(element) {
    if (!element) return false;

    const tag = element.tagName.toLowerCase();
    const interactableTags = ['input', 'button', 'select', 'textarea', 'a'];

    if (interactableTags.includes(tag)) {
      return true;
    }

    if (element.onclick || element.getAttribute('onclick')) {
      return true;
    }

    const role = element.getAttribute('role');
    if (role && ['button', 'link', 'checkbox', 'radio', 'tab'].includes(role)) {
      return true;
    }

    return false;
  }

  /**
   * Cache management
   */
  clearCache() {
    const stats = this.getCacheStats();
    this.selectorCache = new WeakMap();
    this.cacheHits = 0;
    this.cacheMisses = 0;
    window.Logger?.info('Selector cache cleared:', stats);
  }

  getCacheStats() {
    const total = this.cacheHits + this.cacheMisses;
    const hitRate = total > 0 ? ((this.cacheHits / total) * 100).toFixed(1) : 0;
    return {
      hits: this.cacheHits,
      misses: this.cacheMisses,
      total: total,
      hitRate: hitRate + '%'
    };
  }
}

// Make globally available for content script
if (typeof window !== 'undefined') {
  window.SelectorEngine = SelectorEngine;
  window.TestSnapperEditors = TestSnapperEditors;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SelectorEngine };
}

} // end of FUNC-001 guard: if (!window.SelectorEngine)
