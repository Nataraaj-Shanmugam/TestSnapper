import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createRequire } from 'module';
import zlib from 'zlib';
import { ExportService } from '../../src/core/export-service.js';
import { sanitizeLocators } from '../../src/core/locator-utils.js';
import { maskGenericPII } from '../../src/core/privacy-utils.js';

// Review 9: the locators in the real Word and PDF files, built with the
// libraries the extension ships (libs/), read back from the file itself.

const require = createRequire(import.meta.url);

beforeAll(() => {
  window.docx = require('../../libs/docx.min.js');
  window.jspdf = require('../../libs/jspdf.umd.min.js');
});

const longXPath = `/html/body/${'div[12]/section[3]/'.repeat(12)}button[2]`;
const locators = {
  v: 1, checkedAt: 'click', status: 'verified', confidence: 92, frame: 'iframe#pay', shadow: [], seleniumContext: null,
  items: [
    { type: 'ID', value: 'email_field', confidence: 92, status: 'verified', matches: 1, flags: [], selenium: 'By.id("email_field")', playwright: "page.locator('#email_field')" },
    { type: 'CSS', value: 'a[href="/a?b=1&c=<2>"]', confidence: 50, status: 'weak', matches: 1, flags: [], selenium: 's', playwright: 'p' },
    { type: 'XPath', value: longXPath, confidence: 25, status: 'weak', matches: 1, flags: ['positional'], selenium: 's', playwright: 'p' }
  ],
  drop: { v: 1, checkedAt: 'drag', status: 'weak', confidence: 60, frame: null, shadow: [], seleniumContext: null,
    items: [{ type: 'CSS', value: '#done-list', confidence: 60, status: 'weak', matches: 1, flags: [], selenium: 's', playwright: 'p' }] }
};
const EXPECTED = ['Locator: ID: email_field (92%, Verified)', 'Inside frame iframe#pay',
  'Alternative: CSS: a[href="/a?b=1&c=<2>"] (50%, Weak)', `Alternative: XPath: ${longXPath} (25%, Weak)`,
  'Drop target: CSS: #done-list (60%, Weak)'];

const data = () => ({
  session: { id: 'x', name: 'S', createdAt: '2026-01-01T00:00:00.000Z', startTime: '2026-01-01T00:00:00.000Z', stepCount: 2 },
  steps: [
    { id: 's1', sequence: 1, action: 'click', fieldName: 'Email', url: 'https://e.com/login', locators },
    { id: 's2', sequence: 2, action: 'click', fieldName: 'Sign in', url: 'https://e.com/login' }
  ],
  assets: []
});

/** Blobs here come from jsdom or from Node, depending on the library. */
async function bytes(content) {
  if (typeof content === 'string') return Buffer.from(content, 'latin1');
  if (typeof content.arrayBuffer === 'function') return Buffer.from(await content.arrayBuffer());
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(Buffer.from(r.result));
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(content);
  });
}

/** One file out of a zip, found through the central directory. */
function unzipEntry(zip, name) {
  let p = zip.readUInt32LE(zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])) + 16);
  while (zip.readUInt32LE(p) === 0x02014b50) {
    const [nameLen, extraLen, noteLen] = [zip.readUInt16LE(p + 28), zip.readUInt16LE(p + 30), zip.readUInt16LE(p + 32)];
    if (zip.toString('utf8', p + 46, p + 46 + nameLen) === name) {
      const at = zip.readUInt32LE(p + 42);
      const start = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28);
      const body = zip.subarray(start, start + zip.readUInt32LE(p + 20));
      return (zip.readUInt16LE(p + 10) === 8 ? zlib.inflateRawSync(body) : body).toString('utf8');
    }
    p += 46 + nameLen + extraLen + noteLen;
  }
  throw new Error(`${name} not in the zip`);
}

