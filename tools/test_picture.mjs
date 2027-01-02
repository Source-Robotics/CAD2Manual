// Test of the pictures: the close-up of small parts (the lens), what is said about turning the assembly over, and the line
// drawings for paper.
//
//   node tools/test_picture.mjs [--only turn,lens,page,line,tools] [--shots <dir>] [--python <file>]
//
// The manual is the example turntable (built in .cache when it is not there). Everything is written into
// .cache/picture-test-<pid>, which is removed afterwards. Exit code 1 if a check fails.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { TURN_ICON, buildPlan, closeupOf, evaluate, makeState, readingWords, turnOf, upOf } from '../player/src/plan.js';
import { LINE_ART } from '../player/src/gfx.js';
import { modelOf, applyEdits } from '../player/src/edit.js';
import { launch } from './browser.mjs';
import { readerSteps } from './make_web.mjs';
import { exampleManual } from './tests/example.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const opt = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const only = (opt('only') || 'turn,lens,page,line,tools').split(','), shots = opt('shots');
const scratch = path.join(project, '.cache', `picture-test-${process.pid}`);
process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
let failed = 0, count = 0;
const ok = (name, cond, extra = '') => { count++; if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'} ${String(count).padStart(2)} ${name}${extra !== '' && !cond ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''}`); };
const why = buildPlayer((m) => console.log(m));
if (why) { console.error('test_picture: ' + why); process.exit(1); }

const from = exampleManual(opt('python')), at = (...f) => path.join(scratch, ...f);
fs.mkdirSync(at('model'), { recursive: true });
for (const f of ['model/model.glb', 'model/parts.json']) fs.copyFileSync(path.join(from, f), at(f));
if (shots) fs.mkdirSync(shots, { recursive: true });
const parts = JSON.parse(fs.readFileSync(at('model', 'parts.json'), 'utf8')), plain = JSON.parse(fs.readFileSync(path.join(from, 'steps.json'), 'utf8'));
for (const s of plain.steps) { delete s.closeup; delete s.turn; }
const M = modelOf(parts), up = upOf(parts), planOf = (doc) => buildPlan(doc, M.units, M.mates);
const unitsIn = (s) => (s.parts || []).flatMap((p) => p.units);
/** The example with changes to its steps. */
const changed = (f) => { const d = structuredClone(plain); d.steps.forEach((s, i) => f(s, i, d)); return d; };
const write = (name, doc) => { fs.writeFileSync(at(name), JSON.stringify(doc)); return name; };
// far away: the parts that come in are tiny in the picture, so most steps get a ring and a lens
const tiny = (f = () => {}) => changed((s, i, d) => { s.camera = { ...s.camera, zoom: 0.42 }; f(s, i, d); });

/** The step is seen from this side, and its parts come from there. */
const lookFrom = (s, dir) => { s.camera = { dir, fit: null }; for (const p of s.parts || []) if (p.motion !== 'appear') p.from = dir.map((v) => v * 30); };

// ------------------------------------------------------------------ what is said about turning it over
if (only.includes('turn')) {
  const ABOVE = [0, -0.8, 0.6], BELOW = [0, -0.8, -0.6], SIDE = [0, -1, -0.1], first = plain.steps[0].chapter, n = plain.steps.filter((s) => s.chapter === first).length;
  const below = 'Seen from below: turn it over, or work underneath.', above = 'Seen from above again: turn it back.';
  /** What the steps say when they are seen from these sides, the rest from above, and their parts come from there: [[number of the step, words]]. */
  const said = (dirs, more = () => {}) => { const d = changed((s, i, d) => { lookFrom(s, dirs[i] || ABOVE); more(s, i, d); }), p = planOf(d); return d.steps.map((s, i) => [i, turnOf(p, i, up)]).filter((x) => x[1]); };
  const is = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), got);
  ok('the example is fit for these checks: up is +z, a chapter of four steps comes first', up.map(Math.round).join() === '0,0,1' && n === 4 && plain.steps[4].chapter !== first, [up, n]);
  const stands = plain.steps.findIndex((s, i) => i > n && planOf(plain).steps[i].home.length && plain.steps[i - 1].chapter !== s.chapter);
  is('everything from above: nothing is said', said({}), []);
  is('from below it is said once, and once more when it goes back', said({ 1: BELOW, 2: BELOW }), [[1, below], [3, above]]);
  is('the first part on an empty bench lies as it is shown; turned after that it was never the other way before', said({ 3: BELOW, 4: BELOW, 5: ABOVE }), [[3, below], [5, 'Seen from above: turn it over.'], [stands, above]]);
  is('a chapter that goes on with what stands there says so when it starts from below', [stands > 0, said({ [stands]: BELOW })], [true, [[stands, below], ...(plain.steps[stands + 1].chapter === plain.steps[stands].chapter ? [[stands + 1, above]] : [])]]);
  const on = (k) => planOf(plain).steps[stands].home.includes(planOf(plain).steps[k].own[0]), last = plain.steps.findLastIndex((s, i) => i < stands && on(i)), still = 'Still seen from below.';
  is('what was left turned over still is when a chapter goes on with it: that is said, not to turn it once more', said({ [last]: BELOW, [stands]: BELOW }).filter((x) => x[0] >= last && x[0] <= stands), [[last, below], [stands, still]]);
  is('and such a chapter turns it back when it starts from above', said({ [last]: BELOW }).filter((x) => x[0] >= last && x[0] <= stands), [[last, below], [stands, above]]);
  is('but after an optional chapter that is not part of it nobody knows: as if it were upright', said({ 3: BELOW }, (s, i, d) => { if (i === 3) { d.chapters.splice(1, 0, { id: 'extra', title: 'Extra', context: [first] }); s.chapter = 'extra'; } }), [[3, below]]);
  is('a first part that is shown from the side stands upright', [said({ 0: SIDE, 1: BELOW }), said({ 0: SIDE })], [[[1, below], [2, above]], []]);
  is('the next chapter does not turn back what it does not have: the one that goes on with it does', said({ 3: BELOW }), [[3, below], [stands, above]]);
  is('from the side is neither: it says nothing and does not end what was said', said({ 1: BELOW, 2: SIDE, 3: BELOW }), [[1, below], [stands, above]]);
  is('and the word comes where it is seen clearly again', said({ 1: BELOW, 2: SIDE, 3: ABOVE }), [[1, below], [3, above]]);
  const down = (at) => (s, i) => { if (at.includes(i)) for (const p of s.parts) { p.motion = 'slide'; p.from = [0, 0, 30]; } };
  is('parts that come down from above are put in from above, also where the picture looks at them from below: nothing is turned over', said({ 1: BELOW, 2: BELOW }, down([1, 2])), []);
  is('but when something else of that step comes from below it is', said({ 1: BELOW }, (s, i) => { down([1])(s, i); if (i === 1) s.parts.push({ ...s.parts[0], units: s.parts[0].units.splice(0, 1), from: [0, 0, -30] }); }), [[1, below], [2, above]]);
  is('a chapter that begins from the side stands upright: what follows from below is turned, and turned back', said({ 0: SIDE, 1: BELOW }), [[1, below], [2, above]]);
  is('a step without parts says nothing, whatever its view', said({ 1: BELOW, 2: BELOW }, (s, i) => { if (i === 1) { s.parts = []; } }), [[2, below], [3, above]]);
  is('a step without parts between two from below does not turn it', said({ 1: BELOW, 3: BELOW }, (s, i) => { if (i === 2) s.parts = []; }), [[1, below], [stands, above]]);
  is('the author can say nothing, or something else', said({ 1: BELOW, 2: BELOW }, (s, i) => { if (i === 1) s.turn = false; if (i === 3) s.turn = '  Lay it on its back. '; }), [[3, 'Lay it on its back.']]);
  is('the author can speak on a step without parts', said({}, (s, i) => { if (i === 2) { s.parts = []; s.turn = 'Stand it up.'; } }), [[2, 'Stand it up.']]);
  is('a step with an up of its own is judged by that', said({ 1: ABOVE, 2: BELOW }, (s, i) => { if (i === 1 || i === 2) s.camera.up = [0, 0, -1]; }), [[1, below], [2, above]]);
  is('a word that is no word is not used, and the plan says so', [planOf(changed((s, i) => { if (i === 1) s.turn = 3; })).problems.filter((p) => /"turn"/.test(p.text)).map((p) => [p.level, p.step]), said({ 1: BELOW }, (s, i) => { if (i === 1) s.turn = true; })], [[['warning', plain.steps[1].id]], [[1, below], [2, above]]]);
  is('up of the CAD: what the file says, else from its matrix, else y', [upOf({ cadUp: [1, 0, 0] }), upOf({ rootMatrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1] }), upOf(null)], [[1, 0, 0], [0, 0, 1], [0, 1, 0]]);
  is('it counts as words to read, which is how long the video waits', [readingWords({ title: 'a b' }).turn, readingWords({ title: 'a b' }, above).turn], [0, 7]);
  const u = unitsIn(plain.steps[1]), closeup = (c) => { const p = planOf(changed((s, i) => { if (i === 1) s.closeup = c; })); return [closeupOf(p, 1), p.problems.filter((x) => /"closeup"/.test(x.text)).length]; };
  is('what the author says about the close-up is read', [undefined, false, true, { units: u.slice(0, 2) }, 'yes', { units: [] }, { units: [u[0], 'wheel'] }].map(closeup), [[null, 0], [false, 0], [true, 0], [u.slice(0, 2).map((id) => M.units.findIndex((x) => x.id === id)), 0], [null, 1], [null, 1], [[M.units.findIndex((x) => x.id === u[0])], 1]]);
  is('but not a part that is not in the picture of the step: that would be an empty lens', [unitsIn(plain.steps[2]), unitsIn(plain.steps[0])].map((units) => closeup({ units })), [[null, 1], [unitsIn(plain.steps[0]).map((id) => M.units.findIndex((x) => x.id === id)), 0]]);
  const p = planOf(plain), a = makeState(M.units.length), b = makeState(M.units.length), T = p.steps[1].timing, t = (T.camEnd + T.moveEnd) / 2;
  evaluate(p, 1, t, a); evaluate(p, 1, t, b, 0.5);
  ok('parts can wait nearer, on the same way', a.trails.length > 0 && p.steps[1].own.every((ui) => [0, 1, 2].every((k) => Math.abs(a.offset[ui * 3 + k] / 2 - b.offset[ui * 3 + k]) < 1e-6)) && p.steps[1].own.some((ui) => Math.hypot(...a.offset.slice(ui * 3, ui * 3 + 3)) > 1));
  const reader = readerSteps(changed((s, i) => { if (i === 1) { s.closeup = { units: u, why: 'for us only' }; s.turn = 'Lay it on its back.'; } if (i === 2) { s.closeup = false; s.turn = false; } })).steps;
  is('the edition for readers keeps the author\'s words, and nothing else that stands there', [1, 2, 3].map((i) => [reader[i].closeup, reader[i].turn]), [[{ units: u }, 'Lay it on its back.'], [false, false], [undefined, undefined]]);
  const merged = applyEdits(changed((s, i) => { if (i === 2) { s.closeup = true; s.turn = 'Lay it on its back.'; } if (i === 1) s.turn = false; }), [{ do: 'merge', step: plain.steps[2].id, into: plain.steps[1].id }], M).doc.steps[1];
  is('two steps that become one keep them, the one that stays first', [merged.closeup, merged.turn], [true, false]);
}

