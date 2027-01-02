// What a reader can set, and the sums behind the colours. Nothing here touches the page: the tools (make_web.mjs) and the tests
// use it as well. settings.js shows the panel, main.js puts a look on the 3D picture, style.css holds the colours of the two themes.
import { key } from './lang.js';

/** Every setting: what it may be, and what it is when nobody has said anything. */
export const SETTINGS = {
  theme: { of: ['light', 'dark', 'auto'], start: 'light' },        // the page; auto: as the reader's computer or phone is set
  ground: { of: ['page', 'light', 'dark'], start: 'page' },        // behind the 3D picture; page: as the page is
  buttons: { colour: true, start: '#f26b1d' },                     // buttons, lines and links
  parts: { colour: true, start: '#ff7a1a' },                       // the parts that are new in a step, and their path lines
  text: { of: [1, 1.15, 1.3], start: 1 },
  old: { of: ['solid', 'pale'], start: 'solid' },                  // what is there already: as it is, or pale, so that the new parts stand out
  speed: { of: [0.5, 1, 1.5, 2], start: 1 },
  end: { of: ['stop', 'again', 'next'], start: 'stop' },           // what happens when a step has played
  awake: { of: [false, true], start: false },                      // the screen stays on (bench.js)
};
/** What a manual can say for all its readers ("look" in the steps file). How somebody works at the bench is their own affair. */
export const OF_A_MANUAL = ['theme', 'ground', 'buttons', 'parts', 'text', 'speed'];
export const START = Object.freeze(Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, s.start])));

const isColour = (x) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);

/** Only what is a setting and has a value it may have. names: the settings that count. */
export function cleanLook(raw, names = Object.keys(SETTINGS)) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of names) {
    const s = SETTINGS[k], x = raw[k];
    if (s.colour ? isColour(x) : s.of.includes(x)) out[k] = s.colour ? x.toLowerCase() : x;
  }
  return out;
}

/** What is wrong with the "look" of a steps file, as sentences; none when it is fine. */
export function lookProblems(raw) {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['"look" is a list of settings such as { "theme": "dark" }'];
  const fine = cleanLook(raw, OF_A_MANUAL);
  return Object.keys(raw).filter((k) => fine[k] === undefined).map((k) => (!OF_A_MANUAL.includes(k)
    ? `"look" has no setting "${k}": there are ${OF_A_MANUAL.join(', ')}`
    : `"look": ${JSON.stringify(raw[k])} is no value for "${k}": ${SETTINGS[k].colour ? 'a colour such as "#f26b1d"' : 'one of ' + SETTINGS[k].of.join(', ')}`));
}

