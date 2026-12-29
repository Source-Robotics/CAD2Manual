r"""Tests of patch_model.py: what the tool promises, tried on scratch copies of a model.

usage (from the project folder):
    python tools/tests/t_patch.py [--data <work folder>] [--scratch <folder>] [--keep] [--tool <patch_model.py>]

  --data     a work folder to take the model from; only read. When it holds model/as-extracted, that is the model taken.
             Default: the example (examples/make_example.py), made here
  --scratch  where the copies are made (default: a new folder under .cache/tests, removed at the end; --keep leaves it)
The fixes are made up from whatever model is given: the test picks screws by kind and geometry, it names no part of any
assembly. The mesh files and the STEP files are written by the test itself. About a minute with the example.
exit code 0: no check failed. 1: at least one failed."""
import argparse, copy, hashlib, json, os, re, shutil, struct, subprocess, sys

import numpy as np
import manifold3d as m3

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import helpers                                                  # noqa: E402

ap = argparse.ArgumentParser(description="Tests of patch_model.py.")
ap.add_argument("--data")
helpers.scratch_options(ap)
ap.add_argument("--tool", default=os.path.join(PROJECT, "tools", "patch_model.py"))
ARGS = ap.parse_args()
sys.path.insert(0, os.path.dirname(os.path.abspath(ARGS.tool)))
import patch_model as pm                                        # noqa: E402  (read only: its geometry helpers)

sys.stdout.reconfigure(encoding="utf-8")
ARGS.scratch = helpers.scratch(ARGS, "patch")
DATA = ARGS.data or helpers.example(os.path.join(ARGS.scratch, "example"))
SRC = os.path.join(DATA, "model", "as-extracted")
if not os.path.exists(os.path.join(SRC, "parts.json")):
    SRC = os.path.join(DATA, "model")
OK = BAD = 0


def sha(p):
    with open(p, "rb") as f:
        return hashlib.sha1(f.read()).hexdigest()


def state(w):
    out = {}
    for root, _, files in os.walk(os.path.join(w, "model")):
        for f in files:
            out[os.path.relpath(os.path.join(root, f), w).replace("\\", "/")] = sha(os.path.join(root, f))
    return out


def model_only(st):
    return {k: v for k, v in st.items() if k in ("model/model.glb", "model/parts.json")}


def run(w, *a):
    r = subprocess.run([sys.executable, ARGS.tool, w, *a], capture_output=True, text=True, encoding="utf-8")
    return r.returncode, r.stdout + r.stderr


def fresh(name):
    w = os.path.join(ARGS.scratch, name)
    if os.path.isdir(w):
        shutil.rmtree(w)
    os.makedirs(os.path.join(w, "model"))
    os.makedirs(os.path.join(w, "review", "extra"))
    for f in ("model.glb", "parts.json"):
        shutil.copyfile(os.path.join(SRC, f), os.path.join(w, "model", f))
    return w


def put(w, fixes):
    with open(os.path.join(w, "review", "model_fixes.json"), "w", encoding="utf-8") as f:
        json.dump({"version": 1, "fixes": fixes}, f, indent=1)


def check(name, cond, more=""):
    global OK, BAD
    OK += bool(cond)
    BAD += (not cond)
    print(("ok    " if cond else "FAIL  ") + name + ("" if cond else "\n        " + str(more)[-700:]))


def load(w):
    with open(os.path.join(w, "model", "parts.json"), "rb") as f:
        parts = json.loads(f.read().decode("utf-8"))
    with open(os.path.join(w, "model", "model.glb"), "rb") as f:
        glb = f.read()
    return pm.Model(parts, *pm.parse_glb(glb)), glb


def stl(path, p, t, scale=1.0):
    tri = (p * scale)[t].astype("<f4")
    rec = np.zeros(len(t), dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]))
    rec["v"] = tri
    with open(path, "wb") as f:
        f.write(b"test".ljust(80, b" "))
        f.write(struct.pack("<I", len(t)))
        f.write(rec.tobytes())


# ---------------------------------------------------------------- pick units from whatever model this is
E = {"model/model.glb": sha(os.path.join(SRC, "model.glb")), "model/parts.json": sha(os.path.join(SRC, "parts.json"))}
w = fresh("a")
M0, GLB0 = load(w)
P0 = M0.parts
by_file = {}
for u in P0["units"]:
    if u.get("kind") == "fastener" and re.search(r"-\d+$", u["id"]) and not u.get("group"):
        by_file.setdefault(u["file"], []).append(u["id"])
files = sorted((f for f in by_file if len(by_file[f]) >= 3), key=lambda f: (-len(by_file[f]), f))
if len(files) < 2:
    print("this model has fewer than two kinds of screws with three instances outside sub-assemblies: nothing to test with")
    sys.exit(1)
FA, FB = files[0], next(f for f in files[1:] if M0.item(by_file[f][0])["u"]["mesh"] != M0.item(by_file[files[0]][0])["u"]["mesh"])
U_REMOVE, U_COPY, U_REPLACE = by_file[FA][0], by_file[FA][1], by_file[FA][2]
U_MOVE = by_file[FB][0]
top = max(int(re.search(r"-(\d+)$", i.rpartition("/")[2]).group(1)) for i in
          M0.ids() + [o["id"] for o in P0.get("omitted", [])] if re.sub(r"-\d+$", "", i.rpartition("/")[2]) == re.sub(r"-\d+$", "", U_COPY))
NEW_ID = re.sub(r"-\d+$", "", U_COPY) + "-%d" % (top + 1)
pr, dr, _ = M0.axis({"axis of": U_REPLACE}, "test")
head = dr if (M0.world_points(U_REPLACE) @ dr).max() - pr @ dr > pr @ dr - (M0.world_points(U_REPLACE) @ dr).min() else -dr
FIX = [
    {"fix": "remove", "unit": U_REMOVE, "why": "test"},
    {"fix": "add", "copy": U_COPY, "id": NEW_ID, "shift": {"vector": [5.0, -3.0, 2.0]}, "why": "test"},
    {"fix": "move", "units": [U_MOVE], "turn": {"about": {"axis of": U_MOVE}, "angle": 30}, "shift": {"along": {"axis of": U_MOVE}, "distance": 2.5}, "why": "test"},
    {"fix": "replace", "unit": U_REPLACE, "file": FB, "face": {"towards": [float(v) for v in head], "at": "end"}, "why": "test"},
]
print("model: %s, %d units. Screws used: %s x%d (remove %s, copy %s -> %s, replace %s by %s), move %s\n" % (
    SRC, len(P0["units"]), FA, len(by_file[FA]), U_REMOVE, U_COPY, NEW_ID, U_REPLACE, FB, U_MOVE))

# ---------------------------------------------------------------- the promises
c, o = run(w)
check("no fixes file: exit 0, the model is the extraction byte for byte", c == 0 and model_only(state(w)) == E, o)
check("first run: the extraction is kept in model/as-extracted", state(w).get("model/as-extracted/model.glb") == E["model/model.glb"]
      and state(w).get("model/as-extracted/parts.json") == E["model/parts.json"])
