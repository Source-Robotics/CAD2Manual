// Rendering pipeline: one geometry pass into a G-buffer (shaded colour, view normal, unit id, depth),
// then a screen-space ink pass that draws outlines where the unit id changes (silhouettes of every unit,
// also of curved parts) and feature lines where the normal or the depth jumps inside a unit, then a
// box-filter downsample to the canvas (the G-buffer is supersampled, which anti-aliases fills and lines).
//
// Two more things go through the same passes. The lens: a round close-up in a corner of the picture, drawn with a camera of its
// own; it is put on the canvas first, and the whole picture comes over it with a round hole (LENS in BLIT_FS). Line drawings (lineArt):
// the geometry pass writes white, and one light grey for what is new, and another ink pass draws black lines on that (LINE_FS).
//
// Colour management: GLB base colours are linear. The unit shader shades in linear light and writes
// sRGB-encoded values; every later pass works on those display values and the final blit writes them
// to the canvas unchanged. Nothing is tone-mapped, so a mid-grey CAD colour stays mid-grey.
import * as THREE from 'three';

const UNIT_VS = /* glsl */ `
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
out vec3 vN;
void main() {
  vN = normalMatrix * normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const UNIT_FS = /* glsl */ `
precision highp float;
in vec3 vN;
uniform vec3 uColor;    // linear base colour
uniform vec3 uAccent;   // linear accent colour
uniform float uFloor;   // how light a black part is at least (linear)
uniform float uMix;     // 0 = CAD colour, 1 = accent
uniform float uPale;    // 0 = as it is, 1 = washed out: nearly the colour of the ground, and soft lines (see INK_FS)
uniform vec3 uGround;   // the ground (sRGB)
uniform float uWash;    // how far towards the ground
uniform vec3 uId;       // id low byte, id high byte, weight of inner lines (all 0..1)
uniform float uTone;    // 0 = shaded, else a line drawing: how light (sRGB) a part is that is new in the step
uniform float uKind;    // 1 = a cable
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
layout(location = 2) out vec4 oId;
vec3 toSRGB(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  // black CAD colours are lifted a little so that shading and ink lines stay readable on them
  vec3 base = max(uColor, vec3(0.018));
  base = mix(base + max(0.0, uFloor - max(base.r, max(base.g, base.b))), uAccent, uMix);      // lighter, but of the same colour: a dark red stays red
  // a light fixed to the camera, upper left; three soft bands instead of a smooth ramp
  float d = dot(n, normalize(vec3(-0.42, 0.62, 0.66))) * 0.5 + 0.5;
  float tone = 0.50 + 0.26 * smoothstep(0.30, 0.42, d) + 0.24 * smoothstep(0.62, 0.74, d);
  vec3 col = base * tone;
  col += (1.0 - col) * 0.10 * smoothstep(0.93, 0.97, d);
  float pale = uPale * (1.0 - uMix);
  oColor = vec4(mix(toSRGB(col), uGround, uWash * pale), 1.0 - pale);
  oNormal = vec4(n * 0.5 + 0.5, 1.0);
  oId = vec4(uId, 1.0);
  // a line drawing has no colour and no light: how light it is, whether it is new, whether it is a cable (see LINE_FS)
  if (uTone > 0.0) oColor = vec4(mix(1.0, uTone, uMix * (1.0 - uKind)), step(0.5, uMix), uKind, 1.0);
}`;

const FS_VS = /* glsl */ `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const INK_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tNormal;
uniform sampler2D tId;
uniform sampler2D tDepth;
uniform vec2 uTexel;    // 1 / buffer size
uniform vec2 uTan;      // tan(fov / 2) in x and y
uniform float uNear;
uniform float uFar;
uniform float uWOut;    // outline half width, texels
uniform float uWIn;     // inner line half width, texels
uniform vec3 uBg;
uniform vec3 uLine;   // between two units, and inside a unit
uniform vec3 uRim;    // where a unit ends at the ground: on a dark ground a light line, or a black part would have no edge
uniform float uRimOut; // 0: that line lies half on the unit, like every other. Else it lies on the ground alone, this many times as wide: a light line
                       // would take the colour from a thin red wire
