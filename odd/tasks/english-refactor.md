# English names and cleanup

Rename the remaining Spanish identifiers, ids, folders and non-image files to English, rename the
Spanish work notes and design prototypes, and remove unused or legacy code, keeping public URLs.

## Specs

- S1 Request: «Refactoriza el proyecto a nivel nombres de variables pasalo todo a ingles, salvo cosas de traduccion y nombres de imagenes para hacerlo homogeneo que ahi por ahi nombres de archivos con idiomas mezclados. Haz un repaso por si queda algo heredado y que no se este usando para eliminarlo y hacer limpieza»
- S2 Ids and URLs (L2): «Ids internos sí, URLs públicas no (recomendado)» — «carta→letter, diego→about, coleccion-0N→collection-0N. Se mantienen /amo y /collections/entre-tupes-… (título real). Los enlaces viejos siguen funcionando.»
- S3 Files (L2): «Sí, todos» — «poema.txt→poem.txt, retrato.mp4→portrait.mp4, cerrar-04.svg→close.svg y el material «Retrato» del modelo frame.glb → «Portrait».»
- S4 Docs (L2): «Sí, a inglés» — «Renombro carpetas y archivos y actualizo las referencias en DECISIONS.md y style.css.» (odd/tasks/*.md, design/selector-artistas, design/nav-bajoelencuadre)
- S5 CD case (L2): «Quitar solo la animación de apertura sin usar» — «Mantengo la geometría de la que depende el vuelo y borro el tween que nunca se reproduce.»
- S6 Code: rename `amoPath`/`amo` and other Spanish or legacy identifiers (`activeDiscY`, `navDdUl`); translate the ~20 Spanish code comments. User-visible copy (UI text, aria-labels, titles, alt text, poem, «Año»/«Artista»/«Todos», «Próximamente») stays: it is translation.
- S7 Cleanup (high-confidence unused, from the L3 inventory): `public/avatar.webp`, `public/favicon.svg`, CSS `.arrow-icon`/`.arrow-icon path`, `.nav-logo-dot`, exports used only inside their module (`Motif`, `CollectionKind`, `Artist`, `ArtistPhoto`, `avifSupported`), stale README (`galleryPath`, `avatar.svg`, «Coming Soon», "only typeface", missing files and checks) and stale comments (`/collection/<id>` in vite.config.ts, «Coming Soon» in style.css).
- S8 Case rig: «No pujedces refactorizar la caja para evitar que este ligado del proyecto anterior que era pero mantenga las animaciones etc?» — the invisible jewel case (`CASE`, lid, body, `lidAngle`, case-named fields and C keys) becomes a neutral mount/stand concept with no CD vocabulary, while every animation, layout, flight and pick behaviour stays identical.

## Tasks

- [x] T1 S2 S3 S6 S7 — code, data, files and cleanup — worker — done — commit: pending
- [x] T2 S4 — rename work notes and prototypes — worker (with T1) — done — commit: pending
- [x] T3 S5 — remove the unplayed open tween — worker (with T1) — done — commit: pending
- [x] T4 S8 — case rig → neutral mount, same motion — worker — done — commit: pending

## Log

- L1 Original request (verbatim): S1.
- L2 User decisions: ids «Ids internos sí, URLs públicas no (recomendado)»; files «Sí, todos»; docs «Sí, a inglés»; CD case «Quitar solo la animación de apertura sin usar».
- L3 Read-only inventory (explorer): code already almost all English; Spanish: `amoPath`/`amo` (collection.ts:148…, main.tsx, check-legacy-links.mjs:12), GLB material `Retrato` (scene.ts:2040,2046; check-frame-avatar.mjs), collection ids/folders `carta`, `coleccion-02…06`, `diego`, files `poema.txt`, `retrato.mp4`, `cerrar-04.svg`; ~20 Spanish comment lines (style.css:155-159; scene.ts:1177-1178, 2212-2213, 2465, 3141; main.tsx:468-469, 574, 680, 716, 725, 1200-1202). Risks: ids drive `/collections/<id>` URLs and build folders (vite.config.ts:80); `carta` is the target of old `#/carta/letter` links (collection.ts:174-181, check-legacy-links.mjs:31-39); json paths are relative to `<id>/` and `letterImages` uses `../entre-tupes-…/`; scripts read names (`check-scrollbar` needs `App`/`syncScrollbar`, `check-legacy-links` the path constants, `check-frame-avatar` the material name); localStorage keys `bajoelencuadre:touch-hint` and `devSpeed` stay.
- L4 Deployed before the refactor: `eabc080` on main.
- L5 T1–T3 (worker, uncommitted, renames via `git mv`):
  - S2: folders and ids `carta`→`letter`, `diego`→`about`, `coleccion-0N`→`collection-0N`
    (collection.json; `letterImages` `../entre-tupes-…` unchanged). `moveLegacyLinks` maps the former
    ids (`renamedIds`, a Map) for hash and `/collection/…` links and moves `/collections/coleccion-0N`
    to `/collections/collection-0N`; `/amo` and `/about` kept. vite.config.ts derives the build folders
    from collection.json (no hardcoded ids; stale `/collection/<id>` comments fixed).
    check-legacy-links: 6 new cases (42 in all).
  - S3: `poem.txt`, `portrait.mp4`, `public/close.svg`; frame.glb's material `Retrato`→`Portrait` by
    rewriting the JSON chunk (stdlib script kept outside the repo; JSON chunk still 5020 bytes padded,
    BIN chunk untouched, file 202824 bytes); scene.ts and check-frame-avatar.mjs read `Portrait`.
  - S6: `amoPath`→`letterPath`, `amo`→`letterLink` (main.tsx), `activeDiscY`→`frontRaise`,
    `navDdUl`→`navListEl`; the Spanish comments in scene.ts, main.tsx and style.css translated.
  - S4: odd/tasks → `zoom-controls`, `evolution`, `photobooks-without-envelope`, `remove-player`,
    `review-tracking`, `typography-ux`; design → `artist-selector/` (`01-a24-bar`, `02-film-edge`,
    `03-contact-sheet`, `04-step-by-step`) and `navbar/` (`01-floating-pill`, `02-colophon`,
    `03-negative-edge`, `04-full-screen-index`), design.json, DECISIONS.md, style.css and the odd notes'
    path references updated. Branch names and history text in the notes left as they were.
  - S5: removed `animateOpen`, `item.open`/`openTween`, `openCaseSize`, `openFit`, `lidAngle`,
    `openRoom`, `facing`/`screenRight`/`toCamera`, `fullyOpen`/`pickPhotobook`/`overPhotobook`
    (always false; also dropped from `PointerState`) and the C keys `openDuration`, `lidOpenAngle*`,
    `openFitPadding`, `openFitShortMargin`, `openTilt`, `openScale`, `openForward`, `openSpread`,
    `openRecede`, `openRaiseShort`, `openHoverTilt`. The lid and body stay at rest (closed), the pick
    plane at its size, `photobookRest` and the flight unchanged; `close()` only clears `opened`, so
    `viewBusy` no longer waits on it. DECISIONS.md (case rig, The cases) and PHOTOBOOK_ANIMATION.md updated.
  - S7: deleted `public/avatar.webp`, `public/favicon.svg`, `.arrow-icon`, `.nav-logo-dot`, the orphan
    «Coming Soon» comment; un-exported `Motif`, `CollectionKind`, `Artist`, `ArtistPhoto`,
    `avifSupported`; README fixed (`collectionPath`, frame/letter folders, type faces, «Próximamente»)
    and its tables gained `aboutHero.ts`, `devSpeed.ts`, `public/images`, the SVGs and five checks.
  - Checks: typecheck, lint, build green; check-info-rows, check-legacy-links (42), check-scrollbar,
    check-frame-avatar, check-frame-opening, check-page-zoom, check-about-page pass (baseline passed
    too). The dev server stopped listening after the folder moves and was restarted. CDP probe:
    `/amo` (letter in front, poem.txt 200 text, 4 images decoded), `/about` (hero 2560 px, video on
    `Portrait` readyState 4), `/collections/collection-02` and `/collections/coleccion-02` (both
    collection-02 in front, cover 200; soon, so the path settles on `/collections` as before).
- L6 Checkpoint commit `8af6520` (T1–T3 plus darker zoom veil and narrower mobile artist bar), full suite green. Slice is 603 lines (over ~400): renames are mechanical.
- L7 T4 (worker, uncommitted, on `317eb7e`): S8. The case became the mount: `body`/`lid` groups and
  `CASE` gone, the photobook hangs on `spin` at `photobookRest` = (`C.photobookOffset` 6, 0,
  `C.photobookFront` 3.6 − depth/2) mm (was lid x −70 + photobook x 76 mm, z 3.7 − depth/2 − 0.1);
  `caseWidth`/`caseHeight` → `pickWidth`/`pickHeight` (142 × 125), `caseDepth`, `lidPlate`,
  `hingeInset`, `photobookInset` gone, `caseScale` → `itemScale`, `geometries.casePick` → `pick`,
  `this.cases` → `this.items` (scripts updated), `lid.matrixWorld` → `spin.matrixWorld` in
  updatePhotobook and returnPhotobook; ~110 comments now say item/row/mount. No mesh was drawn or
  removed (body and lid were bare groups). Kept in src: the letter's `hinge` (its folds), `case`
  in `switch`, CSS «Normal case» (letter case), `toUpperCase`; src/devSpeed.ts:2 «0 in the lid»
  is outside the allowed surfaces. Gate: a CDP probe outside the repo stepping the scene in fixed
  20 ms frames (portrait video held on frame 0) recorded 30 states (rest, item 2, hover, lift
  30/60/100%, open, returning, closed, letter 30/60/100%, frame 30/60/100% at 1440 × 900 and
  390 × 844): 27 244 matrix numbers within 8.9e-16 of before; canvases identical except ≤7 px by
  one level in the frame states (two runs before differ the same way); page screenshots differ only
  in the wiggling ink icons, as between two runs before. DECISIONS.md («The mount», «The row») and
  PHOTOBOOK_ANIMATION.md describe the mount, with the case as history.
