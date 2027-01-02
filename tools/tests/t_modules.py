r"""Tests of modules that hold other modules, and of the other words a rule can say about a step ("from", "show": false,
several actions after one part, "before" inside a module). On a small model made from code: a rail with two sliders on a base.

usage (from the project folder):
    python tools/tests/t_modules.py [--planner <plan_steps.py>] [--scratch <folder>] [--keep] [--jobs 4] [--list] [case-name-prefix ...]
Uses the helpers of t_other.py. Nothing but the scratch folder is written (a new one under .cache/tests, removed at the end).
exit code 0: no case failed. 1: at least one failed."""
import json
import os
import sys

import numpy as np

import t_other as o
from t_other import box, drill, need, planned, screw

sys.path.insert(0, o.TOOLS)
import plan_steps as ps                                         # noqa: E402  (only its rules, to try many at once)

o.CASES.clear()
case = o.case
SLIDER = {"rule": "module", "name": "left slider", "base": "slider-1", "units": ["cap-1", "M3_8mm-1"]}
SLIDER2 = {"rule": "module", "name": "right slider", "base": "slider-2", "units": ["cap-2", "M3_8mm-2"]}
RAIL = {"rule": "module", "name": "rail with the sliders", "base": "rail-1", "holds": ["left slider", "right slider"]}
LEFT, RIGHT = {"slider-1", "cap-1", "M3_8mm-1"}, {"slider-2", "cap-2", "M3_8mm-2"}


def slide():
    """A base, a rail held by two screws, and on the rail two sliders, each with a cap held by a screw. A slider is hooked under
    the head of the rail, so it only goes on from the ends of the rail."""
    head = box(100, 8, 3, (0, 16, 23)) + box(100, 4, 3.01, (0, 18, 20))
    rail = drill(head, [(6, 20), (94, 20)], 1.6)
    base = drill(box(100, 40, 20), [(6, 20), (94, 20)], 1.5)
    slider = drill(box(20, 16, 12, (0, -8, 1)) - box(30, 8.4, 3.4, (-5, -4.2, 2.8)) - box(30, 4.4, 9, (-5, -2.2, -5)), [(10, 0)], 1.5, 6, 50)
    cap = drill(box(20, 16, 3, (0, -8, 0)), [(10, 0)], 1.6)
    items = [("base-1", "base", "part", base, (0, 0, 0), {}), ("rail-1", "rail", "part", rail, (0, 0, 0), {})]
    for k, x in ((1, 25), (2, 55)):
        items += [("slider-%d" % k, "slider", "part", slider, (x, 20, 20), {}), ("cap-%d" % k, "cap", "part", cap, (x, 20, 33), {}),
                  ("M3_8mm-%d" % k, "M3_8mm", "fastener", screw(8), (x + 10, 20, 36), {})]
    items += [("M3_12mm-%d" % k, "M3_12mm", "fastener", screw(12), (x, 20, 26), {}) for k, x in ((1, 6), (2, 94))]
    return o.model_of(items, "slide")


def chapters(p):
    return [c.get("result") or c["title"] for c in p.doc["chapters"]]


def rule(p, **want):
    """What became of the first rule that has these fields: (state, note)."""
    r = next(r for r in p.report["rules"] if all(r["rule"].get(k) == v for k, v in want.items()))
    return r["state"], r.get("note") or ""


def read(name, model, rules):
    """What the planner says against each rule when it reads them; nothing is planned, so many can be tried at once."""
    work = o.work_of(name, *(model or ()), rules=rules)
    r = ps.Rules(ps.load_parts(work))
    r.load(os.path.join(work, "review"))
    return [it["error"] for it in r.items]


def moves(p, units):
    """The numbers of the steps that bring exactly these units."""
    return [i for i, s in enumerate(p.steps) if set(p.units(s)) == units]


@case
def nested():
    p = planned("nested", *slide(), rules=[SLIDER, SLIDER2, RAIL])
    need(chapters(p)[:3] == ["left slider", "right slider", "rail with the sliders"], chapters(p))
    a, b, c = moves(p, LEFT), moves(p, RIGHT), moves(p, LEFT | RIGHT | {"rail-1"})
    need(len(a) == len(b) == len(c) == 1 and max(a[0], b[0]) < c[0], (a, b, c))
    where = {ch["id"]: ch for ch in p.doc["chapters"]}
    need(where[p.steps[a[0]]["chapter"]]["result"] == "rail with the sliders", "the slider is not brought to the rail")
    ctx = where[p.steps[c[0]]["chapter"]]["context"]
    need({s["chapter"] for s in p.steps[:c[0]]} - {p.steps[c[0]]["chapter"]} <= set(ctx), "the last chapter does not know the others: %s" % ctx)
    need(p.at("M3_12mm-1") > c[0] and p.at("M3_8mm-1") < a[0], "screws at the wrong place")
    need(all(rule(p, name=r["name"])[0] == "applied" for r in (SLIDER, SLIDER2, RAIL)), p.report["rules"])


@case
def nested_first():
    first = [dict(RAIL, when="first"), SLIDER, SLIDER2, {"rule": "action", "title": "Check the rail", "text": "Move the sliders.", "when": "first"}]
    p = planned("nested-first", *slide(), rules=first)
    got = chapters(p)
    need(got.index("left slider") < got.index("rail with the sliders") and got.index("right slider") < got.index("rail with the sliders") < got.index("Check the rail"), got)


@case
def nested_with_units():
    """A module may hold a module and parts of its own; the held one may itself be left to continue nothing."""
    p = planned("nested-units", *slide(), rules=[SLIDER, dict(RAIL, holds=["left slider"], units=["slider-2", "cap-2", "M3_8mm-2"])])
    need(moves(p, LEFT) and moves(p, LEFT | RIGHT | {"rail-1"}) and "right slider" not in chapters(p), p.titles())


@case
def nested_wrong():
    """Every wrong nesting is refused with its reason, and the plan stays whole (planned() checks that)."""
    model = slide()
    for k, (rules, name, word) in enumerate((
            ([SLIDER, dict(RAIL, holds=["left slider", "middle slider"])], "rail with the sliders", "no such module"),
            ([dict(RAIL, holds=["rail with the sliders"])], "rail with the sliders", "hold itself"),
            ([SLIDER, SLIDER2, RAIL, {"rule": "module", "name": "again", "base": "base-1", "holds": ["left slider"]}], "again", "one other module only"),
            ([dict(SLIDER, holds=["right slider"]), dict(SLIDER2, holds=["left slider"])], "left slider", "circle"),
            ([dict(RAIL, holds="left slider")], "rail with the sliders", "must be a list"),
            ([{"rule": "module", "name": "rail with the sliders", "base": "rail-1"}], "rail with the sliders", "needs \"units\""),
            ([dict(SLIDER, units=["cap-9"]), SLIDER2, RAIL], "rail with the sliders", "is not applied"))):
        p = planned("nested-wrong-%d" % k, *model, rules=rules)
        state, note = rule(p, name=name)
        need(state == "not applied" and word in note, "%d: %s, %r" % (k, state, note))


