// Changing the steps file by hand, as pure functions: no page, no three.js, no files. The review page (main.js) and the
// command line (tools/edit_steps.mjs) both go through applyEdit(), so they cannot disagree about what an edit does.
//
//   applyEdit(doc, edit, model)    -> { doc, says, look, changed, go, numbers }
//   applyEdits(doc, list, model)   -> the same for a list; step numbers in it mean the numbers before the first edit
//   modelOf(parts)                 -> the model as this file and plan.js want it, from parts.json
//
// doc is never changed: the result holds a new document, and every step that did not change is the very same object in
// both. That makes undo simple (keep the old document), and names.js writes untouched steps with the lines they were read from.
//   says     what was done, sentences for the owner
//   look     what the owner should look at afterwards (a text that still names a part that went away or is not there at
//            that point any more, an order that may be wrong)
//   changed  ids of the steps whose content or place changed; go: the step to show
//   numbers  [{ id, was, now }] step numbers from 1; null: the step was not there before, or is gone
// An edit that would break the file throws Refused with one clear sentence, and nothing has changed.
//
// The edits (a step is named by its id or by its number, a part by its unit id, its CAD file or the name the manual shows):
//   { do: 'move', step | steps, after | before: step }     several steps keep their order; they take the chapter of the step they are put at
//   { do: 'move', step, to: 12 | 'up' | 'down' }           to a place, or by one place ('up' and 'down' change the chapter first)
//   { do: 'move chapter', chapter, after | before: chapter, or to: 3 }     what a chapter mounts goes along when it must
//   { do: 'rename chapter', chapter, title }
//   { do: 'parts', units, from, to: step }                 parts into another step
//   { do: 'parts', units, from, new: 'before' | 'after', at: step, title, text }        parts into a step of their own
//   { do: 'split', step, units, title }                    the same, directly after the step; without units its screws are split off
//   { do: 'merge', step, into: step }                      without "into": with the step before it
//   { do: 'add', after | before: step, title, text }       a step without parts: check, grease, turn over
//   { do: 'remove', step }                                 only a step without parts: a part cannot vanish
//   { do: 'way', step, units, flip | appear | from: [x, y, z] | axis: 'x'..'-z' or [x, y, z], distance }
//   { do: 'set', step, title, text, tools, notes, camera } what a step says and how it is looked at
//   { do: 'approve', step, on: true }
//   { do: 'release', step | chapter }                      give a step or a chapter back to the planner
//   { do: 'look', look: { theme: 'dark', ... } }           how the manual looks for its readers (see look.js); {} for the start values
//
// What the file must stay (every edit is checked for it): each part is put on once; what a chapter builds on the bench is
// mounted as one piece, after it was built; ids are there once; the steps of a chapter follow each other; and no part of
// the machine is put on in a place that nothing shows later.
// Two things follow by themselves, so that nobody has to think of them:
//   - a step that mounts what a chapter builds always lists exactly what that chapter holds. Take a screw out of a bench
//     chapter, and the step that mounts it brings one screw less;
//   - a chapter's "context" (what is on the machine while it plays) follows the order of the chapters and the mount steps.
//
// Marks in the file, read by the planner (tools/plan_steps.py, RE-PLANNING):
//   step.pinned: true      moved by hand, or its parts were: the planner keeps the step, its parts and its place like an
//                          approved one, but it still counts as proposed and its doubts are measured again. An approved
//                          step that is moved gets the mark too: it counts when the approval is taken back
//   step.added: true       a step without parts made by hand (not the one a rule makes)
//   chapter.pinned: true   moved by hand: the chapter stays after the chapter it follows now
//   chapter.edited: ["title"]    renamed by hand
//   taken_out: [{ chapter, title, step }]    steps without parts that a rule makes and the owner took out
import { buildPlan, optionalOf, insteadOf } from './plan.js';
import { partName, kindName } from './names.js';
import { START, OF_A_MANUAL, cleanLook, lookProblems } from './look.js';

export class Refused extends Error {}
const refuse = (text) => { throw new Refused(text); };

/** Fields of a step the planner keeps when the plan is made again and the step is neither approved nor pinned. */
export const EDITABLE = ['title', 'text', 'camera', 'notes', 'tools'];
/** A minor flag: what the doubts of this step say was measured before it was changed. The planner replaces it. */
export const NOT_MEASURED = 'changed by hand: its way in and its order are not measured again yet';
const PATH_FLAG = /^(BLOCKED|CANNOT REACH|CLOSED IN):/;       // doubts about the way in: gone when the way in is another one

const HARDWARE = new Set(['fastener', 'insert', 'nut', 'washer']);
const len = (v) => Math.hypot(v[0], v[1], v[2]);
const round2 = (v) => v.map((x) => Math.round(x * 100) / 100 + 0);     // + 0: no "-0" in the file
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const low = (s) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const unitsOf = (s) => (s.parts || []).flatMap((p) => p.units || []);
const and = (list) => (list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]);
const isStep = (x) => x !== undefined && x !== null && x !== '';

/** The model as buildPlan() and the edits want it, from the parsed parts.json. The page passes its loaded model instead. */
export function modelOf(parts) {
  return { units: (parts.units || []).map((u, index) => ({ index, id: u.id, file: u.file || u.id, kind: u.kind || 'part', box: u.box, centre: u.centre, info: u })), mates: parts.mates || [] };
}

// ------------------------------------------------------------------ reading the file
/**
 * What the file says about its parts. mounts: every parts entry that lists units an earlier step listed, a finished
 * sub-assembly that is moved as one piece:
 *   { entry, step, chapter, source, extra, whole, sorted, missing }
 * source: the chapter that finished it (the last one before the step that listed any of its units, as in partsList());
 * extra: units it lists for the first time; whole: it lists all the source holds; missing: chapters that built parts of it
 * and are not in the context of its chapter (a gap the file has already: it is left alone).
 */
function readParts(doc) {
  const first = new Map(), last = new Map(), content = new Map(), mounts = [];
  const ctx = new Map((doc.chapters || []).map((c) => [c.id, new Set(c.context || [])]));
  doc.steps.forEach((s, i) => {
    for (const entry of s.parts || []) {
      const old = (entry.units || []).filter((u) => first.has(u));
      if (!old.length) continue;
      const source = doc.steps[Math.max(...old.map((u) => last.get(u)))].chapter;
      const holds = content.get(source);
      mounts.push({
        entry, step: s.id, chapter: s.chapter, source,
        extra: new Set(entry.units.filter((u) => !first.has(u))),
        whole: holds.size === old.length && old.every((u) => holds.has(u)),
        sorted: entry.units.every((u, k) => !k || byCode(entry.units[k - 1], u) <= 0),
        missing: new Set([source, ...old.map((u) => doc.steps[first.get(u)].chapter)].filter((c) => c !== s.chapter && !(ctx.get(s.chapter) || new Set()).has(c))),
      });
    }
    if (!content.has(s.chapter)) content.set(s.chapter, new Set());
    for (const u of unitsOf(s)) { if (!first.has(u)) first.set(u, i); last.set(u, i); content.get(s.chapter).add(u); }
  });
  return { first, content, mounts };
}

/** Units that are put on and yet not in the picture at the end: the last chapter that puts parts on does not show them. */
function lostAtTheEnd(doc) {
  const chapters = new Map((doc.chapters || []).map((c) => [c.id, c]));
  let end = null;
  for (const s of doc.steps) if (unitsOf(s).length && optionalOf(chapters.get(s.chapter)) === null) end = s.chapter;
  const shows = new Set([end, ...((chapters.get(end) || {}).context || [])]);
  const seen = new Set(), all = new Map();
  for (const s of doc.steps) for (const u of unitsOf(s)) { if (shows.has(s.chapter)) seen.add(u); if (!all.has(u)) all.set(u, s.chapter); }
  return new Map([...all].filter(([u]) => !seen.has(u)));
}

/** Step numbers before and after: [{ id, was, now }], in the order of the new file, steps that are gone last. */
export function numbersOf(before, after) {
  const was = new Map(before.steps.map((s, i) => [s.id, i + 1]));
  const out = after.steps.map((s, i) => ({ id: s.id, was: was.get(s.id) || null, now: i + 1 }));
  const have = new Set(after.steps.map((s) => s.id));
  return [...out, ...before.steps.filter((s) => !have.has(s.id)).map((s) => ({ id: s.id, was: was.get(s.id), now: null }))];
}

