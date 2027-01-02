// What the tools that film a manual share (make_video.mjs, make_clips.mjs): the player as a camera, the way of a frame from its page
// to ffmpeg, and the check of a finished file.
//
//   const film = await openFilm({ data, stepsFile, ss, draft, headed, query })     a local server and a browser; query: what the
//                                                                           address of the player gets besides, for a language (language.mjs)
//   const cam = await film.camera({ W, H, stage, dpr })                     a page with the player that draws frames of W x H;
//                                                                           several can work side by side
//   cam.route.w = [film.sink(file, 'mp4', { W, H, fps, crf })]              where the frames go that are sent to "w"
//   await cam.play('hold', 'card', 30, 'w')                                 see window.__video below for what there is to play
//   await film.close()                                                      ends the browser, the server and every ffmpeg still running
//
// Nothing is recorded from a screen and nothing depends on how fast this PC is. The graphics card of a PC can draw a few pixels of the
// same picture differently from one time to the next (measured on the PC this was written on: up to 13 pixels, in about one drawing of a
// hundred, on some steps). So every frame is drawn twice and taken only when both drawings are the same; if not it is drawn again. The
// same goes for the part pictures and the pictures on the cards. draft: everything is drawn once.
// Where a pixel changes every other time, two drawings agree by chance. That is the doing of the driver, not of the card: on that PC it
// happened with Direct3D 11 and 12, and hardly ever with OpenGL (1 of 4400 drawings, and 1 of 90). So on Windows the browser is asked for
// OpenGL here, and takes what it likes when that is not there (see start below).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer, listen, npmIn } from '../player/serve.mjs';
import { say } from '../player/src/lang.js';
import { launch } from './browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// ------------------------------------------------------------------ small things
export const safe = (s) => String(s).replace(/[^\w.-]+/g, '_');
export const clock = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s % 60).padStart(2, '0'); };
/** An error as a sentence: one of a page comes with the name of the call before it and the lines of the page behind it. */
export const said = (e) => { const t = String((e && e.message) || e), m = /^page\.evaluate: (?:Error: )?([^]*?)(?:\n +at [^]*)?$/.exec(t); return m ? m[1] : t; };
export const mb = (bytes) => (bytes / 1048576).toFixed(1) + ' MB';

/** The steps that --only (ids, numbers from 1, ranges) and --chapter name, in the order of the manual. */
export function chooseSteps(all, { only = '', chapter = '' } = {}) {
  let list = all;
  if (chapter) { list = list.filter((s) => s.chapter === chapter); if (!list.length) throw new Error(`no steps in chapter "${chapter}" (chapters: ${[...new Set(all.map((s) => s.chapter))].join(', ')})`); }
  if (!only) return list;
  const picked = new Set();
  for (const tok of only.split(',').map((s) => s.trim()).filter(Boolean)) {
    const byId = all.find((s) => s.id === tok);
    const range = /^(\d+)(?:-(\d+))?$/.exec(tok);
    if (byId) picked.add(byId.index);
    else if (range) { const a = +range[1], b = +(range[2] || range[1]); for (let k = a; k <= b; k++) { if (k < 1 || k > all.length) throw new Error(`--only: there is no step ${k} (1..${all.length})`); picked.add(k - 1); } }
    else throw new Error(`--only: no step "${tok}"`);
  }
  list = list.filter((s) => picked.has(s.index));
  if (!list.length) throw new Error('--only and --chapter together leave no steps');
  return list;
}

/** The name of a manual: the one that is given, "title" of its steps file, the name of the CAD assembly, else the name of its folder. */
export function titleOf(data, stepsFile, doc, given = '') {
  let title = given || (typeof doc.title === 'string' && doc.title) || '';
  if (!title) {
    try { const parts = JSON.parse(fs.readFileSync(path.resolve(data, path.dirname(stepsFile), path.dirname(doc.model || 'model/model.glb'), 'parts.json'), 'utf8')); title = String(parts.source || '').split(/[\\/]/).pop().replace(/\.[a-z0-9_]+$/i, '').replace(/[\s_-]+assembly$/i, '').trim(); } catch { title = ''; }
  }
  return title || path.basename(data);
}