describe('review 9: locators in the real files', () => {
  let service;
  beforeEach(() => { service = new ExportService({ getAllAssets: async () => [] }); });

  it('Word (.docx)', async () => {
    const out = await service._buildDocxBlob(data(), 'x', () => {});
    expect(out.filename).toMatch(/\.docx$/);
    const xml = unzipEntry(await bytes(out.content ?? out.blob), 'word/document.xml');
    const paragraphs = xml.split('</w:p>').map((p) => [...p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
    for (const line of EXPECTED) expect(paragraphs).toContain(line);
    expect(paragraphs.filter((p) => p.startsWith('Locator: '))).toHaveLength(1); // none on step 2
  });

  it('PDF, long locators wrapped but whole', async () => {
    const out = await service._exportPDF(data(), 'x', () => {});
    expect(out.filename).toMatch(/\.pdf$/);
    const raw = (await bytes(out.content ?? out.blob)).toString('latin1');
    const text = [...raw.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)].map((m) => m[1].replace(/\\(.)/g, '$1')).join('');
    // Wrapping drops the space it breaks at, so compare without spaces.
    const tight = (s) => s.replace(/\s+/g, '');
    for (const line of EXPECTED) expect(tight(text)).toContain(tight(line));
  });
});

// Review 1, end to end: captured on the page, stored by the worker, exported.
describe('review 1: a secret in an address reaches no export', () => {
  const SECRET = 'dummyS3cretValue';
  const ADDRESSES = {
    'query token': `/reset?token=${SECRET}`,
    'signed URL': `https://files.example.com/a.pdf?X-Amz-Signature=${SECRET}`,
    'user and password': `https://bob:${SECRET}@files.example.com/a`,
    'hash token': `/callback#access_token=${SECRET}`,
    'path token': `/reset/9f8a7${SECRET}b6c5d4`,
    'encoded email': `/users/${SECRET}%40acme.com`
  };
  let checker;
  let mask;
  beforeAll(() => {
    if (!globalThis.CSS?.escape) globalThis.CSS = { ...(globalThis.CSS || {}), escape: (v) => String(v).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`) };
    const { SelectorEngine } = require('../../src/content/selector.js');
    const { LocatorChecker } = require('../../src/content/locator-checker.js');
    const { Redactor } = require('../../src/content/redactor.js');
    checker = new LocatorChecker(new SelectorEngine());
    const redactor = new Redactor();
    mask = (s) => redactor.maskValue(s, null, false);
  });

  /** Readable text of every format, from the file as downloaded. */
  async function allExports(d) {
    const service = new ExportService({ getAllAssets: async () => [] });
    const word = await service._buildDocxBlob(d, 'x', () => {});
    const pdf = await service._exportPDF(d, 'x', () => {});
    return {
      word: unzipEntry(await bytes(word.content ?? word.blob), 'word/document.xml'),
      pdf: [...(await bytes(pdf.content ?? pdf.blob)).toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)].map((m) => m[1]).join(''),
      markdown: service._exportMarkdown(d, 'x').content,
      csv: service._exportCSV(d, 'x').content,
      json: service._exportJSON(d, 'x').content
    };
  }

  for (const [name, address] of Object.entries(ADDRESSES)) {
    it(`${name}, in a link and in a frame address`, async () => {
      document.body.innerHTML = '<nav><a>Reset it</a><a href="/other">Other</a></nav><iframe></iframe><iframe src="/x"></iframe>';
      const link = document.querySelector('a');
      const frame = document.querySelector('iframe');
      link.setAttribute('href', address);
      frame.setAttribute('src', address);
      const opts = { mask, budgetMs: 1000 };
      const captured = [checker.collect(link, opts), checker.collect(link, { ...opts, frame: { locator: checker.frameLocator(frame, mask) } })];
      const d = data();
      d.steps = captured.map((c, i) => ({ id: `s${i}`, sequence: i + 1, action: 'click', fieldName: 'Reset it', url: 'https://e.com/login',
        locators: sanitizeLocators(c, maskGenericPII) }));
      for (const [format, text] of Object.entries(await allExports(d))) {
        expect(text, format).not.toContain(SECRET);
        expect(text, format).toContain('Link text'); // the step still has a locator to give
      }
    });
  }
});
