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
//   ?lang=de                 in this language, when the manual has it; also with capture=1 and embed=1 (languages.js)
//   ?embed=1#step=<id>       only that step, for a frame in another web page (embed.js); &theme=dark or light sets its look
//   ?capture=1&pictures=line line drawings: black on white, what is new in a step light grey (gfx.js, LINE_ART)
//   ?ss=2                    supersampling per axis (default 2, or 1.5 on high-density screens)
//
// Everything on screen is a pure function of (step index, time in 0..1): update() below evaluates the
// plan and sets every unit and the camera. Interactive play and capture both go through it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LINE_ART, Pipeline } from './gfx.js';
import { loadModel, fetchJson, addCables, growCable, drawCable } from './model.js';
import { buildPlan, evaluate, makeState, fitBoxes, partsList, ease, seriousFlags, manualState, chapterNeeds, readingWords, optionalOf, linksOf, alongWay, drawnAlong, coverView, coverNote, closeupOf, turnOf, upOf } from './plan.js';
import { fitView, blendViews, applyView, setClip, viewOf, withCamera } from './view.js';
import { Questions } from './questions.js';
import { partName, kindName, toolName, subAssembly, stringifySteps, writerFor } from './names.js';
import { START, OF_A_MANUAL, NUMBER, apart, cleanLook, colourWord, lookOf, settled } from './look.js';
import { SettingsPanel, onOwnChanged, place, readOwn, ticks, writeOwn } from './settings.js';
import { Awake, whyNotAwake } from './bench.js';
import { Kept, takeCopy } from './offline.js';
import { Embed, Share } from './embed.js';
import { applyEdit, chapterAcross, numbersOf, Refused, NOT_MEASURED } from './edit.js';
import { dragInContents, PartMenu, Remarks } from './quick.js';
import { aboutProblems, dateOfManual, sourcesOf } from './about.js';
import { linkList, SourceCard } from './sources.js';
import { News } from './news.js';
import { Search } from './search.js';
import { Tell } from './tell.js';
import { inLanguage, key, languageProblems, many, nameHere, nameOf, named, say } from './lang.js';
import { Languages, chosen, fixedTexts, sayFixed } from './languages.js';

// Name and kind shown for a part: the steps file may carry a "names" table (file name -> { name, kind }) written by
// whoever made the steps; without it both are derived from the CAD file name and the model's kind.
function shownAs(file, kind) {
  if (kind === 'cable') return { name: named(file), kind: '' };    // its name is the one the steps file gives it. The unit keeps the one that is written there: what a reader has ticked is remembered by it
  const table = app && app.plan && app.plan.doc && app.plan.doc.names;
  const hit = table && Object.prototype.hasOwnProperty.call(table, file) ? table[file] : null;
  return {
    name: hit && typeof hit.name === 'string' && hit.name ? hit.name : partName(file),
    kind: hit && typeof hit.kind === 'string' ? named(hit.kind) : kindName(kind),      // "screw" is written there by the planner: the page knows that one itself
  };
}

const q = new URLSearchParams(location.search), OPENED = location.href;      // the address the browser took this page from: a language may be written into it later
const CAPTURE = q.get('capture') === '1';
const EMBED = q.get('embed') === '1' && !CAPTURE;      // one step in another web page: the picture, and a bar of its own
const LINES = CAPTURE && q.get('pictures') === 'line';      // line drawings, for paper
const SHOW_UI = !EMBED && (!CAPTURE || q.get('ui') === '1');
const READER = document.documentElement.dataset.edition === 'reader';      // a folder for a web site (make_web.mjs): it shows its own manual and nothing else, whatever a link asks for
const REVIEW = q.get('review') === '1' && SHOW_UI && !READER;
const CARDS = SHOW_UI && !CAPTURE && !REVIEW;     // a reader gets an opening card per chapter; a reviewer and a capture do not
const AUTO = REVIEW && q.get('auto') !== '0';     // review mode saves by itself and follows the file on disk
const STEPS_URL = (!READER && q.get('steps')) || 'data/steps.json';
const FOV = 26;                 // degrees, vertical: a long lens, close to a technical drawing
let look = lookOf(START);       // the colours of the page and of the 3D picture, see applySettings()
const GHOST = 0.2;              // opacity of the parts that are drawn see-through because they hide the step's parts
const GHOST_DARK = 0.3;         // the same on a dark ground, where a fifth of a black part is nothing
const GHOST_BELOW = 0.2;        // see-through starts when less than this fraction of the step's parts can be seen
const GHOST_UNTIL = 0.55;       // and peels layers away until this much is seen
const CABLE_UNTIL = 0.8;        // a cable that a step lays is to be seen along this share of its way
const GHOST_WAY_BELOW = 0.35;   // the same for a part on its way in: hidden when less than this fraction of it can be seen
const GHOST_POSES = [4, 8];     // how often the way in is looked at: this many times per parts entry, at most this many per step
const LOCATOR_BELOW = 0.002;    // arriving parts that cover less than this share of the picture get a ring round them
const LOCATOR_R = 0.05;         // the ring's radius, as a share of the picture's height; wider round a bunch of parts
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** The look that the address of a frame asks for: a page of documentation that is dark wants a dark picture. */
function askedLook() { const { theme } = cleanLook({ theme: q.get('theme') }); return theme ? { theme, ground: 'page' } : {}; }

const app = {
  doc: null, written: null, lang: null,            // the steps file as it is shown, in the language of the reader; as it was written; which language that is (languages.js)
  plan: null, model: null, pipe: null, state: null,
  cur: 0, t: 1, playing: false, t0: 0,
  userCam: false, from: null, glide: null, dirty: false, views: new Map(), ghosts: new Map(), locators: new Map(), lenses: new Map(), laidOver: [], callouts: new Map(), tight: new Set(), probe: null, clipRadius: 1,
  canSave: false, baseMtime: null, thumbs: new Map(), write: stringifySteps,
  picked: -1, pickedAt: [0, 0],                    // the unit whose name was asked for by a click, and where that was
  saved: null, savedText: '',                      // the document as it is on disk, as far as this page knows, and its text
  get changed() { return this.doc !== this.saved; },
  em: null, past: [], future: [], result: null,    // review mode: the model as edit.js wants it, undo and redo, what the last edit did
  menu: null, rk: null,                            // review mode: the menu of a part, the remarks
  manual: null, card: null, gone: new Set(),        // gone: addresses of pictures that could not be loaded into the 3D area
  q: null, qFile: null, qReturn: null, canSaveAnswers: false,   // review mode: the questions for the owner and the answers file
  own: CAPTURE ? {} : EMBED ? askedLook() : readOwn(), set: START, panel: null,       // the settings: what this reader has chosen, what counts, and the panel that shows them
  rest: null, held: false, stopped: false, touched: 0, pressed: false, fingers: 0,      // a step has played: what comes next and when; the reader said "Pause", and did that stop a step while it played; when they last did something
  pale: null, placeAt: undefined, away: 0, colours: null,       // see applyPale, keepPlace, taken
  awake: null,                                                  // the screen stays on (bench.js)
  tell: null, news: null, search: null, sources: null, sameTap: false,      // for readers (wireReader): tell of a problem, what changed, the search, where a part comes from
  kept: null, share: null, embed: null,                         // the manual on this device (offline.js); handing a step on, and a step in another web page (embed.js)
};
const player = { ready: false, error: null };
window.__player = player;

if (!SHOW_UI) document.body.classList.add('bare');
if (EMBED) document.documentElement.dataset.embed = '';      // index.html did it before, where it may
const canvas = $('#gl');
const stage = $('#stage');
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 10);
const thumbCam = new THREE.PerspectiveCamera(FOV, 1, 0.01, 10);
const probeCam = new THREE.PerspectiveCamera(FOV, 1, 0.01, 10);
let controls = null;

// ------------------------------------------------------------------ path lines, arrow heads and quantity labels (drawn on top)
const overlay = new THREE.Scene();
// A path line is a white band with accent dashes on it and an arrow head where the part goes. The band keeps the dashes
// readable where they cross an arriving, accent-coloured part; on the light background it disappears. On a dark one it is dark.
const lineOpts = { depthTest: false, depthWrite: false, transparent: true, alphaToCoverage: true };
const trailHalo = new LineMaterial({ ...lineOpts, color: NUMBER(look.scene.halo), linewidth: 5.2 });
const dashes = () => new LineMaterial({ ...lineOpts, color: NUMBER(look.scene.trail), linewidth: 2.6, dashed: true, dashSize: 7, gapSize: 4.5 });
const headOpts = { depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide };
const headHaloMat = new THREE.MeshBasicMaterial({ ...headOpts, color: NUMBER(look.scene.halo) });
const headMat = new THREE.MeshBasicMaterial({ ...headOpts, color: NUMBER(look.scene.trail) });
const HALO = LINES ? 1 : 0.94;                      // how much the band covers: on paper all of it
const HEAD_L = 14, HEAD_W = 5.5, HEAD_EDGE = 2.2;   // arrow head: length, half width, white edge, in screen pixels
/** The path lines of one picture. Two are drawn at a time, the whole one and the close-up of the lens: each has its own, as their lengths and sizes differ. */
const trailsIn = (scene) => {
  const root = new THREE.Group();                   // its children are in CAD mm: it carries CAD_ROOT's matrix
  root.matrixAutoUpdate = false;
  scene.add(root);
  return { root, mat: dashes(), now: null };        // now: { n, line, under, head, headUnder }
};
const inLens = new THREE.Scene();
const TRAILS = trailsIn(overlay), LENS_TRAILS = trailsIn(inLens);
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

/** Draw the path lines of state st into `into` (see trailsIn), as cam sees them in a picture that is h screen pixels high; dist: how far off it looks. */
function updateTrails(st, into = TRAILS, cam = camera, h = app.pipe.cssH, dist = camera.position.distanceTo(controls ? controls.target : app.model.bounds.centre)) {
  const n = st.trails.length;
  let trail = into.now;
  if (!n || st.trailAlpha < 0.02) { if (trail) trail.group.visible = false; return; }
  into.mat.opacity = headMat.opacity = st.trailAlpha;
  trailHalo.opacity = headHaloMat.opacity = HALO * st.trailAlpha;
  if (!trail || trail.n !== n) {
    if (trail) { into.root.remove(trail.group); trail.line.geometry.dispose(); trail.head.geometry.dispose(); trail.headUnder.geometry.dispose(); }
    const geo = new LineSegmentsGeometry();
    const tri = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 9), 3)); return g; };
    trail = into.now = { n, group: new THREE.Group(), under: new LineSegments2(geo, trailHalo), line: new LineSegments2(geo, into.mat), headUnder: new THREE.Mesh(tri(), headHaloMat), head: new THREE.Mesh(tri(), headMat) };
    [trail.under, trail.headUnder, trail.line, trail.head].forEach((o, k) => { o.frustumCulled = false; o.renderOrder = k + 1; trail.group.add(o); });
    into.root.add(trail.group);
  }
  trail.group.visible = true;
  camCad.copy(cam.position).applyMatrix4(app.model.bounds.toCad);
  const wide = 2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2), pxAt = wide / h;    // times the distance: CAD mm per screen pixel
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
  into.mat.dashScale = h / (wide * Math.max(dist, 1e-6)) * app.model.bounds.scale;
}

// Quantity labels: "4 ×" beside a group of identical parts that arrive together.
const LABEL_GAP = 7;                                 // screen pixels, as LABEL_H
let LABEL_H = 24, labelK = 1, labelWant = 1;         // larger with the text of the page (labelWant, see sizeLabels), but not where they do not fit (labelK, see updateLabels)
let callBoxes = [];                                  // where the names beside the picture stand: left, top, right, bottom
const labelTextures = new Map();
const labelSprites = [];

function labelTexture(text, name = false) {
  const key = (name ? 'n:' : 'q:') + text + (labelK === 1 ? '' : '@' + labelK);
  let t = labelTextures.get(key);
  if (t) return t;
  const S = LINES ? 6 : 3, h = LABEL_H, pad = 8;
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  const font = `700 ${14.5 * labelK}px system-ui, "Segoe UI", Roboto, Arial, sans-serif`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  cv.width = w * S; cv.height = h * S;
  ctx.scale(S, S);
  ctx.beginPath();
  ctx.roundRect(1, 1, w - 2, h - 2, (h - 2) / 2);
  ctx.fillStyle = look.scene.chip;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = name ? look.scene.chipEdge : look.scene.trail;     // a name is not a quantity: no accent colour
  ctx.stroke();
  ctx.font = font;
  ctx.fillStyle = look.scene.chipInk;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 0.5);
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData = { w, h };
  labelTextures.set(key, t);
  return t;
}

/** A point of the world in the picture, in screen pixels. */
function onScreen(p) {
  vA.copy(p).project(camera);
  return [(vA.x + 1) / 2 * app.pipe.cssW, (1 - vA.y) / 2 * app.pipe.cssH];
}

const capR = new THREE.Vector3(), capU = new THREE.Vector3(), capF = new THREE.Vector3(), capP = new THREE.Vector3();

/** The corners of the boxes of a unit's meshes at its place, in world space: x, y, z, x, y, z ... */
function unitCorners(ui, poses = null) {
  const pts = [], u = app.model.units[ui];
  for (const mesh of u.meshes) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bb = mesh.geometry.boundingBox;
    const chain = [];                                       // the meshes of a unit with several colours sit below its node
    for (let o = mesh; o && o !== u.node; o = o.parent) chain.push(o);
    mA.copy(app.model.cadRoot.matrixWorld);
    if (poses && poses.has(ui)) mA.multiply(mB.set(...poses.get(ui)));      // "places": the group stands on the bench for this step
    mA.multiply(u.home);
    for (let k = chain.length - 1; k >= 0; k--) mA.multiply(chain[k].matrix);
    for (let c = 0; c < 8; c++) { vA.set(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z).applyMatrix4(mA); pts.push(vA.x, vA.y, vA.z); }
  }
  return pts;
}

/**
 * Where the caption of a group of units goes (world space): under the middle of the group as the camera sees it, or above it
 * ("top"), and the frame round the group in the picture (screen pixels: left, top, right, bottom).
 * Measured on the corners of every mesh's own box at home, which is tight also for parts that sit at an angle.
 */
function captionPoint(g) {
  if (!g.corners) g.corners = g.units.flatMap((ui) => unitCorners(ui, g.poses));
  camera.matrixWorld.extractBasis(capR, capU, capF);
  let r0 = Infinity, r1 = -Infinity, u0 = Infinity, u1 = -Infinity, f0 = Infinity, f1 = -Infinity;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let k = 0; k < g.corners.length; k += 3) {
    capP.set(g.corners[k], g.corners[k + 1], g.corners[k + 2]);
    const r = capP.dot(capR), u = capP.dot(capU), f = capP.dot(capF);
    if (r < r0) r0 = r; if (r > r1) r1 = r; if (u < u0) u0 = u; if (u > u1) u1 = u; if (f < f0) f0 = f; if (f > f1) f1 = f;
    const p = onScreen(capP);
    box[0] = Math.min(box[0], p[0]); box[1] = Math.min(box[1], p[1]); box[2] = Math.max(box[2], p[0]); box[3] = Math.max(box[3], p[1]);
  }
  const at = (u) => new THREE.Vector3().addScaledVector(capR, (r0 + r1) / 2).addScaledVector(capU, u).addScaledVector(capF, (f0 + f1) / 2);
  return { below: at(u0), top: at(u1), box };
}

// Callouts: a name beside the picture with a line to the thing it names. Screws of different kinds in one step each get their
// name (which hole takes the long one?), and so does every cable a step lays ("to J6").
const MIXED = 8;                                     // up to this many screws of a step are named one by one, more in groups
const CALL_GAP = 38;                                 // screen pixels between what is named and the names
const callLine = new LineMaterial({ ...lineOpts, color: NUMBER(look.scene.call), linewidth: 1.6 });
const callHalo = new LineMaterial({ ...lineOpts, color: NUMBER(look.scene.halo), linewidth: 4.4, opacity: 0.9 });
const callRoot = new THREE.Group();                  // its children are in world space
overlay.add(callRoot);
let callLines = null;                                // { n, line, under }

/** The end of a screw that a reader sees when it is in: the middle of its box on the side it comes from. */
function headEnd(u, e) {
  const last = e.via.length ? e.via[e.via.length - 1] : e.from, l = Math.hypot(...last);
  if (!(l > 1e-6)) return u.centre;
  const half = 0.5 * last.reduce((n, x, k) => n + Math.abs(x) * (u.box[1][k] - u.box[0][k]), 0) / l;
  return u.centre.map((x, k) => x + last[k] / l * half);
}

/** What step i names by a callout: [{ text, unit, at, cable }], at: the point it points to (CAD mm); screws: the units that need no "4 x". */
function calloutsOf(i) {
  let c = app.callouts.get(i);
  if (c) return c;
  const s = app.plan.steps[i], U = app.model.units, list = [], kinds = new Map(), headOf = new Map();
  for (const e of s.entries) for (const ui of e.units) if (!e.relisted && U[ui].kind === 'fastener') { const n = shownAs(U[ui].file, 'fastener').name; if (!kinds.has(n)) kinds.set(n, []); kinds.get(n).push(ui); headOf.set(ui, headEnd(U[ui], e)); }
  const screws = new Set();
  if (kinds.size > 1) {
    const all = [...kinds.values()].flat();
    for (const [name, units] of kinds) {
      for (const ui of units) screws.add(ui);
      if (all.length <= MIXED) for (const ui of units) list.push({ text: name, unit: ui, at: headOf.get(ui) });
      else list.push({ text: (units.length > 1 ? units.length + ' \u00d7 ' : '') + name, unit: units[0], at: headOf.get(units[0]) });
    }
  }
  const said = new Map();                            // the power cable and the CAN cable that go the same way share one name
  for (const ui of s.laid) {
    const { labelAt, points } = U[ui].cable, label = named(U[ui].cable.label);
    if (!label) continue;
    const at = alongWay(points, labelAt);
    const have = said.get(label);
    if (have) { have.sum.forEach((x, k) => { have.sum[k] = x + at[k]; }); have.n++; } else said.set(label, { sum: at, n: 1, unit: ui });
  }
  for (const [text, x] of said) list.push({ text, unit: x.unit, at: x.sum.map((v) => v / x.n), cable: true });
  c = { list, screws };
  app.callouts.set(i, c);
  return c;
}

/** Where the two ends of a cable are drawn now (CAD mm). */
function cableEnds(u) {
  const at = u.node.matrix.elements;
  return u.tube.ends.map((q) => [q[0] + at[12], q[1] + at[13], q[2] + at[14]]);
}

/** The sprite number k of the labels, made when it is needed. */
function labelSprite(k) {
  if (labelSprites[k]) return labelSprites[k];
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
  sp.renderOrder = 6;
  labelSprites.push(sp);
  overlay.add(sp);
  return sp;
}

/**
 * Draws the callouts of the step from sprite number `used` on -> the next free number. The names stand in one column beside
 * what they name, on the side with more room, in the order of the things from top to bottom, and never on each other.
 * The column is laid out with the parts at their places, so that no name moves while they come in; the lines follow them.
 */
