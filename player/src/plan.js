// How a steps file is read, as pure functions: no three.js, no DOM, no state between calls.
//
//   buildPlan(doc, units, mates)  -> index of the steps file: per step its entries, the units shown at
//                                    home, timing, and a list of problems found in the file
//   evaluate(plan, i, t, out)     -> what every unit does at time t (0..1) of step i
//   fitBoxes(plan, i)             -> the boxes the camera should frame for step i (CAD mm)
//
// Visibility rule: while a step of chapter C plays, a unit is shown at home if an
// earlier step whose chapter is C, or is listed in C's context, lists it. The step's own units animate.
// Everything else is hidden. A step may list units that an earlier chapter placed: they then move as one
// rigid body (a finished sub-assembly being mounted), and from then on they count as listed in C.
// One refinement, so that a sub-assembly can be mounted in the middle of a chapter: units that a context
// chapter built and that a LATER step of C mounts are not shown in C before that step (a sub-assembly
// that is about to be brought to the machine cannot already sit on it).
//
// A chapter may carry "result": a short noun phrase for the thing it builds ("motor unit"), written for
// chapters whose finished work a later step mounts as one piece. Readers name the mounted sub-assembly by it
// (names.js, subAssembly); a file without it still plays, the sub-assembly is then named after its chapter.
//
// A step may have no parts ("parts": []): an action without a new part (calibrate, check, grease). It shows
// what the rule above shows, nothing moves, and the view frames everything that is shown unless camera.fit says otherwise.
// A step may carry "show": [chapter ids]: for this step only, the finished work of those chapters (every unit their
// steps list) is shown as well, at its place in the model, whatever the chapter's context says, and it is framed. It
// comes up while the camera arrives. It is not "listed" by the step: the steps after it show what they would have shown
// without it. Each shown chapter is one entry of the step's `names`: readers label it in the picture ("Motor unit").
//
// A step that lists units an earlier step placed moves them as one piece, whatever chapters built them (a
// module that continues another, "motor" then "motor with gearbox"). partsList() names such a piece after the LAST
// chapter, in file order before the step, that built or moved any of its units.
//
// A step with "show" may carry "places": { <chapter id>: { "matrix": [16 numbers], "box": [[min],[max]] } }: for this step
// only, the finished work of that chapter stands somewhere else than in the model (six motors side by side on the bench).
// The matrix is a rigid move in CAD mm, row by row, on top of the place in the model; the box is where the group then is.
//
// CABLES. The file may carry "cables": [{ "id", "name", "d", "colour", "points", "on", ... }], ways drawn as tubes; they are
// no parts of the model. A step's "cables": [ids] lays them: they grow along their way, before the step's parts come. A cable
// that starts ("on") at a part which slides in in the same step is plugged in already and comes in with it; if it continues a
// cable that is there, it stays joined to that one and is drawn along by its other end. "held": true says the same of a cable
// that lies in a hole or is plugged in elsewhere before the part comes: its end away from the part stays, and what leads it on
// is there from the start. What leads another such cable on grows after the parts, and so does a cable on a part that only
// fades in. From then on a cable is in the picture wherever its part is, and
// moves with it. "continues": <id> marks a piece that leads another on (no new part, unless "new part": true), "instead of":
// <id> takes that one away (the loose end that now lies in its channel). "label" is written beside it in its step, at
// "label at" of its way (0..1). "pair": <colour> makes it two wires side by side, each "d" thick, the first in "colour" and the
// second in this one; "twist": <mm> winds them around each other once in that length. "plug at start" and "plug at end":
// [width, thickness, length] draw a housing at that end of the way, its length back along the cable, in "plug colour".
// "side at start" and "side at end": [x, y, z], the direction in which the first wire of a pair lies at that end, seen from
// the line, and along which the width of a plug runs there; a twist is rounded to the nearest turn that fits both.
// A cable laid in an optional chapter is there only where that chapter is: afterwards it is gone like the chapter's parts, and
// the loose end it took away is back.
//
// PARTS THAT ARE TAKEN OUT AGAIN. A parts entry may carry "out": true: its units were put in by an earlier step and are taken
// out in this one (screws that hold a board until its cover goes on, a transport lock). They leave along "from", the way such
// parts come in, turning the other way if the entry spins, and from the next step on they are in no picture, whatever the
// chapters' contexts say; the finished machine is shown without them (plan.replaced), the list of all parts counts them.
// A unit may stand in an entry that moves it and in an "out" entry of the same step: it comes in with what it sits on,
// then it leaves. partsList() gives such units a row of their own, marked `out`.
//
// A step's camera may carry "up": [x, y, z], a direction in CAD axes that points up on the screen for
// this step; without it the model's up does. Meant for small bench builds that sit tilted in the machine.
//
// A step may carry "closeup": false (never), true (always) or { "units": [ids] } (what it shows): what the author says about the
// close-up of small parts that the picture has in a corner (closeupOf; lensOf in main.js places it). And "turn": false (say
// nothing) or a sentence: what the page says about turning the assembly over, instead of what it works out itself (turnOf).
//
// A chapter may carry "optional": "<the condition, one sentence>" ("Only if the table is turned by a
// motor."). It plays at its place like any chapter; readers mark it and its steps as optional and show the condition
// (optionalOf). Its parts are not shown afterwards because no later chapter has it in its context: that is the writer's
// part of it, and a chapter that is not optional itself but shows an optional one is reported as a problem.
// An optional chapter may carry "instead of": [chapter ids] (insteadOf): its parts take the place of what those chapters
// built (a tool where the cover plate sits). The writer leaves those chapters out of its context, so their parts are
// not shown while it is built; readers leave ITS parts out of the picture of the finished machine, which shows what
// everybody builds (plan.replaced).
import { lookProblems } from './look.js';
import { countWords as words, key, say } from './lang.js';

export const CAM_S = 0.8;        // seconds: camera travels to the step's view, the step's parts wait at their start
export const ENTRY_S = 1.2;      // seconds per parts entry; entries play one after another
export const HOLD_S = 0.5;       // seconds of rest at the end
export const MAX_MOVE_S = 6.0;   // many entries are squeezed into this
export const SPIN_TURNS = 3;     // screws turn this often while they arrive
export const CABLE = 'cable:';    // in front of a cable's id, so that it is never taken for a unit of the model
const TRAILS_PER_ENTRY = 12;     // more units than this in one entry share one trail

// Serious doubts: a flag that starts with one of these keywords and a colon. Every other flag is minor.
const SERIOUS_RE = /^(BLOCKED|CANNOT REACH|CLOSED IN|NOT HELD):\s*([\s\S]*)$/;
const SERIOUS_WORDS = { 'BLOCKED': key('no free way in'), 'CANNOT REACH': key('cannot be reached'), 'CLOSED IN': key('closed in'), 'NOT HELD': key('not held') };

/** The serious doubts among a step's flags: [{ key, label, text, flag }]. */
export function seriousFlags(src) {
  const out = [];
  for (const f of (src && src.flags) || []) {
    const m = typeof f === 'string' ? SERIOUS_RE.exec(f) : null;
    if (m) out.push({ key: m[1], label: say(SERIOUS_WORDS[m[1]]), text: m[2].trim(), flag: f });
  }
  return out;
}

/**
 * Whether a chapter is optional: null when it is not, else the condition as one line of text
 * ("Only if the table is turned by a motor."), which is '' when the file says only `"optional": true`.
 */
export function optionalOf(chapter) {
  const o = chapter ? chapter.optional : undefined;
  if (typeof o === 'string' && o.trim()) return o.replace(/\s+/g, ' ').trim();
  return o === true ? '' : null;
}

