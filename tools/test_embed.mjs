// Test of one step in another web page (player/src/embed.js): a page of documentation with a frame in it, as a reader has it, and
// "Share" under a step, which gives the address and the code for such a frame.
//
//   node tools/test_embed.mjs [--only share,frame,look,small] [--shots <dir>] [--python <file>]
//
// The manual is the small one the other tests of the page play, made into the folder for readers. The page around the frame comes from
// another web site (another port and name), so the browser keeps the two apart as it does on the net. The clipboard of this computer is
// not touched: what the page wants to copy is caught. Everything is written into .cache/embed-test-<pid>, which is removed afterwards.
// Exit code 1 if a check fails.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlayer, createServer, listen } from '../player/serve.mjs';
import { launch } from './browser.mjs';
import { makeWeb } from './make_web.mjs';
import { exampleManual, sampleManual } from './tests/example.mjs';
import { webSite } from './tests/site.mjs';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opt = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const only = (opt('only') || 'share,frame,look,small').split(',');
const scratch = path.join(project, '.cache', `embed-test-${process.pid}`), shots = opt('shots');
process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* a program still holds a file of it */ } });
let failed = 0, count = 0;
const ok = (name, cond, extra = '') => { count++; if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && extra !== '' ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); };
const why = buildPlayer((m) => console.log(m));
if (why) { console.error('test_embed: ' + why); process.exit(1); }
if (shots) fs.mkdirSync(shots, { recursive: true });

// ---- four manuals on one web site: as it is made; one with a step of words and a step without a title; dark, with larger text and an address of its own; and still a proposal
const from = exampleManual(opt('python')), data = path.join(scratch, 'work'), root = path.join(scratch, 'site');
for (const f of ['model/model.glb', 'model/parts.json']) { fs.mkdirSync(path.dirname(path.join(data, f)), { recursive: true }); fs.copyFileSync(path.join(from, f), path.join(data, f)); }
fs.mkdirSync(path.join(data, 'pictures'));
fs.copyFileSync(path.join(project, 'player', 'src', 'icon-192.png'), path.join(data, 'pictures', 'bench.png'));
const doc = sampleManual(JSON.parse(fs.readFileSync(path.join(data, 'model', 'parts.json'), 'utf8')));
doc.chapters.unshift({ id: 'before', title: 'Before you begin', context: [] });
doc.steps.unshift({ id: 'before-010', chapter: 'before', title: 'Clear the bench', text: 'Nothing else should lie there.', parts: [], tools: [], notes: [], flags: [], status: 'approved', why: '', camera: { dir: [1, 0, 0], fit: null }, pictures: [{ file: 'pictures/bench.png', text: 'An empty bench' }] });
const make = (out, more = {}, args = {}) => { fs.writeFileSync(path.join(data, 'steps.json'), JSON.stringify({ ...doc, ...more })); makeWeb({ data, out: path.join(root, out), title: 'Turntable', final: true, ...args }); };
make('a');
make('words', { steps: [{ ...doc.steps[0], pictures: [] }, { ...doc.steps[1], title: undefined, notes: undefined }] });
make('dark', { look: { theme: 'dark', text: 1.3 }, address: 'https://example.com/manual' });
make('open', {}, { final: false });
const N = (id) => doc.steps.findIndex((s) => s.id === id) + 1, WARN = 'mod-020', PLAIN = 'base-030', PHOTO = 'before-010';
const title = (id) => `Step ${N(id)}: ${doc.steps[N(id) - 1].title}`;
const site = await webSite(root);

// ---- the page of documentation: another web site. Its path says what is in it: /?<address of the frame>, or the code of a frame
let code = '';
const LINE = '<p>What stands around the frame.</p>';
const host = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), src = u.searchParams.get('src'), frame = u.searchParams.has('code') ? code : `<iframe src="${src}" title="a step" style="width: ${u.searchParams.get('w') || '100%'}; ${u.searchParams.get('h') ? `height: ${u.searchParams.get('h')}` : 'aspect-ratio: 4 / 3'}; border: 0"></iframe>`;
  r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  r.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Documentation</title><body style="font: 16px/1.5 sans-serif; max-width: 720px; margin: 0 auto"><h1>Documentation</h1><button id="here">A button</button>${LINE.repeat(u.searchParams.has('top') ? 1 : 60)}${frame}${LINE.repeat(80)}</body></html>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => host.once('listening', done));
