// Where a manual that a reader keeps on the device lies in the browser. The page puts it there and takes it away (offline.js), the
// worker hands it out when there is no internet (sw.js). Both read this file, so that they always mean the same.
//
// It is the browser's store for files (Cache storage), under names that begin with the folder of the manual. Two manuals of one web
// site have two folders, so neither ever touches what belongs to the other:
//   "manual /turntable/ state"      small notes: which copy counts ("state"), and which copy an open window reads ("page-<its id>")
//   "manual /turntable/ copy ..."   all files of the manual, of one and the same version
// A copy counts from the moment the state names it, and it is named only when it is whole. One that was broken off has a name that
// nobody knows: it is never read, and thrown away at the next visit.

/** The folder of the manual that a page belongs to, as an address: everything of the manual lies under it. */
export const folderOf = (href) => new URL('./', href).href;
const first = (folder) => `manual ${new URL(folder).pathname} `;
export const notesOf = (folder) => first(folder) + 'state';
export const newCopy = (folder) => `${first(folder)}copy ${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
export const isCopy = (folder, name) => name.startsWith(first(folder) + 'copy ');

/** The files that no manual runs without. They belong together: a page gets all of them from one version (sw.js). */
export const MODEL = 'data/model/model.glb';
export const CORE = ['index.html', 'style.css', 'player.js', 'data/steps.json', 'data/model/parts.json', MODEL];

/** The address of a file of the manual, and back: the name of the file behind an address ('index.html' for the folder itself). */
export const at = (folder, name) => folder + name.split('/').map(encodeURIComponent).join('/');
export function nameOf(folder, href) {
  const path = new URL(href).pathname.slice(new URL(folder).pathname.length);
  try { return decodeURIComponent(path) || 'index.html'; } catch { return path; }
}

/** A file of a copy, as the answer of a web server. Only looking: "caches.open" would make what is not there. */
export const fileOf = (folder, copy, name) => caches.match(at(folder, name), { cacheName: copy });
export async function readNote(folder, name) {
  const r = await caches.match(`${folder}?${name}`, { cacheName: notesOf(folder) });
  return r ? r.json() : null;
}
export async function writeNote(folder, name, value) {
  await (await caches.open(notesOf(folder))).put(`${folder}?${name}`, new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } }));
}

/** Is this text the page of a manual? make_web writes the mark into it; a tool that makes pages smaller may take the quotes away. */
export const isManual = (html) => /<html[^>]*\sdata-edition=["']?reader\b/i.test(html);

/** A request of the page with this header is a question to the web site and to nobody else: the worker lets it through. */
export const MARK = 'x-keep';

// The marks a web server gives a file, and the question "has it changed since?" that goes with each. A server that is asked like that
// answers 304 and sends nothing when the file is still the same.
const MARKS = [['etag', 'if-none-match'], ['last-modified', 'if-modified-since']];
export const marksOf = (res) => Object.fromEntries(res ? MARKS.filter(([is]) => res.headers.get(is)).map(([is, asks]) => [asks, res.headers.get(is)]) : []);
/** Is this answer about the same file as the one before? Some servers give marks and then do not look at them: they send it all again. */
export const unchanged = (res, was) => res.status === 304 || (Object.keys(marksOf(was)).length > 0 && MARKS.every(([is]) => res.headers.get(is) === was.headers.get(is)));
/** How such a question is sent. With marks of ours the browser's own store stays out of it; without any, it has to ask the web site as well. */
export const asking = (marks) => ({ headers: marks, cache: Object.keys(marks).length ? 'no-store' : 'no-cache', credentials: 'same-origin' });