// ------------------------------------------------------------------ colours
const rgb = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
const hexOf = (c) => '#' + c.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('');
/** a on the way to b: 0 = a, 1 = b. */
export const mixed = (a, b, k) => { const p = rgb(a), q = rgb(b); return hexOf(p.map((x, i) => x + (q[i] - x) * k)); };
/** How light a colour is, 0 to 1 (WCAG 2: relative luminance). */
export function lightness(hex) {
  const [r, g, b] = rgb(hex).map((x) => { const v = x / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** 1 (the same) to 21 (black on white). */
export function contrast(a, b) {
  const p = lightness(a), q = lightness(b);
  return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05);
}
/** The colour itself when it can be told from every ground, else the nearest shade of it that can: darker on light grounds, lighter on dark ones. */
export function readable(hex, grounds, want) {
  const fits = (c) => grounds.every((g) => contrast(c, g) >= want);
  if (fits(hex)) return hex;
  const to = lightness(grounds[0]) > 0.18 ? '#000000' : '#ffffff';
  for (let k = 0.02; k < 1; k += 0.02) { const c = mixed(hex, to, k); if (fits(c)) return c; }
  return to;
}
/** Black or white writing on a colour: one of the two always reaches 4.5 to 1. */
export const inkOn = (hex) => (contrast('#ffffff', hex) >= 4.5 ? '#ffffff' : '#000000');

/** How far apart two colours look: 0 the same, 1 black and white (OKLab). Under about 0.075 they are taken for the same on a shaded part. */
export function apart(a, b) {
  const lab = (hex) => {
    const [r, g, u] = rgb(hex).map((x) => { const v = x / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * u), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * u), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * u);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const p = lab(a), q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** A plain word for a colour, for sentences such as "Orange parts are new in this step". '' for a grey. */
export function colourWord(hex) {
  const [r, g, b] = rgb(hex).map((x) => x / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo;
  if (d < 0.12 || d / Math.max(hi, 1e-6) < 0.2) return '';
  const h = 60 * (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return [[14, 'Red'], [42, 'Orange'], [68, 'Yellow'], [152, 'Green'], [186, 'Teal'], [252, 'Blue'], [292, 'Purple'], [345, 'Pink'], [361, 'Red']].find(([to]) => h < to)[1];
}

// ------------------------------------------------------------------ the two themes, as far as sums need them (style.css has the rest)
export const THEMES = {
  light: { panel: '#ffffff', tile: '#f4f5f7', field: '#ffffff', picture: '#ffffff' },
  dark: { panel: '#1f2328', tile: '#2a2f36', field: '#171a1e', picture: '#343a42' },
};
/** What the 3D picture is drawn with. line: between two parts; rim: where a part ends at the ground; floor: how light a black part is at
 * least (linear); halo: the band under a path line; chip: a label. */
export const GROUNDS = {
  light: { ground: '#eef0f2', line: '#1a1d21', rim: '#1a1d21', floor: 0.018, halo: '#ffffff', chip: '#ffffff', chipInk: '#1a1d21', chipEdge: '#5b6470', call: '#3d4652' },
  dark: { ground: '#23282e', line: '#0d0f12', rim: '#b4bdc7', floor: 0.05, halo: '#14171a', chip: '#14171a', chipInk: '#f1f3f5', chipEdge: '#8b95a1', call: '#c3cad2' },
};
export const NUMBER = (hex) => parseInt(hex.slice(1), 16);

/** The settings as they count: what the reader has chosen, else what the manual says, else the start values. */
export const settled = (manual, own) => ({ ...START, ...cleanLook(manual, OF_A_MANUAL), ...cleanLook(own) });

/**
 * A look, worked out. set: the settings (see settled); device: is the reader's computer or phone set to dark?
 * -> theme and ground ('light' or 'dark'), css: the colours of the buttons as custom properties of the page ({} when they are
 *    those of style.css), scene: what the 3D picture is drawn with, picture: the same for the small pictures of parts, cover: and for
 *    the large one on a card
 */
export function lookOf(set, device = false) {
  const theme = set.theme === 'auto' ? (device ? 'dark' : 'light') : set.theme;
  const ground = set.ground === 'page' ? theme : set.ground;
  const { panel, tile, field } = THEMES[theme], b = set.buttons, on = b === START.buttons ? '#ffffff' : inkOn(b);      // white on the orange: the page has looked like that from the start
  const css = theme === 'light' && b === START.buttons ? {} : {
    '--accent': b,
    '--on-accent': on,
    '--accent-hover': mixed(b, on === '#ffffff' ? '#000000' : '#ffffff', 0.12),
    '--accent-line': readable(b, [panel, tile], 3),
    '--accent-ink': readable(b, [panel, tile, field], 4.6),
    '--accent-soft': mixed(panel, b, theme === 'light' ? 0.09 : 0.2),
    '--accent-ring': mixed(panel, b, theme === 'light' ? 0.28 : 0.45),
  };
  const g = GROUNDS[ground];
  const trail = ground === 'light' && set.parts === START.parts ? '#e25c10' : readable(mixed(set.parts, ground === 'light' ? '#000000' : '#ffffff', 0.1), [g.halo], ground === 'light' ? 3 : 4.5);
  const p = GROUNDS[theme], small = theme === 'light' ? {} : { rim: '#e3e8ed', rimOut: 1, floor: 0.09 };      // a thin black thing is a few pixels wide there, and must not be all rim
  return { theme, ground, css, scene: { ...g, parts: set.parts, trail }, picture: { ...p, ...small, ground: THEMES[theme].picture }, cover: { ...p, ground: panel } };
}

// ------------------------------------------------------------------ colours to choose from
export const BUTTON_COLOURS = [
  [key('Orange'), '#f26b1d'], [key('Green'), '#1b7f4b'], [key('Teal'), '#37c6a5'], [key('Light blue'), '#91bcd6'], [key('Blue'), '#1f6fd6'],
  [key('Navy'), '#143952'], [key('Purple'), '#6e5e9b'], [key('Pink'), '#c7327c'], [key('Dark grey'), '#3a3f4b'],
];
/** Bright ones only: the black lines stay visible on them, and none looks like a part of metal or black plastic. */
export const PART_COLOURS = [
  [key('Orange'), '#ff7a1a'], [key('Yellow'), '#ffc52e'], [key('Green'), '#3fbf62'], [key('Teal'), '#25bfa3'], [key('Blue'), '#3d8bff'],
  [key('Purple'), '#a07bff'], [key('Pink'), '#ff5fa8'],
];
