/**
 * Content Script - Modal state management + session recovery
 */

// Shared design-system palette constants — "Steel & Slate" tokens
var TS_BLUE = '#4A7FB5';
var TS_BLUE_DARK = '#3A6699';
var TS_SLATE_900 = '#1E293B';
var TS_SLATE_700 = '#334155';

// Guard against duplicate initialization on re-injection.
// Background.js pings before injecting so re-injection shouldn't happen,
// but as a belt-and-suspenders measure we also guard here.
// 'var' declarations don't throw SyntaxError on re-injection, but their initializers
// DO re-run, which would reset isRecording to false and orphan the old state.
// Solution: skip all initializer assignments if already initialized.

var selectorEngine;
var redactor;
var fieldNameResolver;
var isRecording;
var currentSessionId;
var highlightOverlay;
var floatingPanelContainer;
var timerInterval;
var recordingSeconds;
var isPaused;
var eventListenerController;
var isModalOpen;
var modalTimeout;
var navigationCheckInterval;
var sessionValidationInterval;
var autoScreenshotInterval;
// Track last interactions to prevent duplicates
var lastInteraction;
// Pending input timeouts per element
var pendingInputs;
// Modal queue system
var modalQueue;
var isProcessingModal;
var currentModalId;
var modalStates;
// Steps waiting on the field-name prompt: promise -> saved, and step -> release
var promptedSteps;
var promptReleases;
// True while Stop is flushing: new prompts answer "Name later" at once
var settlingPrompts;
var lastNavigationUrl;
var sessionSettings;
// T-50/T-51: per field, the raw text last recorded (or typed while paused), so
// a later 'change' event with the same text records nothing.
var recordedValues;
// T-50: the form an Enter keypress or a submit-button click just submitted;
// the click Chrome synthesises and the submit event belong to that step.
var enterSubmit;
var submitTrigger;
// 1.1.11: live locator capture (only with the Capture locators setting on).
var locatorChecker;

if (!window.__testSnapperInitialized) {
  window.__testSnapperInitialized = true;
  // First injection: initialize all state vars and data structures to default values.
  // On re-injection, var declarations are hoisted (no-op) but this block is skipped,
  // so all values retain their live runtime state from the first injection.
  isRecording = false;
  currentSessionId = null;
  highlightOverlay = null;
  floatingPanelContainer = null;
  timerInterval = null;
  recordingSeconds = 0;
  isPaused = false;
  eventListenerController = null;
  isModalOpen = false;
  modalTimeout = null;
  navigationCheckInterval = null;
  sessionValidationInterval = null;
  autoScreenshotInterval = null;
  lastInteraction = { element: null, action: null, timestamp: 0, value: null };
  pendingInputs = new Map();
  modalQueue = [];
  isProcessingModal = false;
  currentModalId = null;
  modalStates = new Map();
  promptedSteps = new Set();
  promptReleases = new WeakMap();
  settlingPrompts = false;
  lastNavigationUrl = '';
  sessionSettings = {};
  recordedValues = new WeakMap();
  enterSubmit = null;
  submitTrigger = null;
}

// Initialize modules
// Check for all required globals. FieldNameResolver absence is tolerated
// (background agent adds it to executeScript list) but SelectorEngine + Redactor
// are mandatory — if either is absent, recording will fail immediately.
function initModules() {
  var missing = [];
  if (!window.SelectorEngine) missing.push('SelectorEngine');
  if (!window.Redactor) missing.push('Redactor');
  // FieldNameResolver is optional but warn if absent
  if (!window.FieldNameResolver) {
    window.Logger?.warn('TestSnapper: FieldNameResolver not loaded — field names may degrade');
  }

  if (missing.length > 0) {
    window.Logger?.warn('TestSnapper: Missing modules:', missing.join(', '));
    return false;
  }

  selectorEngine = new window.SelectorEngine();
  redactor = new window.Redactor();
  window.TestSnapperEditors.isNamedSecret = isSecretField;
  // 1.1.11: optional, like FieldNameResolver; without it steps simply carry no locators.
  locatorChecker = window.LocatorChecker ? new window.LocatorChecker(selectorEngine) : null;
  // Wire the superior FieldNameResolver when present. Cache a single instance
  // (it holds a WeakMap cache) instead of constructing one per resolve() call.
  if (window.FieldNameResolver) {
    try {
      fieldNameResolver = new window.FieldNameResolver(selectorEngine);
    } catch (e) {
      fieldNameResolver = null;
    }
  }
  window.Logger?.info('TestSnapper content script initialized');
  return true;
}

var _modulesInitialized = initModules();
if (!_modulesInitialized) {
  window.Logger?.debug('TestSnapper: Waiting for modules to load...');
  setTimeout(function() {
    if (!initModules()) {
      window.Logger?.error('TestSnapper: Failed to initialize - modules not available');
    }
  }, 100);
}

/**
 * Enhanced field name extraction for better reporting
 */
function getEnhancedFieldName(element) {
  // Prefer the dedicated FieldNameResolver (Shadow DOM, ARIA, form groups,
  // proximity scoring, etc.) when it is loaded. Fall back to the inline
  // heuristics below if the resolver is absent, throws, or returns null.
  let resolverSaidNull = false;
  if (fieldNameResolver) {
    try {
      const resolved = fieldNameResolver.resolve(element);
      if (resolved) return resolved;
      resolverSaidNull = true;
    } catch (e) {
      // Fall through to inline heuristics
    }
  }

  // The resolver returning null is a verdict — "can't name this, ask the
  // user" — not a failure. These inline heuristics used to override it and
  // ended at `element.type`, so every unlabelled text box became "Text"
  // ("Type 'blue' in Text" in the exported document) and the naming prompt
  // never appeared. Keep the fallbacks, but hold each to the same quality bar
  // the resolver applies: "Email" (type="email") passes, "Text" does not.
  const accept = (raw) => {
    if (!raw) return null;
    const cleaned = cleanFieldName(raw);
    if (!cleaned) return null;
    if (fieldNameResolver && typeof fieldNameResolver._isQualityName === 'function' &&
        !fieldNameResolver._isQualityName(cleaned)) return null;
    return cleaned;
  };

  const labelledBy = element.getAttribute('aria-labelledby');
  const labelledByEl = labelledBy ? document.getElementById(labelledBy) : null;
  // If the resolver ran and said null, it has already judged label,
  // placeholder, ARIA, name, id and nearby text — retrying them here would just
  // override its verdict (e.g. accept the "you@company.com" placeholder it
  // deliberately rejected, Q-7). The input type is the one signal it does not
  // use. The full list remains for when the resolver is missing or threw.
  const candidates = resolverSaidNull ? [() => element.type] : [
    () => findAssociatedLabel(element),
    () => element.placeholder,
    () => element.getAttribute('aria-label'),
    () => labelledByEl && labelledByEl.textContent,
    () => element.name,
    () => element.id,
    () => element.type,
    () => findNearbyText(element),
    () => selectorEngine.extractFieldName(element)
  ];
  for (const candidate of candidates) {
    const name = accept(candidate());
    if (name) return name;
  }
  return null;
}

function findAssociatedLabel(element) {
  if (element.id) {
    const label = document.querySelector(`label[for="${element.id}"]`);
    if (label) return label.textContent.trim();
  }

  const parentLabel = element.closest('label');
  if (parentLabel) {
    const clone = parentLabel.cloneNode(true);
    const inputs = clone.querySelectorAll('input, select, textarea');
    inputs.forEach(input => input.remove());
    return clone.textContent.trim();
  }

  let sibling = element.previousElementSibling;
  while (sibling) {
    if (sibling.tagName.toLowerCase() === 'label') {
      return sibling.textContent.trim();
    }
    sibling = sibling.previousElementSibling;
  }

  return null;
}

function findNearbyText(element) {
  let parent = element.parentElement;
  let depth = 0;

  while (parent && depth < 2) {
    const textNodes = Array.from(parent.childNodes).filter(
      node => node.nodeType === Node.TEXT_NODE && node.textContent.trim()
    );

    if (textNodes.length > 0) {
      return textNodes[0].textContent.trim();
    }

    // Use filter instead of :has() — requires Chrome 105+ which exceeds minimum_chrome_version (LOW-011)
    const labelCandidates = Array.from(parent.querySelectorAll('span, div, p'))
      .filter(el => el.tagName !== 'DIV' || el.children.length === 0);
    for (const candidate of labelCandidates) {
      const text = candidate.textContent.trim();
      if (text && text.length < 50 && !candidate.contains(element)) {
        return text;
      }
    }

    parent = parent.parentElement;
    depth++;
  }

  return null;
}

function cleanFieldName(text) {
  if (!text) return '';

  // Prefer the resolver's cleaning logic so names stay consistent with the
  // primary resolve() path. Fall back to the inline implementation below.
  if (fieldNameResolver && typeof fieldNameResolver._cleanFieldName === 'function') {
    try {
      return fieldNameResolver._cleanFieldName(text);
    } catch (e) {
      // Fall through to inline cleaning
    }
  }

  return text
    .trim()
    .replace(/[*:]/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ')
    .trim();
}

function getSuggestedFieldName(element, selector) {
  if (selector?.css) {
    const css = selector.css;

    const idMatch = css.match(/#([a-zA-Z0-9_-]+)/);
    if (idMatch) return cleanFieldName(idMatch[1]);

    const classMatch = css.match(/\.([a-zA-Z0-9_-]+)/);
    if (classMatch) return cleanFieldName(classMatch[1]);

    const nameMatch = css.match(/\[name="([^"]+)"\]/);
    if (nameMatch) return cleanFieldName(nameMatch[1]);
  }

  return cleanFieldName(element.tagName + ' ' + (element.type || 'Field'));
}


/**
 * UX-002: Unified page theme detection.
 * Handles transparent/semi-transparent backgrounds by falling back to
 * documentElement, checks prefers-color-scheme media query, and defaults to 'light' when alpha is negligible.
 * @returns {'light'|'dark'}
 */
function detectPageTheme() {
  try {
    function parseRgba(colorStr) {
      var m = colorStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!m) return null;
      return {
        r: parseInt(m[1], 10),
        g: parseInt(m[2], 10),
        b: parseInt(m[3], 10),
        a: m[4] !== undefined ? parseFloat(m[4]) : 1
      };
    }

    function luminance(r, g, b) {
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }

    // Try body first
    var bodyBg = getComputedStyle(document.body).backgroundColor;
    var bodyColor = parseRgba(bodyBg);

    if (bodyColor && bodyColor.a >= 0.1) {
      // Semi-transparent: blend over white (255,255,255) before computing luminance
      var a = bodyColor.a;
      var r = Math.round(bodyColor.r * a + 255 * (1 - a));
      var g = Math.round(bodyColor.g * a + 255 * (1 - a));
      var b = Math.round(bodyColor.b * a + 255 * (1 - a));
      return luminance(r, g, b) < 0.5 ? 'dark' : 'light';
    }

    // Body is transparent — try documentElement
    var htmlBg = getComputedStyle(document.documentElement).backgroundColor;
    var htmlColor = parseRgba(htmlBg);
    if (htmlColor && htmlColor.a >= 0.1) {
      var a2 = htmlColor.a;
      var r2 = Math.round(htmlColor.r * a2 + 255 * (1 - a2));
      var g2 = Math.round(htmlColor.g * a2 + 255 * (1 - a2));
      var b2 = Math.round(htmlColor.b * a2 + 255 * (1 - a2));
      return luminance(r2, g2, b2) < 0.5 ? 'dark' : 'light';
    }

    // Both transparent — check prefers-color-scheme media query
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }

    // Default to light (most pages are light)
    return 'light';
  } catch(e) {
    return 'light';
  }
}

function showManualEntryModal(element, action, stepData) {
  return queueModal(element, action, stepData);
}

/**
 * Queue-based modal system
 */
async function queueModal(element, action, stepData) {
  // Stop is flushing: don't open a prompt nobody will answer.
  if (settlingPrompts) return null;

  const modalId = `modal_${Date.now()}_${Math.random()}`;

  return new Promise((resolve) => {
    modalQueue.push({
      id: modalId,
      element,
      action,
      stepData,
      resolve
    });

    // Process queue if not already processing
    if (!isProcessingModal) {
      processModalQueue();
    }
  });
}

async function processModalQueue() {
  if (modalQueue.length === 0) {
    isProcessingModal = false;
    return;
  }

  isProcessingModal = true;
  const modalRequest = modalQueue.shift();
  currentModalId = modalRequest.id;

  try {
    const result = await showManualEntryModalInternal(
      modalRequest.element,
      modalRequest.action,
      modalRequest.stepData,
      modalRequest.id
    );
    modalRequest.resolve(result);
  } catch (error) {
    window.Logger?.error('Modal error:', error);
    modalRequest.resolve(null);
  }

  currentModalId = null;

  // Process next item directly; no setTimeout needed since processModalQueue
  // is async and each modal awaits the previous one before returning.
  processModalQueue();
}

function closeModalById(modalId, result) {
  var state = modalStates.get(modalId);
  if (!state) return;

  // New modals use shadow DOM and expose _closeWithRestore
  if (state._closeWithRestore) {
    state._closeWithRestore(result);
    return;
  }

  // Legacy path (kept for safety)
  if (state.timeout) {
    clearTimeout(state.timeout);
  }

  if (state.shadowHost && state.shadowHost.parentNode) {
    state.shadowHost.remove();
  } else if (state.overlay && state.overlay.parentNode) {
    state.overlay.style.animation = 'testsnapper-fadeOut 0.2s ease-out';
    setTimeout(function() { state.overlay.remove(); }, 200);
  }

  if (state.resolver) {
    state.resolver(result);
  }

  modalStates.delete(modalId);
}

/**
 * Internal modal implementation with unique ID tracking.
 * Wrapped in Shadow DOM to isolate styles from host page.
 * Uses detectPageTheme() helper.
 * Resets 30s timeout on typing; submits typed value on timeout; ARIA + focus trap.
 * Uses TS_BLUE palette constants.
 */