out vec4 oCol;

float viewZ(vec2 uv) {
  float d = texture(tDepth, uv).r;
  return uNear * uFar / (uFar - d * (uFar - uNear));
}
vec3 viewPos(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }
bool sameUnit(vec4 a, vec4 b) { return abs(a.r - b.r) + abs(a.g - b.g) + abs(a.a - b.a) < 0.002; }

void main() {
  const vec2 DIRS[8] = vec2[8](vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
    vec2(0.7071, 0.7071), vec2(-0.7071, 0.7071), vec2(0.7071, -0.7071), vec2(-0.7071, -0.7071));
  vec4 idc = texture(tId, vUv);
  bool solid = idc.a > 0.5;
  vec3 nc = normalize(texture(tNormal, vUv).xyz * 2.0 - 1.0);
  float zc = viewZ(vUv);
  vec3 pc = viewPos(vUv, zc);
  float foot = zc * uTan.y * 2.0 * uTexel.y * uWIn;   // size of the inner tap offset at this depth
  float outline = 0.0;
  float rim = 0.0;
  float between = 0.0;
  float pale = solid ? 1.0 - texture(tColor, vUv).a : 1.0;      // a point of the ground takes it from the units beside it
  float reach = uWOut * (!solid && uRimOut > 0.0 ? uRimOut : 1.0);
  float inner = 0.0;
  for (int k = 0; k < 8; k++) {
    vec2 d = DIRS[k] * uTexel;
    vec4 ido = texture(tId, vUv + d * reach);
    if (!sameUnit(ido, idc)) {
      outline = 1.0;
      if (!solid || ido.a < 0.5) rim = 1.0; else between = 1.0;
      if (!solid) pale = min(pale, 1.0 - texture(tColor, vUv + d * reach).a);
    }
    if (solid) {
      vec2 uvi = vUv + d * uWIn;
      if (sameUnit(texture(tId, uvi), idc)) {
        vec3 nn = normalize(texture(tNormal, uvi).xyz * 2.0 - 1.0);
        inner = max(inner, smoothstep(0.88, 0.64, dot(nc, nn)));                 // crease
        float off = abs(dot(nc, viewPos(uvi, viewZ(uvi)) - pc));                 // distance from this pixel's plane
        inner = max(inner, smoothstep(1.2, 2.4, off / foot));                    // depth step inside one unit
      }
    }
  }
  if (uRimOut > 0.0 && solid) { outline = between; rim = 0.0; }
  vec3 col = solid ? texture(tColor, vUv).rgb : uBg;
  float ink = max(outline, inner * idc.b);
  // on very dark surfaces a dark line disappears: draw inner lines lighter there
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  vec3 line = mix(mix(uLine, vec3(0.46), (1.0 - outline) * smoothstep(0.26, 0.14, lum)), uRim, rim);
  // soft lines on what is pale. The light edge on a dark ground stays: it is all that shows a black part there
  if (outline + inner > 0.0) ink *= 1.0 - pale * (rim > 0.0 && uRimOut > 0.0 ? 0.3 : 0.6);
  oCol = vec4(mix(col, line, ink), 1.0);
}`;

// The ink pass of a line drawing. Lines are black and solid. Three things are different from INK_FS: what is new has a stronger outline,
// most of it outside the part, so that a small screw keeps its grey; a cable is not drawn over by its own outline and stays white inside,
// however thin it is; and there are no light lines on dark parts, as no part is dark. What is full of tiny features (a circuit board) keeps
// its weaker lines: in full black they would run into one patch.
const LINE_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tNormal;
uniform sampler2D tId;
uniform sampler2D tDepth;
uniform vec2 uTexel;    // 1 / buffer size
uniform vec2 uTan;      // tan(fov / 2) in x and y
uniform float uNear;
uniform float uFar;
uniform float uWOut;    // outline half width, texels
uniform float uWIn;     // inner line half width, texels
uniform float uWNew;    // how far the outline of what is new reaches out of it, texels
out vec4 oCol;

float viewZ(vec2 uv) {
  float d = texture(tDepth, uv).r;
  return uNear * uFar / (uFar - d * (uFar - uNear));
}
vec3 viewPos(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }
bool sameUnit(vec4 a, vec4 b) { return abs(a.r - b.r) + abs(a.g - b.g) + abs(a.a - b.a) < 0.002; }
const vec2 DIRS[16] = vec2[16](vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
  vec2(0.7071, 0.7071), vec2(-0.7071, 0.7071), vec2(0.7071, -0.7071), vec2(-0.7071, -0.7071),
  vec2(0.9239, 0.3827), vec2(-0.9239, 0.3827), vec2(0.9239, -0.3827), vec2(-0.9239, -0.3827),
  vec2(0.3827, 0.9239), vec2(-0.3827, 0.9239), vec2(0.3827, -0.9239), vec2(-0.3827, -0.9239));

// How much of a line inside the unit goes through here: a crease, or a step in depth.
float lineAt(vec2 uv, vec4 id, vec3 n, vec3 p, float foot) {
  float inner = 0.0;
  for (int k = 0; k < 8; k++) {
    vec2 at = uv + DIRS[k] * uTexel * uWIn;
    if (!sameUnit(texture(tId, at), id)) continue;
    vec3 nn = normalize(texture(tNormal, at).xyz * 2.0 - 1.0);
    inner = max(inner, smoothstep(0.88, 0.64, dot(n, nn)));
    inner = max(inner, smoothstep(1.2, 2.4, abs(dot(n, viewPos(at, viewZ(at)) - p)) / foot));
  }
  return inner;
}

void main() {
  vec4 idc = texture(tId, vUv), col = texture(tColor, vUv);
  bool solid = idc.a > 0.5;
  bool cable = solid && col.b > 0.5, isNew = solid && col.g > 0.5;
  float ink = 0.0;
  for (int ring = 0; ring < 2; ring++) for (int k = 0; k < 16; k++) {
    float part = ring == 0 ? 1.0 : 0.5;          // half way out as well: a wide line must not step over something thin
    vec2 near = vUv + DIRS[k] * uTexel * uWOut * part, far = vUv + DIRS[k] * uTexel * uWNew * part;
    vec4 ido = texture(tId, near);
    if (!sameUnit(ido, idc) && !(cable && !(ido.a > 0.5 && texture(tColor, near).b > 0.5))) ink = 1.0;      // at a cable the line lies beside it
    ido = texture(tId, far);
    if (ido.a > 0.5 && !sameUnit(ido, idc)) {
      vec4 other = texture(tColor, far);
      if (!isNew && other.g > 0.5) ink = 1.0;
      if (!cable && other.b > 0.5 && texture(tId, vUv + DIRS[k] * uTexel * uWOut * 2.0 * part).rg == ido.rg) ink = 1.0;
    }
  }
  if (solid && ink < 1.0) {
    vec3 n = normalize(texture(tNormal, vUv).xyz * 2.0 - 1.0);
    float z = viewZ(vUv);
    ink = lineAt(vUv, idc, n, viewPos(vUv, z), z * uTan.y * 2.0 * uTexel.y * uWIn) * smoothstep(0.1, 0.6, idc.b);
  }
  oCol = vec4(vec3(mix(solid ? col.r : 1.0, 0.0, ink)), 1.0);
}`;

