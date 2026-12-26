// The about page's hero photo and poem under a stable-fluids simulation (S21), in the manner of
// Pavel Dobryakov's WebGL Fluid Simulation: velocity, curl and vorticity confinement, divergence,
// a Jacobi pressure solve and semi-Lagrangian advection on half-float ping-pong framebuffers. There
// is no dye: the velocity carries an offset field (where each pixel takes the photo and the poem
// from), so the pointer or finger stirs the print itself like liquid. The offset decays, with a
// constant pull at the end so it reaches exactly zero, and everything is back in place in about 2.5 s.
// At rest the canvas is hidden and does nothing: the full-resolution <img> and the DOM poem show,
// pixel-crisp. While it stirs, the poem is drawn into a texture (same font, size, colour and line
// positions as the DOM) and the DOM poem is only made transparent, staying in the accessibility tree.
// No canvas without WebGL 2 and renderable half floats; the canvas goes on context loss.

/** All the simulation's tuning. Lengths in CSS pixels, times in seconds. */
const FLUID = {
  simCell: 4,          // velocity, curl, divergence and pressure: one cell per 4 px (quarter resolution)
  offsetCell: 2,       // the offset field: one texel per 2 px (half resolution)
  iterations: 20,      // Jacobi pressure iterations per frame
  pressureKeep: 0.8,   // last frame's pressure kept as the solve's starting guess
  force: 0.3,          // the liquid under the pointer is dragged at its velocity times this
  maxSpeed: 4000,      // px/s, the pointer's speed is clamped to this
  radius: 0.08,        // a splat's radius, share of the photo's shorter side (at least 24 px)
  curl: 15,            // vorticity confinement, px/s: keeps the swirls turning
  velocityDecay: 3.5,  // 1/s
  velocitySettle: 120, // px/s², then a constant pull to zero
  relax: 1.6,          // 1/s, the offsets flowing back to zero
  settle: 10,          // px/s, then a constant pull, so they reach exactly zero
  rest: 3.5,           // s without a stroke before the canvas hands back to the <img> and DOM poem
  maxStep: 1 / 20,     // s, the longest simulated step (a slow frame doesn't jump)
};

const VERTEX = `#version 300 es
in vec2 p;
out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

// Every pass: one fragment per texel of its target. Velocities are in CSS px/s, y up.
const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
out vec4 color;
uniform vec2 texel; // one texel of the target (and its same-sized sources), in uv
uniform float h;    // the simulation's cell, CSS px
vec2 dx() { return vec2(texel.x, 0.0); }
vec2 dy() { return vec2(0.0, texel.y); }
`;

