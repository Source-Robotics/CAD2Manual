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
// A step's camera may carry "up": [x, y, z], a direction in CAD axes that points up on the screen for
// this step; without it the model's up does. Meant for small bench builds that sit tilted in the machine.
//
// A chapter may carry "optional": "<the condition, one sentence>" ("Only if the table is turned by a
// motor."). It plays at its place like any chapter; readers mark it and its steps as optional and show the condition
// (optionalOf). Its parts are not shown afterwards because no later chapter has it in its context: that is the writer's
// part of it, and a chapter that is not optional itself but shows an optional one is reported as a problem.

export const CAM_S = 0.8;        // seconds: camera travels to the step's view, the step's parts wait at their start
export const ENTRY_S = 1.2;      // seconds per parts entry; entries play one after another
export const HOLD_S = 0.5;       // seconds of rest at the end
export const MAX_MOVE_S = 6.0;   // many entries are squeezed into this
export const SPIN_TURNS = 3;     // screws turn this often while they arrive
const TRAILS_PER_ENTRY = 12;     // more units than this in one entry share one trail

// Serious doubts: a flag that starts with one of these keywords and a colon. Every other flag is minor.
const SERIOUS_RE = /^(BLOCKED|CANNOT REACH|CLOSED IN|NOT HELD):\s*([\s\S]*)$/;
const SERIOUS_WORDS = { 'BLOCKED': 'no free way in', 'CANNOT REACH': 'cannot be reached', 'CLOSED IN': 'closed in', 'NOT HELD': 'not held' };

