# CAD2Manual

**Turns a CAD assembly into step-by-step 3D assembly instructions.** It reads a SolidWorks assembly or a STEP file,
works out an order in which the parts go together, and shows it in the browser as a manual you can turn, zoom and step
through. The same steps also become a video and a printable PDF.

[Quick start](#quick-start) ·
[Documentation](https://github.com/Source-Robotics/CAD2Manual/tree/main/docs) ·
[Example](https://github.com/Source-Robotics/CAD2Manual/tree/main/examples) ·
[Discord](https://discord.com/invite/prjUvjmGpZ)

[![Python](https://img.shields.io/badge/python-3.12-143952?style=flat-square)](#install)
[![Platform](https://img.shields.io/badge/tested_on-Windows_11-143952?style=flat-square)](#limits)
[![License](https://img.shields.io/badge/license-GPL--3.0-143952?style=flat-square)](https://github.com/Source-Robotics/CAD2Manual/blob/main/LICENSE)
[![Discord](https://img.shields.io/discord/1072498136284667955?style=flat-square&logo=discord&logoColor=white&label=discord&color=292B37)](https://discord.com/invite/prjUvjmGpZ)

![A step of the example manual: the finished spindle unit, in orange, moves onto the base plate of a small turntable](https://github.com/Source-Robotics/CAD2Manual/raw/main/.github/readme/step.png)

## What it does

- **Plans the steps from the geometry.** For every part it looks for something the part rests on and a free straight way
  in, and for every screw what it clamps. Sub-assemblies are built on the bench and mounted in one piece.
- **Says what it is not sure of.** A part with no free way in, a screw no tool can reach, a belt that is closed in, a part
  that nothing holds: the step is marked and says what was measured.
- **Leaves the decisions to you.** You go through the steps in the browser, answer the planner's questions, move steps and
  parts, or write rules. The plan is made again and keeps what you approved.
- **Works at the bench.** Readers set a dark or light page, colours, text size and speed, search the steps and see small
  screws close up. The page can keep the screen on, remembers where they stopped, and works without internet when it was
  kept on the device.
- **Speaks more than one language.** You or a translator fill in a list of the texts; readers choose the language. The page
  itself has English and German.
- **Runs on your computer.** Nothing is uploaded. A finished manual is a folder of static files.

## Install

You need [Python 3.12](https://www.python.org/downloads/), [Node.js 22](https://nodejs.org/) or newer and a browser with
WebGL 2 (any current one). SolidWorks is only needed to read `.SLDASM` files. In PowerShell:

```powershell
git clone https://github.com/Source-Robotics/CAD2Manual.git
cd CAD2Manual
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
npm --prefix player ci
```

Pictures, video and PDF need a few more packages; see [Video and PDF](#video-and-pdf).

## Quick start

The example is a small belt-driven turntable with 44 parts. The first command draws it and writes the STEP file, the second
makes the manual from it, the third shows it:

```powershell
.venv\Scripts\python examples\make_example.py
.venv\Scripts\python tools\new_manual.py turntable examples\turntable.step
node player\serve.mjs --data work\turntable
```

Open the address behind `read` for the manual as a reader sees it, or the one behind `review` to work on it. The second
command also prints what it found and what looks wrong: how many parts and screws, which part it builds on, which way is
up, and how many steps carry a doubt.

## Your own assembly

**From SolidWorks** (Windows). Save your work and close SolidWorks first: the tool starts its own, opens the assembly
read-only and closes it again. This is the better way in, because the mates, the folders and the fixed part come along.

```powershell
.venv\Scripts\python tools\new_manual.py my-gearbox "D:\CAD\gearbox.SLDASM"
```

**From a STEP file**, from any CAD program. Export the whole assembly as one file, AP214 or AP242, with the original part names
and colours. A STEP file does not say which part everything is built on nor which way is up, so say both:

```powershell
.venv\Scripts\python tools\new_manual.py my-machine "D:\CAD\machine.step" --base "base_plate" --up 0,0,1
```

**When the CAD changes**, give the new file to the same manual with `--update`. The tool says which parts are new, gone, moved or
changed, asks where it is not sure, and keeps your rules and approved steps. `--back` returns to the version before; see
[When the CAD changes](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/review-and-rules.md#when-the-cad-changes).

What to export, all options, and what to do when something looks wrong: [First manual](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/first-manual.md).

## Review

The first plan is a proposal. The review page shows it with everything you need to turn it into a manual:

![The review page: the contents with handles to drag the steps, the step in 3D, and the panel to change it](https://github.com/Source-Robotics/CAD2Manual/raw/main/.github/readme/review.png)

- **Questions** the planner cannot answer from the CAD: is this sub-assembly really built on the bench, when does the belt
  go on.
- **Quick changes**: drag a step to another place, click a part to put it into another step, edit titles and texts, save
  the view you turned to. Every change can be undone.
- **Approve** a step when it is right. A new plan never changes an approved step.

What has to hold for every new plan is written as rules in `review\rules.json` of the manual, for example:

```json
{ "version": 1, "rules": [
  { "rule": "before", "first": "ISO 4762 M4x12", "then": "Controller board",
    "why": "a key that slips off these screws would hit the board" }
] }
```

[Review and rules](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/review-and-rules.md) explains the page and every kind of rule on the turntable.

## Video and PDF

Both are drawn by the same page that shows the manual, in a browser without a window. Get the packages once. The second
command downloads the browser, Google's Chrome for Testing: about 320 MB, and 690 MB on the disk.

```powershell
npm --prefix tools ci
npm --prefix tools run browser
```

```powershell
node tools\make_pdf.mjs --data work\turntable
node tools\make_video.mjs --data work\turntable --out work\turntable\out\video
node tools\make_web.mjs --data work\turntable --title "Turntable" --final
```

The third command makes the folder for a web site, `work\turntable\out\web`. `tools\make_clips.mjs` makes a short clip of every
step, and a single step can stand in a page of your own, such as the documentation.

![Three pages of the PDF: the cover, and four steps with their parts, tools and results; one has a close-up of a small screw](https://github.com/Source-Robotics/CAD2Manual/raw/main/.github/readme/pdf.png)

Options, sizes and single pictures: [Pictures, video and PDF](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/pictures-video-pdf.md).

## Limits

- **A person has to check every step** before somebody builds from it. The planner knows geometry and a few workshop
  habits. It does not know your cables, glue, torques, tests or tools, unless you say so.
- Parts move in **straight lines**. A part that has to be tilted or snapped in is marked as blocked, and so can be a part
  that the CAD draws overlapping its neighbour, such as a press fit. A belt is a rigid ring to the planner, so it is laid
  in loosely or appears in place. You confirm such steps, or change the order.
- **Names carry meaning.** A screw called `M3x8` gets its size and its hex key from the name and the shape. Parts called
  `SOLID-1` give a manual that says `SOLID-1`.
- The **SolidWorks** route needs Windows and SolidWorks. It was written for and run with SolidWorks 2020; other versions
  are not tested.
- Tested on **Windows 11** only. The STEP route uses nothing that is made for Windows, but nobody has tried it elsewhere
  yet.
- The planner writes the steps in English, and the review page and the messages are in English. Readers can get the manual in
  [other languages](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/languages.md).

## Documentation

| Guide | What is in it |
|---|---|
| [First manual](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/first-manual.md) | from the CAD file to a plan: what to export, options, what the command prints, what can go wrong |
| [Review and rules](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/review-and-rules.md) | the review page, questions, every kind of rule, correcting the model, planning again |
| [Pictures, video and PDF](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/pictures-video-pdf.md) | what each tool makes and its options |
| [Languages](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/languages.md) | translating a manual, what "checked" means for readers, adding a language for the page |
| [File formats](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/file-formats.md) | the work folder, `steps.json`, `parts.json`, `rules.json` |
| [Development](https://github.com/Source-Robotics/CAD2Manual/blob/main/docs/development.md) | how the code is laid out, the tests, how to contribute |

## Community

Ask in [Discussions](https://github.com/orgs/Source-Robotics/discussions), chat on
[Discord](https://discord.com/invite/prjUvjmGpZ), report a bug in
[Issues](https://github.com/Source-Robotics/CAD2Manual/issues). Follow Source Robotics:

[![Discord](https://img.shields.io/discord/1072498136284667955?style=flat-square&logo=discord&logoColor=white&label=discord&color=143952)](https://discord.com/invite/prjUvjmGpZ)
[![Discussions](https://img.shields.io/badge/discussions-ask_a_question-143952?style=flat-square&logo=github&logoColor=white)](https://github.com/orgs/Source-Robotics/discussions)
[![YouTube](https://img.shields.io/badge/youtube-%40source--robotics-143952?style=flat-square&logo=youtube&logoColor=white)](https://www.youtube.com/@source-robotics)
[![Instagram](https://img.shields.io/badge/instagram-%40source__robotics-143952?style=flat-square&logo=instagram&logoColor=white)](https://www.instagram.com/source_robotics/)
[![X](https://img.shields.io/badge/x-%40SourceRobotics-143952?style=flat-square&logo=x&logoColor=white)](https://x.com/SourceRobotics)
[![LinkedIn](https://img.shields.io/badge/linkedin-Source_Robotics-143952?style=flat-square&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0id2hpdGUiIGQ9Ik0yMC40NDcgMjAuNDUyaC0zLjU1NHYtNS41NjljMC0xLjMyOC0uMDI3LTMuMDM3LTEuODUyLTMuMDM3LTEuODUzIDAtMi4xMzYgMS40NDUtMi4xMzYgMi45Mzl2NS42NjdIOS4zNTFWOWgzLjQxNHYxLjU2MWguMDQ2Yy40NzctLjkgMS42MzctMS44NSAzLjM3LTEuODUgMy42MDEgMCA0LjI2NyAyLjM3IDQuMjY3IDUuNDU1djYuMjg2ek01LjMzNyA3LjQzM2MtMS4xNDQgMC0yLjA2My0uOTI2LTIuMDYzLTIuMDY1IDAtMS4xMzguOTItMi4wNjMgMi4wNjMtMi4wNjMgMS4xNCAwIDIuMDY0LjkyNSAyLjA2NCAyLjA2MyAwIDEuMTM5LS45MjUgMi4wNjUtMi4wNjQgMi4wNjV6bTEuNzgyIDEzLjAxOUgzLjU1NVY5aDMuNTY0djExLjQ1MnpNMjIuMjI1IDBIMS43NzFDLjc5MiAwIDAgLjc3NCAwIDEuNzI5djIwLjU0MkMwIDIzLjIyNy43OTIgMjQgMS43NzEgMjRoMjAuNDUxQzIzLjIgMjQgMjQgMjMuMjI3IDI0IDIyLjI3MVYxLjcyOUMyNCAuNzc0IDIzLjIgMCAyMi4yMjIgMGguMDAzeiIvPjwvc3ZnPg%3D%3D)](https://www.linkedin.com/company/source-robotics/)
[![Blog](https://img.shields.io/badge/blog-source--robotics.com-143952?style=flat-square&logo=rss&logoColor=white)](https://source-robotics.com/blogs/blog)

## Licensing

CAD2Manual is under the [GNU General Public License v3.0](https://github.com/Source-Robotics/CAD2Manual/blob/main/LICENSE).
The manuals, pictures, videos and PDFs you make with it are yours; the page that shows a manual is part of the program and
keeps its licence. The libraries it uses: [THIRD_PARTY.md](https://github.com/Source-Robotics/CAD2Manual/blob/main/THIRD_PARTY.md).
To cite it: [CITATION.cff](https://github.com/Source-Robotics/CAD2Manual/blob/main/CITATION.cff).
