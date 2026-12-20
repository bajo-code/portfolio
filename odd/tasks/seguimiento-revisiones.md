# Seguimiento de las revisiones nativas

Non-blocking findings left by the approved native reviews, to fix as separate later work. None
reopens its review. Approved so far: the four cleanup slices (c46c57e, 2dbc8a2, e56f856, 3e53de1) the booklet commits (35f396a, aeda70e, 63073bd, 6224dbc+8d4f392, 0dbda5a+a3e2a07+8e511bf) the nav commits (7217cf4…11e5a66) and the type/UX block (1a5ef00…5dcc708). Every commit on the four branches is reviewed.

## Specs

- S1. Every advisory finding below is either fixed, or answered with why it stays, in a later
  commit that names its id.

## Tasks

| ID | Finding | Where | Status |
|---|---|---|---|
| F1 | c46c57e R2-002: a bare `false` stood for the removed listen flag | src/main.tsx | resolved by 2dbc8a2 (parameter removed) |
| F2 | c46c57e R2-003 / R3-002: `syncClone` lost its identity guard (`original !== source`); a different control with the same text could update the clone in place | src/main.tsx (bubble cursor) | fixed (syncClone rebuilds unless the element is the one cloned, `clonedFrom`; aliases dropped) |
| F3 | 2dbc8a2 R2-001: the ambient-light comment says it rises as the gallery lights go; it fades with them, so `viewAmbient` only acts briefly | src/scene.ts (setLens, ambientLight) | fixed (C and ambientLight comments: (ambientIntensity + viewAmbient·lens)·galleryLight, fading with the gallery lights) |
| F4 | 2dbc8a2 R2-002: spin blur keys and path dead | src/scene.ts | resolved by e56f856 (disc removed) |
| F5 | 2dbc8a2 R3-001: `overBooklet` no longer gated by a disc hit | src/scene.ts | resolved by e56f856 (disc removed) |
| F6 | 2dbc8a2 R3-002: no check pins updateViewPan/setLens equivalence | scripts or a unit check | fixed (check-booklet-roll: gallery y = lens·viewPanRise at every pose, camera x/y and offsetX 0, offsetY = raise·(1−lens); not run here) |
| F7 | e56f856 R2-001 / R3-002: grain size in two places (`paperGrain(size)` vs `GRAIN_SIZE`) | src/procedural.ts, src/scene.ts | fixed (the grain canvas is the one size: proceduralParams and fillProcedural read it) |
| F8 | e56f856 R2-002: the case-layers comment drops the insert, but CASE still reserves its depth, which sets the flight surface | src/scene.ts (CASE) | fixed (CASE comment: the insert layer stays as spacing for trayFront, the flight surface) |
| F9 | e56f856 R3-001: applyArt relies on inFrame resolving after its callback; a cover still queued at load timeout could miss its fallback | src/scene.ts (applyArt, inFrame, prepare) | answered (inFrame resolves only after its job runs, job timer calls done after run; stated by inFrame, applyArt kept) |
| F10 | 3e53de1 R2-001 / R3-001: README says check-booklet/check-album run on Surrender, Mutter, Citizen of Glass; they are stale until rewritten | README.md, scripts/ | fixed (README: check-booklet and check-album stale until rewritten; roll check needs a current album id) |
| F11 | 3e53de1 R2-002: DECISIONS routes paragraph mixes the hash model with the path model; collection.ts row says hash helpers | specs/DECISIONS.md, README.md | fixed (DECISIONS routes paragraph and README collection.ts row describe only the path model) |
| F12 | 3e53de1 R2-003: DECISIONS still says "The ten albums are final" | specs/DECISIONS.md | fixed (DECISIONS data bullet: collections with title, dates, artists and photos; neutral ids for upcoming) |
| F13 | 3e53de1 R3-002: deleting check-case-transition dropped the only checks of the lens reaching 1, its reversal and the 2.4 s / 1.9 s tweens | scripts/, specs/BOOKLET_ANIMATION.md | fixed (check-booklet-roll asserts lens 0→exactly 1, same path back, bookletDurations 2.4/1.9; BOOKLET_ANIMATION says so; not run here) |
| F14 | 3e53de1 R3-003: check-booklet opens via scene.openBooklet(), bypassing click/Enter/route entry points | scripts/check-booklet.mjs | fixed (check-booklet opens the booklet with Enter on the page, focus cleared, instead of scene.openBooklet(); not run here) |
| F15 | 35f396a R2-001: the T1 log line reads as if deleting algodon.webp were a mistake; only the leftover working copy was | odd/tasks/librillos-sin-sobre.md | fixed (librillos-sin-sobre L5: the deletion was intended, only the `git rm --cached` method slipped) |
| F16 | 35f396a R3-001: the lid keeps its construction x after the hover pull was removed | src/scene.ts | answered (makeCase sets lid.position.x = CASE.hingeX * MM, the hinge) |
| F17 | aeda70e R2-001 / R3-004: the intro's end relies on introOthersDelay + introOthersDuration ≤ introDuration (1.0 ≤ 1.05) with nothing enforcing it | src/scene.ts (C intro keys, playIntro) | fixed (playIntro clamps the neighbours' delay and duration to end by introDuration; C intro comment and DECISIONS say so) |
| F18 | aeda70e R3-001: crossing 650 px while a case is open jumped the row between 0° and −30° | src/scene.ts (turnRow) | resolved by a3e2a07 (phones keep the same turn) |
| F19 | aeda70e R3-002: facing / screenRight / toCamera are zero until the first resize calls turnRow | src/scene.ts (constructor) | fixed (the constructor calls turnRow once after the gallery and its vectors exist; resize no longer does, the turn being the same on every width) |
| F20 | aeda70e R3-003: no check that the open case's world pose matches for the turned and unturned row | scripts/ | answered (since a3e2a07 the row has one turn on every width, so there is no unturned pose to compare; a world-pose check needs a browser run) |
| F21 | 63073bd R2-001: the sheet-spreading formula is written twice (makeCase and blockLoft) | src/scene.ts | fixed (one module helper, blockLoft(block, sheetGap, pages), used by makeCase, the put-back and updateBooklet) |
| F22 | 63073bd R2-002: blockLoft sits between updateBooklet's doc comment and updateBooklet | src/scene.ts | fixed (the blockLoft method is gone; updateBooklet's doc comment sits on it again) |
| F23 | 63073bd R2-003 / R3-resting-lift-coupling: restingLift/BACK_LIFT hand-copy LeafThrough 0.1.8's sheetRestingLift; no guard against a library upgrade | src/scene.ts | fixed (comment on restingLift/BACK_LIFT; RESTING_LIFT_VERSION and a dev-only console.warn when leafthrough/package.json's version differs) |
| F24 | 63073bd R3-bound-depth-mismatch: the picking/flight bound stays 1.2 mm deep while a thick block is ~14 mm; edge-on clicks may miss | src/scene.ts | fixed (each case's picking box is bookletDepth deep, disposed in setAlbums; only pickBooklet reads it, the flight samples the paper itself) |
| F25 | 63073bd R3-rest-pose-through-case: a thick block's back sits behind the invisible case back; flight clearance at release unproved for thick booklets | src/scene.ts (frameFlyingBooklet), scripts/check-booklet-roll.mjs | answered (verified by reading: frameFlyingBooklet's envelope grows by half the block over bookletBlockMin a side and its body/lid clearance uses that envelope once `free` > 0; at the release nothing is drawn of the case, so a thick block behind its invisible back shows no intersection. Not proved: check-booklet-roll's clearance on a 12.75 mm block, a browser run with a current album id) |
| F26 | 63073bd R3-unverified-shader-injection: the paper-block shader only compiles at runtime | src/scene.ts (makePaperBlock) | answered (seen rendering in the browser at 780 and 645 px with no console errors; no automated check) |
| F27 | 8d4f392 R2-001/R2-002/R2-003/R2-004: comment wording (texture height range, stagger also scales the grain relief, hard-coded waver/strength constants that keep the tile seamless, an ambiguous DECISIONS sentence) | src/scene.ts, specs/BOOKLET_ANIMATION.md, specs/DECISIONS.md | fixed (texture height comment: rows a leaf's worth of thickness, 64..1024; bookletEdgeStagger also scales the grain relief; whole waver cycles keep the tile seamless, strength 0.45..1; DECISIONS paper sentence and BOOKLET_ANIMATION reworded) |
| F28 | 8d4f392 R2-005 / R3-edge-cache-unbounded: EDGE_MAPS never cleared (fine for a fixed gallery) | src/scene.ts | answered (shortcut comment on EDGE_MAPS: one entry per album and thickness for the fixed gallery; clear in setAlbums if collections ever swap) |
| F29 | 8d4f392 R3-unverified-edge-rendering: normal-map sign and bowed band not checked visually | src/scene.ts | answered in part (edges seen rendering in the browser; relief direction not inspected closely) |
| F30 | 8d4f392 R3-zero-leaf-crash: paperEdgeMaps throws for zero leaves | src/scene.ts | answered (rowPageCount is at least 4 pages, so leaves ≥ 2) |
| F31 | 0dbda5a..8e511bf R2-nested-ternary-restScale: phone and desktop rest scale in one nested ternary; `near` reads like the camera near plane | src/scene.ts (layout) | fixed (`near` renamed `lead`; phoneScale and desktopScale split out of restScale) |
| F32 | 0dbda5a..8e511bf R2-unturn-coupling / R3-002: layout relies on turnRow having run and shares `unturn` by reference | src/scene.ts (turnRow, layout) | fixed (turnRow writes this.unturn without a local alias; field and layout comments say turnRow runs in the constructor before any layout) |
| F33 | 0dbda5a..8e511bf R3-001: the turned phone row has no automated check; touch flip, drag, intro rise and opening on phones unseen | phone check | answered in part (tilted phone row seen at 645 px; the rest is in the user's phone check) |
| F34 | nav R3-002 (PRIORITY): on phones the info-table title shares the masthead row with Diego/Cerrar; a long title runs under the corner link | src/style.css (phone .album-info / masthead) | fixed (phones: the info title stops 84 px short of the table's right edge, ~15 px clear of «Cerrar» (69 px of EB Garamond italic 26.4 px), wrapping balanced: 236 px at 360, 266 at 390, 521 at 645; rows full width) |
| F35 | nav R3-001: with has-setlist gone, above 650 px (tablets, landscape phones) the arrows may sit under the Artista bar while reading | src/style.css | answered (phones: the arrows' band starts 86 px up, 68 on a short landscape phone, above the 58 px Artista bar; above 650 px the Artista control is the right edge's 180 px tab centred on the height, which meets the arrows only under ~296 px tall; style.css comment) |
| F36 | nav R3-003: short landscape hides the info rows, so dates, Próximamente and the picked artist are neither shown nor announced | src/style.css, src/main.tsx | fixed (short landscape: .info-rows visually hidden (sr-only pattern) instead of display: none, so the live region still announces them) |
| F37 | nav R2-001/R2-002/R2-003: DECISIONS contradicts itself on info-table sizes; a CSS comment cites a 320 px column (now 360); README still describes the top-left wordmark link | specs/DECISIONS.md, src/style.css, README.md, src/main.tsx comment | fixed (DECISIONS info table 360 px on desktop; CSS comment 360 px column; README main.tsx row without the top-left wordmark) |
| F38 | nav R3-004: infoRows has no automated check (extract as a pure function with a small test) | src/main.tsx | fixed (infoRows and datesOf pure in collection.ts; scripts/check-info-rows.mjs, node only, 7 cases pass) |
| F39 | tipografía R2-brittle-line-citation: F16 cites a line number instead of a symbol | odd/tasks/seguimiento-revisiones.md | fixed (F16 cites makeCase and CASE.hingeX, not a line number) |
| F40 | tipografía R2-decisions-artista-label: DECISIONS says ARTISTA «Todos»; the code labels it Artistas | specs/DECISIONS.md | fixed (DECISIONS: ARTISTA with the artist picked, or ARTISTAS «Todos» for every artist) |
| F41 | tipografía R2-open-by-key-temporal-coupling / R3-002: the keyboard focus handoff relies on openBook updating pointer().opened synchronously and on browsing() one frame after close; nested ternary | src/main.tsx | fixed (openFrom names the opener with its album before scene.openBook(), taken when the open state is seen; ternary split; focus moves in an effect once its target can take it, the title once enabled again, no fallback to «Diego» then) |
| F42 | tipografía R2-readme-wordmark-still-stale: README main.tsx row still names the top-left wordmark (same as F37) | README.md | fixed (README main.tsx row: info table in the top left, the name in the bar is the home link) |
| F43 | tipografía R2-redundant-landscape-arrow-translate: a short-landscape arrow translate is now dead | src/style.css | fixed (the short-landscape .album-arrow translate, equal to the base rule's, removed) |
| F44 | tipografía R2-soon-title-magic-bands: hideSoonTitle's bands, sizes and ink are unnamed constants tied to the current image files | src/scene.ts | fixed (SOON_TITLE: sample point, bands, type sizes, anchors and ink in one table naming the coleccion-02…06 cover/booklet-back files they were measured from) |
| F45 | tipografía R2-task-log-stale-after-id-rename: tipografia-ux log doesn't record the id rename; T rows still say pending | odd/tasks/tipografia-ux.md | fixed (tipografia-ux L13 records the 4fd201a id rename; T1 1a5ef00, T2 90145ae, T4 0ff531f + 4fd201a) |
| F46 | tipografía R3-001: the touch hint can stay on screen if `revealed` toggles within its 6 s | src/main.tsx | fixed (the hint effect's onCleanup sets the hint off with its timer and listener) |
| F47 | tipografía R3-003: Índice keyboard handling untested and relies on anchors existing while the list is closed | src/main.tsx | answered (onIndexKey comment: the list's links are always rendered, the closed panel only visibility: hidden; focus lands a frame after it opens. Keyboard behaviour needs a browser run) |
| F48 | tipografía R3-004 / R3-005: the new check-booklet-roll assertions read s.lens / s.bookletDurations and were never run; check-booklet's Enter path unproved | scripts/, src/scene.ts | answered (scene.ts has every member the checks read: lens, bookletDurations {open: C.readDuration 2.4, close: C.unreadDuration 1.9}, gallery, camera, updateViewPan, viewBusy and the rest; running check-booklet-roll and check-booklet's Enter path needs a browser run) |
| F49 | tipografía R3-006: old /collection/<old-slug> links no longer resolve after the id rename | src/main.tsx (moveLegacyLinks) | answered (intentional: the rename hides the names; upcoming collections had no content) |
| F50 | tipografía R3-007: reduced motion on phones (turned row) unexercised | phone check | answered (reduced motion on the turned phone row needs a phone or browser run; the code path is the same on every width: playIntro's reducedMotion branch) |
| F51 | c67e343 R2-001 / R3-001: a refused openBook leaves `opening` set; a later pointer or route open of the same album moves focus to Cerrar as if from the keyboard | src/main.tsx (openFrom) | fixed (openFrom names the opener only for the scene.openBook() call and clears it after, since the scene reports its open state synchronously (updateCursor); the isOpen computed also clears it on any open or close; openFrom checks busy() itself, so Enter/Space and the title click share the guard) |
| F52 | c67e343 R3-002: the pending focus target has no timeout; it can steal focus much later | src/main.tsx (focus effect) | fixed (handFocus: the target lapses after 2 s or at the next open/close, and is dropped if focus is meanwhile on anything but the page or the element that held it when asked) |
| F53 | c67e343 R2-002: new nested ternary with an implicit aboutLink default in the focus effect | src/main.tsx | fixed (canFocus: a switch over Cerrar, the title and Diego, anything else false) |
| F54 | c67e343 R2-003 / R2-004 / R3-004 / R3-005: `type` naming in hideSoonTitle; README bar row reads as two items; dev version check lacks a catch; check-info-rows extraction is fragile | src/scene.ts, README.md, scripts/check-info-rows.mjs | fixed (hideSoonTitle's `type` is `fontShare`; README: the name, itself the home link; the dev version check warns on a failed import; check-info-rows fails naming any other collection.ts top-level binding the extracted functions read) |
| F55 | c67e343 R3-003: the new focus handoff is unchecked in a browser | keyboard check | answered (needs a browser keyboard run, unchanged; the handoff now also lapses after 2 s and yields to a focus the user moved, F51–F53) |
| F56 | b4072cb R3-001 (PRIORITY): the 2 s focus lapse is not derived from the close timing (unreadDuration 1.9 s plus the case closing); focus may never return to the title after Cerrar | src/main.tsx (handFocus) | open |
| F57 | b4072cb R2-003 / R3-003: the opener relies on the scene reporting the open synchronously; `opening` cleared in two places | src/main.tsx | open |
| F58 | b4072cb R3-002 / R2-005: busy() guard now only in openFrom; Space/Enter merged; route opens during a flight are dropped | src/main.tsx | open |
| F59 | b4072cb R2-001 / R2-002 / R2-004 / R3-004: check-info-rows name matching (type refs, object keys, destructuring, regex import parsing); a focus comment contradicts the code | scripts/check-info-rows.mjs, src/main.tsx | open |
| F60 | ad65f4a R2-001 / R2-002 / R2-003: tooltip text duplicates aria-label ternaries; document.title re-implements the soon check instead of shownTitle; the blank-title fallback and the Índice badge/date expression repeated inline | src/main.tsx | open |
| F61 | ad65f4a R3-001: no check pins shownTitle/datesOf for soon and normal collections | scripts/check-info-rows.mjs | open |
| F62 | 73b44ef R2-001 / R3-001 (PRIORITY): Diego/Cerrar now use --mark-size but keep the old translate (-wordmark*.05) and comment, so they sit off the wordmark line; DECISIONS still says 1.1x the wordmark | src/style.css, specs/DECISIONS.md | open |
| F63 | 73b44ef R2-002 / R2-003: arrow clamp hard-codes 44px+10px as 54px; `bottom` in publishBottom holds negated NDC | src/style.css, src/scene.ts | open |
| F64 | 73b44ef R3-002 / R3-003: --scene-bottom publication untested; the arrows' 0.4 s top glide may run under reduced motion | src/scene.ts, src/style.css | open |

## Log

- L1 (parent): findings copied from the review receipts of review-22cf0240320a5635,
  review-7d9a482fb4915d5a, review-3cc3e7ca2f65a5a1 and review-e83fe26b78f7cb05.
- L2 (writer): F2, F3, F6–F8 and F10–F14 fixed, F9 answered (user: "Primero corregir las
  observaciones abiertas"). `bun run build` green; the browser checks (check-booklet,
  check-booklet-roll) were not run.
- L3 (writer): every open finding closed (user: "Primero corregir las observaciones abiertas",
  "continua"): F15, F17, F19, F21–F24, F27, F31, F32, F34, F36–F46 fixed; F20, F25, F28, F35, F47,
  F48, F50 answered; F16's citation reworded (F39). `bun run build` green;
  `node scripts/check-info-rows.mjs`: 7 cases pass. Not run: the browser checks (check-booklet,
  check-booklet-roll, check-album); the phone title wrap (F34) and the focus handoff (F41) not seen
  in a browser.
- L4 (writer): F51–F54 fixed, F55 answered (c67e343 review). `bun run build` green;
  `node scripts/check-info-rows.mjs`: 7 cases pass, and fails naming the binding when infoRows
  reads another top-level one (tried on a scratch copy). The focus handoff not seen in a browser.
