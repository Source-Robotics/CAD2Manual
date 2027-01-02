// Make the printable assembly manual: a PDF a person can print and build from.
//
//   node tools/make_pdf.mjs --data <dir> [options]
//     --data <dir>       data folder with model/ and the steps file                       (required)
//     --steps <file>     steps file inside the data folder                                (default steps.json)
//     --out <dir>        output folder                                                    (default <data>/out/pdf)
//     --paper <name>     A4 or Letter                                                     (default A4)
//     --chapter <id>     only one chapter: a short piece
//     --only <list>      only these steps: ids, numbers from 1, ranges, e.g. "base-020,5,8-12"
//     --lang <code>      one of the "languages" of the steps file, "de"                    (default: the language it is written in)
//     --title <text>     the manual's title                     (default: "title" of the steps file, else from the model's name)
//     --name <text>      base name of the files written                                   (default manual)
//     --final            print no "proposal" marks and no open doubts, whatever the steps file says
//     --pictures <kind>  shaded, or line: line drawings, black on white, the new parts light grey            (default shaded)
//     --compact          a second layout: small steps in two columns, without the step texts; the cover says so
//     --per-chapter      also write one PDF per chapter (same pages, same page numbers)
//     --address <url>    where the manual is on the web                                   (default: "address" of the steps file)
//     --no-qr            no QR codes; the address and the links to the 3D steps stay
//     --no-hardware      without the pages "Screws and small parts, at true size"
//     --fresh            capture every picture again instead of using the cache
//     --keep-html        keep the HTML the PDF was printed from (<out>/<name>.html)
//
// What it writes into <out>:
//     <name>[-de][-piece][-letter][-compact][-final][-line].pdf    the manual
//     <same>.json                                      what was made: pages, where every step is, counts, warnings
//     <same>-chNN-<chapter>.pdf                        with --per-chapter
//     cache/                                           the pictures, each named by a hash of what it shows. A second run
//                                                      with the same steps file captures nothing. Pictures of another
//                                                      model or player build are removed, others after 30 days unused.
//                                                      Line drawings have a folder of their own, cache-line/.
//
// The pages, in this order: cover, contents, what you need (tools, every part with its count), the screws and other small
// hardware at true size, then per chapter an opening (what the finished chapter looks like, its parts and tools) and its
// steps, then a checklist of the screws.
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
// With --pictures line the player draws them as line drawings (player/src/gfx.js, LINE_FS) and nothing is toned here. They are taken
// twice as large, as the eye sees every step of a black line.
//
// A step with tiny parts has a close-up of them in a corner of its picture. What is printed over the picture (printedOver) is told to
// the player first, so that the close-up goes to another corner.
//
// The small hardware is drawn from the meshes of the model as lines (tools/print/hardware.mjs), 1 mm on the paper for 1 mm of
// the part, so that a screw can be laid on its drawing. The ruler on that page shows whether the printer kept the size.
//
// A manual that is on the web leads there from the paper: a QR code on the cover and on the opening of every chapter
// (tools/qr.mjs), and every step number is a link to that step in 3D. With "changes" in the steps file the cover and the foot of
// every page say of which day the manual is. Without these fields nothing of this is printed.
//
// With --lang the manual is printed in another language (tools/language.mjs, player/src/lang.js): its own texts from lang/<code>.json beside the
// steps file, everything else from player/src/lang/<code>.json. tools/print/language.css then gives longer words the room they need. What is
// in a picture is the same in all languages but for the names some have in them, so only those are taken again. The links and codes open
// the manual in that language. A translation that nobody has checked says so on the cover, and prints the original under its warnings.
//
// Nothing here knows a particular machine. The plan is read with the player's own code (player/src/plan.js), the
// pictures come from the player itself (player/dist behind player/serve.mjs, headless Chromium).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { launch, pictureData } from './browser.mjs';
import { qrModules, qrSvg, qrWidth } from './qr.mjs';
import { manualIn, uncheckedWords } from './language.mjs';
import { readShapes, drawHardware, sameDrawing } from './print/hardware.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const T0 = Date.now();
const secs = () => ((Date.now() - T0) / 1000).toFixed(1);
const log = (m) => console.log(`[${secs().padStart(6)} s] ${m}`);
function die(msg) { console.error('make_pdf: ' + msg); process.exit(1); }

// ------------------------------------------------------------------ what a picture is
const CAPTURE_VERSION = 4;                           // raise to throw away every cached picture
const SS = 2;                                        // supersampling of the player
const DSF = process.argv.some((a, k, l) => a === 'line' && l[k - 1] === '--pictures') ? 4 : 2;      // device pixel ratio: lines and labels twice as strong as on a screen of that size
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
const VALUE = ['data', 'steps', 'out', 'paper', 'chapter', 'only', 'title', 'name', 'address', 'pictures', 'lang'];
const FLAG = ['final', 'per-chapter', 'compact', 'fresh', 'keep-html', 'no-qr', 'no-hardware', 'headed', 'help', 'h'];
const o = {};
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const n = a.startsWith('--') ? a.slice(2) : null;
    if (n && FLAG.includes(n)) o[n] = true;
    else if (n && VALUE.includes(n)) { if (i + 1 >= argv.length) die(`--${n} wants a value`); o[n] = argv[++i]; }
    else die(`unknown option "${a}". Options: ${VALUE.map((v) => '--' + v + ' <...>').join(', ')}, ${FLAG.slice(0, 7).map((v) => '--' + v).join(', ')}, --help`);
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
const FINAL = !!o.final, COMPACT = !!o.compact, LINE = o.pictures === 'line';
const cacheName = LINE ? 'cache-line' : 'cache', cacheDir = path.join(outDir, cacheName);       // two folders: a run clears out what it cannot use
if (o.pictures && !LINE && o.pictures !== 'shaded') die(`--pictures is shaded or line, got "${o.pictures}"`);

// ------------------------------------------------------------------ the steps file, the model, the plan
const { buildPlan, evaluate, makeState, partsList, chapterNeeds, outMoment, seriousFlags, otherSizes, optionalOf, linksOf, cableUnits, coverView, turnOf, upOf, TURN_ICON } = await import(pathToFileURL(path.join(project, 'player', 'src', 'plan.js')).href);
const { partName, kindName, toolName, subAssembly } = await import(pathToFileURL(path.join(project, 'player', 'src', 'names.js')).href);
const { addressOf, dateOfManual, aboutProblems } = await import(pathToFileURL(path.join(project, 'player', 'src', 'about.js')).href);
const { day, many, number, say, word } = await import(pathToFileURL(path.join(project, 'player', 'src', 'lang.js')).href);

function readJson(file, what) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { die(`cannot read ${what} ${file}: ${e.message}`); }
  try { return { json: JSON.parse(text), text }; } catch (e) { die(`${what} ${file} is not valid JSON: ${e.message}`); }
  return null;
}
const stepsRead = readJson(stepsPath, 'the steps file');
const source = stepsRead.json;                         // as it is written; doc, below, says the same in the language that is printed
if (!source || !Array.isArray(source.steps) || !source.steps.length) die(`the steps file ${stepsPath} has no steps`);
const glbPath = path.resolve(path.dirname(stepsPath), source.model || 'model/model.glb');
const partsPath = path.join(path.dirname(glbPath), 'parts.json');
if (!fs.existsSync(glbPath)) die(`the steps file names the model ${glbPath}, which does not exist`);
if (!fs.existsSync(partsPath)) die(`no parts.json beside the model: ${partsPath}`);
const parts = readJson(partsPath, 'the parts file').json;
if (!Array.isArray(parts.units) || !parts.units.length) die(`${partsPath} lists no units`);
const units = parts.units.map((u, index) => {
  if (!u || typeof u.id !== 'string' || !Array.isArray(u.box) || !Array.isArray(u.centre)) die(`${partsPath}: unit ${index + 1} has no id, box or centre`);
  return { index, id: u.id, file: u.file || u.id, kind: u.kind || 'part', box: u.box, centre: u.centre, info: u };
});
units.push(...cableUnits(source, units.length));               // the page draws the cables too: both count the same rows
const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
/** The name and the kind a part has in a steps file, else those that come from the CAD, in the language that is spoken. */
function nameIn(of, file, kind) {
  const hit = of.names && own(of.names, file) ? of.names[file] : null;
  return {
    name: hit && typeof hit.name === 'string' && hit.name ? hit.name : partName(file),
    kind: hit && typeof hit.kind === 'string' ? hit.kind : kindName(kind),
  };
}
// What a part is, a screw, a spacer, how long, is found by the words of the steps file and by English ones. So every unit keeps its names as they
// are written (written), whatever language is printed, and they are asked for now, before another one is spoken.
const written = units.map((u) => ({ file: u.file, label: u.cable ? u.cable.label : '', own: !!(source.names && own(source.names, u.file) && source.names[u.file] && source.names[u.file].kind), ...nameIn(source, u.file, u.kind) })), englishKind = new Map(units.map((u) => [u.kind, kindName(u.kind)]));
const spoken = (() => { try { return manualIn(source, stepsPath, o.lang, parts.units); } catch (e) { return die(e.message); } })(), doc = spoken.doc;
if (!spoken.own) { const k = units.findIndex((u) => u.cable); if (k >= 0) units.splice(k, units.length - k, ...cableUnits(doc, k)); }      // a cable has its name from the steps file
const plan = buildPlan(doc, units, parts.mates || []);
{
  const bad = plan.problems.filter((p) => p.level === 'error');
  if (bad.length) die('the steps file has errors:\n  ' + bad.map((p) => (p.step ? p.step + ': ' : '') + p.text).join('\n  '));
}
const warnings = spoken.notes.slice();
warnings.push(...plan.problems.filter((p) => p.level !== 'error').map((p) => 'steps file: ' + (p.step ? p.step + ': ' : '') + p.text));
const N = plan.steps.length;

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
for (const x of otherSizes(source, parts.units)) if (chosen.includes(x.n - 1)) warnings.push(`step ${x.n}: ${x.text}. Correct the words in the review page`);
const chapterOrder = [...new Set(plan.steps.map((s) => s.src.chapter))];
const chapterTitle = (id) => { const c = plan.chapters.get(id); return (c && c.title) || id || ''; };
const chapterNo = (id) => chapterOrder.indexOf(id) + 1;

