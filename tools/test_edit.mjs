// Tests of quick editing: the edit functions (player/src/edit.js), the command line (tools/edit_steps.mjs), what the
// local server writes, and the review page: drag, the menu of a part, undo, saving by itself, following the file,
// remarks. And that a reader (no review=1) notices nothing of it.
//
//   node tools/test_edit.mjs [--from <work folder>] [--only pure,cli,server,page,follow,reader] [--files 300] [--seed 1]
//                            [--old <player folder>] [--port 0] [--shots <dir>] [--check] [--python <file>] [--keep]
//
//   --from   a work folder with model/ and steps.json (also --data). Without it the example turntable, built in .cache
//            when it is not there (about 15 s, needs the Python packages of requirements.txt), with a steps file of its own
//            (tests/example.mjs: editManual). The folder is only read: everything happens on copies in
//            .cache/edit-test-<pid>, which is removed afterwards (--keep leaves it).
//   --only   some of the parts; they do not depend on each other and can run side by side.
//   --old    a player folder with another dist/: the reader view of both must be the same, pixel by pixel.
//   --check  also have the planner measure the order from the page (up to 30 s; wants the Python packages).
//   --python the Python for that and for building the example, when it is neither the active environment nor .venv.
// Exit code 1 if a check fails.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer, listen, saveText, buildPlayer } from '../player/serve.mjs';
import { applyEdit, applyEdits, modelOf, Refused, NOT_MEASURED } from '../player/src/edit.js';
import { sideOf } from '../player/src/quick.js';
import { writerFor, partName, toolName, subAssembly } from '../player/src/names.js';
import { launch } from './browser.mjs';
import { numbers, randomFile } from './tests/hand_edits.mjs';
import { exampleManual, editManual, pythonFor } from './tests/example.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const opt = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const root = path.join(project, '.cache', `edit-test-${process.pid}`);
if (!process.argv.includes('--keep')) process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });      // also after an error
const fail = (text) => { console.error('test_edit: ' + text); process.exit(1); };
const given = opt('from', opt('data', null));
let from;
try { from = given ? path.resolve(given) : editManual(exampleManual(opt('python', null)), path.join(root, 'example')); } catch (e) { fail(e.message); }
if (!fs.existsSync(path.join(from, 'steps.json')) || !fs.existsSync(path.join(from, 'model', 'model.glb'))) fail(`${from} is no work folder with steps.json and model/model.glb`);
const PARTS = ['pure', 'cli', 'server', 'page', 'follow', 'reader'];
const only = opt('only', PARTS.join()).split(',');
const shots = opt('shots', null) ? path.resolve(opt('shots')) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });

/** A fresh copy of the work folder for one part of the tests. */
function copyOf(name) {
  const d = path.join(root, name);
  for (const s of ['model', 'review', 'history']) fs.mkdirSync(path.join(d, s), { recursive: true });
  for (const f of ['model/model.glb', 'model/parts.json', 'steps.json', 'plan_cache.json', 'review/questions.json', 'review/rules.json', 'history/as-planned.json']) if (fs.existsSync(path.join(from, f))) fs.copyFileSync(path.join(from, f), path.join(d, f));
  return d;
}
const read = (d, f = 'steps.json') => fs.readFileSync(path.join(d, f), 'utf8');
const load = (d, f) => JSON.parse(read(d, f));
const results = [];
const ok = (name, cond, extra = '') => { results.push([!!cond, name]); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? '  ' + extra : '')); return !!cond; };
const note = (text) => console.log('     ' + text);

const TEXT = read(from), BASE = JSON.parse(TEXT), MODEL = modelOf(load(from, 'model/parts.json'));
const unitsOf = (s) => s.parts.flatMap((p) => p.units);
const KIND = new Map(MODEL.units.map((u) => [u.id, u.kind]));
const hard = (u) => ['fastener', 'insert', 'nut', 'washer'].includes(KIND.get(u));

/** What is wrong with a steps file, found without edit.js and without plan.js. */
function faults(doc) {
  const bad = [], S = doc.steps, first = new Map(), content = new Map(), lastStepOf = new Map();
  const ids = S.map((s) => s.id);
  if (new Set(ids).size !== ids.length) bad.push('an id is there twice');
  const runs = [];
  for (const s of S) if (runs.at(-1) !== s.chapter) runs.push(s.chapter);
  if (new Set(runs).size !== runs.length) bad.push('a chapter is cut in two');
  const order = doc.chapters.map((c) => c.id);
  if (runs.join() !== order.filter((c) => runs.includes(c)).join()) bad.push('the chapters are listed in another order than their steps');
  S.forEach((s, i) => lastStepOf.set(s.chapter, i));
  S.forEach((s, i) => {
    if (!content.has(s.chapter)) content.set(s.chapter, new Set());
    for (const p of s.parts) {
      const old = p.units.filter((u) => first.has(u));
      if (!p.units.length) bad.push(`${s.id}: an empty parts entry`);
      if (old.length && old.length < p.units.length) bad.push(`${s.id}: new parts and mounted ones in one entry`);
      if (old.length) {
        let src = null;
        for (let j = i - 1; j >= 0 && src === null; j--) if (unitsOf(S[j]).some((u) => old.includes(u))) src = S[j].chapter;
        if (src === s.chapter) bad.push(`${s.id}: puts on parts that its own chapter has put on already`);
        else if (lastStepOf.get(src) > i) bad.push(`${s.id}: mounts ${src} before it is finished`);
        else if ([...content.get(src)].sort().join() !== [...p.units].sort().join()) bad.push(`${s.id}: does not mount ${src} in one piece`);
      }
    }
    for (const u of unitsOf(s)) { if (!first.has(u)) first.set(u, i); content.get(s.chapter).add(u); }
  });
  const missing = MODEL.units.filter((u) => !first.has(u.id));
  if (missing.length) bad.push(`${missing.length} parts are in no step, ${missing[0].id}`);
  if (S.some((s) => !s.parts.length && !s.title)) bad.push('a step without parts and without a title');
  for (const c of doc.chapters) for (const x of c.context) if (!c.optional && (doc.chapters.find((y) => y.id === x) || {}).optional) bad.push(`${c.id} shows ${x}, which is optional`);
  for (const c of doc.chapters) for (const x of (c.optional && c['instead of']) || []) if (c.context.includes(x)) bad.push(`${c.id} shows ${x}, which it is built instead of`);
  return bad;
}
/** A step (index) for which test(s, i) holds, or a crash with a clear word. */
const find = (doc, what, test) => { const i = doc.steps.findIndex(test); if (i < 0) throw new Error(`the data has no step for "${what}"`); return i; };
const mountsIn = (doc) => { const seen = new Set(), out = new Set(); doc.steps.forEach((s, i) => { if (unitsOf(s).some((u) => seen.has(u))) out.add(i); unitsOf(s).forEach((u) => seen.add(u)); }); return out; };
const MOUNTS = mountsIn(BASE);
const inner = (i) => i > 0 && i < BASE.steps.length - 2 && [i - 1, i + 1, i + 2].every((j) => BASE.steps[j].chapter === BASE.steps[i].chapter && !MOUNTS.has(j)) && !MOUNTS.has(i);

