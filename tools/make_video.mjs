// Make a video of an assembly manual: every frame is drawn by the player itself and encoded with ffmpeg.
//
//   node tools/make_video.mjs --data <dir> --out <dir> [options]
//     --data <dir>       data folder with model/ and the steps file                         (required)
//     --out <dir>        output folder                                                      (required)
//     --steps <file>     steps file inside the data folder                                  (default steps.json)
//     --name <base>      base name of the files that are written                            (default "manual")
//     --only <list>      which steps: ids, numbers from 1, ranges   e.g. "<step id>,5,8-12" (default: all)
//     --chapter <id>     only the steps of one chapter
//     --size <WxH>       frame size in pixels, even numbers                                 (default 1920x1080)
//                          wide sizes put the text beside the 3D view; 1080x1080 and 1080x1920 put it underneath
//     --fps <n>          frames per second                                                  (default 30)
//     --speed <x>        2 plays every step twice as fast, 0.5 half as fast                 (default 1)
//     --rest <s>         seconds the finished step stands still before the next one, at least (default 1.5)
//     --wps <n>          words a second a reader manages: every finished step stands for as long as its panel takes to
//                        read (title, text, open doubts, notes), never shorter than --rest      (default 4, about 240 a minute;
//                        the panel is on screen while the step plays too, so this is a calm pace. 0 = --rest for every step)
//     --max-hold <s>     the longest a finished step stands for reading                     (default 30)
//     --plan             only say how long the video would be and how long each step stands; draws and writes nothing
//     --cover <s>        seconds the cover is shown at the start; 0 = no cover              (default 4)
//     --card <s>         seconds the card at the start of a chapter is shown; 0 = no cards  (default 3.5)
//     --per-chapter      also write one video per chapter, beside the whole
//     --final            show no "proposal" marks and no open doubts (a manual in which every step is approved shows none anyway)
//     --title <text>     title on the cover                    (default: "title" of the steps file, else the name of the CAD assembly)
//     --subtitle <text>  small line above the title                                         (default "Assembly manual")
//     --webm             also write the whole video as WebM (VP9); this roughly doubles the time
//     --crf <n>          H.264 quality, lower is better and bigger                          (default 18)
//     --ss <n>           supersampling of the 3D view per axis, 1..4                        (default 2)
//     --ffmpeg <file>    the ffmpeg to use              (default: FFMPEG_PATH, else the one of the npm package ffmpeg-static in tools/)
//     --draft            draw every frame once instead of twice (see below): a third faster, for trying things out
//     --headed           show the browser windows
//   node tools/make_video.mjs --chapters-of <file.timeline.json>
//                        only write the chapter list of a video that exists, beside its timeline
//
// What is written into --out:
//     <name>.mp4                      H.264 (High), yuv420p, BT.709, constant frame rate, index at the front (plays while loading)
//     <name>.timeline.json            cover, chapters and steps with start and end in seconds, and what was checked on the file
//     <name>.chapters.txt             the chapter list, for the description of an online video
//     <name>_chapter_NN_<id>.mp4      with --per-chapter, each with its own .timeline.json
//     <name>.webm                     with --webm
//
// How it works. The player page runs with ?capture=1 at the size of the 3D view. For every frame the tool calls
// window.__player.seek(step, t), copies the canvas into the frame, lays the text panel over it and hands the raw pixels to
// ffmpeg. Nothing is recorded from a screen and nothing depends on how fast this PC is: the same input gives the same file.
// Each step plays at the player's own timing (window.__player.steps(): duration, camEnd, moveEnd) divided by --speed,
// then rests for as long as its panel takes to read (timeline: "hold", from the words the player counts for the step). A step that follows a card or the cover keeps its length but does not show the camera travelling there
// from the view of the chapter before, which the card has just hidden: for that time (timeline: "held") the view the
// camera arrives at stands still, the parts waiting at their start, then they move as in every other step.
// The panel, the cover and the chapter cards are laid out by a second page from what the reader view shows
// (window.__player.describe / chapter / picture), so names, counts, pictures and doubts are the player's.
//
// The same input gives the same file, byte for byte. One thing had to be done for that: the graphics card of a PC can
// draw a few pixels of the same picture differently from one time to the next (measured on the PC this was written on: up
// to 13 pixels, in about one drawing of a hundred, on some steps). So every frame is drawn twice and taken only when both
// drawings are the same; if not it is drawn again. The same goes for the part pictures and the pictures on the cards.
//
// Fails with exit code 1 and a message on: a steps file with errors, a console or page error, a frame of the wrong size,
// ffmpeg stopping, or a finished file whose codec, size, frame rate or number of frames is not what was asked for.
// Files are written as <file>.part and renamed when they are complete. No browser, server or ffmpeg is left running.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer, listen, buildPlayer, npmIn } from '../player/serve.mjs';
import { launch, pictureData } from './browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// ------------------------------------------------------------------ options
const VALUE = ['data', 'out', 'steps', 'name', 'only', 'chapter', 'size', 'fps', 'speed', 'rest', 'wps', 'max-hold', 'cover', 'card', 'title', 'subtitle', 'crf', 'ss', 'ffmpeg', 'chapters-of'];
const FLAG = ['per-chapter', 'final', 'webm', 'draft', 'plan', 'headed', 'help', 'h'];
function die(msg) { console.error('make_video: ' + msg); process.exit(1); }
const args = {};
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) die(`"${a}" is not an option (options start with --; put values with spaces in quotes)`);
    const n = a.slice(2);
    if (FLAG.includes(n)) args[n] = true;
    else if (VALUE.includes(n)) { if (i + 1 >= argv.length) die(`--${n} wants a value`); args[n] = argv[++i]; }
    else die(`unknown option --${n} (see --help)`);
  }
}
if (args.help || args.h) { const top = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/); console.log(top.slice(0, top.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }
const num = (name, def, min, max) => {
  if (args[name] === undefined) return def;
  const v = Number(args[name]);
  if (!Number.isFinite(v) || v < min || v > max) die(`--${name} wants a number from ${min} to ${max}, got "${args[name]}"`);
  return v;
};
/**
 * The chapter list for the description of an online video, from a timeline: one line per chapter, "m:ss title". Video sites want the first
 * line at 0:00 (the cover counts to the first chapter) and at least 10 seconds per chapter, or it shows none of them:
 * a chapter that is shorter gets no line of its own and runs under the one before.
 */
function chapterList(tl) {
  const clock = (t) => { t = Math.floor(t); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60; return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(t % 60).padStart(2, '0'); };
  const marks = (tl.chapters || []).map((c) => ({ start: c.start, end: c.end, title: c.title || c.id }));
  if (marks.length) marks[0].start = 0;
  const lines = [], merged = [];
  marks.forEach((m, k) => {
    const prev = lines[lines.length - 1];
    const end = k + 1 < marks.length ? marks[k + 1].start : tl.duration;
    if (prev && (Math.floor(m.start) - Math.floor(prev.start) < 10 || (k === marks.length - 1 && end - m.start < 10))) { merged.push(m.title); return; }
    lines.push(m);
  });
  return { text: lines.map((l) => `${clock(l.start)} ${l.title}`).join('\n') + '\n', lines: lines.length, merged };
}
if (args['chapters-of']) {
  const file = path.resolve(args['chapters-of']);
  let tl;
  try { tl = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { die(`cannot read the timeline ${file}: ${e.message}`); }
  if (!Array.isArray(tl.chapters)) die(`${file} is not a timeline of make_video (no "chapters")`);
  const list = chapterList(tl);
  const out = file.replace(/\.timeline\.json$/i, '').replace(/\.json$/i, '') + '.chapters.txt';
  fs.writeFileSync(out, list.text);
  process.stdout.write(list.text);
  if (list.merged.length) console.error(`make_video: note: ${list.merged.length} chapter(s) shorter than 10 seconds have no line of their own: ${list.merged.join('; ')}`);
  if (list.lines < 3) console.error('make_video: note: video sites only show chapters when there are at least three');
  console.log('make_video: chapter list ' + out);
  process.exit(0);
}
if (!args.data) die('say which manual: --data <work folder with model/ and steps.json>, for example --data work/turntable --out <folder for the video>');
if (!args.out && !args.plan) die('--out <dir> is required: the folder the video is written into');
const data = path.resolve(args.data);
const outDir = path.resolve(args.out || '.');
const stepsFile = args.steps || 'steps.json';
const baseName = String(args.name || 'manual').replace(/[^\w.-]+/g, '_');
const sizeM = /^(\d+)x(\d+)$/i.exec(args.size || '1920x1080');
if (!sizeM) die(`--size wants WxH, got "${args.size}"`);
const W = +sizeM[1], H = +sizeM[2];
if (W % 2 || H % 2) die(`--size wants even numbers (H.264 in yuv420p cannot store odd sizes), got ${W}x${H}`);
if (W < 480 || H < 360 || W > 4096 || H > 4096) die(`--size ${W}x${H} is outside 480x360 .. 4096x4096`);
const fps = num('fps', 30, 1, 120);
if (!Number.isInteger(fps)) die(`--fps wants a whole number, got "${args.fps}"`);
const speed = num('speed', 1, 0.05, 20);
const restS = num('rest', 1.5, 0, 60);
const wps = num('wps', 4, 0, 50);
const maxHoldS = Math.max(restS, num('max-hold', 30, 0, 600));
const coverS = num('cover', 4, 0, 60);
const cardS = num('card', 3.5, 0, 60);
const crf = num('crf', 18, 0, 40);
const ss = num('ss', 2, 1, 4);
const FADE_S = 0.4;                       // cross-fade between a card and what follows it
if (!fs.existsSync(path.join(data, stepsFile))) die(`no steps file ${path.join(data, stepsFile)}`);

// ------------------------------------------------------------------ ffmpeg
function findFfmpeg() {
  const given = args.ffmpeg || process.env.FFMPEG_PATH;
  if (given) { if (!fs.existsSync(given)) die(`ffmpeg not found at ${given}`); return path.resolve(given); }
  let p = null;
  try { p = require('ffmpeg-static'); } catch { p = null; }
  if (!p || !fs.existsSync(p)) die(`no ffmpeg. Run this once: ${npmIn(here)} (it brings the package ffmpeg-static), or name one with --ffmpeg <file>`);
  return p;
}
const ffmpeg = findFfmpeg();
{
  const r = spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  if (r.status !== 0) die(`${ffmpeg} does not run: ${(r.stderr || r.error || '').toString().slice(0, 300)}`);
  if (!/\blibx264\b/.test(r.stdout)) die(`${ffmpeg} has no libx264 encoder`);
  if (args.webm && !/\blibvpx-vp9\b/.test(r.stdout)) die(`${ffmpeg} has no libvpx-vp9 encoder: leave --webm out`);
}
let ffprobe = null;
try { ffprobe = require('@ffprobe-installer/ffprobe').path; if (!fs.existsSync(ffprobe)) ffprobe = null; } catch { ffprobe = null; }

// ------------------------------------------------------------------ the player must be built and current
{
  const why = buildPlayer((m) => console.error('make_video: ' + m));
  if (why) die(why);
}

// ------------------------------------------------------------------ geometry
// All sizes of the layout are "design pixels": pixels of a 1080-high frame (1080-wide when the text is underneath).
// The pages run at a device pixel ratio of 1.5 where the size allows it, so that everything the player draws at a fixed
// size (ink lines, path lines, "4 x" labels) comes out one and a half times as large as on a desk screen: a video is
// watched from further away, or on a phone.
function geometry() {
  const side = W / H >= 1.45;
  const S = side ? H / 1080 : W / 1080;
  const r12 = (x) => Math.max(12, Math.round(x / 12) * 12);
  let stage, panel;
  if (side) { const pw = r12(W * 0.335); stage = { x: 0, y: 0, w: W - pw, h: H }; panel = { x: W - pw, y: 0, w: pw, h: H }; }
  else { const sh = r12(H * (W >= H ? 0.58 : 0.56)); stage = { x: 0, y: 0, w: W, h: sh }; panel = { x: 0, y: sh, w: W, h: H - sh }; }
  const whole = (c) => [W, H, stage.w, stage.h].every((v) => Number.isInteger(v / c));
  const dpr = [2, 1.5, 1].find((c) => c <= Math.max(1, 1.5 * S) + 1e-9 && whole(c)) || 1;
  return { side, S, dpr, u: S / dpr, stage, panel };
}
const geo = geometry();

// ------------------------------------------------------------------ the layout page: panel, cover and chapter cards
function layoutHtml() {
  const px = (v) => (v / geo.dpr) + 'px';
  const { stage: st, panel: pn } = geo;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>
:root{--u:${geo.u}px;--k:1;--f:calc(var(--u)*var(--k));--accent:#f26b1d;--accent-ink:#b84a08;--ink:#1a1d21;--muted:#5b6470;--rule:#dde1e6;--stage:#eef0f2;--tile:#f4f5f7;--warn-bg:#fff4e5;--warn-ink:#8a4b00;--warn-rule:#e9b77a}
*{box-sizing:border-box}
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;text-rendering:geometricPrecision}
#frame{position:absolute;inset:0;overflow:hidden}
.stage{position:absolute;left:${px(st.x)};top:${px(st.y)};width:${px(st.w)};height:${px(st.h)}}
.tag{position:absolute;left:calc(26*var(--u));top:calc(24*var(--u));padding:calc(7*var(--u)) calc(20*var(--u));border-radius:calc(26*var(--u));background:var(--warn-bg);border:calc(2*var(--u)) solid var(--warn-rule);color:var(--warn-ink);font-size:calc(25*var(--u));font-weight:600;white-space:nowrap}
.tag b{letter-spacing:.07em;text-transform:uppercase;margin-right:.55em}
.panel{position:absolute;left:${px(pn.x)};top:${px(pn.y)};width:${px(pn.w)};height:${px(pn.h)};background:#fff;padding:calc(32*var(--u)) calc(38*var(--u)) calc(26*var(--u))}
body.side .panel{border-left:calc(2*var(--u)) solid var(--rule)}
body.stack .panel{border-top:calc(2*var(--u)) solid var(--rule);padding-top:calc(24*var(--u))}
.fit{height:100%;overflow:hidden}
body.stack .panel .fit.two{column-count:2;column-gap:calc(44*var(--u));column-fill:auto}
.fit>*{break-inside:avoid}
.chap{color:var(--muted);font-size:calc(23*var(--f));font-weight:600;line-height:1.25;overflow-wrap:anywhere}
.chap b{font-size:calc(22*var(--f));font-weight:700;letter-spacing:.05em;text-transform:uppercase;white-space:nowrap}
.bar{height:calc(6*var(--u));margin:calc(13*var(--f)) 0 calc(20*var(--f));background:var(--rule);border-radius:calc(3*var(--u));overflow:hidden}
.bar i{display:block;height:100%;background:var(--accent)}
.no{display:flex;flex-wrap:wrap;align-items:center;gap:calc(6*var(--f)) calc(14*var(--f));color:var(--accent-ink);font-size:calc(25*var(--f));font-weight:700;letter-spacing:.05em;text-transform:uppercase}
.mark{padding:calc(2*var(--f)) calc(14*var(--f));border-radius:calc(20*var(--f));border:calc(2*var(--u)) solid #e3c9a6;background:var(--warn-bg);color:var(--warn-ink);font-size:calc(22*var(--f));font-weight:600;letter-spacing:0;text-transform:none;white-space:nowrap}
h1{margin:calc(8*var(--f)) 0 calc(14*var(--f));font-size:calc(46*var(--f));line-height:1.14;font-weight:700;overflow-wrap:anywhere}
.text{margin:0 0 calc(22*var(--f));font-size:calc(31*var(--f));line-height:1.34;color:#30363d;overflow-wrap:anywhere}
ul{list-style:none;margin:0 0 calc(22*var(--f));padding:0;display:grid;gap:calc(10*var(--f))}
.doubts li,.notes li{padding:calc(11*var(--f)) calc(16*var(--f)) calc(13*var(--f));border-radius:calc(12*var(--f));font-size:calc(26*var(--f));line-height:1.3;overflow-wrap:anywhere}
.doubts li{background:var(--warn-bg);border:calc(2*var(--u)) solid var(--warn-rule);border-left:calc(8*var(--u)) solid var(--accent);color:var(--warn-ink)}
.notes li{background:var(--tile);border-left:calc(8*var(--u)) solid #9aa3ad}
.notes li.warning{background:var(--warn-bg);border-left-color:var(--accent);color:var(--warn-ink)}
.lb{display:block;font-size:calc(20*var(--f));font-weight:700;letter-spacing:.06em;text-transform:uppercase;margin-bottom:calc(3*var(--f))}
.tx{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}
.links{margin:0 0 calc(22*var(--f));font-size:calc(25*var(--f));line-height:1.3;color:#30363d;overflow-wrap:anywhere}
.photos{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:calc(14*var(--f));margin:0 0 calc(22*var(--f));align-items:start}
.photos figure{min-width:0;margin:0}
.photos img{display:block;width:100%;max-height:calc(var(--h,300)*var(--f));object-fit:contain;border-radius:calc(12*var(--f));border:calc(2*var(--u)) solid var(--rule);background:#fff}
.photos figcaption{margin-top:calc(6*var(--f));font-size:calc(23*var(--f));line-height:1.25;color:#30363d;overflow-wrap:anywhere}
.photos.short figcaption{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.parts li{display:flex;align-items:center;gap:calc(16*var(--f));padding:calc(6*var(--f)) calc(16*var(--f)) calc(6*var(--f)) calc(6*var(--f));border-radius:calc(14*var(--f));background:var(--tile);min-width:0}
.parts img{width:calc(92*var(--f));height:calc(92*var(--f));border-radius:calc(10*var(--f));background:#fff;flex:none;display:block}
.parts .qty{font-size:calc(34*var(--f));font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.parts .nm{min-width:0;font-size:calc(29*var(--f));line-height:1.2;overflow-wrap:anywhere}
.parts .kd{display:block;color:var(--muted);font-size:calc(23*var(--f))}
.parts.many{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
.parts.many li{gap:calc(10*var(--f));padding-right:calc(10*var(--f))}
.parts.many img{width:calc(64*var(--f));height:calc(64*var(--f))}
.parts.many .qty{font-size:calc(27*var(--f))}
.parts.many .nm{font-size:calc(24*var(--f))}
.parts.many .kd{font-size:calc(20*var(--f))}
.opt{margin:calc(10*var(--f)) 0 calc(4*var(--f));padding:calc(9*var(--f)) calc(16*var(--f)) calc(11*var(--f));border-radius:calc(12*var(--f));background:#eaf1fb;border:calc(2*var(--u)) solid #bfd0ea;color:#1d4a86;font-size:calc(25*var(--f));line-height:1.3;overflow-wrap:anywhere}
.opt b{margin-right:.6em;font-size:calc(20*var(--f));letter-spacing:.06em;text-transform:uppercase}
.card .opt{display:inline-block;margin:0 0 calc(26*var(--f));font-size:calc(29*var(--f))}
.card .opt b{font-size:calc(22*var(--f))}
.more{color:var(--muted);font-size:calc(24*var(--f));margin:calc(-10*var(--f)) 0 calc(20*var(--f))}
.tools{display:flex;flex-wrap:wrap;gap:calc(10*var(--f));margin:0 0 calc(22*var(--f))}
.tools span{padding:calc(5*var(--f)) calc(18*var(--f));border-radius:calc(24*var(--f));border:calc(2*var(--u)) solid var(--rule);background:#fff;font-size:calc(25*var(--f));white-space:nowrap}
.tools span::before{content:"Tool: ";color:var(--muted)}
.card .tools span::before{content:none}
/* cover and chapter cards: the whole frame */
.card{position:absolute;inset:0;background:var(--stage);display:flex;align-items:stretch;gap:calc(60*var(--u));padding:calc(64*var(--u)) calc(72*var(--u))}
.card::before{content:"";position:absolute;left:0;top:0;bottom:0;width:calc(14*var(--u));background:var(--accent)}
.card .txt{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;justify-content:center}
.card .fit{height:auto;max-height:100%}
.card .pic{flex:none;align-self:center;height:100%;aspect-ratio:1;max-width:50%;background:#fff;border-radius:calc(28*var(--u));border:calc(2*var(--u)) solid var(--rule);overflow:hidden}
.card .pic img{display:block;width:100%;height:100%}
body.stack .card{flex-direction:column-reverse;gap:calc(34*var(--u));padding:calc(48*var(--u)) calc(56*var(--u))}
body.stack .card::before{bottom:auto;right:0;width:auto;height:calc(14*var(--u))}
body.stack .card .pic{height:54%;max-width:100%}
body.stack .card .txt{justify-content:flex-start}
.kicker{color:var(--accent-ink);font-size:calc(29*var(--f));font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.card h1{margin:calc(12*var(--f)) 0 calc(22*var(--f));font-size:calc(80*var(--f));line-height:1.08}
.cover h1{font-size:calc(132*var(--f));letter-spacing:-.01em}
.facts{margin:0 0 calc(30*var(--f));font-size:calc(42*var(--f));line-height:1.25;color:#30363d}
.facts small{display:block;margin-top:calc(8*var(--f));font-size:calc(30*var(--f));color:var(--muted)}
.prop{display:inline-block;margin:0 0 calc(26*var(--f));padding:calc(13*var(--f)) calc(22*var(--f)) calc(15*var(--f));border-radius:calc(14*var(--f));background:var(--warn-bg);border:calc(2*var(--u)) solid var(--warn-rule);border-left:calc(8*var(--u)) solid var(--accent);color:var(--warn-ink);font-size:calc(29*var(--f));line-height:1.3}
.card h3{margin:calc(4*var(--f)) 0 calc(10*var(--f));font-size:calc(22*var(--f));letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.card .parts li{background:#fff}
.card .parts img{background:var(--tile)}
</style></head><body class="${geo.side ? 'side' : 'stack'}"><div id="frame"></div><script>
const frame = document.getElementById('frame');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const setK = (k) => document.documentElement.style.setProperty('--k', String(k));
const over = (box) => box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1;
const pictures = () => Promise.all([...document.images].map((im) => im.decode().catch(() => { if (im.dataset.file) throw new Error('the picture "' + im.dataset.file + '" of a step cannot be shown'); })));
const rows = (parts) => parts.map((p) => '<li><img alt="" src="' + p.picture + '"><span class="qty">' + p.count + ' \\u00d7</span><span class="nm">' + esc(p.name) + (p.kind ? '<span class="kd">' + esc(p.kind) + '</span>' : '') + '</span></li>').join('');
// a step or a chapter that is optional: the mark and the condition
const optional = (d) => (d.optional ? '<div class="opt"><b>Optional</b>' + esc(d.condition || '') + '</div>' : '');
const tools = (list) => (list.length ? '<div class="tools">' + list.map((t) => '<span>' + esc(t) + '</span>').join('') + '</div>' : '');
// Make the text smaller until it fits its box; what still does not fit is cut, and the caller is told.
function fit(box, min) {
  let k = 1;
  setK(1);
  while (over(box) && k > min + 1e-9) { k = Math.round((k - 0.04) * 100) / 100; setK(k); }
  return k;
}
window.showStep = async (d, o) => {
  const mark = !d.approved && !o.final;
  const doubts = o.final ? [] : d.doubts;
  frame.innerHTML = '<div class="stage">' + (mark ? '<div class="tag"><b>Proposal</b>not checked yet</div>' : '') + '</div>'
    + '<div class="panel"><div class="fit">'
    + '<div class="chap"><b>' + esc(o.chapterNo) + '</b>' + (o.chapterTitle ? ' \u00b7 ' + esc(o.chapterTitle) : '') + '</div>'
    + '<div class="bar"><i style="width:' + (100 * d.number / d.total).toFixed(3) + '%"></i></div>'
    + '<div class="no"><span>Step ' + d.number + ' of ' + d.total + '</span>' + (mark ? '<span class="mark">proposed, not checked yet</span>' : '') + '</div>'
    + optional(d)
    + '<h1>' + esc(d.title) + '</h1>'
    + (d.text ? '<p class="text">' + esc(d.text) + '</p>' : '')
    + d.links.map((x) => '<p class="links"><b>' + esc(x.text) + '</b>' + (x.text === x.address ? '' : '<br>' + esc(x.address)) + '</p>').join('')
    + (doubts.length ? '<ul class="doubts">' + doubts.map((x) => '<li><b class="lb">Open doubt: ' + esc(x.label) + '</b><span class="tx">' + esc(x.text) + '</span></li>').join('') + '</ul>' : '')
    + (d.pictures.length ? '<div class="photos" style="--n:' + Math.min(3, d.pictures.length) + '">' + d.pictures.map((p) => '<figure><img alt="" data-file="' + esc(p.file) + '" src="' + p.url + '">' + (p.text ? '<figcaption>' + esc(p.text) + '</figcaption>' : '') + '</figure>').join('') + '</div>' : '')
    + (d.parts.length ? '<ul class="parts' + (d.parts.length > 3 ? ' many' : '') + '">' + rows(d.parts) + '</ul>' : '')
    + tools(d.tools)
    + (d.notes.length ? '<ul class="notes">' + d.notes.map((x) => '<li class="' + (x.kind === 'warning' ? 'warning' : 'note') + '"><b class="lb">' + esc(x.kind) + '</b>' + esc(x.text) + '</li>').join('') + '</ul>' : '')
    + '</div></div>';
  await pictures();
  const box = frame.querySelector('.fit');
  const stack = document.body.classList.contains('stack');
  // the owner's own pictures stand beside the text as long as there is room for them at the smallest size of the text
  let left = 0;
  const own = frame.querySelector('.photos');
  setK(0.72);
  if (stack) box.classList.add('two');
  const lower = () => { for (const h of [300, 230, 170]) { own.style.setProperty('--h', h); if (!over(box)) return true; } return false; };
  if (own && !lower()) {                             // smaller pictures first, then two lines for each caption, then fewer pictures
    own.classList.add('short');
    while (!lower() && own.children.length) { own.lastElementChild.remove(); left++; }
    for (let n = Math.min(3, own.children.length); left && n && n <= 3; n++) { own.style.setProperty('--n', n); if (lower()) break; }      // the ones that stay use the whole width
  }
  if (own && !own.children.length) own.remove();
  box.classList.remove('two');
  let k = fit(box, stack ? 1 : 0.72), cut = false;
  if (stack && over(box)) { box.classList.add('two'); k = fit(box, 0.72); }
  if (over(box) && d.parts.length > 1 && d.parts.length <= 3) { frame.querySelector('.parts').classList.add('many'); k = fit(box, 0.72); }
  if (over(box)) {                                   // last resort: shorten the doubts, which are the longest texts
    const tx = [...frame.querySelectorAll('.doubts .tx')];
    for (let lines = 9; lines >= 2 && over(box) && tx.length; lines--) { for (const e of tx) e.style.webkitLineClamp = String(lines); cut = true; }
  }
  return { k, cut, over: over(box), left };
};
function card(cls, text, picture, min) {
  // a chapter of actions only (calibrate, check) may have nothing to draw: then the card is its text alone
  frame.innerHTML = '<div class="card ' + cls + '"><div class="txt"><div class="fit">' + text + '</div></div>' + (picture ? '<div class="pic"><img alt="" src="' + picture + '"></div>' : '') + '</div>';
  return pictures().then(() => {
    const box = frame.querySelector('.fit');
    const k = fit(box, min);
    let cut = 0;
    const ul = frame.querySelector('.parts');
    while (ul && over(box) && ul.children.length > 2) {  // more kinds of parts than fit: say how many are not shown
      ul.lastElementChild.remove();
      cut++;
      let m = frame.querySelector('.more');
      if (!m) { m = document.createElement('p'); m.className = 'more'; ul.after(m); }
      m.textContent = 'and ' + cut + ' more kind' + (cut === 1 ? '' : 's') + ' of parts';
    }
    return { k, cut, over: over(box) };
  });
}
window.showChapter = (d, o) => card('chapter',
  '<div class="kicker">Chapter ' + d.number + ' of ' + d.of + ' \\u00b7 ' + d.steps + ' step' + (d.steps === 1 ? '' : 's') + (d.optional ? ' \\u00b7 optional' : '') + '</div>'
  + '<h1>' + esc(d.title) + '</h1>'
  + optional(d)
  + (o.proposal ? '<div class="prop"><b class="lb">Proposal, not checked yet</b>' + esc(o.proposal) + '</div>' : '')
  + (d.parts.length ? '<h3>Parts</h3><ul class="parts many">' + rows(d.parts) + '</ul>' : '')
  + (d.tools.length ? '<h3>Tools</h3>' + tools(d.tools) : ''), o.picture, 0.9);
window.showCover = (o) => card('cover',
  (o.subtitle ? '<div class="kicker">' + esc(o.subtitle) + '</div>' : '')
  + '<h1>' + esc(o.title) + '</h1>'
  + '<p class="facts">' + esc(o.facts) + (o.piece ? '<small>' + esc(o.piece) + '</small>' : '') + '</p>'
  + (o.proposal ? '<div class="prop"><b class="lb">Proposal, not checked yet</b>' + esc(o.proposal) + '</div>' : ''), o.picture, 0.4);
</script></body></html>`;
}

// ------------------------------------------------------------------ the compositor, run inside the player page
// One canvas of the frame size. A frame is: the 3D canvas of the player in its place, then the picture of the panel on
// top (it is see-through where the 3D view is). The pixels go to this tool by HTTP on the same origin, straight into ffmpeg.
function compositor(o) {
  const P = window.__player;
  const gl = document.querySelector('#gl');
  const comp = new OffscreenCanvas(o.W, o.H);
  const ctx = comp.getContext('2d', { alpha: false, willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  const pics = new Map();                           // name -> ImageBitmap or OffscreenCanvas of the frame size
  const ease = (x) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * x * (x * (x * 6 - 15) + 10); };
  const pic = (name) => { const p = pics.get(name); if (!p) throw new Error('no picture "' + name + '"'); return p; };
  // Frames are sent packed, without loss: Chromium uploads only about 35 MB a second, and a raw frame is 8 MB.
  // Words of 32 bits: 0x80000000 | n, pixel = n times that pixel; 0x40000000 | n = n pixels as in the frame sent before;
  // n, n pixels = as they come. The tool unpacks into the frame it holds; a check sum over the whole frame goes along
  // with every still and every sixteenth moving frame.
  const N = o.W * o.H;
  const prev = new Uint32Array(N);
  const enc = new Uint32Array(N + (N >> 1) + 16);
  function pack(src) {
    let n = 0, i = 0;
    while (i < N) {
      const v = src[i];
      let j = i + 1;
      if (v === prev[i]) { while (j < N && src[j] === prev[j]) j++; if (j - i >= 3) { enc[n++] = 0x40000000 | (j - i); i = j; continue; } j = i + 1; }
      while (j < N && src[j] === v) j++;
      if (j - i >= 3) { enc[n++] = 0x80000000 | (j - i); enc[n++] = v; i = j; continue; }
      const s = i;
      i = j;
      while (i < N) {
        const x = src[i];
        if (i + 2 < N && ((src[i + 1] === x && src[i + 2] === x) || (x === prev[i] && src[i + 1] === prev[i + 1] && src[i + 2] === prev[i + 2]))) break;
        i++;
      }
      enc[n++] = i - s;
      enc.set(src.subarray(s, i), n);
      n += i - s;
    }
    return n;
  }
  const sum = (a) => { let h = 0x811c9dc5; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 0x01000193); return h >>> 0; };
  let sent = 0;
  const grab = () => new Uint32Array(ctx.getImageData(0, 0, o.W, o.H).data.buffer);
  async function send(repeat, to, frame) {
    if (repeat < 1 || !to) return;
    const src = frame || grab();
    const n = pack(src);
    prev.set(src);
    const check = repeat > 1 || sent++ % 16 === 0 ? '&sum=' + sum(src) : '';
    const r = await fetch('/__video/frame?repeat=' + repeat + '&to=' + to + check, { method: 'POST', body: enc.subarray(0, n) });
    if (!r.ok) throw new Error('the frame was not accepted: ' + (await r.text()));
  }
  function once(i, t, panel) {
    P.seek(i, t);
    if (gl.width !== o.sw || gl.height !== o.sh) throw new Error('the 3D canvas is ' + gl.width + 'x' + gl.height + ', expected ' + o.sw + 'x' + o.sh);
    ctx.drawImage(gl, o.sx, o.sy);
    ctx.drawImage(pic(panel), 0, 0);
    return grab();
  }
  const same = (a, b) => { for (let k = 0; k < N; k++) if (a[k] !== b[k]) return false; return true; };
  let again = 0;
  /** Step i at time t with its panel: drawn until two drawings in a row are the same picture. Returns its pixels. */
  function draw(i, t, panel) {
    let a = once(i, t, panel);
    if (o.draft) return a;
    for (let tries = 0; tries < 8; tries++) {
      const b = once(i, t, panel);
      if (same(a, b)) return b;
      again++;
      a = b;
    }
    throw new Error('step ' + (i + 1) + ' at time ' + t + ' came out differently every time it was drawn');
  }
  function snap(name) {
    let c = pics.get(name);
    if (!(c instanceof OffscreenCanvas)) { c = new OffscreenCanvas(o.W, o.H); pics.set(name, c); }
    c.getContext('2d', { alpha: false }).drawImage(comp, 0, 0);
  }
  window.__video = {
    /** Fetch a picture made by the layout page and keep it under a name. */
    async load(name, v) {
      const r = await fetch('/__video/image/' + name + '?v=' + v);
      if (!r.ok) throw new Error('picture "' + name + '" could not be fetched');
      const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' });
      if (bmp.width !== o.W || bmp.height !== o.H) throw new Error('picture "' + name + '" is ' + bmp.width + 'x' + bmp.height + ', expected ' + o.W + 'x' + o.H);
      const old = pics.get(name);
      if (old && old.close) old.close();
      pics.set(name, bmp);
    },
    /** A still picture for a number of frames. */
    async hold(name, frames, to) { ctx.drawImage(pic(name), 0, 0); await send(frames, to); },
    /** Step i at time t with its panel, kept as a picture under a name (not sent). */
    still(i, t, panel, name) { draw(i, t, panel); snap(name); },
    /** Cross-fade from one kept picture to another. */
    async fade(a, b, frames, to) {
      for (let j = 1; j <= frames; j++) {
        ctx.globalAlpha = 1;
        ctx.drawImage(pic(a), 0, 0);
        ctx.globalAlpha = ease(j / (frames + 1));
        ctx.drawImage(pic(b), 0, 0);
        ctx.globalAlpha = 1;
        await send(1, to);
      }
    },
    /**
     * One step: frames 1..n at t = k / n, then rest frames of the finished step. From the end of the motion on (moveEnd)
     * the picture no longer changes, so it is drawn once and repeated. Returns how many frames were drawn.
     * from > 0: the camera is not shown travelling. Up to that time the picture of that time stands still.
     */
    async step(i, n, moveEnd, rest, panel, to, keep, from) {
      let k = 1, drawn = 0, held = 0;
      if (from > 0) {
        while (held + 1 <= n && (held + 1) / n <= from && (held + 1) / n < moveEnd) held++;
        if (held > 0) { const f = draw(i, from, panel); drawn++; await send(held, to, f); k = held + 1; }
      }
      for (; k <= n && k / n < moveEnd; k++) { const f = draw(i, k / n, panel); drawn++; await send(1, to, f); }
      const f = draw(i, 1, panel);
      if (keep) snap(keep);
      await send(n - k + 1 + rest, to, f);
      return { drawn: drawn + 1, moving: k - 1, held, again };
    },
    /** For checks: a hash of the frame as it is composed now. */
    async hash() {
      const d = ctx.getImageData(0, 0, o.W, o.H).data;
      const h = new Uint8Array(await crypto.subtle.digest('SHA-1', d));
      return [...h].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 12);
    },
  };
}

// ------------------------------------------------------------------ encoders
const sinks = new Set();
class Sink {
  /** One ffmpeg that takes raw RGBA frames on its standard input and writes one file. */
  constructor(file, kind) {
    this.file = file;
    this.part = file + '.part';
    this.frames = 0;
    this.log = '';
    this.code = null;
    const colour = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
    const codec = kind === 'webm'
      ? ['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-g', String(fps * 4), '-f', 'webm']
      // H.264 as every player and video site takes it: High profile, 4:2:0, two B-frames, a key frame every two seconds, index at the front
      : ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-profile:v', 'high', '-bf', '2', '-g', String(fps * 2), '-movflags', '+faststart', '-f', 'mp4'];
    const a = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-f', 'rawvideo', '-pix_fmt', 'rgba', '-video_size', `${W}x${H}`, '-framerate', String(fps), '-i', 'pipe:0',
      '-an', '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p',
      ...codec, ...colour, '-r', String(fps), '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', this.part];
    this.proc = spawn(ffmpeg, a, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    this.proc.stderr.on('data', (d) => { this.log = (this.log + d).slice(-3000); });
    this.proc.stdin.on('error', () => { /* reported through the exit code */ });
    this.gone = new Promise((done) => {
      this.proc.on('error', (e) => { this.log += String(e); this.code = -1; done(); });
      this.proc.on('close', (code) => { this.code = code == null ? -1 : code; done(); });
    });
    sinks.add(this);
  }
  stopped() { return new Error(`ffmpeg stopped while writing ${path.basename(this.file)} (exit code ${this.code}): ${this.log.trim() || 'no message'}`); }
  async write(buf, repeat) {
    for (let k = 0; k < repeat; k++) {
      if (this.code !== null) throw this.stopped();
      // wait until ffmpeg has taken the frame: the buffer is the tool's one frame and changes with the next
      await Promise.race([new Promise((ok) => this.proc.stdin.write(buf, () => ok())), this.gone]);
      if (this.code !== null) throw this.stopped();
      this.frames++;
    }
  }
  async close() {
    this.proc.stdin.end();
    await this.gone;
    sinks.delete(this);
    if (this.code !== 0) throw this.stopped();
    try { fs.renameSync(this.part, this.file); } catch (e) {
      throw new Error(`the finished video could not be put in place as ${this.file} (${e.code || e.message}; is the old file open in a player?). It is complete, as ${this.part}`);
    }
  }
  async kill() {
    try { this.proc.stdin.destroy(); this.proc.kill(); } catch { /* already gone */ }
    await this.gone;
    sinks.delete(this);
    try { fs.rmSync(this.part, { force: true }); } catch { /* nothing to remove */ }
  }
}

/** What a finished file really is, read with ffprobe. */
function probe(file) {
  if (!ffprobe) return null;
  const r = spawnSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries',
    'stream=codec_name,profile,level,pix_fmt,width,height,r_frame_rate,avg_frame_rate,nb_read_packets,color_space,color_range:format=duration,size,format_name', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe could not read ${file}: ${(r.stderr || '').trim()}`);
  const j = JSON.parse(r.stdout);
  const s = (j.streams || [])[0] || {};
  return { codec: s.codec_name, profile: s.profile, level: s.level, pixelFormat: s.pix_fmt, width: s.width, height: s.height, frameRate: s.r_frame_rate, averageFrameRate: s.avg_frame_rate,
    frames: Number(s.nb_read_packets), colourSpace: s.color_space, colourRange: s.color_range, seconds: Number(j.format && j.format.duration), bytes: Number(j.format && j.format.size) };
}

// ------------------------------------------------------------------ helpers
const safe = (s) => String(s).replace(/[^\w.-]+/g, '_');
const clock = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s % 60).padStart(2, '0'); };
const mb = (bytes) => (bytes / 1048576).toFixed(1) + ' MB';
const sec = (frames) => Math.round(frames / fps * 1000) / 1000;

function chooseSteps(all) {
  let list = all;
  if (args.chapter) { list = list.filter((s) => s.chapter === args.chapter); if (!list.length) throw new Error(`no steps in chapter "${args.chapter}" (chapters: ${[...new Set(all.map((s) => s.chapter))].join(', ')})`); }
  if (!args.only) return list;
  const picked = new Set();
  for (const tok of args.only.split(',').map((s) => s.trim()).filter(Boolean)) {
    const byId = all.find((s) => s.id === tok);
    const range = /^(\d+)(?:-(\d+))?$/.exec(tok);
    if (byId) picked.add(byId.index);
    else if (range) { const a = +range[1], b = +(range[2] || range[1]); for (let k = a; k <= b; k++) { if (k < 1 || k > all.length) throw new Error(`--only: there is no step ${k} (1..${all.length})`); picked.add(k - 1); } }
    else throw new Error(`--only: no step "${tok}"`);
  }
  list = list.filter((s) => picked.has(s.index));
  if (!list.length) throw new Error('--only and --chapter together leave no steps');
  return list;
}

// ------------------------------------------------------------------ run
const t0 = Date.now();
const PLAN_ONLY = Symbol('plan only');
const errors = [];
const images = new Map();                          // pictures from the layout page, fetched by the player page
const route = { w: [], c: [] };                    // where frames go: the whole video (and its WebM), the current chapter's video
let failed = null, browser = null, server = null, stopping = false;
const report = { files: [], warnings: [] };

const inner = createServer({ data, readOnly: true });
const frameWords = new Uint32Array(W * H);          // the frame as it stands: the page sends what changed
const frameBytes = Buffer.from(frameWords.buffer);
const sumOf = (a) => { let h = 0x811c9dc5; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 0x01000193); return h >>> 0; };
function unpack(body) {
  if (body.length % 4) throw new Error('a packed frame of ' + body.length + ' bytes');
  const src = body.byteOffset % 4 === 0 ? new Uint32Array(body.buffer, body.byteOffset, body.length / 4) : new Uint32Array(new Uint8Array(body).buffer);
  const n = frameWords.length, m = src.length;
  let i = 0, p = 0;
  while (i < m) {
    const t = src[i++];
    const c = t & 0x3fffffff;
    if (p + c > n) throw new Error('a packed frame is longer than a frame');
    if (t >= 0x80000000) { if (i >= m) throw new Error('a packed frame ends early'); frameWords.fill(src[i++], p, p + c); }
    else if (t < 0x40000000) { if (i + c > m) throw new Error('a packed frame ends early'); frameWords.set(src.subarray(i, i + c), p); i += c; }
    p += c;
  }
  if (p !== n) throw new Error('a packed frame holds ' + p + ' pixels, expected ' + n);
}
const outer = http.createServer(async (req, res) => {
  if (!req.url.startsWith('/__video/')) { inner.emit('request', req, res); return; }
  try {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/__video/image/')) {
      const png = images.get(decodeURIComponent(u.pathname.slice(15)));
      if (!png) { res.writeHead(404); res.end('no such picture'); return; }
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length, 'cache-control': 'no-store' });
      res.end(png);
      return;
    }
    if (u.pathname === '/__video/frame' && req.method === 'POST') {
      const chunks = [];
      let n = 0;
      for await (const c of req) { chunks.push(c); n += c.length; }
      unpack(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, n));
      const want = u.searchParams.get('sum');
      if (want !== null && String(sumOf(frameWords)) !== want) throw new Error('a frame arrived changed (check sum)');
      const buf = frameBytes;
      const repeat = Math.max(1, parseInt(u.searchParams.get('repeat'), 10) || 1);
      const to = [...new Set([...(u.searchParams.get('to') || '')].flatMap((k) => route[k] || []))];
      await Promise.all(to.map((s) => s.write(buf, repeat)));
      res.writeHead(200); res.end('ok');
      return;
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    res.writeHead(500); res.end(String(e && e.message || e));
  }
});

async function cleanup() {
  if (stopping) return;
  stopping = true;
  for (const s of [...sinks]) await s.kill();
  if (browser) { try { await browser.close(); } catch { /* already closed */ } }
  if (server) { try { server.closeAllConnections(); server.close(); } catch { /* already closed */ } }
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, async () => { console.error('\nmake_video: stopped, cleaning up'); await cleanup(); process.exit(130); });

try {
  const { server: srv, url } = await listen(outer);
  server = srv;
  browser = await launch(null, { headless: !args.headed, args: ['--disable-lcd-text'] });
  const watch = (page, who) => {
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${who}: console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${who}: page error: ${e.stack || e}`));
    page.on('requestfailed', (r) => errors.push(`${who}: request failed: ${r.url()} ${r.failure() ? r.failure().errorText : ''}`));
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`${who}: HTTP ${r.status()}: ${r.url()}`); });
  };
  const check = () => { if (errors.length) throw new Error('a page reported errors:\n  ' + errors.join('\n  ')); };

  // ---- the player, at the size of the 3D view
  const { stage, dpr } = geo;
  const player = await (await browser.newContext({ viewport: { width: stage.w / dpr, height: stage.h / dpr }, deviceScaleFactor: dpr })).newPage();
  watch(player, 'player');
  await player.goto(`${url}/?steps=data/${encodeURIComponent(stepsFile)}&capture=1&ss=${ss}`);
  await player.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 120000 });
  const startErr = await player.evaluate(() => window.__player.error);
  if (startErr) throw new Error('the player did not start: ' + startErr);
  if (!(await player.evaluate(() => ['describe', 'chapter', 'picture', 'forget'].every((f) => typeof window.__player[f] === 'function')))) throw new Error('player/dist is older than this tool (window.__player.describe is missing): run "node build.mjs" in player/');
  const info = await player.evaluate(() => window.__player.info());
  if (info.canvas[0] !== stage.w || info.canvas[1] !== stage.h) throw new Error(`the 3D canvas is ${info.canvas.join('x')}, expected ${stage.w}x${stage.h}`);
  if (/swiftshader|software|llvmpipe|basic render/i.test(info.gpu)) report.warnings.push('WebGL is running in software (slow): ' + info.gpu);
  const all = await player.evaluate(() => window.__player.steps());
  const manual = await player.evaluate(() => window.__player.manual());
  const problems = await player.evaluate(() => window.__player.problems());
  const bad = problems.filter((p) => p.level === 'error');
  if (bad.length) throw new Error('the steps file has errors:\n  ' + bad.map((p) => (p.step ? p.step + ': ' : '') + p.text).join('\n  '));
  check();
  const chosen = chooseSteps(all);
  const doc = JSON.parse(fs.readFileSync(path.join(data, stepsFile), 'utf8'));
  let title = args.title || (typeof doc.title === 'string' && doc.title) || '';
  if (!title) {
    try { const parts = JSON.parse(fs.readFileSync(path.resolve(data, path.dirname(stepsFile), path.dirname(doc.model || 'model/model.glb'), 'parts.json'), 'utf8')); title = String(parts.source || '').split(/[\\/]/).pop().replace(/\.[a-z0-9_]+$/i, '').replace(/[\s_-]+assembly$/i, '').trim(); } catch { title = ''; }
  }
  if (!title) title = path.basename(data);
  const final = !!args.final;
  const proposal = !final && manual.proposed > 0;
  await player.evaluate(compositor, { W, H, sx: stage.x, sy: stage.y, sw: stage.w, sh: stage.h, draft: !!args.draft });
  let again = 0, picturesAgain = 0;
  /** Ask the player for something that holds pictures it draws (part pictures, card pictures): twice, until both answers are the same. */
  async function sure(fn, a) {
    let x = JSON.stringify(await player.evaluate(fn, a));
    if (args.draft) return JSON.parse(x);
    for (let tries = 0; tries < 8; tries++) {
      await player.evaluate(() => window.__player.forget());
      const y = JSON.stringify(await player.evaluate(fn, a));
      if (x === y) return JSON.parse(y);
      picturesAgain++;
      x = y;
    }
    throw new Error('a picture of the player came out differently every time it was drawn');
  }

  // ---- the layout page, at the size of the frame
  const layout = await (await browser.newContext({ viewport: { width: W / dpr, height: H / dpr }, deviceScaleFactor: dpr })).newPage();
  watch(layout, 'layout');
  await layout.setContent(layoutHtml());
  let version = 0;
  const small = [];                               // where the text had to be made smaller or cut
  const leftOut = [];                             // where there was no room for the owner's own pictures
  /** Lay something out on the layout page and hand its picture to the compositor under a name. */
  async function picture(name, fn, a, b, what) {
    const r = await layout.evaluate(([f, x, y]) => window[f](x, y), [fn, a, b]);
    images.set(name, await layout.screenshot({ type: 'png', omitBackground: true }));
    await player.evaluate(([n, v]) => window.__video.load(n, v), [name, ++version]);
    if (r.k < 1 || r.cut || r.over) small.push({ what, scale: r.k, cut: !!r.cut, over: !!r.over });
    if (r.left) leftOut.push({ what, pictures: r.left });
    check();
    return r;
  }

  // ---- the plan of the video
  const F = (s) => Math.round(s * fps);
  const fadeF = Math.max(1, F(FADE_S)), restF = F(restS), coverF = F(coverS), cardF = F(cardS);
  for (const s of chosen) for (const p of doc.steps[s.index].pictures || []) if (p && p.file) pictureData(path.join(data, stepsFile), p.file);       // one that is missing is named now, not after an hour of drawing
  const runs = [];                                 // steps that follow each other in one chapter
  for (const s of chosen) {
    const last = runs[runs.length - 1];
    if (last && last.chapter === s.chapter) last.steps.push(s); else runs.push({ chapter: s.chapter, steps: [s] });
  }
  const framesOf = (s) => Math.max(1, Math.round(s.duration / speed * fps));
  // Reading time: the finished step stands for as long as its panel takes to read, at least --rest, at most --max-hold.
  const wordsOf = (s) => { const w = s.words || {}; return (w.title || 0) + (w.text || 0) + (w.notes || 0) + (w.pictures || 0) + (w.links || 0) + (final ? 0 : w.doubts || 0); };
  const holdOf = (s) => F(Math.min(maxHoldS, Math.max(restS, wps > 0 ? wordsOf(s) / wps : 0)));
  const movingOf = (s) => { const n = framesOf(s); let k = 1; while (k <= n && k / n < s.moveEnd) k++; return k - 1; };
  const heldOf = (s) => { const n = framesOf(s); let h = 0; while (h + 1 <= n && (h + 1) / n <= s.camEnd && (h + 1) / n < s.moveEnd) h++; return h; };
  let planFrames = coverF, planDraw = coverF ? 1 : 0;
  runs.forEach((r, k) => {
    if (cardF) { planFrames += cardF + fadeF + (k > 0 || coverF ? fadeF : 0); planDraw += 1 + fadeF + (k > 0 || coverF ? fadeF : 0); }
    else if (k === 0 && coverF) { planFrames += fadeF; planDraw += fadeF; }
    r.steps.forEach((s, si) => {
      const still = si === 0 && (cardF > 0 || (k === 0 && coverF > 0));        // it fades in from a card or the cover
      planFrames += framesOf(s) + holdOf(s);
      planDraw += movingOf(s) + 1 - (still ? Math.max(0, heldOf(s) - 1) : 0);
    });
  });
  const pieceOnly = chosen.length !== all.length;
  console.log(`make_video: "${title}", ${chosen.length} step${chosen.length === 1 ? '' : 's'}${pieceOnly ? ` of ${all.length}` : ''} in ${runs.length} chapter${runs.length === 1 ? '' : 's'}, ${W}x${H} at ${fps} fps` +
    `${speed !== 1 ? `, speed ${speed}` : ''}, each step stands for reading at ${wps} words a second (${restS} to ${maxHoldS} s)${proposal ? ', marked as a proposal' : ''}`);
  const holdSum = chosen.reduce((n, s) => n + holdOf(s), 0);
  const atMax = chosen.filter((s) => wps > 0 && wordsOf(s) / wps > maxHoldS);
  console.log(`make_video: reading time ${clock(holdSum / fps)} of the video (${sec(holdSum)} s; with --rest alone it would be ${sec(chosen.length * restF)} s)` +
    (atMax.length ? `; ${atMax.length} step(s) have more to read than --max-hold allows: ${atMax.map((s) => s.index + 1).join(', ')}` : ''));
  if (args.plan) {
    for (const s of chosen) console.log(`  step ${String(s.index + 1).padStart(String(all.length).length)}  ${String(wordsOf(s)).padStart(4)} words  stands ${sec(holdOf(s)).toFixed(1).padStart(5)} s   ${s.id}  ${s.title}`);
    console.log(`make_video: the video would play ${clock(planFrames / fps)} (${sec(planFrames)} s, ${planFrames} frames). Nothing was drawn or written (--plan).`);
    throw PLAN_ONLY;
  }
  console.log(`make_video: the video will play ${clock(planFrames / fps)} (${planFrames} frames, ${planDraw} of them drawn), GPU ${info.gpu.replace(/^ANGLE \((.*)\)$/, '$1').slice(0, 70)}`);

  // ---- outputs
  fs.mkdirSync(outDir, { recursive: true });
  const wholeFile = path.join(outDir, baseName + '.mp4');
  const whole = new Sink(wholeFile, 'mp4');
  route.w = [whole];
  let webm = null;
  if (args.webm) { webm = new Sink(path.join(outDir, baseName + '.webm'), 'webm'); route.w.push(webm); }
  const timeline = { cover: null, chapters: [], steps: [] };
  const chapterFiles = [];
  const usedNames = new Set();
  let done = 0, shownSteps = 0, wf = 0, cf = 0;
  const tDraw = Date.now();
  const proposalLine = (m) => `${m.proposed} of ${m.total} steps proposed, ${m.approved} approved, ${m.doubts || 'none'} with open doubts`;

  // ---- cover
  let before = null;                              // the kept picture the next cross-fade starts from
  const lineW = dpr * 1.15;
  if (coverF) {
    const size = Math.min(1200, Math.round((geo.side ? H * 0.9 : Math.min(W * 0.9, H * 0.5))));
    const pictureUrl = await sure(([sz, lw]) => window.__player.picture(null, sz, lw), [size, lineW]);
    const chaptersAll = new Set(all.map((s) => s.chapter)).size;
    await picture('cover', 'showCover', {
      title, subtitle: args.subtitle === undefined ? 'Assembly manual' : args.subtitle, picture: pictureUrl,
      facts: `${all.length} step${all.length === 1 ? '' : 's'} \u00b7 ${chaptersAll} chapter${chaptersAll === 1 ? '' : 's'}`,
      piece: pieceOnly ? (chosen.length === 1 ? `This video: step ${chosen[0].index + 1}` : `This video: ${chosen.length} steps, from step ${chosen[0].index + 1} to step ${chosen[chosen.length - 1].index + 1}`) : '',
      proposal: proposal ? proposalLine(manual) : '',
    }, null, 'cover');
    await player.evaluate(([n]) => window.__video.hold('cover', n, 'w'), [coverF]);
    timeline.cover = { start: 0, end: sec(coverF) };
    wf += coverF; done += 1;
    before = 'cover';
  }

  // ---- chapters and steps
  for (let ri = 0; ri < runs.length; ri++) {
    const run = runs[ri];
    const ch = await sure(([id, sz]) => window.__player.chapter(id, sz), [run.chapter, Math.round(168 * geo.S)]);
    let chapSink = null, chapTimeline = null, chapFile = null;
    cf = 0;
    if (args['per-chapter']) {
      let nm = `${baseName}_chapter_${String(ch.number).padStart(2, '0')}_${safe(run.chapter)}`;
      while (usedNames.has(nm)) nm += '_b';
      usedNames.add(nm);
      chapFile = path.join(outDir, nm + '.mp4');
      chapSink = new Sink(chapFile, 'mp4');
      route.c = [chapSink];
      chapTimeline = { cover: null, chapters: [], steps: [] };
    } else route.c = [];
    const chName = ch.title + (ch.optional ? ' (optional)' : '');            // as the chapter list names it
    const chapW = { id: run.chapter, title: chName, number: ch.number, start: sec(wf), end: 0, ...(ch.optional ? { optional: ch.condition || true } : {}) };
    const chapC = { id: run.chapter, title: chName, number: ch.number, start: 0, end: 0, ...(ch.optional ? { optional: ch.condition || true } : {}) };
    let fromStill = null;                           // the still picture the first step fades in from, and who gets that fade
    if (cardF) {
      const size = Math.min(1200, Math.round((geo.side ? H * 0.9 : Math.min(W * 0.9, H * 0.5))));
      const pictureUrl = await sure(([id, sz, lw]) => window.__player.picture(id, sz, lw), [run.chapter, size, lineW]);
      const mine = { total: ch.steps, approved: ch.approved, proposed: ch.steps - ch.approved, doubts: ch.doubts };
      await picture('card', 'showChapter', ch, { picture: pictureUrl, proposal: !final && mine.proposed > 0 ? proposalLine(mine) : '' }, `chapter card "${ch.title}"`);
      if (before) { await player.evaluate(([a, n]) => window.__video.fade(a, 'card', n, 'w'), [before, fadeF]); wf += fadeF; done += fadeF; }
      await player.evaluate(([n]) => window.__video.hold('card', n, 'wc'), [cardF]);
      wf += cardF; cf += cardF; done += 1;
      fromStill = { name: 'card', to: 'wc' };
    } else if (before === 'cover') fromStill = { name: 'cover', to: 'w' };

    for (let si = 0; si < run.steps.length; si++) {
      const s = run.steps[si];
      const d = await sure(([i, sz]) => window.__player.describe(i, sz), [s.index, Math.round(168 * geo.S)]);
      for (const p of d.pictures) p.url = pictureData(path.join(data, stepsFile), p.file);       // the page of the panel has no address of its own to load from
      const fitted = await picture('panel', 'showStep', d, { final, chapterNo: `Chapter ${ch.number} of ${ch.of}`, chapterTitle: ch.title }, `step ${s.index + 1} (${s.id})`);
      const startW = wf, startC = cf;
      const from = fromStill && heldOf(s) > 0 ? s.camEnd : 0;   // after a card or the cover: the camera has arrived already
      if (fromStill) {
        await player.evaluate(([i, a, n, to, t]) => { window.__video.still(i, t, 'panel', 'next'); return window.__video.fade(a, 'next', n, to); }, [s.index, fromStill.name, fadeF, fromStill.to, from]);
        wf += fadeF; if (fromStill.to.includes('c')) cf += fadeF;
        done += fadeF;
        fromStill = null;
      }
      const n = framesOf(s), holdF = holdOf(s);
      const r = await player.evaluate(([i, nn, me, rest, keep, fr]) => window.__video.step(i, nn, me, rest, 'panel', 'wc', keep, fr), [s.index, n, s.moveEnd, holdF, si === run.steps.length - 1 ? 'last' : null, from]);
      check();
      const entry = (start, at) => ({ number: s.index + 1, id: s.id, title: s.title, chapter: s.chapter, start: sec(start), held: sec(r.held), seated: sec(at + r.moving + 1), end: sec(at + n + holdF), words: wordsOf(s), hold: sec(holdF), status: s.status, openDoubts: final || s.status === 'approved' ? 0 : s.serious, textScale: fitted.k });
      timeline.steps.push(entry(startW, wf));
      if (chapTimeline) chapTimeline.steps.push(entry(startC, cf));
      wf += n + holdF; cf += n + holdF; done += r.drawn; shownSteps++; again = r.again;
      const el = (Date.now() - tDraw) / 1000;
      const left = done > 0 ? el / done * Math.max(0, planDraw - done) : 0;
      console.log(`  step ${String(shownSteps).padStart(String(chosen.length).length)}/${chosen.length}  ${String(Math.round(100 * done / planDraw)).padStart(3)}%  video ${clock(wf / fps)}  ${(done / Math.max(el, 0.001)).toFixed(0).padStart(3)} drawn/s  about ${clock(left)} left   ${s.index + 1}. ${s.title || s.id}`);
    }
    before = 'last';
    chapW.end = sec(wf);
    timeline.chapters.push(chapW);
    if (chapSink) {
      await chapSink.close();
      route.c = [];
      chapC.end = sec(cf);
      chapTimeline.chapters.push(chapC);
      chapterFiles.push({ file: chapFile, frames: cf, timeline: chapTimeline, title: `${title}: ${ch.title}` });
    }
  }
  await whole.close();
  if (webm) await webm.close();
  route.w = [];
  if (wf !== planFrames || whole.frames !== wf) throw new Error(`frame count went wrong: planned ${planFrames}, counted ${wf}, sent ${whole.frames}`);
  check();

  // ---- check every file, write the timelines
  const want = { codec: 'h264', pixelFormat: 'yuv420p', width: W, height: H, frameRate: `${fps}/1` };
  const finish = (file, frames, tl, ttl, kind = 'mp4') => {
    const facts = probe(file);
    if (facts) {
      const w = kind === 'webm' ? { ...want, codec: 'vp9' } : want;
      for (const k of Object.keys(w)) if (facts[k] !== w[k]) throw new Error(`${path.basename(file)}: ${k} is ${facts[k]}, expected ${w[k]}`);
      if (facts.frames !== frames) throw new Error(`${path.basename(file)}: holds ${facts.frames} frames, expected ${frames}`);
    }
    const bytes = fs.statSync(file).size;
    const out = { file, seconds: sec(frames), frames, bytes, checked: facts };
    if (tl) {
      const tfile = file.replace(/\.[a-z0-9]+$/i, '') + '.timeline.json';
      fs.writeFileSync(tfile, JSON.stringify({
        video: path.basename(file), title: ttl, steps_file: stepsFile, width: W, height: H, fps, frames, duration: sec(frames), speed, rest: restS, words_per_second: wps, max_hold: maxHoldS, reading_time: Math.round(tl.steps.reduce((x, s) => x + s.hold, 0) * 1000) / 1000,
        proposal, final, bytes, checked: facts || 'ffprobe was not found: the file was not checked', cover: tl.cover, chapters: tl.chapters, steps: tl.steps,
      }, null, 1));
      out.timeline = tfile;
    }
    report.files.push(out);
    return out;
  };
  finish(wholeFile, wf, timeline, title);
  if (webm) finish(webm.file, wf, null, title, 'webm');
  for (const c of chapterFiles) finish(c.file, c.frames, c.timeline, c.title);
  if (!ffprobe) report.warnings.push('ffprobe was not found (npm package @ffprobe-installer/ffprobe in tools/): the finished files were not checked');

  // ---- the chapter list for a video site
  {
    const list = chapterList({ chapters: timeline.chapters, duration: sec(wf) });
    const cfile = path.join(outDir, baseName + '.chapters.txt');
    fs.writeFileSync(cfile, list.text);
    report.chapters = cfile;
    if (list.merged.length) report.warnings.push(`chapter list: ${list.merged.length} chapter(s) shorter than 10 seconds have no line of their own (video sites show no chapters at all otherwise): ${list.merged.join('; ')}`);
    if (list.lines < 3) report.warnings.push('chapter list: video sites only show chapters when there are at least three');
  }
  if (again || picturesAgain) report.warnings.push(`the graphics card drew ${again} frame(s) and ${picturesAgain} part or card picture(s) differently the second time; they were drawn again until two drawings agreed`);
  if (args.draft) report.warnings.push('--draft: every frame was drawn once only, so a second run can differ in a few pixels');
  if (leftOut.length) {
    report.warnings.push(`no room beside the text for ${leftOut.reduce((n, x) => n + x.pictures, 0)} of your own picture(s): ${leftOut.map((x) => x.what).join(', ')}`);
    report.left_out = leftOut;
  }
  if (small.length) {
    const cut = small.filter((x) => x.cut || x.over);
    const least = Math.min(...small.map((x) => x.scale));
    report.warnings.push(`text was made smaller to fit on ${small.length} picture(s), down to ${Math.round(least * 100)}% of its size` + (cut.length ? `; on ${cut.length} it was also cut short: ${cut.map((x) => x.what).join(', ')}` : ''));
    report.small = small;
  }
} catch (e) {
  failed = e;
} finally {
  await cleanup();
}

if (failed === PLAN_ONLY) process.exit(0);
if (failed) {
  console.error('make_video FAILED: ' + String(failed.message || failed));
  process.exit(1);
}
for (const w of report.warnings) console.error('make_video: note: ' + w);
for (const f of report.files) console.log(`make_video: ${f.file}  ${clock(f.seconds)} (${f.seconds} s, ${f.frames} frames)  ${mb(f.bytes)}` + (f.checked ? `  ${f.checked.codec} ${f.checked.profile} ${f.checked.pixelFormat} ${f.checked.width}x${f.checked.height} ${f.checked.frameRate} fps: checked` : ''));
if (report.chapters) console.log('make_video: chapter list ' + report.chapters);
console.log(`make_video: done in ${clock((Date.now() - t0) / 1000)}`);
