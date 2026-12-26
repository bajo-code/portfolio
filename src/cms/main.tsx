// The local CMS panel (admin/index.html, served at /admin/ by the dev server only; scripts/cms/plugin.ts
// is its API). Edits are kept here until Guardar, which uploads the new images, writes collection.json
// and regenerates the pages; Publicar commits public/collections and pushes it to main, then follows the
// deploy on GitHub Actions. ?vista=tabla opens the table view; ?encuadre=<collection>/<artist>/<file> opens
// that photo's framing, ?encuadre=<collection>/intro its intro photo's (scripts/check-cms.mjs screenshots them).
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, untrack } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { render } from 'solid-js/web';
import { planPaste, suggestCaption } from '../../scripts/cms/caption';
import { latest } from '../../scripts/cms/latest';
import { matchArtist, slug, type ArtistRef } from '../../scripts/cms/match';
import './cms.css';

type Photo = { file: string | null; caption: string; hidden: boolean; focus: number[] | null; crop: number[] | null; thumb: string | null };
type Artist = { id: string; name: string; photos: Photo[] };
// The intro spread: thumb its text page (intro-l), photo its photo page (intro-r), hasPhoto whether the original is here.
type Intro = { text: string; caption: string; file: string | null; thumb: string | null; photo: string | null; focus: number[] | null; crop: number[] | null; hasPhoto: boolean };
type Collection = { id: string; title: string; year: string; kind: string; soon: boolean; hasSource: boolean; cover: string | null; photobookBack: string | null; poem: string | null; intro: Intro | null; artists: Artist[] };
type About = { poem: string[]; poemAuthor: string };
type Polaroid = { id: string; year: number; name: string; file: string; hidden: boolean; thumb: string | null };
type State = {
  pagesUrl: string; maxUpload: number; pending: string[]; collections: Collection[];
  recovery: { journal: boolean; strays: string[] } | null; polaroids: { open: boolean; files: Polaroid[]; misnamed: string[] }; about: About | null; hero: string | null;
};
// The about page's fields as the panel edits them: the poem as one text, a verse a line.
type AboutEdit = Partial<Omit<About, 'poem'> & { poem: string }>;
const ABOUT_FIELDS: [keyof Omit<About, 'poem'>, string][] = [['poemAuthor', 'Autor del poema']];
const poemLines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
const isPhotobook = (c: Collection) => c.kind !== 'letter' && c.kind !== 'about-frame';
type Upload = { key: number; collection: string; artistId: string | null; newArtist: string | null; confirmNew: boolean; file: File; preview: string | null };
type Framing = { focus: number[] | null; crop: number[] | null };
type PhotoEdit = { hidden?: boolean; caption?: string; focus?: number[] | null; crop?: number[] | null };
type PhotoChange = { artist: string; file: string; hidden?: boolean; caption?: string; focus?: number[] | null; crop?: number[] | null };
type FramePreview = { width: number; height: number; boxes: { landscape: number[]; portrait: number[] }; pages: { l: string; r: string } };
type Commit = { sha: string; short: string; date: string; subject: string; files: number; pushed: boolean; revertible: boolean };
type PublishStatus = { files: { status: string; path: string; from?: string }[]; stagedOther: string[]; aheadOther: string[]; ahead: string[]; branch: string; pagesUrl: string };
type Failed = { collection: string; reason: string; uploads: { file: string; unreadable: boolean }[] };
type Health = { items: { kind: 'caption' | 'pages' | 'size' | 'metadata'; text: string; block?: boolean }[]; blocking: number };
type Deploy = { state: 'waiting' | 'queued' | 'in_progress' | 'success' | 'failure'; url: string | null; error?: string };
type Filter = 'all' | 'nocaption' | 'hidden';
type Row = { a: Artist; p: Photo };

const ACCEPT = /\.(jpe?g|png|tiff?|webp)$/i;
const PREVIEWABLE = /\.(jpe?g|png|webp)$/i;
const photoKey = (collection: string, artist: string, file: string) => `${collection}|${artist}|${file}`;
const normalIntro = (text: string) => text.replace(/\r\n?/g, '\n').trim();
const FILTERS: [Filter, string][] = [['nocaption', 'Sin pie'], ['hidden', 'Ocultas'], ['all', 'Todas']];
const HEALTH_KINDS: [Health['items'][number]['kind'], string][] = [
  ['pages', 'Páginas generadas que faltan (bloquean Publicar)'], ['caption', 'Fotos sin pie'], ['size', 'Archivos grandes'], ['metadata', 'GPS o datos personales en los originales (EXIF)'],
];
const DEPLOY_TEXT: Record<Deploy['state'], string> = {
  waiting: 'Esperando a que GitHub empiece el despliegue…', queued: 'Despliegue en cola…', in_progress: 'Desplegando…', success: 'La web ya está al día.', failure: 'El despliegue falló.',
};
const JSON_POST = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const moveIn = <T,>(list: T[], from: number, to: number) => { const next = list.slice(); next.splice(to, 0, ...next.splice(from, 1)); return next; };
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