// ------------------------------------------------------------------ names
const shownAs = (file, kind) => nameIn(doc, file, kind);
// Two CAD files shown under one name and kind (two kinds of screw of one size): such a part is listed with its file name too.
const sameName = (() => {
  const files = new Map();
  for (const u of units) { const g = shownAs(u.file, u.kind); const k = g.name + '|' + g.kind; if (!files.has(k)) files.set(k, new Set()); files.get(k).add(u.file); }
  return new Set([...files].filter(([, v]) => v.size > 1).map(([k]) => k));
})();
/** -> { name, kind, plain: the kind alone, cad: the line with the file or '' }: kind is what is printed, both together. */
function shownRow(file, kind) {
  const g = shownAs(file, kind), cad = sameName.has(g.name + '|' + g.kind) ? say('CAD file {file}', { file: String(file).replace(/\.(stp|step|igs|iges|x_t|x_b|sat|sldprt|sldasm)$/i, '').replace(/\^.*$/, '') }) : '';
  return { name: g.name, kind: [g.kind, cad].filter(Boolean).join(' \u00b7 '), plain: g.kind, cad };
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** A row for a finished sub-assembly a step mounts as one piece, named as the player names it (player/src/names.js). */
function subRow(row, thumb) {
  const sub = subAssembly(plan.chapters.get(row.chapter) || null, chapterNo(row.chapter), row.units.length);
  return { sub: true, thumb, count: 1, units: row.units, chapter: row.chapter, name: sub.name, kind: sub.kind, line: sub.line, phrase: sub.phrase, origin: sub.origin, named: sub.named, parts: sub.parts };
}
const toolLabel = (t) => cap(toolName(t));
const GROUPS = [
  { key: 'part', title: say('Structural and other parts') },
  { key: 'bearing', title: say('Bearings') },
  { key: 'motor', title: say('Motors and gearboxes') },
  { key: 'board', title: say('Circuit boards') },
  { key: 'drive', title: say('Belts and pulleys') },
  { key: 'insert', title: say('Inserts') },
  { key: 'screw', title: say('Screws, by size') },
  { key: 'sub', title: say('Sub-assemblies built before these steps') },
];
const KIND_GROUP = { part: 'part', coupler: 'part', bearing: 'bearing', motor: 'motor', pcb: 'board', 'circuit board': 'board', belt: 'drive', pulley: 'drive', insert: 'insert', 'heat-set insert': 'insert', fastener: 'screw', screw: 'screw' };
// words at the end of a name that say which one it is, not what it is: "motor left", "GT2 pulley 20 teeth"
const WHICH_ONE = /^(?:left|right|upper|lower|top|bottom|front|rear|back|inner|outer|middle|small|large|big|long|short|tooth|teeth)$/;
const NAME_WORDS = { pulley: 'drive', belt: 'drive', bearing: 'bearing', gearbox: 'motor', motor: 'motor', pcb: 'board', board: 'board', driver: 'board', insert: 'insert', screw: 'screw' };
/**
 * The group of the parts list a part belongs to. w: its name and kind as the steps file has them (written). A circuit board stays one whatever it is
 * called, and a kind that somebody gave a part in the steps file counts. Else the last word of its English name says what it is: a "bearing plate"
 * is a plate. What comes after a comma or a "with" does not count, no word with a number in it, none as short as a unit, none that only says which one
 * it is, and no designation in capitals: "NEMA 17 stepper motor (40 mm)", "Belt 6 mm", "Motor left", "Stepper motor NEMA 17".
 */
function groupOf(w, unitKind) {
  const kind = w.kind.toLowerCase(), name = w.name.toLowerCase(), known = KIND_GROUP[kind], model = known || KIND_GROUP[unitKind] || 'part';
  // the tool that proposes the steps writes the kind of the CAD beside a name too, but not when the name has its word: then it was somebody
  const given = known && (kind !== englishKind.get(unitKind) || (w.own && name.includes(kind.split(' ').pop())));
  if (model === 'board' || (!given && unitKind === 'pcb')) return 'board';
  const words = w.name.split(/[,;:(]|\s(?:with|for|of|in|on|to|from)\s/i)[0].split(/[\s_/-]+/).filter((x) => /^\p{L}{3,}$/u.test(x) && !(/^\p{Lu}+$/u.test(x) && /\p{Ll}/u.test(w.name) && !own(NAME_WORDS, x.toLowerCase())))
    .map((x) => x.toLowerCase().replace(/s$/, '')).filter((x) => !WHICH_ONE.test(x)).map((x) => own(NAME_WORDS, x) && NAME_WORDS[x]);
  // it has the size of a screw in front and says that it is one, whatever the CAD took it for: "M3x8 screw with a wide washer", "M4 thumb screw"
  if (!given && /^\s*m\s*\d/.test(name) && (words.at(-1) === 'screw' || (/^\s*m\s*\d+(?:[.,]\d+)?\s*[x\u00d7]\s*\d/.test(name) && /\bscrews?\b/.test(name)))) return 'screw';
  // a manual in another language does not have these words, and in the name of a plain part they say what it belongs to: "Cover front bearing"
  if (given || unitKind === 'part' || unitKind === 'cable' || !/^en\b/.test(spoken.original)) return model;
  // No such word at the end: a part without a kind beside its name is a plain one, as whoever wrote the steps left the kind of the CAD out, and a name
  // that has the word of its kind somewhere else is that of another thing. But a "screw, zinc plated" and a "screw zinc plated" are the same.
  return words.at(-1) || ((words.includes(model) ? model === 'screw' || model === 'insert' : kind) ? model : 'part');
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
const baseSig = () => sha([CAPTURE_VERSION, SS, DSF, TONE, STAGE_BG, fileSig(glbPath), fileSig(partsPath), sha(fs.readFileSync(playerJs)), source.cables || [], ...(LINE ? ['line'] : [])]);
let SIG = baseSig();

const idsOf = (list) => list.map((ui) => units[ui].id);
const probe = makeState(units.length);
const pictures = new Map();                           // file name -> job
function want(job) { if (!pictures.has(job.file)) pictures.set(job.file, job); return job.file; }

/** What the page prints over the picture of a step, in pixels of the picture (.cap and .mark.inpic in manual.css, with a little room): the close-up of small parts keeps clear of it. */
const printedOver = (cap, mark) => [...(cap ? [[0, STEP_VIEW.height - 38, Math.ceil((COMPACT ? 124 : 104) * wider(cap, 14)), STEP_VIEW.height]] : []), ...(mark ? [[Math.max(0, Math.floor(560 - 225 * MARK_WIDE)), 0, STEP_VIEW.width, 34]] : [])];
const CAPTION = { out: say('taken out'), end: say('shown in place') }, MARK = say('Proposed, not checked yet');
/** How much wider these words are than the English ones, for which the two boxes are measured; never less than 1. */
const wider = (text, letters) => Math.max(1, [...text].reduce((n, c) => n + (c > '\u2e7f' ? 2 : 1), 0) / letters);
const MARK_WIDE = wider(MARK, 25);
/** The names beside the screws and cables in the picture of step s (calloutsOf in player/src/main.js), when another language writes them in another way: then it is another picture. */
function otherNames(s) {
  if (spoken.own) return [];
  const screws = [...new Set(s.entries.filter((e) => !e.relisted).flatMap((e) => e.units))].filter((ui) => units[ui].kind === 'fastener');
  const inPicture = (nameOf, labelOf) => { const names = screws.map(nameOf); return [...(new Set(names).size > 1 ? names : []), ...s.laid.map(labelOf).filter(Boolean)]; };
  const now = inPicture((ui) => shownAs(units[ui].file, 'fastener').name, (ui) => units[ui].cable.label);
  return JSON.stringify(now) === JSON.stringify(inPicture((ui) => written[ui].name, (ui) => written[ui].label)) ? [] : [now];
}

/** The picture of step i at "start", at "end" or at "out" (what it takes out, at the end of its way): named by everything it depends on. over: see printedOver. */
function stepPicture(i, t, half, over = []) {
  const s = plan.steps[i];
  const key = sha([SIG, 'step', t, half ? 'half' : 'full', STEP_VIEW, s.src.camera || null, idsOf(s.home).sort(),
    s.entries.map((e) => [idsOf(e.units), e.from, e.motion, e.spin, e.relisted, !!e.fromStart, ...(e.via.length ? [e.via] : []), ...(e.beats ? [e.beats] : []), ...(e.out ? ['out'] : [])]), s.labels.map((l) => [idsOf(l.units), l.text]), s.names.map((g) => [g.chapter, g.text]), ...(s.src.closeup === undefined ? [] : [s.src.closeup]), ...(over.length ? [over] : []), ...otherNames(s)]).slice(0, 20);
  return want({ kind: 'step', file: `${half ? 'result' : 'step'}_${key}.png`, i, t, half, over });
}
/** dir: the side it is seen from, in CAD axes, when not the player's usual one (the finished machine, when the manual says its side: cover.view). */
function setPicture(unitIdx, view, what, dir = null) {
  const ids = idsOf(unitIdx).sort();
  const key = sha([SIG, 'set', view, SET_DIR_WORLD, ids, ...(dir ? [dir] : [])]).slice(0, 20);
  return want({ kind: 'set', file: `set_${key}.png`, ids, view, what, ...(dir ? { dir } : {}) });
}
function thumbPicture(i, pos, row) {
  const key = sha([SIG, 'thumb', row.sub ? idsOf(row.units).sort() : [written[row.units[0]].file, (units[row.units[0]].info && units[row.units[0]].info.config) || '']]).slice(0, 20);
  return want({ kind: 'thumb', file: `part_${key}.png`, i, pos, title: row.sub ? null : row.file });
}

const notesOf = (src) => (src.notes || []).filter((n) => n && n.text);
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
      if (row.out) return { sub: false, out: true, thumb, count: row.units.length, units: row.units, file: row.file, unitKind: row.kind, name: g.name, kind: [g.kind, say('taken out')].filter(Boolean).join(', '), key: row.key };
      return { sub: false, thumb, count: row.units.length, units: row.units, file: row.file, unitKind: row.kind, ...g, key: row.key };
    });
    const bigPart = s.entries.some((e) => e.motion === 'slide' && e.units.some((ui) => !SMALL_KINDS.has(units[ui].kind)));
    const nothing = !s.home.length && !s.own.length;           // an action with nothing on the bench: no picture, not an empty one
    const over = printedOver(moment === 'out' || (moment === 'end' && s.own.length) ? CAPTION[moment] : '', COMPACT && !FINAL && !approved);
    return {
      i, n: i + 1, id: 's' + (i + 1), src, chapter: src.chapter, rows, action: !s.own.length,
      optional: optionalOf(plan.chapters.get(src.chapter)),      // null, or the condition of an optional chapter
      main: nothing ? null : stepPicture(i, moment, false, over), mainT: moment,
      result: !COMPACT && travels && bigPart ? stepPicture(i, 'end', true) : null,     // the compact layout has no room for it
      proposed: !FINAL && !approved, turn: turnOf(plan, i, upOf(parts)),
      doubts: FINAL || approved ? [] : seriousFlags(src).map((d) => ({ label: say('Open doubt: {what}', { what: d.label }), text: cap(word(d.text)) })),
      tools: (src.tools || []).slice(), notes: notesOf(src).map((n, k) => ({ ...n, original: notesOf(source.steps[i])[k].text })), photos: (src.pictures || []).filter((p) => p && p.file), links: linksOf(src),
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
    const built = plan.steps.slice(0, need.last + 1).some((s) => s.own.length);      // before the first part is put down a step may show what is to come: that is nothing finished
    return {
      id, anchor: 'c' + chapterNo(id), no: chapterNo(id), title: chapterTitle(id), steps: mine, allSteps: need.steps, first: need.first, last: need.last,
      optional: optionalOf(plan.chapters.get(id)),
      built, rows, tools: need.tools, picture: built && end.home.length + end.own.length ? setPicture([...end.home, ...end.own.filter((ui) => !end.taken.includes(ui))], CHAPTER_VIEW, 'chapter ' + id) : null,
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
    need.set(row.key, { group: groupOf(written[row.units[0]], row.unitKind), thumb: row.thumb, count: row.count, name: row.name, kind: row.kind, plain: row.plain, cad: row.cad, was: written[row.units[0]], file: row.file, first: st.n, steps: [[st.n, row.count]], unit: row.units[0], unitKind: row.unitKind });
  }
  // parts that only optional chapters use: the list of what you need says how many of each are for them
  const optStep = new Set(steps.filter((s) => s.optional !== null).map((s) => s.n));
  let optionalParts = 0;
  for (const r of need.values()) if (r.steps) { r.optional = r.steps.reduce((n, [sn, k]) => n + (optStep.has(sn) ? k : 0), 0); optionalParts += r.optional; }
  const groups = GROUPS.map((g) => {
    const rows = [...need.values()].filter((r) => r.group === g.key);
    if (g.key === 'screw') rows.sort((a, b) => { const x = screwSize(a.was.name, a.was.file), y = screwSize(b.was.name, b.was.file); return x[0] - y[0] || x[1] - y[1] || a.was.name.localeCompare(b.was.name); });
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

/** In the page: draw step `index` at time t, turn the picture into its print form, return it as PNG data. over: see printedOver. */
function pageShot([index, t, T, half, over]) {
  window.__player.keepFree(over || []);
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
  if (T.line) {                                                // a line drawing is as it should be: only count what is drawn, and the grey of the new parts
    let drawn = 0, grey = 0;
    for (let k = 0; k < d.length; k += 4) { if (d[k] < 250) drawn++; if (Math.abs(d[k] - T.line) < 3) grey++; }
    return out(drawn, grey);
  }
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
  return out(drawn, accent);
  function out(drawn, accent) {
    let pic = cv;
    if (half) {
      pic = document.createElement('canvas');
      pic.width = Math.round(w / 2); pic.height = Math.round(h / 2);
      const c2 = pic.getContext('2d');
      c2.imageSmoothingEnabled = true; c2.imageSmoothingQuality = 'high';
      c2.drawImage(cv, 0, 0, pic.width, pic.height);
    }
    return { visible: r.visible, moving: r.moving, ghosts: (r.ghosts || []).length, lens: r.lens && [r.lens.x, r.lens.y, r.lens.r], w: pic.width, h: pic.height, drawn: drawn / (w * h), accent: accent / (w * h), url: pic.toDataURL('image/png') };
  }
}

const linear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const accentLin = [(ACCENT >> 16) & 255, (ACCENT >> 8) & 255, ACCENT & 255].map(linear);
const TONE_ARG = { ...TONE, bg: STAGE_BG, line: LINE ? 191 : 0,      // LINE_ART.parts of the player
  chroma: [accentLin[0] / (accentLin[0] + accentLin[1] + accentLin[2]), accentLin[1] / (accentLin[0] + accentLin[1] + accentLin[2])] };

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
  log(`pictures: ${pictures.size} needed, ${stats.cached} in the cache, ${todo.length} to capture`);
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
        if (attempt < 6) { log(`the player did not open (${String(e.message || e).split('\n')[0]}); trying again in 4 s`); await new Promise((r) => setTimeout(r, 4000)); }
      }
    }
    throw new Error('the player could not be opened: ' + String(lastErr && lastErr.message || lastErr));
  }
  const save = (job, r) => {
    fs.writeFileSync(path.join(cacheDir, job.file), Buffer.from(r.url.split(',')[1], 'base64'));
    meta[job.file] = job.kind === 'thumb' ? {} : { w: r.w, h: r.h, accent: +r.accent.toFixed(5), ghosts: r.ghosts, lens: r.lens };
    stats.captured++;
  };
  const tick = (done, all, what) => { if (done === all || done % 25 === 0) log(`  ${what}: ${done} of ${all}`); };
  const stepsQuery = `steps=data/${stepsFile.split(/[\\/]/).map(encodeURIComponent).join('/')}&capture=1${LINE ? '&pictures=line' : ''}${spoken.query}`;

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
      const r = await page.evaluate(pageShot, [job.i, job.t === 'start' ? s.camEnd : job.t === 'out' ? outMoment(plan, job.i) : 1, TONE_ARG, job.half, job.over]);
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
    const { ctx, page } = await openPage(setJobs[0].view, `steps=data/${rel}&capture=1${LINE ? '&pictures=line' : ''}&ss=${SS}`, DSF, { match: (u) => u.pathname.endsWith('/' + name), body: JSON.stringify(sets) });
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
const plural = (n, one) => `${n} ${n === 1 ? one : one + 's'}`;        // for the console
/** A text of the manual with pieces of HTML in it. make: gives the text for its values; html: the pieces, by the name of the value they stand for. */
function withHtml(make, html) {
  const keys = Object.keys(html), stands = (k) => String.fromCharCode(0xe000 + k);
  return esc(make(Object.fromEntries(keys.map((key, k) => [key, stands(k)])))).replace(/[\ue000-\ue0ff]/g, (c) => html[keys[c.charCodeAt(0) - 0xe000]] ?? c);
}
/** One of the owner's own pictures, whole, inside the page: the folder of the manual stays out of the file. */
function photo(p) {
  return `<figure><img data-file="${esc(p.file)}" src="${pictureData(stepsPath, p.file)}" alt="${esc(p.text || '')}">${p.text ? `<figcaption>${esc(p.text)}</figcaption>` : ''}</figure>`;
}
const img = (file, alt) => `<img src="${cacheName}/${file}" alt="${esc(alt || '')}">`;
const pad2 = (n) => String(n).padStart(2, '0');
const dateOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function modelName() {
  const src = typeof parts.source === 'string' ? parts.source.split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i, '').trim() : '';
  return src || path.basename(data);
}
const NAME = o.title || (typeof doc.title === 'string' && doc.title.trim()) || '';
const TITLE = NAME || (() => { const n = modelName(); return /assembly$/i.test(n) ? say('{name} manual', { name: n }) : say('{name} assembly manual', { name: n }); })();
// On the cover the line above the title says "Assembly manual" already: the title there is the name alone.
const COVER_TITLE = NAME || modelName().replace(/[\s_-]+assembly$/i, '').trim() || TITLE;