@case
def nested_in_place():
    """A part of a held module that is fitted in place: its module, and the one that holds that, leave the bench build of their
    sub-assembly with nothing. The planner stopped there with an error."""
    parts, meshes = slide()
    of = [u["id"] for u in parts["units"] if u["id"] not in ("base-1", "M3_12mm-1", "M3_12mm-2")]
    for u in parts["units"]:
        u.update(chapter="Head" if u["id"] in of else "Base", group="Head-1" if u["id"] in of else None)
    parts.update(chapters=["Base", "Head"], groups=[{"id": "Head-1", "file": "Head", "folder": None, "chapter": "Head", "members": of, "contents": None}])
    p = planned("nested-in-place", parts, meshes, rules=[{"rule": "build", "unit": "cap", "where": "in place"}, SLIDER, SLIDER2, RAIL])
    need([d["choice"] for d in p.report["bench_decisions"] if d["group"] == "Head-1"] == ["in place"], p.report["bench_decisions"])
    need(moves(p, LEFT) and moves(p, RIGHT) and moves(p, LEFT | RIGHT | {"rail-1"}), p.titles())
    p = planned("nested-in-place", rules=[{"rule": "build", "unit": "cap", "where": "in place"}, {"rule": "build", "group": "Head-1", "where": "bench"}, SLIDER, SLIDER2, RAIL])
    need(rule(p, group="Head-1")[0] == "not applied" and "nothing of it is left" in rule(p, group="Head-1")[1], rule(p, group="Head-1"))


@case
def what_drives_a_motor():
    """A file called "stepper" is taken for a motor. When the manual calls it a driver, the word under the name follows."""
    for shown, word in (("Cap driver", "circuit board"), ("Cap motor", ""), ("Cap", "motor")):
        parts, meshes = slide()
        for u in parts["units"]:
            if u["file"] == "cap":
                u["kind"] = "motor"
        p = planned("drives-a-motor", parts, meshes, rules=[{"rule": "name", "file": "cap", "name": shown}])
        need(p.doc["names"]["cap"] == {"name": shown, "kind": word}, p.doc["names"]["cap"])


@case
def from_a_side():
    ways = [{"rule": "step", "units": sorted(u), "from": d} for u, d in ((LEFT, [-1, 0, 0]), (RIGHT, [2, 0, 0]))]
    p = planned("from", *slide(), rules=[SLIDER, SLIDER2, RAIL] + ways)
    a, b = (p.steps[moves(p, u)[0]]["parts"][0]["from"] for u in (LEFT, RIGHT))
    need(a[0] < -25 and b[0] > 25 and a[1:] == b[1:] == [0, 0], (a, b))
    need(not p.flags("BLOCKED"), p.flags("BLOCKED"))
    p = planned("from", rules=[SLIDER, SLIDER2, RAIL, dict(ways[0], **{"from": [0, 0, 1]})])
    s = p.steps[moves(p, LEFT)[0]]
    need(s["parts"][0]["from"][2] > 10 and any(f.startswith("BLOCKED") for f in s["flags"]), "said from above, where it cannot come from: %s %s" % (s["parts"], s["flags"]))
    p = planned("from", rules=[SLIDER, SLIDER2, RAIL, dict(ways[0], **{"from": [0, 0, 0]})])
    need(rule(p, rule="step")[0] == "not applied" and "direction" in rule(p, rule="step")[1], rule(p, rule="step"))
    p = planned("from", rules=[SLIDER, SLIDER2, RAIL, dict(ways[0], away=12), dict(ways[1], away=0)])
    need(abs(p.steps[moves(p, LEFT)[0]]["parts"][0]["from"][0] + 12) < 0.01, "12 mm out was said: %s" % p.steps[moves(p, LEFT)[0]]["parts"])
    bad = [x for x in p.report["rules"] if x["rule"].get("away") == 0]
    need(len(bad) == 1 and bad[0]["state"] == "not applied" and "millimetres" in bad[0]["note"], bad)


def keyhole():
    """A block with a slot that is closed at both ends and narrower at its mouth than below. The foot of the key only gets in
    through the wide window at one end of the slot, then it moves 40 mm along to its place."""
    block = box(100, 40, 20) - box(80, 20, 6, (10, 10, 8)) - box(80, 8, 10, (10, 16, 13)) - box(24, 20, 10, (10, 10, 13))
    key = box(20, 18, 5, (0, 11, 8)) + box(20, 6, 18, (0, 17, 12))
    return o.model_of([("block-1", "block", "part", block, (0, 0, 0), {}), ("key-1", "key", "part", key, (52, 0, 0), {})], "keyhole")


@case
def way_in_with_corners():
    key = {"rule": "step", "part": "key-1"}
    way = [[-40, 0, 40], [-40, 0, 0]]

    def step(p):
        s = p.steps[moves(p, {"key-1"})[0]]
        return s, s["parts"][0]
    p = planned("corners", *keyhole(), rules=[{"rule": "start", "part": "block-1"}, dict(key, **{"from": [0, 0, 1]})])
    need(p.flags("BLOCKED") and "via" not in step(p)[1], "straight from above it is stopped by the lips of the slot: %s" % p.flags("BLOCKED"))
    p = planned("corners", rules=[{"rule": "start", "part": "block-1"}, dict(key, path=way)])
    need(step(p)[1]["from"] == way[0] and step(p)[1]["via"] == way[1:], step(p)[1])
    need(not p.flags("BLOCKED"), "in at the window and along the slot is free: %s" % p.flags("BLOCKED"))
    # the first stretch goes through the closed part of the slot, the last one is free: the corner does not hide it
    p = planned("corners", rules=[{"rule": "start", "part": "block-1"}, dict(key, path=[[-15, 0, 40], [-15, 0, 0]])])
    need(any("round its corners" in f and "block" in f for f in p.flags("BLOCKED")), "down beside the window passes through the lips of the slot: %s" % p.flags("BLOCKED"))
    # one point is a straight way in
    p = planned("corners", rules=[{"rule": "start", "part": "block-1"}, dict(key, path=[[0, 0, 40]])])
    need(step(p)[1]["from"] == [0, 0, 40] and "via" not in step(p)[1] and p.flags("BLOCKED"), step(p)[1])
    for wrong, word in (({"path": way, "from": [0, 0, 1]}, "leave out"), ({"path": []}, "start first"), ({"path": [0, 0, 40]}, "start first"),
                        ({"path": [[0, 0, 40], [0, 0, 0]]}, "start first"), ({"path": [[0, 0, 40], [0, 0, 40]]}, "start first")):
        p = planned("corners", rules=[dict(key, **wrong)])
        state, note = rule(p, rule="step")
        need(state == "not applied" and word in note, "%s: %s, %r" % (wrong, state, note))


