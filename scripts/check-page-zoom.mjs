// With the dev server running: the per-page zoom (viewfinder buttons, dialog, exit) at 1440 and 390 px,
// and that the photobook still turns by keys, arrows, a click on a page and the artists list afterwards.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const url = (process.env.TEST_URL || 'http://127.0.0.1:5173') + '/collections/entre-tupes-creepers-y-rockabilly';
const profile = await mkdtemp(join(tmpdir(), 'page-zoom-'));
const chrome = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1440,900', 'about:blank'], {stdio:['ignore','ignore','pipe']});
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
    const msg = await result; assert.ok(!msg.error, JSON.stringify(msg.error)); return msg.result;
  }
  async function js(expression) { const result = await send('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true}); assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value; }
  async function wait(expression, what = expression) { for (let i=0;i<150;i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out: ${what}`); }
  const codes = {ArrowRight:39, ArrowLeft:37, End:35, Home:36, Escape:27, Tab:9};
  async function key(key) { for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:codes[key]}); }
  async function click(x, y) { await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y}); for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1}); }
  async function center(selector) { const r = await js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();return r&&{x:r.x+r.width/2,y:r.y+r.height/2,top:r.top,bottom:r.bottom}})()`); assert.ok(r, `missing ${selector}`); return r; }
  const page = () => js('scene.magazine.visiblePages.join(",")');
  const idle = 'scene.magazine && !scene.magazine.turning && !scene.viewBusy() && !scene.swap';
  const shown = (selector) => `(e=>!!e && !e.inert && getComputedStyle(e).visibility==='visible')(document.querySelector(${JSON.stringify(selector)}))`;
  const dialog = 'dialog.page-zoom-dialog';

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const phone = width <= 650;
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:false});
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
    await send('Page.navigate',{url});
    await wait(`window.scene?.ready && scene.magazine?.pageCount > 0 && ${idle} && document.querySelector('.collection-arrow.is-next.is-shown')`, 'photobook open on its cover');
    await sleep(600);
    // Cover: not zoomable, so no viewfinder on either side (or the phone's centred one).
    assert.ok(!(await js(shown('.app-shell > .page-zoom.is-left'))) && !(await js(shown('.app-shell > .page-zoom.is-right'))) && !(await js(shown('.app-shell > .page-zoom.is-center'))), 'cover: no zoom button');
    // Back cover: not zoomable either.
    await key('End');
    // End turns every page in turn (234 here, about 17 s), longer than wait()'s 15 s: allow 40 s.
    for (let i = 0; !(await js(`scene.magazine.visiblePages.includes(scene.magazine.pageCount - 1) && ${idle}`)); i++) { if (i > 400) assert.fail('timed out: back cover'); await sleep(100); }
    await sleep(900);
    assert.ok(!(await js(shown('.app-shell > .page-zoom.is-left'))) && !(await js(shown('.app-shell > .page-zoom.is-right'))) && !(await js(shown('.app-shell > .page-zoom.is-center'))), 'back cover: no zoom button');
    await key('Home');
    for (let i = 0; !(await js(`scene.magazine.visiblePages[0] === 0 && ${idle}`)); i++) { if (i > 400) assert.fail('timed out: back to the cover'); await sleep(100); }
    await sleep(600);
    await key('ArrowRight');
    await wait(`scene.magazine.visiblePages[0] === 1 && ${idle}`, 'inner page');
    await sleep(900);
    const side = phone ? 'center' : 'right';
    if (!phone) {
      assert.ok(await js(shown('.app-shell > .page-zoom.is-left')) && await js(shown('.app-shell > .page-zoom.is-right')), 'inner spread: both buttons');
      const [l, r] = [await center('.app-shell > .page-zoom.is-left'), await center('.app-shell > .page-zoom.is-right')];
      assert.ok(l.x < width / 2 && r.x > width / 2, 'each button under its page');
      assert.equal(await js(`document.querySelector('.app-shell > .page-zoom.is-left').getAttribute('aria-label')`), 'Ampliar página izquierda');
      assert.equal(await js(`document.querySelector('.app-shell > .page-zoom.is-right').getAttribute('aria-label')`), 'Ampliar página derecha');
    } else {
      const c = await center('.app-shell > .page-zoom.is-center');
      const bottom = await js(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scene-bottom'))`);
      const bar = await center('.artists-tab');
      assert.ok(Math.abs(c.x - width / 2) < 2 && c.top >= bottom && c.bottom <= bar.top, `phone: centred between the page (${bottom}) and the artist bar (${bar.top}): ${JSON.stringify(c)}`);
      assert.equal(await js(`document.querySelector('.app-shell > .page-zoom.is-center').getAttribute('aria-label')`), 'Ampliar página');
    }
    // Open: the exact page's image, focus inside, nothing reaches the book.
    const before = await page();
    const target = phone ? 1 : 2;
    const expected = await js(`scene.items[scene.reading].photobookSources[${target}]`);
    const button = await center(`.app-shell > .page-zoom.is-${side}`);
    await click(button.x, button.y);
    await wait(`document.querySelector('${dialog} img')?.complete && document.querySelector('${dialog} img').naturalWidth > 0`, 'dialog image loaded');
    assert.equal(await page(), before, 'the zoom button turned no page');
    assert.equal(await js(`document.querySelector('${dialog} img').src`), expected, 'dialog shows that page');
    assert.ok(await js(`(d=>d.matches(':modal') && d.contains(document.activeElement) && !!d.getAttribute('aria-label'))(document.querySelector('${dialog}'))`), 'focus moved into a labelled native modal dialog');
    // The box can be a fractional width (sized from the photo's ratio): compare to within half a pixel.
    const [origin, boxWidth] = await js(`(()=>{const i=document.querySelector('${dialog} img');return [parseFloat(getComputedStyle(i).transformOrigin), parseFloat(getComputedStyle(i).width)]})()`);
    assert.ok(Math.abs(origin - (phone ? boxWidth / 2 : boxWidth)) < 0.5, `scales from its side (${origin} of ${boxWidth})`);
    await sleep(500);
    const style = await js(`(s=>[s.backgroundColor,s.backdropFilter])(getComputedStyle(document.querySelector('${dialog}')))`);
    assert.deepEqual(style, ['rgba(8, 8, 8, 0.86)', 'blur(5px)']);
    for (const k of ['ArrowRight', 'ArrowLeft', 'End', 'Home']) await key(k);
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:width/2,y:height/2,deltaX:0,deltaY:400});
    const img = await center(`${dialog} img`);
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x:img.x,y:img.y,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:img.x-80,y:img.y,button:'left',buttons:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:img.x-80,y:img.y,button:'left',clickCount:1});
    await sleep(800);
    assert.equal(await page(), before, 'keys, wheel and drag did not reach the book');
    assert.ok(await js(`!!document.querySelector('${dialog}')`), 'a drag on the image keeps it open');
    // Tab is the browser's, not blocked by the page: the modal dialog has no control to stop on, so it
    // goes to the browser's own UI (the body, headless) and never to the page behind.
    // After the page's own window listener, so it sees whether anything prevented Tab.
    await js(`window.zoomTabs = []; addEventListener('keydown', e => { if (e.key === 'Tab') zoomTabs.push(e.defaultPrevented); })`);
    for (let i = 0; i < 3; i++) {
      await key('Tab');
      assert.ok(await js(`document.querySelector('${dialog}').contains(document.activeElement) || document.activeElement === document.body`), `Tab ${i + 1} stays out of the page behind, not ${await js('document.activeElement?.outerHTML.slice(0,120)')}`);
    }
    assert.deepEqual(await js('zoomTabs'), [false, false, false], 'Tab is not blocked');
    // Escape: plays its exit, then unmounts, focus back on the button.
    await key('Escape');
    assert.ok(await js(`document.querySelector('${dialog}')?.open`), 'exit animation runs before the dialog closes');
    await wait(`!document.querySelector('${dialog}')`, 'closed by Escape');
    assert.ok(await js(`document.activeElement === document.querySelector('.app-shell > .page-zoom.is-${side}')`), `focus returned to the button, not ${await js('document.activeElement?.outerHTML.slice(0,200)')}`);
    // Backdrop click.
    await click(button.x, button.y);
    await wait(`!!document.querySelector('${dialog} img')?.naturalWidth`);
    await sleep(500);
    // A point on the blurred backdrop, in the wider gap the photo leaves (beside it or above it).
    const [bx, by] = await js(`(()=>{const r=document.querySelector('${dialog} img').getBoundingClientRect();return r.left>=r.top?[r.left/2,innerHeight/2]:[innerWidth/2,r.top/2]})()`);
    assert.ok(await js(`document.elementFromPoint(${bx},${by})===document.querySelector('${dialog}')`), 'the press lands on the backdrop');
    await click(bx, by);
    assert.ok(await js(`document.querySelector('${dialog}')?.open`), 'exit animation runs before the dialog closes');
    await wait(`!document.querySelector('${dialog}')`, 'closed by the backdrop');
    assert.equal(await page(), before, 'closing turned no page');
    // S8: keys, arrows and a click on the page still turn it; the artists list still picks.
    await key('ArrowRight');
    await wait(`scene.magazine.visiblePages.join(",") !== ${JSON.stringify(before)} && ${idle}`, 'ArrowRight turns after zoom');
    const afterKey = await page();
    const prev = await center('.collection-arrow.is-prev');
    await click(prev.x, prev.y);
    await wait(`scene.magazine.visiblePages.join(",") !== ${JSON.stringify(afterKey)} && ${idle}`, 'Prev arrow turns');
    await sleep(400);
    const atArrow = await page();
    const pageX = phone ? width * 0.75 : width / 2 + (button.x - width / 2) * 1.2;
    const pageY = await js(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scene-bottom')) - 80`);
    await click(pageX, pageY);
    await wait(`scene.magazine.visiblePages.join(",") !== ${JSON.stringify(atArrow)} && ${idle}`, 'a click on the page turns it');
    const tab = await center('.artists-tab');
    await click(tab.x, tab.y);
    await wait(shown('.artists.is-shown'));
    await sleep(500);
    await js(`[...document.querySelectorAll('.artists-item')].find(b=>b.textContent!=='Todos').click()`);
    await wait(`document.querySelector('.artists-tab-now').textContent !== 'Todos' && scene.magazine.visiblePages[0] === 1 && ${idle}`, 'artist pick reopens the photobook');
    console.log(`${width} px: zoom buttons, dialog, blocking, Escape and backdrop exits, and S8 turns passed.`);
  }
  // Reduced motion: only the fade, no scale.
  await send('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await send('Page.navigate',{url});
  await wait(`window.scene?.ready && scene.magazine?.pageCount > 0 && ${idle} && document.querySelector('.collection-arrow.is-next.is-shown')`);
  await sleep(400);
  // The cover has no viewfinder: zoom from the first inside spread.
  await key('ArrowRight');
  await wait(`scene.magazine.visiblePages[0] === 1 && ${idle} && !!document.querySelector('.app-shell > .page-zoom.is-right.is-shown')`, 'reduced motion: inside spread');
  await sleep(400);
  const b = await center('.app-shell > .page-zoom.is-right');
  await click(b.x, b.y);
  await wait(`!!document.querySelector('${dialog} img')`);
  assert.ok(await js(`document.querySelector('${dialog} img').getAnimations().length === 0 && document.querySelector('${dialog}').getAnimations().length > 0`), 'reduced motion: fade without scale');
  await key('Escape');
  await wait(`!document.querySelector('${dialog}')`);
  console.log('Reduced motion: fade only passed.');
  // A scan's page is a canvas: shown through a blob: URL, revoked once the dialog closes.
  await js(`(() => { const c = document.createElement('canvas'); c.width = c.height = 64; c.getContext('2d').fillRect(0, 0, 32, 32); const own = scene.photobookPageImage.bind(scene); scene.photobookPageImage = (page) => page === 4 ? c : own(page); })()`);
  await key('ArrowRight');
  await wait(`scene.magazine.visiblePages.includes(4) && ${idle} && !!document.querySelector('.app-shell > .page-zoom.is-right.is-shown')`, 'canvas page');
  await sleep(400);
  await click(b.x, b.y);
  await wait(`document.querySelector('${dialog} img')?.naturalWidth === 64`, 'canvas page zoomed');
  const blob = await js(`document.querySelector('${dialog} img').src`);
  assert.ok(blob.startsWith('blob:'), `a canvas page shows as a blob: URL, not ${blob.slice(0, 30)}`);
  await key('Escape');
  await wait(`!document.querySelector('${dialog}')`);
  assert.equal(await js(`fetch(${JSON.stringify(blob)}).then(() => 'kept', () => 'revoked')`), 'revoked', 'the blob: URL is revoked on close');
  console.log('Canvas page: blob: URL, revoked on close passed.');
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
