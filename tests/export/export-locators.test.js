import { describe, it, expect, beforeEach } from 'vitest';
import { ExportService } from '../../src/core/export-service.js';

// 1.1.11 "Capture locators": step.locators in every export format.

const locators = {
  v: 1, checkedAt: 'click', status: 'verified', confidence: 92,
  frame: null, shadow: [], seleniumContext: null,
  items: [
    { type: 'ID', value: 'email', confidence: 92, status: 'verified', matches: 1, flags: [],
      selenium: 'By.id("email")', playwright: "page.locator('#email')" },
    { type: 'XPath', value: '//input[@name="email"]', confidence: 60, status: 'weak', matches: 1, flags: ['positional'],
      selenium: 'By.xpath("//input[@name=\\"email\\"]")', playwright: "page.locator('xpath=//input[@name=\"email\"]')" }
  ]
};

const session = { name: 'S', createdAt: '2026-01-01T00:00:00.000Z', startTime: '2026-01-01T00:00:00.000Z', stepCount: 2 };

function baseSteps() {
  return [
    { id: 's1', sequence: 1, action: 'input', fieldName: 'Email', value: 'a@b.c', url: 'https://e.com/login',
      selector: { css: '#secret-selector' } },
    { id: 's2', sequence: 2, action: 'click', fieldName: 'Sign in', value: '', url: 'https://e.com/login' }
  ];
}

const csvRows = (content) => content.replace(/^\uFEFF/, '').split('\n');
const parseLine = (line) => line.slice(1, -1).split('","');