// The part of the original the page shows, in its pixels, as the generator's composePage draws it: the crop
// (or the whole photo) in the 3:2 box if wider, else the 2:3 one; filling the box round the focus, or whole
// (a crop fitted inside the box, a whole photo by its long side, so it can pass the box's short sides).
function pageBox(width: number, height: number, frame: Framing, boxes: FramePreview['boxes']) {
  const [rx, ry, rw, rh] = frame.crop ?? [0, 0, width, height];
  const [bw, bh] = rw > rh ? boxes.landscape : boxes.portrait;
  const f = frame.focus;
  const scale = f ? Math.max(bw / rw, bh / rh) : frame.crop ? Math.min(bw / rw, bh / rh) : rw > rh ? bw / rw : bh / rh;
  const w = bw / scale, h = bh / scale;
  const x = rx + (f ? clamp(f[0] * rw - w / 2, 0, rw - w) : (rw - w) / 2);
  const y = ry + (f ? clamp(f[1] * rh - h / 2, 0, rh - h) : (rh - h) / 2);
  return { box: [x, y, w, h], region: [rx, ry, rw, rh], visible: f ? [x, y, w, h] : [rx, ry, rw, rh] };
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/__cms/${path}`, init);
  const body = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
  if (!response.ok) throw Object.assign(new Error(body.error ?? `HTTP ${response.status}`), { body });
  return body as T;
}

function App() {
  const [data, setData] = createSignal<State | null>(null);
  const [edits, setEdits] = createStore<{
    titles: Record<string, string>; years: Record<string, string>; intros: Record<string, string>; introCaptions: Record<string, string>; introFrames: Record<string, Partial<Framing>>; photos: Record<string, PhotoEdit>; uploads: Upload[]; artistOrder: Record<string, string[]>; photoOrder: Record<string, string[]>;
    soon: Record<string, boolean>; order: string[] | null; polaroidsOpen: boolean | null; polaroidsHidden: Record<string, boolean>; about: AboutEdit; letterPoem: string | null;
  }>({ titles: {}, years: {}, intros: {}, introCaptions: {}, introFrames: {}, photos: {}, uploads: [], artistOrder: {}, photoOrder: {}, soon: {}, order: null, polaroidsOpen: null, polaroidsHidden: {}, about: {}, letterPoem: null });
  const [announce, setAnnounce] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [log, setLog] = createSignal('');
  const [error, setError] = createSignal('');
  const [failed, setFailed] = createSignal<Failed | null>(null);
  const [notice, setNotice] = createSignal('');
  const [summary, setSummary] = createSignal('actualiza las colecciones');
  const [view, setView] = createSignal<'grid' | 'table'>(new URLSearchParams(location.search).get('vista') === 'tabla' ? 'table' : 'grid');
  const [filters, setFilters] = createStore<Record<string, Filter>>({});
  const [paste, setPaste] = createStore<Record<string, string | undefined>>({});
  let uploadKey = 0;

  const load = async () => setData(await api<State>('state'));
  onMount(() => load().then(() => {
    const [cid, aid, file] = (new URLSearchParams(location.search).get('encuadre') ?? '').split('/');
    const c = data()?.collections.find((item) => item.id === cid);
    const a = c?.artists.find((item) => item.id === aid);
    const p = a?.photos.find((item) => item.file === file);
    if (c && a && p) openFrame(c, a, p);
    else if (c?.intro && aid === 'intro' && file === undefined) openFrame(c);
  }, (e: Error) => setError(`No se pudo cargar: ${e.message}`)));

  // S16-S17: the row's order (photobooks; the letter and the frame stay last), the locks and the rest of the site.
  const soonOf = (c: Collection) => edits.soon[c.id] ?? c.soon;
  const savedOrder = () => (data()?.collections ?? []).filter(isPhotobook).map((c) => c.id);
  const rowOf = () => {
    const all = data()?.collections ?? [];
    const books = (edits.order ?? savedOrder()).map((cid) => all.find((c) => c.id === cid)!).filter(Boolean);
    return [...books, ...all.filter((c) => !isPhotobook(c))];
  };
  const moveCollection = (from: number, to: number) => {
    const list = edits.order ?? savedOrder();
    if (to < 0 || to >= list.length) return;
    setEdits('order', moveIn(list, from, to));
    setNotice(''); setAnnounce(`${titleOf(rowOf()[to])}: posición ${to + 1} de ${list.length} en la fila`);
  };
  const polaroidsOpenOf = () => edits.polaroidsOpen ?? data()?.polaroids.open ?? false;
  const polaroidHiddenOf = (p: Polaroid) => edits.polaroidsHidden[p.id] ?? p.hidden;
  const aboutOf = (field: keyof AboutEdit) => edits.about[field] ?? (field === 'poem' ? data()?.about?.poem.join('\n') : data()?.about?.[field]) ?? '';
  const letterPoemOf = (c: Collection) => edits.letterPoem ?? c.poem ?? '';
  // Everything besides the collections' own changes that Guardar sends.
  const siteChanges = createMemo(() => {
    const d = data();
    const body: { order?: string[]; polaroids?: { open?: boolean; hidden?: string[] }; about?: Partial<About>; letter?: { poem: string } } = {};
    if (!d) return body;
    if (edits.order && !same(edits.order, savedOrder())) body.order = [...edits.order];
    const polaroids: { open?: boolean; hidden?: string[] } = {};
    if (edits.polaroidsOpen !== null && edits.polaroidsOpen !== d.polaroids.open) polaroids.open = edits.polaroidsOpen;
    const hidden = d.polaroids.files.filter(polaroidHiddenOf).map((p) => p.id).sort();
    if (!same(hidden, d.polaroids.files.filter((p) => p.hidden).map((p) => p.id).sort())) polaroids.hidden = hidden;
    if (Object.keys(polaroids).length) body.polaroids = polaroids;
    if (d.about) {
      const about: Partial<About> = {};
      for (const [field] of ABOUT_FIELDS) if (edits.about[field] !== undefined && edits.about[field]!.trim() !== d.about[field]) about[field] = edits.about[field]!.trim();
      if (edits.about.poem !== undefined && !same(poemLines(edits.about.poem), d.about.poem)) about.poem = poemLines(edits.about.poem);
      if (Object.keys(about).length) body.about = about;
    }
    const letter = d.collections.find((c) => c.kind === 'letter');
    if (letter && edits.letterPoem !== null && normalIntro(edits.letterPoem) !== letter.poem) body.letter = { poem: edits.letterPoem };
    return body;
  });
  const siteCount = () => { const s = siteChanges(); return (s.order ? 1 : 0) + Object.keys(s.polaroids ?? {}).length + Object.keys(s.about ?? {}).length + (s.letter ? 1 : 0); };

  const titleOf = (c: Collection) => edits.titles[c.id] ?? c.title;
  const yearOf = (c: Collection) => edits.years[c.id] ?? c.year;
  const introOf = (c: Collection) => edits.intros[c.id] ?? c.intro?.text ?? '';
  const introCaptionOf = (c: Collection) => edits.introCaptions[c.id] ?? c.intro?.caption ?? '';
  const introFrameOf = (c: Collection): Framing => {
    const edit = edits.introFrames[c.id];
    return { focus: edit?.focus !== undefined ? edit.focus : c.intro?.focus ?? null, crop: edit?.crop !== undefined ? edit.crop : c.intro?.crop ?? null };
  };
  const editOf = (c: Collection, a: Artist, p: Photo): PhotoEdit | undefined => (p.file ? edits.photos[photoKey(c.id, a.id, p.file)] : undefined);
  const hiddenOf = (c: Collection, a: Artist, p: Photo) => editOf(c, a, p)?.hidden ?? p.hidden;
  const captionOf = (c: Collection, a: Artist, p: Photo) => editOf(c, a, p)?.caption ?? p.caption;
  const frameOf = (c: Collection, a: Artist, p: Photo): Framing => {
    const edit = editOf(c, a, p);
    return { focus: edit?.focus !== undefined ? edit.focus : p.focus, crop: edit?.crop !== undefined ? edit.crop : p.crop };
  };
  // The order shown: the saved one, or the one being edited (S15; Guardar renumbers the originals).
  const artistsOf = (c: Collection) => edits.artistOrder[c.id]?.map((aid) => c.artists.find((a) => a.id === aid)!).filter(Boolean) ?? c.artists;
  const photosOf = (c: Collection, a: Artist) => edits.photoOrder[`${c.id}|${a.id}`]?.map((file) => a.photos.find((p) => p.file === file)!).filter(Boolean) ?? a.photos;
  const canReorder = (c: Collection, a: Artist) => c.hasSource && a.photos.length > 1 && a.photos.every((p) => p.file);
  const movePhoto = (c: Collection, a: Artist, from: number, to: number) => {
    const list = photosOf(c, a).map((p) => p.file!);
    if (!canReorder(c, a) || from === to || to < 0 || to >= list.length) return;
    setEdits('photoOrder', `${c.id}|${a.id}`, moveIn(list, from, to));
    setNotice(''); setAnnounce(`${list[from]}: posición ${to + 1} de ${list.length}`);
  };
  const moveArtist = (c: Collection, from: number, to: number) => {
    const list = artistsOf(c).map((a) => a.id);
    if (from === to || to < 0 || to >= list.length) return;
    setEdits('artistOrder', c.id, moveIn(list, from, to));
    setNotice(''); setAnnounce(`${artistsOf(c)[to].name}: posición ${to + 1} de ${list.length}`);
  };
  // Alt+↑/↓ moves; the element that had the focus gets it back once the list is redrawn.
  const altMove = (event: KeyboardEvent, move: (step: number) => void) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const active = document.activeElement as HTMLElement | null;
    move(event.key === 'ArrowUp' ? -1 : 1);
    requestAnimationFrame(() => active?.focus());
  };
  let dragging: { c: string; a?: string; index: number } | null = null;
  const editPhoto = (c: Collection, a: Artist, p: Photo, change: PhotoEdit) => {
    if (!p.file) return;
    const key = photoKey(c.id, a.id, p.file);
    setEdits('photos', key, (before) => ({ ...before, ...change }));
    setNotice('');
  };
  const rowsOf = (c: Collection): Row[] => artistsOf(c).flatMap((a) => photosOf(c, a).map((p) => ({ a, p })));
  // Filtered on the saved values, so a row does not vanish while its caption is being typed.
  const filtered = (c: Collection) => {
    const filter = filters[c.id] ?? 'all';
    return rowsOf(c).filter(({ p }) => (filter === 'nocaption' ? !p.caption : filter === 'hidden' ? p.hidden : true));
  };
  const progress = (c: Collection) => {
    const visible = rowsOf(c).filter(({ a, p }) => !hiddenOf(c, a, p));
    return { done: visible.filter(({ a, p }) => captionOf(c, a, p).trim()).length, total: visible.length };
  };
  const isChanged = (c: Collection, a: Artist, p: Photo) => !!p.file && !!changes().find((x) => x.id === c.id)?.photos?.some((x) => x.artist === a.id && x.file === p.file);

  // The changes as the API takes them: only what differs from the saved data.
  const changes = createMemo(() => (data()?.collections ?? []).flatMap((c) => {
    const entry: { id: string; title?: string; year?: string; soon?: boolean; intro?: { text?: string; caption?: string } & Partial<Framing>; photos?: PhotoChange[]; artistOrder?: string[]; photoOrder?: { artist: string; files: string[] }[] } = { id: c.id };
    if (edits.titles[c.id] !== undefined && edits.titles[c.id].trim() !== c.title) entry.title = edits.titles[c.id];
    if (edits.years[c.id] !== undefined && edits.years[c.id].trim() !== c.year) entry.year = edits.years[c.id];
    if (edits.soon[c.id] !== undefined && edits.soon[c.id] !== c.soon) entry.soon = edits.soon[c.id];
    const intro: { text?: string; caption?: string } & Partial<Framing> = {}, introFrame = edits.introFrames[c.id];
    if (c.intro && edits.intros[c.id] !== undefined && normalIntro(edits.intros[c.id]) !== c.intro.text) intro.text = edits.intros[c.id];
    if (c.intro && edits.introCaptions[c.id] !== undefined && edits.introCaptions[c.id].trim() !== c.intro.caption) intro.caption = edits.introCaptions[c.id].trim();
    if (c.intro && introFrame?.focus !== undefined && !same(introFrame.focus, c.intro.focus)) intro.focus = introFrame.focus;
    if (c.intro && introFrame?.crop !== undefined && !same(introFrame.crop, c.intro.crop)) intro.crop = introFrame.crop;
    if (Object.keys(intro).length) entry.intro = intro;
    const photos = c.artists.flatMap((a) => a.photos.flatMap((p) => {
      const edit = p.file ? edits.photos[photoKey(c.id, a.id, p.file)] : undefined;
      if (!edit || !p.file) return [];
      const change: PhotoChange = { artist: a.id, file: p.file };
      if (edit.hidden !== undefined && edit.hidden !== p.hidden) change.hidden = edit.hidden;
      if (edit.caption !== undefined && edit.caption.trim() !== p.caption) change.caption = edit.caption.trim();
      if (edit.focus !== undefined && !same(edit.focus, p.focus)) change.focus = edit.focus;
      if (edit.crop !== undefined && !same(edit.crop, p.crop)) change.crop = edit.crop;
      return Object.keys(change).length > 2 ? [change] : [];
    }));
    if (photos.length) entry.photos = photos;
    const artistOrder = edits.artistOrder[c.id];
    if (artistOrder && !same(artistOrder, c.artists.map((a) => a.id))) entry.artistOrder = [...artistOrder];
    const photoOrder = c.artists.flatMap((a) => {
      const files = edits.photoOrder[`${c.id}|${a.id}`];
      return files && !same(files, a.photos.map((p) => p.file)) ? [{ artist: a.id, files: [...files] }] : [];
    });
    if (photoOrder.length) entry.photoOrder = photoOrder;
    return Object.keys(entry).length > 1 ? [entry] : [];
  }));
  // Uploads already saved but not regenerated yet (a batch that failed halfway) count too, so Guardar can finish them.
  const count = createMemo(() => changes().reduce((n, c) => n + (c.title !== undefined ? 1 : 0) + (c.year !== undefined ? 1 : 0) + (c.soon !== undefined ? 1 : 0) + (c.intro ? 1 : 0) + (c.photos?.length ?? 0) + (c.artistOrder ? 1 : 0) + (c.photoOrder?.length ?? 0), 0) + edits.uploads.length + (data()?.pending.length ?? 0) + siteCount());
  const invalid = createMemo(() => [
    ...(data()?.collections ?? []).filter((c) => !titleOf(c).trim()).map((c) => c.id),
    ...(data()?.about ? ABOUT_FIELDS.filter(([field]) => !aboutOf(field).trim()).map(([field]) => field) : []),
    ...(data()?.about && !poemLines(aboutOf('poem')).length ? ['poem'] : []),
  ]);

  // A one-line description of what is about to be saved, the publish commit's default summary.
  const describe = () => {
    const photos = changes().flatMap((c) => c.photos ?? []);
    const parts = [
      [photos.filter((p) => p.hidden === true).length, 'foto oculta', 'fotos ocultas'],
      [photos.filter((p) => p.hidden === false).length, 'foto visible', 'fotos visibles'],
      [photos.filter((p) => p.caption !== undefined).length + changes().filter((c) => c.intro?.caption !== undefined).length, 'pie de foto', 'pies de foto'],
      [photos.filter((p) => p.focus !== undefined || p.crop !== undefined).length + changes().filter((c) => c.intro && (c.intro.focus !== undefined || c.intro.crop !== undefined)).length, 'encuadre', 'encuadres'],
      [changes().reduce((n, c) => n + (c.artistOrder ? 1 : 0) + (c.photoOrder?.length ?? 0), 0), 'orden', 'órdenes'],
      [changes().filter((c) => c.title !== undefined || c.year !== undefined).length, 'título', 'títulos'],
      [changes().filter((c) => c.intro?.text !== undefined).length, 'texto de entrada', 'textos de entrada'],
      [changes().filter((c) => c.soon !== undefined).length, 'bloqueo', 'bloqueos'],
      [siteChanges().order ? 1 : 0, 'orden de la fila', 'órdenes de la fila'],
      [siteChanges().polaroids ? 1 : 0, 'cambio en Polaroids', 'cambios en Polaroids'],
      [siteChanges().about ? 1 : 0, 'cambio en sobre mí', 'cambios en sobre mí'],
      [siteChanges().letter ? 1 : 0, 'poema de la carta', 'poemas de la carta'],
      [edits.uploads.length, 'imagen nueva', 'imágenes nuevas'],
    ] as const;
    return parts.filter(([n]) => n).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(', ') || 'actualiza las colecciones';
  };

  const appendLog = (text: string) => setLog((before) => before + text);

  async function save() {
    if (busy() || !count() || invalid().length) return;
    setBusy(true); setLog(''); setError(''); setNotice(''); setFailed(null);
    const description = describe();
    try {
      for (const upload of edits.uploads.slice()) {
        const query = new URLSearchParams({ collection: upload.collection, filename: upload.file.name });
        if (upload.artistId) query.set('artist', upload.artistId);
        else { query.set('newArtist', upload.newArtist ?? ''); if (upload.confirmNew) query.set('confirmNew', '1'); }
        appendLog(`Subiendo ${upload.file.name}…\n`);
        const saved = await api<{ saved: string }>(`upload?${query}`, { method: 'POST', body: upload.file, headers: { 'Content-Type': upload.file.type || 'application/octet-stream' } })
          .catch((e: Error) => { throw new Error(`${upload.file.name}: ${e.message}`); });
        appendLog(`  → ${saved.saved}\n`);
        removeUpload(upload.key);
      }
      const response = await fetch('/__cms/save', JSON_POST({ collections: changes(), ...siteChanges() }));
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `HTTP ${response.status}`);
      let done: { ok: boolean; code?: number; text?: string; failed?: Failed } | null = null;
      let buffer = '';
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buffer += value;
        for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
          const line = JSON.parse(buffer.slice(0, i));
          buffer = buffer.slice(i + 1);
          if (line.type === 'log') appendLog(line.text); else done = line;
        }
      }
      // collection.json is written by now, whatever the generator did.
      setEdits('titles', reconcile({})); setEdits('years', reconcile({})); setEdits('intros', reconcile({})); setEdits('introCaptions', reconcile({})); setEdits('introFrames', reconcile({})); setEdits('photos', reconcile({}));
      setEdits('artistOrder', reconcile({})); setEdits('photoOrder', reconcile({}));
      setEdits('soon', reconcile({})); setEdits('polaroidsHidden', reconcile({})); setEdits('about', reconcile({}));
      setEdits('order', null); setEdits('polaroidsOpen', null); setEdits('letterPoem', null);
      setSummary(description);
      await load();
      if (done?.failed) {
        setFailed(done.failed);
        throw new Error(`collection.json se guardó, pero el generador falló en «${done.failed.collection}»: ${done.failed.reason}${done.failed.uploads.some((u) => u.unreadable) ? '\nHay subidas que no se pueden leer: descártalas abajo.' : ''}`);
      }
      if (!done?.ok) throw new Error(`collection.json se guardó, pero el generador de páginas falló (código ${done?.code ?? '?'}${done?.text ? `: ${done.text}` : ''}). Mira el registro.`);
      setNotice('Guardado. Páginas regeneradas.');
    } catch (e) {
      setError((e as Error).message);
      await load().catch(() => {}); // what did get saved (uploads pending regeneration, new artists)
    } finally {
      setBusy(false);
    }
  }

  // «Descartar subida»: the upload goes to source/.cms-rejected/; once no unreadable one is left, Guardar runs again.
  async function discard(collection: string, file: string) {
    if (busy()) return;
    setError('');
    try {
      const result = await api<{ moved: string }>('discard', JSON_POST({ collection, file }));
      appendLog(`Descartada: ${file} → ${result.moved}\n`);
      const rest = failed()?.uploads.filter((u) => u.file !== file) ?? [];
      setFailed((before) => before && { ...before, uploads: rest });
      await load();
      if (!rest.some((u) => u.unreadable)) await save();
    } catch (e) { setError((e as Error).message); }
  }

  function removeUpload(key: number) {
    const upload = edits.uploads.find((item) => item.key === key);
    if (upload?.preview) URL.revokeObjectURL(upload.preview);
    setEdits('uploads', (list) => list.filter((item) => item.key !== key));
  }
  const addUploads = (items: Omit<Upload, 'key'>[]) => { setEdits('uploads', (list) => [...list, ...items.map((item) => ({ ...item, key: ++uploadKey }))]); setNotice(''); };

  // Actions done at once (files and new entries), not kept for Guardar: the result in the notice, the panel reloaded.
  async function act(run: () => Promise<string>) {
    if (busy()) return false;
    setBusy(true); setError(''); setNotice('');
    try {
      setNotice(await run());
      await load();
      return true;
    } catch (e) {
      const body = (e as { body?: { log?: string } }).body;
      setError(`${(e as Error).message}${body?.log ? `\n\n${body.log}` : ''}`);
      await load().catch(() => {});
      return false;
    } finally { setBusy(false); }
  }
  const sendFile = <T,>(path: string, query: Record<string, string>, file: File) =>
    api<T>(`${path}?${new URLSearchParams({ ...query, filename: file.name })}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
  const recoverNames = () => act(async () => { const r = await api<{ restored: number; warning?: string }>('recover', JSON_POST({})); return r.warning ?? `Nombres recuperados (${r.restored}).`; });

  // S16 «Nueva colección», written at once (so its cover can be uploaded); locked as «Próximamente».
  let newDialog!: HTMLDialogElement;
  const nextId = () => {
    const numbers = (data()?.collections ?? []).map((c) => Number(/^collection-(\d+)$/.exec(c.id)?.[1] ?? 0));
    return `collection-${String(Math.max(1, ...numbers) + 1).padStart(2, '0')}`;
  };
  async function createCollection(event: SubmitEvent) {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    const body = { id: String(form.get('id')).trim(), title: String(form.get('title')), year: String(form.get('year')), position: Number(form.get('position')) };
    if (await act(async () => { await api('collection', JSON_POST(body)); return `Colección «${body.title.trim()}» creada (bloqueada como «Próximamente»). Sube su portada.`; })) newDialog.close();
  }

  // S14 «Encuadre»: one photo's framing (or, without a and p, the collection's intro photo's) in a dialog; Aplicar
  // keeps it as an edit until Guardar.
  let frameDialog!: HTMLDialogElement;
  const [framing, setFraming] = createSignal<{ c: Collection; a?: Artist; p?: Photo } | null>(null);
  function openFrame(c: Collection, a?: Artist, p?: Photo) { setFraming({ c, a, p }); frameDialog.showModal(); }
  // «Cambiar foto de entrada», done at once; the framing of the old photo goes with it, and Guardar redraws the page.
  const changeIntroPhoto = (c: Collection, file: File) => act(async () => {
    const result = await sendFile<{ saved: string; moved: string[] }>('intro-photo', { collection: c.id }, file);
    setEdits('introFrames', c.id, { focus: undefined, crop: undefined });
    return `Foto de entrada de «${titleOf(c)}» cambiada (${result.saved}${result.moved.length ? `; la anterior, en ${result.moved.join(', ')}` : ''}). Pulsa Guardar para redibujar su página.`;
  });

  // S20 «Historial»: the content's commits, and «Deshacer» (git revert as a new local commit).
  let historyDialog!: HTMLDialogElement;
  const [commits, setCommits] = createSignal<Commit[] | null>(null);
  const [historyError, setHistoryError] = createSignal('');
  const [historyNotice, setHistoryNotice] = createSignal('');
  const fetchHistory = async () => {
    setHistoryError('');
    try { setCommits((await api<{ commits: Commit[] }>('history')).commits); } catch (e) { setHistoryError((e as Error).message); }
  };
  const openHistory = () => { setCommits(null); setHistoryNotice(''); historyDialog.showModal(); void fetchHistory(); };
  async function undo(commit: Commit) {
    if (busy() || !confirm(`¿Deshacer ${commit.short} «${commit.subject}»?\nSe crea un commit nuevo que lo revierte, en local; Publicar lo sube.`)) return;
    setBusy(true); setHistoryError(''); setHistoryNotice('');
    try {
      const result = await api<{ commit: string; message: string }>('revert', JSON_POST({ sha: commit.sha }));
      setHistoryNotice(`Creado ${result.commit} «${result.message}», sin subir: pulsa Publicar para subirlo.`);
      await Promise.all([fetchHistory(), load()]);
    } catch (e) {
      const body = (e as { body?: { log?: string } }).body;
      setHistoryError(`${(e as Error).message}${body?.log ? `\n\n${body.log}` : ''}`);
    } finally { setBusy(false); }
  }

  // «Salud»
  let healthDialog!: HTMLDialogElement;
  const [health, setHealth] = createSignal<Health | null>(null);
  const [healthError, setHealthError] = createSignal('');
  const fetchHealth = async () => {
    setHealth(null); setHealthError('');
    try { setHealth(await api<Health>('health')); } catch (e) { setHealthError((e as Error).message); }
  };
  const openHealth = () => { healthDialog.showModal(); void fetchHealth(); };

  // Publicar, then the deploy on GitHub Actions.
  let dialog!: HTMLDialogElement;
  const [status, setStatus] = createSignal<PublishStatus | null>(null);
  const [publishError, setPublishError] = createSignal('');
  const [published, setPublished] = createSignal<{ commit: string; sha: string; message: string; log: string; pagesUrl: string } | null>(null);
  const [deploy, setDeploy] = createSignal<Deploy | null>(null);
  let deployTimer: ReturnType<typeof setTimeout> | undefined;
  function watchDeploy(sha: string) {
    clearTimeout(deployTimer);
    const started = Date.now();
    setDeploy({ state: 'waiting', url: null });
    const tick = async () => {
      try {
        const next = await api<Deploy>(`deploy?sha=${sha}`);
        setDeploy(next);
        if (next.state === 'success' || next.state === 'failure') return;
      } catch (e) { setDeploy((before) => ({ ...(before ?? { state: 'waiting', url: null }), error: (e as Error).message })); }
      // shortcut: polls every 10 s for 20 min (the API allows 60 unauthenticated requests an hour); gh has no such limit.
      if (Date.now() - started < 20 * 60_000) deployTimer = setTimeout(tick, 10_000);
    };
    void tick();
  }
  onCleanup(() => clearTimeout(deployTimer));
  async function openPublish() {
    setPublishError(''); setPublished(null); setStatus(null);
    dialog.showModal();
    void fetchHealth();
    try { setStatus(await api<PublishStatus>('publish')); } catch (e) { setPublishError((e as Error).message); }
  }
  async function publish(event: SubmitEvent) {
    event.preventDefault();
    const text = (new FormData(event.target as HTMLFormElement).get('summary') as string) ?? '';
    setBusy(true); setPublishError('');
    try {
      const result = await api<{ commit: string; sha: string; message: string; log: string; pagesUrl: string }>('publish', JSON_POST({ summary: text }));
      setPublished(result);
      watchDeploy(result.sha);
      setStatus(await api<PublishStatus>('publish').catch(() => null));
    } catch (e) {
      const body = (e as { body?: { log?: string } }).body;
      setPublishError(`${(e as Error).message}${body?.log ? `\n\n${body.log}` : ''}`);
    } finally { setBusy(false); }
  }
  const blocked = () => {
    const s = status();
    return !s || (!s.files.length && !s.ahead.length) || s.stagedOther.length > 0 || s.aheadOther.length > 0 || (health()?.blocking ?? 0) > 0;
  };

  const onKey = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void save(); }
  };
  const onLeave = (event: BeforeUnloadEvent) => { if (count() || busy()) event.preventDefault(); };
  window.addEventListener('keydown', onKey);
  window.addEventListener('beforeunload', onLeave);
  onCleanup(() => { window.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', onLeave); });

  // «Pegar pies»: the pasted lines on the filtered rows, previewed, applied as edits (saved on Guardar).
  const PastePanel = (props: { c: Collection }) => {
    const rows = () => filtered(props.c).filter((r) => r.p.file);
    const plan = createMemo(() => planPaste(paste[props.c.id] ?? '', rows().length));
    const n = () => plan().captions.filter(Boolean).length;
    const apply = () => {
      rows().forEach((r, i) => { const caption = plan().captions[i]; if (caption) editPhoto(props.c, r.a, r.p, { caption }); });
      setPaste(props.c.id, undefined);
    };
    return (
      <div class="paste">
        <label class="field">
          <span>Un pie por línea, en el orden de la tabla ({rows().length} filas con este filtro); una línea en blanco deja su fila como está</span>
          <textarea rows={6} value={paste[props.c.id] ?? ''} onInput={(e) => setPaste(props.c.id, e.currentTarget.value)} />
        </label>
        <Show when={n()}>
          <p class="muted">Vista previa ({n()} {n() === 1 ? 'pie' : 'pies'}):</p>
          <ul class="paste-preview">
            <For each={rows()}>{(r, i) => (
              <Show when={plan().captions[i()]}>{(caption) => (
                <li classList={{ 'is-invalid': plan().invalid.includes(i()) }}>
                  <code>{r.p.file}</code> → «{caption()}»<Show when={captionOf(props.c, r.a, r.p)}><span class="muted"> (antes «{captionOf(props.c, r.a, r.p)}»)</span></Show>
                </li>
              )}</Show>
            )}</For>
          </ul>
        </Show>
        <Show when={plan().extra}><p class="error">Sobran {plan().extra} {plan().extra === 1 ? 'línea' : 'líneas'}: no hay filas para ellas y no se usarán.</p></Show>
        <Show when={plan().invalid.length}><p class="error">Las líneas marcadas tienen más de 120 caracteres o tabuladores: corrígelas para aplicar.</p></Show>
        <div class="dialog-actions">
          <button type="button" class="primary" disabled={!n() || plan().invalid.length > 0} onClick={apply}>Aplicar {n()} {n() === 1 ? 'pie' : 'pies'}</button>
          <button type="button" onClick={() => setPaste(props.c.id, undefined)}>Cancelar</button>
        </div>
      </div>
    );
  };

  return (
    <>
      <header class="bar">
        <div class="brand"><span class="brand-name">bajoelencuadre</span> <span class="brand-sub">CMS local</span></div>
        <p class="status" role="status" classList={{ 'is-dirty': count() > 0 }}>
          {busy() ? 'Trabajando…' : count() ? `● ${count()} ${count() === 1 ? 'cambio sin guardar' : 'cambios sin guardar'}` : notice() || 'Todo guardado'}
        </p>
        <div class="segmented" role="group" aria-label="Vista">
          <button type="button" aria-pressed={view() === 'grid'} onClick={() => setView('grid')}>Cuadrícula</button>
          <button type="button" aria-pressed={view() === 'table'} onClick={() => setView('table')}>Tabla</button>
        </div>
        <div class="actions">
          <button type="button" onClick={openHistory} title="Publicaciones de contenido y deshacer">Historial</button>
          <button type="button" onClick={openHealth} title="Avisos antes de publicar">Salud</button>
          <button type="button" class="primary" onClick={save} disabled={busy() || !count() || invalid().length > 0} aria-keyshortcuts="Control+S" title="Guardar (Ctrl+S)">Guardar</button>
          <button type="button" onClick={openPublish} disabled={busy() || count() > 0} title={count() ? 'Guarda antes de publicar' : 'Subir el contenido a GitHub'}>Publicar</button>
        </div>
      </header>
      <div class="layout">
        <nav class="side" aria-label="Colecciones">
          <h2 class="side-title">Colecciones <span class="muted">(orden de la fila)</span></h2>
          <ul>
            <For each={rowOf()}>{(c, i) => (
              <li class="row-item">
                <a href={`#c-${c.id}`}>{titleOf(c) || '(sin título)'}{soonOf(c) ? ' 🔒' : ''}<span>{c.artists.reduce((n, a) => n + a.photos.length, 0) || ''}</span></a>
                <Show when={isPhotobook(c)} fallback={<span class="muted pinned" title="La carta y el marco van siempre al final">fija</span>}>
                  <span class="row-move">
                    <button type="button" class="icon" disabled={i() === 0} aria-label={`Subir «${titleOf(c)}» en la fila`} onClick={() => moveCollection(i(), i() - 1)}>↑</button>
                    <button type="button" class="icon" disabled={i() === savedOrder().length - 1} aria-label={`Bajar «${titleOf(c)}» en la fila`} onClick={() => moveCollection(i(), i() + 1)}>↓</button>
                  </span>
                </Show>
              </li>
            )}</For>
          </ul>
          <button type="button" disabled={busy() || !!siteChanges().order} title={siteChanges().order ? 'Guarda el orden antes de crear otra' : 'Crear una colección nueva'} onClick={() => newDialog.showModal()}>Nueva colección…</button>
          <p><a href="#sitio">Polaroids y sobre mí</a></p>
          <Show when={deploy()}>{(d) => <><h2 class="side-title">Despliegue</h2><DeployStatus deploy={d()} pagesUrl={data()?.pagesUrl ?? ''} /></>}</Show>
          <Show when={error()}><p class="error" role="alert">{error()}</p></Show>
          <Show when={failed()?.uploads.length}>
            <ul class="failed">
              <For each={failed()!.uploads}>{(u) => (
                <li>
                  <code>{u.file.split('/').slice(-2).join('/')}</code>{u.unreadable ? ' — no se puede leer' : ''}
                  <button type="button" class={u.unreadable ? 'primary' : 'quiet'} disabled={busy()} onClick={() => discard(failed()!.collection, u.file)}>Descartar subida</button>
                </li>
              )}</For>
            </ul>
            <p class="muted">Descartar la mueve a <code>source/.cms-rejected/</code> (no se borra) y vuelve a Guardar.</p>
          </Show>
          <Show when={log()}>
            <h2 class="side-title">Registro</h2>
            <pre class="log" aria-live="polite">{log()}</pre>
          </Show>
        </nav>
        <main class="main">
          <Show when={data()?.recovery}>{(r) => (
            <div class="recovery" role="alert">
              <p><strong>Una renumeración de fotos se interrumpió.</strong> Nada se guarda hasta recuperar los nombres de los originales.</p>
              <Show when={r().strays.length}><ul class="files"><For each={r().strays}>{(file) => <li><code>{file}</code></li>}</For></ul></Show>
              <button type="button" class="primary" disabled={busy()} onClick={recoverNames}>Recuperar nombres</button>
            </div>
          )}</Show>
          <Show when={data()} fallback={<p class="empty">{error() ? '' : 'Cargando…'}</p>}>
            <For each={data()!.collections}>{(c) => (
              <section class="collection" id={`c-${c.id}`} aria-labelledby={`h-${c.id}`}>
                <div class="collection-head">
                  <p class="kind" id={`h-${c.id}`}>{c.id}{c.kind !== 'photobook' ? ` · ${c.kind}` : ''}{c.soon ? ' · próximamente' : ''}</p>
                  <label class="field title-field">
                    <span>Título</span>
                    <input value={titleOf(c)} maxLength={120} required aria-invalid={!titleOf(c).trim()} onInput={(e) => { setEdits('titles', c.id, e.currentTarget.value); setNotice(''); }} />
                  </label>
                  <label class="field">
                    <span>Subtítulo (Año)</span>
                    <input value={yearOf(c)} maxLength={60} onInput={(e) => { setEdits('years', c.id, e.currentTarget.value); setNotice(''); }} />
                  </label>
                  <Show when={c.kind !== 'about-frame'}>
                    <label class="check" title="Bloqueada: en la web sale como «Próximamente», sin título, y no se abre">
                      <input type="checkbox" checked={soonOf(c)} onChange={(e) => { setEdits('soon', c.id, e.currentTarget.checked); setNotice(''); }} /> Próximamente (bloqueada)
                    </label>
                  </Show>
                  <Show when={!titleOf(c).trim()}><p class="error">El título no puede quedar vacío.</p></Show>
                  <Show when={progress(c).total}><p class="progress">{progress(c).done} de {progress(c).total} fotos visibles con pie</p></Show>
                </div>
                <Show when={isPhotobook(c)}>
                  <div class="covers">
                    <For each={[['cover', 'Portada'], ['photobookBack', 'Contraportada']] as const}>{([kind, label]) => (
                      <figure class="cover">
                        <Show when={c[kind]} fallback={<span class="muted">Sin {label.toLowerCase()}: la web dibuja una</span>}>{(src) => <img src={src()} alt={`${label} de ${titleOf(c)}`} width="140" height="140" />}</Show>
                        <figcaption>
                          <label class="file-pick">
                            <input type="file" accept=".jpg,.jpeg,.png" class="visually-hidden" disabled={busy()}
                              onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void act(async () => { await sendFile('cover', { collection: c.id, kind }, file); return `${label} de «${titleOf(c)}» cambiada (scripts/optimize-images.mjs).`; }); }} />
                            <span>{c[kind] ? 'Cambiar' : 'Subir'} {label.toLowerCase()}…</span>
                          </label>
                          <small class="muted">jpg o png; se convierte a AVIF y WebP</small>
                        </figcaption>
                      </figure>
                    )}</For>
                  </div>
                </Show>
                <Show when={c.kind === 'letter'}>
                  <label class="field">
                    <span>Poema de la carta (una línea en blanco entre estrofas; <code>{c.id}/poem.txt</code>)</span>
                    <textarea rows={10} maxLength={5000} value={letterPoemOf(c)} onInput={(e) => { setEdits('letterPoem', e.currentTarget.value); setNotice(''); }} />
                  </label>
                </Show>
                <Show when={c.intro}>{(intro) => (
                  <IntroEditor id={c.id} title={titleOf(c)} value={introOf(c)} saved={intro()} onInput={(text) => { setEdits('intros', c.id, text); setNotice(''); }}
                    caption={introCaptionOf(c)} onCaption={(caption) => { setEdits('introCaptions', c.id, caption); setNotice(''); }} frame={introFrameOf(c)}
                    busy={busy()} framed={!!(introFrameOf(c).focus || introFrameOf(c).crop)} onPhoto={(file) => void changeIntroPhoto(c, file)} onFrame={() => openFrame(c)} />
                )}</Show>
                <Show when={view() === 'table'} fallback={
                  <For each={artistsOf(c)}>{(a, ai) => (
                    <div class="artist"
                      onDragOver={(e) => { if (dragging && dragging.c === c.id && !dragging.a) e.preventDefault(); }}
                      onDrop={(e) => { if (dragging && dragging.c === c.id && !dragging.a) { e.preventDefault(); moveArtist(c, dragging.index, ai()); dragging = null; } }}>
                      <h3 class="artist-head" tabIndex={artistsOf(c).length > 1 ? 0 : undefined} draggable={artistsOf(c).length > 1}
                        title={artistsOf(c).length > 1 ? 'Arrastra o pulsa Alt+↑/↓ para cambiar el orden de los artistas' : undefined}
                        onDragStart={(e) => { dragging = { c: c.id, index: ai() }; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', a.id); }}
                        onDragEnd={() => { dragging = null; }}
                        onKeyDown={(e) => altMove(e, (step) => moveArtist(c, ai(), ai() + step))}>
                        <Show when={artistsOf(c).length > 1}><span class="handle" aria-hidden="true">⠿</span></Show>{a.name} <span class="muted">{a.id} · {a.photos.length} {a.photos.length === 1 ? 'foto' : 'fotos'}{canReorder(c, a) ? ' · arrastra las fotos o Alt+↑/↓ para ordenarlas' : ''}</span>
                      </h3>
                      <ul class="grid">
                        <For each={photosOf(c, a)}>{(p, pi) => (
                          <li class="card" classList={{ 'is-hidden': hiddenOf(c, a, p), 'is-changed': isChanged(c, a, p) }}
                            onDragOver={(e) => { if (dragging && dragging.c === c.id && dragging.a === a.id) { e.preventDefault(); e.stopPropagation(); } }}
                            onDrop={(e) => { if (dragging && dragging.c === c.id && dragging.a === a.id) { e.preventDefault(); e.stopPropagation(); movePhoto(c, a, dragging.index, pi()); dragging = null; } }}
                            onKeyDown={(e) => { if (canReorder(c, a)) altMove(e, (step) => movePhoto(c, a, pi(), pi() + step)); }}>
                            <div class="thumb" draggable={canReorder(c, a)} classList={{ 'is-draggable': canReorder(c, a) }}
                              onDragStart={(e) => { e.stopPropagation(); dragging = { c: c.id, a: a.id, index: pi() }; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', p.file ?? ''); }}
                              onDragEnd={() => { dragging = null; }}>
                              <Show when={p.thumb} fallback={<span class="muted">sin página</span>}>
                                <img src={p.thumb!} alt={`${a.name}, ${p.file ?? ''}`} loading="lazy" decoding="async" width="160" height="160" draggable={false} />
                              </Show>
                              <Show when={hiddenOf(c, a, p)}><span class="badge">Oculta</span></Show>
                              <Show when={frameOf(c, a, p).focus || frameOf(c, a, p).crop}><span class="badge badge-right">Encuadre</span></Show>
                            </div>
                            <p class="file" title={p.file ?? 'página hecha a mano'}>{p.file ?? 'hecha a mano'}</p>
                            <CaptionInput value={captionOf(c, a, p)} file={p.file} onChange={(caption) => editPhoto(c, a, p, { caption })} />
                            <div class="card-actions">
                              <Show when={hiddenOf(c, a, p)} fallback={<>
                                <button type="button" disabled={!p.file} onClick={() => editPhoto(c, a, p, { hidden: true })}>Ocultar</button>
                                <button type="button" class="quiet" disabled={!p.file} title="Borrar la oculta: el archivo no se borra" onClick={() => editPhoto(c, a, p, { hidden: true })}>Borrar</button>
                              </>}>
                                <button type="button" disabled={!p.file} onClick={() => editPhoto(c, a, p, { hidden: false })}>Mostrar</button>
                              </Show>
                            </div>
                            <button type="button" class="quiet frame-open" disabled={!p.file || !c.hasSource} title={c.hasSource ? 'Encuadrar: punto de interés o recorte' : 'Sin originales en este equipo'} onClick={() => openFrame(c, a, p)}>Encuadre…</button>
                          </li>
                        )}</For>
                      </ul>
                    </div>
                  )}</For>
                }>
                  <Show when={rowsOf(c).length} fallback={<p class="muted">Sin fotos.</p>}>
                    <div class="table-tools">
                      <div class="segmented" role="group" aria-label={`Filtro de ${c.id}`}>
                        <For each={FILTERS}>{([value, label]) => <button type="button" aria-pressed={(filters[c.id] ?? 'all') === value} onClick={() => setFilters(c.id, value)}>{label}</button>}</For>
                      </div>
                      <span class="muted">{filtered(c).length} de {rowsOf(c).length} fotos</span>
                      <button type="button" aria-expanded={paste[c.id] !== undefined} onClick={() => setPaste(c.id, paste[c.id] === undefined ? '' : undefined)}>Pegar pies</button>
                    </div>
                    <Show when={paste[c.id] !== undefined}><PastePanel c={c} /></Show>
                    <table class="table">
                      <thead><tr><th scope="col">Foto</th><th scope="col">Artista</th><th scope="col">Archivo</th><th scope="col">Pie de foto</th><th scope="col">Oculta</th></tr></thead>
                      <tbody>
                        <For each={filtered(c)} fallback={<tr><td colSpan={5} class="muted">Ninguna foto con este filtro.</td></tr>}>{({ a, p }) => (
                          <tr classList={{ 'is-hidden': hiddenOf(c, a, p), 'is-changed': isChanged(c, a, p) }}>
                            <td class="t-thumb"><Show when={p.thumb}><img src={p.thumb!} alt="" loading="lazy" decoding="async" width="56" height="56" /></Show></td>
                            <td>{a.name}</td>
                            <td class="t-file" title={p.file ?? 'página hecha a mano'}>{p.file ?? 'hecha a mano'}</td>
                            <td class="t-caption"><CaptionInput value={captionOf(c, a, p)} file={p.file} onChange={(caption) => editPhoto(c, a, p, { caption })} /></td>
                            <td class="t-hidden"><input type="checkbox" checked={hiddenOf(c, a, p)} disabled={!p.file} aria-label={`Ocultar ${p.file ?? ''}`} onChange={(e) => editPhoto(c, a, p, { hidden: e.currentTarget.checked })} /></td>
                          </tr>
                        )}</For>
                      </tbody>
                    </table>
                  </Show>
                </Show>
                <Show when={c.kind === 'photobook'}>
                  <AddImage collection={c} pending={edits.uploads.filter((u) => u.collection === c.id)} maxUpload={data()!.maxUpload} onAdd={addUploads} onRemove={removeUpload} />
                </Show>
              </section>
            )}</For>
            <section class="collection" id="sitio" aria-labelledby="h-sitio">
              <p class="kind" id="h-sitio">Resto del sitio</p>
              <h3>Polaroids</h3>
              <label class="check"><input type="checkbox" checked={polaroidsOpenOf()} onChange={(e) => { setEdits('polaroidsOpen', e.currentTarget.checked); setNotice(''); }} /> Página abierta (si no, dice «Próximamente»)</label>
              <PolaroidUpload disabled={busy()} maxUpload={data()!.maxUpload} onUpload={(form) => act(async () => {
                const r = await sendFile<{ saved: string }>('polaroid', { year: form.year, name: form.name }, form.file);
                return `Polaroid guardada: ${r.saved}`;
              })} />
              <Show when={data()!.polaroids.misnamed.length}><ul class="files error"><For each={data()!.polaroids.misnamed}>{(text) => <li>{text}</li>}</For></ul></Show>
              <Show when={data()!.polaroids.files.length} fallback={<p class="muted">Sin polaroids en <code>public/polaroids/</code>.</p>}>
                <ul class="grid">
                  <For each={data()!.polaroids.files}>{(p) => (
                    <li class="card" classList={{ 'is-hidden': polaroidHiddenOf(p), 'is-changed': polaroidHiddenOf(p) !== p.hidden }}>
                      <div class="thumb">
                        <Show when={p.thumb}><img src={p.thumb!} alt={`${p.name}, ${p.year}`} loading="lazy" decoding="async" width="160" height="160" /></Show>
                        <Show when={polaroidHiddenOf(p)}><span class="badge">Oculta</span></Show>
                      </div>
                      <p class="file" title={p.file}>{p.name}, {p.year}</p>
                      <div class="card-actions">
                        <button type="button" onClick={() => { setEdits('polaroidsHidden', p.id, !polaroidHiddenOf(p)); setNotice(''); }}>{polaroidHiddenOf(p) ? 'Mostrar' : 'Ocultar'}</button>
                        <button type="button" class="quiet" disabled={busy()} title="La mueve a source/.cms-rejected/polaroids/ (no se borra)"
                          onClick={() => { if (confirm(`¿Quitar ${p.file}? Se mueve a source/.cms-rejected/polaroids/ (no se borra); Publicar la quita de la web.`)) void act(async () => { const r = await api<{ moved: string }>('polaroid-trash', JSON_POST({ file: p.file })); return `Quitada: ${r.moved}`; }); }}>Quitar</button>
                      </div>
                    </li>
                  )}</For>
                </ul>
              </Show>
              <h3>Sobre mí</h3>
              <Show when={data()!.about} fallback={<p class="error">collection.json no tiene «about».</p>}>
                <div class="about-edit">
                  <div>
                    <For each={ABOUT_FIELDS}>{([field, label]) => (
                      <label class="field">
                        <span>{label}</span>
                        <input value={aboutOf(field)} maxLength={80} required aria-invalid={!aboutOf(field).trim()} onInput={(e) => { setEdits('about', field, e.currentTarget.value); setNotice(''); }} />
                      </label>
                    )}</For>
                    <label class="field">
                      <span>Poema (un verso por línea, hasta 20)</span>
                      <textarea rows={7} value={aboutOf('poem')} aria-invalid={!poemLines(aboutOf('poem')).length} onInput={(e) => { setEdits('about', 'poem', e.currentTarget.value); setNotice(''); }} />
                    </label>
                  </div>
                  <figure class="cover">
                    <Show when={data()!.hero} fallback={<span class="muted">Sin foto</span>}>{(src) => <img src={src()} alt="Foto de sobre mí" width="240" height="180" />}</Show>
                    <figcaption>
                      <label class="file-pick">
                        <input type="file" accept=".jpg,.jpeg,.png,.tif,.tiff,.webp" class="visually-hidden" disabled={busy()}
                          onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void act(async () => { const r = await sendFile<{ upscaled: boolean; original: number[] }>('about-photo', {}, file); return `Foto cambiada (2560 × 1920, AVIF y WebP)${r.upscaled ? `; ojo: el original (${r.original.join(' × ')}) es más pequeño y se ha ampliado` : ''}.`; }); }} />
                        <span>Cambiar foto…</span>
                      </label>
                      <small class="muted">Se recorta al centro a 2560 × 1920</small>
                    </figcaption>
                  </figure>
                </div>
              </Show>
            </section>
          </Show>
        </main>
      </div>

      <p class="visually-hidden" aria-live="polite">{announce()}</p>

      <dialog ref={newDialog} class="dialog" aria-labelledby="new-title">
        <form method="dialog" class="dialog-close"><button type="submit" class="icon" aria-label="Cerrar">×</button></form>
        <h2 id="new-title">Nueva colección</h2>
        <form onSubmit={createCollection}>
          <label class="field"><span>Título</span><input name="title" required maxLength={120} /></label>
          <label class="field"><span>Subtítulo (Año)</span><input name="year" maxLength={60} /></label>
          <label class="field"><span>Id (carpeta y dirección; un id neutro no revela el título mientras esté bloqueada)</span><input name="id" required pattern="[a-z0-9][a-z0-9_\-]{0,79}" value={nextId()} /></label>
          <label class="field"><span>Posición en la fila</span>
            <select name="position">
              <For each={savedOrder()}>{(cid, i) => <option value={i()}>{i() + 1}. antes de «{titleOf(data()!.collections.find((c) => c.id === cid)!)}»</option>}</For>
              <option value={savedOrder().length} selected>{savedOrder().length + 1}. la última (antes de la carta y el marco)</option>
            </select>
          </label>
          <p class="muted">Se crea bloqueada («Próximamente») y sin fotos; luego sube su portada y sus imágenes, y desbloquéala cuando esté lista.</p>
          <div class="dialog-actions">
            <button type="submit" class="primary" disabled={busy()}>Crear</button>
            <button type="button" onClick={() => newDialog.close()}>Cancelar</button>
          </div>
        </form>
      </dialog>

      <dialog ref={frameDialog} class="dialog frame-dialog" aria-labelledby="frame-title" onClose={() => setFraming(null)}>
        <form method="dialog" class="dialog-close"><button type="submit" class="icon" aria-label="Cerrar">×</button></form>
        <Show when={framing()}>{(f) => (
          <FrameEditor c={f().c} a={f().a} p={f().p} frame={f().a && f().p ? frameOf(f().c, f().a!, f().p!) : introFrameOf(f().c)} caption={f().a && f().p ? captionOf(f().c, f().a!, f().p!) : introCaptionOf(f().c)}
            onApply={(frame) => { const { c, a, p } = f(); if (a && p) editPhoto(c, a, p, frame); else { setEdits('introFrames', c.id, frame); setNotice(''); } frameDialog.close(); }} onCancel={() => frameDialog.close()} />
        )}</Show>
      </dialog>

      <dialog ref={historyDialog} class="dialog history-dialog" aria-labelledby="history-title">
        <form method="dialog" class="dialog-close"><button type="submit" class="icon" aria-label="Cerrar">×</button></form>
        <h2 id="history-title">Historial del contenido</h2>
        <p class="muted">Los últimos 30 commits que tocan el contenido (<code>public/collections/</code>, Polaroids, foto de sobre mí) en esta rama. Deshacer crea un commit nuevo que revierte uno (<code>git revert</code>; nunca se borra historia) y queda en local hasta que pulses Publicar. Solo se deshacen los commits que tocan únicamente el contenido. Los originales de <code>source/</code> no están en git: los commits que reordenaron, añadieron o quitaron fotos no se pueden deshacer desde aquí (se perderían pies, encuadres y ocultas).</p>
        <Show when={historyNotice()}><p class="notice" role="status">{historyNotice()}</p></Show>
        <Show when={commits()} fallback={<p class="muted">{historyError() ? '' : 'Leyendo git…'}</p>}>{(list) => (
          <Show when={list().length} fallback={<p class="muted">Sin commits de contenido.</p>}>
            <table class="table history">
              <thead><tr><th scope="col">Fecha</th><th scope="col">Commit</th><th scope="col">Archivos</th><th scope="col">Estado</th><th scope="col"><span class="visually-hidden">Acción</span></th></tr></thead>
              <tbody>
                <For each={list()}>{(commit) => (
                  <tr>
                    <td class="t-date">{new Date(commit.date).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                    <td><code>{commit.short}</code> {commit.subject}</td>
                    <td>{commit.files}</td>
                    <td>{commit.pushed ? 'subido' : <strong>sin subir</strong>}</td>
                    <td><button type="button" disabled={busy() || count() > 0 || !commit.revertible} title={commit.revertible ? (count() ? 'Guarda antes de deshacer' : 'Crear un commit que lo revierte') : 'Toca otros archivos o es un merge: no se deshace desde aquí'} onClick={() => undo(commit)}>Deshacer</button></td>
                  </tr>
                )}</For>
              </tbody>
            </table>
          </Show>
        )}</Show>
        <Show when={historyError()}><pre class="error" role="alert">{historyError()}</pre></Show>
      </dialog>

      <dialog ref={healthDialog} class="dialog" aria-labelledby="health-title">
        <form method="dialog" class="dialog-close"><button type="submit" class="icon" aria-label="Cerrar">×</button></form>
        <h2 id="health-title">Salud del contenido</h2>
        <Show when={health()} fallback={<p class="muted">{healthError() ? '' : 'Revisando…'}</p>}>{(h) => <HealthList health={h()} />}</Show>
        <Show when={healthError()}><p class="error" role="alert">{healthError()}</p></Show>
      </dialog>

      <dialog ref={dialog} class="dialog" aria-labelledby="publish-title">
        <form method="dialog" class="dialog-close"><button type="submit" class="icon" aria-label="Cerrar">×</button></form>
        <h2 id="publish-title">Publicar en GitHub</h2>
        <Show when={published()} fallback={
          <Show when={status()} fallback={<p class="muted">{publishError() ? '' : 'Comprobando git…'}</p>}>
            {(s) => (
              <form onSubmit={publish}>
                <p>Rama <strong>{s().branch}</strong> → <code>origin/main</code>. Se hará commit solo del contenido (<code>public/collections/</code>, las imágenes de <code>public/polaroids/</code> y <code>public/images/about-hero.*</code>):</p>
                <Show when={s().files.length} fallback={<p class="muted">{s().ahead.length ? 'Sin cambios nuevos.' : 'No hay nada que publicar.'}</p>}>
                  <ul class="files"><For each={s().files}>{(f) => <li><code>{f.status}</code> {f.from ? `${f.from} → ` : ''}{f.path}</li>}</For></ul>
                </Show>
                <Show when={s().ahead.length}>
                  <p>Commits en local sin subir (se subirán también):</p>
                  <ul class="files"><For each={s().ahead}>{(line) => <li><code>{line.slice(0, line.indexOf(' '))}</code> {line.slice(line.indexOf(' ') + 1)}</li>}</For></ul>
                </Show>
                <Show when={s().stagedOther.length}><p class="error">Hay otros archivos preparados (staged): {s().stagedOther.join(', ')}. No se publicará hasta sacarlos del índice.</p></Show>
                <Show when={s().aheadOther.length}><p class="error">La rama tiene commits sin publicar que tocan otros archivos ({s().aheadOther.slice(0, 5).join(', ')}). Publica desde main al día.</p></Show>
                <div class="health-summary">
                  <Show when={health()} fallback={<p class="muted">{healthError() ? `Salud: ${healthError()}` : 'Revisando la salud del contenido…'}</p>}>{(h) => (
                    <Show when={h().items.length} fallback={<p class="muted">Salud: todo en orden.</p>}>
                      <details open={h().blocking > 0}>
                        <summary>Salud: {h().blocking ? `${h().blocking} ${h().blocking === 1 ? 'página falta' : 'páginas faltan'} (bloquea), ` : ''}{h().items.length - h().blocking} {h().items.length - h().blocking === 1 ? 'aviso' : 'avisos'}</summary>
                        <HealthList health={h()} />
                      </details>
                    </Show>
                  )}</Show>
                </div>
                <label class="field"><span>Mensaje del commit: content: …</span><input name="summary" value={summary()} maxLength={100} /></label>
                <div class="dialog-actions">
                  <button type="submit" class="primary" disabled={busy() || blocked()}>Confirmar y publicar</button>
                  <button type="button" onClick={() => dialog.close()}>Cancelar</button>
                </div>
              </form>
            )}
          </Show>
        }>
          {(result) => (
            <div>
              <p>Publicado: <code>{result().commit}</code> «{result().message}». GitHub Pages se actualizará en unos minutos:</p>
              <p><a href={result().pagesUrl} target="_blank" rel="noopener">{result().pagesUrl}</a></p>
              <Show when={deploy()}>{(d) => <DeployStatus deploy={d()} pagesUrl={result().pagesUrl} />}</Show>
              <pre class="log">{result().log}</pre>
            </div>
          )}
        </Show>
        <Show when={publishError()}><pre class="error" role="alert">{publishError()}</pre></Show>
      </dialog>
    </>
  );
}

// A caption field with the caption suggested from the file name as a choice, never written by itself:
// Tab in the empty field or the «Usar» button takes it.
function CaptionInput(props: { value: string; file: string | null; label?: string; onChange: (caption: string) => void }) {
  const suggestion = () => (props.value ? null : suggestCaption(props.file));
  return (
    <div class="caption-wrap">
      <div class="caption">
        <input value={props.value} placeholder={suggestion() ? `${suggestion()} (Tab)` : 'Añadir pie de foto'} maxLength={120} disabled={!props.file} aria-label={props.label ?? `Pie de foto de ${props.file ?? ''}`}
          onInput={(e) => props.onChange(e.currentTarget.value)}
          onKeyDown={(e) => { const s = suggestion(); if (e.key === 'Tab' && !e.shiftKey && s) { e.preventDefault(); props.onChange(s); } }} />
        <Show when={props.value}>
          <button type="button" class="icon" aria-label={`Quitar el ${props.label?.toLowerCase() ?? `pie de foto de ${props.file}`}`} title="Quitar pie de foto" onClick={() => props.onChange('')}>×</button>
        </Show>
      </div>
      <Show when={props.file && suggestion()}>{(s) => (
        <button type="button" class="suggest" title={`Usar el pie sugerido: ${s()}`} onClick={() => props.onChange(s())}>Usar «{s()}»</button>
      )}</Show>
    </div>
  );
}

// The intro's text: its words, how many fit (the generator's limit is its page's 2:3 box, measured by the
// server with the generator itself) and the spread in its order: the text page (intro-l, as generated or a
// preview while edited), then the photo page (intro-r, a preview with its caption and framing while edited), with
// its «Pie de foto», «Cambiar foto de entrada…» and its «Encuadre…».
function IntroEditor(props: {
  id: string; title: string; value: string; saved: Intro; onInput: (text: string) => void; caption: string; onCaption: (caption: string) => void; frame: Framing;
  busy: boolean; framed: boolean; onPhoto: (file: File) => void; onFrame: () => void;
}) {
  const [fit, setFit] = createSignal<{ ok: boolean; used: number; height: number; image?: string } | null>(null);
  const [fitError, setFitError] = createSignal('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const request = latest();
  createEffect(() => {
    const body = { collection: props.id, title: props.title, text: props.value };
    clearTimeout(timer);
    timer = setTimeout(() => request.run((signal) => api<{ ok: boolean; used: number; height: number; image?: string }>('intro-preview', { ...JSON_POST(body), signal }))
      .then((result) => { if (result) { setFit(result.value); setFitError(''); } }, (e: Error) => setFitError(e.message)), 500);
  });
  onCleanup(() => { clearTimeout(timer); request.cancel(); });
  // The photo page with the caption and framing being edited, drawn by the generator (frame-preview) without writing.
  const photoEdited = () => props.caption.trim() !== props.saved.caption || !same(props.frame.focus, props.saved.focus) || !same(props.frame.crop, props.saved.crop);
  const [photoPreview, setPhotoPreview] = createSignal<string | null>(null);
  const [photoError, setPhotoError] = createSignal('');
  let photoTimer: ReturnType<typeof setTimeout> | undefined;
  const photoRequest = latest();
  createEffect(() => {
    const body = { collection: props.id, intro: true, caption: props.caption, ...props.frame };
    clearTimeout(photoTimer);
    if (!photoEdited() || !props.saved.hasPhoto) { photoRequest.cancel(); setPhotoPreview(null); setPhotoError(''); return; }
    photoTimer = setTimeout(() => photoRequest.run((signal) => api<FramePreview>('frame-preview', { ...JSON_POST(body), signal }))
      .then((result) => { if (result) { setPhotoPreview(result.value.pages.r); setPhotoError(''); } }, (e: Error) => setPhotoError(e.message)), 500);
  });
  onCleanup(() => { clearTimeout(photoTimer); photoRequest.cancel(); });
  const words = () => props.value.trim().split(/\s+/).filter(Boolean).length;
  const edited = () => normalIntro(props.value) !== props.saved.text;
  const room = () => { const f = fit(); return f && f.used > 0 ? Math.floor((words() * f.height) / f.used) : null; };
  return (
    <div class="intro">
      <div class="intro-edit">
        <label class="field">
          <span>Texto de entrada (una línea en blanco entre párrafos)</span>
          <textarea rows={9} maxLength={3000} value={props.value} onInput={(e) => props.onInput(e.currentTarget.value)} aria-describedby={`intro-count-${props.id}`} />
        </label>
        <p class="intro-count" id={`intro-count-${props.id}`} classList={{ error: fit()?.ok === false }} aria-live="polite">
          {words()} {words() === 1 ? 'palabra' : 'palabras'}
          <Show when={fit()}>{(f) => (f().ok
            ? ` · caben unas ${room()} (llena el ${Math.round((f().used / f().height) * 100)} % de la página)`
            : ` · no cabe: ${f().used} de ${f().height} px, sobran unas ${words() - (room() ?? 0)} palabras`)}</Show>
        </p>
        <Show when={fitError()}><p class="error">{fitError()}</p></Show>
      </div>
      <figure class="intro-preview">
        <Show when={edited() ? fit()?.image : props.saved.thumb} fallback={<span class="muted">{edited() ? (fit()?.ok === false ? 'No cabe en la página' : 'Vista previa…') : 'Sin página generada'}</span>}>
          {(src) => <img src={src()} alt="Página de texto de la entrada" width="260" height="260" />}
        </Show>
        <figcaption class="muted">{edited() ? 'Vista previa sin guardar (la dibuja el generador), página izquierda' : 'Página izquierda generada (intro-l)'}</figcaption>
      </figure>
      <figure class="intro-preview">
        <Show when={photoEdited() && props.saved.hasPhoto ? photoPreview() : props.saved.photo} fallback={<span class="muted">{photoEdited() && props.saved.hasPhoto ? 'Vista previa…' : 'Sin página generada'}</span>}>
          {(src) => <img src={src()} alt="Página de la foto de entrada" width="260" height="260" />}
        </Show>
        <figcaption class="muted">{photoEdited() && props.saved.hasPhoto ? 'Vista previa sin guardar (la dibuja el generador), página derecha' : 'Página derecha generada (intro-r)'}{props.framed ? ' · con encuadre' : ''}</figcaption>
        <Show when={photoError()}><p class="error">{photoError()}</p></Show>
        <div class="field">
          <span>Pie de foto</span>
          <CaptionInput value={props.caption} file={props.saved.file} label="Pie de foto de la foto de entrada" onChange={props.onCaption} />
        </div>
        <div class="intro-photo-actions">
          <label class="file-pick">
            <input type="file" accept=".jpg,.jpeg,.png,.tif,.tiff,.webp" class="visually-hidden" disabled={props.busy}
              onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) props.onPhoto(file); }} />
            <span>Cambiar foto de entrada…</span>
          </label>
          <button type="button" class="quiet" disabled={!props.saved.hasPhoto} title={props.saved.hasPhoto ? 'Encuadrar: punto de interés o recorte' : 'Sin la foto original en este equipo'} onClick={props.onFrame}>Encuadre…</button>
        </div>
      </figure>
    </div>
  );
}

