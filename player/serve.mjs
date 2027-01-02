// The local server of the assembly manual player.
//   node player/serve.mjs --data <work folder> [options]
//     --data <dir>       the manual: a folder with model/ and the steps file        (required, no manual is picked by itself)
//     --steps <file>     steps file inside it                                       (default steps.json)
//     --port <n>         the port, 0 = any free one                                 (default 8130)
//     --read-only        nobody can save: the review page then offers a download
//     --python <file>    the Python for "Measure the order"                         (default: the active environment, else .venv)
//     --host <address>   listen on the network too, for example to read on a tablet: 0.0.0.0, or one address of this computer
//     --allow <names>    with --host: the addresses or names it may be called by, separated by commas: --allow 192.168.1.20
//     --write            with --host: people on the network can also save; without it they can only read
//
// Serves   /            -> player/dist (built by "npm ci" in player/; built again here when player/src is newer), with lang/<code>.json,
//                          what the page itself says in another language
//          /data/...    -> the data folder (model/model.glb, model/parts.json, steps*.json, lang/<code>.json: the texts of the manual in it)
//          /api/info    -> { ok, save, answers, exists }  the page asks this to know what the server can do
//          /api/exists?path=data/<file>                  -> { ok, exists, mtime }: is a file there (asked before fetching one that may not exist yet)
//          PUT /api/steps?path=data/<file>.json          review mode writes the steps file back
//          PUT /api/answers?path=data/<file>.json        review mode writes the owner's answers (review/answers.json)
//          /api/files?path=data/<file>&path=...          -> { ok, files: { <path>: mtime or null } }: review mode asks this once a
//                                                        second, to follow what another program or the planner changes on disk
//          POST /api/remarks?path=data/review/remarks.json   one change to the owner's remarks (review/remarks.json, see changeRemarks)
//          POST /api/check, GET /api/check               have the planner measure the order as it stands (see startCheck)
//
// Saving keeps a backup: <file>.bak is the file as it was before the latest save. Review mode saves by itself after every
// change, so .bak is soon only one change old; the page therefore also sends &session=<when it was opened>, and the first
// save of a session keeps the file as it was then: history/<name>.before-review-<session>.json beside the file (the newest
// 10 stay). The page sends the modification time it loaded ("none" for an answers file that was not there); if the file
// changed on disk since (the planner rewrote it, or it appeared), the save is refused with 409 unless &force=1, so nobody's
// work is overwritten silently. All writes stay inside the data folder and check the body: a steps file needs "chapters"
// and "steps", an answers file an "answers" object. Neither may replace a file of another kind.
// tools/edit_steps.mjs writes through the same function (saveText), so page and command line keep the same rules.
//
// Who is answered. The server listens on 127.0.0.1 only, so other computers do not reach it. Other web sites open in the
// same browser could, in two ways, and both are closed:
//   - a site can send a request here: a change is only taken from the page of this server (Origin, Sec-Fetch-Site), and no
//     other site can read an answer, use a file in its own page or show the review page inside its own;
//   - a site can let its own name point at 127.0.0.1 (DNS rebinding) and is then the same site for the browser. The Host
//     header still carries that name, so every request, reading too, must call the server 127.0.0.1, localhost or [::1]
//     with the right port, or by a name given with --allow.
// One step in a frame (/?embed=1, see player/src/embed.js) may stand in a page of another local server, to try it in a documentation
// that is being written: that page only shows, there is nothing in it to change a file with. (With &capture=1 it is not that page: see EMBED in main.js.)
// On the network (--host) everybody who can reach the computer can read everything in the data folder, the CAD export too;
// there is no password and no encryption. Use it at home, not in a public network.
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json',
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

// Every answer says it: no other site may use it in its own page or show this page inside its own, and a file is what its type says.
const GUARD = { 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "frame-ancestors 'self'", 'referrer-policy': 'same-origin' };

const OWN_NAMES = ['127.0.0.1', 'localhost', '[::1]'];
const IN_A_FRAME = "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*";      // who may show one step in its page

/** Is the server called by a name it knows, with the port the request came in on? names: more names than this computer's own. */
function knownHost(req, names) {
  const host = String(req.headers.host || '').toLowerCase(), port = req.socket.localPort;
  return [...OWN_NAMES, ...names].some((n) => host === `${n}:${port}` || (port === 80 && host === n));
}