put(w, [])
c, o = run(w)
check("empty list: the model is the extraction byte for byte", c == 0 and model_only(state(w)) == E, o)
put(w, FIX)
before = state(w)
c, o = run(w, "--check")
check("--check: exit 0, nothing written", c == 0 and state(w) == before, o)
c, o = run(w)
s1 = state(w)
check("four fixes (remove, add, move, replace): exit 0", c == 0, o)
check("the model changed, the kept extraction did not", s1["model/model.glb"] != E["model/model.glb"]
      and s1["model/as-extracted/model.glb"] == E["model/model.glb"] and s1["model/as-extracted/parts.json"] == E["model/parts.json"])
c, o = run(w)
check("run twice: the same bytes (model.glb, parts.json, report)", c == 0 and state(w) == s1, o)
w2 = fresh("b")
put(w2, FIX)
c, o = run(w2)
check("another folder: the same bytes", c == 0 and state(w2) == s1, o)
put(w, FIX[:2])
c, o = run(w)
s3 = state(w)
w3 = fresh("c")
put(w3, FIX[:2])
run(w3)
check("two fixes taken out: equals a fresh run of the shorter list", c == 0 and s3 == state(w3) and s3 != s1, o)
put(w, FIX)
c, o = run(w)
check("fixes put back: the first result again", c == 0 and state(w) == s1, o)
c, o = run(w, "--undo")
check("--undo: the extraction byte for byte, the report is gone", c == 0 and model_only(state(w)) == E and "model/model_fixes_report.json" not in state(w), o)
c, o = run(w)
check("after --undo a plain run applies the fixes again", c == 0 and state(w) == s1, o)
with open(os.path.join(w, "review", "model_fixes.json"), "rb") as f:
    plain = f.read()
