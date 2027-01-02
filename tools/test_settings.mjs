// Test of the settings of the page: the sums behind the colours, the panel behind the wheel, the dark page, the pace of the steps,
// the helpers for the bench, what a browser remembers, and the look a manual gives all its readers.
//
//   node tools/test_settings.mjs [--only sums,look,pace,bench,manual] [--shots <dir>] [--python <file>] [--keep]
//
// The manual is the small one tools/test_player.mjs plays too, cut out of the example turntable (built in .cache when it is not there).
// Everything is written into .cache/settings-test-<pid>, which is removed afterwards (--keep leaves it). Exit code 1 if a check fails.
// The page groups run side by side, a few at a time, each in browsers of its own.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { applyEdit, modelOf } from '../player/src/edit.js';
import { buildPlan } from '../player/src/plan.js';
import * as L from '../player/src/look.js';
import { launch } from './browser.mjs';
import { makeWeb } from './make_web.mjs';
import { exampleManual, sampleManual } from './tests/example.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const opt = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const stop = (text) => { console.error('test_settings: ' + text); process.exit(1); };
const ALL = ['sums', 'look', 'pace', 'bench', 'manual'], only = process.argv.includes('--only') ? String(opt('only')).split(',') : ALL;
for (const x of only) if (!ALL.includes(x)) stop(`--only: there is no "${x}", only ${ALL.join(', ')}`);
const shots = opt('shots');
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0, count = 0;
const ok = (name, cond, extra = '') => { count++; if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' && !cond ? '  ' + extra : '')); };

const scratch = path.join(project, '.cache', `settings-test-${process.pid}`);
if (!process.argv.includes('--keep')) process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
const why = buildPlayer((m) => console.log(m));
if (why) stop(why);
const from = exampleManual(opt('python')), at = (...f) => path.join(scratch, 'work', ...f);
fs.mkdirSync(at('model'), { recursive: true });
for (const d of ['pictures', 'review']) fs.mkdirSync(at(d));
fs.copyFileSync(path.join(from, 'review', 'questions.json'), at('review', 'questions.json'));
for (const f of ['model/model.glb', 'model/parts.json']) fs.copyFileSync(path.join(from, f), at(f));
const PARTS = JSON.parse(fs.readFileSync(at('model', 'parts.json'), 'utf8'));
const plain = sampleManual(PARTS);
const svg = (fill) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 20" width="80" height="20"><rect width="80" height="20" fill="${fill}"/></svg>`;
fs.writeFileSync(at('pictures', 'logo.svg'), svg('#000'));
fs.writeFileSync(at('pictures', 'white.svg'), svg('#fff'));
const write = (name, doc) => fs.writeFileSync(at(name), JSON.stringify(doc, null, 1) + '\n');
write('plain.json', plain);
const named = { ...plain, title: 'Turntable', logo: { file: 'pictures/logo.svg', text: 'Logo' } };
write('named.json', named);

// ------------------------------------------------------------------ the sums
if (only.includes('sums')) {
  ok('only settings with a value they may have get through', JSON.stringify(L.cleanLook({ theme: 'dark', ground: 'pink', buttons: '#ABCDEF', parts: 'red', text: 1.15, speed: 3, awake: 'yes', end: 'next', other: 1 })) === '{"theme":"dark","buttons":"#abcdef","text":1.15,"end":"next"}');
  ok('nonsense is no setting', [null, 'dark', 5, [], undefined].every((x) => Object.keys(L.cleanLook(x)).length === 0));
  ok('the reader goes before the manual, the manual before the start values', (() => { const s = L.settled({ theme: 'dark', speed: 2, awake: true }, { speed: 0.5 }); return s.theme === 'dark' && s.speed === 0.5 && s.awake === false && s.end === 'stop'; })());
  ok('a wrong look is said in a sentence', L.lookProblems({ theme: 'black', awake: true, speed: 1 }).length === 2 && /"black" is no value for "theme"/.test(L.lookProblems({ theme: 'black' })[0]) && /no setting "awake"/.test(L.lookProblems({ awake: true })[0]) && L.lookProblems('dark').length === 1 && L.lookProblems(undefined).length === 0);
  ok('the sums of WCAG', L.contrast('#ffffff', '#000000') === 21 && Math.abs(L.contrast('#ffffff', '#f26b1d') - 3.05) < 0.01 && Math.abs(L.contrast('#767676', '#ffffff') - 4.54) < 0.01);

  // every colour a reader can pick stays readable, in both themes: the ones on offer and many others
  const colours = [...L.BUTTON_COLOURS.map(([, c]) => c), '#000000', '#ffffff', '#808080', '#7f7f00'];
  for (let k = 0; k < 216; k++) colours.push('#' + [k % 6, Math.floor(k / 6) % 6, Math.floor(k / 36)].map((x) => (x * 51).toString(16).padStart(2, '0')).join(''));
  const weak = [];
  for (const theme of ['light', 'dark']) for (const c of colours) {
    const { css } = L.lookOf({ ...L.START, theme, buttons: c }), { panel, tile, field } = L.THEMES[theme];
    if (!css['--accent']) continue;                      // the start look: the colours of style.css
    if (c !== L.START.buttons && L.contrast(css['--on-accent'], c) < 4.5) weak.push(`${theme} ${c}: writing on it`);
    if (c !== L.START.buttons && L.contrast(css['--on-accent'], css['--accent-hover']) < 4.5) weak.push(`${theme} ${c}: writing on it under the pointer`);
    if ([panel, tile, field].some((g) => L.contrast(css['--accent-ink'], g) < 4.5)) weak.push(`${theme} ${c}: links`);
    if (L.contrast(css['--accent-ink'], css['--accent-soft']) < 3) weak.push(`${theme} ${c}: links on the soft ground`);
    if ([panel, tile].some((g) => L.contrast(css['--accent-line'], g) < 3)) weak.push(`${theme} ${c}: lines`);
  }
  ok('whatever colour the buttons get, everything stays readable', weak.length === 0, weak.slice(0, 4).join('; '));
  ok('nothing chosen: the page keeps the colours of its style sheet', Object.keys(L.lookOf(L.START).css).length === 0 && L.lookOf(L.START).scene.trail === '#e25c10');
  ok('the colours for new parts have the names they are offered by', L.PART_COLOURS.every(([w, c]) => L.colourWord(c) === w), L.PART_COLOURS.map(([w, c]) => w + '=' + L.colourWord(c)).join());
  ok('how far apart two colours look', L.apart('#ffffff', '#000000') > 0.99 && L.apart('#ff7a1a', '#ff7a1a') === 0 && L.apart('#ff7a1a', '#f26b1d') < 0.06 && L.PART_COLOURS.every(([, a], i) => L.PART_COLOURS.every(([, c], k) => i === k || L.apart(a, c) > 0.08)));
  ok('a grey has no name', L.colourWord('#808080') === '' && L.colourWord('#20242a') === '');
  ok('new parts and their path lines show on the dark ground', L.PART_COLOURS.every(([, c]) => L.contrast(c, L.GROUNDS.dark.ground) > 3 && L.contrast(L.lookOf({ ...L.START, theme: 'dark', parts: c }).scene.trail, L.GROUNDS.dark.halo) > 4.4));

  // the style sheet: the same colours as the sums use, readable in both themes, and none that a theme cannot reach
  const css = fs.readFileSync(path.join(project, 'player', 'src', 'style.css'), 'utf8');
  const block = (sel) => Object.fromEntries([...css.slice(css.indexOf(sel + ' {')).split('}')[0].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const long = (c) => (/^#[0-9a-f]{3}$/i.test(c) ? '#' + [...c.slice(1)].map((x) => x + x).join('') : c).toLowerCase();
  const light = { ...block(':root'), ...block(':root, :root[data-ground="light"]') }, dark = { ...light, ...block(':root[data-ground="dark"], :root[data-theme="dark"]:not([data-ground])'), ...block(':root[data-theme="dark"]') };
  const differs = [];
  for (const [name, vars] of [['light', light], ['dark', dark]]) {
    for (const [k, v] of Object.entries({ panel: '--panel', tile: '--tile', field: '--field', picture: '--picture' })) if (long(vars[v]) !== L.THEMES[name][k]) differs.push(`${name} ${v}`);
    if (long(vars['--stage']) !== L.GROUNDS[name].ground) differs.push(`${name} --stage`);
  }
  ok('look.js and style.css say the same colours', differs.length === 0, differs.join());
  const pairs = [['--ink', '--panel'], ['--ink', '--tile'], ['--text2', '--panel'], ['--muted', '--panel'], ['--muted', '--tile'], ['--warn-ink', '--warn-bg'], ['--warn-ink', '--warn-hover'], ['--info-ink', '--info-bg'], ['--info-ink', '--panel'], ['--mark-ink', '--mark-bg'], ['--ok', '--ok-bg'], ['--ok', '--panel'], ['--done-ink', '--done-bg'], ['--text2', '--answer-bg'], ['--bad', '--panel'], ['--stage-ink', '--stage'], ['--ink', '--field'], ['--accent-ink', '--panel'], ['--warn-ink', '--panel'], ['--warn-ink', '--tile']];
  const dim = [];
  for (const [name, vars] of [['light', light], ['dark', { ...dark, ...L.lookOf({ ...L.START, theme: 'dark' }).css }]]) for (const [a, b] of pairs) { const c = L.contrast(long(vars[a]), long(vars[b])); if (c < 4.5) dim.push(`${name} ${a} on ${b} ${c.toFixed(2)}`); }
  ok('all writing is readable in both themes', dim.length === 0, dim.join('; '));
  const body = css.slice(css.indexOf('* { box-sizing')).split('\n').filter((l) => /(?:background|color|border[\w-]*|fill|stroke):[^;{}]*#(?!fff\b)[0-9a-f]{3,6}\b/i.test(l) || /background: #fff\b/.test(l));
  const known = /^(#photoView button|#photoView button:hover|#rkSend|:root\[data-theme="dark"\] #ccLogo)/;      // on the dark ground of the large photo, on its own blue, and the plate behind a black logo
  ok('no colour in the style sheet that a dark page cannot change', body.every((l) => known.test(l.trim())), body.filter((l) => !known.test(l.trim())).map((l) => l.slice(0, 70)).join(' | '));

  // the look in the steps file
  const model = modelOf(PARTS);
  const a = applyEdit(named, { do: 'look', look: { theme: 'dark', speed: 1, buttons: '#37C6A5' } }, model);
  ok('the look of a manual: kept without what is the start value anyway, beside its name', JSON.stringify(a.doc.look) === '{"theme":"dark","buttons":"#37c6a5"}' && Object.keys(a.doc).indexOf('look') === Object.keys(a.doc).indexOf('logo') + 1 && a.doc.steps.every((s, i) => s === named.steps[i]) && !named.look);
  ok('the same look again is no change, an empty one takes it out', applyEdit(a.doc, { do: 'look', look: { buttons: '#37c6a5', theme: 'dark' } }, model).same && !('look' in applyEdit(a.doc, { do: 'look', look: {} }, model).doc));
  const keys = (d) => Object.keys(d).join(), full = { version: 1, model: 'm', questions: 'q', answers: 'a', title: 'T', logo: { file: 'pictures/a.svg' }, cover: { tips: [] }, chapters: named.chapters, steps: named.steps };
  ok('it stands where the planner puts it, and is changed where it stands', keys(applyEdit(full, { do: 'look', look: { theme: 'dark' } }, model).doc) === 'version,model,questions,answers,title,logo,look,cover,chapters,steps' && keys(applyEdit({ look: { theme: 'dark' }, ...full }, { do: 'look', look: { theme: 'auto' } }, model).doc).startsWith('look,version,'));
  let no = '';
  try { applyEdit(named, { do: 'look', look: { theme: 'black' } }, model); } catch (e) { no = e.message; }
  ok('a wrong one is refused with the reason', /"black" is no value for "theme".*light, dark, auto/.test(no), no);
  ok('and named when a file has one', buildPlan({ ...plain, look: { speed: 7 } }, model.units).problems.some((p) => p.level === 'warning' && /7 is no value for "speed".*not used/.test(p.text)));
}

// ------------------------------------------------------------------ the page
const groups = [];
const browsers = [];
const { server, url } = await listen(createServer({ data: at(), log: () => {} }));
const start = async () => { const b = await launch(stop); browsers.push(b); return b; };
const errors = [];
/** opt: own (what the browser remembers), step (go there, with its animation over), init (runs in the page before anything else) */
async function open(browser, { steps = 'plain.json', q = '', own = null, step = 0, size = [1300, 860], ctx = {}, init = null, arg = null, at: address = url } = {}) {
  const c = ctx.pages ? ctx : await browser.newContext({ viewport: { width: size[0], height: size[1] }, ...ctx });
  if (own) await c.addInitScript((x) => { if (!localStorage.getItem('manual.settings')) localStorage.setItem('manual.settings', JSON.stringify(x)); }, own);
  if (init) await c.addInitScript(init, arg);
  const page = await c.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${address}/?${address === url ? 'steps=data/' + steps : ''}${q}${step ? '#step=' + plain.steps[step - 1].id : ''}`);
  await page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 90000 });
  if (step) await settled(page);
  return page;
}
const settled = (page) => page.waitForFunction(() => !window.__player.state().playing, null, { timeout: 20000 });
const later = (page, what, arg = null, ms = 20000) => page.waitForFunction(what, arg, { timeout: ms }).then(() => true, () => false);
const st = (page) => page.evaluate(() => window.__player.state());
const set = (page) => page.evaluate(() => window.__player.settings());
const css = (page, sel, what) => page.evaluate(([s, w]) => getComputedStyle(document.querySelector(s))[w], [sel, what]);
const pick = (page, name, value) => page.evaluate(([n, v]) => document.querySelector(`#settings input[name="set-${n}"][value="${v}"]`).click(), [name, String(value)]);
const seen = (page, sel) => page.locator(sel).isVisible();
/** Two pictures later: what was changed is on the screen. */
const drawn = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
/** The 3D picture as numbers: the colour of its corner, and how many of its points are like this one. */
const picture = (page, test = null) => page.evaluate(async (t) => {
  await new Promise((r) => requestAnimationFrame(() => { requestAnimationFrame(r); }));
  const p = window.__player, s = p.state();
  p.seek(s.step, s.t);                                   // drawn now: the canvas can be read in this moment
  const gl = document.querySelector('#gl'), cv = Object.assign(document.createElement('canvas'), { width: 320, height: Math.round(320 * gl.height / gl.width) }), c = cv.getContext('2d');
  c.drawImage(gl, 0, 0, cv.width, cv.height);
  const d = c.getImageData(0, 0, cv.width, cv.height).data, like = t ? new Function('r', 'g', 'b', 'return ' + t) : () => false;
  let n = 0;
  for (let k = 0; k < d.length; k += 4) if (like(d[k], d[k + 1], d[k + 2])) n++;
  return { corner: [d[0], d[1], d[2]], like: n, all: cv.toDataURL() };
}, test);
const near = (a, hex) => a.every((x, k) => Math.abs(x - parseInt(hex.slice(1 + 2 * k, 3 + 2 * k), 16)) <= 2);
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };

if (only.includes('look')) groups.push(async () => {
  const b = await start();
  let page = await open(b, { step: 5 });
  ok('without a choice: the light page, nothing remembered', (await set(page)).look.theme === 'light' && await page.evaluate(() => localStorage.getItem('manual.settings')) === null && near((await picture(page)).corner, '#eef0f2'));
  await page.click('#setBtn');
  ok('the wheel opens the settings in the place of the step, the picture and the buttons stay', await seen(page, '#settings') && !(await seen(page, '#panelScroll')) && await seen(page, '#next') && await seen(page, '#gl') && await page.evaluate(() => document.activeElement.id === 'setTitle' && document.querySelector('#setBtn').getAttribute('aria-expanded') === 'true'));
  ok('every control has a name', await page.evaluate(() => [...document.querySelectorAll('#settings input, #settings button')].every((i) => (i.getAttribute('aria-label') || (i.getAttribute('aria-labelledby') && document.getElementById(i.getAttribute('aria-labelledby')).textContent) || i.closest('label, button').textContent).trim())));
  ok('each group shows what counts now', await page.evaluate(() => [...document.querySelectorAll('#settings fieldset')].every((f) => f.querySelectorAll('input[type=radio]:checked').length === 1)));
  const before = await page.evaluate(() => document.querySelector('#parts img').src);
  await pick(page, 'theme', 'dark');
  const dark = await picture(page);
  ok('dark: page, 3D ground and the pictures of parts', await css(page, '#panel', 'backgroundColor') === 'rgb(31, 35, 40)' && near(dark.corner, L.GROUNDS.dark.ground) && await later(page, (x) => document.querySelector('#parts img').src !== x, before) && await page.evaluate(() => { window.__player.seek(window.__player.state().step, 1); return window.__player.coverage(); }) < 0.6 && await css(page, 'html', 'colorScheme') === 'dark');
  await shot(page, 'dark');
  await page.evaluate(() => document.querySelector('input[name="set-theme"][value="dark"]').focus());
  const was = (await st(page)).step;
  await page.keyboard.press('ArrowLeft');
  ok('the arrow keys choose in a group, they do not turn the step', (await set(page)).theme === 'light' && (await st(page)).step === was);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  ok('Escape closes the settings, the wheel has the focus', !(await seen(page, '#settings')) && await seen(page, '#panelScroll') && await page.evaluate(() => document.activeElement.id) === 'setBtn');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('s');
  const opened = await seen(page, '#settings');
  await page.evaluate(() => document.querySelector('input[name="set-theme"][value="dark"]').focus());
  await page.keyboard.press('s');
  ok('S opens and closes them, also from one of the choices', opened && !(await seen(page, '#settings')));
  await page.keyboard.press('m');
  await page.keyboard.press('s');
  ok('S does nothing under the open contents', !(await seen(page, '#settings')) && await seen(page, '#drawer'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('s');
  await pick(page, 'ground', 'light');
  ok('a light 3D picture on the dark page', near((await picture(page)).corner, '#eef0f2') && (await set(page)).look.theme === 'dark');
  await pick(page, 'ground', 'page');

  // colours
  await pick(page, 'buttons', '#37c6a5');
  ok('another colour for the buttons: black writing where white cannot be read', await css(page, '#next', 'backgroundColor') === 'rgb(55, 198, 165)' && await css(page, '#next', 'color') === 'rgb(0, 0, 0)');
  await pick(page, 'buttons', '#143952');
  ok('and white where it can', await css(page, '#next', 'backgroundColor') === 'rgb(20, 57, 82)' && await css(page, '#next', 'color') === 'rgb(255, 255, 255)');
  await page.evaluate(() => { const i = document.querySelector('#settings input[type="color"]'); i.value = '#a01234'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  ok('a colour of one\'s own', (await set(page)).buttons === '#a01234' && await css(page, '#next', 'backgroundColor') === 'rgb(160, 18, 52)' && await page.locator('#settings .own').innerText() === '#a01234' && await page.locator('input[name="set-buttons"]:checked').count() === 0);
  await page.evaluate(() => { window.__player.seek(4, 0.5); });
  const orange = 'r > 170 && g < 170 && b < 110 && r - b > 90', blue = 'b > 150 && r < 130 && b - r > 70';
  const o1 = await picture(page, orange), b1 = await picture(page, blue);
  await pick(page, 'parts', '#3d8bff');
  const o2 = await picture(page, orange), b2 = await picture(page, blue);
  ok('another colour for the new parts, their path lines and labels', o1.like > 200 && b1.like < o1.like / 20 && b2.like > o1.like * 0.6 && o2.like < o1.like / 20, `orange ${o1.like} -> ${o2.like}, blue ${b1.like} -> ${b2.like}`);
  const say = () => page.locator('#settings fieldset', { has: page.locator('input[name="set-parts"]') }).locator('.setSay').innerText();
  const quiet = await say();                             // no part of the example has one of the colours on offer: one of its own is given by hand
  await page.evaluate(() => { localStorage.setItem('manual.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('manual.settings')), parts: '#4f78a8' })); window.dispatchEvent(new StorageEvent('storage', { key: 'manual.settings' })); });
  const warned = await say();
  ok('a colour that parts of the model have anyway: the panel says so, and is silent about another one', /have this colour anyway/.test(warned) && quiet === '', `${quiet} | ${warned}`);
  await pick(page, 'parts', '#3d8bff');
  await page.keyboard.press('Escape');
  await page.click('#helpBtn');
  ok('the help names the colour they have', (await page.locator('#ccTips').innerText()).includes('Blue parts are new in this step.'));
  await page.keyboard.press('Escape');
  await page.click('#setBtn');
  await pick(page, 'parts', '#ff5fa8');                  // the model has blue parts of its own: they are what turns pale
  const pink = 'r > 170 && r - g > 80 && b - g > 30', at = (t) => page.evaluate((x) => { const r = window.__player.seek(6, x); return [r.pale, r.ghosts.length]; }, t);
  const solid = await at(1), s0 = (await picture(page, blue)).like, n0 = (await picture(page, pink)).like;
  await pick(page, 'old', 'pale');
  const pale = await at(1), s1 = (await picture(page, blue)).like, n1 = (await picture(page, pink)).like, first = await at(0);
  ok('what is there already can be pale; what is new and what is see-through stay as they are', solid[0] === 0 && pale[0] > 0 && pale[1] === solid[1] && s0 > 500 && s1 < s0 / 2 && n0 > 20 && n1 > n0 * 0.95, `${solid} -> ${pale}, blue ${s0} -> ${s1}, new ${n0} -> ${n1}`);
  ok('it turns pale while the camera arrives: what the step before brought is still as it was', first[0] < pale[0] && first[0] > 0, `${first} -> ${pale}`);

  await pick(page, 'parts', '#3d8bff');

  // remembered, and back
  const own = (await set(page)).own;
  await page.reload();
  await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 });
  ok('loaded again: the same settings', JSON.stringify((await set(page)).own) === JSON.stringify(own) && (await set(page)).look.theme === 'dark' && Object.keys(own).sort().join() === 'buttons,ground,old,parts,theme', JSON.stringify(own));
  await page.click('#setBtn');
  await page.click('#setReset');
  ok('back to normal', Object.keys((await set(page)).own).length === 0 && (await set(page)).look.theme === 'light' && await page.evaluate(() => localStorage.getItem('manual.settings')) === null && await css(page, '#next', 'backgroundColor') === 'rgb(242, 107, 29)');
  await page.click('#setReset');
  ok('and once more: the reader\'s own settings are there again', JSON.stringify((await set(page)).own) === JSON.stringify(own) && (await page.locator('#setReset').innerText()) === 'Back to normal');
  const two = await open(b, { ctx: page.context(), step: 2 });
  await page.evaluate(() => { window.__wrote = 0; const was = Storage.prototype.setItem; Storage.prototype.setItem = function (...a) { window.__wrote++; return was.apply(this, a); }; });
  await two.evaluate(() => localStorage.setItem('manual.settings', '{"theme":"light"}'));
  await page.waitForFunction(() => window.__player.settings().look.theme === 'light', null, { timeout: 5000 });
  ok('another window of the same browser follows', true);
  await page.waitForTimeout(200);
  ok('without writing anything itself', await page.evaluate(() => localStorage.getItem('manual.settings') === '{"theme":"light"}' && window.__wrote === 0));
  // the names and numbers in the picture grow with the text, where there is room
  const wide = (k) => page.evaluate((x) => { window.__player.go(x); return window.__player.seek(x, 1).labels.map((l) => l.w); }, k);
  const step = await page.evaluate(() => window.__player.steps().findIndex((s) => window.__player.seek(s.index, 1).labels.length));
  const w1 = await wide(step);
  if (!(await seen(page, '#settings'))) await page.click('#setBtn');
  await pick(page, 'text', 1.3);
  const w2 = await wide(step);
  await page.setViewportSize({ width: 420, height: 860 });
  await drawn(page); await drawn(page);
  const w3 = await wide(step);
  ok('labels in the picture grow with the text, but not in a narrow picture', step >= 0 && w1.length === w2.length && w2.every((w, k) => w > w1[k] * 1.1) && w3.join() === w1.join(), [w1, w2, w3].join(' | '));
  await page.context().close();

});

if (only.includes('look')) groups.push(async () => {
  const b = await start();
  let page;
  // no white flash: dark before the script of the page has come
  const c = await b.newContext({ viewport: { width: 900, height: 700 } });
  await c.addInitScript(() => localStorage.setItem('manual.settings', '{"theme":"dark","ground":"light"}'));
  page = await c.newPage();
  await page.route('**/player.js', () => {});
  await page.goto(`${url}/?steps=data/plain.json`, { waitUntil: 'commit' });
  const styled = () => page.waitForFunction(() => document.styleSheets.length && document.querySelector('#loading') && getComputedStyle(document.querySelector('#stage')).position === 'relative', null, { timeout: 20000 });
  await styled();
  ok('dark from the first moment, before the page\'s script is there', await css(page, '#panel', 'backgroundColor') === 'rgb(31, 35, 40)' && await css(page, '#stage', 'backgroundColor') === 'rgb(238, 240, 242)');
  await page.evaluate(() => { delete document.documentElement.dataset.ground; });
  ok('and where only the theme is known, the ground is as dark', await css(page, '#stage', 'backgroundColor') === 'rgb(35, 40, 46)');
  await c.close();
  // like my device
  page = await open(b, { step: 2, own: { theme: 'auto' }, ctx: { colorScheme: 'dark' } });
  const first = (await set(page)).look.theme;
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => window.__player.settings().look.theme === 'light', null, { timeout: 5000 });
  ok('like my device: dark with it, light with it', first === 'dark');
  await page.context().close();
});

if (only.includes('look')) groups.push(async () => {
  const b = await start();
  // pictures for PDF and video never depend on what a browser remembers
  let page = await open(b, { q: '&capture=1&ui=1', own: { theme: 'dark', parts: '#3d8bff', text: 1.3, old: 'pale' } });
  const c = await set(page);
  ok('a capture has no settings', c.look.theme === 'light' && c.parts === '#ff7a1a' && c.text === 1 && c.old === 'solid' && await page.evaluate(() => (document.documentElement.dataset.theme || 'light') === 'light' && window.__player.coverage() < 0.9));
  await page.context().close();
  write('dark.json', { ...plain, look: { theme: 'dark', parts: '#3d8bff', speed: 2, text: 1.3 } });
  page = await open(b, { steps: 'dark.json', q: '&capture=1&ui=1', own: { end: 'next' } });
  const d = await set(page);
  await page.keyboard.press('s');
  ok('nor has it the look of the manual: PDF and video are printed on white', d.look.theme === 'light' && d.parts === '#ff7a1a' && d.speed === 1 && d.text === 1 && !(await seen(page, '#setBtn')) && !(await seen(page, '#settings')) && await page.evaluate(() => localStorage.getItem('manual.settings')) === '{"end":"next"}');
  await page.context().close();
  // text size, on small screens
  for (const [name, size] of [['a phone', [360, 740]], ['a phone on its side', [740, 360]], ['a window', [1100, 700]]]) {
    page = await open(b, { step: 5, size });
    const small = parseFloat(await css(page, '#text', 'fontSize'));
    await page.click('#setBtn');
    await pick(page, 'text', 1.3);
    const wide = await page.evaluate(() => [...document.querySelectorAll('#nav button:not([hidden]), #settings label, #settings button, #bar button')].filter((x) => { const r = x.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1 || x.scrollWidth > x.clientWidth + 1); }).map((x) => x.id || x.textContent.trim()));
    const big = parseFloat(await css(page, '#text', 'fontSize')), box = await page.locator('#next').boundingBox();
    ok(`larger text on ${name}: everything fits`, Math.abs(big / small - 1.3) < 0.01 && wide.length === 0 && box.y + box.height <= size[1] + 1, `${small} -> ${big}, too wide: ${wide.join()}`);
    await shot(page, 'large-' + size[0]);
    const lost = await page.evaluate(() => {              // backwards through the settings with the keyboard: nothing hides under the heading
      const out = [], all = [...document.querySelectorAll('#settings input, #settings button')].reverse(), box = document.querySelector('#settings').getBoundingClientRect(), head = document.querySelector('#setHead').getBoundingClientRect();
      for (const x of all) { if (x.closest('#setHead')) continue; x.focus(); const r = (x.closest('label') || x).getBoundingClientRect(); if (r.top < head.bottom - r.height / 2 || r.bottom > box.bottom + r.height / 2) out.push(x.id || x.value); }
      return out;
    });
    ok(`and what has the focus is seen on ${name}`, lost.length === 0, lost.join());
    await page.context().close();
  }
  // storage switched off
  page = await open(b, { step: 3, init: () => { for (const k of ['getItem', 'setItem', 'removeItem']) Storage.prototype[k] = () => { throw new Error('no storage'); }; } });
  await page.click('#setBtn');
  await pick(page, 'theme', 'dark');
  ok('a browser that remembers nothing: the page works, and so do the settings, until it is closed', (await set(page)).look.theme === 'dark');
  await page.context().close();
});

if (only.includes('pace')) groups.push(async () => {
  const b = await start();
  const page = await open(b, { step: 2 });
  const time = (i) => page.evaluate(async (k) => {
    const t = performance.now();
    window.__player.go(k);
    await new Promise((r) => { const look = () => (window.__player.state().playing ? requestAnimationFrame(look) : r()); requestAnimationFrame(look); });
    return performance.now() - t;
  }, i);
  const should = await page.evaluate(() => window.__player.steps()[2].duration * 1000);
  await time(2);                                         // once before it counts: what is see-through is worked out then
  const one = await time(2);
  await page.click('#setBtn');
  await pick(page, 'speed', 2);
  ok('a new speed is shown at once: the step plays', (await st(page)).playing);
  const fast = await time(2);
  await pick(page, 'speed', 0.5);
  const slow = await time(2), slack = 0.25 * should;      // a picture or two late on a slow computer
  ok('twice as fast, half as fast', Math.abs(one - should) < slack && Math.abs(fast - should / 2) < slack && Math.abs(slow - should * 2) < slack, `${Math.round(should)}: ${Math.round(one)}, ${Math.round(fast)}, ${Math.round(slow)} ms`);
  const jump = await page.evaluate(async () => {
    window.__player.go(2);
    await new Promise((r) => setTimeout(r, 900));
    const next = () => new Promise((r) => requestAnimationFrame(() => r()));
    await next();
    const a = window.__player.state().t, w = performance.now();
    document.querySelector('input[name="set-speed"][value="2"]').click();
    await next(); await next();
    return window.__player.state().t - a - 2 * (performance.now() - w) / (window.__player.steps()[2].duration * 1000);      // more than the time that has passed
  });
  ok('another speed while a step plays: no jump', Math.abs(jump) < 0.06, String(jump));

  // again and again, with the reader's own view
  await page.evaluate(() => window.__player.go(2));
  await settled(page);
  await pick(page, 'end', 'again');
  const box = await page.locator('#gl').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + 80, { steps: 4 });
  await page.mouse.up();
  const mine = await page.evaluate(() => window.__player.view().pos);
  await page.evaluate(() => { window.__seen = 0; let was = false; const look = () => { const p = window.__player.state().playing; if (p && !was) window.__seen++; was = p; requestAnimationFrame(look); }; look(); });
  await page.waitForFunction(() => window.__seen >= 1, null, { timeout: 25000 });
  await drawn(page);
  const now = await page.evaluate(() => window.__player.view().pos), s1 = await st(page);
  ok('a step plays again by itself, seen from where the reader looks', s1.step === 2 && s1.userCam && mine.every((x, k) => Math.abs(x - now[k]) < 1e-6));

  await page.context().close();
});

if (only.includes('pace')) groups.push(async () => {
  const b = await start();
  // "Pause": everything stands still, and goes on from there
  const page = await open(b, { step: 3, own: { end: 'next' } });
  await page.evaluate(() => new Promise((done) => {      // all inside the page: on a busy computer a click from outside comes too late
    window.__player.go(3);
    const look = () => { if (window.__player.state().t > 0.2) { document.querySelector('#autoBtn').click(); done(); } else requestAnimationFrame(look); };
    look();
  }));
  const a = await st(page);
  await page.waitForTimeout(700);
  const c = await st(page);
  await page.click('#autoBtn');
  await drawn(page);
  const d = await st(page);
  ok('"Pause" stops the step where it is, "Go on" plays the rest of it', !a.playing && a.t > 0.1 && a.t < 1 && c.t === a.t && d.playing && d.t >= a.t && d.t < a.t + 0.4 && d.step === 3, JSON.stringify([a.t, c.t, d.t]));
  await page.evaluate(() => window.__player.go(3));
  // a step does not go away while somebody turns the picture, writes, or has the settings open
  await settled(page);
  const box = await page.locator('#gl').boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.click('#replay');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await settled(page);
  const till = Date.now() + 9000;
  for (let k = 0; Date.now() < till; k++) { await page.mouse.move(x + 60 * Math.sin(k / 6), y + 10); await page.waitForTimeout(100); }
  const turning = (await st(page)).step;
  await page.mouse.up();
  await page.waitForTimeout(1500);
  ok('it waits while the picture is being turned, and a while after', turning === 3 && (await st(page)).step === 3);
  await page.evaluate(() => window.__player.go(3));
  await settled(page);
  // a tap on a part shortly before the step would go: its name is read
  await page.waitForTimeout(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#next')).getPropertyValue('--wait'))) - 1500);
  const spot = await page.evaluate(() => { const r = document.querySelector('#gl').getBoundingClientRect(); for (let y = 0.3; y < 0.8; y += 0.03) for (let x = 0.3; x < 0.7; x += 0.03) if (window.__player.unitAt(r.width * x, r.height * y)) return [r.left + r.width * x, r.top + r.height * y]; return null; });
  await page.mouse.click(...spot);
  await page.waitForTimeout(5500);
  ok('and while the name of a part that was tapped is read', (await st(page)).step === 3 && await seen(page, '#pickInfo'), JSON.stringify(await st(page)));
  await page.evaluate(() => window.__player.go(3));
  await settled(page);
  await page.click('#setBtn');
  await page.waitForTimeout(6000);
  ok('and while the settings are open: they cover the text of the step', (await st(page)).step === 3 && (await set(page)).rest === 'next' && !(await page.evaluate(() => document.querySelector('#next').classList.contains('waits'))));
  await page.click('#setClose');
  ok('then its time begins', await page.evaluate(() => document.querySelector('#next').classList.contains('waits')) && await later(page, () => window.__player.state().step === 4));
  // paused, and the reader takes the next step by hand: while it plays the button stops it, whatever was paused before
  const word = () => page.locator('#autoBtn').innerText();
  await page.evaluate(() => { window.__player.go(2); const b = document.querySelector('#autoBtn'); b.click(); });
  const w0 = await word();
  await page.click('#next');
  const w1 = await word();
  await page.evaluate(() => document.querySelector('#autoBtn').click());
  const s1 = await st(page), w2 = await word();
  ok('"Next" while paused: the step plays, and the button says "Pause" and pauses', w0 === 'Go on' && w1 === 'Pause' && w2 === 'Go on' && !s1.playing && s1.step === 3, [w0, w1, w2, s1.step, s1.playing].join());
  // hidden: nothing plays, and nothing goes on; shown again it goes on where it was, also when another window chose another speed meanwhile
  const hide = (yes) => page.evaluate((x) => { Object.defineProperty(document, 'hidden', { value: x, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, yes);
  await page.evaluate(() => new Promise((done) => { window.__player.go(3); const look = () => { if (window.__player.state().t > 0.15) { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); done(); } else requestAnimationFrame(look); }; look(); }));
  const h0 = (await st(page)).t, other = await open(b, { ctx: page.context(), step: 2 });
  await other.click('#setBtn');
  await pick(other, 'speed', 0.5);
  await later(page, () => window.__player.settings().speed === 0.5);
  await page.waitForTimeout(1500);
  const h1 = (await st(page)).t;
  await hide(false);
  const h2 = (await st(page)).t;
  await page.waitForTimeout(300);
  const h3 = await st(page);
  ok('a hidden page stands still, and goes on where it was, at another speed too', h1 === h0 && h2 < h0 + 0.2 && h3.t > h1 && h3.t < h1 + 0.4 && h3.playing, [h0, h1, h2, h3.t].join());
  await settled(page);
  await hide(true);
  await pick(other, 'end', 'stop'); await pick(other, 'end', 'next');
  await page.waitForTimeout(2500);
  const h4 = (await st(page)).step;
  await hide(false);
  const from = Date.now(), gone = await later(page, () => window.__player.state().step === 4, null, 20000);
  ok('and what comes next comes after the time it takes to read the step, not after the time it was hidden as well', h4 === 3 && gone && Date.now() - from > 2000 && Date.now() - from < 14000, `${h4} ${gone} ${Date.now() - from} ms`);
  await page.context().close();
});

if (only.includes('pace')) groups.push(async () => {
  const b = await start();
  // pale parts: the step again must not flash. What is on the screen when it starts again is as pale as it was
  const page = await open(b, { step: 7, own: { old: 'pale' } });
  await page.evaluate(() => window.__player.go(6));
  await settled(page);
  const flash = await page.evaluate(() => new Promise((done) => {
    const p = window.__player, all = [];
    document.querySelector('#replay').click();
    const look = () => { all.push(p.state().pale); if (all.length < 12) requestAnimationFrame(look); else done(all); };
    requestAnimationFrame(look);
  }));
  const end = await page.evaluate(() => window.__player.seek(6, 1).pale), before = await page.evaluate(() => window.__player.seek(5, 1).pale);
  ok('"Replay" does not flash: what is pale stays pale', end > 0 && flash.slice(1).every((n) => n >= Math.min(end, flash[1]) && n >= end * 0.9), `${flash.join()} of ${end}, the step before ${before}`);
  await page.context().close();
});

if (only.includes('pace')) groups.push(async () => {
  const b = await start();
  const page = await open(b, { step: 3 });
  await page.click('#setBtn');
  await pick(page, 'end', 'next');
  await page.click('#setBtn');
  ok('going on by itself has a button to pause it', await seen(page, '#autoBtn') && (await page.locator('#autoBtn').innerText()) === 'Pause');
  await settled(page);
  await page.click('#autoBtn');
  ok('paused: nothing is waiting', (await set(page)).held && (await set(page)).rest === null && (await page.locator('#autoBtn').innerText()) === 'Go on');
  await page.click('#autoBtn');
  await page.waitForFunction(() => window.__player.state().step === 3 && window.__player.settings().rest === 'next', null, { timeout: 20000 });
  await page.click('#menuBtn');
  const hold = await page.evaluate(async () => { await new Promise((r) => setTimeout(r, 100)); return window.__player.state().step; });
  await page.evaluate(() => { document.querySelector('#toc').scrollTop = 0; });
  await page.waitForTimeout(6500);
  ok('it waits while the contents are open', hold === 3 && (await st(page)).step === 3);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__player.state().step === 4, null, { timeout: 20000 });
  ok('and goes on afterwards', true);
  await page.click('#setBtn');
  await pick(page, 'end', 'stop');
  ok('stop: no button, nothing waiting', !(await seen(page, '#autoBtn')) && (await set(page)).rest === null);
  await page.evaluate(() => window.__player.go(window.__player.steps().length - 1));
  await settled(page);
  await pick(page, 'end', 'next');
  await page.click('#setBtn');
  ok('the last step is the end', (await set(page)).rest === null && !(await seen(page, '#autoBtn')));
  await page.evaluate(() => { window.__player.go(window.__player.steps().length - 1); document.querySelector('#autoBtn').focus(); });
  const had = await page.evaluate(() => document.activeElement.id);
  await settled(page);
  await drawn(page);
  ok('a button that goes away hands the keyboard to one that stays', had === 'autoBtn' && await page.evaluate(() => document.activeElement.id) === 'replay' && !(await seen(page, '#autoBtn')), had);
  await page.context().close();
});

if (only.includes('pace')) groups.push(async () => {
  const b = await start();
  // the opening card of a chapter stays: there somebody fetches the parts. The steps go on by themselves from there
  const last = plain.steps.findIndex((s, i) => i && s.chapter !== plain.steps[i - 1].chapter);      // steps from 0: the first one of the second chapter
  const p2 = await open(b, { step: last, own: { end: 'next', speed: 2 } });
  await p2.waitForFunction(() => window.__player.state().card !== null, null, { timeout: 25000 });
  await p2.waitForTimeout(8000);
  const card = await st(p2);
  ok('a new chapter opens with its card and waits for the reader', card.card !== null && card.step === last && card.t === 0 && !card.playing && (await set(p2)).rest === null, JSON.stringify(card));
  await p2.click('#ccGo');
  ok('from there the steps go on again', await later(p2, (n) => window.__player.state().step === n + 1, last));
  await p2.context().close();
  // reduced motion: nothing moves by itself, the steps still go on
  const p3 = await open(b, { step: 2, own: { end: 'again' }, ctx: { reducedMotion: 'reduce' } });
  ok('reduced motion: nothing plays again by itself', (await st(p3)).t === 1 && await p3.evaluate(async () => { const till = performance.now() + 7000; let moved = false; while (performance.now() < till) { await new Promise((r) => requestAnimationFrame(r)); moved = moved || window.__player.state().playing || window.__player.state().t < 1; } return moved; }) === false);
  await p3.click('#setBtn');
  ok('and the settings say why', (await p3.locator('#settings').innerText()).match(/asks for less movement/g).length === 2);
  await p3.context().close();
});

if (only.includes('bench')) groups.push(async () => {
  const b = await start();
  /** A screen lock that writes down what it is asked. */
  const fake = (o) => {
    window.__lock = [];
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async (what) => { if (o.refuse && !window.__allow) throw new DOMException('no', 'NotAllowedError'); window.__lock.push('on ' + what); return window.__held = { released: false, async release() { this.released = true; window.__lock.push('off'); } }; } } });
  };
  let page = await open(b, { step: 2, init: fake, arg: {} });
  await page.click('#setBtn');
  await page.click('#set-awake');
  await page.waitForFunction(() => window.__lock.length === 1);
  await page.click('#set-awake');
  ok('the screen stays on until it is switched off', JSON.stringify(await page.evaluate(() => window.__lock)) === '["on screen","off"]');
  await page.click('#set-awake');
  await page.waitForFunction(() => window.__lock.length === 3);
  await page.evaluate(() => { window.__held.released = true; });      // the battery is low: the system takes it away
  await page.click('#replay');
  ok('taken away by the system: asked for again with the next touch', await later(page, () => window.__lock.length === 4, null, 3000));
  // another window in front, and back
  const hide = (yes) => page.evaluate((x) => { Object.defineProperty(document, 'hidden', { value: x, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, yes);
  await page.evaluate(() => { window.__player.go(2); });
  await page.evaluate(() => { window.__held.released = true; });
  await hide(true);
  await hide(false);
  ok('hidden and shown again: the screen lock is asked for', await later(page, () => window.__lock.length === 5, null, 3000));
  await page.context().close();
  page = await open(b, { step: 2, init: fake, arg: { refuse: true } });
  await page.click('#setBtn');
  await page.click('#set-awake');
  await page.waitForFunction(() => /did not allow/.test(document.querySelector('#set-say-awake').textContent), null, { timeout: 5000 });
  ok('a screen lock that is refused says so', true);
  await page.click('#set-awake');
  ok('and no longer when it is switched off', /up to an hour/.test(await page.locator('#set-say-awake').innerText()));
  await page.click('#set-awake');
  await page.waitForFunction(() => /did not allow/.test(document.querySelector('#set-say-awake').textContent), null, { timeout: 5000 });
  await page.evaluate(() => { window.__allow = true; });
  await page.click('#replay');
  ok('and no longer once it was given', await later(page, () => /up to an hour/.test(document.querySelector('#set-say-awake').textContent), null, 3000));
  await page.context().close();
  // an hour without a touch, and a page that shows this one in a frame and does not allow it
  page = await open(b, { step: 2, init: (x) => { const every = window.setInterval; window.setInterval = (f, ms, ...a) => every(f, ms === 60000 ? 100 : ms, ...a); const now = Date.now; window.__skip = 0; Date.now = () => now() + window.__skip; window.__lock = []; Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { window.__lock.push('on'); return { released: false, async release() { this.released = true; window.__lock.push('off'); } }; } } }); if (x.rules) Object.defineProperty(document, 'permissionsPolicy', { value: { features: () => ['screen-wake-lock'], allowsFeature: () => false } }); }, own: { awake: true }, arg: {} });
  await later(page, () => window.__lock.length === 1, null, 3000);
  await page.evaluate(() => { window.__skip = 59 * 60000; });
  await page.waitForTimeout(400);
  const l1 = await page.evaluate(() => window.__lock.join());
  await page.evaluate(() => { window.__skip = 61 * 60000; });
  ok('an hour after the last touch the screen may go dark, not before', l1 === 'on' && await later(page, () => window.__lock.join() === 'on,off', null, 3000), l1);
  await page.context().close();
  page = await open(b, { step: 2, init: () => { Object.defineProperty(document, 'permissionsPolicy', { value: { features: () => ['screen-wake-lock'], allowsFeature: () => false } }); } });
  await page.click('#setBtn');
  await page.locator('#set-awake').focus();
  await page.keyboard.press(' ');
  ok('a page around this one that does not allow it: the switch says so, also to the keyboard, and stays off', await page.locator('#set-awake').getAttribute('aria-disabled') === 'true' && !(await page.locator('#set-awake').isChecked()) && !(await set(page)).awake && /web site around this page/.test(await page.locator('#set-say-awake').innerText()));
  await page.context().close();
});

if (only.includes('bench')) groups.push(async () => {
  const b = await start();
  // where a reader stopped, and what they have laid out
  const page = await open(b, { steps: 'named.json' });
  ok('the first visit: nothing to go on with', await seen(page, '#ccBox') && !(await seen(page, '#ccOnBox')) && !(await seen(page, '#ccOn')) && (await page.locator('#ccHave').innerText()).trim() === 'Tick what you have on the bench.');
  const y0 = (await page.locator('#ccParts li').nth(1).boundingBox()).y;
  await page.locator('#ccParts li').nth(1).click();
  await page.locator('#ccParts li input').nth(0).focus();
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press(' ');
  const n = await page.locator('#ccParts li').count();
  ok('parts are ticked by a click and by the keyboard', (await page.locator('#ccHaveText').innerText()) === `You have 2 of ${n}.` && await page.locator('#ccParts li.have').count() === 2);
  ok('and the list stays where it is', Math.abs((await page.locator('#ccParts li').nth(1).boundingBox()).y - y0) < 1);
  await page.click('#ccGo');
  if ((await st(page)).card !== null) await page.click('#ccGo');
  await page.evaluate(() => window.__player.go(5));
  await page.goto(`${url}/?steps=data/named.json&again=1`);
  await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 });
  ok('the next visit: the ticks are there, and the big button leads to the step', await page.locator('#ccParts li.have').count() === 2 && (await page.locator('#ccWas').innerText()) === `Step 6: ${plain.steps[5].title}` && (await page.locator('#ccGo').innerText()) === 'Go on at step 6' && await page.evaluate(() => document.activeElement.id) === 'ccGo');
  ok('the page beside it is at that step too: "Next" and "Replay" mean the same', (await st(page)).step === 5 && (await page.locator('#title').innerText()) === plain.steps[5].title && !/#/.test(page.url()));
  await shot(page, 'cover-again');
  await page.click('#menuBtn');
  await page.locator('#toc button').first().click();         // "All parts and tools"
  const over = await page.locator('#ccGo').innerText();
  await page.keyboard.press('Escape');
  ok('a look into the contents does not lose the offer', over === 'Back' && (await page.locator('#ccGo').innerText()) === 'Go on at step 6', over);
  await page.click('#ccHaveNone');
  const none = await page.locator('#ccParts li.have').count(), kept = await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('manual.parts')));
  await page.click('#ccHaveNone');
  ok('all ticks away with one click, and back with another', none === 0 && !kept && await page.locator('#ccParts li.have').count() === 2 && (await page.locator('#ccHaveNone').innerText()) === 'Clear all ticks');
  ok('a tick says how many of the part it takes', /^\d+ \u00d7 .+, I have it$/.test(await page.locator('#ccParts li input').nth(0).getAttribute('aria-label')));
  await page.locator('#ccParts li input').nth(1).focus();
  await page.keyboard.press('s');
  const letters = await seen(page, '#settings');
  await page.keyboard.press('s');
  ok('letters mean the same with a tick box in focus', letters && !(await seen(page, '#settings')));
  await page.keyboard.press('Enter');
  if ((await st(page)).card !== null) await page.click('#ccGo');
  ok('and one click leads there', (await st(page)).step === 5 && (await st(page)).card === null);
  // "Start from the beginning", and a look at the first steps: the place is not lost at once
  const again = async (n) => { await page.goto(`${url}/?steps=data/named.json&again=${n}`); await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 }); };
  await again('a');
  await page.click('#ccOn');
  if ((await st(page)).card !== null) await page.click('#ccGo');
  await page.keyboard.press('ArrowRight');
  await page.click('#homeBtn');
  ok('the house leads to the beginning, and offers the way back', (await page.locator('#ccGo').innerText()) === 'Start' && (await page.locator('#ccOn').innerText()) === 'Go on at step 6');
  await again('b');
  ok('a look at the first steps does not wipe out the place', (await page.locator('#ccGo').innerText()) === 'Go on at step 6' && plain.steps.length > 9);
  await page.click('#ccGo');
  for (const k of [9, 10, 11]) await page.evaluate((x) => window.__player.go(x), k);
  await again('c');
  ok('three steps somewhere else do', (await page.locator('#ccGo').innerText()) === 'Go on at step 12');
  // whoever stopped at the card of a chapter gets that card again: it says what to fetch
  const second = plain.steps.findIndex((s, i) => i && s.chapter !== plain.steps[i - 1].chapter);
  for (const k of [second + 1, second - 1, second]) await page.evaluate((x) => window.__player.go(x), k);
  await again('c2');
  const lead = await page.locator('#ccGo').innerText();
  await page.click('#ccGo');
  ok('the first step of a chapter waits for its card, also from the cover', lead === `Go on at step ${second + 1}` && (await st(page)).card !== null && (await st(page)).step === second && (await page.locator('#ccGo').innerText()) === 'Start this chapter', lead);
  // on a small phone both ways are seen without scrolling, and the buttons over the picture do not lie on each other
  await page.setViewportSize({ width: 360, height: 640 });
  await again('c3');
  const whole = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(), box = document.querySelector('#chapterCard').getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.bottom - 3); return r.height > 30 && r.top >= box.top && r.bottom <= box.bottom && top === document.querySelector(s); }, sel);
  const both = await whole('#ccGo') && await whole('#ccOn');
  ok('a small phone: both ways of the cover are whole', both);
  await page.setViewportSize({ width: 1300, height: 860 });
  // another manual on the same address
  await again('d');                                      // it has read the file before the file is written again
  write('named.json', { ...named, title: 'Another one' });
  await again('e');
  ok('another manual on the same address has a place and ticks of its own', (await page.locator('#ccGo').innerText()) === 'Start' && await page.locator('#ccParts li.have').count() === 0);
  write('named.json', named);
  await again('f');
  await page.click('#ccGo');
  await page.evaluate((n) => { for (const k of [4, 3, 2, 1]) window.__player.go(n - k); }, plain.steps.length);
  await page.goto(`${url}/?steps=data/named.json&again=2`);
  await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 });
  ok('the last step was reached: nothing to go on with', !(await seen(page, '#ccOnBox')));
  await page.context().close();
});

