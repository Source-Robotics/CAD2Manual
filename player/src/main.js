// Assembly manual player. Loads a steps file, the model it names and parts.json
// next to the model, and plays the manual.
//
//   ?steps=data/steps.json   which steps file (default data/steps.json, relative to this page)
//   #step=<id>               open at a step; also followed when the hash changes later
//   ?review=1                review mode: flags, why, questions for the owner, remarks, and quick editing: every change shows at
//                            once, can be undone, and is saved by itself; a change on disk is shown by itself too
//   ?review=1&auto=0         the same without saving by itself and without following the file
//   ?capture=1               for tools/capture.mjs: no chrome, no animation loop; window.__player.seek(i, t)
//   ?capture=1&ui=1          the same but with the normal page around the picture
//   ?ss=2                    supersampling per axis (default 2, or 1.5 on high-density screens)
//
// Everything on screen is a pure function of (step index, time in 0..1): update() below evaluates the
// plan and sets every unit and the camera. Interactive play and capture both go through it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { Pipeline } from './gfx.js';
import { loadModel, fetchJson } from './model.js';
import { buildPlan, evaluate, makeState, fitBoxes, partsList, ease, seriousFlags, manualState, chapterNeeds, readingWords, optionalOf } from './plan.js';
import { fitView, blendViews, applyView, setClip, viewOf, withCamera } from './view.js';
import { Questions } from './questions.js';
import { partName, kindName, toolName, subAssembly, stringifySteps, writerFor } from './names.js';
import { applyEdit, chapterAcross, numbersOf, Refused, NOT_MEASURED } from './edit.js';
import { dragInContents, PartMenu, Remarks } from './quick.js';

// Name and kind shown for a part: the steps file may carry a "names" table (file name -> { name, kind }) written by
// whoever made the steps; without it both are derived from the CAD file name and the model's kind.
function shownAs(file, kind) {
  const table = app && app.plan && app.plan.doc && app.plan.doc.names;
  const hit = table && Object.prototype.hasOwnProperty.call(table, file) ? table[file] : null;
  return {
    name: hit && typeof hit.name === 'string' && hit.name ? hit.name : partName(file),
    kind: hit && typeof hit.kind === 'string' ? hit.kind : kindName(kind),
  };
}

const q = new URLSearchParams(location.search);
const CAPTURE = q.get('capture') === '1';
const SHOW_UI = !CAPTURE || q.get('ui') === '1';
const REVIEW = q.get('review') === '1' && SHOW_UI;
const CARDS = SHOW_UI && !CAPTURE && !REVIEW;     // a reader gets an opening card per chapter; a reviewer and a capture do not
const AUTO = REVIEW && q.get('auto') !== '0';     // review mode saves by itself and follows the file on disk
const STEPS_URL = q.get('steps') || 'data/steps.json';
const FOV = 26;                 // degrees, vertical: a long lens, close to a technical drawing
const ACCENT = 0xff7a1a;        // arriving parts
const TRAIL = 0xe25c10;         // path lines and arrow heads: the accent colour a shade deeper, drawn on a white band
const STAGE_BG = 0xeef0f2;
const GHOST = 0.2;              // opacity of the parts that are drawn see-through because they hide the step's parts
const GHOST_BELOW = 0.2;        // see-through starts when less than this fraction of the step's parts can be seen
const GHOST_UNTIL = 0.55;       // and peels layers away until this much is seen
const GHOST_WAY_BELOW = 0.35;   // the same for a part on its way in: hidden when less than this fraction of it can be seen
const GHOST_POSES = [4, 8];     // how often the way in is looked at: this many times per parts entry, at most this many per step
const LOCATOR_BELOW = 0.002;    // arriving parts that cover less than this share of the picture get a ring round them
const LOCATOR_R = 0.05;         // the ring's radius, as a share of the picture's height; wider round a bunch of parts
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const app = {
  doc: null, plan: null, model: null, pipe: null, state: null,
  cur: 0, t: 1, playing: false, t0: 0,
  userCam: false, from: null, glide: null, dirty: false, views: new Map(), ghosts: new Map(), locators: new Map(), probe: null, clipRadius: 1,
  canSave: false, baseMtime: null, thumbs: new Map(), write: stringifySteps,
  saved: null, savedText: '',                      // the document as it is on disk, as far as this page knows, and its text
  get changed() { return this.doc !== this.saved; },
  em: null, past: [], future: [], result: null,    // review mode: the model as edit.js wants it, undo and redo, what the last edit did
  menu: null, rk: null,                            // review mode: the menu of a part, the remarks
  manual: null, card: null,
  q: null, qFile: null, qReturn: null, canSaveAnswers: false,   // review mode: the questions for the owner and the answers file
};
const player = { ready: false, error: null };
window.__player = player;

if (!SHOW_UI) document.body.classList.add('bare');
const canvas = $('#gl');
const stage = $('#stage');
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 10);
const thumbCam = new THREE.PerspectiveCamera(FOV, 1, 0.01, 10);
const probeCam = new THREE.PerspectiveCamera(FOV, 1, 0.01, 10);
let controls = null;

// ------------------------------------------------------------------ path lines, arrow heads and quantity labels (drawn on top)
const overlay = new THREE.Scene();
const trailRoot = new THREE.Group();            // its children are in CAD mm: it carries CAD_ROOT's matrix
trailRoot.matrixAutoUpdate = false;
overlay.add(trailRoot);
// A path line is a white band with accent dashes on it and an arrow head where the part goes. The band keeps the dashes
// readable where they cross an arriving, accent-coloured part; on the light background it disappears.
const lineOpts = { depthTest: false, depthWrite: false, transparent: true, alphaToCoverage: true };
const trailHalo = new LineMaterial({ ...lineOpts, color: 0xffffff, linewidth: 5.2, opacity: 0.94 });
const trailMat = new LineMaterial({ ...lineOpts, color: TRAIL, linewidth: 2.6, dashed: true, dashSize: 7, gapSize: 4.5 });
const headOpts = { depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide };
const headHaloMat = new THREE.MeshBasicMaterial({ ...headOpts, color: 0xffffff, opacity: 0.94 });
const headMat = new THREE.MeshBasicMaterial({ ...headOpts, color: TRAIL });
const HEAD_L = 14, HEAD_W = 5.5, HEAD_EDGE = 2.2;   // arrow head: length, half width, white edge, in screen pixels
let trail = null;                                   // { n, line, under, head, headUnder }
const camCad = new THREE.Vector3();
const rightCad = new THREE.Vector3();

function setTri(a, i, tip, d, n, back, half, ahead) {
  const o = i * 9;
  for (let k = 0; k < 3; k++) {
    a[o + k] = tip[k] + d[k] * ahead;
    a[o + 3 + k] = tip[k] - d[k] * back + n[k] * half;
    a[o + 6 + k] = tip[k] - d[k] * back - n[k] * half;
  }
}

function updateTrails(st) {
  const n = st.trails.length;
  if (!n || st.trailAlpha < 0.02) { if (trail) trail.group.visible = false; return; }
  trailMat.opacity = headMat.opacity = st.trailAlpha;
  trailHalo.opacity = headHaloMat.opacity = 0.94 * st.trailAlpha;
  if (!trail || trail.n !== n) {
    if (trail) { trailRoot.remove(trail.group); trail.line.geometry.dispose(); trail.head.geometry.dispose(); trail.headUnder.geometry.dispose(); }
    const geo = new LineSegmentsGeometry();
    const tri = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 9), 3)); return g; };
    trail = { n, group: new THREE.Group(), under: new LineSegments2(geo, trailHalo), line: new LineSegments2(geo, trailMat), headUnder: new THREE.Mesh(tri(), headHaloMat), head: new THREE.Mesh(tri(), headMat) };
    [trail.under, trail.headUnder, trail.line, trail.head].forEach((o, k) => { o.frustumCulled = false; o.renderOrder = k + 1; trail.group.add(o); });
    trailRoot.add(trail.group);
  }
  trail.group.visible = true;
  camCad.copy(camera.position).applyMatrix4(app.model.bounds.toCad);
  const pxAt = 2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) / app.pipe.cssH;    // times the distance: CAD mm per screen pixel
  const pos = new Float32Array(n * 6);
  const head = trail.head.geometry.attributes.position, under = trail.headUnder.geometry.attributes.position;
  for (let i = 0; i < n; i++) {
    const s = st.trails[i];
    const tip = [s[3], s[4], s[5]];
    const d = [s[3] - s[0], s[4] - s[1], s[5] - s[2]];
    const len = Math.hypot(d[0], d[1], d[2]) || 1e-9;
    for (let k = 0; k < 3; k++) d[k] /= len;
    const v = [camCad.x - tip[0], camCad.y - tip[1], camCad.z - tip[2]];
    const px = pxAt * Math.hypot(v[0], v[1], v[2]);
    // across the line as the camera sees it
    const side = [d[1] * v[2] - d[2] * v[1], d[2] * v[0] - d[0] * v[2], d[0] * v[1] - d[1] * v[0]];
    const sl = Math.hypot(side[0], side[1], side[2]) || 1e-9;
    for (let k = 0; k < 3; k++) side[k] /= sl;
    const f = Math.min(1, len / (HEAD_L * px * 1.8));           // the head shrinks with what is left of the path
    const L = HEAD_L * px * f, W = HEAD_W * px * f, E = HEAD_EDGE * px * f;
    pos.set([s[0], s[1], s[2], tip[0] - d[0] * L * 0.75, tip[1] - d[1] * L * 0.75, tip[2] - d[2] * L * 0.75], i * 6);
    setTri(head.array, i, tip, d, side, L, W, 0);
    setTri(under.array, i, tip, d, side, L + E * 0.8, W + E * 1.4, E * 2.2);
  }
  head.needsUpdate = under.needsUpdate = true;
  trail.line.geometry.setPositions(pos);
  trail.line.computeLineDistances();
  // dash lengths are given in screen pixels: line distance is in CAD units, so scale by pixels per CAD unit at the target
  const b = app.model.bounds;
  const dist = camera.position.distanceTo(controls ? controls.target : b.centre);
  trailMat.dashScale = app.pipe.cssH / (2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) * Math.max(dist, 1e-6)) * b.scale;
}

// Quantity labels: "4 ×" beside a group of identical parts that arrive together.
const LABEL_H = 24, LABEL_GAP = 7;                   // screen pixels
const labelTextures = new Map();
const labelSprites = [];

function labelTexture(text, name = false) {
  const key = (name ? 'n:' : 'q:') + text;
  let t = labelTextures.get(key);
  if (t) return t;
  const S = 3, h = LABEL_H, pad = 8;
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  const font = (px) => `700 ${px}px system-ui, "Segoe UI", Roboto, Arial, sans-serif`;
  ctx.font = font(14.5);
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  cv.width = w * S; cv.height = h * S;
  ctx.scale(S, S);
  ctx.beginPath();
  ctx.roundRect(1, 1, w - 2, h - 2, (h - 2) / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = name ? '#5b6470' : '#e25c10';     // a name is not a quantity: no accent colour
  ctx.stroke();
  ctx.font = font(14.5);
  ctx.fillStyle = '#1a1d21';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 0.5);
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData = { w, h };
  labelTextures.set(key, t);
  return t;
}

const capR = new THREE.Vector3(), capU = new THREE.Vector3(), capF = new THREE.Vector3(), capP = new THREE.Vector3();

/**
 * Where the caption of a group of units goes (world space): under the middle of the group as the camera sees it.
 * Measured on the corners of every mesh's own box at home, which is tight also for parts that sit at an angle.
 */
function captionPoint(g) {
  if (!g.corners) {
    const pts = [];
    for (const ui of g.units) {
      const u = app.model.units[ui];
      for (const mesh of u.meshes) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox;
        const chain = [];                                   // the meshes of a unit with several colours sit below its node
        for (let o = mesh; o && o !== u.node; o = o.parent) chain.push(o);
        mA.copy(app.model.cadRoot.matrixWorld).multiply(u.home);
        for (let k = chain.length - 1; k >= 0; k--) mA.multiply(chain[k].matrix);
        for (let c = 0; c < 8; c++) { vA.set(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z).applyMatrix4(mA); pts.push(vA.x, vA.y, vA.z); }
      }
    }
    g.corners = pts;
  }
  camera.matrixWorld.extractBasis(capR, capU, capF);
  let r0 = Infinity, r1 = -Infinity, u0 = Infinity, f0 = Infinity, f1 = -Infinity;
  for (let k = 0; k < g.corners.length; k += 3) {
    capP.set(g.corners[k], g.corners[k + 1], g.corners[k + 2]);
    const r = capP.dot(capR), u = capP.dot(capU), f = capP.dot(capF);
    if (r < r0) r0 = r; if (r > r1) r1 = r; if (u < u0) u0 = u; if (f < f0) f0 = f; if (f > f1) f1 = f;
  }
  return new THREE.Vector3().addScaledVector(capR, (r0 + r1) / 2).addScaledVector(capU, u0).addScaledVector(capF, (f0 + f1) / 2);
}

