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
| `player\src\about.js` | what the author wrote for the readers: the address, where to tell of a problem, the changes, where parts come from |
| `player\src\lang.js`, `languages.js`, `lang\<code>.json` | the [languages](languages.md): every text a reader sees is said through `lang.js`, and the English in the code is the key of its translation; which language a reader gets; the words of the page, the PDF and the video in a language |
| `player\src\tell.js`, `sources.js`, `news.js`, `search.js` | what a reader gets from it under a step, in the parts lists and on the cover; the search in the contents |
| `tools\translate.mjs` | the translations of a manual: what is missing, a file for the translator, and back in with a check of every number and code |
| `player\src\embed.js` | one step in a frame of another web page, and "Share" under a step |
| `player\src\offline.js`, `sw.js`, `store.js` | a manual that is kept on a device: fetching it, handing it out without internet, and where it lies. `sw.js` is a file of its own in the folder for a web site |
| `player\serve.mjs` | the local server: hands out the page and the work folder, and saves |
| `tools\sw_windows.py` | a helper for developers: which windows SolidWorks has open |
| `tools\capture.mjs`, `tools\make_video.mjs`, `tools\make_clips.mjs`, `tools\make_pdf.mjs`, `tools\make_web.mjs`, `tools\browser.mjs`, `tools\print\`, `tools\qr.mjs` | pictures, video, clips of single steps, PDF, the folder for a web site, the browser they are drawn with, and the QR codes |
| `tools\film.mjs`, `tools\subtitles.mjs` | what video and clips share: the frames of the player, drawn until two agree, and FFmpeg; the texts of the steps as subtitles |
| `tools\language.mjs` | the language that `--lang` asks for: the texts of the manual from its `lang\de.json`, those of the tools from `player\src\lang\de.json` |

The text at the top of each file is its full description. Start there; for the planner it is the only complete one.

Two principles hold everywhere:

- **The same input gives the same output**, byte for byte: the model, the steps, the pictures.
- **Nothing is lost in silence.** A rule that is not applied, an edit that cannot be kept, a part that is left out: each is
  printed with its reason, and a tool that cannot do its work writes nothing.

A new text on the page for readers goes through `say()` or `many()` of `lang.js`, as one whole sentence, and gets its line in every
`player\src\lang\<code>.json`; `test_lang.mjs` finds the ones that were forgotten. Never put one together from
pieces, because other languages have another order of words. The review page stays in English.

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
| `npm --prefix tools test` | the page in a real browser, the edits, the command line, the server, PDF and video (`test_guide.mjs`, `test_web.mjs`, `test_settings.mjs`, `test_embed.mjs`, `test_offline.mjs`, `test_edit.mjs`, `test_player.mjs`, `test_reader.mjs`, `test_lang.mjs`, `test_picture.mjs`, `test_print.mjs`, `test_video.mjs` and `test_translate.mjs`). Needs the packages for [video and PDF](../README.md#video-and-pdf) | 15 min |

The times are from a desktop PC with 16 threads, the five Python tests side by side. `t_other.py`, `t_modules.py` and `t_update.py`
take `--list`, and the start of a case name to run only a part.
Exit code 0 means that nothing failed.

`test_translate.mjs` needs no browser and takes 15 seconds. With `--data <work folder>` it also takes a copy of a manual of your own through a
spreadsheet and back.

`helpers.py`, `example.mjs`, `pseudo.mjs`, `hand_edits.mjs` and `site.mjs` in `tools\tests\` are used by the tests and are no tests themselves.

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
