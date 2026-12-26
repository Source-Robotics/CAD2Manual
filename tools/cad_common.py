"""What the tools share that read a CAD file or its names: new_manual.py, update_manual.py, step_extract.py, sub_extract.py,
build_model.py, patch_model.py, match_names.py, plan_steps.py. Not a command.

  names   classify(name)         the kind of a part from its file name: insert, nut, washer, fastener, pcb, bearing,
                                 motor, belt, pulley, coupler, sensor, part
          is_generic(name)       a name no person gave: "", "SOLID-3", "Body12", "Part1", "NAUO7"
          is_electronics(name)   a name an electronics CAD gives to what sits on a board: "R_0603_1608Metric", "SOIC-8"
          find_component(...)    the component a person means by a name, or a sentence that says why there is none
          stem_of(name)          the name without the ending of a CAD file
          slug_of(text)          a short word for ids and folder names, in any script: "Motor unit" -> "motor-unit"
  STEP    check_step(path)       the file is there, is a STEP file and is whole; else StepError with one sentence
          step_header(path)      program, schema, unit of length
          external_parts(path)   the files of its own that an assembly keeps its parts in (most programs write one file)
          read_step(path)        -> an OpenCascade document in millimetres
          walk_step(doc)         -> (name of the whole, every occurrence in it, in the order of the file)
  files   swap_in(new, path)     put a finished file in the place of the old one, also while a page is reading that

Two tools read the same STEP file one after the other (step_extract.py writes the tree, build_model.py the meshes);
they agree because both use walk_step: "occurrence 17" is the same thing in both.
"""
import difflib
import os
import re
import time
import unicodedata


def swap_in(new, path):
    """os.replace that waits a moment: Windows refuses it while the page, or a virus scanner, reads the old file. After five
    seconds it gives up; the finished file then still lies there under its other name."""
    for k in range(20):
        try:
            os.replace(new, path)
            return
        except PermissionError:
            if k == 19:
                raise PermissionError("%s could not be replaced: another program keeps it open. The new one is complete and lies beside it: %s" % (path, new)) from None
            time.sleep(0.25)


# ====================================================================== kinds by name
# The part that holds, covers or spaces a thing is not that thing ("motor mount", "belt tensioner", "PCB standoff").
HOLDS = re.compile(r"cover|(?<!head[ _-])\bcap\b|(?<!head)[ _-]cap\b|\blid\b|_lid|holder|mount|bracket|housing|\bcase\b|_case|enclosure|"
                   r"\bbox\b|_box|plate|spacer|sleeve|stand-?off|\bstand\b|clamp|\bseat\b|\bblock\b|_block|adapt[eo]r|\bhorn\b|_horn|\bjig\b|"
                   r"support|tension|extender|guard|shield|\bframe\b|\btray\b|retainer|\barm\b|\bbase\b|washer head")
METRIC = r"(?<![a-z0-9])m\d{1,2}(?:[._,]\d{1,2})?(?:x0?[.,]\d+|x1(?:[.,]\d+)?(?=x))?\s*[x\u00d7*]\s*\d+"     # M3x8, M2.5 x 6, M8x1.25x30
INCH_SCREW = r"(?<![a-z0-9])(?:#\d{1,2}|\d{1,2}/\d{1,2}|1/4)\s*-\s*\d{2}\s*(?:x|\u00d7|-)\s*[\d.]+"          # #4-40 x 0.5, 1/4-20 x 1
SCREW_NORMS = r"(?:4762|912|7380|10642|7991|7984|6912|933|931|4014|4017|7045|7046|7047|7048|7985|965|966|963|964|1207|1580|2009|2010|" \
              r"913|914|915|916|4026|4027|4028|4029|14579|14580|14581|14583|7500|7981|7982|7983|14585|603|479|561|564)"
NUT_NORMS = r"(?:934|985|439|936|982|6923|6926|4032|4033|4035|7040|7042|10511|562|557|508|1587|986|917|315)"
WASHER_NORMS = r"(?:125|126|127|433|440|7089|7090|7091|7092|7093|7349|9021|988|6796|6797|6798|128|137)"
NORM = r"(?<![a-z0-9])(?:din|iso|en|din[ _]?en[ _]?iso|gb|jis|uni)[ _/-]*(?:en[ _-]*)?(?:iso[ _-]*)?t?"