function updateLabels(st, rings) {
  const groups = app.plan.steps[app.cur].labels;
  const names = app.plan.steps[app.cur].names;
  let used = 0;
  if ((groups.length || names.length) && st.trailAlpha >= 0.02) {
    const b = app.model.bounds;
    const U = app.model.units;
    rightCad.setFromMatrixColumn(camera.matrixWorld, 0).applyMatrix3(b.rotInv).normalize();
    const sy = 2 * LABEL_H * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) / app.pipe.cssH;
    // "show" of a step: every chapter whose finished work the step shows is named, in a caption under it.
    // Captions that would cover each other move down, the upper one first: every name stays readable.
    const placed = [];
    const caps = names.filter((g) => g.units.some((ui) => st.visible[ui])).map((g) => {
      const at = captionPoint(g);
      const tex = labelTexture(g.text, true);
      vA.copy(at).project(camera);
      return { at, tex, x: (vA.x + 1) / 2 * app.pipe.cssW, y: (1 - vA.y) / 2 * app.pipe.cssH + LABEL_GAP, w: tex.userData.w, h: tex.userData.h };
    }).sort((p, q) => p.y - q.y || p.x - q.x);
    for (const c of caps) {
      c.dy = 0;
      for (let moved = true; moved;) {
        moved = false;
        for (const o of placed) if (Math.abs(c.x - o.x) < (c.w + o.w) / 2 + 2 && c.y + c.dy < o.y + o.dy + o.h + 2 && o.y + o.dy < c.y + c.dy + c.h + 2) { c.dy = o.y + o.dy + o.h + 2 - c.y; moved = true; }
      }
      placed.push(c);
      const { at, tex } = c;
      let sp = labelSprites[used];
      if (!sp) {
        sp = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
        sp.renderOrder = 6;
        labelSprites.push(sp);
        overlay.add(sp);
      }
      used++;
      if (sp.material.map !== tex) { sp.material.map = tex; sp.material.needsUpdate = true; }
      sp.material.opacity = st.trailAlpha;
      sp.position.copy(at);
      sp.scale.set(sy * tex.userData.w / tex.userData.h, sy, 1);
      sp.center.set(0.5, 1 + (LABEL_GAP + c.dy) / tex.userData.h);
      sp.visible = true;
    }
    for (const g of groups) {
      if (!st.visible[g.units[0]]) continue;
      // the part that is furthest to the right in the picture carries the label, just beside it
      let best = -Infinity, at = g.units[0];
      for (const ui of g.units) { const c = U[ui].centre; const x = c[0] * rightCad.x + c[1] * rightCad.y + c[2] * rightCad.z; if (x > best) { best = x; at = ui; } }
      const u = U[at];
      const half = 0.5 * (Math.abs(rightCad.x) * (u.box[1][0] - u.box[0][0]) + Math.abs(rightCad.y) * (u.box[1][1] - u.box[0][1]) + Math.abs(rightCad.z) * (u.box[1][2] - u.box[0][2]));
      const ring = rings ? rings.find((r) => r.units.includes(at)) : null;      // a ringed part: the label stands outside its ring
      let sp = labelSprites[used];
      if (!sp) {
        sp = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
        sp.renderOrder = 6;
        labelSprites.push(sp);
        overlay.add(sp);
      }
      used++;
      const tex = labelTexture(g.text);
      if (sp.material.map !== tex) { sp.material.map = tex; sp.material.needsUpdate = true; }
      sp.material.opacity = st.trailAlpha;
      if (ring) ringCentre(ring, st, sp.position).applyMatrix4(b.toWorld);
      else sp.position.set(u.centre[0] + st.offset[at * 3] + rightCad.x * half, u.centre[1] + st.offset[at * 3 + 1] + rightCad.y * half, u.centre[2] + st.offset[at * 3 + 2] + rightCad.z * half).applyMatrix4(b.toWorld);
      sp.scale.set(sy * tex.userData.w / tex.userData.h, sy, 1);
      sp.center.set(-(ring ? ring.r * app.pipe.cssH + RING_BAND / 2 + 3 : LABEL_GAP) / tex.userData.w, 0.5);
      sp.visible = true;
    }
  }
  for (let k = used; k < labelSprites.length; k++) labelSprites[k].visible = false;
}

// ------------------------------------------------------------------ locator rings round very small arriving parts
// A screw of a few millimetres in a picture of the whole machine is a handful of pixels: in print, and in grey print
// above all, it is not found. Such parts get a ring round them, in the colour of the path lines on a white band.
const RING_AT = 0.4;                                 // the ring's radius as a share of its picture's width
const RING_LINE = 3, RING_BAND = 6.4;                // the ring's line and the white band under it, in screen pixels
const ringSprites = [];
const ringMaps = new Map();

/** The ring's picture for a ring of about `radius` screen pixels: its line is as thick at any size, like the path lines. */
function ringTexture(radius) {
  const step = Math.round(Math.log(Math.max(4, radius)) / Math.log(1.06));     // one picture serves radii within 6 %
  let t = ringMaps.get(step);
  if (t) return t;
  const px = 3;                                                                  // texture pixels per screen pixel: sharp when supersampled
  const size = Math.min(2048, Math.round(px * Math.pow(1.06, step) / RING_AT));
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const arc = (w, style) => { ctx.beginPath(); ctx.arc(size / 2, size / 2, RING_AT * size, 0, 2 * Math.PI); ctx.lineWidth = w * RING_AT * size / Math.pow(1.06, step); ctx.strokeStyle = style; ctx.stroke(); };
  arc(RING_BAND, 'rgba(255,255,255,0.94)');
  arc(RING_LINE, '#' + TRAIL.toString(16).padStart(6, '0'));
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  ringMaps.set(step, t);
  return t;
}

/** The middle of a ring's parts as they are in state st, in CAD mm. */
function ringCentre(ring, st, out) {
  const U = app.model.units;
  out.set(0, 0, 0);
  for (const ui of ring.units) { const c = U[ui].centre; out.x += c[0] + st.offset[ui * 3]; out.y += c[1] + st.offset[ui * 3 + 1]; out.z += c[2] + st.offset[ui * 3 + 2]; }
  return out.multiplyScalar(1 / ring.units.length);
}

/**
 * The rings of step i: { share, rings: [{ r, units }] }. share is how much of the picture the step's parts cover when
 * they are seated, drawn alone from the step's view; under LOCATOR_BELOW they get rings. Parts whose rings would touch
 * share one ring, which is as wide as it takes (r, as a share of the picture's height), so rings never overlap.
 * Measured on a small id picture. Borrows the scene.
 */
function locatorOf(i) {
  let L = app.locators.get(i);
  if (L) return L;
  L = { share: 1, rings: [] };
  app.locators.set(i, L);
  const s = app.plan.steps[i];
  const units = app.model.units;
  if (!s.own.length) return L;
  if (!app.probe) app.probe = makeState(units.length);
  const st = evaluate(app.plan, i, 1, app.probe);
  applyUnits(st);
  const b = app.model.bounds;
  probeCam.aspect = camera.aspect;
  applyView(probeCam, stepView(i), b.centre, app.clipRadius);
  const W = 288, H = Math.max(2, Math.round(W / Math.max(0.2, camera.aspect)));
  const own = new Uint8Array(units.length + 1);
  for (const ui of s.own) if (st.visible[ui]) own[ui + 1] = 1;
  for (const ui of s.home) units[ui].node.visible = false;
  const alone = app.pipe.idImage(app.model.scene, probeCam, W, H);
  for (const ui of s.home) units[ui].node.visible = true;
  let n = 0;
  for (let k = 0; k < alone.length; k++) if (own[alone[k]]) n++;
  L.share = n / (W * H);
  if (!n || L.share >= LOCATOR_BELOW) return L;
  const R0 = 2 * LOCATOR_R;                           // in the picture's own measure: its height is 2
  const rings = s.own.filter((ui) => st.visible[ui]).map((ui) => {
    vA.fromArray(units[ui].centre).applyMatrix4(b.toWorld).project(probeCam);
    const p = { ui, x: vA.x * probeCam.aspect, y: vA.y };
    return { x: p.x, y: p.y, r: R0, pts: [p] };
  });
  for (let merged = true; merged;) {
    merged = false;
    for (let a = 0; a < rings.length && !merged; a++) for (let c = a + 1; c < rings.length && !merged; c++) {
      const A = rings[a], C = rings[c];
      if (Math.hypot(A.x - C.x, A.y - C.y) > (A.r + C.r) * 1.1) continue;
      const pts = A.pts.concat(C.pts);
      const x = pts.reduce((sum, p) => sum + p.x, 0) / pts.length, y = pts.reduce((sum, p) => sum + p.y, 0) / pts.length;
      rings.splice(c, 1);
      rings[a] = { x, y, r: Math.max(R0, Math.max(...pts.map((p) => Math.hypot(p.x - x, p.y - y))) + 0.7 * R0), pts };
      merged = true;
    }
  }
  if (rings.length <= 4) L.rings = rings.map((r) => ({ r: r.r / 2, units: r.pts.map((p) => p.ui) }));   // more: scattered all over the picture, rings would only add noise
  return L;
}

function updateLocators(st, rings) {
  let used = 0;
  if (rings.length && st.trailAlpha >= 0.02) {
    const b = app.model.bounds;
    for (const ring of rings) {
      const size = 2 * (ring.r / RING_AT) * Math.tan(THREE.MathUtils.degToRad(FOV) / 2);
      let sp = ringSprites[used];
      if (!sp) {
        sp = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
        sp.renderOrder = 5;
        ringSprites.push(sp);
        overlay.add(sp);
      }
      used++;
      const tex = ringTexture(ring.r * app.pipe.cssH);
      if (sp.material.map !== tex) { sp.material.map = tex; sp.material.needsUpdate = true; }
      sp.material.opacity = st.trailAlpha;
      ringCentre(ring, st, sp.position).applyMatrix4(b.toWorld);
      sp.scale.set(size, size, 1);
      sp.visible = true;
    }
  }
  for (let k = used; k < ringSprites.length; k++) ringSprites[k].visible = false;
}

// ------------------------------------------------------------------ scene state
const mA = new THREE.Matrix4();
const mB = new THREE.Matrix4();
const vA = new THREE.Vector3();

function applyUnits(st) {
  for (const u of app.model.units) {
    const i = u.index;
    const vis = st.visible[i] === 1;
    u.node.visible = vis;
    if (!vis) continue;
    const mix = st.mix[i];
    if (u.mix !== mix) { for (const mesh of u.meshes) mesh.material.uniforms.uMix.value = mix; u.mix = mix; }
    const ox = st.offset[i * 3], oy = st.offset[i * 3 + 1], oz = st.offset[i * 3 + 2], spin = st.spin[i];
    if (ox === 0 && oy === 0 && oz === 0 && spin === 0) {
      if (!u.atHome) { u.node.matrix.copy(u.home); u.node.matrixWorldNeedsUpdate = true; u.atHome = true; }
      continue;
    }
    u.atHome = false;
    mA.copy(u.home);
    if (spin !== 0) {                                    // turn about the travel axis through the pivot
      const p = st.pivot[i];
      mA.premultiply(mB.makeTranslation(-p.point[0], -p.point[1], -p.point[2]));
      mA.premultiply(mB.makeRotationAxis(vA.fromArray(p.axis), spin));
      mA.premultiply(mB.makeTranslation(p.point[0], p.point[1], p.point[2]));
    }
    mA.premultiply(mB.makeTranslation(ox, oy, oz));      // offsets are CAD mm in CAD axes: unit nodes sit directly under CAD_ROOT
    u.node.matrix.copy(mA);
    u.node.matrixWorldNeedsUpdate = true;
  }
}

function corners(boxes, toWorld) {
  const pts = new Float32Array(boxes.length * 24);
  let k = 0;
  for (const b of boxes) for (let c = 0; c < 8; c++) {
    vA.set(b[c & 1][0], b[(c >> 1) & 1][1], b[(c >> 2) & 1][2]).applyMatrix4(toWorld);
    pts[k++] = vA.x; pts[k++] = vA.y; pts[k++] = vA.z;
  }
  return pts;
}

/** camera.up of a step (a direction in CAD axes that points up on the screen) in world space, or null. */
function stepUp(i) {
  const u = (app.plan.steps[i].src.camera || {}).up;
  if (!(Array.isArray(u) && u.length === 3 && u.every(Number.isFinite) && Math.hypot(u[0], u[1], u[2]) > 1e-6)) return null;
  return new THREE.Vector3(u[0], u[1], u[2]).applyMatrix3(app.model.bounds.rot).normalize();
}

/**
 * The orbit turns about the camera's up. OrbitControls reads that once, when it is made: tell it when a step has set
 * another up (camera.up of the step), so that dragging sideways turns the picture about what is up in it.
 */
const ORBIT_UP = new THREE.Vector3(0, 1, 0);
function syncOrbitUp() {
  if (!controls || !controls._quat || !controls._quatInverse) return;
  controls._quat.setFromUnitVectors(camera.up, ORBIT_UP);
  controls._quatInverse.copy(controls._quat).invert();
}

/** The camera view of step i: camera.dir (CAD axes) turned into world space, framing computed from the boxes. */
function stepView(i) {
  let v = app.views.get(i);
  if (v) return v;
  const b = app.model.bounds;
  const cam = app.plan.steps[i].src.camera || {};
  const d = cam.dir;
  const dir = Array.isArray(d) && d.length === 3 && d.every(Number.isFinite) && Math.hypot(d[0], d[1], d[2]) > 1e-6
    ? new THREE.Vector3(d[0], d[1], d[2]).applyMatrix3(b.rot).normalize()
    : new THREE.Vector3(1, 0.6, 1).normalize();
  // camera.zoom and camera.target (written by "Use this view") sit on top of the automatic framing from that direction
  const auto = fitView(corners(fitBoxes(app.plan, i), b.toWorld), dir, FOV, camera.aspect, 0.8, stepUp(i));
  const t = cam.target;
  const target = Array.isArray(t) && t.length === 3 && t.every(Number.isFinite) ? new THREE.Vector3(t[0], t[1], t[2]).applyMatrix4(b.toWorld) : null;
  v = withCamera(auto, cam.zoom, target);
  app.views.set(i, v);
  return v;
}

/**
 * The units that hide parts of step i, seen from the step's view with the step set to time t. groups: lists of unit
 * indices, each judged on its own. A group counts as hidden only when most of it is covered: less than GHOST_BELOW of
 * what it would show alone can be seen. Then the covering units are peeled away layer by layer until GHOST_UNTIL of it
 * shows. gone: units that are see-through already and so cover nothing. Measured on a small id picture: the step's
 * parts alone, then with everything. Borrows the scene.
 */
function hidersOf(i, t, groups, gone = [], below = GHOST_BELOW) {
  const out = [];
  const s = app.plan.steps[i];
  const units = app.model.units;
  if (!groups.length || !s.own.length || !s.home.length) return out;
  if (!app.probe) app.probe = makeState(units.length);
  applyUnits(evaluate(app.plan, i, t, app.probe));
  const b = app.model.bounds;
  probeCam.aspect = camera.aspect;
  applyView(probeCam, stepView(i), b.centre, app.clipRadius);
  const W = 288, H = Math.max(2, Math.round(W / Math.max(0.2, camera.aspect)));
  const own = new Uint8Array(units.length + 1);          // the step's own units never count as cover
  const groupOf = new Int16Array(units.length + 1).fill(-1);
  for (const ui of s.own) own[ui + 1] = 1;
  groups.forEach((g, k) => { for (const ui of g) groupOf[ui + 1] = k; });
  for (const ui of s.home) units[ui].node.visible = false;
  const alone = app.pipe.idImage(app.model.scene, probeCam, W, H);
  const total = new Float64Array(groups.length);
  for (let k = 0; k < alone.length; k++) { const g = groupOf[alone[k]]; if (g >= 0) total[g]++; }
  for (const ui of s.home) units[ui].node.visible = true;
  for (const ui of gone) units[ui].node.visible = false;
  const open = groups.map((g, k) => total[k] >= 12);     // groups still to be judged or uncovered; too small to judge: left alone
  for (let round = 0; round < 4 && open.some(Boolean); round++) {
    const all = app.pipe.idImage(app.model.scene, probeCam, W, H);
    const seen = new Float64Array(groups.length);
    const cover = groups.map(() => new Map());
    for (let k = 0; k < all.length; k++) {
      const g = groupOf[alone[k]];
      if (g < 0 || !open[g]) continue;
      if (own[all[k]]) seen[g]++; else cover[g].set(all[k], (cover[g].get(all[k]) || 0) + 1);
    }
    const peel = new Set();
    groups.forEach((g, k) => {
      if (!open[k]) return;
      if (seen[k] >= (round === 0 ? below : GHOST_UNTIL) * total[k]) { open[k] = false; return; }
      for (const [id, c] of cover[k]) if (id > 0 && c >= 0.06 * total[k]) peel.add(id - 1);
    });
    if (!peel.size) break;
    for (const ui of peel) { units[ui].node.visible = false; out.push(ui); }
  }
  return out;
}