const BLIT_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D tA;
uniform sampler2D tB;
uniform sampler2D tC;
uniform float uFade;     // 0 = only A, 1 = only B
uniform float uFadeC;    // share of a third picture C, taken from A's share (0 = none)
uniform vec2 uOutTexel;  // 1 / output size
uniform int uN;          // box filter taps per axis
#ifdef LINE_ART
float share(float w) { return min(1.0, w * 1.8); }
#endif
#ifdef LENS
uniform vec3 uLens;      // middle and radius, output pixels
uniform vec2 uStart;     // where the thin line comes from
uniform float uShow;     // 0 = no lens, 1 = it is there
uniform vec4 uRims;      // half widths: rim, the band under it, line, the band under that
uniform vec3 uRimCol;
uniform vec3 uBand;
float within(float d, float half_) { return 1.0 - smoothstep(half_ - 0.5, half_ + 0.5, d); }
#endif
out vec4 oCol;
void main() {
  vec3 a = vec3(0.0);
  vec3 b = vec3(0.0);
  vec3 c = vec3(0.0);
  float n = float(uN);
  for (int j = 0; j < 4; j++) {
    if (j >= uN) break;
    for (int i = 0; i < 4; i++) {
      if (i >= uN) break;
      vec2 o = ((vec2(float(i), float(j)) + 0.5) / n - 0.5) * uOutTexel;
      a += texture(tA, vUv + o).rgb;
      if (uFade > 0.0) b += texture(tB, vUv + o).rgb;
      if (uFadeC > 0.0) c += texture(tC, vUv + o).rgb;
    }
  }
  a /= n * n;
  b /= n * n;
  c /= n * n;
  vec3 col = mix(a, b, uFade);
  if (uFadeC > 0.0) col = a * (1.0 - uFade - uFadeC) + b * uFade + c * uFadeC;
#ifdef LINE_ART
  // the darkest counts: what is seen through keeps its black lines, and the lines of what hides it lie over them in grey
  if (uFade > 0.0) col = min(mix(vec3(1.0), a, share(1.0 - uFade - uFadeC)), mix(vec3(1.0), b, share(uFade)));
  if (uFadeC > 0.0) col = min(col, mix(vec3(1.0), c, share(uFadeC)));
#endif
  float cover = 1.0;
#ifdef LENS
  // the picture has a round hole where the lens lies under it; its rim and the thin line to it are drawn here
  vec2 p = vUv / uOutTexel, d = uLens.xy - uStart;
  float off = distance(p, uLens.xy) - uLens.z, way = max(length(d) - uLens.z, 0.001);
  float to = distance(p, uStart + normalize(d) * clamp(dot(p - uStart, normalize(d)), 0.0, way));
  cover = 1.0 - uShow * within(off, 0.0);
  col *= cover;
  float line = within(to, uRims.z) * uShow, under = within(to, uRims.w) * uShow * 0.94 * step(0.0, off);
  col = mix(col, uBand, under); cover = mix(cover, 1.0, under);
  line *= step(0.0, off);
  col = mix(col, uRimCol, line); cover = mix(cover, 1.0, line);
  float band = within(abs(off), uRims.y) * uShow, rim = within(abs(off), uRims.x) * uShow;
  col = mix(col, uBand, band); cover = mix(cover, 1.0, band);
  col = mix(col, uRimCol, rim); cover = mix(cover, 1.0, rim);
#endif
  oCol = vec4(col, cover);
}`;

/** What a line drawing is made of: white, black, and one light grey for what is new. For look.scene of main.js. */
export const LINE_ART = { ground: '#ffffff', line: '#000000', rim: '#000000', floor: 0, halo: '#ffffff', chip: '#ffffff', chipInk: '#000000', chipEdge: '#000000', call: '#000000', trail: '#000000', parts: '#bfbfbf' };

/** The colours a picture is drawn with, from numbers such as 0xeef0f2: ground, line between parts, rim where a part ends at the ground; rimOut and floor see uRimOut and uFloor. */
const inkOf = ({ ground = 0xeef0f2, line = 0x1a1d21, rim = line, rimOut = 1.5, floor = 0.018 }) => ({ ground: srgbHex(ground), line: srgbHex(line), rim: srgbHex(rim), rimOut: rim === line ? 0 : rimOut, floor });
const srgbHex = (hex) => { const c = new THREE.Color(); c.setHex(hex, THREE.LinearSRGBColorSpace); return new THREE.Vector3(c.r, c.g, c.b); };

// one uniform each for the materials of all units: set for every picture that is drawn
const FLOOR = { value: 0.018 }, GROUND = { value: new THREE.Vector3() }, WASH = { value: 0 }, TONE = { value: 0 };

/** Material for one mesh of one unit. Every instance shares one GL program. */
export function unitMaterial(linearColor, unitIndex, innerWeight, accent, cable = false) {
  const id = unitIndex + 1;
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: UNIT_VS,
    fragmentShader: UNIT_FS,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Vector3(linearColor.r, linearColor.g, linearColor.b) },
      uAccent: { value: accent },
      uFloor: FLOOR,
      uMix: { value: 0 },
      uPale: { value: 0 },
      uGround: GROUND,
      uWash: WASH,
      uTone: TONE,
      uKind: { value: cable ? 1 : 0 },
      uId: { value: new THREE.Vector3((id & 255) / 255, (id >> 8) / 255, innerWeight) },
    },
  });
}

class Buffers {
  constructor(w, h) {
    this.w = w; this.h = h;
    const nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false };
    this.g = new THREE.WebGLRenderTarget(w, h, { count: 3, ...nearest, depthBuffer: true, stencilBuffer: false });
    this.g.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    const linear = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false };
    this.a = new THREE.WebGLRenderTarget(w, h, linear);
    this.b = null;
    this.c = null;
    this.linear = linear;
  }
  fadeTarget() {
    if (!this.b) this.b = new THREE.WebGLRenderTarget(this.w, this.h, this.linear);
    return this.b;
  }
  thirdTarget() {
    if (!this.c) this.c = new THREE.WebGLRenderTarget(this.w, this.h, this.linear);
    return this.c;
  }
  dispose() {
    this.g.depthTexture.dispose(); this.g.dispose(); this.a.dispose(); if (this.b) this.b.dispose(); if (this.c) this.c.dispose();
  }
}

export class Pipeline {
  /**
   * opts: capture (keep the drawing buffer readable), pixelRatio, ss (supersampling per axis),
   * ink (see setInk), outlinePx, innerPx (line widths in CSS pixels), lineArt (a line drawing: black on white)
   */
  constructor(canvas, opts = {}) {
    this.opts = { outlinePx: 1.5, innerPx: 1.0, ...(opts.lineArt ? { outlinePx: 1.1, innerPx: 0.8, newPx: 1.6 } : {}), ...opts };
    TONE.value = opts.lineArt ? parseInt(LINE_ART.parts.slice(1, 3), 16) / 255 : 0;
    this.setInk(opts.ink || {});
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: false, powerPreference: 'high-performance',
      preserveDrawingBuffer: !!opts.capture,
    });
    const r = this.renderer;
    r.autoClear = false;
    r.info.autoReset = false;                    // counted per frame in render(), over all passes
    r.setPixelRatio(opts.pixelRatio || 1);
    this.ss = opts.ss || 2;
    this.accent = new THREE.Vector3();
    this.setAccent(opts.accent || 0xff7a1a);
    this.fsScene = new THREE.Scene();
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.fsMesh = new THREE.Mesh(tri, null);
    this.fsMesh.frustumCulled = false;
    this.fsScene.add(this.fsMesh);
    const raw = (fragmentShader, uniforms, more = {}) => new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: FS_VS, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...more,
    });
    this.ink = raw(opts.lineArt ? LINE_FS : INK_FS, {
      tColor: { value: null }, tNormal: { value: null }, tId: { value: null }, tDepth: { value: null },
      uTexel: { value: new THREE.Vector2() }, uTan: { value: new THREE.Vector2() }, uNear: { value: 0.1 }, uFar: { value: 10 },
      uWOut: { value: 1 }, uWIn: { value: 1 }, uBg: { value: new THREE.Vector3() }, uLine: { value: new THREE.Vector3() }, uRim: { value: new THREE.Vector3() }, uRimOut: { value: 0 },
      uWNew: { value: 1 },
    });
    const blit = { tA: { value: null }, tB: { value: null }, tC: { value: null }, uFade: { value: 0 }, uFadeC: { value: 0 }, uOutTexel: { value: new THREE.Vector2() }, uN: { value: 2 } };
    const lines = opts.lineArt ? { LINE_ART: 1 } : {};
    this.blit = raw(BLIT_FS, blit, { defines: lines });
    this.holed = raw(BLIT_FS, {            // the same with the hole for the lens, drawn over what lies under it
      ...blit, uLens: { value: new THREE.Vector3() }, uStart: { value: new THREE.Vector2() }, uShow: { value: 0 }, uRims: { value: new THREE.Vector4() }, uRimCol: { value: new THREE.Vector3() }, uBand: { value: new THREE.Vector3() },
    }, { defines: { ...lines, LENS: 1 }, transparent: true, premultipliedAlpha: true });
    this.main = null;        // Buffers for the canvas
    this.lens = null;        // Buffers for the lens
    this.seen = null;        // where the lens was in the last frame, or null
    this.thumb = null;       // Buffers and resolve target for thumbnails
    this.cssW = 1; this.cssH = 1;
    this.frames = 0;
  }

  setAccent(hex) {
    const c = new THREE.Color(hex);              // hex is sRGB; Color stores linear
    this.accent.set(c.r, c.g, c.b);
  }

  /** The ground and the lines of the 3D picture from now on: { ground, line, rim } as numbers (0xeef0f2), floor. */
  setInk(colours) { this.inks = inkOf(colours); }

  setSize(cssW, cssH) {
    const r = this.renderer;
    this.cssW = Math.max(1, Math.round(cssW)); this.cssH = Math.max(1, Math.round(cssH));
    r.setSize(this.cssW, this.cssH, false);
    const pr = r.getPixelRatio();
    const max = r.capabilities.maxTextureSize;
    const w = Math.min(max, Math.max(2, Math.round(this.cssW * pr * this.ss)));
    const h = Math.min(max, Math.max(2, Math.round(this.cssH * pr * this.ss)));
    if (!this.main || this.main.w !== w || this.main.h !== h) {
      if (this.main) this.main.dispose();
      this.main = new Buffers(w, h);
    }
  }

  // one geometry pass and one ink pass into `to`
  _layer(scene, camera, buf, to, pxScale, inks) {
    const r = this.renderer;
    r.setRenderTarget(buf.g);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    r.render(scene, camera);
    const u = this.ink.uniforms;
    u.tColor.value = buf.g.textures[0];
    u.tNormal.value = buf.g.textures[1];
    u.tId.value = buf.g.textures[2];
    u.tDepth.value = buf.g.depthTexture;
    u.uTexel.value.set(1 / buf.w, 1 / buf.h);
    const ty = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    u.uTan.value.set(ty * camera.aspect, ty);
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uWOut.value = Math.max(0.5, this.opts.outlinePx * pxScale / 2);
    u.uWIn.value = Math.max(0.5, this.opts.innerPx * pxScale / 2);
    u.uBg.value.copy(inks.ground);
    u.uLine.value.copy(inks.line);
    u.uRim.value.copy(inks.rim);
    u.uRimOut.value = inks.rimOut;
    u.uWNew.value = Math.max(0.5, (this.opts.newPx || 0) * pxScale);
    this.fsMesh.material = this.ink;
    r.setRenderTarget(to);
    r.render(this.fsScene, this.fsCam);
  }

  _draw(scene, camera, buf, out, outW, outH, pxScale, fade, inks, last = this.blit) {
    const r = this.renderer;
    const b = this.blit.uniforms;
    FLOOR.value = inks.floor;
    GROUND.value.copy(inks.ground);
    WASH.value = inks.rimOut ? 0.45 : 0.62;      // less on a dark ground: what is black there is near to it anyway
    b.tC.value = null;
    b.uFadeC.value = 0;
    if (fade && fade.alpha > 0.001 && fade.alpha < 0.999) {
      fade.show(false);
      this._layer(scene, camera, buf, buf.a, pxScale, inks);
      fade.show(true);
      const other = fade.other && fade.other.weight > 0.001 ? fade.other : null;
      if (other) {                                   // a second group of units on its way out or in: its own picture
        other.show(false);
        this._layer(scene, camera, buf, buf.thirdTarget(), pxScale, inks);
        other.show(true);
        b.tC.value = buf.thirdTarget().texture;
        b.uFadeC.value = Math.min(other.weight, 1 - fade.alpha);
      }
      this._layer(scene, camera, buf, buf.fadeTarget(), pxScale, inks);
      b.tB.value = buf.fadeTarget().texture;
      b.uFade.value = fade.alpha;
    } else {
      if (fade) fade.show(fade.alpha >= 0.999);
      this._layer(scene, camera, buf, buf.a, pxScale, inks);
      b.tB.value = null;
      b.uFade.value = 0;
    }
    b.tA.value = buf.a.texture;
    b.uOutTexel.value.set(1 / outW, 1 / outH);
    b.uN.value = Math.min(4, Math.max(1, Math.ceil(buf.w / outW - 0.01)));
    this.fsMesh.material = last;
    r.setRenderTarget(out);
    r.render(this.fsScene, this.fsCam);
  }

  /**
   * Draw the scene to the canvas. fade = { alpha, show(bool) }: the units that show(true) makes visible
   * are cross-faded in with that alpha (lines included). fade.other = { weight, show(bool) }: a second group of
   * units; the picture without them gets that weight, taken from the share of the picture without the first group
   * (so the frame is alpha x everything + weight x without the second + the rest x without the first).
   * overlay: a scene drawn on top, not inked.
   * lens: a round close-up, { camera, x, y, r (middle and radius in CSS pixels), from: [x, y] (where the thin line to it starts), show (0..1),
   * rim, band (colours as numbers), overlay, set(on) (called before and after: the units may stand otherwise in it) }, or null.
   */
  render(scene, camera, fade = null, overlay = null, lens = null) {
    const r = this.renderer;
    r.info.reset();
    const pr = r.getPixelRatio();
    this.seen = lens && lens.show > 0.5 ? lens : null;
    if (lens) this._lens(scene, lens, fade, pr);
    this._draw(scene, camera, this.main, null, this.cssW * pr, this.cssH * pr, pr * this.ss, fade, this.inks, lens ? this.holed : this.blit);
    if (overlay) r.render(overlay, camera);
    this.frames++;
  }

  // the picture in the lens, straight on the canvas: a square, of which the picture that comes over it leaves a round part free
  _lens(scene, lens, fade, pr) {
    const r = this.renderer, d = 2 * lens.r, size = Math.max(2, Math.round(d * pr * this.ss)), u = this.holed.uniforms;
    if (!this.lens || this.lens.w !== size) {
      if (this.lens) this.lens.dispose();
      this.lens = new Buffers(size, size);
    }
    r.setViewport(lens.x - lens.r, this.cssH - lens.y - lens.r, d, d);
    lens.set(true);
    this._draw(scene, lens.camera, this.lens, null, d * pr, d * pr, pr * this.ss, fade, this.inks);
    if (lens.overlay) r.render(lens.overlay, lens.camera);
    lens.set(false);
    r.setViewport(0, 0, this.cssW, this.cssH);
    u.uLens.value.set(lens.x * pr, (this.cssH - lens.y) * pr, lens.r * pr);
    u.uStart.value.set(lens.from[0] * pr, (this.cssH - lens.from[1]) * pr);
    u.uShow.value = lens.show;
    u.uRims.value.set(1.4 * pr, 3.1 * pr, 0.75 * pr, 2.1 * pr);
    u.uRimCol.value.copy(srgbHex(lens.rim));
    u.uBand.value.copy(srgbHex(lens.band));
  }

  /** Whether a canvas position in CSS pixels lies in the lens of the last frame. */
  inLens(cssX, cssY) { return !!this.seen && Math.hypot(cssX - this.seen.x, cssY - this.seen.y) < this.seen.r; }

  /** Unit index under a canvas position in CSS pixels, or -1. Reads the id buffer of the last frame; in the lens, that of the lens. */
  pick(cssX, cssY) {
    const l = this.inLens(cssX, cssY) ? this.seen : null;
    const g = (l ? this.lens : this.main).g, fx = l ? (cssX - l.x) / l.r / 2 + 0.5 : cssX / this.cssW, fy = l ? (cssY - l.y) / l.r / 2 + 0.5 : cssY / this.cssH;
    const x = Math.min(g.width - 1, Math.max(0, Math.floor(fx * g.width)));
    const y = Math.min(g.height - 1, Math.max(0, Math.floor((1 - fy) * g.height)));
    const px = new Uint8Array(4);
    this.renderer.readRenderTargetPixels(g, x, y, 1, 1, px, undefined, 2);
    return px[3] < 128 ? -1 : px[0] + px[1] * 256 - 1;
  }

  /**
   * Unit ids of the scene as the camera sees it, on a small grid (unit index + 1, 0 = background):
   * for visibility tests such as "is this step's part hidden behind what is already there".
   */
  idImage(scene, camera, w, h) {
    if (!this.probe || this.probe.w !== w || this.probe.h !== h) {
      if (this.probe) this.probe.dispose();
      this.probe = new Buffers(w, h);
    }
    const r = this.renderer;
    r.setRenderTarget(this.probe.g);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    r.render(scene, camera);
    const px = new Uint8Array(w * h * 4);
    r.readRenderTargetPixels(this.probe.g, 0, 0, w, h, px, undefined, 2);
    r.setRenderTarget(null);
    const ids = new Uint16Array(w * h);
    for (let k = 0; k < ids.length; k++) ids[k] = px[k * 4 + 3] < 128 ? 0 : px[k * 4] + px[k * 4 + 1] * 256;
    return ids;
  }

  /** Render the scene as it is into a small square image; returns a PNG data URL. colours: as for setInk, else black lines on white. lines: line width factor (0 = scaled with the size, as for 56 px thumbnails shown at a third). */
  thumbnail(scene, camera, size = 168, colours = { ground: 0xffffff }, lines = 0) {
    const r = this.renderer;
    const ss = 3;
    if (!this.thumb || this.thumb.size !== size) {
      if (this.thumb) { this.thumb.buf.dispose(); this.thumb.out.dispose(); }
      this.thumb = {
        size, buf: new Buffers(size * ss, size * ss),
        out: new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: false }),
        cv: Object.assign(document.createElement('canvas'), { width: size, height: size }),
      };
    }
    const t = this.thumb;
    this._draw(scene, camera, t.buf, t.out, size, size, ss * (lines || size / 84), null, inkOf(colours));
    const px = new Uint8Array(size * size * 4);
    r.readRenderTargetPixels(t.out, 0, 0, size, size, px);
    const ctx = t.cv.getContext('2d');
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) img.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    ctx.putImageData(img, 0, 0);
    r.setRenderTarget(null);
    return t.cv.toDataURL('image/png');
  }

  gpu() {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
  }
}
