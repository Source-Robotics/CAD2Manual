// One short silent clip per step that plays in a loop: for a README, a documentation page, a shop page or a message.
//
//   node tools/make_clips.mjs --data <dir> [options]
//     --data <dir>       data folder with model/ and the steps file                         (required)
//     --out <dir>        output folder                                                      (default <data>/out/clips)
//     --steps <file>     steps file inside the data folder                                  (default steps.json)
//     --only <list>      which steps: ids, numbers from 1, ranges   e.g. "<step id>,5,8-12" (default: all)
//     --chapter <id>     only the steps of one chapter
//     --size <WxH>       size in pixels, even numbers                                       (default 720x540)
//     --fps <n>          frames per second                                                  (default 30)
//     --speed <x>        2: the parts move twice as fast, 0.5: half as fast                 (default 1)
//     --gif              also a GIF of every clip, for places that show no video. It is kept under 3 MB: with fewer pictures a
//                        second first, then smaller
//     --final            no "proposal" mark on the steps nobody has approved yet
//     --lang <code>      one of the "languages" of the steps file, "de"                   (default: the language it is written in)
//     --title <text>     the name of the manual on index.html      (default: "title" of the steps file, else the name of the CAD assembly)
//     --crf <n>          H.264 quality, lower is better and bigger                          (default 20)
//     --ss <n>           supersampling of the 3D view per axis, 1..4                        (default 2)
//     --pages <n>        how many clips are drawn side by side                              (default: 1 to 4, by the processor)
//     --ffmpeg <file>    the ffmpeg to use              (default: FFMPEG_PATH, else the one of the npm package ffmpeg-static in tools/)
//     --draft            draw every frame once instead of twice: faster, for trying things out
//     --headed           show the browser windows
//
// What is written into --out, <n> the number of the step, <id> its id:
//     <n>_<id>.mp4       H.264, yuv420p, no sound, index at the front (plays while loading)
//     <n>_<id>.webm      the same as VP9
//     <n>_<id>.webp      the finished step as a picture: what stands there until the clip plays
//     <n>_<id>.gif       with --gif
//     index.html         all clips with their titles, and for each the HTML and the Markdown to copy. Opens from the disk
//     clips.json         the same as a list for programs
// With --lang de the names are <n>_<id>-de.mp4, index-de.html and clips-de.json, so that clips in several languages can stand in one folder.
//
// A clip is the 3D picture alone, seen from where the step is seen, and the camera stands still: the parts wait, move in, the finished
// step stands, and a short cross-fade leads back to the first picture, so that the loop has no jolt. A step in which nothing moves (an
// action, a check, the first part on the bench) gets the picture only, and the tool says which ones. A step that shows nothing in 3D,
// work before the first part is put down, gets nothing: its picture would be an empty ground.
// A second run with --only leaves the other clips on the page, as long as their steps are still in the manual and of the same size.
//
// The frames come from the player through tools/film.mjs, as those of make_video.mjs do: the same input gives the same files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildPlayer } from '../player/serve.mjs';
import { number, say } from '../player/src/lang.js';
import { TAG_CSS, TONES, checkFile, chooseSteps, clock, esc, ffprobe, findFfmpeg, mb, openFilm, safe, said, tagHtml, titleOf } from './film.mjs';
import { manualIn, uncheckedWords } from './language.mjs';

