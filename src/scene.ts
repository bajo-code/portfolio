import * as THREE from 'three';
import { LeafThroughObject, withSoftBasicShadows } from 'leafthrough';
import type { LightingOptions, PageDescriptor, PageSource, PaperDeform } from 'leafthrough';

// A page given as a descriptor (the image with what is on it) rather than the image itself.
const isPageDescriptor = (page: PageSource): page is PageDescriptor => typeof page === 'object' && page !== null && 'src' in page;
// The pages a photobook is made with, and has on the row: its covers and its inside, blank until opened.
const rowPageCount = (collection: Collection) => Math.max(4, collection.photobookPageCount ?? ((collection.photobookScans?.length ?? 1) + 1) * 2);
// The printed sides the photobook is bound with: its pages, or one a photo of its artists (as a
// phone shows them) and its covers, whichever is more.
const boundPageCount = (collection: Collection) => Math.max(rowPageCount(collection), 2 + (collection.artists ?? []).reduce((sum, artist) => sum + artist.photos.length, 0));
// Its paper block's thickness in mm, by its leaves and covers (see C.photobookLeaf).
const blockThickness = (collection: Collection) => clamp(Math.ceil(boundPageCount(collection) / 2) * C.photobookLeaf + 2 * C.photobookCoverBoard, C.photobookBlockMin, C.photobookBlockMax);
// How many times its LeafThrough gap the sheets stand apart (stackLoft), `pages` of them spanning a
// `block` mm paper block at `sheetGap` mm a gap.
const blockLoft = (block: number, sheetGap: number, pages: number) => block / (sheetGap * Math.max(1, Math.ceil(pages / 2) - 1));
// What a page shows (its image, whatever its alt), to tell whether two pages are the same.
const sourceKeyOf = (page: PageSource | undefined) => (page && isPageDescriptor(page) ? page.src : page);
// Pages given as links load around the ones in view (C.photobookPreload); images and canvases, all at once.
const photobookPreload = (pages: PageSource[]) => (pages.some((page) => typeof sourceKeyOf(page) === 'string') ? C.photobookPreload : pages.length);
import type { Collection } from './collection';
import { shownTitle } from './collection';
import { GRAIN_SIZE, generateProcedural } from './procedural';
import type { ProceduralMaps, ProceduralParams } from './procedural';

// The strip light's shading needs lookup tables (RectAreaLightUniformsLib), a quarter of the
// script: they come as a chunk of their own, fetched while the artwork loads, and the shaders wait
// for them (the constructor's load gate). Started as soon as the script runs.
const ltcTables = import('three/examples/jsm/lights/RectAreaLightUniformsLib.js')
  .then(({ RectAreaLightUniformsLib }) => RectAreaLightUniformsLib.init())
  .catch((error: unknown) => console.warn('The strip light\'s lookup tables failed to load', error));

// All visual and motion tuning. A scene unit is 60 mm (MM).
const C = {
  // Each row item's mount, in millimetres (makeRowItem): the invisible pick plane, pickWidth ×
  // pickHeight centred on the item's pivot, and where the photobook rests on it, its centre
  // photobookOffset right of the pivot and the front of its bounds photobookFront in front of it.
  // The photobook's flight starts from that resting pose (updatePhotobook).
  pickWidth: 142, pickHeight: 125, photobookOffset: 6, photobookFront: 3.6,
  // photobookBulgeRoom: room in the photobook's bounds over its paper block for the cover's resting bulge.
  photobookSize: 120, photobookBulgeRoom: 1.2,
  // The paper block: the photobook is as thick as its leaves, photobookLeaf mm each (photo paper; 160
  // pages make 12 mm), and its two covers, photobookCoverBoard mm each, kept within photobookBlockMin
  // and photobookBlockMax mm. In the row and in flight its walls, photobookBlockInset mm inside the
  // covers' edges (the spine flush with theirs and as tall as the covers: half that outside it left a
  // slot along the joint that showed the background as a light line, and as short as the block the
  // covers' corners stuck out past it), show the stacked page edges: hairlines
  // of photobookEdgeLine on photobookEdgePaper, the covers' edges photobookEdgeCover, photobookEdgeRough
  // rough; the spine is the collection's colour. Edge-on it read as a single sheet.
  photobookLeaf: 0.15, photobookCoverBoard: 0.3, photobookBlockMin: 1.2, photobookBlockMax: 14, photobookBlockInset: 0.4,
  photobookEdgePaper: '#f5f5f3', photobookEdgeLine: '#d4d4d2', photobookEdgeCover: '#e0e0de', photobookEdgeRough: 0.9,
  // The page edges as a stack of real sheets, as photobook edges look (paperEdgeMaps, drawn once
  // per collection from its id): photobookEdgeTexels texels a leaf across the edge (64 to 1024), the
  // 256-texel width repeating every photobookEdgeTile mm along it. Each leaf is up to
  // photobookEdgeSpacing thicker or thinner, photobookEdgeTone lighter or darker, its hairlines wavering
  // photobookEdgeWobble of a leaf along the edge, with fibres of photobookEdgeGrain. Relief (a normal
  // map at photobookEdgeRelief): each leaf stands up to photobookEdgeStagger mm proud or back, and each
  // signature of photobookEdgeSignature leaves (16 pages) photobookEdgeSignatureStagger mm; between
  // leaves a groove photobookEdgeGroove mm deep and photobookEdgeGrooveWidth of a leaf wide, between
  // signatures photobookEdgeSignatureGroove times that and photobookEdgeSignatureShade darker. The
  // fore-edge bows: its ends draw in photobookEdgeBow mm (pressed at the spine), its corners rounded
  // photobookEdgeCorner mm; both stay inside photobookBlockInset, so the block keeps its bounds.
  photobookEdgeTexels: 8, photobookEdgeTile: 40, photobookEdgeSpacing: 0.25, photobookEdgeTone: 0.035, photobookEdgeWobble: 0.25, photobookEdgeGrain: 0.03,
  photobookEdgeRelief: 0.6, photobookEdgeStagger: 0.02, photobookEdgeSignature: 8, photobookEdgeSignatureStagger: 0.03,
  photobookEdgeGroove: 0.03, photobookEdgeGrooveWidth: 0.2, photobookEdgeSignatureGroove: 1.6, photobookEdgeSignatureShade: 0.08,
  photobookEdgeBow: 0.25, photobookEdgeCorner: 1,
  printRough: 0.5, glare: 0.22, itemScale: 0.78,
  // A photobook still to come (soon), and the letter still to come, sits in the row in a glassine jacket (makeGlassine,
  // design/proximamente/02-papel-cristal.html): a milky sheet glassineGap mm off its covers, wrapped
  // round the spine and the fore-edge (glassineFore mm past the covers' edge) and glassineHead mm
  // past their head and foot, glassineColour at glassineOpacity, glowing glassineGlow in its own
  // tone, glassineRough rough. Seen edge-on and at its folds it turns opaque (glassineEdge), and
  // its crinkles (glassineCreases long fold lines and glassineWrinkles short faint ones, in relief
  // glassineRelief; along them the sheet is stress-whitened, between them glassineWhiten greyer and
  // more transparent) catch the light; the facets between them are shaded glassineFacets either way. Under it the printed cover and back page are drawn
  // soft once (veilPrint: shrunk to glassineBlur px and grown back, glassineSaturation of their
  // colour), not blurred each frame: their colours read through, not the image or the title.
  glassineGap: 0.35, glassineFore: 1.5, glassineHead: 1, glassineColour: '#f6f5f2', glassineOpacity: 0.62, glassineGlow: 0.25, glassineRough: 0.5,
  glassineEdge: 0.75, glassineCreases: 9, glassineWrinkles: 24, glassineWhiten: 0.35, glassineFacets: 0.08, glassineRelief: 1.6, glassineBlur: 24, glassineSaturation: 0.6,
  // Phones are screens narrowWidth px wide or less. On short landscape screens (shortHeight px tall
  // or less, a phone turned sideways) the wordmark is much shorter than the caption, so the picture
  // is raised rowRaiseShort px to leave the same gap above the front item as below it (setLens).
  narrowWidth: 650, shortHeight: 500, rowRaiseShort: 10,
  // The row, after a24.raviklaassens.com's: its unit and
  // camera are this scene's (60 mm makes the 120 mm photobook 2 units, its records' size; camera 4.4 away at
  // 40°), so its numbers carry over as they are. On desktop an arc, turned galleryRotX and
  // galleryRotY degrees (the diagonal) and scaled galleryScale: the photobook d places from the front
  // sits arcStep·d radians round, its sine times hGap·arcSpan across and depthGap·arcSpan·(1 − cos)
  // toward the camera in the row's space, turned back to the middle; the front one raised
  // frontRaise, the others smaller by inactiveStep a place down to inactiveScale. On phones
  // (narrowWidth px wide or less) the row keeps its turn but its places are square to the screen:
  // each place phoneStep across, phoneDrop down and phoneRecede back, the neighbours peeking at the screen's edges, the front
  // one phoneLeadScale and the others phoneSideScale (as on a24.raviklaassens.com: 1.5 and 0.6).
  galleryScale: 1.08, hGap: 2.3, depthGap: 1, arcStep: 0.35, arcSpan: 2.4, frontRaise: 0.06, galleryRotX: -30, galleryRotY: -30, inactiveScale: 0.8, inactiveStep: 0.12,
  phoneStep: 2.05, phoneDrop: 0.55, phoneRecede: 0.5, phoneLeadScale: 1.5, phoneSideScale: 0.6,
  // The row (its places and photobooks, not the open item or the reader) is rowScale larger, as
  // large as A24's records (about half the width at 1449 × 1278), its front photobook no taller than
  // rowFitHeight of the screen so the header and caption stay clear; on phones rowScaleNarrow, the
  // neighbours still peeking; not on short landscape screens.
  rowScale: 1.56, rowScaleNarrow: 0.88, rowFitHeight: 0.62,
  // Keep the near plane outside the scene but close enough to its objects to resolve paper
  // layers reliably. A 0.1 near plane wasted most depth precision in empty space by the camera.
  cameraDistance: 4.4, cameraFOV: 40, cameraNear: 1, exposure: 0.86, environmentIntensity: 1, fogColor: '#efefef',
  ambientIntensity: 0.25, keyIntensity: 0.75, keyColor: '#fff9e8', keyX: 3.5, keyY: -8, fillIntensity: 0.3, rimIntensity: 0.75, rimColor: '#499ff5', topStripIntensity: 1.9,
  // The photobook's shadow (its sun's, see photobookSun) has its edges softened over shadowSoft texels,
  // with LeafThrough's demo's depth and normal biases (shadowBias) against acne. The key light was
  // tried as the caster too: from below and to the right, its shadow fell where the paper hid it
  // and only hazed the cover with self-shadowing, and every lit material sampled a second map.
  shadowSoft: 3, shadowBias: [-0.0007, 0.002],
  hoverTiltStrength: 0.21, dragSensitivity: 0.95, dragVelocitySmoothing: 0.32, dragMaxVelocity: 0.5, friction: 0.89,
  maxSpinAngle: 180, resetDuration: 1.2, dragStartDistance: 5, snapDuration: 0.46,
  // A drag on the front item turns it over to its back when released past halfway, or when faster
  // than flipFlickVelocity (radians per frame); a touch held still on it for flipHoldTime s turns
  // it over too, or back (on touch a drag browses the row). It stays there until the gallery
  // moves.
  flipFlickVelocity: 0.07, flipDuration: 0.9, flipHoldTime: 0.45,
  flowLean: 0.055, flowLeanMax: 0.3, flowBank: 0.32, flowDip: 0.014, flowDipMax: 0.09,
  followTight: 15, followBase: 11, followFalloff: 1.15, followMin: 6.5, snapFreq: 9.5, snapDamping: 12,
  wipePush: 0.012, wipePushMax: 0.5, wipeSpin: 0.009, wipeSpinMax: 0.4, wipeMinSpeed: 9, pushDamping: 4.5, pushReturn: 3.4, pressDepth: 0.55, pressTilt: 1.5,
  // The intro (a24.raviklaassens.com's entry), with the energy ease (ease.glide): the front photobook
  // rises introRise from below and introBack from behind, turning from edge-on (introTurn degrees
  // round its upright) to face the camera as it grows (the ease has it at about 0.8 by a third of
  // the way, then 1), over introDuration s. The neighbours start introOthersDelay s in and take
  // introOthersDuration s, outward one by one (flightStaggerIn·min(d, flightStaggerMax)/
  // flightStaggerMax of the way each), growing from nothing and coming forward flightRecede. The
  // camera doesn't move. The front one's tween marks the intro's end, so playIntro clamps the
  // neighbours' to end by then (introOthersDelay + introOthersDuration ≤ introDuration).
  flightRecede: 2.2, flightStaggerIn: 0.28, flightStaggerMax: 4, flightPopScaleIn: 0.02, introDuration: 1.05,
  introOthersDelay: 0.1, introOthersDuration: 0.9, introRise: 1, introBack: 0.5, introTurn: 90,
  touchDragSpan: 1.8, touchFlickVelocity: 0.035,
  wheelNoiseFloor: 0.3, wheelStepThreshold: 6, wheelEventCap: 24, wheelEnvelopeTau: 550, wheelRiseFactor: 1.2, wheelTickGap: 34, wheelTickRatio: 1,
  wheelPauseGap: 130, wheelIdleReset: 150, wheelMinStepTick: 90, wheelMinStepFlick: 190, wheelSustainDelay: 480, wheelSustainRatio: 0.8,
  // bajoelencuadre: phones draw at their screen's density up to pixelRatioNarrow (at 1.5, a phone of
  // 3 showed the photos soft); a slow one still steps down (QUALITY).
  renderRadius: 5, revealRadius: 1, loadTimeout: 12000, artResolution: 1024, maxPixels: 8e6, pixelRatioNarrow: 3, pixelRatioWide: 2, slowFrame: 0.022, verySlowFrame: 0.04,
  // The photobook view: once the photobook has lifted photobookPanFrom of the way the row slides up
  // out of view by viewPanRise over viewPanFrom to viewPanUntil of a pan interval (viewPan), while
  // the camera's lens lengthens to viewFOV degrees (it backs off to keep the framing, setLens).
  // viewAmbient is added to the ambient light as the lens comes in, but the ambient light fades
  // with the gallery's lights (photobookLightIn), so it shows only briefly before the reader's lights.
  viewFOV: 18, viewAmbient: 0.9, viewPanFrom: 0.2, viewPanUntil: 0.7, viewPanRise: 4.4,
  // A jump to another view (the wordmark, the browser's Back, a pasted link) doesn't play the steps
  // in between: the photobook drops leaveDrop down out of view over leaveDuration seconds (the page
  // fades the gallery out meanwhile, and in again with the intro), then the intro plays into the new
  // view (show()). The items don't shrink back first: seen, that read as the gallery resetting.
  leaveDuration: 0.6, leaveDrop: 4.4,
  // The way out is a direct lift, as a photobook is picked up: straight from where the photobook lies
  // in the row to the reader, in one change of pose eased by a
  // smootherstep (photobookEase: 0 linear, 1 full): its place, its turn from the row's diagonal to
  // face the camera (cover first all the way, no flip), its size, and its height on screen. The
  // paper stays flat; the earlier sideways extraction (fed out from under holders and rolled
  // round a cylinder) was removed. The row pans away (viewPan) from photobookPanFrom.
  // It lands tipped back photobookTilt degrees from the camera's image plane (any tilt draws the
  // square page taller than wide under the camera's lens shift; 8 read 6% too tall, and tilted to
  // face the camera itself, 10%) and photobookRaise of the half-height up, as large as
  // its open spread fits: photobookFitWidth of the screen's width and photobookFitHeight of its
  // height (one page at a time on screens narrowWidth px wide or less, photobookFitPhone of the
  // width). It stays on the cover until a page is turned; the spread then glides to stay
  // centred as it opens and closes (photobookCentreFollow, a rate a second).
  readDuration: 2.4, unreadDuration: 1.9, photobookEase: 1, photobookPanFrom: 0.4,
  // bajoelencuadre, the paper alive in flight, all peaking midway: how far it arches toward the camera
  // (page widths), how far it swings about its height (radians) and leaps forward (scene units).
  photobookBow: 0.22, photobookSwing: 0.7, photobookLeap: 0.8,
  photobookTilt: 0, photobookRaise: 0.03,
  photobookFitWidth: 0.9, photobookFitHeight: 0.64, photobookMinFit: 0.45, photobookTopReserve: 220, photobookBottomReserve: 62, photobookTopReservePhone: 190, photobookBottomReservePhone: 66, photobookArrowRoom: 80, photobookCentreFollow: 7,
  // bajoelencuadre: on a phone the page nearly the screen's width (at 0.82 its photos read too
  // small), centred between the info table and the artist bar (get photobookRaise).
  photobookFitPhone: 0.96,
  // Use the same gently formed paper in the row, in flight and in the reader, so the lift never
  // inflates it into a new shape.
  photobookWrinkles: 0.055, photobookBulge: 0.22,
  // LeafThrough's gap between stacked sheets, in mm a sheet, so they sort by real depth (also from
  // behind) instead of meeting at the spine. Each draw widens it (stackLoft) so the sheets span the
  // paper block's thickness (photobookLeaf), in the row, in flight and open, whatever their number:
  // LeafThrough's piles either side of the spine then follow the reading. The bounds reach that much
  // further back from photobookFront, so the cover stays where it was.
  photobookSheetGap: 0.007,
  // bajoelencuadre: of a photobook's pages given as links (the artists list's), only those within
  // photobookPreload of the ones in view are loaded (LeafThrough frees the rest). The sheets keep
  // photobookSheetGap however many there are: drawn closer (to keep a hundred sheets as thin as
  // twenty), the inner sheets showed through the cover.
  photobookPreload: 6,
  // Picking an artist in the artists list, the photobook waits on its cover for the new first spread's
  // pages up to photobookSwapWait seconds before it opens on them.
  photobookSwapWait: 0.8, photobookCloseTurns: 3,
  // Closed (in the row and in flight), the sheets under the one facing the camera (the cover, or
  // the back page) draw in photobookTuck mm from their outer edges, inside the paper block's walls.
  // The cover bulges most, so in a tilted view the flatter sheets under it showed past its edges as
  // a broken white line. Open in the reader they are whole.
  photobookTuck: 1.5,
  // The photobook view's own light, as LeafThrough lights its own scene: a directional light from
  // photobookSunAt in the magazine's frame (LeafThrough's default for a spread), photobookSun strong,
  // coming in to photobookTravelSun over the photobookSunIn part of the way out (from the start, so
  // the lifting paper casts its shadow at once; from 0.3 it had none until it was
  // clear of the row) and to photobookSun over photobookLightIn, when the reader's fill comes in and
  // the gallery's lights and environment go. That part of the way ends while the paper still
  // moves: over the last 0.26 it went on after the paper had all but stopped (from 0.9 the paper
  // moved under a pixel a step), so the settled photobook was lit differently from the landing one. It casts the pages' shadows, on each other and on a floor
  // under them (photobookFloorShadow opacity, LeafThrough's default, for a spread as in the library),
  // within photobookShadowReach page widths of the spine (across, up and down) on a photobookShadowMap
  // px map. The floor's shadow fades in over photobookShadowIn s once the photobook has landed and the
  // pages answer, and out over photobookShadowOut s as the way back starts: in flight, high over the
  // floor, it was large and heavy, and switched on at the landing it read as a step. The floor lies
  // photobookFloorGap mm under the pages: with the gentle resting curve the shadow is a hairline along
  // the cover's right and lower edges (a photobook flat on a table casts no more); a wider gap would
  // move it out from under the paper.
  // Keep directional/hemisphere lighting for page turns. The gallery's fill lights and
  // environment fade out as the row leaves.
  photobookSun: 2, photobookTravelSun: 1.6, photobookSunIn: [0, 0.35], photobookShadeIn: [0.86, 1], photobookLightIn: [0.6, 0.86], photobookSunAt: [-3.5, 1.3, 4.1], photobookAmbient: 1.5, photobookAmbientSingle: 1.7,
  photobookAmbientSky: '#ffffff', photobookAmbientGround: '#a1aeaf', photobookSingleShadow: 0.4,
  photobookFloorShadow: 0.15, photobookShadowIn: 0.6, photobookShadowOut: 0.25, photobookFloorGap: 0.24, photobookShadowReach: [1.3, 0.9], photobookShadowMap: 2048,
  // bajoelencuadre, the row's other kinds (collection.json `kind`). The letter: a sheet letterWidth ×
  // letterHeight mm folded in three on two hinges, its folded panels letterFoldGap mm apart, on
  // letterPaper glowing letterGlow in its own tone (lit alone it read grey beside the photobooks). Opened, it lifts from the row to the middle of the screen on the photobook's ease
  // over letterDuration s (letterCloseDuration back), the row panning away as for the photobook, and
  // unfolds from letterUnfoldFrom of the way, the outer panel first; it lands as large as fits
  // letterFit of the screen's width and height (letterFitPhone of the width on phones).
  letterWidth: 198, letterHeight: 140, letterFoldGap: 0.4, letterPaper: '#f6f5f1', letterGlow: 0.6, letterDuration: 1.8, letterCloseDuration: 1.5, letterUnfoldFrom: 0.4,
  letterFit: [0.8, 0.6], letterFitPhone: 0.94,
  // The desktop picture frame (about-frame): black, frameWidth × frameHeight mm, its moulding
  // frameBorder wide and frameDepth deep, on a strut frameStrutAngle degrees out from its back.
  // Opening /about from it, the camera goes frameZoom of the way to it over frameZoomDuration s, and
  // back as the page closes (no zoom with reduced motion).
  frameWidth: 100, frameHeight: 130, frameBorder: 11, frameDepth: 12, frameColour: '#151515', frameStrutAngle: 22, frameZoom: 0.6, frameZoomDuration: 1.1,
} as const;

// busy: the view is changing (see
// viewBusy), when nothing that would change it again works. reading: the photobook view is wanted (from openPhotobook() until closePhotobook());
// photobookOut: the photobook is out of the row (until it is back on its mount); overPage: the side of the
// photobook's spine the pointer is over, on its pages ('prev' left, where a click turns back, 'next'
// right), or null. The letter counts as a photobook for reading and photobookOut; letter: it has
// landed unfolded, so the page shows its poem over it.
export type PageSide = 'prev' | 'next';
export interface PointerState { hovered: number; active: number; opened: number; dragging: boolean; busy: boolean; reading: boolean; photobookOut: boolean; overPage: PageSide | null; letter: boolean }

export interface SceneOptions {
  onProgress?: (loaded: number, total: number) => void;
  onReady?: () => void;
  onPointer?: (state: PointerState) => void;
  // The inside pages of item `index`'s photobook (the scene adds its cover and back page), and which
  // of them show once it is out: the first and last visible page and how many there are.
  // bajoelencuadre: single, for a phone's one page at a time (a photobook can be laid out for it).
  photobookPages?: (index: number, single: boolean) => Promise<PageSource[]>;
  // loops: whether the last page turns too, back onto the cover (see photobookLayout).
  onPage?: (first: number, last: number, count: number, loops: boolean) => void;
  fogColor?: string;
  // The item in front when the gallery first appears, and whether it is already open then (both from
  // the page's URL).
  startIndex?: number;
  openOnReveal?: boolean;
  // Also from the URL: the open item's photobook is already out.
  readOnReveal?: boolean;
  // The front item is the picture frame (kind about-frame) and was opened: the page shows /about.
  onAbout?: () => void;
}

type Easing = (t: number) => number;

// A running tween: eases each property in `to` on `target` from its value when the tween starts.
interface Tween<K extends string = string> {
  target: Record<K, number>;
  to: Record<K, number>;
  from: Record<K, number> | null;
  duration: number;
  easing: Easing;
  onComplete?: (() => void) | null;
  time: number;
}

// Spring offsets and velocities from a swipe or a press (see swipe, pressItem and layout).
interface Push {
  pushX: number; pushY: number; pushZ: number; pushVX: number; pushVY: number; pushVZ: number;
  pushRotX: number; pushRotY: number; pushRotVX: number; pushRotVY: number;
}

type PrintPart = 'cover' | 'photobookBack';

