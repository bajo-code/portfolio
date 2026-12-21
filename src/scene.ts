import * as THREE from 'three';
import { LeafThroughObject, withSoftBasicShadows } from 'leafthrough';
import type { LightingOptions, PageDescriptor, PageSource, PaperDeform } from 'leafthrough';

// A page given as a descriptor (the image with what is on it) rather than the image itself.
const isPageDescriptor = (page: PageSource): page is PageDescriptor => typeof page === 'object' && page !== null && 'src' in page;
// The pages a booklet is made with, and has on the row: its covers and its inside, blank until opened.
const rowPageCount = (album: Album) => Math.max(4, album.bookletPageCount ?? ((album.bookletScans?.length ?? 1) + 1) * 2);
// The printed sides the booklet is bound with: its pages, or one a photo of its artists (as a
// phone shows them) and its covers, whichever is more.
const boundPageCount = (album: Album) => Math.max(rowPageCount(album), 2 + (album.artists ?? []).reduce((sum, artist) => sum + artist.photos.length, 0));
// Its paper block's thickness in mm, by its leaves and covers (see C.bookletLeaf).
const blockThickness = (album: Album) => clamp(Math.ceil(boundPageCount(album) / 2) * C.bookletLeaf + 2 * C.bookletCoverBoard, C.bookletBlockMin, C.bookletBlockMax);
// How many times its LeafThrough gap the sheets stand apart (stackLoft), `pages` of them spanning a
// `block` mm paper block at `sheetGap` mm a gap.
const blockLoft = (block: number, sheetGap: number, pages: number) => block / (sheetGap * Math.max(1, Math.ceil(pages / 2) - 1));
// What a page shows (its image, whatever its alt), to tell whether two pages are the same.
const sourceKeyOf = (page: PageSource | undefined) => (page && isPageDescriptor(page) ? page.src : page);
// Pages given as links load around the ones in view (C.bookletPreload); images and canvases, all at once.
const bookletPreload = (pages: PageSource[]) => (pages.some((page) => typeof sourceKeyOf(page) === 'string') ? C.bookletPreload : pages.length);
import type { Album } from './collection';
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
  // The invisible jewel case the booklet sits in, in millimetres: nothing of it is drawn, but the
  // booklet's flight is computed from its lid and body (makeCase). A standard case is 142 × 125 ×
  // 10.4 mm, hinged on the left. Back to front: base plate, tray, booklet, lid plate.
  caseWidth: 142, caseHeight: 125, caseDepth: 10.4, lidPlate: 1.5, lidFlange: 8, basePlate: 1, caseWall: 1, hingeInset: 1,
  // bookletBulgeRoom: room in the booklet's bounds over its paper block for the cover's resting bulge.
  bookletSize: 120, bookletBulgeRoom: 1.2, bookletInset: 5, trayDepth: 5,
  // The paper block: the booklet is as thick as its leaves, bookletLeaf mm each (photo paper; 160
  // pages make 12 mm), and its two covers, bookletCoverBoard mm each, kept within bookletBlockMin
  // and bookletBlockMax mm. In the row and in flight its walls, bookletBlockInset mm inside the
  // covers' edges (the spine half that outside its edge), show the stacked page edges: hairlines
  // of bookletEdgeLine on bookletEdgePaper, the covers' edges bookletEdgeCover, bookletEdgeRough
  // rough; the spine is the album's colour. Edge-on it read as a single sheet.
  bookletLeaf: 0.15, bookletCoverBoard: 0.3, bookletBlockMin: 1.2, bookletBlockMax: 14, bookletBlockInset: 0.4,
  bookletEdgePaper: '#f5f5f3', bookletEdgeLine: '#d4d4d2', bookletEdgeCover: '#e0e0de', bookletEdgeRough: 0.9,
  // The page edges as a stack of real sheets, as photobook edges look (paperEdgeMaps, drawn once
  // per album from its id): bookletEdgeTexels texels a leaf across the edge (64 to 1024), the
  // 256-texel width repeating every bookletEdgeTile mm along it. Each leaf is up to
  // bookletEdgeSpacing thicker or thinner, bookletEdgeTone lighter or darker, its hairlines wavering
  // bookletEdgeWobble of a leaf along the edge, with fibres of bookletEdgeGrain. Relief (a normal
  // map at bookletEdgeRelief): each leaf stands up to bookletEdgeStagger mm proud or back, and each
  // signature of bookletEdgeSignature leaves (16 pages) bookletEdgeSignatureStagger mm; between
  // leaves a groove bookletEdgeGroove mm deep and bookletEdgeGrooveWidth of a leaf wide, between
  // signatures bookletEdgeSignatureGroove times that and bookletEdgeSignatureShade darker. The
  // fore-edge bows: its ends draw in bookletEdgeBow mm (pressed at the spine), its corners rounded
  // bookletEdgeCorner mm; both stay inside bookletBlockInset, so the block keeps its bounds.
  bookletEdgeTexels: 8, bookletEdgeTile: 40, bookletEdgeSpacing: 0.25, bookletEdgeTone: 0.035, bookletEdgeWobble: 0.25, bookletEdgeGrain: 0.03,
  bookletEdgeRelief: 0.6, bookletEdgeStagger: 0.02, bookletEdgeSignature: 8, bookletEdgeSignatureStagger: 0.03,
  bookletEdgeGroove: 0.03, bookletEdgeGrooveWidth: 0.2, bookletEdgeSignatureGroove: 1.6, bookletEdgeSignatureShade: 0.08,
  bookletEdgeBow: 0.25, bookletEdgeCorner: 1,
  // Lid: half-round tabs on the top and bottom flanges hold the booklet's edges, lidTabInset in
  // from each side of the booklet (the paper leaves past them, setBookletRoll).
  lidTabInset: 16, lidTabRadius: 5,
  printRough: 0.5, caseScale: 0.78,
  // Opening: the case turns square to the camera and tips back by openTilt degrees, like a book
  // lying open on a table seen from the front (no sideways angle). It comes forward and settles at
  // openScale, the neighbours move aside and back (on screen), then the lid swings open: flat, to
  // lidOpenAngle degrees, or on screens narrowWidth px wide or less only to lidOpenAngleNarrow,
  // with both halves rising from the hinge like a book opened from both sides, since the flat case
  // is very wide for a phone. There the open case is scaled to the screen's width less
  // openFitPadding px each side (openFit). On short landscape screens (shortHeight px tall or less,
  // a phone turned sideways) it lies flat and is scaled to fit between openFitShortMargin px top
  // and bottom, where the top bar and the caption are. There the wordmark is much shorter than the
  // caption, so the picture is raised rowRaiseShort px (the row) or openRaiseShort px (an open case)
  // to leave the same gap above the front case as below it (setLens).
  openDuration: 1.3, lidOpenAngle: 180, lidOpenAngleNarrow: 110, narrowWidth: 650, openFitPadding: 32,
  shortHeight: 500, openFitShortMargin: 100, openTilt: 24, openScale: 0.62, openForward: 0.3, openSpread: 5, openRecede: 1.6,
  rowRaiseShort: 10, openRaiseShort: 17,
  // The row, after a24.raviklaassens.com's (by the author of the Discography base): its unit and
  // camera are this scene's (60 mm makes the 120 mm booklet its 2-unit disc; camera 4.4 away at
  // 40°), so its numbers carry over as they are. On desktop an arc, turned galleryRotX and
  // galleryRotY degrees (the diagonal) and scaled galleryScale: the booklet d places from the front
  // sits arcStep·d radians round, its sine times hGap·arcSpan across and depthGap·arcSpan·(1 − cos)
  // toward the camera in the row's space, turned back to the middle; the front one raised
  // activeDiscY, the others smaller by inactiveStep a place down to inactiveScale. On phones
  // (narrowWidth px wide or less) the row keeps its turn but its places are square to the screen:
  // each place phoneStep across, phoneDrop down and phoneRecede back, the neighbours peeking at the screen's edges, the front
  // one phoneLeadScale and the others phoneSideScale (as on a24.raviklaassens.com: 1.5 and 0.6).
  galleryScale: 1.08, hGap: 2.3, depthGap: 1, arcStep: 0.35, arcSpan: 2.4, activeDiscY: 0.06, galleryRotX: -30, galleryRotY: -30, inactiveScale: 0.8, inactiveStep: 0.12,
  phoneStep: 2.05, phoneDrop: 0.55, phoneRecede: 0.5, phoneLeadScale: 1.5, phoneSideScale: 0.6,
  // The row (its places and booklets, not the open case or the reader) is rowScale larger, as
  // large as A24's discs (about half the width at 1449 × 1278), its front booklet no taller than
  // rowFitHeight of the screen so the header and caption stay clear; on phones rowScaleNarrow, the
  // neighbours still peeking; not on short landscape screens.
  rowScale: 1.56, rowScaleNarrow: 0.88, rowFitHeight: 0.62,
  // Keep the near plane outside the scene but close enough to its objects to resolve paper
  // layers reliably. A 0.1 near plane wasted most depth precision in empty space by the camera.
  cameraDistance: 4.4, cameraFOV: 40, cameraNear: 1, exposure: 0.86, environmentIntensity: 1, fogColor: '#efefef',
  ambientIntensity: 0.25, keyIntensity: 0.75, keyColor: '#fff9e8', keyX: 3.5, keyY: -8, fillIntensity: 0.3, rimIntensity: 0.75, rimColor: '#499ff5', topStripIntensity: 1.9,
  // The booklet's shadow (its sun's, see bookletSun) has its edges softened over shadowSoft texels,
  // with LeafThrough's demo's depth and normal biases (shadowBias) against acne. The key light was
  // tried as the caster too: from below and to the right, its shadow fell where the paper hid it
  // and only hazed the cover with self-shadowing, and every lit material sampled a second map.
  shadowSoft: 3, shadowBias: [-0.0007, 0.002],
  hoverTiltStrength: 0.21, dragSensitivity: 0.95, dragVelocitySmoothing: 0.32, dragMaxVelocity: 0.5, friction: 0.89,
  maxSpinAngle: 180, resetDuration: 1.2, dragStartDistance: 5, snapDuration: 0.46,
  // A drag on the front case turns it over to its back when released past halfway, or when faster
  // than flipFlickVelocity (radians per frame); a touch held still on it for flipHoldTime s turns
  // it over too, or back (on touch a drag browses the row). It stays there until the gallery
  // moves. An open case doesn't turn; it only
  // tilts toward the cursor at openHoverTilt of the usual hover tilt.
  flipFlickVelocity: 0.07, flipDuration: 0.9, flipHoldTime: 0.45, openHoverTilt: 0.4,
  flowLean: 0.055, flowLeanMax: 0.3, flowBank: 0.32, flowDip: 0.014, flowDipMax: 0.09,
  followTight: 15, followBase: 11, followFalloff: 1.15, followMin: 6.5, snapFreq: 9.5, snapDamping: 12,
  wipePush: 0.012, wipePushMax: 0.5, wipeSpin: 0.009, wipeSpinMax: 0.4, wipeMinSpeed: 9, pushDamping: 4.5, pushReturn: 3.4, pressDepth: 0.55, pressTilt: 1.5,
  // The intro (a24.raviklaassens.com's entry), with the energy ease (ease.glide): the front booklet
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
  // The booklet view: once the booklet starts round the cylinder (bookletPanStart) the row slides up
  // out of view by viewPanRise over viewPanFrom to viewPanUntil of a pan interval (viewPan), while
  // the camera's lens lengthens to viewFOV degrees (it backs off to keep the framing, setLens).
  // viewAmbient is added to the ambient light as the lens comes in, but the ambient light fades
  // with the gallery's lights (bookletLightIn), so it shows only briefly before the reader's lights.
  viewFOV: 18, viewAmbient: 0.9, viewPanFrom: 0.2, viewPanUntil: 0.7, viewPanRise: 4.4,
  // A jump to another view (the wordmark, the browser's Back, a pasted link) doesn't play the steps
  // in between: the booklet drops leaveDrop down out of view over leaveDuration seconds (the page
  // fades the gallery out meanwhile, and in again with the intro), then the intro plays into the new
  // view (show()). The cases don't shrink back first: seen, that read as the gallery resetting.
  leaveDuration: 0.6, leaveDrop: 4.4,
  // Take the page stack out as by hand: from the holders it rises on an arc that eases, first
  // bookletEntrySpan mm to bookletEntryAngle degrees, steep enough to clear the hinge strip beside
  // it, then bookletLiftRun mm on a bookletLiftRadius mm arc (one gentle arc reached the strip,
  // and a straight line after the bend read as one angle), then goes round a big cylinder, its axis
  // along the spine, bookletCylinder mm in radius (more than the booklet is wide). Each point
  // follows that path, so the paper bends round the cylinder and the whole booklet goes round its
  // axis, not its own centre. Its centre starts round the cylinder some 30 mm after the paper
  // leaves the holders (bookletTurnFrom), past the hinge pins, and from there its pose changes
  // once, smoothly, to the reader's: from lying tilted in the open case to flat, growing to reading
  // size, and shifting so the way round ends at the reader's centre (the case leaves upward on
  // its own). On phones the
  // paper leaves the other way, fore-edge first over the open edge of the partly open lid (over
  // the hinge it ran into the raised disc half), bent bookletEntryAngleNarrow degrees over
  // bookletEntrySpanNarrow mm to rise over the lid's stops at once, then on for
  // bookletLiftRunNarrow mm on a gentle bookletLiftRadiusNarrow mm arc (straight, it read as one
  // angle), and round a wider, bookletCylinderNarrow mm cylinder, off the screen's side on the way.
  // The roll takes bookletRollUntil of the way, eased by a smootherstep
  // (bookletEase: 0 linear, 1 full); free, it eases to a stop on the cylinder's line nearest the
  // camera as it lands, and
  // the row pans away (viewPan), no earlier than bookletPanFrom. Carrying and settling
  // overlap the roll; there is no rigid flip. In flight it is kept bookletFlightMargin px
  // (bookletFlightMarginShort on short screens) inside the screen's top and bottom, counting
  // bookletFlightDepth mm for the stack's bulge (more half the paper block's thickness over
  // bookletBlockMin), and bookletClearance mm clear of the tray and
  // lid, easing in over a bookletClearanceApron mm apron beside the case.
  // It lands tipped back bookletTilt degrees from the camera's image plane (any tilt draws the
  // square page taller than wide under the camera's lens shift; 8 read 6% too tall, and tilted to
  // face the camera itself, 10%) and bookletRaise of the half-height up, as large as
  // its open spread fits: bookletFitWidth of the screen's width and bookletFitHeight of its
  // height (one page at a time on screens narrowWidth px wide or less, bookletFitPhone of the
  // width). It stays on the cover until a page is turned; the spread then glides to stay
  // centred as it opens and closes (bookletCentreFollow, a rate a second).
  readDuration: 2.4, unreadDuration: 1.9, bookletCylinder: 100, bookletCylinderNarrow: 150,
  bookletEntrySpan: 25, bookletEntryAngle: 28, bookletLiftRun: 69, bookletLiftRadius: 400,
  bookletEntrySpanNarrow: 14, bookletEntryAngleNarrow: 40, bookletLiftRunNarrow: 110, bookletLiftRadiusNarrow: 200,
  bookletFrameSpan: 140, bookletLipSteep: 10, bookletLevelUntil: 0.7,
  bookletRollUntil: 1, bookletEase: 1,
  bookletPanFrom: 0.4,
  bookletFlightMargin: 64, bookletFlightMarginShort: 44, bookletFlightDepth: 6, bookletClearance: 1, bookletClearanceApron: 10,
  bookletTilt: 0, bookletRaise: 0.03,
  bookletFitWidth: 0.9, bookletFitHeight: 0.64, bookletMinFit: 0.45, bookletTopReserve: 220, bookletBottomReserve: 62, bookletTopReservePhone: 190, bookletBottomReservePhone: 66, bookletArrowRoom: 80, bookletCentreFollow: 7,
  // bajoelencuadre: on a phone the page nearly the screen's width (at 0.82 its photos read too
  // small), centred between the info table and the artist bar (get bookletRaise).
  bookletFitPhone: 0.96,
  // Use the same gently formed paper in the lid and reader. Its resting curve fits under
  // the lid without depth compression, so extraction never inflates it into a new shape.
  bookletWrinkles: 0.055, bookletBulge: 0.22,
  // LeafThrough's gap between stacked sheets, in mm a sheet, so they sort by real depth (also from
  // behind) instead of meeting at the spine. Each draw widens it (stackLoft) so the sheets span the
  // paper block's thickness (bookletLeaf), in the row, in flight and open, whatever their number:
  // LeafThrough's piles either side of the spine then follow the reading. The bounds sit that much
  // deeper in the lid, the cover still under its plate.
  bookletSheetGap: 0.007,
  // bajoelencuadre: of a booklet's pages given as links (the setlist's), only those within
  // bookletPreload of the ones in view are loaded (LeafThrough frees the rest). The sheets keep
  // bookletSheetGap however many there are: drawn closer (to keep a hundred sheets as thin as
  // twenty), the inner sheets showed through the cover.
  bookletPreload: 6,
  // Picking an artist in the setlist, the booklet waits on its cover for the new first spread's
  // pages up to bookletSwapWait seconds before it opens on them.
  bookletSwapWait: 0.8, bookletCloseTurns: 3,
  // Closed (in the row and in flight), the sheets under the one facing the camera (the cover, or
  // the back page) draw in bookletTuck mm from their outer edges, inside the paper block's walls.
  // The cover bulges most, so in a tilted view the flatter sheets under it showed past its edges as
  // a broken white line. Open in the reader they are whole.
  bookletTuck: 1.5,
  // The booklet view's own light, as LeafThrough lights its own scene: a directional light from
  // bookletSunAt in the magazine's frame (LeafThrough's default for a spread), bookletSun strong,
  // coming in to bookletTravelSun over the bookletSunIn part of the way out (from the start, so
  // the lifting paper casts its shadow at once; from 0.3 it had none until it was
  // clear of the case) and to bookletSun over bookletLightIn, when the reader's fill comes in and
  // the gallery's lights and environment go. That part of the way ends while the paper still
  // moves: over the last 0.26 it went on after the paper had all but stopped (from 0.9 the roll
  // moves under a pixel a step), so the settled booklet was lit differently from the landing one. It casts the pages' shadows, on each other and on a floor
  // under them (bookletFloorShadow opacity, LeafThrough's default, for a spread as in the library),
  // within bookletShadowReach page widths of the spine (across, up and down) on a bookletShadowMap
  // px map. The floor's shadow fades in over bookletShadowIn s once the booklet has landed and the
  // pages answer, and out over bookletShadowOut s as the way back starts: in flight, high over the
  // floor, it was large and heavy, and switched on at the landing it read as a step. The floor lies
  // bookletFloorGap mm under the pages: with the gentle resting curve the shadow is a hairline along
  // the cover's right and lower edges (a booklet flat on a table casts no more); a wider gap would
  // move it out from under the paper.
  // Keep directional/hemisphere lighting for page turns. The gallery's fill lights and
  // environment fade out as the row leaves.
  bookletSun: 2, bookletTravelSun: 1.6, bookletSunIn: [0, 0.35], bookletShadeIn: [0.86, 1], bookletLightIn: [0.6, 0.86], bookletSunAt: [-3.5, 1.3, 4.1], bookletAmbient: 1.5, bookletAmbientSingle: 1.7,
  bookletAmbientSky: '#ffffff', bookletAmbientGround: '#a1aeaf', bookletSingleShadow: 0.4,
  bookletFloorShadow: 0.15, bookletShadowIn: 0.6, bookletShadowOut: 0.25, bookletFloorGap: 0.24, bookletShadowReach: [1.3, 0.9], bookletShadowMap: 2048,
} as const;

