import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import solid from 'vite-plugin-solid';

// The gallery shows nothing until every case has its disc and cover, and the browser would learn
// of those files only once the script has run and fetched collection.json. A preload for each lets them
// download alongside the script. They go after the script and stylesheet tags, at the priority of
// images, so the script isn't starved by the requests queued ahead of it (on a slow connection it
// arrived after most of the artwork). The back inserts and booklet backs, seen only once a case is
// turned over or opened, are not preloaded: the scene loads them once the row is up (scene.ts,
// afterIntro), so they take no bandwidth from the row on a slow connection. type=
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
        const config = JSON.parse(readFileSync('public/albums/collection.json', 'utf8')) as { albums: Record<string, string | undefined>[] };
        // Phones (650 px and narrower; scene.ts, narrowWidth) load the small copies of the discs and
        // covers first and the full size once the row is up, so each is preloaded for its screens;
        // on phones only the first album's, though: sharing a slow connection with twenty images,
        // the script itself arrived late. The scene asks for the other albums' as soon as it runs,
        // the front's neighbours first (scene.ts, setAlbums).
        const media = (album: Record<string, string | undefined>, kind: string) =>
          kind.endsWith('Small') ? '(max-width: 650px)' : album[`${kind}Small`] ? '(min-width: 651px)' : undefined;
        const links = (kinds: string[], albums = config.albums) => albums.flatMap((album) => kinds.flatMap((kind) => {
          const path = album[kind];
          if (!path) return [];
          const screens = media(album, kind);
          // Paths are relative to the album's folder; the href from the site's base, since the page
          // is served at every path (/collection/<id>, /about…).
          const href = `${base.replace(/\/$/, '')}${new URL(path, `file:///albums/${album.id}/`).pathname}`;
          return [{ tag: 'link', attrs: { rel: 'preload', as: 'image', href, type: `image/${href.split('.').pop()}`, ...(screens ? { media: screens } : {}) }, injectTo: 'head' as const }];
        }));
        const tables = Object.keys(bundle ?? {}).find((file) => /RectAreaLightUniformsLib/.test(file));
        return [
          ...(tables ? [{ tag: 'link', attrs: { rel: 'modulepreload', href: `${base}${tables}`, crossorigin: true }, injectTo: 'head' as const }] : []),
          ...links(['discSmall', 'coverSmall'], config.albums.slice(0, 1)),
          ...links(['disc', 'cover']),
        ];
      },
    },
  };
}

// bajoelencuadre: every view has its own path (/collection/<id>, /about, /polaroids), so asset URLs
// start from the site's base: '/' at the root of a domain, or BASE_PATH (e.g. BASE_PATH=/repo/ for a
// GitHub Pages project site). GitHub Pages has no single-page fallback, so the build also copies
// index.html to 404.html: a link straight to a view gets the page, which reads the path.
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
      if (existsSync(index)) copyFileSync(index, join(outDir, '404.html'));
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
