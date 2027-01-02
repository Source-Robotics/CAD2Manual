"""Check a manual made by tools/make_pdf.mjs, on the PDF itself, and turn pages of it back into pictures.

    python tools/print/check_pdf.py <manual.pdf> [--shots <dir>] [--dpi 100] [--pages 1,5,9] [--all]

Reads <manual>.json beside the PDF (what make_pdf.mjs says it made) and compares it with what is in the PDF:
  - the number of pages; no page is empty (text or pictures, and ink on the rendered page)
  - every step of the report appears exactly once, in order, on the page the report names: found by its big number
  - with a whole manual: every step of the steps file is there, and the counts of the parts list ("N x" on the
    "What you need" pages, read from the PDF text) add up to the units of the model (parts.json)
  - every picture the layout placed is in the PDF, and each has at least 200 dots per inch at its printed size
  - every font is embedded; the text of every page can be extracted (it is real text)
  - no word and no line stands in the margin at the left or the right
  - the contents: every line is a link, the link goes to the page the line prints, and the step is on that page
  - the small hardware at true size: every drawing measured on the page against the size of the part in the model, 0.2 mm at
    most beside it; the ruler is 50 mm and 2 inches long; the counts add up
  - a manual with a web address: every step number is a link to its step there, the QR codes are where the report says, their
    modules are half a millimetre or more, and each one is read from the page drawn at 200 dots per inch. Reading needs
    zxing-cpp or opencv-python-headless; without them the check says that nobody read the codes
  - a manual with a date: it is on the cover and in every footer
  - proposal marks: there when the report says proposal, absent otherwise
  - a compact manual: the cover says that the texts of the steps are missing
  - a translation that nobody has checked: the cover says so; the language of the file is the one the report names
  - every page rendered in grey: none is blank, none has large dark areas (more than 10 % darker than 35 % grey)
    Whether the arriving parts can still be told apart in grey is not measured: look at the grey pictures of --shots.

--shots writes pages as PNG, in colour and in grey: a chosen set of at least 16 (cover, contents, both kinds of list
pages, a chapter opening, a screw step, a mount step, a step with an open doubt, a step with a see-through part,
the last page, and more spread over the file), or the pages given with --pages, or every page with --all.
The manual may be in any language: the words to look for are in the report ("says"), as they were printed.
Needs PyMuPDF (pip install pymupdf). Exit code 1 when a check fails.
"""
import json
import os
import re
import sys
import unicodedata
import warnings

warnings.simplefilter("ignore")
try:
    import pymupdf  # noqa: E402
except ImportError:
    sys.exit("check_pdf: this check needs the package PyMuPDF: pip install pymupdf")


MM = 25.4 / 72

# the words this check looks for, for a report that does not bring them
ENGLISH = {
    "hardware": "Screws and small parts, at true size", "drawn": "Drawn from the CAD model.",
    "measure": "Print at 100 % (actual size), then measure this line: it must be 50 mm long.",
    "open": "Open this manual in 3D", "chapter": "This chapter in 3D", "proposal": "Proposal, not checked", "mark": "Proposed, not checked yet",
    "doubts": ["Open doubt: " + x for x in ("no free way in", "cannot be reached", "closed in", "not held")],
}


def flat(text):
    """A text without what the page does to it: new lines, words that are divided at the end of one, capital letters. These
    lose their accents in Greek, and keep the dot of an i in Turkish: so nothing counts that stands over or under a letter."""
    return "".join(c for c in unicodedata.normalize("NFD", re.sub(r"[\s\-\u2010\u00ad]+", "", text).upper()) if unicodedata.category(c) != "Mn")


def reader():
    """A program that reads QR codes, as a function picture -> list of texts, or None when none is installed."""
    try:
        import numpy as np
    except ImportError:
        return None

    def grey(pm):
        return np.frombuffer(pm.samples, dtype=np.uint8).reshape(pm.height, pm.stride)[:, :pm.width].copy()
    try:
        import zxingcpp
        return lambda pm: [x.text for x in zxingcpp.read_barcodes(grey(pm))]
    except ImportError:
        pass
    try:
        import cv2
        return lambda pm: [cv2.QRCodeDetector().detectAndDecode(grey(pm))[0]]
    except ImportError:
        return None


