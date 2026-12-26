# CMS — local metadata panel

A local-only control panel to edit the collections' metadata quickly (photos, captions, artists,
titles) and publish to GitHub. Runs with the dev server; nothing of it ships in the built site.

## Specs
- S1 Local only (owner's choice «Solo en local»): an /admin panel on the dev server started with `bun run cms`; it writes `public/collections/collection.json` and the originals in `source/collections/` directly and regenerates the pages; no login, nothing exposed online, absent from the production build.
- S2 Photos (L1): «ocultar fotos» — toggle a photo's `hidden`.
- S3 Captions (L1): «añadir los pie de pagina, editar o borrar» — add, edit or clear a photo's `caption`.
- S4 Add image (L1): «añadir imagen y seleccionar artista (se crea si no existia y con sugerencias por si se añade un nombre que ya esta)» — upload an image into a collection under an artist picked from a field with suggestions of existing artists (including near matches of a typed name, so a duplicate is not created by accident); a new name creates the artist.
- S5 Delete = hide (owner's answer «ocultar»): «borrar» never deletes files; it hides the photo.
- S6 Titles (L1): «editar el nombre de los titulos, subtitulos de las colecciones».
- S7 Save (owner's answer, verbatim): «guarda los cambios ya sea ocultar las iamgenes, añadir, editar o borrar/ocultar pies de foto, imagenes, titulos, etc.» — saving writes the changes and regenerates what they affect.
- S8 Publish (owner's answer, verbatim): «Ademas añade un boton publicar para subir a github» — commit the content changes and push them to GitHub so Pages deploys.
- S9 (L1) «Guarda este panel de control en algun lado … Va a ser mi CMS para editar metadata rapido y eficiente» — kept in the repo, documented in README.

- S10 Review follow-ups (L6): fix R3-001/R4-001 (no write after the response ended; detach output on timeout), R4-002 (a failing regeneration names the collection and offers a way out so Publicar is not blocked forever), R1-001 (merge commits counted in the publish guard), R3-002 (wait for/escalate the kill before freeing busy), R3-003 (the failed-write check works as root).
- S11 Idea 1 «Texto de entrada»: edit a collection's intro text with a word counter and a preview of the generated page.
- S12 Idea 2 «Pies sugeridos»: propose a caption from the file name (date like 25_07Jul → julio 2025, film like Kentmere 400, Ilford Delta 3200); the owner accepts or corrects it.
- S13 Idea 3 «Vista tabla y filtro «sin pie»»: all photos in an editable table, filter missing captions or hidden, progress counter, paste several captions at once.
- S14 Idea 4 «Encuadre visual»: click to set focus or drag a crop rectangle, with the page as the generator draws it.
- S15 Idea 5 «Reordenar»: drag photos and artists to change their order; renumbers NN without touching captions.
- S16 Idea 6 «Colecciones»: create a new collection, upload its cover (optimize-images), change its order in the row, lock it with «Próximamente».
- S17 Idea 7 «Resto del sitio»: Polaroids (upload scans, open/close), the letter (poem, unlock) and /about (credits, poem, photo).
- S18 Idea 8 «Salud del contenido»: warnings before publishing: photos without caption, huge files, missing pages, GPS/EXIF metadata in the originals.
- S19 Idea 9 «Estado del despliegue»: after Publicar, show GitHub Pages progress and say when the site is up to date.
- S20 Idea 10 «Historial y deshacer»: list of content publications and a button to revert one.

## Tasks
- [x] T1 S1-S9 — CMS panel, API, publish, checks, docs — worker — commit: pending

- [x] T2 S10-S13, S18-S19 — review fixes, intro, suggested captions, table view, health, deploy status — worker — commit: pending
- T3 S14-S15, S20 — visual framing, reorder, history/revert — worker — commit: pending
- T4 S16-S17 — collections, Polaroids, letter, /about — worker — commit: pending

## Log
- L1 (user, verbatim): «genera una pequeña interaz estilo CMS que me permita ocultar fotos, añadir los pie de pagina, editar o borrar, añadir imagen y seleccionar artista (se crea si no existia y con sugerencias por si se añade un nombre que ya esta). Guarda este panel de control en algun lado y que me permita editar el nombre de los titulos, subtitulos de las colecciones. Va a ser mi CMS para editar metadata rapido y eficiente»
- L2 (user answers): where «Solo en local (recomendado)»; delete «ocultar»; save «guarda los cambios ya sea ocultar las iamgenes, añadir, editar o borrar/ocultar pies de foto, imagenes, titulos, etc. Ademas añade un boton publicar para subir a github».
- L3 T1 done: `bun run cms` → /admin/ (scripts/cms/plugin.ts dev-only plugin, admin/index.html, src/cms/); subtitle = `year` (no subtitle field); Borrar hides; uploads batched until Guardar; Publicar commits public/collections only, fast-forward only, refuses staged non-content files and branches with non-content commits ahead of origin/main. Checked by scripts/check-cms.mjs on a temporary copy with a bare remote; dist has no admin/CMS strings.
- L4 Review fixes (non-blocking findings): R1-001 the API also requires a loopback socket address; R3-001/R4-001 Publicar treats content-only commits ahead of origin/main as publishable (listed, pushed on retry) and a push failing after the commit says it stayed local; R3-002 check for the non-content-commit-ahead refusal; R4-002 the server tracks uploads pending regeneration (state `pending`, merged into Guardar, counted as unsaved, Publicar refused meanwhile; `regenerate` dropped from the save body); R4-003 git (60 s) and generator (15 min) timeouts with kill and report, `GIT_TERMINAL_PROMPT=0`; R4-004 collection.json's temp file in the project root, removed on failure. Each pinned in scripts/check-cms.mjs (21 checks).
- L5: independent verify met S1-S9; its advisories fixed inline (Origin port must match, unpublished history checked with git log so a reverted non-content commit still blocks, CMS temp file git-ignored); check-cms 23 checks.
- L6 (user, verbatim): «Ya que has creado este segundo cerebro para controlar la metadata del proyecto, piensa en que mas se puede añadir»; ten ideas proposed (table cms-ideas) plus the review follow-ups; owner: «hazles todos si y avisa si al fnal hay algo que no cuadra».
- L7 T2 done: S10 runProcess cuts output at the timeout, SIGTERM → SIGKILL (CMS_KILL_GRACE_MS) and settles on exit, save never writes after the end; the generator runs per collection, a failure names it and its reason and offers «Descartar subida» (to source/.cms-rejected/, then Guardar again, so pending clears through a regeneration rather than being dropped); `--diff-merges=first-parent` in the guard; the failed-write check uses a folder at the temporary path (works as root). S11 intro text: the limit is the page box (no word limit in the generator), measured by POST /__cms/intro-preview with the generator's own introTextPage, and Guardar refuses a text that does not fit. S12 scripts/cms/caption.ts. S13 table view, filters on saved values, «Pegar pies» with preview. S18 GET /__cms/health; missing pages block Publicar only for visible photos, because the real data has a hidden photo (la_perra_blanco/09-26_04Apr_Ilford-Delta-3200_14) whose pages were removed in 9b3ef5f. S19 GET /__cms/deploy (gh, else the public API; CMS_DEPLOY_API mocks it). check-cms 33 checks.
