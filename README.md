# bajoelencuadre

Portfolio de fotografía analógica de Diego Bajo. Cada colección es un fotolibro en 3D: se pasa por la
fila, se abre al pulsarlo y se hojea. Las fotos verticales ocupan una página y las horizontales, las dos.

Hecho con three.js, Solid y Vite.

## Licencia

[LICENSE.md](LICENSE.md): uso no comercial. Los avisos de terceros van en `public/licenses.txt`.

Las fotografías son de Diego Bajo. Las fuentes de `public/fonts/` tienen su propia licencia (ver
`public/fonts/README.md`).

## Running it

```bash
bun install
bun run dev        # Vite dev server at http://127.0.0.1:5173/
bun run typecheck  # tsc, strict, no emit
bun run build      # type-check, then a production build into dist/
bun run preview    # serve the build
```

Views live in the path: `/collections` is the row (it stays while browsing), `/collections/<id>` opens that
collection's photobook, `/amo` is the letter, `/about` the page about Diego and `/polaroids` the Polaroids (`/polaroids/<year>-<name>`, one photo). Any other
path goes to the gallery's start, and older `/collection/…`, `#/` and `/index.html` links, and links with a collection's former id (`/collections/coleccion-02`), move to these. The
page keeps the path up to date and drops a trailing slash; the server answers every path with the page (Vite does in development; the
build copies `index.html` into a folder for each view, `collections/<id>/`, `amo/`, `about/`…, so GitHub Pages answers them with 200,
and to `404.html` for any other path, the older links among them).

