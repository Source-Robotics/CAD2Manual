# Pictures, video and PDF

Everything here is drawn by the page that shows the manual, in a browser without a window. Names, counts and pictures are
therefore the same everywhere. Get the packages once. The first command also brings FFmpeg, the second downloads the browser,
Google's Chrome for Testing (about 320 MB, and 690 MB on the disk):

```powershell
npm --prefix tools ci
npm --prefix tools run browser
```

Every tool wants `--data <work folder>`, and lists all its options with `--help`. As long as steps are only proposed, the results
say so and print the serious doubts with the step. Approve the steps, or add `--final` to the video and the PDF.

## PDF

```powershell
node tools\make_pdf.mjs --data work\turntable
```

It writes `work\turntable\out\pdf\manual.pdf`: a cover, the contents, what you need (tools and every part with its count), the
chapters with their steps, and a checklist of the screws. A step is never cut by a page break. The turntable takes about 10
seconds; the pictures are kept in `out\pdf\cache`, so the next run is faster.

| Option | What it does |
|---|---|
| `--paper letter` | US Letter instead of A4 |
| `--compact` | small steps in two columns, without the step texts |
| `--per-chapter` | also one PDF per chapter |
| `--chapter <id>`, `--only "3,8-12"` | a part of the manual |
| `--title "Turntable"` | the title; without it the `title` of `steps.json`, else the name of the CAD file |
| `--final` | no proposal marks and no open doubts |

`tools\print\check_pdf.py` reads a finished PDF and compares it with the steps: every step once and in order, the parts list
adds up to the model, pictures and fonts are in. It needs one more package:

```powershell
.venv\Scripts\python -m pip install pymupdf==2.3
.venv\Scripts\python tools\print\check_pdf.py work\turntable\out\pdf\manual.pdf
```

## Video

First ask how long it would be. This draws nothing:

```powershell
node tools\make_video.mjs --data work\turntable --out work\turntable\out\video --plan
```

```powershell
node tools\make_video.mjs --data work\turntable --out work\turntable\out\video
```

It writes `manual.mp4` (H.264, 1920 x 1080, 30 frames a second), a `.timeline.json` with the time of every step, and
`manual.chapters.txt`, a chapter list for the description of an online video. A finished step stands still for as long as its text takes to
read. Every frame is drawn twice and compared, so that the same input gives the same file. The video of the turntable, almost 4 minutes long,
took two and a half to four minutes on a PC with a graphics card; without one it takes much longer.

| Option | What it does |
|---|---|
| `--draft` | draws every frame once: faster, for trying something |
| `--only "9-15"`, `--chapter <id>` | a part of the manual |
| `--size 1080x1080` | another size; square and upright sizes put the text underneath |
| `--wps 6`, `--rest 1`, `--max-hold 20` | read faster, stand at least 1 second, stand at most 20 seconds |
| `--speed 2` | every step plays twice as fast |
| `--per-chapter`, `--webm` | also one video per chapter; also a WebM file |
| `--title "Turntable"`, `--cover 0`, `--card 0` | the title on the cover; no cover; no chapter cards |
| `--final` | no proposal marks and no open doubts |

Close the old video in your player before you make a new one: a file that is open cannot be replaced.

## Pictures

One picture per step, or contact sheets with many steps on one page, which are good for looking through a whole plan:

```powershell
node tools\capture.mjs --data work\turntable --only 1-3 --t start --out work\turntable\out\pictures
node tools\capture.mjs --data work\turntable --sheet-only --t end --out work\turntable\out\sheets
node tools\capture.mjs --data work\turntable --only 5 --view 1,-1,0.6 --out work\turntable\out\try
```

`--t` says which moment: `start` (the parts wait, arrows drawn), `mid`, `end` (everything seated), or a number from 0 to 1.
`--ui` takes the whole page with its panel, `--size 1600x1000` sets the size.

## Put a manual on a web site

```
node tools\make_web.mjs --data work\turntable --title "Turntable" --logo my-logo.svg --logo-text "My company" --final --serve 8126
```

makes the folder `work\turntable\out\web` and hands it out on this computer, so that you can look at it as your readers will. Upload that
folder: it is plain files, and any web server can serve it, also from a sub-folder of a site.

```text
web\
  index.html  style.css  player.js      the page
  data\
    steps.json                          the steps, without your reasons, questions and remarks
    model\                              model.glb, parts.json
    pictures\                           your own photos and the logo
```

The folder shows this one manual. `&review=1` and `?steps=` in its address do nothing there, so no link can open the review or put other steps on your site.

With `--title` the manual opens with a cover: the finished product, all parts and tools, and your logo if you give one
(`--logo-dark`: the same logo in a light colour with a transparent background, for the dark page). Both can also
stand in [`steps.json`](file-formats.md#stepsjson), as `title` and `logo`. The parts come from the CAD, so what is not drawn there (wires,
glue) is not in the list; parts that only an optional chapter needs are marked. `--final` leaves out the "proposal" marks and the open
doubts; the tool names the steps that still have one. It also tells you when a photo or the logo carries the place where it was taken, as
phone photos do, and when a text names a folder of your computer.

A second run makes the folder again. The tool refuses a folder that holds a file it did not make, and one that holds the work folder
itself. The model in the folder is without the shapes of parts that a correction took out or replaced.

### What readers can set

The wheel at the top right of the page opens the settings:

| | |
|---|---|
| Page | light, dark, or like the device |
| 3D background | like the page, light, or dark |
| Buttons, new parts in a step | their colours. The page says when parts of the model have the colour for new parts anyway |
| Parts that are there already | as they are, or pale, so that the new ones stand out |
| Text size, speed | up to 1.3 times as large; from half to twice as fast |
| When a step has played | stop, play it again, or go on to the next step after the time it takes to read it. "Pause" stops everything; a new chapter always waits, because that is when the parts are fetched |
| Keep the screen on | while the page is open and in front, up to an hour after the last touch. Browsers allow it only on `https` pages and on the computer that serves the page |

The cover offers to go on where the reader stopped, and the parts on it can be ticked off while they are laid out. All of this stays in the
reader's browser. All manuals on one web address share the settings; the step and the ticks belong to one manual, by its title.

A page of yours that shows the manual in a frame has to allow two things: `<iframe src="..." allow="screen-wake-lock; fullscreen">`.

You choose what a manual looks like for somebody who has set nothing: open the review, set it, and press "Use this look for every reader".
It is saved as [`look`](file-formats.md#stepsjson) in `steps.json`. Then make the web folder again: one that is there already keeps its old look.

Do not upload the work folder itself: it holds your CAD export, your remarks and paths of your computer. Everybody who can open the page can
also save the 3D model from it. The page needs a web server; opened as a file from the disk it cannot load its data. `player.js`
names its licence and where its source is in the first line; leave that there, and if you changed the page, say where your source is.
