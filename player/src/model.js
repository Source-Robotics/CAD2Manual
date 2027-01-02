// Loads model.glb and parts.json and gives every unit a record. Units are found by extras.id
// (three.js puts glTF extras into userData), never by node name: three.js rewrites names, and a unit
// with several colours arrives as a Group of meshes.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { unitMaterial } from './gfx.js';
import { cableUnits, drawnAlong } from './plan.js';
import { say } from './lang.js';

// inner ink lines are drawn weaker on units that are full of tiny features
const INNER_WEIGHT = { pcb: 0.35, belt: 0.5 };

async function fetchJson(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(say('cannot load {url}: HTTP {status}', { url, status: r.status }));
  const text = await r.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { throw new Error(say('{url} is not valid JSON: {why}', { url, why: e.message })); }
  return { json, text, mtime: r.headers.get('x-mtime') };
}
export { fetchJson };

/**
 * The model. The web site is asked every time whether it has changed, as it is for the steps: out of the browser's own store it could be
 * the one of the version before, with other parts in it. What has not changed is not sent again. onProgress: 0 to 1
 */
async function fetchModel(url, onProgress) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(say('cannot load {url}: HTTP {status}', { url, status: r.status }));
  const total = Number(r.headers.get('content-length')), parts = [], from = r.body.getReader();
  let n = 0;
  for (let x = await from.read(); !x.done; x = await from.read()) { parts.push(x.value); n += x.value.length; if (onProgress && total) onProgress(Math.min(1, n / total)); }
  return new Blob(parts).arrayBuffer();
}

/**
 * Returns { scene, cadRoot, units[], byId, parts, bounds }.
 * unit: { index, id, node, meshes[], home (local matrix, CAD mm), file, kind, box [[min],[max]], centre [x,y,z] } in CAD mm.
 */
export async function loadModel(glbUrl, partsUrl, accent, onProgress) {
  const [gltf, partsRes] = await Promise.all([
    fetchModel(glbUrl, onProgress).then((bytes) => new GLTFLoader().parseAsync(bytes, '')),
    fetchJson(partsUrl),
  ]);
  const parts = partsRes.json;
  const scene = new THREE.Scene();
  scene.add(gltf.scene);
  scene.updateMatrixWorld(true);

  let first = null;
  gltf.scene.traverse((o) => { if (!first && o.userData && typeof o.userData.id === 'string') first = o; });
  if (!first) throw new Error('model.glb has no node with extras.id');
  const cadRoot = first.parent;

  const info = new Map((parts.units || []).map((u) => [u.id, u]));
  const units = [];
  const byId = new Map();
  const box = new THREE.Box3();
  const m = new THREE.Matrix4();
  for (const node of cadRoot.children) {
    const id = node.userData && node.userData.id;
    if (typeof id !== 'string') continue;
    const u = info.get(id) || null;
    const index = units.length;
    const kind = (u && u.kind) || node.userData.kind || 'part';
    const meshes = [];
    node.traverse((o) => { if (o.isMesh) meshes.push(o); });
    for (const mesh of meshes) {
      const old = mesh.material;
      if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
      mesh.material = unitMaterial(old.color || new THREE.Color(0.5, 0.5, 0.5), index, INNER_WEIGHT[kind] ?? 1, accent);
      if (old.dispose) old.dispose();
    }
    let b, c;
    if (u && u.box && u.centre) { b = u.box; c = u.centre; } else {
      // not in parts.json: measure the meshes in CAD space
      box.makeEmpty();
      for (const mesh of meshes) {
        mesh.geometry.computeBoundingBox();
        m.copy(node.matrix);
        if (mesh !== node) m.multiply(mesh.matrix);
        box.union(mesh.geometry.boundingBox.clone().applyMatrix4(m));
      }
      b = [box.min.toArray(), box.max.toArray()];
      c = box.getCenter(new THREE.Vector3()).toArray();
    }
    node.matrixAutoUpdate = false;
    const rec = {
      index, id, node, meshes, home: node.matrix.clone(), info: u,
      file: (u && u.file) || node.userData.file || id, kind, box: b, centre: c,
    };
    units.push(rec);
    byId.set(id, rec);
  }
  if (units.length > 65534) throw new Error('more units than the id buffer can hold');

  // bounds of the whole model in CAD and in world space
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const u of units) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], u.box[0][k]); max[k] = Math.max(max[k], u.box[1][k]); }
  const toWorld = cadRoot.matrixWorld.clone();
  const centre = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2).applyMatrix4(toWorld);
  const scale = new THREE.Vector3().setFromMatrixScale(toWorld).x;            // metres per CAD unit
  const radius = 0.5 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * scale;
  const rot = new THREE.Matrix3().setFromMatrix4(toWorld).multiplyScalar(1 / scale);   // CAD direction -> world direction
  let triangles = 0;
  for (const u of units) for (const mesh of u.meshes) triangles += (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.attributes.position.count) / 3;
  return {
    scene, cadRoot, units, byId, parts, partsMtime: partsRes.mtime,
    bounds: { min, max, centre, radius, scale, toWorld, toCad: toWorld.clone().invert(), rot, rotInv: rot.clone().transpose() },   // rot is a pure rotation: its inverse is its transpose
    stats: { units: units.length, meshes: units.reduce((n, u) => n + u.meshes.length, 0), triangles: Math.round(triangles) },
  };
}