/** The chapters an optional chapter is built instead of: their ids, [] for every other chapter. */
export function insteadOf(chapter) {
  const x = chapter ? chapter['instead of'] : undefined;
  return optionalOf(chapter) !== null && Array.isArray(x) ? x.filter((c) => typeof c === 'string') : [];
}

/** Counts for the whole manual: steps, approved, proposed (not approved), and proposed steps with a serious doubt. */
export function manualState(doc) {
  const st = { total: 0, approved: 0, proposed: 0, doubts: 0 };
  for (const s of (doc && doc.steps) || []) {
    st.total++;
    if (s.status === 'approved') st.approved++;
    else { st.proposed++; if (seriousFlags(s).length) st.doubts++; }
  }
  return st;
}

const PITCHES = new Set([0.2, 0.25, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.75, 0.8, 1, 1.25, 1.5, 1.75, 2]);
/** Thread and length in the name of a screw ("M4\u00d712", "DIN912_M3x0.5x12"): [4, 12], or null. named_size() in tools/plan_steps.py reads a name the same way. */
function sizeOf(name) {
  const n = String(name || '').replace(/\^.*$/, '').toLowerCase().replace(/\u00d7/g, 'x'), number = (x) => parseFloat(x.replace(',', '.'));
  const m = /(?:^|[^a-z0-9])m(\d{1,2}(?:[.,]\d)?)(?!\d)((?:\s*[x*_\- ]\s*\d{1,3}(?:[.,]\d+)?)*)/.exec(n) || /^b18[\d.]*m?\s*-\s*(\d{1,2}(?:[.,]\d)?)((?:\s*x\s*\d{1,3}(?:[.,]\d+)?)+)/.exec(n);
  if (!m) return null;
  const thread = number(m[1]), rest = (m[2].match(/\d{1,3}(?:[.,]\d+)?/g) || []).map(number);
  if (rest.length > 1 && PITCHES.has(rest[0]) && rest[0] < 0.5 * thread) rest.shift();
  return thread >= 1 && thread <= 24 && rest[0] >= 2 && rest[0] <= 300 ? [thread, rest[0]] : null;
}
/** The sizes a text names: Map("4 12" -> as it is written). A thread alone (M4) is no size. */
function sizesIn(text) {
  const out = new Map();
  for (const [, , as] of String(text || '').matchAll(/(^|[^a-z0-9])(m\d{1,2}(?:[.,]\d)?(?:\s*[x*\u00d7]\s*\d{1,3}(?:[.,]\d+)?)+)/gi)) { const x = sizeOf(as); if (x && !out.has(x.join(' '))) out.set(x.join(' '), as); }
  return out;
}

/**
 * Steps whose title or text names a screw size that none of their parts has, while a screw with that thread that goes in or comes out
 * there is not named: the words are older than the screw, as in an approved step after the CAD has changed. [{ n: number of the step, text }]
 * units: those of parts.json. other_sizes() in tools/plan_steps.py is the same for the planner.
 */
export function otherSizes(doc, units) {
  const names = (doc && doc.names) || {}, byId = new Map(units.map((u) => [u.id, u])), there = new Set(), out = [];
  const shown = (f) => (Object.prototype.hasOwnProperty.call(names, f) && names[f] && names[f].name) || f, isScrew = (u) => u.kind === 'fastener';
  const size = (u) => (sizeOf(shown(u.file)) || sizeOf(u.file) || []).join(' ');
  const beside = new Set(units.filter((u) => !isScrew(u)).flatMap((u) => [shown(u.file), u.file]).filter((n) => !/screw|bolt/i.test(n)).flatMap((n) => [...sizesIn(n).keys(), (sizeOf(n) || []).join(' ')]));      // a standoff M3 x 6, M3_6mm
  const thread = (x) => x.split(' ')[0], list = (a) => a.join(' and ');
  ((doc && doc.steps) || []).forEach((s, i) => {
    const [ins, outs] = [false, true].map((away) => (s.parts || []).filter((p) => (p.out === true) === away).flatMap((p) => p.units || []).map((id) => byId.get(id)).filter(Boolean));
    const [here, fresh] = [[...ins, ...outs], [...ins.filter((u) => !there.has(u.id)), ...outs]].map((some) => new Set(some.filter(isScrew).map(size).filter(Boolean))), odd = new Map();
    for (const u of ins) there.add(u.id);
    for (const f of ['title', 'text']) {
      const said = sizesIn(s[f]), own = [...fresh].filter((x) => !said.has(x));
      const wrong = [...said.keys()].filter((x) => !here.has(x) && !beside.has(x) && own.some((y) => thread(y) === thread(x)));
      if (!wrong.length) continue;
      const k = JSON.stringify([list(wrong.map((x) => said.get(x))), list(own.filter((y) => wrong.some((x) => thread(x) === thread(y))).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((y) => 'M' + y.replace(' ', '\u00d7')))]);
      odd.set(k, [...(odd.get(k) || []), f]);
    }
    for (const [k, fs] of odd) { const [a, b] = JSON.parse(k); out.push({ n: i + 1, text: `its ${fs.join(' and its ')} ${fs.length > 1 ? 'say' : 'says'} ${a}, but its screws are ${b}` }); }
  });
  return out;
}

/** The web pages a step names: [{ url, text, address }], address: as it is printed. Only http and https: anything else is no web page. */
export function linksOf(src) {
  return (Array.isArray(src && src.links) ? src.links : []).filter((x) => x && typeof x.url === 'string' && /^https?:\/\/[^\s/"<>\\]+(\/[^\s"<>\\]*)?$/.test(x.url)).map((x) => {
    const address = x.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    return { url: x.url, text: String(x.text || '').trim() || address, address };
  });
}

const isPoint = (q) => Array.isArray(q) && q.length === 3 && q.every(Number.isFinite);
const isColour = (x) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);

/**
 * The cables of a steps file as units, for the end of the model's own list: { index, id, file (its name), kind: "cable", box,
 * centre, cable: { d, colour, pair, twist, plugs, sides, plugColour, points, label, labelAt, on, more, continues, insteadOf, held } }.
 * One that cannot be drawn is left out.
 */
export function cableUnits(doc, from = 0) {
  const out = [], ids = new Set();
  for (const c of Array.isArray(doc && doc.cables) ? doc.cables : []) {
    if (!c || typeof c.id !== 'string' || !c.id || ids.has(c.id) || !Array.isArray(c.points) || c.points.length < 2 || !c.points.every(isPoint)) continue;
    ids.add(c.id);
    const d = Number.isFinite(c.d) && c.d > 0 ? c.d : 3;
    const pair = isColour(c.pair) ? c.pair : null, twist = pair && Number.isFinite(c.twist) && c.twist > 0 ? c.twist : 0;
    const plugs = ['plug at start', 'plug at end'].map((f) => (Array.isArray(c[f]) && c[f].length === 3 && c[f].every((x) => Number.isFinite(x) && x > 0) ? c[f] : null));
    const sides = ['side at start', 'side at end'].map((f) => (isPoint(c[f]) && Math.hypot(...c[f]) > 1e-6 ? c[f] : null));
    const reach = Math.max(pair ? d : d / 2, ...plugs.map((p) => (p ? Math.hypot(p[0], p[1]) / 2 : 0)));      // how far from its line it is drawn
    const box = [0, 1].map((hi) => [0, 1, 2].map((k) => (hi ? Math.max : Math.min)(...c.points.map((q) => q[k])) + (hi ? reach : -reach)));
    const at = Number.isFinite(c['label at']) ? clamp01(c['label at']) : 1;
    out.push({
      index: from + out.length, id: CABLE + c.id, file: String(c.name || c.id), kind: 'cable', info: null, box, centre: box[0].map((x, k) => (x + box[1][k]) / 2),
      cable: { d, colour: isColour(c.colour) ? c.colour : '#3b4048', pair, twist, plugs, sides, plugColour: isColour(c['plug colour']) ? c['plug colour'] : null, points: c.points, label: String(c.label || '').trim(), labelAt: at, on: c.on, more: !!(c.continues || c['instead of']) && c['new part'] !== true, continues: c.continues || null, insteadOf: c['instead of'] || null, held: c.held === true },
    });
  }
  return out;
}

