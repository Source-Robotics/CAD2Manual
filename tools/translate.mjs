// The translations of a manual: what is missing, a file for whoever translates it, and that file back in again. No browser
// and no packages are needed, and nothing is sent anywhere: who translates, a person or an AI, gets the file from you.
//
//   node tools/translate.mjs --data <work folder> [--lang <code>] [...]
//
// It works on lang/<code>.json beside the steps file (see player/src/lang.js): { "language": "de", "checked": false,
// "texts": { "Fit the motor": "Motor einsetzen" } }. The English text is the key. So a text that was changed has no
// translation any more, and readers see it as it is written until it gets a new one.
//
//   (nothing more)          how far the translation is, and the first texts that are missing. Without --lang: of every language
//   --export <file>         write what is missing as a file to fill in, .json or .csv (opens in Excel and Google Sheets). A text
//                           that is a small change of one that was translated before comes with both ("was")
//        --all              every text, with the translation it has
//   --import <file>         take the translations of such a file, or of a plain { "English": "Deutsch" } table. Each one is looked
//                           at first. Left out and named are those in which a number, a size, a code, a web address or a {word} of
//                           the original is missing or another one, and texts that the manual does not have
//        --force            take those too (with --export: write over a file that was exported before)
//   --checked               somebody who knows the language and the machine has read it. --not-checked takes that back, and so
//                           does every translation that is added or changed later
//   --clean                 take out the translations of texts that the manual no longer has. Without it they stay, for "was"
//   --add                   let readers choose the language: its code goes into "languages" of the steps file, nothing else changes
//
//   --steps <name>          another steps file in the work folder than steps.json
//   --json                  print the state as JSON
//
// Several at once are done in this order: --import, --clean, --checked, --add, --export. The file is written in the order of the
// manual, one text in a line, what is no longer used at the end; the one before is kept as <code>.json.bak.
// Exit code 0: done. 1: it could not be done, nothing was written (without --lang: one of the tables cannot be read). 2: some translations
// were left out, the others are in.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compared, isCode, languageFor, languageProblems, languagesOf, readerTexts, textsToTranslate } from '../player/src/lang.js';
import { writerFor } from '../player/src/names.js';
import { saveText, started, writeWhole } from '../player/serve.mjs';

const INTERFACE = fileURLToPath(new URL('../player/src/lang/', import.meta.url));
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const own = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);
/** What a person did wrong, in one sentence. */
export class Stop extends Error {}
const stop = (text) => { throw new Stop(text); };
const count = (n, one, other = one + 's') => `${n} ${n === 1 ? one : other}`;
const quoted = (text, n = 100) => { const t = text.replace(/\s+/g, ' ').trim(); return `"${t.length > n ? t.slice(0, n).trimEnd() + ' ...' : t}"`; };
const joined = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list.join(''));
const few = (list, n = 5) => (list.length > n ? `${list.slice(0, n).join(', ')} and ${list.length - n} more` : joined(list));
/** The name of a language in English, '' for a code that no language has. */
const englishName = (code) => { const n = new Intl.DisplayNames(['en'], { type: 'language' }).of(code); return n === code ? '' : n; };
const named = (code) => `${englishName(code)} (${code})`;
/** A path as somebody in this folder would type it, for a command too. */
const short = (p) => { const r = path.relative(process.cwd(), p), s = r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p; return /\s/.test(s) ? `"${s}"` : s; };
const script = (code) => new Intl.Locale(code).maximize().script;

// ------------------------------------------------------------------ files as people save them
/** The text of a file: UTF-8 with or without a mark at its start, or the UTF-16 that ">" writes in an older PowerShell. */
export function textOf(data, name) {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { return stop(`${name} is not saved as UTF-8, so its letters cannot be told for sure. In Excel save it as "CSV UTF-8", in an editor choose the encoding UTF-8`); }
}
function read(file, what) {
  let data;
  try { data = fs.readFileSync(file); } catch (e) { stop(e.code === 'ENOENT' ? `${file} does not exist` : e.code === 'EISDIR' ? `${file} is a folder, not ${what}` : `${file} cannot be read: ${e.message}`); }
  return textOf(data, file);
}
function readJson(file, what) {
  const text = read(file, what).replace(/^\s*```\w*\s*\n([\s\S]*?)\n\s*```\s*$/, '$1');      // the answer of an AI, pasted as it came
  try { return JSON.parse(text); } catch (e) { return stop(`${file} cannot be read as JSON: ${e.message}`); }
}

