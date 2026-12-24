# Librillos sin sobre, en el arco diagonal de A24

Remove the lab envelope so the booklets sit directly in the row, lay the row on the diagonal arc of
a24.raviklaassens.com and play its load-in animation. Branch `feat/librillos-sin-sobre`, on top of
`chore/quitar-reproductor`; not pushed.

## Specs

- S1. "Eliminar envoltorio y mostrar los booklets directamente": no envelope (graphite cloth,
  window, label, hover pull, slide and fall) anywhere; each collection is its closed booklet, its
  cover facing the camera, in the row.
- S2. "Mantener relacion aspecto con los booklet": the booklet keeps its real proportions (square
  pages, a 2:1 spread when open) and its thickness; nothing is stretched.
- S3. "que se puedan rotar tambien": the front booklet can still be turned over (drag, as today
  with the envelope, and Space where the row already uses it) to show its back cover
  (booklet-back), and back.
- S4. "prefiero mantener el slider original": opening, reading (spreads on desktop, single pages
  on phones), the artist setlist, closing, the routes and old links behave as today; the booklet
  opens with today's flight, without the envelope stage.
- S5. Arc (user chose "La entrada y el arco" from a24.raviklaassens.com): on desktop the row is
  the site's diagonal arc. Reference from the site's code (reimplement, do not copy): row group
  rotation x −30°, y −30°, scale 1.08; per item d = index − position, a = 0.35·d,
  x = sin(a)·2.3·2.4, z grows with |d| as 2.4 − 2.4·cos(a), rotation.y = −a, front item lifted
  slightly (leadY 0.06), others scaled max(0.8, 1 − |d|·0.12). On phones (≤ 991 px in the
  reference, use the project's own phone breakpoint) the row is screen-aligned, not diagonal:
  neighbours step aside and down, front item larger, neighbours peeking at the screen edges.
  Adapt the numbers to this scene's units and camera; tuning goes in `C`.
- S6. Entry (same choice): on load, once the front cover is ready, the front booklet rises from
  below and slightly behind, starting edge-on and turning to face the camera while it grows to
  about 0.8× and then 1×; then the neighbours appear outward one by one (about 0.07 s apart), each
  growing from nothing and coming forward from depth, with the energy ease cubic-bezier(.32,.72,0,1)
  (reference: front lands over ~1.05 s, neighbours over ~0.9 s starting ~0.1 s later, stagger
  offset 0.28·min(|d|,4)/4). The camera does not move. It fits with the existing preloader and
  respects prefers-reduced-motion (no flight, just show).
- S8. "no da sensacion de que sea un libro, parecen dos hojas de las que luego salen hasta 160
  paginas... hay que dar mas sentido comun al diseño por esta parte": the closed booklet has a real
  paper block with thickness that follows its page count (stacked page edges visible on the three
  open sides and a spine on the bound side), so edge-on (load-in start, flip, hover tilt) it reads
  as a book, not a sheet; while open, the page stacks on each side follow how far the reader is.
- S9. "incluso aumentar mas el tamaño de los booklets en el slider como la web de a24": the
  booklets in the row are larger, the front one close to the share of the screen the front disc
  takes on a24.raviklaassens.com (about half the width on desktop), without crowding the caption,
  the header or the arrows.
- S10. "hay alguna forma de mejorar la textura del borde para que parezca mas organico como
  acumulacion de hojas?": the paper block's edges read as an organic stack of real sheets, not
  even printed stripes: sheets slightly misaligned (tiny per-leaf offsets giving relief), leaves
  grouped in signatures with a slightly deeper groove between them, uneven tone and spacing per
  leaf with paper grain, and a fore-edge that is not perfectly flat (a slight bow from the
  binding). Matches real photobook edges; stays subtle.
- S11. "para la vista movil habria que hacer mas grande el objeto central y mas pequeño y
  espaciado los laterales que no son el principal" (with a screenshot of a24.raviklaassens.com on
  a phone: the front disc large in the middle, the neighbours much smaller, lower and spaced out,
  only half of each peeking at the screen edges).
- S12. "ademas en la version de mobile, los articulos estan un poco inclinados, no de frente"
  (A24 phone screenshot: the discs keep the diagonal tilt on phones; only their placement is
  screen-aligned).
- S7. Tuning in `C`; `bun run build` passes; README.md, specs/DECISIONS.md (envelope section →
  replaced, arc and entry recorded, envelope listed as replaced) and specs/BOOKLET_ANIMATION.md
  updated where they describe the envelope or the row.

## Tasks

| ID | Specs | Route | Commit |
|---|---|---|---|
| T1 | S1, S2, S3, S4, S7 | worker: remove the envelope, booklet directly in the row, flip shows the booklet back | f63507e |
| T2 | S5, S6, S7 | worker: diagonal arc (desktop) and screen-aligned row (phones), load-in animation | 0ee19e8 |
| T3 | S1–S6 | parent: browser check desktop and phone widths | |
| T7 | S12, S7 | worker: keep the row's diagonal turn on phones, screen-aligned placement | f37d858 |
| T6 | S11, S7 | parent inline: phone row (C.phone*, layout scale of neighbours) | d9eb7c3 |
| T5 | S10, S7 | worker: organic page-edge texture and relief on the paper block | ec328be |
| T4 | S8, S9, S7 | worker: booklet thickness by page count and larger booklets in the row | f55d33b |

