// Camera maths. A view is { target, dir, dist } in world space: dir is the unit vector from the
// target toward the camera. A view may carry "up" (a unit vector, world space): what points up on the screen
// (camera.up); without it the model's up does, and nothing here differs from a view that never had one.
// Everything here is a pure function of its arguments.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);        // CAD_ROOT turns the machine upright: world up is +Y

function basis(dir, up = null) {
  const z = dir.clone().normalize();
  const x = new THREE.Vector3().crossVectors(up || UP, z);
  if (up && x.lengthSq() < 1e-8) return basis(dir);   // looking along the given up: it says nothing, the model's up is used
  if (x.lengthSq() < 1e-8) x.set(1, 0, 0);    // looking straight down or up
  x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return { x, y, z };
}

/**
 * The view along `dir` that frames all points exactly (perspective, not a bounding sphere).
 * points: flat array of world xyz. margin: fraction of the picture the points may fill (0..1).
 * up: what points up on the screen (world space, unit length), or null for the model's up.
 */
export function fitView(points, dir, fovDeg, aspect, margin = 0.8, up = null) {
  if (up && new THREE.Vector3().crossVectors(up, dir).lengthSq() < 1e-8) up = null;
  const { x, y, z } = basis(dir, up);
  const ty = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * margin;
  const tx = ty * Math.max(0.05, aspect);
  // camera at (cx, cy, d) in this basis sees a point if |px - cx| <= (d - pz) tx, same for y.
  // The smallest d is found exactly: d(cx) = max(A - cx/tx, B + cx/tx).
  let Ax = -Infinity, Bx = -Infinity, Ay = -Infinity, By = -Infinity, zmin = Infinity, zmax = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const px = points[i] * x.x + points[i + 1] * x.y + points[i + 2] * x.z;
    const py = points[i] * y.x + points[i + 1] * y.y + points[i + 2] * y.z;
    const pz = points[i] * z.x + points[i + 1] * z.y + points[i + 2] * z.z;
    Ax = Math.max(Ax, pz + px / tx); Bx = Math.max(Bx, pz - px / tx);
    Ay = Math.max(Ay, pz + py / ty); By = Math.max(By, pz - py / ty);
    zmin = Math.min(zmin, pz); zmax = Math.max(zmax, pz);
  }
  const cx = (Ax - Bx) * tx / 2, cy = (Ay - By) * ty / 2;
  const d = Math.max((Ax + Bx) / 2, (Ay + By) / 2);
  const tz = (zmin + zmax) / 2;
  const target = new THREE.Vector3().addScaledVector(x, cx).addScaledVector(y, cy).addScaledVector(z, tz);
  return { target, dir: z, dist: Math.max(1e-6, d - tz), ...(up ? { up: up.clone() } : {}) };
}

/**
 * A stored camera on top of the automatic framing (camera.zoom and camera.target of the step):
 * zoom 1 is the automatic distance and larger is closer; target (world space) replaces the automatic centre.
 */
export function withCamera(auto, zoom, target) {
  const z = Number.isFinite(zoom) && zoom > 0 ? Math.min(50, Math.max(0.05, zoom)) : 1;
  return { target: target ? target.clone() : auto.target, dir: auto.dir, dist: auto.dist / z, ...(auto.up ? { up: auto.up } : {}) };
}

const q = new THREE.Quaternion();
const qi = new THREE.Quaternion();

/**
 * Blend two views: the target moves in a line, the direction turns on an arc, the distance scales. When either view
 * has its own up, the up turns from the one to the other as well (the model's up stands in for a view without one).
 */
export function blendViews(a, b, k) {
  const keep = (v) => (v.up ? { up: v.up.clone() } : {});
  if (k <= 0) return { target: a.target.clone(), dir: a.dir.clone(), dist: a.dist, ...keep(a) };
  if (k >= 1) return { target: b.target.clone(), dir: b.dir.clone(), dist: b.dist, ...keep(b) };
  q.setFromUnitVectors(a.dir, b.dir);
  qi.identity().slerp(q, k);
  const v = {
    target: a.target.clone().lerp(b.target, k),
    dir: a.dir.clone().applyQuaternion(qi).normalize(),
    dist: Math.exp(Math.log(a.dist) * (1 - k) + Math.log(b.dist) * k),
  };
  if (a.up || b.up) {
    const ua = a.up || UP, ub = b.up || UP;
    q.setFromUnitVectors(ua, ub);
    qi.identity().slerp(q, k);
    v.up = ua.clone().applyQuaternion(qi).normalize();
  }
  return v;
}

/** Put a perspective camera on a view; near and far follow the scene sphere so depth stays precise. */
export function applyView(camera, view, sceneCentre, sceneRadius) {
  camera.position.copy(view.target).addScaledVector(view.dir, view.dist);
  camera.up.copy(view.up || UP);
  camera.lookAt(view.target);
  setClip(camera, sceneCentre, sceneRadius);
}

export function setClip(camera, sceneCentre, sceneRadius) {
  const d = camera.position.distanceTo(sceneCentre);
  camera.near = Math.max(sceneRadius * 0.004, d - sceneRadius);
  camera.far = d + sceneRadius;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

export function viewOf(camera, target) {
  const v = camera.position.clone().sub(target);
  const dist = v.length();
  return { target: target.clone(), dir: v.multiplyScalar(1 / Math.max(dist, 1e-9)), dist, ...(camera.up.equals(UP) ? {} : { up: camera.up.clone() }) };
}