// ------------------------------------------------------------------ one edit being made
class Draft {
  constructor(doc, model) {
    if (!doc || !Array.isArray(doc.steps) || !Array.isArray(doc.chapters)) refuse('This is not a steps file: it has no steps or no chapters.');
    this.before = doc;
    this.model = model;
    this.byId = new Map(model.units.map((u) => [u.id, u]));
    this.doc = this.start = { ...doc, chapters: doc.chapters.slice(), steps: doc.steps.slice() };
    this.was = readParts(doc);
    this.mountOf = new Map(this.was.mounts.map((m) => [m.entry, m]));     // parts entry -> what it mounts; follows a copied entry
    this.no = new Map(doc.steps.map((s, i) => [s.id, i + 1]));
    this.mine = new Set();                                                // steps and chapters that are copies already
    this.says = [];
    this.look = [];
    this.go = null;
  }

  get steps() { return this.doc.steps; }

  /** Place (from 0) of a step named by id or by number. */
  at(ref, what = 'step') {
    if (!isStep(ref)) refuse(`Say which ${what}.`);
    const byName = this.steps.findIndex((s) => s.id === ref);
    if (byName >= 0) return byName;
    const n = typeof ref === 'number' ? ref : /^\d+$/.test(String(ref).trim()) ? parseInt(ref, 10) : NaN;
    if (Number.isInteger(n) && n >= 1 && n <= this.steps.length) return n - 1;
    return refuse(Number.isInteger(n) ? `There is no step ${n}: the manual has ${this.steps.length} steps.` : `There is no step "${ref}".`);
  }

  chapterAt(ref) {
    if (!isStep(ref)) refuse('Say which chapter.');
    const k = this.doc.chapters.findIndex((c) => c.id === ref);
    if (k >= 0) return k;
    const same = this.doc.chapters.map((c, i) => [c, i]).filter(([c]) => String(c.title || '').toLowerCase() === String(ref).toLowerCase());
    if (same.length === 1) return same[0][1];
    return refuse(same.length ? `${same.length} chapters are called "${ref}": name one by its id (${same.map(([c]) => c.id).join(', ')}).` : `There is no chapter "${ref}".`);
  }

  chapter(id) { return this.doc.chapters.find((c) => c.id === id) || { id, title: id }; }
  chapterName(id) { return `"${this.chapter(id).title || id}"`; }

  /** What a chapter builds, in words: "the motor unit". */
  built(id) { const c = this.chapter(id); return c.result ? `the ${String(c.result).trim()}` : `what the chapter "${c.title || id}" builds`; }

  /** "Step 12 "Mount the motor unit"", with the number the reader sees now. */
  name(s) { const n = this.no.get(s.id); return (n ? `step ${n} ` : 'the new step ') + `"${s.title || s.id}"`; }

  /** The step at place i as a copy that may be changed. */
  own(i) {
    const s = this.steps[i];
    if (this.mine.has(s)) return s;
    const c = { ...s, parts: (s.parts || []).slice() };
    this.mine.add(c);
    this.steps[i] = c;
    return c;
  }

  ownChapter(k) {
    const c = this.doc.chapters[k];
    if (this.mine.has(c)) return c;
    const d = { ...c, context: (c.context || []).slice() };
    this.mine.add(d);
    this.doc.chapters[k] = d;
    return d;
  }

  /** A copy of a parts entry with other fields; it still mounts what it mounted. */
  entry(p, fields) {
    const e = { ...p, ...fields };
    if (this.mountOf.has(p)) this.mountOf.set(e, this.mountOf.get(p));
    return e;
  }

  /** Mark a step the owner changed by hand. content: its parts changed, so an approval no longer holds. way: only its way in. */
  byHand(s, { content = false, way = false } = {}) {
    if (content && s.status === 'approved') {
      s.status = 'proposed';
      this.look.push(`${cap(this.name(s))} was approved. Its parts changed, so it counts as proposed again.`);
    }
    s.pinned = true;                                        // on an approved step too: when the approval is taken back, its place is still the owner's
    if (s.status === 'approved') return;
    if (!unitsOf(s).length) return;                         // nothing moves in it: there is nothing to measure
    const flags = (s.flags || []).filter((f) => f !== NOT_MEASURED && !((way || content) && PATH_FLAG.test(f)));
    s.flags = [...flags, NOT_MEASURED];
  }

  /** The name of a part as the manual shows it, and the word for its kind. */
  part(u) {
    const unit = this.byId.get(u) || { id: u, file: u, kind: 'part' };
    const hit = this.doc.names && Object.prototype.hasOwnProperty.call(this.doc.names, unit.file) ? this.doc.names[unit.file] : null;
    return { name: (hit && hit.name) || partName(unit.file), kind: hit && typeof hit.kind === 'string' ? hit.kind : kindName(unit.kind), file: unit.file, hard: HARDWARE.has(unit.kind) };
  }

  /** Parts grouped by CAD file: [{ name, kind, file, hard, n }]. */
  groups(units) {
    const out = new Map();
    for (const u of units) { const p = this.part(u); if (!out.has(p.file)) out.set(p.file, { ...p, n: 0 }); out.get(p.file).n++; }
    return [...out.values()];
  }

  /** "the Bearing block and 4 × M4×12 screws" */
  list(units) {
    const g = this.groups(units);
    const one = (x) => (x.n === 1 ? `the ${x.name}${x.hard && x.kind ? ' ' + x.kind : ''}` : `${x.n} \u00d7 ${x.name}${x.hard && x.kind ? ` ${x.kind}s` : ''}`);
    return g.length > 4 ? `${and([...g.slice(0, 3).map(one), `${g.length - 3} more kinds of part`])}` : and(g.map(one));
  }

  /** An id nobody uses: <chapter>-h01. The planner numbers its own steps without the h. */
  newId(chapter, wish) {
    const used = new Set([...this.steps, ...this.before.steps].map((s) => s.id));
    if (isStep(wish)) { if (used.has(wish)) refuse(`The id "${wish}" is used already.`); return String(wish); }
    for (let k = 1; ; k++) { const id = `${chapter}-h${String(k).padStart(2, '0')}`; if (!used.has(id)) return id; }
  }

