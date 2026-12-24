import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import solid from 'vite-plugin-solid';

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
      for (const route of ['collections', 'about', 'amo', 'polaroids', ...photobooks.map((collection) => `collections/${collection.id}`)]) {
        mkdirSync(join(outDir, route), { recursive: true });
        copyFileSync(index, join(outDir, route, 'index.html'));
      }
    },
  };
}

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [solid(), preloadArtwork(), spaFallback()],
  build: {
    // Every browser with WebGL2 runs this; no lowering to older syntax.
    target: 'es2022',
    modulePreload: { polyfill: false },
    // three.js is in the main chunk: nothing draws without it. The strip light's lookup tables
    // (RectAreaLightUniformsLib) are the one chunk loaded on the side (scene.ts).
    chunkSizeWarningLimit: 900,
  },
});
