// Test of a manual that a reader keeps on the device (player/src/offline.js, sw.js, store.js): two manuals of one web site, opened
// without internet, without the web site, with one that hangs or breaks off, and while it is being changed. And of one that is not kept,
// when the browser takes the page or its script from its own store after a new version.
//
//   node tools/test_offline.mjs [--only ask,alone,slow,new,broken,more,store] [--shots <dir>] [--python <file>]
//
// The manual is the small one the other tests of the page play, made into the folder for readers. There are two versions of it, in
// which a part has another name in the steps, in the parts list and in the model: a page with files of both has a part that is not
// there, and that is how a mix is noticed. Everything is written into .cache/offline-test-<pid>, which is removed afterwards; what is
// kept lies in a browser of the test and goes with it. Exit code 1 if a check fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlayer, createServer, listen } from '../player/serve.mjs';
import { launch } from './browser.mjs';
import { makeWeb } from './make_web.mjs';
import { exampleManual, sampleManual } from './tests/example.mjs';
import { webSite } from './tests/site.mjs';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opt = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const only = (opt('only') || 'ask,alone,slow,new,broken,more,store').split(',');
const scratch = path.join(project, '.cache', `offline-test-${process.pid}`), shots = opt('shots');
process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
let failed = 0, count = 0;
const ok = (name, cond, extra = '') => { count++; if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && extra !== '' ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); };
const why = buildPlayer((m) => console.log(m));
if (why) { console.error('test_offline: ' + why); process.exit(1); }
if (shots) fs.mkdirSync(shots, { recursive: true });

