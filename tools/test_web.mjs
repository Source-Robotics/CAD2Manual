// Test of the edition for readers: what tools/make_web.mjs puts into the folder and what it refuses, and the cover in the page.
//
//   node tools/test_web.mjs [--only files,page] [--shots <dir>] [--python <file>]
//
// The manual is the small one tools/test_player.mjs plays too, cut out of the example turntable (built in .cache when it is not there).
// Everything is written into .cache/web-test-<pid>, which is removed afterwards. Exit code 1 if a check fails.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { buildPlan, manualState } from '../player/src/plan.js';
import { modelOf } from '../player/src/edit.js';
import { launch } from './browser.mjs';
import { makeWeb, readerModel, readerSteps, saysWhere } from './make_web.mjs';
import { exampleManual, sampleManual } from './tests/example.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const opt = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const only = (opt('only') || 'files,page').split(',');
const scratch = path.join(project, '.cache', `web-test-${process.pid}`);
process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
let failed = 0, count = 0;
const ok = (name, cond, extra = '') => { count++; if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? '  ' + extra : '')); };
const refused = (o) => { try { makeWeb(o); return ''; } catch (e) { return e.message; } };
const load = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const why = buildPlayer((m) => console.log(m));
if (why) { console.error('test_web: ' + why); process.exit(1); }

