# File formats

A manual is a folder with JSON files and one 3D model. Nothing is hidden in a database, so you can read, compare and
version all of it.

## The work folder

```text
work\turntable\
  intake.json         the source, what you said on the command line, how far it got
  extract\            what was read from the CAD: assembly.step, tree.json, features.json, docs.json, summary.json
  model\              model.glb and parts.json; model\as-extracted\ when the model was corrected
  steps.json          the manual
  steps.json.bak      the file before the last save of the review page
  plan_report.json    what the planner decided, checked and could not do, and what became of every rule and answer
  plan_cache.json     geometry that was measured, reused while the model stays the same
  review\             questions.json (from the planner), answers.json, rules.json, remarks.json, model_fixes.json (from you),
                      put_aside.json (what an --update could not carry over, with the reasons)
  pictures\           your own photos and drawings, when a rule shows some
  history\            earlier versions of steps.json, and as-planned.json, the last plan as the planner wrote it
  versions\           the whole manual before each new version of the CAD (new_manual.py --update), one folder per version
  update\             the new CAD while an --update waits for your answers, which are in match.json
  update_report.json  what the last --update found and carried over
  logs\               what each stage printed
  out\                PDF and videos, if you put them there
```

A reader needs `steps.json`, `model\model.glb`, `model\parts.json` and `pictures\`, if there is one; see
[Put a manual on a web site](pictures-video-pdf.md#put-a-manual-on-a-web-site).

## steps.json

The contract between the planner and everything that shows a manual. `player\src\plan.js` is the reference: it reads the file for the
page, the video, the PDF and the pictures.

```json
{
 "version": 1,
 "model": "model/model.glb",
 "questions": "review/questions.json",
 "answers": "review/answers.json",
 "names": { "ISO 4762 M4x10": { "name": "M4×10", "kind": "screw" } },
 "chapters": [
  { "id": "motor-unit", "title": "Build the motor unit on the bench", "context": [], "result": "motor unit" },
  { "id": "motor-unit-mount", "title": "Mount the motor unit", "context": ["turntable", "motor-unit"] }
 ],
 "steps": [
  {
   "id": "motor-unit-mount-020",
   "chapter": "motor-unit-mount",
   "title": "Screw the motor bracket to the base plate",
   "text": "4 × M4×10 screws through the motor bracket into the base plate, with 4 × M4 washers under the heads.",
   "parts": [
    { "units": ["ISO 4762 M4x10-1", "ISO 4762 M4x10-2"], "from": [0, 0, 23], "motion": "slide", "spin": true }
   ],
   "camera": { "dir": [0.819, 0, 0.574], "fit": null },
   "tools": ["hex-3"],
   "notes": [{ "kind": "info", "text": "...", "source": "owner", "confirmed": true }],
   "status": "proposed",
   "flags": [],
   "why": "stack the motor bracket > the base plate complete"
  }
 ]
}
```

(Shortened: the real step has four screws and four washers.)

**The manual itself**

| Field | Meaning |
|---|---|
| `title` | only when you write it: the name of the manual. The page then opens with a cover, and the PDF and the video use the name on theirs. `--title` of a tool goes before it |
| `logo` | only when you write it, and only with a `title`: a logo for the cover of the page, as `{ "file": "pictures/logo.svg", "text": "My company" }`. A PNG, JPG, WebP or SVG file; `text` says what it shows, for readers who cannot see it. `dark`: the same logo in a light colour with a transparent background, for the dark page; without one the logo stands on a light plate there |
| `look` | only when you write it, or press "Use this look for every reader" in the review: what the manual looks like for a reader who has chosen nothing, for example `{ "theme": "dark", "buttons": "#37c6a5" }` |

The planner knows none of the three. It keeps them when you plan again, except with `--fresh`.

`look` can have:

| Setting | Values |
|---|---|
| `theme` | `light` (when nothing is said), `dark`, or `auto`: as the reader's device is set |
| `ground` | behind the 3D picture: `page` (as the page is), `light`, `dark` |
| `buttons` | the colour of buttons, lines and links, such as `"#f26b1d"`. The page chooses black or white writing for it |
| `parts` | the colour of the parts that are new in a step, and of their path lines. Take a bright one: a grey looks like a part of metal |
| `text` | size of the text: `1`, `1.15`, `1.3` |
| `speed` | how fast a step plays: `0.5`, `1`, `1.5`, `2` |

Pictures, video and PDF do not follow it: they stay light, with orange parts.

Two more come from your rules:

| Field | Meaning |
|---|---|
| `cover` | `links` (each with `url` and `text`) and `tips` (sentences) for the first page and the help of the page; `view` (`[x, y, z]`, CAD axes), the side the finished machine is seen from in the picture of the first page; `note`, a notice of one or two sentences at the top of that page |
| `cables` | the cables that steps lay, each with `id`, `name`, `points` (CAD millimetres), `d` (thickness), `colour`, `on` (the unit it moves with) and, where it applies, `label`, `label at`, `continues`, `instead of`, `new part`, `held`, `pair`, `twist`, `plug at start`, `plug at end`, `plug colour`, `side at start` and `side at end` |

**Chapters**

| Field | Meaning |
|---|---|
| `context` | the chapters whose parts are on the machine while this one plays. An empty list: an empty bench |
| `result` | what the chapter builds, when a later step mounts it in one piece |
| `optional` | the condition under which it is built, one sentence |
| `pinned`, `edited` | moved by hand; `["title"]`: renamed by hand |

**Steps**

| Field | Meaning |
|---|---|
| `parts` | what arrives. Each entry has `units` (ids from `parts.json`), `motion` (`slide` or `appear`), `from` (where the parts start, as an offset from their place in CAD millimetres), `via` (only when the way in is not straight: the corners it goes round, as offsets like `from`, in the order they are passed), `with` (true: it comes in together with the entry before it, and both pass their corners at the same time) and `spin` (they turn like a screw). A step that lists parts an earlier chapter placed moves them as one piece. An entry with `"out": true` takes its parts out again: an earlier step put them in, here they leave along `from`, and no later step shows them. An empty list is an action |
| `show` | chapters whose finished work is shown for this step only |
| `places` | only for things that stand in a row: per chapter of `show` the `matrix` that moves its parts there (16 numbers, row by row, CAD millimetres) and the `box` they are in then |
| `cables` | the ids of the cables that are laid in this step |
| `camera` | `dir`: from the target to the camera, CAD axes. Optional: `fit` (unit ids to frame), `zoom`, `target`, `up` |
| `tools` | `hex-2.5` is shown as "2.5 mm hex key", `ph-1` as "PH1 cross-head screwdriver", other texts as they are |
| `notes` | `kind` is `info`, `note` or `warning`; `source` says who wrote it |
| `pictures` | only when there are some: your own photos, each with `file` (`pictures/<name>.jpg`, from the folder of `steps.json`) and `text` |
| `links` | only when there are some: web pages for this step, each with `url` (starts with `https://` or `http://`) and `text`, what opens. Without a `text` the address is shown |
| `status` | `proposed` or `approved` |
| `flags` | doubts. Those that start with `BLOCKED:`, `CANNOT REACH:`, `CLOSED IN:` or `NOT HELD:` are serious and shown to readers until the step is approved |
| `why` | why the planner put the step here |
| `edited`, `pinned`, `added` | fields changed by hand; place or parts changed by hand; a step made by hand |

