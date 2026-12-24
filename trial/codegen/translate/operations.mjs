/** Steps + notes -> a list of operations that names no test tool. */
import { pathPattern, secretName } from './text.mjs';

const MASKED = /[•●]{2}|\*{3}/; // the recorder also masks e-mails, cards and phone numbers in ordinary fields
const isNote = (op) => op.op === 'comment'; // nothing happens on the page
const last = (ops) => ops.findLast((op) => !isNote(op));

/** Text compared without the marks a locator may write differently (quotes, escapes, concat). */
const bare = (s) => String(s ?? '').replace(/[\\"',\s]/g, '');

/** The first locator, with the frames and shadow hosts around it. Null when none can be used. */
export function targetOf(locators, avoid = []) {
  const items = locators?.items ?? [];
  if (!items.length || locators.frameNote) return null;
  const texts = avoid.map(bare).filter(Boolean);
  const { type, value, playwright } = items.find((i) => !texts.some((t) => bare(i.value).includes(t))) ?? items[0];
  return {
    type, value, frames: [locators.frame ?? []].flat(), shadow: locators.shadow ?? [],
    // The recorder writes a link's no-break spaces as plain ones; its snippet keeps them.
    hardSpaces: type === 'Link text' && /\u00a0/.test(playwright ?? ''),
  };
}

const whyNot = (locators) => locators?.frameNote
  ? 'it is inside a frame whose path was not recorded' : 'no locator was recorded for it';

export function sentence(step) {
  const name = step.fieldName || 'element';
  const value = step.value ?? '';
  switch (step.action) {
    case 'navigate': return `Navigate to ${value || step.url}`;
    case 'click': return `Click "${name}"`;
    case 'rightclick': return `Right-click "${name}"`;
    case 'type': return `Type "${step.isSensitive || MASKED.test(value) ? '(secret)' : value}" in ${name}`;
    case 'select': return `Select "${value}" from ${name}`;
    case 'check': return `${value === 'unchecked' ? 'Uncheck' : 'Check'} "${name}"`;
    case 'select_radio': return `Select "${name}"`;
    case 'keypress': return `Press ${value} in ${name}`;
    case 'submit': return `Submit "${name}"`;
    case 'drag': return `Drag "${name}" to "${value}"`;
    case 'screenshot': return 'Screenshot (not part of the test)';
    case 'apicall': return `The page called ${value} ${step.url ?? ''} (not part of the test)`;
    default: throw new Error(`Step ${step.sequence}: unknown action ${JSON.stringify(step.action)}`);
  }
}

function stepOperation(step, field) {
  const target = targetOf(step.locators);
  const value = step.value ?? '';
  const act = (op, more = {}) => {
    if (target) return { op, target, ...more };
    return { op: 'needsYou', message: `Step ${step.sequence} needs you: ${whyNot(step.locators)}.` };
  };
  switch (step.action) {
    case 'click': case 'rightclick': case 'submit': return act(step.action);
    case 'select': return act('select', { label: value });
    case 'select_radio': return act('radio');
    case 'check':
      if (!['checked', 'unchecked'].includes(value)) throw new Error(`Step ${step.sequence}: check with value ${JSON.stringify(value)}`);
      return act('check', { on: value === 'checked' });
    case 'type':
      if (field?.type === 'file') return { op: 'needsYou', message: `Step ${step.sequence} needs you: choose the file to upload.` };
      if (step.isSensitive || MASKED.test(value)) {
        return act(field?.tag === 'select' ? 'select' : 'fill', { secret: secretName(step.fieldName, step.sequence) });
      }
      return field?.tag === 'select' ? act('select', { label: value }) : act('fill', { text: value });
    case 'keypress':
      if (!['Enter', 'Escape'].includes(value)) throw new Error(`Step ${step.sequence}: unknown key ${JSON.stringify(value)}`);
      // Escape pressed with nothing focused is recorded on "Page", without locators.
      if (!step.locators && step.fieldName === 'Page') return { op: 'press', key: value, target: null };
      return act('press', { key: value });
    case 'drag': {
      const drop = targetOf(step.locators?.drop);
      if (target && !drop) return { op: 'needsYou', message: `Step ${step.sequence} needs you: no locator was recorded for the place to drop on.` };
      return act('drag', { drop });
    }
    default: return { op: 'comment' }; // screenshot, apicall
  }
}

export function toOperations({ start, recording, notes = [] }) {
  const steps = [...recording.steps].sort((a, b) => a.sequence - b.sequence);
  const first = start || steps.find((s) => s.action === 'navigate')?.value || recording.session?.environment?.url;
  if (!first) throw new Error('No start address');
  const baseOrigin = new URL(first).origin;
  /** origin is null for the recorded site, so that BASE_URL can replace it. */
  const place = (url, path) => ({ origin: new URL(url).origin === baseOrigin ? null : new URL(url).origin, path });
  const full = (url) => { const u = new URL(url); return u.pathname + u.search + u.hash; };
  const ops = [{ op: 'open', tab: 'main', ...place(first, full(first)), comments: ['Start: open the recorded address'] }];
  const on = (kind, step) => notes.filter((n) => n.kind === kind && n.onStep === step.sequence);

  for (const n of notes) {
    if (['dialog', 'opensTab'].includes(n.kind) && !steps.some((s) => s.sequence === n.onStep)) throw new Error(`A ${n.kind} note belongs to step ${n.onStep}, which does not exist`);
    if (!['verify', 'dialog', 'opensTab', 'closeTab', 'hover', 'typedAddress', 'field'].includes(n.kind)) throw new Error(`Unknown note ${JSON.stringify(n.kind)}`);
  }

  const addNote = (n) => {
    const where = `After step ${n.after}`;
    const add = (op, text) => ops.push({ tab: 'main', ...op, comments: [`${where}: ${text}`] });
    const needsYou = (what) => ({ op: 'needsYou', message: `The ${what} after step ${n.after} needs you: ${whyNot(n.locators)}.` });
    if (n.kind === 'typedAddress') return add({ op: 'open', ...place(n.url, full(n.url)) }, `open ${n.url}`);
    if (n.kind === 'closeTab') return add({ op: 'closeTab', tab: 'opened' }, 'close the new tab');
    if (n.kind === 'hover') {
      const target = targetOf(n.locators);
      return add(target ? { op: 'hover', target } : needsYou('hover'), 'hover');
    }
    const tab = n.tab ?? 'main';
    if (n.check === 'address') return add({ op: 'address', checked: true, tab, ...place(n.expected, pathPattern(n.expected)) }, `the address is ${n.expected}`);
    const byText = n.check === 'text' || n.check === 'value';
    const target = targetOf(n.locators, byText ? [n.expected, n.source] : []);
    if (!target || (byText && n.expected == null)) return add({ ...needsYou('check'), tab }, `check ${n.check}`);
    if (n.check === 'visible') return add({ op: 'visible', tab, target }, `"${n.expected ?? 'element'}" is visible`);
    if (!byText) throw new Error(`Unknown check ${JSON.stringify(n.check)}`);
    return add({ op: n.check, checked: true, tab, target, expected: n.expected, rendered: n.source !== n.expected }, `the ${n.check} is "${n.expected}"`);
  };

  const addStep = (step) => {
    const comments = [`Step ${step.sequence}: ${sentence(step)}`];
    const before = last(ops);
    if (step.action === 'navigate') {
      const url = step.value || step.url;
      if (before.op === 'open') return ops.push({ op: 'comment', comments: [`${comments[0]} (opened above)`] });
      if (before.op === 'address' && !before.checked) skip(before, step);
      return ops.push({ op: 'address', tab: 'main', ...place(url, pathPattern(url)), comments });
    }
    const [dialog, second] = on('dialog', step);
    if (second) throw new Error(`Step ${step.sequence}: more than one dialog on one step is not supported`);
    const op = { tab: 'main', ...stepOperation(step, on('field', step).at(-1)), comments };
    if (op.op !== 'needsYou') Object.assign(op, { dialog, opensTab: on('opensTab', step).length > 0 });
    if (['fill', 'select'].includes(op.op) && before.op === op.op && !before.dialog && !before.opensTab &&
      JSON.stringify(before.target) === JSON.stringify(op.target)) skip(before, step);
    return ops.push(op);
  };
  /** Only the last of several goes at the same thing is kept; the others stay as comments. */
  const skip = (op, by) => {
    const { comments } = op;
    for (const key of Object.keys(op)) delete op[key];
    Object.assign(op, { op: 'comment', comments: [`${comments[0]} (replaced by step ${by.sequence})`] });
  };

  // `after: N` runs once step N is done, before the next one.
  const waiting = notes.filter((n) => n.after !== undefined);
  const flush = (sequence) => {
    for (let i = 0; i < waiting.length;) waiting[i].after < sequence ? addNote(...waiting.splice(i, 1)) : i++;
  };
  for (const step of steps) { flush(step.sequence); addStep(step); }
  flush(Infinity);

  // CHANGE_CHECK=1 changes this one: the last noted check or, without any, the last address on the way.
  const final = ops.findLast((op) => op.checked) ?? ops.findLast((op) => op.op === 'address');
  if (final) final.isLast = true;
  return { baseOrigin, stepCount: steps.length, secrets: [...new Set(ops.map((op) => op.secret).filter(Boolean))], ops };
}
