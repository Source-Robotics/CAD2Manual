// Tests of what a reader gets beside the steps: a step typed into the address, what a screen reader says, telling of a problem,
// where a part comes from, the date of the manual and what changed since they were here, and the search in the contents. Also every
// function of player/src/about.js, which reads what the author wrote for them, with good and with bad input.
//
//   node tools/test_reader.mjs [--only about,looking,address,heard,tell,sources,tapped,news,search,review] [--shots <dir>] [--python <file>] [--keep]
//
//   --only   some of the parts; they do not depend on each other and can run side by side. "about" and "looking" need no browser.
//   --shots  also write pictures of what was looked at.
// Everything happens on a copy of the example turntable in .cache/reader-test-<pid>, which is removed afterwards (--keep leaves it).
// No page outside is opened: what a link leads to is answered here. Exit code 1 if a check fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { launch } from './browser.mjs';
import { makeWeb } from './make_web.mjs';
import { exampleManual, editManual } from './tests/example.mjs';
import { aboutProblems, addressOf, changesOf, dateOfManual, readerAbout, reportAddress, reportOf, sourcesOf } from '../player/src/about.js';
import { findSteps, fold, makeIndex, wordsOf } from '../player/src/search.js';
import { dayWords, knownOf, newFor } from '../player/src/news.js';

const here = path.dirname(fileURLToPath(import.meta.url)), project = path.resolve(here, '..');
const opt = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const fail = (text) => { console.error('test_reader: ' + text); process.exit(1); };
const root = path.join(project, '.cache', `reader-test-${process.pid}`);
if (!process.argv.includes('--keep')) process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
const only = opt('only', 'about,looking,address,heard,tell,sources,tapped,news,search,review').split(',');
const shots = opt('shots', null) ? path.resolve(opt('shots')) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const results = [], errors = [];
const ok = (name, cond, extra = '') => { results.push([!!cond, name]); console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && extra !== '' ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const safe = (f) => { try { return f(); } catch (e) { return 'threw ' + e.message; } };

// ---------------------------------------------------------------- the manual
let data, browser = null, server = null, url = '';
const A = { url: 'https://example.com/list', text: 'Parts list: screws' }, B = { url: 'https://shop.example.org/p/12?x=1&y=2', text: 'The shop we use' }, C = { url: 'https://example.net/print/plate.stl' };
const ABOUT = {
  address: 'https://example.com/manuals/turntable',
  report: { url: 'https://github.com/me/turntable/issues/new', chat: { url: 'https://example.com/chat' } },
  changes: [
    { date: '2026-11-02', text: 'The first version.' },
    { date: '2027-01-01', text: 'The belt goes on before the motor.', steps: ['motor-unit-mount-010', 'motor-unit-mount-020', 'gone-010'] },
    { date: '2026-12-10', text: 'A shorter screw holds the board.', steps: ['turntable-080'] },
  ],
  sources: { 'ISO 4762 M4x10': [A], 'ISO 4762 M4x12': [A, B], 'Base plate': [A, B, C], 'Bearing block': [C], 'Power cable, 20 cm': [B], 'Part of another machine': [A] },
};
let doc = null;
/** A steps file beside the others, with other fields or without some. -> the address that shows it */
const write = (name, more = {}, less = []) => { const d = { ...doc, ...more }; for (const k of less) delete d[k]; fs.writeFileSync(path.join(data, name), JSON.stringify(d, null, 1)); return `?steps=data/${name}`; };
const at = (id) => doc.steps.findIndex((s) => s.id === id);

async function prepare() {
  try { data = editManual(exampleManual(opt('python', null)), path.join(root, 'manual')); } catch (e) { fail(e.message); }
  doc = JSON.parse(fs.readFileSync(path.join(data, 'steps.json'), 'utf8'));
  delete doc.questions; delete doc.answers;
  Object.assign(doc, { title: 'Test turntable', ...ABOUT });
  for (const s of doc.steps) s.status = 'approved';
  const S = (id) => doc.steps[at(id)];
  doc.cables = [{ id: 'power', name: 'Power cable, 20 cm', label: 'to the motor', d: 6, colour: '#c8372d', on: 'Controller board-1', points: [[-46, -6, 20], [-46, -6, 60], [0, -6, 90], [60, -6, 90]] }];
  S('turntable-060').cables = ['power'];
  S('turntable-080').notes = [{ kind: 'warning', text: 'Do not tighten it before the board lies flat: a caf\u00e9 table bends less than a board.', source: 'owner', confirmed: true }];
  S('motor-unit-030').notes = [{ kind: 'note', text: 'Turn them in crosswise.', source: 'owner', confirmed: true }];
  write('steps.json');
  const why = buildPlayer();
  if (why) fail(why);
  ({ server, url } = await listen(createServer({ data, readOnly: true, log: () => {} })));
  browser = await launch(fail);
}

/** A page of its own. kept: what this browser remembers from before; init: runs in the page before its own script. */
async function open(q = '', { kept = {}, init = null, ...more } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, ...more });
  ctx.asked = [];
  await ctx.route((u) => u.origin !== new URL(url).origin, (r) => { ctx.asked.push(r.request().url()); return r.fulfill({ contentType: 'text/html', body: '<title>outside</title>' }); });
  if (Object.keys(kept).length) await ctx.addInitScript((x) => { if (sessionStorage.getItem('test')) return; sessionStorage.setItem('test', '1'); for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v); }, kept);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url + '/' + q);
  await ready(page);
  return page;
}
const ready = (page) => page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 60000 });
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, SIDE = { viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true };
const see = (page, sel) => page.locator(sel).first().isVisible();
const words = async (page, sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
const goTo = (page, id) => page.evaluate((i) => { window.__player.go(window.__player.steps().findIndex((s) => s.id === i), false); }, id);
const on = (page) => page.evaluate(() => window.__player.state().id);
const focus = (page) => page.evaluate(() => { const e = document.activeElement; return e.id || e.className || e.tagName; });
const depth = (page) => page.evaluate(() => window.navigation.currentEntry.index);
const comesTo = (page, d) => page.waitForFunction((n) => window.navigation.currentEntry.index === n, d, { timeout: 5000 });
const picture = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };
/** Is it whole inside another thing, or inside the window? */
const inside = (page, sel, out = null) => page.evaluate(([a, b]) => { const r = document.querySelector(a).getBoundingClientRect(), o = b ? document.querySelector(b).getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight }; return r.width > 0 && r.left >= o.left && r.top >= o.top && r.right <= o.right + 0.5 && r.bottom <= o.bottom + 0.5; }, [sel, out]);
/** A place on the canvas where this part can be seen, in page coordinates. */
const spotOf = (page, id) => page.evaluate((want) => {
  const c = document.querySelector('#gl'), r = c.getBoundingClientRect(), P = window.__player;
  for (let y = 60; y < c.clientHeight - 20; y += 4) for (let x = 20; x < c.clientWidth - 20; x += 4) if (P.unitAt(x, y) === want && P.unitAt(x + 2, y + 2) === want && document.elementFromPoint(x + 1 + r.left, y + 1 + r.top) === c) return { x: x + 1 + r.left, y: y + 1 + r.top };
  return null;
}, id);

