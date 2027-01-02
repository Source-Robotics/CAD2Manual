// Tests of the languages (player/src/lang.js, languages.js, lang/<code>.json): what is said, which language a reader gets, and that no
// text of the page is left in English.
//
//   node tools/test_lang.mjs [--only tables,keys,folder,walk,choose,unchecked,tools,offline] [--shots <dir>] [--python <file>] [--keep]
//
//   tables     every function of lang.js, with good and with bad input
//   keys       every text in the code and in index.html has its German, and lang/de.json has none that nobody says
//   folder     what make_web puts into the folder for readers
//   walk       a language that nobody speaks, made here: each text stands between two marks and is 40 in a hundred longer. The page is
//              walked through in it, wide and on a phone, and everything it ever writes has to be between the marks, and to have room
//   choose     which language it is, changing it, and what is remembered
//   unchecked  what a reader is told of a translation that nobody has checked, and the warnings of the original
//   tools      the page for pictures (?capture=1), a step in another web page, the report of a problem, and what is shared
//   offline    a manual that is kept on the device speaks its languages without internet
// They do not depend on each other and can run side by side; "tables" and "folder" need no browser. --shots: also write pictures.
// Everything happens on a copy of the example turntable in .cache/lang-test-<pid>, which is removed afterwards (--keep leaves it).
// No page outside is opened. Exit code 1 if a check fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { launch } from './browser.mjs';
import { makeWeb } from './make_web.mjs';
import { exampleManual, editManual } from './tests/example.mjs';
import { webSite } from './tests/site.mjs';
import { fixedTexts } from '../player/src/languages.js';
import { compared, countWords, day, decimals, hasWords, inLanguage, isCode, key, language, languageFor, languageProblems, languagesOf, many, nameHere, nameOf, named, number, readerTexts, say, speak, speaking, word } from '../player/src/lang.js';
import { kindName, partName, toolName } from '../player/src/names.js';
import { findSteps, makeIndex } from '../player/src/search.js';

const here = path.dirname(fileURLToPath(import.meta.url)), project = path.resolve(here, '..'), src = path.join(project, 'player', 'src'), dist = path.join(project, 'player', 'dist');
const opt = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const fail = (text) => { console.error('test_lang: ' + text); process.exit(1); };
const root = path.join(project, '.cache', `lang-test-${process.pid}`);
if (!process.argv.includes('--keep')) process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
const only = opt('only', 'tables,keys,folder,walk,choose,unchecked,tools,offline').split(',');
const shots = opt('shots', null) ? path.resolve(opt('shots')) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const results = [], errors = [];
const ok = (name, cond, extra = '') => { results.push([!!cond, name]); console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && extra !== '' ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const safe = (f) => { try { return f(); } catch (e) { return 'threw ' + e.message; } };
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const save = (file, x) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof x === 'string' ? x : JSON.stringify(x, null, 1)); };
const GERMAN = json(path.join(src, 'lang', 'de.json'));

// ---------------------------------------------------------------- the manual
let data, doc = null, texts = [], cadFiles = null, browser = null, server = null, url = '';
const WARNING = 'The motor shaft is magnetic: keep steel chips away from it.', DOUBT = 'NOT HELD: nothing holds the upper bearing until the spindle is in.';
/** The steps file of the manual in folder, with other fields, and a table for each language. -> folder */
function variant(folder, more = {}, tables = {}) {
  const to = path.join(root, folder);
  fs.cpSync(data, to, { recursive: true });
  save(path.join(to, 'steps.json'), { ...doc, ...more });
  for (const [code, t] of Object.entries(tables)) save(path.join(to, 'lang', code + '.json'), t);
  return to;
}
/** A table that turns each text into another one that can be told from it. */
const tableOf = (code, f, more = {}) => ({ language: code, checked: false, ...more, texts: Object.fromEntries(texts.map((t) => [t, f(t)])) });
const inGerman = (t) => 'DE ' + t;

function prepare() {
  try { data = editManual(exampleManual(opt('python', null)), path.join(root, 'manual')); } catch (e) { fail(e.message); }
  doc = json(path.join(data, 'steps.json'));
  delete doc.questions; delete doc.answers;
  const S = (id) => doc.steps.find((s) => s.id === id), photo = (name, from) => { fs.mkdirSync(path.join(data, 'pictures'), { recursive: true }); fs.copyFileSync(path.join(src, from), path.join(data, 'pictures', name)); return { file: 'pictures/' + name }; };
  Object.assign(doc, {
    title: 'Test turntable', report: { url: 'https://github.com/me/turntable/issues/new', chat: { url: 'https://example.com/chat' } },
    changes: [{ date: '2026-12-01', text: 'The first version.' }, { date: '2026-12-30', text: 'Longer screws for the bearing block.', steps: ['motor-unit-030', 'turntable-080'] }],
    sources: { 'ISO 4762 M4x10': [{ url: 'https://example.com/list', text: 'Parts list: screws' }, { url: 'https://shop.example.org/p/12' }], 'Motor bracket': [{ url: 'https://example.net/print/bracket.stl', text: 'File to print' }] },
    cover: { note: 'First version: tell us what is unclear.', tips: ['Sort the screws by length first.'], links: [{ url: 'https://example.org/files', text: 'Files to print' }] },
    cables: [{ id: 'power', name: 'Power cable, 20 cm', label: 'to the motor', d: 6, colour: '#c8372d', on: 'Controller board-1', points: [[-46, -6, 20], [-46, -6, 60], [0, -6, 90], [60, -6, 90]] }],
  });
  doc.steps.forEach((s, k) => { if (k % 3) s.status = 'approved'; });
  S('motor-unit-030').notes = [{ kind: 'warning', text: WARNING }, { kind: 'info', text: 'Tighten the screws crosswise.' }, { kind: 'tip', text: 'A drop of oil helps.' }, { kind: 'note', text: 'They are short.' }];
  S('motor-unit-030').links = [{ url: 'https://example.org/torque', text: 'How tight is tight enough' }];
  S('motor-unit-030').status = 'approved';
  S('motor-unit-020').pictures = [{ ...photo('bench.png', 'icon-512.png'), text: 'The motor on the bench' }, photo('motor.png', 'apple-touch-icon.png')];
  Object.assign(S('turntable-head-030'), { status: 'proposed', flags: [DOUBT] });
  S('turntable-060').cables = ['power'];
  save(path.join(data, 'steps.json'), doc);
  const { units } = json(path.join(data, 'model', 'parts.json'));
  cadFiles = new Set(units.map((u) => u.file));
  texts = readerTexts(doc, units).map((t) => t.text).concat(DOUBT.slice(10));
  const why = buildPlayer();
  if (why) fail(why);
}
const serve = async (folder, page = dist) => { const s = await listen(createServer({ dist: page, data: folder, readOnly: true, log: () => {} })); servers.push(s.server); return s.url; };
const servers = [];

/** A page of its own. kept: what this browser remembers from before; init: runs in the page before its own script; loose: what goes wrong in it is looked at by the test; until: what it has to show instead of getting ready. */
async function open(address, { kept = {}, init = null, loose = false, until = null, ...more } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1, locale: 'en-GB', ...more });
  await ctx.route((u) => u.hostname !== '127.0.0.1', (r) => r.fulfill({ contentType: 'text/html', body: '<title>outside</title>' }));
  if (Object.keys(kept).length) await ctx.addInitScript((x) => { if (sessionStorage.getItem('test')) return; sessionStorage.setItem('test', '1'); for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v); }, kept);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.asked = [];
  page.said = [];
  page.on('request', (r) => page.asked.push(new URL(r.url()).pathname));
  page.on('console', (m) => { page.said.push(m.text()); if (m.type() === 'error' && !loose) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(address);
  if (until) await page.waitForSelector(until); else await ready(page);
  return page;
}
const ready = (page) => page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 60000 });
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const see = (page, sel) => page.locator(sel).first().isVisible();
const words = async (page, sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
const spoken = (page) => page.evaluate(() => document.documentElement.lang);
const goTo = (page, id) => page.evaluate((i) => { window.__player.go(window.__player.steps().findIndex((s) => s.id === i), false); }, id);
const picture = async (page, name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, name + '.png') }); } };
/** Press the button of a language, on the cover or in the help, and wait until the page speaks it. */
const choose = async (page, code) => { await page.click(`#ccLangs [data-lang="${code}"]`); await page.waitForFunction((c) => document.documentElement.lang === c, code, { timeout: 5000 }); };

