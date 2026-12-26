import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import solid from 'vite-plugin-solid';
import { cms } from './scripts/cms/plugin';

// The gallery shows nothing until every photobook has its cover, and the browser would learn of those
// files only once the script has run and fetched collection.json. A preload for each lets them
// download alongside the script. They go after the script and stylesheet tags, at the priority of
// images, so the script isn't starved by the requests queued ahead of it (on a slow connection it
// arrived after most of the artwork). The photobook backs, seen only once a photobook is turned over or
// opened, are not preloaded: the scene loads them then (scene.ts, loadPhotobookBack), so they take no
// bandwidth from the row on a slow connection. type=
// names the format, so a browser without AVIF skips them and loads the .webp twins collection.ts
// points it at instead. The strip light's lookup tables, a chunk the script imports once it runs, are
// preloaded too, so they come with the script rather than after it.
function preloadArtwork(): Plugin {
  let base = '/';
  return {
    name: 'preload-artwork',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const config = JSON.parse(readFileSync('public/collections/collection.json', 'utf8')) as { collections: Record<string, string | undefined>[] };
        // Phones (650 px and narrower; scene.ts, narrowWidth) load the small copies of the covers
        // first and the full size once the row is up, so each is preloaded for its screens;
        // on phones only the first collection's, though: sharing a slow connection with twenty images,
        // the script itself arrived late. The scene asks for the other collections' as soon as it runs,
        // the front's neighbours first (scene.ts, setCollections).
        const media = (collection: Record<string, string | undefined>, kind: string) =>
          kind.endsWith('Small') ? '(max-width: 650px)' : collection[`${kind}Small`] ? '(min-width: 651px)' : undefined;
        const links = (kinds: string[], collections = config.collections) => collections.flatMap((collection) => kinds.flatMap((kind) => {
          const path = collection[kind];
          if (!path) return [];
          const screens = media(collection, kind);
          // Paths are relative to the collection's folder; the href from the site's base, since the page
          // is served at every path (/collections/<id>, /about…).
          const href = `${base.replace(/\/$/, '')}${new URL(path, `file:///collections/${collection.id}/`).pathname}`;
          return [{ tag: 'link', attrs: { rel: 'preload', as: 'image', href, type: `image/${href.split('.').pop()}`, ...(screens ? { media: screens } : {}) }, injectTo: 'head' as const }];
        }));
        const tables = Object.keys(bundle ?? {}).find((file) => /RectAreaLightUniformsLib/.test(file));
        return [
          ...(tables ? [{ tag: 'link', attrs: { rel: 'modulepreload', href: `${base}${tables}`, crossorigin: true }, injectTo: 'head' as const }] : []),
          ...links(['coverSmall'], config.collections.slice(0, 1)),
          ...links(['cover']),
        ];
      },
    },
  };
}

// bajoelencuadre: every view has its own path (/collections/<id>, /amo, /about, /polaroids), so asset URLs
// start from the site's base: '/' at the root of a domain, or BASE_PATH (e.g. BASE_PATH=/repo/ for a
// GitHub Pages project site). GitHub Pages has no single-page fallback, so the build copies
// index.html into a folder for every view (collections/<id>/index.html, amo/index.html…), so a link
// straight to one answers 200 (Pages redirects /amo to /amo/, and the page drops the slash,
// moveLegacyLinks), and to 404.html for any other path (the older /collection/<id> links), which
// gets the page too, with a 404.
function spaFallback(): Plugin {
  let outDir = 'dist';
  return {
    name: 'spa-fallback',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const index = join(outDir, 'index.html');
      if (!existsSync(index)) return;
      copyFileSync(index, join(outDir, '404.html'));
      // The views' paths (collection.ts, collectionPath): a photobook's under /collections, the letter's /amo
      // and the frame's /about.
      const { collections } = JSON.parse(readFileSync('public/collections/collection.json', 'utf8')) as { collections: { id: string; kind?: string }[] };
      const photobooks = collections.filter((collection) => collection.kind !== 'letter' && collection.kind !== 'about-frame');
      const polaroids = shownPolaroids(() => {}).map((photo) => `polaroids/${photo.id}`);
      for (const route of ['collections', 'about', 'amo', 'polaroids', ...polaroids, ...photobooks.map((collection) => `collections/${collection.id}`)]) {
        mkdirSync(join(outDir, route), { recursive: true });
        copyFileSync(index, join(outDir, route, 'index.html'));
      }
    },
  };
}