const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const within = (dir, p) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
/**
 * The file a request names inside a folder, or null. Never above the folder, also not through a link in it that leads out,
 * and no name that means something else than a file (a colon is a drive or a hidden stream in Windows, "nul" a device).
 */
function inside(dir, rel) {
  if (/[\0-\x1f:]/.test(rel) || rel.split(/[\\/]/).some((x) => /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x))) return null;
  const p = path.resolve(dir, '.' + path.sep + rel);
  if (!within(dir, p)) return null;
  let root;
  try { root = fs.realpathSync.native(dir); } catch { return p; }      // the folder itself is not there: neither is the file
  for (let q = p; ; q = path.dirname(q)) {               // what exists of the path, as it really is
    try { return within(root, fs.realpathSync.native(q)) ? p : null; } catch (e) { if (q === dir || !['ENOENT', 'ENOTDIR'].includes(e.code)) return null; }
  }
}

function sendFile(req, res, file, cache) {
  let fd = null, st = null, code = 404;                  // opened first, then measured: the file may be replaced at any moment
  try { if (fs.statSync(file).isFile()) { fd = fs.openSync(file, 'r'); st = fs.fstatSync(fd); } } catch (e) { if (fd !== null) fs.closeSync(fd); if (['EBUSY', 'EPERM', 'EACCES', 'EMFILE'].includes(e.code)) code = 503; }
  if (!st) { res.writeHead(code, { 'content-type': 'text/plain' }); res.end(code === 404 ? 'not found' : 'another program holds this file, try again'); return; }
  const etag = `"${Math.round(st.mtimeMs).toString(36)}-${st.size.toString(36)}"`, keep = { 'cache-control': cache ? 'max-age=3600' : 'no-store', 'x-mtime': String(Math.round(st.mtimeMs)), etag };
  if (req.headers['if-none-match'] === etag) { fs.closeSync(fd); res.writeHead(304, keep); res.end(); return; }      // a manual that is kept on a device asks like that (player/src/sw.js)
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, ...keep });
  if (req.method === 'HEAD') { fs.closeSync(fd); res.end(); return; }
  // When the page goes away in the middle, or while this answer still waits behind another one, the file is closed too:
  // a file left open cannot be replaced in Windows, so the planner could not write its new plan.
  const from = fs.createReadStream(file, { fd }), gone = () => from.destroy();
  req.socket.once('close', gone);
  pipeline(from, res, () => req.socket.off('close', gone));
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

/** An answer other than 200 that is thrown: its code and one sentence. */
class Refuse extends Error { constructor(code, text) { super(text); this.code = code; } }

