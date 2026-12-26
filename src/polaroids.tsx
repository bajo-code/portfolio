// The Polaroids page (/polaroids), after instant.ryanyee.me: a 3D spiral stream of Polaroids, each
// card placed by its own CSS transform computed here every frame (perspective in it, so the browser
// reports a matrix3d), moved by the wheel, a drag or the arrow keys with inertia and drifting on its
// own, and a photo's own route (/polaroids/<id>, App owns it). Always the stream (the user dropped the
// reference's grid, year and header; only the site's Close X, main.tsx, leads home). Blank frames
// fill the stream when there are few photos. The photos come from public/polaroids (vite.config.ts,
// polaroids), ordered by year then name.
import { For, Index, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import type { Accessor } from 'solid-js';
import polaroids from 'virtual:polaroids';
import type { Polaroid } from 'virtual:polaroids';
import './polaroids.css';

// The reference's paths, in screen heights from the middle (x right, y down, z toward the camera),
// as Catmull-Rom control points: the front arc then the far one, which its cards cross more widely
// (its length counts 1 / farScale). On phones held upright, a pair of its own.
const paths = {
  wide: { front: [[2.6, -.72, -1.9], [1.75, -.6, -1.7], [1.1, -.3, -1.5], [.45, -.3, -1.2], [.12, -.12, -.75], [.16, .16, -.3], [.5, .36, -.05], [1, .45, 0], [1.8, .55, .1]], far: [[-2.4, .2, 0], [-1.6, -.1, -.9], [-1.25, -.15, -1.4], [-1.2, -.4, -1.9], [-1.25, -.8, -2.2], [-1.05, -1.15, -2.4], [-.6, -1.35, -2.5], [-.05, -1.5, -2.5], [.3, -1.85, -2.5]], farScale: 1.4675 },
  upright: { front: [[3, -1.7, -2.3], [2, -1.25, -2.1], [1.1, -.85, -1.9], [.5, -.5, -1.7], [.12, -.3, -1.35], [-.14, -.1, -.9], [-.1, .14, -.45], [.06, .34, -.15], [.4, .46, 0], [1, .56, .1], [1.8, .62, .15], [2.6, .66, .2]], far: [[-1, -.2, -1], [-.55, -.32, -1.3], [-.36, -.6, -1.6], [-.2, -.95, -1.9], [-.1, -1.35, -2.1], [-.06, -2, -2.3]], farScale: 1.6 },
};
// The motion's tuning, the reference's: the drift (path per second, in its speed unit), the wheel's
// pull per pixel, the slowing under the pointer, the coast after a drag (s), and the intro (s).
const M = { drift: .012, pull: 22e-5, hover: .08, coast: .5, intro: 2.25, cards: 48, fewer: 30, perspective: 1.4, scale: .9 };
const smooth = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };

type Point = number[];
function spline(points: Point[], t: number) {
  const last = points.length - 1, at = Math.min(1, Math.max(0, t)) * last, i = Math.min(last - 1, Math.floor(at)), f = at - i;
  const [a, b, c, d] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(last, i + 2)]];
  return [0, 1, 2].map((k) => .5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f * f * f));
}
// The path sampled evenly along its length: 481 stops of x, y, z, turn and tilt. far is where the far arc
// starts (a share of the path), speed the reference's unit for a cycle.
function track(upright: boolean) {
  const { front, far, farScale } = upright ? paths.upright : paths.wide;
  const points: Point[] = [], length: number[] = [];
  let join = 0;
  for (const curve of [front, far]) {
    const start = points.length;
    if (curve === far) join = start;
    for (let n = 0; n <= 3840; n++) {
      points.push(spline(curve, n / 3840));
      const o = points.length - 1, step = o === start ? 0 : Math.hypot(...[0, 1, 2].map((k) => points[o][k] - points[o - 1][k]));
      length.push(o === 0 ? 0 : length[o - 1] + step / (curve === far ? farScale : 1));
    }
  }
  const end = points.length - 1, total = length[end], stops: number[] = [];
  for (let e = 0, i = 0; e <= 480; e++) {
    const at = e / 480 * total;
    while (i < end - 1 && (length[i + 1] < at || i + 1 === join)) i++;
    const f = (at - length[i]) / (length[i + 1] - length[i] || 1), [a, b] = [points[i], points[i + 1]];
    const d = [0, 1, 2].map((k) => b[k] - a[k]), size = Math.hypot(...d) || 1;
    stops.push(a[0] + d[0] * f, a[1] + d[1] * f, a[2] + d[2] * f, Math.atan2(d[0], d[2]), -Math.asin(d[1] / size));
  }
  return { stops, far: length[join] / total, speed: upright ? 1 : 6.6627 / total };
}

