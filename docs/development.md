# Development

## How the code is laid out

```text
CAD file -> extract\ -> model\ -> steps.json -> page, pictures, video, PDF
```

| File | What it does |
|---|---|
| `tools\new_manual.py` | the one command: runs the three stages and says what was found |
| `tools\sw_extract.py`, `tools\step_extract.py`, `tools\sub_extract.py` | stage 1: read a SolidWorks assembly, a STEP file, or one sub-assembly of an earlier extraction. All three write the same files |
| `tools\build_model.py` | stage 2: makes `model.glb` and `parts.json` |
| `tools\plan_steps.py` | stage 3, the planner: contacts, screw stacks, free ways in, order, texts, views, questions, rules |
| `tools\update_manual.py` | a new version of the CAD for a manual that exists: which part is which, and what was said about it. `new_manual.py --update` calls it |
| `tools\cad_common.py` | what the stages share: which kind of part a name means, reading STEP files |
| `tools\patch_model.py`, `tools\match_names.py` | corrections of the model; names from print files |
| `player\src\plan.js` | what a steps file means: what is shown and what moves at every moment. Page, video, PDF and pictures all use it |
| `player\src\edit.js` | every change by hand, as pure functions. The review page and `tools\edit_steps.mjs` both use it |
| `player\src\main.js`, `quick.js`, `questions.js`, `gfx.js`, `view.js`, `model.js`, `names.js` | the page: its state, dragging and menus, the questions, drawing, the camera, loading, names |
| `player\src\look.js`, `settings.js`, `bench.js` | what a reader can set and the colours worked out from it; the panel behind the wheel and what the browser remembers; the screen that stays on |
| `player\serve.mjs` | the local server: hands out the page and the work folder, and saves |
| `tools\sw_windows.py` | a helper for developers: which windows SolidWorks has open |
| `tools\capture.mjs`, `tools\make_video.mjs`, `tools\make_pdf.mjs`, `tools\make_web.mjs`, `tools\browser.mjs`, `tools\print\` | pictures, video, PDF, the folder for a web site, and the browser they are drawn with |

The text at the top of each file is its full description. Start there; for the planner it is the only complete one.

Two principles hold everywhere:

- **The same input gives the same output**, byte for byte: the model, the steps, the pictures.
- **Nothing is lost in silence.** A rule that is not applied, an edit that cannot be kept, a part that is left out: each is
  printed with its reason, and a tool that cannot do its work writes nothing.

After a change in `player\src` the page is built again by itself the next time a tool needs it, or with
`npm --prefix player run build`.

## Tests

All tests work on the turntable or on small models that they draw themselves, so they run in a fresh clone. They need no
SolidWorks. Every run works in a folder of its own under `.cache` and removes it at the end; `--keep` leaves it there. The tests in the browser
keep the finished turntable in `.cache\turntable` for the next run.

```powershell
.venv\Scripts\python tools\tests\t_other.py
.venv\Scripts\python tools\tests\t_modules.py
.venv\Scripts\python tools\tests\t_patch.py
.venv\Scripts\python tools\tests\t_intake.py
.venv\Scripts\python tools\tests\t_update.py
npm --prefix tools test
```

| Test | What it covers | Time |
|---|---|---|
| `t_other.py` | the planner on many small models, and `match_names.py` | 1 min |
| `t_modules.py` | rules for modules, actions, cables, the first page and single steps | 1 min |
| `t_patch.py` | corrections of the model | 2 min |
| `t_intake.py` | reading STEP files, also odd and broken ones; `build_model.py`; `new_manual.py` | 2 min |
| `t_update.py` | `new_manual.py --update` and `--back` | 2 min |
| `npm --prefix tools test` | the page in a real browser, the edits, the command line, the server (`test_guide.mjs`, `test_web.mjs`, `test_settings.mjs`, `test_edit.mjs` and `test_player.mjs`). Needs the packages for [video and PDF](../README.md#video-and-pdf) | 5 min |

The times are from a desktop PC with 16 threads, the five Python tests side by side. `t_other.py`, `t_modules.py` and `t_update.py`
take `--list`, and the start of a case name to run only a part.
Exit code 0 means that nothing failed.

`helpers.py`, `example.mjs` and `hand_edits.mjs` in `tools\tests\` are used by the tests and are no tests themselves.

`t_other.py`, `t_patch.py`, `t_intake.py` and `t_update.py` also take `--data <work folder>`: they then try a manual of your own
as well, or instead of the example. They only read it.

Reading a `.SLDASM` has no test here, because it needs SolidWorks and an assembly of your own. Set the environment variable
`NO_SOLIDWORKS` to 1 where SolidWorks must never be started; `new_manual.py` and `sw_extract.py` then refuse to.

## Contributing

Bug reports and pull requests are welcome in the [repository](https://github.com/Source-Robotics/CAD2Manual). For a plan that
comes out wrong, the most useful report has the smallest assembly that shows it. Only send CAD that you may publish. A few lines in the manner of
`examples\make_example.py` that draw the case are better than a file.

Before you open a pull request:

- Run the tests of what you changed. A change to the planner needs a new case in `tools\tests\`.
- Say what the change does to a plan you know: which steps differ, and why.
- Keep the code free of names of single machines. The planner works from geometry, from the structure of the CAD and from the
  names of parts in general.
- Do not commit work folders or CAD files. `work\` is ignored by git for that reason.
