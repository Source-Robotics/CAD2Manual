"""Check a manual made by tools/make_pdf.mjs, on the PDF itself, and turn pages of it back into pictures.

    python tools/print/check_pdf.py <manual.pdf> [--shots <dir>] [--dpi 100] [--pages 1,5,9] [--all]

Reads <manual>.json beside the PDF (what make_pdf.mjs says it made) and compares it with what is in the PDF:
  - the number of pages; no page is empty (text or pictures, and ink on the rendered page)
  - every step of the report appears exactly once, in order, on the page the report names: found by its big number
  - with a whole manual: every step of the steps file is there, and the counts of the parts list ("N x" on the
    "What you need" pages, read from the PDF text) add up to the units of the model (parts.json)
  - every picture the layout placed is in the PDF, and each has at least 200 dots per inch at its printed size
  - every font is embedded; the text of every page can be extracted (it is real text)
  - the contents: every line is a link, the link goes to the page the line prints, and the step is on that page
  - proposal marks: there when the report says proposal, absent otherwise
  - every page rendered in grey: none is blank, none has large dark areas (more than 10 % darker than 35 % grey)
    Whether the arriving parts can still be told apart in grey is not measured: look at the grey pictures of --shots.

--shots writes pages as PNG, in colour and in grey: a chosen set of at least 16 (cover, contents, both kinds of list
pages, a chapter opening, a screw step, a mount step, a step with an open doubt, a step with a see-through part,
the last page, and more spread over the file), or the pages given with --pages, or every page with --all.
Needs PyMuPDF (pip install pymupdf). Exit code 1 when a check fails.
"""
import json
import os
import re
import sys
import warnings

warnings.simplefilter("ignore")
try:
    import pymupdf  # noqa: E402
except ImportError:
    sys.exit("check_pdf: this check needs the package PyMuPDF: pip install pymupdf")


