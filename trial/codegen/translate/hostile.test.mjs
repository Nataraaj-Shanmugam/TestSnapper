/**
 * node translate/hostile.test.mjs
 * Nasty text in every recorded field. The generated tests are run against stand-ins that only note what
 * they are given: every text must arrive unchanged, and none of it may run or appear outside a literal.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { translate } from './index.mjs';
import { comment, pathPattern } from './text.mjs';

const NASTY = [
  `'); LEAK(); ('`, `"); LEAK(); ("`, '`${LEAK()}`', `both ' and " LEAK()`, 'end\\', '\\\\', `\\'+LEAK()+\\'`, `\\"+LEAK()+\\"`,
  '\\u000a LEAK();', '\\\\u000a LEAK();', '\\u0022); LEAK(); //', '\\uuuu0022+LEAK()', '\\u{0}', '\\uXYZ', '*/ LEAK(); /*', '// LEAK()',
  'a\nLEAK();\nb', 'a\r\nLEAK();', 'a\u2028LEAK();', 'a\u2029LEAK();', 'a\u0085LEAK();', '\u202eLEAK\u202c אבג', '\u0000\u0001\u001b\u007f\t',
  '\ud800 lone', '😀 \u{e0041}', '$& $1 $`', '%s %n {0}', '-->LEAK()<script>', '@ts-nocheck', '\u00a0\u200b\ufeff', 'expect( secret( By. Keys.',
];

const items = (s) => [{ type: 'CSS', value: s }];
const spread = (s, more) => ({ items: [{ type: 'ID', value: s }], frame: s, shadow: [s], ...more });
function recordings(s, i) {
  const at = 'https://shop.example/a';
  let n = 1;
  const step = (action, more = {}) => ({ sequence: ++n, action, fieldName: s, targetLabel: s, value: s, url: s, locators: spread(s), ...more });
  const steps = [
    { sequence: 1, action: 'navigate', fieldName: s, value: at, url: at },
    ...['ID', 'Name', 'CSS', 'XPath', 'Link text'].map((type) => step('click', { locators: { items: [{ type, value: s }] } })),
    step('type'), step('click'), step('type', { isSensitive: true }), step('select'), step('select_radio'), step('check', { value: 'checked' }),
    step('submit'), step('rightclick'), step('drag', { locators: spread(s, { drop: spread(s) }) }), step('keypress', { value: 'Enter' }),
    step('screenshot'), step('apicall'), step('click', { locators: { items: [] } }),
    step('click'), step('click'),
    { sequence: ++n, action: 'navigate', value: `https://shop.example/${encodeURIComponent(s.toWellFormed())}?q=1`, fieldName: s },
  ];
  const verify = (check, more) => ({ kind: 'verify', check, after: n, tab: 'main', expected: s, source: s, locators: { items: items('#x') }, ...more });
  const notes = [
    { kind: 'dialog', onStep: n - 2, type: 'confirm', message: s, answer: 'dismiss' },
    { kind: 'opensTab', onStep: n - 1, url: s },
    verify('text', { after: n - 1, tab: 'opened' }), { kind: 'closeTab', after: n - 1 },
    { kind: 'hover', after: n, locators: spread(s) },
    verify('visible'), verify('text'), verify('text', { source: `${s}x` }), verify('value'),
    { kind: 'typedAddress', after: n, url: `https://other.example/?q=${encodeURIComponent(s.toWellFormed())}` },
  ];
  return { journey: { id: `H${i}`, name: s }, start: at, recording: { session: {}, steps }, notes };
}

/** What is left of the source without its literals and comments. */
const skeleton = (code, quote) => code.replace(quote === "'" ? /\/\/.*|'(?:[^'\\\n]|\\.)*'/g : /\/\/.*|"(?:[^"\\\n]|\\.)*"/g, (m) => (m[0] === '/' ? '' : quote + quote));

const cases = NASTY.map((s, i) => ({ s, id: `H${i}`, ...translate(recordings(s, i)) }));
const shapes = { playwright: new Set(), selenium: new Set() };
for (const c of cases) {
  for (const [kind, quote] of [['playwright', "'"], ['selenium', '"']]) {
    // Printable text only: nothing invisible or direction-changing, no line breaks but our own, no lone surrogates.
    assert.doesNotMatch(c[kind], /[^\n\P{C}]|[\u2028\u2029]/u, `${kind} ${c.id}: odd characters`);
    const rest = skeleton(c[kind], quote).replaceAll(c.id, 'ID').replace(/^import .*\n/gm, '');
    assert.doesNotMatch(rest, /LEAK/, `${kind} ${c.id}: text outside a literal`);
    shapes[kind].add(rest);
  }
}
// Same recording, other texts: the code around the texts must be the same. Locators and fallbacks do not vary here.
for (const [kind, set] of Object.entries(shapes)) assert.equal(set.size, 1, `${kind}: the text changed the code around it`);