@case
def held_off_until_home():
    """A disc slides into a housing whose floor has a hole for the pin of the disc. The pin stands out below, so it runs into the
    floor, unless it is held up until the disc is home. The pin is told so; the disc goes straight."""
    housing = box(60, 60, 5) + box(60, 5, 25, (0, 55, 0)) - box(12, 12, 9, (24, 24, -2))
    disc, pin = box(30, 30, 10, (15, 15, 5)) - box(10, 10, 20, (25, 25, 0)), box(9, 9, 14, (25.5, 25.5, 1)) + box(16, 16, 3, (22, 22, 15))
    items = [("housing-1", "housing", "part", housing, (0, 0, 0), {}), ("disc-1", "disc", "part", disc, (0, 0, 0), {}), ("pin-1", "pin", "part", pin, (0, 0, 0), {})]
    rules = [{"rule": "start", "part": "housing-1"}, {"rule": "module", "name": "disc with its pin", "base": "disc-1", "units": ["pin-1"], "when": "first"}]
    both = {"rule": "step", "units": ["disc-1", "pin-1"], "from": [0, -1, 0]}
    mount = lambda p: next(s for s in p.steps if {u for e in s["parts"] for u in e["units"]} == {"disc-1", "pin-1"})
    p = planned("held_off", *o.model_of(items, "held_off"), rules=rules + [both])
    need(p.flags("BLOCKED") and len(mount(p)["parts"]) == 1, "the pin runs into the floor: %s" % mount(p))
    p = planned("held_off", rules=rules + [dict(both, **{"held off": {"units": ["pin-1"], "by": [0, 0, 5]}})])
    a, b = mount(p)["parts"]
    need(not p.flags("BLOCKED"), "held up it passes over the floor: %s" % p.flags("BLOCKED"))
    need(a["units"] == ["disc-1"] and "via" not in a and "with" not in a, a)
    need(b["units"] == ["pin-1"] and b["via"] == [[0, 0, 5]] and b["with"] is True and np.allclose(np.array(b["from"]) - a["from"], [0, 0, 5]), b)
    p = planned("held_off", rules=rules + [dict(both, **{"held off": {"units": ["pin-1"], "by": [0, 0, 3]}})])
    need(any("pin" in f for f in p.flags("BLOCKED")), "3 mm are not enough: %s" % p.flags("BLOCKED"))
    wrong = [({"held off": {"units": ["pin-1"]}}, "names some units"), ({"held off": {"units": ["pin-1"], "by": [0, 0, 0]}}, "names some units"),
             ({"held off": {"units": ["disc-1", "pin-1"], "by": [0, 0, 5]}}, "not all of them"), ({"held off": {"units": ["housing-1"], "by": [0, 0, 5]}}, "units of this step")]
    said = read("held_off", None, [dict(both, **w) for w, _ in wrong] + [{"rule": "step", "units": ["disc-1", "pin-1"], "held off": {"units": ["pin-1"], "by": [0, 0, 5]}, "title": "x"}])
    for (w, word), got in zip(wrong + [({}, "goes with")], said):
        need(got and word in got, "%s: %r" % (w, got))


@case
def wait_for_a_screw():
    """Two parts that no straight way leads to (each has a head on both sides of the plate). One has a flange with a screw, and a
    rule says that the other comes after that screw. It waits, although nothing is free: the one with the screw goes on first."""
    plate = drill(box(100, 40, 10), [(20, 20), (60, 20)], 4) - box(3, 3, 20, (78.5, 18.5, -5))
    rivet = box(5, 5, 10, (17.5, 17.5, 0)) + box(12, 12, 4, (14, 14, 10)) + box(12, 12, 4, (14, 14, -4))
    clamp = box(5, 5, 10, (57.5, 17.5, 0)) + drill(box(34, 12, 4, (54, 14, 10)), [(80, 20)], 1.6) + box(12, 12, 4, (54, 14, -4))
    items = [("plate-1", "plate", "part", plate, (0, 0, 0), {}), ("rivet-1", "rivet", "part", rivet, (0, 0, 0), {}),
             ("clamp-1", "clamp", "part", clamp, (0, 0, 0), {}), ("M3_10mm-1", "M3_10mm", "fastener", screw(10), (80, 20, 14), {})]
    start = {"rule": "start", "part": "plate-1"}
    p = planned("wait", *o.model_of(items, "wait"), rules=[start])
    need(p.at("rivet-1") < p.at("clamp-1") < p.at("M3_10mm-1"), "without a rule the order of the CAD: %s" % p.titles())
    p = planned("wait", rules=[start, {"rule": "before", "first": "M3_10mm-1", "then": "rivet-1"}])
    need(rule(p, rule="before")[0] == "applied" and p.at("clamp-1") < p.at("M3_10mm-1") < p.at("rivet-1"), "%s %s" % (rule(p, rule="before"), p.titles()))


@case
def shut_in_or_not():
    """A slot that turns a corner, and a rule that puts the roof over it before the slider goes in. No straight way leads in then, so
    the planner warns; the warning goes when the way that the owner gives leads in, and stays when no way does."""
    slot = box(60, 60, 20, (-30, -30, 0)) - box(20, 12, 40, (-6, -6, 10)) - box(12, 60, 40, (2, -6, 10))
    items = [("block-1", "block", "part", slot, (0, 0, 0), {}), ("roof-1", "roof", "part", box(60, 60, 5, (-30, -30, 20)), (0, 0, 0), {}),
             ("slider-1", "slider", "part", box(10, 10, 9, (-5, -5, 10)), (0, 0, 0), {})]
    held = [{"rule": "start", "part": "block-1"}, {"rule": "before", "first": "roof-1", "then": "slider-1"}]
    warned = lambda p: [f for s in p.steps for f in s["flags"] if "no straight way in" in f]
    p = planned("shut_in", *o.model_of(items, "shut_in"), rules=held)
    need(len(warned(p)) == 1 and "slider" in warned(p)[0] and p.flags("BLOCKED"), "nothing leads in: %s" % [s["flags"] for s in p.steps])
    p = planned("shut_in", rules=held + [{"rule": "step", "units": ["slider-1"], "path": [[8, 60, 0], [8, 0, 0]]}])
    need(not warned(p) and not p.flags("BLOCKED"), "round the corner it goes in: %s" % [s["flags"] for s in p.steps])
    # two sliders of one name, and a way in for one of them: only the roof over that one loses its warning
    two = [("block-1", "block", "part", slot + (slot.translate((60, 0, 0))), (0, 0, 0), {})]
    for i in (1, 2):
        two += [("roof-%d" % i, "roof", "part", box(60, 60, 5, (-30, -30, 20)), (60 * i - 60, 0, 0), {}), ("slider-%d" % i, "slider", "part", box(10, 10, 9, (-5, -5, 10)), (60 * i - 60, 0, 0), {})]
    held = [{"rule": "start", "part": "block-1"}] + [{"rule": "before", "first": "roof-%d" % i, "then": "slider-%d" % j} for i in (1, 2) for j in (1, 2)]
    parts, meshes = o.model_of(two, "shut_in_two")
    for free in (1, 2):
        p = planned("shut_in_two", parts, meshes, rules=held + [{"rule": "step", "units": ["slider-%d" % free], "path": [[8, 60, 0], [8, 0, 0]]}])
        at = [k for k, s in enumerate(p.steps) if any("no straight way in" in f for f in s["flags"])]
        need(at == [p.at("roof-%d" % (3 - free))], "a way in only for slider-%d: %s" % (free, [(s["title"], s["flags"]) for s in p.steps]))