# These rules come first and in this order.
KIND_RULES = [
    ("insert", r"insert"),
    ("nut", r"\bnut\b|hex.*nut"),
    ("washer", r"washer"),
    ("fastener", r"^m\d+(_\d)?_\d+mm|screw|bolt"),
    ("pcb", r"pcb|board"),
    ("bearing", r"bearing|^hr3\d+|^6\d{3}|axk\d+|mgn\d"),
    ("motor", r"nema|stepper_motor|\d{2}hs\d|gbm\d|planetary"),
    ("belt", r"belt(?!_(cover|lid))"),
    ("pulley", r"pulley|htd|(?<![a-z0-9])\da\d\dm\d{3}[a-z]{2}\d{4}"),        # the last: a stock number of timing pulleys, "6a99m020df0605"
    ("coupler", r"coupler"),
    ("sensor", r"sensor|limit_switch(?!_cover)|hall"),
]
# Names the rules above take for something else than what they are, looked at before them.
# (pattern, kind); "part" where the thing is a structural or special part.
NOT_THAT = [
    (r"screw[ _-]*(driver|terminal|holder|mount|plate|block|cover|box|connector)|terminal[ _-]*block", "part"),
    (r"(lead|ball|trapezoidal|acme)[ _-]*screw|\bt8[ _-]*(nut|rod|screw)|(lead|ball)[ _-]*nut", "part"),
    (r"stand-?off|threaded[ _-]*rod|dowel|grub(?![ _-]*screw)", "part"),
    (r"(nut|bolt|insert|washer)[ _-]*(holder|trap|plate|jig|tool|cover|box)", "part"),
    (r"(screw|bolt)s?[ _-]+with[ _-]+.*washer|washer[ _-]*(head|faced)|sems", "fastener"),
    (r"(key|card|clip|skate|dash|over|star)[ _-]?board|onboard", "part"),
    (r"(pcb|board)s?[ _-]*(holder|mount|bracket|housing|case|enclosure|box|plate|spacer|clamp|support|tray|frame|cover)", "part"),
    (r"belt[ _-]*(tension\w*|clamp|holder|mount|guard|idler|bracket|block|plate|cover|lid|housing)", "part"),
    (r"(motor|stepper|nema[ _]*\d*|servo)[ _-]*(mount\w*|bracket|holder|plate|cover|cap|spacer|flange|housing|horn|adapter|clamp)", "part"),
    (r"(sensor|switch|endstop|encoder|bearing)[ _-]*(mount\w*|bracket|holder|plate|cover|cap|spacer|housing|clamp|block|flag)", "part"),
    (r"(body|housing|lid|cap|gear|jaw|shaft|cover|plate|spacer|ring)[ _-]+(for[ _-]+)?(large|big|small)[ _-]*bearing|bearing[ _-]*version", "part"),      # "Cover for large bearing": the cover, not the bearing
    (r"(belt|gt2|htd)\w*[ _-]+(pulley|wheel|gear|sprocket)", "pulley"),
    (r"(?<![a-z])(chall|shall|hallway|marshall)", "part"),
]
# Names the rules above do not know. These hold for a thing itself only, not for what holds it (HOLDS).
MORE_RULES = [
    ("insert", r"heat[ _-]*set|threaded[ _-]*bush|einpress|gewindeeinsatz|tri-?sert|helicoil"),
    ("nut", r"(?<![a-z])(?:hex|lock|nyloc|t|wing|square|jam|cap|flange|thumb|slot)?[ _-]*nuts?(?![a-z])|mutter|nyloc|" + NORM + r"[ _-]*" + NUT_NORMS + r"(?!\d)"),
    ("washer", r"scheibe|(?<![a-z])grower|" + NORM + r"[ _-]*" + WASHER_NORMS + r"(?!\d)"),
    ("fastener", r"schraube|(?<![a-z])(?:shcs|bhcs|fhcs|chcs|phcs)(?![a-z])|socket[ _-]*head|cap[ _-]*head|button[ _-]*head|"
                 r"countersunk|(?<![a-z])grub(?![a-z])|" + NORM + r"[ _-]*" + SCREW_NORMS + r"(?!\d)|" + METRIC + "|" + INCH_SCREW),
    ("pcb", r"arduino|raspberry|(?<![a-z])rpi(?![a-z])|esp-?32|esp-?8266|stm32(?![a-z]?\d)|blue[ _-]?pill|nucleo|teensy|pi[ _-]*pico|breakout|stepstick|"
            r"tmc\d{4}|a4988|drv88\d\d|odrive|platine|(?<![a-z])pcba?(?![a-z])"),
    ("bearing", r"(?<![a-z0-9])(?:f|mf|mr|smr|s)?(?:60\d|62\d|63\d|68\d|69\d|6[0-4]\d{2}|6[89]\d{2}|\d{2,3})[ _-]*(?:zz|2rs1?|2z|rs|llu|vv|ddu)(?![a-z0-9])|"
                r"^(?:60[4-9]|62[3-9]|68[2-9]|69[3-9]|6[0-4]\d{2}|6[89]\d{2}|51[12]\d{2})(?![\dx.])|"
                r"(?<![a-z])(?:lm[kfeh]?\d{1,2}l?uu|sk[f][ _-]?\d{3,}|kfl?\d{2,3}|kp\d{2,3}|hg[rhw]\d{2}|mr\d{2,3}(?!\d))|lager(?![a-z])"),
    ("motor", r"(?<![a-z])motors?(?![a-z])|gear-?motor|(?<![a-z])servos?(?![a-z])|mg99\d|sg90|ds32\d\d|(?<![a-z])x[lmch]\d{3}|dynamixel|sts32\d\d|feetech|"
              r"28byj|(?<![a-z])bldc|stepper(?![ _-]*(driver|pcb|board))|\d{2}hs\d|gearbox"),
    ("pulley", r"(?<![a-z])(?:gt2|gt3|t2\.5|t5|3m|5m)(?![a-z])[ _-]*\d+[ _-]*(?:t|teeth|tooth)(?![a-z])|sprocket|riemenscheibe"),
    ("belt", r"riemen(?!scheibe)|(?<![a-z])(?:gt2|gt3)[ _-]+\d+[ _-]*mm"),
    ("coupler", r"coupling|kupplung"),
    ("sensor", r"end-?stop|limit[ _-]*switch|micro-?switch|proximity|encoder|as5600|as504\d|(?<![a-z])hall(?![a-z])|(?<![a-z])camera|lidar|load[ _-]*cell"),
]