function updateCallouts(st, used, counts) {
  const b = app.model.bounds, U = app.model.units, W = app.pipe.cssW, H = app.pipe.cssH;
  const calls = calloutsOf(app.cur).list.filter((c) => st.visible[c.unit]);
  if (callLines) callRoot.visible = false;
  callBoxes = [];
  if (!calls.length || st.trailAlpha < 0.02) return used;
  const world = (p, ui) => new THREE.Vector3(p[0] + st.offset[ui * 3], p[1] + st.offset[ui * 3 + 1], p[2] + st.offset[ui * 3 + 2]).applyMatrix4(b.toWorld);
  const placed = calls.map((c) => {
    const tex = labelTexture(c.text, true), home = new THREE.Vector3(...c.at).applyMatrix4(b.toWorld);
    const [x, y] = onScreen(home);
    const d = st.drawn[c.unit], by = d ? drawnAlong(U[c.unit].cable.labelAt, d.heldAtStart) : 0;
    return { c, tex, w: tex.userData.w, x, y, from: world(d ? c.at.map((v, k) => v + d.by[k] * by) : c.at, c.unit) };
  });
  const lo = Math.min(...placed.map((p) => p.x)), hi = Math.max(...placed.map((p) => p.x)), wide = Math.max(...placed.map((p) => p.w));
  const right = W - hi >= lo || W - hi - CALL_GAP - wide > 8;
  let first = hi + CALL_GAP;                         // the column of names stands to the right of a quantity label that is in its way
  for (const o of counts) if (o.far + 6 > first && o.x < first + wide) first = o.far + 6;
  // The side of a name that looks to the parts. Where there is no room for the longest one beside them (a phone), only that one
  // comes closer to them: a short one in the same column would lie on the very screw that it names
  for (const p of placed) {
    p.edge = right ? Math.max(4, Math.min(first, W - p.w - 4)) : Math.min(W - 4, Math.max(lo - CALL_GAP, p.w + 4));
    p.x0 = right ? p.edge : p.edge - p.w;
  }
  placed.sort((p, q) => p.y - q.y || p.x - q.x);
  const step = LABEL_H + 5;
  let last = -Infinity;
  for (const p of placed) { p.ly = Math.max(p.y, last + step); last = p.ly; }
  const over = placed.reduce((n, p) => n + p.ly - p.y, 0) / placed.length;      // back up by what they were pushed down on average
  const top = placed[0].ly - over, foot = placed[placed.length - 1].ly - over;
  const shift = over + Math.min(0, top - LABEL_H / 2 - 4) + Math.max(0, foot + LABEL_H / 2 + 4 - H);
  const pts = [];
  const sy = 2 * LABEL_H * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) / H;
  // Where the column found no room beside a quantity label (a phone), a name that would lie on the label goes above it,
  // or below it with the names after it: both stay readable.
  let floor = -Infinity;
  for (const p of placed) {
    const hit = (y) => counts.find((o) => p.x0 < o.x + o.w + 2 && o.x < p.x0 + p.w + 2 && Math.abs(y - o.y) < LABEL_H + 1);
    let y = Math.max(p.ly - shift, floor), o = hit(y);
    if (o) {
      const up = o.y - LABEL_H - 2;
      if (y <= o.y && up >= floor && up >= LABEL_H / 2 + 4 && !hit(up)) y = up;
      else for (; o; o = hit(y)) y = o.y + LABEL_H + 2;      // only ever down: it ends
    }
    p.ly = y;
    floor = y + step;
  }
  for (const p of placed) {
    callBoxes.push([p.x0, p.ly - LABEL_H / 2, p.x0 + p.w, p.ly + LABEL_H / 2]);
    const alpha = st.trailAlpha * (p.c.cable ? Math.min(1, Math.max(0, (st.grow[p.c.unit] - U[p.c.unit].cable.labelAt) / 0.15 + 1)) : 1);      // the name of a cable comes when the cable is there
    vA.copy(p.from).project(camera);
    const z = vA.z;
    const spot = (x, y) => new THREE.Vector3(x / W * 2 - 1, 1 - y / H * 2, z).unproject(camera);
    const sp = labelSprite(used++);
    if (sp.material.map !== p.tex) { sp.material.map = p.tex; sp.material.needsUpdate = true; }
    sp.material.opacity = alpha;
    sp.position.copy(spot(p.edge, p.ly));
    sp.scale.set(sy * p.w / LABEL_H, sy, 1);
    sp.center.set(right ? 0 : 1, 0.5);
    sp.visible = alpha > 0.02;
    if (sp.visible) pts.push(...p.from.toArray(), ...sp.position.toArray());
  }
  if (!pts.length) return used;
  const n = pts.length / 6;
  if (!callLines || callLines.n !== n) {
    if (callLines) { callRoot.clear(); callLines.line.geometry.dispose(); }
    const geo = new LineSegmentsGeometry();
    callLines = { n, under: new LineSegments2(geo, callHalo), line: new LineSegments2(geo, callLine) };
    [callLines.under, callLines.line].forEach((o, k) => { o.frustumCulled = false; o.renderOrder = 4 + k * 0.5; callRoot.add(o); });
  }
  callLines.line.geometry.setPositions(pts);
  callLine.opacity = st.trailAlpha;
  callHalo.opacity = (LINES ? 1 : 0.9) * st.trailAlpha;
  callRoot.visible = true;
  return used;
}

/** Where a label is on the screen now: the middle and the width, in screen pixels. For the tests. */
function labelBox(sp) {
  const v = sp.position.clone().project(camera), w = sp.material.map.userData.w, h = LABEL_H;
  return { x: Math.round((v.x + 1) / 2 * app.pipe.cssW + (0.5 - sp.center.x) * w), y: Math.round((1 - v.y) / 2 * app.pipe.cssH - (0.5 - sp.center.y) * h), w };
}

/** The labels of the step. Larger ones, where they fit: where two would lie on each other, or one on a button or over the edge, this step keeps the normal size. */
function updateLabels(st, rings) {
  const size = (k) => { labelK = k; LABEL_H = 24 * k; };
  size(app.tight.has(app.cur) ? 1 : labelWant);
  const boxes = layLabels(st, rings);
  if (labelK === 1 || app.userCam || app.t < app.plan.steps[app.cur].timing.camEnd) return;      // on the way there, and in the reader's own view, everything lies somewhere else
  const W = app.pipe.cssW, on = (p, q) => p[0] < q[2] - 1 && q[0] < p[2] - 1 && p[1] < q[3] - 1 && q[1] < p[3] - 1;
  if (boxes.every((p, k) => p[0] >= 0 && p[2] <= W && !on(p, [0, 0, 106, 52]) && !boxes.slice(k + 1).some((q) => on(p, q)))) return;      // 106 x 52: the round buttons at the top left
  app.tight.add(app.cur);
  size(1);
  layLabels(st, rings);
}

/** -> where they stand: left, top, right, bottom in screen pixels */
function layLabels(st, rings) {
  const boxes = [];
  const named = calloutsOf(app.cur);
  const groups = app.plan.steps[app.cur].labels.filter((g) => !named.screws.has(g.units[0]));
  const names = app.plan.steps[app.cur].names, stacked = [];
  let used = 0;
  if ((groups.length || names.length) && st.trailAlpha >= 0.02) {
    const b = app.model.bounds;
    const U = app.model.units;
    rightCad.setFromMatrixColumn(camera.matrixWorld, 0).applyMatrix3(b.rotInv).normalize();
    const sy = 2 * LABEL_H * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) / app.pipe.cssH;
    // "show" of a step: every chapter whose finished work the step shows is named, in a caption under it.
    // Where another named group covers the place under it, the caption stands above its group, if that place is free.
    // Captions that would cover each other move down, the upper one first: every name stays readable.
    const placed = [], inside = (x, w) => Math.max(4 + w / 2, Math.min(app.pipe.cssW - 4 - w / 2, x));      // a name that would run out of the picture moves in, as far as it takes
    const caps = names.filter((g) => g.units.some((ui) => st.visible[ui])).map((g) => {
      const tex = labelTexture(g.text, true), { w, h } = tex.userData;
      const poses = app.plan.steps[app.cur].poses;
      if (poses) g.poses = poses.of;
      return { ...captionPoint(g), tex, w, h };
    });
    for (const c of caps) {
      const covered = (x, y) => caps.some((o) => o !== c && x > o.box[0] && x < o.box[2] && y > o.box[1] && y < o.box[3]);
      const [x0, y0] = onScreen(c.below), [x1, y1] = onScreen(c.top), under = y0 + LABEL_GAP, over = y1 - LABEL_GAP - c.h;
      c.up = over > 0 && covered(x0, under + c.h / 2) && !covered(x1, over + c.h / 2);
      c.low = [x0, under];
      c.at = c.up ? c.top : c.below;
      c.x = inside(c.up ? x1 : x0, c.w);
      c.y = c.up ? over : under;
    }
    caps.sort((p, q) => p.up - q.up || p.y - q.y || p.x - q.x);      // those that stand above their group come last: they can still go below it
    for (const c of caps) {
      c.dy = 0;
      for (let moved = true; moved;) {
        moved = false;
        for (const o of placed) if (Math.abs(c.x - o.x) < (c.w + o.w) / 2 + 2 && c.y + c.dy < o.y + o.dy + o.h + 1 && o.y + o.dy < c.y + c.dy + c.h + 1) {      // 1 here and 2 below: with the same number rounding could move a name for ever
          if (c.up) Object.assign(c, { up: false, at: c.below, x: inside(c.low[0], c.w), y: c.low[1], dy: 0 });      // pushed on above, it would stand at another group
          else c.dy = o.y + o.dy + o.h + 2 - c.y;
          moved = true;
          break;
        }
      }
      placed.push(c);
      boxes.push([c.x - c.w / 2, c.y + c.dy, c.x + c.w / 2, c.y + c.dy + c.h]);
      const { at, tex } = c;
      const sp = labelSprite(used++);
      if (sp.material.map !== tex) { sp.material.map = tex; sp.material.needsUpdate = true; }
      sp.material.opacity = st.trailAlpha;
      sp.position.copy(at);
      sp.scale.set(sy * tex.userData.w / tex.userData.h, sy, 1);
      const x0 = onScreen(at)[0], x = inside(x0, c.w);
      sp.center.set(x === x0 ? 0.5 : 0.5 + (x0 - x) / c.w, c.up ? (c.dy - LABEL_GAP) / tex.userData.h : 1 + (LABEL_GAP + c.dy) / tex.userData.h);
      sp.visible = true;
    }
    // where the quantity labels end up (stacked): bearings and the screw through them have one place, their labels stand below each other
    for (const g of groups) {
      if (!st.visible[g.units[0]]) continue;
      // the part that is furthest to the right in the picture carries the label, just beside it
      let best = -Infinity, at = g.units[0];
      for (const ui of g.units) { const c = U[ui].centre; const x = c[0] * rightCad.x + c[1] * rightCad.y + c[2] * rightCad.z; if (x > best) { best = x; at = ui; } }
      const u = U[at];
      const half = 0.5 * (Math.abs(rightCad.x) * (u.box[1][0] - u.box[0][0]) + Math.abs(rightCad.y) * (u.box[1][1] - u.box[0][1]) + Math.abs(rightCad.z) * (u.box[1][2] - u.box[0][2]));
      const ring = rings ? rings.find((r) => r.units.includes(at)) : null;      // a ringed part: the label stands outside its ring
      const sp = labelSprite(used++);
      const tex = labelTexture(g.text);
      if (sp.material.map !== tex) { sp.material.map = tex; sp.material.needsUpdate = true; }
      sp.material.opacity = st.trailAlpha;
      if (ring) ringCentre(ring, st, sp.position).applyMatrix4(b.toWorld);
      else sp.position.set(u.centre[0] + st.offset[at * 3] + rightCad.x * half, u.centre[1] + st.offset[at * 3 + 1] + rightCad.y * half, u.centre[2] + st.offset[at * 3 + 2] + rightCad.z * half).applyMatrix4(b.toWorld);
      sp.scale.set(sy * tex.userData.w / tex.userData.h, sy, 1);
      const { w, h } = tex.userData, gap = ring ? ring.r * app.pipe.cssH + RING_BAND / 2 + 3 : LABEL_GAP;
      // measured with the parts at their places, so that no label jumps while they move
      if (ring) { vA.set(0, 0, 0); for (const ui of ring.units) { const c = U[ui].centre; vA.x += c[0]; vA.y += c[1]; vA.z += c[2]; } vA.multiplyScalar(1 / ring.units.length); }
      else vA.set(u.centre[0] + rightCad.x * half, u.centre[1] + rightCad.y * half, u.centre[2] + rightCad.z * half);
      vA.applyMatrix4(b.toWorld).project(camera);
      const x = (vA.x + 1) / 2 * app.pipe.cssW + gap, y = (1 - vA.y) / 2 * app.pipe.cssH;
      let dy = 0;
      for (let moved = true; moved;) {
        moved = false;
        for (const o of stacked) if (x < o.x + o.w + 2 && o.x < x + w + 2 && Math.abs(y + dy - o.y) < h + 1) { dy = o.y + h + 2 - y; moved = true; }
      }
      // how far right it gets on the way in: the names of the screws stand clear of it all the time
      const e = app.plan.steps[app.cur].entries.find((q) => q.from && q.units.includes(at));
      let far = x + w;
      if (e && !ring) for (const o of [...(e.via || []), e.from]) far = Math.max(far, onScreen(vA.set(u.centre[0] + rightCad.x * half + o[0], u.centre[1] + rightCad.y * half + o[1], u.centre[2] + rightCad.z * half + o[2]).applyMatrix4(b.toWorld))[0] + gap + w);
      stacked.push({ x, y: y + dy, w, far });
      boxes.push([x, y + dy - h / 2, x + w, y + dy + h / 2]);
      sp.center.set(-gap / w, 0.5 + dy / h);
      sp.visible = true;
    }
  }
  used = updateCallouts(st, used, stacked);
  for (let k = used; k < labelSprites.length; k++) labelSprites[k].visible = false;
  return [...boxes, ...callBoxes];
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
  const px = LINES ? 6 : 3;                                                      // texture pixels per screen pixel: sharp when supersampled
  const size = Math.min(2048, Math.round(px * Math.pow(1.06, step) / RING_AT));
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const arc = (w, style) => { ctx.beginPath(); ctx.arc(size / 2, size / 2, RING_AT * size, 0, 2 * Math.PI); ctx.lineWidth = w * RING_AT * size / Math.pow(1.06, step); ctx.strokeStyle = style; ctx.stroke(); };
  arc(RING_BAND, look.scene.halo + (LINES ? '' : 'f0'));
  arc(RING_LINE, look.scene.trail);
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  ringMaps.set(step, t);
  return t;
}

/** The middle of a ring's parts as they are in state st, in CAD mm. What has been taken out is gone: the ring marks the place it left. */
function ringCentre(ring, st, out) {
  const U = app.model.units;
  out.set(0, 0, 0);
  for (const ui of ring.units) { const c = U[ui].centre, on = st.visible[ui]; out.x += c[0] + on * st.offset[ui * 3]; out.y += c[1] + on * st.offset[ui * 3 + 1]; out.z += c[2] + on * st.offset[ui * 3 + 2]; }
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
  const solid = s.own.filter((ui) => !units[ui].cable);
  if (!solid.length) return L;
  for (const ui of solid) if (st.visible[ui]) own[ui + 1] = 1;
  for (const ui of s.home) units[ui].node.visible = false;
  const alone = app.pipe.idImage(app.model.scene, probeCam, W, H);
  for (const ui of s.home) units[ui].node.visible = true;
  let n = 0;
  for (let k = 0; k < alone.length; k++) if (own[alone[k]]) n++;
  L.share = n / (W * H);
  if (!n || L.share >= LOCATOR_BELOW) return L;
  const rings = ringsRound(solid.filter((ui) => st.visible[ui]), probeCam);
  if (rings.length <= 4) L.rings = rings;   // more: scattered all over the picture, rings would only add noise
  return L;
}

/** Rings round these units at their places, as cam sees them: [{ r, units }]. Those that would touch are one. */
function ringsRound(list, cam) {
  const R0 = 2 * LOCATOR_R;                           // in the picture's own measure: its height is 2
  const rings = list.map((ui) => {
    vA.fromArray(app.model.units[ui].centre).applyMatrix4(app.model.bounds.toWorld).project(cam);
    const p = { ui, x: vA.x * cam.aspect, y: vA.y };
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
  return rings.map((r) => ({ r: r.r / 2, units: r.pts.map((p) => p.ui) }));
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

// ------------------------------------------------------------------ the lens: a close-up of small parts, in a corner of the picture
// A ring says where a small part goes, but not what it goes into. The lens shows that place enlarged, with the same movement: a second
// camera at the same spot that looks through a narrower angle, drawn by the same pipeline (gfx.js). It stands still for the whole step,
// in the corner with the most room, and is left out where it would cover the parts, their way in, a label or a ring.
const LENS_BELOW = 0.005;                            // arriving parts that cover less than this share of the picture get a close-up
const LENS_R = [0.25, 180];                          // the largest one: its radius as a share of the smaller side of the picture, and in screen pixels
const LENS_SIZES = [1, 0.9, 0.8, 0.7, 0.6];          // then smaller ones
const LENS_TIMES = [2.5, 8];                         // how much larger it shows things: parts that stand too far apart for the first are not shown all, but one of them
const LENS_LEAST = [2, 1.5];                         // less than this is no close-up: as the page decides, as the author wants it
const LENS_HOLDS = 0.16;                             // rings this near to each other go into one lens (half the height of the picture is 1)
const LENS_EDGE = 12, LENS_CLEAR = 8;                // screen pixels: to the edge of the picture, to what it must not cover
const LENS_HIDDEN = [0.5, 0.1];                      // a place is hidden when more than this of the part is covered there, and less than this comes out when it is pulled a little: in squares of its width
const LENS_OVER = [0.1, 3];                          // what counts against a place where the lens covers the model: that it does, and how much of the lens it is. Rather a smaller one beside it
const lensCam = new THREE.PerspectiveCamera(FOV, 1, 0.01, 10);

/** What may not be covered in step i, as the step plays: lists of boxes [left, top, right, bottom] and lines [x, y, x, y], in screen pixels. Borrows the scene and the camera, which has to stand at the step's view. */
function keepClear(i, rings) {
  const s = app.plan.steps[i], b = app.model.bounds, U = app.model.units, boxes = [], lines = [], was = app.t;
  const own = s.own.map((ui) => ({ ui, pts: unitCorners(ui, s.poses ? s.poses.of : null) })), n = Math.min(64, 16 * s.turns);
  const off = new THREE.Vector3(), W = app.pipe.cssW, H = app.pipe.cssH;
  for (let k = 0; k <= n; k++) {
    app.t = k === n ? 1 : s.timing.camEnd + k / n * (s.timing.moveEnd - s.timing.camEnd);
    const st = evaluate(app.plan, i, app.t, app.probe);
    for (const { ui, pts } of own) {
      if (!st.visible[ui]) continue;
      off.set(st.offset[ui * 3], st.offset[ui * 3 + 1], st.offset[ui * 3 + 2]).applyMatrix3(b.rot).multiplyScalar(b.scale);
      if (U[ui].cable) {                             // along its way: the box round a long cable would be most of the picture
        const way = U[ui].cable.points.map((q) => onScreen(vB.fromArray(q).applyMatrix4(b.toWorld).add(off)));
        way.slice(1).forEach((q, j) => lines.push([...way[j], ...q]));
        continue;
      }
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      for (let j = 0; j < pts.length; j += 3) { const p = onScreen(vB.set(pts[j], pts[j + 1], pts[j + 2]).add(off)); box[0] = Math.min(box[0], p[0]); box[1] = Math.min(box[1], p[1]); box[2] = Math.max(box[2], p[0]); box[3] = Math.max(box[3], p[1]); }
      boxes.push(box);
    }
    for (const q of st.trails) lines.push([...onScreen(vB.set(q[0], q[1], q[2]).applyMatrix4(b.toWorld)), ...onScreen(vB.set(q[3], q[4], q[5]).applyMatrix4(b.toWorld))]);
    updateLabels(st, rings);
    for (const sp of labelSprites) if (sp.visible) { const l = labelBox(sp); boxes.push([l.x - l.w / 2, l.y - LABEL_H / 2, l.x + l.w / 2, l.y + LABEL_H / 2]); }
    if (callLines && callRoot.visible) { const a = callLines.line.geometry.attributes, p = a.instanceStart, e = a.instanceEnd; for (let j = 0; j < p.count; j++) lines.push([...onScreen(vB.fromBufferAttribute(p, j)), ...onScreen(vB.fromBufferAttribute(e, j))]); }
    for (const r of rings) { const [x, y] = onScreen(ringCentre(r, st, vB).applyMatrix4(b.toWorld)), R = r.r * H + RING_BAND / 2; boxes.push([x - R, y - R, x + R, y + R]); }
  }
  app.t = was;
  boxes.push(...app.laidOver);
  if (SHOW_UI) {                                     // the buttons of the page over the picture, and its hint while it is there
    boxes.push([0, 0, W, 50]);
    const hint = $('#hint');
    if (!hint.hidden) boxes.push([hint.offsetLeft - hint.offsetWidth / 2, hint.offsetTop, hint.offsetLeft + hint.offsetWidth / 2, H]);
  }
  return { boxes, lines };
}

/** How much of a circle the model of step i takes, all its parts seated: a function of its middle and radius. Borrows the scene. Drawing and reading the picture is most of the work of placing a lens, so it is done once, and small. */
function modelUnder(i) {
  const W = app.pipe.cssW, H = app.pipe.cssH, gw = 96, gh = Math.max(2, Math.round(gw / Math.max(0.2, camera.aspect)));
  applyUnits(evaluate(app.plan, i, 1, app.probe));
  const ids = app.pipe.idImage(app.model.scene, camera, gw, gh), cell = W / gw;
  return (x, y, r) => { let n = 0, all = 0; for (let j = 0; j < gh; j++) for (let k = 0; k < gw; k++) if (Math.hypot((k + 0.5) / gw * W - x, (1 - (j + 0.5) / gh) * H - y) < r + cell) { all++; n += ids[j * gw + k] ? 1 : 0; } return n / Math.max(1, all); };
}

/** How far a point is from a box, and from a line from a to b. */
const fromBox = (x, y, b) => Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]));
function fromLine(x, y, [ax, ay, bx, by]) {
  const dx = bx - ax, dy = by - ay, k = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - k * dx, y - ay - k * dy);
}
/** A circle round points [x, y] that is small enough: in the middle of their box. */
function roundThem(pts) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2;
  return { x, y, r: Math.max(0, ...pts.map((p) => Math.hypot(p[0] - x, p[1] - y))) };
}

