"""Tests of new_manual.py --update and --back: a new version of the CAD for a manual that exists.

usage (from the project folder):
    python tools/tests/t_update.py [--scratch <folder>] [--keep] [--jobs 3] [--list] [--data <work folder> ...] [--extract <folder> ...]
                                    [case-name-prefix ...]
  --data   also try it on this manual (only read): a new CAD is made from its model by code, with a part renamed, one with
           another shape, one with another shape under another name, one moved, one screw more and one less; what was said in it has
           to survive, and --back has to bring every byte back. Then a new CAD in which all that the manual corrects is right:
           no correction and no other step may be left. May be given several times
  --extract  a folder that sw_extract.py has filled (only read): the way of a SolidWorks file, without SolidWorks. A manual is
           made of it, and the same assembly is read again with one part hidden and one put in anew. May be given several times
The turntable of examples/make_example.py is the manual the other cases start from: it is planned once, somebody says a few things
about it (rules, corrections, answers, remarks, approved, moved and edited steps), and then it gets another CAD file, written by
code as well.
exit code 0: no case failed. 1: at least one failed."""
import argparse
import copy
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
import helpers                                                  # noqa: E402
import patch_model as pm                                        # noqa: E402
import plan_steps as ps                                         # noqa: E402
import update_manual as um                                      # noqa: E402

NEW = os.path.join(helpers.TOOLS, "new_manual.py")
spec = importlib.util.spec_from_file_location("make_example", os.path.join(helpers.PROJECT, "examples", "make_example.py"))
mk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mk)


class Failed(Exception):
    pass


def check(cond, what):
    if not cond:
        raise Failed(what)


def load(*p):
    with open(os.path.join(*p), encoding="utf-8") as f:
        return json.load(f)


