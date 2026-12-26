// Questions for the owner, shown in review mode. No three.js here: data in, DOM out.
//
// The planner writes review/questions.json beside the steps file; the owner's answers go to review/answers.json,
// which the planner reads at its next run and never writes:
//   questions  { version: 2, questions: [ { id, priority 1..4, topic, question, options[2..5], proposed (index or null),
//                steps[], why, state "open" | "applied" | "not applied", state_note,
//                effect: { serious_before, serious_after, added: [ { step, flag } ], removed: [ ... ] } } ] }
// "effect" is there only when the owner's answer changed the serious doubts of the plan. More of them after than before
// is shown as a warning: on the question, in the list at the top of the view, and with the steps that got a new doubt.
//   answers    { version: 1, answers: { "<question id>": { option (index or null), option_text, text, at } } }
// Question files of an older form (no "version": 2, ids q01.., a "not_asked_for_lack_of_room" list) are shown as far
// as they go: their questions can be answered, the list that was cut is shown without answer fields.

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const str = (x) => (typeof x === 'string' ? x : x == null ? '' : String(x));

/** Headings of the Questions view, by priority. 9 and 10 are for files that carry no priority. */
export const HEADINGS = [
  [1, 'A step cannot be done as shown'],
  [2, 'How the manual is built up'],
  [3, 'Names, screw sizes, heads and tools'],
  [4, 'How it is shown'],
  [9, 'Questions'],
  [10, 'Left out of this file for lack of room'],
];
const MAX_STEPS = 12;
const SERIOUS = /^(BLOCKED|CANNOT REACH|CLOSED IN|NOT HELD):\s*/;
const SERIOUS_WORDS = { 'BLOCKED': 'No free way in', 'CANNOT REACH': 'Cannot be reached', 'CLOSED IN': 'Closed in', 'NOT HELD': 'Not held' };

/** What an answer did to the serious doubts of the plan, or null: { before, after, added, removed, worse }. */
function readEffect(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  const num = (x) => (Number.isFinite(x) && x >= 0 ? x : null);
  const list = (a) => (Array.isArray(a) ? a.filter((x) => x && typeof x === 'object' && typeof x.step === 'string').map((x) => ({ step: x.step, flag: str(x.flag) })) : []);
  const before = num(e.serious_before), after = num(e.serious_after);
  const added = list(e.added), removed = list(e.removed);
  if (before === null && after === null && !added.length && !removed.length) return null;
  return { before, after, added, removed, worse: before !== null && after !== null && after > before };
}

/** A questions file of either form as a plain list: [{ id, group, topic, question, options, proposed, steps, why, state, note }]. */
export function readQuestions(doc) {
  const list = [];
  const seen = new Set();
  const one = (q, group) => {
    if (!q || typeof q !== 'object') return;
    let id = typeof q.id === 'string' && q.id ? q.id : null;
    if (id && seen.has(id)) id = null;                 // a second question with the same id cannot be answered apart
    if (id) seen.add(id);
    list.push({
      id,
      group: group || ([1, 2, 3, 4].includes(q.priority) ? q.priority : 9),
      topic: str(q.topic),
      question: str(q.question) || '(the file gives no text for this question)',
      options: Array.isArray(q.options) ? q.options.map(str) : [],
      proposed: Number.isInteger(q.proposed) ? q.proposed : null,
      steps: Array.isArray(q.steps) ? q.steps.filter((s) => typeof s === 'string') : [],
      why: str(q.why),
      state: q.state === 'applied' || q.state === 'not applied' ? q.state : 'open',
      note: str(q.state_note),
      effect: readEffect(q.effect),
    });
  };
  for (const q of (doc && Array.isArray(doc.questions) ? doc.questions : [])) one(q, 0);
  for (const q of (doc && Array.isArray(doc.not_asked_for_lack_of_room) ? doc.not_asked_for_lack_of_room : [])) one({ ...q, id: null }, 10);
  return { list, old: !(doc && doc.version === 2) };
}

export const isAnswered = (a) => !!a && typeof a === 'object' && (Number.isInteger(a.option) || (typeof a.text === 'string' && a.text.trim() !== ''));

