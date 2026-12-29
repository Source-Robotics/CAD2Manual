"""Correct the extracted model: move, replace, remove, join, add or colour units, from the list in review/model_fixes.json.

The CAD is sometimes wrong where the owner knows better (a screw drawn in the wrong hole, the short motor
where the long one belongs). The extraction is never edited by hand: the corrections are DATA, in
<work>/review/model_fixes.json, and this tool applies them to an untouched copy of the extraction.

Reads  <work>/review/model_fixes.json      { "version": 1, "fixes": [ { "fix": "<kind>", ..., "why": "..." } ] }
       <work>/model/as-extracted/          model.glb and parts.json exactly as build_model.py wrote them. Made
                                           on the first run from <work>/model, never changed afterwards
Writes <work>/model/model.glb, parts.json  rebuilt from as-extracted/ with every fix applied, in list order
       <work>/model/model_fixes_report.json  what every fix did and what was measured (also printed)

usage: python patch_model.py <work_dir> [--check] [--undo] [--fixes <file>]
  --check   report only, write nothing (not even as-extracted/)
  --undo    put the extraction back (the fixes file is not read, and it stays where it is: the next plain run
            applies it again)
  --fixes   take this file as the work folder's fixes: once its fixes are applied it is copied to
            <work>/review/model_fixes.json (a different file that was there is kept as model_fixes.json.bak),
            so that later runs without --fixes give the same model. With --check nothing is copied.
exit code 0: done. 2: NOTHING was written, the message says which fix cannot be applied and why.

What holds:
  - Running it twice gives the same bytes. Taking a fix out of the list and running again takes the fix back.
    With no fixes file, or an empty list, model.glb and parts.json are the extraction, byte for byte.
  - Unit ids never change. A changed unit may get another "file", "config", "kind", "mesh", "triangles",
    "matrix", "box", "centre"; everything else (group, folder, chapter, treeOrder, pattern, fixed) stays.
    A replaced unit keeps its id although the id is made from the old file's name; it gets "fileExtracted":
    "<the file it had>". Whoever names a part must read "file", never the id.
  - A removed unit leaves "units" (and its group's "members") and is listed under "omitted" as
    { "id", "why": "removed by a correction of the model", "reason": "<the fix's why>", "by": "model_fixes" }.
    ("why" is the same short text for every removed unit, as it is for the components the CAD hides; whoever
    asks the owner about omitted components should leave out the entries with "by": "model_fixes": the owner
    removed those.)
  - An added unit is a copy of an existing unit: same file and geometry, the original's folder, chapter, group,
    kind, pattern and treeOrder, listed directly after the original (and its earlier copies). Its id is the
    original's with the next free instance number of that name ("Screw-5" after "Screw-4", also counting
    omitted components), so the same list always gives the same ids. "id" in the fix may state the id that is
    expected (checked). It gets "copyOf": "<original id>". If the original belongs to a group, the copy joins
    its "members".
    Or it is a part from a mesh file (see "add" with "mesh"): then id, file, kind, chapter come from the fix,
    it gets "addedFrom": "<the mesh file>", and "corrections" lists the file's sha1 under "mesh_files", so a
    changed mesh file changes parts.json (and with it everything that is keyed to the model's bytes).
  - "mates" are left alone, always: an added unit has none, the mates of a removed unit stay and name a unit
    that is gone (the planner skips those), the mates of a moved or replaced unit still hold the points and
    directions of the CAD. The report counts them per fix.
  - A patched parts.json carries "corrections": { "by", "fixes", "extraction" (sha1 of the two kept files),
    "applied": [one line per fix], "units": {"extracted", "now"} }. The extraction carries no such field.
  - The files in <work>/model are replaced, never written into (a hard-linked copy elsewhere keeps its content).
  - A new extraction (build_model.py run again) is noticed: model/ then holds files that are neither the kept
    extraction nor this tool's work, and the tool stops. Delete model/as-extracted/ to keep the new one.
  - Geometry is never invented: "replace" and "add" use meshes that are already in model.glb. The one way to
    bring a part in that the CAD assembly does not hold is "add" with "mesh": an STL or a STEP file the owner
    supplies, kept inside the work folder (a printed part that exists only as a print file, a board from the
    electronics CAD, a bought part from its maker).

THE FIXES. Every fix needs "fix" and "why". Unknown fields are refused (a typo must not pass silently).

  An AXIS is said in one of two ways, wherever a fix wants one:
    { "point": [x, y, z], "direction": [x, y, z] }            CAD millimetres, world coordinates
    { "axis of": "<unit id>" }                                 found from that unit's geometry as it stands when
                                                               the fix is applied: the direction its faces are
                                                               turned around or square to, through the point
                                                               where the normals of its round surfaces meet
        optional  "towards": "<unit id>" | [x, y, z]           which way the axis points: to that unit's centre,
                                                               or along that vector. Without it: so that its
                                                               largest component is positive
        optional  "near": [x, y, z]                            for a part with more than one candidate (a block
                                                               with holes two ways): the one closest to this
    An angle is in degrees and turns the right-handed way about the direction: CLOCKWISE for somebody who
    looks along the direction (with "towards": who looks at that unit), counter-clockwise for somebody who
    sees the arrow pointing at them.

  { "fix": "move", "units": ["<id>", ...],
    "turn":  { "about": <axis>, "angle": 45 },                 optional
    "shift": { "vector": [x, y, z] } | { "along": <axis>, "distance": 20 } }      optional; the turn comes first

  { "fix": "replace", "unit": "<id>", "file": "<CAD file of another unit of this model>",
    "face": { "against": "<unit id>" } | { "towards": "<unit id>" | [x, y, z], "at": "largest" | "end" },
    "axis": <axis>, "like": "<unit id>", "spin": 0, "new axis": { "point": [...], "direction": [...] } }
        The unit gets the geometry of that file (the mesh of the first unit that has it, or of "like") and its
        "file", "config", "kind" with it, so names and parts lists follow. It is placed so that
          - its own axis lies on the old part's axis ("axis": default the old part's own), pointing the same way.
            The new geometry's axis is found like the old one's, and which end is which comes from the two files
            being drawn alike (their own axes within 60 degrees of each other). Where they are not, or where no
            axis is found, "new axis" says it in the new geometry's own coordinates: a point on it, and the
            direction that shall look the way "face" looks (at the unit named, or along the vector). It is taken
            as it stands, whatever way the old file was drawn,
          - the stated face is in the same plane as before. Said in one of two ways:
              "against": the flat face, square to the axis, with which the old part lies against that unit (a
                  motor's mounting face against its gearbox). On the new part it is the flat face that looks the
                  same way at the same distance from that end of the part; the two parts must be alike at that
                  end (two motors of one frame size), else the tool stops and lists the faces it found.
              "towards": on both parts the flat face square to the axis that looks that way and has the largest
                  area (the underside of a screw head), or with "at": "end" the outermost point that way.
                  Mind bodies made of several solids (a motor with end caps): their largest flat face may be
                  an inner one; use "against" for them.
          - it is turned about the axis as little as possible from the old part's own frame, plus "spin" degrees.
            For two files drawn along different axes the start is arbitrary: look at the result and set "spin".

  { "fix": "remove", "unit": "<id>" }            or "units": [...]

  { "fix": "join", "units": ["<id>", ...], "id": "<new unit id>", "file": "<new CAD file name>", "kind": "device" }
        several units become ONE, which keeps their shapes, places and colours: a tool that has a manual of its own
        goes on as one finished piece, and this manual does not build it. The new unit is listed where the first of
        them was, in its folder and chapter, and belongs to no group. The units it is made of leave the model as
        removed ones do ("why": "joined into <new unit id>"); a group that loses all its members goes with them.
        "file" is what the manual makes the part's name from. Rules about the joined units no longer find them.

  { "fix": "colour", "unit": "<id>", "colour": "#rrggbb" | { "like": "<unit id>" } }            or "units": [...]
        the whole unit in one colour, as it is on the screen, or in the colour that covers most of another unit. Its
        shape and its place stay as they are.

  { "fix": "add", "copy": "<id>", "turn": {...}, "shift": {...}, "id": "<expected id>" }
        a copy of the unit, moved from the original's place the same way as "move" says it.

  { "fix": "add", "mesh": "review/extra/<name>.stl" | ".step" | ".stp", "id": "<new unit id>",
    "file": "<new CAD file name>", "kind": "part", "chapter": "<chapter>", "folder": "<folder>",
    "group": "<group id>", "after": "<unit id>",
    "scale": 1, "colour": "#rrggbb" | { "like": "<unit id>" }, "detail": "full" | "light",
    "matrix": [16 numbers, row by row, CAD millimetres]
      or
    "onto": { "unit": "<id>", "face": { "towards": "<unit id>" | [x, y, z], "at": "largest" | "end" },
              "axis": <axis>, "mesh face": { "towards": [x, y, z], "at": "largest" | "end" },
              "mesh axis": { "point": [...], "direction": [...] }, "spin": 0, "gap": 0 } }
        A part that is not in the CAD at all, from an STL file (binary or text) or a STEP file that lies INSIDE
        the work folder. "id", "file" (the manual makes the part's name from it), "kind" and "chapter" are
        required; "folder", "group", "after" (the unit it is listed after; default: the last unit of its
        chapter), "scale" (the file's unit in millimetres: 1000 for metres, 25.4 for inches) and "colour" are
        optional. The size must be one that can be millimetres (between 0.5 mm and the size of the whole model).
        STL: the mesh is checked before anything is written: one or more closed bodies (no holes in the surface,
        no edge used by other than two triangles, outside facing out). It goes into model.glb like every other
        part, in one colour (grey without "colour"); edges sharper than 30 degrees stay sharp, rounder ones are
        shaded smooth.
        STEP: one part or a whole assembly (a board with everything on it); it becomes ONE unit, the way
        build_model.py makes one of an imported assembly: its parts merged by colour, cut into triangles with
        the same settings (0.1 mm, 0.5 rad), shaded with the CAD's own surface normals. The file says its own
        unit, so "scale" is only for a file that says it wrong. It keeps the file's own colours; what has none
        is grey (0.6); "colour" paints all of it in one colour. Bodies need not be closed: the report says
        "closed", or how many are not. A file with a piece missing, or that cannot be read, stops the tool.
        "detail": "light" (STEP only) is for a board that would weigh too much in the page: round edges get half
        as many pieces (1 rad), and every closed body in one colour is simplified, by 0.03 mm at most; copper and
        printed text stay as they are. Nothing is left out. A board with many connectors comes out with
        less than half the triangles and about half the size; beside each other the two look the same.
        Its place: "matrix", or "onto": the mesh's own axis is laid on the axis of that unit ("axis": default
        the unit's own; "mesh axis" in the mesh's own coordinates only when the tool cannot find it), and the
        "mesh face" (the flat face of the mesh that looks along "towards", given in the FILE's own coordinates:
        its mounting face) is laid onto the "face" of the unit, the two looking at each other, "gap" mm apart,
        turned "spin" degrees about the axis.

THE CHECKS, for every unit a fix touched, extraction against result:
    what it shares with every other unit: volume (mm3) and mean thickness of the shared volume (2 x volume /
    surface; a screw in a hole drawn at nominal size reads a few hundredths of a millimetre, a part pushed into a
    wall reads the wall), and which units it touches (surfaces closer than 0.05 mm).
    A copy is compared with its original: "as its original" means it shares the same with the same unit (a
    screw in the next hole of the same pattern: the drawn thread).
  The tool does not judge: a fix that makes an overlap worse is applied and the report says "NEW OVERLAP" or
  "OVERLAP GREW". Read the report. A fix that cannot be applied (unknown unit, no clear axis, no such face, an
  id that is taken) stops the tool before anything is written.

Nothing here starts SolidWorks. Python needs numpy and manifold3d, and OCP when a fix names a STEP file.
"""
import argparse
import copy
import hashlib
import json
import os
import re
import struct
import sys

import numpy as np
import manifold3d as m3

if os.path.dirname(os.path.abspath(__file__)) not in sys.path:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cad_common as cc                         # noqa: E402

