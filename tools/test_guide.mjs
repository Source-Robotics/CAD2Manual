// Tests of what helps a reader to follow a manual: the links and tips on the cover, the help card, the name of a part at the
// place that was clicked, the names of the screws where a step has several kinds, cables that are laid, and finished things
// that stand in a row. Works on the example turntable (tests/example.mjs: editManual) with cables and places of its own.
//
//   node tools/test_guide.mjs [--only cover,parts,cables,row] [--shots <dir>] [--python <file>] [--keep]
//
//   --only   some of the parts; they do not depend on each other and can run side by side.
//   --shots  also write pictures of what was looked at.
// Everything happens on a copy in .cache/guide-test-<pid>, which is removed afterwards (--keep leaves it). Exit code 1 if a check fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { launch } from './browser.mjs';
import { exampleManual, editManual } from './tests/example.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), project = path.resolve(here, '..');
const opt = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const fail = (text) => { console.error('test_guide: ' + text); process.exit(1); };
const root = path.join(project, '.cache', `guide-test-${process.pid}`);
if (!process.argv.includes('--keep')) process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
const only = opt('only', 'cover,parts,cables,row').split(',');
const shots = opt('shots', null) ? path.resolve(opt('shots')) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const results = [], errors = [];
const ok = (name, cond, extra = '') => { results.push([!!cond, name]); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); };
const near = (a, b, d = 0.01) => a.length === b.length && a.every((x, k) => Math.abs(x - b[k]) < d);

