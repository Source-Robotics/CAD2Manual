// What was changed in a manual that is out already ("changes" in the steps file, see about.js): its date on the cover and in the help,
// the card with the list, and what is new for a reader who was here before. For them the cover says so, and every step that such a
// change names carries a note, until they have opened the list. What a reader knows of stays in their browser, as their place does: by the
// texts as they were written, so that it is the same when they read in another language.
import { changesOf } from './about.js';
import { countWords, day, say } from './lang.js';
import { goRound } from './sources.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** '2027-01-31' -> '31 January 2027' */
export const dayWords = day;

/** What somebody knows who has seen these changes: the newest day, and the texts of that day, because another one can follow on the same day. */
export const knownOf = (changes) => { const date = changes.length ? changes[0].date : ''; return { date, texts: changes.filter((c) => c.date === date).map((c) => c.text) }; };
/** The changes somebody has not seen who knows that much. */
export const newFor = (changes, known) => changes.filter((c) => c.date > known.date || (c.date === known.date && !known.texts.includes(c.text)));

/** What this browser remembers of it. where: which manual, as for the place where a reader stopped (settings.js). */
export const seen = {
  key: (where) => 'manual.seen ' + where,
  read(where) {
    try {
      const x = JSON.parse(localStorage.getItem(this.key(where)));
      return x && typeof x.date === 'string' && Array.isArray(x.texts) ? x : null;
    } catch { return null; }                       // nothing there, nothing sensible, or storage is switched off: nobody was here
  },
  write(where, known) { try { localStorage.setItem(this.key(where), JSON.stringify(known)); } catch { /* not remembered */ } },
};

export class News {
  /**
   * hooks: doc(): the steps file as it is shown; written(): as it was written; where(): which manual this is, '' when nothing is to be remembered of it; wasHere(): does this browser
   * know the reader from before, without what they have seen; step(id): { n, title } of a step; go(id): show it; opened(close) and
   * closed(): the entry of the card in the history
   */
  constructor(hooks) {
    this.hooks = hooks;
    this.box = document.querySelector('#news');
    this.line = document.querySelector('#ccDate');
    this.note = document.querySelector('#stepNews');
    this.from = null;                              // what the card was opened with: it gets the focus back
    const where = hooks.where();
    this.known = where ? seen.read(where) : null;
    if (where && !this.known && hooks.wasHere()) { this.known = knownOf([]); seen.write(where, this.known); }      // here before this was kept: every change is new to them
    this.fresh = this.known ? newFor(changesOf(hooks.written()), this.known) : [];
    this.box.querySelector('.icon').addEventListener('click', () => this.close());
    this.box.addEventListener('click', (e) => { if (e.target === this.box) this.close(); });
  }

  get open() { return !this.box.hidden; }

  /** The changes as they were written, each with "says": what it says in the language that is read. */
  all() { const shown = changesOf(this.hooks.doc()); return changesOf(this.hooks.written()).map((c, k) => ({ ...c, says: shown[k].text })); }
  isNew(c) { return this.fresh.some((x) => x.date === c.date && x.text === c.text); }

  /** Somebody reads this manual: what it says now is known to them. What they were not told yet stays new. */
  reads() {
    const where = this.hooks.where();
    if (!where || this.known) return;
    this.known = knownOf(changesOf(this.hooks.written()));
    seen.write(where, this.known);
  }

  opener() {
    const b = el('button', 'link', say('What changed'));
    b.type = 'button';
    b.setAttribute('aria-haspopup', 'dialog');
    b.addEventListener('click', () => this.show(b));
    return b;
  }

  /** The line on the cover and in the help. on: this card has one */
  showLine(on) {
    const all = on ? changesOf(this.hooks.doc()) : [];
    this.line.hidden = !all.length;
    this.line.classList.toggle('fresh', this.fresh.length > 0);
    if (all.length) this.line.replaceChildren(...(this.fresh.length ? [el('b', null, say('Changed since you were here'))] : []), el('span', null, say('Updated {day}', { day: day(all[0].date) })), this.opener());
  }

  /** The note on a step that was changed since this reader was here. */
  showNote(id) {
    const mine = this.fresh.length ? this.all().filter((c) => c.steps.includes(id) && this.isNew(c)) : [];
    this.note.hidden = !mine.length;
    this.note.replaceChildren(...mine.map((c) => { const p = el('p'); p.append(el('b', null, say('Changed on {day}', { day: day(c.date) })), document.createTextNode(c.says)); return p; }), ...(mine.length ? [this.opener()] : []));
  }

  /** How many words the note on this step has: steps that go on by themselves leave the time to read them too. */
  words() { return this.note.hidden ? 0 : countWords(this.note.innerText); }

  /** The list, the newest first. With it everything is known: the cover and the steps say nothing of it any more. */
  show(from) {
    const all = this.all();
    this.box.querySelector('ol').replaceChildren(...all.map((c) => {
      const li = el('li'), when = el('time', null, day(c.date));
      when.dateTime = c.date;
      li.append(when);
      if (this.isNew(c)) li.append(el('span', 'new', say('new for you')));
      li.append(el('p', null, c.says));
      if (c.steps.length) li.append(this.links(c.steps));
      return li;
    }));
    this.from = { b: from, on: from.parentNode };
    this.box.hidden = false;
    this.box.querySelector('ol').scrollTop = 0;
    this.hooks.opened(() => this.close());
    this.box.querySelector('h2').focus({ preventScroll: true });
    const where = this.hooks.where();
    if (where) { this.known = knownOf(all); seen.write(where, this.known); }
    if (!this.fresh.length) return;
    this.fresh = [];
    this.showLine(!this.line.hidden);
    this.showNote('');
  }

  links(ids) {
    const p = el('p', 'steps');
    p.append(...ids.map((id) => {
      const { n, title } = this.hooks.step(id), a = el('a', null, say('Step {n}', { n }));
      a.href = '#step=' + encodeURIComponent(id);
      a.title = title;
      a.addEventListener('click', (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); this.close(false); this.hooks.go(id); });      // with Ctrl: a tab of its own
      return a;
    }));
    return p;
  }

  close(focus = true) {
    if (!this.open) return;
    this.box.hidden = true;
    this.hooks.closed();
    const { b, on } = this.from, to = b.isConnected ? b : on.querySelector('button') || document.querySelector('#title');      // the line was written anew: its button is another one now, and the note of the step is gone
    if (focus && to) to.focus({ preventScroll: true });
  }

  /** A key while the list covers the page: nothing under it hears of it. */
  key(e) {
    if (e.key === 'Escape') this.close(); else if (e.key !== 'Tab' || !goRound(this.box, e)) return;
    e.preventDefault();
  }
}
