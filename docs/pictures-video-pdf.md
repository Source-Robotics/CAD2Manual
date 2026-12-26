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
| `--title "Turntable"` | the title; without it the name of the CAD file |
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
```

`--t` says which moment: `start` (the parts wait, arrows drawn), `mid`, `end` (everything seated), or a number from 0 to 1.
`--ui` takes the whole page with its panel, `--size 1600x1000` sets the size.

## Put a manual on a web site

A manual is static. Any web server can hand it out:

1. Copy `index.html`, `style.css` and `player.js` from `player\dist\` into a new folder. The fourth file there, `player.js.map`,
   is only for looking for errors in the page.
2. Make a folder `data` in it, with the `steps.json` of the work folder and a folder `model` with `model.glb` and `parts.json`.

```text
my-turntable\
  index.html  style.css  player.js
  data\
    steps.json
    model\
      model.glb
      parts.json
```

Leave everything else in the work folder out: it holds your CAD export, your remarks and paths of your computer. The page needs a
web server; opened as a file from the disk it cannot load its data. `player.js` names its licence and where its source is in the
first line; leave that there, and if you changed the page, say where your source is.
