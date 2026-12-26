// With the dev server running, sample the loading screen's Nikon F3 dial every frame from the first
// paint: it turns on through 25, 50 and 75 without stopping, over ~3 s at least, shows 100 before the fade, the progress bar's value tracks the
// load, reduced motion steps by 5 without stops, the SVG is never rebuilt, and the logo is the animated RB67 one.
// SHOTS=<dir> also saves the screen frozen at 25 and 60 at 1440 × 900 and 390 × 844.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const url = process.env.TEST_URL || 'http://127.0.0.1:5173/collections';
// Runs before the page's scripts: records [time, dial value, aria-valuenow, faded] each frame until the
// fade, counts any node added to or removed from the dial, and (with __freezeAt) stops every other
// frame callback once the dial reaches that value, which freezes the page there.
const sampler = (freezeAt) => `(() => {
  const raf = window.requestAnimationFrame.bind(window), held = [];
  window.__samples = []; window.__rebuilt = 0; window.__frozen = false;
  if (${freezeAt} >= 0) window.requestAnimationFrame = cb => raf(t => window.__frozen ? held.push(cb) : cb(t));
  let watched = false;
  (function sample() {
    const pre = document.querySelector('.preloader'), g = document.querySelector('.preloader-dial g[clip-path] > g');
    if (g) {
      if (!watched) { watched = true; new MutationObserver(list => { window.__rebuilt += list.length; }).observe(g.ownerSVGElement, { subtree: true, childList: true, characterData: true }); }
      const v = -(+/rotate\\(([-\\d.]+)/.exec(g.getAttribute('transform') || 'rotate(0')[1]) / 3.2;
      window.__samples.push([performance.now(), v, +pre.querySelector('[role=progressbar]').getAttribute('aria-valuenow'), pre.classList.contains('is-done')]);
      if (${freezeAt} >= 0 && v >= ${freezeAt}) { window.__frozen = true; return; }
    }
    if (!pre?.classList.contains('is-done')) raf(sample);
  })();
})()`;

const profile = await mkdtemp(join(tmpdir(), 'loader-'));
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
  async function js(expression) { const result = await send('Runtime.evaluate', {expression, returnByValue:true}); assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value; }
  async function wait(expression, what) { for (let i=0;i<300;i++) { if (await js(expression)) return; await sleep(100); } assert.fail(`timed out waiting for ${what}`); }
  let script;
  async function load(reduced, freezeAt = -1) {
    if (script) await send('Page.removeScriptToEvaluateOnNewDocument', {identifier: script});
    script = (await send('Page.addScriptToEvaluateOnNewDocument', {source: sampler(freezeAt)})).identifier;
    await send('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference'}]});
    await send('Page.navigate', {url});
  }
  // The longest stretch (ms) the dial stays within a click's swing of a figure.
  const dwell = (samples, at) => { let best = 0, from = -1; for (const [t, v] of samples) { if (Math.abs(v - at) < 0.9) { if (from < 0) from = t; best = Math.max(best, t - from); } else from = -1; } return best; };
  await send('Page.enable');

  for (const reduced of [false, true]) {
    await load(reduced);
    await wait(`document.querySelector('.preloader.is-done') && window.scene?.ready`, 'the fade');
    const samples = await js('__samples'), done = samples.findIndex(s => s[3]);
    assert.ok(samples.length > 20 && done > 0, `too few frames sampled (${samples.length})`);
    const before = samples.slice(0, done);
    assert.equal(before.at(-1)[1], 100, 'the dial shows 100 before the fade starts');
    assert.equal(before.at(-1)[2], 100, 'the progress bar reads 100 before the fade');
    assert.ok(before.every((s, i) => i === 0 || s[2] >= before[i - 1][2]), 'aria-valuenow never goes back');
    assert.equal(await js('__rebuilt'), 0, 'the dial\'s SVG is never rebuilt');
    assert.equal(await js(`document.querySelectorAll('.preloader-dial text').length`), 22, 'S and 0–100 every 5');
    assert.deepEqual(await js(`[...document.querySelectorAll('.preloader-dial text')].filter(t => t.getAttribute('fill') === '#ef4a33').map(t => t.textContent)`), ['S', '25', '50', '75', '100']);
    assert.equal(await js(`document.querySelector('.preloader [role=progressbar]').getAttribute('aria-label')`), 'Cargando colecciones');
    const logo = await js(`document.querySelector('.preloader-mark').getAttribute('src')`);
    if (!reduced) {
      const firstFull = before.findIndex(s => s[1] === 100);
      assert.ok(before.at(-1)[0] - before[firstFull][0] >= 450, 'the dial holds at 100 before the fade');
      assert.ok(before.every(s => s[2] >= Math.floor(s[1] - 1)), 'aria-valuenow (the real load) is never behind the dial');
      for (const gate of [25, 50, 75]) assert.ok(dwell(before, gate) < 250, `the dial turns on through ${gate} without stopping (held ${Math.round(dwell(before, gate))} ms)`);
      const sweep = before[firstFull][0] - before[0][0];
      assert.ok(sweep >= 2700, `the turn 0→100 takes at least ~3 s (took ${Math.round(sweep)} ms)`);
      assert.ok(before.some(s => s[1] % 5 !== 0 && s[1] > 0), 'the disc turns smoothly between figures');
      assert.ok(logo.endsWith('/logo-loader.svg'), 'the loading logo is the animated RB67 logo (its own SMIL wiggle and reflection)');
    } else {
      assert.ok(before.every(s => s[1] % 5 === 0), 'reduced motion: the dial only steps by 5');
      // The sample can come between the load's update and the dial's frame, so it may show the
      // previous sample's value; aria-valuenow is rounded, so the step below counts too.
      const step = aria => Math.floor(aria / 5) * 5, near = (v, aria) => v === step(aria) || v === step(aria) - 5;
      assert.ok(before.every((s, i) => near(s[1], s[2]) || i > 0 && near(s[1], before[i - 1][2])), 'reduced motion: the dial follows the load with no stops');
      assert.ok(logo.endsWith('/logo-loader.svg'), 'reduced motion: the same logo, which shows its still frame itself');
    }
    console.log(`${reduced ? 'Reduced motion' : 'Motion'}: ${before.length} frames to the fade, passed.`);
  }

  if (process.env.SHOTS) {
    for (const [w, h, mobile] of [[1440, 900, false], [390, 844, true]]) {
      await send('Emulation.setDeviceMetricsOverride', {width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile});
      for (const at of [25, 60]) {
        await load(false, at);
        await wait('__frozen', `the dial at ${at}`);
        // Set the figure exactly, as one would in the devtools.
        await js(`document.querySelector('.preloader-dial g[clip-path] > g').setAttribute('transform', 'rotate(${-at * 3.2} 0 182)')`);
        await sleep(300);
        const {data} = await send('Page.captureScreenshot', {format: 'png'});
        await writeFile(join(process.env.SHOTS, `loader-${w}-${at}.png`), Buffer.from(data, 'base64'));
      }
    }
    console.log(`Screenshots saved in ${process.env.SHOTS}.`);
  }
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