@case
def shut_in_said_right():
    """The same warning: the way that counts is the one into the machine, not one on a bench; an owner who accepts that way in ends it;
    a part that only appears by hand has no way that was measured; and measuring again finds the parts by their names."""
    slot = lambda x=0: box(60, 60, 20, (-30 + x, -30, 0)) - box(20, 12, 40, (-6 + x, -6, 10)) - box(12, 60, 40, (2 + x, -6, 10))
    warned = lambda p: [(s["title"], f) for s in p.steps for f in s["flags"] if "no straight way in" in f]
    first = [{"rule": "start", "part": "block-1"}, {"rule": "before", "first": "roof-1", "then": "slider-1"}]
    roof, slider = ("roof-1", "roof", "part", box(60, 60, 5, (-30, -30, 20)), (0, 0, 0), {"chapter": "One"}), box(10, 10, 5, (-5, -5, 10))

    # the slider and its cap are built on a bench later and come in under the roof as one piece; only the slider is told to wait
    items = [("block-1", "block", "part", slot(), (0, 0, 0), {"chapter": "One"}), roof, ("slider-1", "slider", "part", slider, (0, 0, 0), {"chapter": "One"}),
             ("cap-1", "cap", "part", box(8, 8, 3, (-4, -4, 15)), (0, 0, 0), {"chapter": "One"}), ("post-1", "post", "part", box(10, 10, 30, (-45, -5, 0)), (0, 0, 0), {"chapter": "Two"}),
             ("foot-1", "foot", "part", box(15, 60, 5, (-45, -30, -5)) + box(75, 60, 5, (-45, -30, -5)), (0, 0, 0), {"chapter": "One"})]
    unit = [{"rule": "before", "first": "post-1", "then": "slider-1"}, {"rule": "module", "name": "slide unit", "base": "slider-1", "units": ["cap-1"]}]
    p = planned("shut_in_unit", *o.model_of(items, "shut_in_unit", chapters=["One", "Two"]), rules=first + unit)
    need([x[0] for x in warned(p)] == ["Fit the roof"] and p.flags("BLOCKED"), "the unit comes in through the roof: %s" % [(s["title"], s["flags"]) for s in p.steps])

    # the owner says that this way in is right
    items = [("block-1", "block", "part", slot(), (0, 0, 0), {}), (roof[:5] + ({},)), ("slider-1", "slider", "part", box(10, 10, 9, (-5, -5, 10)), (0, 0, 0), {})]
    model = o.model_of(items, "shut_in_said")
    p = planned("shut_in_said", *model, rules=first + [{"rule": "accept", "part": "slider-1", "flag": "BLOCKED", "why": "it is bent in"}])
    need(not warned(p) and not p.flags("BLOCKED"), "accepted: %s" % [s["flags"] for s in p.steps])

    # set by hand to appear in its place: nothing is measured, so nothing takes the warning back
    p = planned("shut_in_said", *model, rules=first)
    s = p.steps[p.at("slider-1")]
    s["parts"][0].update({"from": [0, 0, 0], "motion": "appear"})
    s.update(pinned=True, edited=["parts"])
    path = os.path.join(p.work, "steps.json")
    o.jsave(path, p.doc)
    code, out = o.child(o.ARGS.planner, p.work, "--as-it-stands")
    need(code == 0 and len(warned(o.Plan(p.work, out))) == 1, "measured again: %s" % out[-300:])
    o.jsave(path, p.doc)
    need(len(warned(planned("shut_in_said", rules=first))) == 1, "planned again")

    # two parts under one roof, and by hand a way round the corner for one of them: the warning is about the other one then
    for name in ("key", "nut and bolt plate", "slider and key"):
        items = [("block-1", "block", "part", slot() + slot(60), (0, 0, 0), {}), ("roof-1", "roof", "part", box(120, 60, 5, (-30, -30, 20)), (0, 0, 0), {}),
                 ("slider-1", "slider", "part", box(10, 10, 9, (-5, -5, 10)), (0, 0, 0), {}), ("key-1", "key", "part", box(10, 9, 9, (-5, -5, 10)), (60, 0, 0), {})]
        p = planned("shut_in_names", *o.model_of(items, "shut_in_names"), rules=first + [{"rule": "before", "first": "roof-1", "then": "key-1"}, {"rule": "name", "part": "key-1", "name": name}])
        need(len(warned(p)) == 1 and "slider" in warned(p)[0][1] and name in warned(p)[0][1], warned(p))
        s = p.steps[p.at("slider-1")]
        next(x for x in s["parts"] if "slider-1" in x["units"]).update({"from": [8, 60, 0], "via": [[8, 0, 0]]})
        s.update(pinned=True, edited=["parts"])
        o.jsave(os.path.join(p.work, "steps.json"), p.doc)
        code, out = o.child(o.ARGS.planner, p.work, "--as-it-stands")
        left = [f for _, f in warned(o.Plan(p.work, out))]
        need(code == 0 and left == ["placing this leaves no straight way in for the %s, which still has to come" % name], "%s: %s" % (name, left))


@case
def hidden_part_put_back():
    parts, meshes = slide()
    parts["omitted"] = [{"id": "cap-7", "why": "hidden"}, {"id": "lamp-1", "why": "hidden"}]
    ask = lambda p: p.questions["omitted:top:hidden"]["question"]
    p = planned("hidden", parts, meshes)
    need("cap" in ask(p) and "lamp" in ask(p), "both parts are hidden in the CAD: %s" % ask(p))
    next(u for u in parts["units"] if u["id"] == "cap-2")["addedFrom"] = "review/extra/cap.step"
    p = planned("hidden", parts, meshes)
    need("cap" not in ask(p) and "lamp" in ask(p), "a correction put the cap in again, so only the lamp is a question: %s" % ask(p))


@case
def accept_without_a_note():
    held = [SLIDER, SLIDER2, RAIL]
    p = planned("quiet", *slide(), rules=held)
    need(any("left slider" in f for f in p.flags("NOT HELD")), "the sliders are not held by any screw: %s" % p.flags("NOT HELD"))
    loud = {"rule": "accept", "part": "slider-1", "flag": "NOT HELD", "why": "it runs on the rail"}
    p = planned("quiet", rules=held + [loud])
    s = p.steps[moves(p, LEFT)[0]]
    need(not any(f.startswith("NOT HELD") for f in s["flags"]) and any("runs on the rail" in n["text"] for n in s["notes"]), s)
    p = planned("quiet", rules=held + [dict(loud, show=False)])
    s = p.steps[moves(p, LEFT)[0]]
    need(not any(f.startswith("NOT HELD") for f in s["flags"]) and not s["notes"], "the note of the plan before has to go: %s" % s["notes"])


@case
def actions_in_order():
    say = [{"rule": "action", "title": t, "text": t + ".", "after": "M3_12mm-1"} for t in ("Glue it", "Calibrate it", "Try it")]
    p = planned("actions", *slide(), rules=[SLIDER, SLIDER2, RAIL] + say)
    i = p.at("M3_12mm-1")
    need(p.titles()[i + 1:i + 4] == ["Glue it", "Calibrate it", "Try it"], p.titles())


@case
def action_after_the_mount():
    tell = {"rule": "action", "title": "Try the slider", "text": "Move it.", "after": "cap-1"}
    p = planned("after-mount", *slide(), rules=[SLIDER, SLIDER2, RAIL, tell])
    need(p.titles().index("Try the slider") < moves(p, LEFT)[0], p.titles())
    p = planned("after-mount", rules=[SLIDER, SLIDER2, RAIL, dict(tell, mounted=True)])
    need(p.titles().index("Try the slider") == moves(p, LEFT | RIGHT | {"rail-1"})[0] + 1, p.titles())
    p = planned("after-mount", rules=[SLIDER, SLIDER2, RAIL, {"rule": "action", "title": "Try", "text": "x", "when": "first", "mounted": True}])
    need(rule(p, rule="action")[0] == "not applied" and "mounted" in rule(p, rule="action")[1], rule(p, rule="action"))


@case
def before_inside_a_module():
    """Both parts arrive together in the last mount; the rule counts as followed when they were put on in its order."""
    for first, then in (("slider-1", "slider-2"), ("slider-2", "slider-1")):
        p = planned("before-" + first, *slide(), rules=[SLIDER, SLIDER2, RAIL, {"rule": "before", "first": first, "then": then}])
        a, b = moves(p, LEFT)[0], moves(p, RIGHT)[0]
        need((a < b) == (first == "slider-1") and rule(p, rule="before")[0] == "applied", (first, a, b, rule(p, rule="before")))


