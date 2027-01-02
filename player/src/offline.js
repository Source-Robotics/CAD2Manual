// Keep a manual on the device: fetch all of it, have the worker hand it out when there is no internet (sw.js), and take it away again.
// Nothing of this happens before the reader asks for it in the settings: no worker, and nothing in the browser's store.
//
// Which files belong to the manual is in files.json, written by tools/make_web.mjs. Their contents may have been changed after that,
// by whatever puts them on the web site, so the sizes in it are only for "3 of 12 MB", and the files themselves are asked what they are.
//
// A copy never holds files of two versions. They are fetched one after the other, and the web site may be given a new version in
// between; so when all are here, every one is asked for once more (see collect). Only when none has changed in all that time the
// copy is whole, and only then it counts.
import { day, decimals, key, say } from './lang.js';
import { CORE, MARK, asking, at, fileOf, folderOf, isCopy, isManual, marksOf, newCopy, notesOf, readNote, unchanged, writeNote } from './store.js';

const LIST = 'files.json';
const ROUNDS = 5;                              // so often a manual may change while it is fetched
const AT_ONCE = 4;                             // files that are fetched side by side
const STALL = 30000;                           // ms: nothing comes any more
const LOOK_AFTER = 1500;                       // ms after the manual is open: is there a newer one on the web site?

/** Why a manual cannot be kept here, as a sentence; '' when it can. */
export function whyNotKept() {
  if (!window.isSecureContext) return say('It works only when the manual is opened from an https address.');
  if (!('serviceWorker' in navigator && 'caches' in window && 'locks' in navigator)) return say('This browser cannot do it, or not in a private window.');
  if (window.top !== window.self) return say('Here the manual stands inside another web page. Open it in a window of its own first.');
  return '';
}

/** The day of a moment, as it is on this device: 31 January 2027. */
const dayOf = (at) => { const d = new Date(at), two = (n) => String(n).padStart(2, '0'); return day(`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`); };
const mb = (n) => decimals(n / 1048576, n < 10485760 ? 1 : 0);

/** Ask the worker something. -> its answer, or null */
const tell = (worker, what) => new Promise((done) => {
  if (!worker) { done(null); return; }
  const c = new MessageChannel(), late = setTimeout(() => done(null), 4000);
  c.port1.onmessage = (e) => { clearTimeout(late); done(e.data); };
  worker.postMessage(what, [c.port2]);
});

/** The manual did not come whole from the web site. Is it kept on this device? Then the page is opened again, and comes from there. -> true: it is on its way */
export async function takeCopy() {
  const yes = 'serviceWorker' in navigator && await tell(navigator.serviceWorker.controller, { do: 'broken' }) === true;
  if (yes) location.reload();
  return yes;
}

/** Is this what the file should be? A web site that wants a login sends its own page for everything. */
function check(name, bytes) {
  const text = (n = bytes.length) => new TextDecoder().decode(bytes.subarray(0, n));
  let fine = true;
  if (name.endsWith('.glb')) fine = bytes.length > 12 && text(4) === 'glTF' && new DataView(bytes.buffer).getUint32(8, true) === bytes.length;      // it says its own length
  else if (name.endsWith('.json')) { try { JSON.parse(text()); } catch { fine = false; } } else if (name === 'index.html') fine = isManual(text());
  else if (/\.(js|css)$/.test(name)) fine = !/^\s*</.test(text(200));
  if (!fine) throw new Error(`the web site sent something else for ${name}`);
}
const sizeOf = (list) => Object.values((list && list.files) || {}).reduce((n, x) => n + (Number(x) || 0), 0);
const NO_ROOM = key('There is not enough room for it on this device.');

/** Something that is said to the reader: a key of the languages (lang.js). */
class Said extends Error {}

export class Kept {
  /** text: the steps file as this page has it; changed: called when says() has something new to say */
  constructor(text, changed = () => {}) {
    this.folder = folderOf(location.href);
    this.text = text;
    this.changed = changed;
    this.is = 'off';                           // 'off', 'coming' (it is being fetched), 'kept'
    this.at = 0;                               // kept: when it was the same as on the web site
    this.size = 0; this.got = 0;               // bytes
    this.away = false;                         // this page was opened without the web site
    this.gone = false;                         // because that answers that it does not have the manual
    this.newer = false;                        // the copy is newer than what this page shows
    this.none = false;                         // the web site has no list of the files
    this.said = '';                            // how the last try ended: a key of the languages, said when it is shown
    this.sure = false;                         // "Remove" was pressed once without internet
    this.since = 0;
    this.stop = null;                          // ends what is being fetched
    this.telling = 0;
  }