const FILE_MAX = 32 * 1024 * 1024, REMARK_MAX = 1024 * 1024;      // bytes in one request
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    const tooLarge = () => { req.removeAllListeners('data'); req.resume(); reject(new Refuse(413, `too large: at most ${Math.round(limit / 1024 / 1024)} MB fit in one request`)); };
    if (Number(req.headers['content-length']) > limit) { tooLarge(); return; }
    req.on('data', (c) => { n += c.length; if (n > limit) tooLarge(); else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// The two kinds of file review mode may write, and how each is told apart.
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const KINDS = {
  steps: {
    name: 'a steps file', needs: 'needs lists "chapters" and "steps" whose entries are objects',
    is: (d) => isObject(d) && Array.isArray(d.steps) && Array.isArray(d.chapters) && d.steps.every(isObject) && d.chapters.every(isObject),
    count: (d) => d.steps.length + ' steps',
  },
  answers: {
    name: 'an answers file', needs: 'needs an "answers" object whose values are objects',
    is: (d) => isObject(d) && !Array.isArray(d.steps) && isObject(d.answers) && Object.values(d.answers).every(isObject),
    count: (d) => Object.keys(d.answers).length + ' answers',
  },
  remarks: {
    name: 'a remarks file', needs: 'needs a list "remarks"',
    is: (d) => isObject(d) && !Array.isArray(d.steps) && Array.isArray(d.remarks),
    count: (d) => d.remarks.length + ' remarks',
  },
};

const TEXT_MAX = 20000;          // letters in one remark or answer
const SESSIONS_KEPT = 10;        // copies "as it was when the session began" beside a steps file
const mtimeOf = (file) => { try { const st = fs.statSync(file); return st.isFile() ? Math.round(st.mtimeMs) : null; } catch { return null; } };

/** Write through a temporary file, so that nobody ever reads half a file. */
export function writeWhole(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, text, { encoding: 'utf8', flag: 'wx' });
  for (let k = 0; ; k++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {       // another program has the file open for a moment (Windows): try again
      if (k >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

/** Copy a file. A link in its place is taken away first: a copy never goes through a link to somewhere else. */
function copyWhole(from, to) {
  if (isLink(to)) fs.unlinkSync(to);
  fs.copyFileSync(from, to);
}

/**
 * Save a steps file or an answers file the safe way. kind: 'steps' | 'answers'. base: the modification time the writer
 * loaded, or 'none' when there was no file; session: see the top. -> { code: 200, mtime, backup, session } or { code, error, mtime }.
 */
export function saveText({ kind, file, text, base = null, force = false, session = null, log = () => {}, shown = path.basename(file) }) {
  const K = KINDS[kind];
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { code: 400, error: 'not JSON: ' + e.message }; }
  if (!K.is(doc)) return { code: 400, error: `not ${K.name} (${K.needs})` };
  const now = mtimeOf(file), exists = now !== null;
  if (exists) {
    // what is there now must be a file of the same kind: a steps file is never replaced by answers, nor the other way round
    let old, readable = true;
    try { old = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '')); } catch { readable = false; }      // some editors put a mark in front of UTF-8
    if (readable && !K.is(old)) {
      const other = Object.values(KINDS).find((k) => k !== K && k.is(old));
      if (other) return { code: 400, error: `${path.basename(file)} is ${other.name}: it is not replaced by ${K.name}` };
      if (!force) return { code: 409, error: `the file on disk is not ${K.name}` };
    }
    if (!readable && !force) return { code: 409, error: 'the file on disk cannot be read as JSON' };
  }
  if (!force) {
    if (exists && base === 'none') return { code: 409, error: 'a file appeared on disk that was not there when this page loaded', mtime: now };
    if (exists && base && String(now) !== String(base)) return { code: 409, error: 'the file changed on disk since this page loaded it', mtime: now };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let kept = null;
  if (exists && kind === 'steps' && session && /^[A-Za-z0-9-]{1,40}$/.test(session)) {      // the first save of a session: the file as it was then
    const dir = path.join(path.dirname(file), 'history'), stem = path.basename(file).replace(/\.json$/i, '') + '.before-review-';
    const copy = path.join(dir, `${stem}${session}.json`);
    if (isLink(dir)) return { code: 409, error: 'the folder history is a link to another place: nothing is saved through links' };
    if (!fs.existsSync(copy)) {
      fs.mkdirSync(dir, { recursive: true });
      copyWhole(file, copy);
      kept = path.basename(copy);
      const old = fs.readdirSync(dir).filter((f) => f.startsWith(stem) && f.endsWith('.json')).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).ctimeMs })).sort((a, b) => a.t - b.t);
      for (const { f } of old.slice(0, -SESSIONS_KEPT)) if (f !== kept) fs.rmSync(path.join(dir, f), { force: true });
    }
  }
  if (exists) copyWhole(file, file + '.bak');
  writeWhole(file, text);                                // as the page sent it: the page keeps the layout and line ends the file had
  log(`saved ${shown} (${K.count(doc)})` + (exists ? ', previous version kept as .bak' : ''));
  return { code: 200, mtime: mtimeOf(file), backup: exists ? path.basename(file) + '.bak' : null, session: kept };
}

/**
 * The owner's remarks: { version: 1, remarks: [ { id, at, state: 'open' | 'done', text, step, number, title, parts, part,
 * part_name, answer, answered_at } ] }. One change, as a pure function; op:
 *   { do: 'add', text, step, number, title, parts, part, part_name }   { do: 'answer', id, answer, state }
 *   { do: 'state', id, state }   { do: 'text', id, text }   { do: 'remove', id }
 * -> { doc, remark }. Throws with a sentence when it cannot be done. The page and tools/edit_steps.mjs both send changes,
 * never whole files, so an answer and a new remark written at the same moment do not wipe each other out.
 */
