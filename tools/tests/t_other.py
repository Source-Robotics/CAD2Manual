r"""Tests of the planner on models of many kinds, and of match_names.py.

The models are made here: small ones from code (plates, screws, a housing with a lid), and the sub-assemblies of a whole
model, each cut out and planned alone. Each case plans its model from nothing in a scratch folder and reads the steps the way
the person who builds it would.

usage (from the project folder):
    python tools/tests/t_other.py [--data <work folder>] [--scratch <folder>] [--keep] [--planner <plan_steps.py>]
                                  [--jobs 4] [--list] [case-name-prefix ...]
  --data     a work folder whose model/as-extracted (else model) the sub-assemblies are cut from; only read. Default: the
             example (examples/make_example.py), made here
  --scratch  where the models and plans go (default: a new folder under .cache/tests, removed at the end; --keep leaves it).
             Nothing else is written.
exit code 0: no case failed. 1: at least one failed."""
import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import manifold3d as m3

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
PROJECT = os.path.dirname(TOOLS)
sys.path.insert(0, HERE)
import helpers                                                  # noqa: E402
sys.path.insert(0, TOOLS)
import new_manual                                               # noqa: E402
import plan_steps as ps                                         # noqa: E402

PY = sys.executable
GREY = (0.6, 0.6, 0.6, 1.0)


# ====================================================================== models: read, cut, write
def read_model(folder):
    """-> (parts.json as it is, [mesh]) with mesh = [(points, normals, triangles, colour), ...] in the part's own frame."""
    with open(os.path.join(folder, "parts.json"), encoding="utf-8") as f:
        parts = json.load(f)
    with open(os.path.join(folder, "model.glb"), "rb") as f:
        data = f.read()
    n = struct.unpack_from("<I", data, 12)[0]
    js, at = json.loads(data[20:20 + n]), 28 + n
    kinds = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    wide = {"SCALAR": 1, "VEC3": 3}

    def acc(i):
        a = js["accessors"][i]
        v = js["bufferViews"][a["bufferView"]]
        w = wide[a["type"]]
        return np.frombuffer(data, kinds[a["componentType"]], a["count"] * w, at + v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, w)
    meshes = []
    for m in js["meshes"]:
        prims = []
        for pr in m["primitives"]:
            col = js["materials"][pr["material"]]["pbrMetallicRoughness"]["baseColorFactor"]
            prims.append((acc(pr["attributes"]["POSITION"]), acc(pr["attributes"]["NORMAL"]), acc(pr["indices"]).reshape(-1, 3), tuple(col)))
        meshes.append(prims)
    where = {nd["extras"]["id"]: nd["mesh"] for nd in js["nodes"] if "id" in nd.get("extras", {})}
    for u in parts["units"]:
        u["mesh"] = where[u["id"]]
    return parts, meshes


def turn_up(v):
    """The rotation that takes the CAD's up direction to +Y, as build_model.py makes it."""
    v = np.asarray(v, float) / np.linalg.norm(v)
    c = float(v[1])
    if c > 1 - 1e-12:
        return np.eye(3)
    if c < -1 + 1e-12:
        return np.diag([1.0, -1.0, -1.0])
    k = np.cross(v, [0.0, 1.0, 0.0])
    m = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + m + m @ m / (1.0 + c)


