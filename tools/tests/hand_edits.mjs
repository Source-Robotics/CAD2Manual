// Steps files as an owner could leave them after some changes by hand, for the tests of the edits (test_edit.mjs) and to try
// the planner on (plan_steps.py --as-it-stands): random edits, made with the same functions the page and the command line use.
//
//   node tools/tests/hand_edits.mjs <work folder> <out.json> [how many] [seed]
//
// Writes [{ edits: [...], doc }] to out.json. The work folder is only read. Edits that are refused are left out.
import fs from 'node:fs';
import path from 'node:path';
import { started } from '../../player/serve.mjs';
import { applyEdit, modelOf, Refused } from '../../player/src/edit.js';

/** Numbers that look random and are the same for the same seed. */
export function numbers(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const KINDS = ['move', 'move', 'move', 'up', 'down', 'move two', 'chapter', 'rename', 'parts before', 'parts after', 'parts to', 'own step', 'split', 'merge', 'merge', 'add', 'remove', 'way', 'set', 'approve'];

/** One random edit for this file. near: the steps mostly move to a place not far away, as an owner would do it. */
export function randomEdit(doc, rnd, kinds = KINDS) {
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const S = doc.steps, i = Math.floor(rnd() * S.length), s = S[i];
  const units = s.parts.flatMap((p) => p.units);
  const some = () => { const file = pick(units); const n = 1 + Math.floor(rnd() * Math.min(4, units.length)); return [...new Set([file, ...Array.from({ length: n - 1 }, () => pick(units))])]; };
  const near = () => S[Math.max(0, Math.min(S.length - 1, i + Math.round((rnd() - 0.5) * (rnd() < 0.7 ? 8 : 80))))].id;
  switch (pick(kinds)) {
    case 'move': return { do: 'move', step: s.id, [rnd() < 0.5 ? 'after' : 'before']: near() };
    case 'up': return { do: 'move', step: s.id, to: 'up' };
    case 'down': return { do: 'move', step: s.id, to: 'down' };
    case 'move two': return { do: 'move', steps: [s.id, S[Math.min(S.length - 1, i + 1)].id], after: near() };
    case 'chapter': return { do: 'move chapter', chapter: pick(doc.chapters).id, [rnd() < 0.5 ? 'after' : 'before']: pick(doc.chapters).id };
    case 'rename': return { do: 'rename chapter', chapter: pick(doc.chapters).id, title: 'Chapter named by hand ' + Math.floor(rnd() * 1000) };
    case 'parts before': return units.length ? { do: 'parts', units: some(), from: s.id, to: S[Math.max(0, i - 1)].id } : null;
    case 'parts after': return units.length ? { do: 'parts', units: some(), from: s.id, to: S[Math.min(S.length - 1, i + 1)].id } : null;
    case 'parts to': return units.length ? { do: 'parts', units: some(), from: s.id, to: near() } : null;
    case 'own step': return units.length ? { do: 'parts', units: some(), from: s.id, new: rnd() < 0.5 ? 'before' : 'after', title: 'A step of its own' } : null;
    case 'split': return { do: 'split', step: s.id };
    case 'merge': return { do: 'merge', step: s.id };
    case 'add': return { do: 'add', after: s.id, title: 'Check that it turns freely', text: 'Turn it by hand.' };
    case 'remove': { const none = S.filter((x) => !x.parts.length); return none.length ? { do: 'remove', step: pick(none).id } : null; }
    case 'way': return units.length ? pick([{ do: 'way', step: s.id, flip: true }, { do: 'way', step: s.id, axis: pick(['x', '-x', 'y', '-y', 'z', '-z']) }, { do: 'way', step: s.id, distance: 60 + Math.floor(rnd() * 100) }]) : null;
    case 'set': return { do: 'set', step: s.id, title: 'Named by hand ' + Math.floor(rnd() * 1000) };
    default: return { do: 'approve', step: s.id };
  }
}

/** A file after up to n random edits: { edits, doc }. */
export function randomFile(doc, model, rnd, n, kinds) {
  const edits = [];
  for (let tries = 0; edits.length < n && tries < n * 6; tries++) {
    const edit = randomEdit(doc, rnd, kinds);
    if (!edit) continue;
    try { const r = applyEdit(doc, edit, model); if (r.same) continue; doc = r.doc; edits.push(edit); } catch (e) { if (!(e instanceof Refused)) throw Object.assign(e, { edit }); }
  }
  return { edits, doc };
}

if (started(import.meta.url)) {
  const [work, out, n = '40', seed = '1'] = process.argv.slice(2);
  const doc = JSON.parse(fs.readFileSync(path.join(work, 'steps.json'), 'utf8'));
  const model = modelOf(JSON.parse(fs.readFileSync(path.join(work, 'model', 'parts.json'), 'utf8')));
  const rnd = numbers(parseInt(seed, 10));
  const files = Array.from({ length: parseInt(n, 10) }, (_, k) => randomFile(doc, model, rnd, 1 + (k % 7)));
  fs.writeFileSync(out, JSON.stringify(files));
  console.log(`${files.length} files, ${files.reduce((a, f) => a + f.edits.length, 0)} edits`);
}