// «Encuadre»: the original with the page's box over it (what the page shows; the rest dimmed). A click sets
// the focus (in the crop, if there is one), a drag draws the crop (in the original's pixels, upright),
// the arrows move the focus. Both pages are drawn by the server with the generator's own composePage.
// Without a and p it frames the collection's intro photo, drawn on the right page only.
function FrameEditor(props: { c: Collection; a?: Artist; p?: Photo; frame: Framing; caption?: string; onApply: (frame: Framing) => void; onCancel: () => void }) {
  const [frame, setFrame] = createSignal<Framing>({ focus: props.frame.focus, crop: props.frame.crop });
  const [preview, setPreview] = createSignal<FramePreview | null>(null);
  const [draft, setDraft] = createSignal<number[] | null>(null);
  const [previewError, setPreviewError] = createSignal('');
  const intro = !props.a || !props.p;
  const target = intro ? { collection: props.c.id, intro: true, caption: props.caption } : { collection: props.c.id, artist: props.a!.id, file: props.p!.file, caption: props.caption };
  const query = new URLSearchParams(intro ? { collection: props.c.id, intro: '1' } : { collection: props.c.id, artist: props.a!.id, file: props.p!.file ?? '' });
  let image!: HTMLImageElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // R4-004: a newer framing aborts the preview still being drawn, and an older one arriving late is dropped.
  const request = latest();
  createEffect(() => {
    const body = { ...target, ...frame() };
    clearTimeout(timer);
    timer = setTimeout(() => request.run((signal) => api<FramePreview>('frame-preview', { ...JSON_POST(body), signal }))
      .then((result) => { if (result) { setPreview(result.value); setPreviewError(''); } }, (e: Error) => setPreviewError(e.message)), untrack(preview) ? 300 : 0);
  });
  onCleanup(() => { clearTimeout(timer); request.cancel(); });
  const geometry = () => { const p = preview(); return p && pageBox(p.width, p.height, draft() ? { focus: null, crop: draft() } : frame(), p.boxes); };
  // A pointer position in the original's pixels.
  const toPixels = (event: PointerEvent) => {
    const p = preview()!, rect = image.getBoundingClientRect();
    return [clamp(((event.clientX - rect.left) / rect.width) * p.width, 0, p.width), clamp(((event.clientY - rect.top) / rect.height) * p.height, 0, p.height)];
  };
  let start: { at: number[]; x: number; y: number } | null = null;
  const setFocusAt = ([x, y]: number[]) => {
    const p = preview()!;
    const [rx, ry, rw, rh] = frame().crop ?? [0, 0, p.width, p.height];
    setFrame((f) => ({ ...f, focus: [clamp((x - rx) / rw, 0, 1), clamp((y - ry) / rh, 0, 1)].map((v) => Math.round(v * 1e4) / 1e4) }));
  };
  const onDown = (event: PointerEvent) => {
    if (!preview() || event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    start = { at: toPixels(event), x: event.clientX, y: event.clientY };
  };
  const onMove = (event: PointerEvent) => {
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6) return;
    const p = preview()!, [x1, y1] = toPixels(event), [x0, y0] = start.at;
    const left = Math.floor(Math.min(x0, x1)), top = Math.floor(Math.min(y0, y1));
    setDraft([left, top, clamp(Math.round(Math.max(x0, x1)) - left, 1, p.width - left), clamp(Math.round(Math.max(y0, y1)) - top, 1, p.height - top)]);
  };
  const onUp = () => {
    if (!start) return;
    const crop = draft();
    if (crop) setFrame({ focus: null, crop }); else setFocusAt(start.at);
    start = null; setDraft(null);
  };
  const onKey = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.1 : 0.02, moves: Record<string, number[]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const [fx, fy] = frame().focus ?? [0.5, 0.5];
    setFrame((f) => ({ ...f, focus: [clamp(fx + move[0], 0, 1), clamp(fy + move[1], 0, 1)].map((v) => Math.round(v * 1e4) / 1e4) }));
  };
  const rect = (r: number[]) => `M${r[0]} ${r[1]}h${r[2]}v${r[3]}h${-r[2]}Z`;
  const changed = () => !same(frame().focus, props.frame.focus) || !same(frame().crop, props.frame.crop);
  return (
    <div>
      <h2 id="frame-title">Encuadre <span class="muted frame-file">{intro ? 'Foto de entrada' : `${props.a!.name} · ${props.p!.file}`}</span></h2>
      <div class="frame">
        <div class="frame-stage-wrap">
          <div class="frame-stage" tabIndex={0} role="application" aria-label="Original: clic para el punto de interés, arrastra para recortar, flechas para mover el punto"
            style={preview() ? { 'aspect-ratio': `${preview()!.width} / ${preview()!.height}`, width: `min(100%, calc(62vh * ${preview()!.width / preview()!.height}))` } : undefined}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { start = null; setDraft(null); }} onKeyDown={onKey}>
            <img ref={image} src={`/__cms/original?${query}`} alt={`Original de ${intro ? 'la foto de entrada' : props.p!.file}`} draggable={false} />
            <Show when={geometry()}>{(g) => (
              <svg viewBox={`0 0 ${preview()!.width} ${preview()!.height}`} preserveAspectRatio="none" aria-hidden="true">
                <path d={`M0 0H${preview()!.width}V${preview()!.height}H0Z${rect(g().visible)}`} fill-rule="evenodd" class="frame-dim" />
                <path d={rect(g().box)} class="frame-box" />
                <Show when={draft() ?? frame().crop}>{(crop) => <path d={rect(crop())} class="frame-crop" />}</Show>
                <Show when={!draft() && frame().focus}>{(focus) => (
                  <circle cx={g().region[0] + focus()[0] * g().region[2]} cy={g().region[1] + focus()[1] * g().region[3]} r={Math.max(preview()!.width, preview()!.height) / 90} class="frame-focus" />
                )}</Show>
              </svg>
            )}</Show>
          </div>
          <p class="muted frame-help">Clic: punto de interés (la foto llena la caja alrededor de él). Arrastrar: recorte (se encaja entero en la caja; su forma elige 3:2 o 2:3). Flechas: mover el punto (Mayús, más).
            La línea discontinua es la caja de la página; lo oscurecido no sale.</p>
          <p class="frame-values"><code>focus: {frame().focus ? `[${frame().focus!.join(', ')}]` : '—'}</code>{' · '}<code>crop: {frame().crop ? `[${frame().crop!.join(', ')}]` : '—'}</code><Show when={preview()}> <span class="muted">original {preview()!.width} × {preview()!.height} px</span></Show></p>
        </div>
        <figure class="frame-spread">
          <div class="frame-pages">
            <Show when={preview()} fallback={<span class="muted">{previewError() ? '' : 'Dibujando…'}</span>}>{(p) => <>
              <Show when={!intro}><img src={p().pages.l} alt="Página izquierda con este encuadre" width="240" height="240" /></Show>
              <img src={p().pages.r} alt="Página derecha con este encuadre" width="240" height="240" />
            </>}</Show>
          </div>
          <figcaption class="muted">{intro ? 'La página derecha de la entrada (intro-r), como la dibuja el generador (la caja va hacia el lomo).' : 'Izquierda y derecha, como las dibuja el generador (la caja va hacia el lomo).'} Vista previa: no se escribe nada hasta Guardar.</figcaption>
          <Show when={previewError()}><p class="error">{previewError()}</p></Show>
        </figure>
      </div>
      <div class="dialog-actions">
        <button type="button" class="primary" disabled={!changed()} onClick={() => props.onApply(frame())}>Aplicar</button>
        <button type="button" disabled={!frame().focus && !frame().crop} onClick={() => setFrame({ focus: null, crop: null })}>Quitar encuadre</button>
        <button type="button" onClick={props.onCancel}>Cancelar</button>
      </div>
    </div>
  );
}

