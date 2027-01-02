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

const PICTURES = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' };
/** Is it a png, jpg or webp inside, whatever its name says? A phone photo that was only renamed shows nowhere. */
const isPicture = (bytes) => { const head = bytes.subarray(0, 12).toString('latin1'); return head.startsWith('\x89PNG') || head.startsWith('\xff\xd8\xff') || (head.startsWith('RIFF') && head.endsWith('WEBP')); };
/** One of the owner's own pictures of a step ("pictures/<name>.jpg", beside the steps file) as a data: address, for a page that stands alone. */
export function pictureData(stepsPath, name) {
  const home = path.dirname(path.resolve(stepsPath)), file = path.resolve(home, name), type = PICTURES[path.extname(file).toLowerCase()];
  let bytes = null;
  if (type && file.startsWith(home + path.sep)) { try { bytes = fs.readFileSync(file); } catch { /* said below */ } }
  if (!bytes) throw new Error(`the picture "${name}" of a step cannot be read: it has to be a png, jpg or webp file in the folder of the manual, ${home}`);
  if (!isPicture(bytes)) throw new Error(`the picture "${name}" of a step is no png, jpg or webp inside, whatever its name says: open it and save it as jpg`);
  return `data:image/${type};base64,${bytes.toString('base64')}`;
}

/** The logo of a manual as a data: address: a png, jpg or webp file, or an svg. */
export function logoData(file) {
  if (!fs.existsSync(file)) throw new Error(`the logo ${file} does not exist`);
  const type = { ...PICTURES, '.svg': 'svg+xml' }[path.extname(file).toLowerCase()];
  let bytes = null;
  if (type) { try { bytes = fs.readFileSync(file); } catch { /* said below */ } }
  if (!bytes || !(type === 'svg+xml' ? /<svg[\s>]/.test(bytes.toString('utf8')) : isPicture(bytes))) throw new Error(`the logo ${file} cannot be read: it has to be a png, jpg, webp or svg file`);
  return `data:image/${type};base64,${bytes.toString('base64')}`;
}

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
