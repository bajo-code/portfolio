// With the dev server running: the page zoom's own zoom. At 390 px (a phone: touch, mobile viewport) a
// pinch, a pan and a double tap zoom the photo, never the page (visualViewport.scale stays 1), and
// neither a pinch nor a pan closes the dialog; with the page forced zoomed, closing puts it back to 1.
// At 1440 px the wheel, ctrl and the wheel (a trackpad's pinch), a drag and a double click; reduced motion.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const url = (process.env.TEST_URL || 'http://127.0.0.1:5173') + '/collections/entre-tupes-creepers-y-rockabilly';
const profile = await mkdtemp(join(tmpdir(), 'zoom-gestures-'));
const chrome = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], {stdio:['ignore','ignore','pipe']});
const closed = once(chrome, 'exit');
let socket;
try {
  let log = '';
  for await (const chunk of chrome.stderr) { log += chunk; if (/DevTools listening on ws:\/\/[^\s]+\s/.test(log)) break; }
  const port = new URL(log.match(/DevTools listening on (\S+)/)[1]).port;
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0;
  const pending = new Map();
  socket.onmessage = ({data}) => { const msg = JSON.parse(data); pending.get(msg.id)?.(msg); pending.delete(msg.id); };
  async function send(method, params = {}) {
    const result = new Promise(resolve => pending.set(++id, resolve));
    socket.send(JSON.stringify({id, method, params}));
    const msg = await result; assert.ok(!msg.error, `${method}: ${JSON.stringify(msg.error)}`); return msg.result;
  }
  async function js(expression) { const result = await send('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true}); assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value; }
  async function wait(expression, what = expression) { for (let i=0;i<150;i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out: ${what}`); }
  const codes = {ArrowRight:39, Escape:27};
  async function key(key) { for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:codes[key]}); }
  async function click(x, y, clickCount = 1) { await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y}); for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount}); }
  async function tap(x, y) { await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]}); await sleep(30); await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); }
  async function doubleTap(x, y) { await tap(x, y); await sleep(60); await tap(x, y); }
  // Touch points move in steps, as fingers do: from[i] to to[i] for each finger.
  async function touches(from, to, steps = 12) {
    const at = (t) => from.map(([x, y], i) => ({x: x + (to[i][0] - x) * t, y: y + (to[i][1] - y) * t, id: i}));
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:at(0)});
    for (let i = 1; i <= steps; i++) { await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:at(i / steps)}); await sleep(16); }
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }
  const pinch = (x, y, from, to) => touches([[x - from / 2, y], [x + from / 2, y]], [[x - to / 2, y], [x + to / 2, y]]);
  async function center(selector) { const r = await js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();return r&&{x:r.x+r.width/2,y:r.y+r.height/2,top:r.top,bottom:r.bottom}})()`); assert.ok(r, `missing ${selector}`); return r; }
  const idle = 'scene.magazine && !scene.magazine.turning && !scene.viewBusy() && !scene.swap';
  const dialog = '.page-zoom-dialog[role=dialog]';
  const picture = `document.querySelector('${dialog} img')`;
  const photoScale = () => js(`parseFloat(${picture}.style.scale || 1)`);
  const rect = () => js(`(r=>({left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}))(${picture}.getBoundingClientRect())`);
  const pageScale = () => js('visualViewport.scale');
  // Where the photo's own point under (x, y) is, as a fraction of its box: the same before and after an anchored zoom.
  const spot = async (x, y) => { const r = await rect(); return [(x - r.left) / r.width, (y - r.top) / r.height]; };
  const near = (a, b, what) => assert.ok(Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01, `${what}: ${a} vs ${b}`);
  // The photo never leaves the screen: an edge larger than it covers it, a smaller one stays centred.
  async function inView(what) {
    const [r, w, h] = [await rect(), await js('innerWidth'), await js('innerHeight')];
    for (const [lo, hi, size, edge] of [[r.left, r.right, r.width, w], [r.top, r.bottom, r.height, h]]) {
      if (size >= edge) assert.ok(lo <= 0.5 && hi >= edge - 0.5, `${what}: covers the screen ${JSON.stringify(r)}`);
      else assert.ok(Math.abs((lo + hi) / 2 - edge / 2) < 0.5, `${what}: centred ${JSON.stringify(r)}`);
    }
  }
  async function open(phone) {
    await send('Page.navigate',{url});
    await wait(`window.scene?.ready && scene.magazine?.pageCount > 0 && ${idle} && document.querySelector('.collection-arrow.is-next.is-shown')`, 'photobook open on its cover');
    await sleep(600);
    await key('ArrowRight');
    const side = phone ? 'center' : 'right';
    await wait(`scene.magazine.visiblePages[0] === 1 && ${idle} && !!document.querySelector('.app-shell > .page-zoom.is-${side}.is-shown')`, 'inside page');
    await sleep(900);
    const button = await center(`.app-shell > .page-zoom.is-${side}`);
    if (phone) await tap(button.x, button.y); else await click(button.x, button.y);
    await wait(`${picture}?.complete && ${picture}.naturalWidth > 0`, 'dialog image loaded');
    await sleep(600);
  }

  // A phone: touch, and a mobile viewport the browser's own pinch zoom can scale.
  await send('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:2, mobile:true});
  await send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:5});
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await open(true);
  const meta = await js(`document.querySelector('meta[name=viewport]').content`);
  let img = await center(`${dialog} img`);
  // Pinch on the photo: it zooms, the page doesn't, and the end of the pinch closes nothing.
  await pinch(img.x, img.y, 60, 200);
  await sleep(500);
  assert.equal(await pageScale(), 1, 'a pinch in the dialog leaves the page unzoomed');
  const pinched = await photoScale();
  assert.ok(pinched > 2.5 && pinched <= 4, `the photo zoomed instead (${pinched})`);
  assert.ok(await js(`!!document.querySelector('${dialog}')`), 'the pinch kept the dialog open');
  await inView('after the pinch');
  // One finger pans while zoomed, never past the photo's edges.
  const before = await rect();
  await touches([[195, 400]], [[255, 440]]);
  const after = await rect();
  assert.ok(Math.abs(after.left - before.left - 60) < 1 && Math.abs(after.top - before.top - 40) < 1, `a drag pans the photo (${before.left},${before.top} to ${after.left},${after.top})`);
  await touches([[100, 200]], [[380, 830]]);
  await inView('dragged far down and right');
  await touches([[380, 830]], [[10, 10]]);
  await inView('dragged far up and left');
  assert.equal(await pageScale(), 1, 'panning leaves the page unzoomed');
  assert.ok(await js(`!!document.querySelector('${dialog}')`), 'the pan kept the dialog open');
  // A double tap zooms back out; another zooms in 2.5x about where it lands.
  await doubleTap(195, 422);
  await sleep(500);
  assert.equal(await photoScale(), 1, 'a double tap zooms back out');
  await inView('back at 1x');
  img = await center(`${dialog} img`);
  const [tx, ty] = [img.x - 60, img.y - 20];
  const was = await spot(tx, ty);
  await doubleTap(tx, ty);
  await sleep(500);
  assert.equal(await photoScale(), 2.5, 'a double tap zooms in');
  near(await spot(tx, ty), was, 'the double tap zooms about its point');
  assert.equal(await pageScale(), 1, 'the double tap leaves the page unzoomed');
  await doubleTap(tx, ty);
  await sleep(500);
  // A pinch whose fingers start on the veil zooms the photo too, and its end doesn't close the dialog.
  const top = (await rect()).top;
  assert.ok(await js(`document.elementFromPoint(195, ${top / 2}) === document.querySelector('${dialog}')`), 'the pinch starts on the veil');
  await pinch(195, top / 2, 40, 160);
  await sleep(600);
  assert.ok(await js(`!!document.querySelector('${dialog}')`), 'a pinch from the veil keeps the dialog open');
  assert.ok(await photoScale() > 1, 'and zooms the photo');
  assert.equal(await pageScale(), 1, 'not the page');
  // Back to 1x, then a tap on the veil closes it, the page at scale 1.
  await doubleTap(195, 422);
  await sleep(500);
  assert.equal(await photoScale(), 1);
  const veilY = (await rect()).top / 2;
  await tap(195, veilY);
  await wait(`!document.querySelector('${dialog}')`, 'a tap on the veil closes it');
  assert.equal(await pageScale(), 1, 'closed with the page at scale 1');
  console.log('390 px: pinch, pan, bounds, double tap and the veil tap passed; the page stayed at scale 1.');
  // The safety net: let the browser zoom the page from the dialog (as before the fix), then close.
  const button = await center('.app-shell > .page-zoom.is-center');
  await tap(button.x, button.y);
  await wait(`${picture}?.complete && ${picture}.naturalWidth > 0`);
  await sleep(600);
  await js(`document.querySelector('${dialog}').style.touchAction = ${picture}.style.touchAction = 'auto'`);
  img = await center(`${dialog} img`);
  await pinch(img.x, img.y, 60, 200);
  await sleep(500);
  const forced = await pageScale();
  assert.ok(forced > 1.5, `the page zoomed with touch-action back on (${forced})`);
  await key('Escape');
  await wait(`!document.querySelector('${dialog}')`, 'closed by Escape');
  await wait('visualViewport.scale === 1', 'closing put the page back to scale 1');
  assert.equal(await js(`document.querySelector('meta[name=viewport]').content`), meta, 'the viewport meta is restored, so the page stays zoomable');
  console.log(`390 px: the page forced to ${forced.toFixed(2)}x went back to 1x as the dialog closed, its viewport meta restored.`);

  // A desktop: the mouse and the wheel.
  await send('Emulation.setTouchEmulationEnabled', {enabled:false});
  await send('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
  for (const reduced of [false, true]) {
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:reduced ? 'reduce' : 'no-preference'}]});
    await open(false);
    img = await center(`${dialog} img`);
    // Off centre only vertically: across, the zoomed photo can still be narrower than the screen, so centred.
    const [wx, wy] = [img.x, img.y - 150];
    let mark = await spot(wx, wy);
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:wx,y:wy,deltaX:0,deltaY:-300});
    await sleep(100);
    const wheeled = await photoScale();
    assert.ok(wheeled > 1.5, `the wheel zooms the photo (${wheeled})`);
    near(await spot(wx, wy), mark, 'the wheel zooms about the pointer');
    // ctrl and the wheel, as a trackpad's pinch sends it: zooms the photo, the browser's zoom prevented.
    await js(`window.zoomWheelPrevented = null; addEventListener('wheel', e => { window.zoomWheelPrevented = e.defaultPrevented; }, {once:true})`);
    mark = await spot(wx, wy);
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:wx,y:wy,deltaX:0,deltaY:-20,modifiers:2});
    await sleep(100);
    assert.ok(await photoScale() > wheeled, 'ctrl and the wheel zoom the photo further');
    assert.equal(await js('window.zoomWheelPrevented'), true, "ctrl and the wheel don't reach the browser's zoom");
    near(await spot(wx, wy), mark, 'the pinch zooms about the pointer');
    // A drag pans, within the bounds, and keeps the dialog open.
    const from = await rect();
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x:720,y:450,button:'left',clickCount:1});
    for (let i = 1; i <= 5; i++) await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:720 - 10 * i,y:450 + 8 * i,button:'left',buttons:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:670,y:490,button:'left',clickCount:1});
    const to = await rect();
    assert.ok(Math.abs(to.left - from.left + 50) < 1 && Math.abs(to.top - from.top - 40) < 1, `a drag pans (${from.left},${from.top} to ${to.left},${to.top})`);
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x:720,y:450,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1430,y:890,button:'left',buttons:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:1430,y:890,button:'left',clickCount:1});
    await inView('dragged far with the mouse');
    assert.ok(await js(`!!document.querySelector('${dialog}')`), 'the drag kept the dialog open');
    // A double click zooms out, another in about the pointer; animated, but not with reduced motion.
    await click(720, 450); await click(720, 450, 2);
    assert.equal(await photoScale(), 1, 'a double click zooms back out');
    assert.equal(await js(`${picture}.getAnimations().length > 0`), !reduced, reduced ? 'reduced motion: no animated zoom' : 'the double click animates');
    await sleep(500);
    mark = await spot(wx, wy);
    await click(wx, wy); await click(wx, wy, 2);
    await sleep(500);
    assert.equal(await photoScale(), 2.5, 'a double click zooms in');
    near(await spot(wx, wy), mark, 'the double click zooms about the pointer');
    await key('Escape');
    await wait(`!document.querySelector('${dialog}')`, 'Escape closes it zoomed');
    console.log(`1440 px${reduced ? ', reduced motion' : ''}: wheel, ctrl and the wheel, drag, bounds and double click passed.`);
  }
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