/** How much of the way of its part the point at share t (0..1) of a cable takes part in, when its other end is held: 1 at the
 *  end that is plugged into the part, 0 at the held one, level at both, so that the plugs keep their direction. */
export const drawnAlong = (t, heldAtStart) => { const x = clamp01(heldAtStart ? t : 1 - t); return x * x * (3 - 2 * x); };

/** The point at share t (0..1) of the length of a way. */
export function alongWay(points, t) {
  const legs = points.slice(1).map((q, k) => len([q[0] - points[k][0], q[1] - points[k][1], q[2] - points[k][2]]));
  let left = clamp01(t) * legs.reduce((a, b) => a + b, 0);
  for (let k = 0; k < legs.length; k++) {
    if (left <= legs[k] || k === legs.length - 1) { const f = legs[k] > 1e-9 ? Math.min(1, left / legs[k]) : 1; return points[k].map((x, a) => x + (points[k + 1][a] - x) * f); }
    left -= legs[k];
  }
  return points[0].slice();
}

/**
 * How many words a reader has to read on the panel of a step, as the reader view shows it: { title, text, doubts, notes, pictures, links, turn }.
 * A doubt counts with its heading ("Open doubt: cannot be reached"), a note with its kind; an approved step shows no doubts.
 * turn: what the page says about turning the assembly over (turnOf).
 */
export function readingWords(src, turn = '') {
  const doubts = src && src.status !== 'approved' ? seriousFlags(src) : [];
  return {
    title: words(src && src.title), text: words(src && src.text),
    doubts: doubts.reduce((n, d) => n + 2 + words(d.label) + words(d.text), 0),
    notes: ((src && src.notes) || []).reduce((n, x) => n + (x && x.text ? 1 + words(x.text) : 0), 0),
    pictures: ((src && src.pictures) || []).reduce((n, x) => n + (x && x.file ? 8 + words(x.text) : 0), 0),      // a look at one takes as long as 8 words
    links: linksOf(src).reduce((n, x) => n + words(x.text) + 1, 0),
    turn: words(turn),
  };
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const ease = (x) => { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); };
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The side the picture of the finished machine is seen from, when the manual says one: cover.view, [x, y, z] in CAD axes,
 * as camera.dir of a step. Else null: the usual view of a group of parts.
 */
export function coverView(doc) {
  const v = doc && doc.cover && typeof doc.cover === 'object' ? doc.cover.view : undefined;
  return Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && len(v) > 1e-6 ? v : null;
}

/** The notice at the top of the first page, when the manual has one: cover.note, a sentence or two. Else ''. */
export function coverNote(doc) {
  const n = doc && doc.cover && typeof doc.cover === 'object' ? doc.cover.note : undefined;
  return typeof n === 'string' ? n.trim() : '';
}

/**
 * What the author says about the close-up of step i ("closeup"): false: never, true: always, a list of unit indices: these.
 * null: nothing, the page decides. A part that is not in the picture of the step cannot be shown: the lens would be empty.
 */
export function closeupOf(plan, i) {
  const s = plan.steps[i], c = s.src.closeup;
  if (c === true || c === false) return c;
  const list = (c && Array.isArray(c.units) ? c.units : []).map((id) => plan.byId.get(id)).filter((u) => u && (s.own.includes(u.index) || s.home.includes(u.index))).map((u) => u.index);
  return list.length ? list : null;
}

/** What is up in the CAD, from parts.json: its "cadUp", else the axis that its matrix turns upright. */
export function upOf(parts) {
  const u = parts && parts.cadUp, m = parts && parts.rootMatrix;
  if (isPoint(u) && len(u) > 1e-6) return u;
  return Array.isArray(m) && m.length === 16 && len(m.slice(4, 7)) > 1e-9 ? m.slice(4, 7) : [0, 1, 0];
}

const CLEARLY = 12;                               // degrees over or under the horizon: nearer to it, a step is seen from the side

/**
 * Does everything that a step puts in come down from above? Then it is worked at from above, also where the picture looks from below, through
 * what is shown as glass: nobody has to turn anything over for it. Cables have no way in and say nothing: a step that only lays some counts as such a one too.
 */
const comesDown = (s, up) => s.entries.every((e) => e.motion === 'lay' || (len(e.from) > 1e-6 && dot(e.from, up) / len(e.from) / len(up) > 0.5));

/** Whether a step is worked at from above (1) or from below (-1), by the side it is seen from. 0: from the side, or it does not matter. */
function seenFrom(s, up) {
  const cam = s.src.camera || {}, own = isPoint(cam.up) && len(cam.up) > 1e-6 ? cam.up : up;
  if (!s.own.length || !isPoint(cam.dir) || !(len(cam.dir) > 1e-6)) return 0;
  const high = Math.asin(Math.max(-1, Math.min(1, dot(cam.dir, own) / len(cam.dir) / len(own)))) * 180 / Math.PI;
  return high > CLEARLY ? 1 : high < -CLEARLY && !comesDown(s, own) ? -1 : 0;
}

/**
 * What to say about turning the assembly over at step i, '' for nothing. It is said once, where the view changes against the step before that
 * puts something into the same thing, across chapters too: what a chapter goes on with lies as it was left. After an optional chapter that is
 * not part of it nobody knows, so it counts as upright, and so does the first part on an empty bench when the picture shows it from the side.
 * A chapter that stays below says so at its start, because it can be read alone. The author's word wins: "turn" of the step, false or a
 * sentence. up: what is up in the CAD (see upOf); a step with an up of its own is judged by that.
 */
export function turnOf(plan, i, up) {
  const s = plan.steps[i], said = s.src.turn;
  if (said === false) return '';
  if (typeof said === 'string' && said.trim()) return said.trim();
  const now = seenFrom(s, up), views = (steps) => steps.map((x) => seenFrom(x, up)).filter(Boolean);
  if (!now) return '';
  const chapter = plan.steps.filter((x) => x.src.chapter === s.src.chapter && x.own.length), first = chapter[0], there = new Set([...first.home, ...first.shown]), has = (ui) => there.has(ui);
  const on = plan.steps.slice(0, first.index).filter((x) => x.own.length && (x.own.some(has) || x.home.some(has))), known = on.length && on[on.length - 1].own.some(has);
  const lay = there.size ? (known ? views(on) : []) : views([first]);
  const before = [...(lay.length ? lay : [1]), ...views(chapter.slice(0, chapter.indexOf(s)))];
  if (before[before.length - 1] === now) return now < 0 && s === first && there.size ? say('Still seen from below.') : '';
  if (now < 0) return say('Seen from below: turn it over, or work underneath.');
  return before.includes(1) ? say('Seen from above again: turn it back.') : say('Seen from above: turn it over.');
}

/** The small drawing beside that sentence, the same on paper and in the video as on the page (index.html, #turn): a block, and an arrow that goes over it. */
export const TURN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 14.5h14V20H5zM4 10.5a8 8 0 0 1 15-2.6M19.6 3.2v5h-5"/></svg>';

