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
//     --end <s>          seconds the end card is shown: the finished machine, and with an address the way to the 3D steps, as a
//                        QR code too; 0 = no end card                (default 5 for a manual with an address, 0 without one)
//     --address <url>    where the manual is on the web                                     (default: "address" of the steps file)
//     --logo <file>      a logo, png, jpg, webp or svg: large on the cover and the end card, small at the foot of the text of
//                        every step                                                         (default: "logo" of the steps file)
//     --logo-text <text> words instead of a logo, also of the one in the steps file; with --logo what that file says
//     --no-logo          leave the logo out
//     --no-subtitles     write no .srt and .vtt
//     --per-chapter      also write one video per chapter, beside the whole
//     --final            show no "proposal" marks and no open doubts (a manual in which every step is approved shows none anyway)
//     --lang <code>      one of the "languages" of the steps file, "de"                    (default: the language it is written in)
//     --title <text>     title on the cover                    (default: "title" of the steps file, else the name of the CAD assembly)
//     --subtitle <text>  small line above the title                                         (default "Assembly manual")
//     --webm             also write the whole video as WebM (VP9); this roughly doubles the time
//     --crf <n>          H.264 quality, lower is better and bigger                          (default 18)
//     --ss <n>           supersampling of the 3D view per axis, 1..4                        (default 2)
//     --ffmpeg <file>    the ffmpeg to use              (default: FFMPEG_PATH, else the one of the npm package ffmpeg-static in tools/)
//     --draft            draw every frame once instead of twice (see below): a third faster, for trying things out
//     --keep-html        keep the texts of the cover, the cards and the panels as one web page, to read them through (<name>.texts.html)
//     --headed           show the browser windows
//   node tools/make_video.mjs --chapters-of <file.timeline.json>
//                        only write the chapter list of a video that exists, beside its timeline
//   node tools/make_video.mjs --subtitles-of <file.timeline.json> [--data <dir>] [--lang <code>]
//                        only write the subtitles of a video that exists, beside its timeline, with the texts the steps file has now.
//                        Without --data the steps file is looked for in the folders above the timeline. Says which steps changed.
//                        With --lang in another language than the video speaks: <file>-de.srt and .vtt
//
// What is written into --out (with --lang de the names are <name>-de):
//     <name>.mp4                      H.264 (High), yuv420p, BT.709, constant frame rate, index at the front (plays while loading)
//     <name>.timeline.json            cover, chapters, steps and end card with start and end in seconds, and what was checked on the file
//     <name>.srt, <name>.vtt          the texts of the steps as subtitles (tools/subtitles.mjs): for a video site, and for a web page
//     <name>.chapters.txt             the chapter list, for the description of an online video
//     <name>_chapter_NN_<id>.mp4      with --per-chapter, each with its own .timeline.json and subtitles, without cover and end card
//     <name>.webm                     with --webm
//
// How it works. The player page runs with ?capture=1 at the size of the 3D view. For every frame the tool calls
// window.__player.seek(step, t), copies the canvas into the frame, lays the text panel over it and hands the raw pixels to
// ffmpeg. Nothing is recorded from a screen and nothing depends on how fast this PC is: the same input gives the same file.
// Each step plays at the player's own timing (window.__player.steps(): duration, camEnd, moveEnd) divided by --speed,
// then rests for as long as its panel takes to read (timeline: "hold", from the words the player counts for the step). A step that follows a card or the cover keeps its length but does not show the camera travelling there
// from the view of the chapter before, which the card has just hidden: for that time (timeline: "held") the view the
// camera arrives at stands still, the parts waiting at their start, then they move as in every other step.
// The panel, the cover and the cards are laid out by a second page from what the reader view shows
// (window.__player.describe / chapter / picture), so names, counts, pictures and doubts are the player's.
// A step with more text than fits on its panel, even in the smallest letters, shows several panels one after the other, marked "1/2" and
// "2/2": its text, the open doubts, then its notes, warnings first (timeline: "panels"). They share the time the step stands by the words on them.
//
// With --lang everything in the video is in another language (tools/language.mjs, player/src/lang.js): the player gives its texts in it, and what is
// written here goes through say(). A translation that nobody has checked says so on the cover. The timeline names the language, for --subtitles-of.
//
// The same input gives the same file, byte for byte. Every frame is drawn twice for that and taken only when both drawings are the
// same; tools/film.mjs says why. The player, the way of the frames and the encoders are there too: make_clips.mjs uses them as well.
//
// Fails with exit code 1 and a message on: a steps file with errors, a console or page error, a frame of the wrong size,
// ffmpeg stopping, or a finished file whose codec, size, frame rate or number of frames is not what was asked for.
// Files are written as <file>.part and renamed when they are complete. No browser, server or ffmpeg is left running.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlayer } from '../player/serve.mjs';
import { aboutProblems, addressOf, dateOfManual } from '../player/src/about.js';
import { day, many, named, say, word } from '../player/src/lang.js';
import { TURN_ICON, readingWords } from '../player/src/plan.js';
import { logoData, pictureData } from './browser.mjs';
import { TAG_CSS, TONES, checkFile, chooseSteps, clock, esc, ffprobe, findFfmpeg, mb, openFilm, safe, said, tagHtml, titleOf } from './film.mjs';
import { manualIn, speakCode, uncheckedWords } from './language.mjs';
import { qrModules, qrSvg } from './qr.mjs';
import { PACE, cuesOf, srt, sumOfTexts, vtt } from './subtitles.mjs';

// ------------------------------------------------------------------ options
const VALUE = ['data', 'out', 'steps', 'name', 'only', 'chapter', 'size', 'fps', 'speed', 'rest', 'wps', 'max-hold', 'cover', 'card', 'title', 'subtitle', 'crf', 'ss', 'ffmpeg', 'end', 'address', 'logo', 'logo-text', 'chapters-of', 'subtitles-of', 'lang'];
const FLAG = ['per-chapter', 'final', 'webm', 'draft', 'plan', 'no-logo', 'no-subtitles', 'keep-html', 'headed', 'help', 'h'];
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
 * a chapter that is shorter gets no line of its own and runs under the one before. So does the end card, unless it is shown that long.
 */
