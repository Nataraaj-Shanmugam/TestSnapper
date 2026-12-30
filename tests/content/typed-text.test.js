/**
 * What the user typed in an editor, and what others put there: every way the
 * text can change (typed-text.js). "zq81" and capitals are other people's.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const { TypedText } = createRequire(import.meta.url)('../../src/content/typed-text.js');

/** An editor with a cursor, a user and a page. `slow`: the text is seen only now and then. */
class Editor {
  constructor(text, { ownKeys = false } = {}) {
    this.text = text;
    this.at = text.length;
    this.typing = new TypedText(text);
    this.ownKeys = ownKeys; // the page writes the text itself: there is no input event
    this.steps = [];
  }

  see(how = {}) {
    this.typing.read(this.text, { cursor: () => this.text.slice(0, this.at), ...how }).forEach((t) => this.steps.push(t.value));
    return this;
  }

  /** Put `text` in place of `out` characters before the cursor. */
  put(text, act = {}, out = 0) {
    this.see();
    this.typing.expect({ text, ...act });
    this.text = this.text.slice(0, this.at - out) + text + this.text.slice(this.at);
    this.at += text.length - out;
    return this.ownKeys ? this : this.see();
  }

  /** Then the recorder looks once more, when the page has answered the key. */
  type(text) { for (const c of text) this.put(c); return this.see({ instant: true }); }

  back(n = 1) {
    for (let i = 0; i < n; i++) {
      this.see();
      this.typing.expect({ deletes: true, oneBack: true });
      this.text = this.text.slice(0, this.at - 1) + this.text.slice(this.at--);
      if (!this.ownKeys) this.see();
    }
    return this;
  }

  undo(text) { this.see(); this.typing.expect({ history: true }); return this.page(text).see(); }

  /** Select a part; the next put replaces it. */
  over(part) { this.see(); this.at = this.text.indexOf(part) + part.length; this.size = part.length; return this; }

  replace(part, text) {
    this.over(part);
    const [first, ...rest] = Array.from(text);
    return this.put(first, {}, part.length).type(rest.join(''));
  }

  go(before) { this.see(); this.at = before === undefined ? this.text.length : this.text.indexOf(before); return this; }

  /** The page changes the text; the cursor stays with the words before it. */
  page(text, at = Math.min(this.at, text.length)) { this.text = text; this.at = at; return this; }

  pause() { this.see(); this.typing.take().forEach((t) => this.steps.push(t.value)); return this; }
}

const MAIL = '\nOn Monday Meera wrote: zq81 salary';

