import { expect, type Locator, type Page } from '@playwright/test';

/** The recorded site, unless the environment names another one. */
export function baseUrl(name: string, recorded: string): string {
  return (process.env[name] || recorded).replace(/\/+$/, '');
}

/** A secret from the environment. Fails if it is missing. */
export function secret(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} before running this test.`);
  return value;
}

/** A step the recording holds too little about. */
export function needsYou(what: string): void {
  throw new Error(what);
}

/** The test's last check. CHANGE_CHECK=1 makes it expect something else, so the test must fail there. */
export function lastCheck(expected: string, change = ' (changed)'): string {
  return process.env.CHANGE_CHECK === '1' ? expected + change : expected;
}

/** Undoes percent-encoding, except where that would change the address's structure. */
function decoded(url: string): string {
  return url.replace(/(?:%[0-9a-f]{2})+/gi, m => {
    try {
      return decodeURIComponent(m).replace(/[/?#%]/g, encodeURIComponent);
    } catch {
      return m;
    }
  });
}

/** This path on this site, any query. '*' stands for one changing part, such as an order number. */
export function at(path: string, origin: string): RegExp {
  const esc = (s: string) => decoded(s).replace(/\/+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '[^/?#]+');
  const cut = path.indexOf('#');
  const page = cut < 0 ? path : path.slice(0, cut);
  const hash = cut < 0 ? '(?:#(?!/).*)?' : `#${esc(path.slice(cut + 1))}/?(?:\\?.*)?`;
  return new RegExp(`^${esc(origin)}${esc(page)}/?(?:\\?[^#]*)?${hash}$`);
}

/** Waits until the page is at this address and, if it can, until it has loaded. */
export async function expectAddress(page: Page, path: string, origin: string): Promise<void> {
  await expect.poll(() => decoded(page.url()), { message: `Address should be ${path} on ${origin}`, timeout: 30_000 })
    .toMatch(at(path, origin));
  await page.waitForLoadState('load', { timeout: 30_000 }).catch(() => {}); // a slow picture is no failure
}

/** A field's value or, for a dropdown, the text of the chosen option. */
export async function expectValue(field: Locator, expected: string): Promise<void> {
  if (await field.evaluate(e => e.localName === 'select')) {
    await expect(async () => {
      expect(await field.evaluate(e => (e as HTMLSelectElement).selectedOptions[0]?.text ?? '')).toBe(expected);
    }).toPass({ timeout: 10_000 });
  } else {
    await expect(field).toHaveValue(expected);
  }
}

/** Answers the next dialog as it opens; the returned function checks which one it was. */
export function onNextDialog(page: Page, answer: 'accept' | 'dismiss') {
  let seen = 'no dialog';
  page.once('dialog', async d => {
    seen = `${d.type()}: ${d.message()}`;
    await (answer === 'accept' ? d.accept() : d.dismiss());
  });
  return (type: string, message: string) => expect.poll(() => seen).toBe(`${type}: ${message}`);
}

/** Does something that opens a new tab, and returns that tab. */
export async function opensTab(page: Page, action: () => Promise<void>): Promise<Page> {
  const [opened] = await Promise.all([page.waitForEvent('popup', { timeout: 20_000 }), action()]);
  return opened;
}
