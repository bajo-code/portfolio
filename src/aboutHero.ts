// The about page's hero photo under a WebGL mask effect. The lens and the effects of S17–S19
// share everything (the full-resolution texture, the render loop, the pointer, visibility, disposal)
// and differ only in their fragment shader. Each draws nothing (alpha 0) or the photo itself where it
// is at rest, so the full-resolution <img> underneath shows untouched; the <img> is also the fallback
// (no canvas without WebGL, and the canvas goes on context loss).
//   lens             a glass lens like the Fujica 6x9's viewfinder follows the pointer (S8)
//   negative         the photo as a B&W film negative; a noise blob under the pointer shows the positive
//   negative-invert  the positive photo; the blob shows the negative
//   burn             the pointer burns a glowing hole showing the negative; it heals in about 1.5 s
//   leak             warm light leaks from the nearest edge toward the pointer, and a sweep on scrolling in
//   grain            coarse silver grain that develops to the photo under the pointer and with scroll
//   cyanotype        the photo in Prussian blue; a brush-edged mask under the pointer shows the B&W
//   dust             negative dust, hairs and scratches the pointer blows away for good (and scrolling in)
//   halftone         an ink dot screen on the paper; dots melt to the photo under the pointer
//   ripple           liquid ripples born under the pointer displace the photo, gone in about 2 s
//   wind             a cinemagraph: only the grass sways in the wind, up to the horizon and around and
//                    between the legs; the pointer and scrolling in send gusts (the default, S19)
//   enlarger         a dim, flat print under safelight; the pointer is the enlarger light restoring it (S19)
// The poem's box (plus a margin) is protected: the wind never reaches it and the enlarger keeps it
// dodged, lighter than the photo, so the poem always reads (S19).

export const EFFECTS = ['lens', 'negative', 'negative-invert', 'burn', 'leak', 'grain', 'cyanotype', 'dust', 'halftone', 'ripple', 'wind', 'enlarger'] as const;
export type AboutEffect = (typeof EFFECTS)[number];
/** The effect the site ships with; the dev server can switch it (`?effect=`, Shift+E). */
export const ABOUT_EFFECT: AboutEffect = 'wind';
export const isAboutEffect = (name: unknown): name is AboutEffect => EFFECTS.includes(name as AboutEffect);

const VERTEX = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const TRAIL = 24;

// The wind's grass, traced on this photo in its 2560 × 1920 pixels: the horizon a few pixels into the
// solid grass (blade tips above it stay still), and each leg along the jeans' outline down to where
// the shoes vanish in the grass. Painted on a small canvas as the mask (see paintGrass).
const HORIZON = [[0, 1186], [200, 1200], [400, 1205], [640, 1210], [840, 1216], [1040, 1220], [1280, 1224], [1600, 1226], [1920, 1236], [2120, 1244], [2560, 1244]];
const LEGS = [
  [[1118, 1100], [1219, 1100], [1216, 1140], [1209, 1180], [1205, 1220], [1201, 1260], [1197, 1300], [1192, 1340], [1186, 1380], [1175, 1410], [1150, 1440], [1110, 1445], [1095, 1420], [1095, 1380], [1098, 1330], [1103, 1280], [1110, 1240], [1114, 1200], [1116, 1150]],
  [[1221, 1100], [1328, 1100], [1324, 1150], [1320, 1200], [1318, 1250], [1314, 1300], [1311, 1340], [1308, 1370], [1300, 1395], [1270, 1405], [1250, 1390], [1246, 1340], [1242, 1290], [1237, 1240], [1233, 1190], [1227, 1150]],
];
// White where the grass may move: from 8 px (two texels) below the horizon, so the bilinear edge stays
// under it, fading in over 24 px (motion there is sub-pixel anyway), minus the legs grown by 8 px likewise.
function paintGrass(g: CanvasRenderingContext2D) {
  g.scale(g.canvas.width / 2560, g.canvas.height / 1920);
  g.fillStyle = 'rgba(255,255,255,0.25)';
  g.globalCompositeOperation = 'lighter';
  for (const dy of [8, 16, 24, 32]) {
    g.beginPath();
    for (const [x, y] of HORIZON) g.lineTo(x, y + dy);
    g.lineTo(2560, 1920); g.lineTo(0, 1920); g.fill();
  }
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000'; g.lineWidth = 16; g.lineJoin = 'round';
  for (const leg of LEGS) {
    g.beginPath();
    for (const [x, y] of leg) g.lineTo(x, y);
    g.closePath(); g.fill(); g.stroke();
  }
}