with open(os.path.join(w, "review", "model_fixes.json"), "wb") as f:
    f.write(b"\xef\xbb\xbf" + plain.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
c, o = run(w)
check("the fixes as PowerShell writes a file, with a mark in front: the same model", c == 0 and model_only(state(w)) == model_only(s1), o)
os.remove(os.path.join(w, "review", "model_fixes.json"))
c, o = run(w)
check("fixes file deleted: the extraction byte for byte", c == 0 and model_only(state(w)) == E, o)
ext = os.path.join(ARGS.scratch, "fixes_elsewhere.json")
with open(ext, "w", encoding="utf-8") as f:
    json.dump({"version": 1, "fixes": FIX}, f, indent=1)
c, o = run(w, "--fixes", ext)
check("--fixes <file elsewhere>: the same model, and the file is installed in review/", c == 0 and model_only(state(w)) == model_only(s1)
      and sha(os.path.join(w, "review", "model_fixes.json")) == sha(ext), o)
c, o = run(w)
check("the plain run after it: the same bytes", c == 0 and model_only(state(w)) == model_only(s1), o)

# ---------------------------------------------------------------- what the files hold
M1, GLB1 = load(w)
P1 = M1.parts
i0, i1 = [u["id"] for u in P0["units"]], [u["id"] for u in P1["units"]]
check("unit ids: the extraction's, minus the removed, plus the copy directly after its original (%d -> %d)" % (len(i0), len(i1)),
      [i for i in i1 if i != NEW_ID] == [i for i in i0 if i != U_REMOVE] and i1.index(NEW_ID) == i1.index(U_COPY) + 1)
check("the removed unit is listed under omitted with the reason", any(x["id"] == U_REMOVE and x.get("by") == "model_fixes" and x.get("why") for x in P1["omitted"]))
check("mates are left alone", P0["mates"] == P1["mates"])
uc, un = M0.item(U_COPY)["u"], M1.item(NEW_ID)["u"]
check("the copy: same file, mesh, chapter, folder, kind, tree order; copyOf; shifted by the vector",
      all(uc[k] == un[k] for k in ("file", "mesh", "chapter", "folder", "kind", "treeOrder", "group")) and un.get("copyOf") == U_COPY
      and np.allclose(np.array(un["centre"]) - np.array(uc["centre"]), [5.0, -3.0, 2.0], atol=1e-6), (uc, un))
um0, um1 = M0.item(U_MOVE)["u"], M1.item(U_MOVE)["u"]
pa, da, _ = M0.axis({"axis of": U_MOVE}, "t")
pb, db, _ = M1.axis({"axis of": U_MOVE}, "t")
r0, r1 = M0.matrix(U_MOVE)[:3, :3], M1.matrix(U_MOVE)[:3, :3]
ang = np.degrees(np.arccos(np.clip((np.trace(r1 @ r0.T) - 1) / 2, -1, 1)))
off = pb - pa
check("the moved unit: turned 30 degrees about its own axis and shifted 2.5 mm along it",
      abs(ang - 30) < 1e-3 and abs(abs(float(da @ db)) - 1) < 1e-6 and abs(float(np.linalg.norm(off - (off @ da) * da))) < 1e-3
      and abs(abs(float(off @ da)) - 2.5) < 1e-3, (ang, off, da))
ur0, ur1 = M0.item(U_REPLACE)["u"], M1.item(U_REPLACE)["u"]
donor = M0.item(by_file[FB][0])["u"]
p1, d1, _ = M1.axis({"axis of": U_REPLACE}, "t")
check("the replaced unit: id kept, file, mesh and triangles of the other file, fileExtracted says what it was",
      ur1["id"] == U_REPLACE and ur1["file"] == FB and ur1["mesh"] == donor["mesh"] and ur1["triangles"] == donor["triangles"]
      and ur1.get("fileExtracted") == FA and all(ur0[k] == ur1[k] for k in ("chapter", "folder", "group", "treeOrder")), ur1)
check("the replaced unit: same axis, and the end that was named stays where it was",
      abs(abs(float(d1 @ dr)) - 1) < 1e-6 and float(np.linalg.norm((p1 - pr) - ((p1 - pr) @ dr) * dr)) < 0.01
      and abs(float((M1.world_points(U_REPLACE) @ head).max() - (M0.world_points(U_REPLACE) @ head).max())) < 1e-3)
for u in (un, um1, ur1):
    pw = M1.world_points(u["id"])
    if not (np.allclose(u["box"], [pw.min(0), pw.max(0)], atol=1e-6) and np.allclose(u["centre"], (pw.min(0) + pw.max(0)) / 2, atol=1e-6)):
        check("box and centre of %s follow its matrix" % u["id"], False, u["box"])
        break
else:
    check("box and centre of the changed units follow their matrices", True)
G = M1.gltf
check("glb: one node per unit in the same order, the root holds them all",
      [n["extras"]["id"] for n in G["nodes"][:-1]] == i1 and G["nodes"][-1]["children"] == list(range(len(i1))) and G["scenes"] == [{"nodes": [len(i1)]}])
check("glb: every node's mesh, matrix, file and kind are those of parts.json",
      all(n["mesh"] == u["mesh"] and n["extras"]["file"] == u["file"] and n["extras"]["kind"] == u["kind"]
          and np.allclose(np.array(n["matrix"]).reshape(4, 4).T, np.array(u["matrix"]).reshape(4, 4), atol=0) for n, u in zip(G["nodes"], P1["units"])))
ln = struct.unpack_from("<I", GLB1, 12)[0]
check("glb: the length fields agree with the file", struct.unpack_from("<I", GLB1, 8)[0] == len(GLB1) and G["buffers"][0]["byteLength"] == len(GLB1) - 20 - ln - 8)
check("parts.json says it is corrected: \"corrections\" with the sha1 of the extraction", P1.get("corrections", {}).get("extraction") ==
      {"model.glb": E["model/model.glb"], "parts.json": E["model/parts.json"]} and "corrections" not in P0)
with open(os.path.join(w, "model", "model_fixes_report.json"), encoding="utf-8") as f:
    REP = json.load(f)
check("the report: one entry per fix, and the overlaps of every touched unit before and after",
      [x["fix"] for x in REP["fixes"]] == [x["fix"] for x in FIX] and set(REP["units"]) == {U_REMOVE, NEW_ID, U_MOVE, U_REPLACE}
      and all("shares" in v and "touches_after" in v for v in REP["units"].values()), list(REP["units"]))

# ---------------------------------------------------------------- refused: nothing is written
base = state(w)
for name, fx in (
    ("a unit that is not in the model", [{"fix": "remove", "unit": "No_such_part-1", "why": "test"}]),
    ("no why", [{"fix": "remove", "unit": U_REMOVE}]),
    ("an unknown kind of fix", [{"fix": "bend", "unit": U_REMOVE, "why": "test"}]),
    ("an unknown field", [{"fix": "remove", "unit": U_REMOVE, "why": "t", "colour": "red"}]),
    ("a move that moves nothing", [{"fix": "move", "units": [U_MOVE], "why": "t"}]),
    ("the second fix is wrong, the first is right", [FIX[0], {"fix": "remove", "unit": "No_such_part-1", "why": "test"}]),
    ("the copy gets another id than the fix expects", [dict(FIX[1], id="Wrong-9")]),
    ("replace by a file the model does not hold", [dict(FIX[3], file="No_such_file")]),
    ("a unit removed twice", [FIX[0], FIX[0]]),
    ("a face square to the axis", [dict(FIX[3], face={"towards": [float(v) for v in np.cross(head, [1.0, 0, 0] if abs(head[0]) < 0.9 else [0, 1.0, 0])]})]),
    ("an axis without direction", [dict(FIX[2], turn={"about": {"point": [0, 0, 0]}, "angle": 10})]),
):
    put(w, fx)
    c, o = run(w)
    check("refused with exit 2, nothing written: " + name, c == 2 and state(w) == base and "NOTHING WAS WRITTEN" in o, (c, o))
with open(os.path.join(w, "review", "model_fixes.json"), "w") as f:
    f.write("{ not json")
c, o = run(w)
check("refused: the fixes file is not JSON", c == 2 and state(w) == base, o)
put(w, FIX)
with open(os.path.join(SRC, "parts.json"), "rb") as f:
    other = f.read() + b" "                                     # stands for a new extraction: no "corrections", other bytes
with open(os.path.join(w, "model", "parts.json"), "wb") as f:
    f.write(other)
base = state(w)
c, o = run(w)
check("refused, nothing written: model/ holds a model that is neither the kept extraction nor this tool's work (a new extraction)",
      c == 2 and "as-extracted" in o and state(w) == base, (c, o))

# ---------------------------------------------------------------- a part from a mesh file
w = fresh("mesh")
ring = m3.Manifold.cylinder(6.0, 20.0, 20.0, 96) + m3.Manifold.cylinder(9.0, 11.0, 11.0, 96)
ring = ring - m3.Manifold.cylinder(30.0, 4.0, 4.0, 48).translate([0, 0, -10])
for k in range(4):
    a = np.radians(45 + 90 * k)
    ring = ring - m3.Manifold.cylinder(30.0, 1.7, 1.7, 32).translate([15.5 * np.cos(a), 15.5 * np.sin(a), -10])
mesh = ring.to_mesh()
RP, RT = np.asarray(mesh.vert_properties)[:, :3].astype(np.float64), np.asarray(mesh.tri_verts)
X = os.path.join(w, "review", "extra")
stl(os.path.join(X, "ring.stl"), RP, RT)
stl(os.path.join(X, "ring_metres.stl"), RP, RT, 0.001)
stl(os.path.join(X, "ring_open.stl"), RP, RT[:-5])
stl(os.path.join(X, "ring_inside_out.stl"), RP, RT[:, ::-1])
with open(os.path.join(X, "ring_text.stl"), "w") as f:
    f.write("solid ring\n")
    for t in RP[RT]:
        f.write(" facet normal 0 0 0\n  outer loop\n" + "".join("   vertex %.6f %.6f %.6f\n" % tuple(v) for v in t) + "  endloop\n endfacet\n")
    f.write("endsolid ring\n")
stl(os.path.join(ARGS.scratch, "ring_outside.stl"), RP, RT)
HOST = U_MOVE
ph, dh, _ = M0.axis({"axis of": HOST}, "t")
chapter = M0.item(HOST)["u"]["chapter"]
ADD = {"fix": "add", "mesh": "review/extra/ring.stl", "id": "Test_ring-1", "file": "Test_ring", "kind": "part", "chapter": chapter,
       "colour": "#d08030", "onto": {"unit": HOST, "face": {"towards": [float(v) for v in dh], "at": "end"},
                                    "mesh face": {"towards": [0, 0, -1], "at": "largest"}}, "why": "test"}
put(w, [ADD])
c, o = run(w)
sm = state(w)
check("a part from an STL file, laid onto a unit: exit 0", c == 0, o)
if c == 0:
    M2, GLB2 = load(w)
    u = M2.item("Test_ring-1")["u"]
    pw = M2.world_points("Test_ring-1")
    pq, dq, _ = M2.axis({"axis of": "Test_ring-1"}, "t")
    end = end_at = float((M0.world_points(HOST) @ dh).max())
    check("the new unit: id, file, kind, chapter as the fix says; addedFrom; its triangles are in the glb",
          u["file"] == "Test_ring" and u["kind"] == "part" and u["chapter"] == chapter and u.get("addedFrom") == "review/extra/ring.stl"
          and u["triangles"] == len(RT) and M2.gltf["meshes"][u["mesh"]]["name"] == "Test_ring" and len(M2.ids()) == len(i0) + 1, u)
    check("its axis lies on the unit's axis and its face in the plane named (%.3f mm off the axis, %.4f mm off the plane)" % (
        float(np.linalg.norm((pq - ph) - ((pq - ph) @ dh) * dh)), float((pw @ dh).min() - end)),
        abs(abs(float(dq @ dh)) - 1) < 1e-6 and float(np.linalg.norm((pq - ph) - ((pq - ph) @ dh) * dh)) < 0.02 and abs(float((pw @ dh).min() - end)) < 1e-3)
    check("the mesh in the glb is closed and has the STL's volume (%.1f mm3)" % ring.volume(),
          abs(pm.closed_or_stop(*pm.weld(*M2.unit_mesh("Test_ring-1"), tol=1e-4), "glb mesh") - ring.volume()) < 0.01 * ring.volume())
    check("the extraction's binary data is untouched at the start of the new glb's", pm.parse_glb(GLB2)[1][:len(M0.binc)] == M0.binc)
    check("\"corrections\" names the mesh file with its sha1", M2.parts["corrections"].get("mesh_files") == {"review/extra/ring.stl": sha(os.path.join(X, "ring.stl"))})
    c, o = run(w)
    check("run twice: the same bytes", c == 0 and state(w) == sm, o)
    put(w, [{k: v for k, v in ADD.items() if k != "onto"} | {"matrix": u["matrix"]}])
    c, o = run(w)
    check("placed by the matrix the first run found: the same glb", c == 0 and state(w)["model/model.glb"] == sm["model/model.glb"], o)
    put(w, [dict(ADD, mesh="review/extra/ring_text.stl")])
    c, o = run(w, "--check")
    check("a text STL is read too", c == 0 and "%d triangles" % len(RT) in o, o)
    put(w, [dict(ADD, mesh="review/extra/ring_metres.stl", scale=1000)])
    c, o = run(w, "--check")
    check("an STL in metres with \"scale\": 1000", c == 0 and "40.0 x 40.0 x 9.0 mm" in o, o)
    put(w, [ADD])
    run(w)
    base = state(w)
    for name, fx in (("the surface is open", dict(ADD, mesh="review/extra/ring_open.stl")),
                     ("the body is inside out", dict(ADD, mesh="review/extra/ring_inside_out.stl")),
                     ("the size cannot be millimetres", dict(ADD, mesh="review/extra/ring_metres.stl")),
                     ("the file does not exist", dict(ADD, mesh="review/extra/nothing.stl")),
                     ("the file lies outside the work folder", dict(ADD, mesh="../ring_outside.stl")),
                     ("the file is not an STL", dict(ADD, mesh="model/parts.json")),
                     ("the id is taken", dict(ADD, id=HOST)),
                     ("the id has no instance number", dict(ADD, id="Test_ring")),
                     ("no place is given", {k: v for k, v in ADD.items() if k != "onto"}),
                     ("both a mesh and a unit to copy", dict(ADD, copy=HOST))):
        put(w, [fx])
        c, o = run(w)
        check("refused with exit 2, nothing written: " + name, c == 2 and state(w) == base and "NOTHING WAS WRITTEN" in o, (c, o))

# ---------------------------------------------------------------- a part from a STEP file
from OCP.BRep import BRep_Builder                                                    # noqa: E402
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse                       # noqa: E402
from OCP.BRepFilletAPI import BRepFilletAPI_MakeFillet                               # noqa: E402
from OCP.BRepGProp import BRepGProp                                                  # noqa: E402
from OCP.BRepPrimAPI import BRepPrimAPI_MakeCylinder                                 # noqa: E402
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec                           # noqa: E402
from OCP.GProp import GProp_GProps                                                   # noqa: E402
from OCP.IFSelect import IFSelect_RetDone                                            # noqa: E402
from OCP.Interface import Interface_Static                                           # noqa: E402
from OCP.Message import Message                                                      # noqa: E402
from OCP.Quantity import Quantity_Color, Quantity_TOC_RGB                            # noqa: E402
from OCP.STEPCAFControl import STEPCAFControl_Writer                                 # noqa: E402
from OCP.STEPControl import STEPControl_AsIs                                         # noqa: E402
from OCP.TCollection import TCollection_ExtendedString                               # noqa: E402
from OCP.TDocStd import TDocStd_Document                                             # noqa: E402
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE                                      # noqa: E402
from OCP.TopExp import TopExp_Explorer                                               # noqa: E402
from OCP.TopLoc import TopLoc_Location                                               # noqa: E402
from OCP.TopoDS import TopoDS, TopoDS_Shell                                          # noqa: E402
from OCP.XCAFApp import XCAFApp_Application                                          # noqa: E402
from OCP.XCAFDoc import XCAFDoc_ColorSurf, XCAFDoc_DocumentTool                      # noqa: E402

Message.DefaultMessenger_s().ChangePrinters().Clear()     # or OpenCascade reports every file on the screen


def round_bar(x, y, z, r, h):
    return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(x, y, z), gp_Dir(0, 0, 1)), r, h).Shape()


