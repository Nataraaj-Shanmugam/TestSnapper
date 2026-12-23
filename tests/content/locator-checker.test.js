/**
 * Locator capture (1.1.11): the checker builds locators for an element and
 * checks each one on the page. The core promise is that every locator it
 * reports as unique really resolves to that element, with the same lookup
 * Selenium's By.<type> would use, so these tests resolve each one back.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

function cssEscape(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
}

let checker;

beforeAll(() => {
  if (!globalThis.CSS?.escape) globalThis.CSS = { ...(globalThis.CSS || {}), escape: cssEscape };
  const { SelectorEngine } = require('../../src/content/selector.js');
  const { LocatorChecker } = require('../../src/content/locator-checker.js');
  checker = new LocatorChecker(new SelectorEngine());
});

beforeEach(() => {
  document.body.innerHTML = '';
});

/** Every element the locator matches, looked up the way Selenium would. */
function resolve(item, root = document) {
  switch (item.type) {
    case 'ID': return [...root.querySelectorAll(`#${cssEscape(item.value)}`)];
    case 'Name': return [...root.querySelectorAll(`[name="${item.value}"]`)];
    case 'CSS': return [...root.querySelectorAll(item.value)];
    case 'XPath': {
      const r = document.evaluate(item.value, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      return Array.from({ length: r.snapshotLength }, (_, i) => r.snapshotItem(i));
    }
    case 'Link text':
      return [...root.querySelectorAll('a[href]')].filter((a) => a.textContent.replace(/\s+/g, ' ').trim() === item.value);
    default: throw new Error(`unknown type ${item.type}`);
  }
}

function expectAllResolveTo(result, element, root) {
  expect(result.items.length).toBeGreaterThan(0);
  for (const item of result.items) {
    expect(resolve(item, root), `${item.type} ${item.value}`).toEqual([element]);
    expect(item.matches).toBe(1);
  }
}

describe('LocatorChecker — types, values and confidence', () => {
  it('a stable id is the best locator, verified, with Selenium and Playwright snippets', () => {
    document.body.innerHTML = '<form><label for="email">Email</label><input id="email" name="email" type="email"></form>';
    const el = document.getElementById('email');
    const r = checker.collect(el, { checkedAt: 'change' });
    expect(r.v).toBe(1);
    expect(r.checkedAt).toBe('change');
    expect(r.items[0]).toMatchObject({ type: 'ID', value: 'email', status: 'verified', selenium: 'By.id("email")', playwright: "page.locator('#email')" });
    expect(r.items[0].confidence).toBeGreaterThanOrEqual(90);
    expect(r.status).toBe('verified');
    expect(r.confidence).toBe(r.items[0].confidence);
    expect(r.items.length).toBeLessThanOrEqual(4);
    expectAllResolveTo(r, el);
  });

  it('a test id outranks a generated id, which is flagged and scored down', () => {
    document.body.innerHTML = '<button id=":r1a:" data-testid="save-btn">Save</button>';
    const el = document.querySelector('button');
    const r = checker.collect(el);
    expect(r.items[0]).toMatchObject({ type: 'CSS', value: '[data-testid="save-btn"]' });
    const gen = r.items.find((i) => i.type === 'ID');
    if (gen) {
      expect(gen.flags).toContain('generated-id');
      expect(gen.confidence).toBeLessThan(70);
      expect(gen.status).toBe('weak');
    }
    expectAllResolveTo(r, el);
  });

  it('ids that change per load are flagged: Amazon a-autoid, jQuery UI, random suffixes', () => {
    for (const id of ['a-autoid-2', 'ui-id-3', 'gwt-uid-7', 'btn-3c10rx', 'menu_k3j9x2', 'btn-h1dqtf']) {
      document.body.innerHTML = `<button id="${id}">Go</button>`;
      const r = checker.collect(document.querySelector('button'));
      const item = r.items.find((i) => i.type === 'ID');
      expect(item?.flags, id).toContain('generated-id');
      expect(item.status, id).toBe('weak');
    }
    for (const id of ['email', 'submit-btn', 'item123', 'nav-link-accountList', 'h2-title', 'step2', 'search-2024']) {
      document.body.innerHTML = `<button id="${id}">Go</button>`;
      const r = checker.collect(document.querySelector('button'));
      expect(r.items[0], id).toMatchObject({ type: 'ID', status: 'verified' });
    }
  });

  it('a Name locator uses By.name and resolves', () => {
    document.body.innerHTML = '<input name="username"><input name="other">';
    const el = document.querySelector('[name=username]');
    const r = checker.collect(el);
    const nm = r.items.find((i) => i.type === 'Name');
    expect(nm).toMatchObject({ value: 'username', selenium: 'By.name("username")', playwright: `page.locator('[name="username"]')` });
    expectAllResolveTo(r, el);
  });

  it('a button with text only gets a normalize-space XPath that sees nested spans', () => {
    document.body.innerHTML = '<div><button class="btn primary"><span>Next</span> step</button><button>Back</button></div>';
    const el = document.querySelector('button');
    const r = checker.collect(el);
    const xp = r.items.find((i) => i.type === 'XPath' && i.value.includes('normalize-space'));
    expect(xp.value).toBe('//button[normalize-space(.)="Next step"]');
    expect(xp.selenium).toBe('By.xpath("//button[normalize-space(.)=\\"Next step\\"]")');
    expect(xp.playwright).toBe(`page.locator('xpath=//button[normalize-space(.)="Next step"]')`);
    expectAllResolveTo(r, el);
  });

  it('text holding both quote kinds becomes an XPath concat() that still resolves', () => {
    document.body.innerHTML = `<button>Say "hi" it's me</button>`;
    const el = document.querySelector('button');
    const r = checker.collect(el);
    const xp = r.items.find((i) => i.type === 'XPath' && i.value.includes('normalize-space'));
    expect(xp.value).toContain('concat(');
    expectAllResolveTo(r, el);
  });

  it('a link gets a Link text locator (By.linkText; Playwright uses the equivalent XPath)', () => {
    document.body.innerHTML = '<nav><a href="/pricing">Pricing</a><a href="/docs">Docs</a></nav>';
    const el = document.querySelector('a');
    const r = checker.collect(el);
    const lt = r.items.find((i) => i.type === 'Link text');
    expect(lt).toMatchObject({ value: 'Pricing', selenium: 'By.linkText("Pricing")' });
    expect(lt.playwright).toBe(`page.locator('xpath=//a[normalize-space(.)="Pricing"]')`);
    expectAllResolveTo(r, el);
  });

  it('two identical buttons: text alone is not unique, an id-anchored CSS path is', () => {
    document.body.innerHTML = `
      <div id="product-a"><h3>Boots</h3><button>Add to cart</button></div>
      <div id="product-b"><h3>Hat</h3><button>Add to cart</button></div>`;
    const el = document.querySelector('#product-b button');
    const r = checker.collect(el);
    expect(r.items.some((i) => i.value === '#product-b button')).toBe(true);
    expect(r.items.some((i) => i.value === '//button[normalize-space(.)="Add to cart"]')).toBe(false);
    expectAllResolveTo(r, el);
  });

  it('repeated text with no ids is scoped by its card heading (T-58)', () => {
    document.body.innerHTML = `
      <main>
        <div class="card"><h3>Trail boots</h3><button>Add to cart</button></div>
        <div class="card"><h3>Wool hat</h3><button>Add to cart</button></div>
      </main>`;
    const el = document.querySelectorAll('button')[1];
    const r = checker.collect(el, { budgetMs: 1000 });
    expect(r.items[0].value).toBe('//div[h3[normalize-space(.)="Wool hat"]]//button[normalize-space(.)="Add to cart"]');
    expect(r.items[0].status).toBe('verified');
    expectAllResolveTo(r, el);
  });

  it('a container full of headings is not used to scope a button', () => {
    document.body.innerHTML = '<main><h3>A</h3><h3>B</h3><form><button>Place order</button></form></main>';
    const r = checker.collect(document.querySelector('button'), { budgetMs: 1000 });
    expect(r.items.some((i) => i.value.includes('main['))).toBe(false);
  });

  it('when nothing is unique it says so: weak, low confidence, match count kept', () => {
    // Two identical SVG shapes: SVG gets no positional XPath fallback, so
    // only the shared class is left.
    document.body.innerHTML = '<svg><circle class="dot"></circle></svg><svg><circle class="dot"></circle></svg>';
    const el = document.querySelector('circle');
    const r = checker.collect(el, { budgetMs: 1000 });
    for (const item of r.items) {
      expect(item.status).toBe('weak');
      expect(item.confidence).toBeLessThanOrEqual(20);
      expect(item.matches).toBeGreaterThan(1);
      expect(item.flags).toContain('not-unique');
    }
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.status).toBe('weak');
  });

  it('the positional XPath fallback is weak and never outranks an attribute locator', () => {
    document.body.innerHTML = '<div><div><input placeholder="Search products"></div></div>';
    const el = document.querySelector('input');
    const r = checker.collect(el);
    expect(r.items[0]).toMatchObject({ type: 'CSS', value: 'input[placeholder="Search products"]' });
    const pos = r.items.find((i) => i.flags.includes('positional'));
    if (pos) expect(pos.confidence).toBeLessThan(r.items[0].confidence);
    expectAllResolveTo(r, el);
  });

  it('a disabled control is flagged and scored down', () => {
    document.body.innerHTML = '<button id="pay" disabled>Pay</button>';
    const el = document.getElementById('pay');
    const r = checker.collect(el);
    expect(r.items[0].flags).toContain('disabled');
    expect(r.items[0].confidence).toBeLessThan(92);
  });

  it('an out-of-budget check still reports the fallback and marks budgetHit', () => {
    document.body.innerHTML = '<div><section><p>Hello there</p></section></div>';
    const el = document.querySelector('p');
    const r = checker.collect(el, { budgetMs: -1 });
    expect(r.budgetHit).toBe(true);
    expect(r.items.length).toBe(1);
    expect(r.items[0].flags).toContain('positional');
    expectAllResolveTo(r, el);
  });
});