@case
def pictures_warning_view():
    """What a rule says beside the text: a warning before the note, the owner's own pictures, the side the reader looks from."""
    work = o.work_of("pictures", *slide())
    os.makedirs(os.path.join(work, "pictures", "rail"), exist_ok=True)
    for name in ("One.jpg", "rail/two.png"):
        with open(os.path.join(work, "pictures", *name.split("/")), "wb") as f:
            f.write(b"\xff\xd8\xff" if name.endswith("jpg") else b"\x89PNG\r\n\x1a\n")          # the planner looks at the first bytes only
    with open(os.path.join(work, "pictures", "phone.jpg"), "wb") as f:
        f.write(b"\0\0\0\x18ftypheic")
    say = {"note": "Slowly.", "warning": "Mind the edge.", "pictures": [{"file": "pictures/One.jpg", "text": " The end of the rail. "}, {"file": "pictures\\rail\\two.png"}], "view": [0, -2, 0]}
    glue = dict(say, rule="action", title="Glue it", text="Glue it.", after="M3_12mm-1")
    screws = dict(say, rule="step", units=["M3_12mm-1", "M3_12mm-2"])
    plain = planned("pictures", rules=[SLIDER, SLIDER2, RAIL, {"rule": "action", "title": "Glue it", "text": "Glue it.", "after": "M3_12mm-1"}])
    p = planned("pictures", rules=[SLIDER, SLIDER2, RAIL, glue, screws])
    need(all(r["state"] == "applied" for r in p.report["rules"]), p.report["rules"])
    for s in (p.steps[p.titles().index("Glue it")], p.steps[p.at("M3_12mm-1")]):
        need(s.get("pictures") == [{"file": "pictures/One.jpg", "text": "The end of the rail."}, {"file": "pictures/rail/two.png", "text": ""}], s.get("pictures"))
        need([(n["kind"], n["text"]) for n in s["notes"]][:2] == [("warning", "Mind the edge."), ("info", "Slowly.")], s["notes"])
        need([round(x, 3) + 0 for x in s["camera"]["dir"]] == [0, -1, 0], s["camera"])
    q = planned("pictures", rules=[SLIDER, SLIDER2, RAIL, dict(glue, look_at="base-1"), dict(screws, look_at=["M3_12mm-1", "base-1"])])
    need([q.steps[k]["camera"]["fit"] for k in (q.titles().index("Glue it"), q.at("M3_12mm-1"))] == [["base-1"], ["M3_12mm-1", "base-1"]], [s["camera"] for s in q.steps])
    need([dict(s, camera=dict(s["camera"], fit=None)) for s in q.steps] == [dict(s, camera=dict(s["camera"], fit=None)) for s in p.steps], "look_at changed something else")
    need(p.titles() == plain.titles() and sum("pictures" in s for s in p.steps) == 2 and not any("pictures" in s for s in plain.steps), "pictures in other steps")
    need([s["camera"]["dir"] for s in p.steps if "pictures" not in s] == [s["camera"]["dir"] for t, s in zip(p.steps, plain.steps) if "pictures" not in t], "the views of the other steps changed")
    one = {"rule": "step", "part": "base-1"}
    for more, word in (({"pictures": [{"file": "pictures/one.jpg"}]}, "no picture"), ({"pictures": [{"file": "pictures/three.jpg"}]}, "no picture"), ({"pictures": [{"file": "pictures/phone.jpg"}]}, "whatever its name"),
                       ({"pictures": [{"file": "pictures/../model/parts.json"}]}, "in the folder"), ({"pictures": [{"file": "C:/pictures/One.jpg"}]}, "in the folder"),
                       ({"pictures": [{"file": "pictures/rail"}]}, "in the folder"), ({"pictures": "pictures/One.jpg"}, "is a list"), ({"pictures": []}, "is a list"),
                       ({"view": [0, 0, 0]}, "direction"), ({"view": "top"}, "direction"), ({"view": [1, True, 0]}, "direction"),
                       ({"look_at": "base-1", "note": "x"}, "goes with"), ({"look_at": [], "view": [0, 0, 1]}, "goes with"), ({"look_at": ["wheel"], "view": [0, 0, 1]}, "no such part")):
        for r in (dict(one, **more), dict(more, rule="action", title="Look", text="Look.", after="base-1")):
            work = o.work_of("pictures", rules=[r])
            rules = ps.Rules(ps.load_parts(work))
            rules.load(os.path.join(work, "review"))
            need(word in (rules.items[0]["error"] or ""), (r, rules.items[0]["error"]))


@case
def links():
    """Web pages a rule names go to the step, in the order given; what is no web address is refused."""
    say = {"links": [{"url": " https://example.com/driver?a=1 ", "text": " Set up the driver "}, {"url": "http://example.com"}]}
    glue = {"rule": "action", "title": "Glue it", "text": "Glue it.", "after": "M3_12mm-1"}
    plain = planned("links", *slide(), rules=[SLIDER, SLIDER2, RAIL, glue])
    p = planned("links", rules=[SLIDER, SLIDER2, RAIL, dict(say, **glue), dict(say, rule="step", units=["M3_12mm-1", "M3_12mm-2"]), {"rule": "step", "part": "M3_12mm-1", "links": say["links"][1:]}])
    need(all(r["state"] == "applied" for r in p.report["rules"]), p.report["rules"])
    want = [{"url": "https://example.com/driver?a=1", "text": "Set up the driver"}, {"url": "http://example.com", "text": ""}]
    need([s.get("links") for s in (p.steps[p.titles().index("Glue it")], p.steps[p.at("M3_12mm-1")])] == [want, want], [s.get("links") for s in p.steps])
    need([{k: v for k, v in s.items() if k != "links"} for s in p.steps] == plain.steps and sum("links" in s for s in p.steps) == 2, "a link changed something else")
    for bad, word in (([{"url": "javascript:alert(1)", "text": "x"}], "whole web address"), ([{"url": "example.com/driver"}], "whole web address"), ([{"url": "https://example.com/a b"}], "whole web address"),
                      ([{"url": "https://"}], "whole web address"), ("https://example.com", "is a list"), ([], "is a list"), (["https://example.com"], "is a list"),
                      ([{"text": "x"}], "is a list"), ([{"url": "https://example.com", "text": 1}], "is a list"), ([{"url": "https://example.com", "title": "x"}], "is a list")):
        for r in ({"rule": "step", "part": "base-1", "links": bad}, {"rule": "action", "title": "Look", "text": "Look.", "after": "base-1", "links": bad}):
            work = o.work_of("links", rules=[r])
            rules = ps.Rules(ps.load_parts(work))
            rules.load(os.path.join(work, "review"))
            need(word in (rules.items[0]["error"] or ""), (r, rules.items[0]["error"]))


@case
def turned_and_enlarged():
    """What a rule says about turning the assembly over and about the close-up goes to the step as it is, false too; parts may be named."""
    glue = {"rule": "action", "title": "Glue it", "text": "Glue it.", "after": "M3_12mm-1"}
    screws = {"rule": "step", "units": ["M3_12mm-1", "M3_12mm-2"]}
    plain = planned("turned", *slide(), rules=[SLIDER, SLIDER2, RAIL, glue])
    at = lambda p: (p.steps[p.titles().index("Glue it")], p.steps[p.at("M3_12mm-1")])
    for a, b, want in (({"turn": " Lay it on its side. ", "closeup": False}, {"turn": False, "closeup": True}, [{"turn": "Lay it on its side.", "closeup": False}, {"turn": False, "closeup": True}]),
                       ({"turn": False}, {"closeup": {"units": ["M3_12mm-2", "base-1", "M3_12mm-2"]}}, [{"turn": False}, {"closeup": {"units": ["M3_12mm-2", "base-1"]}}])):
        p = planned("turned", rules=[SLIDER, SLIDER2, RAIL, dict(glue, **a), dict(screws, **b)])
        need(all(r["state"] == "applied" for r in p.report["rules"]), p.report["rules"])
        need([{k: s[k] for k in ("turn", "closeup") if k in s} for s in at(p)] == want, [{k: s.get(k) for k in ("turn", "closeup")} for s in at(p)])
        need([{k: v for k, v in s.items() if k not in ("turn", "closeup")} for s in p.steps] == plain.steps and sum("turn" in s or "closeup" in s for s in p.steps) == 2, "it changed something else")
    for bad, word in (({"turn": True}, "one sentence"), ({"turn": "  "}, "one sentence"), ({"turn": 3}, "one sentence"), ({"closeup": "yes"}, "true, false, or"), ({"closeup": {"units": []}}, "true, false, or"),
                      ({"closeup": {"units": ["base-1"], "times": 4}}, "true, false, or"), ({"closeup": ["base-1"]}, "true, false, or"), ({"closeup": {"units": ["wheel"]}}, "no such part")):
        for r in (dict(bad, rule="step", part="base-1"), dict(bad, rule="action", title="Look", text="Look.", after="base-1")):
            error = read("turned", None, [r])[0]
            need(word in (error or ""), (r, error))