/** [what happens, the text at first, what is done, the steps] */
const SITUATIONS = [
  // By the user
  ['typed', '', (e) => e.type('One').pause().type(' two'), ['One', 'One two']],
  ['typed behind others\' words', 'ZQ81 words', (e) => e.type(' ok'), ['ok']],
  ['typed over a selection', 'Draft 1', (e) => e.replace('Draft 1', 'Draft 2'), ['Draft 2']],
  ['typed into a word', 'I recieve mail', (e) => e.replace('ie', 'ei'), ['receive']],
  ['typed next to the same letter', 'hello', (e) => e.go('lo').type('l'), ['helllo']],
  ['typed in two places', '[] zq81 []', (e) => e.go('] z').type('a').go(']').at === 0 || e.page(e.text, e.text.length - 1).type('b'), ['[a]', '[b]']],
  ['lines', '', (e) => e.type('One\n\nTwo'), ['One\n\nTwo']],
  ['pasted', 'ZQ ', (e) => e.put('Order 7', { group: 'paste' }), ['Order 7']],
  ['pasted over almost the same', 'Order 1001 is late', (e) => e.over('Order 1001 is late').put('Order 1002 is late', { group: 'paste' }, 18), ['Order 1002 is late']],
  ['pasted, told by two events', '', (e) => { e.typing.expect({ text: 'Hi', group: 'paste' }); return e.put('Hi', { group: 'paste' }); }, ['Hi']],
  ['pasted, with a box of the editor\'s own between the two events', 'ZQ', (e) => {
    e.type(' see ').pause();
    e.typing.expect({ text: 'Order 7', group: 'paste' });
    e.page('ZQ see %zq81BIN%').see();
    e.typing.expect({ text: 'Order 7', group: 'paste', again: true });
    return e.page('ZQ see Order 7').see();
  }, ['see', 'see Order 7']],
  ['pasted over one\'s own word through such a box', '\nzq81 below', (e) => {
    e.go('\nzq81').type('own three').pause();
    e.typing.expect({ text: 'Aaa 1', group: 'paste', deletes: true });
    e.page('own three\nzq81 below\n%BIN%').see();
    e.typing.expect({ text: 'Aaa 1', group: 'paste', again: true, deletes: true });
    e.page('own three\nzq81 below\nAaa 1').see();
    return e.page('own Aaa 1\nzq81 below', 9).see({ instant: true }).type(' ok');
  }, ['own three', 'own Aaa 1 ok']],
  ['pasted over one\'s own word through such a box, which goes first', '', (e) => {
    e.type('own three more');
    e.typing.expect({ text: 'Aaa 1', group: 'paste', deletes: true });
    e.page('own three more\nAaa 1').see();
    e.page('own three more', 9).see({ settling: true });
    e.page('own  more', 4).see({ settling: true });
    return e.page('own Aaa 1 more', 9).see({ instant: true });
  }, ['own Aaa 1 more']],
  ['pasted over others\' word through such a box', 'zq81 word', (e) => {
    e.typing.expect({ text: 'Aaa 1', group: 'paste', deletes: true });
    e.page('zq81 word\nAaa 1').see();
    return e.page('zq81 Aaa 1').see({ instant: true });
  }, ['Aaa 1']],
  ['pasted, and in the same instant a colleague\'s line', '', (e) => {
    e.type('own three');
    e.typing.expect({ text: 'Aaa 1', group: 'paste', deletes: true });
    e.page('own Aaa 1').see();
    return e.page('zq81\nown Aaa 1', 14).see({ instant: true });
  }, ['own Aaa 1']],
  ['the same twice, pasted by the page as something else', '', (e) => {
    e.typing.expect({ text: 'http://a.b', group: 'paste' });
    e.page('[card]').see();
    e.typing.expect({ text: 'http://a.b', group: 'paste' });
    return e.page('[card][card]').see();
  }, ['http://a.bhttp://a.b']],
  ['pasted, shown by the page as something else, told by two events', '', (e) => {
    e.typing.expect({ text: 'http://a.b', group: 'paste' });
    e.page('[').see();
    e.typing.expect({ text: 'http://a.b', group: 'paste', again: true });
    return e.page('[card]').see();
  }, ['http://a.b']],
  ['pasted, shown by the page as something else, sent by a step in between', '', (e) => {
    e.typing.expect({ text: 'Order 7', group: 'paste' });
    e.page('[card]').pause().go().type(' ok').see();
    e.typing.expect({ text: ' x', group: 'paste', again: true });
    return e.page('[card] ok x').see();
  }, ['Order 7', 'ok x']],
  ['pasted, shown as the HTML has it', '', (e) => { e.typing.expect({ text: '* a * b', other: 'ab', group: 'paste' }); return e.page('a\nb'); }, ['a\nb']],
  ['pasted, and cut short by the page', '', (e) => { e.typing.expect({ text: 'Hello world', group: 'paste' }); return e.page('Hello'); }, ['Hello']],
  ['pasted, and refused by the page', 'ZQ', (e) => { e.typing.expect({ text: 'Hello', group: 'paste' }); return e.page('ZQ'); }, []],
  ['dragged to another place in the editor', 'zq leaves Friday not', (e) => {
    e.typing.expect({ text: 'Friday', group: 'paste' }); // drop
    e.typing.expect({ deletes: true }); // the old place
    e.page('zq leaves not').see();
    return e.go().put(' ').put('Friday', { group: 'paste' });
  }, ['Friday']],
  ['composed', 'ZQ ', (e) => e.put('வ', { group: 'compose' }).put('வண', { group: 'compose' }, 1).put('வணக்கம்', { group: 'compose' }, 2), ['வணக்கம்']],
  ['a composition given up', '', (e) => e.type('ok ').put('க', { group: 'compose' }).put('', { group: 'compose', deletes: true }, 1).type('then'), ['ok then']],
  ['a composition given up, then a right one', '', (e) => e.type('ok ').put('க', { group: 'compose' }).put('', { group: 'compose', deletes: true }, 1)
    .put('வ', { group: 'compose' }).put('வண', { group: 'compose' }, 1), ['ok வண']],
  ['corrected by the browser', 'I ', (e) => e.type('recieve').over('recieve').put('receive', {}, 7), ['receive']],
  ['an emoji for an emoji', 'Mood 😀 ZQ', (e) => e.over('😀').put('😃', {}, 2), ['😃']],
  ['deleted in part', '', (e) => e.type('hello world').pause().back(6), ['hello world', 'hello']],
  ['deleted before a step', '', (e) => e.type('helo').back().type('lo'), ['hello']],
  ['others\' words deleted', 'ZQ81 words', (e) => e.back(6), []],
  ['undone in part', 'ZQ', (e) => e.type(' one two').pause().undo('ZQ one'), ['one two', 'one']],
  ['undone', 'ZQ', (e) => e.type(' one').undo('ZQ'), []],
  ['undone and done again', 'ZQ', (e) => e.type(' one').undo('ZQ').undo('ZQ one'), ['one']],
  ['undone, after typing over others\' words', 'zq base', (e) => e.replace('base', 'bold').undo('zq base').go().type(' x'), ['x']],
  // By the page, next to what was typed
  ['a quoted mail shown below', '', (e) => e.type('Thanks').page(`Thanks${MAIL}`).pause().type(' Tom'), ['Thanks', 'Thanks Tom']],
  ['a quoted mail shown while typing', '', (e) => e.type('Thanks').page(`Thanks${MAIL}`).type(' Tom'), ['Thanks Tom']],
  ['a line above, by a colleague', '', (e) => e.type('one').page('zq81 a line\none', 15).type(' two'), ['one two']],
  ['the same letters above', '', (e) => e.type('one two').page('one zq81\none two', 16).type(' x'), ['one two x']],
  ['the same letters below', '', (e) => e.type('one two').page('one two\none zq81').type(' x'), ['one two x']],
  ['glued to the word', '', (e) => e.type('Sal').page('Salzq81').type(' ok').page('Sal okzq81 more'), ['Sal ok']],
  ['a template behind it on the same line', '', (e) => e.type('Hi').page('Hi, zq81 template words', 2).see().go().type(' ok'), ['Hi', 'ok']],
  ['a template in its place', '', (e) => e.type('Hi Tom').page('Dear zq81').see().go().type(' ok'), ['Hi Tom', 'ok']],
  ['a line between one\'s own', '', (e) => e.type('One\nTwo').page('One\nzq81\nTwo', 12).type(' x'), ['One … Two x']],
  ['a word of one\'s own replaced by a colleague', '', (e) => e.type('one two').page('one zq81').see().go().type(' three'), ['one two', 'three']],
  ['a colleague elsewhere, at the same time', 'Top\nEnd', (e) => {
    for (const c of ' my words') { e.see(); e.typing.expect({ text: c }); e.text = `zq ${e.text}${c}`; e.at = e.text.length; e.see(); }
    return e;
  }, ['my words']],
  ['others\' words hidden and shown again', 'zq81 mail\n', (e) => e.type('Ok').page('Ok', 2).see().type(' a').page('zq81 mail\nOk a', 14).see().type(' b'), ['Ok a b']],
  ['the text written anew by the page', 'zq81 ', (e) => e.type('one two').page('Zq new\none two', 14).see().type(' x'), ['one two x']],
  ['everything taken by a chat box', '', (e) => { e.type('ok').see(); e.typing.sent = true; return e.page('').see().type('no').see().page(''); }, ['ok', 'no']],
  ['a "- " made into a list', '', (e) => e.type('- ').page('').type('milk'), ['milk']],
  // By the page, but as the user's choice
  ['a name picked from a list', '', (e) => e.type('Ask @Me').page('Ask @Meera Nair ').see({ picking: true }).go().type('today'), ['Ask @Meera Nair today']],
  ['a name picked, written without the sign', '', (e) => e.type('Ask @me').page('Ask Meera Nair').see({ picking: true }), ['Ask Meera Nair']],
  ['an emoji picked', '', (e) => e.type('Great :thumbsup').page('Great OK!').see({ picking: true }), ['Great OK!']],
  ['a long text picked is a template', '', (e) => e.type('/hi').page(`/hi ${'zq81 '.repeat(20)}`).see({ picking: true }), ['/hi']],
  ['two lines picked are a template', '', (e) => e.type('/hi').page('zq81\nzq').see({ picking: true }), ['/hi']],
  ['a button behind a plain word adds a template', '', (e) => e.type('Hi').page('Hizq81').see({ picking: true }), ['Hi']],
  ['nothing picked: the same change on its own', '', (e) => e.type('Ask @Me').page('Ask @Meera Nair').see(), ['Ask @Me']],
  ['a word corrected by the page at once', '', (e) => e.type('teh ').page('the ').see({ instant: true }).type('cat'), ['the cat']],
  ['the same change later is a colleague\'s', '', (e) => e.type('teh ').page('the ').see().type('cat'), ['teh', 'cat']],
  ['a quote made curly', '', (e) => e.type('say "').page('say “').see({ instant: true }).type('hi'), ['say “hi']],
  // Only the look
  ['shown in capitals', 'zq numbers', (e) => e.type(' ok').page('ZQ NUMBERS OK').see(), ['OK']],
  ['line breaks and spaces', 'zq one', (e) => e.type(' two').page('zq\n\none\u00a0two').see(), ['two']],
];

