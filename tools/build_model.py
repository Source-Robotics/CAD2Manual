"""Build the web model of an assembly from its extraction.

Reads  <work>/extract/assembly.step, tree.json, features.json, summary.json   written by sw_extract.py (SolidWorks),
                                                step_extract.py (one STEP file) or sub_extract.py (one sub-assembly)
       <work>/intake.json       if new_manual.py made it: what was said there ("base", "up", "one", "apart")
Writes <work>/model/model.glb   one node per UNIT, flat under one root, named by component path
       <work>/model/parts.json  the catalogue the planner and the player work from

A UNIT is the smallest thing the manual moves: a part, or a whole imported assembly (a PCB that came
in as a STEP file with a hundred resistors is one unit, not a hundred). Assemblies the designer built
(a motor unit, a gearbox) are GROUPS: they are listed in parts.json and their members stay separate units.
Which is which: a SolidWorks assembly file named "<x>.STEP.SLDASM" is one unit; for a STEP file step_extract.py
decides ("one_unit" in tree.json). --one and --apart overrule both.

Geometry comes from the STEP file, identity from the extraction: every STEP occurrence is matched to its
component by its number in the file ("step" in tree.json) or, for a SolidWorks extraction, by file name and
position, so nodes carry the names the designer knows.

CHAPTERS are the folders of the designer's feature tree. Without folders (a STEP file never has any): one chapter
per sub-assembly at the top, and one for the loose parts, named after the assembly. When all that is loose is
screws, nuts and washers, each goes to the chapter of the nearest part. A second copy of a sub-assembly gets a
chapter of its own ("Finger", "Finger 2").

THE FIXED PART is the one the CAD holds in place; --base names another. When the CAD holds several, the largest
counts. With none, the planner starts from the largest part.

UP is, in this order: --up; the axis of the widest round mate of the fixed part (a turntable: the bearing of its plate)
when it is a large one and the rest of the assembly stands along it; the habit of the CAD program (Y in SolidWorks,
Z in most others).

Coordinates: meshes and node matrices are in CAD millimetres and CAD axes; the single root node turns
them into glTF metres with Y up. parts.json is in CAD millimetres throughout.

usage: python build_model.py <work_dir> [--lin 0.1] [--ang 0.5] [--up x,y,z] [--base <part>] [--one <assembly>] [--apart <assembly>]
  --base   the part everything is built on: its id ("frame-1") or its file name
  --one    this assembly moves as one piece (may be given several times); --apart: its parts are put together in the manual
  --up     the direction that points up, in CAD axes: 0,0,1
exit code 0: done. 2: nothing was written; the message says what to do.
"""
import argparse
import json
import os
import re
import struct
import sys
import time
from collections import Counter, defaultdict

import numpy as np
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.RWMesh import RWMesh_FaceIterator
from OCP.TopLoc import TopLoc_Location
from OCP.XCAFDoc import XCAFDoc_ShapeTool

import cad_common as cc
from cad_common import classify

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")
ap = argparse.ArgumentParser()
ap.add_argument("work")
ap.add_argument("--lin", type=float, default=0.1, help="tessellation chord error, mm")
ap.add_argument("--ang", type=float, default=0.5, help="tessellation angle, rad")
ap.add_argument("--up", default=None, help="CAD up direction as x,y,z; found from the fixed part or the CAD program if omitted")
ap.add_argument("--base", default=None, help="the part everything is built on (id or file name)")
ap.add_argument("--one", action="append", default=[], help="an assembly that moves as one piece")
ap.add_argument("--apart", action="append", default=[], help="an assembly whose parts are put together in the manual")
args = ap.parse_args()
EX = os.path.join(args.work, "extract")
OUT = os.path.join(args.work, "model")
T0 = time.perf_counter()


def stop(msg):
    print("\nbuild_model: %s" % msg, file=sys.stderr, flush=True)
    sys.exit(2)


def load(name):
    with open(os.path.join(EX, name), encoding="utf-8") as f:
        return json.load(f)


def say(msg):
    print("%6.1fs  %s" % (time.perf_counter() - T0, msg), flush=True)


# ------------------------------------------------------------------ the components
for needed in ("tree.json", "features.json", "summary.json", "assembly.step"):
    if not os.path.isfile(os.path.join(EX, needed)):
        stop("%s is missing in %s: run the extraction again (new_manual.py, or sw_extract.py with --step)" % (needed, EX))