export function buildPlan(doc, units, mates = []) {
  const problems = [];
  const say = (level, step, text) => problems.push({ level, step, text });
  for (const text of lookProblems(doc.look)) say('warning', null, `${text}: it is not used`);
  if (doc.cover && typeof doc.cover === 'object' && doc.cover.view !== undefined && !coverView(doc)) say('warning', null, 'the "view" of the cover is not a direction [x, y, z]: the finished machine is shown from the usual side');
  if (doc.cover && typeof doc.cover === 'object' && doc.cover.note !== undefined && !coverNote(doc)) say('warning', null, 'the "note" of the cover is not a text: the first page shows no notice');
  const byId = new Map(units.map((u) => [u.id, u]));
  const n = units.length;
  const cables = units.filter((u) => u.cable);                // drawn by the readers that can; the others know nothing of them
  const laidAt = new Int32Array(n).fill(-1), onlyIn = new Array(n).fill(null), goneBy = new Map();      // cables: the step that lays one, the optional chapter it belongs to, what takes it away
  for (const u of cables) if (!byId.has(u.cable.on)) say('warning', null, `the cable "${u.id.slice(CABLE.length)}" starts at "${u.cable.on}", which is no part of the model: it is not shown`);

  const chapters = new Map();
  for (const c of doc.chapters || []) {
    if (chapters.has(c.id)) say('error', null, `chapter id "${c.id}" is used twice`);
    chapters.set(c.id, c);
  }
  for (const c of chapters.values()) for (const x of c.context || []) if (!chapters.has(x)) say('error', null, `chapter "${c.id}" has unknown chapter "${x}" in its context`);
  for (const c of chapters.values()) if (c.result !== undefined && !(typeof c.result === 'string' && c.result.trim())) say('warning', null, `chapter "${c.id}" has a "result" that is not a text: it is not used`);
  for (const c of chapters.values()) {
    if (c.optional !== undefined && c.optional !== false && optionalOf(c) === null) say('warning', null, `chapter "${c.id}" has an "optional" that is not a text: the chapter is not shown as optional`);
    const io = c['instead of'];
    if (io !== undefined && !(Array.isArray(io) && io.every((x) => typeof x === 'string'))) say('warning', null, `chapter "${c.id}" has an "instead of" that is not a list of chapter ids: it is not used`);
    else if (io !== undefined && optionalOf(c) === null) say('warning', null, `chapter "${c.id}" has an "instead of" but is not optional: it is not used`);
    for (const x of insteadOf(c)) {
      if (!chapters.has(x)) say('error', null, `chapter "${c.id}" has unknown chapter "${x}" in "instead of"`);
      else if ((c.context || []).includes(x)) say('warning', null, `chapter "${c.id}" is built instead of the chapter "${x}" but shows it (it is in its context): both are drawn in the same place`);
    }
    if (optionalOf(c) !== null) continue;
    for (const x of c.context || []) if (chapters.has(x) && optionalOf(chapters.get(x)) !== null) say('warning', null, `chapter "${c.id}" shows the optional chapter "${x}" (it is in its context): the parts of an optional chapter must not stay in the chapters after it`);
  }

  // mates per unit: axis hints for spinning, neighbours for framing
  const mateOf = new Map();
  for (const m of mates) {
    for (const [s, o] of [[m.a, m.b], [m.b, m.a]]) {
      const u = byId.get(s.unit), v = byId.get(o.unit);
      if (!u || !v) continue;
      if (!mateOf.has(u.index)) mateOf.set(u.index, []);
      mateOf.get(u.index).push({ type: m.type, point: s.point, dir: s.dir, other: v.index });
    }
  }

  let diag = 0;
  {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const u of units) if (!u.cable) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], u.box[0][k]); mx[k] = Math.max(mx[k], u.box[1][k]); }
    diag = n ? len([mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]) : 1;
  }

  // chapter id -> Int32Array(n): index of the first step of that chapter that lists the unit, or -1
  const firstIn = new Map();
  (doc.steps || []).forEach((src, i) => {
    if (!firstIn.has(src.chapter)) firstIn.set(src.chapter, new Int32Array(n).fill(-1));
    const f = firstIn.get(src.chapter);
    for (const p of src.parts || []) if (p.out !== true) for (const id of p.units || []) { const u = byId.get(id); if (u && f[u.index] < 0) f[u.index] = i; }      // taking a part out is no mounting
  });
  const listedIn = new Map();                 // chapter id -> Uint8Array(n): listed by a step of that chapter so far
  const firstStep = new Int32Array(n).fill(-1);
  const goneAt = new Int32Array(n).fill(-1);          // the step that takes a unit out again, or -1
  const ids = new Set();
  const steps = [];
  (doc.steps || []).forEach((src, i) => {
    if (!src.id) say('error', null, `step ${i + 1} has no id`);
    else if (ids.has(src.id)) say('error', src.id, 'step id is used twice');
    ids.add(src.id);
    const ch = chapters.get(src.chapter);
    if (!ch) say('error', src.id, `unknown chapter "${src.chapter}"`);
    const up = src.camera ? src.camera.up : undefined;      // what points up on the screen, in CAD axes
    if (up !== undefined && up !== null && !(Array.isArray(up) && up.length === 3 && up.every(Number.isFinite) && len(up) > 1e-6)) say('warning', src.id, 'camera "up" is not a direction: the model\'s up is used');
    if (src.turn !== undefined && src.turn !== false && !(typeof src.turn === 'string' && src.turn.trim())) say('warning', src.id, '"turn" is false or a sentence: it is not used');
    const near = src.closeup, shows = near && Array.isArray(near.units) ? near.units : null;
    if (near !== undefined && typeof near !== 'boolean' && !(shows && shows.length)) say('warning', src.id, '"closeup" is true, false or { "units": [...] }: it is not used');
    const allowed = [src.chapter, ...((ch && ch.context) || [])];
    for (const c of allowed) if (!listedIn.has(c)) listedIn.set(c, new Uint8Array(n));
    const mine = listedIn.get(src.chapter);

    const own = new Uint8Array(n);
    const taken = [];                         // units this step takes out again
    const entries = [];
    const labels = [];                        // groups of identical new parts in one entry: the picture says how many ("4 ×")
    for (const p of src.parts || []) {
      const out = p.out === true;
      if (p.out !== undefined && !out) say('warning', src.id, '"out" is true for parts that are taken out in this step: these come in');
      const idx = [];
      for (const id of p.units || []) {
        const u = byId.get(id);
        if (!u) { say('error', src.id, `unknown unit "${id}"`); continue; }
        if (goneAt[u.index] >= 0) { say('warning', src.id, goneAt[u.index] === i ? `unit "${id}" is taken out twice in this step` : `unit "${id}" was taken out in step ${goneAt[u.index] + 1}: it is not shown here`); continue; }
        if (out) {                            // it may have come in with what it sits on, in an entry before this one
          if (firstStep[u.index] < 0) { say('warning', src.id, `unit "${id}" is taken out here, but no earlier step puts it in: it is not shown`); continue; }
          goneAt[u.index] = i; taken.push(u.index); own[u.index] = 1; idx.push(u.index);
          continue;
        }
        if (own[u.index]) { say('warning', src.id, `unit "${id}" is listed twice in this step`); continue; }
        own[u.index] = 1;
        idx.push(u.index);
      }
      if (p.motion && p.motion !== 'slide' && p.motion !== 'appear') say('warning', src.id, `unknown motion "${p.motion}", played as slide`);
      const motion = p.motion === 'appear' ? 'appear' : 'slide';
      const ok = Array.isArray(p.from) && p.from.length === 3 && p.from.every(Number.isFinite);
      const from = motion === 'slide' && ok ? p.from.slice() : [0, 0, 0];
      if (motion === 'slide' && len(from) < 1e-6) say('warning', src.id, 'a slide entry has no "from" offset, so nothing moves');
      // "via": the corners of a way in that is not straight, as offsets from the parts' place like "from"
      let via = [];
      if (p.via !== undefined && out) say('warning', src.id, '"via" is not used for parts that are taken out: they leave on a straight line');
      else if (p.via !== undefined) {
        if (motion === 'slide' && ok && Array.isArray(p.via) && p.via.every((q) => Array.isArray(q) && q.length === 3 && q.every(Number.isFinite))) via = p.via.map((q) => q.slice());
        else say('warning', src.id, '"via" is not a list of points for a slide: the parts come in on a straight line');
      }
      // spin: about the travel direction, through the axis of a concentric mate if one runs that way
      let pivots = null;
      if (p.spin && motion === 'slide' && len(from) > 1e-6) {
        const last = via.length && len(via[via.length - 1]) > 1e-6 ? via[via.length - 1] : from;      // they turn on the last stretch's axis
        const axis = last.map((x) => x / len(last));
        pivots = idx.map((ui) => {
          const hit = (mateOf.get(ui) || []).find((m) => m.type === 1 && m.dir && m.point && Math.abs(dot(m.dir, axis)) > 0.985);
          return { axis, point: hit ? hit.point : units[ui].centre };
        });
      }
      const relisted = !out && idx.length > 0 && idx.every((ui) => firstStep[ui] >= 0);
      // "with": it comes in together with the entry before it, and both go round their corners at the same moments
      const together = !out && p.with === true && motion === 'slide' && entries.length > 0 && entries[entries.length - 1].motion === 'slide' && !entries[entries.length - 1].out;
      if (p.with !== undefined && !together) say('warning', src.id, '"with" is true for a slide that comes in together with the slide before it: this one comes in on its own');
      entries.push({ units: idx, from, via, motion, spin: !!pivots, pivots, relisted, together, out });
      const same = new Map();
      for (const ui of idx) {
        if (firstStep[ui] >= 0 && !out) continue;     // placed earlier: part of a body that is moved, not a new part
        const k = units[ui].file + '|' + ((units[ui].info && units[ui].info.config) || '');
        if (!same.has(k)) same.set(k, []);
        same.get(k).push(ui);
      }
      for (const g of same.values()) if (g.length > 1) labels.push({ units: g, text: g.length + ' \u00d7' });
    }

    // "cables": they grow along their way before the parts come, or come in plugged into the part they start at
    const lay = { before: [], after: [], along: [], there: [] };
    if (cables.length) for (const id of Array.isArray(src.cables) ? src.cables : []) {
      const u = byId.get(CABLE + id);
      if (!u || !u.cable) { say('warning', src.id, `unknown cable "${id}": it is not shown`); continue; }
      if (laidAt[u.index] >= 0) { say('warning', src.id, `the cable "${id}" is laid twice`); continue; }
      const on = byId.get(u.cable.on);
      if (!on) continue;
      if ((goneBy.get(u.index) || []).some((g) => !g.only || allowed.includes(g.only))) { say('warning', src.id, `the cable "${id}" is laid after the one that takes its place: it is not shown`); continue; }
      laidAt[u.index] = i;
      const only = optionalOf(ch) !== null ? src.chapter : null;
      onlyIn[u.index] = only;
      firstStep[u.index] = i;
      const old = u.cable.insteadOf ? byId.get(CABLE + u.cable.insteadOf) : null;
      if (old) { if (!goneBy.has(old.index)) goneBy.set(old.index, []); goneBy.get(old.index).push({ at: i, only }); }
      const e = own[on.index] ? entries.find((x) => x.units.includes(on.index)) : null;
      if (e && e.motion === 'slide') lay.along.push({ ui: u.index, on: on.index, e });
      else lay[own[on.index] ? 'after' : 'before'].push(u.index);
    }
    for (const ui of [...lay.before, ...lay.after, ...lay.along.map((x) => x.ui)]) for (const [f, what] of [['continues', 'goes on from'], ['insteadOf', 'takes the place of']]) {
      const c = units[ui].cable[f] ? byId.get(CABLE + units[ui].cable[f]) : null;
      if (c && laidAt[c.index] < 0) say('warning', src.id, `the cable "${units[ui].id.slice(CABLE.length)}" ${what} "${units[ui].cable[f]}", which is not laid yet`);
    }
    // what leads on a cable that comes in with a part, or after it, waits for it; at the end that is held it is there already
    const leadOn = (from) => {
      const set = new Set(from), out = [];
      for (let more = true; more;) {
        more = false;
        for (const ui of lay.before) {
          const c = set.has(ui) || !units[ui].cable.continues ? null : byId.get(CABLE + units[ui].cable.continues);
          if (c && set.has(c.index)) { set.add(ui); out.push(ui); more = true; }
        }
      }
      lay.before = lay.before.filter((ui) => !set.has(ui));
      return out;
    };
    const held = lay.along.filter((x) => units[x.ui].cable.held).map((x) => x.ui);
    lay.there = leadOn(held);
    lay.after.push(...leadOn([...lay.after, ...lay.along.map((x) => x.ui).filter((ui) => !held.includes(ui)), ...cables.filter((u) => laidAt[u.index] >= 0 && laidAt[u.index] < i && own[byId.get(u.cable.on).index]).map((u) => u.index)]));

    // "show": the finished work of other chapters, for this step only
    const extra = new Uint8Array(n);
    const showOf = [];                        // per shown chapter: { chapter, units }
    if (src.show !== undefined && !(Array.isArray(src.show) && src.show.every((c) => typeof c === 'string'))) say('warning', src.id, '"show" is not a list of chapter ids: it is not used');
    else for (const c of new Set(src.show || [])) {
      if (!chapters.has(c)) { say('error', src.id, `unknown chapter "${c}" in "show"`); continue; }
      const f = firstIn.get(c);
      const list = [];
      if (f) for (let ui = 0; ui < n; ui++) if (f[ui] >= 0 && !own[ui] && !extra[ui] && goneAt[ui] < 0) { extra[ui] = 1; list.push(ui); }
      if (list.length) showOf.push({ chapter: c, units: list });
    }

    // shown at home: listed earlier by this chapter or by a chapter in its context, and not moving now.
    // Units of a context chapter that a later step of this chapter mounts stay hidden until that step.
    const home = [];
    const shown = [];                         // at home only because "show" says so: they come up while the camera arrives
    const mountAt = firstIn.get(src.chapter);
    for (let ui = 0; ui < n; ui++) {
      let seen = false;
      for (const c of allowed) if (listedIn.get(c)[ui]) { seen = true; break; }
      const usual = seen && !own[ui] && !(mountAt && mountAt[ui] > i) && goneAt[ui] < 0;      // what an earlier step took out is gone for good
      if (usual || extra[ui]) home.push(ui);
      if (extra[ui] && !usual) shown.push(ui);
      if (own[ui] && mine[ui] && goneAt[ui] !== i) say('warning', src.id, `unit "${units[ui].id}" was already placed in this chapter`);
    }
    // a cable is wherever the part it starts at is, and moves with it
    const laid = [...lay.before, ...lay.there, ...lay.along.map((x) => x.ui), ...lay.after];
    if (cables.length) {
      const here = new Set(home), up = new Set(shown);
      for (const u of cables) {
        const ui = u.index;
        if (laidAt[ui] < 0 || laidAt[ui] >= i || (onlyIn[ui] && !allowed.includes(onlyIn[ui]))) continue;
        if ((goneBy.get(ui) || []).some((g) => !g.only || allowed.includes(g.only))) continue;
        const on = byId.get(u.cable.on).index;
        if (here.has(on)) { home.push(ui); if (up.has(on)) shown.push(ui); continue; }
        const e = entries.find((x) => x.units.includes(on));
        if (!e) continue;
        e.units.push(ui);
        if (e.pivots) e.pivots.push(e.pivots[e.units.indexOf(on)]);
        own[ui] = 1;
      }
      for (const { ui, on, e } of lay.along) {
        const c = units[ui].cable, to = c.continues ? byId.get(CABLE + c.continues) : null;
        const away = (q) => len([0, 1, 2].map((k) => Math.max(0, units[on].box[0][k] - q[k], q[k] - units[on].box[1][k])));      // how far a point is from the part that comes in
        if (c.held) {
          if (!e.held) e.held = new Map();
          e.held.set(ui, away(c.points[0]) > away(c.points[c.points.length - 1]));
        } else if (to && home.includes(to.index)) {       // joined to a cable that stays: this end is held
          const far = (q) => Math.min(...[to.cable.points[0], to.cable.points[to.cable.points.length - 1]].map((r) => len([q[0] - r[0], q[1] - r[1], q[2] - r[2]])));
          if (!e.held) e.held = new Map();
          e.held.set(ui, far(c.points[0]) < far(c.points[c.points.length - 1]));
        }
        e.units.push(ui);
        if (e.pivots) e.pivots.push(e.pivots[e.units.indexOf(on)]);
      }
      const grow = (list) => ({ units: list, from: [0, 0, 0], via: [], motion: 'lay', spin: false, pivots: null, relisted: false });
      if (lay.before.length) entries.unshift(grow(lay.before));
      if (lay.after.length) entries.push(grow(lay.after));
      for (const ui of laid) own[ui] = 1;
    }
    // "places": where the shown groups stand for this step
    let poses = null;
    if (src.places !== undefined) {
      for (const g of showOf) {
        const p = src.places && src.places[g.chapter];
        if (!p) continue;
        if (!(Array.isArray(p.matrix) && p.matrix.length === 16 && p.matrix.every(Number.isFinite) && Array.isArray(p.box) && p.box.length === 2 && p.box.every(isPoint))) { say('warning', src.id, `the place of "${g.chapter}" cannot be read: it stays where it is in the model`); continue; }
        if (!poses) poses = { of: new Map(), boxes: [] };
        const there = new Set(g.units);
        for (const ui of g.units) poses.of.set(ui, p.matrix);
        for (const u of cables) if (there.has((byId.get(u.cable.on) || {}).index) && home.includes(u.index)) poses.of.set(u.index, p.matrix);
        poses.boxes.push(p.box);
      }
    }
    // what each shown chapter is called in the picture: what it builds ("result"), else its title
    const names = showOf.map((g) => {
      const c = chapters.get(g.chapter);
      const r = typeof c.result === 'string' ? c.result.replace(/\s+/g, ' ').trim() : '';
      return { chapter: g.chapter, units: g.units, text: r ? r.charAt(0).toUpperCase() + r.slice(1) : String(c.title || g.chapter) };
    });
    const ownList = [];
    for (let ui = 0; ui < n; ui++) if (own[ui]) { ownList.push(ui); if (units[ui].cable) continue; mine[ui] = 1; if (firstStep[ui] < 0) firstStep[ui] = i; }
    for (const id of shows || []) {
      const u = byId.get(id);
      if (!u) say('warning', src.id, `unknown unit "${id}" in "closeup"`);
      else if (!own[u.index] && !home.includes(u.index)) say('warning', src.id, `"closeup" names "${id}", which is not in the picture of this step: it is not shown`);
    }
    // a chapter that starts from nothing must not open on an empty picture: its first part is there from the start of the step
    if (home.length === shown.length && entries.length && entries[0].motion === 'appear') entries[0].fromStart = true;

    const nE = takeTurns(entries);
    const move = nE ? Math.min(MAX_MOVE_S, ENTRY_S * nE) : 0.3;
    const duration = CAM_S + move + HOLD_S;
    steps.push({
      src, index: i, entries, turns: nE, own: ownList, home, labels, shown, names, laid, there: lay.there, poses, taken,
      timing: { duration, camEnd: CAM_S / duration, moveEnd: (CAM_S + move) / duration },
    });
  });

  // Hints, not problems: steps whose new parts are mated only to parts that are not there yet. The planner tests this
  // properly; here it serves review mode, which shows the hints a move has caused (a step moved above what it sits on).
  const hints = [];
  steps.forEach((s, i) => {
    if (!s.home.length) return;
    const own = new Set(s.own), home = new Set(s.home);
    let partners = 0, later = -1;
    for (const ui of s.own) {
      if (firstStep[ui] !== i) continue;
      for (const m of mateOf.get(ui) || []) {
        if (own.has(m.other)) continue;
        partners++;
        if (home.has(m.other)) return;
        if (firstStep[m.other] > i && (later < 0 || firstStep[m.other] < firstStep[later])) later = m.other;
      }
    }
    if (partners && later >= 0) hints.push({ step: s.src.id, text: `none of the parts this step's parts are mated to is there yet; "${units[later].id}" only comes in step ${firstStep[later] + 1} (${steps[firstStep[later]].src.title || steps[firstStep[later]].src.id})` });
  });
  for (const c of chapters.values()) if (!firstIn.has(c.id)) say('warning', null, `chapter "${c.title || c.id}" (${c.id}) has no steps`);
  const missing = [];
  for (let ui = 0; ui < n; ui++) if (firstStep[ui] < 0 && !units[ui].cable) missing.push(units[ui].id);
  if (missing.length) say('warning', null, `${missing.length} of ${n - cables.length} units are never placed: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ', ...' : ''}`);

  const replaced = new Set(cables.filter((u) => onlyIn[u.index] || (goneBy.get(u.index) || []).some((g) => !g.only)).map((u) => u.index));      // not there at the end: loose ends that lie elsewhere now, and the cables of optional chapters
  // ... and the parts of an optional chapter that is built instead of others: the finished machine shows what everybody builds
  for (let ui = 0; ui < n; ui++) if (firstStep[ui] >= 0 && insteadOf(chapters.get(steps[firstStep[ui]].src.chapter)).length) replaced.add(ui);
  for (let ui = 0; ui < n; ui++) if (goneAt[ui] >= 0) replaced.add(ui);       // ... and what was taken out again
  return { doc, units, byId, steps, chapters, replaced, chapterOrder: [...firstIn.keys()], problems, hints, firstStep, goneAt, mateOf, diag, missing };
}

