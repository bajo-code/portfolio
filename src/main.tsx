import { render } from 'solid-js/web';
import { For, Index, Match, Show, Switch, batch, createComputed, createEffect, createMemo, createSignal, on, onCleanup, onMount, untrack } from 'solid-js';
import { Navigate, Route, Router, useLocation, useNavigate, useParams } from '@solidjs/router';
import type { Accessor } from 'solid-js';
import { GalleryScene, prefersReducedMotion } from './scene';
import { mountAboutHero } from './aboutHero';
import { Polaroids } from './polaroids';
import polaroidPhotos from 'virtual:polaroids';
import type { PointerState } from './scene';
import { aboutPath, collectionPath, letterPath, collectionsPath, galleryLink, infoRows, loadCatalog, moveLegacyLinks, polaroidsPath, shownTitle, siteBase, sitePath } from './collection';
import type { Collection, Catalog, GalleryLink, GalleryMode, Theme } from './collection';
import type { PageSource } from 'leafthrough';
import './style.css';


// Diagnostics on the screen, with `?diag=1` before the hash: stalls of the frame loop, for looking
// at a phone. Nothing is made without the flag. With &log=<url> every line is also posted to that
// address, so a phone's log can be read on a computer on the same network. The dev server only:
// the production build drops all of it, so it never posts anywhere.
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('diag')) {
  const DIAG_LOG = new URLSearchParams(window.location.search).get('log');
  const box = document.createElement('pre');
  // Small, so it covers none of the controls: the last four lines, each cut short; the whole log
  // goes over the network (DIAG_LOG) and to window.__diag.lines.
  box.style.cssText = 'position:fixed;left:0;top:env(safe-area-inset-top,0px);z-index:99;margin:0;padding:4px 6px;max-width:100vw;max-height:16vh;overflow:hidden;font:9px/1.25 ui-monospace,monospace;color:#fff;background:rgba(0,0,0,.6);white-space:pre;pointer-events:none';
  document.body.appendChild(box);
  const lines: string[] = [];
  const t0 = performance.now();
  const draw = () => { box.textContent = lines.slice(-4).map((line) => line.split('\n')[0].slice(0, 70)).join('\n'); };
  const send = (text: string) => { if (DIAG_LOG) fetch(DIAG_LOG, { method: 'POST', mode: 'cors', keepalive: true, body: text }).catch(() => {}); };
  const log = (line: string) => { const stamped = `${((performance.now() - t0) / 1000).toFixed(2)} ${line}`; lines.push(stamped); draw(); send(stamped); };
  // A gap between animation frames over 80 ms is a stall of the frame loop.
  let last = performance.now();
  let gapCount = 0;
  let gapMax = 0;
  let lastGapReport = last;
  const tick = (now: number) => {
    if (now - last > 80) { gapCount++; gapMax = Math.max(gapMax, now - last); }
    // Reporting every slow frame creates network and DOM work on the same thread we measure.
    if (gapCount && now - lastGapReport >= 3000) {
      log(`${gapCount} frame gaps >80 ms, max ${Math.round(gapMax)} ms in 3 s`);
      gapCount = gapMax = 0;
      lastGapReport = now;
    }
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  document.addEventListener('visibilitychange', () => log(`visibility ${document.visibilityState}`));
  (window as unknown as { __diag: { lines: string[] } }).__diag = { lines };
}

// Bubble cursor (mouse only): a dot on the pointer (no lag). Over something interactive it grows a
// little, and once the pointer has rested for labelDelay it opens like a tooltip and says what a
// click will do (options.label). Moving more than restSlop pixels, a click (a page turned on the
// spot keeps the same label, and the tip came up over a still hand), or a change of action (say
// Next becoming Open after a click) hides the label and restarts the wait. Over a button or link (props
// from .button: the text buttons and links) it becomes a larger dot, and a clone of the
// element in the page's colour, laid over it and clipped to the dot, shows it in that colour inside the dot. The clone sits in one
// layer above the bubble, so it works over blurred overlays too, whose blur would trap a copy beneath it.
const labelDelay = 3000;
const restSlop = 3;
const canBubble = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
// Touch-only screens get a one-time hint under the info table (see App); remembered here, and
// storage that throws (private mode) just shows it again next time.
const touchOnly = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
const hintKey = 'bajoelencuadre:touch-hint';
const hintSeen = () => { try { return localStorage.getItem(hintKey) === '1'; } catch { return false; } };
const rememberHint = () => { try { localStorage.setItem(hintKey, '1'); } catch { /* private mode */ } };
const cloneStyles = ['font', 'letterSpacing', 'textTransform', 'textDecoration', 'textUnderlineOffset', 'display', 'alignItems', 'justifyContent', 'justifyItems', 'gap', 'padding', 'whiteSpace'] as const;
const contentRect = (element: Node) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect();
};

interface BubbleOptions {
  // What a click will do, shown as the label; empty for none.
  label: Accessor<string>;
  // Whether the page is showing yet.
  revealed: Accessor<boolean>;
}

// Event handlers for the surfaces the bubble moves over, and for text buttons and links.
interface SurfaceProps {
  onPointerMove: (event: PointerEvent) => void;
  onPointerEnter: (event: PointerEvent) => void;
  onPointerLeave: () => void;
  onPointerDown: () => void;
  onPointerUp: () => void;
}
// The move is a native listener: Solid's delegated handlers skip disabled buttons, which left no dot
// over them.
interface ButtonProps {
  'data-bubble': string;
  'on:pointermove': (event: PointerEvent) => void;
  onPointerEnter: (event: PointerEvent) => void;
  onPointerLeave: () => void;
}

function createBubble(options: BubbleOptions) {
  const reducedMotion = prefersReducedMotion();
  let bubble!: HTMLDivElement;
  let layer!: HTMLDivElement;
  let body!: HTMLSpanElement;
  const [over, setOver] = createSignal(false);
  const [shown, setShown] = createSignal(false);
  const [pressed, setPressed] = createSignal(false);
  // Over a disabled button (the caption of an open item, the last collection's Next) a click does
  // nothing, so the dot stays plain, with no label.
  const [plain, setPlain] = createSignal(false);
  const [tip, setTip] = createSignal({ text: '', shown: false });
  let tipTimer = 0;
  const rest = { x: 0, y: 0 };
  // A memo, so the wait restarts only when the label changes, not on every change of what it's
  // derived from.
  const label = createMemo(options.label);
  // No label while something shows a keyboard focus ring: the keyboard is in use, and a tooltip by
  // the mouse would compete with it. A label already open closes when a ring appears.
  const keyboardFocus = () => Boolean(document.querySelector(':focus-visible'));
  function armTip() {
    clearTimeout(tipTimer);
    setTip((current) => ({ ...current, shown: false }));
    if (label()) tipTimer = window.setTimeout(() => setTip({ text: label(), shown: Boolean(label()) && !keyboardFocus() }), labelDelay);
  }
  createEffect(on(label, armTip));
  // After the focus moves or a key is pressed, the ring has settled by the next frame.
  const closeTipForFocus = () => requestAnimationFrame(() => {
    if (keyboardFocus()) setTip((current) => ({ ...current, shown: false }));
  });
  const mouse = { x: 0, y: 0, clip: 0, raf: 0, left: 0, top: 0 };
  // Over a button the clone shows through a circle exactly the dot's size as drawn, read from the
  // dot every frame while it grows or shrinks; a circle animated on its own fell out of step with
  // the dot's transition, which showed a small symbol half white when the pointer jumped between
  // buttons. Off a button the clone's circle closes quickly.
  function follow() {
    bubble.style.transform = `translate3d(${mouse.x}px, ${mouse.y}px, 0)`;
    let settled: boolean;
    if (over()) {
      const clip = (body.offsetWidth / 2) * new DOMMatrixReadOnly(getComputedStyle(body).transform).a;
      settled = body.getAnimations().length === 0 && Math.abs(clip - mouse.clip) < 0.05;
      mouse.clip = clip;
    } else {
      mouse.clip = reducedMotion || mouse.clip < 0.1 ? 0 : mouse.clip * 0.75;
      settled = mouse.clip === 0;
    }
    layer.style.clipPath = `circle(${mouse.clip}px at ${mouse.x - mouse.left}px ${mouse.y - mouse.top}px)`;
    mouse.raf = settled ? 0 : requestAnimationFrame(follow);
  }
  function move(event: PointerEvent) {
    if (!canBubble || event.pointerType !== 'mouse') return;
    mouse.x = event.clientX;
    mouse.y = event.clientY;
    if (Math.hypot(mouse.x - rest.x, mouse.y - rest.y) > restSlop) {
      rest.x = mouse.x;
      rest.y = mouse.y;
      armTip();
    }
    if (!shown()) setShown(true);
    if (!mouse.raf) mouse.raf = requestAnimationFrame(follow);
  }
  // The element under the pointer, and what it looked like when cloned.
  let target: HTMLElement | null = null;
  let cloned = '';
  let clonedBox = '';
  // The element the clone was made from: only its own changes are synced in place (syncClone).
  let clonedFrom: HTMLElement | null = null;
  const box = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    return [rect.left, rect.top, rect.width, rect.height].join('|');
  };
  const signature = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    return [element.className, element.textContent, element.getAttribute('aria-current'), element.getAttribute('aria-label'), rect.left, rect.top, rect.width, rect.height].join('|');
  };
  function showClone(element: HTMLElement) {
    target = element;
    cloned = signature(element);
    clonedBox = box(element);
    clonedFrom = element;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const clone = element.cloneNode(true) as HTMLElement;
    for (const node of [clone, ...clone.querySelectorAll<HTMLElement>('[id], [data-bubble]')]) {
      node.removeAttribute('id');
      node.removeAttribute('data-bubble');
    }
    for (const name of cloneStyles) clone.style[name] = style[name];
    // Inline boxes ignore translate (used below to line the clone up), and an inline-block would sit
    // on the layer's baseline.
    if (style.display === 'inline') clone.style.display = 'block';
    Object.assign(clone.style, {
      position: 'static', inset: 'auto', translate: 'none', transform: 'none', transition: 'none', opacity: '1', visibility: 'visible',
      margin: '0', width: '100%', height: '100%', boxSizing: 'border-box', color: 'var(--bg)', textDecorationColor: 'var(--bg)', pointerEvents: 'none',
    });
    layer.replaceChildren(clone);
    Object.assign(layer.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    // Inline text lays out its line box differently once it stands alone, so line the clone's
    // content up with the original's.
    const from = contentRect(clone);
    const to = contentRect(element);
    clone.style.translate = `${to.left - from.left}px ${to.top - from.top}px`;
    mouse.left = rect.left;
    mouse.top = rect.top;
    setOver(true);
    setShown(true);
    if (!mouse.raf) mouse.raf = requestAnimationFrame(follow);
  }
  function enterButton(event: PointerEvent) {
    const element = event.currentTarget as HTMLElement;
    const disabled = (element as HTMLButtonElement).disabled;
    setPlain(disabled);
    if (canBubble && event.pointerType === 'mouse' && !disabled) showClone(element);
  }
  // Leaving by moving hides the bubble until the next move over a surface; leaving because the
  // element went away keeps the dot where the pointer is.
  function leaveButton(hide = true) {
    target = null;
    setOver(false);
    setPlain(false);
    if (hide) setShown(false);
    if (!mouse.raf) mouse.raf = requestAnimationFrame(follow);
  }
  // A click or a key can change or remove the element under a still pointer, with no pointer event
  // to say so: Back hides as the item closes, the caption changes under the pointer.
  // For a moment afterwards, check every frame what is under the pointer: drop the clone if the
  // element is gone, inactive (disabled, inert, aria-hidden) or still fading in, redraw it if the
  // element changed, or move to another button now under the pointer.
  const usable = (element: HTMLElement | null | undefined): element is HTMLElement => Boolean(element?.isConnected) && !(element as HTMLButtonElement).disabled
    && !element!.closest('[inert], [aria-hidden="true"]') && Number(getComputedStyle(element!).opacity) > 0.5;
  let recheckUntil = 0;
  let recheckRaf = 0;
  function recheck() {
    recheckRaf = 0;
    if (target || shown()) {
      const hit = document.elementFromPoint(mouse.x, mouse.y)?.closest<HTMLElement>('[data-bubble]');
      const next = usable(hit) ? hit : null;
      if (next !== target) {
        if (next) showClone(next);
        else leaveButton(false);
        setPlain(!next && Boolean((hit as HTMLButtonElement | null)?.disabled));
      } else if (target && signature(target) !== cloned) {
        if (box(target) === clonedBox && syncClone(target)) cloned = signature(target);
        else showClone(target);
      }
    }
    if (performance.now() < recheckUntil) recheckRaf = requestAnimationFrame(recheck);
  }
  // When only the state of the element changed (its classes, at the same size and with the same
  // words), update the clone in place rather than rebuilding it, so its own transitions run inside
  // the dot as they do on the page. Returns false if it needs a rebuild, as it does for another
  // element, even one with the same words.
  function syncClone(element: HTMLElement) {
    const clone = layer.firstElementChild;
    if (!clone || element !== clonedFrom || clone.textContent !== element.textContent) return false;
    const from = element.querySelectorAll('*');
    const to = clone.querySelectorAll('*');
    if (from.length !== to.length) return false;
    from.forEach((node, index) => {
      const classes = node.getAttribute('class') ?? '';
      if (to[index].getAttribute('class') !== classes) to[index].setAttribute('class', classes);
    });
    return true;
  }
  function watch() {
    if (!canBubble) return;
    armTip();
    recheckUntil = performance.now() + 1000;
    if (!recheckRaf) recheckRaf = requestAnimationFrame(recheck);
  }
  window.addEventListener('click', watch, true);
  window.addEventListener('keydown', watch, true);
  window.addEventListener('keydown', closeTipForFocus, true);
  document.addEventListener('focusin', closeTipForFocus);
  onCleanup(() => {
    clearTimeout(tipTimer);
    cancelAnimationFrame(mouse.raf);
    cancelAnimationFrame(recheckRaf);
    window.removeEventListener('click', watch, true);
    window.removeEventListener('keydown', watch, true);
    window.removeEventListener('keydown', closeTipForFocus, true);
    document.removeEventListener('focusin', closeTipForFocus);
  });
  return {
    over,
    move,
    hide: () => setShown(false),
    // For the surfaces the bubble moves over.
    // Entering counts as moving: a surface can come out from under a still pointer (an overlay closing).
    surface: { onPointerMove: move, onPointerEnter: move, onPointerLeave: () => setShown(false), onPointerDown: () => setPressed(true), onPointerUp: () => setPressed(false) } satisfies SurfaceProps,
    // For text buttons and links.
    button: { 'data-bubble': '', 'on:pointermove': move, onPointerEnter: enterButton, onPointerLeave: () => leaveButton() } satisfies ButtonProps as ButtonProps,
    view: () => (
      <>
        <div class="bubble" ref={bubble} aria-hidden="true">
          <span class="bubble-body" ref={body} classList={{ 'is-shown': shown() && options.revealed(), 'is-active': Boolean(label()) && !over() && !plain(), 'is-wide': tip().text.length > 8, 'has-label': tip().shown && !over() && !plain(), 'is-button': over(), 'is-pressed': pressed() }}>
            <span class="bubble-label">{tip().text}</span>
          </span>
        </div>
        <div class="bubble-copy" ref={layer} aria-hidden="true" />
      </>
    ),
  };
}

