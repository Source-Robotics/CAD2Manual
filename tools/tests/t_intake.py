r"""Tests of the intake: step_extract.py, sub_extract.py, build_model.py, new_manual.py and the example.

usage (from the project folder):
    python tools/tests/t_intake.py [--only names,odd,pieces,model,sub,manual,example,real] [--jobs 4] [--scratch <folder>] [--keep]
                                   [--data <work folder> [--accepted <folder>]]

The STEP files are written by the test itself, with OpenCascade (the class Cad in examples/make_example.py). Everything is
made in a new folder under .cache/tests that is removed at the end (--scratch: in that folder, and it stays).
  names    the kind of a part by its name, names nobody gave
  odd      odd STEP files: same name and other shape, no names, unicode, inches and metres, one part, several bodies,
           broken files, hidden parts, no assembly around the parts, characters that would break an id
  pieces   which assembly stays in one piece, and saying it by hand
  model    build_model.py on what it did not know before: no folders, no mates, nothing fixed, everything fixed
  sub      one sub-assembly as its own manual: places, mates, which name is meant
  manual   new_manual.py: refuses, goes on after a failed stage, builds again with other options
  example  the whole chain on examples/make_example.py, with the clock
  real     only with --data: a work folder whose extract/ was filled by sw_extract.py, the larger the assembly the better. The
           STEP file alone must give the same units in the same places. The model must be the one that was accepted, byte for
           byte: --accepted is the folder with its model.glb and parts.json (default: what the work folder itself holds)
Without "real" it takes one to two minutes, "real" about two more.
exit code 0: no check failed. 1: at least one failed."""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
PROJECT = os.path.dirname(TOOLS)
sys.path[:0] = [HERE, TOOLS, os.path.join(PROJECT, "examples")]
import helpers                                                  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--only", default="names,odd,pieces,model,sub,manual,example,real")
ap.add_argument("--jobs", type=int, default=4)
ap.add_argument("--data", help="a work folder with an extraction from SolidWorks, for the part \"real\"; only read")
ap.add_argument("--accepted", help="the folder with the model that extraction has to give")
helpers.scratch_options(ap)
ARGS = ap.parse_args()
sys.stdout.reconfigure(encoding="utf-8")

import cad_common as cc                                         # noqa: E402
import make_example as me                                       # noqa: E402
from make_example import Cad, at, box, cyl                      # noqa: E402

OK = BAD = 0


def check(name, cond, more=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("ok      " if cond else "FAILED  ") + name + ("" if cond else "\n        " + str(more)[-900:]), flush=True)


def run(tool, *a):
    r = subprocess.run([sys.executable, os.path.join(TOOLS, tool), *[str(x) for x in a]], capture_output=True, text=True, encoding="utf-8", errors="replace")
    return r.returncode, r.stdout + r.stderr


def folder(*p):
    d = os.path.join(ARGS.scratch, *p)
    os.makedirs(d, exist_ok=True)
    return d


def read(*p):
    with open(os.path.join(ARGS.scratch, *p), encoding="utf-8") as f:
        return json.load(f)


def write_json(doc, *p):
    with open(os.path.join(ARGS.scratch, *p), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False)


class Case:
    """One STEP file through step_extract.py and build_model.py."""

    def __init__(self, name, draw=None, file=None, extract=(), model=(), stop_at=None):
        self.name, self.work = name, folder("w", name)
        self.file = file or os.path.join(folder("step"), name + ".step")
        self.extract_with, self.model_with, self.stop_at = extract, model, stop_at
        if draw is not None:
            cad = Cad()
            top = cad.assembly(name)
            draw(cad, top)
            cad.write(self.file)

    def go(self):
        self.code, self.said = run("step_extract.py", self.file, os.path.join(self.work, "extract"), *self.extract_with)
        self.tree, self.summary, self.parts, self.units = [], {}, None, {}
        if self.code == 0:
            self.tree, self.summary = read("w", self.name, "extract", "tree.json"), read("w", self.name, "extract", "summary.json")
            if self.stop_at != "extract":
                self.build()
        return self

    def build(self, *opts):
        code, said = run("build_model.py", self.work, *self.model_with, *opts)
        self.code, self.said = self.code or code, self.said + said
        if code == 0:
            self.parts = read("w", self.name, "model", "parts.json")
            self.units = {u["id"]: u for u in self.parts["units"]}
        return code, said

    def finding(self, kind):
        return next((f["text"] for f in self.summary.get("findings", []) if f["kind"] == kind), "")

    def one(self):
        return {c["name"] for c in self.tree if c.get("one_unit")}


def together(cases):
    with ThreadPoolExecutor(ARGS.jobs) as pool:
        return list(pool.map(lambda c: c.go(), cases))


def near(a, b, tol=0.01):
    return np.abs(np.array(a, dtype=float) - np.array(b, dtype=float)).max() <= tol


# ====================================================================== names
KINDS = {
    "fastener": ["ISO4762 M3x8", "DIN912", "DIN 912 M4 x 20", "Socket Head Cap Screw", "M3x8", "M2.5x6 SHCS", "ISO 7380 - M3x6", "DIN7991_M4x10", "M8x1.25x30",
                 "hex bolt M6x20", "#4-40 x 0.5", "1/4-20 x 1", "Zylinderschraube M3x10", "M3_8mm", "M2_5_8mm", "EN ISO 7045 M2x4", "set screw M4x5",
                 "screw with washer M3", "M3\u00d712", "Button head M3", "DIN EN ISO 4762 M5x16"],
    "nut": ["hex nut", "M3_nut", "DIN 934 M3", "Nyloc M4", "T-nut M5", "DIN985", "ISO 4032 M3", "Nut"],
    "washer": ["Washer M3", "DIN125", "ISO 7089 - 3", "Scheibe 3.2"],
    "insert": ["heat-set insert M3", "Heat_set M3x5x4", "Brass-insert"],
    "bearing": ["608ZZ", "608-2RS", "625zz", "F688ZZ", "6800ZZ", "bearing 6204", "LM8UU", "608", "MGN12H", "HR32008XJ"],
    "motor": ["NEMA17", "Motor", "Servo MG996R", "SG90", "XL430-W250", "28BYJ-48", "17HS4401", "BLDC 4108", "NEMA17_planetary_gearbox"],
    "pcb": ["PCB", "main board", "Arduino Nano", "Raspberry Pi 4", "ESP32 devkit", "Stepper_driver_PCB"],
    "belt": ["GT2 belt 200mm", "timing belt", "motor_belt"], "pulley": ["GT2 pulley 20T", "GT2_20T", "belt pulley", "60T_pulley", "6a99m020df0605"],
    "coupler": ["shaft coupler 5x8", "flexible coupling"], "sensor": ["hall sensor", "endstop", "AS5600", "limit switch"],
    "part": ["motor mount", "bearing holder", "PCB standoff", "belt tensioner", "screw terminal", "leadscrew T8", "bracket M3x8", "servo horn", "raspberry_pi_case",
             "keyboard", "shallow plate", "nut trap", "End cap", "M3x20 standoff", "threaded rod M8x200", "belt_cover_2", "Peanut", "hinge", "Part 605x20", "Cover for large bearing", "gear for large bearing",
             "ring_small_bearing", "housing for small bearing", "plate, large bearing version", "motor_gearbox_spacer"],
}


