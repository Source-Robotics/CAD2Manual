// Test of the translations of a manual: tools/translate.mjs from the command line, the check of every translation that comes
// in, the files for the translator, and the one field of the steps file it changes. No browser.
//
//   node tools/test_translate.mjs [--only state,export,import,look,files,changed,add,errors] [--data <work folder>] [--python <file>]
//
// The manual is the example turntable with its rules, in German (examples/turntable.de.json). --data: another manual, of which a
// copy is taken through export, import and back as well. Everything is written into .cache/translate test-<pid> (with a blank
// in its name, as folders on Windows have), which is removed afterwards. Exit code 1 if a check fails.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hasWords, inLanguage, languagesOf, readerTexts } from '../player/src/lang.js';
import { alike, changedIn, missingIn, offer, openManual, rowsOf, textsFor, wordsOfPage } from './translate.mjs';
import { asPlanner, exampleManual, pythonFor } from './tests/example.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), project = path.resolve(here, '..');
const opt = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const only = (opt('only') || 'state,export,import,look,files,changed,add,errors').split(',');
const scratch = path.join(project, '.cache', `translate test-${process.pid}`), at = (...f) => path.join(scratch, ...f);
process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
let failed = 0, count = 0;
const ok = (name, cond, extra = '') => { count++; if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'} ${String(count).padStart(2)} ${name}${extra !== '' && !cond ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''}`); };

const GERMAN = path.join(project, 'examples', 'turntable.de.json'), german = JSON.parse(fs.readFileSync(GERMAN, 'utf8'));
const load = (...f) => JSON.parse(fs.readFileSync(path.join(...f), 'utf8')), text = (...f) => fs.readFileSync(path.join(...f), 'utf8');
const save = (x, ...f) => { fs.mkdirSync(path.dirname(path.join(...f)), { recursive: true }); fs.writeFileSync(path.join(...f), typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x, null, 1)); return path.join(...f); };
/** translate.mjs on a work folder: { code, out }. */
const run = (work, ...args) => { const r = spawnSync(process.execPath, [path.join(here, 'translate.mjs'), '--data', work, ...args], { encoding: 'utf8', windowsHide: true, cwd: project }); return { code: r.status, out: (r.stdout + r.stderr).replace(/\r/g, '') }; };
/** Every file of a folder with its bytes. */
const all = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort().map((f) => [path.relative(dir, f), fs.readFileSync(f).toString('base64')]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// the turntable, finished with its rules: what the documentation makes of it
const plain = exampleManual(opt('python')), base = at('base');
for (const f of ['steps.json', 'model/parts.json', 'review/questions.json', 'history/as-planned.json']) { fs.mkdirSync(path.dirname(path.join(base, f)), { recursive: true }); fs.copyFileSync(path.join(plain, f), path.join(base, f)); }
fs.copyFileSync(path.join(plain, 'model', 'model.glb'), path.join(base, 'model', 'model.glb'));
fs.copyFileSync(path.join(project, 'examples', 'turntable_rules.json'), path.join(base, 'review', 'rules.json'));
const plan = (work) => { const r = spawnSync(pythonFor(opt('python')), [path.join(here, 'plan_steps.py'), work], { encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } }); return r.status === 0 ? '' : (r.stderr || r.stdout || String(r.error)).slice(-600); };
const unplanned = plan(base);
if (unplanned) { console.error('test_translate: the example could not be planned with its rules: ' + unplanned); process.exit(1); }
let copies = 0;
/** A fresh copy of the finished turntable; done: with its German. */
const manual = (done = false) => { const w = at(`manual ${++copies}`); for (const f of ['steps.json', 'model/parts.json', 'review/rules.json']) { fs.mkdirSync(path.dirname(path.join(w, f)), { recursive: true }); fs.copyFileSync(path.join(base, f), path.join(w, f)); } if (done) run(w, '--lang', 'de', '--import', GERMAN); return w; };
const doc0 = load(base, 'steps.json'), units = load(base, 'model', 'parts.json').units, texts = readerTexts(doc0, units).map((t) => t.text), N = texts.length, asked = texts.filter((t) => t !== 'screw');      // for "screw" the page has a word
const first = doc0.steps[0], MOTOR = '4 × M3×8 screws through the motor bracket into the stepper motor.';