interface RowItem extends Push {
  group: THREE.Group;
  spin: THREE.Group;
  photobook: THREE.Mesh;
  pick: THREE.Mesh;
  prints: Record<PrintPart, THREE.MeshStandardMaterial>;
  photobookModel: LeafThroughObject;
  // The walls of the closed photobook's paper block (makePaperBlock), its thickness in mm, and the
  // depth of the bounds that hold it and the cover's bulge, in mm.
  paperBlock: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
  paperThickness: number;
  photobookDepth: number;
  // bajoelencuadre: 0 to 1, how far the photobook's pages show their photos as the files are,
  // without the scene's light, tone mapping, show-through or grain (withTrueColour).
  trueColour: { value: number };
  // 0 to 1, how much of the paper's shading (its bend, the turning sheets' shadows) shows over the
  // photos: none in the row and on the way out, all of it once the photobook is open in the reader.
  trueShade: { value: number };
  photobookSources: PageSource[];
  // The inside pages' textures, made and uploaded by the gallery (loadPhotobook), freed with the item.
  photobookTextures: THREE.Texture[];
  photobookReady: boolean;
  photobookLoaded: boolean;
  // Whether the cover is the collection's artwork rather than the stand-in, and whether it is its
  // small first copy, with the full size still to come (sharpenArt).
  artLoaded: boolean;
  artSmall: boolean;
  // Whether the photobook's back page has been asked for (loadPhotobookBack).
  backLoaded: boolean;
  // How far the sheets under the outer one are tucked in, 0 to 1 (see photobookTuck).
  photobookTuck: { value: number };
  // How far the paper arches in flight (BOW_GLSL).
  photobookBow: { value: number };
  // LeafThrough's gap between the sheets, in mm, and how many times wider it draws, so the sheets
  // span the paper block (see C.photobookSheetGap).
  sheetGap: number;
  stackLoft: { value: number };
  disposed: boolean;
  hover: number;
  spinX: number;
  spinY: number;
  spinRest: number;
  resetTween: Tween | null;
  placed: boolean;
  // Where the photobook rests on the spin group, to put it back after reading.
  photobookRest: THREE.Matrix4;
  // bajoelencuadre: a letter or the picture frame in place of the photobook (kind), on the spin
  // group; the photobook is then hidden and never opens.
  letter: Letter | null;
  frame: Frame | null;
  // The glassine jacket round a photobook still to come (makeGlassine), on its bounds, or round the
  // letter still to come, on its sheet; null otherwise.
  glassine: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null;
}

interface Letter { sheet: THREE.Group; left: THREE.Group; right: THREE.Group }
interface Frame { group: THREE.Group; photo: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> }

type SharedResources = ReturnType<typeof makeSharedResources>;

// A pointer held down on the stage, from pointerdown until it is released or cancelled.
interface Press {
  id: number;
  touch: boolean;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  locked: boolean;
  spinVelocity: number;
  grabbed: number;
  // The timer for a touch held still on the front item (holdFlip), and whether it turned the item.
  hold: number;
  held: boolean;
}

interface WheelState {
  timer: number;
  armed: boolean;
  rising: boolean;
  total: number;
  direction: number;
  envelope: number;
  peak: number;
  count: number;
  stepTime: number;
  lastTime: number;
  hasLast: boolean;
}

interface FrameStats { awake: number; total: number; count: number; area: number; dpr: number }

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// Millimetres to scene units.
const MM = 1 / 60;

// How far the camera sits for a field of view of `fov` degrees, framing the z = 0 plane as the
// gallery's camera does.
const lensDistance = (fov: number) => (C.cameraDistance * Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2))) / Math.tan(THREE.MathUtils.degToRad(fov / 2));

// Preserve the intended projected page height under the reader's camera.
// Solve the perspective projection of the tilted page's two vertical endpoints for its size.
function photobookReadingSize(page: number, cameraY: number, distance: number, pitch: number, readY?: number, raise: number = C.photobookRaise) {
  const baseTan = Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2));
  const y = baseTan * C.cameraDistance * raise;
  const basePitch = THREE.MathUtils.degToRad(C.photobookTilt);
  const h = page / 2, z = h * Math.sin(basePitch);
  const height = 2 * h * (C.cameraDistance * Math.cos(basePitch) - y * Math.sin(basePitch))
    / ((C.cameraDistance ** 2 - z ** 2) * baseTan);
  const focal = distance / (C.cameraDistance * baseTan);
  const a = focal * (distance * Math.cos(pitch) + (cameraY - (readY ?? y)) * Math.sin(pitch));
  const b = height * Math.sin(pitch) * distance;
  return 2 * height * distance ** 2 / (a + Math.sqrt(a * a + b * b));
}

// The longest step a frame takes, in seconds, and the most the motion catches up after the page
// was hidden (renderFrame).
const MAX_STEP = 0.05;
const CATCH_UP = 10;

// Reused by updatePhotobook every frame.
const TUCK_SCRATCH = { point: new THREE.Vector3(), matrix: new THREE.Matrix4() };
// Reused by publishBottom, and by the letter and the frame's zoom.
const BOTTOM_POINT = new THREE.Vector3();
const FACING_CAMERA = new THREE.Quaternion();
const ZOOM_POINT = new THREE.Vector3();
const PHOTOBOOK_SCRATCH = {
  restPosition: new THREE.Vector3(), restQuaternion: new THREE.Quaternion(), restScale: new THREE.Vector3(),
  readPosition: new THREE.Vector3(), readQuaternion: new THREE.Quaternion(),
  matrix: new THREE.Matrix4(), axis: new THREE.Vector3(), tilt: new THREE.Vector3(1, 0, 0),
  heading: new THREE.Vector3(), swing: new THREE.Quaternion(), ray: new THREE.Ray(),
};

// Pixel ratio multipliers, stepped down while frames keep running long.
const QUALITY = [1, 0.85, 0.7, 0.55];

function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  const ax = 3 * x1 - 3 * x2 + 1, bx = 3 * x2 - 6 * x1, cx = 3 * x1;
  const ay = 3 * y1 - 3 * y2 + 1, by = 3 * y2 - 6 * y1, cy = 3 * y1;
  return (x: number) => {
    if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
    let t = x;
    for (let n = 0; n < 8; n++) {
      const error = ((ax * t + bx) * t + cx) * t - x;
      const slope = (3 * ax * t + 2 * bx) * t + cx;
      if (Math.abs(error) < 1e-6 || Math.abs(slope) < 1e-6) break;
      t = clamp(t - error / slope, 0, 1);
    }
    return ((ay * t + by) * t + cy) * t;
  };
}

const ease: Record<'glide' | 'linear' | 'power3In' | 'power3Out' | 'power3InOut', Easing> = {
  glide: cubicBezier(0.32, 0.72, 0, 1),
  linear: (t) => t,
  power3In: (t) => t ** 3,
  power3Out: (t) => 1 - (1 - t) ** 3,
  power3InOut: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
};

function motionFor(source: string, distance: number): { duration: number; ease: Easing; kick: number } {
  const duration = C.snapDuration;
  if (source === 'wheel') return { duration: duration + 0.05, ease: ease.glide, kick: 2.5 };
  if (source === 'key') return { duration: Math.min(0.6, duration - 0.04 + distance * 0.05), ease: ease.glide, kick: 4 };
  if (source === 'click') return { duration: clamp(0.45 + distance * 0.11, duration, 1.05), ease: ease.glide, kick: Math.min(5, distance * 1.4) };
  if (source === 'flick') return { duration: duration + 0.1, ease: ease.glide, kick: 0 };
  return { duration, ease: ease.power3Out, kick: 0 };
}

// Keeps a dragged item from spinning freely past roughly half a turn in the same direction.
function softSpin(angle: number, delta: number) {
  const limit = THREE.MathUtils.degToRad(C.maxSpinAngle);
  const over = Math.max(0, Math.abs(angle) - limit * 0.8) / limit;
  const resistance = 1 / (1 + over * over * 14);
  return angle + delta * (Math.sign(delta) === Math.sign(angle) || angle === 0 ? resistance : 1);
}

// Dark studio environment with soft horizontal light strips for the reflections.
function makeEnvironmentCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  // A new canvas has no other context, so a 2D one is always available (here and below).
  const ctx = canvas.getContext('2d')!;
  const background = ctx.createLinearGradient(0, 0, 0, 512);
  background.addColorStop(0, '#25282f');
  background.addColorStop(0.5, '#0e0f13');
  background.addColorStop(1, '#020203');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 1024, 512);
  [[0.14, 0.07, 1], [0.4, 0.049, 0.6], [0.26, 0.077, 0.85], [0.62, 0.035, 0.35]].forEach(([center, height, strength]) => {
    const strip = ctx.createLinearGradient(0, 512 * (center - height), 0, 512 * (center + height));
    strip.addColorStop(0, 'rgba(255,255,255,0)');
    strip.addColorStop(0.5, `rgba(255,255,255,${Math.max(0.1, 0.85 * strength)})`);
    strip.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = strip;
    ctx.fillRect(0, 512 * (center - height), 1024, 512 * height * 2);
  });
  return canvas;
}

// three.js's soft (PCF) shadows read the depth map through the GPU's depth comparison
// (sampler2DShadow), which iOS Safari gets wrong: every lookup came back in shadow, so the
// photobook's paper was shaded all over in flight and lightened in one frame as a phone's reader
// eased the shadow to photobookSingleShadow. The renderer uses three's basic shadows, which read the
// depth themselves, and each material that takes the photobook's shadow does PCF's soft lookup in its
// own shader with LeafThrough's withSoftBasicShadows, as the photobook's paper does. False if that
// can't soften this three.js's basic shadows, leaving PCF.
const SHADOW_INCLUDE = '#include <shadowmap_pars_fragment>';
const softBasicShadows = withSoftBasicShadows(SHADOW_INCLUDE) !== SHADOW_INCLUDE;

// bajoelencuadre: the light's reflection, as on A24's lacquered records: a soft strip and a fainter
// one, placed on the reflected ray, so they sweep the surface as it tilts and rest just off it.
const carouselGlare = { value: 1 };
const GLARE = `
uniform float uCarouselGlare;
float glareAt(vec3 normal, vec3 toCamera) {
  vec3 r = reflect(-normalize(toCamera), normalize(normal));
  float d = dot(r.xy, vec2(0.6, 0.8));
  return uCarouselGlare * ${C.glare.toFixed(3)} * (exp(-pow((d - 0.3) / 0.13, 2.0)) + 0.45 * exp(-pow((d + 0.36) / 0.07, 2.0)));
}
`;

// Adds it to a lit material's shader (MeshStandardMaterial's), screened over the surface's colour.
function withGlare(shader: Parameters<THREE.Material['onBeforeCompile']>[0]) {
  shader.uniforms.uCarouselGlare = carouselGlare;
  shader.fragmentShader = GLARE + shader.fragmentShader.replace('#include <dithering_fragment>',
    '#include <dithering_fragment>\n  gl_FragColor.rgb += (1.0 - gl_FragColor.rgb) * glareAt(normal, vViewPosition);');
}

// The frame's glass: only the reflection, added over the picture, which keeps its own colours.
function makeGlass(geometry: THREE.BufferGeometry) {
  return new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2,
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }`,
    uniforms: { uCarouselGlare: carouselGlare },
    fragmentShader: `varying vec3 vN; varying vec3 vV; ${GLARE}
      void main() { gl_FragColor = vec4(vec3(1.0), glareAt(vN, vV)); }`,
  }));
}

// Gives a material that takes the photobook's shadow the soft lookup above. Chains onto any
// onBeforeCompile the material already has.
function withSoftShadows<T extends THREE.Material>(material: T): T {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  material.customProgramCacheKey = () => `${key.call(material)}-soft-shadows`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.fragmentShader = withSoftBasicShadows(shader.fragmentShader);
  };
  return material;
}

// A stable 0 to 1 value per collection, so each keeps its own generated art.
function seedFrom(text: string | number) {
  let hash = 2166136261;
  for (const char of String(text)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967295;
}

// The photobooks' paper grain starts empty: a worker generates it (procedural.ts) and
// fillProcedural puts it in.
function makeSharedResources(renderer: THREE.WebGLRenderer) {
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const geometries = {
    pick: new THREE.PlaneGeometry(C.pickWidth * MM, C.pickHeight * MM),
  };
  const materials = {
    pick: new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide, depthWrite: false }),
  };
  // The paper grain every photobook shares (makeRowItem); LeafThrough wraps it in a texture of its own.
  const grain = document.createElement('canvas');
  // The grain's one size: the worker makes it (proceduralParams) and fillProcedural draws it at this.
  grain.width = grain.height = GRAIN_SIZE;
  return { geometries, materials, anisotropy, grain };
}

// The parameters the procedural grain depends on, for the worker.
function proceduralParams(shared: SharedResources): ProceduralParams {
  return { grainSize: shared.grain.width };
}

// Generates the maps in a worker (procedural.worker.ts), or on this thread where that fails.
function generateInWorker(params: ProceduralParams) {
  return new Promise<ProceduralMaps>((resolve) => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./procedural.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      worker = null;
    }
    if (!worker) return resolve(generateProcedural(params));
    const fallback = () => {
      worker.terminate();
      resolve(generateProcedural(params));
    };
    worker.onmessage = (event: MessageEvent<ProceduralMaps>) => {
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = fallback;
    worker.onmessageerror = fallback;
    worker.postMessage(params);
  });
}

// Puts the generated paper grain into its canvas.
function fillProcedural(shared: SharedResources, maps: ProceduralMaps) {
  shared.grain.getContext('2d')!.putImageData(new ImageData(maps.grain, shared.grain.width, shared.grain.height), 0, 0);
}

// A 2 × 2 canvas of one colour: the stand-in for artwork that hasn't come.
function makeColourCanvas(colour: string) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 2, height: 2 });
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 2, 2);
  return canvas;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, startSize: number, minSize = 42) {
  let size = startSize;
  do {
    ctx.font = `500 ${size}px Georgia, serif`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 4;
  } while (size > minSize);
  return size;
}

function makeFallbackArt(collection: Collection, index: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const background = ctx.createLinearGradient(0, 0, 1024, 1024);
  background.addColorStop(0, collection.accent || '#dcc5a2');
  background.addColorStop(1, collection.color || '#3b3a36');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 1024, 1024);

  const motif = collection.motif || 'rings';
  ctx.save();
  if (motif === 'sun') {
    const glow = ctx.createRadialGradient(575, 420, 0, 575, 420, 490);
    glow.addColorStop(0, 'rgba(255,247,209,.9)');
    glow.addColorStop(0.38, 'rgba(255,217,154,.46)');
    glow.addColorStop(1, 'rgba(255,217,154,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.fillStyle = 'rgba(255,242,208,.72)';
    ctx.beginPath(); ctx.arc(580, 405, 235, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = collection.color || '#3b3a36';
    ctx.beginPath(); ctx.moveTo(0, 755); ctx.bezierCurveTo(280, 550, 550, 920, 1024, 645); ctx.lineTo(1024, 1024); ctx.lineTo(0, 1024); ctx.fill();
  } else if (motif === 'waves') {
    for (let n = 0; n < 14; n++) {
      ctx.beginPath();
      ctx.moveTo(-100, 235 + n * 58);
      ctx.bezierCurveTo(240, 35 + n * 55, 655, 530 + n * 25, 1125, 170 + n * 61);
      ctx.lineWidth = n % 3 === 0 ? 8 : 3;
      ctx.strokeStyle = `rgba(227,239,235,${0.08 + n * 0.02})`;
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(1,16,29,.34)';
    ctx.fillRect(0, 645, 1024, 379);
  } else if (motif === 'arches') {
    for (let n = 0; n < 7; n++) {
      ctx.beginPath();
      ctx.arc(520, 905, 115 + n * 108, Math.PI, 0);
      ctx.lineWidth = 68;
      ctx.strokeStyle = n % 2 ? 'rgba(255,225,184,.28)' : 'rgba(74,37,32,.26)';
      ctx.stroke();
    }
  } else if (motif === 'rings') {
    for (let n = 0; n < 18; n++) {
      ctx.beginPath();
      ctx.ellipse(525, 445, 90 + n * 43, 28 + n * 32, -0.36, 0, Math.PI * 2);
      ctx.lineWidth = n % 4 === 0 ? 10 : 3;
      ctx.strokeStyle = `rgba(238,229,193,${0.2 + n * 0.019})`;
      ctx.stroke();
    }
  } else if (motif === 'lines') {
    for (let n = -8; n < 24; n++) {
      ctx.beginPath();
      ctx.moveTo(n * 86 - 220, -100);
      ctx.lineTo(n * 86 + 270, 1124);
      ctx.lineWidth = n % 4 === 0 ? 28 : 7;
      ctx.strokeStyle = n % 4 === 0 ? 'rgba(55,48,42,.38)' : 'rgba(55,48,42,.13)';
      ctx.stroke();
    }
  } else {
    for (let n = 0; n < 72; n++) {
      const x = (n * 319) % 1024;
      const y = (n * 557) % 1024;
      const radius = n % 9 === 0 ? 5 : 2;
      ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,234,187,${0.22 + (n % 5) * 0.11})`;
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(239,206,151,.42)';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.ellipse(500, 440, 380, 195, -0.55, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();

  const veil = ctx.createLinearGradient(0, 580, 0, 1024);
  veil.addColorStop(0, 'rgba(0,0,0,0)');
  veil.addColorStop(1, 'rgba(0,0,0,.42)');
  ctx.fillStyle = veil;
  ctx.fillRect(0, 570, 1024, 454);
  ctx.fillStyle = 'rgba(255,255,255,.88)';
  ctx.font = '500 22px Arial, sans-serif';
  ctx.letterSpacing = '8px';
  ctx.fillText((collection.artist || '').toUpperCase(), 105, 120);
  ctx.letterSpacing = '0px';
  fitText(ctx, shownTitle(collection).toUpperCase(), 720, 88);
  const words = shownTitle(collection).toUpperCase().split(' ');
  let lines = [''];
  for (const word of words) {
    const candidate = `${lines.at(-1)} ${word}`.trim();
    if (ctx.measureText(candidate).width > 715 && lines.at(-1)) lines.push(word);
    else lines[lines.length - 1] = candidate;
  }
  lines = lines.slice(0, 3);
  lines.forEach((line, lineIndex) => ctx.fillText(line, 105, 795 + lineIndex * 93));
  ctx.font = '500 22px Arial, sans-serif';
  ctx.fillText(`${collection.year || ''}     /     ${String(index + 1).padStart(2, '0')}`, 108, 968);

  // A little print texture keeps the generated sample artwork from feeling flat.
  for (let n = 0; n < 2300; n++) {
    const x = (n * 73.71) % 1024;
    const y = (n * 129.43) % 1024;
    ctx.fillStyle = n % 2 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.045)';
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  return canvas;
}

// A photobook page from an image, cropped to fill the square.
function makeSquareCanvas(image: HTMLImageElement, side?: 'left' | 'right') {
  const size = C.artResolution;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const crop = Math.min(width, height);
  const x = side === 'left' ? 0 : side === 'right' ? width - crop : (width - crop) / 2;
  canvas.getContext('2d')!.drawImage(image, x, (height - crop) / 2, crop, crop, 0, 0, size, size);
  return canvas;
}

// bajoelencuadre: a collection still to come keeps its name hidden. Its printed cover and back page
// (public/collections/<id>/) carry the title, so it is painted over in the paper's own tone, sampled
// from the print, and left blank; the rest of the design stays.
// The bands are the title's in those files (cover: bottom-aligned above «PRÓXIMAMENTE», up to two
// lines; back: one centred line above the site's name).
// Measured from public/collections/collection-02…06/cover.webp and photobook-back.webp (one layout for all
// five), in shares of the square: where the paper tone is sampled, the band painted over (x, y,
// width, height). New art with another layout needs them measured again.
const SOON_TITLE = {
  paperAt: [0.5, 0.3],
  cover: { band: [0.07, 0.52, 0.9, 0.29] },
  photobookBack: { band: [0, 0.78, 1, 0.077] },
} as const;
function hideSoonTitle(canvas: HTMLCanvasElement, part: PrintPart) {
  const size = canvas.width;
  const [x, y, width, height] = SOON_TITLE[part].band;
  const ctx = canvas.getContext('2d')!;
  const [r, g, b] = ctx.getImageData(size * SOON_TITLE.paperAt[0], size * SOON_TITLE.paperAt[1], 1, 1).data;
  ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  ctx.fillRect(size * x, size * y, size * width, size * height);
  return canvas;
}

