// Samples the actual formed-and-rolled page shaders with WebGL transform feedback.
// Run against the dev server; covers the direct lift from the row, the resting stack and the reader handoff.
// PLAYWRIGHT_CORE=../leafthrough/node_modules/playwright-core/index.mjs bun scripts/check-photobook-roll.mjs [url] [collection id]
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE
  ? pathToFileURL(resolve(process.env.PLAYWRIGHT_CORE)).href : 'playwright-core');
const url = process.argv[2] ?? 'http://localhost:5173/';
const collection = process.argv[3] ?? 'entre-tupes-creepers-y-rockabilly';
const browser=await chromium.launch({channel:'chrome',args:['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']});
try {
for(const [width,height] of [[1440,900],[390,844],[844,390]]){
 const page=await browser.newPage({viewport:{width,height}});
 // From the row, as a click on the front photobook starts it (openBook), the flight then stepped by hand.
 await page.goto(new URL(`collection/${collection}`,url).href);await page.waitForSelector('.preloader.is-done', {state:'attached'});await page.waitForFunction(()=>window.scene?.ready&&!window.scene.viewBusy());
 const result=await page.evaluate(()=>{
  const s=window.scene;s.openBook();s.killTween(s.readTween);s.readTween=null;
  const item=s.cases[s.reading],model=item.photobookModel,meshes=[];
  model.traverse(n=>{if(n.isMesh)meshes.push(n);});
  const gl=new OffscreenCanvas(1,1).getContext('webgl2');
  const samplers=meshes.map(mesh=>{
   // LeafThrough shapes the sheet, with its gap and our deform, in these two chunks.
   const shader={vertexShader:'#include <common>\nvoid main(){\nvec3 objectNormal;\n#include <beginnormal_vertex>\n#include <begin_vertex>\n#include <project_vertex>\n}',fragmentShader:'',uniforms:{}};
   mesh.material.onBeforeCompile(shader,s.renderer);
   let source=shader.vertexShader.replace('#include <project_vertex>','outPosition=transformed; gl_Position=vec4(0);').replace(/^\s*#include <\w+>\s*$/gm,'').replaceAll('attribute ','in ').replaceAll('varying ','out ');
   const program=gl.createProgram();
   for(const [type,text] of [[gl.VERTEX_SHADER,'#version 300 es\nprecision highp float;\n#define PI 3.141592653589793\nuniform mat3 normalMatrix;in vec2 uv;out vec3 outPosition;'+source],[gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;\n#define PI 3.141592653589793\nout vec4 color;void main(){color=vec4(0);}']]){
    const sh=gl.createShader(type);gl.shaderSource(sh,text);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(sh));gl.attachShader(program,sh);
   }
   gl.transformFeedbackVaryings(program,['outPosition'],gl.SEPARATE_ATTRIBS);gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
   const vao=gl.createVertexArray();gl.bindVertexArray(vao);
   for(const name of ['uv','aNoise']){const a=mesh.geometry.attributes[name],location=gl.getAttribLocation(program,name);if(location<0)continue;gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,a.array,gl.STATIC_DRAW);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,a.itemSize,gl.FLOAT,false,0,0);}
   const count=mesh.geometry.attributes.uv.count,output=new Float32Array(count*3),buffer=gl.createBuffer();gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,buffer);gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,output.byteLength,gl.DYNAMIC_READ);
   const uv=mesh.geometry.attributes.uv;
   const middle=[0,0.5,1].map(x=>{let best=0,distance=Infinity;for(let i=0;i<uv.count;i++){const d=Math.hypot(uv.getX(i)-x,uv.getY(i)-0.5);if(d<distance){best=i;distance=d;}}return best;});
   return {mesh,program,vao,count,output,buffer,uniforms:shader.uniforms,middle};
  });
  gl.enable(gl.RASTERIZER_DISCARD);
  const p=model.position.clone(),lidInverse=item.lid.matrixWorld.clone();
  const casePath=[],lensPath=[],photobookPath=[],heights=[],angles=[],landingY=[],spineDepths=[],paperTrack=[];
  const projected=p.clone(),normal=p.clone();
  let reverseError=0,insideRange={low:Infinity,high:-Infinity};
  for(let n=0;n<=200;n++){
   const t=n/200;s.read=t;s.updateViewPan();s.updatePhotobook(0);s.scene.updateMatrixWorld(true);s.camera.updateMatrixWorld(true);
   let frameLow=Infinity,frameHigh=-Infinity;
   casePath.push(s.gallery.position.toArray());
   // The view pan and the lens move as one (updateViewPan, setLens): the camera only backs off, and
   // its lens shift is the short-screen raise alone, gone as the lens comes in.
   const view=s.camera.view?.enabled?s.camera.view:{offsetX:0,offsetY:0};
   lensPath.push([s.lens,s.gallery.position.y,s.camera.position.x,s.camera.position.y,view.offsetX,view.offsetY]);
   photobookPath.push([...item.photobook.position.toArray(),...item.photobook.quaternion.toArray(),...item.photobook.scale.toArray()]);
   lidInverse.copy(item.lid.matrixWorld).invert();
   for(const sample of samplers){
    gl.useProgram(sample.program);gl.bindVertexArray(sample.vao);gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,sample.buffer);gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,sample.buffer);
    for(const [name,uniform] of Object.entries(sample.uniforms)){const loc=gl.getUniformLocation(sample.program,name);if(loc===null)continue;const v=uniform.value;if(typeof v==='number')gl.uniform1f(loc,v);else if(v?.isVector2)gl.uniform2fv(loc,v.toArray());else if(v?.isVector4)gl.uniform4fv(loc,v.toArray());else if(v?.isVector3)gl.uniform3fv(loc,v.toArray());}
    gl.beginTransformFeedback(gl.POINTS);gl.drawArrays(gl.POINTS,0,sample.count);gl.endTransformFeedback();gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,sample.output);
    if(t===0) spineDepths.push(sample.output[sample.middle[0]*3+2]);
    // The top sheet's middle row on screen, in px, for the paper's speed.
    if(sample===samplers[0]) paperTrack.push(sample.middle.map(index=>{projected.fromArray(sample.output,index*3).applyMatrix4(sample.mesh.matrixWorld).project(s.camera);return [projected.x*innerWidth/2,projected.y*innerHeight/2];}));
    for(let i=0;i<sample.output.length;i+=3){
     projected.fromArray(sample.output,i).applyMatrix4(sample.mesh.matrixWorld).project(s.camera);
     frameLow=Math.min(frameLow,projected.y);frameHigh=Math.max(frameHigh,projected.y);
     // At rest the formed stack lies inside the (invisible) lid, between its plate and the tray. The
     // lift then goes straight out through where the lid would be: nothing of the case is drawn, so
     // clearance against it is no longer checked (the sideways extraction kept clear of it).
     if(t===0){p.fromArray(sample.output,i).applyMatrix4(sample.mesh.matrixWorld).applyMatrix4(lidInverse).multiplyScalar(60);insideRange.low=Math.min(insideRange.low,p.z);insideRange.high=Math.max(insideRange.high,p.z);}
    }
   }
   // Its height on screen all the way: in the row it can be larger than it lands (desktop) or
   // smaller (phones); either way it should only go toward its landing size, never past it and back.
   heights.push(frameHigh-frameLow);
   if(t>=0.72){
    landingY.push(projected.copy(item.photobook.position).project(s.camera).y);
    normal.set(0,0,1).applyQuaternion(item.photobook.quaternion);
    const pitch=Math.atan2(normal.y,normal.z)-Math.atan2(s.camera.position.y-item.photobook.position.y,s.camera.position.z-item.photobook.position.z);
    angles.push(pitch*180/Math.PI);
   }
  }
  // The photobook is still carried as it lands: from 0.72 on it may move,
  // but only toward its landing, never back (a dip and rise, or a flatten-then-tilt).
  const reversal=values=>{const direction=Math.sign(values.at(-1)-values[0]);let worst=0;for(let i=1;i<values.length;i++)worst=Math.max(worst,-direction*(values[i]-values[i-1]));return worst;};
  const maxAngleError=reversal(angles);
  const sizeReversal=reversal(heights)/heights.at(-1),startRatio=heights[0]/heights.at(-1);
  const handoffScaleError=Math.abs(item.photobook.scale.x-s.photobookRig.scale.x/2);
  // The whole pose, not only its pitch: a phone's case turned 35 degrees once survived to the landing.
  const handoffTurn=item.photobook.quaternion.angleTo(s.photobookRig.quaternion);
  const landingDrift=reversal(landingY);
  for(let n=200;n>=0;n--){
   s.read=n/200;s.updateViewPan();s.updatePhotobook(0);
   const pose=[...item.photobook.position.toArray(),...item.photobook.quaternion.toArray(),...item.photobook.scale.toArray()];
   for(let i=0;i<pose.length;i++)reverseError=Math.max(reverseError,Math.abs(pose[i]-photobookPath[n][i]));
   for(let axis=0;axis<3;axis++)reverseError=Math.max(reverseError,Math.abs(s.gallery.position.getComponent(axis)-casePath[n][axis]));
   reverseError=Math.max(reverseError,Math.abs(s.lens-lensPath[n][0]));
  }
  // The paper's speed on screen through the lift, px a step, to compare against the reviewed motion
  // after any change to its timing. One eased move: it rises to a single peak and slows to land. A
  // pause is the paper slowing between two faster moments, as a share of its top speed; the lift
  // should have none (the sideways extraction had one of about 30%).
  const speeds=paperTrack.slice(1).map((points,n)=>points.reduce((sum,[x,y],m)=>sum+Math.hypot(x-paperTrack[n][m][0],y-paperTrack[n][m][1]),0)/points.length);
  const peak=Math.max(...speeds);let pause=0,pauseAt=0;
  for(let i=1;i<speeds.length-1;i++){const dip=Math.min(Math.max(...speeds.slice(0,i)),Math.max(...speeds.slice(i+1)))-speeds[i];if(dip/peak>pause){pause=dip/peak;pauseAt=(i+1)/200;}}
  const steadyCase=casePath.every((p,n)=>!n||(p[1]>=casePath[n-1][1]-1e-9&&p[2]<=casePath[n-1][2]+1e-9));
  const constantCaseDepth=casePath.every(p=>Math.abs(p[0])<1e-12&&Math.abs(p[2])<1e-12);
  spineDepths.sort((a,b)=>a-b);
  const minSpineGap=Math.min(...spineDepths.slice(1).map((z,i)=>z-spineDepths[i]));
  // The rise per unit of lens (viewPanRise), read where the lens is whole, then held to every pose.
  const rise=lensPath.at(-1)[1],raise=lensPath[0][5];
  let panError=0,cameraError=0;
  for(const [lens,y,x,cy,offsetX,offsetY] of lensPath){panError=Math.max(panError,Math.abs(y-lens*rise));cameraError=Math.max(cameraError,Math.abs(x),Math.abs(cy),Math.abs(offsetX),Math.abs(offsetY-raise*(1-lens)));}
  const lensSteady=lensPath.every((p,n)=>!n||p[0]>=lensPath[n-1][0]);
  const lens={start:lensPath[0][0],end:lensPath.at(-1)[0],rise,panError,cameraError,steady:lensSteady,durations:s.photobookDurations};
  return {startRatio,sizeReversal,maxAngleError,handoffScaleError,handoffTurn,landingDrift,insideRange,steadyCase,reverseError,constantCaseDepth,minSpineGap,lens,pause,pauseAt,speedProfile:speeds.filter((_,i)=>i%10===0).map(v=>+v.toFixed(1))};
 });
 console.log(`${width} × ${height}: pause ${(result.pause*100).toFixed(1)}% at ${result.pauseAt}, speed px/step ${result.speedProfile.join(' ')}`);
 assert.ok(result.minSpineGap>1e-5,`Sheets have distinct depths at the spine instead of overlapping: ${result.minSpineGap}`);
 assert.ok(result.landingDrift<0.001,`The landing does not dip and rise: ${result.landingDrift}`);
 assert.ok(result.sizeReversal<0.01,`The size on screen goes only toward its landing size: ${result.sizeReversal}`);
 assert.ok(result.pause<0.05,`One move, no pause on the way: ${result.pause}`);
 assert.ok(result.maxAngleError<0.5,`No flatten-then-tilt during landing: ${result.maxAngleError}`);
 assert.ok(result.handoffTurn<1e-4,`The photobook lands in the reader's pose: ${result.handoffTurn} rad off`);
 assert.ok(result.handoffScaleError<1e-6,`No size change at reader handoff: ${result.handoffScaleError}`);
 assert.ok(result.constantCaseDepth,'The box stays at constant depth without zooming');
 assert.ok(result.steadyCase,'The case pans upward without direction reversals');
 assert.equal(result.lens.start,0,'The lens starts at the gallery\'s');
 assert.equal(result.lens.end,1,'The lens reaches the reader\'s exactly');
 assert.ok(result.lens.steady,'The lens only comes in as the photobook comes out');
 assert.ok(result.lens.rise>0&&result.lens.panError<1e-9,`The row pans away with the lens: ${result.lens.panError}`);
 assert.ok(result.lens.cameraError<1e-9,`The camera only backs off; its lens shift is the short-screen raise, gone with the lens: ${result.lens.cameraError}`);
 assert.deepEqual(result.lens.durations,{open:2.4,close:1.9},'The lift takes 2.4 s and the return 1.9 s');
 assert.ok(result.reverseError<1e-9,'The photobook, case and lens retrace exactly the same path on closing');
 // The cover stays under the lid plate (3.7 mm); the paper block reaches back into the tray as deep as it is thick.
 assert.ok(result.insideRange.high<3.7,`The formed resting stack's cover lies under the lid plate: ${JSON.stringify(result.insideRange)}`);
 console.log(`${width} × ${height}: steady case, landing reversal ${result.landingDrift.toExponential(1)} / ${result.maxAngleError.toFixed(3)}°, size reversal ${result.sizeReversal.toExponential(1)}, row/landing height ${result.startRatio.toFixed(3)}, resting stack ${result.insideRange.low.toFixed(2)}..${result.insideRange.high.toFixed(2)} mm`);
 await page.close();
}
} finally { await browser.close(); }
