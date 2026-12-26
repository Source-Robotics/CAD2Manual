"""Take one sub-assembly out of an extraction, so that it gets a manual of its own.

Reads  <from_work>/extract/   an extraction by sw_extract.py or step_extract.py (it is only read)
Writes <out_dir>/             the same files, holding only what is inside that sub-assembly:
  tree.json       its components, named without the prefix ("Motor unit-1/bracket-2" is "bracket-2" here), in its own frame
  features.json   its own feature tree as the top level: folders, order, mates. A mate that was made one level up
                  between two parts of the sub-assembly comes along. If the CAD did not load the sub-assembly's own file,
                  its feature tree is not in the extraction: then there are no folders and no mates, and it is said
  docs.json       the files of its parts
  assembly.step   a copy of the whole STEP file; "step_root" in summary.json says which part of it counts
  summary.json, progress.log

usage: python sub_extract.py <from_work> <sub-assembly> <out_dir>
  <sub-assembly>  its id ("Motor unit-1") or its file name; without one that fits, the message lists what there is
exit code 0: done. 2: nothing was written; the message says what to do.
"""
import argparse
import json
import os
import shutil
import sys

import numpy as np

import cad_common as cc


def stop(msg):
    print("\nsub_extract: %s" % msg, file=sys.stderr, flush=True)
    sys.exit(2)


def world(x):
    """SolidWorks MathTransform.ArrayData (row-vector rotation, metres) -> 4x4 column-vector matrix, mm."""
    m = np.eye(4)
    m[:3, :3] = np.array(x[:9], dtype=float).reshape(3, 3).T
    m[:3, 3] = np.array(x[9:12], dtype=float) * 1000.0
    return m


