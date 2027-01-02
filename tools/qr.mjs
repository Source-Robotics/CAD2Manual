// QR codes (ISO/IEC 18004) for the PDF and the video: a text in, the black and white modules or an SVG picture out.
//
//   qrModules(text)           the code as rows of true (black) and false, without the quiet zone
//   qrSvg(text, { size })     a picture of it with the quiet zone; size: how wide, any CSS length ("22mm", "320px")
//   qrWidth(text, least)      how wide in mm it has to be printed so that a phone reads it: "least", or more when it is dense
//
// Written here because it is short, and only what a web address needs: the text goes in as UTF-8 bytes, the error correction is
// always M (15 % of the code may be dirty or worn), the version is the smallest one that holds the text, up to 2331 bytes.
// tools/test_print.mjs keeps a check sum over codes of all 40 versions. Another program (ZXing) has read every one of them, and a
// second one (OpenCV) those up to version 16, which hold addresses of up to 450 letters.

const EC_BYTES = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];   // in each block, for versions 1 to 40 at level M
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
const QUIET = 4;                                     // modules of white around the code: a reader needs them
const LEAST_MODULE = 0.5;                            // mm: what a phone still reads from a home printer's page

/** The modules of a version that hold data and error correction: all but the patterns and the two kinds of notes. */
function roomOf(version) {
  const marks = version === 1 ? 0 : Math.floor(version / 7) + 2;
  return (16 * version + 128) * version + 64 - (marks ? (25 * marks - 10) * marks - 55 : 0) - (version >= 7 ? 36 : 0);
}
const dataBytes = (version) => Math.floor(roomOf(version) / 8) - EC_BYTES[version - 1] * BLOCKS[version - 1];

/** Where the middles of the small squares lie, across and down. */
function marksOf(version) {
  if (version === 1) return [];
  const n = Math.floor(version / 7) + 2, last = 4 * version + 10, gap = version === 32 ? 26 : Math.ceil((4 * version + 4) / (2 * n - 2)) * 2;
  return [6, ...Array.from({ length: n - 1 }, (_, k) => last - (n - 2 - k) * gap)];
}

// ---- error correction: Reed-Solomon over the field of 256 numbers with x^8 + x^4 + x^3 + x^2 + 1
const EXP = new Uint8Array(510), LOG = new Uint8Array(256);
for (let k = 0, x = 1; k < 255; k++) { EXP[k] = EXP[k + 255] = x; LOG[x] = k; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function correction(data, n) {
  let gen = [1];
  for (let k = 0; k < n; k++) gen = [...gen, 0].map((c, i) => c ^ (i ? times(gen[i - 1], EXP[k]) : 0));
  const rest = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) for (let k = 0; k <= n; k++) rest[i + k] ^= times(gen[k], f); }
  return rest.slice(data.length);
}

/** All bytes in the order they are drawn: the text with its length, filled up, cut into blocks, the blocks dealt out in turns. */
function bytesOf(text, version) {
  const room = dataBytes(version), bits = [], put = (value, n) => { for (let k = n - 1; k >= 0; k--) bits.push((value >> k) & 1); };
  put(4, 4);                                         // "bytes follow"
  put(text.length, version < 10 ? 8 : 16);
  for (const b of text) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let k = 0; k < bits.length; k += 8) data.push(parseInt(bits.slice(k, k + 8).join(''), 2));
  for (let k = 0; data.length < room; k++) data.push(k % 2 ? 0x11 : 0xec);
  const n = BLOCKS[version - 1], ec = EC_BYTES[version - 1], short = Math.floor(room / n), longer = room % n;      // the last blocks hold one byte more
  const blocks = Array.from({ length: n }, (_, k) => { const from = k * short + Math.max(0, k - (n - longer)); return data.slice(from, from + short + (k >= n - longer ? 1 : 0)); });
  const ends = blocks.map((b) => correction(b, ec)), out = [];
  for (let k = 0; k <= short; k++) for (const b of blocks) if (k < b.length) out.push(b[k]);
  for (let k = 0; k < ec; k++) for (const b of ends) out.push(b[k]);
  return out;
}