/** Put the scene of step i as it is at the time t, without what is shown as glass. */
function withoutGlass(i, t) {
  const { a, b, k } = ghostAt(i, t);
  applyUnits(evaluate(app.plan, i, t, app.probe));
  for (const ui of (k < 0.5 ? a : b).set) app.model.units[ui].node.visible = false;
}

/** The units that are seen in step i at the time t: the ones behind something else are not, unless that is shown as glass, nor one of which only the rim looks out while others of its kind stand free. Borrows the scene; the camera stands at the step's view. */
function seenAt(i, t) {
  const W = 288, H = Math.max(2, Math.round(W / Math.max(0.2, camera.aspect)));
  withoutGlass(i, t);
  const seen = new Map(), most = new Map(), file = (ui) => app.model.units[ui].file;      // pixels of a unit, and of the one that is seen best of its file
  for (const id of app.pipe.idImage(app.model.scene, camera, W, H)) if (id) seen.set(id - 1, (seen.get(id - 1) || 0) + 1);
  for (const [ui, n] of seen) most.set(file(ui), Math.max(n, most.get(file(ui)) || 0));
  return new Set([...seen.keys()].filter((ui) => seen.get(ui) >= 0.3 * most.get(file(ui))));
}

/**
 * Is the place of a part in step i hidden behind something, although the part is seen on its way there? Its path would end where nothing is to be
 * seen. A screw in its hole is covered as well, by the rim of the hole, but pulled a little towards the eye it comes out; one that is behind
 * another part does not. Looked at closely, all parts in, from where the camera stands: at the step's view. Borrows the scene.
 */
function placeHidden(i, ui) {
  const U = app.model.units, { node } = U[ui], b = app.model.bounds, s = app.plan.steps[i], N = 64, pts = unitCorners(ui, s.poses ? s.poses.of : null);
  withoutGlass(i, 1);
  if (!node.visible) return false;                   // it is taken out
  const corner = (k) => new THREE.Vector3().fromArray(pts, 3 * k), corners = Array.from({ length: pts.length / 3 }, (_, k) => corner(k));
  const middle = corners.reduce((sum, p) => sum.add(p), new THREE.Vector3()).multiplyScalar(1 / corners.length), r = Math.max(...corners.map((p) => p.distanceTo(middle)));
  const width = [1, 2, 4].map((k) => { const side = corner(k).sub(corners[0]).normalize(), at = corners.map((p) => p.dot(side)); return Math.max(...at) - Math.min(...at); }).sort((x, y) => x - y)[1];      // neither its length nor how flat it is
  lensCam.position.copy(camera.position);
  lensCam.up.setFromMatrixColumn(camera.matrixWorld, 1);
  lensCam.lookAt(middle);
  lensCam.fov = 2 * THREE.MathUtils.radToDeg(Math.asin(Math.min(0.9, 1.1 * r / middle.distanceTo(camera.position))));
  setClip(lensCam, b.centre, app.clipRadius);
  const area = () => app.pipe.idImage(app.model.scene, lensCam, N, N).reduce((n, id) => n + (id === ui + 1 ? 1 : 0), 0) * (2.2 * r / N / width) ** 2;
  const seen = area(), was = node.matrix.clone(), by = camera.position.clone().sub(middle).setLength(1.25 * width / b.scale).applyMatrix3(b.rotInv);
  node.matrix.premultiply(mB.makeTranslation(by.x, by.y, by.z)); node.matrixWorldNeedsUpdate = true;
  const pulled = area();
  node.matrix.copy(was); node.matrixWorldNeedsUpdate = true;
  for (const u of U) u.node.visible = u.index === ui;
  return area() - seen > LENS_HIDDEN[0] && pulled - seen < LENS_HIDDEN[1];
}

/**
 * The lens of step i: { shows (units), x, y, r (its middle and radius in screen pixels), times (how much larger it shows things), reach,
 * look (the camera), rings (where the thin line may start), ring (one more ring to draw, or null) }, or null. It shows all ringed parts
 * where one lens can hold them, else those of the ring with the most parts, else one of these; of those that are as good, rather one that is still seen when it is in: the picture stays like that.
 * None for a part whose place is hidden: an equal one is shown instead. "closeup" of the step has the last word, also where no part has a ring:
 * what is shown gets one then. Borrows the scene and the camera.
 */
function lensOf(i) {
  if (app.lenses.has(i)) return app.lenses.get(i);
  app.lenses.set(i, null);
  const said = closeupOf(app.plan, i), { rings, share } = locatorOf(i), U = app.model.units;
  if (said === false || !(said || rings.length || share < LENS_BELOW)) return null;
  if (!app.probe) app.probe = makeState(U.length);
  applyView(camera, stepView(i), app.model.bounds.centre, app.clipRadius);
  const near = (list) => list.reduce((best, ui) => { const d = vA.fromArray(U[ui].centre).applyMatrix4(app.model.bounds.toWorld).distanceTo(camera.position); return d < best.d ? { ui, d } : best; }, { ui: -1, d: Infinity }).ui;
  const middle = (ui) => onScreen(vB.fromArray(U[ui].centre).applyMatrix4(app.model.bounds.toWorld));
  let stays = null;                                   // the units that are seen when all are in
  const places = [];                                  // what it might show, the best first; lists of units that are as good as each other stand together
  if (Array.isArray(said)) places.push([said]);
  else {
    const arrive = app.plan.steps[i].own.filter((ui) => !U[ui].cable), seen = seenAt(i, app.plan.steps[i].timing.camEnd);
    stays = seenAt(i, 1);
    const come = (rings.length ? rings : ringsRound(arrive, camera)).map((r) => (arrive.some((ui) => seen.has(ui)) ? r.units.filter((ui) => seen.has(ui)) : r.units)), hidden = new Set(come.flat().filter((ui) => placeHidden(i, ui)));
    if (said && come.flat().every((ui) => hidden.has(ui))) hidden.clear();      // the author wants one all the same
    const open = (list) => list.filter((ui) => !hidden.has(ui)), all = come.filter((list) => open(list).length);
    if (!all.length) return null;
    const size = Math.max(...all.map((list) => open(list).length)), every = all.flat(), full = all.filter((list) => open(list).length === size);
    if (all.length > 1 && !hidden.size && roundThem(every.map(middle)).r < LENS_HOLDS * app.pipe.cssH / 2) places.push([every]);
    places.push(full.filter((list) => open(list).length === list.length));
    places.push(full.filter((list) => list.length > 1 && list.every((ui) => app.plan.firstStep[ui] === i)).map(open).map((list) => {      // of new parts the one that is nearest to the eye, with the washer or the nut on its axis
      const one = near(list.some((ui) => stays.has(ui)) ? list.filter((ui) => stays.has(ui)) : list), [x, y] = middle(one), r = roundThem(pixels(unitCorners(one))).r;
      return list.filter((ui) => { const q = middle(ui); return Math.hypot(q[0] - x, q[1] - y) < r; });
    }));
  }
  let best = null, under = null;
  const taken = (...circle) => (under = under || modelUnder(i))(...circle), lasts = (l) => (stays && l.shows.some((ui) => stays.has(ui)) ? 1 : 0);
  for (const equal of places) {
    const found = equal.map((shows) => lensFor(i, shows, rings, said ? LENS_LEAST[1] : LENS_LEAST[0], taken)).filter(Boolean).sort((a, b) => lasts(b) - lasts(a) || b.good - a.good)[0];
    if (found && (!best || found.times > best.times)) best = found;
    if (best && best.times >= LENS_TIMES[0]) break;
  }
  app.lenses.set(i, best);
  return best;
}

/** Points of the world, x, y, z, x, y, z ..., in the picture: [[x, y]] in screen pixels. by: moved by this much. */
function pixels(pts, by = null) {
  const out = [];
  for (let k = 0; k < pts.length; k += 3) { vB.set(pts[k], pts[k + 1], pts[k + 2]); out.push(onScreen(by ? vB.add(by) : vB)); }
  return out;
}

/**
 * A lens that shows these units at least `least` times as large, as lensOf gives it, or null. It holds the parts at their place, what
 * is round it, and the parts as they wait. Where that is too much, they wait nearer in the lens than in the picture (reach, see evaluate).
 * It goes to the corner where it covers the least of the model (taken, see modelUnder).
 */
function lensFor(i, shows, rings, least, taken) {
  const s = app.plan.steps[i], b = app.model.bounds, W = app.pipe.cssW, H = app.pipe.cssH;
  const poses = s.poses ? s.poses.of : null, home = [], ways = [], middle = new THREE.Vector3(), by = new THREE.Vector3();
  let part = 0;
  for (const ui of shows) {
    const pts = unitCorners(ui, poses), at = pixels(pts), e = s.entries.find((x) => x.units.includes(ui) && x.motion === 'slide');
    home.push(...at);
    part = Math.max(part, roundThem(at).r);
    for (let k = 0; k < pts.length; k += 3) middle.add(vB.set(pts[k], pts[k + 1], pts[k + 2]));
    for (const q of e ? [e.from, ...e.via] : []) pixels(pts, by.fromArray(q).applyMatrix3(b.rot).multiplyScalar(b.scale)).forEach((to, k) => ways.push([...at[k], to[0] - at[k][0], to[1] - at[k][1]]));
  }
  if (!home.length) return null;
  middle.multiplyScalar(1 / home.length);
  const seat = roundThem(home), held = rings.filter((r) => r.units.some((ui) => shows.includes(ui)));
  const ring = held.length ? null : { r: Math.max(LOCATOR_R, seat.r * 1.1 / H), units: shows }, all = ring ? [...rings, ring] : rings;
  const round = Array.from({ length: 12 }, (_, k) => { const a = k / 6 * Math.PI, r = seat.r * 1.35 + 3; return [seat.x + r * Math.cos(a), seat.y + r * Math.sin(a)]; });      // what they go into is seen round them
  const far = Math.max(0, ...ways.map((w) => Math.hypot(w[2], w[3]))), clear = Math.min(far, 2.4 * part);      // so far out they wait at least: clear of their place
  const look = (r) => {                              // what a lens of this size shows
    for (let times = LENS_TIMES[1]; times >= least; times -= 0.25) for (let reach = 1; reach > 0.05 && reach * far >= clear - 0.01; reach -= 0.05) {
      const c = roundThem([...round, ...ways.map((w) => [w[0] + reach * w[2], w[1] + reach * w[3]])]);
      if (c.r <= 0.9 * r / times) return { times, reach, at: [c.x, c.y] };
    }
    return null;
  };
  const most = Math.min(LENS_R[1], LENS_R[0] * Math.min(W, H));
  if (!look(most)) return null;
  const { boxes, lines } = keepClear(i, all);
  let best = null;
  for (const size of LENS_SIZES) {
    const r = Math.round(size * most), shown = look(r), e = r + LENS_EDGE, top = e + (SHOW_UI ? 46 : 0);
    if (!shown) break;                               // a smaller one would show even less
    for (const [x, y] of [[W - e, H - e], [W - e, top], [e, H - e], [e, top]]) {
      if (boxes.some((q) => fromBox(x, y, q) < r + LENS_CLEAR) || lines.some((q) => fromLine(x, y, q) < r + LENS_CLEAR)) continue;
      const on = taken(x, y, r + LENS_CLEAR), good = size - (on ? LENS_OVER[0] + LENS_OVER[1] * on : 0) - 0.15 * Math.hypot(x - seat.x, y - seat.y) / Math.hypot(W, H);
      if (!best || good > best.good) best = { good, x, y, r, ...shown };
    }
  }
  if (!best) return null;
  // the camera: where the step's own stands, turned to the place, with an angle that holds as much as the lens shows
  const depth = vA.copy(middle).project(camera).z, target = new THREE.Vector3(best.at[0] / W * 2 - 1, 1 - best.at[1] / H * 2, depth).unproject(camera);
  const away = target.distanceTo(camera.position), straight = vA.copy(target).sub(camera.position).dot(camera.getWorldDirection(vB));
  const half = best.r / best.times * 2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) * straight / H;
  const look3d = { position: camera.position.clone(), up: new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1), target, away, fov: 2 * THREE.MathUtils.radToDeg(Math.atan(half / away)) };
  // the line starts at a ring of which the lens shows all parts, else at the one part it shows
  const whole = held.filter((r) => r.units.every((ui) => shows.includes(ui)));
  return { ...best, shows, ring, rings: ring ? [ring] : whole.length ? whole : [{ r: (1.2 * part + 3) / H, units: shows }], look: look3d };
}

/** How far the lens is there: it comes when the camera has as good as arrived, as it is laid out for the step's own view. */
const lensShows = () => { const T = app.plan.steps[app.cur].timing; return app.glide ? 0 : ease((app.t / T.camEnd - 0.85) / 0.15); };

/** What the pipeline needs to draw the lens of the step now, or null. st: the state of the whole picture, which is put back. */
function lensNow(lens, st) {
  const show = lens ? lensShows() : 0;
  if (show < 0.004) return null;
  const { look: v, x, y, r } = lens, b = app.model.bounds;
  lensCam.fov = v.fov;
  lensCam.position.copy(v.position);
  lensCam.up.copy(v.up);                             // as it is up in the picture, also when that is looked at from straight above
  lensCam.lookAt(v.target);
  setClip(lensCam, b.centre, reachOf(app.cur));
  if (!app.near) app.near = makeState(app.model.units.length);
  const near = lens.reach === 1 ? st : evaluate(app.plan, app.cur, app.t, app.near, lens.reach);
  updateTrails(near, LENS_TRAILS, lensCam, 2 * r, v.away);
  // the thin line comes from the edge of the ring that is nearest
  let from = null;
  for (const ring of lens.rings) {
    const [cx, cy] = onScreen(ringCentre(ring, st, vB).applyMatrix4(b.toWorld)), d = Math.hypot(x - cx, y - cy) || 1, R = ring.r * app.pipe.cssH + RING_LINE / 2;
    if (!from || d - R < from.d) from = { d: d - R, at: [cx + (x - cx) / d * R, cy + (y - cy) / d * R] };
  }
  return { camera: lensCam, x, y, r, from: from.at, show, rim: NUMBER(look.scene.trail), band: NUMBER(look.scene.halo), overlay: inLens, set: (on) => { if (near !== st) applyUnits(on ? near : st); } };
}

// ------------------------------------------------------------------ scene state
const mA = new THREE.Matrix4();
const mB = new THREE.Matrix4();
const vA = new THREE.Vector3(), vB = new THREE.Vector3();