def write_model(folder, parts, meshes):
    """<folder>/model.glb and parts.json, in the form build_model.py writes; only the meshes the units use."""
    os.makedirs(folder, exist_ok=True)
    used = sorted({u["mesh"] for u in parts["units"]})
    new = {m: i for i, m in enumerate(used)}
    chunks, views, accs, mats, at = [], [], [], {}, 0
    gl = []
    for m in used:
        prims = []
        for p, nrm, tri, col in meshes[m]:
            ids = []
            for arr, typ, ct in ((np.asarray(p, np.float32), "VEC3", 5126), (np.asarray(nrm, np.float32), "VEC3", 5126),
                                 (np.asarray(tri, np.uint32).reshape(-1), "SCALAR", 5125)):
                raw = arr.tobytes()
                views.append({"buffer": 0, "byteOffset": at, "byteLength": len(raw)})
                chunks.append(raw)
                at += len(raw)
                a = {"bufferView": len(views) - 1, "componentType": ct, "count": len(arr), "type": typ}
                if len(ids) == 0:
                    a.update(min=[float(v) for v in arr.min(0)], max=[float(v) for v in arr.max(0)])
                accs.append(a)
                ids.append(len(accs) - 1)
            prims.append({"attributes": {"POSITION": ids[0], "NORMAL": ids[1]}, "indices": ids[2], "material": mats.setdefault(tuple(col), len(mats)), "mode": 4})
        gl.append({"name": "mesh%d" % new[m], "primitives": prims})
    nodes = []
    for u in parts["units"]:
        u["mesh"] = new[u["mesh"]]
        mat = np.array(u["matrix"]).reshape(4, 4)
        nodes.append({"name": u["id"], "mesh": u["mesh"], "matrix": [float(v) for v in mat.T.reshape(-1)],
                      "extras": {"id": u["id"], "kind": u["kind"], "file": u["file"]}})
    root = np.eye(4)
    root[:3, :3] = turn_up(parts["cadUp"]) * 0.001
    parts["rootMatrix"] = [float(v) for v in root.reshape(-1)]
    nodes.append({"name": "CAD_ROOT", "children": list(range(len(nodes))), "matrix": [float(v) for v in root.T.reshape(-1)],
                  "extras": {"units": "mm", "cadUp": list(parts["cadUp"])}})
    js = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [len(nodes) - 1]}], "nodes": nodes, "meshes": gl,
          "materials": [dict({"pbrMetallicRoughness": {"baseColorFactor": list(c), "metallicFactor": 0.0, "roughnessFactor": 0.6}},
                             **({"alphaMode": "BLEND"} if c[3] < 0.999 else {})) for c in mats],
          "accessors": accs, "bufferViews": views, "buffers": [{"byteLength": at}]}
    text = json.dumps(js, separators=(",", ":")).encode("utf-8")
    text += b" " * (-len(text) % 4)
    with open(os.path.join(folder, "model.glb"), "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + at))
        f.write(struct.pack("<I4s", len(text), b"JSON") + text)
        f.write(struct.pack("<I4s", at, b"BIN\x00"))
        for c in chunks:
            f.write(c)
    with open(os.path.join(folder, "parts.json"), "w", encoding="utf-8") as f:
        json.dump(parts, f, indent=1)


def cut_group(parts, group, title, mates=True):
    """The parts.json of one sub-assembly alone, as if its own file had been handed over."""
    pre = group + "/"
    parts = json.loads(json.dumps(parts))
    units = [u for u in parts["units"] if u["id"].startswith(pre)]
    for u in units:
        u.update(id=u["id"][len(pre):], group=None, folder=None, chapter=title, fixed=False, treeOrder=0)
        u.pop("chapterFrom", None)
    ids = {u["id"] for u in units}
    ms = []
    for m in parts["mates"] if mates else []:
        ends = [str(m[k]["unit"]) for k in "ab"]
        if all(e.startswith(pre) and e[len(pre):] in ids for e in ends):
            for k in "ab":
                m[k]["unit"] = m[k]["unit"][len(pre):]
            ms.append(m)
    parts.update(source=title + ".SLDASM", chapters=[title], folders=[], units=units, groups=[], mates=ms, omitted=[], stepOccurrencesUnmatched=[])
    return parts


def bare(parts, name, keep_groups=True):
    """The same model as a file without the designer's help: no mates, no folders, no fixed part, one chapter, a STEP file as source."""
    parts = json.loads(json.dumps(parts))
    for u in parts["units"]:
        u.update(folder=None, chapter=name, fixed=False, treeOrder=0)
        u.pop("chapterFrom", None)
        if not keep_groups:
            u["group"] = None
    for grp in parts["groups"]:
        grp.update(folder=None, chapter=name)
    parts.update(source=name + ".step", chapters=[name], folders=[], mates=[], omitted=[], groups=parts["groups"] if keep_groups else [])
    return parts


# ====================================================================== models from code
def solid(man):
    """A manifold3d solid as one grey mesh with flat normals."""
    me = man.to_mesh()
    v, t = np.asarray(me.vert_properties)[:, :3], np.asarray(me.tri_verts)
    p = v[t].reshape(-1, 3)
    n = np.cross(p[1::3] - p[0::3], p[2::3] - p[0::3])
    n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    return [(p, np.repeat(n, 3, axis=0), np.arange(len(p)).reshape(-1, 3), GREY)]


def box(x, y, z, at=(0, 0, 0)):
    return m3.Manifold.cube((x, y, z)).translate(at)


def drill(man, holes, r, z0=-100.0, z1=200.0):
    for x, y in holes:
        man = man - m3.Manifold.cylinder(z1 - z0, r, r, 32).translate((x, y, z0))
    return man


def screw(length, r=1.5, head_r=2.75, head_h=3.0):
    """A socket head screw: the head sits on z = 0 and the shank points down."""
    return m3.Manifold.cylinder(length + 0.01, r, r, 24).translate((0, 0, -length)) + m3.Manifold.cylinder(head_h, head_r, head_r, 24)


def model_of(items, name, chapters=None, source=None, up=(0.0, 0.0, 1.0), groups=()):
    """items: (unit id, file, kind, solid, (x, y, z), extra fields) -> (parts, meshes)."""
    parts = {"source": source or name + ".step", "configuration": None, "units_of_length": "mm", "cadUp": list(up), "rootMatrix": None,
             "chapters": chapters if chapters is not None else [name], "folders": [], "units": [], "groups": list(groups), "mates": [], "omitted": [],
             "stepOccurrencesUnmatched": []}
    meshes = []
    for i, (uid, file, kind, man, at, extra) in enumerate(items):
        mat = np.eye(4)
        mat[:3, 3] = at
        meshes.append(solid(man))
        p = meshes[-1][0][0] + np.array(at)
        lo, hi = p.min(0), p.max(0)
        u = {"id": uid, "file": file, "config": None, "kind": kind, "group": None, "folder": None, "chapter": name, "treeOrder": i, "pattern": False,
             "fixed": False, "virtual": False, "innerParts": 1, "mesh": i, "triangles": len(p) // 3, "matrix": [float(v) for v in mat.reshape(-1)],
             "box": [[float(v) for v in lo], [float(v) for v in hi]], "centre": [float(v) for v in (lo + hi) / 2]}
        u.update(extra)
        parts["units"].append(u)
    return parts, meshes


def ring(od, bore, h):
    return m3.Manifold.cylinder(h, od / 2, od / 2, 32) - m3.Manifold.cylinder(h * 3, bore / 2, bore / 2, 32).translate((0, 0, -h))


def nut(af=5.5, bore=3.0, h=2.4, play=0.0):
    r = (af + play) / 2 / np.cos(np.pi / 6)
    hexagon = m3.Manifold.cylinder(h, r, r, 6)
    return hexagon - m3.Manifold.cylinder(h * 3, bore / 2, bore / 2, 24).translate((0, 0, -h)) if bore else hexagon


# ====================================================================== running
def options(about):
    ap = argparse.ArgumentParser(description=about)
    ap.add_argument("--data")
    helpers.scratch_options(ap)
    ap.add_argument("--planner", default=os.path.join(TOOLS, "plan_steps.py"))
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--list", action="store_true")
    ap.add_argument("prefix", nargs="*")
    return ap.parse_args()


class Failed(Exception):
    pass


class Skip(Exception):
    pass


def need(ok, why):
    if not ok:
        raise Failed(why)


def child(script, *args):
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    r = subprocess.run([PY, script] + [str(a) for a in args], capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, timeout=1500)
    return r.returncode, r.stdout + r.stderr


def jload(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def jsave(path, doc):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)


class Plan:
    """A planned model: what the planner wrote, and how to look at it."""

    def __init__(self, work, out):
        self.work, self.out = work, out
        self.doc = jload(os.path.join(work, "steps.json"))
        self.report = jload(os.path.join(work, "plan_report.json"))
        self.questions = {q["id"]: q for q in jload(os.path.join(work, "review", "questions.json"))["questions"]}
        self.parts = jload(os.path.join(work, "model", "parts.json"))
        self.steps = self.doc["steps"]

    @staticmethod
    def units(s):
        return [u for x in s["parts"] for u in x["units"]]

    def at(self, unit):
        """The number of the step that puts a unit on (from 0)."""
        return next(i for i, s in enumerate(self.steps) if unit in self.units(s))

    def titles(self):
        return [s["title"] for s in self.steps]

    def flags(self, word):
        return [f for s in self.steps for f in s["flags"] if f.startswith(word)]

    def words(self):
        """Everything a reader sees, as (where, text)."""
        for c in self.doc["chapters"]:
            yield "chapter", c["title"]
        for s in self.steps:
            yield "title", s["title"]
            yield "text", s["text"]
            for n in s["notes"]:
                yield "note", n["text"]
            for f in s["flags"]:
                yield "flag", f
        for q in self.questions.values():
            yield "question", q["question"]
            for o in q["options"]:
                yield "option", o
            yield "state", q.get("state_note") or ""
            yield "why", q.get("why") or ""


GENERAL = ("start:", "groups:", "motors:", "covers:", "calibrate:")


def sound(p):
    """What has to be true of every plan of every model."""
    ids = {u["id"] for u in p.parts["units"]}
    seen = [u for s in p.steps for u in p.units(s)]
    need(set(seen) == ids, "units without a step: %s" % sorted(ids - set(seen))[:5])
    in_chapter = Counter((s["chapter"], u) for s in p.steps for x in s["parts"] if not x.get("out") for u in x["units"])      # taken out again: no second time
    twice = [k for k, n in in_chapter.items() if n > 1]
    need(not twice, "put on twice in one chapter: %s" % twice[:3])
    need([c["id"] for c in p.doc["chapters"] if not any(s["chapter"] == c["id"] for s in p.steps)] == [], "a chapter without steps")
    kinds = {u["id"]: u["kind"] for u in p.parts["units"]}
    if any(k not in ("fastener", "insert", "nut", "washer") for k in kinds.values()):
        need(re.match(r"(Start with|Prepare|Take) ", p.steps[0]["title"]), "the first step is %r" % p.steps[0]["title"])
    step_file = re.search(r"\.(step|stp)$", p.parts["source"], re.I)
    for where, t in p.words():
        need(not re.search(r"\bthe the\b|\bNone\b(?! of )|\bnan\b|  |%[sd]|\(\)|the [^ ]+ \(unnamed", t), "%s: %r" % (where, t[:160]))
        need(not (step_file and "SolidWorks" in t), "a STEP file has nothing to do with SolidWorks. %s: %r" % (where, t[:160]))
        if where in ("chapter", "title", "text"):
            need(t.strip() and t[0] == t[0].upper(), "%s: %r" % (where, t[:160]))
    need(sum(1 for q in p.questions if q.startswith(GENERAL)) <= 4, "more than four general questions")
    for q in p.questions.values():
        need(2 <= len(q["options"]) <= 5 and all(o.strip() for o in q["options"]), "the options of %s" % q["id"])


def work_of(name, parts=None, meshes=None, rules=None, answers=None):
    work = os.path.join(SCRATCH, name)
    if parts is not None:
        shutil.rmtree(work, ignore_errors=True)
        write_model(os.path.join(work, "model"), json.loads(json.dumps(parts)), meshes)
    for what, doc in (("rules", rules), ("answers", answers)):
        path = os.path.join(work, "review", what + ".json")
        if doc is not None:
            jsave(path, {"version": 1, what: doc})
        elif os.path.exists(path):
            os.remove(path)
    return work


def planned(name, parts=None, meshes=None, rules=None, answers=None):
    """Plan a model (parts None: the one of the last call again) and check what is true of every plan."""
    work = work_of(name, parts, meshes, rules, answers)
    code, out = child(ARGS.planner, work)
    need(code == 0, "the planner ended with %d: %s" % (code, out.strip().splitlines()[-1:] or out))
    p = Plan(work, out)
    sound(p)
    return p


def said(option=None, text=""):
    return {"option": option, "option_text": "", "text": text, "at": "2026-01-01T00:00:00Z"}


CASES = {}


def case(f):
    CASES[f.__name__.strip("_").replace("_", "-")] = f
    return f


# ====================================================================== the models of the cases
HOLES = [(6, 6), (34, 6), (6, 24), (34, 24)]


def lot(file, kind, man, z, holes=HOLES, dx=0.0, first=1):
    return [("%s-%d" % (file, i + first), file, kind, man, (x + dx, y, z), {}) for i, (x, y) in enumerate(holes)]


def plates(low="base", high="top_plate", source=None, screws="M3_12mm"):
    """Two plates, four screws and a handle."""
    items = [("%s-1" % low, low, "part", drill(box(40, 30, 12), HOLES, 1.5), (0, 0, 0), {}),
             ("%s-1" % high, high, "part", drill(box(40, 30, 5), HOLES, 1.6), (0, 0, 12), {}), ("handle-1", "handle", "part", box(10, 8, 10), (15, 11, 17), {})]
    return model_of(items + lot(screws, "fastener", screw(12), 17), "two_plates", source=source)


def machine(cover=True):
    """A base plate with two towers; on each a motor with a spacer and a driver board, held by four long screws; one tower
    with a sleeve beside it. Three designer chapters."""
    at = [(5, 5), (25, 5), (5, 25), (25, 25)]
    base = drill(box(160, 60, 10), [(x + dx, y + 15) for dx in (15, 105) for x, y in at], 1.5)
    items = [("base_plate-1", "base_plate", "part", base, (0, 0, 0), {"chapter": "Base"})]
    n = 0
    for k, dx in enumerate((15, 105)):
        ch = {"chapter": ("Left_tower", "Right_tower")[k]}
        items.append(("tower_%d-1" % (k + 1), "tower_%d" % (k + 1), "part", drill(box(30, 30, 20) - box(16, 16, 40, (7, 7, -10)), at, 1.6), (dx, 15, 10), ch))
        items.append(("NEMA14x30-%d" % (k + 1), "NEMA14x30", "motor", drill(box(30, 30, 30), at, 1.3, -1, 6) - drill(box(1, 1, 1, (-50, 0, 0)), [], 1), (dx, 15, 30), ch))
        items.append(("spacer-%d" % (k + 1), "spacer", "part", drill(box(30, 30, 4) - box(20, 20, 9, (5, 5, -2)), at, 1.6), (dx, 15, 60), ch))
        items.append(("driver_pcb-%d" % (k + 1), "driver_pcb", "pcb", drill(box(30, 30, 1.6), at, 1.6), (dx, 15, 64), ch))
        up = m3.Manifold.cylinder(18.01, 1.5, 1.5, 24).translate((0, 0, -18)) + m3.Manifold.cylinder(3, 2.75, 2.75, 24)
        for x, y in at:
            n += 1
            items.append(("M3_18mm-%d" % n, "M3_18mm", "fastener", up, (dx + x, 15 + y, 65.6), ch))
    parts, meshes = model_of(items, "machine", chapters=["Base", "Left_tower", "Right_tower"])
    # blind holes in the back of the motors for the long screws
    for i, it in enumerate(items):
        if it[2] == "motor":
            meshes[i] = solid(m3.Manifold.cube((30, 30, 30)) - sum_of([m3.Manifold.cylinder(20, 1.5, 1.5, 24).translate((x, y, 15)) for x, y in at]))
    if cover:
        i = len(items)
        lid = [("wire_sleeve-1", "wire_sleeve", "part", box(30, 4, 20), (15, 45, 10), {"chapter": "Left_tower"})]
        q, m = model_of(lid, "machine")
        q["units"][0].update(mesh=i, treeOrder=2)
        parts["units"] += q["units"]
        meshes += m
    return parts, meshes


def sum_of(solids):
    return m3.Manifold.batch_boolean(solids, m3.OpType.Add)


# ====================================================================== cases: other models
@case
def before_holds_back_a_screw():
    """A "before" rule whose second part is a screw: the screw is drawn too short to reach the foot it goes into, so nothing
    but the rule says that the foot comes first."""
    mid = [(20, 15)]
    items = [("block-1", "block", "part", drill(box(40, 30, 20), mid, 1.6), (0, 0, 0), {}), ("cap-1", "cap", "part", drill(box(20, 20, 5), [(10, 10)], 1.6), (10, 5, 20), {}),
             ("foot-1", "foot", "part", drill(box(12, 12, 6), [(6, 6)], 1.4), (14, 9, -6), {})] + lot("M3_8mm", "fastener", screw(8), 25.0, holes=mid)
    rule = [{"rule": "start", "part": "block-1"}, {"rule": "before", "first": "cap-1", "then": "foot-1"}, {"rule": "before", "first": "foot-1", "then": "M3_8mm-1"}]
    free = planned("held_back", *model_of(items, "held_back"), rules=rule[:2])
    need(free.at("foot-1") > free.at("M3_8mm-1"), "this model is no test any more, the foot comes first by itself: %s" % free.titles())
    p = planned("held_back", rules=rule)
    need(p.at("foot-1") < p.at("M3_8mm-1"), p.titles())
    need("RULE NOT APPLIED" not in p.out, p.out)


@case
def before_holds_back_a_screw_over_chapters():
    """The same rule when the part to wait for comes in a later chapter, and when the screw would travel on a bench build: a screw
    that carries a tension bearing goes in once the belt's last pulley is there, not when the one plate it is turned into is."""
    plate = drill(drill(box(60, 40, 8), HOLES, 1.6), [(50, 20)], 1.3)
    items = [("base-1", "base", "part", drill(box(80, 60, 10), [(x + 10, y + 10) for x, y in HOLES], 1.4), (0, 0, 0), {"chapter": "Frame"}),
             ("Unit-1/plate-1", "plate", "part", plate, (10, 10, 10), {"chapter": "Unit", "group": "Unit-1"}),
             ("Unit-1/block-1", "block", "part", box(10, 20, 6), (25, 20, 18), {"chapter": "Unit", "group": "Unit-1"})]
    items += [("M3_14mm-%d" % (i + 1), "M3_14mm", "fastener", screw(14), (x + 10, y + 10, 18), {"chapter": "Unit"}) for i, (x, y) in enumerate(HOLES)]
    items += [("tension_screw-1", "tension_screw", "fastener", screw(12), (60, 30, 22), {"chapter": "Unit"}),
              ("roller-1", "roller", "washer", ring(8, 3.2, 4), (60, 30, 18), {"chapter": "Unit"}),
              ("knob-1", "knob", "part", box(10, 10, 6), (45, 45, 18), {"chapter": "Knob"})]
    group = {"id": "Unit-1", "file": "Unit", "folder": None, "chapter": "Unit", "members": ["Unit-1/plate-1", "Unit-1/block-1"], "contents": None}
    model = model_of(items, "waits", chapters=["Frame", "Unit", "Knob"], groups=[group])
    bench = {"rule": "build", "group": "Unit-1", "where": "bench"}
    first = lambda p, u: min(i for i, s in enumerate(p.steps) if u in p.units(s))
    free = planned("waits", *model, rules=[bench])
    need(first(free, "tension_screw-1") < first(free, "knob-1"), "this model is no test any more: %s" % free.titles())
    p = planned("waits", rules=[bench, {"rule": "before", "first": "M3_14mm-1", "then": "tension_screw-1"}])
    need("RULE NOT APPLIED" not in p.out and first(p, "M3_14mm-1") < first(p, "tension_screw-1"), (p.titles(), p.out))
    need(first(p, "roller-1") == first(p, "tension_screw-1"), "the roller goes in with its screw: %s" % p.titles())
    p = planned("waits", rules=[bench, {"rule": "before", "first": "knob-1", "then": "tension_screw-1"}])
    need("RULE NOT APPLIED" not in p.out and first(p, "knob-1") < first(p, "tension_screw-1"), (p.titles(), p.out))


@case
def a_belt_laid_in_early():
    """What the step of such a belt says: it is looped over the pulleys that stand in front of the reader now, never over one that is
    somewhere else, and the last pulley's step says that the belt goes over it."""
    def cyl(d, h):
        return m3.Manifold.cylinder(h, d / 2, d / 2, 48)
    def loop(r, t, h, far):
        hull = lambda q, z: m3.Manifold.batch_hull([m3.Manifold.cylinder(z, q, q, 48), m3.Manifold.cylinder(z, q, q, 48).translate((far, 0, 0))])
        return hull(r + t, h) - hull(r, 3 * h).translate((0, 0, -h))
    pulley = lambda n, x, ch: ("GT2 pulley %s-1" % n, "GT2 pulley %s" % n, "pulley", cyl(12, 10) - cyl(5, 30).translate((0, 0, -10)), (x, 20, 6), {"chapter": ch})
    base = ("base-1", "base", "part", box(100, 40, 6), (0, 0, 0), {"chapter": "Drive", "fixed": True})
    roof = box(100, 40, 14) - box(84, 60, 10).translate((8, -10, -0.01))
    order = lambda *c: {"rule": "chapter order", "order": list(c)}
    belt = lambda ch: ("GT2 belt-1", "GT2 belt", "belt", loop(6.0, 1.4, 6, 60), (20, 20, 8), {"chapter": ch})
    step = lambda p, u: next(s for s in p.steps if u in p.units(s))
    said = lambda p, u: " ".join([step(p, u)["text"]] + [n["text"] for n in step(p, u)["notes"]])
    # one pulley is there, the other comes later, and then a hub that sits in it
    p = planned("early_one", *model_of([base, pulley("A", 20, "Drive"), ("housing-1", "housing", "part", drill(roof, [(80, 20)], 7), (0, 0, 6), {"chapter": "Top"}), belt("Top"),
                                        pulley("B", 80, "Pulleys"), ("hub-1", "hub", "part", cyl(5, 10), (80, 20, 6), {"chapter": "Hub"})], "early_one", chapters=["Drive", "Top", "Pulleys", "Hub"]),
                rules=[order("Drive", "Top", "Pulleys", "Hub")])
    t = said(p, "GT2 belt-1")
    need("loosely" in step(p, "GT2 belt-1")["title"], "this model is no test any more: %s" % p.titles())
    need("Loop it over the GT2 a pulley and leave its other end free." in t and "Later it also goes over the GT2 b pulley." in t, t)
    need("goes over this pulley too" in said(p, "GT2 pulley B-1") and "pulley too" not in said(p, "hub-1"), (t, said(p, "GT2 pulley B-1"), said(p, "hub-1")))
    # both are there: no end is left, and the step of the housing does not say it again
    p = planned("early_both", *model_of([base, pulley("A", 20, "Drive"), pulley("B", 80, "Drive"), ("housing-1", "housing", "part", roof, (0, 0, 6), {"chapter": "Top"}),
                                         ("foot-1", "foot", "part", box(10, 10, 8), (0, 0, -8), {"chapter": "Belt"}), belt("Belt")], "early_both", chapters=["Drive", "Top", "Belt"]), rules=[order("Drive", "Top", "Belt")])
    t = said(p, "GT2 belt-1")
    need("Loop it over" in t and "other end" not in t and "goes over its pulleys here" not in said(p, "housing-1"), (p.titles(), t, said(p, "housing-1")))
    # the belt travels on a unit that is built on the bench: the pulley on the machine is not there yet
    unit = {"chapter": "Unit", "group": "Unit-1"}
    items = [base[:5] + ({"chapter": "Frame", "fixed": True},), pulley("A", 20, "Frame"), ("Unit-1/carrier-1", "carrier", "part", box(55, 40, 2), (45, 0, 6), unit),
             ("Unit-1/GT2 pulley B-1", "GT2 pulley B", "pulley", cyl(12, 7) - cyl(5, 30).translate((0, 0, -10)), (80, 20, 8), unit), ("Unit-1/GT2 belt-1", "GT2 belt", "belt", loop(6.0, 1.4, 5, 60), (20, 20, 9), unit),
             ("Unit-1/housing-1", "housing", "part", box(55, 40, 12) - box(57, 20, 8).translate((-1, 10, -0.01)), (45, 0, 8), unit)]
    group = {"id": "Unit-1", "file": "Unit", "folder": None, "chapter": "Unit", "members": [i[0] for i in items[2:]], "contents": None}
    p = planned("early_bench", *model_of(items, "early_bench", chapters=["Frame", "Unit"], groups=[group]), rules=[order("Frame", "Unit"), {"rule": "build", "group": "Unit-1", "where": "bench"}])
    t = said(p, "Unit-1/GT2 belt-1")
    need("loosely" in step(p, "Unit-1/GT2 belt-1")["title"] and "Later it goes over the GT2 a pulley and the GT2 b pulley." in t and "Loop it" not in t, (p.titles(), t))


@case
def before_holds_back_only_what_it_names():
    """A screw that waits over chapters does not take more with it than the rule says: its own nut never keeps it waiting, the other
    screws of the plate go in, a part that has to come after it waits too, and an optional chapter does not wait for a later one."""
    order = ["Frame", "Post", "Foot"]
    before = lambda f, s: {"rule": "before", "first": f, "then": s}
    first = lambda p, u: min(i for i, s in enumerate(p.steps) if u in p.units(s))
    applied = lambda p: [r["state"] for r in p.report["rules"] if r["rule"]["rule"] == "before"]
    base = drill(drill(box(120, 60, 10), [(x + 10, y + 10) for x, y in HOLES], 1.4), [(30, 30), (50, 30)], 1.6)
    items = [("base-1", "base", "part", base, (0, 0, 0), {"chapter": "Frame"}),
             ("plate-1", "plate", "part", drill(drill(box(60, 40, 8), HOLES, 1.6), [(20, 20), (40, 20)], 1.6), (10, 10, 10), {"chapter": "Frame"}),
             ("post-1", "post", "part", box(10, 20, 30), (75, 10, 10), {"chapter": "Post"}),
             ("foot-1", "foot", "part", box(20, 20, 8), (95, 35, 10), {"chapter": "Foot"})]
    items += [("M3_14mm-%d" % (i + 1), "M3_14mm", "fastener", screw(14), (x + 10, y + 10, 18), {"chapter": "Frame"}) for i, (x, y) in enumerate(HOLES)]
    items += [("M3_22mm-%d" % (i + 1), "M3_22mm", "fastener", screw(22), (x, 30, 18), {"chapter": "Frame"}) for i, x in enumerate((30, 50))]
    items += [("M3_nut-%d" % (i + 1), "M3_nut", "nut", nut(), (x, 30, -2.4), {"chapter": "Frame"}) for i, x in enumerate((30, 50))]
    model = model_of(items, "names", chapters=order)
    free = planned("names", *model)
    p = planned("names", rules=[before("M3_nut", "M3_22mm")])
    need(p.titles() == free.titles(), "a nut and its own screw: the plan stays as it is: %s" % p.titles())
    p = planned("names", rules=[before("M3_14mm-1", "M3_14mm-2")])
    need(p.titles() == free.titles(), "two screws of one step: the plan stays as it is: %s" % p.titles())
    p = planned("names", rules=[before("foot-1", "M3_14mm-2")])
    need(applied(p) == ["applied"] and first(p, "foot-1") < first(p, "M3_14mm-2"), (p.titles(), p.out))
    need(all(first(p, "M3_14mm-%d" % i) < first(p, "post-1") for i in (1, 3, 4)), "the other three hold the plate: %s" % p.titles())
    p = planned("names", rules=[before("foot-1", "M3_14mm-1"), before("M3_14mm-1", "post-1")])
    need(applied(p) == ["applied"] * 2 and first(p, "foot-1") < first(p, "M3_14mm-1") < first(p, "post-1"), (p.titles(), p.out))
    # what the screw waits for comes in the same chapter: the screws of the plate stay one step
    knob = ("knob-1", "knob", "part", box(8, 8, 6), (22, 24, 18), {"chapter": "Frame"})
    p = planned("names_here", *model_of(items + [knob], "names_here", chapters=order), rules=[before("knob-1", "M3_14mm-1")])
    need(applied(p) == ["applied"] and first(p, "knob-1") < first(p, "M3_14mm-1") == first(p, "M3_14mm-4"), (p.titles(), p.out))
    items[0] = items[0][:3] + (drill(base, [(90, 22)], 1.4),) + items[0][4:]
    items += [("cap-1", "cap", "part", drill(box(16, 16, 6), [(5, 12)], 1.6), (85, 10, 10), {"chapter": "Frame"}), ("M3_10mm-1", "M3_10mm", "fastener", screw(10), (90, 22, 16), {"chapter": "Frame"})]
    p = planned("names_opt", *model_of(items, "names_opt", chapters=order), rules=[before("foot-1", "M3_10mm-1"), {
        "rule": "optional", "units": ["cap-1", "M3_10mm-1"], "after": "Frame", "title": "Cap", "condition": "Only without the tool."}])
    s = p.steps[first(p, "M3_10mm-1")]
    need(first(p, "M3_10mm-1") < first(p, "foot-1") and not any("FORCED" in f for f in s["flags"]), (p.titles(), s["flags"]))


@case
def one_part():
    p = planned("one", *model_of([("bracket-1", "bracket", "part", box(40, 30, 10), (0, 0, 0), {})], "one"))
    need(p.titles() == ["Start with the bracket"], p.titles())
    need("only part" in p.steps[0]["text"], p.steps[0]["text"])
    need(not p.questions, "questions about one part: %s" % list(p.questions))


@case
def one_plate_and_screws():
    items = [("plate-1", "plate", "part", drill(box(40, 30, 5), HOLES, 1.5), (0, 0, 0), {})] + lot("M3_8mm", "fastener", screw(8), 5.0)
    p = planned("plate", *model_of(items, "plate_and_screws"))
    need(len(p.steps) == 2 and len(p.units(p.steps[1])) == 4, p.titles())
    q = p.questions.get("heads:all")
    need(q and q["question"].startswith("No screw in the CAD has a modelled recess and 1 screw file carries"), q and q["question"])


def key_screw(length, across=2.5, **k):
    """The same screw with a hexagon in its head."""
    return screw(length, **k) - m3.Manifold.cylinder(9, across / np.sqrt(3), across / np.sqrt(3), 6).translate((0, 0, 1.5))


@case
def heads_question_is_true():
    """What the question about the screw heads says about recesses is what the CAD holds."""
    plate = drill(box(40, 30, 5), HOLES, 1.5)
    left, right = HOLES[:2], HOLES[2:]
    for name, screws, first, more in (
            ("all-carved", lot("M3_8mm", "fastener", key_screw(8), 5.0), "1 screw file carries no head type in its name, so", "The recess is modelled: look at it"),
            ("other-carved", lot("ISO 4762 M3x8", "fastener", key_screw(8), 5.0, holes=left) + lot("M3_10mm", "fastener", screw(10), 5.0, holes=right),
             "1 screw file carries no head type in its name and no recess in its model", None),
            ("one-of-two", lot("M3_8mm", "fastener", key_screw(8), 5.0, holes=left) + lot("M3_10mm", "fastener", screw(10), 5.0, holes=right),
             "2 screw files carry no head type in their name, so", "The recess is modelled in 1 of them")):
        p = planned("heads-" + name, *model_of([("plate-1", "plate", "part", plate, (0, 0, 0), {})] + screws, "heads"))
        q = p.questions["heads:all"]["question"]
        need(q.startswith(first) and "No screw in the CAD" not in q and (more is None or more in q), (name, q))
        flags = [f for s in p.steps for f in s["flags"] if "head type" in f]
        need(any("no recess is modelled" in f for f in flags) == (len(screws) == 4 and "M3_10mm" in str(screws)) and any("no recess" not in f for f in flags) == ("M3_8mm-" in str(screws)), flags)
    named = planned("heads-named", *model_of([("plate-1", "plate", "part", plate, (0, 0, 0), {})] + lot("ISO 4762 M3x8", "fastener", screw(8), 5.0), "heads"))
    need("heads:all" not in named.questions, "the names say what the heads are, and still it asks")


POSTS = [(6, 6), (34, 6), (6, 24), (34, 24)]


def post():
    """A standoff, 8 mm high, with a stud below and a thread above."""
    return m3.Manifold.cylinder(8, 2.75, 2.75, 6) + m3.Manifold.cylinder(5.01, 1.5, 1.5, 24).translate((0, 0, -5)) - m3.Manifold.cylinder(9, 1.5, 1.5, 24).translate((0, 0, 1))


def standoffs(top="board", last=None):
    """A plate, four standoffs, a board on them and a single screw into each."""
    items = [("plate-1", "plate", "part", drill(box(40, 30, 8), POSTS, 1.5), (0, 0, 0), {})] + lot("standoff_8mm", "part", post(), 8.0, holes=POSTS)
    items += [("%s-1" % top, top, "pcb", drill(box(40, 30, 1.6), POSTS, 1.6), (0, 0, 16), {})] + lot("M3_5mm", "fastener", screw(5), 17.6, holes=POSTS)
    if last:                                                    # the fourth screw is another one
        items[-1] = ("%s-1" % last[0], last[0], "fastener", last[1], (34, 24, 17.6), {})
    return model_of(items, "stack")


@case
def equal_standoffs_are_one_step():
    p = planned("posts", *standoffs())
    need(p.titles() == ["Start with the plate", "Fit 4 standoffs 8 mm on the plate", "Mount the board", "Screw the board to the 4 standoffs 8 mm"], p.titles())
    need(len(p.units(p.steps[1])) == len(p.units(p.steps[3])) == 4 and "4 \u00d7 M3\u00d75" in p.steps[3]["text"] and "standoffs" in p.steps[2]["text"], [s["text"] for s in p.steps])
    # one of the screws is longer: it is a step of its own, the three equal ones stay together
    p = planned("posts-odd", *standoffs(last=("M3_7mm", screw(7))))
    need([len(p.units(s)) for s in p.steps] == [1, 4, 1, 3, 1] or [len(p.units(s)) for s in p.steps] == [1, 4, 1, 1, 3], p.titles())
    # a rule puts something between them: they stay apart there
    p = planned("posts-rule", *standoffs(), rules=[{"rule": "action", "title": "Look at the first two", "text": "Are they straight?", "after": "standoff_8mm-2"}])
    i = p.titles().index("Look at the first two")
    need(p.at("standoff_8mm-2") < i, p.titles())


@case
def standoffs_screwed_from_below():
    """Each spacer has its own screw through the plate: the plan sets one and screws it, four times; the reader gets two steps."""
    plate = drill(box(40, 30, 8), POSTS, 1.6)
    tube = drill(m3.Manifold.cylinder(12, 3, 3, 32), [(0, 0)], 1.5, 0, 12)
    items = [("plate-1", "plate", "part", plate, (0, 0, 0), {})] + lot("spacer_12mm", "part", tube, 8.0, holes=POSTS)
    items += lot("M3_16mm", "fastener", screw(16).mirror((0, 0, 1)), 0.0, holes=POSTS)
    p = planned("below", *model_of(items, "table"))
    need(p.titles() == ["Start with the plate", "Fit 4 spacers 12 mm on the plate", "Screw the 4 spacers 12 mm to the plate"], p.titles())
    # two screws in every spacer's place: the parts are no single-screw parts any more, and nothing is merged that was not before
    pair = [(6, 6), (34, 6)]
    foot = drill(box(8, 16, 6, (-4, -8, 0)), [(0, -5), (0, 5)], 1.5)
    holes = [(x, y + d) for x, y in ((6, 15), (34, 15)) for d in (-5, 5)]
    items = [("plate-1", "plate", "part", drill(box(40, 30, 8), holes, 1.6), (0, 0, 0), {})] + [("foot-%d" % (k + 1), "foot", "part", foot, (x, 15, 8), {}) for k, (x, _) in enumerate(pair)]
    items += lot("M3_12mm", "fastener", screw(12).mirror((0, 0, 1)), 0.0, holes=holes)
    p = planned("below-two", *model_of(items, "table"))
    need(p.at("foot-1") != p.at("foot-2"), p.titles())


@case
def only_screws():
    p = planned("screws", *model_of([("M3_8mm-%d" % i, "M3_8mm", "fastener", screw(8), (20.0 * i, 0, 0), {}) for i in (1, 2, 3)], "screws_only"))
    need(len(p.steps) == 1, p.titles())


@case
def nothing_touches():
    p = planned("apart", *model_of([("%s-1" % n, n, "part", box(10 + 5 * i, 10, 10), (50.0 * i, 0, 0), {}) for i, n in enumerate(["block", "lever", "knob"])], "apart"))
    need(len(p.steps) == 3, p.titles())
    need(all("Nothing in the CAD touches it" in s["text"] for s in p.steps[1:]), [s["text"] for s in p.steps])
    need("touch no other part" in p.out and any("touch no other part" in n for n in p.report["model_notes"]), "nothing is said about it")


@case
def no_model():
    for name, make, word in (("nothere", None, "model"), ("empty", {"units": []}, "part")):
        work = os.path.join(SCRATCH, name)
        shutil.rmtree(work, ignore_errors=True)
        os.makedirs(os.path.join(work, "model"))
        if make is not None:
            jsave(os.path.join(work, "model", "parts.json"), make)
            open(os.path.join(work, "model", "model.glb"), "wb").close()
        code, out = child(ARGS.planner, work)
        need(code == 2 and "Traceback" not in out and word in out, "%s: exit %d: %s" % (name, code, out[-300:]))


@case
def nuts_and_washers():
    items = [("base-1", "base", "part", drill(box(40, 30, 10), HOLES, 1.6), (0, 0, 0), {}), ("top_plate-1", "top_plate", "part", drill(box(40, 30, 5), HOLES, 1.6), (0, 0, 10), {})]
    items += lot("DIN 125 M3 washer", "washer", ring(7, 3.2, 0.5), 15) + lot("ISO 4762 M3 x 20 --- 18N", "fastener", screw(20), 15.5) + lot("DIN 934 M3", "nut", nut(), -2.4)
    p = planned("nuts", *model_of(items, "bolted"))
    need(len(p.steps) == 3 and len(p.units(p.steps[2])) == 12, p.titles())
    t = p.steps[2]["text"]
    need("M3\u00d720" in t and "washers under the heads" in t and "nuts at the other end" in t, t)
    need(any("5.5 mm spanner" in str(x) for x in p.steps[2]["tools"]), p.steps[2]["tools"])
    # in the picture the entries come one after the other: the washers must lie there before the screws, the nuts come last
    kinds = [x["units"][0].rsplit("-", 1)[0] for x in p.steps[2]["parts"]]
    need(kinds == ["DIN 125 M3 washer", "ISO 4762 M3 x 20 --- 18N", "DIN 934 M3"], kinds)


@case
def washers_without_their_screws():
    """The owner moves the screws of a step into a step of their own by hand; the washers and nuts stay behind and are the planner's."""
    items = [("base-1", "base", "part", drill(box(40, 30, 10), HOLES, 1.6), (0, 0, 0), {}), ("top_plate-1", "top_plate", "part", drill(box(40, 30, 5), HOLES, 1.6), (0, 0, 10), {})]
    items += lot("DIN 125 M3 washer", "washer", ring(7, 3.2, 0.5), 15) + lot("ISO 4762 M3 x 20 --- 18N", "fastener", screw(20), 15.5) + lot("DIN 934 M3", "nut", nut(), -2.4)
    for moved, text in ((4, "in another step."), (1, "Also the M3 washer and the M3 nut: their screws are in another step.")):
        p = planned("alone", *model_of(items, "bolted"))
        old, take = p.steps[2], {"ISO 4762 M3 x 20 --- 18N-%d" % i for i in range(1, moved + 1)}
        mine = dict(old, id=old["id"] + "-b", title="My screws", pinned=True, parts=[dict(x, units=[u for u in x["units"] if u in take]) for x in old["parts"] if take & set(x["units"])])
        old["parts"] = [x for x in (dict(x, units=[u for u in x["units"] if u not in take]) for x in old["parts"]) if x["units"]]
        p.doc["steps"].insert(3, mine)
        jsave(os.path.join(p.work, "steps.json"), p.doc)
        q = planned("alone")
        need("My screws" in q.titles() and len(q.steps) == 4, q.titles())
        rest = q.steps[q.at("DIN 934 M3-1")]
        need(rest["title"] != "My screws" and text in rest["text"], (rest["title"], rest["text"]))


@case
def nuts_in_pockets():
    low = drill(box(40, 30, 10), HOLES, 1.6)
    for x, y in HOLES:
        low = low - nut(play=0.2, bore=0, h=3).translate((x, y, 7.0))
    items = [("base-1", "base", "part", low, (0, 0, 0), {}), ("top_plate-1", "top_plate", "part", drill(box(40, 30, 5), HOLES, 1.6), (0, 0, 10), {})]
    items += lot("DIN 912 M3x12", "fastener", screw(12), 15) + lot("M3_square_nut", "nut", nut(), 7.3)
    p = planned("pocket", *model_of(items, "pocket"))
    need(max(p.at("M3_square_nut-%d" % i) for i in (1, 2, 3, 4)) < p.at("top_plate-1"), p.titles())


@case
def washers_between_parts():
    items = [("base-1", "base", "part", drill(box(40, 30, 10), HOLES, 1.6), (0, 0, 0), {}), ("top_plate-1", "top_plate", "part", drill(box(40, 30, 5), HOLES, 1.6), (0, 0, 11), {})]
    items += lot("M3 washer", "washer", ring(7, 3.2, 1.0), 10) + lot("M3_14mm", "fastener", screw(14), 16)
    p = planned("shim", *model_of(items, "shimmed"))
    need(p.titles()[1] == "Put 4 M3 washers on the base" and p.at("top_plate-1") == 2 and len(p.steps) == 4, p.titles())


@case
def sub_assemblies_alone():
    """The sub-assemblies of a whole model, the three largest, each as a model of its own, with and without its mates: one
    chapter, no question about chapters, at most one part in ten without a way in, and the mates do not change the order."""
    parts, meshes = DATA()
    size = Counter(g["id"] for g in parts["groups"] for u in parts["units"] if u["id"].startswith(g["id"] + "/"))
    some = [g for g, n in size.most_common() if "/" not in g and n >= 4][:3]
    need(some, "the model of --data has no sub-assembly with four parts or more")
    for k, g in enumerate(some):
        title = next(x["file"] for x in parts["groups"] if x["id"] == g)
        n = []
        for mates in (True, False):
            alone = cut_group(parts, g, title, mates)
            if not mates and not n[0][1]:
                continue                                        # it has no mates (a STEP file): the same model again
            p = planned("sub-%d-%s" % (k, "mates" if mates else "bare"), alone, meshes)
            need(len(p.steps) < 0.75 * len(alone["units"]) + 3 and len(p.flags("BLOCKED")) <= 0.1 * len(alone["units"]), (g, p.titles(), p.flags("BLOCKED")))
            need("chapters:order" not in p.questions and (len(p.doc["chapters"]) > 1 or not any(q.startswith("bench:") for q in p.questions)), (g, list(p.questions)))
            solid = [u["id"] for u in alone["units"] if u["kind"] not in ("fastener", "insert", "nut", "washer")]
            need(len(solid) < 3 or "start:first" in p.questions, (g, solid, list(p.questions)))            # with one or two there is no choice
            n.append((p.titles(), len(alone["mates"])))
        need(len(n) < 2 or n[0][0] == n[1][0], "the mates change the order: %s" % n)


# ====================================================================== cases: names and words
@case
def chapter_called_after_its_sub_assembly():
    """A chapter named after a sub-assembly that is only a small part of it: the bench build and the chapter are two."""
    rest = {"chapter": "Slide"}
    items = [("base-1", "base", "part", box(120, 40, 10), (0, 0, 0), {"chapter": "Frame"}),
             ("Slide-1/block-1", "block", "part", box(20, 20, 12), (50, 10, 10), dict(rest, group="Slide-1")),
             ("Slide-1/clip-1", "clip", "part", box(10, 20, 6), (55, 10, 22), dict(rest, group="Slide-1"))]
    items += [("%s-1" % n, n, "part", box(14, 14, 8 + i), at, rest)
              for i, (n, at) in enumerate((("stop_left", (3, 3, 10)), ("stop_right", (100, 3, 10)), ("foot_left", (3, 23, 10)), ("foot_right", (100, 23, 10))))]
    group = {"id": "Slide-1", "file": "Slide", "folder": None, "chapter": "Slide", "members": ["Slide-1/block-1", "Slide-1/clip-1"],
             "matrix": [float(v) for v in np.eye(4).reshape(-1)]}
    p = planned("same-id", *model_of(items, "machine", chapters=["Frame", "Slide"], groups=[group]))
    ids = [c["id"] for c in p.doc["chapters"]]
    need(len(set(ids)) == len(ids) and any(c.get("bench") or "bench" in c["title"] for c in p.doc["chapters"]), p.doc["chapters"])
    hinted = lambda p: any(f.startswith("bench build proposed") for s in p.steps for f in s["flags"])      # noqa: E731
    need(hinted(p) and "bench:Slide-1" in p.questions, (p.questions, [s["flags"] for s in p.steps]))
    p = planned("same-id-said", *model_of(items, "machine", chapters=["Frame", "Slide"], groups=[group]), rules=[{"rule": "build", "group": "Slide-1", "where": "bench"}])
    need(not hinted(p) and "bench:Slide-1" not in p.questions, "a rule says it is built on the bench, and the plan still asks: %s" % list(p.questions))
    # the whole chapter is one sub-assembly with a name the CAD gave: the steps call it after its largest part
    items = [(i[0].replace("Slide-1/", "Assem2-1/"),) + i[1:5] + (dict(chapter="Assem2", group="Assem2-1") if n else i[5],) for n, i in enumerate(items[:3])]
    group.update(id="Assem2-1", file="Assem2", chapter="Assem2", members=[i[0] for i in items[1:]])
    p = planned("cad-named", *model_of(items, "machine", chapters=["Frame", "Assem2"], groups=[group]))
    need([c["title"] for c in p.doc["chapters"]][1:] == ["Build the block sub-assembly on the bench", "Mount the block sub-assembly"], [c["title"] for c in p.doc["chapters"]])
    # ... or as the owner's rule calls it
    p = planned("rule-named", *model_of(items, "machine", chapters=["Frame", "Assem2"], groups=[group]), rules=[{"rule": "build", "group": "Assem2-1", "where": "bench", "name": "slide unit"}])
    need([c["title"] for c in p.doc["chapters"]][1:] == ["Build the slide unit on the bench", "Mount the slide unit"], [c["title"] for c in p.doc["chapters"]])


@case
def sub_assembly_named_like_its_chapter():
    """A sub-assembly that is a small part of its chapter, and a rule that says it IS what the chapter is about."""
    rest = {"chapter": "Slide"}
    items = [("base-1", "base", "part", box(120, 40, 10), (0, 0, 0), {"chapter": "Frame"}),
             ("Assem2-1/block-1", "block", "part", box(20, 20, 12), (50, 10, 10), dict(rest, group="Assem2-1")),
             ("Assem2-1/clip-1", "clip", "part", box(10, 20, 6), (55, 10, 22), dict(rest, group="Assem2-1"))]
    items += [("%s-1" % n, n, "part", box(14, 14, 8 + i), at, rest)
              for i, (n, at) in enumerate((("stop_left", (3, 3, 10)), ("stop_right", (100, 3, 10)), ("foot_left", (3, 23, 10)), ("foot_right", (100, 23, 10))))]
    group = {"id": "Assem2-1", "file": "Assem2", "folder": None, "chapter": "Slide", "members": ["Assem2-1/block-1", "Assem2-1/clip-1"],
             "matrix": [float(v) for v in np.eye(4).reshape(-1)]}
    p = planned("like-chapter", *model_of(items, "machine", chapters=["Frame", "Slide"], groups=[group]), rules=[{"rule": "build", "group": "Assem2-1", "where": "bench", "name": "slide"}])
    need([(c["id"], c["title"]) for c in p.doc["chapters"]][1:] == [("slide", "Build the slide on the bench"), ("slide-mount", "Mount the slide")], p.doc["chapters"])


@case
def sub_assembly_with_only_optional_parts_left():
    """All parts of a sub-assembly belong to an optional chapter: there is nothing of it to decide about, and it plans."""
    rest = {"chapter": "Top"}
    items = [("base-1", "base", "part", box(120, 40, 10), (0, 0, 0), {"chapter": "Frame"}),
             ("post-1", "post", "part", box(14, 14, 30), (3, 3, 10), rest),
             ("Tool-1/block-1", "block", "part", box(20, 20, 12), (50, 10, 10), dict(rest, group="Tool-1")),
             ("Tool-1/clip-1", "clip", "part", box(10, 20, 6), (55, 10, 22), dict(rest, group="Tool-1"))]
    group = {"id": "Tool-1", "file": "Tool", "folder": None, "chapter": "Top", "members": ["Tool-1/block-1", "Tool-1/clip-1"],
             "matrix": [float(v) for v in np.eye(4).reshape(-1)]}
    p = planned("only-optional", *model_of(items, "machine", chapters=["Frame", "Top"], groups=[group]),
                rules=[{"rule": "optional", "units": ["Tool-1/block-1", "Tool-1/clip-1"], "after": "Frame", "title": "Tool", "condition": "Only for a machine with the tool."}])
    need([c["title"] for c in p.doc["chapters"] if c.get("optional")] == ["Tool"] and len(p.steps) >= 4, (p.titles(), p.doc["chapters"]))
    used = {s["chapter"] for s in p.steps}
    need(all(c["id"] in used and set(c["context"]) <= used for c in p.doc["chapters"]), "a chapter without a step is left: %s" % p.doc["chapters"])


@case
def chapter_of_its_own_and_what_is_built_instead_of_it():
    """A "chapter" rule gives parts a chapter of their own after the chapter named, as an optional chapter has, but everybody builds
    it: it is not optional and the chapters after it show it. An optional chapter that is built "instead of" it is planned without
    its parts: they are not in the way, the context leaves their chapter out, and the chapter says which chapters it replaces."""
    rest = {"chapter": "Top"}
    items = [("base-1", "base", "part", box(120, 40, 30) - box(20, 20, 12, (50, 10, 18)), (0, 0, 0), {"chapter": "Frame"}),      # with a pocket, open at the top
             ("plate-1", "plate", "part", box(30, 30, 4), (45, 5, 30), {"chapter": "Frame"}),              # the plate closes the pocket
             ("post-1", "post", "part", box(14, 14, 30), (3, 3, 30), rest),
             ("tool-1", "tool", "part", box(19, 19, 11), (50.5, 10.5, 18), rest)]         # the tool lies in the pocket: its only way in is where the plate is
    model = model_of(items, "machine", chapters=["Frame", "Top"])
    plate = {"rule": "chapter", "units": ["plate-1"], "after": "Frame", "title": "Cover plate"}
    tool = {"rule": "optional", "units": ["tool-1"], "after": "Top", "title": "Tool", "condition": "Only for a machine with the tool."}
    state = lambda p, kind: next((r["state"], r.get("note") or "") for r in p.report["rules"] if r["rule"]["rule"] == kind)
    p = planned("own-chapter", *model, rules=[plate, dict(tool, **{"instead of": "Cover plate"})])
    ch = {c["id"]: c for c in p.doc["chapters"]}
    ids = list(ch)
    need(state(p, "chapter")[0] == state(p, "optional")[0] == "applied", p.report["rules"])
    need("chapter-cover-plate" in ch and "optional" not in ch["chapter-cover-plate"] and ch["chapter-cover-plate"]["title"] == "Cover plate", p.doc["chapters"])
    top = p.steps[p.at("post-1")]["chapter"]
    need(ids.index(p.steps[p.at("base-1")]["chapter"]) < ids.index("chapter-cover-plate") < ids.index(top) < ids.index("optional-tool"), ids)
    need("chapter-cover-plate" in ch[top]["context"], "everybody builds it, so the chapter after it shows it: %s" % ch[top])
    opt = ch["optional-tool"]
    need(opt.get("optional") == tool["condition"] and opt.get("instead of") == ["chapter-cover-plate"], opt)
    need("chapter-cover-plate" not in opt["context"] and top in opt["context"] and p.steps[p.at("base-1")]["chapter"] in opt["context"], opt)
    need(not p.steps[p.at("tool-1")]["flags"], "the plate is not there while the tool is fitted: %s" % p.steps[p.at("tool-1")]["flags"])
    # without "instead of" the plate is there, in the picture and in the way
    q = planned("own-chapter", rules=[plate, tool])
    opt = next(c for c in q.doc["chapters"] if c["id"] == "optional-tool")
    need("chapter-cover-plate" in opt["context"] and "instead of" not in opt, opt)
    need(any(f.startswith("BLOCKED") for f in q.steps[q.at("tool-1")]["flags"]), q.steps[q.at("tool-1")]["flags"])
    # what cannot be followed is said, and nothing is built instead of anything
    q = planned("own-chapter", rules=[plate, dict(tool, **{"instead of": "Lid"})])
    need(state(q, "optional")[0] == "not applied" and "'Cover plate'" in state(q, "optional")[1], state(q, "optional"))
    q = planned("own-chapter", rules=[dict(plate, condition="Only on Sundays."), tool])
    need(state(q, "chapter")[0] == "not applied" and "everybody builds" in state(q, "chapter")[1], state(q, "chapter"))
    q = planned("own-chapter", rules=[dict(plate, after="Top"), dict(tool, after="Frame", **{"instead of": "Cover plate"})])
    need(state(q, "chapter")[0] == "applied" and state(q, "optional")[0] == "not applied" and "comes later" in state(q, "optional")[1], q.report["rules"])


@case
def bearing_says_which_side_goes_in():
    """A tapered roller bearing in a blind seat: the note tells the side by the inner ring that stands out, for a bearing either way round."""
    seat = box(60, 60, 30) - m3.Manifold.cylinder(12, 20, 20, 96).translate((30, 30, 18))
    def cone(flip):
        man = ring(40, 30, 9) + ring(26, 17, 12) + (ring(30.2, 25.8, 4)).translate((0, 0, 3))
        return man.rotate((180, 0, 0)).translate((0, 0, 12)) if flip else man
    for flip, want in ((False, "that side looks towards you, the flat side goes in first"), (True, "that side goes in first")):
        p = planned("cone-%d" % flip, *model_of([("housing-1", "housing", "part", seat, (0, 0, 0), {}), ("HR32003XJ-1", "HR32003XJ", "bearing", cone(flip), (30, 30, 18), {})], "hub"))
        said_ = [n["text"] for s in p.steps for n in s["notes"] if "one way only" in n["text"]]
        need(len(said_) == 1 and "about 3 mm" in said_[0] and said_[0].endswith(want + "."), (flip, said_, p.titles()))


@case
def name_rule_ends_the_question():
    parts, meshes = plates(high="Part7", source="two_plates.SLDASM")
    p = planned("named", parts, meshes)
    need("names:Part7" in p.questions and "SolidWorks gave it" in p.questions["names:Part7"]["question"], list(p.questions))
    need(any("SolidWorks" in n["text"] for s in p.steps for n in s["notes"]), "no note about the name")
    p = planned("named", rules=[{"rule": "name", "file": "Part7", "name": "Wire cover"}])
    need("names:Part7" not in p.questions, "still asked")
    need(not any("Part7" in t for w, t in p.words() if w in ("title", "text", "note", "question")), [t for _, t in p.words() if "Part7" in t])
    need("start:first" in p.questions, "a name rule must not silence the questions of a first plan: %s" % list(p.questions))
    p = planned("named", answers={"names:Part7": said(1, "Wire cover")})
    need(p.questions["names:Part7"]["state"] == "applied" and any("wire cover" in t.lower() for t in p.titles()), p.titles())


@case
def step_file_words():
    parts, meshes = plates(high="Cover_body12", low="SOLID-3")
    p = planned("step", parts, meshes)
    q = p.questions.get("names:SOLID-3")
    need(q and "the CAD gave it" in q["question"], list(p.questions))
    p = planned("step", answers={"names:SOLID-3": said(2)})
    q = p.questions["names:SOLID-3"]
    need(q["state"] == "not applied" and "SolidWorks" not in q["state_note"] and "export it again" in q["state_note"], q["state_note"])


@case
def chapters_in_other_scripts():
    """Chapters named in letters that are not Latin: ids made of the name, the same whatever the order is."""
    names = ["\u5e95\u5ea7", "\u5939\u722a", "\u041e\u0441\u043d\u043e\u0432\u0430"]
    items = [("%s-1" % n, n, "part", box(120 if i == 0 else 30, 40, 10 + i), (0 if i == 0 else 40 * i, 0, 10 * min(i, 1)), {"chapter": n}) for i, n in enumerate(names)]
    items += [("%s_x-1" % n, n + "_x", "part", box(20, 20, 5 + i), (5 + 40 * i, 5, 10 + i + 10 * min(i, 1)), {"chapter": n}) for i, n in enumerate(names)]
    items += [("lid-1", "Geh\u00e4use", "part", box(8, 30, 8), (30, 5, 10), {"chapter": "Geh\u00e4use"})]
    chaps = names + ["Geh\u00e4use"]
    p = planned("scripts", *model_of(items, "stack", chapters=chaps))
    want = {n: n.lower() for n in names}
    ids = {c["title"].split(" (")[0]: c["id"] for c in p.doc["chapters"]}
    need(all(ids.get(n) == want[n] for n in names) and "gehause" in ids.values(), ids)
    need(all(re.match(r"^%s-\d{3}$" % re.escape(s["chapter"]), s["id"]) for s in p.steps), [s["id"] for s in p.steps])
    q = planned("scripts", rules=[{"rule": "chapter order", "order": [names[0], names[2], names[1], chaps[3]]}])
    now = {c["title"].split(" (")[0]: c["id"] for c in q.doc["chapters"]}
    need(now == ids and [c["id"] for c in q.doc["chapters"]] != [c["id"] for c in p.doc["chapters"]], (ids, [c["id"] for c in q.doc["chapters"]]))


@case
def broken_review_file():
    """rules.json or answers.json that cannot be read: nothing is written, exit 2, the line is named and shown."""
    work = work_of("broken", *plates())
    code, out = child(ARGS.planner, work)
    need(code == 0, out)
    there = lambda: {n: open(os.path.join(work, n), "rb").read() for n in ("steps.json", "plan_report.json", os.path.join("review", "questions.json"))}
    before = there()
    good = '{ "version": 1,\n  "rules": [\n    {"rule": "start", "part": "top_plate"}%s\n    {"rule": "name", "file": "handle", "name": "Knob"}\n  ]\n}\n'
    for name, text, words in (("rules", good % "", ("line 3", "3> ")), ("rules", good % ",", None), ("rules", '{ "version": 1, "rules": {} }', ('"rules": [',)), ("rules", "[]", ('"rules": [',)),
                              ("rules", (good % ",").replace("Knob", "Kn\u00f6pf").encode("latin-1"), ("line 4", "UTF-8")),
                              ("rules", "", ("line 1",)), ("answers", '{ "version": 1,\n "answers": { "start:first": {"option": 1 }\n', ("line 2",)), ("answers", '{"answers": []}', ('"answers": {',))):
        path = os.path.join(work, "review", name + ".json")
        with open(path, "wb") as f:
            f.write(text if isinstance(text, bytes) else text.encode("utf-8"))
        for more in ([], ["--as-it-stands"]):
            code, out = child(ARGS.planner, work, *more)
            if words is None:
                need(code == 0, out)
                before = there()
                continue
            need(code == 2 and "NOTHING WAS WRITTEN" in out and "review/%s.json" % name in out and all(w in out for w in words) and "Traceback" not in out and there() == before, (name, text, more, code, out))
        os.remove(path)


@case
def another_size_in_the_text():
    """A step whose title or text names a screw size it does not have is named: the words of an approved step are older than its screw.
    Not when the text names the right screw as well, nor for the size of another part or of a screw that was there before."""
    for high in ("Standoff_M3_6mm", "Spacer M3-6"):              # a part that is no screw, however its file writes the size
        q = planned("sizes_beside", *plates(high=high), rules=[{"rule": "step", "part": "M3_12mm", "text": "Turn the screws into the M3\u00d76 standoff."}])
        need("ANOTHER SIZE" not in q.out, q.out[-1500:])
    parts, meshes = plates(high="Standoff M3 x 6")
    p = planned("sizes", parts, meshes)
    k = p.at("M3_12mm-1")
    need("M3\u00d712" in p.steps[k]["text"] and "ANOTHER SIZE" not in p.out, "the planner doubts its own words: %s" % p.steps[k]["text"])
    last = next(s for s in reversed(p.steps) if s is not p.steps[k])

    def with_words(title, text, status="approved", later=None):
        p.steps[k].update(title=title, text=text, status=status, edited=["title", "text"])
        last.update(text=later or "Look at it.", edited=["text"])
        jsave(os.path.join(p.work, "steps.json"), p.doc)
        q = planned("sizes")
        need(q.steps[q.at("M3_12mm-1")]["text"] == text, "the words were changed")
        need(all(new_manual.YOURS.search(x) for x in q.out.splitlines() if "ANOTHER SIZE" in x), "new_manual.py does not pass it on")
        return re.findall(r"ANOTHER SIZE IN THE TEXT: step \d+ \(.*?\): (.*)", q.out)
    old = "4 \u00d7 M3\u00d78 screws through the plate."
    got = with_words("Fasten the plate", old)
    need(got == ["its text says M3\u00d78, but its screws are M3\u00d712. Its words stay as you approved them: correct them, or set the step back to proposed and plan again"], got)
    got = with_words("Fasten the plate with M3x8 screws", old.replace("\u00d78", " x 8"), "proposed")
    need(len(got) == 2 and got[0].startswith("its title says M3x8, but") and got[1].endswith("Correct the words in the review page, or in the rule they come from"), got)
    for text in ("4 \u00d7 M3\u00d712 screws. M3\u00d78 screws work as well.", "M3\u00d712 up to 16.", "Four M3 screws.", "An M4\u00d78 screw is too thick.", "Turn them into the standoff M3 \u00d7 6."):
        need(with_words("Fasten the plate", text, later="The M3\u00d78 screws stay loose.") == [], text)
    steps = [{"parts": [{"units": ["lid", "long"]}]}, {"text": "Take the M3\u00d725 screw out.", "parts": [{"units": ["lid", "long"]}, {"units": ["long"], "out": True}]}]
    got = ps.other_sizes(steps, {}, {"lid": {"file": "lid", "kind": "part"}, "long": {"file": "M3_20mm", "kind": "fastener"}})
    need([x[2] for x in got] == ["its text says M3\u00d725, but its screws are M3\u00d720"], "a screw that is moved and then taken out: %s" % got)
    # screws that are put in for a while, beside others of the same thread: they are in the step that puts them in and in the one that takes them out
    parts, meshes = plates()
    more, solids = model_of([("M3_20mm-%d" % (i + 1), "M3_20mm", "fastener", screw(20), (20, y, 17), {}) for i, y in enumerate((3, 27))], "two_plates")
    for i, u in enumerate(more["units"]):
        u.update(mesh=len(meshes) + i, treeOrder=20 + i)
    parts["units"] += more["units"]
    rules = [{"rule": "action", "title": "Try it", "text": "Take the two M3\u00d725 screws out.", "after": "handle"}, {"rule": "before", "first": "top_plate", "then": "handle"}]
    for goes_in, comes_out, words in (("Fasten the plate", "Try it", "Two M3\u00d720 screws hold it while you turn in the four short ones."), ("Fit the top plate", "Fasten the plate", "Take the two M3\u00d720 screws out, then turn in the four short ones.")):
        q = planned("sizes_for_a_while", parts, meshes + solids, rules=rules + [{"rule": "step", "part": "M3_12mm", "title": "Fasten the plate", "text": words},
                    {"rule": "temporary", "units": ["M3_20mm"], "on": "top_plate-1", "from": [0, 0, 1], "in": goes_in, "out": comes_out}])
        odd = re.findall(r"ANOTHER SIZE IN THE TEXT: step \d+ \((.*?)\): (.*?)\.", q.out)           # the step that only takes them out is named when its text is older
        need("RULE NOT APPLIED" not in q.out and odd == [("Try it", "its text says M3\u00d725, but its screws are M3\u00d720")] * (comes_out == "Try it"), q.out[-1500:])


@case
def screws_before_their_plate_are_one_line():
    """A step moved by hand above the plate its screws go through: the check of the order as it stands says so once for the
    four equal screws, not once per screw."""
    p = planned("screws_first", *plates())
    i, j = p.at("M3_12mm-1"), p.at("top_plate-1")
    need(j < i and len(p.units(p.steps[i])) == 4, "the plan puts the plate on before its four screws: %s" % p.titles())
    s = p.steps.pop(i)
    s["pinned"] = True
    p.steps.insert(j, s)
    jsave(os.path.join(p.work, "steps.json"), p.doc)
    code, out = child(ARGS.planner, p.work, "--as-it-stands")
    need(code == 0, out[-400:])
    q = Plan(p.work, out)
    said = [f for f in q.steps[q.at("M3_12mm-1")]["flags"] if "fastened before" in f]
    need(len(said) == 1 and re.match(r"^CHECK stack: the 4 .+ are fastened before the .+ is there$", said[0]), "one line for the four screws: %s" % said)
    need(said[0] == "CHECK stack: the 4 M3\u00d712 screws are fastened before the top plate is there", "it names the screws and the plate: %s" % said)


@case
def parts_that_are_taken_out_again():
    """A "temporary" rule: four short screws sit in the base until the top plate comes. The plan is the one without them, with
    an entry where they go in and one marked "out" where they leave; planning again, a check as it stands and an approved
    step keep them; a rule that cannot be followed leaves them out and says so."""
    parts, meshes = plates()
    items = lot("M3_6mm", "fastener", screw(6), 12)
    more, more_meshes = model_of(items, "two_plates")
    for k, u in enumerate(more["units"]):
        u.update(mesh=len(meshes) + k, treeOrder=len(parts["units"]) + k)
    both = dict(parts, units=parts["units"] + more["units"])
    action = {"rule": "action", "after": "base-1", "title": "Take the short screws out", "text": "Take the four short screws out of the base."}
    rule = {"rule": "temporary", "units": "M3_6mm", "on": "base-1", "out": "Take the short screws out", "from": [0, 0, 1]}
    plain = planned("temporary_plain", parts, meshes, rules=[action])
    p = planned("temporary", both, meshes + more_meshes, rules=[action, rule])
    short = ["M3_6mm-%d" % k for k in range(1, 5)]
    bare = lambda steps: [(s["title"], [e for e in ([u for u in x["units"] if u not in short] for x in s["parts"] if not x.get("out")) if e]) for s in steps]
    need(bare(p.steps) == bare(plain.steps), "apart from them the plan is the one without them: %s" % p.titles())
    a, b = p.at("base-1"), p.titles().index("Take the short screws out")
    come, go = p.steps[a]["parts"][-1], p.steps[b]["parts"][-1]
    need(a < b and come["units"] == short and not come.get("out") and come["spin"] is True and come["motion"] == "slide", "they go in with the base: %s" % p.steps[a]["parts"])
    need(come["from"][:2] == [0, 0] and abs(come["from"][2] - 21.01) < 0.02, "from above, their length and 12 mm away: %s" % come["from"])
    need(go == dict(come, out=True), "they leave the way they came: %s" % go)
    need(sum(1 for s in p.steps for x in s["parts"] if set(short) & set(x["units"])) == 2, "no other entry lists them")
    need(p.doc["names"].get("M3_6mm") == {"name": "M3\u00d76", "kind": "screw"}, "the parts list calls them by their size: %s" % p.doc["names"].get("M3_6mm"))
    state = [(r["state"], r["note"]) for r in p.report["rules"] if r["rule"]["rule"] == "temporary"]
    need(len(state) == 1 and state[0][0] == "applied" and "step %d" % (a + 1) in state[0][1] and "step %d" % (b + 1) in state[0][1], "the report says where: %s" % state)
    need(not p.flags("BLOCKED") and not p.flags("CANNOT REACH"), "they are no obstacle: %s" % (p.flags("BLOCKED") + p.flags("CANNOT REACH")))
    # planning again writes the same file
    path = os.path.join(p.work, "steps.json")
    was = open(path, "rb").read()
    code, out = child(ARGS.planner, p.work)
    need(code == 0 and open(path, "rb").read() == was, "planned again, the steps file is the same: %s" % out[-300:])
    # measured as it stands: they stay, and nothing is said about them
    code, out = child(ARGS.planner, p.work, "--as-it-stands")
    need(code == 0 and "no serious doubt" in out and open(path, "rb").read() == was, "as it stands: %s" % out[-300:])
    # an approved step keeps them, once
    p.steps[a]["status"] = "approved"
    jsave(path, p.doc)
    code, out = child(ARGS.planner, p.work)
    q = Plan(p.work, out)
    need(code == 0 and q.steps[a].get("status") == "approved" and q.steps[a]["parts"] == p.steps[a]["parts"] and q.steps[b]["parts"] == p.steps[b]["parts"],
         "the approved step has them once: %s" % q.steps[a]["parts"])
    sound(q)
    # a rule that names no step: they are left out, and the planner says so
    work = work_of("temporary", rules=[action, dict(rule, out="No such step")])
    code, out = child(ARGS.planner, work, "--fresh")
    q = Plan(work, out)
    need(code == 0 and "RULE NOT APPLIED" in out and "No such step" in out, "it says that the rule was not followed: %s" % out[-400:])
    need(not any(set(short) & set(q.units(s)) for s in q.steps) and [r["state"] for r in q.report["rules"] if r["rule"]["rule"] == "temporary"] == ["not applied"],
         "then no step lists them")
    # a rule with a mistake in it is reported, not guessed at
    work = work_of("temporary", rules=[action, dict(rule, on="no_such_part")])
    code, out = child(ARGS.planner, work, "--fresh")
    need(code == 0 and "RULE NOT APPLIED" in out and "the part they sit on" in out, "a wrong \"on\" is reported: %s" % out[-400:])


@case
def many_parts_without_names():
    items = [("Body%d-1" % i, "Body%d" % i, "part", box(30 + i, 20, 5), (0, 0, 5.0 * i), {}) for i in range(1, 13)]
    p = planned("bodies", *model_of(items, "bodies"))
    need([q for q in p.questions if q.startswith("names:")] == ["names:*"], [q for q in p.questions if q.startswith("names:")])
    p = planned("bodies", answers={"names:*": said(1, "Body1: base plate\nBody2 = rib")})
    need(p.questions["names:*"]["state"] == "applied", p.questions["names:*"]["state_note"])
    need(p.doc["names"]["Body1"]["name"].lower() == "base plate" and p.doc["names"]["Body2"]["name"].lower() == "rib", p.doc["names"])
    need("10 parts still" in p.questions["names:*"]["question"], p.questions["names:*"]["question"])


# ====================================================================== cases: the questions of a first plan
@case
def first_plan_start():
    parts, meshes = plates()
    p = planned("start", parts, meshes)
    need("start:first" in p.questions and "chapters:order" not in p.questions, list(p.questions))
    before = p.titles()
    p = planned("start", answers={"start:first": said(1, "I begin with the top plate")})
    need(p.questions["start:first"]["state"] == "applied" and p.titles()[0] == "Start with the top plate", (p.titles(), p.questions["start:first"]["state_note"]))
    p = planned("start", answers={"start:first": said(1, "the flywheel")})
    q = p.questions["start:first"]
    need(q["state"] == "not applied" and "no part of the model" in q["state_note"] and p.titles() == before, q["state_note"])
    p = planned("start", rules=[{"rule": "start", "part": "top_plate"}])
    need(p.titles()[0] == "Start with the top plate" and not any(q.startswith(GENERAL) for q in p.questions), (p.titles(), list(p.questions)))


@case
def first_plan_chapters():
    parts, meshes = machine(cover=False)
    p = planned("order", parts, meshes)
    asked = p.questions["chapters:order"]
    need("start:first" not in p.questions and "one name alone" in asked["options"][1], (list(p.questions), asked["options"]))
    need("mate" not in asked["why"] or "no mates" in asked["why"], asked["why"])
    own = [c["title"] for c in p.doc["chapters"]]
    p = planned("order", answers={"chapters:order": said(1, "start with the right tower")})
    q = p.questions["chapters:order"]
    need(q["state"] == "applied" and "ight tower" in p.doc["chapters"][0]["title"], (q["state_note"], [c["title"] for c in p.doc["chapters"]]))
    p = planned("order", answers={"chapters:order": said(1, "the other way round")})
    q = p.questions["chapters:order"]
    need(q["state"] == "applied" and own[0] == "Base" and p.doc["chapters"][-1]["title"].startswith("Base"), (q["state_note"], own, [c["title"] for c in p.doc["chapters"]]))
    p = planned("order", answers={"chapters:order": said(1, "Base last")})
    need(p.questions["chapters:order"]["state"] == "not applied", p.questions["chapters:order"])


@case
def first_plan_motors():
    parts, meshes = machine(cover=False)
    p = planned("motors", parts, meshes)
    q = p.questions.get("motors:prepare")
    need(q and q["question"].startswith("2 motors carry"), q or list(p.questions))
    need("calibrate:between" not in p.questions, "asked twice about calibrating")
    need([s["title"] for s in p.steps] and not any("alibrat" in t for t in p.titles()), p.titles())
    p = planned("motors", answers={"motors:prepare": said(1)})
    need(p.questions["motors:prepare"]["state"] == "applied", p.questions["motors:prepare"]["state_note"])
    need(sum(1 for c in p.doc["chapters"] if c["title"].startswith("Prepare the")) == 2, [c["title"] for c in p.doc["chapters"]])
    need(sum(1 for t in p.titles() if t.startswith("Mount the NEMA")) == 2 and not any("alibrat" in t for t in p.titles()), p.titles())
    p = planned("motors", answers={"motors:prepare": said(2)})
    need(p.questions["motors:prepare"]["state"] == "applied", p.questions["motors:prepare"]["state_note"])
    i = p.titles().index("Calibrate the motors")
    need(p.at("driver_pcb-2") < i < p.at("base_plate-1") and len(p.steps[i]["show"]) == 2 and not p.steps[i]["parts"], p.titles())


@case
def first_plan_covers():
    parts, meshes = machine()
    p = planned("covers", parts, meshes)
    if p.at("wire_sleeve-1") > p.at("driver_pcb-1"):
        raise Failed("the model no longer shows a cover that goes on early: %s" % p.titles())
    need("covers:last" in p.questions, list(p.questions))
    p = planned("covers", answers={"covers:last": said(1)})
    need(p.questions["covers:last"]["state"] == "applied" and p.at("wire_sleeve-1") > p.at("driver_pcb-1"), (p.questions["covers:last"]["state_note"], p.titles()))


@case
def first_plan_calibrate():
    items = [("base-1", "base", "part", box(40, 30, 12), (0, 0, 0), {}), ("driver_pcb-1", "driver_pcb", "pcb", box(30, 20, 1.6), (5, 5, 12), {}),
             ("lid-1", "lid", "part", box(40, 30, 5) - box(32, 22, 4, (4, 4, -1)), (0, 0, 12), {})]
    p = planned("calibrate", *model_of(items, "box"))
    need("calibrate:between" in p.questions, list(p.questions))
    p = planned("calibrate", answers={"calibrate:between": said(1, "Flash the firmware after the driver PCB")})
    q = p.questions["calibrate:between"]
    need(q["state"] == "applied" and p.titles().index("Flash the firmware after the driver PCB") == p.at("driver_pcb-1") + 1, (q["state_note"], p.titles()))
    p = planned("calibrate", answers={"calibrate:between": said(1, "Flash the firmware")})
    q = p.questions["calibrate:between"]
    need(q["state"] == "not applied" and "after which part" in q["state_note"] and len(p.steps) == 3, q["state_note"])
    need("cannot be named here: for that write an action rule with \"after\": \"<its CAD file name>\"" in q["state_note"], q["state_note"])


@case
def an_answer_that_names_a_screw():
    """A screw is no answer to "after which part": the note says so and writes down the rule that does it, and that rule works."""
    parts, meshes = plates(high="driver_pcb", screws="ISO 7380 M3x12")
    parts["units"][1]["kind"] = "pcb"
    p = planned("names_a_screw", parts, meshes)
    need("calibrate:between" in p.questions, list(p.questions))
    for words in ("Test the board after the M3\u00d712 screws", "Test the board after the ISO 7380 M3x12 screws"):
        note = planned("names_a_screw", answers={"calibrate:between": said(1, words)}).questions["calibrate:between"]["state_note"]
        need("A screw, nut, washer or insert cannot be named here: for that write an action rule with \"after\": \"ISO 7380 M3x12\"" in note, note)
    p = planned("names_a_screw", rules=[{"rule": "action", "title": "Test the board", "text": "It beeps.", "after": "ISO 7380 M3x12"}])
    need(p.titles().index("Test the board") == p.at("ISO 7380 M3x12-1") + 1, p.titles())
    note = planned("names_a_screw", answers={"start:first": said(1, "the M3\u00d712 screws")}).questions["start:first"]["state_note"]
    need("cannot be named here" in note and "action" not in note, note)


@case
def first_plan_only_once():
    parts, meshes = machine()
    p = planned("once", parts, meshes, rules=[{"rule": "before", "first": "tower_1-1", "then": "tower_2-1"}])
    need(not any(q.startswith(GENERAL) for q in p.questions), [q for q in p.questions if q.startswith(GENERAL)])
    p = planned("once", rules=[{"rule": "screw heads", "head": "button head"}, {"rule": "name", "file": "spacer", "name": "Board spacer"}])
    need(any(q.startswith(GENERAL) for q in p.questions), "names and screw heads say nothing about the order: the questions are still open")
    p = planned("once", rules=[{"rule": "overlap meant", "part": "tower_1-1", "why": "test"}])
    need(any(q.startswith(GENERAL) for q in p.questions), "a settled doubt says nothing about the order: the questions are still open")


@case
def rules_that_are_not_the_owners_word():
    """"by" in a rule, or once for the file: its notes carry that source and are not confirmed; the owner's stay as they were."""
    parts, meshes = machine()
    rules = [{"rule": "step", "part": "tower_1-1", "note": "from the guide", "by": "assembly guide, step 4"}, {"rule": "step", "part": "driver_pcb-1", "note": "from the owner"},
             {"rule": "action", "title": "Measure it", "text": "With a ruler.", "after": "tower_1-1", "warning": "careful", "why": "it was off once", "by": "a measurement"}]
    note = lambda p, text: next(((n["source"], n["confirmed"]) for s in p.steps for n in s["notes"] if n["text"] == text), None)
    p = planned("by", parts, meshes, rules=rules)
    got = [note(p, x) for x in ("from the guide", "from the owner", "careful")]
    need(got == [("assembly guide, step 4", False), ("owner", True), ("a measurement", False)], got)
    need(any(s["why"] == "the rule of a measurement: it was off once" for s in p.steps), [s["why"] for s in p.steps])
    # the owner confirms the note of the guide in the page: a new plan keeps that, and does not write the note twice
    path = os.path.join(SCRATCH, "by", "steps.json")
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    for s in doc["steps"]:
        for n in s["notes"]:
            n["confirmed"] = n["confirmed"] or n["text"] == "from the guide"
    with open(path, "w", encoding="utf-8") as f:
        json.dump(doc, f)
    p = planned("by", rules=rules)
    need(note(p, "from the guide") == ("assembly guide, step 4", True) and note(p, "careful") == ("a measurement", False), [n for s in p.steps for n in s["notes"]])
    need(sum(n["text"] == "from the guide" for s in p.steps for n in s["notes"]) == 1, "the note stands twice")


# ====================================================================== cases: match_names.py
def bracket(hand=1.0):
    """A bracket that differs from its mirror image."""
    b = box(40, 8, 30) + box(40, 25, 6) + box(6, 25, 18) - m3.Manifold.cylinder(40, 3, 3, 40).translate((28, 16, -5))
    return b if hand > 0 else b.mirror((1, 0, 0))


def write_stl(path, man, turn=(0, 0, 0), ascii_=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    me = man.rotate(turn).to_mesh()
    v = np.asarray(me.vert_properties)[:, :3][np.asarray(me.tri_verts)]
    if ascii_:
        with open(path, "w", encoding="ascii") as f:
            f.write("solid made by a test\n")
            for t in v:
                f.write(" facet normal 0 0 0\n  outer loop\n%s  endloop\n endfacet\n" % "".join("   vertex %.7g %.7g %.7g\n" % tuple(x) for x in t))
            f.write("endsolid\n")
        return
    rec = np.zeros(len(v), np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]))
    rec["v"] = v
    with open(path, "wb") as f:
        f.write(b"\0" * 80 + struct.pack("<I", len(v)) + rec.tobytes())


