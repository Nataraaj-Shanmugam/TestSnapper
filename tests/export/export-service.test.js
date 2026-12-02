import { describe, it, expect, beforeEach } from 'vitest';
import { ExportService } from '../../src/core/export-service.js';
import { Utils } from '../../src/core/utils.js';

// ExportService requires a storage instance in the constructor,
// but the pure methods we test here don't use it.
const fakeStorage = {};

// _escapeHtml was moved to Utils.escapeHtml during architecture refactor
describe('Utils.escapeHtml (formerly ExportService._escapeHtml)', () => {
  it('escapes ampersand', () => {
    expect(Utils.escapeHtml('a & b')).toBe('a &amp; b');
  });

  it('escapes less-than', () => {
    expect(Utils.escapeHtml('<div>')).toContain('&lt;');
  });

  it('escapes greater-than', () => {
    expect(Utils.escapeHtml('<div>')).toContain('&gt;');
  });

  it('returns empty string for null/undefined', () => {
    expect(Utils.escapeHtml(null)).toBe('');
    expect(Utils.escapeHtml(undefined)).toBe('');
  });

  it('returns plain text unchanged', () => {
    expect(Utils.escapeHtml('hello')).toBe('hello');
  });
});

describe('ExportService._formatSessionData', () => {
  let service;
  const session = {
    sessionId: 'abc-123',
    sessionName: 'Smoke Test',
    createdAt: 1700000000000,
    env: { url: 'https://example.com', title: 'Example' }
  };

  beforeEach(() => { service = new ExportService(fakeStorage); });

  it('returns an object', () => {
    const result = service._formatSessionData(session, 5);
    expect(typeof result).toBe('object');
    expect(result).not.toBeNull();
  });

  it('includes session id', () => {
    expect(service._formatSessionData(session, 5).id).toBe('abc-123');
  });

  it('includes session name', () => {
    expect(service._formatSessionData(session, 5).name).toBe('Smoke Test');
  });

  // T-39: this used to check JSON.stringify(...).toContain('7'), which also
  // passed with stepCount 0 because createdAt (1700000000000) contains a 7.
  it('includes step count', () => {
    expect(service._formatSessionData(session, 7).stepCount).toBe(7);
    expect(service._formatSessionData(session, 0).stepCount).toBe(0);
  });
});

describe('ExportService._isCancelled / cancelExport', () => {
  let service;
  beforeEach(() => { service = new ExportService(fakeStorage); });

  it('initially not cancelled for any session', () => {
    expect(service._isCancelled('session-1')).toBe(false);
  });

  it('marks session as cancelled after cancelExport()', () => {
    service.cancelExport('session-1');
    expect(service._isCancelled('session-1')).toBe(true);
  });

  it('clears cancellation after _clearCancellation()', () => {
    service.cancelExport('session-1');
    service._clearCancellation('session-1');
    expect(service._isCancelled('session-1')).toBe(false);
  });

  it('does not affect other sessions', () => {
    service.cancelExport('session-1');
    expect(service._isCancelled('session-2')).toBe(false);
  });
});

describe('ExportService._exportCSV — formula injection (CWE-1236)', () => {
  let service;
  beforeEach(() => { service = new ExportService(fakeStorage); });

  it('neutralizes a cell starting with = (HYPERLINK formula)', () => {
    const exportData = {
      steps: [
        { action: 'input', fieldName: '=HYPERLINK("x")', selector: { css: '#a' }, value: 'v', url: 'https://e.com' }
      ]
    };
    const { content } = service._exportCSV(exportData, 'abc-123');
    // The dangerous formula must be prefixed with an apostrophe inside the quoted cell.
    expect(content).toContain(`"'=HYPERLINK(""x"")"`);
    // And must NOT appear as a bare, executable formula.
    expect(content).not.toContain(`"=HYPERLINK`);
  });

  it('defuses leading +, -, @ characters', () => {
    expect(service._csvSafeCell('+1+1')).toBe("'+1+1");
    expect(service._csvSafeCell('-2-2')).toBe("'-2-2");
    expect(service._csvSafeCell('@cmd')).toBe("'@cmd");
    expect(service._csvSafeCell('\t=evil')).toBe("'\t=evil");
  });

  it('leaves ordinary values untouched', () => {
    expect(service._csvSafeCell('hello')).toBe('hello');
    expect(service._csvSafeCell('https://example.com')).toBe('https://example.com');
  });
});

