// Quick editing in review mode, what the hands do: drag a step or a chapter in the contents, the menu of a part, and the
// box "Write a remark". Nothing here changes the steps file: every change goes to main.js through the functions in `h`
// (h.edit takes the edits of edit.js), so undo, saving and the checks are in one place.
import { partsList } from './plan.js';
import { waysFor } from './edit.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const HARDWARE = new Set(['fastener', 'insert', 'nut', 'washer']);

// ------------------------------------------------------------------ drag in the contents
const DRAG_FROM = 6;             // px: a press that moves less is a click
const EDGE = 44, SPEED = 14;     // near the top and the bottom of the list it scrolls by itself, this many px per frame
const BESIDE = 60;               // this many px beside the list it is let go for nothing: the way to change one's mind with the mouse

/**
 * Steps and chapters of the contents list can be dragged: with the mouse anywhere on the row, with a finger by its handle
 * (.grip). A line shows where it would go; the tag beside the pointer says which place that is and in which chapter.
 * Escape, or dropping it where it was or beside the list, changes nothing. While a chapter is dragged only the chapter names are shown.
 */
export function dragInContents(toc, h) {
  let d = null;
  const tag = $('#dragTag'), line = $('#dropLine');

  const begin = (e) => {
    d.on = true;
    toc.classList.add('dragging');
    d.row.classList.add('lifted');
    if (d.kind === 'chapter') {                          // fold the list up under the pointer
      const was = d.row.getBoundingClientRect().top;
      toc.classList.add('folded');
      toc.scrollTop += d.row.getBoundingClientRect().top - was;
    }
    tag.replaceChildren(el('b', null, d.name), el('span'));
    tag.hidden = line.hidden = false;
    toc.append(line);
    move(e);
    const tick = () => { if (!d || !d.on) return; const r = toc.getBoundingClientRect(); const by = line.hidden ? 0 : d.y < r.top + EDGE ? -SPEED : d.y > r.bottom - EDGE ? SPEED : 0; if (by) { toc.scrollTop += by; aim(); } requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };

  /** Where it would go: { ref, side, y } from the rows of the list; y is where the line is drawn, in the list's own pixels. */
  const aim = () => {
    const box = toc.getBoundingClientRect();
    line.hidden = d.x < box.left - BESIDE || d.x > box.right + BESIDE;
    if (line.hidden) { d.at = null; tag.lastChild.textContent = 'stays where it is'; return; }
    let at = null;
    if (d.kind === 'step') {
      let prev = null;
      for (const row of toc.querySelectorAll('li[data-step], h3')) {
        const r = row.getBoundingClientRect();
        if (row.tagName === 'H3') { if (d.y < r.top + r.height / 2 && prev) { at = { row: prev, side: 'after' }; break; } prev = null; continue; }
        if (d.y < r.top + r.height / 2) { at = { row, side: 'before' }; break; }
        prev = row;
        if (d.y < r.bottom) { at = { row, side: 'after' }; break; }
      }
      if (!at) { const all = toc.querySelectorAll('li[data-step]'); at = { row: all[all.length - 1], side: 'after' }; }
      at.ref = at.row.dataset.step;
    } else {
      const heads = [...toc.querySelectorAll('h3[data-chapter]')];
      const row = heads.find((x) => { const r = x.getBoundingClientRect(); return d.y < r.top + r.height / 2; });
      at = row ? { row, side: 'before' } : { row: heads[heads.length - 1], side: 'after' };
      at.ref = at.row.dataset.chapter;
    }
    const r = at.row.getBoundingClientRect();
    line.style.top = (at.side === 'before' ? r.top : r.bottom) - box.top + toc.scrollTop - 1 + 'px';
    d.at = at;
    tag.lastChild.textContent = h.whereTo(d.kind, d.id, at.side, at.ref);
  };

  const move = (e) => {
    d.x = e.clientX;
    d.y = e.clientY;
    tag.style.transform = `translate(${Math.min(e.clientX + 14, window.innerWidth - tag.offsetWidth - 8)}px, ${Math.min(e.clientY + 12, window.innerHeight - tag.offsetHeight - 8)}px)`;
    aim();
  };

  const end = (drop) => {
    if (!d) return;
    const was = d;
    d = null;
    if (!was.on) return;
    toc.classList.remove('dragging', 'folded');
    was.row.classList.remove('lifted');
    tag.hidden = line.hidden = true;
    if (was.kind === 'chapter') was.row.scrollIntoView({ block: 'nearest' });
    // the click that ends a drag is not a click on the row
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 60);
    if (drop && was.at && was.at.ref !== was.id) h.drop(was.kind, was.id, was.at.side, was.at.ref);
    if (was.kind === 'chapter') { const now = [...toc.querySelectorAll('h3[data-chapter]')].find((x) => x.dataset.chapter === was.id); if (now) now.scrollIntoView({ block: 'nearest' }); }      // where it is now
  };

  toc.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.grip');
    if (e.button !== 0 || d || (e.pointerType !== 'mouse' && !grip)) return;       // a finger on the row scrolls the list
    const li = e.target.closest('li[data-step]'), h3 = e.target.closest('h3[data-chapter]');
    if (!li && !h3) return;
    d = li ? { kind: 'step', id: li.dataset.step, row: li, name: li.querySelector('.t').textContent } : { kind: 'chapter', id: h3.dataset.chapter, row: h3, name: h3.dataset.title };
    Object.assign(d, { x0: e.clientX, y0: e.clientY, y: e.clientY, on: false, pointer: e.pointerId });
  });
  toc.addEventListener('dragstart', (e) => e.preventDefault());
  window.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.pointer) return;
    if (!d.on) { if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_FROM) return; begin(e); } else move(e);
    e.preventDefault();
  });
  window.addEventListener('pointerup', (e) => { if (d && e.pointerId === d.pointer) end(true); });
  window.addEventListener('pointercancel', (e) => { if (d && e.pointerId === d.pointer) end(false); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && d && d.on) { e.preventDefault(); e.stopImmediatePropagation(); end(false); } }, true);
}