def write_step(path, bodies, unit="MM"):
    """bodies: [(shape, (r, g, b) or None, [places (x, y, z)])]; several bodies or places make an assembly"""
    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("BinXCAF"))
    app.InitDocument(doc)
    shapes, colours = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()), XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
    whole = shapes.NewShape() if len(bodies) > 1 else None
    for shape, colour, places in bodies:
        lab = shapes.AddShape(shape, False)
        if colour is not None:
            colours.SetColor(lab, Quantity_Color(*colour, Quantity_TOC_RGB), XCAFDoc_ColorSurf)
        for at in places if whole is not None else []:
            t = gp_Trsf()
            t.SetTranslation(gp_Vec(*[float(v) for v in at]))
            shapes.AddComponent(whole, lab, TopLoc_Location(t))
    shapes.UpdateAssemblies()
    Interface_Static.SetCVal_s("write.step.unit", unit)
    out = STEPCAFControl_Writer()
    out.SetColorMode(True)
    ok = out.Transfer(doc, STEPControl_AsIs) and out.Write(path) == IFSelect_RetDone
    Interface_Static.SetCVal_s("write.step.unit", "MM")
    if not ok:
        raise SystemExit("the test could not write " + path)


def exact_volume(shape):
    g = GProp_GProps()
    BRepGProp.VolumeProperties_s(shape, g)
    return g.Mass()


w = fresh("step")
X = os.path.join(w, "review", "extra")
disc = BRepAlgoAPI_Fuse(round_bar(0, 0, 0, 20, 6), round_bar(0, 0, 0, 11, 9)).Shape()
disc = BRepAlgoAPI_Cut(disc, round_bar(0, 0, -5, 4, 30)).Shape()
for k in range(4):
    a = np.radians(45 + 90 * k)
    disc = BRepAlgoAPI_Cut(disc, round_bar(15.5 * np.cos(a), 15.5 * np.sin(a), -5, 1.7, 30)).Shape()
soft = BRepFilletAPI_MakeFillet(disc)
e = TopExp_Explorer(disc, TopAbs_EDGE)
soft.Add(0.5, TopoDS.Edge(e.Current()))
soft = soft.Shape()
pin = round_bar(0, 0, 0, 1.0, 5.0)
cup = TopoDS_Shell()                                      # the wall and one end of the pin: a surface that is not closed
BRep_Builder().MakeShell(cup)
e = TopExp_Explorer(pin, TopAbs_FACE)
for k in range(2):
    BRep_Builder().Add(cup, TopoDS.Face(e.Current()))
    e.Next()