const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
  (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

/** How hard a code is to read, by the four rules of the standard: of the eight masks the one with the lowest sum is used. */
function penalty(m) {
  const n = m.length;
  let sum = 0, black = 0;
  for (const at of [(a, b) => m[a][b], (a, b) => m[b][a]]) for (let a = 0; a < n; a++) {
    let run = 1, bits = 0;
    for (let b = 0; b < n; b++) {
      const on = at(a, b);
      if (b && on === at(a, b - 1)) { run++; if (run === 5) sum += 3; else if (run > 5) sum++; } else run = 1;
      bits = ((bits << 1) | (on ? 1 : 0)) & 0x7ff;
      if (b >= 10 && (bits === 0x5d0 || bits === 0x05d)) sum += 40;          // looks like one of the three big squares
    }
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (m[y][x]) black++;
    if (x && y && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) sum += 3;
  }
  return sum + 10 * Math.floor(Math.abs(black * 20 - n * n * 10) / (n * n));
}

/** A note of a few bits with its own check bits behind it (BCH): which mask, which version. */
function checked(value, bits, poly) {
  let rest = value << bits;
  for (let k = 31 - Math.clz32(rest || 1); k >= bits; k--) if (rest & (1 << k)) rest ^= poly << (k - bits);
  return (value << bits) | rest;
}

/** The code of a text: rows of true (black) and false, without the quiet zone. mask: one of the eight, else the best. */
export function qrModules(text, mask = -1) {
  const bytes = new TextEncoder().encode(String(text));
  let version = 1;
  while (version <= 40 && dataBytes(version) * 8 < 4 + (version < 10 ? 8 : 16) + bytes.length * 8) version++;
  if (version > 40) throw new Error(`a text of ${bytes.length} bytes is too long for a QR code`);
  const n = 17 + 4 * version, m = Array.from({ length: n }, () => new Array(n).fill(false)), fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y][x] = !!on; fixed[y][x] = true; } };
  for (let k = 0; k < n; k++) { set(6, k, k % 2 === 0); set(k, 6, k % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  const marks = marksOf(version), end = marks.length - 1;
  marks.forEach((cy, i) => marks.forEach((cx, k) => {
    if ((i === 0 && k === 0) || (i === 0 && k === end) || (i === end && k === 0)) return;      // the big squares are there
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const note = (k) => {                                // which mask, twice
    const bits = checked(k, 10, 0x537) ^ 0x5412, bit = (i) => (bits >> i) & 1;      // level M is 0 in front of the mask
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, true);
  };
  note(0);
  if (version >= 7) { const bits = checked(version, 12, 0x1f25); for (let i = 0; i < 18; i++) { const a = n - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, (bits >> i) & 1); set(b, a, (bits >> i) & 1); } }
  const all = bytesOf(bytes, version);
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {    // up and down in columns two wide, past the line of the left column
    if (right === 6) right = 5;
    for (let v = 0; v < n; v++) for (let k = 0; k < 2; k++) {
      const x = right - k, y = ((right + 1) & 2) === 0 ? n - 1 - v : v;
      if (!fixed[y][x] && i < all.length * 8) { m[y][x] = ((all[i >> 3] >> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }
  const turn = (k) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASKS[k](x, y) === 0) m[y][x] = !m[y][x]; };
  let best = mask;
  if (best < 0) {
    let least = Infinity;
    for (let k = 0; k < 8; k++) { turn(k); note(k); const p = penalty(m); if (p < least) { least = p; best = k; } turn(k); }
  }
  turn(best); note(best);
  return m;
}

/** How wide in mm the picture of a code is printed: `least`, or wider when its modules would be too small to read. */
export const qrWidth = (text, least) => Math.max(least, (qrModules(text).length + 2 * QUIET) * LEAST_MODULE);

/** The code as an SVG picture, black on white with its quiet zone: one single path, so that no viewer draws seams between the modules. */
export function qrSvg(text, { size = '', cls = '', label = '' } = {}) {
  const m = qrModules(text), n = m.length + 2 * QUIET, runs = [];
  m.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x]) { const from = x; while (row[x + 1]) x++; runs.push(`M${from + QUIET} ${y + QUIET}h${x + 1 - from}v1h${from - x - 1}z`); } });
  const safe = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}"${size ? ` width="${safe(size)}" height="${safe(size)}"` : ''}${cls ? ` class="${safe(cls)}"` : ''}${label ? ` role="img" aria-label="${safe(label)}"` : ''} shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#000" d="${runs.join('')}"/></svg>`;
}