KEPT = "as-extracted"
FIXES_FILE = os.path.join("review", "model_fixes.json")
REPORT_FILE = "model_fixes_report.json"
MARK = "corrections"
TOUCH = 0.05            # mm: two units touch when their surfaces are closer than this
SHARED_MIN = 0.01       # mm3: less shared volume than this is not reported
STEP_CHORD, STEP_ANGLE = 0.1, 0.5       # mm, rad: how finely a STEP part is cut into triangles, as build_model.py does it
LIGHT_ANGLE, LIGHT_CUT = 1.0, 0.03      # rad, mm: the same for "detail": "light", and how far simplifying may go
LIGHT_LIKE = 0.94       # cosine: a normal of the CAD further off a simplified triangle than this (20 degrees) is not its own
_CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


class Stop(Exception):
    """A fix or a file that cannot be used: nothing is written."""


# ====================================================================== files
def sha1(data):
    return hashlib.sha1(data).hexdigest()


def read_bytes(path):
    with open(path, "rb") as f:
        return f.read()


def replace_file(path, data):
    """Write beside the file and swap: the old file is never opened for writing (it may be hard-linked)."""
    tmp = path + ".tmp-patch"
    with open(tmp, "wb") as f:
        f.write(data)
    cc.swap_in(tmp, path)


def parse_glb(data):
    if len(data) < 20 or data[:4] != b"glTF":
        raise Stop("model.glb is not a binary glTF file")
    total = struct.unpack_from("<I", data, 8)[0]
    off, js, binc = 12, None, b""
    while off < total:
        ln, typ = struct.unpack_from("<I4s", data, off)
        chunk = data[off + 8: off + 8 + ln]
        if typ == b"JSON":
            js = json.loads(chunk.decode("utf-8"))
        elif typ[:3] == b"BIN":
            binc = chunk
        off += 8 + ln
    if js is None:
        raise Stop("model.glb has no JSON chunk")
    return js, binc


def glb_bytes(js, binc):
    """The same layout build_model.py writes: compact JSON padded with spaces, then the binary chunk as it was."""
    j = json.dumps(js, separators=(",", ":")).encode("utf-8")
    j += b" " * ((-len(j)) % 4)
    return b"".join([struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(j) + 8 + len(binc)),
                     struct.pack("<I4s", len(j), b"JSON"), j, struct.pack("<I4s", len(binc), b"BIN\x00"), binc])


def parts_bytes(parts, newline):
    return json.dumps(parts, indent=1).replace("\n", newline).encode("utf-8")


# ====================================================================== small geometry
def unit3(v, what="direction"):
    v = np.asarray(v, dtype=np.float64).reshape(-1)
    if v.shape != (3,) or not np.all(np.isfinite(v)):
        raise Stop("%s must be three numbers, got %r" % (what, v.tolist()))
    n = float(np.linalg.norm(v))
    if n < 1e-9:
        raise Stop("%s has no length" % what)
    return v / n


def rotation(axis, degrees):
    """3x3 rotation about a unit vector, right-handed."""
    a = np.radians(degrees)
    k = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.eye(3) + np.sin(a) * k + (1 - np.cos(a)) * (k @ k)


def smallest_rotation(a, b):
    """3x3 rotation taking unit vector a to unit vector b by the shortest way."""
    c = float(a @ b)
    if c > 1 - 1e-14:
        return np.eye(3)
    if c < -1 + 1e-12:
        raise Stop("two axes point opposite ways: say which way with \"towards\"")
    v = np.cross(a, b)
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k * (1.0 / (1.0 + c))


def rotation_between(a, b):
    """3x3 rotation taking unit vector a to unit vector b by the shortest way; a half turn when they are opposite."""
    if float(a @ b) > -1 + 1e-12:
        return smallest_rotation(a, b)
    e = np.cross(a, [1.0, 0.0, 0.0] if abs(a[0]) < 0.9 else [0.0, 1.0, 0.0])
    return rotation(e / np.linalg.norm(e), 180.0)


def rigid(rot=None, shift=None, about=None):
    """4x4: turn `rot` about the point `about`, then shift."""
    m = np.eye(4)
    if rot is not None:
        m[:3, :3] = rot
        m[:3, 3] = about - rot @ about
    if shift is not None:
        m[:3, 3] += shift
    return m


def faces(p, tri):
    """-> unit normals, areas, centroids of the triangles that have an area."""
    a, b, c = p[tri[:, 0]], p[tri[:, 1]], p[tri[:, 2]]
    n = np.cross(b - a, c - a)
    ln = np.linalg.norm(n, axis=1)
    ok = ln > 1e-12
    return n[ok] / ln[ok, None], 0.5 * ln[ok], ((a + b + c) / 3.0)[ok]


def mesh_axis(p, tri, near=None, normals=None):
    """The axis of a turned or prismatic part, in the mesh's own coordinates.

    Direction: face normals of such a part are spread evenly around the axis, so two of the three principal
    values of their (area-weighted) spread are equal and the third stands alone: that one is the axis. It is
    then set exactly square to the flat end faces, when there are any.
    Point: the normals of round surfaces all cross the axis. The point where most of them meet is found by a
    least-squares fit that is narrowed step by step, so flat sides, teeth and off-centre holes lose their say.
    With `normals` (the surface normals the CAD gave every vertex) the lines are exact and the fit is narrowed
    to 0.02 mm; without them the facets' own normals are used and it stops at 0.5 mm.
    -> (point, direction, info)"""
    n, area, cen = faces(p, tri)
    total = float(area.sum())
    if total <= 0:
        raise Stop("the mesh has no surface")
    cov = (n[:, :, None] * n[:, None, :] * area[:, None, None]).sum(0) / total
    w, v = np.linalg.eigh(cov)
    if near is not None:
        k = int(np.argmax(np.abs(v.T @ unit3(near, "\"near\""))))
        clear = None
    else:
        g01, g12 = float(w[1] - w[0]), float(w[2] - w[1])
        k = 2 if g01 < g12 else 0
        clear = min(g01, g12) / max(g01, g12, 1e-12)
        if max(g01, g12) < 1e-3 or clear > 0.35:
            raise Stop("no clear axis: its faces are spread %.3f / %.3f / %.3f over its three main directions, "
                       "no one stands alone. Give the axis as point and direction, or add \"near\"" % tuple(w))
    d = v[:, k] / np.linalg.norm(v[:, k])
    for _ in range(3):                                   # square to the flat ends
        s = n @ d
        caps = np.abs(s) > 0.995
        if float(area[caps].sum()) < 0.01 * total:
            break
        m = (n[caps] * (np.sign(s[caps]) * area[caps])[:, None]).sum(0)
        d = m / np.linalg.norm(m)
    if normals is not None and len(normals) == len(p):
        # one line per vertex: through the vertex, along the surface normal there; it weighs a third of its triangles
        ln = np.linalg.norm(normals, axis=1)
        wv = np.zeros(len(p))
        a3 = 0.5 * np.linalg.norm(np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]]), axis=1) / 3.0
        for c in range(3):
            np.add.at(wv, tri[:, c], a3)
        ok = (ln > 0.5) & (wv > 0)
        ln_n, ln_p, ln_w = normals[ok] / ln[ok, None], p[ok], wv[ok]
        scales = (None, 5.0, 2.0, 1.0, 0.5, 0.2, 0.1, 0.05, 0.02)
    else:
        ln_n, ln_p, ln_w = n, cen, area
        scales = (None, 5.0, 2.0, 1.0, 0.5)
    side = np.abs(ln_n @ d) < 0.03
    if float(ln_w[side].sum()) < 1e-6 * total:
        raise Stop("no surface runs along the axis found: give the axis as point and direction")
    e1 = np.cross(d, [1.0, 0.0, 0.0] if abs(d[0]) < 0.9 else [0.0, 1.0, 0.0])
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(d, e1)
    c2 = np.stack([ln_p[side] @ e1, ln_p[side] @ e2], axis=1)
    n2 = np.stack([ln_n[side] @ e1, ln_n[side] @ e2], axis=1)
    n2 /= np.linalg.norm(n2, axis=1, keepdims=True)
    t2 = np.stack([-n2[:, 1], n2[:, 0]], axis=1)         # the normal's line is { x : t2 . (x - c2) = 0 }
    rhs = (t2 * c2).sum(1)
    wa = ln_w[side]
    x = None
    for scale in scales:
        for _ in range(1 if scale is None else 6):
            wt = wa if scale is None else wa / (1.0 + ((t2 @ x - rhs) / scale) ** 2)
            a = (t2[:, :, None] * t2[:, None, :] * wt[:, None, None]).sum(0)
            if abs(np.linalg.det(a)) < 1e-12 * max(1.0, float(np.trace(a)) ** 2):
                raise Stop("the surfaces along the axis all face one way: no axis point can be found, give point and direction")
            x = np.linalg.solve(a, (t2 * (rhs * wt)[:, None]).sum(0))
    res = np.abs(t2 @ x - rhs)
    along = float((cen @ d * area).sum() / total)
    point = x[0] * e1 + x[1] * e2 + along * d
    k = int(np.argmax(np.abs(d)))
    if d[k] < 0:
        d = -d
    return point, d, {"round_share": round(float(wa[res < scales[-1] * 2.5].sum() / wa.sum()), 3),
                      "stands_alone": None if clear is None else round(1.0 - clear, 3)}


def flat_face(p, tri, d, at):
    """Where along unit vector d the face that looks along d lies. -> (position, area or None)"""
    if at == "end":
        return float((p @ d).max()), None
    n, area, cen = faces(p, tri)
    sel = n @ d > 0.9995
    if not sel.any():
        raise Stop("no flat face looks that way")
    pos = cen[sel] @ d
    keys = np.round(pos / 0.02).astype(np.int64)
    best, best_area = None, -1.0
    for key in np.unique(keys):
        a = float(area[sel][keys == key].sum())
        if a > best_area + 1e-9:
            best, best_area = key, a
    m = keys == best
    return float((pos[m] * area[sel][m]).sum() / area[sel][m].sum()), best_area


def flat_faces(p, tri, d):
    """Every flat face that looks along unit vector d -> [(position along d, area)], lowest first."""
    n, area, cen = faces(p, tri)
    sel = n @ d > 0.9995
    if not sel.any():
        return []
    pos, ar = cen[sel] @ d, area[sel]
    order = np.argsort(pos, kind="stable")
    pos, ar = pos[order], ar[order]
    out, start = [], 0
    for i in range(1, len(pos) + 1):
        if i == len(pos) or pos[i] - pos[i - 1] > 0.02:
            a = float(ar[start:i].sum())
            out.append((float((pos[start:i] * ar[start:i]).sum() / a), a))
            start = i
    return out


def weld(p, tri, tol=1e-3):
    q = np.round(p / tol).astype(np.int64)
    _, idx, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    t2 = inv.reshape(-1)[tri]
    ok = (t2[:, 0] != t2[:, 1]) & (t2[:, 1] != t2[:, 2]) & (t2[:, 0] != t2[:, 2])
    return p[idx], t2[ok]


def _good(man):
    return man.status() == m3.Error.NoError and not man.is_empty()


def _manifold(p, tri):
    """A solid from triangles; an empty one, which is not _good, when they do not close (manifold3d 4 raises an error then)."""
    try:
        return m3.Manifold(m3.Mesh(vert_properties=np.ascontiguousarray(p, dtype=np.float32),
                                   tri_verts=np.ascontiguousarray(tri, dtype=np.uint32)))
    except m3.ManifoldError:
        return m3.Manifold()


def body_of(count, tri):
    """Which points hang together over triangles -> one number per point, the same for all points of one body."""
    parent = np.arange(count)

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for a, b, c in tri:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra
        ra, rc = find(a), find(c)
        if ra != rc:
            parent[rc] = ra
    return np.array([find(i) for i in range(count)], dtype=np.int64)


def solid_of(p, tri):
    """A solid for the overlap measure. -> (manifold, note or None). Bodies that are not closed get their hull."""
    pw, tw = weld(p, tri)
    man = _manifold(pw, tw)
    if _good(man) and man.volume() > 0:
        return man, None
    roots = body_of(len(pw), tw)
    bodies, hulls = [], 0
    for r in np.unique(roots[tw[:, 0]]):
        sel = tw[roots[tw[:, 0]] == r]
        used = np.unique(sel)
        remap = -np.ones(len(pw), dtype=np.int64)
        remap[used] = np.arange(len(used))
        one = _manifold(pw[used], remap[sel])
        if _good(one) and one.volume() > 0:
            bodies.append(one)
        elif len(used) >= 4:
            h = m3.Manifold.hull_points(pw[used])
            if _good(h):
                bodies.append(h)
                hulls += 1
    if not bodies:
        return m3.Manifold.hull_points(pw), "not a solid: its convex hull is measured"
    return m3.Manifold.batch_boolean(bodies, m3.OpType.Add), "%d of its %d bodies are not closed: their hulls are measured" % (hulls, len(bodies))