describe('LocatorChecker — privacy', () => {
  it('a sensitive field keeps only test id, ID and name locators', () => {
    document.body.innerHTML = '<label>Password <input type="password" id="pw" name="password" placeholder="Your password" class="field"></label>';
    const el = document.getElementById('pw');
    const r = checker.collect(el, { sensitive: true });
    expect(r.items.map((i) => i.type).sort()).toEqual(['ID', 'Name']);
    expect(JSON.stringify(r)).not.toContain('Your password');
  });

  it('a sensitive field with no attributes gets no locator at all', () => {
    document.body.innerHTML = '<div><input type="password"></div>';
    const r = checker.collect(document.querySelector('input'), { sensitive: true });
    expect(r.items).toEqual([]);
    expect(r.status).toBe('none');
    expect(r.confidence).toBe(0);
  });

  it('text a privacy mask would change is never used as a locator', () => {
    document.body.innerHTML = '<a href="/account">jane.doe@example.com</a>';
    const el = document.querySelector('a');
    const mask = (s) => s.replace(/[\w.]+@[\w.]+/g, 'ja***@example.com');
    const r = checker.collect(el, { mask });
    expect(JSON.stringify(r.items)).not.toContain('jane.doe@example.com');
    expectAllResolveTo(r, el);
  });
});

