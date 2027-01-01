// Make the printable assembly manual: a PDF a person can print and build from.
//
//   node tools/make_pdf.mjs --data <dir> [options]
//     --data <dir>       data folder with model/ and the steps file                       (required)
//     --steps <file>     steps file inside the data folder                                (default steps.json)
//     --out <dir>        output folder                                                    (default <data>/out/pdf)
//     --paper <name>     A4 or Letter                                                     (default A4)
//     --chapter <id>     only one chapter: a short piece
//     --only <list>      only these steps: ids, numbers from 1, ranges, e.g. "base-020,5,8-12"
//     --title <text>     the manual's title                     (default: "title" of the steps file, else from the model's name)
//     --name <text>      base name of the files written                                   (default manual)
//     --final            print no "proposal" marks and no open doubts, whatever the steps file says
//     --compact          a second layout: small steps in two columns, without the step texts
//     --per-chapter      also write one PDF per chapter (same pages, same page numbers)
//     --fresh            capture every picture again instead of using the cache
//     --keep-html        keep the HTML the PDF was printed from (<out>/<name>.html)
//
// What it writes into <out>:
//     <name>[-piece][-letter][-compact][-final].pdf    the manual
//     <same>.json                                      what was made: pages, where every step is, counts, warnings
//     <same>-chNN-<chapter>.pdf                        with --per-chapter
//     cache/                                           the pictures, each named by a hash of what it shows. A second run
//                                                      with the same steps file captures nothing. Pictures of another
//                                                      model or player build are removed, others after 30 days unused.
//
// The pages, in this order: cover, contents, what you need (tools, every part with its count), then per chapter an
// opening (what the finished chapter looks like, its parts and tools) and its steps, then a checklist of the screws.
// A step is a block that is never cut by a page break. Its picture is the player's own picture of the step at the
// moment the arriving parts wait at their start, path lines drawn (capture's "start"); a step whose parts do not
// travel (a belt that is laid in, the first part on the bench) shows them seated instead. Steps that place something
// other than screws also get a small picture of the result. A step without parts (an action: calibrate, check) prints
// its text beside the picture of what is there at that step, with the names of what it shows; no parts list.
//
// While steps are only "proposed" the manual says so: on the cover, in every footer, on each such step, and it prints
// the serious doubts (BLOCKED, CANNOT REACH, CLOSED IN, NOT HELD) with the step. A manual whose steps are all approved,
// or --final, prints none of that.
//
// The pictures are made for paper: white background, the parts already there a little paler, the arriving parts a
// deeper orange, so that they are still darker than their surroundings on a grey printer (see TONE below).
//
// Nothing here knows a particular machine. The plan is read with the player's own code (player/src/plan.js), the
// pictures come from the player itself (player/dist behind player/serve.mjs, headless Chromium).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { launch, pictureData } from './browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const T0 = Date.now();
const secs = () => ((Date.now() - T0) / 1000).toFixed(1);
const say = (m) => console.log(`[${secs().padStart(6)} s] ${m}`);
function die(msg) { console.error('make_pdf: ' + msg); process.exit(1); }

// ------------------------------------------------------------------ what a picture is
const CAPTURE_VERSION = 4;                           // raise to throw away every cached picture
const SS = 2;                                        // supersampling of the player
const DSF = 2;                                       // device pixel ratio: lines and labels twice as strong as on a screen of that size
const STEP_VIEW = { width: 560, height: 389 };       // CSS pixels: the picture has DSF times as many
const COVER_VIEW = { width: 760, height: 700 };
const CHAPTER_VIEW = { width: 430, height: 330 };
const SET_DIR_WORLD = [1, 0.62, 0.9];                // the player's own view for a group of parts (world axes, Y up)
const STAGE_BG = [238, 240, 242];                    // the player's background, turned into paper white
const ACCENT = 0xff7a1a;                             // the player's colour of arriving parts
// Print tone. Arriving parts are recognised by their hue (the accent colour in any shade) and made deeper; everything
// else is made paler unless it is dark (ink lines and black parts stay). In grey the arriving parts then stay clearly
// darker than a light or mid-toned machine.
const TONE = { pale: 0.22, paleFrom: 70, paleFull: 150, deep: [0.93, 0.74, 0.6], near: 0.13, far: 0.22 };
const SMALL_KINDS = new Set(['fastener', 'insert']); // a step that only brings these gets no picture of the result
const PAPERS = { a4: { name: 'A4', w: 210, h: 297, picW: 118 }, letter: { name: 'Letter', w: 215.9, h: 279.4, picW: 112 } };
const MARGIN = { x: 14, top: 17, bottom: 15 };       // mm

// ------------------------------------------------------------------ options
const VALUE = ['data', 'steps', 'out', 'paper', 'chapter', 'only', 'title', 'name'];
const FLAG = ['final', 'per-chapter', 'compact', 'fresh', 'keep-html', 'headed', 'help', 'h'];
const o = {};
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const n = a.startsWith('--') ? a.slice(2) : null;
    if (n && FLAG.includes(n)) o[n] = true;
    else if (n && VALUE.includes(n)) { if (i + 1 >= argv.length) die(`--${n} wants a value`); o[n] = argv[++i]; }
    else die(`unknown option "${a}". Options: ${VALUE.map((v) => '--' + v + ' <...>').join(', ')}, ${FLAG.slice(0, 5).map((v) => '--' + v).join(', ')}, --help`);
  }
}
if (o.help || o.h) {
  const top = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/); console.log(top.slice(0, top.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(0);
}
if (!o.data) die('say which manual: --data <folder with model/ and steps.json>, for example --data work/turntable');
const data = path.resolve(o.data);
if (!fs.existsSync(data) || !fs.statSync(data).isDirectory()) die(`the data folder ${data} does not exist`);
const stepsFile = o.steps || 'steps.json';
const stepsPath = path.resolve(data, stepsFile);
if (!stepsPath.startsWith(data + path.sep)) die(`--steps must name a file inside the data folder, got "${stepsFile}"`);
if (!fs.existsSync(stepsPath)) die(`no steps file ${stepsPath}`);
const paper = PAPERS[String(o.paper || 'a4').toLowerCase()];
if (!paper) die(`--paper: "${o.paper}" is not A4 or Letter`);
const outDir = path.resolve(o.out || path.join(data, 'out', 'pdf'));
const cacheDir = path.join(outDir, 'cache');
const FINAL = !!o.final, COMPACT = !!o.compact;

// ------------------------------------------------------------------ the steps file, the model, the plan
const { buildPlan, evaluate, makeState, partsList, chapterNeeds, outMoment, seriousFlags, optionalOf, linksOf, cableUnits, coverView } = await import(pathToFileURL(path.join(project, 'player', 'src', 'plan.js')).href);
const { partName, kindName, toolName, subAssembly } = await import(pathToFileURL(path.join(project, 'player', 'src', 'names.js')).href);

function readJson(file, what) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { die(`cannot read ${what} ${file}: ${e.message}`); }
  try { return { json: JSON.parse(text), text }; } catch (e) { die(`${what} ${file} is not valid JSON: ${e.message}`); }
  return null;
}
const stepsRead = readJson(stepsPath, 'the steps file');
const doc = stepsRead.json;
if (!doc || !Array.isArray(doc.steps) || !doc.steps.length) die(`the steps file ${stepsPath} has no steps`);
const glbPath = path.resolve(path.dirname(stepsPath), doc.model || 'model/model.glb');
const partsPath = path.join(path.dirname(glbPath), 'parts.json');
if (!fs.existsSync(glbPath)) die(`the steps file names the model ${glbPath}, which does not exist`);
if (!fs.existsSync(partsPath)) die(`no parts.json beside the model: ${partsPath}`);
const parts = readJson(partsPath, 'the parts file').json;
if (!Array.isArray(parts.units) || !parts.units.length) die(`${partsPath} lists no units`);
const units = parts.units.map((u, index) => {
  if (!u || typeof u.id !== 'string' || !Array.isArray(u.box) || !Array.isArray(u.centre)) die(`${partsPath}: unit ${index + 1} has no id, box or centre`);
  return { index, id: u.id, file: u.file || u.id, kind: u.kind || 'part', box: u.box, centre: u.centre, info: u };
});
units.push(...cableUnits(doc, units.length));                  // the page draws the cables too: both count the same rows
const plan = buildPlan(doc, units, parts.mates || []);
{
  const bad = plan.problems.filter((p) => p.level === 'error');
  if (bad.length) die('the steps file has errors:\n  ' + bad.map((p) => (p.step ? p.step + ': ' : '') + p.text).join('\n  '));
}
const warnings = plan.problems.filter((p) => p.level !== 'error').map((p) => 'steps file: ' + (p.step ? p.step + ': ' : '') + p.text);
const N = plan.steps.length;
const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

