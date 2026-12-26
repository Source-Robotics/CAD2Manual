// Change the steps of a manual from the command line, in about a second and without planning again.
//
//   node tools/edit_steps.mjs --data <work folder> <command> [...] [--dry-run] [--json]
//
// It uses the same functions as the review page (player/src/edit.js) and writes like the page does (player/serve.mjs):
// the file as it was is kept as steps.json.bak, the first change of an hour keeps a copy in history/, and a file that
// changed while this tool was working is not overwritten. A review page that is open takes the change by itself.
// An edit that would break the file is refused with one sentence, and nothing is written (exit code 2).
//
// A step is named by its number or its id. A part is named by its unit id, by its CAD file or by the name the manual
// shows ("M3x8" is fine); a file or a name means every such part of the step it is taken from.
//
//   move 48 --after 52             also --before 60, --to 12, up, down; several steps: move 48-50 --after 60, move 48,51 --to 3
//   move-chapter motor-unit --after turntable   also --before, --to 3 (a chapter by its id or its title)
//   rename-chapter motor-unit "Motor and bracket"
//   parts M4x10-3,M4x10-4 --to 52              parts into another step (--from 48 says where they are now)
//   parts "M3x8" --from 48 --new after         into a step of their own (or --new before; --at 60 puts it at step 60) [--title ".."] [--text ".."]
//   split 48 [--parts "M3x8"] [--title ".."]   the parts named, or the screws of the step, into a new step after it
//   merge 49 [--into 47]                       with the step before it, or with another one
//   add --after 48 --title "Grease the shaft" [--text ".."] [--tools "grease"] [--show motor-unit]   a step without parts
//   remove 49                                  only a step without parts
//   way 48 --flip                              the parts come in from the other side
//   way 48 --axis -z --distance 60             along an axis of the CAD (x, y, z, -x, -y, -z); also --from 0,0,60 or --appear
//   way 48 --parts M4x10-3 --flip              only these parts
//   set 48 --title ".." --text ".." --tools "hex-3, soft mallet" --note ".." (or --warning "..")
//   approve 48      unapprove 48      release 48 (or release --chapter motor-unit): the next plan decides about it again;
//                                              all three also take several steps: approve 1-27, approve 3,8-12
//   undo                                       put back the file as it was before the last change (again: redo)
//   do edits.json                              a list of edits, all or none: [ { "do": "move", "step": 48, "after": 52 }, ... ]
//                                              (all kinds are listed at the top of player/src/edit.js; numbers mean the
//                                              steps as they are numbered before the first edit). "-" reads from the input
//   list [48-60 | motor-unit]                  the steps with number, id, title and parts
//   show 48                                    everything about one step, with its unit ids
//   remarks [--all]                            the remarks written in the review page: the open ones, or all
//   answer r3 "Done: the lid goes on last."    answer a remark and mark it done (--open leaves it open)
//
//   --steps <name>  another steps file in the work folder than steps.json
//   --dry-run       say what would happen, write nothing          --json  print the result as JSON
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const T0 = performance.now();
const here = path.dirname(fileURLToPath(import.meta.url));
const player = path.join(here, '..', 'player');
const { applyEdits, modelOf, Refused } = await import(pathToFileURL(path.join(player, 'src', 'edit.js')).href);
const { writerFor, partName } = await import(pathToFileURL(path.join(player, 'src', 'names.js')).href);
const { saveText, saveRemark } = await import(pathToFileURL(path.join(player, 'serve.mjs')).href);

const FLAGS = new Set(['dry-run', 'json', 'flip', 'appear', 'all', 'open', 'help']);
const VALUES = new Set(['data', 'steps', 'after', 'before', 'to', 'from', 'new', 'at', 'title', 'text', 'id', 'parts', 'into', 'tools', 'show', 'axis', 'distance', 'note', 'warning', 'chapter']);
const opts = {}, words = [];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) { words.push(a); continue; }
  const name = a.slice(2);
  if (FLAGS.has(name)) opts[name] = true;
  else if (!VALUES.has(name)) fail(`unknown option "${a}"; --help lists them`);      // a misspelt --dry-run must not be passed over
  else if (i + 1 >= process.argv.length) fail(`--${name} wants a value`);
  else opts[name] = process.argv[++i];
}
function fail(text, code = 1) { console.error('edit_steps: ' + text); process.exit(code); }