function chapterList(tl) {
  const marks = (tl.chapters || []).map((c) => ({ start: c.start, title: c.title || c.id }));
  if (tl.end_card && tl.end_card.end - tl.end_card.start >= 10) marks.push({ start: tl.end_card.start, title: tl.end_card.address ? say('Build it step by step in 3D') : say('The finished build') });
  if (marks.length) marks[0].start = 0;
  const lines = [], merged = [];
  marks.forEach((m, k) => {
    const prev = lines[lines.length - 1];
    const end = k + 1 < marks.length ? marks[k + 1].start : tl.duration;
    if (prev && (Math.floor(m.start) - Math.floor(prev.start) < 10 || (k === marks.length - 1 && end - m.start < 10))) { merged.push(m.title); return; }
    lines.push(m);
  });
  return { text: lines.map((l) => `${clock(Math.floor(l.start))} ${l.title}`).join('\n') + '\n', lines: lines.length, merged };
}
/** A timeline this tool wrote, and the name of its video without an ending. */
function readTimeline(name) {
  const file = path.resolve(name);
  let tl;
  try { tl = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { die(`cannot read the timeline ${file}: ${e.message}`); }
  if (!tl || !Array.isArray(tl.chapters) || !Array.isArray(tl.steps) || !(tl.duration > 0)) die(`${file} is not a timeline of make_video (no "chapters", "steps" and "duration")`);
  return { file, tl, base: file.replace(/\.timeline\.json$/i, '').replace(/\.json$/i, '') };
}
/** The manual in the language that is asked for, or the end with one sentence. */
const manualOr = (doc, file, lang) => { try { return manualIn(doc, file, lang); } catch (e) { return die(e.message); } };
/** What the chapter list and the subtitles call a chapter. */
const chapterName = (title, optional) => (optional ? say('{title} (optional)', { title }) : title);
/** Write the subtitles of a video beside it. -> { files, notes: what has to be said about them } */
function writeSubtitles(base, tl, doc) {
  const r = cuesOf(tl, doc), files = [[base + '.srt', srt(r.cues)], [base + '.vtt', vtt(r.cues)]], notes = [], what = path.basename(base) + '.srt';
  for (const [f, text] of files) fs.writeFileSync(f, text);
  const most = r.fast.reduce((a, b) => (b.pace > a.pace ? b : a), { pace: 0 });
  if (r.fast.length) notes.push(`${what}: in ${r.fast.length} of ${tl.steps.length} step(s) the text goes by faster than ${PACE} letters a second, to end with the step: step(s) ${r.fast.slice(0, 10).map((x) => x.number).join(', ')}${r.fast.length > 10 ? ` and ${r.fast.length - 10} more` : ''}, up to ${most.pace} in step ${most.number}. ${tl.words_per_second === 0 ? 'Without --wps 0 the steps stand longer' : 'A smaller --wps or a larger --max-hold lets them stand longer'}`);
  if (r.late.length) notes.push(`${what}: step(s) ${r.late.join(', ')} have more text than time, even with one second for each subtitle: it runs on into what comes after`);
  if (r.lost) notes.push(`${what}: the last ${r.lost} subtitle(s) have no place before the video ends and were left out`);
  return { files: files.map(([f]) => f), notes, changed: r.changed, cues: r.cues.length };
}
if (args['subtitles-of']) {
  const { file, tl, base } = readTimeline(args['subtitles-of']), name = tl.steps_file || 'steps.json', tried = [];
  // the timeline does not say in which folder the manual is: the one that is named, else the first one above it that holds the steps
  for (let dir = args.data ? path.resolve(args.data) : path.dirname(file); ; dir = path.dirname(dir)) { tried.push(path.join(dir, name)); if (args.data || tried.length > 5 || dir === path.dirname(dir)) break; }
  const from = tried.find((f) => fs.existsSync(f));
  if (!from) die(args.data ? `no steps file ${tried[0]}` : `the steps file ${name} is not in the folders above ${file}: say where the manual is with --data <work folder>`);
  let doc;
  try { doc = JSON.parse(fs.readFileSync(from, 'utf8')); } catch (e) { die(`cannot read ${from}: ${e.message}`); }
  if (!doc || !Array.isArray(doc.steps)) die(`${from} has no steps`);
  const shown = manualOr(doc, from, tl.language), changed = cuesOf(tl, shown.doc).changed, other = args.lang && args.lang !== shown.code ? manualOr(doc, from, args.lang) : null;
  // in another language than the video: what the timeline has of its texts is looked up too, by what it said before the video was translated
  const titles = new Map((doc.chapters || []).map((c) => [c.id, c.title])), again = (text, by = named) => by(shown.written(text || ''));
  const inOther = () => ({ ...tl, title: again(tl.title), chapters: tl.chapters.map((c) => ({ ...c, title: chapterName(named(titles.get(c.id) || c.title), c.optional) })), steps: tl.steps.map((s) => ({ ...s, title: again(s.title), ...(s.turn ? { turn: again(s.turn, word) } : {}) })) });
  const r = other ? writeSubtitles(`${base}-${other.code}`, inOther(), other.doc) : writeSubtitles(base, tl, shown.doc);
  r.changed = changed;
  console.log(`make_video: the texts are those of ${from}`);
  for (const n of (other || shown).notes) console.error('make_video: note: ' + n);
  if (other && other.unchecked) console.error(`make_video: note: nobody has checked the translation ("checked" in lang/${other.code}.json), and the subtitles do not say so`);
  for (const n of r.notes) console.error('make_video: note: ' + n);
  if (r.changed.length) console.error(`make_video: note: the steps changed since this video was made. The subtitles say what the steps say now; the video still shows what they said then: ${r.changed.map((c) => (c.gone ? `step ${c.number} (${c.id}) is not in the manual any more` : `step ${c.number} (${c.id})`)).join(', ')}`);
  for (const f of r.files) console.log(`make_video: subtitles ${f}  (${r.cues})`);
  process.exit(0);
}
if (args['chapters-of']) {
  const { tl, base } = readTimeline(args['chapters-of']), out = base + '.chapters.txt';
  speakCode(tl.language);
  const list = chapterList(tl);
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
let doc;
try { doc = JSON.parse(fs.readFileSync(path.join(data, stepsFile), 'utf8')); } catch (e) { die(`the steps file ${path.join(data, stepsFile)} cannot be read: ${e.message}`); }
if (!doc || !Array.isArray(doc.steps)) die(`${path.join(data, stepsFile)} has no steps`);
const spoken = manualOr(doc, path.join(data, stepsFile), args.lang);
doc = spoken.doc;
const baseName = String(args.name || 'manual').replace(/[^\w.-]+/g, '_') + spoken.suffix;

// ------------------------------------------------------------------ what the maker of the manual says about it: its address, its date, a logo
const address = addressOf(args.address === undefined ? doc : { address: args.address }, '', spoken.lang);
if (args.address !== undefined && !address) die(`--address: "${args.address}" is not the web address of a page (https://..., without ? and #)`);
const endS = num('end', address ? 5 : 0, 0, 60);
const updated = (() => { const d = dateOfManual(doc); return d ? say('Updated {day}', { day: day(d) }) : ''; })();
/** { url, text }: the picture of the logo, or only its words; null without one. */
const logo = (() => {
  // words that were asked for by themselves are meant to be seen: they go before the logo of the steps file
  const words = String(args['logo-text'] || '').trim(), own = !args.logo && !words && doc.logo && typeof doc.logo === 'object' ? doc.logo : null, text = words || String((own && own.text) || '').trim();
  if (args['no-logo']) return null;
  if (!args.logo && !own) return text ? { url: '', text } : null;
  const home = path.dirname(path.resolve(data, stepsFile)), file = path.resolve(args.logo ? '.' : home, args.logo || String(own.file || ''));
  if (own && !file.startsWith(path.join(home, 'pictures') + path.sep)) die('"logo" of the steps file has to be { "file": "pictures/<name>", "text": "..." }: a file in the folder pictures/ of the work folder');
  try { return { url: logoData(file), text }; } catch (e) { return die(e.message); }
})();

// ------------------------------------------------------------------ ffmpeg
let ffmpeg;
try { ffmpeg = findFfmpeg(args.ffmpeg, !!args.webm); } catch (e) { die(e.message); }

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
  // text underneath has little height as it is: what the logo at its foot needs (52, see .signed) comes from the picture, not from the text
  else { const sh = r12(H * (W >= H ? 0.58 : 0.56) - (logo ? 52 * S : 0)); stage = { x: 0, y: 0, w: W, h: sh }; panel = { x: 0, y: sh, w: W, h: H - sh }; }
  const whole = (c) => [W, H, stage.w, stage.h].every((v) => Number.isInteger(v / c));
  const dpr = [2, 1.5, 1].find((c) => c <= Math.max(1, 1.5 * S) + 1e-9 && whole(c)) || 1;
  return { side, S, dpr, u: S / dpr, stage, panel };
}
const geo = geometry();
/** The QR code of the address as a picture: each of its modules a whole number of pixels, and 300 pixels wide or more in a frame 1080 high. */
const code = (() => {
  if (!address) return { svg: '', size: '0px' };
  const n = qrModules(address).length + 8, size = Math.max(3, Math.ceil(300 * geo.S / n)) * n / geo.dpr + 'px';      // 8: the white around it
  return { svg: qrSvg(address, { size, label: address }), size };
})();

// ------------------------------------------------------------------ the layout page: panel, cover and chapter cards
// what the layout page writes itself
const WORDS = {
  optional: say('Optional'), parts: say('Parts'), tools: say('Tools'), mark: say('proposed, not checked yet'), proposal: say('Proposal, not checked yet'), build: say('Build it step by step in 3D'),
  notes: { warning: say('Warning'), note: say('Note'), tip: say('Tip'), info: say('Info') },
};
const TOOL_CSS = `.tools span::before{content:${JSON.stringify(say('Tool:') + ' ').replace(/</g, '\\3c ')};color:var(--muted)}`;
/** Words of another language are longer, and the layout is measured for English ones: they are divided, and what stands in one line may take two. */
const LONGER = spoken.plain ? '' : `
body{hyphens:auto;hyphenate-limit-chars:8 3 3}
.mark,.tools span,.chap b{white-space:normal}
.tools span{overflow-wrap:anywhere}
.prop.original{background:#fff;border-color:var(--rule);border-left-color:#9aa3ad;color:var(--ink)}
.web,.qty,.word{hyphens:manual}`;
function layoutHtml() {
  const px = (v) => (v / geo.dpr) + 'px';
  const { stage: st, panel: pn } = geo;
  return `<!DOCTYPE html><html lang="${spoken.code}"><head><meta charset="utf-8"><style>
:root{--u:${geo.u}px;--k:1;--f:calc(var(--u)*var(--k));${TONES}}
*{box-sizing:border-box}
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;text-rendering:geometricPrecision}
#frame{position:absolute;inset:0;overflow:hidden}
.stage{position:absolute;left:${px(st.x)};top:${px(st.y)};width:${px(st.w)};height:${px(st.h)}}
${TAG_CSS}
.panel{position:absolute;left:${px(pn.x)};top:${px(pn.y)};width:${px(pn.w)};height:${px(pn.h)};background:#fff;padding:calc(32*var(--u)) calc(38*var(--u)) calc(26*var(--u))}
body.side .panel{border-left:calc(2*var(--u)) solid var(--rule)}
body.stack .panel{border-top:calc(2*var(--u)) solid var(--rule);padding-top:calc(24*var(--u))}
.panel.signed{padding-bottom:calc(78*var(--u))}
.sign{position:absolute;right:calc(38*var(--u));bottom:calc(24*var(--u));display:flex}
.word{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sign .word{max-width:calc(${pn.w - 76 * geo.S}px/${geo.dpr});color:var(--muted);font-size:calc(24*var(--u));line-height:calc(36*var(--u))}
.sign .logo,.say .logo{display:block;object-fit:contain}
.fit{height:100%;overflow:hidden}
body.stack .panel .fit.two{column-count:2;column-gap:calc(44*var(--u));column-fill:auto}
.fit>*{break-inside:avoid}
/* but a text and the notes go on in the next column: else half of the first one stays empty and the end is cut off */
body.stack .panel .fit.two>:is(.text,.notes){break-inside:auto}
.notes li{break-inside:avoid}
.chap{color:var(--muted);font-size:calc(23*var(--f));font-weight:600;line-height:1.25;overflow-wrap:anywhere}
.chap b{font-size:calc(22*var(--f));font-weight:700;letter-spacing:.05em;text-transform:uppercase;white-space:nowrap}
.bar{height:calc(6*var(--u));margin:calc(13*var(--f)) 0 calc(20*var(--f));background:var(--rule);border-radius:calc(3*var(--u));overflow:hidden}
.bar i{display:block;height:100%;background:var(--accent)}
.no{display:flex;flex-wrap:wrap;align-items:center;gap:calc(6*var(--f)) calc(14*var(--f));color:var(--accent-ink);font-size:calc(25*var(--f));font-weight:700;letter-spacing:.05em;text-transform:uppercase}
.turn{display:flex;align-items:center;gap:calc(12*var(--f));margin:calc(6*var(--f)) 0 0;font-size:calc(24*var(--f));line-height:1.25;color:#30363d;overflow-wrap:anywhere}
.turn svg{flex:none;width:calc(40*var(--f));height:calc(40*var(--f));color:var(--accent-ink)}
.mark{padding:calc(2*var(--f)) calc(14*var(--f));border-radius:calc(20*var(--f));border:calc(2*var(--u)) solid #e3c9a6;background:var(--warn-bg);color:var(--warn-ink);font-size:calc(22*var(--f));font-weight:600;letter-spacing:0;text-transform:none;white-space:nowrap}
.of{margin-left:auto;color:var(--muted);letter-spacing:0;font-variant-numeric:tabular-nums}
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
.stage .large{position:absolute;inset:0;margin:0;padding:calc(84*var(--u)) calc(44*var(--u));display:flex;flex-direction:column;align-items:center;justify-content:center}
.large img{min-height:0;max-width:100%;object-fit:contain}
.large figcaption{flex:none;margin-top:calc(18*var(--u));font-size:calc(29*var(--u));line-height:1.3;text-align:center;color:#30363d;overflow-wrap:anywhere}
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
${TOOL_CSS}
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
.say .mark-of{margin:0 0 calc(40*var(--f))}
.say .word{display:block;font-size:calc(44*var(--f));line-height:1.4;color:#30363d}
/* the end card: the way to the 3D steps */
.end h1{font-size:calc(104*var(--f))}
.end .line{margin:0 0 calc(14*var(--f));font-size:calc(42*var(--f));line-height:1.25;font-weight:600;color:var(--accent-ink)}
.end .web{margin:0;font-size:calc(34*var(--f));line-height:1.3;color:var(--ink);overflow-wrap:anywhere}
.end .web span{display:inline-block;max-width:100%}
.end .day{margin:calc(14*var(--f)) 0 0;font-size:calc(27*var(--f));color:var(--muted)}
.end .code{margin-top:calc(34*var(--u))}
.end .code svg{display:block;border-radius:calc(12*var(--u))}
/* under the picture the code needs its whole height: in a frame that is wider than high the picture gives way */
body.stack .end .pic{flex:0 1 auto}
body.stack .end .txt{min-height:${code.size}}
body.stack .end .fit{display:flex;gap:calc(44*var(--u));align-items:flex-start;width:100%}
body.stack .end .say{flex:1;min-width:0}
body.stack .end .code{flex:none;margin-top:0}
body.stack .end h1{font-size:calc(84*var(--f))}
.card h3{margin:calc(4*var(--f)) 0 calc(10*var(--f));font-size:calc(22*var(--f));letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.card .parts li{background:#fff}
.card .parts img{background:var(--tile)}${LONGER}
</style></head><body class="${geo.side ? 'side' : 'stack'}"><div id="frame"></div><script>
const O = ${JSON.stringify({ logo, words: WORDS }).replace(/</g, '\\u003c')};
const frame = document.getElementById('frame');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const setK = (k) => document.documentElement.style.setProperty('--k', String(k));
const over = (box) => box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1;
const pictures = () => Promise.all([...document.images].map((im) => im.decode().catch(() => { if (im.dataset.file) throw new Error('the picture "' + im.dataset.file + '" of a step cannot be shown'); if (im.dataset.logo) throw new Error('the logo cannot be shown: open it in a browser to see what is wrong with it'); })));
const rows = (parts) => parts.map((p) => '<li><img alt="" src="' + p.picture + '"><span class="qty">' + p.count + ' \\u00d7</span><span class="nm">' + esc(p.name) + (p.kind ? '<span class="kd">' + esc(p.kind) + '</span>' : '') + '</span></li>').join('');
// turn the assembly over, or back: the same words and drawing as on the page
const turned = (d) => (d.turn ? '<div class="turn">' + ${JSON.stringify(TURN_ICON)} + '<span>' + esc(d.turn) + '</span></div>' : '');
// a step or a chapter that is optional: the mark and the condition
const optional = (d) => (d.optional ? '<div class="opt"><b>' + esc(O.words.optional) + '</b>' + esc(d.condition || '') + '</div>' : '');
const tools = (list) => (list.length ? '<div class="tools">' + list.map((t) => '<span>' + esc(t) + '</span>').join('') + '</div>' : '');
// The logo, or its words. Its size comes from its shape: a wide one is as wide as there is room, a square one not taller than a line or two.
const logo = (cls) => (O.logo ? '<div class="' + cls + '">' + (O.logo.url ? '<img class="logo" alt="' + esc(O.logo.text) + '" data-logo="1" src="' + O.logo.url + '">' : '<span class="word">' + esc(O.logo.text) + '</span>') + '</div>' : '');
function sizeLogo(wide, high, unit) {
  const im = frame.querySelector('.logo');
  if (!im) return;
  const ratio = im.naturalWidth && im.naturalHeight ? im.naturalWidth / im.naturalHeight : 1, h = Math.min(high, wide / ratio);
  im.style.height = 'calc(' + h + '*var(' + unit + '))';
  im.style.width = 'calc(' + h * ratio + '*var(' + unit + '))';
  // one that is saved on white, not on nothing, shows no white box on the grey ground
  const c = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).getContext('2d');
  c.drawImage(im, 0, 0, 8, 8);
  const p = c.getImageData(0, 0, 1, 1).data;
  if (p[3] > 250 && Math.min(p[0], p[1], p[2]) > 240) im.style.mixBlendMode = 'multiply';
}
// Make the text smaller until it fits its box; what still does not fit is cut, and the caller is told.
function fit(box, min) {
  let k = 1;
  setK(1);
  while (over(box) && k > min + 1e-9) { k = Math.round((k - 0.04) * 100) / 100; setK(k); }
  return k;
}
/** One panel. d: a step as the player describes it, or the part of one that stands on this panel (see panelsOf). */
async function panel(d, o) {
  const mark = !d.approved && !o.final;
  const doubts = o.final ? [] : d.doubts;
  const figure = (p, cls) => '<figure' + cls + '><img alt="" data-file="' + esc(p.file) + '" src="' + p.url + '">' + (p.text ? '<figcaption>' + esc(p.text) + '</figcaption>' : '') + '</figure>';
  // work before the first part is put down: the first picture stands where the 3D view would be empty, as on the page
  const large = d.empty ? d.pictures.slice(0, 1) : [], photos = d.pictures.slice(large.length);
  frame.innerHTML = '<div class="stage">' + large.map((p) => figure(p, ' class="large"')).join('') + (mark ? ${JSON.stringify(tagHtml())} : '') + '</div>'
    + '<div class="panel' + (O.logo ? ' signed' : '') + '"><div class="fit">'
    + '<div class="chap"><b>' + esc(o.chapterNo) + '</b>' + (o.chapterTitle ? ' \u00b7 ' + esc(o.chapterTitle) : '') + '</div>'
    + '<div class="bar"><i style="width:' + (100 * d.number / d.total).toFixed(3) + '%"></i></div>'
    + '<div class="no"><span>' + esc(o.step) + '</span>' + (mark ? '<span class="mark">' + esc(O.words.mark) + '</span>' : '') + (d.of ? '<span class="of">' + d.of + '</span>' : '') + '</div>'
    + turned(d)
    + optional(d)
    + '<h1>' + esc(d.title) + '</h1>'
    + (d.text ? '<p class="text">' + esc(d.text) + '</p>' : '')
    + d.links.map((x) => '<p class="links"><b>' + esc(x.text) + '</b>' + (x.text === x.address ? '' : '<br>' + esc(x.address)) + '</p>').join('')
    + (doubts.length ? '<ul class="doubts">' + doubts.map((x) => '<li><b class="lb">' + esc(x.head) + '</b><span class="tx">' + esc(x.text) + '</span></li>').join('') + '</ul>' : '')
    + (photos.length ? '<div class="photos" style="--n:' + Math.min(3, photos.length) + '">' + photos.map((p) => figure(p, '')).join('') + '</div>' : '')
    + (d.parts.length ? '<ul class="parts' + (d.parts.length > 3 ? ' many' : '') + '">' + rows(d.parts) + '</ul>' : '')
    + tools(d.tools)
    + (d.notes.length ? '<ul class="notes">' + d.notes.map((x) => '<li class="' + (x.kind === 'warning' ? 'warning' : 'note') + '"><b class="lb">' + esc(Object.hasOwn(O.words.notes, x.kind) ? O.words.notes[x.kind] : x.kind) + '</b>' + esc(x.text) + '</li>').join('') + '</ul>' : '')
    + '</div>' + logo('sign') + '</div>';
  await pictures();
  sizeLogo(260, 36, '--u');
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
  let k = fit(box, stack ? 1 : 0.72);
  if (stack && over(box)) { box.classList.add('two'); k = fit(box, 0.72); }
  if (over(box) && d.parts.length > 1 && d.parts.length <= 3) { frame.querySelector('.parts').classList.add('many'); k = fit(box, 0.72); }
  // the links go before anything else has to: nobody can follow one in a video
  let links = 0;
  for (const a of d.notes.length || d.less ? [...frame.querySelectorAll('.links')].reverse() : []) if (over(box)) { a.remove(); links++; }
  if (links) k = fit(box, 0.72);
  if (over(box)) k = fit(box, 0.6);                  // small, but somebody who stops the video can read all of it
  const ends = [...frame.querySelectorAll('.photos.short figcaption')].some((c) => c.scrollHeight > c.clientHeight + 1);      // a caption after its second line: the same for it
  if (ends && !d.short) { own.classList.remove('short'); k = fit(box, 0.6); }
  const tag = frame.querySelector('.tag'), t = tag && tag.getBoundingClientRect(), at = tag && tag.parentElement.getBoundingClientRect();
  return { k, cut: ends && !!d.short, over: over(box), left, links, tag: tag ? [t.left - at.left, t.top - at.top, t.right - at.left, t.bottom - at.top] : null };      // where the mark lies over the 3D view
}
/**
 * The panels of a step that does not fit on one, even in the smallest letters: the first has its text with the parts and as many of the open doubts
 * as fit, the next one its notes, warnings first. What is too long for a panel by itself goes on in the next one, where a sentence ends or else between two words.
 * less: the links give way; short: the captions of its pictures alone are too long for a panel, they end after two lines so that the parts are seen.
 */
async function panelsOf(d, o) {
  const bare = { ...d, of: '1/2', less: true, turn: '', optional: false, text: '', links: [], doubts: [], pictures: d.empty ? d.pictures.slice(0, 1) : [], parts: [], tools: [], notes: [] };
  const fits = async (p) => !(await panel(p, o)).over;
  const put = (p, x, text = x.text) => (x.head ? { ...p, doubts: [...p.doubts, { ...x, text }] } : { ...p, more: p.more || x.more, ...(x.kind ? { notes: [...p.notes, { ...x, text }] } : { text }) });
  /** How many letters of a text have room on panel p. */
  const room = async (p, x) => {
    const ends = [0, ...[...x.text.matchAll(/\\s+|(?<=[\\u3000-\\u303f\\uff01-\\uff1f])/g)].map((m) => m.index)];
    let low = 0, high = ends.length;
    while (high - low > 1) { const mid = (low + high) >> 1; if (await fits(put(p, x, x.text.slice(0, ends[mid])))) low = mid; else high = mid; }
    const sentence = ends.slice(0, low + 1).findLast((e) => /(\\p{L}{3}|[0-9)])[.!?\\u2026]["'\\u201d\\u2019)]*$|[\\u3002\\uff01\\uff1f]$/u.test(x.text.slice(0, e)));
    return sentence > ends[low] / 2 ? sentence : ends[low];
  };
  const notes = d.notes.map((n, at) => ({ ...n, at })), out = [];
  let p = { ...d, of: bare.of, less: true, text: '', doubts: [], notes: [] };
  if (!(await fits(p))) p.short = true;
  for (let x of [{ text: d.text }, ...(o.final ? [] : d.doubts), ...notes.filter((n) => n.kind === 'warning'), ...notes.filter((n) => n.kind !== 'warning')]) {
    if (x.kind && !out.length) { out.push(p); p = bare; }
    while (!(await fits(put(p, x)))) {
      if (p.text || p.doubts.length || p.notes.length) { out.push(p); p = bare; continue; }
      const n = await room(p, x);
      if (!n && p === bare) break;                   // a word that is larger than a panel: the tool says that it is cut
      out.push(n ? put(p, x, x.text.slice(0, n)) : p);
      x = { ...x, text: x.text.slice(n).trimStart(), more: n > 0 };
      p = bare;
    }
    p = put(p, x);
  }
  const all = [...out, p].filter((q, k) => !k || q.text || q.doubts.length || q.notes.length);
  return all.map((q, k) => ({ ...q, of: all.length > 1 ? (k + 1) + '/' + all.length : '' }));
}
let panels = [];
/** Panel k of a step, from 0: a picture of it, and what stands on each of its panels. d is needed for the first one only. */
window.showStep = async (d, o, k = 0) => {
  let r = null;
  if (!k) { panels = [d]; r = await panel(d, o); if (r.over) { panels = await panelsOf(d, o); r = null; } }
  return { ...(r || await panel(panels[k], o)), panels: panels.map((p) => ({ text: p.text, turn: p.turn, links: p.links, doubts: o.final ? [] : p.doubts, notes: p.notes, more: !!p.more, pictures: p.pictures.map((x) => ({ file: x.file, text: x.text })) })) };
};
function card(cls, text, picture, min, more) {
  // a chapter of actions only (calibrate, check) may have nothing to draw: then the card is its text alone
  frame.innerHTML = '<div class="card ' + cls + '"><div class="txt"><div class="fit">' + text + '</div></div>' + (picture ? '<div class="pic"><img alt="" src="' + picture + '"></div>' : '') + '</div>';
  return pictures().then(() => {
    sizeLogo(560, 130, '--f');
    const box = frame.querySelector('.fit');
    const k = fit(box, min);
    let cut = 0;
    const ul = frame.querySelector('.parts');
    while (ul && over(box) && ul.children.length > 2) {  // more kinds of parts than fit: say how many are not shown
      ul.lastElementChild.remove();
      cut++;
      let m = frame.querySelector('.more');
      if (!m) { m = document.createElement('p'); m.className = 'more'; ul.after(m); }
      m.textContent = more[cut - 1];
    }
    return { k, cut, over: over(box) };
  });
}
window.showChapter = (d, o) => card('chapter',
  '<div class="kicker">' + esc(o.kicker) + '</div>'
  + '<h1>' + esc(d.title) + '</h1>'
  + optional(d)
  + (o.proposal ? '<div class="prop"><b class="lb">' + esc(O.words.proposal) + '</b>' + esc(o.proposal) + '</div>' : '')
  + (d.parts.length ? '<h3>' + esc(O.words.parts) + '</h3><ul class="parts many">' + rows(d.parts) + '</ul>' : '')
  + (d.tools.length ? '<h3>' + esc(O.words.tools) + '</h3>' + tools(d.tools) : ''), o.picture, 0.9, o.more);
window.showCover = (o) => card('cover', '<div class="say">' + logo('mark-of')
  + (o.subtitle ? '<div class="kicker">' + esc(o.subtitle) + '</div>' : '')
  + '<h1>' + esc(o.title) + '</h1>'
  + '<p class="facts">' + esc(o.facts) + (o.piece ? '<small>' + esc(o.piece) + '</small>' : '') + '</p>'
  + (o.proposal ? '<div class="prop"><b class="lb">' + esc(O.words.proposal) + '</b>' + esc(o.proposal) + '</div>' : '')
  + (o.unchecked ? '<div class="prop original"><b class="lb">' + esc(o.unchecked.label) + '</b>' + esc(o.unchecked.text) + '</div>' : '') + '</div>', o.picture, 0.4);
// A long address goes to a new line behind a "/": a hyphen at the end of a line looks as if it were not part of it.
const web = (a) => esc(a).replace(/[^/]+[/]?/g, '<span>$&</span>');
window.showEnd = (o) => card('end', '<div class="say">' + logo('mark-of') + '<h1>' + esc(o.title) + '</h1>'
  + (o.address ? '<p class="line">' + esc(O.words.build) + '</p><p class="web">' + web(o.address) + '</p>' : '')
  + (o.updated ? '<p class="day">' + esc(o.updated) + '</p>' : '') + '</div>'
  + (o.code ? '<div class="code">' + o.code + '</div>' : ''), o.picture, 0.4);
</script></body></html>`;
}

// ------------------------------------------------------------------ run
const sec = (frames) => Math.round(frames / fps * 1000) / 1000;
const t0 = Date.now();
const PLAN_ONLY = Symbol('plan only');
let failed = null, film = null;
const report = { files: [], warnings: [], subtitles: [] };
report.warnings.push(...spoken.notes, ...aboutProblems(doc).filter((p) => /^"(address|changes)"/.test(p)).map((p) => 'steps file: ' + p));
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, async () => { console.error('\nmake_video: stopped, cleaning up'); if (film) await film.close(); process.exit(130); });