// overBooklet: the pointer is over the open case's booklet; busy: the view is changing (see
// viewBusy), when nothing that would change it again works. reading: the booklet view is wanted (from openBooklet() until closeBooklet());
// bookletOut: the booklet is out of its case (until it is back in the lid); overPage: the side of the
// booklet's spine the pointer is over, on its pages ('prev' left, where a click turns back, 'next'
// right), or null.
export type PageSide = 'prev' | 'next';
export interface PointerState { hovered: number; active: number; opened: number; dragging: boolean; overBooklet: boolean; busy: boolean; reading: boolean; bookletOut: boolean; overPage: PageSide | null }

export interface SceneOptions {
  onProgress?: (loaded: number, total: number) => void;
  onReady?: () => void;
  onPointer?: (state: PointerState) => void;
  // The inside pages of case `index`'s booklet (the scene adds its cover and back page), and which
  // of them show once it is out: the first and last visible page and how many there are.
  // bajoelencuadre: single, for a phone's one page at a time (a booklet can be laid out for it).
  bookletPages?: (index: number, single: boolean) => Promise<PageSource[]>;
  // loops: whether the last page turns too, back onto the cover (see bookletLayout).
  onPage?: (first: number, last: number, count: number, loops: boolean) => void;
  fogColor?: string;
  // The case in front when the gallery first appears, and whether it is already open then (both from
  // the page's URL).
  startIndex?: number;
  openOnReveal?: boolean;
  // Also from the URL: the open case's booklet is already out.
  readOnReveal?: boolean;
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

// Spring offsets and velocities from a swipe or a press (see swipe, pressCase and layout).
interface Push {
  pushX: number; pushY: number; pushZ: number; pushVX: number; pushVY: number; pushVZ: number;
  pushRotX: number; pushRotY: number; pushRotVX: number; pushRotVY: number;
}

type PrintPart = 'cover' | 'bookletBack';

interface JewelCase extends Push {
  group: THREE.Group;
  spin: THREE.Group;
  body: THREE.Group;
  lid: THREE.Group;
  booklet: THREE.Mesh;
  pick: THREE.Mesh;
  prints: Record<PrintPart, THREE.MeshStandardMaterial>;
  bookletModel: LeafThroughObject;
  // The walls of the closed booklet's paper block (makePaperBlock), its thickness in mm, and the
  // depth of the bounds that hold it and the cover's bulge, in mm.
  paperBlock: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
  paperThickness: number;
  bookletDepth: number;
  // bajoelencuadre: 0 to 1, how far the booklet's pages show their photos as the files are,
  // without the scene's light, tone mapping, show-through or grain (withTrueColour).
  trueColour: { value: number };
  // 0 to 1, how much of the paper's shading (its bend, the turning sheets' shadows) shows over the
  // photos: none in the row and on the way out, all of it once the booklet is open in the reader.
  trueShade: { value: number };
  bookletSources: PageSource[];
  // The inside pages' textures, made and uploaded by the gallery (loadBooklet), freed with the case.
  bookletTextures: THREE.Texture[];
  bookletReady: boolean;
  bookletLoaded: boolean;
  // Whether the cover is the album's artwork rather than the stand-in, and whether it is its
  // small first copy, with the full size still to come (sharpenArt).
  artLoaded: boolean;
  artSmall: boolean;
  // Whether the booklet's back page has been asked for (loadBookletBack).
  backLoaded: boolean;
  // How the whole page stack bends, including its shadow passes.
  bend: THREE.IUniform<THREE.Vector4>;
  // How far the sheets under the outer one are tucked in, 0 to 1 (see bookletTuck).
  bookletTuck: { value: number };
  // How far the bend has relaxed, 0 to 1 (see bookletBent): the carried paper lands flat.
  bookletFlatten: { value: number };
  // LeafThrough's gap between the sheets, in mm, and how many times wider it draws, so the sheets
  // span the paper block (see C.bookletSheetGap).
  sheetGap: number;
  stackLoft: { value: number };
  disposed: boolean;
  open: number;
  openTween: Tween | null;
  hover: number;
  spinX: number;
  spinY: number;
  spinRest: number;
  resetTween: Tween | null;
  placed: boolean;
  // Where the booklet sits in the lid, to put it back after reading.
  bookletRest: THREE.Matrix4;
}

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
  // The timer for a touch held still on the front case (holdFlip), and whether it turned the case.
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

// Depths through the closed (invisible) case in millimetres, measured from its centre, plus the
// hinge line and the booklet's centre across. The booklet's flight keeps clear of the tray's front
// and the lid's inside (frameFlyingBooklet). The insert is gone but its layer stays as spacing:
// trayFront, the booklet's flight surface, is measured from it.
const CASE = (() => {
  const back = -C.caseDepth / 2;
  const insert = back + C.basePlate + 0.05;
  const trayFront = insert + 0.05 + C.trayDepth;
  const lidInner = C.caseDepth / 2 - C.lidPlate;
  return {
    trayFront, lidInner,
    hingeX: -C.caseWidth / 2 + C.hingeInset,
    bookletX: C.caseWidth / 2 - C.bookletInset - C.bookletSize / 2,
  };
})();

// How far the camera sits for a field of view of `fov` degrees, framing the z = 0 plane as the
// gallery's camera does.
const lensDistance = (fov: number) => (C.cameraDistance * Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2))) / Math.tan(THREE.MathUtils.degToRad(fov / 2));

// Preserve the intended projected page height under the reader's camera.
// Solve the perspective projection of the tilted page's two vertical endpoints for its size.
function bookletReadingSize(page: number, cameraY: number, distance: number, pitch: number, readY?: number, raise: number = C.bookletRaise) {
  const baseTan = Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2));
  const y = baseTan * C.cameraDistance * raise;
  const basePitch = THREE.MathUtils.degToRad(C.bookletTilt);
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

// Reused by updateBooklet every frame.
const TUCK_SCRATCH = { point: new THREE.Vector3(), matrix: new THREE.Matrix4() };
// Reused by publishBottom.
const BOTTOM_POINT = new THREE.Vector3();
const BOOKLET_SCRATCH = {
  paper: new THREE.Vector3(),
  restPosition: new THREE.Vector3(), restQuaternion: new THREE.Quaternion(), restScale: new THREE.Vector3(),
  readPosition: new THREE.Vector3(), readQuaternion: new THREE.Quaternion(), backUp: new THREE.Quaternion(), turn: new THREE.Quaternion(),
  matrix: new THREE.Matrix4(), axis: new THREE.Vector3(), tilt: new THREE.Vector3(1, 0, 0),
  centre: new THREE.Vector3(), normal: new THREE.Vector3(), heading: new THREE.Vector3(), shift: new THREE.Vector3(), untilt: new THREE.Quaternion(), still: new THREE.Quaternion(), point: new THREE.Vector3(), caseMatrix: new THREE.Matrix4(), lidMatrix: new THREE.Matrix4(), bounds: new Float64Array(17 * 9 * 2 * 3), roll: new THREE.Vector4(), ray: new THREE.Ray(),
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

// Keeps a dragged case from spinning freely past roughly half a turn in the same direction.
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
// booklet's paper was shaded all over in flight and lightened in one frame as a phone's reader
// eased the shadow to bookletSingleShadow. The renderer uses three's basic shadows, which read the
// depth themselves, and each material that takes the booklet's shadow does PCF's soft lookup in its
// own shader with LeafThrough's withSoftBasicShadows, as the booklet's paper does. False if that
// can't soften this three.js's basic shadows, leaving PCF.
const SHADOW_INCLUDE = '#include <shadowmap_pars_fragment>';
const softBasicShadows = withSoftBasicShadows(SHADOW_INCLUDE) !== SHADOW_INCLUDE;

// Gives a material that takes the booklet's shadow the soft lookup above. Chains onto any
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

// A stable 0 to 1 value per album, so each keeps its own generated art.
function seedFrom(text: string | number) {
  let hash = 2166136261;
  for (const char of String(text)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967295;
}

// The booklets' paper grain starts empty: a worker generates it (procedural.ts) and
// fillProcedural puts it in.
function makeSharedResources(renderer: THREE.WebGLRenderer) {
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const geometries = {
    casePick: new THREE.PlaneGeometry(C.caseWidth * MM, C.caseHeight * MM),
  };
  const materials = {
    pick: new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide, depthWrite: false }),
  };
  // The paper grain every booklet shares (makeCase); LeafThrough wraps it in a texture of its own.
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

function makeFallbackArt(album: Album, index: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const background = ctx.createLinearGradient(0, 0, 1024, 1024);
  background.addColorStop(0, album.accent || '#dcc5a2');
  background.addColorStop(1, album.color || '#3b3a36');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 1024, 1024);

  const motif = album.motif || 'rings';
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
    ctx.fillStyle = album.color || '#3b3a36';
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
  ctx.fillText((album.artist || '').toUpperCase(), 105, 120);
  ctx.letterSpacing = '0px';
  fitText(ctx, shownTitle(album).toUpperCase(), 720, 88);
  const words = shownTitle(album).toUpperCase().split(' ');
  let lines = [''];
  for (const word of words) {
    const candidate = `${lines.at(-1)} ${word}`.trim();
    if (ctx.measureText(candidate).width > 715 && lines.at(-1)) lines.push(word);
    else lines[lines.length - 1] = candidate;
  }
  lines = lines.slice(0, 3);
  lines.forEach((line, lineIndex) => ctx.fillText(line, 105, 795 + lineIndex * 93));
  ctx.font = '500 22px Arial, sans-serif';
  ctx.fillText(`${album.year || ''}     /     ${String(index + 1).padStart(2, '0')}`, 108, 968);

  // A little print texture keeps the generated sample artwork from feeling flat.
  for (let n = 0; n < 2300; n++) {
    const x = (n * 73.71) % 1024;
    const y = (n * 129.43) % 1024;
    ctx.fillStyle = n % 2 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.045)';
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  return canvas;
}