// ---- the two versions, each as a work folder and as the folder for readers
const from = exampleManual(opt('python')), OLD = 'NEMA17', NEW = 'NEMA-seventeen';
/** The model with another text in its list of parts. */
function renamed(glb) {
  const end = 20 + glb.readUInt32LE(12), js = Buffer.from(glb.toString('utf8', 20, end).trimEnd().replaceAll(OLD, NEW)), json = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
  const out = Buffer.concat([glb.subarray(0, 20), json, glb.subarray(end)]);
  out.writeUInt32LE(out.length, 8); out.writeUInt32LE(json.length, 12);
  return out;
}
const ID = JSON.parse(fs.readFileSync(path.join(from, 'model', 'parts.json'), 'utf8')).units.find((u) => u.id.includes(OLD)).id, MOTOR = { 1: ID, 2: ID.replaceAll(OLD, NEW) };
const PHOTOS = { 1: 'bench.png', 4: 'motor.png', 9: 'table.png' };      // step -> its photo
function work(version) {
  const dir = path.join(scratch, 'work' + version), two = version === 2, change = (t) => (two ? t.replaceAll(OLD, NEW) : t);
  fs.mkdirSync(path.join(dir, 'model'), { recursive: true }); fs.mkdirSync(path.join(dir, 'pictures'));
  const parts = fs.readFileSync(path.join(from, 'model', 'parts.json'), 'utf8'), glb = fs.readFileSync(path.join(from, 'model', 'model.glb'));
  fs.writeFileSync(path.join(dir, 'model', 'parts.json'), change(parts)); fs.writeFileSync(path.join(dir, 'model', 'model.glb'), two ? renamed(glb) : glb);
  const doc = sampleManual(JSON.parse(parts));
  doc.changes = [{ date: two ? '2026-12-24' : '2026-11-20', text: 'Another name for the motor.' }];
  for (const [k, f] of Object.entries(PHOTOS)) { doc.steps[k].pictures = [{ file: 'pictures/' + f, text: f }]; fs.copyFileSync(path.join(project, 'player', 'src', two ? 'icon-192.png' : 'apple-touch-icon.png'), path.join(dir, 'pictures', f)); }
  fs.writeFileSync(path.join(dir, 'steps.json'), change(JSON.stringify(doc)));
  return dir;
}
const WORK = { 1: work(1), 2: work(2) }, root = path.join(scratch, 'site'), ids = JSON.parse(fs.readFileSync(path.join(WORK[1], 'steps.json'), 'utf8')).steps.map((s) => s.id);
for (const v of [1, 2]) makeWeb({ data: WORK[v], out: path.join(scratch, 'v' + v), title: 'Turntable ' + v, final: true });
const readers = (v, f) => fs.readFileSync(path.join(scratch, 'v' + v, f));
/** Put a version on the web site, all of it or only some files. */
const put = (v, dir = 'a', files = null) => { for (const f of files || fs.readdirSync(path.join(scratch, 'v' + v), { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => path.relative(path.join(scratch, 'v' + v), path.join(x.parentPath, x.name)))) { const to = path.join(root, dir, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, readers(v, f)); } };
put(1, 'a'); put(1, 'b');
const site = await webSite(root);
const SIZE = (Object.values(JSON.parse(readers(1, 'files.json')).files).reduce((n, x) => n + x, 0) / 1048576).toFixed(1) + '\u00a0MB';
const DAY = { 1: '20 November 2026', 2: '24 December 2026' }, today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

const browser = await launch((t) => { console.error('test_offline: ' + t); process.exit(1); });
const errors = [];
const visitor = async (more = {}, b = browser) => {
  const context = await b.newContext({ viewport: { width: 1000, height: 800 }, ...more });
  context.on('page', (page) => { page.on('pageerror', (e) => errors.push(String(e))); });
  return context;
};
const open = async (context, url, page = null) => { const p = page || await context.newPage(); await p.goto(url.startsWith('http') ? url : site.url + url); await ready(p); return p; };
const ready = (p) => p.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 60000 });
const again = async (p) => { await p.reload(); await ready(p); return p; };
/** What a page shows: the version of the page itself, of its steps and of its parts list, what is wrong with it, and the line on top. */
const look = (p) => p.evaluate((MOTOR) => {
  const w = window.__player, l = document.querySelector('#keptLine'), there = (id) => { try { return w.moved(id).length === 16; } catch { return false; } };
  if (!w.ready) return { error: w.error };
  return { page: document.title.includes('Turntable 2') ? 2 : 1, steps: document.querySelector('#docName').textContent.includes('Turntable 2') ? 2 : 1, parts: there(MOTOR[2]) ? 2 : there(MOTOR[1]) ? 1 : 0, problems: w.problems().map((x) => x.text).filter((x) => !/are never placed/.test(x)), error: w.error, line: l.hidden ? '' : l.textContent };
}, MOTOR);
const fits = (w, v, line = '') => w.page === v && w.steps === v && w.parts === v && !w.problems.length && !w.error && w.line === line;
/** Is it this version, all of it, with this line on top? The line comes a moment after the manual. seen: what it was in the end. */
let seen = null;
const after = async (p) => { await p.waitForTimeout(500); return look(p); };
const shows = async (p, v, line = '') => { if (!line) await p.waitForTimeout(400); for (let k = 0; k < 20; k++) { seen = await look(p); if (fits(seen, v, line)) return true; await p.waitForTimeout(150); } return false; };
const KEPT = (v) => `You see the manual of ${DAY[v]}, without internet.`;
const GONE = (v) => `The web site does not have this manual any more. You see the copy on this device, of ${DAY[v]}.`;
/** What lies in the browser: the names in its store, each once (a page that looks for a newer version has a second copy for a moment), and the folders that have a worker. */
const stored = (p) => p.evaluate(async () => [[...new Set((await caches.keys()).map((x) => x.replace(/copy .*/, 'copy')))].sort().join('|'), (await navigator.serviceWorker.getRegistrations()).map((r) => new URL(r.scope).pathname).sort().join('|')]);
const note = (p, dir = 'a') => p.evaluate(async (dir) => { const r = await caches.match(`${location.origin}/${dir}/?state`, { cacheName: `manual /${dir}/ state` }); return r ? r.json() : null; }, dir);
const says = (p) => p.evaluate(() => [document.querySelector('#set-say-keep').textContent, document.querySelector('#set-keep').textContent, document.querySelector('.setPart').hidden]);
const settings = async (p) => { if (!(await p.locator('#settings').isVisible())) await p.click('#setBtn'); await p.waitForTimeout(700); };      // a click right after the word on the button has changed is not taken
const until = (p, word, ms = 30000) => p.waitForFunction((w) => document.querySelector('#set-keep').textContent === w, word, { timeout: ms }).then(() => true, () => false);
const keep = async (p) => { await settings(p); await p.click('#set-keep'); const done = await until(p, 'Remove'); await p.click('#setClose').catch(() => {}); return done; };
/** Wait until a page has looked for a newer version and is through with it. */
const looked = async (p, since, dir = 'a') => { for (let k = 0; k < 60; k++) { const n = await note(p, dir); if (n && n.at > since) return n; await p.waitForTimeout(250); } return null; };
const net = async (context, on) => context.setOffline(!on);
const calm = () => { site.fail = {}; site.short = site.before = site.into = null; site.marks = true; };
/** The photos of all steps that have some, as the page shows them: how many came. */
const photos = async (p) => { let n = 0; for (const k of Object.keys(PHOTOS)) { await p.evaluate((i) => window.__player.go(i), Number(k)); n += await p.waitForFunction((f) => { const i = document.querySelector('#photos img'); return i && i.src.endsWith(f) && i.naturalWidth > 1 ? i.naturalWidth : 0; }, PHOTOS[k], { timeout: 6000 }).then(() => 1, () => 0); } return n; };

