// Line drawings of screws, nuts, washers and other small hardware, straight from the meshes of the model: from the side and
// from above, in mm, so that a page printed at 100 % shows them at true size (tools/make_pdf.mjs, "Screws and small parts").
//
//   readShapes(file, ids)   the triangles of these units of a model.glb, in the units of the CAD (mm)
//   drawHardware(shape, { screw })   the two drawings of one of them, its length and its width
//   sameDrawing(a, b)       whether two of them look the same
//
// A drawing is what a draughtsman would draw: no perspective, the outline strong, inside it the edges that can be seen thin,
// nothing that is hidden. Nothing about the part is taken from its name: the axis is the line the part is round about, the
// head is the end that is wider, and of a screw without a head the end that has the drive.
import fs from 'node:fs';

const add = (a, b, k = 1) => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const RAD = Math.PI / 180;

// ------------------------------------------------------------------ the triangles of a unit
const NUMBERS = { 5120: [Int8Array, 127], 5121: [Uint8Array, 255], 5122: [Int16Array, 32767], 5123: [Uint16Array, 65535], 5125: [Uint32Array, 1], 5126: [Float32Array, 1] };
const WIDE = { SCALAR: 1, VEC3: 3 };

/** Units of a model.glb by their id: Map id -> { points: [[x, y, z]], normals, triangles: [[a, b, c]] }, turned as they lie in the assembly. */
export function readShapes(file, ids) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file} is no .glb file`);
  let doc = null, bin = null;
  for (let at = 12; at + 8 <= b.length;) {
    const n = b.readUInt32LE(at), what = b.readUInt32LE(at + 4), body = b.subarray(at + 8, at + 8 + n);
    if (what === 0x4e4f534a) doc = JSON.parse(body.toString('utf8')); else if (what === 0x004e4942 && !bin) bin = body;
    at += 8 + n;
  }
  const read = (k) => {                              // one list of numbers, as rows
    const a = doc.accessors[k], [Type, top] = NUMBERS[a.componentType], view = doc.bufferViews[a.bufferView], wide = WIDE[a.type], size = Type.BYTES_PER_ELEMENT;
    const step = view.byteStride || wide * size, from = (view.byteOffset || 0) + (a.byteOffset || 0), all = new Type(a.count * wide), bytes = new Uint8Array(all.buffer);
    for (let r = 0; r < a.count; r++) bytes.set(bin.subarray(from + r * step, from + r * step + wide * size), r * wide * size);
    return Array.from({ length: a.count }, (_, r) => Array.from({ length: wide }, (_x, c) => (a.normalized ? all[r * wide + c] / top : all[r * wide + c])));
  };
  const matrix = (n) => {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
    return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
      2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, ...t, 1];
  };
  const after = (a, c) => Array.from({ length: 16 }, (_, k) => { const col = k >> 2, row = k & 3; return a[row] * c[col * 4] + a[4 + row] * c[col * 4 + 1] + a[8 + row] * c[col * 4 + 2] + a[12 + row] * c[col * 4 + 3]; });
  const turn = (m, v, w) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + w * m[12 + r]);
  const out = new Map(), wanted = new Set(ids);
  const take = (n, m, shape) => {
    for (const p of n.mesh === undefined ? [] : doc.meshes[n.mesh].primitives) {
      if (p.mode !== undefined && p.mode !== 4) continue;
      const first = shape.points.length, at = read(p.attributes.POSITION), up = p.attributes.NORMAL === undefined ? null : read(p.attributes.NORMAL);
      for (const q of at) shape.points.push(turn(m, q, 1));
      for (let k = 0; k < at.length; k++) shape.normals.push(up ? unit(turn(m, up[k], 0)) : null);
      const list = p.indices === undefined ? at.map((_, k) => k) : read(p.indices).map((r) => r[0]), c = [m.slice(0, 3), m.slice(4, 7), m.slice(8, 11)], mirrored = dot(cross(c[0], c[1]), c[2]) < 0;
      for (let k = 0; k + 2 < list.length; k += 3) shape.triangles.push([first + list[k], first + list[k + (mirrored ? 2 : 1)], first + list[k + (mirrored ? 1 : 2)]]);
    }
    for (const c of n.children || []) take(doc.nodes[c], after(m, matrix(doc.nodes[c])), shape);
  };
  for (const n of doc.nodes) {
    if (!n.extras || !wanted.has(n.extras.id) || out.has(n.extras.id)) continue;
    const shape = { points: [], normals: [], triangles: [] };
    take(n, matrix(n), shape);
    out.set(n.extras.id, shape);
  }
  return out;
}

/** The mesh as a surface: corners at the same place are one corner (at), every triangle knows its area and the way it faces. */
function surfaceOf(shape) {
  const ids = new Map(), at = [], faces = [];
  const same = shape.points.map((p) => { const k = p.map((x) => Math.round(x * 5000)).join(); if (!ids.has(k)) { ids.set(k, at.length); at.push(p); } return ids.get(k); });
  let volume = 0;
  for (const t of shape.triangles) {
    const c = t.map((k) => same[k]);
    if (c[0] === c[1] || c[1] === c[2] || c[0] === c[2]) continue;
    const [p, q, r] = c.map((k) => at[k]), n = cross(add(q, p, -1), add(r, p, -1)), l = Math.hypot(...n);
    if (l < 1e-9) continue;
    volume += dot(p, cross(q, r));
    const middle = p.map((x, k) => (x + q[k] + r[k]) / 3), on = [p, q, r].map((a) => a.map((x, k) => (x + middle[k]) / 2));      // on: three points that stand for the whole triangle
    faces.push({ c, n: n.map((x) => x / l), area: l / 2, mid: middle, on, up: t.map((k) => shape.normals[k] || n.map((x) => x / l)) });
  }
  if (volume < 0) for (const f of faces) { f.c.reverse(); f.up.reverse(); f.up = f.up.map((n) => n.map((x) => -x)); f.n = f.n.map((x) => -x); }      // a mesh that is inside out
  return { at, faces };
}

// ------------------------------------------------------------------ how the part lies
/**
 * The axis of a part that is round or nearly so: of all lines worth a try the one its surface is round about. On a surface
 * that is turned around a line, every normal points at that line; how far they miss it, over the whole surface, is the measure.
 */
function axisOf({ faces }) {
  let whole = 0, mid = [0, 0, 0];
  for (const f of faces) { whole += f.area; mid = add(mid, f.mid, f.area); }
  mid = mid.map((x) => x / whole);
  const flat = [];                                    // the ways the largest flat sides face
  for (const f of faces) { const hit = flat.find((g) => Math.abs(dot(g.n, f.n)) > 0.999999); if (hit) hit.area += f.area; else if (flat.length < 2000) flat.push({ n: f.n, area: f.area }); }
  const tries = [[1, 0, 0], [0, 1, 0], [0, 0, 1], ...flat.sort((a, b) => b.area - a.area).slice(0, 16).map((g) => g.n), ...mainWays(faces, mid)];
  let best = null;
  for (const a of tries) {
    let miss = 0;
    for (const f of faces) for (const q of f.on) { const side = cross(a, add(q, mid, -1)), l = Math.hypot(...side); if (l > 1e-6) miss += f.area / 3 * Math.abs(dot(f.n, side)) / l; }
    if (!best || miss < best.miss - 2e-3 * whole) best = { a, miss };      // not for a hair's breadth: a facet beside the axis of the CAD
  }
  return { axis: unit(best.a), mid, round: 1 - best.miss / whole };
}

/** The point of an axis the outline is round about: the middle between its two sides, over all directions. The middle of the surface lies beside it when the mesh has more triangles on one side. */
function centred(points, axis, mid) {
  const e1 = unit(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(axis, e1), by = [0, 0], N = 180;
  const flat = points.map((p) => { const d = add(p, mid, -1); return [dot(d, e1), dot(d, e2)]; });
  for (let k = 0; k < N; k++) {
    const c = Math.cos(k / N * Math.PI), q = Math.sin(k / N * Math.PI);
    let lo = Infinity, hi = -Infinity;
    for (const [x, y] of flat) { const v = x * c + y * q; if (v < lo) lo = v; if (v > hi) hi = v; }
    by[0] += (lo + hi) / N * c; by[1] += (lo + hi) / N * q;
  }
  return add(add(mid, e1, by[0]), e2, by[1]);
}

/** The three main directions of a surface (by Jacobi's method): for a part that lies askew in the assembly. */
function mainWays(faces, mid) {
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (const f of faces) for (const q of f.on) { const d = add(q, mid, -1); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += f.area * d[i] * d[j]; }
  for (let turn = 0; turn < 24; turn++) {
    const [i, j] = [[0, 1], [0, 2], [1, 2]].sort((a, b) => Math.abs(m[b[0]][b[1]]) - Math.abs(m[a[0]][a[1]]))[0];
    if (Math.abs(m[i][j]) < 1e-12) break;
    const t = 0.5 * Math.atan2(2 * m[i][j], m[i][i] - m[j][j]), c = Math.cos(t), s = Math.sin(t);
    for (const r of [0, 1, 2]) { const a = m[r][i], b = m[r][j]; m[r][i] = c * a + s * b; m[r][j] = c * b - s * a; }
    for (const r of [0, 1, 2]) { const a = m[i][r], b = m[j][r], x = v[i][r], y = v[j][r]; m[i][r] = c * a + s * b; m[j][r] = c * b - s * a; v[i][r] = c * x + s * y; v[j][r] = c * y - s * x; }
  }
  return v;
}

/** The height of a triangle [[x, y, z] x 3] over the point (x, y), or null when the point lies beside it. */
function heightOver([a, b, c], x, y) {
  const d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(d) < 1e-9) return null;
  const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / d, v = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / d;
  return u < -1e-7 || v < -1e-7 || u + v > 1 + 1e-7 ? null : a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
}

/** How deep one looks into the end of a part, along its axis: the drive of a screw. 0 where one looks right through. */
function depthAt(s, mid, up) {
  const e1 = unit(cross(up, Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(up, e1), flat = (p) => { const d = add(p, mid, -1); return [dot(d, e1), dot(d, e2), dot(d, up)]; };
  let top = -Infinity, hit = -Infinity;
  for (const p of s.at) top = Math.max(top, dot(add(p, mid, -1), up));
  for (const f of s.faces) { const z = heightOver(f.c.map((k) => flat(s.at[k])), 1e-4, 1e-4); if (z !== null && z > hit) hit = z; }
  return Number.isFinite(hit) ? top - hit : 0;
}

// ------------------------------------------------------------------ a drawing
const CREASE = Math.cos(20 * RAD);                    // two sides that meet at more than this angle have an edge between them

/**
 * The lines that are seen when the surface is looked at along -toward, in mm: x to the right, y down.
 * -> { box: [x0, y0, x1, y1], fill: path of the whole area, strong: path of the outline, thin: path of the edges inside }
 * centre: a point on the axis, when the view is along it: edges that run around it are then drawn as true circles.
 * high: how near the surface is at a point of the drawing, -Infinity where there is none.
 */
function view(s, right, up, toward, centre = null) {
  const p = s.at.map((q) => [dot(q, right), -dot(q, up), dot(q, toward)]), front = s.faces.map((f) => dot(f.n, toward) > 2e-3);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of s.faces) for (const k of f.c) { const [x, y] = p[k]; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  // the triangles that can hide something, sorted into the squares of a grid
  const cell = Math.max(box[2] - box[0], box[3] - box[1], 1e-6) / 48, grid = new Map(), corners = s.faces.map((f) => f.c.map((k) => p[k]));
  const square = (x, o) => Math.floor((x - o) / cell);
  corners.forEach((t, k) => {
    if (Math.abs(dot(s.faces[k].n, toward)) < 2e-3) return;                 // seen from its edge it hides nothing
    const x = t.map((q) => q[0]), y = t.map((q) => q[1]), to = [square(Math.max(...x) + 1e-6, box[0]), square(Math.max(...y) + 1e-6, box[1])];
    for (let i = square(Math.min(...x) - 1e-6, box[0]); i <= to[0]; i++) for (let j = square(Math.min(...y) - 1e-6, box[1]); j <= to[1]; j++) { const g = i * 4096 + j; if (!grid.has(g)) grid.set(g, []); grid.get(g).push(k); }
  });
  const top = (x, y) => { let z = -Infinity; for (const k of grid.get(square(x, box[0]) * 4096 + square(y, box[1])) || []) { const h = heightOver(corners[k], x, y); if (h !== null && h > z) z = h; } return z; };

  const edges = new Map();
  s.faces.forEach((f, k) => {
    for (let i = 0; i < 3; i++) {
      const a = f.c[i], b = f.c[(i + 1) % 3], e = a < b ? `${a} ${b}` : `${b} ${a}`, n = [f.up[i], f.up[(i + 1) % 3]];
      if (!edges.has(e)) edges.set(e, { a: Math.min(a, b), b: Math.max(a, b), of: [] });
      edges.get(e).of.push({ k, n: a < b ? n : n.reverse() });
    }
  });
  const strong = [], thin = [], middle = centre ? [dot(centre, right), -dot(centre, up)] : null;
  for (const e of edges.values()) {
    const lit = e.of.filter((x) => front[x.k]).length, contour = lit < e.of.length || e.of.length === 1;
    const crease = e.of.length !== 2 || Math.max(dot(e.of[0].n[0], e.of[1].n[0]), dot(e.of[0].n[1], e.of[1].n[1])) < CREASE;      // at both ends: at the tip of a cone the normals differ anyway
    const A = p[e.a], B = p[e.b], long = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (!lit || (!contour && !crease) || long < 1e-4) continue;
    const at = (t) => [0, 1, 2].map((k) => A[k] + t * (B[k] - A[k])), side = [-(B[1] - A[1]) / long * 0.03, (B[0] - A[0]) / long * 0.03];
    const how = (t) => {                              // null: hidden; else the list this place of the edge belongs to
      const [x, y, z] = at(t);
      if (top(x, y) > z + 0.02) return null;
      const beside = Math.min(top(x + side[0], y + side[1]), top(x - side[0], y - side[1]));
      // where a round side turns away in front of nothing but itself there is no edge, only a facet of the mesh
      return beside === -Infinity ? strong : crease || beside < z - 0.15 ? thin : null;
    };
    const cut = (lo, hi, was) => { for (let k = 0; k < 9; k++) { const m = (lo + hi) / 2; if (how(m) === was) lo = m; else hi = m; } return (lo + hi) / 2; };
    const n = Math.min(160, Math.max(3, Math.ceil(long / 0.12)));
    for (let k = 1, from = 0, was = how(0.5 / n); k <= n; k++) {
      const now = k < n ? how((k + 0.5) / n) : undefined;
      if (now === was) continue;
      const to = k < n ? cut((k - 0.5) / n, (k + 0.5) / n, was) : 1;
      if (was) was.push({ a: at(from), b: at(to), round: middle && from === 0 && to === 1 ? aroundOf(e, A, B, middle, right, up) : 0 });
      from = to; was = now;
    }
  }
  // the area: the sides that are seen from here, without the lines between them, are closed loops
  const way = new Map();
  s.faces.forEach((f, k) => {
    for (let i = 0; front[k] && i < 3; i++) {
      const a = f.c[i], b = f.c[(i + 1) % 3], back = way.get(b);
      if (back && back.includes(a)) back.splice(back.indexOf(a), 1); else { if (!way.has(a)) way.set(a, []); way.get(a).push(b); }
    }
  });
  let fill = '';
  for (const [start, ends] of way) while (ends.length) {
    const loop = [p[start]];
    let k = ends.pop();
    while (k !== start && way.get(k) && way.get(k).length) { loop.push(p[k]); k = way.get(k).pop(); }
    if (loop.length > 2) fill += pathOf(simpler([...loop, loop[0]]), true);
  }
  return { box, fill, strong: lines(strong, middle), thin: lines(thin, middle), high: top };
}

/** The radius of an edge that runs around the middle on a round side (its normals point at the middle), else 0. */
function aroundOf(e, A, B, middle, right, up) {
  const r = [A, B].map((q) => Math.hypot(q[0] - middle[0], q[1] - middle[1]));
  if (Math.abs(r[0] - r[1]) > 0.004 * r[0] + 0.002 || r[0] < 0.05) return 0;
  const radial = e.of.some((x) => x.n.every((n, k) => {
    const q = k ? B : A, d = [(q[0] - middle[0]) / r[k], (q[1] - middle[1]) / r[k]], flat = [dot(n, right), -dot(n, up)], l = Math.hypot(...flat);
    return l > 0.05 && Math.abs(flat[0] * d[1] - flat[1] * d[0]) < 0.07 * l;
  }));
  return radial ? (r[0] + r[1]) / 2 : 0;
}

const num = (x) => String(+x.toFixed(3));
const pathOf = (l, closed) => `M${(closed ? l.slice(0, -1) : l).map((q) => num(q[0]) + ' ' + num(q[1])).join('L')}${closed ? 'z' : ''}`;

/** The lines of a path that are no circles, as lists of corners. */
const cornersOf = (path) => path.split('M').slice(1).filter((l) => !l.includes('a')).map((l) => { const c = l.replace('z', '').split('L').map((q) => q.split(' ').map(Number)); return l.includes('z') ? [...c, c[0]] : c; });
const within = ([x, y], loop) => loop.reduce((odd, [ax, ay], k) => { const [bx, by] = loop[(k + 1) % loop.length]; return (ay > y) !== (by > y) && x < ax + (y - ay) / (by - ay) * (bx - ax) ? !odd : odd; }, false);
/** How far a point lies from a line between two others; past their ends from the nearer one. */
function offLine([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** Whether a closed line is the edge of something deeper: of a drive. The hexagon that stands on the flange of a bolt is not. */
function sunk(loop, high) {
  let sum = 0;
  for (let k = 1; k < loop.length; k++) {
    const [a, b] = [loop[k - 1], loop[k]], long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, off = [(a[1] - b[1]) / long * 0.05, (b[0] - a[0]) / long * 0.05];
    const [one, two] = [1, -1].map((way) => [(a[0] + b[0]) / 2 + way * off[0], (a[1] + b[1]) / 2 + way * off[1]]), [inner, outer] = within(one, loop) ? [one, two] : [two, one];
    sum += high(...outer) - high(...inner) > 0.05 ? long : -long;
  }
  return sum > 0;
}

/** The view from above of a screw with the closed shape of its drive (drive: a path, '' when it has none). What lies deeper in there is left out. */
function withDrive(top) {
  const parts = top.thin.match(/M[^M]*/g) || [], loops = parts.filter((l) => l.includes('z') && !l.includes('a')).map((l) => [l, cornersOf(l)[0]]).filter(([, c]) => sunk(c, top.high));
  const inIt = (l) => { const q = (cornersOf(l)[0] || [l.slice(1).split(/[ a]/).map(Number)]).slice(0, 4); return loops.some(([own, c]) => own !== l && q.every((p) => within(p, c) || c.some((e, k) => k && offLine(p, c[k - 1], e) < 0.01))); };
  const kept = parts.filter((l) => !inIt(l));
  return { ...top, thin: kept.join(''), drive: kept.filter((l) => loops.some(([own]) => own === l)).join('') };
}

/** Corners that lie on the line between their neighbours are left out. Between: a line that runs out and back along itself keeps its far end. */
function simpler(l, off = 0.004) {
  if (l.length < 3) return l;
  const keep = new Uint8Array(l.length), todo = [[0, l.length - 1]];
  keep[0] = keep[l.length - 1] = 1;
  while (todo.length) {
    const [i, j] = todo.pop();
    let far = off, at = -1;
    for (let k = i + 1; k < j; k++) { const m = offLine(l[k], l[i], l[j]); if (m > far) { far = m; at = k; } }
    if (at >= 0) { keep[at] = 1; todo.push([i, at], [at, j]); }
  }
  return l.filter((_, k) => keep[k]);
}

/**
 * Short pieces as one path: whole circles first, then the rest joined end to end where the ends meet in space, the upper ones first
 * and until a line closes: so the rim of a drive is one closed line, also where edges go down from it and where its bottom lies under
 * it in the drawing. Of two pieces on one place the upper one stays.
 */
function lines(list, middle) {
  const spot = (q) => q.map((x) => Math.round(x * 250)).join(), flat = (q) => spot(q.slice(0, 2)), both = (s) => { const a = flat(s.a), b = flat(s.b); return a < b ? a + ' ' + b : b + ' ' + a; };
  const pieces = [], rings = new Map(), upper = (x, y) => x.a[2] + x.b[2] - y.a[2] - y.b[2];
  for (const s of new Map(list.filter((x) => flat(x.a) !== flat(x.b)).sort(upper).map((x) => [both(x), x])).values()) {
    const k = Math.round(s.round * 50);
    if (!s.round) pieces.push(s); else if (rings.has(k)) rings.get(k).push(s); else rings.set(k, [s]);
  }
  let out = '';
  for (const ring of rings.values()) {
    const turn = (s) => { const w = [s.a, s.b].map((q) => Math.atan2(q[1] - middle[1], q[0] - middle[0])), d = Math.abs(w[0] - w[1]); return Math.min(d, 2 * Math.PI - d); };
    if (ring.reduce((n, s) => n + turn(s), 0) < 2 * Math.PI - 0.02) { pieces.push(...ring); continue; }
    const r = ring.reduce((n, s) => n + s.round, 0) / ring.length;
    out += `M${num(middle[0] - r)} ${num(middle[1])}a${num(r)} ${num(r)} 0 1 0 ${num(2 * r)} 0a${num(r)} ${num(r)} 0 1 0 ${num(-2 * r)} 0z`;
  }
  const at = new Map(), used = new Uint8Array(pieces.length);
  pieces.forEach((s, k) => { for (const q of [s.a, s.b]) { const g = spot(q); if (!at.has(g)) at.set(g, []); at.get(g).push(k); } });
  const on = (q) => { const next = at.get(spot(q)).filter((k) => !used[k]).sort((a, b) => upper(pieces[b], pieces[a]))[0]; if (next === undefined) return null; used[next] = 1; const s = pieces[next]; return spot(s.a) === spot(q) ? s.b : s.a; };
  for (const k of pieces.map((_, i) => i).sort((a, b) => upper(pieces[b], pieces[a]))) {
    if (used[k]) continue;
    used[k] = 1;
    const l = [pieces[k].a, pieces[k].b], whole = () => l.length > 3 && spot(l[0]) === spot(l[l.length - 1]);
    for (let q = on(l[l.length - 1]); q; q = whole() ? null : on(q)) l.push(q);
    for (let q = whole() ? null : on(l[0]); q; q = whole() ? null : on(q)) l.unshift(q);
    const closed = whole();
    out += pathOf(simpler(closed ? [...l.slice(0, -1), l[0]] : l), closed);
  }
  return out;
}

/**
 * The drawings of one piece of hardware, or null when the shape is empty.
 * -> { length, width: mm along and across its axis; headed: one end is wider; seat: how far below its top the side lies that
 *      it sits on, 0 for a countersunk one and one without a head; side, top: drawings (see view), the head up, top with the
 *      closed shape of its drive; round: 0..1, how well the axis fits }
 */
export function drawHardware(shape, { screw = false } = {}) {
  const s = surfaceOf(shape);
  if (s.faces.length < 4) return null;
  const used = [...new Set(s.faces.flatMap((f) => f.c))].map((k) => s.at[k]), { axis, mid: about, round } = axisOf(s), mid = centred(used, axis, about);
  const high = (p, a = axis) => dot(add(p, mid, -1), a), out = (p) => { const d = add(p, mid, -1); return Math.hypot(...add(d, axis, -dot(d, axis))); };
  const z = used.map((p) => high(p)), r = used.map(out);
  let z0 = Infinity, z1 = -Infinity, rim = 0;
  used.forEach((_, k) => { z0 = Math.min(z0, z[k]); z1 = Math.max(z1, z[k]); rim = Math.max(rim, r[k]); });
  // the head: where the surface is as far out as it gets. When that is the middle, or everywhere, there is none.
  const length = z1 - z0, wide = z.filter((_, k) => r[k] > 0.98 * rim - 0.01), lean = (wide.reduce((a, b) => Math.min(a, b)) + wide.reduce((a, b) => Math.max(a, b)) - z0 - z1) / 2 / length;
  const back = axis.map((x) => -x), headed = Math.abs(lean) > 0.08;
  const up = (headed ? lean > 0 : !screw || depthAt(s, mid, axis) >= depthAt(s, mid, back)) ? axis : back, end = up === axis ? z1 : -z0;
  // what the head lies on: a flat ring that looks the other way. A countersunk head has none.
  const rings = new Map();
  for (const f of s.faces) if (dot(f.n, up) < -0.98) { const k = Math.round((end - high(f.mid, up)) * 20); if (k > 1 && k < length * 20 - 2) rings.set(k, (rings.get(k) || 0) + f.area); }
  const ring = [...rings].sort((a, b) => b[1] - a[1])[0], seat = screw && headed && ring && ring[1] > 0.12 * Math.PI * rim * rim ? ring[0] / 20 : 0;
  // from which side: the widest one, as a hexagon is drawn with three of its sides; what is long or square lies along the page
  const e1 = unit(cross(up, Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(up, e1), flat = used.map((p) => [high(p, e1), high(p, e2)]);
  const span = (w, list = flat) => { let lo = Infinity, hi = -Infinity; const c = Math.cos(w), q = Math.sin(w); for (const [x, y] of list) { const v = x * c + y * q; if (v < lo) lo = v; if (v > hi) hi = v; } return hi - lo; };
  const ways = Array.from({ length: 360 }, (_, k) => k / 2 * RAD), most = (f, of = ways) => of.reduce((b, w) => { const v = f(w); return v > b[1] + 1e-4 ? [w, v] : b; }, [0, -Infinity])[0];
  const widest = most(span), width = span(widest), narrow = Math.min(...ways.map((w) => span(w)));
  const tight = (w) => -span(w) * span(w + Math.PI / 2) + 1e-3 * span(w), near = (w) => most(tight, Array.from({ length: 51 }, (_, k) => w + (k - 25) / 50 * RAD));
  const look = (w) => add(e1.map((x) => x * Math.cos(w)), e2, Math.sin(w)), right = look(narrow < 0.8 * width ? lengthwise(s, mid, e1, e2, near(most(tight))) : widest);
  const above = (x) => view(s, x, cross(up, x), up, mid), first = above(right);
  // from above a round head is turned so that its drive lies level: a side of the hexagon, an arm of the cross, the slot
  const edges = (narrow > 0.95 * width ? cornersOf(first.thin) : []).flatMap((l) => l.slice(1).map((q, k) => [Math.atan2(q[1] - l[k][1], q[0] - l[k][0]), Math.hypot(q[1] - l[k][1], q[0] - l[k][0])])).filter((e) => e[1] > 0.1 * width);
  const along = (w) => edges.reduce((n, [v, l]) => { const d = Math.abs(((v - w) / RAD % 90 + 135) % 90 - 45), level = Math.abs(Math.sin(v - w)) < 0.5; return n + l * (level ? 1 : 0.98) * Math.max(0, 1 - d / 3); }, 0);
  const turn = edges.length ? most(along) : 0, level = turn ? add(right.map((x) => x * Math.cos(turn)), cross(up, right), -Math.sin(turn)) : right, top = turn ? above(level) : first;
  // the side is seen from where that shape looks best, a slot from its end, unless the drawing would be narrower than the part: a coarse mesh is not as wide everywhere
  const ahead = edges.some((e) => e[1] > 0.6 * width) ? cross(up, level) : level, reach = used.map((p) => dot(p, ahead)), wideEnough = reach.reduce((a, b) => Math.max(a, b)) - reach.reduce((a, b) => Math.min(a, b)) > width - 0.05;
  const from = edges.length && wideEnough ? ahead : right;
  return { length, width, round, headed, seat, side: view(s, from, up, cross(from, up)), top: screw ? withDrive(top) : { ...top, drive: '' } };
}

/**
 * The way along the page for a part that is longer one way than the other, as an angle from e1 to e2. tight: the way in which a
 * box around it is smallest. That is right for what has straight sides; an eye screw would lie askew, its thread fills the corners
 * of the box. There the way counts in which its surface reaches out most.
 */
function lengthwise({ faces }, mid, e1, e2, tight) {
  let xx = 0, xy = 0, yy = 0;
  for (const f of faces) for (const q of f.on) { const d = add(q, mid, -1), x = dot(d, e1), y = dot(d, e2); xx += f.area * x * x; xy += f.area * x * y; yy += f.area * y * y; }
  const most = Math.atan2(2 * xy, xx - yy) / 2, apart = Math.abs(((most - tight) / RAD % 180 + 270) % 180 - 90);
  return Math.hypot(xx - yy, 2 * xy) < 0.1 * (xx + yy) || apart < 4 ? tight : most;
}

/** Whether two parts look the same: as long, as wide, and the lines of both drawings lie on each other. */
export function sameDrawing(a, b, off = 0.12) {
  if (Math.abs(a.length - b.length) > off || Math.abs(a.width - b.width) > off) return false;
  const along = (d) => {                              // points on the lines of a drawing, from its top left corner
    const out = [], close = off / 2;
    for (const part of (d.strong + d.thin).split('M').slice(1)) {
      const arc = /^(\S+) (\S+)a(\S+) /.exec(part);
      if (arc) { const r = +arc[3], n = Math.ceil(2 * Math.PI * r / close); for (let k = 0; k < n; k++) out.push([+arc[1] + r + r * Math.cos(k / n * 2 * Math.PI), +arc[2] + r * Math.sin(k / n * 2 * Math.PI)]); continue; }
      const l = part.replace('z', '').split('L').map((q) => q.split(' ').map(Number));
      if (part.endsWith('z')) l.push(l[0]);
      for (let k = 1; k < l.length; k++) { const n = Math.max(1, Math.ceil(Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1]) / close)); for (let i = 0; i <= n; i++) out.push([0, 1].map((c) => l[k - 1][c] + i / n * (l[k][c] - l[k - 1][c]))); }
    }
    return out.map((q) => [Math.round((q[0] - d.box[0]) / off), Math.round((q[1] - d.box[1]) / off)]);
  };
  return ['side', 'top'].every((which) => {
    const both = [along(a[which]), along(b[which])], around = both.map((l) => new Set(l.flatMap(([x, y]) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => `${x + i} ${y + j}`)))));
    return both.every((l, k) => l.filter(([x, y]) => around[1 - k].has(`${x} ${y}`)).length >= 0.97 * l.length);
  });
}