// ------------------------------------------------------------------ the menu of a part
/**
 * Click a part in the picture or in the parts list: where it goes on, and from where it comes in. Screws are moved
 * together (all of the kind in this step) unless "Only this one" is chosen, or "The 4 on this side" when the equal parts
 * of the step lie in groups (see sideOf); what a step mounts as one piece stays one piece.
 */
export class PartMenu {
  constructor(h) {
    this.h = h;
    this.box = $('#partMenu');
    this.now = null;             // { unit, row, step, ways, way }: what the menu is about
    $('#pmClose').addEventListener('click', () => this.close());
    const scope = (one, onSide) => { Object.assign(this.now, { one, onSide }); this.newWays(); this.show(); };      // other parts: other ways in to choose from
    $('#pmAll').addEventListener('click', () => scope(false, false));
    $('#pmSide').addEventListener('click', () => scope(false, true));
    $('#pmOne').addEventListener('click', () => scope(true, false));
    $('#pmBefore').addEventListener('click', () => this.moveTo(this.h.cur() - 1));
    $('#pmAfter').addEventListener('click', () => this.moveTo(this.h.cur() + 1));
    $('#pmOwn').addEventListener('click', () => this.ownStep());
    const to = () => { const n = parseInt($('#pmNo').value, 10); if (Number.isFinite(n)) this.moveTo(n - 1); };
    $('#pmTo').addEventListener('click', to);
    $('#pmNo').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); to(); } });
    $('#pmFlip').addEventListener('click', () => this.way({ flip: true }));
    $('#pmTurn').addEventListener('click', () => this.turn());
    $('#pmAppear').addEventListener('click', () => this.way({ appear: true }));
    $('#pmFar').addEventListener('change', () => { const n = parseFloat($('#pmFar').value); if (Number.isFinite(n)) this.way({ distance: n }); });
    $('#pmGo').addEventListener('click', () => { const i = this.now.first; this.close(); this.h.go(i); });
    $('#pmHere').addEventListener('click', () => { const n = this.now; const units = this.units(); this.close(); this.h.edit({ do: 'parts', units, from: this.h.steps()[n.first].id, to: this.h.steps()[this.h.cur()].id }); });
    $('#pmTell').addEventListener('click', () => { const n = this.now; const units = this.units(); this.close(); this.h.tell(units, n.name + (n.one || units.length === 1 ? '' : ` (${units.length})`)); });
    // a press anywhere else closes it; on another part the picture opens it again
    window.addEventListener('pointerdown', (e) => { if (!this.box.hidden && !this.box.contains(e.target)) this.close(); }, true);
  }

  get open() { return !this.box.hidden; }

  /** Open for a unit of the picture (its index), or for a row of the parts list. at: { x, y } on the page, or the row's box. */
  about({ unit = null, row = null, at }) {
    const plan = this.h.plan(), i = this.h.cur(), U = plan.units;
    if (unit !== null && plan.goneAt[unit] >= 0) return;                     // put in only to be taken out again: its rule says where, not the page
    if (!row && unit !== null) row = partsList(plan, i).find((r) => r.units.includes(unit)) || null;
    if (row && (row.out || row.units.some((ui) => plan.goneAt[ui] >= 0)) && !row.sub) return;
    const n = { unit, row, step: this.h.steps()[i].id, first: null, one: false, onSide: false, side: null, at };
    if (row && !row.sub) n.one = unit !== null && row.units.length > 1 && !HARDWARE.has(row.kind);
    if (row && !row.sub && unit !== null) n.side = sideOf(plan, i, row.units, unit);
    if (!row) n.first = plan.firstStep[unit];                                // it was put on in an earlier step
    else if (row.sub && unit !== null) n.first = plan.firstStep[unit];       // it is part of what is mounted here
    if (!row && !(n.first >= 0)) return;
    if (!row) {
      const same = plan.steps[n.first].own.filter((ui) => U[ui].file === U[unit].file);
      n.same = HARDWARE.has(U[unit].kind) ? same : [unit];
    }
    this.now = n;
    this.newWays();
    this.show();
  }

  /** Unit ids the buttons act on. */
  units() {
    const n = this.now, U = this.h.plan().units;
    if (!n.row) return n.same.map((ui) => U[ui].id);
    return (n.one && !n.row.sub ? [n.unit !== null ? n.unit : n.row.units[0]] : n.onSide && n.side ? n.side : n.row.units).map((ui) => U[ui].id);
  }

  entry() {
    const id = this.units()[0];
    return (this.h.steps()[this.h.cur()].parts || []).find((p) => p.units.includes(id)) || null;
  }

  newWays() {
    const e = this.now.row ? this.entry() : null;
    this.now.ways = e ? waysFor(this.h.model, this.units(), e.motion === 'appear' ? null : e.from) : [];
    this.now.way = 0;
  }

  show() {
    const h = this.h, n = this.now, S = h.steps(), i = h.cur(), U = h.plan().units;
    const units = this.units();
    const name = n.row ? h.rowName(n.row) : h.shownAs(U[n.unit].file, U[n.unit].kind);
    n.name = name.name;
    $('#pmPic').src = h.picture(n.row && n.row.sub ? n.row.units : n.onSide && n.side ? n.side : [n.unit !== null ? n.unit : n.row.units[0]]);      // the side: all of them, so that it is seen which
    $('#pmName').textContent = name.name;
    const count = n.row && !n.row.sub ? n.row.units.length : 1;
    $('#pmKind').textContent = n.row && n.row.sub ? name.line : [name.kind, units.length === 1 ? units[0] : units.length < count ? `${units.length} of the ${count} in this step` : `${units.length} in this step`].filter(Boolean).join(' \u00b7 ');
    $('#pmScope').hidden = !(n.row && !n.row.sub && count > 1);
    $('#pmAll').textContent = `All ${count}`;
    $('#pmAll').setAttribute('aria-pressed', String(!n.one && !n.onSide));
    $('#pmSide').hidden = !n.side;
    if (n.side) $('#pmSide').textContent = `The ${n.side.length} on this side`;
    $('#pmSide').setAttribute('aria-pressed', String(n.onSide));
    $('#pmOne').setAttribute('aria-pressed', String(n.one));
    // a part that is not put on in this step
    const other = n.first !== null && n.first >= 0;
    $('#pmWhere').hidden = !other;
    if (other) {
      $('#pmWhereText').textContent = n.row ? `${h.shownAs(U[n.unit].file, U[n.unit].kind).name} is part of it. It is put on in step ${n.first + 1}, "${S[n.first].title || S[n.first].id}".`
        : `Put on in step ${n.first + 1}, "${S[n.first].title || S[n.first].id}".`;
      $('#pmGo').textContent = `Go to step ${n.first + 1}`;
      $('#pmHere').hidden = !!n.row;
      $('#pmHere').textContent = n.same && n.same.length > 1 ? `Put all ${n.same.length} on in this step` : 'Put it on in this step';
    }
    $('#pmMove').hidden = !n.row;
    $('#pmWay').hidden = !n.row;
    if (n.row) {
      const label = (id, j, word) => { const b = $(id); b.disabled = !S[j]; b.textContent = S[j] ? `Step ${j + 1}, ${word}` : `No step ${word}`; b.title = S[j] ? `Into step ${j + 1}, "${S[j].title || ''}"` : ''; };
      label('#pmBefore', i - 1, 'before');
      label('#pmAfter', i + 1, 'after');
      const all = units.length === h.plan().steps[i].own.length;
      $('#pmOwn').disabled = all;
      $('#pmOwn').title = all ? 'These are all the parts of this step: it is a step of its own already' : 'A new step directly after this one';
      if (document.activeElement !== $('#pmNo')) $('#pmNo').value = '';
      $('#pmNo').max = String(S.length);
      const e = this.entry(), far = e && e.motion !== 'appear' ? Math.hypot(...e.from) : 0;
      $('#pmNow').textContent = far > 0.01 ? `${h.fromWhere(e.from)}, ${Math.round(far)} mm away` : 'just appears in place';
      $('#pmFlip').disabled = !(far > 0.01);
      $('#pmAppear').disabled = !(far > 0.01);
      $('#pmTurn').textContent = n.ways.length > 2 ? `Another way (${n.way + 1} of ${n.ways.length})` : 'Another way';
      $('#pmTurn').disabled = n.ways.length < 2;
      $('#pmFar').disabled = !(far > 0.01);
      if (document.activeElement !== $('#pmFar')) $('#pmFar').value = far > 0.01 ? String(Math.round(far)) : '';
    }
    $('#pmTell').hidden = !h.canTell();
    this.box.hidden = false;
    this.place();
  }

  /** At the place that was clicked, and always whole on the screen. */
  place() {
    const { at } = this.now, w = this.box.offsetWidth, t = this.box.offsetHeight, W = window.innerWidth, H = window.innerHeight;
    const row = at.left !== undefined;                     // a row of the list: under it, so that the picture stays free
    const x = row ? at.left + (at.right - at.left - w) / 2 : at.x + 16 + w <= W - 8 ? at.x + 16 : at.x - 16 - w;
    const y = row ? at.bottom + 6 : at.y - 40;
    this.box.style.left = Math.max(8, Math.min(W - w - 8, x)) + 'px';
    this.box.style.top = Math.max(8, Math.min(H - t - 8, y)) + 'px';
  }

  close() { this.box.hidden = true; this.now = null; }

  moveTo(j) {
    const S = this.h.steps();
    const units = this.units();
    if (!S[j]) { this.h.notice(`There is no step ${j + 1}: the manual has ${S.length} steps.`, { bad: true }); return; }
    const from = S[this.h.cur()].id;
    this.close();
    this.h.edit({ do: 'parts', units, from, to: S[j].id });
  }

  ownStep() {
    const units = this.units(), from = this.h.steps()[this.h.cur()].id;
    this.close();
    this.h.edit({ do: 'parts', units, from, new: 'after' }, { show: true });
  }

  /** Another way in. The menu stays open, so that the ways can be tried one after another; the step plays again each time. */
  way(how) {
    const units = this.units(), n = this.now;
    const r = this.h.edit({ do: 'way', step: n.step, units, ...how }, { replay: true });
    if (!r) return;
    if (how.flip && n.ways.length > 1) n.way ^= 1;
    n.row = partsList(this.h.plan(), this.h.cur()).find((x) => x.units.includes(this.h.plan().byId.get(units[0]).index)) || n.row;
    this.show();
  }

  turn() {
    const n = this.now;
    const next = (n.way + 1) % n.ways.length;
    const e = this.entry(), far = e && e.motion !== 'appear' ? Math.hypot(...e.from) : 0;
    this.way({ axis: n.ways[next], ...(far > 0.01 ? { distance: Math.round(far) } : {}) });
    if (this.now) { n.way = next; this.show(); }
  }
}