def write(doc, *p):
    os.makedirs(os.path.dirname(os.path.join(*p)), exist_ok=True)
    with open(os.path.join(*p), "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)


def sums(folder, skip=("versions", "update")):
    """Every file of a work folder with its bytes, as one number each."""
    out = {}
    for here, dirs, files in os.walk(folder):
        if here == folder:
            dirs[:] = [d for d in dirs if d not in skip]
        for f in files:
            with open(os.path.join(here, f), "rb") as g:
                out[os.path.relpath(os.path.join(here, f), folder).replace("\\", "/")] = hashlib.sha1(g.read()).hexdigest()
    return out


def run(work, *args, code=0):
    """new_manual.py on a work folder -> what it printed. The exit code must be the one expected."""
    got, said = helpers.tool(NEW, os.path.basename(work), *args, "--into", os.path.dirname(work))
    check(got == code, "exit code %d instead of %d: new_manual.py %s\n%s" % (got, code, " ".join(map(str, args)), said[-3500:]))
    return said


# ====================================================================== another turntable
class Other(mk.Cad):
    """The turntable drawn with changes. names: old name -> new name; shapes: name -> what to do with its shape; without: (name,
    number of its use) that is left out; moved: name -> shift of every use; place: how the whole lies in the file."""

    def __init__(self, names=(), shapes=(), without=(), moved=(), more=None, place=None):
        super().__init__()
        self.names, self.reshape, self.without, self.moved = dict(names), dict(shapes), set(without), dict(moved)
        self.more, self.place, self.called, self.used, self.placed = more, place, {}, {}, {}

    def part(self, name, shape, colour=None):
        label = super().part(self.names.get(name, name), self.reshape[name](shape) if name in self.reshape else shape, colour)
        self.called[label] = name
        return label

    def assembly(self, name):
        label = super().assembly(self.names.get(name, name))
        self.called[label] = name
        return label

    def put(self, assembly, what, place=None, name=None):
        old = next((n for k, n in self.called.items() if k == what), None)
        self.used[old] = self.used.get(old, 0) + 1
        if (old, self.used[old]) in self.without:
            return None
        self.placed[old] = True
        if old in self.moved:
            t = mk.gp_Trsf()
            t.SetTranslation(mk.gp_Vec(*self.moved[old]))
            place = mk.TopLoc_Location(t).Multiplied(place or mk.TopLoc_Location())
        return super().put(assembly, what, place, name)


def draw(path, **changes):
    cad = Other(**changes)
    top = mk.turntable(cad)
    if cad.more:
        cad.more(cad, top)
    for label, name in list(cad.called.items()):                 # a part that is used nowhere would be a second thing beside the assembly
        if label != top and not cad.placed.get(name):
            cad.shapes.RemoveShape(label, True)
    if cad.place is not None:                                    # the same assembly, lying differently: one level more, which the reader leaves out
        cad.put(cad.assembly("Turntable"), top, cad.place)
    cad.write(path)
    return path


def ids(stem, *numbers):
    return ["%s-%d" % (stem, n) for n in numbers]


def said(work):
    """What somebody said about the turntable, in every file there is for it. It is planned again with it."""
    write({"version": 1, "rules": [
        {"rule": "name", "file": "Motor bracket", "name": "Printed motor bracket", "why": "it is printed"},
        {"rule": "name", "file": "Bearing block", "name": "Bearing housing", "why": "we call it so"},
        {"rule": "step", "units": ids("ISO 4762 M4x12", 1, 2, 3, 4), "title": "Fasten the bearing housing with 4 screws", "note": "Tighten them crosswise.", "why": "x"},
        {"rule": "before", "first": "Turntable head-1/608ZZ-2", "then": "Turntable head-1/608ZZ-1", "why": "the upper one first"},
        {"rule": "action", "title": "Set the belt tension", "text": "Push the motor unit away from the spindle.", "after": "GT2 belt 6 mm-1", "why": "x"},
        {"rule": "name", "file": "Washer DIN 125 M4", "name": "Washer for M4", "why": "x"},
        {"rule": "step", "part": "Controller board-1", "note": "Hold it by the edges.", "from": [0, 0, 1], "why": "x"},
        {"rule": "accept", "part": "Table-1/Table plate-1", "flag": "BLOCKED", "why": "it fits"},
    ]}, work, "review", "rules.json")
    write({"version": 1, "about": "kept as it is", "fixes": [
        {"fix": "move", "units": ["GT2 belt 6 mm-1"], "shift": {"vector": [0, 0, 0.4]}, "why": "it runs in the middle of the pulleys"},
        {"fix": "replace", "unit": "ISO 4026 M3x6-1", "file": "ISO 4026 M3x4", "face": {"towards": [1, 0, 0], "at": "end"}, "why": "the short one is enough"},
        {"fix": "add", "mesh": "review/extra/foot.stl", "id": "Rubber foot-1", "file": "Rubber foot", "kind": "part", "chapter": "Turntable", "after": "Base plate-1",
         "colour": {"like": "GT2 belt 6 mm-1"}, "matrix": [1, 0, 0, -50, 0, 1, 0, -40, 0, 0, 1, -4, 0, 0, 0, 1], "why": "bought later"},
        {"fix": "add", "mesh": "review/extra/foot.stl", "id": "Rubber foot-2", "file": "Rubber foot", "kind": "part", "chapter": "Turntable", "after": "Rubber foot-1",
         "colour": "#202020", "matrix": [1, 0, 0, 100, 0, 1, 0, -40, 0, 0, 1, -4, 0, 0, 0, 1], "why": "bought later"},
    ]}, work, "review", "model_fixes.json")
    a = [(x, y, z) for z in (0, 4) for x, y in ((-5, -5), (5, -5), (5, 5), (-5, 5))]
    faces = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    os.makedirs(os.path.join(work, "review", "extra"), exist_ok=True)
    with open(os.path.join(work, "review", "extra", "foot.stl"), "w") as f:
        f.write("solid foot\n" + "".join("facet normal 0 0 0\nouter loop\n%sendloop\nendfacet\n" % "".join("vertex %g %g %g\n" % a[k] for k in t) for t in faces) + "endsolid foot\n")
    write({"version": 1, "answers": {"bench:Turntable head-1": {"option": 0}, "belt:GT2 belt 6 mm-1": {"option": 0, "text": "yes"}}}, work, "review", "answers.json")
    for cmd in (("patch_model.py", work), ("plan_steps.py", work)):
        code, out = helpers.tool(os.path.join(helpers.TOOLS, cmd[0]), *cmd[1:])
        check(code == 0, "%s on the manual the tests start from: %s" % (cmd[0], out[-2000:]))
    doc = load(work, "steps.json")
    bracket = step_with(doc, "ISO 4762 M4x10-1")
    bracket.update(status="approved", title="Fasten the motor bracket")
    foot = step_with(doc, "Rubber foot-1")
    foot.update(pinned=True, title="Glue a foot under the plate")
    spindle = step_with(doc, "Turntable head-1/Spindle-1")
    spindle.update(title="Push the spindle through both bearings", edited=["title"])
    spindle["camera"] = {"dir": [1.0, 0.0, 0.0], "fit": None}
    spindle["edited"].append("camera")
    head = step_with(doc, "ISO 7380 M3x5-1")
    head.update(title="Four small screws hold the board", edited=["title"])
    write(doc, work, "steps.json")
    n = {s["id"]: k + 1 for k, s in enumerate(doc["steps"])}
    write({"version": 1, "remarks": [
        {"id": 1, "at": "2026-01-02", "state": "open", "text": "Which washers?", "step": bracket["id"], "number": n[bracket["id"]], "title": bracket["title"],
         "parts": ps.step_units(bracket), "part": "ISO 4762 M4x10-1", "part_name": "M4\u00d710"},
        {"id": 2, "at": "2026-01-02", "state": "open", "text": "Too fast.", "step": spindle["id"], "number": n[spindle["id"]], "title": spindle["title"], "parts": ps.step_units(spindle)},
    ]}, work, "review", "remarks.json")
    check(helpers.tool(os.path.join(helpers.TOOLS, "plan_steps.py"), work)[0] == 0, "the manual the tests start from cannot be planned with its edits")
    return work


def step_with(doc, unit):
    s = next((s for s in doc["steps"] if unit in ps.step_units(s)), None)
    check(s is not None, "no step has %s" % unit)
    return s


def holds_together(work):
    """No file of the manual names a part that is not there."""
    parts = load(work, "model", "parts.json")
    have = {u["id"] for u in parts["units"]}
    doc = load(work, "steps.json")
    placed = [u for s in doc["steps"] for u in ps.step_units(s)]
    check(set(placed) == have, "steps.json and the model hold different parts: %s" % sorted(set(placed) ^ have)[:8])
    report = load(work, "plan_report.json")
    r = ps.Rules(ps.load_parts(work))
    r.load(os.path.join(work, "review"))
    bad = [it["error"] for it in r.items if it["error"]]
    check(not bad, "rules that name nothing: %s" % bad[:4])
    return parts, doc, report


def put(home, name, base):
    work = os.path.join(home, name)
    os.makedirs(home, exist_ok=True)
    shutil.copytree(base, work)
    return work


# ====================================================================== the cases
def many_changes(home, base):
    """A STEP file in which a lot is different at once."""
    work = put(home, "tt", base)
    was = sums(work)
    plate = lambda s: mk.fuse(s, mk.cut(mk.cyl(54, 0, 5), mk.cyl(49, -1, 6)))        # noqa: E731
    thick = lambda s: mk.fuse(s, mk.box(-25, -4, 4, 25, -2, 20).Moved(mk.at(0, 28, 0)))         # noqa: E731

    def more(cad, top):
        cad.put(top, cad.part("Cable clip", mk.box(0, 0, 0, 8, 6, 5)), mk.at(20, -45, 8))
    new = draw(os.path.join(home, "v2.step"), names={"Motor bracket": "Motor bracket B", "Bearing block": "Spindle housing"}, shapes={"Table plate": plate, "Motor bracket": thick},
               without={("ISO 4762 M4x12", 2), ("Washer DIN 125 M4", 1), ("Washer DIN 125 M4", 2), ("Washer DIN 125 M4", 3), ("Washer DIN 125 M4", 4)},
               moved={"GT2 belt 6 mm": (0, 0, 0.4), "Controller board": (0, 2, 0), "Standoff M3 x 6": (0, 2, 0), "ISO 7380 M3x5": (0, 2, 0)}, more=more)
    t = run(work, new, "--update", "--check", code=3)
    check("Motor bracket B" in t and "1. " in t and "2. " not in t.partition("NOT CERTAIN")[2], "it has to ask for the bracket and for nothing else:\n%s" % t)
    check(sums(work) == was, "--check changed the manual")
    t = run(work, new, "--update", "--check", "--answer", "1=yes")
    check("not read again" in t, "the CAD was read a second time")
    check(sums(work) == was and not os.path.isdir(os.path.join(work, "versions")), "--check changed the manual")
    t = run(work, new, "--update")                              # the answer was kept
    parts, doc, report = holds_together(work)
    of = {u["id"]: u for u in parts["units"]}
    rules = load(work, "review", "rules.json")["rules"]
    check(rules[0]["file"] == "Motor bracket B" and rules[0]["name"] == "Printed motor bracket", "the name of the bracket: %s" % rules[0])
    check(rules[1]["file"] == "Spindle housing", "the name of the bearing block: %s" % rules[1])
    check(rules[2]["units"] == ids("ISO 4762 M4x12", 1, 2, 3), "a STEP file numbers the screws anew: 1, 3, 4 are 1, 2, 3 now: %s" % rules[2])
    check(not any(r.get("file", "").startswith("Washer") for r in rules), "the washers are gone, their name rule stayed")
    aside = load(work, "review", "put_aside.json")["items"]
    check(any(x["entry"].get("file") == "Washer DIN 125 M4" and "not in the new CAD" in x["why"] for x in aside), "the washer rule is not kept anywhere")
    fixes = load(work, "review", "model_fixes.json")
    check([f["fix"] for f in fixes["fixes"]] == ["replace", "add", "add"] and fixes["about"] == "kept as it is", "the corrections: %s" % [f["fix"] for f in fixes["fixes"]])
    check("correction 1 (move): GT2 belt 6 mm-1: the new CAD has it so" in t, "it does not say why the correction of the belt goes")
    check(of["ISO 4026 M3x6-1"]["file"] == "ISO 4026 M3x4" and "Rubber foot-2" in of, "corrections are not in the model")
    s = step_with(doc, "ISO 4762 M4x10-1")
    check(s["status"] == "approved" and s["title"] == "Fasten the motor bracket" and len(ps.step_units(s)) == 4, "the approved step: %s" % s)
    s = step_with(doc, "Rubber foot-1")
    check(s.get("pinned") and s["title"] == "Glue a foot under the plate", "the step changed by hand: %s" % s)
    s = step_with(doc, "Turntable head-1/Spindle-1")
    check(s["title"] == "Push the spindle through both bearings" and s["camera"]["dir"] == [1.0, 0.0, 0.0], "the edited step: %s" % s)
    s = step_with(doc, "ISO 4762 M4x12-3")
    check(s["title"] == "Fasten the bearing housing with 4 screws" and "Tighten them crosswise." in json.dumps(s), "the words of the rule: %s" % s)
    check("do its words still hold?" in t and "ISO 4762 M4x12-2 is gone" in t, "it does not say that the title counts one screw too many")
    check("\"Fasten the motor bracket\": Washer DIN 125 M4-1 to -4 are gone from it" in t, "it does not say that the words of the approved step name washers")
    s = step_with(doc, "Cable clip-1")
    check(re.search(r"step \d+ \"%s\": Cable clip-1 is new in it" % re.escape(s["title"]), t), "it does not say where the new part is")
    check(re.search(r"another shape +Table-1/Table plate-1: 108 x 108 x 5 mm instead of 100 x 100 x 5 mm", t), "it does not say how the plate differs:\n%s" % t[:3000])
    check(re.search(r"another place +Controller board-1: 2 mm from where it was", t), "it does not say that the board was moved")
    remarks = load(work, "review", "remarks.json")["remarks"]
    s = step_with(doc, "ISO 4762 M4x10-1")
    check(remarks[0]["step"] == s["id"] and remarks[0]["parts"] == ids("ISO 4762 M4x10", 1, 2, 3, 4) and remarks[0]["text"] == "Which washers?", "the remark: %s" % remarks[0])
    check(load(work, "review", "answers.json")["answers"]["bench:Turntable head-1"] == {"option": 0}, "the answers")
    intake = load(work, "intake.json")
    check(intake["source"]["path"] == new and intake["done"] == ["extract", "model", "plan"], "intake.json: %s" % intake)
    check(not os.path.exists(os.path.join(work, "update")), "the folder update/ was left behind")
    # ---- what the planner had measured before was taken along: measured again it is the same
    again = put(home, "again", work)
    check(load(work, "plan_cache.json")["block"], "nothing was taken along")
    code, out = helpers.tool(os.path.join(helpers.TOOLS, "plan_steps.py"), again, "--no-cache")
    check(code == 0 and load(again, "steps.json") == doc, "measured again the plan is another one: %s" % out[-1500:])
    # ---- and back, and forth
    now = sums(work)
    t = run(work, "--back")
    check(sums(work) == was, "--back does not bring every byte back: %s" % sorted(k for k in set(was) | set(sums(work)) if was.get(k) != sums(work).get(k))[:6])
    forth = re.search(r"--back (\S+) brings it back", t).group(1)
    t = run(work, "--back", code=2)
    check(sums(work) == was and "first version" in t and forth in t, "before the first version there is nothing: %s" % t)
    run(work, "--back", forth)
    check(sums(work) == now, "--back with the name it printed is not the new state again")
    run(work, "--back", "19990101-000000", code=2)
    check(sums(work) == now, "a version that is not there changed something")
    t = run(work, "--go-on")
    check("the plan:" in t, "--go-on after an update")


def other_answers(home, base):
    """The new part is not the old one; or somebody names another pair with --same. And an option that was said for a part that has
    another name now."""
    work = put(home, "tt", base)
    intake = load(work, "intake.json")
    intake["said"]["one"] = ["NEMA17 stepper motor"]
    write(intake, work, "intake.json")
    small = lambda s: mk.box(-6, -6, 0, 6, 6, 5)               # noqa: E731
    new = draw(os.path.join(home, "v2.step"), names={"Motor bracket": "Angle", "GT2 belt 6 mm": "Loop", "NEMA17 stepper motor": "NEMA17 stepper, short"},
               shapes={"Motor bracket": lambda s: mk.fuse(s, mk.box(20, -30, 30, 25, 30, 38)), "GT2 belt 6 mm": small}, moved={"GT2 belt 6 mm": (0, -30, 0)})
    t = run(work, new, "--update", code=3)
    check("was said with --one" in t and "NEMA17 stepper, short" in t, "the option: %s" % t)
    run(work, new, "--update", "--answer", "1=NEMA17 stepper, short", code=3)
    q = load(work, "update", "match.json")["questions"]
    check(any("Angle" in x["question"] for x in q), "the questions: %s" % [x["question"] for x in q])
    n = next(x["n"] for x in q if "Angle" in x["question"])
    run(work, new, "--update", "--answer", "%d=perhaps" % n, code=2)
    t = run(work, new, "--update", "--answer", "%d=no" % n, "--yes")
    holds_together(work)
    aside = load(work, "review", "put_aside.json")["items"]
    check(any(x["entry"].get("name") == "Printed motor bracket" for x in aside), "the rule of the bracket: %s" % [x["what"] for x in aside])
    check(any(x["entry"].get("title") == "Set the belt tension" for x in aside), "the belt is gone, so is what comes after it: %s" % [x["what"] for x in aside])
    check("gone" in t and "Motor unit-1/Angle-1" in t, "the report: %s" % t[:2500])
    check(load(work, "intake.json")["said"]["one"] == ["NEMA17 stepper, short"], "the option is not kept under the new name")
    run(work, "--back")
    t = run(work, new, "--update", "--same", "GT2 belt 6 mm=Loop", "--yes")
    holds_together(work)
    rules = load(work, "review", "rules.json")["rules"]
    check(rules[4]["after"] == "Loop-1" and rules[0]["file"] == "Angle", "with --same: %s" % rules[4])


def under_the_name(home, base):
    """What stands in steps.json and in a cable rule under the name of a part that has another name now."""
    work = put(home, "tt", base)
    link = lambda x: [{"url": "https://parts.example/" + x, "text": x}]            # noqa: E731
    doc = load(work, "steps.json")
    doc["sources"] = {"ISO 4762 M4x10": link("ten"), "ISO 4762 M4x12": link("twelve"), "Washer DIN 125 M4": link("washer"), "Rubber foot": link("foot"),
                      "Motor bracket": link("bracket"), "Angle": link("angle"), "Motor cable, 20 cm": link("cable"), "ISO 7380 M3x5": link("five")}
    step_with(doc, "ISO 4762 M4x12-1").update(status="approved", closeup={"units": ids("ISO 4762 M4x12", 1)})
    write(doc, work, "steps.json")
    rules = load(work, "review", "rules.json")
    rules["rules"].append({"rule": "cable", "id": "motor-power", "name": "Motor cable, 20 cm", "on": "Motor unit-1/Motor bracket-1", "points": [[0, 0, 60], [0, 0, 90]]})
    rules["rules"][6]["cables"] = ["motor-power"]
    write(rules, work, "review", "rules.json")
    was = sums(work)
    new = draw(os.path.join(home, "v2.step"), names={"ISO 4762 M4x12": "ISO 4762 M4x14", "Motor bracket": "Angle"}, shapes={"ISO 4762 M4x12": lambda s: mk.socket_screw(4, 14)},
               without={("Washer DIN 125 M4", n) for n in range(1, 9)} | {("ISO 7380 M3x5", 1)}, more=lambda cad, top: cad.put(top, cad.part("ISO 7380 M3x6", mk.button_screw(3, 6)), mk.at(-55, -27, 15.6)))
    t = run(work, new, "--update", "--yes")
    _, doc, _ = holds_together(work)
    check(list(doc["sources"]) == ["ISO 4762 M4x10", "ISO 4762 M4x14", "Rubber foot", "Angle", "Motor cable, 20 cm", "ISO 7380 M3x5", "ISO 7380 M3x6"], "the links stand under %s" % list(doc["sources"]))
    check(doc["sources"]["ISO 4762 M4x14"] == link("twelve") and doc["sources"]["Angle"] == link("angle"), "the links: %s" % doc["sources"])
    look = t.partition("LOOK AT THESE")[2]
    check("where to get \"ISO 4762 M4x12\": it is \"ISO 4762 M4x14\" now, and the links went along: do they lead to the new part?" in look, "nobody is asked to look at the link:\n%s" % t[-3000:])
    check("where to get \"ISO 7380 M3x5\": some of them are \"ISO 7380 M3x6\" now, which got the same links: do they lead to the new part?" in look, "three of the four screws have their old name:\n%s" % look)
    check("where to get \"ISO 4762 M4x10\"" not in t and "where to get \"Rubber foot\"" not in t, "it speaks of links that stayed:\n%s" % look)
    check("its text says M4\u00d712, but its screws are M4\u00d714: correct the words, or set the step back to proposed and plan again" in look, "the words of the approved step name the old screw:\n%s" % look)
    aside = {x["what"]: x for x in load(work, "review", "put_aside.json")["items"]}
    check("does not have the part" in aside["where to get \"Washer DIN 125 M4\""]["why"] and "links of its own" in aside["where to get \"Motor bracket\""]["why"], "put aside: %s" % list(aside))
    check(aside["where to get \"Motor bracket\""]["entry"] == {"sources": {"Motor bracket": link("bracket")}}, "the links themselves are not kept")
    check(step_with(doc, "ISO 4762 M4x14-1")["closeup"] == {"units": ["ISO 4762 M4x14-1"]}, "the close-up: %s" % step_with(doc, "ISO 4762 M4x14-1"))
    check(load(work, "review", "rules.json")["rules"][-1]["on"] == "Motor unit-1/Angle-1" and doc["cables"][0]["on"] == "Motor unit-1/Angle-1", "the cable starts at a part that is not there")
    run(work, "--back")
    check(sums(work) == was, "--back does not bring the links back")


def nothing_new(home, base):
    """The same file again, and the same assembly written again."""
    work = put(home, "tt", base)
    was = sums(work)
    t = run(work, "--update")
    check("The manual stays as it is" in t and sums(work) == was, "the same file: %s" % t)
    t = run(work, draw(os.path.join(home, "again.step")), "--update", "--yes")
    check("The manual stays as it is" in t and sums(work) == was and not os.path.exists(os.path.join(work, "versions")), "the same assembly written again: %s" % t)


def turned(home, base):
    """The whole assembly lies on its side in the new file, somewhere else."""
    work = put(home, "tt", base)
    new = draw(os.path.join(home, "v2.step"), place=mk.at(300, -20, 7, turn_x=90), names={"Spindle": "Axle"})
    t = run(work, new, "--update")
    check("lies differently in the file" in t and "Up stays" in t, "it was not seen: %s" % t[:2000])
    parts, doc, _ = holds_together(work)
    r = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], dtype=float)
    check(np.allclose(parts["cadUp"], r @ [0, 0, 1], atol=1e-6), "up: %s" % parts["cadUp"])
    fixes, old = load(work, "review", "model_fixes.json")["fixes"], load(base, "review", "model_fixes.json")["fixes"]
    check(np.allclose(fixes[0]["shift"]["vector"], r @ old[0]["shift"]["vector"]), "the shift: %s" % fixes[0])
    a, b = load(base, "model", "parts.json"), parts
    pa, pb = ({u["id"]: np.array(u["matrix"]).reshape(4, 4) for u in p["units"]} for p in (a, b))
    g = pb["Base plate-1"] @ np.linalg.inv(pa["Base plate-1"])
    for u in ("Rubber foot-1", "GT2 belt 6 mm-1", "ISO 4026 M3x6-1"):
        check(np.allclose(g @ pa[u], pb[u], atol=1e-3), "%s does not lie where the correction puts it" % u)
    rules = load(work, "review", "rules.json")["rules"]
    check(np.allclose(rules[6]["from"], r @ [0, 0, 1]), "the side of a step rule: %s" % rules[6])
    s = step_with(doc, "Turntable head-1/Axle-1")
    check(np.allclose(s["camera"]["dir"], r @ [1, 0, 0]) and s["title"] == "Push the spindle through both bearings", "the view of the edited step: %s" % s)
    n = len(load(base, "steps.json")["steps"])
    check(len(doc["steps"]) == n, "%d steps, %d before" % (len(doc["steps"]), n))


