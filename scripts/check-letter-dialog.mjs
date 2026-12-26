// With the dev server running: the letter's enlarged image is a native modal <dialog> at 1440 px. The
// letter is still «soon» (it can't be opened), so collection.json is served here without that flag.
// A click on an image opens it with focus on its close button; Tab stays in it; Escape closes the
// image, not the letter, focus back on the image's button; the close button does the same.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const url = (process.env.TEST_URL || 'http://127.0.0.1:5173') + '/amo';
const profile = await mkdtemp(join(tmpdir(), 'letter-dialog-'));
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
  const send = async (method, params = {}) => {
    const result = new Promise(resolve => pending.set(++id, resolve));
    socket.send(JSON.stringify({id, method, params}));
    const msg = await result; assert.ok(!msg.error, JSON.stringify(msg.error)); return msg.result;
  };
  socket.onmessage = async ({data}) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Fetch.requestPaused') {
      // collection.json with the letter out: no `soon` on it.
      const catalog = await (await fetch(msg.params.request.url)).json();
      for (const item of catalog.collections) if (item.kind === 'letter') delete item.soon;
      send('Fetch.fulfillRequest', {requestId: msg.params.requestId, responseCode: 200, responseHeaders: [{name: 'Content-Type', value: 'application/json'}], body: Buffer.from(JSON.stringify(catalog)).toString('base64')});
      return;
    }
    pending.get(msg.id)?.(msg); pending.delete(msg.id);
  };
  const js = async (expression) => { const r = await send('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true}); assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails)); return r.result.value; };
  const wait = async (expression, what = expression) => { for (let i = 0; i < 200; i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out: ${what}`); };
  const codes = {Escape:27, Tab:9};
  const key = async (key) => { for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent', {type, key, code:key, windowsVirtualKeyCode:codes[key]}); };
  const click = async (x, y) => { await send('Input.dispatchMouseEvent', {type:'mouseMoved', x, y}); for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent', {type, x, y, button:'left', clickCount:1}); };
  const center = (selector) => js(`(r=>({x:r.x+r.width/2,y:r.y+r.height/2}))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`);
  const dialog = 'dialog.letter-lightbox';

  await send('Fetch.enable', {patterns: [{urlPattern: '*collection.json*'}]});
  await send('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
  await send('Page.navigate', {url});
  await wait(`!!document.querySelector('.letter.is-shown:not([inert]) .letter-image') && !scene.viewBusy()`, 'the letter open');
  await sleep(800);
  assert.ok(await js(`!document.querySelector('${dialog}').open`), 'closed at first');
  // After the page's own window listener, so it sees whether anything prevented Tab.
  await js(`addEventListener('keydown', e => { if (e.key === 'Tab') letterTabs.push(e.defaultPrevented); })`);
  for (const how of ['Escape', 'close button']) {
    const image = await center('.letter-image');
    await click(image.x, image.y);
    await wait(`document.querySelector('${dialog}').open`, `${how}: opened`);
    assert.ok(await js(`document.querySelector('${dialog}').matches(':modal') && !!document.querySelector('${dialog}').getAttribute('aria-label')`), `${how}: a labelled native modal dialog`);
    assert.ok(await js(`document.activeElement === document.querySelector('.letter-lightbox-close')`), `${how}: focus on the close button`);
    assert.equal(await js(`document.querySelector('${dialog} img').getAttribute('src')`), await js(`document.querySelector('.letter-image img').getAttribute('src')`), `${how}: that image`);
    await js('window.letterTabs = []');
    // Past its last control Tab goes to the browser's own UI (the body, headless), then back into it.
    const stops = [];
    for (let i = 0; i < 3; i++) {
      await key('Tab');
      stops.push(await js(`document.querySelector('${dialog}').contains(document.activeElement) ? 'dialog' : document.activeElement === document.body ? 'browser' : document.activeElement?.outerHTML.slice(0,120)`));
    }
    assert.ok(stops.every((stop) => stop === 'dialog' || stop === 'browser') && stops.includes('dialog'), `${how}: Tab cycles in the dialog: ${stops}`);
    assert.deepEqual(await js('letterTabs'), [false, false, false], `${how}: Tab is not blocked`);
    await sleep(400);
    if (how === 'Escape') await key('Escape');
    else { const close = await center('.letter-lightbox-close'); await click(close.x, close.y); }
    await wait(`!document.querySelector('${dialog}').open`, `${how}: closed`);
    assert.ok(await js(`document.activeElement === document.querySelector('.letter-image')`), `${how}: focus back on the image, not ${await js('document.activeElement?.outerHTML.slice(0,120)')}`);
    await sleep(600);
    assert.ok(await js(`location.pathname === '/amo' && !!document.querySelector('.letter.is-shown')`), `${how}: the letter stays open`);
    console.log(`${how}: modal dialog, focus, Tab and exit passed.`);
  }
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