  /** What the settings show: { text, word: the word on the button, part: 0 to 1 while it is fetched, else null, off: the button does nothing } */
  says() {
    const why = whyNotKept() || (this.none && this.is === 'off' ? say('This web site does not offer it.') : '');
    if (why) return { text: why, word: say('Keep it'), part: null, off: true };
    if (this.is === 'coming') return { text: this.size ? say('{got} of {all}\u00a0MB are here.', { got: mb(Math.min(this.got, this.size)), all: mb(this.size) }) : say('It is being fetched.'), word: say('Stop'), part: this.size ? Math.min(1, this.got / this.size) : 0, off: false };
    if (this.is === 'off') return { text: this.said ? say(this.said) : this.size ? say('It then opens without internet too. It takes {size}\u00a0MB.', { size: mb(this.size) }) : say('It then opens without internet too.'), word: say('Keep it'), part: null, off: false };
    return {
      text: this.sure && this.gone ? say('The web site does not have it any more, so you cannot get it back. Press "Remove" once more to remove it.')
        : this.sure ? say('Without internet you cannot get it back now. Press "Remove" once more to remove it.')
          : this.newer ? say('Works without internet. There is a newer version: load the page again to see it.')
            : say('Works without internet. It takes {size}\u00a0MB and was up to date on {day}.', { size: mb(this.size), day: dayOf(this.at) }),
      word: say('Remove'), part: null, off: false,
    };
  }

  /** The line at the top of a page that was opened without the web site. date: the date of the manual, 'YYYY-MM-DD', when it says one. */
  line(date) {
    if (!this.away) return '';
    const what = { day: date ? day(date) : dayOf(this.at) };
    return this.gone ? say('The web site does not have this manual any more. You see the copy on this device, of {day}.', what) : say('You see the manual of {day}, without internet.', what);
  }

  /** The button in the settings. What it does changes with its word: a second click of a double one is not meant for the new word. */
  press() {
    if (Date.now() - this.since < 600 || this.says().off) return;
    if (this.is === 'coming') this.stop.abort();
    else if (this.is === 'off') this.keep();
    else if (!this.sure && (this.away || navigator.onLine === false)) { this.sure = true; this.since = Date.now(); this.changed(); } else this.remove();
  }

  to(is) { this.is = is; this.since = Date.now(); this.sure = false; this.changed(); }

  // ---------------------------------------------------------------- the worker of this folder, and of no other
  async worker() {
    const r = await navigator.serviceWorker.getRegistration(this.folder);
    return r && r.scope === this.folder ? r : null;
  }
  async tell(what) { const r = await this.worker(); return tell(r && r.active, what); }
  async hire() {
    const r = await navigator.serviceWorker.register(at(this.folder, 'sw.js'), { scope: this.folder, updateViaCache: 'none' });
    const w = r.installing || r.waiting;
    if (!r.active) await new Promise((yes, no) => { const look = () => { if (w.state === 'activated') yes(); else if (w.state === 'redundant') no(new Error('the worker did not start')); }; w.addEventListener('statechange', look); look(); });
  }

  /** One window at a time fetches ("fetch"), one at a time says what counts ("state"). -> what run gives, or null when another window is at it */
  alone(what, run, wait = false) { return navigator.locks.request(notesOf(this.folder) + ' ' + what, wait ? {} : { ifAvailable: true }, (lock) => (lock ? run() : null)); }

  // ---------------------------------------------------------------- what the page does by itself
  /** The page is open. Is the manual kept? Then look whether the web site has a newer one; else throw away what a broken-off try left. */
  async start() {
    if (whyNotKept()) return;
    await this.look();
    if (this.is !== 'kept') { await this.sweep(true); return; }
    if (!(await this.worker())) await this.hire().catch(() => {});      // the browser has forgotten it
    const me = await this.tell({ do: 'who' });
    this.away = !!(me && me.away); this.gone = !!(me && me.gone);
    this.changed();
    setTimeout(async () => {
      if (navigator.onLine !== false) await this.refresh().catch(() => {});      // no internet, or not all of it came: what is kept stays as it is
      const r = await this.worker();
      if (r && r.waiting) await tell(r.waiting, { do: 'begin' });      // a new version has brought a new worker, and nothing is on its way now
    }, LOOK_AFTER);
  }

