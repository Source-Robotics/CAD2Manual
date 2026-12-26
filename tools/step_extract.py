"""Read one STEP file of a whole assembly and write what the manual builder needs: the way in without SolidWorks.

Writes in <out_dir> the files sw_extract.py writes, so that build_model.py and everything after it work the same:
  assembly.step   a copy of the file (with --bodies: written again, every body a part of its own; an assembly that keeps
                  its parts in files of their own: written again as one file)
  tree.json       every component: name, parent, file, position; the fields of sw_extract.py plus
                    "step"          which occurrence of the STEP file it is (build_model.py joins by it)
                    "file"          the part's name, "assembly" true for an assembly
                    "one_unit"      true for an assembly that moves as one piece, "one_unit_why" the reason
  features.json   the order of the components as the file lists them. A STEP file has no mates and no folders
  docs.json       every part once: how often it is used, its volume and surface, how many bodies it has
  summary.json    the source, the program that wrote it, its unit of length, and "findings": what is odd about the file
  progress.log

usage: python step_extract.py <assembly.step> <out_dir> [--bodies]
  --bodies   a part that holds several bodies becomes an assembly with one part per body. For a file in which the CAD
             merged the whole assembly into one part. Bodies that belong together then have to be said:
             build_model.py --one "<name>"
exit code 0: done. 2: the file cannot be used and nothing was written; the message says what to do.

NAMES. A component is called by its product name ("Bracket"), or, when no person chose that one ("SOLID-3", "Body2",
empty), by the name of its use in the assembly. Its id is that name with a number per assembly, "Bracket-1", "Bracket-2",
nested with "/": the same file always gives the same ids. Two parts with one name but different geometry are told apart:
"Bracket" and "Bracket (2)". SolidWorks writes "<file>_<configuration>": "Bracket_Bracket" is "Bracket". Fusion's
version number at the end ("Bracket v7") is left out. An outer assembly that holds nothing but one assembly is left out.

ONE PIECE. An assembly in the file is either one the designer built (its parts are put together in the manual) or a thing
that came in from somewhere else and moves as one: a circuit board with a hundred resistors, a motor with its shaft. In a
SolidWorks extraction the file name says so ("board.STEP"). In a STEP file it is one piece when
  - its name still ends in .step, .stp, .igs, ...
  - it holds one single part (the electronics CAD wraps every resistor like that)
  - its parts carry names only a converter gives ("SOLID-1", "COMPOUND")
  - it is called a board and holds no screws, or half of its parts are named like electronics ("R_0603_1608Metric")
  - it is one flat plate with at least six small parts sitting on it, and no screw or other machine part among them
  - it is named after a bought thing (bearing, motor, sensor, switch, connector, fan) and holds no screws, belts, brackets
Everything else is a sub-assembly of the designer. When the rule is wrong, say it: build_model.py (or new_manual.py)
--one "<name>" keeps it in one piece, --apart "<name>" takes it apart.
"""
import argparse
import json
import os
import re
import shutil
import sys
import time
from collections import Counter, defaultdict

import numpy as np

import cad_common as cc

BOUGHT = re.compile(r"connector|(?<![a-z])fan(?![a-z])|switch|button|(?<![a-z])(display|lcd|oled|battery|relay|solenoid|valve|fitting|pump|jack|"
                    r"camera|actuator|socket|plug)(?![a-z])|power[ _-]*supply|(?<![a-z])psu(?![a-z])|gx-?\d\d|usb|linear[ _-]*(rail|guide)", re.I)
DESIGNED = re.compile(r"assem|assy|(?<![a-z])(asm|group|unit|module|baugruppe|sub|kit)(?![a-z])", re.I)
MACHINE = ("fastener", "nut", "washer", "insert", "bearing", "motor", "belt", "pulley", "coupler")
MAX_NAME = 120


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("step")
    ap.add_argument("out_dir")
    ap.add_argument("--bodies", action="store_true", help="make every body of a part with several bodies a part of its own")
    args = ap.parse_args()
    try:
        size = cc.check_step(args.step)
        Extraction(args.step, args.out_dir, size).run(args.bodies)
    except cc.StepError as e:
        print("\nstep_extract: %s" % e, file=sys.stderr, flush=True)
        sys.exit(2)