/** Behind the kind of a part: how many of them only optional chapters take. */
const optionalNote = (r) => (r.optional ? `${r.kind ? ' \u00b7 ' : ''}${esc(r.optional === r.count ? say('optional') : many(r.optional, '{n} of them optional', '{n} of them optional'))}` : '');
function rowHtml(r, extra = '') {
  return `<div class="row">${img(r.thumb, '')}<span class="qty">${r.count}&nbsp;\u00d7</span><span class="nm">${esc(r.name)}${r.kind || extra ? `<small>${esc(r.kind || '')}${extra}</small>` : ''}</span></div>`;
}

// ------------------------------------------------------------------ from the paper to the 3D steps
const ADDRESS = addressOf(o.address === undefined ? doc : { address: o.address });
if (o.address !== undefined && !ADDRESS) die(`--address: "${o.address}" is not the web address of a page (https://..., without ? and #)`);
warnings.push(...aboutProblems(doc).filter((p) => /^"(address|changes)"/.test(p)).map((p) => 'steps file: ' + p));
/** The address of a step on the web, as a link and a QR code need it; '' for a manual that is not there. */
const webStep = (i) => (ADDRESS ? new URL(addressOf({ address: ADDRESS }, plan.steps[i].src.id, spoken.lang)).href : '');
const UPDATED = (() => { const d = dateOfManual(doc); return d ? say('Updated {day}', { day: day(d) }) : ''; })();
const QR_COVER = 30, QR_CHAPTER = 20;                 // mm, or more: a module is never smaller than half a millimetre

