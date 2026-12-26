// What the tests of the page work on, so that they run in a fresh clone: the example turntable, built here when it is not
// there yet, and two steps files that hold the situations the tests want to see.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cache = path.join(project, '.cache');

/** The Python to run the tools with: the one that is named, the active environment, .venv of the project, else the one on the PATH. */
export function pythonFor(given) {
  const of = (env) => [path.join(env, 'Scripts', 'python.exe'), path.join(env, 'bin', 'python')].find((f) => fs.existsSync(f));
  return given || (process.env.VIRTUAL_ENV && of(process.env.VIRTUAL_ENV)) || of(path.join(project, '.venv')) || (process.platform === 'win32' ? 'python' : 'python3');
}

/** The work folder of the example turntable (.cache/turntable): built from nothing when it is missing or older than the tools that make it. */
export function exampleManual(python) {
  const work = path.join(cache, 'turntable'), steps = path.join(work, 'steps.json');
  const makers = [path.join(project, 'examples', 'make_example.py'), ...['new_manual.py', 'step_extract.py', 'cad_common.py', 'build_model.py', 'plan_steps.py'].map((f) => path.join(project, 'tools', f))];
  const newest = Math.max(...makers.map((f) => fs.statSync(f).mtimeMs));
  const current = () => fs.existsSync(steps) && fs.statSync(steps).mtimeMs >= newest;
  if (current()) return work;
  console.log('building the example turntable in .cache (about 15 s) ...');
  const py = pythonFor(python), making = path.join(cache, `example-${process.pid}`), step = path.join(making, 'turntable.step');
  fs.mkdirSync(making, { recursive: true });
  const run = (...args) => {
    const r = spawnSync(py, args, { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`the example could not be built with ${py}: ${(r.stderr || r.stdout || String(r.error)).trim().split('\n').slice(-3).join(' ')}. The packages are in requirements.txt; --python names another Python`);
  };
  try {
    run(makers[0], step);
    run(makers[1], 'turntable', step, '--into', making);
    if (!current()) {                                    // another test that started at the same moment may have been faster
      fs.rmSync(work, { recursive: true, force: true });
      fs.renameSync(path.join(making, 'turntable'), work);
    }
  } catch (e) { if (!current()) throw e; } finally {
    fs.rmSync(making, { recursive: true, force: true });
  }
  return work;
}

/** JSON the way the planner writes it: one blank for each level, and 0.0 for a whole nought in a list. */
export const asPlanner = (doc) => JSON.stringify(doc, null, 1).replace(/^(\s+)0(,?)$/gm, '$10.0$2');

const unit3 = (v) => { const l = Math.hypot(...v); return v.map((x) => +(x / l).toFixed(3)); };
const step = (chapter, id, title, parts, dir, more = {}) => ({ id, chapter, title, text: '', parts, camera: { dir: unit3(dir), fit: null }, tools: [], notes: [], status: 'proposed', flags: [], why: '', ...more });

/**
 * The turntable for the tests of editing: 22 steps that put on each of its parts once. The plan the planner proposes is too
 * small for them. Here are a step of screws in the middle of a chapter, two bench builds that later steps mount, one of them
 * in a chapter that is optional, a step without parts, and inserts (the standoffs are heat-set inserts here).
 * Parts the example has besides those that are asked for by name go into the last step of their sub-assembly.
 * work: the example (only read), folder: where the changed copy goes. -> folder
 */
export function editManual(work, folder) {
  const load = (f) => JSON.parse(fs.readFileSync(path.join(work, f), 'utf8'));
  const save = (f, text) => { fs.mkdirSync(path.dirname(path.join(folder, f)), { recursive: true }); fs.writeFileSync(path.join(folder, f), text); };
  const plan = load('steps.json'), parts = load('model/parts.json'), questions = load('review/questions.json');
  const UP = [0.6, -0.5, 0.62], LOW = [0.6, -0.5, -0.62], IF = 'Only if the table is turned by a motor.';
  const left = new Map(parts.units.map((u) => [u.id, u]));
  const all = (what) => {                                 // the parts with such an id that no step has yet, 2 before 10
    const l = [...left.keys()].filter((id) => what.test(id)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const id of l) left.delete(id);
    return l;
  };
  const some = (n, what) => { const l = all(what); if (l.length !== n) throw new Error(`tests/example.mjs does not fit examples/make_example.py any more: ${l.length} parts are called ${what}, not ${n}`); return l; };
  const slide = (units, z, spin = false) => ({ units: [].concat(units), from: [0, 0, z], motion: 'slide', spin });
  const start = (unit) => ({ units: [].concat(unit), from: [0, 0, 0], motion: 'appear', spin: false });
  const bracket = some(1, /^Motor unit-1\/Motor bracket-/), drive = some(1, /^Motor unit-1\/NEMA17/), driveScrews = some(4, /^Motor unit-1\/ISO 4762/);
  const pulley = [...some(1, /^Motor unit-1\/GT2 pulley/), ...all(/^Motor unit-1\//)], motor = [...bracket, ...drive, ...driveScrews, ...pulley];
  const block = some(1, /^Turntable head-1\/Bearing block-/), [lower, upper] = some(2, /^Turntable head-1\/608ZZ/), spindle = some(1, /^Turntable head-1\/Spindle-/);
  const wheel = [...some(1, /^Turntable head-1\/GT2 pulley/), ...all(/^Turntable head-1\//)], head = [...block, lower, upper, ...spindle, ...wheel];
  const plate = some(1, /^Base plate-/), post = some(4, /standoff/i), board = some(1, /^Controller board-/), small = some(4, /^ISO 7380/), belt = some(1, /^GT2 belt/);
  const washers = some(4, /^Washer/), ofMotor = some(4, /^ISO 4762 M4x10/), ofHead = some(4, /^ISO 4762 M4x12/), table = all(/^Table-1(\/|$)/), last = all(/./);
  if (!table.length || !last.length) throw new Error('tests/example.mjs does not fit examples/make_example.py any more: no table, or nothing that holds it');
  const standoff = parts.units.find((u) => u.id === post[0]).file;
  for (const u of parts.units) if (u.file === standoff) u.kind = 'insert';
  const doc = {
    version: 1, model: 'model/model.glb', questions: 'review/questions.json', answers: 'review/answers.json',
    names: { ...plan.names, [standoff]: { name: 'M3 brass heat-set insert', kind: '' } },
    chapters: [
      { id: 'motor-unit', title: 'Build the motor unit on the bench', context: [], result: 'motor unit', optional: IF },
      { id: 'turntable-head', title: 'Build the turntable head on the bench', context: [], result: 'turntable head' },
      { id: 'turntable', title: 'Turntable', context: [] },
      { id: 'motor-unit-mount', title: 'Mount the motor unit', context: ['turntable', 'motor-unit'], optional: IF },
      { id: 'turntable-head-mount', title: 'Mount the turntable head', context: ['turntable', 'turntable-head'] },
    ],
    steps: [
      step('motor-unit', 'motor-unit-010', 'Start with the motor bracket', [start(bracket)], UP),
      step('motor-unit', 'motor-unit-020', 'Mount the stepper motor', [slide(drive, -60)], LOW),
      step('motor-unit', 'motor-unit-030', 'Screw the stepper motor to the motor bracket', [slide(driveScrews, 45, true)], UP, { tools: ['hex-2.5'] }),
      step('motor-unit', 'motor-unit-040', 'Fit the 20-tooth GT2 pulley', [slide(pulley, 50)], UP),
      step('turntable-head', 'turntable-head-010', 'Start with the bearing block', [start(block)], UP),
      step('turntable-head', 'turntable-head-020', 'Fit the lower bearing', [slide(lower, -40)], LOW),
      step('turntable-head', 'turntable-head-030', 'Fit the upper bearing', [slide(upper, 40)], UP),
      step('turntable-head', 'turntable-head-040', 'Fit the spindle', [slide(spindle, 80)], UP),
      step('turntable-head', 'turntable-head-050', 'Fit the 60-tooth GT2 pulley', [slide(wheel, 50)], UP),
      step('turntable', 'turntable-010', 'Start with the base plate', [start(plate)], UP),
      step('turntable', 'turntable-020', 'Press 4 heat-set inserts into the base plate', [slide(post, 40)], UP, { text: '4 \u00d7 M3 brass heat-set inserts.', tools: ['soldering iron'] }),
      step('turntable', 'turntable-060', 'Mount the controller board', [slide(board, 50)], UP),
      step('turntable', 'turntable-070', 'Screw the controller board to the base plate', [slide(small.slice(0, 3), 45, true)], UP, { tools: ['hex-2'], flags: ['assumption: three screws first, the last one after the board is straight'] }),
      step('turntable', 'turntable-080', 'Fit the last screw of the board', [slide(small[3], 45, true)], UP, { tools: ['hex-2'] }),
      step('turntable', 'turntable-090', 'Check that the board lies flat', [], UP, { text: 'Look along its edge.', why: "the owner's rule: check the board" }),
      step('turntable', 'motor-unit-mount-010', 'Lay the belt loosely in place', [start(belt)], UP),
      step('motor-unit-mount', 'motor-unit-mount-020', 'Mount the motor unit', [slide(motor, 90)], UP),
      step('motor-unit-mount', 'motor-unit-mount-030', 'Screw the motor bracket to the base plate', [slide(washers, 40), slide(ofMotor, 60, true)], UP, { tools: ['hex-3'] }),
      step('turntable-head-mount', 'turntable-head-mount-010', 'Mount the turntable head', [slide(head, 90)], UP),
      step('turntable-head-mount', 'turntable-head-mount-020', 'Screw the bearing block to the base plate', [slide(ofHead, 60, true)], UP, { tools: ['hex-3'] }),
      step('turntable-head-mount', 'turntable-head-mount-030', 'Fit the table', [slide(table, 60)], UP),
      step('turntable-head-mount', 'turntable-head-mount-040', 'Fasten the table', [slide(last, 45, true)], UP, { tools: ['hex-2.5'] }),
    ],
  };
  const ids = new Set(doc.steps.map((s) => s.id));
  for (const q of questions.questions) q.steps = q.steps.filter((x) => ids.has(x));
  save('steps.json', asPlanner(doc) + '\n');
  save('model/parts.json', JSON.stringify(parts));
  save('review/questions.json', JSON.stringify(questions, null, 1));
  fs.copyFileSync(path.join(work, 'model', 'model.glb'), path.join(folder, 'model', 'model.glb'));
  return folder;
}

const HARDWARE = new Set(['fastener', 'insert', 'nut', 'washer']);
/**
 * A small manual cut out of any model: 14 steps in three chapters, for the tests of reading (test_player.mjs). The base has
 * two equal bearings (or another equal pair), the motor module is 8 parts built on the bench, the top mounts it. Which parts
 * play these roles is found by size, kind and place, so the titles name the role, not always the part.
 * parts: parts.json of the model. It needs 35 parts, two of them equal and no hardware, and four equal screws or the like.
 */
export function sampleManual(parts) {
  const need = (x, what) => { if (!x) throw new Error(`the sample manual cannot be cut out of this model: it has no ${what}`); return x; };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const up0 = parts.cadUp || [0, 1, 0], up = up0.map((x) => x / Math.hypot(...up0));
  const side = [0, 1, 2].map((k) => (k === [0, 1, 2].reduce((m, j) => (Math.abs(up[j]) < Math.abs(up[m]) ? j : m), 0) ? 1 : 0));
  const e2 = (() => { const v = cross(up, side), l = Math.hypot(...v); return v.map((x) => x / l); })(), e1 = cross(e2, up);
  const look = (u, a, b) => unit3([0, 1, 2].map((k) => u * up[k] + a * e1[k] + b * e2[k]));
  const along = (d) => up.map((x) => +(x * d).toFixed(1));
  const FRONT = look(0.59, 0.763, 0.471), BELOW = look(-0.564, 0.744, 0.478), BENCH = look(0.511, 0.699, -0.621);

  const left = new Set(parts.units);
  const size = (u) => Math.hypot(...[0, 1, 2].map((k) => u.box[1][k] - u.box[0][k]));
  const far = (a, b) => Math.hypot(...[0, 1, 2].map((k) => a.centre[k] - b.centre[k]));
  const bySize = (l) => [...l].sort((a, b) => size(b) - size(a) || (a.id < b.id ? -1 : 1));
  const take = (l) => { for (const u of l) left.delete(u); return l.map((u) => u.id); };
  const plain = () => bySize([...left].filter((u) => !HARDWARE.has(u.kind)));
  const equal = (n, test) => {                           // groups of n equal parts that are still free
    const files = new Map();
    for (const u of left) if (test(u)) files.set(u.file, [...(files.get(u.file) || []), u]);
    return [...files.values()].filter((l) => l.length >= n);
  };
  const base = need(parts.units.find((u) => u.fixed) || plain()[0], 'part to start with');
  take([base]);
  // the pair: bearings before others, near the middle of the base; the lower one goes in first
  const pairs = equal(2, (u) => !HARDWARE.has(u.kind)).sort((a, b) => (b[0].kind === 'bearing') - (a[0].kind === 'bearing') || far(a[0], base) - far(b[0], base));
  const pair = need(pairs[0], 'two equal parts').sort((a, b) => far(a, base) - far(b, base)).slice(0, 2).sort((a, b) => dot(a.centre, up) - dot(b.centre, up));
  take(pair);
  const motor = need(plain().filter((u) => u.kind === 'motor').sort((a, b) => far(a, base) - far(b, base))[0] || plain()[0], 'motor or other larger part');
  take([motor]);
  const near = (l) => [...l].sort((a, b) => far(a, motor) - far(b, motor) || (a.id < b.id ? -1 : 1));
  const four = need(equal(4, (u) => HARDWARE.has(u.kind)).map((l) => near(l).slice(0, 4)).sort((a, b) => far(a[3], motor) - far(b[3], motor))[0], 'four equal screws');
  take(four);
  const mod = near(plain()).slice(0, 3);
  take(mod);
  const next = () => { const u = need(plain()[0] || bySize(left)[0], '35 parts'); return take([u])[0]; };
  const cover = next(), one = [next(), next(), next(), next(), next(), next(), next(), next(), next()];
  const screws = (n) => { const l = [...left].sort((a, b) => HARDWARE.has(b.kind) - HARDWARE.has(a.kind) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)); need(l.length >= n, '35 parts'); return take(l.slice(0, n)); };

  const slide = (units, d, spin = false) => ({ units: [].concat(units), from: along(d), motion: 'slide', spin });
  const still = (unit) => ({ units: [unit], from: [0, 0, 0], motion: 'appear', spin: false });
  const note = (kind, text) => ({ kind, text, source: 'inferred', confirmed: false });
  const f4 = four.map((u) => u.id), module = [motor.id, ...mod.map((u) => u.id), ...f4];
  return {
    version: 1, model: 'model/model.glb',
    chapters: [{ id: 'base', title: 'Base', context: [] }, { id: 'motor-module', title: 'Drive motor module', context: [] }, { id: 'top', title: 'Top', context: ['base'] }],
    steps: [
      step('base', 'base-010', 'Start with the base', [still(base.id)], FRONT, { text: 'Put the base on the bench, flat side down.', why: 'The base is the fixed component of the assembly.' }),
      step('base', 'base-020', 'Fit the lower bearing', [slide(pair[0].id, -75)], BELOW, { text: 'Push the bearing into the base from below.', notes: [note('tip', 'Some bearings have a wide and a narrow side: check the orientation against the picture.')],
        flags: ['Direction guessed: the bearing sits below the middle of the base, so it is shown entering from below.'], why: 'Concentric mate with the base.' }),
      step('base', 'base-030', 'Fit the upper bearing', [slide(pair[1].id, 65)], FRONT, { text: 'Push the second bearing into the top of the base.', why: 'Coincident with the top face of the base.' }),
      step('base', 'base-040', 'Fit the cover plate', [slide(cover, 55)], look(0.664, -0.313, 0.749), { status: 'approved', why: 'Two concentric mates with the base.' }),
      step('motor-module', 'mod-010', 'Take the drive motor', [still(motor.id)], BENCH, { text: 'Build this module on the bench.' }),
      step('motor-module', 'mod-020', 'Add the spacer and the driver board', [slide(mod[0].id, 40), slide(mod[1].id, 70)], BENCH, { text: 'The spacer goes on first, then the board.', notes: [note('warning', 'Handle the driver board by its edges.')], why: 'Both are concentric with the holes of the motor.' }),
      step('motor-module', 'mod-030', 'Close the lid', [slide(mod[2].id, 55), slide(f4, 125, true)], BENCH, { text: 'Fit the lid and fasten it with four screws.', tools: ['hex-2.5'], why: 'Screws are concentric with the lid and the board.' }),
      step('top', 'top-010', 'Insert the main shaft', [slide(one[0], 95)], FRONT, { text: 'Lower the shaft through both bearings.', why: 'Concentric with the lower bearing.' }),
      step('top', 'top-020', 'Fasten the back plate', [slide(one[1], -45), slide(screws(6), -85, true)], BELOW, { text: 'Hold the plate against the shaft from below and fit six screws.', tools: ['hex-3'], flags: ['Five of the six screws are pattern copies: check the count.'], why: 'Screws are concentric with the back plate.' }),
      step('top', 'top-030', 'Close the bottom', [slide(one[2], -45), slide(screws(3), -80, true)], BELOW, { tools: ['hex-2.5'], why: 'Lid and screws mate with the underside of the base.' }),
      step('top', 'top-040', 'Mount the table', [slide(one[3], 110)], FRONT, { text: 'Lower the table onto the shaft and the upper bearing.', why: 'Concentric with the shaft.' }),
      step('top', 'top-050', 'Fit the gearbox and mount the motor module', [slide(one[4], 70), slide(module, 130)], BENCH, { text: 'Slide the gearbox into the table, then the finished motor module onto it.', flags: ['The whole motor module moves as one body in this step.'], why: 'The module was built in its own chapter.' }),
      step('top', 'top-060', 'Fit the motor, pulley and belt', [slide(one[5], 90), slide(one[6], -50), still(one[7])], look(-0.404, -0.561, 0.731), { text: 'The belt is shown in place: loop it over both pulleys.', notes: [note('warning', 'Do not tension the belt before the motor screws are in.')], flags: ['A belt cannot slide into place, so it fades in.'], why: 'The belt is concentric with the pulley.' }),
      step('top', 'top-070', 'Close the belt cover', [slide(one[8], -60), slide(screws(5), -100, true)], BELOW, { tools: ['hex-2.5'], why: 'The cover mates with the underside of the table.' }),
    ],
  };
}