@case
def name_and_logo_stay():
    """The name of the manual, its logo and its look are the owner's: planning again keeps them, and they change nothing else."""
    p = planned("named", *slide(), rules=[SLIDER, SLIDER2, RAIL])
    path = os.path.join(o.SCRATCH, "named", "steps.json")
    said = {"title": "Slide", "logo": {"file": "pictures/logo.svg", "text": "The firm"}, "look": {"theme": "dark"}}
    o.jsave(path, dict(p.doc, **said))
    q = planned("named", rules=[SLIDER, SLIDER2, RAIL, {"rule": "step", "part": "base-1", "note": "Heavy."}])
    need({k: q.doc.get(k) for k in said} == said and q.steps[q.at("base-1")]["notes"], q.doc.keys())
    q = planned("named", rules=[SLIDER, SLIDER2, RAIL])
    need(q.doc == dict(p.doc, **said) and not any(k in p.doc for k in said), "something else changed")


@case
def new_words_on_a_step_that_stays():
    """An approved step keeps what it says. What a new or changed rule wanted to say there is reported, a warning above all."""
    say = {"rule": "action", "title": "Glue it", "text": "Glue it.", "after": "M3_12mm-1", "why": "it is loose"}
    p = planned("stays", *slide(), rules=[SLIDER, SLIDER2, RAIL, say])
    work = os.path.join(o.SCRATCH, "stays")
    os.makedirs(os.path.join(work, "pictures"), exist_ok=True)
    with open(os.path.join(work, "pictures", "a.jpg"), "wb") as f:
        f.write(b"\xff\xd8\xff")
    doc = p.doc
    for s in doc["steps"]:
        if s["title"] == "Glue it" or "M3_12mm-1" in p.units(s):
            s["status"] = "approved"
    o.jsave(os.path.join(work, "steps.json"), doc)
    more = {"warning": "Mind the edge.", "note": "Slowly.", "view": [0, 0, 1], "pictures": [{"file": "pictures/a.jpg", "text": "A"}], "links": [{"url": "https://example.com/a", "text": "A"}]}
    p = planned("stays", rules=[SLIDER, SLIDER2, RAIL, dict(say, **more), dict(more, rule="step", units=["M3_12mm-1", "M3_12mm-2"]), {"rule": "step", "part": "base-1", "warning": "Heavy."}])
    lines = [x for x in p.out.splitlines() if "RULE NOT SHOWN" in x]
    need(len(lines) == 2 and all(w in x for x in lines for w in ("is approved", "warning \"Mind the edge.\"", "note \"Slowly.\"", "pictures \"pictures/a.jpg\"", "links \"https://example.com/a\"", "view")), lines)
    need(any(n["text"] == "Heavy." for n in p.steps[p.at("base-1")]["notes"]), "the warning of a step that is not approved")
    p = planned("stays", rules=[SLIDER, SLIDER2, RAIL, dict(say, **more), dict(more, rule="step", units=["M3_12mm-1", "M3_12mm-2"]), {"rule": "step", "part": "base-1", "warning": "Heavy."}])
    need("RULE NOT SHOWN" not in p.out, "it is said again on every plan")


@case
def new_words_by_the_link():
    """Every step a rule speaks to is found: the mount of a module, each copy of a part, an action by its rule and not by its words."""
    grease = [{"rule": "action", "title": "Grease it", "text": "Thinly.", "after": "cap-%d" % k} for k in (1, 2)]
    base = [SLIDER, SLIDER2, RAIL] + grease
    p = planned("link", *slide(), rules=base)
    work = os.path.join(o.SCRATCH, "link")

    def approve(ok):
        doc = o.jload(os.path.join(work, "steps.json"))
        for s in doc["steps"]:
            if ok(s):
                s["status"] = "approved"
        o.jsave(os.path.join(work, "steps.json"), doc)

    def told(rules):
        q = planned("link", rules=rules)
        return q, [x for x in q.out.splitlines() if "RULE NOT SHOWN" in x]
    approve(lambda s: True)
    whole = sorted(LEFT | RIGHT | {"rail-1"})
    need(any(set(p.units(s)) == set(whole) for s in p.steps), "no step mounts the rail")
    new = [{"rule": "step", "units": whole, "warning": "NEW1"}, {"rule": "step", "part": "slider", "warning": "NEW2"}]
    q, lines = told(base + new)
    need(sum("NEW1" in x for x in lines) == 1 and any("NEW2" in x for x in lines) and "NEW" not in o.json.dumps(q.doc), lines)
    need(told(base + new)[1] == [], "it is said again")
    q, lines = told(base[:4] + [dict(grease[1], title="Grease it well", warning="NEW3")] + new)      # another title, and no "why"
    need(len(lines) == 1 and "NEW3" in lines[0] and "title" in lines[0], lines)
    # two actions with the same words: only the one that does not show it is reported
    p = planned("link", *slide(), rules=base)
    at = [i for i, s in enumerate(p.steps) if s["title"].startswith("Grease it")]
    approve(lambda s: s["id"] == p.steps[at[0]]["id"])
    q, lines = told(base[:4] + [dict(grease[1], warning="NEW4")])
    need(lines == [] and any(n["text"] == "NEW4" for n in q.steps[at[1]]["notes"]), lines)
    q, lines = told([SLIDER, SLIDER2, RAIL, dict(grease[0], warning="NEW5"), dict(grease[1], warning="NEW4")])
    need(len(lines) == 1 and "NEW5" in lines[0] and "title" not in lines[0].split("so what")[0].split("its own")[-1], lines)
    # a picture that comes later than its rule; a note that becomes a warning
    late = {"rule": "step", "part": "base-1", "note": "Heavy.", "pictures": [{"file": "pictures/late.jpg", "text": ""}]}
    p = planned("link", *slide(), rules=base + [{"rule": "step", "part": "base-1", "note": "Heavy."}])
    approve(lambda s: "base-1" in p.units(s))
    q, lines = told(base + [late])
    need(rule(q, rule="step")[0] == "not applied" and not lines, lines)
    os.makedirs(os.path.join(work, "pictures"), exist_ok=True)
    with open(os.path.join(work, "pictures", "late.jpg"), "wb") as f:
        f.write(b"\xff\xd8\xff")
    q, lines = told(base + [late])
    need(len(lines) == 1 and "pictures/late.jpg" in lines[0], lines)
    q, lines = told(base + [{"rule": "step", "part": "base-1", "warning": "Heavy."}])
    need(len(lines) == 1 and "warning" in lines[0], lines)