/** A code. side: the edge of the text it stands at; its black part lies on that edge, its quiet zone in the white margin of the page. */
function qrCode(url, mm, side, label) {
  if (o['no-qr']) return '';
  const wide = qrWidth(url, mm), n = qrModules(url).length, quiet = (4 * wide / (n + 8)).toFixed(3);
  return qrSvg(url, { size: `${wide}mm`, cls: 'qr', label }).replace('<svg ', `<svg data-url="${esc(url)}" data-modules="${n}" style="margin-top:-${quiet}mm;margin-${side}:-${quiet}mm" `);
}
function coverAddress() {
  if (!ADDRESS) return '';
  const there = addressOf({ address: ADDRESS }, '', spoken.lang), url = new URL(there).href;
  return `<div class="web">${qrCode(url, QR_COVER, 'left', says.open)}<div><b>${esc(says.open)}</b><a href="${esc(url)}">${esc(there.replace(/^https:\/\//, ''))}</a></div></div>`;
}
/** Beside the picture of a chapter: the code that opens its first step. */
const chapterCode = (c) => (ADDRESS && !o['no-qr'] ? `<a class="web" href="${esc(webStep(c.first))}">${qrCode(webStep(c.first), QR_CHAPTER, 'right', says.chapter)}<span>${esc(says.chapter)}</span></a>` : '');
const stepNumber = (s) => (ADDRESS ? `<a class="num" href="${esc(webStep(s.i))}">${s.n}</a>` : `<div class="num">${s.n}</div>`);

// ------------------------------------------------------------------ screws and small parts, at true size
// mm. wide: the widest that is small hardware; loose: the same for a part that is hardware only by its name; text: what a page needs
// besides the longest drawing; uneven: a nut does not stand in a row with screws so much longer, its name would be far below it;
// edge: room around a drawing for its lines, which are 0.2 and 0.1 wide (manual.css)
const HW = { columns: 6, gap: 4, wide: 60, loose: 30, text: 75, uneven: 40, edge: 0.15 };
const HW_GROUPS = [
  { key: 'nut', title: say('Nuts') }, { key: 'washer', title: say('Washers') }, { key: 'insert', title: say('Inserts') }, { key: 'other', title: say('Other parts') },
];
const HW_NAMES = /\b(stand[- ]?off|spacer|nut|washer|shim|rivet|circlip|insert|stud|bolt|thumb ?screw|threaded rod|(?:retaining|snap) ring|dowel|(?:spring|roll|split|cotter|parallel|clevis) pin)s?\b/i;
const HW_NOT = /\b(holder|trap|plate|jig|tool|cover|box|block|bracket|mount|housing|driver)s?\b/i;
/**
 * What kind of small hardware a row of the parts list is, or '' when it is none. What the manual calls a part counts for more than
 * what the CAD file was taken for: a "washer" may be a bearing by its name, or a screw with a washer on it, and a plain part a standoff.
 * Where the name has no word that is known here, as in another language, the kind of the model counts. A translation changes nothing: what
 * counts are the names as they are written in the steps file (r.was).
 */
