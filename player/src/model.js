// Loads model.glb and parts.json and gives every unit a record. Units are found by extras.id
// (three.js puts glTF extras into userData), never by node name: three.js rewrites names, and a unit
// with several colours arrives as a Group of meshes.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { unitMaterial } from './gfx.js';
import { cableUnits, drawnAlong } from './plan.js';

// inner ink lines are drawn weaker on units that are full of tiny features
const INNER_WEIGHT = { pcb: 0.35, belt: 0.5 };

async function fetchJson(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`cannot load ${url}: HTTP ${r.status}`);
  const text = await r.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { throw new Error(`${url} is not valid JSON: ${e.message}`); }
  return { json, text, mtime: r.headers.get('x-mtime') };
}
export { fetchJson };

/**
 * Returns { scene, cadRoot, units[], byId, parts, bounds }.
 * unit: { index, id, node, meshes[], home (local matrix, CAD mm), file, kind, box [[min],[max]], centre [x,y,z] } in CAD mm.
 */
export async function loadModel(glbUrl, partsUrl, accent, onProgress) {
  const loader = new GLTFLoader();
  const [gltf, partsRes] = await Promise.all([
    loader.loadAsync(glbUrl, (e) => { if (onProgress && e.total) onProgress(Math.min(1, e.loaded / e.total)); }),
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
export const ROUND = 10;                  // corners of a tube's cross-section
const RINGS_PER_D = 0.9;           // a ring of corners this many diameters apart: bends stay round

/** A tube along a smooth line through the points, closed at both ends. Its triangles run from the start to the end of the way. */
function tube(points, d, turns = 0) {
  const curve = new THREE.CatmullRomCurve3(points.map((q) => new THREE.Vector3(...q)), false, 'centripetal');
  curve.arcLengthDivisions = Math.max(200, points.length * 20);
  const rings = turns || Math.min(1500, Math.max(8, Math.round(curve.getLength() / (d * RINGS_PER_D))));
  const g = new THREE.TubeGeometry(curve, rings, d / 2, ROUND, false);
  const pos = Array.from(g.attributes.position.array), nor = Array.from(g.attributes.normal.array), body = Array.from(g.index.array);
  const cap = (ring, at, out) => {                    // a flat lid: its corners again, with a normal of their own
    const c = curve.getPointAt(at), first = pos.length / 3, tri = [];
    pos.push(c.x, c.y, c.z); nor.push(...out);
    for (let k = 0; k <= ROUND; k++) { const o = (ring * (ROUND + 1) + k) * 3; pos.push(pos[o], pos[o + 1], pos[o + 2]); nor.push(...out); }
    for (let k = 1; k <= ROUND; k++) tri.push(first, first + k, first + k + 1);
    return tri;
  };
  const start = cap(0, 0, curve.getTangentAt(0).negate().toArray()), end = cap(rings, 1, curve.getTangentAt(1).toArray());
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setIndex([...start, ...body, ...end]);
  g.dispose();
  return { geo, start: start.length, body: body.length, end: end.length, rings };
}

/** The cables of the steps file as units of the loaded model, after its own ones (see cableUnits in plan.js). */
export function addCables(model, doc, accent) {
  for (const u of cableUnits(doc, model.units.length)) {
    if (!model.byId.has(u.cable.on)) continue;
    u.index = model.units.length;
    const t = tube(u.cable.points, u.cable.d);
    const mesh = new THREE.Mesh(t.geo, unitMaterial(new THREE.Color(u.cable.colour), u.index, 0.15, accent));
    mesh.name = u.id;
    mesh.matrixAutoUpdate = false;
    model.cadRoot.add(mesh);
    mesh.updateMatrixWorld(true);
    model.units.push({ ...u, node: mesh, meshes: [mesh], home: mesh.matrix.clone(), tube: t, grown: 1 });
    model.byId.set(u.id, model.units[u.index]);
  }
  if (model.units.length > 65534) throw new Error('more units than the id buffer can hold');
}

/** Draw a cable whose one end is out of its place by `by` (CAD mm) while the other one is held; null: at its place. */
export function drawCable(u, drawn) {
  const sig = drawn ? drawn.by.join() + drawn.heldAtStart : '';
  if ((u.drawnAs || '') === sig) return;
  u.drawnAs = sig;
  if (!u.tube.home) u.tube.home = ['position', 'normal'].map((k) => u.tube.geo.attributes[k].array.slice());
  const g = u.tube.geo, set = (pos, nor) => { g.attributes.position.array.set(pos); g.attributes.normal.array.set(nor); };
  if (drawn) {
    const pts = u.cable.points, at = [0];
    for (let k = 1; k < pts.length; k++) at.push(at[k - 1] + Math.hypot(...pts[k].map((x, c) => x - pts[k - 1][c])));
    const t = tube(pts.map((q, k) => { const w = drawnAlong(at[k] / (at[pts.length - 1] || 1), drawn.heldAtStart); return q.map((x, c) => x + drawn.by[c] * w); }), u.cable.d, u.tube.rings);
    set(t.geo.attributes.position.array, t.geo.attributes.normal.array);
    t.geo.dispose();
  } else set(...u.tube.home);
  g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
  g.boundingBox = null;
  g.computeBoundingSphere();
}

/** Show the first share p (0..1) of a cable. */
export function growCable(u, p) {
  if (u.grown === p) return;
  u.grown = p;
  const { geo, start, body, end } = u.tube, step = ROUND * 6;
  geo.setDrawRange(0, p >= 1 ? start + body + end : start + Math.round(p * body / step) * step);
}