tree = load("tree.json")
features = load("features.json")
summary = load("summary.json")
said = {}
if os.path.isfile(os.path.join(args.work, "intake.json")):
    with open(os.path.join(args.work, "intake.json"), encoding="utf-8") as f:
        said = json.load(f).get("said", {})
said = {"base": args.base or said.get("base"), "up": args.up or said.get("up"),
        "one": args.one + [n for n in said.get("one", []) if n not in args.apart],
        "apart": args.apart + [n for n in said.get("apart", []) if n not in args.one]}
if said["up"]:
    try:
        said["up"] = [float(v) for v in said["up"].split(",")] if isinstance(said["up"], str) else [float(v) for v in said["up"]]
    except ValueError:
        said["up"] = []
    if len(said["up"]) != 3 or np.linalg.norm(said["up"]) < 1e-9:
        stop("--up wants a direction as three numbers, for example --up 0,0,1")
STEP_ROUTE = any("step" in c for c in tree)          # the extraction knows which STEP occurrence each component is
IMPORTED = cc.IMPORTED


def file_base(path):
    return os.path.splitext(os.path.basename(path))[0]


def sw_world(x):
    """SolidWorks MathTransform.ArrayData (row-vector rotation, metres) -> 4x4 column-vector matrix, mm."""
    m = np.eye(4)
    m[:3, :3] = np.array(x[:9], dtype=float).reshape(3, 3).T
    m[:3, 3] = np.array(x[9:12], dtype=float) * 1000.0
    return m


comps = {}
for c in tree:
    c["base"] = c.get("file") or file_base(c["path"])
    c["is_asm"] = c["assembly"] if "assembly" in c else c["path"].lower().endswith(".sldasm")
    c["W"] = sw_world(c["xform"])
    comps[c["name"]] = c

for flag, one in (("one", True), ("apart", False)):
    for name in said[flag]:
        hit, why = cc.find_component(name, comps, "assembly", lambda c: c["is_asm"])
        if not hit:
            stop("--%s: %s" % (flag, why))
        for i in hit:
            comps[i]["one_unit"] = one

# which components are units, which are groups
for c in tree:
    parent = comps.get(c["parent"])
    inside_unit = parent is not None and (parent["role"] in ("unit", "inside"))
    if inside_unit:
        c["role"] = "inside"            # part of an imported assembly that moves as one
    elif c["is_asm"] and not c.get("one_unit", IMPORTED.search(c["base"])):
        c["role"] = "group"             # an assembly the designer built
    else:
        c["role"] = "unit"
    c["unit"] = c["name"] if c["role"] == "unit" else (parent["unit"] if inside_unit else None)

# ------------------------------------------------------------------ STEP side
say("reading STEP")
try:
    cc.check_step(os.path.join(EX, "assembly.step"))
    doc = cc.read_step(os.path.join(EX, "assembly.step"))
except cc.StepError as e:
    stop(e)
ST, free = cc.free_shapes(doc)
root = summary.get("step_root")                       # sub_extract.py: only one sub-assembly of this file, seen from its own frame
occ_all = cc.walk_step(doc)[1]                       # every STEP occurrence below the root
if root:
    frame = np.array(root["matrix"], dtype=float).reshape(4, 4)
    at = root.get("occurrence")
    if at is None:
        want = root["file"].lower()
        close = [i for i, o in enumerate(occ_all) if o["is_asm"] and (o["product"].lower() == want or o["product"].lower().startswith(want + "_"))
                 and np.abs(o["W"] - frame).max() < 0.05]
        if not close:
            stop("the sub-assembly %s is not in assembly.step: run sub_extract.py again" % root["component"])
        at = close[0]
    for i, o in enumerate(occ_all):
        o["in"] = i == at or (o["parent"] is not None and occ_all[o["parent"]]["in"])
    inv = np.linalg.inv(frame)
    for o in occ_all:
        o["W"] = inv @ o["W"]
    to_mesh = [occ_all[at]["label"]]
else:
    at, to_mesh = None, free
    for o in occ_all:
        o["in"] = True
say("meshing at %.2f mm / %.2f rad" % (args.lin, args.ang))
for label in to_mesh:
    BRepMesh_IncrementalMesh(XCAFDoc_ShapeTool.GetShape_s(label), args.lin, False, args.ang, True)