// ---------------------------------------------------------------- about.js
function about() {
  const steps = [{ id: 'a' }, { id: 'b c' }];
  const BAD = [null, undefined, 5, 'x', [], {}, { steps: null }, { steps: 5 }, { steps: [null, 5] }];
  ok('address: a folder gets its slash, a page stays as it is', addressOf({ address: ' https://example.com/m ' }) === 'https://example.com/m/' && addressOf({ address: 'https://example.com/m/' }) === 'https://example.com/m/' && addressOf({ address: 'http://example.com/m.html' }) === 'http://example.com/m.html' && addressOf({ address: 'https://example.com' }) === 'https://example.com/');
  ok('address: with a step it opens there', addressOf({ address: 'https://example.com/m' }, 'b c') === 'https://example.com/m/#step=b%20c' && addressOf({ address: 'https://example.com/m.html' }, 'a') === 'https://example.com/m.html#step=a');
  ok('address: what is no address of a page is none', ['example.com', 'ftp://example.com', 'javascript:alert(1)', 'https://', 'https://a b.com', 'https://example.com/?a=1', 'https://example.com/#x', 'https://example.com/"><b>', 5, null, {}].every((x) => addressOf({ address: x }, 'a') === ''));
  ok('report: an address, a chat or both', same(reportOf({ report: { url: 'https://example.com/r', text: ' Tell us ' } }), { url: 'https://example.com/r', text: 'Tell us', chat: null })
    && same(reportOf({ report: { chat: { url: 'https://example.com/c', text: 'Talk' } } }), { url: '', text: '', chat: { url: 'https://example.com/c', text: 'Talk' } })
    && same(reportOf({ report: { url: 'nowhere', chat: { url: 'https://example.com/c' } } }), { url: '', text: '', chat: { url: 'https://example.com/c', text: '' } }));
  ok('report: {title} and {body} may stand in the address', reportOf({ report: { url: 'https://example.com/r?t={title}&b={body}' } }).url === 'https://example.com/r?t={title}&b={body}');
  ok('report: nothing that can be used is nothing', [undefined, null, 'https://example.com', [], {}, { url: 'javascript:alert(1)' }, { url: 5 }, { chat: 'https://example.com' }, { chat: { url: 'x' } }].every((r) => reportOf({ report: r }) === null));
  ok('report address: the title and the text go where the address wants them', reportAddress('https://example.com/r?t={title}&b={body}&again={title}', 'A & B', 'x\ny $& ?') === 'https://example.com/r?t=A%20%26%20B&b=x%0Ay%20%24%26%20%3F&again=A%20%26%20B');
  ok('report address: a new issue on GitHub takes them, with labels of its own too', reportAddress('https://github.com/me/it/issues/new/', 'T', 'B') === 'https://github.com/me/it/issues/new?title=T&body=B' && reportAddress('https://github.com/me/it/issues/new?labels=manual', 'T', 'B') === 'https://github.com/me/it/issues/new?labels=manual&title=T&body=B');
  ok('report address: any other one is opened as it is', ['https://github.com/me/it/issues', 'https://example.com/issues/new', 'https://github.com.example.org/me/it/issues/new'].every((u) => reportAddress(u, 'T', 'B') === u));
  ok('report address: half a letter does not stop it', safe(() => reportAddress('https://example.com/?t={title}&b={body}', 'x\ud83d', 'whole \ud83d\ude00')) === 'https://example.com/?t=x%EF%BF%BD&b=whole%20%F0%9F%98%80', safe(() => reportAddress('https://example.com/?t={title}', 'x\ud83d', '')));
  const ch = [{ date: '2026-12-01', text: 'Old' }, { date: ' 2027-01-31 ', text: ' New ', steps: ['b c', 'gone', 'b c', 'a', 5] }, { date: '2026-12-01', text: 'Old too', steps: 'a' }];
  ok('changes: the newest first, those of one day as they are written, each step once and only steps that are there', same(changesOf({ steps, changes: ch }), [{ date: '2027-01-31', text: 'New', steps: ['b c', 'a'] }, { date: '2026-12-01', text: 'Old', steps: [] }, { date: '2026-12-01', text: 'Old too', steps: [] }]), changesOf({ steps, changes: ch }));
  ok('changes: no real day, no text, no change', changesOf({ steps, changes: [{ date: '2027-02-30', text: 'x' }, { date: '2027-13-01', text: 'x' }, { date: '27-01-01', text: 'x' }, { date: '2027-01-01T10:00', text: 'x' }, { date: '2027-01-01' }, { date: '2027-01-01', text: ' ' }, null, 'x', ['2027-01-01', 'x'], { date: 20270101, text: 'x' }] }).length === 0);
  ok('the date of the manual is the newest day', dateOfManual({ steps, changes: ch }) === '2027-01-31' && dateOfManual({ steps }) === '' && dateOfManual(null) === '');
  ok('sources: by the CAD name of the part, only web addresses, the address where there is no text', same(sourcesOf({ sources: { P: [A, { url: 'x' }, null, C] } }, 'P').map((x) => [x.url, x.text]), [[A.url, A.text], [C.url, 'example.net/print/plate.stl']]));
  ok('sources: nothing for another name, for what every object has, and for what is no list', [['Q', { P: [A] }], ['toString', { P: [A] }], ['constructor', {}], ['P', { P: A }], ['P', { P: 'x' }], ['P', [A]], ['P', 'x'], [undefined, { P: [A] }]].every(([f, s]) => sourcesOf({ sources: s }, f).length === 0));
  const files = new Set(['ISO 4762 M4x10', 'ISO 4762 M4x12', 'Base plate', 'Bearing block', 'Part of another machine']);
  const all = { steps, ...ABOUT, changes: ch.slice(0, 1), cables: [{ id: 'c', name: 'Power cable, 20 cm' }, { id: 'plain' }, null] };
  ok('nothing is said of fields that are right, and of none at all', same(aboutProblems(all, files), []) && same(aboutProblems(all), []) && same(aboutProblems({ steps }, files), []), aboutProblems(all, files));
  const wrong = aboutProblems({ steps, address: 'here', report: { url: 'x' }, changes: [{ date: 'x' }, { date: '2027-01-01', text: 'y', steps: ['gone'] }], sources: { P: [{ url: 'x' }], Q: 'x', R: [A] } }, new Set(['P', 'Q']));
  ok('what is wrong is said, each in a sentence', wrong.length === 7 && /^"address"/.test(wrong[0]) && /^"report"/.test(wrong[1]) && /1 of 2 are not used/.test(wrong[2]) && /does not have: gone/.test(wrong[3]) && /of P/.test(wrong[4]) && /of Q/.test(wrong[5]) && /does not have: R/.test(wrong[6]), wrong);
  ok('half of a report: what is missing is said', /"url" of "report"/.test(aboutProblems({ steps, report: { url: 'x', chat: { url: 'https://example.com' } } })[0]) && /"chat" of "report"/.test(aboutProblems({ steps, report: { url: 'https://example.com', chat: 'x' } })[0]) && /is a list/.test(aboutProblems({ steps, changes: 'x' })[0]) && /is a table/.test(aboutProblems({ steps, sources: [] })[0]));
  const out = readerAbout({ ...all, changes: ch, report: { ...ABOUT.report, secret: 1 }, sources: { ...ABOUT.sources, Unknown: [A], plain: [B], 'Base plate': [{ ...A, by: 'me' }, { url: 'x' }] } }, files);
  ok('for readers: only what can be used', out.address === 'https://example.com/manuals/turntable/' && same(out.report, ABOUT.report) && same(out.changes[0], { date: '2027-01-31', text: 'New', steps: ['b c', 'a'] }) && !('steps' in out.changes[1]) && same(out.sources['Base plate'], [A]) && !('Unknown' in out.sources), out);
  ok('for readers: the cables keep their sources, by their name or their id', same(out.sources['Power cable, 20 cm'], [B]) && same(out.sources.plain, [B]), Object.keys(out.sources));
  ok('for readers: without the files of the model every source stays; without the fields there is nothing', 'Unknown' in readerAbout({ steps, sources: { Unknown: [A] } }).sources && same(readerAbout({ steps }, files), {}) && same(readerAbout({ steps, address: 'x', report: 'x', changes: 'x', sources: { P: 'x' } }), {}));
  const fell = BAD.flatMap((d) => [() => addressOf(d, 'a'), () => reportOf(d), () => changesOf(d), () => dateOfManual(d), () => sourcesOf(d, 'P'), () => aboutProblems(d, files), () => readerAbout(d, files)].map(safe)).filter((r) => /^threw/.test(r));
  ok('no function falls over a document that is none', fell.length === 0, fell);
  ok('a day is written out', dayWords('2027-01-01') === '1 January 2027' && dayWords('2026-12-31') === '31 December 2026');
  const C3 = changesOf({ steps, changes: ch }), old = knownOf(C3.slice(1));
  ok('new for somebody: later days, and another change of the newest day they know', same(newFor(C3, old).map((c) => c.text), ['New']) && newFor(C3, knownOf(C3)).length === 0 && newFor(C3, knownOf([])).length === 3 && same(newFor([{ date: '2026-12-01', text: 'One more', steps: [] }, ...C3.slice(1)], old).map((c) => c.text), ['One more']));
}

