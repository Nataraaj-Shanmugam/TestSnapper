/**
 * Fixes from the 1.1.10 security pass (2026-12-02): T-76 URL secrets,
 * T-78 backup validation, T-81 API-call path masking.
 */
import { describe, it, expect } from 'vitest';
import { sanitizeUrl, isSensitiveParamKey, maskUrlPath } from '../../src/core/privacy-utils.js';
import { validateBackup, stripStepForBackup, SAFE_ID_RE } from '../../src/core/backup-validator.js';

describe('T-76: sanitizeUrl removes secrets under any spelling', () => {
  it.each([
    ['https://a.test/p?access-token=SECRET&q=keep', 'https://a.test/p?q=keep'],
    ['https://a.test/?authToken=SECRET&page=2', 'https://a.test/?page=2'],
    ['https://a.test/?accessToken=SECRET&sessionToken=SECRET&page=2', 'https://a.test/?page=2'],
    ['https://a.test/?oauth_token=SECRET&api-key=SECRET&private_token=SECRET&code_verifier=SECRET&page=2', 'https://a.test/?page=2'],
    ['https://b.s3.amazonaws.com/x?X-Amz-Signature=SECRET&X-Amz-Credential=SECRET&v=1', 'https://b.s3.amazonaws.com/x?v=1'],
    ['https://a.test/cb#token_type=Bearer&access_token=SECRET', 'https://a.test/cb'],
    ['https://a.test/cb#expires_in=3600&access_token=SECRET', 'https://a.test/cb#expires_in=3600'],
    ['https://a.test/#/reset?token=SECRET&lang=en', 'https://a.test/#/reset?lang=en'],
    ['https://a.test/#/reset?token=SECRET', 'https://a.test/#/reset'],
    ['https://user:SECRET@a.test/', 'https://a.test/'],
  ])('%s', (input, expected) => {
    const out = sanitizeUrl(input);
    expect(out).toBe(expected);
    expect(out).not.toContain('SECRET');
  });

  it.each([
    'https://a.test/search?q=hello+world&sort=keyword',
    'https://a.test/#section-2',
    'https://a.test/?author=me&monkey=1&keyboard=uk',
    'https://a.test/#/orders/42',
  ])('leaves harmless URLs exactly as they were: %s', (url) => {
    expect(sanitizeUrl(url)).toBe(url);
  });

  it('classifies keys after normalising case and separators', () => {
    for (const k of ['ACCESS_TOKEN', 'Api-Key', 'clientSecret', 'X-Goog-Signature', 'mfa_code', '2fa', 'otp', 'csrf-token']) {
      expect(isSensitiveParamKey(k), k).toBe(true);
    }
    for (const k of ['q', 'page', 'sort', 'author', 'keyword', 'lang', 'utm_source']) {
      expect(isSensitiveParamKey(k), k).toBe(false);
    }
  });
});

describe('T-81: maskUrlPath', () => {
  it('masks emails and long opaque tokens in the path, keeps the rest', () => {
    const out = maskUrlPath('https://api.test/users/jane@acme.com/reset/eyJhbGciOiJIUzI1NiJ9abc123def456?x=1');
    expect(out).not.toContain('jane@');
    expect(out).not.toContain('eyJhbGci');
    expect(out).toContain('/users/');
    expect(out).toContain('{redacted}');
    expect(out).toContain('?x=1');
  });

  it('keeps UUIDs and short ids readable', () => {
    const url = 'https://api.test/v1/orders/123e4567-e89b-12d3-a456-426614174000/items/42';
    expect(maskUrlPath(url)).toBe(url);
  });
});

const goodSession = (over = {}) => ({
  sessionId: '0a1b2c3d-1111-4222-8333-444455556666',
  sessionName: 'Checkout',
  steps: [{ id: 'aaaa1111-2222-4333-8444-555566667777', action: 'click', fieldName: 'Pay', sequence: 1 }],
  assets: [],
  ...over,
});

