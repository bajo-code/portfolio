# Quitar el reproductor y el código heredado de Discography

Remove the CD player, audio and every unused Discography leftover from bajoelencuadre, keeping
the booklets, their animations and the envelope. Branch `chore/quitar-reproductor`; not pushed.

## Specs

- S1. "Toda la parte del reproductor nos sobra": remove the CD player (makePlayer and its helpers,
  screen, buttons, spin, insert/eject, Listen), the audio previews (createPreviews, Apple previews),
  the transport row, the Booklet/Apple/Spotify/Listen/Buy buttons and links, track and store data
  types, and scripts/fetch-tracks.mjs.
- S2. "tan solo necesitamos los booklets, las animaciones, el envoltorio": the row of envelopes, the
  envelope's hover pull, slide and fall, opening a booklet, its flight, reading it (spreads on
  desktop, single pages on phones), the artist setlist, closing it and every route to it must
  behave exactly as before. The invisible case rig (lid, body, CASE, lidAngle, the open tween,
  bookletRest) that the booklet's flight is computed from stays; only its never-drawn meshes go.
- S3. "elimina lo que no se use": remove what is loaded or built but never shown: the printed disc
  (makeDisc, setArt, locateDisc/findDiscInScan, spin blur, back material, hub, discRest, the
  `disc`/`discSmall` fields and their preloading in vite.config.ts), the back insert (insert canvas,
  prints.insert, loadInsert's insert half), the hidden base shell, tray and lid shell meshes and
  their materials and wear canvases, disc/tray-only procedural maps, player-only CSS and bubble
  modes, and the debug overlay if it only reports player/preview data. Keep the cover and
  booklet-back prints (booklet pages).
- S4. Decision (L3): dragging the front envelope still turns it over to show its back ("Girar").
- S5. Old links keep working: `#/<id>/open`, `#/<id>/listen` and `?listen` still land on the
  booklet (or the row), never an error.
- S6. Checks and docs: remove scripts/check-insert-path.mjs and scripts/check-case-transition.mjs,
  trim the player/Apple/Spotify parts of scripts/check-album.mjs, the disc/back handling of
  scripts/optimize-images.mjs and scripts/download-covers.sh; keep scripts/check-booklet-roll.mjs.
  Update README.md, specs/DECISIONS.md and specs/BOOKLET_ANIMATION.md so they no longer describe
  removed features.
- S7. `bun run build` (tsc + vite) passes with no unused-symbol errors.

## Tasks

| ID | Specs | Route | Commit |
|---|---|---|---|
| T1 | S1, S2, S3, S4, S5, S7 | worker: src/scene.ts, src/main.tsx, src/collection.ts, src/procedural.ts, src/style.css, vite.config.ts, public/albums/collection.json | a14616b |
| T2 | S6, S7 | worker: scripts/, README.md, specs/ | 76c3522 |
| T3 | S2, S4, S5 | parent: browser check of the row, envelope, open/read/close, setlist, drag flip, old links; independent verify (Risk item 6) | see below |

## Log

- L1 (user): "Si, añadelo a las tareas y elimina lo que no se use. Toda la parte del reproductor nos
  sobra, tan solo necesitamos los booklets, las animaciones, el envoltorio."
- L2 (evidence, explorer): the player and audio are unreachable from the UI; the case's lid/body
  transforms drive the booklet flight (updateBooklet, frameFlyingBooklet, layout) and must stay;
  the top of updatePlayer (bookletAway, gallery pan, setLens) is the booklet's view pan and must be
  moved out before the rest is deleted; setLens uses C.playerFOV/playerAmbient/insertPan for the
  booklet camera (keep, renaming allowed).
- L3 (user): keep turning the envelope over on drag ("Mantenerlo").
- L4: the uncommitted Apple Garamond font change is set aside in `git stash` ("fuentes Apple
  Garamond (pendiente de licencia)"), not part of this branch.
- L5 (evidence, T1): a14616b, 275 insertions / 3113 deletions. One slice past ~400 lines because it
  is almost all deletion of one coupled feature (scene and UI call each other); review it as one
  removal. Build green; browser: row loads, clicking the front envelope opens the booklet
  (single page, Cerrar, setlist tab), Cerrar returns to the row, /listen lands on the booklet, no
  console errors. Old links now open the booklet on first load (readOnReveal), as in-page
  navigation already did. setLens lost its always-0 rise; player C keys renamed viewFOV,
  viewAmbient, viewPanRise with the same values.
- L6 (evidence, T2): check-album.mjs keeps the booklet and data checks only (no /listen, previews,
  store links); optimize-images.mjs and download-covers.sh handle covers and booklet backs only
  (no disc/back, discSmall, find_scans); check-booklet-roll.mjs calls updateViewPan for the
  removed updatePlayer; check-booklet.mjs calls scene.openBooklet() for the removed Booklet button.
  README, DECISIONS (The discs and The player removed, The cases trimmed to the invisible rig) and
  BOOKLET_ANIMATION describe no player, disc, insert, previews or store links. `bun run build`
  green; `node --check` passes on the kept scripts; the grep for removed names hits only
  check-insert-path.mjs, check-case-transition.mjs and fetch-tracks.mjs, whose deletion (git rm)
  is left to the parent. Browser checks not run; check-booklet.mjs and check-album.mjs already
  predated the bajoelencuadre data (album ids, per-artist photos) and need a rewrite to run.
- L7 (evidence, T3): independent verify: no blockers; S1, S3, S6, S7 pass; S2, S4, S5 pass
  statically (same math for view pan, lens, clearance, row spacing). Browser: /open and /listen land
  on the booklet; open, read and close work; no console errors. Drag-to-flip not confirmed at
  runtime (synthetic pointer events did not reach the scene), left unverified. Stale doc lines in
  CLAUDE.md and BOOKLET_ANIMATION.md fixed.

