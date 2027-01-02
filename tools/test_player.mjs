// Interaction test of the web player: reading, keyboard, links, contents, orbit, phone layouts, review mode and saving
// through player/serve.mjs, steps without parts and "show", modules that continue a module, optional chapters, a step's own "up".
//
//   node tools/test_player.mjs [--from <work folder>] [--shots <dir>] [--keep] [--python <file>]
//
//   --from   a work folder with model/ (also --data). Without it the example turntable, built in .cache when it is not
//            there (about 15 s, needs the Python packages of requirements.txt; --python names the Python)
// The model is copied into .cache/player-test-<pid>, which is removed afterwards (--keep leaves it); the work folder is only
// read. The manual the test plays is a small one of its own, 14 steps cut out of that model (tests/example.mjs:
// sampleManual), so that every check knows what must be on the screen, whatever the model is.
// Exit code 1 if a check fails. --shots keeps screenshots of the states it visits.
import { wayLeft, buildPlan, makeState, evaluate, partsList, chapterNeeds, outMoment, insteadOf, coverView, coverNote } from '../player/src/plan.js';
import { modelOf } from '../player/src/edit.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer, listen, buildPlayer } from '../player/serve.mjs';
import { partName } from '../player/src/names.js';
import { launch } from './browser.mjs';
import { exampleManual, sampleManual, asPlanner } from './tests/example.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const fail = (text) => { console.error('test_player: ' + text); process.exit(1); };
const opt = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const given = opt('from') || opt('data');
let from, PARTS, sample;
try {
  from = given ? path.resolve(given) : exampleManual(opt('python'));
  PARTS = JSON.parse(fs.readFileSync(path.join(from, 'model', 'parts.json'), 'utf8'));
  sample = sampleManual(PARTS);
} catch (e) { fail(e.message); }
const why = buildPlayer((m) => console.log(m));
if (why) fail(why);
const data = path.join(project, '.cache', `player-test-${process.pid}`);
if (!process.argv.includes('--keep')) process.on('exit', () => { try { fs.rmSync(data, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });      // also after an error
fs.mkdirSync(path.join(data, 'model'), { recursive: true });
for (const f of ['model/model.glb', 'model/parts.json']) fs.copyFileSync(path.join(from, f), path.join(data, f));
fs.writeFileSync(path.join(data, 'steps.sample.json'), JSON.stringify(sample, null, 2) + '\n');
const NAMES = new Map(PARTS.units.map((u) => [u.id, partName(u.file)]));
/** "4 × M3x60": how a parts list writes n parts like the first one of an entry of a step of the sample. */
const row = (n, id, entry) => new RegExp(`${n} \u00d7\\s*${NAMES.get(sample.steps.find((x) => x.id === id).parts[entry].units[0]).replace(/[^\w ]/g, '\\$&')}`);
const shotsAt = process.argv.indexOf('--shots');
const out = shotsAt > 0 ? path.resolve(process.argv[shotsAt + 1]) : path.join(data, 'shots');
fs.mkdirSync(out, { recursive: true });
const NAME = 'steps.test.json';
const file = path.join(data, NAME);
fs.copyFileSync(path.join(data, 'steps.sample.json'), file);
console.log(`test data: the model of ${from}, copied into ${data}`);
const { server, url } = await listen(createServer({ data, log: (m) => console.log('  server: ' + m) }));
const browser = await launch(fail);
const results = [];
const ok = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, extra]); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const errors = [];
async function open(q, viewport = { width: 1440, height: 900 }, ctxOpt = {}, name = NAME) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, ...ctxOpt });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 409/.test(m.text())) errors.push(m.text()); });   // 409 is the refused save this test provokes
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', (r) => { if (r.status() >= 400 && r.status() !== 409) errors.push(r.status() + ' ' + r.url()); });
  // these checks save by hand; saving by itself and following the file have their own test, tools/test_edit.mjs
  await page.goto(url + '/?steps=data/' + name + q.replace('review=1', 'review=1&auto=0'));
  await page.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 120000 });
  return page;
}
const st = (page) => page.evaluate(() => window.__player.state());
const settled = (page) => page.waitForFunction(() => !window.__player.state().playing, null, { timeout: 20000 });
const txt = (page, sel) => page.locator(sel).textContent();
try {
  // ---------------------------------------------------------------- reader, desktop
  let page = await open('');
  // opened without a step: the first chapter's opening card is the cover
  const cover = await st(page);
  ok('opens on the first chapter\'s card, step 1 waiting behind it', cover.card === 'base' && cover.step === 0 && cover.playing === false && await page.locator('#chapterCard').isVisible() && (await txt(page, '#ccTitle')) === 'Base' && (await page.locator('#ccParts li').count()) === 3 && (await txt(page, '#ccParts')).includes('2 ×'));
  await page.screenshot({ path: path.join(out, 'cover_card.png') });
  await page.click('#ccGo');
  const t0 = Date.now();
  ok('loads and plays step 1', (await st(page)).step === 0 && (await st(page)).playing === true && (await st(page)).card === null);
  await settled(page);
  ok('first step settles', (await st(page)).t === 1, `after ${Date.now() - t0} ms`);
  ok('counter', (await txt(page, '#counter')) === '1 / 14');
  ok('hash set', (await page.evaluate(() => location.hash)) === '#step=base-010');
  ok('back disabled on first step', await page.locator('#prev').isDisabled());
  await page.keyboard.press('ArrowRight');
  ok('ArrowRight -> step 2', (await st(page)).step === 1 && (await page.evaluate(() => location.hash)) === '#step=base-020');
  const mid = await st(page);
  ok('animation is running', mid.playing === true && mid.t < 1, 't=' + mid.t.toFixed(3));
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(out, 'play_mid.png') });
  await settled(page);
  await page.click('#next');
  ok('Next button -> step 3', (await st(page)).step === 2);
  await page.click('#prev');
  ok('Back button -> step 2', (await st(page)).step === 1);
  await settled(page);
  await page.click('#replay');
  ok('Replay restarts the step', (await st(page)).playing === true && (await st(page)).step === 1);
  await page.keyboard.press('End');
  ok('End -> last step', (await st(page)).step === 13 && await page.locator('#next').isDisabled());
  await page.evaluate(() => { location.hash = '#step=top-040'; });
  await page.waitForFunction(() => window.__player.state().id === 'top-040', null, { timeout: 15000 });
  ok('hash change on open page -> top-040', (await txt(page, '#counter')) === '11 / 14' && (await txt(page, '#title')) === 'Mount the table');
  await settled(page);
  // contents drawer
  await page.click('#menuBtn');
  ok('drawer opens', await page.locator('#drawer').isVisible());
  const chapters = await page.locator('#toc h3').allTextContents();
  ok('chapters listed', chapters.join('|') === 'Base|Drive motor module|Top', chapters.join('|'));
  ok('14 steps listed', (await page.locator('#toc ol button').count()) === 14);
  await page.screenshot({ path: path.join(out, 'drawer.png') });
  await page.locator('#toc ol button', { hasText: 'Close the lid' }).click();
  ok('drawer step click -> mod-030, drawer closed', (await st(page)).id === 'mod-030' && !(await page.locator('#drawer').isVisible()));
  await settled(page);
  await page.keyboard.press('m');
  await page.keyboard.press('Escape');
  ok('m opens, Escape closes', !(await page.locator('#drawer').isVisible()));
  const ring = await page.evaluate(() => { const b = document.querySelector('#menuBtn'); return { focus: document.activeElement === b, outline: getComputedStyle(b).outlineStyle }; });
  ok('after Escape the menu button has the focus back but no focus ring', ring.focus && ring.outline === 'none', JSON.stringify(ring));
  await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
  ok('the focus ring is back when the button is reached with the keyboard', (await page.evaluate(() => getComputedStyle(document.querySelector('#menuBtn')).outlineStyle)) !== 'none');
  await page.evaluate(() => document.activeElement.blur());
  ok('home and fullscreen buttons are on the 3D view', await page.locator('#homeBtn').isVisible() && await page.locator('#fsBtn').isVisible());
  await page.click('#fsBtn');
  await page.waitForTimeout(400);
  const fsOn = await page.evaluate(() => ({ fs: !!document.fullscreenElement, pressed: document.querySelector('#fsBtn').getAttribute('aria-pressed') }));
  await page.keyboard.press('f');
  await page.waitForTimeout(400);
  const fsOff = await page.evaluate(() => ({ fs: !!document.fullscreenElement, pressed: document.querySelector('#fsBtn').getAttribute('aria-pressed') }));
  ok('fullscreen button fills the screen, F leaves it again', fsOn.fs && fsOn.pressed === 'true' && !fsOff.fs && fsOff.pressed === 'false', JSON.stringify([fsOn, fsOff]));
  // parts list
  const rows = await page.locator('#parts li').allTextContents();
  ok('parts list grouped with counts', rows.length === 2 && row(1, 'mod-030', 0).test(rows[0]) && row(4, 'mod-030', 1).test(rows[1]), JSON.stringify(rows));
  const thumbs = await page.locator('#parts img').evaluateAll((l) => l.map((i) => i.naturalWidth + 'x' + i.naturalHeight + ':' + i.src.length));
  ok('thumbnails rendered', thumbs.every((t) => t.startsWith('168x168') && +t.split(':')[1] > 1500), thumbs.join(' '));
  ok('tool shown', (await txt(page, '#tools')).includes('2.5 mm hex key'));
  // orbit, reset
  const box = await page.locator('#gl').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const before = await page.evaluate(() => document.querySelector('#gl').toDataURL().length);
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 160, cy + 40, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(150);
  ok('drag orbits: reset button appears', (await st(page)).userCam === true && await page.locator('#resetView').isVisible());
  await page.screenshot({ path: path.join(out, 'orbited.png') });
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(out, 'zoomed.png') });
  await page.click('#resetView');
  await page.waitForTimeout(700);
  ok('reset view', (await st(page)).userCam === false && !(await page.locator('#resetView').isVisible()));
  await page.screenshot({ path: path.join(out, 'reset.png') });
  // tap names a part
  const spot = await page.evaluate(() => {             // a place where the id buffer says there is a part
    const c = document.querySelector('#gl');
    for (let y = 40; y < c.clientHeight; y += 23) for (let x = 40; x < c.clientWidth; x += 23) { const id = window.__player.unitAt(x, y); if (id) return { x, y, id }; }
    return null;
  });
  await page.mouse.click(box.x + spot.x, box.y + spot.y);
  await page.waitForTimeout(100);
  const picked = await page.locator('#pickInfo').isVisible() ? await txt(page, '#pickInfo') : '(nothing)';
  ok('click on the model names the part under the pointer', picked.includes(NAMES.get(spot.id)), `${spot.id} -> "${picked}"`);
  await page.mouse.click(box.x + 8, box.y + box.height - 8);
  ok('click on the background clears it', !(await page.locator('#pickInfo').isVisible()));
  ok('reader: no review panel', !(await page.locator('#review').isVisible()) && !(await page.locator('#rvBar').isVisible()));
  await page.click('#homeBtn');
  ok('home button: back to step 1 and its chapter card', (await st(page)).step === 0 && (await st(page)).card === 'base');
  await page.keyboard.press('Escape');
  ok('Escape closes the card and the step plays', (await st(page)).card === null && (await st(page)).playing === true);
  await page.close();

  // ---------------------------------------------------------------- the owner's own pictures of a step, and web pages it names
  const pics = structuredClone(sample);
  const withPics = pics.steps.find((s) => s.id === 'base-020'), onePic = pics.steps.find((s) => s.id === 'base-030');
  withPics.pictures = [{ file: 'pictures/a joint.png', text: 'The solder joint' }, { file: 'pictures/not there.jpg', text: 'Gone' }, { file: 'pictures/deep/two.png', text: '' }, { file: '//example.invalid/x.png', text: 'Elsewhere' }, { file: 'pictures/../../steps.json', text: 'Above' }];
  onePic.pictures = [{ file: 'pictures/deep/two.png', text: 'Only one' }];
  withPics.links = [{ url: 'https://example.com/driver?a=1&b=2', text: 'Set up the driver' }, { url: 'http://example.com/plain/' }, { url: 'javascript:alert(1)', text: 'A script' }, { url: 'example.com', text: 'No scheme' }, { url: 'https://example.com/a b', text: 'A space' }, 'https://example.com'];
  fs.writeFileSync(path.join(data, 'steps.pics.json'), JSON.stringify(pics, null, 2) + '\n');
  fs.mkdirSync(path.join(data, 'pictures', 'deep'), { recursive: true });
  const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8Dwn4EIAAAyCgN9T6lEAAAAAElFTkSuQmCC', 'base64');
  for (const f of ['a joint.png', 'deep/two.png']) fs.writeFileSync(path.join(data, 'pictures', ...f.split('/')), dot);
  const errorsPics = errors.length;
  page = await open('#step=base-020', undefined, undefined, 'steps.pics.json');
  await settled(page);
  await page.waitForFunction(() => document.querySelector('#photos .gone'));
  const loaded = await page.evaluate(() => [...document.querySelectorAll('#photos img')].map((i) => i.complete && i.naturalWidth > 0));
  const shownPics = await page.locator('#photos li').allTextContents();
  ok('pictures: shown with their texts, from a name with a space and from a folder below', loaded.join() === 'true,true' && shownPics[0] === 'The solder joint' && shownPics[2] === '', JSON.stringify([loaded, shownPics]));
  ok('pictures: a missing one is named', shownPics[1] === 'This picture is missing: pictures/not there.jpg', shownPics[1]);
  ok('pictures: tools get them too', (await page.evaluate(() => window.__player.describe(window.__player.state().step).pictures.map((p) => p.file))).join('|') === withPics.pictures.slice(0, 3).map((p) => p.file).join('|'));
  ok('pictures: a name that leads out of the folder is no picture', shownPics.length === 3, String(shownPics.length));
  const links = await page.locator('#links a').evaluateAll((l) => l.map((a) => [a.textContent, a.getAttribute('href'), a.target, a.rel, a.title]));
  ok('links: a web page opens beside the manual; what is no web address is no link', await page.locator('#links').isVisible() && JSON.stringify(links) === JSON.stringify([['Set up the driver', 'https://example.com/driver?a=1&b=2', '_blank', 'noopener', 'example.com/driver?a=1&b=2'], ['example.com/plain', 'http://example.com/plain/', '_blank', 'noopener', 'example.com/plain']]), JSON.stringify(links));
  const told = await page.evaluate(() => { const P = window.__player, i = P.state().step; return [P.describe(i).links, P.steps()[i].words.links, P.describe(i + 1).links, P.steps()[i + 1].words.links]; });
  ok('links: tools get them too, and count them as words to read', JSON.stringify(told) === JSON.stringify([[{ url: 'https://example.com/driver?a=1&b=2', text: 'Set up the driver', address: 'example.com/driver?a=1&b=2' }, { url: 'http://example.com/plain/', text: 'example.com/plain', address: 'example.com/plain' }], 7, [], 0]), JSON.stringify(told));
  await page.screenshot({ path: path.join(out, 'own_pictures.png') });
  ok('pictures: nothing lies over the page before a click', !(await page.locator('#photoView').isVisible()));
  await page.locator('#photos button').first().click();
  ok('pictures: a click shows it large, with its text', await page.locator('#photoView').isVisible() && (await txt(page, '#pvText')) === 'The solder joint' && await page.evaluate(() => document.activeElement.id) === 'pvClose');
  await page.screenshot({ path: path.join(out, 'own_picture_large.png') });
  await page.keyboard.press('ArrowLeft');
  ok('pictures: the arrow keys turn to the other pictures, not to another step', (await st(page)).id === 'base-020' && (await page.locator('#pvImg').getAttribute('src')).endsWith('deep/two.png'));
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  ok('pictures: Tab stays on its buttons', await page.evaluate(() => !!document.activeElement.closest('#photoView')));
  await page.keyboard.press('Escape');
  ok('pictures: Escape closes it, the focus goes back', !(await page.locator('#photoView').isVisible()) && await page.evaluate(() => !!document.activeElement.closest('#photos')));
  await page.locator('#photos button').first().click();
  await page.mouse.click(300, 200);
  ok('pictures: a click beside the picture closes it', !(await page.locator('#photoView').isVisible()));
  await page.keyboard.press('ArrowRight');
  await settled(page);
  await page.locator('#photos button').first().click();
  ok('pictures: a step with one picture has no buttons to turn', (await st(page)).id === 'base-030' && !(await page.locator('#pvPrev').isVisible()) && !(await page.locator('#pvNext').isVisible()) && (await txt(page, '#pvText')) === 'Only one');
  await page.click('#pvClose');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await settled(page);
  ok('pictures: a step without any shows none', (await st(page)).id === 'base-010' && !(await page.locator('#photos').isVisible()));
  ok('links: nor does a step without links', !(await page.locator('#links').isVisible()) && (await page.locator('#links a').count()) === 0);
  await page.context().close();
  // a step with nothing to show in 3D: its first picture takes that place, the others stay in the panel
  const prep = structuredClone(sample);
  prep.chapters.unshift({ id: 'prep', title: 'Before you start', context: [] });
  prep.steps.unshift(...[[['a joint.png', 'deep/two.png'], 'prep-010'], [['not there.jpg'], 'prep-020'], [[], 'prep-030']].map(([files, id]) => ({ id, chapter: 'prep', title: 'Print the parts', text: 'All of them.', parts: [], camera: { dir: [1, 1, 1], fit: null }, tools: [], notes: [], status: 'proposed', flags: [], pictures: files.map((x) => ({ file: 'pictures/' + x, text: x })) })));
  fs.writeFileSync(path.join(data, 'steps.prep.json'), JSON.stringify(prep, null, 2) + '\n');
  page = await open('#step=prep-010', undefined, undefined, 'steps.prep.json');
  await page.waitForFunction(() => { const i = document.querySelector('#stagePhoto img'); return i.complete && i.naturalWidth > 0; });
  ok('a step with nothing in 3D shows its first picture there, the others in the panel', await page.locator('#stagePhoto').isVisible() && (await txt(page, '#stagePhoto span')) === 'a joint.png' && (await page.locator('#photos li').allTextContents()).join() === 'deep/two.png');
  await page.click('#stagePhoto');
  ok('a click on it shows it large, and the arrows turn to the others', (await txt(page, '#pvText')) === 'a joint.png' && await page.locator('#pvNext').isVisible());
  await page.click('#pvNext');
  ok('the second one of that step is the one in the panel', (await txt(page, '#pvText')) === 'deep/two.png');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('#photos .gone'));
  ok('a picture that is missing is named in the panel, and nothing broken is left in the 3D area', (await st(page)).id === 'prep-020' && !(await page.locator('#stagePhoto').isVisible()));
  await page.keyboard.press('ArrowRight');
  ok('without a picture there is none', (await st(page)).id === 'prep-030' && !(await page.locator('#stagePhoto').isVisible()));
  await page.keyboard.press('ArrowRight');
  await settled(page);
  ok('a step with parts shows the parts', (await st(page)).chapter !== 'prep' && !(await page.locator('#stagePhoto').isVisible()));
  await page.context().close();
  // ---------------------------------------------------------------- a phone: the text goes on below what is seen, and the back button
  const warned = structuredClone(pics);
  warned.steps.find((s) => s.id === 'base-020').notes = [{ kind: 'warning', text: 'Keep your fingers out of the press.', source: 'owner', confirmed: true }];
  fs.writeFileSync(path.join(data, 'steps.warn.json'), JSON.stringify(warned, null, 2) + '\n');
  const phoneMore = await open('#step=base-020', { width: 390, height: 844 }, { isMobile: true, hasTouch: true }, 'steps.warn.json');
  await settled(phoneMore);
  const more = () => phoneMore.evaluate(() => {
    const m = document.querySelector('#more'), p = document.querySelector('#panelScroll'), r = p.getBoundingClientRect(), w = document.querySelector('#notes li.warning').getBoundingClientRect();
    return { shown: !m.hidden, text: m.textContent.trim(), warn: m.classList.contains('warn'), rest: Math.round(p.scrollHeight - p.clientHeight - p.scrollTop), seen: w.top >= r.top - 1 && w.top < r.bottom - 24 };
  });
  const m0 = await more();
  ok('phone: a warning below the visible text is announced at the lower edge of the text', m0.shown && m0.warn && m0.text === 'Warning below' && !m0.seen && m0.rest > 24, JSON.stringify(m0));
  await phoneMore.locator('#moreBtn').tap();
  await phoneMore.waitForFunction(() => { const r = document.querySelector('#panelScroll').getBoundingClientRect(), w = document.querySelector('#notes li.warning').getBoundingClientRect(), m = document.querySelector('#more'); return w.top >= r.top - 1 && w.top < r.bottom - 24 && !m.classList.contains('warn'); }, null, { timeout: 5000 }).catch(() => {});      // the page moves there, and says so a frame later
  const m1 = await more();
  ok('phone: a tap on it brings the warning into view, and it speaks of no warning any more', m1.seen && !m1.warn, JSON.stringify(m1));
  await phoneMore.evaluate(() => { document.querySelector('#panelScroll').scrollTop = 1e6; });
  await phoneMore.waitForFunction(() => document.querySelector('#more').hidden, null, { timeout: 5000 });
  ok('phone: at the end of the text it is gone', (await more()).rest <= 24);
  const here = phoneMore.url(), depth = () => phoneMore.evaluate(() => (window.navigation ? window.navigation.currentEntry.index : -1)), d0 = await depth();
  await phoneMore.evaluate(() => { document.querySelector('#panelScroll').scrollTop = 0; });
  await phoneMore.locator('#photos button').first().scrollIntoViewIfNeeded();
  await phoneMore.locator('#photos button').first().tap();
  await phoneMore.waitForFunction(() => !document.querySelector('#photoView').hidden);
  const d1 = await depth();
  await phoneMore.goBack();
  await phoneMore.waitForFunction(() => document.querySelector('#photoView').hidden, null, { timeout: 5000 });
  ok('phone: the back button closes a large picture and stays in the manual', phoneMore.url() === here && (await st(phoneMore)).id === 'base-020' && d1 === d0 + 1 && await depth() === d0, JSON.stringify([d0, d1, await depth(), phoneMore.url()]));
  await phoneMore.locator('#photos button').first().tap();
  await phoneMore.locator('#pvClose').tap();
  await phoneMore.waitForFunction((d) => document.querySelector('#photoView').hidden && window.navigation.currentEntry.index === d, d0, { timeout: 5000 });
  ok('phone: a picture closed on the page leaves nothing in the way of the back button', await depth() === d0 && phoneMore.url() === here);
  await phoneMore.locator('#menuBtn').tap();
  await phoneMore.waitForFunction(() => !document.querySelector('#drawer').hidden);
  await phoneMore.goBack();
  await phoneMore.waitForFunction(() => document.querySelector('#drawer').hidden, null, { timeout: 5000 });
  ok('phone: the back button closes the contents', (await st(phoneMore)).id === 'base-020' && phoneMore.url() === here && await depth() === d0);
  await phoneMore.locator('#menuBtn').tap();
  await phoneMore.locator('#toc ol button[data-id="base-030"]').tap();
  await phoneMore.waitForFunction((d) => window.__player.state().id === 'base-030' && document.querySelector('#drawer').hidden && window.navigation.currentEntry.index === d, d0, { timeout: 5000 });
  await phoneMore.waitForTimeout(300);      // a late event of the step back would show here
  ok('phone: a step chosen in the contents keeps its address when they close', /#step=base-030$/.test(phoneMore.url()) && (await st(phoneMore)).id === 'base-030', phoneMore.url());
  await phoneMore.locator('#setBtn').tap();
  await phoneMore.waitForFunction(() => !document.querySelector('#settings').hidden);
  await phoneMore.goBack();
  await phoneMore.waitForFunction(() => document.querySelector('#settings').hidden, null, { timeout: 5000 });
  ok('phone: the back button closes the settings, and the step stays', /#step=base-030$/.test(phoneMore.url()) && (await st(phoneMore)).id === 'base-030' && await depth() === d0);
  await phoneMore.locator('#setBtn').tap();
  await phoneMore.waitForFunction(() => !document.querySelector('#settings').hidden);
  await phoneMore.locator('#prev').tap();
  const d2 = await depth();
  await phoneMore.reload();
  await phoneMore.waitForFunction((d) => window.__player && window.__player.ready && window.navigation.currentEntry.index === d, d0, { timeout: 15000 }).catch(() => {});
  await phoneMore.waitForTimeout(300);
  ok('phone: loaded again with the settings open, their entry goes too: the back button does not lead to the step of that time', d2 === d0 + 1 && await depth() === d0 && /#step=base-020$/.test(phoneMore.url()) && (await st(phoneMore)).id === 'base-020', JSON.stringify([d0, d2, await depth(), phoneMore.url()]));
  await phoneMore.locator('#next').tap();
  await phoneMore.locator('#menuBtn').tap();
  await phoneMore.locator('#toc h3 > button').nth(1).tap();
  await phoneMore.waitForFunction((d) => !document.querySelector('#chapterCard').hidden && document.querySelector('#drawer').hidden && window.navigation.currentEntry.index === d + 1, d0, { timeout: 5000 });      // the entry of the contents is the card's now
  await phoneMore.waitForTimeout(400);      // the step back of the page's own has arrived at an entry with another address
  ok('phone: a chapter opened from the contents keeps its card when they close', await phoneMore.locator('#chapterCard').isVisible() && await depth() === d0 + 1, String(await depth() - d0));
  await phoneMore.goBack();
  await phoneMore.waitForFunction(() => document.querySelector('#chapterCard').hidden, null, { timeout: 5000 });
  ok('phone: the back button closes a card the reader opened, and the step stays', (await st(phoneMore)).id === 'base-030' && await depth() === d0);
  await phoneMore.locator('#helpBtn').tap();
  await phoneMore.waitForFunction(() => !document.querySelector('#chapterCard').hidden);
  await phoneMore.locator('#ccGo').tap();
  await phoneMore.waitForFunction((d) => document.querySelector('#chapterCard').hidden && window.navigation.currentEntry.index === d, d0, { timeout: 5000 });
  ok('phone: the help closed with its button leaves nothing in the way of the back button', await depth() === d0 && (await st(phoneMore)).id === 'base-030');
  for (let k = 0; k < 12 && !(await phoneMore.locator('#chapterCard').isVisible()); k++) { await phoneMore.locator('#next').tap(); await phoneMore.waitForTimeout(200); }      // on to the next chapter
  ok('phone: the card the page shows before a chapter takes no place in the history', await phoneMore.locator('#chapterCard').isVisible() && !!(await st(phoneMore)).card && await depth() === d0, JSON.stringify([(await st(phoneMore)).card, await depth() - d0]));
  await phoneMore.context().close();
  const phonePics = await open('#step=base-020', { width: 390, height: 844 }, { isMobile: true, hasTouch: true }, 'steps.pics.json');
  await settled(phonePics);
  await phonePics.locator('#photos button').first().scrollIntoViewIfNeeded();
  await phonePics.locator('#photos button').first().tap();
  const wide = await phonePics.evaluate(() => { const b = document.querySelector('#photoView').getBoundingClientRect(); return { w: b.width, h: b.height, page: document.documentElement.scrollWidth }; });
  ok('pictures: on a phone the large one covers the screen and nothing is wider than it', wide.w === 390 && wide.h >= 800 && wide.page <= 390, JSON.stringify(wide));
  await phonePics.locator('#pvClose').tap();
  await phonePics.evaluate(() => { document.querySelector('#panelScroll').scrollTop = 1e6; });
  const low = await phonePics.evaluate(() => document.querySelector('#panelScroll').scrollTop);
  await phonePics.locator('#next').tap();
  const high = await phonePics.evaluate(() => { const p = document.querySelector('#panelScroll'); return { at: p.scrollTop, whole: document.querySelector('#title').getBoundingClientRect().top >= p.getBoundingClientRect().top }; });
  ok('on a phone the next step opens at its title, also after the text was scrolled', low > 20 && (await st(phonePics)).id === 'base-030' && high.at === 0 && high.whole, JSON.stringify({ low, ...high }));
  await phonePics.context().close();
  const loud = errors.splice(errorsPics);                 // the missing picture is asked for, and nothing else goes wrong
  ok('pictures: no other error', loud.length > 0 && loud.every((e) => /404/.test(e)), loud.filter((e) => !/404/.test(e)).join(' | '));

  // ---------------------------------------------------------------- phone
  page = await open('#step=top-020', { width: 390, height: 844 }, { deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await settled(page);
  const sb = await page.locator('#stage').boundingBox();
  const nb = await page.locator('#next').boundingBox();
  const line = await page.locator('#manualState').boundingBox(), view = sb.height + (line ? line.height : 0);      // the line about proposals is gone once the steps are approved
  ok('phone: 3D view keeps most of the screen', view / 844 >= 0.55, `stage ${Math.round(view)} of 844 px = ${(view / 8.44).toFixed(0)}%`);
  ok('phone: Next is on screen and thumb-sized', nb.y + nb.height <= 844 && nb.height >= 44, `y ${Math.round(nb.y)}..${Math.round(nb.y + nb.height)}`);
  ok('phone: opened at the hash step', (await st(page)).id === 'top-020');
  await page.locator('#next').tap();
  ok('phone: tap Next', (await st(page)).id === 'top-030');
  await settled(page);
  await page.locator('#menuBtn').tap();
  await page.screenshot({ path: path.join(out, 'phone_drawer.png') });
  await page.locator('#drawerClose').tap();
  const info = await page.evaluate(() => window.__player.info());
  ok('phone: canvas at device pixels (ratio capped at 2)', info.canvas[0] === 780, JSON.stringify(info.canvas) + ' buffer ' + JSON.stringify(info.buffer));
  await page.screenshot({ path: path.join(out, 'phone.png') });
  await page.close();
  // step with notes on a phone: do the controls stay reachable?
  page = await open('#step=top-060', { width: 360, height: 640 }, { deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await settled(page);
  const sb2 = await page.locator('#stage').boundingBox();
  const nb2 = await page.locator('#next').boundingBox();
  ok('small phone 360x640, step with 3 parts and a warning: view >= 50%, Next on screen', sb2.height / 640 >= 0.5 && nb2.y + nb2.height <= 640, `stage ${(sb2.height / 6.4).toFixed(0)}%`);
  await page.screenshot({ path: path.join(out, 'phone_small_notes.png') });
  await page.close();
  // phone on its side
  page = await open('#step=top-050', { width: 844, height: 390 }, { deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await settled(page);
  await page.screenshot({ path: path.join(out, 'phone_landscape.png') });
  const nb3 = await page.locator('#next').boundingBox();
  ok('phone landscape: Next on screen', nb3.y + nb3.height <= 390 && nb3.x + nb3.width <= 844);
  // a small phone on its side, and a tool with a long name
  await page.setViewportSize({ width: 568, height: 320 });
  const navRow = await page.evaluate(() => { const nav = document.querySelector('#nav').getBoundingClientRect(); return ['#prev', '#replay', '#next'].map((q) => { const b = document.querySelector(q), r = b.getBoundingClientRect(); return r.right <= nav.right + 0.5 && b.scrollWidth <= b.clientWidth && r.width >= 44; }); });
  ok('small phone landscape: Back, Replay and Next fit into their row', navRow.every(Boolean), navRow.join());
  const longTool = await page.evaluate(() => { const s = document.createElement('span'); s.textContent = 'cross-head screwdriver, shaft 2.5 mm or thinner, at least 40 mm long, magnetic tip'; document.querySelector('#tools').append(s);
    const p = document.querySelector('#panelScroll'), r = { wide: p.scrollWidth - p.clientWidth, rows: Math.round(s.getBoundingClientRect().height) }; s.remove(); return r; });
  ok('a tool with a long name wraps instead of running out of the panel', longTool.wide <= 0 && longTool.rows > 30, JSON.stringify(longTool));
  await page.close();

  // ---------------------------------------------------------------- review with the real server
  const orig = fs.readFileSync(file, 'utf8');
  page = await open('&review=1#step=base-020');
  await settled(page);
  ok('review: panel and save bar shown, server detected', await page.locator('#review').isVisible() && (await st(page)).canSave === true && (await txt(page, '#rvSave')) === 'Save');
  ok('review: why and flags shown', (await txt(page, '#rvWhy')).startsWith('Why: Concentric mate') && (await page.locator('#rvFlags li').count()) === 1);
  ok('review: problems listed', (await txt(page, '#rvProblems summary')).includes('1 problem'));
  await page.fill('#rvTitle', 'Press in the lower bearing');
  await page.fill('#rvText', 'From below, narrow side first.');
  ok('review: edits show at once', (await txt(page, '#title')) === 'Press in the lower bearing' && (await txt(page, '#text')) === 'From below, narrow side first.');
  await page.click('#rvApprove');
  ok('review: approve', (await txt(page, '#rvStatus')).includes('approved') && (await txt(page, '#rvApprove')) === 'Back to proposed');
  const b2 = await page.locator('#gl').boundingBox();
  await page.mouse.move(b2.x + 400, b2.y + 400); await page.mouse.down(); await page.mouse.move(b2.x + 640, b2.y + 300, { steps: 8 }); await page.mouse.up();
  await page.click('#rvView');
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(out, 'review_newview.png') });
  await page.click('#rvDown');
  ok('review: move down -> now step 3', (await st(page)).step === 2 && (await st(page)).id === 'base-020');
  await page.locator('#notes input[type=checkbox]').check();
  ok('review: unsaved state shown', (await txt(page, '#rvMsg')) === 'Unsaved changes' && (await st(page)).changed === true);
  await page.click('#rvSave');
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const s2 = saved.steps.find((s) => s.id === 'base-020');
  ok('save: file on disk has the edits', s2.title === 'Press in the lower bearing' && s2.text === 'From below, narrow side first.' && s2.status === 'approved' && s2.notes[0].confirmed === true);
  ok('save: the edited fields are recorded in "edited"', JSON.stringify(s2.edited) === '["title","text","camera","notes"]', JSON.stringify(s2.edited));
  ok('save: order changed on disk', saved.steps[1].id === 'base-030' && saved.steps[2].id === 'base-020');
  const od = JSON.parse(orig).steps.find((s) => s.id === 'base-020').camera.dir;
  ok('save: camera.dir replaced by the orbited view', JSON.stringify(s2.camera.dir) !== JSON.stringify(od) && Math.abs(Math.hypot(...s2.camera.dir) - 1) < 0.01 && s2.camera.fit === null, JSON.stringify(od) + ' -> ' + JSON.stringify(s2.camera.dir));
  ok('save: one backup with the previous content', fs.readFileSync(file + '.bak', 'utf8') === orig && fs.readdirSync(data).filter((f) => f.startsWith(NAME + '.')).join() === NAME + '.bak');
  ok('save: untouched steps survive byte for byte', JSON.stringify(saved.steps.find((s) => s.id === 'top-050')) === JSON.stringify(JSON.parse(orig).steps.find((s) => s.id === 'top-050')));
  // second save: backup is replaced, still one
  const first = fs.readFileSync(file, 'utf8');
  await page.fill('#rvTitle', 'Press in the lower bearing (2)');
  await page.click('#rvSave');
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent) && !window.__player.state().changed, null, { timeout: 15000 });
  ok('second save: backup is the first save, still one backup', fs.readFileSync(file + '.bak', 'utf8') === first && fs.readdirSync(data).filter((f) => f.startsWith(NAME + '.')).join() === NAME + '.bak');
  // someone else rewrites the file: the next save is refused
  await new Promise((r) => setTimeout(r, 30));
  const other = JSON.parse(fs.readFileSync(file, 'utf8')); other.steps[0].title = 'Planner was here';
  fs.writeFileSync(file, JSON.stringify(other, null, 1));
  await page.fill('#rvTitle', 'My edit');
  await page.click('#rvSave');
  await page.waitForFunction(() => /Not saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  ok('conflict: save refused when the file changed on disk', JSON.parse(fs.readFileSync(file, 'utf8')).steps[0].title === 'Planner was here', await txt(page, '#rvMsg'));
  await page.screenshot({ path: path.join(out, 'review_conflict.png') });
  await page.locator('#rvMsg button').click();
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  ok('conflict: "Overwrite anyway" saves', JSON.parse(fs.readFileSync(file, 'utf8')).steps.find((s) => s.id === 'base-020').title === 'My edit');
  // the saved file loads again and shows the saved view
  await page.reload();
  await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 });
  ok('saved file loads again', (await txt(page, '#title')) === 'My edit' && (await txt(page, '#counter')) === '3 / 14');
  await page.close();
  // traversal and junk are refused
  const bad1 = await fetch(url + '/api/steps?path=data/../../evil.json', { method: 'PUT', body: '{"chapters":[],"steps":[]}' });
  const bad2 = await fetch(url + '/api/steps?path=data/' + NAME, { method: 'PUT', body: 'not json' });
  const bad3 = await fetch(url + '/data/..%2f..%2fpackage.json');
  ok('server refuses path traversal and junk', bad1.status === 400 && bad2.status === 400 && bad3.status >= 400, [bad1.status, bad2.status, bad3.status].join(' '));
  // no tool picks a manual by itself: without --data the server and the capture tool stop with one line
  const run = (script, args) => { const r = spawnSync(process.execPath, [path.join(project, script), ...args], { encoding: 'utf8', timeout: 240000 }); return { code: r.status, err: (r.stderr || '').trim(), out: (r.stdout || '').trim() }; };
  const noData = [run('player/serve.mjs', []), run('tools/capture.mjs', []), run('player/serve.mjs', ['--data', path.join(data, 'nothing-here')])];
  ok('server and capture tool: --data is required, the error is one clear line', noData.every((r) => r.code === 1 && r.out === '' && r.err.split('\n').length === 1) && /^serve: say which manual: --data/.test(noData[0].err) && /^capture: say which manual: --data/.test(noData[1].err) && /does not exist$/.test(noData[2].err), JSON.stringify(noData));
  const odd = [['--step', '5'], ['--view=1,0,0'], ['5']].map((x) => run('tools/capture.mjs', ['--data', data, ...x]));
  ok('capture tool: an option it does not know stops it with one line', odd.every((r) => r.code === 1 && r.out === '' && r.err.split('\n').length === 1) && /--only <number>/.test(odd[0].err) && /with a space/.test(odd[1].err) && /"5" is not an option/.test(odd[2].err), JSON.stringify(odd));
  const taken = run('player/serve.mjs', ['--data', data, '--steps', 'steps.sample.json', '--port', new URL(url).port]);
  const serveSrc = fs.readFileSync(path.join(project, 'player', 'serve.mjs'), 'utf8'), captureSrc = fs.readFileSync(path.join(project, 'tools', 'capture.mjs'), 'utf8');
  ok('server: a port that is taken is said in one line; the default port is 8130, and no tool picks a work folder by itself',
    taken.code === 1 && /^serve: port \d+ is taken/.test(taken.err) && taken.err.split('\n').length === 1 && /o\.port \?\? '8130'/.test(serveSrc) && !/'work'/.test(serveSrc + captureSrc), JSON.stringify(taken));
  fs.writeFileSync(file, orig); fs.rmSync(file + '.bak', { force: true });

  // ================================================================ doubts, questions and answers
  // steps.r2.json: the sample with serious flags, a questions and an answers file and fields the
  // player does not know. base-040 is approved and carries a serious flag that must therefore stay out of the reader view.
  const R2 = 'steps.r2.json';
  const r2 = structuredClone(sample);
  const stepOf = (doc, id) => doc.steps.find((s) => s.id === id);
  stepOf(r2, 'base-020').flags.unshift('BLOCKED: no free straight way in for the lower bearing; the least bad direction is shown.');
  stepOf(r2, 'top-060').flags.push('CLOSED IN: the belt cannot get to its place at this step, both sides are closed.');
  stepOf(r2, 'base-040').flags = ['NOT HELD: nothing fastens the cover plate.'];
  stepOf(r2, 'top-010').x_step = [1, 2, { three: 3 }];
  Object.assign(r2, { questions: 'review/questions.json', answers: 'review/answers.json', x_unknown: { kept: true, list: [1, 2] } });
  const writeJson = (name, doc) => { fs.mkdirSync(path.dirname(path.join(data, name)), { recursive: true }); fs.writeFileSync(path.join(data, name), JSON.stringify(doc, null, 1) + '\n'); };
  writeJson(R2, r2);
  const QOPT = ['As shown', 'Before the table is mounted', 'It is cut and joined in place'];
  const qdoc = {
    version: 2, about: 'test', generated_by: 'tools/test_player.mjs',
    questions: [
      { id: 'belt:test', priority: 1, topic: 'belt', question: 'When does the belt go on?', options: QOPT, proposed: 0, steps: ['top-060', 'base-020'], why: 'A closed belt cannot pass a closed housing.', state: 'open', state_note: '' },
      { id: 'bench:module', priority: 2, topic: 'bench build', question: 'Is the motor module built on the bench?', options: ['No, in the machine', 'Yes, on the bench'], proposed: 1, steps: ['top-050'], why: 'It is its own group.', state: 'applied', state_note: '',
        effect: { serious_before: 2, serious_after: 3, added: [{ step: 'top-070', flag: 'CANNOT REACH: the screws of the belt cover are behind the motor module once it is mounted.' }, { step: 'nope-998', flag: 'NOT HELD: a step that is gone.' }], removed: [] } },
      { id: 'screw:size', priority: 3, topic: 'screw size', question: 'M4 or M3?', options: ['M4', 'M3'], proposed: null, steps: ['mod-030', 'nope-999'], why: 'Name and model disagree.', state: 'not applied', state_note: 'Needs the model rebuilt.',
        effect: { serious_before: 3, serious_after: 2, added: [], removed: [{ step: 'top-010', flag: 'BLOCKED: the shaft had no way in.' }] } },
      { id: 'view:upright', priority: 4, topic: 'views', question: 'Keep the base upright?', options: ['As it is', 'Upright'], proposed: 0, steps: [], why: 'Taste.', state: 'open', state_note: '' },
    ],
  };
  const adoc = { version: 1, keep_me: 'yes', answers: {
    'bench:module': { option: 1, option_text: 'Yes, on the bench', text: '', at: '2026-01-01T00:00:00.000Z' },
    'gone:q': { option: null, option_text: '', text: 'for a question that is gone', at: '2026-01-01T00:01:00.000Z' },
  } };
  writeJson('review/questions.json', qdoc);
  writeJson('review/answers.json', adoc);
  const answersFile = path.join(data, 'review', 'answers.json');
  const r2File = path.join(data, R2);

  // ---------------------------------------------------------------- 1. honest reader view
  page = await open('#step=base-020', undefined, undefined, R2);
  await settled(page);
  ok('reader: a step that is not approved says "proposed, not checked yet"', await page.locator('#stepMark').isVisible() && (await txt(page, '#stepMark')) === 'proposed, not checked yet');
  const doubt = await page.locator('#doubts li').allTextContents();
  ok('reader: its serious flag is shown on the step as a warning', doubt.length === 1 && /no free way in/i.test(doubt[0]) && doubt[0].includes('least bad direction'), JSON.stringify(doubt));
  ok('reader: minor flags stay out of the reader view', !(await page.evaluate(() => document.body.innerText)).includes('Direction guessed') && !(await page.locator('#review').isVisible()));
  ok('reader: line for the whole manual', await page.locator('#manualState').isVisible() && (await txt(page, '#manualState')).includes('13 of 14 steps proposed, 1 approved, 2 with open doubts'), await txt(page, '#manualState'));
  const man = await page.evaluate(() => window.__player.manual());
  ok('reader: counts', man.total === 14 && man.approved === 1 && man.proposed === 13 && man.doubts === 2, JSON.stringify(man));
  const words = await page.evaluate(() => Object.fromEntries(window.__player.steps().filter((x) => ['base-020', 'base-030', 'base-040'].includes(x.id)).map((x) => [x.id, x.words])));
  ok('for the video: the words to read on a step are counted, a doubt only while the step is not approved',
    words['base-020'].title === 4 && words['base-020'].doubts === 21 && words['base-030'].doubts === 0 && words['base-040'].doubts === 0 && words['base-040'].title === 4 && words['base-020'].text > 0, JSON.stringify(words));
  await page.click('#manualState');
  const marks = await page.evaluate(() => ({ doubt: document.querySelectorAll('#toc .st.doubt').length, prop: document.querySelectorAll('#toc .st.prop').length, ok: document.querySelectorAll('#toc .st.ok').length, line: (document.querySelector('#toc .tocState') || {}).textContent || '' }));
  ok('reader: the line opens the contents, which mark every step', await page.locator('#drawer').isVisible() && marks.doubt === 2 && marks.prop === 11 && marks.ok === 1 && marks.line.includes('2 with open doubts'), JSON.stringify(marks));
  await page.screenshot({ path: path.join(out, 'reader_contents.png') });
  await page.locator('#toc ol button', { hasText: 'Fit the cover plate' }).click();
  await settled(page);
  ok('reader: an approved step shows neither marker nor doubt', (await st(page)).id === 'base-040' && !(await page.locator('#stepMark').isVisible()) && (await page.locator('#doubts li').count()) === 0);
  // entering the next chapter with Next: its opening card first
  await page.keyboard.press('ArrowRight');
  const held = await st(page);
  ok('reader: Next into a new chapter shows its opening card', held.card === 'motor-module' && held.id === 'mod-010' && held.playing === false && held.t === 0 && (await txt(page, '#ccTitle')) === 'Drive motor module');
  const cardInfo = await page.evaluate(() => ({ pic: document.querySelector('#ccPic').naturalWidth, rows: [...document.querySelectorAll('#ccParts li')].map((l) => l.textContent), tools: document.querySelector('#ccTools').textContent, kicker: document.querySelector('#ccKicker').textContent }));
  ok('chapter card: picture, parts and tools of the chapter', cardInfo.pic === 420 && cardInfo.rows.length >= 4 && cardInfo.rows.some((r) => row(4, 'mod-030', 1).test(r)) && cardInfo.tools.includes('2.5 mm hex key') && cardInfo.kicker.startsWith('Chapter 2 of 3'), JSON.stringify(cardInfo));
  await page.screenshot({ path: path.join(out, 'chapter_card.png') });
  await page.keyboard.press('Enter');
  ok('chapter card: Enter starts the chapter', (await st(page)).card === null && (await st(page)).playing === true && !(await page.locator('#chapterCard').isVisible()));
  // a mount step lists the sub-assembly it brings in once
  await page.evaluate(() => { location.hash = '#step=top-050'; });
  await page.waitForFunction(() => window.__player.state().id === 'top-050', null, { timeout: 15000 });
  const mount = await page.locator('#parts li').allTextContents();
  ok('a mount step lists the sub-assembly it mounts in one row', mount.length === 2 && mount.filter((r) => /^1 ×\s*Sub-assembly from chapter 2/.test(r)).length === 1, JSON.stringify(mount));
  ok('without "result" the sub-assembly is named after its chapter, the title quoted, no "(assembled)"', mount.some((r) => r.includes('\u201cDrive motor module\u201d \u00b7 8 parts')) && !mount.some((r) => /assembled/i.test(r)), JSON.stringify(mount));
  await page.close();
  // the chapter says what it builds ("result"); the mounted sub-assembly is named by that, the same everywhere
  const res = structuredClone(r2);
  res.chapters.find((c) => c.id === 'motor-module').result = 'motor module';
  writeJson('steps.res.json', res);
  page = await open('#step=top-050', undefined, undefined, 'steps.res.json');
  await settled(page);
  const named = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('#parts li')].map((l) => l.textContent),
    tip: (document.querySelector('#parts li[data-sub]') || {}).title || '',
    tool: window.__player.describe('top-050').parts.filter((x) => x.sub).map((x) => [x.name, x.kind, x.line]),
    card: window.__player.chapter('top').parts.filter((x) => x.sub).map((x) => x.name + '|' + x.kind),
  }));
  ok('with "result" the sub-assembly is named by what its chapter built: parts row, tooltip, data for video and print, chapter card',
    named.rows.some((r) => /^1 ×\s*Motor modulebuilt on the bench \u00b7 8 parts$/.test(r)) && named.tip === 'Motor module, built on the bench: 8 parts' &&
    JSON.stringify(named.tool) === JSON.stringify([['Motor module', 'built on the bench \u00b7 8 parts', 'Motor module, built on the bench: 8 parts']]) &&
    named.card.join() === 'Motor module|built on the bench \u00b7 8 parts' && !JSON.stringify(named).includes('assembled'), JSON.stringify(named));
  await page.screenshot({ path: path.join(out, 'sub_assembly_named.png') });
  await page.close();
  // a part that starts hidden behind what is already there: what covers it is see-through for that part of the step only
  const flip = structuredClone(sample);
  for (const part of stepOf(flip, 'base-030').parts) part.from = part.from.map((x) => -x);
  writeJson('steps.flip.json', flip);
  const ghostsOf = async (name) => {
    const pg = await open('&capture=1#step=base-030', { width: 480, height: 360 }, undefined, name);
    const r = await pg.evaluate(() => {
      const P = window.__player, s = P.steps().find((x) => x.id === 'base-030');
      const at = (t) => P.seek(s.index, t).ghosts.length;
      const shot = () => document.querySelector('#gl').toDataURL();
      const a = [at(0), at(s.camEnd), at((s.camEnd + s.moveEnd) / 2), at(1)];
      P.seek(s.index, s.camEnd); const one = shot(); P.seek(s.index, 1); P.seek(s.index, s.camEnd); const two = shot();
      return { a, same: one === two };
    });
    await pg.close();
    return r;
  };
  const hid = await ghostsOf('steps.flip.json'), plain = await ghostsOf('steps.sample.json');
  ok('a part that waits hidden behind the machine is shown through it from the start, and the machine is solid again at the end', hid.a[1] >= 1 && hid.a[2] >= 1 && hid.a[3] === 0, JSON.stringify(hid));
  ok('the same step with the part in plain sight stays as it was: nothing see-through', plain.a.join() === '0,0,0,0', JSON.stringify(plain));
  ok('see-through on the way in is a pure function of step and time: drawn twice, the same picture', hid.same && plain.same);
  // a way in with corners: down beside its place, then over
  {
    const bent = structuredClone(sample), bentPart = stepOf(bent, 'base-030').parts[0], f = bentPart.from, reachOf = Math.hypot(...f);
    const aside = Math.abs(f[0]) > 0.9 * reachOf ? [0, reachOf, 0] : [reachOf, 0, 0];
    stepOf(bent, 'base-030').parts = [bentPart];
    bentPart.via = [aside]; bentPart.from = f.map((x, k) => x + aside[k]);
    writeJson('steps.bent.json', bent);
    const turn = await open('&capture=1#step=base-030', { width: 480, height: 360 }, undefined, 'steps.bent.json');
    const along = await turn.evaluate(() => {
      const P = window.__player, s = P.steps().find((x) => x.id === 'base-030');
      return [s.camEnd, s.camEnd + 0.75 * (s.moveEnd - s.camEnd), 1].map((t) => { const r = P.seek(s.index, t); return r.trails / Math.max(1, r.moving); });
    });
    ok('a way in with a corner: two lines to travel at the start, one behind the corner, none at its place', along.join() === '2,1,0', JSON.stringify(along));
    const half = wayLeft({ from: bentPart.from, via: bentPart.via }, 0.5), start = wayLeft({ from: bentPart.from, via: bentPart.via }, 1), home = wayLeft({ from: bentPart.from, via: bentPart.via }, 0);
    const near = (a, b) => a.every((x, k) => Math.abs(x - b[k]) < 1e-9);
    ok('half way in the parts are at the corner, and the ends are the start and their place', near(half[0], aside) && near(start[0], bentPart.from) && start.length === 3 && near(home[0], [0, 0, 0]), JSON.stringify([start, half, home]));
    ok('a straight way in is the start offset times what is left', near(wayLeft({ from: [0, 0, 40], via: [] }, 0.25)[0], [0, 0, 10]));
    await turn.close();
    // "with": two entries come in together, and the one without a corner waits at its place while the other settles
    const pair = structuredClone(sample), step = stepOf(pair, 'base-030'), other = stepOf(pair, 'base-020'), up = aside.map((x) => 0.1 * x), len3 = (v) => Math.hypot(...v);
    const units = [bentPart.units[0], other.parts[0].units[0]];
    other.parts = [];
    step.parts = [{ units: units.slice(1), from: f, motion: 'slide', spin: false }, { units: units.slice(0, 1), from: f.map((x, k) => x + up[k]), via: [up], motion: 'slide', spin: false, with: true }];
    const M = modelOf(PARTS), planOf = (doc) => buildPlan(doc, M.units, M.mates), at = (plan, t) => { const s = plan.steps.find((x) => x.src.id === 'base-030'), st = makeState(M.units.length); evaluate(plan, s.index, s.timing.camEnd + t * (s.timing.moveEnd - s.timing.camEnd), st); return units.map((u) => [...st.offset.slice(plan.byId.get(u).index * 3, plan.byId.get(u).index * 3 + 3)]); };
    const two = planOf(pair), beside = (t) => { const [held, ...rest] = at(two, t); return rest.map((r) => held.map((x, k) => x - r[k])); }, close = (a, b) => a.every((x, k) => Math.abs(x - b[k]) < 1e-3);
    ok('two entries that come in together: side by side all the way in, one held beside its place', [0, 0.2, 0.4, 0.5].every((t) => beside(t).every((d) => close(d, up))), JSON.stringify([0, 0.2, 0.4, 0.5].map(beside)));
    const late = at(two, 0.75), last = at(two, 1);
    ok('then the one waits at its place while the other settles, and at the end both are home', late.slice(1).every((x) => close(x, [0, 0, 0])) && len3(late[0]) > 1e-3 && len3(late[0]) < len3(up) && last.every((x) => close(x, [0, 0, 0])), JSON.stringify([late, last]));
    const s2 = two.steps.find((x) => x.src.id === 'base-030'); delete step.parts[1].with;
    const s1 = planOf(pair).steps.find((x) => x.src.id === 'base-030');
    const again = structuredClone(sample), moved = stepOf(again, 'base-030'), before = [stepOf(again, 'base-010'), stepOf(again, 'base-020')].map((x) => x.parts[0].units[0]);
    moved.parts = before.map((u, k) => ({ units: [u], from: f, motion: 'slide', spin: false, ...(k ? { with: true } : {}) }));
    const rowsOf = (doc) => { const p = planOf(doc); return partsList(p, p.steps.find((x) => x.src.id === 'base-030').index).map((r) => r.units.length); }, joined = rowsOf(again);
    delete moved.parts[1].with;
    ok('a finished piece that comes in as two entries together is one line of the parts list', joined.join() === '2' && rowsOf(again).join() === '1,1', JSON.stringify([joined, rowsOf(again)]));
    ok('together they take one turn, without "with" two', s2.turns === 1 && s1.turns === 2 && s2.timing.duration < s1.timing.duration, JSON.stringify([s2.turns, s1.turns]));
  }
  // very small arriving parts get a ring round them (found in grey print too); ordinary steps get none
  const far = structuredClone(sample);
  stepOf(far, 'base-030').camera = { ...(stepOf(far, 'base-030').camera || {}), zoom: 0.12 };      // the same part, seen from far away
  writeJson('steps.far.json', far);
  const ringsOf = async (name, shotName) => {
    const pg = await open('&capture=1#step=base-030', { width: 480, height: 360 }, undefined, name);
    const r = await pg.evaluate(() => {
      const P = window.__player, s = P.steps().find((x) => x.id === 'base-030');
      const all = P.steps().map((x) => { const k = P.seek(x.index, 1); return { id: x.id, share: k.share, rings: k.rings }; });
      const shot = () => document.querySelector('#gl').toDataURL();
      const paint = () => {                                  // the share of the picture in the accent's hue: the part and its ring
        const gl = document.querySelector('#gl'), cv = document.createElement('canvas');
        cv.width = gl.width; cv.height = gl.height;
        const ctx = cv.getContext('2d'); ctx.drawImage(gl, 0, 0);
        const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
        let n = 0;
        for (let k = 0; k < d.length; k += 4) if (d[k] > 170 && d[k + 1] < 170 && d[k + 2] < 120 && d[k] - d[k + 2] > 90) n++;
        return n / (cv.width * cv.height);
      };
      const at = (t) => P.seek(s.index, t).rings;
      const n = [at(0), at(s.camEnd), at(1)];
      const line = paint();
      const one = shot(); P.seek(s.index, 0.5); P.seek(s.index, 1); const two = shot();
      return { all, n, line, same: one === two };
    });
    if (shotName) await pg.locator('#gl').screenshot({ path: path.join(out, shotName) });
    await pg.close();
    return r;
  };
  const usual = await ringsOf('steps.sample.json'), tiny = await ringsOf('steps.far.json', 'locator_ring.png');
  const tinyStep = tiny.all.find((x) => x.id === 'base-030'), nearStep = usual.all.find((x) => x.id === 'base-030');
  ok('an arriving part that covers under 0.2 % of the picture gets one locator ring, for the whole step', tinyStep.share > 0 && tinyStep.share < 0.002 && tiny.n.join() === '1,1,1' && tiny.line > 4 * tinyStep.share, JSON.stringify({ share: tinyStep.share, rings: tiny.n, line: tiny.line }));
  ok('the same part at its usual size gets no ring, and no step whose parts cover 0.2 % or more has one', nearStep.share >= 0.002 && usual.n.join() === '0,0,0' && usual.all.every((x) => x.share < 0.002 || x.rings === 0) && usual.line < 1.5 * nearStep.share,
    JSON.stringify({ share: nearStep.share, line: usual.line, ringed: usual.all.filter((x) => x.rings).map((x) => x.id) }));
  ok('never more than four rings in a picture, and the ring is a pure function of step and time: drawn twice, the same picture', [...usual.all, ...tiny.all].every((x) => x.rings <= 4) && tiny.same && usual.same);
  // every step approved: nothing of this shows
  const allOk = structuredClone(r2);
  for (const s of allOk.steps) s.status = 'approved';
  writeJson('steps.allok.json', allOk);
  page = await open('#step=base-020', undefined, undefined, 'steps.allok.json');
  await settled(page);
  await page.click('#menuBtn');
  ok('reader: when every step is approved no marker, doubt, line or contents mark shows',
    !(await page.locator('#stepMark').isVisible()) && (await page.locator('#doubts li').count()) === 0 && !(await page.locator('#manualState').isVisible()) && (await page.locator('#toc .st').count()) === 0 && (await page.locator('#toc .tocState').count()) === 0);
  await page.close();
  // phone
  page = await open('#step=base-020', { width: 390, height: 844 }, { deviceScaleFactor: 3, isMobile: true, hasTouch: true }, R2);
  await settled(page);
  const ph = await page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    return { stage: r('#stage').height, next: r('#next').bottom, doubtTop: r('#doubts li').top, navTop: r('#nav').top, line: r('#manualState').height, wide: document.documentElement.scrollWidth, ws: getComputedStyle(document.querySelector('#parts .nm')).whiteSpace };
  });
  ok('phone 390x844 with marker, doubt and manual line: view >= 52%, Next on screen, doubt in sight, no sideways scroll',
    ph.stage / 844 >= 0.519 && ph.next <= 844 && ph.doubtTop < ph.navTop - 20 && ph.wide <= 390 && ph.line < 30, JSON.stringify(ph));
  ok('phone: long part names wrap instead of being cut', ph.ws !== 'nowrap', ph.ws);
  await page.screenshot({ path: path.join(out, 'phone_doubt.png') });
  await page.close();

  // ---------------------------------------------------------------- 2. questions for the owner
  page = await open('&review=1#step=top-060', undefined, undefined, R2);
  await settled(page);
  ok('questions: button in the top bar with the count of answered ones', await page.locator('#qBtn').isVisible() && (await txt(page, '#qBtn')) === 'Questions 1/4', await txt(page, '#qBtn'));
  ok('review: one line says what survives a rebuilt plan', /approved steps keep their content and their place/.test(await txt(page, '#rvKeeps')) && /place is not/.test(await txt(page, '#rvKeeps')));
  ok('review: the serious doubt stands on the step, minor flags in the panel', (await page.locator('#doubts li').count()) === 1 && (await page.locator('#rvFlags li').count()) === 1 && (await txt(page, '#rvFlags')).includes('fades in'));
  ok('questions: the step\'s review panel lists the question about it', (await page.locator('#rvQuestions button').count()) === 1 && (await txt(page, '#rvQuestions')).includes('When does the belt go on?'));
  await page.locator('#rvQuestions button').click();
  ok('questions: it opens the Questions view at that question', await page.locator('#qView').isVisible() && (await page.locator('article.q.here').getAttribute('data-id')) === 'belt:test');
  const heads = await page.locator('#qList h3').allTextContents();
  ok('questions: listed by priority under plain headings', heads.join('|') === 'A step cannot be done as shown (1)|How the manual is built up (1)|Names, screw sizes, heads and tools (1)|How it is shown (1)|Answers to questions that are no longer asked (1)', heads.join('|'));
  const card = (id) => page.locator(`article.q[data-id="${id}"]`);
  const belt = card('belt:test');
  ok('questions: question, why, options as a single choice, the plan\'s option marked',
    (await belt.locator('h4').textContent()) === 'When does the belt go on?' && (await belt.locator('.qWhy').textContent()).includes('A closed belt cannot pass') &&
    (await belt.locator('input[type=radio]').count()) === 4 && (await belt.locator('.qOpt').nth(0).locator('.qNow').count()) === 1 && (await belt.locator('.qNow').count()) === 1 && (await belt.locator('textarea').count()) === 1);
  ok('questions: an existing answer is loaded and shown, with the planner\'s state', await card('bench:module').locator('input[type=radio]').nth(1).isChecked() && (await card('bench:module').locator('.qState').textContent()) === 'applied in this plan');
  ok('questions: "not applied" shows the reason; no option marked when the plan shows none',
    (await card('screw:size').locator('.qState').textContent()) === 'not applied' && (await card('screw:size').locator('.qNote').textContent()).includes('Needs the model rebuilt.') && (await card('screw:size').locator('.qNow').count()) === 0 && (await card('screw:size').textContent()).includes('none of these options'));
  ok('questions: a step that is not in the plan is named, not linked', (await card('screw:size').locator('.qSteps button').count()) === 1 && (await card('screw:size').locator('.qGone').textContent()).includes('nope-999'));
  // what an answer did to the serious doubts of the plan
  const eff = await page.evaluate(() => {
    const c = (id) => document.querySelector(`article.q[data-id="${id}"]`);
    const box = (id) => c(id).querySelector('.qEffect');
    return {
      worse: window.__player.questions().worse,
      bench: { cls: box('bench:module').className, text: box('bench:module').textContent, chip: (c('bench:module').querySelector('.qWorse') || {}).textContent || '', links: [...box('bench:module').querySelectorAll('button')].map((b) => b.textContent), gone: (box('bench:module').querySelector('.qNoStep') || {}).textContent || '' },
      screw: { cls: box('screw:size').className, text: box('screw:size').textContent, chip: !!c('screw:size').querySelector('.qWorse') },
      none: !!box('belt:test') || !!box('view:upright'),
      sum: (document.querySelector('.qWorseSum') || {}).textContent || '', sumLinks: document.querySelectorAll('.qWorseSum button').length,
      btn: document.querySelector('#qBtn').classList.contains('warn'), btnTitle: document.querySelector('#qBtn').title,
    };
  });
  ok('effect: an answer that left more serious doubts than before is a warning on its question, with what got worse',
    eff.bench.cls === 'qEffect worse' && eff.bench.chip === 'made the plan worse' && /made the plan worse: 3 serious doubts in this plan, 2 before/.test(eff.bench.text) && eff.bench.text.includes('Cannot be reached: the screws of the belt cover are behind the motor module') && JSON.stringify(eff.worse) === '["bench:module"]', JSON.stringify(eff.bench));
  ok('effect: the steps with a new doubt are links; a step that is gone is named', eff.bench.links.length === 1 && /^14 \u00b7 Close the belt cover$/.test(eff.bench.links[0]) && eff.bench.gone.includes('nope-998'), JSON.stringify(eff.bench));
  ok('effect: fewer doubts than before is told without a warning; questions without an effect show nothing', eff.screw.cls === 'qEffect' && !eff.screw.chip && /took doubts away: 2 serious doubts in this plan, 3 before/.test(eff.screw.text) && eff.screw.text.includes('No free way in: the shaft had no way in.') && !eff.none, JSON.stringify(eff.screw));
  ok('effect: the list of questions opens with the answers that made the plan worse, and the Questions button is marked', /^One of your answers made the plan worse/.test(eff.sum) && eff.sumLinks === 1 && eff.btn && /1 answer made the plan worse/.test(eff.btnTitle), JSON.stringify([eff.sum, eff.btnTitle]));
  await page.locator('.qWorseSum button').click();
  ok('effect: its line in that list leads to the question', (await page.locator('article.q.here').getAttribute('data-id')) === 'bench:module');
  await page.screenshot({ path: path.join(out, 'question_effect.png') });
  await card('bench:module').locator('.qEffect button').click();
  ok('effect: the link shows the step that got the doubt, with the way back', !(await page.locator('#qView').isVisible()) && (await st(page)).id === 'top-070' && await page.locator('#qBack').isVisible());
  await settled(page);
  const onStep = await page.evaluate(() => [...document.querySelectorAll('#rvQuestions button')].map((b) => ({ q: b.querySelector('.qq').textContent, worse: (b.querySelector('.qWorse') || {}).textContent || '' })));
  ok('effect: that step lists the question whose answer brought it the doubt', onStep.length === 1 && onStep[0].q === 'Is the motor module built on the bench?' && onStep[0].worse === 'your answer brought this step a doubt', JSON.stringify(onStep));
  await page.screenshot({ path: path.join(out, 'question_effect_step.png') });
  await page.click('#qBack');
  ok('effect: "Back to the question" returns to it', await page.locator('#qView').isVisible() && (await page.locator('article.q.here').getAttribute('data-id')) === 'bench:module');
  await belt.locator('input[type=radio]').nth(1).check();
  await belt.locator('textarea').fill('Before the table, always.');
  ok('questions: answering updates the count and the state', (await txt(page, '#qBtn')) === 'Questions 2/4' && (await txt(page, '#qCount')) === '2 of 4 answered' && (await belt.locator('.qState').textContent()) === 'answered, not planned yet');
  await page.screenshot({ path: path.join(out, 'questions.png') });
  await belt.locator('.qSteps button', { hasText: 'Fit the lower bearing' }).click();
  ok('questions: a step link jumps to the step', !(await page.locator('#qView').isVisible()) && (await st(page)).id === 'base-020' && await page.locator('#qBack').isVisible());
  await settled(page);
  await page.click('#qBack');
  ok('questions: "Back to the question" returns to the same question, answer kept',
    await page.locator('#qView').isVisible() && (await page.locator('article.q.here').getAttribute('data-id')) === 'belt:test' && await belt.locator('input[type=radio]').nth(1).isChecked() && (await belt.locator('textarea').inputValue()) === 'Before the table, always.' && !(await page.locator('#qBack').isVisible()));
  const answersBefore = fs.readFileSync(answersFile, 'utf8');
  await page.click('#qSave');
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#qMsg').textContent), null, { timeout: 15000 });
  let ans = JSON.parse(fs.readFileSync(answersFile, 'utf8'));
  const a1 = ans.answers['belt:test'];
  ok('answers: saved to review/answers.json in the form the planner reads', ans.version === 1 && a1 && a1.option === 1 && a1.option_text === QOPT[1] && a1.text === 'Before the table, always.' && !Number.isNaN(Date.parse(a1.at)) && /^\d{4}-\d\d-\d\dT/.test(a1.at), JSON.stringify(a1));
  ok('answers: other answers, answers without a question and unknown fields are kept', JSON.stringify(ans.answers['bench:module']) === JSON.stringify(adoc.answers['bench:module']) && JSON.stringify(ans.answers['gone:q']) === JSON.stringify(adoc.answers['gone:q']) && ans.keep_me === 'yes');
  ok('answers: one backup with the previous content', fs.readFileSync(answersFile + '.bak', 'utf8') === answersBefore && fs.readdirSync(path.dirname(answersFile)).filter((f) => f.startsWith('answers.json')).sort().join() === 'answers.json,answers.json.bak');
  ok('answers: the steps file was not written by saving answers', fs.readFileSync(r2File, 'utf8') === JSON.stringify(r2, null, 1) + '\n' && !fs.existsSync(r2File + '.bak'));
  // clearing an answer removes it; someone else rewrites the file: the next save is refused
  await new Promise((r) => setTimeout(r, 30));
  const foreign = JSON.parse(fs.readFileSync(answersFile, 'utf8')); foreign.answers['view:upright'] = { option: 1, option_text: 'Upright', text: 'written by hand', at: '2026-01-02T00:00:00.000Z' };
  fs.writeFileSync(answersFile, JSON.stringify(foreign, null, 1));
  await belt.locator('input[type=radio]').nth(3).check();
  await belt.locator('textarea').fill('');
  ok('questions: "No choice" and no text takes the answer back', (await txt(page, '#qBtn')) === 'Questions 1/4' && (await belt.locator('.qState').textContent()) === 'open');
  await page.click('#qSave');
  await page.waitForFunction(() => /Not saved/.test(document.querySelector('#qMsg').textContent), null, { timeout: 15000 });
  ok('answers: save refused when the file changed on disk', JSON.parse(fs.readFileSync(answersFile, 'utf8')).answers['view:upright'].text === 'written by hand', await txt(page, '#qMsg'));
  await page.locator('#qMsg button').click();
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#qMsg').textContent), null, { timeout: 15000 });
  ans = JSON.parse(fs.readFileSync(answersFile, 'utf8'));
  ok('answers: "Overwrite anyway" saves; the cleared answer is gone from the file', !('belt:test' in ans.answers) && 'bench:module' in ans.answers && !('view:upright' in ans.answers));
  await page.keyboard.press('Escape');
  ok('questions: Escape closes the view', !(await page.locator('#qView').isVisible()));
  await page.close();
  // no answers file yet: nothing fails, and the top bar's Save writes the first one
  fs.rmSync(answersFile); fs.rmSync(answersFile + '.bak', { force: true });
  const errorsBefore = errors.length;
  page = await open('&review=1#step=top-050', undefined, undefined, R2);
  await settled(page);
  ok('questions: no answers file yet is not an error', (await txt(page, '#qBtn')) === 'Questions 0/4' && errors.length === errorsBefore, errors.slice(errorsBefore).join(' | '));
  await page.click('#qBtn');
  await card('view:upright').locator('textarea').fill('Upright please.');
  await page.click('#qClose');
  ok('questions: unsaved answers are announced', (await txt(page, '#rvMsg')) === 'Unsaved changes');
  await page.click('#rvSave');
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  ans = JSON.parse(fs.readFileSync(answersFile, 'utf8'));
  ok('answers: Save in the top bar writes the first answers file (text only: option null), and leaves the unchanged steps file alone',
    ans.answers['view:upright'].option === null && ans.answers['view:upright'].option_text === '' && ans.answers['view:upright'].text === 'Upright please.' && !fs.existsSync(answersFile + '.bak') && !fs.existsSync(r2File + '.bak') && (await txt(page, '#rvMsg')).endsWith('answers'), await txt(page, '#rvMsg'));
  await page.close();
  // the server's care for the answers file
  const put = (kind, p, body, extra = '') => fetch(`${url}/api/${kind}?path=${p}${extra}`, { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) }).then((r) => r.status);
  const guard = [
    await put('answers', 'data/../../evil.json', { answers: {} }),                         // outside the data folder
    await put('answers', 'data/review/answers.json', { version: 1 }),                      // no "answers" object
    await put('answers', 'data/review/answers.json', { answers: [1, 2] }),                 // "answers" is not an object
    await put('answers', 'data/review/answers.json', 'not json'),
    await put('answers', 'data/' + R2, { answers: {} }, '&force=1'),                      // would replace a steps file
    await put('steps', 'data/review/answers.json', { chapters: [], steps: [] }, '&force=1'), // would replace an answers file
    await put('answers', 'data/review/answers.json', { answers: {} }, '&base=none'),       // a file appeared since the page loaded
  ];
  ok('server: answers stay inside the data folder, need an "answers" object, never replace a steps file (nor the reverse), and a file that appeared is not overwritten', guard.join(' ') === '400 400 400 400 400 400 409' && JSON.parse(fs.readFileSync(r2File, 'utf8')).steps.length === 14 && 'view:upright' in JSON.parse(fs.readFileSync(answersFile, 'utf8')).answers, guard.join(' '));
  // a questions file of an older form, and a steps file that names a questions file that is not there
  writeJson('review/questions.old.json', { about: 'old', generated_by: 'x', asked: 2, questions: [
    { id: 'q01', topic: 'chapter order', question: 'Is this the order?', options: ['Yes', 'No'], proposed: 0, steps: sample.steps.map((s) => s.id), why: 'w' },
    { id: 'q02', topic: 'screws', question: 'Hex?', options: ['Yes', 'No'], proposed: 0, steps: ['mod-030'], why: 'w' },
  ], not_asked_for_lack_of_room: [{ topic: 'order', question: 'Was cut for lack of room?', steps: ['top-020'] }] });
  writeJson('steps.oldq.json', { ...sample, questions: 'review/questions.old.json' });
  page = await open('&review=1#step=mod-030', undefined, undefined, 'steps.oldq.json');
  await settled(page);
  await page.click('#qBtn');
  const oldq = await page.evaluate(() => ({ note: !!document.querySelector('.qOld'), heads: [...document.querySelectorAll('#qList h3')].map((h) => h.textContent), cards: document.querySelectorAll('article.q').length, radios: document.querySelectorAll('article.q:not([data-id]) input').length, steps: document.querySelectorAll('article.q[data-id="q01"] .qSteps button').length, more: document.querySelector('article.q[data-id="q01"] .qSteps').textContent }));
  ok('questions: a questions file of an older form is shown as far as it goes', (await txt(page, '#qBtn')) === 'Questions 0/2' && oldq.note && oldq.heads.slice(0, 2).join('|') === 'Questions (2)|Left out of this file for lack of room (1)' && oldq.cards === 3 && oldq.radios === 0 && oldq.steps === 12 && oldq.more.includes('and 2 more'), JSON.stringify(oldq));
  await page.screenshot({ path: path.join(out, 'questions_old.png') });
  await page.close();
  writeJson('steps.noq.json', { ...sample, questions: 'review/nothing.json' });
  page = await open('&review=1#step=mod-030', undefined, undefined, 'steps.noq.json');
  await settled(page);
  ok('questions: a questions file that is not there disables the button, nothing else', await page.locator('#qBtn').isDisabled() && (await txt(page, '#qBtn')) === 'Questions: none' && (await txt(page, '#title')) === 'Close the lid');
  await page.close();

  // ---------------------------------------------------------------- 3. review-mode editing: "edited", moves, unknown fields
  page = await open('&review=1#step=base-040', undefined, undefined, R2);
  await settled(page);
  await page.click('#rvDown');
  let ms = await st(page);
  ok('move: across a chapter boundary the step changes chapter and keeps its place', ms.step === 3 && ms.id === 'base-040' && (await txt(page, '#chapName')) === 'Drive motor module' && !(await page.locator('#rvUp').isDisabled()));
  ok('move: an approved step stays approved, and the page says what follows from the move', (await txt(page, '#rvStatus')).includes('approved') && !(await page.locator('#rvPinned').isVisible()) && (await txt(page, '#rvMoveMsg')).includes('is now in the chapter "Drive motor module"') && (await txt(page, '#rvMoveMsg')).includes('it now mounts 9 parts, not 8'), await txt(page, '#rvMoveMsg'));
  await page.click('#rvDown');
  ms = await st(page);
  ok('move: then on by one place inside the new chapter', ms.step === 4 && ms.id === 'base-040');
  await page.evaluate(() => { location.hash = '#step=mod-030'; });
  await page.waitForFunction(() => window.__player.state().id === 'mod-030', null, { timeout: 15000 });
  await settled(page);
  ok('move: the message belongs to the moved step only', !(await page.locator('#rvMoveMsg').isVisible()));
  const problemsBefore = (await page.evaluate(() => window.__player.problems())).length;
  await page.fill('#rvPlace', '12');
  await page.click('#rvGo');
  ms = await st(page);
  const moveMsg = await txt(page, '#rvMoveMsg');
  const problemsAfter = await page.evaluate(() => window.__player.problems());
  ok('move: to a place in another chapter; the step takes the chapter of the step it follows', ms.step === 11 && ms.id === 'mod-030' && (await txt(page, '#chapName')) === 'Top' && (await txt(page, '#counter')) === '12 / 14');
  ok('move: a step that is not approved is marked as changed by hand and still proposed', (await txt(page, '#rvStatus')).includes('proposed, changed by you') && (await txt(page, '#rvPinned')).includes('they stay when the plan is rebuilt'), await txt(page, '#rvStatus'));
  const inSight = await page.evaluate(() => { const m = document.querySelector('#rvMoveMsg').getBoundingClientRect(), p = document.querySelector('#panelScroll').getBoundingClientRect(); return m.bottom <= p.bottom + 1 && m.top >= p.top - 1 || m.height > p.height; });
  ok('move: the message is scrolled into sight', inSight);
  ok('move: the step that mounts the module follows, so the steps file has no new problem', problemsAfter.length === problemsBefore && moveMsg.includes('it now mounts 4 parts, not 9') && moveMsg.includes('Checked here'), moveMsg.slice(0, 200));
  await page.screenshot({ path: path.join(out, 'move_problems.png') });
  // edits on a step that is not approved are recorded in "edited"
  await page.evaluate(() => { location.hash = '#step=top-010'; });
  await page.waitForFunction(() => window.__player.state().id === 'top-010', null, { timeout: 15000 });
  await settled(page);
  await page.fill('#rvTools', 'hex-3,  soft mallet ,');
  await page.fill('#rvNoteText', 'Oil the shaft lightly.');
  await page.selectOption('#rvNoteKind', 'warning');
  await page.click('#rvNoteAdd');
  await page.fill('#rvTitle', 'Push in the main shaft');
  ok('edit: tools and a new note show at once', (await txt(page, '#tools')).includes('3 mm hex key') && (await txt(page, '#tools')).includes('soft mallet') && (await txt(page, '#notes')).includes('Oil the shaft lightly.') && (await txt(page, '#rvEdited')) === 'Your edits on this step: title, notes, tools.', await txt(page, '#rvEdited'));
  await page.click('#rvSave');
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  const sv = JSON.parse(fs.readFileSync(r2File, 'utf8'));
  const e1 = stepOf(sv, 'top-010');
  ok('save: owner edits are recorded in "edited" on a step that is not approved', JSON.stringify(e1.edited) === '["title","notes","tools"]' && e1.status === 'proposed' && e1.title === 'Push in the main shaft' && JSON.stringify(e1.tools) === '["hex-3","soft mallet"]' && e1.notes.at(-1).text === 'Oil the shaft lightly.' && e1.notes.at(-1).kind === 'warning' && e1.notes.at(-1).source === 'owner', JSON.stringify(e1.edited));
  ok('save: a moved step is marked as changed by hand, also one that is approved and stays approved, both in their new chapter and place', stepOf(sv, 'base-040').chapter === 'motor-module' && sv.steps[4].id === 'base-040' && stepOf(sv, 'mod-030').chapter === 'top' && stepOf(sv, 'mod-030').status === 'proposed' && stepOf(sv, 'mod-030').pinned === true && stepOf(sv, 'base-040').status === 'approved' && stepOf(sv, 'base-040').pinned === true && sv.steps[11].id === 'mod-030' && !('edited' in stepOf(sv, 'mod-030')));
  ok('save: every field the player does not know is kept, top level and in a step', JSON.stringify(sv.x_unknown) === JSON.stringify(r2.x_unknown) && sv.questions === 'review/questions.json' && sv.answers === 'review/answers.json' && JSON.stringify(e1.x_step) === JSON.stringify([1, 2, { three: 3 }]) && sv.version === r2.version && sv.model === r2.model && JSON.stringify(sv.chapters) === JSON.stringify(r2.chapters));
  ok('save: steps that were not touched are unchanged', ['base-010', 'base-020', 'top-020', 'top-060', 'top-070'].every((id) => JSON.stringify(stepOf(sv, id)) === JSON.stringify(stepOf(r2, id))));
  const wasLines = new Set((JSON.stringify(r2, null, 1) + '\n').split('\n'));
  const nowLines = fs.readFileSync(r2File, 'utf8').split('\n');
  const newLines = nowLines.filter((l) => !wasLines.has(l)).length;
  ok('save: the file keeps the layout it had, so only edited lines change', newLines > 0 && newLines <= 20 && !fs.readFileSync(r2File, 'utf8').includes('\r'), `${newLines} new lines of ${nowLines.length}`);

  // a file as the planner writes it (indent 1, CRLF, 0.0 for a whole number, no line end after the last brace):
  // a save changes only the edited step's lines
  const planned = asPlanner(sample).replace(/\n/g, '\r\n');
  fs.writeFileSync(path.join(data, 'steps.layout.json'), planned);
  const lay = await open('&review=1#step=mod-020', undefined, undefined, 'steps.layout.json');
  await settled(lay);
  await lay.click('#rvSave');
  ok('save: nothing changed, nothing written', (await txt(lay, '#rvMsg')) === 'No changes to save' && fs.readFileSync(path.join(data, 'steps.layout.json'), 'utf8') === planned && !fs.existsSync(path.join(data, 'steps.layout.json.bak')));
  await lay.fill('#rvTitle', 'Spacer and board');
  await lay.click('#rvSave');
  await lay.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  const layNow = fs.readFileSync(path.join(data, 'steps.layout.json'), 'utf8');
  const layWas = new Set(planned.split('\r\n'));
  const layNew = layNow.split('\r\n').filter((l) => !layWas.has(l));
  const zeros = (t) => (t.match(/^\s+0\.0,?\r$/gm) || []).length, its = zeros(asPlanner([stepOf(sample, 'mod-020')]).replace(/\n/g, '\r\n'));      // the edited step itself is written anew: 0 for 0.0
  ok('save: a file in the planner\'s layout keeps it; only the edited step\'s lines change', !/[^\r]\n/.test(layNow) && layNow.endsWith('\r\n}') && layNew.length >= 2 && layNew.length <= 8 + its && zeros(planned) > its + 3 && zeros(layNow) === zeros(planned) - its && JSON.parse(layNow).steps.find((s) => s.id === 'mod-020').title === 'Spacer and board',
    `${layNew.length} new lines of ${layNow.split('\r\n').length}; "0.0" lines ${zeros(planned)} -> ${zeros(layNow)}; new: ${JSON.stringify(layNew.map((l) => l.trim()))}`);
  await lay.close();

  // ---------------------------------------------------------------- 4. "Use this view" keeps direction, zoom and centre
  await page.evaluate(() => { location.hash = '#step=top-020'; });
  await page.waitForFunction(() => window.__player.state().id === 'top-020', null, { timeout: 15000 });
  await settled(page);
  const vb = await page.locator('#gl').boundingBox();
  const auto = await page.evaluate(() => window.__player.view());
  await page.mouse.move(vb.x + 500, vb.y + 400); await page.mouse.down(); await page.mouse.move(vb.x + 380, vb.y + 330, { steps: 8 }); await page.mouse.up();
  await page.mouse.move(vb.x + 640, vb.y + 300);
  await page.mouse.wheel(0, -900);
  await page.waitForTimeout(200);
  const seen = await page.evaluate(() => window.__player.view());
  const near = (a, b, tol) => a.pos.every((x, k) => Math.abs(x - b.pos[k]) <= tol) && a.quat.every((x, k) => Math.abs(x - b.quat[k]) <= tol * 4) ;
  const span = Math.hypot(...seen.pos.map((x, k) => x - auto.pos[k]));
  await page.click('#rvView');
  await page.waitForTimeout(700);
  const kept = await page.evaluate(() => window.__player.view());
  ok('use this view: nothing moves on screen when the view is stored', span > 0.02 && near(kept, seen, 0.0005) && (await st(page)).userCam === false, `moved ${span.toFixed(3)} m from the automatic view; drift ${Math.hypot(...kept.pos.map((x, k) => x - seen.pos[k])).toExponential(1)} m`);
  await page.click('#rvSave');
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  const cam = stepOf(JSON.parse(fs.readFileSync(r2File, 'utf8')), 'top-020');
  ok('use this view: direction, zoom and target are saved, and "camera" is recorded as edited', Math.abs(Math.hypot(...cam.camera.dir) - 1) < 0.001 && Number.isFinite(cam.camera.zoom) && cam.camera.zoom > 1.05 && Array.isArray(cam.camera.target) && cam.camera.target.length === 3 && cam.camera.target.every(Number.isFinite) && cam.camera.fit === null && cam.edited.includes('camera'), JSON.stringify(cam.camera));
  const stageSize = await page.evaluate(() => { const s = document.querySelector('#stage'); return { width: s.clientWidth, height: s.clientHeight }; });
  await page.reload();
  await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 });
  await settled(page);
  const again = await page.evaluate(() => window.__player.view());
  ok('use this view: the saved step opens framed the same way', near(again, seen, 0.0005), `drift ${Math.hypot(...again.pos.map((x, k) => x - seen.pos[k])).toExponential(1)} m`);
  await page.screenshot({ path: path.join(out, 'view_kept.png') });
  // the capture page frames it the same way (same picture size as the stage above)
  const cap = await (await browser.newContext({ viewport: stageSize, deviceScaleFactor: 1 })).newPage();
  cap.on('pageerror', (e) => errors.push(String(e)));
  await cap.goto(`${url}/?steps=data/${R2}&capture=1`);
  await cap.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 60000 });
  const capView = await cap.evaluate(() => { window.__player.seek('top-020', 1); return window.__player.view(); });
  const capAuto = await cap.evaluate(() => { window.__player.seek('top-030', 1); return window.__player.steps().find((s) => s.id === 'top-060').serious; });
  ok('use this view: capture frames the step the same way', near(capView, seen, 0.0005) && capAuto === 1, `drift ${Math.hypot(...capView.pos.map((x, k) => x - seen.pos[k])).toExponential(1)} m`);
  // a chapter that starts from nothing does not open on an empty picture
  const firstFrame = await cap.evaluate(() => { const r = window.__player.seek('mod-010', 0.05); return { visible: r.visible, coverage: window.__player.coverage() }; });
  ok('a chapter that starts from nothing shows its first part from the start of the step', firstFrame.visible === 1 && firstFrame.coverage > 0.01, JSON.stringify(firstFrame));
  await cap.close();
  await page.click('#rvAuto');
  await page.waitForTimeout(700);
  const back = await page.evaluate(() => window.__player.view());
  await page.click('#rvSave');
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  const cam2 = stepOf(JSON.parse(fs.readFileSync(r2File, 'utf8')), 'top-020').camera;
  ok('"Automatic framing" forgets zoom and target and keeps the direction', !('zoom' in cam2) && !('target' in cam2) && JSON.stringify(cam2.dir) === JSON.stringify(cam.camera.dir) && !near(back, seen, 0.005) && !(await page.locator('#rvAuto').isVisible()));
  await page.close();

  // ================================================================ steps without parts, "show", modules that continue a module
  // steps.n3.json: the sample with a chapter of one step without parts that shows the finished motor module
  // and the base ("show"), and a chapter that continues the motor module: it starts with the module and adds the
  // gearbox, and the top then mounts "motor module with gearbox" in one piece. steps.n3b.json is the same without "show".
  const n3 = structuredClone(sample);
  n3.chapters.find((c) => c.id === 'motor-module').result = 'motor module';
  const modUnits = stepOf(n3, 'top-050').parts[1].units.slice(), gearUnit = stepOf(n3, 'top-050').parts[0].units.slice();
  const at3 = n3.chapters.findIndex((c) => c.id === 'top');
  n3.chapters.splice(at3, 0, { id: 'check', title: 'Check the motor', context: [] }, { id: 'module-gear', title: 'Fit the gearbox to the motor module', context: ['motor-module'], result: 'motor module with gearbox' });
  n3.chapters.find((c) => c.id === 'top').context = ['base', 'motor-module', 'module-gear'];
  const modCam = stepOf(n3, 'mod-030').camera;
  const chk = { id: 'chk-010', chapter: 'check', title: 'Calibrate the motor', text: 'Connect the motor module and run the calibration.', parts: [], show: ['motor-module', 'base'], camera: structuredClone(stepOf(n3, 'base-010').camera), tools: ['calibration cable'], notes: [{ kind: 'note', text: 'The shaft must turn freely.', source: 'owner', confirmed: true }], status: 'proposed', flags: [], why: 'an action without a new part' };
  const mg1 = { id: 'mg-010', chapter: 'module-gear', title: 'Start with the motor module', text: '', parts: [{ units: modUnits, from: [0, 0, 0], motion: 'appear', spin: false }], camera: structuredClone(modCam), tools: [], notes: [], status: 'proposed', flags: [], why: 'continues the motor module' };
  const mg2 = { id: 'mg-020', chapter: 'module-gear', title: 'Fit the gearbox', text: '', parts: [{ units: gearUnit, from: stepOf(n3, 'top-050').parts[0].from.map((x) => -x), motion: 'slide', spin: false }], camera: structuredClone(modCam), tools: [], notes: [], status: 'proposed', flags: [], why: 'onto the shaft' };
  n3.steps.splice(n3.steps.findIndex((s) => s.id === 'top-010'), 0, chk, mg1, mg2);
  Object.assign(stepOf(n3, 'top-050'), { title: 'Mount the motor module with gearbox', parts: [{ units: [...modUnits, ...gearUnit], from: stepOf(n3, 'top-050').parts[1].from, motion: 'slide', spin: false }] });
  writeJson('steps.n3.json', n3);
  const n3b = structuredClone(n3);
  delete stepOf(n3b, 'chk-010').show;
  writeJson('steps.n3b.json', n3b);
  const n3bad = structuredClone(n3);
  stepOf(n3bad, 'chk-010').show = ['motor-module', 'no-such-chapter'];
  writeJson('steps.n3bad.json', n3bad);

  // ---------------------------------------------------------------- 5. a step without parts, read
  const errorsN3 = errors.length;
  page = await open('#step=mod-030', undefined, undefined, 'steps.n3.json');
  await settled(page);
  const sampleProblems = (await page.evaluate(() => window.__player.problems())).map((p) => p.level + ':' + p.text.replace(/^\d+ of \d+ units are never placed.*$/, 'units never placed'));
  ok('no parts: a steps file with a step without parts and "show" has no problem of its own', sampleProblems.join('|') === 'warning:units never placed', sampleProblems.join('|'));
  await page.keyboard.press('ArrowRight');
  const chkCard = await page.evaluate(() => ({ st: window.__player.state(), title: document.querySelector('#ccTitle').textContent, kicker: document.querySelector('#ccKicker').textContent, parts: document.querySelector('#ccPartsBox').offsetParent !== null, pic: document.querySelector('#ccPic').offsetParent !== null && document.querySelector('#ccPic').naturalWidth, tools: document.querySelector('#ccTools').textContent, text: document.querySelector('#ccBox').innerText }));
  ok('no parts: the opening card of a chapter of actions has no empty "Parts" list; it shows what the step shows, and its tools',
    chkCard.st.card === 'check' && chkCard.title === 'Check the motor' && /1 step$/.test(chkCard.kicker) && chkCard.parts === false && chkCard.pic === 420 && chkCard.tools.includes('calibration cable') && !/Parts|undefined|NaN/.test(chkCard.text), JSON.stringify(chkCard));
  await page.screenshot({ path: path.join(out, 'action_card.png') });
  await page.keyboard.press('Enter');
  ok('no parts: the step plays', (await st(page)).id === 'chk-010' && (await st(page)).playing === true);
  await settled(page);
  const chkRead = await page.evaluate(() => {
    const vis = (s) => { const e = document.querySelector(s); return !!e && e.offsetParent !== null && e.getBoundingClientRect().height > 0; };
    return { t: window.__player.state().t, title: document.querySelector('#title').textContent, text: document.querySelector('#text').textContent, parts: document.querySelectorAll('#parts li').length, partsBox: vis('#parts'), tools: document.querySelector('#tools').textContent, notes: document.querySelector('#notes').textContent, counter: document.querySelector('#counter').textContent, panel: document.querySelector('#panel').innerText, cover: window.__player.coverage() };
  });
  ok('no parts: title, text, tool and note are shown, the parts list is not there at all, nothing reads "undefined" or "NaN"',
    chkRead.t === 1 && chkRead.title === 'Calibrate the motor' && chkRead.text.startsWith('Connect the motor module') && chkRead.parts === 0 && chkRead.partsBox === false && chkRead.tools.includes('calibration cable') && chkRead.notes.includes('The shaft must turn freely.') && chkRead.counter === '8 / 17' && !/undefined|NaN/.test(chkRead.panel) && chkRead.cover > 0.01, JSON.stringify({ ...chkRead, panel: undefined }));
  await page.screenshot({ path: path.join(out, 'action_step.png') });
  await page.keyboard.press('ArrowRight');
  const afterChk = await st(page);
  await page.keyboard.press('ArrowLeft');
  const backToCard = await st(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  const backAgain = await st(page);
  ok('no parts: stepping forth and back over the step works like any other', afterChk.id === 'mg-010' && afterChk.card === 'module-gear' && backToCard.id === 'chk-010' && backToCard.card === null && backAgain.id === 'chk-010' && backAgain.card === null, JSON.stringify([afterChk, backToCard, backAgain]));
  await page.click('#menuBtn');
  const tocN3 = await page.evaluate(() => ({ heads: [...document.querySelectorAll('#toc h3')].map((h) => h.textContent), cur: (document.querySelector('#toc ol button[aria-current="step"]') || {}).textContent || '', n: document.querySelectorAll('#toc ol button').length }));
  ok('no parts: the contents list the step under its chapter', tocN3.n === 17 && tocN3.heads.join('|') === 'Base|Drive motor module|Check the motor|Fit the gearbox to the motor module|Top' && /^8Calibrate the motor/.test(tocN3.cur), JSON.stringify(tocN3));
  await page.close();

  // ---------------------------------------------------------------- 6. "show" is for one step, and a pure function of step and time
  const capN3 = async (name) => {
    const pg = await open('&capture=1#step=base-010', { width: 640, height: 420 }, undefined, name);
    const r = await pg.evaluate(() => {
      const P = window.__player, S = P.steps(), s = S.find((x) => x.id === 'chk-010');
      const shot = () => document.querySelector('#gl').toDataURL();
      const edge = () => {                                // drawn pixels on the outermost 2 % of the picture: something is cut off
        const gl = document.querySelector('#gl'), cv = document.createElement('canvas');
        cv.width = gl.width; cv.height = gl.height;
        const ctx = cv.getContext('2d'); ctx.drawImage(gl, 0, 0);
        const d = ctx.getImageData(0, 0, cv.width, cv.height).data, bx = Math.ceil(cv.width * 0.02), by = Math.ceil(cv.height * 0.02);
        let n = 0;
        for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
          if (x >= bx && x < cv.width - bx && y >= by && y < cv.height - by) continue;
          const k = (y * cv.width + x) * 4;
          if (Math.abs(d[k] - 238) + Math.abs(d[k + 1] - 240) + Math.abs(d[k + 2] - 242) > 12) n++;
        }
        return n;
      };
      const at = (t) => P.seek(s.index, t).visible;
      const vis = [at(0), at(s.camEnd / 2), at(s.camEnd), at(1)];
      const one = shot(), cover = P.coverage(), cut = edge(), view = P.view();
      P.seek('top-070', 0.4); P.seek(s.index, 1); const two = shot();
      P.seek('base-010', 1); P.seek(s.index, 0.3); P.seek(s.index, 1); const three = shot();
      const next = ['mg-010', 'mg-020', 'top-040', 'top-050'].map((id) => { const r = P.seek(id, 1); return { id, visible: r.visible, pic: shot() }; });
      const halfA = (P.seek(s.index, s.camEnd / 2), shot()); P.seek('mg-020', 1); const halfB = (P.seek(s.index, s.camEnd / 2), shot());
      return { step: { units: s.units, shows: s.shows, duration: s.duration, camEnd: s.camEnd, moveEnd: s.moveEnd, words: s.words }, vis, cover, cut, view, same: one === two && one === three, sameHalf: halfA === halfB, fades: halfA !== one, next,
        describe: P.describe('chk-010'), chapter: P.chapter('check'), picture: P.picture('check', 200).slice(0, 22), problems: P.problems().filter((p) => p.step === 'chk-010') };
    });
    if (name === 'steps.n3.json') { await pg.evaluate(() => window.__player.seek('chk-010', 1)); await pg.locator('#gl').screenshot({ path: path.join(out, 'show.png') }); }
    await pg.close();
    return r;
  };
  const withShow = await capN3('steps.n3.json'), noShow = await capN3('steps.n3b.json');
  ok('no parts: the step has a length like any other, no units, and its reading words are counted', withShow.step.units === 0 && withShow.step.duration > 1 && withShow.step.duration < 3 && withShow.step.camEnd > 0 && withShow.step.camEnd < withShow.step.moveEnd && withShow.step.moveEnd < 1 && withShow.step.words.title === 3 && withShow.step.words.notes > 0, JSON.stringify(withShow.step));
  ok('no parts: for tools the step has an empty parts list, its tools and notes; so has its chapter',
    withShow.describe.parts.length === 0 && withShow.describe.title === 'Calibrate the motor' && withShow.describe.tools.join() === 'calibration cable' && withShow.describe.notes.length === 1 && withShow.chapter.parts.length === 0 && withShow.chapter.steps === 1 && withShow.chapter.tools.join() === 'calibration cable' && !/undefined|NaN/.test(JSON.stringify([withShow.describe, withShow.chapter])), JSON.stringify([withShow.describe, withShow.chapter]));
  ok('show: the finished work of the named chapters is shown for this step, named by what the chapter builds (else by its title)', withShow.vis[3] === 12 && withShow.step.shows.join('|') === 'Motor module|Base' && withShow.cover > 0.02, JSON.stringify({ vis: withShow.vis, shows: withShow.step.shows, cover: withShow.cover }));
  ok('show: it comes up while the camera arrives', withShow.vis.join() === '0,12,12,12' && withShow.fades, JSON.stringify(withShow.vis));
  ok('show: everything that is shown is framed, nothing is cut off at the edge of the picture', withShow.cut === 0, 'drawn pixels on the edge: ' + withShow.cut);
  ok('show: a pure function of step and time: drawn again after other steps, the same picture (at the end and half way in)', withShow.same && withShow.sameHalf);
  ok('show: without it the step shows what its chapter shows (here nothing), and nothing fails', noShow.vis.join() === '0,0,0,0' && noShow.step.shows.length === 0 && noShow.problems.length === 0 && noShow.same && noShow.picture === '' && withShow.picture === 'data:image/png;base64,', JSON.stringify({ vis: noShow.vis, picture: noShow.picture }));
  ok('show: the steps after it show exactly what they show without it', withShow.next.every((x, k) => x.visible === noShow.next[k].visible && x.pic === noShow.next[k].pic) && withShow.next.map((x) => x.visible).join() === '8,9,17,26', withShow.next.map((x) => x.id + ':' + x.visible).join(' '));
  const pgBad = await open('&capture=1#step=chk-010', { width: 480, height: 360 }, undefined, 'steps.n3bad.json');
  const badShow = await pgBad.evaluate(() => ({ problems: window.__player.problems().filter((p) => p.step === 'chk-010'), visible: window.__player.seek('chk-010', 1).visible }));
  await pgBad.close();
  errors.splice(errorsN3, errors.length, ...errors.slice(errorsN3).filter((e) => !/unknown chapter "no-such-chapter" in "show"/.test(e)));     // the error this file is made to provoke
  ok('show: a chapter that does not exist is an error of the steps file, and the rest is shown', badShow.problems.length === 1 && badShow.problems[0].level === 'error' && /unknown chapter "no-such-chapter" in "show"/.test(badShow.problems[0].text) && badShow.visible === 8, JSON.stringify(badShow));
  // a chapter of actions with nothing to draw: no picture on its card, no empty box
  page = await open('#step=mod-030', undefined, undefined, 'steps.n3b.json');
  await settled(page);
  await page.keyboard.press('ArrowRight');
  const bareCard = await page.evaluate(() => ({ card: window.__player.state().card, pic: document.querySelector('#ccPic').offsetParent !== null, parts: document.querySelector('#ccPartsBox').offsetParent !== null, tools: document.querySelector('#ccTools').textContent }));
  await page.keyboard.press('Enter');
  await settled(page);
  ok('no parts: with nothing to draw the chapter card has no picture and no parts, and the step still plays', bareCard.card === 'check' && bareCard.pic === false && bareCard.parts === false && bareCard.tools.includes('calibration cable') && (await st(page)).id === 'chk-010' && (await st(page)).t === 1 && (await txt(page, '#title')) === 'Calibrate the motor', JSON.stringify(bareCard));
  await page.screenshot({ path: path.join(out, 'action_nothing.png') });
  await page.close();
  // the capture tool on such a step
  const capOut = path.join(data, 'cap-n3');
  const capRun = run('tools/capture.mjs', ['--data', data, '--steps', 'steps.n3.json', '--only', 'chk-010,mg-010', '--t', 'start,end', '--size', '480x360', '--sheet', '--out', capOut]);
  const capRep = fs.existsSync(path.join(capOut, 'capture.json')) ? JSON.parse(fs.readFileSync(path.join(capOut, 'capture.json'), 'utf8')) : { files: [], sheets: [] };
  ok('capture tool: a step without parts is drawn like any other (start and end, sheet)', capRun.code === 0 && capRep.files.length === 4 && capRep.files.filter((f) => f.step === 'chk-010').every((f) => f.visible === 12 && f.coverage > 0.02 && fs.statSync(f.file).size > 3000) && capRep.sheets.length === 1, capRun.err.slice(0, 300));

  // ---------------------------------------------------------------- 7. a step without parts, reviewed
  page = await open('&review=1#step=chk-010', undefined, undefined, 'steps.n3.json');
  await settled(page);
  await page.fill('#rvTitle', 'Calibrate the motor module');
  await page.fill('#rvText', 'Run the calibration before the gearbox goes on.');
  const b5 = await page.locator('#gl').boundingBox();
  await page.mouse.move(b5.x + 400, b5.y + 400); await page.mouse.down(); await page.mouse.move(b5.x + 560, b5.y + 330, { steps: 8 }); await page.mouse.up();
  await page.click('#rvView');
  await page.waitForTimeout(700);
  await page.click('#rvApprove');
  const rvN3 = await page.evaluate(() => ({ title: document.querySelector('#title').textContent, status: document.querySelector('#rvStatus').textContent, edited: document.querySelector('#rvEdited').textContent, problems: window.__player.problems().filter((p) => p.step === 'chk-010').length, vis: document.querySelector('#parts').offsetParent !== null, toc: (document.querySelector('#toc ol button[aria-current="step"]') || {}).textContent || '' }));
  ok('review: a step without parts is edited, given a view and approved like any other', rvN3.title === 'Calibrate the motor module' && rvN3.status.includes('approved') && rvN3.edited === 'Your edits on this step: title, text, view.' && rvN3.problems === 0 && rvN3.vis === false && rvN3.toc.includes('Calibrate the motor module') && rvN3.toc.includes('approved'), JSON.stringify(rvN3));
  await page.click('#rvDown');
  const movedN3 = { ...(await st(page)), chapter: await txt(page, '#chapName'), up: await page.locator('#rvUp').getAttribute('title') };
  await page.click('#rvUp');
  ok('review: the only step of a chapter moves into the next chapter and back into its own, which was empty meanwhile', movedN3.id === 'chk-010' && movedN3.chapter === 'Fit the gearbox to the motor module' && /"Check the motor", which has no step now/.test(movedN3.up) && (await st(page)).id === 'chk-010' && (await txt(page, '#chapName')) === 'Check the motor', JSON.stringify(movedN3));
  await page.click('#rvSave');
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  const svN3 = stepOf(JSON.parse(fs.readFileSync(path.join(data, 'steps.n3.json'), 'utf8')), 'chk-010');
  ok('review: saved with its empty parts list and its "show" untouched', Array.isArray(svN3.parts) && svN3.parts.length === 0 && JSON.stringify(svN3.show) === '["motor-module","base"]' && svN3.title === 'Calibrate the motor module' && svN3.status === 'approved' && svN3.chapter === 'check' && Number.isFinite(svN3.camera.zoom) && svN3.camera.target.length === 3 && JSON.stringify(svN3.edited) === '["title","text","camera"]', JSON.stringify(svN3));
  await page.close();
  writeJson('steps.n3.json', n3);
  fs.rmSync(path.join(data, 'steps.n3.json.bak'), { force: true });

  // ---------------------------------------------------------------- 8. a module that continues a module
  page = await open('#step=mg-010', undefined, undefined, 'steps.n3.json');
  await settled(page);
  const startRow = await page.evaluate(() => ({ rows: [...document.querySelectorAll('#parts li')].map((l) => l.textContent), tip: (document.querySelector('#parts li[data-sub]') || {}).title || '', imgs: [...document.querySelectorAll('#parts img')].map((i) => i.naturalWidth) }));
  ok('module: "Start with the motor module" in the chapter that continues it names the module by the chapter that built it', startRow.rows.length === 1 && /^1 ×\s*Motor modulebuilt on the bench \u00b7 8 parts$/.test(startRow.rows[0]) && startRow.tip === 'Motor module, built on the bench: 8 parts' && startRow.imgs.join() === '168', JSON.stringify(startRow));
  await page.evaluate(() => { location.hash = '#step=top-050'; });
  await page.waitForFunction(() => window.__player.state().id === 'top-050', null, { timeout: 15000 });
  await settled(page);
  const nested = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('#parts li')].map((l) => l.textContent),
    tip: (document.querySelector('#parts li[data-sub]') || {}).title || '',
    tool: window.__player.describe('top-050').parts.map((x) => [x.name, x.kind, x.line, x.count, x.sub]),
    cards: ['module-gear', 'top'].map((c) => window.__player.chapter(c).parts.filter((x) => x.sub).map((x) => x.name + '|' + x.kind).join(';')),
    hidden: [window.__player.seek('top-040', 1).visible, window.__player.seek('top-050', 1).visible],
  }));
  ok('module: the mount step names the piece by the LAST chapter that built or moved any of it: parts row, tooltip, data for video and print',
    nested.rows.length === 1 && /^1 ×\s*Motor module with gearboxbuilt on the bench \u00b7 9 parts$/.test(nested.rows[0]) && nested.tip === 'Motor module with gearbox, built on the bench: 9 parts' &&
    JSON.stringify(nested.tool) === JSON.stringify([['Motor module with gearbox', 'built on the bench \u00b7 9 parts', 'Motor module with gearbox, built on the bench: 9 parts', 1, true]]), JSON.stringify(nested));
  ok('module: the chapter cards say the same: the gearbox chapter brings in the motor module, the top the motor module with gearbox', nested.cards[0] === 'Motor module|built on the bench \u00b7 8 parts' && nested.cards[1] === 'Motor module with gearbox|built on the bench \u00b7 9 parts', JSON.stringify(nested.cards));
  ok('module: the module stays out of the chapter that mounts it until its mount step', nested.hidden.join() === '17,26', nested.hidden.join());
  await page.screenshot({ path: path.join(out, 'nested_module.png') });
  await page.close();
  // ---------------------------------------------------------------- 9. an optional chapter
  // steps.n7.json: the sample with the last step of the base (the cover plate) in a chapter of its own that is optional
  // and that no later chapter has in its context. steps.n7bad.json: the top shows it all the same, and another
  // chapter carries an "optional" that is not a text.
  const COND = 'Only if the table is turned by a motor.';
  const n7 = structuredClone(sample);
  n7.chapters.splice(1, 0, { id: 'base-opt', title: 'Cover plate', context: ['base'], optional: COND });
  stepOf(n7, 'base-040').chapter = 'base-opt';
  writeJson('steps.n7.json', n7);
  const n7bad = structuredClone(n7);
  n7bad.chapters.find((c) => c.id === 'top').context = ['base', 'base-opt'];
  n7bad.chapters.find((c) => c.id === 'motor-module').optional = 5;
  writeJson('steps.n7bad.json', n7bad);
  page = await open('#step=base-030', undefined, undefined, 'steps.n7.json');
  await settled(page);
  const n7Problems = (await page.evaluate(() => window.__player.problems())).map((p) => p.level + ':' + p.text.replace(/^\d+ of \d+ units are never placed.*$/, 'units never placed'));
  ok('optional: a steps file with an optional chapter has no problem of its own', n7Problems.join('|') === 'warning:units never placed', n7Problems.join('|'));
  await page.keyboard.press('ArrowRight');
  const optCard = await page.evaluate(() => ({ card: window.__player.state().card, kicker: document.querySelector('#ccKicker').textContent, title: document.querySelector('#ccTitle').textContent, opt: document.querySelector('#ccOptional').offsetParent !== null ? document.querySelector('#ccOptional').textContent : null, parts: document.querySelectorAll('#ccParts li').length }));
  ok('optional: the opening card of the chapter says "optional" and gives the condition', optCard.card === 'base-opt' && optCard.kicker === 'Chapter 2 of 4 \u00b7 1 step \u00b7 optional' && optCard.title === 'Cover plate' && optCard.opt === 'Optional' + COND && optCard.parts === 1, JSON.stringify(optCard));
  await page.screenshot({ path: path.join(out, 'optional_card.png') });
  await page.keyboard.press('Enter');
  await settled(page);
  const optStep = await page.evaluate(() => ({ id: window.__player.state().id, opt: document.querySelector('#stepOpt').offsetParent !== null ? document.querySelector('#stepOpt').textContent : null, counter: document.querySelector('#counter').textContent, no: document.querySelector('#stepNoText').textContent, crumb: document.querySelector('#chapName').textContent, live: document.querySelector('#live').textContent }));
  ok('optional: its step says "optional" with the condition; the counts are those of the whole manual', optStep.id === 'base-040' && optStep.opt === 'Optional' + COND && optStep.counter === '4 / 14' && optStep.no === 'Step 4 of 14' && optStep.crumb === 'Cover plate', JSON.stringify(optStep));
  await page.screenshot({ path: path.join(out, 'optional_step.png') });
  await page.keyboard.press('ArrowLeft');
  await settled(page);
  const notOpt = await page.evaluate(() => ({ id: window.__player.state().id, shown: document.querySelector('#stepOpt').offsetParent !== null, text: document.querySelector('#stepOpt').textContent }));
  ok('optional: a step of another chapter carries no such mark', notOpt.id === 'base-030' && notOpt.shown === false && notOpt.text === '', JSON.stringify(notOpt));
  await page.click('#menuBtn');
  const optToc = await page.evaluate(() => ({ heads: [...document.querySelectorAll('#toc h3')].map((h) => h.textContent + (h.dataset.optional ? ' [optional]' : '')), cond: [...document.querySelectorAll('#toc .tocOpt')].map((p) => p.textContent + '|' + (p.previousElementSibling.tagName + ':' + p.previousElementSibling.textContent) + '|' + p.nextElementSibling.tagName), n: document.querySelectorAll('#toc ol button').length, state: document.querySelector('#manualState .long').textContent }));
  ok('optional: the contents mark the chapter and give the condition under its name; every step is still listed and counted', optToc.heads.join('|') === 'Base|Cover plateoptional [optional]|Drive motor module|Top' && optToc.cond.join() === COND + '|H3:Cover plateoptional|OL' && optToc.n === 14 && /^13 of 14 steps proposed, 1 approved/.test(optToc.state), JSON.stringify(optToc));
  await page.screenshot({ path: path.join(out, 'optional_contents.png') });
  await page.close();
  const pgOpt = await open('&capture=1#step=base-010', { width: 640, height: 420 }, undefined, 'steps.n7.json');
  const optData = await pgOpt.evaluate(() => {
    const P = window.__player;
    return { step: P.describe('base-040'), other: P.describe('base-030'), chapter: P.chapter('base-opt'), base: P.chapter('base'), steps: P.steps().filter((s) => s.optional).map((s) => s.id), manual: P.manual(),
      vis: ['base-030', 'base-040', 'mod-010', 'top-010'].map((id) => P.seek(id, 1).visible) };
  });
  await pgOpt.close();
  const pgPlain = await open('&capture=1#step=base-010', { width: 640, height: 420 }, undefined, 'steps.sample.json');
  const plainVis = await pgPlain.evaluate(() => ['base-030', 'base-040', 'mod-010', 'top-010'].map((id) => window.__player.seek(id, 1).visible));
  await pgPlain.close();
  ok('optional: for tools the step and the chapter carry "optional" and the condition, and nothing else changes',
    optData.step.optional === true && optData.step.condition === COND && optData.step.number === 4 && optData.step.total === 14 && optData.other.optional === false && optData.other.condition === '' &&
    optData.chapter.optional === true && optData.chapter.condition === COND && optData.chapter.steps === 1 && optData.chapter.of === 4 && optData.base.optional === false && optData.steps.join() === 'base-040' && optData.manual.total === 14, JSON.stringify({ ...optData, step: { ...optData.step, parts: undefined }, chapter: { ...optData.chapter, parts: undefined }, other: undefined, base: undefined }));
  ok('optional: its parts are there while it is built and gone in the chapters after it', optData.vis.join() === '3,4,1,4' && plainVis.join() === '3,4,1,5', 'with the optional chapter ' + optData.vis.join() + ', the same steps in one chapter ' + plainVis.join());
  // an optional chapter that is built instead of another: the cover plate (base-040) in a chapter of its own that everybody
  // builds and the top shows; the last step of the top in an optional chapter at the end that takes the plate's place
  {
    const M = modelOf(PARTS), planOf = (doc) => buildPlan(doc, M.units, M.mates);
    const n8 = structuredClone(sample), lastTop = n8.steps.filter((s) => s.chapter === 'top').at(-1), before = n8.steps[n8.steps.indexOf(lastTop) - 1];
    n8.chapters.splice(1, 0, { id: 'plate', title: 'Cover plate', context: ['base'] });
    stepOf(n8, 'base-040').chapter = 'plate';
    n8.chapters.find((c) => c.id === 'top').context = ['base', 'plate'];
    n8.chapters.push({ id: 'tool', title: 'Tool', context: ['base', 'top'], optional: 'Only with the tool.', 'instead of': ['plate'] });
    lastTop.chapter = 'tool';
    const plan = planOf(n8), told = (pl) => pl.problems.filter((x) => /instead of/.test(x.text)).map((x) => x.level + ':' + x.text);
    const plate = stepOf(n8, 'base-040').parts.flatMap((x) => x.units).map((u) => plan.byId.get(u).index), tool = lastTop.parts.flatMap((x) => x.units).filter((u) => plan.firstStep[plan.byId.get(u).index] === n8.steps.indexOf(lastTop)).map((u) => plan.byId.get(u).index);
    const homeAt = (s) => new Set(plan.steps[n8.steps.indexOf(s)].home);
    ok('instead of: a chapter that is built instead of another has no problem of its own', told(plan).length === 0 && insteadOf(n8.chapters.at(-1)).join() === 'plate' && insteadOf(n8.chapters[1]).length === 0, told(plan).join('|'));
    ok('instead of: what it takes the place of is there in the chapter before and gone while it is built', plate.length > 0 && plate.every((ui) => homeAt(before).has(ui)) && !plate.some((ui) => homeAt(lastTop).has(ui)), JSON.stringify({ plate, before: [...homeAt(before)].length, now: [...homeAt(lastTop)].length }));
    ok('instead of: the finished machine shows what everybody builds, without its parts', tool.length > 0 && tool.every((ui) => plan.replaced.has(ui)) && !plate.some((ui) => plan.replaced.has(ui)) && plan.replaced.size === tool.length, JSON.stringify({ tool, replaced: [...plan.replaced] }));
    const shows = structuredClone(n8), plain = structuredClone(n8), lost = structuredClone(n8), text = structuredClone(n8);
    shows.chapters.at(-1).context.push('plate');
    delete plain.chapters.at(-1).optional;
    lost.chapters.at(-1)['instead of'] = ['plate', 'nowhere'];
    text.chapters.at(-1)['instead of'] = 'plate';
    ok('instead of: a chapter that shows what it is built instead of, one that is not optional, an unknown chapter and a text are each said',
      /^warning:.*is built instead of the chapter "plate" but shows it/.test(told(planOf(shows)).join()) && /^warning:.*has an "instead of" but is not optional/.test(told(planOf(plain)).join()) && planOf(plain).replaced.size === 0 &&
      /^error:.*unknown chapter "nowhere" in "instead of"/.test(told(planOf(lost)).join()) && /^warning:.*"instead of" that is not a list of chapter ids/.test(told(planOf(text)).join()) && planOf(text).replaced.size === 0,
      [shows, plain, lost, text].map((d) => told(planOf(d)).join()).join(' | '));
  }
  // Parts that are taken out again: an entry with "out": true. The new parts of one step leave in a later step; from the step
  // after that they are in no picture, the finished machine is shown without them, and the list of all parts still counts them.
  {
    const M = modelOf(PARTS), planOf = (doc) => buildPlan(doc, M.units, M.mates), plain = planOf(sample), doc = structuredClone(sample);
    const later = (u, i) => doc.steps.slice(i + 1).some((s) => (s.parts || []).some((p) => p.units.includes(u)));
    const fits = (p, i) => p.motion !== 'appear' && Array.isArray(p.from) && Math.hypot(...p.from) > 1 && p.units.every((u) => plain.firstStep[plain.byId.get(u).index] === i && !later(u, i));
    const homeIn = (pl, i, list) => list.every((x) => pl.steps[i].home.includes(x));
    let a = -1, entry = null, after = [];
    doc.steps.forEach((s, i) => { for (const p of s.parts || []) { const at = doc.steps.map((_, j) => j).filter((j) => j > i && fits(p, i) && homeIn(plain, j, p.units.map((u) => plain.byId.get(u).index))); if (at.length > after.length) { a = i; entry = p; after = at; } } });
    const ids = entry ? entry.units : [], ui = ids.map((u) => plain.byId.get(u).index), b = after[Math.floor((after.length - 1) / 2)];
    const leave = { units: ids, from: entry ? entry.from.slice() : [0, 0, 1], motion: 'slide', spin: !!(entry && entry.spin), out: true };
    if (b !== undefined) doc.steps[b].parts = [...(doc.steps[b].parts || []), leave];
    const plan = planOf(doc), s = plan.steps[b], st = makeState(M.units.length), T = s.timing, turn = s.entries.at(-1).turn;
    const at = (t) => { evaluate(plan, b, t, st); return { seen: ui.map((x) => st.visible[x]).join(''), off: ui.map((x) => [...st.offset.slice(x * 3, x * 3 + 3)]), spin: ui.map((x) => st.spin[x]), trails: st.trails.length, moving: st.moving }; };
    const inTurn = (k, f) => T.camEnd + ((k + f) / s.turns) * (T.moveEnd - T.camEnd), along = (o) => { const f = leave.from, l = Math.hypot(...f), d = (o[0] * f[0] + o[1] * f[1] + o[2] * f[2]) / l; return Math.hypot(o[0] - f[0] * d / l, o[1] - f[1] * d / l, o[2] - f[2] * d / l) < 1e-3 ? d / l : NaN; };
    const start = at(0), mid = at(inTurn(turn, 0.5)), end = at(1), gone = after.filter((i) => i > b);
    ok('taken out: the sample has parts to try it on, with steps before and after', a >= 0 && b > a && gone.length > 0 && ids.length > 0, JSON.stringify({ a, b, after, ids }));
    ok('taken out: the file has no new problem, and the plain one knows no such parts', plan.problems.length === plain.problems.length && plain.goneAt.every((g) => g === -1) && plain.steps.every((x) => x.taken.length === 0), plan.problems.filter((x) => !plain.problems.some((y) => y.text === x.text)).map((x) => x.text).join(' | '));
    ok('taken out: they stay where they were until that step, and are in no picture after it', after.filter((i) => i < b).every((i) => homeIn(plan, i, ui)) && gone.every((i) => !ui.some((x) => plan.steps[i].home.includes(x) || plan.steps[i].own.includes(x))) && ui.every((x) => plan.goneAt[x] === b && plan.replaced.has(x)) && s.taken.join() === ui.join(), JSON.stringify({ a, b, after, before: after.filter((i) => i < b).map((i) => homeIn(plan, i, ui)), gone: gone.map((i) => [plan.steps[i].home.includes(ui[0]), plan.steps[i].own.includes(ui[0])]), goneAt: ui.map((x) => plan.goneAt[x]), replaced: ui.map((x) => plan.replaced.has(x)), taken: s.taken }));
    ok('taken out: at the start of the step they are in their place, half way they are on the way out, at the end they are gone', /^1+$/.test(start.seen) && start.off.every((o) => Math.hypot(...o) < 1e-6) && /^1+$/.test(mid.seen) && mid.off.every((o) => Math.abs(along(o) - 0.5) < 1e-3) && /^0+$/.test(end.seen) && mid.trails > 0 && mid.moving === ids.length && end.moving === 0, JSON.stringify({ start: start.seen, mid: mid.off.map(along), end: end.seen, trails: mid.trails }));
    // the still picture of such a step: the parts at the end of their way, each joined to its place by a line
    const tOut = outMoment(plan, b); evaluate(plan, b, tOut === null ? 1 : tOut, st);
    const stillOff = ui.map((x) => along([...st.offset.slice(x * 3, x * 3 + 3)])), seats = ui.map((x) => M.units[x].centre), f = leave.from;
    const joined = st.trails.map((l) => [seats.some((c) => Math.hypot(l[0] - c[0], l[1] - c[1], l[2] - c[2]) < 1e-3) || st.trails.length === 1, Math.hypot(l[3] - l[0], l[4] - l[1], l[5] - l[2]) / Math.hypot(...f)]);
    ok('taken out: the moment for a still picture shows them at the end of their way, joined to their place; a step that takes nothing out has none', tOut !== null && outMoment(plain, b) === null && outMoment(plan, a) === null
      && ui.every((x) => st.visible[x] === 1) && stillOff.every((d) => d > 0.97 && d < 0.999) && joined.length > 0 && joined.every((j) => j[0] && j[1] > 0.97 && j[1] < 0.999), JSON.stringify({ tOut, stillOff, joined }));
    ok('taken out: screws turn the other way on the way out', !leave.spin || mid.spin.every((x) => x < 0), JSON.stringify(mid.spin));
    const rows = partsList(plan, b), outRow = rows.filter((r) => r.out), plainRows = partsList(plain, b).map((r) => r.key).join();
    ok('taken out: the parts list of the step has a line of its own for them, and the other lines are as before', outRow.length === 1 && !outRow[0].sub && outRow[0].units.slice().sort().join() === ui.slice().sort().join() && rows.filter((r) => !r.out).map((r) => r.key).join() === plainRows && partsList(plan, a).every((r) => !r.out), JSON.stringify(rows.map((r) => [r.key, r.out])));
    const count = (pl, ch) => chapterNeeds(pl, ch).rows.map((r) => r.key + ':' + r.units.length).sort().join();
    ok('taken out: what a chapter needs, and the list of all parts, count them once, where they go in', count(plan, null) === count(plain, null) && count(plan, s.src.chapter) === count(plain, s.src.chapter) && chapterNeeds(plan, null).rows.every((r) => !r.out), count(plan, s.src.chapter));
    // said, not guessed: taken out before they are in, listed again after they are out, "out" that is not true
    const early = structuredClone(sample), again = structuredClone(doc), odd = structuredClone(sample), told = (pl, re) => pl.problems.filter((x) => re.test(x.text)).map((x) => x.level).join();
    early.steps[0].parts = [...(early.steps[0].parts || []), leave];
    again.steps[gone.at(-1)].parts = [...(again.steps[gone.at(-1)].parts || []), { units: ids, from: leave.from, motion: 'slide', spin: false }];
    odd.steps[a].parts.find((p) => p.units.join() === ids.join()).out = 'yes';
    const first = planOf(early), twice = planOf(again);
    ok('taken out before any step puts them in: said, and they are not shown there', (a === 0 || told(first, /is taken out here, but no earlier step puts it in/) === ids.map(() => 'warning').join()) && (a === 0 || first.goneAt.every((g) => g === -1)), told(first, /taken out/));
    ok('listed again after they were taken out: said, and they stay out', told(twice, /was taken out in step \d+: it is not shown here/) === ids.map(() => 'warning').join() && !ui.some((x) => twice.steps[gone.at(-1)].own.includes(x)), told(twice, /taken out/));
    ok('"out" that is not true: said, and the parts come in as usual', told(planOf(odd), /"out" is true for parts that are taken out/) === 'warning' && planOf(odd).goneAt.every((g) => g === -1), told(planOf(odd), /"out"/));
    // in one step they come in with what they sit on and then leave: the entry that brings them is not undone by the one that takes them
    const both = structuredClone(sample), lift = [0, 0, 50];
    both.steps[b].parts = [{ units: ids, from: lift, motion: 'slide', spin: false }, leave];
    const p2 = planOf(both), s2 = p2.steps[b], T2 = s2.timing, st2 = makeState(M.units.length), off2 = (k, f) => { evaluate(p2, b, T2.camEnd + ((k + f) / s2.turns) * (T2.moveEnd - T2.camEnd), st2); return ui.map((x) => [...st2.offset.slice(x * 3, x * 3 + 3)]); };
    const riding = off2(0, 0.5), leaving = off2(1, 0.5);
    // on the page: the row of the step says it, and so does what the video and the PDF are told
    fs.writeFileSync(path.join(data, 'steps.out.json'), JSON.stringify(doc, null, 2) + '\n');
    const pOut = await open('#step=' + doc.steps[b].id, undefined, {}, 'steps.out.json');
    const shownOut = await pOut.evaluate((id) => ({ rows: [...document.querySelectorAll('#parts li')].map((li) => [li.dataset.out || '', (li.querySelector('.out') || {}).textContent || '']),
      told: window.__player.describe(id).parts.map((x) => [x.out, x.kind, x.count]) }), doc.steps[b].id);
    await pOut.context().close();
    ok('taken out: the page writes "taken out" into that row only, and tells the video and the PDF so', shownOut.rows.filter((r) => r[0] === '1' && r[1] === 'taken out').length === 1 && shownOut.rows.filter((r) => r[0] || r[1]).length === 1
      && shownOut.told.filter((x) => x[0] === true && /(^|, )taken out$/.test(x[1]) && x[2] === ids.length).length === 1 && shownOut.told.filter((x) => x[0] || /taken out/.test(x[1])).length === 1, JSON.stringify(shownOut));
    ok('in one step: they ride in with the entry that moves them, then they leave', s2.turns === 2 && riding.every((o) => Math.abs(o[2] - 25) < 1e-3 && Math.hypot(o[0], o[1]) < 1e-6) && leaving.every((o) => Math.abs(along(o) - 0.5) < 1e-3) && told(p2, /taken out|already placed|listed twice/) === '' && partsList(p2, b).filter((r) => r.units.some((x) => ui.includes(x))).map((r) => r.out).join() === 'true', JSON.stringify({ riding, leaving: leaving.map(along), told: p2.problems.map((x) => x.text).slice(0, 3) }));
  }
  // The finished machine from the side the manual says: cover.view, a direction in CAD axes as camera.dir of a step. Without
  // one the usual side; one that is no direction is said and not used. The pictures of chapters stay as they were.
  {
    const M = modelOf(PARTS), said = (doc) => buildPlan(doc, M.units, M.mates).problems.filter((x) => /"view" of the cover/.test(x.text)).map((x) => x.level).join();
    const turned = structuredClone(sample), odd = structuredClone(sample);
    turned.cover = { ...(turned.cover || {}), view: [-1, 0.4, 0.3] };
    odd.cover = { ...(odd.cover || {}), view: 'front' };
    writeJson('steps.view.json', turned);
    writeJson('steps.viewbad.json', odd);
    ok('cover view: a direction is taken as it is said; anything else is said and not used',
      coverView(turned).join() === '-1,0.4,0.3' && coverView(odd) === null && coverView(sample) === null && coverView({ cover: { view: [0, 0, 0] } }) === null && coverView({ cover: { view: [1, 0] } }) === null
      && said(turned) === '' && said(sample) === '' && said(odd) === 'warning', JSON.stringify([coverView(turned), coverView(odd), said(turned), said(sample), said(odd)]));
    const drawn = async (name) => {
      const p = await open('&capture=1#step=base-010', { width: 640, height: 420 }, undefined, name);
      const r = await p.evaluate((one) => ({ all: window.__player.picture(null, 200), chapter: window.__player.picture('base', 200), units: window.__player.picture(one, 200) }), sample.steps[0].parts[0].units.slice(0, 1));
      await p.close();
      return r;
    };
    const usual = await drawn(NAME), other = await drawn('steps.view.json'), bad = await drawn('steps.viewbad.json');
    ok('cover view: the finished machine is drawn from that side; a chapter and a list of parts as before; no direction, the usual side',
      other.all.length > 2000 && other.all !== usual.all && other.chapter === usual.chapter && other.units === usual.units && bad.all === usual.all,
      JSON.stringify({ turned: other.all !== usual.all, chapter: other.chapter === usual.chapter, units: other.units === usual.units, bad: bad.all === usual.all, size: other.all.length }));
  }
  // The notice of the manual: cover.note, a sentence or two. It stands above the lists of the first page and of the card behind "?",
  // never on the card of a chapter. Anything that is no text is said and not shown.
  {
    const M = modelOf(PARTS), said = (doc) => buildPlan(doc, M.units, M.mates).problems.filter((x) => /"note" of the cover/.test(x.text)).map((x) => x.level).join();
    const noted = structuredClone(sample), odd = structuredClone(sample);
    noted.cover = { ...(noted.cover || {}), note: '  A first version: not built yet.  ' };
    odd.cover = { ...(odd.cover || {}), note: ['a list'] };
    writeJson('steps.note.json', noted);
    ok('cover note: a text is taken without its edges; anything else is said and not shown',
      coverNote(noted) === 'A first version: not built yet.' && coverNote(odd) === '' && coverNote(sample) === '' && coverNote({ cover: { note: '   ' } }) === '' && coverNote({}) === ''
      && said(noted) === '' && said(sample) === '' && said(odd) === 'warning', JSON.stringify([coverNote(noted), coverNote(odd), said(noted), said(sample), said(odd)]));
    const p = await open('', { width: 1000, height: 700 }, undefined, 'steps.note.json');
    const shown = () => p.evaluate(() => { const n = document.querySelector('#ccNote'); return { card: !document.querySelector('#chapterCard').hidden, help: document.querySelector('#ccBox').classList.contains('help'), note: n.offsetParent !== null ? n.textContent : null }; });
    const onChapter = await shown();
    await p.click('#ccGo');
    await settled(p);
    await p.click('#helpBtn');
    const onHelp = await shown();
    await p.close();
    ok('cover note: the card behind "?" shows it, the card of a chapter does not',
      onChapter.card && onChapter.note === null && onHelp.card && onHelp.help && onHelp.note === 'A first version: not built yet.', JSON.stringify([onChapter, onHelp]));
  }
  page = await open('&review=1#step=base-040', undefined, undefined, 'steps.n7.json');
  await settled(page);
  const optRv = await page.evaluate(() => ({ opt: document.querySelector('#stepOpt').offsetParent !== null ? document.querySelector('#stepOpt').textContent : null, status: document.querySelector('#rvStatus').textContent, heads: [...document.querySelectorAll('#toc h3[data-optional]')].map((h) => h.textContent) }));
  await page.click('#rvApprove');
  const optRv2 = await page.evaluate(() => ({ opt: document.querySelector('#stepOpt').offsetParent !== null ? document.querySelector('#stepOpt').textContent : null, status: document.querySelector('#rvStatus').textContent }));
  ok('optional: the review view shows the same mark, on an approved step and on a proposed one', optRv.opt === 'Optional' + COND && optRv.heads.join() === 'Cover plateoptional' && optRv.status.includes('approved') && optRv2.opt === 'Optional' + COND && optRv2.status.includes('proposed'), JSON.stringify([optRv, optRv2]));
  await page.screenshot({ path: path.join(out, 'optional_review.png') });
  await page.close();
  const pgOptBad = await open('&capture=1#step=top-010', { width: 480, height: 360 }, undefined, 'steps.n7bad.json');
  const optBad = await pgOptBad.evaluate(() => ({ problems: window.__player.problems().filter((p) => /optional/.test(p.text)).map((p) => p.level + ':' + p.text), visible: window.__player.seek('top-010', 1).visible, mod: window.__player.chapter('motor-module').optional }));
  await pgOptBad.close();
  ok('optional: a chapter that shows an optional one, and an "optional" that is not a text, are problems of the steps file', optBad.problems.length === 2 && optBad.problems.some((p) => /^warning:chapter "top" shows the optional chapter "base-opt"/.test(p)) && optBad.problems.some((p) => /^warning:chapter "motor-module" has an "optional" that is not a text/.test(p)) && optBad.visible === 5 && optBad.mod === false, JSON.stringify(optBad));
  const capOpt = path.join(data, 'cap-n7');
  const capOptRun = run('tools/capture.mjs', ['--data', data, '--steps', 'steps.n7.json', '--only', 'base-040,top-010', '--t', 'end', '--size', '480x360', '--sheet', '--out', capOpt]);
  ok('capture tool: steps of an optional chapter are drawn like any other', capOptRun.code === 0 && fs.existsSync(path.join(capOpt, 'sheet_01.png')) && JSON.parse(fs.readFileSync(path.join(capOpt, 'capture.json'), 'utf8')).files.length === 2, capOptRun.err.slice(0, 300));
  // ---------------------------------------------------------------- 10. camera "up"
  // steps.n5.json: the sample with an up of its own on two steps of the motor module (the CAD axis that is furthest from
  // the model's up); steps.n5b.json: the opposite up; steps.n5bad.json: an "up" that is no direction.
  const cadUp = JSON.parse(fs.readFileSync(path.join(data, 'model', 'parts.json'), 'utf8')).cadUp || [0, 1, 0];
  const UPV = [0, 0, 0];
  UPV[[0, 1, 2].reduce((m, k) => (Math.abs(cadUp[k]) < Math.abs(cadUp[m]) ? k : m), 0)] = 1;
  const n5 = structuredClone(sample);
  for (const id of ['mod-020', 'mod-030']) stepOf(n5, id).camera.up = UPV.slice();
  writeJson('steps.n5.json', n5);
  const n5b = structuredClone(n5);
  for (const id of ['mod-020', 'mod-030']) stepOf(n5b, id).camera.up = UPV.map((x) => -x);
  writeJson('steps.n5b.json', n5b);
  const n5bad = structuredClone(sample);
  stepOf(n5bad, 'mod-020').camera.up = 'z';
  writeJson('steps.n5bad.json', n5bad);
  const upOf = async (name) => {
    const pg = await open('&capture=1#step=base-010', { width: 640, height: 420 }, undefined, name);
    const r = await pg.evaluate(() => {
      const P = window.__player, s = P.steps().find((x) => x.id === 'mod-020');
      const shot = () => document.querySelector('#gl').toDataURL();
      const at = (id, t) => { P.seek(id, t); return P.view(); };
      const plain = at('mod-010', 1), own = at('mod-020', 1), one = shot();
      P.seek('top-070', 0.3); P.seek('mod-020', 1); const two = shot();
      const half = at('mod-020', s.camEnd / 2), next = at('mod-030', 0), after = at('top-010', 1);
      P.seek('base-020', 1); const base = shot();
      const pics = { mod: P.picture('motor-module', 200), base: P.picture('base', 200), again: (P.forget(), P.picture('motor-module', 200)), row: P.chapter('top').parts.filter((r) => r.sub).map((r) => r.picture).join('|') };
      return { plain, own, half, next, after, same: one === two, base, pics, problems: P.problems().filter((p) => /"up"/.test(p.text)).map((p) => p.level + ':' + p.step + ':' + p.text) };
    });
    await pg.close();
    return r;
  };
  const upA = await upOf('steps.n5.json'), upB = await upOf('steps.n5b.json'), upNo = await upOf('steps.sample.json'), upBad = await upOf('steps.n5bad.json');
  const rotate = (q, v) => { const [x, y, z, w] = q, [a, b, c] = v; const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a); return [a + w * tx + (y * tz - z * ty), b + w * ty + (z * tx - x * tz), c + w * tz + (x * ty - y * tx)]; };
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const screenUp = (v) => rotate(v.quat, [0, 1, 0]), screenRight = (v) => rotate(v.quat, [1, 0, 0]);
  ok('camera up: a step with its own up is drawn with that direction up on the screen; steps without one keep the model\'s up',
    Math.abs(Math.hypot(...upA.own.up) - 1) < 1e-6 && Math.abs(upA.own.up[1]) < 0.99 && dot3(screenUp(upA.own), upA.own.up) > 0.3 && Math.abs(dot3(screenRight(upA.own), upA.own.up)) < 1e-6 &&
    upA.plain.up.join() === '0,1,0' && upA.after.up.join() === '0,1,0' && Math.abs(dot3(screenRight(upA.plain), [0, 1, 0])) < 1e-6, JSON.stringify({ up: upA.own.up, onScreen: dot3(screenUp(upA.own), upA.own.up) }));
  ok('camera up: the opposite up turns the picture upside down', dot3(upA.own.up, upB.own.up) < -0.999999 && dot3(screenUp(upA.own), screenUp(upB.own)) < -0.99, 'screen up of the one times the other: ' + dot3(screenUp(upA.own), screenUp(upB.own)).toFixed(4));
  ok('camera up: the change from the step before is soft (half way the up is between the two), and the next step with the same up starts with it',
    dot3(upA.half.up, [0, 1, 0]) < 0.999 && dot3(upA.half.up, upA.own.up) < 0.999 && dot3(upA.half.up, [0, 1, 0]) > dot3(upA.own.up, [0, 1, 0]) && Math.abs(Math.hypot(...upA.half.up) - 1) < 1e-6 && dot3(upA.next.up, upA.own.up) > 0.999999, JSON.stringify({ half: upA.half.up, to: upA.own.up }));
  ok('camera up: a pure function of step and time, and steps without it are drawn exactly as in a file that has none', upA.same && upA.base === upNo.base && ['pos', 'quat', 'up'].every((k) => upA.plain[k].join() === upNo.plain[k].join()) && ['pos', 'quat', 'up'].every((k) => upA.after[k].join() === upNo.after[k].join()) && upA.problems.length === 0);
  ok('camera up: an "up" that is no direction is a warning, and the model\'s up is used', upBad.problems.length === 1 && /^warning:mod-020:camera "up" is not a direction/.test(upBad.problems[0]) && upBad.own.up.join() === '0,1,0' && ['pos', 'quat'].every((k) => upBad.own[k].join() === upNo.own[k].join()), JSON.stringify(upBad.problems));
  ok('camera up: the picture of a finished chapter, and of the module it built in a parts list, stand as the chapter\'s last step shows them; chapters without an up keep their picture',
    upA.pics.mod.startsWith('data:image/png') && upA.pics.mod === upA.pics.again && upA.pics.mod !== upNo.pics.mod && upA.pics.mod !== upB.pics.mod && upA.pics.base === upNo.pics.base && upBad.pics.mod === upNo.pics.mod &&
    upA.pics.row.startsWith('data:image/png') && upA.pics.row !== upNo.pics.row && upNo.pics.row === upBad.pics.row);
  errors.splice(errorsN3, errors.length, ...errors.slice(errorsN3));
  page = await open('&review=1#step=mod-020', undefined, undefined, 'steps.n5.json');
  await settled(page);
  const bu = await page.locator('#gl').boundingBox();
  const upAuto = await page.evaluate(() => window.__player.view());
  await page.mouse.move(bu.x + 400, bu.y + 400); await page.mouse.down(); await page.mouse.move(bu.x + 620, bu.y + 400, { steps: 10 }); await page.mouse.up();
  const upSide = await page.evaluate(() => window.__player.view());
  await page.mouse.move(bu.x + 400, bu.y + 400); await page.mouse.down(); await page.mouse.move(bu.x + 440, bu.y + 330, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(200);
  const upSeen = await page.evaluate(() => window.__player.view());
  const viewDir = (v) => rotate(v.quat, [0, 0, 1]);
  ok('camera up: dragging sideways turns the picture about the step\'s up (the view keeps its height over it), and the up stays up on screen',
    (await st(page)).userCam === true && Math.abs(dot3(viewDir(upSide), upAuto.up) - dot3(viewDir(upAuto), upAuto.up)) < 0.002 && dot3(viewDir(upSide), viewDir(upAuto)) < 0.95 &&
    Math.abs(dot3(screenRight(upSeen), upAuto.up)) < 1e-4 && dot3(screenUp(upSeen), upAuto.up) > 0.2 && upSeen.up.join() === upAuto.up.join(), JSON.stringify({ height: [dot3(viewDir(upAuto), upAuto.up), dot3(viewDir(upSide), upAuto.up)], turned: dot3(viewDir(upSide), viewDir(upAuto)) }));
  await page.click('#rvView');
  await page.waitForTimeout(700);
  const upKept = await page.evaluate(() => window.__player.view());
  await page.click('#rvSave');
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#rvMsg').textContent), null, { timeout: 15000 });
  const upSaved = stepOf(JSON.parse(fs.readFileSync(path.join(data, 'steps.n5.json'), 'utf8')), 'mod-020');
  await page.reload();
  await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 });
  await settled(page);
  const upAgain = await page.evaluate(() => window.__player.view());
  ok('camera up: "Use this view" keeps the up, stores the new direction, and nothing moves on screen; the saved step opens the same way',
    near(upKept, upSeen, 0.0005) && near(upAgain, upSeen, 0.0005) && JSON.stringify(upSaved.camera.up) === JSON.stringify(UPV) && JSON.stringify(upSaved.camera.dir) !== JSON.stringify(stepOf(n5, 'mod-020').camera.dir) && Number.isFinite(upSaved.camera.zoom) && upSaved.edited.includes('camera'), JSON.stringify(upSaved.camera));
  await page.keyboard.press('ArrowLeft');
  await settled(page);
  const upBack = await page.evaluate(() => window.__player.view());
  await page.mouse.move(bu.x + 400, bu.y + 400); await page.mouse.down(); await page.mouse.move(bu.x + 620, bu.y + 400, { steps: 10 }); await page.mouse.up();
  const upBackSide = await page.evaluate(() => window.__player.view());
  ok('camera up: on a step without one the orbit turns about the model\'s up again', upBack.up.join() === '0,1,0' && Math.abs(dot3(viewDir(upBackSide), [0, 1, 0]) - dot3(viewDir(upBack), [0, 1, 0])) < 0.002 && dot3(viewDir(upBackSide), viewDir(upBack)) < 0.95, JSON.stringify({ height: [dot3(viewDir(upBack), [0, 1, 0]), dot3(viewDir(upBackSide), [0, 1, 0])] }));
  await page.close();
  fs.rmSync(path.join(data, 'steps.n5.json.bak'), { force: true });
  ok('steps without parts, modules, optional chapters, up: no console or page errors in any of this', errors.length === errorsN3, errors.slice(errorsN3, errorsN3 + 5).join(' | '));

  // ---------------------------------------------------------------- static host (no API): download instead
  const ro = await listen(createServer({ data, readOnly: true }));
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(ro.url + '/?steps=data/' + NAME + '&review=1#step=base-030');
  await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 });
  ok('no save API: button offers a download', (await txt(page, '#rvSave')) === 'Download steps file');
  await page.fill('#rvTitle', 'Downloaded title');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#rvSave')]);
  const dlPath = path.join(out, 'downloaded_steps.json');
  await dl.saveAs(dlPath);
  ok('download holds the edit', dl.suggestedFilename() === NAME && JSON.parse(fs.readFileSync(dlPath, 'utf8')).steps.find((s) => s.id === 'base-030').title === 'Downloaded title');
  // answers without a save API: offered as a download
  await page.goto(ro.url + '/?steps=data/' + R2 + '&review=1#step=top-060');
  await page.waitForFunction(() => window.__player && window.__player.ready && window.__player.state().id === 'top-060', null, { timeout: 60000 });
  await page.click('#qBtn');
  ok('no save API: answers are offered as a download', (await txt(page, '#qSave')) === 'Download answers.json');
  await page.locator('article.q[data-id="belt:test"] input[type=radio]').nth(2).check();
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#qSave')]);
  const dl2Path = path.join(out, 'downloaded_answers.json');
  await dl2.saveAs(dl2Path);
  const dla = JSON.parse(fs.readFileSync(dl2Path, 'utf8'));
  ok('downloaded answers hold the new answer and the ones on disk', dl2.suggestedFilename() === 'answers.json' && dla.answers['belt:test'].option === 2 && dla.answers['belt:test'].option_text === QOPT[2] && 'view:upright' in dla.answers, JSON.stringify(dla.answers['belt:test']));
  ro.server.close();

  // reduced motion: no animation
  const ctx2 = await browser.newContext({ viewport: { width: 1000, height: 700 }, reducedMotion: 'reduce' });
  page = await ctx2.newPage();
  await page.goto(url + '/?steps=data/' + NAME + '#step=top-020');
  await page.waitForFunction(() => window.__player && window.__player.ready, null, { timeout: 60000 });
  await page.keyboard.press('ArrowRight');
  ok('reduced motion: steps jump to their end state', (await st(page)).t === 1 && (await st(page)).playing === false);
  ok('no console or page errors in any of this', errors.length === 0, errors.slice(0, 5).join(' | '));
} catch (e) {
  ok('test run completed', false, String(e.stack || e));
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
