// Test of the video of a manual: its subtitles, its logo and end card, and the clips of single steps (tools/make_video.mjs,
// tools/make_clips.mjs, tools/subtitles.mjs, tools/film.mjs).
//
//   node tools/test_video.mjs [--only subtitles,lists,video,clips,language] [--python <file>] [--shots <dir>] [--keep]
//
//   subtitles  the texts cut into cues and the two files, without a video: read by a strict reader that is written here, by
//              a browser and by FFmpeg
//   lists      what is made from a timeline that exists: the chapter list and the subtitles
//   video      short videos of the example turntable, wide, square and upright: the end card, the logo, the same file twice
//   clips      clips of a few steps: the loop, the files, the page that shows them
//   language   videos, subtitles, clips and pictures in a made-up language (tests/pseudo.mjs): no English is left, the names of the files, the links
//
// The QR code of the end card is taken from a frame of the finished video and compared with what it has to be. With zxing-cpp in the
// Python that is used it is also read by a program that had no part in making it; without it the test says so. Everything is written
// into .cache/video-test-<pid>, which is removed afterwards (--keep leaves it). Exit code 1 if a check fails.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { speak } from '../player/src/lang.js';
import { launch } from './browser.mjs';
import { findFfmpeg, probe } from './film.mjs';
import { qrModules, qrSvg } from './qr.mjs';
import { LINE, PACE, cuesOf, srt, textsOf, vtt } from './subtitles.mjs';
import { editManual, exampleManual, pythonFor } from './tests/example.mjs';
import { everySituation, pseudoManual, pseudoTools, wordsLeft } from './tests/pseudo.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), project = path.resolve(here, '..');
const opt = (name, def = null) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const PARTS = ['subtitles', 'lists', 'video', 'clips', 'language'], only = opt('only', PARTS.join()).split(',');
for (const p of only) if (!PARTS.includes(p)) { console.error(`test_video: --only takes ${PARTS.join(', ')}, got "${p}"`); process.exit(1); }
const scratch = path.join(project, '.cache', `video-test-${process.pid}`), python = pythonFor(opt('python')), shots = opt('shots') ? path.resolve(opt('shots')) : null;
if (!process.argv.includes('--keep')) process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
fs.mkdirSync(scratch, { recursive: true });
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0, count = 0;
const ok = (name, cond, extra = '') => { count++; if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'} ${count}. ${name}${extra && !cond ? '  ' + extra : ''}`); };
const load = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
/** Run a tool of this folder, or of the one its name says, and wait for it, so that several can work at the same time. */
const tool = (name, ...args) => new Promise((done) => {
  const p = spawn(process.execPath, [path.resolve(here, name), ...args], { windowsHide: true }), out = [];
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => out.push(d));
  p.on('close', (code) => done({ code, text: Buffer.concat(out).toString('utf8') }));
});