if (opts.help || !words.length) {
  const top = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/);
  console.log(top.slice(0, top.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(opts.help ? 0 : 1);
}
if (!opts.data) fail('say which manual: --data <work folder>, for example --data work/turntable');
const work = path.resolve(opts.data);
const file = path.join(work, opts.steps || 'steps.json');
const remarksFile = path.join(work, 'review', 'remarks.json');
if (!fs.existsSync(file)) fail(`${file} does not exist`);
const command = words.shift();

// ---------------------------------------------------------------- remarks
if (command === 'remarks' || command === 'answer') {
  if (command === 'answer') {
    const [id, answer] = words;
    if (!id || !answer) fail('say which remark and what the answer is: answer r3 "Done: ..."');
    try { const r = saveRemark(remarksFile, { do: 'answer', id, answer, state: opts.open ? 'open' : 'done' }); console.log(`Remark ${id} is ${r.remark.state}: "${r.remark.answer}"`); } catch (e) { fail(e.message, 2); }
    process.exit(0);
  }
  let doc = { remarks: [] };
  if (fs.existsSync(remarksFile)) { try { doc = JSON.parse(fs.readFileSync(remarksFile, 'utf8')); } catch (e) { fail(`${remarksFile} cannot be read as JSON: ${e.message}`, 2); } }
  const list = (Array.isArray(doc.remarks) ? doc.remarks : []).filter((r) => r && typeof r.text === 'string' && (opts.all || r.state !== 'done'));
  if (opts.json) { console.log(JSON.stringify(list, null, 1)); process.exit(0); }
  const now = JSON.parse(fs.readFileSync(file, 'utf8')).steps;
  for (const r of list) {
    const i = now.findIndex((s) => s.id === r.step), its = new Set(Array.isArray(r.parts) ? r.parts : []);
    const has = i >= 0 ? 0 : now.findIndex((s) => (s.parts || []).some((p) => p.units.some((u) => its.has(u)))) + 1;       // gone: the first step that has a part of it
    const where = r.step ? `step ${i >= 0 ? i + 1 : `${r.number} then, gone now${has ? `, its parts are in step ${has}` : ''}`}${i >= 0 && r.number && r.number !== i + 1 ? ` (${r.number} when it was written)` : ''}, ${r.step}, "${r.title}"` : 'the whole manual';
    console.log(`${r.id}  ${r.state || 'open'}  ${where}${r.part ? `\n    about the part ${r.part_name || ''} (${r.part})` : ''}\n    ${r.text.replace(/\n/g, '\n    ')}${r.answer ? `\n    answer: ${r.answer}` : ''}`);
  }
  console.log(list.length ? '' : opts.all ? 'No remarks.' : 'No open remarks.');
  process.exit(0);
}

// ---------------------------------------------------------------- the file and the model
const mtime = Math.round(fs.statSync(file).mtimeMs);
const text = fs.readFileSync(file, 'utf8');
let doc;
try { doc = JSON.parse(text); } catch (e) { fail(`${file} cannot be read as JSON: ${e.message}`, 2); }
const partsFile = path.join(path.dirname(path.join(path.dirname(file), doc.model || 'model/model.glb')), 'parts.json');
if (!fs.existsSync(partsFile)) fail(`${partsFile} does not exist`);
const model = modelOf(JSON.parse(fs.readFileSync(partsFile, 'utf8')));
const byId = new Map(model.units.map((u) => [u.id, u]));
const nameOf = (u) => { const f = (byId.get(u) || { file: u }).file; return (doc.names && doc.names[f] && doc.names[f].name) || partName(f); };

const refs = (s) => String(s).split(',').map((x) => x.trim()).filter(Boolean).flatMap((x) => {
  const m = /^(\d+)-(\d+)$/.exec(x);
  if (!m) return [/^\d+$/.test(x) ? parseInt(x, 10) : x];
  const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
  if (b < a) fail(`${x}: the first number must be the smaller one`);
  return Array.from({ length: b - a + 1 }, (_, k) => a + k);
});
const one = (s) => {
  const r = s === undefined ? [] : refs(s);
  if (r.length > 1) fail(`"${s}" names ${r.length} steps, and ${command} takes one there`);       // the others must not be dropped in silence
  return r[0];
};
const list = (s) => (s === undefined ? undefined : String(s).split(',').map((x) => x.trim()).filter(Boolean));
const numbers = (s) => (s === undefined ? undefined : String(s).split(',').map(Number));
const only = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** One line per step. */
function line(s, i) {
  const groups = new Map();
  for (const p of s.parts || []) for (const u of p.units) groups.set(nameOf(u), (groups.get(nameOf(u)) || 0) + 1);
  const parts = [...groups].map(([n, k]) => (k > 1 ? `${k} x ${n}` : n));
  const marks = [s.status === 'approved' ? 'approved' : '', s.pinned ? 'changed by hand' : ''].filter(Boolean).join(', ');
  return `${String(i + 1).padStart(4)}  ${s.id.padEnd(28)} ${s.title || ''}${parts.length ? `  [${parts.length > 5 ? parts.slice(0, 5).join('; ') + `; ${parts.length - 5} more` : parts.join('; ')}]` : '  [no parts]'}${marks ? '  (' + marks + ')' : ''}`;
}

if (command === 'list') {
  const want = words[0];
  const chapter = want && doc.chapters.find((c) => c.id === want || String(c.title).toLowerCase() === want.toLowerCase());
  const nos = want && !chapter ? new Set(refs(want)) : null;
  let last = null;
  doc.steps.forEach((s, i) => {
    if (chapter ? s.chapter !== chapter.id : nos && !nos.has(i + 1) && !nos.has(s.id)) return;
    if (s.chapter !== last) { last = s.chapter; const c = doc.chapters.find((x) => x.id === last) || {}; console.log(`${c.title || last}  (${last}${c.pinned ? ', moved by hand' : ''})`); }
    console.log(line(s, i));
  });
  process.exit(0);
}
if (command === 'show') {
  const r = one(words[0]);
  const i = typeof r === 'number' ? r - 1 : doc.steps.findIndex((s) => s.id === r);
  if (!doc.steps[i]) fail(`there is no step ${words[0]}`);
  console.log(`step ${i + 1}\n${JSON.stringify(doc.steps[i], null, 1)}`);
  process.exit(0);
}

// ---------------------------------------------------------------- the edits
function editsOf() {
  const every = { approve: (step) => ({ do: 'approve', step, on: true }), unapprove: (step) => ({ do: 'approve', step, on: false }), release: (step) => ({ do: 'release', step }) }[command];
  if (every && words[0] !== undefined) {
    if (words.length > 1) fail(`give several steps with commas and without blanks: ${command} ${words.join(',')}`);
    return refs(words[0]).map(every);
  }
  const step = ['split', 'merge', 'remove', 'way', 'set'].includes(command) ? one(words[0]) : undefined;
  switch (command) {
    case 'move': {
      const to = words[1] || opts.to;
      return [only({ do: 'move', steps: words[0] === undefined ? undefined : refs(words[0]), after: one(opts.after), before: one(opts.before), to: to === 'up' || to === 'down' ? to : to === undefined ? undefined : Number(to) })];
    }
    case 'move-chapter': return [only({ do: 'move chapter', chapter: words[0], after: opts.after, before: opts.before, to: opts.to === undefined ? undefined : Number(opts.to) })];
    case 'rename-chapter': return [only({ do: 'rename chapter', chapter: words[0], title: words[1] })];
    case 'parts': return [only({ do: 'parts', units: list(words[0]), from: one(opts.from), to: one(opts.to), new: opts.new, at: one(opts.at), title: opts.title, text: opts.text, id: opts.id })];
    case 'split': return [only({ do: 'split', step, units: list(opts.parts), title: opts.title, text: opts.text, id: opts.id })];
    case 'merge': return [only({ do: 'merge', step, into: one(opts.into) })];
    case 'add': return [only({ do: 'add', after: one(opts.after), before: one(opts.before), title: opts.title, text: opts.text, tools: list(opts.tools), show: list(opts.show), id: opts.id })];
    case 'remove': return [only({ do: 'remove', step })];
    case 'way': return [only({ do: 'way', step, units: list(opts.parts), flip: opts.flip, appear: opts.appear, axis: opts.axis && opts.axis.includes(',') ? numbers(opts.axis) : opts.axis, from: numbers(opts.from), distance: opts.distance === undefined ? undefined : Number(opts.distance) })];
    case 'set': {
      const at = typeof step === 'number' ? doc.steps[step - 1] : doc.steps.find((s) => s.id === step);
      const note = opts.note || opts.warning;
      const notes = note && at ? [...(at.notes || []), { kind: opts.warning ? 'warning' : 'note', text: note, source: 'owner', confirmed: true }] : undefined;
      return [only({ do: 'set', step, title: opts.title, text: opts.text, tools: list(opts.tools), notes })];
    }
    case 'approve': case 'unapprove': return [only({ do: 'approve', step, on: command === 'approve' })];
    case 'release': return [only({ do: 'release', step, chapter: opts.chapter })];
    case 'do': {
      if (!words[0]) fail('say which file holds the edits');
      let edits;
      try { edits = JSON.parse(fs.readFileSync(words[0] === '-' ? 0 : path.resolve(words[0]), 'utf8')); } catch (e) { fail(`the list of edits cannot be read: ${e.message}`); }
      return Array.isArray(edits) ? edits : edits.edits;
    }
    default: return fail(`unknown command "${command}"; --help lists them`);
  }
}

/** Old and new numbers in as few lines as possible: "48 -> 53", "49 to 53 -> 48 to 52". */
function shifts(nos) {
  const out = [], old = nos.filter((n) => n.was !== null).sort((a, b) => a.was - b.was);
  for (const n of old) {
    const last = out[out.length - 1];
    const by = n.now === null ? null : n.now - n.was;
    if (last && last.by === by && last.b === n.was - 1) last.b = n.was; else out.push({ a: n.was, b: n.was, by });
  }
  const span = (a, b) => (a === b ? String(a) : `${a} to ${b}`);
  const lines = out.filter((x) => x.by !== 0).map((x) => `  ${span(x.a, x.b)} -> ${x.by === null ? 'gone' : span(x.a + x.by, x.b + x.by)}`);
  for (const n of nos.filter((x) => x.was === null)) lines.push(`  new -> ${n.now}  (${n.id})`);
  return lines;
}

const say = (r, note) => {
  const took = ((performance.now() - T0) / 1000).toFixed(2);
  if (opts.json) { console.log(JSON.stringify({ says: r.says, look: r.look, changed: r.changed, go: r.go, numbers: r.numbers.filter((n) => n.was !== n.now), written: note.written, seconds: Number(took) }, null, 1)); return; }
  for (const s of r.says) console.log(s);
  if (r.look.length) { console.log('\nLook at:'); for (const s of r.look) console.log('  - ' + s); }
  const lines = shifts(r.numbers);
  if (lines.length) { console.log('\nOld number -> new number:'); console.log(lines.join('\n')); }
  console.log(`\n${note.text} (${took} s)`);
};

try {
  const d = new Date(), two = (n) => String(n).padStart(2, '0');
  const session = `tool-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}00`;       // one safety copy per hour of work
  const put = (t) => {
    const r = saveText({ kind: 'steps', file, text: t, base: String(mtime), session });
    if (r.code !== 200) fail(`nothing was written: ${r.error}. Run the command again.`, 2);
    return `${file} is written; the file as it was is ${r.backup}${r.session ? `, and history/${r.session} for this hour` : ''}`;
  };
  if (command === 'undo') {
    if (!fs.existsSync(file + '.bak')) fail('there is no steps.json.bak to go back to', 2);
    const old = fs.readFileSync(file + '.bak', 'utf8');
    if (old === text) fail('the file and its .bak are the same: nothing to undo', 2);
    console.log(opts['dry-run'] ? 'Dry run: nothing was written.' : put(old));
    process.exit(0);
  }
  const write = writerFor(text, doc);
  const r = applyEdits(doc, editsOf(), model);
  if (r.same) say(r, { text: 'Nothing was written', written: false });
  else if (opts['dry-run']) say(r, { text: 'Dry run: nothing was written', written: false });
  else say(r, { text: put(write(r.doc)), written: true });
} catch (e) {
  if (!(e instanceof Refused)) throw e;
  if (opts.json) console.log(JSON.stringify({ refused: e.message, written: false }, null, 1));
  fail(`refused, nothing was written. ${e.message}`, 2);
}