const label = (photo: Polaroid) => `${photo.name}, ${photo.year}`;
function Photo(props: { photo: Polaroid; sizes: string; class?: string }) {
  return (
    <picture>
      <source type="image/avif" srcset={props.photo.avif} sizes={props.sizes} />
      <img class={props.class} src={props.photo.src} srcset={props.photo.webp} sizes={props.sizes} alt="" decoding="async" draggable={false} />
    </picture>
  );
}

type PolaroidsProps = { open: boolean; shown: Accessor<boolean>; photo: Accessor<string | null>; onPhoto: (id: string | null) => void; reducedMotion: boolean };

// The stream stays closed until the owner has scanned the Polaroids and opens it (a manual switch, the
// owner's call: `polaroids.open` in collection.json, the CMS's «Abrir Polaroids»; `open`): until then the
// page says «Próximamente», with the corner X. On the dev server ?stream opens it anyway, so the scripted
// check still covers it.
const streamForced = import.meta.env.DEV && new URLSearchParams(window.location.search).has('stream');

export function Polaroids(props: PolaroidsProps) {
  return (
    <Show when={props.open || streamForced} fallback={
      <section class="polaroids-page polaroids-soon" classList={{ 'is-shown': props.shown() }} aria-label="Polaroids" inert={props.shown() ? undefined : true}>
        <div class="polaroids-soon-body">
          <h1 class="polaroids-soon-title">Polaroids</h1>
          <p>Próximamente.</p>
        </div>
      </section>
    }>
      <PolaroidsStream {...props} />
    </Show>
  );
}

