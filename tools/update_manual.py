"""A new version of the CAD for a manual that exists. Not a command: new_manual.py --update and --back call it.

What it does, one after the other, all of it in <work>/update/new, beside the manual:
  1 reads the new file and builds its model, the way a new manual is made
  2 compares the two models part by part (see WHO IS WHO)
  3 writes what was said for the new model: corrections, rules, answers, remarks, steps (see WHAT IS CARRIED OVER)
  4 plans, with the steps that were approved or changed by hand kept
  5 only then the old state goes to <work>/versions/<date>-<time> and the new one takes its place, by renaming folders
A failure before 5 leaves the manual as it was. In 5 every rename is written down first (update/swap.json); when it is cut
short, the next call puts everything back. new_manual.py <name> --back brings the state before back; what it replaces goes
to versions in its turn, so nothing is lost on the way back either. A version is a whole copy of extract/ and model/: delete
the folder when it is not needed any more.

WHO IS WHO. A part is recognised by its shape and its place in the assembly first, and by its name after that:
  certain    the same shape in the same place, whatever its name or its number is now
             the same id, moved or with another shape: SolidWorks keeps the instance numbers of an assembly. A STEP file is
             numbered in the order it lists its parts, so there it holds only while the number of these parts is the same,
             and a part of which there are several and that has another shape must also be where it was
             the same file in the same place, with another shape and another number
             what a correction (review/model_fixes.json) made of a part, when the new CAD has exactly that
  not certain, so it is asked: another file name with another shape in the same place (often the next version of the part);
             the same shape in another place under another name or number; a part that was corrected here and is different
             again in the new CAD. Parts nothing was said about are not asked: the likely answer is taken and the report says
             "probably".
  When the whole assembly lies differently (turned, or measured from another point), that motion is found first and everything
  that was said in coordinates goes along.
The questions are printed and stand in <work>/update/match.json. Answer them there or with --answer <number>=<answer>, then
give the command again: the CAD is not read a second time while its file is the same. --yes takes every proposed answer.
--same "<old part>=<new part>" says it for a pair the tool does not see (another name, another shape and another place).

WHAT IS CARRIED OVER. Every place that names a part gets the name that means the same part now, and the report lists each such
change. The words a person wrote are never changed. What does not fit any more (the part is gone) is taken out and kept, with
the reason, in <work>/review/put_aside.json.
  review/model_fixes.json   a correction the new CAD has itself is dropped; the others are applied to the new model
  review/rules.json         a rule for a file with several parts stays one rule where the name still means the same parts, else it
                            becomes one per part. A "step" rule follows its step when that step gained or lost parts
  review/answers.json       by the part the question was about
  review/remarks.json       by the parts of the step; each remark points to the step that has them now
  steps.json                approved steps, steps changed by hand and edited fields, see RE-PLANNING in plan_steps.py. An edit
                            of a step that gained or lost parts stays with it when at least half of the parts are the same.
                            Where to get a part ("sources") goes along to the new name of its file, and the report asks to look at it
  the other files in review/ are copied, but not the pictures of the steps (capture.json, sheet_*.png)
  pictures/                 your own photos and drawings are copied as they are
  lang/                     the translations stay where they are and belong to no version: each one is found by the text it translates, so
                            one file serves the manual before and after, on the way back too. What has no translation now is said at the end
The report is printed, and kept as update_report.json and logs/update.log.
"""
import copy
import fnmatch
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from collections import Counter, defaultdict

import numpy as np

import cad_common as cc
import match_names as mn
import new_manual as nm
import patch_model as pm
import plan_steps as ps

MOVED = ("extract", "model", "steps.json", "steps.json.bak", "plan_report.json", "plan_cache.json", "update_report.json",
         "review", "pictures", "history", "logs", "intake.json")     # what makes a version; anything else in the folder stays
DERIVED = ("capture.json", "sheet_*.png")       # pictures of the old steps
PLACE = 0.05            # mm: closer than this is the same place
GONE = "the new CAD does not have the part any more"
TURN = 5e-4             # how far the spread of the surface may differ, as a share of it, for the same place
NUMBERS = 2e-3          # area, volume and radii of two equal shapes agree at least this well
APART = 0.004           # mm: mean distance of the surfaces of two equal shapes
SPOT = (0.03, 0.5)      # mm, mm3: a piece of the difference that is thicker and bigger than this makes it another shape
OVER = 0.4              # shared share of the boxes from which two parts are in one place
HARD = ("fastener", "nut", "washer", "insert")
NOBODY = "(gone from the CAD)"


class Stop(Exception):
    """The update ends here and the manual is as it was. `code`: 1 a stage failed, 2 nothing was started, 3 answers are needed."""

    def __init__(self, text, code=2):
        super().__init__(text)
        self.code = code


def say(text=""):
    print(text, flush=True)
    SAID.append(text)


SAID = []