# ====================================================================== a mesh file
def read_stl(data, name):
    """An STL file, binary or text -> (points Nx3 float64, triangles Mx3), vertices welded."""
    tri = None
    if len(data) >= 84:
        count = struct.unpack_from("<I", data, 80)[0]
        if len(data) == 84 + 50 * count and count > 0:
            rec = np.frombuffer(data, dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]), count=count, offset=84)
            tri = rec["v"].astype(np.float64)
    if tri is None:
        try:
            text = data.decode("ascii", "replace")
        except Exception:
            text = ""
        nums = re.findall(r"vertex\s+(\S+)\s+(\S+)\s+(\S+)", text)
        if not nums or len(nums) % 3:
            raise Stop("%s is not an STL file this tool can read (binary, or text with \"vertex x y z\" lines)" % name)
        try:
            tri = np.array(nums, dtype=np.float64).reshape(-1, 3, 3)
        except ValueError:
            raise Stop("%s: a vertex line holds something that is not a number" % name)
    if not np.all(np.isfinite(tri)):
        raise Stop("%s holds coordinates that are not numbers" % name)
    flat = tri.reshape(-1, 3)
    size = float(np.linalg.norm(flat.max(0) - flat.min(0)))
    q = np.round(flat / max(size * 1e-7, 1e-9)).astype(np.int64)
    _, idx, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    t = inv.reshape(-1, 3)
    ok = (t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])
    return flat[idx], t[ok]


def closed_or_stop(p, tri, name):
    """Stop unless the triangles are closed bodies with the outside facing out. -> volume"""
    e = np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]])
    key = np.minimum(e[:, 0], e[:, 1]) * (len(p) + 1) + np.maximum(e[:, 0], e[:, 1])
    _, cnt = np.unique(key, return_counts=True)
    if np.any(cnt != 2):
        raise Stop("%s is not a closed body: %d of its %d edges are open (used by one triangle) and %d are used by more "
                   "than two. Repair it in the slicer or the CAD and export it again" % (
                       name, int((cnt == 1).sum()), len(cnt), int((cnt > 2).sum())))
    dkey = e[:, 0] * (len(p) + 1) + e[:, 1]
    if len(np.unique(dkey)) != len(dkey):
        raise Stop("%s: its triangles do not all face the same way (the surface is turned inside out in places)" % name)
    a, b, c = p[tri[:, 0]], p[tri[:, 1]], p[tri[:, 2]]
    vol = float((a * np.cross(b, c)).sum() / 6.0)
    if vol <= 0:
        raise Stop("%s is inside out (its volume reads %.1f mm3): export it with the outside facing out" % (name, vol))
    return vol


def shaded(p, tri, crease=30.0):
    """Vertices and normals for drawing: an edge sharper than `crease` degrees stays sharp, a rounder one is smooth.
    -> (points float32 Kx3, normals float32 Kx3, triangles Mx3 uint32)"""
    n = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]])
    ln = np.linalg.norm(n, axis=1)
    # A triangle whose corners lie on one line has no area and shows at most as single pixels, but it closes the body:
    # without it the part would count as open, and its convex hull would be measured from then on. It borrows the normals
    # of its neighbours.
    flat = ln <= 1e-12
    n = n / np.where(flat, 1.0, ln)[:, None]
    n[flat] = 0.0
    wn = n * (0.5 * ln)[:, None]
    corner_v = tri.reshape(-1)
    corner_t = np.repeat(np.arange(len(tri)), 3)
    order = np.argsort(corner_v, kind="stable")
    cv, ct = corner_v[order], corner_t[order]
    starts = np.concatenate([[0], np.flatnonzero(np.diff(cv)) + 1, [len(cv)]])
    cos = np.cos(np.radians(crease))
    out_n = np.zeros((len(cv), 3))
    for i in range(len(starts) - 1):
        ts = ct[starts[i]:starts[i + 1]]
        m = n[ts] @ n[ts].T > cos
        out_n[starts[i]:starts[i + 1]] = m.astype(np.float64) @ wn[ts]
        thin = flat[ts]
        if thin.any():
            seen = np.flatnonzero(~thin)
            out_n[starts[i] + np.flatnonzero(thin)] = out_n[starts[i] + seen[0]] if len(seen) else [0.0, 0.0, 1.0]
    out_n /= np.maximum(np.linalg.norm(out_n, axis=1, keepdims=True), 1e-30)
    cn = np.zeros((len(cv), 3))
    cn[order] = out_n
    cp = p[corner_v]
    key = np.concatenate([corner_v[:, None].astype(np.int64), np.round(cn * 1e4).astype(np.int64)], axis=1)
    _, idx, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return cp[idx].astype(np.float32), cn[idx].astype(np.float32), inv.reshape(-1, 3).astype(np.uint32)


# ====================================================================== a STEP file
def lighter(p, n, tri, cut):
    """The same part with fewer triangles ("detail": "light"). Every closed body is simplified by itself: a point of
    its surface moves by about `cut` mm at most, it stays closed, and every corner takes the surface normal the CAD
    has there, so round faces are shaded as before. A body that is not closed or is thinner than five times `cut`
    (copper, printed text) stays as it is. -> (points, normals, triangles)"""
    q = np.round(p / 1e-4).astype(np.int64)
    _, idx, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    pw, inv = p[idx].astype(np.float32), inv.reshape(-1)
    tw = inv[tri]
    ok = (tw[:, 0] != tw[:, 1]) & (tw[:, 1] != tw[:, 2]) & (tw[:, 0] != tw[:, 2])
    roots = body_of(len(pw), tw[ok])[tw[:, 0]]
    keep = np.ones(len(tri), dtype=bool)
    ps, ns, ts, base = [], [], [], 0
    for r in np.unique(roots[ok]):
        used, t = np.unique(tw[ok & (roots == r)], return_inverse=True)
        man = _manifold(pw[used], t.reshape(-1, 3))
        if not _good(man) or man.volume() <= 0 or 2.0 * man.volume() / man.surface_area() < 5.0 * cut:
            continue
        less = man.simplify(cut)
        if not _good(less) or less.num_tri() >= man.num_tri() or abs(less.volume() / man.volume() - 1.0) > 0.03:
            continue
        m = less.to_mesh()
        lp, lt = np.asarray(m.vert_properties)[:, :3], np.asarray(m.tri_verts).astype(np.int64)
        mine = np.isin(inv, used)
        pm, nm = p[mine], n[mine]
        there = []                                       # for every corner the normals of the CAD close to it, nearest first
        for v in lp:
            d = np.linalg.norm(pm - v, axis=1)
            near = np.argsort(d, kind="stable")[:12]
            there.append(nm[near[d[near] <= max(cut, 1.001 * d[near[0]])]])
        known, row, out = {}, [], []
        for a, b, c in lt:
            g = np.cross(lp[b].astype(np.float64) - lp[a], lp[c].astype(np.float64) - lp[a])
            g /= max(float(np.linalg.norm(g)), 1e-30)
            one = []
            for v in (a, b, c):
                fit = there[v] @ g
                k = int(np.argmax(fit))
                best = there[v][k] if fit[k] > LIGHT_LIKE else g      # a rounded edge that is gone: shaded flat
                key = (int(v),) + tuple(np.round(best, 2))
                if key not in known:
                    known[key] = len(row)
                    row.append((lp[v], best))
                one.append(known[key])
            out.append(one)
        keep &= roots != r
        ps.append(np.array([x[0] for x in row], dtype=np.float64))
        ns.append(np.array([x[1] for x in row], dtype=np.float64))
        ts.append(np.array(out, dtype=np.int64) + base)
        base += len(row)
    left, t = np.unique(tri[keep], return_inverse=True)
    ps.append(p[left])
    ns.append(n[left])
    ts.append(t.reshape(-1, 3).astype(np.int64) + base)
    return np.vstack(ps), np.vstack(ns), np.vstack(ts)


def read_step(path, data, name, light=False):
    """A STEP file (one part or a whole board) -> ([(points, normals, triangles, colour)], how many parts it is made of).
    The same way build_model.py makes an imported assembly one unit: the file's own colours, its parts merged by
    colour, the same tessellation. In millimetres: the file says its own unit."""
    try:
        from OCP.BRepMesh import BRepMesh_IncrementalMesh
        from OCP.collections import Sequence_TDF_Label
        from OCP.IFSelect import IFSelect_RetDone
        from OCP.RWMesh import RWMesh_FaceIterator
        from OCP.STEPCAFControl import STEPCAFControl_Reader
        from OCP.TCollection import TCollection_ExtendedString
        from OCP.TDocStd import TDocStd_Document
        from OCP.TopLoc import TopLoc_Location
        from OCP.XCAFApp import XCAFApp_Application
        from OCP.XCAFDoc import XCAFDoc_DocumentTool
        from OCP.XCAFPrs import XCAFPrs_DocumentExplorer, XCAFPrs_DocumentExplorerFlags_None, XCAFPrs_Style
    except ImportError as e:
        raise Stop("%s is a STEP file: reading it needs the Python package OCP, as build_model.py does (%s)" % (name, e))
    if data[:200].lstrip()[:12] != b"ISO-10303-21" or b"END-ISO-10303-21" not in data.rstrip()[-200:]:
        raise Stop("%s is not a whole STEP file (its first or its last line is missing). Export or copy it again" % name)
    # a file with a piece missing inside: OpenCascade leaves parts out without a word, or takes Python down with it
    lines = re.sub(rb"'[^']*'|/\*.*?\*/", b"", data, flags=re.S)
    gone = set(re.findall(rb"#(\d+)", lines)) - set(re.findall(rb"#(\d+)\s*=", lines))
    if gone:
        raise Stop("%s is damaged: %d of the lines it points to are not in it. Export or copy it again" % (name, len(gone)))
    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("BinXCAF"))
    app.InitDocument(doc)
    reader = STEPCAFControl_Reader()
    reader.SetColorMode(True)
    reader.SetNameMode(True)
    if reader.ReadFile(path) != IFSelect_RetDone or not reader.Transfer(doc):
        raise Stop("%s cannot be read as a STEP file: it is damaged or not a STEP file. Export it again" % name)
    tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    free = Sequence_TDF_Label()
    tool.GetFreeShapes(free)
    for i in range(1, free.Length() + 1):
        BRepMesh_IncrementalMesh(tool.GetShape_s(free.Value(i)), STEP_CHORD, False, LIGHT_ANGLE if light else STEP_ANGLE, True)
    by_colour, count, done = {}, 0, {}
    exp = XCAFPrs_DocumentExplorer(doc, XCAFPrs_DocumentExplorerFlags_None, XCAFPrs_Style())
    while exp.More():
        node = exp.Current()
        if not node.IsAssembly:
            mine = {}                                    # colour -> [points, normals, triangles] of this part
            it = RWMesh_FaceIterator(node.RefLabel, TopLoc_Location(), True, node.Style)
            while it.More():
                if not it.IsEmptyMesh():
                    colour = (0.6, 0.6, 0.6, 1.0)
                    if it.HasFaceColor():
                        c = it.FaceColor()
                        rgb = c.GetRGB()
                        colour = (round(rgb.Red(), 4), round(rgb.Green(), 4), round(rgb.Blue(), 4), round(c.Alpha(), 4))
                    ps, ns, ts = mine.setdefault(colour, ([], [], []))
                    lo, base = it.NodeLower(), len(ps)
                    smooth = it.HasNormals()
                    for k in range(lo, it.NodeUpper() + 1):
                        v = it.NodeTransformed(k)
                        ps.append((v.X(), v.Y(), v.Z()))
                        v = it.NormalTransformed(k) if smooth else None
                        ns.append((v.X(), v.Y(), v.Z()) if smooth else (0.0, 0.0, 0.0))
                    for k in range(it.ElemLower(), it.ElemUpper() + 1):
                        t = it.TriangleOriented(k)
                        ts.append([t.Value(j) - lo + base for j in (1, 2, 3)])
                it.Next()
            count += bool(mine)
            place = node.Location.Transformation()
            m = np.array([[place.Value(r, c) for c in (1, 2, 3, 4)] for r in (1, 2, 3)])
            for colour, (ps, ns, ts) in mine.items():
                p, n, t = np.array(ps, dtype=np.float64), np.array(ns, dtype=np.float64), np.array(ts, dtype=np.int64)
                bad = np.linalg.norm(n, axis=1) < 0.5
                if bad.any():                            # no normal there: the mean of the triangles around the point
                    f = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
                    mean = np.zeros_like(p)
                    for c in range(3):
                        np.add.at(mean, t[:, c], f)
                    n[bad] = (mean / np.maximum(np.linalg.norm(mean, axis=1, keepdims=True), 1e-30))[bad]
                if light and len(mine) == 1:             # one colour only: painted faces must not run into each other
                    key = (p.tobytes(), n.tobytes(), t.tobytes())
                    if key not in done:                  # a board holds the same terminal many times
                        done[key] = lighter(p, n, t, LIGHT_CUT)
                    p, n, t = done[key]
                g = by_colour.setdefault(colour, [[], [], [], 0])
                g[0].append(p @ m[:, :3].T + m[:, 3])
                g[1].append(n @ m[:, :3].T)
                g[2].append(t + g[3])
                g[3] += len(p)
        exp.Next()
    if not by_colour:
        raise Stop("%s holds no part with a surface" % name)
    return [(np.vstack(g[0]), np.vstack(g[1]), np.vstack(g[2]), list(colour)) for colour, g in by_colour.items()], count


