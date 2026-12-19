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
| F15 | 35f396a R2-001: the T1 log line reads as if deleting algodon.webp were a mistake; only the leftover working copy was | odd/tasks/librillos-sin-sobre.md | open |
| F16 | 35f396a R3-001: the lid keeps its construction x after the hover pull was removed | src/scene.ts | answered (makeCase sets lid.position.x = CASE.hingeX * MM, scene.ts:1322, the hinge) |
| F17 | aeda70e R2-001 / R3-004: the intro's end relies on introOthersDelay + introOthersDuration ≤ introDuration (1.0 ≤ 1.05) with nothing enforcing it | src/scene.ts (C intro keys, playIntro) | open |
| F18 | aeda70e R3-001: crossing 650 px while a case is open jumped the row between 0° and −30° | src/scene.ts (turnRow) | resolved by a3e2a07 (phones keep the same turn) |
| F19 | aeda70e R3-002: facing / screenRight / toCamera are zero until the first resize calls turnRow | src/scene.ts (constructor) | open |
| F20 | aeda70e R3-003: no check that the open case's world pose matches for the turned and unturned row | scripts/ | open |
| F21 | 63073bd R2-001: the sheet-spreading formula is written twice (makeCase and blockLoft) | src/scene.ts | open |
| F22 | 63073bd R2-002: blockLoft sits between updateBooklet's doc comment and updateBooklet | src/scene.ts | open |
| F23 | 63073bd R2-003 / R3-resting-lift-coupling: restingLift/BACK_LIFT hand-copy LeafThrough 0.1.8's sheetRestingLift; no guard against a library upgrade | src/scene.ts | open |
| F24 | 63073bd R3-bound-depth-mismatch: the picking/flight bound stays 1.2 mm deep while a thick block is ~14 mm; edge-on clicks may miss | src/scene.ts | open |
| F25 | 63073bd R3-rest-pose-through-case: a thick block's back sits behind the invisible case back; flight clearance at release unproved for thick booklets | src/scene.ts (frameFlyingBooklet), scripts/check-booklet-roll.mjs | open |
| F26 | 63073bd R3-unverified-shader-injection: the paper-block shader only compiles at runtime | src/scene.ts (makePaperBlock) | answered (seen rendering in the browser at 780 and 645 px with no console errors; no automated check) |
| F27 | 8d4f392 R2-001/R2-002/R2-003/R2-004: comment wording (texture height range, stagger also scales the grain relief, hard-coded waver/strength constants that keep the tile seamless, an ambiguous DECISIONS sentence) | src/scene.ts, specs/BOOKLET_ANIMATION.md, specs/DECISIONS.md | open |
| F28 | 8d4f392 R2-005 / R3-edge-cache-unbounded: EDGE_MAPS never cleared (fine for a fixed gallery) | src/scene.ts | open |
| F29 | 8d4f392 R3-unverified-edge-rendering: normal-map sign and bowed band not checked visually | src/scene.ts | answered in part (edges seen rendering in the browser; relief direction not inspected closely) |
| F30 | 8d4f392 R3-zero-leaf-crash: paperEdgeMaps throws for zero leaves | src/scene.ts | answered (rowPageCount is at least 4 pages, so leaves ≥ 2) |
| F31 | 0dbda5a..8e511bf R2-nested-ternary-restScale: phone and desktop rest scale in one nested ternary; `near` reads like the camera near plane | src/scene.ts (layout) | open |
| F32 | 0dbda5a..8e511bf R2-unturn-coupling / R3-002: layout relies on turnRow having run and shares `unturn` by reference | src/scene.ts (turnRow, layout) | open |
| F33 | 0dbda5a..8e511bf R3-001: the turned phone row has no automated check; touch flip, drag, intro rise and opening on phones unseen | phone check | answered in part (tilted phone row seen at 645 px; the rest is in the user's phone check) |
| F34 | nav R3-002 (PRIORITY): on phones the info-table title shares the masthead row with Diego/Cerrar; a long title runs under the corner link | src/style.css (phone .album-info / masthead) | open |
| F35 | nav R3-001: with has-setlist gone, above 650 px (tablets, landscape phones) the arrows may sit under the Artista bar while reading | src/style.css | open |
| F36 | nav R3-003: short landscape hides the info rows, so dates, Próximamente and the picked artist are neither shown nor announced | src/style.css, src/main.tsx | open |
| F37 | nav R2-001/R2-002/R2-003: DECISIONS contradicts itself on info-table sizes; a CSS comment cites a 320 px column (now 360); README still describes the top-left wordmark link | specs/DECISIONS.md, src/style.css, README.md, src/main.tsx comment | open |
| F38 | nav R3-004: infoRows has no automated check (extract as a pure function with a small test) | src/main.tsx | open |
| F39 | tipografía R2-brittle-line-citation: F16 cites a line number instead of a symbol | odd/tasks/seguimiento-revisiones.md | open |
| F40 | tipografía R2-decisions-artista-label: DECISIONS says ARTISTA «Todos»; the code labels it Artistas | specs/DECISIONS.md | open |
| F41 | tipografía R2-open-by-key-temporal-coupling / R3-002: the keyboard focus handoff relies on openBook updating pointer().opened synchronously and on browsing() one frame after close; nested ternary | src/main.tsx | open |
| F42 | tipografía R2-readme-wordmark-still-stale: README main.tsx row still names the top-left wordmark (same as F37) | README.md | open |
| F43 | tipografía R2-redundant-landscape-arrow-translate: a short-landscape arrow translate is now dead | src/style.css | open |
| F44 | tipografía R2-soon-title-magic-bands: hideSoonTitle's bands, sizes and ink are unnamed constants tied to the current image files | src/scene.ts | open |
| F45 | tipografía R2-task-log-stale-after-id-rename: tipografia-ux log doesn't record the id rename; T rows still say pending | odd/tasks/tipografia-ux.md | open |
| F46 | tipografía R3-001: the touch hint can stay on screen if `revealed` toggles within its 6 s | src/main.tsx | open |
| F47 | tipografía R3-003: Índice keyboard handling untested and relies on anchors existing while the list is closed | src/main.tsx | open |
| F48 | tipografía R3-004 / R3-005: the new check-booklet-roll assertions read s.lens / s.bookletDurations and were never run; check-booklet's Enter path unproved | scripts/, src/scene.ts | open |
| F49 | tipografía R3-006: old /collection/<old-slug> links no longer resolve after the id rename | src/main.tsx (moveLegacyLinks) | answered (intentional: the rename hides the names; upcoming collections had no content) |
| F50 | tipografía R3-007: reduced motion on phones (turned row) unexercised | phone check | open |

## Log

- L1 (parent): findings copied from the review receipts of review-22cf0240320a5635,
  review-7d9a482fb4915d5a, review-3cc3e7ca2f65a5a1 and review-e83fe26b78f7cb05.
- L2 (writer): F2, F3, F6–F8 and F10–F14 fixed, F9 answered (user: "Primero corregir las
  observaciones abiertas"). `bun run build` green; the browser checks (check-booklet,
  check-booklet-roll) were not run.