// ------------------------------------------------------------------ a strict reader of both kinds of file
const TIME = { srt: /^(\d\d):([0-5]\d):([0-5]\d),(\d{3}) --> (\d\d):([0-5]\d):([0-5]\d),(\d{3})$/, vtt: /^(\d\d):([0-5]\d):([0-5]\d)\.(\d{3}) --> (\d\d):([0-5]\d):([0-5]\d)\.(\d{3})$/ };
/** -> [{ start, end, lines }], or a thrown sentence that says what is wrong with the file. */
function read(text, kind) {
  const stop = (why) => { throw new Error(why); };
  if (/\r|\ufeff|\n{3}/.test(text) || !text.endsWith('\n') || text.endsWith('\n\n')) stop('line ends, or an empty line too many');
  const blocks = text.slice(0, -1).split('\n\n');
  if (kind === 'vtt' && blocks.shift() !== 'WEBVTT') stop('the first line is not WEBVTT with an empty line behind it');
  let last = 0;
  return blocks.map((b, k) => {
    const [n, when, ...lines] = b.split('\n'), m = TIME[kind].exec(when);
    if (n !== String(k + 1)) stop(`cue ${k + 1} has the number "${n}"`);
    if (!m) stop(`cue ${n}: "${when}"`);
    const [start, end] = [0, 4].map((i) => ((+m[1 + i] * 60 + +m[2 + i]) * 60 + +m[3 + i]) * 1000 + +m[4 + i]);
    if (start < last || end <= start) stop(`cue ${n} starts before the one before it is over, or has no length`);
    last = end;
    if (!lines.length || lines.length > 2 || lines.some((l) => !l.trim() || l !== l.trim())) stop(`cue ${n} has ${lines.length} lines, or an empty one`);
    if (lines.some((l) => l.includes('-->'))) stop(`cue ${n}: an arrow in the text`);
    if (kind === 'vtt' && lines.some((l) => /[<>]|&(?!(?:amp|lt|gt);)/.test(l))) stop(`cue ${n}: a mark that is not written as one: ${lines.join('/')}`);
    return { start, end, lines: kind === 'vtt' ? lines.map((l) => l.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')) : lines };
  });
}
/** The cues of both files, when they are sound and say the same. */
function both(cues) {
  const a = read(srt(cues), 'srt'), b = read(vtt(cues), 'vtt');
  if (JSON.stringify(b) !== JSON.stringify(cues)) throw new Error('the .vtt does not hold what was given');
  if (a.length !== b.length || a.some((c, k) => c.start !== b[k].start || c.end !== b[k].end)) throw new Error('the two files differ');
  return b;
}
const squeeze = (s) => s.replace(/\s+/g, '');
const tries = (f) => { try { return { got: f(), why: '' }; } catch (e) { return { got: null, why: e.message }; } };
/** A timeline of steps that follow each other: [[step, seconds], ...]. */
function timeline(list, more = {}) {
  let t = 0;
  const steps = list.map(([s, long], k) => { const start = t; t = Math.round((t + long) * 1000) / 1000; return { number: k + 1, id: s.id, title: s.title, start, end: t }; });
  return { title: 'Turntable', duration: t, cover: null, chapters: [], steps, end_card: null, ...more };
}

if (only.includes('subtitles')) {
  const address = 'https://example.com/manuals/' + 'a-folder/'.repeat(12) + 'index.html', long = 'Push the bearing into the block until it lies flat on the small rim at the bottom, turn the block over and look whether the ring still turns freely by hand; then put the second one in from above. Do not hit it with a hammer, e.g. on its inner ring: press on the outer one. It sits tight.';
  const texts = {
    plain: { title: 'Fit the bearing into the bearing block', text: long, notes: [{ kind: 'info', text: 'The two sides are equal.' }, { kind: 'warning', text: 'Keep your fingers away from the edge.' }, { kind: 'tip', text: 'Cool it first.' }] },
    marks: { title: 'Use <b>M3</b> & "M4" screws', text: 'A --> B, 5 < 6 > 4 &amp; done. Keep <5 mm and >3 mm, {\\i1} {y:i} too.\nA second paragraph begins here.\n\n  And a third one.  ', notes: [] },
    address: { title: 'Look it up', text: `Open ${address} and read it.`, notes: [] },
    chinese: { title: '\u5b89\u88c5\u8f74\u627f', text: '\u5c06\u8f74\u627f\u538b\u5165\u8f74\u627f\u5ea7\uff0c\u76f4\u5230\u5b83\u5e73\u653e\u5728\u5e95\u90e8\u7684\u5c0f\u8fb9\u7f18\u4e0a\u3002\u7136\u540e\u628a\u5ea7\u7ffb\u8fc7\u6765\uff0c\u68c0\u67e5\u73af\u662f\u5426\u4ecd\u7136\u53ef\u4ee5\u7528\u624b\u81ea\u7531\u8f6c\u52a8\u3002\u518d\u4ece\u4e0a\u9762\u653e\u5165\u7b2c\u4e8c\u4e2a\u8f74\u627f\uff0c\u4e0d\u8981\u7528\u9524\u5b50\u6572\u5b83\u3002', notes: [] },
    counts: { title: 'Screw it on', text: 'Take the board and put 4 \u00d7 M3\u00d710 screws through it into the 4 standoffs, 25 mm apart, and turn them in until 50 % of the thread is gone.', notes: [] },
    short: { title: 'Mind the pins', text: '', notes: [{ kind: 'warning', text: 'Go by the marks on the board, not by the colours of the wires: they differ from one maker to the next. A wire in the wrong place burns the board.' }] },
    nothing: { title: 'Check it', text: '', notes: null },
    empty: { title: '', text: undefined },
  };
  const steps = Object.entries(texts).map(([id, s]) => ({ id, ...s })), tl = timeline(steps.map((s) => [s, 60])), made = tries(() => both(cuesOf(tl, { steps }).cues)), cues = made.got || [];
  ok('both files pass a strict reader: header, numbers, times, order, no mark that is not written as one', made.got && cues.length > 15, made.why);
  const wide = (s) => [...s].reduce((n, c) => n + (c > '\u2e7f' ? 2 : 1), 0), of = (id) => { const s = tl.steps.find((x) => x.id === id); return cues.filter((c) => c.start >= s.start * 1000 && c.start < s.end * 1000); };
  // two programs that had no part in writing them: a browser reads the .vtt as it would for a video, FFmpeg the .srt
  const browser = await launch(), page = await browser.newPage();
  const seen = await page.evaluate(async (text) => {
    const v = document.createElement('video'), t = Object.assign(document.createElement('track'), { kind: 'subtitles', default: true, src: URL.createObjectURL(new Blob([text], { type: 'text/vtt' })) });
    document.body.append(v); v.append(t); t.track.mode = 'showing';
    await new Promise((done, fail) => { t.onload = done; t.onerror = () => fail(new Error('the browser does not take it')); });
    return [...t.track.cues].map((c) => ({ start: Math.round(c.startTime * 1000), end: Math.round(c.endTime * 1000), lines: c.getCueAsHTML().textContent.split('\n') }));
  }, vtt(cues)).catch((e) => e.message);
  await browser.close();
  ok('a browser finds the same cues in the .vtt', cues.length > 0 && JSON.stringify(seen) === JSON.stringify(cues), JSON.stringify(seen).slice(0, 300));
  fs.writeFileSync(path.join(scratch, 'all.srt'), srt(cues));
  const again = spawnSync(findFfmpeg(), ['-v', 'error', '-i', path.join(scratch, 'all.srt'), '-f', 'srt', '-'], { encoding: 'utf8', windowsHide: true }), back = tries(() => read(again.stdout.replace(/\r/g, '').trimEnd() + '\n', 'srt')).got || [];
  ok('FFmpeg finds the same cues in the .srt', !again.stderr && back.length === cues.length && back.every((c, k) => c.start === cues[k].start && c.end === cues[k].end && squeeze(c.lines.join('')).replace(/\u2192/g, '-->').replace(/\u2039/g, '<') === squeeze(cues[k].lines.join(''))), again.stderr + back.map((c) => c.lines.join('/')).join(' | '));
  ok(`a cue has at most two lines of ${LINE} letters, a Chinese one counts as two`, cues.every((c) => c.lines.length <= 2 && c.lines.every((l) => wide(l) <= LINE)), JSON.stringify(cues.flatMap((c) => c.lines).filter((l) => wide(l) > LINE)));
  ok('no word is lost, added or put elsewhere', steps.every((s) => squeeze(of(s.id).flatMap((c) => c.lines).join('')) === squeeze(textsOf(s).join(''))), JSON.stringify(steps.filter((s) => squeeze(of(s.id).flatMap((c) => c.lines).join('')) !== squeeze(textsOf(s).join(''))).map((s) => s.id)));
  const plain = of('plain').map((c) => c.lines.join(' '));
  ok('the title comes first, then the text, then the notes with what they are', plain[0] === texts.plain.title && plain.slice(-3).join('|') === 'Info: The two sides are equal.|Warning: Keep your fingers away from the edge.|Tip: Cool it first.', plain.join(' | '));
  ok('a cue ends where a sentence or a part of one ends, when there is such a place', plain.slice(0, -3).filter((t, k) => k && !/[.;:,]$/.test(t)).length <= 1 && !plain.some((t) => /\be\.g\.$/.test(t)), plain.join(' | '));
  ok('a new line in a text begins a new cue', of('marks').some((c) => c.lines.join(' ') === 'A second paragraph begins here.') && of('marks').some((c) => c.lines.join(' ') === 'And a third one.'));
  ok('a number stays with what it counts', !of('counts').flatMap((c) => c.lines).some((l) => /(?:(?:^|\s)\d+|\u00d7)$/.test(l) || /^(?:\u00d7|mm|%)/.test(l)), JSON.stringify(of('counts').map((c) => c.lines)));
  ok('no line ends with the first short word of a sentence', of('short').length > 1 && !cues.some((c) => /[.!?] \S{1,3}$/.test(c.lines[0])), JSON.stringify(of('short').map((c) => c.lines)));
  const letters = (c) => wide(c.lines.join(' ')), rate = cues.map((c) => letters(c) / (c.end - c.start) * 1000);
  ok(`with time enough nothing goes by faster than ${PACE} letters a second, and each cue stands a second or more`, rate.every((r) => r <= PACE + 0.05) && cues.every((c) => c.end - c.start >= 1000), rate.map((r) => r.toFixed(1)).join());
  ok('a text that is read does not stay for ever', cues.every((c) => c.end - c.start <= 8000));

  // less time than the text takes
  const s = steps[0], after = steps.find((x) => x.id === 'nothing'), need = of('plain').reduce((n, c) => n + Math.max(1, letters(c) / PACE), 0);
  const quick = cuesOf(timeline([[s, need * 0.7], [after, 5]]), { steps }), end = Math.round(need * 700);
  ok('a step that is over sooner shows its text faster, and the tool is told how fast', quick.fast.length === 1 && quick.fast[0].number === 1 && quick.fast[0].pace > PACE && quick.fast[0].pace < PACE * 2 && !quick.late.length && !quick.lost, JSON.stringify(quick.fast));
  ok('its last cue ends with the step, none is shorter than a second', tries(() => both(quick.cues)).got && quick.cues.filter((c) => c.start < end).every((c) => c.end <= end + 1 && c.end - c.start >= 999), JSON.stringify(quick.cues.map((c) => [c.start, c.end])) + end);
  const late = cuesOf(timeline([[s, 2], [after, 30]]), { steps });
  ok('a step with more text than seconds runs on into the next one, which waits for it', late.late.join() === '1' && !late.lost && tries(() => both(late.cues)).got && late.cues.at(-1).lines[0] === 'Check it' && late.cues.at(-1).start === late.cues.at(-2).end, JSON.stringify(late.cues.slice(-2)));
  const lost = cuesOf(timeline([[s, 2]]), { steps });
  ok('what has no place before the video ends is left out, and the tool is told', lost.lost > 0 && lost.cues.length === 2 && lost.cues.every((c) => c.end <= 2000), JSON.stringify([lost.lost, lost.cues]));

  // a step with several panels. When the video was made it had no third note
  const paged = (...panels) => { const t = timeline([[s, 60], [after, 5]]); t.steps[0].panels = panels; return cuesOf(t, { steps }); }, said = (r) => r.cues.map((c) => [c.start, c.end, c.lines.join(' ')]);
  const second = said(paged({ start: 0, end: 40, text: true, notes: [] }, { start: 40, end: 60, text: false, notes: [1, 0] })), at40 = second.findIndex((c) => c[0] >= 40000);
  ok('on a step with several panels each text is said while its panel is there, in the order of the panels', second[at40][0] === 40000 && second.slice(0, at40).every((c) => c[1] <= 40000) && second.slice(at40, at40 + 3).map((c) => c[2]).join('|') === 'Warning: Keep your fingers away from the edge.|Info: The two sides are equal.|Tip: Cool it first.' && second[at40 + 2][1] <= 60000, JSON.stringify(second));
  const third = said(paged({ start: 0, end: 12, text: true, notes: [] }, { start: 12, end: 40, text: false, notes: [1], more: true }, { start: 40, end: 60, text: false, notes: [0, 2] })), warned = third.findIndex((c) => c[2].startsWith('Warning'));
  ok('a text that goes on in the next panel has the time of both, and what follows comes after it', third[warned][0] === third[warned - 1][1] && third[warned][0] > 15000 && third[warned + 1][0] === 40000 && third.slice(0, warned).map((c) => c[2]).join(' ') === `${s.title} ${s.text}`, JSON.stringify(third));
  const hurried = paged({ start: 0, end: 10, text: true, notes: [] }, { start: 10, end: 13, text: false, notes: [1, 0] });
  ok('such a step is named once when its text goes by too fast', hurried.fast.map((f) => f.number).join() === '1' && hurried.fast[0].pace > PACE, JSON.stringify([hurried.fast, hurried.late]));

  // the cards
  const t2 = timeline([[after, 4], [after, 4]]);
  t2.cover = { start: 0, end: 3 }; t2.chapters = [{ number: 1, title: 'Base', start: 3, end: 11 }, { number: 2, title: 'Top', start: 11, end: 15 }];
  t2.steps[0].start = 7; t2.steps[0].end = 11; t2.steps[1].start = 11; t2.steps[1].end = 15; t2.duration = 20; t2.end_card = { start: 15, end: 20, address: 'https://example.com/m/' };
  const cards = cuesOf(t2, { steps }).cues.map((c) => [c.start / 1000, c.lines.join(' ')]);
  ok('the cover, a chapter with a card and the end card have a cue, a chapter without a card has none', JSON.stringify(cards) === JSON.stringify([[0, 'Turntable'], [3, 'Chapter 1: Base'], [7, 'Check it'], [11, 'Check it'], [15, 'Build it step by step in 3D: example.com/m/']]), JSON.stringify(cards));
  const hours = { title: 'x', duration: 40000, steps: [{ number: 1, id: 'nothing', title: 'Check it', start: 36061.007, end: 36070 }], chapters: [] };
  ok('times after ten hours are written the same way', srt(cuesOf(hours, { steps }).cues).startsWith('1\n10:01:01,007 --> 10:01:02,') && vtt(cuesOf(hours, { steps }).cues).startsWith('WEBVTT\n\n1\n10:01:01.007 --> 10:01:02.'), srt(cuesOf(hours, { steps }).cues));
  ok('a video without a word has files without a cue', srt([]) === '' && vtt([]) === 'WEBVTT\n');
}

// ------------------------------------------------------------------ from a timeline that exists
if (only.includes('lists')) {
  const folder = path.join(scratch, 'lists'), deep = path.join(folder, 'out', 'video'), steps = [['a-1', 'Start with the plate', 'Put it down.'], ['a-2', 'Add the block', 'Turn it round.'], ['b-1', 'Mount the table', 'Press it on.']].map(([id, title, text]) => ({ id, title, text, notes: [] }));
  fs.mkdirSync(deep, { recursive: true });
  fs.writeFileSync(path.join(folder, 'steps.json'), JSON.stringify({ steps, chapters: [] }));
  const tl = (last, endCard) => ({ title: 'T', steps_file: 'steps.json', duration: endCard ? endCard.end : 42 + last, cover: { start: 0, end: 4 }, chapters: [{ id: 'a', number: 1, title: 'Plate', start: 4, end: 30 }, { id: 'b', number: 2, title: 'Block', start: 30, end: 42 }, { id: 'c', number: 3, title: 'Table', start: 42, end: 42 + last }],
    steps: steps.map((s, k) => ({ number: k + 1, id: s.id, title: s.title, start: [8, 34, 45][k], end: [30, 42, 42 + last][k] })), end_card: endCard });
  const write = (name, t) => { const f = path.join(deep, name + '.timeline.json'); fs.writeFileSync(f, JSON.stringify(t)); return f; };
  const list = async (name, t) => { const r = await tool('make_video.mjs', '--chapters-of', write(name, t)); return r.code === 0 ? fs.readFileSync(path.join(deep, name + '.chapters.txt'), 'utf8') : r.text; };
  const [short, longer, tiny, before] = await Promise.all([list('short', tl(20, { start: 62, end: 67.4, address: 'https://example.com/' })), list('longer', tl(20, { start: 62, end: 74, address: 'https://example.com/' })), list('tiny', tl(6, { start: 48, end: 60, address: null })), list('before', tl(20, undefined))]);
  ok('an end card of five seconds gets no line in the chapter list, it belongs to the last chapter', short === '0:00 Plate\n0:30 Block\n0:42 Table\n', short);
  ok('one of ten seconds or more gets its own', longer === '0:00 Plate\n0:30 Block\n0:42 Table\n1:02 Build it step by step in 3D\n', longer);
  ok('no line is ever closer than ten seconds to the next one or to the end', tiny === '0:00 Plate\n0:30 Block\n0:42 Table\n', tiny);
  ok('a timeline of an earlier version, without an end card, still works', before === '0:00 Plate\n0:30 Block\n0:42 Table\n', before);

  const file = write('old', tl(20, null)), first = await tool('make_video.mjs', '--subtitles-of', file), at = (end) => path.join(deep, 'old' + end), said = tries(() => read(fs.readFileSync(at('.srt'), 'utf8'), 'srt'));
  ok('--subtitles-of finds the steps in a folder above the timeline and writes both files beside it', first.code === 0 && said.got && said.got.some((c) => c.lines[0] === 'Turn it round.') && tries(() => read(fs.readFileSync(at('.vtt'), 'utf8'), 'vtt')).got && !/changed/.test(first.text), first.text + said.why);
  fs.writeFileSync(path.join(folder, 'steps.json'), JSON.stringify({ steps: [steps[0], { ...steps[1], title: 'Add the big block' }], chapters: [] }));
  const second = await tool('make_video.mjs', '--subtitles-of', file);
  ok('it says which steps are not what the video shows any more', second.code === 0 && /the steps changed since this video was made.*: step 2 \(a-2\), step 3 \(b-1\) is not in the manual any more/.test(second.text), second.text);
  ok('a step that is gone keeps the title it has in the video', /Add the big block/.test(fs.readFileSync(at('.srt'), 'utf8')) && /Mount the table/.test(fs.readFileSync(at('.srt'), 'utf8')));
  // steps whose text has less time than it takes: their numbers, at most ten
  const many = Array.from({ length: 14 }, (_, k) => ({ id: 'm-' + k, title: 'Fasten it', text: k === 1 ? '' : 'Turn each screw until it holds, then a quarter of a turn more.', notes: [] })), crowd = path.join(scratch, 'crowd');
  fs.mkdirSync(crowd, { recursive: true }); fs.writeFileSync(path.join(crowd, 'steps.json'), JSON.stringify({ steps: many, chapters: [] }));
  const hurried = async (n) => { const f = path.join(crowd, n + '.timeline.json'); fs.writeFileSync(f, JSON.stringify({ title: 'T', steps_file: 'steps.json', duration: 4 * n, chapters: [], steps: many.slice(0, n).map((s, k) => ({ number: k + 1, id: s.id, title: s.title, start: 4 * k, end: 4 * k + 4 })) })); return (await tool('make_video.mjs', '--subtitles-of', f)).text; };
  const [few, crowded] = await Promise.all([hurried(4), hurried(14)]);
  ok('the steps whose text goes by faster are listed by their numbers, at most ten of them', /in 3 of 4 step\(s\) .*, to end with the step: step\(s\) 1, 3, 4, up to [\d.]+ in step \d\./.test(few) && /in 13 of 14 step\(s\) .*: step\(s\) 1, 3, 4, 5, 6, 7, 8, 9, 10, 11 and 3 more, up to/.test(crowded), few + crowded);
  const away = path.join(project, '.cache', `video-away-${process.pid}.timeline.json`);      // no steps file above it
  fs.writeFileSync(away, JSON.stringify({ ...tl(20, null), steps_file: 'no-such-steps.json' }));
  const [lost, named, none] = await Promise.all([tool('make_video.mjs', '--subtitles-of', away), tool('make_video.mjs', '--subtitles-of', file, '--data', scratch), tool('make_video.mjs', '--subtitles-of', path.join(folder, 'steps.json'))]);
  fs.rmSync(away, { force: true });
  ok('without the steps file it asks where the manual is', lost.code === 1 && /say where the manual is with --data/.test(lost.text) && named.code === 1 && /no steps file/.test(named.text), lost.text + named.text);
  ok('a file that is no timeline is refused', none.code === 1 && /is not a timeline of make_video/.test(none.text), none.text);
}

// ------------------------------------------------------------------ the finished files
const ffmpeg = ['video', 'clips', 'language'].some((p) => only.includes(p)) ? findFfmpeg(null, true) : null;
/** Frame n of a film as grey or RGB bytes. */
function frame(file, n, kind = 'gray') {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', kind, '-'], { maxBuffer: 1e9, windowsHide: true });
  return r.stdout;
}
const picture = (file, n, to) => spawnSync(ffmpeg, ['-v', 'error', '-y', '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', to], { windowsHide: true });
/** Is the index of an MP4 in front of its pictures, so that it plays while it loads? */
function indexFirst(file) {
  const b = fs.readFileSync(file), order = [];
  for (let at = 0; at + 8 <= b.length;) { const n = b.readUInt32BE(at); order.push(b.toString('latin1', at + 4, at + 8)); at += n || b.length; }
  return order.indexOf('moov') > 0 && order.indexOf('moov') < order.indexOf('mdat');
}
const streams = (file) => { const r = spawnSync(ffmpeg, ['-hide_banner', '-i', file], { encoding: 'utf8', windowsHide: true }); return (r.stderr.match(/Stream #0:\d+.*?: (\w+):/g) || []).map((l) => l.replace(/.*: (\w+):$/, '$1')).join(); };
const same = (a, b) => fs.readFileSync(a).equals(fs.readFileSync(b));
const ADDRESS = 'https://example.com/manuals/turntable/';
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><rect width="300" height="100" rx="20" fill="#7a1fa2"/></svg>';

if (only.includes('video')) {
  const from = exampleManual(opt('python')), make = (name, change) => {
    const d = path.join(scratch, name), doc = load(path.join(from, 'steps.json'));
    fs.mkdirSync(path.join(d, 'model'), { recursive: true }); fs.mkdirSync(path.join(d, 'pictures'));
    for (const f of ['model/model.glb', 'model/parts.json']) fs.copyFileSync(path.join(from, f), path.join(d, f));
    fs.writeFileSync(path.join(d, 'pictures', 'logo.svg'), LOGO);
    doc.title = 'Turntable'; delete doc.questions; delete doc.answers; change(doc);
    fs.writeFileSync(path.join(d, 'steps.json'), JSON.stringify(doc));
    return d;
  };
  const many = (n, word) => Array.from({ length: n }, (_, k) => `${word} ${k + 1} says how far this screw is turned.`).join(' ');
  const full = make('full', (d) => { d.address = ADDRESS; d.changes = [{ date: '2027-01-31', text: 'x' }]; d.logo = { file: 'pictures/logo.svg', text: 'Example' }; }), plain = make('plain', () => {}), long = make('long', (d) => { d.steps[3].text = 'Turn each screw until it holds, then a quarter of a turn more. '.repeat(6); }),
    linked = make('linked', (d) => { Object.assign(d.steps[3], { text: 'Turn each screw until it holds, then a quarter of a turn more. '.repeat(13), links: [1, 2, 3].map((n) => ({ text: 'Page ' + n, url: 'https://example.com/manuals/turntable/page-' + n })), notes: [{ kind: 'warning', text: 'Never connect the board while the power is on. '.repeat(5) }] }); }),
    talk = make('talk', (d) => { Object.assign(d.steps[3], { text: 'Turn each screw until it holds, then a quarter of a turn more. '.repeat(22), notes: [{ kind: 'warning', text: 'Never connect the board while the power is on. '.repeat(3) }] }); }),
    notes = make('notes', (d) => { Object.assign(d.steps[3], { text: 'Turn each screw until it holds, then a quarter of a turn more. '.repeat(13), notes: [{ kind: 'warning', text: 'Never connect the board while the power is on. '.repeat(3) }, { kind: 'info', text: 'The power comes later. '.repeat(40) }] }); }),
    novel = make('novel', (d) => { Object.assign(d.steps[3], { text: many(60, 'Sentence'), notes: [{ kind: 'info', text: 'It is a small screw.' }, { kind: 'warning', text: many(45, 'Warning') }], flags: ['BLOCKED: ' + 'The head of the screw meets the housing on its way. '.repeat(9)] }); }),
    unsure = make('unsure', (d) => { Object.assign(d.steps[3], { text: many(4, 'Sentence'), notes: [{ kind: 'warning', text: 'Keep your fingers away.' }], flags: ['BLOCKED', 'CANNOT REACH', 'CLOSED IN'].map((kind, k) => `${kind}: ${many(16, 'Doubt ' + k)}`) }); }),
    listed = make('listed', (d) => { Object.assign(d.steps[3], { text: many(23, 'Sentence'), notes: [], links: [1, 2, 3].map((n) => ({ text: 'Page ' + n, url: 'https://example.com/manuals/turntable/page-' + n })) }); }),
    wordy = make('wordy', (d) => { Object.assign(d.steps[3], { text: many(3, 'Sentence'), notes: [], pictures: [1, 2, 3].map((n) => ({ file: 'pictures/plan.png', text: `Picture ${n}. ` + many(40, 'Line') })) }); }),
    captions = make('captions', (d) => { Object.assign(d.steps[3], { text: many(14, 'Sentence'), pictures: [1, 2, 3].map((n) => ({ file: 'pictures/plan.png', text: `Picture ${n}. ` + many(6, 'Line') })) }); }),
    early = make('early', (d) => { d.chapters.unshift({ id: 'before', title: 'Get ready', context: [] }); d.steps.unshift({ ...d.steps[0], id: 'before-010', chapter: 'before', title: 'Get ready', text: 'Read this first.', parts: [], pictures: [{ file: 'pictures/plan.png', text: 'The plan.' }] }); });
  for (const d of [early, captions, wordy]) spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x7a1fa2:s=1200x800', '-frames:v', '1', path.join(d, 'pictures', 'plan.png')], { windowsHide: true });
  const out = path.join(scratch, 'films'), quick = ['--only', '4', '--speed', '3', '--wps', '20', '--rest', '1', '--cover', '1', '--card', '1'];
  const film = (data, name, ...more) => tool('make_video.mjs', '--data', data, '--out', out, '--name', name, ...quick, ...more);
  const file = (name, end = '.mp4') => path.join(out, name + end);
  const [wide, square, tall] = await Promise.all([film(full, 'wide', '--size', '1280x720', '--per-chapter'), film(full, 'square', '--size', '720x720', '--draft'), film(full, 'tall', '--size', '720x1280', '--draft')]);
  ok('the videos are made', [wide, square, tall].every((r) => r.code === 0), [wide, square, tall].map((r) => r.text.slice(-400)).join('\n'));
  fs.writeFileSync(file('plain', '.srt'), 'of an earlier video'); fs.writeFileSync(path.join(scratch, 'broken.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><rect');
  const [bare, off, hand, refused, noFile, broken, four, text, signed, links, small, below, warned, longest, hasty, doubted, under, over, yielding, first] = await Promise.all([film(plain, 'plain', '--size', '1280x720', '--no-subtitles'), film(full, 'off', '--size', '1280x720', '--no-logo', '--end', '0'), film(plain, 'hand', '--size', '720x720', '--draft', '--end', '2', '--logo-text', 'Made by hand'),
    film(full, 'refused', '--address', 'example.org'), film(full, 'nofile', '--logo', path.join(scratch, 'not-there.png')), film(full, 'broken', '--logo', path.join(scratch, 'broken.svg')), film(full, 'four', '--size', '480x360', '--draft', '--logo-text', 'Made by hand'),
    film(long, 'text', '--size', '720x720', '--draft'), film(long, 'signed', '--size', '720x720', '--draft', '--logo-text', 'Made by hand'), film(linked, 'linked', '--size', '1280x720', '--draft'),
    film(talk, 'small', '--size', '1280x720', '--draft'), film(linked, 'below', '--size', '720x720', '--draft'), film(notes, 'warned', '--size', '720x720', '--draft', '--final', '--wps', '8'), film(novel, 'novel', '--size', '720x720', '--draft', '--keep-html'), film(novel, 'hasty', '--size', '1280x720', '--draft', '--wps', '0', '--rest', '0'), film(unsure, 'unsure', '--size', '720x720', '--draft', '--keep-html'), film(captions, 'captions', '--size', '1280x720', '--draft', '--keep-html'), film(wordy, 'wordy', '--size', '720x720', '--draft', '--keep-html'), film(listed, 'listed', '--size', '720x720', '--draft'), film(early, 'early', '--size', '1280x720', '--draft', '--only', '1', '--cover', '0', '--card', '0')]);
  const tl = load(file('wide', '.timeline.json')), end = tl.end_card;
  ok('the end card comes last, five seconds long, and the timeline says where it leads', end && end.address === ADDRESS && Math.abs(end.end - tl.duration) < 0.001 && end.end - end.start > 5 && end.start === tl.steps.at(-1).end && end.start === tl.chapters.at(-1).end, JSON.stringify(end));
  const p = ['wide', 'square', 'tall'].map((n) => probe(file(n)));
  ok('the files are H.264 in yuv420p without sound, as long as the timeline says, with the index in front', p[0] && p.every((x, k) => x.codec === 'h264' && x.pixelFormat === 'yuv420p' && Math.abs(x.seconds - load(file(['wide', 'square', 'tall'][k], '.timeline.json')).duration) < 0.05) && ['wide', 'square', 'tall'].every((n) => streams(file(n)) === 'Video' && indexFirst(file(n))), JSON.stringify(p));
  // the code on the end card, as the video shows it after it was compressed
  const code = qrModules(ADDRESS), n = code.length, reads = spawnSync(python, ['-c', 'import zxingcpp, numpy'], { windowsHide: true }).status === 0;
  for (const [name, W, H] of [['wide', 1280, 720], ['square', 720, 720], ['tall', 720, 1280], ['four', 480, 360]]) {
    const frames = load(file(name, '.timeline.json')).frames, grey = frame(file(name), frames - 20), one = Math.max(3, Math.ceil(300 * (W > H * 1.45 ? H : W) / 1080 / (n + 8)));
    let at = null;
    for (let y = 0; !at && y + n * one <= H; y++) for (let x = 0; x + n * one <= W; x++) {
      let fits = true;
      for (let j = 0; fits && j < n; j++) for (let i = 0; i < n; i++) if ((grey[(y + Math.floor((j + 0.5) * one)) * W + x + Math.floor((i + 0.5) * one)] < 128) !== code[j][i]) { fits = false; break; }
      if (fits) { at = [x, y]; break; }
    }
    ok(`${W}x${H}: the code of the address is on the end card, ${one * (n + 8)} pixels wide`, at && one * (n + 8) * 1080 / Math.min(W, H) >= 220, JSON.stringify(at));
    // the white around it, which a reader needs as much as the code: the card is grey, and the code on some cards was cut off below
    const white = (x0, y0, w, h) => { let s = 0; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) s += grey[y * W + x]; return s / w / h; }, all = n * one, [x, y] = at || [0, 0];
    const edges = at ? [white(x, y - 3 * one, all, one), white(x, y + all + 2 * one, all, one), white(x - 3 * one, y, one, all), white(x + all + 2 * one, y, one, all)] : [0];
    ok(`${W}x${H}: and the white around it on all four sides`, edges.every((v) => v > 249), edges.map((v) => v.toFixed(0)).join());
    if (shots) { picture(file(name), frames - 20, path.join(shots, `end-${name}.png`)); picture(file(name), Math.round(tl.steps[0].end * 30) - 5, path.join(shots, `step-${name}.png`)); }
    const raw = path.join(scratch, name + '.grey');
    fs.writeFileSync(raw, grey);
    if (reads) { const r = spawnSync(python, ['-c', 'import sys,zxingcpp,numpy as np\nprint([x.text for x in zxingcpp.read_barcodes(np.fromfile(sys.argv[1],np.uint8).reshape(int(sys.argv[2]),-1).copy())])', raw, String(H)], { encoding: 'utf8', windowsHide: true }); ok(`${W}x${H}: another program reads it from the frame`, r.stdout.trim() === `['${ADDRESS}']`, r.stdout + r.stderr); }
  }
  if (!reads) console.log(`not checked: another program reading the codes, because ${python} has no zxing-cpp`);
  const cues = tries(() => read(fs.readFileSync(file('wide', '.srt'), 'utf8'), 'srt')), web = tries(() => read(fs.readFileSync(file('wide', '.vtt'), 'utf8'), 'vtt'));
  ok('the subtitles are beside the video and say where the steps are in 3D', cues.got && web.got && cues.got.at(-1).lines.join(' ') === 'Build it step by step in 3D: example.com/manuals/turntable/' && cues.got.at(-1).start === Math.round(end.start * 1000) && cues.got.at(-1).end <= tl.duration * 1000 && cues.got.some((c) => c.lines[0].startsWith('Screw the controller board')), cues.why + web.why);
  const chapter = fs.readdirSync(out).filter((f) => f.startsWith('wide_chapter_'));
  ok('a chapter has its own video, timeline and subtitles, without an end card', chapter.map((f) => f.split('.').slice(1).join('.')).sort().join() === 'mp4,srt,timeline.json,vtt' && load(path.join(out, chapter.find((f) => f.endsWith('.json')))).end_card === null, chapter.join());
  // the logo
  const N = Math.round(tl.steps[0].end * 30) - 5, a = frame(file('wide'), N, 'rgb24'), b = frame(file('off'), N, 'rgb24'), stage = 1280 - Math.round(1280 * 0.335 / 12) * 12;
  let left = 0, right = 0, low = 720;
  for (let k = 0; k < a.length; k += 3) if (Math.max(...[0, 1, 2].map((c) => Math.abs(a[k + c] - b[k + c]))) > 60) { const x = (k / 3) % 1280, y = Math.floor(k / 3 / 1280); if (x < stage) left++; else { right++; low = Math.min(low, y); } }
  ok('the logo is at the foot of the text, and changes nothing in the 3D picture', a.length === 1280 * 720 * 3 && right > 400 && left === 0 && low > 640, `${right} pixels in the panel from ${low} down, ${left} in the picture`);
  const scale = (name) => load(file(name, '.timeline.json')).steps[0].textScale;
  ok('under the picture of a square video the logo takes no room from a long text', text.code === 0 && signed.code === 0 && scale('text') < 1 && scale('signed') === scale('text') && !/cut short: .*step 4 /.test(text.text + signed.text), [scale('text'), scale('signed')].join() + signed.text.slice(-500));
  ok('links make room for a warning that would be cut off at the foot, and it says so', links.code === 0 && /no room beside the text for [1-3] link\(s\): step 4 /.test(links.text) && !/cut short: .*step 4 /.test(links.text), links.text.slice(-700));
  ok('a text that is longer still gets smaller letters before its warning is cut off', small.code === 0 && scale('small') < 0.72 && !/cut short: .*step 4 /.test(small.text), scale('small') + small.text.slice(-500));
  ok('under the picture of a square video a long text goes on in the second column, and the warning has room after it', below.code === 0 && !/cut short: .*step 4 /.test(below.text), below.text.slice(-500));
  // more text than fits on one panel
  const step4 = (name) => load(file(name, '.timeline.json')).steps[0], sheets = (name) => step4(name).panels || [], [one, two] = sheets('warned'), ends = [one, two].map((x) => (x ? frame(file('warned'), Math.round(x.end * 30) - 4, 'rgb24') : Buffer.alloc(0)));
  const warm = ends.map((b) => { let c = 0; for (let i = 0; i < b.length; i += 3) if (Math.abs(b[i] - 255) < 6 && Math.abs(b[i + 1] - 244) < 6 && Math.abs(b[i + 2] - 229) < 6) c++; return c; }), top = 720 * 300 * 3;
  ok('notes that have no room under a long text come on a second panel, and nothing is cut', warned.code === 0 && !/cut short: .*step 4 /.test(warned.text) && /1 step\(s\) have more text than fits on one panel: .*: 4\n/.test(warned.text) && warm[0] < 200 && warm[1] > 5000 && two.text === false && two.notes.join() === '0,1', warm + warned.text.slice(-600));
  ok('the 3D picture over them stays the same', ends[0].length === ends[1].length && ends[0].subarray(0, top).reduce((n, v, i) => n + Math.abs(v - ends[1][i]), 0) / top < 0.5);
  ok('they follow each other in the time of the step, by the words on them, and the timeline says when', one && one.start === step4('warned').start && one.end === two.start && two.end === step4('warned').end && Math.abs(two.end - two.start - (1 + (step4('warned').hold - 2) * two.words / (one.words + two.words))) < 0.05, JSON.stringify([step4('warned').hold, one, two]));
  const spoken = (tries(() => read(fs.readFileSync(file('warned', '.srt'), 'utf8'), 'srt')).got || []).find((c) => c.lines[0].startsWith('Warning: '));
  ok('the subtitles of the notes come with their panel', spoken && two && Math.abs(spoken.start - two.start * 1000) < 2, JSON.stringify([spoken, two]));
  const html = longest.code === 0 ? fs.readFileSync(file('novel', '.texts.html'), 'utf8') : '', pieces = [/<p class="text">([^<]*)</g, /<li class="warning"><b class="lb">Warning<\/b>([^<]*)</g].map((r) => [...html.matchAll(r)].map((m) => m[1]));
  ok('a text and a warning that are too long for a panel go on in the next one, where a sentence ends, and no word is lost', pieces.every((l) => l.length > 1 && l.every((t) => t.endsWith('.'))) && pieces[0].join(' ') === many(60, 'Sentence') && pieces[1].join(' ') === many(45, 'Warning') && !/cut short: .*step 4 /.test(longest.text), JSON.stringify(pieces.map((l) => l.map((t) => t.length))) + longest.text.slice(-500));
  const whole = under.code === 0 ? fs.readFileSync(file('captions', '.texts.html'), 'utf8') : 'photos short';
  ok('the captions of the pictures get smaller letters before one is cut off after its second line', whole.includes('class="photos"') && !whole.includes('photos short') && (whole.match(/<figcaption>/g) || []).length === 3 && scale('captions') < 0.72, scale('captions') + under.text.slice(-400));
  ok('captions that alone are too long for a panel end after two lines as ever, the parts stay, and the tool says so', over.code === 0 && fs.readFileSync(file('wordy', '.texts.html'), 'utf8').includes('photos short') && !sheets('wordy').length && scale('wordy') > 0.72 && /cut short: .*step 4 /.test(over.text), scale('wordy') + over.text.slice(-500));
  ok('under a text without notes the links give way too, before a part is cut off', yielding.code === 0 && /no room beside the text for 3 link\(s\): step 4 /.test(yielding.text) && !sheets('listed').length && !/cut short: .*step 4 /.test(yielding.text), yielding.text.slice(-500));
  ok('the warning comes before the note, and each panel says which one it is', sheets('novel').flatMap((x) => x.notes).join() === '1,0' && sheets('novel').filter((x) => x.more).length >= 2 && sheets('novel').every((_, k, l) => html.includes(`<span class="of">${k + 1}/${l.length}</span>`)), JSON.stringify(sheets('novel')));
  const open = doubted.code === 0 ? [...fs.readFileSync(file('unsure', '.texts.html'), 'utf8').matchAll(/<span class="tx">([^<]*)</g)].map((m) => m[1]).join(' ') : '', asked = sheets('unsure');
  ok('long open doubts go on in the next panel too, before the notes, and push no part from the first one', !/cut short: .*step 4 /.test(doubted.text) && open === [0, 1, 2].map((k) => many(16, 'Doubt ' + k)).join(' ') && asked.length > 2 && asked[0].text && asked.at(-1).notes.join() === '0' && asked.reduce((n, x) => n + x.words, 0) > 3 * 16 * 10, JSON.stringify(asked) + doubted.text.slice(-400));
  ok('when the steps do not stand for reading each panel still has a frame, for somebody who stops the video', hasty.code === 0 && sheets('hasty').length > 2 && sheets('hasty').every((x) => x.end - x.start > 0.03), hasty.text.slice(-300) + JSON.stringify(sheets('hasty')));
  const purple = (name, k, wide = Infinity) => { const f = frame(file(name), k, 'rgb24'); let c = 0; for (let i = 0; i < f.length; i += 3) if ((i / 3) % 1280 < wide && Math.abs(f[i] - 122) < 14 && Math.abs(f[i + 1] - 31) < 14 && Math.abs(f[i + 2] - 162) < 14) c++; return c; };
  ok('it is large on the cover and on the end card, and --no-logo leaves it out', purple('wide', 5) > 8000 && purple('wide', tl.frames - 20) > 8000 && purple('off', 5) === 0, [purple('wide', 5), purple('wide', tl.frames - 20), purple('off', 5)].join());
  ok('work before the first part is put down: its first picture stands large where the 3D view would be empty', first.code === 0 && purple('early', 20, stage) > 0.3 * stage * 720, purple('early', 20, stage) + first.text.slice(-300));
  ok('words that are asked for stand there instead of the logo of the steps file', four.code === 0 && purple('four', 5) === 0, four.text.slice(-300));
  ok('a logo that cannot be drawn ends it with one sentence, not with the lines of a program', broken.code === 1 && /FAILED: the logo cannot be shown: [^\n]+\n$/.test(broken.text), broken.text.slice(-400));
  ok('a manual without these fields gives the video it always gave: no logo, no end card, the same file, byte for byte', bare.code === 0 && off.code === 0 && same(file('plain'), file('off')) && load(file('plain', '.timeline.json')).end_card === null, bare.text.slice(-300));
  ok('--no-subtitles writes none, and says when there are some of an earlier video', fs.readFileSync(file('plain', '.srt'), 'utf8') === 'of an earlier video' && /plain\.srt beside the video is from an earlier one/.test(bare.text) && !/earlier one/.test(off.text) && !fs.existsSync(file('plain', '.vtt')) && fs.existsSync(file('off', '.srt')));
  const byHand = load(file('hand', '.timeline.json'));
  ok('without an address there is an end card only when it is asked for, and no code on it', hand.code === 0 && byHand.end_card && byHand.end_card.address === null && !/Build it step/.test(fs.readFileSync(file('hand', '.srt'), 'utf8')), hand.text.slice(-300));
  ok('an address that is none and a logo that is not there are refused before anything is drawn', refused.code === 1 && /--address: "example.org" is not the web address/.test(refused.text) && noFile.code === 1 && /the logo .*not-there\.png does not exist/.test(noFile.text), refused.text + noFile.text);
  const once = await film(full, 'again', '--size', '1280x720'), strip = (name) => JSON.stringify({ ...load(file(name, '.timeline.json')), video: '' });
  ok('the same input gives the same video, subtitles and timeline', once.code === 0 && same(file('wide'), file('again')) && same(file('wide', '.srt'), file('again', '.srt')) && same(file('wide', '.vtt'), file('again', '.vtt')) && strip('wide') === strip('again'), once.text.slice(-300));
  ok('no half file is left behind', !fs.readdirSync(out).some((f) => f.endsWith('.part')), fs.readdirSync(out).join());
}

if (only.includes('clips')) {
  const data = editManual(exampleManual(opt('python')), path.join(scratch, 'edit')), out = path.join(scratch, 'clips'), stepsPath = path.join(data, 'steps.json'), doc = load(stepsPath);
  const nr = (id) => doc.steps.findIndex((s) => s.id === id) + 1, board = nr('turntable-060'), screws = nr('turntable-070'), one = nr('turntable-080'), look = nr('turntable-090'), motor = nr('motor-unit-020');
  doc.title = 'A "small" <table> & more';
  doc.steps[board - 1].id = 'Schritt 6: F\u00fc\u00dfe "an" <unten>/con*?.'; doc.steps[board - 1].title = 'Mount the [board] & "feet" <b>now</b>'; doc.steps[one - 1].status = 'approved';
  fs.writeFileSync(stepsPath, JSON.stringify(doc));
  const clips = (...more) => tool('make_clips.mjs', '--data', data, '--out', out, '--size', '480x360', ...more);
  const r = await clips('--only', `1,${board},${screws},${one},${look}`, '--gif'), list = r.code === 0 ? load(path.join(out, 'clips.json')).clips : [], of = (n) => list.find((e) => e.number === n) || {}, file = (f) => path.join(out, String(f));
  ok('a clip for every step that was asked for', r.code === 0 && list.map((e) => e.number).join() === [1, board, screws, one, look].sort((a, b) => a - b).join(), r.text.slice(-500));
  ok('a step in which nothing moves gets a picture only, and the tool says which', !of(look).mp4 && !of(1).mp4 && fs.existsSync(file(of(look).poster)) && of(screws).mp4 && new RegExp(`nothing moves in 2 step\\(s\\), they got a picture only: 1, ${look}\\b`).test(r.text), r.text.slice(-500));
  const names = fs.readdirSync(out);
  ok('the names start with the number and fit every system and every web address', names.every((f) => /^[\w.-]+$/.test(f) && f.length < 80) && of(board).mp4.startsWith(String(board).padStart(2, '0') + '_Schritt_6_'), names.join());
  const moving = [board, screws, one].map(of), facts = moving.map((e) => [probe(file(e.mp4)), probe(file(e.webm))]);
  ok('MP4 is H.264 in yuv420p with the index in front, WebM is VP9, both are silent and equally long', facts.every(([a, b]) => a.codec === 'h264' && a.pixelFormat === 'yuv420p' && b.codec === 'vp9' && a.width === 480 && a.height === 360 && b.width === 480 && a.frames === b.frames && a.frameRate === '30/1') && moving.every((e) => indexFirst(file(e.mp4)) && streams(file(e.mp4)) === 'Video' && streams(file(e.webm)) === 'Video'), JSON.stringify(facts));
  const gifs = moving.map((e) => fs.readFileSync(file(e.gif)));
  ok('the GIF is under 3 MB and plays for ever', gifs.every((b) => b.subarray(0, 6).toString() === 'GIF89a' && b.length < 3e6 && b.includes(Buffer.from('NETSCAPE2.0\x03\x01\x00\x00\x00', 'latin1'))), gifs.map((b) => b.length).join());
  ok('the sizes are told at the end', /MP4: 3 files, .* together, the largest/.test(r.text) && /GIF: 3 files/.test(r.text) && of(screws).bytes.mp4 === fs.statSync(file(of(screws).mp4)).size);
  // the loop: frame by frame, how much of the picture changes
  const e = of(screws), total = probe(file(e.mp4)).frames, size = 480 * 360, raw = spawnSync(ffmpeg, ['-v', 'error', '-i', file(e.mp4), '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1e9, windowsHide: true }).stdout, at = (k) => raw.subarray(k * size, (k + 1) * size);
  const change = (a, b) => { let c = 0; for (let k = 0; k < size; k++) if (Math.abs(a[k] - b[k]) > 24) c++; return c / size; }, steps = Array.from({ length: total }, (_, k) => change(at(k), at((k + 1) % total)));
  const still = (a, b) => steps.slice(a, b).every((x) => x < 0.001), moved = steps.map((x, k) => (x > 0.001 ? k : -1)).filter((k) => k >= 0);
  ok('the parts wait for half a second, the finished step stands for one and a half', raw.length === total * size && still(0, 16) && still(total - 15 - 44, total - 16) && moved[0] >= 16 && moved.length > 10, JSON.stringify([total, moved[0], moved.at(-1)]));
  ok('from the last frame back to the first is no larger step than within the cross-fade', steps[total - 1] <= Math.max(...steps.slice(total - 15, total - 1)) && steps[total - 1] < 0.01, JSON.stringify(steps.slice(total - 16).map((x) => +x.toFixed(4))));
  const whole = change(at(0), at(total - 30));
  ok('the camera stands still: what does not move is the same in the first and in the finished picture', whole > 0.002 && whole < 0.25, String(whole));
  const tagged = (f, k) => { const g = frame(f, k, 'rgb24'); let c = 0; for (let y = 0; y < 60; y++) for (let x = 0; x < 200; x++) { const q = (y * 480 + x) * 3; if (g[q] > 245 && g[q + 1] > 235 && g[q + 1] < 250 && g[q + 2] > 215 && g[q + 2] < 236) c++; } return c; };
  ok('the clip of a step nobody has approved says so, the one of an approved step does not', tagged(file(e.mp4), 3) > 500 && tagged(file(of(one).mp4), 3) < 50 && e.proposed && !of(one).proposed, [tagged(file(e.mp4), 3), tagged(file(of(one).mp4), 3)].join());

  // a second run: another step, drawn by one page; the clips that are there stay on the page
  const keep = ['mp4', 'webm', 'gif', 'poster'].map((k) => [e[k], fs.readFileSync(file(e[k]))]);
  const again = await clips('--only', `${motor},${screws}`, '--gif', '--pages', '1'), after = load(path.join(out, 'clips.json')).clips;
  ok('the same step gives the same files, however many are drawn at once', again.code === 0 && keep.every(([f, b]) => fs.readFileSync(file(f)).equals(b)), keep.filter(([f, b]) => !fs.readFileSync(file(f)).equals(b)).map(([f]) => f).join() + again.text.slice(-300));
  ok('a later run with --only leaves the other clips on the page', after.map((x) => x.number).join() === [...new Set([1, motor, board, screws, one, look])].sort((a, b) => a - b).join() && /4 clip\(s\) on the page are from an earlier run/.test(again.text), again.text.slice(-400));
  const final = await tool('make_clips.mjs', '--data', data, '--out', path.join(scratch, 'final'), '--size', '480x360', '--only', String(screws), '--final', '--speed', '3', '--draft'), fin = final.code === 0 ? load(path.join(scratch, 'final', 'clips.json')).clips[0] : {};
  ok('--final leaves the mark out, --speed makes the clip shorter, and without --gif there is none', final.code === 0 && tagged(path.join(scratch, 'final', fin.mp4), 3) < 50 && fin.seconds < e.seconds && !fin.gif && !fs.existsSync(path.join(scratch, 'final', e.gif)), final.text.slice(-300));
  const large = await tool('make_clips.mjs', '--data', data, '--out', path.join(scratch, 'large'), '--only', String(screws), '--draft'), poster = (f) => spawnSync(ffmpeg, ['-v', 'error', '-i', f, '-vf', 'scale=480:360,gblur=sigma=2', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1e9, windowsHide: true }).stdout;
  const wrongLabels = large.code === 0 ? change(poster(path.join(scratch, 'large', e.poster)), poster(file(e.poster))) : 1;
  ok('lines and labels are as large in a clip of 720 x 540 as in a small one, for the size of the picture', wrongLabels < 0.002, wrongLabels + large.text.slice(-300));
  const locked = path.join(scratch, 'locked', e.mp4);
  fs.mkdirSync(path.join(locked, 'x'), { recursive: true });      // nothing can be put in its place, as with a file that is open in some players
  const held = await tool('make_clips.mjs', '--data', data, '--out', path.dirname(locked), '--size', '480x360', '--only', String(screws), '--gif', '--draft');
  ok('a clip that cannot be put in place is kept where the message says, and nothing else is left over', held.code === 1 && /It is complete, as .*\.mp4\.part/.test(held.text) && fs.readdirSync(path.dirname(locked)).filter((f) => /\.(part|raw)$/.test(f)).join() === e.mp4 + '.part', held.text.slice(-300) + fs.readdirSync(path.dirname(locked)).join());
  const early = editManual(exampleManual(opt('python')), path.join(scratch, 'early')), before = load(path.join(early, 'steps.json'));
  before.chapters.unshift({ id: 'before', title: 'Get ready', context: [] }); before.steps.unshift({ ...before.steps[0], id: 'before-010', chapter: 'before', title: 'Get ready', parts: [] });
  fs.writeFileSync(path.join(early, 'steps.json'), JSON.stringify(before));
  const ground = (only) => tool('make_clips.mjs', '--data', early, '--out', path.join(scratch, 'ground'), '--size', '480x360', '--only', only, '--draft'), [some, none] = [await ground('1,2'), await ground('1')];
  ok('a step that shows nothing in 3D gets no picture of an empty ground, and the tool says so', some.code === 0 && /nothing in 3D in 1 step\(s\), they got no clip and no picture: 1\n/.test(some.text) && !fs.readdirSync(path.join(scratch, 'ground')).some((f) => f.startsWith('01_')) && load(path.join(scratch, 'ground', 'clips.json')).clips.map((c) => c.number).join() === '2' && none.code === 1 && /there is nothing in 3D in step 1, so/.test(none.text), some.text.slice(-300) + none.text.slice(-300));
  const pictures = await tool('make_clips.mjs', '--data', data, '--out', path.join(scratch, 'pictures'), '--size', '480x360', '--only', String(look), '--draft'), alone = pictures.code === 0 ? fs.readFileSync(path.join(scratch, 'pictures', 'index.html'), 'utf8') : 'clip;';
  ok('a page of pictures only speaks of no clips', /One picture for every step/.test(alone) && !/leads to the clip|--gif|Pause all/.test(alone.split('<script>')[0]), pictures.text.slice(-300));
  const bad = await Promise.all([clips('--size', '481x360'), clips('--only', '999'), clips('--nonsense')]);
  ok('what it cannot do it refuses', bad.every((x) => x.code === 1) && /even numbers/.test(bad[0].text) && /there is no step 999/.test(bad[1].text) && /unknown option/.test(bad[2].text), bad.map((x) => x.text).join('|'));

  // the page, opened from the disk
  const browser = await launch(), wrong = [];
  for (const [name, width, height, colorScheme] of [['wide', 1400, 900, 'light'], ['phone', 390, 844, 'dark']]) {
    const page = await (await browser.newContext({ viewport: { width, height }, colorScheme, permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
    page.on('pageerror', (x) => wrong.push(String(x))); page.on('console', (m) => { if (m.type() === 'error') wrong.push(m.text()); });
    await page.goto(pathToFileURL(path.join(out, 'index.html')).href);
    await page.locator('video').first().scrollIntoViewIfNeeded();
    await page.waitForFunction(() => [...document.querySelectorAll('video')].some((v) => !v.paused && v.currentTime > 0.1), null, { timeout: 15000 }).catch(() => wrong.push('no clip plays'));
    const seen = await page.evaluate(() => ({ h1: document.querySelector('h1').textContent, titles: [...document.querySelectorAll('h2')].map((h) => h.textContent), videos: document.querySelectorAll('video').length, over: document.documentElement.scrollWidth > innerWidth, bold: document.querySelectorAll('h2 b').length }));
    if (shots) await page.screenshot({ path: path.join(shots, `clips-${name}.png`) });
    if (name === 'phone') { ok('on a phone nothing is wider than the page', !seen.over); continue; }
    ok('the page shows every clip with its title, as it is written', seen.h1 === doc.title && seen.videos === 4 && seen.titles.length === 6 && seen.titles.includes(`${board}. ${doc.steps[board - 1].title}`) && !seen.bold, JSON.stringify(seen));
    const card = page.locator('article').nth(after.findIndex((x) => x.number === board)), copied = async (what) => { await card.locator(`[data-copy="${what}"]`).click(); await page.waitForFunction(() => document.querySelector('#said').textContent === 'Copied'); return (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r/g, ''); };
    const html = await copied('html'), md = await copied('md');
    const v = await page.evaluate((t) => { const d = document.createElement('div'); d.innerHTML = t; const x = d.querySelector('video'); return { n: d.children.length, auto: x.autoplay, loop: x.loop, muted: x.hasAttribute('muted'), inline: x.playsInline, size: [x.width, x.height].join(), poster: x.getAttribute('poster'), label: x.getAttribute('aria-label'), from: [...x.children].map((s) => s.getAttribute('src')) }; }, html);
    const b = of(board), bare = await page.context().newPage();      // a page without any style of its own
    await bare.setContent(`<div style="width:350px">${html}</div>`);
    const fits = await bare.evaluate(() => { const r = document.querySelector('video').getBoundingClientRect(); return [r.width, Math.round(r.height)]; });
    await bare.close();
    ok('on a phone it is as wide as the text, and not pressed flat', fits[0] === 350 && Math.abs(fits[1] - 262.5) < 2, fits.join());
    ok('the HTML that is copied is a clip that plays by itself, silent, in a loop, with its size and picture', v.n === 1 && v.auto && v.loop && v.muted && v.inline && v.size === '480,360' && v.poster === b.poster && v.label === doc.steps[board - 1].title && v.from.join() === [b.webm, b.mp4].join(), JSON.stringify(v));
    ok('the Markdown shows the GIF, with the title as it is', md === `![Mount the \\[board\\] & "feet" \\<b\\>now\\</b\\>](${b.gif})`, md);
    await page.fill('#at', 'https://example.com/clips');
    const there = await copied('html');
    ok('the address of the files goes in front of each of them', (there.match(/"https:\/\/example\.com\/clips\/\d+_/g) || []).length === 3, there);
    await page.click('#all');
    ok('one button stops all clips', await page.evaluate(() => [...document.querySelectorAll('video')].every((x) => x.paused)) && await page.innerText('#all') === 'Play all clips');
  }
  await browser.close();
  ok('the page works from the disk without an error', !wrong.length, wrong.join(' | '));
}
if (only.includes('language')) {
  // a cue never ends behind the full stop of a German short form, although a capital letter follows
  const short = { title: 'Lager einsetzen', text: 'Das Lager mit dem Werkzeug in den Block dr\u00fccken, z. B. Schraubstock oder Presse, max. 5 mm tief, siehe Bild Nr. 3 in der Zeichnung. Dann den Block umdrehen.', notes: [{ kind: 'info', text: 'Beide Seiten sind gleich.' }, { kind: 'note', text: 'Der Ring bleibt frei.' }, { kind: 'warning', text: 'Die Kante ist scharf.' }] };
  const cut = (code, ui) => { speak(code, ui); const l = cuesOf(timeline([[{ id: 'a', ...short }, 60]]), { steps: [{ id: 'a', ...short }] }).cues.map((c) => c.lines.join(' ')); speak(); return l; };
  const german = cut('de', load(path.join(project, 'player', 'src', 'lang', 'de.json')));
  ok('an info, a note and a warning have the words the page has for them', german.slice(-3).join('|') === 'Info: Beide Seiten sind gleich.|Hinweis: Der Ring bleibt frei.|Warnung: Die Kante ist scharf.', german.slice(-3).join('|'));
  ok('German short forms end no sentence, and the words in front of a warning are German', german.join(' ').includes('z. B. Schraubstock') && !german.some((l) => /(z\. B|max|Nr)\.$/.test(l)) && german.at(-1) === 'Warnung: Die Kante ist scharf.' && cut('en').at(-1) === 'Warning: Die Kante ist scharf.', JSON.stringify(german));

  const made = pseudoTools(path.join(scratch, 'tools'));
  process.prependListener('exit', () => made.remove());    // before the folder around it goes: it has links to the packages
  const data = editManual(exampleManual(opt('python')), path.join(scratch, 'german')), stepsPath = path.join(data, 'steps.json'), doc = everySituation(data, ADDRESS), nr = (id) => doc.steps.findIndex((s) => s.id === id) + 1;
  const out = path.join(data, 'films'), file = (name, end = '.mp4') => path.join(out, name + end), text = (name, end) => (fs.existsSync(file(name, end)) ? fs.readFileSync(file(name, end), 'utf8') : '');
  const unlisted = await Promise.all(['make_video.mjs', 'make_clips.mjs', 'capture.mjs'].map((t) => tool(t, '--data', data, '--out', out, '--lang', 'de')));
  ok('a language that the steps file does not list ends each tool with one sentence, and nothing is written', unlisted.every((r) => r.code === 1 && /^\w+: --lang: this manual is not there in "de", only in "en": [^\n]+\n$/.test(r.text)) && !fs.existsSync(out), unlisted.map((r) => r.text).join());
  const quick = ['--speed', '3', '--wps', '20', '--rest', '1', '--cover', '1', '--card', '1', '--end', '2', '--draft'], some = ['--only', ['motor-unit-030', 'turntable-060', 'turntable-070', 'motor-unit-mount-020', 'the-screw-again'].map(nr).join()];
  const english = await tool('make_video.mjs', '--data', data, '--out', out, '--name', 'en', '--size', '480x360', '--only', String(nr('turntable-060')), ...quick);
  pseudoManual(data);
  const film = (name, ...more) => tool(path.join(made.tools, 'make_video.mjs'), '--data', data, '--out', out, '--name', name, '--lang', 'de', '--keep-html', ...quick, ...more);
  const films = await Promise.all([film('wide', '--size', '1280x720', ...some), film('tall', '--size', '720x1280', ...some), film('square', '--size', '720x720', ...some, '--final', '--per-chapter')]), all = ['wide-de', 'tall-de', 'square-de'];
  ok('the videos are made, and their names say the language', english.code === 0 && films.every((r) => r.code === 0) && all.every((n) => ['.mp4', '.srt', '.vtt', '.timeline.json', '.chapters.txt'].every((e) => fs.existsSync(file(n, e)))) && fs.existsSync(file('en', '.srt')) && !fs.existsSync(file('en-de', '.srt')), films.map((r) => r.text.slice(-400)).join('\n'));
  const pages = all.map((n) => text(n, '.texts.html')), left = pages.flatMap((t) => wordsLeft(t.replace(/<section><small>[^<]*<\/small>|<p class=\"web\">[^]*?<\/p>/g, '')));
  ok('no English is left on the cover, the cards and the panels', pages.every((t) => t.split('<section>').length > 9 && /<html lang="de">/.test(t) && t.includes('content:"\u27e6Tooool:\u27e7 "')) && !left.length, JSON.stringify(left.slice(0, 20)));
  const spoken = all.flatMap((n) => [...['.srt', '.vtt'].map((e) => read(text(n, e), e.slice(1)).map((c) => c.lines.join(' ')).join(' ')), text(n, '.chapters.txt')]), rest = spoken.flatMap(wordsLeft);
  ok('nor in the subtitles and in the chapter list', spoken.every((t) => t.includes('\u27e6')) && /\u27e6Waarniingen: \u27e6Keeeep/.test(spoken[0]) && !rest.length, JSON.stringify(rest.slice(0, 20)));
  // a chapter card shows as many kinds of parts as there is room for and says how many more there are, in English too
  ok('no text is cut short, in none of the three shapes', films.every((r) => (/cut short: (.*)/.exec(r.text) || ['', 'chapter card'])[1].split(/, (?=step |cover|chapter card|end card)/).every((what) => what.startsWith('chapter card'))), films.map((r) => (r.text.match(/note: text was[^\n]*/) || [''])[0]).join());
  const unchecked = /<div class="prop original"><b class="lb">[^<]+<\/b>[^<]*Englisch/, url = ADDRESS + '?lang=de', code = /<path [^>]*\bd="([^"]{300,})"/.exec(qrSvg(url))[1];
  ok('the cover says that nobody has checked the translation, also with --final, and the videos without a cover are named', pages.every((t) => unchecked.test(t)) && !/nooten cheeckeeden yyeet/.test(pages[2].replace(/<div class="prop original">[^]*?<\/div>/, '')) && /nobody has checked the translation .* the videos of the chapters have none/.test(films[2].text), films[2].text.slice(-600));
  ok('the end card leads to the manual in this language', pages.every((t) => t.includes(code)) && load(file('wide-de', '.timeline.json')).end_card.address === url && spoken[0].includes('example.com/manuals/turntable/?lang=de'));
  if (shots) for (const n of all) { const tl = load(file(n, '.timeline.json')); [0.5, ...tl.steps.slice(0, 4).map((s) => s.end - 0.2), tl.duration - 0.5].forEach((t, k) => picture(file(n), Math.round(t * 30), path.join(shots, `${n}-${k}.png`))); }

  // the subtitles alone, from the timeline: of the video in its language, and in another one for a video that is there
  const before = text('wide-de', '.srt'), same1 = await tool(path.join(made.tools, 'make_video.mjs'), '--subtitles-of', file('wide-de', '.timeline.json')), other = await tool(path.join(made.tools, 'make_video.mjs'), '--subtitles-of', file('en', '.timeline.json'), '--lang', 'de');
  ok('--subtitles-of speaks the language of the video', same1.code === 0 && load(file('wide-de', '.timeline.json')).language === 'de' && load(file('en', '.timeline.json')).language === undefined && text('wide-de', '.srt') === before && !/changed since/.test(same1.text), same1.text);
  const added = tries(() => read(text('en-de', '.srt'), 'srt')).got || [];
  ok('with --lang it writes subtitles in another language for a video that is there', other.code === 0 && !/changed since/.test(other.text) && added.length > 5 && !wordsLeft(added.map((c) => c.lines.join(' ')).join(' ')).length && added[0].lines.join() === '\u27e6Tuurntaableeen\u27e7' && /^Turntable$/m.test(text('en', '.srt')), other.text + JSON.stringify(added.slice(0, 4)));
  const again = await tool(path.join(made.tools, 'make_video.mjs'), '--subtitles-of', file('wide-de', '.timeline.json'), '--lang', 'en'), backIn = text('wide-de-en', '.srt');
  ok('and those of the original for a video in another language: its title and what it says about turning over come back too', again.code === 0 && /^Turntable$/m.test(backIn) && /^Seen from above again: turn it back\.$/m.test(backIn) && /^Chapter 1: Build the motor$/m.test(backIn) && !/[\u27e6\u27e7]/.test(backIn), again.text + backIn.slice(0, 600));
  ok('subtitles of a translation that nobody has checked are named as such', /nobody has checked the translation .* the subtitles do not say so/.test(other.text) && !/nobody has checked/.test(again.text), other.text);
  const list = await tool(path.join(made.tools, 'make_video.mjs'), '--chapters-of', file('wide-de', '.timeline.json'));
  ok('so does --chapters-of', list.code === 0 && !wordsLeft(list.text.split('\n').filter((l) => /^\d+:\d\d /.test(l)).join('\n')).length && /\(ooptiioonaal\)\u27e7/.test(list.text), list.text);

  // the clips, the page that shows them, and the pictures
  const folder = path.join(scratch, 'german-clips'), clips = await tool(path.join(made.tools, 'make_clips.mjs'), '--data', data, '--out', folder, '--lang', 'de', '--size', '480x360', '--speed', '3', '--draft', '--only', [nr('motor-unit-010'), nr('turntable-060')].join());
  const names = clips.code === 0 ? fs.readdirSync(folder) : [], index = names.includes('index-de.html') ? fs.readFileSync(path.join(folder, 'index-de.html'), 'utf8') : '';
  ok('the clips, their page and their list have the language in their names', names.length === 6 && names.every((f) => /-de\.(mp4|webm|webp|html|json)$/.test(f)) && load(path.join(folder, 'clips-de.json')).clips.every((c) => c.poster.endsWith('-de.webp')), names.join() + clips.text.slice(-300));
  const bare = index.replace(/<pre [^]*?<\/pre>|\bWebM\b/g, '');
  ok('no English is left on their page, and it says that nobody has checked the translation', index.includes('<html lang="de">') && index.includes('class="unchecked"') && /<title>\u27e6/.test(index) && /say\(.\u27e6Coopiieed\u27e7.\)/.test(index) && !/say\(.[A-Z]/.test(index) && !wordsLeft(bare).length, JSON.stringify(wordsLeft(bare)));
  const browser = await launch(), page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })).newPage(), wrong = [];
  page.on('pageerror', (x) => wrong.push(String(x)));
  await page.goto(pathToFileURL(path.join(folder, 'index-de.html')).href);
  const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('button,h2,p,label')].some((e) => e.scrollWidth > e.clientWidth + 1));
  await page.click('#all');
  ok('on a phone nothing is wider than the page, and its button changes its words', !over && !wrong.length && (await page.innerText('#all')) === '\u27e6Plaayy aallen cliipsen\u27e7', wrong.join() + await page.innerText('#all'));
  await browser.close();
  const shot = (to, ...more) => tool(path.join(made.tools, 'capture.mjs'), '--data', data, '--out', path.join(scratch, to), '--only', [nr('turntable-080'), nr('turntable-090')].join(), '--t', 'end', '--size', '480x300', ...more);
  const [drawn, lines] = await Promise.all([shot('shot-de', '--lang', 'de'), shot('shot-line', '--lang', 'de', '--pictures', 'line')]), first = await shot('shot-en'), png = (to, id, end) => fs.readFileSync(path.join(scratch, to, `${String(nr(id)).padStart(3, '0')}_${id}_end${end}.png`));
  ok('the names of the pictures say it too, before "-line"', [drawn, lines, first].every((r) => r.code === 0) && png('shot-line', 'turntable-080', '-de-line').length > 1000, [drawn, lines, first].map((r) => r.text.slice(-300)).join());
  ok('a picture with a name in it is another one in another language, one without is the same', png('shot-de', 'turntable-080', '-de').equals(png('shot-en', 'turntable-080', '')) && !png('shot-de', 'turntable-090', '-de').equals(png('shot-en', 'turntable-090', '')));
  const odd = load(stepsPath);
  odd.steps.find((s) => s.id === 'turntable-080').notes = [{ kind: 'constructor', text: 'Both sides are equal.' }];      // a kind nobody knows is shown as it is written
  fs.writeFileSync(stepsPath, JSON.stringify(odd, null, 1));
  pseudoManual(data, { checked: true });
  const proven = await film('checked', '--size', '480x360', '--only', String(nr('turntable-080')));
  ok('a translation that somebody has checked says nothing about it', proven.code === 0 && text('checked-de', '.texts.html').includes('\u27e6') && !unchecked.test(text('checked-de', '.texts.html')) && !/nobody has checked/.test(proven.text) && text('checked-de', '.texts.html').includes('<b class="lb">constructor</b>'), proven.text.slice(-400));
}

console.log(`${count - failed} of ${count} checks passed`);
process.exit(failed ? 1 : 0);
