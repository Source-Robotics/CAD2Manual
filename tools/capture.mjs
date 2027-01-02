// Render steps of the assembly manual player to PNG, headless.
//
//   node tools/capture.mjs --data <dir> [options]
//     --data <dir>       data folder with model/ and the steps file      (required)
//     --steps <file>     steps file inside the data folder               (default steps.json)
//     --only <list>      which steps: ids, numbers from 1, ranges        e.g. "base-020,5,8-12"   (default: all)
//     --chapter <id>     only the steps of one chapter
//     --t <list>         times inside the step, 0..1, or start|mid|end   (default "start,end")
//                          0      the camera is still at the previous step's view
//                          start  the camera has arrived, the parts wait at their start offset, trails drawn
//                          mid    half way through the motion
//                          end    1: everything seated, this step's parts in the accent colour
//     --view <x,y,z>     look from this direction (CAD axes, from the parts to the camera) instead of the steps' own
//                        views, to try a view before a rule or "Use this view" stores it; what is framed stays
//     --pictures <kind>  shaded, or line: black lines on white with the new parts light grey, for paper. The names of
//                        the files then end in -line                     (default shaded)
//     --lang <code>      the texts in another of the "languages" of the steps file, "de": the labels in the picture, and with
//                        --ui the page. The names of the files then end in -de, before -line      (default: as it is written)
//     --size <WxH>       picture size in pixels                          (default 1600x1000)
//     --ss <n>           supersampling per axis, 1..4                    (default 2)
//     --out <dir>        output folder                                   (default <data>/captures)
//     --sheet            also write contact sheets: many steps tiled into one labelled image
//     --sheet-only       write only contact sheets
//     --tile <WxH>       size of one tile on a sheet                     (default 480x360)
//     --cols <n>         tiles per row                                   (default 5)
//     --per-sheet <n>    tiles per sheet                                 (default 20)
//     --ui               capture the whole page (panel, buttons) instead of the bare picture
//     --mobile           with --ui: emulate a phone (touch, device pixel ratio 3)
//     --review           with --ui: review mode
//     --verify           render one chosen step twice (mid motion) with another step in between; the bytes must match
//     --strict           fail on warnings about the steps file too (unplaced units and the like)
//     --headed           show the browser window
//
// A step's stored camera (camera.dir, camera.zoom, camera.target, as "Use this view" writes them) is framed here exactly as
// in the player: the pictures come from the player itself. Without --review the page is the reader view, which shows the
// "proposed" marker and the serious doubts of steps that are not approved.
//
// Fails (exit code 1) on any console error, page error, failed request, error in the steps file,
// software rendering is only warned about. Every picture is checked not to be empty.
// Files: <out>/<number>_<step id>_<time>.png, <out>/sheet_<n>.png, <out>/capture.json (what was done). With --pictures line
// "-line" stands before .png, and with --lang the code of the language before that.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { launch } from './browser.mjs';
import { manualIn } from './language.mjs';


// ------------------------------------------------------------------ options
const argv = process.argv.slice(2);
const has = (n) => argv.includes('--' + n);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; };
const wh = (s, name) => { const m = /^(\d+)x(\d+)$/i.exec(s); if (!m) die(`--${name} wants WxH, got "${s}"`); return { width: +m[1], height: +m[2] }; };
function die(msg) { console.error('capture: ' + msg); process.exit(1); }