DEFAULT_COLOUR = (0.6, 0.6, 0.6, 1.0)


def build_mesh(ref_label, style):
    """Triangles of one part definition in its own coordinates (mm), grouped by face colour."""
    groups = defaultdict(lambda: {"p": [], "n": [], "i": [], "count": 0})
    it = RWMesh_FaceIterator(ref_label, TopLoc_Location(), True, style)
    while it.More():
        if not it.IsEmptyMesh():
            if it.HasFaceColor():
                c = it.FaceColor()
                rgb = c.GetRGB()
                col = (round(rgb.Red(), 4), round(rgb.Green(), 4), round(rgb.Blue(), 4), round(c.Alpha(), 4))
            else:
                col = DEFAULT_COLOUR
            g = groups[col]
            base = g["count"]
            lo, hi = it.NodeLower(), it.NodeUpper()
            has_n = it.HasNormals()
            for k in range(lo, hi + 1):
                p = it.NodeTransformed(k)
                g["p"].append((p.X(), p.Y(), p.Z()))
                if has_n:
                    n = it.NormalTransformed(k)
                    g["n"].append((n.X(), n.Y(), n.Z()))
                else:
                    g["n"].append((0.0, 0.0, 0.0))
            for k in range(it.ElemLower(), it.ElemUpper() + 1):
                tri = it.TriangleOriented(k)
                g["i"].append((tri.Value(1) - lo + base, tri.Value(2) - lo + base, tri.Value(3) - lo + base))
            g["count"] += hi - lo + 1
        it.Next()
    prims = []
    for col, g in groups.items():
        if not g["i"]:
            continue
        P = np.asarray(g["p"], dtype=np.float64)
        N = np.asarray(g["n"], dtype=np.float64)
        I = np.asarray(g["i"], dtype=np.uint32)
        bad = np.linalg.norm(N, axis=1) < 0.5
        if bad.any():
            fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
            acc = np.zeros_like(P)
            for c in range(3):
                np.add.at(acc, I[:, c], fn)
            ln = np.linalg.norm(acc, axis=1, keepdims=True)
            ln[ln == 0] = 1
            N[bad] = (acc / ln)[bad]
        prims.append((P, N, I, col))
    return prims


say("walking the STEP tree")
part_mesh = {}           # (definition entry, style) -> prims
occ, place = [], {}      # the occurrences this model is made of; number in the file -> place in occ
for i, o in enumerate(occ_all):
    if not o["in"] or i == at:
        continue
    o["sw"], o["number"], o["parent"] = None, i, place.get(o["parent"])
    if not o["is_asm"]:
        o["mesh_key"] = (o["def"], o["style"])
        if o["mesh_key"] not in part_mesh:
            part_mesh[o["mesh_key"]] = build_mesh(o["label"], o["node_style"])
    place[i] = len(occ)
    occ.append(o)
say("STEP occurrences: %d (%d parts), part definitions meshed: %d"
    % (len(occ), sum(1 for o in occ if not o["is_asm"]), len(part_mesh)))

# ------------------------------------------------------------------ join STEP occurrences to the components
if STEP_ROUTE:
    # the extraction read this very file: it says which occurrence each component is
    by_number = {c["step"]: c for c in tree}
    for o in occ:
        c = by_number.pop(o["number"], None)
        if c is not None:
            if c["is_asm"] != o["is_asm"] or np.abs(o["W"] - c["W"]).max() > 0.05:
                stop("assembly.step is not the file tree.json was made from (%s is not where it was): run the extraction again" % c["name"])
            o["sw"] = c["name"]
    if by_number:
        stop("assembly.step is not the file tree.json was made from (it has no %s): run the extraction again" % next(iter(by_number.values()))["name"])
# SolidWorks names a STEP product after the file, plus "_<configuration>" when the configuration is not the default.
by_base = defaultdict(list)
for c in tree:
    by_base[c["base"].lower()].append(c)
bases = sorted(by_base, key=len, reverse=True)
taken = set()
for o in ([] if STEP_ROUTE else occ):
    p = o["product"].lower()
    cands = list(by_base.get(p, []))
    if not cands:
        for b in bases:
            if p.startswith(b + "_"):
                cands = by_base[b]
                break
    best, bd = None, 1e9
    for c in cands:
        if c["name"] in taken or c["is_asm"] != o["is_asm"]:
            continue
        d = np.abs(o["W"][:3, 3] - c["W"][:3, 3]).max() + 100.0 * np.abs(o["W"][:3, :3] - c["W"][:3, :3]).max()
        if d < bd:
            best, bd = c, d
    if best is not None and bd < 0.05:
        o["sw"] = best["name"]
        taken.add(best["name"])
