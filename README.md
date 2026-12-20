# bajoelencuadre

Portfolio de fotografía analógica de Diego Bajo. Cada colección es un librillo en 3D: se pasa por la
fila, se abre al pulsarlo y se hojea. Las fotos verticales ocupan una página y las horizontales, las dos.

Hecho con three.js, Solid y Vite; los librillos pasan sus páginas con
[LeafThrough](https://github.com/dmtrbrl/leafthrough).

## Origen y licencia

Este proyecto parte de [Discography](https://github.com/dmtrbrl/discography), de Dmytro Barylo, y se
publica bajo la misma licencia, [PolyForm Noncommercial 1.0.0](LICENSE.md): uso no comercial, con su
aviso obligatorio:

Required Notice: Copyright (c) 2026 Dmytro Barylo (https://github.com/dmtrbrl/discography)

Las fotografías son de Diego Bajo. Las fuentes de `public/fonts/` tienen sus propias licencias (ver
`public/fonts/README.md`). La documentación técnica de abajo viene de la versión original: su
reproductor, el disco y el inserto se quitaron, y de la caja solo queda la geometría invisible de la
que sale el vuelo del librillo.

## Running it

```bash
bun install
bun run dev        # Vite dev server at http://127.0.0.1:5173/
bun run typecheck  # tsc, strict, no emit
bun run build      # type-check, then a production build into dist/
bun run preview    # serve the build
```

Views live in the path: `/collection/<id>` brings an album to the front, `/collection/<id>/booklet` opens its booklet, and `/about` and `/polaroids` are pages shown over the gallery. `/collection/<id>/open` and `/collection/<id>/listen`, old links from the CD version, open the booklet too, and older hash (`#/<id>/…`) and `?album=` links move to the path. The page keeps the path up to date; the server answers every path with the page (Vite does in development, and the build copies `index.html` to `404.html` for GitHub Pages).

Every push to `main` builds and publishes `dist/` to GitHub Pages (`.github/workflows/deploy.yml`; the repository's Pages source must be "GitHub Actions"). The build uses relative URLs (`base: './'`), so it runs from a project subfolder.

## Layout

| Path | Role |
| --- | --- |
| `src/scene.ts` | Everything 3D: the `GalleryScene` class, the closed booklets on the row, the invisible case each booklet flies out of, the booklet's flight and reader, materials and shaders, input, motion and loading. All visual and motion tuning lives in the `C` object at the top. |
| `src/main.tsx` | The Solid app (layout after a24.raviklaassens.com): loading screen, masthead (the front booklet's info table in the top left corner, whose title is the button that opens the booklet, and a one-time touch hint), Diego / Cerrar top right, the menu bar at the bottom centre (the name, itself the home link that reloads the page, then Colecciones, Polaroids marked «Coming Soon», Índice opening upward, arrow keys in its list) and the arrows beside it, the artist list, the bubble cursor, keyboard handling, routing and history. Talks to the scene through its public methods. |
| `src/collection.ts` | The types for `collection.json` and what the page gets from it, the loader (which picks AVIF or WebP), and the path route helpers (`galleryLink`, `galleryPath`, `moveLegacyLinks`, which moves old hash and `?album=` links into the path). |
| `src/procedural.ts`, `src/procedural.worker.ts` | LeafThrough's paper grain, generated once in a worker. |
| `src/style.css`, `index.html` | The page shell and the self-hosted fonts; the HTML preloads the fonts and `collection.json`. |
| `vite.config.ts` | The Solid plugin and `preloadArtwork`, which writes a preload link for every album's cover into the built page (on phones only the first album's small copies). |
| `public/albums/collection.json` | The collection (see below). |
| `public/albums/<id>/` | One album's artwork: `cover`, its small copy `cover-small` and `booklet-back` (`.avif` with a `.webp` twin), and the booklet's pages in `booklet/`. |
| `public/fonts/` | EB Garamond and Instrument Sans as woff2, both under the SIL Open Font License (`OFL.txt`). |
| `scripts/` | The data scripts and the checks (below). |

## The collection

`public/albums/collection.json` holds the collection's `name`, an optional `theme` and `albums`. Each album has `id`, `artist`, `title`, `year` and `kind`; its artwork as paths relative to `public/albums/<id>/` (`cover`, its small copy for phones `coverSmall`, `bookletBack`, `bookletScans`, with `bookletPageCount` and `bookletFit`); `sources`, where each image came from; and `musicbrainz`, the release group and image picks the download script uses. `soon: true` marks a collection still to come: its booklet doesn't open and the page leaves its name blank («Coming Soon» in the Índice; the title band on its cover and back is painted over at runtime), but its `id` still appears in the address, so give it a neutral one.

Refreshing the data, for every album or the ones named:

```bash
bash scripts/download-covers.sh [album id ...]   # cover and booklet back from MusicBrainz and the Cover Art Archive (curl, jq)
node scripts/optimize-images.mjs [album id ...]  # then AVIF and WebP at the sizes the page draws, plus the covers' small copies for phones, paths rewritten (sharp)
```

The booklet pages were picked and verified by hand; `specs/DECISIONS.md` (The data) records how.

## Checks

Playwright-driven checks run against the dev server in headless Chrome. They need `playwright-core` and a Chrome install; point `PLAYWRIGHT_CORE` at the module if it isn't on this project's resolution path. The dev server exposes the scene as `window.scene` for them, and Shift+D opens a slow-motion panel for review.

```bash
bun run dev
PLAYWRIGHT_CORE=../leafthrough/node_modules/playwright-core/index.mjs node scripts/check-booklet.mjs http://127.0.0.1:5173/
```

| Script | What it checks |
| --- | --- |
| `check-booklet.mjs` | The booklet's lifecycle: sheet count, no early interior requests, the same page object in flight and in the reader, no automatic first turn, outside clicks, Escape and Close, reopening, the gallery's lighting restored; Surrender on desktop and a portrait phone, Mutter on a landscape phone, Citizen of Glass with reduced motion (now honoured on phones too); Mutter opened straight into the booklet on a phone, keeping its inside pages once the full-size cover arrives. |
| `check-booklet-roll.mjs [url] [album]` | The page shaders on the GPU through transform feedback: 201 poses of the roll at three screen sizes, clearance of the (invisible) case's lid, holders and tray, a reversible path, a flat landing and the paper's speed profile. |
| `check-info-rows.mjs` | Node only, no browser or server: the info table's rows (`infoRows`, collection.ts) for dates, «Próximamente», and the artist row only while reading. |
| `check-album.mjs [url] [album id ...]` | Albums end to end (every album without ids), with the expectations read from collection.json: the booklet's page count and every panel drawn whole from its scan, and every page reached, on desktop and mobile. `SHOTS=<dir>` saves captures. |

Run them after a change to the case rig, the booklet or the data; `bun run build` type-checks. `check-booklet.mjs` and `check-album.mjs` are stale: written for the old ten-album gallery (Surrender, Mutter, Citizen of Glass), they don't pass on the current collections until rewritten. `check-booklet-roll.mjs` needs the album id, as its default (`surrender`) is gone too.

Beyond the checks, review has used ad-hoc scripts kept outside the repo, with `playwright-core` and headless Chrome on the GPU (`--use-angle=metal --enable-gpu --ignore-gpu-blocklist`; SwiftShader runs at about 9 fps):

- Screenshots and frame-by-frame captures of a motion, diffed pixel by pixel against the committed build served from a `git worktree`; crops around the pointer for the bubble.
- `requestAnimationFrame` intervals and `longtask` entries per segment of a scripted session, and the time in `compileShader`, `linkProgram` and `texSubImage2D` patched on the WebGL prototypes.
- Time to the reveal under CDP `Network.emulateNetworkConditions` (3G, 4G, 10 Mbps; the loading decisions go by slow 4G, 1.6 Mbps and 150 ms, with the CPU slowed 4×, on a phone viewport), the order and timing of every request, Lighthouse against a local server that gzips text as GitHub Pages does (`vite preview` doesn't), and CDP `Profiler` runs of the start at 1× and 4× CPU throttling.
- Load with `waitUntil: 'commit'` when timing the loading screen: the page's `load` event waits for the artwork. Keep source files unchanged during a run; a Vite reload breaks a lifecycle check.

## More

The `specs/` folder holds the documents for development: [DECISIONS.md](specs/DECISIONS.md) has what is built and the design decisions from review, including what was tried and rejected, the known gaps and the ideas not planned; [BOOKLET_ANIMATION.md](specs/BOOKLET_ANIMATION.md) is the implementation reference for the booklet's animation.
