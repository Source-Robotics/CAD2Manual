// Make the folder for a web site: the page and one manual, as its readers see it.
//
//   node tools/make_web.mjs --data <dir> [options]
//     --data <dir>       work folder with model/ and the steps file                       (required)
//     --steps <file>     steps file inside the work folder                                (default steps.json)
//     --out <dir>        the folder that is made                                          (default <data>/out/web)
//     --title <text>     the manual's name: on the cover, in the bar and on the browser's tab   (default: "title" of the
//                        steps file; without a name the manual opens with its first chapter, not with a cover)
//     --logo <file>      a logo for the cover: png, jpg, webp or svg                       (default: "logo" of the steps file)
//     --logo-dark <file> the same logo in a light colour with a transparent background,
//                        for the dark page                                                (default: "dark" of that logo; without
//                        one the logo stands on a light plate there)
//     --logo-text <text> what the logo says, for readers who cannot see it                (default: "text" of that logo)
//     --icon <file>      the picture of the manual on a phone or a desktop where somebody installs it like an app: a square png of
//                        at least 512 x 512, without transparent places                   (default: a neutral one)
//     --final            show no "proposal" marks and no open doubts, whatever the steps file says
//     --serve <port>     then hand the folder out on this computer, to look at it (0 = any free port); Ctrl+C ends it
//
// What is in the folder:
//     index.html, style.css, player.js                 the page
//     data/steps.json                                  the steps, without what is only for the review: why a step is where it is,
//                                                      your questions, answers and remarks, who wrote a note
//     data/model/model.glb, data/model/parts.json      the 3D model without shapes that no part uses any more, and of the
//                                                      parts list only what the page reads
//     data/pictures/...                                your own photos that a step shows, and the logo
//     lang/<code>.json, data/lang/<code>.json          for each language in "languages" of the steps file: what the page itself says
//                                                      in it, and the texts of the manual, those that are still in it (see
//                                                      player/src/lang.js). Without the second file the language is left out
//     manifest.json, icon-192.png, icon-512.png,       its name, colours and icons for a browser that offers to install it
//       apple-touch-icon.png                           (with --icon: icon.png instead of the three)
//     sw.js, files.json                                for readers who keep the manual on their device, to open it without internet: the
//                                                      worker that hands it out there, and the list of the files with their sizes.
//                                                      A page or steps file that you change afterwards is fine: only the names have to be right
// Nothing else of the work folder goes along. The folder is plain files: any web server can hand it out. A second run makes it
// again; a folder that holds anything else is left alone.
//
// Everybody who can open the page can also save the 3D model from it.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildPlayer, createServer, listen, started } from '../player/serve.mjs';
import { compared, isCode, languageFor, languageProblems, languagesOf, nameOf, readerTexts, say, speaking, textsToTranslate, word } from '../player/src/lang.js';
import { coverNote, coverView, linksOf, manualState, otherSizes, seriousFlags } from '../player/src/plan.js';
import { aboutProblems, readerAbout } from '../player/src/about.js';
import { GROUNDS, OF_A_MANUAL, THEMES, cleanLook, lookProblems } from '../player/src/look.js';
import { pictureData } from './browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PAGE = ['index.html', 'style.css', 'player.js', 'sw.js'];
const ICONS = ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png'], OWN_ICON = 'icon.png', LIST = 'files.json', APP = 'manifest.json';
const BESIDE = [...ICONS, OWN_ICON, LIST, APP];                                   // what else this tool puts beside the page: in one run or another
const pick = (from, names) => Object.fromEntries(names.filter((n) => from[n] !== undefined).map((n) => [n, from[n]]));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** The steps file for readers. Only what the page shows is named here: a field that comes later stays out until it is added. */
export function readerSteps(doc, { final = false, title = '', logo = null, files = null, languages = languagesOf(doc).all.slice(1) } = {}) {
  const steps = doc.steps.map((s) => {
    const r = pick(s, ['id', 'chapter', 'title', 'text', 'parts', 'camera', 'show', 'places', 'cables', 'tools', 'closeup', 'turn']);
    if (isObject(r.closeup)) r.closeup = pick(r.closeup, ['units']);
    if (Array.isArray(s.notes)) r.notes = s.notes.map((n) => pick(n, ['kind', 'text']));
    if (Array.isArray(s.pictures)) r.pictures = s.pictures.map((p) => pick(p, ['file', 'text']));
    if (linksOf(s).length) r.links = linksOf(s).map((x) => pick(x, ['url', 'text']));
    r.status = final || s.status === 'approved' ? 'approved' : 'proposed';
    if (r.status !== 'approved') r.flags = seriousFlags(s).map((x) => x.flag);
    return r;
  });
  const { own } = languagesOf(doc);
  const out = { version: doc.version, ...(own === 'en' ? {} : { language: own }), ...(languages.length ? { languages } : {}), ...(title ? { title } : {}), ...(logo ? { logo } : {}), model: 'model/model.glb', ...readerAbout(doc, files) };      // files: the CAD file names the model has
  const look = cleanLook(doc.look, OF_A_MANUAL);
  if (Object.keys(look).length) out.look = look;
  const tips = isObject(doc.cover) && Array.isArray(doc.cover.tips) ? doc.cover.tips : [], links = isObject(doc.cover) ? linksOf(doc.cover).map((x) => pick(x, ['url', 'text'])) : [];
  const view = coverView(doc);                         // the side the finished machine is seen from, when the manual says one
  const note = coverNote(doc);                         // the notice at the top of the first page
  if (tips.length || links.length || view || note) out.cover = { ...(links.length ? { links } : {}), ...(tips.length ? { tips } : {}), ...(view ? { view } : {}), ...(note ? { note } : {}) };
  return { ...out, ...pick(doc, ['names']), chapters: (doc.chapters || []).map((c) => pick(c, ['id', 'title', 'context', 'result', 'optional', 'instead of'])), steps,
    ...(Array.isArray(doc.cables) ? { cables: doc.cables.map((c) => pick(c, ['id', 'name', 'd', 'colour', 'pair', 'twist', 'plug at start', 'plug at end', 'plug colour', 'side at start', 'side at end', 'on', 'label', 'label at', 'continues', 'instead of', 'new part', 'held', 'points'])) } : {}) };
}

