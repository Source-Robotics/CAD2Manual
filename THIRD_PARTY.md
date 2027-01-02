# Third-party software

CAD2Manual itself is under the [GPL-3.0](LICENSE). This repository holds no code of others: `pip` and `npm` fetch the
libraries below when you install the tool, each under its own licence. The versions are the ones the tool was
developed and tested with. The licences were read from the installed packages, except where the text says otherwise.

## In the page you hand out

`npm --prefix player ci` makes `player/dist/`, the page that shows a manual. It contains one library:

| Library | Version | Licence | Used for |
|---|---|---|---|
| [three.js](https://threejs.org) | 0.188.0 | MIT | the 3D view; of its add-ons OrbitControls, GLTFLoader and the wide lines |

If you put a manual on a web site you hand out this page: the page is under the GPL-3.0, three.js in it under the MIT
licence. The licence text of three.js stands at the end of `player.js`; the first line of that file names the licence of the page
and where its source is. Leave both there. If you changed the page, say where the source of your version is. Your model, your
steps and the pictures, videos and PDFs you make are yours; the licence of the tool does not reach them.

## Python packages

| Package | Version | Licence | Used for |
|---|---|---|---|
| [cadquery-ocp](https://pypi.org/project/cadquery-ocp/) | 8.0.1.1.0 | Apache-2.0 | reading STEP files and meshing them; also writing the example and the STEP files of the tests |
| [Open CASCADE Technology](https://dev.opencascade.org) | 8.0.1, inside cadquery-ocp | LGPL-2.1 with the Open CASCADE exception (stated by the project; the package holds no file about it) | the geometry library behind cadquery-ocp |
| [NumPy](https://numpy.org) | 2.5.5 | BSD-3-Clause, with parts under 0BSD, MIT, Zlib and CC0-1.0 | arithmetic on meshes |
| [manifold3d](https://github.com/elalish/manifold) | 4.0.0 | Apache-2.0 | cutting solid bodies with each other: is the way in free |
| [pywin32](https://github.com/mhammond/pywin32) | 312, Windows only | PSF; the parts used here carry a BSD-style licence of their own | talking to SolidWorks (`tools/sw_extract.py`) |
| [PyMuPDF](https://github.com/pymupdf/PyMuPDF) | 2.3, optional | AGPL-3.0, or a commercial licence from Artifex | only `tools/print/check_pdf.py`, which checks a finished PDF. No other tool needs it |

`check_pdf.py` and `tools/test_print.mjs` also read the QR codes of a PDF when [zxing-cpp](https://github.com/zxing-cpp/zxing-cpp) (Apache-2.0) or
[opencv-python-headless](https://github.com/opencv/opencv-python) (Apache-2.0) is installed. `tools/test_video.mjs` reads those of a video with zxing-cpp. Neither is needed; without them they say that nobody read the codes.

cadquery-ocp and PyMuPDF bring further packages along, each under its own licence. CAD2Manual does not use them.

## Node packages

| Package | Version | Licence | Used for |
|---|---|---|---|
| [esbuild](https://esbuild.github.io) | 0.28.2 | MIT | bundles the player; no part of it ends up in the page |
| [Playwright](https://playwright.dev) | 1.66.1 | Apache-2.0 | drives the headless browser that draws the pictures, the video and the PDF, and runs the tests |
| [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) | 5.3.0 | GPL-3.0-or-later | fetches an `ffmpeg` program during `npm ci`; `tools/make_video.mjs` and `tools/make_clips.mjs` run it |
| [@ffprobe-installer/ffprobe](https://github.com/SavageCore/node-ffprobe-installer) | 2.1.2 | LGPL-2.1; the package with the Windows program, 5.1.0, GPL-3.0 | brings an `ffprobe` program; `tools/make_video.mjs` and `tools/make_clips.mjs` check the finished files with it |

These bring 19 small packages along under MIT, ISC, BSD and Apache-2.0; `tools/package-lock.json` lists them.

## Programs that are fetched or started, not linked

| Program | Licence | Used for |
|---|---|---|
| [FFmpeg](https://ffmpeg.org): `ffmpeg` 6.1.1 and `ffprobe`, static builds | GPL-3.0 (built with x264 and other GPL parts) | encoding and checking videos |
| [Chrome for Testing](https://developer.chrome.com/blog/chrome-for-testing) 161, fetched by `npm --prefix tools run browser` | Google's terms of service; built from [Chromium](https://www.chromium.org), which is BSD-3-Clause with parts under other licences | drawing the pictures, the video and the PDF, and the tests |
| [SolidWorks](https://www.solidworks.com) | commercial; you need your own licence | only for reading a `.SLDASM`, through its programming interface. A STEP file needs no CAD program |

Handing out the FFmpeg programs yourself (in an installer or a container, say) puts the duties of the GPL-3.0 for them on
you: their licence text and their source have to be available with them. This repository does not contain them.

## Does anything stand against the GPL-3.0?

No, as far as we can see (this is not legal advice):

- MIT, BSD, ISC, PSF and Apache-2.0 code may be combined with GPL-3.0 code. Apache-2.0 goes this way only: GPL-3.0 code
  cannot move into an Apache-2.0 project.
- The LGPL-2.1 of Open CASCADE lets a GPL program use the library.
- The AGPL-3.0 of PyMuPDF can be combined with the GPL-3.0 (section 13 of both). If you build a network service around
  `check_pdf.py`, the AGPL asks you to offer its users the source.
- FFmpeg, Chrome for Testing and SolidWorks are separate programs that the tools start or talk to. Chrome for Testing and
  SolidWorks are not free software; the planner and the page that shows a manual need neither.