// ================================================================= the functions
function pure() {
  console.log('\n--- names and edit functions');
  const names = [['M3_8mm', 'M3x8'], ['608ZZ.stp', '608ZZ'], ['Part1^Turntable', 'Part1'], ['motor_end_cap', 'motor end cap'], ['Bracket.SLDPRT', 'Bracket'], ['ISO 4762 M3x8', 'ISO 4762 M3x8']].filter(([f, n]) => partName(f) !== n);
  ok('names of parts come from the names of their files', !names.length, names.map(([f, n]) => `${f}: ${partName(f)}, not ${n}`).join('; '));
  ok('names of tools', toolName('hex-2.5') === '2.5 mm hex key' && toolName('ph-1') === 'PH1 cross-head screwdriver' && toolName('soft_mallet') === 'soft mallet');
  ok('names of sub-assemblies, with and without "result"', subAssembly({ result: 'motor unit' }, 4, 7).line === 'Motor unit, built on the bench: 7 parts' && subAssembly({ title: 'Motor' }, 4, 1).line === 'Sub-assembly from chapter 4, \u201cMotor\u201d: 1 part');
  ok('the file itself has no fault', faults(BASE).length === 0, faults(BASE).join('; '));
  const screws = find(BASE, 'screws', (s, i) => inner(i) && unitsOf(s).length > 2 && unitsOf(s).every(hard));
  const id = (i) => BASE.steps[i].id;
  const run = (e, doc = BASE) => applyEdit(doc, e, MODEL);
  const by = (doc, x) => doc.steps.find((s) => s.id === x);

  let r = run({ do: 'move', step: id(screws), after: id(screws + 1) });
  ok('move: the step changes place with the next one, and is marked as changed by hand', r.doc.steps[screws + 1].id === id(screws) && r.doc.steps[screws].id === id(screws + 1) && by(r.doc, id(screws)).pinned === true && by(r.doc, id(screws)).status === 'proposed' && by(r.doc, id(screws)).flags.includes(NOT_MEASURED));
  ok('move: old and new numbers', r.numbers.filter((n) => n.was !== n.now).map((n) => `${n.was}>${n.now}`).join() === `${screws + 1}>${screws + 2},${screws + 2}>${screws + 1}` || r.numbers.filter((n) => n.was !== n.now).length === 2, JSON.stringify(r.numbers.filter((n) => n.was !== n.now)));
  ok('the other steps are the very same objects, the old document is untouched', r.doc.steps.filter((s, i) => !BASE.steps.includes(s)).length === 1 && JSON.stringify(BASE) === JSON.stringify(JSON.parse(TEXT)));
  const two = run({ do: 'move', steps: [id(screws), id(screws + 1)], before: id(screws - 1) }).doc;
  ok('move two steps: they keep their order', two.steps.slice(screws - 1, screws + 2).map((s) => s.id).join() === [id(screws), id(screws + 1), id(screws - 1)].join());

  const order = BASE.chapters.map((c) => c.id), n = (c) => BASE.steps.filter((s) => s.chapter === c).length;
  const free = order.findIndex((c, k) => k > 0 && !BASE.chapters[k].context.length && !BASE.chapters[k - 1].context.length && n(c) && n(order[k - 1]) && !BASE.steps.some((s, i) => MOUNTS.has(i) && (s.chapter === c || s.chapter === order[k - 1])));
  r = run({ do: 'move chapter', chapter: order[free], before: order[free - 1] });
  ok('move chapter: the steps go along, the chapter is marked', r.doc.chapters[free - 1].id === order[free] && r.doc.chapters[free - 1].pinned === true && r.doc.steps.filter((s) => s.chapter === order[free]).length === n(order[free]) && !faults(r.doc).length, r.says[0]);
  r = run({ do: 'rename chapter', chapter: order[free], title: '  A new   name ' });
  ok('rename chapter', r.doc.chapters[free].title === 'A new name' && r.doc.chapters[free].edited.join() === 'title');

  const u = unitsOf(BASE.steps[screws]);
  r = run({ do: 'parts', units: [u[0]], from: id(screws), to: id(screws - 1) });
  ok('parts: one screw into the step before', unitsOf(by(r.doc, id(screws - 1))).includes(u[0]) && !unitsOf(by(r.doc, id(screws))).includes(u[0]) && !faults(r.doc).length);
  r = run({ do: 'parts', units: u.slice(0, 2), from: id(screws), new: 'after', title: 'Two of them' });
  ok('parts: a new step after it, on the same camera side', r.doc.steps[screws + 1].title === 'Two of them' && unitsOf(r.doc.steps[screws + 1]).length === 2 && r.doc.steps[screws + 1].pinned === true && JSON.stringify(r.doc.steps[screws + 1].camera.dir) === JSON.stringify(BASE.steps[screws].camera.dir) && r.doc.steps.length === BASE.steps.length + 1 && !faults(r.doc).length);
  r = run({ do: 'parts', units: u, from: id(screws), to: id(screws + 1) });
  ok('parts: all of them into another step: the empty step is gone', !by(r.doc, id(screws)) && r.doc.steps.length === BASE.steps.length - 1 && !faults(r.doc).length);
  r = run({ do: 'merge', step: id(screws) });
  ok('merge: with the step before it', !by(r.doc, id(screws)) && unitsOf(by(r.doc, id(screws - 1))).length === unitsOf(BASE.steps[screws - 1]).length + u.length && !faults(r.doc).length);
  const shown = structuredClone(BASE), picA = { file: 'pictures/a.jpg', text: 'A' }, picB = { file: 'pictures/b.jpg', text: 'B' };
  shown.steps[screws - 1].pictures = [picA];
  shown.steps[screws].pictures = [picA, picB];
  const pageA = { url: 'https://example.com/a', text: 'A' }, pageB = { url: 'https://example.com/b', text: 'B' };
  shown.steps[screws - 1].links = [pageA];
  shown.steps[screws].links = [{ ...pageA, text: 'The same page' }, pageB];
  const both = run({ do: 'merge', step: id(screws) }, shown);
  ok('merge: the pictures of both steps, each once', JSON.stringify(by(both.doc, id(screws - 1)).pictures) === JSON.stringify([picA, picB]) && !faults(both.doc).length, JSON.stringify(by(both.doc, id(screws - 1)).pictures));
  ok('merge: the links of both steps, each page once', JSON.stringify(by(both.doc, id(screws - 1)).links) === JSON.stringify([pageA, pageB]), JSON.stringify(by(both.doc, id(screws - 1)).links));
  ok('merge: steps without links get no field for them', !('links' in by(r.doc, id(screws - 1))));
  const wired = structuredClone(BASE), on = unitsOf(BASE.steps[screws - 1])[0], path = [[0, 0, 0], [0, 0, 30]];
  wired.cables = [{ id: 'loose', name: 'Cable', on, points: path }, { id: 'other', name: 'Cable', on, points: path }, { id: 'laid', name: 'Cable', on, points: path, 'instead of': 'loose' }];
  wired.steps[screws - 1].cables = ['loose', 'other'];
  wired.steps[screws].cables = ['laid'];
  const wires = run({ do: 'merge', step: id(screws) }, wired);
  ok('merge: the cables of both steps, without the loose end that is laid in the same step now', JSON.stringify(by(wires.doc, id(screws - 1)).cables) === '["other","laid"]' && !('cables' in by(r.doc, id(screws - 1))), JSON.stringify(by(wires.doc, id(screws - 1)).cables));
  const all = run({ do: 'parts', units: u, from: id(screws), to: id(screws + 1) }, shown);
  ok('parts: the pictures of a step that goes, go along with its parts', !by(all.doc, id(screws)) && JSON.stringify(by(all.doc, id(screws + 1)).pictures) === JSON.stringify([picA, picB]), JSON.stringify(by(all.doc, id(screws + 1)).pictures));
  ok('parts: and so do its links', JSON.stringify(by(all.doc, id(screws + 1)).links) === JSON.stringify(shown.steps[screws].links), JSON.stringify(by(all.doc, id(screws + 1)).links));
  const split = run({ do: 'split', step: id(screws - 1) }, r.doc);
  ok('split: the screws get their own step again', split.doc.steps.length === BASE.steps.length && !faults(split.doc).length);
  r = run({ do: 'add', after: id(screws), title: 'Grease the shaft' });
  const added = r.go;
  ok('add: without a title it is called "New step"', by(run({ do: 'add', after: id(screws), title: ' ' }).doc, added).title === 'New step');
  ok('add: a step without parts', r.doc.steps[screws + 1].id === added && by(r.doc, added).added === true && by(r.doc, added).parts.length === 0 && !faults(r.doc).length);
  ok('remove: that step goes away again, and the file is as it was', JSON.stringify(run({ do: 'remove', step: added }, r.doc).doc) === JSON.stringify(BASE));
  const action = BASE.steps.find((s) => !s.parts.length);
  if (action) ok('remove: a step that a rule makes is remembered, so that the next plan leaves it out', run({ do: 'remove', step: action.id }).doc.taken_out.length === 1);
  if (action) {
    let got = null, one = null;                          // some part that may go into that step, and then on into another one
    for (const s of BASE.steps) { if (got || !s.parts.length) continue; try { one = unitsOf(s)[0]; got = run({ do: 'parts', units: [one], from: s.id, to: action.id }).doc; got = run({ do: 'parts', units: [one], from: action.id, to: BASE.steps.find((x) => unitsOf(x).includes(one)).id }, got).doc; } catch (e) { if (!(e instanceof Refused)) throw e; got = null; } }
    if (got) ok('the same when it was given a part and the part went on: it is gone, and remembered', !by(got, action.id) && got.taken_out.length === 1 && got.taken_out[0].step === action.id && !faults(got).length);
    else note('no part of this data can go into the step without parts');
  }

  const press = BASE.steps.findIndex((s, i) => !MOUNTS.has(i) && s.parts.length === 1 && /^Press \d+ heat-set inserts/.test(s.title) && unitsOf(s).length > 3);
  if (press >= 0) {
    const ins = unitsOf(BASE.steps[press]), m = ins.length;
    r = run({ do: 'parts', units: [ins[0]], from: id(press), new: 'after', id: 'one-by-one' });
    ok('heat-set inserts: title and text count what is left', by(r.doc, id(press)).title.startsWith(`Press ${m - 1} heat-set insert`) && !by(r.doc, id(press)).text.includes(`${m} \u00d7`), `${by(r.doc, id(press)).title} | ${by(r.doc, id(press)).text}`);
    r = run({ do: 'parts', units: [ins[1]], from: id(press), to: 'one-by-one' }, r.doc);
    const same = JSON.stringify(ins.map((x) => MODEL.units.find((y) => y.id === x).file)) === JSON.stringify(ins.map(() => MODEL.units.find((y) => y.id === ins[0]).file));
    if (same) ok('sent one by one they are one entry again', by(r.doc, 'one-by-one').parts.length === 1 && by(r.doc, 'one-by-one').parts[0].units.length === 2 && !faults(r.doc).length);
  } else note('no step with several heat-set inserts in this data');

  const slide = find(BASE, 'a part that slides in', (s, i) => !MOUNTS.has(i) && s.parts.length === 1 && s.parts[0].motion === 'slide');
  const f0 = BASE.steps[slide].parts[0].from, way = (e) => run({ do: 'way', step: id(slide), ...e }).doc.steps[slide].parts[0];
  ok('way: from the other side', way({ flip: true }).from.every((x, k) => x === (f0[k] ? -f0[k] : 0)));
  ok('way: the distance', Math.abs(Math.hypot(...way({ distance: 77 }).from) - 77) < 0.02);
  ok('way: along an axis', JSON.stringify(way({ axis: '-z', distance: 50 }).from) === '[0,0,-50]');
  ok('way: just appears', way({ appear: true }).motion === 'appear');
  const bent = structuredClone(BASE);
  bent.steps[slide].parts[0].via = [[0, 0, 5]];
  ok('way: a new way in is a straight one, the corners of the old one go', !('via' in run({ do: 'way', step: id(slide), distance: 77 }, bent).doc.steps[slide].parts[0]) && !faults(run({ do: 'way', step: id(slide), flip: true }, bent).doc).length);
  r = run({ do: 'approve', step: id(screws) });
  ok('approve and back', by(r.doc, id(screws)).status === 'approved' && JSON.stringify(run({ do: 'approve', step: id(screws), on: false }, r.doc).doc) === JSON.stringify(BASE));
  r = run({ do: 'set', step: id(screws), title: 'Mine', tools: ['hex-3'] });
  ok('set: recorded in "edited"', by(r.doc, id(screws)).edited.join() === 'title,tools' && by(r.doc, id(screws)).pinned === undefined);
  r = run({ do: 'release', step: id(screws) }, run({ do: 'move', step: id(screws), after: id(screws + 1) }).doc);
  ok('release: the mark is gone', by(r.doc, id(screws)).pinned === undefined);
  try { run({ do: 'release', chapter: BASE.steps[screws].chapter }, run({ do: 'move', step: id(screws), after: id(screws + 1) }).doc); ok('release a chapter whose steps were moved: it says which', false); }
  catch (e) { ok('release a chapter whose steps were moved: it says which', /was not moved by hand, but one of its steps was: release \d+\./.test(e.message), e.message); }

  const moved = run({ do: 'move', step: id(screws), after: id(screws + 1) }, run({ do: 'approve', step: id(screws) }).doc).doc;
  ok('an approved step that is moved is marked too: put back to proposed, it still keeps its new place', by(moved, id(screws)).status === 'approved' && by(run({ do: 'approve', step: id(screws), on: false }, moved).doc, id(screws)).pinned === true);

  // a chapter that not everybody builds
  const maybe = BASE.chapters.filter((c) => c.optional).map((c) => c.id), hang = BASE.steps.findIndex((s, i) => MOUNTS.has(i) && maybe.includes(s.chapter));
  if (hang > 0) {
    const its = order.indexOf(BASE.steps[hang].chapter), later = (BASE.chapters.slice(its + 1).find((c) => n(c.id) && c.context.includes(BASE.chapters[its].context[0])) || {}).id;
    let said = null;
    try { run({ do: 'move', step: id(hang), after: BASE.steps.filter((s) => s.chapter === later).at(-1).id }); } catch (e) { said = e instanceof Refused ? e.message : 'CRASH ' + e.stack; }
    ok('refused: an optional sub-assembly mounted in a chapter that everybody builds', / is optional, so it cannot be in the chapter /.test(said), said === null ? 'it was done' : said);
    r = run({ do: 'move chapter', chapter: order[its], after: later });
    const shows = r.doc.chapters.find((c) => c.id === order[its]).context;
    ok('an optional chapter that is moved to a later place shows what was built until then', shows.includes(later) && !faults(r.doc).length, shows.join(', '));
  } else note('no optional chapter that mounts something in this data');

  // an optional chapter that is built instead of another one never shows it, wherever it is moved
  const swap = BASE.chapters.find((c) => c.optional && (c['instead of'] || []).length && n(c.id));
  if (swap) {
    const gone = swap['instead of'], early = order[order.indexOf(gone[0]) - 1], last = order.filter((c) => c !== swap.id).at(-1);
    const built = order.filter((c) => c !== swap.id && !BASE.chapters.find((x) => x.id === c).optional).at(-1);      // the last chapter that everybody builds
    let back = null, said = '';
    try { back = run({ do: 'move chapter', chapter: swap.id, after: last }, run({ do: 'move chapter', chapter: swap.id, after: early }).doc).doc; } catch (e) { said = e instanceof Refused ? e.message : 'CRASH ' + e.stack; }
    const shows = back ? back.chapters.find((c) => c.id === swap.id).context : [];
    ok('a chapter built instead of another: moved in front of it and back behind it, it shows what was built since, but not that one',
      back !== null && shows.includes(built) && !shows.some((c) => gone.includes(c)) && !faults(back).length, said || shows.join(', ') + ' | ' + (back ? faults(back).join('; ') : ''));
  } else note('no optional chapter that is built instead of another in this data');

  // what would break the file is refused with a sentence
  const mount = [...MOUNTS][0], built = (() => { const us = new Set(unitsOf(BASE.steps[mount])); return BASE.steps.findIndex((s) => unitsOf(s).some((x) => us.has(x))); })();
  const no = {
    'a mount step before what it mounts is built': { do: 'move', step: id(mount), before: id(built) },
    'one part out of a mounted sub-assembly': { do: 'parts', units: [unitsOf(BASE.steps[mount])[0]], from: id(mount), new: 'after' },
    'removing a step with parts': { do: 'remove', step: id(screws) },
    'a step that is not there': { do: 'move', step: 'no-such-step', to: 3 },
    'a place that is not there': { do: 'move', step: id(screws), to: 100000 },
    'a part that is not in the step': { do: 'parts', units: [unitsOf(BASE.steps[slide])[0]], from: id(screws), to: id(screws - 1) },
    'the first step merged with the one before': { do: 'merge', step: id(0) },
    'a step before itself': { do: 'move', step: id(screws), before: id(screws) },
    'a chapter before what it mounts, by its place': { do: 'move chapter', chapter: 'no-such-chapter', to: 1 },
    'an empty name': { do: 'rename chapter', chapter: order[free], title: '   ' },
    'a distance that is no number': { do: 'way', step: id(slide), distance: 'far' },
    'an id that is taken': { do: 'add', after: id(screws), title: 'x', id: id(0) },
    'an edit nobody knows': { do: 'explode', step: id(screws) },
    'no edit at all': null,
  };
  for (const [what, e] of Object.entries(no)) {
    let said = null;
    try { run(e); } catch (x) { said = x instanceof Refused ? x.message : 'CRASH ' + x.stack; }
    ok(`refused: ${what}`, said && !said.startsWith('CRASH') && /[.?!]$/.test(said) && said.length < 400, said === null ? 'it was done' : said);
  }
  ok('a list is done as a whole: numbers mean the steps before the first edit', (() => { const x = applyEdits(BASE, [{ do: 'merge', step: screws + 1 }, { do: 'set', step: screws + 2, title: 'the next one' }], MODEL); return by(x.doc, id(screws + 1)).title === 'the next one'; })());

  // ---- a text that names a part which is not there at that point: a step moved above it, or merged into an earlier one
  const fileOf = new Map(MODEL.units.map((u) => [u.id, u.file]));
  const shownAs = (u) => { const f = fileOf.get(u), hit = BASE.names && BASE.names[f]; return (hit && hit.name) || partName(f); };
  const called = new Map();
  for (const u of MODEL.units) called.set(shownAs(u.id).toLowerCase(), (called.get(shownAs(u.id).toLowerCase()) || 0) + 1);
  const lone = (i) => unitsOf(BASE.steps[i]).find((u) => !hard(u) && called.get(shownAs(u).toLowerCase()) === 1 && /^[a-z][a-z ]{3,}$/i.test(shownAs(u)));
  const mid = BASE.steps.findIndex((s, i) => i > 0 && i + 1 < BASE.steps.length && !MOUNTS.has(i) && lone(i) && [i - 1, i + 1].every((j) => BASE.steps[j].chapter === s.chapter && !MOUNTS.has(j) && unitsOf(BASE.steps[j]).length));
  if (mid < 0) note('the data has no three steps in a row of which the middle one puts on a part with a name of its own: the hint about texts is not tried');
  else {
    const N = shownAs(lone(mid)), said = (x) => x.look.filter((l) => /which is not there at that point/.test(l));
    const told = run({ do: 'set', step: id(mid + 1), text: `Mind the ${N.toLowerCase()}s here.` }).doc;
    r = run({ do: 'move', step: id(mid + 1), before: id(mid) }, told);
    ok('a step moved above the part its text names: the hint says which step and where the part is put on now', said(r).length === 1 && said(r)[0].startsWith(`Step ${mid + 1} "`) && said(r)[0].includes(`names the ${N}, which is not there at that point (it is put on in step ${mid + 2}): look at its title and its text.`), JSON.stringify(r.look));
    r = run({ do: 'merge', step: id(mid + 1), into: id(mid - 1) }, told);
    ok('a step merged into an earlier one: its text went along, and the hint names the merged step', said(r).length === 1 && said(r)[0].startsWith(`Step ${mid} "`) && said(r)[0].includes(`names the ${N}, `), JSON.stringify(r.look));
    r = run({ do: 'move', step: id(mid), after: id(mid + 1) }, told);
    ok('the part itself moved below the step that names it: the same hint', said(r).length === 1 && said(r)[0].includes(`names the ${N}, `), JSON.stringify(r.look));
    const early = run({ do: 'set', step: id(mid - 1), text: `Leave room for the ${N}.` }, told).doc;
    r = run({ do: 'move', step: id(mid + 1), before: id(mid) }, early);
    ok('a text that named a later part before the edit is not news: one hint, for the step that was moved', said(r).length === 1 && said(r)[0].startsWith(`Step ${mid + 1} "`), JSON.stringify(r.look));
    r = run({ do: 'move', step: id(mid + 1), to: 'up' }, run({ do: 'set', step: id(mid + 1), text: `Mind the ${N}holder here.` }).doc);
    ok('a longer word that only holds the name is not the name: no hint', said(r).length === 0, JSON.stringify(r.look));
    const part = BASE.steps.findIndex((s, i) => unitsOf(s).length > 1 && !MOUNTS.has(i) && lone(i));
    if (part >= 0) {
      const M = shownAs(lone(part));
      r = run({ do: 'parts', units: [lone(part)], from: id(part), new: 'after' }, run({ do: 'set', step: id(part), text: `The ${M} goes in first.` }).doc);
      ok('a part that leaves a step which still names it is pointed out once, not twice', r.look.filter((l) => l.includes(M) && /look at its title and its text/.test(l)).length === 1, JSON.stringify(r.look));
    }
  }

  // ---- "the 4 on this side": equal parts of a step that lie in groups, or come in from two sides
  {
    const at = (list) => ({ steps: [{ entries: [{ units: list.map((_, k) => k) }] }], units: list.map((centre) => ({ centre })) });
    const all = (n) => Array.from({ length: n }, (_, k) => k);
    const square = (x, y) => [[x, y, 0], [x + 20, y, 0], [x, y + 20, 0], [x + 20, y + 20, 0]];
    const lids = at([...square(0, 0), ...square(110, 0)]);
    ok('8 equal screws on two lids: the 4 on the lid of the one that was clicked', String(sideOf(lids, 0, all(8), 5)) === '4,5,6,7' && String(sideOf(lids, 0, all(8), 0)) === '0,1,2,3');
    ok('12 on three lids: the 4 of one lid', String(sideOf(at([...square(0, 0), ...square(110, 0), ...square(220, 0)]), 0, all(12), 9)) === '8,9,10,11');
    ok('4 at the corners of a long plate: the 2 at this end', String(sideOf(at([[0, 0, 0], [0, 20, 0], [100, 0, 0], [100, 20, 0]]), 0, all(4), 2)) === '2,3');
    ok('4 in a square, 8 on a circle, 3 in a row: no side', sideOf(at(square(0, 0)), 0, all(4), 1) === null && sideOf(at(all(8).map((k) => [30 * Math.cos(k * Math.PI / 4), 30 * Math.sin(k * Math.PI / 4), 0])), 0, all(8), 3) === null && sideOf(at([[0, 0, 0], [10, 0, 0], [20, 0, 0]]), 0, all(3), 1) === null);
    ok('one that lies alone has no side: that is "Only this one"', sideOf(at([[0, 0, 0], [10, 0, 0], [200, 0, 0]]), 0, all(3), 2) === null && String(sideOf(at([[0, 0, 0], [10, 0, 0], [200, 0, 0]]), 0, all(3), 0)) === '0,1');
    const twoWays = { steps: [{ entries: [{ units: [0, 1, 2, 3] }, { units: [4, 5, 6, 7] }] }], units: all(8).map((k) => ({ centre: [30 * Math.cos(k * Math.PI / 4), 30 * Math.sin(k * Math.PI / 4), 0] })) };
    ok('8 that come in from two sides: the 4 that come in with it, wherever they lie', String(sideOf(twoWays, 0, all(8), 6)) === '4,5,6,7');
  }

  // many random files: the independent check finds no fault, and undo gives back the same text byte for byte
  const rnd = numbers(parseInt(opt('seed', '1'), 10)), N = parseInt(opt('files', '300'), 10);
  const write = writerFor(TEXT, BASE);
  let edits = 0, bad = null, slow = 0;
  const t0 = performance.now();
  for (let k = 0; k < N && !bad; k++) {
    const f = randomFile(BASE, MODEL, rnd, 1 + (k % 8));
    edits += f.edits.length;
    const why = faults(f.doc);
    if (JSON.stringify(JSON.parse(write(f.doc))) !== JSON.stringify(f.doc)) why.push('the written text says something else');
    if (why.length) bad = { why, edits: f.edits };
    slow = Math.max(slow, 0);
  }
  ok(`${N} files with ${edits} random edits: every part once, sub-assemblies whole, chapters in one piece, ids once`, !bad, bad ? JSON.stringify(bad).slice(0, 900) : `${((performance.now() - t0) / Math.max(1, edits)).toFixed(0)} ms per edit and check`);
  ok('after all of it the first document still writes the file byte for byte', write(BASE) === TEXT && JSON.stringify(BASE) === JSON.stringify(JSON.parse(TEXT)));
}

