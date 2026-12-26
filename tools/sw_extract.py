"""Read a SolidWorks assembly through the COM API and write what the manual builder needs.

Safety rules this script keeps:
  * it refuses to run while a SolidWorks is already open (so it can never touch the owner's session);
  * it opens the assembly read-only and silent, and never saves into the CAD folder;
  * the only application setting it changes (the STEP schema) is put back afterwards;
  * it exits the SolidWorks it started.

Outputs in <out_dir>: progress.log, deps.json, tree.json, docs.json, features.json, explode.json,
summary.json and, with --step, assembly.step.

usage: python sw_extract.py <assembly.SLDASM> <out_dir> [--step] [--visible]
Needs Windows, an installed SolidWorks (tested with 2020) and the package pywin32.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
import traceback

from collections import Counter

# swconst values, read from the installed SOLIDWORKS 2020 type library
SW_DOC_ASSEMBLY = 2
SW_OPEN_SILENT, SW_OPEN_READONLY, SW_OPEN_OVERRIDE_LIGHTWEIGHT = 1, 2, 64
SW_SAVEAS_SILENT = 1
SW_PREF_STEP_AP = 75
SW_THIS_CONFIGURATION = 1

ap = argparse.ArgumentParser()
ap.add_argument("assembly")
ap.add_argument("out_dir")
ap.add_argument("--step", action="store_true", help="also export the whole assembly as STEP AP214")
ap.add_argument("--visible", action="store_true", help="show the SolidWorks window")
args = ap.parse_args()
if os.environ.get("NO_SOLIDWORKS"):
    sys.exit("sw_extract: this would start SolidWorks, and the environment variable NO_SOLIDWORKS forbids it (the tests set it)")

OTHER_WAY = "Without it: export the assembly as STEP AP214 in the CAD program and give that file to new_manual.py"
try:
    import winreg

    import pythoncom
    from win32com.client import gencache, makepy
except ImportError:
    sys.exit("sw_extract: reading a SolidWorks assembly needs Windows, SolidWorks and the package pywin32 (pip install pywin32). " + OTHER_WAY)

OUT = os.path.abspath(args.out_dir)
os.makedirs(OUT, exist_ok=True)
LOG = open(os.path.join(OUT, "progress.log"), "a", encoding="utf-8")
T0 = time.perf_counter()
problems = Counter()


def log(msg):
    line = "%7.1fs  %s" % (time.perf_counter() - T0, msg)
    LOG.write(line + "\n")
    LOG.flush()
    print(line, flush=True)


def dump(name, data):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1, default=str)
    log("wrote %s" % name)


def safe(fn, default=None, what=None):
    """Call fn(); on any failure return default and count the problem by source line and message."""
    try:
        return fn()
    except Exception as e:  # noqa: BLE001  COM errors come in several classes
        problems["%s: %s" % (what or "line %d" % sys._getframe(1).f_lineno, str(e)[:140])] += 1
        return default


MOD = None   # the generated early-bound module for sldworks.tlb, set in the start section


def cast(obj, iface, strict=False):
    """Rebind a COM object to a named SolidWorks interface.

    SolidWorks objects do not implement GetTypeInfo, so whatever the API returns as a plain 'Object'
    arrives late-bound; this does the QueryInterface and wraps it in the generated class.
    With strict=True an object that does not support the interface gives None.
    """
    if obj is None:
        return None
    cls = getattr(MOD, iface)
    raw = getattr(obj, "_oleobj_", obj)
    try:
        raw = raw.QueryInterface(cls.CLSID, pythoncom.IID_IDispatch)
    except pythoncom.com_error:
        if strict:
            return None
    return cls(raw)


def seq(v):
    """A COM array result as a Python list ([] for None)."""
    if v is None:
        return []
    if isinstance(v, (list, tuple)):
        return list(v)
    return [v]


def type_library():
    """sldworks.tlb of the SolidWorks that is registered on this computer: it lies beside its SLDWORKS.exe."""
    def value(key):
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, key) as k:
            return winreg.QueryValueEx(k, "")[0]
    try:
        server = value(r"CLSID\%s\LocalServer32" % value(r"SldWorks.Application\CLSID"))
    except OSError:
        sys.exit("sw_extract: SolidWorks is not installed on this computer. " + OTHER_WAY)
    exe = re.match(r'\s*"?(.+?\.exe)', server, re.I)
    tlb = os.path.join(os.path.dirname(exe.group(1) if exe else server), "sldworks.tlb")
    if not os.path.isfile(tlb):
        sys.exit("sw_extract: the SolidWorks installation is incomplete, %s is missing" % tlb)
    return tlb


def sw_pids():
    out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq SLDWORKS.exe", "/FO", "CSV", "/NH"],
                         capture_output=True, text=True).stdout
    pids = []
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if len(parts) > 1 and parts[0].lower() == "sldworks.exe":
            pids.append(int(parts[1]))
    return pids


# ------------------------------------------------------------------ start
asm_path = os.path.abspath(args.assembly)
if not os.path.isfile(asm_path):
    sys.exit("sw_extract: there is no file %s" % asm_path)
if os.path.getsize(asm_path) < 1024:                    # seen: a file that is still being synchronised, or a placeholder of one
    sys.exit("sw_extract: %s holds next to nothing (%d bytes): it is no SolidWorks assembly, or it was not copied or downloaded completely" % (asm_path, os.path.getsize(asm_path)))
SW_TLB = type_library()
already = sw_pids()
if already:
    log("ABORT: SolidWorks is already running (pid %s); close it first." % already)
    sys.exit(2)

pythoncom.CoInitialize()
tlb_attr = pythoncom.LoadTypeLib(SW_TLB).GetLibAttr()
tlb_id = (str(tlb_attr[0]), tlb_attr[1], tlb_attr[3], tlb_attr[4])
try:
    MOD = gencache.GetModuleForTypelib(*tlb_id)
except ImportError:
    log("generating the Python bindings for sldworks.tlb (first run only)")
    makepy.GenerateFromTypeLibSpec(SW_TLB, bForDemand=False)
    MOD = gencache.GetModuleForTypelib(*tlb_id)

log("starting SolidWorks for %s" % asm_path)
try:
    sw = cast(pythoncom.CoCreateInstance("SldWorks.Application", None, pythoncom.CLSCTX_LOCAL_SERVER,
                                         pythoncom.IID_IDispatch), "ISldWorks")
    my_pid = sw.GetProcessID()
except Exception as e:  # noqa: BLE001
    log("FAILED to start or bind SolidWorks: %s" % e)
    log("SLDWORKS pids now: %s (none were running before this script started)" % sw_pids())
    sys.exit(3)
with open(os.path.join(OUT, "sw_pid.txt"), "w") as f:
    f.write(str(my_pid))
log("SolidWorks up: pid %s, revision %s" % (my_pid, safe(lambda: sw.RevisionNumber())))
if args.visible:
    sw.Visible = True
safe(lambda: setattr(sw, "CommandInProgress", True))

summary = {"assembly": asm_path, "sw_pid": my_pid, "sw_revision": safe(lambda: sw.RevisionNumber())}
exit_code = 0
try:
    # ------------------------------------------------------------------ references, before opening
    deps = seq(safe(lambda: sw.GetDocumentDependencies2(asm_path, True, True, False), what="deps"))
    pairs = [{"name": deps[i], "path": deps[i + 1]} for i in range(0, len(deps) - 1, 2)]
    for p in pairs:
        p["exists"] = os.path.isfile(p["path"])
    dump("deps.json", pairs)
    summary["references"] = len(pairs)
    summary["references_missing"] = sum(1 for p in pairs if not p["exists"])
    log("references: %d, missing on disk: %d" % (len(pairs), summary["references_missing"]))

    # ------------------------------------------------------------------ open
    ret = sw.OpenDoc6(asm_path, SW_DOC_ASSEMBLY,
                      SW_OPEN_SILENT | SW_OPEN_READONLY | SW_OPEN_OVERRIDE_LIGHTWEIGHT, "", 0, 0)
    model, o_err, o_warn = (ret if isinstance(ret, tuple) else (ret, None, None))
    summary["open_errors"], summary["open_warnings"] = o_err, o_warn
    log("opened: errors=%s warnings=%s" % (o_err, o_warn))
    if model is None:
        raise RuntimeError("OpenDoc6 returned nothing (errors=%s)" % o_err)
    asm = cast(model, "IAssemblyDoc")
    summary["title"] = safe(lambda: model.GetTitle())
    summary["version_history"] = seq(safe(lambda: model.VersionHistory()))[-3:]
    lw = safe(lambda: asm.GetLightWeightComponentCount(), 0)
    if lw:
        log("resolving %d lightweight components" % lw)
        safe(lambda: asm.ResolveAllLightWeightComponents(False), what="resolve")
    summary["component_count_all"] = safe(lambda: asm.GetComponentCount(False))
    summary["component_count_top"] = safe(lambda: asm.GetComponentCount(True))
    log("components: %s (top level %s)" % (summary["component_count_all"], summary["component_count_top"]))

    cfg = cast(safe(lambda: model.GetActiveConfiguration()), "IConfiguration")
    summary["active_configuration"] = safe(lambda: cfg.Name)
    summary["configurations"] = seq(safe(lambda: model.GetConfigurationNames()))

    # ------------------------------------------------------------------ component tree
    comps = []
    docs = {}          # file path (lower) -> info
    asm_docs = {}      # file path (lower) -> ModelDoc2 of every sub-assembly

    def doc_info(c, path):
        key = path.lower()
        info = docs.get(key)
        if info is None:
            info = {"path": path, "configs_used": [], "instances": 0}
            docs[key] = info
            md = cast(safe(lambda: c.GetModelDoc2()), "IModelDoc2")
            info["loaded"] = md is not None
            if md is not None:
                info["title"] = safe(lambda: md.GetTitle())
                info["type"] = safe(lambda: md.GetType())
                ext = safe(lambda: md.Extension)
                info["toolbox"] = safe(lambda: ext.ToolboxPartType)
                info["configurations"] = seq(safe(lambda: md.GetConfigurationNames()))
                info["colour"] = seq(safe(lambda: md.MaterialPropertyValues))
                props = {}
                cpm = safe(lambda: ext.CustomPropertyManager(""))
                for n in seq(safe(lambda: cpm.GetNames())):
                    r = safe(lambda n=n: cpm.Get4(n, False, "", ""))
                    props[n] = (r[-1] if isinstance(r, tuple) else r)
                info["properties"] = props
                if info["type"] == 1:
                    part = cast(md, "IPartDoc")
                    m = safe(lambda: part.GetMaterialPropertyName2("", ""))
                    info["material"] = (m[0] if isinstance(m, tuple) else m)
                    mp = safe(lambda: ext.CreateMassProperty())
                    if mp is not None:
                        info["mass_kg"] = safe(lambda: mp.Mass)
                        info["volume_m3"] = safe(lambda: mp.Volume)
                        info["area_m2"] = safe(lambda: mp.SurfaceArea)
                        info["com_m"] = seq(safe(lambda: mp.CenterOfMass))
                elif info["type"] == 2:
                    asm_docs[key] = md
        return info

    def walk(c, parent):
        name = safe(lambda: c.Name2, what="Name2")
        path = safe(lambda: c.GetPathName(), "") or ""
        rec = {
            "name": name,
            "parent": parent,
            "path": path,
            "config": safe(lambda: c.ReferencedConfiguration),
            "suppression": safe(lambda: c.GetSuppression()),
            "hidden": safe(lambda: c.IsHidden(False)),
            "visible": safe(lambda: c.Visible),
            "excludeFromBOM": safe(lambda: c.ExcludeFromBOM),
            "envelope": safe(lambda: c.IsEnvelope()),
            "pattern": safe(lambda: c.IsPatternInstance()),
            "mirrored": safe(lambda: c.IsMirrored()),
            "fixed": safe(lambda: c.IsFixed()),
            "solving": safe(lambda: c.Solving),
            "virtual": safe(lambda: c.IsVirtual),
            "compId": safe(lambda: c.GetID()),
        }
        t = safe(lambda: c.Transform2)
        rec["xform"] = seq(safe(lambda: t.ArrayData)) if t is not None else None
        rec["box"] = seq(safe(lambda: c.GetBox(False, False)))
        rec["colourOverride"] = seq(safe(lambda: c.GetMaterialPropertyValues2(SW_THIS_CONFIGURATION, None)))
        if path:
            info = doc_info(c, path)
            info["instances"] += 1
            if rec["config"] not in info["configs_used"]:
                info["configs_used"].append(rec["config"])
        kids = seq(safe(lambda: c.GetChildren()))
        rec["children"] = len(kids)
        comps.append(rec)
        if len(comps) % 100 == 0:
            log("  %d components read" % len(comps))
        for k in kids:
            walk(cast(k, "IComponent2"), name)

    root = safe(lambda: cfg.GetRootComponent3(True), what="root")
    for k in seq(safe(lambda: root.GetChildren())):
        walk(cast(k, "IComponent2"), None)
    dump("tree.json", comps)
    dump("docs.json", list(docs.values()))
    summary["components_read"] = len(comps)
    summary["unique_files"] = len(docs)
    summary["sub_assembly_files"] = len(asm_docs)

    # ------------------------------------------------------------------ feature tree order and mates
    def read_mate(sub):
        rec = {"name": safe(lambda: sub.Name), "featType": safe(lambda: sub.GetTypeName2())}
        sup = safe(lambda: sub.IsSuppressed2(SW_THIS_CONFIGURATION, None))
        rec["suppressed"] = (seq(sup)[0] if seq(sup) else safe(lambda: sub.IsSuppressed()))
        # folders and in-place mates are not IMate2: strict cast gives None for them
        mate = cast(safe(lambda: sub.GetSpecificFeature2()), "IMate2", strict=True)
        if mate is not None:
            rec["type"] = safe(lambda: mate.Type)
            rec["alignment"] = safe(lambda: mate.Alignment)
            ents = []
            for i in range(safe(lambda: mate.GetMateEntityCount(), 0) or 0):
                e = safe(lambda i=i: mate.MateEntity(i))
                if e is None:
                    continue
                rc = safe(lambda: e.ReferenceComponent)
                ents.append({
                    "component": safe(lambda: rc.Name2) if rc is not None else None,
                    "refType": safe(lambda: e.ReferenceType2),
                    "params": seq(safe(lambda: e.EntityParams)),
                })
            rec["entities"] = ents
        return rec

    def read_features(md):
        out = []
        f = cast(safe(lambda: md.FirstFeature()), "IFeature")
        while f is not None:
            t = safe(lambda: f.GetTypeName2())
            rec = {"name": safe(lambda: f.Name), "type": t}
            if t == "MateGroup":
                mates = []
                sub = cast(safe(lambda: f.GetFirstSubFeature()), "IFeature")
                while sub is not None:
                    mates.append(read_mate(sub))
                    sub = cast(safe(lambda: sub.GetNextSubFeature()), "IFeature")
                rec["mates"] = mates
            elif t == "Reference":
                c = cast(safe(lambda: f.GetSpecificFeature2()), "IComponent2")
                rec["component"] = safe(lambda: c.Name2) if c is not None else None
            elif t not in ("OriginProfileFeature", "RefPlane", "ProfileFeature", "3DProfileFeature"):
                subs = []
                sub = cast(safe(lambda: f.GetFirstSubFeature()), "IFeature")
                while sub is not None and len(subs) < 500:
                    subs.append({"name": safe(lambda: sub.Name), "type": safe(lambda: sub.GetTypeName2())})
                    sub = cast(safe(lambda: sub.GetNextSubFeature()), "IFeature")
                if subs:
                    rec["sub"] = subs
            out.append(rec)
            f = cast(safe(lambda: f.GetNextFeature()), "IFeature")
        return out

    features = {"<top>": read_features(model)}
    log("top-level features: %d" % len(features["<top>"]))
    for key, md in asm_docs.items():
        features[docs[key]["path"]] = read_features(md)
    dump("features.json", features)
    summary["mates"] = sum(len(f.get("mates", [])) for fl in features.values() for f in fl)

    # ------------------------------------------------------------------ exploded views
    explode = {}

    def read_explode(md, label):
        a = cast(md, "IAssemblyDoc")
        rec = {"views_by_config": {}, "active_steps": []}
        for cn in seq(safe(lambda: md.GetConfigurationNames())):
            rec["views_by_config"][cn] = seq(safe(lambda cn=cn: a.GetExplodedViewNames2(cn)))
        c = cast(safe(lambda: md.GetActiveConfiguration()), "IConfiguration")
        rec["active_config"] = safe(lambda: c.Name)
        for i in range(safe(lambda: c.GetNumberOfExplodeSteps(), 0) or 0):
            st = cast(safe(lambda i=i: c.GetExplodeStep(i)), "IExplodeStep")
            if st is None:
                continue
            n = safe(lambda: st.GetNumOfComponents(), 0) or 0
            rec["active_steps"].append({
                "name": safe(lambda: st.Name),
                "distance_m": safe(lambda: st.ExplodeDistance),
                "components": [safe(lambda j=j: st.GetComponentName(j)) for j in range(n)],
            })
        explode[label] = rec

    read_explode(model, "<top>")
    for key, md in asm_docs.items():
        read_explode(md, docs[key]["path"])
    dump("explode.json", explode)
    summary["exploded_views"] = sum(len(v) for r in explode.values() for v in r["views_by_config"].values())
    summary["explode_steps_active"] = sum(len(r["active_steps"]) for r in explode.values())

    # ------------------------------------------------------------------ geometry: STEP AP214
    if args.step:
        step_path = os.path.join(OUT, "assembly.step")
        old_ap = safe(lambda: sw.GetUserPreferenceIntegerValue(SW_PREF_STEP_AP))
        log("exporting STEP AP214 (the STEP schema setting was %s and is put back afterwards)" % old_ap)
        try:
            safe(lambda: sw.SetUserPreferenceIntegerValue(SW_PREF_STEP_AP, 214), what="set AP214")
            ext = model.Extension
            r = ext.SaveAs(step_path, 0, SW_SAVEAS_SILENT, None, 0, 0)
            summary["step_result"] = list(r) if isinstance(r, tuple) else r
        finally:
            if old_ap is not None:
                safe(lambda: sw.SetUserPreferenceIntegerValue(SW_PREF_STEP_AP, old_ap), what="restore AP")
        summary["step_bytes"] = os.path.getsize(step_path) if os.path.isfile(step_path) else 0
        log("STEP: %s, %s bytes" % (summary.get("step_result"), summary["step_bytes"]))
except Exception as e:  # noqa: BLE001
    exit_code = 1
    summary["fatal"] = "%s" % e
    log("FAILED: %s" % e)
    log(traceback.format_exc())
finally:
    summary["problems"] = dict(problems.most_common(80))
    summary["seconds"] = round(time.perf_counter() - T0, 1)
    dump("summary.json", summary)
    log("closing documents without saving and exiting SolidWorks")
    safe(lambda: sw.CloseAllDocuments(True))
    safe(lambda: sw.ExitApp())
    sw = None
    pythoncom.CoUninitialize()
    for _ in range(60):
        if my_pid not in sw_pids():
            break
        time.sleep(1)
    log("SolidWorks process %s still running: %s" % (my_pid, my_pid in sw_pids()))
sys.exit(exit_code)