// A plain back page for photobooks without a scan: the collection colour, the artist name small at the foot.
function makePhotobookBackCanvas(collection: Collection) {
  const size = C.artResolution;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = collection.color || '#3b3a36';
  ctx.fillRect(0, 0, size, size);
  const shade = ctx.createLinearGradient(0, 0, size, size);
  shade.addColorStop(0, 'rgba(255,255,255,.08)');
  shade.addColorStop(1, 'rgba(0,0,0,.3)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = collection.accent || '#dcc5a2';
  ctx.font = '500 20px Arial, sans-serif';
  ctx.letterSpacing = '8px';
  ctx.textAlign = 'center';
  ctx.fillText((collection.artist || '').toUpperCase(), size / 2, size - 90);
  return canvas;
}

// The photobook view's row pan, lens and easing while the row is visible.
function viewPan(t: number) {
  return ease.power3InOut(clamp((t - C.viewPanFrom) / (C.viewPanUntil - C.viewPanFrom), 0, 1));
}

function photobookEase(t: number) {
  // Zero velocity and acceleration at both ends: one continuous move, easing out of the row and
  // into the landing.
  const eased = t * t * t * (t * (t * 6 - 15) + 10);
  return t + (eased - t) * C.photobookEase;
}

// LeafThrough's deform hook: it forms each sheet (and its pile gap), then hands us the point in
// page units. Closed, a sheet under the outer one draws in from its outer edges (photobookTuck); the
// spine stays where it is. It applies to the colour and shadow passes alike.
// The arch of the flight: across the page, with the fore-edge corners twisting opposite ways. Shared
// by the sheets and the paper block's walls.
const BOW_GLSL = `
uniform float photobookBow;
float bowAt(vec2 p) { return photobookBow * (sin(3.14159265 * clamp(p.x, 0.0, 1.0)) + 1.2 * p.x * p.x * p.y); }`;

function photobookDeform(tuck: THREE.IUniform<number>, bow: THREE.IUniform<number>): PaperDeform {
  return {
    uniforms: { photobookTuck: tuck, photobookBow: bow },
    glsl: `
uniform float photobookTuck;
${BOW_GLSL}
vec3 deformSheet(vec3 p, vec2 uv) {
  p.xy *= 1.0 - photobookTuck * vec2(${C.photobookTuck / C.photobookSize}, ${2 * C.photobookTuck / C.photobookSize});
  p.z += bowAt(p.xy);
  return p;
}`,
  };
}

// The page object's place inside the photobook's bounds: a page (120 mm) to its unit, the cover's
// spine edge at the bounds' left and its pages at their back face. The paper block's walls lie
// in the same frame.
function seatInPhotobook(item: Pick<RowItem, 'photobookModel' | 'paperBlock' | 'photobookDepth'>) {
  for (const part of [item.photobookModel, item.paperBlock]) {
    part.position.set(-C.photobookSize * MM / 2, 0, -item.photobookDepth * MM / 2);
    part.quaternion.identity();
    part.scale.setScalar(C.photobookSize * MM);
  }
}

// LeafThrough 0.1.8's resting bulge across a sheet at x (its sheetRestingLift, 0 at the spine to 1
// at the edge), in page widths before paper.bulge and the sheet's place in the stack: the cover's
// is 1, the back page's BACK_LIFT. The paper block's walls follow it to meet both covers.
// Hand-copied from that version (the library doesn't export it): after an upgrade, compare its
// sheetRestingLift and the back page's lift with these, then bump RESTING_LIFT_VERSION. The dev
// server warns when the installed version differs.
const BACK_LIFT = 0.31;
const RESTING_LIFT_VERSION = '0.1.8';
if (import.meta.env.DEV) {
  void import('leafthrough/package.json?raw').then(({ default: raw }) => {
    const { version } = JSON.parse(raw) as { version: string };
    if (version !== RESTING_LIFT_VERSION) console.warn(`LeafThrough ${version}: restingLift and BACK_LIFT (scene.ts) copy ${RESTING_LIFT_VERSION}'s resting bulge; check them`);
  }).catch((error: unknown) => console.warn('LeafThrough version check failed', error));
}
function restingLift(x: number) {
  const smooth = (from: number, to: number) => {
    const t = clamp((x - from) / (to - from), 0, 1);
    return t * t * (3 - 2 * t);
  };
  if (x <= 0.14) return 0.04 * Math.sin((Math.max(0, x) / 0.14) * Math.PI / 2);
  if (x <= 0.58) return 0.04 - 0.005 * smooth(0.14, 0.58);
  if (x <= 0.72) return 0.035 + 0.005 * smooth(0.58, 0.72);
  return 0.04 - 0.01 * (1 - Math.cos(((x - 0.72) / 0.28) * Math.PI / 2));
}

// The paper block's page edges for a collection `thickness` mm thick: a colour canvas and a normal map
// from the same leaves (see C.photobookEdge*), row 0 the cover's side. Drawn once per collection and
// thickness, the same every time (seeded by its id); the walls repeat them along their length.
// shortcut: never cleared, one pair of canvases per collection and thickness, fine for the fixed
// gallery; clear it in setCollections if collections ever swap in one page.
const EDGE_MAPS = new Map<string, { map: HTMLCanvasElement; normal: HTMLCanvasElement }>();
function paperEdgeMaps(collection: Collection, thickness: number) {
  const key = `${collection.id}:${thickness}`;
  const cached = EDGE_MAPS.get(key);
  if (cached) return cached;
  let seed = Math.floor(seedFrom(`${collection.id}:edge`) * 4294967295);
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const spread = () => 2 * random() - 1;
  const leaves = Math.ceil(boundPageCount(collection) / 2);
  // The texture's height: photobookEdgeTexels rows for each leaf's worth of the thickness, kept to 64..1024 rows.
  const width = 256, height = clamp(Math.ceil((C.photobookEdgeTexels * thickness) / C.photobookLeaf), 64, 1024);
  const cover = Math.max(2, Math.round((height * C.photobookCoverBoard) / thickness));
  // Each leaf: its share of the paper's rows, tone and how far it stands proud (mm); each line
  // between leaves (0 and leaves are the covers'): its place, waver, strength and whether it
  // parts two signatures. A waver runs whole cycles (1 to 3) across the 256 texels, so the tile
  // repeats seamlessly; a hairline's strength is 0.45 to 1 (none fainter than about half).
  const share = Array.from({ length: leaves }, () => 1 + C.photobookEdgeSpacing * spread());
  const total = share.reduce((sum, value) => sum + value, 0);
  const tone = share.map(() => C.photobookEdgeTone * spread());
  const signatureOffset = Array.from({ length: Math.ceil(leaves / C.photobookEdgeSignature) }, () => C.photobookEdgeSignatureStagger * spread());
  const offset = share.map((_, leaf) => signatureOffset[Math.floor(leaf / C.photobookEdgeSignature)] + C.photobookEdgeStagger * spread());
  const leafRows = (height - 2 * cover) / leaves;
  const lines = Array.from({ length: leaves + 1 }, (_, line) => {
    const inner = line > 0 && line < leaves;
    return {
      at: cover + ((height - 2 * cover) * share.slice(0, line).reduce((sum, value) => sum + value, 0)) / total,
      waver: inner ? C.photobookEdgeWobble * leafRows * random() : 0,
      cycles: 1 + Math.floor(random() * 3),
      phase: random(),
      strength: 0.45 + 0.55 * random(),
      signature: inner && line % C.photobookEdgeSignature === 0,
    };
  });
  const streak = Float32Array.from({ length: height }, () => spread());
  const heights = new Float32Array(width * height);
  const colour = new Uint8ClampedArray(width * height * 4);
  const rgb = (hex: string) => [16, 8, 0].map((shift) => (parseInt(hex.slice(1), 16) >> shift) & 255);
  const [paper, hairline, board] = [rgb(C.photobookEdgePaper), rgb(C.photobookEdgeLine), rgb(C.photobookEdgeCover)];
  const place = new Float32Array(leaves + 1);
  for (let x = 0; x < width; x++) {
    lines.forEach((line, i) => { place[i] = line.at + line.waver * Math.sin(2 * Math.PI * (line.cycles * x / width + line.phase)); });
    let leaf = 0;
    for (let y = 0; y < height; y++) {
      const at = y + 0.5;
      while (leaf < leaves - 1 && at >= place[leaf + 1]) leaf++;
      const nearest = at - place[leaf] < place[leaf + 1] - at ? leaf : leaf + 1;
      const line = lines[nearest], deeper = line.signature ? C.photobookEdgeSignatureGroove : 1;
      const groove = Math.exp(-(((at - place[nearest]) / (C.photobookEdgeGrooveWidth * leafRows * deeper)) ** 2));
      // photobookEdgeStagger also scales the fibre grain's relief (below), not only the leaves' offsets.
      const grain = C.photobookEdgeGrain * (0.5 * streak[y] + spread());
      const onCover = at < place[0] || at >= place[leaves];
      heights[y * width + x] = (onCover ? 0 : offset[leaf]) - C.photobookEdgeGroove * deeper * groove + grain * C.photobookEdgeStagger;
      const weight = Math.min(1, groove * line.strength * deeper);
      const shade = 1 + (onCover ? 0 : tone[leaf]) + grain - (line.signature ? C.photobookEdgeSignatureShade * groove : 0);
      const base = onCover ? board : paper, pixel = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) colour[pixel + channel] = (base[channel] + (hairline[channel] - base[channel]) * weight) * shade;
      colour[pixel + 3] = 255;
    }
  }
  // The normal map: the heights' slopes in mm a mm, along the edge (wrapping, as the texture
  // repeats) and across it (row 0 is up the texture, so its slope is down the rows).
  const normal = new Uint8ClampedArray(width * height * 4);
  const alongMm = C.photobookEdgeTile / width, acrossMm = thickness / height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const h = (column: number, row: number) => heights[clamp(row, 0, height - 1) * width + ((column + width) % width)];
      const nx = -(h(x + 1, y) - h(x - 1, y)) / (2 * alongMm), ny = (h(x, y + 1) - h(x, y - 1)) / (2 * acrossMm);
      const length = Math.hypot(nx, ny, 1), pixel = (y * width + x) * 4;
      normal[pixel] = (nx / length * 0.5 + 0.5) * 255;
      normal[pixel + 1] = (ny / length * 0.5 + 0.5) * 255;
      normal[pixel + 2] = (1 / length * 0.5 + 0.5) * 255;
      normal[pixel + 3] = 255;
    }
  }
  const canvasOf = (pixels: Uint8ClampedArray<ArrayBuffer>) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    canvas.getContext('2d')?.putImageData(new ImageData(pixels, width, height), 0, 0);
    return canvas;
  };
  const maps = { map: canvasOf(colour), normal: canvasOf(normal) };
  EDGE_MAPS.set(key, maps);
  return maps;
}

// The paper block between a closed photobook's covers, `thickness` mm, in the page object's frame (a
// page 1 wide, the spine up the y axis, the back page on z = 0): its top, bottom and fore-edge
// walls, one band round the bowed fore-edge and its rounded corners, show the stacked page edges
// (paperEdgeMaps), and the spine wall is the collection's colour.
// Hidden with the bounds once the photobook opens in the reader.
function makePaperBlock(collection: Collection, thickness: number, anisotropy: number, arch: THREE.IUniform<number>) {
  const inset = C.photobookBlockInset / C.photobookSize, top = thickness / C.photobookSize;
  const edge = 1 - inset, half = 0.5 - inset, spine = 0;
  const high = (x: number) => top + restingLift(x) * C.photobookBulge;
  const low = (x: number) => restingLift(x) * C.photobookBulge * BACK_LIFT;
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  const geometry = new THREE.BufferGeometry();
  // A wall along a path of points (x, y), from the back page's height to the cover's, facing out
  // (dy, -dx) of the path there; its texture runs along it a repeat every C.photobookEdgeTile mm.
  // The spine's wall (upright) maps an image instead: across the thickness from the back page to
  // the cover, top to bottom down the page.
  const wall = (points: [number, number][], group: number, upright = false) => {
    const start = index.length, first = position.length / 3;
    let along = 0;
    points.forEach(([x, y], i) => {
      const [before, after] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]];
      const [dx, dy] = [after[0] - before[0], after[1] - before[1]];
      const length = Math.hypot(dx, dy);
      if (i > 0) along += Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) * C.photobookSize / C.photobookEdgeTile;
      // The spine's wall reaches a hair past both covers, so no pixel of background shows through the joint.
      const past = upright ? 0.02 / C.photobookSize : 0;
      position.push(x, y, low(x) - past, x, y, high(x) + past);
      normal.push(dy / length, -dx / length, 0, dy / length, -dx / length, 0);
      if (upright) uv.push(0, y + 0.5, 1, y + 0.5);
      else uv.push(along, 0, along, 1);
      if (i > 0) {
        const a = first + (i - 1) * 2;
        index.push(a, a + 2, a + 3, a, a + 3, a + 1);
      }
    });
    geometry.addGroup(start, index.length - start, group);
  };
  // Bottom, round the fore-edge and back along the top: the fore-edge's ends drawn in by the bow,
  // its corners rounded, all inside the covers' edges.
  const bow = C.photobookEdgeBow / C.photobookSize, round = C.photobookEdgeCorner / C.photobookSize;
  const fore = (y: number) => edge - bow * (y / half) ** 2;
  const corner = fore(half - round) - round;
  const steps = (count: number, at: (t: number) => [number, number]) => Array.from({ length: count }, (_, i) => at(i / count));
  const band = [
    ...steps(48, (t) => [spine + (corner - spine) * t, -half]),
    ...steps(6, (t) => [corner + round * Math.sin((t * Math.PI) / 2), -half + round - round * Math.cos((t * Math.PI) / 2)]),
    ...steps(16, (t) => { const y = -half + round + (half - round) * 2 * t; return [fore(y), y]; }),
    ...steps(6, (t) => [corner + round * Math.cos((t * Math.PI) / 2), half - round + round * Math.sin((t * Math.PI) / 2)]),
    ...steps(48, (t) => [corner + (spine - corner) * t, half]),
    [spine, half] as [number, number],
  ];
  wall(band, 0);
  // The spine runs the covers' full height, as a case's does: stopped at the block's, the covers'
  // spine corners stuck out past it as tips.
  wall([[spine, 0.5], [spine, -0.5]], 1, true);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  const edgeMaps = paperEdgeMaps(collection, thickness);
  const texture = (canvas: HTMLCanvasElement) => {
    const result = new THREE.CanvasTexture(canvas);
    result.wrapS = THREE.RepeatWrapping;
    result.anisotropy = anisotropy;
    return result;
  };
  const map = texture(edgeMaps.map), normalMap = texture(edgeMaps.normal);
  map.colorSpace = THREE.SRGBColorSpace;
  const materials = [
    new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(C.photobookEdgeRelief, C.photobookEdgeRelief), roughness: C.photobookEdgeRough }),
    new THREE.MeshStandardMaterial({ color: collection.color || '#3b3a36', roughness: C.printRough }),
  ];
  for (const material of materials) material.onBeforeCompile = (shader) => {
    shader.uniforms.photobookBow = arch;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${BOW_GLSL}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += bowAt(position.xy);');
  };
  return new THREE.Mesh(geometry, materials);
}

// The glassine's crinkles (see C.glassine*), drawn once for every jacket: 384 × 192 texels, the
// jacket's whole round (front, fore-edge, back, spine) across. A creased and flattened sheet is
// facets meeting along fold lines, so each crease turns the surface's slope across its line (the
// normal map), fading out at its ends, and whitens the sheet along it (the colour map's alpha,
// 1 − glassineWhiten between creases); a few broad clouds vary the sheet's milkiness, as real
// glassine's formation does.
let glassineMaps: { map: HTMLCanvasElement; normal: HTMLCanvasElement } | null = null;
function makeGlassineMaps() {
  if (glassineMaps) return glassineMaps;
  const width = 384, height = 192;
  let seed = 0x9e3779b9;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const crease = (length: number, slope: number) => {
    const angle = random() * Math.PI;
    return { x: random() * width, y: random() * height, dx: Math.cos(angle), dy: Math.sin(angle), length: length * (0.4 + random()), slope: slope * (0.4 + 0.6 * random()) * (random() < 0.5 ? -1 : 1), width: 1 + random() * 1.5 };
  };
  const creases = [
    ...Array.from({ length: C.glassineCreases }, () => crease(165, 1)),
    ...Array.from({ length: C.glassineWrinkles }, () => crease(34, 0.35)),
  ];
  const clouds = Array.from({ length: 7 }, () => ({ x: random() * width, y: random() * height, r: 40 + random() * 90, a: 0.5 * (random() - 0.5) }));
  const colour = new Uint8ClampedArray(width * height * 4), normal = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let gx = 0, gy = 0, white = 0, cloud = 0;
      for (const crease of creases) {
        const rx = x - crease.x, ry = y - crease.y;
        const along = rx * crease.dx + ry * crease.dy, across = ry * crease.dx - rx * crease.dy;
        if (Math.abs(along) >= crease.length) continue;
        // Off the line the fold's turn is whole (tanh is ±1 there); the costly terms only near it.
        const reach = 1 - Math.abs(along) / crease.length, near = Math.abs(across) < 4 * crease.width;
        const window = reach * reach * (3 - 2 * reach), turn = crease.slope * (near ? Math.tanh(across / crease.width) : Math.sign(across)) * window;
        gx -= turn * crease.dy;
        gy += turn * crease.dx;
        if (near) white = Math.max(white, Math.min(1, 2 * Math.abs(crease.slope)) * window * Math.exp(-((across / (1.6 * crease.width)) ** 2)));
      }
      for (const c of clouds) cloud += c.a * Math.exp(-(((x - c.x) ** 2 + (y - c.y) ** 2) / (c.r * c.r)));
      const pixel = (y * width + x) * 4;
      // The facets' shading under a light from the upper left, baked in so it shows in any light.
      const facet = C.glassineFacets * Math.tanh(0.6 * gx - 0.8 * gy);
      colour[pixel] = colour[pixel + 1] = colour[pixel + 2] = 255 * clamp(1 - C.glassineFacets - 0.35 * C.glassineWhiten * (1 - white) + facet, 0, 1);
      colour[pixel + 3] = 255 * clamp(1 - C.glassineWhiten * (1 - white) + 0.25 * cloud, 0, 1);
      const length = Math.hypot(gx * 0.18, gy * 0.18, 1);
      normal[pixel] = (gx * 0.18 / length * 0.5 + 0.5) * 255;
      normal[pixel + 1] = (gy * 0.18 / length * 0.5 + 0.5) * 255;
      normal[pixel + 2] = (1 / length * 0.5 + 0.5) * 255;
      normal[pixel + 3] = 255;
    }
  }
  const canvasOf = (pixels: Uint8ClampedArray<ArrayBuffer>) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    canvas.getContext('2d')?.putImageData(new ImageData(pixels, width, height), 0, 0);
    return canvas;
  };
  return (glassineMaps = { map: canvasOf(colour), normal: canvasOf(normal) });
}

// A glassine jacket round a closed photobook `depth` mm deep, in its bounds' frame (centred, the
// spine at the left, the cover to +z): one sheet round the covers' outsides, the spine and the
// fore-edge, open at the head and foot, its folds rounded. `variant` (0 to 3) mirrors the crinkles,
// so neighbours don't share them. `width` × `height` mm is what it holds: the photobook, or the
// letter folded (its crinkles kept at the photobook's scale across).
function makeGlassine(depth: number, variant: number, anisotropy: number, width: number = C.photobookSize, height: number = C.photobookSize) {
  const half = width / 2, z = depth / 2 + C.glassineGap;
  const [left, right] = [-half - C.glassineGap, half + C.glassineFore];
  // The folds' radius: small enough that the covers' spine corners stay inside the round.
  const r = Math.min(z, C.glassineGap * Math.SQRT2 / (Math.SQRT2 - 1) * 0.9);
  // Round the section (x, z) from the front's spine end: each point with its outward normal.
  const path: [number, number, number, number][] = [];
  const edge = (x0: number, z0: number, x1: number, z1: number, nx: number, nz: number) => path.push([x0, z0, nx, nz], [x1, z1, nx, nz]);
  const corner = (cx: number, cz: number, from: number) => {
    for (let i = 1; i < 8; i++) {
      const a = from - (i / 8) * (Math.PI / 2);
      path.push([cx + r * Math.cos(a), cz + r * Math.sin(a), Math.cos(a), Math.sin(a)]);
    }
  };
  edge(left + r, z, right - r, z, 0, 1);
  corner(right - r, z - r, Math.PI / 2);
  edge(right, z - r, right, -z + r, 1, 0);
  corner(right - r, -z + r, 0);
  edge(right - r, -z, left + r, -z, 0, -1);
  corner(left + r, -z + r, -Math.PI / 2);
  edge(left, -z + r, left, z - r, -1, 0);
  corner(left + r, z - r, Math.PI);
  path.push(path[0]);
  const lengths = path.map((_, i) => (i ? Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]) : 0));
  const total = lengths.reduce((sum, value) => sum + value, 0);
  const y = height / 2 + C.glassineHead, uSpan = Math.min(1, width / C.photobookSize);
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  let along = 0;
  path.forEach(([x, pz, nx, nz], i) => {
    along += lengths[i];
    position.push(x * MM, -y * MM, pz * MM, x * MM, y * MM, pz * MM);
    normal.push(nx, 0, nz, nx, 0, nz);
    uv.push((along / total) * uSpan, 0, (along / total) * uSpan, 1);
    if (i) index.push(2 * i - 2, 2 * i, 2 * i + 1, 2 * i - 2, 2 * i + 1, 2 * i - 1);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  const maps = makeGlassineMaps();
  const texture = (canvas: HTMLCanvasElement) => {
    const result = new THREE.CanvasTexture(canvas);
    result.anisotropy = anisotropy;
    result.repeat.set(variant & 1 ? -1 : 1, variant & 2 ? -1 : 1);
    result.offset.set(variant & 1 ? 1 : 0, variant & 2 ? 1 : 0);
    return result;
  };
  // The colour map also tints the glow, so the creases stay whiter than the sheet between them.
  const map = texture(maps.map);
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshStandardMaterial({
    color: C.glassineColour, emissive: C.glassineColour, emissiveIntensity: C.glassineGlow, roughness: C.glassineRough,
    map, emissiveMap: map, normalMap: texture(maps.normal), normalScale: new THREE.Vector2(C.glassineRelief, C.glassineRelief),
    transparent: true, opacity: C.glassineOpacity, depthWrite: false, side: THREE.DoubleSide,
  });
  // Edge-on, and round its folds, the light crosses more of the sheet: it turns opaque there.
  material.onBeforeCompile = (shader) => {
    withGlare(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>',
      `diffuseColor.a = mix(diffuseColor.a, 1.0, ${C.glassineEdge.toFixed(3)} * pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0));\n#include <lights_fragment_begin>`);
  };
  material.customProgramCacheKey = () => 'glassine';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'glassine';
  return mesh;
}

// Under the glassine the cover and back page read soft (see C.glassineBlur): the print, in place,
// halved down to about glassineBlur px and doubled back up (each step a bilinear filter, together
// close to a Gaussian blur, done once and with no canvas filter, which Safari lacks), its colour
// toned down to glassineSaturation. The 2 × 2 stand-in stays as it is.
function veilPrint(canvas: HTMLCanvasElement) {
  if (canvas.width < 4 * C.glassineBlur) return canvas;
  const steps: HTMLCanvasElement[] = [canvas];
  while (steps.at(-1)!.width / 2 >= C.glassineBlur) {
    const from = steps.at(-1)!;
    const step = Object.assign(document.createElement('canvas'), { width: Math.round(from.width / 2), height: Math.round(from.height / 2) });
    const ctx = step.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(from, 0, 0, step.width, step.height);
    steps.push(step);
  }
  for (let i = steps.length - 2; i >= 0; i--) {
    const ctx = steps[i].getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(steps[i + 1], 0, 0, steps[i].width, steps[i].height);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.globalCompositeOperation = 'saturation';
  ctx.fillStyle = `rgba(128, 128, 128, ${1 - C.glassineSaturation})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'source-over';
  return canvas;
}

// The page object's layout options. One page at a time (phones) it loops: LeafThrough turns the
// last page, the back cover, only then, and turning it shuts the photobook back onto its cover. The
// open spread stops on its back page.
function photobookLayout(layout: 'spread' | 'single') {
  return { layout, loop: layout === 'single' };
}

// The page object's lighting options: the sun as the photobook view's, and whether its sheets cast
// and take shadows, which only the photobook out of the row does. Shadows switch without a rebuild
// as long as the rest stays the same, so every call passes the whole thing.
function photobookLighting(shadows: boolean): LightingOptions {
  return { sun: { position: [...C.photobookSunAt] }, shadows };
}

// bajoelencuadre: in the reader the photos should look like the files, but the paper should still
// read as paper. Mixed in by `amount` (0 to 1), each page shows its image as sampled, written
// straight to the output colour space after the tone mapping, fog, show-through and grain. Over it
// goes only the light's *change*: the irradiance where the sheet is (its bent normal, the shadows
// of turning sheets) over the irradiance a flat page facing the reader would get. A flat page keeps
// the file's exact colours; the bulge at the spine, the fold and a page mid-turn shade as paper.
const TRUE_LUMA = 'vec3(0.2126, 0.7152, 0.0722)';
function withTrueColour(shader: Parameters<THREE.Material["onBeforeCompile"]>[0], amount: { value: number }, shade: { value: number }) {
  shader.uniforms.uTrueColour = amount;
  shader.uniforms.uTrueShade = shade;
  shader.vertexShader = 'varying vec3 vTrueFlat;\n' + shader.vertexShader.replace(
    '#include <project_vertex>',
    `#include <project_vertex>
    vTrueFlat = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));`,
  );
  let fragment = shader.fragmentShader;
  // Each directional light's irradiance at this point, before and after its shadow.
  const info = 'getDirectionalLightInfo( directionalLight, directLight );';
  const at = fragment.indexOf(info);
  const direct = at < 0 ? -1 : fragment.indexOf('RE_Direct( directLight', at);
  if (direct > 0) {
    fragment = fragment.slice(0, direct)
      + `trueLit += dot(directLight.color, ${TRUE_LUMA}) * saturate(dot(geometryNormal, directLight.direction));\n`
      + fragment.slice(direct);
  }
  const lit = direct > 0 && fragment.includes('vec3 geometryNormal = normal;');
  if (lit) fragment = fragment.replace('vec3 geometryNormal = normal;', 'vec3 geometryNormal = normal;\nfloat trueLit = 0.0;');
  fragment = 'uniform float uTrueColour;\nuniform float uTrueShade;\nvarying vec3 vTrueFlat;\n' + fragment.replace(
    '#include <dithering_fragment>',
    `if (uTrueColour > 0.0) {
      ${lit ? '' : 'float trueLit = 0.0;'}
      vec4 trueFace = gl_FrontFacing ? texture2D(uFront, vSheetUv) : texture2D(uBack, vec2(1.0 - vSheetUv.x, vSheetUv.y));
      vec3 trueColour = trueFace.rgb + BLANK_PAPER * (1.0 - trueFace.a);
      vec3 trueFlat = normalize(vTrueFlat);
      if (dot(trueFlat, vViewPosition) < 0.0) trueFlat = -trueFlat;
      float trueNow = trueLit, trueRest = 0.0;
      #if NUM_DIR_LIGHTS > 0
        for (int i = 0; i < NUM_DIR_LIGHTS; i++) trueRest += dot(directionalLights[i].color, ${TRUE_LUMA}) * saturate(dot(trueFlat, directionalLights[i].direction));
      #endif
      #if NUM_HEMI_LIGHTS > 0
        for (int i = 0; i < NUM_HEMI_LIGHTS; i++) {
          trueNow += dot(getHemisphereLightIrradiance(hemisphereLights[i], normal), ${TRUE_LUMA});
          trueRest += dot(getHemisphereLightIrradiance(hemisphereLights[i], trueFlat), ${TRUE_LUMA});
        }
      #endif
      trueColour *= mix(1.0, trueRest > 1e-4 ? clamp(trueNow / trueRest, 0.0, 1.04) : 1.0, uTrueShade);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(trueColour, 1.0)).rgb, uTrueColour);
    }
    #include <dithering_fragment>`,
  );
  shader.fragmentShader = fragment;
}

