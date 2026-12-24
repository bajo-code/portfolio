// The about page's hero photo seen through a glass lens (S8), like the Fujica 6x9's viewfinder: a
// soft circle follows the pointer (or touch) with some inertia and magnifies what is under it, with a
// faint chromatic fringe only near its rim. The canvas is transparent and draws nothing outside the
// lens, so the full-resolution <img> underneath shows untouched; it is also the fallback (no canvas
// without WebGL, and the canvas goes on context loss).

const VERTEX = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAGMENT = `precision highp float;
uniform sampler2D photo;
uniform vec2 size;     // the canvas in device pixels
uniform vec2 center;   // the lens centre, device pixels from the bottom left
uniform float radius;  // device pixels
uniform float fade;    // 0 hidden, 1 shown

void main() {
  vec2 d = gl_FragCoord.xy - center;
  float r = length(d) / radius;
  if (r >= 1.0 || fade <= 0.0) { gl_FragColor = vec4(0.0); return; }
  // Barrel magnification: 1.32x at the centre, none at the rim, so the edge meets the <img>.
  vec2 s = d * mix(1.0 / 1.32, 1.0, r * r);
  // A minimal chromatic split, only in the outer part of the lens.
  float split = smoothstep(0.7, 1.0, r) * 0.006;
  float red = texture2D(photo, (center + s * (1.0 + split)) / size).r;
  float green = texture2D(photo, (center + s) / size).g;
  float blue = texture2D(photo, (center + s * (1.0 - split)) / size).b;
  // A thin soft rim, darker, like a viewfinder's edge.
  float rim = smoothstep(0.95, 0.975, r) * (1.0 - smoothstep(0.975, 1.0, r));
  vec3 colour = vec3(red, green, blue) * (1.0 - rim * 0.3);
  float alpha = (1.0 - smoothstep(0.97, 1.0, r)) * fade;
  gl_FragColor = vec4(colour * alpha, alpha);
}`;

/** Starts the glass lens over `img` inside `hero`; returns the function that stops it and frees every
    GL resource. Does nothing (the plain image shows) where WebGL isn't available. */
export function mountAboutHero(hero: HTMLElement, img: HTMLImageElement): () => void {
  const canvas = document.createElement('canvas');
  canvas.className = 'about-hero-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const options: WebGLContextAttributes = { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' };
  const gl2 = canvas.getContext('webgl2', options);
  const gl = gl2 ?? canvas.getContext('webgl', options);
  if (!gl) return () => {};

  const shader = (type: number, source: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, source); gl.compileShader(s); return s; };
  const vs = shader(gl.VERTEX_SHADER, VERTEX), fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram()!;
  gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.getExtension('WEBGL_lose_context')?.loseContext(); return () => {}; }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const attribute = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(attribute);
  gl.vertexAttribPointer(attribute, 2, gl.FLOAT, false, 0, 0);
  gl.clearColor(0, 0, 0, 0);
  const texture = gl.createTexture();
  const at = (name: string) => gl.getUniformLocation(program, name);
  const u = { size: at('size'), center: at('center'), radius: at('radius'), fade: at('fade') };

  // The lens, in CSS pixels over the image, eases toward the pointer on a damped spring.
  const pos = { x: 0, y: 0, vx: 0, vy: 0, fade: 0 };
  const target = { x: 0, y: 0, shown: 0 };
  let raf = 0, visible = false, ready = false, last = 0, disposed = false, dpr = 1;
  const setTarget = (x: number, y: number) => {
    const r = img.getBoundingClientRect();
    target.x = x - r.left; target.y = y - r.top; target.shown = 1;
    // A hidden lens appears where the pointer is rather than sliding in from where it left.
    if (pos.fade === 0) Object.assign(pos, { x: target.x, y: target.y, vx: 0, vy: 0 });
  };
  const onPointer = (event: PointerEvent) => setTarget(event.clientX, event.clientY);
  // Touch keeps moving the lens while the page scrolls under the finger (pointer events stop then).
  const onTouch = (event: TouchEvent) => { const t = event.touches[0]; if (t) setTarget(t.clientX, t.clientY); };
  const onLeave = (event: PointerEvent) => { if (event.pointerType !== 'touch') target.shown = 0; };
  const onRelease = () => { target.shown = 0; };

  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(img.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(img.clientHeight * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);
  };
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - (last || now)) / 16.67, 3); last = now;
    for (const axis of ['x', 'y'] as const) {
      const v = axis === 'x' ? 'vx' : 'vy';
      pos[v] = (pos[v] + (target[axis] - pos[axis]) * 0.08 * dt) * Math.pow(0.78, dt);
      pos[axis] += pos[v] * dt;
    }
    pos.fade += (target.shown - pos.fade) * 0.1 * dt;
    if (!target.shown && pos.fade < 0.002) pos.fade = 0;
    const radius = Math.max(64, Math.min(img.clientWidth, img.clientHeight) * 0.18);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(u.size, canvas.width, canvas.height);
    gl.uniform2f(u.center, pos.x * dpr, canvas.height - pos.y * dpr);
    gl.uniform1f(u.radius, radius * dpr);
    gl.uniform1f(u.fade, pos.fade);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (import.meta.env.DEV) Object.assign(window, { aboutHeroFrames: ((window as { aboutHeroFrames?: number }).aboutHeroFrames ?? 0) + 1, aboutHeroLens: pos.fade ? { x: pos.x, y: pos.y, radius } : null });
  };
  // Only drawn while on screen.
  const run = () => {
    cancelAnimationFrame(raf); raf = 0; last = 0;
    if (visible && ready && !disposed) raf = requestAnimationFrame(frame);
  };
  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; run(); });
  const sizer = new ResizeObserver(resize);
  const listeners = [['pointermove', onPointer], ['pointerdown', onPointer], ['pointerleave', onLeave], ['touchstart', onTouch], ['touchmove', onTouch], ['touchend', onRelease], ['touchcancel', onRelease]] as const;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    observer.disconnect(); sizer.disconnect();
    for (const [type, listener] of listeners) hero.removeEventListener(type, listener as EventListener);
    canvas.removeEventListener('webglcontextlost', dispose);
    gl.deleteTexture(texture); gl.deleteBuffer(buffer); gl.deleteProgram(program); gl.deleteShader(vs); gl.deleteShader(fs);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  };
  // On a lost context the canvas goes for good and the plain image shows.
  canvas.addEventListener('webglcontextlost', dispose);

  img.decode().catch(() => {}).then(() => {
    if (disposed || !img.naturalWidth) return;
    // The photo at its full decoded resolution, so the lens is as sharp as the <img>. WebGL 2 gets
    // mipmaps for the minified view; WebGL 1 has none for a non-power-of-two texture, so plain LINEAR.
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    if (gl2) gl2.generateMipmap(gl2.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropy && gl2) gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    // Over the photo, under the poem.
    img.parentElement!.after(canvas);
    for (const [type, listener] of listeners) hero.addEventListener(type, listener as EventListener, { passive: true });
    resize();
    sizer.observe(img);
    ready = true;
    observer.observe(img);
  });
  return dispose;
}