// ---------------------------------------------------------------- the manual
let data;
try { data = editManual(exampleManual(opt('python', null)), path.join(root, 'manual')); } catch (e) { fail(e.message); }
const doc = JSON.parse(fs.readFileSync(path.join(data, 'steps.json'), 'utf8'));
delete doc.questions; delete doc.answers;
const at = (id) => doc.steps.findIndex((s) => s.id === id), S = (id) => doc.steps[at(id)];
doc.title = 'Test turntable';
doc.cover = { links: [{ url: 'https://example.org/parts', text: 'Parts list' }, { url: 'https://example.org/files', text: 'Print files' }], tips: ['Red is power, blue is data.'] };
const way = (y, end) => [[-46, y, 20], [-46, y, 60], [0, y, 90], [60, y, end]];
doc.cables = [
  { id: 'power', name: 'Power cable, 20 cm', label: 'to the motor', d: 4, colour: '#c8372d', on: 'Controller board-1', points: way(-6, 90) },
  { id: 'data', name: 'Data cable, 20 cm', label: 'to the motor', d: 4, colour: '#2f6fc4', on: 'Controller board-1', points: way(6, 90) },
  { id: 'data-2', name: 'Data cable, 20 cm', d: 2, colour: '#f4f4f0', pair: '#2f6fc4', twist: 10, 'plug at start': [6, 4, 5], 'plug at end': [6, 4, 8], 'plug colour': '#c9b98a', 'side at start': [1, 0, 1], 'side at end': [0, 3, 0], on: 'Controller board-1', points: [[60, 6, 90], [80, 6, 70]], continues: 'data' },
  { id: 'power-2', name: 'Power cable, 20 cm', d: 4, colour: '#c8372d', on: 'Controller board-1', points: way(-6, 75), 'instead of': 'power' },
  { id: 'data-other', name: 'Data cable, 20 cm', d: 4, colour: '#2f6fc4', on: 'Controller board-1', points: way(6, 40), 'instead of': 'data' },
  { id: 'held', name: 'Extension of the data cable', d: 2, colour: '#22252b', pair: '#c8372d', 'plug at start': [6, 4, 7], 'side at start': [0, 1, 0], on: 'Turntable head-1/Bearing block-1', points: [[0, 0, 60], [30, 6, 95], [60, 6, 90]], continues: 'data', 'new part': true },
  { id: 'held-on', name: 'Extension of the data cable', d: 4, colour: '#2f6fc4', on: 'Base plate-1', points: [[0, 0, 60], [-20, 0, 40]], continues: 'held' },
  { id: 'tied', name: 'Sensor cable', d: 4, colour: '#2f6fc4', on: 'Turntable head-1/Bearing block-1', points: [[-60, 0, 20], [-40, 0, 40], [0, 0, 60]], held: true },
  { id: 'tied-on', name: 'Sensor cable', d: 4, colour: '#2f6fc4', on: 'Base plate-1', points: [[-60, 0, 20], [-80, 0, 20]], continues: 'tied' },
  { id: 'bench', name: 'Bench cable', d: 4, colour: '#2f6fc4', on: 'Turntable head-1/Bearing block-1', points: [[0, 0, 60], [0, 30, 60]] },
  { id: 'bench-on', name: 'Bench cable', d: 4, colour: '#2f6fc4', on: 'Base plate-1', points: [[0, 30, 60], [0, 60, 40]], continues: 'bench' },
];
S('turntable-060').cables = ['power', 'data'];                 // the board arrives and its cables with it
S('motor-unit-mount-030').cables = ['data-2', 'power-2'];
S('turntable-head-mount-010').cables = ['held-on', 'held', 'tied-on', 'tied', 'bench-on'];     // the head arrives with a cable that is joined to one that is there, one whose end is held, and one from the bench
S('turntable-head-040').cables = ['bench'];
// an optional chapter lays one of them another way
const main = doc.chapters.findIndex((c) => c.id === S('turntable-060').chapter), after = at('turntable-060') + 1;
doc.steps.splice(after, 0, { ...S('turntable-090'), id: 'other-010', chapter: 'other', title: 'Lay the cable the other way', text: 'Lay it there.', parts: [], cables: ['data-other'], camera: { dir: [0, -0.8, 0.6], fit: null } });
doc.chapters.splice(main + 1, 0, { id: 'other', title: 'The other way', optional: 'Only without a motor.', context: [doc.chapters[main].id, ...(doc.chapters[main].context || [])] });
// two kinds of screws in one step: two of the long ones come with the short ones
const long = S('turntable-head-mount-020').parts[0];
S('motor-unit-mount-030').parts.push({ ...long, units: long.units.slice(0, 2) });
long.units = long.units.slice(2);
// a step that shows both bench builds in a row: the second one turned by a quarter and stood beside the first
const turn = [0, -1, 0, 80, 1, 0, 0, 0, 0, 0, 1, 40, 0, 0, 0, 1];
doc.steps.splice(at('turntable-010'), 0, { ...S('turntable-090'), id: 'both-010', chapter: 'both', title: 'Check both', text: 'Look at them.', show: ['motor-unit', 'turntable-head'],
  camera: { dir: [0, -0.8, 0.6], fit: null },
  places: { 'motor-unit': { matrix: turn, box: [[35, 55, 48], [125, 105, 104]] }, 'turntable-head': { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], box: [[-30, -30, 8], [30, 30, 76]] } } });
doc.chapters.splice(2, 0, { id: 'both', title: 'Check both', context: [] });
fs.writeFileSync(path.join(data, 'steps.json'), JSON.stringify(doc, null, 1));

await buildPlayer?.();
const { server, url } = await listen(createServer({ data, readOnly: true, log: () => {} }));
const browser = await launch(fail);
async function open(q = '', viewport = { width: 1280, height: 800 }, more = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, ...more }), page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url + '/' + q);
  await page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 60000 });
  return page;
}
const see = (page, sel) => page.locator(sel).isVisible();
const words = async (page, sel) => (await page.locator(sel).innerText()).replace(/\s+/g, ' ').trim();
const seek = (page, id, t = 1) => page.evaluate(([i, x]) => window.__player.seek(i, x), [id, t]);
const picture = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };
/** A place on the canvas where this part can be seen, in page coordinates. */
const spotOf = (page, id) => page.evaluate((want) => {
  const c = document.querySelector('#gl'), r = c.getBoundingClientRect();
  for (let y = 60; y < c.clientHeight - 60; y += 5) for (let x = 60; x < c.clientWidth - 60; x += 5) if (window.__player.unitAt(x, y) === want) return { x: x + r.left, y: y + r.top };
  return null;
}, id);

