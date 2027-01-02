"""What the tests share: a scratch folder of their own for every run, and the example as a model to try things on.

Two runs side by side never see each other's files: without --scratch every run makes a new folder under
<project>/.cache/tests and removes it at the end. With --scratch <folder> that folder is used and stays, with --keep the
new one stays; its name is printed, so that the files of a failed test can be looked at."""
import atexit
import os
import shutil
import subprocess
import sys
import tempfile
import time

TESTS = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(TESTS)
PROJECT = os.path.dirname(TOOLS)


def guide(name):
    """A page of the guide as it is written."""
    with open(os.path.join(PROJECT, *(["publish", "files"] if os.path.isdir(os.path.join(PROJECT, "publish")) else []), "docs", name), encoding="utf-8") as f:
        return f.read()


def scratch_options(ap):
    ap.add_argument("--scratch", help="use this folder and leave it there (default: a new one under .cache/tests, removed at the end)")
    ap.add_argument("--keep", action="store_true", help="leave the scratch folder there at the end")


def scratch(args, name):
    """The folder of this run (made, and removed when the test ends) -> its path."""
    if args.scratch:
        path = os.path.abspath(args.scratch)
        os.makedirs(path, exist_ok=True)
        return path
    home = os.path.join(PROJECT, ".cache", "tests")
    os.makedirs(home, exist_ok=True)
    path = tempfile.mkdtemp(prefix=name + "-", dir=home)
    if args.keep:
        print("the files of this run stay in %s" % path, flush=True)
    else:
        atexit.register(remove, path)
    return path


def remove(path):
    for _ in range(5):                                   # a virus scanner may still hold a file that was just written
        shutil.rmtree(path, ignore_errors=True)
        if not os.path.exists(path):
            return
        time.sleep(0.3)
    print("could not remove %s" % path, flush=True)


os.environ["NO_SOLIDWORKS"] = "1"       # no test may start SolidWorks, whatever goes wrong in it: new_manual.py stops instead


def tool(script, *args, cwd=None):
    """Run one of the project's Python programs -> (exit code, what it printed)."""
    r = subprocess.run([sys.executable, script] + [str(a) for a in args], capture_output=True, text=True, encoding="utf-8", errors="replace",
                       env=dict(os.environ, PYTHONIOENCODING="utf-8"), cwd=cwd, timeout=1500)
    return r.returncode, r.stdout + r.stderr


def example(folder, plan=False):
    """The example of the project (a turntable, drawn by examples/make_example.py) as a work folder -> its path."""
    step = os.path.join(folder, "turntable.step")
    work = os.path.join(folder, "turntable")
    todo = [(os.path.join(PROJECT, "examples", "make_example.py"), step), (os.path.join(TOOLS, "step_extract.py"), step, os.path.join(work, "extract")),
            (os.path.join(TOOLS, "build_model.py"), work)]
    for cmd in todo + ([(os.path.join(TOOLS, "plan_steps.py"), work)] if plan else []):
        code, said = tool(*cmd)
        if code:
            raise SystemExit("the example could not be made, %s ended with %d:\n%s" % (os.path.basename(cmd[0]), code, said[-2000:]))
    return work