/** A reusable result object for evaluate(). */
export function makeState(n) {
  return {
    visible: new Uint8Array(n), fading: new Uint8Array(n), mix: new Float32Array(n),
    offset: new Float32Array(n * 3), spin: new Float32Array(n), pivot: new Array(n).fill(null),
    grow: new Float32Array(n).fill(1), drawn: new Array(n).fill(null), pose: new Array(n).fill(null),
    fadeAlpha: -1, trails: [], trailAlpha: 1, moving: 0,
  };
}

/**
 * Sets `out` for step i at time t in 0..1:
 *   0 .. camEnd        the camera travels; the step's sliding parts wait at their start offset
 *   camEnd .. moveEnd  the entries play one after another (slide in, or fade in at home); those with "with" together with the one before;
 *                      an entry with "out" plays the other way round: its units leave, and are hidden when it is over
 *   moveEnd .. 1       rest; the step's parts keep the accent colour
 * out.fadeAlpha is -1, or the opacity of the units flagged in out.fading.
 * out.drawn[ui] is null, or { by: [x,y,z], heldAtStart } for a cable that is drawn along at one end only (see drawnAlong).
 * out.trails holds one segment [x0,y0,z0, x1,y1,z1] (CAD mm) per stretch of a path line still to travel; for parts that are
 * taken out, the stretch from their place to where they are now. Either way the line joins a part and its place.
 * reach: the parts come from this share of the distance only, on the same ways: for the close-up, where the whole way has no room.
 */