// ------------------------------------------------------------------ cables: ways from the steps file, drawn as tubes
const ROUND = 10;                  // corners of a tube's cross-section
const RINGS_PER_D = 0.9;           // a ring of corners this many diameters apart: bends stay round
const RINGS_PER_TURN = 14;         // and at least this many in one turn of a pair that is twisted
const PLUG = '#ece8dc';            // a plug's housing, where the cable names no colour for it

const geoOf = (pos, nor, tri) => {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setIndex(tri);
  return geo;
};

/** A tube of radius r around the points `at`, its rings in the frames (N, B) there, closed at both ends. Its triangles run from the start to the end. */
function wire(at, N, B, back, on, r) {
  const rings = at.length - 1, pos = [], nor = [], body = [];
  for (let i = 0; i <= rings; i++) for (let k = 0; k <= ROUND; k++) {
    const v = k / ROUND * 2 * Math.PI, c = -Math.cos(v), s = Math.sin(v);
    const n = [c * N[i].x + s * B[i].x, c * N[i].y + s * B[i].y, c * N[i].z + s * B[i].z];
    nor.push(...n);
    pos.push(at[i].x + r * n[0], at[i].y + r * n[1], at[i].z + r * n[2]);
  }
  for (let j = 1; j <= rings; j++) for (let k = 1; k <= ROUND; k++) {
    const a = (ROUND + 1) * (j - 1) + k - 1, b = (ROUND + 1) * j + k - 1;
    body.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const cap = (ring, out) => {                        // a flat lid: its corners again, with a normal of their own
    const c = at[ring], first = pos.length / 3, tri = [];
    pos.push(c.x, c.y, c.z); nor.push(...out);
    for (let k = 0; k <= ROUND; k++) { const o = (ring * (ROUND + 1) + k) * 3; pos.push(pos[o], pos[o + 1], pos[o + 2]); nor.push(...out); }
    for (let k = 1; k <= ROUND; k++) tri.push(first, first + k, first + k + 1);
    return tri;
  };
  const start = cap(0, back.toArray()), end = cap(rings, on.toArray());
  return { geo: geoOf(pos, nor, [...start, ...body, ...end]), start: start.length, body: body.length, end: end.length };
}

/** A plug: a box [width, thickness, length] whose face is at p, a little past the ends of the wires; its length runs back along the cable (against `out`), its width along `side`. */
function plugBox(p, out, side, [w, h, l]) {
  const g = new THREE.BoxGeometry(w, h, l);
  const up = new THREE.Vector3().crossVectors(out, side).normalize(), across = new THREE.Vector3().crossVectors(up, out).normalize();
  g.applyMatrix4(new THREE.Matrix4().makeBasis(across, up, out).setPosition(p.clone().addScaledVector(out, Math.min(0.3, l / 10) - l / 2)));
  const geo = geoOf(Array.from(g.attributes.position.array), Array.from(g.attributes.normal.array), Array.from(g.index.array));
  g.dispose();
  return geo;
}

/**
 * What a cable is drawn of, along a smooth line through the points: one tube, or two side by side for a pair (wound around
 * each other where it has a twist, turned to the sides it names for its ends), and a box at each end that has a plug. { rings, ends (of the line), parts: [{ geo, start,
 * body, end, colour, plug }] }: start, body and end count the corners that are drawn first, along the way, and when it is whole.
 */
function shapes(points, cable, turns = 0) {
  const curve = new THREE.CatmullRomCurve3(points.map((q) => new THREE.Vector3(...q)), false, 'centripetal');
  curve.arcLengthDivisions = Math.max(200, points.length * 20);
  const { d, pair, twist, plugs, sides = [null, null] } = cable, length = curve.getLength();
  const rings = turns || Math.min(1500, Math.max(8, Math.round(length / Math.min(d * RINGS_PER_D, pair && twist ? twist / RINGS_PER_TURN : Infinity))));
  const f = curve.computeFrenetFrames(rings, false), mid = [], side = [];
  const turned = (i, to) => {                         // where a direction that is asked for lies in the frame of a ring; null: none, or it runs along the cable there
    if (!to) return null;
    const v = new THREE.Vector3(...to).normalize(), x = v.dot(f.normals[i]), y = v.dot(f.binormals[i]);
    return Math.hypot(x, y) > 0.17 ? Math.atan2(y, x) : null;
  };
  const whole = pair && twist ? 2 * Math.PI * length / twist : 0;                     // how far a pair turns on its way
  let a0 = turned(0, sides[0]), a1 = turned(rings, sides[1]);
  if (a0 === null) a0 = a1 === null ? 0 : a1 - whole;
  a1 = a1 === null ? a0 + whole : a1 + 2 * Math.PI * Math.round((a0 + whole - a1) / (2 * Math.PI));      // both ends asked for: the nearest number of turns
  for (let i = 0; i <= rings; i++) {
    mid.push(curve.getPointAt(i / rings));
    const a = a0 + (a1 - a0) * i / rings;             // the first wire of a pair lies on this side of the line
    side.push(f.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(f.binormals[i], Math.sin(a)));
  }
  const back = f.tangents[0].clone().negate(), on = f.tangents[rings];
  const parts = (pair ? [[cable.colour, 1], [pair, -1]] : [[cable.colour, 0]]).map(([colour, to]) => ({ ...wire(to ? mid.map((q, i) => q.clone().addScaledVector(side[i], to * d / 2)) : mid, f.normals, f.binormals, back, on, d / 2), colour }));
  [[0, back], [rings, on]].forEach(([i, out], k) => {
    if (!plugs[k]) return;
    const geo = plugBox(mid[i], out, side[i], plugs[k]), n = geo.index.count;
    parts.push({ geo, start: k ? 0 : n, body: 0, end: k ? n : 0, colour: cable.plugColour || PLUG, plug: true });
  });
  return { rings, ends: [mid[0].toArray(), mid[rings].toArray()], parts };
}

/** The cables of the steps file as units of the loaded model, after its own ones (see cableUnits in plan.js). */
export function addCables(model, doc, accent) {
  for (const u of cableUnits(doc, model.units.length)) {
    if (!model.byId.has(u.cable.on)) continue;
    u.index = model.units.length;
    const t = shapes(u.cable.points, u.cable);
    const meshes = t.parts.map((x) => new THREE.Mesh(x.geo, unitMaterial(new THREE.Color(x.colour), u.index, x.plug ? 0.6 : 0.15, accent, !x.plug)));
    const node = meshes.length === 1 ? meshes[0] : new THREE.Group().add(...meshes);      // a unit of several colours is a group, like those of the model
    node.name = u.id;
    for (const o of [node, ...meshes]) o.matrixAutoUpdate = false;
    model.cadRoot.add(node);
    node.updateMatrixWorld(true);
    model.units.push({ ...u, node, meshes, home: node.matrix.clone(), tube: t, grown: 1 });
    model.byId.set(u.id, model.units[u.index]);
  }
  if (model.units.length > 65534) throw new Error('more units than the id buffer can hold');
}

/** Draw a cable whose one end is out of its place by `by` (CAD mm) while the other one is held; null: at its place. */
export function drawCable(u, drawn) {
  const sig = drawn ? drawn.by.join() + drawn.heldAtStart : '';
  if ((u.drawnAs || '') === sig) return;
  u.drawnAs = sig;
  const lines = (t) => ({ ends: t.ends, of: t.parts.map((x) => ['position', 'normal'].map((k) => x.geo.attributes[k].array.slice())) });
  if (!u.tube.home) u.tube.home = lines(u.tube);
  let now = u.tube.home;
  if (drawn) {
    const pts = u.cable.points, at = [0];
    for (let k = 1; k < pts.length; k++) at.push(at[k - 1] + Math.hypot(...pts[k].map((x, c) => x - pts[k - 1][c])));
    const t = shapes(pts.map((q, k) => { const w = drawnAlong(at[k] / (at[pts.length - 1] || 1), drawn.heldAtStart); return q.map((x, c) => x + drawn.by[c] * w); }), u.cable, u.tube.rings);
    now = lines(t);
    for (const x of t.parts) x.geo.dispose();
  }
  u.tube.ends = now.ends;
  u.tube.parts.forEach(({ geo }, k) => {
    geo.attributes.position.array.set(now.of[k][0]);
    geo.attributes.normal.array.set(now.of[k][1]);
    geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = true;
    geo.boundingBox = null;
    geo.computeBoundingSphere();
  });
}

/** Show the first share p (0..1) of a cable. A plug at its start is there from the first moment, one at its end when the cable is whole. */
export function growCable(u, p) {
  if (u.grown === p) return;
  u.grown = p;
  const step = ROUND * 6;
  for (const { geo, start, body, end } of u.tube.parts) geo.setDrawRange(0, p >= 1 ? start + body + end : start + Math.round(p * body / step) * step);
}