def photos_and_paint(home, base):
    """The owner's own pictures, the chosen view and close-up of a step and a painted part, over a new CAD that lies on its side."""
    work = put(home, "tt", base)
    os.makedirs(os.path.join(work, "pictures"))
    with open(os.path.join(work, "pictures", "joint.jpg"), "wb") as f:
        f.write(b"\xff\xd8\xff a photo")
    rules, fixes = load(work, "review", "rules.json"), load(work, "review", "model_fixes.json")
    rules["rules"].append({"rule": "step", "part": "Turntable head-1/Spindle-1", "closeup": {"units": ["Turntable head-1/Spindle-1"]}, "turn": "Lay it on its side.", "why": "x"})
    rules["rules"].append({"rule": "step", "part": "Controller board-1", "warning": "Mind the pins.", "pictures": [{"file": "pictures/joint.jpg", "text": "The joint"}], "view": [0, 1, 0], "why": "x"})
    fixes["fixes"] += [{"fix": "colour", "unit": "Turntable head-1/Spindle-1", "colour": "#ff8000", "why": "it is printed in orange"},
                       {"fix": "colour", "units": ["Base plate-1"], "colour": {"like": "Turntable head-1/Spindle-1"}, "why": "as orange"}]
    write(rules, work, "review", "rules.json")
    write(fixes, work, "review", "model_fixes.json")
    for tool in ("patch_model.py", "plan_steps.py"):
        code, out = helpers.tool(os.path.join(helpers.TOOLS, tool), work)
        check(code == 0, "%s: %s" % (tool, out[-1500:]))
    was = sums(work)
    t = run(work, draw(os.path.join(home, "v2.step"), place=mk.at(300, -20, 7, turn_x=90), names={"Spindle": "Axle"}), "--update")
    parts, doc, _ = holds_together(work)
    s = step_with(doc, "Controller board-1")
    check(s.get("pictures") == [{"file": "pictures/joint.jpg", "text": "The joint"}] and ("warning", "Mind the pins.") in [(n["kind"], n["text"]) for n in s["notes"]], "the pictures of the step: %s" % s)
    with open(os.path.join(work, "pictures", "joint.jpg"), "rb") as f:
        check(f.read() == b"\xff\xd8\xff a photo", "the photo is another one")
    check(np.allclose(load(work, "review", "rules.json")["rules"][-1]["view"], [0, 0, 1], atol=1e-6) and np.allclose(s["camera"]["dir"], [0, 0, 1], atol=1e-3), "the view: %s" % s["camera"])
    near, s = {"units": ["Turntable head-1/Axle-1"]}, step_with(doc, "Turntable head-1/Axle-1")
    check(load(work, "review", "rules.json")["rules"][-2]["closeup"] == near and (s.get("closeup"), s.get("turn")) == (near, "Lay it on its side."), "the close-up of the renamed part: %s" % s)
    now = load(work, "review", "model_fixes.json")["fixes"][-2:]
    check(now[0]["unit"] == "Turntable head-1/Axle-1" and now[1]["colour"] == {"like": "Turntable head-1/Axle-1"}, "the painted parts: %s\n%s" % (now, t[-2500:]))
    with open(os.path.join(work, "model", "model.glb"), "rb") as f:
        m = pm.Model(parts, *pm.parse_glb(f.read()))
    for u in ("Turntable head-1/Axle-1", "Base plate-1"):
        check(np.allclose(m.colour({"like": u}, "t"), [1.0, 0.2159, 0.0, 1.0], atol=1e-3), "%s is not orange" % u)
    run(work, "--back")
    check(sums(work) == was, "--back")


