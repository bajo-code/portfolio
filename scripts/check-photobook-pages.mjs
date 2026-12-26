// bun scripts/check-photobook-pages.mjs
// The page generator (scripts/build-photobook-pages.mjs) on sample originals in a temporary collection,
// `temporal` (source/collections/temporal/ and public/collections/temporal/, both removed with its
// collection.json entry and cache keys at the end, even on failure): the measured Modern Color geometry
// (boxes toward the spine, mirrored on the left and right sheets; a photo sized by its long side, whole) and caption, the -l/-r pages, collection.json's lists (names and captions kept, a new artist's
// placeholder name), the cache, focus and crop, hidden, a removed original, and the intro spread (its text
// page, then its photo page, removed with its entry). With the dev server up
// (TEST_URL, CHROME to override) it also opens the collection in headless Chrome: its pages in the
// photobook, the hidden one left out, and the artist list. SHOT=<file.png> saves the first spread.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import sharp from 'sharp';
import { composePage, introTextPage, loadFont, PAGE } from './build-photobook-pages.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID = 'temporal';
const source = path.join(root, 'source', 'collections', ID);
const output = path.join(root, 'public', 'collections', ID);
const jsonPath = path.join(root, 'public', 'collections', 'collection.json');
const cachePath = path.join(root, 'source', 'collections', '.pages-cache.json');
const readJson = async () => JSON.parse(await readFile(jsonPath, 'utf8'));
const writeJson = (config) => writeFile(jsonPath, `${JSON.stringify(config, null, 2)}\n`);
const temporal = async () => (await readJson()).collections.find((c) => c.id === ID);
const editPhoto = async (artist, file, change) => {
  const config = await readJson();
  change(config.collections.find((c) => c.id === ID).artists.find((a) => a.id === artist).photos.find((p) => p.file === file));
  await writeJson(config);
};
const run = () => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-photobook-pages.mjs'), ID], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, `build failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout.trim().split('\n').pop();
};

// Removes the samples, their entry and cache keys (an empty cache too); every step runs even if one fails.
// Windows can hold a just-served folder for a moment (the dev server's watcher), so rm retries.
async function cleanup() {
  const errors = [];
  const step = (work) => work().catch((error) => errors.push(error));
  await step(() => rm(source, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }));
  await step(() => rm(output, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }));
  await step(async () => {
    const config = await readJson();
    if (config.collections.some((c) => c.id === ID)) await writeJson({ ...config, collections: config.collections.filter((c) => c.id !== ID) });
  });
  await step(async () => {
    if (!existsSync(cachePath)) return;
    const cache = Object.fromEntries(Object.entries(JSON.parse(await readFile(cachePath, 'utf8'))).filter(([key]) => !key.startsWith(`${ID}/`)));
    if (Object.keys(cache).length) await writeFile(cachePath, `${JSON.stringify(cache, null, 2)}\n`);
    else await unlink(cachePath);
  });
  return errors;
}

// A run of this check that could not finish its cleanup left its samples (its entry's title says so): finish it.
if ((await temporal())?.title === 'Muestras temporales') {
  const errors = await cleanup();
  assert.deepEqual(errors, [], 'cleaning up an earlier run');
}
for (const dir of [source, output]) assert.ok(!existsSync(dir), `${path.relative(root, dir)} already exists; move it away first`);
assert.ok(!(await temporal()), `collection.json already has "${ID}"`);
// sharp keeps files it read open, and Windows cannot remove an open file.
sharp.cache(false);
const entreBefore = JSON.stringify((await readJson()).collections[0]);

// Solid-colour originals with marks that show where they were cut.
const paper = [245, 244, 240], ink = [43, 43, 43];
const RED = [220, 30, 30], BLUE = [30, 30, 200], GREEN = [30, 160, 60], GREY = [70, 70, 70], ORANGE = [240, 140, 20], PURPLE = [120, 40, 150];
const solid = (width, height, rgb, marks = []) => sharp({ create: { width, height, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } })
  .composite(marks.map(([left, top, w, h, c]) => ({ input: { create: { width: w, height: h, channels: 3, background: { r: c[0], g: c[1], b: c[2] } } }, left, top })));
