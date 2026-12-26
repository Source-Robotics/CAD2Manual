// Build the player into player/dist as static files.
//   npm --prefix player run build     one build
//   npm --prefix player run watch     build again on every change
// dist/ holds index.html, style.css and player.js (three.js bundled in, pinned in package.json; its licence stands at the end of
// the file, that of the page in the first line). It is not in the repository: "npm ci" builds it, and the server and the tools build it again when src/ is newer.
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

function copyStatic() {
  fs.mkdirSync(dist, { recursive: true });
  for (const f of ['index.html', 'style.css']) fs.copyFileSync(path.join(src, f), path.join(dist, f));
}

const options = {
  entryPoints: [path.join(src, 'main.js')],
  outfile: path.join(dist, 'player.js'),
  bundle: true,
  format: 'esm',
  target: ['es2022'],
  minify: !watch,
  sourcemap: true,
  legalComments: 'eof',
  banner: { js: '/*! CAD2Manual, the page that shows a manual. License: GPL-3.0. Source: https://github.com/Source-Robotics/CAD2Manual */' },
  footer: { js: `/*! three.js ${three}\n\n${threeLicence}\n*/` },
  define: { __THREE_VERSION__: JSON.stringify(three), __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  logLevel: 'info',
  plugins: [{ name: 'copy-static', setup(b) { b.onEnd(copyStatic); } }],
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  for (const f of ['index.html', 'style.css']) fs.watchFile(path.join(src, f), { interval: 300 }, copyStatic);
  console.log('watching ' + src);
} else {
  await build(options);
  const kb = (fs.statSync(path.join(dist, 'player.js')).size / 1024).toFixed(0);
  console.log(`built dist/player.js (${kb} kB, three ${three})`);
}