// ---------------------------------------------------------------- the parts of the test
async function cover() {
  const page = await open();
  const links = await page.locator('#ccLinks a').evaluateAll((l) => l.map((a) => [a.textContent, a.getAttribute('href'), a.target, a.rel]));
  ok('cover: the links of the project, each in a tab of its own', JSON.stringify(links) === JSON.stringify(doc.cover.links.map((x) => [x.text, x.url, '_blank', 'noopener'])), links);
  const tips = await page.locator('#ccTips li').allInnerTexts();
  ok('cover: the first tip says that a click names a part, the tips of the manual are among them', /^Click any part/.test(tips[0]) && tips.includes('Red is power, blue is data.') && !tips.some((t) => /photo/.test(t)), tips);
  await picture(page, 'cover');
  await page.click('#ccGo');
  ok('the card of a chapter has neither links nor tips', !(await see(page, '#ccLinksBox')) && !(await see(page, '#ccTipsBox')) && await see(page, '#chapterCard'));
  await page.click('#ccGo');
  await page.evaluate(() => window.__player.seek('turntable-060', 1));
  const before = page.url();
  await page.click('#helpBtn');
  ok('help: the tips and the links once more, from any step', await see(page, '#ccTips') && await see(page, '#ccLinks') && (await page.locator('#ccParts li').count()) === 0 && !(await see(page, '#ccPartsBox')) && /How to use/.test(await words(page, '#ccTitle')));
  await picture(page, 'help');
  await page.click('#ccGo');
  ok('help: back to the same step', !(await see(page, '#chapterCard')) && (await page.evaluate(() => window.__player.state().step)) === at('turntable-060') && page.url() === before, before);
  await page.keyboard.press('?');
  const byKey = await see(page, '#chapterCard');
  await page.keyboard.press('Escape');
  ok('help: the key ? opens it and Escape closes it', byKey && !(await see(page, '#chapterCard')));
  for (const [w, h] of [[1280, 640], [390, 844], [360, 640], [844, 390]]) {
    const small = await open('', { width: w, height: h }, { hasTouch: w < 900 });
    const r = await small.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect(), c = box('#ccBox'), g = box('#ccGo'), l = document.querySelector('#ccLinks').getBoundingClientRect(), k = document.querySelector('#ccCols');
      return { go: g.top >= c.top && g.bottom <= c.bottom + 1 && g.bottom <= innerHeight, wide: document.documentElement.scrollWidth <= innerWidth && k.scrollWidth <= k.clientWidth + 1, links: l.top < g.top };
    });
    ok(`cover at ${w} x ${h}: Start and the links are on the screen, nothing is too wide`, r.go && r.wide && r.links, r);
    await picture(small, `cover_${w}`);
    await small.context().close();
  }
  delete doc.cover;
  fs.writeFileSync(path.join(data, 'steps.plain.json'), JSON.stringify({ ...doc, title: 'Plain' }));
  const plain = await open('?steps=data/steps.plain.json');
  ok('cover without links: only the tips', !(await see(plain, '#ccLinksBox')) && (await plain.locator('#ccTips li').count()) >= 4);
}