// TypeScript: really run it, with stand-ins.
async function runTs(c) {
  const got = [];
  const keep = (args) => args.forEach((a) => (typeof a === 'string' ? got.push(a) : a && typeof a === 'object' && !a.fake && keep(Object.values(a))));
  const fake = new Proxy(() => {}, {
    get: (_, k) => (k === 'then' ? undefined : k === 'fake' ? true : fake),
    apply: (_, __, args) => { keep(args.filter((a) => typeof a !== 'function')); return fake; },
  });
  const js = stripTypeScriptTypes(c.playwright, { mode: 'transform' }).replace(/^import .*$/gm, '');
  let title; let body;
  const LEAK = () => assert.fail(`TypeScript ${c.id}: recorded text ran`);
  const same = (x) => { got.push(x); return x; };
  const helpers = { expect: fake, test: (t, b) => { title = t; body = b; }, LEAK, baseUrl: (_, u) => u, expectAddress: fake, expectValue: fake,
    lastCheck: (x) => x, needsYou: same, onNextDialog: () => fake, opensTab: async (_, act) => { await act(); return fake; }, secret: same };
  new Function(...Object.keys(helpers), js)(...Object.values(helpers));
  await body({ page: fake });
  return { title, got };
}
for (const c of cases) {
  const { title, got } = await runTs(c);
  assert.equal(title, `${c.id} ${c.s}`);
  const count = got.filter((g) => g === c.s).length;
  assert.equal(count, 7, `TypeScript ${c.id}: typed, selected, dialog and four checks`);
  assert.ok(got.includes(`css=${c.s}`) && got.includes(`xpath=${c.s}`), `TypeScript ${c.id}: locators`);
}

// Java: compile it and run it, with stand-ins for Selenium, JUnit and the shared helpers.
const dir = mkdtempSync(path.join(tmpdir(), 'hostile-'));
try {
  const put = (file, text) => { mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); writeFileSync(path.join(dir, file), text); };
  const hear = (names, args) => names.map((n) => `void ${n}(${args}) { ${args.split(', ').filter((a) => a.startsWith('String')).map((a) => `say(${a.split(' ')[1]});`).join(' ')} }`).join('\n');
  put('org/openqa/selenium/By.java', `package org.openqa.selenium; public class By { public static java.util.function.Consumer<String> say;
    ${['id', 'name', 'cssSelector', 'xpath', 'linkText'].map((n) => `public static By ${n}(String s) { say.accept("by:" + s); return new By(); }`).join('\n')} }`);
  put('org/openqa/selenium/Keys.java', 'package org.openqa.selenium; public enum Keys { ENTER, ESCAPE }');
  put('org/junit/jupiter/api/Test.java', 'package org.junit.jupiter.api; public @interface Test {}');
  put('org/junit/jupiter/api/DisplayName.java', 'package org.junit.jupiter.api; @java.lang.annotation.Retention(java.lang.annotation.RetentionPolicy.RUNTIME) public @interface DisplayName { String value(); }');
  cpSync(new URL('./templates/selenium/src/test/java/trial/Target.java', import.meta.url), path.join(dir, 'trial/Target.java'));
  put('trial/BaseTest.java', `package trial; import org.openqa.selenium.Keys; abstract class BaseTest {
    static void say(String s) { StringBuilder b = new StringBuilder(); for (char c : s.toCharArray()) b.append(String.format("%04x", (int) c)); System.out.println("=" + b); }
    static { org.openqa.selenium.By.say = BaseTest::say; }
    static void LEAK() { throw new AssertionError("recorded text ran"); }
    static String baseUrl(String n, String u) { return u; } static String secret(String n) { return "secret"; }
    static String lastCheck(String s) { return s; } static String lastCheck(String s, String c) { return s; }
    void opensTab(Runnable r) { r.run(); } void press(Target t, Keys k) {} void setChecked(Target t, boolean on) {} void drag(Target a, Target b) {}
    void useOpenedTab() {} void useFirstTab() {} void closeOpenedTab() {}
    ${hear(['click', 'rightClick', 'hover', 'submit', 'expectVisible'], 'Target t')}
    ${hear(['fill', 'selectByText', 'expectText', 'expectValue'], 'Target t, String s')}
    ${hear(['open', 'needsYou', 'acceptDialog', 'dismissDialog'], 'String s')} ${hear(['expectAddress'], 'String s, String o')} }`);
  put('trial/Run.java', `package trial; class Run { public static void main(String[] a) throws Exception {
    ${cases.map((c) => `System.out.println("#${c.id}"); new ${c.id}Test().journey(); BaseTest.say(${c.id}Test.class.getDeclaredMethod("journey").getAnnotation(org.junit.jupiter.api.DisplayName.class).value());`).join('\n')} } }`);
  for (const c of cases) put(`trial/${c.id}Test.java`, c.selenium);
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', path.join(dir, 'out'), '-sourcepath', dir, path.join(dir, 'trial/Run.java')], { stdio: ['ignore', 'ignore', 'pipe'] });
  const out = execFileSync('java', ['-cp', path.join(dir, 'out'), 'trial.Run'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1e8 });
  for (const part of out.split('#').slice(1)) {
    const [id, ...lines] = part.trim().split('\n');
    const c = cases.find((x) => x.id === id);
    const got = lines.map((l) => (l.slice(1).match(/.{4}/g) ?? []).map((h) => String.fromCharCode(parseInt(h, 16))).join(''));
    assert.equal(got.at(-1), `${id} ${c.s}`);
    assert.equal(got.filter((g) => g === c.s).length, 7, `Java ${id}: typed, selected, dialog and four checks`);
    assert.ok(got.includes(`by:${c.s}`), `Java ${id}: locators`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }

assert.equal(comment('a\\u000ab */ c\nd'), 'a\\ u000ab * / c d');
assert.equal(pathPattern('https://x.io/orders/123456/OL27448W/ab12345/2024?q=1#top'), '/orders/*/OL27448W/*/2024');
assert.equal(pathPattern('https://x.io/#/o/123e4567-e89b-12d3-a456-426614174000?x=1'), '/#/o/*');
assert.throws(() => translate({ ...recordings('x', 0), notes: [{ kind: 'magic' }] }), /Unknown note/);
console.log(`ok: ${cases.length} nasty texts, both targets`);
