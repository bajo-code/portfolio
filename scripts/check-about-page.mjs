// With the dev server running: the /about page (the title alone: no credits, no YEAR or TIME rows, no
// clock and no hairline left on the first screen; its reveal, hero photo and poem under the fluid simulation, S21) at 1440 px with the mouse and 390 px
// with touch, with and without motion. First, the gallery under the page takes no input.
// The fluid: hidden at rest (the <img> and DOM poem show); a stroke over the figure and one over the
// poem move the pixels around the pointer, the DOM poem goes transparent but stays in the
// accessibility tree; 3 s after the last stroke the canvas shows the photo and poem back in place
// (it matches the frame before the strokes) and by 4 s it has handed back to the <img>.
// Saves screenshots to the temp directory: about-fluid-<width>-poem.png and -figure.png mid-stroke,
// -rest.png after it. Then the poem's contrast at rest (#141414 against the darkest 5 % under it,
// at least 4.5:1), and the fallbacks: reduced motion and no renderable half floats give no canvas.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const URL_ABOUT = process.env.TEST_URL || 'http://127.0.0.1:5173/about';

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
  async function wait(expression, what = expression, tries = 150) { for (let i = 0; i < tries; i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out: ${what}`); }
  // A region of the screen as an n × n grid of mean greys (grain averages out).
  async function grid(clip, n = 24) {
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } });
    return js(`new Promise((resolve) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = ${n}; const g = c.getContext('2d'); g.drawImage(img, 0, 0, ${n}, ${n}); resolve([...g.getImageData(0, 0, ${n}, ${n}).data].filter((_, i) => i % 4 === 0)); }; img.src = 'data:image/png;base64,${data}'; })`);
  }
  const diff = (a, b) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
  const capture = async () => (await send('Page.captureScreenshot', { format: 'png' })).data;
  // For each box (CSS px) of two screenshots: the shift of the second, up to 3 device pixels either
  // way, that best matches the first, and their mean grey difference unshifted.
  const alignment = (a, b, boxes) => js(`Promise.all(['${a}', '${b}'].map((src) => new Promise((resolve) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); resolve(g.getImageData(0, 0, c.width, c.height)); }; img.src = 'data:image/png;base64,' + src; }))).then(([a, b]) => ${JSON.stringify(boxes)}.map((box) => {
    const k = a.width / innerWidth, w = a.width, x0 = Math.max(3, Math.round(box.x * k)), y0 = Math.max(3, Math.round(box.y * k)), x1 = Math.min(w - 3, Math.round((box.x + box.width) * k)), y1 = Math.min(a.height - 3, Math.round((box.y + box.height) * k));
    let best = { d: Infinity }, at0 = 0;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      let s = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += Math.abs(a.data[(y * w + x) * 4] - b.data[((y + dy) * w + x + dx) * 4]);
      const d = s / ((x1 - x0) * (y1 - y0));
      if (!dx && !dy) at0 = d;
      if (d < best.d) best = { d, dx, dy };
    }
    return { dx: best.dx, dy: best.dy, at0: Math.round(at0 * 100) / 100 };
  }))`);
  const shot = async (name, width, height) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } });
    await writeFile(join(tmpdir(), `${name}.png`), Buffer.from(data, 'base64'));
  };
  const escape = async () => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  };
  const emulate = async (width, height, mobile, reduced = false) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
  };
  const VIEWS = [[1440, 900, false], [390, 844, true]];

  // Under /about the gallery's controls (the masthead's title, the arrows) take no pointer: its top
  // left corner and top strip are the page's, with no «Abrir …» bubble; once closed the title opens again.
  for (const [width, height, mobile] of VIEWS) {
    const label = `${width}px gallery under the page`;
    await emulate(width, height, mobile);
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
    await escape();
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

  // A point on the photo, as fractions of it, in viewport pixels.
  const at = (fx, fy) => js(`(() => { const r = document.querySelector('.about-hero img').getBoundingClientRect(); return { x: Math.round(r.left + r.width * ${fx}), y: Math.round(r.top + r.height * ${fy}) }; })()`);
  // A stroke through `point`, left to right, about 1200 px/s; a finger stays down (lifted by lift()).
  const stroke = async (point, mobile, length = 300) => {
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(point.x - length / 2 + length * i / steps), y = point.y;
      if (mobile) await send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x, y }] });
      else await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await sleep(20);
    }
  };
  const lift = (mobile) => (mobile ? send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) : send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 }));
  const fluid = () => js(`document.querySelector('.about-hero').classList.contains('is-fluid')`);

  for (const [width, height, mobile] of VIEWS) {
    for (const reduced of [false, true]) {
      const label = `${width}px ${reduced ? 'reduced motion' : 'motion'}`;
      await emulate(width, height, mobile, reduced);
      await send('Page.navigate', { url: URL_ABOUT });
      await wait(`document.querySelector('.about.is-shown .about-name')`, `${label}: about shown`);

      // The title alone: the credits, the YEAR and TIME rows (and Madrid's clock) gone, and no
      // hairline left on the first screen (no ::before/::after drawn, no border).
      const text = await js(`({ name: document.querySelector('.about-name').textContent.trim(), intro: document.querySelector('.about-intro').textContent.replace(/\\s+/g, ' ').trim(), rows: document.querySelectorAll('.about-credits, .about-row, .about-time, .about-clock, .about time').length })`);
      assert.equal(text.name, 'DIEGO BAJO', label);
      assert.equal(text.intro, 'DIEGO BAJO', `${label}: only the title on the first screen`);
      assert.equal(text.rows, 0, `${label}: credits, YEAR and TIME rows removed`);
      const lines = await js(`[document.querySelector('.about-intro'), ...document.querySelectorAll('.about-intro *')].flatMap((el) => [getComputedStyle(el), getComputedStyle(el, '::before'), getComputedStyle(el, '::after')].map((s, i) => ({ el: el.className || el.tagName, i, s })))
        .filter(({ s, i }) => (i && s.content !== 'none' && s.content !== 'normal') || ['Top', 'Right', 'Bottom', 'Left'].some((side) => s['border' + side + 'Style'] !== 'none' && parseFloat(s['border' + side + 'Width']) > 0)).map(({ el, i }) => el + ['', '::before', '::after'][i])`);
      assert.deepEqual(lines, [], `${label}: a hairline left on the first screen`);

      // The title ends its reveal, out of its mask.
      await wait(`[...document.querySelectorAll('.about .about-line > *')].every((el) => new DOMMatrix(getComputedStyle(el).transform).m42 === 0)`, `${label}: reveal ends`);
      assert.ok(await js(`document.querySelectorAll('.about .about-line').length === 1 && [...document.querySelectorAll('.about .about-line')].every((el) => getComputedStyle(el).overflow === 'hidden')`), `${label}: masked title`);

      // S6: the hero photo and the poem; the page scrolls to reach it.
      await wait(`document.querySelector('.about-hero img')?.naturalWidth > 0`, `${label}: hero loads`);
      assert.ok(await js(`document.querySelector('.about-hero img').alt.length > 10 && /Andar y andar/.test(document.querySelector('.about-poem').textContent) && getComputedStyle(document.querySelector('.about-poem cite')).fontStyle === 'italic'`), `${label}: alt and poem`);
      // The photo runs to the page's end: scrolled to the bottom, no paper under it.
      const end = await js(`(() => { const a = document.querySelector('.about.is-shown'); a.scrollTop = a.scrollHeight; const r = { photo: document.querySelector('.about-hero img').getBoundingClientRect().bottom, hero: document.querySelector('.about-hero').getBoundingClientRect().bottom, page: a.getBoundingClientRect().bottom }; a.scrollTop = 0; return r; })()`);
      assert.ok(Math.abs(end.hero - end.page) < 1 && end.photo >= end.hero - 1, `${label}: paper under the photo ${JSON.stringify(end)}`);

      // The typewriter: the whole text in the DOM all along; in view the verses type out with a
      // caret, characters transparent until typed (laid out already), the attribution after; at the
      // end every character shows and no caret. With reduced motion all of it at once.
      const poemState = `(() => { const q = document.querySelector('.about-poem'), chars = [...q.querySelectorAll('.poem-char')]; return { text: q.querySelector('p').textContent, hidden: chars.filter((c) => getComputedStyle(c).opacity === '0').length, chars: chars.length, carets: q.querySelectorAll('.poem-char.is-caret').length, footer: getComputedStyle(q.querySelector('footer')).opacity, pending: q.classList.contains('is-pending'), box: q.getBoundingClientRect().height }; })()`;
      await js(`document.querySelector('.about-poem').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      if (!reduced) {
        await wait(`document.querySelector('.about-poem.is-typing .poem-char.is-caret')`, `${label}: the poem types with a caret`);
        const typing = await js(poemState);
        assert.ok(typing.hidden > 0 && typing.hidden < typing.chars && typing.carets === 1 && typing.footer === '0', `${label}: not typing ${JSON.stringify(typing)}`);
        await wait(`!document.querySelector('.about-poem.is-pending') && getComputedStyle(document.querySelector('.about-poem footer')).opacity === '1'`, `${label}: the poem finishes typing`, 450);
        const done = await js(poemState);
        assert.equal(done.box, typing.box, `${label}: the poem reflowed while typing`);
      }
      const typed = await js(poemState);
      assert.ok(typed.text.startsWith('Andar y andar, siempre andando,') && typed.hidden === 0 && typed.carets === 0 && typed.footer === '1' && !typed.pending, `${label}: the poem not all shown ${JSON.stringify(typed)}`);
      // The photo's top, with some of the page above it: the poem and the figure both on screen.
      await js(`document.querySelector('.about-hero').scrollIntoView({ block: 'start', behavior: 'instant' }); document.querySelector('.about.is-shown').scrollBy({ top: -innerHeight * 0.25, behavior: 'instant' })`);
      assert.ok(await js(`(() => { const img = document.querySelector('.about-hero img'); return img.naturalWidth === 2560 && getComputedStyle(img).filter === 'none' && getComputedStyle(img).visibility === 'visible' && getComputedStyle(img).opacity === '1'; })()`), `${label}: full-resolution image, no filter`);
      const poemShown = `(() => { const p = getComputedStyle(document.querySelector('.about-poem')); return p.opacity === '1' && p.visibility === 'visible'; })()`;

      if (reduced) {
        await sleep(600);
        const plain = await js(`({ canvas: !!document.querySelector('.about-hero canvas'), height: document.querySelector('.about-hero img').getBoundingClientRect().height, poem: ${poemShown} })`);
        assert.ok(!plain.canvas && plain.height > 100 && plain.poem, `${label}: plain image and DOM poem, no canvas ${JSON.stringify(plain)}`);
      } else {
        await wait(`document.querySelector('.about-hero canvas')`, `${label}: canvas mounted`);
        await sleep(300);
        assert.ok(await js(`(() => { const c = document.querySelector('.about-hero canvas'), img = document.querySelector('.about-hero img'); return getComputedStyle(c).filter === 'none' && c.width === Math.round(img.clientWidth * Math.min(devicePixelRatio, 2)); })()`), `${label}: canvas at full device pixel ratio`);
        // At rest the canvas is hidden: the <img> and the DOM poem show.
        assert.ok(!await fluid() && await js(`getComputedStyle(document.querySelector('.about-hero canvas')).visibility === 'hidden' && ${poemShown}`), `${label}: the canvas shows at rest`);

        // The part of the photo on screen above the menu bar, and boxes around the poem and the
        // figure, before any stroke.
        const view = await js(`(() => { const r = document.querySelector('.about-hero img').getBoundingClientRect(), h = document.querySelector('.about-hero').getBoundingClientRect(), nav = document.querySelector('.site-nav')?.getBoundingClientRect().top ?? innerHeight;
          const left = Math.max(r.left, h.left, 0), top = Math.max(r.top, h.top, 0), right = Math.min(r.right, h.right, innerWidth), bottom = Math.min(r.bottom, h.bottom, innerHeight, nav);
          return { x: left, y: top, width: right - left, height: bottom - top }; })()`);
        const poemBox = await js(`(() => { const r = document.querySelector('.about-poem').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
        const poemPoint = { x: Math.round(poemBox.x + poemBox.width / 2), y: Math.round(poemBox.y + poemBox.height * 0.4) };
        const figure = await at(0.47, 0.55);
        const around = (p) => ({ x: p.x - 90, y: p.y - 90, width: 180, height: 180 });
        assert.ok(await js(`document.querySelector('.about-hero').contains(document.elementFromPoint(${figure.x}, ${figure.y})) && document.querySelector('.about-hero').contains(document.elementFromPoint(${poemPoint.x}, ${poemPoint.y}))`), `${label}: the photo is not under the pointer`);
        const rest = await grid(view, 48), poemRest = await grid(poemBox), figureRest = await grid(around(figure)), restShot = await capture();

        // A stroke across the poem: the poem and the sky under it move; the DOM poem only goes transparent.
        await stroke(poemPoint, mobile, mobile ? 160 : 300);
        await sleep(120);
        const poemMoved = diff(poemRest, await grid(poemBox));
        await shot(`about-fluid-${width}-poem`, width, height);
        assert.ok(await fluid() && await js(`window.aboutHeroFrames > 5`), `${label}: the fluid does not run`);
        assert.ok(await js(`(() => { const p = document.querySelector('.about-poem'), s = getComputedStyle(p); return s.opacity === '0' && s.visibility === 'visible' && s.display !== 'none' && !p.closest('[aria-hidden="true"]'); })()`), `${label}: the DOM poem is not just transparent while the canvas stirs`);
        assert.ok(poemMoved > 2, `${label}: the poem does not move (${poemMoved.toFixed(2)})`);
        await lift(mobile);

        // A stroke across the figure.
        await stroke(figure, mobile, mobile ? 200 : 300);
        const strokeEnd = Date.now();
        await sleep(120);
        const figureMoved = diff(figureRest, await grid(around(figure)));
        await shot(`about-fluid-${width}-figure`, width, height);
        assert.ok(figureMoved > 2, `${label}: the figure does not move (${figureMoved.toFixed(2)})`);
        await lift(mobile);

        // Back in place: still the canvas at 3 s, the poem and the figure lined up with the frame before
        // the strokes (no shift fits better; the canvas's text and resampling differ a little from the
        // DOM's at a fractional device scale); the <img> and DOM poem by 4 s, as before the strokes.
        await sleep(strokeEnd + 2900 - Date.now());
        const still = await fluid(), settled = await alignment(restShot, await capture(), [poemBox, around(figure)]);
        console.log(`${label}: moved ${poemMoved.toFixed(1)} (poem), ${figureMoved.toFixed(1)} (figure); at 3 s ${still ? 'the canvas' : 'the <img>'}, ${JSON.stringify(settled)} from the rest frame.`);
        assert.ok(still, `${label}: the canvas handed back before 3 s`);
        assert.ok(settled.every(({ dx, dy, at0 }) => !dx && !dy && at0 < 8), `${label}: not back in place at 3 s ${JSON.stringify(settled)}`);
        await sleep(1100);
        assert.ok(!await fluid() && await js(poemShown), `${label}: the canvas still stirs at 4 s`);
        const after = await grid(view, 48);
        assert.ok(diff(rest, after) < 0.5, `${label}: not the rest frame at 4 s (${diff(rest, after).toFixed(2)})`);
        await shot(`about-fluid-${width}-rest`, width, height);
      }

      // Closing stops the render loop, removes the canvas and resets the reveal.
      await escape();
      await wait(`location.pathname !== '/about' && !document.querySelector('.about.is-shown')`, `${label}: about closes`);
      await sleep(300);
      const after = await js(`({ frames: window.aboutHeroFrames ?? 0, canvas: !!document.querySelector('.about-hero canvas') })`);
      await sleep(1500);
      assert.equal(await js(`window.aboutHeroFrames ?? 0`), after.frames, `${label}: render loop still runs after close`);
      assert.equal(after.canvas, false, `${label}: canvas left after close`);
      if (!reduced) assert.ok(await js(`new DOMMatrix(getComputedStyle(document.querySelector('.about .about-line > *')).transform).m42 > 0`), `${label}: reveal not reset`);
      console.log(`${label} passed.`);
    }
  }

  // S19/S21: the poem reads at rest. Under its box (the poem hidden, so only the photo shows), the
  // darkest 5 % of the pixels set the background's luminance; the WCAG contrast of #141414 against it.
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const ink = linear(0x14 / 255);
  for (const [width, height, mobile] of VIEWS) {
    const label = `${width}px legibility`;
    await emulate(width, height, mobile);
    await send('Page.navigate', { url: URL_ABOUT });
    await wait(`document.querySelector('.about.is-shown .about-name') && document.querySelector('.about-hero img')?.naturalWidth > 0`, `${label}: about shown`);
    await js(`document.querySelector('.about-poem').scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await wait(`document.querySelector('.about-hero canvas')`, `${label}: canvas mounted`);
    await sleep(800);
    const box = await js(`(() => { const p = document.querySelector('.about-poem'); p.style.visibility = 'hidden'; const r = p.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
    await js(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
    await js(`document.querySelector('.about-poem').style.visibility = ''`);
    const dark = await js(`new Promise((resolve) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data, lum = [];
      const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      for (let i = 0; i < d.length; i += 4) lum.push(0.2126 * lin(d[i] / 255) + 0.7152 * lin(d[i + 1] / 255) + 0.0722 * lin(d[i + 2] / 255));
      lum.sort((a, b) => a - b); resolve(lum[Math.floor(lum.length * 0.05)]); }; img.src = 'data:image/png;base64,${data}'; })`);
    const contrast = (dark + 0.05) / (ink + 0.05);
    console.log(`${label}: ${contrast.toFixed(2)}:1 at rest.`);
    assert.ok(contrast >= 4.5, `${label}: the poem's contrast ${contrast.toFixed(2)}:1 at rest, below 4.5:1`);
  }

  // No renderable half floats (neither colour-buffer extension): no canvas, the plain image and DOM poem.
  // (The script runs on new documents only with the Page domain enabled.)
  await send('Page.enable');
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const get = WebGL2RenderingContext.prototype.getExtension; WebGL2RenderingContext.prototype.getExtension = function (name) { return /^EXT_color_buffer_(half_)?float$/.test(name) ? null : get.call(this, name); }; }` });
  await emulate(1440, 900, false);
  await send('Page.navigate', { url: URL_ABOUT });
  await wait(`document.querySelector('.about.is-shown .about-name') && document.querySelector('.about-hero img')?.naturalWidth > 0`, 'no float: about shown');
  await js(`document.querySelector('.about-hero').scrollIntoView({ block: 'start', behavior: 'instant' })`);
  await sleep(1000);
  const poem = await at(0.8, 0.15);
  await stroke(poem, false);
  await sleep(300);
  assert.ok(await js(`!document.querySelector('.about-hero canvas') && getComputedStyle(document.querySelector('.about-poem')).opacity === '1'`), 'no float: a canvas, or the DOM poem hidden');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  console.log('No half floats: no canvas, passed.');
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