describe('LocatorChecker — shadow DOM and frames', () => {
  it('an element in an open shadow root is checked inside its root, CSS only, with the host chain', () => {
    document.body.innerHTML = '<checkout-app id="app"></checkout-app>';
    const host = document.getElementById('app');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<form><input id="card" name="card"><button type="submit">Pay now</button></form>';
    const el = root.getElementById('card');
    const r = checker.collect(el);
    expect(r.shadow).toEqual(['checkout-app#app']);
    for (const item of r.items) expect(item.type).toBe('CSS');
    expect(r.items[0].value).toBe('#card');
    expect(r.items[0].playwright).toBe("page.locator('checkout-app#app').locator('#card')");
    expect(r.seleniumContext).toBe('driver.findElement(By.cssSelector("checkout-app#app")).getShadowRoot()');
    expectAllResolveTo(r, el, root);
  });

  it('nested shadow roots give the hosts outermost first', () => {
    document.body.innerHTML = '<app-shell></app-shell>';
    const outer = document.querySelector('app-shell').attachShadow({ mode: 'open' });
    outer.innerHTML = '<login-form></login-form>';
    const inner = outer.querySelector('login-form').attachShadow({ mode: 'open' });
    inner.innerHTML = '<button data-testid="login">Log in</button>';
    const el = inner.querySelector('button');
    const r = checker.collect(el);
    expect(r.shadow).toEqual(['app-shell', 'login-form']);
    expect(r.items[0].playwright).toBe(`page.locator('app-shell').locator('login-form').locator('[data-testid="login"]')`);
    expectAllResolveTo(r, el, inner);
  });

  it('Playwright pierces shadow roots: a main-page CSS that also matches inside a shadow root is not offered', () => {
    document.body.innerHTML = '<button class="cta">Buy</button><fancy-card id="fc"></fancy-card>';
    document.getElementById('fc').attachShadow({ mode: 'open' }).innerHTML = '<button class="cta">Inner</button>';
    const el = document.querySelector('button.cta');
    const r = checker.collect(el, { budgetMs: 1000 });
    expect(r.items.some((i) => i.value === 'button.cta')).toBe(false);
    for (const item of r.items) expect(item.matches).toBe(1);
    expectAllResolveTo(r, el);
  });

  it('inside a shadow root, a value repeated in a nested shadow root is not offered (Polymer-style)', () => {
    document.body.innerHTML = '<shop-app></shop-app>';
    const app = document.querySelector('shop-app').attachShadow({ mode: 'open' });
    app.innerHTML = '<nav><a href="/list/hats">Hats</a></nav><app-drawer></app-drawer>';
    app.querySelector('app-drawer').attachShadow({ mode: 'open' }).innerHTML = '<a href="/list/hats">Hats</a>';
    const el = app.querySelector('nav a');
    const r = checker.collect(el, { budgetMs: 1000 });
    expect(r.shadow).toEqual(['shop-app']);
    expect(r.items.some((i) => i.value === 'a[href="/list/hats"]')).toBe(false);
    for (const item of r.items) expect(item.type).toBe('CSS');
    expectAllResolveTo(r, el, app);
  });

  it('a shadow host found only by position is flagged and scored down', () => {
    document.body.innerHTML = '<x-item></x-item><x-item></x-item>';
    const hosts = document.querySelectorAll('x-item');
    hosts.forEach((h, i) => { h.attachShadow({ mode: 'open' }).innerHTML = `<button id="go">Go ${i}</button>`; });
    const el = hosts[1].shadowRoot.getElementById('go');
    const r = checker.collect(el, { budgetMs: 1000 });
    expect(r.shadow[0]).toContain('nth-of-type(2)');
    expect(r.items[0].flags).toContain('host-chain-positional');
    expect(r.items[0].status).toBe('weak');
  });

  it('a step inside a frame carries the frame locator into both snippets', () => {
    document.body.innerHTML = '<button id="ok">OK</button>';
    const el = document.getElementById('ok');
    const r = checker.collect(el, { frame: { locator: 'iframe[title="Payment"]' } });
    expect(r.frame).toBe('iframe[title="Payment"]');
    expect(r.items[0].playwright).toBe(`page.frameLocator('iframe[title="Payment"]').locator('#ok')`);
    expect(r.seleniumContext).toBe('driver.switchTo().frame(driver.findElement(By.cssSelector("iframe[title=\\"Payment\\"]")))');
  });

  it('a frame it could not place is noted, not guessed', () => {
    document.body.innerHTML = '<button id="ok">OK</button>';
    const r = checker.collect(document.getElementById('ok'), { frame: { locator: null, note: 'nested' } });
    expect(r.frame).toBe(null);
    expect(r.frameNote).toBe('nested');
  });

  it('frameLocator picks a unique attribute for the iframe', () => {
    document.body.innerHTML = '<iframe src="/a" title="Payment"></iframe><iframe src="/b"></iframe>';
    const [a, b] = document.querySelectorAll('iframe');
    expect(checker.frameLocator(a)).toBe('iframe[title="Payment"]');
    expect(checker.frameLocator(b)).toBe('iframe[src="/b"]');
  });
});
