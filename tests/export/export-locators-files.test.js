import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createRequire } from 'module';
import zlib from 'zlib';
import { ExportService } from '../../src/core/export-service.js';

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