/** The cells of a CSV file. What stands between them is what its first line has: a comma, a semicolon (Excel in many countries) or a tab. */
export function rowsOf(given) {
  const text = given.replace(/\r\n?/g, '\n');
  const first = text.slice(0, (text + '\n').indexOf('\n')), sign = [',', ';', '\t'].map((s) => [first.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1];
  const rows = [[]];
  let cell = '', inside = false;
  const end = () => { rows[rows.length - 1].push(cell); cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inside) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else inside = false; }
    else if (c === '"' && !cell) inside = true;
    else if (c === sign) end();
    else if (c === '\n') { end(); rows.push([]); }
    else cell += c;
  }
  if (inside) stop('a quotation mark in the CSV file is never closed: save it again from the spreadsheet');
  end();
  return rows.filter((r) => r.some((x) => x.trim())).map((r) => r.map((x) => x.replace(/^'(?=[=+@-])/, '')));
}
/** A cell. A spreadsheet takes what begins with = + - or @ for a formula; the ' in front of it goes again in rowsOf. */
const cellOf = (x) => { const t = /^[=+@-]/.test(x) ? `'${x}` : x; return /[",;\t\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

// ------------------------------------------------------------------ the manual and its tables
/** The manual: its steps file as it is on the disk, and the texts that need a translation into code. */
export function openManual(work, steps = 'steps.json') {
  const folder = path.resolve(work);
  if (!fs.existsSync(folder)) stop(`there is no folder ${folder}`);
  const file = path.resolve(folder, steps);
  if (!fs.existsSync(file)) stop(`${file} does not exist. --data names the work folder of a manual, such as work/turntable`);
  const mtime = Math.round(fs.statSync(file).mtimeMs), text = read(file, 'a steps file');
  let doc;
  try { doc = JSON.parse(text); } catch (e) { stop(`${file} cannot be read as JSON: ${e.message}`); }
  if (!isObject(doc) || !Array.isArray(doc.steps)) stop(`${file} is not the steps file of a manual: it has no "steps"`);
  const parts = path.join(path.dirname(path.join(path.dirname(file), doc.model || 'model/model.glb')), 'parts.json');
  const model = readJson(parts, 'a list of parts');
  return { file, mtime, text, doc, units: Array.isArray(model.units) ? model.units : [], folder: path.join(path.dirname(file), 'lang') };
}

/** What the page itself has in a language, or null. "de-AT" speaks with the table "de", as in the page. English has none: it is what the others have on the left. */
export function wordsOfPage(code, folder = INTERFACE) {
  const there = fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : [];
  const table = (c) => { const t = readJson(path.join(folder, c + '.json'), 'the words of the page'); return isObject(t) && isObject(t.texts) ? t.texts : {}; };
  const near = languageFor([code], { own: '', all: there });
  if (near) return table(near);
  return code.split('-')[0] === 'en' ? Object.fromEntries(there.flatMap((c) => Object.keys(table(c)).map((k) => [k, k]))) : null;
}
/** The texts that need a translation, in the order they are met. table: what there is; known: what the page has in this language. */
export const textsFor = (manual, code, known = wordsOfPage(code), table = null) => textsToTranslate(manual.doc, manual.units, code, { texts: known || {} }, table);
/** All texts that may have one: a manual can have its own word for what the page says too ("bearing" in one with linear bearings only). */
const textsOf = ({ doc, units }) => readerTexts(doc, units);

/** lang/<code>.json, or an empty one: { file, there, text, doc }. */
export function openTable(manual, code) {
  const file = path.join(manual.folder, `${code}.json`);
  if (!fs.existsSync(file)) return { file, there: false, text: '', doc: { language: code, checked: false, texts: {} } };
  const doc = readJson(file, 'a table of translations');
  if (!isObject(doc) || !isObject(doc.texts)) stop(`${file} is not a table of translations: it has no "texts" of the form { "English": "translation" }`);
  if (doc.language !== undefined && doc.language !== code) stop(`${file} says that its language is ${JSON.stringify(doc.language)}, not "${code}"`);
  const odd = Object.keys(doc.texts).find((k) => typeof doc.texts[k] !== 'string');
  if (odd !== undefined) stop(`in ${file} the translation of ${quoted(odd)} is not a text`);
  return { file, there: true, text: fs.readFileSync(file, 'utf8'), doc };
}

/** The table as it is written: the texts in the order of the manual, then those it no longer has as they stood, one in a line. */
export function tableText(doc, code, texts) {
  const have = doc.texts, used = texts.map((t) => t.text).filter((t) => own(have, t) !== undefined), there = new Set(used);
  const { language, checked, texts: _, ...more } = doc;
  return JSON.stringify({ language: code, checked: checked === true, ...more, texts: Object.fromEntries([...used, ...Object.keys(have).filter((t) => !there.has(t))].map((t) => [t, have[t]])) }, null, 1) + '\n';
}

// ------------------------------------------------------------------ what helps a translator
const TOGETHER = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}';      // written without blanks between the words: each letter counts as one
const WORD = new RegExp(`[${TOGETHER}]|(?:(?![${TOGETHER}])[\\p{L}\\p{N}])+`, 'gu');
const wordsOf = (text) => text.toLowerCase().match(WORD) || [];
/** How much two texts have in common, 0 to 1: the words that stand in both. */
export function alike(a, b) {
  const x = wordsOf(a), y = wordsOf(b), left = new Map();
  for (const w of y) left.set(w, (left.get(w) || 0) + 1);
  let same = 0;
  for (const w of x) if (left.get(w)) { same++; left.set(w, left.get(w) - 1); }
  return x.length + y.length ? (2 * same) / (x.length + y.length) : 0;
}
const ALIKE = 0.6;
/** The text that this one was before it was changed, with its translation: the most similar of those that are no longer used. Or null. */
export function wasOf(text, table, unused) {
  let best = null, much = ALIKE;
  for (const t of unused) { const k = alike(text, t); if (table.texts[t].trim() && (k > much || (k === much && !best))) { best = t; much = k; } }
  return best === null ? null : { text: best, translation: table.texts[best] };
}

const PLACES = { title: 'the title', logo: 'the logo', cover: 'the cover', report: 'the link to report a problem', changes: 'the list of changes', names: 'the name of a part', sources: 'where a part comes from', cables: 'a cable' };
/** The places of a text in words: "chapter 2; step 3, 7 and 9". The numbers are those a reader sees. */
export function placesOf(where, doc) {
  const numbers = (kind, list) => where.filter((w) => w.startsWith(kind + ' ')).map((w) => (Array.isArray(list) ? list.findIndex((x) => isObject(x) && `${kind} ${x.id}` === w) + 1 : 0)).filter(Boolean);
  const chapters = numbers('chapter', doc.chapters), steps = numbers('step', doc.steps);
  return [...where.filter((w) => own(PLACES, w)).map((w) => PLACES[w]), ...(chapters.length ? [`chapter ${few(chapters)}`] : []), ...(steps.length ? [`step ${few(steps)}`] : [])].join('; ');
}

const noteFor = (code) => `Translate every "text" into ${named(code)} and write the result into its "translation". Change nothing else in this file. `
  + '"where" says where readers see the text. "was" is there when the text is a small change of an earlier one: that one with its translation, so change only what has changed. '
  + 'Keep every number, size and unit (M3×8, 5 mm), every code and every word printed on a part (ON, J6), web addresses and words in {braces} exactly as they are; only a decimal point may become a decimal comma where the language writes one. '
  + 'The texts tell somebody at a workbench how to build a machine: short, plain and friendly sentences, and the same name for the same part everywhere. Write instructions the way manuals in this language do'
  + (code.split('-')[0] === 'de' ? ', in German neutral in the infinitive ("Motor einsetzen"), without "du" and "Sie". ' : '. ')
  + 'Leave a "translation" empty when you are not sure.';

/** The file to fill in. kind: 'json' or 'csv'. */
export function exportText(list, code, kind) {
  if (kind === 'json') return JSON.stringify({ about: noteFor(code), language: code, texts: list.map(({ text, where, was, translation }) => ({ text, where, ...(was ? { was } : {}), translation })) }, null, 1) + '\n';
  const rows = [['text', `translation (${code})`, 'where', 'was', 'was translation'], ...list.map((x) => [x.text, x.translation, x.where, x.was ? x.was.text : '', x.was ? x.was.translation : ''])];
  return '\ufeff' + rows.map((r) => r.map(cellOf).join(',') + '\r\n').join('');
}

/** What a translator gives back: [{ text, translation }]. */
export function entriesOf(file, code) {
  const wrong = (c) => stop(`${file} holds translations into ${JSON.stringify(c)}, and --lang says "${code}"`);
  if (/\.csv$/i.test(file)) {
    const rows = rowsOf(read(file, 'a file with translations')), names = (r) => r.map((x) => x.trim().toLowerCase());
    const top = rows.findIndex((r) => names(r).includes('text') && names(r).some((x) => x.startsWith('translation')));
    if (top < 0) stop(`${file} has no columns "text" and "translation": leave the first line of the exported file as it is`);
    const a = names(rows[top]).indexOf('text'), b = names(rows[top]).findIndex((x) => x.startsWith('translation')), said = /\((.+)\)/.exec(rows[top][b]);
    if (said && said[1].trim() !== code) wrong(said[1].trim());
    return rows.slice(top + 1).map((r) => ({ text: r[a] || '', translation: r[b] || '' })).filter((x) => x.text.trim());
  }
  const doc = readJson(file, 'a file with translations'), texts = isObject(doc) && typeof doc.texts === 'object' ? doc.texts : doc;
  if (isObject(doc) && doc !== texts && doc.language !== undefined && doc.language !== code) wrong(doc.language);
  if (Array.isArray(texts)) {
    const odd = texts.findIndex((x) => !isObject(x) || typeof x.text !== 'string' || !['string', 'undefined'].includes(typeof (x.translation ?? undefined)));
    if (odd >= 0) stop(`in ${file} entry ${odd + 1} is not of the form { "text": "...", "translation": "..." }`);
    return texts.map((x) => ({ text: x.text, translation: x.translation ?? '' }));
  }
  if (!isObject(texts)) stop(`${file} holds no translations: it has to be an exported file or a table { "English": "translation" }`);
  const odd = Object.keys(texts).find((k) => typeof texts[k] !== 'string');
  if (odd !== undefined) stop(`in ${file} the translation of ${quoted(odd)} is not a text`);
  return Object.entries(texts).map(([text, translation]) => ({ text, translation }));
}

// ------------------------------------------------------------------ is a translation still about the same thing?
const UNIT = '(?:[nµμmcdk]?m|[mk]?g|[kcm]?N|Nm|Ncm|[mk]?V|m?A|m?Ah|[mk]?W|[kMG]?Hz|[kM]?Ω|[kM]?Pa|bar|°[CF]?|%)(?![A-Za-z0-9])';
const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>"'\u201c\u201d\u201e\u00ab\u00bb\u3001-\u303f]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w@.-])[\w-]+(?:\.[\w-]+)*\.(?:[a-z]{2,}|[A-Z]{2,5})(?![\w-])(?:\/[^\s<>"'\u201c\u201d\u201e\u00ab\u00bb\u3001-\u303f]*)?/g;
const LOUD = new Set('NOT NO DO NEVER ALWAYS ONLY ALL BOTH MUST AND OR BEFORE AFTER WARNING CAUTION DANGER NOTE IMPORTANT PCB BOM NICHT KEIN KEINE NIE IMMER NUR ALLE BEIDE UND ODER VOR NACH WARNUNG VORSICHT ACHTUNG GEFAHR HINWEIS WICHTIG'.split(' '));      // capital letters that are no code: they are translated
const SIGN = '(?<![\\w.,)°%-])(?<!\\d )(?:[+\u2212\u2013-]|± ?)(?=\\d)';      // of "-5 V" and "±0.1 mm", not the dash of "2-3 mm" or "GT2-5"
const plainText = (text) => text.normalize('NFKC').replace(/(?<![\w.,])[.,](?=\d)/g, '0$&').replace(new RegExp(`(?<=\\d)[-\u2010]?(?=${UNIT})`, 'g'), ' ');      // "5mm", "5 mm" and the "5-mm-" in front of a German word are the same, and so are all kinds of blanks; ".5" is 0.5

/** A number as the language writes it: "2,5" is 2.5 in German, "1,000" is 1000 in English. null when it is none there. */
function valueOf(number, code) {
  const p = new Intl.NumberFormat(code, { useGrouping: true }).formatToParts(1234567.5), of = (type) => (p.find((x) => x.type === type) || {}).value;
  const group = of('group'), decimal = of('decimal') === ',' ? ',' : '.';
  const s = ['.', ','].includes(group) && new RegExp(`^\\d{1,3}(?:\\${group}\\d{3})+(?:\\${decimal}\\d+)?$`).test(number) ? number.split(group).join('') : number;
  const v = Number(s.replace(decimal, '.'));
  return Number.isFinite(v) ? String(v) : null;
}

/** What has to be the same in a translation: [{ shown, keys: what it may be written as, bare: the same without its unit }]. Addresses and {words} are taken out first. */
function factsOf(text, code) {
  const out = [], add = (shown, keys, bare = keys) => out.push({ shown: shown.trim(), keys, bare });
  const number = (n) => [n, valueOf(n, code) === null ? n : `#${valueOf(n, code)}`];
  const decimals = (x) => (valueOf('1,5', code) === '1.5' ? x.replace(/(\d),(?=\d)/g, '$1.') : x);
  const rest = plainText(text).replace(ADDRESS, (a) => { const t = a.replace(/[.,;:!?)\]]+$/, ''); add(t, [t]); return ' '; }).replace(/\{\w+\}/g, (b) => { add(b, [b]); return ' '; });
  const left = rest.replace(new RegExp(`(?<![\\w.,])([A-Za-z]{0,3}\\d+(?:[.,]\\d+)?(?: ?[×xX*] ?\\d+(?:[.,]\\d+)?)+)(?: (${UNIT}))?(?!\\w)`, 'g'), (all, size, unit) => {      // M3×8, 8 x 3 mm
    const bare = [size, decimals(size)].map((x) => x.replace(/ ?[×xX*] ?/g, 'x'));
    add(all, unit ? bare.map((x) => `${x} ${unit}`) : bare, bare);
    return ' ';
  });
  for (const m of left.matchAll(new RegExp(`(?:% ?|(${SIGN}))?(\\w+(?:[.,]\\d\\w*)*)(?: (${UNIT}))?`, 'g'))) {
    const t = m[2], sign = (m[1] || '').replace(/[\u2212\u2013]/, '-').trim(), unit = m[3] || (m[0][0] === '%' ? '%' : ''), n = /^(\d+(?:[.,]\d+)*)(?:st|nd|rd|th|[xX])?$/.exec(t);      // 2nd and 4x are numbers
    if (n) { const bare = number(n[1]).map((x) => sign + x); add(unit ? `${sign}${t}${unit === '°' ? '' : ' '}${unit}` : sign + t, unit ? bare.map((x) => `${x} ${unit}`) : bare, bare); }
    else if (/[\d_]/.test(t)) { const c = t.replace(/^([A-Z]+\d+)s$/, '$1'); add(t, [c, decimals(c)]); }      // the M3s
  }
  return out;
}

/** What is not right in a translation: ['"M3×8"', ...], the numbers, sizes, codes, addresses and {words} of the original that it does not have. */
export function missingIn(text, translation, from, to) {
  const have = new Set(), its = plainText(translation), latin = script(to) === 'Latn', out = [];
  for (const f of factsOf(translation, to)) for (const k of [...f.keys, ...f.bare]) { have.add(k); have.add(k.replace(/^[+±-]/, '')); if (/^\d+[a-z]{1,4}$/.test(k)) have.add(`#${parseInt(k, 10)}`); if (/^\d+([.,]\d+){2,}$/.test(k)) for (const x of k.split(/[.,]/)) have.add(`#${+x}`); }      // 1er, 4fach; a day, 31.01.2027
  for (const m of its.matchAll(new RegExp(`(?<!\\d)(\\d{1,3}(?:[ \u2019']\\d{3})+)(?!\\d)(?: (${UNIT}))?`, 'g'))) { const n = `#${+m[1].replace(/\D/g, '')}`; have.add(n); if (m[2]) have.add(`${n} ${m[2]}`); }      // 1 000, 1 500 mm
  for (const f of factsOf(text, from)) if (![...f.keys, ...(latin ? [] : f.bare)].some((k) => have.has(k))) out.push(f.shown);      // other scripts have letters of their own for the units
  const words = plainText(text).replace(ADDRESS, ' '), has = (w, next) => new RegExp(`(?<![\\p{sc=Latin}])${w}(?!${next})`, 'u').test(its);      // "Lö" is no L: the letters with a mark count
  if (/[\p{Ll}\p{Lo}]/u.test(words)) for (const [w] of words.matchAll(/(?<![\w\p{sc=Latin}])[A-Z]{2,}(?=s?(?![\w\p{sc=Latin}]))/gu)) if (!LOUD.has(w) && !has(w, '\\p{Lu}')) out.push(w);      // ON, CAN, LEDs
  for (const [w] of words.matchAll(/(?<=[a-z] )[A-HJ-Z](?![\w\p{sc=Latin}'\u2019-])/gu)) if (!has(w, '\\p{sc=Latin}')) out.push(w);      // the pads U and W
  return [...new Set(out)].sort((a, b) => text.indexOf(a) - text.indexOf(b)).map((x) => `"${x}"`);
}

/**
 * What was changed in a translation although nothing is missing, because the right one stands there too: "4 × screws, 3 × washers" for
 * "4 × screws, 4 × washers". -> a sentence, or ''. A size or a code that the original does not have is always told, a number alone only when
 * one of the original stands there less often: a translator may write "2" for "two", and say once what was said twice.
 */
export function changedIn(text, translation, from, to) {
  const tally = (t, code) => { const m = new Map(); for (const f of factsOf(t, code)) { const k = f.bare[f.bare.length - 1].replace(/^[+±-]/, ''); m.set(k, [...(m.get(k) || []), f.shown]); } return m; };
  const a = tally(text, from), whole = translation.replace(/(?<!\d)\d{1,3}(?:[\s\u2019']\d{3})+(?!\d)/g, (n) => { const one = n.replace(/\D/g, ''); return a.has('#' + one) ? one : n; }), b = tally(whole, to), fewer = [...a].some(([k, l]) => b.has(k) && b.get(k).length < l.length);
  const other = [...b].filter(([k, [shown]]) => !a.has(k) && (fewer || !/^[\d.,]+[a-z]{0,4}$/.test(shown))).map(([, [shown]]) => `"${shown}"`);
  return other.length ? `it has ${joined(other)}, which the original does not have` : '';
}

/**
 * Look at every translation before one is taken. -> { taken: [[text, translation]], doubts: [{ text, translation, why }], strangers,
 * same: as they were, empty, equal: the same as the original, twice: with two translations in the file }. force: doubts and strangers are taken as well.
 */
export function sorted(entries, texts, table, from, to, force = false) {
  const plain = (t) => t.normalize('NFC').replace(/\s+/g, ' ').trim(), there = new Set(texts.map((t) => t.text)), close = new Map();
  for (const t of there) close.set(plain(t), close.has(plain(t)) ? null : t);      // blanks and line ends that got lost on the way do not matter
  const r = { taken: [], doubts: [], strangers: [], same: 0, empty: 0, equal: [], twice: [] }, seen = new Map();
  for (const e of entries) {
    const text = there.has(e.text) ? e.text : close.get(plain(e.text)) || e.text, translation = e.translation.replace(/\r\n?/g, '\n').trim();
    if (!translation) { r.empty++; continue; }
    if (seen.has(text)) { if (seen.get(text) !== translation) r.twice.push(text); continue; }
    seen.set(text, translation);
    if (own(table.texts, text) === translation) { r.same++; continue; }
    const missing = missingIn(text, translation, from, to), why = missing.length ? `${joined(missing)} ${missing.length > 1 ? 'are' : 'is'} missing in it` : changedIn(text, translation, from, to);
    if (!there.has(text)) { r.strangers.push(text); if (!force) continue; }
    if (why) { r.doubts.push({ text, translation, why }); if (!force) continue; }
    if (translation === text.trim()) r.equal.push(text);
    r.taken.push([text, translation]);
  }
  return r;
}

// ------------------------------------------------------------------ the list of languages in the steps file
const BEFORE = ['version', 'model', 'questions', 'answers', 'title', 'logo', 'look', 'address', 'report', 'changes', 'sources', 'language'];      // the order of the planner, so that planning again moves nothing
/** Put a language into the steps file. Only that field changes, and not when somebody saved the file since it was read. */
export function offer(manual, code) {
  const { doc, file, text, mtime } = manual, wrong = languageProblems(doc);
  if (wrong.length) stop(`the language was not put in, because in ${file} ${wrong[0]}. Put that right first`);
  const now = Array.isArray(doc.languages) ? doc.languages : [];
  if (now.includes(code)) return false;
  const keys = Object.keys(doc).filter((k) => k !== 'languages'), at = doc.languages === undefined ? keys.reduce((n, k, i) => (BEFORE.includes(k) ? i + 1 : n), 0) : Object.keys(doc).indexOf('languages');
  const changed = Object.fromEntries([...keys.slice(0, at).map((k) => [k, doc[k]]), ['languages', [...now, code]], ...keys.slice(at).map((k) => [k, doc[k]])]);
  const d = new Date(), two = (n) => String(n).padStart(2, '0');
  const r = saveText({ kind: 'steps', file, text: writerFor(text, doc)(changed), base: String(mtime), session: `tool-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}00` });      // the safety copies of edit_steps.mjs
  if (r.code !== 200) stop(r.code === 409 && r.mtime ? `somebody saved ${file} while this ran, so the language was not put in. Give the command again` : `the language was not put in: ${r.error}`);
  return true;
}

// ------------------------------------------------------------------ the command
const FLAGS = new Set(['all', 'force', 'checked', 'not-checked', 'clean', 'add', 'json', 'help']), VALUES = new Set(['data', 'steps', 'lang', 'export', 'import']);
function optionsOf(args) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i], name = a.slice(2);
    if (!a.startsWith('--')) stop(`"${a}" stands alone: a path with blanks in it needs quotation marks around it`);
    if (FLAGS.has(name)) o[name] = true;
    else if (!VALUES.has(name)) stop(`unknown option "${a}"; --help lists them`);
    else if (i + 1 >= args.length || args[i + 1].startsWith('--') || !args[i + 1].trim()) stop(`--${name} wants a value`);
    else if (args[i + 1].includes('"')) stop(`the path after --${name} ends in a backslash and a quotation mark, which Windows takes for something else: leave out the backslash`);
    else if (o[name] !== undefined) stop(`--${name} stands there twice: run it once for each`);
    else o[name] = args[++i];
  }
  return o;
}

/** The code somebody typed, or a sentence with the one that was meant. */
function codeOf(given, doc) {
  let right = '';
  try { [right] = Intl.getCanonicalLocales(given.replace(/_/g, '-')); } catch { /* it is no code at all */ }
  if (!isCode(given)) stop(`"${given}" is not the code of a language${isCode(right) && englishName(right) ? `: ${englishName(right)} is "${right}"` : ', such as "de", "fr" or "pt-BR"'}`);
  if (!englishName(given)) stop(`no language has the code "${given}". German is "de", French "fr", Spanish "es"`);
  if (given === languagesOf(doc).own) stop(`the texts of this manual are written in ${named(given)}, so there is nothing to translate${doc.language ? '' : '. When they are not, write "language" into the steps file'}`);
  return given;
}

/** The state of a language: the figures, and what goes with them. */
export function stateOf(manual, code, table = openTable(manual, code)) {
  const texts = textsFor(manual, code, undefined, table.doc), c = compared(texts, table.doc), all = textsOf(manual);
  return { code, table, texts, ...c, unused: compared(all, table.doc).unused, offered: languagesOf(manual.doc).all.includes(code) };
}
/** The same for a list of languages: one that cannot be read does not hide the others. */
const stateOr = (manual, code) => { try { return stateOf(manual, code); } catch (e) { if (!(e instanceof Stop)) throw e; return { code, problem: e.message }; } };
const figures = (s) => (s.problem ? { language: s.code, name: englishName(s.code), problem: s.problem } : { language: s.code, name: englishName(s.code), texts: s.texts.length, done: s.done, missing: s.missing.length, unused: s.unused.length, checked: s.table.doc.checked === true, offered: s.offered });
const line = (s) => (s.problem ? `${named(s.code)}: ${s.problem}.` : `${named(s.code)}: ${count(s.texts.length, 'text')}, ${s.done} translated, ${s.missing.length} missing${s.unused.length ? `, ${s.unused.length} no longer used` : ''}. ${s.table.doc.checked === true ? 'Checked' : 'Not checked'}. ${s.offered ? 'Readers can choose it.' : 'Readers cannot choose it yet (--add).'}`);

function main() {
  const o = optionsOf(process.argv.slice(2)), tell = (text = '') => { if (!o.json) console.log(text); };      // not say(): that is for what readers see
  if (o.help || process.argv.length < 3) {
    const top = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/);
    console.log(top.slice(0, top.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return o.help ? 0 : 1;
  }
  if (!o.data) stop('say which manual: --data <work folder>, for example --data work/turntable');
  const manual = openManual(o.data, o.steps), doing = ['import', 'export', 'clean', 'checked', 'not-checked', 'add', 'all', 'force'].filter((k) => o[k]);
  for (const p of languageProblems(manual.doc)) console.error(`translate: in ${manual.file} ${p}`);
  if (!o.lang) {
    if (doing.length) stop(`say which language: --${doing[0]} goes with --lang <code>, for example --lang de`);
    const files = fs.existsSync(manual.folder) ? fs.readdirSync(manual.folder).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : [], first = languagesOf(manual.doc).own;
    const all = [...new Set([...languagesOf(manual.doc).all, ...files])].filter((c) => c !== first && isCode(c) && englishName(c)).sort().map((c) => stateOr(manual, c));
    if (o.json) console.log(JSON.stringify(all.map(figures), null, 1));
    for (const s of all) tell(line(s));
    if (!all.length) tell(`This manual is in ${named(first)} only. --lang <code> --export <file> writes what there is to translate.`);
    return all.some((s) => s.problem) ? 1 : 0;
  }

  const code = codeOf(o.lang, manual.doc), from = languagesOf(manual.doc).own, table = openTable(manual, code), texts = textsOf(manual);
  if (o.checked && o['not-checked']) stop('--checked and --not-checked are the opposite of each other: give one of them');
  if (o.all && !o.export) stop('--all goes with --export');
  if (o.force && !o.export && !o.import) stop('--force goes with --import or --export');
  const kind = o.export && (/\.(json|csv)$/i.exec(o.export) || stop('--export wants the name of a file that ends in .json or .csv'))[1].toLowerCase();
  if (o.import && !/\.(json|csv)$/i.test(o.import)) stop('--import wants a file that ends in .json or .csv');
  if (o.import && o.export && path.resolve(o.import) === path.resolve(o.export)) stop('--import and --export name the same file');
  const target = o.export && path.resolve(o.export);
  if (target && !fs.existsSync(path.dirname(target))) stop(`there is no folder ${path.dirname(target)} for the exported file`);
  if (target && path.relative(manual.folder, path.dirname(target)) === '') stop(`the folder ${manual.folder} is for the tables of the manual itself: give the exported file another place`);
  if (target && fs.existsSync(target)) {
    if (!o.force) stop(`${target} is there already, and somebody may have filled it in. Take another name, or add --force to write over it`);
    try { entriesOf(target, code); } catch (e) { if (!(e instanceof Stop)) throw e; stop(`${target} is no file with translations into ${englishName(code)}, so it is not written over, with --force neither: take another name`); }
  }

  // ---- the table, changed in memory and written once
  const doc = { ...table.doc, texts: { ...table.doc.texts } };
  let left = [];
  if (o.import) {
    const r = sorted(entriesOf(path.resolve(o.import), code), texts, doc, from, code, o.force);
    const added = r.taken.filter(([t]) => !(own(doc.texts, t) || '').trim()).length;
    doc.texts = Object.fromEntries([...Object.entries(doc.texts), ...r.taken]);
    tell(`${count(r.taken.length, 'translation')} taken: ${added} new, ${r.taken.length - added} changed.${r.same ? ` ${r.same} ${r.same === 1 ? 'was' : 'were'} there already.` : ''}${r.empty ? ` ${r.empty} ${r.empty === 1 ? 'is' : 'are'} empty.` : ''}`);
    if (r.doubts.length) {
      tell(`\n${o.force ? 'Taken all the same' : 'NOT TAKEN'}, ${count(r.doubts.length, 'translation')} to look at:`);
      for (const d of r.doubts) tell(`  ${quoted(d.text, 300)}\n  ${quoted(d.translation, 300)}\n    ${d.why}`);
      if (!o.force) tell('Put them right in the file and import it again, or add --force when they are right as they are.');
    }
    if (r.strangers.length) {
      tell(`\n${o.force ? 'Kept, although the manual does not have' : 'NOT TAKEN, because the manual does not have'} ${r.strangers.length === 1 ? 'this text' : `these ${r.strangers.length} texts`}:`);
      for (const t of r.strangers.slice(0, 5)) tell(`  ${quoted(t)}`);
      if (r.strangers.length > 5) tell(`  and ${r.strangers.length - 5} more`);
    }
    if (r.twice.length) tell(`\nTwice in the file, with two translations; the first one counts: ${few(r.twice.map((t) => quoted(t, 60)), 10)}.`);
    if (r.equal.length) tell(`\nThe same as the original, which is right for some names: ${few(r.equal.map((t) => quoted(t, 60)), 10)}.`);
    if (r.taken.length && doc.checked === true && !o.checked) { doc.checked = false; tell(`\nThe translation counted as checked. It does not any more, because texts were added or changed: --checked when somebody has read them.`); }
    if (!o.force) left = [...r.doubts.map(({ text, why }) => ({ text, why })), ...r.strangers.map((text) => ({ text, why: 'the manual does not have this text' }))];
  }
  if (o.clean) {
    const { unused } = compared(texts, doc);
    for (const t of unused) delete doc.texts[t];
    tell(unused.length ? `${count(unused.length, 'translation')} taken out, because the manual no longer has the text.` : 'Nothing to take out: every translation is used.');
  }
  const some = Object.keys(doc.texts).length > 0;
  if ((o.checked || o.add) && !some) stop(`there is no translation into ${named(code)} yet (${table.file}): --export writes the file for the translator, --import takes it`);
  if (o.checked || o['not-checked']) doc.checked = !!o.checked;
  let put = false;      // the steps file before the table: when this fails, nothing was written
  if (o.add) try { put = offer(manual, code); } catch (e) { if (!(e instanceof Stop)) throw e; stop(e.message + (o.import || o.clean || o.checked || o['not-checked'] ? `. Nothing was written into ${table.file} either` : '')); }
  if (o.add) tell(put ? `Readers can choose ${englishName(code)} now: "${code}" is in "languages" of ${short(manual.file)}.` : `"${code}" is in "languages" of the steps file already.`);
  const out = tableText(doc, code, texts);
  if ((o.import || o.clean || o.checked || o['not-checked']) && (table.there || some) && out !== table.text) {
    if (table.there) fs.copyFileSync(table.file, table.file + '.bak');
    writeWhole(table.file, out);
    tell(`${short(table.file)} is written.`);
  }

  // ---- how far it is
  const s = stateOf(o.add ? openManual(o.data, o.steps) : manual, code), known = wordsOfPage(code) !== null;
  if (o.json) console.log(JSON.stringify({ ...figures(s), 'missing texts': s.missing.map((t) => t.text), ...(o.import ? { 'left out': left } : {}) }, null, 1));
  tell(`${doing.length ? '\n' : ''}${line(s)}`);
  if (s.offered && s.missing.length) tell('Readers see the missing texts as they are written in the steps file.');
  if (!known) tell(`The page has no buttons in ${englishName(code)} yet: they stay English (docs/languages.md says how to add them).`);
  if (['Arab', 'Hebr', 'Syrc', 'Thaa', 'Nkoo', 'Adlm'].includes(script(code))) tell('This language is written from right to left, and the page, the PDF and the video are not laid out for that.');
  if (target) {
    const list = (o.all ? s.texts : s.missing).map(({ text, where }) => { const has = (own(s.table.doc.texts, text) || '').trim(); return { text, where: placesOf(where, manual.doc), was: has ? null : wasOf(text, s.table.doc, s.unused), translation: has }; });
    if (!list.length) { tell('Nothing is missing, so no file was written. --all writes every text with its translation.'); return left.length ? 2 : 0; }
    fs.writeFileSync(target, exportText(list, code, kind));
    tell(`${short(target)} is written: ${count(list.length, 'text')}. When it is filled in: --lang ${code} --import ${short(target)}`);
    if (kind === 'csv') tell(`\nFor the translator:\n${noteFor(code).replace(/"translation"/g, `"translation (${code})"`)}`);
  } else if (!doing.length && s.missing.length) {
    tell('\nMissing:');
    for (const { text, where } of s.missing.slice(0, 8)) {
      const was = wasOf(text, s.table.doc, s.unused);
      tell(`  ${quoted(text)}\n      ${placesOf(where, manual.doc)}${was ? `\n      before:     ${quoted(was.text)}\n      translated: ${quoted(was.translation)}` : ''}`);
    }
    tell(`${s.missing.length > 8 ? `  and ${s.missing.length - 8} more\n` : ''}\n--export <file>.json (or .csv) writes ${s.missing.length === 1 ? 'it' : 'all of them'} into a file for the translator.`);
  }
  return left.length ? 2 : 0;
}

if (started(import.meta.url)) {
  try { process.exitCode = main(); } catch (e) {
    if (!(e instanceof Stop) && !e.code) throw e;      // a full disk or a file that is open elsewhere has a code and a sentence of its own
    console.error('translate: ' + e.message);
    process.exitCode = 1;
  }
}