function applyUnits(st) {
  for (const u of app.model.units) {
    const i = u.index;
    const vis = st.visible[i] === 1;
    u.node.visible = vis;
    if (!vis) continue;
    if (u.cable) { growCable(u, st.grow[i]); drawCable(u, st.drawn[i]); }
    const mix = app.picked === i ? Math.max(st.mix[i], 0.45) : st.mix[i];
    if (u.mix !== mix) { for (const mesh of u.meshes) mesh.material.uniforms.uMix.value = mix; u.mix = mix; }
    const ox = st.offset[i * 3], oy = st.offset[i * 3 + 1], oz = st.offset[i * 3 + 2], spin = st.spin[i];
    const pose = st.pose[i];
    if (ox === 0 && oy === 0 && oz === 0 && spin === 0 && !pose) {
      if (!u.atHome) { u.node.matrix.copy(u.home); u.node.matrixWorldNeedsUpdate = true; u.atHome = true; }
      continue;
    }
    u.atHome = false;
    mA.copy(u.home);
    if (pose) mA.premultiply(mB.set(...pose));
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
function hidersOf(i, t, groups, gone = [], below = GHOST_BELOW, until = GHOST_UNTIL) {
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
      if (seen[k] >= (round === 0 ? below : until) * total[k]) { open[k] = false; return; }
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
  const cables = s.own.filter((ui) => app.model.units[ui].cable), solid = s.own.filter((ui) => !app.model.units[ui].cable);
  const end = hidersOf(i, 1, solid.length ? [solid] : []);
  if (s.laid.length) end.push(...hidersOf(i, 1, s.laid.map((ui) => [ui]), end, CABLE_UNTIL, CABLE_UNTIL));      // the way of a cable is what the step is about
  else if (cables.length && !solid.length) end.push(...hidersOf(i, 1, [cables], end));
  keys = [key(0, [])];
  const nE = s.turns;
  const flies = (e) => e.motion === 'slide' && !e.fromStart && Math.hypot(e.from[0], e.from[1], e.from[2]) > 1e-6;
  const onTheWay = (e, tm) => { const p = ease(tm * nE - e.turn); return e.out ? p > 0.004 && p < 0.999 : 1 - p > 0.004; };      // parts that are taken out fly the other way
  const flying = (tm) => s.entries.filter((e) => flies(e) && onTheWay(e, tm)).map((e) => e.units.filter((ui) => !app.model.units[ui].cable));
  if (s.home.length && s.entries.some(flies)) {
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

/**
 * What is there already is washed out, when the reader wants that: every unit gets a number from 0 to 1 (uPale). It changes while the
 * camera arrives, from what is on the screen (see keepPale). A step that brings no parts shows everything as it is, and what is drawn
 * see-through (ghost, see ghostAt) is not washed out as well: together they would leave nothing of it.
 */
function applyPale(ghost) {
  const on = app.set.old === 'pale';
  if (!on && !app.pale) return;
  if (on && (!app.pale || app.pale.plan !== app.plan || app.pale.i !== app.cur)) {
    const of = (s) => { const x = new Float32Array(app.model.units.length); if (s && s.own.length) for (const ui of s.home) x[ui] = 1; return x; };
    const from = of(app.plan.steps[app.cur - 1]), now = app.pale && app.pale.now;
    if (now) now.forEach((x, ui) => { if (x >= 0) from[ui] = x; });
    app.pale = { plan: app.plan, i: app.cur, from, to: of(app.plan.steps[app.cur]) };
  }
  const a = new Set(ghost.a.set), b = new Set(ghost.b.set), clear = (ui) => (a.has(ui) ? 1 - ghost.k : 0) + (b.has(ui) ? ghost.k : 0);
  for (const u of app.model.units) setPale(u, on ? paleNow(u.index) * (1 - clear(u.index)) : 0);
  if (!on) app.pale = null;
}
function paleNow(ui) {
  const { from, to } = app.pale;
  return from[ui] + (to[ui] - from[ui]) * ease(Math.min(1, app.t / app.plan.steps[app.cur].timing.camEnd));
}
/** Another step comes, or this one again: what is seen now is where its change begins. Without this every replay would flash. */
function keepPale() {
  if (!app.pale || app.pale.plan !== app.plan || app.pale.i !== app.cur) return;
  app.pale.now = app.model.units.map((u) => (app.state.visible[u.index] ? paleNow(u.index) : -1));
  app.pale.i = -1;
}
function setPale(u, pale) {
  if ((u.pale || 0) === pale) return;
  for (const mesh of u.meshes) mesh.material.uniforms.uPale.value = pale;
  u.pale = pale;
}

const stood = new THREE.Vector3();                   // where the step has put the camera last

function update() {
  const { plan, state } = app;
  const ghost = ghostAt(app.cur, app.t);        // borrows the scene: must come before the step is set up
  const lens = app.userCam ? null : lensOf(app.cur);      // the same. Whoever turns the picture goes closer by hand: a lens that shows the step's own view would only confuse
  const rings = [...locatorOf(app.cur).rings, ...(lens && lens.ring ? [lens.ring] : [])];
  evaluate(plan, app.cur, app.t, state);
  applyUnits(state);
  applyPale(ghost);
  const b = app.model.bounds;
  if (!app.userCam) {
    const v1 = stepView(app.cur);
    const v0 = app.from || (app.cur > 0 ? stepView(app.cur - 1) : v1);
    let v = blendViews(v0, v1, ease(app.t / plan.steps[app.cur].timing.camEnd));
    if (app.glide) {                                     // interactive only: a short glide back from the reader's own view
      const k = (performance.now() - app.glide.t0) / 450;
      if (k >= 1) app.glide = null; else { v = blendViews(app.glide.from, v, ease(k)); app.dirty = true; }
    }
    applyView(camera, v, b.centre, reachOf(app.cur));
    syncOrbitUp();
    if (controls) controls.target.copy(v.target);
    stood.copy(camera.position);
  } else {
    setClip(camera, b.centre, reachOf(app.cur));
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
    const G = look.ground === 'dark' ? GHOST_DARK : GHOST;
    const show = (set) => (on) => { for (const ui of set) if (state.visible[ui]) app.model.units[ui].node.visible = on; };
    const wa = (1 - G) * (1 - gk), wb = (1 - G) * gk;
    if (ga.sig === gb.sig) fade = { alpha: G, show: show(gb.set) };
    else if (!ga.set.length) fade = { alpha: 1 - wb, show: show(gb.set) };
    else if (!gb.set.length) fade = { alpha: 1 - wa, show: show(ga.set) };
    else fade = { alpha: G, show: show(ga.set), other: { weight: wb, show: show(gb.set) } };
  } else if (state.fadeAlpha >= 0) {
    fade = { alpha: state.fadeAlpha, show: (on) => { for (const u of app.model.units) if (state.fading[u.index]) u.node.visible = on; } };
  }
  app.pipe.render(app.model.scene, camera, fade, overlay, lensNow(lens, state));
}

/** The units that are drawn see-through at time t of step i. */
function seeThrough(i, t) {
  const { a, b, k } = ghostAt(i, t);
  return [...new Set([...(k < 0.98 ? a.set : []), ...(k > 0.02 ? b.set : [])])];
}

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;                           // nothing plays while nobody sees it
  if (app.playing) {
    app.t = Math.min(1, Math.max(0, now - app.t0) * app.set.speed / (app.plan.steps[app.cur].timing.duration * 1000));
    if (app.t >= 1) { app.playing = false; rest(); }
    app.dirty = true;
  } else if (app.rest && now >= app.rest.until) afterRest(now);
  if (!app.dirty) return;
  app.dirty = false;
  update();
  if (EMBED && !app.playing) app.embed.drawn();
}

/**
 * A step has played: play it again or go on to the next one, when the reader wants that. After a pause: for "again" a short one,
 * for "next" as long as it takes to read the step.
 */
function rest() {
  const what = whatNext(), s = app.plan.steps[app.cur];
  setRest(null);
  showAuto();
  if (!what || app.held || CAPTURE) return;
  const words = Object.values(readingWords(s.src, turnHint(app.cur))).reduce((a, b) => a + b, app.news.words());
  setRest(what, what === 'again' ? 1500 : Math.max(3000, words / 3 * 1000));
}

/** What comes when the step on screen has played: 'again', 'next', or null. In the review a step never goes away by itself: somebody may be writing about it. */
function whatNext() {
  const what = app.set.end;
  if (what === 'again') return app.plan.steps[app.cur].entries.length && !STILL.matches ? what : null;
  return what === 'next' && !REVIEW && app.cur < app.plan.steps.length - 1 ? what : null;
}
const STILL = window.matchMedia('(prefers-reduced-motion: reduce)');

/** what: 'again', 'next', or null for nothing. "Next" shows how much of the pause is left. */
function setRest(what, ms = 0) {
  app.rest = what ? { what, ms, until: performance.now() + ms } : null;
  const b = $('#next');
  b.classList.remove('waits');
  if (what !== 'next' || !$('#settings').hidden) return;      // under the open settings it waits, see busy()
  b.style.setProperty('--wait', ms + 'ms');
  void b.offsetWidth;                                   // the line starts from nothing again
  b.classList.add('waits');
}

/** Is the reader doing something that a change of step would interrupt? */
function busy(now) {
  const open = (s) => !!$(s + ':not([hidden])'), on = document.activeElement;
  return document.hidden || app.pressed || app.fingers > 0 || app.asking || (app.menu && app.menu.open) || open('#photoView') || open('#qView') || (open('#drawer') && !beside()) || open('#chapterCard') || open('#news') || open('#partFrom') ||
    (app.share && app.share.isOpen) ||
    (app.rest.what === 'next' && (open('#settings') || open('#pickInfo.links'))) ||      // they cover the text of the step, or would be gone with it. "Again" goes on: that is how a speed or a colour is tried
    (on && on.matches('textarea, select, input:not([type="radio"], [type="checkbox"])')) || now - app.touched < (app.userCam || app.picked >= 0 ? 10000 : 3000);      // the name of a part that was tapped is read, too
}

function afterRest(now) {
  const { what } = app.rest;
  if (busy(now)) { app.rest.until = now + 1000; $('#next').classList.remove('waits'); return; }
  setRest(null);
  if (what === 'again') { playAgain(); showAuto(); return; }
  const inText = $('#panelScroll').contains(document.activeElement);
  nextStep();
  if (inText && document.activeElement === document.body) $('#title').focus({ preventScroll: true });      // what had the focus went away with its step
}

/**
 * The button over the picture, while steps play again or go on by themselves: "Pause" as long as anything moves or waits, "Go on" when
 * all stands still.
 */
function showAuto() {
  const b = $('#autoBtn');
  const auto = !!whatNext() || (app.set.end === 'next' && !REVIEW && (app.playing || app.stopped));      // the last step can be paused too, but nothing comes after it
  if (!auto) { putAway(b); return; }
  b.pauses = !(app.held && !app.playing);
  const text = b.pauses ? say('Pause') : say('Go on');
  b.hidden = false;
  if (b.textContent !== text) b.textContent = text;
}

/** A button goes away. When the keyboard was on it, it goes to one that stays, not to the top of the page. */
function putAway(b) {
  const had = document.activeElement === b;
  b.hidden = true;
  if (had) focusQuietly($('#replay'));
}

/** "Pause": the step stands still where it is. "Go on": it takes up again, or what comes next comes now. */
function pause(on) {
  app.held = on;
  if (on) {
    app.stopped = app.playing;
    if (app.playing) app.t = Math.max(app.t, 1e-6);      // not 0: that is a step that waits for its card (see held)
    app.playing = false;
    setRest(null);
  } else if (!takeUp() && !app.playing) {
    if (whatNext() === 'again') playAgain(); else nextStep();
  }
  showAuto();
}
/** A step that was stopped while it played goes on from there. -> was there one? */
function takeUp() {
  const was = app.stopped;
  app.stopped = false;
  if (was) playOn();
  return was;
}
const playOn = () => { app.t0 = performance.now() - app.t * app.plan.steps[app.cur].timing.duration * 1000 / app.set.speed; app.playing = true; app.dirty = true; };

function go(i, animate = true) {
  const n = app.plan.steps.length;
  i = Math.min(n - 1, Math.max(0, i));
  if (app.menu) app.menu.close();
  keepPale();
  if (!REVIEW && i !== app.cur) $('#panelScroll').scrollTop = 0;      // a reader starts at the title; a reviewer stays at the buttons
  showCard(false);                                    // a chapter's opening card never outlives a change of step
  app.card = null;
  const still = !animate || STILL.matches;
  app.from = viewOf(camera, controls ? controls.target : app.model.bounds.centre);   // glide from wherever the reader is looking
  app.glide = null;
  app.userCam = false;
  putAway($('#resetView'));
  app.cur = i;
  app.t = still ? 1 : 0;
  app.t0 = performance.now();
  app.playing = !still;
  app.stopped = false;
  if (SHOW_UI) { showStep(i); keepPlace(i); if (still) rest(); else setRest(null); showAuto(); }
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

/**
 * For the picture of the finished machine: the side the manual says it is seen from (cover.view of the steps file, CAD axes),
 * with the model's own up. Else null: the usual view.
 */
function finishedView() {
  const d = coverView(app.doc);
  return d ? { dir: new THREE.Vector3(d[0], d[1], d[2]).applyMatrix3(app.model.bounds.rot).normalize(), up: null } : null;
}

function thumbnail(key, unitIdx, size = 168, lines = 0, view = null) {
  if (!unitIdx.length) return '';                       // nothing to show (a chapter of actions only): no picture, not an empty one
  if (look.theme !== 'light') key += '|' + look.theme;
  if (view) key += '^' + [...view.dir.toArray(), ...(view.up ? view.up.toArray() : [])].map((x) => x.toFixed(4)).join(',');
  if (app.thumbs.has(key)) return app.thumbs.get(key);
  const { model, pipe } = app;
  const b = model.bounds;
  for (const u of model.units) u.node.visible = false;
  const pts = [];
  for (const ui of unitIdx) {
    const u = model.units[ui];
    u.node.visible = true;
    if (u.cable) { growCable(u, 1); drawCable(u, null); }
    u.node.matrix.copy(u.home); u.node.matrixWorldNeedsUpdate = true; u.atHome = true;
    for (const mesh of u.meshes) mesh.material.uniforms.uMix.value = 0;
    u.mix = 0;
    setPale(u, 0);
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
  // view (see chapterView): as the last step of the chapter that built it shows it; or (see finishedView) from the side the manual says
  const dir = view ? view.dir.clone() : new THREE.Vector3(1, 0.62, 0.9).normalize();
  if (!view && unitIdx.length === 1) dir.transformDirection(model.units[unitIdx[0]].node.matrixWorld);
  const v = fitView(pts, dir, FOV, 1, 0.84, view ? view.up : null);
  applyView(thumbCam, v, v.target, v.dist * 0.9);
  const url = pipe.thumbnail(model.scene, thumbCam, size, inkNumbers(lines ? look.cover : look.picture), lines);
  app.thumbs.set(key, url);
  app.dirty = true;                                     // the scene was borrowed: put the step back
  return url;
}

/** Put a picture of parts into an <img>. It is drawn again when the page turns dark or light (redrawPictures). */
function setPicture(img, draw) {
  const url = draw();
  img.redraw = draw;
  img.drawnIn = look.theme;
  if (url) img.src = url; else img.removeAttribute('src');
  return url;
}

/** The page has turned dark or light: the pictures that are seen are drawn at once, the others bit by bit, so that nothing stands still. */
function redrawPictures() {
  const began = performance.now(), old = () => [...document.images].filter((img) => img.redraw && img.drawnIn !== look.theme);
  for (const img of old()) {
    const r = img.getBoundingClientRect();
    if (r.width && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight) setPicture(img, img.redraw);
  }
  if (app.playing) app.t0 += performance.now() - began;
  clearTimeout(app.later);
  const some = () => {
    const t = performance.now(), list = old();
    while (list.length && performance.now() - t < 8) { const img = list.shift(); setPicture(img, img.redraw); }
    if (list.length) app.later = setTimeout(some, 25);
  };
  app.later = setTimeout(some, 50);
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
  box.replaceChildren(...(cond === null ? [] : [el('b', null, say('Optional')), document.createTextNode(cond)]));
}

/** Name and second line of a parts row: a part as the steps file shows it, a mounted sub-assembly by what its chapter built. */
function rowName(row) {
  if (!row.sub) { const given = shownAs(row.file, row.kind); return { name: given.name, kind: given.kind, line: row.kind === 'cable' ? given.name : row.file }; }
  return subAssembly(app.plan.chapters.get(row.chapter) || null, app.plan.chapterOrder.indexOf(row.chapter) + 1, row.units.length);
}

/** One row of a parts list: a part with its count, or a finished sub-assembly that is brought in as one piece. */
function partRow(row) {
  const li = el('li');
  const img = el('img');
  img.alt = '';
  img.width = 56; img.height = 56;
  setPicture(img, () => thumbnail(row.key, row.sub ? row.units : [row.units[0]], 168, 0, row.sub ? chapterView(row.chapter) : null));
  const shown = rowName(row);
  const nm = el('span', 'nm', shown.name);
  if (shown.kind) nm.append(el('span', 'kd', shown.kind));
  if (row.out) nm.append(el('span', 'out', say('taken out')));
  li.title = shown.line;
  if (row.sub) li.dataset.sub = '1';
  if (row.out) li.dataset.out = '1';
  li.append(img, el('span', 'qty', (row.sub ? 1 : row.units.length) + ' \u00d7'), nm);
  const from = CAPTURE || row.sub ? [] : sourcesOf(app.doc, row.file);
  if (from.length) li.append(app.sources.button(shown.name, from));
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
    kind: row.out ? [shown.kind, say('taken out')].filter(Boolean).join(', ') : shown.kind,      // the video's card says it too
    out: row.out === true,
    line: row.sub ? shown.line : shown.name,
    count: row.sub ? 1 : row.units.length,
    sub: !!row.sub,
    file: row.sub ? null : row.file,
    picture: thumbnail(size === 168 ? row.key : row.key + '@' + size, row.sub ? row.units : [row.units[0]], size, 0, row.sub ? chapterView(row.chapter) : null),
  };
}

/** The owner's own pictures of a step (photos, drawings), from the folder beside the steps file: [{ file, text, url }].
 * A name that leads out of that folder, to another place or another server, is no picture of the manual. */
function picturesOf(src) {
  return (Array.isArray(src.pictures) ? src.pictures : []).filter((p) => p && typeof p.file === 'string' && p.file.split('/').every((w) => w && w !== '.' && w !== '..'))
    .map((p) => ({ file: p.file, text: String(p.text || ''), url: new URL(p.file.split('/').map(encodeURIComponent).join('/'), STEPS_ABS).href }));
}

const larger = (p, k) => (p.text ? say('Show larger: {text}', { text: p.text }) : say('Show larger: picture {n}', { n: k + 1 }));
function photoItem(p, k) {
  const li = el('li');
  const b = el('button');
  b.type = 'button';
  b.setAttribute('aria-label', larger(p, k));
  const im = el('img');
  im.alt = p.text;
  im.addEventListener('error', () => { li.className = 'gone'; li.textContent = say('This picture is missing: {file}', { file: p.file }); });
  im.src = p.url;
  b.append(im);
  b.addEventListener('click', () => openPhoto(k, b));
  li.append(b);
  if (p.text) li.append(el('span', 'cap', p.text));
  return li;
}

// ------------------------------------------------------------------ the back button of a phone or a browser
// What lies over the page (a large picture, the contents, the settings, the questions, a card the reader opened) gets an entry of its own in the
// history when it opens. The back button then closes it, instead of leaving the manual; closing it on the page takes
// the entry away again. The address stays the one of the step that is shown (app.address): the entry below may still
// name the step that was shown when the thing opened, and arriving there must not turn the manual back to it.
const layers = [];                                   // what is open, in the order it was opened: { name, close }
const below = [];                                    // for each entry of ours: the address of the entry under it
const waiting = [];                                  // opened while a step back of ours is on its way, which would take a new entry with it: theirs is made when it has come
let unwinding = 0, owed = 0, stale = null;           // our own steps back that are on their way; entries to take away; the address such a step arrives at

function layerOpened(name, close) {
  if (CAPTURE || [...layers, ...waiting].some((l) => l.name === name)) return;
  if (unwinding) { waiting.push({ name, close }); return; }
  const url = location.href;
  try {
    if (!history.state) history.replaceState({ deep: 0 }, '');      // the entry under it is known again by this: one without any mark is a new address (wireLayers)
    history.pushState({ layer: name, deep: layers.length + 1 }, '');
  } catch { return; }                                // a page that may not write its history: the back button leaves, as before
  layers.push({ name, close });
  below.push(url);
}

function layerClosed(name) {
  const k = layers.findIndex((l) => l.name === name), w = waiting.findIndex((l) => l.name === name);
  if (w >= 0) { waiting.splice(w, 1); return; }
  if (k < 0) return;
  layers.splice(k, 1);
  if (!owed++) queueMicrotask(() => {                // two that close together go back in one step
    const n = owed;
    owed = 0;
    stale = below[below.length - n];
    below.length -= n;
    unwinding++;
    history.go(-n);
  });
}

/** The address of this page as it should be. */
function keepAddress() {
  if (!CAPTURE && app.address && location.href !== app.address) history.replaceState(history.state, '', app.address);
}

/** A change of the address that only comes from stepping back over an entry of ours -> true, and the address is put right. */
function ownStepBack(url) {
  const from = stale || (layers.length ? below[below.length - 1] : null);
  if (!from || url !== from || from === app.address) return false;
  keepAddress();
  return true;
}

function wireLayers() {
  app.address = location.href;
  // The page was loaded again while something lay over it, by the reader or by a phone that had put it away: now nothing does, and its
  // entries go. The back button would lead to them first, and to the step that was shown then
  const { deep } = history.state || {};
  if (deep) { unwinding++; history.go(-deep); }
  window.addEventListener('popstate', () => {
    if (unwinding) { unwinding--; stale = stale || location.href; }      // we closed it on the page
    else if (layers.length && history.state) { stale = below.pop(); layers.pop().close(); }      // the back button
    else if (layers.length) {                        // a step that was typed into the address while something lay over the page: all of it closes, and the address counts
      const to = location.href;
      below.length = 0;
      for (const l of layers.splice(0).reverse()) l.close();
      if (location.href !== to) history.replaceState(null, '', to);      // a cover that came back has its own address
      byAddress();
      return;
    } else {                                         // not ours: a step in the history, the address says where to. Entries from before and after a change of language differ in more than the step: of those the browser tells only here
      const { deep: left } = history.state || {};
      if (left || new URL(app.address).search !== location.search) byAddress();
      if (left) { unwinding++; history.go(-left); }      // back from such a typed step to what lay open then: it is closed, so on to the page that was under it
      return;
    }
    keepAddress();
    setTimeout(() => { stale = null; }, 300);        // the change of the address that belongs to it has come by then
    if (!unwinding) for (const l of waiting.splice(0)) layerOpened(l.name, l.close);
  });
}

/** A picture over the whole page. k: its number in the step that is shown; from: what gets the focus back. */
function openPhoto(k, from) {
  const list = picturesOf(app.plan.steps[app.cur].src);
  const p = list[(k + list.length) % list.length];
  if (!p) return;
  app.photo = { k: list.indexOf(p), from: from || (app.photo && app.photo.from) };
  $('#pvImg').src = p.url;
  $('#pvImg').alt = p.text || say('Picture {n}', { n: app.photo.k + 1 });
  $('#pvText').textContent = p.text;
  $('#pvPrev').hidden = $('#pvNext').hidden = list.length < 2;
  if (!$('#photoView').hidden) return;
  $('#photoView').hidden = false;
  layerOpened('photo', closePhoto);
  focusQuietly($('#pvClose'));
}

function closePhoto() {
  if ($('#photoView').hidden) return;
  $('#photoView').hidden = true;
  layerClosed('photo');
  const from = app.photo && app.photo.from;
  app.photo = null;
  if (from && from.isConnected) focusQuietly(from);
}

/** Is nothing to be seen in 3D in this step: work before the first part is put down? */
const emptyIn3D = (s) => !s.home.length && !s.own.length && !s.shown.length;
/** A step with nothing to show in 3D gets its first picture there, instead of an empty view -> the picture, or null. */
function stagePhoto(i, photos) {
  const box = $('#stagePhoto'), im = box.querySelector('img');
  const p = !emptyIn3D(app.plan.steps[i]) || !photos.length || app.gone.has(photos[0].url) ? null : photos[0];
  box.hidden = !p;
  if (!p) return null;
  if (im.src !== p.url) im.src = p.url;
  im.alt = p.text;
  box.querySelector('span').textContent = p.text;
  box.setAttribute('aria-label', larger(p, 0));
  return p;
}

const NOTE = { note: key('note'), info: key('info'), tip: key('tip'), warning: key('warning') }, noteName = (kind) => (Object.hasOwn(NOTE, kind) ? say(NOTE[kind]) : named(String(kind)));      // any other word is shown as it is written

/** What a serious doubt says (seriousFlags): the planner writes it, in English. */
const doubtText = (d) => { const t = named(d.text); return t.charAt(0).toUpperCase() + t.slice(1); };

function showStep(i) {
  const { plan } = app;
  const n = plan.steps.length;
  const src = plan.steps[i].src;
  const approved = src.status === 'approved';
  $('#chapName').textContent = chapterTitle(src.chapter);
  $('#counter').textContent = `${i + 1} / ${n}`;
  $('#progressFill').style.width = (100 * (i + 1) / n) + '%';
  $('#stepNoText').textContent = say('Step {n} of {all}', { n: i + 1, all: n });
  // a step nobody has checked says so, and carries the planner's serious doubts with it, also for a reader
  $('#stepMark').hidden = approved;
  const turn = turnHint(i);
  $('#turn').hidden = !turn;
  $('#turnText').textContent = turn;
  setOptional($('#stepOpt'), chapterOptional(src.chapter));   // a step of an optional chapter says so, with the condition
  $('#title').textContent = src.title || '';
  $('#text').textContent = src.text || '';
  $('#links').replaceChildren(...linksOf(src).map((x) => {
    const li = el('li'), a = el('a', null, x.text);
    a.href = x.url;
    a.title = x.address;
    a.target = '_blank';                               // the manual stays open at this step
    a.rel = 'noopener';
    li.append(a);
    return li;
  }));
  $('#doubts').replaceChildren(...(approved ? [] : seriousFlags(src)).map((d) => {
    const li = el('li');
    li.append(el('b', null, say('Open doubt: {what}', { what: d.label })), document.createTextNode(doubtText(d)));
    return li;
  }));

  const photos = picturesOf(src), big = stagePhoto(i, photos), key = JSON.stringify([src.id, photos, !!big]);
  if ($('#photos').dataset.of !== key) {               // an edit of the step does not load them again
    closePhoto();
    $('#photos').replaceChildren(...photos.map(photoItem).slice(big ? 1 : 0));
    $('#photos').dataset.of = key;
  }

  // parts that are put in only to be taken out again are set by their rule, not on the page: their rows open no menu
  $('#parts').replaceChildren(...partsList(plan, i).map((row) => (REVIEW && !row.out && !row.units.some((ui) => plan.goneAt[ui] >= 0) ? menuRow : partRow)(row)));

  const tools = $('#tools');
  tools.style.setProperty('--tool', JSON.stringify(say('Tool:') + ' '));      // style.css writes it in front of each
  tools.replaceChildren(...(src.tools || []).map((t) => el('span', null, toolName(t))));

  const notes = $('#notes');
  notes.replaceChildren();
  (src.notes || []).forEach((note, k) => {
    const li = el('li', note.kind === 'warning' ? 'warning' : 'note');
    li.append(el('b', null, noteName(note.kind || 'note')), document.createTextNode(note.text || ''));
    if (note.kind === 'warning' && app.lang.unchecked) original(li, note, ((app.written.steps[i].notes || [])[k] || {}).text);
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
  canvas.setAttribute('aria-label', say('3D view of step {n}: {title}', { n: i + 1, title: src.title || '' }));
  $('#live').textContent = heard(i);
  unpick();
  if (app.search) {                                  // not in a frame of another web page (embed.js)
    app.sources.close(false);
    app.search.mark(src.id);
    app.news.showNote(src.id);
    if (!REVIEW && !CAPTURE) app.tell.show();
  }
  showHint(i);
  moreBelow();
  if (!CAPTURE && src.id) {
    const hash = '#step=' + encodeURIComponent(src.id);
    if (location.hash !== hash) history.replaceState(history.state, '', hash);
    app.address = location.href;
  }
  if (REVIEW) showReview(i);
  if (app.share) app.share.step();
}

/** What a screen reader says of step i when it comes: also its warnings, which nobody may miss. The other notes wait in the text. */
function heard(i) {
  const src = app.plan.steps[i].src, warnings = (src.notes || []).filter((x) => x.kind === 'warning' && x.text).map((x) => say('Warning: {text}', { text: x.text }));
  return [say('Step {n} of {all}: {title}.', { n: i + 1, all: app.plan.steps.length, title: src.title || '' }), turnHint(i), src.text, ...warnings].filter(Boolean).join(' ');
}

/** Under a warning in a translation that nobody has checked: the warning as it was written. A wrong word in one can hurt somebody. */
function original(li, note, text) {
  if (!text || text === note.text) return;
  const b = el('button', 'orig', say('Original')), p = el('p', 'original', text);
  b.type = 'button';
  b.title = say('Show this warning as it was written');
  b.setAttribute('aria-expanded', 'false');
  p.lang = app.lang.own;
  p.hidden = true;
  b.addEventListener('click', () => { p.hidden = !p.hidden; b.setAttribute('aria-expanded', String(!p.hidden)); moreBelow(); });
  li.append(b, p);
}

/** What step i says about turning the assembly over, or '' (see turnOf). */
const turnHint = (i) => turnOf(app.plan, i, upOf(app.model.parts));

/** A click on a part: its name stands beside the place that was clicked, and the part is tinted until something else is done.
 * With links to where it comes from it is a card one can use: it waits until it is closed, and the back button closes it too. */
function pick(ui, x, y) {
  const u = app.model.units[ui], given = shownAs(u.file, u.kind), info = $('#pickInfo');
  const count = u.kind === 'fastener' || u.cable ? '' : placedIn(ui);
  const from = CAPTURE ? [] : sourcesOf(app.doc, u.file);
  info.replaceChildren(el('strong', null, given.name), ...[given.kind, count].filter(Boolean).map((t) => el('small', null, t)));
  info.classList.toggle('links', from.length > 0);
  if (from.length) { const ul = el('ul'); ul.append(...linkList(from)); info.append(el('small', 'from', say('Where to get it')), ul); }
  info.hidden = false;
  info.scrollTop = 0;
  clearTimeout(partLayer);
  if (from.length) layerOpened('part', unpick); else layerClosed('part');
  app.pickedAt = [x, y];
  placeInfo();
  app.picked = ui;
  app.dirty = true;
  if (!app.hinted) { app.hinted = true; remember('named', '1'); }
  $('#hint').hidden = true;
}

/** The card of a part stands beside the place that was clicked, and whole in the picture: also when a phone is turned while it is open. */
function placeInfo() {
  const info = $('#pickInfo'), [x, y] = app.pickedAt, W = stage.clientWidth, H = stage.clientHeight, w = info.offsetWidth, h = info.offsetHeight;
  info.style.left = Math.max(8, Math.min(x + 14, W - w - 8)) + 'px';
  info.style.top = Math.max(8, Math.min(y - h - 14 >= 8 ? y - h - 14 : y + 18, H - h - 8)) + 'px';
}

let partLayer = 0;               // a tap on another part closes the card and opens the next one: both have the same entry in the history
function unpick() {
  $('#pickInfo').hidden = true;
  clearTimeout(partLayer);
  partLayer = setTimeout(() => layerClosed('part'), 600);
  if (app.picked >= 0) { app.picked = -1; app.dirty = true; }
}

/** For a part that is there since another step than the one on screen. */
function placedIn(ui) {
  const at = app.plan.firstStep[ui];
  return at < 0 || at === app.cur ? '' : say('goes on in step {n}', { n: at + 1 });
}

/** The first steps tell a reader that the parts have names, until one was clicked. */
const HINT_STEPS = 3;
const sayHint = () => { $('#hint').textContent = TOUCH ? say('Tap a part to see its name') : say('Click a part to see its name'); };
function showHint(i) {
  if (CAPTURE || REVIEW) return;
  if (app.hinted === undefined) { app.hinted = remember('named') === '1'; app.hintFor = new Set(); }
  const s = app.plan.steps[i];
  if (!app.hinted && s.home.length + s.own.length) app.hintFor.add(i);
  $('#hint').hidden = app.hinted || !(s.home.length + s.own.length) || app.hintFor.size > HINT_STEPS;
}

/** The line for the whole manual. Shown while any step is still only proposed. */
function manualLine(ms) {
  const hand = REVIEW ? app.doc.steps.filter((s) => s.pinned === true && s.status !== 'approved').length : 0, v = { n: ms.proposed, all: ms.total, approved: ms.approved, doubts: ms.doubts };
  return (ms.doubts ? say('{n} of {all} steps proposed, {approved} approved, {doubts} with open doubts', v) : say('{n} of {all} steps proposed, {approved} approved, none with open doubts', v)) + (hand ? `, ${hand} changed by you` : '');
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
  const short = { n: ms.proposed, approved: ms.approved, doubts: ms.doubts };
  line.replaceChildren(el('b', null, say('Proposal')), el('span', 'long', manualLine(ms)), el('span', 'short', ms.doubts ? say('{n} proposed, {approved} approved, {doubts} open doubts', short) : say('{n} proposed, {approved} approved, no open doubts', short)));
  if (ms.proposed > 0) toc.append(el('p', 'tocState', say('Proposal, not checked yet: {state}.', { state: manualLine(ms) })));
  if (CARDS && manualTitle()) {
    const b = el('button', 'tocNeed', say('All parts and tools'));
    b.type = 'button';
    b.addEventListener('click', () => { leaveDrawer(); showCover(false); });
    toc.append(b);
  }
  if (REVIEW) { toc.classList.add('edit'); toc.append(el('p', 'tocHint', 'Drag a step or a chapter to another place.')); }
  let ol = null, last = null;
  app.plan.steps.forEach((s, i) => {
    if (s.src.chapter !== last) {
      last = s.src.chapter;
      const chapter = last;
      const h = el('h3');
      const hb = el('button', null, chapterTitle(chapter));
      hb.type = 'button';
      hb.title = say('What this chapter needs');
      hb.addEventListener('click', () => {
        const up = !!app.card && app.card.auto && app.card.chapter === chapter;      // its card is up already, the step waits behind it
        leaveDrawer();
        if (!up) showChapterCard(chapter);
      });
      const cond = chapterOptional(chapter);
      if (cond !== null) { hb.append(el('span', 'opt', say('optional'))); h.dataset.optional = '1'; }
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
    if (approved) { if (REVIEW || ms.proposed > 0) b.append(el('span', 'st ok', say('approved'))); }
    else if (seriousFlags(s.src).length) b.append(el('span', 'st doubt', say('open doubt')));
    else if (s.src.pinned === true && REVIEW) { const n = new Set((s.src.flags || []).filter((f) => f !== NOT_MEASURED)).size; b.append(el('span', 'st hand', 'changed by you' + (n ? `, ${n} flag${n === 1 ? '' : 's'}` : ''))); }
    else if (REVIEW && flags) b.append(el('span', 'st fl', flags + (flags === 1 ? ' flag' : ' flags')));
    else if (!REVIEW) b.append(el('span', 'st prop', say('proposed')));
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
  for (const s of ['#bar', '#manualState', '#stage', '#panel']) $(s).inert = on && !beside();      // Tab stays out of what lies under the grey
  $('#menuBtn').setAttribute('aria-expanded', String(on));
  if (on && !beside()) layerOpened('contents', () => openDrawer(false)); else if (!on) layerClosed('contents');
  if (REVIEW) remember('contents', on && beside() ? 'open' : null);
  if (!on) app.search.clear();                           // next time the contents are there again
  if (on) {
    const cur = $('#toc ol button[aria-current="step"]');
    if (cur) { cur.scrollIntoView({ block: 'center' }); if (focus) cur.focus(); }
  } else if (focus) focusQuietly($('#menuBtn'));
}

/** A step or a chapter was chosen in the contents: they close, unless they stand beside the picture. */
function leaveDrawer() { if (!beside()) { openDrawer(false); showPanel(); } }      // the step that was asked for is seen, not the settings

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
/** Put the card over the 3D view, from its top, or take it away. Under it nothing can be reached with Tab. */
function showCard(on) {
  const card = $('#chapterCard'), closes = !on && !card.hidden, had = closes && card.contains(document.activeElement), help = !!app.card && !!app.card.help;
  card.hidden = !on;
  if (on && app.card && !app.card.auto) layerOpened('card', () => closeChapterCard(false)); else if (!on) layerClosed('card');      // a card the reader opened: the back button closes it, as Escape does
  for (const s of ['#gl', '#pickInfo', '#stageLeft', '#stageBtns']) $(s).inert = on;
  if (app.sources) app.sources.close(false);           // not in a frame of another web page
  if (on) showPlace(-1); else $('#ccPic').redraw = null;      // an edit may change what the chapter built: drawn again when the card is opened
  if (on) $('#ccBox').scrollTop = $('#ccCols').scrollTop = 0;      // only what is shown can be scrolled
  cardMore();
  if (on || closes) $('#live').textContent = on ? '' : heard(app.cur);      // a screen reader says what is new in this line: of the step behind a card that is when the card goes
  if (had) { if (help) focusQuietly($('#helpBtn')); else $('#title').focus({ preventScroll: true }); }      // its button had the keyboard, and would leave it to the top of the page
}

const manySteps = (n) => many(n, '{n} step', '{n} steps');
function showChapterCard(chapterId, auto = false) {      // auto: the page shows it before the chapter's first step; otherwise the reader asked for it
  const need = chapterNeeds(app.plan, chapterId);
  if (need.first < 0) return;
  const chapters = [...new Set(app.plan.steps.map((s) => s.src.chapter))];
  const cond = chapterOptional(chapterId);
  $('#ccKicker').textContent = [say('Chapter {n} of {all}', { n: chapters.indexOf(chapterId) + 1, all: chapters.length }), manySteps(need.steps), ...(cond !== null ? [say('optional')] : [])].join(' \u00b7 ');
  $('#ccBox').classList.remove('cover', 'help');
  $('#ccLogo').hidden = true;
  cardHelp(false);
  $('#ccGo').textContent = say('Start this chapter');
  $('#ccTitle').textContent = chapterTitle(chapterId);
  setOptional($('#ccOptional'), cond);
  // the finished chapter: what is on the bench or on the machine after its last step
  const end = app.plan.steps[need.last];
  $('#ccPic').hidden = !setPicture($('#ccPic'), () => thumbnail('chapter:' + chapterId, [...end.home, ...end.own.filter((ui) => !end.taken.includes(ui))], 420, 2.2, chapterView(chapterId)));
  $('#ccPic').alt = say('The finished chapter "{title}"', { title: chapterTitle(chapterId) });
  cardNeeds(need);
  app.card = { chapter: chapterId, first: need.first, under: coverUnder(), auto };
  showCard(true);
  focusQuietly($('#ccGo'));
}

/** The opening cover, when it is up now: another card that lies on it gives way to it again. */
const coverUnder = () => { const c = app.card; return !c ? null : c.cover && c.auto ? c : c.under || null; };

/**
 * The languages of the manual on the cover and in the help, when it has more than one: a button for each, and above them, in that language,
 * that there is one the reader's browser asks for. A translation that nobody has checked says so, with the way to the original.
 */
function showLanguages(on) {
  const { all, own, now, offer, unchecked } = app.lang, some = on && all.length > 1, text = $('#ccLangSay'), check = $('#ccCheck');
  $('#ccLang').hidden = !some;
  check.hidden = !(some && unchecked);
  if (!some) return;
  text.textContent = app.lang.failed ? notLoaded() : offer ? app.lang.sayIn(offer, () => say('This manual is also available in {language}.', { language: nameOf(offer.code) })) : '';
  text.lang = offer && !app.lang.failed ? offer.code : now.code;
  const button = (code, cls, word) => { const b = el('button', cls, word); b.type = 'button'; b.addEventListener('click', () => changeLanguage(code)); return b; };
  $('#ccLangs').replaceChildren(...all.map((code) => {
    const b = button(code, '', nameOf(code));
    b.lang = b.dataset.lang = code;
    b.setAttribute('aria-pressed', String(code === now.code));
    return b;
  }));
  if (unchecked) check.replaceChildren(document.createTextNode(say('Nobody has checked this translation yet, and a computer may have made it. If something looks wrong, the original in {language} counts.', { language: nameHere(own) }) + ' '), button(own, 'link', say('Read the original')));
}
const notLoaded = () => say('The texts in {language} could not be loaded.', { language: nameHere(app.lang.failed) });

/** The links of the project and how the manual is used: on the cover, and on the card behind the button "?". */
const TOUCH = window.matchMedia('(pointer: coarse)').matches;
function cardHelp(on) {
  const cover = (app.doc && app.doc.cover) || {}, links = on ? linksOf(cover) : [], note = on ? coverNote(app.doc) : '';
  $('#ccNote').hidden = !note;                           // the manual's own notice, for example that it is a first version: above everything else of the card
  $('#ccNote').textContent = note;
  $('#ccLinksBox').hidden = !links.length;
  $('#ccLinks').replaceChildren(...links.map((x) => {
    const li = el('li'), a = el('a', null, x.text);
    a.href = x.url; a.title = x.address; a.target = '_blank'; a.rel = 'noopener';
    li.append(a);
    return li;
  }));
  $('#ccTipsBox').hidden = !on;
  app.news.showLine(on);
  showLanguages(on);
  if (!on) return;
  const own = (Array.isArray(cover.tips) ? cover.tips : []).filter((t) => typeof t === 'string' && t.trim());
  const colour = el('li', 'colour', newPartsTip());      // it changes with the settings (applySettings)
  $('#ccTips').replaceChildren(...[
    TOUCH ? say('Tap any part in the 3D picture to see its name and the step it goes on in.') : say('Click any part in the 3D picture to see its name and the step it goes on in.'),
    TOUCH ? say('Turn the picture with one finger; zoom and move it with two.') : say('Drag to turn the picture, scroll to zoom, drag with the right button to move it.'),
    colour,
    ...own,
    ...(!app.doc.steps.some((s) => (s.pictures || []).length) ? [] : [TOUCH ? say('Tap a photo to make it larger.') : say('Click a photo to make it larger.')]),
    TOUCH ? say('Replay plays the step again. The button at the top left opens the contents, where you can also search.') : say('Arrow keys: next step and back. Space: play the step again. M: contents. S: settings. Slash (/): search the steps.'),
    whyNotAwake() ? say('The wheel at the top right has the settings: dark page, colours, text size, speed.') : say('The wheel at the top right has the settings: dark page, colours, text size, speed, and a screen that stays on.'),
    say('Every step has its own address: copy it to come back to the step, or to ask somebody about it.'),
  ].map((t) => (t === colour ? t : el('li', null, t))));
}

// ------------------------------------------------------------------ the text goes on below what is seen
/** A small button at the lower edge of the text says that it goes on, and that a warning waits there. On a reader's page only. */
function moreBelow() {
  const p = $('#panelScroll'), m = $('#more');
  const on = !REVIEW && !CAPTURE && p.clientHeight > 0 && p.scrollHeight - p.clientHeight - p.scrollTop > 24;
  let warn = null;
  if (on) {
    const edge = p.getBoundingClientRect().bottom;
    warn = [...p.querySelectorAll('#notes li.warning')].find((w) => w.getBoundingClientRect().top > edge - 24) || null;
  }
  m.warn = warn;
  m.hidden = !on;
  m.classList.toggle('warn', !!warn);
  const text = warn ? say('Warning below') : say('More'), span = m.querySelector('span');
  if (span.textContent !== text) span.textContent = text;
}

function wireMore() {
  const p = $('#panelScroll');
  p.addEventListener('scroll', moreBelow, { passive: true });
  $('#moreBtn').addEventListener('click', () => {
    const w = $('#more').warn;      // to the warning, or on by most of what is seen
    const top = w ? p.scrollTop + w.getBoundingClientRect().top - p.getBoundingClientRect().top - 8 : p.scrollTop + p.clientHeight * 0.8;
    p.scrollTo({ top, behavior: STILL.matches ? 'auto' : 'smooth' });
  });
  if (typeof ResizeObserver === 'function') {       // pictures arrive, the window turns, the text gets larger
    const seen = new ResizeObserver(() => moreBelow());
    for (const e of [p, ...p.children]) seen.observe(e);
  }
  window.addEventListener('resize', moreBelow);
  moreBelow();
  const box = $('#ccBox');                           // a card whose list goes on under its button shows it
  box.addEventListener('scroll', cardMore, { passive: true });
  if (typeof ResizeObserver === 'function') { const seen = new ResizeObserver(() => cardMore()); seen.observe(box); seen.observe($('#ccCols')); }
}

function cardMore() {
  const box = $('#ccBox');
  box.classList.toggle('more', box.scrollHeight - box.clientHeight - box.scrollTop > 8);
}

const NEW_PARTS = {
  Red: key('Red parts are new in this step.'), Orange: key('Orange parts are new in this step.'), Yellow: key('Yellow parts are new in this step.'), Green: key('Green parts are new in this step.'), Teal: key('Teal parts are new in this step.'),
  Blue: key('Blue parts are new in this step.'), Purple: key('Purple parts are new in this step.'), Pink: key('Pink parts are new in this step.'), '': key('Coloured parts are new in this step.'),
};
const newPartsTip = () => say(NEW_PARTS[colourWord(app.set.parts)]);

/** The tips and the links once more, from any step. */
function showHelp() { if ($('#chapterCard').hidden) helpCard(); }
function helpCard() {
  $('#ccBox').classList.remove('cover');
  $('#ccBox').classList.add('help');
  $('#ccLogo').hidden = $('#ccPic').hidden = true;
  $('#ccKicker').textContent = manualTitle() || say('Assembly manual');
  $('#ccTitle').textContent = say('How to use this manual');
  setOptional($('#ccOptional'), null);
  cardNeeds({ rows: [], tools: [] });
  cardHelp(true);
  $('#ccCols').hidden = false;
  $('#ccGo').textContent = say('Back to the steps');
  app.card = { cover: true, help: true, chapter: '', first: app.cur, auto: false };
  showCard(true);
  focusQuietly($('#ccGo'));
}

/** The parts and tools on a card. */
function cardNeeds(need) {
  $('#ccPartsBox').hidden = need.rows.length === 0;     // a chapter of actions only (calibrate, check) needs no parts
  $('#ccCols').hidden = need.rows.length === 0 && need.tools.length === 0;
  $('#ccParts').replaceChildren(...need.rows.map(partRow));
  $('#ccHave').hidden = true;
  $('#ccToolsBox').hidden = need.tools.length === 0;
  $('#ccTools').replaceChildren(...need.tools.map((t) => el('span', null, toolName(t))));
}

/** The name of the manual, when its steps file has one ("title"). A manual with a name opens with a cover. */
const titleIn = (doc) => (doc && typeof doc.title === 'string' ? doc.title.trim() : '');
const manualTitle = () => titleIn(app.doc);

/** The logo of the manual on its cover. "dark": a second file for a dark page; without one the logo stands on a light plate there. */
function showLogo() {
  const given = app.doc.logo || {}, img = $('#ccLogo');
  const dark = look.theme === 'dark' && given.dark ? picturesOf({ pictures: [{ file: given.dark, text: given.text }] })[0] : null;
  const logo = dark || picturesOf({ pictures: [given] })[0];
  img.hidden = !logo;
  img.classList.toggle('dark', !!dark);
  if (logo) { img.alt = logo.text; img.src = logo.url; }
}

/** The cover: what is built, and every part and tool it takes. auto: the manual was opened just now, its big button leads to the first chapter,
 * or to the step where this reader stopped; the other way is offered beside it. house: they asked for the beginning. */
function showCover(auto, house = false) {
  const need = chapterNeeds(app.plan);
  const chapters = new Set(app.plan.steps.map((s) => s.src.chapter)).size;
  need.rows = [...need.rows.filter((r) => !HARDWARE.has(r.kind)), ...need.rows.filter((r) => HARDWARE.has(r.kind))];      // screws and inserts last
  $('#ccBox').classList.remove('help');
  $('#ccBox').classList.add('cover');
  showLogo();
  $('#ccKicker').textContent = [say('Assembly manual'), manySteps(need.steps), many(chapters, '{n} chapter', '{n} chapters')].join(' \u00b7 ');
  $('#ccTitle').textContent = manualTitle();
  setOptional($('#ccOptional'), null);
  const all = app.model.units.filter((u) => app.plan.firstStep[u.index] >= 0 && !app.plan.replaced.has(u.index)).map((u) => u.index);
  $('#ccPic').hidden = !setPicture($('#ccPic'), () => thumbnail('cover', all, 760, 2.2, finishedView()));
  $('#ccPic').alt = say('{title}, finished', { title: manualTitle() });
  cardNeeds(need);
  cardHelp(true);
  $('#ccCols').hidden = false;
  need.rows.forEach((r, k) => {                         // the parts of an optional chapter are not for everybody: say so, as the PDF does
    const n = r.units.filter((ui) => chapterOptional(app.plan.steps[app.plan.firstStep[ui]].src.chapter) !== null).length;
    if (!n) return;
    const nm = $('#ccParts').children[k].querySelector('.nm'), kd = nm.querySelector('.kd'), text = n === r.units.length ? say('optional') : say('{n} of them optional', { n });
    if (kd) kd.append(' \u00b7 ' + text); else nm.append(el('span', 'kd', text));
  });
  if (CARDS) tickList(need.rows);
  const on = auto ? placeOf() : -1;                      // where this reader stopped: that is what they come back for
  const to = on > 0 && !house ? on : 0, under = auto ? null : coverUnder();
  $('#ccGo').textContent = to > 0 ? say('Go on at step {n}', { n: to + 1 }) : auto ? say('Start') : under ? say('Back') : say('Back to the steps');
  if (auto) {                                            // the step the big button leads to waits behind it, as behind the card of a chapter: "Next" and "Replay" beside it mean that step
    if (app.cur !== to) { app.cur = to; app.from = stepView(to); showStep(to); }
    app.playing = false; app.t = 0; app.dirty = true;
    setRest(null);
  }
  app.card = { cover: true, chapter: '', first: to, auto, on: to, house, under };
  if (auto) { history.replaceState(history.state, '', location.href.split('#')[0]); app.address = location.href; }      // the address of the cover names no step: it opens with the cover again
  showCard(true);
  showPlace(on, house);
  focusQuietly($('#ccGo'));
}

/** The step waits at its start for the opening card of its chapter: another card may lie on that one, opened from the contents. */
const held = () => CARDS && !app.playing && app.t === 0;

function closeChapterCard(start) {
  if ($('#chapterCard').hidden) return;
  showCard(false);
  const c = app.card;
  app.card = null;
  if (start && c && c.cover && c.auto) goOn(c.on);
  else if (start && c && !c.cover) go(c.first);
  else if (held()) { if (c && c.under) showCover(true, c.under.house); else holdForCard(app.plan.steps[app.cur].src.chapter); }      // opened from the contents it only closes, and the card it lay on comes back
  else if (app.stopped && !app.held) takeUp();           // paused, and under the card the reader chose that nothing is paused any more
}

/** From the cover to step i. The first step of a chapter waits for the card of the chapter, as always. */
function goOn(i) {
  const S = app.plan.steps, { chapter } = S[i].src;
  go(i);
  if (CARDS && (i === 0 || S[i - 1].src.chapter !== chapter)) holdForCard(chapter);
}

/** Leave the reader's own orbit and glide back to the step's view. */
function resetView() {
  if (!app.userCam) return;
  app.glide = { from: viewOf(camera, controls.target), t0: performance.now() };
  app.userCam = false;
  putAway($('#resetView'));
  app.dirty = true;
}
function idFromHash() {
  const m = /(?:^#|&)step=([^&]+)/.exec(location.hash);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }      // keep as written
}
function stepFromHash() {
  const id = idFromHash();
  return id === null ? -1 : app.plan.steps.findIndex((s) => s.src.id === id);
}

/** The address has changed: to its step, and to the cover when it names none. One from before a change of language names the language of before, and is put right. */
function byAddress() {
  const i = stepFromHash();
  if (i >= 0 && (i !== app.cur || app.card)) go(i);
  else if (!location.hash && CARDS && !app.card) { go(0); opening(); }
  languageInAddress();
}

/** Next step. A reader who enters a new chapter this way first gets its opening card. */
function nextStep() {
  if (app.card && (app.card.auto || held())) { closeChapterCard(!!app.card.auto); return; }      // "Next" on an opening card starts its chapter
  const i = app.cur + 1;
  if (i >= app.plan.steps.length) return;
  const chapter = app.plan.steps[i].src.chapter;
  if (!CARDS || chapter === app.plan.steps[app.cur].src.chapter) { go(i); return; }
  go(i);
  holdForCard(chapter);
}

/** What a reader sees first: the cover, or the card of the first chapter when the manual has no name. */
function opening(house = false) {
  if (manualTitle()) showCover(true, house); else holdForCard(app.plan.steps[0].src.chapter);
}

/** The step waits at its start behind the opening card of its chapter. */
function holdForCard(chapter) {
  app.playing = false;
  app.t = 0;
  app.dirty = true;
  showChapterCard(chapter, true);
  if (app.card) app.card.auto = true;
  setRest(null);                                         // also when the steps go on by themselves: this is where the parts are fetched
}

function sayFullscreen() {
  const fs = $('#fsBtn'), on = !!document.fullscreenElement;
  fs.setAttribute('aria-pressed', String(on));
  fs.setAttribute('aria-label', on ? say('Leave full screen') : say('Full screen'));
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => { /* refused by the browser: nothing to do */ });
}

/** The step on screen, for somebody who tells of a problem with it: as its author wrote it, and in which language it is read. */
const stepNow = () => { const src = app.written.steps[app.cur]; return { doc: app.doc, id: src.id || '', n: app.cur + 1, of: app.plan.steps.length, title: src.title || '', manual: titleIn(app.written), page: location.href, lang: app.lang.code }; };

/** What a step shows, for the search (makeIndex). */
const saidBy = ({ src }, i) => ({
  id: src.id, title: src.title || src.id || '', chapter: chapterTitle(src.chapter), text: src.text || '',
  parts: partsList(app.plan, i).map(rowName), tools: (src.tools || []).map(toolName), notes: (src.notes || []).filter((n) => n && n.text),
});

/** Search, what changed, where parts come from, and telling of a problem: see search.js, news.js, sources.js and tell.js. */
function wireReader() {
  for (const text of [...aboutProblems(app.written, app.model.units.map((u) => u.file)), ...languageProblems(app.written)]) console.warn('steps file: ' + text);
  const layer = (name) => ({ opened: (close) => layerOpened(name, close), closed: () => layerClosed(name) });
  app.sources = new SourceCard($('#partFrom'), layer('from'));
  app.tell = new Tell($('#stepTell'), stepNow, (run) => app.lang.asWritten(run));
  app.news = new News({
    ...layer('news'),
    doc: () => app.doc,
    written: () => (REVIEW ? app.doc : app.written),     // the review changes the manual, and has no translation
    where: () => (CARDS && manualTitle() ? where() : ''),
    wasHere: () => place.read(where()) !== null,
    step: (id) => { const i = app.plan.steps.findIndex((s) => s.src.id === id); return { n: i + 1, title: app.plan.steps[i].src.title || '' }; },
    go: (id) => { showPanel(); go(app.plan.steps.findIndex((s) => s.src.id === id)); $('#title').focus({ preventScroll: true }); },
  });
  app.search = new Search({
    of: () => app.doc,
    steps: () => app.plan.steps.map(saidBy),
    now: () => app.plan.steps[app.cur].src.id,
    go: (i) => { leaveDrawer(); go(i); },
    leave: () => { if (beside()) $('#findText').blur(); else openDrawer(false); },
  });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (!$('#pickInfo').hidden) placeInfo(); }).observe(stage);
  window.addEventListener('pointerdown', () => { app.sameTap = false; }, true);
  $('#pickInfo').addEventListener('click', (e) => { if (app.sameTap && e.detail) e.preventDefault(); }, true);      // a finger that is lifted also clicks what has come up under it
}

function wireUi() {
  wireReader();
  $('#prev').addEventListener('click', () => go(app.cur - 1));
  $('#next').addEventListener('click', nextStep);
  $('#replay').addEventListener('click', () => { if (app.card && app.card.auto) closeChapterCard(true); else go(app.cur); });
  $('#menuBtn').addEventListener('click', () => openDrawer($('#drawer').hidden));
  $('#drawerClose').addEventListener('click', () => openDrawer(false));
  $('#scrim').addEventListener('click', () => openDrawer(false));
  $('#resetView').addEventListener('click', resetView);
  $('#manualState').addEventListener('click', () => openDrawer(true));
  $('#helpBtn').addEventListener('click', showHelp);
  $('#setBtn').addEventListener('click', () => openSettings($('#settings').hidden));
  $('#autoBtn').addEventListener('click', () => pause($('#autoBtn').pauses));
  sayHint();
  $('#homeBtn').addEventListener('click', () => { go(0); if (CARDS) opening(true); });
  $('#ccGo').addEventListener('click', () => { if (app.card && !app.card.help) showPanel(); closeChapterCard(true); });
  $('#pvClose').addEventListener('click', closePhoto);
  $('#stagePhoto').addEventListener('click', (e) => openPhoto(0, e.currentTarget));
  $('#stagePhoto img').addEventListener('error', (e) => {        // missing: the panel says so, and the view is the empty one
    if ($('#stagePhoto').hidden) return;
    app.gone.add(e.currentTarget.src);
    showStep(app.cur);
  });
  $('#pvPrev').addEventListener('click', () => openPhoto(app.photo.k - 1));
  $('#pvNext').addEventListener('click', () => openPhoto(app.photo.k + 1));
  $('#photoView').addEventListener('click', (e) => { if (!e.target.closest('button, img')) closePhoto(); });
  let swipe = null;                                    // a swipe turns the pictures of the step, as the arrows do
  $('#photoView').addEventListener('touchstart', (e) => { swipe = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
  $('#photoView').addEventListener('touchend', (e) => {
    if (!swipe || !app.photo || $('#pvNext').hidden) { swipe = null; return; }
    const dx = e.changedTouches[0].clientX - swipe[0], dy = e.changedTouches[0].clientY - swipe[1];
    swipe = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) openPhoto(app.photo.k + (dx < 0 ? 1 : -1));
  }, { passive: true });
  $('#chapterCard').addEventListener('click', (e) => { if (e.target === e.currentTarget && app.card) closeChapterCard(!!app.card.auto); });
  const fs = $('#fsBtn');
  if (document.fullscreenEnabled) {
    fs.hidden = false;
    fs.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', sayFullscreen);
  }
  window.addEventListener('hashchange', (e) => {
    if (ownStepBack(e.newURL)) return;                 // the entry under something that was open names an older step: the manual stays where it is
    byAddress();
  });
  wireLayers();
  wireMore();
  window.addEventListener('keydown', (e) => {
    if (!$('#photoView').hidden) {                       // a picture covers the page: Escape closes it, the arrows show the others of the step
      const turn = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key];
      if (e.key === 'Escape') closePhoto();
      else if (turn) openPhoto(app.photo.k + turn);
      else if (e.key === 'Tab') {                        // the focus stays on its buttons
        const bs = [...document.querySelectorAll('#photoView button:not([hidden])')];
        bs[(bs.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1) + bs.length) % bs.length].focus();
      } else return;
      e.preventDefault();
      return;
    }
    if (app.news.open) { app.news.key(e); return; }       // the list of changes lies over everything
    if (app.sources.open && app.sources.key(e)) return;
    if (app.menu && app.menu.open && e.key === 'Escape') { app.menu.close(); e.preventDefault(); return; }
    if (!$('#qView').hidden) {                           // the Questions view covers the steps: only Escape, and Ctrl+S, mean something
      if (e.key === 'Escape') { closeQ(); e.preventDefault(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
      return;
    }
    const field = e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
    if (field && !(['radio', 'checkbox'].includes(field.type) && e.key.length === 1 && e.key !== ' ') && !(field.type === 'checkbox' && e.key === 'Escape')) return;      // a tick box and a choice take no letters: those mean what they always mean
    if (e.target.closest && e.target.closest('#settings') && ['PageDown', 'PageUp', 'Home', 'End', ' '].includes(e.key)) return;      // they scroll the settings
    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (REVIEW && key === 's') { e.preventDefault(); save(); }
      else if (REVIEW && key === 'z' && !e.altKey) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (REVIEW && key === 'y') { e.preventDefault(); redo(); }
      return;
    }
    if (e.altKey) return;
    if (e.key === 'Escape' && !$('#drawer').hidden && !beside()) { openDrawer(false); e.preventDefault(); return; }      // the contents lie over everything, a card too
    if (e.key === 'Escape' && !$('#settings').hidden) { openSettings(false); e.preventDefault(); return; }
    if ((e.key === 's' || e.key === 'S') && ($('#drawer').hidden || beside())) { openSettings($('#settings').hidden); e.preventDefault(); return; }
    if (e.key === '/') { if ($('#drawer').hidden) openDrawer(true, false); app.search.start(); e.preventDefault(); return; }
    const onButton = ['BUTTON', 'A'].includes(e.target.tagName);
    if (!$('#chapterCard').hidden) {                     // the opening card of a chapter: Enter, Space, Escape or Next start the chapter
      if (e.key === 'Escape') { closeChapterCard(!!app.card.auto); e.preventDefault(); }       // a card opened from the contents just closes
      else if (e.key === 'ArrowRight' || e.key === 'PageDown' || (!onButton && (e.key === 'Enter' || e.key === ' '))) { closeChapterCard(true); e.preventDefault(); }
      else if ((e.key === 'ArrowLeft' || e.key === 'PageUp') && app.card.cover) { if (!app.card.auto) closeChapterCard(false); e.preventDefault(); }      // nothing comes before the cover
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { go(Math.max(0, app.card.first - 1)); e.preventDefault(); }
      return;
    }
    if (e.key === 'Escape' && $('#pickInfo.links:not([hidden])')) { const inside = $('#pickInfo').contains(document.activeElement); unpick(); if (inside) canvas.focus({ preventScroll: true }); e.preventDefault(); return; }
    switch (e.key) {
      case 'ArrowRight': case 'PageDown': nextStep(); break;
      case 'ArrowLeft': case 'PageUp': go(app.cur - 1); break;
      case 'Home': go(0); break;
      case 'End': go(app.plan.steps.length - 1); break;
      case ' ': if (onButton) return; go(app.cur); break;
      case 'r': case 'R': go(app.cur); break;
      case '?': case 'h': case 'H': showHelp(); break;
      case 'm': case 'M': openDrawer($('#drawer').hidden); break;
      case 'f': case 'F': if (document.fullscreenEnabled) toggleFullscreen(); break;
      case '0': resetView(); break;
      default: return;
    }
    e.preventDefault();
  });

  // a tap on a part (not a drag) names it
  let down = null;
  canvas.addEventListener('pointerdown', (e) => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    down = { x: e.clientX, y: e.clientY, t: performance.now(), ui: app.pipe.inLens(x, y) ? app.pipe.pick(x, y) : null };      // in the lens the part counts that was there when the finger came down: if it slips a little, the lens is gone
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || performance.now() - down.t > 500) return;
    const r = canvas.getBoundingClientRect();
    if (app.dirty) { app.dirty = false; update(); }
    const ui = down.ui ?? app.pipe.pick(e.clientX - r.left, e.clientY - r.top);
    if (ui < 0 || !app.model.units[ui]) { unpick(); return; }
    if (app.menu && !app.model.units[ui].cable) { app.menu.about({ unit: ui, at: { x: e.clientX, y: e.clientY } }); return; }
    app.sameTap = true;
    pick(ui, e.clientX - r.left, e.clientY - r.top);
  });
  if (CARDS) {
    app.share = new Share($('#stepShare'), {
      doc: () => app.doc, opened: (close) => layerOpened('share', close), closed: () => layerClosed('share'),
      step: () => { const { id, title } = here(), name = manualTitle(), n = app.cur + 1; return { id, name: name ? say('{manual}, step {n}: {title}', { manual: name, n, title: title || '' }) : say('Step {n}: {title}', { n, title: title || '' }) }; },
      lang: () => app.lang.code,
    });
  }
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
  applySettings();                                       // the file may say something new about the look
  app.plan = buildPlan(app.doc, app.model.units, app.model.parts.mates || []);
  app.views.clear(); app.ghosts.clear(); app.locators.clear(); app.lenses.clear(); app.callouts.clear(); app.tight.clear();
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
  if (e.do === 'look') {                                 // how the manual looks for its readers: no step is different
    app.plan.doc = app.doc;
    applySettings();
  } else if (e.do === 'set') {                           // the order and the parts are the same: only what the step says is new
    app.plan.doc = app.doc;
    app.doc.steps.forEach((s, i) => { app.plan.steps[i].src = s; });
    const src = here();
    if (e.camera !== undefined) { app.views.clear(); app.ghosts.clear(); app.locators.clear(); app.lenses.clear(); app.dirty = true; }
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
  if (STILL.matches) { app.t = 1; return; }
  keepPale();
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
  const status = (text, cls = '') => { const m = $('#qMsg'); m.className = cls; m.textContent = text; };
  const text = q.text();
  if (!app.canSaveAnswers) {
    download(text, f.name);
    q.changed = false;
    status(`Downloaded. Put it in place as ${f.shown}.`);
    updateQ();
    return false;
  }
  try {
    status('Saving');
    const r = await put('answers', f.apiPath, text, f.mtime, force);
    if (r.conflict) {
      status(`Not saved: ${r.error}. `, 'bad');
      const b = el('button', null, 'Overwrite anyway');
      b.type = 'button';
      b.addEventListener('click', () => saveAnswers(true));
      $('#qMsg').append(b);
      refused('the answers file: ' + r.error, () => save('answers'));
      return false;
    }
    f.mtime = String(r.mtime);
    q.changed = q.text() !== text;                       // written on while it was being saved: that is saved next
    status('Saved ' + new Date().toLocaleTimeString() + (r.backup ? ' (previous version kept as ' + r.backup + ')' : ''));
    if (!quiet && !app.changed) setMsg('Saved ' + new Date().toLocaleTimeString() + ': answers');
    updateQ();
    return true;
  } catch (e) {
    status('Not saved: ' + (e.message || e), 'bad');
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
  if (JSON.stringify(f.json.cables || []) !== JSON.stringify(app.doc.cables || [])) { loadAgain('The cables were changed.'); return; }      // they are drawn when the page loads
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
  const also = (text) => out.push(document.createTextNode(' ' + text));
  const gone = old.steps.filter((s) => !b.has(s.id)).length;
  if (gone) also(gone === 1 ? 'One step is gone.' : `${gone} steps are gone.`);
  if (old.steps.filter((s) => b.has(s.id)).map((s) => s.id).join() !== now.steps.filter((s) => a.has(s.id)).map((s) => s.id).join()) also(`The order is different: ${numbersOf(old, now).filter((n) => n.was && n.now && n.was !== n.now).length} steps have another number.`);
  if (out.length === 1) also('The steps are the same.');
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
  remember('again', JSON.stringify({ why, undo: app.past.length + app.future.length > 0, ...keepOf(here()) }));      // undo: there was something to undo or to do again, and it is gone with the old page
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
  $('#qBtn').replaceChildren(el('span', 'w', 'Questions '), `${c.answered}/${c.total}`);      // a small phone has no room for the word
  $('#qBtn').setAttribute('aria-label', `Questions ${c.answered}/${c.total}`);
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
  showPanel();
  $('#qView').hidden = false;
  layerOpened('questions', closeQ);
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
  layerClosed('questions');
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
    showPanel,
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

// ------------------------------------------------------------------ settings (look.js: what there is and the sums, settings.js: the panel, bench.js: the screen that stays on)
const DEVICE_DARK = window.matchMedia('(prefers-color-scheme: dark)');
const BUTTON_FAMILY = Object.keys(lookOf({ ...START, theme: 'dark' }).css);
const inkNumbers = (c) => ({ ground: NUMBER(c.ground), line: NUMBER(c.line), rim: NUMBER(c.rim), rimOut: c.rimOut, floor: c.floor });

/**
 * Put the settings on the page and on the 3D picture. A capture has none, not even those of the manual: pictures, PDF and video
 * must not depend on what a browser remembers, and they are printed on white.
 */
function applySettings() {
  const was = app.set, before = look;
  app.set = CAPTURE ? START : settled(app.doc && app.doc.look, app.own);
  look = lookOf(app.set, DEVICE_DARK.matches);
  if (LINES) look = { ...look, scene: LINE_ART, picture: LINE_ART, cover: LINE_ART };
  const root = document.documentElement;
  root.dataset.theme = look.theme;
  root.dataset.ground = look.ground;
  for (const k of BUTTON_FAMILY) if (look.css[k]) root.style.setProperty(k, look.css[k]); else root.style.removeProperty(k);
  root.style.setProperty('--text-size', String(app.set.text));
  if (app.panel) app.panel.draw();
  if (!app.pipe) return;
  app.pipe.setInk(inkNumbers(look.scene));
  app.pipe.setAccent(NUMBER(look.scene.parts));
  sizeLabels();
  if (JSON.stringify(look.scene) !== JSON.stringify(before.scene)) paintOverlay();
  if (look.theme !== before.theme) {
    redrawPictures();
    if (!$('#ccLogo').hidden) showLogo();
  }
  if (app.set.speed !== was.speed && app.playing) playOn();      // from where it is: no jump
  const tip = $('#ccTips .colour');
  if (tip) tip.textContent = newPartsTip();
  app.dirty = true;
}

/** The labels in the picture are as large as the text of the page, where they fit (see updateLabels). Not in a narrow picture. */
function sizeLabels() {
  const k = stage.clientWidth < 520 ? 1 : app.set.text;
  app.tight.clear();
  if (k === labelWant) return;
  app.lenses.clear();                                // it keeps clear of the labels
  labelWant = k;
  for (const t of labelTextures.values()) t.dispose();
  labelTextures.clear();
}

/** The colours of the path lines, the labels and the rings. Labels and rings are painted: they are painted again when they are needed. */
function paintOverlay() {
  for (const m of [trailHalo, headHaloMat, callHalo]) m.color.set(look.scene.halo);
  for (const m of [TRAILS.mat, LENS_TRAILS.mat, headMat]) m.color.set(look.scene.trail);
  callLine.color.set(look.scene.call);
  for (const store of [labelTextures, ringMaps]) { for (const t of store.values()) t.dispose(); store.clear(); }
}

/** The reader has other settings from now on, chosen here or in another window. They are for all manuals of this address: nothing is left out because this one says the same. */
function takeOwn(own) {
  const was = app.set;
  app.own = cleanLook(own);
  applySettings();
  app.awake.set(app.set.awake);
  if (app.set.end !== was.end) {                         // it counts at once, also for a step that has played already
    app.held = false;
    setRest(null);
    if (app.stopped && !$('#chapterCard').hidden) { /* it goes on when the card is closed, see closeChapterCard */ }
    else if (!takeUp() && !app.playing && app.t >= 1) rest();
  }
  showAuto();
}

/** The reader has chosen something on this page: it is kept, and what can be seen of it comes at once. */
function choose(own) {
  if (CAPTURE) return;
  const was = app.set;
  takeOwn(own);
  writeOwn(app.own);
  if (!$('#chapterCard').hidden) return;
  if (app.set.speed !== was.speed && !app.playing && !app.held && !STILL.matches && app.t >= 1 && app.plan.steps[app.cur].entries.length) { setRest(null); playAgain(); showAuto(); }
}

/** Do parts of this model have about this colour in the CAD? Only what shows: at least 1.5 parts in a hundred, by size. */
function taken(hex) {
  if (!app.model) return false;
  if (!app.colours) {
    const sizes = new Map(), c = new THREE.Color();
    let all = 0;
    for (const u of app.model.units) {
      for (const mesh of u.meshes) {
        if (!u.cable && !mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const { min, max } = u.cable ? { min: new THREE.Vector3(...u.box[0]), max: new THREE.Vector3(...u.box[1]) } : mesh.geometry.boundingBox;      // a cable that is not laid yet has no shape
        const x = max.x - min.x, y = max.y - min.y, z = max.z - min.z, a = (x * y + y * z + z * x) / (u.cable ? u.meshes.length : 1);
        const v = mesh.material.uniforms.uColor.value, k = '#' + c.setRGB(v.x, v.y, v.z).getHexString();
        sizes.set(k, (sizes.get(k) || 0) + a);
        all += a;
      }
    }
    app.colours = [...sizes].map(([k, a]) => [k, a / Math.max(all, 1e-9)]);
  }
  return app.colours.reduce((n, [k, a]) => n + (apart(k, hex) < 0.08 ? a : 0), 0) > 0.015;
}

/** Something in the panel is wanted: the settings do not lie over it any longer. */
function showPanel() { if (!$('#settings').hidden) openSettings(false, false); }

function openSettings(on, focus = true) {
  if (CAPTURE) return;
  if (on) closeQ();                                      // the questions lie over the whole page
  $('#settings').hidden = !on;
  $('#panel').classList.toggle('set', on);
  $('#setBtn').setAttribute('aria-expanded', String(on));
  if (on) layerOpened('settings', () => openSettings(false)); else layerClosed('settings');
  if (app.rest && app.rest.what === 'next') rest();      // the time to read the step begins when its text is seen again
  if (!on) { if (focus) focusQuietly($('#setBtn')); return; }
  app.panel.draw();
  if (app.kept) app.kept.opened();
  $('#settings').scrollTop = 0;
  $('#setTitle').focus({ preventScroll: true });
}

/** The manual on this device (offline.js) has something to say: at the top of a page that was opened without internet, and in the settings. */
function showKept() {
  const l = $('#keptLine'), text = app.kept.line(dateOfManual(app.doc));
  if (l.textContent !== text) l.textContent = text;
  l.hidden = !text;
  if (app.panel) app.panel.draw();
}

function wireSettings() {
  $('#setBtn').hidden = CAPTURE;
  app.awake = new Awake(() => app.panel.draw());
  app.panel = new SettingsPanel($('#settings'), {
    now: () => app.set,
    own: () => app.own,
    take: choose,
    change: (name, value) => choose({ ...app.own, [name]: value }),
    close: () => openSettings(false),
    why: { awake: whyNotAwake },
    keep: app.kept,
    language: app.lang.all.length < 2 ? null : {
      all: app.lang.all.map((code) => [code, nameOf(code)]), now: () => app.lang.now.code, take: changeLanguage,
      says: () => (app.lang.failed ? notLoaded() : app.lang.unchecked ? say('Translation, not checked') : ''),
    },
    refused: () => app.awake.refused,
    still: () => STILL.matches,
    taken,
    // review mode: the look becomes the manual's own, for everybody who has not chosen another one. The owner's own choice stays as it is: Undo gives it back
    ...(REVIEW ? {
      forAllOpen: () => { const manual = settled(app.doc.look, {}); return OF_A_MANUAL.some((k) => app.set[k] !== manual[k]); },
      forAll: () => {
        const mine = Object.fromEntries(OF_A_MANUAL.filter((k) => app.set[k] !== START[k]).map((k) => [k, app.set[k]]));
        if (edit({ do: 'look', look: mine })) app.panel.draw();
      },
    } : {}),
  });
  app.awake.set(app.set.awake);
  showAuto();
  onOwnChanged(takeOwn);                                 // only taken, never written: two windows would answer each other for ever
  DEVICE_DARK.addEventListener('change', applySettings);
  STILL.addEventListener('change', () => { app.panel.draw(); showAuto(); });
  const touch = () => { app.touched = performance.now(); app.awake.touch(); };
  for (const what of ['pointerdown', 'pointerup', 'pointercancel', 'keydown', 'wheel']) window.addEventListener(what, touch, { capture: true, passive: true });
  window.addEventListener('pointerdown', () => { app.pressed = true; }, true);
  for (const what of ['pointerup', 'pointercancel']) window.addEventListener(what, () => { app.pressed = false; }, true);
  window.addEventListener('blur', (e) => { if (e.target === window) app.pressed = false; }, true);      // not when a button gives the focus to the picture
  // a finger that scrolls: the browser reports it as a pointer that was let go, but it is still there
  for (const what of ['touchstart', 'touchend', 'touchcancel']) window.addEventListener(what, (e) => { app.fingers = e.touches.length; app.touched = performance.now(); }, { capture: true, passive: true });
  window.addEventListener('scroll', () => { app.touched = performance.now(); }, { capture: true, passive: true });
  // no picture is drawn while the page is hidden (see frame): everything goes on where it was, from the picture that was seen last
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (app.rest) app.rest.left = app.rest.until - performance.now();
      return;
    }
    if (app.playing) playOn();
    if (app.rest) setRest(app.rest.what, Math.max(app.rest.what === 'next' ? 3000 : 0, app.rest.left ?? app.rest.ms));
  });
}

// Where a reader stopped: the cover offers to go on there. Not in review mode, and not once the last step was reached.
// Both belong to the address and the name of the manual: on this computer one address shows many manuals, one after the other.
const where = () => new URL(STEPS_URL, location.href).pathname + ' ' + titleIn(app.written);      // the name as it was written: it is the same manual in every language
/** The step where this reader stopped, or -1. */
function placeOf() {
  const id = CARDS && manualTitle() ? place.read(where()) : null;
  return id ? app.plan.steps.findIndex((s) => s.src.id === id) : -1;
}
function keepPlace(i) {
  if (!CARDS || !manualTitle() || i < 1) return;         // step 1 is where everybody lands: it does not wipe out the place
  app.news.reads();
  if (app.placeAt === undefined) app.placeAt = placeOf();
  if (i === app.awayAt) return;                          // the same step once more
  app.awayAt = i;
  if (app.placeAt > 0 && Math.abs(i - app.placeAt) > 2 && ++app.away < 3) return;      // a look at another step, or "Start" pressed out of habit: the third one there counts
  app.away = 0;
  app.placeAt = i < app.plan.steps.length - 1 ? i : -1;
  place.write(where(), app.placeAt > 0 ? app.plan.steps[i].src.id : null);
}

/** The list of all parts as a list to lay them out by: a tick for what is there, kept in this browser. */
function tickList(rows) {
  const have = ticks.read(where()), boxes = [];
  let before = null;                                     // the ticks that were just cleared: they can come back
  const tell = () => {
    const n = boxes.filter((b) => b.checked).length;
    $('#ccHave').hidden = false;                         // always there: a line that comes with the first tick would push the list away under the finger
    $('#ccHaveNone').hidden = n === 0 && !before;
    $('#ccHaveText').textContent = n === 0 ? (before ? say('Nothing is ticked.') : say('Tick what you have on the bench.')) : n === rows.length ? say('You have everything.') : say('You have {n} of {all}.', { n, all: rows.length });
    $('#ccHaveNone').textContent = before ? say('Bring my ticks back') : say('Clear all ticks');
  };
  const set = (k, on) => {
    boxes[k].checked = on;
    $('#ccParts').children[k].classList.toggle('have', on);
    if (on) have.add(rows[k].key); else have.delete(rows[k].key);
  };
  rows.forEach((r, k) => {
    const li = $('#ccParts').children[k], b = el('input');
    b.type = 'checkbox';
    b.setAttribute('aria-label', say('{n} \u00d7 {name}, I have it', { n: r.sub ? 1 : r.units.length, name: rowName(r).name }));
    if (!k) b.setAttribute('aria-describedby', 'ccTickHint');
    const reach = (j, on) => { boxes[j].tabIndex = on ? 0 : -1; const g = $('#ccParts').children[j].querySelector('.get'); if (g) g.tabIndex = on ? 0 : -1; };      // where the part of a row comes from goes with its tick
    b.addEventListener('keydown', (e) => {
      const to = boxes[k + ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key] || 0)];
      if (!to || to === b) return;
      e.preventDefault();
      reach(k, false); reach(boxes.indexOf(to), true);
      to.focus();
    });
    boxes.push(b);
    reach(k, !k);                                        // one stop for Tab, the arrow keys go through the list
    li.append(b);
    li.classList.add('tick');
    set(k, have.has(r.key));
    li.addEventListener('click', (e) => { before = null; set(k, e.target === b ? b.checked : !b.checked); ticks.write(where(), have); tell(); });
  });
  $('#ccHaveNone').onclick = () => {
    const back = before;
    before = back ? null : new Set(have);
    have.clear();
    rows.forEach((r, k) => set(k, !!back && back.has(r.key)));
    ticks.write(where(), have);
    tell();
  };
  tell();
}

/** On the cover: where this reader stopped, and beside the big button the way it does not go: back to the beginning, or there. */
function showPlace(i, house = false) {
  $('#ccOnBox').hidden = $('#ccOn').hidden = i < 1;
  if (i < 1) return;
  $('#ccWas').textContent = say('Step {n}: {title}', { n: i + 1, title: app.plan.steps[i].src.title || '' });
  $('#ccOn').textContent = house ? say('Go on at step {n}', { n: i + 1 }) : say('From the beginning');
  $('#ccOn').onclick = () => { showPanel(); goOn(house ? i : 0); };
}

// ------------------------------------------------------------------ start
/** How far the camera must see in step i: what stands on the bench for this step ("places") can be further away than anything of the model. */
function reachOf(i) {
  const s = app.plan.steps[i], b = app.model.bounds;
  if (!s.poses) return app.clipRadius;
  if (s.reach === undefined) {
    s.reach = 0;
    for (const x of s.poses.boxes) for (let c = 0; c < 8; c++) s.reach = Math.max(s.reach, vA.set(x[c & 1][0], x[c >> 1 & 1][1], x[c >> 2][2]).applyMatrix4(b.toWorld).distanceTo(b.centre) * 1.05);
  }
  return Math.max(app.clipRadius, s.reach);
}

/** The camera sees far enough for every part at its start offset. */
function setReach() {
  let reach = 0;
  for (const s of app.plan.steps) for (const e of s.entries) for (const q of [e.from, ...e.via]) reach = Math.max(reach, Math.hypot(q[0], q[1], q[2]));
  app.clipRadius = (app.model.bounds.radius + reach * app.model.bounds.scale) * 1.05;
}

function fail(e) {
  console.error(e);
  player.error = String((e && e.message) || e);
  const l = $('#loading');
  l.hidden = false;
  l.className = 'error';
  l.textContent = say('Could not load the manual: {why}', { why: player.error });
}

/**
 * The page, its style and its script are three files, and a browser may take one of them from its store when the web site has a new version:
 * then the script looks for an element that the page does not have. All three are asked for once more, past that store; when one has changed,
 * the page is opened again. Once, until the manual has opened, and never where that cannot be remembered: it could go on for ever. -> true: it is on its way
 */
async function renewed(e) {
  if (!READER || CAPTURE || !(e instanceof TypeError) || remember('renewed')) return false;
  const text = async (url, cache) => { const r = await fetch(url, { cache, signal: AbortSignal.timeout(10000) }); return r.ok ? r.text() : ''; };
  const changed = async (url) => { const had = await text(url, 'force-cache'), now = await text(url, 'reload'); return now && now !== had; };
  const any = await Promise.all([OPENED, 'style.css', 'player.js'].map(changed)).catch(() => []);
  if (!any.some(Boolean)) return false;
  remember('renewed', 'yes');
  if (!remember('renewed')) return false;
  location.reload();
  return true;
}

// ------------------------------------------------------------------ one step in another web page (embed.js)
/** The bar with the step's name comes at once, the model when the frame comes into view. -> false: there is no such step, and nothing to load. */
async function startEmbed() {
  app.embed = new Embed({
    doc: app.doc, lang: app.lang.code, canvas,
    step: () => { const id = idFromHash(), i = app.doc.steps.findIndex((s) => s.id === id), s = app.doc.steps[i]; return s ? { id, number: i + 1, title: s.title || '', warns: (s.notes || []).some((n) => n.kind === 'warning'), open: s.status !== 'approved' } : null; },
    play: () => go(app.cur),
    hold: (on) => { if (on) controls.connect(canvas); else controls.disconnect(); },      // without it the page around the frame gets the wheel and the fingers
  });
  const there = app.embed.tell();
  window.addEventListener('hashchange', () => { if (!app.embed.tell()) return; if (app.embed.lost || (!player.ready && !there)) location.reload(); else if (player.ready) showStill(); });
  DEVICE_DARK.addEventListener('change', applySettings);
  if (there) await app.embed.view;
  return there;
}

/** The step of the frame, finished: a still picture until the reader clicks it. */
function showStill() {
  const i = Math.max(0, stepFromHash());
  app.embed.let();
  Object.assign(app, { cur: i, t: 1, playing: false, userCam: false, glide: null, from: stepView(i), dirty: true });
  const box = $('#stagePhoto');
  box.disabled = true;                                   // there is no larger one here
  box.querySelector('img').onerror = (e) => { if (!box.hidden) { app.gone.add(e.currentTarget.src); showStill(); } };
  const s = app.plan.steps[i], photo = stagePhoto(i, picturesOf(s.src));
  app.embed.ready(photo ? 'photo' : s.home.length || s.own.length || s.shown.length ? 'step' : '');
}

// ------------------------------------------------------------------ the language (lang.js: what is said, languages.js: which one it is)
let fixed = null;                                      // the texts that stand in index.html

/** From here on everything is said in the language of app.lang, and the manual is in it. What the page has written already stays as it is: see changeLanguage(). */
function speakNow() {
  const { code, manual } = app.lang.now, root = document.documentElement;
  app.lang.speak();
  app.doc = app.saved = manual ? inLanguage(app.written, manual) : app.written;
  if (!fixed) fixed = fixedTexts(document.body);
  sayFixed(fixed);
  if (root.lang !== code) root.lang = code;
  const title = manualTitle();
  document.title = title ? say('{title} \u00b7 assembly manual', { title }) : say('Assembly manual');
  $('#docName').textContent = title;
  $('#docName').hidden = !title;
}

/** The address says in which language the manual is read when that is not its own, or when the browser cannot remember it: who copies it hands that on, and loading the page again keeps it. */
function languageInAddress() {
  if (!CARDS || app.lang.all.length < 2) return;
  const u = new URL(location.href), { code, own, forgets } = app.lang, has = u.searchParams.get('lang') || '', want = code || (forgets || has === own ? own : '');
  if (has === want) return;
  if (want) u.searchParams.set('lang', want); else u.searchParams.delete('lang');
  history.replaceState(history.state, '', u.href);
  if (app.address) app.address = location.href;
}

/** The reader wants another language. The model is not loaded again: the step, the view and the ticks stay as they are. */
async function changeLanguage(code) {
  const was = app.lang.now, done = await app.lang.to(code);
  if (done) app.lang.forgets = !chosen.write(code);
  if (done && app.lang.now !== was) sayAnew(); else if (done || app.lang.failed === code) { showLanguages(!$('#ccLang').hidden); app.panel.draw(); }
}

/** Everything that stands on the page is written once more, in the language of now. */
function sayAnew() {
  const on = document.activeElement, from = ['#ccLang', '#ccCheck', '#settings'].find((s) => $(s).contains(on));
  speakNow();
  app.plan = buildPlan(app.doc, app.model.units, app.model.parts.mates || []);      // the same plan with other words
  if (app.pale) app.pale.plan = app.plan;
  app.callouts.clear(); app.lenses.clear(); app.tight.clear();      // the names in the picture are of another width now, and the close-up keeps clear of them
  buildToc();
  showStep(app.cur);
  sayCard();
  sayHint();
  sayFullscreen();
  showAuto();
  if (app.share) app.share.words();
  app.panel.build();
  app.panel.draw();
  if (app.kept) showKept();
  languageInAddress();
  app.dirty = true;
  const to = from === '#settings' ? $('#settings input[name="set-language"]:checked') : from ? $('#ccLangs [aria-pressed="true"]') : null;      // what had the keyboard was made anew
  if (to) focusQuietly(to);
}

/** The card that is open, in another language: it stays where it was scrolled to. */
function sayCard() {
  const c = app.card;
  if (!c || $('#chapterCard').hidden) return;
  const at = [$('#ccBox'), $('#ccCols')].map((e) => [e, e.scrollTop]);
  if (c.help) helpCard(); else if (c.cover) showCover(c.auto, c.house); else showChapterCard(c.chapter, c.auto);
  for (const [e, top] of at) e.scrollTop = top;
}

async function start() {
  const stepsAbs = new URL(STEPS_URL, location.href);
  const stepsRes = await fetchJson(stepsAbs.href);
  const doc = stepsRes.json;
  if (!doc || !Array.isArray(doc.steps) || !doc.steps.length) throw new Error('the steps file has no steps');
  app.written = doc;
  app.lang = new Languages(REVIEW ? {} : doc, { page: location.href, steps: STEPS_ABS, there: REVIEW ? [] : __UI_LANGUAGES__, asked: q.get('lang'), only: CAPTURE || EMBED || REVIEW, tool: CAPTURE });
  await app.lang.start();
  speakNow();
  languageInAddress();
  app.savedText = stepsRes.text;
  app.write = writerFor(stepsRes.text, doc);
  app.baseMtime = stepsRes.mtime;
  const glbUrl = new URL(doc.model || 'model/model.glb', stepsAbs);
  const partsUrl = new URL('parts.json', glbUrl);
  if (EMBED) { applySettings(); if (!(await startEmbed())) return; }

  const pr = Math.min(window.devicePixelRatio || 1, LINES ? 4 : 2);      // a line drawing is taken larger: on paper every step of a line is seen
  const ss = parseFloat(q.get('ss')) || (pr >= 2 ? 1.5 : 2);
  applySettings();
  const pipe = new Pipeline(canvas, { capture: CAPTURE, pixelRatio: pr, ss, accent: NUMBER(look.scene.parts), ink: inkNumbers(look.scene), lineArt: LINES });
  app.pipe = pipe;
  paintOverlay();
  const model = await loadModel(glbUrl.href, partsUrl.href, pipe.accent, (f) => { $('#loadingFill').style.width = Math.round(f * 100) + '%'; });
  addCables(model, doc, pipe.accent);
  app.model = model;
  app.state = makeState(model.units.length);
  app.plan = buildPlan(app.doc, model.units, model.parts.mates || []);
  app.em = { units: model.units, mates: model.parts.mates || [] };
  app.manual = manualState(doc);
  for (const p of app.plan.problems) (p.level === 'error' ? console.error : console.warn)('steps file: ' + (p.step ? p.step + ': ' : '') + p.text);

  setReach();
  for (const { root } of [TRAILS, LENS_TRAILS]) { root.matrix.copy(model.bounds.toWorld); root.matrixWorldNeedsUpdate = true; }

  const size = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (w < 2 || h < 2) return;
    pipe.setSize(w, h);
    sizeLabels();
    camera.aspect = w / h;
    app.views.clear(); app.ghosts.clear(); app.locators.clear(); app.lenses.clear(); app.callouts.clear();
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
    controls.addEventListener('start', unpick);
    controls.addEventListener('change', () => {          // not at the start: a mere tap on a part turns nothing, and there is nothing to reset
      if (!app.userCam && camera.position.distanceTo(stood) < 1e-6 * model.bounds.radius) return;      // a pen and some mice tell of a move that is none
      app.userCam = app.dirty = true;
      $('#resetView').hidden = false;
    });
    if (EMBED) controls.disconnect();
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
    if (READER && CARDS) app.kept = new Kept(app.savedText, showKept);
    buildToc();
    wireUi();
    wireSettings();
    $('#nav').inert = $('#menuBtn').inert = $('#setBtn').inert = false;        // until now they did nothing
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
  } else if (EMBED) {
    showStill();
    requestAnimationFrame(frame);
  } else {
    go(first);
    app.from = stepView(first);                          // no camera travel on the first picture
    if (CARDS && hashStep < 0) opening();                // opened without a step
    requestAnimationFrame(frame);
  }
  $('#loading').hidden = true;
  if (REVIEW) {
    if (remember('contents') === 'open' && beside()) openDrawer(true, false);
    if (AUTO && app.info.files === true) follow(glbUrl, partsUrl);
    if (again) notice(`${again.why} You are on the same step.${again.undo ? ' Undo starts anew here: what was changed before this can no longer be undone on the page.' : ''}`);
  }

  Object.assign(player, {
    /** Set the whole scene for step i (index or id) at time t in 0..1 and draw it now. */
    seek(i, t = 1) {
      if (typeof i === 'string') i = app.plan.steps.findIndex((s) => s.src.id === i);
      if (!(i >= 0 && i < app.plan.steps.length)) throw new Error('no such step');
      app.playing = false; app.userCam = false; app.from = null; app.glide = null;
      if (app.pale) { app.pale.i = -1; app.pale.now = null; }      // nothing of what was seen before
      app.cur = i; app.t = Math.min(1, Math.max(0, t));
      if (SHOW_UI) showStep(i);
      update();
      if (app.dirty) { app.dirty = false; update(); }       // thumbnails borrowed the scene
      let visible = 0;
      for (const u of model.units) if (u.node.visible) visible++;
      return { frame: pipe.frames, step: app.plan.steps[i].src.id, t: app.t, visible, pale: model.units.filter((u) => u.node.visible && u.pale > 0.5).length, moving: app.state.moving, trails: app.state.trails.length, ghosts: seeThrough(i, app.t).map((ui) => model.units[ui].id), rings: locatorOf(i).rings.length, share: locatorOf(i).share, lens: lensOf(i) && { ...Object.fromEntries(['x', 'y', 'r', 'times', 'reach'].map((k) => [k, +lensOf(i)[k].toFixed(3)])), shows: lensOf(i).shows.map((ui) => model.units[ui].id), there: +lensShows().toFixed(3) },
        named: calloutsOf(i).list.map((c) => c.text), labels: labelSprites.filter((x) => x.visible && x.material.opacity > 0.02).map(labelBox), cables: model.units.filter((u) => u.cable && u.node.visible).map((u) => ({ id: u.id, shown: u.grown, ends: cableEnds(u), shapes: u.tube.parts.map((x, k) => ({ colour: x.colour, plug: !!x.plug, of: x.geo.index.count, drawn: Math.min(x.geo.index.count, x.geo.drawRange.count), box: (x.geo.boundingBox || (x.geo.computeBoundingBox(), x.geo.boundingBox)).getSize(new THREE.Vector3()).toArray(), mid: x.geo.boundingBox.getCenter(new THREE.Vector3()).toArray(), seen: u.meshes[k].visible })) })) };
    },
    steps: () => app.plan.steps.map((s, i) => ({ index: i, id: s.src.id, chapter: s.src.chapter, chapterTitle: chapterTitle(s.src.chapter), title: s.src.title || '', status: s.src.status || 'proposed', flags: (s.src.flags || []).length, serious: seriousFlags(s.src).length, empty: emptyIn3D(s), units: s.own.length, shows: s.names.map((g) => g.text), optional: chapterOptional(s.src.chapter) !== null, words: readingWords(s.src, turnHint(i)), ...s.timing })),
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
      const g = NUMBER(look.scene.ground), bg = [(g >> 16) & 255, (g >> 8) & 255, g & 255];
      let n = 0;
      for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - bg[0]) + Math.abs(d[k + 1] - bg[1]) + Math.abs(d[k + 2] - bg[2]) > 12) n++;
      return n / (w * h);
    },
    /**
     * What the reader view shows for step i (index or id), as data, for tools that lay a step out themselves (video, print):
     * the same names, counts, part pictures, tools, notes and own pictures and, while the step is not approved, the same serious doubts.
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
        turn: turnHint(i),                                  // what to say about turning the assembly over; '' for nothing
        doubts: (approved ? [] : seriousFlags(src)).map((d) => ({ key: d.key, label: d.label, text: doubtText(d) })),
        parts: partsList(app.plan, i).map((r) => rowInfo(r, thumb)),
        tools: (src.tools || []).map(toolName),
        notes: (src.notes || []).map((n) => ({ kind: n.kind || 'note', text: n.text || '' })),
        empty: emptyIn3D(app.plan.steps[i]),                // the first picture belongs where the 3D view is, as on the page
        pictures: picturesOf(src),
        links: linksOf(src),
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
     * what: nothing (every unit a step places: the finished machine, from the side the manual says: cover.view), a chapter id (the chapter when it is finished, with
     * what is shown around it; '' when that is nothing, a chapter of actions without parts) or a list of unit ids.
     * lines: line width in pixels relative to the 3D view at pixel ratio 1.
     */
    picture(what = null, size = 720, lines = 1) {
      let list;
      if (Array.isArray(what)) list = what.map((id) => app.plan.byId.get(id)).filter(Boolean).map((u) => u.index);
      else if (what == null) list = model.units.filter((u) => app.plan.firstStep[u.index] >= 0 && !app.plan.replaced.has(u.index)).map((u) => u.index);
      else {
        const need = chapterNeeds(app.plan, what);
        if (need.first < 0) throw new Error('no such chapter');
        const end = app.plan.steps[need.last];
        list = [...end.home, ...end.own.filter((ui) => !end.taken.includes(ui))];
        if (!list.length) return '';                      // a chapter of actions only: no picture
      }
      if (!list.length) throw new Error('nothing to show');
      size = Math.min(1200, Math.max(16, Math.round(size) || 720));
      lines = Number.isFinite(lines) && lines > 0 ? lines : 1;
      return thumbnail(`picture:${what == null ? '' : Array.isArray(what) ? list.join('.') : 'chapter:' + what}@${size}/${lines}`, list, size, lines, what == null ? finishedView() : Array.isArray(what) ? null : chapterView(what));
    },
    /** Forget the part and chapter pictures made so far, so that the next call draws them again (tools draw twice and compare). */
    forget() { app.thumbs.clear(); },
    go,
    /** The settings that count now, and what they make of the page. For the tests. */
    settings: () => ({ ...app.set, own: { ...app.own }, look: { theme: look.theme, ground: look.ground, scene: { ...look.scene } }, rest: app.rest && app.rest.what, held: app.held }),
    /** Review mode, for tests: make an edit (see edit.js) as the page does; the document as it would be saved; undo and redo. */
    edit: (e, opt) => { const r = edit(e, opt); return r && { says: r.says, look: r.look, changed: r.changed, go: r.go }; },
    undo, redo,
    text: () => app.write(app.doc),
    history: () => ({ past: app.past.length, future: app.future.length, asking: !!app.asking, saving: !!app.saving, following: !!app.files, mtime: app.baseMtime }),
    /** What a tool lays over the picture afterwards (a mark, a caption): boxes [left, top, right, bottom] in screen pixels. The close-up keeps clear of them. */
    keepFree(boxes) { app.laidOver = boxes; app.lenses.clear(); },
    /** Id of the unit drawn at a canvas position (CSS pixels), or null: reads the id buffer of the frame on screen. */
    unitAt(x, y) { const ui = pipe.pick(x, y); return ui >= 0 && model.units[ui] ? model.units[ui].id : null; },
    /** How a part stands now against its place in the CAD: the 16 numbers of the move, column after column, in CAD axes and mm. */
    moved(id) { const u = model.byId.get(id); return u.node.matrix.clone().multiply(u.home.clone().invert()).toArray(); },
    state: () => ({ step: app.cur, id: app.plan.steps[app.cur].src.id, t: app.t, playing: app.playing, userCam: app.userCam, changed: app.changed, canSave: app.canSave, card: app.card ? app.card.chapter : null, pale: app.model.units.filter((u) => u.node.visible && u.pale > 0.5).length }),
    ready: true,
  });
}

// A kept manual whose files did not all come from the web site is opened again, from the device. "app" is there by now: start() waits for the steps first
start().then(() => { remember('renewed', null); if (app.kept) app.kept.start().catch((e) => console.warn('kept: ' + e)); }, async (e) => { if (!(READER && CARDS && await takeCopy()) && !(await renewed(e))) fail(e); });
