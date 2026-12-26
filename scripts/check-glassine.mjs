// With the dev server running: only the photobooks still to come (`soon`) and the letter («AMO») while
// it is to come wear the glassine jacket (makeGlassine, scene.ts), the letter's round its folded sheet
// and its size; with one in front the table still says «Próximamente», with no year row.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const profile = await mkdtemp(join(tmpdir(), 'glassine-'));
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
  async function js(expression) { const result = await send('Runtime.evaluate', { expression, returnByValue: true }); assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value; }
  async function wait(expression) { for (let i = 0; i < 200; i++) { if (await js(expression)) return; await sleep(100); } assert.fail(expression); }
  await send('Page.navigate', { url: process.env.TEST_URL || 'http://127.0.0.1:5173/collections' });
  await wait('window.scene?.ready && !scene.viewBusy() && !document.querySelector(".stage.is-hidden")');
  // wraps: the jacket a little larger than what it holds (the photobook's bounds, the letter's folded
  // panel), within 10 % either way.
  const items = await js(`scene.collections.map((c, i) => { const it = scene.items[i], g = it.glassine, holder = it.letter ? it.letter.sheet : it.photobook;
    let wraps = false;
    if (g) { g.geometry.computeBoundingBox(); const b = g.geometry.boundingBox, w = b.max.x - b.min.x, h = b.max.y - b.min.y, p = (it.letter ? holder.children[0] : holder).geometry.parameters;
      wraps = w > p.width && h > p.height && w < p.width * 1.1 && h < p.height * 1.1; }
    return { id: c.id, kind: c.kind, soon: !!c.soon, jacket: !!g, on: !!g && g.visible && g.parent === holder && holder.visible, wraps }; })`);
  const jacketed = (item) => item.soon && item.kind !== 'about-frame';
  assert.ok(items.some((item) => item.soon && item.kind === 'photobook') && items.some((item) => !item.soon && item.kind === 'photobook'), 'the catalog has a locked and an unlocked photobook to compare');
  assert.ok(items.some((item) => item.soon && item.kind === 'letter'), 'the letter is still to come');
  for (const item of items) assert.equal(item.jacket, jacketed(item), `${item.id}: glassine only on a photobook or the letter still to come`);
  for (const item of items.filter((item) => item.jacket)) assert.ok(item.on && item.wraps, `${item.id}: its glassine shows round its ${item.kind} ${JSON.stringify(item)}`);
  // No padlock (nor its keyhole, nor the locked shade) on the letter still to come: its outside's label
  // is plain paper, and its paper is not darkened (the owner: «quitale el candado y añadirle el papel cristal»).
  const letter = items.findIndex((item) => item.kind === 'letter');
  const outside = await js(`(() => { const sheet = scene.items[${letter}].letter.sheet, meshes = []; sheet.traverse((o) => o.isMesh && o !== scene.items[${letter}].glassine && meshes.push(o));
    const label = meshes.find((m) => m.material.map?.image instanceof HTMLCanvasElement), c = label.material.map.image, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let min = 255, max = 0; for (let i = 0; i < d.length; i += 4) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; min = Math.min(min, v); max = Math.max(max, v); }
    const paper = meshes.find((m) => !m.material.map).material; return { min, max, paper: [paper.color.r, paper.color.g, paper.color.b].map((v) => Math.round(v * 255)) }; })()`);
  assert.ok(outside.min > 230 && outside.max - outside.min < 6, `letter: its outside is not plain paper (a padlock or shade) ${JSON.stringify(outside)}`);
  assert.ok(outside.paper.every((v) => v > 200), `letter: its paper is shaded as locked ${JSON.stringify(outside)}`);
  const soon = items.findIndex((item) => item.jacket);
  await js(`scene.goTo(${soon})`);
  await wait(`scene.activeIndex() === ${soon} && !scene.indexTween && document.querySelector('.collection-title-button')?.textContent.includes('Próximamente')`);
  assert.ok(await js(`!document.querySelector('.collection-info')?.textContent.includes('Año')`), 'no year row for a collection to come');
  console.log(`Glassine on ${items.filter((item) => item.jacket).map((item) => item.id).join(', ')} only; «Próximamente» with no year in front.`);
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