// ---------------------------------------------------------------- the search without a page
function looking() {
  const X = '\u00d7';
  ok('letters: small, without accents, other alphabets as they are', fold('\u00c9T\u00c9 Stra\u00dfe \u00d8re e\u0301 \u0160\u010d').s === 'ete strasse ore e sc' && fold('\u041c\u043e\u0442\u043e\u0440').s === '\u043c\u043e\u0442\u043e\u0440');
  ok('the sign of multiplication is an x, with or without blanks between numbers', ['M3' + X + '8', 'M3 ' + X + ' 8', 'm3x8', 'M3 X 8', 'M3\u00a0' + X + '\u00a08'].every((t) => fold(t).s === 'm3x8') && fold('4 ' + X + ' M4' + X + '10').s === '4 x m4x10' && fold('1 x 2 x 3').s === '1x2x3' && fold('box 8').s === 'box 8');
  ok('every letter knows its place', (() => { const t = 'a \u00c9 M3 ' + X + ' 8', f = fold(t); return f.s === 'a e m3x8' && f.at.length === f.s.length && t[f.at[2]] === '\u00c9' && t[f.at[6]] === X && t[f.at[7]] === '8'; })());
  ok('the words: each once, without the punctuation around them', same(wordsOf('  Screw, the  "M3 x 8" (screw)! '), ['screw', 'the', 'm3x8']) && wordsOf(' ,. ').length === 0 && wordsOf('').length === 0);
  ok('"Step 12" is the number 12, as the page writes it; "step" alone is a word', same(wordsOf('Step 12'), ['12']) && same(wordsOf('#12'), ['12']) && same(wordsOf('step 12 screw'), ['12', 'screw']) && same(wordsOf('next step'), ['next', 'step']), wordsOf('Step 12'));
  const bare = safe(() => findSteps(makeIndex([{ id: 'n', title: 12, chapter: 2, text: 7, parts: [], tools: [3], notes: [{ kind: 'note', text: 5 }] }, { id: 'e', parts: [], tools: [], notes: [] }]), ['5']));
  ok('a text that is only a number, or none at all, does not stop it', Array.isArray(bare) && bare.length === 1 && bare[0].title === '12' && bare[0].where[0].text === '5', bare);
  const ix = makeIndex([
    { id: 'a', title: 'Mount the motor', chapter: 'Motor unit', text: 'Four screws hold it.', parts: [{ name: 'M3' + X + '8', kind: 'screw' }], tools: ['2.5 mm hex key'], notes: [] },
    { id: 'b', title: 'Fit the caf\u00e9 table', chapter: 'Table', text: 'Wait for two minutes.', parts: [{ name: 'Nut', kind: '' }, { name: 'Table plate', kind: '' }], tools: [], notes: [{ kind: 'warning', text: 'Mind the edge.' }] },
    { id: 'c', title: 'Check 12 screws', chapter: 'Motor unit', text: '', parts: [], tools: [], notes: [{ kind: 'note', text: 'Crosswise.' }] },
    ...Array.from({ length: 9 }, (x, k) => ({ id: 's' + k, title: 'Step ' + k, chapter: 'Rest', text: '', parts: [], tools: [], notes: [] })),
  ]);
  const ids = (q) => findSteps(ix, wordsOf(q)).map((h) => h.id).join();
  ok('found by title, text, notes, tools, parts, kinds and chapter', ids('mount') === 'a' && ids('hold') === 'a' && ids('edge') === 'b' && ids('hex') === 'a' && ids('plate') === 'b' && ids('m3x8') === 'a' && ids('unit') === 'a,c' && ids('crosswise') === 'c');
  ok('every word has to be there, in any order', ids('motor m3') === 'a' && ids('M3 MOTOR') === 'a' && ids('motor edge') === '' && ids('CAFE table') === 'b');
  ok('a number is first of all the step with that number, and only the whole number', ids('12').startsWith('s8,c') && !ids('1').split(',').includes('s8') && ids('1').startsWith('a') && findSteps(ix, ['12'])[0].number, ids('12'));
  ok('a title comes before a text, the beginning of a word before its middle, and then the order of the manual', ids('screw') === 'c,a' && ids('nut') === 'b' && ids('step').startsWith('s0,s1'), ids('screw'));
  const [h] = findSteps(ix, ['m3x8']), t = (w) => w.marks.map(([a, b]) => w.text.slice(a, b)).join('|');
  ok('it says where, with the letters that were found', h.where.length === 1 && h.where[0].in === 'part' && h.where[0].text === `M3${X}8 \u00b7 screw` && t(h.where[0]) === `M3${X}8` && findSteps(ix, ['cafe'])[0].marks.map(([a, b]) => 'Fit the caf\u00e9 table'.slice(a, b)).join() === 'caf\u00e9', h);
  const long = 'The plate is turned over first. Then look at the small hole near the corner, count four holes to the left, and put the long spacer there before anything else is fastened to the frame.';
  const [l] = findSteps(makeIndex([{ id: 'l', title: 'T', chapter: 'C', text: long, parts: [], tools: [], notes: [] }]), ['plate', 'spacer']);
  ok('a long text is cut round what was found, and every word that was found in it is seen', l.where[0].text.length < 110 && t(l.where[0]) === 'plate|spacer' && / \u2026 /.test(l.where[0].text) && l.where[0].text.endsWith(' \u2026'), l.where[0]);
  const many = makeIndex(Array.from({ length: 200 }, (x, k) => ({ id: 'x' + k, title: 'Fasten the plate number ' + k, chapter: 'Chapter ' + (k >> 4), text: long, parts: Array.from({ length: 6 }, (y, j) => ({ name: `M${j}${X}${k}`, kind: 'screw' })), tools: ['hex key'], notes: [{ kind: 'note', text: long }] })));
  const t0 = performance.now();
  for (const q of ['s', 'sc', 'screw', 'plate spacer', 'zebra']) findSteps(many, wordsOf(q));
  const ms = performance.now() - t0;
  ok('200 steps: a letter takes a moment', ms < 400, `${ms.toFixed(0)} ms for five`);
}

// ---------------------------------------------------------------- a step that is typed into the address
async function address() {
  const A1 = 'turntable-head-mount-010', B1 = 'turntable-080', ends = (page, id) => page.url().endsWith('#step=' + id), open_ = (page) => page.evaluate(() => ['#settings', '#drawer', '#news', '#chapterCard'].filter((s) => !document.querySelector(s).hidden).join());
  /** What the browser does when somebody writes another step behind the address of the page and presses Enter. */
  const type = async (page, id) => { await page.evaluate((h) => { location.hash = h; }, '#step=' + id); await page.waitForTimeout(500); };
  const page = await open('#step=' + A1), d0 = await depth(page), after = [];
  for (const [what, open2] of [['the settings', () => page.click('#setBtn')], ['the contents', () => page.click('#menuBtn')], ['two things', async () => { await page.click('#setBtn'); await page.click('#helpBtn'); }]]) {
    await open2();
    const was = await open_(page);
    await type(page, B1);
    const there = [await on(page) === B1 && ends(page, B1), await open_(page)];
    await page.goBack();
    await page.waitForTimeout(500);
    after.push([what, was !== '', ...there, await on(page) === A1 && ends(page, A1), await open_(page), (await depth(page)) - d0]);
  }
  ok('address: a step typed while something is open is followed, and what was open closes; the back button leads to the step before in one go', after.every((x) => same(x.slice(1), [true, true, '', true, '', 0])), after);
  await page.click('#setBtn');
  await page.goBack();
  await page.waitForTimeout(300);
  ok('address: after that the back button still closes what is open, and only that', (await open_(page)) === '' && await on(page) === A1 && (await depth(page)) === d0);
  await page.context().close();
  const cover = await open();
  await type(cover, B1);
  const there = [await on(cover), await open_(cover)];
  await cover.goBack();
  await cover.waitForTimeout(500);
  ok('address: typed over the cover it is followed too, and the back button leads to the cover', same(there, [B1, '']) && (await open_(cover)) === '#chapterCard' && await see(cover, '#ccBox.cover') && !new URL(cover.url()).hash, [there, await open_(cover), cover.url()]);
  await cover.context().close();
}

// ---------------------------------------------------------------- what a screen reader says of a step, and where the keyboard goes when a card closes
async function heard() {
  const n = at('turntable-080'), board = doc.steps[n], all = doc.steps.length, first = doc.steps[0], id = 'turntable-080';
  const notes = [{ kind: 'note', text: 'Turn them in crosswise.' }, board.notes[0], { kind: 'warning', text: 'Mind the edge.' }], live = (page) => page.locator('#live').textContent();
  const show = write('heard.json', { steps: doc.steps.map((s) => (s.id === id ? { ...s, notes, text: 'It is the shorter one.' } : s)) }), says = `Step ${n + 1} of ${all}: ${board.title}. It is the shorter one. Warning: ${notes[1].text} Warning: ${notes[2].text}`;
  const page = await open(show + '#step=' + id);
  ok('heard: a step says its number, its title, its text and every warning, and no other note', (await live(page)) === says, await live(page));
  await page.click('#helpBtn');
  const under = await live(page);
  await page.keyboard.press('Enter');
  ok('heard: under the help nothing is said; when it closes the step is said again, and the button "?" has the keyboard', same([under, await live(page), await focus(page)], ['', says, 'helpBtn']), [under, await live(page), await focus(page)]);
  await page.context().close();
  const cover = await open(show), went = [];
  for (let k = 0; k < 2; k++) { went.push([await live(cover), await focus(cover)]); await cover.keyboard.press('Enter'); }      // the cover, then the card of the first chapter
  went.push([(await live(cover)).startsWith(`Step 1 of ${all}: ${first.title}.`), await focus(cover), await see(cover, '#chapterCard')]);
  ok('heard: the first step is said when its card has gone, and the keyboard is at its title', same(went, [['', 'ccGo'], ['', 'ccGo'], [true, 'title', false]]), went);
  await cover.click('#menuBtn'); await cover.locator('#toc h3 button').first().click();
  await cover.keyboard.press('Escape');
  ok('heard: nor does a card that was opened from the contents leave the keyboard to the page', (await focus(cover)) === 'title' && (await live(cover)) !== '', await focus(cover));
  await cover.context().close();
}

