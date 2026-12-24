/** Everything recorded that ends up in source code goes through this file. */

// Control and format characters, lone surrogates, line separators, and every space but the plain one.
const ODD = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/gu;
const units = (s) => [...Array(s.length).keys()].map((i) => `\\u${s.charCodeAt(i).toString(16).padStart(4, '0')}`).join('');
const SHORT = { '\n': '\\n', '\r': '\\r', '\t': '\\t' }; // Java reads \u000a as a real line break, so never write that

/** A string literal: single quotes for TypeScript, double quotes for Java. */
export function literal(value, language) {
  const quote = { ts: "'", java: '"' }[language];
  if (!quote) throw new Error(`No literals for ${language}`);
  const body = String(value).replace(/\\/g, '\\\\').replaceAll(quote, `\\${quote}`)
    .replace(ODD, (c) => SHORT[c] ?? units(c));
  return quote + body + quote;
}

/** Text that is safe on one comment line in both languages. Always written after a fixed prefix. */
export function comment(text, max = 160) {
  const flat = String(text ?? '').replace(ODD, ' ').replace(/ +/g, ' ').trim();
  const cut = [...flat].length > max ? `${[...flat].slice(0, max).join('')}...` : flat;
  return cut.replace(/\\(?=u)/g, '\\ ').replace(/\*\//g, '* /');
}

/** The only names in the output: built from the journey id. */
export function nameFrom(id) {
  const name = String(id ?? '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!name) throw new Error('The journey id has no letters or digits to make a name from');
  return /^[A-Za-z]/.test(name) ? name : `T${name}`;
}

/** TS_CARD_NUMBER for "Card number". */
export function secretName(fieldName, sequence) {
  const snake = String(fieldName ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
  return `TS_${snake || `STEP_${sequence}`}`;
}

export const cssString = (s) => `"${String(s).replace(/["\\]/g, '\\$&').replace(/[\x00-\x1f\x7f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;

export function xpathString(s) {
  if (!s.includes('"')) return `"${s}"`;
  if (!s.includes("'")) return `'${s}'`;
  return `concat("${s.split('"').join('", \'"\', "')}")`;
}

const CHANGING = [/^\d{5,}$/, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, /^[0-9a-f]{12,}$/i, /^\p{L}+\d{5,}$/u];
const stars = (path) => path.split('/').map((part) => {
  let plain = part;
  try { plain = decodeURIComponent(part); } catch { /* keep as written */ }
  return CHANGING.some((r) => r.test(plain)) ? '*' : part;
}).join('/');

/** The address as at() takes it: no query, a hash only when it is a route, '*' for changing parts. */
export function pathPattern(url) {
  const u = new URL(url);
  return stars(u.pathname) + (u.hash.startsWith('#/') ? `#${stars(u.hash.slice(1).split('?')[0])}` : '');
}
