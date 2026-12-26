// With the dev server running: in the concert collection's photobook of every artist («Todos»), laid
// out in spreads (1440 and 820 px), one blank paper page follows each artist's last page, none after
// the last artist, each artist's pages together; the blank page is the generated pages' paper
// (#F6F4F0) with their spine shading on its spine edge, and has no zoom button. None on a phone's
// single pages (390 px) or with one artist picked. Saves separator-<width>.png to the temp directory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const url = (process.env.TEST_URL || 'http://127.0.0.1:5173') + '/collections/entre-tupes-creepers-y-rockabilly';
const profile = await mkdtemp(join(tmpdir(), 'separators-'));
const chrome = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const closed = once(chrome, 'exit');
let socket;
try {
  let log = '';
  for await (const chunk of chrome.stderr) { log += chunk; if (/DevTools listening on ws:\/\/[^\s]+\s/.test(log)) break; }
  const port = new URL(log.match(/DevTools listening on (\S+)/)[1]).port;
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => { const msg = JSON.parse(data); pending.get(msg.id)?.(msg); pending.delete(msg.id); };
  async function send(method, params = {}) {
    const result = new Promise((resolve) => pending.set(++id, resolve));
    socket.send(JSON.stringify({ id, method, params }));
    const msg = await result; assert.ok(!msg.error, JSON.stringify(msg.error)); return msg.result;
  }
  async function js(expression) { const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value; }
  async function wait(expression, what = expression, tries = 400) { for (let i = 0; i < tries; i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out: ${what}`); }
  const idle = 'scene.magazine && !scene.magazine.turning && !scene.viewBusy() && !scene.swap';
  const ready = `window.scene?.ready && scene.items[scene.reading]?.photobookLoaded && scene.magazine?.pageCount > 0 && ${idle} && document.querySelector('.collection-arrow.is-next.is-shown') && document.querySelector('.artists-tab.is-shown')`;
  const shown = (selector) => `(e=>!!e && !e.inert && getComputedStyle(e).visibility==='visible')(document.querySelector(${JSON.stringify(selector)}))`;
  // Each page of the open photobook: the covers, an artist's page (a:<id>), another linked page (the
  // intro), a blank sheet of paper drawn as a page (paper), or the unprinted side before the back cover.
  const layout = () => js(`scene.items[scene.reading].photobookSources.map((p, i, all) => {
    if (i === 0 || i === all.length - 1) return 'cover';
    const s = p && typeof p === 'object' && !p.isTexture && 'src' in p ? p.src : p;
    const img = s?.isTexture ? s.image : s;
    if (typeof img === 'string') { const m = img.match(/\\/artists\\/([^/]+)\\//); return m ? 'a:' + m[1] : 'other'; }
    if (img instanceof HTMLCanvasElement) return img.width > 2 ? 'paper' : 'unprinted';
    return 'unknown';
  })`);
  // The artists with photos, in the photobook's order.
  const artists = () => js(`scene.collections[scene.reading].artists.filter((a) => a.photos.length).map((a) => a.id)`);
  const separators = (pages) => pages.filter((p) => p === 'paper').length;

  for (const [width, height, single] of [[1440, 900, false], [820, 1180, false], [390, 844, true]]) {
    const label = `${width} px`;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: single });
    await send('Page.navigate', { url });
    await wait(ready, `${label}: photobook open`);
    await sleep(500);
    assert.equal(await js(`document.querySelector('.artists-tab-now').textContent`), 'Todos', `${label}: every artist`);
    const pages = await layout();
    const order = await artists();
    assert.equal(await js('scene.magazine.pageCount'), pages.length, `${label}: the photobook has its pages`);
    assert.ok(!pages.includes('unknown'), `${label}: unknown pages ${JSON.stringify(pages)}`);
    if (single) {
      assert.equal(separators(pages), 0, `${label}: blank pages on a phone's single pages`);
      console.log(`${label}: no blank page on single pages passed.`);
      continue;
    }
    // Runs of the same kind: each artist in one run, in order, a single blank page between two artists.
    const runs = pages.reduce((all, page) => (all.at(-1)?.page === page && page !== 'paper' ? all : [...all, { page }]), []).map((run) => run.page);
    const artistRuns = runs.filter((run) => run.startsWith('a:')).map((run) => run.slice(2));
    assert.deepEqual(artistRuns, order, `${label}: each artist's pages together, in order`);
    assert.equal(separators(pages), order.length - 1, `${label}: one blank page per artist but the last (${separators(pages)})`);
    for (let i = 0; i < runs.length - 1; i++) {
      if (runs[i].startsWith('a:') && runs[i + 1].startsWith('a:')) assert.fail(`${label}: ${runs[i]} runs into ${runs[i + 1]} with no blank page`);
      if (runs[i] === 'paper') assert.ok(runs[i - 1]?.startsWith('a:') && runs[i + 1]?.startsWith('a:'), `${label}: a blank page not between two artists (${runs[i - 1]}, ${runs[i + 1]})`);
    }
    const last = pages.findLastIndex((page) => page.startsWith('a:'));
    assert.ok(!pages.slice(last).includes('paper'), `${label}: a blank page after the last artist`);

    // The blank page: the pages' paper, with their spine shading on its spine edge (a left page's
    // right edge, a right page's left edge), and no zoom button on its side of the spread.
    const blank = pages.indexOf('paper');
    const tone = await js(`(() => { const p = scene.items[scene.reading].photobookSources[${blank}], img = p.isTexture ? p.image : p, c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const at = (x) => [...g.getImageData(x, c.height >> 1, 1, 1).data].slice(0, 3); return { middle: at(c.width >> 1), spine: at(${blank % 2 ? 'c.width - 1' : '0'}), outer: at(${blank % 2 ? '0' : 'c.width - 1'}) }; })()`);
    // Within 2 of the paper (a canvas read back may round a level either way).
    const paper = (rgb) => rgb.every((v, i) => Math.abs(v - [246, 244, 240][i]) <= 2);
    assert.ok(paper(tone.middle), `${label}: the blank page is not the pages' paper ${JSON.stringify(tone)}`);
    assert.ok(paper(tone.outer), `${label}: shading on the outer edge ${JSON.stringify(tone)}`);
    assert.ok(tone.spine[0] < 220 && tone.spine[0] > 200, `${label}: no spine shading ${JSON.stringify(tone)}`);
    await js(`scene.turnTo(${blank})`);
    await wait(`scene.magazine.visiblePages.includes(${blank}) && ${idle}`, `${label}: the blank page's spread`);
    await sleep(900);
    const side = blank % 2 ? 'left' : 'right', other = blank % 2 ? 'right' : 'left';
    assert.ok(!(await js(shown(`.app-shell > .page-zoom.is-${side}`))), `${label}: a zoom button on the blank page`);
    assert.ok(await js(shown(`.app-shell > .page-zoom.is-${other}`)), `${label}: no zoom button on the photo beside the blank page`);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(tmpdir(), `separator-${width}.png`), Buffer.from(data, 'base64'));

    // One artist picked: no blank page.
    await js(`[...document.querySelectorAll('.artists-item')].find((b) => b.textContent !== 'Todos').click()`);
    await wait(`document.querySelector('.artists-tab-now').textContent !== 'Todos' && scene.magazine.visiblePages[0] === 1 && ${idle}`, `${label}: an artist picked`);
    const picked = await layout();
    assert.equal(separators(picked), 0, `${label}: blank pages with one artist picked`);
    assert.equal(new Set(picked.filter((page) => page.startsWith('a:'))).size, 1, `${label}: one artist's pages`);
    console.log(`${label}: ${order.length - 1} blank pages between ${order.length} artists, paper and spine shading, no zoom on it, none with one artist passed.`);
  }
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