def names():
    wrong = ["%s: %s, not %s" % (n, cc.classify(n), k) for k, v in KINDS.items() for n in v if cc.classify(n) != k]
    check("names: the kind of %d names" % sum(map(len, KINDS.values())), not wrong, wrong)
    # a file that somebody is reading: Windows refuses to replace it, so the tools wait a moment
    old, new = folder("names") + "/held.json", folder("names") + "/held.json.tmp"
    for path, text in ((old, "old"), (new, "new")):
        with open(path, "w") as f:
            f.write(text)
    reader = open(old)
    threading.Timer(0.8, reader.close).start()
    try:
        cc.swap_in(new, old)
        with open(old) as f:
            said = f.read()
    except OSError as e:
        said = str(e)
    check("files: one that is being read is replaced as soon as it is free", said == "new" and not os.path.exists(new), said)
    poor = ["", "SOLID", "SOLID-3.STEP", "COMPOUND-16", "Body12", "Part1", "Part 1", "NAUO7", "=>[0:1:1:3]", "Open CASCADE STEP translator 7.7 1.1", "Part2^Clamp", "???"]
    good = ["Bracket", "608ZZ", "M3x8", "Arm 1", "\u5e95\u5ea7", "Dr\u017ea\u010d", "lid2", "4mm_tube", "id plate"]
    check("names: which are nobody's", all(map(cc.is_generic, poor)) and not any(map(cc.is_generic, good)),
          [n for n in poor if not cc.is_generic(n)] + [n for n in good if cc.is_generic(n)])


