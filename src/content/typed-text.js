/**
 * What the user typed in a rich-text editor.
 *
 * An editor often holds other people's words: the mail being answered, a shared
 * document, a template. Comparing its text before and after says what changed,
 * not who changed it. So this starts from the other end: each trusted input
 * event says what the user is putting in (expect), and the editor's text is
 * read only to see where that landed (read). A character is the user's own when
 * an event of theirs accounts for it. Every other change is the page's.
 *
 * Two things that no event spells out count as the user's own, within limits:
 *   - a pick from a list: right after a click, Enter or Tab, what they had just
 *     typed after a sign like @ or : is replaced by one short line;
 *   - a correction: in the same instant as a key press, a few characters they
 *     typed are changed inside one word (quotes, "teh").
 * And the rest of a word they changed is added, so that no word is cut.
 *
 * When the text can't be explained, what the events said is kept as it was
 * typed, never what the page shows.
 *
 * White space is left out of all comparing: line breaks, no-break spaces and
 * lists make browsers and editors rewrite it at will. This file knows nothing
 * of the page, so it can be tested alone.
 */

// Re-injection guard, as in selector.js.
if (typeof window !== 'undefined' && window.TestSnapperTypedText) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { TypedText: window.TestSnapperTypedText };
  }
} else {

/** White space, and the invisible characters editors insert. */
const SKIPPED = /[\s\u00ad\u200b\u2060\ufeff]/;
const SKIPPED_ALL = /[\s\u00ad\u200b\u2060\ufeff]+/g;
const MAX_WORD = 100;
const MAX_PICK = 60;
/** What starts a word that opens a list to pick from: @name, :emoji, #tag, /command. */
const PICK_SIGN = /^["'(]?[@#:/+[{]/;
/** Scripts written without spaces between words: there a run of letters is a sentence, not a word. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

// Whose a character is
const THERE = 0; // it was in the editor when this typing began
const OWN = 1;
const PAGES = 2; // the page put it in since

/** The characters that count, in one case: a style can show a heading in capitals. */
function squash(text) {
  const kept = text.replace(SKIPPED_ALL, '');
  const lower = kept.toLowerCase();
  return lower.length === kept.length ? lower : kept;
}

/** For each character that counts, its place in the text; then the text's length. */
function places(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) if (!SKIPPED.test(text[i])) out.push(i);
  out.push(text.length);
  return out;
}

function sameStart(a, b) {
  const max = Math.min(a.length, b.length);
  let n = 0;
  while (n < max && a[n] === b[n]) n++;
  return n;
}

function sameEnd(a, b) {
  const max = Math.min(a.length, b.length);
  let n = 0;
  while (n < max && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/**
 * Widen text[from..to] so that it starts and ends with whole words, not past
 * `low` and `high`: "7" typed into "1500" is recorded as the number now there.
 * Never cuts an emoji.
 */
function wholeWords(text, from, to, low, high) {
  const joined = (i) => i > low && i < high &&
    ![text[i - 1], text[i]].some((c) => SKIPPED.test(c) || NO_SPACES.test(c));
  let start = from;
  let end = to;
  while (from - start < MAX_WORD && joined(start)) start--;
  while (end - to < MAX_WORD && joined(end)) end++;
  // Too long for a word (minified code, a long key): leave it at what was typed.
  if (joined(start)) start = from;
  if (joined(end)) end = to;
  const base = Math.max(0, start - MAX_WORD);
  const around = text.slice(base, end + MAX_WORD);
  const pieces = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(around);
  const first = pieces.containing(start - base);
  const last = pieces.containing(end - 1 - base);
  const lastEnd = last.index + last.segment.length;
  if (first.index > 0 || base === 0) start = Math.min(start, Math.max(low, base + first.index));
  if (lastEnd < around.length || base + lastEnd === text.length) end = Math.max(end, Math.min(high, base + lastEnd));
  return [start, end];
}

class TypedText {
  /** @param {string} text - the editor's text before the user types */
  constructor(text) {
    this.text = text;
    this.chars = squash(text);
    this.whose = new Uint8Array(this.chars.length);
    this.fresh = false; // something was typed since the last step
    this.sent = false; // Enter was the last key: a chat box may now send the text
    this.pending = ''; // what the user put in and the text hasn't shown yet
    this.group = ''; // the kind of its last piece, when the next event may replace that piece
    this.groupAt = 0;
    this.other = ''; // the same piece as a page may show it (the text of pasted HTML)
    this.deletes = false; // the user is deleting
    this.history = false; // the user pressed Undo or Redo
    this.undone = []; // own characters that Undo took away, for Redo
    this.loose = ''; // typed, but never seen in the text as such
    this.aside = -1; // where in it a paste begins that the next event may tell of again
    this.before = null; // everything as it was before a paste, until the page has settled
    this.held = false; // a change after a paste waits for the reading that tells
  }

  // ── What the user does ─────────────────────────────────────────────────────

  /**
   * Before a change by the user, right after read().
   * @param {Object} act
   * @param {string} [act.text] - what goes in
   * @param {string} [act.other] - the same as a page may show it
   * @param {string} [act.group] - 'compose' or 'paste': a second event about the same piece replaces it
   * @param {boolean} [act.again] - this may be the second event about a paste
   * @param {boolean} [act.deletes] - something goes out
   * @param {boolean} [act.oneBack] - only the character before the cursor
   * @param {boolean} [act.history] - Undo or Redo
   * @param {boolean} [act.unread] - read() was put off, so earlier acts still stand
   */
  expect(act) {
    const aside = this.aside;
    this.aside = -1;
    if (!act.again) this.before = null;
    if (!act.unread) this.deletes = this.history = false;
    if (act.history) this.history = true;
    if (act.deletes) {
      if (act.oneBack && this.pending) { this.pending = dropLast(this.pending); return; }
      if (act.oneBack && this.loose) this.loose = dropLast(this.loose);
      this.deletes = true;
    }
    if (!act.text && act.group !== 'compose') return;
    if (act.group && act.group === this.group) this.pending = this.pending.slice(0, this.groupAt);
    else this.groupAt = this.pending.length;
    if (!act.text) return;
    if (act.group === 'paste' && !act.again && !act.unread) {
      this.before = { text: this.text, chars: this.chars, whose: this.whose.slice(), fresh: this.fresh, piece: squash(act.text), deletes: !!act.deletes };
    }
    // TinyMCE puts a box of its own in the text between the two events of a paste,
    // so the first one could not be explained. It is told again now, so it counts once.
    if (act.again && act.group === 'paste' && aside !== -1) this.loose = this.loose.slice(0, aside);
    this.group = act.group || '';
    this.pending += act.text;
    this.other = act.other || '';
  }

  // ── What the editor shows ──────────────────────────────────────────────────

  /**
   * Take in the editor's text as it is now.
   * @param {string} text
   * @param {Object} [how]
   * @param {Function} [how.cursor] - the text before the cursor, or null
   * @param {boolean} [how.picking] - a click, Enter or Tab came just before
   * @param {boolean} [how.instant] - this is the instant after a key press or paste
   * @param {boolean} [how.settling] - that reading is still to come
   * @returns {Object[]} typing that has ended with this change, for a step of its own (see typed)
   */
  read(text, how = {}) {
    const now = squash(text);
    const ended = [];
    if (now === this.chars) { this.text = text; this.held = false; return ended; }
    const change = { text, now, how, ended };
    const wanted = squash(this.pending);
    // Halfway through what the page does with a paste (see _pasted).
    this.held = !!(this.before && how.settling && !wanted && !this.history);
    if (this.held) return ended;
    if (how.instant && !wanted && !this.history && this._pasted(change)) { /* the paste found its place */ }
    else if (this.history) this._undo(change);
    else if (wanted) this._landed(change, wanted);
    else if (!(this.deletes && this._deleted(change))) this._page(change);
    this.text = text;
    this.chars = now;
    this.deletes = this.history = false;
    if (!this.pending) this.group = '';
    return ended;
  }

  /** The user put `wanted` in: find where. */
  _landed(change, wanted) {
    const { now, how } = change;
    const put = (at, out, length, mixed) => {
      this._own(change, at, out, length, mixed);
      this.pending = '';
    };
    const forms = [wanted];
    if (this.other && this.groupAt === 0) forms.push(squash(this.other));
    for (const form of forms) {
      const at = form ? this._find(now, form, how) : -1;
      if (at !== -1) return put(at, this.chars.length + form.length - now.length, form.length);
    }
    const start = sameStart(this.chars, now);
    const end = Math.min(sameEnd(this.chars, now), Math.min(this.chars.length, now.length) - start);
    const out = this.chars.length - end - start;
    const length = now.length - end - start;
    // An editor that is still writing it, or has room for no more.
    if (!out && length && wanted.startsWith(now.substr(start, length))) {
      this._own(change, start, 0, length);
      this.pending = afterChars(this.pending, length);
      this.groupAt = 0;
      return undefined;
    }
    // The page corrected it on the way in: a straight quote to a curly one.
    if (how.instant && length && length <= out + wanted.length && this._allOwn(start, out) && oneWord(change.text, start, length)) {
      return put(start, out, length);
    }
    // Dragged from elsewhere in the editor, or typed over a selection: first the old text goes.
    if (this.deletes && this._deleted(change)) return undefined;
    // The page changed something else as well: what the user put in ends at the cursor.
    const cursor = how.cursor ? how.cursor() : null;
    const at = cursor === null ? -1 : squash(cursor).length - wanted.length;
    if (at >= 0 && now.startsWith(wanted, at)) {
      const place = places(change.text);
      const rest = {
        text: change.text.slice(0, place[at]) + change.text.slice(place[at + wanted.length - 1] + 1),
        now: now.slice(0, at) + now.slice(at + wanted.length),
        how: {},
        ended: change.ended
      };
      if (this._range()[0] === -1) this.whose.fill(THERE);
      this._page(rest);
      this.text = rest.text;
      this.chars = rest.now;
      return put(at, 0, wanted.length, true);
    }
    this._page(change);
    if (this.group === 'paste') this.aside = this.loose.length + this.groupAt;
    this.loose += this.pending;
    this.pending = '';
    return undefined;
  }

  /**
   * TinyMCE first lets a paste land in a box of its own, and in the same instant
   * takes out what was selected and puts the paste there. So when the text now
   * is the one from before the paste with just the pasted piece put in, that
   * alone is what the user did.
   */
  _pasted(change) {
    const { before } = this;
    this.before = null;
    if (!before) return false;
    const out = before.chars.length + before.piece.length - change.now.length;
    if (!before.piece || (out > 0 && !before.deletes)) return false;
    const { text, chars, whose, fresh } = this;
    Object.assign(this, { text: before.text, chars: before.chars, whose: before.whose, fresh: before.fresh });
    const at = this._find(change.now, before.piece, change.how);
    if (at === -1) { Object.assign(this, { text, chars, whose, fresh }); return false; }
    if (this.aside !== -1) this.loose = this.loose.slice(0, this.aside);
    this.aside = -1;
    this._own(change, at, out, before.piece.length);
    return true;
  }

  /** Where `wanted` replaced one stretch of the text (or nothing) to give `now`; else -1. */
  _find(now, wanted, how) {
    const before = this.chars;
    const out = before.length + wanted.length - now.length;
    if (out < 0) return -1;
    const high = Math.min(sameStart(before, now), now.length - wanted.length, before.length - out);
    const low = Math.max(0, now.length - sameEnd(before, now) - wanted.length);
    const found = [];
    for (let at = high; at >= low && found.length < 200; at--) if (now.startsWith(wanted, at)) found.push(at);
    if (found.length < 2) return found.length ? found[0] : -1;
    // "l" typed next to an "l": the cursor tells, or else the typing it goes on from.
    const cursor = how.cursor ? how.cursor() : null;
    const byCursor = cursor === null ? -1 : squash(cursor).length - wanted.length;
    if (found.includes(byCursor)) return byCursor;
    const [from, to] = this._range();
    const near = found.find((at) => from !== -1 && at <= to && at + out >= from);
    return near === undefined ? found[0] : near;
  }

  /** The user took one stretch out. */
  _deleted(change) {
    const { now, how } = change;
    const out = this.chars.length - now.length;
    const high = sameStart(this.chars, now);
    const low = now.length - sameEnd(this.chars, now);
    if (out <= 0 || low > high) return false;
    let at = high;
    if (low < high) {
      const cursor = how.cursor ? how.cursor() : null;
      const byCursor = cursor === null ? -1 : squash(cursor).length;
      if (byCursor >= low && byCursor <= high) at = byCursor;
    }
    this._own(change, at, out, 0);
    return true;
  }

  /**
   * The user's own change: this.chars[at .. at+out] became `length` characters.
   * `mixed`: the same reading held a change by the page.
   */
  _own(change, at, out, length, mixed) {
    const [from, to] = this._range();
    const touches = from !== -1 && at <= to && at + out >= from;
    if (length && !touches) {
      this._end(change); // typing went on somewhere else in the text: a step of its own
      this.whose = this.whose.map((w) => (mixed && w === PAGES ? PAGES : THERE));
    }
    this._splice(at, out, length, OWN);
    // Deleting some of what was typed: a step then shows what is left.
    if (length || touches) this.fresh = this.whose.includes(OWN);
    if (length) { this.sent = false; this.undone = []; }
  }

  /** A change that no event of the user's accounts for. */
  _page(change) {
    const { text, now, how } = change;
    const before = this.chars;
    let at = sameStart(before, now);
    const end = sameEnd(before, now);
    const min = Math.min(before.length, now.length);
    let out = before.length - Math.min(end, min - at) - at;
    let length = now.length - before.length + out;
    if (at + end > min) {
      // All of one text is in the other, and there are several ways to see it:
      // take the one that leaves the user's words whole.
      const size = Math.max(out, length);
      const breaks = out
        ? (i) => this.whose.subarray(i, i + size).includes(OWN)
        : (i) => i > 0 && this.whose[i - 1] === OWN && this.whose[i] === OWN;
      const high = at;
      at = min - end;
      while (at < high && breaks(at)) at++;
      if (breaks(at)) at = min - end;
    }
    const hits = this.whose.subarray(at, at + out).includes(OWN);
    if (length && (how.picking || how.instant) && this._picked(change, at, out, length)) {
      this._splice(at, out, length, OWN);
      this.fresh = true;
      return;
    }
    if (!hits) { this._splice(at, out, length, PAGES); return; }
    // The user's words went. Are they still there, moved or written anew?
    const kept = this._refind(now);
    if (kept) { this.whose = kept; return; }
    // The page took them (a chat box that sends them, a field put back as it was).
    this._end(change);
    this.whose = this.whose.map((w) => (w === OWN ? THERE : w));
    this._splice(at, out, length, PAGES);
  }

  /** Did the user pick this from a list, or did the page correct a word while they typed it? */
  _picked({ text, now, how }, at, out, length) {
    const [from] = this._range();
    if (from === -1 || !this._allOwn(at, out) || (!out && this.whose[at - 1] !== OWN)) return false;
    const old = places(this.text);
    // The word the change is in, as typed: from its first own character to the change's end.
    const upTo = this.text.slice(old[from], old[at + Math.max(out, 0) - 1] + 1);
    const word = upTo.slice(upTo.search(/\S*$/));
    if (squash(word).length < Math.max(out, 1)) return false; // more than one word went
    const place = places(text);
    const shown = text.slice(place[at], place[at + length - 1] + 1);
    if (/[\n\t]/.test(shown)) return false;
    if (!out && /[\s]/.test(text.slice(place[at - 1] + 1, place[at]))) return false; // next to the word, not in it
    if (how.picking && PICK_SIGN.test(word)) return shown.length <= MAX_PICK;
    // "teh", or the apostrophe in "dont"
    return !!how.instant && (out > 0 || this.whose[at] === OWN) && length <= out + 2 && !SKIPPED.test(shown);
  }

  _undo(change) {
    const { now } = change;
    const before = this.chars;
    const max = Math.min(before.length, now.length);
    const at = sameStart(before, now);
    const end = Math.min(sameEnd(before, now), max - at);
    const out = before.length - end - at;
    const length = now.length - end - at;
    const put = now.substr(at, length);
    const hits = this.whose.subarray(at, at + out).includes(OWN);
    if (length && put === this.undone[this.undone.length - 1]) { // Redo
      const undone = this.undone.slice(0, -1);
      this._own(change, at, out, length);
      this.undone = undone;
      return;
    }
    if (hits) this.undone.push(before.substr(at, out));
    this._splice(at, out, length, PAGES);
    if (!hits) return;
    // Undoing some of what was typed: a step then shows what is left. Undoing
    // words typed over others brings those back, and nothing of the user's is left.
    if (length) this.whose.fill(THERE);
    this.fresh = this.whose.includes(OWN);
  }

  // ── Bookkeeping ────────────────────────────────────────────────────────────

  /** From the first own character to behind the last; [-1, 0] when there is none. */
  _range() { return [this.whose.indexOf(OWN), this.whose.lastIndexOf(OWN) + 1]; }

  _allOwn(at, out) {
    for (let i = at; i < at + out; i++) if (this.whose[i] !== OWN) return false;
    return true;
  }

  _splice(at, out, length, whose) {
    const next = new Uint8Array(this.whose.length - out + length);
    next.set(this.whose.subarray(0, at));
    next.fill(whose, at, at + length);
    next.set(this.whose.subarray(at + out), at + length);
    this.whose = next;
  }

  /** The stretches of own characters: [[from, to], ...]. */
  _runs() {
    const runs = [];
    for (let i = this.whose.indexOf(OWN); i !== -1; i = this.whose.indexOf(OWN, i)) {
      const from = i;
      while (this.whose[i] === OWN) i++;
      runs.push([from, i]);
    }
    return runs;
  }

  /** The user's words found again, in order, in a text that was written anew; else null. */
  _refind(now) {
    const whose = new Uint8Array(now.length).fill(PAGES);
    let at = 0;
    for (const [from, to] of this._runs()) {
      at = now.indexOf(this.chars.slice(from, to), at);
      if (at === -1) return null;
      whose.fill(OWN, at, at += to - from);
    }
    return whose;
  }

  /** What was typed ends here: hand it over if no step has it yet. */
  _end({ ended }) {
    if (this.fresh) {
      const typed = this.typed();
      // "- " at the start of a line that the page turned into a list was a command, not text.
      const listSign = /^([-*+>]|\d+[.)]|#{1,6})$/.test(typed.value.trim()) && !this.sent;
      if (!listSign) ended.push(typed);
    }
    this.fresh = false;
    if (this.before) this.before.fresh = false; // handed over
  }

  /**
   * What was typed, in whole words. Text that the page put in between is "…".
   * @returns {{value: string, text: string, edges: number[]}|null} `edges`: where in `text` own words begin and end
   */
  typed() {
    const runs = this._runs();
    if (!runs.length) return null;
    const place = places(this.text);
    const spans = runs.map(([from, to]) => [place[from], place[to - 1] + 1]);
    const [first] = runs[0];
    const last = runs[runs.length - 1][1];
    // Whole words, but only with what was there before: what the page put next to it is not the user's.
    let low = first;
    while (low > 0 && this.whose[low - 1] === THERE && first - low <= MAX_WORD) low--;
    let high = last;
    while (high < this.whose.length && this.whose[high] === THERE && high - last <= MAX_WORD) high++;
    const [start, end] = wholeWords(this.text, spans[0][0], spans[spans.length - 1][1], place[low], high > last ? place[high - 1] + 1 : spans[spans.length - 1][1]);
    spans[0][0] = start;
    spans[spans.length - 1][1] = end;
    return { value: spans.map(([a, b]) => this.text.slice(a, b)).join(' … '), text: this.text, edges: spans.flat() };
  }

  /** Everything typed since the last step, for one or more steps now. */
  take() {
    const out = [];
    if (this.fresh) out.push(this.typed());
    this.fresh = false;
    // A chat box that sent the text before it was ever seen.
    if (this.sent) this.loose += this.pending;
    this.pending = this.group = '';
    if (squash(this.loose)) {
      const value = this.loose.trim();
      out.push({ value, text: value, edges: [0, value.length] });
    }
    this.loose = '';
    this.aside = -1;
    this.before = null;
    return out.filter(Boolean);
  }
}

/** A text without its last character, as Backspace takes it. */
function dropLast(text) {
  return Array.from(new Intl.Segmenter().segment(text), (s) => s.segment).slice(0, -1).join('');
}

/** A text from behind its n-th character that counts. */
function afterChars(text, n) {
  const place = places(text);
  return n > place.length - 1 ? '' : text.slice(place[n - 1] + 1);
}

/** Is this stretch of characters one word in the text? */
function oneWord(text, at, length) {
  const place = places(text);
  return !/\s/.test(text.slice(place[at], place[at + length - 1] + 1));
}

if (typeof window !== 'undefined') window.TestSnapperTypedText = TypedText;
if (typeof module !== 'undefined' && module.exports) module.exports = { TypedText };

} // end of the guard