const originals = {
  // 3:4 portrait, red bands left and right: seen when it fits whole, cut away when it fills the 2:3 box.
  'los-retratos/01-portrait.jpg': solid(900, 1200, BLUE, [[0, 0, 30, 1200, RED], [870, 0, 30, 1200, RED]]).jpeg({ quality: 95 }),
  'los-retratos/02-square.png': solid(1200, 1200, GREEN).png(),
  // 3:2, its left half orange: a 2:3 crop inside it fills the portrait box with orange alone.
  'los-retratos/03-cut.jpg': solid(1500, 1000, PURPLE, [[0, 0, 750, 1000, ORANGE]]).jpeg({ quality: 95 }),
  'the_wide_band/01-wide.tif': solid(1800, 1200, GREY).tiff(),
  // The intro's photo, 2:3: it fills the portrait box. In the collection's folder, not an artist's.
  'intro.jpg': solid(1000, 1500, ORANGE).jpeg({ quality: 95 }),
  // Sheet-only samples, beside the intro (the runs draw artists' folders and the intro alone): a 4:3, and a
  // landscape so nearly square that its long side would reach the caption's zone.
  'four-three.png': solid(1200, 900, GREY).png(),
  'near-square.png': solid(2001, 2000, GREEN).png(),
};

let chrome, closed, socket, profile;
try {
  for (const [name, image] of Object.entries(originals)) {
    await mkdir(path.dirname(path.join(source, name)), { recursive: true });
    await image.toFile(path.join(source, name));
  }
  await writeFile(path.join(source, 'los-retratos', 'notes.txt'), 'not a photo\n');
  const config = await readJson();
  config.collections.splice(1, 0, {
    id: ID, artist: 'Colección temporal', title: 'Muestras temporales', year: '2026', kind: 'photobook',
    cover: '../entre-tupes-creepers-y-rockabilly/cover.avif', coverSmall: '../entre-tupes-creepers-y-rockabilly/cover-small.avif',
    photobookBack: '../entre-tupes-creepers-y-rockabilly/photobook-back.avif', color: '#1c1b1d', accent: '#f3efe6', photobookPageCount: 8,
    // An artist already named, with the caption written before its pages exist.
    artists: [{ id: 'the_wide_band', name: 'Owner Name', photos: [{ file: '01-wide', caption: 'HELLO 2026' }] }],
  });
  await writeJson(config);

  // The sheets: paper, the measured boxes toward the spine on each side, the caption.
  const font = await loadFont(path.join(root, 'source', 'fonts', 'Archivo-Regular.ttf'));
  const master = async (name, photo, side) => {
    const { data, info } = await composePage(path.join(source, name), photo, font, side);
    assert.deepEqual([info.width, info.height, info.channels], [2800, 2800, 3]);
    return { at: (x, y) => [...data.subarray((y * 2800 + x) * 3, (y * 2800 + x) * 3 + 3)] };
  };
  const near = (got, want, tolerance, what) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= tolerance), `${what}: ${got} is not ${want}`);
  // Modern Color's boxes on the 2800 sheet, [left, top, right, bottom]: landscape 3:2 196 px and portrait 2:3
  // 616 px from the spine (the -l sheet's right edge, the -r sheet's left), so the two sides mirror.
  const BOX = { landscape: { l: [294, 532, 2604, 2072], r: [196, 532, 2506, 2072] }, portrait: { l: [700, 224, 2184, 2450], r: [616, 224, 2100, 2450] } };
  // A photo's own size (S12): a landscape as wide as the 3:2 box (2310) centred on y 1302, a portrait or square
  // as tall as the 2:3 box (2226) centred 1358 px from the spine; the other side from its ratio.
  const PHOTO = {
    portrait: { l: [607, 224, 2277, 2450], r: [523, 224, 2193, 2450] }, // 3:4: 1670 × 2226
    landscape: { l: [294, 436, 2604, 2169], r: [196, 436, 2506, 2169] }, // 4:3: 2310 × 1733
    square: { l: [329, 224, 2555, 2450], r: [245, 224, 2471, 2450] }, // 2226 × 2226
  };
  for (const [l, r] of Object.values(PHOTO).map((p) => [p.l, p.r])) assert.deepEqual([2800 - l[2], l[1], 2800 - l[0], l[3]], r, 'the photo mirrors on -l/-r');
  assert.deepEqual([PHOTO.portrait.r, PHOTO.square.r].map(([a, , b]) => (a + b) / 2), [1358, 1358], 'portraits centred 1358 px from the spine');
  // The edges of a box filled from (left, top) to (right, bottom): inside is `rgb`, a pixel out is paper.
  const edges = ({ at }, [left, top, right, bottom], rgb, what) => {
    const midX = Math.round((left + right) / 2), midY = Math.round((top + bottom) / 2);
    for (const [x, y, inside] of [[left, midY, 1], [left - 1, midY, 0], [right - 1, midY, 1], [right, midY, 0], [midX, top, 1], [midX, top - 1, 0], [midX, bottom - 1, 1], [midX, bottom, 0]]) near(at(x, y), inside ? rgb : paper, 6, `${what} at (${x}, ${y})`);
  };
  for (const side of ['l', 'r']) {
    const wide = await master('the_wide_band/01-wide.tif', { caption: 'HELLO 2026' }, side);
    for (const [x, y] of [[0, 0], [2799, 0], [0, 2799], [2799, 2799]]) assert.deepEqual(wide.at(x, y), paper, `-${side}: paper #F5F4F0 at (${x}, ${y})`);
    edges(wide, BOX.landscape[side], GREY, `-${side}: 3:2 fills the 3:2 box`);
    // The caption's ink: centred on the page (x 1400) on either side, on the baseline 2576, #2B2B2B at its darkest.
    let minX = 2800, maxX = 0, minY = 2800, maxY = 0, darkest = 255;
    for (let y = 2460; y < 2800; y++) for (let x = 0; x < 2800; x++) {
      const p = wide.at(x, y);
      if (p.some((v, i) => Math.abs(v - paper[i]) > 30)) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); darkest = Math.min(darkest, p[0]); }
    }
    const centre = (minX + maxX + 1) / 2;
    assert.ok(Math.abs(centre - 1400) <= 3, `-${side}: caption centred on 1400, at ${centre}`);
    assert.ok(Math.abs(maxY + 1 - 2576) <= 1.5, `-${side}: caption on the baseline 2576, ink ends at ${maxY + 1}`);
    assert.ok(maxY - minY >= 15 && maxY - minY <= 22, `caption cap height ${maxY - minY + 1} px for 26 px type`);
    near([darkest, darkest, darkest], ink, 3, 'caption colour #2B2B2B');

    edges(await master('four-three.png', {}, side), PHOTO.landscape[side], GREY, `-${side}: 4:3 is 2310 wide, centred on y 1302`);
    {
      // The guard: kept 120 px above the caption's baseline (y 2456) and 80 px from the edges, with a note.
      const notes = [], warn = console.warn;
      console.warn = (...args) => notes.push(args.join(' '));
      let guarded;
      try { guarded = await master('near-square.png', {}, side); } finally { console.warn = warn; }
      for (const [y, rgb] of [[147, paper], [148, GREEN], [2455, GREEN], [2456, paper]]) near(guarded.at(1400, y), rgb, 6, `-${side}: a nearly square landscape scaled down to y 148–2456, at y ${y}`);
      assert.ok(notes.some((n) => /near-square\.png.*scaled/.test(n)), `-${side}: the run says it scaled the photo (${notes})`);
    }

    const [left, top, right, bottom] = BOX.portrait[side], midY = Math.round((top + bottom) / 2);
    const portrait = await master('los-retratos/01-portrait.jpg', {}, side);
    // Whole (the default): 1670 × 2226, its red bands (56 px) showing, past the 2:3 box's sides.
    {
      const [pl, pt, pr, pb] = PHOTO.portrait[side], px = Math.round((pl + pr) / 2);
      for (const [x, y, rgb] of [[pl, midY, RED], [pl - 1, midY, paper], [pl + 80, midY, BLUE], [pr - 1, midY, RED], [pr, midY, paper], [px, pt, BLUE], [px, pt - 1, paper], [px, pb - 1, BLUE], [px, pb, paper]]) near(portrait.at(x, y), rgb, 12, `-${side}: 3:4 is 2226 tall, whole, its bands showing, at (${x}, ${y})`);
    }
    for (let y = 2460; y < 2800; y += 2) for (let x = 0; x < 2800; x += 2) assert.deepEqual(portrait.at(x, y), paper, 'no caption, no ink');
    const filled = await master('los-retratos/01-portrait.jpg', { focus: [0.5, 0.5] }, side);
    edges(filled, BOX.portrait[side], BLUE, `-${side}: focus fills the 2:3 box, its bands cut away`);
    const leftmost = await master('los-retratos/01-portrait.jpg', { focus: [0, 0.5] }, side);
    near(leftmost.at(left + 10, midY), RED, 12, `-${side}: focus at the left keeps the left band`);
    edges(await master('los-retratos/02-square.png', {}, side), PHOTO.square[side], GREEN, `-${side}: a square is 2226 × 2226, placed like a portrait`);
    const cut = await master('los-retratos/03-cut.jpg', { crop: [100, 100, 600, 900] }, side);
    edges(cut, BOX.portrait[side], ORANGE, `-${side}: a 2:3 crop fills the 2:3 box`);
    near(cut.at(right - 4, midY), ORANGE, 12, 'the crop leaves the purple half out');
  }
  await assert.rejects(composePage(path.join(source, 'los-retratos/03-cut.jpg'), { crop: [1000, 0, 600, 800] }, font, 'r'), /"crop" must be/);
  await assert.rejects(composePage(path.join(source, 'los-retratos/03-cut.jpg'), { focus: [2, 0] }, font, 'r'), /"focus" must be/);
  console.log('Sheets: paper, 3:2 and 2:3 boxes toward the spine mirrored -l/-r, photos by their long side (3:2, 4:3, 3:4, square, the guard), focus and crop filling the box, caption centred on 1400 on its baseline 2576 in #2B2B2B passed.');

  // First run: every page drawn, the lists from the folders.
  assert.match(run(), /^4 pages drawn, 0 unchanged, 0 removed; collection.json updated$/);
  let entry = await temporal();
  assert.deepEqual(entry.artists.map((a) => [a.id, a.name]), [['the_wide_band', 'Owner Name'], ['los-retratos', 'Los Retratos']], 'names kept, the new artist named from its folder');
  const page = (artist, file, side) => `artists/${artist}/${file}-${side}.webp`;
  assert.deepEqual(entry.artists[0].photos, [{ file: '01-wide', caption: 'HELLO 2026', left: page('the_wide_band', '01-wide', 'l'), right: page('the_wide_band', '01-wide', 'r') }]);
  assert.deepEqual(entry.artists[1].photos.map((p) => p.file), ['01-portrait', '02-square', '03-cut'], 'ordered by NN, notes.txt left out');
  const file = (artist, name, side) => path.join(output, page(artist, name, side));
  const pixels = async (f) => sharp(f).raw().toBuffer({ resolveWithObject: true });
  for (const side of ['l', 'r']) {
    const { data, info } = await pixels(file('the_wide_band', '01-wide', side));
    assert.deepEqual([info.width, info.height], [PAGE, PAGE], 'pages are 1024 × 1024');
    const at = (x, y) => [...data.subarray((y * PAGE + x) * 3, (y * PAGE + x) * 3 + 3)];
    const spine = side === 'l' ? PAGE - 1 : 0, outer = side === 'l' ? 0 : PAGE - 1;
    near(at(outer, 5), paper, 3, `-${side} outer edge is paper`);
    assert.ok(at(spine, 5)[0] < paper[0] - 25, `-${side} is shaded along its spine (${at(spine, 5)})`);
    // Mirrored: sheet x 245 (at 1024, 90) is in the -r box (from 196) and the -l page's outer margin (to 294).
    near(at(90, 476), side === 'r' ? GREY : paper, 8, `-${side}: its own box, toward its spine`);
    near(at(PAGE - 1 - 90, 476), side === 'l' ? GREY : paper, 8, `-${side}: its own box, toward its spine`);
  }
  const mtime = async (f) => (await stat(f)).mtimeMs;
  const times = {};
  for (const [artist, n] of [['los-retratos', '01-portrait'], ['los-retratos', '02-square'], ['los-retratos', '03-cut'], ['the_wide_band', '01-wide']]) times[n] = await mtime(file(artist, n, 'r'));

  // Unchanged: nothing drawn, nothing written.
  const text = await readFile(jsonPath, 'utf8');
  assert.match(run(), /^0 pages drawn, 4 unchanged, 0 removed$/);
  assert.equal(await readFile(jsonPath, 'utf8'), text, 'an unchanged run leaves collection.json as it was');

  // The owner's edits: a caption, a focus and a crop redraw those pages alone, and survive the run.
  await editPhoto('los-retratos', '02-square', (p) => { p.caption = 'Título de la fotografía, 2026'; });
  await editPhoto('los-retratos', '01-portrait', (p) => { p.focus = [0.5, 0.5]; });
  await editPhoto('los-retratos', '03-cut', (p) => { p.crop = [100, 100, 600, 900]; });
  await sleep(20);
  assert.match(run(), /^3 pages drawn, 1 unchanged, 0 removed/);
  assert.equal(await mtime(file('the_wide_band', '01-wide', 'r')), times['01-wide'], 'the unchanged page is not redrawn');
  for (const n of ['01-portrait', '02-square', '03-cut']) assert.notEqual(await mtime(file('los-retratos', n, 'r')), times[n], `${n} redrawn`);
  entry = await temporal();
  assert.deepEqual(entry.artists[1].photos.map(({ file: f, caption, focus, crop }) => [f, caption, focus, crop]), [['01-portrait', undefined, [0.5, 0.5], undefined], ['02-square', 'Título de la fotografía, 2026', undefined, undefined], ['03-cut', undefined, undefined, [100, 100, 600, 900]]]);
  {
    // The page drawn with the focus: at 1024, sheet x 560 (the whole photo's red band) is paper, left of the -r box.
    const { data } = await pixels(file('los-retratos', '01-portrait', 'r'));
    const at = (x, y) => [...data.subarray((y * PAGE + x) * 3, (y * PAGE + x) * 3 + 3)];
    near(at(Math.round(560 * PAGE / 2800), 489), paper, 8, 'the focus reached the drawn page');
    near(at(Math.round(640 * PAGE / 2800), 489), BLUE, 20, 'the focus filled the -r box');
  }

  // Hidden: kept in collection.json, left out of the site; its pages are not drawn, those it has left alone.
  const squarePages = ['l', 'r'].map((side) => file('los-retratos', '02-square', side));
  const squareTime = await mtime(squarePages[1]);
  await editPhoto('los-retratos', '02-square', (p) => { p.hidden = true; });
  assert.match(run(), /^0 pages drawn, 3 unchanged, 0 removed, 1 hidden \(not drawn\); collection.json updated$/);
  assert.equal((await temporal()).artists[1].photos[1].hidden, true, 'hidden stays on its entry');
  assert.equal(await mtime(squarePages[1]), squareTime, 'a hidden photo\'s existing pages are left alone');
  for (const f of squarePages) await unlink(f);
  assert.match(run(), /^0 pages drawn, 3 unchanged, 0 removed, 1 hidden \(not drawn\)$/);
  assert.ok(squarePages.every((f) => !existsSync(f)), 'a hidden photo whose pages were deleted is not drawn again');

  const base = process.env.TEST_URL || 'http://127.0.0.1:5173';
  if (await fetch(base).then((r) => r.ok, () => false)) {
    profile = await mkdtemp(path.join(tmpdir(), 'photobook-pages-'));
    chrome = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    closed = once(chrome, 'exit');
    let log = '';
    for await (const chunk of chrome.stderr) { log += chunk; if (/DevTools listening on ws:\/\/[^\s]+\s/.test(log)) break; }
    const port = new URL(log.match(/DevTools listening on (\S+)/)[1]).port;
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((p) => p.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open');
    let id = 0;
    const pending = new Map();
    socket.onmessage = ({ data }) => { const msg = JSON.parse(data); pending.get(msg.id)?.(msg); pending.delete(msg.id); };
    const send = async (method, params = {}) => { const result = new Promise((resolve) => pending.set(++id, resolve)); socket.send(JSON.stringify({ id, method, params })); const msg = await result; assert.ok(!msg.error, JSON.stringify(msg.error)); return msg.result; };
    const js = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails)); return r.result.value; };
    const wait = async (expression, what = expression) => { for (let i = 0; i < 200; i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out: ${what}`); };
    const idle = 'scene.magazine && !scene.magazine.turning && !scene.viewBusy() && !scene.swap';
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${base}/collections/${ID}` });
    await wait(`window.scene?.ready && scene.magazine?.pageCount > 0 && ${idle} && document.querySelector('.collection-arrow.is-next.is-shown')`, 'the temporary photobook open');
    const sources = await js(`scene.items[scene.reading].photobookSources.map((p) => typeof p === 'string' ? p : p?.src).filter((p) => p && p.includes('/${ID}/artists/'))`);
    // In «Todos» a blank page follows each artist but the last (S3), so the next artist's pages swap sides.
    assert.deepEqual(sources.map((s) => s.split(`/${ID}/`)[1]), [page('the_wide_band', '01-wide', 'l'), page('los-retratos', '01-portrait', 'l'), page('los-retratos', '03-cut', 'r')], 'its pages in order, left and right, a blank page between the artists, the hidden one left out');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await wait(`scene.magazine.visiblePages[0] === 1 && ${idle}`, 'first spread');
    // Page 1 is the first artist's photo; page 2 the blank page that separates it from the next artist.
    await wait(`(() => { const p = scene.photobookPageImage(1); return typeof p === 'string' && p.includes('/${ID}/artists/') && typeof scene.photobookPageImage(2) !== 'string'; })()`, 'the spread shows its photo and the blank separator');
    await sleep(800);
    if (process.env.SHOT) await writeFile(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await js(`document.querySelector('.artists-tab').click()`);
    await wait(`document.querySelectorAll('.artists-item').length > 0`, 'the artist list');
    assert.deepEqual((await js(`[...document.querySelectorAll('.artists-item')].map((b) => b.textContent.trim())`)).filter((n) => n !== 'Todos').sort(), ['Los Retratos', 'Owner Name'], 'the artist list names the sample artists');
    console.log('Browser: the temporary collection\'s pages in the photobook, hidden left out, its artists listed passed.');
  } else console.log(`Browser part skipped: no dev server at ${base}.`);

  // A removed original takes its pages and entry; the other photos keep theirs.
  await unlink(path.join(source, 'los-retratos', '03-cut.jpg'));
  assert.match(run(), /^0 pages drawn, 2 unchanged, 1 removed, 1 hidden \(not drawn\); collection.json updated$/);
  assert.ok(!existsSync(file('los-retratos', '03-cut', 'l')) && !existsSync(file('los-retratos', '03-cut', 'r')), 'the removed original\'s pages are gone');
  entry = await temporal();
  assert.deepEqual(entry.artists[1].photos.map((p) => [p.file, p.caption, p.hidden, p.focus]), [['01-portrait', undefined, undefined, [0.5, 0.5]], ['02-square', 'Título de la fotografía, 2026', true, undefined]], 'its entry is gone, the others intact');
  assert.equal(entry.artists[0].name, 'Owner Name');
  assert.equal(JSON.stringify((await readJson()).collections[0]), entreBefore, 'Entre tupés untouched');
  // Shown again: its pages are drawn on the next run.
  await editPhoto('los-retratos', '02-square', (p) => { delete p.hidden; });
  assert.match(run(), /^1 pages drawn, 2 unchanged, 0 removed$/);
  assert.ok(squarePages.every((f) => existsSync(f)), 'showing it again draws its pages');
  console.log('Runs: lists, names, captions, cache, owner edits, hidden (not drawn, shown again drawn) and a removed original passed.');

  // The intro spread, the text first and then the photo (S2 of odd/tasks/site-tweaks-2.md): its text set inside a
  // left page's 2:3 box (616–2100 from the spine, so x 700–2184, top 224), on the paper; its photo in a right page's.
  const P = BOX.portrait;
  const introText = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.\n\nDuis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur: cigüeña, ñandú, canción.';
  {
    const { data, info } = await introTextPage(font, 'Muestras temporales', introText);
    assert.deepEqual([info.width, info.height, info.channels], [2800, 2800, 3]);
    let minX = 2800, maxX = 0, minY = 2800, maxY = 0, darkest = 255, rows = new Set();
    for (let y = 0; y < 2800; y++) for (let x = 0; x < 2800; x++) {
      const o = (y * 2800 + x) * 3;
      if ([0, 1, 2].some((i) => Math.abs(data[o + i] - paper[i]) > 30)) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); darkest = Math.min(darkest, data[o]); rows.add(y); }
    }
    assert.ok(minX >= P.l[0] && maxX < P.l[2] && minY >= P.l[1] && maxY < P.l[3], `the text inside the left page's 2:3 box, its ink at x ${minX}–${maxX}, y ${minY}–${maxY}`);
    assert.ok(minX - P.l[0] <= 6, `the text set from the box's left edge, at ${minX}`);
    assert.ok(maxX > P.l[0] + (P.l[2] - P.l[0]) * 0.8, `the lines run across the box, to ${maxX}`);
    near([darkest, darkest, darkest], ink, 3, 'the text in #2B2B2B');
    // Lines: runs of inked rows; the title, then the wrapped paragraphs.
    let lines = 0;
    for (let y = minY; y <= maxY; y++) if (rows.has(y) && !rows.has(y - 1)) lines++;
    assert.ok(lines >= 6, `the text wrapped onto several lines (${lines})`);
    assert.throws(() => introTextPage(font, 'Muestras temporales', `${introText}\n\n`.repeat(8)), /too long/);
  }
  const introFile = (side) => path.join(output, `intro-${side}.webp`);
  let config2 = await readJson();
  config2.collections.find((c) => c.id === ID).intro = { photo: 'intro', text: introText };
  await writeJson(config2);
  assert.match(run(), /^1 pages drawn, 3 unchanged, 0 removed; collection.json updated$/);
  assert.deepEqual((await temporal()).intro, { photo: 'intro', text: introText, left: 'intro-l.webp', right: 'intro-r.webp' }, 'the intro entry names its pages');
  {
    const [box, photoBox] = [P.l, P.r].map((b) => b.map((v) => v * PAGE / 2800));
    const inBox = (x, y, margin) => x >= box[0] - margin && x < box[2] + margin && y >= box[1] - margin && y < box[3] + margin;
    const text = await pixels(introFile('l')), photo = await pixels(introFile('r'));
    for (const { info } of [text, photo]) assert.deepEqual([info.width, info.height], [PAGE, PAGE], 'intro pages are 1024 × 1024');
    const at = ({ data }, x, y) => [...data.subarray((y * PAGE + x) * 3, (y * PAGE + x) * 3 + 3)];
    near(at(text, 5, 5), paper, 3, 'intro-l outer edge is paper');
    assert.ok(at(text, PAGE - 1, 5)[0] < paper[0] - 25, 'intro-l shaded along its spine');
    let inked = 0;
    for (let y = 0; y < PAGE; y++) for (let x = 0; x < PAGE - 28; x++) {
      const dark = at(text, x, y)[0] < paper[0] - 60;
      if (dark) { inked++; assert.ok(inBox(x, y, 2), `intro-l ink only inside the left page's 2:3 box, not at (${x}, ${y})`); }
    }
    assert.ok(inked > 2000, `intro-l has its text (${inked} inked pixels)`);
    near(at(photo, PAGE - 6, 5), paper, 3, 'intro-r outer edge is paper');
    assert.ok(at(photo, 0, 5)[0] < paper[0] - 25, 'intro-r shaded along its spine');
    const midX = (photoBox[0] + photoBox[2]) / 2;
    for (const [x, y] of [[photoBox[0] + 4, 512], [photoBox[2] - 5, 512], [midX, photoBox[1] + 4], [midX, photoBox[3] - 5]]) near(at(photo, Math.round(x), Math.round(y)), ORANGE, 20, `intro photo fills a right page's 2:3 box at (${x}, ${y})`);
    for (const [x, y] of [[photoBox[0] - 4, 512], [photoBox[2] + 4, 512], [midX, photoBox[1] - 4], [midX, photoBox[3] + 4]]) near(at(photo, Math.round(x), Math.round(y)), paper, 6, `paper round the intro photo at (${x}, ${y})`);
  }
  assert.match(run(), /^0 pages drawn, 4 unchanged, 0 removed$/);
  // Its caption (the CMS's «Pie de foto») on the photo page, where every photo page has it: centred, baseline 2576 of 2800
  // (942 of 1024); never on the text page.
  const captionInk = async (side) => {
    const { data } = await pixels(await readFile(introFile(side)));
    let n = 0;
    for (let y = 905; y < 950; y++) for (let x = 300; x < 724; x++) if (data[(y * PAGE + x) * 3] < 200) n++;
    return n;
  };
  assert.deepEqual([await captionInk('l'), await captionInk('r')], [0, 0], 'no intro caption, no ink there');
  config2 = await readJson();
  config2.collections.find((c) => c.id === ID).intro.caption = 'HELLO 2026';
  await writeJson(config2);
  // «updated»: the script puts its page paths after the owner's fields.
  assert.match(run(), /^1 pages drawn, 3 unchanged, 0 removed; collection.json updated$/);
  assert.equal((await temporal()).intro.caption, 'HELLO 2026', 'the caption kept in the entry');
  assert.ok((await captionInk('r')) > 20, 'the intro caption under the photo on intro-r');
  assert.equal(await captionInk('l'), 0, 'and not on the text page');
  config2 = await readJson();
  delete config2.collections.find((c) => c.id === ID).intro;
  await writeJson(config2);
  assert.match(run(), /^0 pages drawn, 3 unchanged, 1 removed$/);
  assert.ok(!existsSync(introFile('l')) && !existsSync(introFile('r')), 'without its entry, the intro pages are gone');
  assert.equal(JSON.stringify((await readJson()).collections[0]), entreBefore, 'Entre tupés untouched');
  console.log('Intro: text in a left page\'s 2:3 box, photo in a right page\'s with its caption, intro-l/-r drawn, cached, removed with its entry passed.');
} finally {
  socket?.close();
  chrome?.kill();
  await closed;
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((error) => console.error(`cleanup: ${error.message}`));
  for (const error of await cleanup()) console.error(`cleanup: ${error.message}`);
}