def linear(v):
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


# ====================================================================== the model
class Model:
    """parts.json and the glTF JSON of one model, with the geometry behind them."""

    def __init__(self, parts, gltf, binc):
        self.parts, self.gltf, self.binc = parts, gltf, binc
        nodes = gltf.get("nodes", [])
        if not nodes or "children" not in nodes[-1] or nodes[-1]["children"] != list(range(len(nodes) - 1)) \
                or gltf.get("scenes") != [{"nodes": [len(nodes) - 1]}]:
            raise Stop("model.glb is not laid out as build_model.py writes it (unit nodes, then one root that holds them all)")
        self.root = nodes[-1]
        by_id = {}
        for n in nodes[:-1]:
            uid = n.get("extras", {}).get("id")
            if uid is None or "mesh" not in n or "matrix" not in n or uid in by_id:
                raise Stop("model.glb: node %r is not a unit node with id, mesh and matrix" % n.get("name"))
            by_id[uid] = n
        ids = [u["id"] for u in parts["units"]]
        if len(set(ids)) != len(ids) or set(ids) != set(by_id):
            raise Stop("model.glb and parts.json do not hold the same units")
        self.items = [{"u": u, "n": by_id[u["id"]]} for u in parts["units"]]
        self._mesh, self._normals, self._solid, self._world = {}, {}, {}, {}
        self.notes = {}                          # mesh index -> why its solid is not exact
        self.more = []                           # binary data of meshes that were added, after the extraction's
        self.work = None                         # the work folder (mesh files are looked up in it)
        self.files_used = {}                     # mesh file -> sha1
        self.joined = False                      # units were joined: meshes nobody uses are left out of model.glb

    def binary(self):
        return self.binc + b"".join(self.more)

    def material(self, col):
        """The material of a colour, made when the model has none like it. -> its index"""
        js = self.gltf
        mat = next((i for i, m in enumerate(js["materials"])
                    if m.get("pbrMetallicRoughness", {}).get("baseColorFactor") == col), None)
        if mat is None:
            srgb = [(12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055) for v in col[:3]]
            new = {"name": "srgb_%02x%02x%02x" % tuple(int(round(min(1.0, max(0.0, v)) * 255)) for v in srgb),
                   "pbrMetallicRoughness": {"baseColorFactor": col, "metallicFactor": 0.0, "roughnessFactor": 0.6}}
            if col[3] < 0.999:
                new["alphaMode"] = "BLEND"
            js["materials"].append(new)
            mat = len(js["materials"]) - 1
        return mat

    def colour(self, c, what):
        """A colour as the fixes say it -> [red, green, blue, opacity], linear."""
        if isinstance(c, str) and re.match(r"^#[0-9a-fA-F]{6}$", c):
            return [linear(int(c[i:i + 2], 16) / 255.0) for i in (1, 3, 5)] + [1.0]
        if isinstance(c, dict) and set(c) == {"like"}:
            like = self.item(c["like"], what + ": colour: like: unit")["u"]
            big = max(self.gltf["meshes"][like["mesh"]]["primitives"], key=lambda q: self.gltf["accessors"][q["indices"]]["count"])
            return list(self.gltf["materials"][big["material"]]["pbrMetallicRoughness"]["baseColorFactor"])
        raise Stop("%s: \"colour\" is \"#rrggbb\" or { \"like\": \"<unit id>\" }" % what)

    def add_mesh(self, name, prims):
        """A new mesh in the glTF, one primitive per colour [(points, normals, triangles, colour)], in the layout
        build_model.py writes. -> its index"""
        js = self.gltf
        at = len(self.binc) + sum(len(b) for b in self.more)
        if at % 4:
            self.more.append(b"\x00" * (4 - at % 4))
            at += 4 - at % 4
        made = []
        for p32, n32, tri, colour in prims:
            flat = tri.reshape(-1)
            ctype = 5125
            if len(p32) < 65535:
                flat, ctype = flat.astype(np.uint16), 5123
            else:
                flat = flat.astype(np.uint32)
            acc = []
            for arr, target, extra in ((p32, 34962, {"componentType": 5126, "count": int(len(p32)), "type": "VEC3",
                                                     "min": [float(v) for v in p32.min(0)], "max": [float(v) for v in p32.max(0)]}),
                                       (n32, 34962, {"componentType": 5126, "count": int(len(n32)), "type": "VEC3"}),
                                       (flat, 34963, {"componentType": ctype, "count": int(flat.size), "type": "SCALAR"})):
                raw = arr.tobytes()
                js["bufferViews"].append({"buffer": 0, "byteOffset": at, "byteLength": len(raw), "target": target})
                raw += b"\x00" * ((-len(raw)) % 4)
                self.more.append(raw)
                at += len(raw)
                js["accessors"].append(dict({"bufferView": len(js["bufferViews"]) - 1}, **extra))
                acc.append(len(js["accessors"]) - 1)
            js["buffers"][0]["byteLength"] = at
            mat = self.material([float(v) for v in colour])
            made.append({"attributes": {"POSITION": acc[0], "NORMAL": acc[1]}, "indices": acc[2], "material": mat, "mode": 4})
        js["meshes"].append({"name": name, "primitives": made})
        mi = len(js["meshes"]) - 1
        start = np.cumsum([0] + [len(p) for p, _, _, _ in prims])
        self._mesh[mi] = (np.vstack([p for p, _, _, _ in prims]).astype(np.float64),
                          np.vstack([t.astype(np.int64) + k for (_, _, t, _), k in zip(prims, start)]))
        self._normals[mi] = np.vstack([n for _, n, _, _ in prims]).astype(np.float64)
        return mi

    def primitives(self, mi):
        """-> [(points, normals, triangles, material)] of a mesh, one per colour, in its own coordinates."""
        p, tri = self.mesh(mi)
        js, out, at, k = self.gltf, [], 0, 0
        for pr in js["meshes"][mi]["primitives"]:
            np_, nt = js["accessors"][pr["attributes"]["POSITION"]]["count"], js["accessors"][pr["indices"]]["count"] // 3
            out.append((p[at:at + np_], self._normals[mi][at:at + np_], tri[k:k + nt] - at, pr["material"]))
            at, k = at + np_, k + nt
        return out

    def drop_unused(self):
        """Leave out the meshes no unit has any more, with their data. -> the binary data that stays"""
        js, whole = self.gltf, self.binary()
        used = sorted({it["u"]["mesh"] for it in self.items})
        acc, views, data, at = {}, [], [], 0
        accessors = []
        for mi in used:
            for pr in js["meshes"][mi]["primitives"]:
                for i in [*pr["attributes"].values(), pr["indices"]]:
                    if i in acc:
                        continue
                    a = dict(js["accessors"][i])
                    bv = dict(js["bufferViews"][a["bufferView"]])
                    size = a["count"] * _NC[a["type"]] * np.dtype(_CT[a["componentType"]]).itemsize
                    start = bv.get("byteOffset", 0) + a.pop("byteOffset", 0)
                    raw = whole[start:start + size]
                    bv["byteOffset"], bv["byteLength"] = at, size
                    a["bufferView"] = len(views)
                    views.append(bv)
                    raw += b"\x00" * ((-len(raw)) % 4)
                    data.append(raw)
                    at += len(raw)
                    acc[i] = len(accessors)
                    accessors.append(a)
        meshes = [dict(js["meshes"][mi], primitives=[
            dict(pr, attributes={k: acc[i] for k, i in pr["attributes"].items()}, indices=acc[pr["indices"]])
            for pr in js["meshes"][mi]["primitives"]]) for mi in used]
        for it in self.items:
            it["u"]["mesh"] = it["n"]["mesh"] = used.index(it["u"]["mesh"])
        js["meshes"], js["accessors"], js["bufferViews"] = meshes, accessors, views
        js["buffers"][0]["byteLength"] = at
        return b"".join(data)

    # ---- look-ups
    def free_id(self, uid, what):
        """Stops when a new unit cannot have this id."""
        if uid in self.ids() + [o["id"] for o in self.parts.get("omitted", [])] + [g["id"] for g in self.parts.get("groups", [])]:
            raise Stop("%s: the id %r is taken" % (what, uid))
        if not re.match(r"^.*-\d+$", uid.rpartition("/")[2]):
            raise Stop("%s: a unit id ends in an instance number, like %r" % (what, uid + "-1"))

    def ids(self):
        return [it["u"]["id"] for it in self.items]

    def item(self, uid, what="unit"):
        for it in self.items:
            if it["u"]["id"] == uid:
                return it
        low = str(uid).lower()
        close = [i for i in self.ids() if low in i.lower() or i.lower() in low][:6]
        gone = [o["id"] for o in self.parts.get("omitted", []) if o["id"] == uid]
        raise Stop("%s %r is not in the model%s%s" % (what, uid, " (it was removed or is omitted)" if gone else "",
                                                     "; close: %s" % ", ".join(close) if close else ""))

    def matrix(self, uid):
        return np.array(self.item(uid)["u"]["matrix"], dtype=np.float64).reshape(4, 4)

    def mesh(self, mi):
        """-> (points Nx3 float64, triangles Mx3) of a mesh in its own coordinates."""
        if mi not in self._mesh:
            js = self.gltf

            def acc(i):
                a = js["accessors"][i]
                bv = js["bufferViews"][a["bufferView"]]
                n = _NC[a["type"]]
                arr = np.frombuffer(self.binc, dtype=_CT[a["componentType"]], count=a["count"] * n,
                                    offset=bv.get("byteOffset", 0) + a.get("byteOffset", 0))
                return arr.reshape(-1, n) if n > 1 else arr
            ps, ns, ts, base = [], [], [], 0
            for pr in js["meshes"][mi]["primitives"]:
                p = acc(pr["attributes"]["POSITION"]).astype(np.float64)
                ps.append(p)
                nm = acc(pr["attributes"]["NORMAL"]).astype(np.float64) if "NORMAL" in pr["attributes"] else np.zeros_like(p)
                ns.append(nm if len(nm) == len(p) else np.zeros_like(p))
                ts.append(acc(pr["indices"]).astype(np.int64).reshape(-1, 3) + base)
                base += len(p)
            self._mesh[mi] = (np.vstack(ps), np.vstack(ts))
            self._normals[mi] = np.vstack(ns)
        return self._mesh[mi]

    def mesh_axis(self, mi, near=None):
        p, tri = self.mesh(mi)
        return mesh_axis(p, tri, near=near, normals=self._normals[mi])

    def unit_mesh(self, uid):
        return self.mesh(self.item(uid)["u"]["mesh"])

    def world_points(self, uid):
        m = self.matrix(uid)
        return self.unit_mesh(uid)[0] @ m[:3, :3].T + m[:3, 3]

    def solid(self, uid):
        u = self.item(uid)["u"]
        key = (u["mesh"], tuple(u["matrix"]))
        if key not in self._world:
            mi = u["mesh"]
            if mi not in self._solid:
                self._solid[mi], note = solid_of(*self.mesh(mi))
                if note:
                    self.notes[mi] = note
            m = np.array(u["matrix"], dtype=np.float64).reshape(4, 4)
            self._world[key] = self._solid[mi].transform(m[:3, :4])
        return self._world[key]

    # ---- what a fix changes
    def set_pose(self, it, m):
        """Give a unit a new matrix (4x4, CAD mm) and bring box, centre and the glTF node in line."""
        r = m[:3, :3]
        if not np.allclose(r @ r.T, np.eye(3), atol=1e-6) or np.linalg.det(r) < 0:
            raise Stop("unit %r would get a matrix that is not a rigid motion" % it["u"]["id"])
        u, n = it["u"], it["n"]
        u["matrix"] = [float(v) for v in m.reshape(-1)]
        pw = self.mesh(u["mesh"])[0] @ r.T + m[:3, 3]
        u["box"] = [[float(v) for v in pw.min(0)], [float(v) for v in pw.max(0)]]
        u["centre"] = [float(v) for v in (pw.min(0) + pw.max(0)) / 2]
        n["matrix"] = [float(v) for v in m.T.reshape(-1)]

    def axis(self, spec, what, me=None):
        """An axis as the fixes say it -> (point, direction, text for the report)."""
        if not isinstance(spec, dict):
            raise Stop("%s: an axis is { \"point\", \"direction\" } or { \"axis of\": \"<unit id>\" }, got %r" % (what, spec))
        extra = set(spec) - {"point", "direction", "axis of", "towards", "near"}
        if extra:
            raise Stop("%s: an axis does not know %s" % (what, ", ".join(sorted(extra))))
        if "axis of" in spec:
            if "point" in spec or "direction" in spec:
                raise Stop("%s: give \"axis of\" or point and direction, not both" % what)
            uid = spec["axis of"]
            m = self.matrix(self.item(uid, "%s: axis of: unit" % what)["u"]["id"])
            near = None
            if "near" in spec:
                near = m[:3, :3].T @ unit3(spec["near"], "\"near\"")
            try:
                p, d, info = self.mesh_axis(self.item(uid)["u"]["mesh"], near=near)
            except Stop as e:
                raise Stop("%s: unit %r has %s" % (what, uid, e))
            p, d = m[:3, :3] @ p + m[:3, 3], m[:3, :3] @ d
            k = int(np.argmax(np.abs(d)))
            if d[k] < 0:
                d = -d
            text = "axis of %s (%.0f %% of its surface along the axis is turned about it)" % (uid, 100 * info["round_share"])
        else:
            if "point" not in spec or "direction" not in spec:
                raise Stop("%s: an axis needs \"point\" and \"direction\", or \"axis of\"" % what)
            if "near" in spec:
                raise Stop("%s: \"near\" goes with \"axis of\"" % what)
            p, d = np.asarray(spec["point"], dtype=np.float64).reshape(-1), unit3(spec["direction"])
            if p.shape != (3,):
                raise Stop("%s: \"point\" must be three numbers" % what)
            text = "the axis given"
        if "towards" in spec:
            t = self.towards(spec["towards"], p, what)
            if abs(float(t @ d)) < 0.05:
                raise Stop("%s: \"towards\" is square to the axis, it cannot say which way the axis points" % what)
            if t @ d < 0:
                d = -d
        return p, d, text

    def towards(self, spec, origin, what):
        """A way to look: a vector, or the way from `origin` to a unit's centre. -> unit vector"""
        if isinstance(spec, str):
            c = np.array(self.item(spec, "%s: towards: unit" % what)["u"]["centre"], dtype=np.float64)
            return unit3(c - origin, "%s: the way to %s" % (what, spec))
        return unit3(spec, "%s: \"towards\"" % what)

    def motion(self, fix, what):
        """The rigid motion a "move" or an "add" asks for -> (4x4, list of report lines)."""
        m, lines = np.eye(4), []
        if "turn" in fix:
            t = fix["turn"]
            if not isinstance(t, dict) or set(t) != {"about", "angle"}:
                raise Stop("%s: \"turn\" is { \"about\": <axis>, \"angle\": degrees }" % what)
            p, d, text = self.axis(t["about"], what + ": turn")
            ang = float(t["angle"])
            m = rigid(rot=rotation(d, ang), about=p) @ m
            lines.append("turned %g degrees about %s, through [%.3f, %.3f, %.3f] along [%.4f, %.4f, %.4f]" % (ang, text, *p, *d))
        if "shift" in fix:
            s = fix["shift"]
            if isinstance(s, dict) and set(s) == {"vector"}:
                v = np.asarray(s["vector"], dtype=np.float64).reshape(-1)
                if v.shape != (3,) or not np.all(np.isfinite(v)):
                    raise Stop("%s: \"vector\" must be three numbers" % what)
                lines.append("shifted by [%.3f, %.3f, %.3f]" % tuple(v))
            elif isinstance(s, dict) and set(s) == {"along", "distance"}:
                p, d, text = self.axis(s["along"], what + ": shift")
                v = d * float(s["distance"])
                lines.append("shifted %g mm along %s, [%.4f, %.4f, %.4f]" % (float(s["distance"]), text, *d))
            else:
                raise Stop("%s: \"shift\" is { \"vector\": [x, y, z] } or { \"along\": <axis>, \"distance\": mm }" % what)
            m = rigid(shift=v) @ m
        if not lines:
            raise Stop("%s: neither \"turn\" nor \"shift\": nothing to do" % what)
        return m, lines


