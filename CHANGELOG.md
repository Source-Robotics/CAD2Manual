# Changelog

What changed in each release of CAD2Manual, newest first. The numbers are MAJOR.MINOR.PATCH: a change that breaks rules or
files you already have raises the first number, a new feature the second, fixes the third. While the first number is 0, the
rules and the file formats can still change between releases.

## [Unreleased]

## [0.2.0] - 2027-01-01

Parts that are put in and taken out again, a manual that is easier to use on a phone, and more help in quick changes.

### Added

- The text of a step says at its lower edge when it goes on below what is seen, and when a warning waits there. A tap or
  click goes on, or to the warning.
- The back button of a phone or a browser closes a large picture, the contents, the settings, the questions or a card
  the reader opened, instead of leaving the manual.
- A swipe turns the pictures of a step.
- Quick changes: the menu of a part offers the equal parts on the side of the one that was clicked (`The 4 on this
  side`), when they lie in groups or come in from two sides.
- Quick changes: after a step was moved or merged, the page points out a title or text that names a part which is not
  there at that point any more.
- When the review page loads again for a new model, it says that undo starts anew.
- Parts that are put in and taken out again later, such as screws that hold a board until its cover goes on or a
  transport lock: the rule `temporary`. The picture shows them go in and come out, and the step that takes them out
  lists them as taken out.

### Fixed

- On a narrow screen a name beside the picture no longer lies on a quantity label.
- On a narrow screen the button of a chapter card no longer covers part names; the card shows when its list goes on.
- On a phone held upright the arrows of a large picture stand below it, not on it.
- The check of an order changed by hand says once that equal screws are fastened before their part is there, not once
  per screw.

## [0.1.0] - 2026-12-31

The first numbered release.

CAD2Manual turns a CAD assembly into step-by-step 3D assembly instructions. It reads a SolidWorks assembly or a STEP
file, works out an order in which the parts go together, and shows it in the browser as a manual you can turn, zoom and
step through. A person reviews the plan and corrects it; the same steps also become a video and a printable PDF.

### Added

- **Reading the CAD.** A SolidWorks assembly (Windows, written for and run with SolidWorks 2020) or a STEP file
  (AP214 or AP242) becomes a model for the browser and a parts list.
- **The planner.** For every part it looks for something the part rests on and a free straight way in, and for every
  screw what it clamps. Sub-assemblies are built on the bench and mounted in one piece. A step it is not sure of is
  marked and says what was measured.
- **The review page.** Answer the planner's questions, drag steps, put a part into another step, edit titles and
  texts, save the view you turned to, undo, and approve a step so that a new plan never changes it.
- **Rules** in `review/rules.json`: the order of parts, steps and sub-assemblies of your own, steps without parts
  such as a test, chapters, optional chapters and a chapter that is built in place of another one, cables as single
  wires or as pairs with plugs, and the first page with its links, tips, view and notice.
- **When the CAD changes:** `--update` says which parts are new, gone, moved or changed and keeps the rules and the
  approved steps; `--back` returns to the version before.
- **The manual for readers:** a folder of static files for a web site, with a dark or light page, colours, text size,
  speed, a screen that stays on, and the step where the reader stopped.
- **Video and PDF,** drawn by the same page in a browser without a window.
- **An example:** a small belt-driven turntable with 44 parts, drawn by a script, with its rules.
- **Tests:** five Python suites and five in a real browser; see `docs/development.md`.

### Known limits

- A person has to check every step before somebody builds from it.
- Parts move in straight lines; a part that is tilted or snapped in is marked as blocked.
- The SolidWorks route needs Windows and SolidWorks. Tested on Windows 11 only.
- The page, the step texts and the messages are in English.
