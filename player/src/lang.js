// The languages of a manual. Everything a reader sees is written in the code and in the steps file in one language, and that text is
// itself the key under which its translation is looked up. So a text that was changed has no translation any more and is shown as it
// was written, never with the translation of what it said before.
//
// There are two tables for a language:
//   the interface   player/src/lang/<code>.json, made once for everybody: { "language": "de", "texts": { "Next": "Weiter",
//                   "{n} steps": { "one": "{n} Schritt", "other": "{n} Schritte" } } }. English needs none: it is in the code
//   the manual      lang/<code>.json beside the steps file: { "language": "de", "checked": false, "texts": { "Fit the motor": "Motor
//                   einsetzen" } }, made with tools/translate.mjs. checked: somebody who knows the language and the machine has read it
//
// In the steps file "language" is the language its texts are written in (en when nothing is said), and "languages" lists the codes of
// the translations that readers can choose.
//
//   speak(code, interface, manual)     from now on everything below is in this language; speak() is English again
//   say('Step {n} of {all}', { n, all })                a text of the interface
//   many(n, '{n} step', '{n} steps', { ... })           one that counts. The translation has as many forms as its language needs
//   word(text)                         a text that is worked out and not written in the steps file ("screw"): the table of the manual counts first
//   named(text)                        a name that somebody gave, or the CAD: as word(), but a part called "Stop" is not the button "Stop"
//   inLanguage(doc, table)             the steps file with its texts translated. Nothing else is changed
//   readerTexts(doc, units)            all texts of a manual that a reader sees, each once, with the places it stands at
//   key('Part')                        a text that stands in a list and is said later: it only marks it, for the test that looks for texts without a translation
//   speaking(code, ui, manual, run)    for a moment in another language: the report of a problem goes to the maker in the one of the manual
//   countWords(text)                   how many words there are to read, also in a language that writes them without blanks
// The page, the PDF, the video and the clips all go this way, so they all say the same. The review stays in the language of the steps file.
import { KINDS, kindName, partName, toolName } from './names.js';

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const listOf = (x) => (Array.isArray(x) ? x : []);
const own = (table, key) => (isObject(table) && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);
const textIn = (table, key) => { const t = own(table, key); return typeof t === 'string' && t.trim() ? t : ''; };

// ------------------------------------------------------------------ the language that is spoken now
let now = { code: 'en', say: {}, manual: {} };
/** Is this the code of a language: "de", "pt-BR", "zh-Hant"? */
export const isCode = (code) => { try { return typeof code === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(code) && Intl.getCanonicalLocales(code)[0] === code; } catch { return false; } };
/** Speak a language. ui, manual: the two tables as they are in their files, or null. */
export function speak(code = 'en', ui = null, manual = null) { now = { code: isCode(code) ? code : 'en', say: (ui && ui.texts) || {}, manual: (manual && manual.texts) || {} }; }
export const language = () => now.code;
/** For Intl: English is the one of this project, with the day before the month. */
const locale = () => (now.code === 'en' ? 'en-GB' : now.code);

