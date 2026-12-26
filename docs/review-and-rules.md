# Review and rules

The first plan is a proposal: an order that the geometry allows. This guide turns it into the way you build the thing. The
examples use the turntable from [First manual](first-manual.md).

- [The review page](#the-review-page)
- [What the doubts mean](#what-the-doubts-mean)
- [Questions](#questions)
- [Quick changes](#quick-changes)
- [Rules](#rules): [the turntable, finished with rules](#the-turntable-finished-with-rules), [every kind of rule](#every-kind-of-rule)
- [Correct the model](#correct-the-model)
- [Planning again: what is kept](#planning-again-what-is-kept)
- [When the CAD changes](#when-the-cad-changes)

## The review page

```powershell
node player\serve.mjs --data work\turntable
```

Open the address behind `review`. Every step says `proposed` until you approve it. In the panel on the right you change the
title, the text, the tools and the notes, and `Use this view` keeps the view you turned to. A change shows at once and is
saved by itself about a second later. `Undo` and `Redo` (Ctrl+Z, Ctrl+Y) go back to the start of the session.

A reader opens the other address, without `&review=1`. The page then has no buttons to change anything. As long as steps are
only proposed it says so, and it shows the serious doubts; an approved step shows none.

The page follows the file: when the planner or the command line changes `steps.json`, an open review page takes the change
over and stays on the same step.

## What the doubts mean

The planner marks a step when it could not solve something. Four marks are serious:

| Mark | Meaning | What often helps |
|---|---|---|
| `BLOCKED` | no free straight way in for the part; the text says what is in the way and how deep it cuts | another order (`before`), another side (`step` with `from`), or `accept` for a press fit or a part that is tilted in |
| `CANNOT REACH` | the same for a screw along its own axis | the part that covers it goes on later (`before`, `last`) |
| `CLOSED IN` | a belt that, as a rigid ring, can no longer get onto its pulleys | `belt`, or `accept` |
| `NOT HELD` | a part that nothing holds while its sub-assembly is carried, or a sub-assembly no screw joins to the rest | `before`, `build` in place, or `accept` when it sits tight |

The smaller entries in the `Review` part of the panel are hints: an assumption, a doubt about a fastener, a view that hides the part.

## Questions

`Questions` lists the decisions the CAD does not hold, the most important first. Choose an option or write a line, then
`Save answers`. That writes `review\answers.json`. Plan again:

```powershell
.venv\Scripts\python tools\plan_steps.py work\turntable
```

Each question then says `applied`, or `not applied` with the reason. An answer that made the plan worse somewhere else is
marked, with the steps that got a new doubt. `No choice` takes an answer back.

Free text is only understood where the question asks for it: a new name, chapter names, the part something is done after.
For everything else write a rule.

## Quick changes

For trying out an order. Nothing is planned again.

- **Order**: open the contents (the three lines at the top left, or `M`) and drag a step or a chapter to another place.
- **Parts**: click a part in the picture or in the list. The menu puts it into the step before or after, into any step, or
  into a step of its own, and lets it come in from another side or just appear.
- **Buttons** in the panel: merge a step with the one before, add a step without parts (check, grease, turn over), put the
  screws into their own step, remove a step that has no parts.
- `Measure the order as it is` has the planner check the ways in and what holds each part in your order. It takes seconds and
  changes only the doubts.
- `Write a remark` keeps a sentence about a step or a part in `review\remarks.json`, for whoever works on the manual next.

A change that would break the manual is refused with one sentence. Every part is put on exactly once, a sub-assembly is
mounted in one piece and after it was built, and the steps of a chapter stay together.

The same from the command line, for scripts or when you know the numbers:

```powershell
node tools\edit_steps.mjs --data work\turntable list
node tools\edit_steps.mjs --data work\turntable show 2
node tools\edit_steps.mjs --data work\turntable set 1 --note "Use the side without burrs." --dry-run
node tools\edit_steps.mjs --data work\turntable approve 1-4
node tools\edit_steps.mjs --data work\turntable undo
node tools\edit_steps.mjs --data work\turntable remarks
node tools\edit_steps.mjs --help
```

`--dry-run` only says what would happen. `undo` takes back the last change; a second `undo` puts it in again.

## Rules

Quick changes belong to one plan. Rules say how you build, and hold for every plan that follows, also when the CAD changes.
They are data: a file `review\rules.json` in the work folder.

```json
{ "version": 1, "rules": [
  { "rule": "<kind>", "...": "...", "why": "for whoever reads this later" }
] }
```

A part is named by its CAD file name (`GT2 pulley 60T`, every copy of it) or by its unit id
(`Turntable head-1/GT2 pulley 60T-1`, this one). Clicking a part in the review page shows its id;
`node tools\edit_steps.mjs --data work\turntable show 2` lists the ids of a step.

Every rule comes back in `plan_report.json` as `applied` or `not applied` with a reason, and what was not applied is printed
too. A rule is never passed over in silence, and one that cannot be followed leaves the plan as it was. When the file itself is not
valid JSON, nothing is written, and the message names the line.

### The turntable, finished with rules

The first plan of the turntable can be built as it stands: no step has a serious mark. But it is not yet a manual somebody would
write. The board goes on first and is in the way of the hex key later, nobody tries the motor, and the planner does not know that
the holes for the standoffs have a thread. Six rules say so. They are in
[`examples\turntable_rules.json`](../examples/turntable_rules.json):

```json
{
  "version": 1,
  "rules": [
    { "rule": "before", "first": "ISO 4762 M4x12", "then": "Controller board",
      "why": "a key that slips off these screws would hit the board" },

    { "rule": "action", "title": "Try the motor", "after": "ISO 4026 M3x4",
      "text": "Connect the motor to the controller board and let it turn once in each direction.",
      "why": "a dead motor is easy to change now and not later" },
    { "rule": "action", "title": "Turn the table by hand", "after": "ISO 4026 M3x6-1",
      "text": "It turns freely, and the belt stays between the flanges of both pulleys.",
      "why": "the last check before the motor drives it" },

    { "rule": "name", "file": "NEMA17 stepper motor", "name": "stepper motor",
      "why": "there is only one motor" },

    { "rule": "step", "part": "Standoff M3 x 6",
      "text": "Turn them into the threaded holes by hand, until the hexagon rests on the plate.",
      "why": "the CAD does not say that these holes have a thread" },
    { "rule": "step", "part": "Table hub",
      "text": "Hold it against the underside of the plate, with the four holes in line.",
      "note": "The countersinks of the plate look away from the hub.",
      "why": "the plate can be laid down the wrong way round" }
  ]
}
```

```powershell
Copy-Item examples\turntable_rules.json work\turntable\review\rules.json
.venv\Scripts\python tools\plan_steps.py work\turntable
```

What they change:

- `before`: the board waits until the turntable head is screwed down. It was step 3 and is step 20 now, behind the belt, because the
  four screws of the head are only in then.
- `action`: two steps without parts come in, "Try the motor" when the motor unit is finished on the bench, and "Turn the table by
  hand" at the end. The second one names a unit id, `ISO 4026 M3x6-1`, because there are two set screws of that size.
- `name`: the manual says "stepper motor" wherever it said "NEMA17 stepper motor", in titles, texts and lists.
- `step`: two steps say how it is done, and one gets a note. The planner writes everything else in these steps.

The plan now has 27 steps. Go through them once, approve them, and the manual is ready to hand out.

### Every kind of rule

The turntable has no covers, no heat-set inserts, no motor with a driver board of its own and no screw whose head had to be guessed. The
rules for those come back as `not applied` there, and so does `no lesson`, because the planner put nothing before the board. They are
shown with the turntable's parts all the same. `accept` and `overlap meant` need a mark to take away. On the turntable you get one with the second `build` rule below: the spindle is then `NOT HELD` until the pulley
is on.

Order and grouping:

| Rule | What it does |
|---|---|
| `{ "rule": "start", "part": "Bearing block" }` | the build starts with this part, and with its chapter |
| `{ "rule": "chapter order", "order": ["Turntable", "Turntable head", "Motor unit"] }` | the order of the chapters, by the names of the sub-assemblies in the CAD. Chapters you do not name keep their place |
| `{ "rule": "before", "first": "ISO 4762 M4x12", "then": "Controller board" }` | the first goes on before the second. Either can be a screw |
| `{ "rule": "last", "part": "GT2 pulley 20T" }` | the part goes on as late as its chapter allows |
| `{ "rule": "covers last" }` | `last` for every cover and sleeve, found by their names (the turntable has none) |
| `{ "rule": "build", "group": "Table-1", "where": "in place" }` | this sub-assembly is put together where it sits. `"where": "bench"` builds it on the bench, and the planner no longer asks about it |
| `{ "rule": "build", "unit": "GT2 pulley 60T", "where": "in place" }` | one part is left out of the bench build and fitted after the rest is mounted |
| `{ "rule": "pre-assembly", "part": "Table plate", "allow": false }` | these parts go on one by one, although the planner would join them on the bench first |
| `{ "rule": "no lesson", "then": "Controller board" }` | do not put other parts before this cover or board. The planner does that when they would have no way in afterwards |
| `{ "rule": "sides", "split": true }` | screws that go into one part from several sides: one step per side |
| `{ "rule": "belt", "part": "GT2 belt 6 mm", "when": "after pulleys" }` | when a belt goes on. Also `with motor`, `before driven pulley`, `before housing` |
| `{ "rule": "inserts", "where": "preparation" }` | heat-set inserts: `with part`, in a `preparation` chapter at the start, or `fitted` already (the turntable has none) |

Your own sub-assemblies and steps without parts, explained [below](#modules-actions-and-optional-chapters):

| Rule | What it does |
|---|---|
| `{ "rule": "module", "name": "...", "base": "...", "units": [...] }` | a sub-assembly you define: built on the bench, mounted in one step |
| `{ "rule": "motors", "calibrate": true }` | a module for every motor that carries its own driver board; with `calibrate` they are all built first and calibrated in one step |
| `{ "rule": "action", "title": "...", "text": "...", "after": "<part>" }` | a step without parts |
| `{ "rule": "optional", "units": [...], "after": "<chapter>", "title": "...", "condition": "..." }` | a chapter that only some people build |

What a step says and shows:

| Rule | What it does |
|---|---|
| `{ "rule": "name", "file": "GT2 pulley 60T", "name": "large pulley" }` | what the manual calls a part. With `"unit"` instead of `"file"` only this copy |
| `{ "rule": "step", "part": "Controller board", "title": "...", "text": "...", "tools": ["tweezers"], "note": "...", "from": [-1, 0, 0] }` | one or more of the five. `from` is the side the part comes from, in CAD axes; it is shown even when that way is not free, with the usual mark |
| `{ "rule": "accept", "part": "Spindle", "flag": "NOT HELD", "why": "it sits tight in the bearings" }` | the step is right as it is: the mark goes, and your reason and what was measured stay as a note. `"show": false` leaves the note out |
| `{ "rule": "overlap meant", "part": "Spindle", "why": "press fit" }` | the same for a `BLOCKED` mark |
| `{ "rule": "screw", "file": "ISO 4762 M4x12", "thread": 4, "length": 14, "head": "button head", "tool": "hex-2.5" }` | one or more of the four, when the CAD shows another screw than the one you use |
| `{ "rule": "screw heads", "head": "button head" }` | for every screw whose head the planner could only guess |
| `{ "rule": "thread as drawn", "named": 4 }`, `{ "rule": "thread as named", "named": 4 }` | screws called M4 but drawn thinner: which of the two is right |
| `{ "rule": "tools", "show": false }` | no tools in any step |

### Modules, actions and optional chapters

**A module** is a sub-assembly that you define, whatever the CAD says. It gets a chapter of its own that starts with the
`base`, and one later step mounts it whole:

```json
{ "rule": "module", "name": "motor with bracket", "title": "Fit the motor to its bracket", "when": "first",
  "base": "Motor unit-1/Motor bracket-1",
  "units": ["Motor unit-1/NEMA17 stepper motor-1", "Motor unit-1/ISO 4762 M3x8-1", "Motor unit-1/ISO 4762 M3x8-2",
            "Motor unit-1/ISO 4762 M3x8-3", "Motor unit-1/ISO 4762 M3x8-4"] }
```

- `units` lists what is added to the base, screws included.
- `"when": "first"` puts the chapter at the start of the manual, in the order of the rules in the file. Without it the chapter
  stands directly before the one that mounts the module.
- The base can be the name of another module; this module then continues that one.
- `holds` names finished modules that go into this one as single pieces:

  ```json
  { "rule": "module", "name": "spindle with pulley", "base": "Turntable head-1/Spindle-1",
    "units": ["Turntable head-1/GT2 pulley 60T-1", "Turntable head-1/ISO 4026 M3x6-1"] },
  { "rule": "module", "name": "head", "base": "Turntable head-1/Bearing block-1",
    "units": ["Turntable head-1/608ZZ-1", "Turntable head-1/608ZZ-2"], "holds": ["spindle with pulley"] }
  ```

  The pulley is fastened on the spindle first, then the spindle goes into the bearings with the pulley on it. Two finished carriages that
  slide onto one rail are said the same way.

**An action** is a step without parts: calibrate, check, grease, wire. It stands after the step of a part, or at the start:

```json
{ "rule": "action", "title": "Try the motor", "after": "ISO 4026 M3x4",
  "text": "Connect the motor to the controller board and let it turn once in each direction." }
```

```json
{ "rule": "action", "title": "Check that the spindle turns", "after": "Spindle", "mounted": true,
  "text": "Turn the pulley by hand. The spindle runs without play." }
```

With `"mounted": true` the action stands after the last step that carries the part: here after the finished head is on the
plate, and not after the spindle went into its bearings on the bench. With `"when": "first"` instead of `after` it belongs to
the preparation at the start, and `"show": ["motor with bracket"]` shows those modules in the picture.

**An optional chapter** holds parts that only some people need. It carries the condition, and no later step shows its parts:

```json
{ "rule": "optional", "after": "Turntable", "title": "Controller board",
  "condition": "Only if the board sits on the turntable and not in a case of its own.",
  "units": ["Controller board-1", "Standoff M3 x 6-1", "Standoff M3 x 6-2", "Standoff M3 x 6-3", "Standoff M3 x 6-4",
            "ISO 7380 M3x5-1", "ISO 7380 M3x5-2", "ISO 7380 M3x5-3", "ISO 7380 M3x5-4"] }
```

## Correct the model

Sometimes the CAD is wrong: a screw too short, a part in the wrong place, a printed part that exists only as an STL file. If
you can, correct the CAD and start again. If not, write the correction down in `review\model_fixes.json`:

```json
{ "version": 1, "fixes": [
  { "fix": "replace", "unit": "ISO 4762 M4x10-1", "file": "ISO 4762 M4x12",
    "face": { "towards": [0, 0, -1], "at": "largest" },
    "why": "through washer and bracket, 10 mm leave only 5 mm in the plate" }
] }
```

This puts the longer screw, which the model already has, in the place of the shorter one: on the same axis, with the underside of
the head where it was. The other three screws need an entry each.

```powershell
.venv\Scripts\python tools\patch_model.py work\turntable --check
.venv\Scripts\python tools\patch_model.py work\turntable
.venv\Scripts\python tools\plan_steps.py work\turntable
```

`--check` writes nothing. It says what would change, and what the changed parts then touch or overlap: a screw that would be too
long shows up here. `--undo` puts the model back as it came from the CAD, byte for byte; the tool keeps that copy in
`model\as-extracted\`.

There are four kinds of fix: `move`, `replace`, `remove` and `add`. `add` copies a part of the model or takes an STL or STEP file from
inside the work folder. The ids of the parts never change, so rules, approved steps and edits keep their hold. The top of
`tools\patch_model.py` describes every field.

## Planning again: what is kept

Plan as often as you like. The planner reads your steps, answers and rules, and

- keeps an **approved** step with its content, its chapter and its place;
- keeps a step you **moved or gave other parts** in the same way, but it stays a proposal and its doubts are measured again. `Let
  the planner decide again` on the step ends that;
- carries your **texts, notes, tools and views** over to the new step with the same parts;
- prints every edit it could not keep (`EDIT LOST`), with the reason;
- copies the old file to `history\` before it writes. To go back, copy one of those files over `steps.json`.

It writes nothing and says why (exit code 2) when a part would be missing or placed twice, or when a whole chapter of your
file would vanish without a rule or an answer of yours as the cause. `--accept-lost-chapters` writes anyway. `--fresh` ignores the steps file
and plans from nothing; your rules and answers still hold.

## When the CAD changes

Export the new version and give it to the same manual with `--update`. Look first, with `--check`; it changes nothing:

```powershell
.venv\Scripts\python tools\new_manual.py turntable "D:\CAD\turntable-v2.step" --update --check
.venv\Scripts\python tools\new_manual.py turntable "D:\CAD\turntable-v2.step" --update
```

The tool compares the two versions part by part, by shape and place first and by name after that. It lists what is new, gone, moved,
renamed or of another shape, and takes over what you said: approved and changed steps, rules, answers, corrections and remarks. A rule
that names a renamed part is written anew. What no longer fits is kept with the reason in `review\put_aside.json`.

When it is not sure, it asks and changes nothing until you answer:

```text
NOT CERTAIN: 1 question
  1. Table-1/Table hub-1 is not in the new CAD as it was, and Table-1/Hub v2-1 is new: another file with another shape in the same place (...). Is it the same part, only newer?
       yes   Hub v2 now: everything said about it goes along   [proposed]
       no    the old part is gone, the new one is a new part
     It matters for: rule 6 (step "Table hub")
```

Give the same command with `--answer 1=yes`, or with `--yes` to take every proposed answer. `--same "Table hub=Hub v2"` names a pair the
tool does not find by itself.

The version before is kept in `versions\`, with its steps, rules and model. This brings it back:

```powershell
.venv\Scripts\python tools\new_manual.py turntable --back
```

Each further `--back` goes one version further back. What stood there is kept too, and the command prints its name, for example
`20260131-120000`; `--back 20260131-120000` brings that one. Every version is a whole copy, so delete the old ones in `versions\`
that you do not need.

Next: [Pictures, video and PDF](pictures-video-pdf.md).