// ---------------------------------------------------------------- tell of a problem
/** The copying of a browser would go to the clipboard of whoever runs the test: here it only keeps what it was given. */
const CLIPBOARD = () => {
  document.execCommand = (c) => { if (c !== 'copy' || window.noCopy) return false; window.copied = document.activeElement.value; return true; };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { if (window.noCopy === 'at all') throw new Error('refused'); window.copied = t; } } });
};
async function tell() {
  const page = await open('#step=turntable-080', { init: CLIPBOARD });
  const link = page.locator('#stepTell a').first(), chat = page.locator('#stepTell a').nth(1);
  ok('1 tell: a quiet link under the step, and one to the chat', (await link.innerText()) === 'Report a problem' && (await chat.innerText()) === 'Ask in the chat' && await link.getAttribute('target') === '_blank' && await link.getAttribute('rel') === 'noopener');
  const filled = async (l) => { const u = new URL(await l.getAttribute('href')); return { to: u.origin + u.pathname, title: u.searchParams.get('title'), body: u.searchParams.get('body') }; };
  const n = at('turntable-080') + 1, all = doc.steps.length, title = doc.steps[n - 1].title;
  const body = (k, name, id) => `Manual: Test turntable\nStep ${k} of ${all}: ${name}\nhttps://example.com/manuals/turntable/#step=${id}\nManual updated 1 January 2027\n\nWhat is wrong:\n`;
  const f = await filled(link);
  ok('1 tell: a new issue with the title and the text filled in', f.to === 'https://github.com/me/turntable/issues/new' && f.title === `Step ${n}: ${title}` && f.body === body(n, title, 'turntable-080'), f);
  await picture(page, 'tell');
  ok('1 chat: the line that will speak is there before, or a screen reader says nothing', await page.evaluate(() => { const s = document.querySelector('#stepTell [role=status]'); return !s.textContent && getComputedStyle(s).display !== 'none' && s.getBoundingClientRect().height === 0; }));
  await page.keyboard.press('ArrowRight');
  const next = doc.steps[n], g = await filled(link);
  ok('1 tell: on the next step it is the next step', g.title === `Step ${n + 1}: ${next.title}` && g.body === body(n + 1, next.title, next.id), g);
  const press = async (l) => { const [tab] = await Promise.all([page.waitForEvent('popup'), l.click()]); await tab.waitForLoadState(); const to = tab.url(); await tab.close(); return to; };
  const went = await press(link);
  ok('1 tell: it opens in a tab of its own, the manual stays where it is', went.startsWith('https://github.com/me/turntable/issues/new?title=Step%20' + (n + 1)) && (await on(page)) === next.id, went);
  const talk = await press(chat);
  ok('1 chat: the step is copied, the page says so, and the chat opens', (await page.evaluate(() => window.copied)) === g.body && talk === 'https://example.com/chat' && (await words(page, '#stepTell [role=status]')) === 'The step is copied. Paste it in the chat.', talk);
  await picture(page, 'chat');
  await page.keyboard.press('ArrowLeft');
  ok('1 chat: what it said goes with the step', (await page.locator('#stepTell [role=status]').textContent()) === '');
  await page.evaluate(() => { window.noCopy = 'the old way'; window.copied = null; });
  await press(chat);
  ok('1 chat: a browser without the old way of copying does it the new way', (await page.evaluate(() => window.copied)) === body(n, title, 'turntable-080'));
  await page.evaluate(() => { window.noCopy = 'at all'; window.copied = null; });
  const still = await press(chat);
  ok('1 chat: when copying is refused the chat opens all the same, and nobody is told that it was copied', still === 'https://example.com/chat' && (await words(page, '#stepTell [role=status]')) === `Nothing could be copied. Say that it is step ${n}.`, await words(page, '#stepTell'));
  const asked = page.context().asked;
  ok('1 tell: nothing was sent by itself', asked.length === 4 && asked.every((u) => /issues\/new\?|chat$/.test(u)), asked);
  await page.context().close();
  const own = await open(write('own.json', { report: { url: 'https://example.com/tell?about={title}', text: 'Something is wrong here' } }, ['address', 'changes']) + '#step=turntable-080');
  const u = new URL(await own.locator('#stepTell a').first().getAttribute('href'));
  ok('1 tell: in the words of the author, and no chat where there is none', (await words(own, '#stepTell')) === 'Something is wrong here' && u.searchParams.get('about') === `Step ${n}: ${title}`);
  await own.context().close();
  const bare = await open(write('bare.json', { report: { url: 'https://example.com/tell?b={body}' } }, ['address', 'changes', 'title']) + '#step=turntable-080');
  const text = new URL(await bare.locator('#stepTell a').first().getAttribute('href')).searchParams.get('b');
  ok('1 tell: without an address of its own the manual is where the reader is; no name and no date are made up', text === `Step ${n} of ${all}: ${title}\n${url}/?steps=data/bare.json#step=turntable-080\n\nWhat is wrong:\n`, text);
  await bare.context().close();
  const none = await open(write('none.json', {}, ['report']) + '#step=turntable-080'), shot = await open('?capture=1&ui=1');
  ok('1 tell: without "report" there is nothing, and neither is there in a capture', !(await see(none, '#stepTell')) && !(await see(shot, '#stepTell')) && !(await see(shot, '#stepFoot')));
  await none.context().close(); await shot.context().close();
}

