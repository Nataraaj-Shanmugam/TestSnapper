import { comment, cssString, literal, nameFrom, xpathString } from './text.mjs';

const ts = (s) => literal(s, 'ts');

function selector({ type, value, hardSpaces }) {
  switch (type) {
    case 'ID': return `css=[id=${cssString(value)}]`;
    case 'Name': return `css=[name=${cssString(value)}]`;
    case 'CSS': return `css=${value}`;
    case 'XPath': return `xpath=${value}`;
    case 'Link text': return `xpath=//a[normalize-space(${hardSpaces ? "translate(., '\u00a0', ' ')" : '.'})=${xpathString(value)}]`;
    default: throw new Error(`Playwright writer: no locator type ${JSON.stringify(type)}`);
  }
}

const locator = (page, t) => page +
  t.frames.map((f) => `.frameLocator(${ts(`css=${f}`)})`).join('') +
  t.shadow.map((h) => `.locator(${ts(`css=${h}`)})`).join('') + `.locator(${ts(selector(t))})`;

export function writePlaywright({ journey, baseOrigin, stepCount, secrets, ops }) {
  const id = nameFrom(journey.id);
  let tabs = 0;
  const write = (op) => {
    const page = op.tab === 'opened' ? `opened${tabs}` : 'page';
    if (op.tab === 'opened' && !tabs) throw new Error('A note uses the new tab before one was opened');
    const el = op.target && locator(page, op.target);
    const origin = op.origin ? ts(op.origin) : 'BASE_URL';
    const value = op.secret ? `secret(${ts(op.secret)})` : ts(op.text ?? op.label ?? '');
    const expected = op.isLast ? `lastCheck(${ts(op.expected ?? '')})` : ts(op.expected ?? '');
    switch (op.op) {
      case 'comment': return [];
      case 'needsYou': return [`needsYou(${ts(op.message)});`];
      case 'open': return [`await page.goto(${op.origin ? ts(op.origin + op.path) : `BASE_URL + ${ts(op.path)}`});`];
      case 'address': return [`await expectAddress(${page}, ${op.isLast ? `lastCheck(${ts(op.path)}, '-changed')` : ts(op.path)}, ${origin});`];
      case 'click': return [`await ${el}.click();`];
      case 'rightclick': return [`await ${el}.click({ button: 'right' });`];
      case 'fill': return [`await ${el}.fill(${value});`];
      case 'select': return [`await ${el}.selectOption({ label: ${value} });`];
      case 'check': return [`await ${el}.setChecked(${op.on});`];
      case 'radio': return [`await ${el}.check();`];
      case 'press': return [`await ${el ?? 'page.keyboard'}.press(${ts(op.key)});`];
      case 'submit': return [`await ${el}.evaluate((form) => (form as HTMLFormElement).requestSubmit());`];
      case 'drag': return [`await ${el}.dragTo(${locator(page, op.drop)});`];
      case 'hover': return [`await ${el}.hover();`];
      case 'visible': return [`await expect(${el}).toBeVisible();`];
      case 'text': return [`await expect(${el}).toBeVisible();`,
        `await expect(${el}).toHaveText(${expected}${op.rendered ? ', { useInnerText: true }' : ''});`];
      case 'value': return [`await expectValue(${el}, ${expected});`];
      case 'closeTab': return [`await ${page}.close();`];
      default: throw new Error(`Playwright writer: no operation ${op.op}`);
    }
  };
  const body = ops.flatMap((op) => {
    let lines = write(op);
    if (op.opensTab) lines = [`const opened${++tabs} = await opensTab(page, async () => {`, ...lines.map((l) => `  ${l}`), '});'];
    if (op.dialog) {
      lines = [`const dialog${op.dialog.onStep} = onNextDialog(page, ${ts(op.dialog.answer === 'accept' ? 'accept' : 'dismiss')});`,
        ...lines, `await dialog${op.dialog.onStep}(${ts(op.dialog.type)}, ${ts(op.dialog.message)});`];
    }
    return [...op.comments.map((c) => `// ${comment(c)}`), ...lines];
  });
  const code = body.filter((l) => !l.startsWith('//')).join('\n');
  const used = ['baseUrl', 'expectAddress', 'expectValue', 'lastCheck', 'needsYou', 'onNextDialog', 'opensTab', 'secret']
    .filter((n) => n === 'baseUrl' || new RegExp(`\\b${n}\\(`).test(code));
  return `// Made by the trial translator from the recording ${comment(`"${journey.name}"`)}.
// ${stepCount} recorded steps. Needs: ${secrets.join(', ') || 'no secrets'}. BASE_URL_${id} replaces the recorded site.
import { ${/\bexpect\(/.test(code) ? 'expect, ' : ''}test } from '@playwright/test';
import { ${used.join(', ')} } from '../support/testsnapper';

const BASE_URL = baseUrl('BASE_URL_${id}', ${ts(baseOrigin)});

test(${ts(`${journey.id} ${journey.name}`)}, async ({ page }) => {
${body.map((l) => `  ${l}`).join('\n')}
});
`;
}