def drawn_in(drawings, at, slack=0.4):
    """How wide and high the lines are, in mm, that lie in a box of the page: at = [x, y, width, height] in mm."""
    x0, y0, x1, y1 = (at[0] - slack) / MM, (at[1] - slack) / MM, (at[0] + at[2] + slack) / MM, (at[1] + at[3] + slack) / MM
    rects = [d["rect"] for d in drawings]
    rects = [r for r in rects if r.x0 >= x0 and r.y0 >= y0 and r.x1 <= x1 and r.y1 <= y1]
    if not rects:
        return 0.0, 0.0
    return (max(r.x1 for r in rects) - min(r.x0 for r in rects)) * MM, (max(r.y1 for r in rects) - min(r.y0 for r in rects)) * MM


def check_hardware(doc, rep, says, texts, check):
    """The pages "Screws and small parts, at true size"."""
    first = rep["front"].get("hardware")
    if not first:
        check(not any(flat(says["hardware"]) in flat(t) for t in texts), "small hardware: this manual has no pages at true size")
        return
    pages = range(first, rep["chapters"][0]["page"] if rep["chapters"] else len(doc) + 1)
    drawings = {p: doc[p - 1].get_drawings() for p in pages}
    page_text = {p: flat(texts[p - 1]) for p in pages}
    check(flat(says["measure"]) in page_text[first] and flat(says["drawn"]) in page_text[first], f"small hardware: page {first} says what it shows and how to print it")
    lengths = []
    for r in rep["rulers"]:
        x, y, w, h = (v / MM for v in r["at"])
        found = [d["rect"].width * MM for d in drawings[r["page"]] if d["rect"].height < 0.1 and x <= d["rect"].x0 and d["rect"].x1 <= x + w and y <= d["rect"].y0 <= y + h]
        lengths.append((r["mm"], round(max(found, default=0), 3)))
    check(len(lengths) == 2 and all(abs(a - b) < 0.05 for a, b in lengths), "small hardware: the rulers are " + " and ".join(f"{b} mm ({a})" for a, b in lengths))
    off, worst, lost = [], 0.0, []
    for h in rep["hardware"]:
        for view in ("side", "top"):
            w, t = drawn_in(drawings.get(h["page"], []), h[view]["at"])
            beside = max(abs(w - h[view]["mm"][0]), abs(t - h[view]["mm"][1]))
            worst = max(worst, beside)
            if beside > 0.2:
                off.append((h["name"], view, [round(w, 2), round(t, 2)], "is", h[view]["mm"]))
        if any(flat(n) not in page_text.get(h["page"], "") for n in h["name"].split(" / ")):
            lost.append(h["name"])
    check(not off, f"small hardware: {len(rep['hardware'])} kinds drawn at true size, at most {worst:.3f} mm beside the model" + (f"; wrong: {off[:6]}" if off else ""))
    # a count stands alone in its piece of text, so that the size in a name is not taken for one
    alone = [re.fullmatch(r"\s*(\d+)\s*\u00d7\s*", sp["text"]) for p in pages for b in doc[p - 1].get_text("dict")["blocks"] for ln in b.get("lines", []) for sp in ln["spans"]]
    counted = sum(int(m.group(1)) for m in alone if m)
    check(not lost and counted == sum(h["count"] for h in rep["hardware"]), f"small hardware: {counted} pieces counted on the pages, {sum(h['count'] for h in rep['hardware'])} in the report" + (f"; names missing: {lost[:6]}" if lost else ""))