// ------------------------------------------------------------------ options
const VALUE = ['data', 'out', 'steps', 'only', 'chapter', 'size', 'fps', 'speed', 'title', 'crf', 'ss', 'pages', 'ffmpeg', 'lang'];
const FLAG = ['gif', 'final', 'draft', 'headed', 'help', 'h'];
function die(msg) { console.error('make_clips: ' + msg); process.exit(1); }
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i], n = a.startsWith('--') ? a.slice(2) : '';
  if (FLAG.includes(n)) args[n] = true;
  else if (!VALUE.includes(n)) die(`unknown option "${a}" (see --help)`);
  else if (i + 1 >= process.argv.length) die(`--${n} wants a value`);
  else args[n] = process.argv[++i];
}
if (args.help || args.h) { const top = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/); console.log(top.slice(0, top.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }
const num = (name, def, min, max, whole = false) => {
  const v = args[name] === undefined ? def : Number(args[name]);
  if (!Number.isFinite(v) || v < min || v > max || (whole && !Number.isInteger(v))) die(`--${name} wants a ${whole ? 'whole ' : ''}number from ${min} to ${max}, got "${args[name]}"`);
  return v;
};
if (!args.data) die('say which manual: --data <work folder with model/ and steps.json>, for example --data work/turntable');
const data = path.resolve(args.data), stepsFile = args.steps || 'steps.json', outDir = path.resolve(args.out || path.join(data, 'out', 'clips'));
const size = /^(\d+)x(\d+)$/i.exec(args.size || '720x540');
if (!size) die(`--size wants WxH, got "${args.size}"`);
const W = +size[1], H = +size[2];
if (W % 2 || H % 2) die(`--size wants even numbers (H.264 in yuv420p cannot store odd sizes), got ${W}x${H}`);
if (W < 160 || H < 120 || W > 2160 || H > 2160) die(`--size ${W}x${H} is outside 160x120 .. 2160x2160`);
const fps = num('fps', 30, 5, 60, true), speed = num('speed', 1, 0.1, 10), crf = num('crf', 20, 0, 40), ss = num('ss', 2, 1, 4);
// one graphics card draws for all pages, so four of them are not four times as fast: they took 14 s for clips that took one page 21 s
const pages = num('pages', Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 4))), 1, 8, true);
const WAIT_S = 0.6, STAND_S = 1.5, BACK_S = 0.5;     // the parts wait, the finished step stands, the cross-fade back
const GIF_MAX = 3e6, GIF_TRIES = [[25, 1], [20, 1], [12.5, 1], [12.5, 0.75], [10, 0.6], [10, 0.45]];      // pictures a second (a GIF counts in hundredths of a second), and how large
if (!fs.existsSync(path.join(data, stepsFile))) die(`no steps file ${path.join(data, stepsFile)}`);
let doc, ffmpeg, spoken;
try { doc = JSON.parse(fs.readFileSync(path.join(data, stepsFile), 'utf8')); } catch (e) { die(`the steps file ${path.join(data, stepsFile)} cannot be read: ${e.message}`); }
try { spoken = manualIn(doc, path.join(data, stepsFile), args.lang); doc = spoken.doc; } catch (e) { die(e.message); }
try { ffmpeg = findFfmpeg(args.ffmpeg, true); } catch (e) { die(e.message); }
{ const why = buildPlayer((m) => console.error('make_clips: ' + m)); if (why) die(why); }

// ------------------------------------------------------------------ one clip
const F = (s) => Math.max(1, Math.round(s * fps));
// lines and labels are drawn as on a screen of 360 points height where the size allows it: a clip is mostly shown smaller than it is
const dpr = [2, 1.5, 1].find((c) => c <= Math.max(1, Math.min(W, H) / 360) + 1e-9 && Number.isInteger(W / c) && Number.isInteger(H / c)) || 1;
/** The start of the names of a step's files: number and id, in letters every system and every web address takes, not too long. */
const nameOf = (s, of) => `${String(s.index + 1).padStart(Math.max(2, String(of).length), '0')}_${safe(s.id).slice(0, 60)}${spoken.suffix}`;

/** The GIF, from a file that holds every pixel: the best of GIF_TRIES that is small enough, else the smallest. -> its size in bytes */
async function gif(from, file) {
  for (const [k, [rate, scale]] of GIF_TRIES.entries()) {
    const wide = Math.round(W * scale / 2) * 2, part = file + '.part';
    const filter = `fps=${rate}${scale < 1 ? `,scale=${wide}:-2:flags=lanczos` : ''},split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`;
    const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', from, '-filter_complex', filter, '-loop', '0', '-threads', '1', '-fflags', '+bitexact', '-f', 'gif', part], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    helpers.add(p);
    let log = '';
    p.stderr.on('data', (d) => { log += d; });
    const code = await new Promise((done) => { p.on('error', () => done(-1)); p.on('close', done); });
    helpers.delete(p);
    if (code !== 0) { fs.rmSync(part, { force: true }); throw new Error(`ffmpeg could not write ${path.basename(file)}: ${log.trim().slice(-400)}`); }
    const bytes = fs.statSync(part).size;
    if (bytes <= GIF_MAX || k === GIF_TRIES.length - 1) { fs.renameSync(part, file); return { bytes, width: wide, rate }; }
  }
  return null;
}