export function changeRemarks(doc, op, now = new Date().toISOString()) {
  if (!isObject(op)) throw new Error('a change to the remarks is an object: { "do": "add", "text": "..." }');
  const list = doc && Array.isArray(doc.remarks) ? doc.remarks.filter(isObject) : [];
  const str = (x, n = 400) => String(x === undefined || x === null ? '' : x).trim().slice(0, n);
  const words = (x) => { if (x !== undefined && x !== null && typeof x !== 'string') throw new Error('the text of a remark or an answer is a text'); const t = str(x, Infinity); if (t.length > TEXT_MAX) throw new Error(`the text is too long: ${t.length} letters, ${TEXT_MAX} fit`); return t; };      // never cut without a word
  let remark;
  if (op.do === 'add') {
    const text = words(op.text);
    if (!text) throw new Error('a remark needs a text');
    const n = list.reduce((m, r) => Math.max(m, parseInt(String(r.id || '').replace(/^r/, ''), 10) || 0), 0) + 1;
    remark = {
      id: 'r' + n, at: now, state: 'open', text, step: op.step ? str(op.step, 200) : null, number: Number.isInteger(op.number) ? op.number : null, title: str(op.title, 400),
      parts: Array.isArray(op.parts) ? op.parts.map(String).slice(0, 2000) : [], part: op.part ? str(op.part, 400) : null, part_name: str(op.part_name, 400), answer: '',
    };
    list.push(remark);
  } else {
    const k = list.findIndex((r) => r.id === op.id);
    if (k < 0) throw new Error(`there is no remark ${op.id}`);
    remark = { ...list[k] };
    if (op.do === 'answer') Object.assign(remark, { answer: words(op.answer), answered_at: now, state: op.state === 'open' ? 'open' : 'done' });
    else if (op.do === 'state') remark.state = op.state === 'done' ? 'done' : 'open';
    else if (op.do === 'text' && str(op.text)) remark.text = words(op.text);
    else if (op.do !== 'remove') throw new Error(`unknown change "${op.do}"`);
    if (op.do === 'remove') list.splice(k, 1); else list[k] = remark;
  }
  return { doc: { version: 1, about: 'Remarks on single steps, written in the review page. state: open or done.', ...(isObject(doc) ? doc : {}), remarks: list }, remark };
}

/** Read the remarks file, make one change, write it. -> { doc, remark, mtime } */
export function saveRemark(file, op) {
  let doc = null;
  if (fs.existsSync(file)) {
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error(`${path.basename(file)} cannot be read as JSON`); }
    if (!KINDS.remarks.is(doc)) throw new Error(`${path.basename(file)} is not a remarks file`);
  }
  const r = changeRemarks(doc, op);
  writeWhole(file, JSON.stringify(r.doc, null, 1) + '\n');
  return { ...r, mtime: mtimeOf(file) };
}

/** The Python of a folder like .venv, or undefined. */
const pythonOf = (env) => [path.join(env, 'Scripts', 'python.exe'), path.join(env, 'bin', 'python')].find((f) => fs.existsSync(f));
/** The planner and the Python that run a check, or null when they are not there. python: another Python than the project's. */
function checker(data, python) {
  const above = [path.join(here, '..'), path.join(here, '..', '..', '..')];      // player/ in the project, or a copy of player/ two folders deeper in it
  for (const root of above) {
    const planner = path.join(root, 'tools', 'plan_steps.py');
    const py = python || (process.env.VIRTUAL_ENV && pythonOf(process.env.VIRTUAL_ENV)) || pythonOf(path.join(root, '.venv'));
    if (py && fs.existsSync(planner) && fs.existsSync(path.join(data, 'steps.json')) && fs.existsSync(path.join(data, 'model', 'parts.json'))) return { planner, python: py };
  }
  return null;
}