# ====================================================================== odd files
def odd():
    cube = box(0, 0, 0, 10, 10, 10)
    step = folder("step")

    def same_name(c, t):
        c.put(t, c.part("Bracket", cube))
        c.put(t, c.part("Bracket", box(0, 0, 0, 20, 10, 5)), at(20))
        c.put(t, c.part("bracket", cube), at(50))
        s = c.assembly("Bracket")                                # an assembly with the name of a part in it
        c.put(s, c.part("Plate", box(0, 0, 0, 30, 30, 2)))
        c.put(s, c.part("Post", cyl(3, 2, 20)))
        c.put(t, s, at(0, 40))

    def taken(c, t):                                             # the second name is somebody's own already
        c.put(t, c.part("Bracket", cube))
        c.put(t, c.part("Bracket", box(0, 0, 0, 20, 10, 5)), at(20))
        c.put(t, c.part("Bracket (2)", cyl(3, 0, 9)), at(60))

    def many(c, t):
        p = c.part("Post", cyl(2, 0, 30))
        c.put(t, c.part("Plate", box(-60, -60, -4, 60, 60, 0)))
        for k in range(12):
            c.put(t, p, at(-50 + 8 * k))

    def no_names(c, t):
        c.put(t, c.part("", cube), name="")
        c.put(t, c.part("", cyl(1, 0, 3)), at(90), name="")
        c.put(t, c.part("SOLID", cyl(3, 0, 20)), at(30), name="Pin of the lid:1")
        c.put(t, c.part("Lid", box(0, 0, 0, 5, 5, 5)), at(60))
        c.put(t, c.part("Body2", box(0, 0, 0, 5, 5, 9)), at(80), name="NAUO4")

    def unicode_names(c, t):
        for k, n in enumerate(("\u5e95\u5ea7", "Dr\u017ea\u010d le\u017eaja", "K\u00f6rper \u00d85", "It's a lid", "QPLACEHOLDERQ")):
            c.put(t, c.part(n, box(0, 0, 0, 5 + k, 5, 5)), at(20 * k))

    def bad_letters(c, t):
        c.put(t, c.part("1/4-20 x 1", me.socket_screw(5, 25)))
        c.put(t, c.part("a|b\\c", cube), at(30))
        c.put(t, c.part("  two\n lines  ", cyl(3, 0, 5)), at(60))

    def placed(c, t):
        a = c.assembly("Outer")
        b = c.assembly("Inner")
        p = c.part("Bar", box(0, 0, 0, 40, 6, 3))
        c.put(b, p, at(5, 0, 0, turn_z=30))
        c.put(b, c.part("Peg", cyl(2, 0, 10)))
        c.put(a, b, at(0, 10, 0, turn_x=90))
        c.put(a, c.part("Frame part", cube))
        c.put(t, a, at(100, 0, 7, turn_z=45))
        c.put(t, c.part("Foot", cube))

    def bodies(c, t):
        c.put(t, c.part("Housing", me.fuse(cube, box(20, 0, 0, 30, 10, 10), cyl(3, 0, 9, 50))))
        c.put(t, c.part("Cover", box(0, 0, 10, 60, 10, 12)))

    def wrapped(c, t):
        a, b = c.assembly("Machine"), c.assembly("Holder unit")
        c.put(t, a, at(3))
        c.put(a, b, at(0, 4))
        c.put(b, c.part("Left", cube))
        c.put(b, c.part("Right", cube), at(20))

    def fusion(c, t):
        for k in range(3):
            c.put(t, c.part("Component%d" % (k + 1), box(0, 0, 0, 5, 5, 5 + k)), at(10 * k), name="Component%d:1" % (k + 1))
        c.put(t, c.part("Frame v12", cube), at(60), name="Frame v12:1")

    def numbered(c, t):
        for k in range(9):
            c.put(t, c.part("Clamp_body%d.IGS" % (k + 1), box(0, 0, 0, 5, 5, 5 + k)), at(10 * k))

    def flat(c, t):
        from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeFace
        from OCP.gp import gp_Dir, gp_Pln, gp_Pnt
        c.put(t, c.part("Plate", cube))
        c.put(t, c.part("Sticker", BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(0, 0, 10), gp_Dir(0, 0, 1)), 1, 9, 1, 9).Face()))
        c.put(t, c.part("Axis line", BRepBuilderAPI_MakeEdge(gp_Pnt(0, 0, 0), gp_Pnt(0, 0, 50)).Edge()))

    def hidden(c, t):
        c.put(t, c.part("Plate", cube))
        p = c.part("Ghost", cyl(3, 0, 20))
        c.put(t, p, at(30))
        c.colours.SetVisibility(p, False)

    def units(c, t):
        c.put(t, c.part("Rail", box(0, 0, 0, 254, 25.4, 12.7)))
        c.put(t, c.part("Knob", cyl(10, 0, 20)), at(127, 0, 12.7))

    draws = [same_name, taken, many, no_names, unicode_names, bad_letters, placed, bodies, wrapped, fusion, numbered, flat, hidden]
    cases = {d.__name__: Case(d.__name__, d) for d in draws}
    # the escape most CAD programs write for letters outside ASCII
    c = cases["unicode_names"]
    with open(c.file, encoding="utf-8") as f:
        text = f.read()
    with open(c.file, "w", encoding="utf-8") as f:
        f.write(text.replace("QPLACEHOLDERQ", "\\X2\\%s\\X0\\ 7" % "\u0428\u0442\u0438\u0444\u0442".encode("utf-16-be").hex().upper()))
    c = cases["no_names"]                                         # an empty name; the writer above puts its own there
    with open(c.file, encoding="utf-8") as f:
        text = f.read()
    with open(c.file, "w", encoding="utf-8") as f:
        f.write(re.sub(r"PRODUCT\('Open CASCADE[^']*','Open CASCADE[^']*'", "PRODUCT('',''", text, count=1))
    # what Fusion says about itself
    c = cases["fusion"]
    with open(c.file, encoding="utf-8") as f:
        text = f.read()
    with open(c.file, "w", encoding="utf-8") as f:
        f.write(re.sub(r"'Open CASCADE STEP processor[^']*'", "'Autodesk Translation Framework v12'", text))
    # other units of length
    from OCP.Interface import Interface_Static
    for u in ("INCH", "M", "MM"):
        Interface_Static.SetCVal_s("write.step.unit", u)
        cases["in_" + u.lower()] = Case("in_" + u.lower(), units)
    # no assembly around the parts; one single part, with one body and with three
    for name, shapes in (("loose_roots", [("Left", cube), ("Right", box(20, 0, 0, 30, 10, 10))]), ("single", [("Knob", cyl(5, 0, 10))]),
                         ("merged", [("Machine", me.fuse(cube, box(20, 0, 0, 30, 10, 10), cyl(3, 0, 9, 50)))])):
        cad = Cad()
        for n, s in shapes:
            cad.part(n, s)
        cases[name] = Case(name, file=cad.write(os.path.join(step, name + ".step")))
    cases["merged_bodies"] = Case("merged_bodies", file=cases["merged"].file, extract=["--bodies"])
    cases["bodies_apart"] = Case("bodies_apart", file=cases["bodies"].file, extract=["--bodies"])
    # files that cannot be used
    with open(cases["many"].file, "rb") as f:
        whole = f.read()
    broken = {"cut_off": whole[:len(whole) // 2], "empty": b"", "not_step": b"<html>not found</html>", "zipped": b"PK\x03\x04" + whole[:100],
              "no_data": whole[:whole.index(b"DATA;")] + b"DATA;\nENDSEC;\nEND-ISO-10303-21;\n", "only_lines": None}
    cad = Cad()
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge
    from OCP.gp import gp_Pnt
    cad.part("Line", BRepBuilderAPI_MakeEdge(gp_Pnt(0, 0, 0), gp_Pnt(0, 0, 50)).Edge())
    cad.write(os.path.join(step, "only_lines.step"))
    for n, data in broken.items():
        if data is not None:
            with open(os.path.join(step, n + ".step"), "wb") as f:
                f.write(data)
        cases[n] = Case(n, file=os.path.join(step, n + ".step"))
    # every part a file of its own beside the assembly
    from OCP.STEPCAFControl import STEPCAFControl_Writer
    from OCP.STEPControl import STEPControl_AsIs
    cad = Cad()
    top = cad.assembly("Rig")
    cad.put(top, cad.part("Bed", box(-40, -20, 0, 40, 20, 10)))
    post = cad.part("Post", cyl(3, 10, 20))
    cad.put(top, post, at(-20))
    cad.put(top, post, at(20))
    cad.shapes.UpdateAssemblies()
    w = STEPCAFControl_Writer()
    w.SetNameMode(True)
    w.Transfer(cad.doc, STEPControl_AsIs, "part_")
    here = os.getcwd()
    os.chdir(folder("step", "apart"))                             # it writes the parts into the current folder
    w.Write("apart.step")
    os.chdir(here)
    shutil.copytree(folder("step", "apart"), folder("step", "apart_less"), dirs_exist_ok=True)
    lost = sorted(f for f in os.listdir(folder("step", "apart_less")) if f != "apart.step")[-1]
    os.remove(os.path.join(folder("step", "apart_less"), lost))
    for n in ("apart", "apart_less"):
        cases[n] = Case(n, file=os.path.join(folder("step", n), "apart.step"))
    cases["not_there"] = Case("not_there", file=os.path.join(step, "nowhere.step"))
    together(cases.values())
    C = type("C", (), cases)

    failed = [n for n, c in cases.items() if c.code and n not in list(broken) + ["not_there", "apart_less"]]
    check("odd: every usable file gives a model", not failed, [(n, cases[n].said[-300:]) for n in failed])
    check("odd: one name, two shapes", {"Bracket-1", "Bracket (2)-1", "Bracket-2"} <= set(C.same_name.units), list(C.same_name.units))
    check("odd: ... and the file says so", "2 different parts" in C.same_name.finding("one name, several shapes"), C.same_name.summary.get("findings"))
    check("odd: ... also when the second name is taken", len(set(C.taken.units)) == 3 == len({u["file"] for u in C.taken.units.values()}) and
          near(C.taken.units["Bracket (2)-1"]["box"], [[57, -3, 0], [63, 3, 9]], 0.1), [(i, u["file"], u["box"]) for i, u in C.taken.units.items()])
    check("odd: a part and an assembly with one name", any(g["file"].lower().startswith("bracket") for g in C.same_name.parts["groups"]) and
          len(C.same_name.units) == 5, C.same_name.units.keys())
    m = C.many
    check("odd: one part used twelve times", {"Post-%d" % k for k in range(1, 13)} <= set(m.units) and len({u["mesh"] for u in m.units.values()}) == 2, list(m.units))
    check("odd: the same file gives the same ids", [c["name"] for c in Case("many2", file=m.file, stop_at="extract").go().tree] == [c["name"] for c in m.tree])
    n = C.no_names
    check("odd: no names", {"unnamed part-1", "unnamed part (2)-1", "Pin of the lid-1", "Lid-1", "Body2-1"} == set(n.units) and "names useless" in [f["kind"] for f in n.summary["findings"]],
          (list(n.units), n.summary["findings"]))
    u = C.unicode_names
    want = {"\u5e95\u5ea7-1", "Dr\u017ea\u010d le\u017eaja-1", "K\u00f6rper \u00d85-1", "It's a lid-1", "\u0428\u0442\u0438\u0444\u0442 7-1"}
    check("odd: unicode names and the \\X2\\ escape", set(u.units) == want, list(u.units))
    b = C.bad_letters
    check("odd: letters that would break an id", set(b.units) == {"1_4-20 x 1-1", "a_b_c-1", "two lines-1"} and b.units["1_4-20 x 1-1"]["file"] == "1/4-20 x 1"
          and b.units["1_4-20 x 1-1"]["kind"] == "fastener", [(k, v["file"], v["kind"]) for k, v in b.units.items()])
    p = C.placed
    bar = p.units.get("Outer-1/Inner-1/Bar-1")
    # the corner of the bar, turned and moved three times
    rot = lambda ax, d: np.array([[1, 0, 0], [0, np.cos(d), -np.sin(d)], [0, np.sin(d), np.cos(d)]] if ax == "x" else [[np.cos(d), -np.sin(d), 0], [np.sin(d), np.cos(d), 0], [0, 0, 1]])      # noqa: E731
    w = rot("z", np.pi / 4) @ (rot("x", np.pi / 2) @ (rot("z", np.pi / 6) @ np.array([40, 6, 3.0]) + [5, 0, 0]) + [0, 10, 0]) + [100, 0, 7]
    got = (np.array(bar["matrix"]).reshape(4, 4) @ [40, 6, 3, 1])[:3] if bar else None
    check("odd: places three levels deep", bar is not None and near(got, w), (list(p.units), got, w))
    check("odd: groups inside groups", [g["id"] for g in p.parts["groups"]] == ["Outer-1", "Outer-1/Inner-1"], p.parts["groups"])
    check("odd: a part of several bodies stays one part", len(C.bodies.units) == 2, list(C.bodies.units))
    check("odd: --bodies takes it apart", len(C.bodies_apart.units) == 4 and sum(1 for i in C.bodies_apart.units if "Housing body" in i) == 3, (list(C.bodies_apart.units), C.bodies_apart.said[-500:]))
    check("odd: a merged assembly is recognised", "3 bodies" in C.merged.finding("one part") and "--bodies" in C.merged.finding("one part") and len(C.merged.units) == 1, C.merged.summary.get("findings"))
    check("odd: ... and --bodies takes it apart", len(C.merged_bodies.units) == 3, (list(C.merged_bodies.units), C.merged_bodies.said[-400:]))
    check("odd: outer levels that hold nothing else are left out", set(C.wrapped.units) == {"Left-1", "Right-1"} and near(C.wrapped.units["Right-1"]["box"], [[23, 4, 0], [33, 14, 10]]),
          [(k, v["box"]) for k, v in C.wrapped.units.items()])
    check("odd: Fusion's default names and version numbers", "Frame-1" in C.fusion.units and "names useless" in [f["kind"] for f in C.fusion.summary["findings"]],
          (list(C.fusion.units), C.fusion.summary["findings"]))
    check("odd: numbered names are called useless, with what to do", "9 of 9" in C.numbered.finding("names useless") and "STEP AP214" in C.numbered.finding("names useless"), C.numbered.summary["findings"])
    check("odd: a flat face and a line are left out and said", set(C.flat.units) == {"Plate-1"} and {o["why"] for o in C.flat.parts["omitted"]} ==
          {"only a flat surface", "no geometry in the STEP export"}, (list(C.flat.units), C.flat.parts and C.flat.parts["omitted"]))
    check("odd: a hidden part is left out and said", set(C.hidden.units) == {"Plate-1"} and "Ghost" in C.hidden.finding("hidden") and C.hidden.parts["omitted"][0]["why"] == "hidden",
          (list(C.hidden.units), C.hidden.summary["findings"]))
    for unit in ("in_inch", "in_m", "in_mm"):
        c = cases[unit]
        check("odd: a file %s is read in millimetres" % unit.replace("_", " "), near(c.units["Rail-1"]["box"], [[0, 0, 0], [254, 25.4, 12.7]]) and near(
            c.units["Knob-1"]["centre"], [127, 0, 22.7], 0.05) and c.summary["file_unit"] == {"in_inch": "inch", "in_m": "m", "in_mm": "mm"}[unit],
            ([v["box"] for v in c.units.values()], c.summary.get("file_unit")))
    check("odd: parts without an assembly around them", set(C.loose_roots.units) == {"Left-1", "Right-1"}, list(C.loose_roots.units))
    check("odd: one single part", set(C.single.units) == {"Knob-1"} and "one single part" in C.single.finding("one part"), C.single.summary.get("findings"))
    check("odd: an assembly with every part in a file of its own", {"Bed-1", "Post-1", "Post-2"} == set(C.apart.units) and near(C.apart.units["Post-2"]["centre"], [20, 0, 15], 0.05),
          (list(C.apart.units), C.apart.said[-400:]))
    check("odd: ... one of them is missing: refused, and says which", C.apart_less.code == 2 and lost in C.apart_less.said and "Traceback" not in C.apart_less.said, C.apart_less.said)
    words = {"cut_off": "breaks off", "empty": "is empty", "not_step": "not a STEP file", "zipped": "compressed", "no_data": "export", "only_lines": "export", "not_there": "no file"}
    for n, w in words.items():
        c = cases[n]
        line = c.said.strip().splitlines()[-1] if c.said.strip() else ""
        check("odd: %s: refused with one sentence, nothing written" % n, c.code == 2 and w in line and "Traceback" not in c.said and not os.path.exists(os.path.join(c.work, "extract", "tree.json")), c.said)


# ====================================================================== one piece or not
def pieces():
    def small(c, b, names_, z=1.6):
        for k in range(12):
            c.put(b, c.part(names_(k), box(-0.8, -0.4, 0, 0.8, 0.4, 0.5 + 0.01 * k)), at(-10 + 2 * k, 3 * (k % 3), z))

    def draw(c, t):
        c.put(t, c.part("Frame", box(-100, -100, -8, 100, 100, 0)))
        c.put(t, me.board(c, "Controller board"), at(-60))
        anon = c.assembly("Main electronics")                    # no telling name in it, only the look of a board
        c.put(anon, c.part("Substrate", box(-15, -15, 0, 15, 15, 1.6)))
        small(c, anon, lambda k: "Thing %s" % "abcdefghijkl"[k])
        c.put(t, anon, at(-20))
        conv = c.assembly("Gearbox housing")                     # what a converter makes of one part with several solids
        c.put(conv, c.part("SOLID", cyl(8, 0, 5)))
        c.put(conv, c.part("SOLID-1", cyl(8, 5, 9)))
        c.put(t, conv, at(20))
        ball = c.assembly("608ZZ")
        c.put(ball, c.part("Outer ring", me.cut(cyl(11, 0, 7), cyl(9, -1, 8))))
        c.put(ball, c.part("Inner ring", me.cut(cyl(6, 0, 7), cyl(4, -1, 8))))
        c.put(t, ball, at(50))
        named = c.assembly("Camera module.step")
        c.put(named, c.part("Lens", cyl(3, 0, 5)))
        c.put(named, c.part("Bracket", box(0, 5, 0, 5, 9, 5)))
        c.put(t, named, at(70))
        # what stays apart
        unit = c.assembly("Motor assembly")
        c.put(unit, c.part("NEMA17", box(0, 0, 0, 42, 42, 40)))
        c.put(unit, c.part("Bracket plate", box(0, 0, 40, 42, 42, 44)))
        c.put(unit, c.part("M3x8", me.socket_screw(3, 8)), at(5, 5, 44))
        c.put(t, unit, at(0, 40))
        drive = c.assembly("Motor")                              # called like a bought thing, but it holds a pulley and a bracket
        c.put(drive, c.part("NEMA17", box(0, 0, 0, 42, 42, 40)))
        c.put(drive, c.part("GT2 pulley 20T", cyl(8, 40, 50, 21, 21)))
        c.put(drive, c.part("Motor bracket", box(0, 0, 40, 42, 5, 60)))
        c.put(t, drive, at(50, 40))
        rack = c.assembly("Electronics box")                     # a box with a board in it: the board is one thing, the box is built
        c.put(rack, c.part("Case", me.cut(box(-40, -40, -5, 40, 40, 30), box(-37, -37, -2, 37, 37, 31))))
        c.put(rack, me.board(c, "Relay board"))
        c.put(rack, c.part("Case lid", box(-40, -40, 30, 40, 40, 33)))
        for x in (-38, 38):
            c.put(rack, c.part("M3x10", me.socket_screw(3, 10)), at(x, 38, 33))
        c.put(t, rack, at(0, -60))
        plate = c.assembly("Magnet plate")                       # a plate with screws on it is no board
        c.put(plate, c.part("Steel plate", box(-20, -20, 0, 20, 20, 2)))
        for k in range(8):
            c.put(plate, c.part("M2x4", me.socket_screw(2, 4)), at(-14 + 4 * k, 0, 2))
        c.put(t, plate, at(60, -60))

    c = Case("pieces", draw).go()
    if c.code:
        return check("pieces: the file gives a model", False, c.said)
    one = {n.rpartition("/")[2] for n in c.one()}
    check("pieces: boards, by names and by look; a converter's solids; a bearing; an imported name", {"Controller board-1", "Main electronics-1", "Gearbox housing-1", "608ZZ-1",
          "Camera module.step-1", "Relay board-1"} == one, one)
    groups = {g["id"] for g in c.parts["groups"]}
    check("pieces: what the designer built stays apart", groups == {"Motor assembly-1", "Motor-1", "Electronics box-1", "Magnet plate-1"}, groups)
    check("pieces: the kinds of what stays in one piece", [c.units[i]["kind"] for i in ("Controller board-1", "Main electronics-1", "608ZZ-1", "Electronics box-1/Relay board-1", "Gearbox housing-1")]
          == ["pcb", "pcb", "bearing", "pcb", "part"], {i: u["kind"] for i, u in c.units.items()})
    check("pieces: the reasons are written down", all(x["why"] for x in c.summary["one_piece"]) and len(c.summary["one_piece"]) == 6, c.summary["one_piece"])
    n = len(c.units)
    code, said = c.build("--one", "Motor assembly", "--apart", "608ZZ-1")
    check("pieces: said by hand (--one, --apart)", code == 0 and "Motor assembly-1" in c.units and "608ZZ-1/Outer ring-1" in c.units and len(c.units) == n - 3 + 1 + 2 - 1, (said[-300:], len(c.units), n))
    code, said = c.build("--one", "Motr assembly")
    check("pieces: a name that is not there: refused, and what is close", code == 2 and '"Motor assembly"' in said, said)


# ====================================================================== the model
def model():
    from collections import Counter

    def two_fingers(c, t):
        c.put(t, c.part("Palm", box(-40, -20, 0, 40, 20, 10)))
        f = c.assembly("Finger")
        c.put(f, c.part("Link", box(-4, -4, 10, 4, 4, 50)))
        c.put(f, c.part("Tip", box(-4, -4, 50, 4, 4, 60)))
        c.put(t, f, at(-30))
        c.put(t, f, at(30))
        s = c.part("M3x8", me.socket_screw(3, 8))
        c.put(t, s, at(0, 0, 10))

    def only_screws_loose(c, t):
        a, b = c.assembly("Lower half"), c.assembly("Upper half")
        c.put(a, c.part("Tray", box(0, 0, 0, 40, 40, 5)))
        c.put(a, c.part("Pin", cyl(2, 5, 9, 20, 20)))
        c.put(b, c.part("Hood", box(0, 0, 10, 40, 40, 14)))
        c.put(b, c.part("Knob", cyl(3, 14, 20, 20, 20)))
        c.put(t, a)
        c.put(t, b)
        c.put(t, c.part("M3x5", me.socket_screw(3, 5)), at(5, 5, 14))

    def nothing_named(c, t):
        c.put(t, c.part("\u5e95\u5ea7", box(0, 0, 0, 40, 40, 5)))
        for n in ("\u5939\u722a", "\u624b\u8155"):
            s = c.assembly(n)
            c.put(s, c.part(n + "A", box(0, 0, 5, 5, 5, 9)))
            c.put(s, c.part(n + "B", box(0, 0, 9, 5, 5, 12)))
            c.put(t, s, at(10 if n[0] == "\u5939" else 25))

    a, b, d = together([Case("two_fingers", two_fingers), Case("only_screws_loose", only_screws_loose), Case("nothing_named", nothing_named)])
    check("model: a chapter for the loose parts, one for every copy of a sub-assembly", a.parts and a.parts["chapters"] == ["two_fingers", "Finger", "Finger 2"], a.parts and a.parts["chapters"])
    check("model: every unit has a chapter that exists", all(u["chapter"] in c.parts["chapters"] for c in (a, b, d) for u in c.parts["units"]))
    check("model: loose screws go to the nearest part, no chapter of their own", b.parts["chapters"] == ["Lower half", "Upper half"] and b.units["M3x5-1"]["chapter"] == "Upper half",
          (b.parts["chapters"], b.units["M3x5-1"]["chapter"]))
    slugs = [cc.slug_of(c) or "chapter" for c in d.parts["chapters"]]
    check("model: chapters without a latin letter keep apart", len(set(slugs)) == 3, d.parts["chapters"])
    check("model: nothing is fixed unless it is said", not any(u["fixed"] for u in a.parts["units"]))
    code, said = a.build("--base", "palm", "--up", "0,0,-1")
    check("model: --base and --up", code == 0 and [u["id"] for u in a.parts["units"] if u["fixed"]] == ["Palm-1"] and near(a.parts["cadUp"], [0, 0, -1]), said)
    for opts, word in ((("--base", "Plam"), '"Palm"'), (("--up", "0,0"), "three numbers"), (("--up", "a,b,c"), "three numbers")):
        code, said = a.build(*opts)
        check("model: %s %s: refused with one sentence" % opts, code == 2 and word in said and "Traceback" not in said, said)
    # a SolidWorks-like tree: folders that hold nothing, several parts fixed
    tree, features = read("w", "two_fingers", "extract", "tree.json"), read("w", "two_fingers", "extract", "features.json")
    top = features["<top>"]
    folders = [{"name": "Empty", "type": "FtrFolder"}, {"name": "Empty___EndTag___", "type": "FtrFolder"}]
    work = folder("w", "folders", "extract")
    shutil.copytree(os.path.join(a.work, "extract"), work, dirs_exist_ok=True)
    write_json(dict(features, **{"<top>": folders + top}), "w", "folders", "extract", "features.json")
    write_json([dict(c, fixed=c["parent"] is None) for c in tree], "w", "folders", "extract", "tree.json")
    code, said = run("build_model.py", os.path.dirname(work))
    p = read("w", "folders", "model", "parts.json") if code == 0 else None
    check("model: a folder with nothing in it is no chapter; of several fixed parts the largest counts", code == 0 and "Empty" not in p["chapters"] and
          [u["id"] for u in p["units"] if u["fixed"]] == ["Palm-1"] and all(u["chapter"] in p["chapters"] for u in p["units"]), said[-600:])
    # a folder that holds something, beside parts in no folder
    write_json(dict(features, **{"<top>": [{"name": "Hand", "type": "FtrFolder"}, top[0], {"name": "Hand___EndTag___", "type": "FtrFolder"}] + top[1:]}), "w", "folders", "extract", "features.json")
    code, said = run("build_model.py", os.path.dirname(work))
    p = read("w", "folders", "model", "parts.json") if code == 0 else None
    check("model: folders of the designer are the chapters, sub-assemblies outside them come after", code == 0 and p["chapters"] == ["Hand", "Finger"] and Counter(
        u["chapter"] for u in p["units"]) == {"Hand": 2, "Finger": 4}, (said[-300:], p and p["chapters"]))
    # the wrong STEP file beside a tree
    shutil.copyfile(b.file, os.path.join(work, "assembly.step"))
    code, said = run("build_model.py", os.path.dirname(work))
    check("model: a STEP file that is not the tree's is noticed", code == 2 and "not the file" in said, said[-400:])


# ====================================================================== one sub-assembly
def sub():
    c = Case("whole", lambda cad, top: cad.put(top, me.turntable(cad), at(10, 20, 30, turn_z=30)))
    c.go()
    if c.code:
        return check("sub: the whole gives a model", False, c.said)
    out = os.path.join(folder("w", "unit"), "extract")
    code, said = run("sub_extract.py", c.work, "motor unit", out)
    code2, said2 = run("build_model.py", os.path.dirname(out)) if code == 0 else (1, "")
    if code or code2:
        return check("sub: one sub-assembly on its own", False, said + said2)
    p = read("w", "unit", "model", "parts.json")
    units = {u["id"]: u for u in p["units"]}
    row = next(r for r in c.tree if r["name"] == "Motor unit-1")
    W = np.eye(4)
    W[:3, :3], W[:3, 3] = np.array(row["xform"][:9]).reshape(3, 3).T, np.array(row["xform"][9:12]) * 1000
    off = max(np.abs(np.linalg.inv(W) @ np.array(c.units["Motor unit-1/" + i]["matrix"]).reshape(4, 4) - np.array(u["matrix"]).reshape(4, 4)).max() for i, u in units.items())
    check("sub: its units, without the prefix, seen from its own frame", len(units) == 8 and off < 1e-6 and near(units["Motor bracket-1"]["box"][0], [-25, -45, 0]), (list(units), off))
    check("sub: one chapter, named after it", p["chapters"] == ["Motor unit"], p["chapters"])
    out2 = os.path.join(folder("w", "unit2"), "extract")
    code, said = run("sub_extract.py", c.work, "Controller board", out2)
    check("sub: a board is no sub-assembly; the message lists what there is", code == 2 and "Turntable head-1" in said and not os.path.exists(out2), said)
    code, said = run("sub_extract.py", os.path.join(ARGS.scratch, "nowhere"), "x", out2)
    check("sub: no such work folder: one sentence", code == 2 and "Traceback" not in said, said)


# ====================================================================== new_manual.py
def manual():
    into = folder("manuals")
    step = os.path.join(folder("step"), "manual.step")
    cad = Cad()
    top = cad.assembly("Vice")
    cad.put(top, cad.part("Bed", box(-40, -20, 0, 40, 20, 10)))
    j = cad.assembly("Jaw")
    cad.put(j, cad.part("Block", box(-5, -20, 10, 5, 20, 30)))
    cad.put(j, cad.part("Pad", box(5, -20, 12, 7, 20, 28)))
    cad.put(top, j, at(-20))
    s = cad.part("M3x8", me.socket_screw(3, 8))
    cad.put(top, s, at(30, 0, 10))
    cad.put(top, s, at(30, 0, 10))                                # drawn twice
    cad.put(top, s, at(400, 0, 10))                               # in nothing, far away
    cad.write(step)

    def new(*a):
        code, said = run("new_manual.py", *a, "--into", into)
        return code, said

    code, said = new("vice", step, "--port", "8149")
    check("manual: made, planned, and said in plain words", code == 0 and "6 parts to put together" in said and "3 screws: 3 x M3\u00d78" in said and "1 sub-assembly: Jaw-1" in said
          and "--port 8149" in said and "review=1" in said, said)
    check("manual: what looks wrong", "drawn twice in the same place: M3x8-2" in said and "M3x8-3" in said and "screw is in nothing" in said, said)
    before = {f: hashlib.sha1(open(os.path.join(into, "vice", f), "rb").read()).hexdigest() for f in ("steps.json", "intake.json", os.path.join("model", "model.glb"))}
    code, said = new("vice", step)
    after = {f: hashlib.sha1(open(os.path.join(into, "vice", f), "rb").read()).hexdigest() for f in before}
    check("manual: an existing folder is not overwritten", code == 2 and before == after and "--go-on" in said, said)
    code, said = new("vice", "--go-on", "--base", "Bett")
    check("manual: a base that is not there stops at the model, and names what to do", code == 1 and '"Bed"' in said and "--go-on --base" in said, said)
    code, said = new("vice", "--go-on", "--base", "Bed", "--one", "Jaw")
    p = read("manuals", "vice", "model", "parts.json")
    check("manual: --go-on continues there, with other options", code == 0 and "built on: Bed-1" in said and [u["id"] for u in p["units"]] == ["Bed-1", "Jaw-1", "M3x8-1", "M3x8-2", "M3x8-3"], said)
    code, said = run("build_model.py", os.path.join(into, "vice"))
    check("manual: build_model.py alone gives the same model (what was said is kept)", code == 0 and p == read("manuals", "vice", "model", "parts.json"), said)
    # a step approved and changed by hand stays through every model that is built after it
    doc = read("manuals", "vice", "steps.json")
    doc["steps"][0].update(status="approved", title="The bed, said by hand")
    write_json(doc, "manuals", "vice", "steps.json")
    kept = []
    for more in (["--apart", "Jaw"], ["--up", "0,1,0"], ["--up", "0,0,1"]):
        code, said = new("vice", "--go-on", *more)
        first = read("manuals", "vice", "steps.json")["steps"][0]
        kept.append((code, first["title"], first["status"]))
    check("manual: an approved step stays, however often the model is built again", kept == [(0, "The bed, said by hand", "approved")] * 3, (kept, said))
    # an assembly with a chapter of its own becomes one piece: the chapter goes, because that was said, and what was said about its steps is named
    doc = read("manuals", "vice", "steps.json")
    mine = next(i for i, s in enumerate(doc["steps"]) if [u for x in s["parts"] for u in x["units"]] == ["Jaw-1/Pad-1"])
    doc["steps"][mine].update(status="approved")
    write_json(doc, "manuals", "vice", "steps.json")
    code, said = new("vice", "--go-on", "--one", "Jaw")
    check("manual: --one for an assembly that was planned already: planned again, and the approved step that went with it is named",
          code == 0 and "ABOUT WHAT YOU SAID" in said and "EDIT LOST: step %s" % doc["steps"][mine]["id"] in said and "regrouped" not in read("manuals", "vice", "intake.json"), said)
    r = subprocess.run([sys.executable, "-c", "import os, sys; sys.path.insert(0, %r); import new_manual as n; os.getcwd = lambda: 'Q:\\cad'; "
                        "sys.argv = ['new_manual.py', 'drive', %r, '--into', %r]; n.main()" % (TOOLS, step, into)], capture_output=True, text=True, encoding="utf-8", errors="replace")
    check("manual: the command given on another drive", r.returncode == 0 and "Traceback" not in r.stderr, r.stdout + r.stderr)
    # a stage that fails: the extraction was cut off
    bad = os.path.join(folder("step"), "bad.step")
    with open(step, "rb") as f:
        data = f.read()
    with open(bad, "wb") as f:
        f.write(data[:data.index(b"DATA;")] + b"DATA;\nENDSEC;\nEND-ISO-10303-21;\n")
    code, said = new("later", bad)
    check("manual: a stage that fails is named, with its message and its log", code == 1 and "reading the CAD failed" in said and "extract.log" in said and "Traceback" not in said, said)
    with open(bad, "wb") as f:
        f.write(data)
    code, said = new("later", "--go-on", "--until", "model")
    check("manual: --go-on after the file was put right; --until stops where told", code == 0 and "Stopped after \"model\"" in said and not os.path.exists(os.path.join(into, "later", "steps.json")), said)
    code, said = new("later", "--go-on")
    check("manual: ... and on to the end", code == 0 and os.path.exists(os.path.join(into, "later", "steps.json")), said)
    code, said = new("jaw", "--from", os.path.join(into, "later"), "--sub", "Jaw")
    check("manual: --from --sub", code == 0 and "2 parts to put together" in said, said)
    for args, word in ((("x1", step[:-5] + ".sldprt"), "no file"), (("x2",), "say what to read"), (("x3", "--from", into), "belong together"), (("a/b", step), "folder name"), (("aux", step), "folder name"), (("com1.txt", step), "folder name"), (("v" * 200, step), "folder name"),
                       (("x4", "--go-on"), "intake.json")):
        code, said = new(*args)
        check("manual: %s: refused, nothing made" % " ".join(os.path.basename(a) for a in args), code == 2 and word in said and "Traceback" not in said and
              not os.path.exists(os.path.join(into, args[0])), said)
    # SolidWorks is open: said before anything is made (the test only pretends)
    asm = os.path.join(folder("step"), "machine.SLDASM")
    open(asm, "wb").close()
    code, said = run("sw_extract.py", asm, folder("no_solidworks"), "--step")
    check("manual: sw_extract.py alone starts no SolidWorks either while NO_SOLIDWORKS is set", code == 1 and "NO_SOLIDWORKS" in said and not os.listdir(folder("no_solidworks")), said)
    r = subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, %r); import new_manual as n; n.solidworks_runs = lambda: True; "
                        "sys.argv = ['new_manual.py', 'machine', %r, '--into', %r]; n.main()" % (TOOLS, asm, into)], capture_output=True, text=True, encoding="utf-8")
    check("manual: SolidWorks is open: says to close it, makes nothing", r.returncode == 2 and "close it" in r.stderr and not os.path.exists(os.path.join(into, "machine")), r.stderr)


