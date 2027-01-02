// Runs in the page that tools/make_pdf.mjs prints. Turns the long list of blocks in #flow into pages of paper.
//
// #flow holds bands (<section class="band">), each a run of blocks that are laid out in the same way:
//   data-cols="2"       the blocks of the band fill this many columns, top to bottom, left to right
//   data-head="..."     what the page header says while this band is on top of a page
//   data-newpage="1"    the band starts a new page
//   data-bare="1"       a page of its own without header, footer and margins (the cover)
//   data-need="25"      mm of free height the band needs to start on a page that is already in use
//   data-gap="2"        mm between the blocks of the band
//   data-least="2"      the band never leaves fewer blocks than this for a page of their own
//   data-again="..."    the heading over the blocks on every further page the band goes on to
//   data-tail="1"       the band after this one (the total of a list) never stands on a page without blocks of this one
// A block is never cut: one that does not fit goes to the next column or page. A block with data-keep="next"
// (a heading) never ends a column. The last page of a band with several columns is balanced.
// Afterwards every [data-pageref="<id>"] gets the number of the page that holds the element with that id.
//
// window.paginate(meta) -> { pages, where: { id: page }, heads: [header of each page], tall: [ids], tiny: [ids], blocks: [per page] }
window.paginate = function paginate(meta) {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const flow = document.getElementById('flow');
  const out = document.getElementById('pages');
  const probe = make('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;height:100mm;width:1mm';
  document.body.append(probe);
  const MM = probe.getBoundingClientRect().height / 100;
  probe.remove();
  const pages = [];
  const tall = [], tiny = [];               // blocks that are taller than a page, and steps whose photos had to get so small that nobody can read in them
  let page = null;

  /** A step with many photos: they get smaller until the step fits on a page. What it says is never cut for them. */
  function smallerPhotos(block, fits) {
    const photos = [...block.querySelectorAll('.photos figure')];
    for (const mm of photos.length ? [42, 34, 27, 21, 16] : []) {
      for (const f of photos) { f.style.maxWidth = `${mm * 1.6}mm`; f.querySelector('img').style.maxHeight = `${mm}mm`; }
      if (mm < 27 && !tiny.includes(block.id)) tiny.push(block.id);
      if (fits()) return true;
    }
    for (const c of photos.length ? block.querySelectorAll('.photos figcaption') : []) Object.assign(c.style, { fontSize: '6pt', display: '-webkit-box', webkitBoxOrient: 'vertical', webkitLineClamp: '2', overflow: 'hidden' });
    return photos.length > 0 && fits();
  }

  function newPage(head, bare) {
    const el = make('section', 'page' + (bare ? ' bare' : ''));
    const n = pages.length + 1;
    el.dataset.n = String(n);
    const body = make('div', 'body');
    if (!bare) {
      const h = make('header');
      h.append(make('span', 'ht', meta.title || ''), make('span', 'hc', head || ''));
      const f = make('footer');
      f.append(make('span', 'fl', meta.footLeft || ''), make('span', 'fm', meta.footMid || ''), make('span', 'fr', String(n)));
      el.append(h, body, f);
    } else el.append(body);
    out.append(el);
    page = { el, body, n, head: head || '', bare: !!bare };
    pages.push(page);
    return page;
  }

  // the smallest column height into which the groups fit, and where the columns then start
  function balance(colEls, cols) {
    const items = colEls.flatMap((c) => [...c.children]);
    if (items.length < 2) return;
    const gap = parseFloat(getComputedStyle(colEls[0]).rowGap) || 0;
    const groups = [];                       // a heading and the block after it stay together
    for (let i = 0; i < items.length; i++) {
      const g = { items: [items[i]], h: items[i].getBoundingClientRect().height };
      while (items[i].dataset.keep === 'next' && i + 1 < items.length) { i++; g.items.push(items[i]); g.h += gap + items[i].getBoundingClientRect().height; }
      groups.push(g);
    }
    const cut = (limit) => {
      const starts = [0];
      let y = 0;
      for (let i = 0; i < groups.length; i++) {
        const need = (y > 0 ? gap : 0) + groups[i].h;
        if (y > 0 && y + need > limit + 0.5) { starts.push(i); if (starts.length > cols) return null; y = groups[i].h; } else y += need;
      }
      return starts;
    };
    let lo = Math.max(...groups.map((g) => g.h)), hi = Math.max(...colEls.map((c) => c.getBoundingClientRect().height));
    if (!cut(hi)) return;
    for (let k = 0; k < 18 && hi - lo > 0.5; k++) { const mid = (lo + hi) / 2; if (cut(mid)) hi = mid; else lo = mid; }
    const starts = cut(hi);
    if (!starts) return;
    for (const c of colEls) c.replaceChildren();
    starts.forEach((s, c) => { for (let i = s; i < (c + 1 < starts.length ? starts[c + 1] : groups.length); i++) colEls[c].append(...groups[i].items); });
  }

  for (const band of [...flow.children]) {
    const cols = Math.max(1, parseInt(band.dataset.cols || '1', 10));
    const head = band.dataset.head || '';
    const blocks = [...band.children];
    if (!blocks.length) continue;
    if (band.dataset.bare === '1') { newPage(head, true).body.append(...blocks); continue; }
    const need = parseFloat(band.dataset.need || '0') * MM;
    if (!page || page.bare || band.dataset.newpage === '1') newPage(head);
    else {
      const last = page.body.lastElementChild;
      const free = page.body.clientHeight - (last ? last.offsetTop + last.offsetHeight + (parseFloat(getComputedStyle(page.body).rowGap) || 0) : 0);
      if (free < Math.max(need, 1)) newPage(head);
    }
    const least = parseInt(band.dataset.least || '0', 10);
    /** Does the next band still have its place under this one? */
    const tailFits = () => {
      const next = page.body.appendChild(band.nextElementSibling.cloneNode(true)), fits = next.offsetTop + next.offsetHeight <= page.body.clientHeight + 0.5;
      next.remove();
      return fits;
    };
    let k = 0, guard = 0;
    while (k < blocks.length) {
      if (++guard > 5000) throw new Error('paginate: no progress in the band "' + head + '"');
      const box = make('div', 'bandbox');
      for (const c of band.classList) if (c !== 'band') box.classList.add(c);
      if (band.dataset.gap) box.style.setProperty('--gap', band.dataset.gap + 'mm');
      const colEls = [];
      for (let c = 0; c < cols; c++) { const col = make('div', 'col'); box.append(col); colEls.push(col); }
      page.body.append(box);
      const fresh = k > 0 || box.offsetTop < 1;        // the band box is the first thing on this page, but for the heading that comes again
      const avail = page.body.clientHeight - box.offsetTop;
      const start = k;
      for (let c = 0; c < cols && k < blocks.length; c++) {
        const col = colEls[c];
        while (k < blocks.length) {
          col.append(blocks[k]);
          if (col.getBoundingClientRect().height <= avail + 0.5) { k++; continue; }
          const alone = fresh && c === 0 && [...col.children].slice(0, -1).every((b) => b.dataset.keep === 'next');
          if (alone && smallerPhotos(blocks[k], () => col.getBoundingClientRect().height <= avail + 0.5)) { k++; continue; }
          if (alone) { tall.push(blocks[k].id || blocks[k].className); k++; break; }      // taller than a page: it stays, and is reported
          blocks[k].remove();
          while (col.lastElementChild && col.lastElementChild.dataset.keep === 'next') { col.lastElementChild.remove(); k--; }
          break;
        }
      }
      if (k === start) { box.remove(); newPage(head); continue; }
      const all = k === blocks.length;
      if (all && cols > 1) balance(colEls, cols);
      // One last block on a page of its own is easily missed, and so is a total without its list: some more go along when as many stay.
      const along = !all ? Math.max(0, least - (blocks.length - k)) : band.dataset.tail && !tailFits() ? least : 0;
      if (along && k - start - along >= least) {
        for (let n = 0; n < along; n++) blocks[--k].remove();
        if (cols > 1) balance(colEls, cols);
      }
      if (k === blocks.length) break;
      newPage(head);
      if (band.dataset.again) {
        const again = make('div', 'bandbox'), col = make('div', 'col'), line = make('div', 'subhead');
        line.append(make('b', '', band.dataset.again)); col.append(line); again.append(col); page.body.append(again);
      }
    }
  }
  flow.remove();

  const where = {};
  for (const p of pages) for (const e of p.el.querySelectorAll('[id]')) where[e.id] = p.n;
  for (const e of document.querySelectorAll('[data-pageref]')) {
    const n = where[e.dataset.pageref];
    e.textContent = n ? String(n) : '?';
  }
  for (const p of pages) { const fr = p.el.querySelector('footer .fr'); if (fr) fr.textContent = `Page ${p.n} of ${pages.length}`; }
  return {
    pages: pages.length, where, heads: pages.map((p) => p.head), tall, tiny,
    blocks: pages.map((p) => p.el.querySelectorAll('.body .col > *, .body > *:not(.bandbox)').length),
    overflow: pages.filter((p) => !p.bare && p.body.scrollHeight > p.body.clientHeight + 1).map((p) => p.n),
  };
};
