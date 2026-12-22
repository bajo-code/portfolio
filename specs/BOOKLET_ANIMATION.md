# Booklet animation: behavior, implementation and tuning

Implementation reference for the booklet's lift, reading and return animation. The flight is a
direct lift from the row (evolución 3.1); it replaced the CD case's sideways extraction (paper fed
out from under the open lid's holders and rolled round a cylinder), signed off on 1 November 2026
and still in git before that change. The rest of this document (paper, reading, lighting) is as
reviewed then.

The project's state and the decisions to keep are in [DECISIONS.md](DECISIONS.md). The implementation
lives primarily in [src/scene.ts](../src/scene.ts); page loading and interface controls are in
[src/main.tsx](../src/main.tsx).

## 1. Intended movement

The booklet should feel like a photobook being picked up:

1. It already has its pages, grain, paper block and gentle resting curvature in the row.
2. A click on the front booklet lifts it straight out of the row toward the camera: one eased
   change of place, turn (from the row's diagonal to facing the camera), size and height on
   screen, while the row pans away.
3. Its cover faces the viewer all the way; there is no lid swing, flip or sideways slide, and the
   paper stays flat (no travelling bend).
4. It settles at reading size and stays on its front cover until the user turns a page.
5. Closing first returns the pages to the cover, then plays the same lift in reverse back into
   its place in the row.

The case (invisible since the CD player was removed) no longer opens: the lift starts from the
lid's pose in the row. The row leaves upward with the camera transition and pan easing the
player's Listen view used, at fixed world depth and scale. The booklet keeps that view's camera
after landing; there is no additional return to the gallery camera while reading.

## 2. Implementation map

All visual and motion defaults belong in the top-level `C` object in `scene.ts`.

| Code | Responsibility |
| --- | --- |
| `makeCase`, `seatInBooklet` | Create the formed page stack and place it inside the lid/picking bounds. |
| `openBook`, `openBooklet`, `animateRead` | Start the lift from the row (the case doesn't open), request artwork and animate normalized progress. |
| `bookletEase` | Continuous easing for the lift. |
| `bookletDeform` | LeafThrough's `deform` hook: only the tuck of the sheets under the outer one while closed. |
| `viewPan`, `updateViewPan` | Pan the row away from `bookletPanFrom` and move the camera to the reader's lens. |
| `updateBooklet` | Interpolate the lift's pose (place, turn, size, screen height), lighting and the reading rig. |
| `bookletReadingSize` | Solve the page size needed for the intended projected height under the shared camera. |
| `showPages`, `updateShift` | Hand the same page object to reading controls and centre covers/spreads. |
| `closeBooklet`, `putBookletBack`, `returnBooklet` | Close pages, restore the flight parent and reverse the lift. |
| `bookletPages` in `main.tsx` | Lazily decode scans, split spreads and cache page sources per album. |

## 3. Objects, coordinates and artwork

### One physical page stack

Each case owns a `LeafThroughObject`, `item.bookletModel`, from the beginning. `magazine` is a
reference to that same object while it is being read. The invisible `item.booklet` mesh is a
120 × 120 mm picking/flight bound, rather than a visible replacement for the paper; its depth,
`item.bookletDepth`, is the paper block plus `bookletBulgeRoom` (1.2 mm) for the cover's bulge,
and its box is that deep too (one per case), so a thick booklet edge-on still takes a click.

### The paper block

The booklet is as thick as its pages: `blockThickness` counts `bookletPageCount` or one page a
photo of the album's artists (whichever is more) plus the covers, at `bookletLeaf` 0.15 mm a leaf
and `bookletCoverBoard` 0.3 mm a cover, within `bookletBlockMin`..`bookletBlockMax` (1.2..14 mm).
LeafThrough 0.1.8 draws sheets without thickness or edges; its only depth is `paper.sheetGap`.
Each draw widens that gap (`stackLoft`, `blockLoft`) so the sheets span the block, whatever their
number, in the row, in flight and in the reader, where LeafThrough's piles either side of the
spine (sheet gap × sheets under) follow the reading. Closed, `makePaperBlock` adds the block's
walls, a child of the flight bound seated like the page object (`seatInBooklet`): top, bottom and
fore-edge walls `bookletBlockInset` inside the covers' edges, one band whose fore-edge bows (its
ends drawn in `bookletEdgeBow` 0.25 mm, corners rounded `bookletEdgeCorner` 1 mm, both inside the
inset, so no bound or clearance changes), and a spine in the album's colour. The band's texture
(`paperEdgeMaps`) is drawn once per album and thickness, seeded by the album's id and cached: a
colour canvas and a normal map from the same leaves, 256 texels repeating every `bookletEdgeTile`
mm along the edge and, across it, `bookletEdgeTexels` rows for each leaf's worth of the
thickness, kept to 64..1024 rows (680 for 12.75 mm). `bookletEdgeStagger` scales the fibre
grain's relief as well as the leaves' offsets.
Each leaf has its own thickness, tone and offset (proud or back), each 8-leaf signature its own
offset, the hairlines waver along the edge and are grooves in the relief, deeper and darker
between signatures, with fibre grain over all. Their heights follow LeafThrough's resting
bulge for the cover and the back page (`restingLift`); the paper stays flat in flight, so they
take no deform (they bent with the paper round the extraction's cylinder).
They hide with the bound when `showPages` hands the object to the reader, and the sheets, tucked
while closed, are whole from then.

The bound sits in the lid with its top 0.1 mm under the lid plate, so the cover stays under it
and the block reaches back into the (invisible) tray. The reader's rig places the magazine half
the bound's depth behind the reading centre.

The initial stack uses `album.bookletPageCount`, with a fallback when metadata is absent and a
minimum of four printed sides. Front and back cover sources are present; interior sources are
blank canvases. `preload` covers those existing sources, without fetching interior scans early.
Grain and the library's formed sheet structure are already present in the row.

On opening, `loadBooklet` requests interior pages. `bookletPages` splits sufficiently wide scans
into two or four square panels in memory and caches the result per album. Failed scans are
omitted. `loadBooklet` adds a blank side when needed to place the back cover on the back.
LeafThrough can rebuild individual sheet meshes when sources change; the enclosing
`LeafThroughObject` remains the same, and the `change` hook reapplies the tuck to new sheets.

The flight keeps spread geometry. Single-page layout is applied after landing on phones. It
loops (`bookletLayout`): LeafThrough turns a single layout's last page only when looping, so the
back cover was a dead end; now it turns and the booklet shuts back onto its cover. The page's
Next arrow stays enabled there (`onPage` reports `loops`).
Interaction is enabled only when the lift has finished and the magazine is ready. If artwork
is slower than the flight, `showPages` waits for readiness; it is also called from the ready
event when `read >= 1`.

### Units and frames

- Case dimensions and most physical tuning values use millimetres. `MM = 1 / 60` converts them
  to scene units; a 120 mm page is two scene units before inherited case scaling.
- The page width runs along local X, local Y up the page.
- `bookletRest` stores the picking bound's local pose in the lid. `seatInBooklet` gives the page
  object its fixed offset and scale inside that bound.
- During the lift the bound is a direct child of the scene. `updateBooklet` reconstructs its
  source pose from `lid.matrixWorld * bookletRest` (the lid closed, in the row), subtracting the
  gallery's exit translation so the lifted booklet does not follow the row upward.
- The row is turned −30°, −30° (the A24 diagonal), on phones too; there `layout` takes each
  place's phone offset back through the turn (`unturn`, kept by `turnRow`) so the places are square
  to the screen while the booklets lean with the row. The (unplayed)
  open case's pose (`facing`, square to the camera and tipped back `openTilt`) and the screen's
  directions (`screenRight`, `toCamera`) are worked out in the row's space from that turn
  (`turnRow`, once in the constructor, before any layout: the turn is the same on every width).
  The lift reads only world matrices, so it starts from the booklet's pose in the row as drawn.
- During reading the magazine is a direct child of the scene and follows `bookletRig`.
  The rig also positions its lighting and shadow floor.

## 4. Progress and timing

`read` is normalized progress: zero is in the row, one is the reading pose.
`animateRead` tweens it **linearly**. The visible easing is applied inside the pose
calculation, so changing the tween itself would ease the same movement twice.

A complete lift takes 2.4 seconds (`readDuration`) and a complete return takes 1.9 seconds
(`unreadDuration`), the durations the CD player's insert and eject had. For an interrupted
movement the duration is multiplied by `max(0.2, abs(target - read))`. Reduced motion and explicit `atOnce` restoration assign the
target directly. Returning pages to the cover can add time before the 1.9-second return flight.

| Progress or event | Behavior |
| --- | --- |
| `read = 0` | The booklet as it lies in the row, cover to the camera. |
| `0..1` | One eased change of place, turn, size and screen height (`settle = bookletEase(read)`). |
| `bookletPanFrom..` (0.4) | The row's pan and the lens change start; they last a full `0.5` normalized interval. |
| `0..0.35` (`bookletSunIn`) | Travel sun fades in as the booklet lifts. |
| `0.6..0.86` (`bookletLightIn`) | Reading lighting replaces gallery lighting and ambient fill comes in, finished while the paper still moves. |
| `read = 1` and artwork ready | Same page object becomes the interactive reader, still on its cover. |
| Landed, pages answering | Floor shadow fades in over `bookletShadowIn` seconds (`fadeFloorShadow`), out over `bookletShadowOut` as the way back starts. |

### Easing

The easing function is quintic smootherstep:

```text
S(t) = 6t⁵ - 15t⁴ + 10t³
bookletEase(t) = t + (S(t) - t) × C.bookletEase
```

At the default strength of one, velocity and acceleration are zero at both endpoints.
The row's pan uses the separate cubic `power3InOut` curve (`viewPan`).

## 5. The direct lift

`updateBooklet` builds each pose from `read` alone (nothing is carried between frames, so the
return retraces the way out exactly):

```text
settle   = bookletEase(read)
position = lerp(rest, reader centre, settle), then its screen Y set to
           lerp(rest's screen Y under the gallery lens, reader centre's screen Y, settle)
rotation = slerp(rest, reader, settle)          // the row's diagonal to head-on, cover first
scale    = lerp(row scale, reading size, settle)
```

The screen-Y step keeps the height on screen one eased curve while the camera backs off and the
lens narrows (`setLens`); left in world space it would bend with the lens. At one the pose is
exactly the reader's (centre, turn and size), so `showPages` hands over without a jump.

The booklet starts as it lies in the row, including any hover tilt or drag turn still easing
out (`openBook` calls `resetSpin`; the rest pose is read from the lid every frame). The case does
not open: the row's open tween, lid swing and phone V are no longer played. On desktop the row's
booklet is larger on screen than it lands, on phones smaller; either way its size goes only toward
the landing size.

Removed with the extraction (in git before this change): the holder release, the two exit arcs
and the 100/150 mm cylinder (`bookletEntry*`, `bookletLift*`, `bookletCylinder*`), the
travelling bend and its flattening (`bookletRoll`, `bookletBent`, the `bend` and
`bookletFlatten` uniforms), the screen fit and case clearance (`frameFlyingBooklet`,
`bookletFlightMargin*`, `bookletFlightDepth`, `bookletClearance*`, `bookletFrameSpan`,
`bookletLipSteep`) and the Hermite height curve (`bookletLevelUntil`). The lift needs none of
them: its start and end are both on screen and its size moves monotonically between them.

### Shader deformation

LeafThrough (0.1.8) creates the sheet's own wrinkles, bulge and page structure, and stands the
sheets `paper.sheetGap` apart (`bookletSheetGap`, 0.007 mm a sheet) so they sort by real depth
at the spine, from the front and from behind. Its polygon depth bias is off by default in a scene.
The camera near plane is one scene unit; 0.1 wasted the depth precision the gap needs.
`bookletDeform`, passed as LeafThrough's `deform` option, now only tucks the sheets (below); it
applies to the colour, depth and distance passes.

**Tucked sheets.** The top sheet bulges most, so in a tilted view the flatter sheets
under it showed past its edges as a broken white line (the white edge the user rejected for the
old box booklet). Closed, every sheet but the one facing the camera draws in `bookletTuck`
(1.5 mm) from its outer edges, under the outer one. Which sheet is outer is set per draw in each
sheet's `onBeforeRender`, from the camera's side and LeafThrough's `renderOrder` (the pile
depth). The tuck stays while the booklet is closed, in the row and in flight, inside the paper
block's walls, and goes when the reader takes over (`showPages`); it comes back in
`putBookletBack`.

## 7. Case exit and shared camera

There is one scene, renderer and camera shared by the gallery and the booklet.
`setLens` changes that camera's position, field of view and view offset. The camera remains
aimed straight ahead; lens shift reframes the view while preserving verticals.

The pan (the CD player's Listen pan, kept when the player was removed) is:

```text
viewPan(t) = power3InOut(clamp((t - viewPanFrom) / (viewPanUntil - viewPanFrom)))   // 0.2, 0.7
```

`updateViewPan` shifts the same pan function to start at `bookletPanFrom` (0.4), once the
booklet has lifted part of the way:

```text
away = viewPan(read - bookletPanFrom + viewPanFrom)
gallery.position = (0, away × viewPanRise, 0)   // 4.4
setLens(away)
```

The gallery is hidden once `away >= 0.999`. The row is not scaled down or moved backward to
make room. Moving the camera matters too: a fixed gallery camera made an otherwise similar case
exit appear larger than the player's.

The gallery FOV is 40°; the settled booklet FOV is 18° (`viewFOV`), with `viewAmbient` added
to the ambient light as the lens comes in; the camera stays level (see Reading angle).
`lensDistance(fov)` backs the camera away as the FOV narrows, maintaining the reference plane's
framing. Booklet keeps lens amount one while reading. Closing reverses
the same transition; there is no separate camera reset during landing. `check-booklet-roll.mjs`
checks that the lens goes from 0 to exactly 1 and back along the same path, that the row's pan
is the lens amount by `viewPanRise`, and the 2.4 s / 1.9 s durations (the checks
`check-case-transition.mjs` had, deleted with the CD player).

## 8. Landing: angle, position and size

Three related corrections prevent a page that has finished turning from dipping, changing
its apparent tilt, or growing beyond reading size and shrinking back.

### Reading angle

The booklet is read head-on, as LeafThrough shows a magazine: the camera looks straight at the
page, which lies parallel to the image plane (`bookletTilt` 0). The shared camera used to rise
26° for the booklet as for the CD player, framing it with a lens shift from above.
Tilted to face the camera there, the square page drew about 10% taller than wide (the return then
showed that stretch unwinding into the square booklet in the case); parallel to the image plane,
pages turned seen from above, through the bottom. The booklet keeps the narrower lens and the
pan, with the camera level (the rise went with the player). The
pitch no longer depends on where the booklet is, so the flight's per-frame pitch correction
toward the camera was removed.

### Screen position

The intended reading centre is `bookletRaise = 0.03` in normalized device Y: 3% of the screen's
half-height above centre. Its world Y includes the camera's projection-matrix lens shift,
including the extra case raise on short landscape screens.

The lift sets its height on screen directly (see 5), so the lens change cannot add a dip or a
rise on the way.

### Reading size and the zoom ceiling

`resize` chooses a base page size from available width and height. The shared camera's elevated
viewpoint changes the projection of a tilted page, so using that base value directly as world
size is insufficient. `bookletReadingSize` solves the perspective projection of the page's top
and bottom endpoints for the world size that preserves the intended reference projected height.

The lift's uniform scale goes from the row's to that reading size on the same ease. The roll
check asserts the projected height only ever moves toward the landing height (no grow then
shrink).

## 9. Framing and solid clearance

Removed with the extraction. The lift starts in the row and ends at the reader, both on screen, so
there is no screen fit; it leaves straight out through where the invisible lid would be, so there
is no case clearance. Nothing of the case is drawn.

## 10. Reading and return lifecycle

`showPages` reparents the same page object into the scene, hides its flight bound and enables
LeafThrough input. Page zero remains visible; there is no automatic first-page turn.

`bookletShift` is measured in page widths: 0.5 centres a closed front cover, zero centres a
spread, and -0.5 centres a closed back cover. Spreads centre as they open. A closing cover
centres only after its page turn completes. `bookletCentreFollow` controls this following.

Close and Escape disable page input. If needed, `closeBooklet` asks LeafThrough to return to
page zero. Once the turn is complete and the cover is centred, `putBookletBack` reparents the
page object under the flight bound and immediately calls `seatInBooklet`, before the next
render. Delaying this call caused a one-frame size/position jump and must not be reintroduced.
The layout returns to spread for the reverse flight.

`animateRead(0)` reconstructs the same poses in reverse, back into the row. At zero,
`returnBooklet` restores the bound under the lid, applies `bookletRest`, restores the tuck and
disables reading shadows/input. Clearing the magazine reference does not dispose the case's reusable page object.
Actual resources are disposed when the collection or scene is destroyed.

Outside clicks leave the booklet open. Page arrows, arrow keys, Home
and End provide reading navigation. The interface handles keyboard input, focus restoration
and live page announcements; LeafThrough's own keyboard handling is disabled.

## 11. Lighting and responsive behavior

LeafThrough supplies the page geometry and spine shading. Resting bulge is 0.22 and wrinkles
are 0.055 in the row, in flight and in the reader, so the paper does not inflate during the
lift. Page turns bend the sheets. The reading view retains directional light and hemisphere fill.
The gallery's key, fill, strip, rim, ambient and environment lighting fade away as the reading
lighting arrives, then restore on return.

The directional sun comes in over the first 0.35 of the lift to travel intensity 1.6 and
ramps to reading intensity two over 0.6 to 0.86 of the way, when the gallery's lights and
environment go (the row has panned away by 0.9); over 0.74 to 1 the change went on after the
paper had all but stopped, so the settled booklet was lit differently from the landing one. Hemisphere intensity is 1.5 for spreads and
1.7 for single-page reading. Single-page sun shadow intensity is 0.4. Sheets cast and receive
shadows while out of the case (the case's tray, insert and disc received them too until they
were removed). The floor under the landed spread shows the sheets' shadow at
LeafThrough's default opacity 0.15, fading in over 0.6 s once the pages answer and out over
0.25 s as the return starts (`floorShade`, tweened; not a function of flight progress, which read
as a step at the landing). A phone's single page has no floor shadow, as in the library. Shadow
edges are softened over three texels with the demo's biases.

The sun remains shadow-capable even when dark, avoiding material recompilation when entering
the view. The shadow map is redrawn while a booklet is out, initialized during scene setup, and
drawn once more, empty, when the booklet is back in its lid.

At widths of 650 px or less, reading uses LeafThrough's single-page layout. A page targets 82% of viewport width, subject to the height limit. Desktop spreads use
the width and height limits below. Short landscape screens' lens shift (the row's raise) is
included in the landing's screen height. Reduced motion skips
the flight tween and animated cover return, while retaining readiness and lifecycle handling.

## 12. Tuning reference

Values below are the current `C` defaults. Progress values are normalized `read` fractions;
durations are seconds, angles degrees, physical dimensions millimetres, margins CSS pixels.

| Parameter | Default | Effect |
| --- | --- | --- |
| `readDuration` / `unreadDuration` | 2.4 / 1.9 | Full lift/return duration. |
| `bookletEase` | 1 | Blend from a linear lift at zero to full smootherstep at one. |
| `bookletPanFrom` | 0.4 | Progress at which the row's pan and the lens change start. |
| `viewPanFrom` / `viewPanUntil` | 0.2 / 0.7 | Shared pan curve; its full interval is shifted for Booklet. |
| `viewPanRise` | 4.4 scene units | Upward case travel, not millimetres. |
| `bookletTilt` | 0 | Reading tilt from the image plane of the level camera; read head-on. |
| `bookletRaise` | 0.03 | Reading centre in normalized device Y above screen centre. |
| `bookletFitWidth` | 0.84 | Desktop page-size limit as a fraction of viewport half-width. |
| `bookletFitHeight` | 0.64 | Page-size limit as a fraction of viewport height. |
| `bookletFitNarrow` | 0.82 | Single-page size limit as a fraction of viewport width. |
| `bookletCentreFollow` | 7 | Reading cover/spread centring follow rate. |
| `bookletWrinkles` / `bookletBulge` | 0.055 / 0.22 | The same gentle resting curve in the case and reader. |
| `bookletSheetGap` | 0.007 mm | LeafThrough's gap between stacked sheets, widened per draw by `stackLoft` so they span the paper block. |
| `bookletLeaf` / `bookletCoverBoard` / `bookletBlockMin` / `bookletBlockMax` | 0.15 / 0.3 / 1.2 / 14 mm | Paper block: a leaf, a cover, and the thickness's range. |
| `bookletBlockInset` / `bookletEdgePaper` / `bookletEdgeLine` / `bookletEdgeCover` / `bookletEdgeRough` | 0.4 mm / `#f3efe6` / `#d6cebf` / `#e2dbcd` / 0.9 | The block's walls inside the covers' edges and their page-edge colours. |
| `bookletEdgeTexels` / `bookletEdgeTile` | 8 / 40 mm | Edge texture rows a leaf, and the length one 256-texel repeat covers. |
| `bookletEdgeSpacing` / `bookletEdgeTone` / `bookletEdgeWobble` / `bookletEdgeGrain` | 0.25 / 0.035 / 0.25 / 0.03 | Per-leaf thickness and tone jitter, hairline waver (of a leaf) and fibre grain. |
| `bookletEdgeRelief` / `bookletEdgeStagger` / `bookletEdgeSignature` / `bookletEdgeSignatureStagger` | 0.6 / 0.02 mm / 8 / 0.03 mm | Normal map strength, per-leaf and per-signature offsets, leaves a signature. |
| `bookletEdgeGroove` / `bookletEdgeGrooveWidth` / `bookletEdgeSignatureGroove` / `bookletEdgeSignatureShade` | 0.03 mm / 0.2 / 1.6 / 0.08 | Groove between leaves (depth, width of a leaf), ×1.6 and darker between signatures. |
| `bookletEdgeBow` / `bookletEdgeCorner` | 0.25 / 1 mm | The fore-edge's ends drawn in, and its rounded corners. |
| `bookletBulgeRoom` | 1.2 mm | Room in the bound over the block for the cover's bulge. |
| `bookletTuck` | 1.5 mm | Inset of the sheets under the outer one while the booklet is closed. |
| `bookletSun` / `bookletTravelSun` / `bookletSunIn` | 2 / 1.6 / `[0, 0.35]` | Reading/travel directional light intensity, and the part of the way out over which the travel light comes in. |
| `bookletLightIn` | `[0.6, 0.86]` | The part of the way out over which the reader's lighting replaces the gallery's. |
| `bookletSunAt` | `[-3.5, 1.3, 4.1]` | Sun position in the reading rig's frame. |
| `bookletAmbient` / `bookletAmbientSingle` | 1.5 / 1.7 | Hemisphere fill for spreads/single pages. |
| `bookletAmbientSky` / `bookletAmbientGround` | `#ffffff` / `#a1aeaf` | Hemisphere colors. |
| `bookletSingleShadow` | 0.4 | Directional shadow intensity for settled single-page reading. |
| `bookletFloorShadow` / `bookletShadowIn` / `bookletShadowOut` / `bookletFloorGap` | 0.15 / 0.6 s / 0.25 s / 0.24 mm | Floor shadow opacity under the landed spread, its fade in after the landing and out as the return starts, and the floor's distance under the pages. |
| `shadowSoft` / `shadowBias` | 3 / `[-0.0007, 0.002]` | Shadow edge softening in texels, depth and normal bias (LeafThrough's demo values). |
| `bookletShadowReach` / `bookletShadowMap` | `[1.3, 0.9]` / 2048 | Shadow-camera horizontal/vertical reach in page widths and map resolution. |
| `cameraFOV` / `viewFOV` / `viewAmbient` | 40 / 18 / 0.9 | Gallery/booklet FOV, and the ambient light added in the booklet view. |
| `cameraNear` | 1 | Near clipping plane; improves precision for closely spaced paper layers. |

Case dimensions (the lid's pose in the row) also affect the lift's start. The light fade intervals
currently live directly in `updateBooklet`; they are not separate `C` parameters. If exposing
additional visual tuning, keep new defaults in `C` rather than adding scattered overrides.

## 13. Rejected approaches and regressions to avoid

| Approach or regression | Review decision / reason |
| --- | --- |
| The CD case's sideways extraction (lid swing, paper fed out under the holders, rolled round a cylinder) | Replaced by the direct lift (evolución 3.1): a photobook is picked up, not slid out of a jewel case. The rows below that concern the roll are history. |
| A thin visible cover replaced by a full stack after landing | Formed paper volume must exist from the stored state onward. |
| A rigid rectangle orbiting a cylinder | The bend must travel through the actual paper. |
| Extract, level, carry, then perform an isolated flip | The movement should roll and turn continuously. |
| Two-wave paper motion (like the CD player's Listen) | Tried and explicitly reverted; retain shared case timing without splitting the paper into two waves. |
| Interpreting a curl request as a travel-radius request | Superseded 30 October 2026: the user asked for one cylinder for both. |
| Increasing travel diameter to 355 mm | Superseded with the two radii; see 5. |
| A round 180 mm cylinder toward the camera | Came within 112 mm of the camera and shrank to a quarter; now 100 mm, toward the camera without rising. |
| One gentle exit arc, or a bend then a straight line | The arc went into the hinge strip; the line read as one angle. Two arcs, steep then gentle. |
| Fitting, clearance or pan from the release | Each jumped the booklet as its edge came free; they come in once it is out from under the lid. |
| Moving the case in response to paper overlap | Produced shaking; correct paper placement and clearance. |
| Shrinking or retreating the box before removal | The case leaves upward at fixed world depth and scale. |
| Pushing the paper backward to fit the screen | Caused case penetration; fit scale/Y and maintain forward clearance. |
| Starting case pan while paper is still trapped | A tilted phone lid could sweep through retained sheets. |
| Multiplying case pan by extraction freedom | Compressed its timing and made its exit abrupt. Gate the start, then use the full shared curve. |
| Returning to the gallery lens during landing | Created an unnecessary perspective change; keep the booklet view's lens for reading. |
| Compensating tilt but ignoring projected Y | Still allowed a forward-lifted booklet to dip and rise. |
| Oversized flight scale followed by a final shrink | Limit projected height to the final reading bounds during flight. |
| Delaying `seatInBooklet` after closing reparent | Introduced a one-frame handoff jump. |
| Automatically turning the first page | Stay on the front cover until manual input. |
| Closing on outside clicks | Close and Escape handle dismissal. |
| Booklet motion dashboard and persistent debug overrides | Removed at the user's request; current tuning proceeds through source defaults and review. |
| Floor shadow following flight progress, or none | Switched on with the landing it read as a step; in flight, large and heavy. It fades in once landed. |
| The key light as a second shadow caster | From below right its shadow fell under the paper, hazed the cover with self-shadowing, cost every material a second map, and the floor showed it (a `ShadowMaterial` takes every light's shadow, lit or not). |
| Glossier paper (`paper.roughness` 0.3) | A faint highlight along the curl only; would also change the settled spreads reviewed against the demo. |
| Light crossfade over the last part of the way (0.74 to 1) | Its tail played on an all but still booklet: the settled booklet was lit differently from the landing one. It ends at 0.86. |
| A thicker pressed stack in the lid (0.16 to 0.4 mm) | Through the lid plate at rest: the formed cover already lies against it (spots on the closed case, and the roll check's plate assertion). Superseded by the paper block: the stack is its full thickness everywhere, and the bound sits that much deeper in the lid so the cover stays under the plate. |
| The page count in the caption instead of the artist and year, then as a label under the landed booklet | Both reverted at the user's request: the caption keeps the artist and year, and the label was a distraction. Only the hidden live region announces the pages. |

## 14. Verification and reproduction

Start a development server, then supply its URL to the checks. The examples use port 5175;
replace it with the actual Vite port. These scripts use `playwright-core` and a Chrome channel.
If the module is not installed in this project's module resolution path, `PLAYWRIGHT_CORE`
can point to an existing module entry. The sibling LeafThrough checkout used during review
provides the example path below.

```sh
npm run dev -- --port 5175
```

In another terminal:

```sh
npm run build
PLAYWRIGHT_CORE=../leafthrough/node_modules/playwright-core/index.mjs node scripts/check-booklet-roll.mjs http://127.0.0.1:5175/
PLAYWRIGHT_CORE=../leafthrough/node_modules/playwright-core/index.mjs node scripts/check-booklet-roll.mjs http://127.0.0.1:5175/ <album id>
```

Keep source files unchanged during a browser run: a Vite reload can invalidate the scene
references and interrupt a lifecycle check.

### What the scripts check

| Script | Coverage |
| --- | --- |
| [check-booklet-roll.mjs](../scripts/check-booklet-roll.mjs) | Actual formed shader vertices through WebGL2 transform feedback, 201 forward poses of the lift from the row (started with `openBook`, as a click does) and the reverse poses at 1440 × 900, 390 × 844 and 844 × 390. Album is an optional second argument (the first collection by default). Also the view pan and lens: lens 0 to exactly 1 and back, the pan by `viewPanRise`, the camera only backing off, and the 2.4 s / 1.9 s durations. |

The roll check tests that the resting stack's cover lies under the invisible lid plate (no
clearance during the lift: it leaves straight out through where the lid would be), distinct sheet
depths at the spine, fixed row depth, monotonic upward row motion and reverse pose agreement. It
prints the paper's speed profile and asserts one move with no pause (under 5% of the top speed),
and that the projected height only moves toward the landing height (under 1% back).

Landing assertions: from `read >= 0.72` no reversal (less than 0.5° of viewing pitch and 0.001
normalized device Y moving back against the approach), the landing in the reader's turn (under
1e-4 rad) and handoff-scale error below `1e-6`. These are sampled regression results, not a
proof for every viewport, album or parameter combination.

For visual review, inspect the first frame of the lift (it must match the row), the row's exit,
the late landing and the first frame after each reparent. Play opening and closing at normal
speed, including a thick booklet and both phone orientations. Check for a direction reversal in
screen Y, a late tilt or size correction, and a one-frame reader handoff jump. Numeric checks supplement this review; they do not decide whether the motion
feels natural.