// Shared by every effect; uniforms an effect leaves unused compile away (their location is null).
const COMMON = `precision highp float;
uniform sampler2D photo;
uniform vec2 size;      // the canvas in device pixels
uniform vec2 center;    // the pointer, eased, in device pixels from the bottom left
uniform float radius;   // the mask's size in device pixels
uniform float fade;     // 0 no pointer, 1 pointer over the photo (eased)
uniform float activity; // 1 while the pointer moves, falling slowly once it rests or leaves
uniform float time;     // seconds
uniform float dpr;
uniform float invert;
uniform float scroll;   // 0 photo just entering the screen, 1 fully scrolled in
uniform float sweep;    // 0..1 while the scroll-in light sweep runs
uniform vec2 source;    // the leak's entry point on the nearest edge, device pixels
uniform vec3 trail[${TRAIL}]; // the burn's points (device pixels and heat), the ripples' (and age in s)
uniform sampler2D cleared; // the dust: where the pointer has blown it away (alpha 1); the wind: the grass
uniform vec4 protect;   // the poem's box plus a margin, device pixels from the bottom left (x0, y0, x1, y1)

vec3 photoAt(vec2 frag) { return texture2D(photo, frag / size).rgb; }
float grey(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
// A B&W negative: inverted greys on a faint, slightly warm film base.
vec3 negative(vec3 c) { return mix(vec3(0.09, 0.085, 0.075), vec3(0.93, 0.915, 0.885), 1.0 - grey(c)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// Device pixels from the protected poem box, 0 inside it.
float poemDistance(vec2 f) { return length(max(max(protect.xy - f, f - protect.zw), 0.0)); }

// 3D simplex noise, Stefan Gustavson / Ashima Arts (MIT).
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  vec3 ns = 0.142857142857 * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

// An organic blob around the pointer, 1 inside with a soft edge; amount scales it (0 is none).
float blob(vec2 frag, float amount) {
  if (amount <= 0.001) return 0.0;
  vec2 d = frag - center;
  float n = snoise(vec3(d / radius * 1.3, time * 0.35)) * 0.6 + snoise(vec3(d / radius * 3.1, time * 0.5 + 7.0)) * 0.25;
  return 1.0 - smoothstep(0.62, 1.0, length(d) / (radius * amount) + n * 0.24);
}
`;

