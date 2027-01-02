// Where a part comes from ("sources" in the steps file, see about.js): a row of a parts list whose part has links gets a small
// button at its end. One link is the button itself; several stand on a small card beside the row. The card of a part that was
// tapped in the picture lists the same links (linkList). Every link opens in a tab of its own: the manual stays open.
import { say } from './lang.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const AWAY = 'M10 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5V14M14 5h5v5M19 5l-8 8';      // an arrow out of a box: it leads to another page
function icon() {
  const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', AWAY);
  s.append(p);
  return s;
}

function link(x, cls, text) {
  const a = el('a', cls, text);
  a.href = x.url; a.target = '_blank'; a.rel = 'noopener';
  return a;
}

/** links: what linksOf() and sourcesOf() give. -> the items of a list */
export const linkList = (links) => links.map((x) => { const li = el('li'), a = link(x, null, x.text); a.title = x.address; li.append(a); return li; });

const GAP = 6, EDGE = 8;      // px: between the button and its card, and between the card and the edge of the window

export class SourceCard {
  /** box: the card in index.html. hooks: opened(close) and closed(): the card gets an entry in the history of its own, so that the back button closes it */
  constructor(box, hooks) {
    this.box = box;
    this.hooks = hooks;
    this.by = null;                              // the button it was opened with: it gets the focus back
    this.top = 0;                                // where that button was then
    box.querySelector('.icon').addEventListener('click', () => this.close());
    // a press anywhere else closes it; so does whatever moves the row away from under it
    window.addEventListener('pointerdown', (e) => { if (this.open && !box.contains(e.target) && !this.by.contains(e.target)) this.close(false); }, true);
    window.addEventListener('scroll', () => { if (this.open && Math.abs(this.by.getBoundingClientRect().top - this.top) > 4) this.close(false); }, { capture: true, passive: true });
    window.addEventListener('resize', () => this.close(false));
  }

  get open() { return !this.box.hidden; }

  /** The small button for the end of a row. A press on it is for the button alone: the row under it is not ticked and opens no menu. */
  button(name, links) {
    const one = links.length === 1 ? links[0] : null, b = one ? link(one, 'get') : el('button', 'get');
    b.append(icon());
    b.title = one ? say('Where to get it: {where}', { where: one.text }) : say('Where to get it');
    b.setAttribute('aria-label', one ? say('Where to get {name}: {where}', { name, where: one.text }) : say('Where to get {name}', { name }));
    if (!one) {
      b.type = 'button';
      b.setAttribute('aria-haspopup', 'dialog');
      b.setAttribute('aria-expanded', 'false');
    }
    b.addEventListener('click', (e) => { e.stopPropagation(); if (!one) { if (this.open && this.by === b) this.close(); else this.show(b, name, links); } });
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    return b;
  }

  show(by, name, links) {
    this.close(false);
    const { box } = this;
    this.by = by;
    by.setAttribute('aria-expanded', 'true');
    box.querySelector('strong').textContent = name;
    box.querySelector('ul').replaceChildren(...linkList(links));
    box.hidden = false;
    // under the button, or over it where there is more room; never over the edge of the window
    const r = by.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, under = r.bottom + GAP;
    const top = under + h <= innerHeight - EDGE ? under : r.top - GAP - h;
    this.top = r.top;
    box.style.left = Math.max(EDGE, Math.min(r.right - w, innerWidth - w - EDGE)) + 'px';
    box.style.top = Math.max(EDGE, Math.min(top, innerHeight - h - EDGE)) + 'px';
    this.hooks.opened(() => this.close());
    box.querySelector('ul a').focus({ preventScroll: true });
  }

  close(focus = true) {
    if (!this.open) return;
    const { by } = this;
    this.box.hidden = true;
    this.by = null;
    by.setAttribute('aria-expanded', 'false');
    this.hooks.closed();
    if (focus && by.isConnected) by.focus({ preventScroll: true });
  }

  /** A key while the card is open. -> was it for the card? A letter opens something else of the page: the card does not lie over that. */
  key(e) {
    if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) { this.close(); return false; }
    if (e.key === 'Escape') this.close(); else if (e.key !== 'Tab' || !goRound(this.box, e)) return false;
    e.preventDefault();
    return true;
  }
}

/** Tab stays in a box that lies over the page: from the last thing in it to the first, and back. -> did this press go round? */
export function goRound(box, e) {
  const all = [...box.querySelectorAll('a[href], button')].filter((x) => x.offsetParent !== null), at = all.indexOf(document.activeElement);
  const to = e.shiftKey ? (at <= 0 ? all.length - 1 : -1) : at < 0 || at === all.length - 1 ? 0 : -1;
  if (to < 0) return false;
  all[to].focus();
  return true;
}
