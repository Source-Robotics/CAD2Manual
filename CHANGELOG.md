# Changelog

What changed in each release of CAD2Manual, newest first. The numbers are MAJOR.MINOR.PATCH: a change that breaks rules or
files you already have raises the first number, a new feature the second, fixes the third. While the first number is 0, the
rules and the file formats can still change between releases.

## [Unreleased]

Manuals in more than one language, more help for the reader, and more to give away: single steps, clips, subtitles and a
manual that works without internet.

### Added

For readers:

- **Languages.** A manual can be read in other languages, changed on the cover or in the settings without losing the
  step. The page itself speaks German so far. `?lang=de` in the address opens a language. A translation that nobody has
  checked is only offered, says so, and has the original of every warning one click away.
- A search at the top of the contents, also with the key `/`: titles, texts, notes, tools, part names, chapters and step
  numbers. `m3x8` finds M3×8, `step 12` finds step 12.
- Where a part comes from (`sources`): links to a shop, a parts list or a print file in every parts list and on the card
  of a part that was clicked, for cables too.
- "Report a problem" under every step opens the address you name in `report`, with the step already filled in. With a
  chat address the step is copied, ready to paste there.
- The date of the manual and a list of what changed (`changes`), on the cover and in the help. Somebody who has read the
  manual before sees on the cover and at the steps what is new since then.
- A close-up where a step brings very small parts: a round picture in a free corner shows that place enlarged, with the
  same movement, on the page, in the PDF and in the video. It is left out where no corner is free or the place is hidden
  behind another part. `"closeup"` in a rule turns it off or on, or says which parts it shows.
- The page, the PDF and the video say when the assembly has to be turned over. `"turn"` in a rule leaves it out at a
  step or says it in your own words.
- **A manual that works without internet.** "Keep this manual on this device" in the settings fetches all of it;
  "Remove" takes it off again. With internet the web site still comes first, and when the site does not have the manual
  any more, the kept copy opens and says so. Needs an `https` address. The folder for a web site can be installed like
  an app too, with an icon of your own (`make_web.mjs --icon`).

For your own pages:

- **One step in a page of your own.** `?embed=1#step=<id>` shows a single step in a frame of a documentation page, a
  blog or a wiki: a still picture until somebody clicks it, then it plays and can be turned and zoomed. "Share" under
  every step copies the link to it, or the code for such a frame.
- `tools/make_clips.mjs` makes one short silent clip per step that plays in a loop, as MP4 and WebM with a picture of
  the finished step, and with `--gif` as a GIF under 3 MB. A page shows all clips and has the code of each to copy.

For paper and video:

- The PDF has a page "Screws and small parts, at true size": every screw, nut, washer, insert and standoff from the side
  and from above, with its count and its steps, so that a screw can be laid on the paper to see which one it is. A ruler
  shows whether the printer kept the size. `--no-hardware` leaves the page out.
- A PDF of a manual with a web address (`address`) leads to the 3D steps: a QR code on the cover and on every chapter,
  and every step number is a link. `--no-qr` leaves the codes out. The date of the manual stands on the cover and on
  every page.
- Line drawings for paper: `make_pdf.mjs --pictures line` and `capture.mjs --pictures line` draw black lines on white,
  with one light grey for what is new.
- The video comes with subtitles, `.srt` for a video site and `.vtt` for a web page. `--subtitles-of` writes them again
  when only texts were changed, and names the steps that changed; `--no-subtitles` leaves them out.
- The video shows the `logo`, large on the cover and small under the text of every step, and ends with a card that has
  the finished product, the address and its QR code. `--no-logo` leaves the logo out, `--end` sets how long the card
  stands.
- `--lang <code>` for the PDF, the video, the clips and `capture.mjs`: in another language of the manual, with the code
  in the names of the files (`manual-de.pdf`). `--subtitles-of` with `--lang` makes subtitles in another language for a
  video that is already there.

For authors:

- `tools/translate.mjs` says how far a translation is, writes what is missing into a file for a translator or an AI
  (JSON, or CSV for a spreadsheet), and takes it back in. A translation in which a number, a size, a code or a web
  address is missing or has changed is left out and named. When a text of the manual changes, the translator gets the
  old text and its translation beside the new one. The guide is [Languages](docs/languages.md); the example turntable
  comes with its German.
- `new_manual.py --update` and `--back` keep the translations and say how many texts have none now. An update also
  carries the parts named in a `"closeup"` rule to their new names, and the links in `sources`, which it asks you to
  look at, because they may still lead to the old part.
- A misspelt field in a rule (`"warnings"` for `"warning"`) is named, with the nearest name there is. It was dropped
  without a word before.
- A step whose title or text says M4×12 while its screws are M4×14 is named by the planner, by `--update`, and when a
  web page or a PDF is made. This happens when a screw is replaced after the step was approved.
- `check_pdf.py` measures the screws at true size and the ruler, checks that the screws are counted alike on every page
  that counts them and that the step numbers are links, and reads the QR codes when `zxing-cpp` or
  `opencv-python-headless` is installed.

### Fixed

On the page:

- After a new version was put on a web site, a browser could show its steps with the model of the version before. The
  model is now asked for anew each time, and is not sent again when it has not changed.
- When a browser still has the page or its script from the version before and the manual cannot start, it fetches both
  anew and opens again by itself.
- A step typed into the address while the settings, the contents or a picture were open was not shown.
- A screen reader also hears the warnings of a step, and hears the step again when the card of a chapter closes.
- "Reset view" comes when the view was turned, not after a mere tap on a part.
- A long name in a list of parts breaks at a syllable where the browser knows the language, not anywhere in the word.
- Something opened in the moment after a card or the contents were closed could lose its place for the back button,
  which then left the manual.
- The card with the name of a clicked part stays whole in the picture when a phone is turned.

In the PDF and the video:

- No text of a step is cut off in the video any more. A step with more text than fits beside its picture shows it on two
  panels or more, one after the other.
- The cover of a compact PDF says that the texts of most steps are left out, and where they are.
- The last word of an English name decides in which group of the parts list a part stands: a "bearing plate" no
  longer stands under the bearings. A screw with a washer on it counts as a screw everywhere.
- A parts list that goes on to the next page has its heading there again, and never a single row.
- A note of the kind `info` is called "Info" in the PDF too, as on the page.
- In the PDF a long condition of an optional chapter no longer pushes the mark "Proposed, not checked yet" off the page.
- Two PDFs made at the same time no longer take each other's pictures away.
- `check_pdf.py` no longer reports a wrong number of parts for a manual with cables.
- The parts list of a PDF sorts bearings, motors and belts into their groups also when the manual is not written in
  English.
- The same input gives the same video again. On some graphics cards single pixels differed from one run to the next.

In the tools for authors:

- A change outside the steps, such as the title of a chapter, no longer rewrites other numbers in the steps file (0.0
  became 0), and a steps file that an editor saved with a UTF-8 mark can be saved from the review again.
- The planner stopped with an error when a part that is fitted in place was in a module, that module was held by another
  one, and nothing of their sub-assembly was left for the bench.
- `new_manual.py --update` carries the part a cable starts at (`"on"`) to its new name.
- An answer that names a screw came back with a reason that was not true. It now says which rule to write instead.
- `new_manual.py --apart` for an assembly inside one that is mounted in one piece did nothing and said nothing. It now
  names the one to take apart first.
- `new_manual.py` no longer says "Nothing looks wrong." above a list of steps that were lost.
- A logo or an icon that does not exist is called missing, not a wrong kind of file.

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