/** Create (not start) the server. dist: built player, data: folder with model/ and the steps files, hosts: more names it may be called by. */
export function createServer({ dist = path.join(here, 'dist'), data, readOnly = false, python = null, hosts = [], log = () => {} } = {}) {
  dist = path.resolve(dist);
  data = path.resolve(data);
  const check = { state: null };                         // the last or running measurement: { running, since, seconds, ok, says }
  /** Start "plan_steps.py <data> --as-it-stands" in the background. -> null, or why not. It writes steps.json; the page follows the file. */
  function startCheck() {
    const run = checker(data, python);
    if (!run) return 'the planner is not there: it needs tools/plan_steps.py beside the player and a Python (.venv, the active environment, or --python)';
    if (check.state && check.state.running) return 'it is measuring already';
    const t0 = Date.now(), lines = [];
    check.state = { running: true, since: t0, seconds: 0, ok: null, says: '' };
    const done = (ok, says) => { check.state = { running: false, since: t0, seconds: Math.round((Date.now() - t0) / 1000), ok, says }; log(`check: ${ok ? 'done' : 'failed'} after ${check.state.seconds} s. ${says}`); };
    const p = spawn(run.python, [run.planner, data, '--as-it-stands'], { windowsHide: true });
    const read = (b) => { lines.push(...String(b).split(/\r?\n/).filter((l) => l.trim())); };
    p.stdout.on('data', read);
    p.stderr.on('data', read);
    p.on('error', (e) => done(false, String(e.message || e)));
    p.on('close', (code) => { if (check.state.running) done(code === 0, code === 0 ? (lines.filter((l) => l.startsWith('result: ')).pop() || '').slice(8) : lines.slice(-3).join(' ').slice(0, 600)); });
    return null;
  }
  return http.createServer(async (req, res) => {
    try {
      for (const [k, v] of Object.entries(GUARD)) res.setHeader(k, v);
      if (!knownHost(req, hosts)) return json(res, 403, { ok: false, error: `this server is not called "${String(req.headers.host || '').slice(0, 100)}": open it as http://127.0.0.1:${req.socket.localPort}/` });
      let url, pathname;
      try { url = new URL(req.url, 'http://x'); pathname = decodeURIComponent(url.pathname); } catch { return json(res, 400, { ok: false, error: 'this address cannot be read' }); }
      // another web site open in the same browser must not write here (a page can POST to any address without asking)
      const reads = req.method === 'GET' || req.method === 'HEAD', from = req.headers.origin, site = req.headers['sec-fetch-site'];
      if (!reads && ((from && from.replace(/^https?:\/\//, '') !== req.headers.host) || (site && !['same-origin', 'none'].includes(site)))) return json(res, 403, { ok: false, error: 'this address takes changes only from its own page' });
      if (pathname === '/api/info') return json(res, 200, { ok: true, save: !readOnly, answers: !readOnly, exists: true, files: true, remarks: !readOnly, check: !readOnly && !!checker(data, python) });
      if (pathname === '/api/exists') {
        const rel = url.searchParams.get('path') || '';
        const file = rel.startsWith('data/') ? inside(data, rel.slice(5)) : null;
        if (!file) return json(res, 400, { ok: false, error: 'path must be data/<name>' });
        let st = null;
        try { st = fs.statSync(file); } catch { st = null; }
        return json(res, 200, { ok: true, exists: !!st && st.isFile(), mtime: st && st.isFile() ? Math.round(st.mtimeMs) : null });
      }
      if (pathname === '/api/steps' || pathname === '/api/answers') {
        if (req.method !== 'PUT' && req.method !== 'POST') return json(res, 405, { ok: false, error: 'use PUT' });
        if (readOnly) return json(res, 403, { ok: false, error: 'server is read-only' });
        const rel = url.searchParams.get('path') || '';
        const file = rel.startsWith('data/') && rel.toLowerCase().endsWith('.json') ? inside(data, rel.slice(5)) : null;
        if (!file) return json(res, 400, { ok: false, error: 'path must be data/<name>.json' });
        const r = saveText({ kind: pathname.slice(5), file, text: await readBody(req, FILE_MAX), base: url.searchParams.get('base'), force: url.searchParams.get('force') === '1', session: url.searchParams.get('session'), log, shown: path.relative(data, file) });
        const { code, ...rest } = r;
        return json(res, code, { ok: code === 200, ...rest });
      }
      if (pathname === '/api/files') {
        const files = {};
        for (const rel of url.searchParams.getAll('path').slice(0, 20)) {
          const file = rel.startsWith('data/') ? inside(data, rel.slice(5)) : null;
          if (file) files[rel] = mtimeOf(file);
        }
        return json(res, 200, { ok: true, files, check: check.state });
      }
      if (pathname === '/api/remarks') {
        if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'use POST' });
        if (readOnly) return json(res, 403, { ok: false, error: 'server is read-only' });
        const rel = url.searchParams.get('path') || '';
        const file = rel.startsWith('data/') && /(^|\/)review\/remarks\.json$/.test(rel.slice(5)) ? inside(data, rel.slice(5)) : null;
        if (!file || !fs.existsSync(path.resolve(file, '../..'))) return json(res, 400, { ok: false, error: 'path must be data/review/remarks.json' });
        let op;
        const body = await readBody(req, REMARK_MAX);
        try { op = JSON.parse(body); } catch (e) { return json(res, 400, { ok: false, error: 'not JSON: ' + e.message }); }
        try {
          const r = saveRemark(file, op);
          log(`remark ${r.remark.id} (${op.do})`);
          return json(res, 200, { ok: true, mtime: r.mtime, remark: r.remark, doc: r.doc });
        } catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
      }
      if (pathname === '/api/check') {
        if (req.method === 'POST') {
          if (readOnly) return json(res, 403, { ok: false, error: 'server is read-only' });
          const why = startCheck();
          if (why) return json(res, 409, { ok: false, error: why });
        } else if (!reads) return json(res, 405, { ok: false, error: 'use GET or POST' });
        return json(res, 200, { ok: true, check: check.state });
      }
      if (!reads) return json(res, 405, { ok: false, error: 'method not allowed' });
      if (pathname.startsWith('/data/')) {
        const file = inside(data, pathname.slice(6));
        if (!file) { res.writeHead(403); res.end(); return; }
        // a manual may come from somebody else: a page or drawing that lies in its folder runs no script that could call this server
        if (/\.(html?|svg|xml|xhtml)$/i.test(file)) res.setHeader('content-security-policy', GUARD['content-security-policy'] + '; sandbox');
        return sendFile(req, res, file, false);
      }
      const file = inside(dist, pathname === '/' ? 'index.html' : pathname.slice(1));
      if (!file) { res.writeHead(403); res.end(); return; }
      if (pathname === '/' && url.searchParams.get('embed') === '1' && url.searchParams.get('capture') !== '1') res.setHeader('content-security-policy', IN_A_FRAME);
      return sendFile(req, res, file, false);
    } catch (e) {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      const refused = e instanceof Refuse;
      if (refused) res.setHeader('connection', 'close');
      json(res, refused ? e.code : 500, { ok: false, error: String((e && e.message) || e) });
    }
  });
}

const isLoopback = (host) => host === 'localhost' || host === '::1' || (net.isIPv4(host) && host.startsWith('127.'));
const isEvery = (host) => host === '0.0.0.0' || host === '::';
const asHost = (name) => (net.isIPv6(name) ? `[${name}]` : name.toLowerCase());

/** Start on a port (0 = any free port); resolves to { server, port, url }. */
export function listen(server, port = 0, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const p = server.address().port;
      resolve({ server, port: p, url: `http://${isEvery(host) ? '127.0.0.1' : asHost(host)}:${p}` });
    });
  });
}