def classify(name):
    """The kind of a part, from the name its maker or designer gave the file."""
    n = name.lower()
    if re.search(r"belt_(cover|lid)|_cover|_lid", n) and not re.search(r"^m\d", n):
        return "part"
    for pat, kind in NOT_THAT:
        if re.search(pat, n):
            return kind
    for kind, pat in KIND_RULES:
        if re.search(pat, n):
            return kind
    holds = HOLDS.search(re.sub(r"socket[ _-]*(head)?[ _-]*cap|cap[ _-]*(screw|head)", "", n)) is not None
    if not holds:
        for kind, pat in MORE_RULES:
            if re.search(pat, n):
                return kind
    return "part"


# ====================================================================== names nobody gave, names of electronics
IMPORTED = re.compile(r"\.(step|stp|igs|iges|x_t|x_b|sat)$", re.I)
NOBODY = re.compile(r"^(open ?cascade.*|=>.*|\[?0(:\d+)+\]?|nauo\d*|none|null|\$|noname|unnamed|untitled|unknown)?$", re.I)      # not even a word for a part
CONVERTER = re.compile(r"^(solid|compound|comp?solid|shell|surface|open ?cascade.*|=>.*|\[?0(:\d+)+\]?|shape|brep|manifold.*|mesh|import(ed)?|"
                       r"nauo|none|null|\$|noname|unnamed|untitled|unknown|product|component|default|item|object|id|copy|new ?part)?"
                       r"[ _.:-]*[\d:]*$", re.I)
GENERIC = re.compile(r"^(part|body|assem|assembly|bod(y|ies)|k\u00f6rper|teil|bauteil|baugruppe|corps|pi\u00e8ce|pieza|\u96f6\u4ef6|"
                     r"part ?__?feature|feature|extru(de|sion)|boss|pocket|pad|revol(ve|ution)|cut|combine|mirror|fillet)"
                     r"[ _.:-]*[\d]*$", re.I)