// ---------------------------------------------------------------- lang.js
function tables() {
  const ui = { language: 'de', texts: { Next: 'Weiter', 'Step {n} of {all}': 'Schritt {n} von {all}', '{n} steps': { one: '{n} Schritt', other: '{n} Schritte' }, screw: 'Schraube', Empty: '', Broken: 5, Half: { one: 'x' } } }, mine = { texts: { screw: 'Schräubchen', 'Fit the motor': 'Motor einsetzen' } };
  const German = (f) => speaking('de', ui, mine, f);
  ok('say: in English the text itself, filled in', say('Next') === 'Next' && say('Step {n} of {all}', { n: 2, all: 9 }) === 'Step 2 of 9' && say('{n} mm', { n: 2.5 }) === '2.5 mm');
  ok('say: in another language from its table', German(() => say('Step {n} of {all}', { n: 2, all: 9 })) === 'Schritt 2 von 9' && German(() => say('{n} mm', { n: 2.5 })) === '2,5 mm');
  ok('say: a text without a translation, or with one that is none, stays as it is', German(() => [say('Back'), say('Empty'), say('Broken'), say('Half')].join()) === 'Back,Empty,Broken,Half');
  ok('say: a brace that nobody fills stays, and a name from the inside of the language is none', say('{a} {b}', { a: 1 }) === '1 {b}' && say('{toString}', {}) === '{toString}' && German(() => say('constructor')) === 'constructor' && say('{a}', { a: '{b}', b: 'x' }) === '{b}');
  ok('many: one and several, in English and with the forms of a language', many(1, '{n} step', '{n} steps') === '1 step' && many(0, '{n} step', '{n} steps') === '0 steps' && German(() => many(1, '{n} step', '{n} steps') + many(3, '{n} step', '{n} steps') + many(2, 'one {a}', 'two {a}', { a: 'x' })) === '1 Schritt3 Schrittetwo x');
  ok('many: a language with more forms than two', speaking('pl', { texts: { '{n} steps': { one: '{n} krok', few: '{n} kroki', many: '{n} kroków', other: '{n} kroku' } } }, null, () => [1, 3, 5, 1.5].map((n) => many(n, '{n} step', '{n} steps')).join()) === '1 krok,3 kroki,5 kroków,1,5 kroku');
  const half = (texts) => speaking('pl', { texts: { '{n} steps': texts, Next: ' ', Back: { one: 'x', other: '' } } }, null, () => [1, 3, 5].map((n) => many(n, '{n} step', '{n} steps')).concat(say('Next'), say('Back')).join());
  ok('many, say: a form that is still empty in the file is none', half({ one: '', few: '', many: '', other: '' }) === '1 step,3 steps,5 steps,Next,Back' && half({ one: '{n} krok', few: '{n} kroki' }) === '1 krok,3 kroki,5 steps,Next,Back' && half({ few: '', other: '{n} kroku' }) === '1 kroku,3 kroku,5 kroku,Next,Back', [half({ one: '', few: '', many: '', other: '' }), half({ one: '{n} krok', few: '{n} kroki' })]);
  const real = (f) => speaking('de', GERMAN, mine, f);
  ok('named: a part called "Stop" is not the button "Stop", a kind of part the page knows itself, and the table of the manual counts first', same(real(() => ['Stop.SLDPRT', 'Back', 'Light_2', 'motor', 'screw', 'Fit the motor'].map(partName)), ['Stop', 'Back', 'Light 2', 'Motor', 'Schr\u00e4ubchen', 'Motor einsetzen']) && same(real(() => [toolName('Light'), toolName('hex-3'), kindName('pcb'), kindName('Page'), kindName('constructor'), named('Done')]), ['Light', 'Innensechskantschl\u00fcssel 3 mm', 'Platine', 'Page', 'constructor', 'Done']), real(() => ['Stop.SLDPRT', 'Back'].map(partName)));
  ok('word: the table of the manual counts before that of the page', German(() => word('screw')) === 'Schräubchen' && speaking('de', ui, null, () => word('screw')) === 'Schraube' && word('screw') === 'screw');
  ok('speaking: for a moment only, also when something goes wrong in it', language() === 'en' && safe(() => German(() => { throw new Error('x'); })) === 'threw x' && language() === 'en' && German(() => language()) === 'de');
  speak('de', ui);
  const on = [language(), say('Next')];
  speak('nonsense!');
  ok('speak: until something else is said; what is no language is English', same(on, ['de', 'Weiter']) && language() === 'en' && say('Next') === 'Next');
  ok('speak: a table that is none does no harm', [null, 5, 'x', [], {}, { texts: null }, { texts: 5 }, { texts: [] }].every((t) => safe(() => speaking('de', t, t, () => say('Next') + word('screw') + many(2, 'a', 'b'))) === 'Nextscrewb'));
  ok('key: gives back what it gets', key('Part') === 'Part');
  ok('numbers and days', number(2.5) === '2.5' && number(1234.5) === '1234.5' && decimals(2, 1) === '2.0' && day('2027-01-31') === '31 January 2027' && German(() => [number(2.5), number(1234), decimals(2, 1), day('2027-01-31')].join(' ')) === '2,5 1234 2,0 31. Januar 2027');
  ok('names of languages: what each calls itself, and what it is called here', nameOf('de') === 'Deutsch' && nameOf('en') === 'English' && nameOf('fr') === 'Français' && nameHere('de') === 'German' && German(() => nameHere('en')) === 'Englisch' && nameOf('') === '' && nameHere('?') === '?');
  ok('codes: what is one and what is none', ['de', 'en', 'pt-BR', 'zh-Hant'].every(isCode) && ['', 'DE', 'german', 'de_AT', 'de-at', '../de', 'de/..', 5, null, undefined, {}, ['de']].every((c) => !isCode(c)));
  ok('languages of a manual: its own first, each once', same(languagesOf({}), { own: 'en', all: ['en'] }) && same(languagesOf({ language: 'de', languages: ['en', 'de', 'en', 'x!', 5] }), { own: 'de', all: ['de', 'en'] }) && [null, { languages: 'de' }, { language: 5 }, { languages: null }].every((d) => same(languagesOf(d), { own: 'en', all: ['en'] })));
  ok('languages of a manual: what is wrong is said', languageProblems({ language: 'de', languages: ['en'] }).length === 0 && languageProblems(null).length === 0 && languageProblems({ language: 'German', languages: ['de', '../x'] }).length === 2 && languageProblems({ languages: 'de' }).length === 1);
  const L = { own: 'en', all: ['en', 'de', 'pt-BR'] };
  ok('the one a browser asks for: the first that is there, also in another form, else the own one', languageFor(['fr', 'de-AT', 'en'], L) === 'de' && languageFor(['pt'], L) === 'pt-BR' && languageFor(['fr'], L) === 'en' && languageFor(null, L) === 'en' && languageFor([], { own: '', all: [] }) === '');
  ok('the one a browser asks for: the letters count before the order in the list', same([['zh-TW'], ['zh-HK', 'en'], ['zh-CN'], ['zh'], ['zh-Hant-HK']].map((a) => languageFor(a, { own: 'en', all: ['en', 'zh-Hans', 'zh-Hant'] })), ['zh-Hant', 'zh-Hant', 'zh-Hans', 'zh-Hans', 'zh-Hant']) && languageFor(['sr-Latn-RS'], { own: 'en', all: ['en', 'sr', 'sr-Latn'] }) === 'sr-Latn' && languageFor(['zh-TW'], { own: 'en', all: ['en', 'zh-Hans'] }) === 'zh-Hans' && languageFor(['?', ''], L) === 'en');
  const Z = '\u5148\u628a\u56db\u9897\u87ba\u4e1d\u8f7b\u8f7b\u62e7\u5165\uff0c\u7136\u540e\u4ea4\u53c9\u62e7\u7d27\u3002';      // "First turn in all four screws lightly, then tighten them crosswise."
  ok('words: those of a language without blanks are counted by its letters, the others as always', countWords(Z) === 8 && countWords('M3 ' + Z) === 9 && countWords(' 4 \u00d7 M3 screws,  by hand ') === 6 && [null, undefined, '', 5].map(countWords).join() === '0,0,0,1', countWords(Z));
  const [hit] = findSteps(makeIndex([{ id: 'a', title: 'x', chapter: 'y', text: Z.repeat(5) + '\u78c1\u94c1' + Z.repeat(5), parts: [], tools: [], notes: [] }]), ['\u78c1\u94c1']);
  ok('search: a long text without blanks is shown with what stands round the word', hit.where[0].text.length > 60 && hit.where[0].text.length < 100 && hit.where[0].marks.map(([a, b]) => hit.where[0].text.slice(a, b)).join() === '\u78c1\u94c1', hit.where);

  const d = {
    title: 'T', logo: { file: 'a', text: 'Logo of it' }, cover: { note: 'A note', tips: ['A tip', 5], links: [{ url: 'u', text: 'A link' }] }, report: { url: 'u', text: 'Tell us', chat: { url: 'c', text: 'Talk' } }, changes: [{ date: '2027-01-01', text: 'Changed' }],
    names: { A: { name: 'Plate', kind: 'sheet' } }, sources: { Wire: [{ url: 'u', text: 'The shop' }] }, chapters: [{ id: 'c', title: 'Base', result: 'base', optional: 'Only so' }], cables: [{ id: 'w', name: 'Wire', label: 'to the motor' }],
    steps: [{ id: 's1', chapter: 'c', title: 'Fit it', text: 'So', turn: 'Turn it', notes: [{ kind: 'warning', text: 'Hot' }], pictures: [{ file: 'p', text: 'It' }], links: [{ url: 'u', text: 'More of it' }], tools: ['hex-2.5', 'soldering iron', 'Ph-2'] }, null],
  }, before = JSON.stringify(d);
  const all = ['Logo of it', 'A note', 'A tip', 'A link', 'Tell us', 'Talk', 'Changed', 'Plate', 'sheet', 'The shop', 'Base', 'base', 'Only so', 'Wire', 'to the motor', 'Fit it', 'So', 'Turn it', 'Hot', 'It', 'More of it'];
  const t = { texts: Object.fromEntries(['T', ...all].map((x) => [x, '<' + x + '>'])) }, got = inLanguage(d, t), left = [];
  JSON.stringify(got, (k, v) => { if (typeof v === 'string' && all.includes(v)) left.push(v); return v; });
  ok('a manual in another language: every text a reader sees is another one', left.length === 0 && got.title === '<T>' && got.steps[0].notes[0].text === '<Hot>', left);
  ok('a manual in another language: ids, files, addresses and tools stay, and the one it was made from too', JSON.stringify(d) === before && got.steps[0].id === 's1' && got.chapters[0].id === 'c' && got.report.url === 'u' && got.names.A && same(got.steps[0].tools, d.steps[0].tools) && got.steps[1] === null);
  ok('a manual in another language: a cable is still found in the sources', got.sources['<Wire>'] && got.sources['<Wire>'][0].text === '<The shop>');
  ok('a manual in another language: without a table it is the same, and broken fields do no harm', same(inLanguage(d, null), d) && [{}, { steps: 5 }, { steps: [5], cover: 'x', names: [], cables: {}, report: 5, sources: 5 }].every((x) => same(safe(() => inLanguage(x, t)), x)));
  const list = readerTexts(d, [{ file: 'A', kind: 'fastener' }, { file: 'Bracket', kind: 'fastener' }]);
  ok('the texts of a manual: each once, with its places, also what is worked out from the CAD', all.every((x) => list.filter((y) => y.text === x).length === 1) && same(list.find((x) => x.text === 'Hot').where, ['step s1']) && ['soldering iron', 'screw', 'Bracket'].every((x) => list.some((y) => y.text === x)), list.map((x) => x.text));
  ok('the texts of a manual: sizes and codes are none', !list.some((x) => x.text === 'T') && ['M3\u00d78', '608ZZ', 'CAN', '4 \u00d7 M3'].every((x) => !hasWords(x)) && ['M3 nut', 'Fit it'].every(hasWords));
  const c = compared(list, { texts: { Hot: 'Hei\u00df', Gone: 'Weg', So: ' ' } });
  ok('what a table is worth: what is missing, what nobody says any more', c.done === 1 && c.missing.length === list.length - 1 && same(c.unused, ['Gone']), c.unused);
}