// ------------------------------------------------------------------ how far it is
if (only.includes('state')) {
  const w = manual(), was = all(w), none = run(w), de = run(w, '--lang', 'de');
  ok('a manual without a translation says so, and what to do', none.code === 0 && /in English \(en\) only/.test(none.out) && /--export/.test(none.out), none);
  ok('how far: how many texts, how many are missing, where the first ones stand', de.code === 0 && de.out.includes(`German (de): ${asked.length} texts, 0 translated, ${asked.length} missing. Not checked. Readers cannot choose it yet`) && de.out.includes(`"${asked[0]}"\n      the name of a part`) && de.out.includes(`and ${asked.length - 8} more`), de.out);
  ok('asking changes nothing', same(all(w), was));
  run(w, '--lang', 'de', '--import', save(Object.fromEntries(Object.entries(german).slice(0, 30)), at('some.json')));
  run(w, '--lang', 'fr', '--import', save({ [texts[0]]: 'Plaque de base' }, at('fr.json')));
  const both = run(w), json = JSON.parse(run(w, '--json').out);
  ok('without --lang: one line for every language', both.out.trim().split('\n').length === 2 && /French \(fr\): .* 1 translated/.test(both.out) && /German \(de\): .* 30 translated/.test(both.out), both.out);
  ok('--json has the figures', json.length === 2 && same(json.map((x) => [x.language, x.name, x.texts, x.done, x.missing, x.unused, x.checked, x.offered]), [['de', 'German', N, 30, N - 30, 0, false, false], ['fr', 'French', N, 1, N - 1, 0, false, false]]), json);
  const own = JSON.parse(run(w, '--lang', 'de', '--json').out);
  ok('for one language it has the missing texts too', same(own['missing texts'], texts.filter((t) => !Object.keys(german).slice(0, 30).includes(t))));
  const d = load(w, 'steps.json');
  d.steps[3].tools = ['hex-2.5', 'super_glue', 'ph-1'];
  delete d.names;
  const m = { doc: d, units }, asks = (known, table = null) => textsFor(m, 'de', known, table).map((t) => t.text), page = { screw: 'Schraube', 'super glue': 'Sekundenkleber', [first.title]: 'x' }, need = asks(page), whole = asks({});
  ok('a kind of part needs no translation when the page has it; a tool and a text that read like a word of the page do', whole.includes('screw') && whole.includes('super glue') && !need.includes('screw') && need.includes('super glue') && need.includes(first.title) && need.length === whole.length - 1 && asks(page, { texts: { screw: 'Holzschraube' } }).includes('screw'), whole.filter((t) => !need.includes(t)));
  const words = at('words of the page'), says = (code) => textsFor(m, code, wordsOfPage(code, words) || {}).map((t) => t.text);
  save({ language: 'de', texts: { screw: 'Schraube' } }, words, 'de.json');
  ok('"de-AT" speaks with the table "de" of the page, and English is what stands on its left: a name the page has is not asked for', !says('de-AT').includes('screw') && !says('en').includes('screw') && !says('en').includes('super glue') && says('fr').includes('screw') && wordsOfPage('fr', words) === null);
  save('{ "texts": ', w, 'lang', 'es.json');
  const three = run(w), rows = JSON.parse(run(w, '--json').out);
  ok('a table that cannot be read is told and does not hide the others', three.code === 1 && /German \(de\): .* 30 translated/.test(three.out) && /Spanish \(es\): .*es\.json cannot be read as JSON/.test(three.out) && /French \(fr\): .* 1 translated/.test(three.out) && rows.length === 3 && /cannot be read/.test(rows[1].problem) && rows[2].done === 1, three.out);
  const other = run(w, '--lang', 'ar');
  ok('a language from right to left, and one the page has no buttons in, are told', /right to left/.test(other.out) && /no buttons in Arabic yet/.test(other.out), other.out);
}

// ------------------------------------------------------------------ the file for the translator
if (only.includes('export')) {
  const w = manual(), file = at('for the translator.json'), r = run(w, '--lang', 'de', '--export', file), out = load(file);
  ok('what is missing is written in the order of the manual, with its places and an empty translation', r.code === 0 && same(out.texts.map((t) => t.text), asked) && out.texts.every((t) => t.translation === '' && t.where && Object.keys(t).join() === 'text,where,translation') && out.language === 'de', out.texts.slice(0, 2));
  ok('the places are those a reader knows', out.texts.find((t) => t.text === 'Mount the motor unit').where === 'chapter 3; step 9' && out.texts.find((t) => t.text === 'Seat it in the bearing block.').where === 'step 12 and 13', out.texts.filter((t) => /motor unit|Seat/.test(t.text)));
  ok('the note says what the fields mean and what has to stay', ['"text"', '"translation"', '"where"', '"was"', 'M3×8', '{braces}', 'German', 'infinitive'].every((x) => out.about.includes(x)), out.about);
  ok('the command to bring it back is printed, with the blanks in the path', r.out.includes(`--lang de --import "${path.relative(project, file)}"`), r.out);
  save(text(file).replace('"translation": ""', '"translation": "Grundplatte"'), file);
  const again = run(w, '--lang', 'de', '--export', file), kept = text(file).includes('Grundplatte'), forced = run(w, '--lang', 'de', '--export', file, '--force');
  ok('a file that somebody may have filled in is not written over, but with --force', again.code === 1 && /somebody may have filled it in/.test(again.out) && kept && forced.code === 0 && !text(file).includes('Grundplatte'), [again, forced]);
  const mine = manual(), steps = text(mine, 'steps.json'), over = [path.join(mine, 'model', 'parts.json'), path.join(mine, 'steps.json')].map((f) => run(mine, '--lang', 'de', '--export', f, '--force'));
  ok('the steps file and the list of parts are never written over, with --force neither', over.every((r) => r.code === 1 && /is no file with translations into German/.test(r.out)) && text(mine, 'steps.json') === steps && !!load(mine, 'model', 'parts.json').units, over);
  run(w, '--lang', 'de', '--import', save(Object.fromEntries(Object.entries(german).slice(3)), at('most.json')));
  const part = at('part.json'), csv = at('part.csv'), whole = at('whole.json');
  run(w, '--lang', 'de', '--export', part); run(w, '--lang', 'de', '--export', csv); run(w, '--lang', 'de', '--export', whole, '--all');
  ok('only what is missing; --all has every text with its translation', same(load(part).texts.map((t) => t.text), texts.slice(0, 3)) && same(load(whole).texts.map((t) => t.translation), texts.map((t, i) => (i < 3 ? '' : german[t]))), [load(part).texts.length, load(whole).texts.length]);
  ok('the same as CSV: UTF-8 with its mark, a line for each, the language in the heading', fs.readFileSync(csv).subarray(0, 3).toString('hex') === 'efbbbf' && same(rowsOf(text(csv).slice(1)), [['text', 'translation (de)', 'where', 'was', 'was translation'], ...texts.slice(0, 3).map((t) => [t, '', 'the name of a part', '', ''])]), text(csv));
  run(w, '--lang', 'de', '--import', GERMAN);
  const full = run(w, '--lang', 'de', '--export', at('nothing.json'));
  ok('nothing is missing: no file', full.code === 0 && /Nothing is missing/.test(full.out) && !fs.existsSync(at('nothing.json')), full);
}