def write(path, doc):
    """A JSON file, never half written."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    pm.replace_file(path, (json.dumps(doc, indent=1, ensure_ascii=False) + "\n").encode("utf-8"))


def plenty(ids, n=6):
    """Ids of parts in few words: "Screw-1 to -4", "Lid-1"."""
    ids, runs, out = list(ids), {}, []
    for i in ids:
        m = re.match(r"^(.*)-(\d+)$", i)
        runs.setdefault(m.group(1) if m else i, []).append(int(m.group(2)) if m else None)
    for stem, nums in runs.items():
        if nums[0] is None:
            out.append(stem)
        elif len(nums) > 2 and sorted(nums) == list(range(min(nums), max(nums) + 1)):
            out.append("%s-%d to -%d" % (stem, min(nums), max(nums)))
        else:
            out.append(", ".join("%s-%d" % (stem, k) for k in nums[:n]) + (" and %d more" % (len(nums) - n) if len(nums) > n else ""))
    return nm.some(out, n)


# ====================================================================== shapes and places
class Body:
    """The shape of one mesh: area, volume, the middle and the spread of its surface (open surfaces have those too)."""

    known = {}

    def __init__(self, p, tri):
        a, b, c = p[tri[:, 0]], p[tri[:, 1]], p[tri[:, 2]]
        w = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
        self.p, self.tri, self.area = p, tri, max(float(w.sum()), 1e-12)
        s = a + b + c
        self.mid = (w[:, None] * s).sum(0) / 3.0 / self.area
        a, b, c = a - self.mid, b - self.mid, c - self.mid
        s = a + b + c
        self.spread = sum(np.einsum("i,ij,ik->jk", w, x, x) for x in (s, a, b, c)) / 12.0 / self.area
        self.volume = abs(float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6.0))
        self.radii = np.sqrt(np.maximum(np.linalg.eigvalsh(self.spread), 0.0))
        self.size = np.ptp(p, axis=0)
        self._solid = self._shape = None

    @classmethod
    def of(cls, p, tri):
        key = hashlib.sha1(p.tobytes() + b"|" + tri.tobytes()).hexdigest()
        if key not in cls.known:
            cls.known[key] = cls(p, tri)
            cls.known[key].key = key
        return cls.known[key]

    def solid(self):
        if self._solid is None:
            self._solid = pm.solid_of(self.p, self.tri)[0]
        return self._solid

    def text(self):
        return " x ".join("%g" % round(v, 1) for v in self.size) + " mm"


_same = {}


def same_shape(a, b):
    """Is it the same part? Equal meshes are; else the numbers must agree, and then the two bodies laid on each other."""
    if a is b:
        return True
    key = (a.key, b.key)
    if key not in _same:
        _same[key] = _same[key[::-1]] = _compare(a, b)
    return _same[key]


def _compare(a, b):
    off = lambda x, y: abs(x - y) > NUMBERS * max(x, y, 1e-9)      # noqa: E731
    if off(a.area, b.area) or (off(a.volume, b.volume) and abs(a.volume - b.volume) > 0.05) or np.abs(a.radii - b.radii).max() > NUMBERS * a.radii.max():
        return False
    if len(a.p) == len(b.p):
        rows = lambda p: np.unique(np.round(p, 3) + 0.0, axis=0)   # noqa: E731
        ra, rb = rows(a.p), rows(b.p)
        if ra.shape == rb.shape and np.abs(ra - rb).max() < 0.002:
            return True                                            # the same corners, listed in another order
    sa, sb = a.solid(), b.solid()
    both = sa ^ sb
    if max(0.0, sa.volume() + sb.volume() - 2.0 * both.volume()) / a.area < APART:
        return not any(q.volume() > SPOT[1] and 2.0 * q.volume() / q.surface_area() > SPOT[0] for d in (sa - sb, sb - sa) for q in d.decompose())
    try:                                                           # drawn in another frame: laid on each other by their own axes
        for x in (a, b):
            x._shape = x._shape or mn.Shape(x.p, x.tri)
        r = mn.compare(a._shape, b._shape)
    except ValueError:
        return False
    return r["same"] is not None and r["same"] < APART * 2 and r["spot"][0] < SPOT[0] * 2


class Side:
    """One model: its units, their shapes and where they are. `frame`: the motion of the whole assembly between the two files."""

    def __init__(self, parts, gltf, binc):
        self.model = pm.Model(parts, gltf, binc)
        self.parts, self.frame, self._body = parts, np.eye(4), {}
        self.refresh()

    def refresh(self):
        self.units = {it["u"]["id"]: it["u"] for it in self.model.items}
        self._at = {}

    def body(self, uid):
        k = self.units[uid]["mesh"]
        if k not in self._body:
            self._body[k] = Body.of(*self.model.mesh(k))
        return self._body[k]

    def matrix(self, uid):
        return self.frame @ np.array(self.units[uid]["matrix"], dtype=np.float64).reshape(4, 4)

    def at(self, uid):
        """-> (middle, spread, box) in the world."""
        if uid not in self._at:
            b, m = self.body(uid), self.matrix(uid)
            r, p = m[:3, :3], b.p @ m[:3, :3].T + m[:3, 3]
            self._at[uid] = (r @ b.mid + m[:3, 3], r @ b.spread @ r.T, np.array([p.min(0), p.max(0)]))
        return self._at[uid]

    def of_file(self, name):
        return [u for u, x in self.units.items() if x["file"] == name]


def same_place(a, u, b, v):
    (ca, sa, _), (cb, sb, _) = a.at(u), b.at(v)
    if np.linalg.norm(ca - cb) > PLACE or np.abs(sa - sb).max() > TURN * np.trace(sa) + 1e-6:
        return False
    if a.units[u]["kind"] in HARD or np.abs(a.matrix(u) - b.matrix(v)).max() < 0.02:
        return True                                                # a screw may be turned about its own axis
    pa, pb = a.body(u), b.body(v)
    if pa is not pb and len(pa.p) != len(pb.p):
        return True                                                # another mesh of the same shape: middle and spread have to do
    ma, mb = a.matrix(u), b.matrix(v)
    sa, sb = pa.solid().transform(ma[:3, :4]), pb.solid().transform(mb[:3, :4])
    return max(0.0, sa.volume() + sb.volume() - 2.0 * (sa ^ sb).volume()) / pa.area < 5 * APART


def shared_box(a, u, b, v):
    """How much of their boxes two parts have in common, 0 to 1 (thin parts are taken a little thicker)."""
    x, y = a.at(u)[2] + [[-0.1], [0.1]], b.at(v)[2] + [[-0.1], [0.1]]
    both = np.maximum(0.0, np.minimum(x[1], y[1]) - np.maximum(x[0], y[0])).prod()
    return float(both / ((x[1] - x[0]).prod() + (y[1] - y[0]).prod() - both))


def exact(a, u, b, v):
    return np.linalg.norm(a.at(u)[0] - b.at(v)[0]) <= PLACE and same_shape(a.body(u), b.body(v)) and same_place(a, u, b, v)


def find_frame(old, new):
    """The motion that takes the old assembly to the new one. Nearly always none."""
    ids0, ids1 = list(old.units), list(new.units)
    mid0, mid1 = np.array([old.at(u)[0] for u in ids0]), np.array([new.at(v)[0] for v in ids1])
    files1 = np.array([new.units[v]["file"] for v in ids1])

    def fits(t):
        moved, n = mid0 @ t[:3, :3].T + t[:3, 3], 0
        for k, u in enumerate(ids0):
            n += bool(((np.linalg.norm(mid1 - moved[k], axis=1) < PLACE) & (files1 == old.units[u]["file"])).any())
        return n
    few = 0.3 * min(len(ids0), len(ids1))
    still = fits(np.eye(4))
    if still >= max(few, 1):
        return np.eye(4)
    votes = {}
    for u in ids0:
        for v in ([u] if u in new.units else new.of_file(old.units[u]["file"])[:6]):
            if new.units[v]["file"] == old.units[u]["file"] and old.body(u) is new.body(v):
                t = new.matrix(v) @ np.linalg.inv(old.matrix(u))
                votes.setdefault(tuple(np.round(t[:3].reshape(-1), 2)), []).append(t)
    best = max(((fits(ts[0]), len(ts), ts[0]) for ts in sorted(votes.values(), key=len, reverse=True)[:40]), key=lambda x: x[:2], default=None)
    return best[2] if best and best[0] > max(still, few) else np.eye(4)


# ====================================================================== who is who
class Match:
    """`to`: the id a part has now, `how`: same, renamed, moved, changed, changed and moved, corrected (the new CAD has what a
    correction made of it); `maybe`: part -> (its likely successor, why it is not certain)."""

    def __init__(self, old, done, new, stable, told=()):
        """old: the model as the CAD had it; done: with the corrections of the manual (the same object without any). told: the pairs
        of --same."""
        self.old, self.done, self.new = old, done, new
        self.to, self.how, self.maybe = {}, {}, {}
        self.free = set(new.units)
        n0, n1 = Counter(u["file"] for u in old.units.values()), Counter(u["file"] for u in new.units.values())
        self.touched = [u for u in done.units if done is not old and (u not in old.units or not np.allclose(old.matrix(u), done.matrix(u), atol=1e-6)
                                                                      or old.body(u) is not done.body(u))]
        # ---- the same shape in the same place
        ids1 = sorted(new.units)
        mid1 = np.array([new.at(v)[0] for v in ids1])

        def near(side, u):
            return [ids1[k] for k in np.flatnonzero(np.linalg.norm(mid1 - side.at(u)[0], axis=1) <= PLACE) if ids1[k] in self.free]
        for a, b in told:
            self.tell(a, b)
        for test in (lambda x, v: v == x["id"], lambda x, v: new.units[v]["file"] == x["file"], lambda x, v: True):
            for u, x in old.units.items():
                if u not in self.to:
                    v = next((v for v in near(old, u) if test(x, v) and exact(old, u, new, v)), None)
                    if v is not None:
                        self.take(u, v, "same" if v == u and new.units[v]["file"] == x["file"] else "renamed")
        for u in self.touched:                                     # what a correction made of it
            if u not in self.to:
                v = next((v for v in sorted(near(done, u), key=lambda v: v != u) if exact(done, u, new, v)), None)
                if v is not None:
                    self.take(u, v, "corrected")
        # ---- the same id
        left = lambda: [u for u in old.units if u not in self.to and u not in self.maybe]      # noqa: E731
        for u in left():
            f = old.units[u]["file"]
            if u not in self.free or new.units[u]["file"] != f:
                continue
            here, like = shared_box(old, u, new, u) >= OVER, same_shape(old.body(u), new.body(u))
            what = "moved" if like else "changed" if here else "changed and moved"
            if stable or (n0[f] == n1[f] and (like or here or n0[f] == 1)):
                self.take(u, u, what)
        # ---- the same file under another number, another file in the same place, the same shape somewhere else
        for test, sure, why in (
                (lambda u, v, x, y: x["file"] == y["file"] and shared_box(old, u, new, v) >= OVER, True, "changed"),
                (lambda u, v, x, y: x["file"] == y["file"] and same_shape(old.body(u), new.body(v)), False, "the same file and shape in another place"),
                (lambda u, v, x, y: x["file"] == y["file"], False, "the same file, but another shape in another place"),
                (lambda u, v, x, y: alike(x["kind"], y["kind"]) and shared_box(old, u, new, v) >= OVER, False, "another file with another shape in the same place"),
                (lambda u, v, x, y: x["kind"] not in HARD and same_shape(old.body(u), new.body(v)), False, "another file with the same shape in another place")):
            pairs = []
            for u in left():
                for v in self.free:
                    if test(u, v, old.units[u], new.units[v]):
                        far = float(np.linalg.norm(old.at(u)[0] - new.at(v)[0]))
                        pairs.append((far, u != v, u, v))
            for far, _, u, v in sorted(pairs):
                if u not in self.to and u not in self.maybe and v in self.free:
                    if sure:
                        self.take(u, v, "moved" if same_shape(old.body(u), new.body(v)) else "changed")
                    else:
                        self.maybe[u] = (v, why)
                        self.free.discard(v)

    def take(self, u, v, how):
        self.to[u], self.how[u] = v, how
        self.maybe.pop(u, None)
        self.free.discard(v)

    def tell(self, a, b):
        """--same: the parts of a (an id or a file name) are those of b now, the nearest first."""
        us = [a] if a in self.old.units else self.old.of_file(a)
        vs = [v for v in ([b] if b in self.new.units else self.new.of_file(b)) if v in self.free]
        if not us or not vs:
            raise Stop("--same \"%s=%s\": the %s CAD has no part of that id or file name%s" % (a, b, "new" if us else "old", " that is free" if us else ""))
        for _, u, v in sorted((float(np.linalg.norm(self.old.at(u)[0] - self.new.at(v)[0])), u, v) for u in us for v in vs):
            if u not in self.to and v in self.free:
                self.pair(u, v)

    def pair(self, u, v):
        """A person said so."""
        self.take(u, v, "same" if exact(self.old, u, self.new, v) and u == v else "changed" if not same_shape(self.old.body(u), self.new.body(v)) else "moved")

    def drop(self, u):
        """It is not that part: its likely successor is a new part."""
        if u in self.maybe:
            self.free.add(self.maybe.pop(u)[0])

    def looks(self, u):
        """How it differs now, in words."""
        v = self.to.get(u) or self.maybe[u][0]
        a, b = self.old.body(u) if u in self.old.units else self.done.body(u), self.new.body(v)
        side = self.old if u in self.old.units else self.done
        out = []
        if not same_shape(a, b):
            out.append("%s instead of %s" % (b.text(), a.text()) if a.text() != b.text() else "the same outer size")
            dv = (b.volume - a.volume) / max(a.volume, 1e-9)
            out.append("volume %+.1f %%" % (100 * dv) if abs(dv) >= 0.0005 else "the same volume")
            c0, c1 = side.units[u].get("config"), self.new.units[v].get("config")
            if c0 != c1 and c0 and c1:
                out.append("configuration \"%s\" instead of \"%s\"" % (c1, c0))
        far = float(np.linalg.norm(side.at(u)[0] - self.new.at(v)[0]))
        if far > PLACE and (same_shape(a, b) or shared_box(side, u, self.new, v) < OVER):
            out.append("%.4g mm from where it was" % far)
        elif same_shape(a, b) and not same_place(side, u, self.new, v):
            out.append("turned in its place")
        return ", ".join(out) or "the same"


def alike(a, b):
    """May a part of one kind be the next version of the other? A screw only of a screw."""
    return a == b if a in HARD or b in HARD else True


# ====================================================================== the questions
class Asked:
    """update/match.json: what is not certain, with the answers given so far. A question is known by what it is about, so an
    answer holds as long as the question is the same."""

    def __init__(self, path, given=(), same=(), take_all=False):
        self.path, self.all, self.take_all = path, [], take_all
        doc = nm.load(path) if os.path.exists(path) else {}
        if doc is None:
            raise Stop("%s cannot be read as JSON: repair it, or delete it and answer again" % path)
        rows = [q for q in doc.get("questions", []) if isinstance(q, dict)]
        self.before = {**doc.get("answered", {}), **{q.get("about"): q.get("answer") for q in rows}}
        self.order = [q.get("about") for q in rows]
        self.told = [list(x) for x in doc.get("same", [])]
        for g in given:
            n, eq, answer = g.partition("=")
            if not eq or not n.strip().isdigit() or not answer.strip():
                raise Stop("--answer is written <number>=<answer>, for example --answer 1=yes")
            if not 1 <= int(n) <= len(self.order):
                raise Stop("there is no question %s%s" % (n.strip(), " (there are %d: %s)" % (len(self.order), path) if self.order else
                                                         ": nothing was asked yet. Give the command without --answer first"))
            self.before[self.order[int(n) - 1]] = answer.strip()
        for g in same:
            a, eq, b = (x.strip() for x in g.partition("="))
            if not a or not b:
                raise Stop("--same is written \"<old part>=<new part>\", an id or a file name on each side")
            if [a, b] not in self.told:
                self.told.append([a, b])
        if given or same:
            self.save(doc.get("questions", []))

    def ask(self, about, text, answers, proposed, said, check=lambda a: None):
        """-> the answer or None. `answers`: {answer: what it does}; `check` turns another text into an answer or raises Stop."""
        q = {"n": len(self.all) + 1, "about": about, "question": text, "answers": answers, "proposed": proposed, "said_about_it": said,
             "answer": self.before.get(about)}
        self.all.append(q)
        if q["answer"] is None:
            return proposed if self.take_all else None
        a = str(q["answer"]).strip()
        got = next((k for k in answers if k.lower() == a.lower()), None) or check(a)
        if got is None:
            raise Stop("question %d: \"%s\" is no answer to it. Possible: %s" % (q["n"], a, "; ".join("%s (%s)" % kv for kv in answers.items())))
        return got

    def save(self, questions=None):
        rows = self.all if questions is None else [dict(q, answer=self.before.get(q.get("about"))) for q in questions]
        now = {q["about"] for q in rows}
        write(self.path, {"version": 1, "about": "What the update of the manual could not decide. Fill in \"answer\" (one of the words under \"answers\"), then give "
                                                 "the same command again.", "questions": rows, "same": self.told,
                          "answered": {k: v for k, v in self.before.items() if v is not None and k not in now}})

    def open(self):
        return [q for q in self.all if q["answer"] is None] if not self.take_all else []


def stop_for_answers(asked):
    left = asked.open()
    if not left:
        return
    asked.save()
    say()
    say("NOT CERTAIN: %s" % nm.count(len(left), "question"))
    for q in left:
        say("  %d. %s" % (q["n"], q["question"]))
        for a, does in q["answers"].items():
            say("       %-5s %s%s" % (a, does, "   [proposed]" if a == q["proposed"] else ""))
        if q["said_about_it"]:
            say("     It matters for: %s" % nm.some(q["said_about_it"], 5))
    raise Stop("the update waits for %s. Nothing was changed yet. Give the same command with\n    %s\n  or write them into %s and give the command again. "
               "--yes takes every proposed answer." % (
                   "this answer" if len(left) == 1 else "these answers", " ".join("--answer %d=%s" % (q["n"], q["proposed"]) for q in left[:6]) + (" ..." if len(left) > 6 else ""),
                   asked.path), 3)


# ====================================================================== the model with the corrections
def read_model(folder):
    with open(os.path.join(folder, "parts.json"), "rb") as f, open(os.path.join(folder, "model.glb"), "rb") as g:
        return json.loads(f.read().decode("utf-8")), g.read()


def side_of(folder):
    parts, glb = read_model(folder)
    return Side(parts, *pm.parse_glb(glb))


def apply(side, fixes, work, forgive=False):
    """The corrections on a model, in memory. -> per correction what it did, or the reason it cannot be applied."""
    side.model.work = work
    out = []
    for i, fx in enumerate(fixes):
        o = {}
        try:
            pm.KINDS[fx["fix"]](side.model, copy.deepcopy(fx), "correction %d" % (i + 1), o)
        except pm.Stop as e:
            if not forgive:
                raise
            o = {"error": str(e)}
        out.append(o)
    side.refresh()
    return out


class Fixes:
    """review/model_fixes.json: which corrections the new CAD still needs, written for its parts."""

    def __init__(self, work, old, done):
        self.path = os.path.join(work, pm.FIXES_FILE)
        self.doc = nm.load(self.path) if os.path.exists(self.path) else None
        self.list = pm.load_fixes(self.path)[0]
        self.old, self.done, self.did = old, done, []
        self.by = defaultdict(list)                                # unit -> numbers of the corrections that made it what it is
        self.made = {}                                             # an added unit -> its correction
        if self.list:
            again = side_of(kept_model(work))
            self.did = apply(again, self.list, work, forgive=True)
            same = not any("error" in o for o in self.did) and list(again.units) == list(done.units) and all(
                np.allclose(again.units[u]["matrix"], done.units[u]["matrix"], atol=1e-6) and again.units[u]["file"] == done.units[u]["file"] for u in done.units)
            if not same:
                raise Stop("review/model_fixes.json was changed and not applied yet, so it is not clear what the steps were made for. Apply it first: "
                           "patch_model.py %s, then plan_steps.py %s" % (work, work))
        elif done is not old and list(old.units) != list(done.units):
            raise Stop("the model carries corrections, but review/model_fixes.json holds none. Put the file back, or take them out: patch_model.py %s --undo" % work)
        for i, o in enumerate(self.did):
            if self.list[i]["fix"] == "colour":                    # says nothing about which part it is or where it stands
                continue
            for u in o.get("changed", []) + o.get("removed", []):
                self.by[u].append(i)
            for u in o.get("added", []):
                self.made[u] = i
        # a part that was taken out and one that was put in its place belong together
        self.instead = {}
        gone = [u for u in old.units if u not in done.units]
        for a in self.made:
            near = [(shared_box(done, a, old, u), u) for u in gone if alike(old.units[u]["kind"], done.units[a]["kind"])]
            if near and max(near)[0] > 0.2:
                self.instead[a] = max(near)[1]

    def words(self, units):
        ns = sorted({i for u in units for i in self.by.get(u, [])})
        return "correction%s %s" % ("" if len(ns) == 1 else "s", ", ".join(str(i + 1) for i in ns))

    def decide(self, m, asked):
        """Which corrected parts stay corrected. -> {unit: (stays, reason)}; an added part the CAD has now is matched to it."""
        out, open_ = {}, defaultdict(list)
        self.asked = set()                                         # parts these questions are about: they are not asked for once more
        partner = {u: a for a, u in self.instead.items()}
        for u in self.by:
            if u in self.made:
                continue
            how = m.how.get(u)
            if how in ("same", "renamed"):
                out[u] = (True, "")
            elif how == "corrected":
                out[u] = (False, "the new CAD has it so")
            elif u not in m.to and u not in m.maybe:
                a = partner.get(u)
                there = self.there(m, a) if a and a not in m.to else None
                if there:                                          # taken out here and there, and the CAD put something else in its place
                    m.maybe[a] = (there, "")
                    m.free.discard(there)
                    open_[("in its place", self.old.units[u]["file"], self.done.units[a]["file"], m.new.units[there]["file"])].append((u, a, there))
                else:
                    out[u] = (False, GONE + ("" if u in self.done.units else " either"))
            else:
                a, v = partner.get(u), m.to.get(u) or m.maybe[u][0]
                # an exchanged part: by the files; a part that was moved or exchanged for another one of the CAD: all of one correction together
                open_[("another", self.old.units[u]["file"], self.done.units[a]["file"], m.new.units[v]["file"]) if a else
                      ("another", self.words([u]), None, None)].append((u, a, v))
        for a in self.made:
            if a in m.to:
                out[a] = (False, "the new CAD has it so")
            elif a not in m.maybe and not (a in self.instead and self.instead[a] not in out):
                v = self.there(m, a)
                if v:
                    m.maybe[a] = (v, "")
                    m.free.discard(v)
                    open_[("added", None, self.done.units[a]["file"], m.new.units[v]["file"])].append((None, a, v))
                else:
                    out[a] = (True, "")
        for (what, f0, fa, f1), rows in open_.items():
            u, a, v = rows[0]
            f0, f1 = self.old.units[u]["file"] if u else None, m.new.units[v]["file"]
            mine = [r[0] or r[1] for r in rows] + [r[1] for r in rows if r[0] and r[1]]
            self.asked.update(mine)
            here = a if a else u
            side = self.done if here in self.done.units else self.old
            gap = lambda s, x: float(np.linalg.norm(s.at(x)[0] - m.new.at(v)[0]))       # noqa: E731
            off = lambda s, x: gap(s, x) + 0.5 * float(np.abs(np.sort(s.body(x).size) - np.sort(m.new.body(v).size)).sum())     # noqa: E731
            was = "" if u is None else "The CAD had %s there (%s). " % (cc.IMPORTED.sub("", f0), self.old.body(u).text())
            if a:
                did = "%s in here put %s (%s) %s" % (self.words(mine).capitalize(), fa, self.done.body(a).text(), "in its place" if u else "there")
            elif u not in self.done.units:
                did = "%s took it out" % self.words(mine).capitalize()
            else:
                did = "%s changed that: %s" % (self.words(mine).capitalize(), self.did[self.by[u][0]]["did"][0])
            now = "The new CAD has %s there: %s, %.3g mm from where the CAD had it%s." % (
                f1, m.new.body(v).text(), gap(self.old, u) if u else gap(self.done, a),
                " and %.3g mm from where the correction puts it" % gap(side, here) if u and here in self.done.units else "")
            if u is None:
                now = "The new CAD has %s there: %s." % (f1, m.new.body(v).text())
            cad = u is None or (off(side, here) < off(self.old, u) if here in self.done.units else False)
            answer = asked.ask(
                "correction: %s %s" % (what, " > ".join(x or "-" for x in (f0, fa, f1)) + " | " + ", ".join(sorted(mine))),
                "%s%s. %s Which one is right now? (%s)" % (was, did, now, plenty([r[2] for r in rows])),
                {"cad": "the new CAD is right: the correction is not needed any more", "mine": "the correction still holds: it is made in the new CAD too"},
                "cad" if cad else "mine", ["%s (%s)" % (self.words(mine), plenty(mine))])
            for u, a, v in rows:
                if answer is None:
                    continue
                for x in (u, a):
                    if x:
                        out[x] = (answer == "mine", "you said the new CAD is right" if answer == "cad" else "you said the correction still holds")
                if u and u not in m.to:
                    m.take(u, v, "changed")
                if a and answer == "cad":
                    m.maybe.pop(a, None)
                    m.to[a], m.how[a] = v, "corrected"
                elif a:
                    m.maybe.pop(a, None)
                    if not u:
                        m.free.add(v)
        return out

    def there(self, m, a):
        """A part of the new CAD that stands where an added part stands, if it is new."""
        near = [(shared_box(self.done, a, m.new, v), v) for v in m.free if alike(m.new.units[v]["kind"], self.done.units[a]["kind"])]
        return max(near)[1] if near and max(near)[0] >= OVER else None

    def carry(self, m, names, stage, stays, frame, rep):
        """The list for the new CAD, tried on it. Sets m.to for the added parts. -> (fixes, the new model with them)"""
        new, where = [], []
        named = {}                                                 # added unit -> the id it keeps, as long as its correction stays

        def tr(u, what):
            if u in named:
                return named[u]
            if u in m.to:
                return m.to[u]
            raise KeyError("%s %s is not in the new CAD" % (what, u))

        def turn(x, key=None):                                     # what was said in coordinates, in the frame of the new file
            if key in ("new axis", "mesh axis", "mesh face"):
                return x
            if isinstance(x, dict):
                return {k: turn(v, k) for k, v in x.items()}
            if key == "matrix":
                return [float(v) for v in (frame @ np.array(x, dtype=np.float64).reshape(4, 4)).reshape(-1)]
            if isinstance(x, list) and len(x) == 3 and key in ("point", "direction", "vector", "near", "towards"):
                return [round(float(v), 9) for v in frame[:3, :3] @ np.array(x, dtype=np.float64) + (frame[:3, 3] if key == "point" else 0.0)]
            return x

        def refs(x, key=None):
            if isinstance(x, dict):
                return {k: refs(v, k) for k, v in x.items()}
            if isinstance(x, str) and key in ("axis of", "towards", "against", "like", "unit", "copy"):
                return tr(x, "the part")
            return x
        for i, fx in enumerate(self.list):
            name, o = "correction %d (%s)" % (i + 1, fx["fix"]), self.did[i]
            mine = o.get("added") or o.get("removed") or o["changed"]
            holds_on = stays if fx["fix"] != "colour" else {u: (u in m.to or u in named, GONE) for u in mine}
            fits = [u for u in mine if holds_on[u][0]]
            for why, us in group((u for u in mine if not holds_on[u][0]), lambda u: holds_on[u][1]):
                rep.put_aside(name, "model_fixes.json", fx if not fits else dict(fx, units=us), "%s: %s" % (plenty(us), why), needed=why == GONE)
            if not fits:
                continue
            try:
                n = copy.deepcopy(fx)
                c = n.get("colour")
                if isinstance(c, dict) and c.get("like") not in named and c.get("like") not in m.to:
                    n["colour"] = o.get("colour") or colour_of(self.done if c["like"] in self.done.units else self.old, c["like"])      # as it looked in the manual
                if fx["fix"] in ("move", "remove", "colour"):
                    n.pop("unit", None)
                    n["units"] = [tr(u, "the part") for u in fits]
                    n = dict({k: v for k, v in n.items() if k == "units"}, **{k: refs(v, k) for k, v in n.items() if k != "units"})
                    if "unit" in fx and len(n["units"]) == 1:
                        n = {("unit" if k == "units" else k): (v[0] if k == "units" else v) for k, v in n.items()}
                else:
                    if "after" in n and n["after"] not in named and n["after"] not in m.to:
                        n.pop("after")
                    elif "after" in n:
                        n["after"] = tr(n["after"], "")
                    keep = {k: n[k] for k in ("id", "after", "file", "mesh", "chapter", "folder", "group") if k in n}
                    n = {k: keep[k] if k in keep else refs(v, k) for k, v in n.items()}
                    if fx["fix"] == "replace":
                        n["file"] = file_now(m, fx["file"], n.get("like"))
                    if "chapter" in n:
                        n["chapter"] = names.chapter_now(fx["chapter"]) or fx["chapter"]
                    if "group" in n and names.group_now(fx["group"]):
                        n["group"] = names.group_now(fx["group"])
                if not np.allclose(frame, np.eye(4)):
                    n = turn(n)
                n = {k: n[k] for k in [*[k for k in fx if k in n], *[k for k in n if k not in fx]]}
            except KeyError as e:
                rep.put_aside(name, "model_fixes.json", fx, e.args[0])
                continue
            new.append(n)
            where.append(i)
            for u in o.get("added", []):
                named[u] = n.get("id", u)
        # ---- tried one after the other: ids that are taken now, and what cannot be applied any more
        trial, good_, holds, other = side_of(kept_model(stage)), [], set(), {}   # other: an added unit that has another id now
        for n, i in zip(new, where):
            name, fx = "correction %d (%s)" % (i + 1, self.list[i]["fix"]), self.list[i]
            if other:
                n = renamed(n, other)
            if n["fix"] == "add":
                had = self.did[i]["added"][0]
                taken = trial.model.ids() + [x["id"] for k in ("omitted", "groups") for x in trial.parts.get(k, [])]
                if "mesh" in n and n["id"] in taken:
                    n["id"] = pm.next_id(trial.model, n["id"])
                elif "copy" in n and "id" in n:
                    n["id"] = pm.next_id(trial.model, n["copy"])
            o = apply(trial, [n], stage, forgive=True)[0]
            if "error" in o:
                rep.put_aside(name, "model_fixes.json", fx, "it cannot be made in the new CAD: %s" % re.sub(r"^correction 1( \(\w+\))?: ", "", o["error"]))
                continue
            if n["fix"] == "add":
                m.to[had], m.how[had] = o["added"][0], "same"
                if had != o["added"][0]:
                    other[had] = o["added"][0]
            good_.append(n)
            holds.add(i)
            if n != fx:
                rep.changed(name, fx, n)
        beside = defaultdict(list)
        lost = {u for u, ns in self.by.items() if set(ns) - holds}   # a correction of it was put aside
        for u in self.done.units:                                  # does each correction put its part where it was?
            if self.by.get(u) and stays.get(u, (False,))[0] and m.to.get(u) in trial.units:
                v = m.to[u]
                far = float(np.linalg.norm(self.done.at(u)[0] - trial.at(v)[0]))
                if far > PLACE:
                    rep.look(self.words([u]), "%s now stands %.3g mm from where it stood, because %s" % (
                        v, far, "the CAD moved what the correction starts from" if u not in lost else "the correction does not fit any more"))
                elif u in self.made:
                    beside[tuple(x for x in self.old.units if m.how.get(x) not in (None, "same", "renamed") and x in self.done.units and
                                 shared_box_any(self.done, u, self.done, x))].append(u)
        for xs, us in beside.items():
            if xs:
                rep.look(self.words(us), "%s %s before, but beside %s %s in the CAD" % (
                    plenty([m.to[u] for u in us]), "stands where it stood" if len(us) == 1 else "stand where they stood", "it" if len(us) == 1 else "them",
                    "; ".join("%s was %s" % (x, "moved" if m.how[x] == "moved" else "changed") for x in xs[:3])))
        for v in (v for v in trial.units if v not in m.new.units):
            twin = next((w for w in trial.units if w != v and w in m.new.units and exact(trial, v, trial, w)), None)
            if twin:
                rep.look("correction", "%s and %s are now the same part in the same place: one of them is too many" % (v, twin))
        return good_, trial


def shared_box_any(a, u, b, v):
    x, y = a.at(u)[2], b.at(v)[2]
    return bool(np.all(x[0] <= y[1] + 0.05) and np.all(y[0] <= x[1] + 0.05))


def renamed(x, ids, key=None):
    """A correction with other ids where it names parts."""
    if isinstance(x, dict):
        return {k: renamed(v, ids, k) for k, v in x.items()}
    if isinstance(x, list) and key == "units":
        return [ids.get(u, u) for u in x]
    return ids.get(x, x) if isinstance(x, str) and key in ("axis of", "towards", "against", "like", "unit", "copy", "after") else x


def file_now(m, f, like):
    """The name of the file whose shape a "replace" takes, in the new CAD."""
    c = Counter(m.new.units[m.to[u]]["file"] for u, x in m.old.units.items() if x["file"] == f and m.to.get(u) in m.new.units)
    g = m.new.units[like]["file"] if like in m.new.units else c.most_common(1)[0][0] if c else f
    if not m.new.of_file(g):
        raise KeyError("the new CAD has no part of the file %s, whose shape it takes" % f)
    return g


def group(items, key):
    out = {}
    for x in items:
        out.setdefault(key(x), []).append(x)
    return list(out.items())


def colour_of(side, uid):
    """The colour of most of a part, as a correction writes it."""
    js = side.model.gltf
    pr = max(js["meshes"][side.units[uid]["mesh"]]["primitives"], key=lambda q: js["accessors"][q["indices"]]["count"])
    c = js["materials"][pr["material"]]["pbrMetallicRoughness"]["baseColorFactor"][:3]
    return "#" + "".join("%02x" % int(round(255 * (12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055))) for v in c)


def kept_model(work):
    """The folder with the model as the CAD had it."""
    k = os.path.join(work, "model", pm.KEPT)
    return k if os.path.isdir(k) else os.path.join(work, "model")


# ====================================================================== the names of chapters, groups and files now
class Names:
    """The planner's own way to read names (Rules), for the manual as it was and as it is now."""

    def __init__(self, m, parts0, parts1):
        self.m, self.r0, self.r1 = m, ps.Rules(parts0), ps.Rules(parts1)
        self.u0, self.u1 = self.r0.units, self.r1.units
        self.back = defaultdict(list)
        for u in self.u0:
            if m.to.get(u) in self.u1:
                self.back[m.to[u]].append(u)
        self.brand_new = {v for v in self.u1 if v not in self.back}

    def now(self, units):
        out = []
        for u in units:
            v = self.m.to.get(u)
            if v in self.u1 and v not in out:
                out.append(v)
        return out

    def chapter_now(self, c):
        """The chapter that has most of the parts of a chapter now, or None."""
        n = Counter(self.u1[v].get("chapter") for v in self.now([u for u, x in self.u0.items() if x.get("chapter") == c]))
        return c if n[c] and n[c] == max(n.values()) else n.most_common(1)[0][0] if n else None

    def group_now(self, g):
        """The same for a sub-assembly; it may hold others."""
        have, n = {x["id"] for x in self.r1.groups}, Counter()
        for v in self.now([u for u, x in self.u0.items() if x.get("group") and (x["group"] + "/").startswith(g + "/")]):
            up = self.u1[v].get("group") or ""
            while up:
                n[up] += up in have
                up = up.rpartition("/")[0]
        top = max(n.values(), default=0)
        best = [x for x in n if top and n[x] == top]
        return g if g in best else min(best, key=lambda x: (abs(x.count("/") - g.count("/")), x)) if best else None

    def ref(self, ref, sentence=False):
        """What a name in a rule or an answer is written as now. -> (list of names, parts that are gone, parts it means now and did
        not before). None: it meant nothing before either."""
        had = self.r0.units_of(ref)
        if not had and sentence:
            had = self.r0.find_part(ref)[0]
        if not had:
            return None
        now, gone = self.now(had), [u for u in had if self.m.to.get(u) not in self.u1]
        if not now:
            return [], gone, []
        means = set(self.r1.units_of(ref) or (self.r1.find_part(ref)[0] if sentence else []))
        more = means - set(now)
        if set(now) <= means and more <= self.brand_new and (ref in self.u1 and not more or ref not in self.u0):       # an id that is gone is
            return [ref], gone, sorted(more)                                                                          # not left to find its part by luck
        out, more = [], set()
        for f, us in group(now, lambda v: self.u1[v]["file"]):
            all_of = set(self.r1.units_of(f))
            if ref not in self.u0 and set(us) <= all_of and all_of - set(us) <= self.brand_new:
                out.append(f)                                      # it was a file name and is one again
                more |= all_of - set(us)
            else:
                out += us
        return out, gone, sorted(more)