async function parts() {
  const page = await open('#step=turntable-head-mount-010');
  await page.waitForFunction(() => window.__player.state().step >= 0);
  if (await see(page, '#ccGo')) await page.click('#ccGo');
  await seek(page, 'turntable-head-mount-010');
  ok('the first steps say that parts can be clicked', await see(page, '#hint') && /^Click a part/.test(await words(page, '#hint')));
  const spot = await spotOf(page, 'Base plate-1');
  await page.mouse.click(spot.x, spot.y);
  await page.waitForTimeout(150);
  const tag = await page.locator('#pickInfo').boundingBox(), said = await words(page, '#pickInfo');
  ok('a click names the part, says in which step it goes on, and does it beside the click', said === `Base plate goes on in step ${at('turntable-010') + 1}` && Math.hypot(tag.x - spot.x, tag.y + tag.height - spot.y) < 60, [said, tag, spot]);
  ok('the hint is not needed any more', !(await see(page, '#hint')));
  await picture(page, 'named');
  await seek(page, 'turntable-head-mount-030');
  ok('the name goes with the step', !(await see(page, '#pickInfo')));
  await seek(page, 'turntable-060');
  await page.waitForTimeout(100);
  ok('the hint does not come back once a part was clicked', !(await see(page, '#hint')));
  const board = await spotOf(page, 'Controller board-1');
  await page.mouse.click(board.x, board.y);
  await page.waitForTimeout(100);
  ok('a part of this step: no step number', !/step/.test(await words(page, '#pickInfo')), await words(page, '#pickInfo'));
  // the names of the screws
  const mixed = await seek(page, 'motor-unit-mount-030'), one = await seek(page, 'turntable-head-mount-020');
  ok('a step with two kinds of screws names every screw', mixed.named.filter((t) => /M4.10/.test(t)).length === 4 && mixed.named.filter((t) => /M4.12/.test(t)).length === 2, mixed.named);
  ok('a step with one kind of screws does not', one.named.length === 0, one.named);
  const at0 = await seek(page, 'motor-unit-mount-030', 0.3);      // the labels come up while the camera arrives
  ok('the names of the screws and the number of washers do not lie on each other', at0.labels.length === 7 && at0.labels.every((a, i) => at0.labels.every((b, k) => k <= i || Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= 20)), at0.labels);
  await seek(page, 'motor-unit-mount-030');
  await picture(page, 'screws');
  const narrow = await open('', { width: 390, height: 844 }, { hasTouch: true });      // a phone: the names have no room beside the number
  const at1 = await seek(narrow, 'motor-unit-mount-030');
  ok('on a phone the names of the screws and the number of washers do not lie on each other either', at1.labels.length === 7 && at1.labels.every((a, i) => at1.labels.every((b, k) => k <= i || Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= 20)), at1.labels);
  await picture(narrow, 'screws_phone');
  await narrow.context().close();
}

