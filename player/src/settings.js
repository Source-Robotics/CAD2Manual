// The settings of the page: the panel behind the wheel, and what the browser remembers of it. It stands in the place of the step's
// text, so that the 3D picture and the buttons are seen while their colours are tried. look.js knows what may be set.
import { BUTTON_COLOURS, PART_COLOURS, cleanLook, inkOn } from './look.js';

const KEY = 'manual.settings';
const NS = 'http://www.w3.org/2000/svg';
/** A small drawing of one line. Made without HTML text: a strict web server does not allow that in a script. */
const icon = (d) => { const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); s.append(p); return s; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** What this browser remembers: what its reader has chosen, for all manuals of this address, also where one of them says the same by itself.
 * index.html reads the theme from the same place, before the page is drawn. */
export function readOwn() {
  try { return cleanLook(JSON.parse(localStorage.getItem(KEY))); } catch { return {}; }      // nothing there, nothing sensible, or storage is switched off
}
export function writeOwn(own) {
  try { if (Object.keys(own).length) localStorage.setItem(KEY, JSON.stringify(own)); else localStorage.removeItem(KEY); return true; } catch { return false; }
}
/** Another window, with this manual or another one of the same address, was set differently. */
export const onOwnChanged = (then) => window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) then(readOwn()); });

/** The step where a reader stopped. where: which manual (an address can have several, also one after the other). */
export const place = {
  key: (where) => 'manual.place ' + where,
  read(where) { try { return localStorage.getItem(this.key(where)); } catch { return null; } },
  write(where, id) { try { if (id === null) localStorage.removeItem(this.key(where)); else localStorage.setItem(this.key(where), id); } catch { /* not remembered */ } },
};

/** The parts a reader has laid out: the keys of the rows that are ticked. */
export const ticks = {
  key: (where) => 'manual.parts ' + where,
  read(where) { try { const x = JSON.parse(localStorage.getItem(this.key(where))); return new Set(Array.isArray(x) ? x : []); } catch { return new Set(); } },
  write(where, set) { try { if (set.size) localStorage.setItem(this.key(where), JSON.stringify([...set])); else localStorage.removeItem(this.key(where)); } catch { /* not remembered */ } },
};