RED, BLUE = (0.5, 0.1, 0.05), (0.05, 0.1, 0.5)
PINS = [(8.0, 0.0, 20.0), (-8.0, 0.0, 20.0), (0.0, 8.0, 20.0)]
write_step(os.path.join(X, "board.step"), [(disc, RED, [(0, 0, 0)]), (pin, BLUE, PINS)])
write_step(os.path.join(X, "plain.STP"), [(disc, None, [(0, 0, 0)])])
write_step(os.path.join(X, "inches.step"), [(disc, None, [(0, 0, 0)])], unit="INCH")
write_step(os.path.join(X, "soft.step"), [(soft, RED, [(0, 0, 0)])])
write_step(os.path.join(X, "open.step"), [(disc, RED, [(0, 0, 0)]), (cup, BLUE, PINS[:1])])
write_step(os.path.join(ARGS.scratch, "outside.step"), [(disc, RED, [(0, 0, 0)])])
with open(os.path.join(X, "board.step"), "rb") as f:
    whole_file = f.read()
end = b"\nENDSEC;\nEND-ISO-10303-21;\n"
middle = len(whole_file) // 2
for name, data in (("cut_off.step", whole_file[:len(whole_file) // 2]), ("damaged.step", whole_file[:len(whole_file) // 2] + end),
                   ("piece_missing.step", whole_file[:middle] + whole_file[middle + 2000:]), ("empty.step", whole_file[:whole_file.index(b"DATA;") + 5] + end), ("no_step.step", b"this is a text\n" * 20)):
    with open(os.path.join(X, name), "wb") as f:
        f.write(data)
PLACE = np.eye(4)
PLACE[:3, :3] = pm.rotation(np.array([0.6, 0.0, 0.8]), 40.0)
PLACE[:3, 3] = np.array(M0.item(HOST)["u"]["centre"]) + [300.0, 0.0, 0.0]
STEP = {"fix": "add", "mesh": "review/extra/board.step", "id": "Test_board-1", "file": "Test_board.step", "kind": "pcb", "chapter": chapter,
        "matrix": [float(v) for v in PLACE.reshape(-1)], "why": "test"}


def colours_of(model, uid):
    prims = model.gltf["meshes"][model.item(uid)["u"]["mesh"]]["primitives"]
    return [model.gltf["materials"][p["material"]]["pbrMetallicRoughness"]["baseColorFactor"] for p in prims]


put(w, [STEP])
c, o = run(w)
ss = state(w)
check("a board from a STEP file, placed by a matrix: exit 0", c == 0, o)
if c == 0:
    M3, GLB3 = load(w)
    u = M3.item("Test_board-1")["u"]
    check("one unit: id, file, kind, chapter as the fix says; addedFrom; 4 parts inside", len(M3.ids()) == len(i0) + 1 and u["file"] == "Test_board.step"
          and u["kind"] == "pcb" and u["chapter"] == chapter and u.get("addedFrom") == "review/extra/board.step" and u["innerParts"] == 4, u)
    cs = colours_of(M3, "Test_board-1")
    check("its parts are merged by colour: two primitives with the file's own two colours",
          len(cs) == 2 and np.allclose(sorted(cs), sorted([list(RED) + [1.0], list(BLUE) + [1.0]]), atol=2e-3), cs)
    want = exact_volume(disc) + 3 * exact_volume(pin)
    vol = pm.closed_or_stop(*pm.weld(*M3.unit_mesh("Test_board-1"), tol=1e-4), "glb mesh")
    check("the mesh is closed and has the volume of the CAD (%.1f of %.1f mm3)" % (vol, want), abs(vol - want) < 0.02 * want and "mm3, closed" in o, o)
    p, tri = M3.unit_mesh("Test_board-1")
    top = p.max(0).tolist()
    check("every part is where the file has it", np.allclose(top, [20.0, 20.0, 25.0], atol=0.05) and np.allclose(p.min(0), [-20.0, -20.0, 0.0], atol=0.05), top)
    n = M3._normals[u["mesh"]][tri]
    g = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]])
    g /= np.linalg.norm(g, axis=1, keepdims=True)
    check("the surface normals are the CAD's: length 1, none further from its triangle than half a step of 0.5 rad",
          np.allclose(np.linalg.norm(n, axis=2), 1.0, atol=1e-3) and float((n * g[:, None]).sum(2).min()) > np.cos(0.26))
    check("triangles in parts.json are those of the glb", u["triangles"] == len(tri))
    check("the extraction's binary data is untouched at the start of the new glb's", pm.parse_glb(GLB3)[1][:len(M0.binc)] == M0.binc)
    check("\"corrections\" names the STEP file with its sha1", M3.parts["corrections"].get("mesh_files") == {"review/extra/board.step": sha(os.path.join(X, "board.step"))})
    c, o = run(w)
    check("run twice: the same bytes", c == 0 and state(w) == ss, o)
    w4 = fresh("step2")
    shutil.copyfile(os.path.join(X, "board.step"), os.path.join(w4, "review", "extra", "board.step"))
    put(w4, [STEP])
    c, o = run(w4)
    check("another folder: the same bytes", c == 0 and state(w4) == ss, o)
    put(w, [ADD, STEP])
    stl(os.path.join(X, "ring.stl"), RP, RT)
    c, o = run(w)
    M4, _ = load(w)
    check("an STL part and a STEP part in one list: the STL part is what it was without the other", c == 0 and
          np.array_equal(M4.unit_mesh("Test_ring-1")[0], M2.unit_mesh("Test_ring-1")[0]) and M4.item("Test_ring-1")["u"]["matrix"] == M2.item("Test_ring-1")["u"]["matrix"], o)
    PLAIN = dict(STEP, mesh="review/extra/plain.STP", id="Test_plain-1", file="Test_plain", kind="coupler")
    put(w, [PLAIN])
    c, o = run(w)
    M5, _ = load(w)
    check("a STEP file without colours (and named .STP): one grey primitive", c == 0 and colours_of(M5, "Test_plain-1") == [[0.6, 0.6, 0.6, 1.0]]
          and M5.item("Test_plain-1")["u"]["innerParts"] == 1, o)
    full = M5.unit_mesh("Test_plain-1")
    put(w, [dict(PLAIN, colour="#d08030")])
    c, o = run(w)
    one = colours_of(load(w)[0], "Test_plain-1")
    put(w, [dict(STEP, colour={"like": HOST})])
    c2, o2 = run(w)
    host_mesh = M0.gltf["meshes"][M0.item(HOST)["u"]["mesh"]]["primitives"]
    like = M0.gltf["materials"][max(host_mesh, key=lambda q: M0.gltf["accessors"][q["indices"]]["count"])["material"]]["pbrMetallicRoughness"]["baseColorFactor"]
    check("\"colour\" paints all of a STEP part, with or without colours of its own", c == 0 and c2 == 0 and
          np.allclose(one, [[pm.linear(v / 255.0) for v in (0xd0, 0x80, 0x30)] + [1.0]]) and colours_of(load(w)[0], "Test_board-1") == [like], o + o2)
    put(w, [dict(PLAIN, mesh="review/extra/inches.step")])
    c, o = run(w)
    check("a STEP file in inches comes in at its true size", c == 0 and "40.0 x 40.0 x 9.0 mm" in o, o)
    put(w, [{k: v for k, v in PLAIN.items() if k != "matrix"} | {"onto": ADD["onto"]}])
    c, o = run(w)
    if c == 0:
        M6, _ = load(w)
        pw = M6.world_points("Test_plain-1")
        pq, dq, _ = M6.axis({"axis of": "Test_plain-1"}, "t")
        off = float(np.linalg.norm((pq - ph) - ((pq - ph) @ dh) * dh))
        check("a STEP part laid onto a unit: on its axis (%.4f mm off), its face in the plane named" % off,
              abs(abs(float(dq @ dh)) - 1) < 1e-6 and off < 0.02 and abs(float((pw @ dh).min() - end_at)) < 1e-3)
    else:
        check("a STEP part laid onto a unit", False, o)
    SOFT = dict(STEP, mesh="review/extra/soft.step", id="Test_soft-1", file="Test_soft")
    got = {}
    for detail in ("full", "light"):
        put(w, [dict(SOFT, detail=detail)])
        c, o = run(w)
        m, _ = load(w)
        got[detail] = (c, m.unit_mesh("Test_soft-1"), m._normals[m.item("Test_soft-1")["u"]["mesh"]], state(w), o)
    put(w, [SOFT])
    run(w)
    check("\"detail\": \"full\" is what a fix without \"detail\" gives", state(w)["model/model.glb"] == got["full"][3]["model/model.glb"])
    (pf, tf), (pl, tl) = got["full"][1], got["light"][1]
    a, b = pm._manifold(*pm.weld(pf, tf)), pm._manifold(*pm.weld(pl, tl))
    skin = ((a - b).volume() + (b - a).volume()) / a.surface_area()
    check("\"detail\": \"light\": closed, less than two thirds of the triangles (%d of %d), the surface %.3f mm away on average" % (len(tl), len(tf), skin),
          got["light"][0] == 0 and pm._good(b) and "mm3, closed" in got["light"][4] and len(tl) < 0.67 * len(tf) and skin < 0.05, got["light"][4])
    n, g = got["light"][2][tl], np.cross(pl[tl[:, 1]] - pl[tl[:, 0]], pl[tl[:, 2]] - pl[tl[:, 0]])
    g /= np.linalg.norm(g, axis=1, keepdims=True)
    check("light: every corner still has a normal that suits its triangle", float((n * g[:, None]).sum(2).min()) > 0.8)
    put(w, [dict(SOFT, detail="light")])
    run(w)
    check("light, run twice: the same bytes", state(w) == got["light"][3])
    for detail in ("full", "light"):
        put(w, [dict(STEP, mesh="review/extra/open.step", detail=detail)])
        c, o = run(w)
        check("a STEP file with a body that is not closed, detail %s: it goes in, and the report says so" % detail, c == 0 and
              "1 of its 2 bodies are not closed" in o and np.allclose(load(w)[0].unit_mesh("Test_board-1")[0].max(0), [20.0, 20.0, 25.0], atol=0.05), o)
    put(w, [STEP])
    run(w)
    base = state(w)
    for name, fx in (("the STEP file is cut off", dict(STEP, mesh="review/extra/cut_off.step")),
                     ("the STEP file is damaged", dict(STEP, mesh="review/extra/damaged.step")),
                     ("a piece is missing inside the STEP file", dict(STEP, mesh="review/extra/piece_missing.step")),
                     ("the STEP file holds nothing", dict(STEP, mesh="review/extra/empty.step")),
                     ("a text file named .step", dict(STEP, mesh="review/extra/no_step.step")),
                     ("the STEP file does not exist", dict(STEP, mesh="review/extra/nothing.step")),
                     ("the STEP file lies outside the work folder", dict(STEP, mesh="../outside.step")),
                     ("the STEP file is named with its full path", dict(STEP, mesh=os.path.join(ARGS.scratch, "outside.step"))),
                     ("the size cannot be millimetres", dict(STEP, scale=1000)),
                     ("an unknown detail", dict(STEP, detail="coarse")),
                     ("detail for an STL file", dict(ADD, detail="light")),
                     ("no place is given for a STEP part", {k: v for k, v in STEP.items() if k != "matrix"})):
        put(w, [fx])
        c, o = run(w)
        check("refused with exit 2, nothing written: " + name, c == 2 and state(w) == base and "NOTHING WAS WRITTEN" in o, (c, o))