async function cables() {
  const page = await open('?capture=1');
  const first = await seek(page, 'turntable-020');
  ok('a cable is not there before its step', first.cables.length === 0, first.cables);
  const shown = (r, id) => { const x = r.cables.find((k) => k.id === 'cable:' + id); return x ? x.shown : 0; };
  const moved = (id) => page.evaluate((i) => window.__player.moved(i).slice(12, 15), id), off = (v) => Math.hypot(...v), ends = (r, id) => (r.cables.find((k) => k.id === 'cable:' + id) || { ends: [] }).ends;
  const film = [];
  for (let k = 0; k <= 40; k++) { const r = await seek(page, 'turntable-060', k / 40); film.push([shown(r, 'power'), await moved('Controller board-1'), await moved('cable:power')]); }
  const c = await seek(page, 'turntable-060', 1);
  ok('a cable on a part that slides in is plugged in from the start and comes in with it', film.every(([x, a, b]) => x === 1 && off(a.map((v, k) => v - b[k])) < 0.01) && off(film[0][1]) > 5 && off(film[40][1]) < 0.01 && shown(c, 'data') === 1, film.map(([x, a, b]) => [x, off(a), off(b)].map((v) => +v.toFixed(1))));
  const list = (id) => page.evaluate((i) => window.__player.describe(i).parts.map((p) => [p.count, p.name]), id);
  const grown = [], pair = [], shapes = (r, id) => (r.cables.find((k) => k.id === 'cable:' + id) || { shapes: [] }).shapes;
  for (let k = 0; k <= 40; k++) { const r = await seek(page, 'motor-unit-mount-030', k / 40); grown.push(shown(r, 'data-2')); pair.push(shapes(r, 'data-2')); }
  ok('a cable on a part that is there grows along its way', grown[0] === 0 && grown.every((x, k) => !k || x >= grown[k - 1]) && grown.filter((x) => x > 0 && x < 1).length > 4 && grown[40] === 1, grown.map((x) => +x.toFixed(2)));
  const whole = pair[40], half = pair[grown.findIndex((x) => x > 0.3 && x < 0.7)] || [];
  ok('"pair": two wires in their colours, each as thick as "d", wound around each other; a plain cable is one tube', whole.map((x) => x.colour + (x.plug ? ' plug' : '')).join() === '#f4f4f0,#2f6fc4,#c9b98a plug,#c9b98a plug' && whole[0].of === whole[1].of && whole.every((x) => x.drawn === x.of && x.seen)
    && shapes(c, 'power').length === 1 && shapes(c, 'power')[0].colour === '#c8372d', [whole, shapes(c, 'power')]);
  const size = (x) => x.box.slice().sort((a, b) => a - b).map((v) => +v.toFixed(2));
  ok('"plug at start", "plug at end": a housing of that size at each end, the first from the first moment, the last when the cable is whole', near(size(whole[2]), [4, 7.78, 7.78], 0.05) && near(size(whole[3]), [6, 8.49, 8.49], 0.05)
    && half.length === 4 && half[2].drawn === half[2].of && half[3].drawn === 0 && half[0].drawn === half[1].drawn && half[0].drawn > 0 && half[0].drawn < half[0].of, [whole.map(size), half]);
  ok('"side at start", "side at end": the width of a plug runs that way, and a twist is rounded so that both ends fit', near([whole[2].box[1], whole[3].box[1]], [4, 6], 0.05), whole.map((x) => x.box));
  const tow = [];
  for (let k = 0; k <= 20; k++) { const r = await seek(page, 'turntable-head-mount-010', k / 20); tow.push({ head: await moved('Turntable head-1/Bearing block-1'), ends: ends(r, 'held'), on: shown(r, 'held-on'), tied: ends(r, 'tied'), tiedOn: shown(r, 'tied-on'), bench: await moved('cable:bench'), benchOn: shown(r, 'bench-on') }); }
  ok('a cable that is joined to one that is there keeps that end and is drawn along by the other', off(tow[0].head) > 5 && tow.every((x) => near(x.ends[1], [60, 6, 90], 0.05) && near(x.ends[0], [0, 0, 60].map((v, k) => v + x.head[k]), 0.05)), [tow[0], tow[20]]);
  const towed = shapes(await seek(page, 'turntable-head-mount-010', 0), 'held'), there = shapes(await seek(page, 'turntable-head-mount-010', 1), 'held');
  ok('a pair with a plug is drawn along as a whole, and is as it was when the part is in its place', towed.length === 3 && there.length === 3 && towed[2].plug && towed[0].box[2] > there[0].box[2] + 3 && near(towed[0].box, towed[1].box, 2.1), [towed, there]);
  ok('"side at start" alone: the first wire of a pair without a twist lies on that side', there[0].mid[1] - there[1].mid[1] > 1, there.map((x) => x.mid));
  ok('what leads it on comes after the part', tow.every((x) => x.on === 0 || off(x.head) < 0.01) && tow[20].on === 1, tow.map((x) => +x.on.toFixed(2)));
  ok('"held" keeps the end away from the part in its place, and what leads it on is there from the start', tow.every((x) => near(x.tied[0], [-60, 0, 20], 0.05) && near(x.tied[1], [0, 0, 60].map((v, k) => v + x.head[k]), 0.05) && x.tiedOn === 1), [tow[0].tied, tow[20].tied]);
  ok('a cable from the bench comes with its part, and what leads it on waits for it', tow.every((x) => near(x.bench, x.head) && (x.benchOn === 0 || off(x.head) < 0.01)) && tow[20].benchOn === 1, tow.map((x) => +x.benchOn.toFixed(2)));
  ok('the made-up manual has no problem', (await page.evaluate(() => window.__player.problems())).filter((p) => /cable/.test(p.text || JSON.stringify(p))).length === 0, await page.evaluate(() => window.__player.problems()));
  ok('"new part" puts such a piece into the parts list', (await list('turntable-head-mount-010')).filter((p) => p[1] === 'Extension of the data cable').map((p) => p[0]).join() === '1');
  ok('two cables with the same words share one name', c.named.filter((t) => t === 'to the motor').length === 1, c.named);
  await picture(page, 'cables');
  const parts = await list('turntable-060'), later = await list('motor-unit-mount-030');
  ok('the parts list of the step has the cables', ['Power cable, 20 cm', 'Data cable, 20 cm'].every((n) => parts.some((p) => p[1] === n && p[0] === 1)), parts);
  const next = await seek(page, 'turntable-070'), bench = await seek(page, 'turntable-head-020');
  ok('it stays in the later steps, and is not in a bench build without its part', next.cables.length === 2 && next.cables.every((x) => x.shown === 1) && bench.cables.length === 0, [next.cables, bench.cables]);
  const end = await seek(page, 'motor-unit-mount-030'), last = await seek(page, doc.steps.at(-1).id);
  ok('"continues" adds a piece, "instead of" takes the loose end away; after an optional chapter it is as before', end.cables.map((x) => x.id).sort().join() === 'cable:data,cable:data-2,cable:power-2' && last.cables.map((x) => x.id).sort().join() === 'cable:bench,cable:bench-on,cable:data,cable:held,cable:held-on,cable:power,cable:tied,cable:tied-on', [end.cables, last.cables]);
  ok('a piece of a cable that is there already is no new part', !later.some((p) => /cable/.test(p[1])), later);
  const names = (r) => r.cables.map((x) => x.id.slice(6)).sort().join(), other = await seek(page, 'other-010');
  ok('a cable of an optional chapter goes with that chapter, and the one it took away is back', names(other) === 'data-other,power' && names(next) === 'data,power', [names(other), names(next)]);
  const pics = await page.evaluate(() => { const c = document.querySelector('#gl'); const shot = (i, t) => { window.__player.seek(i, t); return c.toDataURL(); }; return [shot('turntable-060', 0.8) === shot('turntable-060', 0.8), shot('turntable-070', 1) === (shot('turntable-020', 0.3), shot('turntable-070', 1))]; });
  ok('the picture of a moment is the same whenever it is drawn', pics.every(Boolean), pics);
}