// ---------------------------------------------------------------- where a part comes from: the lists
async function sources() {
  const page = await open(), d0 = await depth(page);
  const row = (name, list = '#ccParts') => page.locator(`${list} li`).filter({ hasText: name }).first();
  const one = row('M4\u00d710').locator('.get'), two = row('M4\u00d712').locator('.get');
  ok('2 cover: a part with one link has the link itself at the end of its row', (await one.evaluate((e) => [e.tagName, e.href, e.target, e.rel, e.getAttribute('aria-label')].join('|'))) === `A|${A.url}|_blank|noopener|Where to get M4\u00d710: ${A.text}`);
  ok('2 cover: rows without sources have nothing there, cables have theirs', (await page.locator('#ccParts .get').count()) === 5 && (await row('Spindle').locator('.get').count()) === 0 && (await row('Power cable').locator('a.get').count()) === 1, await page.locator('#ccParts .get').count());
  const broken = [];
  for (const width of [1400, 1280, 1100, 1024, 900, 820, 700, 560, 460, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    broken.push(...await page.evaluate(() => [...document.querySelectorAll('#ccParts .nm')].filter((n) => /^M\d+\u00d7\d+$/.test(n.firstChild.textContent)).filter((n) => { const r = document.createRange(); r.selectNodeContents(n.firstChild); return r.getClientRects().length > 1; }).map((n) => innerWidth + ': ' + n.firstChild.textContent)));
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  ok('2 cover: the button leaves the name its room, "M4\u00d710" stays in one piece at every width', broken.length === 0, broken);
  const long = await open(write('long.json', { names: { ...doc.names, 'ISO 4762 M4x12': { name: 'Gewindeeinsatz', kind: 'screw' }, 'Bearing block': { name: 'Linear bearing housing' } } })), cut = [];
  for (const width of [1400, 1280, 1024, 820, 460, 390, 320]) {
    await long.setViewportSize({ width, height: 800 });
    cut.push(...await long.evaluate(async () => {
      const cards = [], words = (n) => [...n.data.matchAll(/\S+/g)].filter((m) => { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); return new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size > 1; }).map((m) => innerWidth + ': ' + m[0]);
      for (const h of document.querySelectorAll('#toc h3 button')) { h.click(); await new Promise((y) => setTimeout(y, 30)); for (const nm of document.querySelectorAll('#ccParts li:has(.get) .nm')) { cards.push(nm); for (const n of nm.childNodes) if (n.nodeType === 3) cards.push(...words(n)); } }
      return cards.length ? cards.filter((x) => typeof x === 'string') : ['no card has such a part'];
    }));
  }
  ok('2 card of a chapter: a long word in a name stays in one piece beside the button too', cut.length === 0, cut);
  await long.context().close();
  await two.click();
  const box = page.locator('#partFrom');
  ok('2 several links: a small card beside the row, with the name and every link', (await words(page, '#partFrom')).startsWith('M4\u00d712 Where to get it') && same(await box.locator('ul a').evaluateAll((l) => l.map((a) => [a.textContent, a.href, a.target])), [[A.text, A.url, '_blank'], [B.text, B.url, '_blank']]) && await inside(page, '#partFrom') && await two.getAttribute('aria-expanded') === 'true');
  const gap = await page.evaluate(() => { const a = document.querySelector('#partFrom').getBoundingClientRect(), b = document.querySelector('.get[aria-expanded=true]').getBoundingClientRect(); return Math.min(Math.abs(a.top - b.bottom), Math.abs(b.top - a.bottom)); });
  ok('2 the card is next to its button, and the first link has the focus', gap < 12 && await page.evaluate(() => document.activeElement === document.querySelector('#partFrom ul a')), gap);
  await picture(page, 'sources_cover');
  const held = () => page.evaluate(() => document.querySelector('#partFrom').contains(document.activeElement));
  await page.keyboard.press('Shift+Tab');
  const back = await held();
  await page.keyboard.press('Shift+Tab');
  const round = await held();
  for (let k = 0; k < 4; k++) await page.keyboard.press('Tab');
  ok('2 Tab stays in the card', back && round && await held());
  await page.keyboard.press('Escape');
  ok('2 Escape closes the card, not the cover, and the button has the focus again', !(await see(page, '#partFrom')) && await see(page, '#chapterCard') && await two.evaluate((e) => e === document.activeElement) && await two.getAttribute('aria-expanded') === 'false');
  await comesTo(page, d0);
  await two.click();
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('#partFrom').hidden, null, { timeout: 5000 });
  ok('2 the back button closes the card, and only that', await see(page, '#chapterCard') && (await depth(page)) === d0);
  ok('2 none of it ticked a row', (await page.locator('#ccParts li.have').count()) === 0 && (await words(page, '#ccHaveText')) === 'Tick what you have on the bench.');
  const [tab] = await Promise.all([page.waitForEvent('popup'), one.click()]);
  await tab.close();
  ok('2 nor did the link', (await page.locator('#ccParts li.have').count()) === 0);
  await row('M4\u00d712').locator('.nm').click();
  await row('M4\u00d710').locator('input').check();
  ok('2 the rows can still be ticked, on the name and in the box', (await page.locator('#ccParts li.have').count()) === 2 && /^You have 2 of/.test(await words(page, '#ccHaveText')));
  const k12 = await page.locator('#ccParts li').evaluateAll((l) => l.findIndex((li) => li.textContent.includes('M4\u00d712')));
  await page.locator('#ccParts input').first().focus();
  for (let k = 0; k < k12; k++) await page.keyboard.press('ArrowDown');
  const stops = await page.evaluate(() => [...document.querySelectorAll('#ccParts input, #ccParts .get')].filter((x) => x.tabIndex === 0).map((x) => x.closest('li').querySelector('.nm').firstChild.textContent));
  await page.keyboard.press('Shift+Tab');
  ok('2 the keyboard: the list stays one stop, and the links of a row are reached from its tick', same(stops, ['M4\u00d712', 'M4\u00d712']) && await two.evaluate((e) => e === document.activeElement), stops);
  await page.click('#ccGo'); await page.click('#ccGo');
  await goTo(page, 'motor-unit-mount-030');
  ok('2 step: the same button at the end of the row', (await page.locator('#parts a.get').count()) === 1 && (await row('washer', '#parts').locator('.get').count()) === 0);
  await goTo(page, 'turntable-head-mount-020');
  await page.locator('#parts button.get').click();
  ok('2 step: and the same card', await see(page, '#partFrom') && await inside(page, '#partFrom'));
  await picture(page, 'sources_step');
  await page.mouse.click(300, 500);
  ok('2 a press anywhere else closes it', !(await see(page, '#partFrom')));
  await page.locator('#parts button.get').click();
  await page.keyboard.press('ArrowRight');
  ok('2 so does the next step', !(await see(page, '#partFrom')) && (await on(page)) === 'turntable-head-mount-030');
  const over = [];
  for (const [key, what] of [['s', '#settings'], ['m', '#drawer'], ['/', '#drawer']]) {
    await goTo(page, 'turntable-head-mount-020');
    await page.locator('#parts button.get').click();
    await page.keyboard.press(key);
    over.push([key, await see(page, what), await see(page, '#partFrom')]);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  }
  ok('2 a key that opens something else closes it: it lies over nothing it does not belong to', over.every(([, opened, still]) => opened && !still), over);
  await page.click('#menuBtn');
  await page.locator('#toc h3 button', { hasText: 'Mount the turntable head' }).click();
  ok('2 the card of a chapter has them too', await see(page, '#chapterCard') && (await page.locator('#ccParts .get').count()) === 1);
  await page.context().close();
  const phone = await open('#step=turntable-head-mount-020', PHONE);
  await phone.locator('#parts button.get').tap();
  ok('2 phone: the card is whole on the screen', await see(phone, '#partFrom') && await inside(phone, '#partFrom') && await phone.locator('#partFrom ul a').evaluateAll((l) => l.every((a) => a.getBoundingClientRect().height >= 40)));
  await picture(phone, 'sources_phone');
  await phone.context().close();
  const plain = await open(write('plain.json', {}, ['sources'])), shot = await open('?capture=1&ui=1#step=turntable-head-mount-020');
  ok('2 without "sources" the rows are as they were, and so they are in a capture', (await plain.locator('.get').count()) === 0 && (await shot.locator('.get').count()) === 0 && await plain.evaluate(() => [...document.querySelectorAll('#ccParts li')].every((li) => li.children.length === 4)));
  await plain.context().close(); await shot.context().close();
  // the folder for a web site has them, the cable too, and not the part that is not there
  const out = path.join(root, 'web');
  const { notes } = makeWeb({ data, out });
  const web = JSON.parse(fs.readFileSync(path.join(out, 'data', 'steps.json'), 'utf8'));
  ok('2 the edition for readers keeps the sources of parts and cables', same(Object.keys(web.sources).sort(), Object.keys(ABOUT.sources).filter((f) => f !== 'Part of another machine').sort()) && web.changes.length === 3 && !!web.report, Object.keys(web.sources));
  ok('2 and whoever makes it is told which part is not there', notes.some((n) => n.includes('does not have: Part of another machine')), notes);
}