# ====================================================================== the report
class Report:
    def __init__(self):
        self.doc = {"version": 1, "parts": {}, "written_anew": [], "put_aside": [], "look_at": [], "not_needed": []}
        self.kept = Counter()

    def changed(self, what, before, after):
        self.doc["written_anew"].append({"what": what, "before": before, "after": after})

    def put_aside(self, what, file, entry, why, needed=True):
        """needed=False: the new CAD has what it asked for."""
        self.doc["put_aside" if needed else "not_needed"].append({"what": what, "from": "review/" + file if "." in file else file, "why": why, "entry": entry})

    def look(self, what, why):
        if not any(x["what"] == what and x["why"] == why for x in self.doc["look_at"]):
            self.doc["look_at"].append({"what": what, "why": why})


def differ(a, b, path=""):
    """What was written anew, field by field, in short: 'file: "Lid", now "Lid B"'."""
    out = []
    if isinstance(a, dict) and isinstance(b, dict):
        for k in [*a, *[k for k in b if k not in a]]:
            if a.get(k) != b.get(k):
                out += differ(a.get(k), b.get(k), k)
        return out
    if isinstance(a, list) and isinstance(b, list) and all(isinstance(x, str) for x in a + b):
        gone, came = [x for x in a if x not in b], [x for x in b if x not in a]
        if not gone and not came:
            return []
        return ["%s: %s, now %s" % ((path,) + ((plenty(gone), plenty(came)) if gone and came else (plenty(a), plenty(b))))]
    short_ = lambda x: json.dumps(x, ensure_ascii=False) if len(json.dumps(x)) < 90 else "another value"       # noqa: E731
    return ["%s: %s, now %s" % (path, short_(a), short_(b))]