def main():
    args = sys.argv[1:]
    if not args or args[0].startswith("--"):
        print(__doc__)
        return 2
    pdf_path = os.path.abspath(args[0])

    def opt(name, default=None):
        return args[args.index(name) + 1] if name in args and args.index(name) + 1 < len(args) else default

    shots = opt("--shots")
    dpi = int(opt("--dpi", "100"))
    report_path = opt("--report", os.path.splitext(pdf_path)[0] + ".json")
    for f in (pdf_path, report_path):
        if not os.path.isfile(f):
            sys.exit("check_pdf: there is no file %s; make_pdf.mjs writes the PDF and the .json beside it" % f)
    with open(report_path, encoding="utf-8") as f:
        rep = json.load(f)
    doc = pymupdf.open(pdf_path)
    fails, notes = [], []

    def check(ok, text):
        (notes if ok else fails).append(("ok   " if ok else "FAIL ") + text)

    n_pages = doc.page_count
    check(n_pages == rep["pages"], f"pages: the PDF has {n_pages}, the report says {rep['pages']}")
    paper = {"A4": (595.276, 841.89), "Letter": (612.0, 792.0)}[rep["paper"]]
    sizes = {(round(p.rect.width), round(p.rect.height)) for p in doc}
    check(sizes == {(round(paper[0]), round(paper[1]))}, f"page size: {sorted(sizes)} points, {rep['paper']} is {round(paper[0])} x {round(paper[1])}")

    # ---------------------------------------------------------------- text of every page, big step numbers
    texts, big = [], []          # big: (page, number) for every span set in the size of a step number
    num_size = 17.0 if rep.get("compact") else 25.0
    for i, page in enumerate(doc, 1):
        d = page.get_text("dict")
        words = []
        for b in d["blocks"]:
            for line in b.get("lines", []):
                for sp in line["spans"]:
                    words.append(sp["text"])
                    if abs(sp["size"] - num_size) < 0.6 and re.fullmatch(r"\s*\d+\s*", sp["text"]):
                        big.append((i, int(sp["text"]), sp["bbox"][1]))
        texts.append(" ".join(words))
    empty_text = [i for i, t in enumerate(texts, 1) if len(t.strip()) < 20]
    check(not empty_text, f"real text on every page (pages without text: {empty_text or 'none'})")

    want = [(s["page"], s["n"]) for s in rep["steps"]]
    got = [(p, n) for p, n, _ in sorted(big, key=lambda x: (x[0], x[2]) if not rep.get("compact") else (x[0], 0))]
    if rep.get("compact"):       # two columns: order inside a page is by column, compare as sets per page and overall order of pages
        check(sorted(got) == sorted(want), f"steps: {len(got)} step numbers found, {len(want)} expected, each on its page")
    else:
        check(got == want, f"steps: {len(got)} step blocks found in order, {len(want)} expected, each on the page the report names")
    if got != want and not rep.get("compact"):
        missing = [n for _, n in want if n not in [g[1] for g in got]]
        twice = sorted({n for _, n in got if [g[1] for g in got].count(n) > 1})
        fails.append(f"     missing steps {missing[:20]}, twice {twice[:20]}")
    for s in rep["steps"]:       # the title is on the page of its number
        t = re.sub(r"\s+", "", s["title"])          # a title may be broken over lines, also after a hyphen
        page_text = re.sub(r"\s+", "", texts[s["page"] - 1])
        if t and t not in page_text:
            fails.append(f"FAIL step {s['n']}: its title is not on page {s['page']}")
    notes.append(f"ok   every step title is on the page of its number ({len(rep['steps'])} steps)" if not any("its title" in x for x in fails) else "")

    # ---------------------------------------------------------------- the whole manual: steps file and model
    with open(rep["steps_file"], encoding="utf-8") as f:
        steps_doc = json.load(f)
    if not rep.get("piece"):
        ids = [s["id"] for s in steps_doc["steps"]]
        check(ids == [s["id"] for s in rep["steps"]], f"every step of the steps file is in the manual, in the file's order ({len(ids)} steps)")
    model = os.path.join(os.path.dirname(rep["steps_file"]), steps_doc.get("model", "model/model.glb"))
    with open(os.path.join(os.path.dirname(model), "parts.json"), encoding="utf-8") as f:
        n_units = len(json.load(f)["units"])
    first, last = rep["front"]["need"], rep["front"]["total"]
    counted = 0
    for i in range(first, last + 1):
        d = doc[i - 1].get_text("dict")
        for b in d["blocks"]:
            for line in b.get("lines", []):
                for sp in line["spans"]:
                    m = re.fullmatch(r"\s*(\d+)\s*\u00d7\s*", sp["text"])
                    if m and abs(sp["size"] - 11.0) < 0.6:
                        counted += int(m.group(1))
    subs = sum(g["pieces"] for g in rep["groups"] if g["group"].startswith("Sub-assemblies"))
    check(counted - subs == rep["parts_listed"], f"parts list: the counts printed on pages {first} to {last} add up to {counted - subs}, the report lists {rep['parts_listed']}")
    if not rep.get("piece"):
        unplaced = len(rep.get("unplaced") or [])
        check(counted == n_units - unplaced, f"parts list: {counted} parts printed, the model has {n_units} units" + (f", of which {unplaced} are not placed by any step of this steps file" if unplaced else ""))
        m = re.search(r"(\d+) parts? in total", texts[last - 1])
        check(bool(m) and int(m.group(1)) == n_units - unplaced, f"parts list: the total line on page {last} says {m.group(1) if m else '?'}")
        if unplaced:
            check(f"The model has {n_units}" in texts[last - 1], f"parts list: page {last} says that the model has {n_units} units and {unplaced} are not placed")

    # ---------------------------------------------------------------- pictures
    low, counts = [], []
    for i, page in enumerate(doc, 1):
        infos = page.get_image_info()
        counts.append(len(infos))
        for im in infos:
            w_in = (im["bbox"][2] - im["bbox"][0]) / 72
            h_in = (im["bbox"][3] - im["bbox"][1]) / 72
            if w_in <= 0 or h_in <= 0:
                continue
            d = min(im["width"] / w_in, im["height"] / h_in)
            if d < 199.5:
                low.append((i, round(d)))
    check(counts == rep["page_images"], f"pictures: {sum(counts)} placed in the PDF, the layout placed {sum(rep['page_images'])}" + ("" if counts == rep["page_images"] else f"; pages that differ: {[i + 1 for i, (a, b) in enumerate(zip(counts, rep['page_images'])) if a != b][:20]}"))
    check(not low, f"pictures: all have 200 dots per inch or more at their printed size (below: {low[:10] or 'none'})")

    # ---------------------------------------------------------------- fonts
    fonts, not_embedded = set(), set()
    for page in doc:
        for xref, ext, kind, name, *_ in page.get_fonts(full=True):
            fonts.add((name, kind))
            if kind != "Type3" and ext in ("n/a", ""):
                not_embedded.add(name)
    check(not not_embedded, f"fonts: {len(fonts)} fonts, all embedded ({', '.join(sorted({n for n, _ in fonts}))})" if not not_embedded else f"fonts not embedded: {sorted(not_embedded)}")

    # ---------------------------------------------------------------- contents: links
    step_page = {s["n"]: s["page"] for s in rep["steps"]}
    toc_pages = range(rep["front"]["contents"], rep["front"]["need"])
    links, wrong = 0, []
    for i in toc_pages:
        page = doc[i - 1]
        for ln in page.get_links():
            if ln.get("kind") not in (pymupdf.LINK_GOTO, pymupdf.LINK_NAMED):
                continue
            target = ln.get("page")
            if target is None or target < 0:
                wrong.append((i, "no target"))
                continue
            links += 1
            words = page.get_text("words", clip=ln["from"] + (-1, -1, 1, 1))
            line = " ".join(w[4] for w in sorted(words, key=lambda w: (round(w[1]), w[0])))
            right = max(words, key=lambda w: w[0]) if words else None      # the page number stands at the right end of the line
            printed = int(right[4]) if right and right[4].isdigit() else None
            first = min(words, key=lambda w: (round(w[1]), w[0])) if words else None
            if printed != target + 1:
                wrong.append((i, line[:50], "prints", printed, "goes to", target + 1))
            if first and first[4].isdigit() and first is not right and step_page.get(int(first[4])) != target + 1:
                wrong.append((i, line[:50], "step is on", step_page.get(int(first[4])), "link goes to", target + 1))
    expected_links = len(rep["steps"]) + len(rep["chapters"]) + 1 + (1 if rep["front"].get("checklist") else 0)
    check(links == expected_links and not wrong, f"contents: {links} links ({expected_links} lines), every link goes to the page its line prints" + ("" if not wrong else f"; wrong: {wrong[:8]}"))
    for c in rep["chapters"]:
        if re.sub(r"\s+", "", c["title"]) not in re.sub(r"\s+", "", texts[c["page"] - 1]):
            fails.append(f"FAIL chapter {c['no']}: its title is not on page {c['page']}")
    toc = doc.get_toc()
    notes.append(f"ok   PDF bookmarks: {len(toc)}")

    # ---------------------------------------------------------------- proposal marks
    marks = sum(len(re.findall(r"PROPOSED, NOT CHECKED YET", t, re.I)) for t in texts)
    foot = sum(1 for t in texts[1:] if re.search(r"Proposal, not checked", t))
    doubts = sum(len(re.findall(r"Open doubt:", t, re.I)) for t in texts)
    if rep["proposal"]:
        check(marks == rep["proposed"], f"proposal: {marks} step marks, {rep['proposed']} steps are proposed")
        check(foot == n_pages - 1, f"proposal: the footer says so on {foot} of {n_pages - 1} pages after the cover")
        check("PROPOSAL, NOT CHECKED" in texts[0].upper(), "proposal: the cover says so")
        want_doubts = sum(s["doubts"] for s in rep["steps"])
        check(doubts == want_doubts, f"proposal: {doubts} open doubts printed with their steps, {want_doubts} in the steps")
    else:
        check(marks == 0 and foot == 0 and doubts == 0 and "PROPOSAL" not in texts[0].upper(), f"no proposal marks anywhere (marks {marks}, footers {foot}, doubts {doubts})")

    # ---------------------------------------------------------------- ink on every page, dark areas, grey
    blank, dark = [], []
    for i, page in enumerate(doc, 1):
        pm = page.get_pixmap(dpi=30, colorspace=pymupdf.csGRAY)
        px = pm.samples
        ink = sum(1 for v in px if v < 235) / len(px)
        black = sum(1 for v in px if v < 90) / len(px)
        if ink < 0.004:
            blank.append(i)
        if black > 0.10:
            dark.append((i, round(black, 3)))
    check(not blank, f"no page is empty when rendered (blank: {blank or 'none'})")
    check(not dark, f"no page has large dark areas: at most 10 % of a page is darker than 35 % grey (over: {dark or 'none'})")

    # ---------------------------------------------------------------- pictures of pages
    if shots:
        os.makedirs(shots, exist_ok=True)
        if "--all" in args:
            chosen = {i: "" for i in range(1, n_pages + 1)}
        elif opt("--pages"):
            chosen = {int(x): "" for x in opt("--pages").split(",") if 1 <= int(x) <= n_pages}
        else:
            chosen = {}

            def add(page, why):
                if page and 1 <= page <= n_pages and page not in chosen:
                    chosen[page] = why
                    return True
                return False

            st = rep["steps"]
            add(1, "cover")
            add(rep["front"]["contents"], "contents")
            add(rep["front"]["need"], "what you need: tools and parts")
            add(rep["front"]["total"], "what you need: screws and the total")
            if rep["chapters"]:
                add(rep["chapters"][min(2, len(rep["chapters"]) - 1)]["page"], "chapter opening")
            for key, why in (("only_screws", "screw step"), ("mount", "mount step"), ("doubts", "step with an open doubt"), ("see_through", "step with a see-through part")):
                for s in st:
                    if s.get(key) and add(s["page"], f"{why} (step {s['n']})"):
                        break
            add(n_pages, "last page")
            k = 1
            while len(chosen) < 16 and k < 400:       # more, spread over the file
                add(1 + (k * 7919) % n_pages if n_pages > 20 else k, "spread over the file")
                k += 1
        listing = []
        for p in sorted(chosen):
            page = doc[p - 1]
            page.get_pixmap(dpi=dpi).save(os.path.join(shots, f"page_{p:03d}.png"))
            page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY).save(os.path.join(shots, f"page_{p:03d}_grey.png"))
            listing.append({"page": p, "why": chosen[p], "file": f"page_{p:03d}.png", "grey": f"page_{p:03d}_grey.png"})
        with open(os.path.join(shots, "pages.json"), "w", encoding="utf-8") as f:
            json.dump(listing, f, indent=1)
        notes.append(f"ok   wrote {len(listing)} pages as pictures (colour and grey) to {shots}: " + ", ".join(f"{x['page']} {x['why']}".strip() for x in listing))

    for line in notes:
        if line:
            print(line)
    for line in fails:
        print(line)
    print(f"{os.path.basename(pdf_path)}: {n_pages} pages, {os.path.getsize(pdf_path) / 1048576:.1f} MB, {'FAILED: ' + str(len(fails)) + ' checks' if fails else 'all checks passed'}")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
