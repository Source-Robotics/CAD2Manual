// Build the player into player/dist as static files.
//   npm --prefix player run build     one build
//   npm --prefix player run watch     build again on every change
// dist/ holds index.html, style.css and player.js (three.js bundled in, pinned in package.json; its licence stands at the end of
// the file, that of the page in the first line), lang/, what the page itself says in other languages (see src/lang.js), and what only the
// edition for readers uses: sw.js, the worker that hands out a manual that is
// kept on a device, and the icons of a manual that is installed like an app. It is not in the repository: "npm ci" builds it, and the server and the tools build it again when src/ is newer.
// The data (model.glb, parts.json, steps file) is NOT copied: serve.mjs maps it to /data/, and a
// static host needs a folder "data" next to index.html with the same layout as work/<name>/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, 'src');
const dist = path.join(here, 'dist');
const watch = process.argv.includes('--watch');
const { build, context } = await import('esbuild').catch(() => { console.error('build: the npm packages of the player are not installed. Run this once: npm --prefix player ci'); process.exit(1); });
const three = JSON.parse(fs.readFileSync(path.join(here, 'node_modules', 'three', 'package.json'), 'utf8')).version;
const threeLicence = fs.readFileSync(path.join(here, 'node_modules', 'three', 'LICENSE'), 'utf8').trim();

const tables = () => (fs.existsSync(path.join(src, 'lang')) ? fs.readdirSync(path.join(src, 'lang')).filter((f) => f.endsWith('.json')).sort() : []);
const STATIC = ['index.html', 'style.css', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', ...tables().map((f) => 'lang/' + f)];
function copyStatic() {
  fs.mkdirSync(path.join(dist, 'lang'), { recursive: true });
  for (const f of STATIC) fs.copyFileSync(path.join(src, f), path.join(dist, f));
  for (const f of fs.readdirSync(path.join(dist, 'lang'))) if (!STATIC.includes('lang/' + f)) fs.rmSync(path.join(dist, 'lang', f), { recursive: true, force: true });      // a language that is gone from src/
}

const common = { bundle: true, target: ['es2022'], minify: !watch, legalComments: 'eof', logLevel: 'info' };
const banner = (what) => ({ js: `/*! CAD2Manual, ${what}. License: GPL-3.0. Source: https://github.com/Source-Robotics/CAD2Manual */` });
const worker = { ...common, entryPoints: [path.join(src, 'sw.js')], outfile: path.join(dist, 'sw.js'), format: 'iife', banner: banner('the worker that shows a manual without internet') };
const options = {
  ...common,
  entryPoints: [path.join(src, 'main.js')],
  outfile: path.join(dist, 'player.js'),
  format: 'esm',
  sourcemap: true,
  banner: banner('the page that shows a manual'),
  footer: { js: `/*! three.js ${three}\n\n${threeLicence}\n*/` },
  define: { __UI_LANGUAGES__: JSON.stringify(tables().map((f) => f.slice(0, -5))), __THREE_VERSION__: JSON.stringify(three), __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  plugins: [{ name: 'copy-static', setup(b) { b.onEnd(copyStatic); } }],
};

if (watch) {
  for (const o of [worker, options]) await (await context(o)).watch();
  for (const f of STATIC) fs.watchFile(path.join(src, f), { interval: 300 }, copyStatic);
  console.log('watching ' + src);
} else {
  await build(worker);
  await build(options);
  const kb = (fs.statSync(path.join(dist, 'player.js')).size / 1024).toFixed(0);
  console.log(`built dist/player.js (${kb} kB, three ${three})`);
}