Every push to `main` builds and publishes `dist/` to GitHub Pages (`.github/workflows/deploy.yml`; the repository's Pages source must be "GitHub Actions"). The build's base is `BASE_PATH` (default `/`); the workflow sets it to `/<repo>/` for a project site (in Git Bash, `MSYS_NO_PATHCONV=1 BASE_PATH=/portfolio/ bun run build`).

## Layout

| Path | Role |
| --- | --- |
| `src/scene.ts` | Everything 3D: the `GalleryScene` class, the closed photobooks on the row, the photobook's flight and reader, materials and shaders, input, motion and loading. All visual and motion tuning lives in the `C` object at the top. |
| `src/main.tsx` | The Solid app (layout after a24.raviklaassens.com): loading screen, masthead (the front photobook's info table in the top left corner, whose title is the button that opens the photobook, and a one-time touch hint), Cerrar top right while reading, the menu bar at the bottom centre (the name, itself the home link that reloads the page, then Colecciones, Polaroids, Índice opening upward, arrow keys in its list) and the arrows beside it, the artist list, the page zoom, the letter's poem and images, the about page, the bubble cursor, keyboard handling, routing and history. Talks to the scene through its public methods. |
| `src/collection.ts` | The types for `collection.json` and what the page gets from it, the loader (which picks AVIF or WebP), the info table's rows (`infoRows`) and the path route helpers (`galleryLink`, `collectionPath`, `moveLegacyLinks`, which moves old hash links, former collection ids and `/index.html` into the path). |
| `src/polaroids.tsx`, `src/polaroids.css` | The Polaroids page: the 3D stream of Polaroids (each card's transform computed every frame), blank frames, a photo's own view; `src/virtual.d.ts` types its photo list. |
| `src/aboutHero.ts` | The about page's fluid simulation stirring the hero photo and poem (raw WebGL 2, no three.js). |
| `src/devSpeed.ts` | Dev server only: the slow-motion panel (Shift+D). |
| `src/procedural.ts`, `src/procedural.worker.ts` | LeafThrough's paper grain, generated once in a worker. |
| `src/style.css`, `index.html` | The page shell and the self-hosted fonts; the HTML preloads the fonts and `collection.json`. |
| `vite.config.ts` | The Solid plugin, `preloadArtwork`, which writes a preload link for every collection's cover into the built page (on phones only the first collection's small copies), `spaFallback` (a folder per view) and `polaroids` (the Polaroids folder's list and image sizes, below). |
| `public/polaroids/` | The Polaroids page's photos, dropped in as `YYYY-name.jpg` (see its README). |
| `public/collections/collection.json` | The catalog (see below). |
| `public/collections/<id>/` | One collection's artwork: `cover`, its small copy `cover-small` and `photobook-back` (`.avif` with a `.webp` twin), and the photobook's pages in `artists/<artist>/`; the letter's poem (`letter/`) and the frame's video and model (`about/`). |
| `public/images/` | The about page's hero photo (`.avif` with a `.webp` twin). |
| `public/*.svg`, `public/favicon.png` | The logo, the close sketch (`close.svg`), the arrows, the page zoom's viewfinder and the tab icon. |
| `public/fonts/` | The self-hosted type as woff2: ITC Fenice (Regular and Oblique), Cormorant Garamond and Inter Tight; see its README. |
| `source/collections/` | The originals of the photobook pages, `<collection>/<artist>/NN-name.jpg`, kept out of git (see its README); `source/fonts/` the captions' font (Archivo Regular, OFL). |
| `scripts/` | The data scripts and the checks (below). |
| `admin/index.html`, `src/cms/`, `scripts/cms/` | The local CMS (below): the panel's page and Solid UI, and its dev-server plugin and API (`plugin.ts`) with the artist matching (`match.ts`), the suggested captions (`caption.ts`) and the newest-preview-wins helper (`latest.ts`). Not in the build. |

## The catalog

`public/collections/collection.json` holds the catalog's `name`, an optional `theme`, `polaroids` (`open`: the Polaroids page's switch, closed by default; `hidden`: the photos it leaves out, by id), `about` (the about page's `poem`, a verse a line, and its `poemAuthor`) and `collections`; the CMS edits all of them. Each collection has `id`, `artist`, `title`, `year` and `kind`; its artwork as paths relative to `public/collections/<id>/` (`cover`, its small copy for phones `coverSmall`, `photobookBack`, `spine` (optional image for the spine, upright, as wide as the photobook is thick and as tall as its 1024 px page), `photobookScans`, with `photobookPageCount` and `photobookFit`); and `sources`, where each image came from. `soon: true` marks a collection still to come: its photobook doesn't open and the page names it «Próximamente» (in the info table and the Índice; the title band on its cover and back is painted over at runtime), but its `id` still appears in the address, so give it a neutral one.

`kind` says what the item in the row is:

- `photobook`: a photobook, as above (anything else not listed here is read as one).
- `letter`: a sheet folded in three (`letter`, at `/amo`). It opens to the middle of the screen, unfolds, and its poem and images show over it; a click on an image enlarges it. `poem` is a plain-text file in the collection's folder (blank lines between stanzas) and `letterImages` the images, in order (left, right, left…).
- `about-frame`: the black desktop picture frame at the end of the row (`about`); opening it shows `/about` while the camera moves in. `avatar` is the picture in it (an image, or an `.mp4` that plays in it); `model`, optional, a `.glb` of the frame to use instead of the one the scene builds (`makeFrame`), loaded only when set; its material named `Portrait` (keeping its own embedded picture until the video plays) or a mesh named `photo`, `picture`, `image` or `avatar` takes the picture.

Placeholders until the owner's material arrives, each replaced by dropping the file into the collection's folder and editing one path in `collection.json` (no code change): `public/collections/letter/poem.txt` reads «Texto pendiente» (replace its text); `letterImages` point at four photos of collection 01 (`../entre-tupes-creepers-y-rockabilly/…`). The frame (`public/collections/about/`) uses `frame.glb` with `portrait.mp4` as its `avatar`.

## The Polaroids

Drop a photo into `public/polaroids/` named `YYYY-name.jpg` (or `.png`, `.webp`, `.avif`): `2024-maria.jpg`, `2025-juan-y-ana.jpg` (shown «Juan y Ana»). That is all: the page lists the folder (the Vite plugin `polaroids` in `vite.config.ts`, as `virtual:polaroids`), ordered by year then name, and the dev server reloads the site's pages (not the CMS's /admin/) when a file is added or removed or `polaroids` changes in `collection.json`. A file named otherwise is left out with a warning in the server's or build's output. The photo is the picture itself (the page draws the white frame and crops it square); the page draws it at 480 and 1200 px, AVIF with a WebP twin made with sharp (by the dev server on request, into `dist/polaroids/img/` by the build, which leaves the originals out). Each photo has its own address, `/polaroids/2025-juan-y-ana`. With few or no photos, blank frames fill the stream. The page stays «Próximamente» until `polaroids.open` is `true` in `collection.json` (the CMS's «Página abierta»; `?stream` opens it anyway on the dev server); a photo whose id is in `polaroids.hidden` is left out of the page and of the build (its original too). `public/polaroids/README.md` has the details.

## Optimising artwork

Optimising new artwork, for every collection or the ones named:

```bash
bun scripts/optimize-images.mjs [collection id ...]  # AVIF and WebP at the sizes the page draws, plus the covers' small copies for phones, paths rewritten (sharp)
```

## Photobook pages

The photobook's pages are drawn from the original photos in the layout measured on Fred Herzog's
*Modern Color* (270 × 270 mm; it replaced the owner's Photoshop template), without Photoshop:

1. Put the photos in `source/collections/<collection id>/<artist id>/`, named `NN-name.jpg` (or
   `.jpeg`, `.png`, `.tif`, `.tiff`, `.webp`; `NN` orders them). The folder's name is the artist's id for
   the artist list; the collection must already be in `collection.json`.
2. Run `bun scripts/build-photobook-pages.mjs [collection id ...]`. Each photo becomes one page
   (`public/collections/<id>/artists/<artist>/NN-name-l.webp` and `-r.webp`, 1024 px) and the artist's
   photo list in `collection.json` is written from the folder; a new artist gets a name from its folder.
3. In `collection.json`, edit the artist's `name` and give each photo a `caption`; to frame a photo,
   `focus: [x, y]` (fill the box round that point, 0–1) or `crop: [left, top, width, height]` (in the
   photo's pixels); `hidden: true` leaves it out of the photobook (its pages are not drawn; any it has are
   left alone, and showing it again draws them). Run the script again: it redraws only what changed and
   never overwrites a name, caption or framing.

Deleting an original removes its pages and its entry on the next run, and an entry moved to a renamed
original (the CMS renumbering `NN`) has its old pages removed; an artist or collection with no
folder in `source/collections/` is left alone. `source/collections/README.md` has the details.

A collection's intro spread, first after the cover in the photobook of every artist («Todos»; not with
an artist picked): put its photo in `source/collections/<id>/` (e.g. `intro.png`) and give the
collection `"intro": { "photo": "intro", "text": "…" }` (blank lines between paragraphs; `caption`,
`focus`, `crop` as on a photo). The script draws `public/collections/<id>/intro-l.webp` (the photo as a
left page) and `intro-r.webp` (the title and text in Archivo inside a right page's 2:3 box), and removes them when
`intro` goes. Too long a text stops the run with an error.
The pages of «Entre tupés, creepers y rockabilly» were made by hand before this; since its 158 originals
were added they are all generated (`specs/DECISIONS.md`, The data).

## CMS

A local panel to edit the collections' metadata and publish it, on the dev server only:

```bash
bun run cms   # dev server, opens http://127.0.0.1:<port>/admin/ (5173, or the next free port)
```

It also answers at `/admin/` under `bun run dev`. It is local only: no login, the API (`/__cms/`) answers only requests whose connection, Host and Origin are this machine, and neither the panel nor the API is in `dist/` (a dev-server plugin, `scripts/cms/plugin.ts`). Per collection it shows the title and the subtitle (the `year` line under the title, «Año») and each artist's photos as thumbnails of their generated pages:

- **Ocultar / Mostrar**: toggles the photo's `hidden` (the photobook leaves it out).
- **Pie de foto**: type to add or edit the `caption`, × clears it (plain text, up to 120 characters). An empty caption shows one suggested from the scan's file name (`25_07Jul_R2_Kentmere-400_03` → «julio de 2025 · Kentmere 400», two months as «febrero y marzo de 2026»; nothing for a name like `26938-4-scan-2`): Tab in the empty field or «Usar «…»» takes it, and it is never written on its own (`scripts/cms/caption.ts`). Each collection counts its visible photos with a caption.
- **Cuadrícula / Tabla** (`?vista=tabla` opens the table): the table lists every photo of a collection (thumbnail, artist, file, caption, hidden), filtered by «Sin pie», «Ocultas» or «Todas» (on the saved values, so a row stays while you type). **Pegar pies** takes one caption a line and applies them in the table's order to the filtered rows, after a preview (a blank line leaves its row; extra lines are ignored; lines over 120 characters or with tabs must be fixed first); the result is ordinary unsaved edits.
- **Texto de entrada**: a collection with an `intro` edits its `intro.text` (a blank line between paragraphs, up to 3000 characters). The generator's limit is its page's 2:3 box, not a word count, so the server draws the page with the generator itself (nothing written) and the panel shows the words, about how many fit and how full the page is, and that preview while editing (the generated `intro-r.webp` otherwise). Guardar refuses a text that does not fit.
- **Salud**: warnings to look at before publishing, also summarised in Publicar: visible photos without caption, originals over 50 MB and pages over 400 KB, visible photos (and intros) whose generated pages are missing, and originals with GPS or personal EXIF fields (Artist, XPAuthor, CameraOwnerName, body or lens serial). Nothing is changed; only missing pages block Publicar (Guardar regenerates them). Originals are never published and the pages carry no metadata.
- **Borrar**: hides the photo; it never deletes a file (the original and its pages stay; Mostrar brings it back).
- **Encuadre…** (on a photo): the original (upright, at most 1600 px) with the page's box over it, the 3:2 box for a wider photo or crop and the 2:3 one otherwise, and what the page leaves out dimmed. A click sets `focus: [x, y]` (0–1; the photo fills the box round that point; within the crop if there is one), a drag draws `crop: [left, top, width, height]` in the original's pixels (fitted whole in the box; its shape picks the box, so it need not be 3:2 or 2:3), the arrow keys move the focus, and **Quitar encuadre** clears both. Beside it, the left and right pages (mirrored toward the spine) as the generator's own `composePage` draws them on the server, nothing written; **Aplicar** keeps it as an edit, and Guardar writes and redraws it. The API checks the values and that the crop lies inside the original. `?encuadre=<collection>/<artist>/<file>` opens it.
- **Reordenar**: drag a photo's thumbnail within its artist, or Alt+↑/↓ on the card; drag an artist's heading, or Alt+↑/↓ on it, within the collection. The artists' order is their order in `collection.json` (the photobook's; the site's artist list sorts by name). A photo's order is the `NN` of its original, so Guardar renumbers the originals in `source/collections/<collection>/<artist>/` (from 01, the rest of each name kept; through temporary names in two passes so no name collides, every rename undone if one fails or `collection.json` can't be written), moves each entry to its new `file` with its caption, framing and `hidden`, and the generator draws the new pages and removes the old names' pages. Only with the originals on this machine, and not while uploads await regeneration.
- **Añadir imagen**: pick or drop jpg, png, tif or webp files (up to 100 MB each) and type the artist. Existing artists are suggested; a name that is close to one (accents, case, spacing, a typo or two) asks «¿Querías decir …?», and creating it anyway needs a tick. A new name creates the artist (its folder id made from the name, `Lúa Gómez` → `lua_gomez`). On Guardar the file goes to `source/collections/<collection>/<artist>/NN-<name>.<ext>` with the next `NN`.
- **Guardar** (Ctrl+S): changes wait in the page until then (the bar counts them; leaving the page asks first). It uploads the new images, writes `collection.json` (validated, through a temporary file outside `public/collections/` and a rename, every other field kept) and runs `bun scripts/build-photobook-pages.mjs <id>` once for each collection touched, its output shown as it runs. A generator past 15 minutes has its output cut off, gets SIGTERM and then SIGKILL, and the panel is free once it has exited. Uploads saved but not regenerated yet (a batch that failed halfway, or a generator failure) still count as unsaved, so Guardar finishes them; Publicar waits for that. A failure names the collection and the error; an upload sharp cannot read is offered as **Descartar subida**, which moves it to `source/.cms-rejected/<collection>/<artist>/` (kept, never deleted; a new artist left without images leaves `collection.json`) and runs Guardar again.
- **Historial**: the last 30 commits touching `public/collections/` on this branch (`git log -- public/collections`), with date, subject, number of files and whether `origin/main` has it. **Deshacer** runs `git revert --no-edit` on one, only for a non-merge commit of this branch that touches `public/collections/` alone, with no unpublished content changes or staged files; a revert that does not apply cleanly is aborted (`git revert --abort`), leaving everything as it was, and says why. The result is a new local commit that Publicar then pushes; nothing is ever reset or forced. The originals in `source/` are not in git, so a commit that renamed, added or removed photos (a reorder or an upload) is not offered and is refused: undoing it would leave `collection.json` out of step with the originals, and the next Guardar would drop those entries' captions, framing and `hidden`.
- **Publicar**: shows the content's changes that would be committed (`public/collections/`, the Polaroids' images and the about photo; see below) and asks to confirm; then `git add` of those files only (handed to git on stdin, so accented names and hundreds of files go through), commit `content: <summary>`, `git fetch`, and `git push origin HEAD:main` only as a fast-forward (never forced). Content-only commits already on the branch but not on `origin/main` (a push that failed after its commit) are listed and pushed too, so pressing Publicar again finishes a failed push. Git never waits for a password (`GIT_TERMINAL_PROMPT=0`) and each git command is cancelled after 60 s, saying so. It refuses, saying why, when there is nothing to commit or push, when other files are staged, when `origin/main` has commits this copy lacks, when the branch carries unpublished commits that touch other files (merge commits included; publish from an up-to-date `main`), or when a visible photo's pages are missing. The site is then rebuilt at https://bajo-code.github.io/portfolio/: the panel follows the GitHub Actions runs for the pushed commit (`gh run list --commit` when gh is installed and signed in, else the public API without a token, every 10 s for up to 20 minutes) and shows queued, in progress, success («La web ya está al día») or failure with the run's link.

- **Colecciones** (S16): the side list is the row's order; ↑/↓ move a photobook (the letter and the frame stay last, `fija`) and Guardar writes that order to `collection.json`. **Nueva colección…** asks for the title, the subtitle, the id (a free neutral `collection-NN` offered, so the address does not reveal a title while it is locked) and its place among the photobooks, and creates it at once, locked, with the stand-in colours and its folder. **Próximamente (bloqueada)** on a collection or the letter toggles `soon` (the site's own lock: no title, does not open); the frame has none. **Subir/Cambiar portada… / contraportada…** take a jpg or png, saved in `public/collections/<id>/` and converted by `bun scripts/optimize-images.mjs <id>` (AVIF and WebP at 1024 px, the cover's 640 px small copy, `collection.json`'s paths); the files it replaces are set aside first (the script makes the small copy only when it is missing) and put back with `collection.json` if it fails. Without a cover the site draws its own art.
- **Resto del sitio** (S17): **Polaroids**: «Página abierta» (`polaroids.open`); **Subir polaroid** saves a scan (jpg, png, webp or avif) as `public/polaroids/YYYY-name.<ext>` from the year and the name («Juan y Ana» → `2025-juan-y-ana`), never over an existing one, re-encoded upright in its format at high quality with no EXIF, GPS or XMP left; each photo can be hidden (`polaroids.hidden`, on Guardar; a hidden photo's file stays on this machine, Publicar leaves it out; an id whose file is not on this machine is kept, so the photo stays hidden) or **Quitar**, which moves it to `source/.cms-rejected/polaroids/` (never deleted). **Carta**: its poem (`poem.txt`) is edited in its section, and it stays locked until unticked. **Sobre mí**: the poem (a verse a line, up to 20) and its author, saved in `collection.json`'s `about`; **Cambiar foto…** cuts the picture to 2560 × 1920 (centred) as `public/images/about-hero.avif` and `.webp` with sharp, at once.
- Publicar also commits the Polaroids' images (`public/polaroids/*.jpg|jpeg|png|webp|avif`, not its README nor hidden ones) and `public/images/about-hero.avif`/`.webp`; anything else (code, docs) is still refused, and Deshacer reverts commits of those paths only.
- **Recuperar nombres**: every rename of a renumbering is written to `source/collections/.cms-reorder-journal.json` (through a temporary file) before it is made, and the temporary names carry the original's name; if one fails, every undo is tried and all failures are reported, and a renumbering cut off (a crash, an undo that failed) is put back when the panel starts or with this button (a save that had finished only drops the journal; an unreadable journal is set aside as `.cms-reorder-journal.ilegible-<time>.json` and the temporary names are put back, with a warning to check those folders' numbers). Until then the panel shows it, with any `.cms-reorder-*.tmp` name left in the originals' folders, and refuses every change. The framing's preview and original refuse while Guardar runs, and a newer preview cancels the one being drawn.

`CMS_ROOT=<folder>` points the panel at another copy of the project (`check-cms.mjs` uses a temporary one). For the checks: `CMS_GIT_TIMEOUT_MS`, `CMS_GENERATOR_TIMEOUT_MS` and `CMS_KILL_GRACE_MS` shorten the timeouts, `CMS_DEPLOY_API` replaces the GitHub runs URL (and skips gh), `CMS_FAIL_RENAME_AFTER=<n>` makes the renumbering fail after n renames (to prove the rollback), and `CMS_FAIL_UNDO=<i,j…>` makes those undo renames fail (to prove every undo is tried and the recovery).

## Checks

The browser checks run against the dev server in headless Chrome. The roll check is Playwright-driven and needs `playwright-core`; point `PLAYWRIGHT_CORE` at the module if it isn't on this project's resolution path. The dev server exposes the scene as `window.scene` for them, and Shift+D opens a slow-motion panel for review.

```bash
bun run dev
PLAYWRIGHT_CORE=../leafthrough/node_modules/playwright-core/index.mjs bun scripts/check-photobook-roll.mjs http://127.0.0.1:5173/ <collection id>
bun scripts/check-info-rows.mjs
bun scripts/check-cms.mjs             # starts its own dev server on a temporary copy
bun scripts/check-legacy-links.mjs
bun scripts/check-scrollbar.mjs
bun scripts/check-frame-avatar.mjs
bun scripts/check-photobook-pages.mjs  # with the dev server running it also opens the samples in Chrome
bun scripts/check-artist-filter.mjs   # with the dev server running
bun scripts/check-zoom-gestures.mjs   # with the dev server running
# the next eight start headless Chrome over CDP against the dev server (CHROME, TEST_URL to override)
bun scripts/check-loader.mjs
bun scripts/check-frame-opening.mjs
bun scripts/check-page-zoom.mjs
bun scripts/check-separators.mjs
bun scripts/check-glassine.mjs
bun scripts/check-letter-dialog.mjs
bun scripts/check-about-page.mjs
bun scripts/check-polaroids.mjs
```

| Script | What it checks |
| --- | --- |
| `check-photobook-roll.mjs [url] [collection id]` | The photobook's direct lift from the row to the reader and back, on three screen sizes: no pause, a size that never moves back, a flat landing and an exact return (the first collection without an id). |
| `check-info-rows.mjs` | Node only, no browser or server: the info table's rows (`infoRows`, collection.ts) for dates, none for a collection still «Próximamente», and the artist row only while reading. |
| `check-cms.mjs` | The CMS end to end on a temporary copy (collection.json, sample originals, a git repository with a local bare remote), never the real data: hide and show, captions added, edited and cleared, Borrar hiding without deleting, title and subtitle, uploads to an existing artist, a near-duplicate name (asked about) and a new artist, Guardar regenerating the pages, Publicar committing only `public/collections/` and pushing fast-forward, retrying a push that failed or timed out after its commit, refusing a non-fast-forward, nothing to commit, staged non-content files, a branch with non-content commits ahead (a merge commit's own changes too) and uploads not yet regenerated; a failed write leaving no temporary file (also as root); a hung generator cut off, killed and waited for; a failing regeneration naming its collection and «Descartar subida»; the intro text, its fit and preview; the suggested-caption and «Pegar pies» parsers; «Salud»; the deploy status against a mocked GitHub API; the history and Deshacer (refusing a commit touching other files, unpublished content changes and a revert that conflicts, which is aborted; a clean revert published); a hidden photo's deleted pages not drawn again, and drawn once shown; the framing (the original, both pages previewed by the generator without writing, focus and crop validated, saved and cleared); the reorder (originals renumbered, a failure halfway rolled back, captions and framing following their photo, the old names' pages and cache keys removed, the artists' order); every undo tried with all failures reported, the journal blocking until «Recuperar nombres», a stray temporary name shown; the framing refusing while Guardar runs, and the newest preview winning; a new collection, its cover and back page through optimize-images (and put back when it fails), the row's order and the locks; Polaroids uploaded, hidden (and left out by the site's scan), removed to `source/.cms-rejected/` and opened; the letter's poem; the about page's poem, author and photo; Publicar committing the Polaroids and the about photo but not their READMEs; R4 follow-ups: an accented Polaroid and 500 files published, a hidden Polaroid left local, an upload's EXIF/GPS stripped and turned upright, an absent hidden id kept, a hand-shuffled row put in order on write, a corrupt journal recovered, the thumbnails' ETag, no reload for a collection.json edit outside `polaroids` and none of /admin/; the API refusing a non-loopback connection, a foreign Origin or Host, traversal and bad input. Its Vite server keeps its dependency cache in its temporary folder, so a dev server already running is not disturbed. Screenshots `cms-admin-1440.png`, `cms-admin-table-1440.png` and `cms-admin-frame-1440.png` in the temp directory. |
| `check-legacy-links.mjs` | Node only: where older links, former collection ids and paths with a trailing slash move to (`moveLegacyLinks`, collection.ts), at the root and under `/portfolio/`. |
| `check-scrollbar.mjs` | Node only: the lists' custom scroll bar thumb (`syncScrollbar`, main.tsx) at the top, the bottom and with nothing to scroll. |
| `check-frame-avatar.mjs` | Node only: the frame's `.glb` resolves, its `Portrait` material has its embedded JPEG, and the `avatar` is an MP4. |
| `check-photobook-pages.mjs` | The page generator on sample originals in a temporary collection (`temporal`, removed with its entry at the end, even on failure): the paper, the 3:2 and 2:3 boxes toward the spine mirrored on the -l and -r sheets, photos sized by their long side (3:2, 4:3, 3:4, square, the guard near the caption), and the caption (centred on x 1400, baseline 2576, #2B2B2B), the 1024 px -l/-r pages and their spine shading, `collection.json`'s lists, names and captions kept, the cache, `focus`, `crop`, `hidden` (not drawn, its pages left alone, drawn again once shown), a removed original and the intro spread (the photo's box, the text's ink inside the right page's 2:3 box, the pages removed with `intro`); with the dev server, the samples in the photobook and the artist list. |
| `check-artist-filter.mjs` | The artist list stays open while the pointer leaves it and closes only on a pick, a press outside, the bar or Escape (real mouse events at 1440 px, touch at 390 px). |
| `check-zoom-gestures.mjs` | The page zoom's own pinch, double tap, drag and wheel zoom the photo while the page stays at scale 1, and closing resets a zoomed page (touch at 390 px, mouse at 1440 px). |
| `check-loader.mjs` | Dev server and Chrome: the loading screen's Nikon F3 dial sampled every frame from the first paint: it turns through 25, 50 and 75 without stopping, over at least ~3 s, shows and holds 100 before the fade, the progress bar («Cargando colecciones») never goes back nor falls behind the dial, the SVG is never rebuilt, S/25/50/75/100 are the red figures, the logo wiggles; with reduced motion it steps by 5 after the load, no stops, and the logo keeps still. `SHOTS=<dir>` also saves the screen frozen at 25 and 60 at 1440 and 390 px. |
| `check-frame-opening.mjs` | Dev server and Chrome: the portrait's flight to `/about` by click, keyboard and reduced motion, and Escape and Back. |
| `check-separators.mjs` | Dev server and Chrome: in the concert collection's photobook of every artist, laid out in spreads (1440 and 820 px), one blank page of paper after each artist but the last (each artist's pages together), the pages' paper and spine shading on its spine edge, no zoom button on it; none on a phone's single pages (390 px) nor with one artist picked. Screenshots `separator-<width>.png` in the temp directory. |
| `check-glassine.mjs` | Dev server and Chrome: only the photobooks and the letter still to come wear the glassine jacket, each round what it holds; the letter has no padlock or locked shade; «Próximamente» in front has no year row. |
| `check-page-zoom.mjs` | Dev server and Chrome: the page zoom's buttons, native modal `<dialog>` (Tab not blocked and never into the page behind, Escape's exit played before it closes) and exits at 1440 and 390 px, a canvas page shown as a `blob:` URL revoked on close, and that the photobook still turns afterwards. |
| `check-letter-dialog.mjs` | Dev server and Chrome: the letter's enlarged image as a native modal `<dialog>` (collection.json served with the letter out): focus on its close button, Tab cycling in it, Escape and the close button closing the image but not the letter, focus back on the image. |
| `check-csp.mjs` | After `bun run build`, with `bun run preview` running (port 4173; TEST_URL to override): the built page's Content-Security-Policy meta, no diagnostics (`?diag`, `&log=`) in the bundle, and no CSP violation, in the page or its workers, over home, the Índice, a collection and its page zoom, a `blob:` image, the letter's enlarged image and /about with the fluid stirred. The preview serves `dist/` from disk, so a new build needs no restart. |
| `check-polaroids.mjs` | Dev server and Chrome: closed by default, and opened by `polaroids.open` in the served `collection.json` (changed in the browser only, through CDP); with sample photos it copies into `public/polaroids/` (and removes, even on failure), at 1440 and 390 px: the stream's cards and their `matrix3d`, blank frames, only the corner X, the wheel, a touch drag and the arrows moving it (not the page or the gallery under it), a photo's route and back, the X home to the row as it was; reduced motion and no photos. |
| `check-about-page.mjs` | Dev server and Chrome: the about page's title alone (no credits, YEAR or TIME rows, no hairline), its reveal, the photo running to the page's end, the poem typing out (caret, no reflow, the attribution after; at once with reduced motion), hero photo and fluid at 1440 and 390 px (strokes over the poem and the figure move them, back in place by 3 s, `<img>` again by 4 s), the poem's contrast at rest, the gallery inert under the page, and no canvas with reduced motion or without half floats. Screenshots `about-fluid-<width>-poem/-figure/-rest.png` in the temp directory. |

Run them after a change to the photobook or the data; `bun run build` type-checks.

Beyond the checks, review has used ad-hoc scripts kept outside the repo, with `playwright-core` and headless Chrome on the GPU (`--use-angle=metal --enable-gpu --ignore-gpu-blocklist`; SwiftShader runs at about 9 fps):

- Screenshots and frame-by-frame captures of a motion, diffed pixel by pixel against the committed build served from a `git worktree`; crops around the pointer for the bubble.
- `requestAnimationFrame` intervals and `longtask` entries per segment of a scripted session, and the time in `compileShader`, `linkProgram` and `texSubImage2D` patched on the WebGL prototypes.
- Time to the reveal under CDP `Network.emulateNetworkConditions` (3G, 4G, 10 Mbps; the loading decisions go by slow 4G, 1.6 Mbps and 150 ms, with the CPU slowed 4×, on a phone viewport), the order and timing of every request, Lighthouse against a local server that gzips text as GitHub Pages does (`vite preview` doesn't), and CDP `Profiler` runs of the start at 1× and 4× CPU throttling.
- Load with `waitUntil: 'commit'` when timing the loading screen: the page's `load` event waits for the artwork. Keep source files unchanged during a run; a Vite reload breaks a lifecycle check.

## More

The `specs/` folder holds the documents for development: [DECISIONS.md](specs/DECISIONS.md) has what is built and the design decisions from review, including what was tried and rejected, the known gaps and the ideas not planned; [PHOTOBOOK_ANIMATION.md](specs/PHOTOBOOK_ANIMATION.md) is the implementation reference for the photobook's animation.