if (only.includes('manual')) groups.push(async () => {
  const b = await start();
  // the look of the manual, for whoever has not chosen another one
  write('looks.json', { ...named, logo: { ...named.logo, dark: 'pictures/white.svg' }, look: { theme: 'dark', buttons: '#37c6a5', speed: 1.5 } });
  let page = await open(b, { steps: 'looks.json' });
  const s = await set(page);
  ok('a manual with a look of its own: every reader sees it', s.look.theme === 'dark' && s.buttons === '#37c6a5' && s.speed === 1.5 && Object.keys(s.own).length === 0 && (await page.locator('#ccLogo').getAttribute('src')).endsWith('white.svg'));
  await page.click('#setBtn');
  await pick(page, 'theme', 'light');
  ok('and can choose another one', (await set(page)).look.theme === 'light' && JSON.stringify((await set(page)).own) === '{"theme":"light"}' && (await page.locator('#ccLogo').getAttribute('src')).endsWith('logo.svg'));
  await pick(page, 'theme', 'dark');
  ok('a choice stays a choice, also where this manual says the same', JSON.stringify((await set(page)).own) === '{"theme":"dark"}');
  // two manuals with different looks on one address, one after the other and side by side
  const other = await open(b, { ctx: page.context(), steps: 'named.json' });
  const seen2 = (await set(other)).look.theme;
  await other.click('#setBtn');
  await pick(other, 'text', 1.15);
  await pick(other, 'theme', 'light');
  await later(page, () => window.__player.settings().look.theme === 'light', null, 5000);
  await page.waitForTimeout(400);
  ok('two manuals on one address leave each other\'s settings alone', seen2 === 'dark' && (await set(other)).look.theme === 'light' && (await set(page)).look.theme === 'light' && JSON.stringify((await set(page)).own) === '{"theme":"light","text":1.15}' && JSON.stringify((await set(other)).own) === '{"theme":"light","text":1.15}');
  await page.context().close();
  page = await open(b, { steps: 'named.json', own: { theme: 'dark' } });
  ok('a black logo stands on a light plate on the dark page', await css(page, '#ccLogo', 'backgroundColor') === 'rgb(245, 245, 245)');
  await page.context().close();

  // review mode: the owner gives the look to all readers
  write('review.json', named);
  page = await open(b, { steps: 'review.json', q: '&review=1&auto=0', step: 3 });
  await page.click('#setBtn');
  ok('review: nothing chosen, nothing to hand on', await page.locator('#setAll').getAttribute('aria-disabled') === 'true');
  await pick(page, 'theme', 'dark');
  await pick(page, 'parts', '#3d8bff');
  await pick(page, 'end', 'again');
  await page.click('#setAll');
  const doc = () => page.evaluate(() => JSON.parse(window.__player.text()));
  const o = await set(page);
  ok('"for every reader" writes it into the steps file, without the habits of the owner', JSON.stringify((await doc()).look) === '{"theme":"dark","parts":"#3d8bff"}' && JSON.stringify(o.own) === '{"theme":"dark","parts":"#3d8bff","end":"again"}' && await page.locator('#setAll').getAttribute('aria-disabled') === 'true' && o.look.theme === 'dark' && (await st(page)).changed);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  ok('undo takes it back, and the owner still sees what they chose', !('look' in await doc()) && (await set(page)).look.theme === 'dark' && await page.locator('#setAll').getAttribute('aria-disabled') === null);
  await page.keyboard.press('Control+y');
  await page.click('#rvSave');
  await page.waitForFunction(() => !window.__player.state().changed, null, { timeout: 10000 });
  ok('redo and save: it is in the file', JSON.stringify(JSON.parse(fs.readFileSync(at('review.json'), 'utf8')).look) === '{"theme":"dark","parts":"#3d8bff"}');
  await page.context().close();

  // the review: a step never goes away by itself, and what is wanted in the panel is seen
  write('type.json', { ...named, questions: 'review/questions.json' });
  page = await open(b, { steps: 'type.json', q: '&review=1&auto=0', step: 3, own: { end: 'next', speed: 2 } });
  await page.locator('#rvTitle').focus();
  await page.keyboard.type(' mine');
  await page.waitForTimeout(8000);
  ok('review: the step stays, also with "Go on"', (await st(page)).step === 2 && !(await seen(page, '#autoBtn')) && (await set(page)).rest === null);
  await page.click('#setBtn');
  ok('and the settings say why', /in the review every step waits/.test(await page.locator('#settings').innerText()));
  await page.click('#qBtn', { timeout: 5000 });
  const asked = await seen(page, '#qView'), shut = !(await seen(page, '#settings'));
  await page.click('#setBtn');
  ok('the settings and the questions do not lie on each other', asked && shut && !(await seen(page, '#qView')) && await seen(page, '#settings'));
  await page.context().close();

  // a web server that allows no HTML text in scripts
  page = await b.newPage();
  await page.route((u) => u.pathname === '/', async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, headers: { ...a.headers(), 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; img-src 'self' data: blob:; require-trusted-types-for 'script'" } }); });
  await page.goto(`${url}/?steps=data/plain.json`);
  ok('the page opens where scripts may not write HTML', await later(page, () => window.__player && window.__player.ready, null, 60000));
  await page.close();

  // the edition for readers
  const out = path.join(scratch, 'web'), made = makeWeb({ data: at(), steps: 'looks.json', out });
  const steps = JSON.parse(fs.readFileSync(path.join(out, 'data', 'steps.json'), 'utf8')), html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  ok('the edition for readers carries the look and both logos', JSON.stringify(steps.look) === '{"theme":"dark","buttons":"#37c6a5","speed":1.5}' && steps.logo.dark === 'pictures/logo-dark.svg' && fs.existsSync(path.join(out, 'data', 'pictures', 'logo-dark.svg')) && html.includes('<html lang="en" data-edition="reader" data-theme="dark">'), JSON.stringify(made.notes));
  ok('made again over itself, also without the dark logo', (() => { makeWeb({ data: at(), steps: 'looks.json', out }); makeWeb({ data: at(), steps: 'named.json', out }); return !fs.existsSync(path.join(out, 'data', 'pictures', 'logo-dark.svg')) && fs.readFileSync(path.join(out, 'index.html'), 'utf8').includes('<html lang="en" data-edition="reader">'); })());
  write('ground.json', { ...named, look: { ground: 'dark' } });
  makeWeb({ data: at(), steps: 'ground.json', out: path.join(scratch, 'web3') });
  ok('a dark 3D picture alone is known before the script comes, too', fs.readFileSync(path.join(scratch, 'web3', 'index.html'), 'utf8').includes('data-ground="dark"'));
  write('wrong.json', { ...named, look: { theme: 'black', text: 1.3 } });
  const wrong = makeWeb({ data: at(), steps: 'wrong.json', out: path.join(scratch, 'web2') });
  ok('a wrong look is left out and said', wrong.notes.some((x) => /"black" is no value for "theme".*left out/.test(x)) && JSON.stringify(JSON.parse(fs.readFileSync(path.join(scratch, 'web2', 'data', 'steps.json'), 'utf8')).look) === '{"text":1.3}');
});

const results = [], line = [...groups];                  // four at a time: more of them measure how busy the computer is
await Promise.all([0, 1, 2, 3].map(async () => { while (line.length) { const [r] = await Promise.allSettled([line.shift()()]); results.push(r); } }));
for (const r of results) if (r.status === 'rejected') ok('a group of checks ran to its end', false, String(r.reason && r.reason.stack || r.reason).slice(0, 700));
if (groups.length) ok('no errors in the browser', errors.length === 0, errors.slice(0, 4).join(' | '));
await Promise.all(browsers.map((b) => b.close()));
server.close();
console.log(`${count - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
