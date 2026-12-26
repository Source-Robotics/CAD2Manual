"""Give the parts of a manual the names of their print files, found by geometry.

A CAD file is often called "Part7" or "cover_new_2" while the file people print is called "Motor_cover.STL". This
tool compares every STL and STEP file of the folders you give with every part of the model and says which are the same thing.

usage: python match_names.py <work_dir> <folder with print files> [more folders] [--write]
  reads   <work_dir>/model/parts.json and model.glb, <work_dir>/review/rules.json, the .stl, .step and .stp files below the folders
  prints  sure            the part and the file are the same shape: the name the part gets
          near misses     nearly the same: what differs. Another revision? Nothing is written for these
          not decided     several files with different names are one part, or one file is several parts: you say which
          mirror images   the file is the part seen in a mirror (a left and a right version): not a match
          files without a part in the model, and parts that look printed and have no file
  --write adds a "name" rule per sure match to <work_dir>/review/rules.json (made when it is not there). Every rule and every
          character that is in the file stays as it is. A part that has a "name" rule already is left alone. Run plan_steps.py
          afterwards: the names then stand in the steps.
exit code 0: done. 2: nothing was compared or written, and the message says why.

How two shapes are compared: volume, surface and the three radii of gyration do not depend on how a file is turned, so they
sort out what cannot be the same. What is left is laid on the part (centre on centre, principal axes on principal axes; round
things are turned until their features meet) once as it is and once as its mirror image, and the volume that is not in both is
measured. Divided by the surface that is how far the two surfaces are apart on average. A STEP file and an STL file of one part
differ a little (flat triangles on round faces), everywhere and by some hundredths of a millimetre; a revision differs in one
place by more: a wider hole, a rib. So they are the same when the average is under SAME_MM and no single piece of what differs is
thicker than SPOT_MM, and the file as it is fits at least as well as its mirror image.

One CAD file that is in the model several times, with as many print files of the same shape ("lid_left", "lid_right"):
each file goes to the one instance that sits next to a part with the same word in its name (the lid next to "sleeve_right"),
the last file to the last instance. When the words do not tell them apart they are listed under "not decided".
"""
import argparse
import json
import multiprocessing
import os
import re
import struct
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cad_common as cc    # noqa: E402
from plan_steps import HARDWARE, Refused, Rules, cap, clean_name, correct_kind, good, load_glb, load_parts, mesh_of, to_manifold, unit_label, weld    # noqa: E402

SAME_MM = 0.04          # the surfaces of a part and its print file, mean distance
SPOT_MM = 0.15          # the thickest single piece of what is not in both ...
SPOT_MM3 = 2.0          # ... when it is bigger than this
CLOSER = 4.0            # of two shapes that both fit, one is the match when the other is this many times further off ...
NOISE = 0.03            # ... and by more than the triangles of a file account for (mm)
NEAR_VOLUME = 0.12      # a near miss: volume within 12 %, ...
NEAR_SIZE = 0.06        # ... radii of gyration within 6 %
ROUND = 0.012           # two principal radii closer than this: the shape has no direction of its own there
BIG_STEP = 24           # a STEP file with more bodies than this is a whole assembly, not one print
SKIP_KINDS = set(HARDWARE) | {"bearing", "belt"}                # never printed
BOUGHT = {"motor", "pcb", "sensor", "device"}
SAMPLES = 24000
WORKERS = 4


def say(text=""):
    print(text, flush=True)


# ====================================================================== shapes
def read_stl(path):
    """-> (points, triangles) of a binary or an ASCII STL file."""
    with open(path, "rb") as f:
        data = f.read()
    n = struct.unpack_from("<I", data, 80)[0] if len(data) >= 84 else -1
    if n > 0 and 84 + 50 * n <= len(data) and not (data[:5].lower() == b"solid" and 84 + 50 * n != len(data)):
        rec = np.frombuffer(data, np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]), n, 84)
        p = rec["v"].reshape(-1, 3).astype(np.float64)
    else:
        rows = re.findall(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)", data)
        if not rows or len(rows) % 3:
            raise ValueError("it holds no triangles")
        p = np.array(rows, dtype=np.float64)
    if not np.isfinite(p).all():
        raise ValueError("it holds numbers that are not numbers")
    return p, np.arange(len(p)).reshape(-1, 3)