const PASSES = {
  // The pointer drags the liquid around it toward its own velocity (a Gaussian blend, so resting on
  // one spot doesn't pile velocity up).
  splat: `uniform sampler2D field; uniform vec2 point, force, css; uniform float radius;
void main() {
  vec2 d = (uv - point) * css;
  color = vec4(mix(texture(field, uv).xy, force, exp(-dot(d, d) / (radius * radius))), 0.0, 1.0);
}`,
  curl: `uniform sampler2D velocity;
void main() {
  float l = texture(velocity, uv - dx()).y, r = texture(velocity, uv + dx()).y;
  float b = texture(velocity, uv - dy()).x, t = texture(velocity, uv + dy()).x;
  color = vec4((r - l - t + b) / (2.0 * h), 0.0, 0.0, 1.0);
}`,
  // Vorticity confinement: a push along N × ω (N toward stronger curl) spins the swirls back up.
  vorticity: `uniform sampler2D velocity, curl; uniform float strength, dt;
void main() {
  float l = abs(texture(curl, uv - dx()).x), r = abs(texture(curl, uv + dx()).x);
  float b = abs(texture(curl, uv - dy()).x), t = abs(texture(curl, uv + dy()).x);
  vec2 n = vec2(r - l, t - b);
  n /= length(n) + 1e-5;
  vec2 f = strength * texture(curl, uv).x * vec2(n.y, -n.x);
  color = vec4(texture(velocity, uv).xy + f * dt, 0.0, 1.0);
}`,
  // Walls at the photo's edges: the flow is reflected there instead of leaving.
  divergence: `uniform sampler2D velocity;
void main() {
  vec2 c = texture(velocity, uv).xy;
  float l = texture(velocity, uv - dx()).x, r = texture(velocity, uv + dx()).x;
  float b = texture(velocity, uv - dy()).y, t = texture(velocity, uv + dy()).y;
  if (uv.x - texel.x < 0.0) l = -c.x;
  if (uv.x + texel.x > 1.0) r = -c.x;
  if (uv.y - texel.y < 0.0) b = -c.y;
  if (uv.y + texel.y > 1.0) t = -c.y;
  color = vec4((r - l + t - b) / (2.0 * h), 0.0, 0.0, 1.0);
}`,
  pressure: `uniform sampler2D pressure, divergence;
void main() {
  float l = texture(pressure, uv - dx()).x, r = texture(pressure, uv + dx()).x;
  float b = texture(pressure, uv - dy()).x, t = texture(pressure, uv + dy()).x;
  color = vec4((l + r + b + t - h * h * texture(divergence, uv).x) * 0.25, 0.0, 0.0, 1.0);
}`,
  gradient: `uniform sampler2D pressure, velocity;
void main() {
  float l = texture(pressure, uv - dx()).x, r = texture(pressure, uv + dx()).x;
  float b = texture(pressure, uv - dy()).x, t = texture(pressure, uv + dy()).x;
  color = vec4(texture(velocity, uv).xy - vec2(r - l, t - b) / (2.0 * h), 0.0, 1.0);
}`,
  // Semi-Lagrangian: each texel takes the field from where the flow brings it. The offsets also
  // move against the flow (carry 1): the photo at x now comes from x − v dt. Both then decay, and a
  // constant pull (settle) takes the last of them to exactly zero.
  advect: `uniform sampler2D velocity, field; uniform vec2 css; uniform float dt, decay, settle, carry;
void main() {
  vec2 v = texture(velocity, uv).xy;
  vec2 f = (texture(field, uv - dt * v / css).xy - carry * dt * v) * decay;
  float l = length(f);
  color = vec4(f * max(l - settle, 0.0) / max(l, 1e-6), 0.0, 1.0);
}`,
  scale: `uniform sampler2D field; uniform float k;
void main() { color = vec4(texture(field, uv).xy * k, 0.0, 1.0); }`,
  // The photo with the poem over it (premultiplied), both from where the offset field says.
  display: `uniform sampler2D photo, poem, offset; uniform vec2 css;
void main() {
  vec2 s = uv + texture(offset, uv).xy / css;
  vec4 text = texture(poem, s);
  // A sharper mipmap level than the default, closer to how the browser scales the <img> down.
  color = vec4(texture(photo, s, -0.5).rgb * (1.0 - text.a) + text.rgb, 1.0);
}`,
};

type Uniform = WebGLTexture | number | readonly [number, number];

/** Starts the fluid over `img` and the poem inside `hero`; returns the function that stops it and
    frees every GL resource. Does nothing (the plain image and poem show) without WebGL 2 and
    renderable half floats. */
