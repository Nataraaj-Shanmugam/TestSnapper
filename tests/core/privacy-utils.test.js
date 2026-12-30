import { describe, it, expect } from 'vitest';
import { sanitizeUrl, maskGenericPII, sanitizeSessionEnv, dropPageContentOfStep } from '../../src/core/privacy-utils.js';

// ──────────────────────────────────────────────
// sanitizeUrl (SEC-1 / SEC-6)
// ──────────────────────────────────────────────

describe('sanitizeUrl', () => {
  it('strips OAuth / token query params but keeps the rest', () => {
    const out = sanitizeUrl('https://app.example.com/cb?code=abc123&state=xyz&page=2');
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('state=xyz');
    expect(out).toContain('page=2');
    expect(out.startsWith('https://app.example.com/cb')).toBe(true);
  });

  it('strips a wide set of sensitive keys (case-insensitive)', () => {
    for (const key of ['token', 'access_token', 'jwt', 'api_key', 'password', 'sig', 'otp', 'reset_token', 'SessionId']) {
      const out = sanitizeUrl(`https://x.test/p?${key}=SECRET&keep=1`);
      expect(out).not.toContain('SECRET');
      expect(out).toContain('keep=1');
    }
  });

  it('strips a token-bearing fragment (OAuth implicit flow)', () => {
    const out = sanitizeUrl('https://x.test/cb#access_token=SECRET&token_type=bearer');
    expect(out).not.toContain('SECRET');
  });

  it('leaves clean URLs and relative/non-URLs untouched', () => {
    expect(sanitizeUrl('https://example.com/path?page=3')).toBe('https://example.com/path?page=3');
    expect(sanitizeUrl('/relative/path')).toBe('/relative/path');
    expect(sanitizeUrl('')).toBe('');
    expect(sanitizeUrl(null)).toBe('');
  });
});

// ──────────────────────────────────────────────
// maskGenericPII (SEC-2 / SEC-3)
// ──────────────────────────────────────────────

describe('maskGenericPII', () => {
  it('partially masks emails', () => {
    const out = maskGenericPII('reach me at john.doe@company.co.uk please');
    expect(out).not.toContain('john.doe@company.co.uk');
    expect(out).toContain('@company.co.uk');
  });

  it('masks Luhn-valid cards of 15 and 16 digits, incl. spaced', () => {
    expect(maskGenericPII('378282246310005')).toContain('****');       // Amex
    expect(maskGenericPII('4111 1111 1111 1111')).toContain('****');   // Visa spaced
  });

  it('does NOT mask a card-shaped number that fails Luhn', () => {
    expect(maskGenericPII('order 1234567890123456')).toContain('1234567890123456');
  });

  it('masks separated / parenthesized / international phones', () => {
    expect(maskGenericPII('(555) 123-4567')).toContain('***-***-****');
    expect(maskGenericPII('+1 555 123 4567')).toContain('***-***-****');
    expect(maskGenericPII('555.123.4567')).toContain('***-***-****');
  });

  it('masks dashed SSNs', () => {
    expect(maskGenericPII('SSN 123-45-6789')).toContain('***-**-****');
  });

  it('leaves plain text and non-strings untouched', () => {
    expect(maskGenericPII('just a normal label')).toBe('just a normal label');
    expect(maskGenericPII(null)).toBe(null);
    expect(maskGenericPII(42)).toBe(42);
  });

  it('is idempotent (re-masking already-masked text is stable)', () => {
    const once = maskGenericPII('card 4111 1111 1111 1111 phone (555) 123-4567');
    expect(maskGenericPII(once)).toBe(once);
  });
});

// ──────────────────────────────────────────────
// sanitizeSessionEnv (T-02)
// ──────────────────────────────────────────────

describe('sanitizeSessionEnv', () => {
  it('strips tokens from the recorded start URL without touching the original', () => {
    const session = { sessionId: 's1', env: { url: 'https://app.test/cb?code=abc&page=2#access_token=xyz', title: 'Callback' } };
    const out = sanitizeSessionEnv(session);
    expect(out.env.url).toBe('https://app.test/cb?page=2');
    expect(out.env.title).toBe('Callback');
    expect(session.env.url).toContain('code=abc');
  });

  it('returns the same object when there is nothing to remove or no env', () => {
    const clean = { env: { url: 'https://app.test/cart?page=2' } };
    expect(sanitizeSessionEnv(clean)).toBe(clean);
    const legacy = { sessionId: 'old' };
    expect(sanitizeSessionEnv(legacy)).toBe(legacy);
  });
});

describe('a data: address is the page itself: only its kind is kept', () => {
  it.each([
    ['data:text/html,<p>Your key: zq81-key</p><input type="password" value="zq81-pw">', 'data:text/html'],
    ['data:text/html;charset=utf-8,zq81', 'data:text/html'],
    ['data:text/html;base64,PHA+enE4MTwvcD4=', 'data:text/html'],
    ['DATA:Text/HTML,zq81', 'data:text/html'],
    ['  data:text/html,zq81', 'data:text/html'],
    ['da\nta:text/html,zq81', 'data:text/html'],
    ['data:text/html,zq81?token=x#zq81', 'data:text/html'],
    ['data:image/svg+xml,<svg>zq81</svg>', 'data:image/svg+xml'],
    ['data:,zq81', 'data:'],
    ['data:;base64,enE4MQ==', 'data:'],
    ['data:zq81 text/html,zq81', 'data:'],
    ['data:text/html', 'data:text/html'],
    ['data:', 'data:'],
    ['data:text/html,100%', 'data:text/html'],
  ])('%s', (url, kept) => {
    expect(sanitizeUrl(url)).toBe(kept);
    expect(sanitizeUrl(kept)).toBe(kept);
    expect(sanitizeSessionEnv({ env: { url, title: 'T' } }).env).toEqual({ url: kept, title: 'T' });
    expect(dropPageContentOfStep({ action: 'navigate', url, value: url })).toEqual({ action: 'navigate', url: kept, value: kept });
    expect(dropPageContentOfStep({ action: 'type', url, value: url })).toEqual({ action: 'type', url: kept, value: url });
  });

  it.each([
    'https://a.test/p?q=data:text/html,x', 'https://data.test/data:x', 'http://127.0.0.1:8080/x', 'about:blank', 'about:srcdoc',
    'blob:https://a.test/0f8fad5b-d9cb-469f-a165-70867728950e', 'blob:null/0f8fad5b-d9cb-469f-a165-70867728950e', 'file:///C:/x.html', '/data:x', 'database/list',
  ])('%s stays as it is', (url) => {
    expect(sanitizeUrl(url)).toBe(url);
    expect(dropPageContentOfStep({ action: 'navigate', url, value: url })).toEqual({ action: 'navigate', url, value: url });
  });
});