function PolaroidsStream(props: PolaroidsProps) {
  const upright = window.matchMedia('(orientation: portrait) and (max-width: 700px)');
  const [isUpright, setUpright] = createSignal(upright.matches);
  const onUpright = () => setUpright(upright.matches);
  upright.addEventListener('change', onUpright);
  onCleanup(() => upright.removeEventListener('change', onUpright));
  const path = createMemo(() => track(isUpright()));
  // The reference keeps 48 cards a cycle on its path; this one keeps 30 fewer (the user's call), the
  // photos spread evenly among them and blank frames between; with more photos, the photos alone.
  const slots = createMemo(() => {
    const count = Math.max(polaroids.length, Math.ceil(M.cards / path().speed) - M.fewer);
    const at = new Map(polaroids.map((photo, i) => [Math.floor(i * count / polaroids.length), photo]));
    return Array.from({ length: count }, (_, i) => at.get(i) ?? null);
  });
  const current = () => polaroids.findIndex((photo) => photo.id === props.photo());
  const detail = () => polaroids[current()];

  // The stream's motion: where it is (a share of the cycle), the wheel's target speed and the speed
  // eased toward it, whether it coasts from a drag, the slowing under the pointer, and the intro.
  let stream!: HTMLDivElement;
  const items: HTMLElement[] = [];
  const state = { offset: 0, target: 0, speed: 0, coast: false, hold: 1, hovered: false, intro: 0, introFrom: 0 };
  let drag: { id: number; at: number; last: number; time: number; velocity: number; moved: number } | null = null;
  let raf = 0, last = 0, suppressClick = 0;
  const running = () => props.shown() && !detail();
  const fill = () => Math.min(1, M.cards / path().speed / slots().length);

  function frame(now: number) {
    const dt = Math.min(.05, last ? (now - last) / 1000 : 0);
    last = now;
    const { stops, far, speed } = path();
    const count = slots().length, k = fill(), H = window.innerHeight, W = window.innerWidth, eye = M.perspective * H;
    state.hold += ((drag && drag.moved > 6 ? 0 : state.hovered ? M.hover : 1) - state.hold) * (1 - Math.exp(-5 * dt));
    state.speed += (state.target - state.speed) * (1 - Math.exp(-4 * dt));
    state.target *= Math.exp(-dt * (state.coast ? 1 / M.coast : 1.5));
    if (state.coast) state.speed = state.target;
    if (Math.abs(state.target) < 2e-4 && Math.abs(state.speed) < 2e-4) { state.target = state.speed = 0; state.coast = false; }
    if (!props.reducedMotion) state.offset += (M.drift * state.hold * speed + state.speed) * dt * k;
    // The intro: the cards stream in from the path's start, (1 - t / 2.25)^2.5 of the way back.
    if (state.intro > 0) state.intro = Math.max(0, (1 - (now - state.introFrom) / 1000 / M.intro)) ** 2.5;
    const cardH = .32 * H, cardW = cardH * 88 / 107;
    slots().forEach((_, i) => {
      const item = items[i];
      if (!item) return;
      let share = ((state.offset + i / count) % 1 + 1) % 1;
      if (state.intro > 0) share = Math.max(0, share - state.intro * k);
      share = share < k ? share / k : 0;
      const o = 480 * share, s = Math.min(479, Math.floor(o)), f = o - s, a = 5 * s, b = a + 5;
      const at = (n: number) => stops[a + n] + (stops[b + n] - stops[a + n]) * f;
      const turn = stops[a + 3] + Math.atan2(Math.sin(stops[b + 3] - stops[a + 3]), Math.cos(stops[b + 3] - stops[a + 3])) * f;
      const [x, y, z] = [at(0) * H, at(1) * H, at(2) * H];
      const opacity = Math.min(smooth(share / .03), smooth((1 - share) / .03), far < 1 ? smooth(Math.abs(share - far) / .02) : 1);
      const scale = eye / (eye - z), sx = x * scale, sy = y * scale;
      const off = opacity < .002 || z > eye * .9 || Math.abs(sx) > W / 2 + cardW * scale || Math.abs(sy) > H / 2 + cardH * scale;
      item.style.transform = `perspective(${eye.toFixed(1)}px) translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,${z.toFixed(1)}px) rotateY(${turn.toFixed(4)}rad) rotateX(${at(4).toFixed(4)}rad) scale3d(${M.scale},${M.scale},${M.scale})`;
      item.style.opacity = opacity > .999 ? '' : opacity.toFixed(3);
      item.style.zIndex = String(Math.round(z) + 100000);
      item.style.visibility = off ? 'hidden' : '';
      // The far arc's cards are the stream going back: not to be picked, as the reference's.
      item.style.pointerEvents = share > far ? 'none' : '';
    });
    raf = running() ? requestAnimationFrame(frame) : 0;
  }
  createEffect(on(running, (go) => {
    if (go && !raf) { last = 0; raf = requestAnimationFrame(frame); }
  }));
  // Each time the page shows, the cards stream in (not with reduced motion).
  createEffect(on(props.shown, (shown) => {
    if (shown && !props.reducedMotion) { state.intro = 1; state.introFrom = performance.now(); }
  }));
  onCleanup(() => cancelAnimationFrame(raf));

  // Moves the stream by a share of the cycle: eased in with inertia, or at once with reduced motion.
  function push(share: number) {
    if (props.reducedMotion) { state.offset += share; if (!raf) raf = requestAnimationFrame(frame); return; }
    state.coast = false;
    const limit = .5 * path().speed;
    state.target = Math.min(limit, Math.max(-limit, state.target + share * 1.5 / fill()));
  }
  function onWheel(event: WheelEvent) {
    event.preventDefault();
    const delta = (Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX) * (event.deltaMode === 1 ? 16 : 1);
    push(delta * M.pull * path().speed * fill() / 1.5);
  }
  // A drag along either axis: up or left moves the stream on, as the wheel down does. It coasts on
  // when let go.
  const dragShare = (pixels: number) => -pixels / window.innerHeight * path().speed / 6.6627 * 1.5;
  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || drag) return;
    drag = { id: event.pointerId, at: event.clientX + event.clientY, last: event.clientX + event.clientY, time: performance.now(), velocity: 0, moved: 0 };
    state.target = state.speed = 0;
    state.coast = false;
  }
  function onPointerMove(event: PointerEvent) {
    if (event.pointerType === 'mouse') state.hovered = Boolean((event.target as Element).closest('.stream-item:not(.is-blank)'));
    if (!drag || event.pointerId !== drag.id) return;
    const at = event.clientX + event.clientY, now = performance.now(), share = dragShare(at - drag.last);
    drag.moved = Math.max(drag.moved, Math.abs(at - drag.at));
    if (drag.moved > 6 && !stream.hasPointerCapture(event.pointerId)) stream.setPointerCapture(event.pointerId);
    state.offset += share;
    drag.velocity = share / Math.max(.008, (now - drag.time) / 1000);
    drag.last = at;
    drag.time = now;
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function onPointerUp(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moved > 6) {
      suppressClick = performance.now() + 150;
      if (!props.reducedMotion && performance.now() - drag.time < 100) {
        const limit = .5 * path().speed;
        state.target = state.speed = Math.min(limit, Math.max(-limit, drag.velocity / fill()));
        state.coast = true;
      }
    }
    drag = null;
  }
  function onClick(event: MouseEvent) {
    const item = (event.target as Element).closest<HTMLElement>('.stream-item:not(.is-blank)');
    if (!item || performance.now() < suppressClick) return;
    props.onPhoto(item.dataset.id!);
  }

  // The keys: the arrows move the stream a card (or step between photos in a photo's view).
  function onKey(event: KeyboardEvent) {
    if (!props.shown() || event.altKey || event.metaKey || event.ctrlKey) return;
    const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[event.key];
    if (!step) return;
    if (detail()) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); stepPhoto(step); }
      return;
    }
    event.preventDefault();
    push(step / slots().length);
  }
  window.addEventListener('keydown', onKey);
  onCleanup(() => window.removeEventListener('keydown', onKey));

  function stepPhoto(step: number) {
    const next = polaroids[(current() + step + polaroids.length) % polaroids.length];
    if (next) props.onPhoto(next.id);
  }
  // No Volver button (a press around the photo, Escape or Back close it): focus goes to the dialog as a
  // photo opens, so its keys work, and back where it was when it closes.
  let opener: HTMLElement | null = null;
  let dialog: HTMLDivElement | undefined;
  createEffect(on(() => Boolean(detail()), (open) => {
    if (open) {
      opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      requestAnimationFrame(() => dialog?.focus({ preventScroll: true }));
    } else {
      opener?.focus({ preventScroll: true });
      opener = null;
    }
  }, { defer: true }));
  const side = (step: number) => (polaroids.length > 2 || (polaroids.length === 2 && step > 0) ? polaroids[(current() + step + polaroids.length) % polaroids.length] : undefined);

  return (
    <section class="polaroids-page" classList={{ 'is-shown': props.shown() }} aria-label="Polaroids" inert={props.shown() ? undefined : true}>
      <h1 class="sr-only">Polaroids</h1>
      <div class="polaroids-stream" ref={stream} role="region" aria-label="Polaroids en espiral; la rueda, arrastrar o las flechas las mueven"
        onWheel={onWheel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onPointerLeave={() => { state.hovered = false; }} onClick={onClick}>
        <div class="stream-world">
          <Index each={slots()}>{(slot, i) => (
            <Show when={slot()} keyed fallback={
              <span class="stream-item is-blank" ref={(el) => { items[i] = el; }} aria-hidden="true">
                <span class="stream-card polaroid"><span class="polaroid-window" /></span>
                <span class="stream-back" />
              </span>}>{(photo) => (
              <button class="stream-item" ref={(el) => { items[i] = el; }} type="button" data-id={photo.id} data-year={photo.year} aria-label={label(photo)} title={label(photo)}>
                <span class="stream-card polaroid"><span class="polaroid-window"><Photo photo={photo} sizes="(orientation: portrait) and (max-width: 700px) 200px, 26vh" /></span></span>
                <span class="stream-back" />
              </button>
            )}</Show>
          )}</Index>
        </div>
      </div>
      <Show when={detail()} keyed>{(photo) => (
        <div class="polaroids-detail is-shown" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label(photo)} onClick={(event) => { if (event.target === event.currentTarget) props.onPhoto(null); }}>
          <div class="detail-bar" aria-hidden="true" />
          <div class="detail-stage" onClick={(event) => { if (event.target === event.currentTarget) props.onPhoto(null); }}>
            <For each={[-1, 1]}>{(step) => (
              <Show when={side(step)} keyed>{(other) => (
                <button class="detail-side" classList={{ 'is-prev': step < 0, 'is-next': step > 0 }} type="button" tabIndex={-1} aria-hidden="true" onClick={() => stepPhoto(step)}>
                  <span class="polaroid"><span class="polaroid-window"><Photo photo={other} sizes="40vh" /></span></span>
                </button>
              )}</Show>
            )}</For>
            <figure class="detail-card">
              <span class="polaroid"><span class="polaroid-window"><Photo photo={photo} class="detail-photo" sizes="min(60vh, 75vw)" /></span></span>
              <figcaption class="detail-caption"><span class="detail-name">{photo.name}</span> <span class="detail-year">{photo.year}</span></figcaption>
            </figure>
          </div>
        </div>
      )}</Show>
    </section>
  );
}