const filled = (text, values) => (values ? text.replace(/\{(\w+)\}/g, (all, k) => { const v = own(values, k); return v === undefined ? all : typeof v === 'number' ? number(v) : String(v); }) : text);
export function say(text, values = null) {
  return filled(textIn(now.say, text) || textIn(own(now.say, text), 'other') || text, values);
}
export function many(n, one, other, values = null) {
  const t = own(now.say, other), v = { n, ...values };
  return filled((isObject(t) && textIn(t, new Intl.PluralRules(now.code).select(n))) || textIn(t, 'other') || textIn(now.say, other) || (n === 1 ? one : other), v);      // a form that is still empty in the file is none
}
export const word = (text) => textIn(now.manual, text) || say(text);
/** What a part, a cable or a tool is called. Of the interface it takes only what the page calls a kind of part ("screw"): without a translation the name stays as it is, and is not the word of a button that reads the same. */
export const named = (text) => textIn(now.manual, text) || (KINDS.includes(text) ? say(text) : text);
/** A text that is said later, out of a list. It does nothing (tools/test_lang.mjs finds the text by it). A function, not a constant: names.js needs it before this file has run. */
export function key(text) { return text; }
/** Say something in another language than the one that is spoken now. -> what run gives */
export function speaking(code, ui, manual, run) {
  const was = now;
  speak(code, ui, manual);
  try { return run(); } finally { now = was; }
}
/** Does this letter belong to a script that puts no blanks between its words (Chinese, Japanese, Thai and its neighbours)? */
export const unspaced = (letter) => /^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u.test(letter);
/** How many words a text has, for the time it takes to read it. In those scripts two letters count as one word. */
export function countWords(text) {
  const signs = [...String(text == null ? '' : text)], n = signs.filter(unspaced).length;
  return (signs.map((c) => (n && (unspaced(c) || /[\u3000-\u303f\uff00-\uffef]/.test(c)) ? ' ' : c)).join('').match(/\S+/g) || []).length + Math.ceil(n / 2);      // their stops and commas are no words
}
/** A number as it is written in the language: 2.5 is "2,5" in German. */
export const number = (n) => new Intl.NumberFormat(locale(), { useGrouping: false, maximumFractionDigits: 3 }).format(n);
/** A number with so many places after the point, also when they are noughts: "2.0", in German "2,0". */
export const decimals = (n, places) => new Intl.NumberFormat(locale(), { useGrouping: false, minimumFractionDigits: places, maximumFractionDigits: places }).format(n);
/** A day, 'YYYY-MM-DD', in words: "1 January 2027". */
export const day = (date) => new Intl.DateTimeFormat(locale(), { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
/** What a language calls itself: "Deutsch". */
export function nameOf(code) {
  try { const n = new Intl.DisplayNames([code], { type: 'language' }).of(code); return n ? n.charAt(0).toLocaleUpperCase(code) + n.slice(1) : code; } catch { return code; }
}
/** What a language is called in the one that is spoken: "Englisch". */
export function nameHere(code) { try { return new Intl.DisplayNames([locale()], { type: 'language' }).of(code) || code; } catch { return code; } }

// ------------------------------------------------------------------ what the steps file says about its languages
/** { own: the language of its texts, all: that one and the others readers can choose, each once }. */
export function languagesOf(doc) {
  const first = doc && isCode(doc.language) ? doc.language : 'en';
  return { own: first, all: [...new Set([first, ...listOf(doc && doc.languages).filter(isCode)])] };
}
/** What is wrong with the two fields, one sentence each, for the tools and the console. */
export function languageProblems(doc) {
  const out = [];
  if (!doc) return out;
  if (doc.language !== undefined && !isCode(doc.language)) out.push('"language" is not the code of a language, such as "en" or "de": English is taken');
  const bad = Array.isArray(doc.languages) ? doc.languages.filter((c) => !isCode(c)) : [];
  if (doc.languages !== undefined && !Array.isArray(doc.languages)) out.push('"languages" is a list of codes, such as ["de", "fr"]: it is not used');
  else if (bad.length) out.push(`"languages" has ${bad.slice(0, 3).map((c) => JSON.stringify(c)).join(', ')}, which is not the code of a language: not used`);
  return out;
}
/** Which of these languages a reader gets who has chosen none: the first one that the browser asks for and that is there, in this or another form of it ("de-AT" takes "de"; "zh-TW" takes "zh-Hant" before "zh-Hans", which has other letters), else the one of the manual. */
export function languageFor(asked, { own: first, all }) {
  const short = (c) => c.split('-')[0].toLowerCase(), letters = (c) => { try { const l = new Intl.Locale(c).maximize(); return `${l.language} ${l.script}`; } catch { return ''; } };
  for (const a of listOf(asked).map(String)) { const like = letters(a), hit = all.find((c) => c.toLowerCase() === a.toLowerCase()) || (like && all.find((c) => letters(c) === like)) || all.find((c) => short(c) === short(a)); if (hit) return hit; }
  return first;
}

// ------------------------------------------------------------------ the texts of a manual
/** The steps file again, with every text a reader sees put through f(text, where). Only what has to change is copied. */
function eachText(doc, f) {
  const one = (x, key, where) => (isObject(x) && typeof x[key] === 'string' && x[key].trim() ? { ...x, [key]: f(x[key], where) } : x);
  const list = (x, key, fn) => (isObject(x) && Array.isArray(x[key]) ? { ...x, [key]: x[key].map(fn) } : x);
  const line = (where) => (t) => (typeof t === 'string' && t.trim() ? f(t, where) : t);
  const all = (x, keys, where) => keys.reduce((o, k) => one(o, k, where), x);
  let d = one(doc, 'title', 'title');
  if (isObject(d.logo)) d = { ...d, logo: one(d.logo, 'text', 'logo') };
  if (isObject(d.cover)) d = { ...d, cover: list(list(one(d.cover, 'note', 'cover'), 'tips', line('cover')), 'links', (l) => one(l, 'text', 'cover')) };
  if (isObject(d.report)) d = { ...d, report: { ...one(d.report, 'text', 'report'), ...(isObject(d.report.chat) ? { chat: one(d.report.chat, 'text', 'report') } : {}) } };
  d = list(d, 'changes', (c) => one(c, 'text', 'changes'));
  if (isObject(d.names)) d = { ...d, names: Object.fromEntries(Object.entries(d.names).map(([file, n]) => [file, all(n, ['name', 'kind'], 'names')])) };
  if (isObject(d.sources)) d = { ...d, sources: Object.fromEntries(Object.entries(d.sources).map(([file, l]) => [file, Array.isArray(l) ? l.map((x) => one(x, 'text', 'sources')) : l])) };
  d = list(d, 'chapters', (c) => (isObject(c) ? all(c, ['title', 'result', 'optional'], `chapter ${c.id}`) : c));
  d = list(d, 'cables', (c) => all(c, ['name', 'label'], 'cables'));
  return list(d, 'steps', (s) => {
    if (!isObject(s)) return s;
    const at = `step ${s.id}`, inner = (x) => one(x, 'text', at);
    return list(list(list(all(s, ['title', 'text', 'turn'], at), 'notes', inner), 'pictures', inner), 'links', inner);      // the tools are worked out when they are shown (names.js)
  });
}

/** The steps file in another language. table: the file of the manual for it, or null. What it does not have stays as it is written. */
export function inLanguage(doc, table) {
  const texts = (table && table.texts) || {};
  const out = eachText(doc, (t) => textIn(texts, t) || t);
  // a cable has no CAD file: where it comes from is written under its name (see about.js)
  if (isObject(doc.sources)) for (const [k, c] of listOf(doc.cables).entries()) if (isObject(c) && c.name !== out.cables[k].name && out.sources[c.name] && !out.sources[out.cables[k].name]) out.sources[out.cables[k].name] = out.sources[c.name];
  return out;
}

/** Does a text have words to translate, or only sizes and codes ("M3×8", "608ZZ", "CAN", "20 mm")? Two letters are a word; in a script without small and capital letters one is ("轴", shaft). */
export const hasWords = (text) => /\p{L}{2}|\p{Lo}/u.test(String(text).replace(/\b[A-Z0-9][A-Z0-9.×x/+-]*\b/g, ' ').replace(/(?<=\d ?)(mm|cm|m|kg|g|Nm|V|A|mA|W|s|min)\b/g, ' '));

/**
 * Every text of a manual that a reader sees and that has words, each once, in the order they are met: [{ text, where: [places] }].
 * units: those of parts.json, for the names and kinds that are worked out from the CAD. Ask for them before another language is spoken.
 */
export function readerTexts(doc, units = []) {
  const found = new Map();
  const add = (text, where) => { if (!hasWords(text)) return text; if (!found.has(text)) found.set(text, new Set()); found.get(text).add(where); return text; };
  eachText(doc, add);
  for (const s of listOf(doc.steps)) for (const t of listOf(s && s.tools)) if (!/^(hex|ph)-?\d/i.test(t)) add(toolName(t), `step ${s.id}`);
  for (const u of listOf(units)) {
    const given = isObject(doc.names) && isObject(doc.names[u.file]) ? doc.names[u.file] : {};
    if (!given.name) add(partName(u.file), 'names');
    if (given.kind === undefined) add(kindName(u.kind), 'names');
  }
  return [...found].map(([text, where]) => ({ text, where: [...where] }));
}

/**
 * Those of them that a translation into this language needs, for the tools that count: without what is right already when the table of
 * the manual does not have it. That is a kind of part the page has a word for ("screw"; ui: its table), an address, and in English a name
 * that is worked out from the CAD and not written in the steps file. What the table has all the same counts.
 */
export function textsToTranslate(doc, units, code, ui = null, table = null) {
  const written = new Set(), english = code.split('-')[0] === 'en', have = (table && table.texts) || {};
  const walk = (x) => { if (typeof x === 'string') written.add(x); else if (x && typeof x === 'object') Object.values(x).forEach(walk); };
  walk(doc);
  const kind = (t) => KINDS.includes(t.text) && t.where.every((w) => w === 'names') && (english || !!textIn(ui && ui.texts, t.text));
  return readerTexts(doc, units).filter((t) => textIn(have, t.text) || !(kind(t) || (english && !written.has(t.text)) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t.text)));
}

/** What a table of a manual is worth for these texts: { missing: [{ text, where }], unused: [texts it has that the manual no longer says], done }. */
export function compared(texts, table) {
  const have = (table && table.texts) || {}, there = new Set(texts.map((t) => t.text)), missing = texts.filter((t) => !textIn(have, t.text));
  return { missing, unused: Object.keys(have).filter((t) => !there.has(t)), done: texts.length - missing.length };
}