if (has('help') || has('h')) { const top = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/); console.log(top.slice(0, top.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }
{ // an option this tool does not know stops it: left unsaid, "--step 5" would draw every step
  const VALUE = ['data', 'steps', 'only', 'chapter', 't', 'view', 'pictures', 'size', 'ss', 'out', 'tile', 'cols', 'per-sheet', 'lang'], FLAG = ['sheet', 'sheet-only', 'ui', 'mobile', 'review', 'verify', 'strict', 'headed'];
  for (let i = 0; i < argv.length; i++) {
    const n = argv[i].startsWith('--') ? argv[i].slice(2) : null, key = n?.split('=')[0];
    if (n !== null && VALUE.includes(n)) i++;
    else if (n?.includes('=') && VALUE.includes(key)) die(`write --${key} and its value with a space between them, not with "="`);
    else if (n === null || !FLAG.includes(n)) die(`"${argv[i]}" is not an option of this tool (${key === 'step' ? 'one step is --only <number>; ' : ''}--help lists them all)`);
  }
}
if (!opt('data', null) || opt('data', '').startsWith('--')) die('say which manual: --data <work folder with model/ and steps.json>, for example --data work/turntable --out <folder for the pictures>');
const data = path.resolve(opt('data', ''));
if (!fs.existsSync(data) || !fs.statSync(data).isDirectory()) die(`the data folder ${data} does not exist`);
const stepsFile = opt('steps', 'steps.json');
const outDir = path.resolve(opt('out', path.join(data, 'captures')));
const size = wh(opt('size', '1600x1000'), 'size');
const tile = wh(opt('tile', '480x360'), 'tile');
const view = opt('view', null) === null ? null : opt('view', '').split(',').map((x) => (x.trim() === '' ? NaN : Number(x)));
if (view && !(view.length === 3 && view.every(Number.isFinite) && Math.hypot(...view) > 1e-6)) die(`--view wants a direction in CAD axes, for example 1,-1,0.6, got "${opt('view', '')}"`);
const kind = opt('pictures', 'shaded');
if (!['shaded', 'line'].includes(kind)) die(`--pictures is shaded or line, got "${kind}"`);
const ss = Math.min(4, Math.max(1, parseFloat(opt('ss', '2')) || 2));
const cols = Math.max(1, parseInt(opt('cols', '5'), 10));
const perSheet = Math.max(1, parseInt(opt('per-sheet', '20'), 10));
const sheetOnly = has('sheet-only');
const wantSheet = has('sheet') || sheetOnly;
const ui = has('ui');
const times = opt('t', sheetOnly ? 'start' : 'start,end').split(',').map((s) => s.trim()).filter(Boolean);
for (const t of times) if (!['start', 'mid', 'end'].includes(t) && !(parseFloat(t) >= 0 && parseFloat(t) <= 1)) die(`--t: "${t}" is not start, mid, end or a number from 0 to 1`);
if (!fs.existsSync(path.join(data, stepsFile))) die(`no steps file ${path.join(data, stepsFile)}`);
let spoken = { query: '', suffix: '', notes: [] };
if (has('lang')) try { spoken = manualIn(JSON.parse(fs.readFileSync(path.join(data, stepsFile), 'utf8')), path.join(data, stepsFile), opt('lang', '')); } catch (e) { die(e.message); }
const ending = spoken.suffix + (kind === 'line' ? '-line' : '');

// ------------------------------------------------------------------ the player must be built and current
{
  const why = buildPlayer((m) => console.error('capture: ' + m));
  if (why) die(why);
}

// ------------------------------------------------------------------ helpers
const sha = (b) => crypto.createHash('sha1').update(b).digest('hex').slice(0, 12);
const safe = (s) => String(s).replace(/[^\w.-]+/g, '_');

function chooseSteps(all) {
  let list = all;
  const chapter = opt('chapter', null);
  if (chapter) { list = list.filter((s) => s.chapter === chapter); if (!list.length) throw new Error(`no steps in chapter "${chapter}"`); }
  const only = opt('only', null);
  if (!only) return list;
  const picked = new Set();
  for (const tok of only.split(',').map((s) => s.trim()).filter(Boolean)) {
    const byId = all.find((s) => s.id === tok);
    const range = /^(\d+)(?:-(\d+))?$/.exec(tok);
    if (byId) picked.add(byId.index);
    else if (range) { const a = +range[1], b = +(range[2] || range[1]); for (let k = a; k <= b; k++) { if (k < 1 || k > all.length) throw new Error(`--only: there is no step ${k} (1..${all.length})`); picked.add(k - 1); } }
    else throw new Error(`--only: no step "${tok}"`);
  }
  return list.filter((s) => picked.has(s.index));
}

const timeOf = (s, t) => (t === 'start' ? s.camEnd : t === 'mid' ? (s.camEnd + s.moveEnd) / 2 : t === 'end' ? 1 : parseFloat(t));

// ------------------------------------------------------------------ run
const t0 = Date.now();
const browser = await launch(die, { headless: !has('headed') });
const { server, url } = await listen(createServer({ data, readOnly: true }));
const errors = [];
const report = { steps: stepsFile, data, out: outDir, pictures: kind, size, ss, times, files: [], sheets: [], problems: [], warnings: [...spoken.notes] };
let failed = null;

async function openPage(viewport, query, context = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, ...context });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('page error: ' + (e.stack || e)));
  page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()} ${r.failure() ? r.failure().errorText : ''}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
  if (view) await page.route((u) => u.pathname === `/data/${stepsFile}`, async (route) => {       // the page gets the steps with this view; the file stays as it is
    const answer = await route.fetch(), doc = await answer.json();
    for (const s of doc.steps) { const { fit = null } = s.camera || {}; s.camera = { dir: view, fit }; }
    await route.fulfill({ response: answer, body: JSON.stringify(doc) });
  });
  await page.goto(`${url}/?steps=data/${encodeURIComponent(stepsFile)}&${query}`);
  await page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 120000 });
  const err = await page.evaluate(() => window.__player.error);
  if (err) throw new Error('the player did not start: ' + err);
  return { ctx, page };
}