/** Draw step s with camera cam and write its files. -> its entry on the page */
async function clip(cam, s, of) {
  const name = nameOf(s, of), file = (end) => path.join(outDir, name + end), tag = s.status !== 'approved' && !args.final ? 'tag' : null;
  const entry = { number: s.index + 1, id: s.id, title: s.title || s.id, chapter: s.chapterTitle, proposed: !!tag, width: W, height: H, poster: name + '.webp', bytes: {} };
  await cam.page.evaluate((boxes) => window.__player.keepFree(boxes), tag ? [cam.mark] : []);
  await cam.play('still', s.index, s.camEnd, tag, 'first');
  await cam.play('still', s.index, 1, tag, 'last');
  const webp = Buffer.from(await cam.play('photo', 'last', 'image/webp', 0.9), 'base64');
  fs.writeFileSync(file('.webp'), webp);
  entry.bytes.webp = webp.length;
  film.check();
  // seen from the same place, before and after: when that is one picture, nothing moves in this step
  if (await cam.play('alike', 'first', 'last')) { for (const end of ['.mp4', '.webm', '.gif']) fs.rmSync(file(end), { force: true }); return entry; }
  const move = F((s.moveEnd - s.camEnd) * s.duration / speed), frames = F(WAIT_S) + move + F(STAND_S) + F(BACK_S), encoder = { ffmpeg, W, H, fps, crf, threads: 2 };
  const sinks = [film.sink(file('.mp4'), 'mp4', encoder), film.sink(file('.webm'), 'webm', encoder)];
  if (args.gif) sinks.push(film.sink(file('.raw'), 'raw', encoder));
  cam.route.w = sinks;
  await cam.play('hold', 'first', F(WAIT_S), 'w');
  await cam.play('move', s.index, s.camEnd, s.moveEnd, move, tag, 'w');
  await cam.play('hold', 'last', F(STAND_S), 'w');
  await cam.play('fade', 'last', 'first', F(BACK_S), 'w');
  cam.route.w = [];
  film.check();
  await Promise.all(sinks.map((x) => x.close()));
  checkFile(file('.mp4'), { W, H, fps, frames });
  checkFile(file('.webm'), { W, H, fps, frames, codec: 'vp9' });
  Object.assign(entry, { mp4: name + '.mp4', webm: name + '.webm', seconds: Math.round(frames / fps * 1000) / 1000 });
  if (args.gif) {
    const made = await gif(file('.raw'), file('.gif'));
    fs.rmSync(file('.raw'), { force: true });
    Object.assign(entry, { gif: name + '.gif', gif_width: made.width, gif_rate: made.rate });
  } else fs.rmSync(file('.gif'), { force: true });    // one of an earlier run would show an earlier step
  for (const end of ['mp4', 'webm', 'gif']) if (entry[end]) entry.bytes[end] = fs.statSync(file('.' + end)).size;
  return entry;
}

// ------------------------------------------------------------------ the page
/** A number with so many digits behind the decimal mark of the language, and a size with its unit. */
const decimal = (v, digits) => v.toFixed(digits).replace('.', number(0.5).replace(/\d/g, ''));
const sizeOf = (n) => (n >= 1e6 ? say('{n} MB', { n: decimal(n / 1e6, 1) }) : say('{n} kB', { n: Math.max(1, Math.round(n / 1000)) }));
/** A text as a line of the script on the page. */
const js = (s) => `'${s.replace(/[\\']/g, '\\$&').replace(/</g, '\\x3c')}'`;
/** What somebody copies into a web page: the clip, or for a step without movement its picture. Its style keeps it inside a narrow page, a phone's. */
const htmlOf = (e) => (e.mp4
  ? `<video autoplay loop muted playsinline width="${e.width}" height="${e.height}" style="max-width:100%;height:auto" poster="${e.poster}" aria-label="${esc(e.title)}">\n  <source src="${e.webm}" type="video/webm">\n  <source src="${e.mp4}" type="video/mp4">\n</video>`
  : `<img src="${e.poster}" width="${e.width}" height="${e.height}" style="max-width:100%;height:auto" alt="${esc(e.title)}">`);
