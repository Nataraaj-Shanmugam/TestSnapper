/**
 * Shared Utilities
 * Common functions used across the extension
 */
import { Logger } from './logger.js';

export const Utils = {
  /**
   * Generate RFC4122 compliant UUID v4
   */
  generateUUID() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = Math.random() * 16 | 0;
      const v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  },

  /**
   * Escape HTML special characters
   */
  escapeHtml(text) {
    if (!text) return '';
    const map = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    };
    return String(text).replace(/[&<>"']/g, m => map[m]);
  },

  /**
   * Convert Blob to Base64 Data URL
   */
  blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  },

  /**
   * Convert Data URL to Blob
   */
  dataURLtoBlob(dataURL) {
    try {
      const parts = dataURL.split(',');
      const mime = parts[0].match(/:(.*?);/)[1];
      const bstr = atob(parts[1]);
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
      }
      return new Blob([u8arr], { type: mime });
    } catch (error) {
      Logger.error('Failed to convert dataURL to Blob:', error);
      throw error;
    }
  },

  /**
   * Show toast message (for use in HTML pages)
   * UX-015: auto-dismiss all types; clear any stale timer to prevent race conditions
   */
  showMessage(messageDiv, text, type = 'info', duration = 0) {
    // Clear any previous auto-dismiss timer stored on the element
    if (messageDiv._msgTimer) {
      clearTimeout(messageDiv._msgTimer);
      messageDiv._msgTimer = null;
    }

    messageDiv.textContent = text;
    messageDiv.className = `message ${type}`;
    messageDiv.style.display = 'block';

    // A-1 (WCAG 4.1.3): errors go to the assertive region as well, so they are
    // announced immediately rather than queued behind whatever polite status
    // message is already pending.
    if (type === 'error' || type === 'warning') {
      const alerts = document.getElementById('a11yAlerts');
      if (alerts) {
        // Reassigning identical text does not re-announce; clear first.
        alerts.textContent = '';
        setTimeout(() => { alerts.textContent = text; }, 50);
      }
    }

    // Default durations per type if not specified
    const effectiveDuration = duration > 0 ? duration :
      (type === 'success' ? 4000 :
       type === 'error'   ? 6000 :
       type === 'warning' ? 8000 :
       type === 'info'    ? 5000 : 3000);

    // A-1 (WCAG 2.2.1): errors and warnings no longer self-dismiss. A message
    // the user must act on must not disappear on a timer they cannot adjust.
    if (type === 'error' || type === 'warning') return;

    messageDiv._msgTimer = setTimeout(() => {
      messageDiv.style.display = 'none';
      messageDiv._msgTimer = null;
    }, effectiveDuration);
  },

  /**
   * Debounce function execution
   */
  debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  },

  /**
   * Format timestamp for display
   */
  formatTimestamp(timestamp) {
    return new Date(timestamp).toLocaleString();
  },

  /**
   * Convert an ISO 8601 string to the local, no-timezone value expected by
   * an <input type="datetime-local">. Returns '' for missing/invalid input.
   */
  toDatetimeLocalValue(isoString) {
    if (!isoString) return '';
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  },

  /**
   * Convert a <input type="datetime-local"> value (local time, no timezone)
   * back to an ISO 8601 string. Returns '' for missing/invalid input.
   */
  fromDatetimeLocalValue(value) {
    if (!value) return '';
    const d = new Date(value); // parsed as local time per the datetime-local spec
    if (isNaN(d.getTime())) return '';
    return d.toISOString();
  },

  /**
   * Truncate text with ellipsis
   */
  truncate(text, maxLength = 50) {
    if (!text || text.length <= maxLength) return text;
    return text.substring(0, maxLength) + '...';
  },

  /**
   * The plain sentence for a step — "Click "Sign in"", "Type "Jo" in Name",
   * "Navigate to https://…". The review page and every document export use
   * it, so a step reads the same everywhere. A description the user typed
   * wins. Returns unescaped text; callers escape for their output.
   * @param {Object} step
   * @returns {string}
   */
  describeStep(step) {
    if (step.description) return String(step.description);
    const field = step.fieldName ? String(step.fieldName).trim() : '';
    const value = step.value ? String(step.value).trim() : '';
    switch (String(step.action || '').toLowerCase()) {
      case 'click': return `Click "${field || 'element'}"`;
      case 'rightclick': return `Right-click "${field || 'element'}"`;
      case 'type': return `Type "${value || 'text'}" in ${field || 'field'}`;
      case 'navigate': return `Navigate to ${value || step.url || 'a new page'}`;
      case 'select': return `Select "${value || field}" from ${field && value ? field : 'dropdown'}`;
      // T-49: a checkbox is recorded as action 'check' with value
      // 'checked' / 'unchecked'; the value decides the verb.
      case 'check':
        if (value === 'unchecked') return field ? `Uncheck "${field}"` : 'Uncheck the box';
        return field ? `Check "${field}"` : 'Check the box';
      case 'uncheck': return field ? `Uncheck "${field}"` : 'Uncheck the box';
      // T-49: a radio's field name is its label; its value is an internal code.
      case 'select_radio': return `Select "${field || value || 'option'}"`;
      case 'submit': return 'Submit the form';
      case 'keypress':
        if (field === 'Page') return `Press ${value || 'Escape'}`;
        return `Press ${value || 'Enter'} in ${field || 'field'}`;
      case 'drag': return `Drag "${field || 'item'}" to "${value || 'drop area'}"`;
      case 'screenshot':
        if (step.isManual) return 'Manual screenshot';
        return step.screenshotTrigger === 'navigation' ? 'Navigation screenshot' : 'Automatic screenshot';
      case 'apicall': return `API ${value} ${step.url || ''}`.trim();
      default: return `${step.action || 'Step'} ${field} ${value ? `"${value}"` : ''}`.replace(/\s+/g, ' ').trim();
    }
  }
};

// FUNC-021: window.TestSnapperUtils assignment removed — never read by any module