def translations(home, base):
    """A manual with a translation: it stays as it is, and the update says how many texts have none now."""
    work, tool = put(home, "tt", base), os.path.join(helpers.TOOLS, "translate.mjs")
    node = shutil.which("node")
    if node:                                                    # every text gets a translation, so that what is missing later came with the update
        r = subprocess.run([node, tool, "--data", work, "--lang", "de", "--export", os.path.join(home, "all.json")], capture_output=True, text=True, encoding="utf-8")
        check(r.returncode == 0, "the texts: %s" % r.stderr)
        texts = [x["text"] for x in load(home, "all.json")["texts"]]
    else:
        texts = ["Base plate"]
    write({"language": "de", "checked": True, "texts": {t: "auf Deutsch: " + t for t in texts}}, work, "lang", "de.json")
    doc = load(work, "steps.json")
    write(dict(doc, languages=["de"]), work, "steps.json")
    was = sums(work)
    broken = os.path.join(work, "lang", "fr.json")
    with open(broken, "w") as f:
        f.write("{ ")
    t = run(work, draw(os.path.join(home, "v2.step"), names={"Spindle": "Axle"}), "--update")
    now = load(work, "steps.json")
    check(sums(work)["lang/de.json"] == was["lang/de.json"] and now["languages"] == ["de"], "the translation: %s" % now.get("languages"))
    m = re.search(r"German: (\d+) of (\d+) texts have no translation now, .*translate\.mjs --data .* --lang de --export", t)
    check(m and 0 < int(m.group(1)) < int(m.group(2)) if node else "were not compared" in t, "what the update says: %s" % t[-800:])
    check(not node or "French was not compared with the texts as they are now: " in t, "a table that cannot be read: %s" % t[-800:])
    os.remove(broken)
    t = run(work, "--back")
    check(sums(work) == was, "--back")
    check(not node or "no translation" not in t and "not compared" not in t, "the way back says that something is missing: %s" % t)
    um.tell_translations(work, os.path.join(home, "no-such-node"))
    check(any("were not compared" in x and "--data" in x for x in um.SAID), "without Node nothing is said")