const FRAGMENTS: Record<Exclude<AboutEffect, 'negative-invert'>, string> = {
  lens: `void main() {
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
}`,
  // The negative everywhere and the positive (the bare <img>) in the blob, or the other way round.
  negative: `void main() {
  vec2 f = gl_FragCoord.xy;
  float m = blob(f, activity);
  float a = invert > 0.5 ? m : 1.0 - m;
  if (a <= 0.0) { gl_FragColor = vec4(0.0); return; }
  gl_FragColor = vec4(negative(photoAt(f)) * a, a);
}`,
  // A heat field from the trail; past one threshold the film is gone (the negative behind shows),
  // around it the edge glows white to orange to red, and outside that it is scorched brown.
  burn: `void main() {
  vec2 f = gl_FragCoord.xy;
  float heat = 0.0;
  for (int i = 0; i < ${TRAIL}; i++) { vec2 d = f - trail[i].xy; heat += trail[i].z * exp(-dot(d, d) / (radius * radius * 0.25)); }
  if (heat < 0.01) { gl_FragColor = vec4(0.0); return; }
  float n = snoise(vec3(f / radius * 2.2, time * 0.12)) * 0.6 + snoise(vec3(f / radius * 7.0, 3.0)) * 0.3;
  float h = heat + n * 0.22 * min(heat * 3.0, 1.0);
  float hole = smoothstep(0.62, 0.65, h);
  float t = smoothstep(0.40, 0.63, h);
  float glow = t * (1.0 - hole);
  float scorch = smoothstep(0.2, 0.42, h);
  vec3 edge = mix(vec3(0.45, 0.04, 0.0), vec3(1.0, 0.45, 0.06), smoothstep(0.0, 0.55, t));
  edge = mix(edge, vec3(1.0, 0.93, 0.75), smoothstep(0.8, 1.0, t));
  edge *= 0.85 + 0.25 * snoise(vec3(f / radius * 5.0, time * 1.6));
  vec3 colour = vec3(0.05, 0.025, 0.01) * scorch * 0.8;
  float a = scorch * 0.8;
  colour = mix(colour, edge, glow); a = mix(a, 1.0, glow);
  colour = mix(colour, negative(photoAt(f)), hole); a = mix(a, 1.0, hole);
  gl_FragColor = vec4(colour, a);
}`,
  // Light added on the photo (screen blend) where the leaks are; nothing drawn elsewhere.
  leak: `void main() {
  vec2 f = gl_FragCoord.xy;
  vec2 uv = f / size;
  float light = 0.0;
  if (fade > 0.0) {
    // A beam from the entry point toward the pointer, widest at the edge, with a hot spot there.
    vec2 ab = center - source;
    float along = dot(f - source, ab) / max(dot(ab, ab), 1.0);
    float t = clamp(along, 0.0, 1.0);
    vec2 d = f - (source + ab * t);
    float w = radius * mix(1.7, 0.8, t);
    float beam = exp(-dot(d, d) / (w * w)) * mix(1.0, 0.6, t) * (1.0 - smoothstep(1.0, 1.6, along));
    vec2 e = f - source;
    float flare = exp(-dot(e, e) / (radius * radius * 2.2));
    light = (beam * 0.7 + flare * 0.7) * fade;
  }
  if (sweep > 0.0 && sweep < 1.0) {
    float x = uv.x + (uv.y - 0.5) * 0.4 - mix(-0.45, 1.45, sweep);
    light += exp(-x * x / 0.025) * sin(3.14159 * sweep) * 0.95;
  }
  if (light < 0.004) { gl_FragColor = vec4(0.0); return; }
  light *= 0.75 + 0.4 * snoise(vec3(uv * vec2(size.x / size.y, 1.0) * 1.8, time * 0.15));
  // Film grain in the light only, so the photo itself stays as sharp as the <img>.
  light *= 1.0 + (hash(floor(f / dpr) + floor(time * 24.0) * 0.37) - 0.5) * 0.25;
  vec3 warm = mix(vec3(0.8, 0.1, 0.02), vec3(1.0, 0.5, 0.15), smoothstep(0.15, 0.8, light));
  warm = mix(warm, vec3(1.0, 0.85, 0.6), smoothstep(0.85, 1.4, light));
  vec3 p = photoAt(f);
  vec3 colour = 1.0 - (1.0 - p) * (1.0 - clamp(warm * light, 0.0, 1.0));
  // Tinted as well as added, so the leak stays orange over the bright sky instead of going white.
  colour *= mix(vec3(1.0), vec3(1.0, 0.68, 0.45), clamp(light, 0.0, 1.0) * 0.7);
  float a = clamp(light * 6.0, 0.0, 1.0);
  gl_FragColor = vec4(colour * a, a);
}`,
  // Stochastic silver grain: the photo's grey against a random threshold made of rounded clumps
  // (two noise octaves, a few CSS pixels across); the pointer's blob and the scroll develop it.
  grain: `void main() {
  vec2 f = gl_FragCoord.xy;
  float g = (1.0 - scroll) * (1.0 - blob(f, fade * 1.15));
  float a = clamp(g * 6.0, 0.0, 1.0);
  if (a <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec3 p = photoAt(f);
  vec2 q = f / dpr;
  float threshold = 0.5 + 0.42 * snoise(vec3(q / 1.7, 0.0)) + 0.28 * snoise(vec3(q / 0.8, 5.0)) + (hash(q) - 0.5) * 0.15;
  float silver = clamp((grey(p) - threshold) * 5.0 + 0.5, 0.0, 1.0);
  vec3 grainy = mix(p, vec3(mix(0.06, 0.94, silver)), 0.85);
  gl_FragColor = vec4(mix(p, grainy, g) * a, a);
}`,
  // Prussian blue toning; the mask's edge is noise stretched along a slant, fibrous like a brush
  // stroke, with a darker rim where the chemistry pools.
  cyanotype: `void main() {
  vec2 f = gl_FragCoord.xy;
  float v = 2.0;
  if (activity > 0.001) {
    vec2 d = f - center;
    vec2 s = mat2(0.8, -0.6, 0.6, 0.8) * d / radius;
    float n = snoise(vec3(s * 1.2, time * 0.25)) * 0.5 + snoise(vec3(s * vec2(1.2, 5.0), 3.0)) * 0.18 + snoise(vec3(s * vec2(3.0, 14.0), 9.0)) * 0.07;
    v = length(d) / (radius * 1.15 * activity) + n * 0.35;
  }
  float a = smoothstep(0.9, 0.97, v);
  if (a <= 0.0) { gl_FragColor = vec4(0.0); return; }
  // Deep blue shadows, saturated mid-tones, highlights near the paper white.
  float g = grey(photoAt(f));
  g *= g;
  vec3 c = g < 0.5 ? mix(vec3(0.03, 0.09, 0.24), vec3(0.12, 0.33, 0.6), g * 2.0) : mix(vec3(0.12, 0.33, 0.6), vec3(0.92, 0.94, 0.94), g * 2.0 - 1.0);
  c *= 1.0 - 0.45 * smoothstep(0.9, 0.97, v) * (1.0 - smoothstep(0.97, 1.1, v));
  gl_FragColor = vec4(c * a, a);
}`,
  // Specks (two cell sizes, one per cell at most), hairs and vertical scratches, in CSS pixels; each
  // has a hash, and scrolling in clears those under half the furthest scroll yet.
  dust: `float darkA = 0.0, whiteA = 0.0;
void add(float cover, float white, float share) {
  cover *= step(scroll * 0.5, share);
  if (white > 0.5) whiteA = max(whiteA, cover); else darkA = max(darkA, cover);
}
void specks(vec2 q, float cell, float chance, float seed) {
  vec2 id = floor(q / cell) + seed;
  if (hash(id) > chance) return;
  float r = mix(0.6, 2.6, pow(hash(id + 1.3), 2.0)) * (hash(id + 4.1) > 0.92 ? 2.2 : 1.0);
  vec2 c = (floor(q / cell) + 0.5) * cell + (vec2(hash(id + 2.7), hash(id + 3.9)) - 0.5) * (cell - 2.0 * r - 6.0);
  vec2 d = q - c;
  if (length(d) > r * 1.6 + 1.0) return;
  float edge = r * (1.0 + 0.4 * snoise(vec3(d / max(r, 1.0) * 0.9, hash(id) * 40.0)));
  add(1.0 - smoothstep(edge - 0.5, edge + 0.5, length(d)), step(0.35, hash(id + 5.3)), hash(id + 6.1));
}
void hair(vec2 q, float cell, float seed) {
  vec2 id = floor(q / cell) + seed;
  if (hash(id) > 0.5) return;
  float t = hash(id + 1.7) * 6.2832;
  vec2 d = mat2(cos(t), -sin(t), sin(t), cos(t)) * (q - (floor(q / cell) + 0.5) * cell);
  float len = mix(35.0, cell * 0.4, hash(id + 2.3));
  float y = (hash(id + 3.1) - 0.5) * 0.006 * d.x * d.x + 5.0 * sin(d.x * 0.06 + hash(id) * 20.0);
  float w = mix(0.2, 0.45, hash(id + 5.0));
  add((1.0 - smoothstep(w, w + 0.7, abs(d.y - y))) * (1.0 - smoothstep(len * 0.8, len, abs(d.x))), step(0.5, hash(id + 6.0)), hash(id + 7.7));
}
void main() {
  vec2 f = gl_FragCoord.xy, q = f / dpr;
  specks(q, 19.0, 0.45, 0.0);
  specks(q, 47.0, 0.75, 17.0);
  hair(q, 220.0, 31.0);
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    float x = hash(vec2(k, 9.1)) * size.x / dpr + 6.0 * snoise(vec3(q.y / 240.0, k, 1.0));
    add((1.0 - smoothstep(0.3, 1.0, abs(q.x - x))) * smoothstep(0.0, 0.3, snoise(vec3(q.y / 380.0, k * 3.7, 2.0)) + 0.1), step(0.4, hash(vec2(k, 2.2))), hash(vec2(k, 4.4)));
  }
  float a = max(darkA, whiteA);
  if (a <= 0.0) { gl_FragColor = vec4(0.0); return; }
  // Gone where the pointer has blown, past a noisy edge.
  a *= 0.92 * (1.0 - smoothstep(0.25, 0.5, texture2D(cleared, f / size).a + snoise(vec3(f / radius * 2.0, 0.0)) * 0.22));
  gl_FragColor = vec4((whiteA >= darkA ? vec3(0.96) : vec3(0.04)) * a, a);
}`,
  // A 45° dot screen in ink (#111) on the paper (#efefef): each cell's dot sized by the photo's grey
  // at its centre, coarse (16 CSS px on a 1200 px tall photo) as the photo enters and fine (5 px)
  // scrolled in. Under the
  // pointer's blob the dots blur and fade into the photo.
  halftone: `void main() {
  vec2 f = gl_FragCoord.xy;
  float m = blob(f, fade * 1.15);
  float a = 1.0 - m;
  if (a <= 0.0) { gl_FragColor = vec4(0.0); return; }
  // Finer on a phone's smaller photo, so the figure still reads.
  float cell = mix(16.0, 5.0, scroll) * clamp(min(size.x, size.y) / dpr / 1200.0, 0.45, 1.0) * dpr;
  mat2 rot = mat2(0.7071, 0.7071, -0.7071, 0.7071);
  vec2 g = rot * f / cell;
  float ink = 1.0 - grey(photoAt((floor(g) + 0.5) * rot * cell));
  // Dot area follows the ink until neighbours touch (r 0.5), then the white corners close.
  float r = ink < 0.785 ? sqrt(ink / 3.1416) : mix(0.5, 0.71, (ink - 0.785) / 0.215), aa = 1.0 / cell + m * 0.5;
  float cover = (1.0 - smoothstep(r - aa, r + aa, length(fract(g) - 0.5))) * (0.9 + 0.1 * snoise(vec3(f / dpr / 2.5, 1.0)));
  gl_FragColor = vec4(mix(vec3(0.937), vec3(0.067), cover) * a, a);
}`,
  // Each ripple is a ring group travelling out from where it was born, pushing the photo along the
  // radius and shading its slopes, fading to nothing by 2 s.
  ripple: `void main() {
  vec2 f = gl_FragCoord.xy;
  vec2 offset = vec2(0.0);
  float env = 0.0, shade = 0.0, wave = radius * 0.22;
  for (int i = 0; i < ${TRAIL}; i++) {
    float age = trail[i].z;
    if (age >= 2.0) continue;
    vec2 d = f - trail[i].xy;
    float l = length(d) + 0.001;
    float x = l - age * radius * 1.1;
    // A sharp leading ring and a longer train of rings behind it, back to the centre.
    float k = exp(-x * x / (wave * wave * (x < 0.0 ? 5.0 : 1.0))) * pow(1.0 - age / 2.0, 2.0);
    offset += d / l * sin(x / wave * 6.2832) * k;
    shade += cos(x / wave * 6.2832) * k;
    env += k;
  }
  if (env < 0.003) { gl_FragColor = vec4(0.0); return; }
  float a = clamp(env * 20.0, 0.0, 1.0);
  gl_FragColor = vec4(photoAt(f + offset * 10.0 * dpr) * (1.0 + shade * 0.15) * a, a);
}`,
  // Only the grass moves. Its mask: the grass traced on the photo (all of it below the horizon, the
  // legs cut out along their outline; paintGrass), minus the poem's box. Inside it the photo is displaced by
  // gusts sweeping sideways (noise in ground coordinates, so perspective shrinks them toward the
  // horizon) times a per-blade flutter, a few pixels at 1440 px, more near the camera; the pointer's
  // gusts (trail pairs: origin and age, direction and width) travel across the field and fade by 2.5 s.
  wind: `void main() {
  vec2 f = gl_FragCoord.xy, uv = f / size;
  float v = 1.0 - uv.y;
  float m = texture2D(cleared, uv).a;
  m *= smoothstep(0.0, 40.0 * dpr, poemDistance(f));
  if (m <= 0.0) { gl_FragColor = vec4(0.0); return; }
  float k = size.x / 1440.0, near = smoothstep(0.63, 1.0, v);
  float d = max(v - 0.6, 0.03);
  vec2 ground = vec2((uv.x - 0.5) * size.x / size.y / d, 1.0 / d);
  float gust = snoise(vec3(ground.x * 0.22 - time * 0.45, ground.y * 0.3, time * 0.12)) * 0.5 + 0.5;
  float bladeW = mix(2.5, 14.0, near) * k;
  float blade = snoise(vec3(f.x / bladeW, f.y / (bladeW * 4.0), time * 1.1));
  vec2 push = vec2(0.0);
  float front = radius * 0.7;
  for (int i = 0; i < ${TRAIL / 2}; i++) {
    vec3 g = trail[i * 2], dir = trail[i * 2 + 1];
    if (g.z >= 2.5) continue;
    vec2 r = f - g.xy;
    float along = dot(r, dir.xy) - g.z * size.x * 0.42, across = dot(r, vec2(-dir.y, dir.x));
    push += dir.xy * exp(-along * along / (front * front * (along < 0.0 ? 4.0 : 1.0)) - across * across / (dir.z * dir.z)) * pow(1.0 - g.z / 2.5, 2.0) * smoothstep(0.0, 0.2, g.z);
  }
  float amp = mix(0.8, 3.5, near) * k;
  vec2 offset = vec2(amp * (0.25 + 0.75 * gust) * (0.75 + 0.35 * blade), 0.0);
  offset += push * mix(1.5, 6.0, near) * k * (0.8 + 0.3 * blade);
  offset.y -= abs(offset.x) * 0.2;
  float a = clamp(m * 3.0, 0.0, 1.0);
  gl_FragColor = vec4(photoAt(f - offset * m) * a, a);
}`,
  // The print under safelight: flatter and darker, neutral grey. The light pool (trail points, each
  // fading over 2 s once the pointer moves on, with one noise edge like a dodging hand) and the
  // scroll-in exposure restore the photo itself; where fully lit the canvas is clear and the
  // full-resolution <img> shows. The poem's box stays dodged, a little lighter than the photo.
  enlarger: `void main() {
  vec2 f = gl_FragCoord.xy;
  vec3 c = photoAt(f);
  float light = sin(3.14159 * clamp(sweep, 0.0, 1.0)) * 0.9;
  float n = snoise(vec3(f / radius * 1.4, time * 0.3)) * 0.6 + snoise(vec3(f / radius * 3.5, time * 0.45 + 4.0)) * 0.25;
  for (int i = 0; i < ${TRAIL}; i++) {
    if (trail[i].z <= 0.001) continue;
    float r = length(f - trail[i].xy) / (radius * 1.3) + n * 0.16;
    light = max(light, trail[i].z * (1.0 - smoothstep(0.35, 1.0, r)));
  }
  light = clamp(light, 0.0, 1.0);
  float dist = poemDistance(f);
  // Its edge wobbles slowly, like the hand holding back the light.
  float wobble = snoise(vec3(f / radius * 0.8, time * 0.1));
  float zone = 1.0 - smoothstep(0.0, 120.0 * dpr, max(dist + wobble * 40.0 * dpr * min(dist / (20.0 * dpr), 1.0), 0.0));
  vec3 target = mix(mix(0.07 + c * 0.66, c, light), c + (1.0 - c) * 0.1, zone);
  float a = 1.0 - light * (1.0 - zone);
  // Premultiplied over the <img>: target = colour + img * (1 - a), and the texture stands for the img.
  gl_FragColor = vec4(max(target - c * (1.0 - a), 0.0), a);
}`,
};