While a step plays, a part is shown at its place when an earlier step of the same chapter, or of a chapter in its `context`,
lists it.

## parts.json

Written by `tools\build_model.py`, all in CAD millimetres and CAD axes.

| Field | Meaning |
|---|---|
| `source`, `units_of_length` | the name of the CAD file; always `mm` |
| `cadUp`, `rootMatrix` | which way is up; the matrix that turns CAD millimetres into the metres and the Y-up of `model.glb`, row by row |
| `chapters`, `folders` | the chapters as the CAD suggests them; the folders of the feature tree |
| `units` | every part the manual moves: `id`, `file` (the CAD name), `kind` (`part`, `fastener`, `nut`, `washer`, `insert`, `bearing`, `motor`, `belt`, `pulley`, `pcb`, ...), `chapter`, `group`, `matrix` (row by row), `box`, `centre`, `fixed`, `innerParts` (how many CAD parts are in it) |
| `groups` | the sub-assemblies with their members |
| `mates` | pairs of parts the CAD holds together, with points and directions. Empty for a STEP file |
| `omitted` | what was left out, and why |

`model.glb` holds one node per unit. Its id is in the node's `extras.id`; do not rely on node names.

## rules.json and answers.json

`review\rules.json` is yours. `{ "version": 1, "rules": [ { "rule": "<kind>", ..., "why": "..." } ] }`;
every kind is in [Review and rules](review-and-rules.md#every-kind-of-rule).

`review\answers.json` is written by the review page and only read by the planner:

```json
{ "version": 1, "answers": {
  "belt:GT2 belt 6 mm-1": { "option": 0, "option_text": "After the pulleys it runs round are in", "text": "", "at": "2026-01-31T12:00:00Z" }
} }
```

The key is the `id` of the question in `questions.json`, `option` the position in its list of options, from 0, or `null`.

## Formats that are read

STEP files with solid bodies, AP214 (what the tests use) or AP242; SolidWorks assemblies through SolidWorks itself. For corrections of the
model also STL (closed bodies). `match_names.py` reads STL and STEP.