@case
def two_rules_with_pictures():
    """Both show; none is called lost."""
    work = o.work_of("two-pictures", *slide())
    os.makedirs(os.path.join(work, "pictures"), exist_ok=True)
    for name in "ab":
        with open(os.path.join(work, "pictures", name + ".jpg"), "wb") as f:
            f.write(b"\xff\xd8\xff")
    a, b = ({"file": "pictures/%s.jpg" % n, "text": n} for n in "ab")
    p = planned("two-pictures", rules=[{"rule": "step", "part": "base-1", "pictures": [a]}, {"rule": "step", "part": "base-1", "pictures": [a, b], "note": "x"}])
    need(p.steps[p.at("base-1")]["pictures"] == [a, b] and "NOT SHOWN" not in p.out, (p.steps[p.at("base-1")].get("pictures"), p.out[-600:]))


@case
def cables():
    """A cable is drawn from the step or the action that names it, in the order of the rules; one that no step names is said."""
    way = [[0, 0, 20], [0, -20, 20], [0, -20, 60]]
    lay = [{"rule": "cable", "id": "power", "name": "Power cable", "label": "to the plug", "colour": "#c8372d", "d": 4, "points": way, "on": "base-1"},
           {"rule": "cable", "id": "power-end", "name": "Power cable", "points": [way[-1], [30, -20, 60]], "on": "base-1", "continues": "power", "new part": True, "held": True,
            "pair": "#22252b", "twist": 12, "plug at end": [5, 6, 7], "plug colour": "#ece8dc", "side at start": [0, 0, 1], "side at end": [0, 2, 0]},
           {"rule": "cable", "id": "spare", "name": "Spare cable", "points": way, "on": "base-1"}]
    p = planned("cables", *slide(), rules=lay + [{"rule": "step", "part": "base-1", "cables": ["power"]},
                                                 {"rule": "action", "title": "Lead the cable on", "text": "Lead it on.", "after": "M3_12mm-1", "cables": ["power-end"]}])
    need(p.steps[p.at("base-1")]["cables"] == ["power"] and p.steps[p.titles().index("Lead the cable on")]["cables"] == ["power-end"], [s.get("cables") for s in p.steps])
    need([c["id"] for c in p.doc["cables"]] == ["power", "power-end"] and p.doc["cables"][1]["continues"] == "power" and [(c.get("new part"), c.get("held")) for c in p.doc["cables"]] == [(None, None), (True, True)], p.doc["cables"])
    a, b = p.doc["cables"]
    need((a["d"], a["colour"], a["label"], a["on"], a["points"]) == (4, "#c8372d", "to the plug", "base-1", way) and b["d"] == 3 and "label" not in b, p.doc["cables"])
    need((b["pair"], b["twist"], b["plug at end"], b["plug colour"]) == ("#22252b", 12, [5, 6, 7], "#ece8dc") and not any(f in a for f in ("pair", "twist", "plug at start", "plug at end", "plug colour")) and "plug at start" not in b, p.doc["cables"])
    need((b["side at start"], b["side at end"]) == ([0, 0, 1], [0, 2, 0]) and not any(f in a for f in ("side at start", "side at end")), p.doc["cables"])
    need(rule(p, id="power")[0] == "applied" and rule(p, id="spare")[0] == "not applied" and "no step lays" in rule(p, id="spare")[1], rule(p, id="spare"))
    plain = planned("cables", rules=[])
    need("cables" not in plain.doc and "cover" not in plain.doc and not any("cables" in s for s in plain.steps), "nothing was asked for")
    need([s["id"] for s in plain.steps] == [s["id"] for s in p.steps if s["parts"]], "a cable must not change the order")


@case
def cables_wrong():
    good = {"rule": "cable", "id": "c", "name": "Cable", "points": [[0, 0, 0], [0, 0, 30]], "on": "base-1"}
    bad = [(dict(good, id="No Good"), "an \"id\""), (dict(good, name=" "), "a \"name\""), (dict(good, on="nothing-1"), "\"on\" is"), (dict(good, points=[[0, 0, 0]]), "\"points\""),
           (dict(good, points=[[0, 0, 0], [0, 0, 0]]), "same place"), (dict(good, d=0), "thickness"), (dict(good, colour="red"), "\"colour\""),
           (dict(good, **{"label at": 2}), "\"label at\""), (dict(good, wire=1), "no field"), (dict(good, **{"new part": "yes"}), "\"new part\""), (dict(good, held=1), "\"held\""), (dict(good, continues="nobody"), "no other cable"), (dict(good, continues="c"), "no other cable"),
           (dict(good, pair="black"), "\"pair\""), (dict(good, twist=12), "\"twist\""), (dict(good, pair="#22252b", twist=1), "\"twist\""), (dict(good, **{"plug at end": [5, 6]}), "\"plug at end\""),
           (dict(good, **{"plug at start": [5, 0, 7]}), "\"plug at start\""), (dict(good, **{"plug colour": "#ece8dc"}), "\"plug colour\" is the colour"), (dict(good, **{"plug at end": [5, 6, 7], "plug colour": "white"}), "\"plug colour\" is written"),
           (dict(good, pair="#22252b", **{"side at start": [0, 1]}), "\"side at start\" is a direction"), (dict(good, pair="#22252b", **{"side at end": [0, 0, 0]}), "\"side at end\" is a direction"),
           (dict(good, **{"side at start": [0, 1, 0]}), "the cable has neither"), (dict(good, **{"plug at start": [5, 6, 7], "side at end": [0, 1, 0]}), "the cable has neither"),
           (dict(good, pair="#22252b", **{"side at end": [0, 0.1, 5]}), "runs along the cable")]
    step = {"rule": "step", "part": "base-1", "cables": ["c"]}
    errors = read("cables-wrong", slide(), [good, step])
    need(errors == [None, None], errors)
    for r, word in bad:
        a, b = read("cables-wrong", None, [r, step])
        need(word in (a or "") and "\"cables\" names 'c'" in (b or ""), (r, a, b))
    need("already" in (read("cables-wrong", None, [good, good])[1] or ""), "one id twice")