function hardwareKind(r) {
  if (r.group === 'screw' || r.group === 'insert') return r.group;
  if (r.group !== 'part' || r.unitKind === 'cable') return '';
  const model = r.unitKind === 'nut' || r.unitKind === 'washer' ? r.unitKind : '', said = `${r.was.name} ${r.was.kind}`;
  const word = (model || !HW_NOT.test(r.was.name)) && HW_NAMES.exec(said), screw = (model ? /\bscrews?\b/i : /(?<!lead |ball )\bscrews?\b.* with\b/i).exec(said);
  if (screw && (word ? screw.index < word.index : model)) return 'screw';
  return word ? (['nut', 'washer', 'insert'].find((k) => k === word[1].toLowerCase()) || 'other') : model;
}
/** What a name says a screw is long, in mm, when its model is not: a drawing at true size would show another screw. null when they agree or the name says nothing. */
function otherLength(name, d) {
  const sizes = (/M\s*\d+(?:[.,]\d+)?((?:\s*[x\u00d7]\s*\d+(?:[.,]\d+)?)+)/i.exec(name) || ['', ''])[1].split(/[x\u00d7]/i), said = parseFloat(sizes[sizes.length - 1].replace(',', '.'));
  if (!(said >= 2)) return null;                                                                // nothing, or the pitch of the thread: "M3 x 0.5"; in "M8 x 1 x 25" the last one counts
  const real = d.length - d.seat, domed = d.headed && !d.seat ? 0.25 * d.width : 0;      // the dome of a raised countersunk head does not count as length
  return real < said - 0.8 || real > said + 0.8 + domed ? said : null;
}
/** The small hardware of the manual with its drawings, similar kinds beside each other: { groups: [{ title, kinds }], large: [kinds that do not fit on a page] }. */
function smallHardware() {
  const rows = M.groups.flatMap((g) => g.rows).filter((r) => r.unit !== undefined).map((r) => ({ ...r, what: hardwareKind(r) })).filter((r) => r.what);
  const shapes = readShapes(glbPath, rows.map((r) => units[r.unit].id)), kinds = [], large = [];
  const plain = (r) => [r.was.name, r.was.kind].map((x) => x.toLowerCase().replace(/\u00d7/g, 'x').replace(/screws?|[^\p{L}\p{N}.,/+]/gu, '')).join('|');      // "M3\u00d78", "M3 x 8 screw": the same name
  for (const r of rows) {
    const shape = shapes.get(units[r.unit].id), d = shape && drawHardware(shape, { screw: r.what === 'screw' });
    if (!d) { warnings.push(`${r.was.name}: the model has no shape for it, it is not among the screws at true size`); undrawn.push(r); continue; }
    if (r.what === 'other' && d.width > HW.loose) continue;                                     // a part of the machine, whatever it is called
    if (d.width > HW.wide || d.length > paper.h - MARGIN.top - MARGIN.bottom - HW.text) { large.push(r); undrawn.push(r); continue; }
    const same = kinds.find((k) => k.what === r.what && plain(k) === plain(r) && sameDrawing(k.d, d));
    if (!same) {
      const long = r.what === 'screw' ? otherLength(r.was.name, d) : null;
      if (long !== null) warnings.push(`${r.was.name} is ${+(d.length - d.seat).toFixed(1)} mm long in the CAD model, its name says ${long} mm: the page of screws at true size says so. Put the right screw in the model, or correct its name`);
      kinds.push({ ...r, d, long, names: [r.name], thread: (/(?:^|[^a-z])M\s*(\d+(?:[.,]\d+)?)/i.exec(r.was.name) || [])[1] });
      continue;
    }
    same.count += r.count; same.optional += r.optional;
    same.steps = [...same.steps, ...r.steps].sort((a, b) => a[0] - b[0]);
    same.kind = same.plain;                                                                     // two files of one screw: nothing to tell apart
    if (!same.names.includes(r.name)) same.names.push(r.name);
  }
  const size = (k) => (k.thread ? parseFloat(k.thread.replace(',', '.')) : Infinity), head = (k) => (k.d.seat ? 0 : k.d.headed ? 1 : 2), half = (x) => Math.round(x * 2), long = (k) => (k.long === null ? k.d.length - k.d.seat : k.long);
  kinds.sort((a, b) => (size(a) - size(b) || 0) || head(a) - head(b) || half(a.d.seat) - half(b.d.seat) || half(a.d.width) - half(b.d.width) || long(a) - long(b) || a.was.name.localeCompare(b.was.name));
  const screws = kinds.filter((k) => k.what === 'screw'), threads = [...new Set(screws.map((k) => k.thread))];
  const groups = [...threads.map((t) => ({ title: t ? say('M{size} screws', { size: t }) : threads.length > 1 ? say('Other screws') : say('Screws'), kinds: screws.filter((k) => k.thread === t) })), ...HW_GROUPS.map((g) => ({ title: g.title, kinds: kinds.filter((k) => k.what === g.key) }))];
  return { groups: groups.filter((g) => g.kinds.length), large };
}
/** One drawing, 1 mm for 1 mm. The line of its outline lies half outside the part, as on any drawing. */
function trueSize(v, what) {
  const [x0, y0, x1, y1] = v.box, e = HW.edge, w = +(x1 - x0 + 2 * e).toFixed(3), h = +(y1 - y0 + 2 * e).toFixed(3);
  return `<svg class="hw" data-hw="${esc(what)}" width="${w}mm" height="${h}mm" viewBox="${+(x0 - e).toFixed(3)} ${+(y0 - e).toFixed(3)} ${w} ${h}"><path class="area" d="${v.fill}"/>${v.drive ? `<path class="drive" d="${v.drive}"/>` : ''}${v.thin ? `<path class="thin" d="${v.thin}"/>` : ''}<path class="strong" d="${v.strong}"/></svg>`;
}
function hardwareCell(k, id, top, seat, below) {
  const steps = [...new Set(k.steps.map(([n]) => n))], link = (n) => `<a href="#s${n}">${n}</a>`;
  const where = steps.length <= 4 ? withHtml((v) => many(steps.length, 'Step {steps}', 'Steps {steps}', v), { steps: steps.map(link).join(', ') }) : withHtml((v) => many(steps.length, '{n} steps, the first is {first}', '{n} steps, the first is {first}', v), { first: link(steps[0]) });
  return `<div class="kind" style="grid-column:span ${k.span}"><div class="from above" style="height:${top}mm">${trueSize(k.d.top, id + ' top')}</div><div class="from" style="height:${seat + below}mm;padding-top:${+(seat - k.d.seat).toFixed(3)}mm">${trueSize(k.d.side, id + ' side')}</div>
    <div class="qty">${k.count}&nbsp;\u00d7</div><div class="nm">${k.names.map(esc).join('<br>')}${k.kind || k.optional ? `<small>${esc(k.kind)}${optionalNote(k)}</small>` : ''}</div>${k.long === null ? '' : `<div class="odd">${esc(say('Drawn {size} mm long, as in the CAD model', { size: +(k.d.length - k.d.seat).toFixed(1) }))}</div>`}<div class="where">${where}</div></div>`;
}
/** A line of 50 mm and one of 2 inches: what the printer made of them says whether the drawings have their true size. */
function rulers() {
  const ruler = (cls, long, unit, ticks, name) => `<svg class="ruler ${cls}" width="${long + 8}mm" height="9mm" viewBox="-2 -5.5 ${long + 8} 9"><path class="base" d="M0 0H${long}"/><path d="${ticks.map(([x, h]) => `M${+x.toFixed(4)} 0v${-h}`).join('')}"/>${Array.from({ length: Math.round(long / unit) + 1 }, (_, k) => `<text x="${k * unit}" y="2.9">${cls === 'mm' ? k * unit : k}</text>`).join('')}<text class="unit" x="${long + 1.6}" y="0">${name}</text></svg>`;
  return ruler('mm', 50, 10, Array.from({ length: 51 }, (_, k) => [k, k % 10 ? (k % 5 ? 1.5 : 2.4) : 3.4]), 'mm') + ruler('inch', 50.8, 25.4, Array.from({ length: 33 }, (_, k) => [k * 25.4 / 16, k % 16 ? (k % 8 ? (k % 4 ? 1 : 1.6) : 2.4) : 3.4]), esc(say('inch')));
}
let hardware = null;                                  // what the pages of the small hardware show, for the report
const undrawn = [];                                   // and what is small hardware, but too large for them or without a shape
function hardwareBlocks() {
  const { groups, large } = o['no-hardware'] ? { groups: [], large: [] } : smallHardware();
  if (!groups.length) return null;
  hardware = [];
  const room = paper.w - 2 * MARGIN.x, column = (room + HW.gap) / HW.columns, rows = [];
  let row = null, free = 0, tall = 0;
  for (const g of groups) {                            // a group starts in the row of the one before when the whole of it finds room there, or would on no row
    for (const k of g.kinds) k.span = Math.min(HW.columns, Math.ceil((Math.max(k.d.width, k.d.top.box[3] - k.d.top.box[1]) + 2 * HW.edge + HW.gap) / column));
    const need = g.kinds.reduce((n, k) => n + k.span, 0), high = Math.max(...g.kinds.map((k) => k.d.length));
    if (row && ((need > free && (need <= HW.columns || free < 2)) || Math.abs(high - tall) > HW.uneven)) row = null;
    tall = row ? Math.max(tall, high) : high;
    let part = null;
    for (const k of g.kinds) {
      if (!row || k.span > free) { row = []; rows.push(row); free = HW.columns; part = null; }
      if (!part) { part = { title: g.title, kinds: [], span: 0 }; row.push(part); }
      part.kinds.push(k); part.span += k.span; free -= k.span;
    }
  }
  const high = (l, f) => +Math.max(...l.map(f)).toFixed(3);
  const html = rows.map((parts) => {
    const all = parts.flatMap((p) => p.kinds), top = high(all, (k) => k.d.top.box[3] - k.d.top.box[1] + 2 * HW.edge), seat = high(all, (k) => k.d.seat), below = high(all, (k) => k.d.length - k.d.seat + 2 * HW.edge);
    return `<div class="hwrow">${parts.map((p) => `<div class="hwgroup" style="grid-column:span ${p.span};--span:${p.span}"><h2>${esc(p.title)}</h2>${p.kinds.map((k) => { hardware.push(k); return hardwareCell(k, String(hardware.length), top, seat, below); }).join('')}</div>`).join('')}</div>`;
  });
  return { html, large };
}