function HealthList(props: { health: Health }) {
  return (
    <Show when={props.health.items.length} fallback={<p class="muted">Todo en orden.</p>}>
      <For each={HEALTH_KINDS}>{([kind, label]) => {
        const items = () => props.health.items.filter((item) => item.kind === kind);
        return (
          <Show when={items().length}>
            <h3 classList={{ error: kind === 'pages' }}>{label} ({items().length})</h3>
            <ul class="files"><For each={items()}>{(item) => <li>{item.text}</li>}</For></ul>
          </Show>
        );
      }}</For>
      <p class="muted">Son avisos: nada se cambia. Solo las páginas que faltan impiden publicar (Guardar las regenera). Los originales no se publican y las páginas se generan sin sus metadatos.</p>
    </Show>
  );
}

function DeployStatus(props: { deploy: Deploy; pagesUrl: string }) {
  return (
    <p class="deploy" classList={{ 'is-ok': props.deploy.state === 'success', error: props.deploy.state === 'failure' }} role="status">
      {DEPLOY_TEXT[props.deploy.state]}
      <Show when={props.deploy.url}> <a href={props.deploy.url!} target="_blank" rel="noopener">Ver en GitHub Actions</a></Show>
      <Show when={props.deploy.state === 'success'}> <a href={props.pagesUrl} target="_blank" rel="noopener">Abrir la web</a></Show>
      <Show when={props.deploy.error}><span class="muted"> ({props.deploy.error}; se vuelve a intentar)</span></Show>
    </p>
  );
}

