# bajoelencuadre: what is built and the decisions to keep

The reference between sessions: what exists, and the decisions from review that later work must
respect, including looks that were tried and rejected, and at the end the known gaps and the ideas
not planned. Nothing is open: the project is complete (1 November 2026). How to run the project,
its layout, the data scripts and the checks are in [README.md](../README.md); the photobook
animation's implementation is in [PHOTOBOOK_ANIMATION.md](PHOTOBOOK_ANIMATION.md).

Until 31 October 2026 all of this was a dated log of every round of work, about 1,650 lines, in a
`ROADMAP.md` at the repository's root; a slimmed roadmap of open items followed until the last of
them closed on 1 November 2026. That history is in git (commit `fe2455b` and before, and `4a7b195`
for the last roadmap); this file keeps only what still applies. Keep it that way: when something lands or a decision changes,
update the section it belongs to rather than appending a dated entry.

## What is built (31 October 2026)

- **The gallery**: the closed photobooks, bare, their covers to the camera, on the diagonal arc of
  a24.raviklaassens.com (desktop) or, on phones, still turned but placed square to the screen, browsed
  by drag, wheel, arrow keys and touch, with hover tilt, a bubble cursor and the front one's info
  table in the top left corner. Dragging the front photobook turns it over to show its back cover (`photobook-back`).
- **The mount**: each row item's invisible stand (`makeRowItem`), none of it drawn: its `spin` group
  holds the photobook at its resting pose (`photobookRest`: `C.photobookOffset` 6 mm right of the
  pivot, the front of its bounds `C.photobookFront` 3.6 mm in front of it) and its `group` the pick
  plane (`C.pickWidth` × `C.pickHeight`, 142 × 125 mm). The flight starts from that resting pose
  in the row. It replaced an invisible, always closed CD jewel case (lid, body, `CASE`) at the same
  pose, so nothing moved (world matrices within 1e-15 of before). The case's open tween, no longer
  played (its lid swing, phone V, the neighbours' way aside and their `open*`/`lidOpenAngle*`
  tuning), was removed before that; `close()` only lets go of the opened collection and no longer
  holds the view busy.
- **The photobook**: a LeafThrough `LeafThroughObject` in the gallery's own scene. It lifts straight
  out of the row toward the camera (a direct lift), lands read head-on, and turns its pages as a spread (desktop) or one
  page at a time (phones, where the back cover turns and shuts it back onto the cover). Close or
  Escape play the same path back.
- **The row's other kinds** (`kind` in collection.json, evolución 3.2): `photobook` (the above),
  `letter` and `about-frame`; see "The letter and the picture frame" below.
- **Routes** in the path (`/collections` for the row, `/collections/<id>` for a photobook, `/amo` for the letter, `/about`, `/polaroids`),
  one history entry per view, jumps for distant changes and steps for adjacent ones; an about
  page. Any other path (the CD version's `/open`, `/listen` and `?collection=` links among them) goes
  to the gallery's start. The build writes the page into a folder for each view
  (`collections/<id>/index.html`, `amo/index.html`…), so on GitHub Pages a link straight to one
  answers 200 rather than through `404.html` (kept for the older `/collection/…` links); Pages
  redirects `/amo` to `/amo/`, and the page drops a trailing slash (`moveLegacyLinks`, checked by
  `scripts/check-legacy-links.mjs`); before, `/amo/` landed on the row with the letter shut.
- **Loading**: AVIF artwork at the drawn sizes with WebP twins, small copies first on phones,
  self-hosted type, procedural textures from a worker, a reveal that waits for the front item and
  its neighbours only, the rest arriving one job per frame. Lighthouse 12.8 (1 November 2026): 76
  mobile, 98 desktop; on a slow 4G phone the row is up in 5 s (was 12).
- **The Polaroids page** (`/polaroids`): instant.ryanyee.me's 3D stream of Polaroids, fed from the
  drop-in folder `public/polaroids/`, with blank frames filling it and a route per photo; see "The
  Polaroids page" below.
- **The data**: `public/collections/collection.json` (with the Polaroids page's switch and hidden photos,
  `polaroids`, and the about page's poem and its author, `about`, moved there from the code in T4 of
  odd/tasks/cms.md so the CMS edits them; the page renders as before) and `public/collections/<id>/`: the collections, each
  with its title, dates, artists and their photos, its cover and photobook pages recorded in
  `sources`; the upcoming ones (`soon`) have neutral ids (`collection-02` …). The photobook pages are
  drawn from the originals in `source/collections/` by `scripts/build-photobook-pages.mjs` (The data, below).
- **The CMS** (`bun run cms`, `/admin/`; README, CMS): the owner's local panel to edit the metadata
  (owner's choice «Solo en local»): a dev-server plugin (`scripts/cms/plugin.ts`, `apply: 'serve'`) with
  its page (`admin/index.html`, `src/cms/`), absent from the build; its API refuses a non-loopback
  connection, Host or Origin. collection.json has no subtitle field, so the subtitle it edits is `year`, the line the
  page shows under the title (the info table's «Año», the Índice's dates); the title is `title`.
  «Borrar» only hides (`hidden`, the owner's «ocultar»); nothing is deleted. Edits wait in the page
  until «Guardar», which writes collection.json atomically and runs the generator for the collections
  touched. A name close to an existing artist's (normalised, edit distance 1–2, or one inside the
  other) is asked about before a new artist is made. «Publicar» commits only `public/collections/`
  and pushes to main only as a fast-forward, and refuses while other files are staged or the branch
  has unpublished commits touching other files, so code never goes out with content; content-only
  commits ahead (a push that failed after its commit) count as publishable, so a retry finishes the
  push. It refuses while uploads await Guardar's regeneration. Git and the generator run with
  timeouts (60 s, 15 min) and git never prompts; past one, the output is cut off, the process gets
  SIGTERM then SIGKILL, and the panel is freed only once it has exited. The generator runs once per
  collection so a failure names it; an unreadable upload can be discarded to `source/.cms-rejected/`
  (moved, never deleted). The publish guard counts merge commits' own changes
  (`--diff-merges=first-parent`). Added from the owner's ideas (T2): the intro text, whose limit is the
  generator's page box, not a word count, so the server measures it with the generator itself and
  Guardar refuses a text that does not fit; captions suggested from the scan names (date and film),
  only ever taken by the owner; a table view with «Sin pie»/«Ocultas» filters and «Pegar pies»;
  «Salud» warnings that block Publicar only for a visible photo's missing pages (a hidden photo's
  pages may be gone, as one in the real data is); and the deploy status from GitHub Actions (gh, else
  the public API) after Publicar. T3: «Encuadre» shows the original with the page's box over it and
  previews both pages drawn by the generator's own composePage on the server (nothing written); a click
  sets `focus`, a drag `crop`, free in shape because the generator fits a crop whole in the box its shape
  picks. «Reordenar»: the artists' order is their array order in collection.json (the photobook's; the
  artist list sorts by name), a photo's is its original's NN, so Guardar renumbers the originals (two
  passes through dot-named temporary files, all undone on any failure) and moves each entry, keeping its
  old page paths so the generator removes those pages. «Historial» lists the content commits and
  «Deshacer» is `git revert --no-edit` of a content-only non-merge commit as a new local commit for
  Publicar, aborted when it does not apply cleanly; never reset or forced. It reverts public/collections
  only: the originals are not in git, so a later Guardar redraws from them. check-cms runs its Vite with
  its own cache dir: sharing node_modules/.vite rewrote the deps of a dev server already running (504
  for three and leafthrough until it restarts). T4: «Nueva colección» (created at once, locked with `soon`,
  the site's own lock, at a chosen place among the photobooks; a neutral `collection-NN` id offered),
  covers and back pages through `scripts/optimize-images.mjs` (the old files set aside first, because it
  makes the small copy only when missing, and put back if it fails), the row's order (photobooks only;
  the letter and the frame stay last, as `loadCatalog` sorts them anyway; every write puts the row in that
  order rather than refusing a hand-edited one); Polaroids uploaded as `YYYY-name` and re-encoded by sharp
  (upright, same format, high quality, no EXIF/GPS/XMP left, since they are published), hidden
  (`polaroids.hidden`, which the site's scan and the build leave out, and whose files Publicar leaves
  local), removed to `source/.cms-rejected/polaroids/`, opened (`polaroids.open`); Guardar checks only the
  ids being hidden against the folder and drops stored ones whose file is gone. The letter's `poem.txt` and
  lock; the about page's poem, its author and photo (sharp, 2560 × 1920 AVIF and WebP). Publicar's allowlist is
  `public/collections/`, the Polaroids' images (not their README) and `about-hero.*`; it reads
  `git status --porcelain=v1 -z` (names unquoted, renames with both names) and hands `git add` and
  `git commit` the changed paths themselves on stdin (`--pathspec-from-file=- --pathspec-file-nul`, each
  `:(literal)`), since a pathspec matching nothing (no Polaroids yet) stops `git add`, accented names came
  quoted, and hundreds of paths passed Windows' command-line limit. Renumbering writes each rename to a
  journal (through a temporary file and a rename) before making it, and its temporary names carry the
  original's name; on a failure every undo is tried and every failure reported, and a leftover journal or
  `.cms-reorder-*` name blocks every change until «Recuperar nombres» (also tried at startup); an
  unreadable journal is set aside and the temporary names put back, saying what it cannot know. The
  framing refuses while Guardar runs, and a newer preview aborts the older. The Polaroids' and the about
  photo's thumbnails are made once per file version (time and size, also the ETag). In development a
  change to the Polaroids (the folder, or `polaroids` in collection.json; any other edit of it is ignored)
  reloads only the site's pages (an event the list module listens for), never /admin/.

