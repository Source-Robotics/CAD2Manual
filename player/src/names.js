// Display names and the JSON writer. Names are derived from file names only; nothing is invented. They come in the language that is
// spoken (lang.js); the review speaks the one of the steps file.
import { key, many, named, say } from './lang.js';

/** "M3_8mm" -> "M3x8", "608ZZ.stp" -> "608ZZ", "Part1^Turntable" -> "Part1", "motor_end_cap" -> "motor end cap" */
export function partName(file) {
  let s = String(file).replace(/\.(stp|step|igs|iges|x_t|x_b|sat|sldprt|sldasm)$/i, '');
  s = s.replace(/\^.*$/, '');
  const m = /^M(\d+)_(\d+)mm$/i.exec(s);
  if (m) return `M${m[1]}x${m[2]}`;
  return named(s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || String(file));
}

// the kinds that tools/cad_common.py knows. Any other one is shown as it is written
const KIND = { fastener: key('screw'), insert: key('heat-set insert'), pcb: key('circuit board'), nut: key('nut'), washer: key('washer'), bearing: key('bearing'), motor: key('motor'), belt: key('belt'), pulley: key('pulley'), coupler: key('coupler'), sensor: key('sensor'), cable: key('cable'), part: '' };
export const KINDS = Object.values(KIND).filter(Boolean);
export const kindName = (kind) => named(Object.hasOwn(KIND, kind) ? KIND[kind] : String(kind || ''));

/** "hex-2.5" -> "2.5 mm hex key", "ph-1" -> "PH1 cross-head screwdriver"; anything else is shown as written */
export function toolName(tool) {
  const m = /^hex-(\d+(?:\.\d+)?)$/i.exec(tool);
  if (m) return say('{size} mm hex key', { size: +m[1] });
  const ph = /^ph-?(\d)$/i.exec(tool);
  if (ph) return say('PH{size} cross-head screwdriver', { size: ph[1] });
  return named(String(tool).replace(/[-_]/g, ' '));
}

/**
 * How a finished sub-assembly that a step mounts as one piece is called. This is the one wording for the player, the
 * video and the print: all three take it from here.
 *   chapter  the chapter that finished it, as the steps file has it ({ title, result }), or null
 *   number   that chapter's number in the manual, from 1 (0 when it is not known)
 *   count    how many parts the sub-assembly holds
 * With "result" (a short noun phrase for what the chapter builds, "motor unit", "turntable head"):
 *   name "Motor unit", kind "built on the bench · 7 parts", line "Motor unit, built on the bench: 7 parts",
 *   phrase "the motor unit", origin "built on the bench in chapter 4"
 * Without it (older files) the chapter is named, and its title is quoted, never turned into a name:
 *   name "Sub-assembly from chapter 4", kind "“Build the motor unit on the bench” · 7 parts",
 *   line "Sub-assembly from chapter 4, “Build the motor unit on the bench”: 7 parts",
 *   phrase "the sub-assembly from chapter 4", origin "“Build the motor unit on the bench”"
 * name and kind are the two lines of a parts row, line is both in one, phrase and origin are for use inside a sentence.
 */
export function subAssembly(chapter, number, count) {
  const parts = many(count, '{n} part', '{n} parts');
  const result = chapter && typeof chapter.result === 'string' ? chapter.result.replace(/\s+/g, ' ').trim() : '';
  const no = Number.isInteger(number) && number > 0 ? number : 0;
  if (result) {
    const name = result.charAt(0).toUpperCase() + result.slice(1);
    return { named: true, name, kind: `${say('built on the bench')} \u00b7 ${parts}`, line: say('{name}, built on the bench: {parts}', { name, parts }), phrase: say('the {thing}', { thing: result }), origin: no ? say('built on the bench in chapter {n}', { n: no }) : say('built on the bench'), parts };
  }
  const title = String((chapter && chapter.title) || '').replace(/\s*\(on the bench\)\s*$/i, '').trim();
  const name = no ? say('Sub-assembly from chapter {n}', { n: no }) : say('Sub-assembly');
  const quoted = title ? say('\u201c{title}\u201d', { title }) : '';
  return { named: false, name, kind: (quoted ? quoted + ' \u00b7 ' : '') + parts, line: `${name}${quoted ? ', ' + quoted : ''}: ${parts}`, phrase: no ? say('the sub-assembly from chapter {n}', { n: no }) : say('the sub-assembly'), origin: quoted, parts };
}