function chooseSteps() {
  let list = plan.steps.map((s) => s.index);
  if (o.chapter) {
    if (!plan.chapters.has(o.chapter)) die(`--chapter: there is no chapter "${o.chapter}". Chapters: ${[...plan.chapters.keys()].join(', ')}`);
    list = list.filter((i) => plan.steps[i].src.chapter === o.chapter);
    if (!list.length) die(`--chapter: chapter "${o.chapter}" has no steps`);
  }
  if (!o.only) return list;
  const picked = new Set();
  for (const tok of o.only.split(',').map((s) => s.trim()).filter(Boolean)) {
    const byId = plan.steps.findIndex((s) => s.src.id === tok);
    const range = /^(\d+)(?:-(\d+))?$/.exec(tok);
    if (byId >= 0) picked.add(byId);
    else if (range) { const a = +range[1], b = +(range[2] || range[1]); for (let k = a; k <= b; k++) { if (k < 1 || k > N) die(`--only: there is no step ${k} (1..${N})`); picked.add(k - 1); } }
    else die(`--only: no step "${tok}"`);
  }
  list = list.filter((i) => picked.has(i));
  if (!list.length) die('--only and --chapter together leave no step');
  return list;
}
const chosen = chooseSteps();
const PIECE = chosen.length < N;
const chapterOrder = [...new Set(plan.steps.map((s) => s.src.chapter))];
const chapterTitle = (id) => { const c = plan.chapters.get(id); return (c && c.title) || id || ''; };
const chapterNo = (id) => chapterOrder.indexOf(id) + 1;

// ------------------------------------------------------------------ names
function shownAs(file, kind) {
  const hit = doc.names && own(doc.names, file) ? doc.names[file] : null;
  return {
    name: hit && typeof hit.name === 'string' && hit.name ? hit.name : partName(file),
    kind: hit && typeof hit.kind === 'string' ? hit.kind : kindName(kind),
  };
}
// Two CAD files shown under one name and kind (two kinds of screw of one size): such a part is listed with its file name too.
const sameName = (() => {
  const files = new Map();
  for (const u of units) { const g = shownAs(u.file, u.kind); const k = g.name + '|' + g.kind; if (!files.has(k)) files.set(k, new Set()); files.get(k).add(u.file); }
  return new Set([...files].filter(([, v]) => v.size > 1).map(([k]) => k));
})();
function shownRow(file, kind) {
  const g = shownAs(file, kind);
  if (sameName.has(g.name + '|' + g.kind)) g.kind = (g.kind ? g.kind + ' \u00b7 ' : '') + 'CAD file ' + String(file).replace(/\.(stp|step|igs|iges|x_t|x_b|sat|sldprt|sldasm)$/i, '').replace(/\^.*$/, '');
  return g;
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** A row for a finished sub-assembly a step mounts as one piece, named as the player names it (player/src/names.js). */
function subRow(row, thumb) {
  const sub = subAssembly(plan.chapters.get(row.chapter) || null, chapterNo(row.chapter), row.units.length);
  return { sub: true, thumb, count: 1, units: row.units, chapter: row.chapter, name: sub.name, kind: sub.kind, line: sub.line, phrase: sub.phrase, origin: sub.origin, named: sub.named, parts: sub.parts };
}
const toolLabel = (t) => cap(toolName(t));
const GROUPS = [
  { key: 'part', title: 'Structural and other parts' },
  { key: 'bearing', title: 'Bearings' },
  { key: 'motor', title: 'Motors and gearboxes' },
  { key: 'board', title: 'Circuit boards' },
  { key: 'drive', title: 'Belts and pulleys' },
  { key: 'insert', title: 'Inserts' },
  { key: 'screw', title: 'Screws, by size' },
  { key: 'sub', title: 'Sub-assemblies built before these steps' },
];
const KIND_GROUP = { part: 'part', coupler: 'part', bearing: 'bearing', motor: 'motor', pcb: 'board', 'circuit board': 'board', belt: 'drive', pulley: 'drive', insert: 'insert', 'heat-set insert': 'insert', fastener: 'screw', screw: 'screw' };
const NAME_WORDS = [['pulley', 'drive'], ['belt', 'drive'], ['bearing', 'bearing'], ['gearbox', 'motor'], ['motor', 'motor'], ['pcb', 'board'], ['board', 'board'], ['insert', 'insert'], ['screw', 'screw']];
/** The group of the parts list a part belongs to: from the kind the steps file shows for it, else the model's kind. */
function groupOf(file, unitKind) {
  const hit = doc.names && own(doc.names, file) ? doc.names[file] : null;
  if (hit && typeof hit.kind === 'string' && hit.kind && KIND_GROUP[hit.kind.toLowerCase()]) return KIND_GROUP[hit.kind.toLowerCase()];
  if (hit && hit.kind === '' && typeof hit.name === 'string') {
    // The steps file shows no kind beside the name: the name says it already, or it is a plain part. If the model's
    // kind is not in the name, whoever wrote the steps did not believe the model's kind: read the kind from the name.
    const last = kindName(unitKind).split(' ').pop();
    const name = hit.name.toLowerCase();
    if (last && !name.includes(last)) { const w = NAME_WORDS.find(([word]) => name.includes(word)); return w ? w[1] : 'part'; }
  }
  return KIND_GROUP[unitKind] || 'part';
}
/** [thread, length] of a screw from its shown name or file name, for sorting; [Infinity, Infinity] when it says neither. */
function screwSize(name, file) {
  const num = (s) => parseFloat(String(s).replace(',', '.'));
  let m = /M\s*(\d+(?:[.,]\d+)?)\s*[x\u00d7]\s*(\d+(?:[.,]\d+)?)/i.exec(name);
  if (m) return [num(m[1]), num(m[2])];
  m = /M(\d+(?:[._]\d)?)_(\d+)mm/i.exec(file);
  if (m) return [num(m[1].replace('_', '.')), num(m[2])];
  return [Infinity, Infinity];
}

// ------------------------------------------------------------------ what is printed
const sha = (x) => crypto.createHash('sha1').update(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)).digest('hex');
const fileSig = (f) => { const st = fs.statSync(f); return `${path.basename(f)}:${st.size}:${Math.round(st.mtimeMs)}`; };
const playerJs = path.join(project, 'player', 'dist', 'player.js');
{
  const why = buildPlayer((m) => console.error('make_pdf: ' + m));
  if (why) die(why);
}
const baseSig = () => sha([CAPTURE_VERSION, SS, DSF, TONE, STAGE_BG, fileSig(glbPath), fileSig(partsPath), sha(fs.readFileSync(playerJs)), doc.cables || []]);
let SIG = baseSig();

const idsOf = (list) => list.map((ui) => units[ui].id);
const probe = makeState(units.length);
const pictures = new Map();                           // file name -> job
function want(job) { if (!pictures.has(job.file)) pictures.set(job.file, job); return job.file; }