export class Questions {
  /**
   * doc: the questions file. answersDoc: the answers file as loaded, or null when there is none.
   * hooks: stepLabel(id) -> { n, title } or null; jump(stepId, question); changed()
   */
  constructor(doc, answersDoc, hooks) {
    const r = readQuestions(doc);
    this.list = r.list;
    this.old = r.old;
    this.about = str(doc && doc.about);
    this.hooks = hooks;
    this.byId = new Map(this.list.filter((q) => q.id).map((q) => [q.id, q]));
    this.answers = {};
    this.extra = {};                                   // fields of the answers file this page does not know: written back as they came
    if (answersDoc && typeof answersDoc === 'object') {
      for (const [k, v] of Object.entries(answersDoc)) if (k !== 'answers' && k !== 'version') this.extra[k] = v;
      if (answersDoc.answers && typeof answersDoc.answers === 'object') for (const [k, v] of Object.entries(answersDoc.answers)) this.answers[k] = v;
    }
    this.touched = new Set();                          // answered or changed in this session
    this.changed = false;
    this.cards = new Map();
  }

  count() {
    let answered = 0;
    for (const q of this.byId.values()) if (isAnswered(this.answers[q.id])) answered++;
    return { total: this.byId.size, answered };
  }

  /** The questions about a step, and those whose answer brought the step a new serious doubt. */
  forStep(stepId) { return this.list.filter((q) => q.steps.includes(stepId) || (q.effect && q.effect.added.some((x) => x.step === stepId))); }

  /** The questions whose answer left the plan with more serious doubts than it had before. */
  worse() { return this.list.filter((q) => q.effect && q.effect.worse); }

  /** A button that shows a step and offers the way back to the question, or its id in words when the plan has no such step. */
  stepLink(id, q) {
    const lab = this.hooks.stepLabel(id);
    if (!lab) return el('span', 'qNoStep', id + ' (not in this plan)');
    const b = el('button', null, `${lab.n} \u00b7 ${lab.title || id}`);
    b.type = 'button';
    b.title = 'Show this step; "Back to the question" brings you here again';
    b.addEventListener('click', () => this.hooks.jump(id, q));
    return b;
  }

  /** What the answer to q did to the serious doubts: a warning when there are more of them than before. */
  effectBox(q) {
    const e = q.effect;
    const box = el('div', 'qEffect' + (e.worse ? ' worse' : ''));
    const n = (x) => `${x} serious doubt${x === 1 ? '' : 's'}`;
    const counts = e.before !== null && e.after !== null;
    let head;
    if (e.worse) head = `Your answer made the plan worse: ${n(e.after)} in this plan, ${e.before} before your answer.`;
    else if (counts && e.after < e.before) head = `Your answer took doubts away: ${n(e.after)} in this plan, ${e.before} before your answer.`;
    else head = 'Your answer changed the serious doubts of the plan' + (counts ? `: ${n(e.after)} in this plan, ${e.before} before your answer.` : '.');
    box.append(el('b', null, head));
    const part = (title, items) => {
      if (!items.length) return;
      box.append(el('span', 'qEffHead', title));
      const ul = el('ul');
      for (const x of items.slice(0, MAX_STEPS)) {
        const li = el('li');
        const m = SERIOUS.exec(x.flag);
        li.append(this.stepLink(x.step, q));
        if (x.flag) li.append(el('span', 'qEffFlag', m ? `${SERIOUS_WORDS[m[1]]}: ${x.flag.slice(m[0].length)}` : x.flag));
        ul.append(li);
      }
      if (items.length > MAX_STEPS) ul.append(el('li', null, `and ${items.length - MAX_STEPS} more`));
      box.append(ul);
    };
    part(e.added.length === 1 ? 'New doubt, on this step:' : 'New doubts, on these steps:', e.added);
    part(e.removed.length === 1 ? 'Gone:' : 'Gone:', e.removed);
    if (e.worse) box.append(el('span', 'qEffHint', 'Look at these steps. If the answer is right, the steps need another order: say so in a rule or move them; if not, change the answer and rebuild the plan.'));
    return box;
  }

  /** Answers that belong to no question of this file: kept in the answers file, shown at the end. */
  orphans() { return Object.keys(this.answers).filter((id) => !this.byId.has(id)); }