// what the panel, the cards and the clips look alike in: the colours, and the mark of a step that nobody has checked yet
export const TONES = '--accent:#f26b1d;--accent-ink:#b84a08;--ink:#1a1d21;--muted:#5b6470;--rule:#dde1e6;--stage:#eef0f2;--tile:#f4f5f7;--warn-bg:#fff4e5;--warn-ink:#8a4b00;--warn-rule:#e9b77a';
export const TAG_CSS = `.tag{position:absolute;left:calc(26*var(--u));top:calc(24*var(--u));padding:calc(7*var(--u)) calc(20*var(--u));border-radius:calc(26*var(--u));background:var(--warn-bg);border:calc(2*var(--u)) solid var(--warn-rule);color:var(--warn-ink);font-size:calc(25*var(--u));font-weight:600;white-space:nowrap}
.tag b{letter-spacing:.07em;text-transform:uppercase;margin-right:.55em}`;
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const tagHtml = () => `<div class="tag"><b>${esc(say('Proposal'))}</b>${esc(say('not checked yet'))}</div>`;

// ------------------------------------------------------------------ ffmpeg
/** The ffmpeg to use: the one that is named, FFMPEG_PATH, else the one of the npm package. webm: it has to be able to write that too. */
export function findFfmpeg(given, webm = false) {
  const named = given || process.env.FFMPEG_PATH;
  let p = null;
  if (named) { if (!fs.existsSync(named)) throw new Error(`ffmpeg not found at ${named}`); p = path.resolve(named); }
  else {
    try { p = require('ffmpeg-static'); } catch { p = null; }
    if (!p || !fs.existsSync(p)) throw new Error(`no ffmpeg. Run this once: ${npmIn(here)} (it brings the package ffmpeg-static), or name one with --ffmpeg <file>`);
  }
  const r = spawnSync(p, ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`${p} does not run: ${(r.stderr || r.error || '').toString().slice(0, 300)}`);
  if (!/\blibx264\b/.test(r.stdout)) throw new Error(`${p} has no libx264 encoder`);
  if (webm && !/\blibvpx-vp9\b/.test(r.stdout)) throw new Error(`${p} has no libvpx-vp9 encoder, which WebM files need`);
  return p;
}
export const ffprobe = (() => { try { const p = require('@ffprobe-installer/ffprobe').path; return fs.existsSync(p) ? p : null; } catch { return null; } })();