// ---------------------------------------------------------------- the German of the page
const STRING = `'(?:[^'\\\\\\n]|\\\\.)*'|"(?:[^"\\\\\\n]|\\\\.)*"`, readString = (s) => Function('return ' + s)();
/** What the code says through lang.js: { texts: text -> its files, counted: those that count, odd: a call with something else than a text } */
function saidInCode() {
  const out = new Map(), counted = new Set(), odd = [], REVIEW = ['edit.js', 'quick.js', 'questions.js', 'lang.js'];
  const add = (text, file) => out.set(text, [...(out.get(text) || []), file]);
  const files = [...fs.readdirSync(src).filter((f) => f.endsWith('.js') && !REVIEW.includes(f)).map((f) => path.join(src, f)), ...fs.readdirSync(here).filter((f) => f.endsWith('.mjs') && !f.startsWith('test_')).map((f) => path.join(here, f))];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), name = path.basename(file);
    if (!/\blang\.js'/.test(text)) continue;
    for (const m of text.matchAll(new RegExp(`\\b(?:say|key|word)\\(\\s*(${STRING})(?=\\s*\\)|\\s*,\\s*(?:\\{|\\w+\\s*\\)))`, 'g'))) add(readString(m[1]), name);
    for (const m of text.matchAll(new RegExp(`\\bmany\\(\\s*[^,]+,\\s*(${STRING}),\\s*(${STRING})`, 'g'))) { add(readString(m[2]), name); counted.add(readString(m[2])); }
    for (const m of text.matchAll(/\b(?:say|many)\(\s*[`]/g)) odd.push(`${name}: ${text.slice(m.index, m.index + 60)}`);      // a text with values in it is another one each time
  }
  return { texts: out, counted, odd };
}
async function keys() {
  const code = saidInCode(), page = await (await browser.newContext()).newPage();
  await page.setContent(fs.readFileSync(path.join(src, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, ''));
  const fixed = await page.evaluate(`(${fixedTexts})(document.body).map((x) => x.text)`), used = new Map(code.texts);
  for (const t of fixed) used.set(t, [...(used.get(t) || []), 'index.html']);
  await page.context().close();
  ok('keys: the texts of the code and of index.html are found', code.texts.size > 150 && fixed.length > 40 && ['Next', 'Loading the model', 'Search the steps'].every((t) => fixed.includes(t)) && !fixed.includes('Approve') && !fixed.includes('Write a remark'), [code.texts.size, fixed.length]);
  ok('keys: every text is one that stands in the code as it is, and the style sheet has none', code.odd.length === 0 && ![...fs.readFileSync(path.join(src, 'style.css'), 'utf8').matchAll(/content: *(["'])(.*?)\1/g)].some((m) => hasWords(m[2])), code.odd);
  const have = Object.keys(GERMAN.texts), none = [...used].filter(([t]) => !have.includes(t)).map(([t, f]) => `${JSON.stringify(t)} (${f[0]})`), idle = have.filter((t) => !used.has(t));
  ok(`keys: each of the ${used.size} has its German`, none.length === 0, none);
  ok('keys: lang/de.json has no text that nobody says', idle.length === 0, idle);
  const holes = (t) => [...new Set(String(t).match(/\{\w+\}/g) || [])].sort(), forms = (v) => (typeof v === 'string' ? [v] : Object.values(v));
  const lost = Object.entries(GERMAN.texts).filter(([k, v]) => forms(v).some((f) => !f.trim() || !same(holes(f), holes(k)))).map(([k]) => k);
  ok('keys: each German text has the same {places} as the English one', lost.length === 0, lost);
  const wrong = Object.entries(GERMAN.texts).filter(([k, v]) => (typeof v === 'string') === code.counted.has(k) || (typeof v !== 'string' && !(v.one && v.other))).map(([k]) => k);
  ok('keys: those that count have a form for one and for several, the others have one', wrong.length === 0, wrong);
  const personal = Object.entries(GERMAN.texts).filter(([, v]) => forms(v).some((f) => /\b(du|dich|dir|dein\w*|Ihr|Ihre\w*|Ihnen|ihr)\b/.test(f) || /["']/.test(f))).map(([k]) => k);
  ok('keys: the German speaks to nobody, and has the German quotation marks', personal.length === 0, personal);
}

// ---------------------------------------------------------------- the folder for readers
function folder() {
  const work = variant('folder-work', { languages: ['de', 'fr', 'it'] }, { de: { ...tableOf('de', inGerman), name: 'Deutsch', note: 'by hand', from: 'my notes', source: 'a machine' }, it: '{ "language": "it", "texts": ' }), out = path.join(root, 'folder-out');
  const t = json(path.join(work, 'lang', 'de.json'));
  t.texts['A text of an older version'] = 'Alt'; delete t.texts[WARNING]; delete t.texts.screw;
  save(path.join(work, 'lang', 'de.json'), t);
  const made = makeWeb({ data: work, out }), steps = json(path.join(out, 'data', 'steps.json')), mine = json(path.join(out, 'data', 'lang', 'de.json')), files = json(path.join(out, 'files.json')).files;
  ok('folder: it has what the page says in the language, and the texts of the manual', same(json(path.join(out, 'lang', 'de.json')), GERMAN) && mine.texts[doc.steps[0].title] === inGerman(doc.steps[0].title) && mine.texts[DOUBT.slice(10)] === inGerman(DOUBT.slice(10)));
  ok('folder: of the table only what readers need', same(Object.keys(mine), ['language', 'name', 'note', 'checked', 'texts']) && !('A text of an older version' in mine.texts), Object.keys(mine));
  ok('folder: both are on the list of the files that are kept on a device', files['lang/de.json'] > 1000 && files['data/lang/de.json'] === fs.statSync(path.join(out, 'data', 'lang', 'de.json')).size);
  const marked = makeWeb({ data: variant('folder-marked', { languages: ['de'] }, { de: '\ufeff' + JSON.stringify(tableOf('de', inGerman)) }), out: path.join(root, 'folder-marked-out') });
  ok('folder: a file that an editor saved with a mark in front is read, as the page reads it', marked.files.includes('data/lang/de.json') && json(path.join(marked.out, 'data', 'steps.json')).languages.length === 1, marked.notes);
  const lamp = { ...doc.names, [Object.keys(doc.names)[0]]: { name: 'Light', kind: 'screw' } }, t3 = tableOf('de', inGerman);
  delete t3.texts.screw;
  ok('folder: a part that is called like a button is missing when it has no translation', same(makeWeb({ data: variant('folder-lamp', { languages: ['de'], names: lamp }, { de: t3 }), out: path.join(root, 'folder-lamp-out') }).languages[0].missing.map((m) => m.text), ['Light']));
  ok('folder: a language whose texts are missing or broken is left out, and that is said', same(steps.languages, ['de']) && made.notes.some((n) => /^Fran\u00e7ais .*lang\/fr\.json is missing/.test(n)) && made.notes.some((n) => /^Italiano .*lang\/it\.json cannot be read/.test(n)) && !fs.existsSync(path.join(out, 'data', 'lang', 'it.json')), [steps.languages, made.notes]);
  ok('folder: it says how many texts are missing; a word that the page knows itself is not', made.languages.length === 1 && same(made.languages[0].missing.map((m) => m.text), [WARNING]) && made.languages[0].texts > 50 && made.languages[0].checked === false, made.languages);
  const again = safe(() => makeWeb({ data: work, out }));
  ok('folder: made again over itself', again.files && same(again.files, made.files), String(again));
  const plain = variant('folder-plain'), less = safe(() => makeWeb({ data: plain, out }));
  ok('folder: without languages nothing of them is there, also not from the time before', less.files && !fs.existsSync(path.join(out, 'lang')) && !fs.existsSync(path.join(out, 'data', 'lang')) && !('languages' in json(path.join(out, 'data', 'steps.json'))) && !('language' in json(path.join(out, 'data', 'steps.json'))) && less.languages.length === 0, String(less));
  makeWeb({ data: work, out });
  save(path.join(out, 'lang', 'notes.txt'), 'mine');
  ok('folder: one that holds something else beside the tables is left alone', /holds something this tool did not make \(lang\/notes\.txt\)/.test(safe(() => makeWeb({ data: work, out }))));
  const at = variant('folder-at', { languages: ['de-AT'] }, { 'de-AT': tableOf('de-AT', inGerman, { checked: true }) }), there = makeWeb({ data: at, out: path.join(root, 'folder-at-out') });
  ok('folder: "de-AT" speaks with the table "de"', there.files.includes('lang/de.json') && there.files.includes('data/lang/de-AT.json') && there.languages[0].checked && safe(() => makeWeb({ data: at, out: path.join(root, 'folder-at-out') })).files, String(there.files));
  const own = variant('folder-own', { language: 'de', languages: ['en'] }, { en: tableOf('en', (x) => 'EN ' + x) }), g = makeWeb({ data: own, out: path.join(root, 'folder-own-out') }), html = fs.readFileSync(path.join(g.out, 'index.html'), 'utf8'), app = json(path.join(g.out, 'manifest.json'));
  ok('folder: a manual that is written in German says so from its first line', html.includes('<html lang="de" data-edition="reader">') && html.includes('<title>Test turntable \u00b7 Montageanleitung</title>') && html.includes('content="Test turntable: Montageanleitung in 3D') && app.lang === 'de' && json(path.join(g.out, 'data', 'steps.json')).language === 'de' && g.files.includes('lang/de.json') && g.languages[0].missing.length === 0, [app, g.languages]);
  const bad = makeWeb({ data: variant('folder-bad', { language: 'German', languages: 'de' }), out: path.join(root, 'folder-bad-out') });
  ok('folder: fields that are none are said and left out', bad.notes.filter((n) => /^"languages?" is/.test(n)).length === 2 && !('language' in json(path.join(bad.out, 'data', 'steps.json'))), bad.notes);
  const t2 = tableOf('de', inGerman); t2.texts[WARNING] = 'Siehe ' + ['C:', 'Users', 'somebody', 'motor.txt'].join('\\');
  ok('folder: a place on a computer in a translation is found', makeWeb({ data: variant('folder-place', { languages: ['de'] }, { de: t2 }), out: path.join(root, 'folder-place-out') }).notes.some((n) => /^data\/lang\/de\.json names a place on a computer/.test(n)));
}

// ---------------------------------------------------------------- a language that nobody speaks
/** The text between two marks and 40 in a hundred longer, in words as long as German ones. What stands in braces stays. */
function longer(t) {
  const more = Math.ceil(t.replace(/\{\w+\}/g, 'xxx').length * 0.4);
  return `\u27e6${t}${t.length < 12 ? 'n\u00fcgesamt'.slice(0, more) : ' ' + 'l\u00e4ngere Worte stehen hier genug '.repeat(9).slice(0, more).trim()}\u27e7`;
}
/** Runs in the page: remembers every text that stands on it at any time, also for a moment or out of sight, from when the language is there. window.__seen: text -> its place */
const RECORD = () => {
  const seen = window.__seen = new Map(), AT = ['aria-label', 'title', 'placeholder', 'alt', 'aria-valuetext', 'aria-description'];
  let all = false;
  const place = (e) => { const p = e.closest('[id]'); return (p ? '#' + p.id : '') + (p === e ? '' : ' ' + e.tagName.toLowerCase()); };
  const take = (text, e, at = '') => {
    if (!at && e.closest('#found span')) text = e.closest('#found span').textContent;      // what was searched for is marked in it: the whole text is meant
    const t = (text || '').trim();
    if (t && !seen.has(t)) seen.set(t, place(e) + (at && ' ' + at));
  };
  const skip = (e) => !e || !!e.closest('[data-review], script, style');
  const element = (e) => {
    if (skip(e)) return;
    for (const at of AT) take(e.getAttribute(at), e, at);
    for (const c of e.childNodes) { if (c.nodeType === 1) element(c); else if (c.nodeType === 3) take(c.nodeValue, e); }
  };
  new MutationObserver((list) => {
    if (document.documentElement.lang !== 'de') return;
    if (!all) { all = true; element(document.querySelector('title')); element(document.body); return; }
    for (const r of list) {
      if (r.type === 'attributes') { if (r.attributeName !== 'lang' && !skip(r.target)) take(r.target.getAttribute(r.attributeName), r.target, r.attributeName); } else if (r.type === 'characterData') { if (!skip(r.target.parentElement)) take(r.target.nodeValue, r.target.parentElement); } else for (const n of r.addedNodes) { if (n.nodeType === 1) element(n); else if (n.nodeType === 3 && !skip(n.parentElement)) take(n.nodeValue, n.parentElement); }
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['lang', ...AT] });
};
/** Runs in the page: what sticks out, is cut off, or lies on something else. Dots at the end of a line are no fault. */
const FIT = () => {
  const out = [], W = innerWidth, H = innerHeight, lines = [], name = (e, t) => `${(e.closest('[id]') || e).id || e.tagName} "${t.trim().slice(0, 40)}"`;
  if (document.documentElement.scrollWidth > W) out.push(`the page is ${document.documentElement.scrollWidth} wide`);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement;
    if (!n.nodeValue.trim() || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || e.closest('.sr, [data-review], textarea, option')) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    const b = r.getBoundingClientRect(), what = name(e, n.nodeValue);
    if (!b.width) continue;
    let dots = false, from = 0, to = W;
    for (let p = e; p && p !== document.body && !dots; p = p.parentElement) {
      const s = getComputedStyle(p), q = p.getBoundingClientRect(), button = /^(BUTTON|A)$/.test(p.tagName) && s.display !== 'inline';
      if (s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none' || p.id === 'parts') { dots = true; from = q.left; to = q.right; }      // on a phone the parts of a step are one line that is pushed sideways
      else if ((button || s.overflowX !== 'visible') && (b.left < q.left - 1 || b.right > q.right + 1)) out.push(`${what} is wider than ${p.id || p.className || p.tagName}`);
      else if (button && (b.top < q.top - 1 || b.bottom > q.bottom + 1)) out.push(`${what} is higher than its button`);
    }
    if (!dots && (b.left < -1 || b.right > W + 1)) out.push(`${what} sticks out of the window`);
    if (!e.closest('#more, #hint, #notice, #pickInfo, #partFrom')) for (const c of r.getClientRects()) { const l = { left: Math.max(c.left, from), right: Math.min(c.right, to), top: c.top, bottom: c.bottom, width: Math.min(c.right, to) - Math.max(c.left, from) }, x = (l.left + l.right) / 2, y = (l.top + l.bottom) / 2, hit = l.width > 1 && x > 0 && x < W && y > 0 && y < H && document.elementFromPoint(x, y); if (hit && (e.contains(hit) || hit.contains(e))) lines.push({ e, l, what }); }
  }
  for (const a of lines) for (const b of lines) if (a !== b && a.what < b.what && a.l.left < b.l.right - 3 && b.l.left < a.l.right - 3 && a.l.top < b.l.bottom - 5 && b.l.top < a.l.bottom - 5) out.push(`${a.what} lies on ${b.what}`);
  return [...new Set(out)];
};
/** What is left of a text without what stands between the marks: names and codes may, the few words that come from the browser (a day, the name of a language), and an address that has no other text. */
function unsaid(text) {
  let t = text, was;
  do { was = t; t = t.replace(/\u27e6[^\u27e6\u27e7]*(\u27e7|\u2026$)|^\u2026[^\u27e6\u27e7]*\u27e7/g, ' '); } while (t !== was);      // the search shows a piece of a long text, with dots where it was cut
  return t.replace(/\d+\. (Januar|Februar|M\u00e4rz|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember) \d{4}/g, ' ').replace(/\b(English|Deutsch)\b/g, ' ').replace(/^[\w-]+(\.[\w-]+)+(\/\S*)?$/, '').trim();
}
/** What was written on the page and did not go through lang.js. Over a part stands the name of its CAD file, and the original of a warning is looked at by itself. */
const strays = async (page) => (await page.evaluate(() => [...window.__seen])).filter(([t, at]) => (hasWords(unsaid(t)) || /\{\w+\}/.test(t)) && t !== WARNING && !(at.endsWith(' title') && cadFiles.has(t))).map(([t, at]) => `${at}: ${t.slice(0, 90)}`);

const met = new Set();
async function walk() {
  const words = { id: 'before-010', chapter: 'before', title: 'Read this first', text: 'Clear the bench.', parts: [], status: 'approved' }, chapters = doc.chapters.map((c) => (c.id === 'turntable-head' ? { ...c, result: undefined } : c));      // a step that is only words, and a sub-assembly without a name
  const t = tableOf('de', longer), page = path.join(root, 'page');
  for (const x of ['Before you begin', words.title, words.text]) t.texts[x] = longer(x);
  const work = variant('walk', { languages: ['de'], chapters: [{ id: 'before', title: 'Before you begin' }, ...chapters], steps: [words, ...doc.steps] }, { de: t });
  fs.cpSync(dist, page, { recursive: true });
  save(path.join(page, 'lang', 'de.json'), { language: 'de', texts: Object.fromEntries(Object.keys(GERMAN.texts).map((t) => [t, typeof GERMAN.texts[t] === 'string' ? longer(t) : { one: longer(t), other: longer(t) }])) });
  const made = makeWeb({ data: work, out: path.join(root, 'walk-out'), dist: page }), site = await listen(createServer({ dist: made.out, data: path.join(made.out, 'data'), readOnly: true, log: () => {} }));
  servers.push(site.server);
  ok('walk: the manual for readers has all of its texts in it', made.languages[0].missing.length === 0, made.languages[0].missing);
  await Promise.all([['wide', { viewport: { width: 1400, height: 900 } }], ['phone', PHONE]].map(([name, size]) => tour(name, site.url, size)));
  const said = saidInCode().texts, onPage = Object.keys(GERMAN.texts).filter((t) => !said.has(t) || said.get(t).some((f) => f.endsWith('.js'))), unmet = onPage.filter((t) => !met.has(t));      // without what only the PDF and the video say
  ok(`walk: most of what the page can say was met (${onPage.length - unmet.length} of ${onPage.length})`, unmet.length < onPage.length * 0.25, unmet);
  if (process.argv.includes('--unmet')) console.log(unmet.join('\n'));
}

/** Everything a reader can open, one after the other. */
async function tour(name, address, size) {
  const phone = name === 'phone', before = new Set();
  const look = async (page, what, sel = null) => {            // sel: what has to be open, so that nothing is looked at that is not there
    await page.waitForTimeout(350);
    await page.evaluate(() => { for (const e of document.querySelectorAll('body *:not([data-review], [data-review] *)')) for (const side of ['::before', '::after']) { const [, t] = /^"(.*?)"/.exec(getComputedStyle(e, side).content) || []; if (t && !window.__seen.has(t)) window.__seen.set(t, `#${(e.closest('[id]') || {}).id} ${side}`); } });      // what the style sheet writes
    const there = !sel || await see(page, sel), fit = await page.evaluate(FIT), stray = (await strays(page)).filter((s) => !before.has(s));
    for (const s of stray) before.add(s);
    for (const t of await page.evaluate(() => [...window.__seen.keys()])) for (const k of KEYS_LONGER) if (!met.has(k[0]) && k[1].test(t)) met.add(k[0]);
    ok(`walk: ${name}: ${what}`, there && !stray.length && !fit.length, [...(there ? [] : [sel + ' is not to be seen']), ...stray, ...fit].slice(0, 12));
    await picture(page, `walk-${name}-${what.replace(/\W+/g, '-')}`);
  };
  const open1 = (q, more = {}) => open(address + '/' + q, { ...size, init: RECORD, ...more });
  const kept = { 'manual.settings': '{"place":true}' };
  const p = await open1('?lang=de', { kept });
  await p.waitForFunction(() => window.__seen.size > 50);
  await look(p, 'the cover', '#ccCheck');
  await p.click('#ccDate button');
  await look(p, 'what changed', '#news');
  await p.keyboard.press('Escape');
  await p.locator('#ccParts li input').first().check({ force: true });
  await p.evaluate(() => document.querySelector('#ccHave').scrollIntoView({ block: 'center' }));
  await look(p, 'the cover with a tick', '#ccHaveNone');
  await p.click('#ccHaveNone');
  await look(p, 'the cover without ticks again', '#ccHave');
  await p.evaluate(() => { document.querySelector('#ccCols').scrollTop = 1e5; });
  await look(p, 'the end of the cover', '#ccTools');
  await p.click('#ccGo');
  await look(p, 'the card of a chapter', '#chapterCard');
  await p.click('#ccGo');
  await look(p, 'the first step', '#title');
  for (const id of await p.evaluate(() => window.__player.steps().map((s) => s.id))) { await goTo(p, id); await p.waitForTimeout(120); const bad = await p.evaluate(FIT); if (bad.length) ok(`walk: ${name}: step ${id}`, false, bad.slice(0, 6)); }
  await look(p, 'every step');
  await goTo(p, 'motor-unit-030');
  await look(p, 'a step with a warning', '#stepTell');
  const shut = !(await see(p, '#notes .original'));
  await p.evaluate(() => document.querySelector('#notes .orig').click());
  await p.evaluate(() => document.querySelector('#notes').scrollIntoView());
  await p.waitForTimeout(100);
  const original = await words(p, '#notes .original');
  ok(`walk: ${name}: the original of a warning is there when it is asked for, and stands nowhere else`, shut && original === WARNING && await p.evaluate((t) => [...document.querySelectorAll('*')].every((e) => e.children.length || e.textContent.trim() !== t || e.matches('.original, .original *')), WARNING), [shut, original]);
  await p.evaluate(() => document.querySelector('#stepFoot').scrollIntoView());
  await p.click('#shareBtn');
  await p.click('#shareLink');
  await look(p, 'sharing a step', '#shareSay');
  await p.click('#shareCode');
  await look(p, 'sharing the code', '#shareSay');
  await p.evaluate(() => { document.execCommand = () => false; Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); });
  await p.click('#shareLink');
  await look(p, 'sharing in a browser that does not copy', '#shareText');
  await p.keyboard.press('Escape');
  await p.evaluate(() => { const a = document.querySelectorAll('#stepTell a')[1]; a.addEventListener('click', (e) => e.preventDefault()); a.click(); });
  await look(p, 'the chat, nothing copied', '#stepTell');
  await p.evaluate(() => { document.execCommand = () => true; document.querySelectorAll('#stepTell a')[1].click(); });
  await look(p, 'the chat, copied', '#stepTell');
  await goTo(p, 'motor-unit-mount-030');
  await p.evaluate(() => { const b = document.querySelector('#parts .get'); b.scrollIntoView(); b.click(); });
  await look(p, 'where a part comes from', '#partFrom');
  await p.keyboard.press('Escape');
  await goTo(p, 'motor-unit-020');
  await p.evaluate(() => document.querySelector('#photos button').click());
  await look(p, 'a photo', '#photoView');
  await p.evaluate(() => document.querySelector('#pvNext').click());
  await look(p, 'the photo after it', '#photoView');
  await p.keyboard.press('Escape');
  await goTo(p, 'turntable-head-030');
  await look(p, 'a step with an open doubt', '#doubts');
  await p.waitForTimeout(2500);
  const spot = await p.evaluate(() => { const c = document.querySelector('#gl'), r = c.getBoundingClientRect(); for (let y = 90; y < c.clientHeight - 60; y += 6) for (let x = 60; x < c.clientWidth - 60; x += 6) if (window.__player.unitAt(x, y) && document.elementFromPoint(x + r.left, y + r.top) === c) return { x: x + r.left, y: y + r.top }; return null; });
  if (phone) await p.touchscreen.tap(spot.x, spot.y); else await p.mouse.click(spot.x, spot.y);
  await look(p, 'the name of a part', '#pickInfo');
  await p.click('#helpBtn');
  await look(p, 'the help', '#ccTips');
  await p.keyboard.press('Escape');
  await p.click('#setBtn');
  await look(p, 'the settings', '#settings');
  await p.evaluate(() => { document.querySelector('#settings').scrollTop = 1e5; for (const e of document.querySelectorAll('#settings *')) if (e.scrollHeight > e.clientHeight + 5 && getComputedStyle(e).overflowY === 'auto') e.scrollTop = 1e5; });
  await look(p, 'the end of the settings', '#set-keep');
  await p.evaluate(() => document.querySelector('#settings input[name="set-theme"][value="dark"]').click());
  await p.click('#setReset');
  await look(p, 'the settings, back to normal', '#setReset');
  await p.click('#set-keep');
  await p.waitForFunction(() => caches.keys().then((k) => k.some((x) => x.endsWith('state')) && /MB/.test(document.querySelector('#set-say-keep').textContent)), null, { timeout: 20000 }).catch(() => {});
  await look(p, 'kept on the device', '#set-keep');
  await p.click('#setClose');
  await p.click('#menuBtn');
  await look(p, 'the contents', '#toc');
  for (const [what, text] of [['a text', 'Screw'], ['a number', '3'], ['nothing', 'xyzzy']]) { await p.fill('#findText', text); await look(p, 'searching for ' + what, what === 'nothing' ? '#findSay' : '#found'); }
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
  await p.evaluate(() => window.__player.go(window.__player.steps().length - 1, false));
  await look(p, 'the last step');
  await p.context().setOffline(true);
  await p.reload(); await ready(p);
  await p.waitForTimeout(800);
  await look(p, 'without internet', '#keptLine');
  await p.context().close();

  const r = await open1('?lang=de#step=motor-unit-030', { kept: { ...kept, ['manual.seen /data/steps.json ' + doc.title]: '{"date":"2026-12-01","texts":["The first version."]}' } });
  await look(r, 'a step that changed since', '#stepNews');
  await r.goto(address + '/?lang=de'); await ready(r);
  await look(r, 'the cover of somebody who was here', '#ccOnBox');
  await r.click('#ccDate button');
  await look(r, 'what changed for somebody who was here', '#news .new');
  await r.context().close();
  const calm = await open1('?lang=de#step=motor-unit-030', { reducedMotion: 'reduce', kept: { 'manual.settings': '{"end":"next"}' } });
  await calm.click('#setBtn');
  await look(calm, 'the settings of a device that wants less movement', '#settings');
  await calm.click('#setClose');
  await calm.click('#fsBtn');
  await look(calm, 'the whole screen', '#title');
  await calm.context().close();
  for (const [what, q, sel] of [['a step in another web page', '?embed=1&lang=de#step=motor-unit-030', '#embedBar'], ['an embedded step that is not there', '?embed=1&lang=de#step=gone', '#embedNone'], ['an embedded step without a picture', '?embed=1&lang=de#step=before-010', '#embedNone']]) {
    const e = await open1(q, { ...(phone ? { viewport: { width: 366, height: 275 } } : {}), until: sel });
    if (sel === '#embedNone') await e.waitForTimeout(600);
    await look(e, what, sel);
    if (what === 'a step in another web page') { await e.click('#embedStart'); await look(e, 'an embedded step that is held', '#embedDone'); }
    await e.context().close();
  }
  const lost = await open(address + '/?lang=de', { ...size, loose: true, init: `(${RECORD})(); const f = window.fetch; window.fetch = (u, ...a) => (String(u.url || u).endsWith('parts.json') ? Promise.resolve(new Response('', { status: 404 })) : f(u, ...a));` });
  await look(lost, 'a model that cannot be loaded', '#loading');
  await lost.context().close();
}
const KEYS_LONGER = Object.keys(GERMAN.texts).map((t) => [t, new RegExp('\u27e6' + t.split(/\{\w+\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\S]*') + (t.length < 12 ? '' : ' l\u00e4'))]);

// ---------------------------------------------------------------- which language, and changing it
const HERE = 'manual.language', remembered = (page) => page.evaluate((k) => localStorage.getItem(k), HERE);
/** Everything that stands on the page, to compare it: the texts and the labels, in their order. */
const everything = (page) => page.evaluate(() => [document.title, document.documentElement.lang, ...[...document.querySelectorAll('#app, #app *')].flatMap((e) => [...['aria-label', 'title', 'placeholder', 'alt'].map((a) => e.getAttribute(a) || ''), ...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue.trim())])].filter(Boolean));
async function choosing() {
  const title = doc.steps[0].title, on = (page) => page.evaluate(() => window.__player.describe(0).title), is = async (page, code) => (await spoken(page)) === code && (await on(page)) === (code === 'de' ? inGerman(title) : title);
  const de = tableOf('de', inGerman), sure = { ...de, checked: true };
  const [raw, good, broken, own, alone] = await Promise.all([serve(variant('c-raw', { languages: ['de'] }, { de })), serve(variant('c-good', { languages: ['de'] }, { de: sure })), serve(variant('c-broken', { languages: ['de', 'fr', 'it'] }, { de, it: '<h1>Not found</h1>' })),
    serve(variant('c-own', { language: 'de', languages: ['en'] }, { en: tableOf('en', (x) => 'EN ' + x, { checked: true }) })), serve(variant('c-alone'))]);

  await Promise.all([
    (async () => {
      const p = await open(raw + '/?lang=de');
      ok('choose: the address says which', await is(p, 'de') && (await words(p, '#next')) === 'Weiter' && (await p.title()) === inGerman(doc.title) + ' \u00b7 Montageanleitung' && (await remembered(p)) === null);
      await p.context().close();
    })(),
    (async () => {
      const p = await open(raw + '/');
      ok('choose: somebody with an English browser reads the original, and can have the other', await is(p, 'en') && await see(p, '#ccLangs') && (await p.locator('#ccLangs button').allInnerTexts()).join() === 'English,Deutsch' && (await words(p, '#ccLangSay').catch(() => '')) === '' && !p.url().includes('lang='));
      await choose(p, 'de');
      ok('choose: a click changes it at once, and the browser remembers it', await is(p, 'de') && (await remembered(p)) === 'de' && p.url().includes('lang=de') && (await p.evaluate(() => document.activeElement.dataset.lang)) === 'de' && (await p.getAttribute('#ccLangs [data-lang="de"]', 'aria-pressed')) === 'true', p.url());
      await p.goto(raw + '/'); await ready(p);
      ok('choose: the next time it opens in that language', await is(p, 'de'));
      await p.goto(raw + '/?lang=en'); await ready(p);
      ok('choose: but the address counts more', await is(p, 'en') && (await remembered(p)) === 'de');
      await p.goto(good + '/'); await ready(p);
      await p.evaluate((k) => localStorage.setItem(k, '"><b>'), HERE);
      await p.reload(); await ready(p);
      ok('choose: nonsense that is remembered is nothing', await is(p, 'en'));
      await p.context().close();
    })(),
    (async () => {
      const p = await open(raw + '/', { locale: 'de-AT' });
      ok('choose: a German browser alone does not get what nobody has checked: it is offered, in German', await is(p, 'en') && (await words(p, '#ccLangSay')) === 'Diese Anleitung gibt es auch auf Deutsch.' && (await p.getAttribute('#ccLangSay', 'lang')) === 'de');
      await picture(p, 'offer');
      await choose(p, 'de');
      ok('choose: taken, the offer is gone', await is(p, 'de') && !(await see(p, '#ccLangSay')));
      await p.context().close();
      const q = await open(good + '/', { locale: 'de-AT' });
      ok('choose: a checked one it gets at once', await is(q, 'de') && (await remembered(q)) === null && !(await see(q, '#ccCheck')));
      await q.context().close();
      const r = await open(good + '/', { locale: 'de-DE', kept: { [HERE]: 'en' } });
      ok('choose: what was chosen before counts more than the browser', await is(r, 'en'));
      await r.goto(raw + '/?lang=xx'); await ready(r);
      ok('choose: a language that is not there is not asked for', await is(r, 'en') && !r.asked.some((x) => x.includes('xx')), r.asked);
      await r.context().close();
    })(),
    (async () => {
      const u = await serve(variant('c-odd', { languages: ['de', 'pt-BR'], cables: [{ ...doc.cables[0], name: 'Light', label: 'Stop' }], steps: doc.steps.map((s) => (s.id === 'turntable-060' ? { ...s, title: 'constructor', notes: [{ kind: 'constructor', text: 'toString' }, { kind: 'Done', text: '<b>x</b> {n}' }] } : s)) },
        { de: { ...de, texts: { ...de.texts, [title]: 5, [doc.steps[1].title]: ['x'], [doc.steps[2].title]: '  ', [doc.steps[3].title]: '<b>{n}</b> & <img src=x>' } }, 'pt-BR': tableOf('pt-BR', (x) => 'PT ' + x) })), p = await open(u + '/?lang=DE');
      const t = await p.evaluate(() => window.__player.steps().map((s) => s.title));
      ok('choose: what is no text in a table is none, and markup in one is only text', (await spoken(p)) === 'de' && same(t.slice(0, 4), [title, doc.steps[1].title, doc.steps[2].title, '<b>{n}</b> & <img src=x>']) && t[4] === inGerman(doc.steps[4].title), t.slice(0, 5));
      await goTo(p, 'turntable-060');
      ok('choose: names without a translation stay as they are: none becomes the word of a button, or something from the inside of the language', same(await p.locator('#notes li').allTextContents(), ['constructortoString', 'Done<b>x</b> {n}']) && (await words(p, '#title')) === 'constructor' && (await p.locator('#parts .nm').allTextContents()).includes('Light') && same(await p.evaluate(() => window.__player.seek('turntable-060', 1).named), ['Stop']), [await p.locator('#notes li').allTextContents(), await p.locator('#parts .nm').allTextContents()]);
      for (const [asked, is] of [['pt-br', 'pt-BR'], ['pt_BR', 'pt-BR'], ['de-AT', 'de']]) { await p.goto(u + '/?lang=' + asked); await ready(p); ok(`choose: an address with ${asked} means ${is}`, (await spoken(p)) === is && p.url() === u + '/?lang=' + is, p.url()); }
      await p.context().close();
    })(),
    (async () => {
      const none = () => { for (const s of ['localStorage', 'sessionStorage']) Object.defineProperty(window, s, { get() { throw new DOMException('no', 'SecurityError'); } }); };
      const p = await open(good + '/', { init: none, locale: 'de-DE' }), first = await spoken(p);
      await choose(p, 'en');
      const at = p.url();
      await p.reload(); await ready(p);
      ok('choose: a browser that remembers nothing: the address says what was chosen', first === 'de' && at === good + '/?lang=en' && await is(p, 'en'), [first, at, p.url()]);
      await p.context().close();
      const q = await open(good + '/#step=motor-unit-030'), at2 = () => q.evaluate(() => [window.__player.state().id, location.search + location.hash]);
      await q.evaluate(() => { location.hash = '#step=turntable-060'; }); await q.waitForTimeout(400);
      await q.click('#helpBtn'); await choose(q, 'de'); await q.keyboard.press('Escape'); await q.waitForTimeout(600);
      const closed = await at2();
      await q.goBack(); await q.waitForTimeout(600);
      ok('choose: the back button still leads to the step before, in the language of now', same([closed, await at2()], [['turntable-060', '?lang=de#step=turntable-060'], ['motor-unit-030', '?lang=de#step=motor-unit-030']]) && await is(q, 'de'), [closed, await at2()]);
      await q.context().close();
      const r = await open(good + '/?lang=de#step=motor-unit-030', { ...PHONE, viewport: { width: 320, height: 568 }, kept: { 'manual.settings': '{"text":1.3}' } });
      ok('choose: on the smallest phone with the largest text the German buttons have room', same((await r.evaluate(FIT)).filter((x) => /^(prev|next|replay)/.test(x)), []), await r.evaluate(FIT));
      const hint = await r.evaluate(() => { const e = document.querySelector('#hint'), t = document.createRange(); t.selectNodeContents(e); return [e.hidden, Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)), e.getBoundingClientRect().width / e.parentElement.clientWidth]; });
      ok('choose: there the line that says what a tap does takes the width of the picture, not half of it: it lay on the names of parts', !hint[0] && hint[1] <= 2 && hint[2] > 0.6, hint);
      const files = await r.evaluate(() => { const li = document.createElement('li'); document.querySelector('#notes').append(li); return [document.querySelector('#title'), document.querySelector('#text'), li].map((e) => { e.textContent = 'long_name_of_a_printed_part_with_underscores.STEP'; return Math.max(0, e.scrollWidth - e.clientWidth, Math.round(e.getBoundingClientRect().right) - innerWidth); }); });
      ok('choose: there the long name of a file in a title, a text or a note goes on in the next line', same(files, [0, 0, 0]), files);
      await r.goto(good + '/?lang=de'); await ready(r);
      const cover = await r.evaluate(() => { const box = (q) => { const t = document.createRange(); t.selectNodeContents(document.querySelector(q)); return t.getBoundingClientRect(); }, pic = document.querySelector('#ccPic').getBoundingClientRect(); return { on: !document.querySelector('#chapterCard').hidden, width: pic.width, gaps: ['#ccKicker', '#ccTitle'].map((q) => Math.round(pic.left - box(q).right)) }; });
      ok('choose: and on its cover the picture lies beside the words, not on them', cover.on && cover.width >= 50 && cover.gaps.every((g) => g >= 0), cover);
      await goTo(r, 'motor-unit-020');
      await r.evaluate(() => document.querySelector('#photos button').click());
      const behind = await r.evaluate(() => getComputedStyle(document.querySelector('#photoView')).backgroundColor);
      ok('choose: there the words of the page do not show through behind the caption of a large picture', +/[\d.]+(?=\)$)/.exec(behind)[0] >= 0.94, behind);
      await r.keyboard.press('Escape'); await r.click('#menuBtn');
      const search = await r.evaluate(() => { const e = document.querySelector('#findText'), s = getComputedStyle(e), c = document.createElement('canvas').getContext('2d'); c.font = s.font; return { room: e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - c.measureText(e.placeholder).width, end: s.textOverflow }; });
      ok('choose: there the words in the empty search box end in dots when they do not fit, not in half a letter', search.room < 0 && search.end === 'ellipsis', search);
      // a long name of a part: where a line may end in it is asked of the browser, one that cannot tell syllables in German breaks it anywhere
      const names = await r.evaluate(() => {
        const name = 'Kugellagergehäuse', free = Object.assign(document.createElement('div'), { lang: 'de', style: 'hyphens: auto; position: absolute; width: 1px' });
        const lines = (e) => { const t = document.createRange(), out = []; let y = null; e.textContent = name; for (let i = 0; i < name.length; i++) { t.setStart(e.firstChild, i); t.setEnd(e.firstChild, i + 1); const b = [...t.getClientRects()].pop(); if (y !== null && b.top > y + 4) out.push(i); y = b.top; } return out; };
        document.body.append(free);
        const may = lines(free);
        return { may, at: ['ccParts', 'parts'].map((id) => { const list = Object.assign(document.createElement('ul'), { id }), e = free.cloneNode(); e.className = 'nm'; e.removeAttribute('lang'); list.append(e); document.body.append(list); e.style.cssText = 'position: absolute; font-size: 16px; width: 110px'; return [getComputedStyle(e).hyphens, lines(e)]; }) };
      });
      ok('choose: a long German name in a list of parts breaks at a syllable', names.at.every(([how, at]) => how === 'auto' && at.length && (!names.may.length || at.every((i) => names.may.includes(i)))), names);
      await r.context().close();
    })(),
    (async () => {
      const p = await open(alone + '/', { locale: 'de-DE', kept: { [HERE]: 'de' } });
      await p.keyboard.press('s').catch(() => {});
      ok('choose: a manual with one language shows no choice and asks for no table', await is(p, 'en') && !(await see(p, '#ccLang')) && (await p.locator('input[name="set-language"]').count()) === 0 && !p.asked.some((x) => x.includes('/lang/')) && !p.url().includes('lang='), p.asked);
      await p.goto(alone + '/?lang=de'); await ready(p);
      ok('choose: nor does a link make it another', await is(p, 'en'));
      await p.context().close();
    })(),
    (async () => {
      const p = await open(good + '/#step=motor-unit-030', { kept: { 'manual.settings': '{"place":true}' } });
      await p.waitForTimeout(3500);
      await p.mouse.move(500, 400); await p.mouse.down(); await p.mouse.move(560, 430, { steps: 4 }); await p.mouse.up();
      await p.keyboard.press('s');
      const before = await everything(p), view = await p.evaluate(() => window.__player.view()), asked = p.asked.length;
      await p.evaluate(() => document.querySelector('#settings input[name="set-language"][value="de"]').click());
      await p.waitForFunction(() => document.documentElement.lang === 'de');
      const now = p.asked.slice(asked), state = await p.evaluate(() => window.__player.state());
      ok('choose: in the settings it changes on the same step, and only the two tables are fetched', state.id === 'motor-unit-030' && state.t === 1 && !state.playing && same([...now].sort(), ['/data/lang/de.json', '/lang/de.json']) && (await words(p, '#title')) === inGerman('Screw the stepper motor to the motor bracket') && (await words(p, '#settings')).includes('Einstellungen'), [state, now]);
      ok('choose: the view stays as the reader turned it, and the keyboard where it was', same(await p.evaluate(() => window.__player.view()), view) && state.userCam && (await p.evaluate(() => document.activeElement.value)) === 'de', [view]);
      await picture(p, 'changed');
      await p.evaluate(() => document.querySelector('#settings input[name="set-language"][value="en"]').click());
      await p.waitForFunction(() => document.documentElement.lang === 'en');
      const after = await everything(p), other = before.filter((x, k) => x !== after[k]);
      ok('choose: back again every word is the one of before', same(after, before), [other.slice(0, 5), after.length, before.length]);
      ok('choose: and nothing was loaded for it', p.asked.length === asked + 2, p.asked.slice(asked));
      await p.evaluate(() => { for (let k = 0; k < 5; k++) for (const c of ['de', 'en', 'de']) document.querySelector(`#settings input[name="set-language"][value="${c}"]`).click(); });
      await p.waitForTimeout(500);
      ok('choose: pressed many times, the last one counts', await is(p, 'de') && (await p.locator('input[name="set-language"]:checked').inputValue()) === 'de');
      await p.click('#setClose'); await p.click('#menuBtn'); await p.fill('#findText', 'DE Fit the upper'); await p.waitForTimeout(250);
      ok('choose: the contents and the search go along', (await words(p, '#toc')).includes(inGerman('Turntable')) && (await p.locator('#found button').count()) === 1 && (await words(p, '#findSay')) === '1 Schritt gefunden');
      await p.context().close();
    })(),
    (async () => {
      const p = await open(raw + '/', { kept: { 'manual.seen /data/steps.json Test turntable': '{"date":"2026-12-01","texts":["The first version."]}' } });
      const have = () => p.locator('#ccParts li').evaluateAll((l) => l.map((x, k) => (x.querySelector('input').checked ? k : -1)).filter((k) => k >= 0)), fresh = () => p.evaluate(() => document.querySelector('#ccDate b').textContent);
      for (const k of [0, 3, 5]) await p.locator('#ccParts li input').nth(k).check({ force: true });
      const first = [await have(), await fresh()];
      await choose(p, 'de');
      const then = [await have(), await fresh(), await words(p, '#ccHaveText')];
      await p.reload(); await ready(p);
      const last = [await have(), await fresh()];
      await p.goto(raw + '/#step=motor-unit-030'); await p.reload(); await ready(p);
      const news = await words(p, '#stepNews');
      ok('choose: ticks and what is new for a reader are the same in every language', same(first[0], [0, 3, 5]) && first[1] === 'Changed since you were here' && same(then, [[0, 3, 5], 'Seit dem letzten Besuch ge\u00e4ndert', '3 von 22 vorhanden.']) && same(last, then.slice(0, 2)) && news.includes(inGerman('Longer screws for the bearing block.')), [first, then, last, news]);
      await p.context().close();
      const q = await open(raw + '/?lang=de#step=turntable-060', { kept: { 'manual.settings': '{"place":true}' } });
      await q.goto(raw + '/?lang=en'); await ready(q);
      ok('choose: the place where somebody stopped is found in the other language', (await words(q, '#ccGo')) === 'Go on at step 12', await words(q, '#ccGo'));
      await q.context().close();
    })(),
    (async () => {
      const p = await open(broken + '/', { loose: true }), said = (sel) => words(p, sel);
      await p.click('#ccLangs [data-lang="fr"]');
      await p.waitForFunction(() => document.querySelector('#ccLangSay').textContent);
      ok('choose: a table that is missing: that is said, and everything stays as it was', await is(p, 'en') && (await said('#ccLangSay')) === 'The texts in French could not be loaded.' && (await remembered(p)) === null && (await p.evaluate(() => window.__player.error)) === null);
      await p.click('#ccLangs [data-lang="it"]');
      await p.waitForFunction(() => /Italian/.test(document.querySelector('#ccLangSay').textContent));
      await choose(p, 'de');
      ok('choose: one that is broken too, and another can still be had', await is(p, 'de') && !(await see(p, '#ccLangSay')));
      await p.keyboard.press('Escape');
      await p.click('#setBtn');
      await p.evaluate(() => document.querySelector('#settings input[name="set-language"][value="fr"]').click());
      await p.waitForFunction(() => /Franz\u00f6sisch/.test(document.querySelector('#settings').textContent));
      ok('choose: the same in the settings, in the language that is read', (await words(p, '#settings')).includes('Die Texte auf Franz\u00f6sisch konnten nicht geladen werden.') && (await p.locator('input[name="set-language"]:checked').inputValue()) === 'de');
      await p.goto(broken + '/?lang=fr'); await ready(p);
      ok('choose: also when the address asks for it', await is(p, 'en') && (await said('#ccLangSay')) === 'The texts in French could not be loaded.');
      await p.context().close();
    })(),
    (async () => {
      const p = await open(own + '/', { locale: 'fr-FR' });
      ok('choose: a manual that is written in German speaks German, without a translation', (await spoken(p)) === 'de' && (await on(p)) === title && (await words(p, '#next')) === 'Weiter' && (await words(p, '#ccTools')).includes('Innensechskantschl\u00fcssel 2,5 mm') && !(await see(p, '#ccCheck')) && !p.url().includes('lang='));
      await choose(p, 'en');
      ok('choose: and English when it is translated', (await on(p)) === 'EN ' + title && (await words(p, '#next')) === 'Next' && (await words(p, '#ccTools')).includes('2.5 mm hex key') && p.url().includes('lang=en'));
      await p.context().close();
      const q = await open(own + '/?review=1&auto=0&lang=en');
      ok('choose: the review shows the original, in English words', (await on(q)) === title && await see(q, '#rvApprove') && (await words(q, '#next')) === 'Next' && (await q.locator('input[name="set-language"]').count()) === 0);
      await q.evaluate(() => window.__player.edit({ do: 'merge', step: 'turntable-080' }));
      await q.click('#helpBtn'); await q.click('#ccDate button');
      ok('choose: in the review the list of what changed knows the steps of now', same(await q.locator('#news li').evaluateAll((l) => l.map((x) => x.querySelectorAll('.steps a').length)), [1, 0]) && !(await q.evaluate(() => window.__player.steps().some((s) => s.id === 'turntable-080'))));
      await q.context().close();
    })(),
  ]);
}

// ---------------------------------------------------------------- a translation that nobody has checked
async function unchecked() {
  const de = tableOf('de', inGerman), [raw, good] = await Promise.all([serve(variant('u-raw', { languages: ['de'] }, { de })), serve(variant('u-good', { languages: ['de'] }, { de: { ...de, checked: true } }))]);
  const SAYS = 'Diese \u00dcbersetzung hat noch niemand gepr\u00fcft, und vielleicht hat ein Computer sie gemacht. Wenn etwas falsch aussieht, gilt das Original auf Englisch.';
  const p = await open(raw + '/?lang=de');
  ok('unchecked: the cover says so, in that language', (await words(p, '#ccCheck')) === SAYS + ' Original lesen', await words(p, '#ccCheck'));
  await goTo(p, 'motor-unit-030');
  await p.click('#helpBtn');
  ok('unchecked: so does the help', await see(p, '#ccCheck') && (await words(p, '#ccCheck')).startsWith(SAYS));
  await p.keyboard.press('Escape');
  const links = await p.locator('#notes li').evaluateAll((l) => l.map((x) => [x.className, x.querySelectorAll('.orig').length]));
  ok('unchecked: a warning, and only that, has a way to its original', links.filter(([, n]) => n).length === 1 && links[0][1] === 1, links);
  await p.click('#notes .orig');
  ok('unchecked: it shows the warning as it was written', (await words(p, '#notes .original')) === WARNING && (await p.getAttribute('#notes .original', 'lang')) === 'en' && (await p.getAttribute('#notes .orig', 'aria-expanded')) === 'true' && (await words(p, '#notes li')).includes(inGerman(WARNING)));
  await picture(p, 'warning');
  await p.click('#notes .orig');
  ok('unchecked: and hides it again', !(await see(p, '#notes .original')));
  await p.click('#setBtn');
  ok('unchecked: the settings say it in a few words', (await words(p, '#settings')).includes('\u00dcbersetzung, nicht gepr\u00fcft'));
  await p.click('#setClose');
  await p.click('#helpBtn');
  await p.click('#ccCheck button');
  await p.waitForFunction(() => document.documentElement.lang === 'en');
  ok('unchecked: one click leads back to the original', (await p.evaluate(() => window.__player.describe(2).title)) === doc.steps[2].title && !(await see(p, '#ccCheck')) && (await p.evaluate(() => window.__player.state().id)) === 'motor-unit-030' && (await p.locator('#notes .orig').count()) === 0);
  await p.context().close();
  const q = await open(good + '/?lang=de');
  const cover = await see(q, '#ccCheck');
  await goTo(q, 'motor-unit-030');
  ok('unchecked: nothing of all that when somebody has checked it', !cover && (await q.locator('#notes .orig').count()) === 0 && (await words(q, '#notes li')).includes(inGerman(WARNING)));
  await q.context().close();
}

// ---------------------------------------------------------------- pictures for a tool, a frame, the report and the link
async function tools() {
  const de = tableOf('de', inGerman), at = await serve(variant('t', { languages: ['de'] }, { de })), web = await serve(variant('t-web', { languages: ['de'], address: 'https://example.com/manuals/turntable' }, { de }));
  const data = (page) => page.evaluate(() => { const P = window.__player, steps = P.steps(); return { lang: document.documentElement.lang, steps: steps.map((s) => s.title), all: steps.map((s) => { const d = P.describe(s.index, 16); return { ...d, parts: d.parts.map((x) => [x.name, x.kind]) }; }), chapters: [...new Set(steps.map((s) => s.chapter))].map((c) => { const d = P.chapter(c, 16); return [d.title, d.condition, d.tools, d.parts.map((x) => x.name)]; }), named: P.seek('turntable-060', 1).named, manual: P.manual() }; });
  const [a, b, c] = await Promise.all(['/?capture=1', '/?capture=1&lang=de', '/?capture=1&lang=en'].map(async (q) => { const p = await open(at + q, { locale: 'de-DE', kept: { [HERE]: 'de' } }); const d = { ...await data(p), asked: p.asked.filter((x) => x.includes('/lang/')) }; await p.context().close(); return d; }));
  ok('tools: without a language the pictures are as they always were, whoever takes them', a.lang === 'en' && same(a.steps, doc.steps.map((s) => s.title)) && same(a.named, ['to the motor']) && a.asked.length === 0 && same({ ...a, asked: 0 }, { ...c, asked: 0 }), [a.lang, a.named, a.asked]);
  const d = b.all[2], e = b.all.find((s) => s.id === 'turntable-head-030');
  ok('tools: with one the steps, chapters and labels are in it', b.lang === 'de' && b.steps.every((t, k) => t === inGerman(doc.steps[k].title)) && b.chapters.every(([t, k], n) => t === inGerman(doc.chapters[n].title) && (!k || k.startsWith('DE '))) && same(b.named, [inGerman('to the motor')]) && same(a.manual, b.manual), [b.lang, b.named]);
  ok('tools: and so are tools, notes, kinds, doubts and how to turn it', d.tools[0] === 'Innensechskantschl\u00fcssel 2,5 mm' && d.notes[0].kind === 'warning' && d.notes[0].text === inGerman(WARNING) && d.parts[0][1] === inGerman('screw') && e.doubts[0].label === 'ohne Halt' && e.doubts[0].text === inGerman(DOUBT.slice(10)) && /^Ansicht von unten/.test(b.all[1].turn) && d.links[0].text.startsWith('DE '), [d, e.doubts, b.all[1].turn]);
  const x = await open(at + '/?capture=1&lang=fr', { loose: true });
  ok('tools: one that cannot be loaded is an error there, not a picture in the wrong language', /lang\/fr\.json/.test(await x.evaluate(() => window.__player.error || '')));
  await x.context().close();
  const torn = path.join(root, 't-page');
  fs.cpSync(dist, torn, { recursive: true });
  save(path.join(torn, 'lang', 'de.json'), '<h1>Not found</h1>');
  const y = await open(await serve(path.join(root, 't'), torn) + '/?capture=1&lang=de', { loose: true }), z = await open(at + '/?capture=1&lang=german', { loose: true }), why = (page) => page.evaluate(() => window.__player.error || '');
  ok('tools: nor is there one with half of it in English, or for a word that is no language', /lang\/de\.json/.test(await why(y)) && /"german" is not the code/.test(await why(z)), [await why(y), await why(z)]);
  await y.context().close(); await z.context().close();

  const f = await open(at + '/?embed=1&lang=de#step=motor-unit-030');
  ok('tools: a step in another web page speaks the language of its address', (await words(f, '#embedWhat')).startsWith('Schritt 3: DE Screw') && (await words(f, '#embedLink')) === 'Anleitung \u00f6ffnen' && (await words(f, '#embedStart')) === 'Schritt zeigen' && (await f.getAttribute('#embedLink', 'href')) === at + '/?lang=de#step=motor-unit-030' && (await f.getAttribute('#embedWarn', 'href')).includes('lang=de'), await f.getAttribute('#embedLink', 'href'));
  await f.context().close();
  const g = await open(at + '/?embed=1#step=motor-unit-030', { locale: 'de-DE', kept: { [HERE]: 'de' } });
  ok('tools: and nothing else than that decides it', (await words(g, '#embedLink')) === 'Open the manual' && !(await g.getAttribute('#embedLink', 'href')).includes('lang'));
  await g.context().close();

  const copy = () => { window.__copied = []; document.execCommand = () => false; Object.defineProperty(Clipboard.prototype, 'writeText', { value: (t) => { window.__copied.push(t); return Promise.resolve(); } }); };
  const p = await open(at + '/?lang=de#step=motor-unit-030', { init: copy }), report = new URL(await p.locator('#stepTell a').first().getAttribute('href')), body = report.searchParams.get('body');
  ok('tools: the report is for the maker: in the language of the manual, with the title as it was written, and says what was read', report.searchParams.get('title') === 'Step 3: Screw the stepper motor to the motor bracket' && body.startsWith('Manual: Test turntable\nStep 3 of 22: Screw the stepper motor to the motor bracket\n') && body.includes('\nRead in German\n') && body.includes('\nManual updated 30 December 2026\n') && body.includes('What is wrong:') && (await words(p, '#stepTell a')) === 'Problem melden', body);
  await p.click('#shareBtn');
  for (const id of ['#shareLink', '#shareCode']) { await p.click(id); await p.waitForTimeout(150); }
  const given = await p.evaluate(() => window.__copied);
  ok('tools: what is shared leads to the same language', given[0] === at + '/?lang=de#step=motor-unit-030' && given[1].includes(`src="${at}/?embed=1&amp;lang=de#step=motor-unit-030"`) && given[1].includes('title="DE Test turntable, Schritt 3: DE Screw'), given);
  await p.goto(at + '/?lang=en#step=motor-unit-030'); await p.reload(); await ready(p);
  const plain = new URL(await p.locator('#stepTell a').first().getAttribute('href')).searchParams.get('body');
  await p.click('#shareBtn'); await p.click('#shareLink'); await p.waitForTimeout(150);
  ok('tools: of the original neither says a word', !plain.includes('Read in') && (await p.evaluate(() => window.__copied.at(-1))) === at + '/#step=motor-unit-030', plain);
  await p.goto(web + '/?lang=de#step=motor-unit-030'); await p.reload(); await ready(p);
  await p.click('#shareBtn'); await p.click('#shareLink'); await p.waitForTimeout(150);
  ok('tools: with the address of the manual too', (await p.evaluate(() => window.__copied.at(-1))) === 'https://example.com/manuals/turntable/?lang=de#step=motor-unit-030' && new URL(await p.locator('#stepTell a').first().getAttribute('href')).searchParams.get('body').includes('https://example.com/manuals/turntable/?lang=de#step=motor-unit-030'), await p.evaluate(() => window.__copied.at(-1)));
  await p.context().close();

  const s = await open(at + '/?lang=de#step=motor-unit-030');
  await s.click('#menuBtn');
  const find = async (text) => { await s.fill('#findText', text); await s.waitForTimeout(250); return s.locator('#found button').allInnerTexts(); };
  ok('tools: the search finds the translated texts, and a step by its number in both languages', (await find('DE Screw the stepper')).length === 1 && (await find('Schritt 7'))[0].includes('DE Fit the upper bearing') && (await find('step 7'))[0].includes('DE Fit the upper bearing') && (await find('Innensechskant')).length > 3);
  await s.context().close();
}

// ---------------------------------------------------------------- without internet
async function offline() {
  const site = path.join(root, 'o-site'), de = tableOf('de', inGerman);
  makeWeb({ data: variant('o', { languages: ['de'] }, { de }), out: path.join(site, 'a') });
  const web = await webSite(site), p = await open(web.url + '/a/', { kept: { 'manual.settings': '{"place":true}' } });
  await p.click('#setBtn');
  await p.waitForTimeout(700);
  await p.click('#set-keep');
  await p.waitForFunction(() => document.querySelector('#set-keep').textContent === 'Remove', null, { timeout: 30000 });
  ok('offline: the two tables are kept with the manual', await p.evaluate(async () => { const all = []; for (const c of await caches.keys()) for (const r of await (await caches.open(c)).keys()) all.push(new URL(r.url).pathname); return ['/a/lang/de.json', '/a/data/lang/de.json'].every((f) => all.includes(f)); }));
  await p.reload(); await ready(p);                       // from here on the worker stands between
  await p.context().setOffline(true);
  await web.stop();
  await p.goto(web.url + '/a/'); await ready(p);
  await p.waitForFunction(() => !document.querySelector('#keptLine').hidden);
  ok('offline: it opens in the language of the manual', (await spoken(p)) === 'en' && (await words(p, '#keptLine')) === 'You see the manual of 30 December 2026, without internet.', await words(p, '#keptLine'));
  await choose(p, 'de');
  ok('offline: and speaks the other one, which was not read before', (await p.evaluate(() => window.__player.describe(0).title)) === inGerman(doc.steps[0].title) && (await words(p, '#keptLine')) === 'Anleitung vom 30. Dezember 2026, ohne Internet.', await words(p, '#keptLine'));
  await picture(p, 'offline');
  await p.reload(); await ready(p);
  ok('offline: it stays in it when it is opened again', (await spoken(p)) === 'de' && p.url().endsWith('/a/?lang=de') && (await words(p, '#next')) === 'Weiter', p.url());
  await p.context().close();
}

// ---------------------------------------------------------------- run
const T0 = performance.now();
const all = { tables, keys, folder, walk, choose: choosing, unchecked, tools, offline }, parts = only.filter((name) => all[name]);
if (parts.length !== only.length) fail(`--only takes ${Object.keys(all).join(', ')}`);
if (parts.some((name) => name !== 'tables')) prepare();
if (parts.some((name) => name !== 'tables' && name !== 'folder')) browser = await launch(fail);
await Promise.all(parts.map(async (name) => { try { await all[name](); } catch (e) { ok(`${name}: the test ran to its end`, false, e.stack || String(e)); } }));
if (browser) {
  ok('no errors on any page', errors.length === 0, errors.slice(0, 4).join(' || '));
  await browser.close();
  for (const s of servers) { s.closeAllConnections(); s.close(); }
}
const bad = results.filter(([good]) => !good);
console.log(`\n${results.length - bad.length} of ${results.length} checks pass, ${((performance.now() - T0) / 1000).toFixed(0)} s${bad.length ? '\nFAILED:\n  ' + bad.map(([, n]) => n).join('\n  ') : ''}`);
process.exit(bad.length ? 1 : 0);