// «Añadir imagen»: files picked or dropped, and the artist they go to, with the existing ones suggested
// and near matches of a typed name asked about so no duplicate is made by accident.
function AddImage(props: { collection: Collection; pending: Upload[]; maxUpload: number; onAdd: (items: Omit<Upload, 'key'>[]) => void; onRemove: (key: number) => void }) {
  const [files, setFiles] = createSignal<File[]>([]);
  const [rejected, setRejected] = createSignal<string[]>([]);
  const [artist, setArtist] = createSignal('');
  const [confirmNew, setConfirmNew] = createSignal(false);
  const [over, setOver] = createSignal(false);
  const listId = `artists-${props.collection.id}`;
  // The batch's new artists count as existing, so a second image for one is not a near match of it.
  const known = createMemo<ArtistRef[]>(() => {
    const pendingNew = props.pending.filter((u) => u.newArtist).map((u) => ({ id: slug(u.newArtist!), name: u.newArtist! }));
    return [...props.collection.artists.map((a) => ({ id: a.id, name: a.name })), ...pendingNew.filter((n, i) => pendingNew.findIndex((m) => m.id === n.id) === i && !props.collection.artists.some((a) => a.id === n.id))];
  });
  const match = createMemo(() => matchArtist(artist(), known()));
  const existing = () => { const exact = match().exact; return exact && props.collection.artists.some((a) => a.id === exact.id) ? exact : null; };
  const ready = () => files().length > 0 && artist().trim() !== '' && slug(artist()) !== '' && (match().exact !== null || !match().near.length || confirmNew());

  const pick = (list: FileList | null) => {
    const all = [...(list ?? [])];
    setRejected(all.filter((f) => !ACCEPT.test(f.name) || f.size > props.maxUpload).map((f) => `${f.name}: ${ACCEPT.test(f.name) ? `más de ${Math.round(props.maxUpload / 1048576)} MB` : 'formato no admitido'}`));
    setFiles(all.filter((f) => ACCEPT.test(f.name) && f.size <= props.maxUpload));
  };
  const add = () => {
    if (!ready()) return;
    const exact = match().exact;
    const target = existing();
    const pendingNew = exact && !target ? props.pending.find((u) => u.newArtist && slug(u.newArtist) === exact.id) : undefined;
    props.onAdd(files().map((file) => ({
      collection: props.collection.id, file, preview: PREVIEWABLE.test(file.name) ? URL.createObjectURL(file) : null,
      artistId: target?.id ?? null,
      newArtist: target ? null : pendingNew?.newArtist ?? artist().trim(),
      confirmNew: pendingNew?.confirmNew ?? confirmNew(),
    })));
    setFiles([]); setArtist(''); setConfirmNew(false); setRejected([]);
  };

  return (
    <div class="add">
      <h3>Añadir imagen</h3>
      <div class="add-row">
        <label class="drop" classList={{ 'is-over': over() }}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer?.files ?? null); }}>
          <input type="file" multiple accept=".jpg,.jpeg,.png,.tif,.tiff,.webp" class="visually-hidden" onChange={(e) => pick(e.currentTarget.files)} />
          <span>{files().length ? files().map((f) => f.name).join(', ') : 'Arrastra imágenes aquí o pulsa para elegir'}</span>
          <small class="muted">jpg, png, tif o webp · hasta {Math.round(props.maxUpload / 1048576)} MB</small>
        </label>
        <div class="artist-pick">
          <label class="field">
            <span>Artista</span>
            <input value={artist()} list={listId} autocomplete="off" placeholder="Nombre del artista" maxLength={80}
              onInput={(e) => { setArtist(e.currentTarget.value); setConfirmNew(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          </label>
          <datalist id={listId}><For each={known()}>{(a) => <option value={a.name} label={a.id} />}</For></datalist>
          <div class="hint" aria-live="polite">
            <Show when={artist().trim()}>
              <Show when={match().exact} fallback={
                <Show when={match().near.length} fallback={<p>Artista nuevo: se creará «{artist().trim()}» (carpeta <code>{slug(artist()) || '—'}</code>).</p>}>
                  <p>¿Querías decir <For each={match().near}>{(a, i) => <>{i() ? ' o ' : ''}<button type="button" class="link" onClick={() => setArtist(a.name)}>{a.name}</button></>}</For>?</p>
                  <label class="check"><input type="checkbox" checked={confirmNew()} onChange={(e) => setConfirmNew(e.currentTarget.checked)} /> No, crear «{artist().trim()}» como artista nuevo</label>
                </Show>
              }>{(exact) => <p>Se añadirá a <strong>{exact().name}</strong> <span class="muted">({exact().id}{existing() ? '' : ', nuevo en esta tanda'})</span>.</p>}</Show>
            </Show>
          </div>
          <button type="button" class="primary" disabled={!ready()} onClick={add}>Añadir {files().length > 1 ? `${files().length} imágenes` : 'imagen'}</button>
        </div>
      </div>
      <Show when={rejected().length}><p class="error">{rejected().join(' · ')}</p></Show>
      <Show when={props.pending.length}>
        <p class="muted">Pendientes de guardar (se guardan en <code>source/collections/{props.collection.id}/…</code> al pulsar Guardar):</p>
        <ul class="grid">
          <For each={props.pending}>{(u) => (
            <li class="card is-changed">
              <div class="thumb">
                <Show when={u.preview} fallback={<span class="muted">{u.file.name.split('.').pop()?.toUpperCase()}</span>}><img src={u.preview!} alt={u.file.name} width="160" height="160" /></Show>
                <span class="badge">Nueva</span>
              </div>
              <p class="file" title={u.file.name}>{u.file.name}</p>
              <p class="file">→ {u.artistId ? props.collection.artists.find((a) => a.id === u.artistId)?.name : `${u.newArtist} (nuevo)`}</p>
              <div class="card-actions"><button type="button" class="quiet" onClick={() => props.onRemove(u.key)}>Quitar</button></div>
            </li>
          )}</For>
        </ul>
      </Show>
    </div>
  );
}

// S17: a Polaroid's scan, named YYYY-name as the site reads it («2025», «Juan y Ana» → 2025-juan-y-ana); saved at once.
function PolaroidUpload(props: { disabled: boolean; maxUpload: number; onUpload: (form: { year: string; name: string; file: File }) => Promise<boolean> }) {
  const [file, setFile] = createSignal<File | null>(null);
  const [year, setYear] = createSignal(String(new Date().getFullYear()));
  const [name, setName] = createSignal('');
  const id = () => `${year()}-${name().normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join('-')}`;
  const tooBig = () => (file()?.size ?? 0) > props.maxUpload;
  const ready = () => file() && !tooBig() && /^\d{4}$/.test(year()) && /[\p{L}\p{N}]/u.test(name());
  let input!: HTMLInputElement;
  return (
    <form class="add-row polaroid-add" onSubmit={async (e) => {
      e.preventDefault();
      if (ready() && (await props.onUpload({ year: year(), name: name(), file: file()! }))) { setFile(null); setName(''); input.value = ''; }
    }}>
      <label class="field"><span>Escaneo (jpg, png, webp o avif)</span><input ref={input} type="file" accept=".jpg,.jpeg,.png,.webp,.avif" onChange={(e) => { const picked = e.currentTarget.files?.[0] ?? null; setFile(() => picked); }} /></label>
      <label class="field"><span>Año</span><input value={year()} inputMode="numeric" pattern="\d{4}" maxLength={4} required onInput={(e) => setYear(e.currentTarget.value)} /></label>
      <label class="field"><span>Nombre (quien sale)</span><input value={name()} maxLength={80} required placeholder="Juan y Ana" onInput={(e) => setName(e.currentTarget.value)} /></label>
      <button type="submit" class="primary" disabled={props.disabled || !ready()}>Subir polaroid</button>
      <Show when={name().trim()}><p class="muted">Se guarda como <code>public/polaroids/{id()}.{file()?.name.split('.').pop()?.toLowerCase() ?? '…'}</code></p></Show>
      <Show when={tooBig()}><p class="error">Más de {Math.round(props.maxUpload / 1048576)} MB.</p></Show>
    </form>
  );
}

render(() => <App />, document.getElementById('cms')!);
