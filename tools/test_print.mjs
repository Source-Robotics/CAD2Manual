// Test of what the printed manual has besides the steps: the screws and small parts at true size, the QR codes and links that lead
// from the paper to the 3D steps, the date of the manual (tools/make_pdf.mjs, tools/print/, tools/qr.mjs).
//
//   node tools/test_print.mjs [--only codes,shapes,web,language,sizes] [--python <file>] [--shots <dir>] [--keep]
//
//   codes    the QR codes themselves, without a page
//   shapes   the drawing of hardware: shapes made here, and the screws of the example against the sizes the model says
//   web      the example turntable with an address and a date, without them, and with the options that leave things out
//   language the example in a made-up language (tests/pseudo.mjs): no English is left, no text lies over another, the links, the pictures that are
//            drawn again, what it says when something is missing; a manual that is written in another language, and its translation into English
//   sizes    a manual made here of many kinds of hardware: long, tilted, equal, with the same name; A4 and Letter
//
// Every PDF is checked with tools/print/check_pdf.py, which measures the drawings on the page. That needs the package PyMuPDF in
// the Python that is used; without it those checks are left out and the test says so. With zxing-cpp beside it the codes are also
// read by a program that had no part in making them. Everything is written into .cache/print-test-<pid>, which is removed
// afterwards (--keep leaves it). Exit code 1 if a check fails.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildPlayer, createServer, listen } from '../player/serve.mjs';
import { launch } from './browser.mjs';
import { addressOf } from '../player/src/about.js';
import { qrModules, qrSvg, qrWidth } from './qr.mjs';
import { readShapes, drawHardware, sameDrawing } from './print/hardware.mjs';
import { editManual, exampleManual, pythonFor } from './tests/example.mjs';
import { everySituation, pseudoManual, pseudoTools, wordsLeft, writtenInIt } from './tests/pseudo.mjs';
import { speak } from '../player/src/lang.js';
import { manualIn } from './language.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), project = path.resolve(here, '..');
const opt = (name, def = null) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const only = opt('only', 'codes,shapes,web,language,sizes').split(',');
const scratch = path.join(project, '.cache', `print-test-${process.pid}`), python = pythonFor(opt('python'));
if (!process.argv.includes('--keep')) process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
fs.mkdirSync(scratch, { recursive: true });
const shots = opt('shots') ? path.resolve(opt('shots')) : null;
let failed = 0, count = 0;
const ok = (name, cond, extra = '') => { count++; if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'} ${count}. ${name}${extra && !cond ? '  ' + extra : ''}`); };
const near = (a, b, off = 0.05) => Math.abs(a - b) <= off;
const load = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const has = (name) => spawnSync(python, ['-c', `import ${name}`], { windowsHide: true }).status === 0;
const env = { ...process.env, PYTHONUTF8: '1' };
/** Start a program and wait for it, so that several can work at the same time. */
const run = (program, args) => new Promise((done) => {
  const p = spawn(program, args, { windowsHide: true, env }), out = [];
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => out.push(d));
  p.on('error', (e) => done({ code: -1, text: String(e) }));
  p.on('close', (code) => done({ code, text: Buffer.concat(out).toString('utf8') }));
});
const pages = ['web', 'language', 'sizes'].some((p) => only.includes(p)), measures = pages && has('pymupdf'), reads = has('zxingcpp');
if (!measures && pages) console.log(`not checked: what is in the finished PDF, because ${python} has no PyMuPDF (pip install pymupdf)`);

/** Make a PDF. -> { code, text: what the tool said, report, html } */
const pdf = (data, name, ...options) => pdfBy(path.join(here, 'make_pdf.mjs'), data, name, ...options);
async function pdfBy(tool, data, name, ...options) {
  const out = path.join(data, 'out'), r = await run(process.execPath, [tool, '--data', data, '--out', out, '--name', name, '--keep-html', ...options]);
  const files = fs.existsSync(out) ? fs.readdirSync(out).filter((f) => f.startsWith(name + '.') || f.startsWith(name + '-')) : [], file = (end) => { const f = files.find((x) => x.endsWith(end)); return f ? path.join(out, f) : null; };
  return { ...r, pdf: file('.pdf'), report: file('.json') ? load(file('.json')) : {}, html: file('.html') ? fs.readFileSync(file('.html'), 'utf8') : '' };
}
/** What check_pdf.py says about a PDF. */
async function checked(name, made) {
  ok(`${name}: the PDF is made`, made.code === 0 && made.pdf, made.text.slice(-600));
  if (!measures || !made.pdf) return '';
  const r = await run(python, [path.join(here, 'print', 'check_pdf.py'), made.pdf, ...(shots ? ['--shots', path.join(shots, path.basename(made.pdf, '.pdf')), '--dpi', '70'] : [])]);
  ok(`${name}: check_pdf.py finds nothing wrong`, r.code === 0, r.text.split('\n').filter((l) => !l.startsWith('ok')).join(' | '));
  return r.text;
}
/** The text of every page of a PDF. */
const textsOf = (m) => run(python, ['-c', 'import json,sys,pymupdf\nprint(json.dumps([p.get_text() for p in pymupdf.open(sys.argv[1])]))', m.pdf]).then((r) => JSON.parse(r.text));

// ------------------------------------------------------------------ the codes
const LONGEST = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666, 711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370, 1452, 1538, 1628, 1722, 1809, 1911, 1989, 2099, 2213, 2331];   // bytes a version holds at level M, by the standard
/** An address of n letters that looks like one. */
function address(n) {
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789-_/.';
  let s = 'https://example.com/m/', r = n * 7919 + 13;
  while (s.length < n) { r = (r * 1103515245 + 12345) % 2147483648; s += letters[(r >> 8) % letters.length]; }
  return s.slice(0, n);
}
/** A code as a picture for another program: 4 dots for a module, with its quiet zone. */
function picture(file, m) {
  const n = (m.length + 8) * 4, b = Buffer.alloc(n * n, 255);
  m.forEach((row, y) => row.forEach((on, x) => { if (on) for (let k = 0; k < 4; k++) b.fill(0, ((y + 4) * 4 + k) * n + (x + 4) * 4, ((y + 4) * 4 + k) * n + (x + 5) * 4); }));
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`P5\n${n} ${n}\n255\n`), b]));
}
if (only.includes('codes')) {
  const full = LONGEST.map((n) => address(n)), codes = full.map((t) => qrModules(t));
  ok('every version holds as many letters as the standard says', codes.every((m, k) => m.length === 21 + 4 * k && m.every((r) => r.length === m.length)), codes.map((m) => m.length).join());
  ok('one letter more takes the next version', LONGEST.slice(0, -1).every((n, k) => qrModules(address(n + 1)).length === 25 + 4 * k));
  let why = '';
  try { qrModules(address(2332)); } catch (e) { why = e.message; }
  ok('a text that fits into no code is refused', /too long/.test(why), why);
  // These codes were read by ZXing when this sum was written down. Whoever changes the encoder has to have them read again.
  const sum = crypto.createHash('sha1').update(codes.map((m) => m.map((r) => r.map(Number).join('')).join('\n')).join('\n\n')).digest('hex');
  ok('the codes of all 40 versions are the ones that were read', sum === '11c8165a7baf5051cabccb9a003a48cb6628eba8', sum);
  const short = qrModules('https://example.com/'), svg = qrSvg('https://example.com/?a=1&b="2"', { size: '22mm', cls: 'qr', label: 'A & B' });
  ok('the same text gives the same code', JSON.stringify(short) === JSON.stringify(qrModules('https://example.com/')));
  const n = short.length + 8, drawn = Array.from({ length: n }, () => new Array(n).fill(false));
  for (const [, x, y, w] of qrSvg('https://example.com/').matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) for (let k = 0; k < +w; k++) drawn[+y][+x + k] = true;
  ok('the picture shows the modules with 4 of white around them', drawn.every((r, y) => r.every((on, x) => on === !!(short[y - 4] && short[y - 4][x - 4]))));
  ok('the picture is a sound piece of XML', /^<svg [^<>]*width="22mm" height="22mm" class="qr" role="img" aria-label="A &#38; B"[^<>]*><path [^<>]*\/><path [^<>]*\/><\/svg>$/.test(svg), svg.slice(0, 200));
  ok('a dense code is made wider: half a millimetre for a module', qrWidth('https://example.com/', 20) === 20 && near(qrWidth(address(400), 20), (qrModules(address(400)).length + 8) / 2, 1e-9));
  if (reads) {
    const list = [...full, 'https://example.com/\u00fc/\u0416', ...Array.from({ length: 8 }, (_, k) => [address(60), k])].map((t, k) => { const f = path.join(scratch, `${k}.pgm`), [text, mask] = [].concat(t); picture(f, qrModules(text, mask)); return [f, text]; });
    fs.writeFileSync(path.join(scratch, 'list.json'), JSON.stringify(list));
    const r = await run(python, ['-c', 'import json,sys,zxingcpp,numpy as np\nbad=[]\nfor f,t in json.load(open(sys.argv[1],encoding="utf-8")):\n b=open(f,"rb").read().split(b"\\n",3); n=int(b[1].split()[0]); r=[x for x in zxingcpp.read_barcodes(np.frombuffer(b[3],np.uint8).reshape(n,n).copy()) if "QR" in str(x.format)]\n if [x.text for x in r]!=[t] or r[0].ec_level!="M": bad.append(f)\nprint(bad or "all read")', path.join(scratch, 'list.json')]);
    ok('another program reads all versions and all eight masks', r.text.trim() === 'all read', r.text.slice(-400));
  } else console.log(`not checked: another program reading the codes, because ${python} has no zxing-cpp`);
}