export function mountAboutHero(hero: HTMLElement, img: HTMLImageElement): () => void {
  const canvas = document.createElement('canvas');
  canvas.className = 'about-hero-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl || !(gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'))) return () => {};
  const poem = hero.querySelector<HTMLElement>('.about-poem');

  const shaders: WebGLShader[] = [];
  const compile = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source); gl.compileShader(s); shaders.push(s);
    return s;
  };
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  const programs = Object.fromEntries(Object.entries(PASSES).map(([name, source]) => {
    const program = gl.createProgram()!;
    gl.attachShader(program, vertex); gl.attachShader(program, compile(gl.FRAGMENT_SHADER, HEAD + source));
    gl.bindAttribLocation(program, 0, 'p');
    gl.linkProgram(program);
    return [name, program];
  })) as Record<keyof typeof PASSES, WebGLProgram>;
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const texture = (filter: number) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  type Target = { texture: WebGLTexture; fbo: WebGLFramebuffer; width: number; height: number };
  const target = (width: number, height: number): Target => {
    const t = texture(gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture: t, fbo, width, height };
  };
  const pair = (width: number, height: number) => {
    const p = { read: target(width, height), write: target(width, height), swap() { [p.read, p.write] = [p.write, p.read]; } };
    return p;
  };
  type Pair = ReturnType<typeof pair>;
  let velocity: Pair, pressure: Pair, offset: Pair, curl: Target, divergence: Target, all: Target[] = [];
  const photo = texture(gl.LINEAR_MIPMAP_LINEAR), poemTexture = texture(gl.LINEAR);
  const poemCanvas = document.createElement('canvas');

  // One pass: `name` drawn into `out` (or the canvas) with these uniforms; textures bind in order.
  const pass = (name: keyof typeof PASSES, out: Target | null, uniforms: Record<string, Uniform>) => {
    const program = programs[name];
    gl.useProgram(program);
    const width = out ? out.width : canvas.width, height = out ? out.height : canvas.height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null);
    gl.viewport(0, 0, width, height);
    gl.uniform2f(gl.getUniformLocation(program, 'texel'), 1 / width, 1 / height);
    gl.uniform1f(gl.getUniformLocation(program, 'h'), FLUID.simCell);
    let unit = 0;
    for (const [key, value] of Object.entries(uniforms)) {
      const at = gl.getUniformLocation(program, key);
      if (value instanceof WebGLTexture) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, value); gl.uniform1i(at, unit++); }
      else if (typeof value === 'number') gl.uniform1f(at, value);
      else gl.uniform2f(at, value[0], value[1]);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  let raf = 0, visible = false, ready = false, disposed = false, active = false, shown = false, last = 0, quiet = 0;
  let css: [number, number] = [1, 1];
  // The pointer over the photo in CSS px (null between strokes), and its newest position.
  let from: { x: number; y: number } | null = null, to: { x: number; y: number } | null = null;

  // The poem drawn into a canvas the size of the GL canvas, glyph runs at the DOM's own positions.
  const drawPoem = () => {
    if (!poem) return;
    poemCanvas.width = canvas.width; poemCanvas.height = canvas.height;
    const g = poemCanvas.getContext('2d')!, box = canvas.getBoundingClientRect(), k = canvas.width / (box.width || 1);
    // The compositor puts the canvas on whole device pixels and the DOM snaps each baseline to one: likewise.
    g.setTransform(k, 0, 0, k, -Math.round(box.left * k), -Math.round(box.top * k));
    const walker = document.createTreeWalker(poem, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const style = getComputedStyle(node.parentElement!);
      g.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      g.fillStyle = style.color;
      // Runs of characters on one line; a new run where the line (its top) changes.
      let run = '', left = 0, top = NaN, bottom = 0;
      const flush = () => { if (run.trim()) g.fillText(run, left, Math.round((bottom - g.measureText(run).fontBoundingBoxDescent) * k) / k); run = ''; };
      for (let i = 0; i < node.data.length; i++) {
        range.setStart(node, i); range.setEnd(node, i + 1);
        const r = range.getBoundingClientRect();
        if (!r.width) continue;
        if (!(Math.abs(r.top - top) <= 1)) { flush(); left = r.left; top = r.top; bottom = r.bottom; }
        run += node.data[i];
      }
      flush();
    }
    gl.bindTexture(gl.TEXTURE_2D, poemTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, poemCanvas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  };

  const free = () => { for (const t of all) { gl.deleteTexture(t.texture); gl.deleteFramebuffer(t.fbo); } all = []; };
  const resize = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    css = [Math.max(1, img.clientWidth), Math.max(1, img.clientHeight)];
    canvas.width = Math.round(css[0] * dpr); canvas.height = Math.round(css[1] * dpr);
    free();
    const sim = [Math.ceil(css[0] / FLUID.simCell), Math.ceil(css[1] / FLUID.simCell)] as const;
    velocity = pair(...sim); pressure = pair(...sim); curl = target(...sim); divergence = target(...sim);
    offset = pair(Math.ceil(css[0] / FLUID.offsetCell), Math.ceil(css[1] / FLUID.offsetCell));
    all = [velocity.read, velocity.write, pressure.read, pressure.write, curl, divergence, offset.read, offset.write];
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { dispose(); return; }
    drawPoem();
  };

  // dt is the simulated step; elapsed the real time since the last frame, for the pointer's speed.
  const step = (dt: number, elapsed: number) => {
    // The stroke since the last frame, as splats a radius apart, each pushing at the pointer's speed.
    const radius = Math.max(24, Math.min(css[0], css[1]) * FLUID.radius);
    if (from && to && (to.x !== from.x || to.y !== from.y)) {
      const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
      const speed = Math.min(length / elapsed, FLUID.maxSpeed) * FLUID.force;
      const steps = Math.max(1, Math.ceil(length / radius));
      for (let i = 1; i <= steps; i++) {
        const x = from.x + dx * i / steps, y = from.y + dy * i / steps;
        pass('splat', velocity.write, { field: velocity.read.texture, point: [x / css[0], 1 - y / css[1]], force: [dx / length * speed, -dy / length * speed], css, radius });
        velocity.swap();
      }
      quiet = 0;
    }
    if (from && to) from = { ...to };
    pass('curl', curl, { velocity: velocity.read.texture });
    pass('vorticity', velocity.write, { velocity: velocity.read.texture, curl: curl.texture, strength: FLUID.curl, dt });
    velocity.swap();
    pass('divergence', divergence, { velocity: velocity.read.texture });
    pass('scale', pressure.write, { field: pressure.read.texture, k: FLUID.pressureKeep });
    pressure.swap();
    for (let i = 0; i < FLUID.iterations; i++) {
      pass('pressure', pressure.write, { pressure: pressure.read.texture, divergence: divergence.texture });
      pressure.swap();
    }
    pass('gradient', velocity.write, { pressure: pressure.read.texture, velocity: velocity.read.texture });
    velocity.swap();
    pass('advect', velocity.write, { velocity: velocity.read.texture, field: velocity.read.texture, css, dt, decay: Math.exp(-FLUID.velocityDecay * dt), settle: FLUID.velocitySettle * dt, carry: 0 });
    velocity.swap();
    pass('advect', offset.write, { velocity: velocity.read.texture, field: offset.read.texture, css, dt, decay: Math.exp(-FLUID.relax * dt), settle: FLUID.settle * dt, carry: 1 });
    offset.swap();
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const elapsed = Math.max((now - (last || now - 16.7)) / 1000, 0.001), dt = Math.min(elapsed, FLUID.maxStep); last = now;
    step(dt, elapsed);
    quiet += dt;
    pass('display', null, { photo, poem: poemTexture, offset: offset.read.texture, css });
    // The canvas takes over from the <img> and DOM poem once its first frame (still at rest) is drawn.
    if (!shown) { shown = true; hero.classList.add('is-fluid'); }
    if (import.meta.env.DEV) Object.assign(window, { aboutHeroFrames: ((window as { aboutHeroFrames?: number }).aboutHeroFrames ?? 0) + 1 });
    // Settled (the offsets are exactly zero by now): hand back to the <img> and stop.
    if (quiet > FLUID.rest) { active = shown = false; hero.classList.remove('is-fluid'); run(); }
  };
  const run = () => {
    cancelAnimationFrame(raf); raf = 0; last = 0;
    if (active && visible && ready && !disposed) raf = requestAnimationFrame(frame);
  };
  const move = (clientX: number, clientY: number) => {
    if (!ready) return;
    const r = img.getBoundingClientRect();
    to = { x: clientX - r.left, y: clientY - r.top };
    from ??= { ...to };
    if (!active) {
      active = true; quiet = 0;
      // Drawn again as each stir starts: the page may have moved the poem since (its opening animation).
      drawPoem();
      for (const t of all) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.clear(gl.COLOR_BUFFER_BIT); }
      run();
    }
  };
  const lift = () => { from = to = null; };
  const onPointer = (event: PointerEvent) => { if (event.pointerType !== 'touch') move(event.clientX, event.clientY); };
  const onTouch = (event: TouchEvent) => { const t = event.touches[0]; if (!t) return; if (event.type === 'touchstart') lift(); move(t.clientX, t.clientY); };
  const onLeave = (event: PointerEvent) => { if (event.pointerType !== 'touch') lift(); };
  const listeners = [['pointermove', onPointer], ['pointerleave', onLeave], ['touchstart', onTouch], ['touchmove', onTouch], ['touchend', lift], ['touchcancel', lift]] as const;
  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; run(); });
  const sizer = new ResizeObserver(() => { resize(); if (active) run(); });
  const fontsLoaded = () => { if (ready) drawPoem(); };

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    observer.disconnect(); sizer.disconnect();
    document.fonts.removeEventListener('loadingdone', fontsLoaded);
    for (const [type, listener] of listeners) hero.removeEventListener(type, listener as EventListener);
    canvas.removeEventListener('webglcontextlost', dispose);
    hero.classList.remove('is-fluid');
    free();
    gl!.deleteTexture(photo); gl!.deleteTexture(poemTexture); gl!.deleteBuffer(buffer);
    for (const program of Object.values(programs)) gl!.deleteProgram(program);
    for (const s of shaders) gl!.deleteShader(s);
    gl!.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  }
  // On a lost context the canvas goes for good and the plain image and poem show.
  canvas.addEventListener('webglcontextlost', dispose);

  Promise.all([img.decode().catch(() => {}), document.fonts.ready]).then(() => {
    if (disposed || !img.naturalWidth) return;
    // The photo at its full decoded resolution with mipmaps and anisotropy, as sharp as the <img>.
    gl.bindTexture(gl.TEXTURE_2D, photo);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropy) gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    // Over the photo, under the (DOM) poem.
    img.parentElement!.after(canvas);
    for (const [type, listener] of listeners) hero.addEventListener(type, listener as EventListener, { passive: true });
    document.fonts.addEventListener('loadingdone', fontsLoaded);
    resize();
    if (disposed) return;
    sizer.observe(img);
    ready = true;
    observer.observe(img);
  });
  return dispose;
}