// ------------------------------------------------------------------ and back in again
if (only.includes('import')) {
  const w = manual(), table = path.join(w, 'lang', 'de.json'), r = run(w, '--lang', 'de', '--import', GERMAN), doc = load(table), steps = text(w, 'steps.json');
  ok('the German of the example is complete and passes every check', r.code === 0 && r.out.includes(`${N} translations taken: ${N} new, 0 changed.`) && r.out.includes(`${N} translated, 0 missing`) && !/NOT TAKEN|same as the original/.test(r.out), r.out);
  ok('the table: language, not checked, the texts in the order of the manual, one in a line', same(Object.keys(doc), ['language', 'checked', 'texts']) && doc.language === 'de' && doc.checked === false && same(Object.keys(doc.texts), texts) && text(table).split('\n').length === N + 7, text(table).slice(0, 200));
  const words = (d) => readerTexts(d, []).map((t) => t.text);
  ok('with it the whole manual is German', same(words(inLanguage(doc0, doc)).filter((t) => texts.includes(t) && german[t] !== t), []) && inLanguage(doc0, doc).steps[0].title === german[first.title], words(inLanguage(doc0, doc)).slice(0, 4));
  const bytes = text(table), twice = run(w, '--lang', 'de', '--import', GERMAN);
  ok('a second time nothing is written', twice.code === 0 && text(table) === bytes && twice.out.includes(`0 translations taken: 0 new, 0 changed. ${N} were there already.`) && !/is written/.test(twice.out) && !fs.existsSync(table + '.bak'), twice.out);
  run(w, '--lang', 'de', '--import', save(Object.fromEntries(Object.entries(german).reverse()), at('backwards.json')), '--force');
  ok('the order of the file that comes in does not matter', text(table) === bytes);
  ok('the steps file is not touched by any of it', text(w, 'steps.json') === steps);

  const odd = { texts: [{ text: MOTOR, translation: '4 × M3×10 Schrauben durch den Motorhalter in den Schrittmotor.' }, { text: 'Spindle', translation: 'Spindle' }, { text: 'Fit the spindel', translation: 'Spindel einsetzen' },
    { text: 'Base plate', translation: '  ' }, { text: '  Table \n plate ', translation: ' Platte des Tisches ' }, { text: 'Table hub', translation: 'Nabe' }, { text: 'Table hub', translation: 'Flansch' }] };
  const o = run(w, '--lang', 'de', '--import', save(odd, at('odd.json'))), t = load(table).texts;
  ok('a translation with another size is left out and named, and so is a text that the manual does not have', o.code === 2 && t[MOTOR] === german[MOTOR] && t['Fit the spindel'] === undefined && o.out.includes(`"${MOTOR}"\n  "4 × M3×10 Schrauben durch den Motorhalter in den Schrittmotor."\n    "M3×8" is missing in it`) && /the manual does not have this text:\n {2}"Fit the spindel"/.test(o.out), o.out);
  ok('the others are in: trimmed, found in spite of other blanks, the first of two', t['Table plate'] === 'Platte des Tisches' && t['Table hub'] === 'Nabe' && t['Base plate'] === german['Base plate'] && t.Spindle === 'Spindle' && o.out.includes('3 translations taken: 0 new, 3 changed. 1 is empty.'), o.out);
  ok('one that is the same as the original, and one that stands there twice, are listed', /The same as the original, [^\n]*"Spindle"\./.test(o.out) && /Twice in the file[^\n]*"Table hub"\./.test(o.out), o.out);
  const f = run(w, '--lang', 'de', '--import', at('odd.json'), '--force'), u = load(table).texts;
  ok('--force takes them, and still says what is odd', f.code === 0 && u[MOTOR].includes('M3×10') && u['Fit the spindel'] === 'Spindel einsetzen' && Object.keys(u).at(-1) === 'Fit the spindel' && /Taken all the same/.test(f.out) && /1 no longer used/.test(f.out), f.out);
  ok('the table from before is kept as .bak', fs.existsSync(table + '.bak') && JSON.parse(text(table + '.bak')).texts[MOTOR] === german[MOTOR]);
  const washers = texts.find((t) => /^4 × .* with 4 × /.test(t)), three = run(w, '--lang', 'de', '--import', save({ [washers]: german[washers].replace('mit 4 ×', 'mit 3 ×') }, at('three.json')));
  ok('a number that was changed is seen although the right one stands in the text as well', three.code === 2 && load(table).texts[washers] === german[washers] && /it has "3", which the original does not have/.test(three.out), three.out);
  const j = JSON.parse(run(w, '--lang', 'de', '--import', save({ [MOTOR]: 'Schrauben', x: 'y' }, at('few.json')), '--json').out);
  ok('--json names what was left out', same(j['left out'].map((x) => x.text), [MOTOR, 'x']) && j['left out'][0].why === '"4" and "M3×8" are missing in it', j['left out']);

  // ---- checked
  const c = run(w, '--lang', 'de', '--import', GERMAN, '--clean', '--checked'), checked = load(table);
  ok('--checked, in one command with the import', c.code === 0 && checked.checked === true && / 0 missing\. Checked\./.test(c.out) && same(checked.texts, german), c.out);
  const still = run(w, '--lang', 'de', '--import', GERMAN), one = run(w, '--lang', 'de', '--import', save({ Spindle: 'Welle' }, at('one.json')));
  ok('an import that changes nothing leaves it; a changed text takes it back and says so', /Checked\./.test(still.out) && !/counted as checked/.test(still.out) && load(table).checked === false && /counted as checked\. It does not any more/.test(one.out), [still.out, one.out]);
  run(w, '--lang', 'de', '--checked');
  const yes = load(table).checked, no = run(w, '--lang', 'de', '--not-checked');
  ok('--not-checked takes it back', yes === true && load(table).checked === false && no.code === 0);
  save({ ...load(table), translator: 'somebody' }, table);
  run(w, '--lang', 'de', '--checked');
  ok('a field of the author stays in the table', load(table).translator === 'somebody' && load(table).checked === true);
}