# ====================================================================== rules, answers, remarks
WORDS = ("title", "text", "warning", "note", "name", "condition")


def rule_name(i, r):
    said = r.get("name") or r.get("title") or r.get("flag") or r.get("part") or r.get("file") or r.get("unit") or r.get("note") or ""
    said = said if len(str(said)) < 60 else str(said)[:57] + "..."
    return "rule %d (%s%s)" % (i + 1, r.get("rule"), " \"%s\"" % said if said else "")


def rule_units(names, r):
    """Every part a rule names, in the manual as it was."""
    out = []
    for k in ("first", "then", "unit", "file", "part", "base") + (("after",) if r.get("rule") == "action" else ()):
        if isinstance(r.get(k), str):
            out += names.r0.units_of(r[k])
    for x in r.get("units") or [] if isinstance(r.get("units"), list) else []:
        out += names.r0.units_of(x)
    if isinstance(r.get("group"), str):
        g = names.r0.group_of(r["group"])
        out += [u for u, x in names.u0.items() if g and x.get("group") == g]
    return list(dict.fromkeys(out))


def carry_rules(names, m, rules, frame, rep):
    """-> [(rule for the new model, number of the old one)]"""
    modules = {str(r.get("name") or "").strip().lower() for r in rules if isinstance(r, dict) and r.get("rule") == "module"}
    out = []
    for i, r in enumerate(rules):
        if not isinstance(r, dict) or not isinstance(r.get("rule"), str):
            rep.look("rule %d" % (i + 1), "it is no rule the planner can read (there is no \"rule\" in it), so it is kept word for word and was not checked")
            out.append((r, i))
            continue
        what, n, split, bad = rule_name(i, r), copy.deepcopy(r), {}, None
        gone_all, also = [], []
        for k in ("first", "then", "unit", "file", "part", "base", "on") + (("after",) if r["rule"] == "action" else ()):
            if not isinstance(r.get(k), str) or (k == "base" and r[k].strip().lower() in modules and r[k] not in names.u0):
                continue
            got = names.ref(r[k], sentence=r["rule"] == "start")
            if got is None:
                continue
            refs, gone, more = got
            gone_all += gone
            also += more
            if not refs:
                bad = "%s is not in the new CAD any more" % plenty(gone)
            elif len(refs) == 1:
                n[k] = refs[0]
            elif r["rule"] in ("action", "start", "module") or k == "on":      # one step, one start, one base: not several rules
                n[k] = refs[-1] if r["rule"] == "action" else refs[0]
                rep.look(what, "\"%s\" named one file, whose parts have several names now (%s); it now says %s" % (k, nm.some(refs, 4), n[k]))
            else:
                split[k] = refs
        if isinstance(r.get("units"), list):
            now = []
            for x in r["units"]:
                got = names.ref(x) if isinstance(x, str) else None
                if got is None:
                    now.append(x)
                    continue
                gone_all += got[1]
                now += [y for y in got[0] if y not in now]
            n["units"] = now
            if r["units"] and not now and not r.get("holds"):
                bad = "none of its parts is in the new CAD any more (%s)" % plenty(gone_all)
        if r["rule"] == "step" and isinstance(r.get("held off"), dict) and isinstance(r["held off"].get("units"), list):
            now = []
            for x in r["held off"]["units"]:
                got = names.ref(x) if isinstance(x, str) else None
                now += [x] if got is None else [y for y in got[0] if y not in now]
            n["held off"] = dict(r["held off"], units=now)
        if isinstance(r.get("closeup"), dict) and isinstance(r["closeup"].get("units"), list):
            now = []
            for x in r["closeup"]["units"]:
                got = names.ref(x) if isinstance(x, str) else None
                now += [x] if got is None else [y for y in got[0] if y not in now]
                gone_all += [y for y in got[1] if y not in gone_all] if got else []
            n["closeup"] = dict(r["closeup"], units=now) if now else True       # none of them is left: a close-up is still wanted
        if isinstance(r.get("group"), str):
            g = names.r0.group_of(r["group"])
            if g is not None:
                h = names.group_now(g)
                if h is None:
                    bad = "the sub-assembly %s is not in the new CAD any more" % r["group"]
                elif names.r1.group_of(r["group"]) != h:
                    n["group"] = h
        for k in ("order", "after") if r["rule"] in ("chapter order", "optional") else ():
            if k in r:
                as_list = isinstance(r[k], list)
                was, _ = names.r0.chapters_in(r[k] if as_list else [r[k]] if k == "after" else r[k])
                want = [names.chapter_now(c) for c in was]
                is_, _ = names.r1.chapters_in(r[k] if as_list else [r[k]] if k == "after" else r[k])
                if [c for c in want if c] != is_:
                    want = list(dict.fromkeys(c for c in want if c))
                    if (k == "after" and not want) or (k == "order" and len(want) < 2):
                        bad = "the chapters it names are not in the new CAD any more"
                    else:
                        n[k] = want[0] if k == "after" else want
        for way in ("from", "view"):
            if isinstance(r.get(way), list) and not np.allclose(frame, np.eye(4)) and len(r[way]) == 3:
                n[way] = [round(float(v), 6) for v in frame[:3, :3] @ np.array(r[way], dtype=np.float64)]
        if r["rule"] == "step" and ps.is_path(r.get("path")) and not np.allclose(frame, np.eye(4)):
            n["path"] = [[round(float(v), 3) + 0.0 for v in frame[:3, :3] @ np.array(q, dtype=np.float64)] for q in r["path"]]
        if r["rule"] == "step" and isinstance(r.get("held off"), dict) and ps.is_path([r["held off"].get("by")]) and not np.allclose(frame, np.eye(4)):
            n["held off"] = dict(n["held off"], by=[round(float(v), 3) + 0.0 for v in frame[:3, :3] @ np.array(r["held off"]["by"], dtype=np.float64)])
        if bad:
            rep.put_aside(what, "rules.json", r, bad)
            continue
        made = [n]
        for k, refs in split.items():
            made = [dict(x, **{k: v}) for x in made for v in refs]
        out += [(x, i) for x in made]
        if made != [r]:
            rep.changed(what, r, made[0] if len(made) == 1 else made)
        words = [k for k in WORDS if k in r and not (k == "name" and r["rule"] == "module")]
        if gone_all:
            rep.look(what, "%s %s gone%s" % (plenty(gone_all), "is" if len(gone_all) == 1 else "are", "; do its words still hold? %s" % quote(r, words) if words else ""))
        if also:
            rep.look(what, "it now also means %s, which %s new" % (plenty(also), "is" if len(also) == 1 else "are"))
        other = [u for u in rule_units(names, r) if m.how.get(u) in ("changed", "changed and moved")]
        if other and r["rule"] in ("accept", "overlap meant"):
            rep.look(what, "it accepts what was measured on %s, which has another shape now" % plenty(other))
        elif other and words and re.search(r"\d", " ".join(str(r[k]) for k in words)) and (r["rule"] != "name" or m.old.units[other[0]]["kind"] in HARD):
            rep.look(what, "%s %s another shape now; do its words still hold? %s" % (plenty(other), "has" if len(other) == 1 else "have", quote(r, words)))
    return out