/**
 * What is drawn see-through in step i, and when: a list of moments { t, set, sig } in step time, set = unit indices.
 *   end    what hides the step's parts when everything is seated, as seen from the step's view. It is see-through from
 *          the moment the camera has arrived, so that the place the parts go to is seen for the whole step.
 *   way in whatever also hides a parts entry that waits at its start or is on its way, looked at a few times along the
 *          way (GHOST_POSES). It is see-through for that stretch only, so that the part is seen from the first frame.
 * Between two moments the picture cross-fades (ghostAt). Empty sets when the parts can be seen well enough anyway.
 */
function ghostKeys(i) {
  let keys = app.ghosts.get(i);
  if (keys) return keys;
  const s = app.plan.steps[i];
  const T = s.timing;
  const key = (t, set) => { const list = [...new Set(set)].sort((a, b) => a - b); return { t, set: list, sig: list.join('.') }; };
  const end = hidersOf(i, 1, [s.own]);
  keys = [key(0, [])];
  const nE = s.entries.length;
  const flying = (tm) => s.entries.filter((e, k) => e.motion === 'slide' && !e.fromStart && 1 - ease(tm * nE - k) > 0.004 && Math.hypot(e.from[0], e.from[1], e.from[2]) > 1e-6).map((e) => e.units);
  if (s.home.length && flying(0).length) {
    const n = Math.min(GHOST_POSES[1], GHOST_POSES[0] * nE);
    for (let j = 0; j < n; j++) {
      const tm = j / n;
      const t = T.camEnd + tm * (T.moveEnd - T.camEnd);
      const groups = flying(tm);
      keys.push(key(t, groups.length ? [...end, ...hidersOf(i, t, groups, end, GHOST_WAY_BELOW)] : end));
    }
  } else keys.push(key(T.camEnd, end));
  keys.push(key(T.moveEnd, end));
  if (T.moveEnd < 1) keys.push(key(1, end));
  app.ghosts.set(i, keys);
  return keys;
}

/** The two moments of ghostKeys(i) that time t lies between, and how far the picture has changed from a to b (0..1, eased). */
function ghostAt(i, t) {
  const keys = ghostKeys(i);
  let j = 0;
  while (j + 2 < keys.length && t >= keys[j + 1].t) j++;
  const a = keys[j], b = keys[j + 1];
  return { a, b, k: b.t > a.t ? ease((t - a.t) / (b.t - a.t)) : 1 };
}

function update() {
  const { plan, state } = app;
  const ghost = ghostAt(app.cur, app.t);        // borrows the scene: must come before the step is set up
  const rings = locatorOf(app.cur).rings;       // the same
  evaluate(plan, app.cur, app.t, state);
  applyUnits(state);
  const b = app.model.bounds;
  if (!app.userCam) {
    const v1 = stepView(app.cur);
    const v0 = app.from || (app.cur > 0 ? stepView(app.cur - 1) : v1);
    let v = blendViews(v0, v1, ease(app.t / plan.steps[app.cur].timing.camEnd));
    if (app.glide) {                                     // interactive only: a short glide back from the reader's own view
      const k = (performance.now() - app.glide.t0) / 450;
      if (k >= 1) app.glide = null; else { v = blendViews(app.glide.from, v, ease(k)); app.dirty = true; }
    }
    applyView(camera, v, b.centre, app.clipRadius);
    syncOrbitUp();
    if (controls) controls.target.copy(v.target);
  } else {
    setClip(camera, b.centre, app.clipRadius);
  }
  updateTrails(state);
  updateLabels(state, rings);
  updateLocators(state, rings);
  let fade = null;
  const { a: ga, b: gb, k: gk } = ghost;
  if (ga.set.length || gb.set.length) {
    // What hides the step's parts turns see-through while the camera arrives; what hides them only on their way in
    // is see-through for that stretch. The frame is a cross-fade of the picture with the units of the moment before
    // see-through and the one with those of the moment after: without a, without b, and with everything (share GHOST).
    const show = (set) => (on) => { for (const ui of set) if (state.visible[ui]) app.model.units[ui].node.visible = on; };
    const wa = (1 - GHOST) * (1 - gk), wb = (1 - GHOST) * gk;
    if (ga.sig === gb.sig) fade = { alpha: 1 - (1 - GHOST), show: show(gb.set) };
    else if (!ga.set.length) fade = { alpha: 1 - wb, show: show(gb.set) };
    else if (!gb.set.length) fade = { alpha: 1 - wa, show: show(ga.set) };
    else fade = { alpha: 1 - (1 - GHOST), show: show(ga.set), other: { weight: wb, show: show(gb.set) } };
  } else if (state.fadeAlpha >= 0) {
    fade = { alpha: state.fadeAlpha, show: (on) => { for (const u of app.model.units) if (state.fading[u.index]) u.node.visible = on; } };
  }
  app.pipe.render(app.model.scene, camera, fade, overlay);
}

/** The units that are drawn see-through at time t of step i. */
function seeThrough(i, t) {
  const { a, b, k } = ghostAt(i, t);
  return [...new Set([...(k < 0.98 ? a.set : []), ...(k > 0.02 ? b.set : [])])];
}

function frame(now) {
  requestAnimationFrame(frame);
  if (app.playing) {
    app.t = Math.min(1, Math.max(0, now - app.t0) / (app.plan.steps[app.cur].timing.duration * 1000));
    if (app.t >= 1) app.playing = false;
    app.dirty = true;
  }
  if (!app.dirty) return;
  app.dirty = false;
  update();
}

function go(i, animate = true) {
  const n = app.plan.steps.length;
  i = Math.min(n - 1, Math.max(0, i));
  if (app.menu) app.menu.close();
  $('#chapterCard').hidden = true;                    // a chapter's opening card never outlives a change of step
  app.card = null;
  const still = !animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  app.from = viewOf(camera, controls ? controls.target : app.model.bounds.centre);   // glide from wherever the reader is looking
  app.glide = null;
  app.userCam = false;
  $('#resetView').hidden = true;
  app.cur = i;
  app.t = still ? 1 : 0;
  app.t0 = performance.now();
  app.playing = !still;
  if (SHOW_UI) showStep(i);
  app.dirty = true;
}

// ------------------------------------------------------------------ thumbnails
const tight = new THREE.Box3();

/**
 * For the picture of what a chapter built: the direction and the up of the chapter's last step, when that step has an up
 * of its own (camera.up of the step), so that the picture stands as the steps of the chapter show it. Else null.
 */
function chapterView(chapterId) {
  let last = -1;
  app.plan.steps.forEach((s, i) => { if (s.src.chapter === chapterId) last = i; });
  const v = last < 0 || !stepUp(last) ? null : stepView(last);
  return v && v.up ? { dir: v.dir.clone(), up: v.up.clone() } : null;
}

function thumbnail(key, unitIdx, size = 168, lines = 0, view = null) {
  if (!unitIdx.length) return '';                       // nothing to show (a chapter of actions only): no picture, not an empty one
  if (view) key += '^' + [...view.dir.toArray(), ...view.up.toArray()].map((x) => x.toFixed(4)).join(',');
  if (app.thumbs.has(key)) return app.thumbs.get(key);
  const { model, pipe } = app;
  const b = model.bounds;
  for (const u of model.units) u.node.visible = false;
  const pts = [];
  for (const ui of unitIdx) {
    const u = model.units[ui];
    u.node.visible = true;
    u.node.matrix.copy(u.home); u.node.matrixWorldNeedsUpdate = true; u.atHome = true;
    for (const mesh of u.meshes) mesh.material.uniforms.uMix.value = 0;
    u.mix = 0;
    u.node.updateMatrixWorld(true);
    for (const mesh of u.meshes) {                      // corners of each mesh's own box: tight also for parts that sit at an angle
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      tight.copy(mesh.geometry.boundingBox);
      for (let c = 0; c < 8; c++) {
        vA.set(c & 1 ? tight.max.x : tight.min.x, c & 2 ? tight.max.y : tight.min.y, c & 4 ? tight.max.z : tight.min.z).applyMatrix4(mesh.matrixWorld);
        pts.push(vA.x, vA.y, vA.z);
      }
    }
  }
  // one part: look at it along its own axes, as its drawing would; several units: the usual view from above;
  // view (see chapterView): as the last step of the chapter that built it shows it
  const dir = view ? view.dir.clone() : new THREE.Vector3(1, 0.62, 0.9).normalize();
  if (!view && unitIdx.length === 1) dir.transformDirection(model.units[unitIdx[0]].node.matrixWorld);
  const v = fitView(pts, dir, FOV, 1, 0.84, view ? view.up : null);
  applyView(thumbCam, v, v.target, v.dist * 0.9);
  const url = pipe.thumbnail(model.scene, thumbCam, size, 0xffffff, lines);
  app.thumbs.set(key, url);
  app.dirty = true;                                     // the scene was borrowed: put the step back
  return url;
}

// ------------------------------------------------------------------ page
function chapterTitle(id) {
  const c = app.plan.chapters.get(id);
  return (c && c.title) || id || '';
}

/** An optional chapter: null when the chapter is not optional, else its condition ('' when none is given). */
function chapterOptional(id) {
  return optionalOf(app.plan.chapters.get(id));
}

/** Show or hide an "Optional" line: the mark and the condition of the chapter. */
function setOptional(box, cond) {
  box.hidden = cond === null;
  box.replaceChildren(...(cond === null ? [] : [el('b', null, 'Optional'), document.createTextNode(cond)]));
}

/** Name and second line of a parts row: a part as the steps file shows it, a mounted sub-assembly by what its chapter built. */
function rowName(row) {
  if (!row.sub) { const given = shownAs(row.file, row.kind); return { name: given.name, kind: given.kind, line: row.file }; }
  return subAssembly(app.plan.chapters.get(row.chapter) || null, app.plan.chapterOrder.indexOf(row.chapter) + 1, row.units.length);
}

/** One row of a parts list: a part with its count, or a finished sub-assembly that is brought in as one piece. */
function partRow(row) {
  const li = el('li');
  const img = el('img');
  img.alt = '';
  img.width = 56; img.height = 56;
  img.src = thumbnail(row.key, row.sub ? row.units : [row.units[0]], 168, 0, row.sub ? chapterView(row.chapter) : null);
  const shown = rowName(row);
  const nm = el('span', 'nm', shown.name);
  if (shown.kind) nm.append(el('span', 'kd', shown.kind));
  li.title = shown.line;
  if (row.sub) li.dataset.sub = '1';
  li.append(img, el('span', 'qty', (row.sub ? 1 : row.units.length) + ' \u00d7'), nm);
  return li;
}

/** Review mode: a row of the step's parts opens the menu of that part. */
function menuRow(row) {
  const li = partRow(row);
  li.className = 'menu';
  li.tabIndex = 0;
  li.setAttribute('role', 'button');
  li.title += '\nClick: put it in another step, or change how it comes in';
  const open = () => app.menu.about({ row, at: li.getBoundingClientRect() });
  li.addEventListener('click', open);
  li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); open(); } });
  return li;
}

/** One row of a parts list as data: what partRow() shows, for tools that lay a step out themselves. */
function rowInfo(row, size = 168) {
  const shown = rowName(row);
  return {
    name: shown.name,
    kind: shown.kind,
    line: row.sub ? shown.line : shown.name,
    count: row.sub ? 1 : row.units.length,
    sub: !!row.sub,
    file: row.sub ? null : row.file,
    picture: thumbnail(size === 168 ? row.key : row.key + '@' + size, row.sub ? row.units : [row.units[0]], size, 0, row.sub ? chapterView(row.chapter) : null),
  };
}

function showStep(i) {
  const { plan } = app;
  const n = plan.steps.length;
  const src = plan.steps[i].src;
  const approved = src.status === 'approved';
  $('#chapName').textContent = chapterTitle(src.chapter);
  $('#counter').textContent = `${i + 1} / ${n}`;
  $('#progressFill').style.width = (100 * (i + 1) / n) + '%';
  $('#stepNoText').textContent = `Step ${i + 1} of ${n}`;
  // a step nobody has checked says so, and carries the planner's serious doubts with it, also for a reader
  $('#stepMark').hidden = approved;
  setOptional($('#stepOpt'), chapterOptional(src.chapter));   // a step of an optional chapter says so, with the condition
  $('#title').textContent = src.title || '';
  $('#text').textContent = src.text || '';
  $('#doubts').replaceChildren(...(approved ? [] : seriousFlags(src)).map((d) => {
    const li = el('li');
    li.append(el('b', null, 'Open doubt: ' + d.label), document.createTextNode(d.text.charAt(0).toUpperCase() + d.text.slice(1)));
    return li;
  }));

  $('#parts').replaceChildren(...partsList(plan, i).map(REVIEW ? menuRow : partRow));

  const tools = $('#tools');
  tools.replaceChildren(...(src.tools || []).map((t) => el('span', null, toolName(t))));

  const notes = $('#notes');
  notes.replaceChildren();
  (src.notes || []).forEach((note, k) => {
    const li = el('li', note.kind === 'warning' ? 'warning' : 'note');
    li.append(el('b', null, note.kind || 'note'), document.createTextNode(note.text || ''));
    if (REVIEW) {
      const meta = el('span', 'meta', 'source: ' + (note.source || 'unknown'));
      const lab = el('label');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = !!note.confirmed;
      cb.addEventListener('change', () => edit({ do: 'set', step: src.id, notes: src.notes.map((x, j) => (j === k ? { ...x, confirmed: cb.checked } : x)) }));
      lab.append(cb, document.createTextNode('confirmed'));
      const rm = el('button', 'link', 'remove');
      rm.type = 'button';
      rm.addEventListener('click', () => edit({ do: 'set', step: src.id, notes: src.notes.filter((x, j) => j !== k) }));
      meta.append(lab, rm);
      li.append(meta);
    }
    notes.append(li);
  });

  $('#prev').disabled = i === 0;
  $('#next').disabled = i === n - 1;
  document.querySelectorAll('#toc ol button').forEach((b) => {
    if (b.dataset.id === src.id) { b.setAttribute('aria-current', 'step'); if (!$('#drawer').hidden && !tocStays) b.scrollIntoView({ block: 'nearest' }); } else b.removeAttribute('aria-current');
  });
  canvas.setAttribute('aria-label', `3D view of step ${i + 1}: ${src.title || ''}`);
  $('#live').textContent = `Step ${i + 1} of ${n}: ${src.title || ''}. ${src.text || ''}`;
  $('#pickInfo').hidden = true;
  if (!CAPTURE && src.id) {
    const hash = '#step=' + encodeURIComponent(src.id);
    if (location.hash !== hash) history.replaceState(null, '', hash);
  }
  if (REVIEW) showReview(i);
}

