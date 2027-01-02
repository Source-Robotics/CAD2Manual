// The language a reader reads in: which one it is when the page opens, and the tables it takes (lang.js says what is in them).
//
// The address comes first (?lang=de), then what this reader has chosen before, for all manuals of this address, then the languages of the
// browser, then the language of the manual. A translation that nobody has checked is never taken because of the browser alone: the
// cover offers it, in that language, and the reader decides. A picture for a tool (?capture=1) and one step in another web page
// (?embed=1) go by their address only: what they show must not depend on who looks.
//
// The review has one language, the one the steps file is written in, and English around it: what is changed there is the original.
import { isCode, languageFor, languagesOf, say, speak, speaking } from './lang.js';
import { fetchJson } from './model.js';

/** What this reader has chosen, as the other settings (settings.js), but beside them: "Back to normal" is about the look of the page. */
const KEY = 'manual.language';
export const chosen = {      // write: -> is it remembered?
  read() { try { const c = localStorage.getItem(KEY); return isCode(c) ? c : ''; } catch { return ''; } },
  write(code) { try { localStorage.setItem(KEY, code); return true; } catch { return false; } },
};

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
/** The code somebody wrote into an address, as it is written in the files: "DE" is "de", "pt-br" and "pt_BR" are "pt-BR". '' when it is none. */
const codeOf = (text) => { try { const [c] = Intl.getCanonicalLocales(String(text || '').replace(/_/g, '-')); return isCode(c) ? c : ''; } catch { return ''; } };

export class Languages {
  /**
   * doc: the steps file as it is written. page, steps: the addresses that the two tables lie beside, in a folder lang. there: the codes
   * of the tables of the interface this page was built with: no other is asked for. only: the address alone decides (capture, embed);
   * tool: a language that the manual does not offer yet is tried too, and one that cannot be loaded is an error
   */
  constructor(doc, { page, steps, there = [], asked = '', only = false, tool = false }) {
    Object.assign(this, languagesOf(doc), { page, steps, there, asked: codeOf(asked), only, tool });
    if (tool && asked && !this.asked) throw new Error(`"${asked}" is not the code of a language, such as "de"`);
    if (tool && this.asked && !this.all.includes(this.asked)) this.all.push(this.asked);
    this.loaded = new Map();                       // code -> a promise of its tables
    this.now = { code: this.own, ui: null, manual: null };
    this.written = this.now;                       // those of the language of the manual: the interface only
    this.offer = null;                             // a translation that the browser asks for and nobody has checked
    this.failed = '';                              // the language that could not be loaded when it was wanted last
    this.forgets = false;                          // this browser does not remember what was chosen: the address has to say it
  }

  /** Is a translation shown, and has somebody who knows the language and the machine read it? Only a table that says so counts as checked. */
  get translated() { return this.now.code !== this.own; }
  get unchecked() { return this.translated && this.now.manual.checked !== true; }
  /** The code for an address: '' for the language of the manual, which needs none. */
  get code() { return this.translated ? this.now.code : ''; }

  /** The tables of a language: { code, ui, manual }. Without one for the interface that stays English; without the one of the manual there is no translation. */
  tables(code) {
    if (!this.loaded.has(code)) this.loaded.set(code, this.load(code).catch((e) => { this.loaded.delete(code); throw e; }));      // the next try asks again
    return this.loaded.get(code);
  }
  async load(code) {
    const get = async (base, name) => {
      const url = new URL(`lang/${name}.json`, base).href, { json } = await fetchJson(url);
      if (!isObject(json) || !isObject(json.texts)) throw new Error(`${url} has no "texts"`);
      return json;
    };
    const near = languageFor([code], { own: '', all: this.there });      // "de-AT" speaks with the table "de"
    const [ui, manual] = await Promise.all([
      near ? get(this.page, near).catch((e) => { if (this.tool) throw e; console.warn('language: ' + e.message); return null; }) : null,
      code === this.own ? null : get(this.steps, code),
    ]);
    return { code, ui, manual };
  }

  /** The page opens: which language is it? */
  async start() {
    const of = (list) => languageFor(list.filter(Boolean), { own: '', all: this.all });
    this.now = this.written = await this.tables(this.own);
    const byBrowser = this.only ? '' : of(navigator.languages || [navigator.language]), want = of([this.asked]) || (this.only ? '' : of([chosen.read()]));
    if (want) { await this.to(want); return; }
    if (!byBrowser || byBrowser === this.own) return;
    const t = await this.tables(byBrowser).catch((e) => { console.warn('language: ' + e.message); return null; });      // nobody has asked for it: nothing is said on the page
    if (t && t.manual.checked === true) this.now = t; else this.offer = t;
  }

  /** From now on this language, when its tables can be had. -> did it work? */
  async to(code) {
    const turn = this.turn = {};                   // pressed twice: the last one counts
    try {
      const t = await this.tables(code);
      if (this.turn !== turn) return false;
      this.now = t;
      this.failed = '';
      this.offer = null;
      return true;
    } catch (e) {
      if (this.tool) throw e;
      console.warn('language: ' + e.message);
      if (this.turn === turn) this.failed = code;
      return false;
    }
  }

  // Days and numbers go with the sentences they stand in: without a table of the interface those are English
  /** Everything is said in this language from here on. */
  speak() { const { code, ui, manual } = this.now; speak(ui ? code : 'en', ui, manual); }
  /** For a moment in another one: a translation that is offered says so itself. -> what run gives */
  sayIn({ code, ui, manual }, run) { return speaking(ui ? code : 'en', ui, manual, run); }
  /** What is meant for the maker of the manual is said in the language of the manual. */
  asWritten(run) { return this.sayIn(this.written, run); }
}

/**
 * The texts that stand in index.html, without those of the review (data-review): [{ node, at, text }], at: the name of the attribute, '' for
 * the text of a node. They are read before anything is written over them, so that the page can change its language as often as somebody
 * likes (sayFixed). It uses nothing from outside: tools/test_lang.mjs runs it in a page of its own.
 */
export function fixedTexts(root, names = ['aria-label', 'title', 'placeholder', 'alt']) {
  const all = [];
  const walk = (e) => {
    if (e.hasAttribute('data-review')) return;
    for (const at of names) if ((e.getAttribute(at) || '').trim()) all.push({ node: e, at, text: e.getAttribute(at) });
    for (const c of e.childNodes) { if (c.nodeType === 1) walk(c); else if (c.nodeType === 3 && c.nodeValue.trim()) all.push({ node: c, at: '', text: c.nodeValue.trim() }); }
  };
  walk(root);
  return all;
}
/** What the page writes over one of them itself it has to say again after this. */
export function sayFixed(list) {
  for (const { node, at, text } of list) if (at) node.setAttribute(at, say(text)); else node.nodeValue = node.nodeValue.replace(/\S[\s\S]*\S|\S/, () => say(text));      // the blanks round it stay
}