// Applies a theme: page colours as CSS variables, the browser bar colour and the title.
function applyTheme(theme: Theme, title: string) {
  const root = document.documentElement.style;
  root.setProperty('--bg', theme.background);
  root.setProperty('--bg-center', theme.backgroundCenter);
  root.setProperty('--bg-edge', theme.backgroundEdge);
  root.setProperty('--ink', theme.ink);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.background);
  document.title = title;
}

// The inside pages of a collection's photobook, for the scene, which adds the cover and back page its item
// already shows. The archive stores many photobook pages as two-page spreads: they are split only in
// memory, preserving the source scans on disk. A scan that fails to load is left out. Kept per
// collection, so the photobook opens again without decoding its scans again.
// The loading dial: the disc's centre below the window, degrees of disc per percent (S..100 spans
// 336°), its stops, and the window, a wedge between radii 129 and 180 and rays at ±11° with 6 px
// rounded corners, like the F3's.
const DIAL_CY = 182, DIAL_DEG = 3.2, DIAL_GATES = [25, 50, 75], DIAL_DWELL = 600;
const DIAL_WEDGE = (() => {
  const A = 11, RO = 180, RI = 129, c = 6, da = (r: number) => c / r * 180 / Math.PI;
  const P = (r: number, a: number) => { const t = a * Math.PI / 180; return `${(r * Math.sin(t)).toFixed(2)} ${(DIAL_CY - r * Math.cos(t)).toFixed(2)}`; };
  return `M${P(RO - c, -A)}Q${P(RO, -A)} ${P(RO, -A + da(RO))}A${RO} ${RO} 0 0 1 ${P(RO, A - da(RO))}Q${P(RO, A)} ${P(RO - c, A)}`
    + `L${P(RI + c, A)}Q${P(RI, A)} ${P(RI, A - da(RI))}A${RI} ${RI} 0 0 0 ${P(RI, -A + da(RI))}Q${P(RI, -A)} ${P(RI + c, -A)}Z`;
})();

const photobookCache = new Map<string, Promise<PageSource[]>>();
function photobookPages(collection: Collection) {
  const cached = photobookCache.get(collection.id);
  if (cached) return cached;
  const loadImage = async (src: string) => {
    const image = new Image();
    image.decoding = 'async';
    image.src = src;
    await image.decode();
    return image;
  };
  const square = (image: HTMLImageElement, panel: number, panels: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const panelWidth = image.naturalWidth / panels;
    const context = canvas.getContext('2d')!;
    if (collection.photobookFit === 'contain') {
      // Preserve the complete half-spread, especially its centre edge. Centre-cropping each
      // half separately drops two strips of artwork and breaks continuous shapes at the spine.
      const scale = 1024 / Math.max(panelWidth, image.naturalHeight);
      const width = panelWidth * scale, height = image.naturalHeight * scale;
      const x = (1024 - width) / 2, y = (1024 - height) / 2;
      context.drawImage(image, panel * panelWidth, 0, panelWidth, image.naturalHeight, x, y, width, height);
      // Extend only the outermost pixel into the narrow padding, without stretching the art.
      if (y > 0) {
        context.drawImage(image, panel * panelWidth, 0, panelWidth, 1, x, 0, width, y);
        context.drawImage(image, panel * panelWidth, image.naturalHeight - 1, panelWidth, 1, x, y + height, width, y);
      }
      if (x > 0) {
        context.drawImage(image, panel * panelWidth, 0, 1, image.naturalHeight, 0, y, x, height);
        context.drawImage(image, (panel + 1) * panelWidth - 1, 0, 1, image.naturalHeight, x + width, y, x, height);
      }
      return canvas;
    }
    const crop = Math.min(panelWidth, image.naturalHeight);
    context.drawImage(image, panel * panelWidth + (panelWidth - crop) / 2, (image.naturalHeight - crop) / 2, crop, crop, 0, 0, 1024, 1024);
    return canvas;
  };
  const pages = Promise.all((collection.photobookScans ?? []).map((src) => loadImage(src).catch(() => null))).then((scans) => {
    const pages: PageSource[] = [];
    for (const scan of scans) {
      if (!scan) continue;
      const ratio = scan.naturalWidth / scan.naturalHeight;
      const panels = ratio > 3.4 ? 4 : ratio > 1.45 ? 2 : 1;
      for (let panel = 0; panel < panels; panel++) pages.push(square(scan, panel, panels));
    }
    return pages;
  });
  photobookCache.set(collection.id, pages);
  return pages;
}

// bajoelencuadre, the artists list: an artist's inside pages (links, loaded as they come into view), or
// every artist's one after the other, by date, without one picked.
// The photobook is laid out here from each photo's pages: on a phone (single, one page at a time)
// each photo on its own page; in spreads, which start on a left page, a vertical on the page it
// comes to and a landscape across a spread, or, when it would start on a right page, a vertical
// from the next few of that artist comes first, failing that the landscape goes alone on that page.
// Without one picked, the collection's intro spread (photo left, text right) comes first; its two
// pages keep the artists starting on a left page; and in spreads a blank page of paper (blankPaper)
// follows each artist but the last, to set them apart (a phone's single pages go without).
function artistPages(collection: Collection, artist: string | null, single: boolean): PageSource[] {
  const artists = collection.artists ?? [];
  const chosen = artists.find((item) => item.id === artist);
  const groups = (chosen ? [chosen] : artists).map((item) => item.photos).filter((photos) => photos.length);
  const { left, right } = collection.intro ?? {};
  const intro = !chosen && left && right ? [left, right] : [];
  if (single) return [...intro, ...groups.flat().map((photo) => (photo.wide ? photo.single ?? photo.right : photo.right))];
  const pages: PageSource[] = [...intro];
  groups.forEach((photos, i) => {
    if (i) pages.push(blankPaper(pages.length % 2 === 1));
    layOut(pages, [...photos]);
  });
  return pages;
}
// One artist's photos onto the spreads, after `pages`.
function layOut(pages: PageSource[], queue: NonNullable<Collection['artists']>[number]['photos']) {
  while (queue.length) {
    const right = pages.length % 2 === 1;
    const photo = queue[0];
    if (!photo.wide) pages.push(right ? photo.right : photo.left);
    else if (!right) pages.push(photo.left, photo.right);
    else {
      const pull = queue.slice(1, 5).findIndex((next) => !next.wide);
      if (pull >= 0) {
        pages.push(queue.splice(pull + 1, 1)[0].right);
        continue;
      }
      pages.push(photo.single ?? photo.right);
    }
    queue.shift();
  }
}
// A blank page as the generated pages' paper (#F6F4F0, scripts/build-photobook-pages.mjs) with their
// spine shading (0.14 · e^(−i/10) over 28 of 1024 px) on its spine edge: a right page's left edge, a
// left page's right. One canvas for each side, shared; marked blank, so it has no zoom button.
const blankPapers: HTMLCanvasElement[] = [];
function blankPaper(right: boolean) {
  const side = Number(right);
  if (blankPapers[side]) return blankPapers[side];
  const size = 512, scale = 1024 / size;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  canvas.dataset.blank = '';
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f6f4f0';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 28 / scale; i++) {
    ctx.fillStyle = `rgba(0, 0, 0, ${0.14 * Math.exp(-(i * scale) / 10)})`;
    ctx.fillRect(right ? i : size - 1 - i, 0, 1, size);
  }
  return (blankPapers[side] = canvas);
}
// The first pages of a pick, fetched and decoded ahead, so they are ready as the photobook opens on them.
function warmPages(pages: PageSource[]) {
  return Promise.all(pages.slice(0, 2).map((page) => {
    if (typeof page !== 'string') return null;
    const image = new Image();
    image.src = page;
    return image.decode().catch(() => null);
  }));
}