# ====================================================================== geometry of one part
class Shape:
    """Coarse triangles of one part definition: enough for its size, its surface and a comparison."""

    def __init__(self, label):
        from OCP.BRep import BRep_Tool
        from OCP.BRepMesh import BRepMesh_IncrementalMesh
        from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID
        from OCP.TopExp import TopExp_Explorer
        from OCP.TopLoc import TopLoc_Location
        from OCP.TopoDS import TopoDS
        from OCP.XCAFDoc import XCAFDoc_ShapeTool
        shape = XCAFDoc_ShapeTool.GetShape_s(label)
        BRepMesh_IncrementalMesh(shape, 0.5, False, 0.8, True)
        pts, vol, area, self.faces = [], 0.0, 0.0, 0
        it = TopExp_Explorer(shape, TopAbs_FACE)
        while it.More():
            self.faces += 1
            face = TopoDS.Face_s(it.Current()) if hasattr(TopoDS, "Face_s") else TopoDS.Face(it.Current())
            loc = TopLoc_Location()
            tri = BRep_Tool.Triangulation_s(face, loc)
            if tri is not None and tri.NbTriangles():
                t = loc.Transformation()
                P = np.array([(p.X(), p.Y(), p.Z()) for p in (tri.Node(i).Transformed(t) for i in range(1, tri.NbNodes() + 1))])
                T = np.array([tri.Triangle(i).Get() for i in range(1, tri.NbTriangles() + 1)]) - 1
                T = T.reshape(-1, 3)
                n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
                area += float(np.linalg.norm(n, axis=1).sum()) / 2
                sign = -1.0 if "REVERSED" in str(it.Current().Orientation()) else 1.0
                vol += sign * float((P[T[:, 0]] * n).sum()) / 6
                pts.append(P)
            it.Next()
        self.solids = 0
        it = TopExp_Explorer(shape, TopAbs_SOLID)
        while it.More():
            self.solids += 1
            it.Next()
        self.P = np.vstack(pts) if pts else np.zeros((0, 3))
        self.volume, self.area = abs(vol), area

    @property
    def dims(self):
        return self.P.max(0) - self.P.min(0) if len(self.P) else np.zeros(3)

    def same(self, other):
        return (self.faces == other.faces and self.solids == other.solids
                and abs(self.area - other.area) <= 1e-3 * max(self.area, other.area, 1e-9)
                and abs(self.volume - other.volume) <= 1e-3 * max(self.volume, other.volume, 1.0))


# ====================================================================== the file
class Node:
    __slots__ = ("i", "o", "kids", "parent", "base", "id", "one", "why", "sig", "dropped")

    def __init__(self, i, o):
        self.i, self.o, self.kids, self.parent = i, o, [], None
        self.base = self.id = self.why = self.sig = None
        self.one = self.dropped = False