/** The command that installs the npm packages of a folder of this project, as it is typed from where the person is. */
export function npmIn(dir, what = 'ci') {
  let rel = path.relative(process.cwd(), dir) || '.';
  if (rel.startsWith('..')) rel = dir;
  return `npm --prefix ${/\s/.test(rel) ? `"${rel}"` : rel} ${what}`;
}

/** Build player/dist when it is missing or older than player/src. -> null, or one sentence that says what to do. */
export function buildPlayer(say = () => {}) {
  const src = path.join(here, 'src'), built = path.join(here, 'dist', 'player.js');
  const there = fs.existsSync(built) && fs.existsSync(path.join(here, 'dist', 'index.html'));
  const files = fs.existsSync(src) ? [path.join(here, 'build.mjs'), ...fs.readdirSync(src, { recursive: true }).map((f) => path.join(src, f))].filter((f) => fs.existsSync(f)) : [];
  if (there && !files.some((f) => fs.statSync(f).mtimeMs > fs.statSync(built).mtimeMs)) return null;
  if (!files.length || !fs.existsSync(path.join(here, 'node_modules', 'esbuild'))) return there ? null : `the page is not built (player/dist is missing). Run this once: ${npmIn(here)}`;
  const r = spawnSync(process.execPath, [path.join(here, 'build.mjs')], { cwd: here, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  if (r.status !== 0) return `building the page failed, see above. To try again: ${npmIn(here, 'run build')}`;
  say(there ? 'player/src is newer than player/dist: built the page again' : 'built the page (player/dist)');
  return null;
}

// ---------------------------------------------------------------- command line
/** Is this file (its import.meta.url) the program that was started, and not imported? Also when its folder is reached through a link. */
export const started = (url) => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(url)); } catch { return false; } };
if (started(import.meta.url)) {
  const fail = (msg) => { console.error('serve: ' + msg); process.exit(1); };
  const VALUE = ['data', 'steps', 'port', 'host', 'allow', 'python'], FLAG = ['read-only', 'write', 'help'];
  const o = {};
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i], n = a.startsWith('--') ? a.slice(2) : '';
    if (FLAG.includes(n)) o[n] = true;
    else if (!VALUE.includes(n)) fail(`unknown option "${a}"; --help lists them`);      // a misspelt --read-only must not be passed over
    else if (i + 1 >= process.argv.length || process.argv[i + 1].startsWith('--')) { if (n === 'data') break; fail(`--${n} wants a value`); } else o[n] = process.argv[++i];
  }
  if (o.help) {
    const top = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/);
    console.log(top.slice(0, top.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(0);
  }
  if (!o.data) fail('say which manual: --data <work folder with model/ and steps.json>, for example --data work/turntable');
  const data = path.resolve(o.data);
  if (!fs.existsSync(data) || !fs.statSync(data).isDirectory()) fail(`the data folder ${data} does not exist`);
  const steps = o.steps || 'steps.json';

  // on the network: called by which names, and may the others save
  const host = o.host || '127.0.0.1', open = !isLoopback(host);
  const names = String(o.allow || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => asHost(x.replace(/^\[(.*)\]$/, '$1')));
  const strange = names.find((x) => !/^(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9._-]*[a-z0-9])?)$/.test(x));
  if (strange) fail(`--allow wants addresses or names without a port, like 192.168.1.20 or my-pc.local, got "${strange}"`);
  if (!open && (names.length || o.write)) fail(`--${o.write ? 'write' : 'allow'} goes with --host 0.0.0.0: without it only this computer reaches the server`);
  if (open && !isEvery(host)) names.push(asHost(host));
  if (open && !names.length) {
    const home = (a) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : 2);       // the likely one first; 169.254: an adapter without a network
    const mine = Object.values(os.networkInterfaces()).flat().filter((x) => x && x.family === 'IPv4' && !x.internal && !x.address.startsWith('169.254.')).map((x) => x.address).sort((a, b) => home(a) - home(b));
    fail(`--host ${host} opens the server to the network: say by which address it is called there, for example --allow ${mine[0] || '192.168.1.20'}${mine.length > 1 ? ` (this computer has ${mine.join(', ')})` : ''}`);
  }
  if (o['read-only'] && o.write) fail('--read-only and --write contradict each other');
  const readOnly = !!o['read-only'] || (open && !o.write);

  const port = /^\d+$/.test(o.port ?? '8130') ? Number(o.port ?? 8130) : NaN;
  if (!(port < 65536)) fail(`--port wants a number from 0 to 65535 (0 = any free port), got "${o.port}"`);
  const why = buildPlayer((m) => console.log(m));
  if (why) fail(why);
  if (!fs.existsSync(path.join(data, steps))) console.warn(`warning: ${path.join(data, steps)} does not exist (yet)`);
  const server = createServer({ data, readOnly, hosts: names, python: o.python || null, log: (m) => console.log(new Date().toLocaleTimeString() + '  ' + m) });
  listen(server, port, host).then(({ url, port: p }) => {
    const q = '?steps=data/' + encodeURIComponent(steps);
    console.log('data folder : ' + data);
    for (const at of open ? [...(isEvery(host) ? [url] : []), ...names.map((n) => `http://${n}:${p}`)] : [url]) {
      console.log('read        : ' + at + '/' + q);
      console.log('review      : ' + at + '/' + q + '&review=1');
    }
    if (open) console.log(`Everybody on this network can read the whole data folder${readOnly ? '' : ' and save changes'}. There is no password.`);
    if (readOnly) console.log(`Nobody can save${open && !o['read-only'] ? ' (--write allows it)' : ''}: the review page offers a download.`);
    console.log('Ctrl+C stops the server.');
  }).catch((e) => fail(e && e.code === 'EADDRINUSE' ? `port ${port} is taken by another program (another player?): choose one with --port <number>, or --port 0 for any free port`
    : e && e.code === 'EADDRNOTAVAIL' ? `this computer has no address ${host}` : String((e && e.message) || e)));
}