def array_data(m, tail):
    return [float(v) for v in m[:3, :3].T.reshape(-1)] + [float(v) / 1000.0 for v in m[:3, 3]] + list(tail)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("from_work")
    ap.add_argument("sub")
    ap.add_argument("out_dir")
    args = ap.parse_args()
    src = os.path.join(args.from_work, "extract")
    data = {}
    for name in ("tree.json", "features.json", "docs.json", "summary.json"):
        try:
            with open(os.path.join(src, name), encoding="utf-8") as f:
                data[name[:-5]] = json.load(f)
        except (OSError, ValueError) as e:
            stop("%s cannot be read (%s): %s is not a work folder with an extraction" % (os.path.join(src, name), e, args.from_work))
    if not os.path.isfile(os.path.join(src, "assembly.step")):
        stop("assembly.step is missing in %s: that extraction did not finish" % src)

    tree = data["tree"]
    comps = {}
    for c in tree:
        c["base"] = c.get("file") or os.path.splitext(os.path.basename(c["path"].replace("\\", "/")))[0]
        c["asm"] = c["assembly"] if "assembly" in c else c["path"].lower().endswith(".sldasm")
        comps[c["name"]] = c
    fine = lambda c: c["asm"] and c["children"] and not c.get("one_unit", cc.IMPORTED.search(c["base"]))      # noqa: E731
    hit, why = cc.find_component(args.sub, comps, "sub-assembly", fine)
    if not hit:
        there = [n for n in comps if fine(comps[n])]
        stop("%s. %s" % (why, "This assembly has: %s" % ", ".join(there[:20]) if there else "This assembly has no sub-assemblies"))
    sub = comps[hit[0]]
    if len(hit) > 1:
        print("%d copies of %s; the first is taken: %s" % (len(hit), sub["base"], sub["name"]), flush=True)
    prefix = sub["name"] + "/"
    W = world(sub["xform"])
    inv = np.linalg.inv(W)

    rows = []
    for c in tree:
        if not c["name"].startswith(prefix):
            continue
        r = {k: v for k, v in c.items() if k not in ("base", "asm")}
        r["name"] = c["name"][len(prefix):]
        r["parent"] = None if c["parent"] == sub["name"] else c["parent"][len(prefix):]
        r["xform"] = array_data(inv @ world(c["xform"]), c["xform"][12:]) if c["xform"] else c["xform"]
        r["box"] = []                                   # was in the frame of the whole
        rows.append(r)
    if not any(world(c["xform"]) is not None for c in rows if c["xform"]):
        stop("%s holds no part with a place" % sub["name"])

    features = {}
    own = data["features"].get(sub["path"])
    if own is None:
        print("the feature tree of %s is not in the extraction (the CAD did not load its file): no folders and no mates" % sub["base"], flush=True)
        own = [{"name": r["name"], "type": "Reference", "component": r["name"]} for r in rows if r["parent"] is None]
    own = [dict(f, component=f["name"]) if f["type"] == "Reference" and not f.get("component") and f["name"] else f for f in own]

    # mates made in the assembly above between two parts of this one
    def turned(e):
        p = list(e["params"])
        if len(p) >= 6:
            p[0:3] = [float(v) / 1000.0 for v in (inv @ np.array([1000.0 * v for v in p[0:3]] + [1.0]))[:3]]
            p[3:6] = [float(v) for v in inv[:3, :3] @ np.array(p[3:6], dtype=float)]
        return dict(e, component=e["component"][len(prefix):], params=p)

    from_above, up_name = [], sub["name"].rpartition("/")[0]
    if not up_name:
        for f in data["features"].get("<top>", []):
            for m in f.get("mates", []):
                ents = m.get("entities", [])
                if len(ents) == 2 and all((e.get("component") or "").startswith(prefix) for e in ents):
                    from_above.append(dict(m, entities=[turned(e) for e in ents]))
    if from_above:
        own = own + [{"name": "Mates made in the assembly above", "type": "MateGroup", "mates": from_above}]
    features["<top>"] = own
    paths = {c["path"] for c in tree if c["name"].startswith(prefix)}
    for path, fl in data["features"].items():
        if path in paths:
            features[path] = fl

    old = data["summary"]
    summary = {k: old[k] for k in ("from", "program", "schema", "file_unit", "sw_revision", "up", "configurations", "active_configuration") if k in old}
    if old.get("step_root"):
        W = np.array(old["step_root"]["matrix"]).reshape(4, 4) @ W
    summary.update({
        "assembly": old["assembly"], "title": sub["base"], "taken_from": {"work": os.path.basename(os.path.abspath(args.from_work)), "component": sub["name"]},
        "step_root": {"component": sub["name"], "file": sub["base"], "occurrence": sub.get("step"), "matrix": [float(v) for v in W.reshape(-1)]},
        "configuration_of_the_sub_assembly": sub.get("config"),
        "components_read": len(rows), "component_count_all": len(rows), "component_count_top": sum(1 for r in rows if r["parent"] is None),
        "unique_files": len(paths), "mates": sum(len(f.get("mates", [])) for fl in features.values() for f in fl),
        "feature_tree_loaded": data["features"].get(sub["path"]) is not None,
        "findings": [], "problems": {}})
    os.makedirs(args.out_dir, exist_ok=True)

    def dump(name, doc):
        with open(os.path.join(args.out_dir, name), "w", encoding="utf-8") as f:
            json.dump(doc, f, indent=1, ensure_ascii=False)
    dump("tree.json", rows)
    dump("features.json", features)
    dump("docs.json", [d for d in data["docs"] if d["path"] in paths])
    dump("summary.json", summary)
    shutil.copyfile(os.path.join(src, "assembly.step"), os.path.join(args.out_dir, "assembly.step"))
    line = "%s from %s: %d components (%d at its top), %d mates (%d of them made in the assembly above)" % (
        sub["name"], os.path.basename(os.path.abspath(args.from_work)), len(rows), summary["component_count_top"], summary["mates"], len(from_above))
    with open(os.path.join(args.out_dir, "progress.log"), "w", encoding="utf-8") as f:
        f.write(line + "\n")
    print(line, flush=True)


if __name__ == "__main__":
    main()
