// With the dev server running: the artist list, opened by hovering its bar, stays open while the
// pointer travels to a name and leaves it; a pick, a press outside (which turns no page), the bar
// and Escape close it. At 390 px (touch) a tap opens it and the veil or a pick close it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const url = (process.env.TEST_URL || 'http://127.0.0.1:5173') + '/collections/entre-tupes-creepers-y-rockabilly';
const profile = await mkdtemp(join(tmpdir(), 'artist-filter-'));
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
  // tab() is the real bar: the cursor bubble clones the one hovered, class and all.
  async function js(expression) { const result = await send('Runtime.evaluate', {expression:`(()=>{const tab=()=>document.getElementById('artists').previousElementSibling;return (${expression})})()`, returnByValue:true, awaitPromise:true}); assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value; }
  async function wait(expression, what = expression) { for (let i=0;i<150;i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out: ${what}`); }
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', {type, x, y, ...extra});
  // A real pointer path: the move in small steps, so enter and leave fire as a hand would make them.
  let at = {x: 5, y: 5};
  async function moveTo(x, y, steps = 12, extra = {}) { for (let i = 1; i <= steps; i++) await mouse('mouseMoved', at.x + (x - at.x) * i / steps, at.y + (y - at.y) * i / steps, extra); at = {x, y}; }
  async function click(x, y) { await moveTo(x, y); for (const type of ['mousePressed','mouseReleased']) await mouse(type, x, y, {button:'left', clickCount:1}); }
  async function tap(x, y) { for (const type of ['touchStart','touchEnd']) await send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y}]}); }
  async function rect(selector) { const r = await js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();return r&&{x:r.x+r.width/2,y:r.y+r.height/2,left:r.left,right:r.right,top:r.top,bottom:r.bottom}})()`); assert.ok(r, `missing ${selector}`); return r; }
  const open = () => js(`tab().getAttribute('aria-expanded') === 'true' && document.querySelector('.artists').classList.contains('is-shown')`);
  const now = () => js(`tab().querySelector('.artists-tab-now').textContent`);
  const page = () => js('scene.magazine.visiblePages.join(",")');
  const idle = 'scene.magazine && !scene.magazine.turning && !scene.viewBusy() && !scene.swap';
  const ready = `window.scene?.ready && scene.magazine?.pageCount > 0 && ${idle} && document.querySelector('.collection-arrow.is-next.is-shown') && document.querySelector('.artists-tab.is-shown')`;
  async function stays(what) { await sleep(350); assert.ok(await open(), `the list closed ${what}`); }
  // A name (not Todos, not the one picked) whose row is under its own centre in the list's view.
  const name = async () => { await sleep(300); return js(`(()=>{for(const b of document.querySelectorAll('#artists .artists-item')){if(b.textContent==='Todos'||b.classList.contains('is-on'))continue;const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(document.elementFromPoint(x,y)===b)return {x,y,text:b.textContent}}})()`); };

  // Desktop, a mouse.
  await send('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
  await send('Page.navigate', {url});
  await wait(ready, 'photobook open with the artist bar');
  await sleep(800);
  const bar = await rect('.artists-tab');
  await moveTo(bar.x, bar.y);
  await wait(`document.querySelector('.artists').classList.contains('is-shown')`, 'hovering the bar opens the list');
  await sleep(800);
  const list = await rect('.artists');
  const track = await rect('.artists-scrollbar');
  // Up across the bar's top edge into the list, over its scroll bar, then out of it: it stays.
  await moveTo(bar.x, bar.top - 4); await stays('crossing from the bar into the list');
  await moveTo(track.x, track.y); await stays('over the scroll bar');
  await moveTo(list.right + 30, track.y); await stays('leaving the list sideways');
  await moveTo(list.x, list.top - 40); await stays('leaving the list above');
  await moveTo(5, 5); await stays('the pointer far away');
  // The scroll bar drag still scrolls the list, and a drag off it keeps it open.
  const thumb = await rect('.artists-scrollbar-thumb');
  assert.ok(await js(`(l=>l.scrollHeight>l.clientHeight)(document.querySelector('.artists-list'))`) && thumb.bottom > thumb.top, 'the list overflows with a thumb');
  const scrolled = await js(`document.querySelector('.artists-list').scrollTop`);
  await moveTo(thumb.x, thumb.y);
  await mouse('mousePressed', thumb.x, thumb.y, {button:'left', clickCount:1});
  await moveTo(thumb.x + 60, thumb.y + 80, 8, {button:'left', buttons:1});
  await mouse('mouseReleased', at.x, at.y, {button:'left', clickCount:1});
  assert.ok(await js(`document.querySelector('.artists-list').scrollTop`) > scrolled, 'the scroll bar drag scrolls the list');
  await stays('after a scroll bar drag');
  // A name: picks it and closes.
  const pick = await name();
  await click(pick.x, pick.y);
  await wait(`tab().getAttribute('aria-expanded') === 'false'`, 'a pick closes the list');
  await wait(`tab().querySelector('.artists-tab-now').textContent === ${JSON.stringify(pick.text)} && ${idle}`, 'the name picked');
  await sleep(600);
  // Hover opens it again; a press outside closes it and turns no page.
  await moveTo(bar.x, bar.y);
  await wait(`document.querySelector('.artists').classList.contains('is-shown')`, 'hover opens it again');
  await sleep(600);
  const before = await page();
  await click(1440 * 0.7, list.top - 120);
  await wait(`!document.querySelector('.artists').classList.contains('is-shown')`, 'a press outside closes it');
  await sleep(900);
  assert.equal(await page(), before, 'the press outside turned no page');
  // The bar toggles: from a hover it opens for good (focus on the one picked), again it closes.
  await click(bar.x, bar.y);
  await wait(`document.querySelector('#artists .artists-item.is-on') === document.activeElement`, 'the bar opens it with focus on the one picked');
  assert.ok(await open(), 'open after a press on the bar');
  await click(bar.x, bar.y);
  await wait(`tab().getAttribute('aria-expanded') === 'false'`, 'the bar closes it');
  await click(bar.x, bar.y);
  await wait(`document.querySelector('#artists .artists-item.is-on') === document.activeElement`, 'the bar opens it again');
  // Escape closes it and hands focus back to the bar.
  await moveTo(5, 5);
  await send('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent', {type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
  await wait(`tab().getAttribute('aria-expanded') === 'false' && document.activeElement === tab()`, 'Escape closes it, focus on the bar');
  assert.ok(await js('scene.reading !== null && scene.reading !== undefined'), 'Escape closed only the list, not the photobook');
  console.log('1440 px: hover opens, travel and leave keep it, scroll bar drag, pick, outside press, bar toggle and Escape passed.');

  // Phone, touch: a tap opens it, a tap on the veil closes it without turning a page, a pick closes it.
  await send('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:1, mobile:true});
  await send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:1});
  await send('Page.navigate', {url});
  await wait(ready, 'phone: photobook open with the artist bar');
  await sleep(800);
  const phoneBar = await rect('.artists-tab');
  await tap(phoneBar.x, phoneBar.y);
  await wait(`document.querySelector('.artists').classList.contains('is-shown')`, 'phone: a tap opens it');
  await sleep(800);
  const phoneBefore = await page();
  const phoneList = await rect('.artists');
  await tap(195, Math.max(40, phoneList.top - 60));
  await wait(`!document.querySelector('.artists').classList.contains('is-shown')`, 'phone: a tap outside closes it');
  await sleep(900);
  assert.equal(await page(), phoneBefore, 'phone: the tap outside turned no page');
  await tap(phoneBar.x, phoneBar.y);
  await wait(`document.querySelector('.artists').classList.contains('is-shown')`, 'phone: a tap opens it again');
  await sleep(800);
  const phonePick = await name();
  await tap(phonePick.x, phonePick.y);
  await wait(`tab().getAttribute('aria-expanded') === 'false' && tab().querySelector('.artists-tab-now').textContent === ${JSON.stringify(phonePick.text)}`, 'phone: a pick closes it');
  assert.notEqual(await now(), 'Todos');
  console.log('390 px (touch): tap opens, veil closes without turning, pick closes passed.');
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
