import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Utils } from '../../src/core/utils.js';

describe('Utils.generateUUID', () => {
  it('returns a string matching RFC4122 v4 UUID format', () => {
    const uuid = Utils.generateUUID();
    expect(uuid).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  });

  it('generates unique values across 100 calls', () => {
    const uuids = new Set(Array.from({ length: 100 }, () => Utils.generateUUID()));
    expect(uuids.size).toBe(100);
  });
});

describe('Utils.escapeHtml', () => {
  it('escapes ampersand', () => {
    expect(Utils.escapeHtml('a & b')).toBe('a &amp; b');
  });

  it('escapes less-than and greater-than', () => {
    expect(Utils.escapeHtml('<div>')).toBe('&lt;div&gt;');
  });

  it('escapes double quotes', () => {
    expect(Utils.escapeHtml('"hello"')).toBe('&quot;hello&quot;');
  });

  it("escapes single quotes", () => {
    expect(Utils.escapeHtml("it's")).toBe("it&#039;s");
  });

  it('escapes all special chars in one string', () => {
    expect(Utils.escapeHtml('<a href="x">it\'s & fun</a>')).toBe(
      '&lt;a href=&quot;x&quot;&gt;it&#039;s &amp; fun&lt;/a&gt;'
    );
  });

  it('returns empty string for null', () => {
    expect(Utils.escapeHtml(null)).toBe('');
  });

  it('returns empty string for undefined', () => {
    expect(Utils.escapeHtml(undefined)).toBe('');
  });

  it('returns empty string for empty string', () => {
    expect(Utils.escapeHtml('')).toBe('');
  });

  it('returns plain text unchanged', () => {
    expect(Utils.escapeHtml('hello world')).toBe('hello world');
  });
});

describe('Utils.truncate', () => {
  it('returns text unchanged when shorter than maxLength', () => {
    expect(Utils.truncate('hello', 10)).toBe('hello');
  });

  it('returns text unchanged when equal to maxLength', () => {
    expect(Utils.truncate('hello', 5)).toBe('hello');
  });

  it('truncates and appends ellipsis when over maxLength', () => {
    expect(Utils.truncate('hello world', 5)).toBe('hello...');
  });

  it('uses default maxLength of 50', () => {
    const long = 'a'.repeat(60);
    const result = Utils.truncate(long);
    expect(result).toBe('a'.repeat(50) + '...');
  });

  it('returns falsy value as-is', () => {
    expect(Utils.truncate(null, 10)).toBeNull();
    expect(Utils.truncate('', 10)).toBe('');
  });
});

describe('Utils.formatTimestamp', () => {
  it('returns a non-empty string', () => {
    const result = Utils.formatTimestamp(1700000000000);
    expect(typeof result).toBe('string');
    expect(result.length).toBeGreaterThan(0);
  });

  it('formats a known timestamp to a date string', () => {
    // Use a fixed timestamp and check it contains year 2023
    const result = Utils.formatTimestamp(1700000000000);
    expect(result).toMatch(/2023/);
  });
});

describe('Utils.toDatetimeLocalValue / fromDatetimeLocalValue', () => {
  it('round-trips an ISO string through the datetime-local format', () => {
    const iso = new Date(2026, 5, 7, 21, 3, 0).toISOString(); // local time, seconds truncated on round-trip
    const local = Utils.toDatetimeLocalValue(iso);
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    const backToIso = Utils.fromDatetimeLocalValue(local);
    // Round-trip loses sub-minute precision only (datetime-local has no seconds field here)
    expect(new Date(backToIso).getTime()).toBe(new Date(local).getTime());
  });

  it('toDatetimeLocalValue returns "" for missing/invalid input', () => {
    expect(Utils.toDatetimeLocalValue('')).toBe('');
    expect(Utils.toDatetimeLocalValue(null)).toBe('');
    expect(Utils.toDatetimeLocalValue('not-a-date')).toBe('');
  });

  it('fromDatetimeLocalValue returns "" for missing/invalid input', () => {
    expect(Utils.fromDatetimeLocalValue('')).toBe('');
    expect(Utils.fromDatetimeLocalValue(null)).toBe('');
  });

  it('fromDatetimeLocalValue produces a valid ISO string', () => {
    const result = Utils.fromDatetimeLocalValue('2026-06-07T21:03');
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});

describe('Utils.debounce', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not call function before wait expires', () => {
    const fn = vi.fn();
    const debounced = Utils.debounce(fn, 100);
    debounced();
    expect(fn).not.toHaveBeenCalled();
  });

  it('calls function after wait expires', () => {
    const fn = vi.fn();
    const debounced = Utils.debounce(fn, 100);
    debounced();
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('only fires once for rapid calls', () => {
    const fn = vi.fn();
    const debounced = Utils.debounce(fn, 200);
    debounced('a');
    debounced('b');
    debounced('c');
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledOnce();
    expect(fn).toHaveBeenCalledWith('c');
  });
});

describe('Utils.dataURLtoBlob', () => {
  it('converts a valid PNG data URL to a Blob', () => {
    const dataURL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI6QAAAABJRU5ErkJggg==';
    const blob = Utils.dataURLtoBlob(dataURL);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeGreaterThan(0);
  });

  it('throws on invalid data URL', () => {
    expect(() => Utils.dataURLtoBlob('not-a-data-url')).toThrow();
  });
});