/** The line for the whole manual. Shown while any step is still only proposed. */
function manualLine(ms) {
  const hand = REVIEW ? app.doc.steps.filter((s) => s.pinned === true && s.status !== 'approved').length : 0;
  return `${ms.proposed} of ${ms.total} steps proposed, ${ms.approved} approved, ${ms.doubts || 'none'} with open doubts` + (hand ? `, ${hand} changed by you` : '');
}

let tocStays = false;            // review mode: the list does not jump to the step on screen while the owner works in it

/** The handle to drag a row of the contents by (review mode). */
function grip() {
  const g = el('span', 'grip');
  g.setAttribute('aria-hidden', 'true');
  g.innerHTML = '<svg viewBox="0 0 14 18"><circle cx="4" cy="3" r="1.6"/><circle cx="10" cy="3" r="1.6"/><circle cx="4" cy="9" r="1.6"/><circle cx="10" cy="9" r="1.6"/><circle cx="4" cy="15" r="1.6"/><circle cx="10" cy="15" r="1.6"/></svg>';
  return g;
}

function buildToc() {
  const toc = $('#toc');
  const top = toc.scrollTop;
  const told = REVIEW && app.rk ? app.rk.openPerStep() : new Map();
  toc.replaceChildren();
  const ms = app.manual = manualState(app.doc);
  const line = $('#manualState');
  line.hidden = ms.proposed === 0;
  line.replaceChildren(el('b', null, 'Proposal'), el('span', 'long', manualLine(ms)), el('span', 'short', `${ms.proposed} proposed, ${ms.approved} approved, ${ms.doubts || 'no'} open doubts`));
  if (ms.proposed > 0) toc.append(el('p', 'tocState', `Proposal, not checked yet: ${manualLine(ms)}.`));
  if (REVIEW) { toc.classList.add('edit'); toc.append(el('p', 'tocHint', 'Drag a step or a chapter to another place.')); }
  let ol = null, last = null;
  app.plan.steps.forEach((s, i) => {
    if (s.src.chapter !== last) {
      last = s.src.chapter;
      const chapter = last;
      const h = el('h3');
      const hb = el('button', null, chapterTitle(chapter));
      hb.type = 'button';
      hb.title = 'What this chapter needs';
      hb.addEventListener('click', () => { leaveDrawer(); showChapterCard(chapter); });
      const cond = chapterOptional(chapter);
      if (cond !== null) { hb.append(el('span', 'opt', 'optional')); h.dataset.optional = '1'; }
      h.append(hb);
      if (REVIEW) {
        h.dataset.chapter = chapter;
        h.dataset.title = chapterTitle(chapter);
        h.append(grip());
      }
      toc.append(h);
      if (cond) toc.append(el('p', 'tocOpt', cond));
      ol = el('ol');
      toc.append(ol);
    }
    const li = el('li');
    const b = el('button');
    b.type = 'button';
    b.dataset.id = s.src.id;
    b.append(el('span', 'n', String(i + 1)), el('span', 't', s.src.title || s.src.id));
    const approved = s.src.status === 'approved';
    const flags = (s.src.flags || []).length;
    if (approved) { if (REVIEW || ms.proposed > 0) b.append(el('span', 'st ok', 'approved')); }
    else if (seriousFlags(s.src).length) b.append(el('span', 'st doubt', 'open doubt'));
    else if (s.src.pinned === true && REVIEW) { const n = new Set((s.src.flags || []).filter((f) => f !== NOT_MEASURED)).size; b.append(el('span', 'st hand', 'changed by you' + (n ? `, ${n} flag${n === 1 ? '' : 's'}` : ''))); }
    else if (REVIEW && flags) b.append(el('span', 'st fl', flags + (flags === 1 ? ' flag' : ' flags')));
    else if (!REVIEW) b.append(el('span', 'st prop', 'proposed'));
    b.addEventListener('click', () => { leaveDrawer(); go(i); });
    li.append(b);
    if (REVIEW) {
      const n = told.get(s.src.id);
      if (n) b.append(el('span', 'st rk', n === 1 ? 'remark' : n + ' remarks'));
      li.dataset.step = s.src.id;
      li.append(grip());
    }
    ol.append(li);
  });
  if (REVIEW) toc.scrollTop = top;
}

/** Give focus back to a button without leaving a focus ring on it; the ring returns with the next Tab. */
function focusQuietly(b) {
  b.classList.add('quiet');
  b.addEventListener('blur', () => b.classList.remove('quiet'), { once: true });
  b.focus({ preventScroll: true });
}

// Review mode on a wide screen: the contents stand beside the picture and stay open while the owner works in them.
const WIDE = window.matchMedia('(min-width: 1100px)');
const beside = () => REVIEW && WIDE.matches;

function openDrawer(on, focus = true) {
  $('#app').classList.toggle('docked', on && beside());
  $('#drawer').hidden = !on;
  $('#scrim').hidden = !on || beside();
  $('#menuBtn').setAttribute('aria-expanded', String(on));
  if (REVIEW) remember('contents', on && beside() ? 'open' : null);
  if (on) {
    const cur = $('#toc ol button[aria-current="step"]');
    if (cur) { cur.scrollIntoView({ block: 'center' }); if (focus) cur.focus(); }
  } else if (focus) focusQuietly($('#menuBtn'));
}

/** A step or a chapter was chosen in the contents: they close, unless they stand beside the picture. */
function leaveDrawer() { if (!beside()) openDrawer(false); }

/** Something this tab remembers over a reload. value: undefined reads, null forgets. */
function remember(name, value) {
  try {
    const key = 'player.' + name;
    if (value === undefined) return sessionStorage.getItem(key);
    if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value);
  } catch { /* storage is switched off: nothing is remembered */ }
  return null;
}

// ------------------------------------------------------------------ chapter card: what a chapter needs, before its first step
function showChapterCard(chapterId) {
  const need = chapterNeeds(app.plan, chapterId);
  if (need.first < 0) return;
  const chapters = [...new Set(app.plan.steps.map((s) => s.src.chapter))];
  const cond = chapterOptional(chapterId);
  $('#ccKicker').textContent = `Chapter ${chapters.indexOf(chapterId) + 1} of ${chapters.length} \u00b7 ${need.steps} step${need.steps === 1 ? '' : 's'}${cond !== null ? ' \u00b7 optional' : ''}`;
  $('#ccTitle').textContent = chapterTitle(chapterId);
  setOptional($('#ccOptional'), cond);
  // the finished chapter: what is on the bench or on the machine after its last step
  const end = app.plan.steps[need.last];
  const pic = thumbnail('chapter:' + chapterId, [...end.home, ...end.own], 420, 2.2, chapterView(chapterId));
  $('#ccPic').hidden = !pic;
  if (pic) $('#ccPic').src = pic; else $('#ccPic').removeAttribute('src');
  $('#ccPic').alt = `The finished chapter "${chapterTitle(chapterId)}"`;
  $('#ccPartsBox').hidden = need.rows.length === 0;     // a chapter of actions only (calibrate, check) needs no parts
  $('#ccCols').hidden = need.rows.length === 0 && need.tools.length === 0;
  $('#ccParts').replaceChildren(...need.rows.map(partRow));
  $('#ccToolsBox').hidden = need.tools.length === 0;
  $('#ccTools').replaceChildren(...need.tools.map((t) => el('span', null, toolName(t))));
  app.card = { chapter: chapterId, first: need.first };
  $('#chapterCard').hidden = false;
  focusQuietly($('#ccGo'));
}

function closeChapterCard(start) {
  if ($('#chapterCard').hidden) return;
  $('#chapterCard').hidden = true;
  const c = app.card;
  app.card = null;
  if (start && c) go(c.first);
}

/** Leave the reader's own orbit and glide back to the step's view. */
function resetView() {
  if (!app.userCam) return;
  app.glide = { from: viewOf(camera, controls.target), t0: performance.now() };
  app.userCam = false;
  $('#resetView').hidden = true;
  app.dirty = true;
}
function stepFromHash() {
  const m = /(?:^#|&)step=([^&]+)/.exec(location.hash);
  if (!m) return -1;
  let id = m[1];
  try { id = decodeURIComponent(id); } catch { /* keep as written */ }
  return app.plan.steps.findIndex((s) => s.src.id === id);
}

/** Next step. A reader who enters a new chapter this way first gets its opening card. */
function nextStep() {
  if (app.card && app.card.auto) { closeChapterCard(true); return; }      // "Next" on an opening card starts its chapter
  const i = app.cur + 1;
  if (i >= app.plan.steps.length) return;
  const chapter = app.plan.steps[i].src.chapter;
  if (!CARDS || chapter === app.plan.steps[app.cur].src.chapter) { go(i); return; }
  go(i);
  holdForCard(chapter);
}

/** The step waits at its start behind the opening card of its chapter. */
function holdForCard(chapter) {
  app.playing = false;
  app.t = 0;
  app.dirty = true;
  showChapterCard(chapter);
  if (app.card) app.card.auto = true;
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => { /* refused by the browser: nothing to do */ });
}

function wireUi() {
  $('#prev').addEventListener('click', () => go(app.cur - 1));
  $('#next').addEventListener('click', nextStep);
  $('#replay').addEventListener('click', () => { if (app.card && app.card.auto) closeChapterCard(true); else go(app.cur); });
  $('#menuBtn').addEventListener('click', () => openDrawer($('#drawer').hidden));
  $('#drawerClose').addEventListener('click', () => openDrawer(false));
  $('#scrim').addEventListener('click', () => openDrawer(false));
  $('#resetView').addEventListener('click', resetView);
  $('#manualState').addEventListener('click', () => openDrawer(true));
  $('#homeBtn').addEventListener('click', () => { go(0); if (CARDS) holdForCard(app.plan.steps[0].src.chapter); });
  $('#ccGo').addEventListener('click', () => closeChapterCard(true));
  $('#chapterCard').addEventListener('click', (e) => { if (e.target === e.currentTarget && app.card) closeChapterCard(!!app.card.auto); });
  const fs = $('#fsBtn');
  if (document.fullscreenEnabled) {
    fs.hidden = false;
    fs.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', () => {
      const on = !!document.fullscreenElement;
      fs.setAttribute('aria-pressed', String(on));
      fs.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
    });
  }
  window.addEventListener('hashchange', () => { const i = stepFromHash(); if (i >= 0 && i !== app.cur) { closeChapterCard(false); go(i); } });
  window.addEventListener('keydown', (e) => {
    if (app.menu && app.menu.open && e.key === 'Escape') { app.menu.close(); e.preventDefault(); return; }
    if (!$('#qView').hidden) {                           // the Questions view covers the steps: only Escape, and Ctrl+S, mean something
      if (e.key === 'Escape') { closeQ(); e.preventDefault(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
      return;
    }
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (REVIEW && key === 's') { e.preventDefault(); save(); }
      else if (REVIEW && key === 'z' && !e.altKey) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (REVIEW && key === 'y') { e.preventDefault(); redo(); }
      return;
    }
    if (e.altKey) return;
    const onButton = e.target.tagName === 'BUTTON';
    if (!$('#chapterCard').hidden) {                     // the opening card of a chapter: Enter, Space, Escape or Next start the chapter
      if (e.key === 'Escape') { closeChapterCard(!!app.card.auto); e.preventDefault(); }       // a card opened from the contents just closes
      else if (e.key === 'ArrowRight' || e.key === 'PageDown' || (!onButton && (e.key === 'Enter' || e.key === ' '))) { closeChapterCard(true); e.preventDefault(); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { const first = app.card.first; closeChapterCard(false); go(Math.max(0, first - 1)); e.preventDefault(); }
      return;
    }
    switch (e.key) {
      case 'ArrowRight': case 'PageDown': nextStep(); break;
      case 'ArrowLeft': case 'PageUp': go(app.cur - 1); break;
      case 'Home': go(0); break;
      case 'End': go(app.plan.steps.length - 1); break;
      case ' ': if (onButton) return; go(app.cur); break;
      case 'r': case 'R': go(app.cur); break;
      case 'm': case 'M': openDrawer($('#drawer').hidden); break;
      case 'f': case 'F': if (document.fullscreenEnabled) toggleFullscreen(); break;
      case '0': resetView(); break;
      case 'Escape': if (!$('#drawer').hidden && !beside()) openDrawer(false); else return; break;
      default: return;
    }
    e.preventDefault();
  });

  // a tap on a part (not a drag) names it
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || performance.now() - down.t > 500) return;
    const r = canvas.getBoundingClientRect();
    if (app.dirty) { app.dirty = false; update(); }
    const ui = app.pipe.pick(e.clientX - r.left, e.clientY - r.top);
    const info = $('#pickInfo');
    if (ui < 0 || !app.model.units[ui]) { info.hidden = true; return; }
    if (app.menu) { app.menu.about({ unit: ui, at: { x: e.clientX, y: e.clientY } }); return; }
    const u = app.model.units[ui];
    const given = shownAs(u.file, u.kind);
    info.replaceChildren(el('strong', null, given.name), document.createTextNode(' '), el('small', null, [given.kind, u.id].filter(Boolean).join(' \u00b7 ')));
    info.hidden = false;
  });
  window.addEventListener('beforeunload', (e) => { if (app.changed || (app.q && app.q.changed)) { e.preventDefault(); e.returnValue = ''; } });
}