function App(props: { catalog: Catalog; link: GalleryLink; jump: () => GalleryLink | null; onPath: (path: string) => void }) {
  // about: the about page's poem (collection.json, edited in the CMS).
  const { collections, theme, about } = props.catalog;
  let stage!: HTMLDivElement;
  let scene: GalleryScene | undefined;
  // The scene is built a frame after the page, so the loading screen paints first (onMount).
  let sceneRaf = 0;
  let sceneTimer = 0;
  let removeDevSpeed: (() => void) | undefined;
  // A link can name the collection in front and its view; without one the row starts at the first.
  const indexOf = (collection: string | null) => Math.max(0, collections.findIndex((item) => item.id === collection));
  let linked = props.link;
  const startIndex = indexOf(linked.collection);
  // A link to /amo keeps its path while the letter it brought to the front stays there (it doesn't
  // open while locked).
  let letterLink = linked.mode === 'letter' ? startIndex : -1;
  const [active, setActive] = createSignal(startIndex);
  const [loading, setLoading] = createSignal({ loaded: 0, total: collections.length });
  const [ready, setReady] = createSignal(false);
  const [revealed, setRevealed] = createSignal(false);
  // The caption shows its own index, so its lines can slide out on the old collection before switching:
  // 'out' slides them up out of their masks, 'in' parks the new ones below, then back to 'idle'.
  const [shown, setShown] = createSignal(startIndex);
  const [captionPhase, setCaptionPhase] = createSignal<'idle' | 'out' | 'in'>('idle');
  const selected = () => collections[shown()];
  const reducedMotion = prefersReducedMotion();
  let captionTimer = 0;

  let backButton!: HTMLButtonElement;
  let backByKeyboard = false;
  // The info table's title, the named control that opens the front photobook (as Enter and a click do).
  let titleButton!: HTMLButtonElement;
  let navIndex!: HTMLDivElement;
  let indexButton!: HTMLButtonElement;
  let navListEl!: HTMLUListElement;
  let navScrollbar!: HTMLDivElement;
  let navScrollbarThumb!: HTMLDivElement;
  let prevArrow!: HTMLButtonElement;
  let nextArrow!: HTMLButtonElement;
  // The page about the project (/about), over the row: the gallery fades out and stays as it was.
  const [aboutOpen, setAboutOpen] = createSignal(false);
  const [frameFlying, setFrameFlying] = createSignal(false);
  const aboutVisible = () => aboutOpen() && !frameFlying();
  let aboutLink!: HTMLAnchorElement;
  let aboutHero!: HTMLDivElement;
  let aboutHeroImg!: HTMLImageElement;
  // The fluid canvas over the hero photo and poem lives only while the page shows (none with reduced motion).
  createEffect(() => {
    if (!aboutVisible() || reducedMotion) return;
    onCleanup(mountAboutHero(aboutHero, aboutHeroImg));
  });
  // The poem types itself out («métele al poema un efecto máquina de escribir») the first time it
  // comes into view each time the page shows: its characters, laid out from the start and only
  // transparent until typed (so nothing reflows, screen readers and the fluid canvas have the whole
  // text), one every TYPEWRITER.char ms and TYPEWRITER.lineEnd ms at a line's end, after
  // TYPEWRITER.start ms in view, a caret on the last; then the attribution. None with reduced motion.
  // Slowed at the owner's request («bájale la velocidad … que sea más lento»; it was 34 and 420 ms).
  const TYPEWRITER = { start: 400, char: 80, lineEnd: 900 };
  let aboutPoem!: HTMLQuoteElement;
  createEffect(() => {
    if (!aboutVisible() || reducedMotion) return;
    const chars = [...aboutPoem.querySelectorAll<HTMLElement>('.poem-char')];
    aboutPoem.classList.add('is-pending');
    let timer = 0, at = 0;
    const type = () => {
      chars[at - 1]?.classList.remove('is-caret');
      if (at === chars.length) {
        aboutPoem.classList.remove('is-pending', 'is-typing');
        return;
      }
      const char = chars[at++];
      char.classList.add('is-on', 'is-caret');
      timer = window.setTimeout(type, 'end' in char.dataset ? TYPEWRITER.lineEnd : TYPEWRITER.char);
    };
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      seen.disconnect();
      aboutPoem.classList.add('is-typing');
      timer = window.setTimeout(type, TYPEWRITER.start);
    }, { threshold: 0.6 });
    seen.observe(aboutPoem);
    onCleanup(() => {
      seen.disconnect();
      clearTimeout(timer);
      aboutPoem.classList.remove('is-pending', 'is-typing');
      for (const char of chars) char.classList.remove('is-on', 'is-caret');
    });
  });
  // The menu bar: Polaroids opens its page over the row, and the Índice unfolds the collections.
  const [polaroidsOpen, setPolaroidsOpen] = createSignal(false);
  // The photo shown on the Polaroids page (/polaroids/<id>), or none; an id that names no photo is none.
  const [polaroid, setPolaroidRaw] = createSignal<string | null>(null);
  const setPolaroid = (id: string | null) => setPolaroidRaw(polaroidPhotos.some((photo) => photo.id === id) ? id : null);
  createEffect(on(polaroidsOpen, (open) => { if (!open) setPolaroid(null); }, { defer: true }));
  const [indexOpen, setIndexOpen] = createSignal(false);
  // Open, a press outside the Índice (on phones, on the veil over the page) closes it.
  createEffect(on(indexOpen, (open) => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!navIndex.contains(event.target as Node)) setIndexOpen(false); };
    document.addEventListener('pointerdown', outside, true);
    let cleanupNavScrollbar: (() => void) | undefined;
    if (navListEl && navScrollbar && navScrollbarThumb) {
      cleanupNavScrollbar = attachCustomScrollbar(navListEl, navScrollbarThumb, navScrollbar);
    }
    onCleanup(() => {
      document.removeEventListener('pointerdown', outside, true);
      cleanupNavScrollbar?.();
    });
  }, { defer: true }));
  // A jump (see Gallery) is under way: the view is leaving, and the page's controls fade with it.
  const [leaving, setLeaving] = createSignal(false);
  // The view is changing (a jump, the intro, an item opening or closing, the photobook going out or
  // back): Close, Escape, Enter, Space, the wordmark and the caption do nothing until it has
  // finished, as clicks on the scene don't (see GalleryScene.viewBusy). Moving along the row works.
  const busy = () => pointer().busy || leaving();
  const [pointer, setPointer] = createSignal<PointerState>({ hovered: -1, active: 0, opened: -1, dragging: false, busy: false, reading: false, photobookOut: false, overPage: null, letter: false });
  // bajoelencuadre, the letter (kind letter): its poem, from its text file, laid over the unfolded
  // letter with its images; a click on one shows it large (enlarged, a modal <dialog>: focus on its
  // close button, Tab kept in it), Escape or a click puts it back. The image stays set while it fades.
  const [poem, setPoem] = createSignal('');
  const [enlarged, setEnlarged] = createSignal<string | null>(null);
  let enlargedFrom: HTMLElement | null = null;
  let lightbox!: HTMLDialogElement;
  function enlarge(src: string, from: HTMLElement) {
    enlargedFrom = from;
    setEnlarged(src);
    lightbox.showModal();
  }
  createEffect(on(() => pointer().letter, (shown) => {
    // Going with the letter: no focus back onto its image, which is leaving too.
    if (!shown) {
      enlargedFrom = null;
      return lightbox.close();
    }
    const url = selected().poem;
    setPoem('');
    // A missing file comes back as the page itself from a server with a single-page fallback.
    if (url) void fetch(url).then((response) => (response.ok && !response.headers.get('content-type')?.includes('html') ? response.text() : ''), () => '').then((text) => setPoem(text.trim()));
  }, { defer: true }));
  // The photobook is out in the middle of the screen (or coming out), where LeafThrough turns its
  // pages; the arrows turn them. Which pages show (first and last, of count), once it has landed.
  const photobookOpen = createMemo(() => pointer().reading);
  const [photobookPage, setPhotobookPage] = createSignal({ first: 0, last: 0, count: 0, loops: false });
  // Whether a page turns on from here: on phones the back cover turns too, back onto the cover.
  const pagesAhead = () => photobookPage().loops || photobookPage().last < photobookPage().count - 1;
  const pageArrows = () => photobookOpen() && photobookPage().count > 0;
  // bajoelencuadre, the artists list: the artist picked in a concert collection's photobook (null, all of
  // them), and its list, which opens upward from the Artista bar at the bottom centre (on phones,
  // a sheet from the bottom over the whole screen). Only once the photobook's pages show.
  const [artist, setArtist] = createSignal<string | null>(null);
  const [artistsOpen, setArtistsOpen] = createSignal(false);
  const artistsShown = () => pageArrows() && Boolean(selected().artists?.length);
  const artistName = () => selected().artists?.find((item) => item.id === artist())?.name ?? 'Todos';
  let artistsPick = 0;
  // Open, focus goes to the artist picked; closed, back to the bar if it was in the list.
  let artistsTab: HTMLButtonElement | undefined;
  let artistHover = false;
  function openArtists(fromHover = false) {
    artistHover = fromHover;
    setArtistsOpen(true);
    if (fromHover) return;
    requestAnimationFrame(() => artistsPanel?.querySelector<HTMLElement>('.artists-item.is-on')?.focus({ preventScroll: true }));
  }
  function closeArtists() {
    artistHover = false;
    const inside = artistsPanel?.contains(document.activeElement) ?? false;
    setArtistsOpen(false);
    if (inside) artistsTab?.focus({ preventScroll: true });
  }
  // The list closes with the pick: open, it covers the photobook's lower half.
  function pickArtist(id: string | null) {
    closeArtists();
    if (id === artist()) return;
    setArtist(id);
    const index = shown();
    const pages = artistPages(collections[index], id, scene?.singlePage ?? false);
    const pick = ++artistsPick;
    void warmPages(pages).then(() => {
      if (pick === artistsPick) scene?.setPhotobookInside(index, pages);
    });
  }
  // The pages shown, "2–3" for a spread, "1" for a cover or a phone's single page, for the live region.
  const pageRange = () => `${photobookPage().first + 1}${photobookPage().last > photobookPage().first ? `–${photobookPage().last + 1}` : ''}`;
  const browsing = () => pointer().opened < 0;
  // What a click does, for the bubble cursor.
  const bubbleLabel = () => {
    if (aboutOpen() || polaroidsOpen()) return '';
    const { hovered, active: front, opened, dragging, photobookOut, overPage } = pointer();
    // On the photobook's pages a click turns them, on (right of the spine) or back (left), while there
    // are pages that way. Only Close or Escape puts it away.
    if (photobookOut) {
      if (!photobookOpen()) return '';
      const { first } = photobookPage();
      if (overPage === 'next') return pagesAhead() ? 'Siguiente' : '';
      if (overPage === 'prev') return first > 0 ? 'Anterior' : '';
      return '';
    }
    // While a collection is opened, no label: its photobook comes out on its own.
    if (opened >= 0) return '';
    if (dragging) return 'Girar';
    if (hovered < 0) return '';
    if (hovered === front) return collections[front]?.soon ? 'Próximamente' : 'Abrir';
    return hovered < front ? 'Anterior' : 'Siguiente';
  };
  const cursor = createBubble({ label: bubbleLabel, revealed });

  // The page zoom: a viewfinder button under each page of the open spread (one, centred, under a
  // phone's single page) shows that page's image large over everything, until Escape or a press on
  // the veil around it plays it back. The covers are their own files; the inside pages, the scene's.
  type ZoomSide = 'left' | 'right' | 'center';
  type ZoomEntry = { side: ZoomSide; page: number; image: string | HTMLCanvasElement | null };
  const zoomNames: Record<ZoomSide, string> = { left: 'Ampliar página izquierda', right: 'Ampliar página derecha', center: 'Ampliar página' };
  const zoomImage = (page: number) => {
    if (!pageArrows() || page < 0) return null;
    if (page === 0) return selected().cover ?? null;
    if (page === photobookPage().count - 1) return selected().photobookBackCrop ? null : selected().photobookBack ?? null;
    return scene?.photobookPageImage(page) ?? null;
  };
  // In spreads the right-hand pages are the even ones (the cover, page 0, lies on the right).
  const zoomSides = createMemo((): ZoomEntry[] => {
    const { first, last, count, loops } = photobookPage();
    // The covers are not zoomed (the user's call): only the inside pages have a viewfinder.
    const inside = (page: number) => (page > 0 && page < count - 1 ? zoomImage(page) : null);
    if (loops) return [{ side: 'center', page: first, image: inside(first) }];
    return (['left', 'right'] as const).map((side) => {
      const page = [first, last].find((at) => at % 2 === (side === 'left' ? 1 : 0)) ?? -1;
      return { side, page, image: inside(page) };
    });
  });
  const [zoom, setZoom] = createSignal<{ side: ZoomSide; page: number; src: string } | null>(null);
  let zoomFrom: HTMLButtonElement | undefined;
  // A scan's page (a canvas) is shown through a blob: URL, revoked once the dialog goes.
  let zoomUrl = '';
  let zoomDialog!: HTMLDialogElement;
  let zoomPicture!: HTMLImageElement;
  let zoomClosing = false;
  // Whether the press began on the veil: a drag out of the image (pinch, pan) doesn't close it.
  let zoomPress = false;
  // The dialog's own zoom, 1× to 4×: a pinch, a double tap or click, the wheel (a trackpad's pinch
  // too), and a drag to pan while zoomed. The page's pinch zoom stays out of it (touch-action: none):
  // left on, it stayed after closing, over a photobook (touch-action: none too) that can't pinch it back.
  // x, y: the photo's centre from the veil's, in px.
  let zoomView = { scale: 1, x: 0, y: 0 };
  const zoomPointers = new Map<number, { x: number; y: number }>();
  let zoomStart = { x: 0, y: 0 };
  // A pinch or a drag: the release that ends it neither closes the dialog nor counts as a tap.
  let zoomMoved = false;
  let zoomTap = { time: 0, x: 0, y: 0 };
  function setZoomView(scale: number, x: number, y: number, animate = false) {
    const width = zoomPicture.offsetWidth, height = zoomPicture.offsetHeight;
    const freeX = Math.max(0, (width * scale - zoomDialog.clientWidth) / 2), freeY = Math.max(0, (height * scale - zoomDialog.clientHeight) / 2);
    zoomView = { scale, x: Math.min(freeX, Math.max(-freeX, x)), y: Math.min(freeY, Math.max(-freeY, y)) };
    // translate and scale (not transform), so the opening's transform composes with them; that scales
    // from the photo's side (transform-origin), so the translate makes up where its centre goes.
    const [originX, originY] = getComputedStyle(zoomPicture).transformOrigin.split(' ').map(parseFloat);
    zoomPicture.style.transition = animate && !reducedMotion ? 'scale .3s cubic-bezier(.16,1,.3,1), translate .3s cubic-bezier(.16,1,.3,1)' : '';
    zoomPicture.style.translate = `${zoomView.x + (width / 2 - originX) * (1 - scale)}px ${zoomView.y + (height / 2 - originY) * (1 - scale)}px`;
    zoomPicture.style.scale = `${scale}`;
  }
  // Zoom to scale keeping the photo's point under (x, y) (from the veil's centre) where it is.
  function zoomAt(scale: number, x: number, y: number, animate = false) {
    const to = Math.min(4, Math.max(1, scale)), ratio = to / zoomView.scale;
    setZoomView(to, x - (x - zoomView.x) * ratio, y - (y - zoomView.y) * ratio, animate);
  }
  const fromCentre = (event: { clientX: number; clientY: number }) => ({ x: event.clientX - zoomDialog.clientWidth / 2, y: event.clientY - zoomDialog.clientHeight / 2 });
  function zoomPointerDown(event: PointerEvent & { currentTarget: HTMLDialogElement }) {
    if (event.button !== 0) return;
    if (!zoomPointers.size) { zoomPress = event.target === event.currentTarget; zoomMoved = false; zoomStart = { x: event.clientX, y: event.clientY }; }
    event.currentTarget.setPointerCapture(event.pointerId);
    zoomPointers.set(event.pointerId, fromCentre(event));
    if (zoomPointers.size > 1) zoomMoved = true;
  }
  function zoomPointerMove(event: PointerEvent) {
    const last = zoomPointers.get(event.pointerId);
    if (!last) return;
    const point = fromCentre(event);
    if (Math.hypot(event.clientX - zoomStart.x, event.clientY - zoomStart.y) > 8) zoomMoved = true;
    const other = [...zoomPointers].find(([id]) => id !== event.pointerId)?.[1];
    zoomPointers.set(event.pointerId, point);
    if (other) {
      // The pinch: scale by the fingers' spread, about their midpoint, which also pans as it moves.
      const spread = Math.hypot(point.x - other.x, point.y - other.y) / (Math.hypot(last.x - other.x, last.y - other.y) || 1);
      const to = Math.min(4, Math.max(1, zoomView.scale * spread)), ratio = to / zoomView.scale;
      const was = { x: (last.x + other.x) / 2, y: (last.y + other.y) / 2 }, now = { x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 };
      setZoomView(to, now.x - (was.x - zoomView.x) * ratio, now.y - (was.y - zoomView.y) * ratio);
    } else if (zoomView.scale > 1) setZoomView(zoomView.scale, zoomView.x + point.x - last.x, zoomView.y + point.y - last.y);
  }
  function zoomPointerUp(event: PointerEvent) {
    if (!zoomPointers.delete(event.pointerId) || zoomPointers.size || zoomMoved || event.type === 'pointercancel') return;
    // A second tap (or click) within 300 ms near the first: zoom in 2.5× there, or back out to 1×.
    const tap = { time: event.timeStamp, x: event.clientX, y: event.clientY };
    if (tap.time - zoomTap.time < 300 && Math.hypot(tap.x - zoomTap.x, tap.y - zoomTap.y) < 30) {
      const at = fromCentre(event);
      if (zoomView.scale > 1) setZoomView(1, 0, 0, true); else zoomAt(2.5, at.x, at.y, true);
      tap.time = -Infinity;
    }
    zoomTap = tap;
  }
  function zoomWheel(event: WheelEvent) {
    // ctrl: a trackpad's pinch (or ctrl and the wheel), which would otherwise zoom the browser.
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    const at = fromCentre(event);
    zoomAt(zoomView.scale * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), at.x, at.y);
  }
  // Should the page's own zoom have got in anyway (a browser without touch-action), put it back to 1
  // as the dialog goes. Chrome resets the scale when initial-scale changes (a maximum-scale alone
  // doesn't clamp it); the meta is restored a frame later, so the page stays zoomable.
  function resetPageScale() {
    const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
    if (!meta || !(window.visualViewport && window.visualViewport.scale > 1)) return;
    const content = meta.content;
    meta.content = content.replace(/initial-scale=[\d.]+/, 'initial-scale=1.0001, maximum-scale=1.0001');
    requestAnimationFrame(() => { meta.content = content; });
  }
  createEffect(on(zoom, (shown) => {
    if (shown) return;
    resetPageScale();
    if (zoomUrl) URL.revokeObjectURL(zoomUrl);
    zoomUrl = '';
  }, { defer: true }));
  // In, or out again: the veil's fade and blur, and the page scaling from its side (not with reduced motion).
  function playZoom(out: boolean) {
    const order = (frames: Keyframe[]) => (out ? frames.reverse() : frames);
    const timing = { duration: out ? 320 : 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' as const };
    if (!reducedMotion) zoomPicture.animate(order([{ transform: 'scale(0.6)' }, { transform: 'none' }]), timing);
    return zoomDialog.animate(order([{ opacity: 0, backdropFilter: 'blur(0px)' }, { opacity: 1, backdropFilter: 'blur(5px)' }]), timing).finished;
  }
  function openZoom(entry: ZoomEntry, from: HTMLButtonElement) {
    if (!entry.image || zoom()) return;
    zoomFrom = from;
    zoomClosing = false;
    zoomView = { scale: 1, x: 0, y: 0 };
    zoomPointers.clear();
    zoomTap = { time: 0, x: 0, y: 0 };
    // Hidden only once it shows: a canvas page's blob may come back after the photobook closed.
    const show = (src: string) => {
      cursor.hide();
      setZoom({ side: entry.side, page: entry.page, src });
      zoomDialog.showModal();
      void playZoom(false);
    };
    if (typeof entry.image === 'string') return show(entry.image);
    entry.image.toBlob((blob) => {
      if (!blob || zoom() || !photobookOpen()) return;
      zoomUrl = URL.createObjectURL(blob);
      show(zoomUrl);
    });
  }
  // Escape (the dialog's cancel) and a press on the veil play it out before it closes.
  function closeZoom() {
    if (!zoom() || zoomClosing) return;
    zoomClosing = true;
    // Cancelled when the dialog goes with the photobook (the browser's Back): nothing left to do then.
    playZoom(true).then(() => zoomDialog.close(), () => {});
  }
  // Closed, after its exit or at once (a second Escape the browser won't let the page cancel).
  function zoomClosed() {
    setZoom(null);
    zoomFrom?.focus({ preventScroll: true });
  }

  // A24's change: the caption's lines slide up out of their masks (staggered 40 ms a line), the
  // new collection swaps in parked below, and its lines slide up into place. Moves through several
  // collections in a row keep it out until they settle. Reduced motion: an instant swap.
  createEffect(on(active, (index) => {
    clearTimeout(captionTimer);
    if (reducedMotion || !revealed()) {
      setShown(index);
      return;
    }
    setCaptionPhase('out');
    const lines = 1 + infoRows(selected(), photobookOpen(), artist()).length;
    captionTimer = window.setTimeout(() => {
      batch(() => {
        setShown(index);
        setCaptionPhase('in');
      });
      void titleButton.offsetWidth; // commit the parked position so the slide in transitions
      setCaptionPhase('idle');
    }, 180 + 40 * (lines - 1));
  }, { defer: true }));

  // The loading screen's dial, a Nikon F3's frame counter (design/loader/04-nikon-f3.html): the disc
  // turns after the real progress, eased in but between 1.2% and 6% a second per 100 ms, and stops
  // for 600 ms with a ratchet's click at 25, 50 and 75 (visual only: loading goes on underneath).
  // It holds 500 ms at 100, then the screen fades. Reduced motion: no turning, it steps to the 5
  // below the progress, no stops. Driven straight on the SVG from this loop, which ends at 100.
  const progress = () => (ready() ? 100 : loading().total ? (loading().loaded / loading().total) * 100 : 0);
  const [dialFull, setDialFull] = createSignal(false);
  let dial!: SVGGElement;
  let dialRaf = requestAnimationFrame(start => {
    let d = 0, gate = 0, holdAt = -1, fullAt = -1, last = start, drawn = NaN;
    const tick = (now: number) => {
      const dt = Math.min(64, now - last), real = progress();
      last = now;
      let shown: number;
      if (reducedMotion) shown = d = Math.floor(real / 5) * 5;
      else if (holdAt >= 0 && now - holdAt < DIAL_DWELL) {
        const h = now - holdAt;
        shown = d + 0.8 * Math.exp(-h / 75) * Math.sin(h / 22); // the detent: a hair past, sprung back
      } else {
        if (holdAt >= 0) { holdAt = -1; gate++; }
        const g = DIAL_GATES[gate] ?? 100, gap = Math.min(real, g) - d;
        if (gap > 0) d += Math.min(gap, dt * 0.06, Math.max(gap * dt / 170, dt * 0.012));
        if (gate < DIAL_GATES.length && d >= g - 1e-3) { d = g; holdAt = now; }
        shown = d;
      }
      if (shown !== drawn) dial.setAttribute('transform', `rotate(${(-shown * DIAL_DEG).toFixed(3)} 0 ${DIAL_CY})`);
      drawn = shown;
      if (d >= 100 && fullAt < 0) fullAt = now;
      if (fullAt >= 0 && (reducedMotion || now - fullAt >= 500)) { setDialFull(true); dialRaf = 0; return; }
      dialRaf = requestAnimationFrame(tick);
    };
    tick(start);
  });
  const loaded = () => ready() && dialFull();

  // Keeps the route on the collection in front and its view (see Gallery), except while a jump is still
  // on its way to the route it came from.
  createEffect(() => {
    // No open item to show: the route tells only the row from the photobook (or the letter).
    const mode: GalleryMode | null = photobookOpen() ? (collections[active()].kind === 'letter' ? 'letter' : 'photobook') : null;
    if (active() !== letterLink) letterLink = -1;
    const path = polaroidsOpen() ? (polaroid() ? `${polaroidsPath}/${polaroid()}` : polaroidsPath) : aboutOpen() ? aboutPath : mode ? collectionPath(collections[active()]) : letterLink >= 0 ? letterPath : collectionsPath;
    if (revealed() && !leaving()) props.onPath(path);
  });

  // A jump: the view leaves and the gallery starts again on the link's view with the intro, fading
  // in as on the first reveal, as if the page had opened there. The steps in between don't play.
  // The gallery fades out as the view leaves; the photobook drops out of view first, so
  // then it stays until it has gone.
  let stageFade: Animation | undefined;
  function fadeStage(to: 0 | 1, duration: number) {
    stageFade?.cancel();
    if (reducedMotion) return;
    const from = to ? 0 : Number(getComputedStyle(stage).opacity);
    stageFade = stage.animate([{ opacity: from }, { opacity: to }], { duration, easing: 'ease', fill: 'forwards' });
    if (to) stageFade.onfinish = () => stageFade?.cancel();
  }
  onCleanup(() => stageFade?.cancel());
  // /about is the row as it is, the collection in front, under the page about the project, which shows
  // as the jump starts (the gallery, hidden by then, starts again behind it).
  createEffect(on(props.jump, (link) => {
    if (!link) return;
    linked = link;
    if (link.mode === 'letter') letterLink = indexOf(link.collection);
    // Polaroids, over the row as it is: only the page comes and goes.
    if (link.polaroids) {
      batch(() => { setAboutOpen(false); setIndexOpen(false); setPolaroidsOpen(true); setPolaroid(link.polaroid); });
      return;
    }
    if (polaroidsOpen()) {
      setPolaroidsOpen(false);
      if (!link.about && !link.mode && (!link.collection || indexOf(link.collection) === active())) return;
    }
    const index = link.about || !link.collection ? active() : indexOf(link.collection);
    // Any view of a collection is its photobook.
    const open = !link.about && link.mode !== null;
    const read = open;
    if (!revealed() || !scene) {
      scene?.show(index, open, read);
      return;
    }
    // The view under the about page (the browser's Back from it): only it goes. The photobook comes
    // out of the open item or goes back as its own controls would do it.
    // Back from the photobook, or Forward to it, on the collection in front: as its own controls do.
    if (!leaving() && !busy() && !aboutOpen() && !link.about && index === active()) {
      if (!read && photobookOpen()) { scene.closePhotobook(); return; }
      if (read && !photobookOpen() && pointer().opened < 0) { scene.openBook(); return; }
    }
    if (!leaving() && index === active() && open === pointer().opened >= 0) {
      if (read && !photobookOpen()) scene.openPhotobook();
      else if (!read && photobookOpen()) scene.closePhotobook();
      setAboutOpen(link.about);
      return;
    }
    // One step from the view shown, with nothing over it (mostly the browser's Back or Forward):
    // it plays as the page's own controls would, the item opening or closing, the row moving to
    // another collection. Further away, or while the view is still changing, it jumps.
    if (!busy() && !pointer().photobookOut && !aboutOpen() && !read && !link.about) {
      const shownOpen = pointer().opened >= 0;
      if (index === active()) {
        if (shownOpen && !open) { scene.close(); return; }
      } else if (!shownOpen && !open) {
        scene.goTo(index, 'click');
        return;
      }
    }
    (document.activeElement as HTMLElement | null)?.blur();
    if (aboutOpen()) fadeStage(0, 0);
    else if (!pointer().photobookOut) fadeStage(0, 600);
    setLeaving(true);
    setAboutOpen(link.about);
    scene.show(index, open, read, () => {
      if (link.about) stageFade?.cancel();
      else fadeStage(1, 700);
      batch(() => {
        setActive(index);
        setLeaving(false);
      });
    });
  }, { defer: true }));

  // Focus moves only when the control holding it is about to go away, and only if it got focus by
  // keyboard (otherwise it is let go), to what takes its place. As the item opens: from About to
  // Close in the same corner. As it closes, the other way: from Close to About. How Close got focus is noted when it gets it (backByKeyboard): any key press, Escape
  // included, makes the focused element count as keyboard-focused from then on. A memo, so this
  // runs only when the item opens or closes, not on every pointer change, and a computation, so
  // focus is read before the controls go inert or disabled, which drops it.
  // Opened from the title (or Enter/Space on the page), focus goes to Close and comes back to the
  // title. The opener is named only for the scene.openBook() call (openFrom): the scene reports its
  // open state synchronously (updateCursor), so a declined open, or one on an item already open,
  // leaves nothing behind for a later open to take.
  const isOpen = createMemo(() => pointer().opened >= 0);
  let opening: { opener: HTMLElement; index: number } | null = null;
  let returnFocus: HTMLElement | null = null;
  // The control to move focus to once it can take it (see the effect below), and the element that
  // held focus when it was asked for.
  const [focusTo, setFocusTo] = createSignal<{ to: HTMLElement; from: Element | null } | null>(null);
  let focusTimer = 0;
  function handFocus(to: HTMLElement | null) {
    window.clearTimeout(focusTimer);
    setFocusTo(to ? { to, from: document.activeElement } : null);
    // Not taken within 2 s of the scene coming to rest, it lapses rather than move focus much later;
    // while the photobook or the item is still moving (closing takes longer than 2 s) it keeps waiting.
    if (to) armFocusLapse(to);
  }
  function armFocusLapse(to: HTMLElement) {
    focusTimer = window.setTimeout(() => {
      const p = pointer();
      if (!canFocus(to) && (busy() || p.photobookOut || p.reading)) armFocusLapse(to);
      else setFocusTo(null);
    }, 2000);
  }
  function openFrom(opener: HTMLElement | null) {
    if (!scene || busy() || collections[active()]?.soon) return;
    opening = opener ? { opener, index: active() } : null;
    scene.openBook();
    opening = null;
  }
  createComputed(on(isOpen, (open) => {
    const focused = document.activeElement;
    const byKeyboard = Boolean(focused?.matches(':focus-visible'));
    const pending = opening;
    opening = null;
    handFocus(null);
    if (open) {
      const named = pending?.index === pointer().opened ? pending.opener : null;
      if (named) returnFocus = named;
      else returnFocus = byKeyboard && focused === aboutLink ? aboutLink : null;
      if (returnFocus) handFocus(backButton);
      return;
    }
    const opener = returnFocus;
    returnFocus = null;
    if (focused !== backButton) return;
    // Without a named opener, the front collection's title (the hidden corner About can't take focus).
    if (backByKeyboard) handFocus(opener ?? titleButton);
    else backButton.blur();
  }, { defer: true }));
  // Whether a focus target can take focus now: Close once shown, the title once enabled again (the
  // row browsing, the collection not «soon»), About once shown. Nothing else is a target.
  function canFocus(to: HTMLElement) {
    switch (to) {
      case backButton: return isOpen();
      case titleButton: return browsing() && !selected().soon;
      case aboutLink: return aboutShown();
      default: return false;
    }
  }
  // Focus moves once its target is there to take it, after the page has updated. It waits rather
  // than falling back to another control, and is dropped if focus went elsewhere meanwhile (only
  // the page itself, or the control that asked, hands it on).
  createEffect(() => {
    const pending = focusTo();
    if (!pending) return;
    const now = document.activeElement;
    if (now && now !== document.body && now !== pending.from) { handFocus(null); return; }
    if (!canFocus(pending.to)) return;
    handFocus(null);
    pending.to.focus({ preventScroll: true });
  });

  // Put away, the photobook goes back to every artist for its next opening, and the artists list closes.
  // Open, the list closes at a press anywhere outside it, which does nothing else (it doesn't turn
  // a page or drag the photobook), as well as with its close button, the bar itself and Escape.
  let artistsPanel: HTMLElement | undefined;
  let artistsList!: HTMLUListElement;
  let artistsScrollbar!: HTMLDivElement;
  let artistsScrollbarThumb!: HTMLDivElement;
  createEffect(() => {
    if (!artistsOpen()) return;
    const outside = (event: PointerEvent) => {
      if (!artistsPanel || artistsPanel.contains(event.target as Node) || artistsTab?.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      closeArtists();
    };
    // From the next task, so the press that opened it doesn't close it again.
    const timer = window.setTimeout(() => document.addEventListener('pointerdown', outside, true));
    // Attach custom scrollbar for artists list
    let cleanupArtistsScrollbar: (() => void) | undefined;
    if (artistsList && artistsScrollbar && artistsScrollbarThumb) {
      cleanupArtistsScrollbar = attachCustomScrollbar(artistsList, artistsScrollbarThumb, artistsScrollbar);
    }
    onCleanup(() => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', outside, true);
      cleanupArtistsScrollbar?.();
    });
  });
  createEffect(on(photobookOpen, (open) => {
    if (open) return;
    setZoom(null);
    setArtistsOpen(false);
    if (artist() === null) return;
    setArtist(null);
    artistsPick++;
    const index = shown();
    scene?.setPhotobookInside(index, artistPages(collections[index], null, scene.singlePage));
  }, { defer: true }));

  // The corner button (Close): from the photobook to the row, from the open item or the about page to
  // the row.
  function back() {
    if (busy()) return;
    if (polaroidsOpen()) setPolaroidsOpen(false);
    else if (aboutOpen()) closeAbout();
    else if (photobookOpen()) scene?.closePhotobook();
    else scene?.close();
  }

  // The about page opens from its link in the corner, where Close then takes over, and closes with
  // Close, Escape or the wordmark. Focus follows from one to the other if it got there by keyboard.
  const aboutShown = () => revealed() && pointer().opened < 0 && !aboutOpen() && !polaroidsOpen() && !photobookOpen() && !leaving();
  // Close, over an open item or letter and over the about and Polaroids pages.
  // Not on the about page (A24's has none): it closes with Escape, Back or the menu.
  // On the Polaroids page it is the page's only control, back home.
  const closeShown = () => (pointer().opened >= 0 || polaroidsOpen()) && !leaving();
  function openAbout() {
    if (busy()) return;
    const byKeyboard = aboutLink.matches(':focus-visible');
    setPolaroidsOpen(false);
    setIndexOpen(false);
    setAboutOpen(true);
    // No Close on the page: focus goes to the menu's Índice, which stays on screen (as from the frame).
    if (byKeyboard) requestAnimationFrame(() => indexButton.focus({ preventScroll: true }));
  }
  function closeAbout() {
    const byKeyboard = document.activeElement === backButton && backByKeyboard;
    setAboutOpen(false);
    if (byKeyboard) requestAnimationFrame(() => aboutLink.focus({ preventScroll: true }));
  }

  // Índice by keyboard: Arrow Down/Up from its button open the list on the current collection, and
  // in the list move between its items (round), Home and End to the first and last; Escape closes
  // it and returns focus to the button. Returns whether the key was taken. The list's links are
  // always rendered (closed, the panel is only visibility: hidden), so they are there to query
  // before it opens; they are focused a frame later, once it shows.
  function onIndexKey(event: KeyboardEvent) {
    const items = [...navIndex.querySelectorAll<HTMLAnchorElement>('.nav-dd a')];
    const at = items.indexOf(event.target as HTMLAnchorElement);
    const last = items.length - 1;
    if (event.key === 'Escape' && indexOpen()) {
      event.preventDefault();
      setIndexOpen(false);
      indexButton.focus({ preventScroll: true });
      return true;
    }
    const current = Math.max(0, active());
    const to = at < 0
      ? ({ ArrowDown: current, ArrowUp: current } as Record<string, number>)[event.key]
      : ({ ArrowDown: at === last ? 0 : at + 1, ArrowUp: at === 0 ? last : at - 1, Home: 0, End: last } as Record<string, number>)[event.key];
    if (to === undefined) return false;
    event.preventDefault();
    setIndexOpen(true);
    requestAnimationFrame(() => items[to]?.focus({ preventScroll: true }));
    return true;
  }

  // The artists list by keyboard: Arrow Up from the bar opens it (it opens upward); in the list the
  // arrows move between the names in reading order (round), Home and End to the first and last,
  // instead of turning the photobook's pages. Returns whether the key was taken.
  function onArtistsKey(event: KeyboardEvent) {
    if (event.altKey || event.metaKey || event.ctrlKey || !artistsPanel) return false;
    if (event.target === artistsTab) {
      if (event.key !== 'ArrowUp' || artistsOpen()) return false;
      event.preventDefault();
      openArtists();
      return true;
    }
    const items = [...artistsPanel.querySelectorAll<HTMLElement>('.artists-item')];
    const at = items.indexOf(event.target as HTMLElement);
    if (at < 0) return false;
    const last = items.length - 1;
    const next = at === last ? 0 : at + 1, prev = at === 0 ? last : at - 1;
    const to = ({ ArrowDown: next, ArrowRight: next, ArrowUp: prev, ArrowLeft: prev, Home: 0, End: last } as Record<string, number>)[event.key];
    if (to === undefined) return false;
    event.preventDefault();
    items[to].focus({ preventScroll: true });
    return true;
  }

  // The front photobook, opened from the keyboard (Enter or Space on the page): focus comes back to
  // the title, its named control.
  const openByKeyboard = () => openFrom(titleButton);

  // Custom scrollbar sync (A24 style): hide native, show custom thumb synced to scroll.
  function syncScrollbar(scrollEl: HTMLElement, thumbEl: HTMLElement, barEl: HTMLElement) {
    if (!scrollEl || !thumbEl || !barEl) return;
    const scrollHeight = scrollEl.scrollHeight;
    const clientHeight = scrollEl.clientHeight;
    if (scrollHeight <= clientHeight) {
      barEl.style.display = 'none';
      return;
    }
    barEl.style.display = 'block';
    const ratio = clientHeight / scrollHeight;
    const thumbHeight = Math.min(barEl.clientHeight, Math.max(16, barEl.clientHeight * ratio));
    thumbEl.style.height = `${thumbHeight}px`;
    const maxScroll = scrollHeight - clientHeight;
    const maxThumbTravel = barEl.clientHeight - thumbHeight;
    const thumbTop = (scrollEl.scrollTop / maxScroll) * maxThumbTravel;
    thumbEl.style.transform = `translateY(${thumbTop}px)`;
  }

  function attachCustomScrollbar(scrollEl: HTMLElement, thumbEl: HTMLElement, barEl: HTMLElement) {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const sync = () => syncScrollbar(scrollEl, thumbEl, barEl);
    scrollEl.addEventListener('scroll', sync, { ...options, passive: true });
    const observer = new ResizeObserver(sync);
    observer.observe(scrollEl);
    observer.observe(barEl);
    sync();
    let pointer: number | null = null;
    let offset = 0;
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      const travel = barEl.clientHeight - thumbEl.offsetHeight;
      if (travel > 0) scrollEl.scrollTop = (event.clientY - barEl.getBoundingClientRect().top - offset) / travel * (scrollEl.scrollHeight - scrollEl.clientHeight);
    };
    barEl.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointer !== null) return;
      event.preventDefault();
      pointer = event.pointerId;
      offset = event.target === thumbEl ? event.clientY - thumbEl.getBoundingClientRect().top : thumbEl.offsetHeight / 2;
      barEl.setPointerCapture(pointer);
      move(event);
    }, options);
    barEl.addEventListener('pointermove', move, options);
    const stop = (event: PointerEvent) => { if (pointer === event.pointerId) pointer = null; };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) barEl.addEventListener(type, stop, options);
    return () => {
      if (pointer !== null && barEl.hasPointerCapture(pointer)) barEl.releasePointerCapture(pointer);
      controller.abort();
      observer.disconnect();
    };
  }

  // The scene owns the motion and reports the item in front back through setActive.
  function onKeyDown(event: KeyboardEvent) {
    // The page zoom and the letter's image (modal dialogs) keep every key from what is behind them;
    // Escape is their own cancel, so it isn't prevented here.
    if (zoom() || lightbox.open) return;
    if (!event.altKey && !event.metaKey && !event.ctrlKey && navIndex.contains(event.target as Node) && onIndexKey(event)) return;
    if (photobookOpen() && onArtistsKey(event)) return;
    // The photobook: the arrow keys turn its pages, Home and End go to its covers, Escape closes it.
    if (photobookOpen()) {
      if (event.altKey || event.metaKey || event.ctrlKey || !scene) return;
      const turn = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (turn) { event.preventDefault(); scene.turnPage(turn); }
      if (event.key === 'Home') { event.preventDefault(); scene.turnTo(0); }
      if (event.key === 'End') { event.preventDefault(); scene.turnTo(photobookPage().count - 1); }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (artistsOpen()) closeArtists();
        else back();
      }
      return;
    }
    // On its way back nothing else works yet.
    if (pointer().photobookOut) return;
    if (indexOpen() && event.key === 'Escape') { event.preventDefault(); setIndexOpen(false); return; }
    // The Polaroids page takes its own arrows (polaroids.tsx); Escape closes a photo, then the page.
    if (polaroidsOpen()) {
      if (event.key === 'Escape') { event.preventDefault(); if (polaroid()) setPolaroid(null); else setPolaroidsOpen(false); }
      return;
    }
    if (aboutOpen()) {
      if (event.key === 'Escape') { event.preventDefault(); closeAbout(); }
      return;
    }
    if (event.altKey || event.metaKey || event.ctrlKey || !scene) return;
    // An open item keeps the row where it is; Space, Escape and Back close it.
    const browse = pointer().opened < 0;
    if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key) && !browse) { event.preventDefault(); return; }
    if (event.key === 'ArrowRight') { event.preventDefault(); scene.step(1); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); scene.step(-1); }
    if (event.key === 'Home') { event.preventDefault(); scene.goTo(0, 'key'); }
    if (event.key === 'End') { event.preventDefault(); scene.goTo(collections.length - 1, 'key'); }
    // Space toggles the front item and Enter opens it, unless a control has focus: then the key is
    // that control's (Enter on an arrow steps, on the title opens).
    const onControl = Boolean((event.target as Element | null)?.closest?.('button, a, input, textarea, select'));
    if ((event.key === ' ' || event.key === 'Enter') && !onControl) {
      event.preventDefault();
      openByKeyboard();
    }
    if (event.key === 'Escape') back();
  }

  // The loading screen fades out first; only then does the gallery fade in and play its intro.
  function reveal() {
    if (revealed()) return;
    batch(() => {
      setRevealed(true);
      if (linked.about) setAboutOpen(true);
      if (linked.polaroids) { setPolaroidsOpen(true); setPolaroid(linked.polaroid); }
    });
    scene?.reveal();
  }

  function onPreloaderFaded(event: TransitionEvent) {
    if (event.target === event.currentTarget && event.propertyName === 'opacity') reveal();
  }

  onMount(() => {
    // Built after the loading screen's first paint: a frame's callbacks run before that paint, so
    // the timer after one. Building the scene (the items, their photobooks, the procedural textures)
    // holds the main thread for a moment that would otherwise come before anything shows.
    sceneRaf = requestAnimationFrame(() => {
      sceneRaf = 0;
      sceneTimer = window.setTimeout(buildScene);
    });
    window.addEventListener('keydown', onKeyDown);
  });
  // The touch hint: once, from the reveal, until the first press on the row or 6 s.
  const [hint, setHint] = createSignal(false);
  createEffect(on(revealed, (shown) => {
    if (!shown || !touchOnly || hintSeen()) return;
    rememberHint();
    setHint(true);
    const dismiss = () => setHint(false);
    const timer = window.setTimeout(dismiss, 6000);
    stage.addEventListener('pointerdown', dismiss, { once: true });
    // Hidden with its timer, so a toggle of `revealed` within the 6 s can't leave it showing.
    onCleanup(() => {
      setHint(false);
      clearTimeout(timer);
      stage.removeEventListener('pointerdown', dismiss);
    });
  }, { defer: true }));
  function buildScene() {
    sceneTimer = 0;
    scene = new GalleryScene(stage, collections, (index) => setActive(index), {
      fogColor: theme.background,
      startIndex,
      openOnReveal: linked.mode !== null && collections[startIndex]?.id === linked.collection && !collections[startIndex].soon,
      // Any view of a collection is its photobook.
      readOnReveal: linked.mode !== null && !collections[startIndex]?.soon,
      photobookPages: (index, single) => (collections[index].artists?.length || collections[index].intro?.left ? Promise.resolve(artistPages(collections[index], untrack(artist), single)) : photobookPages(collections[index])),
      onPage: (first, last, count, loops) => setPhotobookPage({ first, last, count, loops }),
      onProgress: (loaded, total) => setLoading({ loaded, total }),
      onPointer: setPointer,
      // The picture frame at the end of the row opens the about page; from the keyboard (its title),
      // focus goes to the menu's Índice, which stays on screen.
      onAbout: () => {
        const byKeyboard = titleButton.matches(':focus-visible');
        if (busy() || aboutOpen()) return;
        setFrameFlying(!reducedMotion);
        openAbout();
        if (byKeyboard) requestAnimationFrame(() => indexButton.focus({ preventScroll: true }));
      },
      onReady: () => {
        setReady(true);
        // Without the fade there is no transitionend to wait for.
        if (reducedMotion) reveal();
      },
    });
    // The dev server hands the scene to scripted checks (the scripts in scripts/, see the README), and
    // shows a slow motion control for its animations.
    if (import.meta.env.DEV) {
      Object.assign(window, { scene });
      const shown = scene;
      import('./devSpeed').then(({ mountDevSpeed }) => {
        if (scene === shown) removeDevSpeed = mountDevSpeed(shown);
      });
    }
  }
  createEffect(on(aboutOpen, (open) => {
    if (!open) setFrameFlying(false);
    scene?.zoomAbout(open && frameFlying(), () => setFrameFlying(false));
  }, { defer: true }));
  onCleanup(() => {
    cancelAnimationFrame(sceneRaf);
    clearTimeout(sceneTimer);
    removeDevSpeed?.();
    clearTimeout(captionTimer);
    cancelAnimationFrame(dialRaf);
    window.removeEventListener('keydown', onKeyDown);
    scene?.destroy();
  });

  return (
    <main class="app-shell">
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <defs>{[1, 2, 3].flatMap(seed => [false, true].map(logo => (
          <filter id={`ink-wiggle-${logo ? "logo-" : ""}${seed}`}>
            <feTurbulence type="fractalNoise" baseFrequency="0.065" numOctaves="2" seed={seed} result="grain" />
            <feDisplacementMap in="SourceGraphic" in2="grain" scale={logo ? 1.8 : 3} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        )))}</defs>
      </svg>
      <div class="stage" classList={{ 'is-hidden': !revealed() || aboutVisible() || polaroidsOpen(), 'has-bubble': canBubble }} inert={aboutOpen() || polaroidsOpen() || undefined} ref={stage} role="region" aria-label="Galería interactiva de colecciones" {...cursor.surface} />
      {/* Under the Polaroids and about pages the gallery's controls take no input (inert: no clicks,
          hover, focus or keys); the masthead sits over the about page and would catch its top. */}
      <header class="masthead" classList={{ 'is-hidden': !revealed() }} inert={aboutOpen() || polaroidsOpen() || undefined}>
        {/* The front photobook's info in the top left corner, as A24's film table: its title, then
            ruled rows (the site's name is in the bar below). Each line slides up out of its mask
            on the old collection and up into it on the new one (--line staggers them), and is announced
            as it changes. */}
        <section class="collection-info" classList={{ 'is-switching': captionPhase() === 'out', 'is-entering': captionPhase() === 'in', 'is-leaving': leaving() || aboutOpen() || polaroidsOpen() }} aria-live="polite">
          <h2 class="collection-title">
            <button class="collection-title-button" classList={{ 'has-bubble': canBubble }} type="button" ref={titleButton}
              aria-label={selected().soon ? 'Colección próximamente' : `Abrir «${selected().title}»`} title={selected().soon ? 'Colección próximamente' : `Abrir «${selected().title}»`} disabled={Boolean(selected().soon) || !browsing()}
              onClick={() => openFrom(titleButton.matches(':focus-visible') ? titleButton : null)} {...cursor.button}><span class="info-mask"><span class="info-text" style={{ '--line': 0 }}>{shownTitle(selected()) || '\u00a0'}</span></span></button>
          </h2>
          <dl class="info-rows">
            <Index each={infoRows(selected(), photobookOpen(), artist())}>{(row, i) => (
              <div class="info-row" style={{ '--line': i + 1 }}><dt><span class="info-text" style={{ '--line': i + 1 }}>{row()[0]}</span></dt><dd><span class="info-text" style={{ '--line': i + 1 }}>{row()[1]}</span></dd></div>
            )}</Index>
          </dl>
        </section>
        {/* Touch screens only, once (remembered locally): how the row works. Not for screen readers,
            whose gestures differ. */}
        <p class="touch-hint" classList={{ 'is-shown': hint() && !photobookOpen() && !aboutOpen() && !polaroidsOpen() && !leaving() }} aria-hidden="true">Desliza · mantén para girar</p>
      </header>
      {/* The menu, a bar at the bottom centre (as A24's): Colecciones (the row of photobooks),
          Polaroids and Índice (with Diego as one more collection), which unfolds the collections
          upward. */}
      <nav class="site-nav" classList={{ 'is-hidden': !revealed() || photobookOpen() || leaving() || polaroidsOpen() }} inert={polaroidsOpen() || undefined} aria-label="Menú"
        onPointerLeave={event => { if (event.pointerType === 'mouse') setIndexOpen(false); }}>
        {/* The site's name inside the bar, as A24's logo: the home link, a plain link that reloads
            the page (target="_self" keeps the router from taking the click). */}
        <a class="nav-mark" href={siteBase} target="_self">
          <img class="nav-logo" src={sitePath('/logo.svg')} alt="" aria-hidden="true" />
          <span class="nav-mark-text">bajoelencuadre</span>
        </a>
        <a class="nav-link" classList={{ 'is-on': !aboutOpen() && !polaroidsOpen(), 'has-bubble': canBubble }} href={sitePath(collectionsPath)} title="Colecciones"
          onClick={(event) => {
            event.preventDefault();
            setIndexOpen(false);
            setPolaroidsOpen(false);
            if (aboutOpen()) closeAbout();
            else if (!busy() && pointer().opened < 0) scene?.goTo(0, 'click');
          }} {...cursor.button}><span class="hover-text" data-text="Colecciones"><span class="hover-text-layer">Colecciones</span></span></a>
        <a class="nav-link" classList={{ 'is-on': polaroidsOpen(), 'has-bubble': canBubble }} href={sitePath(polaroidsPath)} title="Polaroids"
          onClick={(event) => {
            event.preventDefault();
            if (busy()) return;
            setIndexOpen(false);
            setAboutOpen(false);
            setPolaroidsOpen(true);
          }} {...cursor.button}><span class="hover-text" data-text="Polaroids"><span class="hover-text-layer">Polaroids</span></span></a>
        <div class="nav-index" ref={navIndex} classList={{ 'is-open': indexOpen() }}
          onPointerEnter={event => { if (event.pointerType === 'mouse') setIndexOpen(true); }}>
          <button class="nav-link" ref={indexButton} classList={{ 'has-bubble': canBubble }} type="button" title="Índice" aria-expanded={indexOpen()} onClick={() => setIndexOpen(canBubble ? true : !indexOpen())} {...cursor.button}>
            <span class="hover-text" data-text="Índice"><span class="hover-text-layer">Índice</span></span>
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
          </button>
          <div class="nav-dd">
            <ul ref={navListEl}>
              <For each={collections}>{(collection, i) => (
                <li classList={{ 'is-current': i() === active() }}>
                  <a href={sitePath(collectionPath(collection))} title={shownTitle(collection)} aria-label={collection.soon ? 'Colección próximamente' : undefined} onClick={(event) => {
                    event.preventDefault();
                    setIndexOpen(false);
                    setPolaroidsOpen(false);
                    if (aboutOpen()) closeAbout();
                    if (!busy() && pointer().opened < 0) scene?.goTo(i(), 'click');
                  }}>
                    <span class="nav-dd-name">{shownTitle(collection)}</span>{!collection.soon && collection.year ? <span class="nav-dd-year">{collection.year}</span> : null}
                  </a>
                </li>
              )}</For>
            </ul>
            <div class="nav-scrollbar" ref={navScrollbar} data-nav-scrollbar=""><div class="nav-scrollbar-thumb" ref={navScrollbarThumb} /></div>
          </div>
        </div>
      </nav>
      {/* The right corner: Close, in the open item and the photobook, on the masthead's grid. The About
          link there stays hidden (style.css); the focus hand-off still names it. */}
      <a class="corner-button about-link" classList={{ 'is-shown': aboutShown(), 'has-bubble': canBubble }} href={sitePath(aboutPath)} ref={aboutLink}
        tabIndex={aboutShown() ? 0 : -1} aria-hidden={!aboutShown()} title="Sobre mí" onClick={(event) => { event.preventDefault(); openAbout(); }} {...cursor.button}>Sobre mí</a>
      <button class="corner-button back-button" classList={{ 'is-shown': closeShown(), 'has-bubble': canBubble }} type="button" ref={backButton} aria-label={photobookOpen() ? 'Cerrar libro' : polaroidsOpen() ? 'Cerrar polaroids' : 'Cerrar'} onFocus={() => { backByKeyboard = backButton.matches(':focus-visible'); }} onClick={back}
        tabIndex={closeShown() ? 0 : -1} aria-hidden={!closeShown()} {...cursor.button}>
        <img class="back-icon" src={sitePath('/close.svg')} alt="" />
      </button>
      {cursor.view()}
      {/* The RB67 logo over a Nikon F3's frame counter: a black disc, centre (0, 182) below the
          window, with S and 0–100 round its rim (every 5 labelled, S/25/50/75/100 red, a teal dot per
          unit), turning under a wedge window read against the fixed index. Built once; the loop above
          turns it. The disc is hidden from screen readers, which get the progress bar's value. */}
      <div class="preloader" classList={{ 'is-done': loaded() }} aria-hidden={loaded()} onTransitionEnd={onPreloaderFaded}>
        <img class="preloader-mark" src={sitePath('/logo.svg')} alt="" />
        <div role="progressbar" aria-label="Cargando colecciones" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress())}>
          <svg class="preloader-dial" viewBox="-40 -9 80 68" aria-hidden="true">
            <defs>
              <clipPath id="preloader-window"><path d={DIAL_WEDGE} /></clipPath>
              <radialGradient id="preloader-disc" cx="0" cy={DIAL_CY} r={DIAL_CY} gradientUnits="userSpaceOnUse">
                <stop offset=".6" stop-color="#1b1b1b" /><stop offset=".93" stop-color="#0e0e0e" /><stop offset="1" stop-color="#050505" />
              </radialGradient>
              <linearGradient id="preloader-glass" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="#fff" stop-opacity=".13" /><stop offset=".35" stop-color="#fff" stop-opacity="0" />
              </linearGradient>
              <filter id="preloader-recess" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2" /></filter>
            </defs>
            <g clip-path="url(#preloader-window)">
              <circle cx="0" cy={DIAL_CY} r={DIAL_CY} fill="url(#preloader-disc)" />
              <g ref={dial}>
                {Array.from({ length: 106 }, (_, i) => {
                  const n = i - 5, a = n * DIAL_DEG;
                  if (n % 5) {
                    const t = a * Math.PI / 180;
                    return <circle cx={137 * Math.sin(t)} cy={DIAL_CY - 137 * Math.cos(t)} r="1.35" fill="#5cc4c2" />;
                  }
                  return <text transform={`rotate(${a} 0 ${DIAL_CY})`} x="0" y={DIAL_CY - 149} text-anchor="middle" fill={n < 0 || n % 25 === 0 && n > 0 ? '#ef4a33' : '#f4f4f2'}>{n < 0 ? 'S' : n}</text>;
                })}
              </g>
              <circle cx="0" cy={DIAL_CY} r="133" fill="none" stroke="#2a2a2a" stroke-width="1" />
              <path d={DIAL_WEDGE} fill="none" stroke="#000" stroke-opacity=".85" stroke-width="7" filter="url(#preloader-recess)" />
              <path d={DIAL_WEDGE} fill="url(#preloader-glass)" />
            </g>
            <path d={DIAL_WEDGE} fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
            <path d="M-4.2 -7.5H4.2L0 -1.6Z" fill="currentColor" />
          </svg>
        </div>
      </div>
      {/* The arrows, a pair under the front photobook (under its pages while it is out): they browse the
          row, and turn the photobook's pages while it is out. */}
      <footer class="bottom-bar" classList={{ 'is-reading': photobookOpen(), 'is-hidden': !revealed(), 'is-leaving': leaving() || aboutOpen() || polaroidsOpen() }} inert={aboutOpen() || polaroidsOpen() || undefined}>
        <button class="collection-arrow is-prev" ref={prevArrow} classList={{ 'is-shown': browsing() || pageArrows(), 'has-bubble': canBubble }} type="button"
          aria-label={photobookOpen() ? 'Páginas anteriores del fotolibro' : 'Colección anterior'} title={photobookOpen() ? 'Páginas anteriores del fotolibro' : 'Colección anterior'} disabled={photobookOpen() ? photobookPage().first <= 0 : active() === 0}
          inert={browsing() || pageArrows() ? undefined : true} onClick={() => (photobookOpen() ? scene?.turnPage(-1) : scene?.step(-1))} {...cursor.button}><img class="page-turn-icon" src={sitePath('/prev-arrow.svg')} alt="" /></button>
        <button class="collection-arrow is-next" ref={nextArrow} classList={{ 'is-shown': browsing() || pageArrows(), 'has-bubble': canBubble }} type="button"
          aria-label={photobookOpen() ? 'Páginas siguientes del fotolibro' : 'Colección siguiente'} title={photobookOpen() ? 'Páginas siguientes del fotolibro' : 'Colección siguiente'} disabled={photobookOpen() ? !pagesAhead() : active() === collections.length - 1}
          inert={browsing() || pageArrows() ? undefined : true} onClick={() => (photobookOpen() ? scene?.turnPage(1) : scene?.step(1))} {...cursor.button}><img class="page-turn-icon" src={sitePath('/next-arrow.svg')} alt="" /></button>
      </footer>
      {/* The page zoom's viewfinders, under each page shown (hidden where a side has none). */}
      <Index each={zoomSides()}>{(entry) => (
        <button class="page-zoom" classList={{ [`is-${entry().side}`]: true, 'is-shown': Boolean(entry().image), 'has-bubble': canBubble }} type="button"
          aria-label={zoomNames[entry().side]} title={zoomNames[entry().side]} inert={entry().image ? undefined : true}
          onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); openZoom(entry(), event.currentTarget); }} {...cursor.button}>
          <img class="page-zoom-icon" src={sitePath('/viewfinder-corners.svg')} alt="" />
        </button>
      )}</Index>
      {/* bajoelencuadre, the artists list of a concert collection's photobook: a white bar at the bottom
          centre, in the menu bar's place and under the arrows, «Artista · <name> ⌃», opens the list
          of its artists upward from it (and closes it again). Picking one turns the photobook back to its
          cover and opens it again on that artist's pages; Todos, on all of them. */}
      {/* Hover opens it; leaving doesn't close it (a pick, a press outside, the bar or Escape do). */}
      <div onPointerEnter={event => { if (event.pointerType === 'mouse' && !artistsOpen()) openArtists(true); }}>
      <button class="artists-tab" ref={artistsTab} classList={{ 'is-shown': artistsShown(), 'has-bubble': canBubble }} type="button"
        aria-label={`Elegir artista (${artistName()})`} title={`Elegir artista (${artistName()})`} aria-expanded={artistsOpen()} aria-controls="artists"
        inert={artistsShown() ? undefined : true} onClick={() => (artistsOpen() && !artistHover ? closeArtists() : openArtists())} {...cursor.button}>
        <span class="artists-tab-label">Artista</span>
        <span class="artists-tab-now">{artistName()}</span>
        <svg class="artists-tab-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 8l4-4 4 4" /></svg>
      </button>
      {/* On phones the list is a setlist taped to the stage floor, over the whole screen: the sheet
          comes up from the bottom, and a press on the floor around it closes it. */}
      <aside id="artists" ref={artistsPanel} class="artists" classList={{ 'is-shown': artistsShown() && artistsOpen() }} aria-label="Artistas"
        inert={artistsShown() && artistsOpen() ? undefined : true} onClick={(event) => { if (event.target === event.currentTarget) closeArtists(); }}>
        <div class="artists-sheet">
        <div class="artists-head">
          <span class="artists-label"><span class="artists-wide">Artistas</span><span class="artists-narrow">Seleccionar artista</span></span>
          <button class="artists-close" classList={{ 'has-bubble': canBubble }} type="button" aria-label="Cerrar artistas" title="Cerrar artistas" onClick={closeArtists} {...cursor.button}>
            <span class="artists-wide" aria-hidden="true">×</span><span class="artists-narrow" aria-hidden="true">Cerrar ×</span>
          </button>
        </div>
        <ul class="artists-list" ref={artistsList}>
          <li class="artists-all">
            <button class="artists-item" classList={{ 'is-on': artist() === null, 'has-bubble': canBubble }} type="button" aria-pressed={artist() === null}
              onClick={() => pickArtist(null)} {...cursor.button}>Todos</button>
          </li>
          <For each={[...(selected().artists ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es'))}>
            {(item) => (
              <li>
                <button class="artists-item" classList={{ 'is-on': artist() === item.id, 'has-bubble': canBubble }} type="button" aria-pressed={artist() === item.id}
                  onClick={() => pickArtist(item.id)} {...cursor.button}>{item.name}</button>
              </li>
            )}
          </For>
        </ul>
        <div class="artists-scrollbar" ref={artistsScrollbar} data-nav-scrollbar=""><div class="artists-scrollbar-thumb" ref={artistsScrollbarThumb} /></div>
        </div>
      </aside>
      </div>
      {/* bajoelencuadre, the letter: once it has unfolded, its poem and images laid over it, where
          the scene publishes its place (--letter-*; on phones a sheet over most of the screen). */}
      <section class="letter" classList={{ 'is-shown': pointer().letter && !leaving() }} aria-label={shownTitle(selected()) || 'Carta'}
        inert={pointer().letter && !leaving() ? undefined : true} {...cursor.surface}>
        <div class="letter-sheet">
          {/* The images either side of the poem, alternating left and right in their order. */}
          <Index each={[0, 1]}>{(side) => (
            <div class="letter-side" style={{ order: side() * 2 }}>
              <For each={(selected().letterImages ?? []).map((src, i) => [src, i] as const).filter(([, i]) => i % 2 === side())}>{([src, i]) => (
                <button class="letter-image" type="button" aria-label={`Ampliar imagen ${i + 1}`} title="Ampliar" onClick={(event) => enlarge(src, event.currentTarget)}>
                  <img src={src} alt="" loading="lazy" />
                </button>
              )}</For>
            </div>
          )}</Index>
          <div class="letter-poem">
            <For each={(poem() || 'Texto pendiente').split(/\n\s*\n/)}>{(stanza) => <p>{stanza}</p>}</For>
          </div>
        </div>
      </section>
      <dialog class="letter-lightbox" ref={lightbox} aria-label="Imagen ampliada" onClick={() => lightbox.close()}
        onClose={() => enlargedFrom?.focus({ preventScroll: true })}>
        <img src={enlarged() ?? undefined} alt="" />
        <button class="letter-lightbox-close" type="button" aria-label="Cerrar imagen" title="Cerrar imagen">
          <svg class="close-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2l12 12M14 2 2 14" /></svg>
        </button>
      </dialog>
      <Show when={zoom()}>{(shownZoom) => (
        <dialog class={`page-zoom-dialog is-${shownZoom().side}`} ref={zoomDialog} aria-label={`Página ${shownZoom().page + 1} del fotolibro, ampliada`} tabIndex={-1}
          onCancel={(event) => { event.preventDefault(); closeZoom(); }} onClose={zoomClosed}
          onPointerDown={zoomPointerDown} onPointerMove={zoomPointerMove} onPointerUp={zoomPointerUp} onPointerCancel={zoomPointerUp} onWheel={zoomWheel}
          onClick={(event) => { if (zoomPress && !zoomMoved && event.target === event.currentTarget) closeZoom(); }}>
          <img ref={zoomPicture} src={shownZoom().src} alt="" draggable={false} onLoad={(event) => event.currentTarget.style.setProperty('--ratio', `${event.currentTarget.naturalWidth / event.currentTarget.naturalHeight}`)} />
        </dialog>
      )}</Show>
      {/* The about page, editorial as A24's film pages: the name, rising out of its mask as the
          page shows (style.css), then the hero photo with Facundo Cabral's poem, which the fluid canvas stirs (aboutHero.ts).
          Over the row, which fades out meanwhile and comes back as it was. */}
      <section class="about about-page" classList={{ 'is-shown': aboutVisible(), 'has-bubble': canBubble }} aria-label="Sobre mí"
        inert={aboutVisible() ? undefined : true} {...cursor.surface}>
        <div class="about-intro">
          <div class="about-head">
            <h1 class="about-name about-line" style={{ '--i': 0 }}><span>DIEGO BAJO</span></h1>
          </div>
        </div>
        <div class="about-hero" ref={aboutHero}>
          <picture>
            <source srcset={sitePath('/images/about-hero.avif')} type="image/avif" />
            <img ref={aboutHeroImg} src={sitePath('/images/about-hero.webp')} width="2560" height="1920" loading="lazy" decoding="async"
              alt="Diego Bajo, de pie en un prado de hierba alta bajo un cielo nublado, con gafas de sol y una cámara en la mano; montañas al fondo. Fotografía en blanco y negro." />
          </picture>
          <blockquote class="about-poem" lang="es" ref={aboutPoem}>
            <p><For each={about?.poem ?? []}>{(line, i) => <>{i() ? <br /> : null}<For each={[...line]}>{(char, j) => <span class="poem-char" data-end={j() === [...line].length - 1 ? '' : undefined}>{char}</span>}</For></>}</For></p>
            <footer>— <cite>{about?.poemAuthor}</cite></footer>
          </blockquote>
        </div>
      </section>
      {/* The Polaroids page, over the row as the about page is: no menu bar or masthead, the gallery
          inert under it, only the corner Close back home (polaroids.tsx). */}
      <Polaroids open={Boolean(props.catalog.polaroids?.open)} shown={polaroidsOpen} photo={polaroid} onPhoto={setPolaroid} reducedMotion={reducedMotion} />
      {/* LeafThrough has no DOM of its own in the scene, so the pages shown are announced here. */}
      <p class="sr-only" aria-live="polite">{pageArrows() ? `Páginas ${pageRange()} de ${photobookPage().count} del fotolibro` : ''}</p>
    </main>
  );
}

// The gallery's route: /, /collections/<collection> (its photobook) or /amo (the letter), and /about and
// /polaroids (the same route, so the gallery stays as it is under those pages). The gallery writes it
// as it changes. Browsing the row replaces the history entry, so it doesn't fill the browser's
// history; each view (the open item, then the photobook) adds one, and leaving a view
// in the page (Back, Escape, Close) goes back to the entry it came from. Every other change of the
// path (the wordmark, the browser's Back and Forward, a link pasted into the tab) is a jump, which
// App plays as one move rather than as the steps in between.
function Gallery(props: { catalog: Catalog }) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useParams<{ collection?: string }>();
  // The route as the app names it: on a site under a folder (GitHub Pages' /<repo>/) the location
  // carries that folder, and compared with it /polaroids closed as soon as it opened.
  const route = () => location.pathname.slice(siteBase.replace(/\/$/, '').length) || '/';
  const link = untrack(() => galleryLink(params, route(), props.catalog.collections));
  // The route the gallery shows. While `returning`, it is going back to it through the history, and
  // a change written meanwhile waits in `queued`.
  let known = untrack(route);
  let returning = false;
  let queued: string | null = null;
  // The tab's history index this page started at (the router stamps each entry's index on its
  // state as `_depth`). Entries beyond it were pushed by this page, so Close can step back over
  // them; on the start entry (a link straight into a view, or a reload there) it replaces instead.
  // Before, the reveal's two writes in one tick were merged by the router into a replace of the
  // start entry carrying a parent, and stepping back from it left the site.
  const entryDepth = () => (window.history.state?._depth as number | undefined) ?? window.history.length - 1;
  const startDepth = entryDepth();
  // How deep a view is: 0 for the row, 1 for the about and Polaroids pages, 2 for a photobook or the letter.
  const depth = (path: string) => {
    if (path === aboutPath || path === polaroidsPath) return 1;
    return path === letterPath || path.startsWith(`${polaroidsPath}/`) || path.startsWith(`${collectionsPath}/`) ? 2 : 0;
  };
  const [jump, setJump] = createSignal<GalleryLink | null>(null, { equals: false });

  // The tab names the collection while the route is its photobook or letter; elsewhere it is the page's own
  // name. From the route, which the browser's Back changes before the scene follows, so the tab never
  // lags a view it has left.
  createEffect(() => {
    const collection = depth(route()) === 2 ? props.catalog.collections.find((item) => collectionPath(item) === route()) : undefined;
    document.title = collection && !collection.soon ? `bajoelencuadre · ${collection.title}` : 'bajoelencuadre';
  });

  function write(path: string) {
    if (returning) {
      queued = path;
      return;
    }
    if (path === known) return;
    const from = known;
    known = path;
    if (depth(path) < depth(from) && entryDepth() > startDepth && window.history.state?.parent === path) {
      returning = true;
      navigate(-1);
    } else if (depth(path) > depth(from)) {
      navigate(path, { scroll: false, state: { parent: from } });
    } else {
      navigate(path, { replace: true, scroll: false, state: { parent: window.history.state?.parent } });
    }
  }

  createEffect(on(route, (path) => {
    if (path !== known) {
      known = path;
      returning = false;
      queued = null;
      setJump(galleryLink(params, path, props.catalog.collections));
    } else if (returning) {
      returning = false;
      const next = queued;
      queued = null;
      if (next) write(next);
    }
  }, { defer: true }));

  return <App catalog={props.catalog} link={link} jump={jump} onPath={write} />;
}

// The page is the catalog's gallery, or why it couldn't load. An unknown collection, or any other
// hash, goes to the gallery's start.
function Root() {
  const [view, setView] = createSignal<{ catalog?: Catalog; error?: string } | null>(null);
  moveLegacyLinks();
  loadCatalog().then(
    (catalog) => {
      applyTheme(catalog.theme, 'bajoelencuadre');
      setView({ catalog });
    },
    (error: Error) => setView({ error: error.message }),
  );
  return (
    <Switch>
      <Match when={view()?.catalog} keyed>{(catalog) => (
        <Router base={siteBase.replace(/\/$/, '') || undefined}>
          <Route path={['/', aboutPath, `${polaroidsPath}/:photo?`, letterPath, `${collectionsPath}/:collection?`]} matchFilters={{ collection: catalog.collections.map((collection) => collection.id) }} component={() => <Gallery catalog={catalog} />} />
          <Route path="*" component={() => <Navigate href="/" />} />
        </Router>
      )}</Match>
      <Match when={view()?.error} keyed>{(error) => <p class="load-error">{error}</p>}</Match>
    </Switch>
  );
}

const dispose = render(() => <Root />, document.getElementById('root')!);
if (import.meta.hot) import.meta.hot.dispose(dispose);
