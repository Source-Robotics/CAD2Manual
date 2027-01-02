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
All of them also work in [another language](#in-another-language).

## PDF

```powershell
node tools\make_pdf.mjs --data work\turntable
```

It writes `work\turntable\out\pdf\manual.pdf`: a cover, the contents, what you need (tools and every part with its count), the
screws and small parts at true size, the chapters with their steps, and a checklist of the screws. A step is never cut by a page break. The turntable takes about 10
seconds; the pictures are kept in `out\pdf\cache`, so the next run is faster.

| Option | What it does |
|---|---|
| `--paper letter` | US Letter instead of A4 |
| `--pictures line` | line drawings instead of shaded pictures, see below |
| `--compact` | small steps in two columns, without the step texts. The cover says so, and where the texts are |
| `--per-chapter` | also one PDF per chapter |
| `--chapter <id>`, `--only "3,8-12"` | a part of the manual |
| `--title "Turntable"` | the title; without it the `title` of `steps.json`, else the name of the CAD file |
| `--address <url>` | where the manual is on the web; without it the `address` of `steps.json` |
| `--no-qr`, `--no-hardware` | without QR codes; without the pages of screws at true size |
| `--lang de` | in [another language](#in-another-language) of the manual: `manual-de.pdf` |
| `--final` | no proposal marks and no open doubts |
| `--out <folder>`, `--name <text>` | another folder than `out\pdf`; another name than `manual` |

With `--pictures line` all pictures are black lines on white paper, and only the new parts of a step are light grey: for a printer
without colours, and to save toner. A dark part is as white as the others, and a cable is an outline. The file is called
`manual-line.pdf`, so both can lie side by side. Your own photos stay as they are.

**What you need.** The parts are listed in groups: screws, bearings, motors, circuit boards and so on. The last word of an English name
says where a part stands, so a "motor bracket" is no motor. A circuit board stays one whatever its name is, and a name like
"M3×8 screw with a wide washer" counts as a screw. When a part stands in the wrong group, give it a `kind` under
[`names`](file-formats.md#stepsjson), for example `"kind": "bearing"`. Do this last: the planner writes `names` anew each time it runs.

**Screws at true size.** Every screw, nut, washer, insert and standoff is drawn from the model as large as it is, from the side and
from above, so that you can lay a screw on the paper and see which one it is. Print at 100 % ("actual size", not "fit to page"); a
ruler on the page shows whether the printer kept the size. What the CAD model draws without a thread or a drive has none here either.
Two kinds of one size that have the same name also show the name of their CAD file; give them names of their own with
the rule [`name`](review-and-rules.md#every-kind-of-rule). What is too large for the page is only named. When a screw is not as long in the CAD model as
its name says, its drawing would show another screw: the page then says how long it is drawn, and the tool warns you. Spacers, pins
and the like are found by their English names, as `steps.json` has them, whatever language you print.

**From the paper to the 3D steps.** With the [`address`](file-formats.md#stepsjson) of the manual in `steps.json`, the cover and the
opening of every chapter get a QR code, and the step numbers in the PDF are links to the steps on the web. Put the manual there first,
and try one code with a phone before you print many. An address with long step ids gives a dense code, which is then printed larger. With
[`changes`](file-formats.md#stepsjson) the cover and the foot of every page say of which day the manual is ("Updated 31 January
2027"), so that an old print can be told from a new one.

`tools\print\check_pdf.py` reads a finished PDF and compares it with the steps: every step once and in order, the parts list
adds up to the model, the screws are counted alike everywhere and are as large as in the model, pictures and fonts are in, the links
lead to their steps. It needs one more package (and reads the QR codes too when `zxing-cpp` or `opencv-python-headless` is
installed):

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
`manual.chapters.txt`, a chapter list for the description of an online video, and the subtitles `manual.srt` and `manual.vtt`. A finished step stands still for as long as its text takes to
read. Every frame is drawn twice and compared, so that the same input gives the same file. The video of the turntable, almost 4 minutes long,
took two and a half to four minutes on a PC with a graphics card; without one it takes much longer.

The texts of a step are not cut off. What does not fit beside or under the picture gets smaller letters. When that is not enough, the
step shows two panels or more, one after the other, marked 1/2 and 2/2: first its text and its open doubts, then its notes, the warnings
before the others. They share the time the step stands by the words on them. The tool names these steps, and `panels` in the timeline
says when each panel comes. Only pictures and links that have no room are left out, and a very long caption ends early: the tool names
these steps too.

| Option | What it does |
|---|---|
| `--draft` | draws every frame once: faster, for trying something |
| `--only "9-15"`, `--chapter <id>` | a part of the manual |
| `--size 1080x1080` | another size; square and upright sizes put the text underneath |
| `--wps 6`, `--rest 1`, `--max-hold 20` | read faster, stand at least 1 second, stand at most 20 seconds |
| `--speed 2` | every step plays twice as fast |
| `--per-chapter`, `--webm` | also one video per chapter; also a WebM file |
| `--logo my-logo.svg`, `--logo-text "My company"`, `--no-logo` | the logo; without them the `logo` of `steps.json`. With `--logo-text` alone these words stand in its place |
| `--address <url>`, `--end 8` | where the manual is on the web; how many seconds the end card stands (5), 0 for none |
| `--no-subtitles` | no `.srt` and `.vtt`. Those of an earlier video stay where they are; the tool says so |
| `--title "Turntable"`, `--cover 0`, `--card 0` | the title on the cover; no cover; no chapter cards |
| `--lang de` | in [another language](#in-another-language) of the manual: `manual-de.mp4`, `manual-de.srt` and so on |
| `--keep-html` | also one web page with all texts of the video, `manual.texts.html`, to read them through |
| `--final` | no proposal marks and no open doubts |

Close the old video in your player before you make a new one: a file that is open cannot be replaced.

**Logo and end card.** The logo stands large on the cover and the end card, and small under the text of every step, never over the 3D
picture. In a square or upright video that picture is a little smaller with a logo, so that the text keeps its room. Everything in the
video is on a light ground, so take a logo that can be read there. With the [`address`](file-formats.md#stepsjson) of the manual the video
ends with a card that shows the finished product, the address and its QR code. Try the code with a phone before you publish the video.
Without an address there is no end card, unless you ask for one with `--end`.

**Subtitles.** They hold the title and the text of each step, then its notes and warnings. Give the `.srt` to a video site, and the `.vtt` to a
`<track>` of your own page. They aim at 15 letters a second. The video gives a step less time than that when its text is long; they then
go by faster, and the tool lists the numbers of these steps, at most ten. `--wps 3` gives more time. After you changed only texts, this writes them again
without a new video, and names the steps that changed:

```powershell
node tools\make_video.mjs --subtitles-of work\turntable\out\video\manual.timeline.json
```

With `--lang de` it writes German subtitles for the same video, `manual-de.srt` and `manual-de.vtt`: one video can have subtitles in many languages.

## A short clip of every step

For a web page, a README or an answer to a question: one small silent clip per step, which plays in a loop.

```powershell
node tools\make_clips.mjs --data work\turntable --only 1-8 --gif
```

It writes into `work\turntable\out\clips`: for every step an MP4, a WebM and a picture of the finished step, all named by the number and
the id of the step, and with `--gif` a GIF of less than 3 MB for places that show no video. Open `index.html` there from the disk: it
plays all clips and has the HTML and the Markdown of each to copy; the HTML fits a phone too. A clip shows only the 3D picture; the camera
stands still, the parts move in, and the picture fades back to the start. A step in which nothing moves gets the picture only, and the
tool names these steps.

| Option | What it does |
|---|---|
| `--only "9-15"`, `--chapter <id>` | some steps; the other clips on the page stay |
| `--size 480x360` | another size than 720 x 540 |
| `--speed 2`, `--fps 25` | the parts move twice as fast; fewer pictures a second |
| `--final` | no proposal marks |
| `--lang de` | in [another language](#in-another-language) of the manual: `index-de.html`, and `-de` in the name of every clip |
| `--draft` | draws every picture once: faster, for trying something |

## Pictures

One picture per step, or contact sheets with many steps on one page, which are good for looking through a whole plan:

```powershell
node tools\capture.mjs --data work\turntable --only 1-3 --t start --out work\turntable\out\pictures
node tools\capture.mjs --data work\turntable --sheet-only --t end --out work\turntable\out\sheets
node tools\capture.mjs --data work\turntable --only 5 --view 1,-1,0.6 --out work\turntable\out\try
```

`--t` says which moment: `start` (the parts wait, arrows drawn), `mid`, `end` (everything seated), or a number from 0 to 1.
`--ui` takes the whole page with its panel, `--size 1600x1000` sets the size. `--pictures line` makes line drawings as in the PDF; the names
of the files end in `-line` then. `--lang de` is for names in the picture, and with `--ui` for the panel; the names of the files end in `-de`.

## In another language

`"languages": ["de"]` in `steps.json` says that the manual is also there in German, and `lang\de.json` beside it holds its texts in German. Then
every tool above takes `--lang de`:

```powershell
node tools\make_pdf.mjs --data work\turntable --lang de
node tools\make_video.mjs --data work\turntable --out work\turntable\out\video --lang de
```

Without `--lang` you get the language the manual is written in. What the tools say on the console stays English.

- The language stands in the names of the files, `manual-de.pdf`, `manual-de-line.pdf`, so that all languages can lie side by side.
- The links, the QR codes and the address at the end of the video open the manual in that language.
- A text that is not in `lang\de.json` stays as it was written. The tool says how many there are, and names the first ones.
- As long as `lang\de.json` does not say `"checked": true`, the cover of the PDF, the cover of the video and the page with the clips say that nobody has checked
  the translation and a computer may have made it. `--final` does not take that away: it is about the steps, not about the words. The PDF then also prints the original, small, under every warning.
  Set it to `true` when somebody who knows both languages has read it.
- The PDF takes again only those pictures that have a name in them.
- Longer words need more room. The PDF divides them and sets a step closer that would not fit on a page; the video makes its text smaller and says so.

## Put a manual on a web site

```
node tools\make_web.mjs --data work\turntable --title "Turntable" --logo my-logo.svg --logo-text "My company" --final --serve 8126
```

makes the folder `work\turntable\out\web` and hands it out on this computer, so that you can look at it as your readers will. Leave out
`--logo` and `--logo-text` when you have no logo. Upload that folder: it is plain files, and any web server can serve it, also from a
sub-folder of a site.

```text
web\
  index.html  style.css  player.js      the page
  data\
    steps.json                          the steps, without your reasons, questions and remarks
    model\                              model.glb, parts.json
    pictures\                           your own photos and the logo
    lang\                               your texts in the languages that readers can choose
  lang\                                 the words of the page in those languages
  manifest.json  icon-192.png ...       its name, colours and icons, for a browser that installs it like an app
  sw.js  files.json                     for readers who keep it on their device
```

The folder shows this one manual. `&review=1` and `?steps=` in its address do nothing there, so no link can open the review or put other steps on your site.

With `--title` the manual opens with a cover: the finished product, all parts and tools, and your logo if you give one
(`--logo-dark`: the same logo in a light colour with a transparent background, for the dark page). Both can also
stand in [`steps.json`](file-formats.md#stepsjson), as `title` and `logo`. The parts come from the CAD, so what is not drawn there (wires,
glue) is not in the list; parts that only an optional chapter needs are marked. `--final` leaves out the "proposal" marks and the open
doubts; the tool names the steps that still have one. It also tells you when a photo or the logo carries the place where it was taken, as
phone photos do, when a text names a folder of your computer, and when `sources` or `changes` names a part or a step that is not there.

A second run makes the folder again. The tool refuses a folder that holds a file it did not make, and one that holds the work folder
itself. The model in the folder is without the shapes of parts that a correction took out or replaced.

### What readers find

The contents have a search: it looks through titles, texts, notes, tools and the names of the parts, and a number finds the step with that
number. `m3x8` finds a part shown as M3×8.

Three things appear when you write them in [`steps.json`](file-formats.md#stepsjson): a link under every step to report a problem (`report`), the
date of the manual and what changed (`changes`), and where to get a part (`sources`). Nothing is sent by the page itself. Without `address` a
report leads to the page the reader had open, so write the `address` once the manual has one.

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
| Keep this manual on this device | it then opens without internet, see [below](#without-internet-and-as-an-app) |

The cover offers to go on where the reader stopped, and the parts on it can be ticked off while they are laid out. Which changes the reader
knows is remembered too. All of this stays in the
reader's browser. All manuals on one web address share the settings; the step and the ticks belong to one manual, by its title.

A page of yours that shows the manual in a frame has to allow two things: `<iframe src="..." allow="screen-wake-lock; fullscreen">`.

You choose what a manual looks like for somebody who has set nothing: open the review, set it, and press "Use this look for every reader".
It is saved as [`look`](file-formats.md#stepsjson) in `steps.json`. Then make the web folder again: one that is there already keeps its old look.

### More than one language

When [`languages`](file-formats.md#stepsjson) in `steps.json` names translations, the cover and the settings have a button for each. Changing it
keeps the step, the view and the ticks. A reader gets the language of the link (`?lang=de`), else the one they chose before, else the one of
their browser, else the one of the manual. Links that a reader shares lead to the language they read; a report of a problem comes in
the language of the manual and says which one was read.

A translation that nobody has checked (`"checked": true` is missing in its file) is only offered, never opened because of the browser alone. It says
on the cover and in the help that nobody has checked it, that a computer may have made it and that the original counts, and every warning has a link that shows it as it was
written. `make_web.mjs` says for each language how many texts have no translation yet: readers see those as they are written.

### One step in a page of your own

Under every step readers find "Share": the link to it, or the code for a web page. The code puts that one step into a page of
documentation, a blog or a wiki that takes HTML:

```html
<iframe src="https://example.com/turntable/?embed=1#step=turntable-030" title="Turntable, step 3" loading="lazy" allow="fullscreen"
  style="width: 100%; aspect-ratio: 4 / 3; border: 0"></iframe>
```

It is a still picture of the finished step with its name under it, until somebody clicks "Show this step". Only then it plays and can be
turned and zoomed; before that, the mouse wheel and a finger scroll your page as everywhere else. A click anywhere else, Escape or "Done"
lets go. "Open the manual" leads to the same step of the whole manual in a new tab, and a step with a warning says so. The model is loaded
when the frame comes into view, and nothing is stored in the reader's browser.

- It looks like the manual. `?embed=1&theme=dark` or `&theme=light` makes it fit your page.
- It speaks the language of the manual. `?embed=1&lang=de` shows a translation.
- Any size from 320 x 240 up works. Leave about 50 pixels of the height for the line under the picture.
- The address holds the id of the step, so it stays right when steps are put in before it. If the step is gone, the frame says so and leads to the manual.
- Say where the manual is, as [`address`](file-formats.md#stepsjson) in `steps.json`, and the link and the code carry that address, wherever they are copied.

If the frame stays empty, one of the two web sites forbids it. Your page must allow frames from the address of the manual (`frame-src` in its
`Content-Security-Policy`, if it has one). The server of the manual must not forbid being shown in other pages (`X-Frame-Options`, or `frame-ancestors`
in that policy). And a page with `https` shows no frame with `http`.

### Without internet, and as an app

In the settings a reader can press "Keep it" beside "Keep this manual on this device". The page then fetches all of the manual, says how
far it is, and from then on it opens without internet: in a workshop, in a cellar. "Remove" takes it off the device again. Before somebody
presses that button nothing of this is stored.

- With internet the web site comes first, always. If it does not answer within about three seconds, the page comes from the device, and a line at the
  top says which manual it is: the day of the newest entry in `changes`, or the day it was kept.
- When you put up a new version, a kept manual takes it over by itself the next time it is opened with internet. It never mixes two versions:
  until the new one is there as a whole, the old one stays.
- Several manuals on one web address are kept and removed one by one.
- Deleting the folder from the web site does not reach those who kept the manual: it goes on opening from their device, and the line at the top
  says that the web site does not have it any more. To withdraw a manual, put another page at its address, "this manual has moved" for example.
  A kept manual shows that page as soon as there is internet.
- It needs an `https` address (or the computer that serves the page), and all files of the folder. You may still change `index.html` and `steps.json`
  after the folder was made. If you add a picture to `data/pictures`, add its name to `files.json`, or it is missing without internet.
- A browser can throw away what it keeps when the device runs full, and some do so after weeks without a visit. Installed like an app it stays longest.

Browsers offer to install the folder like an app ("Add to home screen", "Install"). It then has an icon of its own and opens in a window of its own.
`--icon my-icon.png` sets that icon: a square png of at least 512 x 512 pixels without transparent places. Installing alone does not keep the
manual; the button in the settings does.

Do not upload the work folder itself: it holds your CAD export, your remarks and paths of your computer. Everybody who can open the page can
also save the 3D model from it. The page needs a web server; opened as a file from the disk it cannot load its data. `player.js`
names its licence and where its source is in the first line; leave that there, and if you changed the page, say where your source is.