/** Words on the pages that check_pdf.py looks for, as they are printed. */
const says = {
  hardware: say('Screws and small parts, at true size'), drawn: say('Drawn from the CAD model. Lay a screw on the paper to see which one it is.'), measure: say('Print at 100 % (actual size), then measure this line: it must be 50 mm long.'),
  open: say('Open this manual in 3D'), chapter: say('This chapter in 3D'), proposal: say('Proposal, not checked'), mark: MARK,
  doubts: seriousFlags({ flags: ['BLOCKED: x', 'CANNOT REACH: x', 'CLOSED IN: x', 'NOT HELD: x'] }).map((d) => say('Open doubt: {what}', { what: d.label })), unchecked: uncheckedWords(spoken),
  // steps without parts keep their text, so nobody could guess that the others had one
  short: !COMPACT || !M.steps.some((s) => !s.action && s.src.text) ? '' : ADDRESS ? say('Short edition: the texts of most steps are left out. The full text is in the manual in 3D and in the full PDF.') : say('Short edition: the texts of most steps are left out. The full text is in the full PDF.'),
};
function buildHtml(made) {
  const stepsStat = fs.statSync(stepsPath);
  const fromLine = say('{file}, last changed {date}, sha1 {sum}', { file: `${path.basename(data)}/${stepsFile.replace(/\\/g, '/')}`, date: `${dateOf(stepsStat.mtime)} ${pad2(stepsStat.mtime.getHours())}:${pad2(stepsStat.mtime.getMinutes())}`, sum: sha(stepsRead.text).slice(0, 10) });
  const proposal = M.proposed > 0;
  const total = M.steps.length;
  const state = { all: total, doubts: M.doubts }, propLine = !proposal ? '' : M.proposed === total
    ? (M.doubts ? many(total, 'All {n} steps are proposed and not checked yet, {doubts} of them with an open doubt.', 'All {n} steps are proposed and not checked yet, {doubts} of them with an open doubt.', state) : many(total, 'All {n} steps are proposed and not checked yet.', 'All {n} steps are proposed and not checked yet.'))
    : M.doubts ? many(M.proposed, '{n} of {all} steps are proposed and not checked yet, {doubts} of them with an open doubt.', '{n} of {all} steps are proposed and not checked yet, {doubts} of them with an open doubt.', state) : many(M.proposed, '{n} of {all} steps are proposed and not checked yet.', '{n} of {all} steps are proposed and not checked yet.', state);
  const screws = (M.groups.find((g) => g.key === 'screw') || { count: 0 }).count;
  const band = (attrs, blocks) => `<section class="band${attrs.cls ? ' ' + attrs.cls : ''}"${attrs.cols ? ` data-cols="${attrs.cols}"` : ''}${attrs.head != null ? ` data-head="${esc(attrs.head)}"` : ''}${attrs.newpage ? ' data-newpage="1"' : ''}${attrs.bare ? ' data-bare="1"' : ''}${attrs.need ? ` data-need="${attrs.need}"` : ''}${attrs.gap != null ? ` data-gap="${attrs.gap}"` : ''}${attrs.again ? ` data-least="2" data-again="${esc(say('{group}, continued', { group: attrs.again }))}"` : ''}${attrs.tail ? ' data-tail="1"' : ''}>\n${blocks.join('\n')}\n</section>`;
  const bands = [], { unchecked } = says, chapters = M.chapters.length, partsLine = screws ? many(screws, '{parts}, of which {n} screw', '{parts}, of which {n} screws', { parts: M.placed }) : number(M.placed);
  const needHead = say('What you need'), smallHead = say('Screws and small parts'), listHead = say('Screw checklist'), partsOf = (n) => many(n, '{n} part', '{n} parts');

  // cover
  bands.push(band({ bare: true, head: '' }, [`<div class="cover" id="cover">
  <div class="kicker">${esc([say('Assembly manual'), ...(PIECE ? [say('excerpt')] : []), ...(COMPACT ? [say('compact')] : [])].join(' \u00b7 '))}</div>
  <h1>${esc(COVER_TITLE)}</h1>${UPDATED ? `
  <p class="updated">${esc(UPDATED)}</p>` : ''}${says.short ? `
  <p class="short">${esc(says.short)}</p>` : ''}
  <div class="rule"></div>
  <div class="pic">${img(M.cover, say('The finished machine'))}</div>
  ${proposal ? `<div class="proposal"><b>${esc(says.proposal)}</b>${esc(propLine)} ${esc(say('The steps were proposed by software from the CAD model. Build from this only together with someone who knows the machine.'))}</div>` : ''}${unchecked ? `
  <div class="translated"><b>${esc(unchecked.label)}</b>${esc(unchecked.text)}</div>` : ''}
  ${coverAddress()}
  <dl>
    <dt>${esc(UPDATED ? say('PDF made') : say('Date'))}</dt><dd>${dateOf(made)}</dd>
    <dt>${esc(say('Steps'))}</dt><dd>${esc(PIECE ? many(chapters, "{steps} of the manual's {all} steps ({first} to {last}) in {n} chapter", "{steps} of the manual's {all} steps ({first} to {last}) in {n} chapters", { steps: total, all: N, first: M.steps[0].n, last: M.steps[total - 1].n }) : many(chapters, '{steps} in {n} chapter', '{steps} in {n} chapters', { steps: total }))}</dd>
    <dt>${esc(say('Parts'))}</dt><dd>${esc(partsLine)}</dd>
    <dt>${esc(say('Made from'))}</dt><dd>${esc(fromLine)}</dd>
  </dl>
</div>`]));

  // contents
  const tl = (cls, n, title, ref, st) => `<a class="tl ${cls}" href="#${ref}">${n !== '' ? `<span class="n">${esc(n)}</span>` : ''}<span class="t">${esc(title)}</span>${st ? `<span class="st">${esc(st)}</span>` : ''}<span class="dots"></span><span class="p" data-pageref="${ref}"></span></a>`;
  bands.push(band({ head: say('Contents'), newpage: true }, [`<div class="sect" id="contents"><h1>${esc(say('Contents'))}</h1>${proposal ? `<p>${esc(propLine)} ${esc(say('Steps with an open doubt are marked.'))}</p>` : ''}</div>`]));
  const toc = [tl('front', '', say('What you need: tools and parts'), 'need')], small = hardwareBlocks();
  if (small) toc.push(tl('front', '', says.hardware, 'hardware'));
  for (const c of M.chapters) {
    toc.push(`<div data-keep="next">${tl('ch', c.no + '.', c.title, c.anchor, c.optional !== null ? say('optional') : '')}</div>`);
    for (const s of c.steps) toc.push(tl('st', String(s.n), s.src.title || s.src.id, s.id, s.doubts.length ? say('open doubt') : ''));
  }
  if (screws) toc.push(`<div style="margin-top:2.2mm">${tl('front', '', listHead, 'checklist')}</div>`);
  bands.push(band({ head: say('Contents'), cols: 2, gap: 0.9, cls: 'toc' }, toc));

  // what you need
  const kinds = M.groups.reduce((n, g) => n + (g.key === 'sub' ? 0 : g.rows.length), 0), toLay = { tools: many(M.tools.length, '{n} tool', '{n} tools'), parts: partsOf(M.placed), first: M.steps[0].n, last: M.steps[total - 1].n };
  const layOut = [PIECE ? many(kinds, 'For steps {first} to {last}: {tools} and {parts} of {n} kind. Lay them out before you start; each chapter lists its own share again.', 'For steps {first} to {last}: {tools} and {parts} of {n} kinds. Lay them out before you start; each chapter lists its own share again.', toLay)
    : many(kinds, '{tools} and {parts} of {n} kind. Lay them out before you start; each chapter lists its own share again.', '{tools} and {parts} of {n} kinds. Lay them out before you start; each chapter lists its own share again.', toLay),
  ...(M.optionalParts ? [many(M.optionalParts, '{n} part is only for optional chapters and marked so.', '{n} parts are only for optional chapters and marked so.')] : [])].join(' ');
  bands.push(band({ head: needHead, newpage: true }, [`<div class="sect" id="need"><h1>${esc(needHead)}</h1><p>${esc(layOut)}</p></div>`]));
  if (M.tools.length) {
    bands.push(band({ head: needHead, need: 22, cls: 'sub' }, [`<div class="subhead"><h2>${esc(say('Tools'))}</h2><small>${esc(toLay.tools)}</small></div>`]));
    bands.push(band({ head: needHead, cols: 3, gap: 0, again: say('Tools') }, M.tools.map(([t, n]) => `<div class="row tool"><span class="nm">${esc(toolLabel(t))}<small>${esc(many(n, '{n} step', '{n} steps'))}</small></span></div>`)));
  }
  for (const g of M.groups) {
    bands.push(band({ head: needHead, need: 30, cls: 'sub' }, [`<div class="subhead"><h2>${esc(g.title)}</h2><small>${esc(many(g.rows.length, '{pieces}, {n} kind', '{pieces}, {n} kinds', { pieces: many(g.count, '{n} piece', '{n} pieces') }))}</small></div>`]));
    bands.push(band({ head: needHead, cols: 3, gap: 1.2, again: g.title, tail: g === M.groups.at(-1) }, g.rows.map((r) => rowHtml(r, optionalNote(r)))));
  }
  const missing = plan.missing.length, sum = many(M.placed, '{n} part in total', '{n} parts in total');
  const inAll = (v) => (PIECE ? say('{total} for these steps. The whole model has {all}.', { all: units.length, ...v })
    : missing ? many(missing, '{total}. The model has {all}: {n} unit is not placed by any step.', '{total}. The model has {all}: {n} units are not placed by any step.', { all: units.length, ...v }) : say('{total}, the whole model.', v));
  Object.assign(says, { lists: [say('Tools'), ...M.groups.map((g) => g.title)], again: [say('Tools'), ...M.groups.map((g) => g.title)].map((group) => say('{group}, continued', { group })), parts: partsLine, total: sum, all: inAll({ total: sum }) });
  bands.push(band({ head: needHead }, [`<div class="total" id="total">${withHtml(inAll, { total: `<b>${esc(sum)}</b>` })}</div>`]));

  // the small hardware, at true size
  if (small) {
    bands.push(band({ head: smallHead, newpage: true }, [`<div class="sect" id="hardware"><h1>${esc(says.hardware)}</h1><p>${esc(says.drawn)}</p></div>`, `<div class="measure"><p>${esc(says.measure)}</p><div>${rulers()}</div></div>`]));
    bands.push(band({ head: smallHead, gap: 7 }, small.html));
    if (small.large.length) bands.push(band({ head: smallHead, need: 8 }, [`<p class="toolarge">${esc(say('Too large for this page: {names}.', { names: small.large.map((r) => r.name).join(', ') }))}</p>`]));
  }

  // chapters and their steps
  for (const c of M.chapters) {
    const head = `${c.no}. ${c.title}`;
    const partial = c.steps.length < c.allSteps;
    const subs = c.rows.filter((r) => r.sub), others = c.rows.filter((r) => !r.sub), range = { first: c.first + 1, last: c.last + 1 };
    const about = [say('Chapter {n} of {all}', { n: c.no, all: chapterOrder.length }), c.last > c.first ? many(c.allSteps, '{n} step ({first} to {last})', '{n} steps ({first} to {last})', range) : many(c.allSteps, '{n} step ({first})', '{n} steps ({first})', range),
      ...(partial ? [many(c.steps.length, '{n} printed here', '{n} printed here')] : []), ...(c.bench ? [say('built on the bench')] : []), ...(c.optional !== null ? [say('optional')] : [])];
    /** Where a sub-assembly was built, behind its name: the chapter when the name does not say it, the page when it is printed here. */
    const from = (r) => {
      const page = M.chapters.some((x) => x.id === r.chapter) ? { page: `<span data-pageref="c${chapterNo(r.chapter)}"></span>` } : null, n = chapterNo(r.chapter);
      if (!page) return r.named ? ' \u00b7 ' + esc(say('chapter {n}', { n })) : '';
      return ' \u00b7 ' + withHtml((v) => (r.named ? say('chapter {n}, page {page}', { n, ...v }) : say('page {page}', v)), page);
    };
    bands.push(band({ head, newpage: true }, [`<div class="chapter" id="${c.anchor}">
  <div class="kicker">${esc(about.join(' \u00b7 '))}</div>
  <h1>${esc(c.title)}</h1>
  ${c.optional !== null ? `<p class="optional"><b>${esc(say('Optional'))}</b>${esc(c.optional)}</p>` : ''}
  <div class="open${c.picture ? '' : ' nopic'}${chapterCode(c) ? ' code' : ''}">
    ${c.picture ? `<div><div class="pic">${img(c.picture, say('The finished chapter'))}</div><div class="cap">${esc(c.bench ? say('When this chapter is finished (on the bench)') : say('When this chapter is finished'))}</div></div>` : ''}
    <div class="facts">
      ${c.tools.length ? `<div><div class="lbl">${esc(say('Tools'))}</div><div class="chips">${c.tools.map((t) => `<span>${esc(toolLabel(t))}</span>`).join('')}</div></div>` : ''}
      ${subs.length ? `<div><div class="lbl">${esc(say('Brought in finished'))}</div>${subs.map((r) => `<div>${esc(r.line)}${from(r)}</div>`).join('')}</div>` : ''}
      <div><div class="lbl">${esc(say('Parts'))}</div>${esc(others.length ? many(others.length, '{parts} of {n} kind, listed below.', '{parts} of {n} kinds, listed below.', { parts: partsOf(others.reduce((n, r) => n + r.count, 0)) }) : c.rows.length ? say('No new parts: this chapter only joins what is already built.') : c.built ? say('No parts: this chapter is work on what is already built.') : say('No parts: nothing is put together yet.'))}</div>
    </div>
    ${chapterCode(c)}
  </div>
</div>`]));
    if (others.length) bands.push(band({ head, cols: 3, gap: 1, cls: 'chrows' }, others.map((r) => rowHtml(r))));
    bands.push(band({ head, cols: COMPACT ? 2 : 1, gap: COMPACT ? 3.5 : 5, need: 40 }, c.steps.map((s) => stepHtml(s))));
  }

  // screw checklist
  const sg = M.groups.find((g) => g.key === 'screw');
  if (sg) {
    bands.push(band({ head: listHead, newpage: true }, [`<div class="sect" id="checklist"><h1>${esc(listHead)}</h1><p>${esc(many(sg.rows.length, '{screws} of {n} size. Every box is one step: tick it when its screws are in. The number after \u00d7 is how many that step takes.', '{screws} of {n} sizes. Every box is one step: tick it when its screws are in. The number after \u00d7 is how many that step takes.', { screws: many(sg.count, '{n} screw', '{n} screws') }))}</p></div>`]));
    bands.push(band({ head: listHead, gap: 0 }, sg.rows.map((r) => `<div class="check"><div class="nm">${esc(r.name)}<small>${esc(many(r.steps.length, '{count} in {n} step', '{count} in {n} steps', { count: r.count }))}${r.cad ? '<br>' + esc(r.cad) : ''}</small></div><div class="use">${r.steps.map(([n, k]) => `<span><i></i>${esc(say('step {n} \u00d7{count}', { n, count: k }))}</span>`).join('')}</div></div>`)));
  }

  const css = ['manual.css', ...(spoken.plain ? [] : ['language.css'])].map((f) => fs.readFileSync(path.join(here, 'print', f), 'utf8')).join('\n');      // English keeps the layout it is measured for
  const js = fs.readFileSync(path.join(here, 'print', 'paginate.js'), 'utf8');
  const picH = +(paper.picW * STEP_VIEW.height / STEP_VIEW.width).toFixed(2);
  const vars = `--pw:${paper.w}mm;--ph:${paper.h}mm;--mx:${MARGIN.x}mm;--mt:${MARGIN.top}mm;--mb:${MARGIN.bottom}mm;--pic-w:${paper.picW}mm;--pic-h:${picH}mm;--pic-ar:${STEP_VIEW.width}/${STEP_VIEW.height};--chap-w:86mm;--chap-h:${(86 * CHAPTER_VIEW.height / CHAPTER_VIEW.width).toFixed(2)}mm`;
  const pageMeta = {
    title: TITLE,
    footLeft: proposal ? says.proposal : '',
    footMid: `${UPDATED ? UPDATED + ' \u00b7 ' : ''}${proposal ? many(M.proposed, '{n} of {all} steps proposed, {doubts} with an open doubt', '{n} of {all} steps proposed, {doubts} with an open doubt', state) + ' \u00b7 ' : ''}${path.basename(data)}/${stepsFile.replace(/\\/g, '/')}${UPDATED ? '' : ' \u00b7 ' + dateOf(made)}`,
  };
  return `<!DOCTYPE html>
<html lang="${spoken.code}" style="${vars}"><head><meta charset="utf-8"><title>${esc(TITLE)}</title>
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

/** What a step brings in as one piece: what it is, where it was built, how many parts it has. */
function broughtIn(r) {
  const printed = M.chapters.some((x) => x.id === r.chapter), v = { thing: esc(r.phrase), origin: esc(r.origin), parts: esc(r.parts), page: `<span data-pageref="c${chapterNo(r.chapter)}"></span>` };
  return withHtml((x) => (r.origin ? (printed ? say('{thing}, {origin} (page {page}): {parts} as one piece.', x) : say('{thing}, {origin}: {parts} as one piece.', x))
    : printed ? say('{thing} (page {page}): {parts} as one piece.', x) : say('{thing}: {parts} as one piece.', x)), v);
}
function stepHtml(s) {
  const src = s.src;
  const notes = [];
  for (const r of s.rows) if (r.sub) notes.push(`<li class="info from"><b>${esc(say('Brings in'))}</b>${broughtIn(r)}</li>`);
  // a warning that nobody has checked in this language has the words of the original under it
  const original = (n) => (spoken.unchecked && n.original !== n.text ? `<small class="original" lang="${spoken.original}">${esc(n.original)}</small>` : '');
  for (const n of s.notes) notes.push(n.kind === 'warning' ? `<li class="warning"><b>${esc(say('Warning'))}</b>${esc(n.text)}${original(n)}</li>` : `<li class="info"><b>${esc(n.kind === 'info' ? say('Info') : say('Note'))}</b>${esc(n.text)}</li>`);
  for (const d of s.doubts) notes.push(`<li class="doubt"><b>${esc(d.label)}</b>${esc(d.text)}</li>`);
  // a step without parts (an action) has no parts list and nothing "in place"; with nothing on the bench it has no picture either
  const pic = s.main ? `<div class="pic">${img(s.main, s.action ? say('Step {n}: what is there at this step', s) : s.mainT === 'start' ? say('Step {n}: the parts before they go in', s) : s.mainT === 'out' ? say('Step {n}: the parts that are taken out', s) : say('Step {n}: the parts in place', s))}${(s.mainT === 'end' && !s.action) || s.mainT === 'out' ? `<span class="cap">${esc(CAPTION[s.mainT])}</span>` : ''}${s.proposed && COMPACT ? `<span class="mark inpic">${esc(MARK)}</span>` : ''}</div>` : '';
  const side = [
    s.rows.length ? `<div class="lbl">${esc(say('Parts'))}</div><div class="rows">${s.rows.map((r) => rowHtml(r)).join('')}</div>` : '',
    s.tools.length ? `<div class="tools"><div class="lbl">${esc(say('Tools'))}</div><div class="chips">${s.tools.map((t) => `<span>${esc(toolLabel(t))}</span>`).join('')}</div></div>` : '',
    s.result ? `<div class="res"><div class="lbl">${esc(say('Result'))}</div><div class="result">${img(s.result, say('Step {n}: the result', s))}</div></div>` : '',
  ].filter(Boolean);
  return `<article class="step${s.action ? ' action' : ''}" id="${s.id}" data-step="${esc(src.id)}">
  <div class="head">${stepNumber(s)}<div><h2>${esc(src.title || src.id)}</h2>${s.turn ? `<p class="turn">${TURN_ICON}<span>${esc(s.turn)}</span></p>` : ''}${s.optional !== null ? `<p class="optional"><b>${esc(say('Optional'))}</b>${esc(s.optional)}</p>` : ''}${src.text ? `<p class="text">${esc(src.text)}</p>` : ''}${s.links.map((x) => `<p class="link"><a href="${esc(x.url)}">${esc(x.text)}</a>${x.text === x.address ? '' : `: ${esc(x.address)}`}</p>`).join('')}</div>${s.proposed && (!COMPACT || !pic) ? `<div class="mark">${esc(MARK)}</div>` : ''}</div>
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
  + (paper.name === 'A4' ? '' : '-' + paper.name.toLowerCase()) + (COMPACT ? '-compact' : '') + (FINAL ? '-final' : '') + (LINE ? '-line' : '');
const base = String(o.name || 'manual').replace(/[^\w.-]+/g, '_') + spoken.suffix + suffix;
const pdfPath = path.join(outDir, base + '.pdf');
const htmlPath = path.join(outDir, base + '.html');
const reportPath = path.join(outDir, base + '.json');

log(`${TITLE}: ${plural(M.steps.length, 'step')}${PIECE ? ` of ${N}` : ''} in ${plural(M.chapters.length, 'chapter')}, ${paper.name}${COMPACT ? ', compact' : ''}${FINAL ? ', final' : ''}${LINE ? ', line drawings' : ''}${spoken.own ? '' : `, in ${spoken.code}`}; ${M.proposed} proposed, ${M.doubts} with an open doubt`);
let server = null, browser = null, failed = null;
const report = { made: new Date().toISOString(), title: TITLE, steps_file: stepsPath, paper: paper.name, margin: MARGIN.x, compact: COMPACT, final: FINAL, line: LINE, piece: PIECE, language: spoken.code };
try {
  ({ server } = await listen(createServer({ data, readOnly: true })));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser = await launch(null, { headless: !o.headed });
  if (SIG !== baseSig()) { SIG = baseSig(); M = describe(); }       // the player was rebuilt since this tool started
  await capturePictures(browser, url);
  const missing = [...pictures.keys()].filter((f) => !fs.existsSync(path.join(cacheDir, f)));
  if (missing.length) throw new Error(`${missing.length} pictures are missing after the capture: ${missing.slice(0, 5).join(', ')}`);

  log('laying out the pages');
  const made = new Date();
  fs.writeFileSync(htmlPath, buildHtml(made), 'utf8');
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 1300 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e)));
  page.on('requestfailed', (r) => pageErrors.push(`could not load ${r.url()}`));
  await page.emulateMedia({ media: 'print' });
  /** Open the page and turn it into pages of paper. tight: the ids of steps that have to take less room (language.css). */
  const layOut = async (tight = []) => {
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const broken = await page.evaluate(() => [...document.images].filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.dataset.file || i.getAttribute('src')));
    if (broken.length) throw new Error(`${broken.length} pictures did not load: ${broken.slice(0, 5).join(', ')}`);
    // the owner's own pictures are never printed larger than their pixels allow: 200 dots per inch
    await page.evaluate(() => { for (const i of document.querySelectorAll('.photos img')) i.style.maxWidth = `min(100%, ${(i.naturalWidth * 25.4 / 201).toFixed(2)}mm)`; });
    await page.evaluate((ids) => { for (const id of ids) document.getElementById(id).classList.add('tight'); }, tight);
    return page.evaluate(() => window.paginate(window.__meta));
  };
  let lay = await layOut();
  // a step that fills a page in English does not fit on one in a language with longer words: what is cut off may be a warning, and its photos get too small
  const long = spoken.plain ? [] : [...lay.tall, ...lay.tiny].filter((id) => M.steps.some((s) => s.id === id));
  if (long.length) lay = await layOut(long);
  if (pageErrors.length) throw new Error('the layout page reported errors:\n  ' + pageErrors.join('\n  '));
  // paginate.js numbers the pages in English
  if (!spoken.plain) await page.evaluate((texts) => { for (const f of document.querySelectorAll('.page > footer .fr')) f.textContent = texts[f.closest('.page').dataset.n - 1]; }, Array.from({ length: lay.pages }, (_, k) => say('Page {n} of {all}', { n: k + 1, all: lay.pages })));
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

  // where the drawings at true size, the ruler and the codes ended up, in mm from the top left corner of their page: for check_pdf.py
  const placed = await page.evaluate(() => [...document.querySelectorAll('#pages svg.hw, #pages svg.ruler, #pages svg.qr')].map((e) => {
    const p = e.closest('.page'), a = p.getBoundingClientRect(), b = e.getBoundingClientRect(), mm = (x) => +(x * 25.4 / 96).toFixed(3);
    return { hw: e.dataset.hw || null, url: e.dataset.url || null, modules: +e.dataset.modules || 0, ruler: e.classList.contains('ruler') ? (e.classList.contains('mm') ? 50 : 50.8) : 0, page: +p.dataset.n, at: [b.left - a.left, b.top - a.top, b.width, b.height].map(mm) };
  }));
  const faint = M.steps.filter((s) => meta[s.main] && s.rows.length && meta[s.main].accent < 0.0004).map((s) => s.n);
  if (faint.length) warnings.push(`in the picture of step(s) ${faint.join(', ')} the arriving parts cover almost nothing: they are hidden or very small`);
  log(`printing ${lay.pages} pages to PDF`);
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
    log(`one PDF per chapter: ${chapterPdfs.length} files`);
  }
  await ctx.close();
  if (!o['keep-html']) fs.rmSync(htmlPath, { force: true });

  Object.assign(report, {
    pdf: pdfPath, pages: lay.pages, bytes: fs.statSync(pdfPath).size, seconds: +secs(),
    lowest_dpi: Math.round(Math.min(...dpi.map((d) => d.dpi))), pictures: { needed: pictures.size, captured: stats.captured, cached: stats.cached },
    proposal: M.proposed > 0, proposed: M.proposed, open_doubts: M.doubts,
    model_units: units.length, parts_listed: M.placed, unplaced: plan.missing,
    groups: M.groups.map((g) => ({ key: g.key, group: g.title, pieces: g.count, rows: g.rows.map((r) => ({ name: r.name, kind: r.kind, count: r.count })) })),
    tools: M.tools.map(([t, n]) => ({ tool: t, shown: toolLabel(t), steps: n })),
    chapters: M.chapters.map((c) => ({ id: c.id, no: c.no, title: c.title, page: lay.where[c.anchor], steps: c.steps.length })),
    steps: M.steps.map((s) => ({
      n: s.n, id: s.src.id, title: s.src.title || '', page: lay.where[s.id], picture: s.mainT, result: !!s.result, proposed: s.proposed, doubts: s.doubts.length,
      action: s.action, optional: s.optional !== null, mount: s.rows.some((r) => r.sub), only_screws: s.rows.length > 0 && s.rows.every((r) => !r.sub && r.unitKind === 'fastener'),
      see_through: (meta[s.main] || {}).ghosts || 0, accent_share: (meta[s.main] || {}).accent ?? null, closeup: (meta[s.main] || {}).lens || null, main: s.main,
    })),
    page_images: pageImages,
    front: { contents: lay.where.contents, need: lay.where.need, total: lay.where.total, hardware: lay.where.hardware || null, checklist: lay.where.checklist || null },
    address: ADDRESS ? addressOf({ address: ADDRESS }, '', spoken.lang) : null, updated: UPDATED || null, says,
    codes: placed.filter((x) => x.url).map(({ url, modules, page, at }) => ({ url, modules, page, at })), rulers: placed.filter((x) => x.ruler).map(({ ruler, page, at }) => ({ mm: ruler, page, at })),
    hardware: (hardware || []).map((k, i) => {
      const where = (view) => placed.find((x) => x.hw === `${i + 1} ${view}`), mm = (v) => [v.box[2] - v.box[0], v.box[3] - v.box[1]].map((x) => +x.toFixed(3));
      return { name: k.names.join(' / '), kind: k.kind, group: k.group, what: k.what, file: k.file, count: k.count, length: +k.d.length.toFixed(3), width: +k.d.width.toFixed(3), seat: k.d.seat, page: where('side').page, side: { mm: mm(k.d.side), at: where('side').at }, top: { mm: mm(k.d.top), at: where('top').at } };
    }),
    undrawn: undrawn.map((r) => ({ name: r.name, group: r.group, count: r.count })), page_heads: lay.heads, chapter_pdfs: chapterPdfs, warnings,
  });
  // The cache: pictures made with another model or another build of the player can never be used again and go at once;
  // the others (of another piece, another layout) go when nobody has used them for 30 days.
  let removed = 0;
  const OURS = /^(step|result|set|part)_[0-9a-f]{20}\.png$/;          // a folder named "cache" may hold other people's files
  for (const f of fs.readdirSync(cacheDir)) {
    if (f === path.basename(indexPath) || pictures.has(f) || !OURS.test(f)) continue;
    const p = path.join(cacheDir, f);
    const age = Date.now() - fs.statSync(p).mtimeMs;
    if (!meta[f] && age < 36e5) continue;              // another run beside this one has just made it: it writes it into the list when it is done
    if (!meta[f] || meta[f].sig !== SIG || age > 30 * 864e5) { fs.rmSync(p, { force: true }); delete meta[f]; removed++; }
  }
  if (removed) { fs.writeFileSync(indexPath, JSON.stringify(meta)); log(`removed ${removed} pictures from the cache that can no longer be used`); }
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
log(`done: ${pdfPath}`);
log(`${report.pages} pages, ${(report.bytes / 1048576).toFixed(1)} MB, pictures at ${report.lowest_dpi} dpi or more, ${stats.captured} captured and ${stats.cached} from the cache, ${secs()} s`);
