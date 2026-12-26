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

## Tasks
- [x] T1 S1-S9 — CMS panel, API, publish, checks, docs — worker — commit: pending

## Log
- L1 (user, verbatim): «genera una pequeña interaz estilo CMS que me permita ocultar fotos, añadir los pie de pagina, editar o borrar, añadir imagen y seleccionar artista (se crea si no existia y con sugerencias por si se añade un nombre que ya esta). Guarda este panel de control en algun lado y que me permita editar el nombre de los titulos, subtitulos de las colecciones. Va a ser mi CMS para editar metadata rapido y eficiente»
- L2 (user answers): where «Solo en local (recomendado)»; delete «ocultar»; save «guarda los cambios ya sea ocultar las iamgenes, añadir, editar o borrar/ocultar pies de foto, imagenes, titulos, etc. Ademas añade un boton publicar para subir a github».
- L3 T1 done: `bun run cms` → /admin/ (scripts/cms/plugin.ts dev-only plugin, admin/index.html, src/cms/); subtitle = `year` (no subtitle field); Borrar hides; uploads batched until Guardar; Publicar commits public/collections only, fast-forward only, refuses staged non-content files and branches with non-content commits ahead of origin/main. Checked by scripts/check-cms.mjs on a temporary copy with a bare remote; dist has no admin/CMS strings.
- L4 Review fixes (non-blocking findings): R1-001 the API also requires a loopback socket address; R3-001/R4-001 Publicar treats content-only commits ahead of origin/main as publishable (listed, pushed on retry) and a push failing after the commit says it stayed local; R3-002 check for the non-content-commit-ahead refusal; R4-002 the server tracks uploads pending regeneration (state `pending`, merged into Guardar, counted as unsaved, Publicar refused meanwhile; `regenerate` dropped from the save body); R4-003 git (60 s) and generator (15 min) timeouts with kill and report, `GIT_TERMINAL_PROMPT=0`; R4-004 collection.json's temp file in the project root, removed on failure. Each pinned in scripts/check-cms.mjs (21 checks).
- L5: independent verify met S1-S9; its advisories fixed inline (Origin port must match, unpublished history checked with git log so a reverted non-content commit still blocks, CMS temp file git-ignored); check-cms 23 checks.