const HOST = `http://localhost:${host.address().port}/`, around = (q, more = '') => `${HOST}?src=${encodeURIComponent(site.url + q)}${more}`;

const browser = await launch((t) => { console.error('test_embed: ' + t); process.exit(1); });
const errors = [];
const watch = (page) => { page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', (e) => errors.push(String(e))); };
const open = async (url, more = {}, before = null) => {
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 }, ...more });
  context.on('page', watch);
  if (before) await context.addInitScript(before);
  const page = await context.newPage();
  await page.goto(url);
  return page;
};
const ready = (f) => f.waitForFunction(() => window.__player && (window.__player.ready || window.__player.error), null, { timeout: 60000 });
const frameOf = async (page) => (await page.waitForSelector('iframe')).contentFrame();
const st = (f) => f.evaluate(() => window.__player.state());
const view = (f) => f.evaluate(() => JSON.stringify(window.__player.view()));
const seen = (f, sel) => f.locator(sel).isVisible();
const text = (f, sel) => f.locator(sel).innerText();
const at = (f) => f.evaluate(() => scrollY);
const models = () => site.asked.filter((x) => x.path.endsWith('.glb')).length;
const wait = (page, ms) => page.waitForTimeout(ms);
/** The middle of an element, in the window of the page it is in. */
const mid = async (f, sel) => { const b = await f.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const CATCH = () => { if (!window.Clipboard) return; window.__copied = []; Object.defineProperty(Clipboard.prototype, 'writeText', { value(t) { if (window.__refuse) return Promise.reject(new Error('no')); window.__copied.push(t); return Promise.resolve(); } }); };

try {
  if (only.includes('share') || only.includes('frame')) {
    // ------------------------------------------------ share this step
    let page = await open(`${site.url}/a/#step=${WARN}`, {}, CATCH);
    await ready(page);
    const copied = () => page.evaluate(() => window.__copied.at(-1) || ''), box = () => seen(page, '#shareBox'), focus = () => page.evaluate(() => document.activeElement.id);
    ok('share: under the step there is one quiet button, and nothing of it is open', await seen(page, '#shareBtn') && (await text(page, '#shareBtn')) === 'Share' && !(await box()) && (await page.getAttribute('#shareBtn', 'aria-expanded')) === 'false');
    await page.click('#shareBtn');
    ok('share: it opens a small choice', await box() && (await page.getAttribute('#shareBtn', 'aria-expanded')) === 'true' && (await page.locator('#shareBox button').allInnerTexts()).join('|') === 'Copy the link|Copy the code for a web page' && !(await seen(page, '#shareText')));
    await page.click('#shareLink');
    await page.waitForFunction(() => document.querySelector('#shareSay').textContent);
    ok('share: the link leads to this step, and the page says that it is copied', (await copied()) === `${site.url}/a/#step=${WARN}` && (await text(page, '#shareSay')) === 'The link is copied.' && (await page.getAttribute('#shareSay', 'role')) === 'status', await copied());
    if (shots) await page.screenshot({ path: path.join(shots, 'share.png') });
    await page.click('#shareCode');
    await page.waitForFunction(() => document.querySelector('#shareSay').textContent.includes('code'));
    code = await copied();
    const tag = await page.evaluate((c) => { const d = new DOMParser().parseFromString(c, 'text/html'), f = d.body.firstChild; return { n: d.body.childNodes.length, src: f.getAttribute('src'), title: f.title, loading: f.getAttribute('loading'), allow: f.getAttribute('allow'), width: f.style.width, ratio: f.style.aspectRatio }; }, code);
    ok('share: the code is one frame with this step, its name, loaded late, as wide as its page', tag.n === 1 && tag.src === `${site.url}/a/?embed=1#step=${WARN}` && tag.title === `Turntable, step ${N(WARN)}: ${doc.steps[N(WARN) - 1].title}` && tag.loading === 'lazy' && tag.allow === 'fullscreen' && tag.width === '100%' && tag.ratio === '4 / 3' && (await text(page, '#shareSay')) === 'The code is copied.', code);
    await page.evaluate(() => { window.__refuse = true; });
    await page.click('#shareLink');
    await page.waitForSelector('#shareText:not([hidden])');
    const given = await page.evaluate(() => { const t = document.querySelector('#shareText'); return [t.value, t.value.slice(t.selectionStart, t.selectionEnd), document.activeElement === t, t.readOnly]; });
    ok('share: a browser that does not let the page copy gets the text, marked, to copy it by hand', given[0] === `${site.url}/a/#step=${WARN}` && given[1] === given[0] && given[2] && given[3] && /copy it yourself/.test(await text(page, '#shareSay')), given);
    await page.keyboard.press('Escape');
    ok('share: Escape closes it, and the keyboard is on its button again', !(await box()) && (await focus()) === 'shareBtn');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    ok('share: it works with the keyboard alone', await box() && (await focus()) === 'shareLink');
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#shareBox').hidden);
    ok('share: the back button of a phone closes it and stays on the step', !(await box()) && (await st(page)).id === WARN && page.url().endsWith('#step=' + WARN), page.url());
    await page.click('#shareBtn');
    await page.click('#next');
    ok('share: another step closes it', !(await box()) && (await st(page)).id !== WARN && (await focus()) !== 'shareBtn');
    await page.evaluate(() => { window.__refuse = false; });
    await page.click('#shareBtn');
    await page.click('#shareLink');
    await page.waitForFunction((id) => (window.__copied.at(-1) || '').endsWith(id), (await st(page)).id);
    ok('share: and then it is about that one', (await copied()) === `${site.url}/a/#step=${(await st(page)).id}`);
    await page.context().close();
    page = await open(`${site.url}/dark/?auto=0#step=${PLAIN}`, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, CATCH);
    await ready(page);
    await page.locator('#shareBtn').scrollIntoViewIfNeeded();
    await page.click('#shareBtn');
    await page.click('#shareLink');
    await page.waitForFunction(() => window.__copied.length);
    const mine = await page.evaluate(() => window.__copied.at(-1)), inside = await page.evaluate(() => { const r = document.querySelector('#stepShare').getBoundingClientRect(), p = document.querySelector('#panel').getBoundingClientRect(); return [r.bottom <= p.bottom + 1, r.right <= innerWidth, document.documentElement.scrollWidth <= innerWidth, ...[...document.querySelectorAll('#shareBox button')].map((b) => b.getBoundingClientRect().height >= 40)]; });
    ok('share: a manual that says its address hands that one on, whatever this copy of it is called', mine === `https://example.com/manual/#step=${PLAIN}`, mine);
    ok('share: on a phone all of it is to be seen, and its buttons are large enough for a finger', inside.every(Boolean), inside);
    if (shots) await page.screenshot({ path: path.join(shots, 'share_phone.png') });
    await page.context().close();
    fs.copyFileSync(path.join(data, 'steps.json'), path.join(data, 'again.json'));
    const local = await listen(createServer({ data })), review = await open(`${local.url}/?review=1#step=${PLAIN}`);
    await ready(review);
    ok('share: whoever checks the manual does not get it', !(await seen(review, '#shareBtn')) && (await review.locator('#shareBtn').count()) === 0);
    await review.goto(`${local.url}/?capture=1&ui=1`);
    await ready(review);
    ok('share: nor do the pictures for a video or a PDF', (await review.locator('#shareBtn').count()) === 0);
    const rules = async (q) => (await fetch(local.url + q)).headers.get('content-security-policy') || '';
    ok('the page on this computer can be tried out in a frame of a page on this computer, and only as such a step', /frame-ancestors 'self' http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\*/.test(await rules('/?embed=1')) && !/127\.0\.0\.1/.test(await rules('/')) && !/127\.0\.0\.1/.test(await rules('/?review=1')), [await rules('/?embed=1'), await rules('/')]);
    ok('and not the review behind an address that only looks like such a step', !/127\.0\.0\.1/.test(await rules('/?embed=1&capture=1&ui=1&review=1')), await rules('/?embed=1&capture=1&ui=1&review=1'));
    await review.goto(`${HOST}?top&src=${encodeURIComponent(`${local.url}/?embed=1#step=${PLAIN}`)}`);
    const tried = await frameOf(review);
    await ready(tried).catch(() => {});
    ok('and there it is, in a page of another local server', (await st(tried).catch(() => ({}))).id === PLAIN);
    await review.context().close();
    local.server.close();
  }

  if (only.includes('frame')) {
    // ------------------------------------------------ the frame in a page of documentation, with the code that was just copied
    let before = models();
    const lazy = await open(HOST + '?code');
    await wait(lazy, 1200);
    ok('frame: the code of "Share" costs the page around it no model while it is far down', models() === before);
    await lazy.locator('iframe').scrollIntoViewIfNeeded();
    const late = await frameOf(lazy);
    await ready(late);
    ok('frame: there it shows its step', (await st(late)).id === WARN && (await text(late, '#embedWhat')) === title(WARN), await text(late, '#embedWhat'));
    await lazy.context().close();

    before = models();
    const page = await open(around(`/a/?embed=1#step=${WARN}`)), f = await frameOf(page);
    await f.waitForSelector('#embedWhat');
    await wait(page, 1200);
    ok('frame: out of sight it has its bar, and the model is not asked for', models() === before && (await f.evaluate(() => !window.__player.ready)));
    await page.evaluate(() => { const r = document.querySelector('iframe').getBoundingClientRect(); scrollTo(0, scrollY + r.top - 100); });
    await ready(f);
    await wait(page, 300);
    const still = await st(f), [x, y] = await mid(f, '#embedStart'), b = await page.locator('iframe').boundingBox();
    ok('frame: in sight it is a still picture of the finished step, with its button in the middle', models() === before + 1 && !still.playing && still.t === 1 && still.id === WARN && (await f.evaluate(() => window.__player.coverage())) > 0.01 && (await text(f, '#embedStart')) === 'Show this step' && Math.abs(x - b.x - b.width / 2) < 3 && !(await seen(f, '#embedDone')), still);
    ok('frame: around the picture there is the bar, and nothing else of the manual', (await text(f, '#embedWhat')) === title(WARN) && !(await Promise.all(['#bar', '#panel', '#stageBtns', '#stageLeft', '#chapterCard', '#hint', '#settings', '#drawer', '#stepShare', '#manualState'].map((s) => seen(f, s)))).some(Boolean) && (await f.evaluate(() => document.activeElement === document.body)), await f.evaluate(() => document.body.innerText));
    if (shots) await page.screenshot({ path: path.join(shots, 'frame_still.png') });
    const links = await f.evaluate(() => ['#embedLink', '#embedWarn'].map((s) => { const a = document.querySelector(s); return [a.textContent, a.href, a.target, a.rel].join(' '); }));
    ok('frame: both links open the manual at this step, beside the page one reads', links.join('|') === `Open the manual ${site.url}/a/#step=${WARN} _blank noopener|Read the warning in the manual ${site.url}/a/#step=${WARN} _blank noopener`, links);

    // the wheel and the fingers belong to the page around it, until the reader clicks
    const was = await view(f), y0 = await at(page), corner = [b.x + 60, b.y + 60];
    await page.mouse.move(...corner);
    await page.mouse.wheel(0, 120);
    await wait(page, 400);
    ok('frame: until it is clicked the mouse wheel goes on to the page around it', (await at(page)) >= y0 + 100 && (await view(f)) === was, [y0, await at(page)]);
    await page.mouse.wheel(0, -120);
    await wait(page, 400);
    await page.mouse.down(); await page.mouse.move(corner[0] + 120, corner[1] + 40, { steps: 4 });
    ok('frame: and dragging over it does not turn it', (await view(f)) === was);
    await page.mouse.move(...corner); await page.mouse.up();
    await f.evaluate(() => { if (!document.querySelector('#embedDone').hidden) document.querySelector('#embedDone').click(); });
    await f.click('#embedStart');
    const on = await st(f);
    ok('frame: a click plays the step from its start', on.playing && on.t < 0.9 && !(await seen(f, '#embedStart')) && await seen(f, '#embedDone'), on);
    await wait(page, 2500);
    const y1 = await at(page), v1 = await view(f);
    await page.mouse.move(...corner);
    await page.mouse.wheel(0, 120);
    await wait(page, 500);
    const v2 = await view(f);
    await page.mouse.down(); await page.mouse.move(corner[0] + 160, corner[1] + 30, { steps: 5 }); await page.mouse.up();
    await wait(page, 500);
    ok('frame: then the wheel zooms the picture and the mouse turns it, and the page around it stands still', (await at(page)) === y1 && v1 !== v2 && v2 !== await view(f));
    if (shots) await page.screenshot({ path: path.join(shots, 'frame_taken.png') });
    for (const k of ['ArrowRight', 'ArrowLeft', 'PageDown', 'End', 'Home', 'n', 'r', 'f', 's', 'm', 'c', '?', ' ', 'Enter']) await page.keyboard.press(k);
    ok('frame: no key leads to another step or opens something of the manual', (await st(f)).id === WARN && (await f.evaluate(() => ![...document.querySelectorAll('#settings, #drawer, #photoView, #chapterCard, dialog')].some((e) => e.checkVisibility()))));
    await page.evaluate((y) => scrollTo(0, y), y1);      // such a key scrolls the page around it, as anywhere on it
    await wait(page, 300);
    if (await seen(f, '#embedStart')) await f.click('#embedStart');
    await page.mouse.move(...corner);
    await wait(page, 2500);
    const turned = await view(f);
    await page.keyboard.press('Escape');
    const y2 = await at(page);
    await page.mouse.wheel(0, 120);
    await wait(page, 400);
    ok('frame: Escape lets go: the wheel scrolls the page again, what was turned stays, and the keyboard is on the button', (await at(page)) >= y2 + 100 && (await view(f)) === turned && await seen(f, '#embedStart') && !(await seen(f, '#embedDone')) && (await f.evaluate(() => document.activeElement.id)) === 'embedStart', [y2, await at(page)]);
    await page.keyboard.press('Enter');
    ok('frame: the same with the keyboard alone', (await st(f)).playing && await seen(f, '#embedDone'));
    await page.evaluate(() => scrollTo(0, scrollY - 120));
    await wait(page, 300);                       // a click in the very moment of a scroll still hits what was there before
    const r = await page.locator('iframe').boundingBox();
    await page.mouse.click(r.x + 30, r.y - 20);
    await wait(page, 200);
    ok('frame: so does a click anywhere else on the page', await seen(f, '#embedStart') && !(await seen(f, '#embedDone')));
    await f.click('#gl', { position: { x: 80, y: 80 } });
    ok('frame: a click on the picture itself takes it too', await seen(f, '#embedDone') && (await st(f)).playing);
    await f.click('#embedDone');
    ok('frame: "Done" lets go, for those without an Escape key', !(await seen(f, '#embedDone')) && await seen(f, '#embedStart'));
    await wait(page, 2500);
    await f.click('#embedAgain');
    ok('frame: Replay plays it again and keeps the keyboard', (await st(f)).playing && (await f.evaluate(() => document.activeElement.id)) === 'embedAgain' && (await f.locator('#embedAgain').getAttribute('aria-label')) === 'Replay this step');
    await page.evaluate(() => scrollTo(0, 0));
    await wait(page, 500);
    ok('frame: scrolled out of sight it lets go as well', !(await f.evaluate(() => document.documentElement.classList.contains('held'))));
    // another step in the same frame; the 3D picture is taken away by the browser
    await f.evaluate((id) => { location.hash = 'step=' + id; }, PLAIN);
    await f.waitForFunction((id) => window.__player.state().id === id, PLAIN);
    ok('frame: a new address shows another step, still', (await text(f, '#embedWhat')) === title(PLAIN) && !(await seen(f, '#embedWarn')) && !(await st(f)).playing && (await f.evaluate(() => document.querySelector('#embedLink').hash)) === '#step=' + PLAIN);
    await page.locator('iframe').scrollIntoViewIfNeeded();
    await wait(page, 400);
    const lose = () => f.evaluate(() => { window.old = true; document.querySelector('#gl').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); }).then(() => wait(page, 300));
    const pixels = async () => { const img = await page.locator('iframe').screenshot(); return page.evaluate(async (b64) => { const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: 96, height: 72 }), x = c.getContext('2d'); x.drawImage(i, 0, 0, 96, 72); return [...x.getImageData(0, 0, 96, 64).data]; }, img.toString('base64')); };
    const apart = (a, b) => a.filter((v, k) => Math.abs(v - b[k]) > 12).length / a.length, before3 = await pixels();
    await lose();
    const gone = await f.evaluate(() => document.querySelector('#gl').getContext('webgl2').isContextLost()), after3 = await pixels();
    ok('frame: a picture that the browser takes away, because a page has many of them, is still to be seen', gone && new Set(before3).size > 20 && apart(before3, after3) < 0.005, [gone, new Set(before3).size, apart(before3, after3)]);
    await f.click('#embedStart');
    await f.waitForFunction(() => !window.old && window.__player && window.__player.ready && document.documentElement.classList.contains('held'), null, { timeout: 30000 }).catch(() => {});
    ok('frame: and one click loads it anew and plays it', await f.evaluate(() => !window.old && window.__player.ready && window.__player.state().playing && history.state === null) && await seen(f, '#embedDone') && (await st(f)).id === PLAIN, await f.evaluate(() => document.documentElement.className));
    await page.mouse.click(5, 5);
    await wait(page, 300);
    ok('frame: then too a click elsewhere lets go', !(await seen(f, '#embedDone')) && await seen(f, '#embedStart'));
    await lose();
    await f.evaluate((id) => { location.hash = 'step=' + id; }, WARN);
    await f.waitForFunction(() => !window.old && window.__player && window.__player.ready, null, { timeout: 30000 }).catch(() => {});
    await wait(page, 300);
    ok('frame: and a new address shows its step, still', (await text(f, '#embedWhat')) === title(WARN) && (await st(f)).id === WARN && !(await st(f)).playing && apart(before3, await pixels()) > 0.02 && !(await f.evaluate(() => document.documentElement.classList.contains('lost'))));
    ok('frame: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    // what it leaves behind
    const left = (g) => g.evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie.length, (await caches.keys()).length, (await navigator.serviceWorker.getRegistrations()).length].join());
    ok('frame: it leaves nothing in the browser', (await left(f)) === '0,0,0,0,0', await left(f));
    await page.context().close();
    // the full manual, with the place of its reader
    const reader = await open(`${site.url}/a/#step=${PLAIN}`);
    await ready(reader);
    await reader.click('#setBtn');
    await reader.locator('#settings label', { hasText: 'Dark' }).first().click();
    await reader.keyboard.press('Escape');
    const stored = () => reader.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])), place = await stored();
    await reader.goto(`${site.url}/a/?embed=1#step=${WARN}`);
    await ready(reader);
    await reader.click('#embedStart');
    await wait(reader, 300);
    ok('frame: what this reader has chosen and where they were stays as it is, and is not taken over', (await stored()) === place && place.includes('dark') && place.includes(PLAIN) && (await reader.evaluate(() => window.__player.settings().look.theme)) === 'light', [place, await stored()]);
    const [manual] = await Promise.all([reader.context().waitForEvent('page'), reader.click('#embedWarn')]);
    await ready(manual);
    ok('frame: its link opens the whole manual there', (await st(manual)).id === WARN && await seen(manual, '#panel') && await seen(manual, '#notes') && !(await manual.locator('#embedBar').count()));
    await reader.context().close();
    // fingers
    const phone = await open(around(`/a/?embed=1#step=${PLAIN}`, '&top'), { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), g = await frameOf(phone);
    await ready(g);
    const cdp = await phone.context().newCDPSession(phone), pf = await phone.locator('iframe').boundingBox();
    const finger = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(pf.x + 60), y }] });
    const swipe = async () => { const y = Math.round(pf.y + 190); await finger('touchStart', y); for (let d = 10; d <= 130; d += 10) { await finger('touchMove', y - d); await wait(phone, 16); } await finger('touchEnd'); await wait(phone, 400); };
    const vp = await view(g);
    await swipe();
    const moved = await at(phone);
    ok('frame: a finger that scrolls over it scrolls the page around it', moved > 60 && (await view(g)) === vp && !(await seen(g, '#embedDone')), moved);
    await phone.evaluate(() => scrollTo(0, 0));
    await wait(phone, 300);
    await g.locator('#embedStart').tap();
    await wait(phone, 2200);
    const vq = await view(g);
    await swipe();
    ok('frame: after a tap the finger turns the picture', (await at(phone)) === 0 && (await view(g)) !== vq && await seen(g, '#embedDone'), await at(phone));
    if (shots) await phone.screenshot({ path: path.join(shots, 'frame_phone.png') });
    await g.locator('#embedDone').tap();
    await swipe();
    ok('frame: and after "Done" it scrolls again', (await at(phone)) > 60, await at(phone));
    await phone.context().close();
  }

  if (only.includes('look')) {
    // ------------------------------------------------ its look, and addresses that name no step
    const look = async (q, more = {}) => { const p = await open(site.url + q, more); await ready(p); const s = await p.evaluate(() => { const l = window.__player.settings().look, d = document.documentElement; return [d.dataset.theme || 'light', l.theme, l.scene.ground, getComputedStyle(document.querySelector('#embedBar')).backgroundColor]; }); await p.context().close(); return s; };
    const own = await look(`/a/?embed=1#step=${PLAIN}`), dark = await look(`/a/?embed=1&theme=dark#step=${PLAIN}`), its = await look(`/dark/?embed=1#step=${PLAIN}`), light = await look(`/dark/?embed=1&theme=light#step=${PLAIN}`), odd = await look(`/dark/?embed=1&theme=pink#step=${PLAIN}`), auto = await look(`/a/?embed=1&theme=auto#step=${PLAIN}`, { colorScheme: 'dark' });
    ok('look: the frame looks as the manual does', own[1] === 'light' && its[1] === 'dark' && own[2] !== its[2], [own, its]);
    ok('look: ?theme=dark and ?theme=light come before that, in the bar and behind the picture', dark.join() === its.join() && light.join() === own.join(), [dark, light]);
    ok('look: a word that is no look changes nothing, and "auto" goes by the device', odd.join() === its.join() && auto[1] === 'dark', [odd, auto]);
    for (const [what, hash, says] of [['a step that is not there', '#step=gone-999', 'This step is not in the manual any more.'], ['no step at all', '', 'The address of this frame does not name a step.']]) {
      const before = models(), p = await open(site.url + '/a/?embed=1' + hash);
      await p.waitForSelector('#embedNone:not([hidden])');
      await wait(p, 500);
      ok(`look: ${what}: one sentence, the way into the manual, and no model is loaded`, (await text(p, '#embedNone')) === says && (await p.getAttribute('#embedLink', 'href')) === site.url + '/a/' && models() === before && !(await seen(p, '#embedStart')) && !(await seen(p, '#embedAgain')) && !(await seen(p, '#loading')) && (await text(p, '#embedWhat')) === 'Turntable', await p.evaluate(() => document.body.innerText));
      if (hash) {
        await p.evaluate((id) => { location.hash = 'step=' + id; }, PLAIN);
        await p.waitForFunction((id) => window.__player && window.__player.ready && window.__player.state().id === id, PLAIN, { timeout: 30000 }).catch(() => {});
        ok('look: and an address that is put right after that shows its step', await seen(p, '#embedStart') && (await text(p, '#embedWhat')) === title(PLAIN));
      }
      await p.context().close();
    }
    const p = await open(`${site.url}/open/?embed=1#step=${PLAIN}`);
    await ready(p);
    ok('look: a step that nobody has checked says so', (await text(p, '#embedWhat')) === `${title(PLAIN)} proposed, not checked yet`, await text(p, '#embedWhat'));
    await p.goto(`${site.url}/a/?embed=1#step=${PHOTO}`);
    await p.reload();
    await ready(p);
    ok('look: a step that is only a photo shows that photo, and no button that would do nothing', await seen(p, '#stagePhoto img') && (await p.evaluate(() => document.querySelector('#stagePhoto img').naturalWidth)) > 1 && !(await seen(p, '#embedStart')) && !(await seen(p, '#embedAgain')) && await seen(p, '#embedLink'));
    await p.goto(`${site.url}/words/?embed=1#step=${PHOTO}`);
    await ready(p);
    ok('look: a step that is only words says so, instead of a button over an empty picture', (await text(p, '#embedNone')) === 'There is no picture of this step. Open the manual to read it.' && !(await seen(p, '#embedStart')) && !(await seen(p, '#embedAgain')) && await seen(p, '#embedLink'), await text(p, '#embedBar'));
    await p.evaluate((id) => { location.hash = 'step=' + id; }, doc.steps[1].id);
    await p.waitForFunction((id) => window.__player.state().id === id, doc.steps[1].id);
    ok('look: one that has no title has its number, and a picture', (await text(p, '#embedWhat')) === 'Step 2' && !(await seen(p, '#embedNone')) && await seen(p, '#embedStart'), await text(p, '#embedWhat'));
    await p.goto(`${site.url}/a/?embed=1&capture=1`);
    await ready(p);
    ok('look: the tools that take pictures are not disturbed by it', (await p.locator('#embedBar').count()) === 0 && (await p.evaluate(() => window.__player.seek(3, 1).t)) === 1);
    await p.context().close();
    ok('look: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  }

  if (only.includes('small')) {
    // ------------------------------------------------ from 320 x 240 up
    for (const [name, w, h, q] of [['the smallest', 320, 240, `/a/?embed=1#step=${WARN}`], ['the smallest with large text, dark', 320, 240, `/dark/?embed=1#step=${WARN}`], ['a phone', 366, 275, `/dark/?embed=1&theme=light#step=${WARN}`], ['flat', 700, 240, `/a/?embed=1#step=${WARN}`], ['large', 1280, 960, `/a/?embed=1#step=${WARN}`]]) {
      const p = await open(site.url + q, { viewport: { width: w, height: h } });
      await ready(p);
      const look = () => p.evaluate(() => {
        const box = (s) => { const e = document.querySelector(s); return e.checkVisibility() ? e.getBoundingClientRect() : null; }, all = Object.fromEntries(['#stage', '#embedBar', '#embedStart', '#embedDone', '#embedWarn', '#embedWhat', '#embedAgain', '#embedLink'].map((s) => [s, box(s)]).filter(([, r]) => r));
        const out = Object.entries(all).filter(([, r]) => r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5).map(([s]) => s), on = [], names = Object.keys(all).filter((s) => !['#stage', '#embedBar'].includes(s));
        for (const a of names) for (const b of names) if (a < b && all[a].left < all[b].right - 1 && all[b].left < all[a].right - 1 && all[a].top < all[b].bottom - 1 && all[b].top < all[a].bottom - 1) on.push(a + b);
        const high = ['#embedStart', '#embedDone', '#embedAgain', '#embedLink'].filter((s) => all[s] && all[s].height < 36);
        const broken = ['#embedStart', '#embedDone', '#embedLink'].filter((s) => all[s] && document.querySelector(s).scrollWidth > document.querySelector(s).clientWidth + 1);
        return { out, on, high, broken, scrolls: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight, stage: Math.round(all['#stage'].height) };
      });
      const a = await look();
      if (shots) await p.screenshot({ path: path.join(shots, `small_${w}x${h}_${q.includes('/dark') ? 'large' : 'plain'}.png`) });
      await p.click('#embedStart');
      const c = await look();
      if (shots) { await wait(p, 300); await p.screenshot({ path: path.join(shots, `small_${w}x${h}_${q.includes('/dark') ? 'large' : 'plain'}_on.png`) }); }
      ok(`small: ${name} (${w} x ${h}): nothing sticks out, lies on something else or is cut off, and the picture has most of the room`, [a, c].every((s) => !s.out.length && !s.on.length && !s.high.length && !s.broken.length && !s.scrolls && s.stage > h * 0.55), [a, c]);
      await p.context().close();
    }
    ok('small: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  }
} catch (e) { ok('the test ran to its end', false, String((e && e.stack) || e)); } finally { await browser.close(); await site.stop(); host.close(); }
console.log(`\n${count - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