// ================================================================= the command line
function cli(d, ...args) {
  const t = performance.now();
  const r = spawnSync(process.execPath, [path.join(here, 'edit_steps.mjs'), '--data', d, ...args.map(String)], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr, ms: performance.now() - t };
}

function commandLine() {
  console.log('\n--- the command line');
  const d = copyOf('cli');
  const screws = find(BASE, 'screws', (s, i) => inner(i) && unitsOf(s).length > 2 && unitsOf(s).every(hard)), N = screws + 1;
  let r = cli(d, 'move', N, '--after', N + 1, '--dry-run');
  ok('--dry-run says the old and the new numbers and writes nothing', r.code === 0 && new RegExp(`${N} -> ${N + 1}`).test(r.out) && read(d) === TEXT && !fs.existsSync(path.join(d, 'steps.json.bak')), `${r.ms.toFixed(0)} ms`);
  r = cli(d, 'move', N, '--after', N + 1);
  ok('one edit: written, the file as it was is steps.json.bak, and a copy is in history', r.code === 0 && load(d).steps[screws + 1].id === BASE.steps[screws].id && read(d, 'steps.json.bak') === TEXT && fs.readdirSync(path.join(d, 'history')).some((f) => /^steps\.before-review-tool-/.test(f)), `${r.ms.toFixed(0)} ms`);
  // the shortest of four, and more time where starting Node alone is slow: this is about the command, not about the PC
  const start = Math.min(...[1, 2, 3].map(() => { const t = performance.now(); spawnSync(process.execPath, ['-e', '0']); return performance.now() - t; }));
  const quick = Math.min(r.ms, ...[1, 2, 3].map(() => cli(d, 'move', N, '--after', N + 1, '--dry-run').ms));
  ok('it takes about a second at most', quick < Math.max(1500, 8 * start), `${quick.toFixed(0)} ms, Node alone ${start.toFixed(0)} ms`);
  const changed = read(d).split('\n').filter((l) => !new Set(TEXT.split('\n')).has(l)).length;
  ok('only the lines of that step are different', changed > 0 && changed < 12, `${changed} new lines`);
  r = cli(d, 'undo');
  ok('undo: byte for byte the file from before', r.code === 0 && read(d) === TEXT);
  fs.writeFileSync(path.join(d, 'list.json'), JSON.stringify([{ do: 'merge', step: N }, { do: 'add', after: N + 1, title: 'Turn it over' }, { do: 'way', step: N + 1, flip: true }].slice(0, 2)));
  r = cli(d, 'do', path.join(d, 'list.json'));
  ok('a list from a file', r.code === 0 && load(d).steps.length === BASE.steps.length && load(d).steps.some((s) => s.title === 'Turn it over') && !faults(load(d)).length, `${r.ms.toFixed(0)} ms`);
  const now = read(d);
  fs.writeFileSync(path.join(d, 'list.json'), JSON.stringify([{ do: 'set', step: 1, title: 'x' }, { do: 'remove', step: 1 }]));
  r = cli(d, 'do', path.join(d, 'list.json'));
  ok('a list with one impossible edit: nothing is written, it says which one', r.code === 2 && read(d) === now && /Edit 2 of 2/.test(r.out), r.out.trim().split('\n')[0]);
  r = cli(d, 'way', find(BASE, 'slides', (s, i) => i > screws + 3 && !MOUNTS.has(i) && s.parts.length === 1 && s.parts[0].motion === 'slide') + 1, '--axis', '-z', '--distance', 60, '--json');
  ok('--json', r.code === 0 && JSON.parse(r.out).written !== undefined);
  const was = read(d), last = load(d).steps.length;
  r = cli(d, 'approve', `2-4,${last}`);
  ok('several steps are approved in one go', r.code === 0 && load(d).steps.map((s, i) => (s.status === 'approved' ? i + 1 : 0)).filter(Boolean).join() === `2,3,4,${last}`, r.out.trim().split('\n')[0]);
  r = cli(d, 'undo');
  ok('... and one undo takes all of them back', r.code === 0 && read(d) === was);
  r = cli(d, 'approve', 2, 3);
  ok('a second word after "approve" is refused, not dropped', r.code === 1 && /approve 2,3/.test(r.out) && read(d) === was, r.out.trim());
  r = cli(d, 'set', '2-4', '--title', 'x');
  ok('several steps where one is wanted: refused', r.code === 1 && /takes one/.test(r.out) && read(d) === was, r.out.trim());
  r = cli(d, 'approve', 2, '--dryrun');
  ok('a misspelt option is refused', r.code === 1 && /unknown option/.test(r.out) && read(d) === was, r.out.trim());
  r = cli(d, 'nonsense');
  ok('an unknown command says so', r.code === 1 && /unknown command/.test(r.out));
  r = cli(d, 'answer', 'r9', 'x');
  ok('an answer to a remark that is not there is refused', r.code !== 0, r.out.trim());
}