# ====================================================================== the fixes
def need(fix, what, must, may=()):
    missing = [k for k in must if k not in fix]
    if missing:
        raise Stop("%s: \"%s\" is missing" % (what, "\", \"".join(missing)))
    extra = set(fix) - set(must) - set(may) - {"fix", "why"}
    if extra:
        raise Stop("%s: does not know \"%s\" (it knows: %s)" % (what, "\", \"".join(sorted(extra)), ", ".join(list(must) + list(may))))


def id_list(fix, what):
    if ("unit" in fix) == ("units" in fix):
        raise Stop("%s: give \"unit\" or \"units\"" % what)
    ids = [fix["unit"]] if "unit" in fix else fix["units"]
    if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids) or len(set(ids)) != len(ids):
        raise Stop("%s: \"units\" must be a list of different unit ids" % what)
    return ids


def fix_move(model, fix, what, out):
    need(fix, what, ("units",), ("turn", "shift"))
    ids = id_list(fix, what)
    items = [model.item(i, what + ": unit") for i in ids]
    m, lines = model.motion(fix, what)
    out["did"] = lines
    out["units"] = {}
    for it in items:
        old = np.array(it["u"]["centre"])
        model.set_pose(it, m @ np.array(it["u"]["matrix"]).reshape(4, 4))
        out["units"][it["u"]["id"]] = {"centre_moved_mm": round(float(np.linalg.norm(np.array(it["u"]["centre"]) - old)), 4)}
    out["changed"] = ids


def fix_remove(model, fix, what, out):
    need(fix, what, (), ("unit", "units"))
    ids = id_list(fix, what)
    for uid in ids:
        it = model.item(uid, what + ": unit")
        model.items.remove(it)
        model.parts.setdefault("omitted", []).append(
            {"id": uid, "why": "removed by a correction of the model", "reason": fix["why"], "by": "model_fixes"})
        for g in model.parts.get("groups", []):
            if uid in g.get("members", []):
                g["members"].remove(uid)
    out["did"] = ["removed %s" % ", ".join(ids)]
    out["removed"] = ids


def fix_join(model, fix, what, out):
    need(fix, what, ("units", "id", "file", "kind"))
    ids = id_list(fix, what)
    if len(ids) < 2:
        raise Stop("%s: joining needs two units or more" % what)
    for k in ("id", "file", "kind"):
        if not isinstance(fix[k], str) or not fix[k].strip():
            raise Stop("%s: \"%s\" must be a text" % (what, k))
    new_id = fix["id"]
    model.free_id(new_id, what)
    items = [model.item(uid, what + ": unit") for uid in ids]
    first = min(items, key=model.items.index)
    by_mat = {}
    for it in items:
        m = np.array(it["u"]["matrix"], dtype=np.float64).reshape(4, 4)
        for p, n, t, mat in model.primitives(it["u"]["mesh"]):
            g = by_mat.setdefault(mat, [[], [], [], 0])
            g[0].append(p @ m[:3, :3].T + m[:3, 3])
            g[1].append(n @ m[:3, :3].T)
            g[2].append(t + g[3])
            g[3] += len(p)
    prims = [(np.vstack(g[0]).astype(np.float32), np.vstack(g[1]).astype(np.float32), np.vstack(g[2]).astype(np.uint32),
              model.gltf["materials"][mat]["pbrMetallicRoughness"]["baseColorFactor"]) for mat, g in by_mat.items()]
    mi = model.add_mesh(fix["file"], prims)
    old = first["u"]
    u = {"id": new_id, "file": fix["file"], "config": "Default", "kind": fix["kind"], "group": None,
         "folder": old.get("folder"), "chapter": old.get("chapter"), "treeOrder": old.get("treeOrder", 10 ** 6), "pattern": False,
         "fixed": False, "virtual": False, "innerParts": sum(int(it["u"].get("innerParts") or 1) for it in items), "mesh": mi,
         "triangles": int(sum(len(t) for _, _, t, _ in prims)), "matrix": None, "box": None, "centre": None, "joined": ids}
    new = {"u": u, "n": {"name": new_id, "mesh": mi, "matrix": None, "extras": {"id": new_id, "kind": fix["kind"], "file": fix["file"]}}}
    model.items.insert(model.items.index(first), new)
    model.set_pose(new, np.eye(4))
    for it in items:
        model.items.remove(it)
        model.parts.setdefault("omitted", []).append(
            {"id": it["u"]["id"], "why": "joined into %s" % new_id, "reason": fix["why"], "by": "model_fixes"})
    gone, left = set(ids), []
    for g in model.parts.get("groups", []):
        had = len(g.get("members", []))
        g["members"] = [x for x in g.get("members", []) if x not in gone]
        if g["members"] or not had:
            left.append(g)
    if "groups" in model.parts:
        model.parts["groups"] = left
    model.joined = True
    out["did"] = ["joined %d units into %s (file %s, kind %s): %d triangles in %d colours, %.1f x %.1f x %.1f mm" % (
        len(ids), new_id, fix["file"], fix["kind"], u["triangles"], len(prims), *(np.array(u["box"][1]) - np.array(u["box"][0]))),
        "made of %s" % ", ".join(ids)]
    out["added"], out["changed"], out["removed"] = [new_id], [new_id], []
    out["joined"] = ids


def hex_of(c):
    """A colour of the glTF (linear) as the fixes write it."""
    return "#%02x%02x%02x" % tuple(int(round(min(1.0, max(0.0, 12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055)) * 255)) for v in c[:3])


def fix_colour(model, fix, what, out):
    need(fix, what, ("colour",), ("unit", "units"))
    ids = id_list(fix, what)
    items = [model.item(uid, what + ": unit") for uid in ids]
    mat = model.material(model.colour(fix["colour"], what))
    meshes, painted = model.gltf["meshes"], {}
    for it in items:                                     # a mesh may belong to several units: the others keep theirs
        mi = it["u"]["mesh"]
        if mi not in painted:
            meshes.append(dict(meshes[mi], primitives=[dict(pr, material=mat) for pr in meshes[mi]["primitives"]]))
            painted[mi] = len(meshes) - 1
            model.mesh(mi)                               # the same shape: what is known of it holds for the painted one
            model._mesh[painted[mi]], model._normals[painted[mi]] = model._mesh[mi], model._normals[mi]
        it["u"]["mesh"] = it["n"]["mesh"] = painted[mi]
    out["did"] = ["%s: now %s%s" % (", ".join(ids), model.gltf["materials"][mat].get("name", "the colour").replace("srgb_", "#"),
                                    ", like %s" % fix["colour"]["like"] if isinstance(fix["colour"], dict) else "")]
    out["changed"] = ids
    out["colour"] = hex_of(model.gltf["materials"][mat]["pbrMetallicRoughness"]["baseColorFactor"])


def next_id(model, uid):
    """The id a copy of `uid` gets: the same name with the next instance number nobody has or had."""
    head, _, leaf = uid.rpartition("/")
    mt = re.match(r"^(.*)-(\d+)$", leaf)
    if not mt:
        raise Stop("unit id %r does not end in an instance number: a copy cannot be named" % uid)
    stem, top = mt.group(1), 0
    known = model.ids() + [o["id"] for o in model.parts.get("omitted", [])] + [g["id"] for g in model.parts.get("groups", [])]
    for k in known:
        m2 = re.match(r"^(.*)-(\d+)$", k.rpartition("/")[2])
        if m2 and m2.group(1) == stem:
            top = max(top, int(m2.group(2)))
    return (head + "/" if head else "") + "%s-%d" % (stem, top + 1)