// A bare photobook, its cover to the camera, resting on its mount (see C.pickWidth): the layout
// moves `group`, a drag turns `spin`, which holds the photobook at its resting pose, and the
// photobook's flight starts from that pose. Prints start in the collection colour until their
// artwork is set.
function makeRowItem(shared: SharedResources, collection: Collection, renderer: THREE.WebGLRenderer, camera: THREE.Camera, onChange: () => void): RowItem {
  const { geometries, materials } = shared;
  const print = () => new THREE.MeshStandardMaterial({ color: collection.color || '#3b3a36', roughness: C.printRough });
  const photobookTuck = { value: 1 }, sheetTuck = { value: 0 }, photobookBow = { value: 0 };
  const prints = { cover: print(), photobookBack: print() };
  const blank = Object.assign(document.createElement('canvas'), { width: 2, height: 2 });
  const pageCount = rowPageCount(collection);
  const sheetGap = C.photobookSheetGap;
  // The sheets span the paper block (see C.photobookSheetGap); the bounds hold it and the cover's bulge.
  const block = blockThickness(collection);
  const photobookDepth = block + C.photobookBulgeRoom;
  const stackLoft = { value: blockLoft(block, sheetGap, pageCount) };
  const trueColour = { value: 1 }, trueShade = { value: 0 };
  const photobookSources: PageSource[] = Array.from({ length: pageCount }, () => blank);
  // Until the artwork comes, the collection's colour stands in for the cover (setCollections); the generated art (makeFallbackArt) is drawn only if none comes.
  // bajoelencuadre: the outer two as textures, kept for good and drawn over in place as the prints
  // come (setPrint). LeafThrough frees the images it made itself far from the page in view, so in
  // the artists list's hundred pages a canvas back page, the last, went blank.
  const outerPage = (canvas: HTMLCanvasElement) => {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = shared.anisotropy;
    return texture;
  };
  photobookSources[0] = outerPage(makeColourCanvas(collection.color || '#3b3a36'));
  photobookSources[pageCount - 1] = outerPage(makePhotobookBackCanvas(collection));
  const photobookModel = new LeafThroughObject({ renderer, camera }, {
    pages: photobookSources, preload: pageCount, layout: 'spread', pageAspect: 1, loop: false,
    paper: { grain: shared.grain, wrinkles: C.photobookWrinkles, bulge: C.photobookBulge, sheetGap: sheetGap / C.photobookSize },
    lighting: photobookLighting(false), deform: photobookDeform(sheetTuck, photobookBow),
    interaction: { keyboard: false },
  });
  photobookModel.enabled = false;
  // Which sheet is outer is decided per draw: the deform's uniforms are uploaded with each
  // sheet's own material, just after its onBeforeRender. At page 0, LeafThrough's renderOrder is
  // each sheet's place in the pile, the cover's 0. Sheets come new with each rebuild.
  const tuckSheets = () => photobookModel.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || node.userData.photobookTuck) return;
    node.userData.photobookTuck = true;
    // The sheet's stand-off from the spine (LeafThrough's uStackGap, its sheet gap times the sheets
    // under it, written as the pages move) is the same uniform object in its colour and shadow
    // programs: caught as they compile, so each draw can widen it by stackLoft. A value other
    // than the one written last is the library's own, the base to widen.
    const material = node.material as THREE.Material;
    const compile = material.onBeforeCompile;
    const page = material instanceof THREE.MeshStandardMaterial;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      node.userData.stackGap = shader.uniforms.uStackGap;
      if (page) {
        withTrueColour(shader, trueColour, trueShade);
        withGlare(shader);
      }
    };
    if (page) {
      const key = material.customProgramCacheKey.bind(material);
      material.customProgramCacheKey = () => `${key()}|trueColour`;
    }
    const loft = { base: 0, lofted: NaN };
    node.onBeforeRender = (renderer, _scene, camera) => {
      const gap = (node.userData.stackGap ?? (renderer.properties.get(material) as { uniforms?: { uStackGap?: THREE.IUniform<number> } }).uniforms?.uStackGap) as THREE.IUniform<number> | undefined;
      if (gap) {
        if (gap.value !== loft.lofted) loft.base = gap.value;
        gap.value = loft.lofted = loft.base * stackLoft.value;
      }
      if (photobookTuck.value === 0) {
        sheetTuck.value = 0;
        return;
      }
      const { point, matrix } = TUCK_SCRATCH;
      const front = point.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(matrix.copy(node.matrixWorld).invert()).z > 0;
      const outer = front ? 0 : Math.ceil(photobookModel.pageCount / 2) - 1;
      sheetTuck.value = node.renderOrder === outer ? 0 : photobookTuck.value;
    };
  });
  tuckSheets();
  photobookModel.addEventListener('change', () => { tuckSheets(); onChange(); });
  const group = new THREE.Group();
  const spin = new THREE.Group();
  group.add(spin);
  // Invisible bounds as deep as the photobook (block and bulge room), which carry it through its
  // flight; the actual object is already a stack of formed paper sheets. Clicks hit the item's
  // pick plane (pick), not these.
  const photobook = new THREE.Mesh(new THREE.BoxGeometry(C.photobookSize * MM, C.photobookSize * MM, photobookDepth * MM), materials.pick);
  photobook.add(photobookModel);
  const paperBlock = makePaperBlock(collection, block, shared.anisotropy, photobookBow);
  photobook.add(paperBlock);
  const glassine = collection.soon && collection.kind !== 'letter' && collection.kind !== 'about-frame'
    ? makeGlassine(photobookDepth, Math.floor(seedFrom(collection.id) * 4), shared.anisotropy) : null;
  if (glassine) photobook.add(glassine);
  seatInPhotobook({ photobookModel, paperBlock, photobookDepth });
  photobook.position.set(C.photobookOffset * MM, 0, (C.photobookFront - photobookDepth / 2) * MM);
  photobook.updateMatrix();
  const photobookRest = photobook.matrix.clone();
  spin.add(photobook);
  // The flat, invisible pick plane stays outside the spin group so hit tests ignore spin.
  const pick = new THREE.Mesh(geometries.pick, materials.pick);
  group.add(pick);
  return {
    group, spin, photobook, photobookModel, paperBlock, paperThickness: block, photobookDepth, trueColour, trueShade, photobookSources, photobookTextures: [], photobookTuck, photobookBow, sheetGap, stackLoft, photobookReady: false, photobookLoaded: false, artLoaded: false, artSmall: false, backLoaded: false, pick, prints, disposed: false,
    hover: 0, spinX: 0, spinY: 0, spinRest: 0, resetTween: null, placed: false, photobookRest, letter: null, frame: null, glassine,
    pushX: 0, pushY: 0, pushZ: 0, pushVX: 0, pushVY: 0, pushVZ: 0, pushRotX: 0, pushRotY: 0, pushRotVX: 0, pushRotVY: 0,
  };
}

// bajoelencuadre, kind 'letter': a sheet folded in three, the two outer panels on hinges (groups at
// the centre panel's edges) folded over its inside, the left one outermost with the title on its
// back. Its unfolded inside faces +z. No LeafThrough: the paper stays flat.
function makeLetter(collection: Collection): Letter {
  const panel = (C.letterWidth / 3) * MM, height = C.letterHeight * MM, gap = C.letterFoldGap * MM;
  const geometry = new THREE.PlaneGeometry(panel, height);
  // Lit, so the folds read as they open, and glowing a little in its own tone (letterGlow) so it is
  // as white as the photobooks' paper, which shows as the files are.
  const paper = new THREE.MeshStandardMaterial({ color: C.letterPaper, roughness: 0.92, side: THREE.DoubleSide, emissive: C.letterPaper, emissiveIntensity: C.letterGlow });
  paper.onBeforeCompile = withGlare;
  const hinge = (side: 1 | -1, depth: number) => {
    const group = new THREE.Group();
    group.position.set((side * panel) / 2, 0, depth);
    const mesh = new THREE.Mesh(geometry, paper);
    mesh.position.x = (side * panel) / 2;
    group.add(mesh);
    return group;
  };
  const right = hinge(1, gap), left = hinge(-1, 2 * gap);
  // The outside of the folded letter: its title on the paper, drawn again once the page's type is in.
  // Not out yet (soon), plain paper: its name is hidden and its glassine says it is to come (the
  // owner took the padlock and the locked shade off for it).
  const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: Math.round((256 * C.letterHeight * 3) / C.letterWidth) });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const draw = () => {
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = C.letterPaper;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (collection.soon) {
      texture.needsUpdate = true;
      return;
    }
    ctx.fillStyle = '#26231f';
    ctx.textAlign = 'center';
    ctx.font = `italic 400 ${fitText(ctx, shownTitle(collection), 200, 44, 20)}px 'Cormorant Garamond', Georgia, serif`;
    ctx.fillText(shownTitle(collection), canvas.width / 2, canvas.height * 0.42);
    ctx.fillRect(canvas.width / 2 - 24, canvas.height * 0.42 + 22, 48, 1);
    texture.needsUpdate = true;
  };
  draw();
  void document.fonts?.ready.then(draw);
  const label = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: texture, roughness: 0.92, emissive: '#ffffff', emissiveMap: texture, emissiveIntensity: C.letterGlow }));
  (label.material as THREE.Material).onBeforeCompile = withGlare;
  label.position.set(-panel / 2, 0, -0.15 * MM);
  label.rotation.y = Math.PI;
  left.add(label);
  const sheet = new THREE.Group();
  sheet.add(new THREE.Mesh(geometry, paper), right, left);
  const letter = { sheet, left, right };
  foldLetter(letter, 0);
  return letter;
}

// Unfolds the letter, 0 folded to 1 flat: the outer panel (left) first, the inner one after it, and
// the other way round folding.
function foldLetter({ left, right }: Letter, open: number) {
  left.rotation.y = Math.PI * (1 - ease.power3InOut(clamp(open / 0.6, 0, 1)));
  right.rotation.y = -Math.PI * (1 - ease.power3InOut(clamp((open - 0.4) / 0.6, 0, 1)));
}

// bajoelencuadre, kind 'about-frame': a black desktop picture frame (moulding, back board, the
// picture behind where the glass would be) standing on a strut from its back. Replaced by the
// collection's .glb when it has one (loadFrameModel).
function makeFrame(): Frame {
  const [width, height, border, depth] = [C.frameWidth, C.frameHeight, C.frameBorder, C.frameDepth].map((mm) => mm * MM);
  const black = new THREE.MeshStandardMaterial({ color: C.frameColour, roughness: 0.45 });
  const group = new THREE.Group();
  const box = (parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), black);
    mesh.position.set(x, y, z);
    parent.add(mesh);
  };
  box(group, width, border, depth, 0, (height - border) / 2, 0);
  box(group, width, border, depth, 0, -(height - border) / 2, 0);
  box(group, border, height - 2 * border, depth, -(width - border) / 2, 0, 0);
  box(group, border, height - 2 * border, depth, (width - border) / 2, 0, 0);
  box(group, width - 2 * border, height - 2 * border, 2 * MM, 0, 0, -depth / 2 + MM);
  // The picture shows as its file does, as the photobooks' photos (unlit, no tone mapping).
  const photo = new THREE.Mesh(new THREE.PlaneGeometry(width - 2 * border, height - 2 * border), new THREE.MeshBasicMaterial({ color: '#d8d5ce', toneMapped: false }));
  photo.position.z = depth / 2 - 3 * MM;
  photo.add(makeGlass(photo.geometry));
  group.add(photo);
  const strut = new THREE.Group();
  strut.position.set(0, height * 0.3, -depth / 2);
  strut.rotation.x = THREE.MathUtils.degToRad(C.frameStrutAngle);
  box(strut, 20 * MM, height * 0.75, 3 * MM, 0, -height * 0.375, -1.5 * MM);
  group.add(strut);
  return { group, photo };
}

// The picture for the frame's opening, filling it (cropped to its shape).
function makeFrameArt(image: HTMLImageElement) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 512 });
  canvas.height = Math.round((512 * (C.frameHeight - 2 * C.frameBorder)) / (C.frameWidth - 2 * C.frameBorder));
  const width = image.naturalWidth || canvas.width, height = image.naturalHeight || canvas.height;
  const scale = Math.max(canvas.width / width, canvas.height / height);
  canvas.getContext('2d')!.drawImage(image, (canvas.width - width * scale) / 2, (canvas.height - height * scale) / 2, width * scale, height * scale);
  return canvas;
}

// Frees an object's meshes: their geometries, materials and maps.
function disposeObject(object: THREE.Object3D) {
  (object.userData.avatarVideoCleanup as (() => void) | undefined)?.();
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    for (const material of [node.material].flat() as THREE.MeshStandardMaterial[]) {
      material.map?.dispose();
      material.dispose();
    }
  });
}

