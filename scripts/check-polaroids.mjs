// The Polaroids page (/polaroids) against the dev server in headless Chrome over CDP:
// bun scripts/check-polaroids.mjs   (TEST_URL for another server, CHROME for another browser)
// It drops sample polaroids (copies of a collection's pages) into public/polaroids, across three years,
// and removes them at the end, even on failure. At 1440 and 390 px, in from the row's menu: the stream
// of cards with their matrix3d, blank frames filling it, only the corner Close on the page (no menu,
// masthead, year or other control), the wheel (or a touch drag) and the arrows moving it with scrollY
// unchanged and the gallery inert and unmoved under it, a photo's own route and back, the X back home
// to the row as it was, which answers the keys again; then reduced motion (no drift, inertia or
// animation) and no photos (blank frames only, no errors). Screenshots go to the system temp folder
// (printed at the end).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const base = (process.env.TEST_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');
const folder = new URL('../public/polaroids/', import.meta.url);
const pages = new URL('../public/collections/entre-tupes-creepers-y-rockabilly/artists/los_torontos/', import.meta.url);
// Name, the page copied, and what the page must call it. «sin-año» has no year, so it is left out.
const samples = [
  ['2023-ana.webp', '01-25_10Oct_R2_Ilford-Delta-3200_10-l.webp'], ['2023-luis-y-marta.webp', '02-25_10Oct_R2_Ilford-Delta-3200_14-l.webp'],
  ['2024-pablo.webp', '03-25_10Oct_R2_Ilford-Delta-3200_20-l.webp'], ['2024-sara.webp', '04-25_10Oct_R2_Ilford-Delta-3200_23-l.webp'],
  ['2025-juan-y-ana.webp', '05-25_10Oct_R2_Ilford-Delta-3200_24-l.webp'], ['sin-anio.webp', '06-25_10Oct_R2_Ilford-Delta-3200_25-l.webp'],
];
const expected = [['2023-ana', 'Ana', '2023'], ['2023-luis-y-marta', 'Luis y Marta', '2023'], ['2024-pablo', 'Pablo', '2024'], ['2024-sara', 'Sara', '2024'], ['2025-juan-y-ana', 'Juan y Ana', '2025']];
const shots = await mkdtemp(join(tmpdir(), 'polaroids-shots-'));
const profile = await mkdtemp(join(tmpdir(), 'polaroids-check-'));
const chrome = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const closed = once(chrome, 'exit');
let socket;
const removeSamples = () => Promise.all(samples.map(([name]) => rm(new URL(name, folder), { force: true, maxRetries: 10, retryDelay: 300 })));
try {
  await mkdir(folder, { recursive: true });
  for (const [name, from] of samples) await copyFile(new URL(from, pages), new URL(name, folder));
  let log = '';
  for await (const chunk of chrome.stderr) { log += chunk; if (/DevTools listening on ws:\/\/[^\s]+\s/.test(log)) break; }
  const port = new URL(log.match(/DevTools listening on (\S+)/)[1]).port;
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((arg) => arg.value ?? arg.description).join(' '));
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  };
  async function send(method, params = {}) {
    const result = new Promise((resolve) => pending.set(++id, resolve));
    socket.send(JSON.stringify({ id, method, params }));
    const msg = await result;
    assert.ok(!msg.error, `${method}: ${JSON.stringify(msg.error)}`);
    return msg.result;
  }
  async function js(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  async function wait(expression, what = expression) {
    for (let i = 0; i < 300; i++) { if (await js(expression)) return; await sleep(100); }
    assert.fail(`timed out: ${what}`);
  }
  async function shot(name) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, `${name}.png`), Buffer.from(data, 'base64'));
  }
  async function click(x, y) {
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
  // Clicks the middle of the first element matching the selector.
  async function clickOn(selector) {
    const [x, y] = await js(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
    await click(x, y);
  }
  const transforms = `[...document.querySelectorAll('.stream-item')].map((item) => item.style.transform).join('|')`;
  const openPage = async (path = '/polaroids') => {
    // The stream is behind a manual switch (polaroids.open in collection.json); ?stream opens it on the dev server.
    await send('Page.navigate', { url: `${base}${path}?stream` });
    await wait(`document.querySelector('.polaroids-page.is-shown') && document.querySelectorAll('.stream-item').length > 0 && document.querySelector('.preloader.is-done')`, `the Polaroids page at ${path}`);
    await sleep(700);
  };
  await send('Runtime.enable');
  await send('Page.enable');
  // Closed by default: «Próximamente» and the corner X, no stream.
  await send('Page.navigate', { url: `${base}/polaroids` });
  await wait(`document.querySelector('.polaroids-soon.is-shown') && document.querySelector('.preloader.is-done')`, 'the coming-soon Polaroids page');
  assert.ok(await js(`/Próximamente/.test(document.querySelector('.polaroids-soon').textContent) && !document.querySelector('.stream-item') && !!document.querySelector('.back-button.is-shown')`), 'closed /polaroids: «Próximamente», the X, no stream');
  console.log('check-polaroids: closed page («Próximamente» + X) passes');
  // The switch is data (`polaroids.open` in collection.json, the CMS's): served with it on, the stream opens
  // without ?stream. The file is changed only in the browser's copy (CDP Fetch), never on disk.
  await send('Fetch.enable', { patterns: [{ urlPattern: '*collections/collection.json*', requestStage: 'Response' }] });
  socket.addEventListener('message', async ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method !== 'Fetch.requestPaused') return;
    const { body, base64Encoded } = await send('Fetch.getResponseBody', { requestId: msg.params.requestId });
    const catalog = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body);
    catalog.polaroids = { ...catalog.polaroids, open: true };
    await send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(catalog)).toString('base64') });
  });
  await send('Page.navigate', { url: `${base}/polaroids` });
  await wait(`document.querySelector('.polaroids-page.is-shown') && document.querySelectorAll('.stream-item').length > 0 && document.querySelector('.preloader.is-done')`, 'the Polaroids page opened by collection.json');
  assert.ok(await js(`!document.querySelector('.polaroids-soon')`), 'opened by data: no «Próximamente»');
  await send('Fetch.disable');
  console.log('check-polaroids: polaroids.open in collection.json opens the stream (no ?stream) passes');
  // Let the dev server see the new files (it reloads the index of polaroids).
  await sleep(800);

  for (const [width, height, mobile] of [[1440, 900, false], [390, 844, true]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    errors.length = 0;
    const at = `${width}px`;
    // In from the row by the menu, so the gallery stays under the page as it was.
    await send('Page.navigate', { url: `${base}/collections?stream` }); // ?stream: read once as the app loads
    await wait(`window.scene?.ready && !scene.viewBusy() && document.querySelector('.preloader.is-done') && !document.querySelector('.site-nav.is-hidden')`, 'the row');
    const front = await js('scene.activeIndex()');
    await js(`document.querySelector('.site-nav a[title="Polaroids"]').click()`);
    await wait(`location.pathname === '/polaroids' && document.querySelector('.polaroids-page.is-shown') && document.querySelectorAll('.stream-item').length > 0`, 'the Polaroids page from the menu');
    await sleep(700);

    // The stream: every card its own matrix3d, the photos named in order, blank frames filling it.
    const stream = await js(`(() => {
      const items = [...document.querySelectorAll('.stream-item')];
      const photos = items.filter((item) => !item.classList.contains('is-blank'));
      return { count: items.length, blanks: items.length - photos.length, matrices: items.filter((item) => getComputedStyle(item).transform.startsWith('matrix3d(')).length,
        photos: photos.map((item) => [item.dataset.id, item.getAttribute('aria-label'), item.dataset.year]) };
    })()`);
    assert.deepEqual(stream.photos, expected.map(([id, name, year]) => [id, `${name}, ${year}`, year]), `${at}: the photos, ordered by year then name, named as their files`);
    // Every slot that isn't a photo is a blank frame (the count follows M.cards − M.fewer, not a fixed number).
    assert.ok(stream.blanks > 0 && stream.blanks === stream.count - expected.length, `${at}: blank frames fill the stream (${stream.blanks} of ${stream.count})`);
    assert.equal(stream.matrices, stream.count, `${at}: every card is placed by a matrix3d`);
    // Only the corner Close: no menu bar, masthead, year, logo, grid or theme toggle; the gallery inert.
    const page = await js(`(() => {
      const seen = (selector) => { const el = document.querySelector(selector); if (!el) return false; const style = getComputedStyle(el); return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.01; };
      const close = document.querySelector('.back-button');
      return { nav: seen('.site-nav'), masthead: seen('.collection-info'), close: close.classList.contains('is-shown') && getComputedStyle(close).visibility === 'visible', closeName: close.getAttribute('aria-label'), icon: close.querySelector('img')?.getAttribute('src'),
        controls: [...document.querySelectorAll('.polaroids-page button:not(.stream-item), .polaroids-page a')].length, year: Boolean(document.querySelector('.polaroids-year')), stageInert: document.querySelector('.stage').inert };
    })()`);
    assert.equal(page.nav, false, `${at}: the menu bar is hidden`);
    assert.equal(page.masthead, false, `${at}: the masthead is hidden`);
    assert.equal(page.close, true, `${at}: the corner Close shows`);
    assert.equal(page.closeName, 'Cerrar polaroids', `${at}: the Close is named`);
    assert.equal(page.icon, '/close.svg', `${at}: the Close is the site's X`);
    assert.equal(page.controls, 0, `${at}: no other control on the page`);
    assert.equal(page.year, false, `${at}: no year`);
    assert.equal(page.stageInert, true, `${at}: the gallery is inert under the page`);
    await shot(`${width}-1-stream`);

    // The wheel (a touch drag on the phone) moves the stream, not the page; the motion coasts on.
    const before = await js(transforms);
    if (mobile) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y: 600 }] });
      for (let step = 1; step <= 8; step++) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 300 - step * 20, y: 600 - step * 25 }] }); await sleep(16); }
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 450 });
      for (let step = 0; step < 4; step++) { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 450, deltaX: 0, deltaY: 300 }); await sleep(60); }
    }
    await sleep(150);
    const moved = await js(transforms);
    assert.notEqual(moved, before, `${at}: the input moves the stream`);
    await sleep(250);
    assert.notEqual(await js(transforms), moved, `${at}: the stream coasts on after the input`);
    assert.equal(await js('scrollY'), 0, `${at}: the page itself doesn't scroll`);
    await shot(`${width}-2-moved`);
    // The keyboard's arrows move it too.
    const keyed = await js(transforms);
    for (const key of ['ArrowRight', 'ArrowRight', 'End']) for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: ({ ArrowRight: 39, End: 35 })[key] });
    await sleep(300);
    assert.notEqual(await js(transforms), keyed, `${at}: the arrow keys move the stream`);
    // None of it reached the gallery.
    assert.equal(await js('scene.activeIndex()'), front, `${at}: the gallery didn't move under the page`);

    // A card opens its photo on its own route, its image loaded; a press around it and the browser's Back return (no Volver button).
    await js(`document.querySelector('.stream-item[data-id="2024-pablo"]').click()`);
    await wait(`location.pathname === '/polaroids/2024-pablo' && document.querySelector('.polaroids-detail.is-shown img.detail-photo')?.complete && document.querySelector('.polaroids-detail.is-shown img.detail-photo').naturalWidth > 0`, 'the photo\'s route with its image');
    assert.equal(await js(`document.querySelector('.polaroids-detail.is-shown .detail-name').textContent`), 'Pablo', `${at}: the photo is named`);
    assert.equal(await js(`(() => { const b = document.querySelector('.detail-photo').getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.classList.contains('detail-photo'); })()`), true, `${at}: the photo is on top of the stream`);
    await sleep(500);
    await shot(`${width}-3-detail`);
    assert.ok(!(await js(`!!document.querySelector('.detail-back')`)) && await js(`document.activeElement === document.querySelector('.polaroids-detail.is-shown')`), `${at}: no Volver button; focus on the dialog`);
    await js(`document.querySelector('.polaroids-detail.is-shown .detail-stage').click()`);
    await wait(`location.pathname === '/polaroids' && !document.querySelector('.polaroids-detail.is-shown')`, 'a press around the photo');
    await js(`document.querySelector('.stream-item[data-id="2025-juan-y-ana"]').click()`);
    await wait(`location.pathname === '/polaroids/2025-juan-y-ana' && document.querySelector('.polaroids-detail.is-shown img.detail-photo')?.complete`, 'a card\'s route');
    await js('history.back()');
    await wait(`location.pathname === '/polaroids' && !document.querySelector('.polaroids-detail.is-shown')`, 'Back from a photo');

    // The X goes home: the row as it was, its menu back, and the gallery answers again.
    await sleep(600);
    await clickOn('.back-button');
    await wait(`location.pathname === '/collections' && !document.querySelector('.polaroids-page.is-shown') && !document.querySelector('.site-nav.is-hidden') && getComputedStyle(document.querySelector('.site-nav')).visibility === 'visible' && !document.querySelector('.stage').inert`, 'home from the X');
    assert.equal(await js('scene.activeIndex()'), front, `${at}: the row is where it was`);
    await sleep(800);
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await wait(`scene.activeIndex() === ${front + 1}`, 'the gallery moving again');

    // A link straight to a photo.
    await openPage('/polaroids/2023-luis-y-marta');
    await wait(`document.querySelector('.polaroids-detail.is-shown .detail-name')?.textContent === 'Luis y Marta'`, 'a link straight to a photo');
    assert.deepEqual(errors, [], `${at}: no errors`);
    console.log(`check-polaroids: ${at} stream, photo route, Close home and the gallery left alone pass`);
  }

  // Reduced motion: the stream holds still but for the input.
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await openPage();
  const still = await js(transforms);
  await sleep(400);
  assert.equal(await js(transforms), still, 'reduced motion: no drift');
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 450, deltaX: 0, deltaY: 300 });
  await sleep(100);
  const stepped = await js(transforms);
  assert.notEqual(stepped, still, 'reduced motion: the wheel still moves the stream');
  await sleep(400);
  assert.equal(await js(transforms), stepped, 'reduced motion: no inertia');
  await js(`document.querySelector('.stream-item[data-id="2023-ana"]').click()`);
  await wait(`document.querySelector('.polaroids-detail.is-shown')`, 'a photo');
  assert.equal(await js(`document.getAnimations().filter((animation) => animation.playState === 'running' && animation.effect?.target?.closest?.('.polaroids-page')).length`), 0, 'reduced motion: no animation on the page');
  await shot('reduced');
  console.log('check-polaroids: reduced motion passes');

  // No photos: the page still fills the stream with blank frames, without errors.
  await removeSamples();
  await sleep(800);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  errors.length = 0;
  await openPage();
  const empty = await js(`({ items: document.querySelectorAll('.stream-item').length, photos: document.querySelectorAll('.stream-item:not(.is-blank)').length })`);
  assert.equal(empty.photos, 0, 'no photos: none shown');
  assert.ok(empty.items >= 20, 'no photos: blank frames fill the stream');
  await shot('empty');
  assert.deepEqual(errors, [], 'no photos: no errors');
  console.log('check-polaroids: no photos passes');
  console.log(`check-polaroids: screenshots in ${shots}`);
} finally {
  await removeSamples().catch((error) => console.error(`check-polaroids: ${error.message}`));
  socket?.close();
  chrome.kill();
  await closed;
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const left = (await readdir(folder).catch(() => [])).filter((name) => samples.some(([sample]) => sample === name));
  if (left.length) console.error(`check-polaroids: samples left in public/polaroids: ${left.join(', ')}`);
}