/** The picture of step i at "start", at "end" or at "out" (what it takes out, at the end of its way): named by everything it depends on. */
function stepPicture(i, t, half) {
  const s = plan.steps[i];
  const key = sha([SIG, 'step', t, half ? 'half' : 'full', STEP_VIEW, s.src.camera || null, idsOf(s.home).sort(),
    s.entries.map((e) => [idsOf(e.units), e.from, e.motion, e.spin, e.relisted, !!e.fromStart, ...(e.via.length ? [e.via] : []), ...(e.beats ? [e.beats] : []), ...(e.out ? ['out'] : [])]), s.labels.map((l) => [idsOf(l.units), l.text]), s.names.map((g) => [g.chapter, g.text])]).slice(0, 20);
  return want({ kind: 'step', file: `${half ? 'result' : 'step'}_${key}.png`, i, t, half });
}
/** dir: the side it is seen from, in CAD axes, when not the player's usual one (the finished machine, when the manual says its side: cover.view). */
function setPicture(unitIdx, view, what, dir = null) {
  const ids = idsOf(unitIdx).sort();
  const key = sha([SIG, 'set', view, SET_DIR_WORLD, ids, ...(dir ? [dir] : [])]).slice(0, 20);
  return want({ kind: 'set', file: `set_${key}.png`, ids, view, what, ...(dir ? { dir } : {}) });
}
function thumbPicture(i, pos, row) {
  const key = sha([SIG, 'thumb', row.sub ? idsOf(row.units).sort() : [row.file, (units[row.units[0]].info && units[row.units[0]].info.config) || '']]).slice(0, 20);
  return want({ kind: 'thumb', file: `part_${key}.png`, i, pos, title: row.sub ? null : row.file });
}

function describe() {
  pictures.clear();
  const inPiece = new Set(chosen);
  const steps = chosen.map((i) => {
    const s = plan.steps[i];
    const src = s.src;
    const approved = src.status === 'approved';
    evaluate(plan, i, s.timing.camEnd, probe);
    const travels = probe.moving > 0;                          // something waits at its start offset: the "start" picture shows what to do
    const moment = travels ? 'start' : outMoment(plan, i) !== null ? 'out' : 'end';      // nothing comes in, something is taken out: that is what to do
    const rows = partsList(plan, i).map((row, pos) => {
      const thumb = thumbPicture(i, pos, row);
      if (row.sub) return subRow(row, thumb);
      const g = shownRow(row.file, row.kind);
      if (row.out) return { sub: false, out: true, thumb, count: row.units.length, units: row.units, file: row.file, unitKind: row.kind, name: g.name, kind: [g.kind, 'taken out'].filter(Boolean).join(', '), key: row.key };
      return { sub: false, thumb, count: row.units.length, units: row.units, file: row.file, unitKind: row.kind, name: g.name, kind: g.kind, key: row.key };
    });
    const bigPart = s.entries.some((e) => e.motion === 'slide' && e.units.some((ui) => !SMALL_KINDS.has(units[ui].kind)));
    const nothing = !s.home.length && !s.own.length;           // an action with nothing on the bench: no picture, not an empty one
    return {
      i, n: i + 1, id: 's' + (i + 1), src, chapter: src.chapter, rows, action: !s.own.length,
      optional: optionalOf(plan.chapters.get(src.chapter)),      // null, or the condition of an optional chapter
      main: nothing ? null : stepPicture(i, moment, false), mainT: moment,
      result: !COMPACT && travels && bigPart ? stepPicture(i, 'end', true) : null,     // the compact layout has no room for it
      proposed: !FINAL && !approved,
      doubts: FINAL || approved ? [] : seriousFlags(src),
      tools: (src.tools || []).slice(), notes: (src.notes || []).filter((n) => n && n.text), photos: (src.pictures || []).filter((p) => p && p.file), links: linksOf(src),
    };
  });
  const broughtIn = new Set();                                 // chapters whose finished work a later step mounts as one piece
  plan.steps.forEach((s, i) => { for (const row of partsList(plan, i)) if (row.sub) broughtIn.add(row.chapter); });
  const chapters = [...new Set(steps.map((s) => s.chapter))].map((id) => {
    const need = chapterNeeds(plan, id);
    const end = plan.steps[need.last];
    const rows = [];
    const seen = new Map();
    plan.steps.forEach((s, i) => {
      if (s.src.chapter !== id) return;
      partsList(plan, i).forEach((row, pos) => {
        if (row.out) return;                                   // taken out again: nothing the chapter needs
        if (row.sub) { rows.push(subRow(row, thumbPicture(i, pos, row))); return; }
        const have = seen.get(row.key);
        if (have) { have.count += row.units.length; return; }
        const g = shownRow(row.file, row.kind);
        const r = { sub: false, thumb: thumbPicture(i, pos, row), count: row.units.length, file: row.file, unitKind: row.kind, name: g.name, kind: g.kind };
        seen.set(row.key, r);
        rows.push(r);
      });
    });
    const mine = steps.filter((s) => s.chapter === id);
    return {
      id, anchor: 'c' + chapterNo(id), no: chapterNo(id), title: chapterTitle(id), steps: mine, allSteps: need.steps, first: need.first, last: need.last,
      optional: optionalOf(plan.chapters.get(id)),
      rows, tools: need.tools, picture: end.home.length + end.own.length ? setPicture([...end.home, ...end.own.filter((ui) => !end.taken.includes(ui))], CHAPTER_VIEW, 'chapter ' + id) : null,
      bench: need.units.length > 0 && (!((plan.chapters.get(id) || {}).context || []).length || broughtIn.has(id)),     // a chapter of actions builds nothing
    };
  });

  // what you need for these steps: every part they place for the first time, and the sub-assemblies they take from elsewhere
  const need = new Map();
  let placed = 0;
  for (const st of steps) for (const row of st.rows) {
    if (row.out) continue;                                       // taken out again: counted where it went in
    if (row.sub) {
      if (row.units.every((ui) => inPiece.has(plan.firstStep[ui]))) continue;       // built by these steps
      const k = 'sub:' + idsOf(row.units).sort().join('|');
      if (!need.has(k)) need.set(k, { group: 'sub', thumb: row.thumb, count: 1, name: row.name, kind: row.kind, first: st.n });
      continue;
    }
    placed += row.count;
    const have = need.get(row.key);
    if (have) { have.count += row.count; have.steps.push([st.n, row.count]); continue; }
    need.set(row.key, { group: groupOf(row.file, row.unitKind), thumb: row.thumb, count: row.count, name: row.name, kind: row.kind, file: row.file, first: st.n, steps: [[st.n, row.count]] });
  }
  // parts that only optional chapters use: the list of what you need says how many of each are for them
  const optStep = new Set(steps.filter((s) => s.optional !== null).map((s) => s.n));
  let optionalParts = 0;
  for (const r of need.values()) if (r.steps) { r.optional = r.steps.reduce((n, [sn, k]) => n + (optStep.has(sn) ? k : 0), 0); optionalParts += r.optional; }
  const groups = GROUPS.map((g) => {
    const rows = [...need.values()].filter((r) => r.group === g.key);
    if (g.key === 'screw') rows.sort((a, b) => { const x = screwSize(a.name, a.file), y = screwSize(b.name, b.file); return x[0] - y[0] || x[1] - y[1] || a.name.localeCompare(b.name); });
    return { ...g, rows, count: rows.reduce((n, r) => n + r.count, 0) };
  }).filter((g) => g.rows.length);
  const tools = new Map();
  for (const st of steps) for (const t of st.tools) tools.set(t, (tools.get(t) || 0) + 1);
  const everything = units.filter((u) => plan.firstStep[u.index] >= 0 && !plan.replaced.has(u.index)).map((u) => u.index);      // the finished machine, as the web page's cover shows it
  return {
    steps, chapters, groups, placed, optionalParts, tools: [...tools].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    cover: setPicture(everything.length ? everything : units.map((u) => u.index), COVER_VIEW, 'the finished machine', coverView(doc)),
    proposed: steps.filter((s) => s.proposed).length, doubts: steps.filter((s) => s.doubts.length).length,
  };
}
let M = describe();