## Decisions to keep

All visual and motion tuning lives in the `C` object at the top of `src/scene.ts`. The general
rule from every round of review: match real photos of photobooks and paper rather than
stylised effects. When in doubt, compare against reference photos (Wikimedia Commons has several freely
licensed ones) before tuning.

### The row

- Every collection is a row item on an invisible mount, in millimetres (one unit is 60 mm), never
  drawn: the photobook, 120 × 120 mm, rests on its spin group 6 mm right of the pivot with the
  front of its bounds 3.6 mm in front of it (`C.photobookOffset`, `C.photobookFront`), and a
  142 × 125 mm pick plane (`C.pickWidth`, `C.pickHeight`) takes the clicks. History: that is where a
  standard CD jewel case (base plate, tray with its hinge strip, lid) held the photobook under its
  lid plate; once the CD player, the disc and the back insert were removed only that pose was used,
  and the English refactor replaced the invisible case (`CASE`, the lid and body) with the mount. The
  sideways extraction kept the paper clear of the lid's flanges, tabs and stops and of the tray;
  the direct lift leaves straight out, so those solids and that clearance were removed. The roll
  check keeps only the resting stack behind its bounds' front.
- The page is A24's light neutral grey (`--bg` `#efefef`, a barely lighter centre `#f3f3f3` and
  edge `#e8e8e8`, fog `C.fogColor` to match) with near-black ink (`#111111`) and a light grain over it
  at 15% (24% read as a matte haze over everything; removing it entirely lost an effect the user
  liked). It replaced the warm beige (`#ebe3d4`, "el color de fondo beige no me acaba de
  convencer"); the panels over the page (menu bar, Índice, the Artista bar and its list) are shadowless on desktop and tablet: the closed bars are transparent, and the open bar and list are white. The bars stay white on phones (650 px and narrower). The photobook's paper (pages, `C.photobookEdge*`) is a neutral white like the paper of
  Fred Herzog's *Modern Color* (Hatje Cantz): the pages' cream margins (#f3f0e8) were too yellow, so
  the artists' page images were recoloured to neutral (about #f6f6f6, spine shading kept). A black page was
  rejected: the case's edges read as white outlines on it.
- Nothing opens in the row: the photobook leaves the row as it lies (the direct lift). The case
  opening it replaced (turned to face the camera, tipped back, the lid swung 180°, the neighbours
  aside; a sideways open case was rejected before that) is in git before the English refactor.
  While a collection is opened no drag turns or scrubs anything; the arrows, Home, End and the
  wheel do nothing to the row.
- Dragging the front photobook turns it with a soft limit; on release it turns over if past
  halfway or flicked (mouse only, since horizontal touch drags browse), and stays turned until the
  gallery moves. Layout: `itemScale` 0.78.
- bajoelencuadre: the row is larger (the user asked for A24's size): `rowScale` 1.56 spreads its
  places and grows its photobooks, so at 1449 × 1278 the front one is about 750 px wide, half the
  width as A24's front disc (it was about 480 px), capped so it is no taller than `rowFitHeight`
  0.62 of the screen (1440 × 900 gets about 1.18) to keep the header and the bottom bar clear. Phones
  `rowScaleNarrow` 0.88, the neighbours still peeking; short landscape screens unchanged. Only the
  row: the reader is sized from the camera, so opening and reading are the size they were.
- bajoelencuadre: the row is the diagonal arc of a24.raviklaassens.com, a site by the author of
  the Discography base this grew from, with the same energy ease and row constants (the user chose
  its "entrada y arco"). Its unit and camera are this scene's (the 120 mm photobook is its 2-unit
  disc; camera 4.4 away at 40°), so its numbers are used as they are: row turned −30°, −30°
  (`galleryRotX`, `galleryRotY`; it was −22°, chosen when −30° skewed the CD cases' squares, now
  replaced at the user's choice), scaled 1.08, photobook d places out at 0.35·d radians round the
  arc (`arcStep`), sin of that × 2.3 × 2.4 across (`hGap` 2.3, was 2.8; `arcSpan`), 2.4·(1 − cos)
  deep, turned back to the middle; the front one raised 0.06 (`frontRaise`), the others 0.12 smaller a place down
  to 0.8. In the row's space the outer photobooks come toward the camera (the reference's sign);
  with the row's turn the ones on the right come forward and up, the ones on the left go back and
  down. The photobook's flight reads the spin group's world matrix (its resting pose,
  `photobookRest`), so it is the same on screen however the row turns.
- Phones (650 px and narrower): the row keeps its −30°, −30° turn there, so the photobooks lean as on desktop (the user, from
  A24 on a phone: "los articulos estan un poco inclinados, no de frente"; a row facing the camera
  flat was replaced), but its places are square to the screen, as A24 does: each place's offset is
  taken back through the turn (`turnRow` keeps its inverse), so each neighbour sits `phoneStep`
  2.05 across, `phoneDrop` 0.55 down and `phoneRecede` 0.5 back a place on screen, peeking at the
  screen's edges; the front one `phoneLeadScale` 1.5, the others `phoneSideScale` 0.6 (A24's
  numbers; at 390 × 844 the front takes about 66% of the width turned, 68% flat). A24's extra turn
  of the neighbours about the vertical on phones was not added. Landscape phones: the picture is
  raised to even the gaps (`rowRaiseShort`).
  A touch held still on the front photobook for `flipHoldTime` (0.45 s) turns it over, or back, since
  on touch a horizontal drag browses the row (1 November 2026); a long touch opens no selection or
  menu (nothing on the page is selectable but the about page's text). Touch devices render with
  MSAA, which their tile-based GPUs resolve cheaply, at a pixel ratio capped at 1.5
  (`pixelRatioNarrow`): without MSAA the edges stepped, and 2 ran a phone hot for little
  gain; the adaptive resolution still steps down.

### The photobook

The implementation, the tuning table and the full list of rejected approaches are in
[PHOTOBOOK_ANIMATION.md](PHOTOBOOK_ANIMATION.md) (section 13 for the rejections). The motion was
signed off as final on 1 November 2026: the way out, the landing, the lighting crossfade, the
paper's show-through and the phone's single layout stay as they are. The decisions in short:

- One physical page stack from the start: each row item holds a `LeafThroughObject` with the real page
  count, the cover and back page it already shows, and blank inside pages; the inside scans load
  on opening and go in at the landing. The same object flies and is read. A thin cover swapped for
  a thick stack after landing was rejected.
- A direct lift (evolución 3.1, replacing the CD case's sideways extraction): the photobook goes
  straight from where it lies in the row to the reader in one change of pose on one smootherstep
  (`photobookEase`): its place, its turn from the row's diagonal to face the camera, its size and its
  height on screen. Its cover faces the camera all the way (no lid swing, no flip) and the paper
  stays flat. The extraction it replaced (the paper fed out from under the open lid's holders, over
  two arcs and round a 100 mm cylinder, 150 mm on phones, with case clearance and screen fitting)
  is in git before this change. **Never split the lift into pauses**: the roll check prints the
  paper's speed profile and asserts one move with no pause, and that the size on screen only goes
  toward its landing size.
- The row leaves upward on the pan curve the CD player's Listen used, kept when the player was
  removed (`viewPanFrom`, `viewPanUntil`, `viewPanRise`), 2.4 s out and 1.9 s back, into the
  reader's lens (`viewFOV`, `viewAmbient`), at constant depth and scale; nothing shrinks, retreats
  or shakes. The photobook is read head-on (`photobookTilt` 0, the camera level): facing a raised
  camera the square page drew 10% taller than wide.
- Desktop (992 px and wider) copies A24's measurements (a24.raviklaassens.com): one fluid unit, the
  window's width (between 992 and 3840 px) over 120; the title and table
  half a unit from the top left corner, the title 2.5 units with tracking -.04em and line height
  1.1 (the heading can extend beyond the table so the first collection fits on two lines), the table 20.83% of the width with labels at .625
  units tracked .2em and values at 1.125 units, the menu at 1.125 units tracked -.025em. The open
  photobook centres under the measured table on desktop too, in the height above the arrows' room
  (`photobookArrowRoom`), so it sits a little higher and the arrows keep clear room under it.
- «Diego» is the Índice's last row, one more collection (the picture frame at the end of the row,
  whose click opens the about page); it has no link of its own in the menu bar (the user's call).
  The photobook and about page share a transparent, icon-only close button in the top-right safe area at every width. Its accessible name while reading is «Cerrar libro». The supplied sketch (`close.svg`) is 80 px on desktop and 56 px on phones. Its strokes and those of the camera logo ripple continuously through three ink contours without moving their hit areas. Reduced motion keeps the original strokes still. The corner control sits on
  the masthead's grid: mirrored from the info table's left inset and level with its top (half a
  unit on desktop, 10 × 12 px on phones). It replaced a white × square at the bottom beside the
  artist bar, which narrowed that bar. Escape and the browser's back close it too; the about page
  leaves through the menu bar or Escape; the Polaroids page through this same X (named «Cerrar
  polaroids», back to the row) or Escape. Closing from Cerrar by keyboard without a
  named opener hands focus to the info table's title (the hidden corner «Diego» can't take it).
- The menu bar shows the camera logo alone, with the native link cursor and no tooltip or bubble clone, standing for the name (still its accessible name) at every width; the bar, and the
  Índice with it, are narrower. «Polaroids» is a plain link to its page (/polaroids, see
  The Polaroids page). A title too long for its Índice row ends in an ellipsis, as A24's.
  Any older note below about the name, or «Coming Soon» after Polaroids, in the bar is history.
- Titles (the collection's title in the info table, the about page's) are in Cormorant Garamond 400
  (OFL), uppercase with A24's tracking; the info table's labels (AÑO, ARTISTA, black, tracked .2em),
  the subtitles, in its 600 (400 read too thin at their size over the scene). The face is served in
  400, 500 and 600, upright and italic; only 400 and 600 are preloaded (the first screen's). It
  replaced PP Eiko (A24's commercial title face: Thin read too light, Medium too black), removed
  with its files.
- The info table's hairlines draw themselves left to right on each change of collection: they wipe
  away to the right with the outgoing text (.18 s), then draw from the left (`scaleX` 0 to 1, origin
  left, .55 s, 40 ms a row apart) as the new text slides in; with reduced motion they are always
  shown whole, never wiped or drawn.
- A collection that is out shows its dates at the right of its Índice row, the title ending in an ellipsis
  before them, as A24's. Both lists' scroll bar is A24's, drawn by the page (`attachCustomScrollbar`, the native one hidden): 8 px across, inset about 22 px from the panel edge and centred vertically over 46% of its height. The square-cornered black thumb travels within the pale #d6d3d1 track; both hide when the list fits. These replace «no date» and the 20 px bar below.
- Índice rows: no date; a collection not out is named «Próximamente» everywhere (title; no year row under it in the info table, «quita el subtítulo del año»), rows at the menu links'
  size. The open Índice is as wide as the open bar, whose white grows 42 px. It and the artist list inset their rows, and so
  the hover plate, about 40 px from each side, as A24's; their scroll bar (20 px, 1.25 units on wide
  desktops) has no track, also under the pointer. This replaces the sizes in the note below.
- The Índice lists the collections once (no other list in it); its rows at 18 px (1.5 units on
  desktop, never under 18 px), larger than the bar's links, and its scroll bar shown, 6 px, as the
  artist list's (both were 4 px or hidden).
- Menus and submenus (the menu bar's links, the Índice, the artist bar and its list) are in Inter
  Tight (OFL), as are the info table's values (500, as A24's), chosen as the closest free face to A24's PP Neue Montreal and more legible than
  Fenice at those sizes; the name in the bar, titles and the rest stay Fenice.
- Phones follow A24's phone layout: the title, table and corner links close to the corners (10 px
  in, 12 px down), each info row with its hairline above it (the first under the title, none under
  the last), and the menu bar always white. The menu bar's white is one shape behind it that, with
  the Índice open, widens by 42 px (.46 s) while the list grows up out of it (.62 s), A24's easing
  `cubic-bezier(.32,.72,0,1)` (taken from a24.raviklaassens.com), the list fading out at its foot; on
  desktop and tablet, hovering Índice or the artist name opens its white menu. Moving into the list keeps it open without taking keyboard focus.
- On desktop the open photobook is centred between the info table's bottom and the bottom bar's top
  (`photobookTopReserve` 220 px, `photobookBottomReserve` 62 px), as large as fits with 80 px for the
  arrows above and below (`photobookArrowRoom`), up to 90% of the screen's width for the spread
  (`photobookFitWidth`); it was 84% wide, 64% of the height and 3% above the middle, which left a
  wide gap over the bar. Phones are unchanged.
- It stays on its cover until a page is turned (no automatic first turn). Spreads centre as they
  open, a closed cover only once its turn has landed. Closing, the photobook centres on its cover
  while the pages turn back, and the way back starts as the turn lands (centred only after it,
  the flight waited most of a second after turned pages). Outside clicks close nothing; Close and
  Escape do. On phones the single layout loops: the back cover turns and the photobook shuts back
  onto the cover, and Next stays enabled there. A glitch in that turn (an inside page showing
  under the back cover, then the cover rising through it) was the library's; LeafThrough 0.1.7
  settles the read pages in closed order, cover first, and the gallery uses it since 31 October.
- The inside pages go in at the landing in a task of their own, never inside a frame. Every
  photobook's count is known up front, so LeafThrough (0.1.8) swaps them onto the sheets in place, in
  that task, and stays ready without a new ready event: the reader takes over from there
  (`photobookPagesIn`), and waits for the event only when a scan left out changes the count and so
  rebuilds the photobook. With 0.1.7 the sheets came new with a rebuild and took their textures a
  microtask later, and a render in the same task drew the landed photobook white for one frame. On
  desktop the pages' textures go to the GPU one per frame during the flight,
  so the landing has nothing left to upload; on touch devices they upload at the landing, while
  the paper is still, since an upload there could cost a frame of the flight. Once in, the loaded
  pages are the photobook's sources, so a cover or back page that arrives later replaces only its
  own page: reset to the blank inside pages, a phone opened straight into the photobook
  (`/collections/<id>`) showed blank paper inside, since its full-size cover comes after the small
  one (1 November 2026).
- A new cover or back-page texture (the full-size cover, the back page's scan) goes onto its page
  in the same task, without a rebuild (`setPrint`, `syncPhotobook`; LeafThrough 0.1.8). 0.1.7
  rebuilt every sheet and fed the textures back nearest page first, and the back page in a case
  opened from a link went blank for about 150 ms a second after the load.
- On phones the landed photobook switches to the single-page layout, which builds new sheets;
  LeafThrough 0.1.8 lays them out as it builds them. 0.1.7 laid them out on their first tick, and
  switched from its ready event, inside the frame's tick, they were drawn unstacked for a frame,
  with a page from inside over the cover.
- The pages shown are announced only by the hidden live region. The count in the caption and a
  label under the landed photobook were both reverted at the user's request.
- Paper: a gentle resting curve everywhere (`photobookWrinkles` 0.055, `photobookBulge` 0.22); flat
  paper and the demo's full bulge were both rejected. bajoelencuadre: the photobook is as thick as
  its pages (the user: edge-on it read as "dos hojas" for up to 160 pages): a leaf of photo
  paper `photobookLeaf` 0.15 mm, two covers `photobookCoverBoard` 0.3 mm, within 1.2 to 14 mm
  (`photobookBlockMin`, `photobookBlockMax`); the pages counted are `photobookPageCount` or one a photo
  of its artists, whichever is more (the concert collection's 158 photos make 12.6 mm, the
  four-page photobooks 1.2 mm). LeafThrough (0.1.8) has no page thickness or edges, only
  `paper.sheetGap` (0.007 mm), so each draw widens it (`stackLoft`) for the sheets to span the
  block, in the row, in flight and open: its piles either side of the spine follow the reading.
  Closed (row and flight) an added mesh, `makePaperBlock`, shows the block: top, bottom and
  fore-edge walls with the covers' edges at either end, and a spine in the collection's colour, bent by
  the same deform as the sheets. The spine is flush with the covers' spine edges and reaches a hair
  (0.02 mm) past them: 0.2 mm outside them it left a slot along both joints that showed the
  background as a light line when the photobook was turned (the user: the cover «no abarca hasta el lomo»).
  It is as tall as the covers, as a case's spine is (the block's walls stay inset at the head and
  foot): as short as the block, the covers' spine corners stuck out past it as tips (the user:
  «sobresalen un poquito las puntas»). Its edges read as a stack of sheets, not even printed stripes
  (the user: "mas organico como acumulacion de hojas"), after real photobook edges and subtle:
  each leaf its own thickness, tone and offset, 8-leaf signatures with a deeper, darker groove,
  hairlines that waver, fibre grain, and a normal map from the same leaves so the scene's lights
  catch them; the fore-edge bows slightly (ends drawn in 0.25 mm, corners rounded 1 mm, inside
  the covers). Its edge texture is drawn once per collection and thickness, seeded by its id; the block
  hides with the flight bounds when the reader takes over. The invisible flight bounds are as
  deep as the photobook (block and bulge room); clicks hit the item's pick plane. The bounds reach back from their front (`C.photobookFront`)
  so the cover stays where it was, the paper bends about the block's middle, and the flight's envelope
  grows by half the block. The pressed 0.11 mm stack in the lid that sprang open to 1.2 mm out of
  it (`photobookStackOut`) is gone with it. The sheets under the outer one draw in 1.5 mm
  (`photobookTuck`) while closed, inside the walls (they used to come out in the first 0.12 of the
  way out), so their edges don't show past the cover as a broken white line. Camera near plane 1
  for depth precision.
- Shadows and light: the travel sun comes in from the start of the lift (`photobookSunIn`
  0 to 0.35); the floor shadow under the landed spread (0.15) fades in 0.6 s after the landing and
  out 0.25 s into the return (following the flight it was large and heavy; switched on at the
  landing it read as a step); none on a phone's single page, as in the library. The reader's
  lighting replaces the gallery's over 0.6 to 0.86 of the way out, finished while the paper still
  moves (0.74 to 1 played on a still photobook). Lit as LeafThrough lights its demo: sun 2, hemisphere
  1.5 (spread) or 1.7 (single), single-page shadow 0.4, soft shadow edges. Rejected: the key light
  as a second caster; glossier paper.
- The soft shadow edges are three's PCF filtering done in the shader: the renderer uses basic
  shadows, and LeafThrough's `withSoftBasicShadows` (0.1.8) gives the paper and the floor it
  shadows (`withSoftShadows`) PCF's five taps, each a bilinear blend of
  four direct depth comparisons. three's own PCF reads the map through the GPU's depth comparison,
  which iOS Safari got wrong, putting every lit pixel of the paper in shadow: the photobook flew in
  shaded and lightened in one frame at the landing, as a phone's reader eased the shadow to 0.4.
  Measured in the iOS Simulator (iOS 26.5) and in a bare three.js scene there.
- LeafThrough 0.1.8 lights the side of the paper the camera sees. 0.1.7 went by the sign of the
  normal's view z: off the middle of the view, as the photobook lifted from a phone's lid near the
  screen's edge (the extraction, since removed), the curl's slanted part was lit as its other side, a light band with a stepped
  border along the bend.
- Dev only: Shift+D opens a slow-motion panel (1×, 0.5×, 0.25×, 0.1×, pause). A scrub slider and a
  motion dashboard with persisted overrides were removed; tuning goes through `C`.
- bajoelencuadre: on the row each collection is its bare closed photobook, the cover as itself (no
  shade), at its real 120 × 120 mm and thickness (its paper block, see Paper); it opens with the
  same flight. The lab envelope
  it used to sit in was replaced, since a photobook doesn't come out of an envelope: its graphite
  linen cloth, plastic window, hand-stuck cotton-paper label (`public/envelope/algodon.webp`,
  deleted), the photobook's hover pull out of it, its shade on the photobook, and its slide and fall on
  opening are all gone (and the kraft first version before them). In git before the
  `feat/librillos-sin-sobre` branch.
- bajoelencuadre: the front photobook is named in an info table in the top left corner, as
  a24.raviklaassens.com's film table, in a register apart from the italic brand in the corners
  ("bajoelencuadre", «Diego»/«Cerrar»), on A24's grid: the title upright in Fenice, normal
  case (its lowercase is the face's best part; capitals at this size needed tracking and ran long
  titles wide), 33 px (26 on phones, 24 on short landscape), on at most two lines; then rows on an
  even rhythm (34 px, 28 on phones), a black hairline above each (the one under the last was
  removed: "quita la linea negra debajo de fecha"), the label
  left in Fenice 11.5 px capitals spaced .12em at 65% ink (about 5.5:1), the value
  right in Fenice 15 px (13 on phones), several names stacking right-aligned in their
  row as A24's STARRING; in the top left corner, level with Diego: AÑO (`year`; none for a collection still to come, whose title already says «Próximamente», "en las que pone próximamente ocultar el subtítulo del año"; FECHA, and FECHAS before: "cambia fechas a fecha"),
  and, only while the photobook is read, ARTISTA with the artist picked, or ARTISTA «Todos» for
  every artist (`infoRows`, collection.ts, checked by `scripts/check-info-rows.mjs`); the
  ARTISTAS row with their names or count on the row was removed ("elimina la etiqueta del numero de
  artistas"). The PÁGINAS row was removed ("quitar la linea de paginas"), and so was COLECCIÓN, the
  front one's place and the total in tabular figures («01 / 06», from the UX review; "quitar el
  numero de coleccion en la descripcion"),
  as was the first version's 34 px uppercase title with DM Mono labels and DM Sans values, which
  read as "tosco". 360 px on desktop, the width less margins on phones, where the title stops
  84 px short of the right edge: its first line shares the masthead's line with «Diego»/«Cerrar»,
  so a long title wraps before the corner link instead of running under it (the rows keep the
  full width). Only the title shows on short landscape screens; the rows stay for screen readers
  (visually hidden), so the dates, «Próximamente» and the artist picked are still announced. It
  changes with the front collection as A24's does, not with a fade ("como a24 en lugar de un fade in"):
  each line (the title, each row's label and value) is masked and its text slides up out of view
  (.18 s), then the new text slides up into place from below (.3 s, cubic-bezier(.32,.72,0,1)),
  40 ms a line apart, about .55 s in all; the hairlines redraw left to right (see above; `captionPhase`, main.tsx). The
  title is masked as one block, not per wrapped line. Reduced motion: an instant swap. It is the
  polite live region, announced once per change. It
  replaced the caption under the photobook (dates over the title), which also opened the front
  collection; now the title does: it is a button named «Abrir «<title>»» (Tab reaches it), styled as the
  plain title with no hover underline ("quita el subrayado en hover") and the focus ring, opening the photobook as
  Enter, Space and a click on the photobook do; disabled for collections still «Próximamente».
- bajoelencuadre: a collection still to come (`soon` in collection.json) never shows its name on
  the page ("Oculta el nombre de las siguientes colecciones"): `shownTitle` (collection.ts) gives
  nothing for the info table's title (a no-break space keeps its height), the Índice list, where its
  row is blank with a small «Coming Soon» in the Polaroids badge's style in place of the date, and
  the tab (plain «bajoelencuadre»); «?????» was shown before ("quita el ???? … dejalo en blanco"). The
  title button and the Índice link are named «Colección próximamente» and the bubble says «Próximamente». Its printed
  cover and back page (`public/collections/<id>/`) carry the title, so the scene paints the title's band
  over in the print's own paper tone and leaves it blank
  (`hideSoonTitle`, scene.ts); the generated art leaves the title out too. In the row such a photobook
  wears a glassine jacket (papel cristal, design 02 of `design/proximamente/`, the owner's choice), as
  short-run photobooks come: one milky, translucent sheet (`makeGlassine`, tuning `C.glassine*`)
  0.35 mm off both covers, wrapped round the spine and the fore-edge with rounded folds, 1.5 mm past
  the fore-edge and 1 mm past the head and foot, open there; faintly crinkled (long fold lines and
  short wrinkles in a normal map, the facets' shading baked in so they read in any light, the sheet
  whiter and more opaque along the creases, cloudy), opaque edge-on and round its folds, the row's
  glare passing over it. No text on the object: under it the cover and back page are drawn soft once
  (`veilPrint`: halved down to 32 px and doubled back up, colour toned down; no canvas filter, which
  Safari lacks, and no blur pass per frame), so their colours and big shapes read through and the
  title doesn't. One extra transparent mesh and one shared 384 × 192 crinkle map (drawn once, about 25 ms on desktop), so phones are
  unaffected; reduced motion changes nothing. The letter («AMO»), while `soon`, wears the same jacket
  round its folded sheet (66 × 140 mm, the crinkles at the photobooks' scale across): the owner asked
  for it and then for its padlock and locked shade (`C.lockedShade`, `drawLock`) to go («a esta seccion
  no puedes quitale el candado y añadirle el papel cristal?»), so its outside is plain paper with no
  title, the glassine alone saying it is to come; it still doesn't open. Checked by
  `scripts/check-glassine.mjs` (only the `soon` photobooks and letter wear it; no padlock on the letter). Their ids are neutral (`collection-02` …
  `collection-06`, renamed with their folders under public/collections/; links with the former `coleccion-0N` ids move to them, `moveLegacyLinks`) so the address and the Índice
  links don't reveal them; still revealing the name: the `title` in the public collection.json
  and the image files themselves. A collection keeps its neutral id once it has content.

### The letter and the picture frame

- `kind` in collection.json picks the item: `photobook`, `letter` or `about-frame` (anything else is a
  photobook). Every item has the same mount (`makeRowItem`), so the row's places, intro, hover, drag,
  picking, Índice, info table and phones work unchanged; for a letter or the frame its photobook is
  hidden and never opens, and their own object hangs on the spin group in its place.
- The letter (`letter`, second in the row): a sheet 198 × 140 mm folded in three, the centre panel
  and two `THREE.Group` hinges, no LeafThrough (flat paper). Folded in the row (the left panel
  outermost, the title on its back); opened (a click, its title, Enter, or
  `/amo`) it lifts to the middle of the screen on the photobook's ease while the row
  pans away as for the photobook, unfolds over the last 60% of the way (the outer panel first), and
  folds and returns on Cerrar, Escape or Back. Its paper glows a little in its own tone
  (`letterGlow`): lit alone it read grey beside the photobooks. Once landed the page lays a Solid
  sheet over it, where the scene publishes it (`--letter-*`, every frame while it is out): the same
  paper with folds at the thirds, the poem (Cormorant Garamond italic, from `poem`, a text file) in
  the middle panel and the images either side; on phones (650 px and narrower) a sheet over most of
  the screen, the poem over two columns. An image is a button: a click, Enter or Space shows it
  large over the page, a native modal `<dialog>` fading in and out in .3 s (`@starting-style`; the fade
  out needs display and overlay transitions, so outside Chromium it goes at once), focus on its close
  button and Tab kept in it; Escape (the dialog's own, so it doesn't close the letter) or a click puts
  it back, focus returning to the image (`scripts/check-letter-dialog.mjs`).
- The picture frame (`about`, last in the row): a black desktop frame built in code (`makeFrame`:
  moulding, back board, the picture unlit as the photobooks' photos are, a strut from its back), or the
  collection's `.glb` when `model` is set (three's GLTFLoader, its own chunk, fetched only then). Opening
  it (a click, its title, Enter) opens `/about`; the about page keeps every other way in (direct
  link, the menu's Índice). When activated in the row, the portrait itself lifts toward the reader and turns head-on
  on the photobook’s ease (1.1 s). The gallery stays visible until it lands, then fades into the about
  page. Closing returns the frame to its row pose. Direct links and reduced motion skip the flight. From the keyboard, focus goes to the menu's
  Índice, which stays on screen.
- The about page (`/about`) is editorial, after A24's film pages (`/production/backrooms`); it
  replaced the old biography. The poem's verses and its author are `about` in
  collection.json (edited in the CMS), drawn as the markup was. The first screen: `DIEGO BAJO` centred in Fenice
  capitals (7.9 units, at least 65 px; raised from 7 and 58 px, «sube un poco la fuente de Diego de
  tamaño») alone: the credits under it (Directed by · Written by / Starring, all Diego Bajo) were
  removed with their data and CMS fields ("quita esta sección del /about"), then the YEAR and TIME rows
  (Madrid's clock) and every hairline, the title's included («quita los subtitulos con el año, el tiempo y
  el borde negro del subtittulo que se quedo»). The title rises out of its mask (translateY 100% → 0,
  cubic-bezier(0.16, 1, 0.3, 1), from .35 s) every time the page shows, and drops back at once when it
  hides; none with reduced motion. Under it the hero photo edge to edge
  (`public/images/about-hero.avif`, `.webp` fallback, 2560 × 1920, loaded lazily), at least its 4:3 at
  full width (80svh on phones) and running to the page's end on a taller screen, cropped at the sides
  («haz que ocupe hasta final de pagina la imagen»: a paper strip showed under it), with Facundo
  Cabral's poem in #141414, no box, in the sky of its upper right third, the attribution in italics;
  on phones (650 px and narrower) the poem sits smaller over the sky. The poem types itself out the
  first time it comes into view each time the page shows («métele al poema un efecto máquina de
  escribir»; slowed by the owner, «bájale la velocidad … que sea más lento»): one character every 80 ms,
  900 ms at a line's end, after 400 ms (`TYPEWRITER`, main.tsx), a blinking caret on the last one, then the
  attribution fades in. Each character is laid out from the start and only transparent until typed, so
  nothing reflows, screen readers have the whole text, and the fluid canvas, which copies the DOM poem's
  glyphs, draws it whole (a stir during the typing shows the full poem). None with reduced motion.
  While the page shows, the gallery under it takes no input, as under the Polaroids page: the stage,
  masthead and arrows are inert (the masthead sits above the page and its title caught the pointer
  over `DIEGO BAJO` with its «Abrir …» bubble); the menu bar keeps working, and closing restores them
  (`scripts/check-about-page.mjs`).
- Over the hero, a fluid simulation (`src/aboutHero.ts`, raw WebGL 2, no three.js, S21): the pointer
  or a finger stirs the photo and the poem like liquid, and they flow back to their place on their own.
  A stable-fluids solver in the manner of Pavel Dobryakov's WebGL Fluid Simulation, written for this
  page: velocity, curl and vorticity confinement, divergence with walls at the photo's edges, a
  20-iteration Jacobi pressure solve and semi-Lagrangian advection, on RGBA16F ping-pong framebuffers;
  velocity and pressure at a quarter of the photo's CSS size, the offset field at half. There is no
  dye and no colour: the velocity carries an offset field (where each pixel takes the photo and the
  poem from), so the B&W print itself flows. The pointer drags the liquid under it toward its own
  velocity (a Gaussian blend 8 % of the photo's shorter side wide, at 0.3 × its speed); additive
  pushes, as in the reference, piled velocity up and smeared the figure across half the photo, and
  narrower ones sheared the poem into streaks. Velocity and offsets decay exponentially and then by a
  constant pull, so they reach exactly zero: about 2.5 s after the last stroke everything is back in
  place, and at 3.5 s the canvas hands back and stops. All the tuning is the `FLUID` object at the
  top of the file. At rest the canvas is hidden and draws nothing: the full-resolution `<img>` and the
  DOM poem show, pixel-crisp. As a stir starts, the poem and its attribution are drawn into a texture
  the canvas's size (same font, size, colour and line positions as the DOM, read glyph run by glyph
  run with ranges, baselines snapped to device pixels as the DOM does; again on resize and font load)
  and composited over the photo in the shader; the DOM poem only goes transparent (`opacity: 0`, still
  in the accessibility tree). The photo texture is the full decoded image with mipmaps (a −0.5 LOD
  bias, closer to the browser's own downscale) and up to 8× anisotropy; device pixel ratio capped at
  2. It runs only while it stirs and the photo is on screen (IntersectionObserver); every GL resource
  and the canvas go when the page closes or the context is lost. No canvas (the plain image and DOM
  poem) with reduced motion, without WebGL 2 or without renderable half floats
  (`EXT_color_buffer_half_float` or `EXT_color_buffer_float`); WebGL 1 is not supported.
  `scripts/check-about-page.mjs` waits for the poem's typing, then strokes the poem and the figure at 1440 px (mouse) and 390 px (touch)
  and checks that the pixels move, that at 3 s the canvas lines up with the frame before the strokes
  and that by 4 s the `<img>` is back; the poem's contrast at rest (#141414 against the darkest 5 %
  under its box: 7.2:1 at 1440, 9.5:1 at 390, at least 4.5:1); and both fallbacks.
- Effects tried before it and removed with S21, with the dev-server selector (`?effect=`, Shift+E,
  `src/devEffect.ts`): the darkroom developer (a washed photo developed under a simplex-noise mask; it
  cost the photo its resolution, from the global wash and softening, a texture shrunk to the canvas
  and a 1.5 ratio cap); the glass lens like the Fujica 6x9's viewfinder, which shipped for a while;
  ten mask effects compared beside it, `negative` and `negative-invert`, `burn`, `leak`, `grain`,
  `cyanotype`, `dust`, `halftone` and `ripple` (S17–S18), then `wind` (a cinemagraph of the grass,
  traced around the legs up to the horizon), which shipped after the lens, and `enlarger` (S19–S20).
  The owner asked for the fluid instead and for the rest to go. Over the negative, the burn, the
  cyanotype and the halftone the dark poem fell under 4.5:1; and masks on the photo alone left the poem
  out of the effect, which the fluid now carries with the photo.
- Placeholders, the owner's material still to come (no poem was invented): `letter/poem.txt`
  reads «Texto pendiente», the letter's images are four photos of collection 01, Diego's frame uses
  `about/frame.glb`: its Portrait material keeps the embedded portrait until `portrait.mp4` plays,
  or permanently with reduced motion or blocked playback. Each is
  replaced by a file in the collection's folder and one path in collection.json (README).
- Not part of this: the photobook's cover and back redesign (evolución 3.2, item 1).

### The Polaroids page

- Closed until the owner opens it: `polaroids.open` in collection.json (false by default; it was the
  constant `POLAROIDS_OPEN` in polaroids.tsx), «Próximamente» with the corner X meanwhile; `?stream` opens it
  on the dev server for the checks. `polaroids.hidden` (ids) leaves photos out of the page and the build.
- `/polaroids` copies instant.ryanyee.me's stream (studied in headless Chrome; its source's paths and
  tuning are used as they are): a long 3D ribbon of Polaroids, each card a DOM element placed every
  frame by its own CSS transform with the perspective in it (`perspective(1.4 × screen height)
  translate3d rotateY rotateX scale3d`, which the browser reports as a `matrix3d`), no WebGL. The
  path is two Catmull-Rom curves in screen heights, the front arc and the far one back (its length
  counted 1/1.4675, so its cards spread wider; 1/1.6 for phones held upright, which have their own
  pair), sampled evenly along its length at 481 stops. It drifts on its own (0.012), slows to 0.08
  under the pointer, and the wheel (22e-5 a pixel), a drag (coasting 0.5 s) or the arrow keys push it
  with inertia; the page itself never scrolls. Cards fade at the ends and where the arcs meet; the far
  arc's can't be picked. Each time the page shows, the cards stream in (2.25 s). The back of a card,
  seen as the ribbon turns away, is black. All in `src/polaroids.tsx` (`paths`, `M`).
- The print is a real scanned Polaroid 600 frame (`public/polaroid-front.webp`, cut from a scan on
  instant.ryanyee.me with its window made transparent, 1000 × 1224) over the photo, which is cropped to
  the window (`object-fit: cover`, reaching 0.3% under the frame): the files are only the cropped pictures. The
  stream holds 30 cards fewer than the reference keeps on its path (48 per unit of its speed, so 18 a
  cycle on an upright phone; the user found the full count too dense);
  the photos are spread evenly among them and blank frames (white print, dark window) fill the rest.
  A print turned away shows the reference's scan of a Polaroid back (`public/polaroid-back.webp`, taken
  from instant.ryanyee.me) on the dark card colour,
  so it reads full with none or twenty photos; with more photos, the photos alone.
- The photos are a drop-in folder, `public/polaroids/` (S2): `YYYY-name.ext`, the name title-cased
  («2025-juan-y-ana.jpg» is «Juan y Ana», small Spanish words kept lower-case), ordered by year then
  name; no index to edit. A Vite plugin (`vite.config.ts`, `polaroids`) scans it as the module
  `virtual:polaroids`, reloads the dev page when a file comes or goes, warns about a misnamed file and
  leaves it out, and makes each photo at 480 and 1200 px as AVIF with a WebP twin with sharp (on request
  in development; `dist/polaroids/img/` in the build, which drops the originals). sharp reads the
  file into memory first: opened by name, it kept the file open and Windows couldn't remove it.
- A photo has its own route, `/polaroids/<id>` (one history entry; the build writes a folder for
  each): large in the middle with its name and year, its neighbours dimmed at the sides (not on
  phones), a press around it, Escape or Back return to the stream (no Volver button: focus goes to the dialog); the arrows step between
  photos. An id that names no photo shows the stream.
- Only the stream and the shared corner X (`close.svg`, the same look, size and ink wiggle as
  everywhere; it returns to the row): no menu bar, masthead, year, logo, grid or theme toggle, in the
  site's light grey. The user had the reference's header first (the year in focus, a home link, a grid
  toggle with rows by year that developed like instant film, a light/dark dot) and removed it all
  ("Siempre será un slider… deja solo la X de cerrar para volver a la home"). While the page shows,
  the gallery under it takes no input: the stage, masthead, arrows and menu bar are inert and the
  page's keys never reach the scene, so the row is where it was on closing (`scripts/check-polaroids.mjs`).
- Reduced motion: no drift, intro or inertia (the wheel, a drag and the keys move it at once), no
  fade into a photo.

### The page and its controls

- One page, the gallery; the project description is in the README. The tab is "bajoelencuadre" on
  the row and on the about page, and "bajoelencuadre · <title>" while the route is one of
  a collection's views (open item, photobook) and the collection isn't still to come; no view name. It follows the route, not the
  scene, so the browser's Back changes it at once. The layout follows a24.raviklaassens.com
  ("Rediseñar la navbar": four directions were drawn in `design/navbar/`, and the user
  chose A24's): the name "bajoelencuadre" inside the bottom bar, at its left as A24's logo, is the home link: a plain link to the site's base that reloads the home page (the separate wordmark top left was removed, so the info table took that corner)
  (before, plain text on the row and a client-side link elsewhere); «Diego» (about) top right on
  the row, replaced by «Cerrar» (open item, photobook, about, Polaroids). The menu (Colecciones,
  Polaroids, Índice) is A24's bar at the bottom centre (history: Polaroids, with no content yet, stayed but
  is marked not ready: greyer, #8a8a8a, with a small «COMING SOON» in spaced capitals after it
  («PRONTO» before: "Texto Coming Soon en lugar de pronto"), dropped below 500 px so the bar
  still fits 360 px, and named «Polaroids, próximamente»; its page still
  opens): white, square corners, a very soft shadow,
  the name as its first item (see above; on phones the isotype alone, the bar a little tighter so all five fit 360 px), the links in
  Fenice, the current section in ink with a dot under it, the other sections grey (`#666`, 5.7:1 on
  white), Índice in ink as A24's Index, its list opening upward in a white square panel, each
  collection's dates small and right-aligned where it has them; the same bar on phones, its links
  44 px tall. Every control in the corners and the bar, the arrows and the info table's title has
  a hit area of at least 44 × 44 px (an invisible box centred on it, nothing moves) and shrinks to
  .97 while pressed (explicit transition properties; none with reduced motion). It hides while a photobook is read (the Artista bar
  takes its place). It replaced the centred top menu (on phones a second line under
  the wordmark). One family, ITC Fenice (Regular and Oblique), for all the type: brand, titles,
  corner links, artists list, about page, loading count, the info table, the menu bar and the bubble
  label, oblique for the controls and the artist line; Fenice has no 500, so 400-500 map to the
  Regular (no synthesis); since then titles and labels moved to Cormorant Garamond, menus, values
  and the bubble's label to Inter Tight (see The photobook). The arrows are inline SVG hairlines, a
  long shaft and a small open head at a 1 px non-scaling stroke. Fenice replaced EB Garamond (serif) and
  Instrument Sans (sans) at the owner's request, licence knowingly not cleared; the sizes were
  kept from the Garamond tuning. Before that EB Garamond had replaced Apple Garamond, which had
  replaced Instrument Serif and the Atelier Fleur demo (Newsreader, Fraunces, Playfair Display,
  Libre Caslon, DM Serif Display, Source Serif 4, Crimson Pro and several mono and grotesk faces
  were compared and rejected before that). The wordmark keeps the place it had when it matched the old caption: a
  band of that caption's height at `--bar-inset` from the top (`--caption-height`,
  `--masthead-top`); not on short landscape screens, where the scene evens the gaps instead.
- The bubble cursor: a dot on the pointer (a lagging follow was rejected) that grows over anything
  clickable and opens a label only after 3 s of rest (at once felt busy; 5 s was too long); moving
  3 px, a click or a change of action restarts the wait. It re-checks what is under a still pointer
  every frame for a second after clicks and keys. A 40 px dot with a white clone of the control
  inside over text controls; the plain dot over disabled controls and over the open item itself (a
  "Close" label there was rejected). The label stays closed while a keyboard focus ring shows. Hovered text
  in the dot is the page colour; the clone drops its own background and shadow, so a white control
  (the artist bar) shows the ink dot with light text instead of white on white. The label (Anterior,
  Siguiente, Abrir…) is in Inter Tight 500, 10.5 px capitals tracked .08em, light on the ink dot.
- The arrows step along the row, and turn the pages while the photobook is out: a centred pair (150 px
  band, 44 px hit areas, about 124 px apart) 28 px under the front photobook, or under the open
  photobook's pages while reading, on every screen ("moveria las flechas para moverse debajo de los
  libros"); 14 px under it in a 150 px band before ("baja mas las flechas, separalas un poco"). The scene
  publishes that bottom as `--scene-bottom` (scene.ts, `publishBottom`: the front item's pick plane
  or the magazine's `bounds.pages`, projected) once it is still, and the arrows glide there (no glide with reduced motion); they
  never go lower than 10 px above the menu bar's place (while reading, the Artista bar's, so both show, the arrows above).
  On short landscape screens the photobooks take the height, so the arrows stay at the screen's
  sides level with the menu bar, as they were everywhere before.
  The corner links «Diego»/«Cerrar» take the bar's name size (`--mark-size`: 23 px on desktop, 19.5
  at 650 px and narrower, 16 at 440 px and narrower), lowered by `--mark-shift` (7.5 / 5 / 6.5 px)
  so the middle of their capitals meets the title's first line's, measured in Fenice.
- The page zoom: a viewfinder button (`viewfinder-corners.svg`, 24 px in a 44 px target, with the
  arrows' bubble clone) under each page of the open spread, level with the arrows and centred on
  that page (the scene publishes the spread's sides as `--scene-left`/`--scene-right` beside
  `--scene-bottom`); a side with no inside page hides its button: the cover and the back cover are not zoomed (the user's call), so neither shows one. On
  phones (single layout) one button, centred between the page's bottom and the Artista bar. It opens
  a native modal `<dialog>` (`showModal()`, the page behind inert) over everything: the page's own file (the artists' `-l`/`-r`/`-s` page; a scan's cut canvas for scanned photobooks, shown through a `blob:` URL from `toBlob()` that is revoked as the dialog goes; all are 1024 px, the largest kept) sized from its own ratio to
  min(96vw, 94vh × ratio) (a loupe and a full-width scrolling view were tried and dropped), on near-black at 86% with a 5 px blur. It zooms the photo itself, 1× to 4×: a pinch (about the
  fingers), a double tap or click (2.5× about that point, or back to 1×, in 300 ms; at once with reduced motion), the wheel and
  ctrl+wheel (a trackpad's pinch) about the pointer, and one finger or the mouse pans while zoomed, never past the
  photo's edges (an edge smaller than the screen stays centred). The browser's own pinch zoom is kept
  out (`touch-action: none` on the dialog and the photo): left on, as it first was, a pinch zoomed the
  whole page on phones and stayed after closing, over a photobook (`touch-action: none`) that can't
  pinch it back. Should the page be zoomed anyway as it closes, it goes back to 1× (the viewport
  meta's initial-scale nudged for a frame, then restored: Chrome resets to a changed initial-scale
  but doesn't clamp to a new maximum-scale), the page zoomable as before.
  It scales in from its side (centre on phones) with the veil's fade and blur in 420 ms on
  `cubic-bezier(.16,1,.3,1)`, and plays back in 320 ms before it closes and unmounts, at Escape (the
  dialog's cancel, held back while the exit plays; a second Escape the browser won't let the page
  hold closes it at once) or a press that
  starts and ends on the veil (a drag out of the image, a pinch or a pan keeps it); reduced motion fades only. The veil
  and its blur are the dialog's own (its `::backdrop` is clear), and it draws over the bubble cursor, which hides as it opens. While
  open, no key reaches the photobook and the veil takes the wheel and drags, so nothing turns
  behind it; Tab is the browser's (with nothing in the dialog to stop on it goes to the browser's
  own UI, never to the page behind; it was blocked before the native dialog); focus goes to the dialog and back to its button. Checked by `scripts/check-page-zoom.mjs`
  and, for the zoom's gestures and the page's scale, `scripts/check-zoom-gestures.mjs`.
- Routes and history: the path (`/collections`, `/collections/<id>`, `/amo`; see Routes above), one route with
  `matchFilters`, so views never rebuild the scene. Browsing replaces the entry; each view adds one
  and records its parent, so Close and Escape go back through the history. A path change the
  gallery didn't write that lands one step
  away plays as the page's own controls would; anything further jumps: the view leaves in one
  move (the photobook slides down, 0.6 s), the gallery resets unseen and fades in
  with the intro. Shrinking the items away before the new intro was rejected (it read as a reset).
  Old hash (`#/<id>/…`) links and `/index.html` move into the path. Close steps back only over entries this page pushed
  (the router stamps each entry's history index as `_depth`; beyond the index the page started at
  means pushed here); on the start entry, a link straight into a view or a reload there, it
  replaces instead. Before, the reveal's two writes in one tick were merged by the router into a
  replace of the start entry carrying a parent, and Close stepped back out of the site.
- No input during a view change (`viewBusy()`): Back, Escape, Enter, Space, clicks and drags do nothing while the intro, a jump, an opening, a closing or the
  photobook's flight plays; moving along the row still works. The photobook lifts out at once.
- Keyboard: Enter or Space opens the front photobook, as does the info table's title, a button Tab
  reaches; arrows, Home and End move along the row (and turn pages while the photobook is out);
  Escape closes; focus moves only to what replaces a control that is going away (About to Close,
  and back), and when the photobook is opened from the keyboard (the title, or Enter/Space on the
  page) focus goes to «Cerrar» and back to the title when it closes: the title is named as the
  opener before the scene is asked to open, and focus waits until its target can take it (the
  title enabled again) rather than falling back to «Diego». One `:focus-visible` ring for
  every control. Índice: Arrow Down/Up from its button open the list on the current collection;
  in the list they move between the items (round), Home and End to the first and last, and Escape
  closes it and returns focus to the button. Every accessible name, label and live text is in
  Spanish (the page is `lang="es"`): «Galería interactiva de colecciones», «Colección anterior» /
  «Colección siguiente», «Páginas anteriores/siguientes del fotolibro», «Cargando colecciones»,
  «Páginas 2–3 de 12 del fotolibro».
- Touch screens (`hover: none` and `pointer: coarse`) get a one-time hint under the info table,
  «Desliza · mantén para girar» (Fenice 12 px, ink at 65%), hidden from screen readers;
  it fades after the first press on the row or 6 s and is never shown again (localStorage; where
  storage throws, it shows again next visit).
- Loading screen: the owner's animated RB67 logo (`logo-loader.svg`: the skull with Clubmaster sunglasses
  and the RB67 with a flash, its own SMIL wiggle and reflection, a still frame under reduced motion) over a Nikon F3's frame counter (`design/loader/04-nikon-f3.html`, the owner's choice): a
  black disc with S and 0–100 round its rim (every 5 labelled in Inter Tight, 0 and 100 in
  red `#ef4a33`, a teal dot per unit) turning under a wedge window read against a fixed index. The
  disc turns on without stopping along an ease-in-out curve that takes at least 3 s from 0 to 100
  (`DIAL_MIN_MS`), never ahead of the real progress (catching up at 6% per 100 ms at most), holds
  500 ms at 100 and only then fades: about 3.5–4 s on a fast load. Its first version stopped 600 ms
  with a ratchet's click at 25, 50 and 75 (about 5–5.5 s on a fast load); the owner preferred a
  continuous turn that still leaves a moment. The
  SVG is built once and a frame loop, ended at 100, turns it. With reduced motion the disc doesn't
  turn: it steps to the 5 below the progress. A `progressbar` («Cargando colecciones»)
  carries the real progress for screen readers. It replaced the Mamiya RB67 film back's counter (a
  small window whose figures rolled 0 to 100, `02-contador.html`), which had replaced a hairline
  ring filling clockwise with the count inside, which had replaced "Loading" and a plain bar.
  (`scripts/check-loader.mjs`) Reduced motion, on every
  screen (phones used to play the motion regardless, on the grounds that the page is the motion;
  the UX review reversed that): the load-in flight is skipped (the row just shows), the scene's
  tweens are short or immediate, and the page's CSS keeps only .15 s opacity fades (no movement,
  scaling or press shrink); the page reveals at once. The favicon uses a local 64 px PNG of the skull-and-camera SVG so browsers need not support SVG tab icons.
- The page is light only (`color-scheme: light` on `:root`), so a dark system theme doesn't darken the
  browser's own controls. `index.html` carries a Content-Security-Policy meta: only the site's own
  scripts, styles, fonts, media and connections, workers from the site or `blob:`, images from the site,
  `data:` or `blob:`; `'unsafe-inline'` styles (Solid's templates carry style attributes, refused
  without it) and `connect-src blob:` (three.js fetches the frame's `.glb` textures as `blob:` URLs);
  `object-src 'none'`, `base-uri 'none'`. No `frame-ancestors` (a meta can't set it; GitHub Pages sets
  no headers). The build raises no violation over the row, a collection with the zoom, the letter and
  /about's fluid (`scripts/check-csp.mjs`). The on-screen diagnostics (`?diag=1`, with `&log=<url>`
  posting each line elsewhere) are the dev server's only: the build drops them, so it never posts a
  log. Under the meta, which the dev server serves too, `&log=` can only post to the dev server's own
  origin.
- On iPhones the page runs under Safari's bars (`viewport-fit=cover`), so they take the page's
  grey rather than white; the bars, corner buttons and about page keep clear of the screen's safe
  areas (`--safe-top` and the rest, style.css). Safari 26 paints its bars in the root background
  colour, so on touch devices the page's vignette fades to that flat colour before the edges
  (it met the darker corner otherwise).
- The artist list of a concert collection (bajoelencuadre): while a photobook is read, a bar at the
  bottom centre, in the menu bar's place and like it (white, square, its height and shadow, flush
  with the bottom edge with 14 px of air inside under the text), under the arrows. On desktop (design 01 of `design/artist-selector/`, "Barra A24 con lista hacia
  arriba"; chosen over the earlier right-edge tab and 290 px panel beside the photobook, now removed)
  it reads «<name> ⌃», up to 360 px wide, and opens and closes the list upward from
  it like the Índice: docked on the bar at its width, unfolding upward (clip, .7 s), «Todos» then
  the artists alphabetically one per row at the menu's 15 px, the one picked in inverted ink, in a
  short list (at most 320 px or half the screen) with a thin scroll bar; no heading or ×, the bar
  toggles it. As in A24's index the rows are narrower than the panel (220 px, centred) with the scroll
  bar inset in the right margin, a long name cut with an ellipsis. On phones, with this list or the Índice
  open, a grey veil covers the page (the bars and panels above it) and a press on it closes them. Opening puts focus on the artist picked; Arrow Up from the bar
  opens it; in the list the arrows move in reading order (round), Home and End to the ends, instead
  of turning pages; Escape, a pick or a press outside close it, focus back on the bar if it was
  in the list. With a mouse, hovering the bar opens it too, and it stays open when the pointer
  leaves the bar or the list (it closed on leaving, so a name was hard to reach: "es molesto ir a
  pulsar un enlace y que te cierre el desplegable"); only a pick, a press outside, the bar (a press
  on it after a hover keeps it open and focuses the list, the next closes it) or Escape close it
  (`scripts/check-artist-filter.mjs`). The Índice still closes on leaving. With reduced motion it shows without the unfold. Phones, tablets and desktop share
  it (the name at 20 px on phones). It replaced a 600 px two-column panel 8 px above the bar and, on
  phones, a full-screen setlist taped to the stage floor (painted boards, a crumpled sheet with
  gaffer tape, names in marker), removed as too much of a gimmick ("una cutrez") with its textures;
  before it a plain white sheet with tape, a jukebox window, a record's back cover and the lab
  envelope's back had been rejected. On phones, while reading, the arrows
  move to the screen's sides level with the artist bar (narrowed to leave them room), and the open
  photobook sits centred between the info table's measured bottom (the title takes one to three lines)
  and the bar's top (`photobookBottomReservePhone`); it was raised toward the table with its arrows
  under it and a wide gap above the bar. The bar's name is at the corner links' size (Cerrar).

### Loading and performance

- Artwork is AVIF at the drawn size (covers and photobook backs 1024 px, photobook spreads 2048 px) with a
  WebP twin beside each file; `collection.ts` decodes a 2 × 2 AVIF once and swaps every path to
  `.webp` where that fails. WebP alone is about a third larger at like quality.
- bajoelencuadre: the intro is a24.raviklaassens.com's entry, played at the reveal (and after a
  jump): the front photobook rises from below and behind, edge-on, turning to face the camera as it
  grows (about 0.8 early, then 1) over 1.05 s; the neighbours then grow in outward one by one from
  depth, 0.9 s starting 0.1 s in (clamped to end by the front one's 1.05 s, which marks the
  intro's end), staggered 0.28·min(d, 4)/4, all on the energy ease
  cubic-bezier(.32, .72, 0, 1). The camera doesn't move; with reduced motion (any screen) the row
  just shows. Tuning: `introDuration`, `introOthersDelay`, `introOthersDuration`, `introRise`,
  `introBack`, `introTurn`, `flightStagger*`, `flightRecede`.
- The reveal waits for the front photobook and its neighbours (`revealRadius` 1): each one's cover.
  The rest of the row's arrive as the intro plays, and the photobook backs once a photobook is turned
  over or opened (`loadPhotobookBack`). A 12 s timeout reveals with generated art in place of what
  hasn't come. On phones (650 px and narrower) the covers come first as small copies
  (`coverSmall`, 640 px), the full size replacing them after the intro, one upload per frame.
  `index.html` preloads the fonts and `collection.json`; a Vite plugin writes a preload for every
  cover, with a `media` query so phones get only the first collection's small
  copies (the scene asks for the others as soon as it runs, the front's neighbours first: sharing
  a slow connection with twenty images, the script itself arrived late), all after the script tag,
  and a `modulepreload` for the strip light's lookup tables, which are their own chunk.
  `fetchpriority="high"` on the images was rejected (the script arrived at 13.9 s instead of
  6.9 s on 3G); no preloads at all was 300 ms worse at 10 Mbps. Until 1 November 2026 the reveal
  waited for the whole row (1.5 MB): on a slow 4G phone with its CPU slowed 4× the row took 12 s
  to appear; it took 5 s after.
- The type is served from `public/fonts/` (woff2, `font-display: swap`); no Google Fonts
  `@import`. `index.html` preloads both Fenice files (Regular and Oblique); until they land the
  text shows in Georgia (no metric-matched stand-in for Fenice yet).
- The start: LeafThrough's paper grain is generated in a worker, one grain for all the photobooks;
  the scene is built after the loading screen's first paint; the stand-in art is the collection's colour,
  the generated art drawn only when nothing comes; every texture upload and each item's inside
  goes through a queue, one job per frame in a task of its own (`inFrame`), since ten arrivals
  handled as they came held a phone's main thread for a long moment; the photobook shares the item's
  cover and back-page textures (handed over as `Texture`s with their colour space set; LeafThrough
  takes them as they are, without a second upload); shaders compile with `compileAsync`;
  images decode off the main thread. Photobook scans that arrive during the flight wait for the
  landing (`pendingPages`); that and the grain from the worker stay.
  Measured on 1 November 2026 (Lighthouse 12.8, five runs each, median): 76 mobile and 98 desktop,
  from 68 and 98; blocking time 250 ms, from 380. Lighthouse's mobile LCP is a model built from a
  local trace, the bytes fetched before the first big paint, so it moves with what the page
  preloads and not with when the row is up: naming the collection on the loading screen moved its LCP
  element without moving the estimate, and was reverted. Loading changes go by the real throttled
  time to the reveal (README, Checks), with Lighthouse beside it; its run-to-run noise is about
  five points.
- Frame budget: adaptive resolution (the pixel ratio steps down when frames run long, and back
  to full once nothing moves for 250 ms: it only ever stepped down before, so a phone stayed
  blurry after a long stretch of motion), an 8 MP
  canvas cap, MSAA only on screens of one pixel ratio and on touch devices (see The row), no `transmission` anywhere (two renders a frame and a
  blurred copy of the art), textures uploaded at load, the render loop idle when nothing moves.
  A frame requested from inside a frame (a resolution step) extends that frame's
  run rather than scheduling a second one: it did, and every step down added a parallel loop, so
  a long session got slower and slower (found 1 November 2026 on a phone, seen on desktop too).
  A frame steps the motion at most 50 ms, so a stall slows it rather than making it jump. A
  hidden page isn't drawn, though, and the motion stopped with it: back on the tab, a flip or the
  photobook's flight went on from where it was, finishing
  seconds late. The first frame back catches the motion up with the time away (at most 10 s) in
  undrawn 50 ms steps: a flip half done before 4 s away settled in 17 ms instead of 1.8 s, the
  photobook's reader took over in 86 ms instead of 2.2 s, at one frame of 15 to 30 ms on desktop.
  Every view ran at 60 fps at 1440 × 900 (2×) and 390 × 844 (3×) in the last audit.

### The data

- `collection.json`: the catalog's name and theme and its collections; paths relative to each
  collection's folder. Each collection's `sources` records the exact image used for the cover and the
  photobook; `photobookFit: contain` keeps each scanned panel whole when artwork crosses a spread's
  centre. The CD version's tracklists, store links and cover download script were removed.
- Photobook pages are drawn by `scripts/build-photobook-pages.mjs` (the owner chose «Automático» over
  Photoshop) from originals in `source/collections/<collection>/<artist>/NN-name.*`, one folder per
  artist (its name is the filter's id, NN the order), kept out of git and out of `public/`. Each photo
  is one page in the layout measured on Fred Herzog's *Modern Color* (Hatje Cantz 2016, 270 × 270 mm;
  the owner asked for less white at the sides and chose «Sí, medidas de Modern Color»), on a
  2800 × 2800 sheet of #F5F4F0: a photo wider than tall on a 3:2 box 2310 × 1540 at top 532, 196 px from
  the spine (outer margin 294); a taller or square one on a 2:3 box 1484 × 2226 at top 224, 616 px from
  the spine (outer 700); the caption centred on the page (x 1400) with its baseline at 2576 (92 %), in
  Archivo Regular 26 px, tracking 20, #2B2B2B; no page numbers (the owner's «No»). The box sits toward
  the spine, so each photo's -l and -r pages are drawn from their own sheets, mirrored, at 1024 px with
  the spine shading the hand-made pages had (0.14 · e^(−i/10) over 28 px, measured on them); no -s or
  `wide`: a landscape is one page too. It replaced the owner's Photoshop template
  (`crear_plantilla_fotolibro_interior.jsx`: a 2400 × 2800 master centred on the square sheet, 3:4 and
  4:3 boxes, caption at x 1200, baseline 2610), whose paper, font and caption type it keeps. Most of
  the originals are about 4:3, and whole inside the box (contain) they came out smaller than the book's
  (verticals 71 % of the height, landscapes 74 % of the width), so the owner chose «Igualar el lado
  largo, sin recortar»: a landscape is as wide as the 3:2 box (2310, 82.5 %), a portrait or square as
  tall as the 2:3 box (2226, 79.5 %), the other side from its ratio (a 4:3 2310 × 1733, a 3:4 1670 × 2226),
  centred on the box's centre (y 1302; x 1358 px from the spine), whole; only the margins on the other
  axis change. A photo that would come nearer than 80 px to a sheet edge or 120 px to the caption's
  baseline is scaled down to fit, with a note (only an almost square landscape can). 1024 px like every other page (the scene's textures and the page zoom); at that size
  the caption is about 9.5 px, small as in a printed book; a larger copy for the zoom was not made.
- A photo is shown whole, sized by its long side as above, unless its entry frames it: `focus`
  [x, y] fills the box round that point, `crop` [left, top, width, height] cuts first and fits the cut
  whole in the box (the owner asked to reframe landscapes by hand). `hidden: true` keeps the original and entry
  but the loader drops the photo (`loadCollection`), and the generator does not draw its pages (any it has
  are left alone; showing it again draws them), so a hidden photo whose pages were deleted stays so (L7 of
  odd/tasks/cms.md: saving redrew la_perra_blanco's). An entry whose file was renamed keeps its old page
  paths until the run, which removes those pages. Captions are written per photo in
  `collection.json` (`caption`, the owner's choice), and the script keeps every field it does not
  write (`name`, `caption`, `focus`, `crop`, `hidden`); a new artist gets a name from its folder.
  Deleting an original removes its pages and entry on the next run; an artist or collection with no
  folder is never touched, so a clone without originals changes nothing. With a folder, an artist's
  list is its folder's (hand-made entries leave the list; their files stay). Pages whose original and
  entry did not change are skipped (`source/collections/.pages-cache.json`). Entre tupés is drawn
  this way throughout: 158 originals in 17 artist folders, named by the owner's folders (`mfc_chicken`,
  `mfc_chicken_barrence_whitfield`, the new `jose_insaciable` «José Insaciable»); its hand-made pages
  (with their -s copies) were deleted, and the letter's placeholder images point at its new -l pages.
- The captions are drawn as SVG paths read from the font file (glyf outlines, composites for the
  accents, GPOS pair kerning) and composited with sharp: librsvg loads no font files, and drawing them
  in headless Chrome would make the script need a browser. Not done: ligatures (fi, fl stay apart).
  Font: the static Archivo-Regular.ttf from googlefonts/Archivo (Google Fonts' repository for the
  family); google/fonts holds only the variable font, whose default outlines are SemiBold.
- The intro spread (the owner: «una vez entras a la coleccion debe ir esta foto imagen izquierda y un
  texto imagen derecha»): a collection's `intro` ({photo, text}) is drawn by the same script as
  `intro-l.webp`, its photo (an original in `source/collections/<id>/`) as a left page like any other,
  and `intro-r.webp`, the collection's title (Archivo 40 px, tracking 40) and the text (Archivo 54 px on
  84 px leading, ragged right, a blank line between paragraphs) set in a right page's 2:3 box (top 224,
  616–2100 px from the spine), mirroring the facing portrait box; the script wraps the lines and stops on a text that does not fit the
  box. It opens the photobook of every artist only («Todos»; `artistPages`), its two pages keeping the
  artists on a left page; with one picked the photobook starts with that artist. On a phone the photo
  page shows its -l file (its spine shading on the outer edge there). Entre tupés' text is lorem ipsum
  until the owner writes it.
- Artist separators (the owner: «cuando se acaben las imagenes de los artistas, añadas una pagina en
  blanco para separar los artistas»): in the photobook of every artist («Todos») laid out in spreads
  (desktop and tablet), a blank page follows each artist's last page, none after the last artist; each
  artist is laid out on its own, so a vertical is no longer pulled ahead from the next artist. Not on a
  phone's single pages, nor with one artist picked. The page is drawn by the site (`blankPaper`,
  main.tsx): the generated pages' paper (#F6F4F0) with their spine shading on its spine edge, one 512 px
  canvas per side, marked `data-blank` so it has no zoom button (`photobookPageImage`). Checked by
  `scripts/check-separators.mjs`.

### Licensing

- The author's original source code is under PolyForm Noncommercial 1.0.0 to allow noncommercial
  reuse, modification and distribution. The license does not cover third-party collection artwork,
  scans or logos; the self-hosted font keeps its own licence: ITC Fenice is commercial and its web licence has
  not been cleared (the owner's decision; `public/fonts/README.md`). Archivo Regular (OFL,
  `source/fonts/OFL.txt`) only draws the page captions; the site does not load it.

## Known gaps and ideas not planned

- The lift from the row to the reader keeps the paper alive (the owner found the flat lift dull
  next to the old case opening): midway it arches, swings and leaps toward the camera
  (`C.photobookBow`, `photobookSwing`, `photobookLeap`). A page riffle on opening was not what was asked.
- The letter is not out at launch (`soon`): no title anywhere, in its glassine (no padlock or shade
  since the owner's call), and it can't be opened. The frame shows Diego's portrait.
- Índice and artist list rows: A24's hover, a shivering black plate spanning up to the scroll bar.
- A light reflection as on A24's lacquered discs (the user's call): a soft strip and a fainter one on
  the reflected ray (`withGlare`, strength `C.glare`), on the photobooks' pages, the letter and the
  frame's glass, sweeping as they tilt in the carousel only. It fades out as an item opens and returns
  on closing; expanded photos have no reflection strip. The paper's roughness is unchanged.
- The row ends with the letter next to last and the frame last, wherever `collection.json` has them
  (`loadCollection` sorts them).
- Not planned: glossier paper (LeafThrough `paper.roughness` 0.3 gave the curl a faint highlight
  and changed nothing else; a one-line option).
