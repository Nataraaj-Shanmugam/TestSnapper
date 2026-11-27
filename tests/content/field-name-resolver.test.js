import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'module';

// CSS.escape polyfill (same pattern as selector.test.js)
if (!globalThis.CSS) {
  globalThis.CSS = {
    escape(value) {
      return value.replace(/[^\w-]/g, s => `\\${s}`);
    }
  };
}

const require = createRequire(import.meta.url);
const { FieldNameResolver } = require('../../src/content/field-name-resolver.js');

// ─────────────────────────────────────────────────────────────────────────────
// _isQualityName — pure logic, no DOM
// ─────────────────────────────────────────────────────────────────────────────

describe('FieldNameResolver._isQualityName', () => {
  let resolver;
  beforeEach(() => { resolver = new FieldNameResolver(); });

  it('returns false for null', () => {
    expect(resolver._isQualityName(null)).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(resolver._isQualityName('')).toBe(false);
  });

  it('returns false for strings longer than 200 chars', () => {
    expect(resolver._isQualityName('a'.repeat(201))).toBe(false);
  });

  it('returns false for generic HTML tag names', () => {
    expect(resolver._isQualityName('button')).toBe(false);
    expect(resolver._isQualityName('input')).toBe(false);
    expect(resolver._isQualityName('select')).toBe(false);
    expect(resolver._isQualityName('form')).toBe(false);
  });

  it('returns false for generic action words', () => {
    expect(resolver._isQualityName('click')).toBe(false);
    expect(resolver._isQualityName('submit')).toBe(false);
    expect(resolver._isQualityName('text')).toBe(false);
  });

  it('returns true for a meaningful short name', () => {
    expect(resolver._isQualityName('Email Address')).toBe(true);
    expect(resolver._isQualityName('First Name')).toBe(true);
    expect(resolver._isQualityName('Login Button')).toBe(true);
  });

  it('returns true for names up to 200 chars', () => {
    expect(resolver._isQualityName('a'.repeat(200))).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// _isGenerated — pure logic, no DOM
// ─────────────────────────────────────────────────────────────────────────────

describe('FieldNameResolver._isGenerated', () => {
  let resolver;
  beforeEach(() => { resolver = new FieldNameResolver(); });

  it('returns false for short strings (< 3 chars)', () => {
    expect(resolver._isGenerated('ab')).toBe(false);
    expect(resolver._isGenerated('')).toBe(false);
  });

  it('detects ember IDs', () => {
    expect(resolver._isGenerated('ember123')).toBe(true);
  });

  it('detects react- prefixed IDs', () => {
    expect(resolver._isGenerated('react-abc')).toBe(true);
  });

  it('detects mui- numeric IDs', () => {
    expect(resolver._isGenerated('mui-456')).toBe(true);
  });

  it('detects React 18 useId format :r0:', () => {
    expect(resolver._isGenerated(':r0:')).toBe(true);
    expect(resolver._isGenerated(':rabc:')).toBe(true);
  });

  it('detects pure hex hashes of 8+ chars', () => {
    expect(resolver._isGenerated('a1b2c3d4')).toBe(true);
    expect(resolver._isGenerated('aabbccdd00')).toBe(true);
  });

  it('detects pure numeric IDs', () => {
    expect(resolver._isGenerated('12345')).toBe(true);
  });

  it('detects Angular ng- prefix', () => {
    expect(resolver._isGenerated('ng-model')).toBe(true);
  });

  it('detects svelte- prefix', () => {
    expect(resolver._isGenerated('svelte-hash')).toBe(true);
  });

  it('returns false for meaningful human-authored names', () => {
    expect(resolver._isGenerated('username')).toBe(false);
    expect(resolver._isGenerated('email-input')).toBe(false);
    expect(resolver._isGenerated('login-form')).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// _cleanFieldName — pure logic, no DOM
// ─────────────────────────────────────────────────────────────────────────────

describe('FieldNameResolver._cleanFieldName', () => {
  let resolver;
  beforeEach(() => { resolver = new FieldNameResolver(); });

  it('converts camelCase to Title Case words', () => {
    expect(resolver._cleanFieldName('firstName')).toBe('First Name');
  });

  it('converts underscores to spaces and title-cases', () => {
    expect(resolver._cleanFieldName('email_address')).toBe('Email Address');
  });

  it('converts hyphens to spaces and title-cases', () => {
    expect(resolver._cleanFieldName('login-button')).toBe('Login Button');
  });

  it('strips trailing colon', () => {
    expect(resolver._cleanFieldName('Email Address:')).toBe('Email Address');
  });

  it('strips leading and trailing asterisks (required-field markers)', () => {
    expect(resolver._cleanFieldName('*Email*')).toBe('Email');
    expect(resolver._cleanFieldName('**First Name**')).toBe('First Name');
  });

  it('collapses multiple spaces to one', () => {
    expect(resolver._cleanFieldName('First   Name')).toBe('First Name');
  });

  it('title-cases identifiers and shouted labels', () => {
    expect(resolver._cleanFieldName('FIRST NAME')).toBe('First Name');
    expect(resolver._cleanFieldName('first_name')).toBe('First Name');
    expect(resolver._cleanFieldName('workEmail')).toBe('Work Email');
  });

  it('keeps the casing of a label written as words, capitalising the first letter', () => {
    expect(resolver._cleanFieldName('first name')).toBe('First name');
    expect(resolver._cleanFieldName('I agree to the terms of sale')).toBe('I agree to the terms of sale');
    expect(resolver._cleanFieldName('Full Name')).toBe('Full Name');
    expect(resolver._cleanFieldName('enter your ssn')).toBe('Enter your SSN');
  });

  it('handles mixed camelCase with underscores', () => {
    expect(resolver._cleanFieldName('street_Address')).toBe('Street Address');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// resolve — DOM-based tests (jsdom)
// ─────────────────────────────────────────────────────────────────────────────

describe('FieldNameResolver.resolve — null / missing element', () => {
  it('returns null for null', () => {
    const resolver = new FieldNameResolver();
    expect(resolver.resolve(null)).toBeNull();
  });
});

describe('FieldNameResolver.resolve — ARIA attributes (Strategy 2)', () => {
  let resolver;
  beforeEach(() => {
    resolver = new FieldNameResolver();
    document.body.innerHTML = '';
  });

  it('returns aria-label value', () => {
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'Search Query');
    document.body.appendChild(input);
    expect(resolver.resolve(input)).toBe('Search Query');
  });

  it('returns text of aria-labelledby target element', () => {
    document.body.innerHTML = `
      <label id="lbl-city">City</label>
      <input id="city" aria-labelledby="lbl-city" />
    `;
    const input = document.getElementById('city');
    expect(resolver.resolve(input)).toBe('City');
  });
});

describe('FieldNameResolver.resolve — placeholder (Strategy 3)', () => {
  let resolver;
  beforeEach(() => {
    resolver = new FieldNameResolver();
    document.body.innerHTML = '';
  });

  it('returns placeholder text when no label is available', () => {
    const input = document.createElement('input');
    input.placeholder = 'Enter your email';
    document.body.appendChild(input);
    expect(resolver.resolve(input)).toBe('Enter your email');
  });

  it('does not return placeholder when aria-label is present (aria wins)', () => {
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'Email Address');
    input.placeholder = 'Enter email';
    document.body.appendChild(input);
    expect(resolver.resolve(input)).toBe('Email Address');
  });
});

describe('FieldNameResolver.resolve — explicit label[for] (Strategy 1)', () => {
  let resolver;
  beforeEach(() => {
    resolver = new FieldNameResolver();
    document.body.innerHTML = '';
  });

  it('finds label via label[for=id]', () => {
    document.body.innerHTML = `
      <label for="username-field">Username</label>
      <input id="username-field" type="text" />
    `;
    const input = document.getElementById('username-field');
    expect(resolver.resolve(input)).toBe('Username');
  });

  it('finds label when input is wrapped inside a <label>', () => {
    document.body.innerHTML = `
      <label>Phone Number <input type="tel" /></label>
    `;
    const input = document.querySelector('input');
    expect(resolver.resolve(input)).toBe('Phone Number');
  });

  it('finds previous sibling label', () => {
    document.body.innerHTML = `
      <label>Country</label>
      <select id="country"></select>
    `;
    const select = document.getElementById('country');
    expect(resolver.resolve(select)).toBe('Country');
  });
});

describe('FieldNameResolver.resolve — meaningful attributes (Strategy 5)', () => {
  let resolver;
  beforeEach(() => {
    resolver = new FieldNameResolver();
    document.body.innerHTML = '';
  });

  it('uses name attribute when no label or aria is available', () => {
    const input = document.createElement('input');
    input.name = 'first_name';
    document.body.appendChild(input);
    expect(resolver.resolve(input)).toBe('First Name');
  });

  it('uses id attribute when name is absent', () => {
    const input = document.createElement('input');
    input.id = 'phone-number';
    document.body.appendChild(input);
    expect(resolver.resolve(input)).toBe('Phone Number');
  });

  it('does not use auto-generated ember IDs', () => {
    const input = document.createElement('input');
    input.id = 'ember999';
    // No label, no aria, no placeholder, no name — fallback should skip ember ID
    document.body.appendChild(input);
    // Should return null because ember ID is generated and no other strategy fires
    expect(resolver.resolve(input)).toBeNull();
  });
});

describe('FieldNameResolver.resolve — button context (Strategy 6)', () => {
  let resolver;
  beforeEach(() => {
    resolver = new FieldNameResolver();
    document.body.innerHTML = '';
  });

  it('returns button text content', () => {
    const btn = document.createElement('button');
    btn.textContent = 'Save Changes';
    document.body.appendChild(btn);
    expect(resolver.resolve(btn)).toBe('Save Changes');
  });

  it('returns anchor text content', () => {
    const a = document.createElement('a');
    a.href = '#';
    a.textContent = 'Forgot Password';
    document.body.appendChild(a);
    expect(resolver.resolve(a)).toBe('Forgot Password');
  });

  it('returns img alt text', () => {
    const img = document.createElement('img');
    img.alt = 'Company Logo';
    document.body.appendChild(img);
    expect(resolver.resolve(img)).toBe('Company Logo');
  });

  it('T-46: prefers the visible text of a button over its id', () => {
    const btn = document.createElement('button');
    btn.id = 'done';
    btn.textContent = 'Finish';
    document.body.appendChild(btn);
    expect(resolver.resolve(btn)).toBe('Finish');
  });

  it('T-46: still uses name/id for an input field', () => {
    const input = document.createElement('input');
    input.name = 'customerReference';
    document.body.appendChild(input);
    expect(resolver.resolve(input)).toBe('Customer Reference');
  });
});

describe('FieldNameResolver.resolve — labels that belong to another field', () => {
  let resolver;
  beforeEach(() => {
    resolver = new FieldNameResolver();
    document.body.innerHTML = '';
  });

  // Typical flat sign-in form: label, input, label, input, button as siblings.
  const SIGN_IN = `
    <form>
      <label for="username">Username</label><input id="username" name="username">
      <label for="password">Password</label><input id="password" name="password" type="password">
      <button type="submit" data-testid="sign-in-submit">Sign in</button>
      <input type="submit" value="Log in" id="alt-submit">
    </form>`;

  it('names a button by its text, not the previous field\'s label', () => {
    document.body.innerHTML = SIGN_IN;
    expect(resolver.resolve(document.querySelector('button'))).toBe('Sign in');
  });

  it('names an input[type=submit] by its value, not a nearby label or its id', () => {
    document.body.innerHTML = SIGN_IN;
    expect(resolver.resolve(document.getElementById('alt-submit'))).toBe('Log in');
  });

  it('does not give an unlabelled input the label of the field before it', () => {
    document.body.innerHTML = `
      <label for="first">First name</label><input id="first">
      <input id="ember42">`;
    expect(resolver.resolve(document.getElementById('ember42'))).toBeNull();
  });

  it('skips a sibling label whose for= points at a different field', () => {
    document.body.innerHTML = `
      <label for="elsewhere">Elsewhere</label>
      <select id="ember7"></select>`;
    expect(resolver.resolve(document.getElementById('ember7'))).toBeNull();
  });
});

describe('FieldNameResolver.resolveForm', () => {
  let resolver;
  beforeEach(() => {
    resolver = new FieldNameResolver();
    document.body.innerHTML = '';
  });

  it('names a submit after the button that submitted it', () => {
    document.body.innerHTML = `
      <form><label for="u">Username</label><input id="u">
      <button type="submit">Sign in</button></form>`;
    const form = document.querySelector('form');
    expect(resolver.resolveForm(form, form.querySelector('button'))).toBe('Sign in');
  });

  it('falls back to the form\'s own accessible name', () => {
    document.body.innerHTML = `<form aria-label="Newsletter signup"><input name="email"></form>`;
    expect(resolver.resolveForm(document.querySelector('form'), null)).toBe('Newsletter signup');
  });

  it('never concatenates every label and button in the form', () => {
    document.body.innerHTML = `
      <form><label for="u">Username</label><input id="u">
      <label for="p">Password</label><input id="p"></form>`;
    expect(resolver.resolveForm(document.querySelector('form'), null)).toBe('Form');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// clearCache
// ─────────────────────────────────────────────────────────────────────────────

describe('FieldNameResolver.clearCache', () => {
  it('allows re-resolution after cache is cleared', () => {
    const resolver = new FieldNameResolver();
    document.body.innerHTML = '';

    const input = document.createElement('input');
    input.setAttribute('aria-label', 'Original Label');
    document.body.appendChild(input);

    // First resolution — populates cache
    expect(resolver.resolve(input)).toBe('Original Label');

    // Mutate without clearing — cached value returned
    input.setAttribute('aria-label', 'Updated Label');
    expect(resolver.resolve(input)).toBe('Original Label');

    // After clearCache — fresh resolution picks up new value
    resolver.clearCache();
    expect(resolver.resolve(input)).toBe('Updated Label');
  });

  it('does not throw when called on a fresh instance', () => {
    const resolver = new FieldNameResolver();
    expect(() => resolver.clearCache()).not.toThrow();
  });
});

describe('FieldNameResolver.resolve — buttons are named like assistive tech names them (T-46)', () => {
  it('uses the button text, not a nearby form label', () => {
    document.body.innerHTML = `<form><label><input type="checkbox"> I agree to the terms</label>
      <button type="submit" id="continue">Continue to payment</button></form>`;
    const resolver = new FieldNameResolver();
    expect(resolver.resolve(document.getElementById('continue'))).toBe('Continue to payment');
  });

  it('prefers aria-label over the text', () => {
    document.body.innerHTML = '<button aria-label="Close dialog">×</button>';
    const resolver = new FieldNameResolver();
    expect(resolver.resolve(document.querySelector('button'))).toBe('Close dialog');
  });
});

describe('FieldNameResolver — T-53 (1.1.8 release test)', () => {
  const resolve = (el) => new FieldNameResolver().resolve(el);

  it('names a submit input by its visible value, not its id', () => {
    document.body.innerHTML = '<input type="submit" id="nav-search-submit-button" value="Go">';
    expect(resolve(document.querySelector('input'))).toBe('Go');
  });

  it('keeps the page\'s own text: hyphens and case are not rewritten', () => {
    document.body.innerHTML = '<a href="/x">playwright-core</a><button>Bolt T-Shirt - $15.99</button>';
    expect(resolve(document.querySelector('a'))).toBe('playwright-core');
    expect(resolve(document.querySelector('button'))).toBe('Bolt T-Shirt - $15.99');
  });

  it('still turns identifiers into words', () => {
    document.body.innerHTML = '<input name="first_name">';
    expect(resolve(document.querySelector('input'))).toBe('First Name');
  });

  it('a placeholder-only field is not named after the previous group\'s label', () => {
    document.body.innerHTML = `
      <div class="form_group"><label for="fn">First name</label><input id="fn"></div>
      <div class="form_group"><input id="ln" placeholder="Last name"></div>`;
    expect(resolve(document.getElementById('ln'))).toBe('Last name');
  });

  it('aria-label wins over a neighbouring label', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn"><input id="pc" aria-label="Postal code">';
    expect(resolve(document.getElementById('pc'))).toBe('Postal code');
  });

  it('a heading is named by its text, not its id', () => {
    document.body.innerHTML = '<h2 id="pay-title" onclick="void 0">Payment</h2>';
    expect(resolve(document.querySelector('h2'))).toBe('Payment');
  });
});

describe('FieldNameResolver — T-53 follow-up', () => {
  const resolve = (el) => new FieldNameResolver().resolve(el);
  it('a link\'s aria-label is kept as written', () => {
    document.body.innerHTML = '<a href="#" aria-label="playwright-core, (Directory)">playwright-core</a>';
    expect(resolve(document.querySelector('a'))).toBe('playwright-core, (Directory)');
  });
  it('a field\'s aria-label is still a label', () => {
    document.body.innerHTML = '<input aria-label="postal code">';
    expect(resolve(document.querySelector('input'))).toBe('Postal code');
  });
});