try {
  if (only.includes('ask')) {
    // ------------------------------------------------ nothing before it is asked for; and nothing is left of a try that did not end well
    const c = await visitor(), p = await open(c, '/a/');
    await p.waitForTimeout(2200);
    ok('ask: a manual that is only read puts nothing into the browser, and no worker', (await stored(p)).join() === ',', await stored(p));
    site.asked.length = 0;
    await settings(p);
    ok('ask: the settings say what it does and how much it takes', (await says(p)).join('|') === `It then opens without internet too. It takes ${SIZE}.|Keep it|true` && (await p.locator('.setKeep').innerText()).startsWith('Keep this manual on this device'), await says(p));
    ok('ask: to look at them stores nothing yet, and fetches nothing but the list of the files', (await stored(p)).join() === ',' && site.asked.map((x) => x.path).join() === '/a/files.json', site.asked);
    if (shots) await p.screenshot({ path: path.join(shots, 'ask.png') });
    site.fail = { hang: /model\.glb$/ };
    await p.click('#set-keep');
    await p.waitForFunction(() => /^[\d.]+ of [\d.]+\sMB are here\.$/.test(document.querySelector('#set-say-keep').textContent) && !document.querySelector('#set-say-keep').textContent.startsWith('0.0'), null, { timeout: 8000 }).catch(() => {});
    const coming = await says(p), bar = await p.evaluate(() => { const b = document.querySelector('.setPart'); return [b.getAttribute('role'), Number(b.getAttribute('aria-valuenow')), b.firstChild.getBoundingClientRect().width > 0]; });
    ok('ask: while it is fetched it says how far it is, and can be stopped', /^[\d.]+ of [\d.]+\sMB are here\.$/.test(coming[0]) && coming[1] === 'Stop' && !coming[2] && bar[0] === 'progressbar' && bar[1] > 0 && bar[1] < 100 && bar[2], [coming, bar]);
    if (shots) await p.screenshot({ path: path.join(shots, 'coming.png') });
    ok('ask: nobody is told that it is kept before it is', (await note(p)) === null && (await stored(p))[1] === '');
    await p.waitForTimeout(700);
    await p.click('#set-keep');
    await until(p, 'Keep it');
    ok('ask: stopped, nothing is left of it', (await says(p))[0] === 'Stopped. Nothing was kept.' && (await stored(p)).join() === ',', [await says(p), await stored(p)]);
    for (const [name, fail] of [['the model breaks off in the middle', { cut: /model\.glb$/ }], ['a photo is not there', { gone: /table\.png$/ }], ['an icon that the page itself never loads breaks off', { cut: /icon-512\.png$/ }]]) {
      calm();
      const k = await visitor(), q = await open(k, '/a/');      // each with a browser that has nothing of it yet
      await settings(q);
      put(1);                                    // the files are of a moment ago: nothing that the page has loaded before is good enough
      site.fail = fail;
      await q.click('#set-keep');
      await q.waitForFunction(() => document.querySelector('#set-say-keep').textContent.startsWith('Not all'), null, { timeout: 15000 }).catch(() => {});
      ok(`ask: ${name}: it says so, and keeps nothing`, (await says(q)).join('|') === 'Not all of it came, so nothing was kept. Try it again.|Keep it|true' && (await stored(q)).join() === ',', [await says(q), await stored(q)]);
      await k.close();
    }
    site.fail = { hang: /model\.glb$/ };
    await p.waitForTimeout(700);
    await p.click('#set-keep');
    await p.waitForTimeout(600);
    const half = await stored(p), other = await c.newPage();
    await p.close();
    calm();
    await open(c, '/a/', other);
    let rest = await stored(other);
    for (let k = 0; k < 40 && rest.join() !== ','; k++) { await other.waitForTimeout(200); rest = await stored(other); }
    ok('ask: a page that is closed in the middle leaves a piece, and the next visit throws it away', half[0] === 'manual /a/ copy' && rest.join() === ',', [half, rest]);
    await c.close();
  }

  if (only.includes('alone')) {
    // ------------------------------------------------ without internet, without the web site; two manuals
    calm(); put(1, 'a'); put(1, 'b', ['index.html', 'data/steps.json']);
    fs.writeFileSync(path.join(root, 'b', 'data', 'steps.json'), JSON.stringify({ ...JSON.parse(readers(1, 'data/steps.json')), changes: undefined }));      // this one names no date
    const c = await visitor(), a = await open(c, '/a/#step=' + ids[2]);
    const kept = await keep(a);
    await settings(a);
    ok('alone: kept: it says so, how much it takes, and from when it is', kept && (await says(a)).join('|') === `Works without internet. It takes ${SIZE} and was up to date on ${today()}.|Remove|true`, await says(a));
    if (shots) await a.screenshot({ path: path.join(shots, 'kept.png') });
    ok('alone: what is stored bears the name of its folder, and the worker reaches no further', (await stored(a)).join() === 'manual /a/ copy|manual /a/ state,/a/', await stored(a));
    await a.click('#setClose');
    await net(c, false);
    await again(a);
    ok('alone: without internet it opens on the step one was on, and says what one sees', await shows(a, 1, KEPT(1)) && (await a.evaluate(() => window.__player.state().id)) === ids[2], seen);
    ok('alone: with all its photos', (await photos(a)) === 3);
    if (shots) await a.screenshot({ path: path.join(shots, 'alone.png') });
    const deep = await open(c, '/a/#step=' + ids[9]);
    ok('alone: a link to any step works too', await shows(deep, 1, KEPT(1)) && (await deep.evaluate(() => window.__player.state().id)) === ids[9]);
    await deep.goto(site.url + '/a/index.html?x=1');
    await ready(deep);
    ok('alone: so does its address with index.html, or with something behind it', await shows(deep, 1, KEPT(1)));
    await deep.close();
    const b = await c.newPage();
    ok('alone: the other manual of this web site was not asked for, and is not there', await b.goto(site.url + '/b/').then(() => false, () => true));
    await net(c, true);
    await open(c, '/b/', b);
    ok('alone: with internet it is as ever', await shows(b, 1) && (await stored(b))[1] === '/a/');
    await keep(b);
    await site.stop();
    await again(a); await again(b);
    ok('alone: now both open although the web site is gone; one without a date of its own says the day it was kept', await shows(a, 1, KEPT(1)) && await shows(b, 1, `You see the manual of ${today()}, without internet.`), seen);
    ok('alone: each has its own things', (await stored(a)).join() === 'manual /a/ copy|manual /a/ state|manual /b/ copy|manual /b/ state,/a/|/b/', await stored(a));
    // remove one of them, without internet
    await net(c, false);
    await again(a);
    await settings(a);
    await a.click('#set-keep');
    ok('alone: without internet "Remove" asks once more', (await says(a)).join('|') === 'Without internet you cannot get it back now. Press "Remove" once more to remove it.|Remove|true' && (await note(a)) !== null, await says(a));
    await a.waitForTimeout(700);
    await a.click('#set-keep');
    await until(a, 'Keep it');
    ok('alone: removed: exactly this manual and its worker are gone', (await says(a))[0] === 'It is removed from this device.' && (await stored(b)).join() === 'manual /b/ copy|manual /b/ state,/b/', [await says(a), await stored(b)]);
    await again(b);
    ok('alone: the other one still opens without internet, the removed one does not', await shows(b, 1, `You see the manual of ${today()}, without internet.`) && await a.reload().then(() => false, () => true));
    await site.start();
    await net(c, true);
    await open(c, '/a/', a);
    ok('alone: and with internet the removed one is an ordinary page again', await shows(a, 1) && (await stored(a)).join() === 'manual /b/ copy|manual /b/ state,/b/', await stored(a));
    await c.close();
  }

  if (only.includes('slow')) {
    // ------------------------------------------------ with a web site that answers badly
    calm(); put(1, 'a');
    const c = await visitor(), p = await open(c, '/a/');
    await keep(p);
    site.asked.length = 0;
    await again(p);
    const sent = site.asked.filter((x) => x.status === 200);
    ok('slow: kept and with internet: the web site is asked, and nothing that is here is sent again', await shows(p, 1) && site.asked.filter((x) => x.status === 304).length >= 6 && !sent.length, [seen, sent]);
    for (const [name, fail, least, line = KEPT(1)] of [['does not answer at all', { hang: /./ }, 2500], ['does not answer for one of the files', { hang: /parts\.json$/ }, 2500], ['has lost a file', { gone: /steps\.json$/ }, 0], ['has nothing at all any more', { gone: /./ }, 0, GONE(1)], ['says that there was something once', { over: /./ }, 0, GONE(1)], ['does not have the page any more', { gone: /\/a\/$/ }, 0, GONE(1)]]) {
      site.fail = fail;
      const t = Date.now();
      await again(p);
      const took = Date.now() - t;
      ok(`slow: a web site that ${name}: the device helps out${least ? ' after about three seconds' : ''}`, await shows(p, 1, line) && took >= least && took < 9000, [seen, took]);
    }
    await p.waitForTimeout(2200);                  // it has looked for a newer version, and there was nothing
    await settings(p); await p.click('#set-keep');
    ok('slow: what is taken away from the web site stays on the device, and "Remove" says that it cannot be had again', (await says(p)).join('|') === 'The web site does not have it any more, so you cannot get it back. Press "Remove" once more to remove it.|Remove|true' && (await note(p)) !== null && (await photos(p)) === 3, await says(p));
    calm();
    await again(p);
    ok('slow: as soon as it answers, it is the web site again', await shows(p, 1), seen);
    // the browser ends a worker that has nothing to do: what it knew about the open pages has to outlast that
    await net(c, false);
    await again(p);
    const cdp = await c.newCDPSession(p);
    await cdp.send('ServiceWorker.enable'); await cdp.send('ServiceWorker.stopAllWorkers');
    ok('slow: a worker that was ended in between still has the photos', (await photos(p)) === 3);
    // a device that is full: not even a note can be written any more
    await cdp.send('Storage.overrideQuotaForOrigin', { origin: site.url, quotaSize: 1000 });
    const opens = () => again(p).then(() => true, () => false), alone = await opens() && await shows(p, 1, KEPT(1)) && (await photos(p)) === 3;
    await net(c, true);
    ok('slow: on a device without any room left the manual still opens, without internet and with it', alone && await opens() && await shows(p, 1), [alone, seen]);
    put(2);
    site.fail = { cut: /model\.glb$/ };
    let visits = 0;
    p.on('request', (r) => { if (r.isNavigationRequest()) visits++; });
    await opens();
    await p.waitForFunction(() => window.__player && window.__player.ready && !document.querySelector('#keptLine').hidden, null, { timeout: 15000 }).catch(() => {});
    ok('slow: nor does it load the page again and again there when a new version breaks off', await shows(p, 1, KEPT(1)) && visits === 2, [visits, seen]);
    calm();
    await c.close();
  }

  if (only.includes('new')) {
    // ------------------------------------------------ a new version
    calm(); put(1, 'a');
    const mix = path.join(root, 'mix');
    put(1, 'mix'); put(2, 'mix', ['data/steps.json', 'index.html']);
    const c = await visitor(), m = await open(c, '/mix/'), one = await after(m);
    const u = await visitor(), only = await open(u, '/a/'), was = await after(only);      // the host lets a browser use its own copy of the model for ten minutes
    put(2);
    site.asked.length = 0;
    await open(u, '/a/#step=' + ids[1], only);
    await again(only);
    const is = await after(only);
    await again(only);
    ok('new: a manual that is not kept is never the steps of one version with the model of another either, and a model that is the same is not sent again', fits(was, 1) && fits(is, 2) && site.asked.filter((x) => x.path.endsWith('.glb') && x.status === 200).length === 1, [was, is, site.asked.filter((x) => x.path.endsWith('.glb'))]);
    await u.close();
    put(1);
    put(2, 'mix'); put(1, 'mix', ['data/model/model.glb']);
    const two = await after(await open(c, '/mix/?2', m));
    ok('new: (this test notices a page with files of two versions, also when only its model is of the other one)', [one, two].every((w) => !fits(w, 1) && !fits(w, 2)), [one, two]);
    fs.rmSync(mix, { recursive: true }); await m.close();
    const p = await open(c, '/a/#step=' + ids[1]);
    await keep(p);
    let t = Date.now();
    put(2);
    await p.evaluate(() => window.__player.go(3));
    ok('new: a page that is open stays what it is', await shows(p, 1));
    await again(p);
    ok('new: loaded again it is the new version, all of it', await shows(p, 2), seen);
    const now = await looked(p, t);
    await net(c, false);
    await again(p);
    ok('new: and a little later that is the one that is kept', !!now && await shows(p, 2, KEPT(2)) && (await photos(p)) === 3 && (await p.evaluate(() => document.querySelector('#photos img').naturalWidth)) === 192, [now, seen]);
    await net(c, true);
    const copies = () => p.evaluate(async () => (await caches.keys()).filter((x) => x.includes('/a/ copy')).length), two1 = await copies();
    await p.evaluate(async () => { const notes = await caches.open('manual /a/ state'); for (const k of await notes.keys()) if (k.url.includes('?page-')) { const n = await (await notes.match(k)).json(); await notes.put(k, new Response(JSON.stringify({ ...n, at: n.at - 120000 }))); } });      // as if a while had gone by
    await again(p);
    for (let k = 0; k < 60 && (await copies()) !== 1; k++) await p.waitForTimeout(500);
    ok('new: the copy before it is thrown away when no page reads it any more', two1 === 2 && (await copies()) === 1, [two1, await copies()]);
    // only the page and the steps file, as a tool that puts a manual on a web site changes them afterwards
    t = Date.now();
    for (const [f, a, b] of [['index.html', '</title>', ', on the web</title>'], ['data/steps.json', '"title":"Turntable 2"', '"title":"Turntable 2, on the web"']]) { const file = path.join(root, 'a', f), was = fs.readFileSync(file, 'utf8'); if (!was.includes(a)) throw new Error(`${f} has no ${a}`); fs.writeFileSync(file, was.replace(a, b)); }
    site.asked.length = 0;
    await again(p);
    await looked(p, t);
    const sent = [...new Set(site.asked.filter((x) => x.status === 200).map((x) => x.path))].sort().join();
    await net(c, false);
    await again(p);
    ok('new: a page and a steps file that were changed on the web site are followed, and nothing else is sent', sent === '/a/,/a/data/steps.json' && (await p.title()).includes('on the web') && await shows(p, 2, KEPT(2)), [sent, await p.title(), seen]);
    await net(c, true);
    // the web site changes while this page is open and looks
    await again(p);
    t = Date.now();
    put(1);
    await looked(p, t);
    await settings(p);
    ok('new: a page that has seen a newer one says that it has to be loaded again', (await says(p))[0] === 'Works without internet. There is a newer version: load the page again to see it.' && await shows(p, 2), await says(p));
    await p.click('#setClose');
    await again(p);
    ok('new: and then it is there', await shows(p, 1), seen);
    await p.waitForTimeout(3000);
    // a new version that brings a new worker. When that one begins, the browser lets go of all that is being fetched
    const worker = () => p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return [r.waiting ? 'waits' : '', window.changed || 0].join(); });
    put(2);
    fs.appendFileSync(path.join(root, 'a', 'sw.js'), '\n// another one\n');
    site.asked.length = 0;
    site.fail = { hang: /table\.png$/ };      // so the new version is still on its way
    await again(p);
    await p.evaluate(() => { window.changed = 0; navigator.serviceWorker.addEventListener('controllerchange', () => { window.changed++; }); });
    for (let k = 0; k < 40 && !(site.asked.some((x) => x.path === '/a/sw.js' && x.status === 200) && site.asked.some((x) => x.path.endsWith('table.png'))); k++) await p.waitForTimeout(200);
    await p.waitForTimeout(1200);
    const during = await worker();
    calm();
    t = Date.now();
    await again(p);
    await looked(p, t);
    await p.waitForTimeout(800);
    const then = await worker();
    await net(c, false);
    await again(p);
    ok('new: a new worker waits until the new version is here, and begins then', during === 'waits,0' && then === ',0' && await shows(p, 2, KEPT(2)), [during, then, seen]);
    await net(c, true);
    // another thing stands at the address now
    fs.renameSync(path.join(root, 'a'), path.join(root, 'moved'));
    fs.mkdirSync(path.join(root, 'a')); fs.writeFileSync(path.join(root, 'a', 'index.html'), '<!doctype html><html><title>Moved</title><h1>The manual has moved</h1></html>');
    await p.reload();
    ok('new: when the manual has moved away, the page that says so is not hidden by the one that is kept', (await p.title()) === 'Moved', await p.title());
    fs.rmSync(path.join(root, 'a'), { recursive: true }); fs.renameSync(path.join(root, 'moved'), path.join(root, 'a'));
    await again(p);
    ok('new: and when it is back, it is as before', await shows(p, 2), seen);
    await c.close();
  }

  if (only.includes('broken')) {
    // ------------------------------------------------ a new version that does not come whole: never a mix
    calm(); put(1, 'a');
    const c = await visitor(), p = await open(c, '/a/');
    await keep(p);
    put(2);
    site.fail = { cut: /model\.glb$/ };
    await p.goto(site.url + '/a/');
    await p.waitForFunction(() => window.__player && window.__player.ready && !document.querySelector('#keptLine').hidden, null, { timeout: 30000 }).catch(() => {});
    ok('broken: the new model breaks off while it is loaded: the page comes from the device, all of it', await shows(p, 1, KEPT(1)), seen);
    await p.waitForTimeout(2500);
    ok('broken: and what is kept stays whole', (await note(p)) !== null && (await p.evaluate(async () => (await caches.keys()).filter((x) => x.includes('copy')).length)) === 1);
    site.fail = { gone: /motor\.png$/ };
    const t0 = (await note(p)).at;
    await p.waitForTimeout(13000);               // for a quarter of a minute the web site is not tried after such a break
    await again(p);
    const during = await after(p);
    await p.waitForTimeout(3500);
    const same = (await note(p)).at === t0;
    await net(c, false);
    await again(p);
    ok('broken: a photo of the new version is missing: with internet the page is new, and the old one stays kept until all of it is here', fits(during, 2) && same && await shows(p, 1, KEPT(1)) && (await photos(p)) === 3, [during, same, seen]);
    await net(c, true);
    // the site is changed file by file, while the page is opened
    calm(); put(1);
    await again(p);
    const ends = [];
    for (const at of ['/a/', '/a/data/steps.json', '/a/data/model/parts.json', '/a/data/model/model.glb', '/a/player.js']) {
      put(1);
      await again(p); await p.waitForTimeout(200);
      let done = false;
      site.before = (f) => { if (!done && f === at) { done = true; put(2); } };      // this file is already the new one, those before it were not
      await again(p);
      site.before = null;
      const w = await after(p);
      ends.push(`${at}: ${fits(w, 1, KEPT(1)) || fits(w, 1) || fits(w, 2) ? 'whole' : JSON.stringify(w)}`);
    }
    ok('broken: a web site that is changed in the very moment the page is opened never gives a mix', ends.every((x) => x.endsWith('whole')), ends);
    await c.close();
    // and while it is fetched to be kept
    const all = [];
    for (const at of ['/a/files.json', '/a/data/steps.json', '/a/data/model/model.glb', '/a/style.css']) {
      calm(); put(1);
      const k = await visitor(), q = await open(k, '/a/');
      let done = false;
      await settings(q);
      site.before = (f) => { if (!done && f === at) { done = true; put(2); } };
      await q.click('#set-keep');
      const yes = await until(q, 'Remove');
      site.before = null;
      await net(k, false);
      await again(q);
      const w = await after(q);
      all.push(`${at}: ${yes && done && fits(w, 2, KEPT(2)) && (await photos(q)) === 3 ? 'whole' : JSON.stringify([yes, done, w])}`);
      await k.close();
    }
    ok('broken: nor does one that is changed while it is fetched: what is kept is the new version, whole', all.every((x) => x.endsWith('whole')), all);
    // what cannot be shown from the device either is not opened again and again
    calm(); put(1); put(1, 'a/below');
    /** How often a page is loaded in the time it takes to try, and what it says in the end. */
    const visits = async (q, url) => { let n = 0; q.on('request', (r) => { if (r.isNavigationRequest()) n++; }); await q.goto(site.url + url).catch(() => {}); await q.waitForTimeout(2500); return [n, await q.evaluate(() => document.querySelector('#loading').textContent).catch(() => 'no page to ask')]; };
    const k = await visitor();
    await keep(await open(k, '/a/'));
    site.fail = { gone: /below\/data\/model\/model\.glb$/ };
    const below = await visits(await k.newPage(), '/a/below/');
    ok('broken: a manual in a folder below the one that is kept says that it cannot be loaded, once', below[0] === 1 && below[1].startsWith('Could not load the manual'), below);
    await k.close();
    calm(); fs.rmSync(path.join(root, 'a', 'below'), { recursive: true });
    for (const older of [false, true]) {
      put(1);
      if (older) fs.writeFileSync(path.join(root, 'a', 'sw.js'), readers(1, 'sw.js').toString('utf8').replaceAll('resultingClientId', 'notInThisBrowser'));
      const v = await visitor();
      await keep(await open(v, '/a/'));
      const q = await v.newPage();
      await q.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
      const plain = await visits(q, '/a/');
      ok(`broken: nor is one that this device cannot draw${older ? ', in an older browser that does not say which window a page will be' : ''}`, plain[0] === 2 && plain[1].startsWith('Could not load the manual'), plain);
      await v.close();
    }
    put(1);
  }

  if (only.includes('more')) {
    // ------------------------------------------------ who has nothing to do with it; where it cannot be done; as an app
    calm(); put(1, 'a');
    const c = await visitor(), p = await open(c, '/a/');
    await keep(p);
    await again(p);
    const by = [], f = await c.newPage();
    f.on('response', (r) => by.push(r.fromServiceWorker()));
    await open(c, `/a/?embed=1#step=${ids[1]}`, f);
    ok('more: one step in another web page gets nothing from the worker', by.length >= 5 && !by.some(Boolean) && (await f.locator('#keptLine').isHidden()), by);
    await net(c, false);
    ok('more: and is not there without internet', await f.reload().then(() => false, () => true));
    await net(c, true);
    await f.close();
    const two = await open(c, '/a/');
    await settings(two);
    ok('more: another window knows that it is kept', (await says(two))[1] === 'Remove');
    await settings(p);
    await p.click('#set-keep');
    await until(p, 'Keep it');
    await two.click('#setClose'); await two.evaluate(() => window.__player.go(4));
    await settings(two);
    ok('more: removed in one window, the other one goes on, and knows that too', (await says(two))[1] === 'Keep it' && (await photos(two)) === 3 && (await stored(two)).join() === ',', [await says(two), await stored(two)]);
    await two.close();
    // as an app
    const cdp = await c.newCDPSession(p), app = await cdp.send('Page.getAppManifest'), not = await cdp.send('Page.getInstallabilityErrors').catch(() => ({ installabilityErrors: [] }));
    ok('more: a browser can install it: its name, its icons and its folder are right', app.errors.length === 0 && JSON.parse(app.data).name === 'Turntable 1' && app.url === site.url + '/a/manifest.json' && not.installabilityErrors.filter((e) => e.errorId !== 'in-incognito').length === 0, [app.errors, not]);
    // a folder from before, or a web site that leaves the list out
    fs.renameSync(path.join(root, 'a', 'files.json'), path.join(root, 'list'));
    const old = await open(c, '/a/');
    await settings(old);
    ok('more: without the list of the files it says that this web site does not offer it', (await says(old)).join('|') === 'This web site does not offer it.|Keep it|true' && (await old.getAttribute('#set-keep', 'aria-disabled')) === 'true', await says(old));
    fs.renameSync(path.join(root, 'list'), path.join(root, 'a', 'files.json'));
    await c.close();
    // a server that gives its files no marks
    site.marks = false;
    const n = await visitor(), q = await open(n, '/a/');
    const kept = await keep(q);
    let t = Date.now();
    put(2);
    await again(q);
    const fresh = await after(q);
    await looked(q, t);
    await net(n, false);
    await again(q);
    ok('more: a web server that cannot say whether a file has changed: it is kept and followed all the same', kept && fits(fresh, 2) && await shows(q, 2, KEPT(2)) && (await photos(q)) === 3, [kept, fresh, seen]);
    await n.close();
    // one that writes something into every page it sends, never the same twice, and takes the quotes away
    calm(); put(1, 'a');
    site.into = (f, page) => page.replace('data-edition="reader"', 'data-edition=reader').replace('</body>', `<!-- ${Math.random()} --></body>`);
    const m = await visitor(), i = await open(m, '/a/'), yes = await keep(i);
    t = Date.now();
    put(2);
    await again(i);
    const online = await after(i);
    await looked(i, t);
    await net(m, false);
    ok('more: nor one that writes something else into the page for everybody who asks', yes && fits(online, 2) && await again(i).then(() => true, () => false) && await shows(i, 2, KEPT(2)) && (await photos(i)) === 3, [yes, online, seen]);
    await m.close();
    calm(); put(1, 'a');
    // no https
    const plain = await launch(undefined, { args: ['--host-resolver-rules=MAP manual.test 127.0.0.1'] }), h = await visitor({}, plain), s = await open(h, `http://manual.test:${site.port}/a/`);
    await settings(s);
    ok('more: without https it says why it cannot be done', (await says(s)).join('|') === 'It works only when the manual is opened from an https address.|Keep it|true' && (await s.getAttribute('#set-keep', 'aria-disabled')) === 'true' && await shows(s, 1), await says(s));
    await plain.close();
    // in a frame of another page; and the page on this computer
    fs.writeFileSync(path.join(root, 'around.html'), '<!doctype html><title>x</title><iframe src="a/" style="width: 900px; height: 700px"></iframe>');
    const w = await visitor(), g = await w.newPage();
    await g.goto(site.url + '/around.html');
    const inner = await (await g.waitForSelector('iframe')).contentFrame();
    await ready(inner);
    await inner.click('#setBtn');
    ok('more: the whole manual in a frame of another page asks for a window of its own', (await inner.locator('#set-say-keep').innerText()).startsWith('Here the manual stands inside another web page.'));
    const local = await listen(createServer({ data: WORK[1] })), l = await open(w, local.url + '/');
    await l.click('#setBtn');
    ok('more: the page on the computer where the manual is made does not offer it', await l.locator('#settings').isVisible() && (await l.locator('.setKeep').count()) === 0);
    await w.close();
    local.server.close();
  }
  if (only.includes('store')) {
    // ------------------------------------------------ the page or its script comes from the browser's own store, from the version before
    calm();
    const text = (f) => readers(1, f).toString('utf8'), now = { 'index.html': text('index.html'), 'player.js': text('player.js') };
    const before = { 'index.html': now['index.html'].replaceAll('id="findText"', 'id="findWord"'), 'player.js': now['player.js'].replaceAll('#findText', '#findWord') };      // the version before had another name for an element of the page
    const lay = (files, dir = 's') => { put(1, dir); for (const [f, t] of Object.entries(files)) { const to = path.join(root, dir, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, t); } };
    /** One visit with these files on the web site, and one a little later with those. short: what the browser asks for again. -> how often the page was opened the second time, and how that ended */
    const visits = async (first, then, short, more = {}) => {
      const c = await visitor(more);
      site.short = short;
      lay(first); await open(c, '/s/');
      lay(then);
      const p = await c.newPage();
      let times = 0;
      p.on('request', (r) => { if (r.isNavigationRequest()) times++; });
      await p.goto(site.url + '/s/'); await p.waitForTimeout(1500); await ready(p);
      const end = await after(p);
      await c.close();
      return { times, end };
    };
    const page = await visits(before, now, /player\.js$/), script = await visits(before, now, /\/s\/$/);
    ok('store: the page of the version before with the new script: it is opened again, once, and is there', page.times === 2 && fits(page.end, 1), page);
    ok('store: so is the new page with the script of the version before', script.times === 2 && fits(script.end, 1), script);
    const broken = { ...now, 'index.html': before['index.html'] }, same = await visits(broken, broken, null), still = await visits(broken, { ...broken, 'index.html': broken['index.html'] + '\n' }, /\/s\/data/);
    ok('store: a page that is the same on the web site is not opened again: it says that it cannot be loaded', same.times === 1 && /null/.test(same.end.error), same);
    ok('store: nor is one that cannot be loaded either opened again and again', still.times === 2 && /null/.test(still.end.error), still);
    const German = { 'data/steps.json': JSON.stringify({ ...JSON.parse(text('data/steps.json')), languages: ['de'] }), 'data/lang/de.json': '{"checked":true,"texts":{}}', 'lang/de.json': fs.readFileSync(path.join(project, 'player', 'dist', 'lang', 'de.json'), 'utf8') };
    const other = await visits({ ...before, ...German }, { ...now, ...German }, /player\.js$/, { locale: 'de-DE' });
    ok('store: so is a page that opens in another language, which then stands in its address', other.times === 2 && fits(other.end, 1), other);
    const c = await visitor(), p = await c.newPage(), ends = [];      // two manuals of one web site, one after the other in one tab
    site.short = /player\.js$/;
    for (const files of [before, now]) for (const dir of ['s', 't']) { lay(files, dir); if (files === before) await open(c, `/${dir}/`); }
    for (const dir of ['s', 't']) { await p.goto(`${site.url}/${dir}/`); await p.waitForTimeout(1500); await ready(p); ends.push(await after(p)); }
    ok('store: and the next one in the same tab, when the first has opened', ends.every((x) => fits(x, 1)), ends);
    await c.close();
    for (const dir of ['s', 't']) fs.rmSync(path.join(root, dir), { recursive: true });
  }

  ok('no errors in any page', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { ok('the test ran to its end', false, String((e && e.stack) || e)); } finally { await browser.close(); await site.stop().catch(() => {}); }
console.log(`\n${count - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