try {
  film = await openFilm({ data, stepsFile, ss, draft: !!args.draft, headed: !!args.headed, query: spoken.query });
  // ---- the player, at the size of the 3D view
  const cam = await film.camera({ W, H, stage: geo.stage, dpr: geo.dpr });
  const { info, steps: all, manual, route } = cam, check = film.check;
  if (cam.slow) report.warnings.push(cam.slow);
  const chosen = chooseSteps(all, args);
  const title = titleOf(data, stepsFile, doc, args.title);
  const final = !!args.final;
  const proposal = !final && manual.proposed > 0;
  let again = 0;

  // ---- the layout page, at the size of the frame
  const layout = await film.page('layout', { width: W / geo.dpr, height: H / geo.dpr }, geo.dpr);
  await layout.setContent(layoutHtml());
  const small = [];                               // where the text had to be made smaller or cut
  const several = [];                             // the steps with more than one panel
  const leftOut = [];                             // where there was no room for the owner's own pictures, or for links
  const texts = [];                               // what was laid out, for --keep-html
  /** Lay something out on the layout page and hand its picture to the compositor under a name. */
  async function picture(name, fn, a, b, what, c) {
    const r = await layout.evaluate(([f, x, y, z]) => window[f](x, y, z), [fn, a, b, c]);
    await cam.put(name, await layout.screenshot({ type: 'png', omitBackground: true }));
    if (r.k < 1 || r.cut || r.over) small.push({ what, scale: r.k, cut: !!r.cut, over: !!r.over });
    if (r.left || r.links) leftOut.push({ what, ...(r.left ? { pictures: r.left } : {}), ...(r.links ? { links: r.links } : {}) });
    if (args['keep-html']) texts.push(`<section><small>${esc(what)}</small>${(await layout.evaluate(() => document.getElementById('frame').innerHTML)).replace(/ src="data:[^"]*"/g, '')}</section>`);
    check();
    return r;
  }

  // ---- the plan of the video
  const F = (s) => Math.round(s * fps);
  const fadeF = Math.max(1, F(FADE_S)), restF = F(restS), coverF = F(coverS), cardF = F(cardS), endF = F(endS);
  for (const s of chosen) for (const p of doc.steps[s.index].pictures || []) if (p && p.file) pictureData(path.join(data, stepsFile), p.file);       // one that is missing is named now, not after an hour of drawing
  const runs = [];                                 // steps that follow each other in one chapter
  for (const s of chosen) {
    const last = runs[runs.length - 1];
    if (last && last.chapter === s.chapter) last.steps.push(s); else runs.push({ chapter: s.chapter, steps: [s] });
  }
  const framesOf = (s) => Math.max(1, Math.round(s.duration / speed * fps));
  // Reading time: the finished step stands for as long as its panel takes to read, at least --rest, at most --max-hold.
  const wordsOf = (s) => { const w = s.words || {}; return (w.title || 0) + (w.text || 0) + (w.notes || 0) + (w.pictures || 0) + (w.links || 0) + (w.turn || 0) + (final ? 0 : w.doubts || 0); };
  const holdOf = (s) => F(Math.min(maxHoldS, Math.max(restS, wps > 0 ? wordsOf(s) / wps : 0)));
  const movingOf = (s) => { const n = framesOf(s); let k = 1; while (k <= n && k / n < s.moveEnd) k++; return k - 1; };
  const heldOf = (s) => { const n = framesOf(s); let h = 0; while (h + 1 <= n && (h + 1) / n <= s.camEnd && (h + 1) / n < s.moveEnd) h++; return h; };
  /** Where each panel of a step ends, in frames from the start of the step: they share the time it stands by the words on them, a second for each at least. */
  const endsOf = (s, words) => {
    const end = framesOf(s) + holdOf(s), all = Math.max(holdOf(s), Math.min(F(words.length), end - movingOf(s) - 1)), least = Math.min(F(1), Math.floor(all / words.length)), sum = words.reduce((a, b) => a + b, 0);
    return words.map((_, k) => end - words.slice(k + 1).reduce((t, w) => t + Math.round(least + (all - least * words.length) * w / sum), 0));
  };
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
  if (endF) { planFrames += fadeF + endF; planDraw += fadeF + 1; }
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
  const encoder = { ffmpeg, W, H, fps, crf };
  const whole = film.sink(wholeFile, 'mp4', encoder);
  route.w = [whole];
  let webm = null;
  if (args.webm) { webm = film.sink(path.join(outDir, baseName + '.webm'), 'webm', encoder); route.w.push(webm); }
  const timeline = { cover: null, chapters: [], steps: [], end_card: null };
  const chapterFiles = [];
  const usedNames = new Set();
  let done = 0, shownSteps = 0, wf = 0, cf = 0;
  const tDraw = Date.now();
  const proposalLine = (m) => { const v = { all: m.total, approved: m.approved, doubts: m.doubts }; return m.doubts ? many(m.proposed, '{n} of {all} steps proposed, {approved} approved, {doubts} with open doubts', '{n} of {all} steps proposed, {approved} approved, {doubts} with open doubts', v) : many(m.proposed, '{n} of {all} steps proposed, {approved} approved, none with open doubts', '{n} of {all} steps proposed, {approved} approved, none with open doubts', v); };
  const stepsOf = (n) => many(n, '{n} step', '{n} steps');

  // ---- cover
  let before = null;                              // the kept picture the next cross-fade starts from
  const lineW = geo.dpr * 1.15, cardPicture = Math.min(1200, Math.round((geo.side ? H * 0.9 : Math.min(W * 0.9, H * 0.5))));
  const finished = coverF || endF ? await cam.sure(([sz, lw]) => window.__player.picture(null, sz, lw), [cardPicture, lineW]) : '';      // the finished machine
  if (coverF) {
    const chaptersAll = new Set(all.map((s) => s.chapter)).size;
    await picture('cover', 'showCover', {
      title, subtitle: args.subtitle === undefined ? say('Assembly manual') : args.subtitle, picture: finished,
      facts: `${stepsOf(all.length)} \u00b7 ${many(chaptersAll, '{n} chapter', '{n} chapters')}`,
      piece: pieceOnly ? (chosen.length === 1 ? say('This video: step {n}', { n: chosen[0].index + 1 }) : many(chosen.length, 'This video: {n} steps, from step {first} to step {last}', 'This video: {n} steps, from step {first} to step {last}', { first: chosen[0].index + 1, last: chosen[chosen.length - 1].index + 1 })) : '',
      proposal: proposal ? proposalLine(manual) : '', unchecked: uncheckedWords(spoken),
    }, null, 'cover');
    await cam.play('hold', 'cover', coverF, 'w');
    timeline.cover = { start: 0, end: sec(coverF) };
    wf += coverF; done += 1;
    before = 'cover';
  }

  // ---- chapters and steps
  for (let ri = 0; ri < runs.length; ri++) {
    const run = runs[ri];
    const ch = await cam.sure(([id, sz]) => window.__player.chapter(id, sz), [run.chapter, Math.round(168 * geo.S)]);
    let chapSink = null, chapTimeline = null, chapFile = null;
    cf = 0;
    if (args['per-chapter']) {
      let nm = `${baseName}_chapter_${String(ch.number).padStart(2, '0')}_${safe(run.chapter)}`;
      while (usedNames.has(nm)) nm += '_b';
      usedNames.add(nm);
      chapFile = path.join(outDir, nm + '.mp4');
      chapSink = film.sink(chapFile, 'mp4', encoder);
      route.c = [chapSink];
      chapTimeline = { cover: null, chapters: [], steps: [], end_card: null };
    } else route.c = [];
    const chName = chapterName(ch.title, ch.optional);
    const chapW = { id: run.chapter, title: chName, number: ch.number, start: sec(wf), end: 0, ...(ch.optional ? { optional: ch.condition || true } : {}) };
    const chapC = { id: run.chapter, title: chName, number: ch.number, start: 0, end: 0, ...(ch.optional ? { optional: ch.condition || true } : {}) };
    let fromStill = null;                           // the still picture the first step fades in from, and who gets that fade
    if (cardF) {
      const pictureUrl = await cam.sure(([id, sz, lw]) => window.__player.picture(id, sz, lw), [run.chapter, cardPicture, lineW]);
      const mine = { total: ch.steps, approved: ch.approved, proposed: ch.steps - ch.approved, doubts: ch.doubts };
      await picture('card', 'showChapter', ch, {
        picture: pictureUrl, proposal: !final && mine.proposed > 0 ? proposalLine(mine) : '',
        kicker: [say('Chapter {n} of {all}', { n: ch.number, all: ch.of }), stepsOf(ch.steps), ...(ch.optional ? [say('optional')] : [])].join(' \u00b7 '),
        more: ch.parts.map((_, k) => many(k + 1, 'and {n} more kind of parts', 'and {n} more kinds of parts')),
      }, `chapter card "${ch.title}"`);
      if (before) { await cam.play('fade', before, 'card', fadeF, 'w'); wf += fadeF; done += fadeF; }
      await cam.play('hold', 'card', cardF, 'wc');
      wf += cardF; cf += cardF; done += 1;
      fromStill = { name: 'card', to: 'wc' };
    } else if (before === 'cover') fromStill = { name: 'cover', to: 'w' };

    for (let si = 0; si < run.steps.length; si++) {
      const s = run.steps[si];
      const d = await cam.sure(([i, sz]) => window.__player.describe(i, sz), [s.index, Math.round(168 * geo.S)]);
      for (const p of d.pictures) p.url = pictureData(path.join(data, stepsFile), p.file);       // the page of the panel has no address of its own to load from
      for (const x of d.doubts) x.head = say('Open doubt: {what}', { what: x.label });
      const show = (k) => picture('panel' + k, 'showStep', k ? null : d, { final, step: say('Step {n} of {all}', { n: d.number, all: d.total }), chapterNo: say('Chapter {n} of {all}', { n: ch.number, all: ch.of }), chapterTitle: ch.title }, `step ${s.index + 1} (${s.id})${k ? `, panel ${k + 1}` : ''}`, k);
      const fitted = await show(0), { panels } = fitted, scales = [fitted.k];
      for (let k = 1; k < panels.length; k++) scales.push((await show(k)).k);
      if (panels.length > 1) several.push(s.index + 1);
      const lens = await cam.page.evaluate(([i, over]) => { window.__player.keepFree(over); return window.__player.seek(i, 1).lens; }, [s.index, fitted.tag ? [fitted.tag] : []]);      // the close-up of small parts keeps clear of the mark
      const startW = wf, startC = cf;
      const from = fromStill && heldOf(s) > 0 ? s.camEnd : 0;   // after a card or the cover: the camera has arrived already
      if (fromStill) {
        await cam.play('still', s.index, from, 'panel0', 'next');
        await cam.play('fade', fromStill.name, 'next', fadeF, fromStill.to);
        wf += fadeF; if (fromStill.to.includes('c')) cf += fadeF;
        done += fadeF;
        fromStill = null;
      }
      const n = framesOf(s), holdF = holdOf(s), last = si === run.steps.length - 1 ? 'last' : null;
      const words = panels.map((p, k) => Object.values(readingWords({ ...p, title: s.title, notes: [...p.notes, ...p.doubts], pictures: k ? [] : p.pictures, status: 'approved' }, p.turn)).reduce((a, b) => a + b, 0));
      const ends = endsOf(s, words);
      const r = await cam.play('step', s.index, n, s.moveEnd, ends[0] - n, 'panel0', 'wc', panels.length > 1 ? null : last, from);
      for (let k = 1; k < panels.length; k++) { await cam.play('still', s.index, 1, 'panel' + k, 'last'); await cam.play('hold', 'last', ends[k] - ends[k - 1], 'wc'); }
      check();
      // for the subtitles: whether the text begins on a panel, which notes do, counted from 0, and whether it goes on with what the one before began
      const sheets = (start, at) => panels.map((p, k) => ({ start: sec(k ? at + ends[k - 1] : start), end: sec(at + ends[k]), words: words[k], text: !!p.text && !p.more, notes: p.notes.filter((x) => !x.more).map((x) => x.at), ...(p.more ? { more: true } : {}) }));
      const entry = (start, at) => ({ number: s.index + 1, id: s.id, title: s.title, chapter: s.chapter, start: sec(start), held: sec(r.held), seated: sec(at + r.moving + 1), end: sec(at + n + holdF), words: wordsOf(s), texts: sumOfTexts(doc.steps[s.index]), ...(d.turn ? { turn: d.turn } : {}), hold: sec(holdF), status: s.status, openDoubts: final || s.status === 'approved' ? 0 : s.serious, textScale: Math.min(...scales), ...(panels.length > 1 ? { panels: sheets(start, at) } : {}), ...(lens ? { closeup: [lens.x, lens.y, lens.r] } : {}) });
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
  // ---- end card: it belongs to the whole video only
  if (endF) {
    await picture('end', 'showEnd', { title, address: address.replace(/^https:\/\//, ''), code: code.svg, updated, picture: finished }, null, 'end card');
    await cam.play('fade', before, 'end', fadeF, 'w');
    await cam.play('hold', 'end', endF, 'w');
    timeline.end_card = { start: sec(wf), end: sec(wf + fadeF + endF), address: address || null };
    wf += fadeF + endF; done += fadeF + 1;
  }
  await whole.close();
  if (webm) await webm.close();
  route.w = [];
  if (wf !== planFrames || whole.frames !== wf) throw new Error(`frame count went wrong: planned ${planFrames}, counted ${wf}, sent ${whole.frames}`);
  check();

  // ---- check every file, write the timelines
  const finish = (file, frames, tl, ttl, kind = 'mp4') => {
    const facts = checkFile(file, { W, H, fps, frames, codec: kind === 'webm' ? 'vp9' : 'h264' });
    const bytes = fs.statSync(file).size;
    const out = { file, seconds: sec(frames), frames, bytes, checked: facts };
    if (tl) {
      const base = file.replace(/\.[a-z0-9]+$/i, ''), tfile = base + '.timeline.json';
      fs.writeFileSync(tfile, JSON.stringify({
        video: path.basename(file), title: ttl, steps_file: stepsFile, width: W, height: H, fps, frames, duration: sec(frames), speed, rest: restS, words_per_second: wps, max_hold: maxHoldS, ...(spoken.plain ? {} : { language: spoken.code }), reading_time: Math.round(tl.steps.reduce((x, s) => x + s.hold, 0) * 1000) / 1000,
        proposal, final, bytes, checked: facts || 'ffprobe was not found: the file was not checked', cover: tl.cover, chapters: tl.chapters, steps: tl.steps, end_card: tl.end_card,
      }, null, 1));
      out.timeline = tfile;
      if (!args['no-subtitles']) {
        const r = writeSubtitles(base, { ...tl, title: ttl, duration: sec(frames), words_per_second: wps }, doc);
        report.subtitles.push(...r.files);
        report.warnings.push(...r.notes);
      }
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
    const list = chapterList({ ...timeline, duration: sec(wf) });
    const cfile = path.join(outDir, baseName + '.chapters.txt');
    fs.writeFileSync(cfile, list.text);
    report.chapters = cfile;
    if (list.merged.length) report.warnings.push(`chapter list: ${list.merged.length} chapter(s) shorter than 10 seconds have no line of their own (video sites show no chapters at all otherwise): ${list.merged.join('; ')}`);
    if (list.lines < 3) report.warnings.push('chapter list: video sites only show chapters when there are at least three');
  }
  if (again || cam.picturesAgain) report.warnings.push(`the graphics card drew ${again} frame(s) and ${cam.picturesAgain} part or card picture(s) differently the second time; they were drawn again until two drawings agreed`);
  if (spoken.unchecked && (!coverF || chapterFiles.length)) report.warnings.push(`nobody has checked the translation ("checked" in lang/${spoken.code}.json), and only the cover says so: ${coverF ? 'the videos of the chapters have' : 'this video has'} none`);
  if (args['keep-html']) {
    report.texts = path.join(outDir, baseName + '.texts.html');
    fs.writeFileSync(report.texts, `<!DOCTYPE html>\n<html lang="${spoken.code}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{max-width:80ch;margin:2em auto;font:16px/1.4 system-ui,sans-serif}section{border-top:1px solid;padding:1em 0}ul{padding-left:1.2em}img,svg{display:none}small{display:block}${TOOL_CSS}</style></head><body>\n${texts.join('\n')}\n</body></html>\n`);
  }
  if (args['no-subtitles']) {                       // a player shows them with the new video, where nothing fits them any more
    const old = ['.srt', '.vtt'].map((end) => baseName + end).filter((f) => fs.existsSync(path.join(outDir, f)));
    if (old.length) report.warnings.push(`${old.join(' and ')} beside the video ${old.length === 1 ? 'is' : 'are'} from an earlier one and may not fit it: delete ${old.length === 1 ? 'it' : 'them'}, or leave --no-subtitles out`);
  }
  if (args.draft) report.warnings.push('--draft: every frame was drawn once only, so a second run can differ in a few pixels');
  if (leftOut.length) {
    for (const [key, words] of [['pictures', 'of your own picture(s)'], ['links', 'link(s)']]) {
      const where = leftOut.filter((x) => x[key]);
      if (where.length) report.warnings.push(`no room beside the text for ${where.reduce((n, x) => n + x[key], 0)} ${words}: ${where.map((x) => x.what).join(', ')}`);
    }
    report.left_out = leftOut;
  }
  if (several.length) report.warnings.push(`${several.length} step(s) have more text than fits on one panel: they show it on two or more, one after the other, while the step stands: ${several.join(', ')}`);
  if (small.length) {
    const cut = small.filter((x) => x.cut || x.over);
    const least = Math.min(...small.map((x) => x.scale));
    report.warnings.push(`text was made smaller to fit on ${small.length} picture(s), down to ${Math.round(least * 100)}% of its size` + (cut.length ? `; on ${cut.length} it was also cut short: ${cut.map((x) => x.what).join(', ')}` : ''));
    report.small = small;
  }
} catch (e) {
  failed = e;
} finally {
  if (film) await film.close();
}

if (failed === PLAN_ONLY) process.exit(0);
if (failed) {
  console.error('make_video FAILED: ' + said(failed));
  process.exit(1);
}
for (const w of report.warnings) console.error('make_video: note: ' + w);
for (const f of report.files) console.log(`make_video: ${f.file}  ${clock(f.seconds)} (${f.seconds} s, ${f.frames} frames)  ${mb(f.bytes)}` + (f.checked ? `  ${f.checked.codec} ${f.checked.profile} ${f.checked.pixelFormat} ${f.checked.width}x${f.checked.height} ${f.checked.frameRate} fps: checked` : ''));
for (const f of report.subtitles) console.log('make_video: subtitles ' + f);
if (report.chapters) console.log('make_video: chapter list ' + report.chapters);
if (report.texts) console.log('make_video: the texts ' + report.texts);
console.log(`make_video: done in ${clock((Date.now() - t0) / 1000)}`);