unmatched_step = [o for o in occ if o["sw"] is None and not (STEP_ROUTE and o["is_asm"])]      # an outer level that was left out is no loss
say("matched %d of %d STEP occurrences to components" % (len(occ) - len(unmatched_step), len(occ)))

# unit of every STEP occurrence: its own SolidWorks component's unit, else the parent occurrence's
for o in occ:
    c = comps.get(o["sw"])
    if c is not None:
        o["unit"] = c["unit"]
    else:
        par = occ[o["parent"]] if o["parent"] is not None else None
        o["unit"] = par["unit"] if par is not None else None
orphans = [o for o in occ if not o["is_asm"] and o["unit"] is None]

# ------------------------------------------------------------------ chapters from the designer's folders
top = features["<top>"]
folder_of = {}           # top-level component name -> folder name
order_of = {}            # top-level component name -> position in the feature tree
folders = []
cur = None
for i, f in enumerate(top):
    t, n = f["type"], f["name"] or ""
    if t == "FtrFolder":
        cur = None if "___EndTag___" in n else n
        if cur and cur not in folders:
            folders.append(cur)
    elif t == "Reference" and (f.get("component") or n in comps):
        order_of[f.get("component") or n] = i
        if cur:
            folder_of[f.get("component") or n] = cur
    elif t == "ReferencePattern":
        order_of.setdefault(n, i)
        if cur:
            folder_of[n] = cur
    elif "Pattern" in t or "Mirror" in t:
        for s in f.get("sub", []):
            order_of.setdefault(s["name"], i)
            if cur:
                folder_of.setdefault(s["name"], cur)