function showManualEntryModalInternal(element, action, stepData, modalId) {
  return new Promise(function(resolve) {
    // Track the element that triggered the modal so focus can be restored on close
    var previouslyFocused = document.activeElement;

    // Create modal state
    var state = {
      id: modalId,
      resolver: resolve,
      step: stepData,
      timeout: null,
      shadowHost: null
    };

    modalStates.set(modalId, state);

    // Use shared detectPageTheme() helper (handles transparent body, alpha blending)
    var modalTheme = detectPageTheme();
    var isLight = modalTheme === 'light';
    // UX-019: dark surfaces use the TS_SLATE palette (defined at top of file)
    // instead of one-off hex, so the injected UI matches the extension's own theme.
    var modalBg = isLight ? '#ffffff' : TS_SLATE_900;
    var modalBorder = isLight ? '#dee2e6' : TS_SLATE_700;
    var modalShadow = isLight ? '0 10px 25px -5px rgba(0,0,0,0.1)' : '0 10px 25px -5px rgba(0,0,0,0.5)';
    var textPrimary = isLight ? '#212529' : '#ececef';
    // T-21: was #868e96 (3.3:1 on white) / #71717a (3.0:1 on slate-900) for
    // the explanation text and the Skip button; both now clear 4.5:1.
    var textMuted = isLight ? '#5f666d' : '#a1a1aa';
    var borderColor = isLight ? '#dee2e6' : TS_SLATE_700;
    var inputBg = isLight ? '#ffffff' : TS_SLATE_900;
    var cancelHoverBg = isLight ? '#e9ecef' : TS_SLATE_700;

    // Create Shadow DOM host so styles don't leak into/from host page
    var shadowHost = document.createElement('div');
    shadowHost.id = 'testsnapper-modal-host-' + modalId;
    // Position the host so the shadow overlay can be fixed inside it
    shadowHost.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483646;';
    var shadow = shadowHost.attachShadow({ mode: 'open' });
    state.shadowHost = shadowHost;

    // Inject keyframes + reset CSS inside shadow root (no host-page pollution)
    var style = document.createElement('style');
    style.textContent = [
      /* CSS reset to prevent host-page inheritance */
      ':host { all: initial; }',
      '*, *::before, *::after { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; font-size: 14px; line-height: 1.5; text-transform: none; }',
      /* Keyframes prefixed with testsnapper- so they never collide with host animations */
      '@keyframes testsnapper-fadeIn { from { opacity: 0; } to { opacity: 1; } }',
      '@keyframes testsnapper-slideUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }',
      '@keyframes testsnapper-fadeOut { from { opacity: 1; } to { opacity: 0; } }',
      '.ts-overlay { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; animation: testsnapper-fadeIn 0.15s ease; }',
      '.ts-modal { background: ' + modalBg + '; border: 1px solid ' + modalBorder + '; padding: 24px; border-radius: 10px; width: min(440px, 90vw); box-shadow: ' + modalShadow + '; animation: testsnapper-slideUp 0.15s ease; }',
      '.ts-heading { margin: 0 0 8px 0; color: ' + textPrimary + '; font-size: 16px; font-weight: 600; }',
      '.ts-desc { color: ' + textMuted + '; margin: 0 0 20px 0; font-size: 13px; line-height: 1.5; }',
      '.ts-input { width: 100%; padding: 8px 12px; border: 1px solid ' + borderColor + '; border-radius: 6px; font-size: 13px; color: ' + textPrimary + '; background: ' + inputBg + '; margin-bottom: 20px; transition: border-color 0.15s ease, box-shadow 0.15s ease; outline: none; }',
      '.ts-input:focus { border-color: ' + TS_BLUE + '; box-shadow: 0 0 0 3px ' + (isLight ? 'rgba(74,127,181,0.15)' : 'rgba(74,127,181,0.2)') + '; }',
      '.ts-actions { display: flex; gap: 8px; justify-content: flex-end; }',
      '.ts-btn { padding: 8px 16px; border-radius: 6px; font-size: 13px; font-weight: 500; cursor: pointer; transition: background 0.15s ease; }',
      '.ts-btn-cancel { border: 1px solid ' + borderColor + '; background: transparent; color: ' + textMuted + '; }',
      '.ts-btn-cancel:hover { background: ' + cancelHoverBg + '; }',
      // T-21: white on TS_BLUE was 4.2:1; TS_BLUE_DARK is 5.9:1.
      '.ts-btn-confirm { border: none; background: ' + TS_BLUE_DARK + '; color: #fff; }',
      '.ts-btn-confirm:hover { background: #2F5580; }'
    ].join('\n');

    var overlayDiv = document.createElement('div');
    overlayDiv.className = 'ts-overlay';

    var headingId = 'ts-heading-' + modalId;
    var inputId = 'ts-input-' + modalId;
    var cancelId = 'ts-cancel-' + modalId;
    var confirmId = 'ts-confirm-' + modalId;

    var modalDiv = document.createElement('div');
    modalDiv.className = 'ts-modal';
    // ARIA dialog semantics
    modalDiv.setAttribute('role', 'dialog');
    modalDiv.setAttribute('aria-modal', 'true');
    modalDiv.setAttribute('aria-labelledby', headingId);

    var h3 = document.createElement('h3');
    h3.id = headingId;
    h3.className = 'ts-heading';
    h3.textContent = 'Enter Field Name';
    var p = document.createElement('p');
    p.className = 'ts-desc';
    p.textContent = 'TestSnapper couldn\'t automatically detect the field name for this ';
    var strong = document.createElement('strong');
    strong.textContent = action;
    p.appendChild(strong);
    // UX copy: say what the name is FOR, and that skipping keeps the step.
    p.appendChild(document.createTextNode(' action. A name makes the exported document readable — or name it later on the review page.'));
    var inp = document.createElement('input');
    inp.id = inputId;
    inp.className = 'ts-input';
    inp.type = 'text';
    inp.placeholder = 'e.g., Username, Email Address, Submit Button...';
    inp.setAttribute('aria-label', 'Field name');
    var actions = document.createElement('div');
    actions.className = 'ts-actions';
    var skipBtn = document.createElement('button');
    skipBtn.id = cancelId;
    skipBtn.className = 'ts-btn ts-btn-cancel';
    // F-4: was "Skip", which read as discarding and (until now) did.
    skipBtn.textContent = 'Name later';
    var okBtn = document.createElement('button');
    okBtn.id = confirmId;
    okBtn.className = 'ts-btn ts-btn-confirm';
    okBtn.textContent = 'Save name';
    actions.appendChild(skipBtn);
    actions.appendChild(okBtn);
    modalDiv.appendChild(h3);
    modalDiv.appendChild(p);
    modalDiv.appendChild(inp);
    modalDiv.appendChild(actions);

    overlayDiv.appendChild(modalDiv);
    shadow.appendChild(style);
    shadow.appendChild(overlayDiv);
    // T-23: <html>, not <body> — a transform/filter on body would re-anchor
    // position: fixed and shrink the overlay to the body box.
    document.documentElement.appendChild(shadowHost);

    var input = shadow.getElementById(inputId);
    var cancelBtn = shadow.getElementById(cancelId);
    var confirmBtn = shadow.getElementById(confirmId);

    // Enhanced closeWithRestore that restores focus
    function closeWithRestore(result) {
      // Restore focus to triggering element
      if (previouslyFocused && previouslyFocused.focus) {
        try { previouslyFocused.focus(); } catch(e) { /* ignore */ }
      }
      var st = modalStates.get(modalId);
      if (!st) return;
      if (st.timeout) clearTimeout(st.timeout);
      if (st.shadowHost && st.shadowHost.parentNode) {
        overlayDiv.style.animation = 'testsnapper-fadeOut 0.2s ease-out';
        setTimeout(function() { if (st.shadowHost.parentNode) st.shadowHost.remove(); }, 200);
      }
      if (st.resolver) st.resolver(result);
      modalStates.delete(modalId);
    }
    state.overlay = { parentNode: shadowHost.parentNode ? shadowHost : null, remove: function() { shadowHost.remove(); } };
    // Override closeModalById for this modal to use shadow host removal
    state._closeWithRestore = closeWithRestore;

    // Focus input
    setTimeout(function() { if (input) input.focus(); }, 100);

    // Tab focus trap (input → skip → confirm → back to input)
    var focusableEls = [input, cancelBtn, confirmBtn];
    overlayDiv.addEventListener('keydown', function(e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var idx = focusableEls.indexOf(shadow.activeElement);
        var next = e.shiftKey
          ? focusableEls[(idx - 1 + focusableEls.length) % focusableEls.length]
          : focusableEls[(idx + 1) % focusableEls.length];
        next.focus();
      }
    });

    // A-5 (WCAG 2.2.1 Timing Adjustable): this dialog used to self-destruct
    // after 30s and DISCARD the step. The timer reset only on 'input' events,
    // so a screen-reader user reading the dialog with a virtual cursor — or
    // anyone who simply read it carefully — fired none and lost their work
    // mid-sentence, with nothing announced. There is no warning, no extend, and
    // no way to switch it off, which is a Level A failure.
    //
    // The dialog already has Skip, Escape and Confirm; a timer adds nothing but
    // data loss, so it is gone. resetTimeout() is kept as a no-op shim because
    // it is called from several places below.
    function resetTimeout() { /* intentionally empty — see A-5 above */ }

    confirmBtn.onclick = function() {
      var value = input ? input.value.trim() : '';
      closeWithRestore(value || null);
    };

    cancelBtn.onclick = function() {
      closeWithRestore(null);
    };

    // A-8 (WCAG 2.1.2): Escape was bound only to the input, so tabbing to Skip
    // or Confirm disarmed it and the only way out was a mouse. Bind it to the
    // whole overlay in the capture phase so it works from any focused control
    // and the host page cannot swallow it first.
    overlayDiv.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelBtn.click();
      }
    }, true);

    if (input) {
      input.onkeydown = function(e) {
        if (e.key === 'Enter') { e.preventDefault(); confirmBtn.click(); }
        else if (e.key === 'Escape') { e.preventDefault(); cancelBtn.click(); }
      };
    }

    // T-22: key events leave the shadow root and bubble to the page's own
    // handlers, so typing a field name on a site with single-key shortcuts
    // ("/", "j", "k", "?") scrolled or navigated the page being recorded.
    // Keep keystrokes typed into this dialog inside it.
    ['keydown', 'keyup', 'keypress'].forEach(function(type) {
      overlayDiv.addEventListener(type, function(e) { e.stopPropagation(); });
    });

    resetTimeout();
  });
}

/**
 * Process step with modal pause/resume
 */
async function processStepWithManualEntry(element, action, stepData) {
  let fieldName = stepData.fieldName;

  if (!fieldName || fieldName === 'Unknown Field' || fieldName.trim() === '') {
    // T-06: the prompt is a full-viewport overlay appended to THIS frame. In
    // an embedded iframe (payment widget, CRM pane) that blacked out the
    // iframe — often off screen — while the top-frame panel kept reading
    // Recording. Keep the step and let the review page ask for the name.
    // E-6: the user can also choose not to be interrupted at all, and name
    // fields afterwards (review page → filter "Needs a name").
    if (window !== window.top || (sessionSettings && sessionSettings.askFieldNames === false)) {
      window.Logger?.debug('⏭️ Field name not detected — keeping step as "Unnamed field" to name later');
      stepData.fieldName = 'Unnamed field';
      stepData.needsName = true;
      return stepData;
    }

    window.Logger?.debug('⚠️ Field name not detected, requesting manual entry...');

    // Stop must not lose a step whose prompt is still open: flushPendingInputs
    // settles the prompt as "Name later" and waits on this until the step is
    // saved (sendStepToBackground releases it) or dropped.
    let settle;
    const saved = new Promise(function(resolve) { settle = resolve; });
    promptedSteps.add(saved);
    const release = function() { promptedSteps.delete(saved); settle(); };
    promptReleases.set(stepData, release);

    isModalOpen = true;
    updateRecordingIndicator('PAUSED');

    fieldName = await showManualEntryModal(element, action, stepData);

    isModalOpen = false;
    // Only resume if still valid
    if (isRecording && currentSessionId) {
      // Validate session still exists
      const valid = await validateSession();
      if (valid) {
        updateRecordingIndicator('RECORDING');
      } else {
        window.Logger?.error('❌ Session invalidated during modal - stopping recording');
        release();
        stopRecording();
        return null;
      }
    }

    if (!fieldName) {
      // UX F-4: "Skip" used to return null here, and every caller then did
      // `if (!stepData) return;` — so skipping the naming prompt DISCARDED the
      // click or keystroke itself. Every user's mental model of "Skip" is
      // "skip the name, keep the step". Keep it, with a placeholder name the
      // review page lets them edit.
      window.Logger?.debug('⏭️ Field name skipped — keeping step as "Unnamed field"');
      stepData.fieldName = 'Unnamed field';
      stepData.needsName = true;
      return stepData;
    }

    window.Logger?.info('✅ Manual field name entered:', fieldName);
  }

  stepData.fieldName = fieldName;
  return stepData;
}

/**
 * Validate session still exists in background
 */
async function validateSession() {
  if (!currentSessionId) return false;

  try {
    const response = await chrome.runtime.sendMessage({ action: 'getState' });
    if (!response || response.session?.sessionId !== currentSessionId) {
      window.Logger?.error('❌ Session mismatch or background restarted');
      return false;
    }
    return true;
  } catch (error) {
    window.Logger?.error('❌ Failed to validate session:', error);
    return false;
  }
}

function createHighlight(element) {
  removeHighlight();

  const rect = element.getBoundingClientRect();
  highlightOverlay = document.createElement('div');
  highlightOverlay.id = 'testsnapper-highlight';
  highlightOverlay.style.cssText = `
    position: fixed;
    top: ${rect.top}px;
    left: ${rect.left}px;
    width: ${rect.width}px;
    height: ${rect.height}px;
    border: 2px solid ${TS_BLUE};
    background: rgba(74, 127, 181, 0.1); /* UX-019: TS_BLUE tint */
    pointer-events: none;
    z-index: 999999;
    transition: all 0.2s;
  `;

  document.documentElement.appendChild(highlightOverlay); // T-23
  // T-38: remove THIS overlay. The timer used to remove whichever overlay was
  // current, so a second click within a second lost its own highlight early.
  const overlay = highlightOverlay;
  setTimeout(function() {
    overlay.remove();
    if (highlightOverlay === overlay) highlightOverlay = null;
  }, 1000);
}

function removeHighlight() {
  if (highlightOverlay) {
    highlightOverlay.remove();
    highlightOverlay = null;
  }
}

function isDuplicateInteraction(element, action, value = null) {
  const now = Date.now();
  const timeSinceLastAction = now - lastInteraction.timestamp;

  // Smarter duplicate detection with action-specific time windows
  let timeWindow = 500; // Default 500ms

  // T-52: a click handler firing twice for one click does so within a few
  // milliseconds; 300ms swallowed deliberate quick clicks and double-clicks.
  if (action === 'click') {
    timeWindow = 60;
  } else if (action === 'submit') {
    timeWindow = 300;
  }
  // More lenient for typing to handle debouncing
  else if (action === 'type' || action === 'select') {
    timeWindow = 800; // 800ms for typing
  }

  if (lastInteraction.element === element &&
    lastInteraction.action === action &&
    timeSinceLastAction < timeWindow) {

    // Allow if value changed (important for typing; T-52: and a checkbox
    // toggled back within the window)
    if ((action === 'type' || action === 'select' || action === 'check') && value !== lastInteraction.value) {
      return false;
    }

    return true;
  }

  return false;
}

function updateLastInteraction(element, action, value = null) {
  lastInteraction = {
    element: element,
    action: action,
    timestamp: Date.now(),
    value: value
  };
}