async function row() {
  const page = await open('?capture=1');
  const r = await seek(page, 'both-010');
  const move = (id) => page.evaluate((u) => window.__player.moved(u), id);
  const m = await move('Motor unit-1/Motor bracket-1'), h = await move('Turntable head-1/Spindle-1');
  const columns = (rows) => [0, 1, 2, 3].flatMap((c) => [0, 1, 2, 3].map((k) => rows[k * 4 + c]));
  ok('"places": each finished piece stands where the step says, turned as it says', near(m, columns(turn), 1e-3) && near(h, columns([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 1e-3) && r.visible > 10, [m, r.visible]);
  await picture(page, 'row');
  const inside = await page.evaluate(() => { const c = document.querySelector('#gl'); let n = 0; for (let x = 2; x < c.clientWidth; x += 6) for (const y of [2, c.clientHeight - 3]) if (window.__player.unitAt(x, y)) n++; return { edge: n, cover: window.__player.coverage() }; });
  ok('the picture is taken so that the whole row is in it', inside.edge === 0 && inside.cover > 0.04, inside);
  await seek(page, 'motor-unit-mount-030');
  const home = await move('Motor unit-1/Motor bracket-1');
  ok('in the next steps it is back in its own place', near(home, columns([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 1e-6), home);
}

// ---------------------------------------------------------------- run
const T0 = performance.now();
const all = { cover, parts, cables, row };
await Promise.all(only.map(async (name) => { try { await all[name](); } catch (e) { ok(`${name}: the test ran to its end`, false, e.stack || String(e)); } }));
ok('no errors on any page', errors.length === 0, errors.slice(0, 4).join(' || '));
await browser.close();
server.closeAllConnections(); server.close();
const bad = results.filter(([good]) => !good);
console.log(`\n${results.length - bad.length} of ${results.length} checks pass, ${((performance.now() - T0) / 1000).toFixed(0)} s${bad.length ? '\nFAILED:\n  ' + bad.map(([, n]) => n).join('\n  ') : ''}`);
process.exit(bad.length ? 1 : 0);