describe('ExportService — 1.1.11 locators', () => {
  let service;
  beforeEach(() => { service = new ExportService({}); });

  it('CSV is byte-for-byte unchanged when no step has locators', () => {
    const a = service._exportCSV({ session, steps: baseSteps() }, 'x').content;
    const b = service._exportCSV({ session, steps: baseSteps().map(s => ({ ...s, locators: undefined })) }, 'x').content;
    expect(a).toBe(b);
    expect(a).not.toContain('Locator');
    expect(a).not.toContain('Playwright');
    const header = csvRows(a).find(l => l.startsWith('"Step"'));
    expect(parseLine(header)).toEqual(['Step', 'Action', 'Field Name', 'Value', 'URL', 'Result', 'Actual Result']);
  });

  it('CSV adds locator columns and values when a step has locators', () => {
    const steps = baseSteps();
    steps[0].locators = locators;
    const rows = csvRows(service._exportCSV({ session, steps }, 'x').content);
    const header = parseLine(rows.find(l => l.startsWith('"Step"')));
    expect(header.slice(7)).toEqual(['Locator Type', 'Locator Value', 'Confidence', 'Locator Status',
      'Frame / Shadow', 'Selenium Context', 'Selenium', 'Playwright', 'Other Locators']);

    const r1 = rows.find(l => l.startsWith('"1",'));
    const r2 = rows.find(l => l.startsWith('"2",'));
    // Quotes are doubled inside CSV cells.
    expect(r1).toContain('"ID","email","92%","Verified","","","By.id(""email"")","page.locator(\'#email\')"');
    expect(r1).toContain('"XPath: //input[@name=""email""] (60%, Weak)"');
    expect(r2.split('","').length).toBe(16); // same width, empty locator cells
    expect(r2.endsWith('"","","","","","","","",""')).toBe(true);
    // The internal selector is still never exported.
    expect(rows.join('\n')).not.toContain('#secret-selector');
  });

  it('CSV joins several alternatives with " | " and shows None for an empty capture', () => {
    const steps = baseSteps();
    steps[0].locators = { ...locators, items: [...locators.items, { ...locators.items[1], type: 'CSS', value: 'input.e', confidence: 50 }] };
    steps[1].locators = { ...locators, status: 'none', confidence: 0, items: [] };
    const rows = csvRows(service._exportCSV({ session, steps }, 'x').content);
    expect(rows.find(l => l.startsWith('"1",'))).toContain('(60%, Weak) | CSS: input.e (50%, Weak)"');
    const r2 = parseLine(rows.find(l => l.startsWith('"2",')));
    expect(r2[7]).toBe('');
    expect(r2[10]).toBe('None');
  });

  it('CSV defuses a locator value that starts with =', () => {
    const steps = baseSteps();
    steps[0].locators = { ...locators, items: [{ ...locators.items[0], value: '=HYPERLINK("x")', selenium: '+cmd', playwright: '@evil' }] };
    const content = service._exportCSV({ session, steps }, 'x').content;
    expect(content).toContain(`"'=HYPERLINK(""x"")"`);
    expect(content).not.toContain(`"=HYPERLINK`);
    expect(content).toContain(`"'+cmd"`);
    expect(content).toContain(`"'@evil"`);
  });

  it('JSON keeps locators as stored and still strips selector', () => {
    const steps = baseSteps();
    steps[0].locators = locators;
    const { content } = service._exportJSON({ session, steps }, 'x');
    const parsed = JSON.parse(content);
    expect(parsed.steps[0].locators).toEqual(locators);
    expect(parsed.steps[0].selector).toBeUndefined();
    expect(parsed.steps[1]).not.toHaveProperty('locators');
    expect(content).not.toContain('#secret-selector');
  });

  it('Markdown puts each locator in a code span, so it can be copied from the raw file', () => {
    const steps = baseSteps();
    steps[0].locators = { ...locators, frame: 'iframe#pay_frame', items: [...locators.items,
      { ...locators.items[1], type: 'CSS', value: 'a[href="/a_b*c"]' }] };
    const { content } = service._exportMarkdown({ session, steps }, 'x');
    expect(content).toContain('- Locator: ID: `email` \\(92%, Verified\\)');
    expect(content).toContain('- Inside frame `iframe#pay_frame`');
    expect(content).toContain('- Alternative: XPath: `//input[@name="email"]` \\(60%, Weak\\)');
    expect(content).toContain('- Alternative: CSS: `a[href="/a_b*c"]` ');
    expect(content).not.toContain('#secret-selector');
    // Step 2 has no locators: no locator line follows it.
    const after2 = content.slice(content.indexOf('### 2.'));
    expect(after2).not.toContain('Locator');
  });

  it('Markdown: a value with HTML or backticks cannot leave its code span', () => {
    const steps = baseSteps();
    steps[0].locators = { ...locators, items: [
      { ...locators.items[0], type: 'CSS', value: '<img src=x>*a*' },
      { ...locators.items[0], type: 'CSS', value: '[title="a`` <b>x</b>"]' }] };
    const { content } = service._exportMarkdown({ session, steps }, 'x');
    expect(content).toContain('CSS: `<img src=x>*a*` ');
    expect(content).toContain('CSS: ```[title="a`` <b>x</b>"]``` ');
  });

  it('Markdown shows "none found" for a capture with no working locator', () => {
    const steps = baseSteps();
    steps[1].locators = { ...locators, status: 'none', confidence: 0, items: [] };
    const { content } = service._exportMarkdown({ session, steps }, 'x');
    expect(content).toContain('- Locator: none found \\(None\\)');
  });

  it('HTML .doc fallback escapes the locator lines', () => {
    const steps = [{ ...baseSteps()[0], locators: { ...locators, items: [{ ...locators.items[0], value: '<b>x</b>' }] } }];
    const html = service._htmlLocatorLines(steps[0].locators);
    expect(html).toContain('ID: &lt;b&gt;x&lt;/b&gt; (92%, Verified)');
    expect(html).not.toContain('<b>x');
    expect(service._htmlLocatorLines(undefined)).toBe('');
  });

  // Review 6 and 7: a frame with no path, the Selenium context, and a drop target.
  it('a missing frame path and a drop target are said in every text format', () => {
    const steps = baseSteps();
    const weak = { ...locators.items[0], confidence: 50, status: 'weak', flags: ['frame-path-missing'] };
    steps[0].locators = { ...locators, status: 'weak', confidence: 50, frameNote: 'nested', items: [weak],
      drop: { ...locators, seleniumContext: null, items: [{ ...locators.items[0], value: 'done-list' }] } };
    steps[1].locators = { ...locators, seleniumContext: 'driver.switchTo().frame(0)' };
    const md = service._exportMarkdown({ session, steps }, 'x').content;
    expect(md).toContain('the frame path is missing');
    expect(md).toContain('- Drop target: ID: `done-list` ');
    const rows = csvRows(service._exportCSV({ session, steps }, 'x').content);
    const r1 = rows.find(l => l.startsWith('"1",'));
    expect(r1).toContain('"50%","Weak","Inside a nested frame; the frame path is missing');
    expect(r1).toContain('Drop target: ID: done-list (92%, Verified)"');
    expect(rows.find(l => l.startsWith('"2",'))).toContain('"driver.switchTo().frame(0)","By.id(');
  });
});