// Whether to play without motion: the system's reduced-motion setting, on every screen (phones
// played the motion regardless until the setting was honoured there too).
export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export class GalleryScene {
  private element: HTMLElement;
  private onIndexChange: (index: number) => void;
  private onProgress: SceneOptions['onProgress'];
  private onReady: SceneOptions['onReady'];
  private onPointer: SceneOptions['onPointer'];
  private photobookPages: SceneOptions['photobookPages'];
  private onPage: SceneOptions['onPage'];
  private onAbout: SceneOptions['onAbout'];
  // bajoelencuadre, the letter: the item whose letter is out of the row (until it is back), whether
  // its view is wanted, and how far it is out, 0 in the row to 1 unfolded in the middle (not private:
  // tweened). aboutZoom: how far the camera has gone toward the picture frame (zoomIndex), 0 to 1.
  private lettering = -1;
  private inLetter = false;
  letterOpen = 0;
  private letterTween: Tween | null = null;
  aboutZoom = 0;
  private zoomTween: Tween | null = null;
  private zoomIndex = -1;
  private letterPlace = '';
  private pointerState: string;
  private ready: boolean;
  // Not private: nothing reads it, which noUnusedLocals rejects for a private field.
  collections: Collection[];
  private items: RowItem[];
  private tweens: Set<Tween>;
  private raf: number;
  private renderingFrame = false;
  private lastTime: number;
  // Set when the page is hidden: the next frame first catches the motion up (renderFrame).
  private wasHidden = false;
  private forceFrames: number;
  private quality: number;
  private qualityRecoveryTimer = 0;
  private frameStats: FrameStats;
  private reducedMotion: boolean;
  private canHover: boolean;
  // Not private: the index tween animates it through tween(), which takes a plain object.
  position: number;
  private lastPosition: number;
  private inertia: number;
  private settle: number;
  private flow: number;
  private target: number;
  private indexTween: Tween | null;
  private active: number;
  private intro: { active: number; others: number };
  private pointer: THREE.Vector2;
  private hitUV: { x: number; y: number };
  private hovered: number;
  private pointerMoved: boolean;
  private pointerInside: boolean;
  private press: Press | null;
  private dragging: boolean;
  private spinning: number;
  private suppressClickUntil: number;
  private move: { x: number; y: number; time: number; speedX: number; speedY: number };
  // Set by resetWheel, addLights, the load timeout and setCollections, all run from the constructor.
  private wheel!: WheelState;
  private environment!: THREE.WebGLRenderTarget;
  private loadTimer!: number;
  private loaded!: Promise<void[]>;
  private raycaster: THREE.Raycaster;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private gallery: THREE.Group;
  private opened: number;
  private shared: SharedResources;
  private resizeObserver: ResizeObserver;
  private prepared?: boolean;
  private destroyed?: boolean;
  private startIndex: number;
  private openOnReveal: boolean;
  private readOnReveal: boolean;
  // During a jump (show()): the photobook's drop out of view, 0 to 1, and what to call once the new
  // view has started.
  private leaveTween: Tween | null = null;
  // The intro growing the items in (playIntro).
  private introTween: Tween | null = null;
  leave = 0;
  private onShown: (() => void) | null = null;
  // A touch device (a coarse pointer): phones and tablets.
  private touch = false;
  // A phone's screen (narrowWidth px wide or less): the row's places square to it (see layout).
  private narrow = false;
  // The inverse of the row's turn (set by turnRow, in the constructor before any layout), and a
  // scratch vector for layout.
  private unturn = new THREE.Quaternion();
  private place = new THREE.Vector3();
  // How far the camera has gone from the gallery's to the photobook view's (see setLens).
  private lens: number;
  // Short landscape screens only: whether the picture is raised (see rowRaiseShort).
  private short = false;
  // The last --scene-bottom published (publishBottom), in px.
  private sceneBottom = NaN;
  private sceneSides = '';
  // The blue rim light behind the gallery; it fades in the photobook view.
  private rimLight!: THREE.DirectionalLight;
  // The ambient light: (ambientIntensity + viewAmbient × lens) × the gallery's light, so it fades
  // with the gallery's lights and viewAmbient only shows briefly before the reader's lights (setLens).
  private ambientLight!: THREE.AmbientLight;
  private keyLight!: THREE.DirectionalLight;
  private fillLight!: THREE.DirectionalLight;
  private stripLight!: THREE.RectAreaLight;
  private photobookAmbient!: THREE.HemisphereLight;
  // The photobook view. Not private: its tween animates it through tween(), which takes a plain
  // object. 0 is the photobook on its mount in the row, 1 out in the middle of the screen.
  read = 0;
  // How fast the scene's time runs, 1 normal: the dev server's slow motion control sets it.
  timeScale = 1;
  // For that control's readout: how long the photobook takes to come out and to go back, at 1×.
  readonly photobookDurations = { open: C.readDuration, close: C.unreadDuration };
  private readTween: Tween | null = null;
  // The item whose photobook is out of the row (from openPhotobook() until it is back on its mount), and whether the
  // photobook view is wanted (from openPhotobook() until closePhotobook()).
  private reading = -1;
  private inPhotobook = false;
  // The same LeafThrough object that rests on the mount, reparented from the moving photobook bounds
  // to the scene once it lands (photobookShown). photobookShift:
  // the point of it held in the middle, across, in page widths (0.5 the cover's middle while closed,
  // 0 the spine while open, -0.5 the back page's middle), and where it is going. closingPhotobook: turning back to the cover
  // before the path back. photobookRequest drops pages that arrive for an earlier photobook.
  private magazine: LeafThroughObject | null = null;
  private magazineReady = false;
  private photobookShown = false;
  // How much larger the row is than its numbers in C (C.rowScale; set by resize).
  private rowScale = 1;
  // How much of the floor's shadow shows under the landed photobook, 0 to 1 (see C.photobookShadowIn).
  floorShade = 0;
  private floorShadeTween: Tween | null = null;
  private photobookShift = 0.5;
  private photobookTarget = 0.5;
  private closingPhotobook = false;
  // The page the photobook was on when Close was pressed (closePhotobook): the centring on the way
  // back is paced by the pages left to turn.
  private closingFrom = 0;
  private photobookRequest = 0;
  // The artists list's swap under way (setPhotobookInside), and a count telling one from the next.
  private swap: { item: RowItem; pages: PageSource[]; stage: 'closing' | 'loading'; token: number } | null = null;
  private swapToken = 0;
  // Interior pages that arrived while the photobook was still flying, to go in once it has landed
  // (see loadPhotobook).
  private pendingPages: (() => void) | null = null;
  // Work waiting for a frame, one job per frame (inFrame): texture uploads and the items' insides,
  // so a burst of arrivals never holds one frame long. Each runs in a task of its own right after
  // the frame (jobTimer), so neither the frame nor the job runs long on a slow phone.
  private frameJobs: { run: () => void; done: () => void }[] = [];
  private jobTimer = 0;
  // The photobook's page size in the photobook view (scene units), and whether it shows one page at a
  // time (narrow screens), set by resize.
  private photobookPage = 1;
  private photobookSingle = false;
  // How far above the middle the photobook is read, a share of the half-height (C.photobookRaise).
  private infoBottom: number = C.photobookTopReservePhone;
  private infoMeasuredAt = -Infinity;
  private get photobookRaise(): number {
    // The page centred between the info table's bottom (measured: the title takes one to three lines)
    // and the bar's top (photobookBottomReserve px up on desktop, the arrows then under the page;
    // photobookBottomReservePhone on phones, the arrows beside the bar).
    const now = performance.now();
    if (now - this.infoMeasuredAt > 250) {
      this.infoMeasuredAt = now;
      this.infoBottom = document.querySelector('.collection-info')?.getBoundingClientRect().bottom || C.photobookTopReservePhone;
    }
    const height = window.innerHeight; // CSS px, like the measured table
    // Desktop: the arrows' room is taken off the bottom, so the page sits a little higher, clear of them.
    const reserve = this.photobookSingle ? C.photobookBottomReservePhone : C.photobookBottomReserve + C.photobookArrowRoom;
    return 1 - (this.infoBottom + height - reserve) / height;
  }
  private overPage: PageSide | null = null;
  // The press on the stage began on the photobook's pages, so its click is LeafThrough's.
  // The photobook view's light and the floor its shadows fall on, posed with the magazine.
  private photobookRig!: THREE.Group;
  private photobookSun!: THREE.DirectionalLight;
  private photobookFloor!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;

  // onProgress(loaded, total) reports artwork loading; onReady fires once everything is loaded and
  // compiled. The gallery then stays hidden until reveal(), so the page can clear its loading screen first.
  // onPointer({ hovered, active, opened, dragging }) reports what the pointer is over, for a custom cursor.
  // fogColor should match the page background, so distant items fade into it. startIndex and
  // openOnReveal restore a gallery from a link: that item in front, already open as it appears.
  constructor(element: HTMLElement, collections: Collection[], onIndexChange: (index: number) => void, { onProgress, onReady, onPointer, photobookPages, onPage, onAbout, fogColor = C.fogColor, startIndex = 0, openOnReveal = false, readOnReveal = false }: SceneOptions = {}) {
    this.element = element;
    this.onAbout = onAbout;
    this.startIndex = startIndex;
    this.openOnReveal = openOnReveal;
    this.readOnReveal = readOnReveal;
    this.lens = 0;
    this.onIndexChange = onIndexChange;
    this.onProgress = onProgress;
    this.onReady = onReady;
    this.onPointer = onPointer;
    this.photobookPages = photobookPages;
    this.onPage = onPage;
    this.pointerState = '';
    this.ready = false;
    this.collections = [];
    this.items = [];
    this.tweens = new Set();
    this.raf = 0;
    this.lastTime = 0;
    this.forceFrames = 0;
    this.quality = 0;
    this.frameStats = { awake: 0, total: 0, count: 0, area: 0, dpr: 0 };
    this.reducedMotion = prefersReducedMotion();
    this.canHover = window.matchMedia('(hover: hover)').matches;

    // Gallery motion state: position is a fractional item index.
    this.position = 0;
    this.lastPosition = 0;
    this.inertia = 0;
    this.settle = 0;
    this.flow = 0;
    this.target = -1;
    this.indexTween = null;
    this.active = -1;
    // Items start shrunk away; the intro grows them in once the gallery is revealed.
    this.intro = { active: 0, others: 0 };

    // Pointer state.
    this.pointer = new THREE.Vector2();
    this.hitUV = { x: 0, y: 0 };
    this.hovered = -1;
    this.pointerMoved = false;
    // A mouse over the stage: the item under it is checked every frame, since items glide under a
    // still pointer too.
    this.pointerInside = false;
    this.press = null;
    this.dragging = false;
    this.spinning = -1;
    this.suppressClickUntil = 0;
    this.move = { x: 0, y: 0, time: 0, speedX: 0, speedY: 0 };
    this.resetWheel();

    this.raycaster = new THREE.Raycaster();
    // MSAA on screens of one pixel ratio, where edges step, and on touch devices: their tile-based
    // GPUs resolve it cheaply, and their pixel ratio is capped (applyPixelRatio), so without it the
    // items' edges stepped on phones. Desktop high-DPI screens barely need it, and pay for it.
    const coarse = (this.touch = window.matchMedia('(pointer: coarse)').matches);
    this.renderer = new THREE.WebGLRenderer({ antialias: (window.devicePixelRatio || 1) < 2 || coarse, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = C.exposure;
    // Only the photobook's pages cast and take shadows (see addLights). Every lit material samples the
    // shadow map, so it is drawn once in the first frame: before it exists, the sampler has no depth
    // texture to read and every draw is a WebGL error.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = softBasicShadows ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    element.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(fogColor, 7, 14);
    this.camera = new THREE.PerspectiveCamera(C.cameraFOV, 1, C.cameraNear, 100);
    this.camera.position.set(0, 0, C.cameraDistance);
    this.camera.lookAt(0, 0, 0);
    this.gallery = new THREE.Group();
    // The row's turn: the same on every width, so set once here.
    this.turnRow();
    // Index of the collection whose photobook (or letter) is opened, or -1.
    this.opened = -1;
    // Hidden until the reveal (prepare, reveal).
    this.gallery.visible = false;
    this.scene.add(this.gallery);
    this.addLights();
    this.shared = makeSharedResources(this.renderer);

    this.frame = this.frame.bind(this);
    this.onPointerDown = this.onPointerDown.bind(this);
    this.onPointerDrag = this.onPointerDrag.bind(this);
    this.onPointerUp = this.onPointerUp.bind(this);
    this.onPointerCancel = this.onPointerCancel.bind(this);
    this.onPointerMove = this.onPointerMove.bind(this);
    this.onPointerLeave = this.onPointerLeave.bind(this);
    this.onClick = this.onClick.bind(this);
    this.onContextMenu = this.onContextMenu.bind(this);
    this.onWheel = this.onWheel.bind(this);
    this.onVisibility = this.onVisibility.bind(this);
    document.addEventListener('visibilitychange', this.onVisibility);
    element.addEventListener('pointerdown', this.onPointerDown);
    element.addEventListener('pointermove', this.onPointerMove);
    element.addEventListener('pointerleave', this.onPointerLeave);
    element.addEventListener('click', this.onClick);
    // A long touch on the canvas opens no menu: held on the front item, it turns the item (holdFlip).
    element.addEventListener('contextmenu', this.onContextMenu);
    element.addEventListener('wheel', this.onWheel, { passive: false });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(element);

    this.collections = collections;
    this.resize();
    // The procedural maps come from a worker, so making them doesn't hold the page (the loading
    // screen's count would stand still); the items are built once they're in, since the photobooks
    // take the paper grain as they're made. Then the artwork loads.
    const artwork = generateInWorker(proceduralParams(this.shared)).then((maps) => {
      if (this.destroyed) return;
      fillProcedural(this.shared, maps);
      this.setCollections(collections);
      return this.loaded;
    });
    // Reveal once the items round the front have their artwork (setCollections, revealRadius), the page
    // fonts are in and the strip light has its tables. The timeout reveals anyway (with generated
    // art) so a hung request never blocks the page.
    const timeout = new Promise<boolean>((resolve) => {
      this.loadTimer = window.setTimeout(() => resolve(true), C.loadTimeout);
    });
    Promise.race([Promise.all([artwork, document.fonts?.ready, ltcTables]).then(() => false), timeout]).then((timedOut) => this.prepare(timedOut));
  }

  private prepare(timedOut = false) {
    if (this.prepared || this.destroyed) return;
    clearTimeout(this.loadTimer);
    this.prepared = true;
    // Revealed by the timeout, an item still waiting for its artwork shows the generated art
    // instead of its colour; the artwork replaces it if it comes.
    if (timedOut) this.items.forEach((item, index) => {
      if (item.artLoaded) return;
      const art = makeFallbackArt(this.collections[index], seedFrom(this.collections[index].id ?? index));
      this.setPrint(item, 'cover', art);
      this.syncPhotobook(item);
    });
    // Compile every shader now rather than when an item first scrolls into view or opens. Compiling
    // skips hidden objects, so the gallery is shown just for the call. compileAsync compiles at
    // once and resolves when the programs have linked: with KHR_parallel_shader_compile the
    // linking no longer holds the main thread, and the first frame doesn't wait for it.
    this.gallery.visible = true;
    const compiled = this.renderer.compileAsync(this.scene, this.camera);
    this.gallery.visible = false;
    compiled.then(() => {
      if (!this.destroyed) this.onReady?.();
    });
  }

  // Shows the gallery and plays the intro; input works from here on.
  reveal() {
    if (!this.prepared || this.ready || this.destroyed) return;
    this.ready = true;
    this.gallery.visible = true;
    this.playIntro();
    this.updateCursor();
    this.request(3);
  }

  // Jumps to a view, as a link to it would open the page: item `index` in front, open, or with its
  // photobook out too. The current view leaves first (the photobook drops out of view), then the
  // gallery starts again there with the intro, and onShown is called, so the page can fade it in
  // as on the first reveal. Before the gallery is revealed it only changes where the intro will start.
  show(index: number, open = false, read = false, onShown?: () => void) {
    this.startIndex = clamp(Math.round(index), 0, Math.max(0, this.items.length, this.collections.length) - 1);
    this.openOnReveal = open || read;
    this.readOnReveal = read;
    if (this.destroyed) return;
    if (!this.ready && !this.leaveTween) {
      this.position = this.lastPosition = this.startIndex;
      return;
    }
    this.onShown = onShown ?? null;
    // A jump during a jump only changes where it lands.
    if (this.leaveTween) return;
    // No input while the view leaves.
    this.ready = false;
    this.press = null;
    this.dragging = false;
    this.spinning = -1;
    this.inPhotobook = this.closingPhotobook = this.inLetter = false;
    this.overPage = null;
    if (this.magazine) this.magazine.enabled = false;
    this.hovered = -1;
    this.tweens.clear();
    this.indexTween = this.introTween = this.readTween = this.letterTween = this.zoomTween = null;
    this.items.forEach((item) => { item.resetTween = null; });
    this.inertia = this.flow = 0;
    this.target = -1;
    this.updateCursor();
    const restart = () => {
      this.leaveTween = null;
      this.restart();
    };
    if (this.reducedMotion) return restart();
    this.leaveTween = this.tween(this, { leave: 1 }, C.leaveDuration, ease.linear, restart);
  }

  // Puts everything back as it was before the first intro, at the jump's start, and plays the intro.
  private restart() {
    if (this.reading >= 0) this.returnPhotobook();
    if (this.lettering >= 0) this.returnLetter();
    this.leave = this.read = 0;
    this.gallery.position.y = 0;
    // Items ease toward where they should be; unplaced, they go straight there, so the old view
    // doesn't shrink back into the new intro.
    this.items.forEach((item) => {
      item.hover = 0;
      item.spinX = item.spinY = item.spinRest = 0;
      Object.assign(item, { pushX: 0, pushY: 0, pushZ: 0, pushVX: 0, pushVY: 0, pushVZ: 0, pushRotX: 0, pushRotY: 0, pushRotVX: 0, pushRotVY: 0 });
      item.placed = false;
    });
    this.position = this.lastPosition = this.startIndex;
    this.inertia = this.settle = this.flow = 0;
    this.active = -1;
    this.opened = -1;
    this.resetWheel();
    this.intro.active = this.intro.others = 0;
    this.ready = true;
    this.gallery.visible = true;
    this.playIntro();
    this.updateCursor();
    this.request(3);
    const shown = this.onShown;
    this.onShown = null;
    shown?.();
  }

  private addLights() {
    this.ambientLight = new THREE.AmbientLight('#ffffff', C.ambientIntensity);
    this.scene.add(this.ambientLight);
    const key = new THREE.DirectionalLight(C.keyColor, C.keyIntensity);
    this.keyLight = key;
    key.position.set(C.keyX, C.keyY, 6);
    const fill = new THREE.DirectionalLight('#ffffff', C.fillIntensity);
    this.fillLight = fill;
    fill.position.set(-5, -2, 4);
    const rim = new THREE.DirectionalLight(C.rimColor, C.rimIntensity);
    this.rimLight = rim;
    rim.position.set(0, 3, -6);
    const strip = new THREE.RectAreaLight('#ffffff', C.topStripIntensity, 6, 0.4);
    this.stripLight = strip;
    strip.position.set(0, 3.2, 3);
    strip.lookAt(0, 0, 0);
    this.scene.add(key, fill, rim, strip);

    // The photobook view's light and floor (C.photobookSun), in the magazine's units (updatePhotobook
    // poses the rig like the magazine). The light always casts shadows, even while dark: turning
    // that on and off, or hiding it, would recompile every material. The shadow map is only drawn
    // while a photobook is out. Out of the row, the photobook's sheets cast it on each other
    // and on the floor once landed.
    const sun = new THREE.DirectionalLight('#ffffff', 0);
    sun.position.set(...C.photobookSunAt);
    sun.castShadow = true;
    sun.shadow.mapSize.set(C.photobookShadowMap, C.photobookShadowMap);
    [sun.shadow.bias, sun.shadow.normalBias] = C.shadowBias;
    sun.shadow.radius = C.shadowSoft;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), withSoftShadows(new THREE.ShadowMaterial({ opacity: 0 })));
    floor.position.z = -C.photobookFloorGap / C.photobookSize;
    floor.receiveShadow = true;
    floor.visible = false;
    this.photobookRig = new THREE.Group();
    this.photobookAmbient = new THREE.HemisphereLight(C.photobookAmbientSky, C.photobookAmbientGround, 0);
    this.photobookRig.add(sun, sun.target, floor, this.photobookAmbient);
    this.photobookSun = sun;
    this.photobookFloor = floor;
    this.scene.add(this.photobookRig);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const source = new THREE.CanvasTexture(makeEnvironmentCanvas());
    source.mapping = THREE.EquirectangularReflectionMapping;
    this.environment = pmrem.fromEquirectangular(source);
    source.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = C.environmentIntensity;
  }

  setCollections(collections: Collection[]) {
    this.items[this.reading]?.photobook.removeFromParent();
    this.items[this.lettering]?.letter?.sheet.removeFromParent();
    this.lettering = -1;
    this.inLetter = false;
    this.letterOpen = this.aboutZoom = 0;
    this.letterTween = this.zoomTween = null;
    this.disposeMagazine();
    this.reading = -1;
    this.inPhotobook = false;
    this.read = 0;
    this.readTween = null;
    this.gallery.position.y = 0;
    this.dropFrameJobs();
    this.items.forEach((item) => {
      item.disposed = true;
      Object.values(item.prints).forEach((material) => {
        material.map?.dispose();
        material.dispose();
      });
      item.photobookModel.dispose();
      item.photobook.geometry.dispose();
      item.paperBlock.geometry.dispose();
      item.paperBlock.material.forEach((material) => {
        material.map?.dispose();
        material.normalMap?.dispose();
        material.dispose();
      });
      item.photobookTextures.forEach((texture) => texture.dispose());
      item.photobookSources.forEach((page) => page instanceof THREE.Texture && page.dispose());
      if (item.letter) disposeObject(item.letter.sheet);
      if (item.frame) disposeObject(item.frame.group);
      item.glassine?.material.normalMap?.dispose();
      if (item.glassine) disposeObject(item.glassine);
      this.gallery.remove(item.group);
    });
    this.collections = collections;
    this.tweens.clear();
    this.indexTween = null;
    this.position = this.lastPosition = clamp(Math.round(this.startIndex), 0, Math.max(0, collections.length - 1));
    this.inertia = this.settle = this.flow = 0;
    this.target = -1;
    this.active = -1;
    this.hovered = -1;
    this.opened = -1;
    let loaded = 0;
    this.onProgress?.(0, collections.length);
    const pending: Promise<void>[] = [];
    // Phones get the small copies of the covers first, so the row shows sooner on a slow
    // connection; the full size replaces them once the row is up (sharpenArt).
    const narrow = this.element.clientWidth <= C.narrowWidth;
    this.items = collections.map((collection, index) => {
      const seed = seedFrom(collection.id ?? index);
      const item = makeRowItem(this.shared, collection, this.renderer, this.camera, () => this.request());
      item.photobookModel.addEventListener('pagechange', () => {
        if (this.magazine === item.photobookModel) this.reportPage();
      });
      item.photobookModel.addEventListener('ready', () => this.photobookPagesIn(item));
      item.pick.userData.index = index;
      this.loadSpine(item, collection);
      // bajoelencuadre: the letter and the picture frame stand in the photobook's place. The frame's
      // picture is the only artwork either waits for.
      if (collection.kind === 'letter' || collection.kind === 'about-frame') {
        item.photobook.visible = false;
        item.artLoaded = true;
        let art: Promise<unknown> = Promise.resolve();
        if (collection.kind === 'letter') {
          item.letter = makeLetter(collection);
          item.spin.add(item.letter.sheet);
          // Still to come, the letter folded wears the photobooks' glassine («AMO», the owner's call):
          // round its three panels (z 0 to two fold gaps) and its outside's label 0.15 mm beyond.
          if (collection.soon) {
            const depth = 2 * C.letterFoldGap + 0.15;
            item.glassine = makeGlassine(depth, Math.floor(seed * 4), this.shared.anisotropy, C.letterWidth / 3, C.letterHeight);
            item.glassine.position.z = (depth / 2) * MM;
            item.letter.sheet.add(item.glassine);
          }
        } else {
          const frame = (item.frame = makeFrame());
          item.spin.add(frame.group);
          const movie = collection.avatar?.endsWith('.mp4') ? collection.avatar : undefined;
          if (collection.model) this.loadFrameModel(item, collection.model, movie);
          else if (movie) this.loadFrameVideo(frame, frame.photo.material, movie);
          if (!movie) art = this.loadImage(collection.avatar, Math.abs(index - this.position) <= C.revealRadius ? 'high' : 'auto').then((image) => image && this.inFrame(() => {
            if (item.disposed) return;
            const texture = new THREE.CanvasTexture(makeFrameArt(image));
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.anisotropy = this.shared.anisotropy;
            frame.photo.material.map = texture;
            frame.photo.material.color.set('#ffffff');
            frame.photo.material.needsUpdate = true;
            this.request();
          }));
        }
        pending.push(art.then(() => {
          if (!item.disposed) this.onProgress?.((loaded += 1), collections.length);
        }));
        this.gallery.add(item.group);
        return item;
      }
      // Until the artwork arrives, the photobook's cover from makeRowItem, the collection's colour, stands
      // in for it. Not uploaded: the artwork follows within moments, and this is drawn only if the
      // load times out (prepare).
      const placeholder = (item.photobookSources[0] as THREE.Texture).image as HTMLCanvasElement;
      this.setPrint(item, 'cover', placeholder);
      // The reveal waits for the cover, which shows on the row; the photobook's back page comes when
      // a photobook is turned over or opened (loadPhotobookBack): loaded alongside, it took bandwidth
      // from the row on a slow connection. It is generated when there is no scan.
      const small = narrow && Boolean(collection.coverSmall);
      const first = small ? collection.coverSmall : collection.cover;
      // The front item and its neighbours, which the reveal waits for, ahead of the rest.
      const priority = Math.abs(index - this.position) <= C.revealRadius ? 'high' : 'auto';
      pending.push(this.loadImage(first, priority).then(async (cover) => {
        if (item.disposed) return;
        const fallback = cover ? null : makeFallbackArt(collection, seed);
        if (!(await this.applyArt(item, collection, cover, fallback))) return;
        item.artLoaded = true;
        item.artSmall = small;
        this.onProgress?.((loaded += 1), collections.length);
        // A link to this item open shows its inside at the reveal, so that comes with the row.
        if (this.openOnReveal && index === this.position) this.loadPhotobookBack(item, collection);
      }));
      this.gallery.add(item.group);
      return item;
    });
    // The reveal waits for the front item's artwork and its neighbours' within revealRadius (the
    // whole row at Infinity); the rest arrives as the intro plays, one upload per frame.
    this.loaded = Promise.all(pending.filter((_, index) => Math.abs(index - this.position) <= C.revealRadius));
    this.request(3);
  }

  // Resolves with the image, decoded, or null when there is no URL or it fails to load. Decoded
  // here, off the main thread, rather than when it is first drawn, which would decode it on the
  // main thread then (an AVIF of this size takes it 20 ms or more).
  private loadImage(url: string | undefined, priority: 'high' | 'auto' = 'auto') {
    return new Promise<HTMLImageElement | null>((resolve) => {
      if (!url) return resolve(null);
      const image = new Image();
      image.decoding = 'async';
      image.fetchPriority = priority;
      image.onload = () => image.decode().then(() => resolve(image), () => resolve(image));
      image.onerror = () => resolve(null);
      image.src = url;
    });
  }

  // Puts a cover on an item, or the generated art where it is missing, in a frame of its own (one a
  // frame, as the covers arrive): the photobook takes it as its outer page. False if the item went
  // meanwhile.
  private async applyArt(item: RowItem, collection: Collection, cover: HTMLImageElement | null, fallback: HTMLCanvasElement | null) {
    await this.inFrame(() => {
      if (item.disposed) return;
      const art = cover ? makeSquareCanvas(cover) : fallback!;
      this.setPrint(item, 'cover', cover && collection.soon ? hideSoonTitle(art, 'cover') : art);
      this.syncPhotobook(item);
    });
    return !item.disposed;
  }

  // Phones got the row's artwork small first (setCollections); once the row is up and the intro done
  // (afterIntro), the full-size files come in and replace it one a frame. Resolves once they are
  // all in (at once where none were small).
  private sharpenArt() {
    return Promise.all(this.items.map(async (item, index) => {
      if (!item.artSmall) return;
      const cover = await this.loadImage(this.collections[index].cover, 'high');
      if (item.disposed || !item.artSmall || !cover) return;
      if (await this.applyArt(item, this.collections[index], cover, null)) item.artSmall = false;
    }));
  }

  private loadFrameVideo(frame: Frame, material: THREE.MeshBasicMaterial | THREE.MeshStandardMaterial, url: string) {
    if (this.reducedMotion) return;
    const poster = material.map;
    const video = document.createElement('video');
    video.src = new URL(url, document.baseURI).href;
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    const texture = new THREE.VideoTexture(video);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.shared.anisotropy;
    texture.flipY = poster?.flipY ?? true;
    const update = () => this.request();
    let callback = 0;
    const next = () => {
      update();
      callback = video.requestVideoFrameCallback(next);
    };
    const playing = () => {
      material.map = texture;
      material.color.set('#ffffff');
      material.needsUpdate = true;
      if ('requestVideoFrameCallback' in video) next();
      update();
    };
    video.addEventListener('playing', playing, { once: true });
    video.addEventListener('timeupdate', update);
    video.play().catch(() => {});
    frame.group.userData.avatarVideoCleanup = () => {
      video.removeEventListener('playing', playing);
      if (callback) video.cancelVideoFrameCallback(callback);
      material.map = poster;
      video.pause();
      video.removeEventListener('timeupdate', update);
      texture.dispose();
      video.removeAttribute('src');
      video.load();
    };
  }

  // The frame's .glb (collection.model), only when one is configured: it replaces the built frame, and
  // its mesh named photo, picture, image or avatar takes the picture (otherwise the built picture
  // stays, in front). Loaded on the side, so the row never waits for it.
  private loadFrameModel(item: RowItem, url: string, movie?: string) {
    import('three/examples/jsm/loaders/GLTFLoader.js')
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(new URL(url, document.baseURI).href))
      .then(({ scene: model }) => {
        const frame = item.frame;
        if (item.disposed || !frame) return disposeObject(model);
        const box = new THREE.Box3().setFromObject(model);
        const scale = (C.frameHeight * MM) / Math.max(1e-6, box.getSize(ZOOM_POINT).y);
        model.scale.setScalar(scale);
        model.position.copy(box.getCenter(ZOOM_POINT)).multiplyScalar(-scale);
        let target: THREE.Mesh | null = null;
        model.traverse((node) => {
          if (node instanceof THREE.Mesh && node.material.name === 'Portrait') target = node;
          else if (!target && node instanceof THREE.Mesh && /photo|picture|image|avatar/i.test(node.name)) target = node;
        });
        frame.group.children.forEach((child) => { child.visible = child === frame.photo && !target; });
        if (target) {
          const picture = target as THREE.Mesh;
          if (picture.material instanceof THREE.MeshStandardMaterial && picture.material.name === 'Portrait' && movie) this.loadFrameVideo(frame, picture.material, movie);
          else {
            picture.material = frame.photo.material;
            picture.add(makeGlass(picture.geometry));
            if (movie) this.loadFrameVideo(frame, frame.photo.material, movie);
          }
        }
        if (!target && movie) this.loadFrameVideo(frame, frame.photo.material, movie);
        frame.group.add(model);
        this.request();
      })
      .catch((error: unknown) => console.warn('The frame\'s model failed to load', error));
  }

  // Puts the collection's spine image, if it has one, on the paper block's spine wall.
  private loadSpine(item: RowItem, collection: Collection) {
    if (collection.kind === 'letter' || collection.kind === 'about-frame') return;
    void this.loadImage(collection.spine).then((image) => image && this.inFrame(() => {
      if (item.disposed) return;
      const material = item.paperBlock.material[1];
      material.map = new THREE.Texture(image);
      material.map.colorSpace = THREE.SRGBColorSpace;
      material.map.anisotropy = this.shared.anisotropy;
      material.map.needsUpdate = true;
      material.color.set('#ffffff');
      material.needsUpdate = true;
      this.request();
    }));
  }

  // Loads the photobook's back page, seen once it is turned over or opened, and puts it in as it
  // arrives. It is generated when there is no scan.
  private loadPhotobookBack(item: RowItem, collection: Collection) {
    if (item.backLoaded || item.letter || item.frame) return;
    item.backLoaded = true;
    void this.loadImage(collection.photobookBack).then(async (photobookBack) => {
      await this.inFrame(() => {
        if (item.disposed) return;
        const back = photobookBack ? makeSquareCanvas(photobookBack, collection.photobookBackCrop) : makePhotobookBackCanvas(collection);
        this.setPrint(item, 'photobookBack', photobookBack && collection.soon ? hideSoonTitle(back, 'photobookBack') : back);
        this.syncPhotobook(item);
      });
    });
  }

  // Sets one of a photobook's printed outer pages: the cover or the back page. They are drawn as the
  // photobook's outer pages: it gets the same textures (one copy of each in memory) once syncPhotobook
  // is called, and uploads them itself.
  private setPrint(item: RowItem, part: PrintPart, canvas: HTMLCanvasElement) {
    const material = item.prints[part];
    // bajoelencuadre: the cover and the back page draw over the photobook's own outer pages, which
    // stay the same textures (see makeRowItem), so LeafThrough keeps them loaded.
    const page = item.photobookSources[part === 'cover' ? 0 : item.photobookSources.length - 1] as THREE.Texture;
    if (material.map !== page) material.map?.dispose();
    // Freed first: on the GPU the texture keeps the size it was first sent at, and the print
    // is larger than the stand-in; the same object is sent again, at its new size, when next drawn.
    page.dispose();
    // A photobook in its glassine shows its prints soft through it.
    if (item.glassine) veilPrint(canvas);
    page.image = canvas;
    page.needsUpdate = true;
    material.map = page;
    material.color.set('#ffffff');
    material.needsUpdate = true;
    this.request();
  }

  // Gives the photobook its current outer pages. The count stays the same, so LeafThrough swaps the
  // two in place, in this task (they are textures), and the photobook stays ready.
  private syncPhotobook(item: RowItem) {
    item.photobookModel.update({ pages: item.photobookSources });
  }

  private playIntro() {
    // A link to an open collection starts with that item already open, so the intro grows it in open
    // rather than opening it afterwards.
    if (this.openOnReveal) this.openAtOnce();
    if (this.readOnReveal && this.openOnReveal) this.openPhotobook(true);
    if (this.reducedMotion) {
      this.intro.active = this.intro.others = 1;
      this.afterIntro();
      return;
    }
    // This tween marks the intro's end, so the neighbours' is clamped to end by then.
    this.introTween = this.tween(this.intro, { active: 1 }, C.introDuration, ease.glide, () => {
      this.introTween = null;
      this.updateCursor();
      this.afterIntro();
    });
    const othersDelay = Math.min(C.introOthersDelay, C.introDuration);
    this.tween(this.intro, { others: 1 }, Math.min(C.introOthersDuration, C.introDuration - othersDelay), ease.linear, null, othersDelay);
  }

  // Minimal tween runner, advanced from the render loop.
  private tween<K extends string>(target: NoInfer<Record<K, number>>, to: Record<K, number>, duration: number, easing: Easing, onComplete?: (() => void) | null, delay = 0) {
    const tween: Tween<K> = { target, to, from: null, duration: Math.max(0.001, duration), easing, onComplete, time: -delay };
    this.tweens.add(tween);
    this.request();
    return tween;
  }

  private killTween(tween: Tween | null) {
    if (tween) this.tweens.delete(tween);
  }

  private updateTweens(dt: number) {
    for (const tween of this.tweens) {
      tween.time += dt;
      if (tween.time < 0) continue;
      if (!tween.from) {
        tween.from = {};
        for (const key in tween.to) tween.from[key] = tween.target[key];
      }
      const progress = Math.min(1, tween.time / tween.duration);
      const eased = tween.easing(progress);
      for (const key in tween.to) tween.target[key] = tween.from[key] + (tween.to[key] - tween.from[key]) * eased;
      if (progress >= 1) {
        this.tweens.delete(tween);
        tween.onComplete?.();
      }
    }
  }

  private get lastIndex() {
    return Math.max(0, this.items.length - 1);
  }

  private activeIndex() {
    return Math.round(clamp(this.position, 0, this.lastIndex));
  }

  // The index a new step should start from, so quick repeated presses queue up.
  private targetIndex() {
    return this.target >= 0 ? this.target : this.activeIndex();
  }

  goTo(index: number, source = 'snap') {
    if (!this.ready || !this.items.length || this.reading >= 0 || this.lettering >= 0) return;
    const target = clamp(Math.round(index), 0, this.lastIndex);
    const motion = motionFor(source, Math.abs(target - this.position));
    // Moving to another item closes the open one on the way, and turns the front item back to its front.
    if (target !== this.opened) this.close();
    if (target !== this.activeIndex()) this.resetSpin(this.activeIndex());
    this.target = target;
    this.inertia = 0;
    this.settle = 0;
    this.killTween(this.indexTween);
    this.indexTween = null;
    if (this.reducedMotion) {
      this.position = this.lastPosition = target;
      this.flow = 0;
      this.target = -1;
      this.request(3);
      return;
    }
    const direction = Math.sign(target - this.position);
    if (motion.kick && direction) this.flow = clamp(this.flow + direction * motion.kick, -12, 12);
    this.indexTween = this.tween(this, { position: target }, motion.duration, motion.ease, () => {
      this.indexTween = null;
      this.target = -1;
    });
  }

  step(delta: number) {
    this.resetWheel();
    this.goTo(this.targetIndex() + delta, 'key');
  }

  // bajoelencuadre: pressing the front photobook opens it all the way: it goes from the row straight
  // to the reader (the direct lift).
  openBook(index = this.activeIndex()) {
    if (!this.ready || this.reading >= 0 || this.lettering >= 0 || this.collections[index]?.soon || !this.items[index] || index !== this.activeIndex()) return;
    // bajoelencuadre: the picture frame opens the about page (whose opening zooms the camera in, zoomAbout).
    if (this.items[index].frame) {
      this.onAbout?.();
      return;
    }
    // bajoelencuadre: its back page, loaded with the rest of the photobook (asked for only with a
    // link to an open collection before, so opened from the row it stayed blank).
    this.loadPhotobookBack(this.items[index], this.collections[index]);
    if (index !== this.opened) {
      this.close();
      this.opened = index;
      this.resetSpin(index);
    }
    this.openPhotobook();
  }

  private openAtOnce(index = this.activeIndex()) {
    // The photobook lifts straight from the row (openBook); the frame has no view of its own (it
    // opens /about).
    if (!this.items[index] || this.items[index].frame) return;
    this.opened = index;
    this.updateCursor();
  }

  // Lets go of the opened collection once its photobook (or letter) is back in the row; nothing
  // else plays.
  close() {
    if (this.opened < 0 || this.reading >= 0 || this.lettering >= 0) return;
    this.opened = -1;
    this.updateCursor();
  }

  // Once the row is up and still: the full-size artwork for phones. Not during the intro, which it
  // would hitch, nor with the reveal, whose paint it would delay on a slow connection.
  private afterIntro() {
    void this.sharpenArt();
  }

  // Runs `job` in a coming frame, one job per frame, and resolves once it has run (or, should the
  // collection go first, without running it). Ten arrivals handled as they came held a phone's
  // main thread for a long moment. The job timer calls done only after run, so what awaits this
  // sees the job's effect: applyArt marks an item loaded only once its cover is on, and prepare's
  // fallback covers every item whose cover is still queued.
  private inFrame(job: () => void) {
    return new Promise<void>((done) => {
      this.frameJobs.push({ run: job, done });
      this.request();
    });
  }

  // Sends a texture to the GPU in a coming frame; otherwise it is uploaded in the first frame that
  // draws it, which stalls that frame.
  private upload(texture: THREE.Texture) {
    return this.inFrame(() => this.renderer.initTexture(texture));
  }

  private dropFrameJobs() {
    const jobs = this.frameJobs;
    this.frameJobs = [];
    jobs.forEach((job) => job.done());
  }

  // Lifts the opened item's photobook out of the row to the middle of the screen, where LeafThrough
  // turns its pages; at once restores that view from a link.
  openPhotobook(atOnce = false) {
    const item = this.items[this.opened];
    if (item?.letter) return this.openLetter(atOnce);
    if (item?.frame) return;
    if (!this.ready || !item || this.inPhotobook || (this.reading >= 0 && this.reading !== this.opened)) return;
    this.inPhotobook = true;
    this.closingPhotobook = false;
    if (this.reading < 0) {
      this.reading = this.opened;
      this.magazine = item.photobookModel;
      this.magazineReady = item.photobookLoaded && item.photobookReady;
      item.photobookModel.update({ lighting: photobookLighting(true) });
      // Out of the row the photobook hangs off the scene; updatePhotobook moves it from its mount to the middle.
      this.scene.add(item.photobook);
      item.photobook.renderOrder = 1000;
      item.photobook.castShadow = true;
      this.loadPhotobook(this.reading);
    }
    this.hovered = -1;
    // Still out (closed again while it turned back to the cover): it only takes input again.
    if (this.photobookShown && this.magazine) this.magazine.enabled = true;
    else this.animateRead(1, atOnce);
    this.updateCursor();
  }

  // Turns the photobook back to its cover, then puts it back on its mount.
  closePhotobook() {
    if (this.inLetter) return this.closeLetter();
    if (!this.inPhotobook) return;
    this.inPhotobook = false;
    this.swap = null;
    this.overPage = null;
    const magazine = this.magazine;
    if (magazine) magazine.enabled = false;
    if (this.photobookShown && magazine && magazine.page !== 0) {
      this.closingPhotobook = true;
      this.turnToCover(magazine);
      this.closingFrom = magazine.page;
      this.request();
    } else this.putPhotobookBack();
    this.updateCursor();
  }

  // bajoelencuadre, the letter: out of the row to the middle of the screen, where it unfolds
  // (updateLetter); at once restores that view from a link.
  private openLetter(atOnce = false) {
    const item = this.items[this.opened];
    if (!this.ready || !item?.letter || this.inLetter || (this.lettering >= 0 && this.lettering !== this.opened)) return;
    this.inLetter = true;
    if (this.lettering < 0) {
      this.lettering = this.opened;
      // Out of the row it hangs off the scene, so it doesn't pan away with the row.
      this.scene.add(item.letter.sheet);
    }
    this.hovered = -1;
    this.animateLetter(1, atOnce);
    this.updateCursor();
  }

  // Folds the letter and puts it back in its place in the row.
  private closeLetter() {
    if (!this.inLetter) return;
    this.inLetter = false;
    this.animateLetter(0);
    this.updateCursor();
  }

  private animateLetter(to: number, atOnce = false) {
    this.killTween(this.letterTween);
    this.letterTween = null;
    const done = () => {
      this.letterTween = null;
      if (to === 0) {
        this.returnLetter();
        if (this.ready) this.close();
      }
      this.updateCursor();
      this.request(3);
    };
    if (atOnce || this.reducedMotion) {
      this.letterOpen = to;
      done();
      return;
    }
    const duration = (to ? C.letterDuration : C.letterCloseDuration) * Math.max(0.2, Math.abs(to - this.letterOpen));
    this.letterTween = this.tween(this, { letterOpen: to }, duration, ease.linear, done);
  }

  private returnLetter() {
    const item = this.items[this.lettering];
    this.lettering = -1;
    this.inLetter = false;
    this.letterOpen = 0;
    if (item?.letter) {
      const { sheet } = item.letter;
      item.spin.add(sheet);
      sheet.position.set(0, 0, 0);
      sheet.quaternion.identity();
      sheet.scale.setScalar(1);
      foldLetter(item.letter, 0);
    }
    this.updateCursor();
  }

  // As letterOpen goes from 0 to 1, the letter lifts from its place in the row to the middle of
  // the screen, square to the camera, on the photobook's ease, and unfolds over the last part of the
  // way. On a jump it drops out of view with the rest.
  private updateLetter() {
    const item = this.items[this.lettering];
    const letter = item?.letter;
    if (!letter) return;
    const { restPosition, restQuaternion, restScale } = PHOTOBOOK_SCRATCH;
    item.spin.updateWorldMatrix(true, false);
    item.spin.matrixWorld.decompose(restPosition, restQuaternion, restScale);
    restPosition.sub(this.gallery.position);
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2)) * C.cameraDistance;
    const aspect = Math.max(1, this.element.clientWidth) / Math.max(1, this.element.clientHeight);
    const fitWidth = this.narrow ? C.letterFitPhone : C.letterFit[0];
    const size = Math.min((fitWidth * 2 * halfHeight * aspect) / (C.letterWidth * MM), (C.letterFit[1] * 2 * halfHeight) / (C.letterHeight * MM));
    const t = photobookEase(this.letterOpen);
    const { sheet } = letter;
    sheet.position.copy(restPosition).multiplyScalar(1 - t);
    sheet.position.y -= ease.power3In(this.leave) * C.leaveDrop;
    sheet.quaternion.slerpQuaternions(restQuaternion, FACING_CAMERA, t);
    sheet.scale.setScalar(restScale.x + (size - restScale.x) * t);
    foldLetter(letter, clamp((this.letterOpen - C.letterUnfoldFrom) / (1 - C.letterUnfoldFrom), 0, 1));
  }

  // bajoelencuadre: the about page opening (or closing) over the picture frame in front: the camera
  // goes toward the frame (or back). Not with reduced motion, nor when the frame isn't in front
  // (the menu's «Diego» elsewhere in the row).
  zoomAbout(open: boolean, landed: () => void) {
    const index = this.items.findIndex((item) => item.frame);
    const to = open && index >= 0 && index === this.activeIndex() && !this.reducedMotion ? 1 : 0;
    if (to) this.zoomIndex = index;
    this.killTween(this.zoomTween);
    this.zoomTween = null;
    if (this.aboutZoom === to) { landed(); return; }
    this.zoomTween = this.tween(this, { aboutZoom: to }, C.frameZoomDuration * Math.abs(to - this.aboutZoom), photobookEase, () => { this.zoomTween = null; landed(); });
  }

  // The side of the photobook's spine the pointer is over, on pages LeafThrough would take a press on:
  // the pointer's ray met with the pages' plane (the magazine's z = 0) in the magazine's own units,
  // where the spine is x = 0.
  private pageSide(): PageSide | null {
    const magazine = this.magazine;
    if (!magazine?.covers(this.move.x, this.move.y)) return null;
    const { ray, matrix } = PHOTOBOOK_SCRATCH;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    ray.copy(this.raycaster.ray).applyMatrix4(matrix.copy(magazine.matrixWorld).invert());
    const along = -ray.origin.z / ray.direction.z;
    return ray.origin.x + ray.direction.x * along < 0 ? 'prev' : 'next';
  }

  // From the page's controls: a page either way, or straight to one.
  turnPage(delta: number) {
    if (!this.inPhotobook || !this.photobookShown || !this.magazine) return;
    if (delta > 0) this.magazine.next();
    else this.magazine.prev();
  }

  turnTo(page: number) {
    if (!this.inPhotobook || !this.photobookShown || !this.magazine) return;
    this.magazine.goTo(page, { animate: !this.reducedMotion });
  }

  private animateRead(to: number, atOnce = false) {
    this.killTween(this.readTween);
    this.readTween = null;
    const done = () => {
      this.readTween = null;
      if (to === 0) {
        this.returnPhotobook();
        // Back on its mount: the collection is let go and the photobook stays.
        if (this.ready) this.close();
      } else {
        const pending = this.pendingPages;
        this.pendingPages = null;
        // In a task of its own, after this frame (loadPhotobook), which shows the pages once they
        // are in (photobookPagesIn).
        if (pending) void this.inFrame(pending);
        this.showPages();
      }
      this.updateCursor();
    };
    if (atOnce || this.reducedMotion) {
      this.read = to;
      done();
      this.request(3);
      return;
    }
    const duration = (to ? C.readDuration : C.unreadDuration) * Math.max(0.2, Math.abs(to - this.read));
    this.readTween = this.tween(this, { read: to }, duration, ease.linear, done);
  }

  // Fill the existing photobook's blank sheets with its interior scans, with an extra blank side
  // when needed to put the back cover on the back. No interior images are fetched before opening.
  private loadPhotobook(index: number) {
    const item = this.items[index];
    if (item.photobookLoaded) return;
    const request = ++this.photobookRequest;
    this.loadPhotobookBack(item, this.collections[index]);
    (this.photobookPages?.(index, this.photobookSingle) ?? Promise.resolve([])).catch(() => []).then(async (inside) => {
      if (request !== this.photobookRequest || this.destroyed || this.reading !== index) return;
      // The inside pages as textures, kept on the item to free with it; LeafThrough takes a
      // texture as it is. On desktop they go to the GPU one per frame during the flight (upload),
      // so nothing is left to upload at the landing; on a touch device an upload can cost a frame
      // of the flight, so there they go at the landing, within apply, while the paper is still.
      const gone = () => request !== this.photobookRequest || this.destroyed || this.reading !== index;
      const made = inside.map((page) => {
        const source = isPageDescriptor(page) ? page.src : page;
        if (source instanceof THREE.Texture || typeof source === 'string') return { page, texture: null };
        const texture = new THREE.CanvasTexture(source);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = this.shared.anisotropy;
        return { page, texture };
      });
      for (const { texture } of made) {
        if (!texture || this.touch) continue;
        await this.upload(texture);
        if (gone()) {
          made.forEach((entry) => entry.texture?.dispose());
          return;
        }
      }
      item.photobookTextures.forEach((texture) => texture.dispose());
      item.photobookTextures = made.flatMap(({ texture }) => (texture ? [texture] : []));
      const insidePages: PageSource[] = made.map(({ page, texture }) => (texture ? (isPageDescriptor(page) ? { ...page, src: texture } : texture) : page));
      const pages = this.photobookWith(item, insidePages);
      // Keep the physical stack; only replace the blank interior artwork. The spread geometry
      // remains the same during the flight. Single-page layout is applied once it lands on phones.
      const apply = () => {
        if (request !== this.photobookRequest || this.destroyed || this.reading !== index) return;
        item.photobookLoaded = true;
        // With the count it was made with, LeafThrough swaps the pages in place, in this task (they
        // are textures), and the photobook stays ready. A scan left out changes the count: that
        // rebuilds it, and it is ready again with its ready event.
        if (pages.length !== item.photobookModel.pageCount) item.photobookReady = false;
        // From now on these are the photobook's pages: a cover or back page arriving later
        // (setPrint, syncPhotobook) replaces its own page among them. Reset to the blank inside
        // pages instead, a phone opened straight into the photobook lost its scans to the full-size
        // cover, which comes after the small one.
        item.photobookSources = pages;
        item.photobookModel.update({ pages, preload: photobookPreload(pages) });
        if (item.photobookReady) this.photobookPagesIn(item);
        this.request();
      };
      // Applied in a task of its own (inFrame), between frames rather than inside one. During the
      // flight they wait for the landing (animateRead); nothing reads them before that.
      if (this.read >= 1) void this.inFrame(apply);
      else this.pendingPages = apply;
    });
  }

  // The open photobook's inside page `page`, for the page zoom: its image's URL, or the canvas it was
  // cut to; null for the covers (main.tsx has their files), the blank side before the back cover and a
  // blank page of paper (a canvas marked data-blank: the artists' separators, main.tsx).
  photobookPageImage(page: number): string | HTMLCanvasElement | null {
    const sources = this.items[this.reading]?.photobookSources;
    if (!sources || page <= 0 || page >= sources.length - 1) return null;
    const entry = sources[page];
    const source = isPageDescriptor(entry) ? entry.src : entry;
    const image = source instanceof THREE.Texture ? source.image : source;
    if (typeof image === 'string') return image;
    return image instanceof HTMLCanvasElement && image.width > 2 && !('blank' in image.dataset) ? image : null;
  }

  // Whether the photobook is read a page at a time (a phone), not in spreads.
  get singlePage() {
    return this.photobookSingle;
  }

  // bajoelencuadre: the screen turned between spreads and one page at a time: a photobook laid out
  // for one (the artists list's) takes the other's pages, as when its artist changes; others stay.
  private relayPhotobook(index: number) {
    const item = this.items[index];
    if (!item?.photobookLoaded || !this.photobookPages) return;
    void this.photobookPages(index, this.photobookSingle).catch(() => [] as PageSource[]).then((inside) => {
      const now = item.photobookSources.slice(1, 1 + inside.length);
      if (this.reading !== index || !inside.length || inside.every((page, i) => sourceKeyOf(page) === sourceKeyOf(now[i]))) return;
      this.setPhotobookInside(index, inside);
    });
  }

  // The whole photobook around its inside pages: the covers are the item's own print textures
  // (setPrint), or its stand-ins until they come, and an extra blank side (a transparent page is
  // unprinted paper) puts the back cover on the back.
  private photobookWith(item: RowItem, inside: PageSource[]) {
    const cover = item.prints.cover.map ?? item.photobookSources[0];
    const back = item.prints.photobookBack.map ?? item.photobookSources[item.photobookSources.length - 1];
    const pages: PageSource[] = [cover, ...inside];
    if (pages.length % 2 === 0) pages.push(Object.assign(document.createElement('canvas'), { width: 2, height: 2 }));
    pages.push(back);
    return pages;
  }

  // bajoelencuadre, the artists list: another artist's pages for a photobook. Out and being read, it turns
  // back to its cover, takes them there (the cover and back stay) and opens again on the artist's
  // title page (swapStep); the last pick wins. Anywhere else the next opening loads them
  // (loadPhotobook asks photobookPages again).
  setPhotobookInside(index: number, inside: PageSource[]) {
    const item = this.items[index];
    const magazine = this.magazine;
    if (!item) return;
    if (this.reading !== index || !this.inPhotobook || !this.photobookShown || !magazine || magazine !== item.photobookModel) {
      this.swap = null;
      item.photobookLoaded = false;
      return;
    }
    this.swap = { item, pages: this.photobookWith(item, inside), stage: 'closing', token: ++this.swapToken };
    magazine.enabled = false;
    this.overPage = null;
    if (magazine.page !== 0) this.turnToCover(magazine);
    this.updateCursor();
    this.request(3);
  }

  // Back to the cover, turning at most C.photobookCloseTurns pages: from further in (the artists list's
  // photobook of every artist is a hundred sheets), it first jumps that many turns from the cover.
  private turnToCover(magazine: LeafThroughObject) {
    if (this.reducedMotion) {
      magazine.goTo(0);
      return;
    }
    const near = magazine.layout === 'single' ? C.photobookCloseTurns : C.photobookCloseTurns * 2 - 1;
    if (magazine.page > near) magazine.goTo(near);
    magazine.goTo(0, { animate: true });
  }

  // A frame of the artists list's swap: once back on the cover the pages change under it, and once the
  // first spread's pages are in (or after photobookSwapWait seconds) the photobook opens on them.
  private swapStep(magazine: LeafThroughObject) {
    const swap = this.swap;
    if (!swap || swap.stage !== 'closing' || magazine.page !== 0 || magazine.turning) return;
    const { item, pages, token } = swap;
    swap.stage = 'loading';
    const previous = item.photobookSources;
    const wanted = new Set([1, 2].filter((page) => page < pages.length - 1));
    const same = [...wanted].every((page) => sourceKeyOf(previous[page]) === sourceKeyOf(pages[page]));
    const open = () => {
      magazine.removeEventListener('pageload', onLoad);
      clearTimeout(timer);
      if (this.swap?.token !== token) return;
      this.swap = null;
      if (this.magazine !== magazine || !this.inPhotobook) return;
      magazine.enabled = true;
      magazine.goTo(1, { animate: !this.reducedMotion });
      this.reportPage();
      this.updateCursor();
      this.request(3);
    };
    const onLoad = (event: { detail: { page: number } }) => {
      wanted.delete(event.detail.page);
      if (!wanted.size) void this.inFrame(open);
    };
    magazine.addEventListener('pageload', onLoad);
    const timer = window.setTimeout(open, same ? 0 : C.photobookSwapWait * 1000);
    item.photobookSources = pages;
    if (pages.length !== magazine.pageCount) item.photobookReady = false;
    magazine.update({ pages, preload: photobookPreload(pages) });
    this.reportPage();
    this.request(3);
  }

  // A photobook's pages are in: at its ready event, or as its loaded pages went in place (loadPhotobook).
  // The one being read is shown once it has landed.
  private photobookPagesIn(item: RowItem) {
    item.photobookReady = true;
    if (this.magazine !== item.photobookModel) return;
    this.renderer.compile(item.photobookModel, this.camera, this.scene);
    this.magazineReady = true;
    if (this.read >= 1) this.showPages();
  }

  // The photobook has landed and its pages are in: release the same page object from its flight
  // bounds and enable reading. It stays on its cover until the reader turns a page.
  private showPages() {
    const item = this.items[this.reading];
    const magazine = this.magazine;
    if (!item || !magazine || !this.magazineReady || !this.inPhotobook || this.photobookShown) return;
    this.photobookShown = true;
    this.photobookShift = this.photobookTarget = 0.5;
    this.scene.add(magazine);
    if (this.photobookSingle) magazine.update(photobookLayout('single'));
    this.fadeFloorShadow(1, C.photobookShadowIn);
    // The paper block goes with its bounds; the sheets, whole, are LeafThrough's piles now.
    item.photobook.visible = false;
    item.photobookTuck.value = 0;
    magazine.visible = true;
    magazine.enabled = true;
    this.reportPage();
    this.updateCursor();
    this.request(3);
  }

  // The floor's shadow under the landed photobook fades in or out over `duration` seconds (at once
  // with reduced motion). Only a spread lies on a floor, as in LeafThrough; a phone's single page
  // has none.
  private fadeFloorShadow(to: number, duration: number) {
    this.killTween(this.floorShadeTween);
    this.floorShadeTween = null;
    if (this.photobookSingle && to > 0) to = 0;
    if (this.reducedMotion || this.floorShade === to) {
      this.floorShade = to;
      this.request();
      return;
    }
    this.floorShadeTween = this.tween(this, { floorShade: to }, duration, ease.power3InOut, () => { this.floorShadeTween = null; });
  }

  // Put the page object back under its flight bounds, on its cover, for the path back to its mount.
  private putPhotobookBack() {
    this.closingPhotobook = false;
    this.fadeFloorShadow(0, C.photobookShadowOut);
    const item = this.items[this.reading];
    if (item) {
      item.photobook.visible = true;
      item.photobookTuck.value = 1;
      item.photobookBow.value = 0;
      item.photobook.add(item.photobookModel);
      // At once: this can run within updatePhotobook, after it has placed the photobook for this frame,
      // and the object still held its pose in the scene, so the frame drew it 2.5% large and off.
      seatInPhotobook(item);
      item.photobookModel.update(photobookLayout('spread'));
    }
    this.photobookShown = false;
    this.animateRead(0);
  }

  private returnPhotobook() {
    const item = this.items[this.reading];
    const collection = this.collections[this.reading];
    this.reading = -1;
    this.disposeMagazine();
    if (item) {
      const { photobook } = item;
      item.spin.add(photobook);
      item.photobookRest.decompose(photobook.position, photobook.quaternion, photobook.scale);
      photobook.renderOrder = 0;
      photobook.castShadow = false;
      photobook.visible = true;
      item.photobookTuck.value = 1;
      item.photobookBow.value = 0;
      photobook.add(item.photobookModel);
      item.photobookModel.goTo(0);
      if (item.photobookModel.layout !== 'spread') item.photobookModel.update(photobookLayout('spread'));
      // bajoelencuadre: back on the row as many sheets as it was made with (photobookPageCount), blank
      // inside; the artists list's hundred sheets, closed and tilted, showed through the cover. The next
      // opening loads its pages again (loadPhotobook).
      const rest = collection ? rowPageCount(collection) : item.photobookModel.pageCount;
      if (item.photobookModel.pageCount > rest) {
        const blank = Object.assign(document.createElement('canvas'), { width: 2, height: 2 });
        const pages = this.photobookWith(item, Array.from({ length: rest - 2 }, () => blank));
        item.photobookLoaded = item.photobookReady = false;
        item.photobookSources = pages;
        item.photobookModel.update({ pages, preload: pages.length });
      }
      item.stackLoft.value = blockLoft(item.paperThickness, item.sheetGap, Math.min(item.photobookModel.pageCount, rest));
      seatInPhotobook(item);
      item.photobookModel.update({ lighting: photobookLighting(false) });
    }
    this.fadeFloorShadow(0, 0);
    // Nothing casts a shadow any more: draw the map once more, empty, so the photobook's last pose
    // doesn't stay in it.
    this.renderer.shadowMap.needsUpdate = true;
    this.onPage?.(0, 0, 0, false);
    this.updateCursor();
  }

  private disposeMagazine() {
    this.photobookRequest += 1;
    if (this.magazine) this.magazine.enabled = false;
    this.magazine = null;
    this.pendingPages = null;
    this.magazineReady = this.photobookShown = this.closingPhotobook = false;
  }

  private reportPage() {
    const magazine = this.magazine;
    if (!magazine) return;
    const pages = magazine.visiblePages;
    this.onPage?.(pages[0] ?? 0, pages[pages.length - 1] ?? 0, magazine.pageCount, magazine.layout === 'single');
  }


  // Turns an item back to its front.
  private resetSpin(index: number) {
    this.settleSpin(index, 0);
  }

  // Eases an item to rest at a turn of `rest` (0 is the front, ±π the back), then wraps the angle
  // into one turn so later flips start from there.
  // A touch held still on the front item for flipHoldTime turns it over, or back: on touch a
  // horizontal drag browses the row, so the mouse's drag to turn the item isn't there.
  private holdFlip() {
    const press = this.press;
    if (!press || this.dragging || press.grabbed < 0 || this.opened >= 0) return;
    const item = this.items[press.grabbed];
    if (!item) return;
    press.held = true;
    this.settleSpin(press.grabbed, item.spinRest + Math.PI, C.flipDuration);
  }

  private settleSpin(index: number, rest: number, duration: number = C.resetDuration) {
    const item = this.items[index];
    if (!item) return;
    const settled = () => {
      item.resetTween = null;
      item.spinRest = rest - Math.PI * 2 * Math.round(rest / (Math.PI * 2));
      item.spinY += item.spinRest - rest;
    };
    this.killTween(item.resetTween);
    item.resetTween = null;
    if (Math.abs(item.spinX) < 0.001 && Math.abs(item.spinY - rest) < 0.001) {
      settled();
      return;
    }
    item.resetTween = this.tween(item, { spinX: 0, spinY: rest }, this.reducedMotion ? 0.15 : duration, ease.power3Out, settled);
  }

  // A fast mouse pass over an item nudges and twists it.
  private swipe(index: number) {
    const item = this.items[index];
    if (!item || this.reducedMotion || Math.hypot(this.move.speedX, this.move.speedY) < C.wipeMinSpeed) return;
    const push = C.wipePushMax;
    const twist = C.wipeSpinMax;
    item.pushVX += clamp(this.move.speedX * C.wipePush, -push, push);
    item.pushVY -= clamp(this.move.speedY * C.wipePush, -push, push);
    item.pushRotVY += clamp(this.move.speedX * C.wipeSpin, -twist, twist);
    item.pushRotVX += clamp(this.move.speedY * C.wipeSpin, -twist, twist);
    this.request();
  }

  // A click presses the item in, tilting around the point that was hit.
  private pressItem(index: number) {
    const item = this.items[index];
    if (!item || this.reducedMotion) return;
    item.pushVZ -= C.pressDepth;
    item.pushRotVY += this.hitUV.x * C.pressTilt;
    item.pushRotVX -= this.hitUV.y * C.pressTilt;
    this.request();
  }

  private updatePointer(event: MouseEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    this.pointer.x = (x / rect.width) * 2 - 1;
    this.pointer.y = -(y / rect.height) * 2 + 1;
    return { x, y, rect };
  }

  private pick(): number {
    const targets = this.items.filter((item) => item.group.visible).map((item) => item.pick);
    if (!targets.length) return -1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return -1;
    this.hitUV.x = hit.uv ? hit.uv.x * 2 - 1 : 0;
    this.hitUV.y = hit.uv ? hit.uv.y * 2 - 1 : 0;
    // userData is untyped; setCollections stores each pick mesh's item index there.
    return hit.object.userData.index as number;
  }

  // The view is changing: the intro or a jump plays, an item opens or closes, or the photobook comes
  // out or goes back. Clicks and drags that would change it again wait until it has finished
  // (moving along the row doesn't count).
  private viewBusy() {
    return Boolean(this.introTween || this.leaveTween || this.readTween || this.letterTween || this.closingPhotobook);
  }

  private updateCursor() {
    if (!this.press) {
      this.element.style.cursor = this.reading >= 0 || this.lettering >= 0 ? (this.overPage ? 'pointer' : 'default') : this.hovered >= 0 ? 'pointer' : 'grab';
    }
    const state: PointerState = {
      hovered: this.hovered, active: this.activeIndex(), opened: this.opened, dragging: this.dragging, busy: this.viewBusy(),
      reading: this.inPhotobook || this.inLetter, photobookOut: this.reading >= 0 || this.lettering >= 0, overPage: this.overPage,
      letter: this.inLetter && this.letterOpen >= 1 && !this.letterTween,
    };
    const key = Object.values(state).join();
    if (key === this.pointerState) return;
    this.pointerState = key;
    this.onPointer?.(state);
  }

  private onPointerMove(event: PointerEvent) {
    if (!this.ready || this.press || !this.canHover || event.pointerType !== 'mouse') return;
    this.updatePointer(event);
    const now = performance.now();
    const elapsed = now - this.move.time;
    this.move.time = now;
    if (elapsed < 120) {
      const scale = 16.7 / Math.max(8, elapsed);
      this.move.speedX = (event.clientX - this.move.x) * scale;
      this.move.speedY = (event.clientY - this.move.y) * scale;
    } else {
      this.move.speedX = this.move.speedY = 0;
    }
    this.move.x = event.clientX;
    this.move.y = event.clientY;
    this.pointerMoved = true;
    this.pointerInside = true;
    this.request();
  }

  private onPointerLeave() {
    this.pointerInside = false;
    if (this.press) return;
    this.pointerMoved = false;
    this.hovered = -1;
    this.overPage = null;
    this.updateCursor();
    this.request();
  }

  private onPointerDown(event: PointerEvent) {
    // In the photobook view a press on the pages is LeafThrough's.
    if (this.reading >= 0 || this.lettering >= 0) {
      return;
    }
    if (!this.ready || event.button !== 0 || !event.isPrimary || !this.items.length || this.viewBusy()) return;
    const point = this.updatePointer(event);
    const hit = this.pick();
    // While an item is open a drag does nothing, on the item or beside it: it neither turns an item
    // nor scrubs the row.
    const locked = this.opened >= 0;
    this.press = {
      id: event.pointerId,
      touch: event.pointerType !== 'mouse',
      startX: point.x, startY: point.y,
      lastX: point.x, lastY: point.y, lastTime: performance.now(),
      locked, spinVelocity: 0,
      // Only the item in front can be grabbed and turned.
      grabbed: !locked && hit >= 0 && Math.abs(hit - this.position) < 0.6 ? hit : -1,
      hold: 0, held: false,
    };
    // A touch held still on the front item turns it over (holdFlip).
    if (this.press.touch && this.press.grabbed >= 0) this.press.hold = window.setTimeout(() => this.holdFlip(), C.flipHoldTime * 1000);
    this.hovered = hit;
    window.addEventListener('pointermove', this.onPointerDrag, { passive: false });
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
    this.request();
  }

  private startDrag(event: PointerEvent) {
    // Only called from onPointerDrag, which has checked the press.
    if (!this.press) return;
    this.dragging = true;
    this.killTween(this.indexTween);
    this.indexTween = null;
    this.target = -1;
    this.resetWheel();
    this.inertia = 0;
    this.settle = 0;
    this.spinning = this.press.grabbed;
    if (this.items[this.spinning]) this.loadPhotobookBack(this.items[this.spinning], this.collections[this.spinning]);
    // Scrubbing the row closes an open item and turns the front item back to its front.
    if (this.spinning < 0 && !this.press.locked) {
      this.close();
      this.resetSpin(this.activeIndex());
    }
    this.element.style.cursor = 'grabbing';
    this.element.style.userSelect = 'none';
    this.updateCursor();
    const item = this.items[this.spinning];
    if (item) {
      this.killTween(item.resetTween);
      item.resetTween = null;
    }
    try { this.element.setPointerCapture(event.pointerId); } catch {}
  }

  private onPointerDrag(event: PointerEvent) {
    const press = this.press;
    if (!press || event.pointerId !== press.id) return;
    const point = this.updatePointer(event);
    if (!this.dragging) {
      const dx = point.x - press.startX;
      const dy = point.y - press.startY;
      if (Math.hypot(dx, dy) < C.dragStartDistance) return;
      clearTimeout(press.hold);
      // Horizontal touch drags browse instead of turning the front item.
      if (press.touch && Math.abs(dx) >= Math.abs(dy)) press.grabbed = -1;
      this.startDrag(event);
    }
    if (event.cancelable) event.preventDefault();
    const now = performance.now();
    const dx = point.x - press.lastX;
    const dy = point.y - press.lastY;
    const elapsed = Math.max(8, now - press.lastTime);
    press.lastX = point.x;
    press.lastY = point.y;
    press.lastTime = now;
    this.request();
    if (press.locked) return;

    const item = this.items[this.spinning];
    if (item) {
      const sensitivity = C.dragSensitivity * 0.0045;
      // The soft limit counts from where the item rests, front or back.
      item.spinY = item.spinRest + softSpin(item.spinY - item.spinRest, dx * sensitivity);
      item.spinX = softSpin(item.spinX, dy * sensitivity);
      press.spinVelocity += ((16.667 / elapsed) * dx * sensitivity - press.spinVelocity) * 0.5;
      return;
    }
    const span = press.touch ? C.touchDragSpan : 6 * C.dragSensitivity;
    const delta = -(dx / point.rect.width) * span;
    this.position = clamp(this.position + delta, 0, this.lastIndex);
    const velocity = clamp((16.667 / elapsed) * delta, -C.dragMaxVelocity, C.dragMaxVelocity);
    this.inertia += (velocity - this.inertia) * C.dragVelocitySmoothing;
  }

  private onPointerUp(event: PointerEvent) {
    this.endPress(event, false);
  }

  private onPointerCancel(event: PointerEvent) {
    this.endPress(event, true);
  }

  private endPress(event: PointerEvent, cancelled: boolean) {
    const press = this.press;
    if (!press || event.pointerId !== press.id) return;
    clearTimeout(press.hold);
    const wasDragging = this.dragging;
    const spinning = this.spinning;
    this.press = null;
    this.dragging = false;
    this.spinning = -1;
    // removeEventListener's options type has no passive; the cast keeps the call as it was.
    window.removeEventListener('pointermove', this.onPointerDrag, { passive: false } as AddEventListenerOptions);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    this.element.style.userSelect = '';
    this.updateCursor();
    try {
      if (this.element.hasPointerCapture(press.id)) this.element.releasePointerCapture(press.id);
    } catch {}
    this.request();
    // The release after a hold that turned the item is no tap.
    if (press.held && !wasDragging) {
      this.suppressClickUntil = performance.now() + 140;
      return;
    }
    if (!wasDragging) return;
    this.suppressClickUntil = performance.now() + 140;
    if (press.locked) {
      this.inertia = 0;
      return;
    }
    // The grabbed item, if one was (spinning is -1 otherwise) and it is still in the row.
    const item: RowItem | undefined = this.items[spinning];
    if (item) {
      // Turned past halfway, or flicked, the item turns over; otherwise it eases back to where it
      // rested. A pause before letting go counts as no flick.
      const turned = item.spinY - item.spinRest;
      const flick = performance.now() - press.lastTime < 80 && Math.abs(press.spinVelocity) > C.flipFlickVelocity;
      if (Math.abs(turned) > Math.PI / 2) this.settleSpin(spinning, item.spinRest + Math.sign(turned) * Math.PI, C.flipDuration);
      else if (flick) this.settleSpin(spinning, item.spinRest + Math.sign(press.spinVelocity) * Math.PI, C.flipDuration);
      else this.settleSpin(spinning, item.spinRest);
      this.inertia = 0;
      return;
    }
    if (cancelled) {
      this.inertia = 0;
      this.goTo(Math.round(this.position));
      return;
    }
    if (press.touch) {
      const direction = Math.abs(this.inertia) >= C.touchFlickVelocity ? Math.sign(this.inertia) : 0;
      const target = direction > 0 ? Math.floor(this.position) + 1 : direction < 0 ? Math.ceil(this.position) - 1 : Math.round(this.position);
      this.inertia = 0;
      this.goTo(target, 'flick');
      return;
    }
    // Mouse releases keep their momentum; the render loop applies friction and then snaps.
    if (this.reducedMotion) this.goTo(Math.round(this.position));
  }

  private onContextMenu(event: Event) {
    event.preventDefault();
  }

  private onClick(event: MouseEvent) {
    if (this.reading >= 0 || this.lettering >= 0) {
      return;
    }
    if (!this.ready || this.viewBusy()) return;
    if (performance.now() < this.suppressClickUntil) {
      event.preventDefault();
      return;
    }
    this.updatePointer(event);
    const hit = this.pick();
    if (hit < 0 || (this.opened >= 0 && hit !== this.opened)) return;
    this.resetWheel();
    if (hit !== this.activeIndex()) {
      this.pressItem(hit);
      this.goTo(hit, 'click');
      return;
    }
    // A click opens the front item; an open item closes from the page's Back button, Escape,
    // or Space.
    // bajoelencuadre: the front photobook opens in one go.
    this.openBook(hit);
  }

  private resetWheel() {
    clearTimeout(this.wheel?.timer);
    this.wheel = { timer: 0, armed: true, rising: false, total: 0, direction: 0, envelope: 0, peak: 0, count: 0, stepTime: 0, lastTime: 0, hasLast: false };
  }

  // One step per wheel gesture. Trackpad momentum is tracked as a decaying envelope so its
  // tail does not trigger extra steps, while a fresh flick or a held scroll still does.
  private onWheel(event: WheelEvent) {
    if (event.ctrlKey) return;
    event.preventDefault();
    if (!this.ready) return;
    let dx = event.deltaX;
    let dy = event.deltaY;
    if (event.deltaMode === 1) {
      dx *= 16;
      dy *= 16;
    } else if (event.deltaMode === 2) {
      dx *= window.innerWidth;
      dy *= window.innerHeight;
    }
    const delta = Math.abs(dx) > Math.abs(dy) * 1.25 ? dx : dy;
    const size = Math.abs(delta);
    const wheel = this.wheel;
    const now = performance.now();
    const gap = wheel.hasLast ? now - wheel.lastTime : Infinity;
    wheel.lastTime = now;
    wheel.hasLast = true;
    clearTimeout(wheel.timer);
    wheel.timer = window.setTimeout(() => this.resetWheel(), C.wheelIdleReset);
    const decayed = gap === Infinity ? 0 : wheel.envelope * Math.exp(-gap / C.wheelEnvelopeTau);
    // While an item is open the wheel neither moves the row nor closes the item. The gesture is still
    // followed, so the momentum tail of a swipe doesn't step the row once the item closes.
    if (this.opened >= 0) {
      Object.assign(wheel, { armed: false, rising: false, total: 0, count: 0, stepTime: now, envelope: Math.max(size, decayed), peak: Math.max(wheel.peak, size) });
      return;
    }
    if (size < C.wheelNoiseFloor) {
      wheel.envelope = decayed;
      return;
    }
    const rising = size > decayed * C.wheelRiseFactor;
    wheel.envelope = Math.max(size, decayed);
    if (!wheel.armed) {
      wheel.count += 1;
      wheel.peak = Math.max(wheel.peak, size);
      const sinceStep = now - wheel.stepTime;
      const paused = gap >= C.wheelPauseGap;
      const tick = gap >= C.wheelTickGap && wheel.count <= 2 && sinceStep >= C.wheelMinStepTick && size >= wheel.peak * C.wheelTickRatio;
      const flick = rising && sinceStep >= C.wheelMinStepFlick;
      const sustained = sinceStep >= C.wheelSustainDelay && wheel.envelope >= wheel.peak * C.wheelSustainRatio;
      if (!(paused || tick || flick || sustained)) return;
      wheel.armed = true;
      wheel.total = 0;
      wheel.direction = 0;
      wheel.rising = !(paused || tick || sustained);
    }
    const direction = delta > 0 ? 1 : -1;
    if (direction !== wheel.direction) {
      wheel.total = 0;
      wheel.direction = direction;
    }
    wheel.total += Math.min(wheel.rising ? Math.max(0, size - decayed) : size, C.wheelEventCap);
    if (wheel.total < C.wheelStepThreshold) return;
    Object.assign(wheel, { armed: false, rising: false, total: 0, count: 0, stepTime: now, peak: size });
    const current = this.targetIndex();
    const next = clamp(current + direction, 0, this.lastIndex);
    if (next !== current) this.goTo(next, 'wheel');
  }

  private resize() {
    const width = Math.max(1, this.element.clientWidth);
    const height = Math.max(1, this.element.clientHeight);
    const aspect = width / height;
    const narrow = width <= C.narrowWidth;
    const short = !narrow && height <= C.shortHeight && width > height;
    this.short = short;
    this.narrow = narrow;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    // Narrow viewports shrink the whole gallery so the front item still fits.
    this.gallery.scale.setScalar(C.galleryScale * clamp(aspect / 1.5, 0.45, 1));
    // The row larger (not the reader).
    const visibleHeight = 2 * Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2)) * C.cameraDistance;
    const frontHeight = C.photobookSize * MM * C.itemScale * this.gallery.scale.x;
    this.rowScale = short ? 1 : narrow ? C.rowScaleNarrow : Math.min(C.rowScale, (C.rowFitHeight * visibleHeight) / frontHeight);
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2)) * C.cameraDistance;
    const halfWidth = halfHeight * aspect;
    this.setLens(this.lens);
    // The photobook's page, as large as its open spread fits, or on phones its single page.
    this.photobookSingle = narrow;
    if (narrow) {
      this.photobookPage = Math.min(halfWidth * 2 * C.photobookFitPhone, halfHeight * 2 * C.photobookFitHeight);
    }
    else {
      // Desktop: the open photobook as large as fits between the info table's bottom (measured, at least
      // photobookTopReserve px; the title's size follows the window) and the bar's top
      // (photobookBottomReserve px up), with photobookArrowRoom px above and below it (the arrows go
      // under it); get photobookRaise centres it there.
      const css = window.innerHeight; // CSS px, like the measured table
      const top = Math.max(C.photobookTopReserve, document.querySelector('.collection-info')?.getBoundingClientRect().bottom ?? 0);
      // On short windows it never drops below photobookMinFit of the height, even if it then crowds them.
      const room = Math.max(C.photobookMinFit, (css - C.photobookBottomReserve - top - 2 * C.photobookArrowRoom) / css);
      this.photobookPage = Math.min(halfWidth * C.photobookFitWidth, halfHeight * 2 * room);
    }
    const layout = narrow ? 'single' : 'spread';
    if (this.photobookShown && this.magazine && this.magazine.layout !== layout) {
      this.magazine.update(photobookLayout(layout));
      this.relayPhotobook(this.reading);
    }
    // The shadow camera isn't scaled with the rig, so its frustum is in scene units.
    const [across, upDown] = C.photobookShadowReach;
    const page = this.photobookPage;
    const shadowCamera = this.photobookSun.shadow.camera;
    Object.assign(shadowCamera, { left: -across * page, right: across * page, top: upDown * page, bottom: -upDown * page, near: 0.5 * page, far: 12 * page });
    shadowCamera.updateProjectionMatrix();
    const stats = this.frameStats;
    const dpr = window.devicePixelRatio || 1;
    if (dpr !== stats.dpr || Math.abs(width * height - stats.area) > stats.area * 0.2) {
      this.quality = 0;
      stats.total = stats.count = 0;
    }
    stats.dpr = dpr;
    stats.area = width * height;
    this.applyPixelRatio();
  }

  private applyPixelRatio() {
    const width = Math.max(1, this.element.clientWidth);
    const height = Math.max(1, this.element.clientHeight);
    // Capped: a phone's 3× would be nine times a 1× screen's pixels, and its heat. MSAA smooths the
    // edges there (the renderer's antialias), not resolution: 2 on a phone ran hot and showed little.
    let ratio = Math.min(window.devicePixelRatio || 1, width <= 767 ? C.pixelRatioNarrow : C.pixelRatioWide);
    if (width * height * ratio * ratio > C.maxPixels) ratio = Math.sqrt(C.maxPixels / (width * height));
    this.renderer.setPixelRatio(ratio * QUALITY[this.quality]);
    this.renderer.setSize(width, height);
    this.request(3);
  }

  // Averages frame intervals while animating and lowers the resolution if the GPU can't keep up.
  private trackFrameTime(interval: number) {
    const stats = this.frameStats;
    stats.awake += 1;
    if (stats.awake < 3 || interval > 0.08 || this.quality >= QUALITY.length - 1) return;
    stats.total += interval;
    stats.count += 1;
    if (stats.count < 20) return;
    const average = stats.total / stats.count;
    stats.total = stats.count = 0;
    if (average <= C.slowFrame) return;
    this.quality = Math.min(QUALITY.length - 1, this.quality + (average > C.verySlowFrame ? 2 : 1));
    this.applyPixelRatio();
  }

  private request(frames = 2) {
    this.forceFrames = Math.max(this.forceFrames, frames);
    // A resize or screen update can request a frame from inside frame() itself. It has already
    // cleared raf at that point; scheduling here and again at the end creates parallel loops.
    if (this.raf || this.renderingFrame || this.destroyed) return;
    this.lastTime = performance.now();
    this.frameStats.awake = 0;
    this.raf = requestAnimationFrame(this.frame);
  }

  private onVisibility() {
    if (document.hidden) this.wasHidden = true;
  }

  private frame(now: number) {
    this.raf = 0;
    this.renderingFrame = true;
    try {
      this.renderFrame(now);
    } finally {
      this.renderingFrame = false;
    }
  }

  // One frame: the motion advanced by the time since the last, the scene drawn, the next frame
  // scheduled while anything moves.
  private renderFrame(now: number) {
    const interval = Math.max(0, now - this.lastTime) / 1000;
    const dt = Math.min(MAX_STEP, interval) * this.timeScale;
    this.trackFrameTime(interval);
    this.lastTime = now;
    // A hidden page isn't drawn, and the motion stops with it: back on the page, a flip, a flight
    // or an item turning over went on from where it was, finishing as late as the
    // time away. So the motion first catches up with that time, in undrawn steps of the longest
    // frame, up to longer than any of it takes. A frame that is only slow still steps at most
    // MAX_STEP, so a stall slows the motion rather than making it jump.
    if (this.wasHidden && !document.hidden) {
      this.wasHidden = false;
      for (let away = Math.min(CATCH_UP, interval - MAX_STEP) * this.timeScale; away > 0; away -= MAX_STEP) {
        const step = Math.min(MAX_STEP, away);
        this.updateTweens(step);
        this.advance(step, now);
      }
    }
    this.updateTweens(dt);

    if (this.pointerMoved || (this.pointerInside && !this.press)) {
      const moved = this.pointerMoved;
      this.pointerMoved = false;
      const hit = this.reading >= 0 || this.lettering >= 0 ? -1 : this.pick();
      const overPage = this.pageSide();
      if (hit !== this.hovered || overPage !== this.overPage) {
        // Only the mouse's own movement nudges an item, not an item gliding under a still pointer.
        if (hit >= 0 && hit !== this.hovered && !this.press && moved) this.swipe(hit);
        this.hovered = hit;
        this.overPage = overPage;
        this.updateCursor();
        this.forceFrames = Math.max(this.forceFrames, 2);
      }
    }

    const residual = this.advance(dt, now);
    if (this.frameJobs.length && !this.jobTimer) {
      this.jobTimer = window.setTimeout(() => {
        this.jobTimer = 0;
        const job = this.frameJobs.shift();
        if (job && !this.destroyed) {
          job.run();
          job.done();
        }
        this.request();
      });
    }
    carouselGlare.value = 1 - Math.max(this.read, this.letterOpen, this.aboutZoom);
    this.renderer.render(this.scene, this.camera);
    this.publishLetter();
    if (this.forceFrames > 0) this.forceFrames -= 1;
    const busy = this.press || this.inertia !== 0 || this.settle !== 0 || this.flow !== 0 || this.tweens.size || residual > 0.001 || this.forceFrames > 0 || this.frameJobs.length > 0;
    if (busy) {
      this.raf = requestAnimationFrame(this.frame);
      return;
    }
    this.publishBottom();
    if (this.quality > 0 && !this.qualityRecoveryTimer) {
      // Once the animation is idle, return to a sharp image. The adaptive renderer only lowered
      // resolution before, so a phone stayed blurry after a heavy stretch.
      this.qualityRecoveryTimer = window.setTimeout(() => {
        this.qualityRecoveryTimer = 0;
        if (this.destroyed || this.raf || this.quality === 0) return;
        this.quality = 0;
        this.frameStats.total = this.frameStats.count = 0;
        this.applyPixelRatio();
      }, 250);
    }
  }

  // Where the front item ends on screen (the open photobook's pages while reading), in px from the
  // stage's top, as --scene-bottom on the page: the arrows sit under it (style.css, .bottom-bar).
  // Published once the scene is still, so the arrows don't bob with the row's motion.
  // bajoelencuadre: the unfolded letter's place on the page (px, centred), as --letter-*, for the
  // poem laid over it (main.tsx). Every drawn frame once it has landed, so it is there as the poem shows.
  private publishLetter() {
    const letter = this.items[this.lettering]?.letter;
    if (!letter || this.letterOpen < 1) return;
    const [width, height] = [Math.max(1, this.element.clientWidth), Math.max(1, this.element.clientHeight)];
    BOTTOM_POINT.set((-C.letterWidth * MM) / 2, (C.letterHeight * MM) / 2, 0).applyMatrix4(letter.sheet.matrixWorld).project(this.camera);
    const [left, top] = [Math.round(((BOTTOM_POINT.x + 1) / 2) * width), Math.round(((1 - BOTTOM_POINT.y) / 2) * height)];
    const place = `${left} ${top} ${width - 2 * left} ${height - 2 * top}`;
    if (place === this.letterPlace) return;
    this.letterPlace = place;
    const style = document.documentElement.style;
    place.split(' ').forEach((value, n) => style.setProperty(`--letter-${['left', 'top', 'width', 'height'][n]}`, `${value}px`));
  }

  // The open photobook's sides too, as --scene-left and --scene-right: the page zoom buttons sit under each page.
  private publishBottom() {
    let bottom = -Infinity, left = Infinity, right = -Infinity;
    const project = (object: THREE.Object3D, x: number, y: number) => {
      BOTTOM_POINT.set(x, y, 0).applyMatrix4(object.matrixWorld).project(this.camera);
      bottom = Math.max(bottom, -BOTTOM_POINT.y);
      left = Math.min(left, BOTTOM_POINT.x);
      right = Math.max(right, BOTTOM_POINT.x);
    };
    const magazine = this.reading >= 0 && this.photobookShown ? this.magazine : null;
    if (magazine) {
      const { x, y, width, height } = magazine.bounds.pages;
      for (const u of [x, x + width]) for (const v of [y, y + height]) project(magazine, u, v);
    } else {
      // The pick plane stands for the item, in its place (not turned with its spin).
      const pick = this.items[this.active]?.pick;
      if (!pick) return;
      if (!pick.geometry.boundingBox) pick.geometry.computeBoundingBox();
      const box = pick.geometry.boundingBox;
      if (!box) return;
      for (const u of [box.min.x, box.max.x]) for (const v of [box.min.y, box.max.y]) project(pick, u, v);
    }
    const sides = magazine ? [left, right].map((x) => `${Math.round(((x + 1) / 2) * this.element.clientWidth)}px`) : [];
    if (sides.join() !== this.sceneSides && sides.every((side) => Number.isFinite(parseFloat(side)))) {
      this.sceneSides = sides.join();
      sides.forEach((side, n) => document.documentElement.style.setProperty(n ? '--scene-right' : '--scene-left', side));
    }
    const px = Math.round(((bottom + 1) / 2) * Math.max(1, this.element.clientHeight));
    if (!Number.isFinite(px) || px === this.sceneBottom) return;
    this.sceneBottom = px;
    document.documentElement.style.setProperty('--scene-bottom', `${px}px`);
  }

  // The motion over `dt` seconds: the row's scroll, the items, the view's pan and the photobook. Returns
  // how far the items still are from where they are headed (layout).
  private advance(dt: number, now: number) {
    const frames = Math.min(3, dt * 60);
    if (this.items.length && !this.dragging) {
      if (Math.abs(this.inertia) > 1e-5) {
        this.position += this.inertia * frames;
        this.inertia *= this.reducedMotion ? 0 : C.friction ** frames;
        if (Math.abs(this.inertia) < 4e-4) this.inertia = 0;
      }
      if (this.inertia === 0 && !this.indexTween) {
        // Critically damped-ish spring onto the nearest item.
        const nearest = Math.round(clamp(this.position, 0, this.lastIndex));
        const offset = nearest - this.position;
        if (offset !== 0 || Math.abs(this.settle) > 1e-5) {
          this.settle += offset * C.snapFreq * C.snapFreq * dt;
          this.settle *= Math.exp(-C.snapDamping * dt);
          this.position += this.settle * dt;
          if (Math.abs(nearest - this.position) < 8e-4 && Math.abs(this.settle) < 0.004) {
            this.position = nearest;
            this.settle = 0;
          }
        }
      }
    }
    this.position = clamp(this.position, -0.05, this.lastIndex + 0.05);

    // Smoothed scroll velocity drives the lean, bank and dip of the items.
    if (this.reducedMotion) {
      this.flow = 0;
    } else if (dt > 0) {
      const velocity = clamp((this.position - this.lastPosition) / dt, -40, 40);
      this.flow += (velocity - this.flow) * Math.min(1, dt * (Math.abs(velocity) > Math.abs(this.flow) ? 14 : 6));
      if (Math.abs(this.flow) < 0.01) this.flow = 0;
    }
    this.lastPosition = this.position;

    const active = this.activeIndex();
    if (this.items.length && active !== this.active) {
      this.active = active;
      this.onIndexChange(active);
      this.updateCursor();
    }

    const residual = this.layout(dt);
    this.updateViewPan();
    this.updateLetter();
    // Express the camera-facing landing in the spin group's space; the GLB and its video fly together.
    const item = this.items[this.zoomIndex];
    if (item?.frame) {
      const portrait = item.frame.group;
      portrait.position.copy(item.spin.worldToLocal(ZOOM_POINT.copy(this.camera.position))).multiplyScalar(this.aboutZoom * C.frameZoom);
      item.spin.getWorldQuaternion(PHOTOBOOK_SCRATCH.restQuaternion).invert();
      portrait.quaternion.slerpQuaternions(FACING_CAMERA, PHOTOBOOK_SCRATCH.restQuaternion, this.aboutZoom);
    }
    for (const item of this.items) {
      if (item.photobookModel.tick(now)) this.forceFrames = Math.max(this.forceFrames, 2);
    }
    this.updatePhotobook(dt);
    return residual;
  }

  // Turns the row: the diagonal, on phones too (as on a24.raviklaassens.com; there only the places
  // are square to the screen, see layout, which takes them back through the turn's inverse).
  private turnRow() {
    this.gallery.rotation.set(THREE.MathUtils.degToRad(C.galleryRotX), THREE.MathUtils.degToRad(C.galleryRotY), 0);
    this.unturn.copy(this.gallery.quaternion).invert();
  }

  // The photobook's view pan: once the photobook has lifted photobookPanFrom of the way the row slides
  // up out of view by viewPanRise and the camera goes to the reader's lens (setLens).
  private updateViewPan() {
    const away = viewPan(Math.max(this.read, this.letterOpen) - C.photobookPanFrom + C.viewPanFrom);
    this.gallery.position.x = 0;
    this.gallery.position.y = away * C.viewPanRise;
    this.gallery.position.z = 0;
    this.setLens(away);
    if (this.ready) this.gallery.visible = away < 0.999;
  }

  // As read goes from 0 to 1, the photobook lifts straight from where it lies in the row to the
  // reader, in one eased change of pose (see C.photobookEase).
  // The same magazine lies where it lands, closed on the cover in the same place, and keeps
  // its open spread centred. On a jump both drop out of view.
  private updatePhotobook(dt: number) {
    const item = this.items[this.reading];
    this.renderer.shadowMap.autoUpdate = Boolean(item);
    if (!item) {
      for (const each of this.items) each.trueShade.value = 0;
      this.photobookSun.intensity = 0;
      this.photobookAmbient.intensity = 0;
      this.photobookFloor.visible = false;
      return;
    }
    const t = this.read;
    // However many sheets the photobook has now, they span its paper block (see C.photobookSheetGap).
    const loft = blockLoft(item.paperThickness, item.sheetGap, item.photobookModel.pageCount);
    const { restPosition, restQuaternion, restScale, readPosition, readQuaternion, matrix, axis, tilt, heading, swing } = PHOTOBOOK_SCRATCH;
    // The reader keeps the camera setLens gives it. Account for its viewpoint during the lift,
    // keeping the intended reading height and angle without a second camera move.
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.position.z;
    const drop = ease.power3In(this.leave) * C.leaveDrop;
    // Include the lens shift used to raise the row on short screens. The reading centre
    // stays at photobookRaise on screen as that row-only framing disappears.
    readPosition.set(0, this.camera.position.y + (this.photobookRaise + this.camera.projectionMatrix.elements[9]) * halfHeight, 0);
    // The camera never turns: above the reader it frames it with a lens shift, looking straight
    // ahead. Tip the page back from that view's image plane, not toward the camera: facing a
    // camera about 26 degrees off its axis, the square page drew about 10% taller than wide.
    const readingPitch = THREE.MathUtils.degToRad(C.photobookTilt);
    readQuaternion.setFromAxisAngle(tilt, -readingPitch);
    const size = photobookReadingSize(this.photobookPage, this.camera.position.y, this.camera.position.z, readingPitch, readPosition.y);

    const { photobook } = item;
    if (photobook.visible) {
      item.spin.updateWorldMatrix(true, false);
      matrix.multiplyMatrices(item.spin.matrixWorld, item.photobookRest).decompose(restPosition, restQuaternion, restScale);
      // Lifted out of the row, it doesn't follow the row up as it pans away.
      restPosition.sub(this.gallery.position);
      // One change of pose, eased over the whole way: from its place in the row to the reader's
      // centre, from the row's diagonal to the reader's angle (its cover to the camera all the
      // way), and from its size in the row to reading size. Midway the paper arches, swings about its
      // height and leaps toward the camera, and lands flat and square.
      const settle = photobookEase(t);
      item.stackLoft.value = loft;
      photobook.position.lerpVectors(restPosition, readPosition, settle);
      const alive = Math.sin(Math.PI * settle);
      item.photobookBow.value = C.photobookBow * alive;
      photobook.position.z += C.photobookLeap * alive;
      // Its height on screen goes from the row's to the reader's on the same ease, whatever the
      // lens does meanwhile: the camera backing off as the lens lengthens would otherwise bend it.
      const lens = this.lens;
      this.setLens(0);
      this.camera.updateMatrixWorld();
      const from = heading.copy(restPosition).project(this.camera).y;
      this.setLens(lens);
      this.camera.updateMatrixWorld();
      const to = heading.copy(readPosition).project(this.camera).y;
      const now = heading.copy(photobook.position).project(this.camera).y;
      photobook.position.y += (from + (to - from) * settle - now) * (this.camera.position.z - photobook.position.z) / this.camera.projectionMatrix.elements[5];
      photobook.position.y -= drop;
      photobook.quaternion.slerpQuaternions(restQuaternion, readQuaternion, settle)
        .premultiply(swing.setFromAxisAngle(axis.set(0, 1, 0), -C.photobookSwing * alive));
      photobook.scale.setScalar(restScale.x + (size / (C.photobookSize * MM) - restScale.x) * settle);
      seatInPhotobook(item);
    }

    // The light comes in as the photobook arrives. The floor's shadow fades in once it has landed
    // (fadeFloorShadow); with zero opacity the floor stays hidden.
    const [lightFrom, lightUntil] = C.photobookLightIn;
    const lighting = ease.power3InOut(clamp((t - lightFrom) / (lightUntil - lightFrom), 0, 1));
    const [sunFrom, sunUntil] = C.photobookSunIn;
    this.photobookSun.intensity = (C.photobookTravelSun + (C.photobookSun - C.photobookTravelSun) * lighting)
      * ease.power3InOut(clamp((t - sunFrom) / (sunUntil - sunFrom), 0, 1));
    this.photobookSun.shadow.intensity = this.photobookSingle && this.photobookShown ? C.photobookSingleShadow : 1;
    this.photobookAmbient.intensity = (this.photobookSingle ? C.photobookAmbientSingle : C.photobookAmbient) * lighting;
    // bajoelencuadre: the paper's shading (withTrueColour) only once the photobook has landed, so no
    // fold or band of light crosses it on the way out of the row.
    const [shadeFrom, shadeUntil] = C.photobookShadeIn;
    item.trueShade.value = ease.power3InOut(clamp((t - shadeFrom) / (shadeUntil - shadeFrom), 0, 1));
    this.photobookFloor.material.opacity = C.photobookFloorShadow * this.floorShade;
    this.photobookFloor.visible = this.photobookFloor.material.opacity > 0;

    const magazine = this.magazine;
    if (magazine) this.updateShift(magazine, dt);
    // The rig, and the magazine with it: its pages lie on its z = 0 plane, where the photobook's back
    // page was.
    const rig = this.photobookRig;
    rig.quaternion.copy(readQuaternion);
    rig.scale.setScalar(size);
    axis.set(-this.photobookShift * size, 0, -(item.photobookDepth / C.photobookSize) * size / 2).applyQuaternion(readQuaternion);
    rig.position.copy(readPosition).add(axis);
    rig.position.y -= drop;
    if (!magazine) return;
    if (this.photobookShown) {
      item.stackLoft.value = loft;
      magazine.position.copy(rig.position);
      magazine.quaternion.copy(rig.quaternion);
      magazine.scale.copy(rig.scale);
    }
    // Back on its cover and centred on it again: the photobook takes over for the way back.
    if (this.closingPhotobook && magazine.page === 0 && !magazine.turning && Math.abs(this.photobookShift - 0.5) < 0.03) this.putPhotobookBack();
    if (this.swap && this.photobookShown) this.swapStep(magazine);
  }

  // Eases photobookShift toward where the magazine should be held in the middle.
  private updateShift(magazine: LeafThroughObject, dt: number) {
    // One page at a time, it always lies right of the spine. An open spread is centred as soon as
    // it opens; a closed one (on its cover or back page) only once the last turn has landed, so it
    // doesn't slide while a page is still turning.
    const pages = magazine.visiblePages;
    if (!this.photobookShown || magazine.layout === 'single') this.photobookTarget = 0.5;
    // bajoelencuadre: changing artist (swapStep), it stays where it is: centred on its cover for
    // the moment it is shut, it shook left and back as it opened again straight away.
    else if (this.swap) this.photobookTarget = this.photobookShift;
    else if (this.closingPhotobook) {
      // Closing, the photobook centres on its cover along with the pages turning back, a step a
      // page, so it arrives as the last one lands and the way back can start then (centred only
      // after the turn, the flight waited most of a second; all at once, it jumped ahead of it).
      const remaining = Math.max(0, magazine.page - 2);
      this.photobookTarget = 0.5 * (1 - (this.closingFrom > 0 ? remaining / this.closingFrom : 0));
    }
    else if (pages.length > 1) this.photobookTarget = 0;
    else if (!magazine.turning) this.photobookTarget = pages[0] === 0 ? 0.5 : -0.5;
    const target = this.photobookTarget;
    this.photobookShift += (target - this.photobookShift) * (this.reducedMotion ? 1 : Math.min(1, dt * C.photobookCentreFollow));
    if (Math.abs(target - this.photobookShift) < 0.001) this.photobookShift = target;
    else this.forceFrames = Math.max(this.forceFrames, 2);
  }

  // The camera, from the gallery (0) to the photobook view (1). The field of view narrows to viewFOV
  // while the camera backs off, so the z = 0 plane stays framed the same. The photobook is read
  // head-on from where the gallery's camera looks, as LeafThrough shows a magazine (seen from above,
  // its pages turned through the bottom, and drew taller than wide). The fog moves back with it.
  private setLens(amount: number) {
    this.lens = amount;
    const fov = C.cameraFOV + (C.viewFOV - C.cameraFOV) * amount;
    const distance = lensDistance(fov);
    this.camera.fov = fov;
    this.camera.position.set(0, 0, distance);
    // setViewOffset also sets the aspect to fullWidth / fullHeight, so the full size is the aspect by
    // 1, and the offsets are fractions of the height.
    const aspect = Math.max(1, this.element.clientWidth) / Math.max(1, this.element.clientHeight);
    // The raise on short screens (rowRaiseShort), as a fraction of the height; gone in the photobook view.
    const raise = this.short ? (C.rowRaiseShort / Math.max(1, this.element.clientHeight)) * (1 - amount) : 0;
    if (amount > 0 || raise) this.camera.setViewOffset(aspect, 1, 0, raise, aspect, 1);
    else {
      this.camera.clearViewOffset();
      this.camera.aspect = aspect;
    }
    this.camera.updateProjectionMatrix();
    // Gone as the reader's lights come in (photobookLightIn).
    const [lightFrom, lightUntil] = C.photobookLightIn;
    const galleryLight = 1 - ease.power3InOut(clamp((this.read - lightFrom) / (lightUntil - lightFrom), 0, 1));
    this.keyLight.intensity = C.keyIntensity * galleryLight;
    this.fillLight.intensity = C.fillIntensity * galleryLight;
    this.stripLight.intensity = C.topStripIntensity * galleryLight;
    this.rimLight.intensity = C.rimIntensity * clamp(1 - amount * 2.5, 0, 1) * galleryLight;
    this.ambientLight.intensity = (C.ambientIntensity + C.viewAmbient * amount) * galleryLight;
    this.scene.environmentIntensity = C.environmentIntensity * galleryLight;
    const fog = this.scene.fog as THREE.Fog;
    fog.near = 7 + distance - C.cameraDistance;
    fog.far = 14 + distance - C.cameraDistance;
  }

  // Places every item on a shallow arc, then eases each one toward its slot. Items further
  // from the front follow more loosely, so the row trails behind fast moves.
  private layout(dt: number) {
    const active = this.activeIndex();
    const moving = !this.reducedMotion;
    const lean = moving ? clamp(Math.sign(this.flow) * Math.sqrt(Math.abs(this.flow)) * C.flowLean, -C.flowLeanMax, C.flowLeanMax) : 0;
    const dip = moving ? Math.min(C.flowDipMax, Math.abs(this.flow) * C.flowDip) : 0;
    const follow = this.dragging ? C.followTight : C.followBase;
    const depth = Math.max(0.12, C.depthGap) * C.arcSpan;
    const narrow = this.narrow;
    let residual = 0;

    this.items.forEach((item, index) => {
      const offset = index - this.position;
      const distance = Math.abs(offset);
      const isActive = index === active;
      // The arc (desktop) or, on phones, places square to the screen (see C.phoneStep).
      const angle = narrow ? 0 : offset * C.arcStep;
      // Spread rowScale wider for its larger photobooks.
      const row = this.rowScale;
      let x = narrow ? 0 : Math.sin(angle) * C.hGap * C.arcSpan * row;
      let y = (isActive ? C.frontRaise : 0) - dip * (isActive ? 0.7 : 1) * row;
      let z = narrow ? 0 : (depth - Math.cos(angle) * depth) * row;
      if (narrow) {
        // The row stays turned; its places step across, down and back on screen, so the offset is
        // taken back through the turn (the group's scale is uniform and already in these numbers;
        // this.unturn is turnRow's, set in the constructor).
        const place = this.place.set(offset * C.phoneStep, -distance * C.phoneDrop, -distance * C.phoneRecede).multiplyScalar(row).applyQuaternion(this.unturn);
        x += place.x;
        y += place.y;
        z += place.z;
      }
      let rotX = 0;
      let rotY = -angle + lean * (isActive ? 1 : 1.12);
      const rotZ = -lean * C.flowBank * (isActive ? 0.7 : 1);
      // On phones the front one is phoneLeadScale and the others phoneSideScale, eased over the
      // last place so a move doesn't jump.
      const lead = Math.max(0, 1 - distance);
      const phoneScale = C.phoneSideScale + (C.phoneLeadScale - C.phoneSideScale) * lead;
      const desktopScale = isActive ? 1 : Math.max(C.inactiveScale, 1 - distance * C.inactiveStep);
      const restScale = (narrow ? phoneScale : desktopScale) * C.itemScale * row;
      let scale = restScale * this.intro.active;
      if (isActive) {
        // Intro: the front one rises from below and behind, turning from edge-on to the camera.
        const rest = 1 - this.intro.active;
        y -= rest * C.introRise;
        z -= rest * C.introBack;
        rotY += rest * THREE.MathUtils.degToRad(C.introTurn);
      }
      let visible = distance <= C.renderRadius + 0.5;
      if (!isActive) {
        // Intro: neighbours grow in from behind, staggered by distance.
        const others = clamp(this.intro.others, 0, 2);
        const delay = (Math.min(distance, C.flightStaggerMax) / C.flightStaggerMax) * C.flightStaggerIn;
        const progress = clamp((Math.min(1, others) - delay) / Math.max(0.1, 1 - C.flightStaggerIn), 0, 1);
        const grow = ease.glide(progress) + Math.max(0, others - 1);
        visible = visible && grow > C.flightPopScaleIn;
        scale = restScale * grow;
        z -= (1 - Math.min(1, grow)) * C.flightRecede;
      }
      item.group.visible = visible;

      // The hovered item tilts toward the cursor.
      const hoverTarget = this.hovered === index && this.spinning < 0 ? 1 : 0;
      item.hover += (hoverTarget - item.hover) * Math.min(1, dt * 10);
      if (item.hover > 0.001) {
        const tilt = item.hover * C.hoverTiltStrength;
        rotX += tilt * this.pointer.y;
        rotY += tilt * this.pointer.x;
      }

      const pushTotal = Math.abs(item.pushX) + Math.abs(item.pushY) + Math.abs(item.pushZ) + Math.abs(item.pushVX) + Math.abs(item.pushVY)
        + Math.abs(item.pushVZ) + Math.abs(item.pushRotX) + Math.abs(item.pushRotY) + Math.abs(item.pushRotVX) + Math.abs(item.pushRotVY);
      if (pushTotal > 8e-4) {
        const damping = Math.exp(-C.pushDamping * dt);
        const pull = Math.min(1, dt * C.pushReturn);
        item.pushX += item.pushVX * dt; item.pushVX *= damping; item.pushX -= item.pushX * pull;
        item.pushY += item.pushVY * dt; item.pushVY *= damping; item.pushY -= item.pushY * pull;
        item.pushZ += item.pushVZ * dt; item.pushVZ *= damping; item.pushZ -= item.pushZ * pull;
        item.pushRotX += item.pushRotVX * dt; item.pushRotVX *= damping; item.pushRotX -= item.pushRotX * pull;
        item.pushRotY += item.pushRotVY * dt; item.pushRotVY *= damping; item.pushRotY -= item.pushRotY * pull;
        x += item.pushX;
        y += item.pushY;
        z += item.pushZ;
        residual += pushTotal;
      } else if (pushTotal > 0) {
        Object.assign(item, { pushX: 0, pushY: 0, pushZ: 0, pushVX: 0, pushVY: 0, pushVZ: 0, pushRotX: 0, pushRotY: 0, pushRotVX: 0, pushRotVY: 0 });
      }

      const { position, rotation } = item.group;
      if (!item.placed) {
        position.set(x, y, z);
        rotation.set(rotX, rotY, rotZ);
        item.group.scale.setScalar(scale);
        item.placed = true;
      } else {
        const k = clamp(follow - distance * C.followFalloff, C.followMin, C.followTight);
        const amount = this.reducedMotion ? 1 : Math.min(1, dt * k);
        residual += Math.abs(x - position.x) + Math.abs(y - position.y) + Math.abs(z - position.z) + Math.abs(scale - item.group.scale.x)
          + Math.abs(rotX - rotation.x) + Math.abs(rotY - rotation.y) + Math.abs(rotZ - rotation.z) + Math.abs(hoverTarget - item.hover);
        position.x += (x - position.x) * amount;
        position.y += (y - position.y) * amount;
        position.z += (z - position.z) * amount;
        item.group.scale.setScalar(item.group.scale.x + (scale - item.group.scale.x) * amount);
        rotation.x += (rotX - rotation.x) * amount;
        rotation.y += (rotY - rotation.y) * amount;
        rotation.z += (rotZ - rotation.z) * amount;
      }

      // Tilt from a drag relaxes on its own; the turn (spinY) settles when the drag ends.
      if (this.spinning !== index && !item.resetTween) {
        item.spinX += (0 - item.spinX) * Math.min(1, dt * 2.5);
        if (Math.abs(item.spinX) < 1e-4) item.spinX = 0;
        residual += Math.abs(item.spinX);
      }
      item.spin.rotation.x = item.spinX + item.pushRotX;
      item.spin.rotation.y = item.spinY + item.pushRotY;
      item.group.renderOrder = Math.round(500 + position.z * 10 - index * 0.01);
    });
    return residual;
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.qualityRecoveryTimer);
    clearTimeout(this.loadTimer);
    cancelAnimationFrame(this.raf);
    clearTimeout(this.wheel.timer);
    clearTimeout(this.jobTimer);
    this.resizeObserver.disconnect();
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointerleave', this.onPointerLeave);
    this.element.removeEventListener('click', this.onClick);
    this.element.removeEventListener('contextmenu', this.onContextMenu);
    this.element.removeEventListener('wheel', this.onWheel);
    document.removeEventListener('visibilitychange', this.onVisibility);
    // removeEventListener's options type has no passive; the cast keeps the call as it was.
    window.removeEventListener('pointermove', this.onPointerDrag, { passive: false } as AddEventListenerOptions);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    // Emptying the catalog is no loading progress to report.
    this.onProgress = undefined;
    this.setCollections([]);
    const { geometries, materials } = this.shared;
    [...Object.values(geometries), ...Object.values(materials)].forEach((resource) => resource.dispose());
    this.photobookFloor.geometry.dispose();
    this.photobookFloor.material.dispose();
    this.photobookSun.shadow.dispose();
    this.environment.dispose();
    this.renderer.dispose();
    // Switching artists makes a new scene; free the context now rather than at garbage collection,
    // since browsers only keep a few alive.
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
