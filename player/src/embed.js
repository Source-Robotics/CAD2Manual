// One step of the manual in another web page, and how a reader gets at it.
//   Embed   the page opened as ?embed=1#step=<id>, made for a frame (<iframe>) in a page of documentation: the 3D picture of that step
//           over a slim bar with its number, its title and the way into the manual
//   Share   "Share" under the text of a step: its address, or the code for such a frame
//
// A frame must not get in the way of the page around it. Until the reader clicks it, it is a still picture, and the mouse wheel and a
// finger that scrolls go on to that page. After a click the step plays and can be turned and zoomed; Escape, a click anywhere else, or
// scrolling it out of sight lets go again. The model is loaded only when the frame comes into view. Nothing is remembered in the
// browser, and the look is the manual's own (or ?theme=dark, ?theme=light); so is its language (or ?lang=de).
import { addressOf } from './about.js';
import { say } from './lang.js';
import { icon } from './settings.js';

const el = (tag, id, text) => { const e = document.createElement(tag); if (id) e.id = id; if (text != null) e.textContent = text; return e; };
const button = (id, text) => { const b = el('button', id, text); b.type = 'button'; return b; };

/** The address of a step for everybody: where the manual says that it is on the web, else where this page is. frame: for a frame. lang: the code of a translation, '' for none. */
export function stepAddress(doc, id, frame = false, lang = '') {
  const u = new URL(addressOf(doc) || location.href);
  for (const k of ['embed', 'theme', 'review', 'auto', 'capture', 'ui', 'ss', 'lang']) u.searchParams.delete(k);
  if (frame) u.searchParams.set('embed', '1');
  if (lang) u.searchParams.set('lang', lang);
  u.hash = id ? 'step=' + encodeURIComponent(id) : '';
  return u.href;
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** The code that shows a step in another web page. name: what a screen reader says of the frame. */
export const frameCode = (doc, id, name, lang = '') => `<iframe src="${esc(stepAddress(doc, id, true, lang))}" title="${esc(name)}" loading="lazy" allow="fullscreen" style="width: 100%; aspect-ratio: 4 / 3; border: 0"></iframe>`;

export class Embed {
  /**
   * hooks: step() the step that the address names: { id, number, title, warns, open } (open: nobody has checked it yet), or null when the manual has none
   * like that; play() from its start; hold(on) the picture can be turned, or not; doc; lang: the code of the translation it is in, '' for none; canvas
   */
  constructor(hooks) {
    this.hooks = hooks;
    this.on = false;                           // the reader has clicked: it can be turned
    this.can = false;                          // the model is there
    this.seen = false;
    const stage = document.querySelector('#stage'), bar = el('section', 'embedBar');
    this.start = button('embedStart');
    this.start.append(icon('M8 5l11 7-11 7z'), el('span', '', say('Show this step')));
    this.done = button('embedDone', say('Done'));
    this.done.title = say('Let go of the picture (Esc)');
    this.none = el('p', 'embedNone');
    this.what = el('p', 'embedWhat');
    this.open = el('span', 'embedOpen', say('proposed, not checked yet'));
    this.again = button('embedAgain');
    this.again.append(icon('M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5'), el('span', '', say('Replay')));
    this.again.setAttribute('aria-label', say('Replay this step'));
    this.warn = el('a', 'embedWarn', say('Read the warning in the manual'));
    this.link = el('a', 'embedLink', say('Open the manual'));
    for (const a of [this.warn, this.link]) { a.target = '_blank'; a.rel = 'noopener'; }
    this.start.hidden = this.done.hidden = this.none.hidden = true;
    bar.setAttribute('aria-label', say('This step'));
    bar.append(this.warn, this.what, this.again, this.link);
    stage.append(this.start, this.done, this.none);
    stage.after(bar);
    for (const b of [this.start, this.again]) b.addEventListener('click', () => this.take());
    hooks.canvas.addEventListener('click', () => { if (!this.on) this.take(); });
    this.done.addEventListener('click', () => this.let(true));
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.on) { this.let(true); e.preventDefault(); } });
    window.addEventListener('blur', () => this.let());
    // a browser keeps only so many 3D pictures: on a page with many frames the older ones go blank, also when they are in sight. Then the
    // copy behind it is seen, and the step is loaded anew when the reader wants it
    this.copy = el('canvas', 'embedCopy');
    this.copy.setAttribute('aria-hidden', 'true');
    stage.prepend(this.copy);
    hooks.canvas.addEventListener('webglcontextlost', () => { this.lost = true; this.let(); document.documentElement.classList.add('lost'); });
    this.view = new Promise((come) => {
      if (!('IntersectionObserver' in window)) { come(); return; }
      new IntersectionObserver((l) => {
        this.seen = l[l.length - 1].isIntersecting;
        if (this.seen) come(); else this.let();
      }).observe(stage);
    });
    hooks.canvas.tabIndex = -1;                // nothing can be done with it yet
    this.tell();
  }

  /** What stands in the bar. -> is there such a step? */
  tell() {
    const { doc, step, lang } = this.hooks, s = step(), name = !s ? '' : s.title ? say('Step {n}: {title}', { n: s.number, title: s.title }) : say('Step {n}', { n: s.number });
    this.what.replaceChildren(...(s ? [el('span', '', name), ...(s.open ? [' ', this.open] : [])] : [typeof doc.title === 'string' ? doc.title : '']));
    this.what.title = name;
    this.link.href = stepAddress(doc, s ? s.id : '', false, lang);
    this.warn.href = this.link.href;
    this.warn.hidden = !(s && s.warns);
    this.again.hidden = !s;
    this.none.hidden = !!s;
    this.none.textContent = s ? '' : /(^#|&)step=./.test(location.hash) ? say('This step is not in the manual any more.') : say('The address of this frame does not name a step.');
    document.querySelector('#loading').hidden = !s || this.can;
    if (s) this.hooks.canvas.setAttribute('aria-label', say('3D view of step {n}: {title}', { n: s.number, title: s.title }));
    return !!s;
  }

  /** The model is there and the step is drawn. shows: 'step', 'photo' (nothing in it to play or to turn) or '' (it is only words) */
  ready(shows) {
    const still = shows !== 'step';
    this.can = !still;
    this.none.hidden = !!shows;
    if (!shows) this.none.textContent = say('There is no picture of this step. Open the manual to read it.');
    this.start.hidden = still;
    this.again.hidden = still;
  }

  /** The picture has just been drawn, and nothing in it moves. */
  drawn() {
    const { canvas } = this.hooks, { copy } = this, gl = canvas.getContext('webgl2');
    if (!gl || gl.isContextLost()) return;
    if (copy.width !== canvas.width || copy.height !== canvas.height) Object.assign(copy, { width: canvas.width, height: canvas.height });
    copy.getContext('2d').drawImage(canvas, 0, 0);
    if (history.state && history.state.take) { history.replaceState(null, ''); this.take(); }      // loaded anew for a reader who has clicked already
  }

  /** The reader takes the picture: the step plays, and the mouse and the fingers are for it. */
  take() {
    if (!this.can) return;
    if (this.lost) { history.replaceState({ take: true }, ''); location.reload(); return; }
    const from = document.activeElement;
    if (!this.on) {
      this.on = true;
      this.hooks.hold(true);
      this.start.hidden = true;
      this.done.hidden = false;
      document.documentElement.classList.add('held');
      this.hooks.canvas.tabIndex = 0;
    }
    if (from !== this.again) this.hooks.canvas.focus({ preventScroll: true });      // so that the frame notices a click anywhere else
    this.hooks.play();
  }

  /** And lets go. A step that is playing plays on; what the reader has turned stays as it is. back: the keyboard goes back to the button */
  let(back = false) {
    if (!this.on) return;
    this.on = false;
    this.hooks.hold(false);
    this.done.hidden = true;
    this.start.hidden = false;
    this.start.classList.add('low');           // no longer in the middle: it would cover what the reader has just turned to. Nor in the place of "Done": a double click there would take the picture again
    document.documentElement.classList.remove('held');
    this.hooks.canvas.tabIndex = -1;
    if (back) this.start.focus({ preventScroll: true });
  }
}

