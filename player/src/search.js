// The search at the top of the contents. It looks through what a step shows: its title and number, its text and notes, the tools,
// the parts with their kinds (as they are called on the page, not in the CAD) and the title of its chapter. Small or capital letters,
// accents and the order of the words make no difference; every word has to be somewhere in the step. fold(), makeIndex() and
// findSteps() are plain functions; Search is the field with the list that takes the place of the contents while there is text in it.
import { key, many, say, unspaced } from './lang.js';

// ------------------------------------------------------------------ looking
const ALIKE = { '\u00d7': 'x', '\u00df': 'ss', '\u00f8': 'o', '\u0142': 'l', '\u0111': 'd', '\u00e6': 'ae', '\u0153': 'oe', '\u0131': 'i', '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', '\u2010': '-', '\u2011': '-', '\u2013': '-', '\u2014': '-', '\u2212': '-' };

/**
 * A text as it is compared: small letters without accents, "x" for the sign of multiplication, and no blank on either side of it
 * between two numbers, so that "m3x8" and "M3 x 8" are the same. -> { s, at }: letter k of s comes from place at[k] of the text
 */
export function fold(text) {
  const gaps = new Set(), at = [];
  for (const m of text.matchAll(/\d(\s*)[x\u00d7](\s*)(?=\d)/gi)) {
    for (let k = 0; k < m[1].length; k++) gaps.add(m.index + 1 + k);
    for (let k = 0; k < m[2].length; k++) gaps.add(m.index + 2 + m[1].length + k);
  }
  let s = '', i = 0;
  for (const c of text) {                                // letter by letter: the place of each has to be known
    if (!gaps.has(i)) for (const d of c.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')) { const f = ALIKE[d] || d; s += f; for (let k = 0; k < f.length; k++) at.push(i); }
    i += c.length;
  }
  return { s, at };
}

const STEP = key('step');                                // what the page calls it: "Step 12 of 92". In another language its own word counts as well

/** The words somebody typed, each once, without the punctuation around them. "Step 12", as the page writes it, is the number 12. */
export function wordsOf(text) {
  const all = [...new Set(fold(text).s.split(/\s+/).map((w) => w.replace(/^[\s,.;:!?"'()#]+|[\s,.;:!?"'()]+$/g, '')).filter(Boolean))];
  const called = [STEP, fold(say(STEP)).s];
  return all.some((w) => /^\d+$/.test(w)) ? all.filter((w) => !called.includes(w)) : all;
}

// where a word was found, the best first. The number of a step has to be the whole word: "1" is not step 12
const LEVEL = { number: 0, title: 1, part: 2, tool: 2, text: 2.2, note: 2.2, warning: 2.2, chapter: 3 };

/** steps: what each step shows, in their order: { id, title, chapter, text, parts: [{ name, kind }], tools: [names], notes: [{ kind, text }] } */
export function makeIndex(steps) {
  const line = (x) => (x == null ? '' : String(x));      // a title that is only a number is written without quotes in the steps file
  return steps.map((s, i) => ({
    i, id: s.id, title: line(s.title), chapter: line(s.chapter),
    fields: [
      { in: 'number', text: String(i + 1) },
      { in: 'title', text: s.title },
      ...s.parts.map((p) => ({ in: 'part', text: p.kind ? `${p.name} \u00b7 ${p.kind}` : p.name })),
      ...s.tools.map((t) => ({ in: 'tool', text: t })),
      { in: 'text', text: s.text },
      ...s.notes.map((n) => ({ in: n.kind === 'warning' ? 'warning' : 'note', text: n.text })),
      { in: 'chapter', text: s.chapter },
    ].map((f) => ({ ...f, text: line(f.text) })).filter((f) => f.text).map((f) => ({ ...f, ...fold(f.text) })),
  }));
}

/** How well a field has a word: 0 a word begins with it, 0.5 it stands inside of one, -1 not at all. */
function fit(field, word) {
  if (field.in === 'number') return field.s === word ? 0 : -1;
  let inside = -1;
  for (let k = field.s.indexOf(word); k >= 0; k = field.s.indexOf(word, k + 1)) { if (k === 0 || !/[\p{L}\p{N}]/u.test(field.s[k - 1])) return 0; inside = 0.5; }
  return inside;
}

/**
 * The steps that have every one of the words -> [{ i, id, title, chapter, number, marks, where: [{ in, text, marks }] }], the best first: the
 * step with that number, then titles, then what stands in the step, then the chapter. The word that is hardest to find counts
 * most; of equal ones in the order of the manual.
 * number: its number is one of the words. marks: [[from, to]], the letters of the title that were found. where: at most two
 * places besides the title, with their own marks.
 */
export function findSteps(index, words) {
  if (!words.length) return [];
  const out = [];
  for (const s of index) {
    let rank = 0, sum = 0;
    const where = new Map();                             // field -> the words that were found in it
    for (const w of words) {
      let best = null, r = Infinity;
      for (const f of s.fields) { const x = fit(f, w); if (x >= 0 && LEVEL[f.in] + x < r) { r = LEVEL[f.in] + x; best = f; } }
      if (!best) { rank = -1; break; }
      rank = Math.max(rank, r);
      sum += r;
      if (LEVEL[best.in] > 1) where.set(best, [...(where.get(best) || []), w]);
    }
    if (rank < 0) continue;
    const title = s.fields.find((f) => f.in === 'title');
    out.push({ i: s.i, id: s.id, title: s.title, chapter: s.chapter, rank, sum, number: words.includes(String(s.i + 1)), marks: title ? marksIn(title, words) : [], where: [...where].slice(0, 2).map(([f, mine]) => ({ in: f.in, ...excerpt(f.text, marksIn(f, words), mine.map((w) => marksIn(f, [w])[0])) })) });
  }
  return out.sort((a, b) => a.rank - b.rank || a.sum - b.sum || a.i - b.i);
}

/** The places of the words in a text, from left to right; those that touch are one. */
function marksIn(field, words) {
  const on = [];
  for (const w of words) for (let k = field.s.indexOf(w); k >= 0; k = field.s.indexOf(w, k + w.length)) on.push([field.at[k], field.at[k + w.length - 1] + 1]);
  const out = [];
  for (const [a, b] of on.sort((p, q) => p[0] - q[0] || p[1] - q[1])) { const last = out[out.length - 1]; if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]); }
  for (const m of out) while (m[1] < field.text.length && /[\p{M}\udc00-\udfff]/u.test(field.text[m[1]])) m[1]++;      // an accent that is a letter of its own, the second half of a sign
  return out;
}

const ROOM = 90, BEFORE = 30;                            // letters of a long text that are shown, and how many of them before a hit

/** A long text is cut round the places that have to be seen (musts: one for each word that was found in it), between words, or anywhere in a script without blanks. */
function excerpt(text, marks, musts) {
  if (text.length <= ROOM) return { text, marks };
  const pieces = [], room = ROOM / musts.length, before = BEFORE / musts.length;
  for (const [from, to] of [...musts].sort((p, q) => p[0] - q[0])) {
    let a = Math.max(0, Math.round(from - before)), b = Math.min(text.length, Math.round(Math.max(a + room, to)));
    if (a > 0) { const gap = text.indexOf(' ', a); a = gap >= 0 && gap < from ? gap + 1 : unspaced(text[a]) ? a : from; }
    if (b < text.length) { const gap = text.lastIndexOf(' ', b); b = gap >= to ? gap : unspaced(text[b]) ? b : to; }
    const last = pieces[pieces.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else pieces.push([a, b]);
  }
  const out = { text: '', marks: [] };
  for (const [a, b] of pieces) {
    if (a > 0) out.text += out.text ? ' \u2026 ' : '\u2026 ';
    for (const m of marks) if (m[0] >= a && m[1] <= b) out.marks.push([m[0] - a + out.text.length, m[1] - a + out.text.length]);
    out.text += text.slice(a, b);
  }
  if (pieces[pieces.length - 1][1] < text.length) out.text += ' \u2026';
  return out;
}

// ------------------------------------------------------------------ the field and the list
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const WHERE = { part: key('Part'), tool: key('Tool'), text: key('Text'), note: key('Note'), warning: key('Warning'), chapter: key('Chapter') };

/** A text with its places marked. */
function marked(tag, cls, text, marks) {
  const e = el(tag, cls);
  let at = 0;
  for (const [a, b] of marks) { e.append(text.slice(at, a), el('mark', null, text.slice(a, b))); at = b; }
  e.append(text.slice(at));
  return e;
}

export class Search {
  /**
   * hooks: of(): the steps file (another one: everything is read again); steps(): what makeIndex() takes; now(): the id of the step on
   * screen; go(i): a hit was chosen; leave(): Escape in an empty field
   */
  constructor(hooks) {
    this.hooks = hooks;
    this.index = null;
    this.last = '';                                      // what led to the step that was chosen last: "/" brings it back
    const f = $('#findText');
    f.addEventListener('input', () => this.show());
    f.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (f.value) this.clear(); else hooks.leave(); }
      else if (e.key === 'ArrowDown' && !$('#found').hidden) { e.preventDefault(); this.move(1); }
    });
    $('#find').addEventListener('submit', (e) => { e.preventDefault(); const b = $('#found button'); if (b) b.click(); });      // Enter, and the "go" of a phone: the first hit
    $('#findClear').addEventListener('click', () => { this.clear(); f.focus(); });
    $('#found').addEventListener('keydown', (e) => {
      const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (by) this.move(by); else if (e.key === 'Escape') { this.clear(); f.focus(); } else return;
      e.preventDefault(); e.stopPropagation();
    });
  }

  /** From the field into the list, through it, and back to the field. */
  move(by) {
    const all = [...document.querySelectorAll('#found button')], k = all.indexOf(document.activeElement) + by;
    const to = k < 0 ? $('#findText') : all[Math.min(k, all.length - 1)];
    if (to) { to.focus({ preventScroll: true }); to.scrollIntoView({ block: 'nearest' }); }
  }

  /** The key "/": the field is ready to write in, with what was looked for last. */
  start() {
    const f = $('#findText');
    if (!f.value && this.last) { f.value = this.last; this.show(); }
    f.focus();
    f.select();
  }

  /** The contents again. */
  clear() { const f = $('#findText'); if (f.value) { f.value = ''; this.show(); } }

  /** What is found stands in the place of the contents, as long as there is something to look for. */
  show() {
    const text = $('#findText').value.trim(), words = wordsOf(text), list = $('#found');
    $('#findClear').hidden = !$('#findText').value;
    $('#toc').hidden = !!words.length;
    list.hidden = !words.length;
    if (!words.length) { list.replaceChildren(); $('#findSay').textContent = ''; return; }
    if (!this.index || this.was !== this.hooks.of()) { this.was = this.hooks.of(); this.index = makeIndex(this.hooks.steps()); }
    const hits = findSteps(this.index, words);
    $('#findSay').textContent = hits.length ? many(hits.length, '{n} step found', '{n} steps found') : say('Nothing found for "{text}".', { text });
    list.replaceChildren(...hits.map((h) => this.row(h)));
    list.hidden = !hits.length;
    list.scrollTop = 0;
    this.mark(this.hooks.now());
  }

  row(h) {
    const li = el('li'), b = el('button'), t = el('span', 't');
    b.type = 'button';
    b.dataset.id = h.id;
    const no = el('span', 'n');
    no.append(h.number ? el('mark', null, String(h.i + 1)) : String(h.i + 1));
    t.append(marked('span', 'name', h.title, h.marks));
    if (!h.where.length) t.append(el('span', 'in', h.chapter));      // the title says it: here is where in the manual that is
    for (const w of h.where) { const line = el('span', 'in'); line.append(el('b', null, say(WHERE[w.in])), ' ', marked('span', null, w.text, w.marks)); t.append(line); }
    b.append(no, t);
    b.addEventListener('click', () => { this.last = $('#findText').value; this.hooks.go(h.i); });
    li.append(b);
    return li;
  }

  /** The step on screen is another one, or says something else now. */
  mark(id) {
    if (!$('#toc').hidden) return;
    if (this.was !== this.hooks.of()) { const { scrollTop } = $('#found'); this.show(); $('#found').scrollTop = scrollTop; return; }
    for (const b of document.querySelectorAll('#found button')) if (b.dataset.id === id) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  }
}