// ---------------------------------------------------------------- where a part comes from: the card in the picture
async function tapped() {
  const page = await open('#step=turntable-head-mount-010'), d0 = await depth(page);
  await goTo(page, 'turntable-head-mount-010');
  const tap = async (p, id, finger = false) => { await p.waitForTimeout(150); const s = await spotOf(p, id); if (!s) throw new Error(`${id} cannot be seen`); if (finger) await p.touchscreen.tap(s.x, s.y); else await p.mouse.click(s.x, s.y); await p.waitForTimeout(150); return s; };
  const spot = await tap(page, 'Base plate-1');
  ok('2 picture: the card of a part says where to get it', (await words(page, '#pickInfo')).startsWith(`Base plate goes on in step ${at('turntable-010') + 1} Where to get it ${A.text}`) && (await page.locator('#pickInfo a').count()) === 3 && await inside(page, '#pickInfo', '#stage'), await words(page, '#pickInfo'));
  const view = () => page.evaluate(() => [window.__player.state().userCam, !document.querySelector('#resetView').hidden]), still = await view();
  await page.mouse.move(spot.x, spot.y); await page.mouse.down(); await page.mouse.move(spot.x + 60, spot.y + 20, { steps: 4 }); await page.mouse.up();
  const turned = await view();
  await page.click('#resetView'); await page.waitForTimeout(700);
  await tap(page, 'Base plate-1');
  ok('2 picture: "Reset view" comes when the view was turned, not after a mere tap on a part', same([still, turned, await view()], [[false, false], [true, true], [false, false]]), [still, turned, await view()]);
  await page.mouse.down(); await page.mouse.move(spot.x, spot.y); await page.mouse.up();
  ok('2 picture: nor after a tap in which the pointer tells of a move to the same place, as a pen does', same(await view(), [false, false]) && await see(page, '#pickInfo'), await view());
  await picture(page, 'tapped');
  await page.mouse.move(600, 700);
  await page.waitForTimeout(400);
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#pickInfo a').nth(1).click()]);
  await tab.waitForLoadState();
  ok('2 picture: it waits until a link is clicked, and is still there afterwards', tab.url() === B.url && await see(page, '#pickInfo'), tab.url());
  await tab.close();
  await page.keyboard.press('Escape');
  await tap(page, 'Base plate-1');
  await page.keyboard.press('Tab');
  ok('2 picture: the keyboard reaches the links next', await page.evaluate(() => document.activeElement === document.querySelector('#pickInfo a')), await focus(page));
  await page.keyboard.press('Escape');
  ok('2 picture: Escape closes it, the picture has the focus again and the step stays', !(await see(page, '#pickInfo')) && (await focus(page)) === 'gl' && (await on(page)) === 'turntable-head-mount-010', await focus(page));
  await comesTo(page, d0);
  await tap(page, 'Base plate-1'); await page.mouse.click(40, 760); await tap(page, 'Base plate-1');
  const d1 = await depth(page);
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('#pickInfo').hidden, null, { timeout: 5000 });
  ok('2 picture: one card after the other is one entry for the back button, which closes the card', d1 === d0 + 1 && (await depth(page)) === d0 && (await on(page)) === 'turntable-head-mount-010', [d0, d1]);
  await tap(page, 'Controller board-1');
  ok('2 picture: a part without sources has its name and nothing to click', /^Controller board/.test(await words(page, '#pickInfo')) && (await page.locator('#pickInfo a').count()) === 0 && await page.evaluate(() => getComputedStyle(document.querySelector('#pickInfo')).pointerEvents) === 'none');
  await page.waitForTimeout(700);
  ok('2 picture: and no entry of its own', (await depth(page)) === d0);
  await goTo(page, 'turntable-060');
  await tap(page, 'cable:power');
  ok('2 picture: a cable says it too', (await words(page, '#pickInfo')) === `Power cable, 20 cm Where to get it ${B.text}`, await words(page, '#pickInfo'));
  await page.keyboard.press('ArrowRight');
  ok('2 picture: the card goes with the step', !(await see(page, '#pickInfo')) && (await on(page)) === 'turntable-070');
  await page.context().close();
  // closing a card takes its entry away, and that takes the browser a moment: what opens in this moment has an entry all the same
  const slow = await open('#step=turntable-head-mount-010', { init: () => { history.go = (n) => { const { key } = navigation.entries()[navigation.currentEntry.index + n]; setTimeout(() => navigation.traverseTo(key), 1500); }; } });
  await goTo(slow, 'turntable-head-mount-010');
  const s0 = await depth(slow);
  await slow.mouse.click(spot.x, spot.y); await slow.mouse.click(40, 760);
  await slow.waitForTimeout(1000);                       // the step back was asked for and has not come yet
  await slow.mouse.click(spot.x, spot.y);
  await slow.waitForTimeout(1800);
  const s1 = [await see(slow, '#pickInfo'), await depth(slow)];
  await slow.evaluate(() => navigation.back());
  await slow.waitForFunction(() => document.querySelector('#pickInfo').hidden, null, { timeout: 5000 });
  ok('2 picture: a card that is opened while the last one is still going away stays, and the back button closes it', same(s1, [true, s0 + 1]) && (await depth(slow)) === s0 && (await on(slow)) === 'turntable-head-mount-010', [s0, s1, await depth(slow)]);
  await slow.context().close();
  // a reader whose steps go on by themselves: not while the card is open
  const LEAP = () => { const now = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window); window.leap = 0; performance.now = () => now() + window.leap; window.requestAnimationFrame = (f) => raf((t) => f(t + window.leap)); };
  const auto = await open('#step=turntable-head-mount-010', { init: LEAP, kept: { 'manual.settings': '{"end":"next","speed":2}' } }), leap = () => auto.evaluate(() => { window.leap += 60000; });
  await auto.waitForFunction(() => window.__player.state().t >= 1, null, { timeout: 20000 });
  await auto.mouse.click(spot.x, spot.y);      // at once: looking for a place would take longer than the pause
  await leap();      // a minute later
  await auto.waitForTimeout(1500);
  const waits = (await on(auto)) === 'turntable-head-mount-010' && await see(auto, '#pickInfo');
  await auto.keyboard.press('Escape');
  await leap();
  await auto.waitForFunction(() => window.__player.state().id !== 'turntable-head-mount-010', null, { timeout: 8000 }).catch(() => {});
  ok('2 picture: steps that go on by themselves wait for the open card, and go on when it is closed', waits && (await on(auto)) !== 'turntable-head-mount-010', [waits, await on(auto)]);
  await auto.context().close();
  // long texts, and a phone that is turned while the card is open
  const wordy = write('wordy.json', { sources: { 'Base plate': [A, { ...B, text: 'The shop where we buy the plates, cut to size' }, { ...C, text: 'The drawing, for somebody who cuts the plate himself' }] } });
  for (const [name, size, turned] of [['upright', PHONE, SIDE], ['on its side', SIDE, PHONE]]) {
    const phone = await open(wordy + '#step=turntable-head-mount-010', size);
    await goTo(phone, 'turntable-head-mount-010');
    await tap(phone, 'Base plate-1', true);
    const look = () => phone.evaluate(() => { const o = document.querySelector('#stage').getBoundingClientRect(), r = document.querySelector('#pickInfo').getBoundingClientRect(); return { width: Math.round(r.width), room: Math.round(Math.min(r.left - o.left, r.top - o.top, o.right - r.right, o.bottom - r.bottom)) }; });
    const before = await look();
    if (size === PHONE) {
      const gaps = await phone.evaluate(() => { const at = [...document.querySelectorAll('#pickInfo a')].map((a) => { const r = document.createRange(); r.selectNodeContents(a); return r.getBoundingClientRect(); }); return at.slice(1).map((r, k) => Math.round(r.top - at[k].bottom)); });
      ok('2 picture: links of two lines are kept apart', gaps.length === 2 && gaps.every((g) => g >= 12), gaps);
      await picture(phone, 'tapped_wordy');
    }
    await phone.setViewportSize(turned.viewport);
    await phone.waitForTimeout(300);
    const after = await look();
    ok(`2 picture: a phone held ${name} is turned: the card is still whole in the picture, and as wide as before`, before.room >= 8 && after.room >= 8 && after.width === before.width, [before, after]);
    await phone.context().close();
  }
  for (const [name, size] of [['phone', PHONE], ['phone on its side', SIDE]]) {
    const phone = await open('#step=turntable-head-mount-010', size);
    await goTo(phone, 'turntable-head-mount-010');
    await tap(phone, 'Base plate-1', true);
    ok(`2 picture, ${name}: the whole card is in the picture, and the tap that opened it opened no link`, await see(phone, '#pickInfo') && await inside(phone, '#pickInfo', '#stage') && phone.context().asked.length === 0, await words(phone, '#pickInfo'));
    await picture(phone, name.replace(/ /g, '_') + '_tapped');
    const [t] = await Promise.all([phone.waitForEvent('popup'), phone.locator('#pickInfo a').last().tap()]);
    await t.waitForLoadState();
    ok(`2 picture, ${name}: a finger opens a link`, t.url() === C.url, t.url());
    await phone.context().close();
  }
}

