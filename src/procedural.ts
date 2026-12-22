// LeafThrough's paper grain as a pure function of its parameters. The scene has it generated in a
// worker (procedural.worker.ts), so making it doesn't hold the page while the loading screen is up,
// and runs it here where workers aren't available.

export interface ProceduralParams {
  // Side of the grain, in pixels (GRAIN_SIZE).
  grainSize: number;
}

export interface ProceduralMaps {
  // Greyscale paper grain as RGBA pixels, grainSize square.
  grain: Uint8ClampedArray<ArrayBuffer>;
}

// LeafThrough's built-in paper grain, drawn once for all the photobooks. The library draws it afresh
// for each magazine (78 ms each, 0.8 s of the start for ten cases); handed a canvas, it only wraps
// it in a texture. The same steps and seed as its createPaperPattern (0.1.6), so the paper looks
// as it did.
export const GRAIN_SIZE = 384;
const GRAIN_KERNEL = [[1, 0.108, -0.049, 0.022], [0.131, 0.016, -0.014, 0.008], [-0.039, -0.018, 0, 0.009], [0.021, 0.005, 0.004, 0.009]];
const GRAIN_CLOUD = 0.07;
const GRAIN_CLOUD_PERIOD = 32;
const GRAIN_LEVELS = [[0, 0.537], [0.001, 0.624], [0.01, 0.675], [0.05, 0.714], [0.1, 0.733], [0.25, 0.761], [0.5, 0.788], [0.75, 0.816], [0.9, 0.835], [0.95, 0.847], [0.99, 0.867], [0.999, 0.89], [1, 0.914]];
function paperGrain(size: number) {
  let seed = 7;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  // Gaussian specks, softened by a small kernel.
  const noise = new Float32Array(size * size);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const at = (x: number, y: number) => noise[((y + size) % size) * size + ((x + size) % size)];
  const reach = GRAIN_KERNEL.length - 1;
  const grain = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (let dy = -reach; dy <= reach; dy++) {
        const row = GRAIN_KERNEL[Math.abs(dy)];
        for (let dx = -reach; dx <= reach; dx++) v += row[Math.abs(dx)] * at(x + dx, y + dy);
      }
      grain[y * size + x] = v;
    }
  }
  // A slow clouding: periodic value noise.
  const period = GRAIN_CLOUD_PERIOD;
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = random();
  const cell = (x: number, y: number) => grid[(((y % period) + period) % period) * period + (((x % period) + period) % period)];
  const cloudAt = (x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = cell(xi, yi) + (cell(xi + 1, yi) - cell(xi, yi)) * sx;
    const b = cell(xi, yi + 1) + (cell(xi + 1, yi + 1) - cell(xi, yi + 1)) * sx;
    return a + (b - a) * sy;
  };
  const cloud = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) cloud[y * size + x] = cloudAt((x / size) * period, (y / size) * period);
  }
  const spread = (values: Float32Array) => {
    let mean = 0;
    for (const v of values) mean += v;
    mean /= values.length;
    let variance = 0;
    for (const v of values) variance += (v - mean) ** 2;
    return Math.sqrt(variance / values.length) || 1;
  };
  const cloudScale = (GRAIN_CLOUD * spread(grain)) / spread(cloud);
  for (let i = 0; i < grain.length; i++) grain[i] += cloud[i] * cloudScale;
  // Grey by rank, through the fixed levels, so only the brightest specks stand out.
  const order = Array.from(grain.keys()).sort((a, b) => grain[a] - grain[b]);
  const pixels = new Uint8ClampedArray(size * size * 4);
  let level = 1;
  order.forEach((pixel, rank) => {
    const share = rank / (order.length - 1);
    while (GRAIN_LEVELS[level][0] < share) level++;
    const [fromShare, from] = GRAIN_LEVELS[level - 1];
    const [toShare, to] = GRAIN_LEVELS[level];
    const g = Math.round(255 * (from + ((to - from) * (share - fromShare)) / (toShare - fromShare)));
    const o = pixel * 4;
    pixels[o] = pixels[o + 1] = pixels[o + 2] = g;
    pixels[o + 3] = 255;
  });
  return pixels;
}

export function generateProcedural(params: ProceduralParams): ProceduralMaps {
  return { grain: paperGrain(params.grainSize) };
}

// The maps' buffers, to hand over rather than copy.
export const transferables = (maps: ProceduralMaps): Transferable[] => [maps.grain.buffer];
