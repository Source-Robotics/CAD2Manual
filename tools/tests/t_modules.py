r"""Tests of modules that hold other modules, and of the other words a rule can say about a step ("from", "show": false,
several actions after one part, "before" inside a module). On a small model made from code: a rail with two sliders on a base.

usage (from the project folder):
    python tools/tests/t_modules.py [--planner <plan_steps.py>] [--scratch <folder>] [--keep] [--jobs 4] [--list] [case-name-prefix ...]
Uses the helpers of t_other.py. Nothing but the scratch folder is written (a new one under .cache/tests, removed at the end).
exit code 0: no case failed. 1: at least one failed."""
import sys

import t_other as o
from t_other import box, drill, need, planned, screw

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


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(o.main("modules", "Tests of modules, actions and single steps in the rules."))
