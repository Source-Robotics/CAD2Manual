// A made-up translation for the tests: every text stands in brackets and is 40 percent longer. What nobody translated has no brackets and is
// found at once, and words as long as those of most languages show where a page is too narrow.
//
//   const tools = pseudoTools(folder)         a copy of the tools and the page whose German is the made-up one; -> { tools, remove() }
//   everySituation(data, address)             what a manual can hold, put into the one of editManual (example.mjs)
//   pseudoManual(data, { checked })           the steps file in data gets "de" among its languages, and lang/de.json beside it
//   writtenInIt(data)                         the same manual the other way round: written in "de", with an English translation nobody has checked
//   outside('⟦Steep 3⟧ Motor')                'Motor': what stands in no brackets
//   wordsLeft(html)                           the words of a page that stand in no brackets: nobody has translated them
//
// It is called "de", so that numbers, dates and the division of words are German ones, as in a real translation. The tools look for their
// own words beside themselves: with a copy of them nothing is changed in player/, where other tests work at the same time.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hasWords, inLanguage, readerTexts } from '../../player/src/lang.js';
import { seriousFlags } from '../../player/src/plan.js';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

// ------------------------------------------------------------------ the made-up language
/** A word, 40 percent longer: its vowels twice, then "en" at the end. */
const longer = (w) => { let t = w.replace(/[aeiouy]/gi, '$&$&'); while (t.length < w.length * 1.4) t += 'en'; return t; };
/** The made-up translation of a text. What stands in braces is a value and stays, and so does what is no word of three letters or more. */
export const pseudo = (text) => `\u27e6${text.split(/(\{\w+\})/).map((t, k) => (k % 2 ? t : t.replace(/(?<![\p{L}\p{N}])\p{L}{3,}(?![\p{L}\p{N}])/gu, longer))).join('')}\u27e7`;
/** What is left of a text when everything in brackets is taken away. */
export function outside(text) {
  for (let t = String(text); ; text = t) { t = text.replace(/\u27e6[^\u27e6\u27e7]*\u27e7/g, ' '); if (t === text) return t.replace(/\s+/g, ' ').trim(); }
}
/** The words of a page, or of a text, that stand in no brackets: [words]. Addresses, names of files and "mm" count for nothing, nor does what a page shows of the original. */
export function wordsLeft(html) {
  const bare = html.replace(/<(script|style|title)\b[^]*?<\/\1>|<small class="original"[^]*?<\/small>|<!--[^]*?-->/g, '\n'), named = [...bare.matchAll(/ (?:alt|title|aria-label|data-head)="([^"]*)"/g)].map((m) => m[1]);
  const text = [bare.replace(/<\/?(?:a|b|br|i|small|span|sup)\b[^>]*>/g, ' ').replace(/<[^>]*>/g, '\n'), ...named].join('\n').replace(/&(?:nbsp|amp|lt|gt|quot|#\d+);/g, ' ').replace(/(?:https?:\/\/)?\b[\w-]+(?:\.[\w-]+)*\.(?:com|org)\b[^\s\u27e6\u27e7]*|[\w/.-]+\.json\b|\bmm\b/g, ' ');
  return [...new Set(outside(text.replace(/\s*\n\s*/g, ' \u2016 ')).split('\u2016').map((t) => t.trim()).filter(hasWords))];
}
const table = (texts) => ({ language: 'de', texts: Object.fromEntries(texts.map((t) => [t, pseudo(t)])) });
const save = (file, x) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(x, null, 1) + '\n'); };

/** A copy of tools/ and player/ in folder (it must not be there yet), with the packages of this one. */
export function pseudoTools(folder) {
  const links = [];
  for (const [dir, what] of [['tools', /^print$|\.(mjs|json)$/], ['player', /^(build\.mjs|serve\.mjs|package\.json|src)$/]]) {
    for (const f of fs.readdirSync(path.join(project, dir))) if (what.test(f)) fs.cpSync(path.join(project, dir, f), path.join(folder, dir, f), { recursive: true });
    links.push(path.join(folder, dir, 'node_modules'));
    fs.symlinkSync(path.join(project, dir, 'node_modules'), links.at(-1), 'junction');
  }
  const own = path.join(folder, 'player', 'src', 'lang', 'de.json');
  save(own, table(Object.keys(load(own).texts)));
  /** The links go first, each by itself: what they lead to has to stay. */
  const remove = () => { for (const l of links) if (fs.existsSync(l)) fs.unlinkSync(l); fs.rmSync(folder, { recursive: true, force: true }); };
  const built = spawnSync(process.execPath, [path.join(folder, 'player', 'build.mjs')], { encoding: 'utf8', windowsHide: true });
  if (built.status !== 0) { remove(); throw new Error('the copy of the page could not be built: ' + built.stderr.slice(-600)); }
  return { tools: path.join(folder, 'tools'), remove };
}