// ------------------------------------------------------------------ review mode
function setMsg(text, cls = '') {
  const msg = $('#rvMsg');
  msg.className = cls;
  msg.textContent = text;
}

const EDIT_WORD = { camera: 'view' };

function showEdited(src) {
  const list = Array.isArray(src.edited) ? src.edited : [];
  $('#rvEdited').textContent = list.length ? 'Your edits on this step: ' + list.map((f) => EDIT_WORD[f] || f).join(', ') + '.' : '';
}

/** force: also fields that have the focus take what the file says (after undo, or when the file changed on disk). */
function showReview(i, force = false) {
  const src = app.plan.steps[i].src;
  const approved = src.status === 'approved';
  const st = $('#rvStatus');
  const hand = src.pinned === true && !approved;
  st.textContent = 'Status: ' + (src.status || 'proposed') + (hand ? ', changed by you' : '') + (src.id ? '  \u00b7  ' + src.id : '');
  st.className = approved ? 'approved' : '';
  $('#rvPinned').hidden = !hand;
  $('#rvPinned span').textContent = src.added ? 'You added this step: it stays when the plan is rebuilt.' : 'You changed its place or its parts: they stay when the plan is rebuilt.';
  $('#rvRelease').hidden = !!src.added;
  showEdited(src);
  $('#rvWhy').textContent = src.why ? 'Why: ' + src.why : '';
  // the serious doubts of a step that is not approved stand on the step itself, as a reader sees them; the rest is listed here
  const shown = new Set(approved ? [] : seriousFlags(src).map((d) => d.flag));
  $('#rvFlags').replaceChildren(...(src.flags || []).filter((f) => !shown.has(f)).map((f) => el('li', null, f)));

  const box = $('#rvQuestions');
  const qs = app.q ? app.q.forStep(src.id) : [];
  box.hidden = qs.length === 0;
  box.replaceChildren();
  if (qs.length) {
    box.append(el('h3', null, qs.length === 1 ? 'A question about this step' : `${qs.length} questions about this step`));
    for (const q of qs) {
      const b = el('button');
      b.type = 'button';
      const s = app.q.stateOf(q);
      b.append(el('span', 'qState ' + s.cls, s.text));
      if (q.effect && q.effect.worse) b.append(el('span', 'qWorse', q.effect.added.some((x) => x.step === src.id) ? 'your answer brought this step a doubt' : 'made the plan worse'));
      b.append(el('span', 'qq', q.question));
      b.addEventListener('click', () => openQ(q));
      box.append(b);
    }
  }

  const fill = (id, v) => { const f = $(id); if ((force || document.activeElement !== f) && f.value !== v) f.value = v; };
  fill('#rvTitle', src.title || '');
  fill('#rvText', src.text || '');
  fill('#rvTools', (src.tools || []).join(', '));
  fill('#rvChapter', chapterTitle(src.chapter));
  $('#rvAuto').hidden = !(src.camera && (src.camera.zoom != null || src.camera.target != null));
  $('#rvApprove').textContent = approved ? 'Back to proposed' : 'Approve';
  const S = app.plan.steps;
  const up = $('#rvUp'), down = $('#rvDown'), place = $('#rvPlace');
  up.disabled = i === 0;
  down.disabled = i === S.length - 1;
  const across = (j, word, place) => { const c = chapterAcross(app.doc, i, j); return c === S[j].src.chapter ? `Into the ${word}: it becomes the ${place} step of "${chapterTitle(c)}"` : `Into the ${word}: "${chapterTitle(c)}", which has no step now`; };
  up.title = i > 0 && S[i - 1].src.chapter !== src.chapter ? across(i - 1, 'chapter before', 'last') : '';
  down.title = i < S.length - 1 && S[i + 1].src.chapter !== src.chapter ? across(i + 1, 'next chapter', 'first') : '';
  place.max = String(S.length);
  if (document.activeElement !== place) place.value = String(i + 1);
  const own = app.plan.steps[i].own, hard = own.filter((ui) => HARDWARE.has(app.model.units[ui].kind)).length;
  const mounts = partsList(app.plan, i).some((r) => r.sub);
  $('#rvMerge').disabled = i === 0;
  $('#rvMerge').title = i > 0 ? `Into step ${i}, "${S[i - 1].src.title || ''}"` : '';
  $('#rvSplit').disabled = mounts || !hard || hard === own.length;
  $('#rvSplit').title = mounts ? 'This step mounts a finished sub-assembly: click a part in the list to move it' : !hard ? 'This step has no screws' : hard === own.length ? 'This step has nothing but screws' : `${hard} of them, in a new step directly after this one`;
  $('#rvRemove').hidden = own.length > 0;
  const mm = $('#rvMoveMsg');
  mm.hidden = !(app.result && app.result.id === src.id);
  if (!mm.hidden) mm.replaceChildren(...app.result.nodes);
  if (app.rk) app.rk.render();
  const here = app.plan.problems.filter((p) => !p.step || p.step === src.id);
  const pb = $('#rvProblems');
  pb.hidden = app.plan.problems.length === 0;
  pb.querySelector('summary').textContent = `${app.plan.problems.length} problem${app.plan.problems.length === 1 ? '' : 's'} in the steps file (${here.length} here or global)`;
  pb.querySelector('ul').replaceChildren(...app.plan.problems.map((p) => el('li', p.level, (p.step ? p.step + ': ' : '') + p.text)));
}

/** Index the steps file again after it changed. keep: the step to stay on, { id, units }. -> its index */
function replan(keep) {
  app.plan = buildPlan(app.doc, app.model.units, app.model.parts.mates || []);
  app.views.clear(); app.ghosts.clear(); app.locators.clear();
  for (const k of [...app.thumbs.keys()]) if (k.startsWith('chapter:') || k.startsWith('picture:')) app.thumbs.delete(k);
  setReach();
  app.cur = sameStep(keep.id, keep.units);
  tocStays = true;
  buildToc();
  app.dirty = true;
  return app.cur;
}

/** The step a step is now: by its id, else the one that puts on most of its parts, else the one at its place. */
function sameStep(id, units = []) {
  const S = app.plan.steps;
  const i = S.findIndex((s) => s.src.id === id);
  if (i >= 0) return i;
  const n = new Map();
  for (const u of units) { const x = app.plan.byId.get(u); const j = x ? app.plan.firstStep[x.index] : -1; if (j >= 0) n.set(j, (n.get(j) || 0) + 1); }
  const best = [...n].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : Math.min(app.cur, S.length - 1);
}

const here = () => app.plan.steps[app.cur].src;
const keepOf = (src) => ({ id: src.id, units: (src.parts || []).flatMap((p) => p.units || []) });
const HARDWARE = new Set(['fastener', 'insert', 'nut', 'washer']);

// ------------------------------------------------------------------ review mode: changing the steps
// Every change goes through edit(), which uses the functions of edit.js, the same as tools/edit_steps.mjs. app.doc is
// never changed in place: an edit gives a new document, and undo is the old one, byte for byte.
/**
 * Make one edit (see edit.js) and show the result at once. key: typing in one field is one entry for undo. show: go to
 * the step the edit is about. replay: play the step again from where the owner looks at it. -> what applyEdit returned,
 * or null when it was refused (the reason is shown).
 */
function edit(e, { key = null, show = false, replay = false } = {}) {
  const was = here();
  let r;
  try { r = applyEdit(app.doc, e, app.em); } catch (err) {
    if (!(err instanceof Refused)) console.error(err);
    notice(err instanceof Refused ? err.message : 'This did not work, and nothing was changed: ' + (err.message || err), { bad: true });
    return null;
  }
  if (r.same) { if (!key) notice(r.says[0]); return null; }
  const last = app.past[app.past.length - 1];
  if (key && last && last.key === key && app.changed && !app.future.length) last.edit = { ...last.edit, ...e };      // typing goes on
  else app.past.push({ doc: app.doc, write: app.write, step: was.id, label: r.says[0], edit: e, key });
  app.future = [];
  app.doc = r.doc;
  if (e.do === 'set') {                                  // the order and the parts are the same: only what the step says is new
    app.plan.doc = app.doc;
    app.doc.steps.forEach((s, i) => { app.plan.steps[i].src = s; });
    const src = here();
    if (e.camera !== undefined) { app.views.clear(); app.ghosts.clear(); app.locators.clear(); app.dirty = true; }
    if (key) showWords(src); else showStep(app.cur);
    if (e.title !== undefined) { const t = document.querySelector('#toc button[aria-current="step"] .t'); if (t) t.textContent = src.title || src.id; }
  } else {
    const stay = app.doc.steps.some((s) => s.id === was.id);
    const to = (show || !stay) && r.go ? r.go : was.id;
    if (!QUIET.has(e.do)) app.result = { id: to, nodes: resultNodes(r) };
    replan({ ...keepOf(was), id: to });
    if (here().id !== was.id) go(app.cur, show);
    else {
      showStep(app.cur);
      if (replay) playAgain();
      if ($('#review').contains(document.activeElement) && !$('#rvMoveMsg').hidden) $('#rvMoveMsg').scrollIntoView({ block: 'nearest' });
    }
    tocStays = false;
  }
  if (!key) {
    const at = r.go && r.go !== here().id ? app.doc.steps.findIndex((s) => s.id === r.go) : -1;
    const rest = [...r.says.slice(1), ...r.look];        // two of them here, all of them in the panel
    notice(r.says[0], { more: rest.slice(0, 2).join(' ') + (rest.length > 2 ? ` And ${rest.length - 2} more, see the panel.` : ''), buttons: [...(at >= 0 ? [[`Show step ${at + 1}`, () => go(at)]] : []), ['Undo', undo]] });
  }
  touched();
  return r;
}
const QUIET = new Set(['approve', 'release', 'rename chapter']);        // the notice says it all: nothing about order or parts to tell

/** The owner is typing: what the step says changes in place, nothing else is built again. */
function showWords(src) {
  $('#title').textContent = src.title || '';
  $('#text').textContent = src.text || '';
  $('#tools').replaceChildren(...(src.tools || []).map((t) => el('span', null, toolName(t))));
  showEdited(src);
}

/** The step on screen plays again; the owner's own view stays. */
function playAgain() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { app.t = 1; return; }
  app.from = viewOf(camera, controls.target);
  app.glide = null;
  app.t = 0;
  app.t0 = performance.now();
  app.playing = true;
}

/** What an edit did, for the panel. */
function resultNodes(r) {
  const nodes = [el('span', null, r.says.join(' ') + ' ')];
  if (r.look.length) {
    nodes.push(el('b', null, 'Look at this:'));
    const ul = el('ul');
    for (const x of r.look) ul.append(el('li', 'warning', x));
    nodes.push(ul);
  }
  nodes.push(el('small', null, 'Checked here: every part is put on once, sub-assemblies stay in one piece, ids, chapters, and whether a part now comes before everything it is mated to. The ways in and what holds the parts are measured '
    + ($('#rvCheckRow').hidden ? 'when the plan is rebuilt.' : 'with the button below, and when the plan is rebuilt.')));
  return nodes;
}

/** Show another document: after undo, redo, or a change on disk. keep: the step to show, { id, units }. */
function takeDoc(doc, write, keep) {
  const was = here().id;
  app.doc = doc;
  app.write = write;
  app.result = null;
  if (app.menu) app.menu.close();
  replan(keep);
  if (here().id !== was) go(app.cur, false); else showStep(app.cur);
  showReview(app.cur, true);
  tocStays = false;
}

const undo = () => turnBack(app.past, app.future, 'Undone', 'There is nothing to undo.', ['Redo', () => redo()]);
const redo = () => turnBack(app.future, app.past, 'Done again', 'There is nothing to do again.', ['Undo', () => undo()]);

function turnBack(from, to, word, none, button) {
  const e = from.pop();
  if (!e) { notice(none); return; }
  to.push({ ...e, doc: app.doc, write: app.write, step: here().id, key: null });
  takeDoc(e.doc, e.write, { id: e.step, units: [] });
  notice(`${word}: ${e.label}`, { buttons: [button] });
  touched();
}

/** After every change of the document: the buttons, the line beside them, and saving soon. */
function touched() {
  for (const [id, list, word] of [['#rvUndo', app.past, 'Undo'], ['#rvRedo', app.future, 'Redo']]) {
    const e = list[list.length - 1];
    $(id).disabled = !e;
    $(id).title = `${word}${e ? ': ' + e.label : ''} (${word === 'Undo' ? 'Ctrl+Z' : 'Ctrl+Y'})`;
  }
  if (app.asking) return;
  if (pending()) { setMsg('Unsaved changes'); saveSoon(); } else setMsg('No unsaved changes');
}

/** One line over the picture. more: a second line; buttons: [[text, what it does]]; sticky: it stays until it is answered. */
function notice(text, { bad = false, more = '', buttons = [], sticky = false } = {}) {
  if (app.asking && !sticky) { if (bad) setMsg(text, 'bad'); return; }      // a question is waiting there
  const box = $('#notice');
  box.classList.toggle('bad', bad);
  box.classList.toggle('ask', sticky);
  $('#noticeText').replaceChildren(...[].concat(text), ...(more ? [el('span', 'more', more)] : []));
  $('#noticeBtns').replaceChildren(...buttons.map(([word, f]) => { const b = el('button', null, word); b.type = 'button'; b.addEventListener('click', () => { hideNotice(); f(); }); return b; }));
  box.hidden = false;
  clearTimeout(noticeTimer);
  if (!sticky) noticeTimer = setTimeout(hideNotice, bad || more ? 14000 : 9000);
}
let noticeTimer = 0;
function hideNotice() { clearTimeout(noticeTimer); $('#notice').hidden = true; }

/**
 * Move the step on screen: 'up' or 'down' by one place, or to a place (index from 0). At a chapter boundary 'up'
 * and 'down' change the chapter and leave the order as it is (see chapterAcross in edit.js); a step moved to a place
 * takes the chapter of the step it then follows.
 */
function moveStep(to) {
  const S = app.doc.steps, i = app.cur, src = S[i];
  if (to === 'up' || to === 'down') { if (S[i + (to === 'up' ? -1 : 1)]) edit({ do: 'move', step: src.id, to }); return; }
  const j = Math.min(S.length - 1, Math.max(0, Math.round(to)));
  if (!Number.isFinite(j) || j === i) return;
  const rest = S.filter((s) => s !== src);               // named by its neighbour, not by its number: it can be done again on a newer file
  edit({ do: 'move', step: src.id, ...(j > 0 ? { after: rest[j - 1].id } : { before: rest[0].id }) });
}

