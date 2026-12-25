// With the dev server running, inspect the portrait's world matrix after real WebGL draws.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const profile = await mkdtemp(join(tmpdir(), 'frame-opening-'));
const chrome = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1000,800', 'about:blank'], {stdio:['ignore','ignore','pipe']});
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
  async function wait(expression) { for (let i=0;i<200;i++) { if (await js(expression)) return; await sleep(100); } assert.fail(expression); }
  async function key(key) { for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key,code:key,text:key==='Enter' && type==='keyDown'?'\r':'',windowsVirtualKeyCode:({End:35,Escape:27,Enter:13})[key]}); }
  for (const reduced of [false,true]) {
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:reduced?'reduce':'no-preference'}]});
    await send('Page.navigate',{url:process.env.TEST_URL || 'http://127.0.0.1:5173/collections'});
    await wait('window.scene?.ready && !scene.viewBusy() && !document.querySelector(".stage.is-hidden")');
    await key('End'); await wait('scene.items[scene.activeIndex()]?.frame && !scene.indexTween && !scene.viewBusy() && document.querySelector(".collection-title-button:enabled")?.title.includes("Sobre mí")');
    await js(`window.samples=[]; window.sample=()=>{const f=scene.items.at(-1).frame.group,m=f.matrixWorld.elements;samples.push([scene.renderer.info.render.frame,scene.aboutZoom,m[14],m[8]/Math.hypot(m[8],m[9],m[10]),+getComputedStyle(document.querySelector('.stage')).opacity,!!document.querySelector('.about.is-shown')]);if(samples.length<500)requestAnimationFrame(sample)};sample()`);
    if (reduced) { await js(`document.querySelector('.collection-info button').focus()`); await key('Enter'); }
    else for(const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,x:500,y:350,button:'left',clickCount:1});
    await wait(`location.pathname==='/about' && document.querySelector('.about.is-shown')`);
    const samples = await js('samples');
    if (reduced) assert.ok(samples.every(s=>s[1]===0));
    else assert.ok(samples.some(s=>s[0]>samples[0][0] && s[1]>0.15 && s[1]<0.95 && s[2]>samples[0][2]+0.05 && Math.abs(s[3])<Math.abs(samples[0][3])-0.03 && s[4]>0.95 && !s[5]), 'no visible rendered intermediate approach and turn');
    if (reduced) await js('history.back()'); else await key('Escape');
    await wait(`location.pathname==='/collections' && !document.querySelector('.stage.is-hidden') && scene.aboutZoom===0`);
    console.log(reduced?'Keyboard, reduced motion and Back passed.':'Rendered click flight, about and Escape passed.');
  }
} finally { socket?.close(); chrome.kill(); await closed; await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