def matched(name, *more):
    """-> (exit code, {heading: [lines]}, everything printed)"""
    code, out = child(os.path.join(TOOLS, "match_names.py"), os.path.join(SCRATCH, name), os.path.join(SCRATCH, name, "print"), *more)
    parts, head = defaultdict(list), ""
    for line in out.splitlines():
        m = re.match(r"([A-Z][A-Z ]+[A-Z]) \(\d+\)", line)
        if m:
            head = m.group(1)
        elif line.startswith("  ") and head:
            parts[head].append(line.strip())
        else:
            head = ""
    return code, parts, out


@case
def match_mirror_and_turned():
    items = [("left-1", "Part3", "part", bracket(), (0, 0, 0), {}), ("wheel-1", "Part4", "part", ring(30, 8, 6) - box(4, 20, 20, (-2, 10, -5)), (100, 0, 0), {})]
    work_of("mirror", *model_of(items, "pair"))
    d = os.path.join(SCRATCH, "mirror", "print")
    write_stl(os.path.join(d, "bracket_left.stl"), bracket(), (90, 0, 37))
    write_stl(os.path.join(d, "bracket_right.stl"), bracket(-1), (0, 90, 11))
    write_stl(os.path.join(d, "slotted_wheel.STL"), ring(30, 8, 6) - box(4, 20, 20, (-2, 10, -5)), (0, 45, 71), ascii_=True)
    code, got, out = matched("mirror")
    need(code == 0 and len(got["SURE"]) == 2, out)
    need(any(x.startswith("Part3") and "bracket_left.stl" in x for x in got["SURE"]) and any("Slotted wheel" in x for x in got["SURE"]), got["SURE"])
    need(len(got["MIRROR IMAGES"]) == 1 and "bracket_right.stl" in got["MIRROR IMAGES"][0], got["MIRROR IMAGES"])