// ------------------------------------------------------------------ the manual
/**
 * Put into the manual in folder data (one of editManual) what a reader can meet besides: an address and a date, an approved step, notes of every
 * kind, a link, a picture of the owner's, the four open doubts, two parts under one name, a cable with its name in the picture, and a screw
 * that is taken out again. -> the steps file as it is now
 */
export function everySituation(data, address) {
  const at = path.join(data, 'steps.json'), doc = load(at), step = (id) => doc.steps.find((s) => s.id === id), { units } = load(path.join(data, 'model', 'parts.json'));
  const board = step('turntable-060'), lone = step('turntable-080').parts[0], on = board.parts[0].units[0], [x, y, z] = units.find((u) => u.id === on).centre;
  Object.assign(doc, { title: 'Turntable', address, changes: [{ date: '2026-12-31', text: 'First edition.' }, { date: '2027-01-01', text: 'The motor goes in before the belt.' }] });
  doc.cables = [{ id: 'supply', name: 'Supply cable', label: 'supply plug', d: 3, colour: '#b02020', on, points: [[x, y, z], [x, y, z + 30], [x + 40, y, z + 30]] }];
  Object.assign(board, {
    text: 'It sits on the inserts, with the plugs to the outside.', links: [{ url: 'https://example.com/a', text: 'How to do it' }], pictures: [{ file: 'pictures/board.png', text: 'The board from above.' }], flags: ['CANNOT REACH: the key does not get to the screw.'],
    notes: [{ kind: 'warning', text: 'Keep your fingers away from the edge.' }, { kind: 'tip', text: 'Cool it first.' }, { kind: 'info', text: 'Both sides are equal.' }],
  });
  step('turntable-070').flags.push('BLOCKED: the bracket is in the way.', 'CLOSED IN: nothing can leave any more.', 'NOT HELD: the board lies loose.');
  step('turntable-090').cables = ['supply'];
  step('motor-unit-040').status = 'approved';
  for (const n of Object.values(doc.names)) if (/^(Bearing block|Motor bracket)$/.test(n.name)) n.name = 'Printed part';
  doc.steps.push({ ...step('turntable-head-mount-040'), id: 'the-screw-again', title: 'Take one screw out again', text: 'It held the board until now.', parts: [{ ...lone, out: true }] });
  fs.mkdirSync(path.join(data, 'pictures'), { recursive: true });
  fs.copyFileSync(path.join(project, 'player', 'src', 'icon-512.png'), path.join(data, 'pictures', 'board.png'));      // any picture will do
  save(at, doc);
  return doc;
}
/** Translate the manual in data: all texts a reader sees, and what its open doubts say. without: texts that are left out. */
export function pseudoManual(data, { checked = false, without = [] } = {}) {
  const at = path.join(data, 'steps.json'), doc = load(at), texts = readerTexts(doc, load(path.join(data, 'model', 'parts.json')).units).map((t) => t.text);
  for (const s of doc.steps) for (const d of seriousFlags(s)) if (!texts.includes(d.text)) texts.push(d.text);
  save(at, { ...doc, languages: ['de'] });
  save(path.join(data, 'lang', 'de.json'), { ...table(texts.filter((t) => !without.includes(t))), checked });
}
/** The manual in data as somebody has it who wrote it in the made-up language, its names of parts too; lang/en.json brings it back into English. */
export function writtenInIt(data) {
  const at = path.join(data, 'steps.json'), doc = load(at), texts = readerTexts(doc).map((t) => t.text);
  save(at, { ...inLanguage(doc, table(texts)), language: 'de', languages: ['en'] });
  save(path.join(data, 'lang', 'en.json'), { language: 'en', checked: false, texts: Object.fromEntries(texts.map((t) => [pseudo(t), t])) });
}