/** The table of a manual for readers: of its texts only those that are still said. why: what the one in the work folder has beside them is not for everybody. */
const readerTable = (table, said) => ({ ...pick(table, ['language', 'name', 'note', 'checked']), texts: Object.fromEntries(Object.entries(table.texts).filter(([k, v]) => said.has(k) && typeof v === 'string')) });

/** parts.json for readers: what the page reads. */
export function readerParts(parts) {
  return {
    ...pick(parts, ['units_of_length', 'cadUp', 'rootMatrix']),
    units: (parts.units || []).map((u) => pick(u, ['id', 'file', 'config', 'kind', 'box', 'centre'])),
    mates: (parts.mates || []).map((m) => ({ type: m.type, a: pick(m.a || {}, ['unit', 'point', 'dir']), b: pick(m.b || {}, ['unit', 'point', 'dir']) })),
  };
}

/** Does this photo say where it was taken? A phone writes that into every picture, and a web page hands it on. */
export function saysWhere(bytes) {
  if (bytes.includes('GPSLatitude', 0, 'latin1')) return true;                    // as text, the way picture programs write it (XMP)
  const values = (t) => {                                                         // t: a list of EXIF values. Does it hold a place?
    const order = t.toString('latin1', 0, 4), little = order === 'II*\0';
    if (!little && order !== 'MM\0*') return false;
    const u16 = (p) => (p + 2 <= t.length ? (little ? t.readUInt16LE(p) : t.readUInt16BE(p)) : 0);
    const u32 = (p) => (p + 4 <= t.length ? (little ? t.readUInt32LE(p) : t.readUInt32BE(p)) : 0);
    const dir = u32(4), n = u16(dir);
    for (let k = 0; k < n; k++) if (u16(dir + 2 + 12 * k) === 0x8825) return u16(u32(dir + 10 + 12 * k)) > 0;       // the list of GPS values, and it is not empty
    return false;
  };
  for (const [mark, skip] of [['Exif\0\0', 6], ['EXIF', 8], ['eXIf', 4]]) {        // how the list is announced in a jpg, a webp (its length comes in between) and a png
    for (let at = bytes.indexOf(mark, 0, 'latin1'); at >= 0; at = bytes.indexOf(mark, at + 4, 'latin1')) if (values(bytes.subarray(at + skip))) return true;
  }
  return false;
}

/**
 * The model for readers: without the shapes that no part uses. A part that a correction took out or replaced leaves its shape in
 * the file; the page never shows it, but everybody who saves the file would have it.
 */