# ---------------------------------------------------------------- "replace" by a file that is drawn along another axis
def small_model(work):
    """A plate with a screw drawn along -z in it, and beside it a longer screw whose file is drawn along +x."""
    def screw(length, head):
        return m3.Manifold.cylinder(length + 0.01, 1.5, 1.5, 48).translate([0, 0, -length]) + m3.Manifold.cylinder(3.0, head, head, 48)
    up = screw(8.0, 2.75)
    side = screw(14.0, 2.75).rotate([0, -90, 0])                 # head at x < 0, tip at x = 14
    plate = m3.Manifold.cube([40, 20, 10]) - m3.Manifold.cylinder(50, 1.5, 1.5, 48).translate([10, 10, -10]) \
        - m3.Manifold.cylinder(50, 1.5, 1.5, 48).translate([30, 10, -10])
    lay = np.eye(4)
    lay[:3, :3] = pm.rotation(np.array([0.0, 1.0, 0.0]), 90.0)    # own +x looks along world -z
    lay[:3, 3] = [30, 10, 10]
    stand = np.eye(4)
    stand[:3, 3] = [10, 10, 10]
    js = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [3]}], "nodes": [], "meshes": [], "materials": [],
          "accessors": [], "bufferViews": [], "buffers": [{"byteLength": 0}]}
    units = []
    model = pm.Model.__new__(pm.Model)
    model.gltf, model.binc, model.more, model._mesh, model._normals = js, b"", [], {}, {}
    for uid, file, kind, man, m in (("plate-1", "plate", "part", plate, np.eye(4)), ("short-1", "short", "fastener", up, stand), ("long-1", "long", "fastener", side, lay)):
        me = man.to_mesh()
        p, t = np.asarray(me.vert_properties)[:, :3].astype(np.float64), np.asarray(me.tri_verts).astype(np.int64)
        mi = model.add_mesh(file, [pm.shaded(*pm.weld(p, t)) + ([0.6, 0.6, 0.6, 1.0],)])
        pw = model._mesh[mi][0] @ m[:3, :3].T + m[:3, 3]
        units.append({"id": uid, "file": file, "config": None, "kind": kind, "group": None, "folder": None, "chapter": "small", "treeOrder": len(units),
                      "pattern": False, "fixed": False, "virtual": False, "innerParts": 1, "mesh": mi, "triangles": len(model._mesh[mi][1]),
                      "matrix": [float(v) for v in m.reshape(-1)], "box": [pw.min(0).tolist(), pw.max(0).tolist()], "centre": ((pw.min(0) + pw.max(0)) / 2).tolist()})
        js["nodes"].append({"name": uid, "mesh": mi, "matrix": [float(v) for v in m.T.reshape(-1)], "extras": {"id": uid, "kind": kind, "file": file}})
    js["nodes"].append({"name": "CAD_ROOT", "children": [0, 1, 2]})
    parts = {"source": "small.step", "cadUp": [0, 0, 1], "chapters": ["small"], "folders": [], "units": units, "groups": [], "mates": [], "omitted": []}
    os.makedirs(os.path.join(work, "model"), exist_ok=True)
    os.makedirs(os.path.join(work, "review"), exist_ok=True)
    with open(os.path.join(work, "model", "model.glb"), "wb") as f:
        f.write(pm.glb_bytes(js, model.binary()))
    with open(os.path.join(work, "model", "parts.json"), "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(parts, indent=1))


w = os.path.join(ARGS.scratch, "axes")
shutil.rmtree(w, ignore_errors=True)
small_model(w)
SWAP = {"fix": "replace", "unit": "short-1", "file": "long", "face": {"towards": [0, 0, -1]}, "why": "test"}
put(w, [SWAP])
base = state(w)
c, o = run(w)
check("two files drawn along different axes, nothing said: refused, with the \"new axis\" to give", c == 2 and "90 degrees apart" in o and "new axis" in o
      and state(w) == base, (c, o))
want = m3.Manifold.cylinder(14.01, 1.5, 1.5, 48).translate([10, 10, -4]) + m3.Manifold.cylinder(3.0, 2.75, 2.75, 48).translate([10, 10, 10])
for name, direction, good in (("the way of the tip", [1, 0, 0], True), ("the other way", [-1, 0, 0], False)):
    put(w, [dict(SWAP, **{"new axis": {"point": [3, 0, 0], "direction": direction}})])
    c, o = run(w)
    if c:
        check("\"new axis\", %s: applied" % name, False, o)
        continue
    m, _ = load(w)
    u = m.item("short-1")["u"]
    off = (m.solid("short-1") - want).volume() + (want - m.solid("short-1")).volume()
    check("\"new axis\", %s: %s (%.2f mm3 off)" % (name, "the long screw sits in the hole, its head where the old one was" if good else "it is taken as it stands, the screw is upside down", off),
          u["file"] == "long" and u.get("fileExtracted") == "short" and ((off < 1.0) == good) and np.allclose(m.world_points("short-1")[:, :2].mean(0), [10, 10], atol=0.05), (u, off))
put(w, [dict(SWAP, face={"towards": [0, 0, -1], "at": "end"}, **{"new axis": {"point": [0, 0, 0], "direction": [1, 0, 0]}}, spin=90)])
c, o = run(w)
check("... and the same with \"at\": \"end\": the tip stays where it was", c == 0 and abs(load(w)[0].world_points("short-1")[:, 2].min() - 2.0) < 1e-3, o)
for name, na in (("without a point", {"direction": [1, 0, 0]}), ("with two numbers", {"point": [0, 0], "direction": [1, 0, 0]}), ("without a length", {"point": [0, 0, 0], "direction": [0, 0, 0]})):
    put(w, [dict(SWAP, **{"new axis": na})])
    c, o = run(w)
    check("refused with exit 2: \"new axis\" " + name, c == 2 and "NOTHING WAS WRITTEN" in o and "Traceback" not in o, (c, o))

# ---------------------------------------------------------------- a triangle without an area
# A cube whose front edge is split at its middle on one side only: a triangle with its corners on one line closes the
# gap. Slicers and CAD programs write such triangles.
CUBE_P = np.array([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10], [5, 0, 0]], dtype=np.float64)
CUBE_T = np.array([[0, 3, 2], [0, 2, 1], [4, 5, 6], [4, 6, 7], [0, 8, 4], [8, 1, 5], [8, 5, 4], [0, 1, 8], [1, 2, 6], [1, 6, 5],
                   [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]], dtype=np.int64)