ELECTRONICS = re.compile(
    r"^(r|c|l|d|q|u|led|fb|rn|cn|cp|sw|tp|fid|res|cap|ind)?[_-]?(0201|0402|0603|0805|1206|1210|1812|2010|2512)(?!\d)|\d{4}metric|"
    r"(?<![a-z])(sot|soic|sop|ssop|tssop|msop|qfn|vqfn|dfn|wson|lqfp|tqfp|qfp|bga|lga|to|sod|sma|smb|smc|melf|dip|sip|dpak|do)-?\d|"
    r"d_sm[abc]|pin_?header|pin_?socket|(?<![a-z])(jst|molex|wago|xh-|ph-)|cp_(elec|radial)|(?<![a-z])(capacitor|resistor|inductor|diode|transistor|mosfet|"
    r"crystal|xtal|varistor|fuse|potentiometer|trimmer|optocoupler)|_p\d\.\d+mm|3dmodel|(?<![a-z])usb|(?<![a-z])rj-?\d\d|terminal_?block|"
    r"screw_?terminal|silk|solder|(?<![a-z])copper|(?<![a-z])(vias?|pads?|tracks?|traces?)(?![a-z])|stepstick|(?<![a-z])smd(?![a-z])|smt", re.I)


def stem_of(name):
    """The name without a CAD file extension and without the number a program added: "Clamp_body12.IGS" -> "Clamp_body"."""
    return re.sub(r"[ _.:()-]*\d*\)?$", "", IMPORTED.sub("", name.strip()))


def is_generic(name):
    """No person chose this name: it is empty, a converter's word, or a CAD program's default with a number."""
    n = IMPORTED.sub("", (name or "").strip())
    n = re.sub(r"\^.*$", "", n)                         # a part made inside a SolidWorks assembly: "Part2^Clamp"
    return CONVERTER.match(n) is not None or GENERIC.match(n) is not None or not re.search(r"\w", n)


def is_electronics(name):
    return ELECTRONICS.search(IMPORTED.sub("", name)) is not None


def slug_of(s):
    """A name as (the start of) an id: letters and digits in lower case, dashes for the rest. An accent on a Latin letter goes
    ("Geh\u00e4use" -> "gehause"), letters of other scripts stay as they are."""
    out = ""
    for ch in unicodedata.normalize("NFKD", re.sub(r"\^.*$", "", s)):
        kind = unicodedata.category(ch)[0]
        if kind == "M":
            out += "" if not out or "a" <= out[-1] <= "z" else ch       # a mark on a letter
        else:
            out += ch.lower() if kind in "LN" else "-"
    return re.sub(r"-+", "-", unicodedata.normalize("NFC", out)).strip("-")


def find_component(said, comps, what="component", ok=lambda c: True):
    """The components a person means by a name: a full id ("Motor unit-1/bracket-1"), an id without its number, or a file name
    (then every instance). comps: id -> dict with "base". -> (list of ids, None) or ([], one sentence)."""
    want = said.strip().lower().replace("\\", "/")
    ids = [i for i in comps if ok(comps[i])]
    for test in (lambda i: i.lower() == want,
                 lambda i: comps[i]["base"].lower() == want or IMPORTED.sub("", comps[i]["base"]).lower() == want,
                 lambda i: re.sub(r"-\d+$", "", i).lower() == want,
                 lambda i: i.rpartition("/")[2].lower() == want):
        hit = [i for i in ids if test(i)]
        if hit:
            return hit, None
    names = sorted({comps[i]["base"] for i in ids} | set(ids if len(ids) < 400 else ()))
    low = {n.lower(): n for n in names}
    near = [low[n] for n in difflib.get_close_matches(want, list(low), n=4, cutoff=0.5)]
    near += [n for n in names if want and want in n.lower() and n not in near][:4]
    return [], "there is no %s called \"%s\"%s" % (what, said, "; close to it: %s" % ", ".join('"%s"' % n for n in near[:5]) if near else "")


# ====================================================================== STEP files
class StepError(Exception):
    """The file cannot be used; the text is one sentence that says what to do."""