def onto(model, spec, p, tri, what, normals=None):
    """Where a mesh goes when it is laid "onto" a unit -> (4x4, report lines)."""
    if not isinstance(spec, dict) or "unit" not in spec or "face" not in spec or "mesh face" not in spec:
        raise Stop("%s: \"onto\" needs \"unit\", \"face\" and \"mesh face\"" % what)
    extra = set(spec) - {"unit", "face", "axis", "mesh face", "mesh axis", "spin", "gap"}
    if extra:
        raise Stop("%s: \"onto\" does not know %s" % (what, ", ".join(sorted(extra))))
    for k in ("face", "mesh face"):
        f = spec[k]
        if not isinstance(f, dict) or "towards" not in f or set(f) - {"towards", "at"} or f.get("at", "largest") not in ("largest", "end"):
            raise Stop("%s: \"%s\" is { \"towards\": ..., \"at\": \"largest\" | \"end\" }" % (what, k))
    host = model.item(spec["unit"], what + ": onto: unit")["u"]
    p_u, n_u, text = model.axis(spec.get("axis", {"axis of": host["id"]}), what + ": onto: axis")
    look = model.towards(spec["face"]["towards"], np.array(host["centre"], dtype=np.float64), what + ": onto: face")
    if abs(float(look @ n_u)) < 0.05:
        raise Stop("%s: onto: \"towards\" is square to the axis: it cannot say which face is meant" % what)
    if look @ n_u < 0:
        n_u = -n_u
    try:
        t_u, area_u = flat_face(model.world_points(host["id"]), model.unit_mesh(host["id"])[1], n_u, spec["face"].get("at", "largest"))
    except Stop as e:
        raise Stop("%s: onto: %s: %s" % (what, host["id"], e))
    if "mesh axis" in spec:
        ma = spec["mesh axis"]
        if not isinstance(ma, dict) or set(ma) != {"point", "direction"}:
            raise Stop("%s: \"mesh axis\" is { \"point\", \"direction\" } in the mesh's own coordinates" % what)
        p_m, a_m = np.asarray(ma["point"], dtype=np.float64).reshape(3), unit3(ma["direction"])
    else:
        try:
            p_m, a_m, _ = mesh_axis(p, tri, normals=normals)
        except Stop as e:
            raise Stop("%s: the mesh has %s (or give \"mesh axis\")" % (what, e))
    if isinstance(spec["mesh face"]["towards"], str):
        raise Stop("%s: \"mesh face\": \"towards\" is a direction in the mesh's own coordinates, [x, y, z]" % what)
    f = unit3(spec["mesh face"]["towards"], what + ": mesh face: \"towards\"")
    if abs(float(f @ a_m)) < 0.5:
        raise Stop("%s: the mesh face does not look along the mesh's axis (%.0f degrees off)" % (what, np.degrees(np.arccos(abs(float(f @ a_m))))))
    if f @ a_m < 0:
        a_m = -a_m
    try:
        t_m, area_m = flat_face(p, tri, a_m, spec["mesh face"].get("at", "largest"))
    except Stop as e:
        raise Stop("%s: the mesh: %s" % (what, e))
    spin, gap = float(spec.get("spin", 0.0)), float(spec.get("gap", 0.0))
    rot = rotation(n_u, spin) @ rotation_between(a_m, -n_u)
    q_m = p_m + (t_m - p_m @ a_m) * a_m
    q_u = p_u + (t_u - p_u @ n_u + gap) * n_u
    m = np.eye(4)
    m[:3, :3] = rot
    m[:3, 3] = q_u - rot @ q_m
    return m, ["its axis on %s, through [%.3f, %.3f, %.3f] along [%.4f, %.4f, %.4f]" % (text, *p_u, *n_u),
               "its %s on the %s of %s that looks that way%s%s" % (
                   "outermost point" if area_m is None else "flat face (%.1f mm2)" % area_m,
                   "outermost point" if area_u is None else "flat face (%.1f mm2)" % area_u, host["id"],
                   ", %g mm apart" % gap if gap else "", ", spin %g degrees" % spin if spin else "")]


def fix_add_mesh(model, fix, what, out):
    need(fix, what, ("mesh", "id", "file", "kind", "chapter"), ("folder", "group", "after", "scale", "colour", "detail", "matrix", "onto"))
    if ("matrix" in fix) == ("onto" in fix):
        raise Stop("%s: say where the part goes: \"matrix\" or \"onto\" (one of them)" % what)
    for k in ("mesh", "id", "file", "kind", "chapter"):
        if not isinstance(fix[k], str) or not fix[k].strip():
            raise Stop("%s: \"%s\" must be a text" % (what, k))
    new_id = fix["id"]
    model.free_id(new_id, what)
    # ---- the file: inside the work folder, an STL or a STEP
    root = os.path.realpath(model.work)
    full = os.path.realpath(os.path.join(root, fix["mesh"]))
    if os.path.isabs(fix["mesh"]) or os.path.commonpath([root, full]) != root:
        raise Stop("%s: the mesh file must lie inside the work folder (for example review/extra/%s), given relative to it; got %r" % (
            what, os.path.basename(fix["mesh"]), fix["mesh"]))
    if not os.path.isfile(full):
        raise Stop("%s: the mesh file %s does not exist" % (what, full))
    data = read_bytes(full)
    name = fix["mesh"].replace("\\", "/")
    scale = float(fix.get("scale", 1.0))
    if not (scale > 0 and np.isfinite(scale)):
        raise Stop("%s: \"scale\" must be a positive number" % what)
    step = re.search(r"\.(step|stp)$", name, re.I) is not None
    if "detail" in fix and (not step or fix["detail"] not in ("full", "light")):
        raise Stop("%s: \"detail\" is \"full\" or \"light\", for a STEP file" % what)
    normals, prims, inner = None, None, 1
    try:
        if step:
            prims, inner = read_step(full, data, name, fix.get("detail") == "light")
            prims = [(q * scale, n, t, c) for q, n, t, c in prims]
            start = np.cumsum([0] + [len(q) for q, _, _, _ in prims])
            p, normals = np.vstack([q for q, _, _, _ in prims]), np.vstack([n for _, n, _, _ in prims])
            tri = np.vstack([t + k for (_, _, t, _), k in zip(prims, start)])
        else:
            p, tri = read_stl(data, name)
            p = p * scale
            vol = closed_or_stop(p, tri, name)
    except Stop as e:
        raise Stop("%s: %s" % (what, e))
    size = p.max(0) - p.min(0)
    allp = np.array([it["u"]["box"] for it in model.items], dtype=np.float64)
    whole = float(np.linalg.norm(allp[:, 1].max(0) - allp[:, 0].min(0)))
    if float(size.max()) < 0.5 or float(size.max()) > whole:
        raise Stop("%s: %s measures %.4g x %.4g x %.4g; the model is in millimetres and %.0f mm across. Is the file in metres "
                   "(\"scale\": 1000) or inches (\"scale\": 25.4)?" % (what, name, *size, whole))
    # ---- colour
    colour = [0.6, 0.6, 0.6, 1.0] if fix.get("colour") is None else model.colour(fix["colour"], what)
    if fix.get("colour") is not None:
        out["colour"] = hex_of(colour)
    # ---- where it is listed
    parts = model.parts
    if "group" in fix and fix["group"] not in [g["id"] for g in parts.get("groups", [])]:
        raise Stop("%s: no group %r in the model (groups: %s)" % (what, fix["group"], ", ".join(g["id"] for g in parts.get("groups", []))))
    lines = []
    if fix["chapter"] not in parts.get("chapters", []):
        parts.setdefault("chapters", []).append(fix["chapter"])
        lines.append("chapter %r is new: added to the model's chapters, last" % fix["chapter"])
    folder = fix.get("folder")
    if folder is not None and folder not in [f["name"] for f in parts.get("folders", [])]:
        parts.setdefault("folders", []).append({"name": folder, "chapter": fix["chapter"]})
        lines.append("folder %r is new" % folder)
    if "after" in fix:
        prev = model.item(fix["after"], what + ": after: unit")
    else:
        same = [it for it in model.items if it["u"].get("chapter") == fix["chapter"]]
        prev = same[-1] if same else model.items[-1]
    # ---- the place
    if "matrix" in fix:
        m = np.asarray(fix["matrix"], dtype=np.float64).reshape(-1)
        if m.shape != (16,) or not np.all(np.isfinite(m)) or not np.allclose(m[12:], [0, 0, 0, 1]):
            raise Stop("%s: \"matrix\" is 16 numbers, row by row, the last row 0 0 0 1" % what)
        m = m.reshape(4, 4)
        lines.append("placed by the matrix given")
    else:
        m, more = onto(model, fix["onto"], p, tri, what, normals)
        lines += more
    if step:
        if fix.get("colour") is not None:                # one colour for all of it, as the fix says
            prims = [(p, normals, tri, colour)]
        prims = [(q.astype(np.float32), n.astype(np.float32), t.astype(np.uint32), k) for q, n, t, k in prims]
    else:
        prims = [shaded(p, tri) + (colour,)]
    count = int(sum(len(t) for _, _, t, _ in prims))
    mi = model.add_mesh(fix["file"], prims)
    u = {"id": new_id, "file": fix["file"], "config": "Default", "kind": fix["kind"], "group": fix.get("group"),
         "folder": folder, "chapter": fix["chapter"], "treeOrder": prev["u"].get("treeOrder", 10 ** 6), "pattern": False,
         "fixed": False, "virtual": False, "innerParts": inner, "mesh": mi, "triangles": count,
         "matrix": None, "box": None, "centre": None, "addedFrom": name}
    n = {"name": new_id, "mesh": mi, "matrix": None, "extras": {"id": new_id, "kind": fix["kind"], "file": fix["file"]}}
    it = {"u": u, "n": n}
    model.items.insert(model.items.index(prev) + 1, it)
    model.set_pose(it, m)
    for g in parts.get("groups", []):
        if g["id"] == fix.get("group"):
            g["members"].append(new_id)
    model.files_used[name] = sha1(data)
    shut = "closed"
    if step:
        vol = float(model.solid(new_id).volume())
        shut = model.notes.get(mi, "closed")
        lines.insert(0, "a STEP file of %s in %s%s; it takes %.2f MB in model.glb" % (
            "1 part" if inner == 1 else "%d parts" % inner, "1 colour" if len(prims) == 1 else "%d colours" % len(prims),
            ", light detail" if fix.get("detail") == "light" else "",
            sum(q.nbytes + n.nbytes + t.size * (2 if len(q) < 65535 else 4) for q, n, t, _ in prims) / 1e6))
    out["did"] = ["added %s (file %s, kind %s, chapter %s) from %s: %d triangles, %.1f x %.1f x %.1f mm, %.0f mm3, %s" % (
        new_id, fix["file"], fix["kind"], fix["chapter"], name, count, *size, vol, shut)] + lines + [
        "listed after %s" % prev["u"]["id"]]
    out["added"] = [new_id]
    out["units"] = {new_id: {"centre": [round(v, 3) for v in u["centre"]], "box": [[round(v, 3) for v in b] for b in u["box"]],
                             "mesh_sha1": sha1(data)}}
    out["changed"] = [new_id]