function check() {
  if (errors.length) throw new Error('the page reported errors:\n  ' + errors.join('\n  '));
}

// Draw step i at time t and return the picture. seek() renders synchronously; two animation frames later the
// compositor has shown that frame too, which matters for --ui where the page around the canvas is captured.
async function shot(page, s, tName, whole) {
  const t = timeOf(s, tName);
  const r = await page.evaluate(async ([i, tt]) => {
    const res = window.__player.seek(i, tt);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return { ...res, coverage: window.__player.coverage() };
  }, [s.index, t]);
  check();
  // nothing visible is a legitimate picture (a part that fades in on an empty bench, before it starts); units visible but nothing drawn is not
  if (r.visible > 0 && !(r.coverage > 0.0005)) throw new Error(`step ${s.id} at ${tName}: ${r.visible} units are visible but the picture is empty (coverage ${r.coverage})`);
  let png;
  if (whole) png = await page.screenshot({ type: 'png' });
  else {
    // the canvas itself: exactly the frame that was rendered, independent of the compositor
    const b64 = await page.evaluate(() => document.querySelector('#gl').toDataURL('image/png').split(',')[1]);
    png = Buffer.from(b64, 'base64');
  }
  return { png, t, ...r };
}

async function waitCanvas(page, vp) {
  await page.waitForFunction(([w, h]) => { const c = window.__player.info().canvas; return c[0] === w && c[1] === h; }, [vp.width, vp.height], { timeout: 15000 });
}

