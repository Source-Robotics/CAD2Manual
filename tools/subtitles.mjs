// Subtitles of a video of a manual: the texts of the steps, cut into pieces that can be read, at the times of the timeline.
//
//   cuesOf(timeline, doc)   -> { cues: [{ start, end, lines }], fast, late, lost, changed }; times in milliseconds
//   srt(cues), vtt(cues)    the two files: SubRip, which video sites and players take, and WebVTT for a <video> on a web page
//
// A step shows its title, its text, then its notes and warnings; what the video says about turning the assembly over comes first. A cue has at most two lines of LINE letters and ends where a sentence
// ends, else at a comma, else between two words. It stays for as long as it takes to read at PACE letters a second. A step that stands
// longer than its text needs shows the cues a little longer; one that is over sooner shows them faster (fast), never for less than a
// second. When even that is too long the cues run on into the next step (late), and what has no room before the video ends is left out
// (lost). A step that shows its texts on several panels, one after the other, has the cues of each while that panel is there. The cover, the chapter cards and the end card each have a cue of their own. The words in front of a note and a chapter come in
// the language that is spoken (player/src/lang.js); the texts are those of the steps file that is given, which is in that language already.
import crypto from 'node:crypto';
import { language, say } from '../player/src/lang.js';

export const PACE = 15, LINE = 42;
const LEAST = 1000, MOST = 7000, SLOWER = 1.4;       // ms a cue is shown at least and at most; how much longer than it takes to read