// A booklet page from an image, cropped to fill the square.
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
// (public/albums/<id>/) carry the title, so it is painted over in the paper's own tone, sampled
// from the print, and left blank; the rest of the design stays.
// The bands are the title's in those files (cover: bottom-aligned above «PRÓXIMAMENTE», up to two
// lines; back: one centred line above the site's name).
// Measured from public/albums/coleccion-02…06/cover.webp and booklet-back.webp (one layout for all
// five), in shares of the square: where the paper tone is sampled, the band painted over (x, y,
// width, height). New art with another layout needs them measured again.
const SOON_TITLE = {
  paperAt: [0.5, 0.3],
  cover: { band: [0.07, 0.52, 0.9, 0.29] },
  bookletBack: { band: [0, 0.78, 1, 0.077] },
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

// A plain back page for booklets without a scan: the album colour, the artist name small at the foot.
function makeBookletBackCanvas(album: Album) {
  const size = C.artResolution;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = album.color || '#3b3a36';
  ctx.fillRect(0, 0, size, size);
  const shade = ctx.createLinearGradient(0, 0, size, size);
  shade.addColorStop(0, 'rgba(255,255,255,.08)');
  shade.addColorStop(1, 'rgba(0,0,0,.3)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = album.accent || '#dcc5a2';
  ctx.font = '500 20px Arial, sans-serif';
  ctx.letterSpacing = '8px';
  ctx.textAlign = 'center';
  ctx.fillText((album.artist || '').toUpperCase(), size / 2, size - 90);
  return canvas;
}

// The booklet view's case pan, lens and easing while the case is visible.
function viewPan(t: number) {
  return ease.power3InOut(clamp((t - C.viewPanFrom) / (C.viewPanUntil - C.viewPanFrom), 0, 1));
}

// The point of the way at which `fed` of the roll's whole length has been fed through.
function bookletFedAt(lidAngle: number, side: number, fed: number) {
  const total = bookletFrontArc(lidAngle, side) + C.bookletSize * MM;
  let low = 0, high = 1;
  for (let n = 0; n < 20; n++) {
    const middle = (low + high) / 2;
    if (bookletEase(middle) < fed / total) low = middle;
    else high = middle;
  }
  return high * C.bookletRollUntil;
}

// Wait until the booklet starts round the cylinder, out from under the lid, then give the case the
// complete pan interval (viewPan). Multiplying by the extraction amount used to compress/accelerate
// that pan; started as the paper left the holders, the lid's flange rose into its trailing corner.
function bookletPanStart(lidAngle: number, side: number) {
  return Math.max(C.bookletPanFrom, bookletFedAt(lidAngle, side, bookletTurnFrom(side)));
}

// The way out of the holders, in mm: the bend up to the entry angle, and the run after it, on a
// gentle arc (its turn, radians a scene unit).
function bookletEntrySpan(side: number) {
  return side > 0 ? C.bookletEntrySpan : C.bookletEntrySpanNarrow;
}
function bookletLiftRun(side: number) {
  return side > 0 ? C.bookletLiftRun : C.bookletLiftRunNarrow;
}
// The cylinder's radius, scene units: wider on phones, where the booklet may leave the screen.
function bookletCylinder(side: number) {
  return (side > 0 ? C.bookletCylinder : C.bookletCylinderNarrow) * MM;
}
function bookletLiftTurn(side: number) {
  return 1 / ((side > 0 ? C.bookletLiftRadius : C.bookletLiftRadiusNarrow) * MM);
}

// The length of the path up to the cylinder's line nearest the camera.
function bookletFrontArc(lidAngle: number, side: number, radius = bookletCylinder(side)) {
  const lifted = bookletEntryAngle(lidAngle, side) + bookletLiftRun(side) * MM * bookletLiftTurn(side);
  return (bookletEntrySpan(side) + bookletLiftRun(side)) * MM + (Math.PI - lifted) * radius;
}

// How far the paper has been pulled when its centre starts round the cylinder: out of the holders
// (110 mm) and some 30 mm on, past the hinge pins. The pose change starts there too: started as the
// paper left the holders, the booklet turned and dropped the moment its edge came free.
function bookletTurnFrom(side: number) {
  return (bookletEntrySpan(side) + bookletLiftRun(side) + C.bookletSize / 2 - (C.lidTabInset - C.lidTabRadius - 1)) * MM;
}

// How far the roll has gone, from the eased feed: exactly that while the paper is held, then
// easing to a stop (a Hermite curve, monotone) with its centre on the cylinder's line nearest the
// camera as it lands, the turn done with everything else. Followed on, the centre went off the
// cylinder along the exit; stopped there sooner, the paper went on unrolling about it after the
// booklet had stopped, a pause and then more.
function bookletPlaced(rolled: number, lidAngle: number, side: number) {
  const inset = (C.lidTabInset - C.lidTabRadius - 1) * MM;
  const total = bookletFrontArc(lidAngle, side) + C.bookletSize * MM;
  const held = (C.bookletSize * MM - inset) / total;
  const front = (bookletFrontArc(lidAngle, side) + C.bookletSize * MM / 2 - inset) / total;
  if (rolled <= held) return rolled;
  const u = (rolled - held) / (1 - held);
  return held + (1 - held) * u * (1 - u) * (1 - u) + (front - held) * u * u * (3 - 2 * u);
}

function bookletEase(t: number) {
  // Zero velocity and acceleration at both ends; one continuous move, with a more
  // deliberate ease into extraction and out of the landing than the former sine curve.
  const eased = t * t * t * (t * (t * 6 - 15) + 10);
  return t + (eased - t) * C.bookletEase;
}

// The entry bend beside the holders, in radians. Over the hinge of a partly open case it adds
// the lid's tilt, to clear the raised body half; over the open edge it only rises over the stops.
function bookletEntryAngle(lidAngle: number, side: number) {
  return THREE.MathUtils.degToRad(side > 0 ? C.bookletEntryAngle + 180 - lidAngle : C.bookletEntryAngleNarrow);
}

// Configure the continuous travelling bend; the paper's curl is independent of its travel.
// side 1 feeds the paper out spine first, over the hinge; -1, the mirror image, fore-edge first
// over the lid's open edge and its stops.
// progress: how much of it has been fed through, 0 to 1, already eased.
function setBookletRoll(progress: number, lidAngle: number, side: number, roll: THREE.Vector4, radius = bookletCylinder(side)) {
  const angle = bookletEntryAngle(lidAngle, side);
  const arc = bookletFrontArc(lidAngle, side, radius);
  const feed = (arc + C.bookletSize * MM) * progress;
  const inset = (C.lidTabInset - C.lidTabRadius - 1) * MM;
  const entry = -C.bookletSize * MM / 2 + inset * ease.power3Out(clamp(feed / inset, 0, 1));
  roll.set(entry, feed, side * radius, angle);
  return Math.max(0, feed + entry - C.bookletSize * MM / 2);
}

// The roll's path, as how far the paper has turned `feed` along it: flat in the case, its edge
// lifted the entry angle over bookletEntrySpan, slid out straight for bookletLiftRun with that
// lift (clear of the tray beside it), then round the cylinder to its line nearest the camera
// (pi), and straight on. The shader's bookletAngleAt is the same.
function bookletPathAngle(feed: number, roll: THREE.Vector4) {
  const side = Math.sign(roll.z), entrySpan = roll.w > 1e-4 ? bookletEntrySpan(side) * MM : 0;
  const run = entrySpan + bookletLiftRun(side) * MM, turn = bookletLiftTurn(side);
  if (feed <= 0) return 0;
  if (feed < entrySpan) return roll.w * feed / entrySpan;
  if (feed < run) return roll.w + (feed - entrySpan) * turn;
  return Math.min(Math.PI, roll.w + (run - entrySpan) * turn + (feed - run) / Math.abs(roll.z));
}

// The paper's direction integrated along the path from 0 to `feed`, its angle less `centre` and
// scaled by k (see bookletBent): exact, as the paper turns evenly on the arcs and runs straight
// between them. The shader's bookletAlong is the same.
function bookletAlong(feed: number, roll: THREE.Vector4, k: number, centre: number, out: THREE.Vector2) {
  if (feed <= 0) return out.set(Math.cos(-k * centre), Math.sin(-k * centre)).multiplyScalar(feed);
  const radius = Math.abs(roll.z), side = Math.sign(roll.z), entrySpan = roll.w > 1e-4 ? bookletEntrySpan(side) * MM : 0;
  const run = entrySpan + bookletLiftRun(side) * MM, turn = bookletLiftTurn(side), lifted = roll.w + (run - entrySpan) * turn;
  const rounded = run + (Math.PI - lifted) * radius;
  out.set(0, 0);
  const piece = (start: number, end: number, angle: number, rate: number) => {
    if (end <= start) return;
    const a = k * (angle - centre), b = k * (angle + rate * (end - start) - centre);
    if (Math.abs(b - a) < 1e-4) out.x += (end - start) * Math.cos((a + b) / 2), out.y += (end - start) * Math.sin((a + b) / 2);
    else out.x += (end - start) / (b - a) * (Math.sin(b) - Math.sin(a)), out.y += (end - start) / (b - a) * (Math.cos(a) - Math.cos(b));
  };
  if (entrySpan > 0) piece(0, Math.min(feed, entrySpan), 0, roll.w / entrySpan);
  piece(entrySpan, Math.min(feed, run), roll.w, turn);
  piece(run, Math.min(feed, rounded), lifted, 1 / radius);
  piece(rounded, feed, Math.PI, 0);
  return out;
}

// Where the point of the booklet at x is on the roll's path, in its rest frame: across, out
// (negative, toward the open case), and its angle. Roll uniform: entry x, distance fed, radius,
// and the entry angle. A negative radius mirrors the whole path across the booklet's centre (see
// setBookletRoll). Both CPU placement and the sheet shader sample this same length-preserving
// path, the shader relative to the booklet's centre (bookletBent).
function bookletRoll(x: number, roll: THREE.Vector4, result: THREE.Vector3) {
  if (roll.z === 0) return result.set(x, 0, 0);
  const side = Math.sign(roll.z), feed = roll.x + roll.y - side * x;
  const along = bookletAlong(feed, roll, 1, 0, BENT_SCRATCH.along);
  return result.set(side * (roll.x - along.x), -along.y, -side * bookletPathAngle(feed, roll));
}

// LeafThrough's deform hook: it forms each sheet (and its pile gap), then hands us the point to
// bend in the closed booklet's frame. It applies to the colour and shadow passes alike in both
// reading layouts, and the library takes normals from the bent shape.
// halfDepth: half the bounds' depth, in scene units; the paper bends about the bounds' middle.
function bookletDeform(bend: THREE.IUniform<THREE.Vector4>, flatten: THREE.IUniform<number>, tuck: THREE.IUniform<number>, halfDepth: THREE.IUniform<number>): PaperDeform {
  return {
    uniforms: { bookletBend: bend, bookletFlatten: flatten, bookletTuck: tuck, bookletHalfDepth: halfDepth },
    glsl: `
uniform vec4 bookletBend;
uniform float bookletFlatten;
uniform float bookletTuck;
uniform float bookletHalfDepth;
float bookletAngleAt(float feed, float entrySpan, float run, float turn, float radius) {
  if (feed <= 0.0) return 0.0;
  if (feed < entrySpan) return bookletBend.w * feed / entrySpan;
  if (feed < run) return bookletBend.w + (feed - entrySpan) * turn;
  return min(PI, bookletBend.w + (run - entrySpan) * turn + (feed - run) / radius);
}
vec2 bookletPiece(float start, float end, float angle, float rate, float k, float centre) {
  if (end <= start) return vec2(0.0);
  float a = k * (angle - centre), b = k * (angle + rate * (end - start) - centre);
  if (abs(b - a) < 1e-4) return (end - start) * vec2(cos((a + b) / 2.0), sin((a + b) / 2.0));
  return (end - start) / (b - a) * vec2(sin(b) - sin(a), cos(a) - cos(b));
}
vec2 bookletAlong(float feed, float entrySpan, float run, float turn, float radius, float k, float centre) {
  if (feed <= 0.0) return feed * vec2(cos(-k * centre), sin(-k * centre));
  float lifted = bookletBend.w + (run - entrySpan) * turn, rounded = run + (PI - lifted) * radius;
  vec2 sum = vec2(0.0);
  if (entrySpan > 0.0) sum += bookletPiece(0.0, min(feed, entrySpan), 0.0, bookletBend.w / entrySpan, k, centre);
  sum += bookletPiece(entrySpan, min(feed, run), bookletBend.w, turn, k, centre);
  sum += bookletPiece(run, min(feed, rounded), lifted, 1.0 / radius, k, centre);
  return sum + bookletPiece(rounded, feed, PI, 0.0, k, centre);
}
// As bookletBent on the CPU.
vec3 bookletBent(float x) {
  if (bookletBend.z == 0.0) return vec3(x, 0.0, 0.0);
  float side = sign(bookletBend.z), radius = abs(bookletBend.z), k = 1.0 - bookletFlatten;
  float entrySpan = bookletBend.w > 1e-4 ? (side > 0.0 ? ${C.bookletEntrySpan * MM} : ${C.bookletEntrySpanNarrow * MM}) : 0.0;
  float run = entrySpan + (side > 0.0 ? ${C.bookletLiftRun * MM} : ${C.bookletLiftRunNarrow * MM});
  float turn = side > 0.0 ? ${1 / (C.bookletLiftRadius * MM)} : ${1 / (C.bookletLiftRadiusNarrow * MM)};
  float centreFeed = bookletBend.x + bookletBend.y, feed = centreFeed - side * x;
  float centre = bookletAngleAt(centreFeed, entrySpan, run, turn, radius);
  vec2 delta = bookletAlong(feed, entrySpan, run, turn, radius, k, centre) - bookletAlong(centreFeed, entrySpan, run, turn, radius, k, centre);
  return vec3(-side * delta.x, -delta.y, -side * k * (bookletAngleAt(feed, entrySpan, run, turn, radius) - centre));
}
// From page units to the closed booklet's millimetre frame, bent, and back.
vec3 deformSheet(vec3 p, vec2 uv) {
  // A tucked sheet draws in from its outer edges; the spine stays where it is.
  p.xy *= 1.0 - bookletTuck * vec2(${C.bookletTuck / C.bookletSize}, ${2 * C.bookletTuck / C.bookletSize});
  float size = ${(C.bookletSize * MM).toFixed(6)};
  float halfDepth = bookletHalfDepth;
  vec3 paper = vec3((p.x - 0.5) * size, p.y * size, p.z * size - halfDepth);
  vec3 bent = bookletBent(paper.x);
  paper = vec3(bent.x + sin(bent.z) * paper.z, paper.y, bent.y + cos(bent.z) * paper.z);
  return vec3(paper.x / size + 0.5, paper.y / size, (paper.z + halfDepth) / size);
}`,
  };
}

// The paper at x as the roll bends it, relative to its centre and the centre's tangent: along
// that tangent, out from it, and its angle (the shader's bookletBent is the same). flatten (0 to 1)
// relaxes the bend: every angle along the paper from its centre is scaled by 1 - flatten, which
// keeps its length, so at 1 it lies flat wherever it is on the roll.
function bookletBent(x: number, roll: THREE.Vector4, flatten: number, result: THREE.Vector3) {
  if (roll.z === 0) return result.set(x, 0, 0);
  const side = Math.sign(roll.z), k = 1 - flatten;
  const centreFeed = roll.x + roll.y, feed = centreFeed - side * x, centre = bookletPathAngle(centreFeed, roll);
  const { along: at, alongCentre } = BENT_SCRATCH;
  bookletAlong(feed, roll, k, centre, at).sub(bookletAlong(centreFeed, roll, k, centre, alongCentre));
  return result.set(-side * at.x, -at.y, -side * k * (bookletPathAngle(feed, roll) - centre));
}
const BENT_SCRATCH = { along: new THREE.Vector2(), alongCentre: new THREE.Vector2() };

// The page object's place inside the booklet's bounds: a page (120 mm) to its unit, the cover's
// spine edge at the bounds' left and its pages at their back face. The paper block's walls lie
// in the same frame.
function seatInBooklet(item: Pick<JewelCase, 'bookletModel' | 'paperBlock' | 'bookletDepth'>) {
  for (const part of [item.bookletModel, item.paperBlock]) {
    part.position.set(-C.bookletSize * MM / 2, 0, -item.bookletDepth * MM / 2);
    part.quaternion.identity();
    part.scale.setScalar(C.bookletSize * MM);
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

// The paper block's page edges for an album `thickness` mm thick: a colour canvas and a normal map
// from the same leaves (see C.bookletEdge*), row 0 the cover's side. Drawn once per album and
// thickness, the same every time (seeded by its id); the walls repeat them along their length.
// shortcut: never cleared, one pair of canvases per album and thickness, fine for the fixed
// gallery; clear it in setAlbums if collections ever swap in one page.
const EDGE_MAPS = new Map<string, { map: HTMLCanvasElement; normal: HTMLCanvasElement }>();
function paperEdgeMaps(album: Album, thickness: number) {
  const key = `${album.id}:${thickness}`;
  const cached = EDGE_MAPS.get(key);
  if (cached) return cached;
  let seed = Math.floor(seedFrom(`${album.id}:edge`) * 4294967295);
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const spread = () => 2 * random() - 1;
  const leaves = Math.ceil(boundPageCount(album) / 2);
  // The texture's height: bookletEdgeTexels rows for each leaf's worth of the thickness, kept to 64..1024 rows.
  const width = 256, height = clamp(Math.ceil((C.bookletEdgeTexels * thickness) / C.bookletLeaf), 64, 1024);
  const cover = Math.max(2, Math.round((height * C.bookletCoverBoard) / thickness));
  // Each leaf: its share of the paper's rows, tone and how far it stands proud (mm); each line
  // between leaves (0 and leaves are the covers'): its place, waver, strength and whether it
  // parts two signatures. A waver runs whole cycles (1 to 3) across the 256 texels, so the tile
  // repeats seamlessly; a hairline's strength is 0.45 to 1 (none fainter than about half).
  const share = Array.from({ length: leaves }, () => 1 + C.bookletEdgeSpacing * spread());
  const total = share.reduce((sum, value) => sum + value, 0);
  const tone = share.map(() => C.bookletEdgeTone * spread());
  const signatureOffset = Array.from({ length: Math.ceil(leaves / C.bookletEdgeSignature) }, () => C.bookletEdgeSignatureStagger * spread());
  const offset = share.map((_, leaf) => signatureOffset[Math.floor(leaf / C.bookletEdgeSignature)] + C.bookletEdgeStagger * spread());
  const leafRows = (height - 2 * cover) / leaves;
  const lines = Array.from({ length: leaves + 1 }, (_, line) => {
    const inner = line > 0 && line < leaves;
    return {
      at: cover + ((height - 2 * cover) * share.slice(0, line).reduce((sum, value) => sum + value, 0)) / total,
      waver: inner ? C.bookletEdgeWobble * leafRows * random() : 0,
      cycles: 1 + Math.floor(random() * 3),
      phase: random(),
      strength: 0.45 + 0.55 * random(),
      signature: inner && line % C.bookletEdgeSignature === 0,
    };
  });
  const streak = Float32Array.from({ length: height }, () => spread());
  const heights = new Float32Array(width * height);
  const colour = new Uint8ClampedArray(width * height * 4);
  const rgb = (hex: string) => [16, 8, 0].map((shift) => (parseInt(hex.slice(1), 16) >> shift) & 255);
  const [paper, hairline, board] = [rgb(C.bookletEdgePaper), rgb(C.bookletEdgeLine), rgb(C.bookletEdgeCover)];
  const place = new Float32Array(leaves + 1);
  for (let x = 0; x < width; x++) {
    lines.forEach((line, i) => { place[i] = line.at + line.waver * Math.sin(2 * Math.PI * (line.cycles * x / width + line.phase)); });
    let leaf = 0;
    for (let y = 0; y < height; y++) {
      const at = y + 0.5;
      while (leaf < leaves - 1 && at >= place[leaf + 1]) leaf++;
      const nearest = at - place[leaf] < place[leaf + 1] - at ? leaf : leaf + 1;
      const line = lines[nearest], deeper = line.signature ? C.bookletEdgeSignatureGroove : 1;
      const groove = Math.exp(-(((at - place[nearest]) / (C.bookletEdgeGrooveWidth * leafRows * deeper)) ** 2));
      // bookletEdgeStagger also scales the fibre grain's relief (below), not only the leaves' offsets.
      const grain = C.bookletEdgeGrain * (0.5 * streak[y] + spread());
      const onCover = at < place[0] || at >= place[leaves];
      heights[y * width + x] = (onCover ? 0 : offset[leaf]) - C.bookletEdgeGroove * deeper * groove + grain * C.bookletEdgeStagger;
      const weight = Math.min(1, groove * line.strength * deeper);
      const shade = 1 + (onCover ? 0 : tone[leaf]) + grain - (line.signature ? C.bookletEdgeSignatureShade * groove : 0);
      const base = onCover ? board : paper, pixel = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) colour[pixel + channel] = (base[channel] + (hairline[channel] - base[channel]) * weight) * shade;
      colour[pixel + 3] = 255;
    }
  }
  // The normal map: the heights' slopes in mm a mm, along the edge (wrapping, as the texture
  // repeats) and across it (row 0 is up the texture, so its slope is down the rows).
  const normal = new Uint8ClampedArray(width * height * 4);
  const alongMm = C.bookletEdgeTile / width, acrossMm = thickness / height;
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

// The paper block between a closed booklet's covers, `thickness` mm, in the page object's frame (a
// page 1 wide, the spine up the y axis, the back page on z = 0): its top, bottom and fore-edge
// walls, one band round the bowed fore-edge and its rounded corners, show the stacked page edges
// (paperEdgeMaps), and the spine wall is the album's colour.
// The walls bend with the sheets (the same deform, without the tuck), so they follow the paper
// round the cylinder in flight. Hidden with the bounds once the booklet opens in the reader.
function makePaperBlock(album: Album, thickness: number, anisotropy: number, deform: PaperDeform) {
  const inset = C.bookletBlockInset / C.bookletSize, top = thickness / C.bookletSize;
  const edge = 1 - inset, half = 0.5 - inset, spine = -inset / 2;
  const high = (x: number) => top + restingLift(x) * C.bookletBulge;
  const low = (x: number) => restingLift(x) * C.bookletBulge * BACK_LIFT;
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  const geometry = new THREE.BufferGeometry();
  // A wall along a path of points (x, y), from the back page's height to the cover's, facing out
  // (dy, -dx) of the path there; its texture runs along it a repeat every C.bookletEdgeTile mm.
  const wall = (points: [number, number][], group: number) => {
    const start = index.length, first = position.length / 3;
    let along = 0;
    points.forEach(([x, y], i) => {
      const [before, after] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]];
      const [dx, dy] = [after[0] - before[0], after[1] - before[1]];
      const length = Math.hypot(dx, dy);
      if (i > 0) along += Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) * C.bookletSize / C.bookletEdgeTile;
      position.push(x, y, low(x), x, y, high(x));
      normal.push(dy / length, -dx / length, 0, dy / length, -dx / length, 0);
      uv.push(along, 0, along, 1);
      if (i > 0) {
        const a = first + (i - 1) * 2;
        index.push(a, a + 2, a + 3, a, a + 3, a + 1);
      }
    });
    geometry.addGroup(start, index.length - start, group);
  };
  // Bottom, round the fore-edge and back along the top: the fore-edge's ends drawn in by the bow,
  // its corners rounded, all inside the covers' edges.
  const bow = C.bookletEdgeBow / C.bookletSize, round = C.bookletEdgeCorner / C.bookletSize;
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
  wall([[spine, half], [spine, -half]], 1);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  const edgeMaps = paperEdgeMaps(album, thickness);
  const texture = (canvas: HTMLCanvasElement) => {
    const result = new THREE.CanvasTexture(canvas);
    result.wrapS = THREE.RepeatWrapping;
    result.anisotropy = anisotropy;
    return result;
  };
  const map = texture(edgeMaps.map), normalMap = texture(edgeMaps.normal);
  map.colorSpace = THREE.SRGBColorSpace;
  // Bent as the sheets are: their deform moves each point, and turns the normals with the paper.
  const bent = (material: THREE.MeshStandardMaterial) => {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, deform.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${deform.glsl}`)
        .replace('#include <beginnormal_vertex>', `float blockAngle = bookletBent((position.x - 0.5) * ${(C.bookletSize * MM).toFixed(6)}).z;
  vec3 objectNormal = vec3(normal.x * cos(blockAngle) + normal.z * sin(blockAngle), normal.y, normal.z * cos(blockAngle) - normal.x * sin(blockAngle));`)
        .replace('#include <begin_vertex>', 'vec3 transformed = deformSheet(position, vec2(0.0));');
    };
    return material;
  };
  const materials = [
    bent(new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(C.bookletEdgeRelief, C.bookletEdgeRelief), roughness: C.bookletEdgeRough })),
    bent(new THREE.MeshStandardMaterial({ color: album.color || '#3b3a36', roughness: C.printRough })),
  ];
  const block = new THREE.Mesh(geometry, materials);
  // Its bounding sphere is the unbent block's; in flight the deform carries it elsewhere.
  block.frustumCulled = false;
  return block;
}

// The page object's layout options. One page at a time (phones) it loops: LeafThrough turns the
// last page, the back cover, only then, and turning it shuts the booklet back onto its cover. The
// open spread stops on its back page.
function bookletLayout(layout: 'spread' | 'single') {
  return { layout, loop: layout === 'single' };
}

// The page object's lighting options: the sun as the booklet view's, and whether its sheets cast
// and take shadows, which only the booklet out of its case does. Shadows switch without a rebuild
// as long as the rest stays the same, so every call passes the whole thing.
function bookletLighting(shadows: boolean): LightingOptions {
  return { sun: { position: [...C.bookletSunAt] }, shadows };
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

// A bare booklet, its cover to the camera, on the rig of an invisible jewel case (nothing of the case is drawn):
// the booklet's flight is computed from it. The layout moves `group`, a drag turns `spin`, and
// `body` slides right as the lid opens so the open case stays centred on the spin pivot. The lid,
// which holds the booklet, rotates about the hinge line. Prints start in the album colour until
// their artwork is set.
function makeCase(shared: SharedResources, album: Album, renderer: THREE.WebGLRenderer, camera: THREE.Camera, onChange: () => void): JewelCase {
  const { geometries, materials } = shared;
  const print = () => new THREE.MeshStandardMaterial({ color: album.color || '#3b3a36', roughness: C.printRough });
  const bend = { value: new THREE.Vector4() };
  const bookletTuck = { value: 1 }, sheetTuck = { value: 0 }, bookletFlatten = { value: 0 };
  const prints = { cover: print(), bookletBack: print() };
  const blank = Object.assign(document.createElement('canvas'), { width: 2, height: 2 });
  const pageCount = rowPageCount(album);
  const sheetGap = C.bookletSheetGap;
  // The sheets span the paper block (see C.bookletSheetGap); the bounds hold it and the cover's bulge.
  const block = blockThickness(album);
  const bookletDepth = block + C.bookletBulgeRoom;
  const halfDepth = { value: bookletDepth * MM / 2 };
  const stackLoft = { value: blockLoft(block, sheetGap, pageCount) };
  const trueColour = { value: 1 }, trueShade = { value: 0 };
  const bookletSources: PageSource[] = Array.from({ length: pageCount }, () => blank);
  // Until the artwork comes, the album's colour stands in for the cover (setAlbums); the generated art (makeFallbackArt) is drawn only if none comes.
  // bajoelencuadre: the outer two as textures, kept for good and drawn over in place as the prints
  // come (setPrint). LeafThrough frees the images it made itself far from the page in view, so in
  // the setlist's hundred pages a canvas back page, the last, went blank.
  const outerPage = (canvas: HTMLCanvasElement) => {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = shared.anisotropy;
    return texture;
  };
  bookletSources[0] = outerPage(makeColourCanvas(album.color || '#3b3a36'));
  bookletSources[pageCount - 1] = outerPage(makeBookletBackCanvas(album));
  const bookletModel = new LeafThroughObject({ renderer, camera }, {
    pages: bookletSources, preload: pageCount, layout: 'spread', pageAspect: 1, loop: false,
    paper: { grain: shared.grain, wrinkles: C.bookletWrinkles, bulge: C.bookletBulge, sheetGap: sheetGap / C.bookletSize },
    lighting: bookletLighting(false), deform: bookletDeform(bend, bookletFlatten, sheetTuck, halfDepth),
    interaction: { keyboard: false },
  });
  bookletModel.enabled = false;
  // Which sheet is outer is decided per draw: the deform's uniforms are uploaded with each
  // sheet's own material, just after its onBeforeRender. At page 0, LeafThrough's renderOrder is
  // each sheet's place in the pile, the cover's 0. Sheets come new with each rebuild.
  const tuckSheets = () => bookletModel.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || node.userData.bookletTuck) return;
    node.userData.bookletTuck = true;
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
      if (page) withTrueColour(shader, trueColour, trueShade);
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
      if (bookletTuck.value === 0) {
        sheetTuck.value = 0;
        return;
      }
      const { point, matrix } = TUCK_SCRATCH;
      const front = point.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(matrix.copy(node.matrixWorld).invert()).z > 0;
      const outer = front ? 0 : Math.ceil(bookletModel.pageCount / 2) - 1;
      sheetTuck.value = node.renderOrder === outer ? 0 : bookletTuck.value;
    };
  });
  tuckSheets();
  bookletModel.addEventListener('change', () => { tuckSheets(); onChange(); });
  const group = new THREE.Group();
  const spin = new THREE.Group();
  const body = new THREE.Group();
  const lid = new THREE.Group();
  group.add(spin);
  spin.add(body);
  // bajoelencuadre: de la caja solo queda el librillo. La caja no tiene piezas que dibujar; su
  // cuerpo y su tapa siguen montados porque el vuelo del librillo se calcula con ellos.
  body.add(lid);
  lid.position.x = CASE.hingeX * MM;
  // Invisible bounds for picking, as deep as the booklet (block and bulge room), so a thick one
  // edge-on still takes the click; the actual object is already a stack of formed paper sheets.
  // Only pickBooklet reads its geometry: the flight samples the paper itself (frameFlyingBooklet).
  const booklet = new THREE.Mesh(new THREE.BoxGeometry(C.bookletSize * MM, C.bookletSize * MM, bookletDepth * MM), materials.pick);
  booklet.add(bookletModel);
  const paperBlock = makePaperBlock(album, block, shared.anisotropy, bookletDeform(bend, bookletFlatten, { value: 0 }, halfDepth));
  booklet.add(paperBlock);
  seatInBooklet({ bookletModel, paperBlock, bookletDepth });
  // A hair behind the lid plate so the two faces never fight over depth.
  booklet.position.set((CASE.bookletX - CASE.hingeX) * MM, 0, (CASE.lidInner - bookletDepth / 2 - 0.1) * MM);
  booklet.updateMatrix();
  const bookletRest = booklet.matrix.clone();
  lid.add(booklet);
  // The flat, invisible pick plane stays outside the spin group so hit tests ignore spin.
  const pick = new THREE.Mesh(geometries.casePick, materials.pick);
  group.add(pick);
  return {
    group, spin, body, lid, booklet, bookletModel, paperBlock, paperThickness: block, bookletDepth, trueColour, trueShade, bookletSources, bookletTextures: [], bookletTuck, bookletFlatten, sheetGap, stackLoft, bookletReady: false, bookletLoaded: false, artLoaded: false, artSmall: false, backLoaded: false, pick, prints, bend, disposed: false,
    open: 0, openTween: null, hover: 0, spinX: 0, spinY: 0, spinRest: 0, resetTween: null, placed: false, bookletRest,
    pushX: 0, pushY: 0, pushZ: 0, pushVX: 0, pushVY: 0, pushVZ: 0, pushRotX: 0, pushRotY: 0, pushRotVX: 0, pushRotVY: 0,
  };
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
  private bookletPages: SceneOptions['bookletPages'];
  private onPage: SceneOptions['onPage'];
  private pointerState: string;
  private ready: boolean;
  // Not private: nothing reads it, which noUnusedLocals rejects for a private field.
  albums: Album[];
  private cases: JewelCase[];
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
  // Set by resetWheel, addLights, the load timeout and setAlbums, all run from the constructor.
  private wheel!: WheelState;
  private environment!: THREE.WebGLRenderTarget;
  private loadTimer!: number;
  private loaded!: Promise<void[]>;
  private raycaster: THREE.Raycaster;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private gallery: THREE.Group;
  private facing: THREE.Euler;
  private screenRight: THREE.Vector3;
  private toCamera: THREE.Vector3;
  private opened: number;
  private shared: SharedResources;
  private resizeObserver: ResizeObserver;
  private prepared?: boolean;
  private destroyed?: boolean;
  private startIndex: number;
  private openOnReveal: boolean;
  private readOnReveal: boolean;
  // During a jump (show()): the booklet's drop out of view, 0 to 1, and what to call once the new
  // view has started.
  private leaveTween: Tween | null = null;
  // The intro growing the cases in (playIntro).
  private introTween: Tween | null = null;
  leave = 0;
  private onShown: (() => void) | null = null;
  // A touch device (a coarse pointer): phones and tablets.
  private touch = false;
  // How far an open case's lid swings, in degrees (lidOpenAngle, or lidOpenAngleNarrow on phones).
  private lidAngle: number = C.lidOpenAngle;
  // Which way the booklet leaves its lid (see setBookletRoll): over the hinge, or on phones,
  // where the partly open case's body half rises there, over the lid's open edge.
  private bookletSide = 1;
  // On phones, how much the open case is scaled from openScale to fill the screen's width.
  private openFit = 1;
  // A phone's screen (narrowWidth px wide or less): the row's places square to it (see layout).
  private narrow = false;
  // The inverse of the row's turn (set by turnRow, in the constructor before any layout), and a
  // scratch vector for layout.
  private unturn = new THREE.Quaternion();
  private place = new THREE.Vector3();
  private overBooklet: boolean;
  // How far the camera has gone from the gallery's to the booklet view's (see setLens).
  private lens: number;
  // Short landscape screens only: whether the picture is raised (see rowRaiseShort), and how far the
  // front case is open, 0 to 1 (eased as the others make room), to blend the row's raise into the
  // open case's.
  private short = false;
  private openRoom = 0;
  // The last --scene-bottom published (publishBottom), in px.
  private sceneBottom = NaN;
  // The blue rim light behind the gallery; it fades in the booklet view.
  private rimLight!: THREE.DirectionalLight;
  // The ambient light: (ambientIntensity + viewAmbient × lens) × the gallery's light, so it fades
  // with the gallery's lights and viewAmbient only shows briefly before the reader's lights (setLens).
  private ambientLight!: THREE.AmbientLight;
  private keyLight!: THREE.DirectionalLight;
  private fillLight!: THREE.DirectionalLight;
  private stripLight!: THREE.RectAreaLight;
  private bookletAmbient!: THREE.HemisphereLight;
  // The booklet view. Not private: its tween animates it through tween(), which takes a plain
  // object. 0 is the booklet in its lid, 1 out in the middle of the screen.
  read = 0;
  // How fast the scene's time runs, 1 normal: the dev server's slow motion control sets it.
  timeScale = 1;
  // For that control's readout: how long the booklet takes to come out and to go back, at 1×.
  readonly bookletDurations = { open: C.readDuration, close: C.unreadDuration };
  private readTween: Tween | null = null;
  // The case whose booklet is out of it (from openBooklet() until it is back in the lid), and whether the
  // booklet view is wanted (from openBooklet() until closeBooklet()).
  private reading = -1;
  private inBooklet = false;
  // The same LeafThrough object that sits in the lid, reparented from the moving booklet bounds
  // to the scene once it lands (bookletShown). bookletShift:
  // the point of it held in the middle, across, in page widths (0.5 the cover's middle while closed,
  // 0 the spine while open, -0.5 the back page's middle), and where it is going. closingBooklet: turning back to the cover
  // before the path back. bookletRequest drops pages that arrive for an earlier booklet.
  private magazine: LeafThroughObject | null = null;
  private magazineReady = false;
  private bookletShown = false;
  // How much larger the row is than its numbers in C (C.rowScale; set by resize).
  private rowScale = 1;
  // How much of the floor's shadow shows under the landed booklet, 0 to 1 (see C.bookletShadowIn).
  floorShade = 0;
  private floorShadeTween: Tween | null = null;
  private bookletShift = 0.5;
  private bookletTarget = 0.5;
  private closingBooklet = false;
  // The page the booklet was on when Close was pressed (closeBooklet): the centring on the way
  // back is paced by the pages left to turn.
  private closingFrom = 0;
  private bookletRequest = 0;
  // The setlist's swap under way (setBookletInside), and a count telling one from the next.
  private swap: { item: JewelCase; pages: PageSource[]; stage: 'closing' | 'loading'; token: number } | null = null;
  private swapToken = 0;
  // Interior pages that arrived while the booklet was still flying, to go in once it has landed
  // (see loadBooklet).
  private pendingPages: (() => void) | null = null;
  // Work waiting for a frame, one job per frame (inFrame): texture uploads and the cases' insides,
  // so a burst of arrivals never holds one frame long. Each runs in a task of its own right after
  // the frame (jobTimer), so neither the frame nor the job runs long on a slow phone.
  private frameJobs: { run: () => void; done: () => void }[] = [];
  private jobTimer = 0;
  // The booklet's page size in the booklet view (scene units), and whether it shows one page at a
  // time (narrow screens), set by resize.
  private bookletPage = 1;
  private bookletSingle = false;
  // How far above the middle the booklet is read, a share of the half-height (C.bookletRaise).
  private infoBottom: number = C.bookletTopReservePhone;
  private infoMeasuredAt = -Infinity;
  private get bookletRaise(): number {
    // The page centred between the info table's bottom (measured: the title takes one to three lines)
    // and the bar's top (bookletBottomReserve px up on desktop, the arrows then under the page;
    // bookletBottomReservePhone on phones, the arrows beside the bar).
    const now = performance.now();
    if (now - this.infoMeasuredAt > 250) {
      this.infoMeasuredAt = now;
      this.infoBottom = document.querySelector('.album-info')?.getBoundingClientRect().bottom || C.bookletTopReservePhone;
    }
    const height = window.innerHeight; // CSS px, like the measured table
    // Desktop: the arrows' room is taken off the bottom, so the page sits a little higher, clear of them.
    const reserve = this.bookletSingle ? C.bookletBottomReservePhone : C.bookletBottomReserve + C.bookletArrowRoom;
    return 1 - (this.infoBottom + height - reserve) / height;
  }
  private overPage: PageSide | null = null;
  // The press on the stage began on the booklet's pages, so its click is LeafThrough's.
  // The booklet view's light and the floor its shadows fall on, posed with the magazine.
  private bookletRig!: THREE.Group;
  private bookletSun!: THREE.DirectionalLight;
  private bookletFloor!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;

  // onProgress(loaded, total) reports artwork loading; onReady fires once everything is loaded and
  // compiled. The gallery then stays hidden until reveal(), so the page can clear its loading screen first.
  // onPointer({ hovered, active, opened, dragging }) reports what the pointer is over, for a custom cursor.
  // fogColor should match the page background, so distant cases fade into it. startIndex and
  // openOnReveal restore a gallery from a link: that case in front, already open as it appears.
  constructor(element: HTMLElement, albums: Album[], onIndexChange: (index: number) => void, { onProgress, onReady, onPointer, bookletPages, onPage, fogColor = C.fogColor, startIndex = 0, openOnReveal = false, readOnReveal = false }: SceneOptions = {}) {
    this.element = element;
    this.startIndex = startIndex;
    this.openOnReveal = openOnReveal;
    this.readOnReveal = readOnReveal;
    this.overBooklet = false;
    this.lens = 0;
    this.onIndexChange = onIndexChange;
    this.onProgress = onProgress;
    this.onReady = onReady;
    this.onPointer = onPointer;
    this.bookletPages = bookletPages;
    this.onPage = onPage;
    this.pointerState = '';
    this.ready = false;
    this.albums = [];
    this.cases = [];
    this.tweens = new Set();
    this.raf = 0;
    this.lastTime = 0;
    this.forceFrames = 0;
    this.quality = 0;
    this.frameStats = { awake: 0, total: 0, count: 0, area: 0, dpr: 0 };
    this.reducedMotion = prefersReducedMotion();
    this.canHover = window.matchMedia('(hover: hover)').matches;

    // Gallery motion state: position is a fractional case index.
    this.position = 0;
    this.lastPosition = 0;
    this.inertia = 0;
    this.settle = 0;
    this.flow = 0;
    this.target = -1;
    this.indexTween = null;
    this.active = -1;
    // Cases start shrunk away; the intro grows them in once the gallery is revealed.
    this.intro = { active: 0, others: 0 };

    // Pointer state.
    this.pointer = new THREE.Vector2();
    this.hitUV = { x: 0, y: 0 };
    this.hovered = -1;
    this.pointerMoved = false;
    // A mouse over the stage: the case under it is checked every frame, since cases glide under a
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
    // cases' edges stepped on phones. Desktop high-DPI screens barely need it, and pay for it.
    const coarse = (this.touch = window.matchMedia('(pointer: coarse)').matches);
    this.renderer = new THREE.WebGLRenderer({ antialias: (window.devicePixelRatio || 1) < 2 || coarse, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = C.exposure;
    // Only the booklet's pages cast and take shadows (see addLights). Every lit material samples the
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
    // The row's turn and these, worked out from it: the same on every width, so set once here.
    this.facing = new THREE.Euler();
    this.screenRight = new THREE.Vector3();
    this.toCamera = new THREE.Vector3();
    this.turnRow();
    // Index of the case that is open or opening, or -1.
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
    // A long touch on the canvas opens no menu: held on the front case, it turns the case (holdFlip).
    element.addEventListener('contextmenu', this.onContextMenu);
    element.addEventListener('wheel', this.onWheel, { passive: false });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(element);

    this.albums = albums;
    this.resize();
    // The procedural maps come from a worker, so making them doesn't hold the page (the loading
    // screen's count would stand still); the cases are built once they're in, since the booklets
    // take the paper grain as they're made. Then the artwork loads.
    const artwork = generateInWorker(proceduralParams(this.shared)).then((maps) => {
      if (this.destroyed) return;
      fillProcedural(this.shared, maps);
      this.setAlbums(albums);
      return this.loaded;
    });
    // Reveal once the cases round the front have their artwork (setAlbums, revealRadius), the page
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
    // Revealed by the timeout, a case still waiting for its artwork shows the generated art
    // instead of its colour; the artwork replaces it if it comes.
    if (timedOut) this.cases.forEach((item, index) => {
      if (item.artLoaded) return;
      const art = makeFallbackArt(this.albums[index], seedFrom(this.albums[index].id ?? index));
      this.setPrint(item, 'cover', art);
      this.syncBooklet(item);
    });
    // Compile every shader now rather than when a case first scrolls into view or opens. Compiling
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

  // Jumps to a view, as a link to it would open the page: case `index` in front, open, or with its
  // booklet out too. The current view leaves first (the booklet drops out of view), then the
  // gallery starts again there with the intro, and onShown is called, so the page can fade it in
  // as on the first reveal. Before the gallery is revealed it only changes where the intro will start.
  show(index: number, open = false, read = false, onShown?: () => void) {
    this.startIndex = clamp(Math.round(index), 0, Math.max(0, this.cases.length, this.albums.length) - 1);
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
    this.inBooklet = this.closingBooklet = false;
    this.overPage = null;
    if (this.magazine) this.magazine.enabled = false;
    this.hovered = -1;
    this.overBooklet = false;
    this.tweens.clear();
    this.indexTween = this.introTween = this.readTween = null;
    this.cases.forEach((item) => { item.openTween = item.resetTween = null; });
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
    if (this.reading >= 0) this.returnBooklet();
    this.leave = this.read = 0;
    this.gallery.position.y = 0;
    // Cases ease toward where they should be; unplaced, they go straight there, so the old view
    // doesn't shrink back into the new intro.
    this.cases.forEach((item) => {
      item.open = item.hover = 0;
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

    // The booklet view's light and floor (C.bookletSun), in the magazine's units (updateBooklet
    // poses the rig like the magazine). The light always casts shadows, even while dark: turning
    // that on and off, or hiding it, would recompile every material. The shadow map is only drawn
    // while a booklet is out. Out of the case, the booklet's sheets cast it on each other
    // and on the floor once landed.
    const sun = new THREE.DirectionalLight('#ffffff', 0);
    sun.position.set(...C.bookletSunAt);
    sun.castShadow = true;
    sun.shadow.mapSize.set(C.bookletShadowMap, C.bookletShadowMap);
    [sun.shadow.bias, sun.shadow.normalBias] = C.shadowBias;
    sun.shadow.radius = C.shadowSoft;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), withSoftShadows(new THREE.ShadowMaterial({ opacity: 0 })));
    floor.position.z = -C.bookletFloorGap / C.bookletSize;
    floor.receiveShadow = true;
    floor.visible = false;
    this.bookletRig = new THREE.Group();
    this.bookletAmbient = new THREE.HemisphereLight(C.bookletAmbientSky, C.bookletAmbientGround, 0);
    this.bookletRig.add(sun, sun.target, floor, this.bookletAmbient);
    this.bookletSun = sun;
    this.bookletFloor = floor;
    this.scene.add(this.bookletRig);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const source = new THREE.CanvasTexture(makeEnvironmentCanvas());
    source.mapping = THREE.EquirectangularReflectionMapping;
    this.environment = pmrem.fromEquirectangular(source);
    source.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = C.environmentIntensity;
  }

  setAlbums(albums: Album[]) {
    this.cases[this.reading]?.booklet.removeFromParent();
    this.disposeMagazine();
    this.reading = -1;
    this.inBooklet = false;
    this.read = 0;
    this.readTween = null;
    this.gallery.position.y = 0;
    this.dropFrameJobs();
    this.cases.forEach((item) => {
      item.disposed = true;
      Object.values(item.prints).forEach((material) => {
        material.map?.dispose();
        material.dispose();
      });
      item.bookletModel.dispose();
      item.booklet.geometry.dispose();
      item.paperBlock.geometry.dispose();
      item.paperBlock.material.forEach((material) => {
        material.map?.dispose();
        material.normalMap?.dispose();
        material.dispose();
      });
      item.bookletTextures.forEach((texture) => texture.dispose());
      item.bookletSources.forEach((page) => page instanceof THREE.Texture && page.dispose());
      this.gallery.remove(item.group);
    });
    this.albums = albums;
    this.tweens.clear();
    this.indexTween = null;
    this.position = this.lastPosition = clamp(Math.round(this.startIndex), 0, Math.max(0, albums.length - 1));
    this.inertia = this.settle = this.flow = 0;
    this.target = -1;
    this.active = -1;
    this.hovered = -1;
    this.opened = -1;
    let loaded = 0;
    this.onProgress?.(0, albums.length);
    const pending: Promise<void>[] = [];
    // Phones get the small copies of the covers first, so the row shows sooner on a slow
    // connection; the full size replaces them once the row is up (sharpenArt).
    const narrow = this.element.clientWidth <= C.narrowWidth;
    this.cases = albums.map((album, index) => {
      const seed = seedFrom(album.id ?? index);
      const item = makeCase(this.shared, album, this.renderer, this.camera, () => this.request());
      item.bookletModel.addEventListener('pagechange', () => {
        if (this.magazine === item.bookletModel) this.reportPage();
      });
      item.bookletModel.addEventListener('ready', () => this.bookletPagesIn(item));
      item.pick.userData.index = index;
      // Until the artwork arrives, the booklet's cover from makeCase, the album's colour, stands
      // in for it. Not uploaded: the artwork follows within moments, and this is drawn only if the
      // load times out (prepare).
      const placeholder = (item.bookletSources[0] as THREE.Texture).image as HTMLCanvasElement;
      this.setPrint(item, 'cover', placeholder);
      // The reveal waits for the cover, which shows on the row; the booklet's back page comes when
      // a booklet is turned over or opened (loadBookletBack): loaded alongside, it took bandwidth
      // from the row on a slow connection. It is generated when there is no scan.
      const small = narrow && Boolean(album.coverSmall);
      const first = small ? album.coverSmall : album.cover;
      // The front case and its neighbours, which the reveal waits for, ahead of the rest.
      const priority = Math.abs(index - this.position) <= C.revealRadius ? 'high' : 'auto';
      pending.push(this.loadImage(first, priority).then(async (cover) => {
        if (item.disposed) return;
        const fallback = cover ? null : makeFallbackArt(album, seed);
        if (!(await this.applyArt(item, album, cover, fallback))) return;
        item.artLoaded = true;
        item.artSmall = small;
        this.onProgress?.((loaded += 1), albums.length);
        // A link to this case open shows its inside at the reveal, so that comes with the row.
        if (this.openOnReveal && index === this.position) this.loadBookletBack(item, album);
      }));
      this.gallery.add(item.group);
      return item;
    });
    // The reveal waits for the front case's artwork and its neighbours' within revealRadius (the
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

  // Puts a cover on a case, or the generated art where it is missing, in a frame of its own (one a
  // frame, as the covers arrive): the booklet takes it as its outer page. False if the case went
  // meanwhile.
  private async applyArt(item: JewelCase, album: Album, cover: HTMLImageElement | null, fallback: HTMLCanvasElement | null) {
    await this.inFrame(() => {
      if (item.disposed) return;
      const art = cover ? makeSquareCanvas(cover) : fallback!;
      this.setPrint(item, 'cover', cover && album.soon ? hideSoonTitle(art, 'cover') : art);
      this.syncBooklet(item);
    });
    return !item.disposed;
  }

  // Phones got the row's artwork small first (setAlbums); once the row is up and the intro done
  // (afterIntro), the full-size files come in and replace it one a frame. Resolves once they are
  // all in (at once where none were small).
  private sharpenArt() {
    return Promise.all(this.cases.map(async (item, index) => {
      if (!item.artSmall) return;
      const cover = await this.loadImage(this.albums[index].cover, 'high');
      if (item.disposed || !item.artSmall || !cover) return;
      if (await this.applyArt(item, this.albums[index], cover, null)) item.artSmall = false;
    }));
  }

  // Loads the booklet's back page, seen once it is turned over or opened, and puts it in as it
  // arrives. It is generated when there is no scan.
  private loadBookletBack(item: JewelCase, album: Album) {
    if (item.backLoaded) return;
    item.backLoaded = true;
    void this.loadImage(album.bookletBack).then(async (bookletBack) => {
      await this.inFrame(() => {
        if (item.disposed) return;
        const back = bookletBack ? makeSquareCanvas(bookletBack, album.bookletBackCrop) : makeBookletBackCanvas(album);
        this.setPrint(item, 'bookletBack', bookletBack && album.soon ? hideSoonTitle(back, 'bookletBack') : back);
        this.syncBooklet(item);
      });
    });
  }

  // Sets one of a booklet's printed outer pages: the cover or the back page. They are drawn as the
  // booklet's outer pages: it gets the same textures (one copy of each in memory) once syncBooklet
  // is called, and uploads them itself.
  private setPrint(item: JewelCase, part: PrintPart, canvas: HTMLCanvasElement) {
    const material = item.prints[part];
    // bajoelencuadre: the cover and the back page draw over the booklet's own outer pages, which
    // stay the same textures (see makeCase), so LeafThrough keeps them loaded.
    const page = item.bookletSources[part === 'cover' ? 0 : item.bookletSources.length - 1] as THREE.Texture;
    if (material.map !== page) material.map?.dispose();
    // Freed first: on the GPU the texture keeps the size it was first sent at, and the print
    // is larger than the stand-in; the same object is sent again, at its new size, when next drawn.
    page.dispose();
    page.image = canvas;
    page.needsUpdate = true;
    material.map = page;
    material.color.set('#ffffff');
    material.needsUpdate = true;
    this.request();
  }

  // Gives the booklet its current outer pages. The count stays the same, so LeafThrough swaps the
  // two in place, in this task (they are textures), and the booklet stays ready.
  private syncBooklet(item: JewelCase) {
    item.bookletModel.update({ pages: item.bookletSources });
  }

  private playIntro() {
    // A link to an open album starts with that case already open, so the intro grows it in open
    // rather than opening it afterwards.
    if (this.openOnReveal) this.openAtOnce();
    if (this.readOnReveal && this.openOnReveal) this.openBooklet(true);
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
    return Math.max(0, this.cases.length - 1);
  }

  private activeIndex() {
    return Math.round(clamp(this.position, 0, this.lastIndex));
  }

  // The index a new step should start from, so quick repeated presses queue up.
  private targetIndex() {
    return this.target >= 0 ? this.target : this.activeIndex();
  }

  goTo(index: number, source = 'snap') {
    if (!this.ready || !this.cases.length || this.reading >= 0) return;
    const target = clamp(Math.round(index), 0, this.lastIndex);
    const motion = motionFor(source, Math.abs(target - this.position));
    // Moving to another case closes the open one on the way, and turns the front case back to its front.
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

  // Opens the front case, or closes it if it is open.
  toggle(index = this.activeIndex()) {
    if (index === this.opened) this.close();
    else this.open(index);
  }

  // bajoelencuadre: pulsar el librillo de delante lo abre del todo. La caja (invisible) se abre y,
  // en cuanto está abierta, el librillo sale al lector como antes.
  private bookAfterOpen = false;
  openBook(index = this.activeIndex()) {
    if (!this.ready || this.reading >= 0 || this.albums[index]?.soon) return;
    // bajoelencuadre: its back page, seen as the booklet comes out and goes back (asked for only
    // with a link to an open album before, so opened from the row it stayed blank).
    if (this.cases[index]) this.loadBookletBack(this.cases[index], this.albums[index]);
    if (index === this.opened) {
      if (this.fullyOpen(this.cases[index])) this.openBooklet();
      else this.bookAfterOpen = true;
      return;
    }
    this.bookAfterOpen = true;
    this.open(index);
    if (this.opened !== index) this.bookAfterOpen = false;
  }

  // Only the case in front opens; opening it also turns it back from any drag.
  open(index = this.activeIndex()) {
    if (!this.ready || !this.cases[index] || index !== this.activeIndex() || this.reading >= 0) return;
    this.close();
    this.opened = index;
    this.resetSpin(index);
    this.animateOpen(index, 1);
    this.updateCursor();
  }

  private openAtOnce(index = this.activeIndex()) {
    const item = this.cases[index];
    if (!item) return;
    this.opened = index;
    item.open = 1;
    this.updateCursor();
  }

  // An open case whose booklet is out stays open until it is back.
  close() {
    if (this.opened < 0 || this.reading >= 0) return;
    this.bookAfterOpen = false;
    this.animateOpen(this.opened, 0);
    this.opened = -1;
    this.updateCursor();
  }

  // Tweens a case's open amount; a reversal part way through takes only the remaining time.
  private animateOpen(index: number, to: number) {
    const item = this.cases[index];
    this.killTween(item.openTween);
    const duration = this.reducedMotion ? 0.15 : C.openDuration * (to ? 1 : 0.85) * Math.max(0.2, Math.abs(to - item.open));
    item.openTween = this.tween(item, { open: to }, duration, ease.linear, () => {
      item.openTween = null;
      this.updateCursor();
      if (to === 1 && this.bookAfterOpen && this.opened === index) {
        this.bookAfterOpen = false;
        this.openBooklet();
      }
    });
  }

  // Once the row is up and still: the full-size artwork for phones. Not during the intro, which it
  // would hitch, nor with the reveal, whose paint it would delay on a slow connection.
  private afterIntro() {
    void this.sharpenArt();
  }

  // Runs `job` in a coming frame, one job per frame, and resolves once it has run (or, should the
  // collection go first, without running it). Ten arrivals handled as they came held a phone's
  // main thread for a long moment. The job timer calls done only after run, so what awaits this
  // sees the job's effect: applyArt marks a case loaded only once its cover is on, and prepare's
  // fallback covers every case whose cover is still queued.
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

  // Takes the open case's booklet out to the middle of the screen, where LeafThrough turns its
  // pages; at once restores that view from a link. Not while the case is still opening.
  openBooklet(atOnce = false) {
    const item = this.cases[this.opened];
    if (!this.ready || !item || this.inBooklet || (this.reading >= 0 && this.reading !== this.opened)) return;
    if (!atOnce && !this.fullyOpen(item)) return;
    this.inBooklet = true;
    this.closingBooklet = false;
    if (this.reading < 0) {
      this.reading = this.opened;
      this.magazine = item.bookletModel;
      this.magazineReady = item.bookletLoaded && item.bookletReady;
      item.bookletModel.update({ lighting: bookletLighting(true) });
      // Out of the case the booklet hangs off the scene; updateBooklet moves it from the lid to the middle.
      this.scene.add(item.booklet);
      item.booklet.renderOrder = 1000;
      item.booklet.castShadow = true;
      this.loadBooklet(this.reading);
    }
    this.hovered = -1;
    this.overBooklet = false;
    // Still out (closed again while it turned back to the cover): it only takes input again.
    if (this.bookletShown && this.magazine) this.magazine.enabled = true;
    else this.animateRead(1, atOnce);
    this.updateCursor();
  }

  // Turns the booklet back to its cover, then puts it back in the lid.
  closeBooklet() {
    if (!this.inBooklet) return;
    this.inBooklet = false;
    this.swap = null;
    this.overPage = null;
    const magazine = this.magazine;
    if (magazine) magazine.enabled = false;
    if (this.bookletShown && magazine && magazine.page !== 0) {
      this.closingBooklet = true;
      this.turnToCover(magazine);
      this.closingFrom = magazine.page;
      this.request();
    } else this.putBookletBack();
    this.updateCursor();
  }

  // The side of the booklet's spine the pointer is over, on pages LeafThrough would take a press on:
  // the pointer's ray met with the pages' plane (the magazine's z = 0) in the magazine's own units,
  // where the spine is x = 0.
  private pageSide(): PageSide | null {
    const magazine = this.magazine;
    if (!magazine?.covers(this.move.x, this.move.y)) return null;
    const { ray, matrix } = BOOKLET_SCRATCH;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    ray.copy(this.raycaster.ray).applyMatrix4(matrix.copy(magazine.matrixWorld).invert());
    const along = -ray.origin.z / ray.direction.z;
    return ray.origin.x + ray.direction.x * along < 0 ? 'prev' : 'next';
  }

  // From the page's controls: a page either way, or straight to one.
  turnPage(delta: number) {
    if (!this.inBooklet || !this.bookletShown || !this.magazine) return;
    if (delta > 0) this.magazine.next();
    else this.magazine.prev();
  }

  turnTo(page: number) {
    if (!this.inBooklet || !this.bookletShown || !this.magazine) return;
    this.magazine.goTo(page, { animate: !this.reducedMotion });
  }

  private animateRead(to: number, atOnce = false) {
    this.killTween(this.readTween);
    this.readTween = null;
    const done = () => {
      this.readTween = null;
      if (to === 0) {
        this.returnBooklet();
        // Sin caja que mirar: de vuelta en la tapa, la caja se cierra sola y queda el librillo.
        if (this.ready) this.close();
      } else {
        const pending = this.pendingPages;
        this.pendingPages = null;
        // In a task of its own, after this frame (loadBooklet), which shows the pages once they
        // are in (bookletPagesIn).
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

  // Fill the existing booklet's blank sheets with its interior scans, with an extra blank side
  // when needed to put the back cover on the back. No interior images are fetched before opening.
  private loadBooklet(index: number) {
    const item = this.cases[index];
    if (item.bookletLoaded) return;
    const request = ++this.bookletRequest;
    this.loadBookletBack(item, this.albums[index]);
    (this.bookletPages?.(index, this.bookletSingle) ?? Promise.resolve([])).catch(() => []).then(async (inside) => {
      if (request !== this.bookletRequest || this.destroyed || this.reading !== index) return;
      // The inside pages as textures, kept on the case to free with it; LeafThrough takes a
      // texture as it is. On desktop they go to the GPU one per frame during the flight (upload),
      // so nothing is left to upload at the landing; on a touch device an upload can cost a frame
      // of the flight, so there they go at the landing, within apply, while the paper is still.
      const gone = () => request !== this.bookletRequest || this.destroyed || this.reading !== index;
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
      item.bookletTextures.forEach((texture) => texture.dispose());
      item.bookletTextures = made.flatMap(({ texture }) => (texture ? [texture] : []));
      const insidePages: PageSource[] = made.map(({ page, texture }) => (texture ? (isPageDescriptor(page) ? { ...page, src: texture } : texture) : page));
      const pages = this.bookletWith(item, insidePages);
      // Keep the physical stack; only replace the blank interior artwork. The spread geometry
      // remains the same during extraction. Single-page layout is applied once it lands on phones.
      const apply = () => {
        if (request !== this.bookletRequest || this.destroyed || this.reading !== index) return;
        item.bookletLoaded = true;
        // With the count it was made with, LeafThrough swaps the pages in place, in this task (they
        // are textures), and the booklet stays ready. A scan left out changes the count: that
        // rebuilds it, and it is ready again with its ready event.
        if (pages.length !== item.bookletModel.pageCount) item.bookletReady = false;
        // From now on these are the booklet's pages: a cover or back page arriving later
        // (setPrint, syncBooklet) replaces its own page among them. Reset to the blank inside
        // pages instead, a phone opened straight into the booklet lost its scans to the full-size
        // cover, which comes after the small one.
        item.bookletSources = pages;
        item.bookletModel.update({ pages, preload: bookletPreload(pages) });
        if (item.bookletReady) this.bookletPagesIn(item);
        this.request();
      };
      // Applied in a task of its own (inFrame), between frames rather than inside one. During the
      // flight they wait for the landing (animateRead); nothing reads them before that.
      if (this.read >= 1) void this.inFrame(apply);
      else this.pendingPages = apply;
    });
  }

  // Whether the booklet is read a page at a time (a phone), not in spreads.
  get singlePage() {
    return this.bookletSingle;
  }

  // bajoelencuadre: the screen turned between spreads and one page at a time: a booklet laid out
  // for one (the setlist's) takes the other's pages, as when its artist changes; others stay.
  private relayBooklet(index: number) {
    const item = this.cases[index];
    if (!item?.bookletLoaded || !this.bookletPages) return;
    void this.bookletPages(index, this.bookletSingle).catch(() => [] as PageSource[]).then((inside) => {
      const now = item.bookletSources.slice(1, 1 + inside.length);
      if (this.reading !== index || !inside.length || inside.every((page, i) => sourceKeyOf(page) === sourceKeyOf(now[i]))) return;
      this.setBookletInside(index, inside);
    });
  }

  // The whole booklet around its inside pages: the covers are the case's own print textures
  // (setPrint), or its stand-ins until they come, and an extra blank side (a transparent page is
  // unprinted paper) puts the back cover on the back.
  private bookletWith(item: JewelCase, inside: PageSource[]) {
    const cover = item.prints.cover.map ?? item.bookletSources[0];
    const back = item.prints.bookletBack.map ?? item.bookletSources[item.bookletSources.length - 1];
    const pages: PageSource[] = [cover, ...inside];
    if (pages.length % 2 === 0) pages.push(Object.assign(document.createElement('canvas'), { width: 2, height: 2 }));
    pages.push(back);
    return pages;
  }

  // bajoelencuadre, the setlist: another artist's pages for a booklet. Out and being read, it turns
  // back to its cover, takes them there (the cover and back stay) and opens again on the artist's
  // title page (swapStep); the last pick wins. Anywhere else the next opening loads them
  // (loadBooklet asks bookletPages again).
  setBookletInside(index: number, inside: PageSource[]) {
    const item = this.cases[index];
    const magazine = this.magazine;
    if (!item) return;
    if (this.reading !== index || !this.inBooklet || !this.bookletShown || !magazine || magazine !== item.bookletModel) {
      this.swap = null;
      item.bookletLoaded = false;
      return;
    }
    this.swap = { item, pages: this.bookletWith(item, inside), stage: 'closing', token: ++this.swapToken };
    magazine.enabled = false;
    this.overPage = null;
    if (magazine.page !== 0) this.turnToCover(magazine);
    this.updateCursor();
    this.request(3);
  }

  // Back to the cover, turning at most C.bookletCloseTurns pages: from further in (the setlist's
  // booklet of every artist is a hundred sheets), it first jumps that many turns from the cover.
  private turnToCover(magazine: LeafThroughObject) {
    if (this.reducedMotion) {
      magazine.goTo(0);
      return;
    }
    const near = magazine.layout === 'single' ? C.bookletCloseTurns : C.bookletCloseTurns * 2 - 1;
    if (magazine.page > near) magazine.goTo(near);
    magazine.goTo(0, { animate: true });
  }

  // A frame of the setlist's swap: once back on the cover the pages change under it, and once the
  // first spread's pages are in (or after bookletSwapWait seconds) the booklet opens on them.
  private swapStep(magazine: LeafThroughObject) {
    const swap = this.swap;
    if (!swap || swap.stage !== 'closing' || magazine.page !== 0 || magazine.turning) return;
    const { item, pages, token } = swap;
    swap.stage = 'loading';
    const previous = item.bookletSources;
    const wanted = new Set([1, 2].filter((page) => page < pages.length - 1));
    const same = [...wanted].every((page) => sourceKeyOf(previous[page]) === sourceKeyOf(pages[page]));
    const open = () => {
      magazine.removeEventListener('pageload', onLoad);
      clearTimeout(timer);
      if (this.swap?.token !== token) return;
      this.swap = null;
      if (this.magazine !== magazine || !this.inBooklet) return;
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
    const timer = window.setTimeout(open, same ? 0 : C.bookletSwapWait * 1000);
    item.bookletSources = pages;
    if (pages.length !== magazine.pageCount) item.bookletReady = false;
    magazine.update({ pages, preload: bookletPreload(pages) });
    this.reportPage();
    this.request(3);
  }

  // A booklet's pages are in: at its ready event, or as its loaded pages went in place (loadBooklet).
  // The one being read is shown once it has landed.
  private bookletPagesIn(item: JewelCase) {
    item.bookletReady = true;
    if (this.magazine !== item.bookletModel) return;
    this.renderer.compile(item.bookletModel, this.camera, this.scene);
    this.magazineReady = true;
    if (this.read >= 1) this.showPages();
  }

  // The booklet has landed and its pages are in: release the same page object from its flight
  // bounds and enable reading. It stays on its cover until the reader turns a page.
  private showPages() {
    const item = this.cases[this.reading];
    const magazine = this.magazine;
    if (!item || !magazine || !this.magazineReady || !this.inBooklet || this.bookletShown) return;
    this.bookletShown = true;
    this.bookletShift = this.bookletTarget = 0.5;
    this.scene.add(magazine);
    if (this.bookletSingle) magazine.update(bookletLayout('single'));
    this.fadeFloorShadow(1, C.bookletShadowIn);
    // The paper block goes with its bounds; the sheets, whole, are LeafThrough's piles now.
    item.booklet.visible = false;
    item.bookletTuck.value = 0;
    magazine.visible = true;
    magazine.enabled = true;
    this.reportPage();
    this.updateCursor();
    this.request(3);
  }

  // The floor's shadow under the landed booklet fades in or out over `duration` seconds (at once
  // with reduced motion). Only a spread lies on a floor, as in LeafThrough; a phone's single page
  // has none.
  private fadeFloorShadow(to: number, duration: number) {
    this.killTween(this.floorShadeTween);
    this.floorShadeTween = null;
    if (this.bookletSingle && to > 0) to = 0;
    if (this.reducedMotion || this.floorShade === to) {
      this.floorShade = to;
      this.request();
      return;
    }
    this.floorShadeTween = this.tween(this, { floorShade: to }, duration, ease.power3InOut, () => { this.floorShadeTween = null; });
  }

  // Put the page object back under its flight bounds, on its cover, for the path back to the lid.
  private putBookletBack() {
    this.closingBooklet = false;
    this.fadeFloorShadow(0, C.bookletShadowOut);
    const item = this.cases[this.reading];
    if (item) {
      item.booklet.visible = true;
      item.bookletTuck.value = 1;
      item.booklet.add(item.bookletModel);
      // At once: this can run within updateBooklet, after it has placed the booklet for this frame,
      // and the object still held its pose in the scene, so the frame drew it 2.5% large and off.
      seatInBooklet(item);
      item.bookletModel.update(bookletLayout('spread'));
    }
    this.bookletShown = false;
    this.animateRead(0);
  }

  private returnBooklet() {
    const item = this.cases[this.reading];
    const album = this.albums[this.reading];
    this.reading = -1;
    this.disposeMagazine();
    if (item) {
      const { booklet } = item;
      item.lid.add(booklet);
      item.bookletRest.decompose(booklet.position, booklet.quaternion, booklet.scale);
      booklet.renderOrder = 0;
      booklet.castShadow = false;
      booklet.visible = true;
      item.bend.value.set(0, 0, 0, 0);
      item.bookletFlatten.value = 0;
      item.bookletTuck.value = 1;
      booklet.add(item.bookletModel);
      item.bookletModel.goTo(0);
      if (item.bookletModel.layout !== 'spread') item.bookletModel.update(bookletLayout('spread'));
      // bajoelencuadre: back on the row as many sheets as it was made with (bookletPageCount), blank
      // inside; the setlist's hundred sheets, closed and tilted, showed through the cover. The next
      // opening loads its pages again (loadBooklet).
      const rest = album ? rowPageCount(album) : item.bookletModel.pageCount;
      if (item.bookletModel.pageCount > rest) {
        const blank = Object.assign(document.createElement('canvas'), { width: 2, height: 2 });
        const pages = this.bookletWith(item, Array.from({ length: rest - 2 }, () => blank));
        item.bookletLoaded = item.bookletReady = false;
        item.bookletSources = pages;
        item.bookletModel.update({ pages, preload: pages.length });
      }
      item.stackLoft.value = blockLoft(item.paperThickness, item.sheetGap, Math.min(item.bookletModel.pageCount, rest));
      seatInBooklet(item);
      item.bookletModel.update({ lighting: bookletLighting(false) });
    }
    this.fadeFloorShadow(0, 0);
    // Nothing casts a shadow any more: draw the map once more, empty, so the booklet's last pose
    // doesn't stay in it.
    this.renderer.shadowMap.needsUpdate = true;
    this.onPage?.(0, 0, 0, false);
    this.updateCursor();
  }

  private disposeMagazine() {
    this.bookletRequest += 1;
    if (this.magazine) this.magazine.enabled = false;
    this.magazine = null;
    this.pendingPages = null;
    this.magazineReady = this.bookletShown = this.closingBooklet = false;
  }

  private reportPage() {
    const magazine = this.magazine;
    if (!magazine) return;
    const pages = magazine.visiblePages;
    this.onPage?.(pages[0] ?? 0, pages[pages.length - 1] ?? 0, magazine.pageCount, magazine.layout === 'single');
  }

  // Whether the open case has finished opening: until then its booklet doesn't answer, so the
  // second click of a double click that opened it doesn't land on it.
  private fullyOpen(item: JewelCase | undefined) {
    return Boolean(item && item.open >= 0.999);
  }

  private pickBooklet() {
    const item = this.cases[this.opened];
    return Boolean(item && this.fullyOpen(item) && this.raycaster.intersectObject(item.booklet, false).length);
  }

  // How wide and tall the open case is on the page (client px) at openScale, with the lid at
  // lidAngle: its V's outer corners, projected through the gallery's camera (the gallery at rest),
  // for openFit.
  private openCaseSize(): [number, number] {
    const lens = this.lens;
    const pan = this.gallery.position.y;
    this.setLens(0);
    this.camera.updateMatrixWorld();
    this.gallery.position.y = 0;
    this.gallery.updateMatrixWorld(true);
    const place = new THREE.Vector3(0, C.activeDiscY, 0).addScaledVector(this.toCamera, C.openForward);
    const pose = new THREE.Matrix4().compose(place, new THREE.Quaternion().setFromEuler(this.facing), new THREE.Vector3().setScalar(C.openScale));
    pose.premultiply(this.gallery.matrixWorld);
    // Each half is a case wide, rising from the hinge toward the camera by half of what the lid
    // stops short of flat; its outer edge's corners, top and bottom, front and back face.
    const rise = (Math.PI - THREE.MathUtils.degToRad(this.lidAngle)) / 2;
    const half = (C.caseWidth - C.hingeInset) * MM;
    const [height, depth] = [C.caseHeight * MM / 2, C.caseDepth * MM / 2];
    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
    const corner = new THREE.Vector3();
    for (const side of [-1, 1]) {
      for (const face of [-1, 1]) {
        for (const y of [-height, height]) {
          corner.set(side * half * Math.cos(rise) - side * face * depth * Math.sin(rise), y, half * Math.sin(rise) + face * depth * Math.cos(rise));
          const { x, y: up } = corner.applyMatrix4(pose).project(this.camera);
          [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, -up), Math.max(bottom, -up)];
        }
      }
    }
    this.gallery.position.y = pan;
    this.gallery.updateMatrixWorld(true);
    this.setLens(lens);
    return [Math.max(1, ((right - left) / 2) * Math.max(1, this.element.clientWidth)), Math.max(1, ((bottom - top) / 2) * Math.max(1, this.element.clientHeight))];
  }

  // Turns a case back to its front.
  private resetSpin(index: number) {
    this.settleSpin(index, 0);
  }

  // Eases a case to rest at a turn of `rest` (0 is the front, ±π the back), then wraps the angle
  // into one turn so later flips start from there.
  // A touch held still on the front case for flipHoldTime turns it over, or back: on touch a
  // horizontal drag browses the row, so the mouse's drag to turn the case isn't there.
  private holdFlip() {
    const press = this.press;
    if (!press || this.dragging || press.grabbed < 0 || this.opened >= 0) return;
    const item = this.cases[press.grabbed];
    if (!item) return;
    press.held = true;
    this.settleSpin(press.grabbed, item.spinRest + Math.PI, C.flipDuration);
  }

  private settleSpin(index: number, rest: number, duration: number = C.resetDuration) {
    const item = this.cases[index];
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

  // A fast mouse pass over a case nudges and twists it.
  private swipe(index: number) {
    const item = this.cases[index];
    if (!item || this.reducedMotion || Math.hypot(this.move.speedX, this.move.speedY) < C.wipeMinSpeed) return;
    const push = C.wipePushMax;
    const twist = C.wipeSpinMax;
    item.pushVX += clamp(this.move.speedX * C.wipePush, -push, push);
    item.pushVY -= clamp(this.move.speedY * C.wipePush, -push, push);
    item.pushRotVY += clamp(this.move.speedX * C.wipeSpin, -twist, twist);
    item.pushRotVX += clamp(this.move.speedY * C.wipeSpin, -twist, twist);
    this.request();
  }

  // A click presses the case in, tilting around the point that was hit.
  private pressCase(index: number) {
    const item = this.cases[index];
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
    const targets = this.cases.filter((item) => item.group.visible).map((item) => item.pick);
    if (!targets.length) return -1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return -1;
    this.hitUV.x = hit.uv ? hit.uv.x * 2 - 1 : 0;
    this.hitUV.y = hit.uv ? hit.uv.y * 2 - 1 : 0;
    // userData is untyped; setAlbums stores each pick mesh's case index there.
    return hit.object.userData.index as number;
  }

  // The view is changing: the intro or a jump plays, a case opens or closes, or the booklet comes
  // out or goes back. Clicks and drags that would change it again wait until it has finished
  // (moving along the row doesn't count).
  private viewBusy() {
    return Boolean(this.introTween || this.leaveTween || this.readTween || this.closingBooklet || this.cases.some((item) => item.openTween));
  }

  private updateCursor() {
    if (!this.press) {
      this.element.style.cursor = this.reading >= 0 ? (this.overPage ? 'pointer' : 'default') : this.hovered >= 0 ? 'pointer' : 'grab';
    }
    const state: PointerState = {
      hovered: this.hovered, active: this.activeIndex(), opened: this.opened, dragging: this.dragging, overBooklet: this.overBooklet, busy: this.viewBusy(),
      reading: this.inBooklet, bookletOut: this.reading >= 0, overPage: this.overPage,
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
    // In the booklet view a press on the pages is LeafThrough's.
    if (this.reading >= 0) {
      return;
    }
    if (!this.ready || event.button !== 0 || !event.isPrimary || !this.cases.length || this.viewBusy()) return;
    const point = this.updatePointer(event);
    const hit = this.pick();
    // While a case is open a drag does nothing, on the case or beside it: it neither turns a case
    // nor scrubs the row.
    const locked = this.opened >= 0;
    this.press = {
      id: event.pointerId,
      touch: event.pointerType !== 'mouse',
      startX: point.x, startY: point.y,
      lastX: point.x, lastY: point.y, lastTime: performance.now(),
      locked, spinVelocity: 0,
      // Only the case in front can be grabbed and turned.
      grabbed: !locked && hit >= 0 && Math.abs(hit - this.position) < 0.6 ? hit : -1,
      hold: 0, held: false,
    };
    // A touch held still on the front case turns it over (holdFlip).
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
    if (this.cases[this.spinning]) this.loadBookletBack(this.cases[this.spinning], this.albums[this.spinning]);
    // Scrubbing the row closes an open case and turns the front case back to its front.
    if (this.spinning < 0 && !this.press.locked) {
      this.close();
      this.resetSpin(this.activeIndex());
    }
    this.element.style.cursor = 'grabbing';
    this.element.style.userSelect = 'none';
    this.updateCursor();
    const item = this.cases[this.spinning];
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
      // Horizontal touch drags browse instead of turning the front case.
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

    const item = this.cases[this.spinning];
    if (item) {
      const sensitivity = C.dragSensitivity * 0.0045;
      // The soft limit counts from where the case rests, front or back.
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
    // The release after a hold that turned the case is no tap.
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
    // The grabbed case, if one was (spinning is -1 otherwise) and it is still in the row.
    const item: JewelCase | undefined = this.cases[spinning];
    if (item) {
      // Turned past halfway, or flicked, the case turns over; otherwise it eases back to where it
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
    if (this.reading >= 0) {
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
      this.pressCase(hit);
      this.goTo(hit, 'click');
      return;
    }
    // A click opens the front case; an open case closes from the page's Back button, Escape,
    // or Space.
    // bajoelencuadre: el librillo de delante se abre de una vez.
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
    // Turning the wheel moves the row, which would close a case still opening or closing.
    if (!this.ready || this.cases.some((item) => item.openTween)) return;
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
    // While a case is open the wheel neither moves the row nor closes the case. The gesture is still
    // followed, so the momentum tail of a swipe doesn't step the row once the case closes.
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
    this.lidAngle = narrow ? C.lidOpenAngleNarrow : C.lidOpenAngle;
    this.bookletSide = narrow ? -1 : 1;
    this.narrow = narrow;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    // Narrow viewports shrink the whole gallery so the front case still fits.
    this.gallery.scale.setScalar(C.galleryScale * clamp(aspect / 1.5, 0.45, 1));
    // The row larger (not the open case, which scales to C.openScale itself, nor the reader).
    const visibleHeight = 2 * Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2)) * C.cameraDistance;
    const frontHeight = C.bookletSize * MM * C.caseScale * this.gallery.scale.x;
    this.rowScale = short ? 1 : narrow ? C.rowScaleNarrow : Math.min(C.rowScale, (C.rowFitHeight * visibleHeight) / frontHeight);
    if (narrow || short) {
      const [caseWidth, caseHeight] = this.openCaseSize();
      const fitWidth = (width - C.openFitPadding * 2) / caseWidth;
      this.openFit = short ? Math.min(fitWidth, (height - C.openFitShortMargin * 2) / caseHeight) : fitWidth;
    } else this.openFit = 1;
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2)) * C.cameraDistance;
    const halfWidth = halfHeight * aspect;
    this.setLens(this.lens);
    // The booklet's page, as large as its open spread fits, or on phones its single page.
    this.bookletSingle = narrow;
    if (narrow) {
      this.bookletPage = Math.min(halfWidth * 2 * C.bookletFitPhone, halfHeight * 2 * C.bookletFitHeight);
    }
    else {
      // Desktop: the open booklet as large as fits between the info table's bottom (measured, at least
      // bookletTopReserve px; the title's size follows the window) and the bar's top
      // (bookletBottomReserve px up), with bookletArrowRoom px above and below it (the arrows go
      // under it); get bookletRaise centres it there.
      const css = window.innerHeight; // CSS px, like the measured table
      const top = Math.max(C.bookletTopReserve, document.querySelector('.album-info')?.getBoundingClientRect().bottom ?? 0);
      // On short windows it never drops below bookletMinFit of the height, even if it then crowds them.
      const room = Math.max(C.bookletMinFit, (css - C.bookletBottomReserve - top - 2 * C.bookletArrowRoom) / css);
      this.bookletPage = Math.min(halfWidth * C.bookletFitWidth, halfHeight * 2 * room);
    }
    const layout = narrow ? 'single' : 'spread';
    if (this.bookletShown && this.magazine && this.magazine.layout !== layout) {
      this.magazine.update(bookletLayout(layout));
      this.relayBooklet(this.reading);
    }
    // The shadow camera isn't scaled with the rig, so its frustum is in scene units.
    const [across, upDown] = C.bookletShadowReach;
    const page = this.bookletPage;
    const shadowCamera = this.bookletSun.shadow.camera;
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
    // or a case turning over went on from where it was, finishing as late as the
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
      const hit = this.reading >= 0 ? -1 : this.pick();
      const overBooklet = hit >= 0 && hit === this.opened && this.pickBooklet();
      const overPage = this.pageSide();
      if (hit !== this.hovered || overBooklet !== this.overBooklet || overPage !== this.overPage) {
        // Only the mouse's own movement nudges a case, not a case gliding under a still pointer.
        if (hit >= 0 && hit !== this.hovered && !this.press && moved) this.swipe(hit);
        this.hovered = hit;
        this.overBooklet = overBooklet;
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
    this.renderer.render(this.scene, this.camera);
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

  // Where the front case ends on screen (the open booklet's pages while reading), in px from the
  // stage's top, as --scene-bottom on the page: the arrows sit under it (style.css, .bottom-bar).
  // Published once the scene is still, so the arrows don't bob with the row's motion.
  private publishBottom() {
    let bottom = -Infinity;
    const project = (object: THREE.Object3D, x: number, y: number) => {
      bottom = Math.max(bottom, -BOTTOM_POINT.set(x, y, 0).applyMatrix4(object.matrixWorld).project(this.camera).y);
    };
    const magazine = this.reading >= 0 && this.bookletShown ? this.magazine : null;
    if (magazine) {
      const { x, y, width, height } = magazine.bounds.pages;
      for (const u of [x, x + width]) for (const v of [y, y + height]) project(magazine, u, v);
    } else {
      // The pick plane is the case's front, in the case's place (not turned with its spin).
      const pick = this.cases[this.active]?.pick;
      if (!pick) return;
      if (!pick.geometry.boundingBox) pick.geometry.computeBoundingBox();
      const box = pick.geometry.boundingBox;
      if (!box) return;
      for (const u of [box.min.x, box.max.x]) for (const v of [box.min.y, box.max.y]) project(pick, u, v);
    }
    const px = Math.round(((bottom + 1) / 2) * Math.max(1, this.element.clientHeight));
    if (!Number.isFinite(px) || px === this.sceneBottom) return;
    this.sceneBottom = px;
    document.documentElement.style.setProperty('--scene-bottom', `${px}px`);
  }

  // The motion over `dt` seconds: the row's scroll, the cases, the view's pan and the booklet. Returns
  // how far the cases still are from where they are headed (layout).
  private advance(dt: number, now: number) {
    const frames = Math.min(3, dt * 60);
    if (this.cases.length && !this.dragging) {
      if (Math.abs(this.inertia) > 1e-5) {
        this.position += this.inertia * frames;
        this.inertia *= this.reducedMotion ? 0 : C.friction ** frames;
        if (Math.abs(this.inertia) < 4e-4) this.inertia = 0;
      }
      if (this.inertia === 0 && !this.indexTween) {
        // Critically damped-ish spring onto the nearest case.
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

    // Smoothed scroll velocity drives the lean, bank and dip of the cases.
    if (this.reducedMotion) {
      this.flow = 0;
    } else if (dt > 0) {
      const velocity = clamp((this.position - this.lastPosition) / dt, -40, 40);
      this.flow += (velocity - this.flow) * Math.min(1, dt * (Math.abs(velocity) > Math.abs(this.flow) ? 14 : 6));
      if (Math.abs(this.flow) < 0.01) this.flow = 0;
    }
    this.lastPosition = this.position;

    const active = this.activeIndex();
    if (this.cases.length && active !== this.active) {
      this.active = active;
      this.onIndexChange(active);
      this.updateCursor();
    }

    const residual = this.layout(dt);
    this.updateViewPan();
    for (const item of this.cases) {
      if (item.bookletModel.tick(now)) this.forceFrames = Math.max(this.forceFrames, 2);
    }
    this.updateBooklet(dt);
    return residual;
  }

  // Turns the row: the diagonal, on phones too (as on a24.raviklaassens.com; there only the places
  // are square to the screen, see layout). The open case's rotation in the row's space (square to
  // the camera, top tipped away) and the screen's right and toward-camera directions in it are
  // worked out from the turn, so an open case, and with it the booklet's flight from its lid
  // (lid.matrixWorld), sit the same on screen however the row turns.
  private turnRow() {
    this.gallery.rotation.set(THREE.MathUtils.degToRad(C.galleryRotX), THREE.MathUtils.degToRad(C.galleryRotY), 0);
    this.unturn.copy(this.gallery.quaternion).invert();
    const tipBack = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -THREE.MathUtils.degToRad(C.openTilt));
    this.facing.setFromQuaternion(this.unturn.clone().multiply(tipBack));
    this.screenRight.set(1, 0, 0).applyQuaternion(this.unturn);
    this.toCamera.set(0, 0, 1).applyQuaternion(this.unturn);
  }

  // The booklet's view pan: once the booklet starts round the cylinder (bookletPanStart) the row
  // slides up out of view by viewPanRise and the camera goes to the reader's lens (setLens).
  private updateViewPan() {
    const start = bookletPanStart(this.lidAngle, this.bookletSide);
    const away = viewPan(this.read - start + C.viewPanFrom);
    this.gallery.position.x = 0;
    this.gallery.position.y = away * C.viewPanRise;
    this.gallery.position.z = 0;
    this.setLens(away);
    if (this.ready) this.gallery.visible = away < 0.999;
  }

  // As read goes from 0 to 1, the stack feeds over the cylinder, back to front, with a bend
  // travelling from its exposed edge to its trailing edge. Carrying overlaps the roll once the
  // holders are clear; the same paper straightens and settles on its front cover.
  // The same magazine lies where it lands, closed on the cover in the same place, and keeps
  // its open spread centred. On a jump both drop out of view.
  private updateBooklet(dt: number) {
    const item = this.cases[this.reading];
    this.renderer.shadowMap.autoUpdate = Boolean(item);
    if (!item) {
      for (const each of this.cases) each.trueShade.value = 0;
      this.bookletSun.intensity = 0;
      this.bookletAmbient.intensity = 0;
      this.bookletFloor.visible = false;
      return;
    }
    const t = this.read;
    // However many sheets the booklet has now, they span its paper block (see C.bookletSheetGap).
    const loft = blockLoft(item.paperThickness, item.sheetGap, item.bookletModel.pageCount);
    const { restPosition, restQuaternion, restScale, readPosition, readQuaternion, backUp, turn, matrix, axis, tilt, centre, roll, shift, untilt, still, heading } = BOOKLET_SCRATCH;
    // The reader keeps the camera setLens gives it. Account for its viewpoint during the roll,
    // keeping the intended reading height and angle without a second camera move.
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.position.z;
    const drop = ease.power3In(this.leave) * C.leaveDrop;
    // Include the lens shift used to raise the case on short screens. The reading centre
    // stays at bookletRaise on screen as that case-only framing disappears.
    readPosition.set(0, this.camera.position.y + (this.bookletRaise + this.camera.projectionMatrix.elements[9]) * halfHeight, 0);
    // The camera never turns: above the reader it frames it with a lens shift, looking straight
    // ahead. Tip the page back from that view's image plane, not toward the camera: facing a
    // camera about 26 degrees off its axis, the square page drew about 10% taller than wide.
    const readingPitch = THREE.MathUtils.degToRad(C.bookletTilt);
    readQuaternion.setFromAxisAngle(tilt, -readingPitch);
    const size = bookletReadingSize(this.bookletPage, this.camera.position.y, this.camera.position.z, readingPitch, readPosition.y);

    const { booklet } = item;
    if (booklet.visible) {
      item.lid.updateWorldMatrix(true, false);
      matrix.multiplyMatrices(item.lid.matrixWorld, item.bookletRest).decompose(restPosition, restQuaternion, restScale);
      restPosition.sub(this.gallery.position);
      const phase = (from: number, to: number) => clamp((t - from) / (to - from), 0, 1);
      // Material feeds through a fixed cylindrical path. Moving the centre alone would leave
      // the stack rigid: the vertex shader wraps each sheet point and turns its normal with it.
      const rolled = bookletPlaced(bookletEase(clamp(t / C.bookletRollUntil, 0, 1)), this.lidAngle, this.bookletSide);
      setBookletRoll(rolled, this.lidAngle, this.bookletSide, item.bend.value);
      // Going round the cylinder, the booklet follows its own paper: placed and turned by its
      // centre on the cylinder, not by a separate path.
      bookletRoll(0, item.bend.value, centre);
      // One change of pose, eased over the whole flight from the release: the tilt, from lying in
      // the open case in perspective to flat in the reader; the size; and a shift that brings the
      // end of the way round to the reader's centre. The way round is a cylinder lying on the
      // case, its axis along the spine, and stays one: turning that axis upright as the booklet
      // went round made a cone of it, and the booklet's tilt changed more than once.
      const settle = bookletEase(phase(bookletFedAt(this.lidAngle, this.bookletSide, bookletTurnFrom(this.bookletSide)), 1));
      // The paper straightens with the same change, and lands flat. (Straightening from the
      // cylinder's front on peaked after the booklet had stopped there: a pause, then more.)
      item.bookletFlatten.value = settle * settle;
      // Where the way round ends in the case's frame, and so the shift that lands it on the
      // reader's centre (across and in depth; the height is the screen's, below).
      const natural = (time: number, out: THREE.Vector3) => {
        const progress = bookletPlaced(bookletEase(clamp(time / C.bookletRollUntil, 0, 1)), this.lidAngle, this.bookletSide);
        setBookletRoll(progress, this.lidAngle, this.bookletSide, roll);
        bookletRoll(0, roll, out);
        return out.set(out.x, 0, out.y).applyQuaternion(restQuaternion).multiplyScalar(restScale.x).add(restPosition);
      };
      natural(1, shift).sub(readPosition).negate();
      const placed = centre;
      axis.set(placed.x, 0, placed.y).applyQuaternion(restQuaternion).multiplyScalar(restScale.x);
      // The fit to the screen comes in once the booklet is out from under the lid and going round:
      // started as the paper left the holders, it moved the paper still between the lid's lips.
      const framed = ease.power3InOut(clamp((item.bend.value.y - bookletTurnFrom(this.bookletSide)) / (C.bookletFrameSpan * MM), 0, 1));
      item.stackLoft.value = loft;
      booklet.position.copy(restPosition).add(axis);
      booklet.position.x += shift.x * settle;
      booklet.position.z += shift.z * settle;
      // The height on screen is one smooth curve. Pulled out, the booklet rises over the case as it
      // lifts off the tilted lid; from where it starts round the cylinder (when the case's pan, and
      // the lens with it, start), its height on screen carries on at the speed it had and eases
      // into the reader's by bookletLevelUntil (a Hermite curve). Made of the rise, the levelling,
      // the shift and the perspective of coming toward the camera, each with its own easing, it
      // went in steps, up and down twice.
      const turnAt = bookletFedAt(this.lidAngle, this.bookletSide, bookletTurnFrom(this.bookletSide));
      if (t > turnAt) {
        const lens = this.lens;
        this.setLens(0);
        this.camera.updateMatrixWorld();
        const step = 0.005;
        const from = natural(turnAt, heading).project(this.camera).y;
        const before = natural(turnAt - step, heading).project(this.camera).y;
        this.setLens(lens);
        this.camera.updateMatrixWorld();
        const span = C.bookletLevelUntil - turnAt, u = clamp((t - turnAt) / span, 0, 1);
        const to = heading.copy(readPosition).project(this.camera).y;
        const target = (2 * u ** 3 - 3 * u ** 2 + 1) * from + (u ** 3 - 2 * u ** 2 + u) * (from - before) / step * span
          + (3 * u ** 2 - 2 * u ** 3) * to;
        const now = heading.copy(booklet.position).project(this.camera).y;
        booklet.position.y += (target - now) * (this.camera.position.z - booklet.position.z) / this.camera.projectionMatrix.elements[5];
      }
      booklet.position.y -= drop;
      // Turned about its spine by the centre's tangent, the shader bending the paper about that
      // centre; the case's pose turns into the reader's on top of that. The final tangent is -pi;
      // the backing pose cancels it to leave the front cover facing us.
      axis.set(0, 1, 0);
      backUp.setFromAxisAngle(axis, Math.PI).premultiply(readQuaternion);
      untilt.copy(restQuaternion).invert().premultiply(backUp);
      still.identity().slerp(untilt, settle);
      booklet.quaternion.copy(restQuaternion).multiply(turn.setFromAxisAngle(axis, centre.z)).premultiply(still);
      booklet.scale.setScalar(restScale.x + (size / (C.bookletSize * MM) - restScale.x) * settle);
      this.frameFlyingBooklet(item, framed);
      seatInBooklet(item);
    }

    // The light comes in as the booklet arrives. The floor's shadow fades in once it has landed
    // (fadeFloorShadow); with zero opacity the floor stays hidden.
    const [lightFrom, lightUntil] = C.bookletLightIn;
    const lighting = ease.power3InOut(clamp((t - lightFrom) / (lightUntil - lightFrom), 0, 1));
    const [sunFrom, sunUntil] = C.bookletSunIn;
    this.bookletSun.intensity = (C.bookletTravelSun + (C.bookletSun - C.bookletTravelSun) * lighting)
      * ease.power3InOut(clamp((t - sunFrom) / (sunUntil - sunFrom), 0, 1));
    this.bookletSun.shadow.intensity = this.bookletSingle && this.bookletShown ? C.bookletSingleShadow : 1;
    this.bookletAmbient.intensity = (this.bookletSingle ? C.bookletAmbientSingle : C.bookletAmbient) * lighting;
    // bajoelencuadre: the paper's shading (withTrueColour) only once the booklet has landed, so no
    // fold or band of light crosses it on the way out of where the case was.
    const [shadeFrom, shadeUntil] = C.bookletShadeIn;
    item.trueShade.value = ease.power3InOut(clamp((t - shadeFrom) / (shadeUntil - shadeFrom), 0, 1));
    this.bookletFloor.material.opacity = C.bookletFloorShadow * this.floorShade;
    this.bookletFloor.visible = this.bookletFloor.material.opacity > 0;

    const magazine = this.magazine;
    if (magazine) this.updateShift(magazine, dt);
    // The rig, and the magazine with it: its pages lie on its z = 0 plane, where the booklet's back
    // page was.
    const rig = this.bookletRig;
    rig.quaternion.copy(readQuaternion);
    rig.scale.setScalar(size);
    axis.set(-this.bookletShift * size, 0, -(item.bookletDepth / C.bookletSize) * size / 2).applyQuaternion(readQuaternion);
    rig.position.copy(readPosition).add(axis);
    rig.position.y -= drop;
    if (!magazine) return;
    if (this.bookletShown) {
      item.stackLoft.value = loft;
      magazine.position.copy(rig.position);
      magazine.quaternion.copy(rig.quaternion);
      magazine.scale.copy(rig.scale);
    }
    // Back on its cover and centred on it again: the booklet takes over for the way back.
    if (this.closingBooklet && magazine.page === 0 && !magazine.turning && Math.abs(this.bookletShift - 0.5) < 0.03) this.putBookletBack();
    if (this.swap && this.bookletShown) this.swapStep(magazine);
  }

  // Frame the curved paper and keep it above the case. Fit by adjusting the paper's scale,
  // never by pushing it back through the tray. The case itself keeps its upward-only pan.
  // `free` (0 to 1) brings in the fit to the screen and the envelope for the stack's bulge over
  // bookletFrameSpan mm once the booklet is out from under the lid. On short screens and phones the
  // stored booklet shows larger than it lands, and the envelope lay below the paper: in at once,
  // they jumped it 6 to 37 px in one frame. Clearance of the paper itself applies in full.
  private frameFlyingBooklet(item: JewelCase, free: number) {
    if (free === 0) return;
    const { booklet, bend: { value: roll } } = item;
    const { point, paper, matrix, caseMatrix, lidMatrix, bounds, normal } = BOOKLET_SCRATCH;
    let count = 0;
    for (let n = 0; n <= 16; n++) {
      bookletBent((n / 16 - 0.5) * C.bookletSize * MM, roll, item.bookletFlatten.value, point);
      const bx = point.x, bz = point.y, angle = point.z;
      for (let m = 0; m <= 8; m++) for (const side of [-1, 1]) {
        // The bulge's padding, and the paper block's thickness beyond the thinnest booklet's.
        const z = side * (C.bookletFlightDepth + (item.paperThickness - C.bookletBlockMin) / 2) * MM * free;
        bounds[count++] = bx + Math.sin(angle) * z;
        bounds[count++] = (m / 8 - 0.5) * C.bookletSize * MM;
        bounds[count++] = bz + Math.cos(angle) * z;
      }
    }
    const height = this.element.clientHeight;
    const margin = this.short ? C.bookletFlightMarginShort : C.bookletFlightMargin;
    const limit = Math.max(0.1, 1 - margin * 2 / height);
    const projection = this.camera.projectionMatrix.elements;
    const tan = 1 / projection[5];
    const top = limit + projection[9], bottom = -limit + projection[9];
    // Use the same padded paper bounds at the final reading pose as the size ceiling.
    // This prevents the roll's forward depth or the shared camera from magnifying it past
    // its landing size, and is exactly neutral at the handoff to the reader.
    const finalY = Math.tan(THREE.MathUtils.degToRad(C.cameraFOV / 2)) * C.cameraDistance * this.bookletRaise;
    const finalDistance = lensDistance(C.viewFOV);
    // Read head-on: the camera doesn't rise for the booklet (see setLens).
    const cameraY = 0;
    const finalPitch = THREE.MathUtils.degToRad(C.bookletTilt);
    const finalSize = bookletReadingSize(this.bookletPage, cameraY, finalDistance, finalPitch, undefined, this.bookletRaise);
    const finalTan = Math.tan(THREE.MathUtils.degToRad(C.viewFOV / 2));
    // The paper's own height, without the bulge padding: the padding projects differently as the
    // paper turns, and let the paper itself come in 3% larger than it lands.
    let finalLow = Infinity, finalHigh = -Infinity;
    for (const y of [-finalSize / 2, finalSize / 2]) {
      const worldY = finalY + Math.cos(finalPitch) * y;
      const worldZ = -Math.sin(finalPitch) * y;
      const projected = (worldY - cameraY) / ((finalDistance - worldZ) * finalTan);
      finalLow = Math.min(finalLow, projected);
      finalHigh = Math.max(finalHigh, projected);
    }
    const maxSpan = finalHigh - finalLow;
    item.body.updateWorldMatrix(true, false);
    caseMatrix.copy(item.body.matrixWorld).invert();
    item.lid.updateWorldMatrix(true, false);
    lidMatrix.copy(item.lid.matrixWorld).invert();
    const apron = C.bookletClearanceApron * MM;
    // The clearance margin comes in with the fit; the paper never goes into the plastic. Kept at
    // once, the margin lifted the paper in one frame as it left the holders.
    const spare = C.bookletClearance * MM * free;
    // The paper keeps 2.5 mm clear of the tray's front.
    const surface = (CASE.trayFront + 2.5) * MM + spare;
    // Alternate framing and clearance. Both use the same formed-paper bounds; a correction
    // to one cannot silently invalidate the other. There is no state carried between frames.
    for (let pass = 0; pass < 8; pass++) {
      matrix.compose(booklet.position, booklet.quaternion, booklet.scale);
      let lower = -Infinity, upper = Infinity, projectedLow = Infinity, projectedHigh = -Infinity;
      for (let i = 0; i < count; i += 3) {
        point.fromArray(bounds, i).applyMatrix4(matrix);
        const distance = this.camera.position.z - point.z;
        // Each sample is padded both ways; the paper is midway, after the second.
        if (i % 6 === 3) {
          paper.set((bounds[i - 3] + bounds[i]) / 2, (bounds[i - 2] + bounds[i + 1]) / 2, (bounds[i - 1] + bounds[i + 2]) / 2).applyMatrix4(matrix);
          const projected = (paper.y - this.camera.position.y) / ((this.camera.position.z - paper.z) * tan);
          projectedLow = Math.min(projectedLow, projected);
          projectedHigh = Math.max(projectedHigh, projected);
        }
        upper = Math.min(upper, top * distance * tan - (point.y - this.camera.position.y));
        lower = Math.max(lower, bottom * distance * tan - (point.y - this.camera.position.y));
      }
      const distance = this.camera.position.z - booklet.position.z;
      const back = Math.max(0, (lower - upper) / ((top - bottom) * tan));
      // Only its size is fitted, not its place: the booklet may leave the screen on the way, and
      // shifted to keep inside the margins it was pushed down as it went over the top of its arc,
      // a second step in its height. (Its height on screen is set before, as one curve.)
      const fit = 1 + (Math.min(distance / (distance + back), maxSpan / (projectedHigh - projectedLow), 1) - 1) * free;
      booklet.scale.multiplyScalar(fit);
      let lift = 0;
      if (this.gallery.visible) {
        let liftBody = 0, liftLid = 0;
        matrix.compose(booklet.position, booklet.quaternion, booklet.scale);
        matrix.premultiply(caseMatrix);
        for (let i = 0; i < count; i += 3) {
          point.fromArray(bounds, i).applyMatrix4(matrix);
          // The 45-degree apron makes clearance start smoothly beside the case instead of
          // jumping when a sample crosses its edge.
          const outside = Math.max(0, Math.abs(point.x) - C.caseWidth * MM / 2 - apron, Math.abs(point.y) - C.caseHeight * MM / 2 - apron);
          liftBody = Math.max(liftBody, surface - outside - point.z);
        }
        matrix.compose(booklet.position, booklet.quaternion, booklet.scale).premultiply(lidMatrix);
        for (let i = 0; i < count; i += 3) {
          point.fromArray(bounds, i).applyMatrix4(matrix);
          const across = Math.max(0, Math.abs(point.x + CASE.hingeX * MM) - C.caseWidth * MM / 2 - apron);
          const outside = Math.max(across, Math.abs(point.y) - C.caseHeight * MM / 2 - apron, 0);
          let ceiling = CASE.lidInner * MM + outside;
          // The paper leaves beneath the lid: its top/bottom lips extend farther down
          // than the plate and can catch the trailing edge during screen fitting. Beside a lip,
          // inside it, the paper is clear at any depth: the limit rises steeply away from it (it
          // rose at 45 degrees over the 10 mm apron, so the paper lying 1.5 mm beside the lips
          // was pushed out several mm in one frame as it came free).
          const beside = Math.max(0, (C.caseHeight / 2 - C.caseWall) * MM - Math.abs(point.y));
          const flangeOutside = Math.max(across, beside * C.bookletLipSteep,
            Math.abs(point.y) - C.caseHeight * MM / 2 - apron, 0);
          ceiling = Math.min(ceiling, (C.caseDepth / 2 - C.lidFlange) * MM + flangeOutside);
          liftLid = Math.max(liftLid, point.z - ceiling + spare);
        }
        // Under the lid, out along its normal: the case lies tilted, and moved toward the camera
        // the paper slid along its spine into the lid's lip. Over the body, toward the camera: along
        // its tilted normal it also rose on screen as it went round over the disc half. There it
        // comes in with the fit: the paper still on the lid beside the hinge lies lower than the
        // tray, and held to the tray's height at once, it jumped 7 mm as its edge left the holders.
        if (liftBody > 0) booklet.position.z += liftBody * free / caseMatrix.elements[10];
        if (liftLid > 0) booklet.position.addScaledVector(normal.setFromMatrixColumn(item.lid.matrixWorld, 2), -liftLid);
        lift = Math.max(liftBody * free, liftLid);
      }
      if (fit > 0.99999 && lift < 1e-5) break;
    }
  }

  // Eases bookletShift toward where the magazine should be held in the middle.
  private updateShift(magazine: LeafThroughObject, dt: number) {
    // One page at a time, it always lies right of the spine. An open spread is centred as soon as
    // it opens; a closed one (on its cover or back page) only once the last turn has landed, so it
    // doesn't slide while a page is still turning.
    const pages = magazine.visiblePages;
    if (!this.bookletShown || magazine.layout === 'single') this.bookletTarget = 0.5;
    // bajoelencuadre: changing artist (swapStep), it stays where it is: centred on its cover for
    // the moment it is shut, it shook left and back as it opened again straight away.
    else if (this.swap) this.bookletTarget = this.bookletShift;
    else if (this.closingBooklet) {
      // Closing, the booklet centres on its cover along with the pages turning back, a step a
      // page, so it arrives as the last one lands and the way back can start then (centred only
      // after the turn, the flight waited most of a second; all at once, it jumped ahead of it).
      const remaining = Math.max(0, magazine.page - 2);
      this.bookletTarget = 0.5 * (1 - (this.closingFrom > 0 ? remaining / this.closingFrom : 0));
    }
    else if (pages.length > 1) this.bookletTarget = 0;
    else if (!magazine.turning) this.bookletTarget = pages[0] === 0 ? 0.5 : -0.5;
    const target = this.bookletTarget;
    this.bookletShift += (target - this.bookletShift) * (this.reducedMotion ? 1 : Math.min(1, dt * C.bookletCentreFollow));
    if (Math.abs(target - this.bookletShift) < 0.001) this.bookletShift = target;
    else this.forceFrames = Math.max(this.forceFrames, 2);
  }

  // The camera, from the gallery (0) to the booklet view (1). The field of view narrows to viewFOV
  // while the camera backs off, so the z = 0 plane stays framed the same. The booklet is read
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
    // The raise on short screens (rowRaiseShort), as a fraction of the height; gone in the booklet view.
    const raise = this.short ? ((C.rowRaiseShort + (C.openRaiseShort - C.rowRaiseShort) * this.openRoom) / Math.max(1, this.element.clientHeight)) * (1 - amount) : 0;
    if (amount > 0 || raise) this.camera.setViewOffset(aspect, 1, 0, raise, aspect, 1);
    else {
      this.camera.clearViewOffset();
      this.camera.aspect = aspect;
    }
    this.camera.updateProjectionMatrix();
    // Gone as the reader's lights come in (bookletLightIn).
    const [lightFrom, lightUntil] = C.bookletLightIn;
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

  // Places every case on a shallow arc, then eases each one toward its slot. Cases further
  // from the front follow more loosely, so the row trails behind fast moves.
  private layout(dt: number) {
    const active = this.activeIndex();
    const moving = !this.reducedMotion;
    const lean = moving ? clamp(Math.sign(this.flow) * Math.sqrt(Math.abs(this.flow)) * C.flowLean, -C.flowLeanMax, C.flowLeanMax) : 0;
    const dip = moving ? Math.min(C.flowDipMax, Math.abs(this.flow) * C.flowDip) : 0;
    const follow = this.dragging ? C.followTight : C.followBase;
    const depth = Math.max(0.12, C.depthGap) * C.arcSpan;
    const narrow = this.narrow;
    // While a case opens, the others move aside and back to make room.
    let focus = -1;
    let room = 0;
    this.cases.forEach((item, index) => {
      if (item.open > room) {
        room = item.open;
        focus = index;
      }
    });
    room = ease.power3InOut(clamp(room / 0.6, 0, 1));
    this.openRoom = room;
    let residual = 0;

    this.cases.forEach((item, index) => {
      const offset = index - this.position;
      const distance = Math.abs(offset);
      const isActive = index === active;
      // The arc (desktop) or, on phones, places square to the screen (see C.phoneStep).
      const angle = narrow ? 0 : offset * C.arcStep;
      // Spread rowScale wider for its larger booklets; the front one's lift is the open case's too.
      const row = this.rowScale;
      let x = narrow ? 0 : Math.sin(angle) * C.hGap * C.arcSpan * row;
      let y = (isActive ? C.activeDiscY : 0) - dip * (isActive ? 0.7 : 1) * row;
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
      let rotZ = -lean * C.flowBank * (isActive ? 0.7 : 1);
      // On phones the front one is phoneLeadScale and the others phoneSideScale, eased over the
      // last place so a move doesn't jump.
      const lead = Math.max(0, 1 - distance);
      const phoneScale = C.phoneSideScale + (C.phoneLeadScale - C.phoneSideScale) * lead;
      const desktopScale = isActive ? 1 : Math.max(C.inactiveScale, 1 - distance * C.inactiveStep);
      const restScale = (narrow ? phoneScale : desktopScale) * C.caseScale * row;
      let scale = restScale * this.intro.active;
      if (isActive) {
        // Intro: the front one rises from below and behind, turning from edge-on to the camera.
        const rest = 1 - this.intro.active;
        y -= rest * C.introRise;
        z -= rest * C.introBack;
        rotY += rest * THREE.MathUtils.degToRad(C.introTurn);
      }
      if (focus >= 0 && index !== focus) {
        const aside = Math.sign(index - focus) * room * C.openSpread;
        const back = room * C.openRecede;
        x += this.screenRight.x * aside - this.toCamera.x * back;
        y += this.screenRight.y * aside - this.toCamera.y * back;
        z += this.screenRight.z * aside - this.toCamera.z * back;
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

      // Opening: first the case turns toward the camera and settles at its open size, then the lid
      // swings open while the body slides right, keeping the open case centred.
      const face = ease.power3InOut(clamp(item.open / 0.6, 0, 1));
      const swing = ease.power3InOut(clamp((item.open - 0.3) / 0.7, 0, 1));
      if (face > 0) {
        rotX += (this.facing.x - rotX) * face;
        rotY += (this.facing.y - rotY) * face;
        rotZ += (this.facing.z - rotZ) * face;
        scale += (C.openScale * this.openFit * this.intro.active - scale) * face;
        x += this.toCamera.x * C.openForward * face;
        y += this.toCamera.y * C.openForward * face;
        z += this.toCamera.z * C.openForward * face;
      }
      // Opened like a book: short of flat, both halves rise equally from the hinge into a V toward
      // the camera, the body turning back about the hinge by half of what the lid stops short of
      // flat, and the hinge (the spine) slides to the middle. Flat (180°) the body doesn't turn.
      const lidAngle = THREE.MathUtils.degToRad(this.lidAngle);
      const rise = ((Math.PI - lidAngle) / 2) * swing;
      const hinge = CASE.hingeX * MM;
      item.body.rotation.y = -rise;
      item.body.position.set(hinge * (1 - swing) - hinge * Math.cos(rise), 0, -hinge * Math.sin(rise));
      item.lid.rotation.y = -swing * lidAngle;
      // The pick plane covers both halves as seen from the front.
      item.pick.scale.x = 1 + swing * (2 * Math.cos(rise) - 1);

      // The hovered case tilts toward the cursor; an open case only follows it a little.
      const hoverTarget = this.hovered === index && this.spinning < 0 ? 1 : 0;
      item.hover += (hoverTarget - item.hover) * Math.min(1, dt * 10);
      if (item.hover > 0.001) {
        const tilt = item.hover * C.hoverTiltStrength * (1 - face * (1 - C.openHoverTilt));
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
    // Emptying the collection is no loading progress to report.
    this.onProgress = undefined;
    this.setAlbums([]);
    const { geometries, materials } = this.shared;
    [...Object.values(geometries), ...Object.values(materials)].forEach((resource) => resource.dispose());
    this.bookletFloor.geometry.dispose();
    this.bookletFloor.material.dispose();
    this.bookletSun.shadow.dispose();
    this.environment.dispose();
    this.renderer.dispose();
    // Switching artists makes a new scene; free the context now rather than at garbage collection,
    // since browsers only keep a few alive.
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