export function readerModel(bytes) {
  if (bytes.length < 20 || bytes.toString('latin1', 0, 4) !== 'glTF') throw new Error('the model is not a binary glTF file');
  const n = bytes.readUInt32LE(12), g = JSON.parse(bytes.toString('utf8', 20, 20 + n));
  const used = [...new Set((g.nodes || []).map((x) => x.mesh).filter((m) => m !== undefined))].sort((a, b) => a - b);
  if (used.length === (g.meshes || []).length || g.images || g.skins || g.animations || g.extensionsUsed) return bytes;      // nothing to take out, or a file that these tools did not write
  const bin = bytes.subarray(28 + n, 28 + n + bytes.readUInt32LE(20 + n)), accessors = [], bufferViews = [], chunks = [], newOf = new Map();
  let at = 0;
  const once = (list, k, make) => { const key = (list === accessors ? 'a' : 'v') + k; if (!newOf.has(key)) { const x = make(); newOf.set(key, list.length); list.push(x); } return newOf.get(key); };
  const view = (k) => once(bufferViews, k, () => {
    const v = g.bufferViews[k], from = v.byteOffset || 0, pad = (4 - v.byteLength % 4) % 4, x = { ...v, byteOffset: at };
    chunks.push(bin.subarray(from, from + v.byteLength), Buffer.alloc(pad));
    at += v.byteLength + pad;
    return x;
  });
  const values = (k) => once(accessors, k, () => { const a = { ...g.accessors[k] }; if (a.bufferView !== undefined) a.bufferView = view(a.bufferView); return a; });
  g.meshes = used.map((m) => ({ ...g.meshes[m], primitives: g.meshes[m].primitives.map((p) => ({ ...p, attributes: Object.fromEntries(Object.entries(p.attributes).map(([a, k]) => [a, values(k)])), ...(p.indices === undefined ? {} : { indices: values(p.indices) }) })) }));
  for (const x of g.nodes) if (x.mesh !== undefined) x.mesh = used.indexOf(x.mesh);
  Object.assign(g, { accessors, bufferViews, buffers: [{ byteLength: at }] });
  const text = Buffer.from(JSON.stringify(g)), json = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]), head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + at, 8); head.writeUInt32LE(json.length, 12); head.write('JSON', 16, 'latin1');
  mid.writeUInt32LE(at, 0); mid.write('BIN\0', 4, 'latin1');
  return Buffer.concat([head, json, mid, ...chunks]);
}

/** What a browser needs to offer the manual as an app: its name, its own folder and nothing above it, its colours and its icons. */
function appOf(name, look, icon, language) {
  const theme = look.theme === 'dark' ? 'dark' : 'light', whole = name || say('Assembly manual'), words = whole.split(/\s+/);
  let short = '';                                    // under an icon there is room for about 12 letters: the first words that fit
  for (const w of words) { if ((short + ' ' + w).trim().length > 12) break; short = (short + ' ' + w).trim(); }
  const icons = icon ? [{ src: OWN_ICON, sizes: `${icon.size}x${icon.size}`, type: 'image/png' }]
    : [192, 512].flatMap((n) => ['any', 'maskable'].map((purpose) => ({ src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose })));
  return { ...(language === 'en' ? {} : { lang: language }), name: whole, short_name: short || words[0].slice(0, 12), start_url: './', scope: './', display: 'standalone', background_color: GROUNDS[theme].ground, theme_color: THEMES[theme].panel, icons };
}

/** The size of an icon: { bytes, size }, or a sentence that says what is wrong with it. */
function iconOf(file) {
  if (!fs.existsSync(path.resolve(file))) return `the icon ${file} does not exist`;
  let b = null;
  try { b = fs.readFileSync(path.resolve(file)); } catch { /* said below */ }
  if (!b || b.length < 24 || b.toString('latin1', 1, 4) !== 'PNG') return `the icon ${file} cannot be read: it has to be a png file`;
  const size = b.readUInt32BE(16), high = b.readUInt32BE(20);
  return size !== high || size < 512 ? `the icon ${file} is ${size} x ${high}: it has to be square, and at least 512 x 512` : { bytes: b, size };
}