/** Switched off, but the keyboard still gets there: a reader can find out what it is and why it does not work. */
const off = (b, yes) => { if (yes) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled'); };
const isOff = (b) => b.getAttribute('aria-disabled') === 'true';
const write = (e, text) => { if (e.textContent !== text) e.textContent = text; };

export class SettingsPanel {
  /**
   * box: the element it is built in. hooks: now() the settings that count; own() what the reader has chosen; take(own) that and
   * nothing else; change(name, value); close(); why: { awake }: a function, why it cannot be done here ('' when it can);
   * refused(): the browser said no to the screen; still(): the reader's device asks for less movement; taken(colour): do parts of the model have this colour; forAll() and forAllOpen():
   * review mode only, hand the look on to every reader, and is there anything to hand on
   */
  constructor(box, hooks) {
    this.box = box;
    this.hooks = hooks;
    this.fields = [];
    const head = el('div'), h = el('h2', null, 'Settings'), x = el('button', 'icon');
    head.id = 'setHead'; h.id = 'setTitle'; h.tabIndex = -1;
    x.type = 'button'; x.id = 'setClose'; x.setAttribute('aria-label', 'Close the settings'); x.title = 'Close (Esc)';
    x.append(icon('M6 6l12 12M18 6L6 18'));
    x.addEventListener('click', () => hooks.close());
    head.append(h, x);
    box.append(head, el('h3', null, 'Look'),
      this.words('theme', 'Page', [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Like my device']]),
      this.words('ground', '3D background', [['page', 'Like the page'], ['light', 'Light'], ['dark', 'Dark']]),
      this.colours('buttons', 'Buttons', BUTTON_COLOURS, true),
      this.colours('parts', 'New parts in a step', PART_COLOURS, false, (now) => (hooks.taken(now.parts) ? 'Some parts of this manual have this colour anyway: another one tells new from old better.' : '')),
      this.words('old', 'Parts that are there already', [['solid', 'As they are'], ['pale', 'Pale']]),
      this.words('text', 'Text size', [[1, 'Normal'], [1.15, 'Large'], [1.3, 'Larger']]),
      el('h3', null, 'Playing a step'),
      this.words('speed', 'Speed', [[0.5, '\u00bd \u00d7', 'Half speed'], [1, '1 \u00d7', 'Normal speed'], [1.5, '1\u00bd \u00d7', 'One and a half times as fast'], [2, '2 \u00d7', 'Twice as fast']],
        () => (hooks.still() ? 'Your device asks for less movement: steps do not play here, they are shown finished.' : '')),
      this.words('end', 'When a step has played', [['stop', 'Stop'], ['again', 'Play it again'], ['next', 'Go on']],
        (now) => (now.end === 'again' && hooks.still() ? 'Your device asks for less movement: nothing is played again.' : now.end !== 'next' ? '' : hooks.forAll ? 'Only for readers: in the review every step waits for you.' : 'After the time it takes to read the step. A new chapter waits for you.')),
      el('h3', null, 'At the bench'),
      this.toggle('awake', 'Keep the screen on', () => (hooks.refused() ? 'The browser did not allow it. A phone that saves battery says no.' : 'While this page is open and in front, up to an hour after your last touch.')));
    const end = el('div');
    end.id = 'setEnd';
    if (hooks.forAll) {
      this.all = el('button', null, 'Use this look for every reader');
      this.all.type = 'button'; this.all.id = 'setAll';
      this.all.addEventListener('click', () => { if (!isOff(this.all)) hooks.forAll(); });
      end.append(this.all, el('p', 'setSay', 'Page, colours, text size and speed become the manual\u2019s own. A reader can still choose something else.'));
    }
    this.back = el('button');                    // back to normal, and once more: the reader's own settings again
    this.back.type = 'button'; this.back.id = 'setReset';
    this.back.addEventListener('click', () => {
      if (isOff(this.back)) return;
      const own = hooks.own(), was = this.before;
      this.before = was ? null : own;
      hooks.take(was || {});
    });
    end.append(this.back, el('p', 'setSay', 'Your settings stay in this browser. Nothing is sent anywhere.'));
    box.append(end);
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { hooks.close(); e.preventDefault(); e.stopPropagation(); } });
  }

  /** note: a function of the settings that count -> a sentence under the choice, or '' */
  field(legend, inside, note = null) {
    const f = el('fieldset');
    f.append(el('legend', null, legend), inside);
    if (!note) return f;
    const p = el('p', 'setSay');
    p.setAttribute('role', 'status');
    this.fields.push((now) => { const t = note(now); write(p, t); p.classList.toggle('none', !t); });
    f.append(p);
    return f;
  }

  /** One of a few words. options: [value, word, what a screen reader says instead] */
  words(name, legend, options, note = null) {
    const row = el('div', 'setWords');
    for (const [value, word, said] of options) {
      const l = el('label'), i = el('input');
      i.type = 'radio'; i.name = 'set-' + name; i.value = String(value);
      if (said) i.setAttribute('aria-label', said);
      i.addEventListener('change', () => { if (i.checked) this.change(name, value); });
      this.fields.push((now) => { i.checked = now[name] === value; });
      l.append(i, el('span', null, word));
      row.append(l);
    }
    return this.field(legend, row, note);
  }

  /** One of a few colours; free: or any other. */
  colours(name, legend, options, free = false, note = null) {
    const row = el('div', 'setDots');
    const dot = (l, hex) => { l.style.setProperty('--dot', hex); l.style.setProperty('--dot-ink', inkOn(hex)); };
    for (const [word, hex] of options) {
      const l = el('label'), i = el('input');
      l.title = word;
      i.type = 'radio'; i.name = 'set-' + name; i.value = hex;
      i.setAttribute('aria-label', word);
      i.addEventListener('change', () => { if (i.checked) this.change(name, hex); });
      this.fields.push((now) => { i.checked = now[name] === hex; });
      dot(l, hex);
      l.append(i, icon('M5 12.5l4.5 4.5L19 7.5'));
      row.append(l);
    }
    if (!free) return this.field(legend, row, note);
    const l = el('label', 'own'), i = el('input'), t = el('span');
    i.type = 'color';
    i.setAttribute('aria-label', `${legend}: a colour of your own`);
    i.addEventListener('input', () => this.change(name, i.value));
    this.fields.push((now) => {
      const own = !options.some(([, hex]) => hex === now[name]);
      if (document.activeElement !== i || i.value !== now[name]) i.value = now[name];
      l.classList.toggle('none', !own);
      t.textContent = own ? now[name] : 'Other \u2026';
      if (own) dot(l, now[name]);
    });
    l.append(t, i);
    row.append(l);
    return this.field(legend, row);
  }

  /** On or off. Where it cannot be done, the reason stands in the place of the explanation (say). */
  toggle(name, word, say) {
    const l = el('label', 'setSwitch'), i = el('input'), p = el('span', 'setSay');
    i.type = 'checkbox'; i.setAttribute('role', 'switch');
    p.id = 'set-say-' + name;
    p.setAttribute('role', 'status');
    i.id = 'set-' + name;
    i.setAttribute('aria-describedby', p.id);
    i.addEventListener('click', (e) => { if (isOff(i)) e.preventDefault(); });
    i.addEventListener('change', () => this.change(name, i.checked));
    const w = el('span', null, word);
    w.id = 'set-word-' + name;
    i.setAttribute('aria-labelledby', w.id);
    l.append(w, i, p);
    this.fields.push((now) => {
      const why = this.hooks.why[name]();
      i.checked = !why && now[name];
      off(i, !!why);
      write(p, why || say());
    });
    return l;
  }

  change(name, value) { this.before = null; this.hooks.change(name, value); }

  /** Every control shows what counts now. */
  draw() {
    const now = this.hooks.now();
    for (const f of this.fields) f(now);
    const any = Object.keys(this.hooks.own()).length > 0;
    if (any) this.before = null;
    this.back.textContent = this.before ? 'Bring my settings back' : 'Back to normal';
    off(this.back, !any && !this.before);
    if (this.all) off(this.all, !this.hooks.forAllOpen());
  }
}