def read_step(path):
    """-> (points, triangles) in mm of everything in a STEP file."""
    from OCP.BRep import BRep_Tool
    from OCP.BRepMesh import BRepMesh_IncrementalMesh
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.STEPControl import STEPControl_Reader
    from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED, TopAbs_SOLID
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopLoc import TopLoc_Location
    from OCP.TopoDS import TopoDS
    as_face = getattr(TopoDS, "Face_s", None) or TopoDS.Face      # the name changed between versions of the library
    r = STEPControl_Reader()
    if r.ReadFile(path) != IFSelect_RetDone:
        raise ValueError("it is not a STEP file that can be read")
    r.TransferRoots()
    shape = r.OneShape()
    if shape.IsNull():
        raise ValueError("it holds no shape")
    n, ex = 0, TopExp_Explorer(shape, TopAbs_SOLID)
    while ex.More():
        n += 1
        ex.Next()
    if n > BIG_STEP:
        raise ValueError("it holds %d bodies: a whole assembly, not one printed part" % n)
    if n == 0:
        raise ValueError("it holds surfaces only, no solid body")
    BRepMesh_IncrementalMesh(shape, 0.05, False, 0.2, True)
    ps, ts, base = [], [], 0
    ex = TopExp_Explorer(shape, TopAbs_FACE)
    while ex.More():
        face = as_face(ex.Current())
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is not None:
            tr = loc.Transformation()
            pts = [tri.Node(i).Transformed(tr) for i in range(1, tri.NbNodes() + 1)]
            ps.append(np.array([(q.X(), q.Y(), q.Z()) for q in pts]))
            t = np.array([tri.Triangle(i).Get() for i in range(1, tri.NbTriangles() + 1)], dtype=np.int64) - 1
            ts.append((t[:, ::-1] if face.Orientation() == TopAbs_REVERSED else t) + base)
            base += len(pts)
        ex.Next()
    return np.vstack(ps), np.vstack(ts)


class Shape:
    """A body by what does not depend on how its file is turned: volume, surface, radii of gyration; moved so that its
    centre is at 0 and its principal axes are x (longest), y, z. `solid` is made only when it is compared."""

    def __init__(self, p, tri):
        a, b, c = p[tri[:, 0]], p[tri[:, 1]], p[tri[:, 2]]
        self.p, self.tri = p, tri
        o = p.mean(axis=0)
        a, b, c = a - o, b - o, c - o
        n = np.cross(b - a, c - a)
        self.area = float(0.5 * np.linalg.norm(n, axis=1).sum())
        v = np.einsum("ij,ij->i", a, np.cross(b, c)) / 6.0
        vol = float(v.sum())
        if abs(vol) < 1e-6:
            raise ValueError("it holds no solid body (its volume is 0)")
        self.flip = vol < 0                                 # written inside out
        v, self.vol = v / vol, abs(vol)
        s = a + b + c
        mid = (v[:, None] * s).sum(axis=0) / 4.0
        m = (np.einsum("i,ij,ik->jk", v, s, s) + sum(np.einsum("i,ij,ik->jk", v, x, x) for x in (a, b, c))) / 20.0 - np.outer(mid, mid)
        w, e = np.linalg.eigh(m)
        order = np.argsort(-w)
        self.radii = np.sqrt(np.maximum(w[order], 0.0))
        self.centre, self.axes = o + mid, e[:, order]
        if np.linalg.det(self.axes) < 0:
            self.axes[:, 2] *= -1
        box = p @ self.axes
        self.size = np.ptp(box, axis=0)
        self._solid = self._bins = None

    def own(self):
        return (self.p - self.centre) @ self.axes

    def raw(self):
        return self.own(), self.tri[:, ::-1] if self.flip else self.tri

    def solid(self):
        if self._solid is None:
            self.take(lighter(self.raw()))
        return self._solid

    def take(self, light):
        self._solid = to_manifold(*light) if light is not None else False

    def surface(self):
        """Points spread evenly over the surface, always the same ones for the same file."""
        q = self.own()
        a, b, c = q[self.tri[:, 0]], q[self.tri[:, 1]], q[self.tri[:, 2]]
        w = np.linalg.norm(np.cross(b - a, c - a), axis=1)
        rng = np.random.default_rng(1)
        i = np.searchsorted(np.cumsum(w), rng.random(SAMPLES) * w.sum()).clip(0, len(w) - 1)
        r1, r2 = np.sqrt(rng.random((SAMPLES, 1))), rng.random((SAMPLES, 1))
        return (1 - r1) * a[i] + r1 * (1 - r2) * b[i] + r1 * r2 * c[i]