/** While something is dragged in the contents: where it would go, in words. */
function whereTo(kind, id, side, ref) {
  if (kind === 'step') {
    const rest = app.doc.steps.filter((s) => s.id !== id);
    const at = rest.findIndex((s) => s.id === ref);
    if (at < 0) return 'stays where it is';
    const place = at + (side === 'after' ? 1 : 0), was = app.doc.steps.findIndex((s) => s.id === id);
    return place === was && rest[at].chapter === app.doc.steps[was].chapter ? 'stays where it is' : `to place ${place + 1}, in "${chapterTitle(rest[at].chapter)}"`;
  }
  const order = [...new Set(app.doc.steps.map((s) => s.chapter))], rest = order.filter((c) => c !== id);
  const at = rest.indexOf(ref);
  const place = at + (side === 'after' ? 1 : 0);
  return at < 0 || place === order.indexOf(id) ? 'stays where it is' : `to place ${place + 1} of ${order.length} chapters`;
}

/** From where a part comes in, as the picture shows it. from: its start, seen from its place, in CAD axes. */
function fromWhere(from) {
  const v = new THREE.Vector3(from[0], from[1], from[2]).applyMatrix3(app.model.bounds.rot).normalize();
  const view = stepView(app.cur);
  const f = view.dir.clone().normalize();                // towards the camera
  const up = (view.up ? view.up.clone() : new THREE.Vector3(0, 1, 0));
  up.addScaledVector(f, -up.dot(f)).normalize();
  const right = new THREE.Vector3().crossVectors(up, f);
  const [a, b] = [[right, 'the right', 'the left'], [up, 'above', 'below'], [f, 'the front', 'behind']]
    .map(([x, plus, minus]) => { const c = v.dot(x); return [Math.abs(c), c > 0 ? plus : minus]; }).sort((x, y) => y[0] - x[0]);
  return 'from ' + a[1] + (b[0] > 0.45 * a[0] ? ' and ' + b[1] : '');      // a view at an angle: one word would fit two ways
}

