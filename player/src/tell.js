// "Report a problem" ("report" in the steps file, see about.js): a link under the step that opens the place where the
// maker wants to hear of it, with the step filled in, and one to a chat, which takes no text from an address: that one copies the
// text first. Nothing is sent by this page: the reader sees the text over there, writes what is wrong and sends it, or does not.
// The text is for the maker: it is in the language of the manual, whatever the reader reads in, and says which language that was.
import { addressOf, dateOfManual, reportAddress, reportOf } from './about.js';
import { day, language, nameHere, say } from './lang.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** What is filled in. at: { doc, id, n, of, title, manual, page, lang }: the step, its number of how many, the name of the manual, the page's own address, and the code of the translation that is read, '' for none. */
export function tellOf({ doc, id, n, of, title, manual, page, lang = '' }) {
  return {
    title: title ? say('Step {n}: {title}', { n, title }) : say('Step {n}', { n }),
    text: [
      ...(manual ? [say('Manual: {title}', { title: manual })] : []),
      title ? say('Step {n} of {all}: {title}', { n, all: of, title }) : say('Step {n} of {all}', { n, all: of }),
      addressOf(doc, id, lang) || (id ? `${page.split('#')[0]}#step=${encodeURIComponent(id)}` : page.split('#')[0]),
      ...(dateOfManual(doc) ? [say('Manual updated {day}', { day: day(dateOfManual(doc)) })] : []),
      ...(lang ? [say('Read in {language}', { language: nameHere(lang) })] : []),
      '',
      say('What is wrong:'),
      '',
    ].join('\n'),
  };
}

/** Put a text on the clipboard. -> a promise: did it work? The old way first: it is done before the new tab takes the focus away, and it
 * also works on a page that does not come over https, such as the one a tablet at the bench gets from the PC beside it. */
export async function copyText(text) {
  const t = el('textarea', 'sr'), had = document.activeElement;
  t.value = text; t.readOnly = true;
  document.body.append(t);
  t.select();
  let done = false;
  try { done = document.execCommand('copy'); } catch { /* not in this browser */ }
  t.remove();
  if (had && had.focus) had.focus({ preventScroll: true });
  if (done) return true;
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export class Tell {
  /** box: the place under the step. now(): the step on screen, as tellOf() wants it; asWritten(run): what run says is in the language of the manual */
  constructor(box, now, asWritten = (run) => run()) {
    this.box = box;
    this.now = now;
    this.text = () => asWritten(() => tellOf(this.now()));
    const a = (then) => { const x = el('a'); x.target = '_blank'; x.rel = 'noopener'; x.addEventListener('click', then); return x; };
    this.site = a(() => this.show());              // once more at the click: the address is the one of the step on screen now
    this.chat = a(() => this.copy());
    this.said = el('span');
    this.said.setAttribute('role', 'status');
    box.append(this.site, this.chat, this.said);
  }

  /** The links for the step on screen. Without "report" in the steps file there is nothing. */
  show() {
    const at = this.now(), r = reportOf(at.doc);
    this.box.hidden = !r;
    if (!r) return;
    const { title, text } = this.text();
    this.site.hidden = !r.url;
    this.chat.hidden = !r.chat;
    if (r.url) { this.site.href = reportAddress(r.url, title, text); this.site.textContent = r.text || say('Report a problem'); }
    if (r.chat) { this.chat.href = r.chat.url; this.chat.textContent = r.chat.text || say('Ask in the chat'); }
    const of = `${at.id} ${language()}`;
    if (this.of !== of) { this.of = of; this.said.textContent = ''; }
  }

  /** The chat opens as every link does, whatever becomes of the copy. */
  async copy() {
    this.show();
    const at = this.now();
    this.said.textContent = '';
    const done = await copyText(this.text().text);
    if (this.now().id === at.id) this.said.textContent = done ? say('The step is copied. Paste it in the chat.') : say('Nothing could be copied. Say that it is step {n}.', { n: at.n });
  }
}