def paint_by_a_lost_part(home, base):
    """A part is painted like another one that the new CAD does not have: it keeps the colour it had in the manual."""
    lost, orange = "Washer DIN 125 M4-4", {"fix": "colour", "unit": "Washer DIN 125 M4-4", "colour": "#ff8000", "why": "x"}
    like = {"fix": "colour", "unit": "Base plate-1", "colour": {"like": lost}, "why": "x"}
    for k, fixes in enumerate(([like, orange], [orange, like], [orange, like, {"fix": "remove", "unit": lost, "why": "x"}])):
        work = put(home, "p%d" % k, base)
        write({"version": 1, "fixes": fixes}, work, "review", "model_fixes.json")
        for tool in ("patch_model.py", "plan_steps.py"):
            code, out = helpers.tool(os.path.join(helpers.TOOLS, tool), work)
            check(code == 0, "%s: %s" % (tool, out[-1500:]))

        def paint():
            with open(os.path.join(work, "model", "model.glb"), "rb") as f:
                return pm.hex_of(pm.Model(load(work, "model", "parts.json"), *pm.parse_glb(f.read())).colour({"like": "Base plate-1"}, "t"))
        was = paint()
        run(work, draw(os.path.join(home, "p%d.step" % k), without={("Washer DIN 125 M4", 4)}), "--update", "--yes")
        check((was == "#ff8000") == (k > 0) and paint() == was, "case %d: %s before, %s after" % (k, was, paint()))


def corrections(home, base):
    """The CAD was changed where the manual corrects it, but not the way the manual does."""
    work = put(home, "tt", base)
    new = draw(os.path.join(home, "v2.step"), moved={"GT2 belt 6 mm": (0, 0, 1.0)})
    t = run(work, new, "--update", code=3)
    q = load(work, "update", "match.json")["questions"]
    check(len(q) == 1 and set(q[0]["answers"]) == {"cad", "mine"} and q[0]["proposed"] == "cad", "one question about the belt: %s" % t)
    check("1 mm from where the CAD had it and 0.6 mm from where the correction puts it" in t, "it does not say how far: %s" % t)
    was = sums(work)
    run(work, new, "--update", "--answer", "1=mine")
    parts = holds_together(work)[0]
    z = lambda p: next(u["centre"][2] for u in p["units"] if u["id"] == "GT2 belt 6 mm-1")      # noqa: E731
    check(abs(z(parts) - z(load(base, "model", "parts.json")) - 1.0) < 1e-3, "the correction is made on top of the new place")
    run(work, "--back")
    check(sums(work) == was, "--back")
    run(work, new, "--update", "--answer", "1=cad", code=2)     # nothing was asked since the last update
    run(work, new, "--update", code=3)
    run(work, new, "--update", "--answer", "1=cad")
    parts = holds_together(work)[0]
    check(abs(z(parts) - z(load(base, "model", "parts.json")) - 0.6) < 1e-3 and len(load(work, "review", "model_fixes.json")["fixes"]) == 3, "the correction is gone")