def quote(r, words):
    t = "; ".join("%s \"%s\"" % (k, r[k]) for k in words)
    return t if len(t) < 160 else t[:157] + "..."


def carry_answers(names, m, answers, rep):
    out = {}
    for qid, a in answers.items():
        topic, _, subject = qid.partition(":")
        what, new = "answer to %s" % qid, subject
        if topic == "bench":
            new = names.group_now(subject) if names.r0.group_of(subject) else subject
        elif topic in ("blocked", "reach", "held", "loose", "belt", "order", "preassembly", "screwsize", "names") and subject != "*":
            got = names.ref(subject)
            if got is not None:
                new = got[0][0] if got[0] else None
                if len(got[0]) > 1:
                    rep.look(what, "%s has several names now (%s); the answer holds for the first" % (subject, nm.some(got[0], 4)))
        if new is None:
            rep.put_aside(what, "answers.json", {qid: a}, "%s is not in the new CAD any more" % subject)
            continue
        b = a
        if qid == "names:*" and isinstance(a, dict) and isinstance(a.get("text"), str):
            lines = []
            for line in re.split(r"(\n|;)", a["text"]):
                got = re.match(r"^(\s*[\"']?)(.+?)([\"']?\s*(?::\s|=|->|\u2192).*)$", line, re.S)
                ref = names.ref(got.group(2)) if got else None
                if ref and ref[0] and ref[0] != [got.group(2)]:
                    line = "\n".join(got.group(1) + x + got.group(3) for x in ref[0])
                lines.append(line)
            b = dict(a, text="".join(lines))
        out["%s:%s" % (topic, new) if subject else qid] = b
        if new != subject or b != a:
            rep.changed(what, {qid: a}, {"%s:%s" % (topic, new) if subject else qid: b})
    return out


def carry_remarks(names, doc, rep):
    doc = copy.deepcopy(doc)
    for r in doc.get("remarks", []):
        if not isinstance(r, dict):
            continue
        for k in ("parts", "part"):
            v = r.get(k)
            if isinstance(v, list):
                r[k] = names.now([x for x in v if x in names.u0]) + [x for x in v if x not in names.u0]
            elif isinstance(v, str) and v in names.u0:
                r[k] = (names.now([v]) or [None])[0]
    return doc


# ====================================================================== the steps
def carry_steps(names, m, doc, frame, whole):
    """The steps file with the ids of the new model. whole: a step that is kept as it is keeps the mark of a part that is gone, so
    that the planner takes it out and says so."""
    doc = copy.deepcopy(doc)
    r, turned = frame[:3, :3], not np.allclose(frame, np.eye(4))
    steps = []
    for s in doc["steps"]:
        had = any(p.get("units") for p in s.get("parts", []))
        for p in s.get("parts", []):
            now = []
            for u in p.get("units", []):
                v = m.to.get(u)
                v = v if v in names.u1 else ("%s %s" % (u, NOBODY) if whole and ps.kept(s) else None)
                if v is not None and v not in now:
                    now.append(v)
            p["units"] = now
            if turned and isinstance(p.get("from"), list):
                p["from"] = [round(float(x), 2) + 0.0 for x in r @ np.array(p["from"], dtype=np.float64)]
                if p.get("via"):
                    p["via"] = [[round(float(x), 2) + 0.0 for x in r @ np.array(q, dtype=np.float64)] for q in p["via"]]
        s["parts"] = [p for p in s.get("parts", []) if p["units"]]
        if isinstance(s.get("closeup"), dict) and isinstance(s["closeup"].get("units"), list):
            now = names.now(s["closeup"]["units"])
            s["closeup"] = dict(s["closeup"], units=now) if now else True      # none of them is left: a close-up is still wanted
        cam = s.get("camera")
        if isinstance(cam, dict):
            if isinstance(cam.get("fit"), list):
                cam["fit"] = names.now(cam["fit"]) or None
            if turned:
                for k in ("dir", "up"):
                    if isinstance(cam.get(k), list):
                        cam[k] = [round(float(x), 3) + 0.0 for x in r @ np.array(cam[k], dtype=np.float64)]
                if isinstance(cam.get("target"), list):
                    cam["target"] = [round(float(x), 3) for x in r @ np.array(cam["target"], dtype=np.float64) + frame[:3, 3]]
        if s["parts"] or not had:
            steps.append(s)
    doc["steps"] = steps
    used = {s.get("chapter") for s in steps}
    doc["chapters"] = [dict(c, context=[x for x in c.get("context", []) if x in used]) for c in doc.get("chapters", []) if c["id"] in used]
    return doc


def carry_sources(names, m, doc, rep):
    """Where to get a part stands under the name of its CAD file, so its links go along to the name it has now. A person has to look at
    each of them: a page that sold the old part may sell it still."""
    said, have = doc.get("sources"), {x["file"] for x in names.u1.values()}
    if not isinstance(said, dict):
        return
    out = {}
    for f, links in said.items():
        had = [u for u, x in m.done.units.items() if x["file"] == f]
        now = list(dict.fromkeys(names.u1[v]["file"] for v in names.now(had)))
        what, free = "where to get \"%s\"" % f, [g for g in now if g != f and g not in said and g not in out]
        if f in have or not had:                                   # a cable, or a name that meant no part before either
            out[f] = links
        elif not free:
            rep.put_aside(what, "steps.json", {"sources": {f: links}}, "it is \"%s\" now, which has links of its own" % now[0] if now else GONE)
        for g in free:
            out[g] = links
            rep.look(what, ("some of them are \"%s\" now, which got the same links" if len(now) > 1 else "it is \"%s\" now, and the links went along") % g +
                     ": do they lead to the new part? They are in \"sources\" of steps.json")
    doc["sources"] = out


def edited(s, base):
    """Did a person change words or the view of a step that is not kept as it is?"""
    b = base.get(s.get("id"))
    return bool(s.get("edited")) or any(n.get("confirmed") and n not in (b or {}).get("notes", []) for n in s.get("notes", []) if isinstance(n, dict)) or (
        b is not None and any(s.get(f) != b.get(f) for f in ("title", "text", "camera", "tools")))


def follow(old, planned, rules, new_steps, brand_new):
    """Edits and "step" rules whose step gained or lost parts. Their parts are set to those of the step that has at least half of
    them in common, in place. A rule only follows when what came is new in the CAD: a step that lost parts to another step is the
    planner's doing, and the rule stays as it was said. -> [(what, step, parts that came, parts that went)]"""
    units = lambda s: frozenset(ps.step_units(s))       # noqa: E731
    now = {units(s): s for s in new_steps if units(s)}
    base = {s.get("id"): s for s in (planned or {}).get("steps", [])}
    out, taken = [], {units(s) for s in (old or {}).get("steps", [])}

    def best(own):
        rows = sorted(((len(own & k) / len(own | k), sorted(k)) for k in now if own & k), reverse=True)
        return frozenset(rows[0][1]) if rows and rows[0][0] >= 0.5 else None
    for s in (old or {}).get("steps", []):
        own = units(s)
        if not own or own in now or ps.kept(s) or not edited(s, base):
            continue
        k = best(own)
        if k is None or k in taken:
            continue
        taken.add(k)
        for x in (s, base.get(s.get("id"))):
            if x is not None and units(x) == own:
                x["parts"] = [dict(x["parts"][0], units=sorted(k))]
        out.append(("the edit of step \"%s\"" % s.get("title"), now[k], sorted(k - own), sorted(own - k)))
    for r, i in rules:
        if isinstance(r, dict) and r.get("rule") == "step" and isinstance(r.get("units"), list):
            own = frozenset(r["units"])
            k = None if own in now else best(own)
            if k is not None and own < k and k - own <= brand_new and not any(isinstance(x, dict) and x.get("rule") == "step" and isinstance(x.get("units"), list) and frozenset(x["units"]) == k for x, _ in rules):
                r["units"] = [u for u in r["units"] if u in k] + sorted(k - own)
                out.append((rule_name(i, r), now[k], sorted(k - own), sorted(own - k)))
    return out


# ====================================================================== the folder: stage, swap, back
def stamp(work):
    while True:
        s = time.strftime("%Y%m%d-%H%M%S")
        if not os.path.exists(os.path.join(work, "versions", s)):
            return s
        time.sleep(0.3)


def rename(a, b):
    """A rename that waits a moment: the page, or a virus scanner, may still read a file of the folder."""
    for k in range(20):
        try:
            os.rename(a, b)
            return
        except PermissionError:
            if k == 19:
                raise
            time.sleep(0.25)


def swap(work, source, home, note):
    """The manual's files go to versions/<home>, those of `source` take their place. All of it or nothing."""
    to, journal = os.path.join(work, "versions", home), os.path.join(work, "update", "swap.json")
    os.makedirs(to)
    moves = [[x, os.path.join("versions", home, x)] for x in MOVED if os.path.exists(os.path.join(work, x))]
    moves += [[os.path.relpath(os.path.join(source, x), work), x] for x in MOVED if os.path.exists(os.path.join(source, x))]
    write(journal, {"about": "The parts of the manual are being exchanged. When this file is here and nothing runs, that was cut short: the next "
                             "new_manual.py --update or --back puts them back first.", "home": home, "moves": moves})
    try:
        for a, b in moves:
            rename(os.path.join(work, a), os.path.join(work, b))
        write(os.path.join(to, "version.json"), note)
    except OSError as e:
        recover(work, quiet=True)
        raise Stop("the new files could not take the place of the old ones (%s). The manual is as it was. Close the page of this manual and every program that has a "
                   "file of %s open, then give the command again" % (e, work), 1)
    os.remove(journal)


def recover(work, quiet=False):
    """An exchange that was cut short is taken back."""
    path = os.path.join(work, "update", "swap.json")
    if not os.path.exists(path):
        return
    doc = nm.load(path)
    if doc is None:
        raise Stop("%s cannot be read, and the manual may be half exchanged: look into %s and put the files back by hand" % (path, os.path.join(work, "versions")), 1)
    for a, b in reversed(doc["moves"]):
        a, b = os.path.join(work, a), os.path.join(work, b)
        if os.path.exists(b) and not os.path.exists(a):
            os.makedirs(os.path.dirname(a), exist_ok=True)
            rename(b, a)
    emptied(os.path.join(work, "versions", doc["home"]))
    os.remove(path)
    if not quiet:
        say("The last exchange of versions was cut short. The manual is back as it was before it.")


def emptied(folder):
    """Take away the folder of a version whose files are all somewhere else now: only its note may be left in it."""
    if os.path.isdir(folder):
        left = [x for x in os.listdir(folder) if x != "version.json"]
        if left:
            raise Stop("%s still holds %s: nothing of it was deleted. Look at it by hand" % (folder, ", ".join(left)), 1)
        remove(folder)


def remove(path):
    for _ in range(5):
        shutil.rmtree(path, ignore_errors=True)
        if not os.path.exists(path):
            return
        time.sleep(0.2)