def norm(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


# a folder whose name starts with another folder's name belongs to it ("Motor screws" -> "Motor")
chapter_of_folder = {}
for f in folders:
    owner = f
    for g in sorted(folders, key=lambda g: len(norm(g))):
        if g != f and norm(f).startswith(norm(g)):
            owner = g
            break
    chapter_of_folder[f] = owner
chapters = [f for f in folders if chapter_of_folder[f] == f]

# ------------------------------------------------------------------ units
say("building unit meshes")
unit_occ = defaultdict(list)     # unit id -> part occurrences inside it
for o in occ:
    if not o["is_asm"] and o["unit"] is not None and (o["visible"] or not STEP_ROUTE):
        unit_occ[o["unit"]].append(o)

units = []
mesh_defs = []                   # list of prims lists
mesh_index = {}


def same_prims(a, b):
    return len(a) == len(b) and all(x[3] == y[3] and x[0].shape == y[0].shape and x[2].shape == y[2].shape and np.array_equal(x[2], y[2])
                                    and np.allclose(x[0], y[0], atol=1e-5) for x, y in zip(a, b))


def add_mesh(prims, name):
    """A new mesh; for a STEP file, where one part is often written once per use, the same shape under the same name is one mesh."""
    if STEP_ROUTE:
        for m, n in enumerate(mesh_names):
            if n == name and same_prims(mesh_defs[m], prims):
                return m
    mesh_defs.append(prims)
    mesh_names.append(name)
    return len(mesh_defs) - 1


def kind_of(c, members):
    """The kind by name; an imported assembly without a telling name is a board when what is in it says so."""
    kind = classify(c["base"])
    if kind == "part" and c["is_asm"]:
        inside = [d["base"] for d in tree if d["name"].startswith(c["name"] + "/")]
        if "circuit board" in (c.get("one_unit_why") or "") or sum(1 for b in inside if cc.is_electronics(b)) >= 3 or any(classify(b) == "pcb" for b in inside):
            return "pcb"
    return kind


mesh_names = []
flat_only = set()
for c in tree:
    if c["role"] != "unit" or c["name"] not in unit_occ or (STEP_ROUTE and c["hidden"]):
        continue
    members = unit_occ[c["name"]]
    Winv = np.linalg.inv(c["W"])
    if len(members) == 1 and np.allclose(members[0]["W"], c["W"], atol=1e-6):
        mkey = ("part",) + members[0]["mesh_key"]
        if mkey not in mesh_index:
            mesh_index[mkey] = add_mesh(part_mesh[members[0]["mesh_key"]], c["base"])
    else:
        # an imported assembly: bake its parts into one mesh in the unit's own frame, merged by colour
        mkey = ("merged", c["path"].lower(), c["config"], len(members))
        if mkey not in mesh_index:
            by_col = defaultdict(lambda: {"P": [], "N": [], "I": [], "count": 0})
            for o in members:
                R = Winv @ o["W"]
                for P, N, I, col in part_mesh[o["mesh_key"]]:
                    g = by_col[col]
                    g["P"].append(P @ R[:3, :3].T + R[:3, 3])
                    g["N"].append(N @ R[:3, :3].T)
                    g["I"].append(I + g["count"])
                    g["count"] += len(P)
            mesh_index[mkey] = add_mesh([(np.vstack(g["P"]), np.vstack(g["N"]), np.vstack(g["I"]), col)
                                         for col, g in by_col.items()], c["base"])
    prims = mesh_defs[mesh_index[mkey]]
    if not prims:
        continue
    allP = np.vstack([P for P, _, _, _ in prims])
    from_mean = allP - allP.mean(0)
    if np.ptp(from_mean @ np.linalg.eigh(from_mean.T @ from_mean)[1][:, 0]) < 1e-3:
        flat_only.add(c["name"])                                    # a sticker or a sketch face: no body the planner could move
        continue
    Pw = allP @ c["W"][:3, :3].T + c["W"][:3, 3]
    top_name = c["name"].split("/")[0]
    folder = folder_of.get(top_name)
    units.append({
        "id": c["name"],
        "file": c["base"],
        "config": c["config"],
        "kind": kind_of(c, members),
        "group": c["parent"] if c["parent"] and comps[c["parent"]]["role"] == "group" else None,
        "folder": folder,
        "chapter": chapter_of_folder.get(folder),
        "treeOrder": order_of.get(top_name, 10 ** 6),
        "pattern": bool(c["pattern"]),
        "fixed": bool(c["fixed"]),
        "virtual": bool(c["virtual"]),
        "innerParts": len(members),
        "mesh": mesh_index[mkey],
        "triangles": int(sum(len(I) for _, _, I, _ in prims)),
        "matrix": [float(v) for v in c["W"].reshape(-1)],            # row-major 4x4, mm
        "box": [[float(v) for v in Pw.min(0)], [float(v) for v in Pw.max(0)]],
        "centre": [float(v) for v in (Pw.min(0) + Pw.max(0)) / 2],
    })
if not units:
    stop("no part of this assembly can be shown: %s" % (
        "every part is hidden in the CAD; show them and export again" if all(c["hidden"] for c in tree if c["role"] == "unit") else "export it again with solid bodies"))
unit_ids = {u["id"] for u in units}
size_of = {u["id"]: float(np.linalg.norm(np.array(u["box"][1]) - np.array(u["box"][0]))) for u in units}

# ------------------------------------------------------------------ the fixed part
if said["base"]:
    hit, why = cc.find_component(said["base"], comps, "part")
    if not hit:
        stop("--base: %s" % why)
    inside = [u for u in units if any(u["id"] == h or u["id"].startswith(h + "/") or h.startswith(u["id"] + "/") for h in hit)]
    if not inside:
        stop("--base: \"%s\" is hidden or has no geometry; name another part" % said["base"])
    base = max(inside, key=lambda u: size_of[u["id"]])
    for u in units:
        u["fixed"] = u is base
elif sum(1 for u in units if u["fixed"]) > 1:
    # the CAD holds several parts in place (an imported assembly: all of them): the largest one at the top counts
    held = [u for u in units if u["fixed"]]
    base = max([u for u in held if "/" not in u["id"]] or held, key=lambda u: size_of[u["id"]])
    say("%d parts are fixed in the CAD; the largest counts: %s" % (len(held), base["id"]))
    for u in units:
        u["fixed"] = u is base

# ------------------------------------------------------------------ units the designer left outside every folder still need a chapter
HARDWARE = ("fastener", "nut", "washer", "insert")


def own_chapter(name):
    """A chapter name nobody has yet; the planner makes the chapter's id from its letters and digits, so those must differ."""
    taken, k, new = {cc.slug_of(c) or "chapter" for c in chapters}, 1, name
    while (cc.slug_of(new) or "chapter") in taken:
        k += 1
        new = "%s %d" % (name, k)
    chapters.append(new)
    return new


own_title = os.path.splitext(os.path.basename(summary.get("title") or summary["assembly"]))[0] if summary.get("title") else file_base(summary["assembly"])
if folders:
    for u in units:
        if u["chapter"]:
            continue
        top_c = comps[u["id"].split("/")[0]]
        if top_c["role"] == "group":
            # a whole sub-assembly outside the folders is a chapter of its own
            u["chapter"] = top_c["base"]
            if top_c["base"] not in chapters:
                chapters.append(top_c["base"])
            u["chapterFrom"] = "own sub-assembly"
else:
    loose = [u for u in units if "/" not in u["id"]]
    grouped = [u for u in units if "/" in u["id"]]
    if [u for u in loose if u["kind"] not in HARDWARE] or not grouped:
        name = own_chapter(own_title)
        for u in loose:
            u["chapter"], u["chapterFrom"] = name, "loose parts"
    of_group = {}
    for u in grouped:
        top_id = u["id"].split("/")[0]
        if top_id not in of_group:
            of_group[top_id] = own_chapter(comps[top_id]["base"])
        u["chapter"], u["chapterFrom"] = of_group[top_id], "own sub-assembly"
    # the planner starts at the chapter of the fixed part, else at the first one: that is the one with the largest part
    if not any(u["fixed"] for u in units):
        first = max((u for u in units if u["chapter"] and u["kind"] not in HARDWARE), key=lambda u: size_of[u["id"]], default=units[0])["chapter"]
        if first:
            chapters.remove(first)
            chapters.insert(0, first)
for u in units:
    if u["chapter"]:
        continue
    # pattern copies follow their seed (nearest unit of the same file); anything else its nearest neighbour
    same = [v for v in units if v["chapter"] and v["file"] == u["file"] and v.get("chapterFrom") is None]
    pool = same or [v for v in units if v["chapter"] and v.get("chapterFrom") != "nearest"]
    if not pool:                                      # folders, but nothing in any of them
        u["chapter"], u["chapterFrom"] = own_chapter(own_title), "loose parts"
        continue
    near = min(pool, key=lambda v: float(np.linalg.norm(np.array(v["centre"]) - np.array(u["centre"]))))
    u["chapter"] = near["chapter"]
    u["chapterFrom"] = "nearest"
empty_chapters = [c for c in chapters if not any(u["chapter"] == c for u in units)]
if empty_chapters:
    say("folders without a part that is shown, left out as chapters: %s" % ", ".join(empty_chapters))
    chapters = [c for c in chapters if c not in empty_chapters]

# ------------------------------------------------------------------ up axis
fixed = [u for u in units if u["fixed"]]
habit = summary.get("up") or {"axis": [0.0, 1.0, 0.0], "why": "Y is up in SolidWorks"}
if said["up"]:
    up, up_from = np.array(said["up"]), "as told"
else:
    # the axis of the widest concentric mate of the fixed part (a turntable: the bearing of its plate),
    # pointing at the rest of the assembly; screw holes are concentric too, so width decides, not count
    names = {u["id"] for u in fixed}
    widest, up, up_from = -1.0, np.array(habit["axis"], dtype=float), habit["why"]
    axis = None
    for f in top:
        for m in f.get("mates", []):
            if m.get("type") != 1 or m.get("suppressed"):
                continue
            ents = m.get("entities", [])
            if any(e["component"] in names for e in ents):
                radius = max((e["params"][6] for e in ents if len(e["params"]) > 6), default=0.0)
                d = np.array(ents[0]["params"][3:6])
                if radius > widest and np.linalg.norm(d) > 0.5:
                    widest, axis = radius, d / np.linalg.norm(d)
    if axis is not None:
        lean = np.mean([u["centre"] for u in units], axis=0) - np.array(fixed[0]["centre"])
        # a bolt hole says nothing about up, and neither does a shaft the assembly does not stand along
        if widest * 1000 >= 10 and abs(float(lean @ axis)) >= 0.5 * float(np.linalg.norm(lean)):
            up = -axis if float(lean @ axis) < 0 else axis
            up_from = "the axis of a round mate of the fixed part, radius %.1f mm" % (widest * 1000)
up = up / np.linalg.norm(up)
say("up axis in CAD: %s, %s (fixed part: %s)" % (up.tolist(), up_from, [u["id"] for u in fixed]))


def rotation_to_y(v):
    """Smallest rotation taking unit vector v to +Y."""
    y = np.array([0.0, 1.0, 0.0])
    c = float(v @ y)
    if c > 1 - 1e-12:
        return np.eye(3)
    if c < -1 + 1e-12:
        return np.diag([1.0, -1.0, -1.0])
    k = np.cross(v, y)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + K + K @ K * (1.0 / (1.0 + c))


# ------------------------------------------------------------------ groups and mates
groups = []
for c in tree:
    if c["role"] == "group":
        mem = [u["id"] for u in units if u["id"].startswith(c["name"] + "/")]
        if mem:
            top_name = c["name"].split("/")[0]
            groups.append({"id": c["name"], "file": c["base"], "folder": folder_of.get(top_name),
                           "chapter": chapter_of_folder.get(folder_of.get(top_name)), "members": mem,
                           "matrix": [float(v) for v in c["W"].reshape(-1)]})


def unit_for(name):
    while name:
        if name in unit_ids:
            return name
        c = comps.get(name)
        if c is not None and c.get("unit") in unit_ids:
            return c["unit"]
        name = name.rpartition("/")[0]
    return None


mates = []


def add_mates(feature_list, prefix, W):
    for f in feature_list:
        for m in f.get("mates", []):
            if m.get("suppressed") or "type" not in m:
                continue
            ents = []
            for e in m.get("entities", []):
                p = e.get("params") or []
                if len(p) < 6 or not e.get("component"):
                    continue
                pt = W[:3, :3] @ (np.array(p[0:3]) * 1000.0) + W[:3, 3]
                dr = W[:3, :3] @ np.array(p[3:6])
                ents.append({"unit": unit_for(prefix + e["component"]), "component": prefix + e["component"],
                             "refType": e["refType"], "point": [float(v) for v in pt],
                             "dir": [float(v) for v in dr], "radius": float(p[6]) * 1000.0 if len(p) > 6 else 0.0})
            us = [e["unit"] for e in ents]
            if len(ents) == 2 and us[0] != us[1]:
                mates.append({"name": prefix + (m.get("name") or ""), "type": m["type"],
                              "alignment": m.get("alignment"), "a": ents[0], "b": ents[1]})


add_mates(top, "", np.eye(4))
for c in tree:
    if c["role"] == "group" and c["path"] in features:
        add_mates(features[c["path"]], c["name"] + "/", c["W"])

# ------------------------------------------------------------------ write GLB
say("writing GLB")
os.makedirs(OUT, exist_ok=True)
bin_chunks, buffer_views, accessors, materials = [], [], [], []
mat_index = {}
bin_len = 0


def add_view(arr, target):
    global bin_len
    raw = arr.tobytes()
    pad = (-len(raw)) % 4
    buffer_views.append({"buffer": 0, "byteOffset": bin_len, "byteLength": len(raw), "target": target})
    bin_chunks.append(raw + b"\x00" * pad)
    bin_len += len(raw) + pad
    return len(buffer_views) - 1


def material(col):
    if col not in mat_index:
        mat_index[col] = len(materials)
        srgb = [(12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055) for v in col[:3]]
        mat = {"name": "srgb_%02x%02x%02x" % tuple(int(round(min(1.0, max(0.0, v)) * 255)) for v in srgb),
               "pbrMetallicRoughness": {"baseColorFactor": [float(v) for v in col],
                                        "metallicFactor": 0.0, "roughnessFactor": 0.6}}
        if col[3] < 0.999:
            mat["alphaMode"] = "BLEND"
        materials.append(mat)
    return mat_index[col]


used_meshes = sorted({u["mesh"] for u in units})
remap = {m: i for i, m in enumerate(used_meshes)}
gl_meshes = []
mesh_name = {}
for u in units:
    mesh_name.setdefault(u["mesh"], u["file"])
for m in used_meshes:
    gp = []
    for P, N, I, col in mesh_defs[m]:
        P32, N32 = P.astype(np.float32), N.astype(np.float32)
        vp = add_view(P32, 34962)
        accessors.append({"bufferView": vp, "componentType": 5126, "count": int(len(P32)), "type": "VEC3",
                          "min": [float(v) for v in P32.min(0)], "max": [float(v) for v in P32.max(0)]})
        a_p = len(accessors) - 1
        vn = add_view(N32, 34962)
        accessors.append({"bufferView": vn, "componentType": 5126, "count": int(len(N32)), "type": "VEC3"})
        a_n = len(accessors) - 1
        flat = I.reshape(-1)
        ctype = 5125
        if len(P32) < 65535:
            flat, ctype = flat.astype(np.uint16), 5123
        else:
            flat = flat.astype(np.uint32)
        vi = add_view(flat, 34963)
        accessors.append({"bufferView": vi, "componentType": ctype, "count": int(flat.size), "type": "SCALAR"})
        gp.append({"attributes": {"POSITION": a_p, "NORMAL": a_n}, "indices": len(accessors) - 1,
                   "material": material(col), "mode": 4})
    gl_meshes.append({"name": mesh_name[m], "primitives": gp})

nodes = []
for u in units:
    M = np.array(u["matrix"]).reshape(4, 4)
    nodes.append({"name": u["id"], "mesh": remap[u["mesh"]], "matrix": [float(v) for v in M.T.reshape(-1)],
                  "extras": {"id": u["id"], "kind": u["kind"], "file": u["file"]}})
    u["mesh"] = remap[u["mesh"]]
root = np.eye(4)
root[:3, :3] = rotation_to_y(up) * 0.001
nodes.append({"name": "CAD_ROOT", "children": list(range(len(units))),
              "matrix": [float(v) for v in root.T.reshape(-1)], "extras": {"units": "mm", "cadUp": up.tolist()}})
gltf = {"asset": {"version": "2.0", "generator": "build_model.py"}, "scene": 0,
        "scenes": [{"nodes": [len(nodes) - 1]}], "nodes": nodes, "meshes": gl_meshes, "materials": materials,
        "accessors": accessors, "bufferViews": buffer_views, "buffers": [{"byteLength": bin_len}]}
js = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
js += b" " * ((-len(js)) % 4)
glb_path = os.path.join(OUT, "model.glb")
with open(glb_path, "wb") as f:
    f.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(js) + 8 + bin_len))
    f.write(struct.pack("<I4s", len(js), b"JSON"))
    f.write(js)
    f.write(struct.pack("<I4s", bin_len, b"BIN\x00"))
    for ch in bin_chunks:
        f.write(ch)