/** The same for Markdown, which knows pictures only: the GIF plays there; without one the picture is a link to the clip. */
const markdownOf = (e) => {
  const words = e.title.replace(/[\\[\]`*_<>]/g, '\\$&');
  return e.gif ? `![${words}](${e.gif})` : e.mp4 ? `[![${words}](${e.poster})](${e.mp4})` : `![${words}](${e.poster})`;
};
/** What the page says on top. */
const introOf = (list) => [
  list.some((e) => e.mp4) ? say('One short clip for every step in which something moves. Each plays in a loop, without sound.') : say('One picture for every step.'),
  say('Put the files on your site and copy the code for your page here.'),
  ...(list.some((e) => e.gif) ? [say('Where no video can be shown, in a README for example, take the Markdown: it shows the GIF.')] : list.some((e) => e.mp4) ? [say('Markdown shows the picture, which leads to the clip; for one that plays there, make the clips again with --gif.')] : []),
].join(' ');
/** Above the clips of a translation that nobody has checked. */
const uncheckedOf = (words) => (words ? `\n<p class="unchecked"><b>${esc(words.label)}.</b> ${esc(words.text)}</p>` : '');
const pageOf = (title, list) => `<!DOCTYPE html>
<html lang="${spoken.code}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(say('{title}: clips', { title }))}</title><style>
:root{color-scheme:light dark;--page:#fff;--ink:#1a1d21;--muted:#5b6470;--rule:#dde1e6;--box:#f4f5f7;--accent:#b84a08;--mark:#fff4e5;--mark-ink:#8a4b00}
@media (prefers-color-scheme:dark){:root{--page:#16181b;--ink:#eceef1;--muted:#a3abb5;--rule:#363b42;--box:#22262b;--accent:#ff9a57;--mark:#3a2a14;--mark-ink:#ffcf94}}
*{box-sizing:border-box}
body{margin:0 auto;max-width:1480px;padding:24px 20px 60px;background:var(--page);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
h1{margin:0 0 6px;font-size:1.7rem;line-height:1.2;overflow-wrap:anywhere}
.top p{margin:0 0 12px;max-width:72ch;color:var(--muted)}
.row{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:end;margin:16px 0 24px}
label{display:grid;gap:4px;flex:1 1 300px;max-width:560px;font-size:.9rem}
input{width:100%;min-height:42px;padding:8px 12px;border:1px solid var(--muted);border-radius:8px;background:var(--page);color:var(--ink);font:inherit}
::placeholder{color:var(--muted);opacity:1}
button{min-height:42px;padding:8px 16px;border:1px solid var(--muted);border-radius:8px;background:var(--page);color:var(--ink);font:inherit;cursor:pointer}
button:hover{border-color:var(--accent);color:var(--accent)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,400px),1fr));gap:24px}
article{min-width:0;border:1px solid var(--rule);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
video,article>img{display:block;width:100%;height:auto;background:#eef0f2}
.txt{padding:12px 16px 16px;display:flex;flex-direction:column;gap:8px;flex:1}
h2{margin:0;font-size:1.05rem;line-height:1.35;overflow-wrap:anywhere}
.info{margin:0;color:var(--muted);font-size:.88rem;overflow-wrap:anywhere}
.mark{display:inline-block;margin-right:6px;padding:0 8px;border-radius:10px;background:var(--mark);color:var(--mark-ink);font-weight:600}
.copy{display:flex;flex-wrap:wrap;gap:8px;margin-top:auto}
details{font-size:.88rem}
summary{cursor:pointer;padding:6px 0}
pre{margin:4px 0 0;padding:10px 12px;border-radius:8px;background:var(--box);white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.45 ui-monospace,Consolas,monospace}
#said{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);padding:10px 18px;border-radius:10px;background:var(--ink);color:var(--page)}
#said:empty{display:none}${!spoken.unchecked ? '' : `
.top .unchecked{padding:8px 12px;border-left:4px solid var(--mark-ink);background:var(--mark);color:var(--mark-ink)}`}
</style></head><body>
<div class="top"><h1>${esc(title)}</h1>
<p>${esc(introOf(list))}</p>${uncheckedOf(uncheckedWords(spoken))}
<div class="row"><label>${esc(say('Where the files will be (may stay empty)'))}<input id="at" type="url" placeholder="https://example.com/clips/" autocomplete="off" spellcheck="false"></label>${list.some((e) => e.mp4) ? `<button id="all" type="button">${esc(say('Pause all clips'))}</button>` : ''}</div></div>
<main>
${list.map((e) => `<article>${e.mp4 ? `<video loop muted playsinline preload="none" width="${e.width}" height="${e.height}" poster="${e.poster}" aria-label="${esc(e.title)}"><source src="${e.webm}" type="video/webm"><source src="${e.mp4}" type="video/mp4"></video>` : `<img loading="lazy" src="${e.poster}" width="${e.width}" height="${e.height}" alt="${esc(e.title)}">`}
<div class="txt"><h2>${e.number}. ${esc(e.title)}</h2><p class="info">${e.proposed ? `<span class="mark">${esc(say('proposed, not checked yet'))}</span>` : ''}${e.mp4 ? `${esc(say('{n} s', { n: decimal(e.seconds, 1) }))}, MP4 ${esc(sizeOf(e.bytes.mp4))}, WebM ${esc(sizeOf(e.bytes.webm))}${e.gif ? `, GIF ${esc(sizeOf(e.bytes.gif))}` : ''}` : esc(say('Nothing moves in this step: a picture, {size}', { size: sizeOf(e.bytes.webp) }))}</p>
<details><summary>${esc(say('Show the code'))}</summary><pre class="html">${esc(htmlOf(e))}</pre><pre class="md">${esc(markdownOf(e))}</pre></details>
<div class="copy"><button type="button" data-copy="html" aria-label="${esc(say('Copy the HTML of step {n}', { n: e.number }))}">${esc(say('Copy HTML'))}</button><button type="button" data-copy="md" aria-label="${esc(say('Copy the Markdown of step {n}', { n: e.number }))}">${esc(say('Copy Markdown'))}</button></div></div></article>`).join('\n')}
</main><div id="said" role="status"></div>
<script>
const $ = (s, from = document) => [...from.querySelectorAll(s)], at = document.getElementById('at'), all = document.getElementById('all'), said = document.getElementById('said');
// the lines as they are on the page, with the address in front of every file name
for (const p of $('pre')) p.dataset.was = p.textContent;
const FILE = /((?:src|poster)="|\\]\\()(?=\\d)/g;
at.addEventListener('input', () => { let to = at.value.trim(); if (to && !to.endsWith('/')) to += '/'; for (const p of $('pre')) p.textContent = p.dataset.was.replace(FILE, (x) => x + to.replace(/["()<>\\s]/g, encodeURIComponent)); });
let gone = 0;
const say = (text) => { said.textContent = text; clearTimeout(gone); gone = setTimeout(() => { said.textContent = ''; }, 2500); };
// a page opened from the disk may not write to the clipboard in every browser: then the lines are selected and copied the old way
async function copy(pre) {
  try { await navigator.clipboard.writeText(pre.textContent); return true; } catch { /* the other way */ }
  const t = Object.assign(document.createElement('textarea'), { value: pre.textContent }), had = document.activeElement;
  document.body.append(t); t.select();
  let done = false;
  try { done = document.execCommand('copy'); } catch { /* said below */ }
  t.remove(); had.focus();
  return done;
}
for (const b of $('[data-copy]')) b.addEventListener('click', async () => {
  const box = b.closest('article');
  if (await copy(box.querySelector('pre.' + b.dataset.copy))) say(${js(say('Copied'))}); else { box.querySelector('details').open = true; say(${js(say('This browser does not copy by itself: select the code'))}); }
});
// only the clips on the screen play, and none for somebody who wants no movement
let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
const seen = new Set(), run = () => { for (const v of $('video')) if (playing && seen.has(v)) v.play().catch(() => {}); else v.pause(); if (all) all.textContent = playing ? ${js(say('Pause all clips'))} : ${js(say('Play all clips'))}; };
const watch = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) seen.add(e.target); else seen.delete(e.target); run(); }, { threshold: 0.25 });
for (const v of $('video')) watch.observe(v);
if (all) all.addEventListener('click', () => { playing = !playing; run(); });
run();
</script></body></html>
`;
const kb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} kB`);

// ------------------------------------------------------------------ run
const t0 = Date.now(), helpers = new Set();
let film = null, failed = null;
const notes = [...spoken.notes];
const stop = async () => { for (const p of helpers) p.kill(); if (film) await film.close(); };
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, async () => { console.error('\nmake_clips: stopped, cleaning up'); await stop(); process.exit(130); });
let made = [], list = [];
try {
  film = await openFilm({ data, stepsFile, ss, draft: !!args.draft, headed: !!args.headed, query: spoken.query });
  const first = await film.camera({ W, H, dpr }), all = first.steps, asked = chooseSteps(all, args), chosen = asked.filter((s) => !s.empty), bare = asked.filter((s) => s.empty), title = titleOf(data, stepsFile, doc, args.title);
  if (first.slow) notes.push(first.slow);
  // work before the first part is put down: a picture of it would show an empty ground
  if (!chosen.length) throw new Error(`there is nothing in 3D in step ${bare.map((s) => s.index + 1).join(', ')}, so there is nothing to make a clip of`);
  if (bare.length) notes.push(`nothing in 3D in ${bare.length} step(s), they got no clip and no picture: ${bare.map((s) => s.index + 1).join(', ')}`);
  // the mark of a step that is only proposed, as the video has it
  const u = Math.min(W, H) / 720 / dpr, tagPage = await film.page('mark', { width: W / dpr, height: H / dpr }, dpr);
  await tagPage.setContent(`<!DOCTYPE html><meta charset="utf-8"><style>:root{--u:${u}px;${TONES}}body{margin:0;background:transparent;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;text-rendering:geometricPrecision}${TAG_CSS}</style>${tagHtml()}`);
  const mark = await tagPage.screenshot({ type: 'png', omitBackground: true });
  const cams = [first, ...await Promise.all(Array.from({ length: Math.min(pages, chosen.length) - 1 }, () => film.camera({ W, H, dpr })))];
  // the close-up of small parts keeps clear of the mark, at every step that has one
  const over = await tagPage.evaluate(() => { const r = document.querySelector('.tag').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
  await Promise.all(cams.map(async (c) => { await c.put('tag', mark); c.mark = over; }));
  fs.mkdirSync(outDir, { recursive: true });
  console.log(`make_clips: "${title}", ${chosen.length} step${chosen.length === 1 ? '' : 's'}${chosen.length === all.length ? '' : ` of ${all.length}`}, ${W}x${H} at ${fps} fps, ${cams.length} at a time`);
  const todo = [...chosen];
  let done = 0;
  await Promise.all(cams.map(async (cam) => {
    for (let s = todo.shift(); s; s = todo.shift()) {
      const e = await clip(cam, s, all.length);
      made.push(e);
      console.log(`  ${String(++done).padStart(String(chosen.length).length)}/${chosen.length}  ${e.mp4 ? `${e.seconds.toFixed(1)} s  MP4 ${kb(e.bytes.mp4).padStart(7)}  WebM ${kb(e.bytes.webm).padStart(7)}${e.gif ? `  GIF ${kb(e.bytes.gif).padStart(7)}` : ''}` : 'picture only, nothing moves'}   ${e.number}. ${e.title}`);
    }
  }).map((p) => p.catch((err) => { todo.length = 0; throw err; })));      // one that fails ends the others after the clip they are at
  made.sort((a, b) => a.number - b.number);
  const again = (await Promise.all(cams.map((c) => c.play('again')))).reduce((a, b) => a + b, 0);
  if (again) notes.push(`the graphics card drew ${again} frame(s) differently the second time; they were drawn again until two drawings agreed`);

  // ---- the page: what was made now, and of an earlier run the steps that were not asked for now and are still the same
  let old = [];
  try { old = JSON.parse(fs.readFileSync(path.join(outDir, `clips${spoken.suffix}.json`), 'utf8')).clips; } catch { /* the first run */ }
  const files = (e) => ['mp4', 'webm', 'gif', 'poster'].map((k) => e[k]).filter((f) => typeof f === 'string' && f === path.basename(f)), names = new Set(made.flatMap(files));
  const kept = (Array.isArray(old) ? old : []).filter((e) => {
    const s = e && all[e.number - 1];
    return s && s.id === e.id && !s.empty && !made.some((m) => m.number === e.number) && e.width === W && e.height === H && files(e).every((f) => fs.existsSync(path.join(outDir, f)));
  }).map((e) => ({ ...e, title: all[e.number - 1].title || e.id, chapter: all[e.number - 1].chapterTitle }));
  list = [...made, ...kept].sort((a, b) => a.number - b.number);
  for (const f of kept.flatMap(files)) names.add(f);
  const left = (Array.isArray(old) ? old : []).flatMap((e) => (e ? files(e) : [])).filter((f) => !names.has(f) && fs.existsSync(path.join(outDir, f)));
  if (left.length) notes.push(`${left.length} file(s) of an earlier run belong to no step on the page any more: ${left.slice(0, 4).join(', ')}${left.length > 4 ? ', ...' : ''}. You can delete them`);
  if (kept.length) notes.push(`${kept.length} clip(s) on the page are from an earlier run`);
  fs.writeFileSync(path.join(outDir, `clips${spoken.suffix}.json`), JSON.stringify({ title, steps_file: stepsFile, width: W, height: H, fps, clips: list }, null, 1) + '\n');
  fs.writeFileSync(path.join(outDir, `index${spoken.suffix}.html`), pageOf(title, list));
  const big = made.filter((e) => e.bytes.gif > GIF_MAX);
  if (big.length) notes.push(`the GIF of step ${big.map((e) => e.number).join(', ')} is larger than ${kb(GIF_MAX)} even at its smallest. A smaller --size or a larger --speed makes it smaller`);
  const still = made.filter((e) => !e.mp4);
  if (still.length) notes.push(`nothing moves in ${still.length} step(s), they got a picture only: ${still.map((e) => e.number).join(', ')}`);
  if (made.some((e) => e.proposed)) notes.push(`${made.filter((e) => e.proposed).length} step(s) are not approved: their clips are marked as a proposal. With --final they are not`);
  if (spoken.unchecked) notes.push(`nobody has checked the translation ("checked" in lang/${spoken.code}.json): ${`index${spoken.suffix}.html`} says so, the clips themselves do not`);
  if (args.draft) notes.push('--draft: every frame was drawn once only, so a second run can differ in a few pixels');
  if (!ffprobe) notes.push('ffprobe was not found (npm package @ffprobe-installer/ffprobe in tools/): the finished files were not checked');
} catch (e) { failed = e; } finally { await stop(); }
if (failed) {
  // not every .part: a clip that is complete and only could not be put in place is one, and the message says so
  for (const f of fs.existsSync(outDir) ? fs.readdirSync(outDir) : []) if (/^\d+_.*\.(raw|gif\.part)$/.test(f)) fs.rmSync(path.join(outDir, f), { force: true });
  console.error('make_clips FAILED: ' + said(failed));
  process.exit(1);
}
for (const n of notes) console.error('make_clips: note: ' + n);
const sum = (k) => made.reduce((n, e) => n + (e.bytes[k] || 0), 0), most = (k) => Math.max(...made.map((e) => e.bytes[k] || 0));
for (const [k, what] of [['mp4', 'MP4'], ['webm', 'WebM'], ['gif', 'GIF'], ['webp', 'pictures']]) if (sum(k)) console.log(`make_clips: ${what}: ${made.filter((e) => e.bytes[k]).length} files, ${mb(sum(k))} together, the largest ${kb(most(k))}`);
console.log(`make_clips: open ${path.join(outDir, `index${spoken.suffix}.html`)}`);
console.log(`make_clips: done in ${clock((Date.now() - t0) / 1000)}`);