export function evaluate(plan, i, t, out, reach = 1) {
  const s = plan.steps[i];
  const U = plan.units;
  const near = (q) => (reach === 1 ? q : q.map((x) => x * reach));
  out.visible.fill(0); out.fading.fill(0); out.mix.fill(0); out.offset.fill(0); out.spin.fill(0);
  out.fadeAlpha = -1;
  out.trails.length = 0;
  out.moving = 0;
  out.grow.fill(1);                               // how much of a cable lies there already
  out.drawn.fill(null);
  out.pose.fill(null);
  if (s.poses) for (const [ui, m] of s.poses.of) out.pose[ui] = m;
  for (const ui of s.home) out.visible[ui] = 1;
  for (const ui of s.there) out.visible[ui] = 1;  // cables that lie in their place before the parts come
  const T = s.timing;
  out.trailAlpha = ease(t / T.camEnd);            // path lines come up while the camera arrives
  if (s.shown.length) {                           // "show": the finished work of other chapters comes up with them
    const p = out.trailAlpha;
    const mid = p > 0.001 && p < 0.999;
    for (const ui of s.shown) { out.visible[ui] = p > 0.001 ? 1 : 0; if (mid) out.fading[ui] = 1; }
    if (mid) out.fadeAlpha = p;
  }
  const tm = clamp01((t - T.camEnd) / Math.max(1e-6, T.moveEnd - T.camEnd));
  const nE = s.turns;
  s.entries.forEach((e) => {
    const p = e.fromStart ? 1 : ease(tm * nE - e.turn);
    if (e.motion === 'lay') {                     // cables keep their own colour: it says which one is which
      for (const ui of e.units) { out.visible[ui] = p > 0.001 ? 1 : 0; out.grow[ui] = p; }
      return;
    }
    if (e.out) {                                  // they are where the step found them, then they leave
      const there = p < 0.999, mid = p > 0.001 && there, from = near(e.from);
      e.units.forEach((ui, j) => {
        out.visible[ui] = there ? 1 : 0;
        out.mix[ui] = 1;
        if (e.motion === 'appear') { if (mid) out.fading[ui] = 1; return; }
        if (p <= 0) return;                       // not its turn yet: it may still be coming in with what it sits on
        for (let k = 0; k < 3; k++) out.offset[ui * 3 + k] = from[k] * p;
        if (e.spin) { out.spin[ui] = -SPIN_TURNS * 2 * Math.PI * p; out.pivot[ui] = e.pivots[j]; }
      });
      if (e.motion === 'appear') { if (mid) out.fadeAlpha = 1 - p; return; }
      if (there && p > 0.004) {                   // the line joins them to the place they left
        if (p < 0.996) out.moving += e.units.length;
        const ends = e.units.length > TRAILS_PER_ENTRY ? [centreOf(U, e.units)] : e.units.map((ui) => U[ui].centre);
        for (const c of ends) out.trails.push([c[0], c[1], c[2], c[0] + from[0] * p, c[1] + from[1] * p, c[2] + from[2] * p]);
      }
      return;
    }
    if (e.motion === 'appear') {
      const mid = p > 0.001 && p < 0.999;
      for (const ui of e.units) { out.visible[ui] = p > 0.001 ? 1 : 0; out.mix[ui] = U[ui].cable ? 0 : 1; if (mid) out.fading[ui] = 1; }
      if (mid) out.fadeAlpha = p;
      return;
    }
    const k1 = 1 - p;
    const rest = wayLeft(e, k1).map(near);        // where the parts are now, then the corners still ahead, then their place
    const at = rest[0];
    e.units.forEach((ui, j) => {
      out.visible[ui] = 1;
      out.mix[ui] = U[ui].cable ? 0 : 1;
      if (e.held && e.held.has(ui)) { if (k1 > 0) out.drawn[ui] = { by: at, heldAtStart: e.held.get(ui) }; return; }
      out.offset[ui * 3] = at[0]; out.offset[ui * 3 + 1] = at[1]; out.offset[ui * 3 + 2] = at[2];
      if (e.spin) { out.spin[ui] = SPIN_TURNS * 2 * Math.PI * k1; out.pivot[ui] = e.pivots[j]; }
    });
    if (k1 > 0.004) {
      out.moving += e.units.length;
      const single = e.relisted || e.units.length > TRAILS_PER_ENTRY, solid = e.units.filter((ui) => !U[ui].cable);
      const ends = single ? [centreOf(U, solid)] : solid.map((ui) => U[ui].centre);
      for (const c of ends) for (let q = 1; q < rest.length; q++) {
        const a = rest[q - 1], b = rest[q];
        if (e.beats && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6) continue;      // it waits there for the others
        out.trails.push([c[0] + a[0], c[1] + a[1], c[2] + a[2], c[0] + b[0], c[1] + b[1], c[2] + b[2]]);
      }
    }
  });
  return out;
}

