// The browser the pictures, the video and the PDF are drawn with: the Chrome for Testing that playwright fetches, without a window.
// It is not part of "npm ci"; it is fetched once, a download of about 320 MB: npm --prefix tools run browser
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { npmIn } from '../player/serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// a browser kept inside the project is used when there is one, else the place playwright installs to
const local = path.join(here, '..', '.cache', 'ms-playwright');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(local)) process.env.PLAYWRIGHT_BROWSERS_PATH = local;

/** Start it. fail: takes one sentence that says what to install and does not return; without it that sentence is thrown. */
export async function launch(fail, { headless = true, args = [] } = {}) {
  const stop = fail || ((text) => { throw new Error(text); });
  let chromium;
  try { ({ chromium } = await import('playwright')); } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
    return stop(`the package playwright is not installed. Run this once: ${npmIn(here)}`);
  }
  try {
    return await chromium.launch({ channel: 'chromium', headless, args: ['--ignore-gpu-blocklist', '--enable-gpu', ...args] });
  } catch (e) {
    const text = String((e && e.message) || e);
    if (/Executable doesn't exist|playwright install(?!-deps)/.test(text) && !/install-deps/.test(text)) return stop(`the browser that draws the pictures is not installed. Run this once: ${npmIn(here, 'run browser')}`);
    if (/install-deps|missing dependencies/.test(text)) return stop(`the browser needs system libraries that are missing here. Run this once: ${npmIn(here, 'run browser-libs')}`);
    throw e;
  }
}