/** The serious doubts among a step's flags: [{ key, label, text, flag }]. */
export function seriousFlags(src) {
  const out = [];
  for (const f of (src && src.flags) || []) {
    const m = typeof f === 'string' ? SERIOUS_RE.exec(f) : null;
    if (m) out.push({ key: m[1], label: SERIOUS_WORDS[m[1]], text: m[2].trim(), flag: f });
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

/**
 * How many words a reader has to read on the panel of a step, as the reader view shows it: { title, text, doubts, notes }.
 * A doubt counts with its heading ("Open doubt: cannot be reached"), a note with its kind; an approved step shows no doubts.
 */
export function readingWords(src) {
  const words = (x) => (String(x == null ? '' : x).match(/\S+/g) || []).length;
  const doubts = src && src.status !== 'approved' ? seriousFlags(src) : [];
  return {
    title: words(src && src.title), text: words(src && src.text),
    doubts: doubts.reduce((n, d) => n + 2 + words(d.label) + words(d.text), 0),
    notes: ((src && src.notes) || []).reduce((n, x) => n + (x && x.text ? 1 + words(x.text) : 0), 0),
  };
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const ease = (x) => { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); };
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function buildPlan(doc, units, mates = []) {
  const problems = [];
  const say = (level, step, text) => problems.push({ level, step, text });
  const byId = new Map(units.map((u) => [u.id, u]));
  const n = units.length;

  const chapters = new Map();
  for (const c of doc.chapters || []) {
    if (chapters.has(c.id)) say('error', null, `chapter id "${c.id}" is used twice`);
    chapters.set(c.id, c);
  }
  for (const c of chapters.values()) for (const x of c.context || []) if (!chapters.has(x)) say('error', null, `chapter "${c.id}" has unknown chapter "${x}" in its context`);
  for (const c of chapters.values()) if (c.result !== undefined && !(typeof c.result === 'string' && c.result.trim())) say('warning', null, `chapter "${c.id}" has a "result" that is not a text: it is not used`);
  for (const c of chapters.values()) {
    if (c.optional !== undefined && c.optional !== false && optionalOf(c) === null) say('warning', null, `chapter "${c.id}" has an "optional" that is not a text: the chapter is not shown as optional`);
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
    for (const u of units) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], u.box[0][k]); mx[k] = Math.max(mx[k], u.box[1][k]); }
    diag = n ? len([mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]) : 1;
  }

  // chapter id -> Int32Array(n): index of the first step of that chapter that lists the unit, or -1
  const firstIn = new Map();
  (doc.steps || []).forEach((src, i) => {
    if (!firstIn.has(src.chapter)) firstIn.set(src.chapter, new Int32Array(n).fill(-1));
    const f = firstIn.get(src.chapter);
    for (const p of src.parts || []) for (const id of p.units || []) { const u = byId.get(id); if (u && f[u.index] < 0) f[u.index] = i; }
  });
  const listedIn = new Map();                 // chapter id -> Uint8Array(n): listed by a step of that chapter so far
  const firstStep = new Int32Array(n).fill(-1);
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
    const allowed = [src.chapter, ...((ch && ch.context) || [])];
    for (const c of allowed) if (!listedIn.has(c)) listedIn.set(c, new Uint8Array(n));
    const mine = listedIn.get(src.chapter);

    const own = new Uint8Array(n);
    const entries = [];
    const labels = [];                        // groups of identical new parts in one entry: the picture says how many ("4 ×")
    for (const p of src.parts || []) {
      const idx = [];
      for (const id of p.units || []) {
        const u = byId.get(id);
        if (!u) { say('error', src.id, `unknown unit "${id}"`); continue; }
        if (own[u.index]) { say('warning', src.id, `unit "${id}" is listed twice in this step`); continue; }
        own[u.index] = 1;
        idx.push(u.index);
      }
      if (p.motion && p.motion !== 'slide' && p.motion !== 'appear') say('warning', src.id, `unknown motion "${p.motion}", played as slide`);
      const motion = p.motion === 'appear' ? 'appear' : 'slide';
      const ok = Array.isArray(p.from) && p.from.length === 3 && p.from.every(Number.isFinite);
      const from = motion === 'slide' && ok ? p.from.slice() : [0, 0, 0];
      if (motion === 'slide' && len(from) < 1e-6) say('warning', src.id, 'a slide entry has no "from" offset, so nothing moves');
      // spin: about the travel direction, through the axis of a concentric mate if one runs that way
      let pivots = null;
      if (p.spin && motion === 'slide' && len(from) > 1e-6) {
        const axis = from.map((x) => x / len(from));
        pivots = idx.map((ui) => {
          const hit = (mateOf.get(ui) || []).find((m) => m.type === 1 && m.dir && m.point && Math.abs(dot(m.dir, axis)) > 0.985);
          return { axis, point: hit ? hit.point : units[ui].centre };
        });
      }
      const relisted = idx.length > 0 && idx.every((ui) => firstStep[ui] >= 0);
      entries.push({ units: idx, from, motion, spin: !!pivots, pivots, relisted });
      const same = new Map();
      for (const ui of idx) {
        if (firstStep[ui] >= 0) continue;     // placed earlier: part of a body that is moved, not a new part
        const k = units[ui].file + '|' + ((units[ui].info && units[ui].info.config) || '');
        if (!same.has(k)) same.set(k, []);
        same.get(k).push(ui);
      }
      for (const g of same.values()) if (g.length > 1) labels.push({ units: g, text: g.length + ' \u00d7' });
    }

    // "show": the finished work of other chapters, for this step only
    const extra = new Uint8Array(n);
    const showOf = [];                        // per shown chapter: { chapter, units }
    if (src.show !== undefined && !(Array.isArray(src.show) && src.show.every((c) => typeof c === 'string'))) say('warning', src.id, '"show" is not a list of chapter ids: it is not used');
    else for (const c of new Set(src.show || [])) {
      if (!chapters.has(c)) { say('error', src.id, `unknown chapter "${c}" in "show"`); continue; }
      const f = firstIn.get(c);
      const list = [];
      if (f) for (let ui = 0; ui < n; ui++) if (f[ui] >= 0 && !own[ui] && !extra[ui]) { extra[ui] = 1; list.push(ui); }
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
      const usual = seen && !own[ui] && !(mountAt && mountAt[ui] > i);
      if (usual || extra[ui]) home.push(ui);
      if (extra[ui] && !usual) shown.push(ui);
      if (own[ui] && mine[ui]) say('warning', src.id, `unit "${units[ui].id}" was already placed in this chapter`);
    }
    // what each shown chapter is called in the picture: what it builds ("result"), else its title
    const names = showOf.map((g) => {
      const c = chapters.get(g.chapter);
      const r = typeof c.result === 'string' ? c.result.replace(/\s+/g, ' ').trim() : '';
      return { chapter: g.chapter, units: g.units, text: r ? r.charAt(0).toUpperCase() + r.slice(1) : String(c.title || g.chapter) };
    });
    const ownList = [];
    for (let ui = 0; ui < n; ui++) if (own[ui]) { ownList.push(ui); mine[ui] = 1; if (firstStep[ui] < 0) firstStep[ui] = i; }
    // a chapter that starts from nothing must not open on an empty picture: its first part is there from the start of the step
    if (home.length === shown.length && entries.length && entries[0].motion === 'appear') entries[0].fromStart = true;

    const nE = entries.length;
    const move = nE ? Math.min(MAX_MOVE_S, ENTRY_S * nE) : 0.3;
    const duration = CAM_S + move + HOLD_S;
    steps.push({
      src, index: i, entries, own: ownList, home, labels, shown, names,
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
  for (let ui = 0; ui < n; ui++) if (firstStep[ui] < 0) missing.push(units[ui].id);
  if (missing.length) say('warning', null, `${missing.length} of ${n} units are never placed: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ', ...' : ''}`);

  return { doc, units, byId, steps, chapters, chapterOrder: [...firstIn.keys()], problems, hints, firstStep, mateOf, diag, missing };
}

/** A reusable result object for evaluate(). */
export function makeState(n) {
  return {
    visible: new Uint8Array(n), fading: new Uint8Array(n), mix: new Float32Array(n),
    offset: new Float32Array(n * 3), spin: new Float32Array(n), pivot: new Array(n).fill(null),
    fadeAlpha: -1, trails: [], trailAlpha: 1, moving: 0,
  };
}

/**
 * Sets `out` for step i at time t in 0..1:
 *   0 .. camEnd        the camera travels; the step's sliding parts wait at their start offset
 *   camEnd .. moveEnd  the entries play one after another (slide in, or fade in at home)
 *   moveEnd .. 1       rest; the step's parts keep the accent colour
 * out.fadeAlpha is -1, or the opacity of the units flagged in out.fading.
 * out.trails holds one segment [x0,y0,z0, x1,y1,z1] (CAD mm) per path line still to travel.
 */
export function evaluate(plan, i, t, out) {
  const s = plan.steps[i];
  const U = plan.units;
  out.visible.fill(0); out.fading.fill(0); out.mix.fill(0); out.offset.fill(0); out.spin.fill(0);
  out.fadeAlpha = -1;
  out.trails.length = 0;
  out.moving = 0;
  for (const ui of s.home) out.visible[ui] = 1;
  const T = s.timing;
  out.trailAlpha = ease(t / T.camEnd);            // path lines come up while the camera arrives
  if (s.shown.length) {                           // "show": the finished work of other chapters comes up with them
    const p = out.trailAlpha;
    const mid = p > 0.001 && p < 0.999;
    for (const ui of s.shown) { out.visible[ui] = p > 0.001 ? 1 : 0; if (mid) out.fading[ui] = 1; }
    if (mid) out.fadeAlpha = p;
  }
  const tm = clamp01((t - T.camEnd) / Math.max(1e-6, T.moveEnd - T.camEnd));
  const nE = s.entries.length;
  s.entries.forEach((e, k) => {
    const p = e.fromStart ? 1 : ease(tm * nE - k);
    if (e.motion === 'appear') {
      const mid = p > 0.001 && p < 0.999;
      for (const ui of e.units) { out.visible[ui] = p > 0.001 ? 1 : 0; out.mix[ui] = 1; if (mid) out.fading[ui] = 1; }
      if (mid) out.fadeAlpha = p;
      return;
    }
    const k1 = 1 - p;
    e.units.forEach((ui, j) => {
      out.visible[ui] = 1;
      out.mix[ui] = 1;
      out.offset[ui * 3] = e.from[0] * k1; out.offset[ui * 3 + 1] = e.from[1] * k1; out.offset[ui * 3 + 2] = e.from[2] * k1;
      if (e.spin) { out.spin[ui] = SPIN_TURNS * 2 * Math.PI * k1; out.pivot[ui] = e.pivots[j]; }
    });
    if (k1 > 0.004) {
      out.moving += e.units.length;
      const single = e.relisted || e.units.length > TRAILS_PER_ENTRY;
      const ends = single ? [centreOf(U, e.units)] : e.units.map((ui) => U[ui].centre);
      for (const c of ends) out.trails.push([c[0] + e.from[0] * k1, c[1] + e.from[1] * k1, c[2] + e.from[2] * k1, c[0], c[1], c[2]]);
    }
  });
  return out;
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
    if (e.motion === 'slide') grow([b[0].map((x, k) => x + e.from[k]), b[1].map((x, k) => x + e.from[k])]);
  }
  const cam = s.src.camera || {};
  if (Array.isArray(cam.fit) && cam.fit.length) {
    for (const id of cam.fit) { const u = plan.byId.get(id); if (u) boxes.push(u.box); }
    return boxes;
  }
  if (!boxes.length) {                       // a step without parts: show what is there
    for (const ui of s.home) boxes.push(U[ui].box);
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
  for (const ui of s.shown) boxes.push(U[ui].box);     // "show": what the step shows on purpose is framed whole
  return boxes;
}

/**
 * The step's own units grouped for the parts list: new parts by file; units that an earlier step placed (a finished
 * sub-assembly being moved) as ONE row per parts entry, whatever chapters built it. Such a row is named after the
 * chapter that finished it: the chapter of the latest earlier step that lists one of its units.
 */
export function partsList(plan, i) {
  const s = plan.steps[i];
  const U = plan.units;
  const rows = new Map();
  s.entries.forEach((e, k) => {
    for (const ui of e.units) {
      const first = plan.firstStep[ui];
      const sub = first >= 0 && first < i;       // placed by an earlier step: part of a sub-assembly being mounted
      const key = sub ? 'sub:' + k : 'file:' + U[ui].file + '|' + ((U[ui].info && U[ui].info.config) || '');
      if (!rows.has(key)) rows.set(key, { key, sub, chapter: null, file: sub ? null : U[ui].file, kind: sub ? 'sub-assembly' : U[ui].kind, units: [] });
      rows.get(key).units.push(ui);
    }
  });
  for (const row of rows.values()) {
    if (!row.sub) continue;
    row.key = 'sub:' + row.units.join('.');
    const mine = new Set(row.units);
    for (let j = i - 1; j >= 0 && row.chapter === null; j--) if (plan.steps[j].own.some((ui) => mine.has(ui))) row.chapter = plan.steps[j].src.chapter;
  }
  return [...rows.values()];
}

/**
 * What a chapter needs, for its opening card: the parts its steps place for the first time (grouped by file),
 * the finished sub-assemblies it brings in (one row each), and the tools of its steps.
 */
export function chapterNeeds(plan, chapterId) {
  const rows = new Map();
  const tools = [];
  const units = [];
  let steps = 0, first = -1, last = -1;
  plan.steps.forEach((s, i) => {
    if (s.src.chapter !== chapterId) return;
    if (first < 0) first = i;
    last = i;
    steps++;
    for (const t of s.src.tools || []) if (!tools.includes(t)) tools.push(t);
    for (const row of partsList(plan, i)) {
      const have = rows.get(row.key);
      if (have) have.units.push(...row.units); else rows.set(row.key, { ...row, units: row.units.slice() });
    }
    for (const ui of s.own) if (!units.includes(ui)) units.push(ui);
  });
  return { rows: [...rows.values()], tools, units, steps, first, last };
}