describe('ExportService — unified output omits the locator (matches Word)', () => {
  let service;
  beforeEach(() => { service = new ExportService(fakeStorage); });

  const exportData = {
    session: { name: 'S', createdAt: new Date().toISOString(), stepCount: 1 },
    steps: [
      { action: 'click', fieldName: 'Login', selector: { css: '#login-btn', xpath: '//button' }, value: '', url: 'https://e.com' }
    ]
  };

  it('CSV has no Selector column and no selector value', () => {
    const { content } = service._exportCSV(exportData, 'abc-123');
    expect(content).not.toContain('Selector');
    expect(content).not.toContain('#login-btn');
    expect(content).toContain('Field Name');
  });

  it('JSON drops the selector from every step', () => {
    const { content } = service._exportJSON(exportData, 'abc-123');
    const parsed = JSON.parse(content);
    expect(parsed.steps[0].selector).toBeUndefined();
    expect(content).not.toContain('#login-btn');
    expect(parsed.steps[0].fieldName).toBe('Login');
  });

  it('Markdown has no Selector line', () => {
    const { content } = service._exportMarkdown(exportData, 'abc-123');
    expect(content).not.toContain('Selector');
    expect(content).not.toContain('#login-btn');
  });
});

describe('ExportService — Author / Start Time / End Time in every export', () => {
  let service;
  beforeEach(() => { service = new ExportService(fakeStorage); });

  const rawSession = { sessionId: 's1', sessionName: 'Login Flow', createdAt: '2026-06-01T10:00:00.000Z' };
  const withMeta = { ...rawSession, author: 'Jane Doe', startTime: '2026-06-01T10:00:00.000Z', endTime: '2026-06-01T10:05:00.000Z' };

  it('_formatExportTime renders 12-hour AM/PM with no seconds (matches the UI datetime-local picker)', () => {
    // 00:08 in 24-hour time = 12:08 AM in 12-hour time (same instant, the
    // bug report was a formatting mismatch, not a data mismatch).
    const midnightEight = new Date(2026, 6, 9, 0, 8, 53).toISOString();
    const formatted = service._formatExportTime(midnightEight);
    expect(formatted).toMatch(/12:08\s?AM/i);
    // No seconds component (no second colon-separated pair after the minutes).
    expect(formatted).not.toMatch(/:\d{2}:\d{2}\s?(AM|PM)/i);
    expect(service._formatExportTime(null)).toBe('N/A');
    expect(service._formatExportTime('not-a-date')).toBe('N/A');
  });

  it('_formatSessionData surfaces author/startTime/endTime with sane fallbacks', () => {
    const noMeta = service._formatSessionData(rawSession, 3);
    expect(noMeta.author).toBe('');
    expect(noMeta.startTime).toBe(rawSession.createdAt); // falls back to createdAt
    expect(noMeta.endTime).toBe('');

    const withMetaFormatted = service._formatSessionData(withMeta, 3);
    expect(withMetaFormatted.author).toBe('Jane Doe');
    expect(withMetaFormatted.startTime).toBe(withMeta.startTime);
    expect(withMetaFormatted.endTime).toBe(withMeta.endTime);
  });

  it('CSV includes an Author/Start Time/End Time preamble and unifies the filename to the session name', () => {
    const exportData = { session: service._formatSessionData(withMeta, 0), steps: [] };
    const { content, filename } = service._exportCSV(exportData, 's1');
    expect(content).toContain('Author');
    expect(content).toContain('Jane Doe');
    expect(content).toContain('Start Time');
    expect(content).toContain('End Time');
    expect(filename).toMatch(/^Login_Flow_\d+\.csv$/); // was testsnapper_<id>_<ts>.csv — now unified
  });

  it('CSV shows N/A when author/end time are absent (not "undefined")', () => {
    const exportData = { session: service._formatSessionData(rawSession, 0), steps: [] };
    const { content } = service._exportCSV(exportData, 's1');
    expect(content).not.toContain('undefined');
    expect(content).toMatch(/"N\/A"/);
  });

  it('JSON includes author/startTime/endTime on the session object', () => {
    const exportData = { session: service._formatSessionData(withMeta, 0), steps: [] };
    const { content } = service._exportJSON(exportData, 's1');
    const parsed = JSON.parse(content);
    expect(parsed.session.author).toBe('Jane Doe');
    expect(parsed.session.startTime).toBe(withMeta.startTime);
    expect(parsed.session.endTime).toBe(withMeta.endTime);
  });

  it('Markdown includes Author/Start Time/End Time lines', () => {
    const exportData = { session: service._formatSessionData(withMeta, 0), steps: [] };
    const { content } = service._exportMarkdown(exportData, 's1');
    expect(content).toContain('**Author:** Jane Doe');
    expect(content).toContain('**Start Time:**');
    expect(content).toContain('**End Time:**');
  });
});