function download(text, name) {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** When this page was opened: the server keeps the steps file as it was then (history/steps.before-review-<session>.json). */
const SESSION = (() => { const d = new Date(), two = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`; })();

/** PUT a file through player/serve.mjs. Resolves to the server's answer, or { conflict: true, error } when it refuses to overwrite. */
async function put(kind, relPath, text, base, force) {
  const u = `api/${kind}?path=${encodeURIComponent(relPath)}&session=${SESSION}` + (base ? `&base=${encodeURIComponent(base)}` : '') + (force ? '&force=1' : '');
  const r = await fetch(u, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: text });
  let j = {};
  try { j = await r.json(); } catch { /* not JSON: reported below */ }
  if (r.status === 409) return { conflict: true, error: j.error || 'the file changed on disk' };
  if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}

function refused(what, retry) {
  const b = el('button', null, 'Overwrite anyway');
  b.type = 'button';
  b.addEventListener('click', retry);
  setMsg(`Not saved: ${what}. `, 'bad');
  $('#rvMsg').append(b);
}

const SAVE_AFTER = 1200, RETRY_AFTER = 5000;             // ms after the last change; ms until the next try when the server does not answer
let saveTimer = 0;
const answersWait = () => !!(app.q && app.q.changed);
const pending = () => app.changed || (answersWait() && app.canSaveAnswers);

/** Does the page save by itself? Not on a server that keeps no copy of the file as it was at the start. */
const byItself = () => AUTO && app.canSave && app.info.files === true;

/** Review mode saves by itself, shortly after the last change. */
function saveSoon(ms = SAVE_AFTER) {
  if (!byItself()) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (!app.asking && pending()) save('', true); }, ms);
}

/** Save what changed. One save at a time; what changes while it is written is saved after it. -> true when nothing is left to save */
async function save(force = '', auto = false) {
  clearTimeout(saveTimer);
  while (app.saving) await app.saving;
  app.saving = saveNow(force, auto);
  let ok = false;
  try { ok = await app.saving; } finally { app.saving = null; app.saves = (app.saves || 0) + 1; }
  if (ok && pending()) { setMsg('Unsaved changes'); saveSoon(); }
  return ok && !pending();
}

/** The steps file, and the answers file when the server can write it. */
async function saveNow(force, auto) {
  const answers = answersWait() || force === 'answers';
  if (!app.changed && !answers && !force) { if (!auto) setMsg('No changes to save'); return true; }
  const steps = app.changed || force === 'steps' || !answers;
  const byHand = answers && !app.canSaveAnswers ? ` Your answers are not in it: use "${$('#qSave').textContent}" in Questions.` : '';
  const done = [];
  try {
    if (steps) {
      const doc = app.doc, text = app.write(doc);
      if (!app.canSave) {                                 // no server behind the page: hand the file to the browser
        download(text, STEPS_URL.split(/[\\/]/).pop().split('?')[0] || 'steps.json');
        app.saved = doc;
        setMsg('Downloaded. Put the file back in place by hand.' + byHand);
        return true;
      }
      setMsg('Saving');
      const r = await put('steps', STEPS_URL, text, app.baseMtime, force === 'steps');
      if (r.conflict) { if (AUTO && app.files) ask(); else refused('the steps file changed on disk since this page loaded it', () => save('steps')); return false; }
      app.baseMtime = String(r.mtime);
      app.saved = doc;
      app.savedText = text;
      if (r.session) $('#rvMsg').title = `The file as it was when you began is kept as history/${r.session}`;
      done.push('steps file' + (r.backup ? ' (previous version kept as ' + r.backup + ')' : ''));
    }
    if (answers && app.canSaveAnswers) { if (!(await saveAnswers(force === 'answers', true))) return false; done.push('answers'); }
    else if (answers && !steps) { await saveAnswers(false, true); setMsg('Answers downloaded. Put the file in place by hand.'); return true; }
    setMsg('Saved ' + new Date().toLocaleTimeString() + (auto ? '' : ': ' + done.join(' and ') + byHand));
    return true;
  } catch (e) {
    const away = e instanceof TypeError;                  // fetch itself failed: the server was stopped, or the network is gone
    if (away && byItself()) { setMsg('Not saved: the server does not answer. Trying again.', 'bad'); saveSoon(RETRY_AFTER); } else setMsg('Not saved: ' + (e.message || e), 'bad');
    return false;
  }
}

/** Write review/answers.json: through the server, or as a download. Resolves to true when the file was written. */
async function saveAnswers(force = false, quiet = false) {
  const q = app.q, f = app.qFile;
  if (!q || !f) return false;
  const say = (text, cls = '') => { const m = $('#qMsg'); m.className = cls; m.textContent = text; };
  const text = q.text();
  if (!app.canSaveAnswers) {
    download(text, f.name);
    q.changed = false;
    say(`Downloaded. Put it in place as ${f.shown}.`);
    updateQ();
    return false;
  }
  try {
    say('Saving');
    const r = await put('answers', f.apiPath, text, f.mtime, force);
    if (r.conflict) {
      say(`Not saved: ${r.error}. `, 'bad');
      const b = el('button', null, 'Overwrite anyway');
      b.type = 'button';
      b.addEventListener('click', () => saveAnswers(true));
      $('#qMsg').append(b);
      refused('the answers file: ' + r.error, () => save('answers'));
      return false;
    }
    f.mtime = String(r.mtime);
    q.changed = q.text() !== text;                       // written on while it was being saved: that is saved next
    say('Saved ' + new Date().toLocaleTimeString() + (r.backup ? ' (previous version kept as ' + r.backup + ')' : ''));
    if (!quiet && !app.changed) setMsg('Saved ' + new Date().toLocaleTimeString() + ': answers');
    updateQ();
    return true;
  } catch (e) {
    say('Not saved: ' + (e.message || e), 'bad');
    if (quiet) throw e;
    return false;
  }
}

// ------------------------------------------------------------------ following the files on disk (review mode)
// Another program, the planner or tools/edit_steps.mjs changes the steps file while the page is open: the page asks the server
// once a second when the files were written last, and takes a newer one by itself. What is not saved yet is never
// thrown away: then the page asks.
const LOOK_EVERY = 1000;
const STEPS_ABS = new URL(STEPS_URL, location.href);

/** The name the server knows a file by ("data/..."), or null when it is not served from the data folder. */
function apiPath(u) {
  const pageDir = new URL('.', location.href).href;
  return u.href.startsWith(pageDir) ? decodeURIComponent(u.href.slice(pageDir.length).split(/[?#]/)[0]) : null;
}

/** Start to follow: app.files = { name: { path, mtime } }, mtime as the page read it (undefined: as it is at the first look). */
function follow(glbUrl, partsUrl) {
  const f = { steps: { path: STEPS_URL }, model: { path: apiPath(glbUrl) }, parts: { path: apiPath(partsUrl) }, remarks: { path: apiPath(new URL('review/remarks.json', STEPS_ABS)) } };
  app.files = f;
  const next = () => { clearTimeout(lookTimer); lookTimer = setTimeout(async () => { await lookNow(); next(); }, LOOK_EVERY); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (pending() && !app.asking && byItself()) save('', true); } else lookNow(); });
  lookNow();
  next();
}
let lookTimer = 0, looking = false;

async function lookNow() {
  if (looking || app.saving || $('#toc').classList.contains('dragging')) return;
  looking = true;
  try {
    const F = app.files, saves = app.saves;
    if (app.q) { F.questions = { path: app.qFile.qPath, mtime: app.qFile.qMtime }; F.answers = { path: app.qFile.apiPath, mtime: app.qFile.mtime }; }
    const names = Object.keys(F).filter((k) => F[k].path);
    const r = await fetch('api/files?' + names.map((k) => 'path=' + encodeURIComponent(F[k].path)).join('&'), { cache: 'no-store' });
    if (!r.ok) return;
    const { files, check } = await r.json();
    if (app.saving || saves !== app.saves) return;       // this page wrote meanwhile: what the server said is old
    const now = (k) => (F[k] && F[k].path ? files[F[k].path] : undefined);
    if (now('steps') && String(now('steps')) !== String(app.baseMtime)) await stepsChanged();
    await modelChanged(now('model'), now('parts'));
    if (F.remarks.mtime !== now('remarks')) await remarksChanged(now('remarks'));
    if (app.q && !app.q.changed && ((F.questions.path && String(now('questions')) !== String(F.questions.mtime)) || (F.answers.path && String(now('answers') || 'none') !== String(F.answers.mtime)))) await questionsChanged();
    showCheck(check);
  } catch { /* the server does not answer: the next look tries again */ } finally { looking = false; }
}

/** The steps file was written by somebody else. */
async function stepsChanged() {
  let f;
  try { f = await fetchJson(STEPS_ABS.href); } catch { return; }             // it is being written: the next look finds it whole
  if (!f.json || !Array.isArray(f.json.steps) || !f.json.steps.length) return;
  if (f.text === app.savedText) { app.baseMtime = f.mtime; return; }          // written again, but the same
  if (app.changed) { ask(); return; }
  if (app.asking) { app.asking = false; hideNotice(); }
  takeFile(f);
}

/** The changes that are not on disk yet, as edits, or null when they cannot be told one by one (undone past what was saved). */
function unsaved() {
  const k = app.past.findIndex((e) => e.doc === app.saved);
  return k < 0 ? null : app.past.slice(k).filter((e) => e.edit).map((e) => e.edit);
}

/** The file on disk is newer, and there are unsaved changes here: the owner decides. */
function ask() {
  if (app.asking) return;
  app.asking = true;
  const mine = unsaved(), n = mine ? mine.length : 0;
  const take = async (edits) => {
    app.asking = false;
    try { takeFile(await fetchJson(STEPS_ABS.href), edits); } catch (e) { notice('The file could not be read: ' + (e.message || e), { bad: true }); touched(); }
  };
  setMsg('Not saved yet: the file changed on disk', 'bad');
  notice('Somebody changed the steps file while you had changes here that are not saved yet.', {
    sticky: true,
    buttons: [
      ...(n ? [[n === 1 ? 'Take it and put my change on it' : `Take it and put my ${n} changes on it`, () => take(unsaved() || [])]] : []),
      ['Take it, drop mine', () => take([])],
      ['Keep mine, overwrite it', () => { app.asking = false; save('steps'); }],
    ],
  });
}

/** Take a newer file: stay on the same step, put the owner's own unsaved edits on it, and say in one line what is different. */
function takeFile(f, mine = []) {
  const old = app.doc, was = here(), at = app.cur, base = mine.length ? app.saved : old;      // the owner's own changes come back: they are not news
  if ((f.json.model || '') !== (old.model || '')) { loadAgain('The steps file names another model now.'); return; }
  app.past.push({ doc: old, write: app.write, step: was.id, label: 'the change of the file on disk.', edit: null, key: null });
  app.future = [];
  app.saved = f.json;
  app.savedText = f.text;
  app.baseMtime = f.mtime;
  let doc = f.json;
  const write = writerFor(f.text, f.json), not = [];
  for (const e of mine) {
    try {
      const r = applyEdit(doc, e, app.em);
      if (r.same) continue;
      app.past.push({ doc, write, step: was.id, label: r.says[0], edit: e, key: null });
      doc = r.doc;
    } catch (err) { if (!(err instanceof Refused)) throw err; not.push(err.message); }
  }
  takeDoc(doc, write, keepOf(was));
  const now = here();
  const stayed = now.id !== was.id ? ` The step you looked at is gone; this one has its parts.` : app.cur !== at ? ` You are on the same step: it is step ${app.cur + 1} now.` : '';
  notice(differences(base, f.json).concat(document.createTextNode(stayed)), {
    bad: not.length > 0,
    more: not.length ? `${not.length === 1 ? 'One of your changes does' : `${not.length} of your changes do`} not fit any more: ${not.join(' ')}` : '',
    buttons: [['Undo', undo]],
  });
  touched();
}

/** What is different in a newer file, as nodes for the notice: the step numbers in it can be clicked. */
function differences(old, now) {
  const a = new Map(old.steps.map((s) => [s.id, s])), b = new Map(now.steps.map((s, i) => [s.id, i]));
  const bare = (s) => JSON.stringify({ ...s, flags: 0 });
  const out = [document.createTextNode('The file changed on disk.')];
  const add = (one, many, list) => {
    if (!list.length) return;
    out.push(document.createTextNode(` ${list.length === 1 ? one : many} `));
    list.slice(0, 6).forEach((s, k) => {
      const i = b.get(s.id), x = el('button', null, String(i + 1));
      x.type = 'button';
      x.title = s.title || s.id;
      x.addEventListener('click', () => { const j = app.plan.steps.findIndex((y) => y.src.id === s.id); if (j >= 0) go(j); });
      out.push(...(k ? [document.createTextNode(k === Math.min(6, list.length) - 1 && list.length <= 6 ? ' and ' : ', ')] : []), x);
    });
    out.push(document.createTextNode(list.length > 6 ? ` and ${list.length - 6} more.` : '.'));
  };
  add('New: step', 'New: steps', now.steps.filter((s) => !a.has(s.id)));
  add('Different: step', 'Different: steps', now.steps.filter((s) => a.has(s.id) && bare(s) !== bare(a.get(s.id))));
  add('Other doubts: step', 'Other doubts: steps', now.steps.filter((s) => a.has(s.id) && bare(s) === bare(a.get(s.id)) && JSON.stringify(s.flags) !== JSON.stringify(a.get(s.id).flags)));
  const say = (text) => out.push(document.createTextNode(' ' + text));
  const gone = old.steps.filter((s) => !b.has(s.id)).length;
  if (gone) say(gone === 1 ? 'One step is gone.' : `${gone} steps are gone.`);
  if (old.steps.filter((s) => b.has(s.id)).map((s) => s.id).join() !== now.steps.filter((s) => a.has(s.id)).map((s) => s.id).join()) say(`The order is different: ${numbersOf(old, now).filter((n) => n.was && n.now && n.was !== n.now).length} steps have another number.`);
  if (out.length === 1) say('The steps are the same.');
  return out;
}

/** The model was exported again: every part may be another one, so the page loads again, on the same step. */
let newModel = { sig: '', seen: 0 };
async function modelChanged(model, parts) {
  const F = app.files, sig = `${model} ${parts}`;
  if (F.model.mtime === undefined) { F.model.mtime = sig; return; }
  if (sig === F.model.mtime || !model || !parts) return;
  newModel = newModel.sig === sig ? { sig, seen: newModel.seen + 1 } : { sig, seen: 1 };
  if (newModel.seen < 3) return;                         // still being written: wait until the files stay the same
  if (app.asking) return;
  if (pending()) { await save('', true); return; }
  loadAgain('The model changed on disk, so the page was loaded again.');
}

/** Load the page again and come back to the same step. */
function loadAgain(why) {
  remember('again', JSON.stringify({ why, ...keepOf(here()) }));
  location.reload();
}

async function remarksChanged(mtime) {
  const F = app.files.remarks, first = F.mtime === undefined;
  let doc = { remarks: [] };
  if (mtime) { try { doc = (await fetchJson(new URL('review/remarks.json', STEPS_ABS).href)).json; } catch { return; } }
  F.mtime = mtime;
  const answered = app.rk.take(doc);
  remarksShown();
  if (first || !answered.length) return;
  const r = answered[answered.length - 1], i = app.rk.home(r);
  notice(`Your remark${i >= 0 ? ` on step ${i + 1}` : ''} was answered: ${r.answer}`, { buttons: i >= 0 && i !== app.cur ? [[`Show step ${i + 1}`, () => go(i)]] : [] });
}

function remarksShown() {
  tocStays = true;
  buildToc();
  showStepMark();
  tocStays = false;
  app.rk.render();
}

/** The row of the step on screen in the contents, after the list was made again. */
function showStepMark() {
  const id = here().id;
  document.querySelectorAll('#toc ol button').forEach((b) => { if (b.dataset.id === id) b.setAttribute('aria-current', 'step'); });
}

/** The planner wrote new questions, or somebody the answers. */
async function questionsChanged() {
  const open = !$('#qView').hidden, f = document.activeElement;
  if (open && f && f.matches('#qView textarea, #qView input[type="text"]')) return;      // not while the owner is writing there
  const top = $('#qScroll').scrollTop;
  await loadQuestions();
  if (open && app.q) { app.q.render($('#qList')); updateQ(); $('#qScroll').scrollTop = top; }
  showReview(app.cur);
}

// ------------------------------------------------------------------ measuring the order as it stands (review mode)
const CHECK_WORDS = { 'BLOCKED': 'no free way in', 'CANNOT REACH': 'cannot be reached', 'CLOSED IN': 'closed in', 'NOT HELD': 'not held' };
let checkSeen = null;                                    // when the measurement started that this page has seen running

async function measure() {
  if (pending() && !(await save('', true))) { notice('Your changes are not saved yet, so the order cannot be measured now.', { bad: true }); return; }
  try {
    const r = await fetch('api/check', { method: 'POST' }), j = await r.json();
    if (!r.ok) { notice('Not measured: ' + (j.error || 'HTTP ' + r.status), { bad: true }); return; }
    showCheck(j.check);
  } catch (e) { notice('Not measured: ' + (e.message || e), { bad: true }); }
}

function showCheck(c) {
  if (!c) return;
  const m = $('#rvCheckMsg'), b = $('#rvCheck');
  if (c.running) checkSeen = c.since;
  if (checkSeen !== c.since) return;                     // an older one, from before this page was opened
  b.disabled = c.running;
  m.hidden = false;
  m.className = c.running || c.ok ? '' : 'bad';
  if (c.running) { m.textContent = `Measuring, ${Math.round((Date.now() - c.since) / 1000)} s. It takes about 20 s; you can look around meanwhile.`; return; }
  checkSeen = null;
  let says = c.says || '';
  for (const [k, w] of Object.entries(CHECK_WORDS)) says = says.split(k).join(w);
  const [now, ...rest] = says.split('; ');
  m.textContent = c.ok ? `Measured in ${c.seconds} s. Doubts: ${now}.${rest.map((x) => ' ' + x.charAt(0).toUpperCase() + x.slice(1) + '.').join('')}`
    : /Measure again/.test(says) ? 'The order was changed while it was being measured, so nothing was written. Measure again.' : 'Not measured: ' + says;
  notice(m.textContent, { bad: !c.ok });
}

// ------------------------------------------------------------------ questions for the owner (review mode)
/** Load the questions file the steps file names, and the answers given so far. */
async function loadQuestions(info = app.info) {
  const rel = app.doc.questions, stepsAbs = STEPS_ABS;
  if (typeof rel !== 'string' || !rel) return;
  // ask the server whether a file is there before fetching it: a file that does not exist yet is then no error in the console
  const there = async (u) => {
    const p = apiPath(u);
    if (!info.exists || !p) return null;
    try { const r = await fetch('api/exists?path=' + encodeURIComponent(p)); return r.ok ? (await r.json()).exists === true : null; } catch { return null; }
  };
  const qUrl = new URL(rel, stepsAbs);
  const aRel = typeof app.doc.answers === 'string' && app.doc.answers ? app.doc.answers : null;
  const aUrl = aRel ? new URL(aRel, stepsAbs) : new URL('answers.json', qUrl);
  const btn = $('#qBtn');
  btn.hidden = false;
  let qdoc = null, qErr = null, qMtime = null;
  if ((await there(qUrl)) === false) qErr = 'the file is not there';
  else { try { const f = await fetchJson(qUrl.href); qdoc = f.json; qMtime = f.mtime; } catch (e) { qErr = String(e.message || e); } }
  if (!qdoc || typeof qdoc !== 'object') {
    btn.disabled = true;
    btn.textContent = 'Questions: none';
    btn.title = `The steps file names ${rel}, but it could not be read: ${qErr || 'not a questions file'}`;
    return;
  }
  let adoc = null, mtime = 'none', aErr = null;
  if ((await there(aUrl)) !== false) {
    try {
      const r = await fetch(aUrl.href, { cache: 'no-store' });
      if (r.ok) {
        mtime = r.headers.get('x-mtime') || '';
        const j = JSON.parse(await r.text());
        if (j && typeof j === 'object' && j.answers && typeof j.answers === 'object' && !Array.isArray(j.answers)) adoc = j;
        else aErr = 'it has no "answers" object';
      } else if (r.status !== 404) aErr = 'HTTP ' + r.status;
    } catch (e) { aErr = String(e.message || e); }
  }
  const index = () => new Map(app.plan.steps.map((s, i) => [s.src.id, i]));
  app.q = new Questions(qdoc, adoc, {
    stepLabel: (id) => { const i = index().get(id); return i === undefined ? null : { n: i + 1, title: app.plan.steps[i].src.title || '' }; },
    jump: (id, q) => {
      const i = index().get(id);
      if (i === undefined) return;
      closeQ();
      app.qReturn = q;
      $('#qBack').hidden = false;
      go(i);
    },
    changed: () => { updateQ(); setMsg('Unsaved changes'); saveSoon(); },
  });
  const shown = decodeURIComponent(aUrl.pathname.split('/').slice(-2).join('/'));
  app.qFile = { apiPath: apiPath(aUrl), qPath: apiPath(qUrl), qMtime, mtime, name: decodeURIComponent(aUrl.pathname.split('/').pop()) || 'answers.json', shown, error: aErr };
  app.canSaveAnswers = info.answers === true && !!app.qFile.apiPath;
  $('#qSave').textContent = app.canSaveAnswers ? 'Save answers' : 'Download ' + app.qFile.name;
  const about = $('#qAbout');
  about.replaceChildren(document.createTextNode(`Only you know these. Choose an option or write what is right. Your answers go to ${shown}; the planner reads them when the plan is rebuilt and says for each one whether it could apply it.`));
  if (aErr) about.append(el('b', 'bad', ` The answers file there could not be read (${aErr}): nothing from it is shown, and saving asks before it replaces it.`));
  updateQ();
}

function updateQ() {
  if (!app.q) return;
  const c = app.q.count();
  $('#qBtn').textContent = `Questions ${c.answered}/${c.total}`;
  const worse = app.q.worse().length;
  $('#qBtn').title = `${c.answered} of ${c.total} questions for you are answered` + (worse ? `; ${worse} answer${worse === 1 ? '' : 's'} made the plan worse` : '');
  $('#qBtn').classList.toggle('warn', worse > 0);
  $('#qCount').textContent = `${c.answered} of ${c.total} answered`;
}

/** Open the Questions view, at a question if one is given. */
function openQ(q = null) {
  if (!app.q) return;
  app.qReturn = null;
  $('#qBack').hidden = true;
  $('#qView').hidden = false;
  app.q.render($('#qList'));
  updateQ();
  const card = q ? app.q.cardOf(q) : null;
  if (card) {
    card.classList.add('here');
    card.scrollIntoView({ block: 'start' });
    (card.querySelector('input, textarea, button') || $('#qTitle')).focus({ preventScroll: true });
  } else {
    $('#qScroll').scrollTop = 0;
    $('#qTitle').focus({ preventScroll: true });
  }
}

function closeQ() {
  if ($('#qView').hidden) return;
  $('#qView').hidden = true;
  showReview(app.cur);
  focusQuietly($('#qBtn'));
}

function wireReview() {
  $('#review').hidden = false;
  $('#rvBar').hidden = false;
  const typed = (id, field, read = (v) => v) => $(id).addEventListener('input', (e) => { const s = here(); edit({ do: 'set', step: s.id, [field]: read(e.target.value) }, { key: `${field}:${s.id}` }); });
  typed('#rvTitle', 'title');
  typed('#rvText', 'text');
  typed('#rvTools', 'tools', (v) => v.split(',').map((t) => t.trim()).filter(Boolean));
  $('#rvChapter').addEventListener('change', (e) => { const s = here(), v = e.target.value.trim(); if (v && v !== chapterTitle(s.chapter)) edit({ do: 'rename chapter', chapter: s.chapter, title: v }); else e.target.value = chapterTitle(s.chapter); });
  const addNote = () => {
    const text = $('#rvNoteText').value.trim();
    if (!text) return;
    const src = here();
    $('#rvNoteText').value = '';
    edit({ do: 'set', step: src.id, notes: [...(src.notes || []), { kind: $('#rvNoteKind').value, text, source: 'owner', confirmed: true }] });
  };
  $('#rvNoteAdd').addEventListener('click', addNote);
  $('#rvNoteText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addNote(); } });
  $('#rvView').addEventListener('click', () => {
    // What the owner sees now: the direction from the orbit centre to the camera in CAD axes, the centre in CAD mm, and
    // how much closer the camera is than the automatic framing from that direction (rot is a pure rotation: inverse = transpose).
    const b = app.model.bounds;
    const off = camera.position.clone().sub(controls.target);
    const dist = Math.max(off.length(), 1e-9);
    const dirW = off.multiplyScalar(1 / dist);
    // a step with its own up (camera.up) keeps it: the orbit turned about it, so it is still what is up on screen
    const auto = fitView(corners(fitBoxes(app.plan, app.cur), b.toWorld), dirW, FOV, camera.aspect, 0.8, stepUp(app.cur));
    const d = dirW.clone().applyMatrix3(b.rot.clone().transpose());
    const tg = controls.target.clone().applyMatrix4(b.toWorld.clone().invert());
    const r = (x, k) => Math.round(x * k) / k;
    const src = here();
    edit({ do: 'set', step: src.id, camera: { ...(src.camera || { fit: null }), dir: d.toArray().map((x) => r(x, 1000000)), zoom: r(auto.dist / dist, 10000), target: tg.toArray().map((x) => r(x, 100)) } });
    app.userCam = true;
    resetView();                                          // glide to what was stored: it is what is on screen already
  });
  $('#rvAuto').addEventListener('click', () => {
    const src = here();
    if (!src.camera) return;
    const { zoom, target, ...rest } = src.camera;
    edit({ do: 'set', step: src.id, camera: rest });
    app.userCam = true;
    resetView();
  });
  $('#rvApprove').addEventListener('click', () => {
    const src = here();
    edit({ do: 'approve', step: src.id, on: src.status !== 'approved' });
  });
  $('#rvRelease').addEventListener('click', () => edit({ do: 'release', step: here().id }));
  $('#rvMerge').addEventListener('click', () => edit({ do: 'merge', step: here().id }));
  $('#rvSplit').addEventListener('click', () => edit({ do: 'split', step: here().id }));
  $('#rvRemove').addEventListener('click', () => edit({ do: 'remove', step: here().id }));
  $('#rvAdd').addEventListener('click', () => { if (edit({ do: 'add', after: here().id, title: 'New step' }, { show: true })) { $('#rvTitle').focus(); $('#rvTitle').select(); } });
  $('#rvUndo').addEventListener('click', undo);
  $('#rvRedo').addEventListener('click', redo);
  $('#rvCheckRow').hidden = !(app.info.check === true && STEPS_URL === 'data/steps.json');
  $('#rvCheck').addEventListener('click', measure);
  $('#rvUp').addEventListener('click', () => moveStep('up'));
  $('#rvDown').addEventListener('click', () => moveStep('down'));
  const toPlace = () => { const v = parseInt($('#rvPlace').value, 10); if (Number.isFinite(v)) { $('#rvPlace').blur(); moveStep(v - 1); } };
  $('#rvGo').addEventListener('click', toPlace);
  $('#rvPlace').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); toPlace(); } });
  $('#rvSave').addEventListener('click', () => save());
  $('#qBtn').addEventListener('click', () => openQ());
  $('#qClose').addEventListener('click', closeQ);
  $('#qSave').addEventListener('click', () => saveAnswers());
  $('#qBack').addEventListener('click', () => openQ(app.qReturn));

  const hooks = {
    cur: () => app.cur, steps: () => app.doc.steps, plan: () => app.plan, model: app.em, go, edit, notice, remember, rowName, shownAs, fromWhere,
    picture: (units) => thumbnail('menu:' + units.join('.'), units),
    canTell: () => app.info.remarks === true,
    tell: (units, name) => app.rk.tell(units, name),
    send: async (op) => {
      const r = await fetch('api/remarks?path=' + encodeURIComponent(apiPath(new URL('review/remarks.json', STEPS_ABS))), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(op) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      if (app.files) app.files.remarks.mtime = j.mtime;
      return j;
    },
    changed: remarksShown,
    whereTo, drop: (kind, id, side, ref) => edit(kind === 'step' ? { do: 'move', step: id, [side]: ref } : { do: 'move chapter', chapter: id, [side]: ref }),
  };
  app.menu = new PartMenu(hooks);
  app.rk = new Remarks(hooks);
  dragInContents($('#toc'), hooks);
  WIDE.addEventListener('change', () => { if (!$('#drawer').hidden) openDrawer(true, false); });
}

// ------------------------------------------------------------------ start
/** The camera sees far enough for every part at its start offset. */
function setReach() {
  let reach = 0;
  for (const s of app.plan.steps) for (const e of s.entries) reach = Math.max(reach, Math.hypot(e.from[0], e.from[1], e.from[2]));
  app.clipRadius = (app.model.bounds.radius + reach * app.model.bounds.scale) * 1.05;
}

function fail(e) {
  console.error(e);
  player.error = String((e && e.message) || e);
  const l = $('#loading');
  l.hidden = false;
  l.className = 'error';
  l.textContent = 'Could not load the manual: ' + player.error;
}

async function start() {
  const stepsAbs = new URL(STEPS_URL, location.href);
  const stepsRes = await fetchJson(stepsAbs.href);
  const doc = stepsRes.json;
  if (!doc || !Array.isArray(doc.steps) || !doc.steps.length) throw new Error('the steps file has no steps');
  app.doc = app.saved = doc;
  app.savedText = stepsRes.text;
  app.write = writerFor(stepsRes.text, doc);
  app.baseMtime = stepsRes.mtime;
  const glbUrl = new URL(doc.model || 'model/model.glb', stepsAbs);
  const partsUrl = new URL('parts.json', glbUrl);

  const pr = Math.min(window.devicePixelRatio || 1, 2);
  const ss = parseFloat(q.get('ss')) || (pr >= 2 ? 1.5 : 2);
  const pipe = new Pipeline(canvas, { capture: CAPTURE, pixelRatio: pr, ss, accent: ACCENT, bg: STAGE_BG });
  app.pipe = pipe;
  const model = await loadModel(glbUrl.href, partsUrl.href, pipe.accent, (f) => { $('#loadingFill').style.width = Math.round(f * 100) + '%'; });
  app.model = model;
  app.state = makeState(model.units.length);
  app.plan = buildPlan(doc, model.units, model.parts.mates || []);
  app.em = { units: model.units, mates: model.parts.mates || [] };
  app.manual = manualState(doc);
  for (const p of app.plan.problems) (p.level === 'error' ? console.error : console.warn)('steps file: ' + (p.step ? p.step + ': ' : '') + p.text);

  setReach();
  trailRoot.matrix.copy(model.bounds.toWorld);
  trailRoot.matrixWorldNeedsUpdate = true;

  const size = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (w < 2 || h < 2) return;
    pipe.setSize(w, h);
    camera.aspect = w / h;
    app.views.clear(); app.ghosts.clear(); app.locators.clear();
    if (CAPTURE) { if (player.ready) update(); } else app.dirty = true;
  };
  size();
  new ResizeObserver(size).observe(stage);

  if (!CAPTURE) {
    controls = new OrbitControls(camera, canvas);
    controls.enableDamping = false;
    controls.zoomToCursor = true;
    controls.minDistance = model.bounds.radius * 0.03;
    controls.minPolarAngle = 0.002;                      // never exactly straight down or up: there the direction no longer says which way the
    controls.maxPolarAngle = Math.PI - 0.002;            // picture is turned, and "Use this view" would store another picture than the one on screen
    controls.maxDistance = model.bounds.radius * 12;
    controls.addEventListener('start', () => { app.userCam = true; $('#resetView').hidden = false; });
    controls.addEventListener('change', () => { app.dirty = true; });
  }

  if (SHOW_UI) {
    if (REVIEW) {
      let info = {};
      try { const r = await fetch('api/info'); if (r.ok) info = await r.json(); } catch { /* a static host: no server behind the page */ }
      app.info = info;
      app.canSave = info.save === true;
      $('#rvSave').textContent = app.canSave ? 'Save' : 'Download steps file';
      await loadQuestions();
    }
    buildToc();
    wireUi();
    if (REVIEW) wireReview();
  }

  const hashStep = stepFromHash();
  let first = Math.max(0, hashStep);
  let again = null;                                      // loaded again because the model changed (see loadAgain)
  if (REVIEW) { try { again = JSON.parse(remember('again')); } catch { again = null; } remember('again', null); }
  if (again) first = sameStep(again.id, again.units);
  app.cur = first;
  if (CAPTURE) {
    app.t = 1;
    if (SHOW_UI) showStep(first);
    update();
  } else {
    go(first);
    app.from = stepView(first);                          // no camera travel on the first picture
    if (CARDS && hashStep < 0) holdForCard(app.plan.steps[first].src.chapter);   // opened without a step: the first chapter's card is the cover
    requestAnimationFrame(frame);
  }
  $('#loading').hidden = true;
  if (REVIEW) {
    if (remember('contents') === 'open' && beside()) openDrawer(true, false);
    if (AUTO && app.info.files === true) follow(glbUrl, partsUrl);
    if (again) notice(`${again.why} You are on the same step.`);
  }

  Object.assign(player, {
    /** Set the whole scene for step i (index or id) at time t in 0..1 and draw it now. */
    seek(i, t = 1) {
      if (typeof i === 'string') i = app.plan.steps.findIndex((s) => s.src.id === i);
      if (!(i >= 0 && i < app.plan.steps.length)) throw new Error('no such step');
      app.playing = false; app.userCam = false; app.from = null; app.glide = null;
      app.cur = i; app.t = Math.min(1, Math.max(0, t));
      if (SHOW_UI) showStep(i);
      update();
      if (app.dirty) { app.dirty = false; update(); }       // thumbnails borrowed the scene
      let visible = 0;
      for (const u of model.units) if (u.node.visible) visible++;
      return { frame: pipe.frames, step: app.plan.steps[i].src.id, t: app.t, visible, moving: app.state.moving, trails: app.state.trails.length, ghosts: seeThrough(i, app.t).map((ui) => model.units[ui].id), rings: locatorOf(i).rings.length, share: locatorOf(i).share };
    },
    steps: () => app.plan.steps.map((s, i) => ({ index: i, id: s.src.id, chapter: s.src.chapter, chapterTitle: chapterTitle(s.src.chapter), title: s.src.title || '', status: s.src.status || 'proposed', flags: (s.src.flags || []).length, serious: seriousFlags(s.src).length, units: s.own.length, shows: s.names.map((g) => g.text), optional: chapterOptional(s.src.chapter) !== null, words: readingWords(s.src), ...s.timing })),
    problems: () => app.plan.problems,
    hints: () => app.plan.hints,
    /** Counts for the whole manual: total, approved, proposed, doubts (proposed steps with a serious flag). */
    manual: () => ({ ...manualState(app.doc) }),
    /** The camera as it is drawn now, in world space: for tests that compare views. */
    view: () => ({ pos: camera.position.toArray(), quat: camera.quaternion.toArray(), aspect: camera.aspect, up: camera.up.toArray() }),
    /** Review mode: the questions for the owner, or null when the steps file names none. */
    questions: () => (app.q ? { ...app.q.count(), changed: app.q.changed, ids: app.q.list.map((x) => x.id), canSave: app.canSaveAnswers, worse: app.q.worse().map((x) => x.id) } : null),
    info: () => ({
      three: THREE.REVISION, gpu: pipe.gpu(), ...model.stats, steps: app.plan.steps.length,
      canvas: [canvas.width, canvas.height], buffer: [pipe.main.w, pipe.main.h], ss: pipe.ss,
      drawCalls: pipe.renderer.info.render.calls, cadUp: model.parts.cadUp,
    }),
    /** Fraction of the canvas that is not background, measured on the canvas itself: 0 means nothing was drawn. */
    coverage() {
      const w = 96, h = Math.max(1, Math.round(96 * canvas.height / canvas.width));
      const cv = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(canvas, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      const bg = [(STAGE_BG >> 16) & 255, (STAGE_BG >> 8) & 255, STAGE_BG & 255];
      let n = 0;
      for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - bg[0]) + Math.abs(d[k + 1] - bg[1]) + Math.abs(d[k + 2] - bg[2]) > 12) n++;
      return n / (w * h);
    },
    /**
     * What the reader view shows for step i (index or id), as data, for tools that lay a step out themselves (video, print):
     * the same names, counts, part pictures, tools and notes and, while the step is not approved, the same serious doubts.
     * thumb: size of the part pictures in pixels. Works in every mode, also with ?capture=1 alone.
     */
    describe(i, thumb = 168) {
      if (typeof i === 'string') i = app.plan.steps.findIndex((s) => s.src.id === i);
      if (!(i >= 0 && i < app.plan.steps.length)) throw new Error('no such step');
      const src = app.plan.steps[i].src;
      const approved = src.status === 'approved';
      const cond = chapterOptional(src.chapter);
      return {
        index: i, number: i + 1, total: app.plan.steps.length, id: src.id, chapter: src.chapter, chapterTitle: chapterTitle(src.chapter),
        optional: cond !== null, condition: cond || '',     // a step of an optional chapter, and when that chapter is built
        title: src.title || '', text: src.text || '', status: src.status || 'proposed', approved,
        doubts: (approved ? [] : seriousFlags(src)).map((d) => ({ key: d.key, label: d.label, text: d.text.charAt(0).toUpperCase() + d.text.slice(1) })),
        parts: partsList(app.plan, i).map((r) => rowInfo(r, thumb)),
        tools: (src.tools || []).map(toolName),
        notes: (src.notes || []).map((n) => ({ kind: n.kind || 'note', text: n.text || '' })),
      };
    },
    /** What the opening card of a chapter shows, as data: its place in the manual, its steps, the parts and tools it needs. */
    chapter(id, thumb = 168) {
      const need = chapterNeeds(app.plan, id);
      if (need.first < 0) throw new Error('no such chapter');
      const order = [...new Set(app.plan.steps.map((s) => s.src.chapter))];
      const mine = app.plan.steps.filter((s) => s.src.chapter === id).map((s) => s.src);
      const cond = chapterOptional(id);
      return {
        id, title: chapterTitle(id), number: order.indexOf(id) + 1, of: order.length, steps: need.steps, first: need.first, last: need.last,
        optional: cond !== null, condition: cond || '',
        approved: mine.filter((x) => x.status === 'approved').length,
        doubts: mine.filter((x) => x.status !== 'approved' && seriousFlags(x).length).length,
        parts: need.rows.map((r) => rowInfo(r, thumb)),
        tools: need.tools.map(toolName),
      };
    },
    /**
     * A still picture of units seated, in their own colours, on white: a PNG data URL of size x size pixels.
     * what: nothing (every unit a step places: the finished machine), a chapter id (the chapter when it is finished, with
     * what is shown around it; '' when that is nothing, a chapter of actions without parts) or a list of unit ids.
     * lines: line width in pixels relative to the 3D view at pixel ratio 1.
     */
    picture(what = null, size = 720, lines = 1) {
      let list;
      if (Array.isArray(what)) list = what.map((id) => app.plan.byId.get(id)).filter(Boolean).map((u) => u.index);
      else if (what == null) list = model.units.filter((u) => app.plan.firstStep[u.index] >= 0).map((u) => u.index);
      else {
        const need = chapterNeeds(app.plan, what);
        if (need.first < 0) throw new Error('no such chapter');
        const end = app.plan.steps[need.last];
        list = [...end.home, ...end.own];
        if (!list.length) return '';                      // a chapter of actions only: no picture
      }
      if (!list.length) throw new Error('nothing to show');
      size = Math.min(1200, Math.max(16, Math.round(size) || 720));
      lines = Number.isFinite(lines) && lines > 0 ? lines : 1;
      return thumbnail(`picture:${what == null ? '' : Array.isArray(what) ? list.join('.') : 'chapter:' + what}@${size}/${lines}`, list, size, lines, what == null || Array.isArray(what) ? null : chapterView(what));
    },
    /** Forget the part and chapter pictures made so far, so that the next call draws them again (tools draw twice and compare). */
    forget() { app.thumbs.clear(); },
    go,
    /** Review mode, for tests: make an edit (see edit.js) as the page does; the document as it would be saved; undo and redo. */
    edit: (e, opt) => { const r = edit(e, opt); return r && { says: r.says, look: r.look, changed: r.changed, go: r.go }; },
    undo, redo,
    text: () => app.write(app.doc),
    history: () => ({ past: app.past.length, future: app.future.length, asking: !!app.asking, saving: !!app.saving, following: !!app.files, mtime: app.baseMtime }),
    /** Id of the unit drawn at a canvas position (CSS pixels), or null: reads the id buffer of the frame on screen. */
    unitAt(x, y) { const ui = pipe.pick(x, y); return ui >= 0 && model.units[ui] ? model.units[ui].id : null; },
    state: () => ({ step: app.cur, id: app.plan.steps[app.cur].src.id, t: app.t, playing: app.playing, userCam: app.userCam, changed: app.changed, canSave: app.canSave, card: app.card ? app.card.chapter : null }),
    ready: true,
  });
}

start().catch(fail);
