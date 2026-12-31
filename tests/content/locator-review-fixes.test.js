/**
 * Locator capture (1.1.11): the findings of the PR #8 review, reproduced with
 * real page elements. Checker and recorder are the shipped content scripts.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createRequire } from 'module';
import { createChromeMock } from '../helpers/chrome-mock.js';
import { sanitizeLocators, locatorTextIsUnsafe, locatorLines } from '../../src/core/locator-utils.js';
import { maskGenericPII } from '../../src/core/privacy-utils.js';

const require = createRequire(import.meta.url);
const FILES = ['logger.js', 'selector.js', 'locator-checker.js', 'field-name-resolver.js', 'redactor.js', 'typed-text.js', 'content.js'];
const cssEscape = (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);

let mock;
let cs;
let checker;
let mask;

beforeAll(() => {
  if (!globalThis.CSS?.escape) globalThis.CSS = { ...(globalThis.CSS || {}), escape: cssEscape };
  mock = createChromeMock();
  globalThis.chrome = mock.chrome;
  window.chrome = mock.chrome;
  for (const f of FILES) {
    const exported = require(`../../src/content/${f}`);
    if (f === 'content.js') cs = exported;
  }
  checker = new window.LocatorChecker(new window.SelectorEngine());
  const redactor = new window.Redactor();
  mask = (s) => redactor.maskValue(s, null, false);
});

beforeEach(() => {
  document.body.innerHTML = '';
  mock.chrome.runtime.sendMessage.mockClear();
  cs.state.isRecording = true;
  cs.state.isModalOpen = false;
  cs.state.isPaused = false;
  cs.state.currentSessionId = 'session-1';
  cs.state.lastInteraction = { element: null, action: null, timestamp: 0, value: null };
  cs.state.pendingInputs.clear();
  cs.state.recordedValues = new WeakMap();
  cs.state.enterSubmit = null;
  cs.state.submitTrigger = null;
  cs.state.sessionSettings = { askFieldNames: false, captureLocators: true };
});

const collect = (el, opts = {}) => checker.collect(el, { mask, budgetMs: 1000, ...opts });
const sentSteps = () => mock.chrome.runtime.sendMessage.mock.calls
  .map(([m]) => m).filter((m) => m && m.action === 'addStep').map((m) => m.stepData);
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const trusted = (target, extra = {}) => ({ isTrusted: true, target, button: 0, preventDefault() {}, ...extra });

// ── 1 and 3: secrets and personal data ──────────────────────────────────────

const SECRET = 'dummyS3cretValue';
const UNSAFE_ADDRESSES = {
  'query token': `/reset?token=${SECRET}`,
  'query token without a slash': `reset?token=${SECRET}`,
  'second parameter': `/go?page=2&access_token=${SECRET}`,
  'encoded parameter name': `/go?user%5Btoken%5D=${SECRET}`,
  'signed URL': `https://files.example.com/a.pdf?X-Amz-Date=20261223&X-Amz-Signature=${SECRET}`,
  'user and password': `https://bob:${SECRET}@files.example.com/a`,
  'protocol-relative user and password': `//bob:${SECRET}@files.example.com/a`,
  'hash token': `/callback#access_token=${SECRET}&token_type=Bearer`,
  'hash route token': `/app#/reset?token=${SECRET}`,
  'path token': `/reset/9f8a7${SECRET}b6c5d4`,
  'relative path token': `reset/9f8a7${SECRET}b6c5d4`,
  'opaque value in a harmless parameter': `/join?i=9f8a7${SECRET}b6c5d4`,
  'email in the path': `/users/${SECRET}@acme.com`,
  'encoded email in the path': `/users/${SECRET}%40acme.com`,
  'twice-encoded email': `/users/${SECRET}%2540acme.com`,
};
const SAFE_ADDRESSES = ['/pricing', '/docs/getting-started', 'help.html', '/order/5003', '/list?page=2&sort=price',
  'https://www.example.com/us/en/offers/', '/item/3f2b8c1e-1234-4abc-9def-0123456789ab', '/wiki/Token_ring', '../up#section-2',
  'https://medium.com/@someone/post', 'https://d111111abcdef8.cloudfront.net/logo'];

describe('review 1 and 3: secrets and personal data never reach a locator', () => {
  for (const [name, href] of Object.entries(UNSAFE_ADDRESSES)) {
    it(`link: ${name}`, () => {
      document.body.innerHTML = '<nav><a class="reset-link">Reset it</a><a href="/other">Other</a></nav>';
      const el = document.querySelector('a');
      el.setAttribute('href', href);
      const r = collect(el);
      expect(JSON.stringify(r)).not.toContain(SECRET);
      expect(r.items[0]).toMatchObject({ type: 'Link text', value: 'Reset it', status: 'verified' });
    });

    it(`iframe src: ${name}`, () => {
      document.body.innerHTML = '<main><iframe></iframe><iframe src="/x"></iframe></main>';
      const f = document.querySelector('iframe');
      f.setAttribute('src', href);
      const sel = checker.frameLocator(f, mask);
      expect(sel).not.toContain(SECRET);
      expect([...document.querySelectorAll(sel)]).toEqual([f]);
    });
  }

  it('a plain address still gets its locator, for a link and a frame', () => {
    // jsdom's selector engine can't match "&" in an attribute value; the check itself is covered below.
    for (const href of SAFE_ADDRESSES.filter((a) => !a.includes('&'))) {
      document.body.innerHTML = '<a><i></i></a><a href="/zzz"><i></i></a><iframe></iframe><iframe src="/zzz"></iframe>';
      document.querySelector('a').setAttribute('href', href);
      document.querySelector('iframe').setAttribute('src', href);
      expect(collect(document.querySelector('a')).items.map((i) => i.value), href).toContain(`a[href="${href}"]`);
      expect(checker.frameLocator(document.querySelector('iframe'), mask)).toBe(`iframe[src="${href}"]`);
    }
  });

  it('a frame skips a title holding an email and takes the next safe attribute', () => {
    document.body.innerHTML = '<iframe title="Inbox of jane@acme.com" src="/inbox"></iframe><iframe src="/b"></iframe>';
    expect(checker.frameLocator(document.querySelector('iframe'), mask)).toBe('iframe[src="/inbox"]');
  });

  it('link text that is itself a reset address is not used', () => {
    document.body.innerHTML = `<p><a href="/r">https://app.test/reset?token=${SECRET}</a></p>`;
    expect(JSON.stringify(collect(document.querySelector('a')))).not.toContain(SECRET);
  });

  it('an ancestor id holding an email is not an anchor; the next stable ancestor is', () => {
    document.body.innerHTML = '<div id="people"><section id="row-jane@acme.com"><button><i></i></button></section><section><button><i></i></button></section></div>';
    const r = collect(document.querySelector('button'));
    expect(JSON.stringify(r)).not.toMatch(/jane/);
    expect(r.items.some((i) => i.value.startsWith('#people '))).toBe(true);
  });

  it('a shadow host is not located by an attribute holding an email', () => {
    document.body.innerHTML = '<user-card title="jane@acme.com" class="card"></user-card><user-card></user-card>';
    const root = document.querySelector('user-card').attachShadow({ mode: 'open' });
    root.innerHTML = '<button id="go">Go</button>';
    const r = collect(root.getElementById('go'));
    expect(r.shadow).toEqual(['user-card.card']);
  });

  it('the worker drops the same text, whatever field it arrives in', () => {
    const good = { type: 'ID', value: 'ok', confidence: 92, matches: 1, flags: [], selenium: 'By.id("ok")', playwright: "page.locator('#ok')" };
    const base = { v: 1, checkedAt: 'click', frame: null, shadow: [], seleniumContext: null };
    for (const [name, href] of Object.entries(UNSAFE_ADDRESSES)) {
      const css = `a[href="${href}"]`;
      const java = css.replace(/"/g, '\\"');
      for (const over of [
        { type: 'CSS', value: css },
        { type: 'CSS', value: 'a.x', selenium: `By.cssSelector("${java}")` },
        { type: 'CSS', value: 'a.x', playwright: `page.locator('${css}')` },
      ]) {
        const out = sanitizeLocators({ ...base, items: [{ ...good, ...over }, good] }, maskGenericPII);
        expect(out.items.map((i) => i.value), name).toEqual(['ok']);
      }
      const framed = sanitizeLocators({
        ...base, items: [{ ...good, playwright: `page.frameLocator('iframe[src="${href}"]').locator('#ok')` }, good],
        frame: `iframe[src="${href}"]`,
        seleniumContext: `driver.switchTo().frame(driver.findElement(By.cssSelector("iframe[src=\\"${href}\\"]")))`
      }, maskGenericPII);
      expect(JSON.stringify(framed), name).not.toContain(SECRET);
      expect(framed, name).toMatchObject({ frame: null, frameNote: 'unmatched', seleniumContext: null, status: 'weak' });
    }
    const escaped = { ...good, type: 'CSS', value: '#row-jane\\@acme\\.com button',
      selenium: 'By.cssSelector("#row-jane\\\\@acme\\\\.com button")', playwright: "page.locator('#row-jane\\\\@acme\\\\.com button')" };
    expect(sanitizeLocators({ ...base, items: [escaped, good] }, maskGenericPII).items).toHaveLength(1);
  });

  it('page and worker checks agree on every address', () => {
    const wrap = [(a) => `a[href="${a}"]`, (a) => `iframe[src="${a}"]`];
    for (const w of wrap) {
      for (const [name, a] of Object.entries(UNSAFE_ADDRESSES)) {
        expect(checker._isUnsafeText(w(a), mask), name).toBe(true);
        expect(locatorTextIsUnsafe(w(a), maskGenericPII), name).toBe(true);
      }
      for (const a of SAFE_ADDRESSES) {
        expect(checker._isUnsafeText(w(a), mask), a).toBe(false);
        expect(locatorTextIsUnsafe(w(a), maskGenericPII), a).toBe(false);
      }
    }
    // Not addresses: long names with digits are ordinary ids and test ids.
    for (const t of ['[data-testid="checkout-step-2-payment-form"]', '#token-list > a', '//a[normalize-space(.)="Reset your password"]',
      'div.ProductCard_card__x9a2b1c3d4e5f6', '[name="user[token]"]']) {
      expect(checker._isUnsafeText(t, mask), t).toBe(false);
      expect(locatorTextIsUnsafe(t, maskGenericPII), t).toBe(false);
    }
  });
});

// ── 2: React useId ──────────────────────────────────────────────────────────

describe('review 2: ids React generates', () => {
  const GENERATED = [':r1a:', ':r0:', ':R2em6:', ':R2em6H1:', '«r1a»', '«R2em6»', '«R2em6H1»', '_r_1a_', '_R_2em6_', '_R_2em6H1_',
    'react-aria-:R2em6:', 'react-aria-:r1a:-label', 'react-aria-_r_1a_', 'radix-_R_2em6_-trigger', 'react-collapsed-panel-:R2em6:',
    'panel_r_1a_', ':app-r3:', '_app-r_3_', 'field-«r1a»-error', '_r_1a_-label'];
  const STABLE = ['oauth2client', 'base64encoder', 'sha256sum', 'step2of3', 'btn-oauth2client', 'user_r_2_name', 'item123', 'h2-title',
    'search-2024', 'nav-link-accountList', '_private', 'form:results2'];

  it('each form is flagged and never Verified, on the element', () => {
    for (const id of GENERATED) {
      document.body.innerHTML = '<button>Go</button>';
      const el = document.querySelector('button');
      el.id = id;
      const r = collect(el);
      const item = r.items.find((i) => i.type === 'ID');
      expect(item?.flags, id).toContain('generated-id');
      expect(item.status, id).toBe('weak');
      expect(r.items[0].type, id).not.toBe('ID');
    }
  });

  it('none is used as an anchor, for a frame or for a shadow host', () => {
    for (const id of GENERATED) {
      document.body.innerHTML = '<div><button><i></i></button></div><div><button><i></i></button></div><iframe title="Pay"></iframe><x-host class="h"></x-host>';
      document.querySelector('div').id = id;
      document.querySelector('iframe').id = id;
      const host = document.querySelector('x-host');
      host.id = id;
      host.attachShadow({ mode: 'open' }).innerHTML = '<b id="in">x</b>';
      expect(collect(document.querySelector('button')).items.some((i) => i.value.startsWith('#')), id).toBe(false);
      expect(checker.frameLocator(document.querySelector('iframe'), mask), id).toBe('iframe[title="Pay"]');
      expect(collect(host.shadowRoot.getElementById('in')).shadow, id).toEqual(['x-host.h']);
    }
  });

  it('ordinary names with digits inside stay stable', () => {
    for (const id of STABLE) {
      document.body.innerHTML = '<button>Go</button>';
      document.querySelector('button').id = id;
      expect(collect(document.querySelector('button')).items[0], id).toMatchObject({ type: 'ID', status: 'verified', flags: [] });
    }
  });
});

describe('random endings with a run of letters that could be a word', () => {
  // As people write them: words around a number, also in other languages and in camelCase.
  const READABLE = `step1button step2content tab3panel tab1link card1title card2image item1name item3price line1text line2amount
    address1line address2street phone1number phone2label email2field option1label option3text question5answer answer2text row3column
    row12cell col4header section2title section4body menu1link page2link page10button image3caption slide1image slide4text chapter3title
    level2heading player1score player2name team1logo team2score passenger1name passenger2seat guest3email child1age room2type day3plan
    day1weather week12total quarter4report month6chart year2024budget report2024summary budget2025plan plan3price tier2benefits
    upload2progress video2player audio1track track4title group1member user1avatar account2balance card4number address2zip account1iban
    coupon1code price2max filter1min date1start date2end time1from time2until flight1depart leg1airport stop2city country2code
    oauth2login oauth2client oauth2token base64input base64encoder sha256hash utf8decoder http2toggle html5video web3wallet vue3component
    bootstrap5modal ipv4address ipv6address layer2network level3support best5products first100users last30days next7days step2of3
    page3of10 item4of12 section1row2 table1row4 panel2tab1 step3Button addressLine2Input oauth2ClientId html5VideoPlayer step2Of3
    schritt2von3 adresse2zeile zeile3spalte etape2sur3 ligne2montant paso2de3 linea2importe passo2di3 indirizzo1via linha2valor
    stap2van3 regel1bedrag krok1dalej wiersz2kwota adim2devam`.split(/\s+/);

  it('readable ones stay stable', () => {
    for (const id of READABLE) for (const whole of [id, `field-${id}`]) expect(checker._isGeneratedId(whole), whole).toBe(false);
  });

  it('those the review found are flagged', () => {
    for (const id of ['field-areda9tv', 'field-one1txed', 'btn-pobenb8hlo', 'menu-tr8aoneplt', 'x-maunabu8qo']) expect(checker._isGeneratedId(id), id).toBe(true);
  });

  it('of 20,000 random endings, few that mix letters and digits get through', () => {
    // A fixed series, so the numbers are the same every time (mulberry32).
    let state = 7;
    const next = () => {
      state = (state + 0x6D2B79F5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const LOWER = '0123456789abcdefghijklmnopqrstuvwxyz';
    for (const [signs, length, all, mixed] of [[LOWER, 8, 17, 0.6], [LOWER, 10, 9.5, 1.2], [`${LOWER}ABCDEFGHIJKLMNOPQRSTUVWXYZ`, 10, 26, 0.5]]) {
      let through = 0;
      let mixedThrough = 0;
      for (let i = 0; i < 20_000; i++) {
        const tail = Array.from({ length }, () => signs[Math.floor(next() * signs.length)]).join('');
        if (checker._isGeneratedId(`field-${tail}`)) continue;
        through++;
        // Letters only, or a word and a number, can't be told from a name (DEVELOPER_GUIDE.md).
        if (!/^(?:[a-z]+\d*|\d+[a-z]+)$/i.test(tail)) mixedThrough++;
      }
      expect(through / 200, `${length} of ${signs.length} signs, in percent`).toBeLessThan(all);
      expect(mixedThrough / 200, `mixed, ${length} of ${signs.length} signs, in percent`).toBeLessThan(mixed);
    }
  });
});

// ── 4: detached elements ────────────────────────────────────────────────────

describe('review 4: an element no longer on the page', () => {
  it('gets status none, never a match', () => {
    document.body.innerHTML = '<div><input id="q" name="q"></div>';
    const el = document.getElementById('q');
    document.body.innerHTML = '';
    expect(collect(el)).toMatchObject({ status: 'none', confidence: 0, items: [] });
  });

  it('inside a removed shadow host too', () => {
    document.body.innerHTML = '<x-a></x-a>';
    const host = document.querySelector('x-a');
    host.attachShadow({ mode: 'open' }).innerHTML = '<button id="b">B</button>';
    host.remove();
    expect(collect(host.shadowRoot.getElementById('b'))).toMatchObject({ status: 'none', items: [] });
  });

  it('typing: a field replaced before the step is saved keeps the locators checked while it was there', async () => {
    document.body.innerHTML = '<div id="w"><input id="q" name="q" aria-label="Search"></div>';
    const el = document.getElementById('q');
    el.value = 'boots';
    cs.handleInput(trusted(el));
    document.getElementById('w').innerHTML = '<input class="rich" aria-label="Search">';
    await tick(900);
    const [step] = sentSteps();
    expect(step).toMatchObject({ action: 'type', value: 'boots' });
    expect(step.locators.items[0]).toMatchObject({ type: 'ID', value: 'q', matches: 1 });
    expect(JSON.stringify(step.locators)).not.toContain('boots');
  });

  it('typing with the setting off does no locator work', async () => {
    cs.state.sessionSettings = { askFieldNames: false };
    const real = cs.state.locatorChecker;
    let calls = 0;
    cs.state.locatorChecker = { collect() { calls++; return null; } };
    try {
      document.body.innerHTML = '<input id="q2">';
      const el = document.getElementById('q2');
      el.value = 'x';
      cs.handleInput(trusted(el));
      await tick(900);
      expect(sentSteps()).toHaveLength(1);
      expect('locators' in sentSteps()[0]).toBe(false);
      expect(calls).toBe(0);
    } finally { cs.state.locatorChecker = real; }
  });
});

// ── 5: form controls that shadow DOM properties ─────────────────────────────

describe('review 5: a form whose controls are named like DOM properties', () => {
  const xpathHits = (xp) => {
    const r = document.evaluate(xp, document, null, 7, null);
    return Array.from({ length: r.snapshotLength }, (_, i) => r.snapshotItem(i));
  };

  // jsdom doesn't give a form its controls as properties; Chromium does (the
  // live check's own page covers that). The override is added by hand here.
  const clobber = (form) => {
    for (const c of form.elements) if (c.name) Object.defineProperty(form, c.name, { value: c, configurable: true });
    return form;
  };

  it('every locator of each control finds that control', () => {
    document.body.innerHTML = '<form id="booking"><input name="children"><input><input></form>';
    const form = clobber(document.querySelector('form'));
    expect(form.children).toBe(form.elements[0]);
    for (const el of [...document.querySelectorAll('input')]) {
      const r = collect(el);
      expect(r.items.length).toBeGreaterThan(0);
      for (const it of r.items) {
        const hits = it.type === 'XPath' ? xpathHits(it.value) : [...document.querySelectorAll(it.type === 'Name' ? `[name="${it.value}"]` : it.value)];
        expect(hits, `${it.type} ${it.value}`).toEqual([el]);
      }
    }
    expect(collect([...document.querySelectorAll('input')].pop()).items.map((i) => i.value)).toEqual(
      expect.arrayContaining(['#booking input:nth-of-type(3)']));
  });

  it('the form itself gets its real id, classes and tag', () => {
    document.body.innerHTML = '<form id="booking" class="wide"><input name="id"><input name="className"><input name="localName"><input name="getAttribute"></form>';
    const form = clobber(document.querySelector('form'));
    // Only the builders: jsdom's selector engine reads the same overridden properties.
    const ctx = { element: form, inShadow: false };
    expect(checker._idCandidates(ctx)[0].value).toBe('booking');
    expect(checker._classCandidates(ctx)[0].value).toBe('form.wide');
    expect(checker._anchorSelector(form, mask)).toBe('#booking');
  });

  it('paths climb through a form with controls named parentElement and parentNode', () => {
    document.body.innerHTML = '<form id="f"><input name="parentElement"><input name="parentNode"><input name="children"></form>';
    const [, second] = document.querySelectorAll('input');
    const form = clobber(document.querySelector('form'));
    // Only the path builders: jsdom's own selector engine loops on such a form.
    expect(checker._absoluteXPath(second)).toBe('/html/body/form/input[2]');
    expect(checker._cssPath(second, document)).toBe('html > body > form > input:nth-of-type(2)');
    expect(checker._childPath(document.body, second)).toBe('form > input:nth-of-type(2)');
    for (const n of ['parentElement', 'parentNode', 'children']) delete form[n];
  });

  it('a positional path that names something else is dropped, not trusted', () => {
    document.body.innerHTML = '<div><input><input></div>';
    const el = document.querySelectorAll('input')[1];
    const real = checker._absoluteXPath;
    checker._absoluteXPath = () => '/html/body/div/input[1]';
    try {
      expect(collect(el).items.some((i) => i.value === '/html/body/div/input[1]')).toBe(false);
    } finally { checker._absoluteXPath = real; }
  });

  it('custom tags that start like an SVG name keep the positional fallback', () => {
    document.body.innerHTML = '<g-popup></g-popup><g-popup></g-popup>';
    expect(collect(document.querySelectorAll('g-popup')[1]).items.map((i) => i.value)).toEqual(['/html/body/g-popup[2]']);
  });
});

// ── 6: frames without a path ────────────────────────────────────────────────

describe('review 6: a frame whose path is missing', () => {
  for (const note of ['nested', 'unmatched', 'ambiguous']) {
    it(`${note}: weak, flagged, and said in the exports`, () => {
      document.body.innerHTML = '<input id="otp">';
      const r = collect(document.getElementById('otp'), { frame: { locator: null, note } });
      expect(r.status).toBe('weak');
      for (const it of r.items) {
        expect(it.status).toBe('weak');
        expect(it.flags).toContain('frame-path-missing');
      }
      const stored = sanitizeLocators(r, maskGenericPII);
      expect(stored.status).toBe('weak');
      expect(locatorLines(stored).join('\n')).toMatch(/frame path (is )?missing/i);
    });
  }

  it('the worker does not accept Verified for such a step', () => {
    const out = sanitizeLocators({ v: 1, checkedAt: 'click', frame: null, frameNote: 'nested', shadow: [], items: [
      { type: 'ID', value: 'otp', confidence: 92, matches: 1, flags: [], selenium: 'By.id("otp")', playwright: "page.locator('#otp')" }] }, maskGenericPII);
    expect(out.status).toBe('weak');
    expect(out.items[0].flags).toContain('frame-path-missing');
  });
});

// ── 7: drag and drop ────────────────────────────────────────────────────────

describe('review 7: drag steps', () => {
  it('the source is read when the drag starts, and the drop target is saved too', async () => {
    document.body.innerHTML = '<ul id="todo"><li draggable="true" class="row">One</li><li draggable="true" class="row">Two</li></ul><ul id="done" aria-label="Done"></ul>';
    const src = document.querySelector('li');
    cs.handleDragStart(trusted(src));
    // A sortable list moves the row while it is dragged.
    document.getElementById('done').appendChild(src);
    cs.handleDrop(trusted(document.getElementById('done')));
    await tick();
    const [step] = sentSteps();
    expect(step.action).toBe('drag');
    const values = step.locators.items.map((i) => i.value);
    expect(values).toContain('#todo li:nth-of-type(1)');
    expect(values.some((v) => v.includes('done'))).toBe(false);
    expect(step.locators.drop.items[0]).toMatchObject({ type: 'ID', value: 'done' });

    const stored = sanitizeLocators(step.locators, maskGenericPII);
    expect(stored.drop.items[0].value).toBe('done');
    expect(locatorLines(stored).some((l) => l.startsWith('Drop target: ID: done'))).toBe(true);
  });

  it('with the setting off a drag step has no locators', async () => {
    cs.state.sessionSettings = { askFieldNames: false };
    document.body.innerHTML = '<p id="a" draggable="true">A</p><p id="b">B</p>';
    cs.handleDragStart(trusted(document.getElementById('a')));
    cs.handleDrop(trusted(document.getElementById('b')));
    await tick();
    expect('locators' in sentSteps()[0]).toBe(false);
  });
});

// ── P3: classes that come and go ────────────────────────────────────────────

describe('review P3: state classes', () => {
  it('are not offered as stable classes', () => {
    document.body.innerHTML = '<div class="focus-visible btn--active Mui-focused field--has-value field"><i></i></div>';
    const r = collect(document.querySelector('div'));
    expect(JSON.stringify(r.items)).not.toMatch(/focus-visible|--active|Mui-focused|has-value/);
    expect(r.items.some((i) => i.value === 'div.field')).toBe(true);
  });
});