# ------------------------------------------------------------------ write parts.json
omitted = [{"id": c["name"], "why": "suppressed" if c["suppression"] == 0 else "only a flat surface" if c["name"] in flat_only else ("hidden" if c["hidden"] else "no geometry in the STEP export")}
           for c in tree if c["role"] == "unit" and c["name"] not in unit_ids]
catalogue = {
    "source": os.path.basename(summary["assembly"].replace("\\", "/")),
    "configuration": summary.get("active_configuration"),
    "units_of_length": "mm",
    "cadUp": up.tolist(),
    "rootMatrix": [float(v) for v in root.reshape(-1)],
    "chapters": chapters,
    "folders": [{"name": f, "chapter": chapter_of_folder[f]} for f in folders],
    "units": units,
    "groups": groups,
    "mates": mates,
    "omitted": omitted,
    "stepOccurrencesUnmatched": [o["product"] for o in unmatched_step],
}
with open(os.path.join(OUT, "parts.json"), "w", encoding="utf-8") as f:
    json.dump(catalogue, f, indent=1)

kinds = Counter(u["kind"] for u in units)
say("units: %d %s" % (len(units), dict(kinds)))
say("groups: %s" % [(g["id"], len(g["members"])) for g in groups])
say("chapters: %s | units without chapter: %d" % (chapters, sum(1 for u in units if not u["chapter"])))
say("unique meshes: %d, triangles unique %d, drawn %d" % (
    len(gl_meshes), sum(len(I) for m in used_meshes for _, _, I, _ in mesh_defs[m]), sum(u["triangles"] for u in units)))
say("mates between units: %d | omitted components: %d %s | STEP occurrences unmatched: %d, orphan parts: %d" % (
    len(mates), len(omitted), dict(Counter(o["why"] for o in omitted)), len(unmatched_step), len(orphans)))
say("model.glb %.1f MB" % (os.path.getsize(glb_path) / 1e6))