// ================================================================= what the server writes
async function server() {
  console.log('\n--- the server');
  const d = copyOf('server');
  const { server: srv, url } = await listen(createServer({ data: d }), port());
  const call = async (method, u, body, headers = {}) => { const r = await fetch(url + u, { method, body, headers }); return { code: r.status, ...(await r.json()) }; };
  try {
    const mt = () => String(Math.round(fs.statSync(path.join(d, 'steps.json')).mtimeMs));
    const change = (title) => { const x = load(d); x.steps[0].title = title; return JSON.stringify(x, null, 1); };
    let r = await call('PUT', `/api/steps?path=data/steps.json&base=${mt()}&session=20260101-120000`, change('one'));
    const copy = path.join(d, 'history', 'steps.before-review-20260101-120000.json');
    ok('the first save of a session keeps the file as it was', r.ok && r.session === path.basename(copy) && fs.readFileSync(copy, 'utf8') === TEXT);
    const base = mt();
    r = await call('PUT', `/api/steps?path=data/steps.json&base=${base}&session=20260101-120000`, change('two'));
    ok('later saves of it do not touch that copy; .bak is one save old', r.ok && r.session === null && fs.readFileSync(copy, 'utf8') === TEXT && load(d, 'steps.json.bak').steps[0].title === 'one');
    await new Promise((f) => setTimeout(f, 30));
    fs.writeFileSync(path.join(d, 'steps.json'), change('somebody else'));
    r = await call('PUT', `/api/steps?path=data/steps.json&base=${base}`, change('three'));
    ok('a file that changed on disk is not overwritten', r.code === 409 && load(d).steps[0].title === 'somebody else', r.error);
    for (let k = 0; k < 13; k++) { r = await call('PUT', `/api/steps?path=data/steps.json&base=${mt()}&session=s${k}`, change('n' + k)); if (!r.ok) break; }
    ok('ten session copies stay, the newest', fs.readdirSync(path.join(d, 'history')).filter((f) => f.startsWith('steps.before-review-')).length === 10 && fs.existsSync(path.join(d, 'history', 'steps.before-review-s12.json')) && fs.existsSync(path.join(d, 'history', 'as-planned.json')) === fs.existsSync(path.join(from, 'history', 'as-planned.json')));
    r = await call('PUT', `/api/steps?path=data/steps.json&base=${mt()}&session=../../x`, change('odd name'));
    ok('a session name with a path in it makes no copy', r.ok && r.session === null);
    r = await call('POST', '/api/remarks?path=data/review/remarks.json', JSON.stringify({ do: 'add', text: 'from another site' }), { origin: 'http://example.org' });
    ok('a page of another web site cannot write', r.code === 403 && !fs.existsSync(path.join(d, 'review', 'remarks.json')), r.error);
    r = await call('POST', '/api/remarks?path=data/../../x.json', JSON.stringify({ do: 'add', text: 'x' }));
    ok('nothing is written outside the data folder', r.code === 400);
    r = await call('POST', '/api/remarks?path=data/steps.json', JSON.stringify({ do: 'add', text: 'x' }));
    ok('a remark never replaces a steps file', r.code === 400 && load(d).steps.length === BASE.steps.length, r.error);
    let f;
    for (f of ['data/review/other.json', 'data/review/questions.json', 'data/con.json', 'data/new/remarks.json', 'data/new/review/remarks.json']) { r = await call('POST', '/api/remarks?path=' + encodeURIComponent(f), JSON.stringify({ do: 'add', text: 'x' })); if (r.code !== 400) break; }
    ok('remarks go into a file called remarks.json and into no other', r.code === 400 && !fs.existsSync(path.join(d, 'review', 'other.json')) && !fs.existsSync(path.join(d, 'new')), r.code === 400 ? r.error : f);
    r = await call('POST', '/api/remarks?path=data/review/remarks.json', JSON.stringify({ do: 'add', text: ' The lid first. ', step: 'a', number: 3, title: 't', parts: ['u1', 'u2'], part: 'u1', part_name: 'Lid' }));
    ok('a remark is written with its step, number, title, parts and part', r.ok && JSON.stringify(Object.keys(load(d, 'review/remarks.json').remarks[0])) === '["id","at","state","text","step","number","title","parts","part","part_name","answer"]' && load(d, 'review/remarks.json').remarks[0].text === 'The lid first.');
    r = cli(d, 'answer', 'r1', 'Done.');
    ok('answered from the command line: done, with the answer', r.code === 0 && load(d, 'review/remarks.json').remarks[0].state === 'done' && load(d, 'review/remarks.json').remarks[0].answer === 'Done.');
    r = await call('POST', '/api/remarks?path=data/review/remarks.json', JSON.stringify({ do: 'add', text: 'Second' }));
    r = await call('POST', '/api/remarks?path=data/review/remarks.json', JSON.stringify({ do: 'remove', id: 'r1' }));
    r = await call('POST', '/api/remarks?path=data/review/remarks.json', JSON.stringify({ do: 'add', text: 'Third' }));
    ok('remarks get new numbers, also after one was removed', load(d, 'review/remarks.json').remarks.map((x) => x.id).join() === 'r2,r3');
    r = await call('POST', '/api/remarks?path=data/review/remarks.json', JSON.stringify({ do: 'add', text: 'long '.repeat(3000) }));
    ok('a long remark is kept whole', r.ok && load(d, 'review/remarks.json').remarks.at(-1).text.length === 14999);
    r = await call('POST', '/api/remarks?path=data/review/remarks.json', JSON.stringify({ do: 'add', text: 'x'.repeat(20001) }));
    ok('one that is too long is refused with a sentence, not cut', r.code === 400 && /too long/.test(r.error) && load(d, 'review/remarks.json').remarks.length === 3, r.error);
    const kept = read(d, 'review/remarks.json');
    fs.writeFileSync(path.join(d, 'review', 'remarks.json'), '{"remarks": [null, 5, {"id": "r7", "text": "still readable"}]}');
    r = cli(d, 'remarks');
    ok('the command line lists remarks from a file with nonsense in it', r.code === 0 && /still readable/.test(r.out), r.out.trim().split('\n')[0]);
    fs.writeFileSync(path.join(d, 'review', 'remarks.json'), kept);
    r = await call('GET', '/api/files?path=data/steps.json&path=data/nothing.json&path=other/x');
    ok('the times of files, null for one that is not there', String(r.files['data/steps.json']) === mt() && r.files['data/nothing.json'] === null && !('other/x' in r.files));
    r = saveText({ kind: 'steps', file: path.join(d, 'steps.json'), text: '{"steps": 3}' });
    ok('something that is no steps file is not saved', r.code === 400, r.error);
  } finally { srv.close(); }
  await strangers(d);
  const ro = await listen(createServer({ data: d, readOnly: true }), port());
  try {
    const r = await (await fetch(ro.url + '/api/info')).json();
    ok('a read-only server says that it saves nothing', r.save === false && r.remarks === false && r.check === false && (await fetch(ro.url + '/api/remarks?path=data/review/remarks.json', { method: 'POST', body: '{}' })).status === 403);
  } finally { ro.server.close(); }
}