## Log

- L1 (user): "Estoy pensando en eliminar el envoltorio y que sean fotolibros booklet directamente,
  habria que añadirle alguna animacion muy parecido a la actual pero sin el envoltorio de por medio.
  La idea del envoltorio era porque anteriormente el proyecto heredado tenia la caja de un cd y
  ahora ese concepto no casa, un librillo no sale de un envoltorio, deberia de ser el libro
  directamente, que se puedan rotar tambien. - Eliminar envoltorio y mostrar los booklets
  directamente, - mostrar alternativas de animacion al pulsar los booklets. - Mantener relacion
  aspecto con los booklet"
- L2 (user, after a CSS prototype of four opening animations A–D): "Vale, la verdad es que no me
  gusta ninguna, prefiero mantener el slider original o el que se puede apreciar en
  https://a24.raviklaassens.com/ cuando entras a la web."
- L3 (user): from A24 take "La entrada y el arco".
- L4 (evidence): the A24 site is by the same author as the Discography base and shares its energy
  ease and several constants (depthGap, leadY, hover tilt 0.21, drag 0.95, friction 0.89); its
  diagonal comes only from rotating the row group (−30°, −30°). Full reference measured from its
  bundle in S5/S6.
- L5 (T1 worker): envelope removed from src/scene.ts (makeEnvelope, drawEnvelopeFront, clothCanvas,
  envelopeRect, ENVELOPE_PAPER, loadEnvelopeFonts/envelopeLabelPaper, the `C.envelope*` keys, the
  shader's envelope shade uniforms, the hover pull of the lid and the slide/fall in the layout); the
  case rig (lid, body, bookletRest, CASE, lidAngle, open tween) and the booklet's place in the lid
  untouched, so the closed LeafThroughObject (cover page 0, back page `booklet-back`) is what the
  row shows and the spin group flips. `bun run build` (tsc && vite build): green, built in 3.04 s.
  DECISIONS/README updated; BOOKLET_ANIMATION had no envelope text (its "envelope" is the flight's
  depth bound). public/envelope/algodon.webp: its deletion is intended (the envelope is gone);
  only the method slipped: `git rm --cached` staged it and left the working copy on disk
  (untracked) for the parent to remove. Not checked in a browser (T3).
- L6 (T2 worker): the row already had the reference's arc formula (same author); src/scene.ts now
  takes its numbers as they are, since unit and camera coincide (60 mm unit: the 120 mm booklet is
  the 2-unit disc; camera 4.4 at 40°): `galleryRotX`/`galleryRotY` −22 → −30, `hGap` 2.8 → 2.3,
  literals moved to `C` (`arcStep` 0.35, `arcSpan` 2.4, `inactiveStep` 0.12). Phones (≤ 650 px):
  row unturned, `phoneStep` 1.6, `phoneDrop` 0.16, `phoneRecede` 0.5, `phoneLeadScale` 1.1
  (`hGapNarrow` removed). The turn and the open pose/directions derived from it moved to `turnRow`
  (called by resize), so the open case and the flight (world matrices) are unchanged on screen.
  Intro: front rises `introRise` 1, `introBack` 0.5, turns from `introTurn` 90°, over
  `introDuration` 1.05 s; neighbours `introOthersDelay` 0.1 s, `introOthersDuration` 0.9 s, the
  existing stagger (0.28, max 4) and glide ease. `bun run build`: green, built in 2.41 s. Local z
  sign kept as the reference (outer booklets toward the camera in the row's space; with the turn
  the right side comes forward). Not checked in a browser (T3).
- L7 (user, with a screenshot of the booklet edge-on at the start of the load-in, a single thin
  line): "habria que moejorar precisamente esto. no da sensacion de que sea un libro, parecen dos
  hojas de las que luego salen hasta 160 paginas... hay que dar mas sentido comun al diseño por
  esta parte, por lo otro me parece correcto, incluso aumentar mas el tamaño de los booklets en el
  slider como la web de a24"
- L8 (evidence): side by side at 1449 px, the A24 front disc is about 750 px wide and this row's
  front booklet about 480 px; the neighbour on the right comes forward and up on both, as A24
  does. The −30° angle stays ("por lo otro me parece correcto").
- L9 (T4 worker): LeafThrough 0.1.8 has no page thickness or edges (only `paper.sheetGap`), so
  src/scene.ts sizes a paper block per album (`blockThickness`: `bookletPageCount` or one page a
  photo plus covers, `bookletLeaf` 0.15 mm, `bookletCoverBoard` 0.3 mm, 1.2..14 mm: the concert
  collection 12.75 mm, the four-page ones 1.2 mm), widens the sheet gap per draw so the sheets span
  it everywhere (`stackLoft`/`blockLoft`; LeafThrough's piles then follow the reading), and adds
  `makePaperBlock`: top/bottom/fore-edge walls with a hairline a leaf and the covers' edges, a
  spine in the album colour, bent by the same deform, child of the flight bound (hidden with it in
  the reader). Sheets stay tucked while closed. Bound depth = block + `bookletBulgeRoom` 1.2 mm,
  seated 0.1 mm under the lid plate, bend about its middle (`bookletHalfDepth` uniform), reader rig
  offset and flight envelope (+half the block over 1.2 mm) follow; `bookletStackOut` and
  `bookletTuckUntil` removed. Row: `rowScale` 1.56 (places and booklets, not the open case's pose
  or `openScale`), capped by `rowFitHeight` 0.62 of the screen height, phones `rowScaleNarrow` 1.2,
  short screens 1: about 750 px at 1449 × 1278. `bun run build`: green, built in 3.02 s. Not
  checked in a browser, nor the roll check (its resting-stack and plate expectations predate the
  block).
- L10 (user, after seeing the paper block): "me gusta pero hay alguna forma de mejorar la textura del
  borde para que parezca mas organico como acumulacion de hojas?"
- L11 (T5 worker): src/scene.ts `paperEdgeMaps` draws the block's edge once per album and
  thickness (seeded by its id, cached in `EDGE_MAPS`): a colour canvas and a normal map from the
  same leaves, 256 wide repeating every `bookletEdgeTile` 40 mm, `bookletEdgeTexels` 8 rows a leaf
  (64..1024; 680 for 12.75 mm). Per leaf: thickness ±`bookletEdgeSpacing` 0.25, tone
  ±`bookletEdgeTone` 0.035, offset ±`bookletEdgeStagger` 0.02 mm plus its signature's
  ±`bookletEdgeSignatureStagger` 0.03 mm (`bookletEdgeSignature` 8 leaves); hairlines waver
  `bookletEdgeWobble` 0.25 of a leaf, are grooves `bookletEdgeGroove` 0.03 mm deep and
  `bookletEdgeGrooveWidth` 0.2 of a leaf wide, ×`bookletEdgeSignatureGroove` 1.6 and
  `bookletEdgeSignatureShade` 0.08 darker between signatures; fibre grain `bookletEdgeGrain` 0.03;
  normal map at `bookletEdgeRelief` 0.6. `makePaperBlock`: top, fore-edge and bottom are one band,
  the fore-edge's ends drawn in `bookletEdgeBow` 0.25 mm and corners rounded `bookletEdgeCorner`
  1 mm, inside `bookletBlockInset`, so thickness, bounds, row and flight are unchanged; the normal
  map is disposed with the map. `bun run build`: green, built in 3.01 s. Not checked in a browser.
- L12 (user, with a screenshot of A24 on a phone): "para la vista movil habria que hacer mas grande
  el objeto central y mas pequeño y espaciado los laterales que no son el principal". Reference from
  A24's code (L4 exploration): on phones the front item scales 1.5 and the others 0.6, offset per
  place (d·2.2, −min(|d|,2.5)·1, −min(|d|,2.5)·0.5), and the row scale fits so the neighbours
  just peek at the screen edges.
- L13 (evidence, T6): phone row now front 1.5 / sides 0.6 (phoneLeadScale, phoneSideScale),
  phoneStep 2.05, phoneDrop 0.55, rowScaleNarrow 0.88. Browser: at 645 px the front booklet takes
  ~62% of the width and the neighbour is small, lower and peeks at the edge; at 390×844 (iframe)
  ~68%, same peeking. Build green.
- L14 (user, with the same A24 phone screenshot): "ademas en la version de mobile, los articulos
  estan un poco inclinados, no de frente". On A24 the row keeps its −30°/−30° turn on phones and
  only the per-place offset is mapped through the inverse of the row's rotation (L4/L12); here
  turnRow sets the turn to 0 on phones.
- L15 (T7 worker): src/scene.ts `turnRow` turns the row −30°/−30° on every width and keeps the
  turn's inverse (`unturn`); on phones `layout` adds (offset·phoneStep, −|d|·phoneDrop,
  −|d|·phoneRecede)·rowScale rotated by `unturn`, so with the gallery's uniform scale the places
  land on screen exactly where the flat row put them, the booklets turned with the row
  (activeDiscY, the flow dip, the intro rise and the lean stay in the row's space, as on desktop).
  facing/screenRight/toCamera come from the same turn, now equal on both sides of 650 px, so the
  open case, the neighbours' way aside and the flight are screen-correct while open across the
  breakpoint. Drag moves `position` only (screen-aligned through the mapped offsets); the swipe
  push is mouse-only (hover). Front booklet's projected width (three.js, box with a 12.75 mm
  block): 390 × 844 0.685 → 0.659 of the width, 645 × 900 0.469 → 0.453, so `rowScaleNarrow`
  0.88 kept; no C keys changed, A24's extra neighbour turn not added. `bun run build`: green.
  Not checked in a browser.