export class Share {
  /** box: the place under the step. hooks: step() -> { id, name } of the step on the screen; doc(); lang() the code of the translation that is read, '' for none; opened(close), closed(): the back button of a phone closes it too */
  constructor(box, hooks) {
    this.hooks = hooks;
    this.box = box;
    this.button = button('shareBtn');
    this.button.setAttribute('aria-expanded', 'false');
    this.button.setAttribute('aria-controls', 'shareBox');
    this.more = el('div', 'shareBox');
    this.link = button('shareLink');
    this.code = button('shareCode');
    this.said = el('p', 'shareSay');
    this.said.setAttribute('role', 'status');
    this.text = el('textarea', 'shareText');
    this.text.readOnly = true;
    this.text.rows = 3;
    this.words();
    this.more.append(this.link, this.code, this.said, this.text);
    box.append(this.button, this.more);
    box.hidden = false;
    this.button.addEventListener('click', () => this.open(this.more.hidden));
    this.link.addEventListener('click', () => this.copy(stepAddress(hooks.doc(), hooks.step().id, false, hooks.lang()), say('The link is copied.')));
    this.code.addEventListener('click', () => this.copy(frameCode(hooks.doc(), hooks.step().id, hooks.step().name, hooks.lang()), say('The code is copied.')));
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.more.hidden && !e.defaultPrevented) { this.open(false); e.preventDefault(); } });
    this.clear();
    this.more.hidden = true;
  }

  /** What stands on it, in the language of now. */
  words() {
    this.button.textContent = say('Share');
    this.link.textContent = say('Copy the link');
    this.code.textContent = say('Copy the code for a web page');
    this.text.setAttribute('aria-label', say('The text to copy'));
  }

  clear() { this.said.textContent = ''; this.text.hidden = true; }

  open(on, focus = true) {
    if (on !== this.more.hidden) return;
    this.more.hidden = !on;
    this.box.classList.toggle('open', on);
    this.button.setAttribute('aria-expanded', String(on));
    this.clear();
    if (on) { this.hooks.opened(() => this.open(false)); this.box.scrollIntoView({ block: 'nearest' }); } else { this.hooks.closed(); if (focus) this.button.focus({ preventScroll: true }); }
  }

  get isOpen() { return !this.more.hidden; }

  /** Another step is on the screen: what was said about the one before is over. */
  step() { this.open(false, false); }

  async copy(text, done) {
    this.clear();
    try {
      await navigator.clipboard.writeText(text);
      this.said.textContent = done;
    } catch {                                  // not allowed, or a page without https
      this.said.textContent = say('This browser does not let the page copy. The text is marked: copy it yourself.');
      this.text.value = text;
      this.text.hidden = false;
      this.text.focus({ preventScroll: true });
      this.text.select();
    }
    this.box.scrollIntoView({ block: 'nearest' });
  }
}
