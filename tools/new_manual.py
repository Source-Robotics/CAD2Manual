"""Start a manual for an assembly, or take a new version of the CAD into a manual that exists: one command from the CAD file
to a manual that can be opened and reviewed.

usage: python new_manual.py <name> <assembly.SLDASM | file.step> [options]
       python new_manual.py <name> --from <work folder> --sub <sub-assembly> [options]
       python new_manual.py <name> --go-on [options]
       python new_manual.py <name> [<new file>] --update [--check] [options]
       python new_manual.py <name> --back [<version>]

Makes work/<name> and runs, one after the other, each tool as its own process:
  1 extract   sw_extract.py (a SolidWorks assembly; SolidWorks must be closed), step_extract.py (a STEP file) or
              sub_extract.py (--from and --sub: one sub-assembly of a manual that was extracted before)
  2 model     build_model.py
  3 plan      plan_steps.py
and prints in plain words what was found, what looks wrong, and how to open the page. What the tools print goes to
work/<name>/logs/<stage>.log.

options, all of them may be left out:
  --base <part>       the part everything is built on (its name in the CAD); without it the one the CAD holds fixed,
                      else the largest part
  --up x,y,z          which way is up, in CAD axes: --up 0,0,1
  --one <name>        this assembly moves as one piece (a board, a motor); may be given several times
  --apart <name>      this assembly is put together in the manual, although it looks like a bought thing
  --bodies            STEP only: a part made of several bodies is taken apart into its bodies
  --go-on             the folder is there: go on after the stage that failed, or build again with other options
                      (what was said before still holds; --one, --apart, --base, --up are added to it or replace it;
                      --base none and --up none take them back)
  --until <stage>     stop after extract or model
  --anyway            plan even when the file holds only loose surfaces (without it the command stops after the model)
  --port <n>          the port in the printed command (default 8130)
  --into <folder>     where the work folders are (default: work beside tools)

A NEW VERSION OF THE CAD
  --update            reads the new file (without one: the same file or sub-assembly again), compares it with the CAD the manual
                      was made from, and takes over what was said: corrections, rules, answers, remarks, approved and changed
                      steps. It says what is gone, new, moved, changed in shape or renamed, and what does not fit any more and
                      why. What is not certain is asked, not guessed. The manual is only replaced at the very end; the state
                      before is kept in work/<name>/versions. How it works: the text at the top of update_manual.py.
                      --one, --apart, --base, --up and --bodies are added to what was said before, as with --go-on
  --check             with --update: only say what is different and what would become of what was said; nothing is changed
  --answer <n>=<a>    the answer to question n of the last call; may be given several times
  --same "<a>=<b>"    part a of the manual is part b of the new CAD (ids or file names); may be given several times
  --yes               take the proposed answer to every question
  --back [<version>]  bring back the state before the last update, or the version named; what it replaces is kept as well

work/<name>/intake.json keeps the source, what was said and how far it got; build_model.py reads "said" from it.
An existing folder is never overwritten: without --go-on, --update or --back the command stops. With --go-on a manual that is
already being reviewed keeps its approved steps, edits and rules, because the planner keeps them (see plan_steps.py).
With the environment variable NO_SOLIDWORKS set, a SolidWorks file is refused instead of read (the tests set it).
exit code 0: done. 1: a stage failed (its message is printed; --go-on continues there; after --update the manual is as it was).
2: nothing was started. 3: --update waits for answers; nothing was changed.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from collections import Counter

import cad_common as cc

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(HERE)
STAGES = ("extract", "model", "plan")
USELESS = ("no solids", "names useless")             # findings of step_extract.py that make the file a poor start
DOING = {"extract": "reading the CAD", "model": "building the model", "plan": "planning the steps"}
# what plan_steps.py prints about the work of a person that a new plan could not keep or doubts
YOURS = re.compile(r"^ *[\d.]+s  ((?:EDIT LOST|RULES?\b[A-Z ]*|APPROVED STEP, NEW DOUBT|ANOTHER SIZE IN THE TEXT|ANSWER [A-Z ]+)[:(].*|RULE NOT APPLIED .*|chapter .* of the saved file .*)$", re.M)


def stop(msg, code=2):
    print("\nnew_manual: %s" % msg, file=sys.stderr, flush=True)
    sys.exit(code)


def load(*path):
    try:
        with open(os.path.join(*path), encoding="utf-8-sig") as f:      # a file written by PowerShell has a mark in front
            return json.load(f)
    except (OSError, ValueError):
        return None


def steps_now(work):
    """What is in steps.json, as one number: None when there is none."""
    try:
        with open(os.path.join(work, "steps.json"), "rb") as f:
            return hashlib.sha1(f.read()).hexdigest()
    except OSError:
        return None


def some(names, n=6):
    names = list(names)
    return ", ".join(names[:n]) + (" and %d more" % (len(names) - n) if len(names) > n else "")


def count(n, one, many=None):
    return "%d %s" % (n, one if n == 1 else (many or one + "s"))


def solidworks_runs():
    try:
        out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq SLDWORKS.exe", "/FO", "CSV", "/NH"], capture_output=True, text=True).stdout
    except OSError:                                      # not Windows
        return False
    return "sldworks.exe" in out.lower()


# ====================================================================== the folder and what was said
def parse():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0], epilog="More: the text at the top of tools/new_manual.py")
    ap.add_argument("name", help="name of the work folder, for example turntable")
    ap.add_argument("source", nargs="?", help="a SolidWorks assembly (.SLDASM) or a STEP file (.step, .stp)")
    ap.add_argument("--from", dest="from_work", help="a work folder that was extracted before")
    ap.add_argument("--sub", help="the sub-assembly of it that gets its own manual")
    ap.add_argument("--base")
    ap.add_argument("--up")
    ap.add_argument("--one", action="append", default=[])
    ap.add_argument("--apart", action="append", default=[])
    ap.add_argument("--bodies", action="store_true")
    ap.add_argument("--go-on", action="store_true")
    ap.add_argument("--until", choices=STAGES[:2])
    ap.add_argument("--anyway", action="store_true")
    ap.add_argument("--port", type=int, default=8130)
    ap.add_argument("--into", default=os.path.join(PROJECT, "work"))
    ap.add_argument("--cad", help="the same as giving the file without an option")
    ap.add_argument("--update", action="store_true", help="read a new version of the CAD into a manual that exists")
    ap.add_argument("--check", action="store_true", help="with --update: say what would happen, change nothing")
    ap.add_argument("--answer", action="append", default=[], metavar="N=ANSWER")
    ap.add_argument("--same", action="append", default=[], metavar="OLD=NEW")
    ap.add_argument("--yes", action="store_true")
    ap.add_argument("--back", nargs="?", const="latest", metavar="VERSION")
    args = ap.parse_args(join_up(sys.argv[1:]))
    if args.cad and args.source:
        stop("give the CAD file once")
    args.source = args.source or args.cad
    if not args.update and (args.check or args.answer or args.same or args.yes):
        stop("--check, --answer, --same and --yes belong to --update")
    if sum(map(bool, (args.go_on, args.update, args.back))) > 1:
        stop("--go-on, --update and --back are three different things: give one of them")
    return args


def join_up(argv):
    """--up -1,0,0: argparse takes a value that starts with a minus for an option."""
    out = []
    for a in argv:
        if out and out[-1] == "--up":
            out[-1] = "--up=" + a
        else:
            out.append(a)
    return out


def source_of(args):
    """What is to be read, checked before anything is made: {"kind": "solidworks" | "step" | "sub", ...}."""
    if args.from_work or args.sub:
        if args.source:
            stop("give either a CAD file or --from with --sub, not both")
        if not (args.from_work and args.sub):
            stop("--from and --sub belong together: --from work/turntable --sub \"Motor unit-1\"")
        work = args.from_work if os.path.isdir(args.from_work) else os.path.join(args.into, args.from_work)
        if not os.path.isfile(os.path.join(work, "extract", "tree.json")):
            stop("%s is not a work folder with an extraction (it has no extract/tree.json)" % args.from_work)
        return {"kind": "sub", "work": os.path.abspath(work), "sub": args.sub}
    if not args.source:
        stop("say what to read: an assembly (.SLDASM), a STEP file, or --from <work folder> --sub <sub-assembly>")
    path, ext = os.path.abspath(args.source), os.path.splitext(args.source)[1].lower()
    if not os.path.isfile(path):
        stop("there is no file %s" % path)
    if ext in (".step", ".stp"):
        try:
            cc.check_step(path)
        except cc.StepError as e:
            stop(e)
        return {"kind": "step", "path": path}
    if ext == ".sldasm":
        if args.bodies:
            stop("--bodies is for STEP files")
        return {"kind": "solidworks", "path": path}
    if ext in (".sldprt", ".stl", ".3mf", ".obj"):
        stop("%s is one part, not an assembly: give the .SLDASM or a STEP file of the whole assembly" % os.path.basename(path))
    stop("%s cannot be read: export the assembly from the CAD as STEP AP214 and give that file" % os.path.basename(path))


def folder_of(args):
    if not re.fullmatch(r"[\w][\w .-]{0,79}", args.name) or args.name.endswith((".", " ")) or re.fullmatch(r"(con|prn|aux|nul|com\d|lpt\d)(\..*)?", args.name, re.I):
        stop("\"%s\" cannot be a folder name: use letters, digits, - and _, 80 at most" % (args.name if len(args.name) < 90 else args.name[:80] + "..."))
    return os.path.join(args.into, args.name)


def prepare(args):
    """The work folder and its intake.json, new or as it was left. -> (work, doc)"""
    work = folder_of(args)
    path = os.path.join(work, "intake.json")
    if os.path.exists(work) and not args.go_on:
        doc = load(path)
        if doc is None:
            stop("%s is there already and was not made by this command; take another name" % work)
        left = [s for s in STAGES if s not in doc["done"]]
        stop("%s is there already%s. Take another name, or add --go-on %s" % (
            work, "; it stopped before \"%s\"" % left[0] if left else "", "to continue" if left else
            "to build it again with other options, or --update to read a new version of the CAD into it"))
    if args.go_on:
        doc = load(path)
        if doc is None:
            stop("%s has no intake.json to go on from" % work)
        if args.source or args.from_work:
            new = source_of(args)
            if new != doc["source"]:
                stop("%s was made from something else (%s): take another name for this, or give --update instead of --go-on when it is a new version of the "
                     "same assembly" % (args.name, doc["source"].get("path") or doc["source"].get("sub")))
        said, redo = doc["said"], None
        for flag, other in (("one", "apart"), ("apart", "one")):
            for n in getattr(args, flag):
                if n not in said[flag]:
                    said[flag].append(n)
                    redo = "model"
                    doc.setdefault("regrouped", []).append(n)      # until the next plan is written, see command()
                if n in said[other]:
                    said[other].remove(n)
        for key in ("base", "up"):
            new = getattr(args, key)
            if new and (None if new.lower() == "none" else new) != said[key]:
                said[key], redo = (None if new.lower() == "none" else new), "model"
        if args.bodies and not said["bodies"]:
            if doc["source"]["kind"] != "step":
                stop("--bodies is for STEP files")
            said["bodies"], redo = True, "extract"
        if redo:
            doc["done"] = [s for s in doc["done"] if STAGES.index(s) < STAGES.index(redo)]
        return work, doc
    source = source_of(args)
    if source["kind"] == "solidworks" and solidworks_runs():
        stop("SolidWorks is open. Save your work, close it, and give the command again: this tool starts a SolidWorks of its own "
             "and never touches a running one")
    doc = {"version": 1, "source": source, "made": time.strftime("%Y-%m-%d %H:%M"),
           "said": {"base": args.base, "up": args.up, "one": args.one, "apart": args.apart, "bodies": args.bodies}, "done": [], "seconds": {}}
    os.makedirs(work)
    return work, doc


def keep(work, doc):
    tmp = os.path.join(work, "intake.json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)
    cc.swap_in(tmp, os.path.join(work, "intake.json"))


# ====================================================================== the stages
def command(stage, work, doc):
    src, ex = doc["source"], os.path.join(work, "extract")
    tool = lambda name, *a: [sys.executable, os.path.join(HERE, name), *a]      # noqa: E731
    if stage == "extract":
        if src["kind"] == "solidworks":
            return tool("sw_extract.py", src["path"], ex, "--step")
        if src["kind"] == "sub":
            return tool("sub_extract.py", src["work"], src["sub"], ex)
        return tool("step_extract.py", src["path"], ex, *(["--bodies"] if doc["said"]["bodies"] else []))
    if stage == "model":
        return tool("build_model.py", work)
    # a proposal nobody has touched is planned anew when the model changed; one with approved steps or edits goes through the planner's own care.
    # A chapter that vanishes because an assembly became one piece (--one) or was taken apart (--apart) vanishes on purpose.
    return tool("plan_steps.py", work, *(["--fresh"] if untouched(work, doc) else ["--accept-lost-chapters"] if doc.get("regrouped") else []))


def untouched(work, doc):
    """steps.json is, byte for byte, the proposal this command had planned from nothing."""
    return doc.get("proposal") is not None and doc["proposal"] == steps_now(work)


def last_words(text, own):
    """The sentence a tool stopped with: what follows "<tool>: ", else its last lines."""
    m = list(re.finditer(r"^%s: (.+(?:\n(?!\s*\d+\.\ds ).+)*)" % re.escape(own), text, re.M))
    if m:
        return m[-1].group(1).strip()
    m = re.findall(r"(?:ABORT|FAILED[^:]*): *(.+)", text)
    if m:
        return m[0].strip()
    lines = [x for x in text.strip().splitlines() if x.strip()]
    return "\n  ".join(lines[-4:]) if lines else "it said nothing"


def run_stage(stage, work, doc, name=None, again="--go-on"):
    """name, again: the command that goes on after a failure."""
    name = name or os.path.basename(work)
    if stage == "extract" and doc["source"]["kind"] == "solidworks" and os.environ.get("NO_SOLIDWORKS"):
        stop("this would start SolidWorks, and the environment variable NO_SOLIDWORKS forbids it (the tests set it)", 1)
    if stage == "extract" and doc["source"]["kind"] == "solidworks" and solidworks_runs():
        stop("SolidWorks is open. Save your work, close it, and give the command again with %s" % again, 1)
    log = os.path.join(work, "logs", stage + ".log")
    cmd = command(stage, work, doc)
    from_nothing = stage == "plan" and (steps_now(work) is None or "--fresh" in cmd)
    print("%s ..." % DOING[stage], end="", flush=True)
    t0 = time.perf_counter()
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
                       env=dict(os.environ, PYTHONIOENCODING="utf-8"))
    secs = time.perf_counter() - t0
    os.makedirs(os.path.dirname(log), exist_ok=True)
    with open(log, "w", encoding="utf-8") as f:
        f.write(" ".join(cmd) + "\n" + r.stdout)
    why = None
    if r.returncode:
        why = last_words(r.stdout, os.path.splitext(os.path.basename(cmd[1]))[0])
    elif stage == "extract" and not os.path.isfile(os.path.join(work, "extract", "assembly.step")):
        why = "the CAD was read, but no geometry was exported (extract/assembly.step is missing)"
    if why:
        print(" FAILED after %.0f s" % secs, flush=True)
        # an option that names nothing is not kept, or every --go-on would fail on it again
        m = re.match(r"--(base|up|one|apart)[: ]", why)
        if m:
            said, bad = doc["said"], m.group(1)
            if bad in ("base", "up"):
                said[bad] = None
            else:
                said[bad] = [n for n in said[bad] if '"%s"' % n not in why]
                doc["regrouped"] = [n for n in doc.get("regrouped", []) if n in said["one"] + said["apart"]]
        keep(work, doc)
        stop("%s failed: %s\n  (all it printed: %s)\n  %s" % (DOING[stage], why, log, (
            "Give that option again, put right: new_manual.py %s %s --%s ..." % (name, again, m.group(1)) if m else
            "When it is put right: new_manual.py %s %s" % (name, again)) + ("" if again == "--go-on" else "\n  The manual is as it was.")), 1)
    print(" %.0f s" % secs, flush=True)
    doc["done"] = [s for s in doc["done"] if s != stage] + [stage]
    doc["seconds"][stage] = round(secs, 1)
    if stage == "plan":
        doc["proposal"] = steps_now(work) if from_nothing else None
        doc.pop("regrouped", None)
    keep(work, doc)
    return r.stdout


# ====================================================================== what was found, in plain words
def summary(work, doc, planned, yours=()):
    """yours: what the planner said about the work of a person, which main() prints below this."""
    parts, ex = load(work, "model", "parts.json"), load(work, "extract", "summary.json") or {}
    steps, report, questions = (load(work, "steps.json"), load(work, "plan_report.json"), load(work, "review", "questions.json")) if planned else (None, None, None)
    units = parts["units"]
    better = {c["unit"]: c["now"] for c in ((report or {}).get("kind_corrections") or {}).get("units", [])}     # the planner looks at the shape too
    kind = {u["id"]: better.get(u["id"], u["kind"]) for u in units}
    kinds = Counter(kind.values())
    names = (steps or {}).get("names", {})
    say = lambda s="": print(s, flush=True)      # noqa: E731
    say()
    say("WHAT WAS FOUND in %s" % parts["source"] + (" (%s)" % ex["taken_from"]["component"] if ex.get("taken_from") else ""))
    say("  %s to put together, %d different" % (count(len(units), "part"), len({u["file"] for u in units})))
    for k, one, many in (("fastener", "screw", "screws"), ("nut", "nut", "nuts"), ("washer", "washer", "washers"), ("insert", "heat-set insert", "heat-set inserts")):
        if kinds[k]:
            sizes = Counter(name_of(u, names) for u in units if kind[u["id"]] == k)
            if k == "fastener" and report and report.get("fasteners"):
                sizes = Counter()                                    # one file can hold several sizes: the planner measured them
                for f in report["fasteners"]:
                    sizes[f["shown_as"]] += f["count"]
            say("  %s: %s" % (count(kinds[k], one, many), some(("%d x %s" % (n, s) for s, n in sorted(sizes.items(), key=lambda kv: (-kv[1], kv[0]))), 10)))
    bought = [(k, kinds[k]) for k in ("motor", "bearing", "pcb", "belt", "pulley", "coupler", "sensor") if kinds[k]]
    if bought:
        words = {"pcb": ("board", "boards"), "pulley": ("pulley", "pulleys")}
        say("  among the other parts: %s" % ", ".join(count(n, *words.get(k, (k,))) for k, n in bought))
    groups = parts["groups"]
    say("  %s%s" % (count(len(groups), "sub-assembly", "sub-assemblies") if groups else "no sub-assemblies",
                    ": %s" % some("%s (%s)" % (g["id"], count(len(g["members"]), "part")) for g in groups) if groups else ""))
    one = [u for u in units if u["innerParts"] > 1]
    if one:
        say("  taken as one piece: %s" % some("%s (%d inside)" % (f, next(u["innerParts"] for u in one if u["file"] == f)) for f in dict.fromkeys(u["file"] for u in one)))
    fixed = [u["id"] for u in units if u["fixed"]]
    say("  built on: %s" % (fixed[0] if fixed else "nothing was said and the CAD holds no part fixed, so the planner starts with the largest one (--base says another)"))
    up = [round(v, 3) + 0.0 for v in parts["cadUp"]]
    axis = next(("%s%s" % ("-" if v < 0 else "", "XYZ"[i]) for i, v in enumerate(up) if abs(v) > 0.999), None)
    say("  up is %s%s" % (axis or "the direction %s" % ",".join("%g" % v for v in up), "" if doc["said"]["up"] else " (if the pictures stand on their head: --up x,y,z)"))
    if steps:
        chapters = steps["chapters"]
        say("  the plan: %s in %s: %s" % (count(len(steps["steps"]), "step"), count(len(chapters), "chapter"), some((c["title"] for c in chapters), 8)))
    else:
        say("  chapters of the designer: %s" % some(parts["chapters"], 8))
    wrong = looks_wrong(units, parts, ex, report, doc)
    say()
    if wrong:
        say("WHAT LOOKS WRONG")
        for w in wrong:
            say("  - " + w)
    else:
        say("Nothing looks wrong in the model. Look at what is said at the end about your steps." if yours else "Nothing looks wrong.")
    if questions:
        n = sum(1 for q in questions.get("questions", []) if q.get("state", "open") == "open")
        if n:
            say()
            say("The planner has %s for you: the button Questions in the review page." % count(n, "question"))


def name_of(u, names):
    n = names.get(u["file"]) or names.get(u["file"].lower())
    label = n.get("name") if isinstance(n, dict) else n
    return re.sub(r" screw$", "", label) if label and u["kind"] == "fastener" else (label or u["file"])


def without_effect(units, doc):
    """A sentence for each --apart that names an assembly inside another one, which is mounted in one piece."""
    tree, pieces, out = {}, {u["id"]: u["file"] for u in units}, []
    for row in load(doc["work"], "extract", "tree.json") or []:
        tree[row["name"]] = dict(row, base=row.get("file") or os.path.splitext(os.path.basename(row["path"]))[0])

    def around(name):
        """The assembly of one piece that a component is in, or None."""
        up = tree[name].get("parent")
        while up in tree and up not in pieces:
            up = tree[up].get("parent")
        return pieces.get(up)
    for name in doc["said"].get("apart") or []:
        inside = [around(hit) for hit in cc.find_component(name, tree, "assembly", lambda row: row.get("assembly", row["path"].lower().endswith(".sldasm")))[0]]
        if inside and all(inside):
            out.append("--apart \"%s\" changes nothing: it is inside \"%s\", which is mounted in one piece. Say --apart \"%s\" first." % (name, inside[0], inside[0]))
    return out


def looks_wrong(units, parts, ex, report, doc):
    import numpy as np
    out = without_effect(units, doc)
    first = [f["text"] for f in ex.get("findings", []) if f["kind"] in USELESS]
    rest = [f["text"] for f in ex.get("findings", []) if f["kind"] not in USELESS + ("hidden",)]      # hidden: counted below, for every kind of source
    out += first
    if ex.get("taken_from") and ex.get("feature_tree_loaded") is False:
        out.append("The CAD had not loaded the file of this sub-assembly when it was read, so its folders and mates are missing. "
                   "For a better plan open the sub-assembly itself with this command.")
    for why, text in (("hidden", "%s hidden in the CAD and left out: %s. Show them there and start again if they belong in the manual."),
                      ("suppressed", "%s suppressed in the CAD and left out: %s."),
                      ("only a flat surface", "%s only a flat surface without thickness and left out: %s."),
                      ("no geometry in the STEP export", "%s without geometry in the export and left out: %s.")):
        gone = [o["id"] for o in parts["omitted"] if o["why"] == why]
        if gone:
            out.append(text % (count(len(gone), "part is", "parts are") if why != "no geometry in the STEP export" else count(len(gone), "part"), some(gone)))
    if ex.get("references_missing"):
        lost = [os.path.basename(p["path"]) for p in (load(doc["work"], "extract", "deps.json") or []) if not p["exists"] and "~~" not in p["path"] and "^" not in p["path"]]
        if lost:
            out.append("%s the CAD could not find on this PC; SolidWorks used the copy inside the assembly: %s." % (count(len(lost), "file"), some(dict.fromkeys(lost))))
    if not any(f["kind"] in ("no name", "names useless") for f in ex.get("findings", [])):
        poor = [u for u in units if cc.is_generic(u["file"])]
        if poor:
            out.append("%s without a name of %s own: %s. Name them in the CAD, or in the review page." % (
                count(len(poor), "part"), "its" if len(poor) == 1 else "their", some(dict.fromkeys(u["file"] for u in poor))))
    out += rest
    # drawn twice in the same place
    seen, twice = {}, []
    for u in units:
        key = (u["mesh"], tuple(np.round(np.array(u["box"]).reshape(-1), 1)))
        if key in seen and np.allclose(u["matrix"], seen[key]["matrix"], atol=0.01):
            twice.append(u["id"])
        seen.setdefault(key, u)
    if twice:
        out.append("%s drawn twice in the same place: %s. Delete the copies in the CAD." % (count(len(twice), "part is", "parts are"), some(twice)))
    # far from everything
    if len(units) > 2:
        lo, hi = np.array([u["box"][0] for u in units]), np.array([u["box"][1] for u in units])
        far = []
        for i, u in enumerate(units):
            gap = np.maximum(0, np.maximum(lo[i] - hi, lo - hi[i]))
            d = np.linalg.norm(gap, axis=1)
            d[i] = np.inf
            if d.min() > max(20.0, 0.5 * float(np.linalg.norm(hi[i] - lo[i]))):
                far.append((u["id"], d.min()))
        if far:
            out.append("%s far away from all others: %s." % (count(len(far), "part lies", "parts lie"), some("%s (%.0f mm)" % f for f in far)))
        # nothing holds a screw: it touches the box of no other part
        lone = [u["id"] for i, u in enumerate(units) if u["kind"] == "fastener" and not any(
            np.all(lo[i] <= hi[j] + 0.05) and np.all(hi[i] >= lo[j] - 0.05) for j, v in enumerate(units) if j != i and v["kind"] not in ("fastener", "washer", "nut"))]
        if lone:
            out.append("%s in nothing: no part is where it stands: %s." % (count(len(lone), "screw is", "screws are"), some(lone)))
    if report:
        checks = report.get("checks", {})
        empty = checks.get("stacks", {}).get("empty") or []
        if empty:
            out.append("%s no part to hold: %s." % (count(len(empty), "group of screws has", "groups of screws have"), some(str(e.get("step", e) if isinstance(e, dict) else e) for e in empty)))
        serious = Counter(f["flag"].rstrip(":") for f in report.get("serious_flags", []) if f.get("state") == "flagged")
        said = {"BLOCKED": "cannot get to its place without going through another part", "CANNOT REACH": "cannot be reached by a tool",
                "CLOSED IN": "closes in a part that comes later", "NOT HELD": "is held by nothing when it is put on"}
        for k, n in serious.most_common():
            out.append("%s: a part %s (marked %s in the review page)." % (count(n, "step"), said.get(k, "is in doubt"), k))
    return out


def short(path):
    """The path from the folder the person is in, when it lies below that; a folder on another drive has none."""
    try:
        rel = os.path.relpath(path, os.getcwd())
    except ValueError:
        return path
    return path if rel.startswith("..") else rel


def open_it(work, port):
    rel, serve = short(work), short(os.path.join(PROJECT, "player", "serve.mjs"))
    q = lambda s: '"%s"' % s if " " in s else s      # noqa: E731
    print("OPEN IT\n  node %s --data %s --port %d\n  then in the browser: http://127.0.0.1:%d/?steps=data/steps.json&review=1" % (q(serve), q(rel), port, port))


def another_version(args):
    """--update and --back."""
    import update_manual as um                          # it needs what new_manual.py has, so it is loaded only here
    work = folder_of(args)
    if not os.path.isdir(work):
        stop("there is no %s: --%s is for a manual that exists" % (work, "update" if args.update else "back"))
    try:
        if args.back:
            um.back(work, args.name, args.back)
        elif um.update(args, work, args.name) is None:
            return
    except (um.Stop, um.ps.Refused, um.pm.Stop) as e:
        stop(e, getattr(e, "code", 2))
    print()
    open_it(work, args.port)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    args = parse()
    if args.update or args.back:
        return another_version(args)
    if args.go_on and os.path.exists(os.path.join(folder_of(args), "update", "swap.json")):
        import update_manual as um                      # an update was cut short in the middle of the exchange: first the manual as it was
        try:
            um.recover(folder_of(args))
        except um.Stop as e:
            stop(e, e.code)
    work, doc = prepare(args)
    keep(work, doc)
    until, yours = args.until or STAGES[-1], []
    for stage in STAGES[:STAGES.index(until) + 1]:
        if stage in doc["done"]:
            continue
        if stage == "model":
            if os.path.isdir(os.path.join(work, "model", "as-extracted")):
                stop("the model of %s carries corrections (review/model_fixes.json), and a new one would lose them. Put the extraction back first: "
                     "patch_model.py %s --undo, delete model/as-extracted, then --go-on, then patch_model.py again" % (args.name, work), 1)
        if stage == "plan" and not args.anyway and any(f["kind"] == "no solids" for f in (load(work, "extract", "summary.json") or {}).get("findings", [])):
            summary(work, dict(doc, work=work), False)
            stop("this file cannot become a manual, so nothing was planned. Export the assembly again as said above and start with another name (delete %s), "
                 "or plan it all the same: new_manual.py %s --go-on --anyway" % (work, args.name), 1)
        printed = run_stage(stage, work, doc)
        if stage == "plan":
            yours = YOURS.findall(printed)
    doc["work"] = work
    summary(work, doc, "plan" in doc["done"], yours)
    if yours:
        print("\nABOUT WHAT YOU SAID AND CHANGED BEFORE")
        for x in yours:
            print("  - " + x)
    print()
    if "plan" in doc["done"]:
        open_it(work, args.port)
    else:
        print("Stopped after \"%s\" as told. Go on with: new_manual.py %s --go-on" % (until, args.name))


if __name__ == "__main__":
    main()