/**
 * Of the equal parts of a step (units: their indexes), those on the side of one of them, for "The 4 on this side":
 *   - those that come in with it, when the others come in another way (screws from the left and screws from the right);
 *   - else those that lie with it, when the parts lie in groups that are clearly apart: the parts are linked up closest
 *     first (a minimum spanning tree), and the links that are at least twice as long as the next shorter one are cut.
 *     Four screws in a square or eight on a circle have no such side.
 * -> unit indexes (two at least, and not all of them), or null.
 */
export function sideOf(plan, i, units, unit) {
  const n = units.length;
  const side = (list) => (list.includes(unit) && list.length >= 2 && list.length < n ? list : null);
  const entry = plan.steps[i].entries.find((e) => e.units.includes(unit));
  const way = entry ? side(units.filter((u) => entry.units.includes(u))) : null;
  if (way) return way;
  const C = units.map((u) => plan.units[u].centre);
  if (n < 3 || C.some((c) => !c)) return null;
  const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const near = units.map((_, k) => ({ d: far(C[0], C[k]), from: 0 })), done = new Set([0]), links = [];
  while (done.size < n) {
    let k = -1;
    for (let j = 0; j < n; j++) if (!done.has(j) && (k < 0 || near[j].d < near[k].d)) k = j;
    links.push({ a: near[k].from, b: k, d: near[k].d });
    done.add(k);
    for (let j = 0; j < n; j++) if (!done.has(j) && far(C[k], C[j]) < near[j].d) near[j] = { d: far(C[k], C[j]), from: k };
  }
  const long = links.map((l) => l.d).sort((a, b) => a - b);
  let cut = Infinity;
  for (let k = long.length - 1; k > 0 && cut === Infinity; k--) if (long[k] >= 2 * Math.max(long[k - 1], 0.5)) cut = long[k];
  if (cut === Infinity) return null;
  const group = units.map((_, k) => k);
  const top = (k) => { while (group[k] !== k) k = group[k]; return k; };
  for (const l of links) if (l.d < cut) group[top(l.a)] = top(l.b);
  const mine = top(units.indexOf(unit));
  return side(units.filter((_, k) => top(k) === mine));
}