const BEAT_LEAST = 0.2;                           // of the time of entries that come in together: no stretch goes by faster

/**
 * The entries of a step play one after another; those that come in together share a turn. They go round their corners at the
 * same moments: an entry with fewer corners waits at its place for the others, and every stretch takes as long as its longest
 * needs. Gives each entry its `turn`, those that share one the times of their stretches (`beats`, from the place outwards, 1 in all).
 */
function takeTurns(entries) {
  let turns = 0;
  for (const e of entries) e.turn = e.together ? turns - 1 : turns++;
  for (let turn = 0; turn < turns; turn++) {
    const group = entries.filter((e) => e.turn === turn);
    if (group.length < 2) continue;
    const corners = Math.max(...group.map((e) => e.via.length));
    for (const e of group) while (e.via.length < corners) e.via.push([0, 0, 0]);
    const legs = group.map((e) => { const q = [[0, 0, 0], ...e.via.slice().reverse(), e.from]; return q.slice(1).map((x, k) => Math.hypot(x[0] - q[k][0], x[1] - q[k][1], x[2] - q[k][2])); });
    const longest = legs[0].map((_, k) => Math.max(...legs.map((l) => l[k]))), all = longest.reduce((a, b) => a + b, 0) || 1;
    const beats = longest.map((l) => Math.max(BEAT_LEAST, l / all)), sum = beats.reduce((a, b) => a + b, 0);
    for (const e of group) e.beats = beats.map((b) => b / sum);
  }
  return turns;
}

/**
 * What is left of an entry's way in when the share k1 (1 at the start, 0 at its place) of its length is still ahead:
 * the offset the parts have now, the corners they still go round, and [0, 0, 0]. On a straight way that is `from` times k1.
 * With `beats` (see takeTurns) the shares of the stretches are those, not their lengths.
 */