// ------------------------------------------------------------------ numbers, sizes, codes
if (only.includes('look')) {
  const look = (a, b, want = [], to = 'de', from = 'en') => { const got = missingIn(a, b, from, to).map((x) => x.slice(1, -1)); return same(got, want) ? '' : `${a} -> ${b} (${to}): ${got.join(', ') || 'nothing'}`; };
  const are = (name, list) => { const bad = list.map((x) => look(...x)).filter(Boolean); ok(name, !bad.length, bad); };
  are('sizes: another one is seen, another way to write it is not', [['4 × M3×8 screws, 5 mm long', '4 × M3x8 Schrauben, 5mm lang'], ['4 × M3×8 screws', '4 × M3×10 Schrauben', ['M3×8']], ['5 mm', '5 cm', ['5 mm']], ['5 mm', '15 mm', ['5 mm']], ['M3×8', 'M3×80', ['M3×8']], ['M3 nuts', 'M30-Muttern', ['M3']],
    ['8 x 3 mm magnet', 'Magnet 8 × 3 mm'], ['M2.5×8', 'M2,5×8'], ['M2.5×8', 'M25×8', ['M2.5×8']], ['5 to 7 mm', '5 mm bis 7 mm'], ['10 µm', '10 μm'], ['the 8 mm shaft and a 24 V supply', 'die 8-mm-Welle und ein 24‑V-Netzteil'], ['the 8 mm shaft', 'die 6-mm-Welle', ['8 mm']], ['3-5 mm', '3-5 mm'], ['25 % infill', '25% Füllung'], ['90° left', 'nach links', ['90°']]]);
  are('numbers: the decimal comma only where the language has one, and the sign of the thousands', [['a 2.5 mm key', 'ein 2,5 mm Schlüssel'], ['a 2.5 mm key', 'ein 2.5 mm Schlüssel'], ['a 2.5 mm key', 'ein 25 mm Schlüssel', ['2.5 mm']], ['a 2.5 mm key', '2,5 mm 的钥匙', ['2.5 mm'], 'zh'], ['ein 2,5 mm Schlüssel', 'a 2.5 mm key', [], 'en', 'de'],
    ['Turn it 1,000 times', '1.000-mal drehen'], ['Turn it 1,000 times', 'Tourner 1 000 fois', [], 'fr'], ['Turn it 1,000 times', '1,000-mal drehen'], ['the 2nd of 4x M3', 'das 2. von 4 × M3'], ['5 mm deep', '5,0 mm tief'], ['a day, 31 Jan 2027', 'ein Tag, 31.01.2027'], ['a 1/4 turn', 'eine 1/4-Umdrehung'], ['two of 3', 'zwei von drei', ['3']], ['Turn it 1,500 mm', 'Tourner 1 500 mm', [], 'fr'], ['a .5 mm gap', 'ein Spalt von 0,5 mm'], ['a .5 mm gap', 'ein Spalt von 5 mm', ['0.5 mm']],
    ['the 1st hole', 'le 1er trou', [], 'fr'], ['the M3s', 'die M3']]);
  are('the sign in front of a number, not the dash between two', [['-5 V', '5 V', ['-5 V']], ['+5 V and \u22125 V', '+5 V und -5 V'], ['+5 V', '-5 V', ['+5 V']], ['± 0.1 mm', '±0,1 mm'], ['±0.1 mm', '0,1 mm', ['±0.1 mm']], ['2-3 mm', '2 bis 3 mm'], ['pin 1 \u2013 4', 'Pin 1 bis 4']]);
  const mail = (name) => [name, 'example.com'].join('@');      // put together here, so that no address stands in this file
  are('codes: what stands on a part stays', [['Put SW1 to ON', 'SW1 auf EIN stellen', ['ON']], ['Put SW1 to ON', 'SW1 auf ON stellen'], ['J6 and R1', 'J6 und R2', ['R1']], ['Connect 3V3 to CAN_H', '3V3 an CAN_L anschließen', ['CAN_H']], ['The LEDs light up', 'Die LED leuchtet'], ['the pads U, V and W', 'die Pads U und V', ['W']], ['Print file: Gripper.STL', 'Druckdatei: Greifer.STL', ['Gripper.STL']],
    ['a GT2 belt', 'ein Riemen', ['GT2']], ['a 4-pin plug', 'ein 4-poliger Stecker'], ['the USB plug', 'der USB-Stecker'], [`Mail ${mail('a')}`, `An ${mail('b')} schreiben`, [mail('a')]], [`Mail ${mail('a')}.`, `An ${mail('a')} schreiben`]]);
  are('from a manual in another language', [['mit dem Lötkolben in die Führung', 'with the soldering iron into the guide', [], 'en', 'de'], ['ein GRÖSSERER Spalt', 'a larger gap', [], 'en', 'de'], ['Achtung: NICHT ziehen', 'Careful: do NOT pull', [], 'en', 'de'], ['an die Pads U und V', 'to the pad U', ['V'], 'en', 'de'], ['an das Pad L', 'an die Lötstelle', ['L'], 'de', 'de'],
    ['把开关拨到ON位置', 'Move the switch', ['ON'], 'en', 'zh'], ['把开关拨到ON位置', 'Set the switch to ON', [], 'en', 'zh'], ['Переведи SW1 в ON', 'Turn SW1 on', ['ON'], 'en', 'ru']]);
  const changed = (a, b, to = 'de', from = 'en') => (/^it has (.*), which the original does not have$/.exec(changedIn(a, b, from, to)) || ['', ''])[1].replace(/"/g, '');
  const swapped = [['2 screws here, 2 there', 'hier 2 Schrauben, dort 3', '3'], ['4 M3×8 in front, 4 M3×8 behind', 'vorn 4 M3×8, hinten 4 M3×6', 'M3×6'], ['the 8 mm shaft', 'die 8-mm-Welle, 9 mm dick', '9 mm'], ['4 screws here, 4 there', 'je 4 Schrauben', ''], ['two turns of 5 mm', '2 Umdrehungen von 5 mm', ''], ['1,500 mm', '1 500 mm', '', 'fr'], ['the first hole', 'le 1er trou', '', 'fr'], ['M3×8', 'M3 × 8 mm', '']].filter(([a, b, want, to]) => changed(a, b, to) !== want);
  ok('another number in the place of one that stands there twice, and a size that came from nowhere', !swapped.length, swapped.map(([a, b,, to]) => `${a} -> ${b}: ${changed(a, b, to)}`));
  are('words in capital letters that are no code may be translated', [['Do NOT pull', 'NICHT ziehen'], ['USB CABLE', 'USB-KABEL'], ['the PCB', 'die Platine'], ['A screw and I', 'Eine Schraube und ich']]);
  are('web addresses and {words}', [['Open https://example.com/a.', 'https://example.com/a öffnen'], ['Open https://example.com/a', 'https://example.com/de/a öffnen', ['https://example.com/a']], ['see www.example.com/x', 'siehe www.example.com/x'], ['{name} is missing', '{Name} fehlt', ['{name}']]]);
  are('a script without blanks, and one with letters of its own for the units', [['4 M3×8 screws, 5 mm long', '4颗M3×8螺丝,长5毫米', [], 'zh'], ['4 M3×8 screws', '4颗M3×6螺丝', ['M3×8'], 'zh'], ['5 mm deep', 'глубина 5 мм', [], 'ru'], ['5 mm deep', 'глубина 6 мм', ['5 mm'], 'ru']]);
  const itself = texts.flatMap((t) => [look(t, t), look(t, t, [], 'zh'), look(t, t.replace(/(\d)\.(?=\d)/g, '$1,')), look(t, t.replace(/(\d) ?× ?(?=\d)/g, '$1 x ')), changed(t, t), changed(t, german[t])]).filter(Boolean);
  ok('no text of the example is doubted against itself', !itself.length, itself);
  ok('how alike two texts are', alike('Fit the motor', 'Fit the motor') === 1 && alike('Fit the motor', 'Grease a shaft') === 0 && alike('', '') === 0 && alike('Mount the stepper motor', 'Mount the NEMA17 stepper motor') > 0.8);
  ok('also in a language without blanks between the words', alike('将电机安装到支架上', '将步进电机安装到支架上') > 0.8 && alike('将电机安装到支架上', '拧紧螺丝') < 0.3);
  ok('in such a language one letter is a word: the shaft of a manual in Chinese is asked for', hasWords('轴') && !hasWords('M3×8') && !hasWords('V') && same(readerTexts({ steps: [{ id: 'a', title: '轴' }] }).map((t) => t.text), ['轴']));
}

// ------------------------------------------------------------------ files as translators send them
if (only.includes('files')) {
  const few = Object.entries(german).slice(0, 4), want = Object.fromEntries(few), pairs = few.map(([t, translation]) => ({ text: t, translation }));
  const takes = (name, file, data) => { const w = manual(), r = run(w, '--lang', 'de', '--import', save(data, at(file))); ok(name, r.code === 0 && fs.existsSync(path.join(w, 'lang', 'de.json')) && same(load(w, 'lang', 'de.json').texts, want), r.out); };
  const rows = (sign, quote = false) => [['Text', 'Translation (de)', 'where'], ...few.map((x) => [...x, 'step 1'])].map((r) => r.map((c) => (quote || c.includes(sign) ? `"${c}"` : c)).join(sign)).join('\r\n');
  takes('a list of texts', 'list.json', pairs);
  takes('the table of another copy', 'table.json', { language: 'de', checked: true, texts: want });
  takes('the answer of an AI with its frame around it', 'answer.json', '```json\n' + JSON.stringify({ texts: pairs }, null, 1) + '\n```\n');
  takes('with the mark of UTF-8', 'mark.json', '\ufeff' + JSON.stringify(want));
  takes('in the UTF-16 that an older PowerShell writes', 'wide.json', Buffer.from('\ufeff' + JSON.stringify(want), 'utf16le'));
  takes('CSV with commas', 'a.csv', rows(','));
  takes('CSV from an Excel that writes semicolons, every cell in quotation marks', 'b.csv', '\ufeff' + rows(';', true) + '\r\n\r\n');
  takes('CSV with tabs', 'c.csv', rows('\t'));
  takes('CSV with the line ends of an old Mac', 'mac.csv', rows(',').replace(/\r\n/g, '\r'));
  takes('the columns in another order, one of its own before them', 'd.csv', ['no,translation,text', ...few.map(([t, x], i) => `${i},"${x}",${t}`)].join('\n'));

  const w = manual(), d = load(w, 'steps.json');
  Object.assign(d.steps[0], { title: '+5 V, "red" wire; then\tthe other', text: 'One line.\nAnother line, with a comma.', notes: [{ kind: 'note', text: '=SUM of all' }] });
  save(asPlanner(d), w, 'steps.json');
  run(w, '--lang', 'de', '--export', at('odd.csv'));
  const cells = rowsOf(text(at('odd.csv')).slice(1)), of = (t) => cells.find((r) => r[0] === t);
  ok('commas, quotation marks, line ends and a text that looks like a formula come through a CSV', of(d.steps[0].title) && of(d.steps[0].text) && of('=SUM of all') && /^"'\+5 V, ""red""/m.test(text(at('odd.csv'))) && cells.every((r) => r.length === 5), cells.slice(-5));
  const filled = '\ufeff' + text(at('odd.csv')).slice(1).replace(/^("'\+5 V(?:[^"]|"")*"),,/m, '$1,"\'+5 V, ""rote"" Leitung",').replace(/^("One line\.\n[^"]*"),,/m, '$1,"Eine Zeile.\nNoch eine.",');
  const r = run(w, '--lang', 'de', '--import', save(filled, at('filled.csv'))), t = load(w, 'lang', 'de.json').texts;
  ok('and back in again', r.code === 0 && t[d.steps[0].title] === '+5 V, "rote" Leitung' && t[d.steps[0].text] === 'Eine Zeile.\nNoch eine.' && Object.keys(t).length === 2, [r.out, t]);
  ok('a text with a line end is still one line in the table', text(w, 'lang', 'de.json').split('\n').length === 2 + 7);

  const refuses = (name, file, data, why) => { const v = manual(), was = all(v), x = run(v, '--lang', 'de', '--import', save(data, at(file))); ok(name, x.code === 1 && why.test(x.out) && x.out.trim().split('\n').length === 1 && same(all(v), was), x); };
  refuses('letters that are not UTF-8', 'ansi.csv', Buffer.from(rows(',').replace(few[0][1], 'Größe'), 'latin1'), /not saved as UTF-8.*CSV UTF-8/);
  refuses('a table in another language', 'fr.json', { language: 'fr', texts: want }, /translations into "fr", and --lang says "de"/);
  refuses('a CSV in another language', 'fr.csv', rows(',').replace('(de)', '(fr)'), /translations into "fr"/);
  refuses('a CSV without its heading', 'bare.csv', few.map((x) => x.join(',')).join('\n'), /no columns "text" and "translation"/);
  refuses('a quotation mark that is never closed', 'open.csv', rows(',') + '\n"Spindle,Spindel', /never closed/);
  refuses('JSON with a mistake', 'bad.json', '{ "a": "b", }', /cannot be read as JSON/);
  refuses('a translation that is no text', 'number.json', { Spindle: 5 }, /translation of "Spindle" is not a text/);
  refuses('a list of something else', 'else.json', [{ text: 'Spindle', translation: 'Spindel' }, 'x'], /entry 2 is not of the form/);
}

// ------------------------------------------------------------------ the manual changes
if (only.includes('changed')) {
  const w = manual(true), rules = load(w, 'review', 'rules.json'), table = path.join(w, 'lang', 'de.json');
  rules.rules = rules.rules.filter((r) => r.rule !== 'name');
  save(rules, w, 'review', 'rules.json');
  const d = load(w, 'steps.json'), renamed = (s) => s.replace(/stepper motor/gi, 'NEMA17 stepper motor');
  for (const n of Object.values(d.names)) n.name = renamed(n.name);
  for (const s of d.steps) { s.title = renamed(s.title); s.text = renamed(s.text); }
  d.steps[0].text = 'Lay this one on the bench first.';
  save(asPlanner(d), w, 'steps.json');
  const r = run(w, '--lang', 'de'), gone = texts.filter((t) => renamed(t) !== t), n = gone.length + 1;
  ok('texts that were changed are missing, and what they were before is no longer used', r.out.includes(`${N - n} translated, ${n} missing, ${n} no longer used`), r.out);
  ok('the old text and its translation are shown beside a small change', r.out.includes('"Mount the NEMA17 stepper motor"\n      step 4\n      before:     "Mount the stepper motor"\n      translated: "Schrittmotor ansetzen"'), r.out);
  ok('not beside one that says something else', /"Lay this one on the bench first\."\n {6}step 1\n(?! {6}before)/.test(r.out), r.out);
  const file = at('was.json'), csv = at('was.csv');
  run(w, '--lang', 'de', '--export', file); run(w, '--lang', 'de', '--export', csv);
  const out = load(file).texts, one = out.find((t) => t.text === 'Mount the NEMA17 stepper motor'), before = { text: 'Mount the stepper motor', translation: 'Schrittmotor ansetzen' };
  ok('the exported file has them, as JSON and as CSV', out.length === n && same(one.was, before) && out.filter((t) => t.was).length === n - 1 && same(rowsOf(text(csv).slice(1)).find((x) => x[0] === one.text), [one.text, '', 'step 4', before.text, before.translation]), out);
  const bytes = text(table);
  for (const t of out) t.translation = t.was ? t.was.translation.replace('Schrittmotors', 'NEMA17-Motors').replace('Schrittmotor', 'NEMA17-Motor') : 'Zuerst dieses Teil auf die Werkbank legen.';
  const back = run(w, '--lang', 'de', '--import', save({ language: 'de', texts: out }, file)), keys = Object.keys(load(table).texts), now = readerTexts(d, units).map((t) => t.text);
  ok('filled in and taken back: complete, and the old ones stay at the end of the table', back.code === 0 && / 0 missing/.test(back.out) && same(keys, [...now, ...texts.filter((t) => !now.includes(t))]), back.out);
  const lines = (s) => new Set(s.split('\n').map((l) => l.replace(/,$/, '')));
  ok('between the two versions of the table only the new lines are new', [...lines(text(table))].filter((l) => !lines(bytes).has(l)).length === n);
  const clean = run(w, '--lang', 'de', '--clean'), kept = Object.keys(load(table).texts), twice = run(w, '--lang', 'de', '--clean');
  ok('--clean takes out what is no longer used', clean.out.includes(`${n} translations taken out`) && same(kept, now) && /Nothing to take out/.test(twice.out) && Object.keys(JSON.parse(text(table + '.bak')).texts).length === keys.length, clean.out);
}

// ------------------------------------------------------------------ the field in the steps file
if (only.includes('add')) {
  const w = manual(true), file = path.join(w, 'steps.json'), d = load(w, 'steps.json');
  // lists with 0.0 before and behind the steps: JavaScript would write them as 0
  const more = { version: 1, title: 'Turntable', model: d.model, questions: d.questions, answers: d.answers, cover: { view: [0, -1, 0] }, names: d.names, chapters: d.chapters, steps: d.steps, cables: [], box: [0, 0, 5] };
  save(asPlanner(more), file);
  const was = text(file), table = text(w, 'lang', 'de.json'), r = run(w, '--lang', 'de', '--add'), now = text(file);
  ok('--add puts the code into the steps file, and nothing else changes', r.code === 0 && now.replace(' "languages": [\n  "de"\n ],\n', '') === was && now.length > was.length && /\n {3}0\.0,\n/.test(was) && same(languagesOf(JSON.parse(now)).all, ['en', 'de']), r.out);
  ok('it stands where the planner writes it, before the cover', Object.keys(JSON.parse(now)).join() === 'version,title,model,questions,answers,languages,cover,names,chapters,steps,cables,box', Object.keys(JSON.parse(now)));
  ok('the file as it was is kept, and the table is as it was', text(file + '.bak') === was && fs.readdirSync(path.join(w, 'history')).length === 1 && text(w, 'lang', 'de.json') === table && /Readers can choose it\./.test(r.out));
  const again = run(w, '--lang', 'de', '--add');
  ok('a second time nothing is written', again.code === 0 && /already/.test(again.out) && text(file) === now && text(file + '.bak') === was, again.out);
  const fr = run(w, '--lang', 'fr', '--import', save({ Spindle: 'Broche' }, at('fr.json')), '--add');
  ok('another language goes behind it, in one command with its import; missing texts are told', fr.code === 0 && same(load(file).languages, ['de', 'fr']) && text(file).replace(/,\n {2}"fr"/, '') === now && /Readers see the missing texts as they are written/.test(fr.out), fr.out);
  const m = openManual(w), here1 = text(file);
  save(here1.replace('"Turntable"', '"Turning table"'), file);
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  const saved = text(file);
  let why = '';
  try { offer(m, 'es'); } catch (e) { why = e.message; }
  ok('a steps file that somebody saved meanwhile is not written over', /somebody saved .* while this ran/.test(why) && text(file) === saved, why);
  save(was.replace(/\n/g, '\r\n'), file);
  run(w, '--lang', 'de', '--add');
  ok('the line ends of the file stay', text(file).replace(/\r\n/g, '').indexOf('\n') < 0 && text(file).replace(/\r/g, '') === now);
  const p = manual(true);
  for (const f of ['model/model.glb', 'review/questions.json', 'history/as-planned.json']) { fs.mkdirSync(path.dirname(path.join(p, f)), { recursive: true }); fs.copyFileSync(path.join(base, f), path.join(p, f)); }
  run(p, '--lang', 'de', '--add');
  const added = text(p, 'steps.json'), problem = plan(p);
  ok('planning again keeps the field, in its place', !problem && text(p, 'steps.json') === added, problem);
  save(was.replace(' "cover"', ' "languages": "de",\n "cover"'), file);
  const bad = run(w, '--lang', 'de', '--add'), broken = text(file);
  ok('a field that is no list is told and left alone', bad.code === 1 && /"languages" is a list of codes/.test(bad.out) && /was not put in/.test(bad.out) && broken.includes('"languages": "de"'), bad.out);
  const es = run(w, '--lang', 'es', '--import', save({ Spindle: 'Husillo' }, at('es.json')), '--add');
  ok('then the import of the same command is not written either, and that is told', es.code === 1 && /Nothing was written into .*es\.json either/.test(es.out) && !fs.existsSync(path.join(w, 'lang', 'es.json')), es.out);
  save('\ufeff' + was, file);
  const marked = run(w, '--lang', 'de', '--add');
  ok('a steps file with a mark of UTF-8 in front is no obstacle', marked.code === 0 && text(file) === now, marked.out);
  save(was.replace(' "cover"', ' "language": "de",\n "cover"'), file);
  const turned = run(w, '--lang', 'de'), en = run(w, '--lang', 'en', '--import', save({ [first.title]: 'To the base plate' }, at('en.json')), '--add');
  ok('a manual in German is translated into English the same way', turned.code === 1 && /written in German \(de\)/.test(turned.out) && en.code === 0 && same(languagesOf(load(file)).all, ['de', 'en']) && !/no buttons/.test(en.out) && Object.keys(load(file)).indexOf('languages') === Object.keys(load(file)).indexOf('language') + 1, [turned.out, en.out]);
}

// ------------------------------------------------------------------ what a person can do wrong
if (only.includes('errors')) {
  const w = manual(true), was = all(w), target = at('x.json');
  const wrong = [
    ['no language with an action', ['--export', target], /say which language: --export goes with --lang/],
    ['a code in capital letters', ['--lang', 'DE'], /"DE" is not the code of a language: German is "de"/],
    ['the longer code of a language', ['--lang', 'deu'], /German is "de"/],
    ['a name instead of a code', ['--lang', 'german'], /"german" is not the code of a language, such as "de"/],
    ['a code that no language has', ['--lang', 'xq'], /no language has the code "xq"/],
    ['the language the manual is written in', ['--lang', 'en'], /written in English \(en\), so there is nothing to translate/],
    ['an option that does not exist', ['--lang', 'de', '--chekced'], /unknown option "--chekced"/],
    ['an option without its value', ['--lang', 'de', '--export', '--all'], /--export wants a value/],
    ['a path with blanks and without quotation marks', ['--lang', 'de', '--import', 'my', 'file.json'], /"file\.json" stands alone: a path with blanks in it needs quotation marks/],
    ['a path that ends in a backslash', ['--lang', 'de', '--import', 'C:\\my folder" --add'], /leave out the backslash/],
    ['another kind of file to export', ['--lang', 'de', '--export', at('x.xlsx')], /ends in \.json or \.csv/],
    ['another kind of file to import', ['--lang', 'de', '--import', at('x.docx')], /ends in \.json or \.csv/],
    ['a file that is not there', ['--lang', 'de', '--import', at('no.json')], /no\.json does not exist/],
    ['a folder that is not there', ['--lang', 'de', '--export', at('no', 'x.json')], /there is no folder .*no for the exported file/],
    ['an exported file among the tables', ['--lang', 'de', '--export', path.join(w, 'lang', 'missing.json')], /is for the tables of the manual itself/],
    ['two files to import', ['--lang', 'de', '--import', at('1.json'), '--import', at('2.json')], /--import stands there twice/],
    ['checked and not checked', ['--lang', 'de', '--checked', '--not-checked'], /opposite/],
    ['--all without --export', ['--lang', 'de', '--all'], /--all goes with --export/],
    ['--force alone', ['--lang', 'de', '--force'], /--force goes with/],
    ['checked before there is a translation', ['--lang', 'fr', '--checked'], /no translation into French \(fr\) yet/],
    ['a language for the readers before there is a translation', ['--lang', 'fr', '--add'], /no translation into French \(fr\) yet/],
    ['a steps file that is not there', ['--lang', 'de', '--steps', 'steps2.json'], /steps2\.json does not exist/],
    ['a file that is no steps file', ['--lang', 'de', '--steps', 'model/parts.json'], /is not the steps file of a manual/],
  ];
  const bad = wrong.map(([name, args, why]) => { const r = run(w, ...args); return r.code === 1 && why.test(r.out) && r.out.trim().split('\n').length === 1 && r.out.startsWith('translate: ') ? '' : `${name}: ${r.code} ${r.out.trim()}`; }).filter(Boolean);
  ok(`${wrong.length} mistakes: each is told in one sentence`, !bad.length, bad);
  ok('and none of them has changed or written a file', same(all(w), was) && !fs.existsSync(target));
  const nothing = spawnSync(process.execPath, [path.join(here, 'translate.mjs')], { encoding: 'utf8' }), help = spawnSync(process.execPath, [path.join(here, 'translate.mjs'), '--help'], { encoding: 'utf8' }), lost = run(at('nowhere'), '--lang', 'de');
  ok('without anything and with --help: how it is used', nothing.status === 1 && help.status === 0 && help.stdout === nothing.stdout && /--import <file>/.test(help.stdout) && !/^\/\//m.test(help.stdout) && lost.code === 1 && /there is no folder/.test(lost.out));
  const told = (name, doc, why) => { const t = path.join(w, 'lang', 'de.json'), good = text(t); save(doc, t); const now = text(t), r = run(w, '--lang', 'de', '--import', GERMAN); ok(name, r.code === 1 && why.test(r.out) && text(t) === now, r.out); save(good, t); };
  told('a table that cannot be read is not written over', '{ "texts": { "a": "b" ', /de\.json cannot be read as JSON/);
  told('nor one in another language', { language: 'fr', texts: {} }, /says that its language is "fr", not "de"/);
  told('nor one with something that is no text', { language: 'de', texts: { Spindle: ['Spindel'] } }, /translation of "Spindle" is not a text/);
}

// ------------------------------------------------------------------ another manual, all the way
if (opt('data')) {
  const from = path.resolve(opt('data')), w = at('yours'), was = all(path.join(from, 'model')) && text(from, 'steps.json');
  for (const f of ['steps.json', 'model/parts.json']) { fs.mkdirSync(path.dirname(path.join(w, f)), { recursive: true }); fs.copyFileSync(path.join(from, f), path.join(w, f)); }
  const d = load(w, 'steps.json'), mine = readerTexts(d, load(w, 'model', 'parts.json').units).map((t) => t.text);
  const r = run(w, '--lang', 'de', '--export', at('yours.json')), c = run(w, '--lang', 'de', '--export', at('yours.csv'));
  ok(`your manual: ${mine.length} texts to translate, all with their places`, r.code === 0 && c.code === 0 && same(load(at('yours.json')).texts.map((t) => t.text), mine) && load(at('yours.json')).texts.every((t) => t.where && hasWords(t.text)), r.out);
  const fill = (t) => `\u00dcbersetzt: ${t.replace(/(\d)\.(?=\d+ ?mm)/g, '$1,')}`, rows = rowsOf(text(at('yours.csv')).slice(1));
  const sheet = '\ufeff' + [rows[0], ...rows.slice(1).map((x) => [x[0], fill(x[0]), ...x.slice(2)])].map((x) => x.map((y) => `"${y.replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const back = run(w, '--lang', 'de', '--import', save(sheet, at('back.csv')), '--add');
  ok('through a spreadsheet and back: every one is taken, none is doubted', back.code === 0 && same(load(w, 'lang', 'de.json').texts, Object.fromEntries(mine.map((t) => [t, fill(t)]))) && / 0 missing/.test(back.out), back.out.slice(0, 1500));
  ok('the steps file has three lines more and is else the same', text(w, 'steps.json').replace(/ "languages": \[\s+"de"\s+\],\r?\n/, '') === was && text(from, 'steps.json') === was);
}

console.log(`\n${count - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