def check_step(path):
    if not os.path.isfile(path):
        raise StepError("there is no file %s" % path)
    size = os.path.getsize(path)
    name = os.path.basename(path)
    with open(path, "rb") as f:
        head = f.read(4096)
        f.seek(max(0, size - 65536))
        tail = f.read()
    if size == 0:
        raise StepError("%s is empty: export the assembly again" % name)
    if head[:2] == b"PK" or head[:2] == b"\x1f\x8b":
        raise StepError("%s is a compressed file: unpack it and give the STEP file that is inside" % name)
    if head.startswith(b"version https://git-lfs"):
        raise StepError("%s is only a placeholder of a git repository with large files: fetch the real file first (git lfs pull)" % name)
    if b"ISO-10303-21" not in head:
        raise StepError("%s is not a STEP file (its first line should read ISO-10303-21): export the assembly from the CAD as STEP AP214" % name)
    if b"END-ISO-10303-21" not in tail:
        raise StepError("%s breaks off before its end (the line END-ISO-10303-21 is missing): copy or export it again" % name)
    return size


def _text_of(raw):
    """A name from the header: \\X2\\ and \\X\\ escapes and doubled quotes."""
    s = raw.replace("''", "'")
    s = re.sub(r"\\X2\\([0-9A-Fa-f]+)\\X0\\", lambda m: bytes.fromhex(m.group(1)).decode("utf-16-be", "replace"), s)
    return re.sub(r"\\X\\([0-9A-Fa-f]{2})", lambda m: bytes.fromhex(m.group(1)).decode("latin-1"), s)


def _args(text, start):
    """The arguments of a STEP header entity whose "(" is at start: top level, as raw text."""
    out, depth, quoted, cur = [], 0, False, ""
    for ch in text[start:]:
        if ch == "'":
            quoted = not quoted
        if not quoted:
            if ch == "(":
                depth += 1
                if depth == 1:
                    continue
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    break
            elif ch == "," and depth == 1:
                out.append(cur)
                cur = ""
                continue
        cur += ch
    return out + [cur]


def step_header(path):
    """What the file says about itself: {"program", "schema", "unit", "products"} (unit: "mm", "inch", "m", "cm" or None)."""
    with open(path, "rb") as f:
        data = f.read()
    end = data.find(b"ENDSEC")
    head = data[:end if end > 0 else 8192].decode("utf-8", "replace")
    schema = re.search(r"FILE_SCHEMA\s*\(\s*\(\s*'([^']*)", head)
    m = re.search(r"FILE_NAME\s*\(", head)
    fields = [_text_of(re.sub(r"^\s*'|'\s*$", "", a)).strip() for a in _args(head, m.end() - 1)] if m else []
    program = " / ".join(dict.fromkeys(s for s in fields[4:6] if s and s.lower() not in ("$", "unknown", "none")))
    unit = None
    m = re.search(rb"CONVERSION_BASED_UNIT\s*\(\s*'([^']*)'[^;]*LENGTH_UNIT|LENGTH_UNIT[^;]*CONVERSION_BASED_UNIT\s*\(\s*'([^']*)'", data)
    if m:
        unit = (m.group(1) or m.group(2)).decode("latin-1").strip().lower()
        unit = {"inch": "inch", "in": "inch", "foot": "foot", "millimetre": "mm"}.get(unit, unit)
    else:
        for s in re.findall(rb"LENGTH_UNIT[^;]*?SI_UNIT\s*\(\s*([^,)]*),\s*\.METRE\.", data)[:1] or \
                re.findall(rb"SI_UNIT\s*\(\s*([^,)]*),\s*\.METRE\.", data)[:1]:
            unit = {b".MILLI.": "mm", b".CENTI.": "cm", b"$": "m"}.get(s.strip(), s.decode("latin-1").strip(". ").lower())
    return {"program": program, "schema": schema.group(1) if schema else None, "unit": unit,
            "products": len(re.findall(rb"=\s*PRODUCT\s*\(", data))}


def external_parts(path):
    """A STEP file can hold only the places of the parts, and each part be a file of its own beside it. -> their names"""
    with open(path, "rb") as f:
        data = f.read()
    if b"DOCUMENT_FILE" not in data:
        return []
    names = (_text_of(m.decode("utf-8", "replace")) for m in re.findall(rb"DOCUMENT_FILE\s*\(\s*'((?:[^']|'')*)'", data))
    return sorted({n for n in names if re.search(r"\.(step|stp)$", n, re.I)})