// ------------------------------------------------------------------ shapes made here
/** A solid turned around the z axis: rings of [radius, height], from the bottom to the top. corners: how many a ring has (6: a hexagon). */
function turned(rings, { corners = 48, hole = 0 } = {}) {
  const s = { points: [], normals: [], triangles: [] }, at = (r, z, k) => { const w = k / corners * 2 * Math.PI; return [r * Math.cos(w), r * Math.sin(w), z]; };
  const tri = (...p) => { s.triangles.push(p.map((q) => s.points.push(q) - 1)); for (let k = 0; k < 3; k++) s.normals.push(null); };
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  for (let k = 0; k < corners; k++) {
    for (let i = 1; i < rings.length; i++) { const [a, b] = [rings[i - 1], rings[i]]; if (a[1] !== b[1] || a[0] !== b[0]) quad(at(...a, k), at(...a, k + 1), at(...b, k + 1), at(...b, k)); }
    const [lo, hi] = [rings[0], rings[rings.length - 1]];
    if (hole) { quad(at(hole, lo[1], k), at(hole, lo[1], k + 1), at(...lo, k + 1), at(...lo, k)); quad(at(...hi, k), at(...hi, k + 1), at(hole, hi[1], k + 1), at(hole, hi[1], k)); quad(at(hole, lo[1], k + 1), at(hole, lo[1], k), at(hole, hi[1], k), at(hole, hi[1], k + 1)); }
    else { tri([0, 0, lo[1]], at(...lo, k + 1), at(...lo, k)); tri([0, 0, hi[1]], at(...hi, k), at(...hi, k + 1)); }
  }
  return s;
}
/** Two shapes as one, the second one moved up. */
const joined = (a, b, up = 0) => ({ points: [...a.points, ...b.points.map((p) => [p[0], p[1], p[2] + up])], normals: [...a.normals, ...b.normals], triangles: [...a.triangles, ...b.triangles.map((t) => t.map((k) => k + a.points.length))] });
/** Turned in space by three angles and moved: as a part lies in an assembly. */
function tilted(s, [a, b, c], by = [0, 0, 0]) {
  const turn = ([x, y, z]) => { [x, y] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; [y, z] = [y * Math.cos(b) - z * Math.sin(b), y * Math.sin(b) + z * Math.cos(b)]; [x, z] = [x * Math.cos(c) - z * Math.sin(c), x * Math.sin(c) + z * Math.cos(c)]; return [x + by[0], y + by[1], z + by[2]]; };
  return { ...s, points: s.points.map(turn) };
}
const HEX = 2 / Math.sqrt(3);                          // across the corners of a hexagon that is 1 across its flats
const cap = (d, long, head = d) => turned([[d / 2, 0], [d / 2, long], [d * 0.9, long], [d * 0.9, long + head]]);
const sunk = (d, long) => turned([[d / 2, 0], [d / 2, long - d / 2], [d, long]]);
const bolt = (d, long, flats, head) => joined(turned([[d / 2, 0], [d / 2, long]]), turned([[flats * HEX / 2, 0], [flats * HEX / 2, head]], { corners: 6 }), long);
/** A nut: a hexagon with a round hole, its flat sides filled between the two. */
function nut(d, flats, high) {
  const n = 48, s = { points: [], normals: [], triangles: [] }, R = flats / 2;
  const round = (r, z, k) => { const w = k / n * 2 * Math.PI; return [r * Math.cos(w), r * Math.sin(w), z]; };
  const outer = (z, k) => { const w = k / n * 2 * Math.PI, m = ((w % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3) - Math.PI / 6; return round(R / Math.cos(m), z, k); };
  const tri = (...p) => { s.triangles.push(p.map((q) => s.points.push(q) - 1)); for (let k = 0; k < 3; k++) s.normals.push(null); }, quad = (a, b, c, e) => { tri(a, b, c); tri(a, c, e); };
  for (let k = 0; k < n; k++) {
    quad(outer(0, k), outer(0, k + 1), outer(high, k + 1), outer(high, k));
    quad(round(d / 2, 0, k + 1), round(d / 2, 0, k), round(d / 2, high, k), round(d / 2, high, k + 1));
    quad(outer(high, k), outer(high, k + 1), round(d / 2, high, k + 1), round(d / 2, high, k));
    quad(outer(0, k + 1), outer(0, k), round(d / 2, 0, k), round(d / 2, 0, k + 1));
  }
  return s;
}
/** A straight block over a convex outline [[x, y]], that runs round to the left, from one height to another. */
function block(outline, z0, z1) {
  const s = { points: [], normals: [], triangles: [] }, tri = (...p) => { s.triangles.push(p.map((q) => s.points.push(q) - 1)); for (let k = 0; k < 3; k++) s.normals.push(null); };
  outline.forEach((a, k) => {
    const b = outline[(k + 1) % outline.length], [o] = outline;
    tri([...a, z0], [...b, z0], [...b, z1]); tri([...a, z0], [...b, z1], [...a, z1]);
    if (k && k < outline.length - 1) { tri([...o, z0], [...b, z0], [...a, z0]); tri([...o, z1], [...a, z1], [...b, z1]); }
  });
  return s;
}
const around = (r, from, to, n) => Array.from({ length: n + 1 }, (_, k) => { const w = (from + k / n * (to - from)) * Math.PI / 180; return [r * Math.cos(w), r * Math.sin(w)]; });
/** A screw with a slot 2 a wide across its round head; the slot runs along x. */
function slotted(d, long, r, head, deep, a) {
  const w = Math.asin(a / r) * 180 / Math.PI, half = (turn) => block(around(r, turn + w, turn + 180 - w, 40), 0, deep);
  return joined(joined(turned([[d / 2, 0], [d / 2, long], [r, long], [r, long + head - deep]], { corners: 96 }), half(0), long + head - deep), half(180), long + head - deep);
}
const wide = (v) => [v.box[2] - v.box[0], v.box[3] - v.box[1]];
const corners = (path) => [...path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
/** How wide the outline of a drawing is at its top end. */
const widthAtTop = (v) => { const x = corners(v.fill).filter((q) => q[1] < v.box[1] + 0.05).map((q) => q[0]); return Math.max(...x) - Math.min(...x); };
if (only.includes('shapes')) {
  const screw = { screw: true }, a = drawHardware(cap(3, 8), screw);
  ok('a cap screw: its length with the head, its width, where it sits', near(a.length, 11) && near(a.width, 5.4) && near(a.seat, 3) && near(wide(a.side)[1], 11) && near(wide(a.top)[0], 5.4), JSON.stringify([a.length, a.width, a.seat]));
  ok('its head is at the top', near(widthAtTop(a.side), 5.4) && near(widthAtTop(drawHardware(tilted(cap(3, 8), [0, Math.PI, 0]), screw).side), 5.4));
  const askew = drawHardware(tilted(cap(3, 8), [0.4, 1.1, 2.3], [120, -40, 15]), screw);
  ok('a screw that lies askew in the assembly has the same drawing', near(askew.length, 11, 0.01) && near(askew.width, 5.4, 0.02) && sameDrawing(a, askew), JSON.stringify([askew.length, askew.width]));
  const b = drawHardware(tilted(sunk(3, 10), [1, 2, 0.5]), screw);
  ok('a countersunk screw is measured whole, its wide end up', near(b.length, 10, 0.01) && b.seat === 0 && b.headed && near(widthAtTop(b.side), 6), JSON.stringify([b.length, b.seat, b.headed, widthAtTop(b.side)]));
  ok('screws of other length or other head are not the same', !sameDrawing(a, drawHardware(cap(3, 10), screw)) && !sameDrawing(drawHardware(cap(3, 10), screw), b) && !sameDrawing(a, drawHardware(cap(3, 8.4, 2.6), screw)));
  const h = drawHardware(tilted(bolt(6, 20, 10, 4), [0.2, 0.7, 1.9]), screw), middle = (h.side.box[0] + h.side.box[2]) / 2;
  ok('a hexagon is drawn from its wide side, with three of its sides', near(h.width, 10 * HEX, 0.02) && near(wide(h.top)[1], 10, 0.02) && corners(h.side.thin).filter((q) => near(Math.abs(q[0] - middle), 10 * HEX / 4, 0.02)).length >= 4, h.side.thin);
  const n = drawHardware(tilted(nut(5, 8, 4), [0.3, 1.2, 0.1])), hole = /a(\S+) \S+ 0 1 0 /.exec(n.top.strong);
  ok('one looks through the hole of a nut, and it is a true circle', near(n.length, 4, 0.01) && near(n.width, 8 * HEX, 0.02) && hole && near(+hole[1], 2.5, 0.01), n.top.strong);
  const headless = drawHardware(turned([[1.5, 0], [1.5, 6]], { corners: 64 }), screw);
  ok('what has no head has none', !headless.seat && !headless.headed && !drawHardware(nut(5, 8, 4)).headed);
  // a ring that stands on a thread: thin, and with rounded sides, so that the smallest box around it is one it stands askew in
  const disc = tilted(turned([[4, -1], [5, 0], [4, 1]], { corners: 64, hole: 3 }), [0, Math.PI / 2, 0]), eye = drawHardware(tilted(joined(turned([[2, 0], [2, 20]]), disc, 24), [0.9, 0.5, 1.3]), screw);
  ok('an eye screw is drawn from its wide side', near(eye.width, 10, 0.03) && near(wide(eye.side)[0], 10, 0.03) && near(wide(eye.top)[0], 10, 0.03) && near(wide(eye.top)[1], 4, 0.03), JSON.stringify([eye.width, wide(eye.side), wide(eye.top)]));
  const slit = drawHardware(tilted(slotted(4, 12, 4, 2.4, 1, 0.6), [0.35, 1.2, 0.4]), screw), centre = (slit.side.box[0] + slit.side.box[2]) / 2, floor = corners(slit.side.strong).filter((q) => near(q[1], slit.side.box[1] + 1, 0.02) && near(Math.abs(q[0] - centre), 0, 2)).map((q) => q[0] - centre);
  ok('the slot of a screw is seen from its end, in the middle of the head', floor.length > 1 && floor.every((x) => near(Math.abs(x), 0.6)) && floor.some((x) => x > 0) && floor.some((x) => x < 0), JSON.stringify(floor));
  const flange = drawHardware(tilted(joined(turned([[2.5, 0], [2.5, 12], [6, 12], [6, 13]], { corners: 96 }), turned([[4 * HEX, 0], [4 * HEX, 4]], { corners: 6 }), 13), [0.4, 0.8, 1]), screw), fm = (flange.side.box[0] + flange.side.box[2]) / 2;
  ok('a hexagon that stands on the head is no drive, and three of its sides are seen', flange.drive === undefined && flange.top.drive === '' && /L/.test(flange.top.thin) && corners(flange.side.thin).filter((q) => near(Math.abs(q[0] - fm), 2 * HEX, 0.05)).length >= 4, JSON.stringify([flange.top.drive, flange.side.thin]));
  const pit = drawHardware(tilted(turned([[1.5, 0], [1.5, 8], [3.5, 8], [3.5, 11], [1.5, 11], [0.7, 10]], { corners: 6 }), [0.3, 0.9, 0.2]), screw), pm = [(pit.top.box[0] + pit.top.box[2]) / 2, (pit.top.box[1] + pit.top.box[3]) / 2], rim = corners(pit.top.drive).map((q) => Math.hypot(q[0] - pm[0], q[1] - pm[1]));
  ok('a drive whose sides slope is one closed shape, without the lines that go down into it', rim.length === 6 && rim.every((r) => near(r, 1.5, 0.02)) && pit.top.thin === pit.top.drive, JSON.stringify([pit.top.drive, pit.top.thin]));
  const key = drawHardware(tilted(block([[-8, -2.5], [8, -2.5], [8, 2.5], [-8, 2.5]], 0, 5), [0.7, 0.3, 1.1]));
  ok('a part with straight sides lies straight on the page', near(wide(key.top)[0], 16, 0.02) && near(wide(key.top)[1], 5, 0.02) && wide(key.side).sort((x, y) => x - y).every((x, k) => near(x, [5, 16][k], 0.02)), JSON.stringify([wide(key.top), wide(key.side)]));
  ok('an empty shape has no drawing', drawHardware({ points: [], normals: [], triangles: [] }) === null);

  const from = exampleManual(opt('python')), parts = load(path.join(from, 'model', 'parts.json')), one = [...new Map(parts.units.filter((u) => ['fastener', 'washer', 'insert', 'nut'].includes(u.kind)).map((u) => [u.file, u])).values()];
  const shapes = readShapes(path.join(from, 'model', 'model.glb'), one.map((u) => u.id)), off = [];
  for (const u of one) {                               // the example's screws lie along the axes of the CAD: the box of a screw is its length and twice its width
    const d = drawHardware(shapes.get(u.id), { screw: u.kind === 'fastener' }), box = [0, 1, 2].map((k) => u.box[1][k] - u.box[0][k]), along = box.reduce((m, x, k) => (Math.abs(x - d.length) < Math.abs(box[m] - d.length) ? k : m), 0);
    if (!near(box[along], d.length) || !box.filter((_, k) => k !== along).every((x) => near(x, d.width, 0.08))) off.push([u.file, box, d.length, d.width]);
    if (u.kind === 'fastener' && !d.top.drive) off.push([u.file, 'no drive']);
    const size = /M\d+x(\d+)$/.exec(u.file);
    if (size && !near(d.length - d.seat, +size[1])) off.push([u.file, 'length', d.length - d.seat]);
  }
  ok(`the ${one.length} kinds of the example are as large as the model says, as long as their names, and the screws have their drive`, one.length > 6 && !off.length, JSON.stringify(off));
}

// ------------------------------------------------------------------ the finished PDFs
if (pages) { const why = buildPlayer((m) => console.log(m)); if (why) { console.error('test_print: ' + why); process.exit(1); } }

/** The codes of a PDF whose modules are not what qr.mjs makes of their address: each one is looked at on the page as it is drawn at 200 dots per inch. */
async function wrongCodes(made) {
  const todo = made.report.codes.map((c, k) => [c.page, path.join(scratch, `${path.basename(made.pdf)}-${k}.grey`)]), dots = 200 / 25.4;
  const r = await run(python, ['-c', 'import json,sys,pymupdf\nd=pymupdf.open(sys.argv[1])\nfor p,f in json.loads(sys.argv[2]):\n m=d[p-1].get_pixmap(dpi=200,colorspace=pymupdf.csGRAY)\n open(f,"wb").write(m.samples); print(m.stride)', made.pdf, JSON.stringify(todo)]);
  const strides = r.text.trim().split('\n').map(Number);
  return made.report.codes.filter((c, k) => {
    const want = qrModules(c.url), grey = fs.existsSync(todo[k][1]) ? fs.readFileSync(todo[k][1]) : null, one = c.at[2] / (want.length + 8);
    const dark = (x, y) => grey[Math.floor((c.at[1] + (y + 4.5) * one) * dots) * strides[k] + Math.floor((c.at[0] + (x + 4.5) * one) * dots)] < 128;
    return !grey || want.some((row, y) => row.some((on, x) => on !== dark(x, y)));
  }).map((c) => c.url);
}
const ADDRESS = 'https://example.com/manuals/turntable/';
if (only.includes('web')) {
  const data = path.join(scratch, 'turntable'), plain = path.join(scratch, 'plain'), from = exampleManual(opt('python'));
  for (const d of [data, plain]) { fs.mkdirSync(path.join(d, 'model'), { recursive: true }); for (const f of ['model/model.glb', 'model/parts.json', 'steps.json']) fs.copyFileSync(path.join(from, f), path.join(d, f)); }
  const doc = load(path.join(data, 'steps.json')), last = doc.chapters[doc.chapters.length - 1].id, far = doc.steps.find((s) => s.chapter === last);
  doc.title = 'Turntable'; doc.address = ADDRESS; doc.changes = [{ date: '2026-11-30', text: 'First edition.' }, { date: '2027-01-01', text: 'The motor goes in before the belt.' }];
  far.id = 'the-last-chapter-has-a-first-step-with-a-very-long-name-because-somebody-liked-to-write-it-all-out-010';
  const choice = doc.chapters[doc.chapters.length - 1].optional = 'Only when you have the large table. With the small one you leave this whole chapter out and go on with the belt and the cover.';      // longer than a line
  doc.steps[1].id = 'Schritt 2: F\u00fc\u00dfe "an" <unten>, 100 %';
  const LONGTOOL = 'Slotted screwdriver, blade of 4 mm or narrower'; doc.steps[1].tools = [LONGTOOL];      // wider than the column beside the picture
  const sized = doc.steps.findIndex((s) => s.text.includes('M4\u00d712')); doc.steps[sized].text = doc.steps[sized].text.replace('M4\u00d712', 'M4\u00d716');      // as after a screw was replaced
  doc.steps[1].notes = ['info', 'note', 'tip'].map((kind) => ({ kind, text: `This is of the kind ${kind}.` }));
  delete doc.questions; delete doc.answers;
  fs.writeFileSync(path.join(data, 'steps.json'), JSON.stringify(doc, null, 1));
  // the first run in each folder takes the pictures; the others find them in the cache
  const [full, bare] = await Promise.all([pdf(data, 'full'), pdf(plain, 'bare')]);
  const [letter, compact, without, other, refused] = await Promise.all([pdf(data, 'letter', '--paper', 'letter'), pdf(data, 'small', '--compact', '--final'), pdf(data, 'without', '--no-qr', '--no-hardware'), pdf(plain, 'other', '--address', 'http://example.org/m.html', '--chapter', last), pdf(plain, 'refused', '--address', 'example.org')]);
  const said = await Promise.all([['A4', full], ['Letter', letter], ['compact', compact], ['without codes and drawings', without], ['no address', bare], ['one chapter, the address as an option', other]].map(([name, made]) => checked(name, made)));
  ok('a tool with a long name stands beside the picture and on the opening of its chapter, and takes two lines there', full.html.split(`<span>${LONGTOOL}</span>`).length > 2 && (!measures || said.slice(0, 2).every((t) => /ok {2,}margins: nothing stands in them/.test(t))));
  ok('a note of the kind info is called Info, as on the page and in the video, the others Note', ['<b>Info</b>This is of the kind info.', '<b>Note</b>This is of the kind note.', '<b>Note</b>This is of the kind tip.'].every((t) => full.html.includes(t)), (full.html.match(/<b>\w+<\/b>This is of[^<]*/g) || []).join());
  const first = doc.chapters.map((c) => doc.steps.find((s) => s.chapter === c.id)).filter(Boolean), r = full.report, codes = r.codes || [];
  ok('a code on the cover opens the manual, one on every chapter its first step', codes.map((c) => c.url).join() === [ADDRESS, ...first.map((s) => addressOf(doc, s.id))].join(), JSON.stringify(codes.map((c) => c.url)));
  ok('a long address gets a wider code, its modules are never smaller than half a millimetre', codes.every((c) => c.at[2] / (c.modules + 8) >= 0.4985) && codes[codes.length - 1].at[2] > codes[1].at[2] + 2, JSON.stringify(codes.map((c) => c.at[2])));
  for (const [name, made] of measures ? [['A4', full], ['Letter', letter], ['compact', compact]] : []) { const bad = await wrongCodes(made); ok(`${name}: the ${made.report.codes.length} codes on the pages are black and white where they have to be`, made.report.codes.length > 4 && !bad.length, bad.join()); }
  if (measures && reads) ok('another program read the codes from the pages', said.slice(0, 3).every((t) => /all \d+ codes were read/.test(t)));
  ok('the date of the newest change is on the cover and in the foot', r.updated === 'Updated 1 January 2027' && /<p class="updated">Updated 1 January 2027<\/p>/.test(full.html) && /"footMid":"Updated 1 January 2027 /.test(full.html));
  ok('the small hardware comes after what you need, and the contents lead there', r.front.hardware === r.front.total + 1 && /href="#hardware"/.test(full.html));
  const drawn = r.hardware.reduce((n, h) => n + h.count, 0), listed = r.groups.flatMap((g) => g.rows).filter((x) => /^M\d|screw|washer|standoff/i.test(x.name + x.kind)).reduce((n, x) => n + x.count, 0);
  ok('every screw, washer and standoff of the parts list is drawn, and nothing else', drawn === listed && r.hardware.length === 9, `${drawn} of ${listed}, ${r.hardware.length} kinds`);
  ok('the compact manual keeps the drawings', compact.report.hardware && compact.report.hardware.length === r.hardware.length);
  ok('--no-qr and --no-hardware leave them out, the address and the links stay', without.report.codes && !without.report.codes.length && !without.report.front.hardware && !/class="hw"|class="qr"/.test(without.html) && without.html.includes(`<a class="num" href="${ADDRESS}#step=`) && without.html.includes('Open this manual in 3D') && !without.html.includes('This chapter in 3D'));
  ok('the small hardware says what only an optional chapter takes, as the parts list does', full.html.split(choice).length > 2 && /class="qty">2&nbsp;\u00d7<\/div><div class="nm">M3\u00d76 set<small>screw \u00b7 1 of them optional<\/small>/.test(full.html));
  const sizes = (made) => (made.report.warnings || ['no report']).filter((w) => w.includes('but its screws are')).join('|');
  ok('a text that names another screw than the step has is a warning, in a PDF that has the step', sizes(full) === `step ${sized + 1}: its text says M4\u00d716, but its screws are M4\u00d712. Correct the words in the review page` && !sizes(bare) && !sizes(other), [full, bare, other].map(sizes).join(' / '));
  // a manual that begins and ends with work that puts no part down; the first step shows what is to come
  const early = path.join(scratch, 'early'), work = { ...load(path.join(plain, 'steps.json')) }, act = (chapter, more) => ({ ...work.steps[0], id: chapter + '-010', chapter, title: 'Look at it', text: 'Look at it.', parts: [], ...more });
  fs.cpSync(path.join(plain, 'model'), path.join(early, 'model'), { recursive: true });
  work.steps = [act('before', { show: ['motor-unit'] }), ...work.steps, act('after')];
  work.chapters = [{ id: 'before', title: 'Get ready', context: [] }, ...work.chapters, { id: 'after', title: 'Try it', context: work.chapters.map((c) => c.id) }];
  fs.writeFileSync(path.join(early, 'steps.json'), JSON.stringify(work));
  if (measures) {                                       // the plain example has one kind of screw more than its page of parts holds
    const { need, total } = bare.report.front, rest = (await textsOf(bare))[total - 1].replace(/\s+/g, ' ');
    ok('a list that goes on to the next page has its heading there again, and two rows or more', total === need + 1 && / Screws, by size, continued 4 \u00d7 M4\u00d710 screw 4 \u00d7 M4\u00d712 screw 44 parts in total/.test(rest) && /ok {2,}parts list: every page begins with a heading/.test(said[4]), rest);
    const some = load(path.join(plain, 'steps.json'));      // without that screw and with more tools, only the total has no place left
    some.steps[0].tools = Array.from({ length: 6 }, (_, k) => `Helper ${k + 1}`);
    fs.writeFileSync(path.join(plain, 'tail.json'), JSON.stringify(some));
    const few = await pdf(plain, 'tail', '--steps', 'tail.json', '--only', '1-18,20-25'), end = few.pdf ? (await textsOf(few))[few.report.front.total - 1].replace(/\s+/g, ' ') : few.text;
    ok('a total does not stand alone on a page: two rows of its list go along', / Screws, by size, continued 4 \u00d7 M3\u00d78 countersunk screw 4 \u00d7 M4\u00d710 screw 40 parts in total/.test(end), end);
  }
  const shortly = (made) => (made.html.match(/<p class="short">([^<]*)/) || ['', ''])[1], [alone, untouched] = await Promise.all([pdf(plain, 'alone', '--compact'), pdf(early, 'untouched', '--compact', '--chapter', 'before')]);
  ok('the cover of a compact manual says that texts are missing and where they are, the web only when the manual is there', shortly(compact) === 'Short edition: the texts of most steps are left out. The full text is in the manual in 3D and in the full PDF.' && shortly(alone) === 'Short edition: the texts of most steps are left out. The full text is in the full PDF.', shortly(compact) + '|' + shortly(alone) + alone.text.slice(-200));
  ok('the full one does not, and neither does a compact piece in which no text is missing', full.html && !shortly(full) && untouched.code === 0 && !shortly(untouched), shortly(full) + shortly(untouched) + untouched.text.slice(-200));
  if (measures) ok('the line is in the PDF, where check_pdf.py looks for it', /ok {2,}compact: the cover says/.test(said[2]) && !/compact: the cover/.test(said[0]), said[2].slice(0, 300));
  const begin = await pdf(early, 'begin', '--chapter', 'before'), end = await pdf(early, 'end', '--chapter', 'after'), opening = (made) => [/When this chapter is finished/.test(made.html), (made.html.match(/No parts: [^<]*/) || [''])[0]].join();
  ok('before the first part is put down a chapter says so and has no picture of something finished', opening(begin) === 'false,No parts: nothing is put together yet.', opening(begin) + begin.text.slice(-200));
  ok('a chapter of work on what stands there says that, with its picture', opening(end) === 'true,No parts: this chapter is work on what is already built.', opening(end) + end.text.slice(-200));
  // the way from the paper to the page: the links as they are in the PDF, opened in a browser
  const steps = [doc.steps[1], far, doc.steps[doc.steps.length - 1]], { server, url } = await listen(createServer({ data, readOnly: true })), browser = await launch(), page = await browser.newPage(), shown = [];
  for (const s of steps) {
    const link = r.steps && full.html.match(new RegExp(`<a class="num" href="([^"]*)">${doc.steps.indexOf(s) + 1}</a>`));
    await page.goto('about:blank'); await page.goto(link ? link[1].replace(ADDRESS, url + '/') : url);
    await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 30000 });
    shown.push(await page.locator('#title').innerText());
  }
  await browser.close(); server.close();
  ok('the link of a step number opens that step on the page', shown.join('|') === steps.map((s) => s.title).join('|'), shown.join('|'));
  const printed = bare.html.replace(/<style>[^]*?<\/style>/, '');
  ok('without an address and a date nothing of it is printed', printed && !/#step=|in 3D|class="(?:qr|web|updated)"|Updated/.test(printed) && /<div class="num">1<\/div>/.test(printed) && /<dt>Date<\/dt>/.test(printed));
  ok('an address with http is written in full', other.html.includes('>http://example.org/m.html</a>') && other.html.includes('href="http://example.org/m.html#step='));
  ok('an address that is none is refused', refused.code === 1 && /not the web address of a page/.test(refused.text), refused.text.slice(-200));
}

// ------------------------------------------------------------------ in another language
/** Where a word of a PDF lies over another one, or outside of its page: [what]. A word counts from its line to the height of its small letters. */
const textOver = (m) => run(python, ['-X', 'utf8', '-c', `import json, sys, pymupdf
out = []
for n, page in enumerate(pymupdf.open(sys.argv[1]), 1):
    spans = [s for b in page.get_text("dict")["blocks"] for l in b.get("lines", []) for s in l["spans"] if s["text"].strip()]
    boxes = [(s["bbox"][0], s["origin"][1] - 0.5 * s["size"], s["bbox"][2], s["origin"][1], s["text"].strip()) for s in spans]
    for i, a in enumerate(boxes):
        if a[0] < 20 or a[2] > page.rect.width - 20 or a[3] > page.rect.height - 8:
            out.append([n, a[4]])
        out += [[n, a[4], b[4]] for b in boxes[i + 1:] if min(a[2], b[2]) - max(a[0], b[0]) > 1 and min(a[3], b[3]) - max(a[1], b[1]) > 0.5]
print(json.dumps(out))`, m.pdf]).then((r) => JSON.parse(r.text));
if (only.includes('language')) {
  const made = pseudoTools(path.join(scratch, 'tools'));
  process.prependListener('exit', () => made.remove());    // before the folder around it goes: it has links to the packages
  const edit = editManual(exampleManual(opt('python')), path.join(scratch, 'german')), stepsPath = path.join(edit, 'steps.json'), doc = everySituation(edit, ADDRESS), own = path.join(made.tools, 'make_pdf.mjs');
  const english = await pdf(edit, 'en'), before = fs.readdirSync(edit).join();
  const noList = await pdf(edit, 'no', '--lang', 'de');
  ok('a language that the steps file does not list ends it with one sentence, before anything is written', noList.code === 1 && /^make_pdf: --lang: this manual is not there in "de", only in "en": "languages" in steps\.json lists the translations\n$/.test(noList.text) && fs.readdirSync(edit).join() === before, noList.text);
  fs.writeFileSync(stepsPath, JSON.stringify({ ...doc, languages: ['de'] }, null, 1));
  const noFile = await pdf(edit, 'no', '--lang', 'de'), noCode = await pdf(edit, 'no', '--lang', 'German');
  ok('so does one without a file, and a word that is no code', noFile.code === 1 && /^make_pdf: --lang: there is no translation .*lang.de\.json\n$/.test(noFile.text) && noCode.code === 1 && /"German" is not the code of a language/.test(noCode.text), noFile.text + noCode.text);
  pseudoManual(edit);

  // the page speaks the made-up language: every text in brackets, 40 percent longer
  const say = (data, name, ...more) => pdfBy(own, data, name, '--lang', 'de', ...more);
  const full = await say(edit, 'm'), [compact, letter, piece] = await Promise.all([say(edit, 'klein', '--compact', '--final'), say(edit, 'letter', '--paper', 'letter'), say(edit, 'teil', '--only', '11-14')]);
  await Promise.all([['A4', full], ['compact and final', compact], ['Letter', letter], ['a few steps', piece]].map(([name, x]) => checked('another language, ' + name, x)));
  const all = [full, compact, letter, piece], names = all.map((x) => path.basename(x.pdf || '?')).join();
  ok('the name of the file says the language, before everything else that is said there', names === 'm-de.pdf,klein-de-compact-final.pdf,letter-de-letter.pdf,teil-de-steps-11-14.pdf', names);
  const left = all.flatMap((x) => wordsLeft(x.html));
  ok('no English is left on the pages: neither of the tool nor of the manual', all.every((x) => x.html.split('\u27e6').length > 150) && !left.length, JSON.stringify(left.slice(0, 20)));
  if (measures) {                                          // the head, the foot and the numbers of the pages are made when the pages are
    const pages = (await Promise.all(all.map(textsOf))).flat(), small = new Set(doc.steps.flatMap((s) => s.notes).map((n) => n.text));
    const bare = pages.flatMap((t) => wordsLeft([...small].reduce((a, n) => a.replace(n, ' '), t.replace(/\s*\n\s*/g, ' ')).replace(/\u27e6[^\u27e6\u27e7]*\u2026/g, ' ')));
    ok('nor in the PDF, with the head, the foot and the numbers of its pages', pages.length > 40 && pages.every((t, k) => !k || /\u27e6Paagee \d+ of \d+\u27e7/.test(t) || /MAANUUAAL/i.test(t)) && !bare.length, JSON.stringify(bare.slice(0, 20)));
  }
  if (measures) { const over = (await Promise.all([english, ...all].map(textOver))).flat(); ok('no text lies over another one or leaves its page', !over.length, JSON.stringify(over.slice(0, 12))); }
  ok('no step is cut off', all.every((x) => !(x.report.warnings || ['?']).some((w) => /taller than|cut/.test(w))), JSON.stringify(all.map((x) => x.report.warnings)));
  ok('the page says its language, and numbers are written as in it', full.html.includes('<html lang="de"') && full.report.language === 'de' && full.html.includes('\u27e62,5 mm') && !full.html.includes('2.5 mm'));
  ok('the address, the links and the codes lead to the manual in this language', full.report.address === ADDRESS + '?lang=de' && full.html.includes(`href="${ADDRESS}?lang=de#step=turntable-060"`) && full.report.codes.length === 6 && full.report.codes.every((c) => c.url.startsWith(ADDRESS + '?lang=de')) && !full.html.includes(`${ADDRESS}#`), JSON.stringify(full.report.codes));
  if (measures) { const bad = await wrongCodes(full); ok('the codes on the pages are black and white where they have to be', !bad.length, bad.join()); }
  const unchecked = /<div class="translated"><b>[^<]+<\/b>[^<]*Englisch/, small = '<small class="original" lang="en">Keep your fingers away from the edge.</small>';
  ok('the cover says that nobody has checked the translation, also with --final', [full, compact].every((x) => unchecked.test(x.html)) && !/class="proposal"/.test(compact.html) && /class="proposal"/.test(full.html));
  ok('and a warning has the words of the original under it, a note has not', all.slice(0, 3).every((x) => x.html.split('class="original"').length === 2 && x.html.includes(small)));

  // what the English manual finds by its words, and what it has drawn already
  const kinds = (x) => JSON.stringify((x.report.hardware || []).map((h) => [h.what, h.file, h.count, h.length, h.page])), groups = (x) => JSON.stringify((x.report.groups || []).map((g) => [g.key, g.pieces, g.rows.map((r) => r.count)]));
  ok('the small hardware and the groups of the parts list are those of the original', kinds(full) === kinds(english) && english.report.hardware.length > 5 && groups(full) === groups(english), kinds(full) + kinds(english));
  fs.cpSync(edit, path.join(scratch, 'half'), { recursive: true, filter: (f) => path.basename(f) !== 'out' });
  const half = path.join(scratch, 'half'), missing = ['Fit the spindle', 'Base plate', 'Cool it first.'];
  fs.writeFileSync(path.join(half, 'steps.json'), JSON.stringify(doc, null, 1)); pseudoManual(half, { checked: true, without: missing });
  const first = await pdf(half, 'en'), second = await pdf(half, 'de', '--lang', 'de');
  ok('two pictures are drawn again for another language, the one with the name of a cable in it and the one that leaves room for a longer "taken out"', first.code === 0 && first.report.pictures.captured > 50 && second.report.pictures.needed === first.report.pictures.needed && second.report.pictures.captured === 2, JSON.stringify([first.report.pictures, second.report.pictures]));
  ok('the German of this folder is used: a number of a page, a tool, the day', second.html.includes('Innensechskantschl\u00fcssel 2,5 mm') && second.report.updated === 'Stand: 1. Januar 2027' && second.html.includes('Was gebraucht wird'));
  ok('texts without a translation stay as they are and are counted in one line', /language de: 3 of \d+ texts of the manual have no translation and stay as they are written: "Base plate"/.test(second.text) && missing.every((t) => second.html.includes(t)) && !/have no translation/.test(full.text), second.text.slice(-500));
  ok('a translation that was checked says nothing about itself', !/class="(translated|original)"/.test(second.html));
  const plain = [english, first].map((x) => x.html);
  ok('the manual in its own language has nothing of all this', plain.every((h) => h.includes('<html lang="en"') && !/hyphens: auto|class="(translated|original)"|\?lang=/.test(h)) && path.basename(english.pdf) === 'en.pdf');

  // words that just fill the page left the photo of the step 16 mm high, and its caption was cut
  const crowd = JSON.parse(JSON.stringify({ ...doc, languages: ['de'] })), still = crowd.steps.findIndex((s) => !s.parts.length);
  Object.assign(crowd.steps[still], { text: 'Turn each screw until it holds, then a quarter of a turn more. '.repeat(28), pictures: [{ file: 'pictures/board.png', text: 'The board from above.' }] });
  fs.writeFileSync(path.join(half, 'steps.json'), JSON.stringify(crowd)); pseudoManual(half, { checked: true });
  const crowded = await pdf(half, 'voll', '--lang', 'de', '--only', String(still + 1));
  if (measures) {
    const r = await run(python, ['-c', 'import pymupdf,sys\nprint(max([0]+[(i["bbox"][3]-i["bbox"][1])/72*25.4 for p in pymupdf.open(sys.argv[1]) for i in p.get_image_info() if i["width"]==i["height"]==512]))', crowded.pdf || '']);
    ok('the photo of a step with many words stays large enough to see something in it: first its text and its 3D picture take less room', +r.text > 27, r.text + crowded.text.slice(-300));
  }

  // the other way round: written in another language, and translated into English
  const foreign = path.join(scratch, 'foreign');
  fs.cpSync(edit, foreign, { recursive: true, filter: (f) => !['out', 'lang'].includes(path.basename(f)) });
  fs.writeFileSync(path.join(foreign, 'steps.json'), JSON.stringify(doc, null, 1)); writtenInIt(foreign);
  const original = await pdf(foreign, 'm'), into = await pdf(foreign, 'n', '--lang', 'en'), sums = (x) => JSON.stringify((x.report.groups || []).map((g) => [g.key, g.pieces]));
  await Promise.all([checked('written in another language', original), checked('translated into English', into)]);
  ok('a manual that is written in another language is printed in it without --lang, and its parts list has the same groups', path.basename(original.pdf || '') === 'm.pdf' && original.html.includes('<html lang="de"') && original.html.includes('Was gebraucht wird') && !/class="(translated|original)"/.test(original.html) && sums(original) === sums(english), sums(original) + sums(english));
  const page = await (await launch()).newPage({ viewport: { width: 900, height: 1200 } });
  await page.setContent(into.html);
  const note = await page.evaluate(() => { const n = document.querySelector('.translated'), g = document.createRange(), code = document.querySelector('.cover .qr').getBoundingClientRect(); g.selectNodeContents(n); return { border: getComputedStyle(n).borderLeftWidth, free: code.top - g.getBoundingClientRect().bottom, small: getComputedStyle(document.querySelector('.original')).display }; });
  await page.context().browser().close();
  ok('its translation into English says on the cover, in a box of its own, that nobody has checked it', /<b>Translation, not checked<\/b>Nobody has checked this translation yet, and a computer may have made it\. If something looks wrong, the original in German counts\./.test(into.html) && into.html.includes('<html lang="en"') && parseFloat(note.border) > 1 && note.free > 5 && note.small === 'block' && !/hyphens: auto/.test(english.html), JSON.stringify(note));

  // a language that the tools have no words of, in a file that begins with the mark some editors write
  fs.writeFileSync(path.join(half, 'steps.json'), JSON.stringify({ ...doc, languages: ['eo'] }, null, 1)); fs.writeFileSync(path.join(half, 'lang', 'eo.json'), '\ufeff' + JSON.stringify({ texts: { Turntable: 'Turnotablo', constructor: 'Io', 'Base plate': 7, 'Controller board': null, Spindle: '  ' } }));
  const bare = await pdf(half, 'eo', '--lang', 'eo', '--only', '10-12');
  ok('without words of the tools in a language everything around the manual is English, the day and the numbers too', bare.code === 0 && bare.html.includes('<html lang="eo"') && bare.html.includes('<h1>Turnotablo</h1>') && bare.html.includes('Updated 1 January 2027') && bare.html.includes('the original in English counts') && /there is no player\/src\/lang\/eo\.json/.test(bare.text) && bare.html.includes('Controller board'), bare.text.slice(-600));

  // what is counted as not translated is what is printed in the wrong language: a word of the tools is not, an open doubt is
  const noNames = { ...doc, names: undefined }, doubts = doc.steps.flatMap((s) => s.flags).filter((f) => /^[A-Z ]+: /.test(f)).map((f) => f.replace(/^[A-Z ]+: /, ''));
  fs.writeFileSync(path.join(half, 'steps.json'), JSON.stringify(noNames, null, 1)); pseudoManual(half, { without: ['screw', 'motor', 'pulley', 'bearing', 'washer', 'belt', 'circuit board', 'heat-set insert'] });
  const notesOf = () => { const { notes } = manualIn(load(path.join(half, 'steps.json')), path.join(half, 'steps.json'), 'de'); speak(); return notes; }, none = notesOf();
  pseudoManual(half, { without: doubts });
  const four = notesOf();
  ok('the kinds of parts that the tools can say themselves do not count as missing, the texts of open doubts do', !none.length && doubts.length === 4 && four.length === 1 && /: 4 of \d+ texts .*"the key does not get to the screw\."/.test(four[0]), JSON.stringify([none, four]));
  if (measures) {
    const r = await run(python, ['-X', 'utf8', '-c', 'import sys\nsys.path.insert(0, sys.argv[1])\nfrom check_pdf import flat\nprint(flat("\u03a0\u03c1\u03cc\u03c4\u03b1\u03c3\u03b7") == flat("\u03a0\u03a1\u039f\u03a4\u0391\u03a3\u0397"), flat("bildirim") == flat("B\u0130LD\u0130R\u0130M"), flat("no") == flat("on"))', path.join(here, 'print')]);
    ok('the check of a PDF knows the capital letters of Greek and Turkish', r.text.trim() === 'True True False', r.text);
  }

  // every text of the tools has its German, with the same values in each of its forms
  const table = load(path.join(project, 'player', 'src', 'lang', 'de.json')).texts, one = String.raw`(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")`, asked = new Set(), counted = new Set();
  const plainText = (a, b) => JSON.parse(`"${(a ?? b).replace(/\\'/g, "'").replace(/(?<!\\)"/g, '\\"')}"`), values = (t) => [...new Set(t.match(/\{\w+\}/g) || [])].sort().join();
  for (const f of ['make_pdf.mjs', 'make_video.mjs', 'make_clips.mjs', 'film.mjs', 'subtitles.mjs', 'language.mjs']) {
    const code = fs.readFileSync(path.join(here, f), 'utf8').split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    for (const m of code.matchAll(new RegExp(String.raw`\b(?:say|word)\(${one}\s*[,)]`, 'g'))) asked.add(plainText(m[1], m[2]));
    for (const m of code.matchAll(new RegExp(String.raw`\bmany\([^'"]*?,\s*${one},\s*${one}`, 'g'))) counted.add(plainText(m[3], m[4]));
  }
  for (const t of counted) asked.add(t);
  const without = [...asked].filter((t) => !table[t]), wrong = [...asked].filter((t) => table[t] && (typeof table[t] === 'string' ? [table[t]] : Object.values(table[t])).some((form) => values(form) !== values(t)));
  ok('every text the tools print has its German, with the same values in braces', asked.size > 130 && !without.length && !wrong.length, JSON.stringify([asked.size, without, wrong]));
  const single = [...asked].filter((t) => table[t] && !(counted.has(t) ? table[t].one && table[t].other : typeof table[t] === 'string'));
  ok('what counts something has its German for one and for several, the rest has one text', counted.size > 30 && !single.length, JSON.stringify([counted.size, single]));
}

// ------------------------------------------------------------------ a manual of hardware
/** A work folder with these units: [{ id, file, kind, name, shown, shape }]. Each step puts on the units of one file. */
function manualOf(folder, list) {
  const chunks = [], views = [], accessors = [], meshes = [], nodes = [], units = [];
  const put = (array, type, n, more = {}) => {
    views.push({ buffer: 0, byteOffset: chunks.reduce((sum, c) => sum + c.length, 0), byteLength: array.byteLength });
    chunks.push(Buffer.from(array.buffer));
    accessors.push({ bufferView: views.length - 1, componentType: array instanceof Float32Array ? 5126 : 5125, count: n, type, ...more });
    return accessors.length - 1;
  };
  const side = Math.ceil(Math.sqrt(list.length));
  list.forEach((u, i) => {
    const at = u.shape.triangles.flatMap((t) => t.map((k) => u.shape.points[k])), box = [0, 1].map((hi) => [0, 1, 2].map((k) => at.reduce((m, p) => (hi ? Math.max : Math.min)(m, p[k]), hi ? -Infinity : Infinity)));
    const by = i ? [(i % side - side / 2) * 60, (Math.floor(i / side) - side / 2) * 60, 10 - box[0][2]] : [0, 0, 0], up = [];
    for (let k = 0; k < at.length; k += 3) { const [p, q, r] = at.slice(k, k + 3), a = q.map((x, c) => x - p[c]), b = r.map((x, c) => x - p[c]), n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...n) || 1; for (let c = 0; c < 3; c++) up.push(...n.map((x) => x / l)); }
    const attributes = { POSITION: put(new Float32Array(at.flat()), 'VEC3', at.length, { min: box[0], max: box[1] }), NORMAL: put(new Float32Array(up), 'VEC3', at.length) };
    meshes.push({ name: u.file, primitives: [{ attributes, indices: put(Uint32Array.from(at, (_, k) => k), 'SCALAR', at.length), material: 0 }] });
    nodes.push({ name: u.id, mesh: i, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...by, 1], extras: { id: u.id, kind: u.kind, file: u.file } });
    const lies = box.map((q) => q.map((x, k) => x + by[k]));
    units.push({ id: u.id, file: u.file, config: '', kind: u.kind, chapter: 'Hardware', treeOrder: i, fixed: i === 0, box: lies, centre: [0, 1, 2].map((k) => (lies[0][k] + lies[1][k]) / 2) });
  });
  nodes.push({ name: 'CAD', matrix: [0.001, 0, 0, 0, 0, 0, -0.001, 0, 0, 0.001, 0, 0, 0, 0, 0, 1], children: list.map((_, k) => k) });
  const bin = Buffer.concat(chunks), material = { pbrMetallicRoughness: { baseColorFactor: [0.6, 0.6, 0.62, 1], metallicFactor: 0, roughnessFactor: 1 } };
  let text = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [nodes.length - 1] }], nodes, meshes, materials: [material], accessors, bufferViews: views, buffers: [{ byteLength: bin.length }] }));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = (n, what) => { const b = Buffer.alloc(8); b.writeUInt32LE(n, 0); b.write(what, 4, 'latin1'); return b; }, start = Buffer.alloc(12);
  start.write('glTF', 0, 'latin1'); start.writeUInt32LE(2, 4); start.writeUInt32LE(28 + text.length + bin.length, 8);
  fs.mkdirSync(path.join(folder, 'model'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'model', 'model.glb'), Buffer.concat([start, head(text.length, 'JSON'), text, head(bin.length, 'BIN\0'), bin]));
  fs.writeFileSync(path.join(folder, 'model', 'parts.json'), JSON.stringify({ source: 'hardware.step', units_of_length: 'mm', cadUp: [0, 0, 1], rootMatrix: [0.001, 0, 0, 0, 0, 0, 0.001, 0, 0, -0.001, 0, 0, 0, 0, 0, 1], chapters: [], folders: [], units, groups: [], mates: [], omitted: [] }));
  const files = [...new Set(list.map((u) => u.file))];
  fs.writeFileSync(path.join(folder, 'steps.json'), JSON.stringify({
    version: 1, model: 'model/model.glb', title: 'Hardware', names: Object.fromEntries(list.filter((u) => u.name).map((u) => [u.file, { name: u.name, kind: u.shown }])), chapters: [{ id: 'all', title: 'Put it all on the plate', context: [] }],
    steps: files.map((f, k) => ({ id: `all-${k + 1}0`, chapter: 'all', title: k ? `Add part ${k}` : 'Start with the plate', text: '', parts: [{ units: list.filter((u) => u.file === f).map((u) => u.id), from: k ? [0, 0, 30] : [0, 0, 0], motion: k ? 'slide' : 'appear', spin: false }], camera: { dir: [0.6, -0.5, 0.62], fit: null }, tools: [], notes: [], status: 'approved', flags: [] })),
  }, null, 1));
  return folder;
}
if (only.includes('sizes')) {
  const list = [], add = (file, kind, shape, name = '', shown = '', n = 1) => { for (let k = 1; k <= n; k++) list.push({ id: `${file}-${k}`, file, kind, shape, name, shown }); };
  add('Plate', 'part', turned([[330, 0], [330, 10]], { corners: 4 }));
  for (const long of [150, 25, 100, 60, 40]) add(`DIN 912 M8x${long}`, 'fastener', cap(8, long), `M8\u00d7${long}`, 'screw');
  add('DIN 912 M8x400', 'fastener', cap(8, 400), 'M8\u00d7400', 'screw');
  for (const long of [16, 120, 90, 70]) add(`DIN 933 M10x${long}`, 'fastener', tilted(bolt(10, long, 17, 6.4), [0.5, 1.3, 0.8]), `M10\u00d7${long} hex`, 'screw');
  for (const long of [10, 20]) add(`csk M4x${long}`, 'fastener', tilted(sunk(4, long), [0, Math.PI, 0]), `M4\u00d7${long} countersunk`, 'screw', 3);
  add('cap M4x10 a', 'fastener', cap(4, 10), 'M4\u00d710', 'screw', 2); add('cap M4x10 b', 'fastener', tilted(cap(4, 10), [0.3, 0.6, 0.9]), 'M4 x 10', 'screw', 3);      // one screw from two files
  add('M5 cap', 'fastener', cap(5, 12), 'M5\u00d712', 'screw', 2); add('M5 low', 'fastener', cap(5, 12, 2.5), 'M5\u00d712', 'screw', 2);                              // two screws under one name
  add('Hex nut M5', 'nut', nut(5, 8, 4.7), 'M5 nut', '', 4); add('Washer M5', 'washer', turned([[5, 0], [5, 1]], { hole: 2.65 }), 'M5 washer', '', 4);
  add('insert', 'insert', turned([[2.3, 0], [2.3, 5]], { hole: 1.5 }), 'M3 heat-set insert', '', 2); add('sleeve', 'part', turned([[4, 0], [4, 25]], { hole: 2.2 }), 'Spacer 25 mm', '', 2);
  add('ISO 4762 M6x20', 'fastener', cap(6, 16), 'M6\u00d720', 'screw'); add('M8 fine', 'fastener', cap(8, 25, 7), 'M8\u00d71\u00d725', 'screw');      // a model that is too short for its name; a name with the pitch of the thread
  add('M6x12 steel', 'fastener', cap(6, 12), 'M6\u00d712', 'steel screw'); add('M6x12 nylon', 'fastener', cap(6, 12), 'M6\u00d712', 'nylon screw');                 // the same but for what they are made of
  add('1-4-20 x 1in', 'fastener', cap(6.35, 25.4), '1/4-20 \u00d7 1 in', 'screw', 6);
  add('washer 3x10x4', 'washer', turned([[5, 0], [5, 4]], { hole: 1.5 }), 'Idler bearing', '', 3);                                                                     // what the model takes for a washer, but the manual calls it something else
  add('screw washer', 'washer', joined(cap(4, 8), turned([[5, 0], [5, 1]], { hole: 2 }), 7), 'M4\u00d77 screw with a wide washer'); add('Stand-off', 'part', turned([[3, 0], [3, 15]], { hole: 1.5 }), 'Stand-off M3\u00d715');
  // the last word says what a part is, but not one that says which of them it is; a kind that somebody wrote counts: the ring, the spool, the flanged bearing
  const disc = (r) => turned([[r, 0], [r, 4]], { corners: 4 }), groups = [['Front bearing mounting plate', 'bearing', '', 'part'], ['608 ball bearings', 'bearing', 'bearing', 'bearing'], ['Ball bearing with a flange plate', 'bearing', '', 'bearing'], ['Slider', 'bearing', 'bearing', 'bearing'],
    ['Motor bracket', 'motor', '', 'part'], ['Motor left', 'motor', '', 'motor'], ['Stepper motor NEMA 17', 'motor', '', 'motor'], ['Bearing flanged', 'bearing', 'bearing', 'bearing'], ['M3 eye screw', 'part', '', 'screw'], ['M3\u00d78 screw tray', 'part', 'part', 'part'], ['NEMA 17 stepper motor (40 mm)', 'motor', 'motor', 'motor'], ['Screw terminal', 'pcb', '', 'board'], ['Stepper driver', 'motor', 'motor', 'board'], ['Belt pulley 38t', 'pulley', '', 'drive'], ['GT2 belt 6 mm', 'belt', '', 'drive'],
    ['Cover front bearing', 'part', '', 'part'], ['Ring', 'part', 'bearing', 'bearing'], ['Spool for the belt', 'belt', 'part', 'part'], ['M4 screw zinc plated', 'fastener', 'screw', 'screw']];
  groups.forEach(([name, kind, shown], i) => add(`thing ${i}`, kind, disc(70 + i), name, shown));
  add('shim a', 'washer', turned([[6, 0], [6, 1.5]], { hole: 3 }), '\u0428\u0430\u0439\u0431\u0430 \u0410', 'washer'); add('shim b', 'washer', turned([[6, 0], [6, 1.5]], { hole: 3 }), '\u0428\u0430\u0439\u0431\u0430 \u0411');      // names in other letters, with a kind and without
  add('big ring', 'part', turned([[40, 0], [40, 6]], { hole: 30 }), 'Motor spacer'); add('holder', 'part', turned([[8, 0], [8, 6]]), 'Nut holder'); add('rod', 'part', turned([[4, 0], [4, 40]]), 'Shaft');
  const data = manualOf(path.join(scratch, 'hardware'), list), a4 = await pdf(data, 'hw'), letter = await pdf(data, 'letter', '--paper', 'letter');
  await Promise.all([checked('many kinds, A4', a4), checked('many kinds, Letter', letter)]);
  const h = a4.report.hardware || [], named = (n) => h.filter((x) => x.name === n), names = h.map((x) => x.name);
  const made = { 'M8\u00d7150': [158, 14.4], 'M8\u00d725': [33, 14.4], 'M10\u00d7120 hex': [126.4, 17 * HEX], 'M4\u00d720 countersunk': [20, 8], 'M5 nut': [4.7, 8 * HEX], 'M5 washer': [1, 10], 'M3 heat-set insert': [5, 4.6], 'Spacer 25 mm': [25, 8] };
  ok('each kind has the length and width it was made with', Object.entries(made).every(([n, [l, w]]) => named(n).length === 1 && near(named(n)[0].length, l, 0.02) && near(named(n)[0].width, w, 0.04) && near(named(n)[0].side.mm[1], l, 0.02) && near(named(n)[0].side.mm[0], w, 0.04)), JSON.stringify(h.map((x) => [x.name, x.length, x.width])));
  ok('similar ones stand side by side: by diameter, by head, by length', names.join() === ['M4 x 10 / M4\u00d710', 'M4\u00d77 screw with a wide washer', 'M4\u00d710 countersunk', 'M4\u00d720 countersunk', 'M5\u00d712', 'M5\u00d712', 'M6\u00d712', 'M6\u00d712', 'M6\u00d720', 'M8\u00d71\u00d725', 'M8\u00d725', 'M8\u00d740', 'M8\u00d760', 'M8\u00d7100', 'M8\u00d7150', 'M10\u00d716 hex', 'M10\u00d770 hex', 'M10\u00d790 hex', 'M10\u00d7120 hex', '1/4-20 \u00d7 1 in', 'M5 nut', 'M5 washer', '\u0428\u0430\u0439\u0431\u0430 \u0410', '\u0428\u0430\u0439\u0431\u0430 \u0411', 'M3 heat-set insert', 'Stand-off M3\u00d715', 'Spacer 25 mm'].join(), names.join());
  ok('one screw from two files is shown once, with both names and all pieces', named('M4 x 10 / M4\u00d710').length === 1 && named('M4 x 10 / M4\u00d710')[0].count === 5);
  ok('two screws under one name are both shown, with their files', named('M5\u00d712').length === 2 && named('M5\u00d712').every((x) => /CAD file M5 (cap|low)/.test(x.kind)), JSON.stringify(named('M5\u00d712').map((x) => x.kind)));
  ok('screws of one size but of two materials are two kinds', named('M6\u00d712').map((x) => x.kind).sort().join() === 'nylon screw,steel screw', JSON.stringify(named('M6\u00d712').map((x) => x.kind)));
  const listed = new Map(a4.report.groups.flatMap((g) => g.rows.map((r) => [r.name, g.key])));
  ok('a part stands in the group its last word says, a circuit board stays one, a kind that was given counts', groups.every(([name, , , group]) => listed.get(name) === group), JSON.stringify(groups.map(([name, , , group]) => [name, group, listed.get(name)]).filter((x) => x[1] !== x[2])));
  const screws = a4.report.groups.find((g) => g.key === 'screw'), ticks = a4.html.slice(a4.html.lastIndexOf('id="checklist"'));
  ok('a screw with a washer on it is a screw in the group, in the count, in the checklist and at true size', listed.get('M4\u00d77 screw with a wide washer') === 'screw' && ticks.includes('M4\u00d77 screw with a wide washer') && named('M4\u00d77 screw with a wide washer')[0].what === 'screw'
    && screws.pieces === list.filter((u) => u.kind === 'fastener' || u.file === 'screw washer' || u.name === 'M3 eye screw').length && a4.report.says.parts.includes(`${screws.pieces} screws`), JSON.stringify([screws.pieces, a4.report.says.parts]));
  const odd = [...a4.html.matchAll(/<div class="odd">([^<]*)<\/div>/g)].map((m) => m[1]);
  ok('a screw whose model is not as long as its name says so, on the page and to the author', odd.join() === 'Drawn 16 mm long, as in the CAD model' && /M6\u00d720 is 16 mm long in the CAD model, its name says 20 mm/.test(a4.text) && a4.text.split('long in the CAD model').length === 2, JSON.stringify([odd, a4.text.slice(-500)]));
  ok('what the manual calls a bearing is no washer', !names.includes('Idler bearing'), names.join());
  ok('what is too large for the page is named, parts of the machine are left out', a4.html.includes('Too large for this page: M8\u00d7400, M3 eye screw, M4 screw zinc plated.') && !names.some((n) => /400|Motor|holder|Shaft|Plate/.test(n)), names.join());
  ok('the kinds fill more than one page', new Set(h.map((x) => x.page)).size > 1, JSON.stringify(h.map((x) => x.page)));
}
console.log(`${count - failed} of ${count} checks passed`);
process.exit(failed ? 1 : 0);