// The Polaroids page's photos: every file dropped into public/polaroids named YYYY-name (jpg, png,
// webp or avif; 2025-juan-y-ana.jpg is «Juan y Ana», 2025), ordered by year then name, is the
// module virtual:polaroids (src/virtual.d.ts). The page draws them at two sizes, as AVIF with a WebP
// twin, made with sharp: on request in development (kept in memory), into dist/polaroids/img/ by the
// build, which leaves the originals out. Adding, removing or replacing a file (or changing collection.json's
// `polaroids`) reloads the site's pages in development, not the CMS's /admin/. A file named otherwise is left
// out with a warning.
const polaroidsDir = resolve('public/polaroids');
const polaroidName = /^(\d{4})-([\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*)\.(jpe?g|png|webp|avif)$/iu;
const polaroidWidths = [480, 1200];
// Lower-case inside a name, as Spanish writes them: «Juan y Ana», «María de la Paz».
const smallWords = new Set(['y', 'e', 'o', 'u', 'de', 'del', 'la', 'las', 'el', 'los', 'da', 'di', 'van', 'von']);
export type PolaroidFile = { id: string; year: number; name: string; file: string };
// Every photo in the folder (dir: the CMS passes its copy's), hidden or not.
export function scanPolaroids(warn: (message: string) => void, dir = polaroidsDir): PolaroidFile[] {
  const files = existsSync(dir) ? readdirSync(dir) : [];
  const photos: PolaroidFile[] = [];
  for (const file of files) {
    if (file === 'README.md' || file.startsWith('.') || statSync(join(dir, file)).isDirectory()) continue;
    const match = file.normalize('NFC').match(polaroidName);
    if (!match) { warn(`polaroids: ${file} left out; name it year-name, e.g. 2024-maria.jpg (jpg, png, webp or avif)`); continue; }
    const id = `${match[1]}-${match[2].toLowerCase()}`;
    if (photos.some((photo) => photo.id === id)) { warn(`polaroids: ${file} left out; ${id} is already another file`); continue; }
    const name = match[2].toLowerCase().split('-').map((word, i) => (i && smallWords.has(word) ? word : word[0].toUpperCase() + word.slice(1))).join(' ');
    photos.push({ id, year: Number(match[1]), name, file });
  }
  return photos.sort((a, b) => a.year - b.year || a.name.localeCompare(b.name, 'es') || a.id.localeCompare(b.id));
}
// The photos the page shows: all but those the CMS hid (`polaroids.hidden` in collection.json, by id).
export function shownPolaroids(warn: (message: string) => void, dir = polaroidsDir, catalogPath = 'public/collections/collection.json') {
  const config = JSON.parse(readFileSync(catalogPath, 'utf8')) as { polaroids?: { hidden?: string[] } };
  const hidden = new Set(config.polaroids?.hidden ?? []);
  return scanPolaroids(warn, dir).filter((photo) => !hidden.has(photo.id));
}
async function polaroidImage(file: string, width: number, format: 'avif' | 'webp') {
  const { default: sharp } = await import('sharp');
  // From a buffer: sharp keeps a file it opened by name open, and Windows then can't remove it.
  const image = sharp(readFileSync(join(polaroidsDir, file))).rotate().resize({ width, withoutEnlargement: true });
  return (format === 'avif' ? image.avif({ quality: 55 }) : image.webp({ quality: 80 })).toBuffer();
}
function polaroids(): Plugin {
  const id = 'virtual:polaroids';
  let base = '/';
  let outDir = '';
  let serve = false;
  let warn = (message: string) => console.warn(message);
  const images = new Map<string, Promise<Buffer>>();
  const url = (photo: PolaroidFile, width: number, format: string) => `${base}polaroids/img/${photo.id}-${width}.${format}`;
  return {
    name: 'polaroids',
    configResolved(config) {
      base = config.base;
      if (config.command === 'build') outDir = config.build.outDir;
      serve = config.command === 'serve';
      warn = (message) => config.logger.warn(message);
    },
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load(module) {
      if (module !== `\0${id}`) return;
      const photos = shownPolaroids(warn).map((photo) => ({
        id: photo.id, year: photo.year, name: photo.name,
        avif: polaroidWidths.map((width) => `${url(photo, width, 'avif')} ${width}w`).join(', '),
        webp: polaroidWidths.map((width) => `${url(photo, width, 'webp')} ${width}w`).join(', '),
        src: url(photo, polaroidWidths[0], 'webp'),
        large: url(photo, polaroidWidths.at(-1)!, 'webp'),
      }));
      // In development only the pages that loaded the list (the site's) reload on a change, never /admin/ mid-edit.
      const reload = serve ? "\nif (import.meta.hot) import.meta.hot.on('polaroids:changed', () => location.reload());" : '';
      return `export default ${JSON.stringify(photos)};${reload}`;
    },
    configureServer(server) {
      const catalogPath = resolve('public/collections/collection.json');
      const polaroidsField = () => { try { return JSON.stringify(JSON.parse(readFileSync(catalogPath, 'utf8')).polaroids); } catch { return null; } };
      let lastField = polaroidsField();
      server.watcher.add(polaroidsDir);
      server.watcher.on('all', (_event, path) => {
        // collection.json too, when its `polaroids` (the hidden ones, the switch) changed; any other edit is not ours.
        if (resolve(path) === catalogPath) {
          const field = polaroidsField();
          if (field === null || field === lastField) return;
          lastField = field;
        } else if (resolve(path, '..') !== polaroidsDir) return;
        images.clear();
        const module = server.moduleGraph.getModuleById(`\0${id}`);
        if (module) server.moduleGraph.invalidateModule(module);
        server.ws.send({ type: 'custom', event: 'polaroids:changed' });
      });
      server.middlewares.use((request, response, next) => {
        const match = request.url?.split('?')[0].match(/\/polaroids\/img\/(.+)-(\d+)\.(avif|webp)$/);
        const photo = match && shownPolaroids(() => {}).find((item) => item.id === decodeURIComponent(match[1]));
        if (!match || !photo || !polaroidWidths.includes(Number(match[2]))) return next();
        const key = match[0];
        if (!images.has(key)) images.set(key, polaroidImage(photo.file, Number(match[2]), match[3] as 'avif' | 'webp'));
        images.get(key)!.then((buffer) => {
          response.setHeader('Content-Type', `image/${match[3]}`);
          response.end(buffer);
        }, (error: Error) => {
          images.delete(key);
          next(error);
        });
      });
    },
    async generateBundle() {
      for (const photo of shownPolaroids(() => {})) {
        for (const width of polaroidWidths) for (const format of ['avif', 'webp'] as const) {
          this.emitFile({ type: 'asset', fileName: `polaroids/img/${photo.id}-${width}.${format}`, source: await polaroidImage(photo.file, width, format) });
        }
      }
    },
    // Vite copies public/ whole; the originals are drawn from their copies only, and a hidden one's is
    // removed too (scanPolaroids, not shownPolaroids), so it never goes online.
    closeBundle() {
      if (outDir) for (const photo of scanPolaroids(() => {})) rmSync(join(outDir, 'polaroids', photo.file), { force: true });
    },
  };
}

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  // cms: the local panel at /admin/ and its API (dev server only; scripts/cms/plugin.ts).
  plugins: [solid(), preloadArtwork(), spaFallback(), polaroids(), cms({ scanPolaroids })],
  build: {
    // Every browser with WebGL2 runs this; no lowering to older syntax.
    target: 'es2022',
    modulePreload: { polyfill: false },
    // three.js is in the main chunk: nothing draws without it. The strip light's lookup tables
    // (RectAreaLightUniformsLib) are the one chunk loaded on the side (scene.ts).
    chunkSizeWarningLimit: 900,
  },
});