def check_web(doc, rep, says, texts, numbers, check):
    """What leads from the paper to the web: links on the step numbers, QR codes, the date."""
    from urllib.parse import unquote
    links = {i: [(ln["from"], unquote(ln["uri"])) for ln in page.get_links() if ln.get("kind") == pymupdf.LINK_URI] for i, page in enumerate(doc, 1)}
    address, codes = rep.get("address"), rep.get("codes") or []
    if not address:
        check(not codes and not any("#step=" in u for l in links.values() for _, u in l) and not any(flat(w) in flat(t) for w in (says["open"], says["chapter"]) for t in (texts[0], *(texts[c["page"] - 1] for c in rep["chapters"]))), "web: the manual has no address, nothing leads there")
    else:
        bad = [s["n"] for s in rep["steps"] if not any(u.endswith("#step=" + s["id"]) and r.intersects(numbers[s["n"]]) for r, u in links[s["page"]] if s["n"] in numbers)]
        check(not bad, f"web: every step number is a link to its step ({len(rep['steps'])} steps)" + (f"; not {bad[:10]}" if bad else ""))
        shown = re.sub(r"^https://", "", address)
        check(flat(shown) in flat(texts[0]) and flat(says["open"]) in flat(texts[0]), f"web: the cover says where the manual is, {shown}")
        want = [1] + [c["page"] for c in rep["chapters"]]
        check(not codes or [c["page"] for c in codes] == want, f"web: {len(codes)} QR codes, on the cover and on every chapter opening")
        small = [round(c["at"][2] / (c["modules"] + 8), 3) for c in codes]
        check(all(m >= 0.498 for m in small), f"web: the modules of the codes are {min(small)} mm or more" if small else "web: printed without codes")
        read = reader()
        if codes and read:
            wrong = []
            for c in codes:
                x, y, w, h = (v / MM for v in c["at"])
                got = read(doc[c["page"] - 1].get_pixmap(dpi=200, colorspace=pymupdf.csGRAY, clip=pymupdf.Rect(x - 8, y - 8, x + w + 8, y + h + 8)))
                if got != [c["url"]]:
                    wrong.append((c["page"], c["url"], got))
            check(not wrong, f"web: all {len(codes)} codes were read at 200 dots per inch" + (f"; not {wrong[:4]}" if wrong else ""))
        elif codes:
            print("note web: nobody read the QR codes: pip install zxing-cpp, and run this again")
    if rep.get("updated"):
        without = [i for i, t in enumerate(texts, 1) if flat(rep["updated"]) not in flat(t)]
        check(not without, f"date: \"{rep['updated']}\" is on the cover and in every footer" + (f", not on pages {without[:10]}" if without else ""))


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
    says = {**ENGLISH, **(rep.get("says") or {})}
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
    texts, big, numbers = [], [], {}          # big: (page, number) for every span set in the size of a step number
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
                        numbers[int(sp["text"])] = pymupdf.Rect(sp["bbox"])
        texts.append(" ".join(words))
    empty_text = [i for i, t in enumerate(texts, 1) if len(t.strip()) < 20]
    check(not empty_text, f"real text on every page (pages without text: {empty_text or 'none'})")

    if "margin" in rep:                       # white is the paper itself, and the empty edge of a QR code
        left, right = rep["margin"] / MM - 1, paper[0] - rep["margin"] / MM + 1
        outside = []
        for i, page in enumerate(doc, 1):
            outside += [(i, f'"{w[4]}"') for w in page.get_text("words") if w[0] < left or w[2] > right]
            outside += [(i, "a line") for d in page.get_drawings() if (d["rect"].x0 < left or d["rect"].x1 > right) and (d.get("color") or d.get("fill") != (1, 1, 1))]
        check(not outside, "margins: nothing stands in them at the left and the right" + (f"; {outside[0][1]} on page {outside[0][0]}, {len(outside)} in all" if outside else ""))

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
        if flat(s["title"]) not in flat(texts[s["page"] - 1]):          # a title may be broken over lines, also after a hyphen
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
    # the cables come from the steps file; one that leads on a cable, or lies in the place of another one, is no part of its own
    n_units += len({c["id"] for c in steps_doc.get("cables") or [] if isinstance(c, dict) and c.get("id") and len(c.get("points") or []) > 1 and (c.get("new part") is True or not (c.get("continues") or c.get("instead of")))})
    first, last = rep["front"]["need"], rep["front"]["total"]
    counted, torn = 0, []
    for i in range(first, last + 1):
        d, rows = doc[i - 1].get_text("dict"), 0
        for b in d["blocks"]:
            for line in b.get("lines", []):
                for sp in line["spans"]:
                    m = re.fullmatch(r"\s*(\d+)\s*\u00d7\s*", sp["text"])
                    if m and abs(sp["size"] - 11.0) < 0.6:
                        counted, rows = counted + int(m.group(1)), rows + 1
        # every page begins with a heading, and a group that goes on there has two rows or more: a single one is easily missed
        top = flat(texts[i - 1]).partition(flat(rep["page_heads"][i - 1]))[2] if i > first and "lists" in says else None
        if top is not None and not any(top.startswith(flat(x)) for x in says["lists"]) or top and rows < 2 and any(top.startswith(flat(x)) for x in says["again"][1:]):
            torn.append(i)
    check(not torn, "parts list: every page begins with a heading, no row stands alone" + (f"; not on {torn}" if torn else ""))
    subs = sum(g["pieces"] for g in rep["groups"] if g.get("key") == "sub" or g["group"].startswith("Sub-assemblies"))
    check(counted - subs == rep["parts_listed"], f"parts list: the counts printed on pages {first} to {last} add up to {counted - subs}, the report lists {rep['parts_listed']}")
    if not rep.get("piece"):
        unplaced = len(rep.get("unplaced") or [])
        check(counted == n_units - unplaced, f"parts list: {counted} parts printed, the model has {n_units} units" + (f", of which {unplaced} are not placed by any step of this steps file" if unplaced else ""))
        line = says.get("total") or next(iter(re.findall(r"\d+ parts? in total", texts[last - 1])), "")
        number = next(iter(re.findall(r"\d+", line)), "?")
        check(number == str(n_units - unplaced) and flat(line) in flat(texts[last - 1]), f"parts list: the total line on page {last} says {number}")
        if unplaced:
            line = says.get("all") or f"The model has {n_units}"
            check(str(n_units) in line and flat(line) in flat(texts[last - 1]), f"parts list: page {last} says that the model has {n_units} units and {unplaced} are not placed")
    # the screws are counted in the list, on the cover, at true size and, step by step, in the checklist
    screws = sum(g["pieces"] for g in rep["groups"] if g.get("key") == "screw")
    if screws and "undrawn" in rep:
        line = says["parts"]
        boxes = sum(int(m.group(1)) for i in range(rep["front"]["checklist"], n_pages + 1) for b in doc[i - 1].get_text("dict")["blocks"] for ln in b.get("lines", []) for sp in ln["spans"]
                    if abs(sp["size"] - 8.0) < 0.3 and (m := re.search(r"\u00d7\s*(\d+)\s*$", sp["text"])))
        drawn = sum(x["count"] for x in rep["hardware"] + rep["undrawn"] if x["group"] == "screw") if rep["front"]["hardware"] else screws
        check(boxes == drawn == screws and str(screws) in line and flat(line) in flat(texts[0]), f"screws: {screws} in the parts list, {boxes} in the checklist, {drawn} at true size, the cover says {line!r}")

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
    expected_links = len(rep["steps"]) + len(rep["chapters"]) + 1 + (1 if rep["front"].get("checklist") else 0) + (1 if rep["front"].get("hardware") else 0)
    check(links == expected_links and not wrong, f"contents: {links} links ({expected_links} lines), every link goes to the page its line prints" + ("" if not wrong else f"; wrong: {wrong[:8]}"))
    for c in rep["chapters"]:
        if flat(c["title"]) not in flat(texts[c["page"] - 1]):
            fails.append(f"FAIL chapter {c['no']}: its title is not on page {c['page']}")
    toc = doc.get_toc()
    notes.append(f"ok   PDF bookmarks: {len(toc)}")

    # ---------------------------------------------------------------- small hardware at true size, the way to the web, the date
    check_hardware(doc, rep, says, texts, check)
    check_web(doc, rep, says, texts, numbers, check)

    # ---------------------------------------------------------------- proposal marks
    whole = [flat(t) for t in texts]
    marks = sum(t.count(flat(says["mark"])) for t in whole)
    foot = sum(1 for t in whole[1:] if flat(says["proposal"]) in t)
    doubts = sum(t.count(flat(x)) for t in whole for x in says["doubts"])
    if rep["proposal"]:
        check(marks == rep["proposed"], f"proposal: {marks} step marks, {rep['proposed']} steps are proposed")
        check(foot == n_pages - 1, f"proposal: the footer says so on {foot} of {n_pages - 1} pages after the cover")
        check(flat(says["proposal"]) in whole[0], "proposal: the cover says so")
        want_doubts = sum(s["doubts"] for s in rep["steps"])
        check(doubts == want_doubts, f"proposal: {doubts} open doubts printed with their steps, {want_doubts} in the steps")
    else:
        check(marks == 0 and foot == 0 and doubts == 0 and flat(says["proposal"]) not in whole[0], f"no proposal marks anywhere (marks {marks}, footers {foot}, doubts {doubts})")

    # ---------------------------------------------------------------- the short edition
    if rep.get("compact") and says.get("short"):
        check(flat(says["short"]) in whole[0], "compact: the cover says that the texts of the steps are missing")

    # ---------------------------------------------------------------- the language
    if rep.get("language"):
        m = re.search(r"/Lang\s*\(([^)]*)\)", doc.xref_object(doc.pdf_catalog()))
        check(bool(m) and m.group(1) == rep["language"], f"language: the file says {m.group(1) if m else 'nothing'}, the manual was printed in {rep['language']}")
    if says.get("unchecked"):
        check(flat(says["unchecked"]["label"]) in whole[0] and flat(says["unchecked"]["text"]) in whole[0], "language: the cover says that nobody has checked the translation")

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
            add(rep["front"].get("hardware"), "screws and small parts at true size")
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
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