def versions(work):
    """The states that were put away, newest first: [(name, its note)]"""
    home = os.path.join(work, "versions")
    names = sorted((d for d in os.listdir(home) if os.path.isfile(os.path.join(home, d, "version.json"))), reverse=True) if os.path.isdir(home) else []
    return [(d, nm.load(home, d, "version.json") or {}) for d in names]


def note_of(work, why):
    """What the list of versions says about the present state."""
    doc, steps, parts = nm.load(work, "intake.json") or {}, nm.load(work, "steps.json") or {}, nm.load(work, "model", "parts.json") or {}
    mine = [s for s in steps.get("steps", []) if ps.kept(s)]
    return {"version": 1, "put_away": time.strftime("%Y-%m-%d %H:%M"), "why": why, "source": doc.get("source"), "parts": len(parts.get("units", [])),
            "steps": len(steps.get("steps", [])), "approved_or_by_hand": len(mine)}


def line_of(name, note):
    return "%s  %s parts, %s steps, %s approved or changed by hand; put away %s, %s" % (
        name, note.get("parts", "?"), note.get("steps", "?"), note.get("approved_or_by_hand", 0), note.get("put_away", "?"), note.get("why", ""))


def tell_translations(work, node=None):
    """Which languages now miss the translation of a text. What a translation is made for is known to tools/translate.mjs alone."""
    have = os.path.join(work, "lang")
    if not os.path.isdir(have) or not any(f.endswith(".json") for f in os.listdir(have)):
        return
    tool = os.path.join(nm.HERE, "translate.mjs")
    q = lambda s: '"%s"' % s if " " in s else s      # noqa: E731
    call = "node %s --data %s" % (q(nm.short(tool)), q(nm.short(work)))
    try:
        r = subprocess.run([node or shutil.which("node") or "node", tool, "--data", work, "--json"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace", timeout=60)
        if not r.stdout.strip():
            raise ValueError((r.stderr.strip().splitlines() or ["it gave no reason"])[-1])
        states = json.loads(r.stdout)
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        say("The translations in lang were not compared with the texts as they are now (%s). This does it: %s" % (e, call))
        return
    for x in states:
        if x.get("problem"):                                    # a table that cannot be read does not hide the others
            say("%s was not compared with the texts as they are now: %s" % (x["name"], x["problem"]))
        elif x["missing"]:
            say("%s: %d of %d texts have no translation now, and readers see them as they are written. For the translator: %s --lang %s --export <file>.json" % (
                x["name"], x["missing"], x["texts"], call, x["language"]))


def back(work, name, which):
    recover(work)
    have = versions(work)
    if not have:
        raise Stop("%s has no earlier version: nothing was put away yet" % name)
    # one state further back every time: what an earlier --back replaced is newer than what stands here, and is only taken by its name
    older = [v for v in have if not v[1].get("replaced_by_back")]
    if which == "latest" and not older:
        raise Stop("%s is at its first version already. What --back replaced is kept; this brings one of them back:\n  %s" % (
            name, "\n  ".join("--back " + line_of(*v) for v in have)))
    pick = older[0] if which == "latest" else next((v for v in have if v[0] == which), None)
    if pick is None:
        raise Stop("there is no version \"%s\". There %s:\n  %s" % (which, "is" if len(have) == 1 else "are", "\n  ".join(line_of(*v) for v in have)))
    source, home = os.path.join(work, "versions", pick[0]), stamp(work)
    swap(work, source, home, dict(note_of(work, "replaced by --back %s" % pick[0]), replaced_by_back=not pick[1].get("replaced_by_back")))
    emptied(source)
    if not os.listdir(os.path.join(work, "update")):
        os.rmdir(os.path.join(work, "update"))
    say("%s is back as it was put away as version %s." % (name, pick[0]))
    say("  %s" % line_of(*pick))
    say("What stood there until now is kept as version %s (--back %s brings it back)." % (home, home))
    tell_translations(work)


# ====================================================================== the update
def files_of(source, extract=None):
    """The files a source is read from, with size and time: the same list means nothing has changed."""
    if source["kind"] == "sub":
        paths = [os.path.join(source["work"], "extract", x) for x in ("tree.json", "assembly.step")]
    else:
        paths = [source["path"]]
        if source["kind"] == "solidworks" and extract:
            paths += [p["path"] for p in (nm.load(extract, "deps.json") or []) if p.get("exists") and os.path.basename(p["path"])[:2] != "~$"]
    out = []
    for p in dict.fromkeys(os.path.abspath(p) for p in paths):
        try:
            st = os.stat(p)
            out.append([p, st.st_size, st.st_mtime_ns])
        except OSError:
            out.append([p, None, None])
    return out


def run_tool(work, log, *cmd):
    """A tool on the stage. -> what it printed; Stop when it fails."""
    r = subprocess.run([sys.executable, os.path.join(nm.HERE, cmd[0]), *cmd[1:]], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                       errors="replace", env=dict(os.environ, PYTHONIOENCODING="utf-8"))
    path = os.path.join(work, "logs", log + ".log")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(" ".join(cmd) + "\n" + r.stdout)
    if r.returncode:
        raise Stop("%s failed: %s\n  (all it printed: %s)\n  The manual is as it was." % ("making the corrections" if log == "corrections" else nm.DOING[log], nm.last_words(r.stdout, cmd[0][:-3]), path), 1)
    return r.stdout


def hands(work):
    """Everything a person may have written, as one number: did somebody go on working meanwhile?"""
    h = hashlib.sha1()
    for p in ("steps.json", "review/rules.json", "review/answers.json", "review/remarks.json", "review/model_fixes.json"):
        try:
            with open(os.path.join(work, p), "rb") as f:
                h.update(p.encode() + f.read())
        except OSError:
            h.update(b"-")
    return h.hexdigest()


def said_names(stage, doc, args, asked):
    """--one, --apart and --base name parts of the old CAD. One that is not in the new CAD is asked for. -> the options for it"""
    tree = nm.load(stage, "extract", "tree.json") or []
    comps = {c["name"]: {"base": c.get("file") or os.path.splitext(os.path.basename(c["path"]))[0],
                         "is_asm": c["assembly"] if "assembly" in c else c["path"].lower().endswith(".sldasm")} for c in tree}
    said = copy.deepcopy(doc["said"])
    for key, what, ok in (("one", "assembly", lambda c: c["is_asm"]), ("apart", "assembly", lambda c: c["is_asm"]), ("base", "part", lambda c: True)):
        for name in (list(said[key]) if key != "base" else [said[key]] if said[key] else []):
            hit, why = cc.find_component(name, comps, what, ok)
            if hit:
                continue
            if name in (args.base, *args.one, *args.apart):
                raise Stop("--%s: %s" % (key, why))
            near = re.findall(r'"([^"]+)"', why.partition("close to it: ")[2])
            real = lambda a: a if cc.find_component(a, comps, what, ok)[0] else None        # noqa: E731
            answer = asked.ask("option: --%s %s" % (key, name), "\"%s\" was said with --%s, and the new CAD has no %s of that name. What is it called now?" % (name, key, what),
                               dict({n: "it is called so now" for n in near[:4]}, gone="it is not there any more: the option is dropped"), near[0] if near else "gone", [], real)
            if answer is not None:
                new = None if answer == "gone" else answer
                if key == "base":
                    said[key] = new
                else:
                    said[key] = [new if x == name else x for x in said[key] if x != name or new]
    return said


def options(args, said):
    """--one, --apart, --base, --up of this call on top of what was said before."""
    said = dict({"base": None, "up": None, "one": [], "apart": [], "bodies": False}, **copy.deepcopy(said or {}))
    for flag, other in (("one", "apart"), ("apart", "one")):
        for n in getattr(args, flag):
            if n not in said[flag]:
                said[flag].append(n)
            if n in said[other]:
                said[other].remove(n)
    for key in ("base", "up"):
        v = getattr(args, key)
        if v:
            said[key] = None if v.lower() == "none" else v
    said["bodies"] = bool(said["bodies"] or args.bodies)
    return said


def open_stage(work, args, doc0):
    """update/new with the new file read and its model built, or as an earlier call left it. -> its intake.json"""
    up = os.path.join(work, "update")
    stage = os.path.join(up, "new")
    source = nm.source_of(args) if args.source or args.from_work or args.sub else doc0.get("source")
    if not source:
        raise Stop("%s does not say what it was made from: give the CAD file too, new_manual.py %s <file> --update" % (work, args.name))
    if source["kind"] != "sub" and not os.path.isfile(source["path"]):
        raise Stop("there is no file %s any more: give the new one, new_manual.py %s <file> --update" % (source["path"], args.name))
    said = options(args, doc0.get("said"))
    if said["bodies"] and source["kind"] != "step":
        said["bodies"] = False
    doc = nm.load(stage, "intake.json")
    fresh = {"version": 1, "source": source, "made": doc0.get("made") or time.strftime("%Y-%m-%d %H:%M"),
             "said": said, "done": [], "seconds": {}}
    if doc and "extract" in doc["done"] and doc["source"] == source and doc["said"]["bodies"] == said["bodies"] and doc.get("read") == files_of(source, os.path.join(stage, "extract")):
        say("The new CAD was read before and its file has not changed since: it is not read again.")
        doc["asked_with"] = said
    else:
        if source["kind"] == "solidworks" and nm.solidworks_runs():
            raise Stop("SolidWorks is open. Save your work, close it, and give the command again: this tool starts a SolidWorks of its own and never touches a running one")
        remove(stage)
        if os.path.exists(os.path.join(up, "match.json")):         # answers about another file
            os.replace(os.path.join(up, "match.json"), os.path.join(up, "match.before.json"))
        os.makedirs(stage)
        doc = fresh
        nm.run_stage("extract", stage, doc, args.name, "--update")
        doc["read"], doc["asked_with"] = files_of(source, os.path.join(stage, "extract")), said
        nm.keep(stage, doc)
    return stage, doc


def build(stage, doc, said, name):
    """The model of the new CAD, as extracted; built again only when what was said is different."""
    if not said["up"] and doc.get("up_kept"):                      # found by an earlier call, see carried()
        said = dict(said, up=doc["up_kept"])
    if doc["said"] != said or "model" not in doc["done"]:
        doc["said"], doc["done"] = said, ["extract"]
        nm.keep(stage, doc)                                        # build_model.py reads there what was said
        remove(os.path.join(stage, "model"))
        nm.run_stage("model", stage, doc, name, "--update")
    elif os.path.isdir(os.path.join(stage, "model", pm.KEPT)):     # an earlier call got as far as the corrections
        for f in ("model.glb", "parts.json"):
            shutil.copyfile(os.path.join(stage, "model", pm.KEPT, f), os.path.join(stage, "model", f))
        remove(os.path.join(stage, "model", pm.KEPT))


def carry_cache(work, stage, m, new):
    """plan_cache.json: what the planner measured between two parts that are both the same in the same place holds for the new model.
    It saves most of the time of planning a big manual."""
    cache = nm.load(work, "plan_cache.json")
    if not isinstance(cache, dict) or cache.get("params") != ps.PARAMS:
        return
    now = {}
    for u in m.done.units:
        v = m.to.get(u)
        if v in new.units and m.done.body(u) is new.body(v) and np.array_equal(m.done.matrix(u), new.matrix(v)):
            now[u] = v
    out = {"digest": ps.file_digest(os.path.join(stage, "model", "model.glb")) + ps.file_digest(os.path.join(stage, "model", "parts.json")), "params": cache["params"]}
    for k in ("block", "level", "depth"):
        out[k] = {}
        for key, v in cache.get(k, {}).items():
            x = key.split("|")
            if x[0] in now and x[-1] in now:
                out[k]["|".join([now[x[0]], *x[1:-1], now[x[-1]]])] = v
    write(os.path.join(stage, "plan_cache.json"), out)


def said_about(work, names, fixes, m, steps, base, rules, answers, remarks):
    """Part of the manual -> what was said about it."""
    out = defaultdict(list)

    def add(units, text):
        for u in units:
            if text not in out[u]:
                out[u].append(text)
    for i, r in enumerate(rules):
        if isinstance(r, dict):
            add(rule_units(names, r), rule_name(i, r))
    for i, (fx, o) in enumerate(zip(fixes.list, fixes.did)):
        hit = set(o.get("changed", []) + o.get("removed", []))

        def walk(x, key=None):
            if isinstance(x, dict):
                for k, v in x.items():
                    walk(v, k)
            elif isinstance(x, str) and key in ("axis of", "towards", "against", "copy", "like", "unit"):
                hit.add(x)
        walk({k: v for k, v in fx.items() if k != "colour"})
        if fx["fix"] == "replace":
            hit.update(u for u, x in m.old.units.items() if x["file"] == fx["file"])
        add(hit, "correction %d" % (i + 1))
    for qid in answers:
        s = qid.partition(":")[2]
        add(names.r0.units_of(s), "answer to %s" % qid)
    for r in remarks:
        if isinstance(r, dict):
            add([x for x in [*(r.get("parts") or []), r.get("part")] if isinstance(x, str)], "a remark")
    for s in steps:
        if ps.kept(s) or edited(s, base):
            add(ps.step_units(s), "%s step \"%s\"" % ("approved" if s.get("status") == "approved" else "changed" if ps.by_hand(s) else "edited", s.get("title")))
    return out


def ask_parts(m, about, asked, done):
    """Who is who where it is not certain. A part nothing was said about gets the likely answer without a question. done: the parts
    the questions about the corrections were about."""
    for (f0, f1, why), us in group([u for u in m.maybe if u not in done], lambda u: ((m.old if u in m.old.units else m.done).units[u]["file"], m.new.units[m.maybe[u][0]]["file"], m.maybe[u][1])):
        said = list(dict.fromkeys(t for u in us for t in about.get(u, [])))
        pairs = [(u, m.maybe[u][0]) for u in us]
        if not said:
            for u, v in pairs:
                if f0 == f1 and m.new.units[v]["kind"] in HARD:    # a screw less here and one more there
                    m.drop(u)
                else:
                    m.take(u, v, "probably")
            continue
        text = "%s is not in the new CAD as it was, and %s is new: %s (%s). Is it the same part, only newer?" % (
            plenty(us), plenty([v for _, v in pairs]), why, m.looks(us[0]))

        def other(a, us=us):
            hit = [a] if a in m.new.units else m.new.of_file(a)
            hit = [v for v in hit if v in m.free or v in dict(pairs).values()]
            return a if len(hit) >= len(us) else None
        answer = asked.ask("part: %s > %s | %s" % (f0, f1, ", ".join(sorted(us))), text,
                           {"yes": "%s now: everything said about it goes along" % (f1 if f1 != f0 else plenty([v for _, v in pairs])),
                            "no": "the old part is gone, the new one is a new part"}, "yes", said, other)
        if answer is None:
            continue
        for u, v in pairs:
            if answer == "yes":
                m.pair(u, v)
            else:
                m.drop(u)
        if answer not in ("yes", "no"):
            hit = [answer] if answer in m.new.units else sorted(v for v in m.new.of_file(answer) if v in m.free)
            for u in us:
                v = min(hit, key=lambda v: float(np.linalg.norm(m.old.at(u)[0] - m.new.at(v)[0])))
                hit.remove(v)
                m.pair(u, v)


def compared(m, names, rep):
    """The parts of the report: what the new CAD did."""
    side = lambda u: m.old if u in m.old.units else m.done       # noqa: E731
    out = {k: [] for k in ("gone", "new", "moved", "changed", "renamed", "probably", "asked")}
    hidden = {o["id"]: o["why"] for o in m.new.parts.get("omitted", [])}
    for u in names.u0:
        v = m.to.get(u)
        if u in m.maybe:
            out["asked"].append({"part": u, "now": m.maybe[u][0], "file": names.u0[u]["file"], "file_now": m.new.units[m.maybe[u][0]]["file"], "how": m.looks(u)})
        elif v not in m.new.units and u in m.old.units:
            out["gone"].append({"part": u, "file": names.u0[u]["file"], "note": "it is %s in the new CAD" % hidden[u] if u in hidden else ""})
        elif v is not None and u in m.old.units:
            how = m.how[u]
            row = {"part": u, "now": v, "file": names.u0[u]["file"], "file_now": m.new.units[v]["file"], "how": m.looks(u)}
            if how == "probably":
                out["probably"].append(row)
            elif how in ("moved", "changed and moved", "changed"):
                out["changed" if how != "moved" else "moved"].append(row)
            if v != u or row["file"] != row["file_now"]:
                out["renamed"].append(row)
    for v in m.new.units:
        if v in m.free:
            out["new"].append({"part": v, "file": m.new.units[v]["file"]})
    out["the same"] = sum(1 for u in m.old.units if m.how.get(u) in ("same",))
    rep.doc["parts"] = out
    return out


def under(a, b):
    """What was put before an id, or taken away from its front: "Frame-1/Lid-1" for "Lid-1" -> ("", "Frame-1/")."""
    return ("", b[:-len(a)]) if b.endswith("/" + a) else (a[:-len(b)], "") if a.endswith("/" + b) else ("", "")


def tell_parts(m, out, frame):
    say()
    say("WHAT IS DIFFERENT IN THE CAD (%s before, %s now)" % (nm.count(len(m.old.units), "part"), len(m.new.units)))
    if not np.allclose(frame, np.eye(4)):
        say("  the whole assembly lies differently in the file. It was found, and what was said in coordinates goes along")
    say("  the same           %s" % nm.count(out["the same"], "part"))
    if out["gone"]:
        for note, rows in group(out["gone"], lambda x: x["note"]):
            say("  gone               %s%s" % (plenty([x["part"] for x in rows]), " (%s)" % note if note else ""))
    if out["new"]:
        say("  new                %s" % plenty([x["part"] for x in out["new"]]))
    for key, word in (("changed", "another shape"), ("moved", "another place"), ("probably", "probably the same"), ("asked", "not certain")):
        for k, ((how, f0, f1), rows) in enumerate(group(out[key], lambda x: (x["how"], x["file"], x["file_now"]))):
            if k == 12:
                say("  %-18s and more: update_report.json lists them all" % "")
                break
            say("  %-18s %s%s: %s" % (word, plenty([x["part"] for x in rows]), " (now %s)" % plenty([x["now"] for x in rows]) if any(x["part"] != x["now"] for x in rows) else "", how))
    only = [x for x in out["renamed"] if m.how[x["part"]] == "renamed"]
    for (a, b), rows in group(only, lambda x: under(x["part"], x["now"])):      # the same names, one level deeper or higher in the tree
        if (a or b) and len(rows) > 1:
            say("  %-18s %s %s now, for example %s" % ("another id", nm.count(len(rows), "part"), "stand under \"%s\"" % b if b else "stand no longer under \"%s\"" % a, rows[0]["now"]))
            only = [x for x in only if x not in rows]
    for k, ((f0, f1), rows) in enumerate(group(only, lambda x: (x["file"], x["file_now"]))):
        if k == 12:
            say("  %-18s and more: update_report.json lists them all" % "")
            break
        say("  %-18s %s: now %s" % ("another name" if f0 != f1 else "another number", plenty([x["part"] for x in rows]), plenty([x["now"] for x in rows])))


def tell_said(rep, checking):
    d = rep.doc
    say()
    say("WHAT WAS SAID IN THE MANUAL")
    if rep.kept:
        say("  carried over       %s" % ", ".join(nm.count(n, k, k.replace("step", "steps") if "step " in k else None) for k, n in rep.kept.items() if n))
    for x in d["written_anew"]:
        after = x["after"] if isinstance(x["after"], list) else [x["after"]]
        what = "; ".join(differ(x["before"], after[0])) if len(after) == 1 else "%d of them now, one per part: %s" % (
            len(after), nm.some(("; ".join(differ(x["before"], a)) for a in after), 3))
        say("  written anew       %s: %s" % (x["what"], what if len(what) < 400 else what[:397] + "..."))
    for (what, why), xs in group(d["not_needed"], lambda x: (x["what"], x["why"])):
        say("  not needed now     %s: %s" % (what, why))
    if d["put_aside"]:
        say("  DOES NOT FIT ANY MORE (%s in review/put_aside.json)" % ("would be kept" if checking else "kept"))
        for x in d["put_aside"]:
            say("    - %s: %s" % (x["what"], x["why"]))
    if d["look_at"]:
        say("  LOOK AT THESE")
        for x in d["look_at"]:
            say("    - %s: %s" % (x["what"], x["why"]))


def update(args, work, name):
    """new_manual.py <name> [file] --update. -> the new intake.json"""
    recover(work)
    if not os.path.isfile(os.path.join(work, "model", "parts.json")):
        raise Stop("%s has no model yet: there is nothing to update. Finish it with --go-on" % work)
    doc0 = nm.load(work, "intake.json") or {}
    stage, doc = open_stage(work, args, doc0)
    path = os.path.join(work, "update", "match.json")
    asked = Asked(path, args.answer, args.same, args.yes)
    said = said_names(stage, dict(doc, said=doc.pop("asked_with")), args, asked)
    if asked.all:
        stop_for_answers(asked)
    build(stage, doc, said, name)

    for turn in range(3):                                          # again when somebody went on working in the page meanwhile
        before = hands(work)
        asked_now = Asked(path, take_all=args.yes)
        asked_now.all += asked.all                                 # the options asked above stay in the list
        rep = carried(args, work, name, stage, doc, doc0, asked_now)
        if rep is None:
            return None
        if hands(work) == before:
            break
        say("Somebody saved something in the manual meanwhile: it is taken along.")
    else:
        raise Stop("the manual was changed again and again while this ran. Nothing was replaced; give the command again when nobody works in it", 1)
    if args.check:
        say()
        say("--check: nothing was changed. Without --check the steps are planned and the new state takes the place of the old one.")
        return None
    say()
    home = stamp(work)
    say("The state before is kept as version %s: new_manual.py %s --back brings it back." % (home, name))
    if os.path.isdir(os.path.join(work, "out")):
        say("Pictures, videos and PDF files in %s still show the state before: make them again." % os.path.join(work, "out"))
    write(os.path.join(stage, "update_report.json"), dict(rep.doc, updated=doc["updated"], source=doc["source"], before="versions/" + home, questions=asked_now.all))
    with open(os.path.join(stage, "logs", "update.log"), "w", encoding="utf-8") as f:
        f.write("\n".join(SAID) + "\n")
    swap(work, stage, home, note_of(work, "replaced by %s" % (doc["source"].get("path") or doc["source"].get("sub"))))
    remove(os.path.join(work, "update"))
    tell_translations(work)
    return doc


def nothing_new(m):
    """The new file holds the same assembly: the same parts under the same names, the same tree, the same mates."""
    a, b = m.old.parts, m.new.parts
    plain = lambda p: json.dumps([[{k: v for k, v in u.items() if k not in ("mesh", "matrix", "box", "centre", "triangles")} for u in p["units"]],     # noqa: E731
                                  p.get("chapters"), p.get("groups"), p.get("omitted"), len(p.get("mates") or [])], sort_keys=True)
    return set(m.how.values()) == {"same"} and len(m.to) >= len(m.old.units) == len(m.new.units) and plain(a) == plain(b)


def carried(args, work, name, stage, doc, doc0, asked):
    """Steps 2 to 4 of the head of this file. -> the Report, or None when there is nothing to do"""
    rep = Report()
    old = side_of(kept_model(work))
    done = side_of(os.path.join(work, "model")) if kept_model(work) != os.path.join(work, "model") else old
    new = side_of(kept_model(stage))
    frame = find_frame(old, new)
    for s in (old, done):
        s.frame = frame
        s.refresh()
    # ---- up stays up, unless somebody says otherwise
    up = frame[:3, :3] @ np.array(old.parts.get("cadUp") or [0, 1, 0], dtype=np.float64)
    if not doc["said"]["up"] and np.abs(up - np.array(new.parts["cadUp"])).max() > 0.01:
        doc["said"]["up"] = doc["up_kept"] = ",".join("%.6g" % (v + 0.0) for v in np.round(up, 6))
        say("Up stays what it was in the manual (%s); from the new file alone it would be another direction. --up x,y,z changes it." % doc["said"]["up"])
        doc["done"] = ["extract"]
        nm.keep(stage, doc)
        nm.run_stage("model", stage, doc, name, "--update")
        new = side_of(kept_model(stage))
    stable = ps.cad_of(old.parts) == ps.cad_of(new.parts) == "SolidWorks"
    m = Match(old, done, new, stable, asked.told)
    if nothing_new(m):
        same = dict(doc["said"], up=None if doc.get("up_kept") else doc["said"]["up"]) == options(args, doc0.get("said"))
        say("The new file holds the same assembly, part by part.%s" % (" The manual stays as it is." if same else ""))
        if same:
            remove(os.path.join(work, "update"))
            return None

    # ---- what was said
    fixes = Fixes(work, old, done)
    rules_doc = ps.read_review(os.path.join(work, "review", "rules.json"), ("rules", list)) or {}
    answers_doc = ps.read_review(os.path.join(work, "review", "answers.json"), ("answers", dict)) or {}
    remarks_path = os.path.join(work, "review", "remarks.json")
    remarks_doc = nm.load(remarks_path)
    if remarks_doc is None and os.path.exists(remarks_path):
        raise Stop("review/remarks.json cannot be read as JSON. Repair it first; nothing was changed")
    steps_doc = ps.read_saved(os.path.join(work, "steps.json"))
    planned_doc = nm.load(work, "history", "as-planned.json")
    parts0 = ps.load_parts(work)
    base = {s.get("id"): s for s in (planned_doc or {}).get("steps", [])}
    first = Names(m, parts0, new.parts)
    about = said_about(work, first, fixes, m, (steps_doc or {}).get("steps", []), base, rules_doc.get("rules", []), answers_doc.get("answers", {}), (remarks_doc or {}).get("remarks", []))
    stays = fixes.decide(m, asked)
    ask_parts(m, about, asked, fixes.asked)
    first = Names(m, parts0, new.parts)
    shown = compared(m, first, rep)
    tell_parts(m, shown, frame)
    stop_for_answers(asked)                                        # what follows depends on the answers

    # ---- written for the new model
    review = os.path.join(stage, "review")
    remove(review)
    if os.path.isdir(os.path.join(work, "review")):
        shutil.copytree(os.path.join(work, "review"), review, ignore=lambda d, fs: [
            f for f in fs if any(fnmatch.fnmatch(f, p) for p in DERIVED)] if os.path.abspath(d) == os.path.abspath(os.path.join(work, "review")) else [])
    remove(os.path.join(stage, ps.PICTURES))
    if os.path.isdir(os.path.join(work, ps.PICTURES)):             # the owner's own pictures of the steps
        shutil.copytree(os.path.join(work, ps.PICTURES), os.path.join(stage, ps.PICTURES))
    new_fixes, trial = fixes.carry(m, first, stage, stays, frame, rep) if fixes.list else ([], new)
    if fixes.list and new_fixes != fixes.list:
        write(os.path.join(stage, pm.FIXES_FILE), dict(fixes.doc, fixes=new_fixes))
    rep.kept["correction"] = len(new_fixes)
    trial.parts["units"] = list(trial.units.values())
    names = Names(m, parts0, ps.fill_parts(copy.deepcopy(trial.parts)))
    rules = carry_rules(names, m, rules_doc.get("rules", []), frame, rep)
    rep.kept["rule"] = len({i for _, i in rules})
    rules0 = copy.deepcopy(rules)
    answers = carry_answers(names, m, answers_doc.get("answers", {}), rep)
    rep.kept["answer"] = len(answers)
    remarks = carry_remarks(names, remarks_doc, rep) if remarks_doc else None
    rep.kept["remark"] = len((remarks or {}).get("remarks", []))
    steps = carry_steps(names, m, steps_doc, frame, True) if steps_doc else None
    if steps:
        carry_sources(names, m, steps, rep)
    planned = carry_steps(names, m, planned_doc, frame, False) if steps_doc and planned_doc else None
    mine = [s for s in (steps_doc or {}).get("steps", []) if ps.kept(s) or edited(s, base)]
    rep.kept["approved step"] = sum(1 for s in mine if s.get("status") == "approved")
    rep.kept["step changed by hand"] = sum(1 for s in mine if s.get("status") != "approved")
    have = {s.get("id") for s in (steps or {}).get("steps", [])}
    for s in mine:
        if s.get("id") not in have:
            rep.put_aside("%s step \"%s\"" % ("changed" if s.get("status") != "approved" else "approved", s.get("title")), "steps.json", s,
                          "none of its parts is in the new CAD any more")

    def put_in():
        if rules != [(r, i) for i, r in enumerate(rules_doc.get("rules", []))]:
            write(os.path.join(review, "rules.json"), dict(rules_doc, rules=[r for r, _ in rules]))
        if answers != answers_doc.get("answers", {}):
            write(os.path.join(review, "answers.json"), dict(answers_doc, answers=answers))
        if remarks != remarks_doc:
            write(os.path.join(review, "remarks.json"), remarks)
        for p, d in (("steps.json", steps), (os.path.join("history", "as-planned.json"), planned)):
            if d is not None:
                write(os.path.join(stage, p), d)
    remove(os.path.join(stage, "history"))
    for f in ("steps.json", "plan_report.json"):
        if os.path.exists(os.path.join(stage, f)):
            os.remove(os.path.join(stage, f))
    put_in()
    if args.check:
        tell_said(rep, True)
        return rep

    # ---- corrected and planned
    if new_fixes:
        run_tool(stage, "corrections", "patch_model.py", stage)
    carry_cache(work, stage, m, trial)
    say()
    how = ["--accept-lost-chapters"] + (["--baseline", "none"] if steps is not None and planned is None else [])
    say("planning the steps ...")
    run_tool(stage, "plan", "plan_steps.py", stage, *how)
    result = nm.load(stage, "steps.json")
    followed = follow(steps, planned, rules, result["steps"], names.brand_new)
    if followed:                                                   # the same again with what follows its step
        remove(os.path.join(stage, "history"))
        put_in()
        run_tool(stage, "plan", "plan_steps.py", stage, *how)
        result = nm.load(stage, "steps.json")
    doc["updated"] = time.strftime("%Y-%m-%d %H:%M")
    after_plan(work, stage, m, names, rep, result, steps, steps_doc, base, mine, rules, rules0, followed, remarks, shown)
    if rep.doc["put_aside"] or rep.doc["not_needed"]:
        path = os.path.join(review, "put_aside.json")
        was = nm.load(path) or {}
        write(path, {"version": 1, "about": "What was said in the manual and did not fit a new version of the CAD, with the reason. Nothing reads this file: "
                                            "it is kept so that nothing is lost.",
                     "items": was.get("items", []) + [dict(x, date=doc["updated"]) for x in rep.doc["put_aside"] + rep.doc["not_needed"]]})
    doc["done"] = list(nm.STAGES)
    if doc0.get("proposal") and doc0["proposal"] == nm.steps_now(work):
        doc["proposal"] = nm.steps_now(stage)                      # still a proposal nobody has touched
    nm.keep(stage, doc)
    tell_said(rep, False)
    return rep


def after_plan(work, stage, m, names, rep, result, steps, steps_doc, base, mine, rules, rules0, followed, remarks, shown):
    """What only the plan can tell: where the new parts went, which rules do not apply any more, what to look at again."""
    number, of = {}, {}
    for k, s in enumerate(result["steps"]):
        number[s["id"]] = k + 1
        for u in ps.step_units(s):
            of.setdefault(u, s)
    step = lambda s: "step %d \"%s\"" % (number.get(s["id"], 0), s["title"])      # noqa: E731
    for sid, vs in group([x["part"] for x in shown["new"] if x["part"] in of], lambda v: of[v]["id"]):
        rep.look(step(of[vs[0]]), "%s %s new in it" % (plenty(vs), "is" if len(vs) == 1 else "are"))
        for x in shown["new"]:
            if x["part"] in vs:
                x["step"] = sid
    for what, s, came, went in followed:                           # planned once more since: found again by its parts
        s = of.get(ps.step_units(s)[0]) or s
        rep.look(what, "it stays with %s, which %s; do its words still hold?" % (step(s), " and ".join(
            x for x in ("now has %s too" % plenty(came) if came else "", "no longer has %s" % plenty(went) if went else "") if x)))
    for i, (r0, r1) in enumerate(zip(rules0, rules)):
        if r0 != r1:
            rep.changed(rule_name(r1[1], r1[0]), r0[0], r1[0])
    # ---- steps a person approved or changed
    odd = {"moved": "moved", "changed": "changed", "changed and moved": "changed", "probably": "changed"}
    by_id = {s["id"]: s for s in result["steps"]}
    for s in mine:
        hit = [u for u in ps.step_units(s) if m.how.get(u) in odd]
        now = by_id.get(s.get("id")) or next((of[v] for v in names.now(ps.step_units(s)) if v in of), None)
        gone = [u for u in ps.step_units(s) if u in names.u0 and m.to.get(u) not in names.u1]
        if gone and now is not None:
            rep.look(step(now), "%s %s gone from it, and its words are yours: do they still hold?" % (plenty(gone), "is" if len(gone) == 1 else "are"))
        if hit and now is not None:
            rep.look(step(now), "it was %s before %s in the CAD" % ("approved" if s.get("status") == "approved" else "changed by hand",
                                                                    "; ".join("%s %s" % (plenty(us), "was moved" if w == "moved" else "got another shape") for w, us in
                                                                              group(hit, lambda u: odd[m.how[u]]))))
    for _, s, odd in ps.other_sizes(result["steps"], result.get("names") or {}, names.u1):
        rep.look(step(s), odd + (": correct the words, or set the step back to proposed and plan again" if s.get("status") == "approved" else ": correct the words"))
    # ---- what the planner says
    report, was = nm.load(stage, "plan_report.json") or {}, nm.load(work, "plan_report.json") or {}
    before = {s.get("id"): s for s in (steps_doc or {}).get("steps", [])}
    for e in report.get("edits_lost", []):
        if e["what"] == "confirmed note" and not edited(before.get(e.get("step"), {}), base):
            continue                                               # the note of a rule, which is still there
        rep.put_aside("%s of step \"%s\"" % ("parts" if e["what"].startswith("units of") else e["what"], e.get("title")), "steps.json", next((s for s in (steps or {}).get("steps", []) if s.get("id") == e.get("step")), e),
                      re.sub(r"\s*%s" % re.escape(NOBODY), "", e["reason"]))
    applied = {re.sub(r".*#", "", str(x.get("source"))): x.get("state") for x in was.get("rules", []) if str(x.get("source")).startswith("rules.json")}
    for x in report.get("rules", []):
        k = re.search(r"rules\.json #(\d+)$", str(x.get("source")))
        if not k or x.get("state") == "applied" or int(k.group(1)) > len(rules):
            continue
        r, i = rules[int(k.group(1)) - 1]
        if applied.get(str(i + 1), "applied") == "applied":
            rep.look(rule_name(i, r), "it is kept, but the new plan does not follow it: %s" % x.get("note"))
    lost = [c for c in (steps_doc or {}).get("chapters", []) if c["id"] not in {x["id"] for x in result["chapters"]}]
    came = [c for c in result["chapters"] if steps_doc and c["id"] not in {x["id"] for x in steps_doc.get("chapters", [])}]
    if lost or came:
        rep.look("the chapters", "; ".join(x for x in ("gone: %s" % ", ".join("\"%s\"" % c["title"] for c in lost) if lost else "",
                                                       "new: %s" % ", ".join("\"%s\"" % c["title"] for c in came) if came else "") if x))
    flags = lambda d: Counter(f["text"] for f in d.get("serious_flags", []) if f.get("state") == "flagged")      # noqa: E731
    new_flags = flags(report) - flags(was)
    where = {f["text"]: f["step"] for f in report.get("serious_flags", [])}
    for text in new_flags:
        s = by_id.get(where[text])
        rep.look(step(s) if s else "the plan", "a new doubt of the planner: %s" % text)
    # ---- the remarks find their steps
    if remarks:
        changed = False
        for r in remarks.get("remarks", []):
            if not isinstance(r, dict) or r.get("step") is None:
                continue
            s = by_id.get(r["step"])
            units = [x for x in r.get("parts") or [] if x in names.u1]
            if s is None or (units and not set(units) & set(ps.step_units(s))):
                rows = Counter(of[u]["id"] for u in units if u in of)
                s = by_id.get(rows.most_common(1)[0][0]) if rows else None
            if s is None:
                rep.look("remark \"%s\"" % str(r.get("text"))[:60], "its step \"%s\" is not in the plan any more" % r.get("title"))
            elif (r["step"], r.get("number")) != (s["id"], number[s["id"]]):
                r["step"], r["number"], r["title"], changed = s["id"], number[s["id"]], s["title"], True
        if changed:
            write(os.path.join(stage, "review", "remarks.json"), remarks)