describe('ExportService.exportSession — late cancellation', () => {
  const storage = {
    getSession: async () => ({ sessionId: 's1', sessionName: 'Late cancel', createdAt: '2026-10-01T10:00:00Z' }),
    getSteps: async () => [{ id: 'a', sequence: 1, action: 'click', fieldName: 'Save', url: 'https://app.test/' }],
    getAllAssets: async () => [],
  };

  it('does not return a file when Cancel lands after the last checkpoint', async () => {
    const service = new ExportService(storage);
    const exporting = service.exportSession('s1', 'json', (p) => {
      // The JSON builder has no checkpoints of its own; cancel as it starts.
      if (/Preparing JSON/.test(p.status)) service.cancelExport('s1');
    });
    await expect(exporting).rejects.toThrow(/cancel/i);
  });

  it('still exports normally when nothing was cancelled', async () => {
    const service = new ExportService(storage);
    const result = await service.exportSession('s1', 'json', () => {});
    expect(result.filename).toMatch(/\.json$/);
  });
});

describe('ExportService — E-1 verdicts and E-2 report header', () => {
  const service = new ExportService({});
  const session = {
    name: 'Checkout', author: 'QA', startTime: '2026-10-01T10:00:00Z', endTime: '',
    testCaseId: 'TC-142', buildVersion: '2.4.1', testEnvironment: '', ticketRef: 'QA-2281', stepCount: 3
  };
  const steps = [
    { id: 'a', sequence: 1, action: 'click', fieldName: 'Save', verdict: 'pass', url: 'https://app.test/' },
    { id: 'b', sequence: 2, action: 'type', fieldName: 'Card', value: '••••', verdict: 'fail', actualResult: 'Declined', url: 'https://app.test/' },
    { id: 'c', sequence: 3, action: 'screenshot', url: 'https://app.test/' },
    { id: 'd', sequence: 4, action: 'click', fieldName: 'Back', url: 'https://app.test/' }
  ];

  it('header rows include the filled-in report fields and a result summary', () => {
    const rows = Object.fromEntries(service._reportHeaderRows(session, steps));
    expect(rows['Test Case ID']).toBe('TC-142');
    expect(rows.Build).toBe('2.4.1');
    expect(rows.Ticket).toBe('QA-2281');
    expect(rows).not.toHaveProperty('Environment'); // empty fields are left out
    expect(rows.Result).toBe('FAILED — 1 passed, 1 failed, 1 not checked');
  });

  it('no result row when nothing has a verdict', () => {
    const rows = Object.fromEntries(service._reportHeaderRows(session, [{ action: 'click' }]));
    expect(rows).not.toHaveProperty('Result');
  });

  it('CSV has Result and Actual Result columns', () => {
    const { content } = service._exportCSV({ session, steps }, 's1');
    expect(content).toContain('"Result","Actual Result"');
    expect(content).toContain('"PASS",""');
    expect(content).toContain('"FAIL","Declined"');
    expect(content).toContain('"Test Case ID","TC-142"');
  });

  it('Markdown shows the header fields and each verdict', () => {
    const { content } = service._exportMarkdown({ session, steps }, 's1');
    expect(content).toContain('**Test Case ID:** TC-142');
    expect(content).toContain('- **Result:** PASS');
    expect(content).toContain('- **Result:** FAIL — actual result: Declined');
  });

  it('JSON carries the report fields and result counts', () => {
    const formatted = { ...service._formatSessionData({ sessionId: 's1', sessionName: 'Checkout', testCaseId: 'TC-142' }, 4), results: service._resultCounts(steps) };
    expect(formatted.testCaseId).toBe('TC-142');
    expect(formatted.results).toEqual({ passed: 1, failed: 1, notChecked: 1 });
  });
});

