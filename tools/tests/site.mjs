// A small web site for the tests of what a reader gets: folders of files, handed out as an ordinary host does it (marks for every file,
// "the same as before" when it is asked with them, and ten minutes in the browser's own store). It can be told to fail in the ways a net fails.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

/**
 * root: its folder. -> { url, asked, fail, short, before, into, marks, start(), stop() }
 *   asked   what was asked for: [{ path, status }]
 *   fail    { hang, cut, gone, over }: patterns of addresses that are never answered, break off in the middle, are not there (404), or not any more (410)
 *   short   a pattern of addresses that a browser has to ask for again each time, as if their ten minutes were over
 *   before  called with the address before a file is read: a test can change the site in the middle of a visit
 *   into    called with the address and the text of a page: what it gives is sent instead, without marks, as a host does that writes something into every page
 *   marks   false: a server that gives its files no marks
 */
export async function webSite(root) {
  const site = { asked: [], fail: {}, short: null, before: null, into: null, marks: true };
  const open = new Set();
  const is = (what, p) => site.fail[what] && site.fail[what].test(p);
  const answer = (req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (site.before) site.before(p);
    const say = (status, head = {}, body = undefined) => { site.asked.push({ path: p, status }); res.writeHead(status, head); res.end(body); };
    if (is('hang', p)) { site.asked.push({ path: p, status: 0 }); return; }
    const file = path.join(root, p.endsWith('/') ? p + 'index.html' : p);
    let st = null;
    try { st = fs.statSync(file); } catch { /* said below */ }
    if (st && st.isDirectory()) { say(301, { location: p + '/' }); return; }
    if (!st || is('gone', p) || is('over', p)) { say(is('over', p) ? 410 : 404, { 'content-type': 'text/html' }, '<h1>Not found</h1>'); return; }
    const into = site.into && file.endsWith('.html'), marks = site.marks && !into ? { etag: `"${Math.round(st.mtimeMs * 1000).toString(36)}-${st.size}"`, 'last-modified': st.mtime.toUTCString() } : {};
    const head = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': site.short && site.short.test(p) ? 'no-cache' : 'max-age=600', ...marks };
    if (marks.etag && req.headers['if-none-match'] === marks.etag) { say(304, head); return; }
    const bytes = into ? Buffer.from(site.into(p, fs.readFileSync(file, 'utf8'))) : fs.readFileSync(file);
    if (is('cut', p)) {
      site.asked.push({ path: p, status: -1 });
      res.writeHead(200, { ...head, 'content-length': bytes.length });
      res.write(bytes.subarray(0, bytes.length >> 1), () => setTimeout(() => res.destroy(), 50));
      return;
    }
    say(200, { ...head, 'content-length': bytes.length }, bytes);
  };
  let server = null, port = 0;
  site.start = () => new Promise((yes, no) => {
    server = http.createServer(answer);
    server.on('connection', (s) => { open.add(s); s.on('close', () => open.delete(s)); });
    server.once('error', no);
    server.listen(port, '127.0.0.1', () => { port = server.address().port; site.port = port; site.url = `http://127.0.0.1:${port}`; yes(site); });
  });
  site.stop = () => new Promise((yes) => { server.close(yes); for (const s of open) s.destroy(); });
  return site.start();
}
