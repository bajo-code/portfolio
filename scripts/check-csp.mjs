// After `bun run build`, with the preview running (`bun run preview`, port 4173): the built page carries
// its Content-Security-Policy meta, the bundle has no diagnostics log POST (dev server only), and a
// session over home, the Índice, a collection with the page zoom, a blob: image (a scan's zoomed page
// is one), the letter with its enlarged image, and /about with the fluid stirred raises no CSP
// violation, in the page or its workers. The letter is still «soon», so collection.json is served here
// without that flag. The build has no window.scene, so it waits on the page's controls.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const base = process.env.TEST_URL || 'http://127.0.0.1:4173';
const dist = new URL('../dist/', import.meta.url);
const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/;
assert.match(await readFile(new URL('index.html', dist), 'utf8'), meta, 'dist/index.html has the CSP meta');
const served = (await (await fetch(`${base}/collections`)).text()).match(meta);
assert.ok(served, `${base} serves the CSP meta (a stale preview?)`);
assert.doesNotMatch(served[1], /frame-ancestors/, 'no frame-ancestors in a meta (ignored there)');
for (const file of (await readdir(new URL('assets/', dist))).filter((name) => name.endsWith('.js'))) {
  const code = await readFile(new URL(`assets/${file}`, dist), 'utf8');
  assert.ok(!code.includes('__diag') && !code.includes('keepalive'), `${file}: the diagnostics' log POST is in the production bundle`);
}
console.log('Built page: CSP meta served, no diagnostics in the bundle.');

const profile = await mkdtemp(join(tmpdir(), 'csp-'));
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
  const violations = [];
  const send = async (method, params = {}) => {
    const result = new Promise(resolve => pending.set(++id, resolve));
    socket.send(JSON.stringify({id, method, params}));
    const msg = await result; assert.ok(!msg.error, JSON.stringify(msg.error)); return msg.result;
  };
  socket.onmessage = async ({data}) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Fetch.requestPaused') {
      const catalog = await (await fetch(msg.params.request.url)).json();
      for (const item of catalog.collections) if (item.kind === 'letter') delete item.soon;
      send('Fetch.fulfillRequest', {requestId: msg.params.requestId, responseCode: 200, responseHeaders: [{name: 'Content-Type', value: 'application/json'}], body: Buffer.from(JSON.stringify(catalog)).toString('base64')});
      return;
    }
    // The console's CSP errors cover workers too (their violations don't reach the document).
    if (msg.method === 'Log.entryAdded' && /Content Security Policy|Content-Security-Policy/i.test(msg.params.entry.text)) violations.push(msg.params.entry.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error' && /Content Security Policy/i.test(JSON.stringify(msg.params.args))) violations.push(JSON.stringify(msg.params.args));
    pending.get(msg.id)?.(msg); pending.delete(msg.id);
  };
  const js = async (expression) => { const r = await send('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true}); assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails)); return r.result.value; };
  const wait = async (expression, what = expression) => { for (let i = 0; i < 200; i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out: ${what}`); };
  const codes = {Escape:27, ArrowRight:39};
  const key = async (key) => { for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent', {type, key, code:key, windowsVirtualKeyCode:codes[key]}); };
  const click = async (x, y) => { await send('Input.dispatchMouseEvent', {type:'mouseMoved', x, y}); for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent', {type, x, y, button:'left', clickCount:1}); };
  const center = (selector) => js(`(r=>({x:r.x+r.width/2,y:r.y+r.height/2}))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`);
  const seen = async (step) => {
    await sleep(500);
    const page = await js('window.cspViolations ?? ["the violation listener is missing"]');
    violations.push(...page);
    assert.deepEqual(violations, [], `${step}: CSP violations`);
    console.log(`${step}: no CSP violations.`);
  };

  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {source: `window.cspViolations = []; document.addEventListener('securitypolicyviolation', e => cspViolations.push(e.violatedDirective + ' ' + e.blockedURI + ' ' + e.sourceFile + ':' + e.lineNumber));`});
  await send('Log.enable');
  await send('Runtime.enable');
  await send('Fetch.enable', {patterns: [{urlPattern: '*collection.json*'}]});
  await send('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});

  // Home and the Índice.
  await send('Page.navigate', {url: `${base}/collections`});
  await wait(`!!document.querySelector('.stage:not(.is-hidden)')`, 'home');
  await sleep(3000);
  const index = await center('.nav-link[title="Índice"]');
  await click(index.x, index.y);
  await wait(`!!document.querySelector('.nav-dd a')?.offsetParent`, 'the Índice open');
  await seen('Home and Índice');

  // A collection and its page zoom.
  await send('Page.navigate', {url: `${base}/collections/entre-tupes-creepers-y-rockabilly`});
  await wait(`!!document.querySelector('.collection-arrow.is-next.is-shown')`, 'the photobook');
  await sleep(1500);
  await key('ArrowRight');
  await wait(`!!document.querySelector('.app-shell > .page-zoom.is-right.is-shown')`, 'an inside spread');
  await sleep(1500);
  const button = await center('.app-shell > .page-zoom.is-right');
  await click(button.x, button.y);
  await wait(`document.querySelector('dialog.page-zoom-dialog img')?.naturalWidth > 0`, 'the zoom');
  await sleep(500);
  await key('Escape');
  await wait(`!document.querySelector('dialog.page-zoom-dialog')`, 'the zoom closed');
  // A scan's zoomed page is a canvas shown through a blob: URL (no scanned photobook is out now).
  assert.equal(await js(`new Promise(done => { const c = document.createElement('canvas'); c.width = c.height = 8; c.toBlob(b => { const i = new Image(); i.onload = () => done('loaded'); i.onerror = () => done('blocked'); i.src = URL.createObjectURL(b); }); })`), 'loaded', 'a blob: image loads');
  await seen('Collection, page zoom and a blob: image');

  // The letter and its enlarged image.
  await send('Page.navigate', {url: `${base}/amo`});
  await wait(`!!document.querySelector('.letter.is-shown:not([inert]) .letter-image')`, 'the letter');
  await sleep(1500);
  const image = await center('.letter-image');
  await click(image.x, image.y);
  await wait(`document.querySelector('dialog.letter-lightbox').open && document.querySelector('dialog.letter-lightbox img').naturalWidth > 0`, 'the enlarged image');
  await sleep(400);
  await key('Escape');
  await wait(`!document.querySelector('dialog.letter-lightbox').open`, 'the image closed');
  await seen('Letter');

  // /about: the fluid, stirred over the photo.
  await send('Page.navigate', {url: `${base}/about`});
  await wait(`document.querySelector('.about.is-shown .about-name')`, 'about');
  await js(`document.querySelector('.about-hero img').scrollIntoView({block: 'center'})`);
  await wait(`document.querySelector('.about-hero img').complete`, 'the hero photo');
  await sleep(800);
  const hero = await center('.about-hero img');
  for (let i = 0; i <= 12; i++) { await send('Input.dispatchMouseEvent', {type:'mouseMoved', x: hero.x - 150 + 25 * i, y: hero.y}); await sleep(20); }
  await wait(`document.querySelector('.about-hero').classList.contains('is-fluid')`, 'the fluid stirred');
  await seen('About and fluid');
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