def fix_add(model, fix, what, out):
    if "mesh" in fix:
        if "copy" in fix:
            raise Stop("%s: give \"copy\" (a unit of the model) or \"mesh\" (a file), not both" % what)
        return fix_add_mesh(model, fix, what, out)
    need(fix, what, ("copy",), ("turn", "shift", "id"))
    src = model.item(fix["copy"], what + ": copy: unit")
    m, lines = model.motion(fix, what)
    new_id = next_id(model, src["u"]["id"])
    if "id" in fix and fix["id"] != new_id:
        raise Stop("%s: the copy of %s gets the id %r, the fix expects %r (ids follow the order of the list)" % (
            what, src["u"]["id"], new_id, fix["id"]))
    u, n = copy.deepcopy(src["u"]), copy.deepcopy(src["n"])
    u["id"] = new_id
    u["fixed"] = False
    u["copyOf"] = src["u"]["id"]
    n["name"] = new_id
    n.setdefault("extras", {})["id"] = new_id
    it = {"u": u, "n": n}
    at = model.items.index(src) + 1
    while at < len(model.items) and model.items[at]["u"].get("copyOf") == src["u"]["id"]:
        at += 1                                          # after the original and the copies it already has
    model.items.insert(at, it)
    model.set_pose(it, m @ np.array(src["u"]["matrix"]).reshape(4, 4))
    for g in model.parts.get("groups", []):
        if src["u"]["id"] in g.get("members", []):
            g["members"].append(new_id)
    out["did"] = ["added %s, a copy of %s (file %s)" % (new_id, src["u"]["id"], u["file"])] + lines
    out["added"] = [new_id]
    out["units"] = {new_id: {"centre": [round(v, 3) for v in u["centre"]],
                             "from_the_original_mm": round(float(np.linalg.norm(np.array(u["centre"]) - np.array(src["u"]["centre"]))), 4)}}
    out["changed"] = [new_id]


def fix_replace(model, fix, what, out):
    need(fix, what, ("unit", "file", "face"), ("axis", "like", "spin", "new axis"))
    it = model.item(fix["unit"], what + ": unit")
    u, n = it["u"], it["n"]
    uid = u["id"]
    face = fix["face"]
    against = isinstance(face, dict) and set(face) == {"against"} and isinstance(face["against"], str)
    if not against and (not isinstance(face, dict) or "towards" not in face or set(face) - {"towards", "at"}
                        or face.get("at", "largest") not in ("largest", "end")):
        raise Stop("%s: \"face\" is { \"against\": \"<unit id>\" } or { \"towards\": \"<unit id>\" | [x, y, z], \"at\": \"largest\" | \"end\" }" % what)
    at = "against" if against else face.get("at", "largest")
    if against:
        other = model.item(face["against"], what + ": face: against: unit")["u"]
        if other["id"] == uid:
            raise Stop("%s: a part does not lie against itself" % what)
    # ---- whose geometry
    if "like" in fix:
        donor = model.item(fix["like"], what + ": like: unit")["u"]
        if donor["file"] != fix["file"]:
            raise Stop("%s: unit %s is file %r, not %r" % (what, donor["id"], donor["file"], fix["file"]))
    else:
        donors = [x["u"] for x in model.items if x["u"]["file"] == fix["file"]]
        if not donors:
            low = str(fix["file"]).lower()
            close = sorted({x["u"]["file"] for x in model.items if low in x["u"]["file"].lower() or x["u"]["file"].lower() in low})[:6]
            raise Stop("%s: no unit of the model has the file %r%s. Only geometry that is in the model can be used" % (
                what, fix["file"], "; close: %s" % ", ".join(close) if close else ""))
        if len({d["mesh"] for d in donors}) > 1:
            raise Stop("%s: file %r is in the model with %d different geometries (configurations %s): name the unit to take it from with \"like\"" % (
                what, fix["file"], len({d["mesh"] for d in donors}), ", ".join(sorted({str(d.get("config")) for d in donors}))))
        donor = donors[0]
    old_file, old_mesh = u["file"], u["mesh"]
    m_old = model.matrix(uid)
    c_old = np.array(u["centre"], dtype=np.float64)
    # ---- the old part: axis and face, in the world
    p_o, d_o, text = model.axis(fix.get("axis", {"axis of": uid}), what + ": axis")
    look = model.towards(face["against"] if against else face["towards"], c_old, what + ": face")
    if abs(float(look @ d_o)) < 0.05:
        raise Stop("%s: \"%s\" is square to the axis: it cannot say which face is meant" % (what, "against" if against else "towards"))
    if look @ d_o < 0:
        d_o = -d_o
    pw_old = model.world_points(uid)
    lo_o, hi_o = float((pw_old @ d_o).min()), float((pw_old @ d_o).max())
    if against:
        mine = flat_faces(pw_old, model.unit_mesh(uid)[1], d_o)
        theirs = flat_faces(model.world_points(other["id"]), model.unit_mesh(other["id"])[1], -d_o)
        pairs = sorted(((min(a, b), t, a, abs(t + s)) for t, a in mine for s, b in theirs if abs(t + s) < 0.03), reverse=True)
        if not pairs:
            near = min((abs(t + s) for t, _ in mine for s, _ in theirs), default=None)
            raise Stop("%s: %s has no flat face, square to the axis, that lies against %s%s" % (
                what, uid, other["id"], "" if near is None else " (the closest pair of faces is %.3f mm apart)" % near))
        _, t_o, area_o, _ = pairs[0]
        from_end = hi_o - t_o
    else:
        try:
            t_o, area_o = flat_face(pw_old, model.unit_mesh(uid)[1], d_o, at)
        except Stop as e:
            raise Stop("%s: the old part: %s" % (what, e))
    # ---- the new geometry: axis and face, in its own coordinates
    pn, tn = model.mesh(donor["mesh"])
    r_old = m_old[:3, :3]
    if "new axis" in fix:
        na = fix["new axis"]
        if not isinstance(na, dict) or set(na) != {"point", "direction"}:
            raise Stop("%s: \"new axis\" is { \"point\", \"direction\" } in the new geometry's own coordinates" % what)
        p_n, a_n = np.asarray(na["point"], dtype=np.float64).reshape(-1), unit3(na["direction"], what + ": new axis: \"direction\"")
        if p_n.shape != (3,) or not np.all(np.isfinite(p_n)):
            raise Stop("%s: new axis: \"point\" must be three numbers" % what)
    else:
        try:
            p_n, a_n, _ = model.mesh_axis(donor["mesh"])
        except Stop as e:
            raise Stop("%s: the geometry of %s has %s (or give \"new axis\")" % (what, fix["file"], e))
        if (r_old @ a_n) @ d_o < 0:
            a_n = -a_n
        if (r_old @ a_n) @ d_o < 0.5:                    # which end is which cannot be told from the old part any more
            raise Stop("%s: in their own frames the axes of %s and %s are %.0f degrees apart: the two files are not drawn alike. "
                       "Give \"new axis\": { \"point\": [%.3f, %.3f, %.3f], \"direction\": [%.4f, %.4f, %.4f] } if that direction (in the new "
                       "file's own coordinates) shall look the way of \"%s\", the opposite one if not" % (
                           what, old_file, fix["file"], np.degrees(np.arccos(np.clip((r_old @ a_n) @ d_o, -1, 1))),
                           *p_n, *a_n, "against" if against else "towards"))
    if against:
        cand = flat_faces(pn, tn, a_n)
        end_n = float((pn @ a_n).max())
        fit = sorted((abs(a - area_o), t, a) for t, a in cand if abs((end_n - t) - from_end) < 0.05 and 0.5 * area_o < a < 2.0 * area_o)
        if not fit:
            raise Stop("%s: the face of %s against %s lies %.3f mm behind that end of the part and measures %.1f mm2; the geometry of %s "
                       "has no such face. Its flat faces that look the same way (mm behind its end: mm2): %s. The two parts are not "
                       "alike at that end: use \"face\": { \"towards\": ..., \"at\": ... }" % (
                           what, uid, other["id"], from_end, area_o, fix["file"],
                           ", ".join("%.2f: %.0f" % (end_n - t, a) for t, a in cand if a > 1.0) or "none"))
        _, t_n, area_n = fit[0]
    else:
        try:
            t_n, area_n = flat_face(pn, tn, a_n, at)
        except Stop as e:
            raise Stop("%s: the new part: %s" % (what, e))
    spin = float(fix.get("spin", 0.0))
    r_new = rotation(d_o, spin) @ rotation_between(r_old @ a_n, d_o) @ r_old
    q_n = p_n + (t_n - p_n @ a_n) * a_n                  # the point of the new axis in the face, own coordinates
    q_o = p_o + (t_o - p_o @ d_o) * d_o                  # the same point of the old part, world
    m_new = np.eye(4)
    m_new[:3, :3] = r_new
    m_new[:3, 3] = q_o - r_new @ q_n
    for k in ("file", "config", "kind", "virtual", "innerParts", "triangles", "mesh"):
        if k in donor:
            u[k] = copy.deepcopy(donor[k])
    n["mesh"] = donor["mesh"]
    ex = n.setdefault("extras", {})
    ex["file"], ex["kind"] = u["file"], u["kind"]
    u["fileExtracted"] = old_file
    model.set_pose(it, m_new)
    pw_new = model.world_points(uid)
    lo_n, hi_n = float((pw_new @ d_o).min()), float((pw_new @ d_o).max())
    turn = np.degrees(np.arccos(np.clip((np.trace(r_new @ r_old.T) - 1) / 2, -1, 1)))
    out["did"] = [
        "%s: file %s -> %s (geometry of %s, mesh %d -> %d)" % (uid, old_file, u["file"], donor["id"], old_mesh, u["mesh"]),
        "kept: %s, through [%.3f, %.3f, %.3f] along [%.4f, %.4f, %.4f]" % (text, *p_o, *d_o),
        "kept: the %s (%s)" % (
            "outermost point looking that way" if at == "end" else
            "flat face that lies against %s, %.3f mm behind that end of the part" % (other["id"], from_end) if against else
            "largest flat face looking that way",
            "end to end" if at == "end" else "old part %.1f mm2, new part %.1f mm2" % (area_o, area_n)),
        "along the axis, from that face: the old part reached from %.3f to %+.3f mm, the new one from %.3f to %+.3f mm" % (
            lo_o - t_o, hi_o - t_o, lo_n - t_o, hi_n - t_o),
        "the part's own frame was turned %.3f degrees%s" % (turn, " (spin %g)" % spin if spin else ""),
    ]
    out["units"] = {uid: {"file_before": old_file, "file_after": u["file"],
                          "reach_before_mm": [round(lo_o - t_o, 3), round(hi_o - t_o, 3)],
                          "reach_after_mm": [round(lo_n - t_o, 3), round(hi_n - t_o, 3)],
                          "face_area_mm2": None if at == "end" else [round(area_o, 2), round(area_n, 2)],
                          "frame_turned_deg": round(float(turn), 4),
                          "centre_moved_mm": round(float(np.linalg.norm(np.array(u["centre"]) - c_old)), 4)}}
    out["changed"] = [uid]


KINDS = {"move": fix_move, "replace": fix_replace, "remove": fix_remove, "join": fix_join, "add": fix_add, "colour": fix_colour}


# ====================================================================== the checks
def neighbours(model, uid):
    """-> ({other: [shared mm3, mean thickness mm]}, [units touched]) for one unit of a model."""
    me = model.item(uid)["u"]
    lo, hi = np.array(me["box"][0]) - TOUCH, np.array(me["box"][1]) + TOUCH
    a = model.solid(uid)
    shared, touch = {}, []
    for it in model.items:
        o = it["u"]
        if o["id"] == uid or np.any(np.array(o["box"][0]) > hi) or np.any(np.array(o["box"][1]) < lo):
            continue
        b = model.solid(o["id"])
        gap = a.min_gap(b, TOUCH * 4)
        if gap > TOUCH:
            continue
        touch.append(o["id"])
        if gap <= 1e-6:
            x = a ^ b
            v = 0.0 if x.is_empty() else float(x.volume())
            if v >= SHARED_MIN:
                s = float(x.surface_area())
                shared[o["id"]] = [round(v, 3), round(2.0 * v / s, 3) if s > 0 else 0.0]
    return shared, sorted(touch)