def read_step(path):
    """The file as an OpenCascade document (millimetres, with names and colours)."""
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.STEPCAFControl import STEPCAFControl_Reader
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDocStd import TDocStd_Document
    from OCP.XCAFApp import XCAFApp_Application
    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("BinXCAF"))
    app.InitDocument(doc)
    reader = STEPCAFControl_Reader()
    reader.SetColorMode(True)
    reader.SetNameMode(True)
    if reader.ReadFile(path) != IFSelect_RetDone:
        raise StepError("%s cannot be read as a STEP file: export the assembly again as STEP AP214" % os.path.basename(path))
    if not reader.Transfer(doc):
        raise StepError("%s was read, but no solid came out of it: export the assembly again as STEP AP214" % os.path.basename(path))
    return doc


def label_name(label):
    from OCP.TDataStd import TDataStd_Name
    attr = TDataStd_Name()
    return attr.Get().ToExtString() if label.FindAttribute(TDataStd_Name.GetID_s(), attr) else None


def label_entry(label):
    from OCP.TCollection import TCollection_AsciiString
    from OCP.TDF import TDF_Tool
    s = TCollection_AsciiString()
    TDF_Tool.Entry_s(label, s)
    return s.ToCString()


def style_key(style):
    if style.IsSetColorSurf():
        c = style.GetColorSurfRGBA()
        rgb = c.GetRGB()
        return (round(rgb.Red(), 4), round(rgb.Green(), 4), round(rgb.Blue(), 4), round(c.Alpha(), 4))
    return None


def _copy_style(style):
    from OCP.XCAFPrs import XCAFPrs_Style
    s = XCAFPrs_Style()
    if style.IsSetColorSurf():
        s.SetColorSurf(style.GetColorSurfRGBA())
    return s


def trsf_matrix(trsf):
    import numpy as np
    m = np.eye(4)
    for r in range(1, 4):
        for c in range(1, 5):
            m[r - 1, c - 1] = trsf.Value(r, c)
    return m


def free_shapes(doc):
    from OCP.collections import Sequence_TDF_Label
    from OCP.XCAFDoc import XCAFDoc_DocumentTool
    st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    seq = Sequence_TDF_Label()
    st.GetFreeShapes(seq)
    return st, [seq.Value(i) for i in range(1, seq.Length() + 1)]


def walk_step(doc):
    """-> (name of the whole, occurrences). One root assembly is the whole: what is in it is listed. A file with one single
    part, or with several loose parts and no assembly around them, lists those parts themselves.

    An occurrence: product (name of the definition), name (name of this use of it), is_asm, W (4x4 to the world, mm),
    parent (index or None), def (key of the definition), style (colour key of this use, or None), visible,
    label (of the definition), node_style."""
    from OCP.XCAFDoc import XCAFDoc_DocumentTool
    from OCP.XCAFPrs import XCAFPrs_DocumentExplorer, XCAFPrs_DocumentExplorerFlags_None, XCAFPrs_Style
    st, free = free_shapes(doc)
    colours = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
    whole = len(free) == 1 and st.IsAssembly_s(free[0])
    skip = 1 if whole else 0
    occ, world_at, parent_at, seen_at = [], {}, {}, {-1: True}
    exp = XCAFPrs_DocumentExplorer(doc, XCAFPrs_DocumentExplorerFlags_None, XCAFPrs_Style())
    while exp.More():
        dn = exp.Current()
        depth = exp.CurrentDepth()
        W = trsf_matrix(dn.LocalTrsf.Transformation())
        if depth > 0:
            W = world_at[depth - 1] @ W
        world_at[depth] = W
        seen_at[depth] = seen_at[depth - 1] and colours.IsVisible_s(dn.Label) and colours.IsVisible_s(dn.RefLabel)
        if depth >= skip:
            style = _copy_style(dn.Style)
            parent_at[depth] = len(occ)
            occ.append({"product": label_name(dn.RefLabel) or "", "name": label_name(dn.Label) or "", "is_asm": bool(dn.IsAssembly), "W": W,
                        "parent": parent_at.get(depth - 1), "def": label_entry(dn.RefLabel), "style": style_key(style),
                        "visible": bool(seen_at[depth]), "label": dn.RefLabel, "node_style": style})
        else:
            parent_at[0] = None
        exp.Next()
    return (label_name(free[0]) or "") if len(free) == 1 else "", occ