// ------------------------------------------------------------------ remarks
/**
 * Remarks in plain words on a step (or a part of it), for whoever works on the manual next: a person or a program. They are kept in
 * review/remarks.json with the step's id, number, title and parts, so that they are found again when the numbers change.
 */
export class Remarks {
  constructor(h) {
    this.h = h;
    this.doc = null;
    // What is written and not kept yet: { step, parts, text, about }. It belongs to the step it was begun on: it waits there
    // when the owner looks at another step, and it is still there when the page is loaded again. about: { units, name }, a part.
    this.drafts = [];
    try { this.drafts = JSON.parse(h.remember('drafts')) || []; } catch { /* nothing readable is kept */ }
    const text = $('#rkText');
    $('#rkSend').addEventListener('click', () => this.send());
    text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.send(); } });
    text.addEventListener('input', () => { this.write({ text: text.value }); $('#rkSend').disabled = !text.value.trim(); });
    $('#rkPartOff').addEventListener('click', () => { this.write({ about: null }); this.render(); });
  }

  get list() { return (this.doc && Array.isArray(this.doc.remarks) ? this.doc.remarks : []).filter((r) => r && r.text); }

  /** Take a newer file. -> the remarks that were answered since the last one, for a notice. */
  take(doc) {
    const was = new Map(this.list.map((r) => [r.id, r.answer || '']));
    const first = this.doc === null;
    this.doc = doc;
    return first ? [] : this.list.filter((r) => r.answer && was.has(r.id) && was.get(r.id) !== r.answer);
  }

  /** The step a remark belongs to now: by its id, else the step that has most of its parts. -1: none. */
  home(r) {
    const S = this.h.steps();
    const i = S.findIndex((s) => s.id === r.step);
    if (i >= 0 || !r.step || !(r.parts || []).length) return i;
    const plan = this.h.plan(), n = new Map();
    for (const u of r.parts) { const x = plan.byId.get(u); const j = x ? plan.firstStep[x.index] : -1; if (j >= 0) n.set(j, (n.get(j) || 0) + 1); }
    const best = [...n].sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : -1;
  }

  /** Step id -> how many open remarks it has: for the contents. */
  openPerStep() {
    const S = this.h.steps(), out = new Map();
    for (const r of this.list) if (r.state !== 'done') { const i = this.home(r); if (i >= 0) out.set(S[i].id, (out.get(S[i].id) || 0) + 1); }
    return out;
  }

  /** The remark that is being written on the step on screen, or null. */
  draft() { const i = this.h.cur(); return this.drafts.find((x) => this.home(x) === i) || null; }

  write(what) {
    const s = this.h.steps()[this.h.cur()], was = this.draft();
    const now = { step: s.id, parts: (s.parts || []).flatMap((p) => p.units), text: '', about: null, ...(was || {}), ...what };
    this.drafts = [...this.drafts.filter((x) => x !== was), ...(now.text || now.about ? [now] : [])];
    this.h.remember('drafts', this.drafts.length ? JSON.stringify(this.drafts) : null);
  }

  /** Start a remark about a part: from the menu of the part. */
  tell(units, name) {
    this.h.showPanel();
    this.write({ about: { units, name } });
    this.render();
    $('#rkBox').scrollIntoView({ block: 'center' });
    $('#rkText').focus();
  }

  async send() {
    const box = $('#rkText'), text = box.value.trim();
    if (!text) return;
    const i = this.h.cur(), s = this.h.steps()[i], was = this.draft(), a = was && was.about;
    const ok = await this.change({
      do: 'add', text, step: s.id, number: i + 1, title: s.title || '', parts: a ? a.units : (s.parts || []).flatMap((p) => p.units), part: a ? a.units[0] : null, part_name: a ? a.name : '',
    });
    if (!ok) return;
    this.drafts = this.drafts.filter((x) => !was || x.step !== was.step);
    this.h.remember('drafts', this.drafts.length ? JSON.stringify(this.drafts) : null);
    this.render();
  }

  async change(op) {
    try { this.take((await this.h.send(op)).doc); } catch (e) { this.h.notice(`Your remark was not saved: ${e.message || e}`, { bad: true }); return false; }
    this.h.changed();
    return true;
  }

  row(r) {
    const li = el('li', r.state === 'done' ? 'done' : 'open');
    const top = el('div', 'rkTop');
    top.append(el('span', 'rkState', r.state === 'done' ? 'done' : 'open'));
    if (r.part) top.append(el('span', 'rkPart', 'about ' + (r.part_name || r.part)));
    li.append(top, el('p', null, r.text));
    if (r.answer) li.append(el('p', 'rkAnswer', r.answer));
    const row = el('div', 'rkRow');
    const b = (word, op) => { const x = el('button', 'link', word); x.type = 'button'; x.addEventListener('click', () => this.change({ id: r.id, ...op })); row.append(x); };
    b(r.state === 'done' ? 'Open again' : 'Done', { do: 'state', state: r.state === 'done' ? 'open' : 'done' });
    b('Remove', { do: 'remove' });
    li.append(row);
    return li;
  }

  render() {
    $('#rkBox').hidden = !this.h.canTell();
    if (!this.h.canTell()) return;
    const i = this.h.cur();
    const now = this.draft(), about = now && now.about, box = $('#rkText'), words = now ? now.text : '';
    $('#rkPart').hidden = !about;
    if (about) $('#rkPartName').textContent = 'About ' + about.name;
    if (box.value !== words) box.value = words;            // another step: its own words, or none
    $('#rkSend').disabled = !words.trim();
    const at = this.list.map((r) => [r, this.home(r)]);
    const here = at.filter(([, j]) => j === i).map(([r]) => r);
    $('#rkList').replaceChildren(...here.slice().reverse().map((r) => this.row(r)));
    const begun = this.drafts.filter((x) => x !== now && x.text.trim()).map((x) => [{ text: '(not kept yet) ' + x.text }, this.home(x)]);
    const rest = [...begun, ...at.filter(([r, j]) => j !== i && r.state !== 'done')];
    const more = $('#rkMore');
    more.hidden = rest.length === 0;
    more.querySelector('summary').textContent = `${rest.length} open remark${rest.length === 1 ? '' : 's'} on other steps${begun.length ? `, ${begun.length} not kept yet` : ''}`;
    more.querySelector('ul').replaceChildren(...rest.map(([r, j]) => {
      const li = el('li');
      if (j >= 0) { const b = el('button', 'link', `Step ${j + 1}`); b.type = 'button'; b.addEventListener('click', () => this.h.go(j)); li.append(b, document.createTextNode(' ' + r.text)); } else li.append(document.createTextNode(`(its step is gone) ${r.text}`));
      return li;
    }));
  }
}