try {
  fs.mkdirSync(outDir, { recursive: true });
  const query = (ui ? `capture=1&ui=1&ss=${ss}${has('review') ? '&review=1' : ''}` : `capture=1&ss=${ss}`) + (kind === 'line' ? '&pictures=line' : '') + spoken.query;
  const mobile = ui && has('mobile') ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {};
  const { page } = await openPage(sheetOnly ? tile : size, query, mobile);
  const info = await page.evaluate(() => window.__player.info());
  const all = await page.evaluate(() => window.__player.steps());
  const problems = await page.evaluate(() => window.__player.problems());
  report.info = info;
  report.problems = problems;
  if (/swiftshader|software|llvmpipe|basic render/i.test(info.gpu)) report.warnings.push('WebGL is running in software: ' + info.gpu);
  const bad = problems.filter((p) => p.level === 'error' || has('strict'));
  // errors of the steps file were also logged by the page as console errors; say it in our own words first
  if (bad.length) throw new Error('the steps file has problems:\n  ' + bad.map((p) => (p.step ? p.step + ': ' : '') + p.text).join('\n  '));
  check();
  const chosen = chooseSteps(all);
  const pad = String(all.length).length < 3 ? 3 : String(all.length).length;
  const num = (s) => String(s.index + 1).padStart(pad, '0');

  if (has('verify')) {
    // half way through the motion of a step that moves something: parts in flight, path lines, possibly a fade
    const a = chosen.find((s) => s.units > 0) || chosen[0], b = all[(a.index + 1) % all.length];
    const h1 = sha((await shot(page, a, 'mid', ui)).png);
    await shot(page, b, 'end', ui);
    const h2 = sha((await shot(page, a, 'mid', ui)).png);
    report.verify = { step: a.id, t: 'mid', between: b.id, hashes: [h1, h2], same: h1 === h2 };
    if (h1 !== h2) throw new Error(`not deterministic: step ${a.id} rendered twice gave different pictures (${h1}, ${h2})`);
  }

  if (!sheetOnly) {
    for (const s of chosen) for (const tn of times) {
      const r = await shot(page, s, tn, ui);
      const file = path.join(outDir, `${num(s)}_${safe(s.id)}_${safe(tn)}${ending}.png`);
      fs.writeFileSync(file, r.png);
      report.files.push({ file, step: s.id, t: +r.t.toFixed(4), visible: r.visible, moving: r.moving, coverage: +r.coverage.toFixed(4), seeThrough: (r.ghosts || []).length });
    }
  }

  if (wantSheet) {
    if (!sheetOnly) { await page.setViewportSize(tile); await waitCanvas(page, tile); }
    const tiles = [];
    for (const s of chosen) for (const tn of times) {
      const r = await shot(page, s, tn, false);
      tiles.push({ src: 'data:image/png;base64,' + r.png.toString('base64'), n: s.index + 1, id: s.id, title: s.title, chapter: s.chapterTitle, t: tn, status: s.status, flags: s.flags, serious: s.status === 'approved' ? 0 : (s.serious || 0), units: s.units, shows: (s.shows || []).length, optional: !!s.optional, ghosts: (r.ghosts || []).length });
    }
    const sheetPage = await (await browser.newContext({ viewport: { width: cols * (tile.width + 12) + 12, height: 800 }, deviceScaleFactor: 1 })).newPage();
    for (let k = 0, n = 1; k < tiles.length; k += perSheet, n++) {
      const part = tiles.slice(k, k + perSheet);
      await sheetPage.setContent(`<!DOCTYPE html><meta charset="utf-8"><style>
        body{margin:0;padding:12px;background:#fff;font:13px/1.3 system-ui,"Segoe UI",Arial,sans-serif;color:#1a1d21}
        h1{font-size:15px;margin:0 0 10px}
        .g{display:grid;grid-template-columns:repeat(${cols},${tile.width}px);gap:12px}
        figure{margin:0;border:1px solid #cfd4da;border-radius:6px;overflow:hidden;background:#eef0f2}
        img{display:block;width:${tile.width}px;height:${tile.height}px}
        figcaption{padding:5px 8px;background:#fff;border-top:1px solid #cfd4da;height:52px;overflow:hidden}
        b{font-variant-numeric:tabular-nums} .m{color:#5b6470;font-size:12px} .ok{color:#1b7f4b;font-weight:700} .fl{color:#b84a08;font-weight:700}
      </style><h1></h1><div class="g"></div>`);
      await sheetPage.evaluate(([list, head]) => {
        document.querySelector('h1').textContent = head;
        const g = document.querySelector('.g');
        for (const t of list) {
          const f = document.createElement('figure');
          const img = document.createElement('img');
          img.src = t.src;
          const c = document.createElement('figcaption');
          const b = document.createElement('b');
          b.textContent = `${t.n}. ${t.title || t.id}`;
          const m = document.createElement('div');
          m.className = 'm';
          m.textContent = `${t.id} \u00b7 ${t.chapter} \u00b7 ${t.t} \u00b7 ${t.units ? t.units + (t.units === 1 ? ' unit' : ' units') : 'no parts'}${t.shows ? ' \u00b7 shows ' + t.shows + (t.shows === 1 ? ' chapter' : ' chapters') : ''}${t.optional ? ' \u00b7 optional chapter' : ''}`;
          if (t.status === 'approved') { const s = document.createElement('span'); s.className = 'ok'; s.textContent = ' \u00b7 approved'; m.append(s); }
          if (t.ghosts) m.append(` \u00b7 see-through (${t.ghosts})`);
          if (t.serious) { const s = document.createElement('span'); s.className = 'fl'; s.textContent = ` \u00b7 ${t.serious} OPEN DOUBT${t.serious === 1 ? '' : 'S'}`; m.append(s); }
          if (t.flags - t.serious > 0) { const s = document.createElement('span'); s.className = 'fl'; s.textContent = ` \u00b7 ${t.flags - t.serious} flag${t.flags - t.serious === 1 ? '' : 's'}`; m.append(s); }
          c.append(b, m);
          f.append(img, c);
          g.append(f);
        }
      }, [part, `${stepsFile}: steps ${part[0].n} to ${part[part.length - 1].n} of ${all.length}, time ${times.join(', ')}`]);
      await sheetPage.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
      const file = path.join(outDir, `sheet_${String(n).padStart(2, '0')}${ending}.png`);
      await sheetPage.screenshot({ path: file, fullPage: true, type: 'png' });
      report.sheets.push(file);
    }
  }
  check();
} catch (e) {
  failed = e;
} finally {
  await browser.close();
  server.close();
}

report.ms = Date.now() - t0;
if (failed) report.error = String(failed.message || failed);
try { fs.writeFileSync(path.join(outDir, 'capture.json'), JSON.stringify(report, null, 1)); } catch { /* the out folder may not exist if we failed early */ }
if (failed) {
  console.error('capture FAILED: ' + report.error);
  process.exit(1);
}
for (const w of report.warnings) console.error('capture: warning: ' + w);
const warn = report.problems.filter((p) => p.level !== 'error');
if (warn.length) console.error(`capture: the steps file has ${warn.length} warning(s):\n  ` + warn.map((p) => (p.step ? p.step + ': ' : '') + p.text).join('\n  '));
console.log(JSON.stringify({ gpu: report.info.gpu, pictures: report.files.length, sheets: report.sheets, out: outDir, verify: report.verify, ms: report.ms }, null, 1));