/** The places on a computer that a text names, each once. A web address is none, with or without its https. */
function places(text) {
  const web = /https?:\/\/[^\s"<>]+|(?<![\w./\\-])[\w-]+(?:\.[\w-]+)+\/[^\s"<>]*/g;
  const place = /(?<![A-Za-z])[A-Za-z]:(?:\\|\/(?!\/))[^"<\r\n]{1,60}|\/(?:Users|home)\/[^"<\r\n]{1,60}/g;
  return [...new Set(text.replace(web, '').match(place) || [])];
}
/** Every name and every text in a JSON file, one below the other: as they are read, not as the file writes them. */
function textsIn(json) {
  const all = [];
  JSON.parse(json, (k, v) => { all.push(k); if (typeof v === 'string') all.push(v); return v; });
  return all;
}

/** Make the folder. -> { out, title, steps, files, bytes, first, languages, notes }. Throws one sentence when it cannot. */
export function makeWeb({ data, steps = 'steps.json', out = null, title = '', logo = '', logoDark = '', logoText = '', icon = '', final = false, dist = path.join(here, '..', 'player', 'dist') }) {
  const stop = (text) => { throw new Error(text); };
  data = path.resolve(data);
  const stepsPath = path.resolve(data, steps);
  if (!stepsPath.startsWith(data + path.sep)) stop(`--steps must name a file inside the work folder, got "${steps}"`);
  const read = (file) => {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { stop(`${file} cannot be read`); }
    try { return JSON.parse(text); } catch (e) { return stop(`${file} is not valid JSON: ${e.message}`); }
  };
  const doc = read(stepsPath);
  if (!isObject(doc) || !Array.isArray(doc.steps) || !doc.steps.length) stop(`${stepsPath} has no steps`);
  const home = path.dirname(stepsPath);
  const glb = path.resolve(home, doc.model || 'model/model.glb');
  if (!fs.existsSync(glb)) stop(`the model ${glb} does not exist`);
  const parts = read(path.join(path.dirname(glb), 'parts.json'));

  // ---- where it goes: a new or empty folder, or one that this tool made
  out = path.resolve(out || path.join(data, 'out', 'web'));
  const real = (p) => { try { return fs.realpathSync.native(p) + path.sep; } catch { return p + path.sep; } };
  if (real(data).startsWith(real(out))) stop(`${out} ${real(data) === real(out) ? 'is' : 'holds'} the work folder, which would be replaced. Choose another folder with --out`);
  if (fs.existsSync(out)) {
    if (!fs.statSync(out).isDirectory()) stop(`${out} is a file, not a folder`);
    let was = null, ours = false;
    try { was = JSON.parse(fs.readFileSync(path.join(out, 'data', 'steps.json'), 'utf8')); } catch { /* a run that was broken off */ }
    try { ours = fs.readFileSync(path.join(out, 'player.js'), 'latin1').startsWith('/*! CAD2Manual'); } catch { /* not made here */ }
    const shown = [...(was && Array.isArray(was.steps) ? was.steps : []).flatMap((s) => (s && s.pictures) || []), was && was.logo, was && was.logo && { file: was.logo.dark }].filter((p) => p && p.file).map((p) => path.posix.normalize('data/' + p.file));
    const before = was ? languagesOf(was).all : [], table = /^(data\/)?lang\/([\w-]+)\.json$/;
    const tongue = (f) => { const [, , code] = table.exec(f) || []; return !!code && before.some((c) => c.split('-')[0] === code.split('-')[0]); };      // the page of a manual in "de-AT" may speak with the table "de"
    const whole = isObject(was) && ('questions' in was || 'answers' in was);      // the steps file of a work folder, not the one for readers
    const made = new Set([...PAGE, ...BESIDE, ...(whole ? [] : ['data/steps.json']), 'data/model/model.glb', 'data/model/parts.json', ...shown].map((f) => f.toLowerCase()));
    const there = [];                                // every file; a link counts as a file, whatever it leads to
    const list = (dir, name) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory() && (name || e.name === 'data' || e.name === 'lang')) list(path.join(dir, e.name), name + e.name + '/'); else there.push(name + e.name);      // another folder beside these two: its name is enough
      }
    };
    list(out, '');
    const other = there.filter((f) => !made.has(f.toLowerCase()) && (whole || !tongue(f)));
    if (other.length || (there.length && !ours)) stop(`${out} holds something this tool did not make${other.length ? ` (${other.slice(0, 3).join(', ')})` : ''}. Choose a new folder with --out`);
  }

  // ---- read everything first, so that nothing half made is left behind
  const notes = [];
  const files = new Map([['player.js', null], ['data/steps.json', null]]);      // name in the folder -> bytes. These two are written first: a run that was broken off is known by them
  for (const f of PAGE) { try { files.set(f, fs.readFileSync(path.join(dist, f))); } catch { stop(`the page is not built: ${path.join(dist, f)} is missing`); } }
  // the languages: what the page says in each, and what somebody has made of the texts of this manual. "de-AT" speaks with the table "de", as in the page
  const isTable = (t) => isObject(t) && isObject(t.texts), { own, all: wanted } = languagesOf(doc), tables = new Map(), spoken = new Map();
  const ready = fs.existsSync(path.join(dist, 'lang')) ? fs.readdirSync(path.join(dist, 'lang')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : [];
  notes.push(...languageProblems(doc));
  for (const code of wanted) {
    if (code !== own) {
      let t = null, why = 'has no "texts"';
      try { t = JSON.parse(fs.readFileSync(path.join(home, 'lang', code + '.json'), 'utf8').replace(/^\ufeff/, '')); } catch (e) { why = e.code === 'ENOENT' ? 'is missing' : 'cannot be read: ' + e.message; }
      if (!isTable(t)) { notes.push(`${nameOf(code)} is left out: lang/${code}.json ${why}`); continue; }
      tables.set(code, t);
    }
    const near = languageFor([code], { own: '', all: ready });
    if (!near) { if (code.split('-')[0] !== 'en') notes.push(`the page itself does not speak ${nameOf(code)} yet: its buttons and labels are English there`); continue; }
    const bytes = fs.readFileSync(path.join(dist, 'lang', near + '.json'));
    spoken.set(code, JSON.parse(bytes.toString('utf8')));
    files.set(`lang/${near}.json`, bytes);
  }
  const inOwn = (run) => speaking(spoken.has(own) ? own : 'en', spoken.get(own), null, run);
  const name = String(title || (typeof doc.title === 'string' ? doc.title : '')).trim();
  if (name) {
    const page = files.get('index.html').toString('utf8'), mark = '<title>Assembly manual</title>';
    if (!page.includes(mark)) stop('index.html of the page has no title line to put the name in');
    files.set('index.html', Buffer.from(page.replace(mark, () => inOwn(() => `<title>${esc(say('{title} \u00b7 assembly manual', { title: name }))}</title>\n<meta name="description" content="${esc(say('{title}: step-by-step 3D assembly instructions.', { title: name }))}">`))));
  } else notes.push('the manual has no name (--title): it opens without a cover');
  const picture = icon ? iconOf(icon) : null;
  if (typeof picture === 'string') stop(picture);
  const where = (bytes, what) => { if (saysWhere(bytes)) notes.push(`${what} says where it was taken (GPS). Save it again without that before you put it online`); };
  let mark = null;
  if (!logo && doc.logo) {                          // the one the steps file names: a photo of the work folder, as those of the steps are
    const mine = (file) => {
      if (typeof file !== 'string' || !file.startsWith('pictures/') || !path.resolve(home, file).startsWith(path.join(home, 'pictures') + path.sep)) stop('"logo" of the steps file has to be { "file": "pictures/<name>", "text": "..." }: a file in the folder pictures/ of the work folder. The same goes for "dark"');
      return path.resolve(home, file);
    };
    logo = mine(isObject(doc.logo) ? doc.logo.file : '');
    if (!logoDark && doc.logo.dark !== undefined) logoDark = mine(doc.logo.dark);
    logoText = logoText || doc.logo.text;
  }
  const takeLogo = (from, to) => {                  // -> its name in the folder
    if (!fs.existsSync(path.resolve(from))) stop(`the logo ${from} does not exist`);
    const type = path.extname(from).toLowerCase();
    let bytes = null;
    if (['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(type)) { try { bytes = fs.readFileSync(path.resolve(from)); } catch { /* said below */ } }
    if (!bytes) stop(`the logo ${from} cannot be read: it has to be a png, jpg, webp or svg file`);
    where(bytes, 'the logo');
    files.set('data/' + to + type, bytes);
    return to + type;
  };
  if (picture) { where(picture.bytes, 'the icon'); files.set(OWN_ICON, picture.bytes); } else for (const f of ICONS) { try { files.set(f, fs.readFileSync(path.join(dist, f))); } catch { stop(`the page is not built: ${path.join(dist, f)} is missing`); } }
  if (logoDark && !logo) stop('a logo for the dark page needs one for the light page too: add --logo');
  if (logo) {
    if (!name) stop('a logo stands on the cover, and only a manual with a name has one: add --title');
    mark = { file: takeLogo(logo, 'pictures/logo'), text: String(logoText || ''), ...(logoDark ? { dark: takeLogo(logoDark, 'pictures/logo-dark') } : {}) };
  }
  for (const s of doc.steps) {
    for (const p of Array.isArray(s.pictures) ? s.pictures : []) {
      if (!p || typeof p.file !== 'string') continue;
      if (!p.file.startsWith('pictures/')) stop(`step ${s.id} shows "${p.file}": a photo has to be in the folder pictures/ of the work folder`);
      if (mark && [mark.file, mark.dark].includes(path.posix.normalize(p.file).toLowerCase())) stop(`the photo "${p.file}" has the name the logo gets: call it something else`);
      if (files.has('data/' + p.file)) continue;
      pictureData(stepsPath, p.file);               // refuses what is missing, elsewhere, or no picture inside
      const bytes = fs.readFileSync(path.resolve(home, p.file));
      where(bytes, `the photo ${p.file}`);
      files.set('data/' + p.file, bytes);
    }
  }
  for (const text of lookProblems(doc.look)) notes.push(`${text}: it is left out`);
  const names = new Set((parts.units || []).map((u) => u.file));      // the CAD file names the model has
  notes.push(...aboutProblems(doc, names));
  notes.push(...otherSizes(doc, parts.units || []).map((x) => `step ${x.n}: ${x.text}. Correct the words in the review page`));
  const look = cleanLook(doc.look, OF_A_MANUAL), ground = look.ground === 'page' ? undefined : look.ground;
  // the page is dark from its first moment, not only when the steps file has come; and it knows that it is for readers: no link can turn on the review or show another steps file in it
  const page = files.get('index.html').toString('utf8'), top = '<html lang="en">';
  if (!page.includes(top)) stop('index.html of the page does not start the way it should');
  const mine = '<link rel="stylesheet" href="style.css">';
  if (!page.includes(mine)) stop('index.html of the page has no line for its style sheet');
  files.set(APP, Buffer.from(JSON.stringify(inOwn(() => appOf(name, look, picture, own)), null, 1) + '\n'));
  files.set('index.html', Buffer.from(page.replace(mine, `<link rel="manifest" href="${APP}">\n<link rel="apple-touch-icon" href="${picture ? OWN_ICON : 'apple-touch-icon.png'}">\n${mine}`).replace(top, `<html lang="${own}" data-edition="reader"${look.theme ? ` data-theme="${look.theme}"` : ''}${ground ? ` data-ground="${ground}"` : ''}>`)));
  const state = manualState(doc);
  if (!final && state.proposed) notes.push(`${state.proposed} of ${state.total} steps are not approved: the page says "proposal". With --final it does not`);
  if (final && state.doubts) notes.push(`${state.doubts} step(s) still have an open doubt, which --final hides: ${doc.steps.map((s, i) => [s, i + 1]).filter(([s]) => s.status !== 'approved' && seriousFlags(s).length).map(([, n]) => n).join(', ')}`);
  const readers = readerSteps(doc, { final, title: name, logo: mark, files: names, languages: [...tables.keys()] }), written = JSON.stringify(readers), fewer = readerParts(parts);
  files.set('data/steps.json', Buffer.from(written));
  files.set('data/model/parts.json', Buffer.from(JSON.stringify(fewer)));
  // of the translations only what belongs to a text that readers still see
  const said = new Set([...textsIn(written), ...readerTexts(readers, fewer.units).map((t) => t.text), ...readers.steps.flatMap((s) => seriousFlags(s).map((d) => d.text))]);
  const languages = [...tables].map(([code, table]) => {
    files.set(`data/lang/${code}.json`, Buffer.from(JSON.stringify(readerTable(table, said))));
    const texts = textsToTranslate(readers, fewer.units, code, spoken.get(code), table);
    return { code, name: nameOf(code), texts: texts.length, missing: compared(texts, table).missing, checked: table.checked === true };
  });
  files.set('data/model/model.glb', readerModel(fs.readFileSync(glb)));
  for (const f of ['data/steps.json', 'data/model/parts.json', ...languages.map((l) => `data/lang/${l.code}.json`), ...(mark ? [mark.file, mark.dark] : []).filter((f) => f && f.endsWith('.svg')).map((f) => 'data/' + f)]) {
    const text = files.get(f).toString('utf8');
    for (const hit of places(f.endsWith('.json') ? textsIn(text).join('\n') : text)) notes.push(`${f} names a place on a computer: ${hit}`);
  }

  files.set(LIST, Buffer.from(JSON.stringify({ version: 1, files: Object.fromEntries([...files].filter(([f]) => f !== 'sw.js').sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, b]) => [f, b.length])) }, null, 1) + '\n'));      // the browser keeps the worker itself

  // ---- write it
  if (fs.existsSync(path.join(out, 'data'))) fs.rmSync(path.join(out, 'data'), { recursive: true, maxRetries: 8, retryDelay: 100 });      // Windows: a virus scanner may still hold a file for a moment
  fs.rmSync(path.join(out, 'lang'), { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  for (const f of BESIDE) if (!files.has(f)) fs.rmSync(path.join(out, f), { force: true });      // the icons of a run before this one
  for (const [f, bytes] of files) { fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true }); fs.writeFileSync(path.join(out, f), bytes); }
  const all = [...files.values()], later = (f) => /\.(png|jpe?g|webp)$/i.test(f) || (/^(data\/)?lang\//.test(f) && !(spoken.has(own) && f.startsWith('lang/'))) || ['sw.js', LIST, APP].includes(f);
  return {
    out, title: name, steps: state.total, files: [...files.keys()], languages, notes, bytes: all.reduce((n, b) => n + b.length, 0),
    first: [...files].filter(([f]) => !later(f)).reduce((n, [, b]) => n + zlib.gzipSync(b).length, 0),      // what a reader loads before the first step, packed as web servers send it
  };
}