class Extraction:
    def __init__(self, path, out, size):
        self.path, self.out, self.size = os.path.abspath(path), os.path.abspath(out), size
        self.t0 = time.perf_counter()
        self.lines, self.findings = [], []

    def log(self, msg):
        line = "%7.1fs  %s" % (time.perf_counter() - self.t0, msg)
        self.lines.append(line)
        print(line, flush=True)

    def find(self, kind, text, **more):
        self.findings.append(dict({"kind": kind, "text": text}, **more))

    def run(self, bodies):
        self.head = cc.step_header(self.path)
        self.log("reading %s (%.1f MB; written by %s; unit %s)" % (os.path.basename(self.path), self.size / 1e6,
                                                                  self.head["program"] or "an unknown program", self.head["unit"] or "not stated"))
        apart = cc.external_parts(self.path)
        gone = [n for n in apart if not os.path.isfile(os.path.join(os.path.dirname(self.path), n))]
        if gone:
            raise cc.StepError("%s holds only where the parts sit; the parts are files of their own, and %d of %d are not beside it (%s): export the assembly as "
                               "one single STEP file, or put all its files in one folder" % (os.path.basename(self.path), len(gone), len(apart), ", ".join(gone[:5])))
        doc = cc.read_step(self.path)
        source = self.path
        os.makedirs(self.out, exist_ok=True)
        target = os.path.join(self.out, "assembly.step")
        if bodies:
            n = split_bodies(doc)
            if n:
                write_step(doc, target)
                doc, source = cc.read_step(target), target
            self.log("--bodies: %d part%s with several bodies taken apart" % (n, "" if n == 1 else "s"))
        if apart and source != target:
            write_step(doc, target)
            doc, source = cc.read_step(target), target
            self.log("the parts are %d files of their own beside this one; written together as one file" % len(apart))
        self.whole, occ = cc.walk_step(doc)
        if not occ:
            raise cc.StepError("%s holds no part: export the assembly again as STEP AP214" % os.path.basename(self.path))
        self.log("occurrences: %d (%d parts)" % (len(occ), sum(1 for o in occ if not o["is_asm"])))
        self.shapes = {}
        for o in occ:
            if not o["is_asm"] and o["def"] not in self.shapes:
                self.shapes[o["def"]] = Shape(o["label"])
        if not any(s.faces for s in self.shapes.values()):
            raise cc.StepError("%s holds no surfaces, only points or lines: export the assembly as STEP with solid bodies" % os.path.basename(self.path))
        self.log("part definitions measured: %d" % len(self.shapes))
        nodes = [Node(i, o) for i, o in enumerate(occ)]
        for n in nodes:
            if n.o["parent"] is not None:
                n.parent = nodes[n.o["parent"]]
                n.parent.kids.append(n)
        self.top = [n for n in nodes if n.parent is None]
        self.unwrap()
        self.nodes = [n for n in nodes if not n.dropped]
        self.name()
        self.judge()
        self.look()
        if source != target:
            shutil.copyfile(source, target)
        self.write()

    # ------------------------------------------------------------------ names
    def unwrap(self):
        """An outer level that holds nothing but one assembly says nothing: what is inside it is the top."""
        while len(self.top) == 1 and self.top[0].o["is_asm"] and self.top[0].kids:
            n = self.top[0]
            n.dropped = True
            name = n.o["product"] or n.o["name"]
            if cc.is_generic(self.whole) and not cc.is_generic(name):
                self.whole = name
            self.log("the outer level \"%s\" holds everything and is left out" % name)
            self.top = n.kids
            for k in n.kids:
                k.parent = None

    def clean(self, name):
        s = re.sub(r"[\x00-\x1f\x7f]+", " ", name or "").strip()
        s = re.sub(r"\s+", " ", s)
        s = re.sub(r"_[_? ]{2,}$", "", s)                                   # SolidWorks: a configuration name in letters it could not write
        m = re.match(r"^(.+)_\1$", s)                                       # SolidWorks: <file>_<configuration>
        if m:
            s = m.group(1)
        if re.search(r"fusion|autodesk translation", self.head["program"], re.I):
            s = re.sub(r" v\d+$", "", s)
        return s[:MAX_NAME].strip()

    def name(self):
        for n in self.nodes:
            product, use = self.clean(n.o["product"]), self.clean(n.o["name"])
            use = re.sub(r"\s*(<\d+>|[:.]\d+|\(\d+\))$", "", use)          # "Bracket:1", "Bracket <2>", "Bracket.3": the number of the use
            if cc.is_generic(product) and not cc.is_generic(use):
                n.base = use
            else:
                n.base = product or use
            if not re.search(r"\w", n.base) or cc.NOBODY.match(n.base):
                n.base = "unnamed assembly" if n.o["is_asm"] else "unnamed part"
        # the wrapped single part: the outer name is the one a person chose, unless it is a converter's
        for n in self.nodes:
            if n.o["is_asm"] and len(n.kids) == 1 and cc.is_generic(n.base) and not cc.is_generic(n.kids[0].base):
                n.base = n.kids[0].base
        # one name, several shapes: "Bracket", "Bracket (2)"
        variants = defaultdict(list)                                        # (assembly?, name) -> [[a node that has it, its name]]
        taken = {(n.o["is_asm"], n.base.lower()) for n in self.nodes}       # a part may really be called "Bracket (2)"
        self.variants = {}
        for n in reversed(self.nodes):                                      # children first
            n.sig = self.shapes[n.o["def"]] if not n.o["is_asm"] else [(k.sig, np.linalg.inv(n.o["W"]) @ k.o["W"]) for k in n.kids]
        for n in self.nodes:
            key = (n.o["is_asm"], n.base.lower())
            for v in variants[key]:
                if v[0].o["def"] == n.o["def"] or same_thing(v[0], n):
                    n.base = v[1]
                    break
            else:
                k, name = 1, n.base
                while variants[key] and (n.o["is_asm"], name.lower()) in taken:
                    k += 1
                    name = "%s (%d)" % (n.base, k)
                taken.add((n.o["is_asm"], name.lower()))
                variants[key].append((n, name))
                self.variants.setdefault(key, []).append(name)
                n.base = name
        count = Counter()
        for n in self.nodes:
            short = re.sub(r"[/|\\]", "_", n.base)
            parent = n.parent.id if n.parent else None
            count[(parent, short.lower())] += 1
            n.id = "%s%s-%d" % (parent + "/" if parent else "", short, count[(parent, short.lower())])

    # ------------------------------------------------------------------ one piece, or put together in the manual
    def judge(self):
        for n in reversed(self.nodes):                                      # children first: a board inside a box is one thing in it
            if n.o["is_asm"]:
                n.one, n.why = self.one_piece(n)

    def one_piece(self, n):
        name = n.base
        kids = n.kids
        if not kids:
            return True, "it is empty"
        if cc.IMPORTED.search(re.sub(r" \(\d+\)$", "", name)):
            return True, "its name says it was imported"
        if len(kids) == 1 and (not kids[0].o["is_asm"] or kids[0].one):
            return True, "it holds one single part"
        loose = [k for k in kids if k.o["is_asm"] and not k.one]            # sub-assemblies the designer built inside it
        kinds = Counter(cc.classify(k.base) for k in kids if not cc.is_electronics(k.base))
        machine = sum(kinds[k] for k in MACHINE)
        screws = kinds["fastener"] + kinds["nut"] + kinds["washer"]
        if loose:
            return False, None
        if all(self.converter(k.base) for k in kids):
            return True, "its parts carry names only a converter gives"
        electric = sum(1 for k in kids if cc.is_electronics(k.base))
        mine = cc.classify(name)
        if electric >= 3 and electric * 2 >= len(kids) and not screws:
            return True, "a circuit board: %d of its %d parts are named like electronics" % (electric, len(kids))
        if mine == "pcb" and not machine and not DESIGNED.search(name):
            return True, "it is called a board"
        on = self.on_a_plate(n)
        if on and not machine:
            return True, "a circuit board: a plate with %d small parts on it" % on
        if (mine in ("bearing", "motor", "sensor", "insert", "nut", "washer", "fastener", "coupler") or BOUGHT.search(name)) and not DESIGNED.search(name) \
                and not cc.HOLDS.search(name.lower()):
            foreign = [k for k in kids if cc.classify(k.base) in MACHINE and cc.classify(k.base) not in (mine, "bearing") or cc.HOLDS.search(
                re.sub(r"(end|bearing|motor)[ _-]*(cap|cover|plate|housing)", "", k.base.lower())) and not cc.is_generic(k.base)]
            if not foreign:
                return True, "it is named after a bought part (%s)" % (mine if mine != "part" else BOUGHT.search(name).group(0).lower())
        return False, None

    @staticmethod
    def converter(name):
        n = re.sub(r" \(\d+\)$", "", cc.IMPORTED.sub("", name))
        return cc.CONVERTER.match(n) is not None or n in ("unnamed part", "unnamed assembly")

    def leaves(self, n):
        return [n] if not n.o["is_asm"] else [x for k in n.kids for x in self.leaves(k)]

    def on_a_plate(self, n):
        """How many small parts sit on the one flat plate of an assembly; 0 when it is not made like a circuit board."""
        parts = [x for x in self.leaves(n) if len(self.shapes[x.o["def"]].P)]
        if len(parts) < 7:
            return 0
        best = None
        for x in parts:
            s = self.shapes[x.o["def"]]
            t, a, b = sorted(s.dims)
            if 0.4 <= t <= 3.4 and a >= 10 and t < 0.15 * a and s.volume > 0.55 * t * a * b and (best is None or a * b > best[1]):
                best = (x, a * b)
        if best is None:
            return 0
        x = best[0]
        s = self.shapes[x.o["def"]]
        lo, hi = s.P.min(0), s.P.max(0)
        axis = int(np.argmin(hi - lo))
        flat = [i for i in range(3) if i != axis]
        inv = np.linalg.inv(x.o["W"])
        sits = tiny = 0
        for y in parts:
            if y is x:
                continue
            M = inv @ y.o["W"]
            P = self.shapes[y.o["def"]].P @ M[:3, :3].T + M[:3, 3]
            a, b = P.min(0), P.max(0)
            c = (a + b) / 2
            inside = all(lo[i] - 3 <= c[i] <= hi[i] + 3 for i in flat)
            touches = a[axis] <= hi[axis] + 0.4 and b[axis] >= lo[axis] - 0.4
            sits += inside and touches
            tiny += max(b - a) <= 16
        others = len(parts) - 1
        return others if sits >= 0.85 * others and tiny >= 0.6 * others else 0

    # ------------------------------------------------------------------ what is odd about the file
    def look(self):
        units = [n for n in self.nodes if self.is_unit(n)]
        self.units = units
        name = os.path.basename(self.path)
        plain = {re.sub(r" \(\d+\)$", "", n.base) for n in units}
        poor = sorted(b for b in plain if cc.is_generic(b) or b.startswith("unnamed "))
        n_poor = sum(1 for n in units if re.sub(r" \(\d+\)$", "", n.base) in poor)
        stems = Counter(cc.stem_of(b).lower() for b in plain if re.search(r"\d\D*$", b))
        serial = stems.most_common(1)[0] if stems else ("", 0)
        numbered = [b for b in plain if cc.stem_of(b).lower() == serial[0] and re.fullmatch(re.escape(serial[0]) + r"[ _.:()-]*\d+\)?", cc.IMPORTED.sub("", b).lower())]
        redo = ("Export the assembly again from the CAD it was made in, as STEP AP214, from the assembly itself (not from an IGES or a merged copy), "
                "so that every part keeps its own name")
        if len(units) >= 5 and len(numbered) > 0.6 * len(plain) and len(numbered) >= 5:
            ex = sorted(numbered, key=lambda b: (len(b), b))[:3]
            self.find("names useless", "The names in this file say nothing: %d of %d parts are only numbered (%s, ...). The manual cannot tell a screw from a "
                      "bracket by name. %s." % (sum(1 for n in units if re.sub(r" \(\d+\)$", "", n.base) in numbered), len(units), ", ".join(ex), redo))
        elif units and n_poor > 0.5 * len(units) and len(units) > 1:
            self.find("names useless", "The names in this file say nothing: %d of %d parts have no name of their own (%s). The manual cannot tell a screw from "
                      "a bracket by name. %s." % (n_poor, len(units), ", ".join('"%s"' % b for b in poor[:4]), redo))
        elif poor:
            self.find("no name", "%d part%s without a name of %s own: %s." % (
                n_poor, "" if n_poor == 1 else "s", "its" if n_poor == 1 else "their", ", ".join('"%s"' % b for b in poor[:6]) + (" ..." if len(poor) > 6 else "")),
                parts=[n.id for n in units if re.sub(r" \(\d+\)$", "", n.base) in poor])
        if any(f["kind"] == "names useless" for f in self.findings) and not any(s.solids for s in self.shapes.values()):
            self.findings[-1]["text"] = self.findings[-1]["text"].replace(" %s." % redo, "")          # said once, below
        shells = [n for n in units if self.seen(n) and not any(self.shapes[x.o["def"]].solids for x in self.leaves(n))
                  and any(self.shapes[x.o["def"]].faces for x in self.leaves(n))]
        if shells and len(shells) * 2 > len(units):
            self.find("no solids", "%d of %d parts in this file are loose surfaces, not solid bodies%s. No manual can be made from that. %s." % (
                len(shells), len(units), " (it came through an IGES file)" if any(re.search(r"\.ige?s", n.o["product"], re.I) for n in shells) else "", redo))
        elif shells:
            self.find("surfaces", "%d part%s only surfaces, not a solid body: %s. The planner judges %s by the outer shape." % (
                len(shells), " is" if len(shells) == 1 else "s are", ", ".join(n.id for n in shells[:6]) + (" ..." if len(shells) > 6 else ""),
                "it" if len(shells) == 1 else "them"), parts=[n.id for n in shells])
        if len(units) == 1:
            n = units[0]
            bodies = sum(self.shapes[x.o["def"]].solids for x in self.leaves(n))
            if n.o["is_asm"]:
                self.find("one part", "%s holds one single thing, \"%s\", taken as one piece: there is nothing to put together. If it should be taken apart: "
                          "--apart \"%s\"." % (name, n.base, n.base))
            else:
                self.find("one part", "%s holds one single part%s: there is nothing to put together. %s" % (
                    name, " made of %d bodies" % bodies if bodies > 1 else "",
                    "Export the assembly with its parts kept apart, or say --bodies to make every body a part." if bodies > 1 else
                    "Give the STEP file of the whole assembly."))
        else:
            for n in units:
                if not n.o["is_asm"] and self.shapes[n.o["def"]].solids >= 8 and self.shapes[n.o["def"]].solids > len(units):
                    self.find("many bodies", "\"%s\" is one part made of %d bodies. If that is a merged assembly: export it with its parts kept apart, or say --bodies." % (
                        n.base, self.shapes[n.o["def"]].solids))
        for (asm, _), names in self.variants.items():
            shown = [n for n in units if n.base in names and n.o["is_asm"] == asm]
            if len(names) > 1 and len({n.base for n in shown}) > 1:
                self.find("one name, several shapes", "\"%s\" is the name of %d different parts; they are called %s." % (
                    names[0], len(names), ", ".join('"%s"' % b for b in names[:5]) + (" ..." if len(names) > 5 else "")))
        hidden = [n for n in units if not self.seen(n)]
        if hidden:
            self.find("hidden", "%d part%s hidden in the file and left out: %s." % (len(hidden), " is" if len(hidden) == 1 else "s are", ", ".join(n.id for n in hidden[:8])),
                      parts=[n.id for n in hidden])
        empty = [n for n in units if not any(len(self.shapes[x.o["def"]].P) for x in self.leaves(n))]
        if empty:
            self.find("no surface", "%d part%s no surface in the file (points or lines only) and cannot be shown: %s." % (
                len(empty), " has" if len(empty) == 1 else "s have", ", ".join(n.id for n in empty[:8])), parts=[n.id for n in empty])
        pts = [self.world(x) for x in self.leaves_all()]
        pts = [p for p in pts if len(p)]
        self.span = float(np.linalg.norm(np.max([p.max(0) for p in pts], 0) - np.min([p.min(0) for p in pts], 0)))
        if self.span > 5000 or self.span < 5:
            self.find("size", "The whole assembly measures %.4g mm across. If that is wrong, the file states the wrong unit of length (it says %s)." % (
                self.span, self.head["unit"] or "nothing"))
        if self.head["unit"] not in (None, "mm"):
            self.log("the file is in %s; everything is turned into millimetres" % self.head["unit"])

    def is_unit(self, n):
        up = n.parent
        while up is not None:
            if up.one:
                return False
            up = up.parent
        return n.one or not n.o["is_asm"]

    def seen(self, n):
        return any(x.o["visible"] for x in self.leaves(n))

    def leaves_all(self):
        return [n for n in self.nodes if not n.o["is_asm"]]

    def world(self, n):
        P = self.shapes[n.o["def"]].P
        return P @ n.o["W"][:3, :3].T + n.o["W"][:3, 3]

    # ------------------------------------------------------------------ files
    def path_of(self, n):
        return "%s#%s%s" % (os.path.basename(self.path), n.base, " (assembly)" if n.o["is_asm"] else "")

    def dump(self, name, data):
        with open(os.path.join(self.out, name), "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1, ensure_ascii=False)
        self.log("wrote %s" % name)

    def write(self):
        tree, docs = [], {}
        for n in self.nodes:
            W = n.o["W"]
            pts = [p for p in (self.world(x) for x in self.leaves(n)) if len(p)]
            box = [float(v) / 1000 for v in list(np.min([p.min(0) for p in pts], 0)) + list(np.max([p.max(0) for p in pts], 0))] if pts else []
            row = {"name": n.id, "parent": n.parent.id if n.parent else None, "path": self.path_of(n), "config": "", "suppression": 2,
                   "hidden": not self.seen(n), "visible": 1 if self.seen(n) else 0, "excludeFromBOM": False, "envelope": False, "pattern": False,
                   "mirrored": False, "fixed": False, "solving": -1, "virtual": False, "compId": n.i,
                   "xform": [float(v) for v in W[:3, :3].T.reshape(-1)] + [float(v) / 1000 for v in W[:3, 3]] + [1.0, 0.0, 0.0, 0.0],
                   "box": box, "colourOverride": [], "children": len(n.kids),
                   "step": n.i, "file": n.base, "assembly": n.o["is_asm"], "product": n.o["product"]}
            if n.o["is_asm"]:
                row["one_unit"], row["one_unit_why"] = n.one, n.why
            tree.append(row)
            d = docs.get(row["path"])
            if d is None:
                d = docs[row["path"]] = {"path": row["path"], "configs_used": [""], "instances": 0, "loaded": True, "title": n.base,
                                         "type": 2 if n.o["is_asm"] else 1, "toolbox": 0, "configurations": [""], "colour": [], "properties": {}}
                if not n.o["is_asm"]:
                    s = self.shapes[n.o["def"]]
                    d.update(material="", volume_m3=s.volume / 1e9, area_m2=s.area / 1e6, bodies=s.solids)
            d["instances"] += 1
        features = {"<top>": self.features(self.top)}
        for n in self.nodes:
            if n.o["is_asm"] and not n.one:
                features.setdefault(self.path_of(n), self.features(n.kids))
        self.dump("tree.json", tree)
        self.dump("docs.json", list(docs.values()))
        self.dump("features.json", features)
        one = [n for n in self.units if n.o["is_asm"] and len(self.leaves(n)) > 1]
        groups = [n for n in self.nodes if n.o["is_asm"] and not n.one and not self.within_one(n)]
        for base in dict.fromkeys(n.base for n in one):
            same = [n for n in one if n.base == base]
            self.log("one piece: %s%s (%d parts inside): %s" % (base, " x %d" % len(same) if len(same) > 1 else "", len(self.leaves(same[0])), same[0].why))
        summary = {"assembly": self.path, "title": os.path.splitext(os.path.basename(self.path))[0] if cc.is_generic(self.whole) else self.clean(self.whole), "from": "step",
                   "program": self.head["program"], "schema": self.head["schema"], "file_unit": self.head["unit"],
                   "active_configuration": None, "configurations": [], "component_count_all": len(self.nodes), "component_count_top": len(self.top),
                   "components_read": len(self.nodes), "unique_files": len(docs), "sub_assembly_files": sum(1 for d in docs.values() if d["type"] == 2),
                   "references": 0, "references_missing": 0, "mates": 0,
                   "step_bytes": os.path.getsize(os.path.join(self.out, "assembly.step")), "step_occurrences": 1 + max(n.i for n in self.nodes),
                   "span_mm": self.span, "up": up_of(self.head["program"]),
                   "one_piece": [{"id": n.id, "parts": len(self.leaves(n)), "why": n.why} for n in one],
                   "sub_assemblies": [{"id": n.id, "parts": len(self.leaves(n))} for n in groups],
                   "findings": self.findings, "problems": {}, "seconds": round(time.perf_counter() - self.t0, 1)}
        self.dump("summary.json", summary)
        self.log("components: %d, units: %d, sub-assemblies: %d %s" % (len(self.nodes), len(self.units), len(groups), [n.id for n in groups][:12]))
        for f in self.findings:
            self.log(("WARNING: " if f["kind"] in ("names useless", "no solids") else "note: ") + f["text"])
        with open(os.path.join(self.out, "progress.log"), "w", encoding="utf-8") as f:
            f.write("\n".join(self.lines) + "\n")

    @staticmethod
    def within_one(n):
        up = n.parent
        while up is not None:
            if up.one:
                return True
            up = up.parent
        return False

    @staticmethod
    def features(kids):
        out = []
        for k in kids:
            local = k.id.rpartition("/")[2]
            out.append({"name": local, "type": "Reference", "component": local})
        return out


def same_thing(a, b):
    """Two components with one name: the same shape, or an assembly of the same shapes in the same places?"""
    def same(x, y):
        if isinstance(x, Shape) != isinstance(y, Shape):
            return False
        if isinstance(x, Shape):
            return x is y or x.same(y)
        return len(x) == len(y) and all(np.allclose(p, q, atol=0.02) and same(s, t) for (s, p), (t, q) in zip(x, y))
    return same(a.sig, b.sig)


def up_of(program):
    """Which way is up when nobody says it: the habit of the program that wrote the file."""
    if re.search(r"solidworks|swstep|creo|pro/e|inventor|catia", program or "", re.I):
        return {"axis": [0.0, 1.0, 0.0], "why": "Y is up in %s" % re.split(r" / ", program)[-1]}
    return {"axis": [0.0, 0.0, 1.0], "why": "Z is up in most CAD programs"}


# ====================================================================== --bodies
def split_bodies(doc):
    """Every part definition with more than one solid becomes an assembly of its solids. -> how many were split"""
    from OCP.BRep import BRep_Builder  # noqa: F401  (loads the shape classes)
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDataStd import TDataStd_Name
    from OCP.TDF import TDF_Label
    from OCP.TopAbs import TopAbs_COMPOUND, TopAbs_SOLID
    from OCP.TopExp import TopExp_Explorer
    from OCP.XCAFDoc import XCAFDoc_Editor, XCAFDoc_ShapeTool
    from OCP.collections import Sequence_TDF_Label
    st, _ = cc.free_shapes(doc)
    labels = Sequence_TDF_Label()
    st.GetShapes(labels)
    n = 0
    for i in range(1, labels.Length() + 1):
        label = labels.Value(i)
        if st.IsAssembly_s(label) or not st.IsSimpleShape_s(label):
            continue
        shape = XCAFDoc_ShapeTool.GetShape_s(label)
        count, it = 0, TopExp_Explorer(shape, TopAbs_SOLID)
        while it.More():
            count += 1
            it.Next()
        if count < 2 or shape.ShapeType() != TopAbs_COMPOUND:
            continue
        name = cc.label_name(label) or "part"
        if not XCAFDoc_Editor.Expand_s(doc.Main(), label, True):
            continue
        n += 1
        kids = Sequence_TDF_Label()
        st.GetComponents_s(label, kids)
        for k in range(1, kids.Length() + 1):
            ref = TDF_Label()
            if st.GetReferredShape_s(kids.Value(k), ref) and cc.is_generic(cc.label_name(ref) or ""):
                TDataStd_Name.Set_s(ref, TCollection_ExtendedString("%s body %d" % (cc.IMPORTED.sub("", name), k), True))
    st.UpdateAssemblies()
    return n


def write_step(doc, path):
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.STEPCAFControl import STEPCAFControl_Writer
    from OCP.STEPControl import STEPControl_AsIs
    w = STEPCAFControl_Writer()
    w.SetColorMode(True)
    w.SetNameMode(True)
    if not w.Transfer(doc, STEPControl_AsIs) or w.Write(path) != IFSelect_RetDone:
        raise cc.StepError("the file with the separate bodies could not be written to %s" % path)


if __name__ == "__main__":
    main()