const browsers = [], servers = [], errors = [];
const inPage = ['lens', 'page', 'line', 'tools'].some((x) => only.includes(x));
let url = '';
if (inPage) { const s = await listen(createServer({ data: scratch, readOnly: true, log: () => {} })); servers.push(s.server); url = s.url; browsers.push(await launch()); }
async function open(name, { q = '&capture=1', size = [640, 440], ctx = {}, hash = '' } = {}) {
  const c = await browsers[0].newContext({ viewport: { width: size[0], height: size[1] }, ...ctx }), page = await c.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${url}/?steps=data/${name}${q}${hash}`);
  await page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 90000 });
  const bad = await page.evaluate(() => window.__player.error);
  if (bad) throw new Error(bad);
  return page;
}
const close = (...pages) => Promise.all(pages.map((p) => p.context().close()));
/** Step i at the share k of its motion (0 waiting, 1 seated): what the page says about it. shot: with the picture, as [width, height, colours]. */
const see = (page, i, k, shot = false) => page.evaluate(async ([n, share, pic]) => {
  const P = window.__player, s = P.steps()[n], r = P.seek(n, share >= 1 ? 1 : s.camEnd + share * (s.moveEnd - s.camEnd));
  if (pic) {
    const gl = document.querySelector('#gl'), cv = Object.assign(document.createElement('canvas'), { width: gl.width, height: gl.height }), c = cv.getContext('2d');
    c.drawImage(gl, 0, 0);
    const d = c.getImageData(0, 0, cv.width, cv.height).data;
    let bin = ''; for (let j = 0; j < d.length; j += 32768) bin += String.fromCharCode(...d.subarray(j, j + 32768));
    r.pic = [cv.width, cv.height, btoa(bin)];
  }
  return r;
}, [i, k, shot]);
const pixelsOf = (r) => ({ w: r.pic[0], h: r.pic[1], d: Buffer.from(r.pic[2], 'base64') });
const all = plain.steps.map((s, i) => i);
/** Whether a pixel has the colour of what is new: parts, path lines, rings. */
const orange = (d, o) => d[o] > 150 && d[o] - d[o + 2] > 70;

// ------------------------------------------------------------------ the lens
if (only.includes('lens')) {
  const small = write('small.json', tiny()), none = write('none.json', tiny((s) => { s.closeup = false; }));
  const page = await open(small), bare = await open(none), found = [];
  for (const i of all) found.push(await see(page, i, 0));
  const with_ = all.filter((i) => found[i].lens), ring = all.filter((i) => found[i].rings);
  ok('steps with a ring get a lens where there is room for one, so do some whose parts are only small, and the others do not', ring.filter((i) => with_.includes(i)).length >= 4 && with_.some((i) => !ring.includes(i)) && with_.length < all.length / 2, [with_, ring]);
  ok('it is a circle that lies in the picture and enlarges 2 to 8 times', with_.every((i) => { const l = found[i].lens; return l.x - l.r >= 0 && l.x + l.r <= 640 && l.y - l.r >= 0 && l.y + l.r <= 440 && l.times >= 2 && l.times <= 8 && l.r >= 50; }), with_.map((i) => found[i].lens));
  ok('it shows parts of its step', with_.every((i) => found[i].lens.shows.length && found[i].lens.shows.every((u) => unitsIn(plain.steps[i]).includes(u))));
  const off = [];
  for (const i of all) { const r = await see(bare, i, 0); if (r.lens || r.rings !== found[i].rings) off.push(i); }
  ok('"closeup": false: no lens, the rings stay', off.length === 0, off);
  // the picture without the lens shows what lies under it: nothing new may be there, at any time
  const over = [], moved = [], same = [], on = [];
  for (const i of with_) for (const k of [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]) {
    const r = await see(page, i, k), l = r.lens, p = pixelsOf(await see(bare, i, k, true));
    if (l.x !== found[i].lens.x || l.y !== found[i].lens.y || l.r !== found[i].lens.r || l.there !== 1) moved.push([i, k]);
    let hit = 0;
    for (let y = Math.floor(l.y - l.r); y <= l.y + l.r; y++) for (let x = Math.floor(l.x - l.r); x <= l.x + l.r; x++) if (Math.hypot(x + 0.5 - l.x, y + 0.5 - l.y) < l.r + 2 && x >= 0 && y >= 0 && x < p.w && y < p.h && orange(p.d, (y * p.w + x) * 4)) hit++;
    if (hit) over.push([i + 1, k, hit]);
    for (const b of r.labels) if (Math.hypot(Math.max(b.x - b.w / 2 - l.x, 0, l.x - b.x - b.w / 2), Math.max(b.y - 11 - l.y, 0, l.y - b.y - 11)) < l.r) over.push([i + 1, k, 'label']);
  }
  ok('it never lies over parts that come in, their path lines, a ring or a label, while the step plays', over.length === 0, over);
  ok('it stays where it is for the whole step', moved.length === 0, moved);
  // and nothing of the assembly either, where another corner has room for it beside that: from still further away
  const further = (c) => changed((s) => { s.camera = { ...s.camera, zoom: 0.3 }; if (c === false) s.closeup = c; }), square = { size: [480, 480] };
  const near = await open(write('further.json', further()), square), none2 = await open(write('further-none.json', further(false)), square);
  let lenses = 0;
  for (const i of all) {
    const l = (await see(near, i, 1)).lens;
    if (!l) continue;
    lenses++;
    const p = pixelsOf(await see(none2, i, 1, true)), ground = (o) => [0, 1, 2].every((k) => Math.abs(p.d[o + k] - p.d[k]) < 4);
    const under = (cx, cy, r) => { let n = 0; for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(p.h, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(p.w, cx + r); x++) if (Math.hypot(x - cx, y - cy) < r && !ground((y * p.w + x) * 4)) n++; return n; };
    const e = l.r + 12, free = [[e, e], [p.w - e, e], [e, p.h - e], [p.w - e, p.h - e]].some(([x, y]) => !under(x, y, l.r + 20));
    if (free && under(l.x, l.y, l.r)) on.push([i + 1, under(l.x, l.y, l.r)]);
  }
  await close(near, none2);
  ok('it leaves the assembly free where there is a corner for that', lenses > 4 && on.length === 0, [lenses, on]);
  // the new parts are larger in it than outside it, and move in it
  const big = [];
  for (const i of with_) {
    const l = found[i].lens, p = pixelsOf(await see(page, i, 0, true)), q = pixelsOf(await see(page, i, 0.7, true));
    let inside = 0, other = 0;
    for (let y = Math.ceil(l.y - l.r * 0.9); y < l.y + l.r * 0.9; y++) for (let x = Math.ceil(l.x - l.r * 0.9); x < l.x + l.r * 0.9; x++) if (Math.hypot(x - l.x, y - l.y) < l.r * 0.9) { const o = (y * p.w + x) * 4; if (orange(p.d, o)) inside++; if (orange(p.d, o) !== orange(q.d, o)) other++; }
    if (inside < 60 || other < 20) big.push([i + 1, inside, other]);
  }
  ok('what is new is seen in it, in its colour, and moves', big.length === 0, big);
  for (const i of with_.slice(0, 3)) { const a = (await see(page, i, 0.5, true)).pic[2]; await see(page, 0, 1); await see(page, i, 0.1); same.push(a === (await see(page, i, 0.5, true)).pic[2]); }
  ok('the same moment gives the same picture, whatever was drawn before', same.every(Boolean), same);
  const early = await page.evaluate((i) => { const P = window.__player, c = P.steps()[i].camEnd; return [0, 0.5, 0.95, 1].map((k) => P.seek(i, k * c).lens.there); }, with_[0]);
  ok('it comes when the view has arrived', early[0] === 0 && early[1] === 0 && early[2] > 0 && early[2] < 1 && early[3] === 1, early);
  await close(bare);
  // the author's word
  const screws = all.find((i) => unitsIn(plain.steps[i]).length === 4), one = unitsIn(plain.steps[screws])[2];
  const word = async (name, doc) => { const p = await open(write(name, doc)), r = []; for (const i of all) r.push(await see(p, i, 0)); await close(p); return r; };
  const usual = await word('usual.json', plain), always = await word('always.json', changed((s) => { s.closeup = true; })), named = await word('named.json', tiny((s, i) => { if (i === screws) s.closeup = { units: [one] }; }));
  ok('the example as it is has no tiny parts: no ring, no lens', usual.every((r) => !r.rings && !r.lens));
  ok('"closeup": true gives one without a ring too, where there is room', always.filter((r) => r.lens).length >= 2 && always.every((r) => !r.lens || r.lens.times >= 1.5), always.map((r) => r.lens && r.lens.times));
  ok('"closeup" with units shows these', named[screws].lens && named[screws].lens.shows.join() === one, named[screws].lens);
  // what a tool lays over the picture, a mark for example: the lens goes elsewhere, and back when the mark is gone
  const kept = [];
  for (const i of with_) {
    const l = found[i].lens, mark = [l.x - 20, l.y - 20, l.x + 20, l.y + 20];
    await page.evaluate((b) => window.__player.keepFree([b]), mark);
    const n = (await see(page, i, 0)).lens;
    await page.evaluate(() => window.__player.keepFree([]));
    const back = (await see(page, i, 0)).lens, gap = n ? Math.hypot(Math.max(mark[0] - n.x, 0, n.x - mark[2]), Math.max(mark[1] - n.y, 0, n.y - mark[3])) - n.r : 99;
    if (gap < 1 || JSON.stringify(back) !== JSON.stringify(l)) kept.push([i + 1, l, n, back]);
  }
  ok('it keeps clear of what a tool lays over the picture', kept.length === 0, kept);
  // a step that takes parts out again: when they are gone, the ring does not stay behind in the air but marks the place they left
  const taken = changed((s, i, d) => { if (i === 0) d.at = plain.steps.findIndex((x, k) => k > 1 && unitsIn(x).length === 4); }), n4 = taken.at;
  delete taken.at;
  taken.steps.splice(n4 + 1, 0, { ...structuredClone(taken.steps[n4]), id: 'out-again', closeup: true, parts: [{ units: unitsIn(taken.steps[n4]), out: true, motion: 'slide', from: [0, 0, 15] }] });
  const gone = await open(write('gone.json', taken)), top = async (k) => { const r = await see(gone, n4 + 1, k, true), p = pixelsOf(r), l = r.lens; if (!l) return null; for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) if (Math.hypot(x - l.x, y - l.y) > l.r + 6 && orange(p.d, (y * p.w + x) * 4)) return y; return null; };
  const tops = [await top(0), await top(0.8), await top(1)];
  ok('what was taken out leaves no ring in the air', tops.every((y) => y !== null) && tops[1] < tops[0] - 15 && tops[2] >= tops[0] - 3, tops);
  await close(gone);
  // four screws, and something stands before one of them: of the first only the rim of its head looks out while it waits, the second is gone behind it when it is in
  const four = plain.steps.findIndex((s) => unitsIn(s).includes('ISO 4762 M4x12-1'));
  const free = async (name, k, camera, from, more = () => {}) => {
    const p = await open(write(name, changed((s, i) => { if (i === four) { s.camera = { fit: null, ...camera }; if (from) for (const q of s.parts) q.from = from; more(s); } }))), r = await see(p, four, k, true), l = r.lens, pic = pixelsOf(r);
    await close(p);
    let n = 0;
    for (let y = Math.ceil(l ? l.y - l.r * 0.9 : 0); l && y < l.y + l.r * 0.9; y++) for (let x = Math.ceil(l.x - l.r * 0.9); x < l.x + l.r * 0.9; x++) if (Math.hypot(x - l.x, y - l.y) < l.r * 0.9 && orange(pic.d, (y * pic.w + x) * 4)) n++;
    return [n, l];
  };
  const peeps = await free('peep.json', 0, { dir: [0.704, 0.704, 0.1], zoom: 0.6 }), goes = await free('goes.json', 1, { dir: [0.907, 0.243, 0.343], zoom: 0.5 }, [0, 0, 60]);
  ok('of parts that are alike it shows one that stands free, not one that is as good as hidden', peeps[0] > 800, peeps);      // 1400 pixels of a whole screw, and 230 of the rim and the path line
  ok('and one that is still seen when it is in, which is how the picture stays', goes[0] > 400, goes);
  // the places of two of them are behind a board that stands before them: their heads look out over it, but where their path ends there is only the board
  const board = { dir: [-0.954, 0, 0.3], zoom: 0.5 }, hid = 'ISO 4762 M4x12-2', alone = (s) => { s.parts = s.parts.filter((p) => p.units.includes(hid)).map((p) => ({ ...p, units: [hid] })); };
  const [beside, without, wanted] = await Promise.all([free('beside.json', 1, board, [0, 0, 60]), free('without.json', 1, board, [0, 0, 60], alone), free('wanted.json', 1, board, [0, 0, 60], (s) => { alone(s); s.closeup = true; })]);
  ok('a part whose place is hidden behind another one is not the one it shows', beside[1] && beside[1].shows.every((u) => /-[34]$/.test(u)), beside);
  ok('and when there is no other, there is none, unless the author wants it', !without[1] && wanted[1] && wanted[1].shows.join() === hid, [without, wanted]);
  ok('steps without parts never have one', always.every((r, i) => unitsIn(plain.steps[i]).length || !r.lens));
  if (shots) { await see(page, with_[0], 0); await page.screenshot({ path: path.join(shots, 'lens.png') }); }
  await close(page);

  // in the page of a reader: it goes while the reader turns the picture, a click in it finds the part it shows, and the buttons stay free
  const reader = await open(small, { q: '', size: [1100, 760], hash: '#step=' + plain.steps[with_[0]].id });
  await reader.waitForFunction(() => !window.__player.state().playing, null, { timeout: 20000 });
  const box = await reader.locator('#gl').boundingBox(), seen = [];
  for (const i of with_) seen.push((await see(reader, i, 1)).lens);
  const at_ = seen.findIndex(Boolean), r = await see(reader, with_[Math.max(0, at_)], 1);
  /** How much of the circle of the lens is drawn on the screen: the share of its edge that has the colour of the ring. */
  const rim = async () => {
    const png = (await reader.screenshot()).toString('base64');
    return reader.evaluate(async ([b64, cx, cy, rad]) => {
      const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob()), cv = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }), c = cv.getContext('2d');
      c.drawImage(img, 0, 0);
      let n = 0;
      for (let k = 0; k < 90; k++) {
        const x = cx + rad * Math.cos(k * Math.PI / 45), y = cy + rad * Math.sin(k * Math.PI / 45), d = c.getImageData(Math.round(x) - 2, Math.round(y) - 2, 5, 5).data;
        for (let j = 0; j < 100; j += 4) if (d[j] > 150 && d[j] - d[j + 2] > 70) { n++; break; }
      }
      return n / 90;
    }, [png, box.x + r.lens.x, box.y + r.lens.y, r.lens.r]);
  };
  ok('in the page of a reader it lies under the row of buttons', seen.filter(Boolean).length >= 3 && seen.every((l) => !l || l.y - l.r >= 50), seen);
  if (r.lens) {
    await reader.mouse.click(box.x + r.lens.x, box.y + r.lens.y);
    const card = await reader.evaluate(() => (document.querySelector('#pickInfo').hidden ? '' : document.querySelector('#pickInfo').textContent));
    ok('a click in it names what it shows there', card !== '', card);
    await reader.keyboard.press('Escape');
    await reader.waitForTimeout(300);
    const first = await rim(), x = box.x + box.width * 0.5, y = box.y + box.height * 0.5;
    await reader.mouse.move(x, y); await reader.mouse.down(); await reader.mouse.move(x + 60, y + 10, { steps: 4 }); await reader.mouse.up();
    await reader.waitForTimeout(700);
    const turned = await rim();
    await reader.locator('#resetView').click();
    await reader.waitForTimeout(1500);
    const back = await rim();
    ok('it goes while the reader turns the picture, and comes back with the view of the step', first > 0.9 && turned < 0.4 && back > 0.9, [first, turned, back]);
    if (shots) await reader.screenshot({ path: path.join(shots, 'lens-page.png') });
  }
  await close(reader);
}

// ------------------------------------------------------------------ the page: where it says that the assembly is turned over
if (only.includes('page')) {
  const turned = write('turned.json', changed((s, i) => { lookFrom(s, [0, -0.8, i === 1 || i === 2 ? -0.6 : 0.6]); if (i === 4) s.turn = 'Put <b>it</b> down.'; }));
  const words = ['', 'Seen from below: turn it over, or work underneath.', '', 'Seen from above again: turn it back.', 'Put <b>it</b> down.'];
  const page = await open(turned, { q: '', size: [1300, 860] });
  const line = (i) => page.evaluate((n) => { window.__player.seek(n, 1); const e = document.querySelector('#turn'); return [e.hidden || !e.getBoundingClientRect().height ? '' : e.textContent, document.querySelector('#live').textContent]; }, i);
  const got = []; for (const i of words.keys()) got.push(await line(i));
  ok('the page says it at that step and only there, as plain text', JSON.stringify(got.map((x) => x[0])) === JSON.stringify(words), got);
  ok('a screen reader hears it between the title and the text', got.every(([w, live]) => !w || (live.indexOf(w) > live.indexOf(':') && live.includes(w))), got);
  ok('the steps tell it to the PDF and the video', JSON.stringify(await page.evaluate(() => { const P = window.__player; return [0, 1, 2, 3, 4].map((i) => [P.describe(i).turn, P.steps()[i].words.turn]); })) === JSON.stringify(words.map((w) => [w, w ? w.split(' ').length : 0])));
  ok('its small drawing is the one of the PDF and the video', await page.evaluate((svg) => document.querySelector('#turn svg').outerHTML.replace('></path>', '/>') === svg, TURN_ICON));
  await close(page);
  for (const [name, size, own, ctx] of [['desk', [1400, 900], {}, {}], ['desk, dark', [1400, 900], { theme: 'dark' }, {}], ['phone, large text', [390, 844], { text: 1.3 }, { isMobile: true, hasTouch: true }], ['phone, dark', [390, 844], { theme: 'dark' }, { isMobile: true, hasTouch: true }], ['phone on its side', [844, 390], {}, { isMobile: true, hasTouch: true }]]) {
    const c = await browsers[0].newContext({ viewport: { width: size[0], height: size[1] }, ...ctx });
    await c.addInitScript((x) => localStorage.setItem('manual.settings', JSON.stringify(x)), own);
    const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(`${url}/?steps=data/${turned}#step=${plain.steps[1].id}`);
    await p.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 90000 });
    const r = await p.evaluate(() => {
      window.__player.seek(1, 1);
      const e = document.querySelector('#turn'), b = e.getBoundingClientRect(), n = document.querySelector('#stepNo').getBoundingClientRect(), h = document.querySelector('#title').getBoundingClientRect(), i = e.querySelector('svg').getBoundingClientRect(), t = document.querySelector('#turnText').getBoundingClientRect(), panel = document.querySelector('#panel').getBoundingClientRect();
      const rgb = (x) => x.match(/[\d.]+/g).slice(0, 3).map(Number), lum = (x) => rgb(x).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, k) => s + v * [0.2126, 0.7152, 0.0722][k], 0);
      const ratio = (x, y) => { const [a, c] = [lum(x), lum(y)].sort((u, v) => v - u); return (a + 0.05) / (c + 0.05); }, behind = (x) => (/, 0\)$/.test(getComputedStyle(x).backgroundColor) ? behind(x.parentElement) : getComputedStyle(x).backgroundColor), back = behind(e);
      return { order: n.bottom <= b.top + 1 && b.bottom <= h.top + 1, inside: b.left >= panel.left && b.right <= panel.right + 0.5 && t.right <= b.right && i.right <= t.left, whole: e.scrollWidth <= e.clientWidth + 1, text: ratio(getComputedStyle(e).color, back), icon: ratio(getComputedStyle(e.querySelector('svg')).color, back), size: parseFloat(getComputedStyle(e).fontSize), wide: i.width };
    });
    ok(`${name}: it stands between the number and the title, nothing is cut off, and it can be read`, r.order && r.inside && r.whole && r.text >= 4.5 && r.icon >= 3 && Math.abs(r.size - (size[0] < 860 ? 13 : 14) * (own.text || 1)) < 0.1, r);
    if (shots) await p.screenshot({ path: path.join(shots, `turn-${name.replace(/\W+/g, '-')}.png`) });
    await c.close();
  }
  // names beside the picture: a phone has no room for a long one beside the parts, and it moves in over them. The short ones of its column came with it, onto the very screws they name
  const short = [1, 2, 3, 4].map((k) => `ISO 4762 M4x10-${k}`), last = plain.steps.findIndex((s) => unitsIn(s).includes('ISO 4762 M4x12-1'));
  const mixed = (name) => ({ ...changed((s, i) => { s.parts = (s.parts || []).filter((p) => !p.units.some((u) => short.includes(u))); if (i === last) s.parts.push({ units: short, from: [0, 0, 40], motion: 'slide' }); }), names: { ...plain.names, 'ISO 4762 M4x12': { name, kind: 'screw' } } });
  const names = async (name) => { const p = await open(write('mixed.json', mixed(name)), { size: [390, 430] }), { labels } = await see(p, last, 0.5); await close(p); return labels; };
  const same = await names('M4\u00d712'), long = await names('M4\u00d712 with the low head'), far = long.filter((l) => l.w > 120);
  ok('names beside a narrow picture: only the one that is too long comes nearer to the parts, the short ones stay where they are', same.length === 8 && far.length === 4 && far.every((l) => l.x - l.w / 2 >= 3) && long.every((l, k) => far.includes(l) || (l.x === same[k].x && l.y === same[k].y)), [same, long]);
}