export function wayLeft(e, k1) {
  if (!e.via || !e.via.length) return [[e.from[0] * k1, e.from[1] * k1, e.from[2] * k1], [0, 0, 0]];
  const points = [[0, 0, 0], ...e.via.slice().reverse(), e.from];        // from the place outwards
  const legs = e.beats || points.slice(1).map((q, k) => Math.hypot(q[0] - points[k][0], q[1] - points[k][1], q[2] - points[k][2]));
  let left = k1 * legs.reduce((a, b) => a + b, 0);
  const out = [[0, 0, 0]];
  for (let k = 0; k < legs.length; k++) {
    if (left >= legs[k] && k < legs.length - 1) { left -= legs[k]; out.push(points[k + 1]); continue; }
    const f = legs[k] > 1e-9 ? Math.min(1, left / legs[k]) : 0;
    if (f > 1e-6 || out.length < 2) out.push(points[k].map((x, a) => x + (points[k + 1][a] - x) * f));
    break;
  }
  return out.reverse();
}

function centreOf(U, list) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const ui of list) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], U[ui].box[0][k]); mx[k] = Math.max(mx[k], U[ui].box[1][k]); }
  return [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
}

/**
 * Boxes [[min],[max]] in CAD mm that the camera frames for step i: the step's own parts at home and at
 * their start, plus camera.fit if given, else whatever is shown at home in the neighbourhood of the action
 * (units cut down to it, so three screws on a big housing are shown neither from far away nor without context).
 */
export function fitBoxes(plan, i) {
  const s = plan.steps[i];
  const U = plan.units;
  const boxes = [];
  const fmin = [Infinity, Infinity, Infinity], fmax = [-Infinity, -Infinity, -Infinity];
  const grow = (b) => { for (let k = 0; k < 3; k++) { fmin[k] = Math.min(fmin[k], b[0][k]); fmax[k] = Math.max(fmax[k], b[1][k]); } boxes.push(b); };
  for (const e of s.entries) for (const ui of e.units) {
    const b = U[ui].box;
    grow(b);
    if (e.motion === 'slide') for (const q of [e.from, ...e.via]) grow([b[0].map((x, k) => x + q[k]), b[1].map((x, k) => x + q[k])]);
  }
  const cam = s.src.camera || {};
  if (Array.isArray(cam.fit) && cam.fit.length) {
    for (const id of cam.fit) { const u = plan.byId.get(id); if (u) boxes.push(u.box); }
    return boxes;
  }
  if (!boxes.length) {                       // a step without parts: show what is there
    if (s.poses) boxes.push(...s.poses.boxes);
    for (const ui of s.home) if (!s.poses || !s.poses.of.has(ui)) boxes.push(U[ui].box);
    return boxes.length ? boxes : U.map((u) => u.box);
  }
  const isHome = new Uint8Array(U.length);
  for (const ui of s.home) isHome[ui] = 1;
  const near = new Set();
  for (const ui of s.own) for (const m of plan.mateOf.get(ui) || []) if (isHome[m.other]) near.add(m.other);
  // the neighbourhood of the action: what lies inside it is framed, so that the picture always shows where
  // on the machine the step happens (three screws are not shown as three screws and a hole)
  const act = len([fmax[0] - fmin[0], fmax[1] - fmin[1], fmax[2] - fmin[2]]);
  const pad = Math.max(0.45 * act, 0.085 * plan.diag);
  for (const ui of s.home) {
    const b = U[ui].box;
    const lo = [0, 1, 2].map((k) => Math.max(b[0][k], fmin[k] - pad));
    const hi = [0, 1, 2].map((k) => Math.min(b[1][k], fmax[k] + pad));
    if (!(lo[0] < hi[0] && lo[1] < hi[1] && lo[2] < hi[2])) continue;
    // a mated neighbour that is mostly inside the neighbourhood is framed whole: a part cut off by a few millimetres looks like a mistake
    const covered = Math.min(...[0, 1, 2].map((k) => (hi[k] - lo[k]) / Math.max(1e-9, b[1][k] - b[0][k])));
    boxes.push(near.has(ui) && covered >= 0.55 ? b : [lo, hi]);
  }
  if (s.poses) boxes.push(...s.poses.boxes);
  for (const ui of s.shown) if (!s.poses || !s.poses.of.has(ui)) boxes.push(U[ui].box);     // "show": what the step shows on purpose is framed whole
  return boxes;
}

/**
 * The moment for a still picture of what step i takes out: the parts of its first entry with "out" are at the end of their way
 * and still drawn, and a line joins each to its place. Null when the step takes nothing out along a way.
 */
export function outMoment(plan, i) {
  const s = plan.steps[i], e = s.entries.find((x) => x.out && x.motion !== 'appear' && x.motion !== 'lay');
  if (!e) return null;
  const T = s.timing;
  return T.camEnd + ((e.turn + 0.9) / s.turns) * (T.moveEnd - T.camEnd);
}

/**
 * The step's own units grouped for the parts list: new parts by file; units that an earlier step placed (a finished
 * sub-assembly being moved) as ONE row per parts entry, whatever chapters built it; entries that come in together and that
 * one chapter finished are one row as well. Such a row is named after the
 * chapter that finished it: the chapter of the latest earlier step that lists one of its units.
 */
export function partsList(plan, i) {
  const s = plan.steps[i];
  const U = plan.units;
  const rows = new Map();
  s.entries.forEach((e, k) => {
    for (const ui of e.units) {
      const first = plan.firstStep[ui], cable = U[ui].cable;
      if (cable && (first !== i || cable.more)) continue;      // it only moves along, or leads on a cable that is there: no new part
      if (!e.out && plan.goneAt[ui] === i) continue;        // it comes in with what it sits on and is taken out in this step: listed there
      const sub = !e.out && first >= 0 && first < i;       // placed by an earlier step: part of a sub-assembly being mounted
      const key = sub ? 'sub:' + k : (e.out ? 'out:' : 'file:') + U[ui].file + '|' + ((U[ui].info && U[ui].info.config) || '');
      if (!rows.has(key)) rows.set(key, { key, sub, out: !!e.out, chapter: null, file: sub ? null : U[ui].file, kind: sub ? 'sub-assembly' : U[ui].kind, units: [], turn: e.turn });
      rows.get(key).units.push(ui);
    }
  });
  const pieces = new Map();                      // turn and chapter -> the row of what comes in together
  for (const [at, row] of rows) {
    if (!row.sub) continue;
    const mine = new Set(row.units);
    for (let j = i - 1; j >= 0 && row.chapter === null; j--) if (plan.steps[j].own.some((ui) => mine.has(ui))) row.chapter = plan.steps[j].src.chapter;
    const one = row.turn + '|' + row.chapter, there = pieces.get(one);
    if (there) { there.units.push(...row.units); rows.delete(at); } else pieces.set(one, row);
  }
  for (const row of rows.values()) if (row.sub) row.key = 'sub:' + row.units.join('.');
  return [...rows.values()];
}

/**
 * What a chapter needs, for its opening card: the parts its steps place for the first time (grouped by file),
 * the finished sub-assemblies it brings in (one row each), and the tools of its steps.
 */
export function chapterNeeds(plan, chapterId = null) {      // null: the whole manual, each part counted once
  const rows = new Map();
  const tools = [];
  const units = [];
  let steps = 0, first = -1, last = -1;
  plan.steps.forEach((s, i) => {
    if (chapterId !== null && s.src.chapter !== chapterId) return;
    if (first < 0) first = i;
    last = i;
    steps++;
    for (const t of s.src.tools || []) if (!tools.includes(t)) tools.push(t);
    for (const row of partsList(plan, i)) {
      if (row.out) continue;                                 // taken out again: nothing the chapter needs
      if (chapterId === null && row.sub) continue;           // built in another chapter: its parts are counted there
      const have = rows.get(row.key);
      if (have) have.units.push(...row.units); else rows.set(row.key, { ...row, units: row.units.slice() });
    }
    for (const ui of s.own) if (!units.includes(ui)) units.push(ui);
  });
  return { rows: [...rows.values()], tools, units, steps, first, last };
}