describe('ExportService — T-48: a page URL only where the page changed', () => {
  let service;
  beforeEach(() => { service = new ExportService(fakeStorage); });

  const product = 'https://shop.test/dp/B0F84?ref_=x';
  const store = 'https://shop.test/stores/Samsung';
  // The session from the report: navigate, screenshot, click on the same page, navigate…
  const steps = [
    { sequence: 1, action: 'navigate', value: product, url: product },
    { sequence: 2, action: 'screenshot', isManual: true, url: product },
    { sequence: 3, action: 'click', fieldName: 'Visit the Samsung Store', url: product },
    { sequence: 4, action: 'navigate', value: store, url: store },
    { sequence: 5, action: 'click', fieldName: 'New Releases', url: store },
    { sequence: 6, action: 'type', fieldName: 'Search', value: 'tv', url: 'https://shop.test/stores/Samsung#q' },
    { sequence: 7, action: 'apicall', value: 'GET', url: 'https://api.shop.test/x', apiStatus: 200 }
  ];
  const session = { name: 'Test', createdAt: '2026-10-03T08:34:00.000Z', stepCount: steps.length };

  it('prints each URL once: in the navigation sentence, then only when the page changes', () => {
    const { content } = service._exportMarkdown({ session, steps }, 's1');
    expect(content.split(product).length - 1).toBe(1);   // only "Navigate to …"
    expect(content.split(store).length - 1).toBe(2);     // "Navigate to …" + the #q page change
    expect(content).toContain('### 3. Click "Visit the Samsung Store"');
    expect(content).toContain('### 5. Click "New Releases"');
    expect(content).toContain('- **Page:** `https://shop.test/stores/Samsung#q`');
    expect(content).not.toContain('api.shop.test/x`');    // an API call's URL is not a page
    expect(content).not.toContain('NAVIGATE');
    expect(content).not.toContain('**URL:**');
  });

  it('shows the first page when the recording does not start with a navigation', () => {
    const state = { page: null };
    expect(service._pageChange({ action: 'click', url: product }, state)).toBe(product);
    expect(service._pageChange({ action: 'click', url: product }, state)).toBeNull();
  });

  it('sentences match the review page', () => {
    expect(Utils.describeStep({ action: 'navigate', value: store })).toBe(`Navigate to ${store}`);
    expect(Utils.describeStep({ action: 'type', fieldName: 'Full name', value: 'Jo' })).toBe('Type "Jo" in Full name');
    expect(Utils.describeStep({ action: 'select', fieldName: 'Country', value: 'Canada' })).toBe('Select "Canada" from Country');
    expect(Utils.describeStep({ action: 'uncheck', fieldName: 'Newsletter' })).toBe('Uncheck "Newsletter"');
    expect(Utils.describeStep({ action: 'screenshot', isManual: true })).toBe('Manual screenshot');
    expect(Utils.describeStep({ action: 'click', fieldName: 'X', description: 'My own words' })).toBe('My own words');
  });

  it('strips tokens from the navigation sentence (SEC-003)', () => {
    expect(service._stepSentence({ action: 'navigate', value: 'https://a.test/cb?token=SECRET&x=1' }))
      .not.toContain('SECRET');
  });
});