// ------------------------------------------------------------------ the pictures: cache, then the player
fs.mkdirSync(cacheDir, { recursive: true });

/** In the page: draw step `index` at time t, turn the picture into its print form, return it as PNG data. */
function pageShot([index, t, T, half]) {
  const r = window.__player.seek(index, t);
  const gl = document.querySelector('#gl');
  const w = gl.width, h = gl.height;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(gl, 0, 0);
  const im = ctx.getImageData(0, 0, w, h);
  const d = im.data;
  const lin = new Float32Array(256);
  for (let k = 0; k < 256; k++) { const c = k / 255; lin[k] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  const [br, bg, bb] = T.bg;
  const [ar, ag] = T.chroma;
  let drawn = 0, accent = 0;
  for (let k = 0; k < d.length; k += 4) {
    const R = d[k], G = d[k + 1], B = d[k + 2];
    if (Math.abs(R - br) + Math.abs(G - bg) + Math.abs(B - bb) > 12) drawn++;
    // how much of this pixel is an arriving part: the accent's hue, in any shade
    let wa = 0;
    const sum = lin[R] + lin[G] + lin[B];
    if (sum > 0.03) {
      const dr = lin[R] / sum - ar, dg = lin[G] / sum - ag;
      const dist = Math.sqrt(dr * dr + dg * dg);
      wa = dist <= T.near ? 1 : dist >= T.far ? 0 : (T.far - dist) / (T.far - T.near);
    }
    if (wa > 0.5) accent++;
    // the stage's grey becomes paper white
    const r1 = Math.min(255, R * 255 / br), g1 = Math.min(255, G * 255 / bg), b1 = Math.min(255, B * 255 / bb);
    // what is there already: paler, unless it is dark
    const lum = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;
    const kp = T.pale * (lum <= T.paleFrom ? 0 : lum >= T.paleFull ? 1 : (lum - T.paleFrom) / (T.paleFull - T.paleFrom));
    const cr = r1 + (255 - r1) * kp, cg = g1 + (255 - g1) * kp, cb = b1 + (255 - b1) * kp;
    d[k] = cr + (r1 * T.deep[0] - cr) * wa;
    d[k + 1] = cg + (g1 * T.deep[1] - cg) * wa;
    d[k + 2] = cb + (b1 * T.deep[2] - cb) * wa;
  }
  ctx.putImageData(im, 0, 0);
  let out = cv;
  if (half) {
    out = document.createElement('canvas');
    out.width = Math.round(w / 2); out.height = Math.round(h / 2);
    const c2 = out.getContext('2d');
    c2.imageSmoothingEnabled = true; c2.imageSmoothingQuality = 'high';
    c2.drawImage(cv, 0, 0, out.width, out.height);
  }
  return { visible: r.visible, moving: r.moving, ghosts: (r.ghosts || []).length, w: out.width, h: out.height, drawn: drawn / (w * h), accent: accent / (w * h), url: out.toDataURL('image/png') };
}

const linear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const accentLin = [(ACCENT >> 16) & 255, (ACCENT >> 8) & 255, ACCENT & 255].map(linear);
const TONE_ARG = { ...TONE, bg: STAGE_BG, chroma: [accentLin[0] / (accentLin[0] + accentLin[1] + accentLin[2]), accentLin[1] / (accentLin[0] + accentLin[1] + accentLin[2])] };

/** The direction the player looks from at a group of parts, in CAD axes. */
function setDir() {
  const m = parts.rootMatrix;
  if (Array.isArray(m) && m.length === 16) {
    const rows = [0, 1, 2].map((r) => { const v = [m[r * 4], m[r * 4 + 1], m[r * 4 + 2]]; const l = Math.hypot(...v) || 1; return v.map((x) => x / l); });
    const d = [0, 1, 2].map((k) => SET_DIR_WORLD[0] * rows[0][k] + SET_DIR_WORLD[1] * rows[1][k] + SET_DIR_WORLD[2] * rows[2][k]);
    const l = Math.hypot(...d);
    if (l > 1e-6) return d.map((x) => +(x / l).toFixed(5));
  }
  return [0.62, 0.48, 0.62];
}

const stats = { captured: 0, cached: 0 };
// what the capture saw in each picture (size, share of arriving parts, units drawn see-through), kept beside the pictures
const indexPath = path.join(cacheDir, 'index.json');
let meta = {};
try { meta = JSON.parse(fs.readFileSync(indexPath, 'utf8')); } catch { meta = {}; }

async function capturePictures(browser, url) {
  const now = new Date();
  const todo = [];
  for (const job of pictures.values()) {
    const f = path.join(cacheDir, job.file);
    if (!o.fresh && fs.existsSync(f) && fs.statSync(f).size > 0 && (job.kind === 'thumb' || meta[job.file])) { stats.cached++; try { fs.utimesSync(f, now, now); } catch { /* read-only cache: fine */ } } else todo.push(job);
  }
  say(`pictures: ${pictures.size} needed, ${stats.cached} in the cache, ${todo.length} to capture`);
  const writeIndex = () => { for (const f of pictures.keys()) if (meta[f] || fs.existsSync(path.join(cacheDir, f))) meta[f] = { ...(meta[f] || {}), sig: SIG }; fs.writeFileSync(indexPath, JSON.stringify(meta)); };
  if (!todo.length) { writeIndex(); return; }
  const errors = [];
  const check = () => { if (errors.length) throw new Error('the player reported errors:\n  ' + errors.join('\n  ')); };
  async function openPage(viewport, query, scale, route) {
    let lastErr = null;
    for (let attempt = 1; attempt <= 6; attempt++) {     // the player may be in the middle of a rebuild: wait and try again
      const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale });
      const page = await ctx.newPage();
      const mine = [];
      page.on('console', (m) => { if (m.type() === 'error') mine.push('console: ' + m.text()); });
      page.on('pageerror', (e) => mine.push('page error: ' + (e.stack || e)));
      page.on('response', (r) => { if (r.status() >= 400) mine.push(`HTTP ${r.status()}: ${r.url()}`); });
      try {
        if (route) await page.route(route.match, (rt) => rt.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: { 'x-mtime': '0', 'cache-control': 'no-store' }, body: route.body }));
        await page.goto(`${url}/?${query}`);
        await page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 60000 });
        const err = await page.evaluate(() => window.__player.error);
        if (err) throw new Error('the player did not start: ' + err);
        const bad = mine.filter((m) => !/steps file:/.test(m));      // warnings of the steps file are ours to report, not errors
        if (bad.length) throw new Error(bad.join('; '));
        page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
        page.on('pageerror', (e) => errors.push('page error: ' + (e.stack || e)));
        return { ctx, page };
      } catch (e) {
        lastErr = e;
        await ctx.close();
        if (attempt < 6) { say(`the player did not open (${String(e.message || e).split('\n')[0]}); trying again in 4 s`); await new Promise((r) => setTimeout(r, 4000)); }
      }
    }
    throw new Error('the player could not be opened: ' + String(lastErr && lastErr.message || lastErr));
  }
  const save = (job, r) => {
    fs.writeFileSync(path.join(cacheDir, job.file), Buffer.from(r.url.split(',')[1], 'base64'));
    meta[job.file] = job.kind === 'thumb' ? {} : { w: r.w, h: r.h, accent: +r.accent.toFixed(5), ghosts: r.ghosts };
    stats.captured++;
  };
  const tick = (done, all, what) => { if (done === all || done % 25 === 0) say(`  ${what}: ${done} of ${all}`); };
  const stepsQuery = `steps=data/${stepsFile.split(/[\\/]/).map(encodeURIComponent).join('/')}&capture=1`;

  // 1. the steps
  const stepJobs = todo.filter((j) => j.kind === 'step');
  if (stepJobs.length) {
    const { ctx, page } = await openPage(STEP_VIEW, `${stepsQuery}&ss=${SS}`, DSF);
    const info = await page.evaluate(() => window.__player.info());
    const inFile = units.filter((u) => !u.cable).length;                 // cables are drawn, not in the model
    if (info.units !== inFile) warnings.push(`the model has ${info.units} units, parts.json lists ${inFile}`);
    if (/swiftshader|software|llvmpipe|basic render/i.test(info.gpu)) warnings.push('WebGL ran in software: ' + info.gpu);
    const all = await page.evaluate(() => window.__player.steps());
    if (all.length !== N) throw new Error(`the player reads ${all.length} steps from the steps file, this tool ${N}`);
    let done = 0;
    for (const job of stepJobs) {
      const s = all[job.i];
      const r = await page.evaluate(pageShot, [job.i, job.t === 'start' ? s.camEnd : job.t === 'out' ? outMoment(plan, job.i) : 1, TONE_ARG, job.half]);
      check();
      if (r.visible > 0 && !(r.drawn > 0.0005)) throw new Error(`step ${s.id} at ${job.t}: ${r.visible} units are visible but the picture is empty`);
      save(job, r);
      tick(++done, stepJobs.length, 'step pictures');
    }
    await ctx.close();
  }

  // 2. groups of parts as they are when finished (cover, chapters): a steps file made for the purpose, one empty step per picture
  const setJobs = todo.filter((j) => j.kind === 'set');
  if (setJobs.length) {
    const dir = setDir();
    const sets = { version: 1, model: doc.model || 'model/model.glb', chapters: [], steps: [], cables: [] };
    setJobs.forEach((job, k) => {
      const laid = (doc.cables || []).filter((c) => job.ids.includes('cable:' + c.id)).map((c) => ({ ...Object.fromEntries(['pair', 'twist', 'plug at start', 'plug at end', 'plug colour', 'side at start', 'side at end'].filter((f) => f in c).map((f) => [f, c[f]])), id: `${k}/${c.id}`, name: c.name, d: c.d, colour: c.colour, on: c.on, points: c.points }));
      const parts = job.ids.filter((id) => !id.startsWith('cable:'));
      sets.cables.push(...laid);
      sets.chapters.push({ id: `a${k}`, title: '', context: [] }, { id: `b${k}`, title: '', context: [`a${k}`] });
      sets.steps.push({ id: `a${k}`, chapter: `a${k}`, title: '', text: '', parts: parts.length ? [{ units: parts, from: [0, 0, 0], motion: 'appear', spin: false }] : [], ...(laid.length ? { cables: laid.map((c) => c.id) } : {}), camera: { dir: job.dir || dir, fit: null }, status: 'approved', flags: [] });
      sets.steps.push({ id: `b${k}`, chapter: `b${k}`, title: '', text: '', parts: [], camera: { dir: job.dir || dir, fit: null }, status: 'approved', flags: [] });
    });
    const name = '__print_sets.json';
    const rel = [...stepsFile.split(/[\\/]/).slice(0, -1), name].map(encodeURIComponent).join('/');
    const { ctx, page } = await openPage(setJobs[0].view, `steps=data/${rel}&capture=1&ss=${SS}`, DSF, { match: (u) => u.pathname.endsWith('/' + name), body: JSON.stringify(sets) });
    let done = 0, view = setJobs[0].view;
    for (const [k, job] of setJobs.entries()) {
      if (job.view.width !== view.width || job.view.height !== view.height) {
        view = job.view;
        await page.setViewportSize(view);
        await page.waitForFunction(([w, h]) => { const c = window.__player.info().canvas; return c[0] === w && c[1] === h; }, [view.width * DSF, view.height * DSF], { timeout: 15000 });
      }
      const r = await page.evaluate(pageShot, [2 * k + 1, 1, TONE_ARG, false]);
      check();
      if (!(r.drawn > 0.0005)) throw new Error(`the picture of ${job.what} is empty`);
      save(job, r);
      tick(++done, setJobs.length, 'pictures of finished chapters');
    }
    await ctx.close();
  }

  // 3. the small pictures of the parts: the player's own, as its parts list shows them
  const thumbJobs = todo.filter((j) => j.kind === 'thumb');
  if (thumbJobs.length) {
    const { ctx, page } = await openPage({ width: 1000, height: 700 }, `${stepsQuery}&ui=1&ss=1`, 1);
    const byStep = new Map();
    for (const job of thumbJobs) { if (!byStep.has(job.i)) byStep.set(job.i, []); byStep.get(job.i).push(job); }
    let done = 0;
    for (const [i, jobs] of byStep) {
      const rows = await page.evaluate((index) => {
        window.__player.seek(index, 1);
        return [...document.querySelectorAll('#parts li')].map((li) => ({ title: li.title, src: (li.querySelector('img') || {}).src || '' }));
      }, i);
      check();
      for (const job of jobs) {
        const row = rows[job.pos];
        if (!row || !row.src.startsWith('data:image/png')) throw new Error(`step ${plan.steps[i].src.id}: the player shows no picture for part ${job.pos + 1} of its parts list`);
        if (job.title !== null && row.title !== job.title) throw new Error(`step ${plan.steps[i].src.id}: the player's parts list has "${row.title}" where this tool expects "${job.title}"`);
        save(job, { url: row.src, w: 0, h: 0 });
        tick(++done, thumbJobs.length, 'pictures of parts');
      }
    }
    await ctx.close();
  }
  writeIndex();
}