/** Starts `effect` over `img` inside `hero`; returns the function that stops it and frees every GL
    resource. Does nothing (the plain image shows) where WebGL isn't available. */
export function mountAboutHero(hero: HTMLElement, img: HTMLImageElement, effect: AboutEffect = ABOUT_EFFECT): () => void {
  const canvas = document.createElement('canvas');
  canvas.className = 'about-hero-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const options: WebGLContextAttributes = { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' };
  const gl2 = canvas.getContext('webgl2', options);
  const gl = gl2 ?? canvas.getContext('webgl', options);
  if (!gl) return () => {};

  const shader = (type: number, source: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, source); gl.compileShader(s); return s; };
  const fragment = effect === 'negative-invert' ? FRAGMENTS.negative : FRAGMENTS[effect];
  const vs = shader(gl.VERTEX_SHADER, VERTEX), fs = shader(gl.FRAGMENT_SHADER, COMMON + fragment);
  const program = gl.createProgram()!;
  gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (import.meta.env.DEV) console.error(gl.getShaderInfoLog(fs));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    // A device that can't compile an effect gets the lens instead.
    return effect === 'lens' ? () => {} : mountAboutHero(hero, img, 'lens');
  }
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
  const u = {
    size: at('size'), center: at('center'), radius: at('radius'), fade: at('fade'), activity: at('activity'), time: at('time'),
    dpr: at('dpr'), invert: at('invert'), scroll: at('scroll'), sweep: at('sweep'), source: at('source'), trail: at('trail'), protect: at('protect'),
  };
  const poem = hero.querySelector('.about-poem');
  gl.uniform1i(at('cleared'), 1);
  // The dust's blown-away mask (soft white strokes) or the wind's grass, a small 2D canvas sampled on unit 1.
  const blown = effect === 'dust' || effect === 'wind' ? document.createElement('canvas').getContext('2d') : null;
  const blownTexture = blown && gl.createTexture();
  let blownFrom: { x: number; y: number } | null = null, blownDirty = true, peak = 0;
  // The ripples: CSS pixels and birth time; a new one (or a wind gust) each time the pointer travels far enough.
  const ripples: { x: number; y: number; t: number }[] = [];
  let rippleFrom: { x: number; y: number } | null = null;
  // The wind's gusts: origin and direction in CSS pixels, birth time, width across their path.
  const gusts: { x: number; y: number; dx: number; dy: number; t: number; width: number }[] = [];

  // The pointer, in CSS pixels over the image, eases toward the target on a damped spring.
  const pos = { x: 0, y: 0, vx: 0, vy: 0, fade: 0, activity: 0 };
  const target = { x: 0, y: 0, shown: 0 };
  // The leak's entry point on the nearest visible edge (eased, so it doesn't jump between edges).
  const source = { x: 0, y: 0 };
  // The burn's trail: CSS pixels and heat, the newest last.
  const trail: { x: number; y: number; heat: number }[] = [];
  const trailData = new Float32Array(TRAIL * 3);
  let raf = 0, visible = false, ready = false, last = 0, disposed = false, dpr = 1, moved = 0, sweepStart = -1, armed = true;
  const start = performance.now();
  const setTarget = (x: number, y: number) => {
    const r = img.getBoundingClientRect();
    const nx = x - r.left, ny = y - r.top;
    if (nx !== target.x || ny !== target.y) moved = performance.now();
    target.x = nx; target.y = ny; target.shown = 1;
    // A hidden mask appears where the pointer is rather than sliding in from where it left.
    if (pos.fade === 0 && pos.activity === 0) Object.assign(pos, { x: nx, y: ny, vx: 0, vy: 0 });
  };
  const onPointer = (event: PointerEvent) => setTarget(event.clientX, event.clientY);
  // Touch keeps moving the mask while the page scrolls under the finger (pointer events stop then).
  const onTouch = (event: TouchEvent) => { const t = event.touches[0]; if (t) setTarget(t.clientX, t.clientY); };
  const onLeave = (event: PointerEvent) => { if (event.pointerType !== 'touch') { target.shown = 0; blownFrom = rippleFrom = null; } };
  const onRelease = () => { target.shown = 0; blownFrom = rippleFrom = null; };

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
    // The negative's blob grows while the pointer moves and shrinks slowly (about 3 s) once it rests.
    pos.activity = target.shown && now - moved < 150 ? Math.min(1, pos.activity + 0.08 * dt) : Math.max(0, pos.activity - 0.006 * dt);
    const w = img.clientWidth, h = img.clientHeight;
    const radius = Math.max(64, Math.min(w, h) * 0.18);
    const rect = img.getBoundingClientRect();
    let reach: number | null = null;
    if (effect === 'burn' || effect === 'enlarger') {
      // The newest point heats up while the pointer is on the photo; the rest heal in 1.5 s (the
      // burn) or fade back under the safelight in 2 s (the enlarger's light).
      const newest = trail[trail.length - 1];
      if (target.shown && (!newest || Math.hypot(pos.x - newest.x, pos.y - newest.y) > radius * 0.2)) {
        if (trail.length === TRAIL) trail.splice(trail.indexOf(trail.reduce((a, b) => (b.heat < a.heat ? b : a))), 1);
        trail.push({ x: pos.x, y: pos.y, heat: 0.4 });
      }
      const heal = effect === 'burn' ? 90 : 120;
      trail.forEach((point, n) => { point.heat = n === trail.length - 1 && target.shown ? Math.min(1, point.heat + 0.03 * dt) : Math.max(0, point.heat - dt / heal); });
      trailData.fill(0);
      trail.forEach((point, n) => trailData.set([point.x * dpr, canvas.height - point.y * dpr, point.heat], n * 3));
      if (effect === 'burn') reach = trail.reduce((far, point) => (point.heat > 0 ? Math.max(far, Math.hypot(point.x - pos.x, point.y - pos.y) + radius * 1.2) : far), 0);
      // Scrolling in raises a short exposure over the whole print.
      else if (armed && rect.top < innerHeight * 0.7) { armed = false; sweepStart = now; }
    } else if (effect === 'wind') {
      // A gust each time the pointer travels far enough, heading its way; one from the left on scrolling in.
      if (target.shown && rippleFrom) {
        const dx = target.x - rippleFrom.x, dy = target.y - rippleFrom.y, l = Math.hypot(dx, dy);
        if (l > radius * 0.3) { gusts.push({ x: target.x, y: target.y, dx: dx / l, dy: dy / l, t: now, width: radius * 1.5 }); rippleFrom = { x: target.x, y: target.y }; }
      } else if (target.shown) rippleFrom = { x: target.x, y: target.y };
      if (armed && rect.top < innerHeight * 0.7) { armed = false; gusts.push({ x: 0, y: h * 0.82, dx: 1, dy: 0, t: now, width: h }); }
      while (gusts.length > TRAIL / 2 || (gusts.length && now - gusts[0].t > 2500)) gusts.shift();
      for (let n = 0; n < TRAIL / 2; n++) {
        const g = gusts[n];
        trailData.set(g ? [g.x * dpr, canvas.height - g.y * dpr, (now - g.t) / 1000, g.dx, -g.dy, g.width * dpr] : [0, 0, 99, 1, 0, 1], n * 6);
      }
    } else if (effect === 'leak') {
      // The nearest edge of the part of the photo on screen (phones crop it).
      const box = hero.getBoundingClientRect();
      const left = Math.max(rect.left, box.left, 0) - rect.left, right = Math.min(rect.right, box.right, innerWidth) - rect.left;
      const top = Math.max(rect.top, box.top, 0) - rect.top, bottom = Math.min(rect.bottom, box.bottom, innerHeight) - rect.top;
      const edges = [[pos.x - left, left, pos.y], [right - pos.x, right, pos.y], [pos.y - top, pos.x, top], [bottom - pos.y, pos.x, bottom]];
      const [, sx, sy] = edges.reduce((a, b) => (b[0] < a[0] ? b : a));
      const k = pos.fade < 0.05 ? 1 : 0.06 * dt;
      source.x += (sx - source.x) * k; source.y += (sy - source.y) * k;
      if (armed && rect.top < innerHeight * 0.7) { armed = false; sweepStart = now; }
    } else if (effect === 'dust' && blown) {
      // Paint the eased pointer's path since the last frame in steps, so fast moves leave no gaps.
      const k = blown.canvas.width / w;
      if (target.shown && pos.fade > 0.5) {
        const from = blownFrom ?? pos, steps = Math.max(1, Math.ceil(Math.hypot(pos.x - from.x, pos.y - from.y) / (radius * 0.15)));
        for (let i = 1; i <= steps; i++) {
          const x = (from.x + (pos.x - from.x) * i / steps) * k, y = (from.y + (pos.y - from.y) * i / steps) * k;
          const brush = blown.createRadialGradient(x, y, 0, x, y, radius * 0.75 * k);
          brush.addColorStop(0, 'rgba(255,255,255,0.35)'); brush.addColorStop(1, 'rgba(255,255,255,0)');
          blown.fillStyle = brush; blown.fillRect(x - radius * k, y - radius * k, radius * 2 * k, radius * 2 * k);
        }
        blownFrom = { x: pos.x, y: pos.y }; blownDirty = true;
      }
    } else if (effect === 'ripple') {
      if (target.shown && (!rippleFrom || Math.hypot(target.x - rippleFrom.x, target.y - rippleFrom.y) > radius * 0.3)) {
        rippleFrom = { x: target.x, y: target.y };
        if (ripples.length === TRAIL) ripples.shift();
        ripples.push({ x: target.x, y: target.y, t: now });
      }
      while (ripples.length && now - ripples[0].t > 2000) ripples.shift();
      for (let n = 0; n < TRAIL; n++) {
        const ripple = ripples[n];
        trailData.set(ripple ? [ripple.x * dpr, canvas.height - ripple.y * dpr, (now - ripple.t) / 1000] : [0, 0, 99], n * 3);
      }
    } else if (effect === 'lens') reach = radius;
    else if (effect === 'negative-invert') reach = radius * pos.activity * 1.4;
    if (blown && blownDirty) {
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, blown.canvas);
      gl.activeTexture(gl.TEXTURE0);
      blownDirty = false;
    }
    const sweep = sweepStart < 0 ? 0 : Math.min(1, (now - sweepStart) / 1800);
    // The poem's box (its attribution included) on the canvas, with a 24 px margin.
    const box = canvas.getBoundingClientRect(), text = poem?.getBoundingClientRect(), kx = canvas.width / (box.width || 1);
    if (text) gl.uniform4f(u.protect, (text.left - box.left - 24) * kx, canvas.height - (text.bottom - box.top + 24) * kx, (text.right - box.left + 24) * kx, canvas.height - (text.top - box.top - 24) * kx);
    else gl.uniform4f(u.protect, -1, -1, -1, -1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(u.size, canvas.width, canvas.height);
    gl.uniform2f(u.center, pos.x * dpr, canvas.height - pos.y * dpr);
    gl.uniform1f(u.radius, radius * dpr);
    gl.uniform1f(u.fade, pos.fade);
    gl.uniform1f(u.activity, pos.activity);
    gl.uniform1f(u.time, (now - start) / 1000);
    gl.uniform1f(u.dpr, dpr);
    gl.uniform1f(u.invert, effect === 'negative-invert' ? 1 : 0);
    const scrolled = Math.min(1, Math.max(0, 1 - rect.top / (innerHeight * 0.85)));
    peak = Math.max(peak, scrolled);
    gl.uniform1f(u.scroll, effect === 'dust' ? peak : scrolled);
    gl.uniform1f(u.sweep, sweep);
    gl.uniform2f(u.source, source.x * dpr, canvas.height - source.y * dpr);
    gl.uniform3fv(u.trail, trailData);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // For the scripted checks: the mask's centre and how far from it anything can be drawn (none
    // when the effect draws over the whole photo).
    if (import.meta.env.DEV) Object.assign(window, { aboutHeroFrames: ((window as { aboutHeroFrames?: number }).aboutHeroFrames ?? 0) + 1, aboutHeroLens: pos.fade || pos.activity || reach ? { x: pos.x, y: pos.y, radius, reach } : null, aboutHeroSweep: sweep, aboutHeroEffect: effect, aboutHeroGusts: gusts.length });
  };
  // Only drawn while on screen; the leak's sweep plays again each time the photo scrolls back in.
  const run = () => {
    cancelAnimationFrame(raf); raf = 0; last = 0;
    if (visible && ready && !disposed) raf = requestAnimationFrame(frame);
  };
  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (!visible) armed = true; run(); });
  const sizer = new ResizeObserver(resize);
  const listeners = [['pointermove', onPointer], ['pointerdown', onPointer], ['pointerleave', onLeave], ['touchstart', onTouch], ['touchmove', onTouch], ['touchend', onRelease], ['touchcancel', onRelease]] as const;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    observer.disconnect(); sizer.disconnect();
    for (const [type, listener] of listeners) hero.removeEventListener(type, listener as EventListener);
    canvas.removeEventListener('webglcontextlost', dispose);
    gl.deleteTexture(texture); gl.deleteTexture(blownTexture); gl.deleteBuffer(buffer); gl.deleteProgram(program); gl.deleteShader(vs); gl.deleteShader(fs);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  };
  // On a lost context the canvas goes for good and the plain image shows.
  canvas.addEventListener('webglcontextlost', dispose);

  img.decode().catch(() => {}).then(() => {
    if (disposed || !img.naturalWidth) return;
    // The photo at its full decoded resolution, so the effect is as sharp as the <img>. WebGL 2 gets
    // mipmaps for the minified view; WebGL 1 has none for a non-power-of-two texture, so plain LINEAR.
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    if (gl2) gl2.generateMipmap(gl2.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropy && gl2) gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    if (blown) {
      // The grass mask at a quarter of the photo: 2–3 CSS px per texel, a soft enough edge.
      const side = effect === 'wind' ? 640 : 320;
      blown.canvas.width = side; blown.canvas.height = Math.round(side * img.naturalHeight / img.naturalWidth);
      if (effect === 'wind') {
        paintGrass(blown);
        if (import.meta.env.DEV) Object.assign(window, { aboutHeroGrass: { horizon: HORIZON, legs: LEGS } });
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, blownTexture);
      for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.activeTexture(gl.TEXTURE0);
    }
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