def compare(before, after, uid):
    """What one touched unit shares and touches, extraction against result."""
    was = neighbours(before, uid) if uid in before.ids() else ({}, [])
    parts = after.item(uid)["u"].get("joined", []) if uid in after.ids() else []
    if parts:                                            # what its parts shared and touched before they were one
        had, near = {}, set()
        for x in parts:
            if x in before.ids():
                s, t = neighbours(before, x)
                near |= set(t) - set(parts)
                for other, (v, thick) in s.items():
                    if other not in parts:
                        v0, thick0 = had.get(other, (0.0, 0.0))
                        had[other] = [round(v0 + v, 3), max(thick0, thick)]
        was = (had, sorted(near))
    now = neighbours(after, uid) if uid in after.ids() else ({}, [])
    src = after.item(uid)["u"].get("copyOf") if uid in after.ids() else None
    ref = neighbours(before, src)[0] if src and src in before.ids() else {}
    rows = []
    for other in sorted(set(was[0]) | set(now[0])):
        b, a = was[0].get(other), now[0].get(other)
        o = ref.get(other)
        if b is None and o is not None and abs(a[0] - o[0]) <= 0.2 * o[0] + 0.05:
            verdict = "as its original"
        elif b is None:
            verdict = "NEW OVERLAP"
        elif a is None:
            verdict = "overlap gone"
        elif a[0] > b[0] * 1.2 + 0.05:
            verdict = "OVERLAP GREW"
        elif a[0] < b[0] * 0.8 - 0.05:
            verdict = "overlap smaller"
        else:
            verdict = "as before"
        rows.append({"with": other, "before": b, "after": a, "verdict": verdict})
        if src and o is not None:
            rows[-1]["original"] = o
    gone, came = sorted(set(was[1]) - set(now[1])), sorted(set(now[1]) - set(was[1]))
    res = {"shares": rows, "touches_before": was[1], "touches_after": now[1],
           "no_longer_touches": gone, "newly_touches": came}
    if src:
        res["copy_of"] = src
        res["original_shares"] = {k: v for k, v in sorted(ref.items())}
    return res


# ====================================================================== the run
def load_fixes(path):
    if not os.path.exists(path):
        return [], "no fixes file"
    try:
        with open(path, encoding="utf-8-sig") as f:         # PowerShell and some editors put a mark in front of the text
            data = json.load(f)
    except (OSError, ValueError) as e:
        raise Stop("%s cannot be read: %s" % (path, e))
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("fixes"), list):
        raise Stop("%s must be { \"version\": 1, \"fixes\": [ ... ] }" % path)
    for i, fx in enumerate(data["fixes"]):
        what = "fix %d" % (i + 1)
        if not isinstance(fx, dict) or fx.get("fix") not in KINDS:
            raise Stop("%s: \"fix\" must be one of %s, got %r" % (what, ", ".join(KINDS), fx.get("fix") if isinstance(fx, dict) else fx))
        if not isinstance(fx.get("why"), str) or not fx["why"].strip():
            raise Stop("%s (%s): \"why\" is missing: every correction of the model says who wanted it and why" % (what, fx["fix"]))
    return data["fixes"], None


def keep_extraction(kdir, glb0, parts0):
    """First run: put the untouched model away. New files, never links to the ones in model/."""
    os.makedirs(kdir, exist_ok=True)
    for name, data in (("model.glb", glb0), ("parts.json", parts0)):
        replace_file(os.path.join(kdir, name), data)
    print("first run: the present model was kept as the extraction in %s" % kdir)


def extraction(work):
    """The untouched extraction -> (glb bytes, parts bytes, folder to keep it in on a first run, else None)."""
    mdir = os.path.join(work, "model")
    kdir = os.path.join(mdir, KEPT)
    paths = [os.path.join(mdir, "model.glb"), os.path.join(mdir, "parts.json")]
    for p in paths:
        if not os.path.exists(p):
            raise Stop("%s is missing: this is not a work folder with a model" % p)
    now = [read_bytes(p) for p in paths]
    try:
        mark = json.loads(now[1].decode("utf-8")).get(MARK)
    except ValueError as e:
        raise Stop("%s is not valid JSON: %s" % (paths[1], e))
    kept_paths = [os.path.join(kdir, "model.glb"), os.path.join(kdir, "parts.json")]
    have = [os.path.exists(p) for p in kept_paths]
    if not any(have):
        if mark:
            raise Stop("%s holds a corrected model, but the extraction it was made from (%s) is gone. "
                       "Put the folder back, or run build_model.py again" % (mdir, kdir))
        return now[0], now[1], kdir
    if not all(have):
        raise Stop("%s holds only one of model.glb and parts.json: put the folder back or delete it" % kdir)
    kept = [read_bytes(p) for p in kept_paths]
    if now != kept:
        ours = isinstance(mark, dict) and mark.get("extraction") == {"model.glb": sha1(kept[0]), "parts.json": sha1(kept[1])}
        if not ours:
            raise Stop("%s holds a model that is neither the kept extraction (%s) nor this tool's work from it: a new extraction? "
                       "Delete %s to take the present model as the extraction, then run again" % (mdir, kdir, kdir))
    return kept[0], kept[1], None


def run(args):
    work = args.work
    mdir = os.path.join(work, "model")
    fixes_path = args.fixes or os.path.join(work, FIXES_FILE)
    fixes, none_why = ([], "--undo") if args.undo else load_fixes(fixes_path)
    glb0, parts0, keep_in = extraction(work)
    newline = "\r\n" if b"\r\n" in parts0 else "\n"
    report_path = os.path.join(mdir, REPORT_FILE)
    out_glb, out_parts = os.path.join(mdir, "model.glb"), os.path.join(mdir, "parts.json")

    if not fixes:
        print("%s: the model is the extraction, byte for byte" % ("--undo" if args.undo else none_why or "the list of fixes is empty"))
        if args.check:
            same = read_bytes(out_glb) == glb0 and read_bytes(out_parts) == parts0
            print("--check: nothing written; the present model %s the extraction" % ("is" if same else "IS NOT"))
            return
        if keep_in:
            keep_extraction(keep_in, glb0, parts0)
        if read_bytes(out_glb) != glb0:
            replace_file(out_glb, glb0)
        if read_bytes(out_parts) != parts0:
            replace_file(out_parts, parts0)
        if os.path.exists(report_path):
            os.remove(report_path)
        return

    before = Model(json.loads(parts0.decode("utf-8")), *parse_glb(glb0))
    after = Model(json.loads(parts0.decode("utf-8")), *parse_glb(glb0))
    after.work = work
    if MARK in after.parts:
        raise Stop("the kept extraction already carries \"%s\": it is not an extraction" % MARK)
    faithful = glb_bytes(before.gltf, before.binc) == glb0 and parts_bytes(before.parts, newline) == parts0
    report = {"fixes_file": FIXES_FILE.replace("\\", "/"),
              "extraction": {"model.glb": sha1(glb0), "parts.json": sha1(parts0)}, "fixes": []}
    touched, order = {}, []
    for i, fx in enumerate(fixes):
        what = "fix %d (%s)" % (i + 1, fx["fix"])
        out = {"n": i + 1, "fix": fx["fix"], "why": fx["why"]}
        KINDS[fx["fix"]](after, fx, what, out)
        for uid in out.get("changed", []) + out.get("removed", []):
            touched.setdefault(uid, []).append(i + 1)
            if uid not in order:
                order.append(uid)
        ids = set(out.get("changed", []) + out.get("removed", []))
        out["mates_left_alone"] = sum(1 for m in after.parts.get("mates", []) if m["a"].get("unit") in ids or m["b"].get("unit") in ids)
        report["fixes"].append(out)

    # ---- bring the two files in line
    after.parts["units"] = [it["u"] for it in after.items]
    nodes = [it["n"] for it in after.items]
    after.root["children"] = list(range(len(nodes)))
    after.gltf["nodes"] = nodes + [after.root]
    after.gltf["scenes"] = [{"nodes": [len(nodes)]}]
    ids = after.ids()
    if len(set(ids)) != len(ids):
        raise Stop("two units would share an id: %s" % sorted({i for i in ids if ids.count(i) > 1}))
    after.parts[MARK] = {
        "by": "patch_model.py", "fixes": report["fixes_file"], "extraction": report["extraction"],
        "applied": ["%d %s: %s" % (o["n"], o["fix"], o["did"][0]) for o in report["fixes"]],
        "units": {"extracted": len(before.items), "now": len(after.items)}}
    if after.files_used:
        after.parts[MARK]["mesh_files"] = dict(sorted(after.files_used.items()))

    # ---- the checks
    print("%d fixes from %s; units %d -> %d" % (len(fixes), fixes_path, len(before.items), len(after.items)))
    checks = {}
    for uid in order:
        checks[uid] = compare(before, after, uid)
        checks[uid]["fixes"] = touched[uid]
    for o in report["fixes"]:
        print("\nfix %d  %s   why: %s" % (o["n"], o["fix"], o["why"]))
        for ln in o["did"]:
            print("    " + ln)
        if o["mates_left_alone"]:
            print("    %d mates of parts.json name these units; they are left as the CAD has them" % o["mates_left_alone"])
    print("\nwhat the touched units share with others (extraction -> result) and what they touch:")
    for uid in order:
        c = checks[uid]
        now = after.item(uid)["u"] if uid in after.ids() else None
        was = before.item(uid)["u"] if uid in before.ids() else None
        print("  %s   (fix %s)%s" % (uid, ", ".join(str(n) for n in c["fixes"]),
                                    "   now file %s" % now["file"] if now and was and now["file"] != was["file"] else ""))
        for ln in compare_lines(c):
            print(ln)
    report["units"] = checks
    report["not_exact"] = {after.gltf["meshes"][mi].get("name", str(mi)): why
                           for mi, why in sorted({**before.notes, **after.notes}.items())}
    for name, why in report["not_exact"].items():
        print("  note: %s is %s" % (name, why))
    worse = [(uid, r["with"], r["verdict"]) for uid in order for r in checks[uid]["shares"] if r["verdict"] in ("NEW OVERLAP", "OVERLAP GREW")]
    report["worse"] = [{"unit": a, "with": b, "verdict": v} for a, b, v in worse]
    report["units_extracted"], report["units_now"] = len(before.items), len(after.items)
    print("\n%d overlaps are new or grew%s" % (len(worse), ": read them above" if worse else ""))
    if not faithful:
        print("note: the extraction is not formatted as this tool writes; the corrected files hold the same data in this tool's format")

    binary = after.drop_unused() if after.joined else after.binary()
    glb1, parts1 = glb_bytes(after.gltf, binary), parts_bytes(after.parts, newline)
    rep1 = (json.dumps(report, indent=1) + "\n").encode("utf-8")
    if args.check:
        print("--check: nothing written (model.glb would be %d bytes, sha1 %s; parts.json sha1 %s)" % (len(glb1), sha1(glb1)[:12], sha1(parts1)[:12]))
        return
    if keep_in:
        keep_extraction(keep_in, glb0, parts0)
    replace_file(out_glb, glb1)
    replace_file(out_parts, parts1)
    replace_file(report_path, rep1)
    home = os.path.join(work, FIXES_FILE)
    if os.path.realpath(fixes_path) != os.path.realpath(home):
        given = read_bytes(fixes_path)
        if not os.path.exists(home) or read_bytes(home) != given:
            if os.path.exists(home):
                replace_file(home + ".bak", read_bytes(home))
                print("the fixes file that was there is kept as %s.bak" % home)
            os.makedirs(os.path.dirname(home), exist_ok=True)
            replace_file(home, given)
            print("the fixes were copied to %s: later runs without --fixes apply them again" % home)
    print("written: %s (sha1 %s), parts.json (sha1 %s), %s" % (out_glb, sha1(glb1)[:12], sha1(parts1)[:12], REPORT_FILE))


def compare_lines(c):
    lines = []
    for r in c["shares"]:
        b, a = r["before"], r["after"]
        lines.append("      %-15s %-56s %s -> %s%s" % (
            r["verdict"], r["with"], "nothing" if b is None else "%.3f mm3, %.3f mm thick" % tuple(b),
            "nothing" if a is None else "%.3f mm3, %.3f mm thick" % tuple(a),
            "   (its original %s: %.3f mm3, %.3f mm thick)" % (c["copy_of"], *r["original"]) if "original" in r else ""))
    if not c["shares"]:
        lines.append("      shares nothing with any unit, before or after")
    if c["no_longer_touches"]:
        lines.append("      no longer touches: %s" % ", ".join(c["no_longer_touches"]))
    if c["newly_touches"]:
        lines.append("      newly touches:     %s" % ", ".join(c["newly_touches"]))
    lines.append("      touches now:       %s" % (", ".join(c["touches_after"]) or "nothing"))
    return lines


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("work", help="work directory holding model/model.glb, model/parts.json and review/model_fixes.json")
    ap.add_argument("--check", action="store_true", help="report only, write nothing")
    ap.add_argument("--undo", action="store_true", help="put the extraction back")
    ap.add_argument("--fixes", help="another fixes file than <work>/review/model_fixes.json")
    args = ap.parse_args()
    try:
        run(args)
    except Stop as e:
        print("\npatch_model: NOTHING WAS WRITTEN. %s" % e, file=sys.stderr, flush=True)
        sys.exit(2)


if __name__ == "__main__":
    main()