/** What another web site, another computer or a prepared work folder could try. */
async function strangers(d) {
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'steps.json'), TEXT);
  fs.writeFileSync(path.join(outside, 'private.json'), '{"private": true}');
  const { server: srv, port: p } = await listen(createServer({ data: d, hosts: ['my-pc.local'] }), port());
  /** A request as it goes over the wire: any Host, any path, a body as text, as a number of bytes, or in pieces. */
  const raw = (url, { method = 'GET', host = `127.0.0.1:${p}`, headers = {}, body = null, pieces = 0 } = {}) => new Promise((done) => {
    const req = http.request({ host: '127.0.0.1', port: p, path: url, method, headers: { host, ...headers }, agent: false }, (res) => {
      const got = [];
      res.on('data', (c) => got.push(c)).on('close', () => done({ code: res.statusCode, headers: res.headers, text: Buffer.concat(got).toString('utf8') }));
    });
    req.on('error', (e) => done({ code: e.code, headers: {}, text: '' }));
    req.setTimeout(8000, () => { done({ code: 'no answer', headers: {}, text: '' }); req.destroy(); });
    if (!pieces) { req.end(body); return; }
    const piece = Buffer.alloc(1024 * 1024, 32);
    const more = (k) => { if (k < pieces && !req.destroyed) req.write(piece, () => more(k + 1)); else req.end(); };
    more(0);
  });
  const bare = (text) => new Promise((done) => { let got = ''; const s = net.connect(p, '127.0.0.1', () => s.end(text)); s.on('data', (c) => { got += c; }).on('error', () => {}).on('close', () => done(parseInt(got.split(' ')[1], 10))); });
  const codes = async (list) => (await Promise.all(list)).map((r) => r.code).join(' ');
  const steps = '/api/steps?path=data/steps.json', was = read(d);
  try {
    // a site that lets its own name point at this computer: for the browser it is then the same site
    const evil = `rebind.example:${p}`;
    ok('a strange name in the Host header gets nothing, reading too', await codes([raw('/', { host: evil }), raw('/data/steps.json', { host: evil }), raw('/api/info', { host: evil }), raw('/api/files?path=data/steps.json', { host: evil }), raw('/api/remarks?path=data/review/remarks.json', { host: evil, method: 'POST', body: '{"do":"add","text":"x"}' })]) === '403 403 403 403 403');
    const put = await raw(steps + '&force=1', { host: evil, method: 'PUT', headers: { origin: 'http://' + evil }, body: was.replace('"steps"', '"steps" ') });
    ok('and cannot save, although Origin and Host agree', put.code === 403 && read(d) === was, put.text);
    ok('this computer is called 127.0.0.1, localhost or [::1], with the port of the server', await codes([raw('/api/info'), raw('/api/info', { host: `localhost:${p}` }), raw('/api/info', { host: `LOCALHOST:${p}` }), raw('/api/info', { host: `[::1]:${p}` }), raw('/api/info', { host: 'localhost' }), raw('/api/info', { host: `localhost:${p + 1}` }), raw('/api/info', { host: `localhost:${p}.rebind.example` })]) === '200 200 200 200 403 403 403');
    ok('a request that names no host is refused', [await bare('GET /api/info HTTP/1.0\r\n\r\n'), await bare('GET /api/info HTTP/1.1\r\nHost:\r\nConnection: close\r\n\r\n')].every((c) => c === 403 || c === 400));
    ok('a name that was allowed is answered, one that only looks like it is not', await codes([raw('/api/info', { host: `my-pc.local:${p}` }), raw('/api/info', { host: `not-my-pc.local:${p}` }), raw('/api/info', { host: `my-pc.local.rebind.example:${p}` })]) === '200 403 403');
    ok('a change that comes from another site is refused, with Origin or without', await codes([raw(steps, { method: 'PUT', headers: { origin: 'null' }, body: was }), raw(steps, { method: 'PUT', headers: { origin: 'http://127.0.0.1:1' }, body: was }), raw(steps, { method: 'PUT', headers: { 'sec-fetch-site': 'cross-site' }, body: was }), raw('/api/check', { method: 'POST', headers: { 'sec-fetch-site': 'same-site' } })]) === '403 403 403 403' && read(d) === was);
    const h = (await raw('/data/steps.json')).headers;
    ok('other sites can neither use a file in their page nor show this page inside theirs', h['cross-origin-resource-policy'] === 'same-origin' && h['x-content-type-options'] === 'nosniff' && /frame-ancestors 'self'/.test(h['content-security-policy'] || '') && !('access-control-allow-origin' in h));

    // paths
    ok('no path leads above the data folder', (await Promise.all(['/data/../../package.json', '/data/..%2f..%2fpackage.json', '/data/..%5c..%5cpackage.json', '/data/%2e%2e/%2e%2e/package.json', '/..%2f..%2fpackage.json', '/data/C:%5cWindows%5cwin.ini', '//data/../serve.mjs'].map((u) => raw(u)))).every((r) => [400, 403, 404].includes(r.code)));
    ok('names that are no plain files are refused: a hidden stream, a device, a nought', await codes([...['data/steps.json:x.json', 'data/nul.json', 'data/sub/con.json', 'data/a%00.json', 'data/', 'data', 'steps.json', 'data/steps.txt'].map((x) => raw('/api/steps?path=' + x, { method: 'PUT', body: was })), raw('/data/steps.json::$DATA')]) === '400 400 400 400 400 400 400 400 403' && read(d) === was);
    ok('an address that cannot be read is answered with 400', (await raw('/data/%E0%A4%A')).code === 400);

    fs.writeFileSync(path.join(d, 'page.html'), '<script>fetch("/api/steps")</script>');
    const pg = (await raw('/data/page.html')).headers['content-security-policy'], js = (await raw('/data/steps.json')).headers['content-security-policy'];
    ok('a page that lies in the data folder may run no script', /(^|; )sandbox$/.test(pg) && !/sandbox/.test(js), pg);
    fs.rmSync(path.join(d, 'page.html'));

    // links in the folder that lead out of it (a work folder may come from somebody else)
    const link = (to, at, kind) => { try { fs.symlinkSync(to, at, kind); return true; } catch { return false; } };
    if (link(outside, path.join(d, 'out'), 'junction')) {
      const r = [await raw('/data/out/private.json'), await raw('/api/exists?path=data/out/private.json'), await raw('/api/steps?path=data/out/steps.json&force=1', { method: 'PUT', body: '{"chapters": [], "steps": []}' }), await raw('/api/answers?path=data/out/new.json', { method: 'PUT', body: '{"answers": {}}' }), await raw('/api/remarks?path=data/out/review/remarks.json', { method: 'POST', body: '{"do":"add","text":"x"}' })];
      ok('a link that leads out of the data folder is not followed, neither for reading nor for writing', r.map((x) => x.code).join(' ') === '403 400 400 400 400' && fs.readFileSync(path.join(outside, 'steps.json'), 'utf8') === TEXT && fs.readdirSync(outside).sort().join() === 'private.json,steps.json', r.map((x) => x.code).join(' '));
      fs.unlinkSync(path.join(d, 'out'));
      fs.renameSync(path.join(d, 'history'), path.join(d, 'history-was'));
      link(outside, path.join(d, 'history'), 'junction');
      const s = await raw(steps + '&force=1&session=linked', { method: 'PUT', body: was });
      ok('nor is one in the place of the folder history', s.code === 409 && fs.readdirSync(outside).length === 2, s.text);
      fs.unlinkSync(path.join(d, 'history'));
      fs.renameSync(path.join(d, 'history-was'), path.join(d, 'history'));
      const door = path.join(root, 'door');
      link(d, door, 'junction');
      const l = await listen(createServer({ data: door }), port());
      ok('a data folder that is a link itself works', (await fetch(l.url + '/data/steps.json')).status === 200 && (await fetch(l.url + '/data/review/nothing.json')).status === 404);
      l.server.close();
    } else note('no links can be made here: not tried');
    fs.rmSync(path.join(d, 'steps.json.bak'), { force: true });
    if (link(path.join(outside, 'private.json'), path.join(d, 'steps.json.bak'), 'file')) {
      const r = await raw(steps + '&force=1', { method: 'PUT', body: was });
      ok('a backup is not written through a link', r.code === 200 && fs.readFileSync(path.join(outside, 'private.json'), 'utf8') === '{"private": true}' && read(d, 'steps.json.bak') === was);
    } else note('links to files need more rights here (Windows): a backup in the place of a link was not tried');

    // bodies
    const big = [await raw(steps, { method: 'PUT', headers: { 'content-length': String(40 * 1024 * 1024) } }), await raw(steps, { method: 'PUT', headers: { 'transfer-encoding': 'chunked' }, pieces: 40 }), await raw('/api/remarks?path=data/review/remarks.json', { method: 'POST', headers: { 'transfer-encoding': 'chunked' }, pieces: 3 })];
    ok('a body that is too large is refused, the server goes on', big.every((r) => [413, 'ECONNRESET', 'EPIPE', 'ECONNABORTED'].includes(r.code)) && big[0].code === 413 && read(d) === was && (await raw('/api/info')).code === 200, big.map((r) => r.code).join(' '));
    const odd = ['null', '5', '"x"', '[]', '{"steps": [], "chapters": 5}', '{"steps": [null], "chapters": []}', '{"steps": [], "chapters": ["a"]}', ''];
    ok('JSON that is no steps file is not saved', await codes(odd.map((body) => raw(steps + '&force=1', { method: 'PUT', body }))) === odd.map(() => 400).join(' ') && read(d) === was);
    const kept = fs.readFileSync(path.join(d, 'review', 'remarks.json'), 'utf8');
    const rk = await Promise.all(['null', '5', '[]', '"x"', '{}', '{"do": "add"}', '{"do": "add", "text": {}}', '{"do": "add", "text": "a", "parts": 5}'].map((body) => raw('/api/remarks?path=data/review/remarks.json', { method: 'POST', body })));
    ok('nor is a remark that is no object, or whose text is missing or no text', rk.slice(0, 7).every((r) => r.code === 400 && JSON.parse(r.text).error.length > 10) && rk[7].code === 200, rk.map((r) => r.code).join(' '));
    fs.writeFileSync(path.join(d, 'review', 'remarks.json'), kept);

    // a page that is closed while a large file is on its way
    const large = path.join(d, 'large.json');
    fs.writeFileSync(large, Buffer.alloc(48 * 1024 * 1024, 32));
    const open = fs.createReadStream;
    let read1 = null;
    fs.createReadStream = (...a) => (read1 = open(...a));
    try {
      await new Promise((done) => { const c = net.connect(p, '127.0.0.1', () => c.write(`GET /data/large.json HTTP/1.1\r\nHost: 127.0.0.1:${p}\r\n\r\n`)); c.once('data', () => { c.destroy(); done(); }); c.on('error', done); });
      for (let i = 0; i < 40 && !(read1 && read1.closed); i++) await new Promise((r) => setTimeout(r, 50));
    } finally { fs.createReadStream = open; }
    ok('a file is closed again when the page goes away in the middle, so the planner can replace it', read1 !== null && read1.closed && !read1.readableEnded);
    fs.rmSync(large, { force: true });
  } finally { srv.closeAllConnections(); srv.close(); }

  // the command. The port that does not exist keeps every version of the server from really listening on the network here
  const serveFrom = (home, ...args) => { const r = spawnSync(process.execPath, [path.join(home, 'player', 'serve.mjs'), '--data', d, '--port', '70000', ...args], { encoding: 'utf8', timeout: 20000 }); return { code: r.status, err: r.stderr.trim(), out: r.stdout }; };
  const serve = (...args) => serveFrom(project, ...args);
  const no = [serve('--host', '0.0.0.0'), serve('--allow', 'my-pc.local'), serve('--write'), serve('--host', '0.0.0.0', '--allow', 'http://x/'), serve('--host', '0.0.0.0', '--allow', '*'), serve('--readonly'), serve('--read-only')];
  ok('the command: the network only with the names it is called by, and a misspelt option is no silent yes', no.every((r) => r.code === 1 && r.out === '' && /^serve: /.test(r.err) && r.err.split('\n').length === 1) && /--allow \S/.test(no[0].err) && /--allow goes with --host/.test(no[1].err) && /--write goes with --host/.test(no[2].err) && /unknown option "--readonly"/.test(no[5].err) && /--port wants/.test(no[6].err), no.map((r) => r.err).join(' | '));
  const linked = path.join(root, 'linked');
  try { fs.symlinkSync(project, linked, 'junction'); } catch { note('no links can be made here: starting the server through one was not tried'); return; }
  const r = serveFrom(linked);
  ok('the command does its work also when the project is reached through a link', r.code === 1 && /^serve: --port wants/.test(r.err), r.err || 'said nothing');
  fs.unlinkSync(linked);
}
let nextPort = parseInt(opt('port', '0'), 10);
const port = () => (nextPort ? nextPort++ : 0);

// ================================================================= the page
let browser = null;
const errors = [];
async function start() {
  if (browser) return;
  const why = buildPlayer(note);
  if (why) fail(why);
  browser = await launch(fail);
}
async function open(url, q, viewport = { width: 1500, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 409|ERR_CONNECTION_REFUSED/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.stack || String(e)));
  await page.goto(url + '/?steps=data/steps.json' + q);
  await ready(page);
  return page;
}
const ready = (page) => page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 120000 });
const st = (page) => page.evaluate(() => ({ ...window.__player.state(), ...window.__player.history() }));
const txt = (page, sel) => page.locator(sel).innerText();
const notice = (page) => page.evaluate(() => { const n = document.querySelector('#notice'); return n.hidden ? '' : n.innerText.replace(/\s+/g, ' '); });
const saved = (page) => page.waitForFunction(() => { const h = window.__player.history(); return !window.__player.state().changed && !h.saving; }, null, { timeout: 10000 });
const at = (page, id) => page.waitForFunction((x) => window.__player.state().id === x, id, { timeout: 15000 });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };
const same = (page) => page.evaluate(() => window.__player.text());

/** Drag a row of the contents (a locator) to a place on another one. side: 'before' | 'after'. */
async function drag(page, row, to, side, { drop = true, during = null } = {}) {
  await row.scrollIntoViewIfNeeded();
  const a = await row.boundingBox();
  await page.mouse.move(a.x + 90, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 96, a.y + a.height / 2 + 12, { steps: 3 });
  await to.scrollIntoViewIfNeeded();
  const b = await to.boundingBox();
  await page.mouse.move(b.x + 110, b.y + (side === 'before' ? 0.2 : 0.85) * b.height, { steps: 6 });
  await page.waitForTimeout(60);
  if (during) await during();
  if (drop) await page.mouse.up();
}

