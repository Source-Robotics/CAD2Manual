// The worker behind a manual that a reader keeps on the device: it stands between the page and the net, and lets the manual open when
// there is no internet. It is there only after the reader has asked for it in the settings (offline.js), its reach is the folder of
// this one manual, and "Remove" takes it away again. What is kept, and where, is in store.js.
//
// A manual is several files that belong together: steps of one version with the model of another would show parts in wrong places.
// So everything is settled when the page is opened, for all of its files at once (see core):
//   - the web site is asked first, for all of them at the same time: has any changed since it was kept?
//   - nothing has: the page gets the copy of the device, which is the same. Nothing is loaded twice.
//   - something has: the page gets the new ones from the web site, after they were asked for a second time: if the site was just
//     being changed, old and new could have come together
//   - one of them does not answer in time, or stops in the middle: the page gets the copy of the device, all of it
//   - the files are gone and something else stands at the address, "this manual has moved" for example: that is what opens
//   - the web site says that the page is not there (404, 410): the page gets the copy of the device, and says so. Nothing is thrown away,
//     a web site that is just being changed answers the same for a moment
// What an open page reads never changes after that. Photos come later, with their steps, and so do the texts of a translation: each
// is asked for on the web site first, unless the page itself already had to come from the device.
//
// The copy is made and brought up to date by the page, not here: it can show how far it is, and it has more time than a worker.
// One step in another web page (?embed=1) and the review never get anything from here.
import { CORE, MARK, MODEL, asking, at, fileOf, isCopy, isManual, marksOf, nameOf, notesOf, readNote, unchanged, writeNote } from './store.js';

const HERE = self.registration.scope;
const ANSWER = 3000;                           // ms: a web site that has not begun to answer by then counts as none
const FLOW = 10000;                            // ms: nor does one that stops for so long in the middle of a file
const AGAIN = 15000;                           // ms: for so long the page comes from the device after one that did not come whole
const REST = /^(data\/pictures\/.+|(data\/)?lang\/[\w-]+\.json|[\w-]+\.png|manifest\.json)$/;      // what comes after the page has begun
const GONE = [404, 410];                       // what a web site answers that does not have the file, or does not have it any more
const APART = /[?&](embed|review|capture)=1(&|$)/;

// The first worker of a manual begins at once. One that comes with a new version waits until the page says so ("begin"): when it takes the place of
// the one before, the browser lets go of everything that is on its way
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));      // the page that has just kept the manual gets its photos from here too

self.addEventListener('fetch', (e) => {
  const { url, method, mode, headers, referrer } = e.request;
  if (method !== 'GET' || !url.startsWith(HERE) || headers.has(MARK) || (mode !== 'navigate' && APART.test(referrer))) return;
  const name = nameOf(HERE, url);
  if (mode === 'navigate') { if (name === 'index.html' && !APART.test(new URL(url).search)) e.respondWith(open(e).catch(() => fetch(e.request))); } else if (CORE.includes(name) || REST.test(name)) e.respondWith(give(e, name));
});

// ------------------------------------------------------------------ the web site
/** Ask the web site for a file. have: what is here of it. -> its answer (304: still the same, 404: it does not have it), or null when there is none to use. */
async function ask(url, have, more = {}) {
  const stop = new AbortController(), late = setTimeout(() => stop.abort(), ANSWER);
  try {
    const res = await fetch(url, { ...asking(marksOf(have)), ...more, signal: stop.signal });
    return res.ok || res.type === 'opaqueredirect' || [304, 401, 403, ...GONE].includes(res.status) ? res : null;
  } catch { return null; } finally { clearTimeout(late); }
}