  /** As it is now: another window may have kept or removed it. */
  async look() {
    if (whyNotKept() || this.is === 'coming') return;
    const state = await readNote(this.folder, 'state');
    if (this.is === 'coming') return;
    if (state) { this.at = state.at; this.size = state.bytes; }
    if (!!state !== (this.is === 'kept')) this.to(state ? 'kept' : 'off'); else this.changed();
  }

  /** The settings are open: how much would it be? */
  async opened() {
    await this.look();
    if (whyNotKept() || this.is !== 'off' || this.size) return;
    try {
      const r = await fetch(at(this.folder, LIST), { cache: 'no-cache' });
      if (r.ok) this.size = sizeOf(await r.json());
      this.none = r.status === 404;
    } catch { /* no internet, or no list: the button says it when it is pressed */ }
    this.changed();
  }

  /** Throw away the pieces of a try that did not end well. wait: also when another window is at it just now, or one that is being closed */
  async sweep(wait = false) {
    if (!(await caches.keys()).some((name) => isCopy(this.folder, name) || name === notesOf(this.folder)) && !(await this.worker())) return;
    await this.alone('fetch', () => this.alone('state', async () => {
      if (await readNote(this.folder, 'state')) return;
      for (const name of await caches.keys()) if (isCopy(this.folder, name) || name === notesOf(this.folder)) await caches.delete(name);
      const r = await this.worker();
      if (r) await r.unregister();
    }, true), wait);
  }

