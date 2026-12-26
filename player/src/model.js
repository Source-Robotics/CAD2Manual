// Loads model.glb and parts.json and gives every unit a record. Units are found by extras.id
// (three.js puts glTF extras into userData), never by node name: three.js rewrites names, and a unit
// with several colours arrives as a Group of meshes.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { unitMaterial } from './gfx.js';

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
    loader.loadAsync(glbUrl, (e) => { if (onProgress && e.total) onProgress(e.loaded / e.total); }),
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