describe.each([['an ordinary editor', {}], ['an editor that handles its own keys', { ownKeys: true }]])('in %s', (_, options) => {
  it.each(SITUATIONS)('%s', (name, text, act, steps) => {
    const editor = new Editor(text, options);
    act(editor);
    editor.pause();
    expect(editor.steps).toEqual(steps);
    expect(editor.steps.join()).not.toMatch(/zq81/i);
  });
});

describe('whatever happens', () => {
  it('no letter of anybody else\'s is taken for the user\'s, in thousands of random edits', () => {
    let seed = 1;
    const random = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    const pick = (list) => list[random(list.length)];
    /** Own letters alone, without the rest of a word that was there. */
    const own = (t) => { let i = 0; return Array.from(t.text).filter((c) => !/\s/.test(c) && t.whose[i++] === 1).join(''); };
    let seen = 0;
    for (let run = 1; run <= 3000; run++) {
      seed = run;
      let doc = pick(['', '12 345', '12 345\n678 9', '1212 1212']);
      let at = random(doc.length + 1);
      const typing = new TypedText(doc);
      const history = [doc];
      const kind = pick(['ordinary', 'own keys', 'slow']);
      const check = () => {
        const letters = own(typing);
        seen += letters.length;
        if (/[ZQ0-9]/.test(letters)) throw new Error(`run ${run} (${kind}): ${letters} in ${JSON.stringify(history)}`);
      };
      const see = (how) => { typing.read(doc, { cursor: () => doc.slice(0, at), ...how }); check(); };
      for (let i = 0; i < 12; i++) {
        const what = random(10);
        if (what < 5) {
          if (!random(3)) { see(); at = random(doc.length + 1); }
          for (const c of pick([' abc ', ' f ', ' de fa ', 'b'])) {
            const unread = kind === 'slow' && random(3) > 0;
            if (!unread) see();
            typing.expect({ text: c, unread });
            doc = doc.slice(0, at) + c + doc.slice(at++);
            if (kind === 'ordinary') see();
          }
        } else if (what < 8) {
          const from = pick([random(doc.length + 1), at, at]);
          const to = random(4) ? from : Math.min(doc.length, from + random(6));
          const put = pick(['ZQ', '\nZQ Q\n', 'Z', ' Q ', '']);
          doc = doc.slice(0, from) + put + doc.slice(to);
          at = from < at || random(2) ? Math.min(doc.length, at + put.length) : Math.min(doc.length, at);
          if (random(2)) see({ picking: !random(3) });
        } else if (what === 8 && at) {
          see();
          typing.expect({ deletes: true, oneBack: true });
          doc = doc.slice(0, at - 1) + doc.slice(at--);
          if (kind === 'ordinary') see();
        } else {
          see();
          typing.take();
        }
        history.push(doc);
      }
      see();
    }
    expect(seen).toBeGreaterThan(10_000);
  });
});