describe('T-78: validateBackup', () => {
  it('accepts a normal backup', () => {
    expect(() => validateBackup({ meta: { version: 2 }, sessions: [goodSession()] })).not.toThrow();
  });

  it('drops a sequence that is not a positive integer (HTML in a step number)', () => {
    const data = { meta: {}, sessions: [goodSession({ steps: [
      { id: 'aaaa1111', action: 'click', sequence: '1\n\n<img src="https://attacker.example/x">' },
      { id: 'bbbb2222', action: 'click', sequence: '7' },
      { id: 'cccc3333', action: 'click', sequence: -3 },
    ] })] };
    validateBackup(data);
    const [a, b, c] = data.sessions[0].steps;
    expect(a.sequence).toBeUndefined();
    expect(b.sequence).toBe(7);
    expect(c.sequence).toBeUndefined();
  });

  it('keeps only the kind of a data: address, and every other address as it is', () => {
    const page = 'data:text/html,<input type="password" value="zq81-pw">';
    const other = 'https://a.test/p?token=kept-as-before';
    const data = { meta: {}, sessions: [goodSession({ env: { url: page }, steps: [
      { id: 'aaaa1111', action: 'click', url: page },
      { id: 'bbbb2222', action: 'navigate', url: page, value: page },
      { id: 'cccc3333', action: 'navigate', url: other, value: other },
      { id: 'dddd4444', action: 'click' },
    ] })] };
    validateBackup(data);
    expect(JSON.stringify(data)).not.toContain('zq81');
    const { env, steps: [a, b, c, d] } = data.sessions[0];
    expect([env.url, a.url, b.url, b.value]).toEqual(Array(4).fill('data:text/html'));
    expect([c.url, c.value]).toEqual([other, other]);
    expect(d).toEqual({ id: 'dddd4444', action: 'click' });
  });

  it.each([
    ['a path in the session id', { sessionId: '../../etc' }],
    ['a dotted session id', { sessionId: 'abc.def' }],
    ['a Windows reserved name', { sessionId: 'CON' }],
    ['a non-string session id', { sessionId: 42 }],
  ])('rejects %s', (_, over) => {
    expect(() => validateBackup({ meta: {}, sessions: [goodSession(over)] })).toThrow();
  });

  it('rejects a bad step id and an SVG screenshot', () => {
    expect(() => validateBackup({ meta: {}, sessions: [goodSession({ steps: [{ id: 'a/b' }] })] })).toThrow();
    expect(() => validateBackup({ meta: {}, sessions: [goodSession({
      assets: [{ stepId: 'aaaa1111', dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }],
    })] })).toThrow(/dataUrl/);
  });

  it('rejects duplicate session ids', () => {
    expect(() => validateBackup({ meta: {}, sessions: [goodSession(), goodSession()] })).toThrow(/Duplicate/);
  });

  it('coerces and caps text fields, and drops an unsafe screenshot path', () => {
    const data = { meta: {}, sessions: [goodSession({ sessionName: { evil: 1 }, steps: [
      { id: 'aaaa1111', fieldName: 'x'.repeat(900), value: 5, screenshotFile: '../../secret.png' },
      { id: 'bbbb2222', screenshotFile: 'screenshots/bbbb2222.jpg' },
    ] })] };
    validateBackup(data);
    const s = data.sessions[0];
    expect(s.sessionName).toBe('');
    expect(s.steps[0].fieldName.length).toBe(500);
    expect(s.steps[0].value).toBe('');
    expect(s.steps[0].screenshotFile).toBeUndefined();
    expect(s.steps[1].screenshotFile).toBe('screenshots/bbbb2222.jpg');
  });

  it('the "Ended unexpectedly" mark can only be true or false', () => {
    const restored = (incomplete) => validateBackup({ meta: {}, sessions: [{ sessionId: 's1', steps: [], incomplete }] }).sessions[0];
    expect(restored(true).incomplete).toBe(true);
    expect(restored('<img src=x onerror=alert(1)>').incomplete).toBe(false);
    expect('incomplete' in validateBackup({ meta: {}, sessions: [{ sessionId: 's1' }] }).sessions[0]).toBe(false);
  });

  it('ids accept real UUIDs and legacy test ids, nothing path-like', () => {
    expect(SAFE_ID_RE.test('0a1b2c3d-1111-4222-8333-444455556666')).toBe(true);
    expect(SAFE_ID_RE.test('step-001')).toBe(true);
    expect(SAFE_ID_RE.test('a b')).toBe(false);
    expect(SAFE_ID_RE.test('')).toBe(false);
  });
});

describe('T-84: backups carry no selectors', () => {
  it('stripStepForBackup removes selector fields only', () => {
    const out = stripStepForBackup({ id: 's1', fieldName: 'Pay', selector: { css: '#pay', text: 'jane@acme.com' }, xpath: '//x' });
    expect(out).toEqual({ id: 's1', fieldName: 'Pay' });
  });
});