if (started(import.meta.url)) {
  const die = (text) => { console.error('make_web: ' + text); process.exit(1); };
  const VALUE = ['data', 'steps', 'out', 'title', 'logo', 'logo-dark', 'logo-text', 'icon', 'serve'], FLAG = ['final', 'help'];
  const o = {};
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i], n = a.startsWith('--') ? a.slice(2) : '';
    if (FLAG.includes(n)) o[n] = true;
    else if (!VALUE.includes(n)) die(`unknown option "${a}"; --help lists them`);
    else if (i + 1 >= process.argv.length || process.argv[i + 1].startsWith('--')) die(`--${n} wants a value`);
    else o[n] = process.argv[++i];
  }
  if (o.help) {
    const top = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/);
    console.log(top.slice(0, top.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(0);
  }
  if (!o.data) die('say which manual: --data <work folder with model/ and steps.json>, for example --data work/turntable');
  if (o.serve !== undefined && !(/^\d+$/.test(o.serve) && Number(o.serve) < 65536)) die(`--serve wants a port from 0 to 65535, got "${o.serve}"`);
  const why = buildPlayer((m) => console.log('make_web: ' + m));
  if (why) die(why);
  let r;
  try { r = makeWeb({ data: o.data, steps: o.steps, out: o.out, title: o.title, logo: o.logo, logoDark: o['logo-dark'], logoText: o['logo-text'], icon: o.icon, final: !!o.final }); } catch (e) { die(e.message); }
  const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
  console.log(`make_web: ${r.title || 'manual without a name'}, ${r.steps} steps: ${r.files.length} files, ${mb(r.bytes)}, in ${r.out}`);
  console.log(`make_web: a reader loads about ${mb(r.first)} before the first step (packed, as web servers send it); photos come with their steps`);
  for (const l of r.languages) {
    console.log(`make_web: ${l.name}: ${l.missing.length ? `${l.missing.length} of ${l.texts} texts have no translation and are shown as they are written, the first is ${JSON.stringify(l.missing[0].text)} (${l.missing[0].where[0]})` : `all ${l.texts} texts are translated`}${l.checked ? '' : `. Nobody has checked it ("checked": true in lang/${l.code}.json): the page says so, and offers it instead of opening with it`}`);
  }
  for (const n of r.notes) console.log('make_web: note: ' + n);
  if (o.serve !== undefined) {
    listen(createServer({ dist: r.out, data: path.join(r.out, 'data'), readOnly: true }), Number(o.serve)).then(({ url }) => console.log(`make_web: look at it: ${url}/   (Ctrl+C ends it)`))
      .catch((e) => die(e && e.code === 'EADDRINUSE' ? `port ${o.serve} is taken by another program: choose another, or 0 for any free one` : String((e && e.message) || e)));
  }
}