/** The same answer, but one that stands still for too long breaks off, instead of hanging for ever. */
function flowing(res) {
  if (!res.body) return res;
  const from = res.body.getReader();
  const body = new ReadableStream({
    async pull(to) {
      let late;
      const { done, value } = await Promise.race([from.read(), new Promise((_, no) => { late = setTimeout(() => { no(new Error('the web site stopped in the middle of a file')); from.cancel().catch(() => {}); }, FLOW); })]).finally(() => clearTimeout(late));
      if (done) to.close(); else to.enqueue(value);
    },
    cancel: (why) => from.cancel(why),
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}
const whole = async (res) => new Response(await flowing(res).arrayBuffer(), { status: res.status, statusText: res.statusText, headers: res.headers });

/**
 * What the web site has that the copy has not, for the files a page cannot do without. -> a Map name -> answer, empty when the copy is
 * what the web site has; null when the web site cannot be used now; 'gone' when it does not have the page; or a Response that is for the
 * browser itself: a login, another address, a page that is no manual.
 */
async function newer(address, copy) {
  const url = (name) => (name === 'index.html' ? address : at(HERE, name));
  const have = await Promise.all(CORE.map((name) => fileOf(HERE, copy, name)));
  const got = await Promise.all(CORE.map((name, k) => ask(url(name), have[k], k ? {} : { redirect: 'manual' })));
  const drop = (l) => { for (const r of l) if (r && r.body && !r.bodyUsed) r.body.cancel().catch(() => {}); };
  const door = got[0];
  if (door && GONE.includes(door.status)) { drop(got); return 'gone'; }
  if (door && !door.ok && door.status !== 304) { drop(got.slice(1)); return door; }
  if (got.some((r) => !r || !(r.ok || r.status === 304))) {
    const now = door && door.ok ? await whole(door).catch(() => null) : null;
    drop(got);
    return now && !isManual(await now.clone().text()) ? now : null;
  }
  const fresh = CORE.filter((name, k) => got[k].ok);
  if (!fresh.length) return new Map();
  const given = got.map((r, k) => (r.ok ? r : have[k])), marked = given.map((r) => Object.keys(marksOf(r)).length > 0);      // a server without marks cannot be asked that
  const then = await Promise.all(CORE.map((name, k) => (marked[k] ? ask(url(name), given[k]) : null)));
  drop(then);
  if (then.some((r, k) => marked[k] && !(r && unchanged(r, given[k])))) { drop(got); return null; }
  try {                                          // the small ones are here to the last byte before the page begins. The model says how far it is, and is watched by the page (takeCopy)
    return new Map(await Promise.all(fresh.map(async (name) => { const r = got[CORE.indexOf(name)]; return [name, name === MODEL ? r : await whole(r)]; })));
  } catch { drop(got); return null; }
}

// ------------------------------------------------------------------ the open pages
// For each: { at: when it was opened, copy: the copy it reads, fresh: the files it has from the web site instead, away: it was opened
// without the web site, gone: because that does not have the page }. Kept as a note as well, because the browser ends a worker that has nothing to do and starts it anew.
const OLDER = !('resultingClientId' in FetchEvent.prototype);      // a browser that does not say which window a page will be: that page is the "last" one
const pages = new Map(), held = new Map();       // held: page -> its new files, until it fetches them
let broke = 0;                                   // when a page last did not come whole from the web site
const pageOf = (id) => { if (!pages.has(id)) pages.set(id, readNote(HERE, 'page-' + id)); return pages.get(id); };
async function note(id, page) {
  pages.set(id, Promise.resolve(page));
  if (await caches.has(notesOf(HERE))) await writeNote(HERE, 'page-' + id, page).catch(() => {});      // removed meanwhile: nothing is written any more. A device without any room left: it is known as long as the worker runs, and the manual opens all the same
}

/** The manual is opened. */
async function open(e) {
  const state = await readNote(HERE, 'state'), have = state && await fileOf(HERE, state.copy, 'index.html');
  if (!have) return fetch(e.request);
  broke = Math.max(broke, await readNote(HERE, 'broke') || 0);
  const said = Date.now() - broke < AGAIN ? null : await newer(e.request.url, state.copy), gone = said === 'gone', now = gone ? null : said;
  if (now instanceof Response) return now;
  const id = e.resultingClientId || 'last';
  if (now && now.size) held.set(id, now);
  await note(id, { at: Date.now(), copy: state.copy, fresh: now ? [...now.keys()] : [], away: !now, gone });
  return now && now.has('index.html') ? now.get('index.html') : have;
}

/** An open page wants one of its files. */
async function give(e, name) {
  let page = await pageOf(e.clientId);
  if (!page && OLDER) { const who = await self.clients.get(e.clientId); if (who && !APART.test(new URL(who.url).search)) page = await pageOf('last'); }
  if (!page) return fetch(e.request);            // one step in another web page, or a page that was open before the manual was kept
  const have = await fileOf(HERE, page.copy, name);
  if (page.fresh.includes(name)) {
    const mine = held.get(e.clientId) || held.get('last'), res = mine && mine.get(name);
    if (!res || res.bodyUsed) return name === 'player.js' && await broken(e.clientId) ? new Response('location.reload();', { headers: { 'content-type': 'text/javascript' } }) : Response.error();      // the worker was started anew in between
    return name === MODEL ? flowing(res) : res.clone();
  }
  if (CORE.includes(name)) return have || Response.error();
  const res = page.away ? null : await ask(e.request.url, have);
  return res && res.ok ? res : have && (page.away || !page.fresh.length || (res && res.status === 304)) ? have : Response.error();      // never a photo of the version before
}

/** What a page got from the web site did not come whole. url: the address of the page. -> can it be opened again from the device? */
async function broken(id, url = HERE) {
  if (nameOf(HERE, url) !== 'index.html') return false;      // another manual, in a folder below this one: without a worker of its own it has this one, but nothing here is a copy of it. It would be opened again and again
  const page = await pageOf(id) || (OLDER ? await pageOf('last') : null);
  if ((page && page.away) || !(await readNote(HERE, 'state'))) return false;
  broke = Date.now();
  await writeNote(HERE, 'broke', broke).catch(() => {});
  return true;
}

/** Throw away the copies that no open page reads any more, and the notes about pages that are closed. */
async function tidy() {
  const state = await readNote(HERE, 'state');
  if (!state) return;
  const open = new Set((await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).map((c) => c.id)), used = new Set([state.copy]);
  const notes = await caches.open(notesOf(HERE));
  for (const key of await notes.keys()) {
    const id = (/\?page-(.+)$/.exec(key.url) || [])[1], page = id && await readNote(HERE, 'page-' + id);
    if (!page) continue;
    if (open.has(id) || Date.now() - page.at < 60000) used.add(page.copy);      // one that is just being opened is on no list yet
    else { await notes.delete(key); pages.delete(id); held.delete(id); }
  }
  for (const name of await caches.keys()) if (isCopy(HERE, name) && !used.has(name)) await caches.delete(name);
}

// What the page asks (offline.js: tell)
self.addEventListener('message', (e) => {
  const { do: what, copy } = e.data || {}, id = e.source && e.source.id, to = e.ports[0];
  const doing = {
    who: async () => { const page = await pageOf(id); return { away: !!(page && page.away), gone: !!(page && page.gone) }; },
    reads: async () => { await note(id, { at: Date.now(), copy, fresh: [], away: false }); return true; },      // the page has found that this copy is its own version
    broken: () => broken(id, e.source.url),
    tidy: async () => { await tidy(); return true; },
    begin: async () => { await self.skipWaiting(); return true; },
  }[what];
  if (doing && to) e.waitUntil(doing().then((x) => to.postMessage(x), () => to.postMessage(null)));
});
