// With the dev server running: the /about page (title, credits, TIME row and Madrid clock, line
// reveals, hero photo and its glass lens WebGL canvas) at 1440 and 390 px, with and without motion.
// Saves a screenshot of the lens over the photo per width to the temp directory (about-lens-<width>.png).
// Then the candidate effects of S17 and S18 (?effect=<name>, dev server only), each at 1440 px with the mouse and
// 390 px with touch, saving about-<effect>-<width>[-figure].png; EFFECTS=burn,leak runs only those, without
// the lens pass.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const URL_ABOUT = process.env.TEST_URL || 'http://127.0.0.1:5173/about';
// The page shows Madrid's time on a 12-hour clock (hh:mm:ss AM/PM), the reference too.
const madrid = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
// Seconds since midnight, so 12:00:05 AM is 5 and 01:00:00 PM is 46,800.
const seconds = (text) => { const [hms, half] = text.split(' '); const [h, m, sec] = hms.split(':').map(Number); return ((h % 12) + (half === 'PM' ? 12 : 0)) * 3600 + m * 60 + sec; };

const profile = await mkdtemp(join(tmpdir(), 'about-page-'));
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
  async function wait(expression, what = expression) { for (let i = 0; i < 150; i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out: ${what}`); }
  // A region of the screen as a 24 × 24 grid of mean greys (grain averages out).
  async function grid(clip) {
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } });
    return js(`new Promise((resolve) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 24; const g = c.getContext('2d'); g.drawImage(img, 0, 0, 24, 24); resolve([...g.getImageData(0, 0, 24, 24).data].filter((_, i) => i % 4 === 0)); }; img.src = 'data:image/png;base64,${data}'; })`);
  }
  const diff = (a, b) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
  const only = process.env.EFFECTS?.split(',');

  for (const [width, height, mobile] of only ? [] : [[1440, 900, false], [390, 844, true]]) {
    for (const reduced of [false, true]) {
      const label = `${width}px ${reduced ? 'reduced motion' : 'motion'}`;
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      await send('Page.navigate', { url: URL_ABOUT });
      await wait(`document.querySelector('.about.is-shown .about-name')`, `${label}: about shown`);

      // S3: title and credits; S4: the TIME row.
      const text = await js(`({ name: document.querySelector('.about-name').textContent.trim(), credits: document.querySelector('.about-credits').textContent.replace(/\\s+/g, ' ').trim(), time: document.querySelector('.about-time').textContent.replace(/\\s+/g, ' ').trim() })`);
      assert.equal(text.name, 'DIEGO BAJO', label);
      for (const credit of ['Directed by Diego Bajo', 'Written by Diego Bajo', 'Starring Diego Bajo']) assert.ok(text.credits.includes(credit), `${label}: credits «${text.credits}» lack «${credit}»`);
      assert.match(text.time, /^TIME ?\d\d:\d\d:\d\d [AP]M$/, label);

      // The clock is Madrid's time and advances.
      const clock = () => js(`document.querySelector('.about-clock').textContent`);
      const first = await clock();
      assert.ok(Math.abs(seconds(first) - seconds(madrid.format(new Date()))) <= 2, `${label}: clock ${first} is not Madrid's ${madrid.format(new Date())}`);
      await sleep(1300);
      assert.notEqual(await clock(), first, `${label}: clock does not advance`);

      // S4/S5: the rule and every line end their reveal.
      await wait(`[...document.querySelectorAll('.about .about-line > *')].every((el) => new DOMMatrix(getComputedStyle(el).transform).m42 === 0) && new DOMMatrix(getComputedStyle(document.querySelector('.about-time'), '::before').transform).a === 1`, `${label}: reveal ends`);
      assert.ok(await js(`document.querySelectorAll('.about .about-line').length >= 5 && [...document.querySelectorAll('.about .about-line')].every((el) => getComputedStyle(el).overflow === 'hidden')`), `${label}: masked lines`);

      // S6: the hero photo and the poem; the page scrolls to reach it.
      await wait(`document.querySelector('.about-hero img')?.naturalWidth > 0`, `${label}: hero loads`);
      assert.ok(await js(`document.querySelector('.about-hero img').alt.length > 10 && /Andar y andar/.test(document.querySelector('.about-poem').textContent) && getComputedStyle(document.querySelector('.about-poem cite')).fontStyle === 'italic'`), `${label}: alt and poem`);
      assert.ok(await js(`document.querySelector('.about.is-shown').scrollHeight > innerHeight`), `${label}: page scrolls`);
      // The photo's top, with some of the page above it, so the pointer can leave it.
      await js(`document.querySelector('.about-hero').scrollIntoView({ block: 'start', behavior: 'instant' }); document.querySelector('.about.is-shown').scrollBy({ top: -innerHeight * 0.25, behavior: 'instant' })`);

      // S8: the full-resolution <img> stays untouched under the lens canvas.
      assert.ok(await js(`(() => { const img = document.querySelector('.about-hero img'); return img.naturalWidth === 2560 && getComputedStyle(img).filter === 'none' && getComputedStyle(img).visibility === 'visible' && getComputedStyle(img).opacity === '1'; })()`), `${label}: full-resolution image, no filter`);
      if (reduced) {
        await sleep(400);
        assert.ok(await js(`!document.querySelector('.about-hero canvas') && document.querySelector('.about-hero img').getBoundingClientRect().height > 100`), `${label}: plain image, no canvas`);
      } else {
        await wait(`document.querySelector('.about-hero canvas') && window.aboutHeroFrames > 30`, `${label}: canvas renders`);
        assert.ok(await js(`(() => { const c = document.querySelector('.about-hero canvas'), img = document.querySelector('.about-hero img'); return getComputedStyle(c).filter === 'none' && c.width === Math.round(img.clientWidth * Math.min(devicePixelRatio, 2)); })()`), `${label}: canvas at full device pixel ratio`);
        // The canvas's alpha, read right after the hero draws its frame: drawn pixels, and those
        // farther than the lens radius (plus its soft edge) from the lens centre.
        const alpha = () => js(`new Promise((resolve) => requestAnimationFrame(() => {
          const c = document.querySelector('.about-hero canvas'), lens = window.aboutHeroLens, k = c.width / c.clientWidth;
          const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height;
          const g = copy.getContext('2d'); g.drawImage(c, 0, 0); const data = g.getImageData(0, 0, c.width, c.height).data;
          let drawn = 0, outside = 0;
          for (let i = 3; i < data.length; i += 4) if (data[i]) { drawn++; const p = (i - 3) / 4, x = (p % c.width) / k, y = Math.floor(p / c.width) / k; if (!lens || Math.hypot(x - lens.x, y - lens.y) > lens.radius + 2) outside++; }
          resolve({ drawn, outside, lens, area: lens ? Math.PI * (lens.radius * k) ** 2 : 0 });
        }))`);
        await sleep(800);
        const idle = await alpha();
        assert.equal(idle.drawn, 0, `${label}: lens shows before the pointer enters`);

        const box = await js(`(() => { const r = document.querySelector('.about-hero img').getBoundingClientRect(); const top = Math.max(r.top, 0), left = Math.max(r.left, 0); return { x: left + (Math.min(r.right, innerWidth) - left) * 0.3, y: top + (Math.min(r.bottom, innerHeight) - top) * 0.3 }; })()`);
        assert.ok(await js(`document.querySelector('.about-hero').contains(document.elementFromPoint(${box.x}, ${box.y}))`), `${label}: the photo is not what is under the pointer`);
        if (mobile) await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x, y: box.y }] });
        else {
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x - 40, y: box.y });
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
        }
        await sleep(1500);
        const on = await alpha();
        const origin = await js(`(({ left, top }) => ({ left, top }))(document.querySelector('.about-hero canvas').getBoundingClientRect())`);
        assert.ok(on.lens && Math.hypot(on.lens.x + origin.left - box.x, on.lens.y + origin.top - box.y) < 4, `${label}: lens follows the pointer ${JSON.stringify(on.lens)} ${JSON.stringify(box)}`);
        assert.ok(on.drawn > on.area * 0.8 && on.outside === 0, `${label}: lens pixels ${on.drawn} (area ${Math.round(on.area)}), ${on.outside} outside the lens`);

        // The lens centre is magnified: it differs from the bare <img> at the same place.
        const size = Math.round(on.lens.radius);
        const clip = { x: box.x - size / 2, y: box.y - size / 2, width: size, height: size };
        const through = await grid(clip);
        const { data: shot } = await send('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(box.x - size * 2, 0), y: Math.max(box.y - size * 1.5, 0), width: Math.min(size * 4, width), height: size * 3, scale: 1 } });
        await writeFile(join(tmpdir(), `about-lens-${width}.png`), Buffer.from(shot, 'base64'));
        await js(`document.querySelector('.about-hero canvas').style.visibility = 'hidden'`);
        await sleep(100);
        const bare = await grid(clip);
        await js(`document.querySelector('.about-hero canvas').style.visibility = ''`);
        assert.ok(diff(through, bare) > 2, `${label}: lens centre not magnified (${diff(through, bare).toFixed(2)})`);

        // Leaving (or lifting the finger) fades the lens out completely.
        if (mobile) await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width / 2, y: 20 });
        await sleep(2000);
        const off = await alpha();
        assert.equal(off.drawn, 0, `${label}: lens still drawn after leaving`);
      }

      // Closing stops the clock and the render loop, and resets the reveal for the next opening.
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await wait(`location.pathname !== '/about' && !document.querySelector('.about.is-shown')`, `${label}: about closes`);
      await sleep(300);
      const after = await js(`({ clock: document.querySelector('.about-clock').textContent, frames: window.aboutHeroFrames ?? 0, canvas: !!document.querySelector('.about-hero canvas') })`);
      await sleep(1500);
      assert.equal(await clock(), after.clock, `${label}: clock still runs after close`);
      assert.equal(await js(`window.aboutHeroFrames ?? 0`), after.frames, `${label}: render loop still runs after close`);
      assert.equal(after.canvas, false, `${label}: canvas left after close`);
      if (!reduced) assert.ok(await js(`new DOMMatrix(getComputedStyle(document.querySelector('.about .about-line > *')).transform).m42 > 0`), `${label}: reveal not reset`);
      console.log(`${label} passed.`);
    }
  }

  // S17, S18: the candidate effects. Each renders, changes the photo around the pointer after a move and,
  // at rest, is transparent (the bare <img>) or covers the photo with its own look: the negative,
  // the grain, the cyanotype, the halftone. The dust draws only its specks, and what the pointer
  // blows away stays gone. Where an effect reports how far from the pointer it can draw, nothing is drawn beyond.
  const covers = { negative: true, grain: true, cyanotype: true, halftone: true };
  const heals = { 'negative-invert': true, burn: true, leak: true, ripple: true };
  // The canvas's alpha, read right after the hero draws its frame.
  const stats = () => js(`new Promise((resolve) => requestAnimationFrame(() => {
    const c = document.querySelector('.about-hero canvas'), lens = window.aboutHeroLens, k = c.width / c.clientWidth;
    const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height;
    const g = copy.getContext('2d'); g.drawImage(c, 0, 0); const data = g.getImageData(0, 0, c.width, c.height).data;
    let drawn = 0, outside = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]) { drawn++; if (lens?.reach != null) { const p = (i - 3) / 4; if (Math.hypot((p % c.width) / k - lens.x, Math.floor(p / c.width) / k - lens.y) > lens.reach + 2) outside++; } }
    resolve({ drawn, outside, total: data.length / 4, reach: lens?.reach });
  }))`);
  // A point on the photo, as fractions of it, in viewport pixels.
  const at = (fx, fy) => js(`(() => { const r = document.querySelector('.about-hero img').getBoundingClientRect(); return { x: Math.round(r.left + r.width * ${fx}), y: Math.round(r.top + r.height * ${fy}) }; })()`);
  const shot = async (name, width, height) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } });
    await writeFile(join(tmpdir(), `${name}.png`), Buffer.from(data, 'base64'));
  };
  for (const effect of only ?? ['negative', 'negative-invert', 'burn', 'leak', 'grain', 'cyanotype', 'dust', 'halftone', 'ripple']) {
    for (const [width, height, mobile] of [[1440, 900, false], [390, 844, true]]) {
      const label = `${effect} ${width}px`;
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await send('Page.navigate', { url: `${URL_ABOUT}?effect=${effect}` });
      await wait(`document.querySelector('.about.is-shown .about-name') && document.querySelector('.about-hero img')?.naturalWidth > 0`, `${label}: about shown`);
      await js(`document.querySelector('.about-hero').scrollIntoView({ block: 'start', behavior: 'instant' }); document.querySelector('.about.is-shown').scrollBy({ top: -innerHeight * 0.25, behavior: 'instant' })`);
      await wait(`document.querySelector('.about-hero canvas') && window.aboutHeroFrames > 30 && window.aboutHeroEffect === '${effect}'`, `${label}: canvas renders`);
      assert.ok(await js(`(() => { const c = document.querySelector('.about-hero canvas'), img = document.querySelector('.about-hero img'); return getComputedStyle(c).filter === 'none' && getComputedStyle(img).filter === 'none' && c.width === Math.round(img.clientWidth * Math.min(devicePixelRatio, 2)); })()`), `${label}: canvas at full device pixel ratio, image untouched`);
      if (effect === 'leak') {
        // The sweep as the photo scrolls in draws light, then leaves the photo bare.
        await wait(`window.aboutHeroSweep > 0.3`, `${label}: sweep starts`);
        assert.ok((await stats()).drawn > 0, `${label}: sweep draws nothing`);
        await wait(`window.aboutHeroSweep === 1`, `${label}: sweep ends`);
      }
      await sleep(800);
      const rest = await stats();
      if (covers[effect]) assert.equal(rest.drawn, rest.total, `${label}: covers the photo at rest`);
      else if (effect === 'dust') assert.ok(rest.drawn > rest.total * 0.002 && rest.drawn < rest.total * 0.2, `${label}: dust covers ${rest.drawn} of ${rest.total} pixels`);
      else assert.equal(rest.drawn, 0, `${label}: draws before the pointer enters`);
      const point = mobile ? await at(0.62, 0.22) : await at(0.3, 0.2);
      assert.ok(await js(`document.querySelector('.about-hero').contains(document.elementFromPoint(${point.x}, ${point.y}))`), `${label}: the photo is not under the pointer`);
      const clip = { x: point.x - 60, y: point.y - 60, width: 120, height: 120 };
      const before = await grid(clip);
      if (effect === 'negative') {
        // The negative: the photo's greys inverted (on a faint warm base).
        await js(`document.querySelector('.about-hero canvas').style.visibility = 'hidden'`);
        await sleep(100);
        const bare = await grid(clip);
        await js(`document.querySelector('.about-hero canvas').style.visibility = ''`);
        assert.ok(diff(before, bare.map((v) => 255 - v)) < 30, `${label}: not a negative (${diff(before, bare.map((v) => 255 - v)).toFixed(1)})`);
      }
      // A short stroke ending on the point.
      const strokes = [-60, -45, -30, -15, 0];
      if (mobile) {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x + strokes[0], y: point.y }] });
        for (const dx of strokes) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + dx, y: point.y }] }); await sleep(80); }
      } else for (const dx of strokes) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x + dx, y: point.y }); await sleep(80); }
      await sleep(500);
      const after = await grid(clip);
      const on = await stats();
      await shot(`about-${effect}-${width}`, width, height);
      // The dust changes only its specks' few pixels; its drawn count is checked below.
      assert.ok(diff(before, after) > (effect === 'dust' ? 0.2 : 2), `${label}: nothing changes around the pointer (${diff(before, after).toFixed(2)})`);
      assert.notEqual(on.drawn, rest.drawn, `${label}: the canvas did not change`);
      if (effect === 'dust') assert.ok(on.drawn < rest.drawn, `${label}: no dust blown away (${rest.drawn} → ${on.drawn})`);
      if (on.reach != null) assert.equal(on.outside, 0, `${label}: ${on.outside} pixels drawn beyond ${Math.round(on.reach)} px of the pointer`);
      if (!mobile) {
        const body = await at(0.48, 0.4);
        for (const dy of [-60, -40, -20, 0]) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: body.x, y: body.y + dy }); await sleep(80); }
        await sleep(500);
        await shot(`about-${effect}-${width}-figure`, width, height);
      }
      // Away from the photo the effect heals back to the bare <img> (or to its cover).
      if (mobile) await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width / 2, y: 20 });
      if (heals[effect]) {
        let left;
        for (let i = 0; i < 30 && (left = await stats()).drawn; i++) await sleep(200);
        assert.equal(left.drawn, 0, `${label}: still drawn after leaving`);
      }
      if (effect === 'dust') {
        await sleep(1500);
        const gone = await stats();
        await sleep(1500);
        const later = await stats();
        assert.ok(gone.drawn <= on.drawn && later.drawn === gone.drawn, `${label}: blown dust comes back (${on.drawn} → ${gone.drawn} → ${later.drawn})`);
      }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await wait(`!document.querySelector('.about.is-shown') && !document.querySelector('.about-hero canvas')`, `${label}: closes and removes the canvas`);
      console.log(`${label} passed.`);
    }
    // Reduced motion: the plain image, whatever the effect.
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.navigate', { url: `${URL_ABOUT}?effect=${effect}` });
    await wait(`document.querySelector('.about.is-shown .about-name') && document.querySelector('.about-hero img')?.naturalWidth > 0`, `${effect} reduced motion: about shown`);
    await sleep(600);
    assert.ok(await js(`!document.querySelector('.about-hero canvas')`), `${effect} reduced motion: canvas shown`);
    console.log(`${effect} reduced motion passed.`);
  }

  // The dev selector: hidden until Shift+E, and switching on it swaps the effect live.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await send('Page.navigate', { url: URL_ABOUT });
  await wait(`document.querySelector('.about.is-shown .about-name') && document.querySelector('[data-dev-effect]')`, 'selector: mounted');
  await js(`document.querySelector('.about-hero').scrollIntoView({ block: 'start', behavior: 'instant' })`);
  await wait(`window.aboutHeroEffect === 'lens'`, 'selector: the default is the lens');
  assert.equal(await js(`getComputedStyle(document.querySelector('[data-dev-effect]')).display`), 'none', 'selector: shown by default');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'E', code: 'KeyE', modifiers: 8, windowsVirtualKeyCode: 69 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'E', code: 'KeyE', modifiers: 8, windowsVirtualKeyCode: 69 });
  assert.equal(await js(`getComputedStyle(document.querySelector('[data-dev-effect]')).display`), 'flex', 'selector: Shift+E does not show it');
  await js(`[...document.querySelectorAll('[data-dev-effect] button')].find((b) => b.textContent === 'burn').click()`);
  await wait(`window.aboutHeroEffect === 'burn' && document.querySelectorAll('.about-hero canvas').length === 1`, 'selector: switches to burn');
  console.log('Dev selector passed.');
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