# ====================================================================== the example
def example():
    t0 = time.perf_counter()
    step = os.path.join(folder("step"), "turntable.step")
    r = subprocess.run([sys.executable, os.path.join(PROJECT, "examples", "make_example.py"), step], capture_output=True, text=True)
    code, said = run("new_manual.py", "turntable", step, "--into", folder("manuals"))
    secs = time.perf_counter() - t0
    check("example: from nothing to a plan", r.returncode == 0 and code == 0, r.stderr + said)
    if code:
        return
    p, s = read("manuals", "turntable", "model", "parts.json"), read("manuals", "turntable", "steps.json")
    check("example: 44 parts, 23 screws of seven kinds, 4 washers, 3 sub-assemblies, nothing odd", len(p["units"]) == 44 and len(p["groups"]) == 3 and
          "23 screws: 4 x M3\u00d75, 4 x M3\u00d78, 4 x M3\u00d78 countersunk, 4 x M4\u00d710, 4 x M4\u00d712, 2 x M3\u00d76 set, 1 x M3\u00d74 set" in said and
          "4 washers" in said and "Nothing looks wrong." in said, said)
    placed = [u for st in s["steps"] for part in st["parts"] for u in (part.get("units") or [part.get("unit")] if isinstance(part, dict) else [part]) if u]
    check("example: the plan places every part", {u["id"] for u in p["units"]} <= set(placed), sorted({u["id"] for u in p["units"]} - set(placed)))
    check("example: colours came along", len({m for m in re.findall(rb"srgb_([0-9a-f]{6})", open(os.path.join(ARGS.scratch, "manuals", "turntable", "model", "model.glb"), "rb").read())}) >= 7)
    check("example: under two minutes (%.0f s)" % secs, secs < 120)
    way = np.array(json.loads(re.search(r'"id": "motor-power".*?"points": (\[\[.*?\]\])', helpers.guide("review-and-rules.md"), re.S).group(1)), dtype=float)
    way = np.concatenate([np.linspace(a, b, 60) for a, b in zip(way, way[1:])])
    lo, hi = next(np.array(u["box"]) for u in p["units"] if u["file"] == "Table plate")
    check("example: the cable that the guide draws does not go through the table", not np.all((way > lo) & (way < hi), axis=1).any(), (way.max(0), lo, hi))
    # an assembly becomes one piece after its steps were approved: the model is fine, the steps are not. And what is in it cannot be taken apart any more
    for st in s["steps"]:
        st["status"] = "approved"
    write_json(s, "manuals", "turntable", "steps.json")
    code, said = run("new_manual.py", "turntable", "--go-on", "--one", "Motor unit", "--into", folder("manuals"))
    check("example: nothing is called fine above steps that were lost", code == 0 and "EDIT LOST" in said.partition("ABOUT WHAT YOU SAID")[2] and
          "Nothing looks wrong in the model. Look at what is said at the end about your steps." in said and "--apart" not in said, said)
    code, said = run("new_manual.py", "turntable", "--go-on", "--apart", "NEMA17 stepper motor", "--into", folder("manuals"))
    check("example: --apart inside an assembly of one piece says that it changes nothing, and what does", code == 0 and
          "--apart \"NEMA17 stepper motor\" changes nothing: it is inside \"Motor unit\", which is mounted in one piece. Say --apart \"Motor unit\" first." in said, said)
    code, said = run("new_manual.py", "turntable", "--go-on", "--apart", "Motor unit", "--until", "model", "--into", folder("manuals"))
    check("example: ... and then both are taken apart", code == 0 and "changes nothing" not in said and
          "Motor unit-1/NEMA17 stepper motor-1" not in {u["id"] for u in read("manuals", "turntable", "model", "parts.json")["units"]}, said)