  /** A step without parts that a rule makes is taken out: remembered, or the planner would bring it back. */
  takeOut(s, chapter = s.chapter) {
    if (s.added || ((s.parts || []).length && !/^(the owner's rule|the rule of [^\n]+?): /.test(s.why || ''))) return;      // one that was given parts before is still the rule's
    this.doc.taken_out = [...(this.doc.taken_out || []), { chapter, title: s.title || '', step: s.id }];
  }
}

// ------------------------------------------------------------------ the edits
const EDITS = {
  move(d, e) {
    const refs = e.steps !== undefined ? (Array.isArray(e.steps) ? e.steps : [e.steps]) : [e.step];
    if (!refs.length) refuse('Say which step to move.');
    const picked = new Set(refs.map((r) => d.steps[d.at(r)]));
    const list = d.steps.filter((s) => picked.has(s));
    const rest = d.steps.filter((s) => !picked.has(s));
    if (!rest.length) refuse('These are all the steps: there is nothing to move them to.');
    let at, chapter = null;
    if (e.to === 'up' || e.to === 'down') {
      if (list.length > 1) refuse('Only one step at a time can go up or down by one place.');
      const i = d.steps.indexOf(list[0]), j = i + (e.to === 'up' ? -1 : 1);
      if (j < 0 || j >= d.steps.length) return refuse(`${cap(d.name(list[0]))} is the ${j < 0 ? 'first' : 'last'} step already.`);
      if (d.steps[j].chapter !== list[0].chapter) { chapter = chapterAcross(d.doc, i, j); at = i; } else { chapter = list[0].chapter; at = j; }
    } else if (isStep(e.after) || isStep(e.before)) {
      const anchor = d.steps[d.at(isStep(e.after) ? e.after : e.before, 'step to put it at')];
      if (picked.has(anchor)) refuse('A step cannot be put before or after itself.');
      at = rest.indexOf(anchor) + (isStep(e.after) ? 1 : 0);
      chapter = anchor.chapter;
    } else {
      const n = Math.round(Number(e.to));
      if (!isStep(e.to) || !Number.isFinite(n)) refuse('Say where to: a place, or the step it goes before or after.');
      if (n < 1 || n > d.steps.length) refuse(`There is no place ${n}: the manual has ${d.steps.length} steps.`);
      at = Math.min(n - 1, rest.length);
      chapter = (at > 0 ? rest[at - 1] : rest[at]).chapter;
    }
    if (e.chapter !== undefined) chapter = d.doc.chapters[d.chapterAt(e.chapter)].id;
    const order = [...rest.slice(0, at), ...list, ...rest.slice(at)];
    if (order.every((s, k) => s === d.steps[k]) && list.every((s) => s.chapter === chapter)) return;     // it is there already
    d.doc.steps = order;
    d.go = list[0].id;
    for (const s of list) {
      const i = d.steps.indexOf(s), was = s.chapter;
      if (was !== chapter && !(s.parts || []).length && !s.added) { d.takeOut(s); d.own(i).added = true; }      // the rule makes it in its old chapter
      const c = d.own(i);
      c.chapter = chapter;
      d.byHand(c);
      d.later(() => {
        const now = d.steps.indexOf(c) + 1, same = now === d.no.get(s.id);
        const into = was === chapter ? '' : `${same ? '' : ','} in the chapter ${d.chapterName(chapter)}`;
        d.says.push(`${cap(d.name(s))} is now${same && into ? '' : ` step ${now}`}${into}.`);
        const m = was === chapter ? null : [...d.mounts].find((x) => x.source === chapter);
        if (m && unitsOf(c).length) d.says.push(`Its parts now belong to ${d.built(chapter)} and are mounted with it.`);
      });
    }
  },

  'move chapter'(d, e) {
    const id = d.doc.chapters[d.chapterAt(e.chapter)].id;
    const order = [];
    for (const s of d.steps) if (!order.includes(s.chapter)) order.push(s.chapter);
    if (!order.includes(id)) refuse(`The chapter ${d.chapterName(id)} has no steps, so there is nothing to move.`);
    let to;                                               // place in `order` it is put in front of
    if (isStep(e.after) || isStep(e.before)) {
      const anchor = d.doc.chapters[d.chapterAt(isStep(e.after) ? e.after : e.before)].id;
      if (anchor === id) refuse('A chapter cannot be put before or after itself.');
      if (!order.includes(anchor)) refuse(`The chapter ${d.chapterName(anchor)} has no steps: put the chapter at another one.`);
      to = order.indexOf(anchor) + (isStep(e.after) ? 1 : 0);
    } else {
      const n = Math.round(Number(e.to));
      if (!isStep(e.to) || !Number.isFinite(n)) refuse('Say where to: a place, or the chapter it goes before or after.');
      if (n < 1 || n > order.length) refuse(`There is no place ${n}: the manual has ${order.length} chapters.`);
      to = n - 1 + (order.indexOf(id) < n - 1 ? 1 : 0);
    }
    // what the chapter mounts is built before it: those chapters go along when it is moved in front of them
    const group = new Set([id]);
    for (const c of group) for (const m of d.was.mounts) if (m.chapter === c && order.indexOf(m.source) >= to) group.add(m.source);
    const moved = order.filter((c) => group.has(c));
    const now = [...order.slice(0, to).filter((c) => !group.has(c)), ...moved, ...order.slice(to).filter((c) => !group.has(c))];
    if (now.every((c, k) => c === order[k])) return;
    d.doc.steps = now.flatMap((c) => d.steps.filter((s) => s.chapter === c));
    for (const c of moved) d.ownChapter(d.doc.chapters.findIndex((x) => x.id === c)).pinned = true;
    d.go = d.steps.find((s) => s.chapter === id).id;
    d.later(() => {
      const mine = d.steps.map((s, i) => [s, i + 1]).filter(([s]) => s.chapter === id).map(([, n]) => n);
      d.says.push(`The chapter ${d.chapterName(id)} is now chapter ${now.indexOf(id) + 1} of ${now.length}, ${mine.length === 1 ? `step ${mine[0]}` : `steps ${mine[0]} to ${mine[mine.length - 1]}`}.`);
      const with_ = moved.filter((c) => c !== id);
      if (with_.length) d.says.push(`What it mounts is built before it, so ${with_.length === 1 ? 'this chapter went' : 'these chapters went'} along: ${and(with_.map((c) => d.chapterName(c)))}.`);
    });
  },

  'rename chapter'(d, e) {
    const k = d.chapterAt(e.chapter);
    const title = String(e.title === undefined || e.title === null ? '' : e.title).replace(/\s+/g, ' ').trim();
    if (!title) refuse('A chapter needs a name.');
    if (d.doc.chapters[k].title === title) return;
    const was = d.doc.chapters[k].title;
    const c = d.ownChapter(k);
    c.title = title;
    c.edited = ['title'];
    d.says.push(`The chapter "${was}" is now called "${title}".`);
  },

  parts(d, e) {
    const units = d.unitsNamed(e.units, e.from);
    if (!units.length) refuse('Say which parts.');
    const picked = new Set(units);
    // where they are now: in the step named, or where each of them is put on
    const inStep = isStep(e.from) ? d.at(e.from) : null;
    const from = new Map();                                 // place of a step -> its entries' picked units
    for (const u of units) {
      let i = inStep;
      if (i === null) { i = d.was.first.get(u); if (i === undefined) refuse(`${cap(d.list([u]))} (${u}) is in no step.`); }
      if (!from.has(i)) from.set(i, []);
      from.get(i).push(u);
    }
    const out = [];                                         // the entries as they arrive in the other step
    const sources = [...from.keys()].sort((a, b) => a - b).map((i) => d.steps[i]);
    for (const s of sources) {
      const i = d.steps.indexOf(s);
      const left = [];
      for (const p of s.parts || []) {
        const take = p.units.filter((u) => picked.has(u));
        if (!take.length) { left.push(p); continue; }
        const m = d.mountOf.get(p);
        if (m && take.length < p.units.length) refuse(`${cap(d.name(s))} mounts ${d.built(m.source)} as one piece, so single parts cannot be taken out here. Take them out of the step that puts them on: ${d.name(d.steps[d.was.first.get(take[0])])}.`);
        if (take.length === p.units.length) { out.push(p); continue; }
        out.push(d.entry(p, { units: take }));
        left.push(d.entry(p, { units: p.units.filter((u) => !picked.has(u)) }));
      }
      if (left.length) for (const list of [out, left]) list.forEach((p, k) => { if (p.with) { list[k] = d.entry(p, {}); delete list[k].with; } });      // what came in together is apart now
      d.pending = d.pending || [];
      d.pending.push({ s, i, left });
    }
    const what = d.list(units);
    let to = null;
    if (isStep(e.to)) {
      to = d.steps[d.at(e.to, 'step the parts go to')];
      if (sources.length === 1 && sources[0] === to) refuse(`${cap(what)} ${units.length === 1 ? 'is' : 'are'} in ${d.name(to)} already.`);
      const whole = d.pending.filter((x) => !x.left.length && x.s !== to).map((x) => x.s);
      if (d.pending.length === 1 && whole.length === 1) { d.pending = null; return EDITS.merge(d, { step: whole[0].id, into: to.id, keepTitle: true }); }      // all of it: the two steps become one
    } else if (e.new === 'before' || e.new === 'after') {
      const all = d.pending.find((x) => !x.left.length);
      if (all && d.pending.length === 1) refuse(`These are all the parts of ${d.name(all.s)}, so it is a step of their own already. Move the step instead.`);
    } else refuse('Say where the parts go: into which step, or into a new step before or after one.');

    const tools = [...new Set(sources.flatMap((s) => s.tools || []))];
    const hard = units.some((u) => d.part(u).hard);
    // the steps they leave
    for (const { s, i, left } of d.pending) {
      const old = d.groups(unitsOf(s));
      const c = d.own(i);
      c.parts = left;
      if (!left.length) continue;
      const now = new Map(d.groups(unitsOf(c)).map((g) => [g.file, g.n]));
      recount(d, c, old, now);
      if (hard && !unitsOf(c).some((u) => d.part(u).hard) && (c.tools || []).length) c.tools = [];      // the screws are gone, their key too
      if (s.status === 'approved' || s.pinned) d.byHand(c, { content: true });
    }
    // the step they come to
    if (to) {
      const i = d.steps.findIndex((s) => s.id === to.id);
      const before = sources.every((s) => d.no.get(s.id) < d.no.get(to.id));
      const old = d.groups(unitsOf(to));
      const c = d.own(i);
      c.parts = together(d, c.parts, out, before);
      if (hard) c.tools = [...new Set([...(c.tools || []), ...tools])];
      recount(d, c, old, new Map(d.groups(unitsOf(c)).map((g) => [g.file, g.n])));
      d.byHand(c, { content: true });
      d.go = c.id;
      d.later(() => d.says.push(`${cap(what)} ${units.length === 1 ? 'is' : 'are'} now in ${d.nameNow(c)}.`));
    } else {
      const anchor = isStep(e.at) ? d.steps[d.at(e.at, 'step the new one goes at')] : d.steps.find((s) => s.id === (e.new === 'before' ? sources[0] : sources[sources.length - 1]).id);
      const src = sources[0];
      const dir = (src.camera || {}).dir;
      const s = {
        id: d.newId(anchor.chapter, e.id), chapter: anchor.chapter,
        title: isStep(e.title) ? String(e.title) : `${units.every((u) => d.part(u).hard) ? 'Put in' : 'Fit'} ${what}`,
        text: isStep(e.text) ? String(e.text) : '', parts: out,
        camera: { ...(dir ? { dir: dir.slice() } : { dir: [1, 0.6, 1] }), fit: null, ...((src.camera || {}).up ? { up: src.camera.up.slice() } : {}) },
        tools: hard ? tools : [], notes: [], status: 'proposed', flags: [], why: `made by hand: parts taken out of ${and(sources.map((x) => `"${x.title || x.id}"`))}`,
      };
      if (isStep(e.title) || isStep(e.text)) s.edited = ['title', 'text'].filter((f) => isStep(e[f]));
      d.mine.add(s);
      d.byHand(s);
      d.steps.splice(d.steps.indexOf(anchor) + (e.new === 'after' ? 1 : 0), 0, s);
      d.go = s.id;
      d.later(() => d.says.push(`${cap(what)} ${units.length === 1 ? 'has' : 'have'} a step of ${units.length === 1 ? 'its' : 'their'} own now: ${d.nameNow(s)}.`));
    }
    dropEmpty(d, d.pending.filter((x) => !x.left.length).map((x) => x.s.id), to);
    d.pending = null;
  },

  split(d, e) {
    const s = d.steps[d.at(e.step)];
    let units = e.units;
    if (units === undefined) {
      const all = d.was.mounts.some((m) => m.step === s.id) ? [] : unitsOf(s);
      units = all.filter((u) => d.part(u).hard);
      if (!units.length || units.length === all.length) refuse(`${cap(d.name(s))} does not hold parts and screws both. Say which parts get a step of their own.`);
    }
    return EDITS.parts(d, { units, from: s.id, new: 'after', title: e.title, text: e.text, id: e.id });
  },

  merge(d, e) {
    const i = d.at(e.step);
    const s = d.steps[i];
    if (!isStep(e.into) && i === 0) refuse('This is the first step: there is no step before it.');
    const j = isStep(e.into) ? d.at(e.into, 'step to merge it with') : i - 1;
    if (i === j) refuse('A step cannot be merged with itself.');
    const old = d.groups(unitsOf(d.steps[j]));
    const p = d.own(j);
    const first = j < i;                                    // the step that is kept comes first: its parts, its text
    const join = (a, b) => (first ? [...a, ...b] : [...b, ...a]);
    p.parts = join(p.parts, s.parts || []);
    const text = join([p.text], [s.text]).map((t) => String(t || '').trim()).filter(Boolean);
    p.text = text.join(' ');
    if (!e.keepTitle && s.title) {
      const both = first ? `${p.title}, then ${low(s.title)}` : `${s.title}, then ${low(p.title || '')}`;
      if (both.length <= 80) p.title = both;
    }
    p.tools = [...new Set(join(p.tools || [], s.tools || []))];
    const notes = join(p.notes || [], s.notes || []);
    p.notes = notes.filter((n, k) => notes.findIndex((m) => m.text === n.text && m.kind === n.kind) === k);
    p.flags = [...new Set(join(p.flags || [], s.flags || []))];
    const pictures = join(p.pictures || [], s.pictures || []);
    if (pictures.length) p.pictures = pictures.filter((x, k) => pictures.findIndex((y) => y.file === x.file) === k);
    const links = join(p.links || [], s.links || []);
    if (links.length) p.links = links.filter((x, k) => links.findIndex((y) => y.url === x.url) === k);
    const ways = d.doc.cables || [], cables = [...new Set(join(p.cables || [], s.cables || []))];
    const gone = new Set(ways.filter((c) => c && cables.includes(c.id)).map((c) => c['instead of']));      // a loose end whose place is taken in the same step now
    if (cables.length) p.cables = cables.filter((id) => !gone.has(id));
    for (const f of ['turn', 'closeup']) if (p[f] === undefined && s[f] !== undefined) p[f] = s[f];      // the author's word about the page
    if (s.show || p.show) p.show = [...new Set([...(p.show || []), ...(s.show || [])])];
    const edited = [...new Set([...(p.edited || []), ...(s.edited || [])])];
    if (edited.length) p.edited = EDITABLE.filter((f) => edited.includes(f));
    if (!unitsOf(p).length && !s.added) delete p.added;
    d.takeOut(s);
    recount(d, p, old, new Map(d.groups(unitsOf(p)).map((g) => [g.file, g.n])), true);
    d.byHand(p, { content: unitsOf(s).length > 0 });
    d.steps.splice(d.steps.findIndex((x) => x.id === s.id), 1);
    d.go = p.id;
    d.later(() => d.says.push(`${cap(d.name(s))} went into "${p.title || p.id}": together they are step ${d.steps.indexOf(p) + 1} now.`));
  },

  add(d, e) {
    if (!isStep(e.after) && !isStep(e.before)) refuse('Say where the new step goes: after or before which step.');
    const i = d.at(isStep(e.after) ? e.after : e.before, 'step the new one goes at');
    const near = d.steps[i];
    const dir = (near.camera || {}).dir;
    const s = {
      id: d.newId(near.chapter, e.id), chapter: near.chapter, title: (isStep(e.title) ? String(e.title).trim() : '') || 'New step', text: isStep(e.text) ? String(e.text) : '', parts: [],
      camera: { dir: dir ? dir.slice() : [1, 0.6, 1], fit: null }, tools: Array.isArray(e.tools) ? e.tools.map(String) : [], notes: [], status: 'proposed', flags: [],
      why: 'added by hand: a step without parts', added: true,
    };
    if (Array.isArray(e.show) && e.show.length) s.show = e.show.map((c) => d.doc.chapters[d.chapterAt(c)].id);
    d.mine.add(s);
    d.byHand(s);
    d.steps.splice(i + (isStep(e.after) ? 1 : 0), 0, s);
    d.go = s.id;
    d.later(() => d.says.push(`New: ${d.nameNow(s)}.`));
  },

  remove(d, e) {
    const i = d.at(e.step);
    const s = d.steps[i];
    const n = unitsOf(s).length;
    if (n) refuse(`${cap(d.name(s))} has ${n === 1 ? 'a part' : n + ' parts'}, and a part cannot vanish from the manual. Move the parts to another step, or merge the step with the one before.`);
    if (d.steps.length === 1) refuse('This is the only step.');
    d.takeOut(s);
    d.steps.splice(i, 1);
    d.go = d.steps[Math.min(i, d.steps.length - 1)].id;
    const n2 = (s.cables || []).length;
    d.says.push(`${cap(d.name(s))} is gone${n2 ? `, and with it the ${n2 === 1 ? 'cable' : n2 + ' cables'} it lays` : ''}.`);
  },

  way(d, e) {
    const i = d.at(e.step);
    const s = d.steps[i];
    if (!unitsOf(s).length) refuse(`${cap(d.name(s))} has no parts, so nothing comes in.`);
    const units = e.units === undefined ? unitsOf(s) : d.unitsNamed(e.units, s.id);
    const picked = new Set(units);
    const parts = [];
    let said = '', changed = false;
    for (const p of s.parts) {
      const take = p.units.filter((u) => picked.has(u));
      if (!take.length) { parts.push(p); continue; }
      const m = d.mountOf.get(p);
      if (m && take.length < p.units.length) refuse(`${cap(d.name(s))} mounts ${d.built(m.source)} as one piece: all of it comes in the same way.`);
      const way = d.wayOf(p, take, e);
      said = way.said;
      const same = !p.via && way.motion === (p.motion === 'appear' ? 'appear' : 'slide') && way.from.every((x, k) => Math.abs(x - (p.from || [0, 0, 0])[k]) < 1e-9);
      if (same) { parts.push(p); continue; }
      changed = true;
      const fields = { from: way.from, motion: way.motion, spin: way.motion === 'slide' && (p.spin === true || (p.motion === 'appear' && take.every((u) => (d.byId.get(u) || {}).kind === 'fastener'))) };
      if (take.length < p.units.length) parts.push(d.entry(p, { units: p.units.filter((u) => !picked.has(u)) }));
      const turned = d.entry(p, { ...fields, units: take });
      delete turned.via; delete turned.with;                  // the new way is a straight one of its own
      parts.push(turned);
    }
    if (!changed) return;
    const c = d.own(i);
    c.parts = parts;
    d.byHand(c, { way: true });
    d.go = c.id;
    d.says.push(`${cap(d.name(s))}: ${units.length > 1 && units.length === unitsOf(s).length ? 'the parts' : d.list(units)} ${units.length === 1 ? said.replace(/^come /, 'comes ').replace(/^just appear /, 'just appears ') : said}.`);
  },

  set(d, e) {
    const i = d.at(e.step);
    const s = d.steps[i];
    const fields = EDITABLE.filter((f) => e[f] !== undefined && JSON.stringify(e[f]) !== JSON.stringify(s[f]));
    if (!fields.length) return;
    const c = d.own(i);
    for (const f of fields) c[f] = f === 'title' || f === 'text' ? String(e[f]) : JSON.parse(JSON.stringify(e[f]));
    const list = [...new Set([...(Array.isArray(s.edited) ? s.edited : []), ...fields])];
    c.edited = [...EDITABLE.filter((f) => list.includes(f)), ...list.filter((f) => !EDITABLE.includes(f))];
    d.go = c.id;
    d.says.push(`${cap(d.name(s))}: ${and(fields.map((f) => (f === 'camera' ? 'view' : f)))} changed.`);
  },

  approve(d, e) {
    const i = d.at(e.step);
    const s = d.steps[i], on = e.on !== false;
    if ((s.status === 'approved') === on) return;
    d.own(i).status = on ? 'approved' : 'proposed';
    d.go = s.id;
    d.says.push(`${cap(d.name(s))} is ${on ? 'approved' : 'proposed again'}.`);
  },

  look(d, e) {
    const wrong = lookProblems(e.look === undefined ? null : e.look);
    if (wrong.length) refuse(wrong[0] + '.');
    const now = Object.fromEntries(Object.entries(cleanLook(e.look, OF_A_MANUAL)).filter(([k, v]) => v !== START[k]));
    if (JSON.stringify(now) === JSON.stringify(d.doc.look || {})) return;
    const all = Object.entries(d.doc), place = (name) => all.findIndex(([k]) => k === name), at = place('look');
    if (!Object.keys(now).length) all.splice(at, 1);
    else if (at >= 0) all[at] = ['look', now];
    else all.splice(1 + Math.max(...['version', 'model', 'questions', 'answers', 'title', 'logo'].map(place)), 0, ['look', now]);      // with the name and the logo, where the planner puts it too
    d.doc = Object.fromEntries(all);
    d.says.push(Object.keys(now).length ? 'The manual has this look now, for every reader who has not chosen another one.' : 'The manual has its plain look again.');
  },

  release(d, e) {
    if (isStep(e.chapter)) {
      const k = d.chapterAt(e.chapter);
      if (!d.doc.chapters[k].pinned) {
        const mine = d.steps.map((s, i) => (s.chapter === d.doc.chapters[k].id && s.pinned && !s.added ? i + 1 : 0)).filter(Boolean);
        if (mine.length) refuse(`The chapter ${d.chapterName(d.doc.chapters[k].id)} itself was not moved by hand, but ${mine.length === 1 ? 'one of its steps was' : `${mine.length} of its steps were`}: release ${mine.join(',')}.`);
        return;
      }
      delete d.ownChapter(k).pinned;
      d.says.push(`The next plan decides again where the chapter ${d.chapterName(d.doc.chapters[k].id)} goes.`);
      return;
    }
    const i = d.at(e.step);
    const s = d.steps[i];
    if (s.added) refuse(`${cap(d.name(s))} was added by hand: the planner does not know it. Remove it if you do not want it.`);
    if (!s.pinned) return;
    delete d.own(i).pinned;
    d.go = s.id;
    d.says.push(`The next plan decides again about ${d.name(s)}: its parts and its place. Its title, text, view, notes and tools stay if you edited them.`);
  },
};

Object.assign(Draft.prototype, {
  /** Sentences that need the step numbers after the edit. */
  later(f) { (this.after = this.after || []).push(f); },
  nameNow(s) { return `step ${this.steps.findIndex((x) => x.id === s.id) + 1} "${s.title || s.id}"`; },

  /** Unit ids for a list of names; a CAD file or a shown name means every such part of the step, or of the only step that has it. */
  unitsNamed(refs, stepRef) {
    const list = Array.isArray(refs) ? refs : isStep(refs) ? [refs] : [];
    const inStep = isStep(stepRef) ? this.steps[this.at(stepRef)] : null;
    const here = inStep ? unitsOf(inStep) : null;
    const out = [];
    for (const r of list) {
      if (this.byId.has(r) || this.was.first.has(r)) {
        if (here && !here.includes(r)) refuse(`${cap(this.list([r]))} (${r}) is not in ${this.name(inStep)}.`);
        out.push(r);
        continue;
      }
      const like = String(r).toLowerCase().replace(/(\d)x(\d)/g, '$1\u00d7$2');
      const fits = (u) => { const p = this.part(u); return p.file === r || p.name.toLowerCase() === like || p.name.toLowerCase() === String(r).toLowerCase(); };
      const hits = (here || [...this.was.first.keys()]).filter(fits);
      if (!hits.length) refuse(inStep ? `${cap(this.name(inStep))} has no part "${r}".` : `There is no part "${r}".`);
      const where = new Set(hits.map((u) => this.was.first.get(u)));
      if (!here && where.size > 1) refuse(`"${r}" is in ${where.size} steps (${[...where].sort((a, b) => a - b).slice(0, 8).map((i) => i + 1).join(', ')}${where.size > 8 ? ', ...' : ''}): say which step they come from.`);
      out.push(...hits);
    }
    return [...new Set(out)];
  },

  /** The new way in for a parts entry: { from, motion, said }. */
  wayOf(p, units, e) {
    const now = p.motion !== 'appear' && Array.isArray(p.from) && len(p.from) > 1e-6 ? p.from : null;
    if (e.appear) return { from: [0, 0, 0], motion: 'appear', said: 'just appear in place' };
    let v = null, said = '';
    if (Array.isArray(e.from)) {
      v = e.from.map(Number);
      if (v.length !== 3 || !v.every(Number.isFinite) || len(v) < 1e-6) refuse('"from" wants three numbers in mm that are not all 0: where the parts start, seen from their place.');
      said = 'come in another way';
    } else if (e.axis !== undefined) {
      const named = /^([+-]?)([xyz])$/i.exec(String(e.axis));
      const a = named ? [0, 0, 0] : Array.isArray(e.axis) ? e.axis.map(Number) : null;
      if (named) a['xyz'.indexOf(named[2].toLowerCase())] = named[1] === '-' ? -1 : 1;
      if (!a || a.length !== 3 || !a.every(Number.isFinite) || len(a) < 1e-6) refuse('"axis" is x, y or z, with a minus for the other side, or three numbers.');
      const far = now ? len(now) : this.farOf(units);
      v = a.map((x) => (x / len(a)) * far);
      said = 'come in along another axis';
    } else if (e.flip) {
      if (!now) refuse('These parts just appear, so there is no other side. Choose an axis first.');
      v = now.map((x) => -x);
      said = 'come in from the other side';
    } else if (e.distance !== undefined) {
      if (!now) refuse('These parts just appear, so there is no distance. Choose an axis first.');
      v = now;
    } else refuse('Say how the parts come in: from the other side, along an axis, over which distance, or just appear.');
    if (e.distance !== undefined) {
      const far = Number(e.distance);
      if (!(far > 0 && far <= 2000)) refuse('The distance is a number of millimetres between 1 and 2000.');
      const l = len(v);
      v = v.map((x) => (x / l) * far);
      said = (said ? said + ', ' : 'come in ') + `from ${Math.round(far)} mm away`;
    }
    return { from: round2(v), motion: 'slide', said };
  },

  /** How far away parts start when nothing says it: a bit more than their own size. */
  farOf(units) {
    let far = 40;
    for (const u of units) { const b = (this.byId.get(u) || {}).box; if (b) far = Math.max(far, 1.2 * Math.max(...[0, 1, 2].map((k) => b[1][k] - b[0][k]))); }
    return Math.min(200, far);
  },
});

/**
 * The chapter a step at place i enters when it is moved over a chapter boundary towards place j (its neighbour): the
 * chapter of the step there, or a chapter without steps that the file lists between the two. A chapter of one step (an
 * action: "Calibrate the motors") is empty once that step is moved out, and this is the way back into it.
 */
export function chapterAcross(doc, i, j) {
  const S = doc.steps;
  const order = (doc.chapters || []).map((c) => c.id);
  const a = order.indexOf(S[i].chapter), b = order.indexOf(S[j].chapter), d = j < i ? -1 : 1;
  if (a >= 0 && b >= 0 && (b - a) * d > 1) {
    const used = new Set(S.map((x) => x.chapter));
    for (let k = a + d; k !== b; k += d) if (!used.has(order[k])) return order[k];
  }
  return S[j].chapter;
}

/** "4 × M3×8 screws" in a title or text follows the number of parts; a part that left and is still named is pointed out. */
function recount(d, s, old, now, quiet = false) {
  for (const g of old) {
    const n = now.get(g.file) || 0;
    if (n === g.n) continue;
    const said = `${g.n} \u00d7 ${g.name}`;
    for (const f of ['title', 'text']) {
      const t = String(s[f] || '');
      if (n > 0 && t.includes(said)) s[f] = t.split(said).join(`${n} \u00d7 ${g.name}`);
      else if (n > 0) s[f] = countInserts(t, g, n);
    }
    if (n === 0 && !quiet && [s.title, s.text].some((t) => String(t || '').toLowerCase().includes(g.name.toLowerCase()))) {
      d.look.push(`${cap(d.name(s))} still names the ${g.name}: look at its title and its text.`);
      (d.pointedOut = d.pointedOut || new Set()).add(`${s.id}|${g.name.toLowerCase()}`);
    }
  }
}

/** The planner's words for heat-set inserts do not carry the name of the part: "Press 8 heat-set inserts into ..", "8 \u00d7 (M3) brass heat-set inserts". */
function countInserts(t, g, n) {
  if (!/heat-set insert/i.test(g.name)) return t;
  return t.replace(new RegExp(`(^|[^\\d.,])${g.n}( \u00d7)?((?: M[\\d.]+)?(?: brass)? heat-set insert)s?(?![a-z])`, 'g'), (all, a, times, words) => `${a}${n === 1 && !times ? 'a' : n + (times || '')}${words}${n === 1 ? '' : 's'}`);
}

/** Screws of one kind sent to a step one by one, all from the same side: one entry again, so that they come in together with one "4 \u00d7". */
function together(d, old, came, first) {
  const file = (p) => { const f = new Set(p.units.map((u) => d.part(u).file)); return !d.mountOf.has(p) && f.size === 1 && d.part(p.units[0]).hard ? [...f][0] : null; };
  const bare = (p) => JSON.stringify({ ...p, units: 0 }), list = old.slice(), rest = [];
  for (const p of came) {
    const k = file(p) ? list.findIndex((o) => file(o) === file(p) && bare(o) === bare(p)) : -1;
    if (k >= 0) list[k] = d.entry(list[k], { units: [...list[k].units, ...p.units] }); else rest.push(p);
  }
  return first ? [...rest, ...list] : [...list, ...rest];      // what came earlier still comes first
}

/** Steps whose last part went elsewhere go; what the owner wrote on them goes to the step the parts went to. */
function dropEmpty(d, ids, to) {
  for (const id of ids) {
    const i = d.steps.findIndex((s) => s.id === id);
    if (i < 0) continue;
    const s = d.steps[i];
    const own = (s.notes || []).filter((n) => n && (n.confirmed || !['inferred', undefined, null].includes(n.source)));
    const k = to ? d.steps.findIndex((x) => x.id === to.id) : -1;
    if (own.length && k >= 0) { const c = d.own(k); c.notes = [...(c.notes || []), ...own]; }
    const seen = (s.pictures || []).filter((x) => k >= 0 && !(d.steps[k].pictures || []).some((y) => y.file === x.file));
    if (seen.length) { const c = d.own(k); c.pictures = [...(c.pictures || []), ...seen]; }
    const pages = (s.links || []).filter((x) => k >= 0 && !(d.steps[k].links || []).some((y) => y.url === x.url));
    if (pages.length) { const c = d.own(k); c.links = [...(c.links || []), ...pages]; }
    d.steps.splice(d.steps.findIndex((x) => x.id === id), 1);
    d.says.push(`${cap(d.name(s))} has no parts left and is gone.`);
  }
}

// ------------------------------------------------------------------ after every edit: what follows by itself, and the checks
function settle(d) {
  const { before, was } = d;
  inOnePiece(d);
  orderChapters(d);
  mountsFollow(d);
  contextsFollow(d);

  // nothing is lost, nothing is there twice
  const now = readParts(d.doc);
  const gone = [...was.first.keys()].filter((u) => !now.first.has(u));
  if (gone.length) refuse(`${cap(d.list(gone))} would be in no step any more.`);
  const ids = new Set();
  for (const s of d.steps) { if (ids.has(s.id)) refuse(`Two steps would have the id "${s.id}".`); ids.add(s.id); }
  // a part of the machine must still be there at the end
  const lostBefore = lostAtTheEnd(before), lostNow = lostAtTheEnd(d.doc);
  const lost = [...lostNow.keys()].filter((u) => !lostBefore.has(u) && was.first.has(u));
  if (lost.length) {
    const c = lostNow.get(lost[0]);
    refuse(`${cap(d.list(lost))} would be missing on the machine: nothing after the chapter ${d.chapterName(c)} shows what is put on there${optionalOf(d.chapter(c)) !== null ? ', because that chapter is optional' : ''}.`);
  }
  // what the readers say about the file, before and after
  const key = (p) => `${p.level}|${p.step || ''}|${p.text}`;
  const hintKey = (h) => h.step + '|' + h.text.replace(/ step \d+ /, ' ');
  const a = planOf(before, d.model), b = planOf(d.doc, d.model);
  const known = new Set(a.problems.map(key)), hints = new Set(a.hints.map(hintKey));
  for (const p of b.problems.filter((x) => !known.has(key(x)))) {
    if (p.level === 'error') refuse(`This would break the steps file: ${p.step ? p.step + ': ' : ''}${p.text}.`);
    if (/has no steps$/.test(p.text)) d.look.push(`The ${p.text.replace(/ \([^()]*\) has no steps$/, ' has no steps now')}.`);
    else d.look.push(`${p.step ? p.step + ': ' : ''}${p.text}.`);
  }
  const no = new Map(d.steps.map((s, i) => [s.id, i + 1]));
  for (const h of b.hints.filter((x) => !hints.has(hintKey(x)))) d.look.push(`Step ${no.get(h.step)} may come too early now: ${h.text}.`);
  if (TEXT_FOLLOWS.has(d.kind)) {
    // a title or a text that names a part which is not there at that point any more: the step was moved above it, it
    // went into an earlier step, or the part went to a later one
    const named = namedNotThere(d, before), fresh = [...namedNotThere(d, d.doc)].filter(([k]) => !named.has(k) && !(d.pointedOut || new Set()).has(k)).map(([, x]) => x);
    for (const x of fresh.slice(0, NAMED_SHOWN)) {
      const s = d.steps[no.get(x.step) - 1];
      d.look.push(`Step ${no.get(x.step)} "${s.title || s.id}" names the ${x.name}, which is not there at that point (it is put on in step ${x.at + 1}): look at its title and its text.`);
    }
    if (fresh.length > NAMED_SHOWN) d.look.push(`${fresh.length - NAMED_SHOWN} more ${fresh.length - NAMED_SHOWN === 1 ? 'text names a part that is' : 'texts name parts that are'} not there at that point: step ${and([...new Set(fresh.slice(NAMED_SHOWN).map((x) => String(no.get(x.step))))])}.`);
  }
  for (const f of d.after || []) f();
  d.says.push(...(d.follow || []));
}

const TEXT_FOLLOWS = new Set(['move', 'move chapter', 'parts', 'split', 'merge']);      // edits after which a text may name what is not there
const NAMED_SHOWN = 3;

/**
 * The names of parts that a step's title or text uses although no part of that name is there at that point: not on the
 * machine while the step plays and not put on by it, while another step does put one on.
 * -> Map("step id|name" -> { step, name, at }); at: the place (from 0) of the first step that puts such a part on.
 * A name counts as a whole word (also with a plural s); a longer name is looked for first, so that "base plate" is not
 * taken for the "plate".
 */
function namedNotThere(d, doc) {
  const { plan } = planOf(doc, d.model);
  if (!d.shownAs) {
    d.shownAs = new Map();                                // name in small letters -> { name, units: [index] }
    for (const u of d.model.units) {
      if (u.cable) continue;
      const name = d.part(u.id).name, key = String(name).toLowerCase();
      if (key.length < 3 || !/[a-z]/.test(key)) continue;
      if (!d.shownAs.has(key)) d.shownAs.set(key, { name, units: [] });
      d.shownAs.get(key).units.push(u.index);
    }
    d.shownNames = [...d.shownAs.keys()].sort((a, b) => b.length - a.length || byCode(a, b));
  }
  const out = new Map();
  plan.steps.forEach((s) => {
    let t = ` ${s.src.title || ''} \n ${s.src.text || ''} `.toLowerCase();
    if (!t.trim()) return;
    let there = null;
    for (const key of d.shownNames) {
      let hit = false;
      for (let at = t.indexOf(key); at >= 0; at = t.indexOf(key, at + key.length)) {
        if (/[a-z0-9]/.test(t[at - 1]) || !/^(s|es)?([^a-z0-9]|$)/.test(t.slice(at + key.length, at + key.length + 3))) continue;
        hit = true;
        t = t.slice(0, at) + ' '.repeat(key.length) + t.slice(at + key.length);
      }
      if (!hit) continue;
      const e = d.shownAs.get(key), placed = e.units.filter((ui) => plan.firstStep[ui] >= 0);
      if (!placed.length) continue;                         // no step puts one on: nothing an edit of the order could mend
      if (!there) there = new Set([...s.home, ...s.own]);
      if (e.units.some((ui) => there.has(ui))) continue;
      out.set(`${s.src.id}|${key}`, { step: s.src.id, name: e.name, at: Math.min(...placed.map((ui) => plan.firstStep[ui])) });
    }
  });
  return out;
}

/** What plan.js says about a file: read once per document, a document never changes. */
const plans = new WeakMap();
function planOf(doc, model) {
  const have = plans.get(doc);
  if (have && have.model === model) return have;
  const plan = buildPlan(doc, model.units, model.mates);
  const p = { model, problems: plan.problems, hints: plan.hints, plan };
  plans.set(doc, p);
  return p;
}

/** The steps of a chapter follow each other. */
function inOnePiece(d) {
  const runs = (steps) => { const r = []; for (const s of steps) if (r[r.length - 1] !== s.chapter) r.push(s.chapter); return r; };
  const twice = (r) => r.filter((c, k) => r.indexOf(c) !== k);
  const old = new Set(twice(runs(d.before.steps)));
  const bad = twice(runs(d.steps)).find((c) => !old.has(c));
  if (bad) refuse(`The chapter ${d.chapterName(bad)} would be cut in two: its steps must follow each other.`);
}

/** The list of chapters follows the order of the steps; a chapter without steps stays after the one it followed. */
function orderChapters(d) {
  const order = [];
  for (const s of d.steps) if (!order.includes(s.chapter)) order.push(s.chapter);
  const used = new Set(order);
  let prev = null;
  const after = new Map();                                   // chapter without steps -> the chapter it followed
  for (const c of d.doc.chapters) { if (!used.has(c.id)) after.set(c.id, prev); prev = c.id; }
  const ids = order.slice();
  for (const [c, p] of after) ids.splice(p === null ? 0 : ids.indexOf(p) + 1, 0, c);
  const byId = new Map(d.doc.chapters.map((c) => [c.id, c]));
  if (ids.some((c, k) => !d.doc.chapters[k] || d.doc.chapters[k].id !== c) && ids.every((c) => byId.has(c))) d.doc.chapters = ids.map((c) => byId.get(c));
}

/** Every step that mounts a finished sub-assembly comes after it was built and lists exactly what its chapter holds. */
function mountsFollow(d) {
  const lastOf = new Map(d.steps.map((s, i) => [s.chapter, i]));
  const firstOf = new Map();
  d.steps.forEach((s, i) => { if (!firstOf.has(s.chapter)) firstOf.set(s.chapter, i); });
  const content = new Map(), listed = new Map();              // chapter -> units it lists; unit -> first step
  const empty = [];
  d.mounts = [];
  d.follow = d.follow || [];
  for (let i = 0; i < d.steps.length; i++) {
    let s = d.steps[i];
    const mine = content.get(s.chapter) || new Set();
    content.set(s.chapter, mine);
    const parts = [];
    for (const p0 of s.parts || []) {
      let p = p0;
      const m = d.mountOf.get(p);
      if (m && m.source !== m.chapter) {                      // (m.source === m.chapter: a fault the file had before; left as it is)
        if (s.chapter === m.source) refuse(`${cap(d.name(s))} mounts ${d.built(m.source)}, so it cannot be in the chapter that builds it (${d.chapterName(m.source)}).`);
        if ((lastOf.has(m.source) ? lastOf.get(m.source) : -1) > i) {
          const nos = d.steps.filter((x) => x.chapter === m.source).map((x) => d.no.get(x.id)).filter(Boolean);
          refuse(`${cap(d.name(s))} mounts ${d.built(m.source)}, so it must come after it is built: chapter ${d.chapterName(m.source)}${nos.length ? `, ${nos.length === 1 ? 'step ' + nos[0] : `steps ${Math.min(...nos)} to ${Math.max(...nos)}`}` : ''}.`);
        }
        if (optionalOf(d.chapter(m.source)) !== null && optionalOf(d.chapter(s.chapter)) === null && optionalOf(d.chapter(m.chapter)) !== null) refuse(`${cap(d.name(s))} mounts ${d.built(m.source)}, which is optional, so it cannot be in the chapter ${d.chapterName(s.chapter)}, which everybody builds. Move the chapter ${d.chapterName(m.chapter)} instead.`);
        const holds = content.get(m.source) || new Set();
        let list = p.units.filter((u) => holds.has(u) || m.extra.has(u));
        if (m.whole) {
          const have = new Set(list);
          list.push(...[...holds].filter((u) => !have.has(u)));
          if (m.sorted) list = list.slice().sort(byCode);
        }
        if (list.length !== p.units.length || list.some((u, k) => u !== p.units[k])) {
          if (!list.length) { d.follow.push(`${cap(d.name(s))} has nothing left to mount.`); continue; }
          if (list.length !== p.units.length) d.follow.push(`${cap(d.name(s))} follows: it now mounts ${list.length} parts, not ${p.units.length}.`);
          p = d.entry(p, { units: list });
        }
        d.mounts.push({ chapter: s.chapter, source: m.source, units: p.units, was: m });
      } else if (!m) {
        for (const u of p.units || []) if (listed.has(u) && listed.get(u) !== i) refuse(`${cap(d.list([u]))} (${u}) would be put on twice: in ${d.name(d.steps[listed.get(u)])} and in ${d.name(s)}.`);
      }
      parts.push(p);
    }
    if (parts.length !== (s.parts || []).length || parts.some((p, k) => p !== s.parts[k])) {
      s = d.own(i);
      s.parts = parts;
      if (!parts.length) empty.push(s.id);
    }
    for (const u of unitsOf(s)) { mine.add(u); if (!listed.has(u)) listed.set(u, i); }
  }
  dropEmpty(d, empty, null);
}

/** The context of every chapter follows the order of the chapters and the steps that mount what a chapter builds. */
function contextsFollow(d) {
  const old = d.before.chapters, now = d.doc.chapters;
  const was = new Map(old.map((c, i) => [c.id, i])), pos = new Map(now.map((c, i) => [c.id, i]));
  const ctx = new Map(now.map((c) => [c.id, (c.context || []).slice()]));
  const bench = new Set(d.mounts.map((m) => m.source));
  const benchWas = new Set(d.was.mounts.map((m) => m.source));
  // two chapters of the machine that changed places: the later one shows the earlier one now
  for (const y of now) for (const x of (y.context || [])) {
    if (!pos.has(x) || !(was.get(x) < was.get(y.id)) || !(pos.get(x) > pos.get(y.id)) || bench.has(x)) continue;
    ctx.set(y.id, ctx.get(y.id).filter((c) => c !== x));
    if (optionalOf(y) === null && !ctx.get(x).includes(y.id)) ctx.get(x).push(y.id);
  }
  // an optional chapter that now comes after a chapter of the machine shows it (no other chapter shows an optional one, so
  // the pair is not found above)
  const puts = new Set(d.steps.filter((s) => unitsOf(s).length).map((s) => s.chapter));
  for (const x of now) for (const y of now) {
    if (optionalOf(x) === null || bench.has(x.id) || optionalOf(y) !== null || bench.has(y.id) || !puts.has(y.id)) continue;
    if (was.get(x.id) < was.get(y.id) && pos.get(x.id) > pos.get(y.id) && !ctx.get(x.id).includes(y.id)) ctx.get(x.id).push(y.id);
  }
  // a chapter that mounts a sub-assembly shows the chapters that built its parts
  const placed = new Map();
  for (const s of d.steps) for (const u of unitsOf(s)) if (!placed.has(u)) placed.set(u, s.chapter);
  for (const m of d.mounts) {
    for (const c of new Set([...m.units.map((u) => placed.get(u)), m.source])) {
      if (c === m.chapter || ctx.get(m.chapter).includes(c)) continue;
      if (m.was.chapter === m.chapter && m.was.missing.has(c)) continue;      // a gap the file had before this edit
      ctx.get(m.chapter).push(c);
    }
  }
  // what a bench chapter builds is on the machine from the chapter that mounts it on, not before
  const arrives = (b, x, mounts, order, of, seen = new Set()) => !seen.has(b) && mounts.some((m) => m.source === b && (m.chapter === x ||
    (order.get(m.chapter) < order.get(x) && of(x).includes(m.chapter) && (!mounts.some((k) => k.source === m.chapter) || arrives(m.chapter, x, mounts, order, of, new Set([...seen, b]))))));
  const oldCtx = (x) => { const c = old[was.get(x)]; return (c && c.context) || []; };
  for (const c of now) {
    const list = ctx.get(c.id);
    const keep = list.filter((b) => !(bench.has(b) || benchWas.has(b)) || arrives(b, c.id, d.mounts, pos, (x) => ctx.get(x) || []) ||
      (oldCtx(c.id).includes(b) && !arrives(b, c.id, d.was.mounts, was, oldCtx)));
    ctx.set(c.id, keep);
  }
  // what a chapter is built instead of is never shown with it
  now.forEach((c, k) => { const list = ctx.get(c.id).filter((b) => !insteadOf(c).includes(b)); if (JSON.stringify(list) !== JSON.stringify(c.context || [])) d.ownChapter(k).context = list; });
}

// ------------------------------------------------------------------ the way in from outside
const QUIET = new Set(['set', 'approve', 'release', 'rename chapter', 'look']);       // no part and no order changes: nothing to check

export function applyEdit(doc, edit, model) {
  if (!edit || typeof edit !== 'object' || !Object.prototype.hasOwnProperty.call(EDITS, edit.do)) refuse(`I do not know this edit: ${edit && edit.do ? `"${edit.do}"` : JSON.stringify(edit)}. There are: ${Object.keys(EDITS).join(', ')}.`);
  const d = new Draft(doc, model);
  d.kind = edit.do;
  EDITS[edit.do](d, edit);
  const touched = d.steps.length !== doc.steps.length || d.steps.some((s, i) => s !== doc.steps[i]) || d.doc.chapters.some((c, i) => c !== doc.chapters[i]) || d.doc !== d.start;
  if (!touched) return { doc, says: ['Nothing changed: it is like that already.'], look: [], changed: [], go: null, numbers: numbersOf(doc, doc), same: true };
  if (!QUIET.has(edit.do)) settle(d);
  const old = new Map(doc.steps.map((s, i) => [s.id, { s, i }]));
  // steps whose own content or chapter changed, or that are new; a step that only got another number is not listed
  const changed = d.steps.filter((s) => !old.has(s.id) || old.get(s.id).s !== s).map((s) => s.id);
  return { doc: d.doc, says: d.says, look: [...new Set(d.look)], changed, go: d.go, numbers: numbersOf(doc, d.doc), same: false };
}

const STEP_REFS = ['step', 'steps', 'after', 'before', 'from', 'to', 'at', 'into'];

/** Several edits one after another. Numbers name the steps as they are numbered before the first edit. */
export function applyEdits(doc, list, model) {
  if (!Array.isArray(list)) refuse('A list of edits is wanted.');
  const idOf = (r) => {
    const n = typeof r === 'number' ? r : typeof r === 'string' && /^\d+$/.test(r) && !doc.steps.some((s) => s.id === r) ? parseInt(r, 10) : null;
    if (n === null) return r;
    if (!(n >= 1 && n <= doc.steps.length)) refuse(`There is no step ${n}: the manual has ${doc.steps.length} steps.`);
    return doc.steps[n - 1].id;
  };
  let now = doc;
  const says = [], looks = [], changed = new Set();
  let go = null;
  list.forEach((edit, k) => {
    const e = { ...edit };
    for (const f of STEP_REFS) {
      if (e[f] === undefined || e.do === 'move chapter' || e.do === 'rename chapter' || (f === 'to' && e.do === 'move') || (f === 'from' && Array.isArray(e[f]))) continue;
      e[f] = Array.isArray(e[f]) ? e[f].map(idOf) : idOf(e[f]);
    }
    let r;
    try { r = applyEdit(now, e, model); } catch (err) {
      if (err instanceof Refused && list.length > 1) throw new Refused(`Edit ${k + 1} of ${list.length}: ${err.message}`);
      throw err;
    }
    now = r.doc;
    says.push(...r.says);
    looks.push(...r.look);
    for (const id of r.changed) changed.add(id);
    if (r.go) go = r.go;
  });
  const have = new Set(now.steps.map((s) => s.id));
  return { doc: now, says, look: [...new Set(looks)], changed: [...changed].filter((id) => have.has(id)), go, numbers: numbersOf(doc, now), same: now === doc };
}

/**
 * Directions parts could come in from, for a menu: unit vectors in CAD axes, the way they come in now first, then its
 * other side, then the axes the CAD gives them (concentric mates, their own axes), then the axes of the model.
 */
export function waysFor(model, units, now) {
  const out = [];
  const add = (v) => { const l = v ? len(v) : 0; if (!(l > 1e-6)) return; const n = v.map((x) => x / l); if (!out.some((o) => o[0] * n[0] + o[1] * n[1] + o[2] * n[2] > 0.985)) out.push(n); };
  const both = (v) => { add(v); if (v) add(v.map((x) => -x)); };
  both(now);
  const set = new Set(units);
  for (const m of model.mates) {
    if (m.type !== 1) continue;
    for (const [s, o] of [[m.a, m.b], [m.b, m.a]]) if (set.has(s.unit) && !set.has(o.unit)) both(s.dir);
  }
  const lead = model.units.filter((u) => set.has(u.id)).sort((a, b) => size(b) - size(a))[0];
  const M = lead && lead.info && lead.info.matrix;
  if (Array.isArray(M) && M.length === 16) for (const k of [2, 1, 0]) both([M[k], M[4 + k], M[8 + k]]);
  else for (const k of [2, 1, 0]) both([0, 1, 2].map((x) => (x === k ? 1 : 0)));
  return out;
}
const size = (u) => (u.box ? [0, 1, 2].reduce((v, k) => v * Math.max(0.1, u.box[1][k] - u.box[0][k]), 1) : 0);