async function reviewPage() {
  console.log('\n--- the review page');
  const d = copyOf('page');
  let puts = 0;
  const { server: srv, url } = await listen(createServer({ data: d, log: (m) => { if (/^saved steps/.test(m)) puts++; } }), port());
  await start();
  try {
    const screws = find(BASE, 'screws that slide in', (s, i) => i > 8 && inner(i) && unitsOf(s).length > 2 && unitsOf(s).every(hard) && s.parts.length === 1 && s.parts[0].motion === 'slide');
    const id = (i) => BASE.steps[i].id;
    const page = await open(url, '&review=1#step=' + id(screws));
    ok('undo and redo are off at the start, the contents are closed', await page.locator('#rvUndo').isDisabled() && await page.locator('#rvRedo').isDisabled() && !(await page.locator('#drawer').isVisible()));
    await page.click('#menuBtn');
    ok('on a wide screen the contents stand beside the picture', await page.locator('#app.docked').count() === 1 && !(await page.locator('#scrim').isVisible()) && await page.evaluate(() => document.querySelector('#drawer').getBoundingClientRect().right <= document.querySelector('#stage').getBoundingClientRect().left + 1));
    const row = (i) => page.locator('#toc li[data-step]').nth(i);
    await row(screws + 1).locator('button').click();
    ok('a click on a row goes to the step and leaves the contents open', (await st(page)).step === screws + 1 && await page.locator('#drawer').isVisible());
    await row(screws).locator('button').click();
    await page.waitForFunction(() => !window.__player.state().playing, null, { timeout: 20000 });

    // ---- drag
    let said = '';
    await drag(page, row(screws), row(screws + 2), 'after', { during: async () => { said = await txt(page, '#dragTag'); await shot(page, 'drag'); } });
    let s = await st(page);
    let doc = JSON.parse(await same(page));
    ok('drag: while dragging a tag says where it would go', new RegExp(`to place ${screws + 3}, in "`).test(said), said.replace(/\n/g, ' | '));
    ok('drag: the step is there at once, the page stays on it, nothing was loaded again', doc.steps[screws + 2].id === id(screws) && s.id === id(screws) && s.step === screws + 2 && s.past === 1 && !faults(doc).length);
    ok('drag: the list shows the new number and "changed by you"', /changed by you/.test(await row(screws + 2).innerText()) && (await row(screws + 2).locator('.n').innerText()) === String(screws + 3));
    ok('drag: one line says what was done, with Undo', new RegExp(`is now step ${screws + 3}`).test(await notice(page)) && /Undo/.test(await notice(page)), await notice(page));
    ok('it is not saved in the very moment', s.changed === true && read(d) === TEXT);
    await saved(page);
    ok('but by itself shortly after', load(d).steps[screws + 2].id === id(screws) && puts === 1 && /^Saved /.test(await txt(page, '#rvMsg')), await txt(page, '#rvMsg'));
    const copies = fs.readdirSync(path.join(d, 'history')).filter((f) => f.startsWith('steps.before-review-'));
    ok('the file as it was when the page was opened is kept', copies.length === 1 && read(d, 'history/' + copies[0]) === TEXT, copies.join());
    await drag(page, row(screws), row(screws + 4), 'after', { drop: false, during: () => page.keyboard.press('Escape') });
    await page.mouse.up();
    ok('drag: Escape changes nothing', (await st(page)).past === 1 && !(await page.locator('#dragTag').isVisible()) && await page.locator('#drawer').isVisible());
    await drag(page, row(screws), row(screws + 4), 'after', { during: async () => { await page.mouse.move(900, 500, { steps: 5 }); await page.waitForTimeout(60); said = await txt(page, '#dragTag'); } });
    ok('drag: let go beside the list changes nothing, and the tag says so', (await st(page)).past === 1 && /stays where it is/.test(said), said.replace(/\n/g, ' | '));
    const heads = page.locator('#toc h3[data-chapter]');
    const names = await heads.evaluateAll((l) => l.map((h) => h.dataset.chapter));
    const c = names.findIndex((x, k) => k > 0 && k < names.length - 1 && !BASE.chapters.find((y) => y.id === x).context.length && !BASE.chapters.find((y) => y.id === names[k + 1]).context.length);
    await drag(page, heads.nth(c), heads.nth(c + 1), 'after', { during: async () => { said = await txt(page, '#dragTag'); await shot(page, 'drag_chapter'); } });
    ok('drag: a chapter', (await heads.nth(c + 1).getAttribute('data-chapter')) === names[c] && (await st(page)).past === 2 && !faults(JSON.parse(await same(page))).length, said.replace(/\n/g, ' | '));
    ok('drag: the names of the steps are back after it', await row(0).isVisible());

    // ---- undo, redo: the same bytes
    const bothDone = await same(page);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    ok('Ctrl+Z twice: the document is byte for byte the first one', (await same(page)) === TEXT && (await st(page)).past === 0 && (await st(page)).future === 2 && await page.locator('#rvUndo').isDisabled());
    await saved(page);
    ok('and so is the file on disk', read(d) === TEXT);
    await page.keyboard.press('Control+y');
    await page.click('#rvRedo');
    ok('Ctrl+Y and the button do both again, byte for byte', (await same(page)) === bothDone && (await st(page)).future === 0);
    await page.click('#rvUndo'); await page.click('#rvUndo');
    await saved(page);

    // ---- the menu of a part
    await page.evaluate((x) => { location.hash = '#step=' + x; }, id(screws));
    await at(page, id(screws));
    const count = unitsOf(BASE.steps[screws]).length;
    await page.locator('#parts li').first().click();
    ok('a click on a row of the parts list opens the menu', await page.locator('#partMenu').isVisible() && (await txt(page, '#pmAll')) === `All ${count}`);
    await shot(page, 'menu_list');
    const box = await page.locator('#partMenu').boundingBox();
    ok('the menu is whole on the screen', box.x >= 0 && box.y >= 0 && box.x + box.width <= 1500 && box.y + box.height <= 900, JSON.stringify(box));
    const from0 = BASE.steps[screws].parts[0].from;
    await page.click('#pmFlip');
    ok('from the other side: at once, the step plays again and the menu stays', JSON.parse(await same(page)).steps[screws].parts[0].from.every((x, k) => x === (from0[k] ? -from0[k] : 0)) && (await st(page)).playing && await page.locator('#partMenu').isVisible());
    await page.click('#pmTurn');
    const turned = JSON.parse(await same(page)).steps[screws].parts[0].from;
    ok('another way: along another axis, over the same distance', Math.abs(turned.reduce((a, x, k) => a + x * from0[k], 0)) < 0.5 * Math.hypot(...from0) ** 2 && Math.abs(Math.hypot(...turned) - Math.hypot(...from0)) < 0.6, `${JSON.stringify(from0)} -> ${JSON.stringify(turned)}, "${await txt(page, '#pmNow')}"`);
    await page.click('#pmOne');
    await page.click('#pmOwn');
    doc = JSON.parse(await same(page));
    ok('one of the screws into its own step: the page shows it', doc.steps.length === BASE.steps.length + 1 && unitsOf(doc.steps[screws + 1]).length === 1 && (await st(page)).step === screws + 1 && !(await page.locator('#partMenu').isVisible()) && !faults(doc).length);
    await page.locator('#parts li').first().click();
    await page.click('#pmBefore');
    doc = JSON.parse(await same(page));
    ok('back into the step before: the empty step is gone', doc.steps.length === BASE.steps.length && unitsOf(doc.steps[screws]).length === count && (await st(page)).step === screws);
    await page.locator('#parts li').first().focus();
    await page.keyboard.press('Enter');
    await page.fill('#pmNo', String(BASE.steps.length + 50));
    await page.click('#pmTo');
    ok('a step number that is not there: said in one line, nothing changed', /There is no step/.test(await notice(page)), await notice(page));
    await page.fill('#pmNo', String(screws));
    await page.keyboard.press('Enter');
    ok('to a step by its number', unitsOf(JSON.parse(await same(page)).steps[screws - 1]).length === unitsOf(BASE.steps[screws - 1]).length + count);
    for (let k = 0; k < 12 && !(await page.locator('#rvUndo').isDisabled()); k++) await page.click('#rvUndo');
    ok('all of it undone: byte for byte the first document', (await same(page)) === TEXT);
    // in the picture
    await page.evaluate((x) => window.__player.seek(x, 1), id(screws));
    const mine = new Set(unitsOf(BASE.steps[screws]));
    const spots = await page.evaluate(() => { const c = document.querySelector('#gl'), r = c.getBoundingClientRect(), out = {}; for (let y = 60; y < c.clientHeight - 60; y += 5) for (let x = 60; x < c.clientWidth - 60; x += 5) { const u = window.__player.unitAt(x, y); if (u && !out[u]) out[u] = { x: r.left + x, y: r.top + y }; } return out; });
    const own = Object.keys(spots).find((x) => mine.has(x)), other = Object.keys(spots).find((x) => !mine.has(x));
    if (own) {
      await page.mouse.click(spots[own].x + 1, spots[own].y + 1);
      ok('a click on a part in the picture opens its menu there', await page.locator('#partMenu').isVisible() && await page.locator('#pmMove').isVisible());
      await shot(page, 'menu_picture');
      await page.keyboard.press('Escape');
      ok('Escape closes it, the step stays', !(await page.locator('#partMenu').isVisible()) && (await st(page)).id === id(screws));
    }
    // "the 3 on this side": one of the equal parts comes in another way, the others are a side of their own
    {
      const all = unitsOf(BASE.steps[screws]);
      await page.evaluate(([x, u]) => window.__player.edit({ do: 'way', step: x, units: [u], flip: true }), [id(screws), all[0]]);
      await page.evaluate((x) => window.__player.seek(x, 1), id(screws));
      const seen = await page.evaluate(() => { const c = document.querySelector('#gl'), r = c.getBoundingClientRect(), out = {}; for (let y = 60; y < c.clientHeight - 60; y += 5) for (let x = 60; x < c.clientWidth - 60; x += 5) { const u = window.__player.unitAt(x, y); if (u && !out[u]) out[u] = { x: r.left + x, y: r.top + y }; } return out; });
      const one = all.slice(1).find((u) => seen[u]);
      if (one && all.length > 2) {
        await page.mouse.click(seen[one].x + 1, seen[one].y + 1);
        const word = `The ${all.length - 1} on this side`;
        ok('equal parts that come in from two sides: the menu offers those on the side of the one that was clicked', await page.locator('#pmSide').isVisible() && (await txt(page, '#pmSide')) === word, await txt(page, '#pmScope'));
        await page.click('#pmSide');
        ok('chosen: the menu says how many of them it is about', (await page.getAttribute('#pmSide', 'aria-pressed')) === 'true' && (await page.getAttribute('#pmAll', 'aria-pressed')) === 'false' && (await txt(page, '#pmKind')).includes(`${all.length - 1} of the ${all.length} in this step`), await txt(page, '#pmKind'));
        await shot(page, 'menu_side');
        const fits = await page.evaluate(() => { const b = document.querySelector('#pmScope').getBoundingClientRect(); return [...document.querySelectorAll('#pmScope button')].every((x) => { const r = x.getBoundingClientRect(); return r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && x.scrollWidth <= x.clientWidth + 1; }); });
        ok('the three choices stand side by side and none is cut off', fits);
        await page.click('#pmOwn');
        doc = JSON.parse(await same(page));
        ok('those on this side into a step of their own: the one from the other side stays', doc.steps.length === BASE.steps.length + 1 && unitsOf(doc.steps[screws]).join() === all[0] && unitsOf(doc.steps[screws + 1]).slice().sort().join() === all.slice(1).sort().join() && !faults(doc).length, faults(doc).join('; '));
      } else note('none of the other equal parts is seen in the picture: the choice "on this side" is not tried on the page');
      await page.locator('#parts li').first().click();
      ok('opened from the parts list there is no "this side": nothing was pointed at', !(await page.locator('#pmSide').isVisible()));
      await page.keyboard.press('Escape');
      for (let k = 0; k < 12 && !(await page.locator('#rvUndo').isDisabled()); k++) await page.click('#rvUndo');
      ok('undone again: byte for byte the first document', (await same(page)) === TEXT);
      await page.evaluate((x) => window.__player.seek(x, 1), id(screws));
    }
    if (other) {
      await page.mouse.click(spots[other].x + 1, spots[other].y + 1);
      ok('a part from an earlier step: the menu says where it was put on', /Put on in step \d+/.test(await txt(page, '#pmWhereText')) && !(await page.locator('#pmMove').isVisible()), await txt(page, '#pmWhereText'));
      await page.keyboard.press('Escape');
    }

    // ---- the buttons, and typing
    await page.click('#rvMerge');
    ok('merge with the step before', JSON.parse(await same(page)).steps.length === BASE.steps.length - 1 && (await st(page)).step === screws - 1);
    await page.click('#rvAdd');
    ok('add: the new step is shown and its title waits to be typed', (await st(page)).step === screws && await page.evaluate(() => document.activeElement.id === 'rvTitle'));
    const past = (await st(page)).past;
    puts = 0;
    await page.keyboard.type('Turn the table by hand', { delay: 40 });
    ok('typing: the title is on the page and in the contents at once, and it is one step back for undo', (await txt(page, '#title')) === 'Turn the table by hand' && (await txt(page, '#toc button[aria-current="step"] .t')) === 'Turn the table by hand' && (await st(page)).past === past + 1);
    await saved(page);
    ok('typing is saved once, after a pause', puts === 1, `${puts} saves`);
    ok('no parts: the step can be removed', await page.locator('#rvRemove').isVisible());
    await page.click('#rvRemove');
    ok('removed again', JSON.parse(await same(page)).steps.length === BASE.steps.length - 1);
    const chapter = (await txt(page, '#chapName'));
    await page.fill('#rvChapter', 'A chapter with another name');
    await page.keyboard.press('Enter');
    ok('the chapter gets another name', (await txt(page, '#chapName')) === 'A chapter with another name' && chapter !== 'A chapter with another name' && /another name/i.test(await txt(page, '#toc')));
    await page.click('#rvApprove');
    ok('approve, and undo puts it back to proposed', /approved/.test(await txt(page, '#rvStatus')));
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Control+z');
    ok('undone', /proposed/.test(await txt(page, '#rvStatus')));
    const mount = [...MOUNTS].find((i) => BASE.steps[i].parts.length === 1);
    await page.evaluate((x) => { location.hash = '#step=' + x; }, id(mount));
    await at(page, id(mount));
    const before = await same(page), first = JSON.parse(before).steps[0].id;
    const no = await page.evaluate(([m, f]) => window.__player.edit({ do: 'move', step: m, before: f }), [id(mount), first]);
    ok('what would break the file is refused in one line and nothing changes', no === null && (await same(page)) === before && / mounts .*, so it /.test(await notice(page)) && await page.locator('#notice.bad').count() === 1, await notice(page));
    await shot(page, 'refused');

    // ---- remarks
    await saved(page);
    await page.evaluate((x) => { location.hash = '#step=' + x; }, id(screws + 3));
    await at(page, id(screws + 3));
    await page.locator('#parts li').first().click();
    await page.click('#pmTell');
    ok('"Write a remark about this part": the box is ready and names the part', await page.evaluate(() => document.activeElement.id === 'rkText') && /^About /.test(await txt(page, '#rkPartName')), await txt(page, '#rkPartName'));
    await page.keyboard.type('Turn it so that the wires come out on the left.');
    await shot(page, 'remark');
    await page.click('#rkSend');
    await page.waitForFunction(() => document.querySelectorAll('#rkList li').length === 1);
    let rk = load(d, 'review/remarks.json').remarks[0];
    ok('a remark is kept with step, number, title, parts and the part', rk.step === id(screws + 3) && rk.number === (await st(page)).step + 1 && rk.title.length > 0 && rk.parts.length > 0 && rk.part === rk.parts[0] && rk.state === 'open' && rk.text.startsWith('Turn it so'), JSON.stringify(rk).slice(0, 300));
    ok('the contents mark the step', /remark/.test(await page.locator(`#toc li[data-step="${id(screws + 3)}"]`).innerText()));
    ok('remarks are not a change of the steps file', !(await st(page)).changed);
    await page.locator('#rkList button', { hasText: 'Done' }).click();
    await page.waitForFunction(() => document.querySelector('#rkList li.done'));
    ok('done', load(d, 'review/remarks.json').remarks[0].state === 'done' && !/remark/.test(await page.locator(`#toc li[data-step="${id(screws + 3)}"]`).innerText()));
    await page.locator('#rkList button', { hasText: 'Open again' }).click();
    await page.waitForFunction(() => document.querySelector('#rkList li.open'));

    // ---- a remark that is only half written stays with its step
    await page.fill('#rkText', 'Half a sentence');
    const next = JSON.parse(await same(page)).steps[(await st(page)).step + 1].id;
    await page.evaluate((x) => { location.hash = '#step=' + x; }, next);
    await at(page, next);
    ok('a half written remark does not go along to another step; the box there is empty and one line names it', (await page.inputValue('#rkText')) === '' && await page.locator('#rkSend').isDisabled() && /not kept yet/.test(await txt(page, '#rkMore summary')), await txt(page, '#rkMore summary'));
    await page.evaluate((x) => { location.hash = '#step=' + x; }, id(screws + 3));
    await page.reload();
    await ready(page);
    await at(page, id(screws + 3));
    ok('back on its step, also after the page was loaded again, the words are there', (await page.inputValue('#rkText')) === 'Half a sentence');
    await page.fill('#rkText', '');

    // ---- how long one change takes, from the click to the picture
    const times = [];
    for (let k = 0; k < 8; k++) {
      const i = screws + (k % 3);
      times.push(await page.evaluate((x) => new Promise((done) => {
        window.__player.go(window.__player.steps().findIndex((s) => s.id === x), false);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const f = window.__player.info; const n = () => window.__player.seek && document.querySelector('#counter').textContent;
          n(); f();
          const b = document.querySelector('#rvDown'), t = performance.now();
          b.click();
          const after = performance.now();
          requestAnimationFrame(() => { const gl = document.querySelector('#gl').getContext('webgl2'); if (gl) gl.finish(); requestAnimationFrame(() => done({ work: after - t, shown: performance.now() - t })); });
        }));
      }), JSON.parse(await same(page)).steps[i].id));
    }
    const mid = (key) => times.map((x) => x[key]).sort((a, b) => a - b)[4];
    ok('a change is on the screen in well under a second', mid('shown') < 700, `from click to picture: ${mid('shown').toFixed(0)} ms in the middle of 8 (${Math.min(...times.map((x) => x.shown)).toFixed(0)} to ${Math.max(...times.map((x) => x.shown)).toFixed(0)}), of that ${mid('work').toFixed(0)} ms for the edit, its checks and the lists`);
    await page.context().close();

    // ---- a small screen: contents over the page, nothing hangs out
    const phone = await open(url, '&review=1#step=' + id(screws + 3), { width: 390, height: 844 });
    await phone.click('#menuBtn');
    ok('small screen: the contents lie over the page as before', await phone.locator('#scrim').isVisible() && await phone.locator('#app.docked').count() === 0);
    await phone.locator('#toc li[data-step] > button').nth(4).click();
    ok('small screen: a click on a step closes them', !(await phone.locator('#drawer').isVisible()) && (await st(phone)).step === 4);
    const bar = await phone.evaluate(() => { const l = [...document.querySelectorAll('#bar button, #counter, #rvMsg')].filter((e) => e.checkVisibility()); const r = l.map((e) => [e.id || e.textContent, e.getBoundingClientRect()]).filter(([, x]) => x.width > 0 && x.height > 4); const out = []; for (let a = 0; a < r.length; a++) for (let b = a + 1; b < r.length; b++) if (r[a][1].right - r[b][1].left > 1 && r[b][1].right - r[a][1].left > 1 && r[a][1].bottom - r[b][1].top > 1 && r[b][1].bottom - r[a][1].top > 1) out.push(r[a][0] + ' / ' + r[b][0]); return { out, wide: document.documentElement.scrollWidth }; });
    ok('small screen: nothing in the bar lies over something else', bar.out.length === 0 && bar.wide <= 390, JSON.stringify(bar));
    await shot(phone, 'phone');
    await phone.context().close();
  } finally { srv.close(); srv.closeAllConnections(); }
}

