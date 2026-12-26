// With the dev server running: only the photobooks still to come (`soon`) wear the glassine jacket
// (makeGlassine, scene.ts), and with one in front the table still says «Próximamente», with no year row.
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
  const items = await js(`scene.collections.map((c, i) => { const g = scene.items[i].glassine; return { id: c.id, kind: c.kind, soon: !!c.soon, jacket: !!g, on: !!g && g.visible && g.parent === scene.items[i].photobook && scene.items[i].photobook.visible }; })`);
  const photobook = (item) => item.kind !== 'letter' && item.kind !== 'about-frame';
  assert.ok(items.some((item) => item.soon && photobook(item)) && items.some((item) => !item.soon && photobook(item)), 'the catalog has a locked and an unlocked photobook to compare');
  for (const item of items) assert.equal(item.jacket, item.soon && photobook(item), `${item.id}: glassine only on a photobook still to come`);
  for (const item of items.filter((item) => item.jacket)) assert.ok(item.on, `${item.id}: its glassine shows round its photobook`);
  const soon = items.findIndex((item) => item.jacket);
  await js(`scene.goTo(${soon})`);
  await wait(`scene.activeIndex() === ${soon} && !scene.indexTween && document.querySelector('.collection-title-button')?.textContent.includes('Próximamente')`);
  assert.ok(await js(`!document.querySelector('.collection-info')?.textContent.includes('Año')`), 'no year row for a collection to come');
  console.log(`Glassine on ${items.filter((item) => item.jacket).map((item) => item.id).join(', ')} only; «Próximamente» with no year in front.`);
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