def lighter(raw):
    """The closed solid of a mesh with as few triangles as describe it to 0.01 mm -> (points, triangles), or None when it does not
    close. The slowest part of the comparison for a file with half a million triangles, so it runs in processes of its own."""
    q, t = weld(*raw)
    man = to_manifold(q, t)
    if not good(man) or man.volume() <= 0:
        return None
    if man.num_tri() > 20000:
        s = man.simplify(0.01)
        man = s if good(s) and abs(s.volume() - man.volume()) < 0.002 * man.volume() else man
    q, t = mesh_of(man)
    return (q, t) if good(to_manifold(q, t)) else None


def make_solids(shapes):
    """The solids of the shapes that will be compared, the big ones side by side."""
    todo = sorted((x for x in shapes if x._solid is None), key=lambda x: -len(x.tri))
    big = [x for x in todo if len(x.tri) > 100000]
    if len(big) > 1:
        with multiprocessing.Pool(min(WORKERS, len(big))) as pool:
            for x, light in zip(big, pool.imap(lighter, [x.raw() for x in big])):
                x.take(light)
    for x in todo:
        x.solid()


def turned(sa, sb, axis):
    """For shapes that are round about one of their axes: the ways to lay b on a, turned about that axis until the features
    meet. -> list of 3x3 matrices, some of them mirroring"""
    u, v = [i for i in range(3) if i != axis]
    n_t, n_r, n_z = 720, 6, 8
    pa, pb = sa.surface(), sb.surface()
    top = max(np.hypot(pa[:, u], pa[:, v]).max(), 1e-9) * 1.0001
    high = max(np.abs(pa[:, axis]).max(), 1e-9) * 1.0001

    def bins(p):
        t = (np.arctan2(p[:, v], p[:, u]) / (2 * np.pi) % 1.0 * n_t).astype(int) % n_t
        r = (np.hypot(p[:, u], p[:, v]) / top * n_r).astype(int).clip(0, n_r - 1)
        z = ((p[:, axis] / high + 1) / 2 * n_z).astype(int).clip(0, n_z - 1)
        h = np.zeros((n_r * n_z, n_t))
        np.add.at(h, (r * n_z + z, t), 1.0)
        h = np.apply_along_axis(lambda x: np.convolve(np.r_[x[-2:], x, x[:2]], [1, 2, 3, 2, 1], "valid"), 1, h)
        return np.fft.rfft(h - h.mean(axis=1, keepdims=True), axis=1)
    fa, out = bins(pa), []
    for up in (1.0, -1.0):
        for side in (1.0, -1.0):
            f = np.eye(3)
            f[axis, axis], f[v, v] = up, side
            corr = np.fft.irfft((fa * np.conj(bins(pb @ f.T))).sum(axis=0), n_t)
            for k in {int(np.argmax(corr))} | {int((np.argmax(corr) + n_t // 2) % n_t)}:
                t = 2 * np.pi * k / n_t
                rot = np.eye(3)
                rot[u, u], rot[v, v], rot[v, u], rot[u, v] = np.cos(t), np.cos(t), np.sin(t), -np.sin(t)
                out.append(rot @ f)
    return out


def compare(a, b):
    """Lay print file b on part a. -> {"same": how far the surfaces are apart on average (mm), "mirror": the same for the mirror
    image of b, "share": the share of the volume that is not in both, "spot": (thickness mm, volume mm3) of the thickest piece of
    that, "size": what the outer size differs by along the axes of the part}. "same" is None when the triangles of one of them do
    not close (then volume, surface and radii have to do)."""
    flat = np.abs(a.radii[:2] - a.radii[1:]) < ROUND * a.radii[0]
    ways = [np.diag([x, y, z]) for x in (1.0, -1.0) for y in (1.0, -1.0) for z in (1.0, -1.0)]
    if flat.all():                                          # a cube, a ball: every axis on every other
        ways = [np.eye(3)[list(o)] @ w for o in ((0, 1, 2), (0, 2, 1), (1, 0, 2), (1, 2, 0), (2, 0, 1), (2, 1, 0)) for w in ways]
    elif flat.any():
        ways = turned(a, b, 2 if flat[0] else 0) + ways
    out = {"same": None, "mirror": None, "share": None, "spot": (0.0, 0.0), "size": np.abs(a.size - b.size)}
    sa, sb = a.solid(), b.solid()
    if sa is False or sb is False:
        return out
    va, vb = sa.volume(), sb.volume()
    best = {}

    def off(w):
        moved = sb.transform(np.hstack([w, np.zeros((3, 1))]))
        d = max(0.0, float(va + vb - 2.0 * (sa ^ moved).volume())) / a.area
        key = "same" if np.linalg.det(w) > 0 else "mirror"
        if key not in best or d < best[key][0]:
            best[key] = (d, w, moved)
        return d
    for w in ways:
        off(w)
        if len(best) == 2 and best["same"][0] < 0.001:
            break                                           # it fits: nothing can fit better
    if flat.any() and not flat.all():                       # the turn was found to half a degree: now closer
        k = 2 if flat[0] else 0
        u, v = [i for i in range(3) if i != k]
        for key in list(best):
            for deg in (0.25, 0.12, 0.06):
                for sign in (1.0, -1.0):
                    t, rot = np.radians(sign * deg), np.eye(3)
                    rot[u, u], rot[v, v], rot[v, u], rot[u, v] = np.cos(t), np.cos(t), np.sin(t), -np.sin(t)
                    off(rot @ best[key][1])
    d, w, moved = best["same"]
    box, mine = moved.bounding_box(), sa.bounding_box()
    out["size"] = np.abs((np.array(box[3:]) - np.array(box[:3])) - (np.array(mine[3:]) - np.array(mine[:3])))
    out["same"], out["mirror"], out["share"] = d, best["mirror"][0], d * a.area / max(va, vb)
    if d < 4.0 * SAME_MM:
        for rest in (sa - moved, moved - sa):
            for piece in rest.decompose():
                if piece.volume() > SPOT_MM3:
                    out["spot"] = max(out["spot"], (2.0 * piece.volume() / piece.surface_area(), piece.volume()))
    return out


# ====================================================================== the model and the files
def model_parts(work):
    """The parts of the model that can be printed, one entry per CAD file and shape."""
    parts = load_parts(work)
    for u in parts["units"]:
        if u["kind"] == "bearing":                          # "bearing_plate" is a plate
            u["kind"] = correct_kind(u, None)[0]
    meshes, nodes = load_glb(os.path.join(work, "model", "model.glb"))
    out, box = {}, {}
    for u in parts["units"]:
        if u["id"] not in nodes:
            continue
        m = np.array(u["matrix"], dtype=np.float64).reshape(4, 4)
        p = meshes[nodes[u["id"]]][0]
        lo, hi = p.min(axis=0), p.max(axis=0)
        corner = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]) @ m[:3, :3].T + m[:3, 3]
        box[u["id"]] = (corner.min(axis=0), corner.max(axis=0), u["file"], u["kind"])
        if u["kind"] in SKIP_KINDS:
            continue
        e = out.setdefault((u["file"], nodes[u["id"]]), {"file": u["file"], "kind": u["kind"], "units": [],
                                                         "label": cap(unit_label(u["file"], u["kind"]))})
        e["units"].append(u["id"])
    rows, bad = [], []
    for (f, mi), e in sorted(out.items()):
        try:
            e["shape"] = Shape(*meshes[mi])
            rows.append(e)
        except ValueError as err:
            bad.append("%s (%s)" % (clean_name(f), err))
    same = []                                               # one file with a mesh per instance: one part all the same
    for e in rows:
        a = e["shape"]
        o = next((o for o in same if o["file"] == e["file"] and abs(o["shape"].vol - a.vol) < 1e-3 * a.vol
                  and abs(o["shape"].area - a.area) < 1e-3 * a.area and np.abs(o["shape"].radii - a.radii).max() < 1e-3 * a.radii[0]), None)
        if o is None:
            same.append(e)
        else:
            o["units"] += e["units"]
    rows, n_shapes = same, {}
    for e in rows:
        n_shapes[e["file"]] = n_shapes.get(e["file"], 0) + 1
    for e in rows:
        e["one_shape"] = n_shapes[e["file"]] == 1           # else a rule for the CAD file would name other shapes too
    clean = [clean_name(f) for f in n_shapes]
    for e in rows:                                          # "Part1" and "Part1^Frame" are two files
        e["called"] = clean_name(e["file"]) if clean.count(clean_name(e["file"])) == 1 else e["file"]
    return parts, rows, bad, box


def print_files(folders):
    """Every STL and STEP file below the folders. -> (files with their shape, files that cannot be used, number of files of other kinds)"""
    found, bad, other = [], [], 0
    for folder in folders:
        root = os.path.abspath(folder)
        for here, dirs, files in os.walk(root):
            dirs.sort()
            for fn in sorted(files):
                ext = os.path.splitext(fn)[1].lower()
                if ext not in (".stl", ".step", ".stp"):
                    other += ext in (".3mf", ".obj", ".amf")
                    continue
                path = os.path.join(here, fn)
                rel = os.path.relpath(path, root).replace("\\", "/")
                if len(folders) > 1:
                    rel = os.path.basename(root) + "/" + rel
                try:
                    found.append({"path": path, "rel": rel, "stem": os.path.splitext(fn)[0], "shape": Shape(*(read_stl if ext == ".stl" else read_step)(path))})
                except (ValueError, OSError, struct.error) as err:
                    bad.append("%s: %s" % (rel, err))
    return found, bad, other


COPY = re.compile(r"(?<=\S)\s*\(\d{1,2}\)$")


def name_of(stem):
    """What the manual calls a part after its print file: "motor_pulley_20t" -> "Motor pulley 20t". The "(1)" a
    browser puts behind a file it has loaded before is no part of the name."""
    n = " ".join(re.sub(r"[_\s]+", " ", COPY.sub("", stem)).split())
    return n[:1].upper() + n[1:]


def key_of(stem):
    return re.sub(r"[^a-z0-9]+", "", COPY.sub("", stem).lower())


def words_of(text):
    return {w for w in re.split(r"[^a-z0-9]+", re.sub(r"([a-z])([A-Z])", r"\1 \2", text).lower()) if w}


# ====================================================================== who is who
def match(parts, files):
    """Sets on every part "hits": [(share that differs, file)], on every file the same: "hits"; -> (near misses, mirror images)"""
    near, mirrored, pairs = [], [], []
    for x in parts + files:
        x["hits"] = []
    for e in parts:
        for f in files:
            a, b = e["shape"], f["shape"]
            dv = (b.vol - a.vol) / max(a.vol, b.vol)
            dr = np.abs(a.radii - b.radii).max() / a.radii[0]
            if abs(dv) <= NEAR_VOLUME and dr <= NEAR_SIZE:
                pairs.append((e, f, dv, dr))
    make_solids(list({id(x["shape"]): x["shape"] for pair in pairs for x in pair[:2]}.values()))
    for e, f, dv, dr in pairs:
        a, b = e["shape"], f["shape"]
        c = compare(a, b)
        da = (b.area - a.area) / max(a.area, b.area)
        if c["same"] is None:                               # triangles that do not close: by the numbers alone
            fits, off = abs(dv) < 0.004 and abs(da) < 0.01 and dr < 0.003, abs(dv) + abs(da)
        else:
            fits, off = c["same"] < SAME_MM and c["spot"][0] < SPOT_MM, c["same"]
        info = dict(c, part=e, file=f, dv=dv, da=da, off=off)
        if c["mirror"] is not None and c["same"] > max(2.0 * c["mirror"], c["mirror"] + 0.5 * NOISE):
            mirrored.append(info)
        elif fits:
            e["hits"].append(info)
            f["hits"].append(info)
        else:
            near.append(info)
    # of two that fit, the one that is clearly closer: another revision that differs by a hole is not the same part
    dropped = []
    for x in parts + files:
        if len(x["hits"]) > 1:
            best = min(h["off"] for h in x["hits"])
            dropped += [h for h in x["hits"] if h["off"] > max(CLOSER * best, best + NOISE)]
    for h in {id(h): h for h in dropped}.values():
        for x in (h["part"], h["file"]):
            if any(o is h for o in x["hits"]):
                x["hits"] = [o for o in x["hits"] if o is not h]
        near.append(h)
    near = [h for h in near if not h["file"]["hits"] and not h["part"]["hits"] and (h["share"] is None or h["share"] < 0.35)]
    return near, mirrored


def by_neighbours(e, names, box):
    """Several files of one shape for the instances of one CAD file, told apart by what each instance sits next to.
    `names`: name -> its files. -> {unit: (name, why)} or None"""
    units = e["units"]
    if len(units) != len(names) or len(units) < 2:
        return None
    word = {n: set.union(*(words_of(f["stem"]) for f in fs)) for n, fs in names.items()}
    common = set.intersection(*word.values())
    beside = {}
    for u in units:
        lo, hi = box[u][0] - 1.0, box[u][1] + 1.0
        beside[u] = [(set(words_of(clean_name(o[2]))), clean_name(o[2])) for i, o in box.items()
                     if i not in units and o[3] not in SKIP_KINDS and np.all(o[0] <= hi) and np.all(o[1] >= lo)]
    out, left_u, left_n = {}, list(units), list(names)
    for n in list(left_n):
        own = word[n] - common
        at = {u: next((clean for ws, clean in beside[u] if ws & own), None) for u in units}
        hit = [u for u in units if at[u]]
        if len(hit) == 1 and hit[0] in left_u:
            out[hit[0]] = (n, "it sits next to %s" % at[hit[0]])
            left_u.remove(hit[0])
            left_n.remove(n)
    if len(left_u) == 1 and out:
        out[left_u[0]] = (left_n[0], "the only one left of %d of the same shape" % len(units))
        left_u = []
    return None if left_u else out


def decide(parts, box):
    """-> (sure: [{"part", "units" or None, "name", "files", "how", "open"}], not decided: [sentence])"""
    sure, open_ = [], []
    several = set()
    for e in parts:                                         # one file that is several parts of the CAD
        for h in e["hits"]:
            f = h["file"]
            if len(f["hits"]) > 1 and id(f) not in several:
                several.add(id(f))
                open_.append("%s is %d different parts of the model: %s" % (f["rel"], len(f["hits"]), ", ".join(x["part"]["called"] for x in f["hits"])))
    for e in parts:
        hits = [h for h in e["hits"] if id(h["file"]) not in several]
        if not hits:
            continue
        names = {}
        for h in sorted(hits, key=lambda h: h["file"]["rel"]):
            names.setdefault(key_of(h["file"]["stem"]), []).append(h["file"])
        unsure = any(h["same"] is None for h in hits)
        if len(names) == 1:
            fs = next(iter(names.values()))
            stem = max((f["stem"] for f in fs), key=lambda s: (len(re.findall(r"[_\s]", s)), s))      # "base_plate" rather than "baseplate"
            sure.append({"part": e, "units": None if e["one_shape"] else e["units"], "name": name_of(stem), "files": fs, "how": "", "open": unsure})
            continue
        told = by_neighbours(e, names, box)
        if told is None:
            open_.append("%s is the same shape as %d files with different names: %s%s" % (
                e["called"], len(hits), ", ".join(h["file"]["rel"] for h in hits), " (it is in the model %d times)" % len(e["units"]) if len(e["units"]) > 1 else ""))
            continue
        for u in e["units"]:
            n, why = told[u]
            sure.append({"part": e, "units": [u], "name": name_of(names[n][0]["stem"]), "files": names[n], "how": why, "open": unsure})
    return sure, open_


# ====================================================================== rules.json
def read_rules(path):
    """-> (text of the file or None, its rules). A file that cannot be read is never written over."""
    if not os.path.exists(path):
        return None, []
    with open(path, encoding="utf-8", newline="") as f:
        text = f.read()
    try:
        doc = json.loads(text.lstrip("\ufeff"))
        rules = doc["rules"]
        assert isinstance(rules, list)
    except (ValueError, KeyError, TypeError, AssertionError):
        raise Refused("%s is not a rules file that can be read ({\"version\": 1, \"rules\": [...]}): repair it first, nothing was written" % path)
    return text, rules


def names_in(rules, parts):
    """unit id -> the name a rule of the file gives it, read the way the planner reads the rules."""
    book, out = Rules(parts), {}
    for r in rules:
        if isinstance(r, dict) and r.get("rule") == "name" and str(r.get("name") or "").strip():
            for u in book.units_of(r.get("unit") or r.get("file") or r.get("part")):
                out[u] = str(r["name"])
    return out


def end_of_rules(text):
    """Where the list "rules" of the file starts and ends: the places of its [ and ]."""
    depth, i, key, start = 0, 0, None, None
    while i < len(text):
        c = text[i]
        if c == '"':
            j = i + 1
            while text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            if depth == 1 and start is None and re.match(r"\s*:", text[j + 1:]):
                key = json.loads(text[i:j + 1])
            i = j
        elif c in "[{":
            depth += 1
            if c == "[" and depth == 2 and key == "rules" and start is None:
                start = i
        elif c in "]}":
            depth -= 1
            if start is not None and depth == 1 and c == "]":
                return start, i
        i += 1
    raise Refused("the list \"rules\" was not found in review/rules.json: nothing was written")


def add_rules(path, text, new):
    """Put the new rules at the end of the list, written the way the file is written, and touch nothing else."""
    if text is None:
        out = json.dumps({"version": 1, "rules": new}, indent=1, ensure_ascii=False) + "\n"
    else:
        nl = "\r\n" if "\r\n" in text else "\n"
        a, z = end_of_rules(text)
        inside = text[a + 1:z]
        first = re.match(r"(\s*)\{(\s*)", inside)
        lead = first.group(1) if first and "\n" in first.group(1) else nl + "  "
        tail = inside[len(inside.rstrip()):] if first else nl + " "
        if first and "\n" not in first.group(2):            # one rule per line
            put = [json.dumps(r, ensure_ascii=False) for r in new]
        else:
            deep = first.group(2) if first else nl + "   "
            put = ["{" + ",".join(deep + json.dumps(k) + ": " + json.dumps(v, ensure_ascii=False) for k, v in r.items()) + lead + "}" for r in new]
        body = inside.rstrip()
        out = text[:a + 1] + body + "".join(("," if body or i else "") + lead + r for i, r in enumerate(put)) + (tail if "\n" in tail else lead[:-1] or nl) + text[z:]
    old = json.loads(text.lstrip("\ufeff")) if text is not None else {"version": 1, "rules": []}
    now = json.loads(out.lstrip("\ufeff"))
    if now["rules"] != old["rules"] + new or {k: v for k, v in now.items() if k != "rules"} != {k: v for k, v in old.items() if k != "rules"}:
        raise Refused("the new rules could not be put into %s without changing what is there: nothing was written" % path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8", newline="") as f:
        f.write(out)
    cc.swap_in(path + ".tmp", path)


# ====================================================================== main
def pct(x):
    return ("%.1f %%" if abs(x) >= 0.001 else "%.2f %%") % (100.0 * x)


def differs(h):
    """What a near miss differs in, as a person would say it."""
    out = []
    a, b = h["part"]["shape"], h["file"]["shape"]
    big = float(h["size"].max())
    out.append("the same outer size" if big < 0.3 else "%s mm instead of %s mm" % (" x ".join("%.1f" % x for x in b.size), " x ".join("%.1f" % x for x in a.size)))
    out.append("the same volume" if abs(h["dv"]) < 0.002 else "volume %s %s" % (pct(abs(h["dv"])), "more" if h["dv"] > 0 else "less"))
    if h["same"] is not None:
        out.append("%s of the volume is not in both" % pct(h["share"]) if h["spot"][0] < SPOT_MM or h["same"] >= SAME_MM else
                   "one place of %.0f mm3 is up to %.1f mm different" % (h["spot"][1], h["spot"][0]))
    return ", ".join(out)


def run(args):
    for folder in args.folders:
        if not os.path.isdir(folder):
            raise Refused("%s is not a folder: give the folder that holds the STL or STEP files" % folder)
    t0 = time.perf_counter()
    rules_path = os.path.join(args.work, "review", "rules.json")
    text, rules = read_rules(rules_path)
    doc, parts, bad_parts, box = model_parts(args.work)
    named = names_in(rules, doc)
    files, bad_files, other = print_files(args.folders)
    if not files:
        raise Refused("no STL or STEP file that can be read is below %s" % ", ".join(args.folders) + ("; " + "; ".join(bad_files[:3]) if bad_files else ""))
    say("%d parts of the model (screws, bearings and belts left out), %d print files" % (len(parts), len(files)))
    near, mirrored = match(parts, files)
    sure, open_ = decide(parts, box)

    new, kept, right = [], 0, 0
    say("\nSURE (%d)" % len(sure))
    for m in sorted(sure, key=lambda m: m["files"][0]["rel"].lower()):
        e = m["part"]
        units = m["units"] or e["units"]
        who = e["called"] if m["units"] is None else ", ".join(m["units"])
        had = sorted({named[u] for u in units if u in named})
        todo = [u for u in units if u not in named]
        note = [m["how"]] if m["how"] else []
        if m["open"]:
            note.append("its triangles do not close: judged by volume, surface and radii only, so a mirror image would look the same")
        if had:
            kept += 1
            note.append("has a name rule: %s%s" % (", ".join(had), "" if [key_of(x) for x in had] == [key_of(m["name"])] else " (another name: left as it is)"))
        elif e["label"].lower() == m["name"].lower():
            right += 1
            note.append("the manual calls it so already")
            todo = []
        if todo and not m["open"]:
            why = "the printed part is named after its print file %s: the same shape%s" % (m["files"][0]["rel"], " (%s)" % m["how"] if m["how"] else "")
            for ref in ([{"file": e["file"]}] if m["units"] is None and not had else [{"unit": u} for u in todo]):
                new.append(dict({"rule": "name"}, **ref, name=m["name"], why=why))
        say("  %-36s -> %-34s %s%s" % (who[:60], m["name"], " = ".join(f["rel"] for f in m["files"]), "   [%s]" % "; ".join(note) if note else ""))
    if near:
        say("\nNEAR MISSES (%d): nothing is written for these; another revision?" % len(near))
        for h in sorted(near, key=lambda h: h["off"]):
            had = next((named[u] for u in h["part"]["units"] if u in named), None)
            say("  %-36s ~  %-34s %s: %s%s" % (h["part"]["called"][:60], name_of(h["file"]["stem"]), h["file"]["rel"], differs(h),
                                               "   [has a name rule: %s]" % had if had is not None else ""))
    if mirrored:
        say("\nMIRROR IMAGES (%d): not the part of the model but the part for the other hand" % len(mirrored))
        for h in mirrored:
            say("  %-36s |  %s%s" % (h["part"]["called"][:60], h["file"]["rel"], "" if h["mirror"] < SAME_MM else "  (and not exactly its mirror image: another revision too)"))
    if open_:
        say("\nNOT DECIDED (%d): say which it is with a \"name\" rule in review/rules.json" % len(open_))
        for x in open_:
            say("  " + x)
    seen = {id(f) for m in sure for f in m["files"]} | {id(h["file"]) for h in near + mirrored} | {id(h["file"]) for e in parts for h in e["hits"]}
    lone = [f["rel"] for f in files if id(f) not in seen]
    if lone:
        say("\nPRINT FILES WITH NO PART IN THE MODEL (%d)" % len(lone))
        for x in lone:
            say("  " + x)
    got = {id(m["part"]) for m in sure} | {id(h["part"]) for h in near + mirrored} | {id(e) for e in parts if e["hits"]}
    without = [e for e in parts if id(e) not in got and e["kind"] not in BOUGHT and not re.search(r"\.(step|stp|igs|iges)$", e["file"], re.I)]
    if without:
        say("\nPARTS THAT LOOK PRINTED AND HAVE NO FILE (%d)" % len(without))
        for e in without:
            say("  %-36s %s" % (e["called"][:60], next((named[u] for u in e["units"] if u in named), e["label"])))
    for x in bad_files:
        say("\nnot used: %s" % x)
    for x in bad_parts:
        say("\nnot compared: the part %s" % x)
    if other:
        say("\n%d 3MF, OBJ or AMF files were not read: only STL and STEP files are compared" % other)

    say("")
    if not args.write:
        say("nothing written; --write would add %d name rules (%d parts have one already, %d are called so without one)" % (len(new), kept, right))
    elif new:
        add_rules(rules_path, text, new)
        say("wrote %d name rules to %s (%d parts had one already and were left alone). Run plan_steps.py now" % (len(new), rules_path, kept))
    else:
        say("nothing to write: %s" % ("every part that was matched has its name already" if sure else "no sure match"))
    say("%.0f s" % (time.perf_counter() - t0))


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description="Name the parts of a manual after their print files, found by geometry.")
    ap.add_argument("work", help="the work folder with model/parts.json and model/model.glb")
    ap.add_argument("folders", nargs="+", help="folders with the STL or STEP files that are printed")
    ap.add_argument("--write", action="store_true", help="add a \"name\" rule per sure match to <work>/review/rules.json")
    args = ap.parse_args()
    try:
        run(args)
    except Refused as e:
        print("match_names: %s" % e, file=sys.stderr, flush=True)
        sys.exit(2)


if __name__ == "__main__":
    main()