// ------------------------------------------------------------------ line drawings
if (only.includes('line')) {
  const dark = write('dark.json', { ...structuredClone(plain), look: { theme: 'dark', parts: '#4f78a8' } });
  const page = await open(dark, { q: '&capture=1&pictures=line&ss=3' }), shaded = await open(dark);
  const grey = parseInt(LINE_ART.parts.slice(1, 3), 16), odd = [], blobs = [], news = [], empty = [];
  for (const i of all) for (const k of [0, 1]) {
    const p = pixelsOf(await see(page, i, k, true)), q = pixelsOf(await see(shaded, i, k, true));
    let colour = 0, white = 0, tone = 0, black = 0, blob = 0, fresh = 0;
    const at2 = (x, y) => p.d[(y * p.w + x) * 4];
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const o = (y * p.w + x) * 4, v = p.d[o];
      if (Math.abs(v - p.d[o + 1]) > 1 || Math.abs(v - p.d[o + 2]) > 1) colour++;
      if (v > 252) white++; else if (Math.abs(v - grey) < 3) tone++; else if (v < 60) black++;
      if (orange(q.d, o)) fresh++;
      if (v < 60 && x > 6 && y > 6 && x < p.w - 7 && y < p.h - 7 && [[-6, 0], [6, 0], [0, -6], [0, 6], [4, 4], [-4, -4], [4, -4], [-4, 4]].every(([a, b]) => at2(x + a, y + b) < 60)) blob++;
    }
    const size = p.w * p.h;
    if (colour) odd.push([i + 1, k, colour]);
    if (blob > 30) blobs.push([i + 1, k, blob]);
    if (black < size * 0.001 || white < size * 0.3) empty.push([i + 1, k, black, white]);
    // the grey is where the accent colour is in the other picture, apart from what the outlines and the path lines take of small parts
    if (unitsIn(plain.steps[i]).length && (fresh > size * 0.01 && !(tone > fresh * 0.35 && tone < fresh * 1.1))) news.push([i + 1, k, fresh, tone]);
  }
  ok('black, white and grey only, also in a dark manual with a colour of its own', odd.length === 0, odd);
  ok('white paper with black lines on it', empty.length === 0, empty);
  ok('no dark part becomes a black patch', blobs.length === 0, blobs);
  ok('what is new has one light grey tone, where it has the accent colour otherwise', news.length === 0, news);
  const a = (await see(page, 1, 0.5, true)).pic[2]; await see(page, 3, 1);
  ok('the same moment gives the same drawing', a === (await see(page, 1, 0.5, true)).pic[2]);
  if (shots) { await see(page, 1, 0); await page.screenshot({ path: path.join(shots, 'line.png') }); }
  await close(page, shaded);
  // a lens in it, a cable, and a print size
  const wires = ['#d0342c', '#111111'].map((colour, k) => ({ id: `wire-${k}`, name: 'Wire', d: 6, colour, on: unitsIn(plain.steps[0])[0], points: [[-60, -90 - 30 * k, 60], [0, -90 - 30 * k, 90], [60, -90 - 30 * k, 60]] }));
  const wired = write('wired.json', { ...changed((s, i) => { if (i === 1) { s.cables = wires.map((c) => c.id); s.closeup = false; } if (i === 2) s.camera = { ...s.camera, zoom: 0.42 }; if (i === 3) { s.camera = { ...s.camera, zoom: 0.42 }; } }), cables: wires });
  const big = await open(wired, { q: '&capture=1&pictures=line&ss=2', ctx: { deviceScaleFactor: 4 } });
  const info = await big.evaluate(() => window.__player.info().canvas);
  ok('for print it is drawn four times as large as it is shown', info.join() === '2560,1760', info);
  const lens = (await see(big, 3, 0)).lens, l = pixelsOf(await see(big, 3, 0, true));
  let inside = 0, dots = 0; if (lens) for (let y = Math.ceil((lens.y - lens.r) * 4); y < (lens.y + lens.r) * 4; y++) for (let x = Math.ceil((lens.x - lens.r) * 4); x < (lens.x + lens.r) * 4; x++) if (Math.hypot(x / 4 - lens.x, y / 4 - lens.y) < lens.r * 0.9) { const o = (y * l.w + x) * 4; if (l.d[o] < 60) inside++; if (Math.abs(l.d[o] - grey) < 3) dots++; }
  ok('the lens is a line drawing too', lens && inside > 500 && dots > 500, [lens, inside, dots]);
  // the same step with and without its cables: what they add is lines, and nothing of the grey that other new parts have
  const no = write('unwired.json', changed((s, i) => { if (i === 1) s.closeup = false; if (i === 2 || i === 3) s.camera = { ...s.camera, zoom: 0.42 }; })), bare = await open(no, { q: '&capture=1&pictures=line&ss=2', ctx: { deviceScaleFactor: 4 } });
  const b0 = pixelsOf(await see(bare, 1, 1, true)), b1 = pixelsOf(await see(big, 1, 1, true));
  const sum = (p) => { let fill = 0, line = 0; for (let o = 0; o < p.d.length; o += 4) { if (Math.abs(p.d[o] - grey) < 3) fill++; else if (p.d[o] < 60) line++; } return [fill, line]; }, [f0, l0] = sum(b0), [f1, l1] = sum(b1);
  ok('a cable is an outline, white inside', l1 > l0 + 2000 && f1 < f0 * 1.05, [f0, l0, f1, l1]);
  await close(big, bare);
}