/** What a finished file really is, read with ffprobe; null when there is no ffprobe. */
export function probe(file) {
  if (!ffprobe) return null;
  const r = spawnSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries',
    'stream=codec_name,profile,level,pix_fmt,width,height,r_frame_rate,avg_frame_rate,nb_read_packets,color_space,color_range:format=duration,size,format_name', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe could not read ${file}: ${(r.stderr || '').trim()}`);
  const j = JSON.parse(r.stdout);
  const s = (j.streams || [])[0] || {};
  return { codec: s.codec_name, profile: s.profile, level: s.level, pixelFormat: s.pix_fmt, width: s.width, height: s.height, frameRate: s.r_frame_rate, averageFrameRate: s.avg_frame_rate,
    frames: Number(s.nb_read_packets), colourSpace: s.color_space, colourRange: s.color_range, seconds: Number(j.format && j.format.duration), bytes: Number(j.format && j.format.size) };
}

/** Stop when a file is not what was asked for: its codec, size, frame rate and number of frames. -> what it is */
export function checkFile(file, { W, H, fps, frames, codec = 'h264' }) {
  const facts = probe(file), want = { codec, pixelFormat: 'yuv420p', width: W, height: H, frameRate: `${fps}/1` };
  if (!facts) return null;
  for (const k of Object.keys(want)) if (facts[k] !== want[k]) throw new Error(`${path.basename(file)}: ${k} is ${facts[k]}, expected ${want[k]}`);
  if (facts.frames !== frames) throw new Error(`${path.basename(file)}: holds ${facts.frames} frames, expected ${frames}`);
  return facts;
}

export class Sink {
  /**
   * One ffmpeg that takes raw RGBA frames on its standard input and writes one file, as <file>.part until it is complete.
   * kind: 'mp4', 'webm', or 'raw': every pixel as it came, for a file that is made from this one.
   * threads: how many the encoder may use, when several files are written side by side. 0: as it likes.
   */
  constructor(file, kind, { ffmpeg, W, H, fps, crf = 18, threads = 0 }) {
    this.file = file;
    this.part = file + '.part';
    this.frames = 0;
    this.log = '';
    this.code = null;
    this.over = false;
    const colour = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
    const codec = kind === 'raw' ? ['-c:v', 'libx264rgb', '-preset', 'ultrafast', '-qp', '0', '-f', 'matroska'] : kind === 'webm'
      ? ['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-g', String(fps * 4), '-f', 'webm']
      // H.264 as every player and video site takes it: High profile, 4:2:0, two B-frames, a key frame every two seconds, index at the front
      : ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-profile:v', 'high', '-bf', '2', '-g', String(fps * 2), '-movflags', '+faststart', '-f', 'mp4'];
    const a = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-f', 'rawvideo', '-pix_fmt', 'rgba', '-video_size', `${W}x${H}`, '-framerate', String(fps), '-i', 'pipe:0',
      '-an', ...(kind === 'raw' ? [] : ['-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p']),
      ...codec, ...(threads ? ['-threads', String(threads)] : []), ...(kind === 'raw' ? [] : colour), '-r', String(fps), '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', this.part];
    this.proc = spawn(ffmpeg, a, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    this.proc.stderr.on('data', (d) => { this.log = (this.log + d).slice(-3000); });
    this.proc.stdin.on('error', () => { /* reported through the exit code */ });
    this.gone = new Promise((done) => {
      this.proc.on('error', (e) => { this.log += String(e); this.code = -1; done(); });
      this.proc.on('close', (code) => { this.code = code == null ? -1 : code; done(); });
    });
  }
  stopped() { return new Error(`ffmpeg stopped while writing ${path.basename(this.file)} (exit code ${this.code}): ${this.log.trim() || 'no message'}`); }
  async write(buf, repeat) {
    for (let k = 0; k < repeat; k++) {
      if (this.code !== null) throw this.stopped();
      // wait until ffmpeg has taken the frame: the buffer is the tool's one frame and changes with the next
      await Promise.race([new Promise((ok) => this.proc.stdin.write(buf, () => ok())), this.gone]);
      if (this.code !== null) throw this.stopped();
      this.frames++;
    }
  }
  async close() {
    this.proc.stdin.end();
    await this.gone;
    if (this.code !== 0) throw this.stopped();
    this.over = true;
    try { fs.renameSync(this.part, this.file); } catch (e) {
      throw new Error(`the finished video could not be put in place as ${this.file} (${e.code || e.message}; is the old file open in a player?). It is complete, as ${this.part}`);
    }
  }
  async kill() {
    try { this.proc.stdin.destroy(); this.proc.kill(); } catch { /* already gone */ }
    await this.gone;
    this.over = true;
    try { fs.rmSync(this.part, { force: true }); } catch { /* nothing to remove */ }
  }
}

// ------------------------------------------------------------------ the compositor, run inside the player page
// One canvas of the frame size. A frame is: the 3D canvas of the player in its place, then a picture laid over it (the panel of
// the video, see-through where the 3D view is), or none (null). The pixels go to this tool by HTTP on the same origin, straight into ffmpeg.
function compositor(o) {
  const P = window.__player;
  const gl = document.querySelector('#gl');
  const comp = new OffscreenCanvas(o.W, o.H);
  const ctx = comp.getContext('2d', { alpha: false, willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  const pics = new Map();                           // name -> ImageBitmap or OffscreenCanvas of the frame size
  const ease = (x) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * x * (x * (x * 6 - 15) + 10); };
  const pic = (name) => { const p = pics.get(name); if (!p) throw new Error('no picture "' + name + '"'); return p; };
  // Frames are sent packed, without loss: Chromium uploads only about 35 MB a second, and a raw frame is 8 MB.
  // Words of 32 bits: 0x80000000 | n, pixel = n times that pixel; 0x40000000 | n = n pixels as in the frame sent before;
  // n, n pixels = as they come. The tool unpacks into the frame it holds; a check sum over the whole frame goes along
  // with every still and every sixteenth moving frame.
  const N = o.W * o.H;
  const prev = new Uint32Array(N);
  const enc = new Uint32Array(N + (N >> 1) + 16);
  function pack(src) {
    let n = 0, i = 0;
    while (i < N) {
      const v = src[i];
      let j = i + 1;
      if (v === prev[i]) { while (j < N && src[j] === prev[j]) j++; if (j - i >= 3) { enc[n++] = 0x40000000 | (j - i); i = j; continue; } j = i + 1; }
      while (j < N && src[j] === v) j++;
      if (j - i >= 3) { enc[n++] = 0x80000000 | (j - i); enc[n++] = v; i = j; continue; }
      const s = i;
      i = j;
      while (i < N) {
        const x = src[i];
        if (i + 2 < N && ((src[i + 1] === x && src[i + 2] === x) || (x === prev[i] && src[i + 1] === prev[i + 1] && src[i + 2] === prev[i + 2]))) break;
        i++;
      }
      enc[n++] = i - s;
      enc.set(src.subarray(s, i), n);
      n += i - s;
    }
    return n;
  }
  const sum = (a) => { let h = 0x811c9dc5; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 0x01000193); return h >>> 0; };
  let sent = 0;
  const grab = () => new Uint32Array(ctx.getImageData(0, 0, o.W, o.H).data.buffer);
  async function send(repeat, to, frame) {
    if (repeat < 1 || !to) return;
    const src = frame || grab();
    const n = pack(src);
    prev.set(src);
    const check = repeat > 1 || sent++ % 16 === 0 ? '&sum=' + sum(src) : '';
    const r = await fetch(o.at + 'frame?repeat=' + repeat + '&to=' + to + check, { method: 'POST', body: enc.subarray(0, n) });
    if (!r.ok) throw new Error('the frame was not accepted: ' + (await r.text()));
  }
  function once(i, t, panel) {
    P.seek(i, t);
    if (gl.width !== o.sw || gl.height !== o.sh) throw new Error('the 3D canvas is ' + gl.width + 'x' + gl.height + ', expected ' + o.sw + 'x' + o.sh);
    ctx.drawImage(gl, o.sx, o.sy);
    if (panel) ctx.drawImage(pic(panel), 0, 0);
    return grab();
  }
  const same = (a, b) => { for (let k = 0; k < N; k++) if (a[k] !== b[k]) return false; return true; };
  let again = 0;
  /** Step i at time t with its panel: drawn until two drawings in a row are the same picture. Returns its pixels. */
  function draw(i, t, panel) {
    let a = once(i, t, panel);
    if (o.draft) return a;
    for (let tries = 0; tries < 8; tries++) {
      const b = once(i, t, panel);
      if (same(a, b)) return b;
      again++;
      a = b;
    }
    throw new Error('step ' + (i + 1) + ' at time ' + t + ' came out differently every time it was drawn');
  }
  /** The frame as it stands, as a picture that can be kept. */
  function snap(name) {
    let c = pics.get(name);
    if (!(c instanceof OffscreenCanvas)) { c = new OffscreenCanvas(o.W, o.H); pics.set(name, c); }
    c.getContext('2d', { alpha: false }).drawImage(comp, 0, 0);
  }
  window.__video = {
    /** Fetch a picture made by the layout page and keep it under a name. */
    async load(name, v) {
      const r = await fetch(o.at + 'image/' + name + '?v=' + v);
      if (!r.ok) throw new Error('picture "' + name + '" could not be fetched');
      const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' });
      if (bmp.width !== o.W || bmp.height !== o.H) throw new Error('picture "' + name + '" is ' + bmp.width + 'x' + bmp.height + ', expected ' + o.W + 'x' + o.H);
      const old = pics.get(name);
      if (old && old.close) old.close();
      pics.set(name, bmp);
    },
    /** A still picture for a number of frames. */
    async hold(name, frames, to) { ctx.drawImage(pic(name), 0, 0); await send(frames, to); },
    /** Step i at time t with its panel, kept as a picture under a name (not sent). */
    still(i, t, panel, name) { draw(i, t, panel); snap(name); },
    /** Cross-fade from one kept picture to another. */
    async fade(a, b, frames, to) {
      for (let j = 1; j <= frames; j++) {
        ctx.globalAlpha = 1;
        ctx.drawImage(pic(a), 0, 0);
        ctx.globalAlpha = ease(j / (frames + 1));
        ctx.drawImage(pic(b), 0, 0);
        ctx.globalAlpha = 1;
        await send(1, to);
      }
    },
    /** Step i on its way from time a to time b in n frames; the last one is the picture of time b. */
    async move(i, a, b, n, panel, to) { for (let k = 1; k <= n; k++) await send(1, to, draw(i, a + (b - a) * k / n, panel)); },
    /**
     * One step: frames 1..n at t = k / n, then rest frames of the finished step. From the end of the motion on (moveEnd)
     * the picture no longer changes, so it is drawn once and repeated. Returns how many frames were drawn.
     * from > 0: the camera is not shown travelling. Up to that time the picture of that time stands still.
     */
    async step(i, n, moveEnd, rest, panel, to, keep, from) {
      let k = 1, drawn = 0, held = 0;
      if (from > 0) {
        while (held + 1 <= n && (held + 1) / n <= from && (held + 1) / n < moveEnd) held++;
        if (held > 0) { const f = draw(i, from, panel); drawn++; await send(held, to, f); k = held + 1; }
      }
      for (; k <= n && k / n < moveEnd; k++) { const f = draw(i, k / n, panel); drawn++; await send(1, to, f); }
      const f = draw(i, 1, panel);
      if (keep) snap(keep);
      await send(n - k + 1 + rest, to, f);
      return { drawn: drawn + 1, moving: k - 1, held, again };
    },
    /** Are two kept pictures the same, pixel for pixel? */
    alike(a, b) {
      const of = (name) => { ctx.drawImage(pic(name), 0, 0); return grab(); };
      return same(of(a), of(b));
    },
    /** A kept picture as a small file, base64: type 'image/webp' or 'image/png'. */
    async photo(name, type, quality) {
      const bytes = new Uint8Array(await (await pic(name).convertToBlob({ type, quality })).arrayBuffer());
      let s = '';
      for (let k = 0; k < bytes.length; k += 32768) s += String.fromCharCode(...bytes.subarray(k, k + 32768));
      return btoa(s);
    },
    /** How many frames had to be drawn once more because two drawings differed. */
    again: () => again,
    /** For checks: a hash of the frame as it is composed now. */
    async hash() {
      const d = ctx.getImageData(0, 0, o.W, o.H).data;
      const h = new Uint8Array(await crypto.subtle.digest('SHA-1', d));
      return [...h].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 12);
    },
  };
}

// ------------------------------------------------------------------ the server between the pages and the encoders
const sumOf = (a) => { let h = 0x811c9dc5; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 0x01000193); return h >>> 0; };
/** Unpack what a page sent (see pack above) into the frame it holds the changes to. */
function unpack(body, frame) {
  if (body.length % 4) throw new Error('a packed frame of ' + body.length + ' bytes');
  const src = body.byteOffset % 4 === 0 ? new Uint32Array(body.buffer, body.byteOffset, body.length / 4) : new Uint32Array(new Uint8Array(body).buffer);
  const n = frame.length, m = src.length;
  let i = 0, p = 0;
  while (i < m) {
    const t = src[i++];
    const c = t & 0x3fffffff;
    if (p + c > n) throw new Error('a packed frame is longer than a frame');
    if (t >= 0x80000000) { if (i >= m) throw new Error('a packed frame ends early'); frame.fill(src[i++], p, p + c); }
    else if (t < 0x40000000) { if (i + c > m) throw new Error('a packed frame ends early'); frame.set(src.subarray(i, i + c), p); i += c; }
    p += c;
  }
  if (p !== n) throw new Error('a packed frame holds ' + p + ' pixels, expected ' + n);
}

/** Start the server and the browser. ss: supersampling of the 3D view. -> { url, page, check, sink, camera, close } */
export async function openFilm({ data, stepsFile = 'steps.json', ss = 2, draft = false, headed = false, query = '' }) {
  const inner = createServer({ data, readOnly: true }), cameras = [], sinks = [], errors = [];
  const outer = http.createServer(async (req, res) => {
    if (!req.url.startsWith('/__video/')) { inner.emit('request', req, res); return; }
    try {                                            // /__video/<number of the camera>/image/<name> and /frame
      const u = new URL(req.url, 'http://x'), m = u.pathname.split('/').slice(2), cam = cameras[+m[0]];
      if (cam && m[1] === 'image') {
        const png = cam.images.get(decodeURIComponent(m[2] || ''));
        if (!png) { res.writeHead(404); res.end('no such picture'); return; }
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length, 'cache-control': 'no-store' });
        res.end(png);
        return;
      }
      if (cam && m[1] === 'frame' && req.method === 'POST') {
        const chunks = [];
        let n = 0;
        for await (const c of req) { chunks.push(c); n += c.length; }
        unpack(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, n), cam.frame);
        const want = u.searchParams.get('sum');
        if (want !== null && String(sumOf(cam.frame)) !== want) throw new Error('a frame arrived changed (check sum)');
        const repeat = Math.max(1, parseInt(u.searchParams.get('repeat'), 10) || 1);
        const to = [...new Set([...(u.searchParams.get('to') || '')].flatMap((k) => cam.route[k] || []))];
        await Promise.all(to.map((s) => s.write(cam.bytes, repeat)));
        res.writeHead(200); res.end('ok');
        return;
      }
      res.writeHead(404); res.end('not found');
    } catch (e) {
      res.writeHead(500); res.end(String(e && e.message || e));
    }
  });
  const { server, url } = await listen(outer);
  let browser = null, closed = false;
  const film = {
    url,
    /** A page whose errors stop the film (see check). */
    async page(who, viewport, dpr) {
      const page = await (await browser.newContext({ viewport, deviceScaleFactor: dpr })).newPage();
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`${who}: console: ${m.text()}`); });
      page.on('pageerror', (e) => errors.push(`${who}: page error: ${e.stack || e}`));
      page.on('requestfailed', (r) => errors.push(`${who}: request failed: ${r.url()} ${r.failure() ? r.failure().errorText : ''}`));
      page.on('response', (r) => { if (r.status() >= 400) errors.push(`${who}: HTTP ${r.status()}: ${r.url()}`); });
      return page;
    },
    check() { if (errors.length) throw new Error('a page reported errors:\n  ' + errors.join('\n  ')); },
    sink(file, kind, options) { const s = new Sink(file, kind, options); sinks.push(s); return s; },
    /**
     * A page with the player whose 3D view fills stage (x, y, w, h) of a frame of W x H pixels; dpr: its device pixel ratio.
     * -> { page, info, steps, manual, route, play, put, sure, picturesAgain }
     */
    async camera({ W, H, stage = { x: 0, y: 0, w: W, h: H }, dpr = 1 }) {
      const words = new Uint32Array(W * H);          // the frame as it stands: the page sends what changed
      const cam = { images: new Map(), route: {}, frame: words, bytes: Buffer.from(words.buffer), picturesAgain: 0 }, n = cameras.push(cam) - 1;
      const page = cam.page = await film.page('player', { width: stage.w / dpr, height: stage.h / dpr }, dpr);
      await page.goto(`${url}/?steps=data/${encodeURIComponent(stepsFile)}&capture=1&ss=${ss}${query}`);
      await page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 120000 });
      const startErr = await page.evaluate(() => window.__player.error);
      if (startErr) throw new Error('the player did not start: ' + startErr);
      if (!(await page.evaluate(() => ['describe', 'chapter', 'picture', 'forget', 'keepFree'].every((f) => typeof window.__player[f] === 'function')))) throw new Error('player/dist is older than this tool (window.__player.keepFree is missing): run "node build.mjs" in player/');
      const facts = await page.evaluate(() => ({ info: window.__player.info(), steps: window.__player.steps(), manual: window.__player.manual(), problems: window.__player.problems() }));
      if (facts.info.canvas[0] !== stage.w || facts.info.canvas[1] !== stage.h) throw new Error(`the 3D canvas is ${facts.info.canvas.join('x')}, expected ${stage.w}x${stage.h}`);
      const bad = facts.problems.filter((p) => p.level === 'error');
      if (bad.length) throw new Error('the steps file has errors:\n  ' + bad.map((p) => (p.step ? p.step + ': ' : '') + p.text).join('\n  '));
      film.check();
      await page.evaluate(compositor, { W, H, sx: stage.x, sy: stage.y, sw: stage.w, sh: stage.h, draft, at: `/__video/${n}/` });
      let version = 0;
      return Object.assign(cam, facts, {
        slow: /swiftshader|software|llvmpipe|basic render/i.test(facts.info.gpu) ? 'WebGL is running in software (slow): ' + facts.info.gpu : '',
        /** One of the functions of window.__video. */
        play: (what, ...a) => page.evaluate(([f, x]) => window.__video[f](...x), [what, a]),
        /** Keep a PNG of the size of the frame under a name, to lay over the 3D view or to hold. */
        async put(name, png) { cam.images.set(name, png); await cam.play('load', name, ++version); },
        /** Ask the player for something that holds pictures it draws (part pictures, card pictures): twice, until both answers are the same. */
        async sure(fn, a) {
          let x = JSON.stringify(await page.evaluate(fn, a));
          if (draft) return JSON.parse(x);
          for (let tries = 0; tries < 8; tries++) {
            await page.evaluate(() => window.__player.forget());
            const y = JSON.stringify(await page.evaluate(fn, a));
            if (x === y) return JSON.parse(y);
            cam.picturesAgain++;
            x = y;
          }
          throw new Error('a picture of the player came out differently every time it was drawn');
        },
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const s of sinks) if (!s.over) await s.kill();
      if (browser) { try { await browser.close(); } catch { /* already closed */ } }
      try { server.closeAllConnections(); server.close(); } catch { /* already closed */ }
    },
  };
  try { browser = await start(headed); } catch (e) { await film.close(); throw e; }
  return film;
}

/** The browser for a film. Panels and cards are pictures of a page: the graphics card does not draw text and edges quite the same every time
 * either (one picture in a hundred), so pages are drawn without it; the 3D view still is drawn with it. */
async function start(headed) {
  const open = (more = []) => launch(null, { headless: !headed, args: ['--disable-lcd-text', '--disable-gpu-rasterization', ...more] });
  if (process.platform !== 'win32') return open();
  const browser = await open(['--use-angle=gl']), page = await browser.newPage();
  const gpu = await page.evaluate(() => {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2'), x = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return gl ? String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
  }).catch(() => '');
  await page.close();
  if (/opengl/i.test(gpu) && !/swiftshader|software|llvmpipe|basic render|gdi generic/i.test(gpu)) return browser;
  await browser.close();
  return open();
}