sp, sn, st = pm.shaded(CUBE_P, CUBE_T)
man, note = pm.solid_of(sp.astype(np.float64), st.astype(np.int64))
check("an STL file with a triangle that has no area stays a closed body, and every normal has length 1", len(st) == len(CUBE_T) and note is None
      and abs(man.volume() - 1000.0) < 1e-3 and np.allclose(np.linalg.norm(sn, axis=1), 1.0, atol=1e-5), (len(st), note, man.volume()))
w = os.path.join(ARGS.scratch, "flat")
shutil.rmtree(w, ignore_errors=True)
small_model(w)
os.makedirs(os.path.join(w, "review", "extra"), exist_ok=True)
stl(os.path.join(w, "review", "extra", "cube.stl"), CUBE_P, CUBE_T)
put(w, [{"fix": "add", "mesh": "review/extra/cube.stl", "id": "cube-1", "file": "cube", "kind": "part", "chapter": "small",
         "matrix": [1, 0, 0, 100, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], "why": "test"}])
c, o = run(w)
check("... also through the whole tool: the added part is measured as it is, not as its hull", c == 0 and "hull" not in o
      and pm.solid_of(*load(w)[0].unit_mesh("cube-1"))[1] is None, (c, o))

# ---------------------------------------------------------------- colour
w = fresh("colour")
M0 = load(w)[0]
of_mesh = {}
for u in M0.parts["units"]:
    of_mesh.setdefault(u["mesh"], []).append(u["id"])
TWIN = next(ids for ids in of_mesh.values() if len(ids) > 1)     # two parts that share one mesh in the file
OTHER = next(u["id"] for u in M0.parts["units"] if u["id"] not in TWIN and M0.colour({"like": u["id"]}, "t") != M0.colour({"like": TWIN[0]}, "t"))


def paint_of(m, uid):
    return [m.gltf["materials"][p["material"]]["pbrMetallicRoughness"]["baseColorFactor"] for p in m.gltf["meshes"][m.item(uid)["n"]["mesh"]]["primitives"]]