  // ---------------------------------------------------------------- what the reader asks for
  async keep() {
    this.said = '';
    this.got = 0;
    this.newer = false;
    this.stop = new AbortController();
    this.to('coming');
    try {
      const done = await this.alone('fetch', async () => {
        const made = await this.collect(null);
        try { await this.hire(); } catch (e) { await caches.delete(made.copy); throw new Said(key('The browser did not allow it.')); }
        await this.counts(made, null);
        return true;
      });
      if (!done) throw new Said(key('Another window is fetching it already.'));
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});      // please do not throw it away when room gets short
      this.to('kept');
      await this.reads();
    } catch (e) {
      const halted = this.stop.signal.aborted;
      this.said = e instanceof Said ? e.message : halted ? key('Stopped. Nothing was kept.') : e && e.name === 'QuotaExceededError' ? NO_ROOM : key('Not all of it came, so nothing was kept. Try it again.');
      if (!(e instanceof Said) && !halted) console.warn('keep: ' + ((e && e.message) || e));
      await this.sweep().catch(() => {});
      this.to('off');
    }
  }

  async remove() {
    if (this.stop) this.stop.abort();            // a newer version that is just being fetched
    await this.alone('state', async () => {
      const r = await this.worker();
      await caches.delete(notesOf(this.folder));
      for (const name of await caches.keys()) if (isCopy(this.folder, name)) await caches.delete(name);
      if (r) await r.unregister();
    }, true);
    this.said = key('It is removed from this device.');
    this.to('off');
  }

  /** Bring what is kept up to date. Most of the time nothing has changed, and then nothing is sent but the questions. */
  async refresh() {
    this.stop = new AbortController();
    await this.alone('fetch', async () => {
      const was = await readNote(this.folder, 'state');
      if (!was) return;
      await this.counts(await this.collect(was) || was, was);
      await this.reads();
      await this.tell({ do: 'tidy' });
    });
    this.changed();
  }

  /** From now on this copy is the one that counts. was: the one before, null when the reader has just asked for it. */
  async counts(made, was) {
    await this.alone('state', async () => {
      const now = await readNote(this.folder, 'state');
      if (was && !(now && now.copy === was.copy)) throw new Error('it was removed meanwhile');
      if (!(await caches.has(made.copy))) throw new Error('the browser has thrown the copy away');
      const state = { copy: made.copy, bytes: made.bytes, at: Date.now() };
      await writeNote(this.folder, 'state', state);
      this.size = state.bytes; this.at = state.at;
    }, true).catch(async (e) => { if (!was || made.copy !== was.copy) await caches.delete(made.copy); throw e; });
  }

  /** Is this page the version that is kept? Then it can take its photos from there when the internet goes away. */
  async reads() {
    const state = await readNote(this.folder, 'state'), steps = state && await fileOf(this.folder, state.copy, 'data/steps.json');
    if (!steps) return;
    this.newer = await steps.text() !== this.text;
    if (!this.newer) await this.tell({ do: 'reads', copy: state.copy });
    this.changed();
  }

  // ---------------------------------------------------------------- fetching
  /**
   * Fetch all files of the manual into a new copy. was: the state of the copy that is there; only what has changed since is sent.
   * -> { copy, bytes }, or null when nothing has changed. When it throws, nothing of it stays.
   */
  async collect(was) {
    const copy = newCopy(this.folder), box = await caches.open(copy), key = (name) => at(this.folder, name);
    const end = new AbortController(), halt = () => end.abort();      // ends everything that is on its way: pressed, or one of them failed
    this.stop.signal.addEventListener('abort', halt);
    if (this.stop.signal.aborted) halt();
    let only = false;                          // nothing but the page itself was new in the round before
    try {
      for (let round = 0; round < ROUNDS; round++) {
        const news = new Set(await this.fetchOne(LIST, box, was, end) ? [LIST] : []);
        const list = await (await box.match(key(LIST)) || await fileOf(this.folder, was.copy, LIST)).json(), names = Object.keys(list.files || {});
        if (!CORE.every((name) => names.includes(name)) || !names.every((name) => new URL(key(name)).href === key(name))) throw new Error(`${LIST} is not the list of a manual`);
        if (!was && !round) { this.size = sizeOf(list); await this.room(); this.changed(); }
        const todo = names.filter((name) => !(only && name === 'index.html'));      // some web sites write something into every page they send, and it is never the same twice. The one that is here came while all the others stood still, so it belongs to them
        await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (todo.length) { const name = todo.shift(); if (await this.fetchOne(name, box, was, end)) news.add(name); } }));
        if (!news.size && !round && was) { await caches.delete(copy); return null; }
        if (was) for (const name of [LIST, ...names]) if (!(await box.match(key(name)))) await box.put(key(name), await fileOf(this.folder, was.copy, name));      // what has not changed comes from the copy before
        if (!news.size && round) {                  // from the end of the round before to the beginning of this one, all of them stood on the web site together
          let bytes = 0;
          for (const name of names) bytes += Number((await box.match(key(name))).headers.get('content-length'));
          return { copy, bytes };
        }
        only = news.size === 1 && news.has('index.html');
        const ours = new Set([LIST, ...names].map(key));
        for (const r of await box.keys()) if (!ours.has(r.url)) await box.delete(r);
      }
      throw new Error('the manual is being changed on the web site');
    } catch (e) {
      halt();
      await caches.delete(copy);
      throw e;
    } finally { this.stop.signal.removeEventListener('abort', halt); }
  }

  /** One file, unless it is here already and has not changed. -> has it changed, or is it new? */
  async fetchOne(name, box, was, end) {
    const key = at(this.folder, name), have = await box.match(key) || (was && await fileOf(this.folder, was.copy, name)) || null;
    let late = 0;
    const alive = () => { clearTimeout(late); late = setTimeout(() => end.abort(), STALL); };
    try {
      alive();
      const q = asking(marksOf(have)), res = await fetch(name === 'index.html' ? location.origin + location.pathname : key, { ...q, headers: { ...q.headers, [MARK]: '1' }, signal: end.signal });
      if (have && unchanged(res, have)) { if (res.body) res.body.cancel().catch(() => {}); return false; }
      if (!res.ok) throw new Error(`${name}: the web site answers ${res.status}`);
      const parts = [], from = res.body.getReader();
      for (let r = await from.read(); !r.done; r = await from.read()) { alive(); parts.push(r.value); this.got += r.value.length; this.tick(); }
      const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      parts.reduce((n, p) => { bytes.set(p, n); return n + p.length; }, 0);
      check(name, bytes);
      const headers = new Headers(res.headers);      // as the web site sent it, its rules for the page too; but it is unpacked now
      for (const h of ['content-encoding', 'transfer-encoding', 'vary']) headers.delete(h);
      headers.set('content-length', String(bytes.length));
      const old = have && new Uint8Array(await have.arrayBuffer());
      await box.put(key, new Response(bytes, { headers }));
      return !(old && old.length === bytes.length && old.every((x, k) => x === bytes[k]));
    } finally { clearTimeout(late); }
  }

  /** A few times a second is enough to show how far it is. */
  tick() {
    if (!this.telling) this.telling = setTimeout(() => { this.telling = 0; if (this.is === 'coming') this.changed(); }, 150);
  }

  async room() {
    const { quota, usage } = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {};
    if (quota && quota - usage < this.size * 1.1) throw new Said(NO_ROOM);
  }
}