// ---------------------------------------------------------------- the date and what changed
async function news() {
  const name = 'news.json', show = write(name), key = (what, file) => `manual.${what} /data/${file} Test turntable`;
  const kept = (page) => page.evaluate((k) => localStorage.getItem(k), key('seen', name));
  const page = await open(show);
  ok('4 cover: the date, written out, and a button', (await words(page, '#ccDate')) === 'Updated 1 January 2027 What changed', await words(page, '#ccDate'));
  await picture(page, 'date');
  ok('4 nobody has read anything yet: nothing is remembered', (await kept(page)) === null);
  const d0 = await depth(page);
  await page.click('#ccDate button');
  const items = await page.locator('#news li').evaluateAll((l) => l.map((li) => [li.querySelector('time').textContent, li.querySelector('time').dateTime, li.querySelector('p').textContent, [...li.querySelectorAll('.steps a')].map((a) => a.textContent).join()]));
  const num = (id) => `Step ${at(id) + 1}`;
  ok('4 the list: the newest first, each with its steps', same(items, [['1 January 2027', '2027-01-01', ABOUT.changes[1].text, `${num('motor-unit-mount-010')},${num('motor-unit-mount-020')}`], ['10 December 2026', '2026-12-10', ABOUT.changes[2].text, num('turntable-080')], ['2 November 2026', '2026-11-02', ABOUT.changes[0].text, '']]), items);
  ok('4 nothing in it is new for a new reader', (await page.locator('#news .new').count()) === 0);
  await picture(page, 'changes');
  const step0 = await on(page);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('s');
  const within = new Set();
  for (let k = 0; k < 8; k++) { await page.keyboard.press('Tab'); within.add(await page.evaluate(() => !!document.activeElement.closest('#news'))); }
  ok('4 the keys stay in the list while it is open', (await on(page)) === step0 && !(await see(page, '#settings')) && same([...within], [true]));
  await page.keyboard.press('Escape');
  ok('4 Escape closes the list, the cover stays and its button has the focus', !(await see(page, '#news')) && await see(page, '#chapterCard') && await page.evaluate(() => document.activeElement === document.querySelector('#ccDate button')));
  await comesTo(page, d0);
  await page.click('#ccDate button');
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('#news').hidden, null, { timeout: 5000 });
  ok('4 so does the back button', await see(page, '#chapterCard') && (await depth(page)) === d0);
  await page.click('#ccDate button');
  await page.locator('#news .steps a', { hasText: num('turntable-080') }).click();
  await comesTo(page, d0);
  ok('4 a step in the list leads there', (await on(page)) === 'turntable-080' && !(await see(page, '#news')) && !(await see(page, '#chapterCard')) && page.url().endsWith('#step=turntable-080'), page.url());
  ok('4 a new reader gets no note on a step that was changed', !(await see(page, '#stepNews')));
  ok('4 now they have read in it: what they know is remembered', (JSON.parse(await kept(page)) || {}).date === '2027-01-01', await kept(page));
  await page.keyboard.press('?');
  ok('4 help: the date and the button too', (await words(page, '#ccDate')) === 'Updated 1 January 2027 What changed');
  await picture(page, 'help');
  await page.click('#ccGo');
  await page.click('#menuBtn'); await page.locator('#toc h3 button').first().click();
  ok('4 not on the card of a chapter', await see(page, '#chapterCard') && !(await see(page, '#ccDate')));
  // the same reader comes back after one more change
  write(name, { changes: [...ABOUT.changes, { date: '2027-02-03', text: 'The board is turned round.', steps: ['turntable-060', 'turntable-070'] }] });
  const again = async () => { await page.goto(url + '/' + show); await page.reload(); await ready(page); };
  await again();
  ok('4 back after a newer change: the cover says it', (await words(page, '#ccDate')) === 'Changed since you were here Updated 3 February 2027 What changed', await words(page, '#ccDate'));
  await picture(page, 'since');
  await goTo(page, 'turntable-060');
  ok('4 and so does a step that it names, with the day and the text', (await words(page, '#stepNews')) === 'Changed on 3 February 2027 The board is turned round. What changed', await words(page, '#stepNews'));
  await picture(page, 'note');
  await goTo(page, 'turntable-080');
  ok('4 a step of a change they know says nothing', !(await see(page, '#stepNews')));
  await page.reload(); await ready(page);
  await goTo(page, 'turntable-070');
  ok('4 it stays until they have opened the list', await see(page, '#stepNews'));
  await page.locator('#stepNews button').click();
  ok('4 in the list the new one is marked', (await page.locator('#news .new').count()) === 1 && (await page.locator('#news li').first().locator('.new').count()) === 1 && !(await see(page, '#stepNews')));
  await page.keyboard.press('Escape');
  ok('4 the focus goes to the step when the note is gone', (await focus(page)) === 'title', await focus(page));
  await again();
  ok('4 after that it is over', (await page.locator('#stepNews p').count()) === 0 && !(await page.locator('#ccDate').innerText()).includes('since'), await page.locator('#ccDate').innerText());
  await page.context().close();
  // readers from before, and those who do not count as such
  const old = await open('', { kept: { [key('place', 'steps.json')]: 'turntable-060' } });
  ok('4 a reader whose place is remembered from before this was kept: here before', (await words(old, '#ccDate')).startsWith('Changed since you were here') && (await words(old, '#ccGo')).startsWith('Go on at step'));
  await old.click('#ccDate button');
  await old.keyboard.press('Escape');
  ok('4 once the list was open the cover only has the date, and the button the focus', (await words(old, '#ccDate')) === 'Updated 1 January 2027 What changed' && await old.evaluate(() => document.activeElement === document.querySelector('#ccDate button')));
  await old.context().close();
  const done = await open('', { kept: { [key('seen', 'steps.json')]: '{"date":"2026-12-10","texts":["A shorter screw holds the board."]}' } });
  ok('4 somebody who had finished and has no place any more is told as well', (await words(done, '#ccDate')).startsWith('Changed since you were here') && (await words(done, '#ccGo')) === 'Start');
  await done.context().close();
  const odd = await open('', { kept: { [key('seen', 'steps.json')]: 'not JSON' } });
  ok('4 what is remembered makes no sense: a new reader', (await words(odd, '#ccDate')) === 'Updated 1 January 2027 What changed');
  await odd.context().close();
  const wait = async (kept) => {
    const p = await open(write('auto.json', { changes: [{ date: '2027-01-01', text: 'The head stands on the plate before the belt is laid round both pulleys, because the belt could not be tightened in the order the first version of this manual had.', steps: ['turntable-head-mount-010'] }] }) + '#step=turntable-head-mount-010', { kept: { 'manual.settings': '{"end":"next","speed":2}', ...kept } });
    await p.waitForFunction(() => window.__player.settings().rest === 'next', null, { timeout: 20000 });
    const ms = await p.evaluate(() => parseFloat(document.querySelector('#next').style.getPropertyValue('--wait')));
    await p.context().close();
    return ms;
  };
  const [as, longer] = [await wait({}), await wait({ [key('place', 'auto.json')]: 'turntable-060' })];
  ok('4 steps that go on by themselves leave the time to read the note as well', longer > as + 5000, [as, longer]);
  const blocked = await open('#step=motor-unit-mount-010', { init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); } });
  await goTo(blocked, 'motor-unit-mount-020');
  await blocked.click('#helpBtn'); await blocked.click('#ccDate button');
  ok('4 storage is blocked: the date and the list work, nobody was here before', await see(blocked, '#news') && (await blocked.locator('#news .new').count()) === 0 && !(await see(blocked, '#stepNews')));
  await blocked.context().close();
  const calm = write('calm.json', {}, ['changes']), none = await open(calm);
  ok('4 without "changes" there is no date', !(await see(none, '#ccDate')) && await see(none, '#chapterCard'));
  await goTo(none, 'turntable-060');
  write('calm.json', { changes: [{ date: '2026-01-01', text: 'The first change.', steps: ['turntable-060'] }] });
  await none.goto(url + '/' + calm); await none.reload(); await ready(none);
  await none.keyboard.press('?');
  await goTo(none, 'turntable-060');
  ok('4 the first change of a manual is news for who read it before', (await words(none, '#stepNews')).startsWith('Changed on 1 January 2026'));
  await none.context().close();
  const phone = await open('', { ...PHONE, kept: { [key('place', 'steps.json')]: 'turntable-060', 'manual.settings': '{"text":1.3}' } });
  ok('4 phone, large text: the line is the first thing under the name', await inside(phone, '#ccDate b', '#ccBox') && await phone.evaluate(() => document.querySelector('#ccDate b').getBoundingClientRect().bottom < document.querySelector('#ccFoot').getBoundingClientRect().top && document.documentElement.scrollWidth <= innerWidth));
  await picture(phone, 'since_phone');
  await phone.locator('#ccDate button').scrollIntoViewIfNeeded();
  await phone.locator('#ccDate button').tap();
  ok('4 phone: the list fits', await inside(phone, '#newsBox') && await phone.evaluate(() => { const o = document.querySelector('#news ol'); return o.scrollWidth <= o.clientWidth; }));
  await picture(phone, 'changes_phone');
  const late = await open('', { ...PHONE, kept: { [key('place', 'steps.json')]: 'turntable-060', 'manual.settings': '{"text":1.3}' } });
  await goTo(late, 'motor-unit-mount-010');
  ok('4 phone, large text: the title of a step stands before the note, never pushed out of sight by it', await see(late, '#stepNews') && await late.evaluate(() => { const t = document.querySelector('#title').getBoundingClientRect(); return t.bottom <= document.querySelector('#stepNews').getBoundingClientRect().top && t.bottom < document.querySelector('#panelScroll').getBoundingClientRect().bottom; }));
  await picture(late, 'note_phone');
  await late.context().close();
  await phone.context().close();
}