// ================================================================= the page follows the file
async function followFile() {
  console.log('\n--- the page follows the files');
  const d = copyOf('follow');
  const data = createServer({ data: d, python: process.argv.includes('--check') ? pythonFor(opt('python', null)) : null });
  const { server: srv, url } = await listen(data, port());
  await start();
  try {
    const screws = find(BASE, 'screws', (s, i) => i > 8 && inner(i) && unitsOf(s).length > 2 && unitsOf(s).every(hard) && s.parts.length === 1 && s.parts[0].motion === 'slide');
    const id = (i) => BASE.steps[i].id;
    const page = await open(url, '&review=1#step=' + id(screws));
    await page.waitForFunction(() => window.__player.history().following);
    await page.evaluate(() => { window.__mark = 'the same page'; });
    const stays = () => page.evaluate(() => window.__mark === 'the same page');

    // ---- a change from the command line
    let t = performance.now();
    let r = cli(d, 'merge', 3);
    const tool = performance.now() - t;
    await page.waitForFunction((n) => window.__player.steps().length === n, BASE.steps.length - 1, { timeout: 15000 });
    await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))));
    t = performance.now() - t;
    ok('a change from the command line is on the open page by itself', r.code === 0 && await stays() && (await same(page)) === read(d), `${t.toFixed(0)} ms from starting the command to the picture (the command itself ${tool.toFixed(0)} ms)`);
    ok('the page stays on the same step, which has another number now, and says so in one line', (await st(page)).id === id(screws) && (await st(page)).step === screws - 1 && /The file changed on disk\./.test(await notice(page)) && new RegExp(`it is step ${screws} now`).test(await notice(page)), await notice(page));
    await shot(page, 'followed');
    ok('nothing is unsaved by that', !(await st(page)).changed);
    await page.keyboard.press('Control+z');
    await saved(page);
    ok('undo also takes back a change that came from disk', read(d) === TEXT);

    // ---- the step on screen is gone: the one that has its parts is shown
    r = cli(d, 'merge', screws + 1);
    await page.waitForFunction((x) => !window.__player.steps().some((s) => s.id === x), id(screws), { timeout: 15000 });
    ok('the step on screen is gone: the page goes to the one that has its parts', (await st(page)).id === id(screws - 1) && /is gone; this one has its parts/.test(await notice(page)), await notice(page));
    cli(d, 'undo');
    await page.waitForFunction((n) => window.__player.steps().length === n, BASE.steps.length, { timeout: 15000 });
    ok('the file is back', (await same(page)) === TEXT);

    // ---- a file that is only half written, or no steps file, is not taken
    fs.writeFileSync(path.join(d, 'steps.json'), TEXT.slice(0, 5000));
    await page.waitForTimeout(1500);
    ok('half a file is not taken', (await same(page)) === TEXT && !(await page.evaluate(() => window.__player.error)));
    fs.writeFileSync(path.join(d, 'steps.json'), TEXT);
    await page.waitForTimeout(1300);
    ok('the same text again is no change', (await st(page)).past === (await st(page)).past && !(await st(page)).changed && (await same(page)) === TEXT);

    // ---- unsaved changes and a newer file: the page asks. Three answers
    const mine = async () => { await page.evaluate((x) => { location.hash = '#step=' + x; }, id(screws)); await at(page, id(screws)); await page.evaluate((x) => window.__player.edit({ do: 'way', step: x, flip: true }), id(screws)); };
    const theirs = (title) => { const x = load(d); x.steps[0].title = title; fs.writeFileSync(path.join(d, 'steps.json'), JSON.stringify(x, null, 1)); };
    const asked = () => page.waitForFunction(() => window.__player.history().asking, null, { timeout: 6000 });
    const flipped = (doc) => doc.steps.find((s) => s.id === id(screws)).parts[0].from[0] === -BASE.steps[screws].parts[0].from[0] && doc.steps.find((s) => s.id === id(screws)).pinned === true;
    await mine(); theirs('Theirs 1');
    await asked();
    ok('with unsaved changes it asks, and neither side is lost', load(d).steps[0].title === 'Theirs 1' && !flipped(load(d)) && flipped(JSON.parse(await same(page))), await notice(page));
    await shot(page, 'ask');
    await page.waitForTimeout(1500);
    ok('it does not save while the question is open', !flipped(load(d)));
    await page.locator('#noticeBtns button', { hasText: 'put my change on it' }).click();
    await saved(page);
    ok('"put my change on it": both changes are in the file', load(d).steps[0].title === 'Theirs 1' && flipped(load(d)));
    await page.evaluate((x) => window.__player.edit({ do: 'release', step: x }), id(screws));
    await saved(page);
    await mine(); theirs('Theirs 2');
    await asked();
    await page.locator('#noticeBtns button', { hasText: 'drop mine' }).click();
    await page.waitForFunction(() => window.__player.steps()[0].title === 'Theirs 2');
    ok('"drop mine": the file as it is on disk, nothing to save', (await same(page)) === read(d) && !(await st(page)).changed);
    await page.evaluate((x) => window.__player.edit({ do: 'approve', step: x }), id(0)); theirs('Theirs 3');
    await asked();
    await page.locator('#noticeBtns button', { hasText: 'Keep mine' }).click();
    await saved(page);
    ok('"keep mine": the page overwrites it, and .bak has the other one', load(d).steps[0].status === 'approved' && load(d).steps[0].title === 'Theirs 2' && load(d, 'steps.json.bak').steps[0].title === 'Theirs 3');
    ok('it is still the same page, never loaded again', await stays());

    // ---- an answer to a remark
    await page.fill('#rkText', 'Is this screw right?');
    await page.keyboard.press('Control+Enter');
    await page.waitForFunction(() => document.querySelectorAll('#rkList li').length === 1);
    ok('Ctrl+Enter keeps a remark', load(d, 'review/remarks.json').remarks.length === 1);
    r = cli(d, 'remarks');
    ok('the command line lists it', /Is this screw right\?/.test(r.out));
    cli(d, 'answer', 'r1', 'Yes, it is.');
    await page.waitForFunction(() => document.querySelector('#rkList .rkAnswer'), null, { timeout: 15000 });
    ok('an answer shows on the step and in one line', (await txt(page, '#rkList .rkAnswer')) === 'Yes, it is.' && /^Your remark on step \d+ was answered: Yes, it is\./.test(await notice(page)), await notice(page));
    await shot(page, 'answer');

    // ---- new questions
    if (fs.existsSync(path.join(d, 'review', 'questions.json')) && BASE.questions) {
      const was = await txt(page, '#qBtn');
      const q = load(d, 'review/questions.json');
      q.questions = q.questions.slice(1);
      fs.writeFileSync(path.join(d, 'review', 'questions.json'), JSON.stringify(q, null, 1));
      await page.waitForFunction((x) => document.querySelector('#qBtn').textContent !== x, was, { timeout: 15000 });
      ok('new questions are taken too', (await txt(page, '#qBtn')).endsWith('/' + (parseInt(was.split('/')[1], 10) - 1)), `${was} -> ${await txt(page, '#qBtn')}`);
    }

    // ---- the server goes away and comes back
    const p0 = srv.address().port;
    srv.closeAllConnections();
    await new Promise((f) => srv.close(f));
    await page.evaluate((x) => window.__player.edit({ do: 'approve', step: x }), id(2));
    await page.waitForFunction(() => /does not answer/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 8000 });
    ok('the server does not answer: the page says so and keeps the change', (await st(page)).changed, await txt(page, '#rvMsg'));
    await listen(srv, p0);
    await saved(page);
    ok('when it answers again the change is saved by itself', load(d).steps[2].status === 'approved');

    // ---- a new model: the page loads again, on the same step
    await page.evaluate((x) => { location.hash = '#step=' + x; }, id(screws + 1));
    await at(page, id(screws + 1));
    const parts = path.join(d, 'model', 'parts.json');
    fs.writeFileSync(parts, fs.readFileSync(parts));
    await page.waitForFunction(() => window.__mark === undefined && window.__player && window.__player.ready, null, { timeout: 60000 });
    ok('a new model: the page loads again by itself and is on the same step', (await st(page)).id === id(screws + 1) && /model changed on disk/.test(await notice(page)), await notice(page));
    ok('it says that undo starts anew: what was changed before cannot be undone on the new page', /Undo starts anew/.test(await notice(page)) && (await st(page)).past === 0, await notice(page));
    await page.evaluate(() => { window.__mark = 1; });
    fs.writeFileSync(parts, fs.readFileSync(parts));
    await page.waitForFunction(() => window.__mark === undefined && window.__player && window.__player.ready, null, { timeout: 60000 });
    ok('a new model once more, with nothing to undo: no word about undo', /model changed on disk/.test(await notice(page)) && !/Undo/.test(await notice(page)), await notice(page));

    // ---- the planner measures the order as it stands
    if (process.argv.includes('--check')) {
      ok('the button to measure is there', await page.locator('#rvCheck').isVisible());
      await page.evaluate((x) => window.__player.edit({ do: 'way', step: x, flip: true }), id(screws + 1));
      const t1 = performance.now();
      await page.click('#rvCheck');
      await page.waitForFunction(() => document.querySelector('#rvCheck').disabled, null, { timeout: 15000 });
      await page.waitForFunction(() => !document.querySelector('#rvCheck').disabled, null, { timeout: 180000 });
      const flags = load(d).steps.flatMap((s) => s.flags);
      ok('measured: the steps are brought up to date, nothing says "not measured" any more', !flags.includes(NOT_MEASURED) && /^Measured in \d+ s/.test(await txt(page, '#rvCheckMsg')) && (await same(page)) === read(d), `${((performance.now() - t1) / 1000).toFixed(0)} s: ${await txt(page, '#rvCheckMsg')}`);
      await shot(page, 'measured');
    }
    await page.context().close();
    // ---- without following
    const still = await open(url, '&review=1&auto=0');
    const steps = (await still.evaluate(() => window.__player.steps().length));
    cli(d, 'add', '--after', 1, '--title', 'x');
    await still.evaluate((x) => window.__player.edit({ do: 'approve', step: x }), id(5));
    await still.waitForTimeout(2200);
    ok('&auto=0: the page neither follows nor saves by itself', (await still.evaluate(() => window.__player.steps().length)) === steps && (await st(still)).changed && load(d).steps.find((s) => s.id === id(5)).status !== 'approved');
    await still.context().close();
  } finally { srv.closeAllConnections(); srv.close(); }
}