function isInputElement(element) {
  const tag = element.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

// ==================== Reading what was typed or chosen ====================

/**
 * The rich-text editor (contenteditable) an element is, or sits in; else null.
 * An editor the user typed in stays one after the page locks it.
 */
function richTextHost(element) {
  return window.TestSnapperEditors.host(element);
}

/** Part of a rich-text editor. A real input inside one is still an input. */
function isRichText(element) {
  return !!richTextHost(element);
}

/** An editor's text as the user sees it, without the invisible characters editors insert. */
function richText(host) {
  var text = typeof host.innerText === 'string' ? host.innerText : host.textContent;
  return (text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\ufeff\r]/g, '')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

var MAX_FILE_NAMES = 5;

/**
 * What was chosen in a file field. Its value is "C:\\fakepath\\" and the first
 * name only: Chrome never tells a page the real folder.
 */
function chosenFiles(element) {
  var files = element.files ? Array.from(element.files) : [];
  if (!files.length) return String(element.value || '').replace(/^.*[\\/]/, '');
  // A folder picker lists every file inside; the folder is what was chosen.
  var inFolder = files[0].webkitRelativePath;
  if (inFolder) return inFolder.split('/')[0];
  var names = files.slice(0, MAX_FILE_NAMES).map(function(f) { return f.name; }).join(', ');
  return files.length > MAX_FILE_NAMES ? names + ' and ' + (files.length - MAX_FILE_NAMES) + ' more' : names;
}

/** What a field holds, before masking: typed text, an editor's text or file names. */
function fieldValue(element) {
  if (element.type === 'file') return chosenFiles(element);
  return isRichText(element) ? richText(element) : element.value;
}

/** Input types with no typed text to hide; their name can't make them a secret. */
var NOT_TYPED_TYPES = ['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'hidden', 'range', 'color'];

/** Whether a field's value must be hidden whole, whatever it says. */
function isSecretField(element) {
  var editor = richTextHost(element);
  var el = editor || element;
  if (redactor.shouldIgnoreField(el)) return true;
  if (editor) {
    if (window.TestSnapperEditors.isSecret(editor)) return true;
  } else if (!/^(input|textarea)$/i.test(el.tagName) || NOT_TYPED_TYPES.indexOf(el.type) !== -1) {
    return false;
  }
  // The name the step will show can come from a label the page didn't link to
  // the field ("Password" above it), which the redactor doesn't see.
  return redactor._namingIsSensitive((getEnhancedFieldName(el) || '').slice(0, 120));
}

// ==================== What was typed in a rich-text editor ====================
//
// An editor often holds text that isn't the user's: the mail being answered, a
// shared document. A step holds only what was typed, so the editor's text is
// compared before and after each change. That also keeps the text for pages
// that empty or lock the editor on Enter or when the focus leaves.

/**
 * Per editor:
 *   text      its text after the last change seen
 *   start     its text before the typing began
 *   from, to  the part of `text` that was typed
 *   fresh     something was typed since the last step
 *   enter     Enter was the last key: a chat box may now send the text
 *   by        what the user did since `text` was read (an inputType), or ''.
 *             Many editors make the change themselves and no input event says so
 *   selected  the part of `text` the user had selected, which typing replaces, or null
 *   cost, at  how long the last reading took, and when it was
 */
var editorTyping = new WeakMap();
var USER_DELETES = /^(delete|cut)/;
var FORMATS = /^(format|insert(Ordered|Unordered)List|insertHorizontalRule|insertLink)/;
/** Changes that type nothing: formatting, and Undo, which can bring back others' text. */
function typesNothing(by) {
  return FORMATS.test(by) || /^history/.test(by);
}

/** The editor's text now; null when reading it is slow (a very long document) and was just done, unless `must`. */
function readEditor(editor, st, must) {
  var now = performance.now();
  if (st && !must && st.cost > 8 && now - st.at < 500) return null;
  var text = richText(editor);
  if (st) { st.at = performance.now(); st.cost = st.at - now; }
  return text;
}

function startTyping(editor, text) {
  var st = { text: text, start: text, from: 0, to: 0, fresh: false, enter: false, by: '', selected: null, cost: 0, at: 0 };
  editorTyping.set(editor, st);
  window.TestSnapperEditors.remember(editor);
  if (isSecretField(editor)) window.TestSnapperEditors.keepSecret(editor);
  return st;
}

/** A copy of the selection (or cursor) in an editor, or null. */
function selectionIn(editor) {
  var root = editor.getRootNode();
  var selection = (typeof root.getSelection === 'function' ? root : document).getSelection();
  if (!selection || !selection.rangeCount) return null;
  var range = selection.getRangeAt(0).cloneRange();
  return editor.contains(range.startContainer) && editor.contains(range.endContainer) ? range : null;
}

/**
 * Where the selected words are in the editor's text: { start, end }, or null.
 * Line breaks differ between a range's text and innerText, so the other
 * characters are counted.
 */
function selectedPart(editor, text) {
  try {
    var range = selectionIn(editor);
    if (!range || range.collapsed) return null;
    var count = function(s) { return s.replace(/[\s\u200b]/g, '').length; };
    var selected = count(range.toString());
    if (!selected) return null;
    var upTo = range.cloneRange();
    upTo.setStart(editor, 0);
    var last = count(upTo.toString());
    var first = last - selected + 1;
    var part = { start: 0, end: text.length };
    range.selectNodeContents(editor);
    var all = count(range.toString());
    if (selected === all) return part;
    // Hidden words in the page, which innerText leaves out: the counts say nothing.
    if (all !== count(text)) return null;
    for (var i = 0, n = 0; i < text.length && n < last; i++) {
      if (/\s/.test(text[i])) continue;
      if (++n === first) part.start = i;
      if (n === last) part.end = i + 1;
    }
    return part;
  } catch (e) {
    return null;
  }
}

/** How many characters of the editor's text come after the cursor; null when there is no cursor in it. */
function textAfterCursor(editor, text) {
  try {
    var range = selectionIn(editor);
    if (!range) return null;
    range.collapse(false);
    range.setEnd(editor, editor.childNodes.length);
    // Line breaks differ between a range's text and innerText, so count the rest.
    var left = range.toString().replace(/[\s\u200b]/g, '').length;
    var i = text.length;
    while (left > 0 && i > 0) if (/\S/.test(text[--i])) left--;
    return text.length - i;
  } catch (e) {
    return null;
  }
}

/**
 * The one stretch in which two texts differ: old[at..oldEnd] became new[at..newEnd].
 * "hey" typed in front of "hello" could be read as "yhe" after its "he" ("heyhello"
 * against "hello"); the cursor, which follows what was typed, tells which it is.
 */
function changedPart(editor, before, after) {
  var max = Math.min(before.length, after.length);
  var at = 0;
  var tail = 0;
  while (at < max && before[at] === after[at]) at++;
  while (tail < max && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  if (at + tail > max) {
    var cursor = textAfterCursor(editor, after);
    tail = cursor === null ? max - at : Math.min(tail, Math.max(max - at, cursor));
    at = max - tail;
  }
  return { at: at, oldEnd: before.length - tail, newEnd: after.length - tail };
}

/**
 * The part a reading changed. Words typed or pasted over a selection replace
 * all of it: "Draft 2" over "Draft 1" is not just the "2" the texts differ in.
 */
function partOf(editor, st, text) {
  var part = changedPart(editor, st.text, text);
  var selected = st.selected;
  st.selected = null;
  if (selected && st.by && !typesNothing(st.by) && !USER_DELETES.test(st.by)) {
    part.at = Math.min(part.at, selected.start);
    part.oldEnd = Math.max(part.oldEnd, selected.end);
    part.newEnd = part.oldEnd + text.length - st.text.length;
  }
  return part;
}

var MAX_WORD = 100;
// Scripts written without spaces between words (Chinese, Japanese, Thai and
// their neighbours): there a run of letters is a sentence, not a word.
var NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * Widen a part of a text so that it starts and ends with whole words: "15"
 * typed into "150" is recorded as the number now there. Never cuts an emoji.
 */
function wholeWords(text, from, to) {
  var joined = function(i) { // is the character before `i` in one word with the one after it?
    return i > 0 && i < text.length &&
      ![text[i - 1], text[i]].some(function(c) { return /\s/.test(c) || NO_SPACES.test(c); });
  };
  var start = from;
  var end = to;
  while (from - start < MAX_WORD && joined(start)) start--;
  while (end - to < MAX_WORD && joined(end)) end++;
  // Too long for a word (minified code, a long key): leave it at what was typed.
  if (joined(start)) start = from;
  if (joined(end)) end = to;
  var base = Math.max(0, start - MAX_WORD);
  var around = text.slice(base, end + MAX_WORD);
  var pieces = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(around);
  var first = pieces.containing(start - base);
  var last = pieces.containing(end - 1 - base);
  var lastEnd = last.index + last.segment.length;
  if (first.index > 0 || base === 0) start = base + first.index;
  if (lastEnd < around.length || base + lastEnd === text.length) end = base + lastEnd;
  return { from: start, to: end };
}

/** Does a change touch what was typed so far? */
function touchesTyped(st, part) {
  return st.to > st.from && part.at <= st.to && part.oldEnd >= st.from;
}

/** Take a change into account. */
function applyChange(st, text, part) {
  var typed = userMadeIt(st, part);
  var grew = part.newEnd - part.oldEnd;
  if (touchesTyped(st, part)) {
    st.from = Math.min(st.from, part.at);
    st.to = Math.max(st.to, part.oldEnd) + grew;
    // Undoing some of what was typed: a step then shows what is left, as in a text box.
    if (typed || (/^history/.test(st.by) && part.newEnd === part.at)) st.fresh = true;
  } else if (typed && part.newEnd > part.at) {
    st.from = part.at;
    st.to = part.newEnd;
    st.fresh = true;
  } else if (part.oldEnd <= st.from) {
    st.from += grew;
    st.to += grew;
  }
  st.text = text;
}

/**
 * Did the user, not the page, make this change by typing? A deletion adds no text.
 */
function userMadeIt(st, part) {
  if (!st.by || typesNothing(st.by)) return false;
  return !USER_DELETES.test(st.by) || part.newEnd === part.at;
}

/**
 * Did the page take the text away (a chat box that sends it, a field put back
 * as it was)? Then what was typed is `st.text`. Any other change by the page,
 * like a name picked from a list, is part of the text.
 */
function pageTookText(editor, st, text) {
  if (USER_DELETES.test(st.by)) return false;
  if (!text) return true;
  var part = changedPart(editor, st.text, text);
  // Back to the start; but by typing the same letters again, it is the user's.
  if (text === st.start) return !st.by || part.newEnd === part.at;
  if (!st.enter) return false;
  return part.newEnd === part.at && !!st.text.slice(part.at, part.oldEnd).trim();
}

/** Record, as its own step, what was typed up to the last reading. */
function commitAsNoted(editor) {
  if (!pendingInputs.has(editor)) return;
  clearTimeout(pendingInputs.get(editor));
  commitInput(editor, { immediate: true, asNoted: true });
}

function noteChange(editor, st, text) {
  var part = partOf(editor, st, text);
  // Typing went on somewhere else in the text: a step of its own.
  if (st.fresh && userMadeIt(st, part) && part.newEnd > part.at && !touchesTyped(st, part)) commitAsNoted(editor);
  applyChange(st, text, part);
}

/** "- " at the start of a line, which the page turned into a list: the sign was a command, not text. */
function isListSign(st) {
  return !st.enter && /^([-*+>]|\d+[.)]|#{1,6})$/.test(st.text.slice(st.from, st.to).trim());
}

/**
 * Before the user changes an editor: note its text, and what happened to it
 * since the last change. `must`: read it however long that takes.
 */
function noteEditorBefore(editor, must) {
  var st = editorTyping.get(editor);
  var text = readEditor(editor, st, must);
  if (text === null) return;
  if (st && text !== st.text) {
    if (pageTookText(editor, st, text)) {
      if (!isListSign(st)) commitAsNoted(editor); // a new message starts here: keep the one before it apart
      st = null;
    } else {
      noteChange(editor, st, text);
    }
  }
  if (!st) st = startTyping(editor, text);
  st.by = '';
  st.selected = null;
}

/** The cursor may go elsewhere: read a change that was put off first, or the two would be taken for one. */
function noteEditorLeft(editor) {
  var st = editor && editorTyping.get(editor);
  if (st && st.by) noteEditorBefore(editor, true);
}

/** beforeinput, paste and cut, before the page's own handlers. */
function handleBeforeInput(event) {
  if (!isRecording || !selectorEngine || !redactor || isModalOpen || !event.isTrusted) return;
  var editor = richTextHost(deepTarget(event));
  if (!editor) return;
  noteEditorBefore(editor, FORMATS.test(event.inputType || ''));
  var st = editorTyping.get(editor);
  if (!st.by) st.selected = selectedPart(editor, st.text); // else an earlier change is still to be read
  st.by = event.inputType || event.type;
  recordWhenTypingStops(editor);
}

/** After a change by the user. */
function noteEditorInput(editor, event) {
  var st = editorTyping.get(editor);
  if (st && FORMATS.test(event.inputType || '')) {
    st.by = st.by || event.inputType; // typing not read yet stays typing
    noteEditorLeft(editor);
    return;
  }
  var text = readEditor(editor, st);
  if (text === null) { st.by = event.inputType || 'input'; return; }
  if (!st) {
    // The page typed for the user (an emoji button) before any key was
    // pressed: what the editor held before is not known, only what was added.
    st = startTyping(editor, text);
    var added = (event.data || '').trim();
    var end = text.length - (textAfterCursor(editor, text) || 0);
    var at = added ? text.lastIndexOf(added, end - added.length) : -1;
    if (at !== -1) { st.from = at; st.to = at + added.length; st.fresh = true; }
    return;
  }
  st.enter = false;
  st.by = event.inputType || 'input';
  if (text !== st.text) noteChange(editor, st, text);
  st.by = '';
  st.selected = null;
}

/** Before a step is made: a change not read yet may be somewhere else in the text, and is then its own step. */
function noteEditorDone(editor) {
  var st = editorTyping.get(editor);
  if (!st || !st.by) return;
  var text = richText(editor);
  if (text !== st.text && !pageTookText(editor, st, text)) noteChange(editor, st, text);
}

/** What was typed since the last step, or null; a step now has it. */
function takeTyped(editor, asNoted) {
  var st = editorTyping.get(editor);
  if (!st) return null;
  var left = null;
  if (!asNoted) {
    var text = richText(editor);
    if (text !== st.text) {
      // Once the page has locked or removed the editor, its text is the page's.
      var isPages = !st.by && !editor.isContentEditable;
      if (isPages || pageTookText(editor, st, text)) left = text;
      else applyChange(st, text, partOf(editor, st, text));
    }
    st.by = '';
  }
  var from = st.from;
  var to = st.to;
  while (from < to && /\s/.test(st.text[from])) from++;
  while (to > from && /\s/.test(st.text[to - 1])) to--;
  var typed = null;
  if (st.fresh && to > from && !(left !== null && isListSign(st))) {
    var words = wholeWords(st.text, from, to);
    typed = { text: st.text, from: words.from, to: words.to, value: st.text.slice(words.from, words.to) };
  }
  st.fresh = false;
  if (left !== null) startTyping(editor, left);
  return typed;
}

/**
 * Mask what was typed. Half of a card number or address may have been there
 * before: when masking the text as a whole hides something across the edge,
 * the typed half is hidden whole.
 */
function maskTyped(typed, element, isSecret) {
  if (!isSecret) {
    var crosses = [typed.from, typed.to].some(function(edge) {
      var before = typed.text.slice(Math.max(0, edge - 100), edge);
      var after = typed.text.slice(edge, edge + 100);
      return before && after && redactor.maskValue(before + after, element, false) !==
        redactor.maskValue(before, element, false) + redactor.maskValue(after, element, false);
    });
    isSecret = crosses;
  }
  return redactor.maskValue(typed.value, element, isSecret);
}

/**
 * An editor the page has locked is ordinary text again once the user moves on
 * to clicking it, unless it holds a secret. What was typed is recorded first.
 */
function releaseLockedEditor(node) {
  var editor = richTextHost(node);
  if (!editor || editor.isContentEditable) return;
  if (pendingInputs.has(editor)) {
    clearTimeout(pendingInputs.get(editor));
    commitInput(editor, { immediate: true });
  }
  if (isSecretField(editor)) return;
  window.TestSnapperEditors.forget(editor);
  editorTyping.delete(editor);
  // These were worked out without its text.
  selectorEngine.selectorCache?.delete(editor);
  fieldNameResolver?._cache?.delete(editor);
}

/**
 * Record, now, the text still waiting in rich-text editors. An input's change
 * event does this when focus leaves it; editors have none, and without it the
 * click on Send was recorded before the message, or the message was cleared first.
 * @param {Element} [exceptIn] - leave the editor that contains this element
 */
function commitPendingRichText(exceptIn) {
  Array.from(pendingInputs.keys()).forEach(function(element) {
    if (!isRichText(element)) return;
    if (exceptIn && element.isContentEditable && element.contains(exceptIn)) return;
    clearTimeout(pendingInputs.get(element));
    commitInput(element, { immediate: true });
  });
}

function handleFocusOut(event) {
  if (!isRecording || !selectorEngine || !redactor || isModalOpen) return;
  // Moving to something inside the same editor is not leaving it.
  commitPendingRichText(event.relatedTarget);
}

/**
 * Q-3: event.target is the deepest node under the pointer. In any icon-button
 * design system that is an <svg> or its <path>, which has no id, no name, no
 * data-testid and an empty SVGAnimatedString className — so every attribute
 * strategy in the selector engine contributes nothing and the winner is a
 * positional absolute XPath, while the perfectly good [data-testid="save-btn"]
 * one node up is never considered. Normalize to the interactive ancestor.
 */
var INTERACTIVE_ANCESTOR_SELECTOR =
  'button, a, input, select, textarea, label, summary, ' +
  '[role="button"], [role="link"], [role="menuitem"], [role="tab"], ' +
  '[role="option"], [role="checkbox"], [role="radio"], [role="switch"], ' +
  '[onclick], [tabindex]:not([tabindex="-1"])';

/**
 * T-77: a document-level listener sees an event from inside an open shadow
 * root retargeted to the shadow host, a custom element with no value, name
 * or label. composedPath()[0] is the real input. TestSnapper's own UI hosts
 * are left as they are, so their events keep being recognised and skipped.
 */
function deepTarget(event) {
  var t = event && event.target;
  if (!t || !t.shadowRoot || (t.id && t.id.indexOf('testsnapper-') === 0)) return t;
  if (typeof event.composedPath !== 'function') return t;
  var p = event.composedPath();
  return p.length && p[0] && p[0].nodeType === 1 ? p[0] : t;
}

function resolveInteractiveTarget(node) {
  if (!node || typeof node.closest !== 'function') return node;
  var found = node.closest(INTERACTIVE_ANCESTOR_SELECTOR);
  // Inside an editor the paragraph under the pointer is what the user typed,
  // not a control: use the editor, unless this is a link or button in it.
  var editor = richTextHost(node);
  if (editor) return found && found !== editor && editor.contains(found) ? found : editor;
  return found || node;
}

// ==================== Locator capture (1.1.11) ====================
//
// With the Capture locators setting on, each step gets `locators`: locator
// candidates checked on the live page (see locator-checker.js). The check
// runs synchronously inside the capture-phase listeners, so it sees the
// element before the page's own handlers run and before a click navigates.
// (A press-time pre-check was tried and removed: in real Chrome a page that
// replaces the element on mousedown gets no click at all, so it never ran.)
// With the setting off none of this runs and steps are exactly as before.

function locatorCaptureOn() {
  return !!(locatorChecker && sessionSettings && sessionSettings.captureLocators === true);
}

/** Where this frame sits in the top page, for locators of steps inside it. */
function frameContextForLocators() {
  if (window === window.top) return null;
  // Nested first: a deeper frame can have the same address as a frame in the
  // top page, and that frame's locator would lead to the wrong one.
  var nested = false;
  try { nested = window.parent !== window.top; } catch (e) { nested = true; }
  if (nested) return { locator: null, note: 'nested' };
  var info = fieldNameResolver && fieldNameResolver._cachedFrameLocator;
  if (info && info.locator) return { locator: info.locator };
  return { locator: null, note: (info && info.note) || 'unmatched' };
}

/** Text that the privacy masks would change is page data: not used as a locator. */
function maskForLocators(text) {
  return redactor ? redactor.maskValue(text, null, false) : text;
}

function collectLocators(element, checkedAt) {
  var sensitive = false;
  try {
    sensitive = !!redactor && (isInputElement(element) || isRichText(element)) && isSecretField(element);
  } catch (e) { sensitive = true; }
  return locatorChecker.collect(element, {
    checkedAt: checkedAt,
    sensitive: sensitive,
    mask: maskForLocators,
    frame: frameContextForLocators()
  });
}

/**
 * The element a locator should point at. The recorder's target stays as it
 * is (so steps read the same with the setting off), but closest() stops at a
 * shadow boundary: a click on an image inside a web component inside a link
 * resolved to the image. Climb out through shadow hosts to the nearest
 * interactive ancestor, as a test would click it.
 */
function locatorTarget(element) {
  var el = element;
  if (!el || typeof el.matches !== 'function') return element;
  try {
    if (el.matches(INTERACTIVE_ANCESTOR_SELECTOR)) return el;
    var node = el;
    for (var hops = 0; hops < 10; hops++) {
      var root = node.getRootNode ? node.getRootNode() : null;
      if (!root || !root.host) return element;
      var host = root.host;
      var found = host.matches(INTERACTIVE_ANCESTOR_SELECTOR) ? host : host.closest(INTERACTIVE_ANCESTOR_SELECTOR);
      if (found) return found;
      node = host;
    }
  } catch (e) { /* keep the recorder's element */ }
  return element;
}

/** Adds `locators` to a step when the setting is on. Never throws. */
function attachLocators(stepData, element, checkedAt) {
  if (!stepData || !locatorCaptureOn() || !element || element.nodeType !== 1) return;
  element = locatorTarget(element);
  try {
    var result = collectLocators(element, checkedAt);
    if (result) stepData.locators = result;
  } catch (e) {
    window.Logger?.debug('Locator capture skipped:', e);
  }
}

/** A step's own locators, or undefined. For actions that are saved later than they happen. */
function locatorsNow(element, checkedAt) {
  var holder = {};
  attachLocators(holder, element, checkedAt);
  return holder.locators;
}

// Typing is saved 800 ms after the last key, and by then the page may have
// replaced the field (a search box that swaps in a richer one). The field is
// checked at the first key of each burst, and that check is used if it's gone.
var typedLocators = new WeakMap();

function attachTypedLocators(stepData, element, checkedAt) {
  var early = typedLocators.get(element);
  typedLocators.delete(element);
  if (element.isConnected === false && early && locatorCaptureOn()) stepData.locators = early;
  else attachLocators(stepData, element, checkedAt);
}

/** T-50: a control that submits its form when clicked. */
function isSubmitControl(element) {
  if (!element || !element.tagName) return false;
  var tag = element.tagName.toLowerCase();
  var type = (element.getAttribute('type') || '').toLowerCase();
  if (tag === 'button') return type === '' || type === 'submit';
  return tag === 'input' && (type === 'submit' || type === 'image');
}

/** T-51: a click on this is likely to take the browser to another page. */
function mayNavigate(element) {
  if (!element || typeof element.closest !== 'function') return false;
  if (element.closest('a[href]')) return true;
  return isSubmitControl(element) && !!element.form;
}

async function handleClick(event) {
  if (!isRecording || !selectorEngine || !redactor || isModalOpen) return;
  // T-25: ignore events a page script dispatched; only real user input is recorded.
  if (!event.isTrusted) return;
  try {
    releaseLockedEditor(deepTarget(event));
    noteEditorLeft(richTextHost(deepTarget(event)));
    const element = resolveInteractiveTarget(deepTarget(event));

    if (element.id?.startsWith('testsnapper-')) return;
    // A click on empty page space is not a step (it was named after the page's text).
    if (element === document.documentElement || element === document.body) return;
    // A click on a <label> is passed on by the browser to its control, which
    // is recorded (Check / Select / focus); recording the label too doubled it.
    if (element.tagName === 'LABEL' && element.control) return;

    // T-50: the click Chrome synthesises on the submit button when Enter
    // submits a form (detail 0, no pointer) is the Enter step already recorded.
    if (enterSubmit && event.detail === 0 && isSubmitControl(element) &&
        element.form === enterSubmit.form && Date.now() - enterSubmit.at < 1000) {
      return;
    }

    // Text typed just before a click on a toolbar or Send button comes first.
    commitPendingRichText(element);

    if (isInputElement(element) && element.type !== 'radio' && element.type !== 'checkbox' && element.type !== 'submit' && element.type !== 'button') {
      window.Logger?.debug('Skipping click on input field - will capture as type/change');
      return;
    }

    if (isDuplicateInteraction(element, 'click')) {
      window.Logger?.debug('Skipping duplicate click');
      return;
    }

    const selector = selectorEngine.generateSelector(element);
    const fieldName = getEnhancedFieldName(element);
    // Like a click into an unnamed input: the typing that follows is the step.
    if (!fieldName && richTextHost(element) === element) return;

    let action = 'click';
    let value = null;

    if (element.type === 'radio') {
      action = 'select_radio';
      value = element.value;
    } else if (element.type === 'checkbox') {
      action = 'check';
      value = element.checked ? 'checked' : 'unchecked';
    }

    let stepData = {
      action: action,
      selector: selector,
      fieldName: fieldName,
      targetLabel: selectorEngine.getElementText(element),
      url: window.location.href,
      value: value,
      isSensitive: false
    };
    // Before the first await: the page hasn't reacted to the click yet.
    attachLocators(stepData, element, 'click');

    // A click on plain content (no interactive ancestor) with nothing to name
    // it by is empty space, not a step, and must not open the naming prompt.
    if (!stepData.fieldName && !deepTarget(event).closest?.(INTERACTIVE_ANCESTOR_SELECTOR)) return;

    // T-50: this click submits its form; the submit event that follows is
    // part of it, not a separate "Submit the form" step.
    if (isSubmitControl(element) && element.form) submitTrigger = { form: element.form, at: Date.now() };

    // T-51: a click that may navigate (a link, a submit button) can't wait for
    // the naming prompt: the page unloads and the step was lost. Keep it as
    // "Unnamed field" for the review page to name.
    if (mayNavigate(element)) {
      if (!stepData.fieldName) { stepData.fieldName = 'Unnamed field'; stepData.needsName = true; }
    } else {
      stepData = await processStepWithManualEntry(element, action, stepData);
      if (!stepData) return;
    }

    createHighlight(element);
    updateLastInteraction(element, action, value);
    sendStepToBackground(stepData);

    window.Logger?.info('Interaction captured:', action, stepData.fieldName);
  } catch (error) {
    window.Logger?.error('❌ Error capturing click:', error);
    // showErrorNotification('Failed to capture click: ' + error.message);
    // Don't stop recording, just log and continue
  }
}

function showErrorNotification(message) {
  showToastNotification(message, 'error');
}

/**
 * Show toast notification - theme-aware with left border accent.
 * Wrapped in Shadow DOM to isolate styles from host page.
 * Uses detectPageTheme() helper.
 * Uses TS_BLUE palette constants.
 * @param {string} message
 * @param {string} type - 'info' | 'success' | 'warning' | 'error'
 */
function showToastNotification(message, type) {
  if (type === undefined) type = 'info';

  // Remove any existing toast shadow host
  var existingHost = document.getElementById('testsnapper-toast-host');
  if (existingHost) existingHost.remove();

  // Use shared detectPageTheme() helper
  var toastTheme = detectPageTheme();

  // Map legacy color params to types
  if (type && type.charAt(0) === '#') {
    if (type === '#ff4444' || type === '#FF4444') type = 'error';
    else if (type === '#FFA500') type = 'warning';
    else if (type === '#4CAF50' || type === '#333') type = 'info';
    else type = 'info';
  }

  // Use TS_BLUE for info accent
  var accentColors = { info: TS_BLUE, success: '#16a34a', warning: '#d97706', error: '#dc2626' };
  var accentColor = accentColors[type] || accentColors.info;
  var isLt = toastTheme === 'light';

  // Create Shadow DOM host to isolate toast styles from host page
  var shadowHost = document.createElement('div');
  shadowHost.id = 'testsnapper-toast-host';
  shadowHost.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483646;width:0;height:0;';
  var shadow = shadowHost.attachShadow({ mode: 'open' });

  var style = document.createElement('style');
  style.textContent = [
    ':host { all: initial; }',
    '*, *::before, *::after { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; font-size: 13px; line-height: 1.5; text-transform: none; }',
    /* Prefixed keyframe name */
    '@keyframes testsnapper-slideInRight { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: translateX(0); } }',
    // UX-019: TS_SLATE_900/700 instead of one-off dark hex
    '.toast { position: fixed; bottom: 16px; right: 16px; background: ' + (isLt ? '#ffffff' : TS_SLATE_900) + '; color: ' + (isLt ? '#495057' : '#a1a1aa') + '; border: 1px solid ' + (isLt ? '#dee2e6' : TS_SLATE_700) + '; border-left: 3px solid ' + accentColor + '; padding: 12px 16px; border-radius: 8px; font-weight: 500; box-shadow: ' + (isLt ? '0 4px 12px rgba(0,0,0,0.08)' : '0 4px 12px rgba(0,0,0,0.4)') + '; animation: testsnapper-slideInRight 0.2s ease; max-width: 360px; transition: opacity 0.2s ease; }'
  ].join('\n');

  var toastEl = document.createElement('div');
  toastEl.className = 'toast';
  toastEl.textContent = message;

  shadow.appendChild(style);
  shadow.appendChild(toastEl);
  document.documentElement.appendChild(shadowHost); // T-23

  setTimeout(function() {
    toastEl.style.opacity = '0';
    setTimeout(function() { if (shadowHost.parentNode) shadowHost.remove(); }, 200);
  }, 3000);
}

/**
 * Show rate limit feedback
 */
function showRateLimitFeedback() {
  showToastNotification('Screenshot rate limited - please wait a moment', 'warning');
}

/**
 * SEC-002: feedback when a manual screenshot was skipped because a
 * sensitive field (password, etc.) is focused — captureVisibleTab records
 * exactly what's on screen, so this is the same guard already applied to
 * auto-screenshots, now covering the explicit Ctrl+Shift+S action too.
 */
function showSensitiveScreenshotBlockedFeedback() {
  showToastNotification('Screenshot skipped — a password or payment field is focused.', 'warning');
}

/**
 * Record the current typed value of `element` as a 'type' step.
 *
 * Extracted from handleInput's debounce timer so that an action which consumes
 * the typed text — pressing Enter in a search box — can commit it FIRST.
 * Otherwise the 800ms debounce recorded "Press Enter" before the text it
 * submitted, and if Enter navigated away the text was never recorded at all.
 */
async function commitInput(element, opts) {
  // T-50: `immediate` (used by Enter) sends the step synchronously, with no
  // naming prompt and without waiting for the reply, so it goes out before
  // the page's own Enter handler can navigate away.
  var immediate = !!(opts && opts.immediate);
  var isRich = isRichText(element);
  try {
      if (isRich && !(opts && opts.asNoted)) noteEditorDone(element);
      // P2-11: the entry was only deleted on the success path, so the two
      // early returns below (duplicate input, and a skipped/timed-out
      // field-name modal) orphaned it. pendingInputs is keyed by the element
      // OBJECT, so each orphan pinned a live DOM node for the rest of the
      // session — nodes an SPA had since re-rendered away could never be
      // collected. Release it first.
      pendingInputs.delete(element);
      const elementKey = element;
      // In an editor only what was typed counts; it may be gone from the page by now.
      const typed = isRich ? takeTyped(element, !!(opts && opts.asNoted)) : null;
      if (isRich && !typed) return;
      const raw = isRich ? typed.value : fieldValue(element);
      // T-50: nothing new since this field was last recorded.
      if (!isRich && recordedValues.get(element) === raw) return;

      // generateSelector is now called here (deferred), not in the outer scope.
      const selector = selectorEngine.generateSelector(element);
      const fieldName = getEnhancedFieldName(element);

      // Always run the value through redactor to catch PII in generic fields.
      // maskValue() returns the original string unchanged when no patterns match,
      // so this is always safe to call.
      // PERF-017: compute shouldIgnoreField once and pass it in, instead of
      // maskValue computing it internally and this line recomputing it again.
      const isIgnored = isSecretField(element);
      const maskedValue = isRich ? maskTyped(typed, element, isIgnored) : redactor.maskValue(raw, element, isIgnored);
      const isSensitive = maskedValue !== raw || isIgnored;
      const value = maskedValue;

      if (isDuplicateInteraction(element, 'type', value)) {
        window.Logger?.debug('Skipping duplicate input');
        return;
      }

      let stepData = {
        action: 'type',
        selector: selector,
        fieldName: fieldName,
        targetLabel: selectorEngine.getElementText(element),
        url: window.location.href,
        value: value,
        isSensitive: isSensitive
      };
      attachTypedLocators(stepData, element, immediate ? 'key' : 'change');

      // The naming prompt takes the focus, and an editor gets it back with the
      // cursor at the start: the rest of the sentence went in front of it.
      if (immediate || isRich) {
        if (!stepData.fieldName) { stepData.fieldName = 'Unnamed field'; stepData.needsName = true; }
      } else {
        stepData = await processStepWithManualEntry(element, 'type', stepData);
        if (!stepData) return;
      }

      if (!isRich) recordedValues.set(element, raw);
      updateLastInteraction(element, 'type', value);
      const sent = sendStepToBackground(stepData);
      if (!immediate) await sent;
      pendingInputs.delete(elementKey);

      window.Logger?.info('Input captured:', stepData.fieldName, value);
  } catch (error) {
    window.Logger?.error('❌ Error capturing input:', error);
    // Don't stop recording, just log and continue
  }
}

function handleInput(event) {
  // T-51: text typed while paused is not recorded, now or later: it becomes
  // the field's baseline, so the change event after Resume doesn't add it.
  if (isPaused && event.isTrusted && event.target && recordedValues) {
    var pausedTarget = richTextHost(deepTarget(event)) || deepTarget(event);
    if (pendingInputs.has(pausedTarget)) {
      clearTimeout(pendingInputs.get(pausedTarget));
      pendingInputs.delete(pausedTarget);
    }
    // An editor is read afresh when typing goes on after Resume.
    if (isRichText(pausedTarget)) startTyping(pausedTarget, richText(pausedTarget));
    else recordedValues.set(pausedTarget, fieldValue(pausedTarget));
    return;
  }
  if (!isRecording || !selectorEngine || !redactor || isModalOpen) return;
  // T-25: ignore events a page script dispatched; only real user input is recorded.
  if (!event.isTrusted) return;

  const element = richTextHost(deepTarget(event)) || deepTarget(event);
  if (isRichText(element)) noteEditorInput(element, event);
  recordWhenTypingStops(element);
}

function recordWhenTypingStops(element) {
  // Use the element object itself as the Map key to avoid calling
  // generateSelector() synchronously on every keystroke. generateSelector() is
  // deferred to commitInput, where it runs only once per burst.
  if (pendingInputs.has(element)) {
    clearTimeout(pendingInputs.get(element));
  } else if (locatorCaptureOn()) {
    var early = locatorsNow(element, 'change');
    if (early) typedLocators.set(element, early);
  }
  pendingInputs.set(element, setTimeout(() => { commitInput(element); }, 800));
}

// Input types where Enter is not a meaningful "submit this" action.
var ENTER_IGNORED_TYPES = ['checkbox', 'radio', 'button', 'submit', 'reset',
  'file', 'image', 'hidden', 'range', 'color'];

// T-74: Google's and Bing's search boxes are a <textarea> in which Enter runs the search instead of
// starting a new line, so the query and the Enter went unrecorded. Such a box is marked by the page:
// a combobox (search with suggestions), type="search", or an Enter-key hint that submits. Any other
// textarea keeps Enter as a new line.
var ENTER_SUBMIT_HINTS = ['search', 'go', 'send', 'done'];
function textareaSubmitsOnEnter(el) {
  if (!el || el.tagName !== 'TEXTAREA') return false;
  if ((el.getAttribute('role') || '').toLowerCase() === 'combobox') return true;
  if ((el.getAttribute('type') || '').toLowerCase() === 'search') return true;
  return ENTER_SUBMIT_HINTS.indexOf((el.getAttribute('enterkeyhint') || '').toLowerCase()) !== -1;
}

/**
 * Q-1: Enter was never recorded. Inside a <form> it triggers implicit
 * submission, which handleSubmit already records — but the very common
 * JS-driven search box has no form, so "type a term, press Enter" produced the
 * typed text and nothing else, and the document could not be followed.
 *
 * Records Enter only on a single-line input outside a form. Textareas are
 * excluded (Enter there is a newline, not an action), as are modified presses
 * and IME composition.
 */
/**
 * E-5: Escape usually closes a dialog, menu or popover — an interaction a
 * reader of the steps needs to see, so it is recorded like Enter.
 */
function recordEscape(target) {
  try {
    var element = (target && target.nodeType === 1) ? resolveInteractiveTarget(target) : document.body;
    if (element && element.id && element.id.indexOf('testsnapper-') === 0) return;
    if (isDuplicateInteraction(element, 'keypress', 'Escape')) return;
    var onPage = element === document.body || element === document.documentElement;
    var stepData = {
      action: 'keypress',
      selector: onPage ? null : selectorEngine.generateSelector(element),
      fieldName: onPage ? 'Page' : getEnhancedFieldName(element),
      targetLabel: onPage ? '' : selectorEngine.getElementText(element),
      url: window.location.href,
      value: 'Escape',
      isSensitive: false
    };
    if (!onPage) attachLocators(stepData, element, 'key');
    updateLastInteraction(element, 'keypress', 'Escape');
    sendStepToBackground(stepData);
  } catch (error) {
    window.Logger?.error('❌ Error capturing Escape:', error);
  }
}

/** E-5: right-click on an element (context menus are common in admin UIs). */
async function handleContextMenu(event) {
  if (!isRecording || !selectorEngine || !redactor || isModalOpen) return;
  if (!event.isTrusted) return;
  try {
    var element = resolveInteractiveTarget(deepTarget(event));
    if (element.id && element.id.indexOf('testsnapper-') === 0) return;
    if (isDuplicateInteraction(element, 'rightclick')) return;
    var stepData = {
      action: 'rightclick',
      selector: selectorEngine.generateSelector(element),
      fieldName: getEnhancedFieldName(element),
      targetLabel: selectorEngine.getElementText(element),
      url: window.location.href,
      value: null,
      isSensitive: false
    };
    attachLocators(stepData, element, 'rightclick');
    updateLastInteraction(element, 'rightclick', null);
    sendStepToBackground(stepData);
  } catch (error) {
    window.Logger?.error('❌ Error capturing right-click:', error);
  }
}

// E-5: drag-and-drop is one step — "Drag X to Y" — recorded on drop.
var dragSource = null;
// 1.1.11: read when the drag starts; a sortable list has moved the item by the drop.
var dragSourceLocators;

/**
 * What a person would call a dragged item or drop area: its aria-label, else
 * its own short visible text (a card's title), else the usual field name.
 * Cards and columns are rarely labelled form controls, so name/id guesses
 * ("card", "lane-3") are the last resort here.
 */
function dragName(el) {
  if (!el || el.nodeType !== 1) return '';
  var aria = el.getAttribute('aria-label');
  if (aria && aria.trim()) return aria.trim();
  if (richTextHost(el) === el) return getEnhancedFieldName(el) || ''; // its text is what the user typed
  var text = window.TestSnapperEditors.holdsSecret(el) ? window.TestSnapperEditors.textOutside(el)
    : (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  if (text && text.length <= 60) return text;
  return getEnhancedFieldName(el) || '';
}

function handleDragStart(event) {
  if (!isRecording || !event.isTrusted) return;
  var dragFrom = deepTarget(event);
  dragSource = dragFrom && dragFrom.nodeType === 1 ? resolveInteractiveTarget(dragFrom) : null;
  dragSourceLocators = dragSource ? locatorsNow(dragSource, 'drag') : undefined;
}

function handleDrop(event) {
  if (!isRecording || !selectorEngine || !redactor || isModalOpen) return;
  if (!event.isTrusted || !dragSource) return;
  var source = dragSource;
  dragSource = null;
  try {
    var target = resolveInteractiveTarget(deepTarget(event));
    var targetName = dragName(target) || 'drop area';
    var stepData = {
      action: 'drag',
      selector: selectorEngine.generateSelector(source),
      fieldName: dragName(source),
      targetLabel: selectorEngine.getElementText(source),
      url: window.location.href,
      value: targetName,
      isSensitive: false
    };
    if (dragSourceLocators) {
      stepData.locators = dragSourceLocators;
      // Where it was dropped. Over the dragged item itself there is no other target.
      var dropLocators = target !== source ? locatorsNow(target, 'drag') : undefined;
      if (dropLocators) stepData.locators.drop = dropLocators;
    }
    dragSourceLocators = undefined;
    updateLastInteraction(source, 'drag', targetName);
    sendStepToBackground(stepData);
  } catch (error) {
    window.Logger?.error('❌ Error capturing drag and drop:', error);
  }
}

/**
 * E-4: black out every visible field that holds a sensitive value (password,
 * card, ID — and names/addresses when that option is on) so the screenshot
 * does not show what the step text masks. Returns the cover elements; the
 * afterScreenshot handler removes them. Text shown outside form fields is not
 * detected — the Privacy Audit still asks the user to check screenshots.
 */
/**
 * T-77: every form field in the document and in open shadow roots.
 * querySelectorAll does not enter shadow trees, so a password inside a web
 * component was never covered.
 */
function collectFormFields(root, out, depth) {
  out = out || [];
  depth = depth || 0;
  var found = root.querySelectorAll('input, textarea, select, [contenteditable]');
  for (var i = 0; i < found.length; i++) out.push(found[i]);
  if (depth >= 8) return out;
  var all = root.querySelectorAll('*');
  for (var j = 0; j < all.length; j++) {
    var sr = all[j].shadowRoot;
    if (sr && !(all[j].id && all[j].id.indexOf('testsnapper-') === 0)) collectFormFields(sr, out, depth + 1);
  }
  return out;
}

function coverSensitiveFields() {
  var masks = [];
  if (!redactor) return masks;
  var fields = collectFormFields(document);
  if (document.designMode === 'on') fields.push(document.body); // an editor with no attribute to find it by
  window.TestSnapperEditors.secrets().forEach(function(editor) { // or one the page has locked
    if (editor.isConnected && fields.indexOf(editor) === -1) fields.push(editor);
  });
  for (var i = 0; i < fields.length; i++) {
    var el = fields[i];
    var isEditor = richTextHost(el) === el;
    if (!isInputElement(el) && !isEditor) continue; // contenteditable="false", or inside another editor
    if (el.type === 'hidden' || el.type === 'checkbox' || el.type === 'radio' || !fieldValue(el)) continue;
    // T-77: also cover a value the step text would mask (a card number typed
    // into a plainly named field), not only fields named as sensitive. An
    // editor can be the whole page, so one is covered only for its name.
    var ignored = isSecretField(el);
    if (!ignored && (isEditor || el.tagName === 'SELECT' || redactor.maskValue(el.value, el, false) === el.value)) continue;
    var r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > window.innerHeight || r.left > window.innerWidth) continue;
    var mask = document.createElement('div');
    mask.setAttribute('aria-hidden', 'true');
    mask.style.cssText = 'all:initial;position:fixed;z-index:2147483646;box-sizing:border-box;' +
      'left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;' +
      'background:#1f2937;border-radius:4px;display:flex;align-items:center;justify-content:center;' +
      'color:#e5e7eb;font:600 11px system-ui,sans-serif;pointer-events:none;overflow:hidden;white-space:nowrap;';
    mask.textContent = r.width > 110 ? 'Hidden by TestSnapper' : '•••';
    document.documentElement.appendChild(mask);
    masks.push(mask);
  }
  return masks;
}

/** Keys an editor's page may act on by itself: Enter sends the text, Backspace removes it, a shortcut pastes. */
function noteEditorKey(editor, event) {
  if (event.isComposing) return;
  var deletes = event.key === 'Backspace' || event.key === 'Delete';
  if (/^(Arrow|Home|End|Page|Enter)/.test(event.key)) noteEditorLeft(editor);
  if (event.key === 'Enter' || deletes || event.ctrlKey || event.metaKey || !editorTyping.has(editor)) noteEditorBefore(editor);
  var st = editorTyping.get(editor);
  if (event.key === 'Enter') st.enter = true;
  if (deletes) st.by = 'deleteByKey';
}

async function handleKeydown(event) {
  if (!isRecording || !selectorEngine || !redactor || isModalOpen) return;
  // T-25: ignore events a page script dispatched; only real user input is recorded.
  if (!event.isTrusted) return;
  if (event.key === 'Escape' && !event.isComposing) {
    recordEscape(deepTarget(event));
    return;
  }
  const editor = richTextHost(deepTarget(event));
  if (editor) {
    noteEditorKey(editor, event);
    return;
  }
  if (event.key !== 'Enter' || event.isComposing ||
      event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;

  const element = deepTarget(event);
  if (!element) return;
  if (element.tagName === 'INPUT') {
    if (ENTER_IGNORED_TYPES.indexOf((element.type || 'text').toLowerCase()) !== -1) return;
  } else if (!textareaSubmitsOnEnter(element)) {
    return; // T-74: a one-line search textarea is handled like an input; others keep Enter as a new line
  }

  try {
    // Commit the text Enter is acting on, so it precedes the Enter step and
    // survives a navigation. T-50: both steps are sent synchronously. The
    // old code awaited the worker's reply to the text first, and a page that
    // navigates on Enter unloaded before the Enter step was sent.
    if (pendingInputs.has(element)) {
      clearTimeout(pendingInputs.get(element));
      commitInput(element, { immediate: true });
    }

    if (isDuplicateInteraction(element, 'keypress', 'Enter')) return;

    const stepData = {
      action: 'keypress',
      selector: selectorEngine.generateSelector(element),
      fieldName: getEnhancedFieldName(element),
      targetLabel: selectorEngine.getElementText(element),
      url: window.location.href,
      value: 'Enter',
      isSensitive: false
    };
    attachLocators(stepData, element, 'key');
    // No naming prompt: the preceding 'type' step already asked, and a modal
    // here would interrupt the very navigation Enter is triggering.
    if (!stepData.fieldName) { stepData.fieldName = 'Unnamed field'; stepData.needsName = true; }
    updateLastInteraction(element, 'keypress', 'Enter');
    // T-50: in a form, Enter submits it: Chrome clicks the submit button and
    // fires submit. Both are this Enter step (they were recorded as a click
    // the user never made, plus "Submit the form").
    if (element.form) enterSubmit = { form: element.form, at: Date.now() };
    sendStepToBackground(stepData);
    window.Logger?.info('Enter captured:', stepData.fieldName);
  } catch (error) {
    window.Logger?.error('❌ Error capturing Enter:', error);
  }
}

var DEBOUNCED_CHANGE_TYPES = ['date', 'time', 'datetime-local', 'month', 'week'];

async function handleChange(event) {
  if (!isRecording || !selectorEngine || !redactor || isModalOpen) return;
  // T-25: ignore events a page script dispatched; only real user input is recorded.
  if (!event.isTrusted) return;

  try {
    const element = deepTarget(event);

    // T-85: Chrome fires `change` on a date or time field after every segment
    // typed, so "12/03/2026" became four steps (0002-…, 0020-…, 0202-…,
    // 2026-12-03). Debounce these like text input: one step once typing stops.
    if (element && element.tagName === 'INPUT' && DEBOUNCED_CHANGE_TYPES.indexOf(element.type) !== -1) {
      if (pendingInputs.has(element)) clearTimeout(pendingInputs.get(element));
      pendingInputs.set(element, setTimeout(() => { commitInput(element); }, 800));
      return;
    }

    // Use element object as Map key (same as handleInput)
    const elementKey = element;
    if (pendingInputs.has(elementKey)) {
      clearTimeout(pendingInputs.get(elementKey));
      pendingInputs.delete(elementKey);
    }

    const selector = selectorEngine.generateSelector(element);
    const fieldName = getEnhancedFieldName(element);

    let value;
    let action;
    let isSensitive = false;

    // Q-1: these two used to `return` outright, on the assumption that the
    // click handler already covers them. It only covers *mouse* toggles — a
    // keyboard user pressing Space, a label-click routed oddly, or a
    // programmatic "Select all" fired change with no click, and the
    // interaction vanished from the recording. isDuplicateInteraction()
    // downstream suppresses the double-record when a click did also fire.
    if (element.type === 'checkbox') {
      action = 'check';
      value = element.checked ? 'checked' : 'unchecked';
    } else if (element.type === 'radio') {
      // Must match handleClick's action/value for this element exactly, or
      // isDuplicateInteraction() below won't recognise the mouse-driven pair
      // and every clicked radio would be recorded twice.
      action = 'select_radio';
      value = element.value;
    } else if (element.tagName.toLowerCase() === 'select') {
      action = 'select';
      value = element.options[element.selectedIndex]?.text || element.value;
    } else {
      action = 'type';
      // Always run through redactor to catch PII in generic fields.
      // PERF-017: compute shouldIgnoreField once, reuse for both maskValue and isSensitive.
      const raw = fieldValue(element);
      const isIgnored = isSecretField(element);
      const maskedValue = redactor.maskValue(raw, element, isIgnored);
      isSensitive = maskedValue !== raw || isIgnored;
      value = maskedValue;
    }

    // T-50: Chrome fires 'change' on Enter and on blur; text already recorded
    // (or typed while paused, T-51) is not a new step. The old check only
    // compared with the last interaction, which after Enter was the keypress.
    if (action === 'type' && recordedValues.get(element) === fieldValue(element)) return;

    if (isDuplicateInteraction(element, action, value)) {
      window.Logger?.debug('Skipping duplicate change');
      return;
    }

    let stepData = {
      action: action,
      selector: selector,
      fieldName: fieldName,
      targetLabel: selectorEngine.getElementText(element),
      url: window.location.href,
      value: value,
      isSensitive: isSensitive
    };
    attachLocators(stepData, element, 'change');

    if (action === 'type') {
      recordedValues.set(element, fieldValue(element));
      // A text field's change fires as focus leaves it, usually on the
      // mousedown of the next click. Opening the naming prompt then put an
      // overlay under the pointer that swallowed that click (the form never
      // submitted). Keep the step; the review page asks for the name.
      if (!stepData.fieldName) { stepData.fieldName = 'Unnamed field'; stepData.needsName = true; }
    } else {
      stepData = await processStepWithManualEntry(element, action, stepData);
      if (!stepData) return;
    }

    updateLastInteraction(element, action, value);
    sendStepToBackground(stepData);
    window.Logger?.info('Change captured:', stepData.fieldName, value);
  } catch (error) {
    window.Logger?.error('❌ Error capturing change:', error);
    // Don't stop recording, just log and continue
  }
}

function handleSubmit(event) {
  if (!isRecording || !selectorEngine || isModalOpen) return;
  // T-80: a page script can submit a form at any time (requestSubmit(),
  // dispatchEvent) and name the step after anything it likes. Real Enter and
  // submit-button submissions are trusted; T-50 records those.
  if (!event.isTrusted) return;
  // requestSubmit() from page script still fires a *trusted* submit event, so
  // also require a recent real user gesture (transient user activation).
  if (typeof navigator !== 'undefined' && navigator.userActivation &&
      navigator.userActivation.isActive === false) return;

  try {
    const form = event.target;

    // T-50: a submission triggered by a recorded Enter or submit-button click
    // is already in the steps; "Submit the form" after it was noise.
    const now = Date.now();
    if ((enterSubmit && enterSubmit.form === form && now - enterSubmit.at < 1500) ||
        (submitTrigger && submitTrigger.form === form && now - submitTrigger.at < 1500)) {
      updateLastInteraction(form, 'submit');
      return;
    }

    if (isDuplicateInteraction(form, 'submit')) {
      window.Logger?.debug('Skipping duplicate submit');
      return;
    }

    const selector = selectorEngine.generateSelector(form);
    // Name the submit after the button that sent it ("Sign In"). The selector
    // engine's fallback is the form's whole text, which strung every label
    // together ("Username Password Sign In").
    const fieldName = fieldNameResolver && typeof fieldNameResolver.resolveForm === 'function'
      ? fieldNameResolver.resolveForm(form, event.submitter || null)
      : selectorEngine.extractFieldName(form) || 'Form';

    const stepData = {
      action: 'submit',
      selector: selector,
      fieldName: fieldName,
      targetLabel: 'Submit Form',
      url: window.location.href,
      value: null,
      isSensitive: false
    };
    attachLocators(stepData, form, 'submit');

    updateLastInteraction(form, 'submit');
    sendStepToBackground(stepData);
    window.Logger?.info('Submit captured:', fieldName);
  } catch (error) {
    window.Logger?.error('❌ Error capturing submit:', error);
  }
}

function captureNavigation() {
  if (!isRecording || isModalOpen) return;

  const currentUrl = window.location.href;

  // P0-5: captureNavigation owns lastNavigationUrl. Callers must NOT pre-set it,
  // otherwise this guard makes every navigation a no-op (the old interval did
  // exactly that, which killed SPA navigation capture entirely).
  if (currentUrl === lastNavigationUrl) {
    return;
  }
  // A click on href="#" only adds an empty fragment: the page didn't change.
  if (/#$/.test(currentUrl) && currentUrl.slice(0, -1) === String(lastNavigationUrl || '').split('#')[0]) {
    lastNavigationUrl = currentUrl;
    return;
  }

  lastNavigationUrl = currentUrl;

  // "Auto-Capture Screenshots" is the master switch for ALL automatic
  // screenshots. A navigation screenshot is taken only when auto-capture is on
  // AND "Screenshot Before Navigation" is on. If auto-capture is off, the
  // navigate STEP is still recorded, but no screenshot is captured — so
  // disabling auto-capture stops every automatic screenshot.
  const activeEl = document.activeElement;
  const autoCaptureOn = !!(sessionSettings && sessionSettings.autoScreenshot);
  const navOptIn = !sessionSettings || sessionSettings.captureOnNavigation !== false;
  // Suppress when auto-capture is off, the nav sub-option is off, or a sensitive
  // field is active (avoid capturing PII on screen).
  const suppressScreenshot = !autoCaptureOn || !navOptIn ||
    (activeEl && redactor && isSecretField(activeEl));

  const stepData = {
    action: 'navigate',
    selector: null,
    fieldName: 'Page Navigation',
    targetLabel: document.title,
    url: currentUrl,
    value: currentUrl,
    isSensitive: false,
    // Screenshots are separate steps with their own assets — a navigate step
    // never carries one itself.
    hasScreenshot: false,
    // Explicitly mark as non-manual so the background applies
    // rate limiting and does NOT call tabs.update({active:true}) (which yanked
    // focus back to the recorded tab on every SPA navigation).
    isManual: false
  };

  sendStepToBackground(stepData);

  // Take the navigation screenshot only when not suppressed. `trigger:'navigation'`
  // lets the background label it "Navigation Screenshot" (distinct from the
  // periodic "Auto Screenshot"), so the two automatic sources are never conflated.
  if (!suppressScreenshot) {
    chrome.runtime.sendMessage({ action: 'captureScreenshot', isManual: false, trigger: 'navigation' }, function () {
      void chrome.runtime.lastError; // capture may be rate-limited/skipped — fine
    });
  }

  window.Logger?.info('Navigation captured:', currentUrl, suppressScreenshot ? '(screenshot suppressed)' : '');
}

/**
 * Send a step to the background service worker.
 * Retries once after ~1s on 'No active session' (background may still be
 * recovering its state after a service-worker restart). Shows a toast instead of
 * silently calling stopRecording() on the first failure.
 */
function sendStepToBackground(stepData, isRetry) {
  if (isRetry === undefined) isRetry = false;

  // Validate session before sending
  var releasePrompt = function() {
    var release = promptReleases.get(stepData);
    if (release) { promptReleases.delete(stepData); release(); }
  };

  if (!currentSessionId) {
    window.Logger?.error('No active session - cannot send step');
    releasePrompt();
    stopRecording();
    return;
  }

  // Resolves once the background has answered, so flushPendingInputs can
  // tell it the step is stored before recording stops. Callers that don't
  // care about ordering ignore the return value.
  return new Promise(function(resolve) {
  chrome.runtime.sendMessage({
    action: 'addStep',
    stepData: stepData
  }, function(response) {
    resolve();
    releasePrompt();
    if (chrome.runtime.lastError) {
      window.Logger?.error('Failed to send step:', chrome.runtime.lastError);
      if (!isRetry) {
        // Retry once — background may be recovering from SW restart
        setTimeout(function() { sendStepToBackground(stepData, true); }, 1000);
      } else {
        showToastNotification('TestSnapper: Connection lost — stopping recording', 'error');
        stopRecording();
      }
    } else if (response && !response.success) {
      window.Logger?.error('Failed to add step:', response.error);
      // T-36: decide on the code, not the English message.
      if (response.code === 'NO_SESSION') {
        if (!isRetry) {
          // Retry once after delay
          setTimeout(function() { sendStepToBackground(stepData, true); }, 1000);
        } else {
          showToastNotification('TestSnapper: Session lost — stopping recording', 'warning');
          stopRecording();
        }
      } else if (response.code === 'WRONG_TAB') {
        // P0-2: this branch previously fell through to silence, so a whole
        // session's worth of interactions could be dropped without a word.
        // Tear the panel down here too — this tab should never have armed.
        showToastNotification(
          'TestSnapper is recording a different tab — this page is not being captured.',
          'warning'
        );
        stopRecording();
      }
    }
  });
  });
}

/**
 * Commit every input still waiting on its 800ms debounce, right now.
 *
 * Stopping from the popup or the floating panel usually moved focus first,
 * but the stop keyboard shortcut does not, and in every case the stop cleared
 * the timers — so whatever the tester typed just before stopping was lost.
 * The background calls this (via 'flushPendingInputs') before it changes
 * state, and waits for it with a timeout.
 */
function flushPendingInputs() {
  // A field-name prompt that is still open (or queued) holds a step that has
  // not been sent yet. Answer every prompt with "Name later" so each step is
  // kept as "Unnamed field", then wait until those steps are saved. Inputs
  // committed below that need a name get the same answer without a prompt.
  settlingPrompts = true;
  settleOpenPrompts();
  var waits = Array.from(promptedSteps);

  var elements = [];
  pendingInputs.forEach(function(timeoutId, element) {
    clearTimeout(timeoutId);
    elements.push(element);
  });
  var done = function() { settlingPrompts = false; };
  return Promise.all(elements.map(function(element) { return commitInput(element); }).concat(waits))
    .then(done, function(err) { done(); throw err; });
}

/** Resolve the visible prompt and every queued one as "Name later". */
function settleOpenPrompts() {
  // Drain the queue first, or closing the visible prompt would open the next.
  modalQueue.splice(0).forEach(function(request) { request.resolve(null); });
  modalStates.forEach(function(state, modalId) { closeModalById(modalId, null); });
}

function hasPendingWork() {
  return (pendingInputs && pendingInputs.size > 0) ||
    (promptedSteps && promptedSteps.size > 0) ||
    (modalQueue && modalQueue.length > 0);
}

/**
 * Shared setup helper — called from both normal start and the async
 * session-fetch path to avoid the previously broken recursive startRecording call.
 * Aborts old event listeners/intervals before creating new ones.
 */
function _finishStartRecording(sessionId, isRestoring, startTime) {
  // Abort old AbortController before creating a new one to prevent
  // orphaned listeners from a prior injection cycle.
  if (eventListenerController) {
    eventListenerController.abort();
    eventListenerController = null;
  }

  // Clear any existing navigation/heartbeat intervals from a prior cycle
  if (navigationCheckInterval) {
    clearInterval(navigationCheckInterval);
    navigationCheckInterval = null;
  }
  if (sessionValidationInterval) {
    clearInterval(sessionValidationInterval);
    sessionValidationInterval = null;
  }
  if (autoScreenshotInterval) {
    clearInterval(autoScreenshotInterval);
    autoScreenshotInterval = null;
  }

  editorTyping = new WeakMap(); // what was typed before this recording isn't part of it

  // Use AbortController for automatic cleanup
  eventListenerController = new AbortController();
  var signal = eventListenerController.signal;

  document.addEventListener('click', handleClick, { capture: true, signal: signal });
  ['beforeinput', 'paste', 'cut'].forEach(function(type) {
    document.addEventListener(type, handleBeforeInput, { capture: true, signal: signal });
  });
  document.addEventListener('input', handleInput, { capture: true, signal: signal });
  document.addEventListener('change', handleChange, { capture: true, signal: signal });
  document.addEventListener('focusout', handleFocusOut, { capture: true, signal: signal });
  document.addEventListener('submit', handleSubmit, { capture: true, signal: signal });
  document.addEventListener('keydown', handleKeydown, { capture: true, signal: signal });
  // E-5: right-click and drag-and-drop.
  document.addEventListener('contextmenu', handleContextMenu, { capture: true, signal: signal });
  document.addEventListener('dragstart', handleDragStart, { capture: true, signal: signal });
  document.addEventListener('drop', handleDrop, { capture: true, signal: signal });

  // Pre-fetch iframe label context for cross-frame field name resolution (MED-010)
  if (fieldNameResolver && typeof fieldNameResolver.initFrameContext === 'function') {
    fieldNameResolver.initFrameContext();
  }

  // FD-2: event capture must run in every frame (clicks inside iframes are only
  // visible to the iframe's own listeners), but the floating panel, heartbeat,
  // navigation polling, and auto-screenshot interval belong to the TOP frame
  // only. Without this gate, every ad/embed iframe added its own panel and
  // generated junk navigate steps for iframe-internal URL changes.
  if (window !== window.top) {
    window.Logger?.debug('Content script: sub-frame recording (event capture only)');
    return;
  }

  window.Logger?.debug('Starting timer with:', { startTime: startTime, now: Date.now() });
  addRecordingIndicator(startTime);

  // Start session validation heartbeat
  sessionValidationInterval = setInterval(async function() {
    var valid = await validateSession();
    if (!valid) {
      window.Logger?.error('Session validation failed - stopping recording');
      stopRecording();
    }
  }, 15000);

  if (isRestoring) {
    captureNavigation();
  }

  // Start navigation monitoring. captureNavigation() itself checks and updates
  // lastNavigationUrl — do NOT pre-set it here (P0-5: pre-setting it made the
  // equality guard inside captureNavigation skip every SPA navigation).
  lastNavigationUrl = window.location.href;
  navigationCheckInterval = setInterval(function() {
    if (isRecording && !isModalOpen && window.location.href !== lastNavigationUrl) {
      captureNavigation();
    }
  }, 1000);

  // Auto-Capture Screenshots: when enabled, request a (non-manual) screenshot
  // every N seconds while actively recording. Background applies rate limiting
  // and sensitive-field suppression. Paused state no-ops via isRecording.
  if (sessionSettings && sessionSettings.autoScreenshot) {
    var autoSecs = Math.max(1, Math.min(60, parseInt(sessionSettings.screenshotSeconds) || 5));
    autoScreenshotInterval = setInterval(function() {
      if (isRecording && !isModalOpen) {
        chrome.runtime.sendMessage({ action: 'captureScreenshot', isManual: false }, function () {
          void chrome.runtime.lastError; // rate-limited/skipped is fine
        });
      }
    }, autoSecs * 1000);
    window.Logger?.info('Auto-screenshot enabled: every ' + autoSecs + 's');
  }

  window.Logger?.info('Content script: Recording started');
}

/**
 * Accept settings parameter so auto-screenshot works after navigation.
 */
function startRecording(sessionId, isRestoring, startTimeStr, settings) {
  if (isRestoring === undefined) isRestoring = false;
  if (startTimeStr === undefined) startTimeStr = null;
  if (settings === undefined) settings = {};

  if (isRecording) return;

  isRecording = true;
  isPaused = false;
  currentSessionId = sessionId;
  sessionSettings = settings || {};
  // E-7: names and addresses are masked only when the user opts in.
  if (redactor) redactor.maskPersonalData = sessionSettings.maskPersonalData === true;

  if (isRestoring) {
    // Empty lastNavigationUrl lets the restore-path captureNavigation() record
    // the freshly loaded page as a navigate step.
    lastNavigationUrl = '';
  } else {
    lastNavigationUrl = window.location.href;
  }

  if (isRestoring && !startTimeStr) {
    // Async fetch of start time — delegates to _finishStartRecording
    // instead of recursing (which previously hit the isRecording guard and was a no-op).
    window.Logger?.debug('startRecording: Missing startTimeStr during restore, fetching from session...');
    chrome.runtime.sendMessage({ action: 'getSession', sessionId: sessionId }, function(res) {
      if (res && res.session && res.session.createdAt) {
        var t = new Date(res.session.createdAt).getTime();
        _finishStartRecording(sessionId, isRestoring, t);
      } else {
        window.Logger?.warn('Failed to recover start time, defaulting to now');
        _finishStartRecording(sessionId, isRestoring, Date.now());
      }
    });
    return;
  }

  var startTime = Date.now();
  if (startTimeStr) {
    startTime = new Date(startTimeStr).getTime();
  }
  _finishStartRecording(sessionId, isRestoring, startTime);
}

function pauseRecording() {
  if (!isRecording) return;
  isRecording = false;
  isPaused = true;
  updateRecordingIndicator('PAUSED');
  window.Logger?.info('Content script: Recording paused');
}

function resumeRecording() {
  if (isRecording) return;
  isRecording = true;
  isPaused = false;
  editorTyping = new WeakMap(); // what was typed in an editor while paused is not recorded
  updateRecordingIndicator('RECORDING');
  window.Logger?.info('Content script: Recording resumed');
}

function stopRecording() {
  if (!isRecording && !currentSessionId) return;

  isRecording = false;
  isPaused = false;
  isModalOpen = false;
  currentSessionId = null;

  // Clear validation interval
  if (sessionValidationInterval) {
    clearInterval(sessionValidationInterval);
    sessionValidationInterval = null;
  }
  if (autoScreenshotInterval) {
    clearInterval(autoScreenshotInterval);
    autoScreenshotInterval = null;
  }

  pendingInputs.forEach(timeoutId => clearTimeout(timeoutId));
  pendingInputs.clear();

  lastInteraction = { element: null, action: null, timestamp: 0, value: null };

  // Force close any open modal (modals now use shadow host elements)
  modalStates.forEach(function(state, modalId) {
    closeModalById(modalId, null);
  });
  modalStates.clear();
  // Resolve (not just drop) queued prompts so their handlers finish.
  modalQueue.splice(0).forEach(function(request) { request.resolve(null); });
  isProcessingModal = false;

  if (modalTimeout) {
    clearTimeout(modalTimeout);
    modalTimeout = null;
  }

  // Abort all event listeners at once
  if (eventListenerController) {
    eventListenerController.abort();
    eventListenerController = null;
  }

  // Clear navigation interval
  if (navigationCheckInterval) {
    clearInterval(navigationCheckInterval);
    navigationCheckInterval = null;
  }

  removeRecordingIndicator();
  removeHighlight();

  window.Logger?.info('Content script: Recording stopped');
}

/** T-23: move the panel to (x, y), kept inside the viewport. */
function placePanel(container, x, y) {
  const rect = container.getBoundingClientRect();
  const maxX = Math.max(0, window.innerWidth - rect.width);
  const maxY = Math.max(0, window.innerHeight - rect.height);
  container.style.transform = 'none';
  container.style.left = Math.max(0, Math.min(x, maxX)) + 'px';
  container.style.top = Math.max(0, Math.min(y, maxY)) + 'px';
}

/** T-23: remember where the user put the panel, across pages of the recording. */
function savePanelPosition(container) {
  const rect = container.getBoundingClientRect();
  chrome.storage.local.set({ testsnapper_panel_position: { left: Math.round(rect.left), top: Math.round(rect.top) } })
    .catch(function() { /* cosmetic — ignore */ });
}

/** T-23: put a new panel where it was last left, if anywhere. */
function restorePanelPosition(container) {
  chrome.storage.local.get('testsnapper_panel_position').then(function(stored) {
    const pos = stored && stored.testsnapper_panel_position;
    if (pos && typeof pos.left === 'number' && typeof pos.top === 'number' && container.isConnected) {
      placePanel(container, pos.left, pos.top);
    }
  }).catch(function() { /* default centred position */ });
}

function addRecordingIndicator(startTime = Date.now()) {
  if (document.getElementById('testsnapper-control-panel-container')) {
    // Just update the timer if it exists? No, easier to rely on existing one unless we want to force resync.
    // But for navigation, the container is gone, so this runs fresh.
    return;
  }

  const panelContainer = document.createElement('div');
  panelContainer.id = 'testsnapper-control-panel-container';
  const shadow = panelContainer.attachShadow({ mode: 'open' });

  // Use shared detectPageTheme() helper (handles transparent background / alpha).
  // Panel defaults to 'light' (same as modal/toast) instead of inconsistent 'dark'.
  var panelTheme = detectPageTheme();

  const style = document.createElement('style');
  style.textContent = `
    :host {
      /* T-23: the prompt and toast reset inherited styles; the panel didn't,
         so the page's font-size, letter-spacing, text-transform and colour
         leaked into it. */
      all: initial;
      position: fixed;
      top: 16px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      font-size: 13px;
      line-height: 1.4;
    }
    .panel:focus-visible {
      outline: 2px solid ${TS_BLUE};
      outline-offset: 2px;
    }
    /* T-24: no endless pulse for people who asked for less motion. */
    @media (prefers-reduced-motion: reduce) {
      .status-dot { animation: none; }
    }
    .panel {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-radius: 8px;
      cursor: grab;
      user-select: none;
      transition: transform 0.1s;
    }
    .panel.theme-light {
      background: #ffffff;
      border: 1px solid #dee2e6;
      box-shadow: 0 4px 12px rgba(0,0,0,0.08), 0 1px 3px rgba(0,0,0,0.06);
    }
    .panel.theme-dark {
      background: ${TS_SLATE_900};
      border: 1px solid ${TS_SLATE_700};
      box-shadow: 0 4px 12px rgba(0,0,0,0.4);
    }
    .panel:active {
      cursor: grabbing;
    }
    .status-container {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .status-dot {
      width: 6px;
      height: 6px;
      /* Recording = green (was red), per product-owner request. */
      background: #16a34a;
      border-radius: 50%;
      animation: pulse 2s infinite;
    }
    .status-dot.paused {
      background: #d97706;
      animation: none;
    }
    .time-display {
      font-variant-numeric: tabular-nums;
      font-size: 12px;
      font-weight: 500;
      min-width: 35px;
    }
    .theme-light .time-display { color: #495057; }
    .theme-dark .time-display { color: #a1a1aa; }
    .divider {
      width: 1px;
      height: 14px;
    }
    .theme-light .divider { background: #dee2e6; }
    .theme-dark .divider { background: ${TS_SLATE_700}; }
    .controls {
      display: flex;
      gap: 4px;
    }
    .btn {
      background: transparent;
      border: none;
      cursor: pointer;
      padding: 4px;
      border-radius: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .theme-light .btn { color: #5f666d; } /* T-21: match the prompt's muted text */
    .theme-dark .btn { color: #a1a1aa; }
    .theme-light .btn:hover { background: #e9ecef; }
    .theme-dark .btn:hover { background: ${TS_SLATE_700}; }
    .btn:hover.stop { color: #dc2626; }
    .btn:hover.pause { color: #d97706; }
    .btn:hover.resume { color: #16a34a; }
    /* TS_BLUE palette constant via CSS string interpolation */
    .btn:hover.screenshot { color: ${TS_BLUE}; }
    .btn svg {
      width: 16px;
      height: 16px;
      fill: currentColor;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.4; }
    }
  `;

  const panel = document.createElement('div');
  panel.className = 'panel theme-' + panelTheme;

  panel.innerHTML = `
    <div class="status-container">
      <div class="status-dot" id="status-dot"></div>
      <div class="time-display" id="time-display">00:00</div>
    </div>
    <div class="divider"></div>
    <div class="controls">
      <button class="btn pause" id="btn-pause" title="Pause">
        <svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
      </button>
      <button class="btn resume" id="btn-resume" title="Resume" style="display:none">
         <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
      </button>
      <button class="btn screenshot" id="btn-screenshot" title="Screenshot">
           <svg viewBox="0 0 24 24"><path d="M12 12m-3.2 0a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0"/><path d="M9 2L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5s5 2.24 5 5s-2.24 5-5 5z"/></svg>
      </button>
      <button class="btn stop" id="btn-stop" title="Stop">
          <svg viewBox="0 0 24 24"><path d="M6 6h12v12H6z"/></svg>
      </button>
    </div>
  `;

  shadow.appendChild(style);
  shadow.appendChild(panel);
  document.documentElement.appendChild(panelContainer); // T-23
  floatingPanelContainer = panelContainer;
  restorePanelPosition(panelContainer);

  // --- Drag Logic ---
  // On drag start we switch the container from transform-centered positioning
  // to explicit pixel top/left so the panel tracks the cursor smoothly.
  let isDragging = false;
  let initialX;
  let initialY;

  const handleMouseDown = (e, inner) => {
    if ((inner || e.target).closest('button')) return;
    isDragging = true;

    // Get current visual position
    const rect = panelContainer.getBoundingClientRect();

    // Switch to explicit pixel positioning to make dragging easier
    panelContainer.style.transform = 'none';
    panelContainer.style.left = rect.left + 'px';
    panelContainer.style.top = rect.top + 'px';

    initialX = e.clientX - rect.left;
    initialY = e.clientY - rect.top;

    const dragSignal = eventListenerController ? { signal: eventListenerController.signal } : {};
    document.addEventListener('mousemove', handleMouseMove, dragSignal);
    document.addEventListener('mouseup', handleMouseUp, dragSignal);
  };

  const handleMouseMove = (e) => {
    if (!isDragging) return;
    e.preventDefault();

    let x = e.clientX - initialX;
    let y = e.clientY - initialY;

    // Boundary checks to prevent dragging off-screen
    const rect = panelContainer.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width;
    const maxY = window.innerHeight - rect.height;

    x = Math.max(0, Math.min(x, maxX));
    y = Math.max(0, Math.min(y, maxY));

    panelContainer.style.left = `${x}px`;
    panelContainer.style.top = `${y}px`;
  };

  const handleMouseUp = () => {
    if (isDragging) savePanelPosition(panelContainer); // T-23
    isDragging = false;
    document.removeEventListener('mousemove', handleMouseMove);
    document.removeEventListener('mouseup', handleMouseUp);
  };

  // T-66: clicks on the panel are the panel's business, not the page's. A
  // plain click on its Screenshot button moved keyboard focus off the page and
  // told the page "someone clicked outside": a searchable dropdown cleared
  // the text typed into it, open menus closed, and the screenshot showed an
  // empty dropdown. This window-level capture listener runs before any page
  // listener, keeps the press from moving focus, hides it from the page, and
  // runs the panel's own buttons and drag itself.
  const panelActions = {
    'btn-pause': () => chrome.runtime.sendMessage({ action: 'pauseRecording' }),
    'btn-resume': () => chrome.runtime.sendMessage({ action: 'resumeRecording' }),
    'btn-stop': () => chrome.runtime.sendMessage({ action: 'stopRecording' }),
    'btn-screenshot': () => chrome.runtime.sendMessage({ action: 'captureScreenshot' })
  };
  const shieldPanelEvent = (e) => {
    if (!e.isTrusted) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (path.indexOf(panelContainer) === -1) return;
    const inner = path[0] && path[0].nodeType === 1 ? path[0] : panel;
    e.stopImmediatePropagation();
    if (e.type === 'mousedown') {
      e.preventDefault(); // focus stays where the user left it
      if (e.button === 0) handleMouseDown(e, inner);
    } else if (e.type === 'mouseup') {
      if (isDragging) handleMouseUp();
    } else if (e.type === 'click') {
      const button = inner.closest('button');
      if (button && !button.disabled && panelActions[button.id]) panelActions[button.id]();
    }
  };
  const shieldOptions = eventListenerController
    ? { capture: true, signal: eventListenerController.signal } : { capture: true };
  ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'auxclick',
    'contextmenu', 'touchstart', 'touchend'].forEach((type) => {
    window.addEventListener(type, shieldPanelEvent, shieldOptions);
  });

  // T-23: the panel could only be moved with a mouse. It is now focusable
  // (Tab reaches it like any toolbar) and the arrow keys nudge it; Shift moves
  // further. Its position is remembered across pages instead of re-centring
  // over the header on every navigation.
  panel.tabIndex = 0;
  panel.setAttribute('role', 'toolbar');
  panel.setAttribute('aria-label', 'TestSnapper recording controls. Arrow keys move this panel.');
  panel.addEventListener('keydown', (e) => {
    if (e.target !== panel) return; // keys on the buttons keep their normal meaning
    const step = e.shiftKey ? 50 : 10;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = panelContainer.getBoundingClientRect();
    placePanel(panelContainer, rect.left + delta[0], rect.top + delta[1]);
    savePanelPosition(panelContainer);
  });

  // --- Event Wiring ---
  // The buttons are run by shieldPanelEvent above (mouse and keyboard alike).

  // --- Timer ---
  recordingSeconds = Math.floor((Date.now() - startTime) / 1000);
  if (recordingSeconds < 0) recordingSeconds = 0;

  if (timerInterval) clearInterval(timerInterval);
  const timeDisplay = shadow.getElementById('time-display');

  // Initial display
  const mins = Math.floor(recordingSeconds / 60).toString().padStart(2, '0');
  const secs = (recordingSeconds % 60).toString().padStart(2, '0');
  if (timeDisplay) timeDisplay.textContent = `${mins}:${secs}`;

  // Only increment timer when not paused
  timerInterval = setInterval(() => {
    if (!isPaused) {
      recordingSeconds++;
    }
    const timeDisplay = shadow.getElementById('time-display');
    if (timeDisplay) {
      timeDisplay.textContent = formatTime(recordingSeconds);
    }
  }, 1000);
}

function updateRecordingIndicator(status) {
  if (!floatingPanelContainer || !floatingPanelContainer.shadowRoot) return;
  const shadow = floatingPanelContainer.shadowRoot;

  const pauseBtn = shadow.getElementById('btn-pause');
  const resumeBtn = shadow.getElementById('btn-resume');
  const dot = shadow.getElementById('status-dot');

  if (status === 'PAUSED') {
    pauseBtn.style.display = 'none';
    resumeBtn.style.display = 'flex';
    dot.classList.add('paused');
  } else if (status === 'RECORDING') {
    pauseBtn.style.display = 'flex';
    resumeBtn.style.display = 'none';
    dot.classList.remove('paused');
  }
}

function removeRecordingIndicator() {
  if (floatingPanelContainer) {
    floatingPanelContainer.remove();
    floatingPanelContainer = null;
  }
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

// P1-3: this registration sits OUTSIDE the __testSnapperInitialized guard, so
// a double injection (manifest static injection at document_end racing the
// programmatic injection from background.js:846 when the ping fails) bound the
// handler twice. Both copies then ran 'beforeScreenshot', and the second pass
// recorded the already-hidden display:'none' as the "original" — so
// afterScreenshot restored the panel to hidden and it never came back for the
// rest of the session. State vars survive re-injection; the listener must too.
if (!window.__testSnapperListenerBound) {
  window.__testSnapperListenerBound = true;

/**
 * T-03: this frame's focus state, for the background's screenshot guard.
 * The background reads it from EVERY frame at once (scripting.executeScript
 * with allFrames, which runs in this same isolated world) instead of messaging
 * the tab: a tab message is answered by whichever frame replies first, which
 * was usually the top frame — whose activeElement is the <iframe> holding the
 * card form, so "not sensitive" won and the payment form was photographed.
 * @returns {{ sensitive: boolean, focused: boolean }}
 */
var testSnapperFocusState = function() {
  var el = document.activeElement;
  return {
    sensitive: !!(el && redactor && isSecretField(el)),
    focused: document.hasFocus()
  };
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  window.Logger?.debug('Content script received message:', message.action);

  switch (message.action) {
    case 'startRecording':
      // Check modules are loaded before starting; fail gracefully if not.
      if (!selectorEngine || !redactor) {
        sendResponse({ success: false, error: 'modules not loaded — extension may need reload' });
        break;
      }
      // Pass settings so auto-screenshot survives navigation.
      // Background sends settings as a top-level field (message.settings), not nested.
      startRecording(message.sessionId, false, message.session?.createdAt, message.settings);
      sendResponse({ success: true });
      break;

    // Sent by background session recovery after a service-worker restart.
    // Previously unhandled ("Unknown action") — recovery only worked by luck
    // via the load-time getState path.
    case 'restoreRecording':
      if (!selectorEngine || !redactor) {
        sendResponse({ success: false, error: 'modules not loaded' });
        break;
      }
      startRecording(message.sessionId, true, message.session?.createdAt, message.settings);
      if (message.state === 'paused') {
        pauseRecording();
      }
      sendResponse({ success: true });
      break;

    case 'pauseRecording':
      pauseRecording();
      sendResponse({ success: true });
      break;

    case 'resumeRecording':
      resumeRecording();
      sendResponse({ success: true });
      break;

    case 'stopRecording':
      stopRecording();
      sendResponse({ success: true });
      break;

    case 'flushPendingInputs':
      // Every frame gets this message and the first reply wins, so only the
      // frame that actually holds pending text or an open prompt answers. When no frame does,
      // the background sees the channel close at once and carries on.
      if (!isRecording || !hasPendingWork()) return false;
      flushPendingInputs().then(
        function() { sendResponse({ success: true }); },
        function() { sendResponse({ success: false }); }
      );
      return true; // keep the channel open for the async response

    // Background queries before auto-capturing to skip sensitive pages
    case 'isSensitiveFieldActive':
      sendResponse({ sensitive: testSnapperFocusState().sensitive });
      break;

    case 'beforeScreenshot': {
      // P1-3 belt-and-braces: if a snapshot is already outstanding, do not take
      // a second one — it would capture display:'none' as the original and
      // afterScreenshot would restore the panel to hidden permanently.
      if (window.__testSnapperHiddenEls && window.__testSnapperHiddenEls.length) {
        sendResponse({ success: true });
        break;
      }
      var hiddenEls = [];
      document.querySelectorAll('[id^="testsnapper-"]').forEach(function(el) {
        hiddenEls.push({ el: el, display: el.style.display });
        el.style.display = 'none';
      });
      window.__testSnapperHiddenEls = hiddenEls;
      // E-4: cover sensitive fields that hold a value. Created after the
      // hide pass above, so they stay visible for the capture.
      window.__testSnapperMasks = (!sessionSettings || sessionSettings.hideSensitiveInScreenshots !== false)
        ? coverSensitiveFields()
        : [];
      sendResponse({ success: true });
      break;
    }

    case 'afterScreenshot': {
      var toRestore = window.__testSnapperHiddenEls || [];
      toRestore.forEach(function(entry) {
        entry.el.style.display = entry.display;
      });
      window.__testSnapperHiddenEls = [];
      (window.__testSnapperMasks || []).forEach(function(mask) { mask.remove(); });
      window.__testSnapperMasks = [];
      sendResponse({ success: true });
      break;
    }

    // Visual feedback when rate limited
    case 'screenshotRateLimited':
      showRateLimitFeedback();
      sendResponse({ success: true });
      break;

    // SEC-002: visual feedback when a manual capture is skipped for a
    // focused sensitive field
    case 'screenshotBlockedSensitive':
      showSensitiveScreenshotBlockedFeedback();
      sendResponse({ success: true });
      break;

    case 'storageFull':
      // T-04: the background has already paused the recording.
      showToastNotification('TestSnapper storage is full — recording paused. Export or delete old sessions, then resume.', 'error');
      sendResponse({ success: true });
      break;

    // Cross-frame label resolution: an iframe's FieldNameResolver asks the
    // background, which relays here (frame 0). Find the <iframe> whose src
    // matches and return a human label for it. Previously unhandled — the
    // whole cross-frame label feature was dead (MED-010).
    case 'getIframeLabel': {
      var frameLabel = null;
      var frameLocator = null;
      var frameNote = null;
      try {
        var frames = document.querySelectorAll('iframe');
        var matched = [];
        for (var fi = 0; fi < frames.length; fi++) {
          if (frames[fi].src && frames[fi].src === message.frameUrl) matched.push(frames[fi]);
        }
        if (matched.length) {
          var f = matched[0];
          frameLabel = f.title || f.getAttribute('aria-label') || f.name || null;
        }
        // 1.1.11: the frame's own locator, for steps recorded inside it.
        if (matched.length === 1 && locatorChecker) frameLocator = locatorChecker.frameLocator(matched[0], maskForLocators);
        else frameNote = matched.length > 1 ? 'ambiguous' : 'unmatched';
      } catch (e) { /* label stays null */ }
      sendResponse({ label: frameLabel, locator: frameLocator, note: frameNote });
      break;
    }

    default:
      sendResponse({ success: false, error: 'Unknown action' });
  }

  return true;
});

} // end __testSnapperListenerBound guard (P1-3)

function formatTime(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const secs = (totalSeconds % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
}

window.Logger?.info('TestSnapper content script loaded');

// Check for active recording on load to restore overlay and state.
//
// P1-2: this used to return early in every sub-frame, which directly
// contradicted FD-2 in _finishStartRecording ("event capture must run in every
// frame — clicks inside iframes are only visible to the iframe's own
// listeners"). Frames present when Record was pressed got listeners via the
// startRecording broadcast; after any navigation, or for a lazy-loaded iframe,
// nothing re-armed them — so every click and keystroke inside an iframe was
// silently dropped while the top-frame panel still read RECORDING.
//
// Sub-frames now restore too. _finishStartRecording keeps its own top-frame
// gate, so they attach capture listeners and nothing else: no panel, no
// heartbeat, no navigation polling, no auto-screenshot interval.
// T-07: this used to message the background unconditionally. A message is
// what starts a stopped MV3 service worker, so every page load in every frame
// kept the worker alive for people who weren't recording anything. The worker
// keeps `activeRecording` in storage exactly while a recording is live, and
// content scripts can read storage without waking it — so check that first.
chrome.storage.local.get('activeRecording').then(function(stored) {
  if (!stored || !stored.activeRecording) return;

  chrome.runtime.sendMessage({ action: 'getState' }, function(response) {
    if (chrome.runtime.lastError) {
      window.Logger?.debug('Background connection error:', chrome.runtime.lastError);
      return;
    }

    if (response && response.session) {
      window.Logger?.info('Restoring session state:', response.state, response.session);
      // Pass settings so auto-screenshot continues after page load.
      var settings = response.settings || response.session?.settings || {};

      if (response.state === 'recording') {
        startRecording(response.session.sessionId, true, response.session.createdAt, settings);
      } else if (response.state === 'paused') {
        startRecording(response.session.sessionId, true, response.session.createdAt, settings);
        pauseRecording();
      }
    } else {
      window.Logger?.debug('No active session state to restore');
    }
  });
}).catch(function(err) {
  window.Logger?.debug('Could not read recording state:', err);
});

// T-47: unit tests load this file with require() (like redactor.js and
// selector.js) and need its functions and recording state. Browsers have no
// `module`, so this does nothing in the extension.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    commitInput, flushPendingInputs, handleClick, handleKeydown, handleChange, handleSubmit, handleBeforeInput, handleInput, handleFocusOut, testSnapperFocusState,
    handleContextMenu, handleDragStart, handleDrop, coverSensitiveFields,
    attachLocators,
    placePanel, processStepWithManualEntry, getEnhancedFieldName,
    state: {
      get isRecording() { return isRecording; }, set isRecording(v) { isRecording = v; },
      get isModalOpen() { return isModalOpen; }, set isModalOpen(v) { isModalOpen = v; },
      get currentSessionId() { return currentSessionId; }, set currentSessionId(v) { currentSessionId = v; },
      get lastInteraction() { return lastInteraction; }, set lastInteraction(v) { lastInteraction = v; },
      get pendingInputs() { return pendingInputs; },
      get isPaused() { return isPaused; }, set isPaused(v) { isPaused = v; },
      get recordedValues() { return recordedValues; }, set recordedValues(v) { recordedValues = v; },
      set enterSubmit(v) { enterSubmit = v; }, set submitTrigger(v) { submitTrigger = v; },
      get locatorChecker() { return locatorChecker; }, set locatorChecker(v) { locatorChecker = v; },
      get sessionSettings() { return sessionSettings; }, set sessionSettings(v) { sessionSettings = v; }
    }
  };
}