# ====================================================================== a large assembly from SolidWorks
def real():
    if not ARGS.data:
        return print("        (real: skipped, it needs --data)")
    src = os.path.join(ARGS.data, "extract")
    if not os.path.isfile(os.path.join(src, "assembly.step")):
        return check("real: there is an extraction in %s" % ARGS.data, False)
    sw, st, wr = os.path.join(folder("w", "real_sw")), os.path.join(folder("w", "real_step")), os.path.join(folder("w", "real_sub"))
    shutil.copytree(src, os.path.join(sw, "extract"), dirs_exist_ok=True)
    asm = next((c["name"] for c in read("w", "real_sw", "extract", "tree.json") if c["path"].lower().endswith(".sldasm") and not cc.IMPORTED.search(c["path"][:-7])
                and read("w", "real_sw", "extract", "features.json").get(c["path"])), None)
    jobs = [lambda: run("build_model.py", sw),
            lambda: [run("step_extract.py", os.path.join(src, "assembly.step"), os.path.join(st, "extract")), run("build_model.py", st)][-1],
            lambda: [run("sub_extract.py", sw, asm, os.path.join(wr, "extract")), run("build_model.py", wr)][-1] if asm else (0, "")]
    with ThreadPoolExecutor(3) as pool:
        res = list(pool.map(lambda j: j(), jobs))
    check("real: three models built", all(r[0] == 0 for r in res), [r[1][-500:] for r in res])
    if any(r[0] for r in res):
        return
    sha = lambda p: hashlib.sha1(open(p, "rb").read()).hexdigest()      # noqa: E731
    for good in [ARGS.accepted] if ARGS.accepted else [os.path.join(ARGS.data, "model", "as-extracted"), os.path.join(ARGS.data, "model")]:
        if os.path.isfile(os.path.join(good, "parts.json")):
            check("real: the model is the accepted one, byte for byte", all(sha(os.path.join(good, f)) == sha(os.path.join(sw, "model", f)) for f in ("model.glb", "parts.json")), good)
            break
    a, b = read("w", "real_sw", "model", "parts.json"), read("w", "real_step", "model", "parts.json")
    left, worst, lost, kinds = list(b["units"]), 0.0, [], []
    for u in a["units"]:
        v = min(left, key=lambda v: np.abs(np.array(v["box"]) - np.array(u["box"])).max() + 1e-3 * np.abs(np.array(v["matrix"]) - np.array(u["matrix"])).max()) if left else None
        d = max(np.abs(np.array(v["box"]) - np.array(u["box"])).max(), np.abs(np.array(v["matrix"]) - np.array(u["matrix"])).max()) if v else 1e9
        if d > 0.01 or v["innerParts"] != u["innerParts"]:
            lost.append(u["id"])
            continue
        worst = max(worst, d)
        left.remove(v)
        if v["kind"] != u["kind"]:
            kinds.append((u["id"], u["kind"], v["kind"]))
    check("real: the STEP file alone gives the same %d units in the same places (worst %.1e mm)" % (len(a["units"]), worst), not lost and not left, (lost[:9], [v["id"] for v in left][:9]))
    check("real: ... of the same kinds, boards in one piece", not kinds, kinds[:9])
    if asm:
        c = read("w", "real_sub", "model", "parts.json")
        W = np.array(next(g["matrix"] for g in a["groups"] if g["id"] == asm)).reshape(4, 4)
        whole = {u["id"]: u for u in a["units"]}
        off = max(np.abs(W @ np.array(u["matrix"]).reshape(4, 4) - np.array(whole[asm + "/" + u["id"]]["matrix"]).reshape(4, 4)).max() for u in c["units"])
        check("real: the sub-assembly %s alone: %d units where they were (worst %.1e mm)" % (asm, len(c["units"]), off), off < 0.01 and len(c["units"]) == sum(1 for i in whole if i.startswith(asm + "/")))
        # some name a suppressed component, which is no unit: so the components are compared, not the units
        inside = [m for m in a["mates"] if all(m[k]["component"].startswith(asm + "/") for k in "ab")]
        key = lambda m, cut: (m["name"].rpartition("/")[2], m["a"]["component"][cut:], m["b"]["component"][cut:])      # noqa: E731
        same = {key(m, len(asm) + 1): m for m in inside}
        good = [m for m in c["mates"] if key(m, 0) in same and near((W @ np.array(m["a"]["point"] + [1.0]))[:3], same[key(m, 0)]["a"]["point"])]
        check("real: ... with the %d mates inside it, at the same points" % len(inside), len(good) == len(inside) == len(c["mates"]), (len(good), len(inside), len(c["mates"])))


if __name__ == "__main__":
    ARGS.scratch = helpers.scratch(ARGS, "intake")
    for name in ("step", "w", "manuals"):                         # what an earlier run left in a folder that was given
        helpers.remove(os.path.join(ARGS.scratch, name))
    t0 = time.perf_counter()
    for part in ARGS.only.split(","):
        fn = {"names": names, "odd": odd, "pieces": pieces, "model": model, "sub": sub, "manual": manual, "example": example, "real": real}.get(part.strip())
        if fn is None:
            sys.exit("there is no part called %s" % part)
        try:
            fn()
        except Exception as e:  # noqa: BLE001  one part that breaks must not hide the others
            check("%s: ran to its end" % part, False, "%s: %s" % (type(e).__name__, e))
    print("%d checks passed, %d failed, %.0f s" % (OK, BAD, time.perf_counter() - t0))
    sys.exit(1 if BAD else 0)