// ------------------------------------------------------------------ the HTML
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
/** One of the owner's own pictures, whole, inside the page: the folder of the manual stays out of the file. */
function photo(p) {
  return `<figure><img data-file="${esc(p.file)}" src="${pictureData(stepsPath, p.file)}" alt="${esc(p.text || '')}">${p.text ? `<figcaption>${esc(p.text)}</figcaption>` : ''}</figure>`;
}
const img = (file, alt) => `<img src="cache/${file}" alt="${esc(alt || '')}">`;
const pad2 = (n) => String(n).padStart(2, '0');
const dateOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function modelName() {
  const src = typeof parts.source === 'string' ? parts.source.split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i, '').trim() : '';
  return src || path.basename(data);
}
const NAME = o.title || (typeof doc.title === 'string' && doc.title.trim()) || '';
const TITLE = NAME || (() => { const n = modelName(); return /assembly$/i.test(n) ? n + ' manual' : n + ' assembly manual'; })();
// On the cover the line above the title says "Assembly manual" already: the title there is the name alone.
const COVER_TITLE = NAME || modelName().replace(/[\s_-]+assembly$/i, '').trim() || TITLE;

function rowHtml(r, extra = '') {
  return `<div class="row">${img(r.thumb, '')}<span class="qty">${r.count}&nbsp;\u00d7</span><span class="nm">${esc(r.name)}${r.kind || extra ? `<small>${esc(r.kind || '')}${extra}</small>` : ''}</span></div>`;
}