@case
def fields_nobody_knows():
    """A misspelt field is named, with the nearest one there is, and the rest of its rule is followed. A remark is no mistake."""
    need(set(ps.RULE_FIELDS) == set(ps.RULE_KINDS), "a kind of rule without its fields: %s" % (set(ps.RULE_FIELDS) ^ set(ps.RULE_KINDS)))
    step, act = {"rule": "step", "part": "base-1", "text": "Lay it down."}, {"rule": "action", "title": "Check it", "text": "Look at it.", "after": "M3_12mm-1", "why": "x"}
    plain = planned("fields-plain", *slide(), rules=[step, act, {"rule": "last", "part": "cap-2"}])
    p = planned("fields-odd", *slide(), rules=[dict(step, warnings="Its edge is sharp."), dict(act, _by="me", **{"//": "later", "Look at": "base-1", "by": ""}),
                                               {"rule": "last", "part": "cap-2", "colour": "red"}])
    need(p.doc == plain.doc, "a field that is not read changes the plan")
    need("RULE FIELD NOT KNOWN (rules.json #1): \"warnings\" is no field of a step rule (did you mean \"warning\"?), so it was not followed" in p.out, p.out[-2500:])
    need("RULE FIELD NOT KNOWN (rules.json #2): \"Look at\" is no field of an action rule (did you mean \"look_at\"?)" in p.out and p.out.count("RULE FIELD NOT KNOWN") == 3, p.out[-2500:])
    need([(r["state"], r["note"]) for r in p.report["rules"]][::2] == [("applied", "\"warnings\" is no field of a step rule (did you mean \"warning\"?)"), ("applied", "\"colour\" is no field of a last rule")], p.report["rules"])
    need("RULE FIELD" not in plain.out and not any(r["note"] for r in plain.report["rules"]), plain.out[-2500:])
    need(ps.odd_fields({"rule": "accept", "Why": "It is glued in."}, ("rule",), "an accept rule") == ["\"Why\" is no field of an accept rule (did you mean \"why\"?)"], "the reason of an accept rule stands in the manual")
    # what a rule holds: there the rule is refused, as it always was, and now it says why
    cable = {"rule": "cable", "id": "c", "name": "Cable", "on": "base-1", "points": [[0, 0, 0], [9, 0, 0]]}
    for r, word in ((dict(cable, color="#ffffff"), "\"color\" is no field of a cable rule (did you mean \"colour\"?)"), (dict(step, links=[{"url": "https://example.com", "txt": "x"}]), "\"txt\" is no field of a link (did you mean \"text\"?)"),
                    (dict(step, pictures=[{"files": "pictures/a.jpg"}]), "\"files\" is no field of a picture (did you mean \"file\"?)"), (dict(step, closeup={"unit": ["base-1"]}), "\"unit\" is no field of \"closeup\" (did you mean \"units\"?)"),
                    ({"rule": "step", "units": ["slider-1", "cap-1"], "from": [0, 0, 1], "held off": {"units": ["cap-1"], "with": [0, 0, 5]}}, "\"with\" is no field of \"held off\"")):
        got = read("fields-odd", None, [r])
        need((got[0] or "").startswith(word), (r, got))
    fine = [dict(cable, _note="x"), dict(step, links=[{"url": "https://example.com", "why": "x"}], closeup={"units": ["base-1"], "//": "x"})]
    need(read("fields-odd", None, fine) == [None, None], read("fields-odd", None, fine))
    # every rule of the guide and of the example is made of fields that are read
    words, at, seen = json.JSONDecoder(), 0, set()
    guide = o.helpers.guide("review-and-rules.md")
    with open(os.path.join(o.PROJECT, "examples", "turntable_rules.json"), encoding="utf-8") as f:
        rules = json.load(f)["rules"]
    while (at := guide.find("{ \"rule\":", at + 1)) >= 0:
        try:
            rules.append(words.raw_decode(guide, at)[0])
        except ValueError:                                      # shortened there: "units": [...]
            pass
    for r in rules:
        seen.add(r["rule"])
        need(r["rule"] == "<kind>" or not ps.odd_fields(r, ("rule", "by") + ps.RULE_FIELDS[r["rule"]], "it"), r)
    need(len(seen) > 20, "the rules of the guide were not found: %s" % seen)


@case
def cover_page():
    links = [{"url": "https://example.org/parts", "text": "Parts list"}]
    p = planned("cover", *slide(), rules=[{"rule": "cover", "links": links, "tips": ["Red cables carry power."]}, {"rule": "cover", "links": links + [{"url": "https://example.org/files", "text": "Print files"}]}])
    need(p.doc["cover"] == {"links": links + [{"url": "https://example.org/files", "text": "Print files"}], "tips": ["Red cables carry power."]}, p.doc.get("cover"))
    for r, word in (({"rule": "cover"}, "needs"), ({"rule": "cover", "tips": "one"}, "list of sentences"), ({"rule": "cover", "links": [{"url": "nothing", "text": "x"}]}, "link"),
                    ({"rule": "cover", "view": "front"}, "direction"), ({"rule": "cover", "links": links, "view": [0, 0, 0]}, "direction"), ({"rule": "cover", "view": [1, 0]}, "direction"),
                    ({"rule": "cover", "note": ""}, "notice"), ({"rule": "cover", "note": ["a list"]}, "notice"), ({"rule": "cover", "links": links, "note": "  "}, "notice")):
        error = read("cover", None, [r])[0]
        need(word in (error or ""), (r, error))
    # "view": the side the finished machine is seen from on that page. Alone it is a rule too; of several, the last one said counts.
    p = planned("cover", *slide(), rules=[{"rule": "cover", "view": [-1, 0, 0.5]}])
    need(p.doc["cover"] == {"view": [-1.0, 0.0, 0.5]} and all(r["state"] == "applied" for r in p.report["rules"]), (p.doc.get("cover"), p.report["rules"]))
    p = planned("cover", *slide(), rules=[{"rule": "cover", "links": links, "view": [1, 2, 3]}, {"rule": "cover", "tips": ["Red cables carry power."]}, {"rule": "cover", "view": [0, -1, 0]}])
    need(p.doc["cover"] == {"links": links, "tips": ["Red cables carry power."], "view": [0.0, -1.0, 0.0]}, p.doc.get("cover"))
    need("view" not in planned("cover", *slide(), rules=[{"rule": "cover", "links": links}]).doc["cover"], "no view said, none written")
    # "note": the notice at the top of that page. Alone it is a rule too; of several, the last one said counts; none said, none written.
    p = planned("cover", *slide(), rules=[{"rule": "cover", "note": " A first version. "}])
    need(p.doc["cover"] == {"note": "A first version."} and all(r["state"] == "applied" for r in p.report["rules"]), (p.doc.get("cover"), p.report["rules"]))
    p = planned("cover", *slide(), rules=[{"rule": "cover", "links": links, "note": "Old."}, {"rule": "cover", "note": "New."}])
    need(p.doc["cover"] == {"links": links, "note": "New."}, p.doc.get("cover"))
    need("note" not in planned("cover", *slide(), rules=[{"rule": "cover", "links": links}]).doc["cover"], "no note said, none written")


@case
def side_by_side():
    """Two finished sliders in one row: apart, on one level, turned alike, although one stands the other way round in the model."""
    parts, meshes = slide()
    turned = np.array([[-1.0, 0, 0, 130], [0, -1, 0, 40], [0, 0, 1, 0], [0, 0, 0, 1]])           # half a turn about the middle of the right slider
    for u in parts["units"]:
        if u["id"] in RIGHT:
            m = np.array(u["matrix"], dtype=float)
            u["matrix"] = (turned @ m.reshape(4, 4)).reshape(m.shape).tolist()
    row = {"rule": "action", "title": "Check both", "text": "Look at them.", "when": "first", "show": ["left slider", "right slider"], "view": [0, -1, 0.4], "arrange": "row"}
    left, right = dict(SLIDER, when="first"), dict(SLIDER2, when="first")
    p = planned("row", parts, meshes, rules=[left, right, RAIL, row])
    s = p.steps[p.titles().index("Check both")]
    need(rule(p, rule="action")[0] == "applied" and len(s.get("places") or {}) == 2 and list(s["places"]) == s["show"], (rule(p, rule="action"), s))
    a, b = (s["places"][c] for c in s["show"])
    need(b["box"][0][0] > a["box"][1][0] + 1 and abs(a["box"][0][2] - b["box"][0][2]) < 0.05, "side by side on one level: %s %s" % (a["box"], b["box"]))
    turn = np.array(a["matrix"]).reshape(4, 4)[:3, :3].T @ np.array(b["matrix"]).reshape(4, 4)[:3, :3]
    need(np.allclose(turn, turned[:3, :3], atol=1e-6), "the one that stands the other way round is turned back: %s" % turn)
    need("_arrange" not in str(p.doc), "a private field in the steps file")
    for wrong in (dict(row, arrange="circle"), {k: v for k, v in row.items() if k != "view"}, {k: v for k, v in row.items() if k != "show"}):
        error = read("row", None, [left, right, wrong])[2]
        need("arrange" in (error or ""), (wrong, error))


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(o.main("modules", "Tests of modules, actions and single steps in the rules."))