@case
def match_revisions_and_twins():
    """A wider hole is another revision; one file that is two parts, and two files that are one part, are said and not guessed."""
    plate = drill(box(50, 30, 6), [(10, 10)], 2.0)
    disc = ring(24, 6, 5) - box(3, 30, 30, (6, -5, -5))
    items = [("a-1", "Part1", "part", plate, (0, 0, 0), {}), ("b-1", "Part2", "part", bracket(), (100, 0, 0), {}), ("c-1", "Part5", "part", bracket(), (200, 0, 0), {}),
             ("d-1", "Part6", "part", disc, (300, 0, 0), {}), ("e-1", "Part8", "part", box(11, 7, 90), (400, 0, 0), {})]
    work_of("twins", *model_of(items, "twins"))
    d = os.path.join(SCRATCH, "twins", "print")
    write_stl(os.path.join(d, "plate_v2.stl"), drill(box(50, 30, 6), [(10, 10)], 2.4))
    write_stl(os.path.join(d, "bracket.stl"), bracket(), (10, 20, 30))
    write_stl(os.path.join(d, "old", "disc_rev1.stl"), disc)
    write_stl(os.path.join(d, "washer_slotted.stl"), disc, (90, 0, 0))
    write_stl(os.path.join(d, "handle.stl"), box(100, 12, 12))
    code, got, out = matched("twins")
    need(code == 0 and not got["SURE"], out)
    need(len(got["NEAR MISSES"]) == 1 and "plate_v2.stl" in got["NEAR MISSES"][0], out)
    need(len(got["NOT DECIDED"]) == 2 and any("bracket.stl is 2 different parts" in x for x in got["NOT DECIDED"]) and any("Part6 is the same shape as 2 files" in x for x in got["NOT DECIDED"]), out)
    need(any("handle.stl" in x for x in got["PRINT FILES WITH NO PART IN THE MODEL"]) and any(x.startswith("Part8") for x in got["PARTS THAT LOOK PRINTED AND HAVE NO FILE"]), out)