function buildHtml(made) {
  const stepsStat = fs.statSync(stepsPath);
  const fromLine = `${path.basename(data)}/${stepsFile.replace(/\\/g, '/')}, last changed ${dateOf(stepsStat.mtime)} ${pad2(stepsStat.mtime.getHours())}:${pad2(stepsStat.mtime.getMinutes())}, sha1 ${sha(stepsRead.text).slice(0, 10)}`;
  const proposal = M.proposed > 0;
  const total = M.steps.length;
  const propLine = `${M.proposed === total ? `All ${total} steps` : `${M.proposed} of ${total} steps`} are proposed and not checked yet` + (M.doubts ? `, ${M.doubts} of them with an open doubt` : '');
  const screws = (M.groups.find((g) => g.key === 'screw') || { count: 0 }).count;
  const band = (attrs, blocks) => `<section class="band${attrs.cls ? ' ' + attrs.cls : ''}"${attrs.cols ? ` data-cols="${attrs.cols}"` : ''}${attrs.head != null ? ` data-head="${esc(attrs.head)}"` : ''}${attrs.newpage ? ' data-newpage="1"' : ''}${attrs.bare ? ' data-bare="1"' : ''}${attrs.need ? ` data-need="${attrs.need}"` : ''}${attrs.gap != null ? ` data-gap="${attrs.gap}"` : ''}>\n${blocks.join('\n')}\n</section>`;
  const bands = [];

  // cover
  bands.push(band({ bare: true, head: '' }, [`<div class="cover" id="cover">
  <div class="kicker">Assembly manual${PIECE ? ' \u00b7 excerpt' : ''}${COMPACT ? ' \u00b7 compact' : ''}</div>
  <h1>${esc(COVER_TITLE)}</h1>
  <div class="rule"></div>
  <div class="pic">${img(M.cover, 'The finished machine')}</div>
  ${proposal ? `<div class="proposal"><b>Proposal, not checked</b>${esc(propLine)}. The steps were proposed by software from the CAD model. Build from this only together with someone who knows the machine.</div>` : ''}
  <dl>
    <dt>Date</dt><dd>${dateOf(made)}</dd>
    <dt>Steps</dt><dd>${PIECE ? `${total} of the manual's ${N} steps (${M.steps[0].n} to ${M.steps[total - 1].n})` : total} in ${plural(M.chapters.length, 'chapter')}</dd>
    <dt>Parts</dt><dd>${M.placed}${screws ? `, of which ${plural(screws, 'screw')}` : ''}</dd>
    <dt>Made from</dt><dd>${esc(fromLine)}</dd>
  </dl>
</div>`]));

  // contents
  const tl = (cls, n, title, ref, st) => `<a class="tl ${cls}" href="#${ref}">${n !== '' ? `<span class="n">${esc(n)}</span>` : ''}<span class="t">${esc(title)}</span>${st ? `<span class="st">${esc(st)}</span>` : ''}<span class="dots"></span><span class="p" data-pageref="${ref}"></span></a>`;
  bands.push(band({ head: 'Contents', newpage: true }, [`<div class="sect" id="contents"><h1>Contents</h1>${proposal ? `<p>${esc(propLine)}. Steps with an open doubt are marked.</p>` : ''}</div>`]));
  const toc = [tl('front', '', 'What you need: tools and parts', 'need')];
  for (const c of M.chapters) {
    toc.push(`<div data-keep="next">${tl('ch', c.no + '.', c.title, c.anchor, c.optional !== null ? 'optional' : '')}</div>`);
    for (const s of c.steps) toc.push(tl('st', String(s.n), s.src.title || s.src.id, s.id, s.doubts.length ? 'open doubt' : ''));
  }
  if (screws) toc.push(`<div style="margin-top:2.2mm">${tl('front', '', 'Screw checklist', 'checklist')}</div>`);
  bands.push(band({ head: 'Contents', cols: 2, gap: 0.9, cls: 'toc' }, toc));

  // what you need
  bands.push(band({ head: 'What you need', newpage: true }, [`<div class="sect" id="need"><h1>What you need</h1><p>${PIECE ? `For steps ${M.steps[0].n} to ${M.steps[total - 1].n}: ` : ''}${plural(M.tools.length, 'tool')} and ${plural(M.placed, 'part')} of ${plural(M.groups.reduce((n, g) => n + (g.key === 'sub' ? 0 : g.rows.length), 0), 'kind')}. Lay them out before you start; each chapter lists its own share again.${M.optionalParts ? ` ${plural(M.optionalParts, 'part is', 'parts are')} only for optional chapters and marked so.` : ''}</p></div>`]));
  if (M.tools.length) {
    bands.push(band({ head: 'What you need', need: 22, cls: 'sub' }, [`<div class="subhead"><h2>Tools</h2><small>${plural(M.tools.length, 'tool')}</small></div>`]));
    bands.push(band({ head: 'What you need', cols: 3, gap: 0 }, M.tools.map(([t, n]) => `<div class="row tool"><span class="nm">${esc(toolLabel(t))}<small>${plural(n, 'step')}</small></span></div>`)));
  }
  for (const g of M.groups) {
    bands.push(band({ head: 'What you need', need: 30, cls: 'sub' }, [`<div class="subhead"><h2>${esc(g.title)}</h2><small>${plural(g.count, 'piece')}, ${plural(g.rows.length, 'kind')}</small></div>`]));
    bands.push(band({ head: 'What you need', cols: 3, gap: 1.2 }, g.rows.map((r) => rowHtml(r, r.optional ? `${r.kind ? ' \u00b7 ' : ''}${r.optional === r.count ? 'optional' : r.optional + ' of them optional'}` : ''))));
  }
  const missing = plan.missing.length;
  bands.push(band({ head: 'What you need', need: 12 }, [`<div class="total" id="total"><b>${plural(M.placed, 'part')} in total</b>${PIECE ? ` for these steps. The whole model has ${units.length}.` : missing ? `. The model has ${units.length}: ${plural(missing, 'unit is', 'units are')} not placed by any step.` : `, the whole model.`}</div>`]));

  // chapters and their steps
  for (const c of M.chapters) {
    const head = `${c.no}. ${c.title}`;
    const partial = c.steps.length < c.allSteps;
    const subs = c.rows.filter((r) => r.sub);
    bands.push(band({ head, newpage: true }, [`<div class="chapter" id="${c.anchor}">
  <div class="kicker">Chapter ${c.no} of ${chapterOrder.length} \u00b7 ${plural(c.allSteps, 'step')} (${c.first + 1}${c.last > c.first ? ' to ' + (c.last + 1) : ''})${partial ? ` \u00b7 ${c.steps.length} printed here` : ''}${c.bench ? ' \u00b7 built on the bench' : ''}${c.optional !== null ? ' \u00b7 optional' : ''}</div>
  <h1>${esc(c.title)}</h1>
  ${c.optional !== null ? `<p class="optional"><b>Optional</b>${esc(c.optional)}</p>` : ''}
  <div class="open${c.picture ? '' : ' nopic'}">
    ${c.picture ? `<div><div class="pic">${img(c.picture, 'The finished chapter')}</div><div class="cap">When this chapter is finished${c.bench ? ' (on the bench)' : ''}</div></div>` : ''}
    <div class="facts">
      ${c.tools.length ? `<div><div class="lbl">Tools</div><div class="chips">${c.tools.map((t) => `<span>${esc(toolLabel(t))}</span>`).join('')}</div></div>` : ''}
      ${subs.length ? `<div><div class="lbl">Brought in finished</div>${subs.map((r) => `<div>${esc(r.line)}${r.named ? ` \u00b7 chapter ${chapterNo(r.chapter)}` : ''}${M.chapters.some((x) => x.id === r.chapter) ? `${r.named ? ',' : ' \u00b7'} page <span data-pageref="c${chapterNo(r.chapter)}"></span>` : ''}</div>`).join('')}</div>` : ''}
      <div><div class="lbl">Parts</div>${c.rows.some((r) => !r.sub) ? `${plural(c.rows.filter((r) => !r.sub).reduce((n, r) => n + r.count, 0), 'part')} of ${plural(c.rows.filter((r) => !r.sub).length, 'kind')}, listed below.` : c.rows.length ? 'No new parts: this chapter only joins what is already built.' : 'No parts: this chapter is work on what is already built.'}</div>
    </div>
  </div>
</div>`]));
    const cr = c.rows.filter((r) => !r.sub);
    if (cr.length) bands.push(band({ head, cols: 3, gap: 1, cls: 'chrows' }, cr.map((r) => rowHtml(r))));
    bands.push(band({ head, cols: COMPACT ? 2 : 1, gap: COMPACT ? 3.5 : 5, need: 40 }, c.steps.map((s) => stepHtml(s))));
  }

  // screw checklist
  const sg = M.groups.find((g) => g.key === 'screw');
  if (sg) {
    bands.push(band({ head: 'Screw checklist', newpage: true }, [`<div class="sect" id="checklist"><h1>Screw checklist</h1><p>${plural(sg.count, 'screw')} of ${plural(sg.rows.length, 'size')}. Every box is one step: tick it when its screws are in. The number after \u00d7 is how many that step takes.</p></div>`]));
    bands.push(band({ head: 'Screw checklist', gap: 0 }, sg.rows.map((r) => `<div class="check"><div class="nm">${esc(r.name)}<small>${r.count} in ${plural(r.steps.length, 'step')}${/CAD file /.test(r.kind || '') ? '<br>' + esc(r.kind.replace(/^.*?(CAD file )/, '$1')) : ''}</small></div><div class="use">${r.steps.map(([n, k]) => `<span><i></i>step ${n} \u00d7${k}</span>`).join('')}</div></div>`)));
  }

  const css = fs.readFileSync(path.join(here, 'print', 'manual.css'), 'utf8');
  const js = fs.readFileSync(path.join(here, 'print', 'paginate.js'), 'utf8');
  const picH = +(paper.picW * STEP_VIEW.height / STEP_VIEW.width).toFixed(2);
  const vars = `--pw:${paper.w}mm;--ph:${paper.h}mm;--mx:${MARGIN.x}mm;--mt:${MARGIN.top}mm;--mb:${MARGIN.bottom}mm;--pic-w:${paper.picW}mm;--pic-h:${picH}mm;--pic-ar:${STEP_VIEW.width}/${STEP_VIEW.height};--chap-w:86mm;--chap-h:${(86 * CHAPTER_VIEW.height / CHAPTER_VIEW.width).toFixed(2)}mm`;
  const pageMeta = {
    title: TITLE,
    footLeft: proposal ? 'Proposal, not checked' : '',
    footMid: `${proposal ? `${M.proposed} of ${total} steps proposed, ${M.doubts} with an open doubt \u00b7 ` : ''}${path.basename(data)}/${stepsFile.replace(/\\/g, '/')} \u00b7 ${dateOf(made)}`,
  };
  return `<!DOCTYPE html>
<html lang="en" style="${vars}"><head><meta charset="utf-8"><title>${esc(TITLE)}</title>
<style>@page { size: ${paper.w}mm ${paper.h}mm; margin: 0; }
${css}</style></head>
<body class="${paper.name.toLowerCase()}${COMPACT ? ' compact' : ''}${proposal ? ' proposal' : ''}">
<div id="flow">
${bands.join('\n')}
</div>
<div id="pages"></div>
<script>window.__meta = ${JSON.stringify(pageMeta).replace(/</g, '\\u003c')};</script>
<script>${js.replace(/<\/script/gi, '<\\/script')}</script>
</body></html>
`;
}

function stepHtml(s) {
  const src = s.src;
  const notes = [];
  for (const r of s.rows) if (r.sub) notes.push(`<li class="info from"><b>Brings in</b>${esc(r.phrase)}${r.origin ? ', ' + esc(r.origin) : ''}${M.chapters.some((x) => x.id === r.chapter) ? ` (page <span data-pageref="c${chapterNo(r.chapter)}"></span>)` : ''}: ${esc(r.parts)} as one piece.</li>`);
  for (const n of s.notes) notes.push(`<li class="${n.kind === 'warning' ? 'warning' : 'info'}"><b>${n.kind === 'warning' ? 'Warning' : 'Note'}</b>${esc(n.text)}</li>`);
  for (const d of s.doubts) notes.push(`<li class="doubt"><b>Open doubt: ${esc(d.label)}</b>${esc(cap(d.text))}</li>`);
  // a step without parts (an action) has no parts list and nothing "in place"; with nothing on the bench it has no picture either
  const pic = s.main ? `<div class="pic">${img(s.main, `Step ${s.n}: ${s.action ? 'what is there at this step' : s.mainT === 'start' ? 'the parts before they go in' : s.mainT === 'out' ? 'the parts that are taken out' : 'the parts in place'}`)}${s.mainT === 'end' && !s.action ? '<span class="cap">shown in place</span>' : s.mainT === 'out' ? '<span class="cap">taken out</span>' : ''}${s.proposed && COMPACT ? '<span class="mark inpic">Proposed, not checked yet</span>' : ''}</div>` : '';
  const side = [
    s.rows.length ? `<div class="lbl">Parts</div><div class="rows">${s.rows.map((r) => rowHtml(r)).join('')}</div>` : '',
    s.tools.length ? `<div class="tools"><div class="lbl">Tools</div><div class="chips">${s.tools.map((t) => `<span>${esc(toolLabel(t))}</span>`).join('')}</div></div>` : '',
    s.result ? `<div class="res"><div class="lbl">Result</div><div class="result">${img(s.result, `Step ${s.n}: the result`)}</div></div>` : '',
  ].filter(Boolean);
  return `<article class="step${s.action ? ' action' : ''}" id="${s.id}" data-step="${esc(src.id)}">
  <div class="head"><div class="num">${s.n}</div><div><h2>${esc(src.title || src.id)}</h2>${s.optional !== null ? `<p class="optional"><b>Optional</b>${esc(s.optional)}</p>` : ''}${src.text ? `<p class="text">${esc(src.text)}</p>` : ''}${s.links.map((x) => `<p class="link"><a href="${esc(x.url)}">${esc(x.text)}</a>${x.text === x.address ? '' : `: ${esc(x.address)}`}</p>`).join('')}</div>${s.proposed && (!COMPACT || !pic) ? '<div class="mark">Proposed, not checked yet</div>' : ''}</div>
  ${pic || side.length ? `<div class="main${pic ? '' : ' nopic'}">
    ${pic}
    ${side.length ? `<div class="side">
      ${side.join('\n      ')}
    </div>` : ''}
  </div>` : ''}
  ${s.photos.length ? `<div class="photos">${s.photos.map(photo).join('')}</div>` : ''}
  ${notes.length ? `<ul class="notes">${notes.join('')}</ul>` : ''}
</article>`;
}

// ------------------------------------------------------------------ run
const suffix = (PIECE ? '-' + (o.only ? 'steps-' + String(o.only).replace(/[^\w.-]+/g, '_').slice(0, 40) : String(o.chapter).replace(/[^\w.-]+/g, '_')) : '')
  + (paper.name === 'A4' ? '' : '-' + paper.name.toLowerCase()) + (COMPACT ? '-compact' : '') + (FINAL ? '-final' : '');
const base = String(o.name || 'manual').replace(/[^\w.-]+/g, '_') + suffix;
const pdfPath = path.join(outDir, base + '.pdf');
const htmlPath = path.join(outDir, base + '.html');
const reportPath = path.join(outDir, base + '.json');

say(`${TITLE}: ${plural(M.steps.length, 'step')}${PIECE ? ` of ${N}` : ''} in ${plural(M.chapters.length, 'chapter')}, ${paper.name}${COMPACT ? ', compact' : ''}${FINAL ? ', final' : ''}; ${M.proposed} proposed, ${M.doubts} with an open doubt`);
let server = null, browser = null, failed = null;
const report = { made: new Date().toISOString(), title: TITLE, steps_file: stepsPath, paper: paper.name, compact: COMPACT, final: FINAL, piece: PIECE };
try {
  ({ server } = await listen(createServer({ data, readOnly: true })));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser = await launch(null, { headless: !o.headed });
  if (SIG !== baseSig()) { SIG = baseSig(); M = describe(); }       // the player was rebuilt since this tool started
  await capturePictures(browser, url);
  const missing = [...pictures.keys()].filter((f) => !fs.existsSync(path.join(cacheDir, f)));
  if (missing.length) throw new Error(`${missing.length} pictures are missing after the capture: ${missing.slice(0, 5).join(', ')}`);

  say('laying out the pages');
  const made = new Date();
  fs.writeFileSync(htmlPath, buildHtml(made), 'utf8');
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 1300 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e)));
  page.on('requestfailed', (r) => pageErrors.push(`could not load ${r.url()}`));
  await page.emulateMedia({ media: 'print' });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const broken = await page.evaluate(() => [...document.images].filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.dataset.file || i.getAttribute('src')));
  if (broken.length) throw new Error(`${broken.length} pictures did not load: ${broken.slice(0, 5).join(', ')}`);
  // the owner's own pictures are never printed larger than their pixels allow: 200 dots per inch
  await page.evaluate(() => { for (const i of document.querySelectorAll('.photos img')) i.style.maxWidth = `min(100%, ${(i.naturalWidth * 25.4 / 201).toFixed(2)}mm)`; });
  const lay = await page.evaluate(() => window.paginate(window.__meta));
  if (pageErrors.length) throw new Error('the layout page reported errors:\n  ' + pageErrors.join('\n  '));
  if (lay.tall.length) warnings.push(`${lay.tall.length} block(s) are taller than a page and are cut: ${lay.tall.join(', ')}`);
  if (lay.overflow.length) warnings.push(`the content of page(s) ${lay.overflow.join(', ')} is taller than the page`);
  const empty = lay.blocks.map((n, k) => (n ? 0 : k + 1)).filter(Boolean);
  if (empty.length) throw new Error(`page(s) ${empty.join(', ')} came out empty`);
  // the pictures: how many dots per inch each one has at the size it is printed
  const dpi = await page.evaluate(() => [...document.querySelectorAll('#pages img')].filter((i) => i.getBoundingClientRect().width > 0).map((i) => { const r = i.getBoundingClientRect(); return { src: i.getAttribute('src'), page: +i.closest('.page').dataset.n, dpi: Math.min(i.naturalWidth / (r.width / 96), i.naturalHeight / (r.height / 96)) }; }));
  const pageImages = Array.from({ length: lay.pages }, () => 0);
  for (const d of dpi) pageImages[d.page - 1]++;
  const soft = dpi.filter((d) => d.dpi < 199.5);
  if (soft.length) warnings.push(`${soft.length} picture(s) have fewer than 200 dots per inch in print, the lowest ${Math.round(Math.min(...soft.map((d) => d.dpi)))}`);

  const faint = M.steps.filter((s) => meta[s.main] && s.rows.length && meta[s.main].accent < 0.0004).map((s) => s.n);
  if (faint.length) warnings.push(`in the picture of step(s) ${faint.join(', ')} the arriving parts cover almost nothing: they are hidden or very small`);
  say(`printing ${lay.pages} pages to PDF`);
  const pdfOpts = { width: paper.w + 'mm', height: paper.h + 'mm', printBackground: true, preferCSSPageSize: true, margin: { top: '0', right: '0', bottom: '0', left: '0' }, outline: true, tagged: true };
  try { await page.pdf({ path: pdfPath, ...pdfOpts }); } catch (e) { if (/EBUSY|EPERM/.test(String(e))) throw new Error(`cannot write ${pdfPath}: is it open in a viewer? Close it and run again.`); throw e; }
  const chapterPdfs = [];
  if (o['per-chapter']) {
    const end = lay.where.checklist ? lay.where.checklist - 1 : lay.pages;
    for (const [k, c] of M.chapters.entries()) {
      const from = lay.where[c.anchor], to = k + 1 < M.chapters.length ? lay.where[M.chapters[k + 1].anchor] - 1 : end;
      const file = path.join(outDir, `${base}-ch${pad2(c.no)}-${String(c.id).replace(/[^\w.-]+/g, '_')}.pdf`);
      await page.pdf({ path: file, ...pdfOpts, outline: false, pageRanges: `${from}-${to}` });
      chapterPdfs.push({ chapter: c.id, file, pages: [from, to], bytes: fs.statSync(file).size });
    }
    say(`one PDF per chapter: ${chapterPdfs.length} files`);
  }
  await ctx.close();
  if (!o['keep-html']) fs.rmSync(htmlPath, { force: true });

  Object.assign(report, {
    pdf: pdfPath, pages: lay.pages, bytes: fs.statSync(pdfPath).size, seconds: +secs(),
    lowest_dpi: Math.round(Math.min(...dpi.map((d) => d.dpi))), pictures: { needed: pictures.size, captured: stats.captured, cached: stats.cached },
    proposal: M.proposed > 0, proposed: M.proposed, open_doubts: M.doubts,
    model_units: units.length, parts_listed: M.placed, unplaced: plan.missing,
    groups: M.groups.map((g) => ({ group: g.title, pieces: g.count, rows: g.rows.map((r) => ({ name: r.name, kind: r.kind, count: r.count })) })),
    tools: M.tools.map(([t, n]) => ({ tool: t, shown: toolLabel(t), steps: n })),
    chapters: M.chapters.map((c) => ({ id: c.id, no: c.no, title: c.title, page: lay.where[c.anchor], steps: c.steps.length })),
    steps: M.steps.map((s) => ({
      n: s.n, id: s.src.id, title: s.src.title || '', page: lay.where[s.id], picture: s.mainT, result: !!s.result, proposed: s.proposed, doubts: s.doubts.length,
      action: s.action, optional: s.optional !== null, mount: s.rows.some((r) => r.sub), only_screws: s.rows.length > 0 && s.rows.every((r) => !r.sub && r.unitKind === 'fastener'),
      see_through: (meta[s.main] || {}).ghosts || 0, accent_share: (meta[s.main] || {}).accent ?? null, main: s.main,
    })),
    page_images: pageImages,
    front: { contents: lay.where.contents, need: lay.where.need, total: lay.where.total, checklist: lay.where.checklist || null },
    page_heads: lay.heads, chapter_pdfs: chapterPdfs, warnings,
  });
  // The cache: pictures made with another model or another build of the player can never be used again and go at once;
  // the others (of another piece, another layout) go when nobody has used them for 30 days.
  let removed = 0;
  const OURS = /^(step|result|set|part)_[0-9a-f]{20}\.png$/;          // a folder named "cache" may hold other people's files
  for (const f of fs.readdirSync(cacheDir)) {
    if (f === path.basename(indexPath) || pictures.has(f) || !OURS.test(f)) continue;
    const p = path.join(cacheDir, f);
    if (!meta[f] || meta[f].sig !== SIG || Date.now() - fs.statSync(p).mtimeMs > 30 * 864e5) { fs.rmSync(p, { force: true }); delete meta[f]; removed++; }
  }
  if (removed) { fs.writeFileSync(indexPath, JSON.stringify(meta)); say(`removed ${removed} pictures from the cache that can no longer be used`); }
} catch (e) {
  failed = e;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.close();
}
if (failed) {
  report.error = String(failed.message || failed);
  try { fs.writeFileSync(reportPath, JSON.stringify(report, null, 1)); } catch { /* the out folder may not be writable: the message below says what happened */ }
  console.error('make_pdf FAILED: ' + report.error);
  process.exit(1);
}
fs.writeFileSync(reportPath, JSON.stringify(report, null, 1));
for (const w of warnings) console.error('make_pdf: warning: ' + w);
say(`done: ${pdfPath}`);
say(`${report.pages} pages, ${(report.bytes / 1048576).toFixed(1)} MB, pictures at ${report.lowest_dpi} dpi or more, ${stats.captured} captured and ${stats.cached} from the cache, ${secs()} s`);
