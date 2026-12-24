import { comment, cssString, literal, nameFrom, xpathString } from './text.mjs';

const java = (s) => literal(s, 'java');
const css = (s) => `By.cssSelector(${java(s)})`;

function by({ type, value, hardSpaces, shadow }) {
  switch (type) {
    case 'ID': return shadow.length ? css(`[id=${cssString(value)}]`) : `By.id(${java(value)})`;
    case 'Name': return shadow.length ? css(`[name=${cssString(value)}]`) : `By.name(${java(value)})`;
    case 'CSS': return css(value);
    case 'XPath': return `By.xpath(${java(value)})`;
    case 'Link text': return hardSpaces
      ? `By.xpath(${java(`//a[normalize-space(translate(., '\u00a0', ' '))=${xpathString(value)}]`)})` : `By.linkText(${java(value)})`;
    default: throw new Error(`Selenium writer: no locator type ${JSON.stringify(type)}`);
  }
}

const target = (t) => `Target.of(${by(t)})` +
  (t.frames.length ? `.inFrames(${t.frames.map(css).join(', ')})` : '') +
  (t.shadow.length ? `.inShadowOf(${t.shadow.map(css).join(', ')})` : '');

export function writeSelenium({ journey, baseOrigin, stepCount, secrets, ops }) {
  const id = nameFrom(journey.id);
  let tab = 'main';
  const write = (op) => {
    const el = op.target && target(op.target);
    const origin = op.origin ? java(op.origin) : 'BASE_URL';
    const value = op.secret ? `secret(${java(op.secret)})` : java(op.text ?? op.label ?? '');
    const expected = op.isLast ? `lastCheck(${java(op.expected ?? '')})` : java(op.expected ?? '');
    switch (op.op) {
      case 'comment': return [];
      case 'needsYou': return [`needsYou(${java(op.message)});`];
      case 'open': return [`open(${op.origin ? java(op.origin + op.path) : `BASE_URL + ${java(op.path)}`});`];
      case 'address': return [`expectAddress(${op.isLast ? `lastCheck(${java(op.path)}, "-changed")` : java(op.path)}, ${origin});`];
      case 'click': return [`click(${el});`];
      case 'rightclick': return [`rightClick(${el});`];
      case 'fill': return [`fill(${el}, ${value});`];
      case 'select': return [`selectByText(${el}, ${value});`];
      case 'check': return [`setChecked(${el}, ${op.on});`];
      case 'radio': return [`setChecked(${el}, true);`];
      case 'press': return [el ? `press(${el}, Keys.${op.key.toUpperCase()});` : `press(Keys.${op.key.toUpperCase()});`];
      case 'submit': return [`submit(${el});`];
      case 'drag': return [`drag(${el}, ${target(op.drop)});`];
      case 'hover': return [`hover(${el});`];
      case 'visible': return [`expectVisible(${el});`];
      case 'text': return [`expectText(${el}, ${expected});`];
      case 'value': return [`expectValue(${el}, ${expected});`];
      case 'closeTab': return ['closeOpenedTab();'];
      default: throw new Error(`Selenium writer: no operation ${op.op}`);
    }
  };
  const body = ops.flatMap((op) => {
    let lines = write(op);
    if (lines.length && op.op !== 'needsYou' && op.tab !== tab) {
      lines.unshift(op.tab === 'main' ? 'useFirstTab();' : 'useOpenedTab();');
      tab = op.tab;
    }
    if (op.op === 'closeTab') tab = 'main'; // closeOpenedTab() goes back to the first tab
    if (op.dialog) lines.push(`${op.dialog.answer === 'accept' ? 'accept' : 'dismiss'}Dialog(${java(op.dialog.message)});`);
    if (op.opensTab) {
      lines = ['opensTab(() -> {', ...lines.map((l) => `  ${l}`), '});'];
      tab = 'opened';
    }
    return [...op.comments.map((c) => `// ${comment(c)}`), ...lines];
  });
  const code = body.filter((l) => !l.startsWith('//')).join('\n');
  const imports = ['DisplayName', 'Test'].map((n) => `org.junit.jupiter.api.${n}`)
    .concat(/\bBy\./.test(code) ? 'org.openqa.selenium.By' : [], /\bKeys\./.test(code) ? 'org.openqa.selenium.Keys' : []);
  return `// Made by the trial translator from the recording ${comment(`"${journey.name}"`)}.
// ${stepCount} recorded steps. Needs: ${secrets.join(', ') || 'no secrets'}. BASE_URL_${id} replaces the recorded site.
package trial;

${imports.map((i) => `import ${i};`).join('\n')}

class ${id}Test extends BaseTest {
  private static final String BASE_URL = baseUrl("BASE_URL_${id}", ${java(baseOrigin)});

  @Test
  @DisplayName(${java(`${journey.id} ${journey.name}`)})
  void journey() {
${body.map((l) => `    ${l}`).join('\n')}
  }
}
`;
}