/**
 * A writer for the steps file that keeps the file as it was loaded wherever nothing changed, so that a save changes only
 * the lines of the steps that were edited and a text comparison of before and after stays useful.
 *   - indent and line ends are those of the loaded file (as the planner writes it);
 *   - a step whose content is unchanged is written with the very lines it was loaded from (the planner writes 0.0 where
 *     JavaScript would write 0), and so is everything before and after the steps but the lines that were changed;
 *   - the result is read back and compared with the document before it is used; if that fails, or the file has another
 *     layout (lists on one line, as stringifySteps writes them), the plain form is written instead.
 */
export function writerFor(text, doc) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const body = text.replace(/\r\n/g, '\n');
  const m = /^\{\n([ \t]+)"/.exec(body);
  if (!m) return stringifySteps;
  const indent = m[1];
  const plain = (d) => JSON.stringify(d, null, indent);
  const orig = body.replace(/\n+$/, '').split('\n');
  let gen;
  try { gen = plain(doc).split('\n'); } catch { return stringifySteps; }
  if (gen.length !== orig.length) return stringifySteps;
  const finish = (s) => s.replace(/\n/g, eol) + (body.endsWith('\n') ? eol : '');
  const asLoaded = (now, was, lines) => {      // the lines before and after what was changed, as they were loaded
    const n = Math.min(now.length, was.length);
    let a = 0, z = 0;
    while (a < n && now[a] === was[a]) a++;
    while (z < n - a && now[now.length - 1 - z] === was[was.length - 1 - z]) z++;
    return [...lines.slice(0, a), ...now.slice(a, now.length - z), ...lines.slice(lines.length - z)];
  };
  const stepsLine = indent + '"steps": [';
  const start = gen.indexOf(stepsLine);
  const kept = new WeakMap();                  // step object -> { json, lines }: how it was loaded
  let frame = null;
  if (start >= 0 && Array.isArray(doc.steps) && doc.steps.every((s) => s && typeof s === 'object')) {
    let at = start + 1;
    for (const s of doc.steps) {
      const n = plain(s).split('\n').length;
      const lines = orig.slice(at, at + n);
      lines[n - 1] = lines[n - 1].replace(/,$/, '');
      kept.set(s, { json: JSON.stringify(s), lines });
      at += n;
    }
    frame = { head: gen.slice(0, start + 1), headOrig: orig.slice(0, start + 1), tail: gen.slice(at), tailOrig: orig.slice(at) };
  }
  return (d) => {
    const simple = plain(d);
    if (!frame || !Array.isArray(d.steps)) return finish(simple);
    try {
      const g = simple.split('\n');
      const s0 = g.indexOf(stepsLine);
      if (s0 < 0) return finish(simple);
      const head = g.slice(0, s0 + 1);
      const out = asLoaded(head, frame.head, frame.headOrig);
      let at = s0 + 1;
      d.steps.forEach((s, k) => {
        const n = plain(s).split('\n').length;
        const was = s && typeof s === 'object' ? kept.get(s) : null;
        if (was && was.json === JSON.stringify(s)) out.push(...was.lines.slice(0, -1), was.lines[was.lines.length - 1] + (k === d.steps.length - 1 ? '' : ','));
        else out.push(...g.slice(at, at + n));
        at += n;
      });
      out.push(...asLoaded(g.slice(at), frame.tail, frame.tailOrig));
      const built = out.join('\n');
      if (JSON.stringify(JSON.parse(built)) === JSON.stringify(d)) return finish(built);
    } catch { /* fall through to the plain form */ }
    return finish(simple);
  };
}

/** JSON with one item per line, but short lists of numbers and ids kept on one line, so diffs stay readable. */
export function stringifySteps(doc) {
  const flat = (v) => Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object');
  const fmt = (v, ind) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) {
      if (!v.length) return '[]';
      if (flat(v)) return '[' + v.map((x) => JSON.stringify(x)).join(', ') + ']';
      return '[\n' + v.map((x) => ind + '  ' + fmt(x, ind + '  ')).join(',\n') + '\n' + ind + ']';
    }
    const keys = Object.keys(v).filter((k) => v[k] !== undefined);
    if (!keys.length) return '{}';
    return '{\n' + keys.map((k) => ind + '  ' + JSON.stringify(k) + ': ' + fmt(v[k], ind + '  ')).join(',\n') + '\n' + ind + '}';
  };
  return fmt(doc, '') + '\n';
}