// ---- a work folder with everything that must not get out
const from = exampleManual(opt('python')), data = path.join(scratch, 'work'), at = (...f) => path.join(data, ...f);
fs.mkdirSync(at('model'), { recursive: true }); fs.mkdirSync(at('pictures', 'my photos'), { recursive: true }); fs.mkdirSync(at('review')); fs.mkdirSync(at('history'));
for (const f of ['model/model.glb', 'model/parts.json']) fs.copyFileSync(path.join(from, f), at(f));
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', 'base64');
/** The list of values a camera writes into a photo. place: with the list of GPS values in it. */
const exif = (place, little) => {
  const t = Buffer.alloc(64), w16 = (v, p) => (little ? t.writeUInt16LE(v, p) : t.writeUInt16BE(v, p)), w32 = (v, p) => (little ? t.writeUInt32LE(v, p) : t.writeUInt32BE(v, p));
  t.write(little ? 'II' : 'MM', 0, 'latin1'); w16(42, 2); w32(8, 4); w16(2, 8);
  w16(0x0112, 10); w16(3, 12); w32(1, 14); w16(1, 18);
  w16(place ? 0x8825 : 0x8769, 22); w16(4, 24); w32(1, 26); w32(40, 30); w16(place ? 1 : 0, 40);
  return t;
};
/** A jpg as a phone writes it. */
const photo = (place, little) => {
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exif(place, little)]), head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([JPG.subarray(0, 2), head, body, JPG.subarray(2)]);
};
/** The same list in a webp and in a png, behind so many bytes of picture. */
const u32 = (n, big) => { const b = Buffer.alloc(4); if (big) b.writeUInt32BE(n); else b.writeUInt32LE(n); return b; };
const webp = (list, far = 0) => Buffer.concat([Buffer.from('RIFF'), u32(28 + far + list.length), Buffer.from('WEBPVP8 '), u32(far), Buffer.alloc(far), Buffer.from('EXIF'), u32(list.length), list]);
const png = (list, far = 0) => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), u32(far, true), Buffer.from('IDAT'), Buffer.alloc(far + 4), u32(list.length, true), Buffer.from('eXIf'), list, Buffer.alloc(4)]);
fs.writeFileSync(at('pictures', 'plain.jpg'), JPG); fs.writeFileSync(at('pictures', 'my photos', 'from the phone.jpg'), photo(true, true));
fs.writeFileSync(at('pictures', 'never shown.jpg'), JPG); fs.writeFileSync(at('review', 'remarks.json'), '{"remarks":["SECRET"]}'); fs.writeFileSync(at('history', 'old.json'), '"SECRET"');
fs.writeFileSync(path.join(scratch, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 20" width="80" height="20"><rect width="80" height="20"/></svg>');
const doc = sampleManual(load(at('model', 'parts.json')));
Object.assign(doc, { questions: 'review/questions.json', answers: 'review/answers.json' });
for (const s of doc.steps) { s.why = 'SECRET reason'; s.edited = ['title']; s.pinned = true; s.status = 'proposed'; }
doc.steps[1].pictures = [{ file: 'pictures/plain.jpg', text: 'Here.', by: 'SECRET' }, { file: 'pictures/my photos/from the phone.jpg', text: '' }];
doc.steps[1].notes = [{ kind: 'warning', text: 'Mind the edge.', source: 'SECRET owner', confirmed: true }];
doc.steps[1].links = [{ url: 'https://example.com/docs?a=1&b=2', text: 'The driver', by: 'SECRET' }, { url: 'https://example.com/home/plain/' }, { url: 'javascript:alert(1)', text: 'SECRET' }];
doc.steps[2].flags = ['NOT HELD: the plate is loose', 'only a hint, SECRET'];
doc.cover = { links: [{ url: 'https://example.com/parts', text: 'Parts list', by: 'SECRET' }, { url: 'nowhere', text: 'SECRET' }], tips: ['Red is power.'], note: ' A first version. ', draft: 'SECRET', view: [-1, 0.5, 0.25] };
doc.cables = [{ id: 'power', name: 'Power cable', d: 3, colour: '#c8372d', on: doc.steps[0].parts[0].units[0], label: 'to the motor', points: [[0, 0, 0], [0, 0, 80]], 'new part': true, held: true, pair: '#22252b', twist: 20, 'plug at start': [5, 6, 7], 'plug at end': [5, 6, 9], 'plug colour': '#ece8dc', 'side at start': [1, 0, 0], 'side at end': [0, 1, 0], why: 'SECRET' }];
doc.steps[1].cables = ['power'];
fs.writeFileSync(at('steps.json'), JSON.stringify(doc, null, 1));
const web = path.join(scratch, 'web'), TITLE = 'Turntable <1> & "more"';
const args = { data, out: web, title: TITLE, logo: path.join(scratch, 'logo.svg'), logoText: 'A company', final: true };
const list = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => path.relative(d, path.join(x.parentPath, x.name)).split(path.sep).join('/')).sort();

if (only.includes('files')) {
  const r = makeWeb(args), files = list(web);
  const APP = ['apple-touch-icon.png', 'files.json', 'icon-192.png', 'icon-512.png', 'manifest.json', 'sw.js'];      // what is there for a browser that keeps or installs it
  ok('the folder holds the page, the steps, the model, the photos that are shown, and what a browser needs to keep or install it, nothing else', files.join('|') === [...APP, 'data/model/model.glb', 'data/model/parts.json', 'data/pictures/logo.svg', 'data/pictures/my photos/from the phone.jpg', 'data/pictures/plain.jpg', 'data/steps.json', 'index.html', 'player.js', 'style.css'].sort().join('|'), files.join('|'));
  const all = files.filter((f) => /\.(json|html)$/.test(f)).map((f) => fs.readFileSync(path.join(web, f), 'utf8')).join('\n');
  ok('nothing that is only for the review gets out', !all.includes('SECRET') && !/"(why|edited|pinned|source|confirmed|questions|answers|addedFrom|omitted|corrections)"/.test(all), (/.{40}(SECRET|"why"|"source"|"omitted").{40}/.exec(all) || [''])[0]);
  const s = load(path.join(web, 'data', 'steps.json')), parts = load(at('model', 'parts.json')), newParts = load(path.join(web, 'data', 'model', 'parts.json'));
  ok('--final: every step counts as checked', manualState(s).proposed === 0 && s.steps.every((x) => !x.flags));
  ok('the name and the logo are in the steps file, the name in the page, written safely', s.title === TITLE && s.logo.file === 'pictures/logo.svg' && s.logo.text === 'A company' && fs.readFileSync(path.join(web, 'index.html'), 'utf8').includes('<title>Turntable &lt;1&gt; &amp; &quot;more&quot; \u00b7 assembly manual</title>'));
  const plan = (d, p) => { const m = modelOf(p), x = buildPlan(d, m.units, m.mates); return JSON.stringify(x.steps.map((q) => ({ ...q, src: undefined }))) + JSON.stringify(x.problems); };
  ok('the page plans every step from it as from the work folder', plan(doc, parts) === plan(s, newParts));
  // keep it on a device, install it
  const names = load(path.join(web, 'files.json')).files, kept = files.filter((f) => !['sw.js', 'files.json'].includes(f));
  ok('the list of the files names every file with its size, but not itself and not the worker', Object.keys(names).sort().join('|') === kept.join('|') && kept.every((f) => names[f] === fs.statSync(path.join(web, f)).size), JSON.stringify(names));
  const head = (d) => fs.readFileSync(path.join(d, 'index.html'), 'utf8'), app = load(path.join(web, 'manifest.json'));
  ok('a browser that installs it gets its name, a short one that fits under an icon, its own folder and nothing above it', app.name === TITLE && app.short_name === 'Turntable' && app.start_url === './' && app.scope === './' && !('id' in app) && app.display === 'standalone' && [app.background_color, app.theme_color].every((c) => /^#[0-9a-f]{6}$/i.test(c)), JSON.stringify(app));
  const pixels = (d, f) => { const b = fs.readFileSync(path.join(d, f)); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };
  ok('and the icons, each as large as it is said to be; the page names both', app.icons.length === 4 && app.icons.every((i) => pixels(web, i.src) === i.sizes) && ['192x192', '512x512'].every((s) => ['any', 'maskable'].every((p) => app.icons.some((i) => i.sizes === s && i.purpose === p))) && pixels(web, 'apple-touch-icon.png') === '180x180' && head(web).includes('<link rel="manifest" href="manifest.json">') && head(web).includes('<link rel="apple-touch-icon" href="apple-touch-icon.png">'), JSON.stringify(app.icons));
  const icon = (w, h) => { const b = fs.readFileSync(path.join(web, 'icon-512.png')); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); const f = path.join(scratch, `icon ${w}x${h}.png`); fs.writeFileSync(f, b); return f; };
  const own0 = path.join(scratch, 'icon');
  makeWeb({ ...args, out: own0, icon: icon(600, 600) });
  const with1 = load(path.join(own0, 'manifest.json')).icons, files1 = list(own0);
  ok('--icon takes the place of all three', JSON.stringify(with1) === '[{"src":"icon.png","sizes":"600x600","type":"image/png"}]' && files1.includes('icon.png') && !files1.some((f) => /^(icon-|apple)/.test(f)) && head(own0).includes('<link rel="apple-touch-icon" href="icon.png">') && 'icon.png' in load(path.join(own0, 'files.json')).files, JSON.stringify([with1, files1]));
  ok('an icon that is no png, too small, or not square is refused, and nothing is written', refused({ ...args, out: own0, icon: path.join(scratch, 'logo.svg') }).includes('has to be a png') && refused({ ...args, out: own0, icon: path.join(scratch, 'none.png') }).includes('does not exist') && refused({ ...args, out: own0, icon: icon(256, 256) }).includes('at least 512') && refused({ ...args, out: own0, icon: icon(600, 512) }).includes('square') && list(own0).join() === files1.join());
  makeWeb({ ...args, out: own0 });
  ok('made again without it, the neutral ones are back and the other one is gone', list(own0).join('|') === files.join('|'));
  for (const f of APP) fs.rmSync(path.join(own0, f));
  ok('a folder from before there was any of this is still known as one of this tool, and made again', refused({ ...args, out: own0 }) === '' && list(own0).join('|') === files.join('|'));
  fs.writeFileSync(path.join(own0, 'icon.psd'), 'x');
  ok('but not one with a file of somebody else beside them', refused({ ...args, out: own0 }).includes('icon.psd'));
  const nameless = path.join(scratch, 'nameless');
  makeWeb({ data, out: nameless });
  ok('a manual without a name is installed as an assembly manual', load(path.join(nameless, 'manifest.json')).name === 'Assembly manual' && load(path.join(nameless, 'manifest.json')).short_name === 'Assembly', JSON.stringify(load(path.join(nameless, 'manifest.json'))));
  ok('the links of a step are handed on, url and text and nothing more', JSON.stringify(s.steps[1].links) === '[{"url":"https://example.com/docs?a=1&b=2","text":"The driver"},{"url":"https://example.com/home/plain/","text":"example.com/home/plain"}]' && s.steps.filter((x) => x.links).length === 1, JSON.stringify(s.steps[1].links));
  ok('so are the links and tips of the cover, the side its picture is seen from, its notice, and the cables', JSON.stringify(s.cover) === '{"links":[{"url":"https://example.com/parts","text":"Parts list"}],"tips":["Red is power."],"view":[-1,0.5,0.25],"note":"A first version."}' && s.cables.length === 1 && s.cables[0].label === 'to the motor' && s.cables[0]['new part'] === true && s.cables[0].held === true && s.steps[1].cables.join() === 'power'
    && JSON.stringify([s.cables[0].pair, s.cables[0].twist, s.cables[0]['plug at start'], s.cables[0]['plug at end'], s.cables[0]['plug colour'], s.cables[0]['side at start'], s.cables[0]['side at end']]) === '["#22252b",20,[5,6,7],[5,6,9],"#ece8dc",[1,0,0],[0,1,0]]', JSON.stringify([s.cover, s.cables]));
  ok('a photo that says where it was taken is reported, a plain one is not', r.notes.filter((n) => n.includes('GPS')).length === 1 && r.notes.some((n) => n.includes('from the phone.jpg')), r.notes.join('|'));
  ok('GPS is found in both byte orders, and only when there is some', saysWhere(photo(true, false)) && saysWhere(photo(true, true)) && !saysWhere(photo(false, true)) && !saysWhere(JPG));
  const list1 = exif(true, true), text = Buffer.from('<rdf:Description exif:GPSLatitude="45,48.9N"/>');
  ok('it is found in a webp and in a png, far behind in the file, and when it is written as text', saysWhere(webp(list1, 90000)) && saysWhere(png(exif(true, false), 90000)) && saysWhere(Buffer.concat([JPG, text])) && !saysWhere(webp(exif(false, true))) && !saysWhere(png(exif(false, false))) && !saysWhere(Buffer.from('EXIF eXIf Exif\0\0 and no list')));
  const planned = load(path.join(from, 'steps.json')), k = planned.steps.findIndex((x) => x.text.includes('M4\u00d712'));
  const sizes = (more) => { fs.writeFileSync(at('sizes.json'), JSON.stringify({ ...planned, steps: planned.steps.map((x, i) => (i === k ? { ...x, ...more(x) } : x)) })); return makeWeb({ ...args, steps: 'sizes.json', out: path.join(scratch, 'sizes') }).notes.filter((n) => n.includes('but its screws are')).join('|'); };
  const older = (x) => x.replace('M4\u00d712', 'M4\u00d716');
  ok('a text that names another screw than the step has is reported, one that names both is not', sizes((x) => ({ text: older(x.text), title: 'M4x16 screws' })) === `step ${k + 1}: its title says M4x16, but its screws are M4\u00d712. Correct the words in the review page|step ${k + 1}: its text says M4\u00d716, but its screws are M4\u00d712. Correct the words in the review page`
    && !sizes((x) => x) && !sizes((x) => ({ text: x.text + ' M4\u00d716 screws work as well.' })) && !sizes(() => ({ text: 'Turn them in.' })), sizes((x) => ({ text: older(x.text) })));
  const outs = [{ units: ['ISO 4762 M4x10-1'], from: [0, 0, 20], motion: 'slide', out: true }], takenOut = sizes((x) => ({ text: 'Take the M4\u00d710 screw out, then turn these in.', parts: [...x.parts, ...outs] }));
  ok('... nor one that names a screw the step takes out again', !takenOut && /M4\u00d710, but/.test(sizes(() => ({ text: 'Take the M4\u00d710 screw out, then turn these in.' }))), takenOut);
  ok('the doubt that --final hides is reported with its step', r.notes.some((n) => /1 step\(s\) still have an open doubt.*: 3$/.test(n)), r.notes.join('|'));
  const p = makeWeb({ ...args, final: false }), q = load(path.join(web, 'data', 'steps.json'));
  ok('without --final: still a proposal, with its real doubts, without the hints', manualState(q).proposed === doc.steps.length && manualState(q).doubts === 1 && q.steps[2].flags.length === 1 && p.notes.some((n) => n.includes('not approved')));
  // what it must not do
  const own = path.join(scratch, 'own'); fs.mkdirSync(own); fs.writeFileSync(path.join(own, 'thesis.txt'), 'x');
  ok('a folder with something else in it is left alone', refused({ ...args, out: own }).includes('thesis.txt') && list(own).join() === 'thesis.txt');
  ok('so is the work folder itself', refused({ ...args, out: data }).includes('is the work folder') && fs.existsSync(at('history', 'old.json')));
  // a site put together by hand: the page, and the work folder as its data
  const site = path.join(scratch, 'site'), inSite = path.join(site, 'data');
  fs.mkdirSync(path.join(inSite, 'pictures'), { recursive: true }); fs.cpSync(at('model'), path.join(inSite, 'model'), { recursive: true });
  for (const f of ['index.html', 'style.css', 'player.js']) fs.copyFileSync(path.join(web, f), path.join(site, f));
  fs.copyFileSync(at('pictures', 'plain.jpg'), path.join(inSite, 'pictures', 'plain.jpg'));
  fs.writeFileSync(path.join(inSite, 'steps.json'), JSON.stringify({ ...doc, steps: doc.steps.map((x) => ({ ...x, pictures: [{ file: 'pictures/plain.jpg', text: '' }] })) }));
  const siteWas = list(site).map((f) => f + fs.statSync(path.join(site, f)).size).join();
  ok('and a folder that holds the work folder as its data', refused({ ...args, data: inSite, out: site }).includes('holds the work folder') && list(site).map((f) => f + fs.statSync(path.join(site, f)).size).join() === siteWas);
  ok('nor does another manual go over it', refused({ ...args, out: site }).includes('did not make (data/steps.json)') && list(site).map((f) => f + fs.statSync(path.join(site, f)).size).join() === siteWas);
  fs.writeFileSync(path.join(web, 'data', 'mine.txt'), 'x');
  ok('and a made folder in which somebody put a file', refused(args).includes('data/mine.txt') && fs.existsSync(path.join(web, 'data', 'mine.txt')));
  fs.rmSync(path.join(web, 'data', 'mine.txt'));
  const mine = ['data/pictures/mine.psd', 'data/model/notes.txt'];
  for (const f of mine) fs.writeFileSync(path.join(web, f), 'x');
  const said = refused(args);
  ok('also beside its photos and its model', mine.every((f) => said.includes(f) && fs.existsSync(path.join(web, f))), said);
  for (const f of mine) fs.rmSync(path.join(web, f));
  const other = path.join(scratch, 'other'); fs.mkdirSync(path.join(other, 'data', 'pictures'), { recursive: true });
  fs.writeFileSync(path.join(other, 'index.html'), 'my holiday page');
  const bare = refused({ ...args, out: other });
  fs.writeFileSync(path.join(other, 'data', 'pictures', 'holiday.jpg'), 'x');
  ok('and somebody else\'s site that is laid out the same way', bare.includes('did not make') && refused({ ...args, out: other }).includes('holiday.jpg') && fs.readFileSync(path.join(other, 'index.html'), 'utf8') === 'my holiday page' && list(other).length === 2, bare);
  const whole = list(web).join();
  fs.rmSync(path.join(web, 'data'), { recursive: true });
  ok('a folder that lost its data in a run that was broken off is made again', refused(args) === '' && list(web).join() === whole);
  const bad = (change) => { const d = structuredClone(doc); change(d); fs.writeFileSync(at('bad.json'), JSON.stringify(d)); return refused({ ...args, steps: 'bad.json' }); };
  const before = list(web).join() + fs.readFileSync(path.join(web, 'data', 'steps.json'), 'utf8');
  ok('a missing photo stops it before anything is written', bad((d) => { d.steps[3].pictures = [{ file: 'pictures/gone.jpg', text: '' }]; }).includes('gone.jpg') && list(web).join() + fs.readFileSync(path.join(web, 'data', 'steps.json'), 'utf8') === before);
  ok('a photo from outside the folder pictures is refused', ['../secret.jpg', 'review/x.jpg', 'pictures/../../x.jpg', 'C:/x.jpg'].every((f) => bad((d) => { d.steps[3].pictures = [{ file: f, text: '' }]; }) !== ''));
  // the name and the logo in the steps file
  const firm = (logo, more = {}) => { fs.writeFileSync(at('firm.json'), JSON.stringify({ ...doc, title: ' Named ', logo })); return { ...args, steps: 'firm.json', out: path.join(scratch, 'firm'), title: '', logo: '', logoText: '', ...more }; };
  const made = (o) => { makeWeb(o); return load(path.join(o.out, 'data', 'steps.json')); };
  fs.copyFileSync(path.join(scratch, 'logo.svg'), at('pictures', 'firm.svg'));
  const mark = { file: 'pictures/firm.svg', text: 'The firm' }, named = made(firm(mark)), instead = made(firm(mark, { title: 'T', logo: args.logo, logoText: 'Another' }));
  ok('the name and the logo of the steps file are taken when none are given', named.title === 'Named' && JSON.stringify(named.logo) === '{"file":"pictures/logo.svg","text":"The firm"}' && instead.title === 'T' && instead.logo.text === 'Another', JSON.stringify([named.logo, instead.logo]));
  ok('that logo has to be a picture in the folder pictures', ['pictures/firm.svg', { file: 'steps.json' }, { file: 'pictures/../steps.json' }, { file: 'pictures/gone.png' }, { file: 'pictures' }].every((x) => refused(firm(x)).includes('logo')));
  fs.writeFileSync(path.join(scratch, 'text.svg.txt'), 'x');
  ok('a logo that is not there is not called a wrong kind of file, one of a wrong kind is', refused(firm(mark, { title: 'T', logo: 'my-logo.svg' })) === 'the logo my-logo.svg does not exist' && /my-dark\.png does not exist/.test(refused(firm(mark, { title: 'T', logo: args.logo, logoDark: 'my-dark.png' })))
    && /text\.svg\.txt cannot be read: it has to be a png, jpg, webp or svg file/.test(refused(firm(mark, { title: 'T', logo: path.join(scratch, 'text.svg.txt') }))), refused(firm(mark, { title: 'T', logo: 'my-logo.svg' })));
  fs.writeFileSync(path.join(scratch, 'firm.jpg'), photo(true, true)); fs.writeFileSync(at('pictures', 'Logo.jpg'), JPG); fs.writeFileSync(at('pictures', 'Big.JPG'), Buffer.concat([JPG, crypto.randomBytes(300000)]));
  const own1 = (file, more = {}) => { fs.writeFileSync(at('one.json'), JSON.stringify({ ...doc, steps: doc.steps.map((x, k) => (k ? { ...x, pictures: [] } : { ...x, pictures: [{ file, text: '' }] })) })); return { ...args, steps: 'one.json', out: path.join(scratch, 'one'), ...more }; };
  ok('a photo that would take the place of the logo is refused, however it is written', ['pictures/Logo.jpg', 'pictures//logo.jpg'].every((f) => refused(own1(f, { logo: path.join(scratch, 'firm.jpg') })).includes('the name the logo gets')));
  const round = [1, 2].map(() => refused(own1('pictures/gone/../plain.jpg')));
  ok('and one that is written the long way round does not stop the next run', round.join('') === '', round.join(' | '));
  const load1 = makeWeb(own1('pictures/plain.jpg')).first, load2 = makeWeb(own1('pictures/Big.JPG')).first;
  ok('photos do not count as loaded before the first step, whatever the case of their ending', Math.abs(load2 - load1) < 1000, `${load1} and ${load2}`);
  ok('a logo that says where it was taken is reported too', makeWeb(own1('pictures/plain.jpg', { logo: path.join(scratch, 'firm.jpg') })).notes.some((n) => /^the logo .*GPS/.test(n)));
  // places on a computer (made up; written in two pieces, so that a search for real ones does not stop here)
  const WIN = 'C:' + '\\Users\\Somebody', NIX = '/home' + '/some.body';
  const about = (texts, more = {}) => { fs.writeFileSync(at('paths.json'), JSON.stringify({ ...doc, steps: doc.steps.map((x, k) => ({ ...x, text: texts[k] || '' })) })); return makeWeb({ ...args, steps: 'paths.json', out: path.join(scratch, 'paths'), ...more }).notes.filter((n) => n.includes('names a place')); };
  const hits = about(['See https://example.com/home/docs, then go on.', `https://example.com\n${WIN}\\cad.step`, 'D:/cad/x.step', `at ${NIX}/x`, 'Turn it to A:\nthe mark', 'example.com/home/x says how']);
  ok('a path of a computer is reported, every one, and a web address is none', hits.length === 3 && ['Somebody', 'D:/cad', NIX].every((x, k) => hits[k].includes(x)), JSON.stringify(hits));
  fs.writeFileSync(path.join(scratch, 'ink.svg'), `<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 80 20" x:export-filename="${WIN}\\secret client\\logo.png"><rect width="80" height="20"/></svg>`);
  const ink = about([], { logo: path.join(scratch, 'ink.svg') });
  ok('also one in a logo', ink.length === 1 && ink[0].startsWith('data/pictures/logo.svg') && ink[0].includes('secret client') && about([]).length === 0, JSON.stringify(ink));
  // a shape no part uses: another part gets the shape of its neighbour, and its own stays behind in the file
  const glb = fs.readFileSync(at('model', 'model.glb')), jsonOf = (b) => JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
  const g = jsonOf(glb), uses = new Map();
  for (const x of g.nodes) if (x.mesh !== undefined) uses.set(x.mesh, (uses.get(x.mesh) || 0) + 1);
  const lone = g.nodes.findIndex((x) => uses.get(x.mesh) === 1), lost = g.nodes[lone].mesh;
  g.meshes[lost].name = 'SECRET shape';
  g.nodes[lone].mesh = g.nodes.find((x) => x.mesh !== undefined && x.mesh !== lost).mesh;
  const js = Buffer.from(JSON.stringify(g)), pad = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
  const old = Buffer.concat([glb.subarray(0, 8), u32(glb.length - glb.readUInt32LE(12) + pad.length), u32(pad.length), glb.subarray(16, 20), pad, glb.subarray(20 + glb.readUInt32LE(12))]);
  /** What a reader of the file gets for every part: name, place, colour and the numbers of its shape. */
  const shapes = (b) => {
    const j = jsonOf(b), bin = b.subarray(28 + b.readUInt32LE(12)), values = (k) => { const a = j.accessors[k], v = j.bufferViews[a.bufferView]; return [a.type, a.count, a.componentType, crypto.createHash('sha1').update(bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)).digest('hex')]; };
    return JSON.stringify(j.nodes.map((x) => [{ ...x, mesh: undefined }, x.mesh === undefined ? 0 : [j.meshes[x.mesh].name, j.meshes[x.mesh].primitives.map((p) => [j.materials[p.material], values(p.indices), Object.entries(p.attributes).map(([n, k]) => [n, values(k)])])]]));
  };
  const slim = readerModel(old), end = slim.length === slim.readUInt32LE(8) && jsonOf(slim).buffers[0].byteLength === slim.length - 28 - slim.readUInt32LE(12);
  ok('a shape that no part uses any more stays out of the model, everything else is as it was', readerModel(glb).equals(glb) && slim.length < old.length && end && !slim.includes('SECRET') && jsonOf(slim).meshes.length === g.meshes.length - 1 && shapes(slim) === shapes(old));
  ok('a logo without a name, a logo that is no picture', refused({ ...args, title: '' }).includes('--title') && refused({ ...args, logo: at('steps.json') }).includes('logo'));
  const cli = (...a) => { const c = spawnSync(process.execPath, [path.join(here, 'make_web.mjs'), ...a], { encoding: 'utf8' }); return [c.status, c.stdout + c.stderr]; };
  const good = cli('--data', data, '--out', path.join(scratch, 'cli'), '--title', 'T'), wrong = cli('--data', data, '--titel', 'T'), none = cli(), help = cli('--help');
  ok('the command line: makes it, names a misspelt option, asks for the manual, explains itself', good[0] === 0 && /\b14 files\b/.test(good[1]) && wrong[0] === 1 && wrong[1].includes('--titel') && none[0] === 1 && none[1].includes('--data') && help[0] === 0 && help[1].includes('--final'), JSON.stringify([good, wrong[1], none[1]]));
}

if (only.includes('page')) {
  const servers = [];
  const site = async (o) => { const r = makeWeb(o), s = await listen(createServer({ dist: r.out, data: path.join(r.out, 'data'), readOnly: true })); servers.push(s.server); return s.url; };
  const url = await site(args);
  const browser = await launch((t) => { console.error('test_web: ' + t); process.exit(1); });
  const shots = opt('shots'); if (shots) fs.mkdirSync(shots, { recursive: true });
  const errors = [];
  const open = async (viewport, hash = '', more = {}, at = url, before = null) => {
    const page = await (await browser.newContext({ viewport, ...more })).newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', (e) => errors.push(String(e)));
    page.on('response', (r) => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
    if (before) await before(page);
    await page.goto(at + '/' + hash);
    await page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 60000 });
    return page;
  };
  const st = (page) => page.evaluate(() => window.__player.state());
  const text = (page, sel) => page.locator(sel).innerText();
  const seen = (page, sel) => page.locator(sel).isVisible();
  try {
    let page = await open({ width: 1440, height: 900 });
    ok('the manual opens with its cover: name, logo, steps and chapters', (await st(page)).card === '' && (await text(page, '#ccTitle')) === TITLE && await seen(page, '#ccLogo') && (await page.locator('#ccLogo').getAttribute('alt')) === 'A company' && /14 steps . 3 chapters/i.test(await text(page, '#ccKicker')), await text(page, '#ccBox'));
    ok('the notice of the manual stands on its cover', await seen(page, '#ccNote') && (await text(page, '#ccNote')) === 'A first version.', await text(page, '#ccBox'));
    ok('its name is on the tab and in the bar', (await page.title()) === TITLE + ' \u00b7 assembly manual' && (await text(page, '#docName')) === TITLE);
    // a link that asks for the review, or for the steps of somebody else: this folder shows its own manual
    const asked = [], stranger = http.createServer((q, r) => { asked.push(q.url); r.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); r.end(JSON.stringify({ ...doc, title: 'STRANGER' })); }).listen(0, '127.0.0.1');
    servers.push(stranger);
    await new Promise((done) => stranger.once('listening', done));
    const lured = await open({ width: 1200, height: 800 }, `?review=1&auto=0&steps=http://127.0.0.1:${stranger.address().port}/steps.json`);
    ok('no link can open the review in it or put other steps there', asked.length === 0 && (await lured.title()) === TITLE + ' \u00b7 assembly manual' && (await text(lured, '#ccTitle')) === TITLE && !(await seen(lured, '#rvBar')) && !(await lured.evaluate(() => document.body.classList.contains('review'))), asked.join() + ' ' + await lured.title());
    await lured.context().close();
    ok('no mark of a proposal anywhere', !(await seen(page, '#manualState')) && !(await seen(page, '#stepMark')) && !(await page.locator('body').innerText()).toLowerCase().includes('propos'));
    const total = (await page.locator('#ccParts .qty').allTextContents()).reduce((n, t) => n + parseInt(t, 10), 0);
    const placed = new Set(doc.steps.flatMap((s) => [...s.parts.flatMap((p) => p.units), ...(s.cables || [])])).size;
    ok('it lists every part once, and every tool', total === placed && (await page.locator('#ccTools span').count()) === new Set(doc.steps.flatMap((s) => s.tools || [])).size, `${total} of ${placed}`);
    if (shots) await page.screenshot({ path: path.join(shots, 'cover.png') });
    const hash = () => page.evaluate(() => location.hash);
    const plain = await hash();
    await page.reload();
    await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 });
    ok('the address of the cover names no step: loaded again, the cover is there again', plain === '' && (await st(page)).card === '' && await seen(page, '#ccLogo'), plain);
    // the keyboard
    const tabs = async (n) => { const ids = new Set(); for (let k = 0; k < n; k++) { await page.keyboard.press('Tab'); ids.add(await page.evaluate(() => { const e = document.activeElement; return e.closest('#drawer') ? 'drawer' : e.id || e.tagName; })); } return [...ids]; };
    const onCover = await tabs(14);
    ok('Tab stays out of what the cover hides', onCover.includes('ccGo') && onCover.includes('next') && !['gl', 'homeBtn', 'fsBtn', 'resetView'].some((x) => onCover.includes(x)), onCover.join());
    await page.click('#menuBtn');
    const inContents = await tabs(26);
    ok('and with the contents open it stays in them', inContents.includes('drawer') && inContents.every((x) => ['drawer', 'BODY'].includes(x)), inContents.join());
    await page.keyboard.press('Escape');
    ok('Escape closes the contents, the cover behind them stays', !(await seen(page, '#drawer')) && (await st(page)).card === '' && (await text(page, '#ccGo')) === 'Start' && await page.evaluate(() => document.activeElement.id) === 'menuBtn');
    await page.keyboard.press('ArrowLeft');
    ok('nothing comes before the cover', (await st(page)).card === '');
    await page.click('#ccGo');
    ok('Start goes on to the first chapter, step 1 waits', (await st(page)).card === 'base' && (await st(page)).step === 0 && !(await st(page)).playing && !(await seen(page, '#ccLogo')) && (await text(page, '#ccGo')) === 'Start this chapter');
    await page.click('#ccGo');
    ok('and from there to step 1', (await st(page)).card === null && (await st(page)).playing && (await hash()) === '#step=' + doc.steps[0].id);
    await page.click('#next'); await page.click('#next');
    await page.click('#menuBtn');
    ok('the contents offer the parts and tools first', (await page.locator('#toc button').first().innerText()) === 'All parts and tools');
    await page.locator('#toc button').first().click();
    ok('opened from the contents, the cover leads back', (await st(page)).card === '' && (await text(page, '#ccGo')) === 'Back to the steps');
    await page.click('#ccGo');
    ok('to the step one was on', (await st(page)).card === null && (await st(page)).step === 2);
    await page.click('#homeBtn');
    ok('the house leads to the cover', (await st(page)).card === '' && (await st(page)).step === 0 && (await text(page, '#ccGo')) === 'Start');
    await page.keyboard.press('Escape');
    ok('Escape goes on, as Start does', (await st(page)).card === 'base');
    await page.locator('#next').click();
    ok('so does Next', (await st(page)).card === null && (await st(page)).step === 0);
    // the parts and tools, opened while a card holds its step at the start
    const parts = async () => { await page.click('#menuBtn'); await page.locator('#toc .tocNeed').click(); };
    page = await open({ width: 1440, height: 900 });
    await parts();
    await page.click('#ccGo');
    const biggest = await text(page, '#ccGo');
    await page.click('#ccGo');
    const first = await st(page);
    await page.click('#ccGo');
    ok('opened over the first cover, they lead back to it, it to the card of the first chapter, and that to a step that plays', biggest === 'Start' && first.card === 'base' && first.step === 0 && (await st(page)).card === null && (await st(page)).playing, JSON.stringify(first));
    const mod = doc.steps.findIndex((s) => s.chapter === 'motor-module'), toMod = async () => { await page.evaluate((i) => window.__player.go(i - 1), mod); await page.click('#next'); };
    await toMod();
    await parts();
    await page.click('#ccGo');
    const back = await st(page), word = await text(page, '#ccGo');
    await page.click('#ccGo');
    ok('opened over the card of a chapter, that card comes back', back.card === 'motor-module' && back.step === mod && word === 'Start this chapter' && (await st(page)).step === mod && (await st(page)).playing, JSON.stringify([back, word]));
    await toMod();
    await parts();
    await page.click('#next');
    ok('Next does not jump over the step that waits', (await st(page)).card === 'motor-module' && (await st(page)).step === mod);
    await page.click('#menuBtn');
    await page.locator('#toc h3 button', { hasText: 'Top' }).click();
    const top = (await st(page)).card;
    await page.keyboard.press('Escape');
    const again = await st(page);
    await page.click('#menuBtn');
    await page.locator('#toc h3 button', { hasText: 'Drive motor module' }).click();
    await page.keyboard.press('Escape');
    ok('nor does the card of another chapter, or its own, leave it frozen', top === 'top' && again.card === 'motor-module' && (await st(page)).card === null && (await st(page)).step === mod && (await st(page)).playing, JSON.stringify([top, again]));
    page = await open({ width: 1440, height: 900 }, '#step=' + doc.steps[1].id);
    ok('a link to a step opens there, without the cover', (await st(page)).card === null && (await st(page)).step === 1);
    ok('its photos and its warning are there', (await page.waitForFunction(() => [...document.querySelectorAll('#photos img')].length === 2 && [...document.querySelectorAll('#photos img')].every((i) => i.naturalWidth > 0), null, { timeout: 10000 }).then(() => true, () => false)) && (await text(page, '#notes')).includes('Mind the edge.'));
    // without a logo; with a chapter that not everybody builds
    const extra = structuredClone(doc), late = extra.steps.splice(2, 2);
    extra.chapters.splice(1, 0, { id: 'extra', title: 'Extra', context: ['base'], optional: 'Only if you want it.' });
    extra.chapters.find((c) => c.id === 'top').context.push('extra');
    late.forEach((s) => { s.chapter = 'extra'; });
    extra.steps.splice(2, 0, ...late);
    fs.writeFileSync(at('extra.json'), JSON.stringify(extra));
    const noLogo = await site({ ...args, steps: 'extra.json', logo: '', out: path.join(scratch, 'extra') }), high = [];
    for (const [width, height] of [[1440, 900], [1920, 1080], [820, 1180], [360, 640]]) {
      page = await open({ width, height }, '', {}, noLogo);
      high.push(await page.evaluate(() => Math.round(document.querySelector('#ccGo').getBoundingClientRect().height)));
      if (shots) await page.screenshot({ path: path.join(shots, `no_logo_${width}.png`) });
      if (width > 360) await page.context().close();
    }
    ok('without a logo Start is a button, not a block', !(await seen(page, '#ccLogo')) && high.every((h) => h >= 40 && h < 60), high.join());
    const marked = (await page.locator('#ccParts li').evaluateAll((l) => l.map((x) => x.textContent))).filter((t) => t.includes('optional'));
    ok('the cover says which parts are only for an optional chapter', marked.length === 2 && marked.some((t) => /^2 \u00d7.*1 of them optional$/.test(t)) && marked.some((t) => /^1 \u00d7.*optional$/.test(t) && !t.includes('of them')), JSON.stringify(marked));
    // a chapter that is built instead of another keeps saying so for readers: their cover leaves its parts out
    const swap = structuredClone(extra), kept = swap.chapters.find((c) => c.id === 'extra');
    kept['instead of'] = ['base'];
    kept.secret = 1;
    const forReaders = readerSteps(swap, { final: true }).chapters.find((c) => c.id === 'extra');
    ok('the steps file for readers keeps what a chapter is built instead of, and nothing it does not know', JSON.stringify(forReaders['instead of']) === '["base"]' && forReaders.optional === 'Only if you want it.' && !('secret' in forReaders), JSON.stringify(forReaders));
    await page.evaluate(() => { document.querySelector('#ccBox').scrollTop = 1e6; });
    const down = await page.evaluate(() => document.querySelector('#ccBox').scrollTop);
    await page.click('#ccGo');
    ok('a card opens at its top, also after the cover was scrolled', down > 50 && (await page.evaluate(() => document.querySelector('#ccBox').scrollTop)) === 0, String(down));
    // while the model is on its way
    const look = (p) => p.evaluate(() => ['#menuBtn', '#next'].map((s) => { const e = document.querySelector(s); return [!!e.closest('[inert]'), getComputedStyle(e).opacity].join(); }).join('|') + '|' + document.querySelector('#loadingFill').style.width);
    let before = null;
    page = await open({ width: 1440, height: 900 }, '', {}, url, async (p) => {
      await p.route('**/model.glb', async (r) => {
        before = await look(p);
        await r.fulfill({ path: path.join(web, 'data', 'model', 'model.glb'), headers: { 'X-File-Size': '1000' } });      // as a packed file does: more arrives than was announced
      });
    });
    const after = await look(page);
    ok('the buttons are grey until they do something, and the bar is never more than full', before === 'true,0.4|true,0.4|' && after === 'false,1|false,1|100%', JSON.stringify([before, after]));
    for (const [name, viewport, more] of [['laptop', { width: 1280, height: 640 }, {}], ['narrow window', { width: 1024, height: 768 }, {}], ['tablet', { width: 820, height: 1180 }, { hasTouch: true }], ['tablet with bars', { width: 810, height: 860 }, { hasTouch: true }], ['low window', { width: 1024, height: 600 }, {}], ['phone', { width: 360, height: 640 }, { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }], ['phone on its side', { width: 740, height: 360 }, { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }], ['small phone on its side', { width: 568, height: 320 }, { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }]]) {
      page = await open(viewport, '', more);
      const see = await page.evaluate(() => {
        const box = document.querySelector('#ccBox').getBoundingClientRect(), go = document.querySelector('#ccGo').getBoundingClientRect(), stage = document.querySelector('#stage').getBoundingClientRect();
        const top = document.elementFromPoint(go.x + go.width / 2, go.y + go.height / 2);
        const under = ['#ccTitle', '#ccPic'].filter((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.width && r.bottom > go.top + 1 && r.top < go.bottom && r.right > go.left && r.left < go.right; });
        return { under: under.join(), start: top && top.id === 'ccGo', inside: box.left >= stage.left - 1 && box.right <= stage.right + 1, wide: document.documentElement.scrollWidth <= innerWidth };
      });
      if (shots) await page.screenshot({ path: path.join(shots, `cover_${name.replace(/ /g, '_')}.png`) });
      await page.evaluate(() => { for (const s of ['#ccBox', '#ccCols']) document.querySelector(s).scrollTop = 1e6; });
      const last = await page.evaluate(() => { const b = document.querySelector('#ccGo'), go = b.getBoundingClientRect(), edge = parseFloat((/(\d+)px\s*$/.exec(getComputedStyle(b).boxShadow) || [0, 0])[1]), r = [...document.querySelectorAll('#ccTools span')].pop().getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!e && e.closest('#ccTools') !== null && !(r.bottom > go.top - edge && r.right > go.left - edge && r.left < go.right + edge); });
      if (shots) await page.screenshot({ path: path.join(shots, `cover_${name.replace(/ /g, '_')}_end.png`) });
      ok(`cover on a ${name}: Start is in reach and covers neither the name nor the picture, nothing sticks out, the last tool can be scrolled to and is whole`, see.start && !see.under && see.inside && see.wide && last, JSON.stringify({ ...see, last }));
      await page.context().close();
    }
    ok('no errors in the page', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally { await browser.close(); for (const s of servers) s.close(); }
}
console.log(`\n${count - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