base = state(w)
put(w, [{"fix": "colour", "unit": TWIN[0], "colour": "#ff8000", "why": "test"}])
c, o = run(w)
M2 = load(w)[0]
check("a part in a new colour: exit 0, all of it has the colour", c == 0 and all(np.allclose(k, [1.0, 0.2159, 0.0, 1.0], atol=1e-3) for k in paint_of(M2, TWIN[0])), (c, o, paint_of(M2, TWIN[0])))
check("... a part that shares its mesh keeps its own colour", paint_of(M2, TWIN[1]) == paint_of(M0, TWIN[1]) and M2.item(TWIN[0])["u"]["mesh"] == M2.item(TWIN[0])["n"]["mesh"])
check("... its shape and place are the same", np.allclose(M2.world_points(TWIN[0]), M0.world_points(TWIN[0]), atol=1e-9) and len(M2.ids()) == len(M0.ids()))
sm = state(w)
c, o = run(w)
check("... run twice: the same bytes", c == 0 and state(w) == sm, o)
put(w, [{"fix": "colour", "units": TWIN[:2], "colour": {"like": OTHER}, "why": "test"}])
c, o = run(w)
M2 = load(w)[0]
check("two parts like another one", c == 0 and all(k == M0.colour({"like": OTHER}, "t") for t in TWIN[:2] for k in paint_of(M2, t)) and paint_of(M2, OTHER) == paint_of(M0, OTHER), (c, o))
put(w, [{"fix": "colour", "unit": TWIN[0], "colour": "#ff8000", "why": "test"}, {"fix": "move", "units": TWIN[:1], "shift": {"vector": [0, 0, 1]}, "why": "test"}])
c, o = run(w)
M2 = load(w)[0]
check("painted and then moved", c == 0 and np.allclose(M2.world_points(TWIN[0]), M0.world_points(TWIN[0]) + [0, 0, 1], atol=1e-3) and np.allclose(paint_of(M2, TWIN[0])[0][:2], [1.0, 0.2159], atol=1e-3), (c, o))
sm = state(w)
for name, fx in (("no colour", {"unit": TWIN[0]}), ("a colour that is a word", {"unit": TWIN[0], "colour": "red"}), ("like a part that is not there", {"unit": TWIN[0], "colour": {"like": "nothing-1"}}),
                 ("a part that is not there", {"unit": "nothing-1", "colour": "#ff8000"}), ("no part at all", {"colour": "#ff8000"})):
    put(w, [dict(fx, fix="colour", why="test")])
    c, o = run(w)
    check("refused with exit 2, nothing written: colour, " + name, c == 2 and state(w) == sm and "NOTHING WAS WRITTEN" in o and "Traceback" not in o, (c, o))
c, o = run(w, "--undo")
check("--undo brings the colours back", c == 0 and model_only(state(w)) == model_only(base), (c, o))

# ---------------------------------------------------------------- join
w = fresh("join")
M0, glb0 = load(w)
base = state(w)
GROUP = next((g for g in M0.parts["groups"] if len(g["members"]) > 1), None)
PIECES = list(GROUP["members"]) if GROUP else [u["id"] for u in M0.parts["units"][:3]]
JOIN = {"fix": "join", "units": PIECES, "id": "finished_tool-1", "file": "finished_tool", "kind": "device", "why": "test"}


def tris(m, uids):
    """The triangles of units in the world with their colours, in no order: {(corners, colour)}."""
    out = {}
    for uid in uids:
        mat = m.matrix(uid)
        for p, n, t, k in m.primitives(m.item(uid)["u"]["mesh"]):
            q = np.round(p @ mat[:3, :3].T + mat[:3, 3], 2) + 0.0
            colour = tuple(m.gltf["materials"][k]["pbrMetallicRoughness"]["baseColorFactor"])
            for c in q[t]:
                key = (tuple(np.round(c.mean(0), 1) + 0.0), colour)
                out[key] = out.get(key, 0) + 1
    return out


put(w, [JOIN])
c, o = run(w)
M2, glb2 = load(w)
u = M2.item("finished_tool-1")["u"] if c == 0 else {}
check("parts joined into one: exit 0, one unit in their place", c == 0 and len(M2.ids()) == len(M0.ids()) - len(PIECES) + 1 and not set(PIECES) & set(M2.ids())
      and M2.ids().index("finished_tool-1") == min(M0.ids().index(x) for x in PIECES), (c, o))
check("... it holds every triangle of its parts, in their colours and places", u["triangles"] == sum(M0.item(x)["u"]["triangles"] for x in PIECES)
      and sum(tris(M2, ["finished_tool-1"]).values()) == sum(tris(M0, PIECES).values())
      and len(set(tris(M2, ["finished_tool-1"])) ^ set(tris(M0, PIECES))) <= 0.02 * len(tris(M0, PIECES)), u)
lo, hi = np.min([M0.item(x)["u"]["box"][0] for x in PIECES], 0), np.max([M0.item(x)["u"]["box"][1] for x in PIECES], 0)
check("... its box is the box of all of them", np.allclose(u["box"], [lo, hi], atol=1e-3), (u["box"], lo, hi))
check("... every other part is as it was", all(np.array_equal(M2.unit_mesh(x)[0], M0.unit_mesh(x)[0]) and np.array_equal(M2.unit_mesh(x)[1], M0.unit_mesh(x)[1])
      and paint_of(M2, x) == paint_of(M0, x) and M2.item(x)["u"]["matrix"] == M0.item(x)["u"]["matrix"] for x in M2.ids() if x != "finished_tool-1"))
check("... the file holds no mesh that nobody uses", {it["u"]["mesh"] for it in M2.items} == set(range(len(M2.gltf["meshes"])))
      and M2.gltf["buffers"][0]["byteLength"] == len(M2.binc) and all(it["u"]["mesh"] == it["n"]["mesh"] for it in M2.items))
gone = {x["id"]: x for x in M2.parts["omitted"]}
check("... its parts are listed as joined, a group that lost all its members is gone", all(gone[x]["why"] == "joined into finished_tool-1" and gone[x]["by"] == "model_fixes" for x in PIECES)
      and all(g["members"] for g in M2.parts["groups"]) and (not GROUP or GROUP["id"] not in [g["id"] for g in M2.parts["groups"]]))
sm = state(w)
c, o = run(w)
check("... run twice: the same bytes", c == 0 and state(w) == sm, o)
put(w, [{"fix": "move", "units": PIECES[:1], "shift": {"vector": [0, 0, 1]}, "why": "test"}, JOIN, {"fix": "move", "units": ["finished_tool-1"], "shift": {"vector": [5, 0, 0]}, "why": "test"}])
c, o = run(w)
hi1 = np.max([np.array(M0.item(x)["u"]["box"][1]) + ([0, 0, 1] if x == PIECES[0] else [0, 0, 0]) for x in PIECES], 0) + [5, 0, 0]
check("... a part moved before it is joined, and the whole moved after", c == 0 and np.allclose(load(w)[0].item("finished_tool-1")["u"]["box"][1], hi1, atol=1e-3), (c, o))
sm = state(w)
for name, fx in (("one part only", dict(JOIN, units=PIECES[:1])), ("a part that is not there", dict(JOIN, units=PIECES[:1] + ["nothing-1"])), ("the same part twice", dict(JOIN, units=PIECES[:1] * 2)),
                 ("an id that is taken", dict(JOIN, id=M0.ids()[-1])), ("an id without a number", dict(JOIN, id="finished")), ("no file name", {k: v for k, v in JOIN.items() if k != "file"})):
    put(w, [fx])
    c, o = run(w)
    check("refused with exit 2, nothing written: join, " + name, c == 2 and state(w) == sm and "NOTHING WAS WRITTEN" in o and "Traceback" not in o, (c, o))
c, o = run(w, "--undo")
check("--undo brings the parts back", c == 0 and model_only(state(w)) == model_only(base), (c, o))

print("\n%d ok, %d failed" % (OK, BAD))
sys.exit(1 if BAD else 0)
