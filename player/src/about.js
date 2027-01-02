// What the maker of a manual says about it beside the steps: its web address, where a reader tells of a problem, what was
// changed and when, and where a part comes from. Four fields of the steps file, all of them only there when somebody wrote
// them: address, report, changes, sources. The page, the PDF and the video read them here, so they all mean the same.
import { linksOf } from './plan.js';

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const line = (x) => (typeof x === 'string' ? x.trim() : '');
const listOf = (x) => (Array.isArray(x) ? x : []);
/** The ids of the steps, in their order. */
const idsOf = (doc) => listOf(doc && doc.steps).filter(isObject).map((s) => s.id);
/** A text as a part of an address. Half a letter (an emoji that was cut through) would stop encodeURIComponent, and the page with it. */
const coded = (x) => encodeURIComponent(String(x == null ? '' : x).replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, (c) => (c.length === 2 ? c : '\ufffd')));

/** The web address of the manual ("address"), with a step: the link that opens there, with the code of a language: in that one. '' when the manual names none. */
export function addressOf(doc, step = '', lang = '') {
  const a = line(doc && doc.address);
  if (!/^https?:\/\/[^\s/"<>\\?#]+(\/[^\s"<>\\?#]*)?$/.test(a)) return '';
  const whole = (/\/$|\.html?$/i.test(a) ? a : a + '/') + (lang ? `?lang=${coded(lang)}` : '');
  return step ? `${whole}#step=${coded(step)}` : whole;
}

/** Where a reader tells of a problem ("report"): { url, text, chat: { url, text } or null }, or null when the manual says nothing. */
export function reportOf(doc) {
  const r = doc && doc.report;
  if (!isObject(r)) return null;
  const sure = (url) => linksOf({ links: [{ url: line(url).replace(/\{(title|body)\}/g, 'x') }] }).length > 0;
  const chat = isObject(r.chat) ? linksOf({ links: [r.chat] })[0] : null;
  if (!sure(r.url) && !chat) return null;
  return { url: sure(r.url) ? line(r.url) : '', text: line(r.text), chat: chat ? { url: chat.url, text: line(r.chat.text) } : null };
}

/** The address behind "report a problem", with the title and the text filled in where the web page takes them: {title} and
 * {body} in the address, or a new issue on GitHub, which takes both (also behind a "?labels=manual" of its own). Any other
 * address is opened as it is. */
export function reportAddress(url, title, body) {
  const t = coded(title), b = coded(body);
  if (/\{(title|body)\}/.test(url)) return url.replace(/\{title\}/g, () => t).replace(/\{body\}/g, () => b);
  const issue = /^(https:\/\/github\.com\/[^/?#]+\/[^/?#]+\/issues\/new)\/?(?:\?([^#]*))?$/.exec(url);
  return issue ? `${issue[1]}?${issue[2] ? issue[2] + '&' : ''}title=${t}&body=${b}` : url;
}

/** What was changed ("changes"), the newest first: [{ date: 'YYYY-MM-DD', text, steps: [ids that are in the manual] }]. */
export function changesOf(doc) {
  const there = new Set(idsOf(doc));
  const real = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().startsWith(d);
  return listOf(doc && doc.changes)
    .filter((c) => isObject(c) && real(line(c.date)) && line(c.text))
    .map((c) => ({ date: line(c.date), text: line(c.text), steps: [...new Set(listOf(c.steps))].filter((id) => there.has(id)) }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));      // of one day: as they are written
}

/** The day of the newest change, 'YYYY-MM-DD': the date of the manual. '' when it names no changes. */
export const dateOfManual = (doc) => (changesOf(doc)[0] || { date: '' }).date;

/** Where a part comes from ("sources": CAD file name -> [{ url, text }]): the row of a parts list, a file to print, a shop. */
export function sourcesOf(doc, file) {
  const all = doc && doc.sources;
  return isObject(all) && Object.prototype.hasOwnProperty.call(all, file) ? linksOf({ links: all[file] }) : [];
}

/** The names parts can have in "sources": those of the model (files: their CAD file names), and the cables, which only the steps file knows. */
const namesIn = (doc, files) => new Set([...files, ...listOf(doc.cables).filter(isObject).map((c) => String(c.name || c.id))]);

/** What is wrong with the four fields, one sentence each, for the tools and the console. files: the CAD file names of the model, where they are known. */
export function aboutProblems(doc, files = null) {
  const out = [];
  if (!doc) return out;
  if (doc.address !== undefined && !addressOf(doc)) out.push('"address" is not the web address of a page (https://..., without ? and #): it is not used');
  if (doc.report !== undefined) {
    const r = reportOf(doc);
    if (!r) out.push('"report" needs a "url" that starts with https://: it is not used');
    else if (isObject(doc.report) && doc.report.url !== undefined && !r.url) out.push('the "url" of "report" is no web address: it is not used');
    else if (isObject(doc.report) && doc.report.chat !== undefined && !r.chat) out.push('the "chat" of "report" needs a "url" that starts with https://: it is not used');
  }
  if (doc.changes !== undefined) {
    const n = Array.isArray(doc.changes) ? doc.changes.length : 0, good = changesOf(doc);
    if (!Array.isArray(doc.changes) || good.length < n) out.push(`"changes" is a list of { "date": "YYYY-MM-DD", "text": "..." }: ${Array.isArray(doc.changes) ? `${n - good.length} of ${n} are` : 'it is'} not used`);
    const ids = new Set(idsOf(doc));
    const lost = [...new Set(listOf(doc.changes).flatMap((c) => (isObject(c) ? listOf(c.steps) : [])).filter((id) => !ids.has(id)))];
    if (lost.length) out.push(`"changes" names steps the manual does not have: ${lost.slice(0, 5).join(', ')}`);
  }
  if (doc.sources !== undefined) {
    if (!isObject(doc.sources)) out.push('"sources" is a table: CAD file name -> [{ "url", "text" }]: it is not used');
    else for (const [file, list] of Object.entries(doc.sources)) if (!Array.isArray(list) || sourcesOf(doc, file).length < list.length) out.push(`"sources" of ${file}: each needs a "url" that starts with https://`);
    const names = files && isObject(doc.sources) ? namesIn(doc, files) : null, lost = names ? Object.keys(doc.sources).filter((f) => !names.has(f)) : [];
    if (lost.length) out.push(`"sources" names parts the model does not have: ${lost.slice(0, 5).join(', ')}`);
  }
  return out;
}

/** The four fields as they go into the edition for readers: only what can be used, nothing for a step or a part that is not there.
 * files: the CAD file names of the model. */
export function readerAbout(doc, files = null) {
  if (!isObject(doc)) return {};
  const out = {}, r = reportOf(doc), ch = changesOf(doc), names = files && namesIn(doc, files);
  if (addressOf(doc)) out.address = addressOf(doc);
  if (r) out.report = { ...(r.url ? { url: r.url } : {}), ...(r.text ? { text: r.text } : {}), ...(r.chat ? { chat: { url: r.chat.url, ...(r.chat.text ? { text: r.chat.text } : {}) } } : {}) };
  if (ch.length) out.changes = ch.map((c) => ({ date: c.date, text: c.text, ...(c.steps.length ? { steps: c.steps } : {}) }));
  const src = Object.fromEntries(Object.keys(isObject(doc.sources) ? doc.sources : {}).filter((f) => !names || names.has(f)).map((f) => [f, sourcesOf(doc, f).map((x) => ({ url: x.url, text: x.text }))]).filter(([, l]) => l.length));
  if (Object.keys(src).length) out.sources = src;
  return out;
}