@case
def match_writes_rules():
    """--write: what is in the file stays, letter by letter; a named part is left alone; two caps of one CAD file go to the
    tubes they sit on; a STEP file counts like an STL file."""
    tube = lambda n: box(30, 30, 20) - box(24, 24, 30, (3, 3, 3)) + box(n, 5, 5, (30, 0, 0))
    cap = box(30, 30, 3) - m3.Manifold.cylinder(9, 4, 4, 40).translate((9, 9, -3))
    items = [("tube_A3-1", "tube_A3", "part", tube(4), (0, 0, 0), {}), ("tube_A1-1", "tube_A1", "part", tube(9), (100, 0, 0), {}),
             ("cap2-1", "cap2", "part", cap, (0, 0, 20), {}), ("cap2-2", "cap2", "part", cap, (100, 0, 20), {}),
             ("x-1", "Part9", "part", bracket(), (200, 0, 0), {}), ("y-1", "Part10", "part", box(60, 21, 9), (300, 0, 0), {})]
    work = work_of("write", *model_of(items, "write"))
    d = os.path.join(work, "print")
    write_stl(os.path.join(d, "covers", "cap_A3.stl"), cap, (180, 0, 0))
    write_stl(os.path.join(d, "covers", "cap_A2 (1).stl"), cap)      # loaded twice by a browser
    write_stl(os.path.join(d, "corner_bracket.stl"), bracket(), (0, 0, 45))
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.Message import Message
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
    Message.DefaultMessenger_s().ChangePrinters().Clear()   # or it reports every file on the screen
    w = STEPControl_Writer()
    w.Transfer(BRepPrimAPI_MakeBox(9.0, 60.0, 21.0).Shape(), STEPControl_AsIs)
    w.Write(os.path.join(d, "slide_bar.STEP"))
    path = os.path.join(work, "review", "rules.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    old = '{ "version": 1,\r\n  "about": "a [list] of \\"rules\\"",\r\n  "rules": [\r\n    {"rule": "name", "file": "Part9", "name": "My bracket",   "why": "I say so"},\r\n    {"rule": "tools", "show": false}\r\n  ],\r\n  "more": [1, 2]\r\n}\r\n'
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(old)
    code, got, out = matched("write")
    with open(path, encoding="utf-8", newline="") as f:
        need(code == 0 and f.read() == old, "written without --write: " + out)
    code, got, out = matched("write", "--write")
    with open(path, encoding="utf-8", newline="") as f:
        new = f.read()
    cut_at = old.index("\r\n  ],")
    need(code == 0 and new.startswith(old[:cut_at] + ",\r\n    {") and new.endswith(old[cut_at:]) and "\n" not in new.replace("\r\n", ""), out + new)
    rules = json.loads(new)["rules"]
    names = {r.get("unit") or r.get("file"): r["name"] for r in rules if r["rule"] == "name"}
    need(names == {"Part9": "My bracket", "cap2-1": "Cap A3", "cap2-2": "Cap A2", "Part10": "Slide bar"}, names)
    need(all(r.get("why") for r in rules[2:]) and any("covers/cap_A3.stl" in r["why"] for r in rules[2:]), rules)
    code, got, out = matched("write", "--write")
    with open(path, encoding="utf-8", newline="") as f:
        need(code == 0 and f.read() == new, "a second run writes again: " + out)
    code, out = child(ARGS.planner, work)
    need(code == 0 and not [x for x in out.splitlines() if "RULE NOT APPLIED" in x and '"name"' in x], out)


@case
def match_refuses():
    work_of("refuse", *plates())
    code, _, out = matched("refuse")
    need(code == 2 and "is not a folder" in out and "Traceback" not in out, out)
    d = os.path.join(SCRATCH, "refuse", "print")
    write_stl(os.path.join(d, "a.stl"), box(3, 4, 5))
    with open(os.path.join(d, "broken.stl"), "wb") as f:
        f.write(b"nothing")
    code, _, out = matched("refuse")
    need(code == 0 and "broken.stl" in out, out)
    os.makedirs(os.path.join(SCRATCH, "refuse", "review"), exist_ok=True)
    with open(os.path.join(SCRATCH, "refuse", "review", "rules.json"), "w") as f:
        f.write("{ not json")
    code, _, out = matched("refuse", "--write")
    need(code == 2 and "repair it first" in out, out)


# ====================================================================== main
def main(name="other", about="Tests of the planner on many small models, and of match_names.py."):
    global ARGS, SCRATCH, DATA
    ARGS = options(about)
    names = [n for n in CASES if not ARGS.prefix or any(n.startswith(x) for x in ARGS.prefix)]
    if ARGS.list:
        print("\n".join(names))
        return 0
    SCRATCH = helpers.scratch(ARGS, name)
    data = []
    lock = threading.Lock()

    def read_once():
        with lock:
            if not data:
                work = ARGS.data or helpers.example(os.path.join(SCRATCH, "example"))
                own = os.path.join(work, "model", "as-extracted")
                data.append(read_model(own if os.path.isdir(own) else os.path.join(work, "model")))
            return data[0]
    DATA = read_once
    t0, count = time.time(), Counter()

    def one(n):
        t = time.time()
        try:
            CASES[n]()
            res = "ok"
        except Skip as e:
            res = "skipped: %s" % e
        except Failed as e:
            res = "FAILED: %s" % e
        except Exception as e:                              # a case that breaks is a case that failed
            res = "FAILED: %s: %s" % (type(e).__name__, e)
        count[res.split(":")[0]] += 1
        print("%-30s %5.0f s  %s" % (n, time.time() - t, res[:1500]), flush=True)
    with ThreadPoolExecutor(max(1, ARGS.jobs)) as pool:
        list(pool.map(one, names))
    print("%d cases: %d ok, %d failed, %d skipped, %.0f s" % (len(names), count["ok"], count["FAILED"], count["skipped"], time.time() - t0))
    return 1 if count["FAILED"] or not names else 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