def worked_in(home, base):
    """Everything the manual corrects is right in the new CAD: no correction is left, and nothing else changes."""
    work = put(home, "tt", base)

    def more(cad, top):
        foot = cad.part("Foot 10 x 10", mk.box(-5, -5, 0, 5, 5, 4))
        for x in (-50, 100):
            cad.put(top, foot, mk.at(x, -40, -4))
        cad.put(top, next(k for k, n in cad.called.items() if n == "ISO 4026 M3x4"), mk.at(9, 0, 68, turn_y=90))
    new = draw(os.path.join(home, "v2.step"), moved={"GT2 belt 6 mm": (0, 0, 0.4)}, without={("ISO 4026 M3x6", 2)}, more=more)
    t = run(work, new, "--update")
    check(t.count("the new CAD has it so") == 4 and load(work, "review", "model_fixes.json")["fixes"] == [], "the corrections: %s" % t)
    doc, old = holds_together(work)[1], load(base, "steps.json")
    titles = lambda d: [s["title"].replace("Foot 10 x 10", "Rubber foot").replace("foot 10 x 10", "rubber foot") for s in d["steps"]]        # noqa: E731
    check(sorted(titles(doc)) == sorted(titles(old)), "the steps: %s" % sorted(set(titles(doc)) ^ set(titles(old))))
    check(step_with(doc, "Foot 10 x 10-1").get("pinned") is True, "the step changed by hand is not kept")