// ------------------------------------------------------------------ the tools
if (only.includes('tools')) {
  const run = (...a) => new Promise((done) => { const c = spawn(process.execPath, a, { cwd: project }); let out = ''; c.stdout.on('data', (x) => { out += x; }); c.stderr.on('data', (x) => { out += x; }); c.on('close', (code) => done({ code, out })); });
  const few = structuredClone(plain);
  few.chapters = few.chapters.slice(0, 1); few.steps = few.steps.filter((s) => s.chapter === few.chapters[0].id);
  few.steps[1].turn = 'Lay it on its back.'; few.steps[1].closeup = true;
  write('few.json', few);
  // a bench chapter whose lenses would lie by themselves where the PDF and the video print a mark: under "shown in place", "Proposed" and "Proposal"
  const marked = structuredClone(plain), bench = 'turntable-head', far = (s, more = {}) => { s.camera = { ...s.camera, zoom: 0.42, ...more }; };
  marked.chapters = marked.chapters.filter((c) => c.id === bench); marked.steps = marked.steps.filter((s) => s.chapter === bench);
  const inPlace = marked.steps[1], screw = marked.steps[5];
  inPlace.closeup = true; far(inPlace, { zoom: 0.25 }); for (const p of inPlace.parts) { p.motion = 'appear'; p.from = [0, 0, 0]; }
  far(screw); write('marked.json', marked);
  far(screw, { dir: [0.5, 0.7, 0.6], fit: null }); write('marked-video.json', marked);
  const args = ['--data', scratch, '--steps', 'few.json'], out = at('out'), list = (d) => (fs.existsSync(d) ? fs.readdirSync(d) : []);
  const [cap, bad, line, shaded, wrong, marks, film] = await Promise.all([
    run('tools/capture.mjs', ...args, '--only', '2', '--t', 'start', '--size', '640x440', '--pictures', 'line', '--sheet', '--out', path.join(out, 'cap')),
    run('tools/capture.mjs', ...args, '--pictures', 'ink', '--out', path.join(out, 'bad')),
    run('tools/make_pdf.mjs', ...args, '--pictures', 'line', '--name', 'few', '--keep-html', '--out', path.join(out, 'pdf')),
    run('tools/make_pdf.mjs', ...args, '--name', 'few', '--out', path.join(out, 'pdf2')),
    run('tools/make_pdf.mjs', ...args, '--pictures', 'ink', '--out', path.join(out, 'bad')),
    run('tools/make_pdf.mjs', '--data', scratch, '--steps', 'marked.json', '--compact', '--keep-html', '--name', 'marked', '--out', path.join(out, 'marks')),
    run('tools/make_video.mjs', '--data', scratch, '--steps', 'marked-video.json', '--only', '2,6', '--draft', '--size', '640x360', '--fps', '5', '--cover', '0', '--card', '0', '--wps', '0', '--rest', '0.2', '--out', path.join(out, 'film')),
  ]);
  ok('capture --pictures line: the names of the files say so', cap.code === 0 && list(path.join(out, 'cap')).filter((f) => f.endsWith('.png')).length === 2 && list(path.join(out, 'cap')).filter((f) => f.endsWith('.png')).every((f) => f.endsWith('-line.png')), cap.code ? cap.out : list(path.join(out, 'cap')));
  ok('another kind of picture is refused, by capture and by make_pdf', bad.code !== 0 && /shaded/.test(bad.out) && wrong.code !== 0 && /shaded/.test(wrong.out), [bad.out, wrong.out]);
  ok('make_pdf --pictures line: few-line.pdf, with pictures of its own', line.code === 0 && list(path.join(out, 'pdf')).includes('few-line.pdf') && !list(path.join(out, 'pdf')).includes('few.pdf') && list(path.join(out, 'pdf', 'cache-line')).some((f) => f.startsWith('step_')) && !fs.existsSync(path.join(out, 'pdf', 'cache')), line.code ? line.out : list(path.join(out, 'pdf')));
  ok('without it the PDF keeps its name', shaded.code === 0 && list(path.join(out, 'pdf2')).includes('few.pdf') && list(path.join(out, 'pdf2', 'cache')).length > 0, shaded.code ? shaded.out : list(path.join(out, 'pdf2')));
  const html = fs.readFileSync(path.join(out, 'pdf', 'few-line.html'), 'utf8'), json = JSON.parse(fs.readFileSync(path.join(out, 'pdf', 'few-line.json'), 'utf8'));
  ok('the report of the PDF says which pictures it has', json.line === true || (json.options && json.options.line === true), Object.keys(json));
  ok('and the step on paper says that it is turned over, with the small drawing', html.split('<p class="turn">').length === 2 && html.includes(`${TURN_ICON}<span>Lay it on its back.</span>`));
  // the lens lies beside what is printed over the picture: measured on the page, in pixels of the picture
  const sheet = await (await browsers[0].newContext()).newPage(), gapTo = ([x, y, r], b) => Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3])) - r;
  const told = (dir, file) => { try { return JSON.parse(fs.readFileSync(path.join(out, dir, file), 'utf8')).steps; } catch { return []; } };
  const pdfSteps = told('marks', 'marked-compact.json').filter((s) => s.closeup), filmSteps = told('film', 'manual.timeline.json').filter((s) => s.closeup);
  let printed = [];
  if (marks.code === 0) {
    await sheet.goto(pathToFileURL(path.join(out, 'marks', 'marked-compact.html')).href);
    printed = await sheet.evaluate((ids) => ids.map((id) => { const pic = document.querySelector(`[data-step="${id}"] .pic`), p = pic.getBoundingClientRect(), k = 560 / p.width; return [...pic.querySelectorAll('.cap, .mark')].map((e) => { const b = e.getBoundingClientRect(); return [b.left - p.left, b.top - p.top, b.right - p.left, b.bottom - p.top].map((v) => v * k); }); }), pdfSteps.map((s) => s.id));
  }
  await sheet.context().close();
  const gaps = pdfSteps.map((s, k) => printed[k] && printed[k].map((b) => Math.round(gapTo(s.closeup, b))));
  ok('on paper the lens keeps clear of the marks that are printed over the picture', marks.code === 0 && gaps.length === 2 && gaps[0].length === 2 && gaps[1].length === 1 && gaps.flat().every((g) => g > 0), marks.code ? marks.out : [pdfSteps.map((s) => s.closeup), gaps]);
  const u = 360 / 1080, badge = [26 * u, 24 * u, (26 + 390) * u, (24 + 52) * u];      // .tag in make_video.mjs
  ok('in the video too', film.code === 0 && filmSteps.length === 2 && filmSteps.every((s) => gapTo(s.closeup, badge) > 0), film.code ? film.out : filmSteps.map((s) => s.closeup));
  if (shots) for (const f of ['few-line.pdf']) fs.copyFileSync(path.join(out, 'pdf', f), path.join(shots, f));
}
if (inPage) ok('no errors in the page', errors.length === 0, errors.slice(0, 3).join(' | '));

for (const b of browsers) await b.close();
for (const s of servers) s.close();
console.log(`\n${count - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