  /** What to show as the state of a question: the planner's verdict of its last run, or that the answer is newer than that run. */
  stateOf(q) {
    const has = q.id ? isAnswered(this.answers[q.id]) : false;
    if (q.id && this.touched.has(q.id)) {
      return has
        ? { cls: 'new', text: 'answered, not planned yet', note: 'Changed here. Save, then rebuild the plan: the planner reads your answer at its next run.' }
        : { cls: 'open', text: 'open', note: '' };
    }
    if (q.state === 'applied') return { cls: 'applied', text: 'applied in this plan', note: q.note };
    if (q.state === 'not applied') return { cls: 'notapplied', text: 'not applied', note: q.note || 'The planner gave no reason.' };
    if (has) return { cls: 'new', text: 'answered, not planned yet', note: 'The planner reads your answer at its next run.' };
    return { cls: 'open', text: 'open', note: '' };
  }

  set(q, patch) {
    const old = this.answers[q.id] && typeof this.answers[q.id] === 'object' ? this.answers[q.id] : {};
    const a = { ...old, option: Number.isInteger(old.option) ? old.option : null, text: str(old.text), ...patch };
    a.option_text = Number.isInteger(a.option) ? str(q.options[a.option]) : '';
    a.at = new Date().toISOString();
    const { option, option_text, text, at, ...rest } = a;
    if (isAnswered(a)) this.answers[q.id] = { option, option_text, text, at, ...rest }; else delete this.answers[q.id];
    this.touched.add(q.id);
    this.changed = true;
    this.refresh(q);
    this.hooks.changed();
  }

  /** The answers file as text. */
  text() {
    return JSON.stringify({ version: 1, ...this.extra, answers: this.answers }, null, 1) + '\n';
  }

  refresh(q) {
    const card = this.cards.get(q);
    if (!card) return;
    const st = this.stateOf(q);
    const chip = card.querySelector('.qState');
    chip.className = 'qState ' + st.cls;
    chip.textContent = st.text;
    const note = card.querySelector('.qNote');
    note.textContent = st.note;
    note.hidden = !st.note;
    card.dataset.state = st.cls;
  }

  cardOf(q) { return this.cards.get(typeof q === 'string' ? this.byId.get(q) : q) || null; }

  card(q, n) {
    const a = q.id ? this.answers[q.id] : null;
    const art = el('article', 'q');
    if (q.id) art.dataset.id = q.id;
    const top = el('div', 'qTop');
    top.append(el('span', 'qTopic', q.topic || 'question'), el('span', 'qState'));
    if (q.effect && q.effect.worse) top.append(el('span', 'qWorse', 'made the plan worse'));
    const h = el('h4', null, q.question);
    h.id = 'qh' + n;
    art.setAttribute('aria-labelledby', h.id);
    art.append(top, h);
    if (q.why) art.append(el('p', 'qWhy', 'Why it is asked: ' + q.why));

    if (q.id) {
      const set = el('fieldset');
      set.append(el('legend', 'sr', 'Your answer'));
      // an answer given to an earlier form of the question: say so instead of ticking another option
      const stale = a && Number.isInteger(a.option) && str(a.option_text) !== '' && str(q.options[a.option]) !== str(a.option_text);
      const radio = (value, text, now) => {
        const lab = el('label', 'qOpt');
        const inp = el('input');
        inp.type = 'radio';
        inp.name = 'q' + n;
        inp.value = String(value);
        inp.checked = value === null ? !(a && Number.isInteger(a.option)) || stale : !!a && a.option === value && !stale;
        inp.addEventListener('change', () => { if (inp.checked) this.set(q, { option: value }); });
        lab.append(inp, el('span', null, text));
        if (now) lab.append(el('span', 'qNow', 'the plan shows this now'));
        return lab;
      };
      q.options.forEach((o, k) => set.append(radio(k, o, k === q.proposed)));
      if (q.options.length) set.append(radio(null, 'No choice', false));
      art.append(set);
      if (q.options.length && q.proposed === null) art.append(el('p', 'qHint', 'The plan shows none of these options now.'));
      if (stale) art.append(el('p', 'qHint', `The options changed since you answered. Your saved answer was: "${str(a.option_text)}". Choose again, or it stays as it is in the answers file.`));
      const lab = el('label', 'qText');
      lab.append(el('span', null, 'In your own words (optional)'));
      const ta = el('textarea');
      ta.rows = 2;
      ta.value = a && typeof a.text === 'string' ? a.text : '';
      ta.addEventListener('input', () => this.set(q, { text: ta.value }));
      lab.append(ta);
      art.append(lab);
    } else if (q.options.length) {
      const ul = el('ul', 'qPlain');
      q.options.forEach((o, k) => ul.append(el('li', null, o + (k === q.proposed ? ' (the plan shows this now)' : ''))));
      art.append(ul);
    }
    if (!q.id) art.append(el('p', 'qHint', 'This entry has no id in the file, so an answer could not be matched to it. Rebuild the plan to get it as a question you can answer.'));
    art.append(el('p', 'qNote'));
    if (q.effect) art.append(this.effectBox(q));

    if (q.steps.length) {
      const row = el('div', 'qSteps');
      row.append(el('span', null, q.steps.length === 1 ? 'Step:' : 'Steps:'));
      for (const id of q.steps.slice(0, MAX_STEPS)) {
        const lab = this.hooks.stepLabel(id);
        if (!lab) { row.append(el('span', 'qGone', id + ' (not in this plan)')); continue; }
        const b = el('button', null, `${lab.n} \u00b7 ${lab.title || id}`);
        b.type = 'button';
        b.title = 'Show this step; "Back to the question" brings you here again';
        b.addEventListener('click', () => this.hooks.jump(id, q));
        row.append(b);
      }
      if (q.steps.length > MAX_STEPS) row.append(el('span', 'qGone', `and ${q.steps.length - MAX_STEPS} more`));
      art.append(row);
    }
    this.cards.set(q, art);
    this.refresh(q);
    return art;
  }