// ------------------------------------------------------------------ cutting a text
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
/** How wide a text is, in letters: a Chinese, Japanese or Korean one is as wide as two others, and takes as long to read. */
const wide = (s) => [...s].reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);
const WORDS = new Intl.Segmenter('en', { granularity: 'word' }), LETTERS = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Short forms with a full stop, in a language that writes names of things with a capital letter: what follows does not tell that no sentence ends there. */
const SHORT = { de: /(?:^|[ ("\u201e])(?:[a-z\u00e4\u00f6\u00fc]|[a-z]\. \p{L}|bzw|ca|evtl|ggf|inkl|max|min|mind|Nr|Abb|Bsp|sog|vgl|zzgl)\.$/u };      // "z. B. Schrauben", "Nr. 5"

/** A text as pieces that stay whole: { t, gap: what stands before the next one, stop: 2 a sentence ends here, 1 a part of one, 0 neither }. */
function wordsOf(text) {
  const out = [];
  // "4 x M3", "5 mm" and "25 %" are one word: a number does not stand alone at the end of a line
  for (const word of text.split(/(?<!\u00d7) (?!\u00d7|(?<=\d )(?:mm|cm|m|%|V|A|mA|W|Nm|N|g|kg|ml|s|min)(?![\w]))/)) {
    let parts = [word];
    if (WIDE.test(word) || wide(word) > LINE) {       // no blanks to cut at: a script without them, or a web address
      parts = [];
      for (const s of WORDS.segment(word)) if (parts.length && !s.isWordLike) parts[parts.length - 1] += s.segment; else parts.push(s.segment);
      parts = parts.flatMap((p) => {                  // and what is still too long for a line
        const bits = [''];
        for (const { segment } of LETTERS.segment(p)) { if (wide(bits[bits.length - 1] + segment) > LINE) bits.push(''); bits[bits.length - 1] += segment; }
        return bits;
      });
    }
    parts.forEach((t, k) => out.push({ t, gap: k === parts.length - 1 ? ' ' : '', stop: /[.!?\u2026\u3002\uff01\uff1f]["'\u201d\u2019)\]]*$/.test(t) ? 2 : /[,;:)\]\u2013\u2014\u3001\uff0c\uff1a\uff1b]["'\u201d\u2019]*$/.test(t) ? 1 : 0 }));
  }
  const short = SHORT[language().split('-')[0]];
  out.forEach((w, k) => { if (w.stop === 2 && out[k + 1] && (/^\p{Ll}/u.test(out[k + 1].t) || (short && short.test((k ? out[k - 1].t + ' ' : '') + w.t)))) w.stop = 0; });      // "e.g. this": no sentence ends there
  return out;
}
/** How bad it is to go to a new line or a new cue behind a word: best where a sentence or a part of one ends, worst behind "the" or "of". */
const breakCost = (w) => (w.stop === 2 ? 0 : w.stop ? 4 : wide(w.t) < 4 ? 20 : 14);
/** A line that ends with the first short word of a sentence, "... from the other side. A", tears both sentences apart. */
const torn = (line) => /[.!?\u2026] \S{1,3}$/.test(line);
const join = (words) => words.map((w, k) => w.t + (k < words.length - 1 ? w.gap : '')).join('');

/** Words as one line or two of about the same length, or null when they do not fit. */
function linesOf(words) {
  const whole = join(words);
  if (wide(whole) <= LINE) return [whole];
  let best = null, least = Infinity;
  for (let k = 1; k < words.length; k++) {
    const lines = [join(words.slice(0, k)), join(words.slice(k))], long = Math.max(...lines.map(wide));
    if (long > LINE) continue;
    const cost = long + breakCost(words[k - 1]) * 0.7 + (torn(lines[0]) ? 20 : 0);      // a comma near the middle is a better place than the middle
    if (cost < least) { least = cost; best = lines; }
  }
  return best;
}

/** One text as cues of one or two lines: as few as can be, ending where a sentence ends, none of them a single left-over word. */
function cut(text) {
  const words = wordsOf(text), n = words.length, best = [0], from = [0], lines = [null];
  for (let end = 1; end <= n; end++) {
    best[end] = Infinity;
    for (let start = end - 1; start >= 0; start--) {
      const l = linesOf(words.slice(start, end));
      if (!l) break;
      const size = wide(l.join(' ')), cost = best[start] + 10 + (l.length > 1 && torn(l[0]) ? 14 : 0) + (end === n ? 0 : breakCost(words[end - 1])) + Math.max(0, 24 - size) / 3 + 4 * (size / (2 * LINE)) ** 2;
      if (cost < best[end]) { best[end] = cost; from[end] = start; lines[end] = l; }
    }
  }
  const out = [];
  for (let end = n; end > 0; end = from[end]) out.unshift(lines[end]);
  return out;
}

const tidy = (x) => String(x === undefined || x === null ? '' : x).replace(/[\u0000-\u001f\u007f\u00a0\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
/** What the subtitles say about a step, text by text. A new line in a text begins a new cue. turn: what the video says about turning the assembly over. */
export function textsOf(step, turn = '') {
  const notes = (Array.isArray(step.notes) ? step.notes : []).filter((n) => n && tidy(n.text)).map((n) => { const text = String(n.text); return n.kind === 'warning' ? say('Warning: {text}', { text }) : n.kind === 'tip' ? say('Tip: {text}', { text }) : n.kind === 'info' ? say('Info: {text}', { text }) : say('Note: {text}', { text }); });
  return [turn, step.title, ...[step.text, ...notes].flatMap((t) => String(t || '').split(/\r?\n/))].map(tidy).filter(Boolean);
}
/** What is said about turning the assembly over at a step of the timeline: what the video shows, unless the steps file says something else by now. */
const turnNow = (s, now) => (now && now.turn === false ? '' : now && typeof now.turn === 'string' && now.turn.trim() ? now.turn : s.turn || '');
/**
 * The texts of a step that has several panels ("panels" of the timeline), with the time of the panel on which they begin: [{ start, end, texts }].
 * What goes on in the next panel has the time of both. A note that the step did not have when the video was made comes with the last one.
 */
function byPanel(step, turn, panels) {
  const notes = Array.isArray(step.notes) ? step.notes : [], known = panels.flatMap((p) => p.notes), textAt = Math.max(0, panels.findIndex((p) => p.text)), out = [];
  panels.forEach((p, k) => {
    const mine = [...p.notes, ...(k === panels.length - 1 ? [...notes.keys()].filter((n) => !known.includes(n)) : [])].map((n) => notes[n]);
    const texts = textsOf({ title: k ? '' : step.title, text: k === textAt ? step.text : '', notes: mine }, k ? '' : turn);
    if (p.more && k) { out.at(-1).end = p.end; out.at(-1).texts.push(...texts); } else out.push({ start: p.start, end: p.end, texts });
  });
  return out;
}
/** A short sum of these texts. The timeline keeps it, to tell later whether a step says something else by now. */
export const sumOfTexts = (step) => crypto.createHash('sha1').update(textsOf(step).join('\n')).digest('hex').slice(0, 10);

// ------------------------------------------------------------------ the times
/** How long each cue is shown (ms) so that all of them fit into room. sizes: how many letters each one has; longer: how much longer than it takes to read, at most. -> { times, pace } */
function share(sizes, room, longer) {
  const at = (pace) => sizes.map((n) => Math.max(LEAST, n / pace * 1000)), sum = (l) => l.reduce((a, b) => a + b, 0), need = sum(at(PACE));
  if (need <= room) { const k = Math.min(longer, room / need); return { times: at(PACE).map((t) => Math.max(t, Math.min(MOST, t * k))), pace: PACE }; }
  if (sizes.length * LEAST >= room) return { times: sizes.map(() => LEAST), pace: Infinity };
  let slow = PACE, fast = PACE * 1000;
  for (let k = 0; k < 60; k++) { const mid = (slow + fast) / 2; if (sum(at(mid)) > room) slow = mid; else fast = mid; }
  return { times: at(fast), pace: fast };
}

/**
 * The cues of a video. tl: its timeline, as make_video.mjs writes it; doc: the steps file.
 * fast: the steps whose cues are shown faster than PACE, [{ number, pace }]; late: the numbers of the steps with more text than time;
 * lost: how many cues have no place before the end; changed: the steps that say something else now than in the video, [{ number, id, gone }].
 */
export function cuesOf(tl, doc) {
  const ms = (s) => Math.round(s * 1000), last = ms(tl.duration), steps = new Map(((doc && doc.steps) || []).map((s) => [s.id, s]));
  const spans = [], changed = [], fast = [], late = [], cues = [];
  if (tl.cover && tidy(tl.title)) spans.push({ start: tl.cover.start, end: tl.cover.end, texts: [tl.title] });
  for (const c of tl.chapters || []) {                // the card is what comes before the first step; without one there is no cue
    const first = (tl.steps || []).find((s) => s.start >= c.start);
    if (first && first.start > c.start) spans.push({ start: c.start, end: first.start, texts: [say('Chapter {n}: {title}', { n: c.number, title: String(c.title) })] });
  }
  for (const s of tl.steps || []) {
    const now = steps.get(s.id);
    if (!now || (s.texts ? s.texts !== sumOfTexts(now) : tidy(s.title) !== tidy(now.title))) changed.push({ number: s.number, id: s.id, gone: !now });
    const shown = now || { title: s.title }, turn = turnNow(s, now);
    for (const p of Array.isArray(s.panels) ? byPanel(shown, turn, s.panels) : [{ start: s.start, end: s.end, texts: textsOf(shown, turn) }]) spans.push({ ...p, number: s.number });
  }
  if (tl.end_card && tl.end_card.address) spans.push({ start: tl.end_card.start, end: tl.end_card.end, texts: [say('Build it step by step in 3D: {address}', { address: tl.end_card.address.replace(/^https:\/\//, '') })] });
  let free = 0;                                       // where the cue before ends
  for (const p of spans.sort((a, b) => a.start - b.start)) {
    const all = p.texts.map(tidy).flatMap(cut), from = Math.max(ms(p.start), free), { times, pace } = share(all.map((l) => wide(l.join(' '))), ms(p.end) - from, p.number ? SLOWER : Infinity);      // the title of a card stays as long as the card
    let t = from;
    all.forEach((lines, k) => { const end = t + times[k]; cues.push({ start: Math.round(t), end: Math.round(end), lines }); t = end; });
    free = all.length ? Math.round(t) : free;
    const before = fast.find((f) => f.number === p.number);      // of another panel of the same step
    if (p.number && pace === Infinity) { if (!late.includes(p.number)) late.push(p.number); } else if (before) before.pace = Math.max(before.pace, Math.ceil(pace)); else if (p.number && pace > PACE + 0.5) fast.push({ number: p.number, pace: Math.ceil(pace) });
  }
  const shown = cues.filter((c) => c.end <= last);
  return { cues: shown, fast, late, lost: cues.length - shown.length, changed };
}

// ------------------------------------------------------------------ the files
const two = (n) => String(n).padStart(2, '0');
const time = (ms, point) => `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${point}${String(ms % 1000).padStart(3, '0')}`;
/** SubRip knows no way to write a "<" that is not the start of a mark such as <i>. Many players leave out all from there to the next ">", so
 * that "keep <5 mm and >3 mm" becomes "keep 3 mm". A sign that only looks like it stands there instead, unless a blank follows. */
const plain = (s) => s.replace(/-->/g, '\u2192').replace(/<(?=\S)/g, '\u2039').replace(/\{(?=\\|[a-z]:)/gi, '{ ');
export const srt = (cues) => cues.map((c, k) => `${k + 1}\n${time(c.start, ',')} --> ${time(c.end, ',')}\n${c.lines.map(plain).join('\n')}\n`).join('\n');
const marked = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const vtt = (cues) => 'WEBVTT\n' + cues.map((c, k) => `\n${k + 1}\n${time(c.start, '.')} --> ${time(c.end, '.')}\n${c.lines.map(marked).join('\n')}\n`).join('');