describe('1.1.8 release-test fixes (T-49, T-54, T-56)', () => {
  let service;
  beforeEach(() => { service = new ExportService(fakeStorage); });

  it('T-49: an untick reads "Uncheck", a radio reads its label', () => {
    expect(Utils.describeStep({ action: 'check', fieldName: 'Checkbox 2', value: 'unchecked' })).toBe('Uncheck "Checkbox 2"');
    expect(Utils.describeStep({ action: 'check', fieldName: 'Checkbox 1', value: 'checked' })).toBe('Check "Checkbox 1"');
    expect(Utils.describeStep({ action: 'select_radio', fieldName: 'Express delivery', value: 'exp' })).toBe('Select "Express delivery"');
  });

  it('T-54: PDF text keeps WinAnsi characters and replaces the rest', () => {
    const state = { lostChars: false };
    expect(service._pdfSafe('Type "Ünïcödé" — ok • ••••', state)).toBe('Type "Ünïcödé" — ok • ••••');
    expect(state.lostChars).toBe(false);
    expect(service._pdfSafe('GET /api/report → 500', state)).toBe('GET /api/report -> 500');
    expect(service._pdfSafe('Type "😀" in Reaction', state)).toBe('Type "?" in Reaction');
    expect(service._pdfSafe('Type "مرحبا" in Greeting', state)).toBe('Type "?" in Greeting');
    expect(state.lostChars).toBe(true);
  });

  it('T-56: CSV starts with a UTF-8 byte-order mark', () => {
    const { content } = service._exportCSV({ session: { name: 'S' }, steps: [{ action: 'click', fieldName: 'Go', sequence: 1 }] }, 's1');
    expect(content.charCodeAt(0)).toBe(0xFEFF);
    expect(content.slice(1).split('\n').slice(0, 2)).toEqual(['"Session","S"', '"Author","N/A"']);
  });

  it('T-68: CSV gives an API call its status, so a 500 is not read as a 200', () => {
    const api = (sequence, value, apiStatus) => ({ action: 'apicall', fieldName: 'API Call', value, apiStatus, sequence,
      url: 'https://app.test/api/orders?token=abc' });
    const { content } = service._exportCSV({ session: { name: 'S' }, steps: [
      api(1, 'GET', 200), api(2, 'POST', 500), api(3, 'GET', 'failed'), { action: 'click', fieldName: 'Go', value: '', sequence: 4 }
    ] }, 's1');
    const rows = content.split('\n').filter((l) => /^"\d+",/.test(l)).map((l) => l.split('","')[3]);
    expect(rows).toEqual(['GET → 200', 'POST → 500', 'GET → failed', '']);
    expect(content).not.toContain('token=abc');
  });
});

describe('ExportService — T-78 crafted step numbers', () => {
  const storage = {
    getSession: async () => ({ sessionId: 's1', sessionName: 'Restored', createdAt: '2026-12-01T10:00:00Z' }),
    getSteps: async () => [
      { id: 'a', sequence: '1\n\n<img src="https://attacker.example/beacon">', action: 'click', fieldName: 'Save', url: 'https://app.test/' },
      { id: 'b', sequence: 2, action: 'click', fieldName: 'Pay', url: 'https://app.test/' },
    ],
    getAllAssets: async () => [],
  };

  it.each(['markdown', 'csv', 'json'])('%s never prints a non-numeric sequence', async (format) => {
    const service = new ExportService(storage);
    const { content } = await service.exportSession('s1', format, () => {});
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    expect(text).not.toContain('attacker.example');
    expect(text).not.toContain('<img');
  });
});
