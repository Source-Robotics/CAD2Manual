// The language a tool prints a manual in (--lang): make_pdf.mjs, make_video.mjs, make_clips.mjs and capture.mjs all ask here.
//
//   const spoken = manualIn(doc, stepsPath, 'de')
//     -> { code, own, plain, doc: the steps file in that language, unchecked, query, suffix, lang, written, notes }
//
// From then on say(), many(), names.js and plan.js speak it (player/src/lang.js). What a tool finds by the words of the steps file, such as a
// spacer by its name, it has to look up before. Without a code it is the language the manual is written in. What goes wrong is thrown as one
// sentence; a text without a translation is no mistake: it stays as it is written, and notes counts them in one line for the console. Days and
// numbers go with the sentences they stand in, as on the page: without a table for the tools those are English.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compared, inLanguage, isCode, language, languageFor, languageProblems, languagesOf, say, speak, textsToTranslate } from '../player/src/lang.js';
import { seriousFlags } from '../player/src/plan.js';

const player = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'player');

/** A table of texts, { language, texts, ... }; null when the file is not there. */
function tableOf(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`cannot read ${file}: ${e.message}`); }
  let t;
  try { t = JSON.parse(text.replace(/^\ufeff/, '')); } catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
  if (!t || typeof t.texts !== 'object' || !t.texts || Array.isArray(t.texts)) throw new Error(`${file} has no "texts"`);
  return t;
}
/** What a tool and the page say themselves in a language: "de-AT" takes "de" when it has no table of its own. */
function interfaceOf(code) {
  let there = [];
  try { there = fs.readdirSync(path.join(player, 'src', 'lang')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch { /* none at all */ }
  const near = languageFor([code], { own: '', all: there });
  return near ? tableOf(path.join(player, 'src', 'lang', near + '.json')) : null;
}
/** Only the words of the tools and the page, without a manual. */
export function speakCode(code = 'en') { const words = code === 'en' ? null : interfaceOf(code); speak(words ? code : 'en', words); }
/** The units of the model, for the names that come from the CAD; none when they cannot be read: the tool that needs the model says so itself. */
function unitsOf(doc, stepsPath) { try { return JSON.parse(fs.readFileSync(path.resolve(path.dirname(stepsPath), path.dirname(doc.model || 'model/model.glb'), 'parts.json'), 'utf8')).units; } catch { return []; } }

/** What the open doubts of the steps nobody has approved say: a tool prints it too, and readerTexts does not list it. */
const doubtsOf = (doc) => (Array.isArray(doc.steps) ? doc.steps : []).filter((s) => s && s.status !== 'approved').flatMap((s) => seriousFlags(s).map((d) => d.text)).filter(Boolean);
/** The sentence for the console about the texts that have no translation; none when all have one. */
function missingIn(doc, units, code, words, table) {
  const list = [...new Map([...textsToTranslate(doc, units, code, words, table), ...doubtsOf(doc).map((text) => ({ text }))].map((t) => [t.text, t])).values()];
  const { missing } = compared(list, table), few = missing.slice(0, 3).map((m) => JSON.stringify(m.text.length > 50 ? m.text.slice(0, 50) + '...' : m.text));
  return missing.length ? [`language ${code}: ${missing.length} of ${list.length} texts of the manual have no translation and stay as they are written: ${few.join(', ')}${missing.length > few.length ? ', ...' : ''}`] : [];
}

/**
 * The manual in the language with this code; '': the one it is written in.
 * own: whether that is the one it is written in; plain: it is written in English and not translated: the layouts are measured for that;
 * unchecked: the translation was not read by somebody who knows the machine;
 * query: what the address of the page gets for it, suffix: what the names of the files get, lang: what a link to the manual on the web gets
 * (the third argument of addressOf); each is '' in the language of the manual; written(text): what a text of this language was before it was
 * translated; notes: sentences for the console.
 */
export function manualIn(doc, stepsPath, asked = '', units = null) {
  const { own, all } = languagesOf(doc), code = asked || own, name = path.basename(stepsPath), notes = languageProblems(doc).map((p) => 'steps file: ' + p);
  if (!isCode(code)) throw new Error(`--lang: "${asked}" is not the code of a language, such as "de"`);
  if (!all.includes(code)) throw new Error(`--lang: this manual is not there in "${code}", only in ${all.map((c) => `"${c}"`).join(', ')}: "languages" in ${name} lists the translations`);
  const file = path.join(path.dirname(stepsPath), 'lang', code + '.json'), table = code === own ? null : tableOf(file);
  if (code !== own && !table) throw new Error(`--lang: there is no translation ${file}`);
  const words = code === 'en' ? null : interfaceOf(code);
  if (code !== 'en' && !words) notes.push(`there is no player/src/lang/${code}.json: what is not a text of the manual stays English`);
  if (table) {
    speak();                                             // the names that come from the CAD are listed in English
    notes.push(...missingIn(doc, units || unitsOf(doc, stepsPath), code, words, table));
  }
  speak(words ? code : 'en', words, table);
  const before = (t, text) => (t ? Object.keys(t.texts).find((k) => t.texts[k] === text) : undefined);
  return { code, own: code === own, plain: code === own && code === 'en', written: (text) => before(table, text) ?? before(words, text) ?? text, doc: table ? inLanguage(doc, table) : doc, unchecked: !!table && table.checked !== true, original: own, query: table ? '&lang=' + code : '', suffix: table ? '-' + code : '', lang: table ? code : '', notes };
}

/** What the cover of a translation that nobody has checked says: { label, text }; null for any other manual. Nothing takes it away, also not --final. */
export function uncheckedWords(spoken) {
  if (!spoken.unchecked) return null;
  let of = spoken.original;
  try { of = new Intl.DisplayNames([language()], { type: 'language' }).of(of) || of; } catch { /* the code says it too */ }
  return { label: say('Translation, not checked'), text: say('Nobody has checked this translation yet, and a computer may have made it. If something looks wrong, the original in {language} counts.', { language: of }) };
}