// ================================================================= a reader notices nothing
async function reader() {
  console.log('\n--- the reader view (no review=1)');
  const d = copyOf('reader');
  await start();
  const now = await listen(createServer({ data: d }), port());
  const oldDir = opt('old', null);
  const old = oldDir ? await listen(createServer({ data: d, dist: path.join(path.resolve(oldDir), 'dist') }), port()) : null;
  /** What a reader sees and can reach: every visible element with its text, place and classes. */
  const seen = (page) => page.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll('body *')) {
      if (['SCRIPT', 'STYLE'].includes(e.tagName) || !e.checkVisibility()) continue;
      const r = e.getBoundingClientRect();
      if (r.width < 0.5 || r.height < 0.5) continue;
      out.push([e.tagName, e.id, e.getAttribute('class') || '', e.title || '', [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).filter(Boolean).join('|'), [r.x, r.y, r.width, r.height].map((x) => Math.round(x * 10) / 10).join()].join(' ; '));
    }
    return out.join('\n');
  });
  try {
    const list = [0, 9, 24, 40, 71, 118, BASE.steps.length - 1].filter((i) => i < BASE.steps.length);
    const calls = [];
    const page = await open(now.url, '');
    page.on('request', (r) => { if (/\/api\//.test(r.url())) calls.push(r.url()); });
    const was = old ? await open(old.url, '') : null;
    /** How many pixels of two pictures differ by more than 6 of 255: the edges of letters are drawn a shade differently now and then. */
    const paper = await (await browser.newContext()).newPage();
    const differ = async (x, y) => (x.equals(y) ? 0 : paper.evaluate(async (two) => {
      const [p, q] = await Promise.all(two.map(async (s) => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }), g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; }));
      let n = p.length === q.length ? 0 : 1;
      for (let k = 0; k < p.length; k++) if (Math.abs(p[k] - q[k]) > 6) n++;
      return n;
    }, [x.toString('base64'), y.toString('base64')]));
    const both = async (what, f) => {
      const a = [];
      for (const p of [page, was].filter(Boolean)) { await f(p); await p.waitForTimeout(450); a.push([await seen(p), await p.screenshot()]); }
      let far = was ? await differ(a[0][1], a[1][1]) : 0;
      for (let k = 0; k < 4 && far; k++) {               // a busy computer: a picture may still be on its way to the screen
        await page.waitForTimeout(500);
        a[0][1] = await page.screenshot(); a[1][1] = await was.screenshot();
        far = await differ(a[0][1], a[1][1]);
      }
      if (far && shots) { fs.writeFileSync(path.join(shots, `reader ${what} now.png`), a[0][1]); fs.writeFileSync(path.join(shots, `reader ${what} before.png`), a[1][1]); }
      if (was) {
        const x = a[0][0].split('\n'), y = a[1][0].split('\n'), k = x.findIndex((l, i) => l !== y[i]);
        ok(`the same as before: ${what}`, a[0][0] === a[1][0] && !far, a[0][0] === a[1][0] ? (far ? `${far} pixels differ` : `${x.length} elements, same pixels`) : `${x[k]}  <>  ${y[k]}`);
      }
      return a[0][0];
    };
    await both('the cover', async () => {});
    await both('a step after its card', async (p) => { await p.click('#ccGo'); await p.waitForFunction(() => !window.__player.state().playing, null, { timeout: 20000 }); });
    for (const i of list) await both(`step ${i + 1}`, (p) => p.evaluate((k) => { window.__player.seek(k, 1); }, i));
    const half = list[3] ?? list.at(-1);
    await both(`step ${half + 1} on its way in`, (p) => p.evaluate((k) => { window.__player.seek(k, 0.5); }, half));
    const toc = await both('the contents', async (p) => { await p.evaluate(() => window.__player.seek(9, 1)); await p.click('#menuBtn'); });
    ok('the contents have no handles, no hint and lie over the page', !/; grip ;|tocHint|changed by you/.test(toc) && await page.locator('#scrim').isVisible() && await page.locator('#app.docked').count() === 0);
    await both('a step chosen in them', async (p) => { await p.locator('#toc ol button').nth(12).click(); await p.waitForFunction(() => !window.__player.state().playing, null, { timeout: 20000 }); });
    const spot = await page.evaluate(() => { const c = document.querySelector('#gl'), r = c.getBoundingClientRect(); for (let y = 200; y < c.clientHeight; y += 9) for (let x = 200; x < c.clientWidth; x += 9) if (window.__player.unitAt(x, y)) return { x: r.left + x, y: r.top + y }; return null; });
    await both('a click on a part names it', (p) => p.mouse.click(spot.x, spot.y));
    ok('no menu of a part', !(await page.locator('#partMenu').isVisible()) && await page.locator('#pickInfo').isVisible());
    await both('a click on a row of the parts list', (p) => p.locator('#parts li').first().click());
    await both('the keys of the review mode', async (p) => { for (const k of ['Control+z', 'Control+y']) await p.keyboard.press(k); });
    await both('a small screen', async (p) => { await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300); });
    cli(d, 'add', '--after', 1, '--title', 'Only for the review page');
    await page.waitForTimeout(1500);
    ok('a reader\'s page asks the server for nothing and keeps the manual it loaded', calls.length === 0 && (await page.evaluate(() => window.__player.steps().length)) === BASE.steps.length, calls.join());
    if (!was) note('no --old player given: the pictures were not compared with an older player');
  } finally { now.server.closeAllConnections(); now.server.close(); if (old) { old.server.closeAllConnections(); old.server.close(); } }
}

// ================================================================= run
const T0 = performance.now();
try {
  if (only.includes('pure')) pure();
  if (only.includes('cli')) commandLine();
  if (only.includes('server')) await server();
  if (only.includes('page')) await reviewPage();
  if (only.includes('follow')) await followFile();
  if (only.includes('reader')) await reader();
} catch (e) { ok('the test ran to its end', false, e.stack || String(e)); }
if (browser) { ok('no errors on any page', errors.length === 0, errors.slice(0, 4).join(' || ')); await browser.close(); }
const bad = results.filter(([good]) => !good);
console.log(`\n${results.length - bad.length} of ${results.length} checks pass, ${((performance.now() - T0) / 1000).toFixed(0)} s${bad.length ? '\nFAILED:\n  ' + bad.map(([, n]) => n).join('\n  ') : ''}`);
process.exit(bad.length ? 1 : 0);
