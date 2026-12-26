// With the dev server running: the /about page (title, credits, TIME row and Madrid clock, line
// reveals, hero photo and the glass lens WebGL canvas, ?effect=lens) at 1440 and 390 px, with and without motion.
// Saves a screenshot of the lens over the photo per width to the temp directory (about-lens-<width>.png).
// Then the candidate effects of S17, S18 and S19 (?effect=<name>, dev server only), each at 1440 px with the mouse and
// 390 px with touch, saving about-<effect>-<width>[-figure].png; EFFECTS=burn,leak runs only those, without
// the lens pass. Last, the poem's legibility (S19) over every effect, at rest and with the pointer on it:
// the WCAG contrast of its #141414 against the darkest 5 % of what is under its box, reported for
// each and required (4.5:1) of the wind and the enlarger. The wind (the shipped default) also gets frame
// differences after a stroke over the grass by the legs (about-wind-<width>-diff.png, horizon and legs
// outlined): the grass between the legs moves, nothing above the horizon or on the legs changes.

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

  // Under /about the gallery's controls (the masthead's title, the arrows) take no pointer: its top
  // left corner and top strip are the page's, with no «Abrir …» bubble; once closed the title opens again.
  for (const [width, height, mobile] of only ? [] : [[1440, 900, false], [390, 844, true]]) {
    const label = `${width}px gallery under the page`;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await send('Page.navigate', { url: URL_ABOUT });
    await wait(`document.querySelector('.about.is-shown .about-name')`, `${label}: about shown`);
    await sleep(800);
    const points = await js(`(() => { const pts = [];
      for (const el of document.querySelectorAll('.collection-title-button, .collection-info, .collection-arrow')) { const r = el.getBoundingClientRect(); if (r.width && r.height) for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.2, 0.5, 0.8]) pts.push([r.left + r.width * fx, r.top + r.height * fy]); }
      for (const fx of [0.01, 0.1, 0.25, 0.5, 0.75]) for (const y of [4, 30, 60, 100, 140]) pts.push([innerWidth * fx, y]);
      return pts.filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight); })()`);
    assert.ok(points.length > 25, `${label}: ${points.length} points`);
    const stray = await js(`${JSON.stringify(points)}.map(([x, y]) => [x, y, document.elementFromPoint(x, y)]).filter(([, , el]) => !el?.closest('.about, .site-nav')).map(([x, y, el]) => Math.round(x) + ',' + Math.round(y) + ' ' + (el?.className || el?.tagName))`);
    assert.deepEqual(stray, [], `${label}: gallery controls under the page`);
    if (!mobile) {
      // The pointer over the title's corner: no bubble label or hover from it.
      for (const [x, y] of points.slice(0, 9)) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(60); }
      await sleep(1500);
      const hover = await js(`({ label: document.querySelector('.bubble-label')?.textContent ?? '', button: Boolean(document.querySelector('.bubble-body.is-button')), hovered: Boolean(document.querySelector('.masthead :hover, .bottom-bar :hover')) })`);
      assert.ok(!/Abrir/.test(hover.label) && !hover.button && !hover.hovered, `${label}: the gallery answers the pointer ${JSON.stringify(hover)}`);
    }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await wait(`location.pathname !== '/about' && !document.querySelector('.about.is-shown')`, `${label}: about closes`);
    await wait(`(() => { const b = document.querySelector('.collection-title-button:enabled'); if (!b || b.closest('[inert]')) return false; const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })()`, `${label}: the title takes the pointer again`);
    const before = await js('location.pathname');
    const title = await js(`(() => { const r = document.querySelector('.collection-title-button').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    // The row may still be settling from the page's fade (a press then does nothing): press again.
    for (let i = 0; i < 20 && await js('location.pathname') === before; i++) {
      if (mobile) {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [title] });
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...title });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...title, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...title, button: 'left', clickCount: 1 });
      }
      await sleep(500);
    }
    assert.notEqual(await js('location.pathname'), before, `${label}: the title does not open its collection`);
    console.log(`${label} passed.`);
  }

  for (const [width, height, mobile] of only ? [] : [[1440, 900, false], [390, 844, true]]) {
    for (const reduced of [false, true]) {
      const label = `${width}px ${reduced ? 'reduced motion' : 'motion'}`;
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      await send('Page.navigate', { url: `${URL_ABOUT}?effect=lens` });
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
  const covers = { negative: true, grain: true, cyanotype: true, halftone: true, enlarger: true };
  const heals = { 'negative-invert': true, burn: true, leak: true, ripple: true };
  // The canvas's alpha, read right after the hero draws its frame.
  const stats = () => js(`new Promise((resolve) => requestAnimationFrame(() => {
    const c = document.querySelector('.about-hero canvas'), lens = window.aboutHeroLens, k = c.width / c.clientWidth;
    const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height;
    const g = copy.getContext('2d'); g.drawImage(c, 0, 0); const data = g.getImageData(0, 0, c.width, c.height).data;
    let drawn = 0, outside = 0, sky = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]) { drawn++; if ((i - 3) / 4 < c.width * Math.floor(c.height * 0.55)) sky++; if (lens?.reach != null) { const p = (i - 3) / 4; if (Math.hypot((p % c.width) / k - lens.x, Math.floor(p / c.width) / k - lens.y) > lens.reach + 2) outside++; } }
    resolve({ drawn, outside, sky, total: data.length / 4, reach: lens?.reach });
  }))`);
  // A point on the photo, as fractions of it, in viewport pixels.
  const at = (fx, fy) => js(`(() => { const r = document.querySelector('.about-hero img').getBoundingClientRect(); return { x: Math.round(r.left + r.width * ${fx}), y: Math.round(r.top + r.height * ${fy}) }; })()`);
  const shot = async (name, width, height) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } });
    await writeFile(join(tmpdir(), `${name}.png`), Buffer.from(data, 'base64'));
  };
  // The wind's traced grass (window.aboutHeroGrass, the photo's 2560 × 1920 pixels): the horizon's
  // height at x, and whether a point is on a leg.
  const grassGeometry = `const { horizon, legs } = window.aboutHeroGrass;
    const lineY = (x) => { for (let i = 1; i < horizon.length; i++) if (x <= horizon[i][0]) { const [x0, y0] = horizon[i - 1], [x1, y1] = horizon[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); } return horizon[horizon.length - 1][1]; };
    const onLeg = (x, y) => legs.some((poly) => { let hit = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit; } return hit; });`;
  // The canvas's alpha over the traced photo: drawn pixels above the horizon or on the legs, and the
  // alpha between the legs (1219, 1300).
  const windMask = () => js(`new Promise((resolve) => requestAnimationFrame(() => {
    ${grassGeometry}
    const c = document.querySelector('.about-hero canvas'), kx = c.width / 2560, ky = c.height / 1920;
    const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height;
    const g = copy.getContext('2d'); g.drawImage(c, 0, 0); const data = g.getImageData(0, 0, c.width, c.height).data;
    let above = 0, onLegs = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (data[(y * c.width + x) * 4 + 3]) { const px = (x + 0.5) / kx, py = (y + 0.5) / ky; if (py < lineY(px)) above++; else if (onLeg(px, py)) onLegs++; }
    resolve({ above, legs: onLegs, gap: data[(Math.round(1300 * ky) * c.width + Math.round(1219 * kx)) * 4 + 3] });
  }))`);
  // Two screenshots 150 ms apart: the pixels that changed (by more than 2 levels) above the horizon,
  // on the legs, in the grass, and between the legs (x 1210–1230, y 1260–1340); saves the difference ×8.
  const windFrames = async (name) => {
    const { data: a } = await send('Page.captureScreenshot', { format: 'png' });
    await sleep(150);
    const { data: b } = await send('Page.captureScreenshot', { format: 'png' });
    const result = await js(`Promise.all(['${a}', '${b}'].map((src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.src = 'data:image/png;base64,' + src; }))).then(([a, b]) => {
      ${grassGeometry}
      const w = a.width, h = a.height, k = w / innerWidth;
      const read = (img) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, w, h).data; };
      const da = read(a), db = read(b), out = new ImageData(w, h), r = document.querySelector('.about-hero img').getBoundingClientRect();
      const counts = { above: 0, legs: 0, grass: 0, gap: 0, gapTotal: 0 };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
        out.data[i] = out.data[i + 1] = out.data[i + 2] = Math.min(255, d * 8); out.data[i + 3] = 255;
        const px = ((x + 0.5) / k - r.left) * 2560 / r.width, py = ((y + 0.5) / k - r.top) * 1920 / r.height;
        if (px < 0 || py < 0 || px >= 2560 || py >= 1920) continue;
        const moved = d > 2 ? 1 : 0;
        if (py < lineY(px)) counts.above += moved;
        else if (onLeg(px, py)) counts.legs += moved;
        else { counts.grass += moved; if (px > 1210 && px < 1230 && py > 1260 && py < 1340) { counts.gapTotal++; counts.gap += moved; } }
      }
      const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.putImageData(out, 0, 0);
      g.setTransform(r.width / 2560 * k, 0, 0, r.height / 1920 * k, r.left * k, r.top * k); g.strokeStyle = 'red'; g.lineWidth = 2560 / r.width;
      g.beginPath(); horizon.forEach(([x, y]) => g.lineTo(x, y)); g.stroke();
      for (const leg of legs) { g.beginPath(); leg.forEach(([x, y]) => g.lineTo(x, y)); g.closePath(); g.stroke(); }
      return { ...counts, png: c.toDataURL('image/png').split(',')[1] };
    })`);
    await writeFile(join(tmpdir(), `${name}.png`), Buffer.from(result.png, 'base64'));
    delete result.png;
    return result;
  };
  for (const effect of only ?? ['negative', 'negative-invert', 'burn', 'leak', 'grain', 'cyanotype', 'dust', 'halftone', 'ripple', 'wind', 'enlarger']) {
    for (const [width, height, mobile] of [[1440, 900, false], [390, 844, true]]) {
      const label = `${effect} ${width}px`;
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await send('Page.navigate', { url: `${URL_ABOUT}?effect=${effect}` });
      await wait(`document.querySelector('.about.is-shown .about-name') && document.querySelector('.about-hero img')?.naturalWidth > 0`, `${label}: about shown`);
      // The wind's grass is the photo's lower third: the photo's top goes to the screen's.
      await js(`document.querySelector('.about-hero').scrollIntoView({ block: 'start', behavior: 'instant' }); document.querySelector('.about.is-shown').scrollBy({ top: ${effect === 'wind' ? 0 : '-innerHeight * 0.25'}, behavior: 'instant' })`);
      await wait(`document.querySelector('.about-hero canvas') && window.aboutHeroFrames > 30 && window.aboutHeroEffect === '${effect}'`, `${label}: canvas renders`);
      if (effect === 'wind') {
        // Scrolling in sends a gust across the field; it is gone by 2.5 s.
        assert.ok(await js(`window.aboutHeroGusts > 0`), `${label}: no gust on scrolling in`);
        await wait(`window.aboutHeroGusts === 0`, `${label}: the scroll-in gust ends`);
      }
      assert.ok(await js(`(() => { const c = document.querySelector('.about-hero canvas'), img = document.querySelector('.about-hero img'); return getComputedStyle(c).filter === 'none' && getComputedStyle(img).filter === 'none' && c.width === Math.round(img.clientWidth * Math.min(devicePixelRatio, 2)); })()`), `${label}: canvas at full device pixel ratio, image untouched`);
      if (effect === 'leak' || effect === 'enlarger') {
        // The sweep as the photo scrolls in draws light (the enlarger: a short exposure), then ends.
        await wait(`window.aboutHeroSweep > 0.3`, `${label}: sweep starts`);
        assert.ok((await stats()).drawn > 0, `${label}: sweep draws nothing`);
        await wait(`window.aboutHeroSweep === 1`, `${label}: sweep ends`);
      }
      await sleep(800);
      const rest = await stats();
      if (covers[effect]) assert.equal(rest.drawn, rest.total, `${label}: covers the photo at rest`);
      else if (effect === 'dust') assert.ok(rest.drawn > rest.total * 0.002 && rest.drawn < rest.total * 0.2, `${label}: dust covers ${rest.drawn} of ${rest.total} pixels`);
      // The wind draws the grass only, never the sky (nor the poem in it), at rest and moving.
      else if (effect === 'wind') assert.ok(rest.drawn > rest.total * 0.15 && rest.drawn < rest.total * 0.5 && rest.sky === 0, `${label}: wind draws ${rest.drawn} of ${rest.total} pixels, ${rest.sky} in the sky`);
      else assert.equal(rest.drawn, 0, `${label}: draws before the pointer enters`);
      // On a phone the poem covers the photo's top right, kept dodged by the enlarger: it goes below it.
      const point = effect === 'wind' ? await at(mobile ? 0.62 : 0.3, mobile ? 0.78 : 0.75) : mobile ? await at(effect === 'enlarger' ? 0.4 : 0.62, effect === 'enlarger' ? 0.5 : 0.22) : await at(0.3, 0.2);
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
      if (effect === 'wind') {
        assert.ok(on.sky === 0 && await js(`window.aboutHeroGusts > 0`), `${label}: no gust from the pointer, or ${on.sky} pixels in the sky`);
        // A stroke over the grass by the legs, across them: the grass around and between them moves,
        // up to the horizon; the legs (jeans, shoes) and everything above the horizon stay still.
        const legs = [await at(0.4, 0.71), await at(0.56, 0.71)];
        for (let i = 0; i <= 8; i++) {
          const x = Math.round(legs[0].x + (legs[1].x - legs[0].x) * i / 8), y = legs[0].y;
          if (mobile) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
          else await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
          await sleep(60);
        }
        await sleep(300);
        const mask = await windMask();
        assert.ok(mask.above === 0 && mask.legs === 0 && mask.gap > 200, `${label}: wind mask draws ${mask.above} pixels above the horizon, ${mask.legs} on the legs, alpha ${mask.gap} between them`);
        const frames = await windFrames(`about-wind-${width}-diff`);
        console.log(`${label} frame difference: ${JSON.stringify(frames)}`);
        assert.ok(frames.above === 0 && frames.legs === 0, `${label}: ${frames.above} pixels changed above the horizon, ${frames.legs} on the legs`);
        assert.ok(frames.grass > 1000 && frames.gap > frames.gapTotal * 0.05, `${label}: the grass barely moves (${frames.grass} pixels, ${frames.gap} of ${frames.gapTotal} between the legs)`);
      } else assert.notEqual(on.drawn, rest.drawn, `${label}: the canvas did not change`);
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
      if (effect === 'wind') await wait(`window.aboutHeroGusts === 0`, `${label}: the pointer's gusts end`);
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

  // S19: the poem reads over every effect. Under its box (the poem hidden, so only the canvas and the
  // photo show), the darkest 5 % of the pixels set the background's luminance; the WCAG contrast of
  // #141414 against it, at rest and with the pointer moving onto the poem.
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const ink = linear(0x14 / 255);
  const legibility = async () => {
    const box = await js(`(() => { const p = document.querySelector('.about-poem'); p.style.visibility = 'hidden'; const r = p.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
    await js(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
    await js(`document.querySelector('.about-poem').style.visibility = ''`);
    const dark = await js(`new Promise((resolve) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data, lum = [];
      const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      for (let i = 0; i < d.length; i += 4) lum.push(0.2126 * lin(d[i] / 255) + 0.7152 * lin(d[i + 1] / 255) + 0.0722 * lin(d[i + 2] / 255));
      lum.sort((a, b) => a - b); resolve(lum[Math.floor(lum.length * 0.05)]); }; img.src = 'data:image/png;base64,${data}'; })`);
    return (dark + 0.05) / (ink + 0.05);
  };
  const required = { wind: true, enlarger: true };
  const unreadable = [];
  for (const effect of only ?? ['lens', 'negative', 'negative-invert', 'burn', 'leak', 'grain', 'cyanotype', 'dust', 'halftone', 'ripple', 'wind', 'enlarger']) {
    for (const [width, height, mobile] of [[1440, 900, false], [390, 844, true]]) {
      const label = `${effect} ${width}px legibility`;
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await send('Page.navigate', { url: `${URL_ABOUT}?effect=${effect}` });
      await wait(`document.querySelector('.about.is-shown .about-name') && document.querySelector('.about-hero img')?.naturalWidth > 0`, `${label}: about shown`);
      await js(`document.querySelector('.about-poem').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await wait(`document.querySelector('.about-hero canvas') && window.aboutHeroFrames > 30 && window.aboutHeroEffect === '${effect}'`, `${label}: canvas renders`);
      // Past any scroll-in sweep or gust.
      await sleep(2200);
      const rest = await legibility();
      const poem = await js(`(() => { const r = document.querySelector('.about-poem').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      const strokes = [-90, -60, -30, 0];
      if (mobile) {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: poem.x + strokes[0], y: poem.y }] });
        for (const dx of strokes) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: poem.x + dx, y: poem.y }] }); await sleep(80); }
      } else for (const dx of strokes) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: poem.x + dx, y: poem.y }); await sleep(80); }
      await sleep(500);
      const pointer = await legibility();
      if (mobile) await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      console.log(`${label}: ${rest.toFixed(2)}:1 at rest, ${pointer.toFixed(2)}:1 with the pointer on the poem.`);
      if (Math.min(rest, pointer) < 4.5) unreadable.push(`${effect} ${width}px (${rest.toFixed(2)}, ${pointer.toFixed(2)})`);
      if (required[effect]) assert.ok(rest >= 4.5 && pointer >= 4.5, `${label}: the poem's contrast ${rest.toFixed(2)}:1 at rest, ${pointer.toFixed(2)}:1 with the pointer, below 4.5:1`);
    }
  }
  if (unreadable.length) console.log(`Below 4.5:1 (reported, not required): ${unreadable.join(', ')}.`);

  // The dev selector: hidden until Shift+E, and switching on it swaps the effect live.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await send('Page.navigate', { url: URL_ABOUT });
  await wait(`document.querySelector('.about.is-shown .about-name') && document.querySelector('[data-dev-effect]')`, 'selector: mounted');
  await js(`document.querySelector('.about-hero').scrollIntoView({ block: 'start', behavior: 'instant' })`);
  await wait(`window.aboutHeroEffect === 'wind'`, 'selector: the default is the wind');
  assert.equal(await js(`getComputedStyle(document.querySelector('[data-dev-effect]')).display`), 'none', 'selector: shown by default');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'E', code: 'KeyE', modifiers: 8, windowsVirtualKeyCode: 69 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'E', code: 'KeyE', modifiers: 8, windowsVirtualKeyCode: 69 });
  assert.equal(await js(`getComputedStyle(document.querySelector('[data-dev-effect]')).display`), 'flex', 'selector: Shift+E does not show it');
  await js(`[...document.querySelectorAll('[data-dev-effect] button')].find((b) => b.textContent === 'burn').click()`);
  await wait(`window.aboutHeroEffect === 'burn' && document.querySelectorAll('.about-hero canvas').length === 1`, 'selector: switches to burn');
  console.log('Dev selector passed.');
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
