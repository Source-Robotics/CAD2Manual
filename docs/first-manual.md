# First manual

From a CAD file to a first plan. [Install](../README.md#install) the tool first. All commands are typed in PowerShell, in the folder
of the repository.

## What to give

One of these, the best first:

1. **The SolidWorks assembly** (`.SLDASM`), with its parts where SolidWorks finds them. The mates, the folders of the
   feature tree and the fixed part come along, and the planner makes better steps with them. Needs Windows and
   SolidWorks. Save your work and close SolidWorks before you start: the tool starts its own, opens the assembly read-only,
   never saves into the CAD folder, and exits. While another SolidWorks is open it refuses to run.
2. **One STEP file of the whole assembly** (`.step`, `.stp`), from any CAD program. Export it as AP214 or AP242, with the
   original part names, the colours and the sub-assemblies. A STEP file has no mates and does not say what stands on the
   table nor which way is up, so say both (`--base`, `--up`).
3. **A sub-assembly of a manual you made before**, for example the gearbox of a machine.

Hide or suppress in the CAD what does not belong in the manual. Such parts are left out, and the command names them.

## The command

One line for each of the three. The first word is the name of the new folder in `work\`:

```powershell
.venv\Scripts\python tools\new_manual.py my-gearbox "D:\CAD\gearbox.SLDASM"
.venv\Scripts\python tools\new_manual.py my-machine "D:\CAD\machine.step" --base "base_plate" --up 0,0,1
.venv\Scripts\python tools\new_manual.py my-head --from work\turntable --sub "Turntable head-1"
```

It runs three stages, reading the CAD, building the model and planning the steps, each as its own process. What they
print goes to `work\<name>\logs\`. An existing folder is never overwritten.

How long it takes depends on the number of parts and on how closely they sit together. On a desktop PC with 16 threads the
turntable (44 parts) takes about 10 seconds. Planning took a bit over a minute for an assembly of about 70 parts and
10 minutes for one of about 300. A second plan of the same model is much faster, because what was measured is kept in `plan_cache.json`.

## Try it on the example

`examples\make_example.py` draws a belt-driven turntable and writes it as one STEP file, so you need no CAD program:

```powershell
.venv\Scripts\python examples\make_example.py
.venv\Scripts\python tools\new_manual.py turntable examples\turntable.step
```

It prints what it found, what looks wrong, and how to open the manual:

```text
reading the CAD ... 3 s
building the model ... 3 s
planning the steps ... 4 s

WHAT WAS FOUND in turntable.step
  44 parts to put together, 21 different
  23 screws: 4 x M3×5, 4 x M3×8, 4 x M3×8 countersunk, 4 x M4×10, 4 x M4×12, 2 x M3×6 set, 1 x M3×4 set
  4 washers: 4 x M4 washer
  among the other parts: 1 motor, 2 bearings, 1 board, 1 belt, 2 pulleys
  3 sub-assemblies: Motor unit-1 (8 parts), Turntable head-1 (6 parts), Table-1 (6 parts)
  taken as one piece: NEMA17 stepper motor (3 inside), Controller board (12 inside)
  built on: nothing was said and the CAD holds no part fixed, so the planner starts with the largest one (--base says another)
  up is Z (if the pictures stand on their head: --up x,y,z)
  the plan: 25 steps in 7 chapters: Turntable, Build the motor unit on the bench, Mount the motor unit, Build the turntable head on the bench, Mount the turntable head, Build the table on the bench, Mount the table

Nothing looks wrong.

The planner has 6 questions for you: the button Questions in the review page.

OPEN IT
  node player\serve.mjs --data work\turntable --port 8130
  then in the browser: http://127.0.0.1:8130/?steps=data/steps.json&review=1
```

## What to check first

Before you look at single steps, check four things in what was printed. If one is wrong, say it with `--go-on`: the model is
built and the steps are planned again, and what you said before still holds.

| Wrong | Say | Example |
|---|---|---|
| The pictures stand on their head or lie on their side | `--up x,y,z`: the CAD axis that points up | `--go-on --up 0,0,1` |
| It starts with the wrong part | `--base`: the part everything is built on. Without it, it is the part the CAD holds fixed, else the largest one | `--go-on --base "Base plate"` |
| A thing you buy ready-made is taken apart | `--one`: this assembly is mounted in one piece. Circuit boards, motors and bearings are usually recognised | `--go-on --one "Motor unit"` |
| An assembly you put together is mounted in one piece | `--apart`: its parts are put together in the manual | `--go-on --apart "NEMA17 stepper motor"` |

For example:

```powershell
.venv\Scripts\python tools\new_manual.py turntable --go-on --base "Base plate" --up 0,0,1
```

`--base none` and `--up none` take back what was said; `--one` and `--apart` take back each other. What is inside an assembly of one
piece cannot be taken apart; take that one apart first. When an assembly becomes one piece, its chapter goes, and with it what you
changed or approved there. An approved step without parts stays, and its chapter with it: remove it in the review page. The command
names what was lost that way; the steps file from before is in `work\turntable\history\`.

Other options:

- `--bodies` (STEP only): the whole assembly came as one part with many bodies; make a part of each body.
- `--until extract` or `--until model` stops after that stage. `--go-on` continues.
- `--anyway` plans a file that holds only loose surfaces, no solid bodies. The planner cannot measure those, so without it the
  command stops before planning.
- `--into <folder>` puts the work folder somewhere else than `work\`.
- `--update` and `--back`: [when the CAD changes](review-and-rules.md#when-the-cad-changes).

## When something goes wrong

- **A stage failed.** The message names the stage and the reason. Put it right and give the command again with
  `--go-on`; it continues there.
- **"The names in this file say nothing".** The parts are called `SOLID-1`, `Body2` or nothing. The steps would read the same
  way. Export the file again with the original names, from the assembly itself.
- **"Loose surfaces, not solid bodies".** Export solids.
- **Parts are missing.** They are hidden or suppressed in the CAD, or have no geometry in the export. The command lists
  them.

## Open it

```powershell
node player\serve.mjs --data work\turntable
```

It prints two addresses. `read` is the manual as a reader sees it, `review` is the page to work on it. The port is 8130;
`--port` takes another one, so you can have several manuals open. With `--read-only` nobody can save. Ctrl+C stops the server.

In the page: arrow keys go forward and back, the space bar plays the step again, `M` opens the contents, `/` searches the steps, `S` opens the settings
(a dark page, colours, speed and more), `F` is full screen, `0` puts the view back. Drag to turn, scroll to zoom.

The server answers only to this computer. To read the manual on a tablet in your network, name the address of the
computer:

```powershell
node player\serve.mjs --data work\turntable --host 0.0.0.0 --allow 192.168.1.20
```

Others can then read everything in the folder, the CAD export too, and cannot change anything (`--write` lets them). There is
no password: do this at home, not in a public network.

## Names from print files

CAD files are often called `Part7` while the file people print has a good name. This compares the shapes of every STL and
STEP file in a folder with the parts of the model and says which are the same:

```powershell
.venv\Scripts\python tools\match_names.py work\turntable "D:\CAD\turntable\STL"
.venv\Scripts\python tools\match_names.py work\turntable "D:\CAD\turntable\STL" --write
.venv\Scripts\python tools\plan_steps.py work\turntable
```

It lists sure matches, near misses (another revision?), files it cannot decide on, mirror images and files without a part.
With `--write` every sure match becomes a `name` rule in `review\rules.json`; the third command plans again, and the names
stand in the steps. The files have to be in millimetres.

## The stages one by one

`new_manual.py` only calls these. Each also runs alone, and the text at the top of each file describes it:

```powershell
.venv\Scripts\python tools\sw_extract.py assembly.SLDASM work\my-gearbox\extract --step
.venv\Scripts\python tools\step_extract.py assembly.step work\my-machine\extract
.venv\Scripts\python tools\sub_extract.py work\turntable "Turntable head-1" work\my-head\extract
.venv\Scripts\python tools\build_model.py work\my-machine
.venv\Scripts\python tools\plan_steps.py work\my-machine
```

Next: [Review and rules](review-and-rules.md).