def failures(home, base):
    """Whatever goes wrong, the manual is as it was."""
    work = put(home, "tt", base)
    was = sums(work)
    whole = draw(os.path.join(home, "v2.step"), shapes={"Table plate": lambda s: mk.cyl(40, 0, 5)})
    with open(whole, "rb") as f:
        data = f.read()
    for name, text in (("half.step", data[:len(data) // 2]), ("empty.step", b""), ("wrong.step", b"hello")):
        with open(os.path.join(home, name), "wb") as f:
            f.write(text)
        run(work, os.path.join(home, name), "--update", code=2)
        check(sums(work) == was, "%s changed the manual" % name)
    run(work, os.path.join(home, "nowhere.step"), "--update", code=2)
    t = run(work, whole, "--update", "--one", "no such thing", "--yes", code=2)
    check("there is no assembly called" in t and sums(work) == was, "an option that names nothing: %s" % t)
    # ---- a rules file with a fault: nothing is planned without what it says
    path = os.path.join(work, "review", "rules.json")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    with open(path, "w", encoding="utf-8") as f:
        f.write(text.replace("},", "}", 1))
    t = run(work, whole, "--update", "--yes", code=2)
    check("line" in t and not os.path.isdir(os.path.join(work, "versions", "x")), "it does not name the line: %s" % t)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    shutil.copy2(os.path.join(base, "review", "rules.json"), path)
    check(sums(work) == was, "the test put the rules back wrongly")
    # ---- the planner fails: two approved steps want one part
    steps = load(work, "steps.json")
    twin = copy.deepcopy(step_with(steps, "ISO 4762 M4x10-1"))
    twin.update(id="twin-010", title="The same once more")
    steps["steps"].insert(5, twin)
    write(steps, work, "steps.json")
    hurt = sums(work)
    t = run(work, whole, "--update", "--yes", code=1)
    check(sums(work) == hurt and "The manual is as it was" in t, "a plan that failed: %s" % t)
    shutil.copy2(os.path.join(base, "steps.json"), os.path.join(work, "steps.json"))
    check(sums(work) == was, "the test put the steps back wrongly")


def two_in_a_row(home, base):
    """Two new versions of the CAD one after the other, then back by one, and back by one more."""
    work, states = put(home, "tt", base), []
    states.append(sums(work))
    for k, changes in enumerate(({"names": {"Motor bracket": "Motor bracket B"}, "moved": {"Controller board": (0, 2, 0), "Standoff M3 x 6": (0, 2, 0), "ISO 7380 M3x5": (0, 2, 0)}},
                                 {"names": {"Motor bracket": "Motor bracket C"}, "moved": {"Controller board": (0, 4, 0), "Standoff M3 x 6": (0, 4, 0), "ISO 7380 M3x5": (0, 4, 0)}})):
        run(work, draw(os.path.join(home, "v%d.step" % (k + 2)), **changes), "--update", "--yes")
        holds_together(work)
        s = step_with(load(work, "steps.json"), "ISO 4762 M4x10-1")
        check(s["status"] == "approved" and s["title"] == "Fasten the motor bracket", "version %d: the approved step: %s" % (k + 2, s))
        check(load(work, "review", "rules.json")["rules"][0]["file"] == "Motor bracket %s" % "BC"[k], "version %d: the rule of the bracket" % (k + 2))
        states.append(sums(work))
    run(work, "--back")
    check(sums(work) == states[1], "back by one is not the second version")
    run(work, "--back")
    check(sums(work) == states[0], "back by two is not the first version")


def cut_short(home, base):
    """The exchange of the folders fails, or the PC goes off, at every single step of it."""
    real = um.rename
    for kind in (OSError, KeyboardInterrupt):
        for at in range(100):
            work, new = put(home, "%s%d" % (kind.__name__, at), base), os.path.join(home, "%s%d-new" % (kind.__name__, at))
            shutil.copytree(base, new)
            with open(os.path.join(new, "steps.json"), "ab") as f:
                f.write(b" ")
            was, want, n = sums(work), sums(new), [0]

            def rename(a, b):
                n[0] += 1
                if n[0] == at + 1:
                    raise kind("cut short")
                real(a, b)
            um.rename = rename
            try:
                um.swap(work, new, "20260101-000000", {"version": 1})
                done = True
            except (um.Stop, KeyboardInterrupt):
                done = False
            finally:
                um.rename = real
            if done:
                check(sums(work) == want and at > 10, "%d renames were enough" % at)
                check(sums(os.path.join(work, "versions", "20260101-000000"), ()).keys() - was.keys() == {"version.json"}, "the old state in versions/")
                break
            if kind is KeyboardInterrupt:                       # nothing was put right: the next call does it
                check(at == 0 or sums(work) != was, "the test cut nothing short")
                um.recover(work, quiet=True)
            check(sums(work) == was and not os.listdir(os.path.join(work, "versions")), "after rename %d (%s) the manual is not as it was" % (at + 1, kind.__name__))
            shutil.rmtree(work)
            shutil.rmtree(new)


def no_past(home, base):
    """A manual without intake.json, extract/ and the plan as it was written: one made before these existed."""
    work = put(home, "tt", base)
    shutil.rmtree(os.path.join(work, "extract"))
    shutil.rmtree(os.path.join(work, "history"))
    os.remove(os.path.join(work, "intake.json"))
    run(work, "--update", code=2)
    t = run(work, draw(os.path.join(home, "v2.step"), names={"Table plate": "Disc"}), "--update")
    doc = holds_together(work)[1]
    check(step_with(doc, "ISO 4762 M4x10-1")["status"] == "approved" and step_with(doc, "Turntable head-1/Spindle-1")["title"] == "Push the spindle through both bearings", "steps: %s" % t)


# ====================================================================== a manual that exists
class Changed:
    """A model as build_model.py writes it, with changes made to it as a CAD would: what the update finds in update/new."""

    def __init__(self, folder):
        parts, glb = um.read_model(folder)
        self.model = pm.Model(parts, *pm.parse_glb(glb))
        self.units = {it["u"]["id"]: it for it in self.model.items}

    def name(self, uid, file=None, new_id=None):
        it, parts = self.units.pop(uid), self.model.parts
        it["u"]["file"], it["u"]["id"] = file or it["u"]["file"], new_id or uid
        it["n"]["extras"].update(id=it["u"]["id"], file=it["u"]["file"])
        self.units[it["u"]["id"]] = it
        for g in parts["groups"]:
            g["members"] = [it["u"]["id"] if x == uid else x for x in g["members"]]
        for mate in parts["mates"]:
            for s in "ab":
                if mate[s].get("unit") == uid:
                    mate[s]["unit"] = it["u"]["id"]

    def shape(self, uid, factors):
        it = self.units[uid]
        p, tri = self.model.mesh(it["u"]["mesh"])
        n = self.model._normals[it["u"]["mesh"]]
        mid = (p.min(0) + p.max(0)) / 2
        mi = self.model.add_mesh(it["u"]["file"], [(((p - mid) * factors + mid).astype(np.float32), n.astype(np.float32), tri.astype(np.uint32), (0.6, 0.6, 0.6, 1.0))])
        it["u"]["mesh"] = it["n"]["mesh"] = mi
        self.model.set_pose(it, np.array(it["u"]["matrix"]).reshape(4, 4))

    def move(self, uid, by):
        it = self.units[uid]
        m = np.array(it["u"]["matrix"]).reshape(4, 4)
        m[:3, 3] += by
        self.model.set_pose(it, m)

    def add(self, uid, by):
        o = {}
        pm.fix_add(self.model, {"fix": "add", "why": "x", "copy": uid, "shift": {"vector": by}}, "add", o)
        it = next(x for x in self.model.items if x["u"]["id"] == o["added"][0])
        it["u"].pop("copyOf")
        self.units[o["added"][0]] = it
        return o["added"][0]

    def remove(self, uid):
        pm.fix_remove(self.model, {"fix": "remove", "why": "x", "unit": uid}, "remove", {})
        self.units.pop(uid)
        self.model.parts["omitted"] = [o for o in self.model.parts["omitted"] if o.get("by") != "model_fixes"]

    def write(self, folder):
        m = self.model
        m.parts["units"], nodes = [it["u"] for it in m.items], [it["n"] for it in m.items]
        m.root["children"], m.gltf["nodes"] = list(range(len(nodes))), nodes + [m.root]
        m.gltf["scenes"] = [{"nodes": [len(nodes)]}]
        os.makedirs(folder)
        for name, data in (("model.glb", pm.glb_bytes(m.gltf, m.binary())), ("parts.json", pm.parts_bytes(m.parts, "\n"))):
            with open(os.path.join(folder, name), "wb") as f:
                f.write(data)


def other_cad(home, data):
    """A copy of a manual -> (its folder, the file its new CAD is said to come from)."""
    work, cad = os.path.join(home, "work"), os.path.join(home, "assembly.sldasm")
    shutil.copytree(data, work, ignore=lambda d, fs: [f for f in fs if f in ("extract", "captures", "renders", "out", "versions", "update")] if os.path.abspath(d) == os.path.abspath(data) else [])
    open(cad, "wb").close()
    return work, cad


def as_read(work, cad, c):
    """The changed model as if new_manual.py had read it from the new file."""
    stage, source = os.path.join(work, "update", "new"), {"kind": "solidworks", "path": cad}
    c.write(os.path.join(stage, "model"))
    write([], stage, "extract", "tree.json")
    said_ = (load(work, "intake.json") if os.path.exists(os.path.join(work, "intake.json")) else {}).get("said") or {}
    write({"version": 1, "source": source, "said": um.options(argparse.Namespace(one=[], apart=[], base=None, up=None, bodies=False), said_), "done": ["extract", "model"],
           "seconds": {}, "read": um.files_of(source)}, stage, "intake.json")


def corrected(home, data):
    """The new CAD of a manual that exists is right where the manual corrects it."""
    work, cad = other_cad(home, data)
    c = Changed(os.path.join(work, "model"))
    c.model.parts.pop("corrections", None)
    c.model.parts["omitted"] = [o for o in c.model.parts["omitted"] if o.get("by") != "model_fixes"]
    for it in c.model.items:
        for k in ("copyOf", "addedFrom", "fileExtracted"):
            it["u"].pop(k, None)
    as_read(work, cad, c)
    t = run(work, cad, "--update")
    print("\n===== %s, corrected in the CAD\n%s\n" % (data, t), flush=True)
    doc, old = holds_together(work)[1], load(data, "steps.json")
    fixes = os.path.join(work, "review", "model_fixes.json")
    check(not os.path.exists(fixes) or load(fixes)["fixes"] == [], "corrections are left")
    check([s["title"] for s in doc["steps"]] == [s["title"] for s in old["steps"]], "other steps: %s" % [
        x for x in zip([s["title"] for s in doc["steps"]], [s["title"] for s in old["steps"]]) if x[0] != x[1]][:5])


def extracted(home, folder):
    """A manual made of what SolidWorks once gave, and the same assembly read again with one part hidden and one put in anew."""
    work, cad = os.path.join(home, "work"), os.path.join(home, "assembly.sldasm")
    os.makedirs(home)
    open(cad, "wb").close()

    def lay(at, hide=None, again=(None, None)):
        shutil.copytree(folder, os.path.join(at, "extract"))
        for f in ("tree.json", "features.json"):
            text = json.dumps(load(at, "extract", f))
            write(json.loads(text.replace(json.dumps(again[0]), json.dumps(again[1]))), at, "extract", f)
        tree = load(at, "extract", "tree.json")
        for c in tree:
            if c["name"] == hide:                                  # a hidden part is not in the STEP file: here it only stands elsewhere
                c["hidden"], c["visible"], c["xform"][9] = True, 0, 99.0
        write(tree, at, "extract", "tree.json")
        source = {"kind": "solidworks", "path": cad}
        write({"version": 1, "source": source, "said": um.options(argparse.Namespace(one=[], apart=[], base=None, up=None, bodies=False), {}),
               "done": ["extract"], "seconds": {}, "read": um.files_of(source, os.path.join(at, "extract"))}, at, "intake.json")
    lay(work)
    run(work, "--go-on")
    placed = {u for s in load(work, "steps.json")["steps"] for u in ps.step_units(s)}
    files = {c["name"] for c in load(work, "extract", "tree.json") if c["path"].lower().endswith(".sldprt")}
    single = [u["id"] for u in load(work, "model", "parts.json")["units"] if u["id"] in placed & files]      # no imported assembly
    check(len(single) > 1, "too few parts to take one away: %s" % single)
    gone, kept = single[-1], single[0]
    anew = kept.rpartition("-")[0] + "-77"
    write({"rules": [{"rule": "step", "part": kept, "note": "Look at this one twice."}, {"rule": "step", "part": gone, "note": "This one goes."}, {"part": kept}]}, work, "review", "rules.json")
    run(work, "--go-on")
    was, stage = sums(work), os.path.join(work, "update", "new")
    lay(stage)
    t = run(work, "--update")
    check("The manual stays as it is." in t and sums(work) == was, "the same CAD read again: %s" % t)
    shutil.rmtree(os.path.join(work, "update"), ignore_errors=True)
    lay(stage, gone, (kept, anew))
    t = run(work, "--update")
    print("\n===== %s, read again without %s and with %s for %s\n%s\n" % (folder, gone, anew, kept, t), flush=True)
    doc = holds_together(work)[1]
    now = {u for s in doc["steps"] for u in ps.step_units(s)}
    check(placed - now == {gone, kept} and now - placed == {anew}, "the parts: gone %s, new %s" % (sorted(placed - now), sorted(now - placed)))
    check([r["part"] for r in load(work, "review", "rules.json")["rules"]] == [anew, kept] and "rule 3: it is no rule" in t, "the rules: %s" % load(work, "review", "rules.json"))
    check("This one goes." in json.dumps(load(work, "review", "put_aside.json")), "the note is not put aside")
    check("Look at this one twice." in json.dumps(step_with(doc, anew).get("notes")), "the note is not on the step of %s" % anew)


def existing(home, data):
    """The changes of the file's head on a manual that exists."""
    work, cad = other_cad(home, data)
    parts, rules = ps.load_parts(work), (load(work, "review", "rules.json")["rules"] if os.path.exists(os.path.join(work, "review", "rules.json")) else [])
    fixes = load(work, "review", "model_fixes.json")["fixes"] if os.path.exists(os.path.join(work, "review", "model_fixes.json")) else []
    c, book = Changed(um.kept_model(work)), ps.Rules(parts)
    in_fix = json.dumps(fixes)
    n_file = {}
    for it in c.units.values():
        n_file[it["u"]["file"]] = n_file.get(it["u"]["file"], 0) + 1
    single = [u for u, it in c.units.items() if n_file[it["u"]["file"]] == 1 and it["u"]["kind"] not in um.HARD and json.dumps(u) not in in_fix and u in book.units]
    named = [u for r in rules if r.get("rule") == "name" for u in book.units_of(r.get("file") or r.get("unit"))]
    single.sort(key=lambda u: (u not in named, -c.units[u]["u"]["triangles"]))
    screws = [u for u, it in c.units.items() if it["u"]["kind"] == "fastener" and json.dumps(u) not in in_fix and u in book.units]
    check(len(single) >= 4 and len(screws) >= 8, "this manual has too few parts for the test")
    renamed, other_shape, version, moved = single[:4]
    head = lambda u: u.rpartition("-")[0]                       # noqa: E731
    f1, f2 = c.units[renamed]["u"]["file"], c.units[version]["u"]["file"]
    c.name(renamed, f1 + " new name", head(renamed) + " new name-1")
    c.shape(other_shape, np.array([1.06, 1.0, 1.0]))
    c.shape(version, np.array([1.0, 1.05, 1.0]))
    c.name(version, f2 + "_V2", head(version) + "_V2-1")
    c.move(moved, np.array([0.0, 0.0, 3.0]))
    gone = screws[len(screws) // 2]
    c.remove(gone)
    more = c.add(screws[1], [0.0, 0.0, 40.0])
    as_read(work, cad, c)
    was = sums(work)
    t0 = time.perf_counter()
    t = run(work, cad, "--update", code=3)
    q = load(work, "update", "match.json")["questions"]
    check(sums(work) == was, "a question changed the manual")
    check(any(head(version) + "_V2-1" in x["question"] for x in q), "it does not ask for the new version: %s" % t)
    t = run(work, cad, "--update", "--yes")
    print("\n===== %s: %.0f s\n%s\n" % (data, time.perf_counter() - t0, t), flush=True)
    _, doc, _ = holds_together(work)
    now, r = load(work, "review", "rules.json")["rules"] if rules else [], load(work, "update_report.json")
    aside = [x for x in r["put_aside"] if x["from"] == "review/rules.json"]
    check(len(now) + len(aside) >= len(rules), "%d rules, %d now and %d put aside" % (len(rules), len(now), len(aside)))
    words = lambda rs: sorted(str(x.get(k)) for x in rs for k in um.WORDS + ("why",) if k in x)      # noqa: E731
    check(set(words(rules)) == set(words(now)) | set(words([x["entry"] for x in aside])), "the words of a rule were changed or lost")
    check(any(x["part"] == gone for x in r["parts"]["gone"]), "%s is gone, and it does not say so" % gone)
    check(any(x["part"] == more for x in r["parts"]["new"]), "%s is new, and it does not say so" % more)
    check({x["part"] for x in r["parts"]["changed"]} >= {other_shape, version} and moved in {x["part"] for x in r["parts"]["moved"]}, "what changed: %s" % r["parts"])
    old = load(data, "steps.json")
    kept = lambda d: sorted((s["title"], s.get("status")) for s in d["steps"] if ps.kept(s))         # noqa: E731
    check(kept(doc) == kept(old), "approved steps and steps changed by hand: %s" % (set(kept(doc)) ^ set(kept(old))))
    write(doc, home, "steps.after.json")
    run(work, "--back")
    check(sums(work) == was, "--back does not bring every byte back")


CASES = [many_changes, two_in_a_row, other_answers, under_the_name, nothing_new, turned, photos_and_paint, translations, paint_by_a_lost_part, corrections, worked_in, failures, cut_short, no_past]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    helpers.scratch_options(ap)
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--data", action="append", default=[], help="a work folder to try it on as well; only read")
    ap.add_argument("--extract", action="append", default=[], help="a folder filled by sw_extract.py to try it on as well; only read")
    ap.add_argument("only", nargs="*", help="the start of the names of the cases to run")
    args = ap.parse_args()
    if args.list:
        for c in CASES:
            print("%-16s %s" % (c.__name__, c.__doc__))
        return
    home = helpers.scratch(args, "update")
    jobs = [(c.__name__, c) for c in CASES if not args.only or any(c.__name__.startswith(x) for x in args.only)]
    base = os.path.join(home, "base", "tt")
    if jobs:
        step = draw(os.path.join(home, "v1.step"))
        code, t = helpers.tool(NEW, "tt", step, "--into", os.path.dirname(base))
        if code:
            raise SystemExit("the manual the tests start from could not be made:\n%s" % t[-3000:])
        said(base)
    for fn, folders in ((existing, args.data), (corrected, args.data), (extracted, args.extract)):
        if not args.only or any(fn.__name__.startswith(x) for x in args.only):
            jobs += [("%s %s" % (fn.__name__, "-".join(os.path.normpath(d).split(os.sep)[-2:] if fn is extracted else [os.path.basename(os.path.normpath(d))])),
                      lambda h, b, d=d, fn=fn: fn(h, d)) for d in folders]

    def one(job):
        name, fn = job
        t0 = time.perf_counter()
        try:
            fn(os.path.join(home, name.replace(" ", "-")), base)
            return name, None, time.perf_counter() - t0
        except Failed as e:
            return name, str(e), time.perf_counter() - t0
        except Exception:                                       # noqa: BLE001
            return name, traceback.format_exc(), time.perf_counter() - t0
    bad = 0
    if not jobs:
        raise SystemExit("no case is called so: --list")
    with ThreadPoolExecutor(args.jobs) as pool:
        for name, why, secs in pool.map(one, jobs):
            print("%s  %-28s %4.0f s%s" % ("ok    " if why is None else "FAILED", name, secs, "" if why is None else "\n        " + why.replace("\n", "\n        ")), flush=True)
            bad += why is not None
    print("%d cases, %d failed" % (len(jobs), bad))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