// ---------------------------------------------------------------- the search
async function search() {
  const page = await open('#step=turntable-head-030'), d0 = await depth(page);
  const found = () => page.locator('#found button').evaluateAll((l) => l.map((b) => b.dataset.id)), type = async (t) => { await page.fill('#findText', t); return found(); };
  await page.keyboard.press('/');
  ok('6 the key / opens the contents with the field ready', await see(page, '#drawer') && (await focus(page)) === 'findText' && (await page.inputValue('#findText')) === '' && await see(page, '#toc') && !(await see(page, '#found')) && await page.evaluate(() => { const s = document.querySelector('#findSay'); return getComputedStyle(s).display !== 'none' && s.offsetHeight === 0; }));
  const m = await type('m4x10');
  ok('6 "m4x10" finds the step with M4\u00d710', same(m, ['motor-unit-mount-030']) && !(await see(page, '#toc')) && (await words(page, '#findSay')) === '1 step found', m);
  ok('6 a hit: number, title and where it was found, with the letters marked', (await words(page, '#found li')) === `${at('motor-unit-mount-030') + 1} Screw the motor bracket to the base plate PART M4\u00d710 \u00b7 screw` && same(await page.locator('#found mark').allTextContents(), ['M4\u00d710']), await words(page, '#found li'));
  const list = { 'BRACKET screw': 'motor-unit-mount-030', 'cafe flat': 'turntable-080', soldering: 'turntable-020', crosswise: 'motor-unit-030', 'board flat': 'turntable-090', 'mount head turntable': 'turntable-head-mount-010' };
  const got = {};
  for (const q of Object.keys(list)) got[q] = await type(q);
  ok('6 by title, text, note, tool, in any order of the words, without accents', Object.entries(list).every(([q, id]) => got[q].includes(id)) && got['cafe flat'].length === 1, got);
  const twelve = await type('12');
  ok('6 a number: that step first', twelve[0] === doc.steps[11].id && (await page.locator('#found li').first().locator('.n mark').count()) === 1, twelve);
  ok('6 "step 12" is that step too', same(await type('Step 12'), twelve), await found());
  const cad = await type('DIN 125');
  ok('6 the names of the CAD are not looked through', cad.length === 0 && (await words(page, '#findSay')) === 'Nothing found for "DIN 125".', [cad, await words(page, '#findSay')]);
  await picture(page, 'nothing');
  const screws = await type('screw');
  await picture(page, 'search');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  const second = await page.evaluate(() => document.activeElement.dataset.id);
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  ok('6 the arrow keys go into the list, through it and back to the field', screws.length > 3 && second === screws[1] && (await focus(page)) === 'findText', [second, screws]);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  ok('6 Enter on a hit goes there and closes the contents', (await on(page)) === screws[1] && !(await see(page, '#drawer')));
  await comesTo(page, d0);
  ok('6 the address is the one of that step', page.url().endsWith('#step=' + screws[1]), page.url());
  await page.keyboard.press('/');
  ok('6 / once more: the last search is there, all of it selected', (await page.inputValue('#findText')) === 'screw' && await page.evaluate(() => { const f = document.querySelector('#findText'); return f.selectionStart === 0 && f.selectionEnd === 5; }) && (await page.locator('#found button[aria-current=step]').getAttribute('data-id')) === screws[1]);
  await page.keyboard.press('Enter');
  ok('6 Enter in the field goes to the first hit', (await on(page)) === screws[0] && !(await see(page, '#drawer')));
  await page.keyboard.press('m');
  ok('6 the contents opened as always are the contents, the step on screen has the focus', (await page.inputValue('#findText')) === '' && await see(page, '#toc') && !(await see(page, '#found')) && await page.evaluate(() => document.activeElement.getAttribute('aria-current')) === 'step');
  await page.click('#findText');
  await page.keyboard.type('belt');
  await page.keyboard.press('Escape');
  const emptied = [await page.inputValue('#findText'), await see(page, '#drawer'), await see(page, '#toc'), await focus(page)];
  await page.keyboard.press('Escape');
  ok('6 Escape empties the field first, then closes', same(emptied, ['', true, true, 'findText']) && !(await see(page, '#drawer')) && (await focus(page)) === 'menuBtn', emptied);
  await page.keyboard.press('/'); await type('belt'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Escape');
  ok('6 also from a hit in the list', (await page.inputValue('#findText')) === '' && await see(page, '#toc') && (await focus(page)) === 'findText');
  await type('belt');
  await page.click('#findClear');
  ok('6 the cross empties it too', await see(page, '#toc') && !(await see(page, '#findClear')) && (await focus(page)) === 'findText');
  await page.keyboard.type('s?m/ ');
  ok('6 letters in the field are letters, not keys of the page', await see(page, '#drawer') && !(await see(page, '#settings')) && (await page.inputValue('#findText')) === 's?m/ ');
  await page.click('#drawerClose');
  await page.keyboard.press('?');
  ok('6 the help names the key', (await page.locator('#ccTips').innerText()).includes('Slash (/): search the steps.'));
  await page.keyboard.press('/');
  ok('6 the key works over a card too, and the card is still there', (await focus(page)) === 'findText' && await see(page, '#chapterCard'));
  await page.context().close();

  const phone = await open('#step=turntable-head-030', PHONE);
  await phone.tap('#menuBtn');
  ok('6 phone: opening the contents does not put the focus into the field, so no keyboard comes up', await see(phone, '#findText') && (await focus(phone)) !== 'findText');
  await phone.tap('#findText'); await phone.keyboard.type('m3x8');
  const hits = await phone.locator('#found button').count();
  ok('6 phone: rows are large enough for a finger, letters large enough that the page is not zoomed', hits > 0 && await phone.evaluate(() => [...document.querySelectorAll('#found button')].every((b) => b.getBoundingClientRect().height >= 44) && parseFloat(getComputedStyle(document.querySelector('#findText')).fontSize) >= 16 && document.querySelector('#found').scrollWidth <= document.querySelector('#found').clientWidth), hits);
  await picture(phone, 'search_phone');
  const first = await phone.locator('#found button').first().getAttribute('data-id');
  await phone.locator('#found button').first().tap();
  ok('6 phone: a tap goes there', (await on(phone)) === first && !(await see(phone, '#drawer')));
  await phone.context().close();

  const check = doc.steps[at('turntable-090')];
  const many = await open(write('long.json', { steps: Array.from({ length: 200 }, (x, k) => doc.steps[k] || { ...check, id: 'more-' + k, title: `Check number ${k}`, text: 'Look along the edge of the board and count the screws in it. '.repeat(3) }) }) + '#step=turntable-head-030');
  await many.keyboard.press('/');
  const ms = await many.evaluate(() => {
    const f = document.querySelector('#findText'), out = [];
    for (const t of ['s', 'sc', 'screw', 'screws edge', 'check 150']) { const t0 = performance.now(); f.value = t; f.dispatchEvent(new Event('input', { bubbles: true })); void document.querySelector('#drawer').offsetHeight; out.push(Math.round(performance.now() - t0)); }
    return { out, first: document.querySelector('#found button').dataset.id };
  });
  console.log('     200 steps, ms for each letter: ' + ms.out.join(', '));
  ok('6 200 steps: every letter shows its hits at once', Math.max(...ms.out) < 250 && ms.first === 'more-149', ms);
  await many.context().close();
}

// ---------------------------------------------------------------- the same page in the review
async function review() {
  const page = await open('?review=1&auto=0', { viewport: { width: 1400, height: 900 }, kept: { 'manual.place /data/steps.json Test turntable': 'turntable-060' } });
  await goTo(page, 'turntable-080');                     // a reader who was here before gets a note on this step
  ok('review: no report and no note of a last visit', !(await see(page, '#stepTell')) && !(await see(page, '#stepNews')));
  await goTo(page, 'turntable-head-mount-020');
  await page.locator('#parts button.get').click();
  ok('review: the button of a row opens its card, not the menu of the part', await see(page, '#partFrom') && !(await see(page, '#partMenu')));
  await page.keyboard.press('Escape');
  await page.locator('#parts button.get').focus(); await page.keyboard.press('Enter');
  ok('review: with the keyboard too', await see(page, '#partFrom') && !(await see(page, '#partMenu')));
  await page.keyboard.press('Escape');
  await page.click('#helpBtn');
  ok('review: the help has the date', (await words(page, '#ccDate')) === 'Updated 1 January 2027 What changed');
  await page.keyboard.press('Escape');
  await page.keyboard.press('/');
  await page.fill('#findText', 'pulley');
  const ids = () => page.locator('#found button').evaluateAll((l) => l.map((b) => b.dataset.id)), hits = await ids();
  ok('review: the search stands in the contents beside the picture, without handles to drag', await see(page, '#found') && !(await see(page, '#toc')) && (await page.locator('#found .grip').count()) === 0 && hits.length === 2, hits);
  await picture(page, 'review');
  await page.locator('#found button').nth(1).click();
  ok('review: a hit is shown and the list stays', (await on(page)) === hits[1] && await see(page, '#found') && (await page.locator('#found button[aria-current=step]').getAttribute('data-id')) === hits[1]);
  const b = await page.locator('#found button').first().boundingBox();
  await page.mouse.move(b.x + 60, b.y + 12); await page.mouse.down(); await page.mouse.move(b.x + 60, b.y + 200, { steps: 6 });
  const drag = await see(page, '#dragTag');
  await page.mouse.up();
  ok('review: nothing can be dragged while the hits are shown', !drag && (await page.evaluate(() => window.__player.history().past)) === 0);
  await page.evaluate((id) => window.__player.edit({ do: 'set', step: id, text: 'The pulley with the flywheel.' }), hits[1]);
  await page.fill('#findText', 'flywheel');
  const now = await ids();
  await page.evaluate((id) => window.__player.edit({ do: 'set', step: id, text: '' }), hits[1]);
  ok('review: what an edit says is found at once, and the list follows the next one', same(now, [hits[1]]) && (await ids()).length === 0 && (await words(page, '#findSay')) === 'Nothing found for "flywheel".', [now, await ids()]);
  await page.evaluate((id) => window.__player.edit({ do: 'set', step: id, text: 'Now with a flywheel.' }), hits[1]);
  ok('review: also when nothing was found before', same(await ids(), [hits[1]]) && (await words(page, '#findSay')) === '1 step found', await words(page, '#findSay'));
  await page.evaluate(() => window.__player.undo());
  await page.focus('#findText');
  await page.keyboard.press('Escape');
  const toc = await see(page, '#toc');
  await page.keyboard.press('Escape');
  ok('review: Escape empties the field, then leaves it; the contents stay', toc && await see(page, '#drawer') && (await focus(page)) !== 'findText');
  await page.evaluate(() => { window.__player.undo(); window.__player.undo(); });
  await page.context().close();
}

// ---------------------------------------------------------------- run
const T0 = performance.now();
const all = { about, looking, address, heard, tell, sources, tapped, news, search, review }, parts = only.filter((name) => all[name]);
if (parts.length !== only.length) fail(`--only takes ${Object.keys(all).join(', ')}`);
if (parts.some((name) => name !== 'about' && name !== 'looking')) await prepare();
await Promise.all(parts.map(async (name) => { try { await all[name](); } catch (e) { ok(`${name}: the test ran to its end`, false, e.stack || String(e)); } }));
if (browser) {
  ok('no errors on any page', errors.length === 0, errors.slice(0, 4).join(' || '));
  await browser.close();
  server.closeAllConnections(); server.close();
}
const bad = results.filter(([good]) => !good);
console.log(`\n${results.length - bad.length} of ${results.length} checks pass, ${((performance.now() - T0) / 1000).toFixed(0)} s${bad.length ? '\nFAILED:\n  ' + bad.map(([, n]) => n).join('\n  ') : ''}`);
process.exit(bad.length ? 1 : 0);