  /** Build the whole view into root. */
  render(root) {
    this.cards.clear();
    root.replaceChildren();
    let n = 0;
    const worse = this.worse();
    if (worse.length) {                                // the answers that cost something come first, each a link to its question
      const sum = el('div', 'qWorseSum');
      sum.setAttribute('role', 'alert');
      sum.append(el('b', null, worse.length === 1 ? 'One of your answers made the plan worse: it has more serious doubts than before.' : `${worse.length} of your answers made the plan worse: it has more serious doubts than before.`));
      for (const q of worse) {
        const b = el('button', null, `${q.question}  (${q.effect.before} \u2192 ${q.effect.after})`);
        b.type = 'button';
        b.addEventListener('click', () => {
          const card = this.cards.get(q);
          if (!card) return;
          for (const c of this.cards.values()) c.classList.remove('here');
          card.classList.add('here');
          card.scrollIntoView({ block: 'start' });
          (card.querySelector('.qEffect button, input, textarea') || card).focus({ preventScroll: true });
        });
        sum.append(b);
      }
      root.append(sum);
    }
    if (this.old) root.append(el('p', 'qOld', 'This questions file has an older form (no priorities, ids such as q01). Answers are saved under those ids, which may not survive the next plan: rebuild the plan first if you can.'));
    for (const [group, head] of HEADINGS) {
      const qs = this.list.filter((q) => q.group === group);
      if (!qs.length) continue;
      const sec = el('section', 'qGroup');
      sec.append(el('h3', null, `${head} (${qs.length})`));
      for (const q of qs) sec.append(this.card(q, n++));
      root.append(sec);
    }
    if (!this.list.length) root.append(el('p', 'qHint', 'The questions file holds no questions.'));
    const gone = this.orphans();
    if (gone.length) {
      const sec = el('section', 'qGroup');
      sec.append(el('h3', null, `Answers to questions that are no longer asked (${gone.length})`));
      sec.append(el('p', 'qHint', 'They stay in the answers file. The planner lists them in plan_report.json under "answers_without_question".'));
      const ul = el('ul', 'qPlain');
      for (const id of gone) {
        const a = this.answers[id] || {};
        ul.append(el('li', null, `${id}: ${[str(a.option_text), str(a.text)].filter(Boolean).join(' / ') || '(empty)'}`));
      }
      sec.append(ul);
      root.append(sec);
    }
  }
}
