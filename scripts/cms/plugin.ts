// The local CMS (odd/tasks/cms.md): the dev server's /admin/ panel (admin/index.html, src/cms/) and its
// JSON API under /__cms/. Dev server only (apply: 'serve'), so neither the panel nor the API is in the
// build. It edits public/collections/collection.json, saves uploads into source/collections/, runs
// scripts/build-photobook-pages.mjs and publishes the content with git. CMS_ROOT points it at another
// copy of the project (scripts/check-cms.mjs runs it against a temporary one).
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';
import { matchArtist, slug } from './match';

export const PAGES_URL = 'https://bajo-code.github.io/portfolio/';
const REPO = 'bajo-code/portfolio';
const CONTENT = 'public/collections';
// What Publicar commits and Deshacer reverts, as git pathspecs: the collections, the Polaroids' scans (images
// only, not the folder's README) and the about page's photo. Anything else is code or docs and is refused.
const POLAROID_EXT = ['jpg', 'jpeg', 'png', 'webp', 'avif'];
const HERO = ['public/images/about-hero.avif', 'public/images/about-hero.webp'];
export const CONTENT_SPECS = [CONTENT, ...POLAROID_EXT.map((ext) => `:(glob,icase)public/polaroids/*.${ext}`), ...HERO];
export const isContent = (file: string) => file.startsWith(`${CONTENT}/`) || HERO.includes(file) || /^public\/polaroids\/[^/]+\.(jpe?g|png|webp|avif)$/i.test(file);
const CONTENT_SHOWN = 'public/collections, public/polaroids (imágenes) y public/images/about-hero.*';
// A Polaroid's file, YYYY-name (vite.config.ts, polaroids, reads the same shape).
const POLAROID_ID = /^\d{4}-[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;
// The about page's photo: the size the page draws (main.tsx, about-hero) and the encoder quality.
export const HERO_SIZE = { width: 2560, height: 1920, avif: 60, webp: 82 };
// Collection and artist ids (they name folders): no dots or slashes, so no way out of them.
const ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const ORIGINAL = /^(\d+)-.+\.(jpe?g|png|tiff?|webp)$/i;
const UPLOAD_EXT = /^(jpe?g|png|tiff?|webp)$/;
export const MAX_UPLOAD = 100 * 1024 * 1024;
const LIMITS = { title: 120, year: 60, caption: 120, artist: 80, summary: 100, intro: 3000, poem: 5000, poemAuthor: 80, poemLine: 120, poemLines: 20 };
// «Salud»: files this big are worth a look (the generated pages are ~100–200 KB, the scans up to ~30 MB).
export const HEALTH = { original: 50 * 1024 * 1024, page: 400 * 1024 };
const LOOPBACK = /^(127(\.\d{1,3}){3}|localhost|\[::1\])$/;
const LOOPBACK_ADDRESS = /^(::ffff:)?127(\.\d{1,3}){3}$|^::1$/;
// Subprocess limits: git (fetch/push talk to GitHub) and the page generator (many pages can take a while).
const gitTimeout = () => Number(process.env.CMS_GIT_TIMEOUT_MS) || 60_000; // the env override is for scripts/check-cms.mjs
const generatorTimeout = () => Number(process.env.CMS_GENERATOR_TIMEOUT_MS) || 15 * 60_000;
// After a timeout: SIGTERM, then SIGKILL after this grace, then give up waiting after another.
const killGrace = () => Number(process.env.CMS_KILL_GRACE_MS) || 5_000;
// scripts/check-cms.mjs only: the renumbering fails after this many renames, to prove the rollback, and
// the undo renames numbered here (1-based, comma-separated) fail, to prove every undo is tried and reported.
const failRenameAfter = () => Number(process.env.CMS_FAIL_RENAME_AFTER) || Infinity;
const failUndo = (n: number) => (process.env.CMS_FAIL_UNDO ?? '').split(',').includes(String(n));

type Photo = { file?: string; caption?: string; hidden?: boolean; focus?: number[]; crop?: number[]; left?: string; right?: string; [key: string]: unknown };
type Artist = { id: string; name: string; photos: Photo[] };
type Intro = { photo?: string; text?: string; caption?: string; focus?: number[]; crop?: number[]; left?: string; right?: string; [key: string]: unknown };
type Collection = { id: string; title: string; year?: string; kind?: string; soon?: boolean; intro?: Intro; artists?: Artist[]; cover?: string; coverSmall?: string; photobookBack?: string; poem?: string; [key: string]: unknown };
type About = { poem: string[]; poemAuthor: string };
type Catalog = { collections: Collection[]; polaroids?: { open?: boolean; hidden?: string[] }; about?: About; [key: string]: unknown };
type PolaroidFile = { id: string; year: number; name: string; file: string };
const rank = (collection: Collection) => ({ letter: 1, 'about-frame': 2 } as Record<string, number>)[collection.kind ?? ''] ?? 0;
// The row's order as the site draws it (collection.ts, loadCatalog): the photobooks, then the letter, then the frame.
export const rowOrder = (collections: Collection[]) => [...collections].sort((a, b) => rank(a) - rank(b));

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}
const fail = (message: string, status = 400, extra?: Record<string, unknown>): never => { throw new HttpError(status, message, extra); };

// The connection, Host (DNS rebinding) and Origin (another site's page) must all be this machine.
export function isLoopback(request: IncomingMessage) {
  if (!LOOPBACK_ADDRESS.test(request.socket.remoteAddress ?? '')) return false;
  const hostHeader = request.headers.host ?? '';
  const host = hostHeader.replace(/:\d+$/, '');
  if (!host || !LOOPBACK.test(host)) return false;
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  // Same port too: a page from another local server must not drive the panel's API.
  const port = /:(\d+)$/.exec(hostHeader)?.[1] ?? '';
  try {
    const url = new URL(origin);
    return LOOPBACK.test(url.hostname) && (url.port || (url.protocol === 'https:' ? '443' : '80')) === (port || '80');
  } catch { return false; }
}

const plain = (value: unknown, field: string, max: number, required = false) => {
  if (typeof value !== 'string') return fail(`${field}: debe ser texto`);
  const text = value.trim();
  if (/\p{Cc}/u.test(text)) return fail(`${field}: solo texto plano, sin saltos de línea ni caracteres de control`);
  if (text.length > max) return fail(`${field}: como mucho ${max} caracteres`);
  if (required && !text) return fail(`${field}: no puede quedar vacío`);
  return text;
};
// The intro's text: paragraphs between blank lines, so line breaks (and nothing else of the control characters) allowed.
const introText = (value: unknown, field = 'texto de entrada', max = LIMITS.intro) => {
  if (typeof value !== 'string') return fail(`${field}: debe ser texto`);
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (/[^\P{Cc}\n]/u.test(text)) return fail(`${field}: solo texto plano y saltos de línea`);
  if (text.length > max) return fail(`${field}: como mucho ${max} caracteres`);
  return text;
};
// What a file's first bytes say it is must be its extension's format.
function checkKind(body: Buffer, ext: string) {
  const magic = body.subarray(0, 12);
  const kind = magic[0] === 0xff && magic[1] === 0xd8 ? 'jpg' : magic.toString('latin1', 1, 4) === 'PNG' ? 'png'
    : ['II*\0', 'MM\0*'].includes(magic.toString('latin1', 0, 4)) ? 'tif' : magic.toString('latin1', 0, 4) === 'RIFF' && magic.toString('latin1', 8, 12) === 'WEBP' ? 'webp'
      : magic.toString('latin1', 4, 8) === 'ftyp' && /^avi[fs]$/.test(magic.toString('latin1', 8, 12)) ? 'avif' : null;
  if (!kind || kind !== ext.replace('jpeg', 'jpg').replace('tiff', 'tif')) fail('El contenido del archivo no es una imagen de ese formato');
}
const id = (value: unknown, field: string) => (typeof value === 'string' && ID.test(value) ? value : fail(`${field}: id no válido`));
// The generator's framing fields (build-photobook-pages.mjs, composePage); null clears one. The crop's
// bounds need the original's size, checked where it is read.
const focusOf = (value: unknown) => {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length !== 2 || !value.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) return fail('encuadre: focus debe ser [x, y], cada uno de 0 a 1');
  return value.map((n: number) => Math.round(n * 1e4) / 1e4);
};
const cropOf = (value: unknown) => {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length !== 4 || !value.every((n) => Number.isInteger(n) && n >= 0 && n <= 1e6) || value[2] < 1 || value[3] < 1) return fail('encuadre: crop debe ser [izquierda, arriba, ancho, alto] en píxeles enteros');
  return value as number[];
};
// A list that must be exactly `all` in another order.
const permutation = (value: unknown, all: string[], field: string) => {
  if (!Array.isArray(value) || value.length !== all.length || new Set(value).size !== all.length || !value.every((item) => all.includes(item))) return fail(`${field}: debe nombrar cada uno una vez (${all.length})`);
  return value as string[];
};
export type Reorder = { collection: string; artist: string; files: string[] };
const keysOnly = (value: unknown, allowed: string[], field: string) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(`${field}: se esperaba un objeto`);
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) fail(`${field}: campos no permitidos (${extra.join(', ')})`);
  return value as Record<string, unknown>;
};

// The changes the panel sends on Guardar, checked and applied to the catalog in place; returns the ids
// of the collections they touched and the photo orders to renumber (the originals' NN, done by save).
// Photo edits name photos by their file before any renumbering.
// shortcut: photos are named by `file`, so hand-made entries without one can't be edited here; add a key if one ever needs it.
// S16-S17: `order` is the photobooks' order in the row (the letter and the frame stay last), `soon` a
// collection's «Próximamente» lock, `polaroids` the Polaroids page's switch and hidden photos (ids; checked
// against the folder by save), `about` the about page's poem and its author, `letter.poem` the letter's text
// (its file, written by save).
export function applyChanges(catalog: Catalog, body: unknown): { touched: string[]; reorders: Reorder[]; letterPoem: { collection: string; text: string } | null } {
  const top = keysOnly(body, ['collections', 'order', 'polaroids', 'about', 'letter'], 'cambios');
  const { collections } = top;
  if (!Array.isArray(collections)) return fail('cambios: falta la lista de colecciones');
  const touched: string[] = [];
  const reorders: Reorder[] = [];
  let letterPoem: { collection: string; text: string } | null = null;
  if ('order' in top) {
    const photobooks = catalog.collections.filter((item) => rank(item) === 0);
    const order = permutation(top.order, photobooks.map((item) => item.id), 'orden de colecciones (los fotolibros; la carta y el marco van siempre al final)');
    catalog.collections = rowOrder([...order.map((cid) => photobooks.find((item) => item.id === cid)!), ...catalog.collections.filter((item) => rank(item) !== 0)]);
  }
  if ('polaroids' in top) {
    const change = keysOnly(top.polaroids, ['open', 'hidden'], 'polaroids');
    const polaroids = (catalog.polaroids ??= {});
    if ('open' in change) {
      if (typeof change.open !== 'boolean') fail('polaroids: open debe ser true o false');
      polaroids.open = change.open as boolean;
    }
    if ('hidden' in change) {
      const hidden = change.hidden;
      if (!Array.isArray(hidden) || new Set(hidden).size !== hidden.length || !hidden.every((item) => typeof item === 'string' && POLAROID_ID.test(item) && item === item.toLowerCase())) fail('polaroids: hidden debe ser una lista de ids (año-nombre) sin repetir');
      polaroids.hidden = [...(hidden as string[])].sort();
    }
  }
  if ('about' in top) {
    const change = keysOnly(top.about, ['poem', 'poemAuthor'], 'sobre mí');
    const about = catalog.about ?? fail('collection.json: no tiene la página «sobre mí» (about)', 500);
    if ('poemAuthor' in change) about.poemAuthor = plain(change.poemAuthor, 'autor del poema', LIMITS.poemAuthor, true);
    if ('poem' in change) {
      const lines = change.poem;
      if (!Array.isArray(lines) || !lines.length || lines.length > LIMITS.poemLines) fail(`poema: de 1 a ${LIMITS.poemLines} versos`);
      about.poem = (lines as unknown[]).map((line, i) => plain(line, `poema, verso ${i + 1}`, LIMITS.poemLine, true));
    }
  }
  if ('letter' in top) {
    const change = keysOnly(top.letter, ['poem'], 'carta');
    const letter = catalog.collections.find((item) => item.kind === 'letter') ?? fail('No hay carta en collection.json', 404);
    if ('poem' in change) letterPoem = { collection: letter.id, text: introText(change.poem, 'poema de la carta', LIMITS.poem) };
  }
  for (const raw of collections) {
    const change = keysOnly(raw, ['id', 'title', 'year', 'soon', 'intro', 'photos', 'artistOrder', 'photoOrder'], 'colección');
    const collection = catalog.collections.find((item) => item.id === id(change.id, 'colección')) ?? fail(`colección ${String(change.id)}: no existe`, 404);
    if ('title' in change) collection.title = plain(change.title, 'título', LIMITS.title, true);
    if ('year' in change) collection.year = plain(change.year, 'subtítulo', LIMITS.year);
    if ('soon' in change) {
      if (typeof change.soon !== 'boolean') fail('próximamente: debe ser true o false');
      if (collection.kind === 'about-frame') fail('El marco (sobre mí) no se bloquea');
      if (change.soon) collection.soon = true; else delete collection.soon;
    }
    // The intro's text, its photo's framing (S2 of odd/tasks/site-tweaks-2.md) and its photo's caption, each optional.
    if ('intro' in change) {
      const edit = keysOnly(change.intro, ['text', 'caption', 'focus', 'crop'], 'entrada');
      const intro = collection.intro && typeof collection.intro === 'object' ? collection.intro : fail(`${collection.id}: no tiene página de entrada (intro)`);
      if ('text' in edit) intro.text = introText(edit.text);
      if ('caption' in edit) {
        const caption = edit.caption === null ? '' : plain(edit.caption, 'pie de foto', LIMITS.caption);
        if (caption) intro.caption = caption; else delete intro.caption;
      }
      for (const field of ['focus', 'crop'] as const) {
        if (!(field in edit)) continue;
        const value = field === 'focus' ? focusOf(edit.focus) : cropOf(edit.crop);
        if (value) intro[field] = value; else delete intro[field];
      }
    }
    const photos = change.photos ?? [];
    if (!Array.isArray(photos)) fail('fotos: se esperaba una lista');
    for (const rawPhoto of photos as unknown[]) {
      const edit = keysOnly(rawPhoto, ['artist', 'file', 'hidden', 'caption', 'focus', 'crop'], 'foto');
      const artist = collection.artists?.find((item) => item.id === id(edit.artist, 'artista')) ?? fail(`artista ${String(edit.artist)}: no existe en ${collection.id}`, 404);
      const photo = typeof edit.file === 'string' ? artist.photos.find((item) => item.file === edit.file) : undefined;
      if (!photo) return fail(`foto ${String(edit.file)}: no existe en ${artist.id}`, 404);
      if ('hidden' in edit) {
        if (typeof edit.hidden !== 'boolean') fail('oculta: debe ser true o false');
        if (edit.hidden) photo.hidden = true; else delete photo.hidden;
      }
      if ('caption' in edit) {
        const caption = edit.caption === null ? '' : plain(edit.caption, 'pie de foto', LIMITS.caption);
        if (caption) photo.caption = caption; else delete photo.caption;
      }
      for (const field of ['focus', 'crop'] as const) {
        if (!(field in edit)) continue;
        const value = field === 'focus' ? focusOf(edit.focus) : cropOf(edit.crop);
        if (value) photo[field] = value; else delete photo[field];
      }
    }
    // Artists: their order in collection.json is the photobook's (the site's artist list sorts by name).
    if ('artistOrder' in change) {
      const artists = collection.artists ?? [];
      const order = permutation(change.artistOrder, artists.map((artist) => artist.id), 'orden de artistas');
      collection.artists = order.map((artistId) => artists.find((artist) => artist.id === artistId)!);
    }
    const orders = change.photoOrder ?? [];
    if (!Array.isArray(orders)) fail('orden de fotos: se esperaba una lista');
    for (const rawOrder of orders as unknown[]) {
      const order = keysOnly(rawOrder, ['artist', 'files'], 'orden de fotos');
      const artist = collection.artists?.find((item) => item.id === id(order.artist, 'artista')) ?? fail(`artista ${String(order.artist)}: no existe en ${collection.id}`, 404);
      if (reorders.some((item) => item.collection === collection.id && item.artist === artist.id)) fail(`orden de fotos: ${artist.id} dos veces`);
      if (artist.photos.some((photo) => !photo.file)) fail(`${artist.id}: tiene páginas hechas a mano; no se puede reordenar aquí`);
      reorders.push({ collection: collection.id, artist: artist.id, files: permutation(order.files, artist.photos.map((photo) => photo.file!), `orden de fotos de ${artist.id}`) });
    }
    touched.push(collection.id);
  }
  return { touched, reorders, letterPoem };
}

// The renames that give an artist's originals the order `files` (their stems): NN from 01 (wider if
// there are 100 or more), the rest of each name kept. Pure; null when the folder's originals are not
// exactly those files.
export function renumberPlan(names: string[], files: string[]) {
  const originals = names.filter((name) => ORIGINAL.test(name) && !name.startsWith('.'));
  const byStem = new Map(originals.map((name) => [name.replace(/\.[^.]+$/, ''), name]));
  if (byStem.size !== originals.length || byStem.size !== files.length || !files.every((file) => byStem.has(file))) return null;
  const width = Math.max(2, String(files.length).length);
  return files.map((file, i) => {
    const from = byStem.get(file)!;
    const to = `${String(i + 1).padStart(width, '0')}-${from.replace(/^\d+-/, '')}`;
    return { file, from, to, stem: to.replace(/\.[^.]+$/, '') };
  });
}

// What must hold before collection.json is written.
function validateCatalog(catalog: Catalog) {
  if (!Array.isArray(catalog.collections) || !catalog.collections.length) fail('collection.json: sin colecciones', 500);
  const ids = new Set<string>();
  for (const collection of catalog.collections) {
    if (typeof collection.id !== 'string' || ids.has(collection.id)) fail(`collection.json: id repetido o vacío (${collection.id})`, 500);
    ids.add(collection.id);
    if (typeof collection.title !== 'string' || !collection.title.trim()) fail(`collection.json: ${collection.id} sin título`, 500);
    for (const artist of collection.artists ?? []) {
      if (!ID.test(artist.id) || typeof artist.name !== 'string' || !artist.name.trim() || !Array.isArray(artist.photos)) fail(`collection.json: artista ${artist.id} no válido`, 500);
    }
  }
}

// GPS and the EXIF fields that name a person or a camera, in an image's EXIF (and GPS in its XMP).
const PERSONAL: Record<number, string> = { 0x013b: 'Artist', 0x9c9d: 'XPAuthor', 0xa430: 'CameraOwnerName', 0xa431: 'BodySerialNumber', 0xa435: 'LensSerialNumber' };
export function privateMetadata(exif?: Buffer, xmp?: Buffer): string[] {
  const found = new Set<string>();
  if (exif && exif.length > 14) {
    const t = exif.toString('latin1', 0, 6) === 'Exif\0\0' ? 6 : 0;
    const le = exif.toString('latin1', t, t + 2) === 'II';
    const u16 = (o: number) => (le ? exif.readUInt16LE(t + o) : exif.readUInt16BE(t + o));
    const u32 = (o: number) => (le ? exif.readUInt32LE(t + o) : exif.readUInt32BE(t + o));
    const seen = new Set<number>();
    const ifd = (offset: number, gps: boolean) => {
      if (seen.has(offset)) return;
      seen.add(offset);
      for (let i = 0, n = u16(offset); i < n; i++) {
        const entry = offset + 2 + 12 * i;
        const tag = u16(entry);
        if (gps) { if (tag >= 1 && tag <= 4) found.add('GPS'); }
        else if (tag === 0x8825) ifd(u32(entry + 8), true);
        else if (tag === 0x8769) ifd(u32(entry + 8), false);
        else if (PERSONAL[tag] && u32(entry + 4) > 1) found.add(PERSONAL[tag]); // more than an empty string's NUL
      }
    };
    try { ifd(u32(4), false); } catch { /* a truncated EXIF block: what was read stands */ }
  }
  if (xmp && /GPS(Latitude|Longitude)/.test(xmp.toString('utf8'))) found.add('GPS');
  return [...found];
}

// GitHub Actions runs for a commit as one state: a failed run fails it, any unfinished one is the
// progress, and all done (success, skipped or neutral) is success; none yet is `waiting`.
type Run = { status: string; conclusion: string | null; url: string };
export function deployState(runs: Run[]): { state: 'waiting' | 'queued' | 'in_progress' | 'success' | 'failure'; url: string | null } {
  if (!runs.length) return { state: 'waiting', url: null };
  const failed = runs.find((run) => run.status === 'completed' && !['success', 'skipped', 'neutral'].includes(run.conclusion ?? ''));
  if (failed) return { state: 'failure', url: failed.url };
  const running = runs.find((run) => run.status !== 'completed');
  if (running) return { state: running.status === 'in_progress' ? 'in_progress' : 'queued', url: running.url };
  return { state: 'success', url: runs[0].url };
}

// The Polaroids folder's scan is the site's own (vite.config.ts, scanPolaroids), handed in so both read the same names.
export function cms(options: { scanPolaroids: (warn: (message: string) => void, dir: string) => PolaroidFile[] }): Plugin {
  return {
    name: 'cms',
    apply: 'serve',
    configureServer(server) {
      const root = path.resolve(process.env.CMS_ROOT || server.config.root);
      const jsonPath = path.join(root, CONTENT, 'collection.json');
      const sourceDir = path.join(root, 'source', 'collections');
      const publicDir = path.join(root, CONTENT);
      const polaroidsDir = path.join(root, 'public', 'polaroids');
      const rejectedDir = path.join(root, 'source', '.cms-rejected');
      // R4-003: every rename of a renumbering is written here before it is made (and its undo too), so a
      // crash halfway can be put back: on startup, or with «Recuperar nombres»; nothing else saves meanwhile.
      const journalPath = path.join(sourceDir, '.cms-reorder-journal.json');
      let busy = false;
      // Collections with uploads whose pages and photo lists Guardar has not regenerated yet, and those
      // uploads (source/collections/… paths, for «Descartar subida»).
      // shortcut: kept in memory, so a dev-server restart forgets it; derive it from source/ if that ever bites.
      const pending = new Map<string, Set<string>>();
      const exists = (file: string) => stat(file).then(() => true, () => false);

      server.httpServer?.once('listening', () => {
        const address = server.httpServer?.address();
        if (address && typeof address === 'object') server.config.logger.info(`  ➜  CMS:     http://127.0.0.1:${address.port}/admin/${process.env.CMS_ROOT ? ` (datos en ${root})` : ''}`);
      });

      const readCatalog = async () => {
        const text = await readFile(jsonPath, 'utf8');
        return { text, catalog: JSON.parse(text) as Catalog };
      };
      // In the generator's format (2 spaces, a final newline), through a temporary file and a rename so
      // a crash never leaves half a file. The temporary file is outside public/collections, so Publicar
      // can never commit a leftover, and is removed if the write fails.
      const writeCatalog = async (catalog: Catalog) => {
        validateCatalog(catalog);
        // R3-003: the site sorts the row itself (photobooks, letter, frame); written in that order, a hand-made one too.
        catalog.collections = rowOrder(catalog.collections);
        const temp = path.join(root, `.cms-collection.json.${process.pid}.tmp`);
        try {
          await writeFile(temp, `${JSON.stringify(catalog, null, 2)}\n`);
          await rename(temp, jsonPath);
        } catch (error) {
          await rm(temp, { force: true }).catch(() => {});
          throw error;
        }
      };
      // Any other file the panel writes (the letter's text, the about photo), the same way; the temporary file in
      // source/, which git ignores.
      const writeAtomic = async (file: string, body: string | Buffer) => {
        const temp = path.join(root, 'source', `.cms-${path.basename(file)}.${process.pid}.tmp`);
        try {
          await mkdir(path.dirname(temp), { recursive: true });
          await writeFile(temp, body);
          await rename(temp, file);
        } catch (error) {
          await rm(temp, { force: true }).catch(() => {});
          throw error;
        }
      };
      // The letter's text file (its `poem`, a .txt inside its folder).
      const letterFile = (catalog: Catalog, collectionId: string) => {
        const letter = catalog.collections.find((item) => item.id === collectionId);
        if (typeof letter?.poem !== 'string') return fail('La carta no tiene archivo de poema (poem)', 500);
        const folder = path.join(publicDir, collectionId);
        const file = path.resolve(folder, letter.poem);
        if (!file.startsWith(folder + path.sep) || !file.endsWith('.txt')) fail('poem: debe ser un .txt dentro de la carpeta de la carta', 500);
        return file;
      };
      // A photo's original in source/collections/<collection>/<artist>/, by its stem (the entry's file), and
      // its size upright, as the generator measures it.
      async function original(collection: string, artist: string, file: string) {
        const dir = path.join(sourceDir, collection, artist);
        const name = (await readdir(dir).catch(() => [] as string[])).find((item) => ORIGINAL.test(item) && item.replace(/\.[^.]+$/, '') === file);
        if (!name) return fail(`${collection}/${artist}/${file}: no está su original en source/collections (en este equipo)`, 404);
        return sized(path.join(dir, name));
      }
      const sized = async (file: string) => {
        const sharp = (await import('sharp')).default;
        const meta = await sharp(file).metadata();
        const { width, height } = (meta as { autoOrient?: { width: number; height: number } }).autoOrient ?? meta;
        return { path: file, width: width ?? 0, height: height ?? 0 };
      };
      // A collection's intro photo, source/collections/<collection>/<intro.photo>.<ext> beside the artists' folders
      // (the generator's lookup); null when it is not on this machine.
      const isImage = (name: string) => UPLOAD_EXT.test(path.extname(name).slice(1).toLowerCase());
      async function introFile(collection: Collection) {
        const stem = collection.intro?.photo, dir = path.join(sourceDir, collection.id);
        const name = (await readdir(dir).catch(() => [] as string[])).find((item) => isImage(item) && item.replace(/\.[^.]+$/, '') === stem);
        return name ? path.join(dir, name) : null;
      }
      async function introOriginal(collection: Collection) {
        const file = await introFile(collection);
        return file ? sized(file) : fail(`${collection.id}: no está la foto de entrada en source/collections (en este equipo)`, 404);
      }
      const cropInside = (crop: number[] | null | undefined, size: { width: number; height: number }, what: string) => {
        if (crop && (crop[0] + crop[2] > size.width || crop[1] + crop[3] > size.height)) fail(`encuadre de ${what}: el recorte se sale de la foto (${size.width} × ${size.height})`);
      };
      // What «Encuadre» frames: a photo (collection, artist, file) or, with intro: true, a collection's intro photo.
      async function frameTarget(catalog: Catalog, body: Record<string, unknown>) {
        if (body.intro === undefined) {
          const { collection, artist, photo, file } = findPhoto(catalog, body);
          return { entry: photo as Photo | Intro, source: await original(collection.id, artist.id, file), what: file };
        }
        if (body.intro !== true || body.artist !== undefined || body.file !== undefined) fail('encuadre: intro debe ser true, sin artista ni foto');
        const collection = catalog.collections.find((item) => item.id === id(body.collection, 'colección')) ?? fail('colección: no existe', 404);
        const intro = collection.intro && typeof collection.intro === 'object' ? collection.intro : fail(`${collection.id}: no tiene página de entrada (intro)`, 404);
        return { entry: intro as Photo | Intro, source: await introOriginal(collection), what: 'la foto de entrada' };
      }
      // A photo entry named by collection, artist and file, from the request.
      const findPhoto = (catalog: Catalog, body: Record<string, unknown>) => {
        const collection = catalog.collections.find((item) => item.id === id(body.collection, 'colección')) ?? fail('colección: no existe', 404);
        const artist = collection.artists?.find((item) => item.id === id(body.artist, 'artista')) ?? fail('artista: no existe', 404);
        const photo = artist.photos.find((item) => typeof body.file === 'string' && item.file === body.file) ?? fail('foto: no existe', 404);
        return { collection, artist, photo, file: photo.file! };
      };

      // The journal: the renumbering's planned photo lists (to tell a finished save from an interrupted one)
      // and every rename, appended before it is made.
      type Journal = { plans: { collection: string; artist: string; after: string[] }[]; moves: { dir: string; from: string; to: string }[] };
      let journal: Journal | null = null;
      // Through a temporary file and a rename, so a crash never leaves half a journal.
      const writeJournal = () => writeAtomic(journalPath, JSON.stringify(journal));
      // 'corrupt': there but unreadable (an older panel wrote it in place and was cut off).
      const readJournal = async (): Promise<Journal | 'corrupt' | null> => {
        const text = await readFile(journalPath, 'utf8').catch(() => null);
        if (text === null) return null;
        try {
          const saved = JSON.parse(text) as Journal;
          if (Array.isArray(saved?.plans) && Array.isArray(saved?.moves)) return saved;
        } catch { /* corrupt, below */ }
        return 'corrupt';
      };
      // A rename recorded first, in the folder of source/collections it names.
      async function journalMove(dir: string, from: string, to: string) {
        journal!.moves.push({ dir: path.relative(sourceDir, dir).split(path.sep).join('/'), from, to });
        await writeJournal();
        await rename(path.join(dir, from), path.join(dir, to));
      }
      // Temporary names left in the originals' folders (.cms-reorder-*), for the panel to show.
      async function strays() {
        const names = await readdir(sourceDir, { recursive: true }).catch(() => [] as string[]);
        return names.map((name) => name.split(path.sep).join('/')).filter((name) => /(^|\/)\.cms-reorder-[^/]*\.tmp$/.test(name)).map((name) => `source/collections/${name}`);
      }
      // Puts an interrupted renumbering back: if collection.json already has the planned lists the save
      // finished and only the journal goes; otherwise every recorded rename is undone, newest first (a rename
      // that never happened, or was already undone, is skipped). Returns what it could not put back.
      // R4-003: an unreadable journal falls back to the temporary names, which carry the original's name
      // (.cms-reorder-<pid>-<n>-<original>.tmp): each is put back, and the journal set aside, saying what is unknown.
      async function recover(): Promise<{ restored: number; failed: string[]; warning?: string }> {
        const saved = await readJournal();
        if (!saved) return { restored: 0, failed: [] as string[] };
        if (saved === 'corrupt') {
          const failed: string[] = [];
          let restored = 0;
          for (const stray of await strays()) {
            const file = path.join(root, stray);
            const name = /^\.cms-reorder-\d+-\d+-(.+)\.tmp$/.exec(path.basename(file))?.[1];
            if (!name || (await exists(path.join(path.dirname(file), name)))) { failed.push(`${stray} (${name ? `ya existe ${name}` : 'no lleva el nombre original'})`); continue; }
            await rename(file, path.join(path.dirname(file), name)).then(() => restored++, (error: Error) => failed.push(`${stray} → ${name} (${error.message})`));
          }
          if (failed.length) return { restored, failed };
          const aside = journalPath.replace(/\.json$/, `.ilegible-${Date.now()}.json`);
          await rename(journalPath, aside);
          return { restored, failed, warning: `El diario de la renumeración estaba ilegible (apartado como source/collections/${path.basename(aside)}): se ${restored === 1 ? 'devolvió 1 nombre' : `devolvieron ${restored} nombres`} desde los nombres temporales. Los renombrados que ya se habían completado no constan en él: revisa los números de esas carpetas antes de reordenar.` };
        }
        const { catalog } = await readCatalog();
        const finished = saved.plans.every((plan) => {
          const files = catalog.collections.find((c) => c.id === plan.collection)?.artists?.find((a) => a.id === plan.artist)?.photos.map((p) => p.file);
          return JSON.stringify(files) === JSON.stringify(plan.after);
        });
        const failed: string[] = [];
        let restored = 0;
        if (!finished) {
          for (const move of [...saved.moves].reverse()) {
            const dir = path.join(sourceDir, move.dir);
            if (!path.resolve(dir).startsWith(sourceDir + path.sep)) { failed.push(`${move.dir}: ruta no válida`); continue; }
            const [from, to] = [path.join(dir, move.from), path.join(dir, move.to)];
            if (!(await exists(to)) || (await exists(from))) continue;
            await rename(to, from).then(() => restored++, (error: Error) => failed.push(`source/collections/${move.dir}/${move.to} → ${move.from} (${error.message})`));
          }
        }
        if (!failed.length) await rm(journalPath, { force: true });
        return { restored, failed };
      }
      // Anything left of an interrupted renumbering blocks every change until it is recovered.
      async function recovery() {
        const [saved, left] = await Promise.all([exists(journalPath), strays()]);
        return saved || left.length ? { journal: saved, strays: left } : null;
      }
      void recover().then(({ restored, failed, warning }) => {
        if (warning) server.config.logger.warn(`CMS: ${warning}`);
        else if (restored) server.config.logger.warn(`CMS: renumeración interrumpida recuperada (${restored} nombres devueltos)`);
        if (failed.length) server.config.logger.error(`CMS: no se pudo recuperar la renumeración: ${failed.join('; ')}`);
      }, (error: Error) => server.config.logger.error(`CMS: recuperación: ${error.message}`));

      // Renames an artist's originals into the order given, in two phases through temporary names (dot
      // names the generator ignores) so no name collides, each recorded in the journal first; on a failure
      // every rename done is undone (each tried, the failures collected); returns the stems renamed
      // (old → new) and how to undo it all for a later failure, which returns the renames it could not undo.
      let renames = 0;
      let undoRenames = 0;
      async function renumber({ collection, artist, files }: Reorder) {
        const dir = path.join(sourceDir, collection, artist);
        const plan = renumberPlan(await readdir(dir).catch(() => [] as string[]), files);
        if (!plan) return fail(`${collection}/${artist}: los originales de la carpeta no coinciden con collection.json; pulsa Guardar sin reordenar y vuelve a intentarlo`, 409);
        const steps = plan.filter((step) => step.from !== step.to);
        journal!.plans.push({ collection, artist, after: plan.map((step) => step.stem) });
        await writeJournal();
        const done: [string, string][] = [];
        const move = async (from: string, to: string) => {
          if (++renames > failRenameAfter()) throw new Error('fallo de prueba (CMS_FAIL_RENAME_AFTER)');
          await journalMove(dir, from, to);
          done.push([from, to]);
        };
        const undo = async () => {
          const failed: string[] = [];
          for (const [from, to] of done.reverse()) {
            await (failUndo(++undoRenames) ? Promise.reject(new Error('fallo de prueba (CMS_FAIL_UNDO)')) : journalMove(dir, to, from))
              .catch((error: Error) => failed.push(`source/collections/${collection}/${artist}/${to} → ${from} (${error.message})`));
          }
          done.length = 0;
          return failed;
        };
        try {
          // The original's name inside, so a lost journal can still put it back (recover).
          const temp = (i: number) => `.cms-reorder-${process.pid}-${i}-${steps[i].from}.tmp`;
          for (const [i, step] of steps.entries()) await move(step.from, temp(i));
          for (const [i, step] of steps.entries()) {
            if (await exists(path.join(dir, step.to))) throw new Error(`ya existe ${step.to}`);
            await move(temp(i), step.to);
          }
        } catch (error) {
          throw Object.assign(new HttpError(500, `No se pudo renumerar ${collection}/${artist} (${error instanceof Error ? error.message : String(error)}).`), { undoFailures: await undo() });
        }
        return { stems: new Map(steps.map((step) => [step.file, step.stem])), undo };
      }

      const hasSource = (collection: string) => stat(path.join(sourceDir, collection)).then((s) => s.isDirectory(), () => false);
      // A subprocess, settled once on close or error. Past `ms` its output is cut off (a grandchild holding
      // the pipes can't write into a finished response), it gets SIGTERM, SIGKILL after a grace period, and
      // the promise settles when it has exited (or after a second grace, if even SIGKILL is not seen), so
      // the busy flag is freed only once it is gone.
      const runProcess = (command: string, args: string[], ms: number, onOutput: (text: string, isError: boolean) => void, input?: string) =>
        new Promise<{ code: number; timedOut: boolean; error?: string }>((resolve) => {
          const child = spawn(command, args, { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
          // A child that exits without reading it must not crash the server (EPIPE).
          child.stdin.on('error', () => {});
          if (input !== undefined) child.stdin.end(input);
          let settled = false;
          let timedOut = false;
          let exited = false;
          const timers: ReturnType<typeof setTimeout>[] = [];
          const detach = () => { child.stdout.removeAllListeners('data').destroy(); child.stderr.removeAllListeners('data').destroy(); };
          const finish = (result: { code: number; timedOut: boolean; error?: string }) => {
            if (settled) return;
            settled = true;
            for (const timer of timers) clearTimeout(timer);
            detach();
            resolve(result);
          };
          timers.push(setTimeout(() => {
            timedOut = true;
            detach();
            if (exited) return finish({ code: -1, timedOut });
            child.kill('SIGTERM');
            timers.push(setTimeout(() => {
              child.kill('SIGKILL');
              timers.push(setTimeout(() => finish({ code: -1, timedOut, error: 'el proceso no terminó ni con SIGKILL' }), killGrace()));
            }, killGrace()));
          }, ms));
          child.stdout.setEncoding('utf8').on('data', (text: string) => { if (!settled) onOutput(text, false); });
          child.stderr.setEncoding('utf8').on('data', (text: string) => { if (!settled) onOutput(text, true); });
          child.on('error', (error) => finish({ code: -1, timedOut, error: error.message }));
          // Exit, not close, once timed out: a grandchild can hold the pipes open, so close may never come.
          child.on('exit', () => { exited = true; if (timedOut) finish({ code: -1, timedOut }); });
          child.on('close', (code) => finish({ code: timedOut ? -1 : code ?? -1, timedOut }));
        });
      // `input` goes to git's stdin (the paths of --pathspec-from-file=-); `stdout` alone is for parsing.
      const gitWith = async (args: string[], input?: string) => {
        let stdout = '';
        let stderr = '';
        const ms = gitTimeout();
        const result = await runProcess('git', ['-c', 'core.quotepath=false', ...args], ms, (text, isError) => { if (isError) stderr += text; else stdout += text; }, input);
        if (result.error) stderr += `\n${result.error}`;
        if (result.timedOut) stderr += `\ngit ${args[0]}: sin respuesta en ${ms / 1000} s; cancelado.`;
        return { code: result.code, out: `${stdout}${stderr}`.trimEnd(), stdout }; // not trimStart: porcelain's first column can be a space
      };
      const git = (...args: string[]) => gitWith(args);
      const readBody = (request: IncomingMessage, max: number) => new Promise<Buffer>((resolve, reject) => {
        if (Number(request.headers['content-length'] ?? 0) > max) return reject(new HttpError(413, `Archivo demasiado grande (máx. ${Math.round(max / 1048576)} MB)`));
        const chunks: Buffer[] = [];
        let size = 0;
        request.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > max) { reject(new HttpError(413, `Archivo demasiado grande (máx. ${Math.round(max / 1048576)} MB)`)); request.destroy(); } else chunks.push(chunk);
        });
        request.on('end', () => resolve(Buffer.concat(chunks)));
        request.on('error', reject);
      });
      const readJson = async (request: IncomingMessage) => {
        if (!request.headers['content-type']?.startsWith('application/json')) fail('Se esperaba JSON', 415);
        try { return JSON.parse((await readBody(request, 1 << 20)).toString('utf8')) as unknown; } catch (error) { throw error instanceof HttpError ? error : new HttpError(400, 'JSON no válido'); }
      };
      const send = (response: ServerResponse, status: number, body: unknown) => {
        response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify(body));
      };

      // A file's URL for the panel, versioned by its time so a replaced file is fetched again; null if it is not there.
      const versioned = async (file: string, url: string) => {
        const time = await stat(file).then((s) => Math.round(s.mtimeMs), () => null);
        return time === null ? null : `${url}${url.includes('?') ? '&' : '?'}v=${time}`;
      };
      async function state() {
        const { catalog } = await readCatalog();
        const hidden = new Set(catalog.polaroids?.hidden ?? []);
        const misnamed: string[] = [];
        return {
          pagesUrl: PAGES_URL,
          maxUpload: MAX_UPLOAD,
          pending: [...pending.keys()],
          recovery: await recovery(),
          polaroids: {
            open: Boolean(catalog.polaroids?.open),
            files: await Promise.all(options.scanPolaroids((message) => misnamed.push(message), polaroidsDir).map(async (photo) => ({
              ...photo, hidden: hidden.has(photo.id), thumb: await versioned(path.join(polaroidsDir, photo.file), `/__cms/site-img?file=${encodeURIComponent(`polaroids/${photo.file}`)}`),
            }))),
            misnamed,
          },
          about: catalog.about ?? null,
          hero: await versioned(path.join(root, HERO[1]), '/__cms/site-img?file=images%2Fabout-hero.webp'),
          collections: await Promise.all(catalog.collections.map(async (collection) => ({
            id: collection.id, title: collection.title, year: collection.year ?? '', kind: collection.kind ?? 'photobook', soon: Boolean(collection.soon),
            hasSource: await hasSource(collection.id),
            cover: typeof collection.cover === 'string' ? await versioned(path.join(publicDir, collection.id, collection.cover), `/__cms/img/${collection.id}/${collection.cover}`) : null,
            photobookBack: typeof collection.photobookBack === 'string' ? await versioned(path.join(publicDir, collection.id, collection.photobookBack), `/__cms/img/${collection.id}/${collection.photobookBack}`) : null,
            poem: collection.kind === 'letter' && typeof collection.poem === 'string' ? await readFile(letterFile(catalog, collection.id), 'utf8').then((text) => text.replace(/\r\n?/g, '\n').trim(), () => '') : null,
            // thumb: the text page (intro-l), photo: the photo page (intro-r), as generated.
            intro: collection.intro && typeof collection.intro === 'object' ? {
              text: collection.intro.text ?? '', caption: collection.intro.caption ?? '', file: collection.intro.photo ?? null, thumb: await introPage(collection, collection.intro.left), photo: await introPage(collection, collection.intro.right),
              focus: collection.intro.focus ?? null, crop: collection.intro.crop ?? null, hasPhoto: (await introFile(collection)) !== null,
            } : null,
            artists: await Promise.all((collection.artists ?? []).map(async (artist) => ({
              id: artist.id, name: artist.name,
              photos: await Promise.all(artist.photos.map(async (photo) => ({
                file: photo.file ?? null, caption: photo.caption ?? '', hidden: Boolean(photo.hidden), focus: photo.focus ?? null, crop: photo.crop ?? null,
                // A hidden photo's pages may not exist (the generator does not draw them).
                thumb: photo.right && (!photo.hidden || (await exists(path.join(publicDir, collection.id, photo.right)))) ? `/__cms/img/${collection.id}/${photo.right}` : null,
              }))),
            }))),
          }))),
        };
      }

      // An intro page as generated, versioned by its time so a redrawn page is fetched again.
      const introPage = (collection: Collection, page: unknown) => (typeof page === 'string' ? versioned(path.join(publicDir, collection.id, page), `/__cms/img/${collection.id}/${page}`) : null);

      // The intro's text page drawn by the generator itself (this copy's scripts/build-photobook-pages.mjs),
      // without writing anything: how much of its 2:3 box the text fills, and a small picture of it.
      type Sheet = Promise<{ data: Buffer; info: { width: number; height: number; channels: 3 } }>;
      let generator: Promise<{
        loadFont: (file: string) => Promise<unknown>; introTextPage: (font: unknown, title: string, text: string) => Sheet; boxOn: (kind: string, side: string) => { top: number; height: number };
        composePage: (file: string, photo: object, font: unknown, side: string) => Sheet; LAYOUT: Record<'landscape' | 'portrait', { width: number; height: number }>;
      }> | null = null;
      let font: Promise<unknown> | null = null;
      async function measureIntro(title: string, text: string, picture: boolean) {
        const gen = await (generator ??= import(pathToFileURL(path.join(root, 'scripts', 'build-photobook-pages.mjs')).href));
        const box = gen.boxOn('portrait', 'l');
        let sheet;
        try {
          sheet = await gen.introTextPage(await (font ??= gen.loadFont(path.join(root, 'source', 'fonts', 'Archivo-Regular.ttf'))), title, text);
        } catch (error) {
          // The generator's own refusal, «… N of H px; shorten it».
          const size = /(\d+) of (\d+) px/.exec(error instanceof Error ? error.message : '');
          if (!size) throw error;
          return { ok: false as const, used: Number(size[1]), height: Number(size[2]) };
        }
        // The lowest row with ink (the text is #2B2B2B on #F5F4F0 paper).
        const { data, info } = sheet;
        const rowBytes = info.width * info.channels;
        let bottom = box.top;
        for (let y = info.height - 1; y > box.top && bottom === box.top; y--) {
          for (let x = y * rowBytes; x < (y + 1) * rowBytes; x += info.channels) if (data[x] < 200) { bottom = y; break; }
        }
        const sharp = (await import('sharp')).default;
        const image = picture ? `data:image/webp;base64,${(await sharp(data, { raw: info }).resize(560, 560).webp({ quality: 80 }).toBuffer()).toString('base64')}` : undefined;
        return { ok: true as const, used: bottom - box.top, height: box.height, image };
      }
      async function introPreview(request: IncomingMessage) {
        const body = keysOnly(await readJson(request), ['collection', 'title', 'text'], 'vista previa');
        const { catalog } = await readCatalog();
        const collection = catalog.collections.find((item) => item.id === id(body.collection, 'colección')) ?? fail('colección: no existe', 404);
        const title = body.title === undefined ? collection.title : plain(body.title, 'título', LIMITS.title);
        return measureIntro(title, introText(body.text), true);
      }

      // S14: a photo's page with the framing being edited, both sides (the box mirrors toward the spine),
      // drawn by the generator's own composePage without writing anything; with the original's size and
      // the boxes, so the panel can draw the box over the original.
      // R3-004: the framing reads the originals Guardar may be renaming, so it waits for no save: it refuses.
      const notWhileBusy = () => { if (busy) fail('Se está guardando: espera a que termine para ver el encuadre.', 409); };
      async function framePreview(request: IncomingMessage) {
        notWhileBusy();
        const body = keysOnly(await readJson(request), ['collection', 'artist', 'file', 'intro', 'focus', 'crop', 'caption'], 'vista previa');
        const { entry, source, what } = await frameTarget((await readCatalog()).catalog, body);
        const focus = body.focus === undefined ? entry.focus ?? null : focusOf(body.focus);
        const crop = body.crop === undefined ? entry.crop ?? null : cropOf(body.crop);
        const caption = body.caption === undefined ? entry.caption ?? '' : plain(body.caption, 'pie de foto', LIMITS.caption);
        cropInside(crop, source, what);
        const gen = await (generator ??= import(pathToFileURL(path.join(root, 'scripts', 'build-photobook-pages.mjs')).href));
        const fontLoaded = await (font ??= gen.loadFont(path.join(root, 'source', 'fonts', 'Archivo-Regular.ttf')));
        const sharp = (await import('sharp')).default;
        const framing = { caption, ...(focus ? { focus } : {}), ...(crop ? { crop } : {}) };
        const [l, r] = await Promise.all(['l', 'r'].map(async (side) => {
          const { data, info } = await gen.composePage(source.path, framing, fontLoaded, side);
          return `data:image/webp;base64,${(await sharp(data, { raw: info }).resize(480, 480).webp({ quality: 80 }).toBuffer()).toString('base64')}`;
        }));
        const box = (kind: 'landscape' | 'portrait') => [gen.LAYOUT[kind].width, gen.LAYOUT[kind].height];
        return { width: source.width, height: source.height, boxes: { landscape: box('landscape'), portrait: box('portrait') }, pages: { l, r } };
      }
      // The original, upright and at most 1600 px, for the framing view (originals can be 30 MB TIFFs).
      async function originalImage(query: URLSearchParams, response: ServerResponse) {
        notWhileBusy();
        const target = query.get('intro') === '1' ? { collection: query.get('collection'), intro: true } : { collection: query.get('collection'), artist: query.get('artist'), file: query.get('file') };
        const { source } = await frameTarget((await readCatalog()).catalog, target);
        const sharp = (await import('sharp')).default;
        const body = await sharp(source.path).rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
        response.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-cache' });
        response.end(body);
      }

      // The panel's thumbnails: the generated pages, only from public/collections/ and only images.
      async function image(rest: string, response: ServerResponse) {
        const file = path.resolve(publicDir, decodeURIComponent(rest));
        if (!file.startsWith(publicDir + path.sep) || !/\.(webp|avif|png|jpe?g)$/i.test(file)) fail('Ruta no válida', 403);
        const body = await readFile(file).catch(() => fail('No existe', 404));
        response.writeHead(200, { 'Content-Type': `image/${path.extname(file).slice(1).replace('jpg', 'jpeg')}`, 'Cache-Control': 'no-cache' });
        response.end(body);
      }

      // An image into source/collections/<collection>/<artist>/NN-<name>.<ext>, NN the next number; a new
      // artist (newArtist, a name) gets a folder from its slug and an entry in collection.json.
      async function upload(request: IncomingMessage, query: URLSearchParams) {
        const { catalog } = await readCatalog();
        const collection = catalog.collections.find((item) => item.id === id(query.get('collection'), 'colección')) ?? fail('colección: no existe', 404);
        if ((collection.kind ?? 'photobook') !== 'photobook') fail('Solo se pueden añadir imágenes a un fotolibro');
        const original = plain(query.get('filename') ?? '', 'archivo', 200, true);
        const ext = path.extname(original).slice(1).toLowerCase();
        if (!UPLOAD_EXT.test(ext)) fail('Formato no admitido: jpg, jpeg, png, tif, tiff o webp');
        const artists = (collection.artists ??= []);
        let artist: Artist;
        if (query.get('newArtist') !== null) {
          const name = plain(query.get('newArtist'), 'artista', LIMITS.artist, true);
          const folder = slug(name);
          if (!ID.test(folder)) fail('artista: el nombre necesita letras o números');
          const { exact, near } = matchArtist(name, artists);
          // The same name once normalised is that artist, never a second one.
          if (exact) artist = artists.find((item) => item.id === exact.id)!;
          else if (near.length && query.get('confirmNew') !== '1') return fail(`¿Querías decir ${near.map((item) => `«${item.name}»`).join(' o ')}?`, 409, { near });
          else artist = { id: folder, name, photos: [] };
        } else artist = artists.find((item) => item.id === id(query.get('artist'), 'artista')) ?? fail('artista: no existe', 404);
        const body = await readBody(request, MAX_UPLOAD);
        checkKind(body, ext);
        const dir = path.join(sourceDir, collection.id, artist.id);
        await mkdir(dir, { recursive: true });
        const numbers = (await readdir(dir)).map((name) => Number(name.match(ORIGINAL)?.[1] ?? 0));
        const next = String(Math.max(0, ...numbers) + 1).padStart(2, '0');
        const stem = original.slice(0, -ext.length - 1).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'foto';
        const name = `${next}-${stem}.${ext}`;
        await writeFile(path.join(dir, name), body, { flag: 'wx' });
        const saved = `source/collections/${collection.id}/${artist.id}/${name}`;
        if (!pending.has(collection.id)) pending.set(collection.id, new Set());
        pending.get(collection.id)!.add(saved);
        if (!artists.includes(artist)) { artists.push(artist); await writeCatalog(catalog); }
        return { saved, artist: { id: artist.id, name: artist.name } };
      }

      // «Cambiar foto de entrada» (S2 of odd/tasks/site-tweaks-2.md): the new photo saved as
      // source/collections/<id>/intro.<ext>, the one it replaces (and any other intro.*) moved to
      // source/.cms-rejected/<id>/ (kept, never deleted). Its framing was for the old photo, so it goes; the
      // collection is pending, so the next Guardar redraws the page (and «Descartar subida» can set it aside).
      async function uploadIntroPhoto(request: IncomingMessage, query: URLSearchParams) {
        const { catalog } = await readCatalog();
        const collection = catalog.collections.find((item) => item.id === id(query.get('collection'), 'colección')) ?? fail('colección: no existe', 404);
        const intro = collection.intro && typeof collection.intro === 'object' ? collection.intro : fail(`${collection.id}: no tiene página de entrada (intro)`);
        const filename = plain(query.get('filename') ?? '', 'archivo', 200, true);
        const ext = path.extname(filename).slice(1).toLowerCase();
        if (!UPLOAD_EXT.test(ext)) fail('Formato no admitido: jpg, jpeg, png, tif, tiff o webp');
        const body = await readBody(request, MAX_UPLOAD);
        checkKind(body, ext);
        const dir = path.join(sourceDir, collection.id);
        await mkdir(dir, { recursive: true });
        // Written first under a name the generator skips, so a failed write moves nothing.
        const temp = path.join(dir, `.cms-intro-${process.pid}.tmp`);
        await writeFile(temp, body);
        const moved: string[] = [];
        try {
          const stems = new Set(['intro', intro.photo]);
          for (const name of await readdir(dir)) {
            if (!isImage(name) || !stems.has(name.replace(/\.[^.]+$/, ''))) continue;
            let target = path.join(rejectedDir, collection.id, name);
            await mkdir(path.dirname(target), { recursive: true });
            if (await exists(target)) target = target.replace(/(\.[^.]+)$/, `-${Date.now()}$1`);
            await rename(path.join(dir, name), target);
            moved.push(path.relative(root, target).split(path.sep).join('/'));
          }
          await rename(temp, path.join(dir, `intro.${ext}`));
        } catch (error) {
          await rm(temp, { force: true }).catch(() => {});
          fail(`No se pudo guardar la foto de entrada (${error instanceof Error ? error.message : String(error)})${moved.length ? `; la anterior está en ${moved.join(', ')}` : ''}.`, 500);
        }
        intro.photo = 'intro';
        delete intro.focus;
        delete intro.crop;
        await writeCatalog(catalog);
        const saved = `source/collections/${collection.id}/intro.${ext}`;
        if (!pending.has(collection.id)) pending.set(collection.id, new Set());
        pending.get(collection.id)!.add(saved);
        return { saved, moved };
      }

      // S16 «Nueva colección»: a photobook entry at the position given among the photobooks (the letter and the
      // frame stay last), locked as «Próximamente» until the owner unlocks it, with its folder; written at once.
      async function createCollection(request: IncomingMessage) {
        const body = keysOnly(await readJson(request), ['id', 'title', 'year', 'position'], 'nueva colección');
        const { catalog } = await readCatalog();
        const collectionId = id(body.id, 'id de la colección');
        if (catalog.collections.some((item) => item.id === collectionId)) fail(`Ya hay una colección con el id ${collectionId}`, 409);
        const title = plain(body.title, 'título', LIMITS.title, true);
        const year = body.year === undefined ? '' : plain(body.year, 'subtítulo', LIMITS.year);
        const photobooks = catalog.collections.filter((item) => rank(item) === 0);
        const position = body.position ?? photobooks.length;
        if (typeof position !== 'number' || !Number.isInteger(position) || position < 0 || position > photobooks.length) fail(`posición: de 0 a ${photobooks.length}`);
        if ((await exists(path.join(publicDir, collectionId))) || (await exists(path.join(sourceDir, collectionId)))) fail(`Ya hay una carpeta ${collectionId} en public/collections o source/collections`, 409);
        // Like the collections still to come (collection.json): the stand-in colours, four pages, no artwork yet
        // (the scene draws its own until a cover is uploaded).
        photobooks.splice(position as number, 0, { id: collectionId, title, year, kind: 'photobook', color: '#efece5', accent: '#26231f', soon: true, photobookPageCount: 4, artists: [] });
        catalog.collections = rowOrder([...photobooks, ...catalog.collections.filter((item) => rank(item) !== 0)]);
        await mkdir(path.join(publicDir, collectionId), { recursive: true });
        await writeCatalog(catalog);
        return { id: collectionId, position };
      }

      // S16: a photobook's cover or back page, a jpg or png saved in its folder and converted by
      // scripts/optimize-images.mjs (AVIF and WebP at the drawn size, the cover's small copy, collection.json's
      // paths). The files it replaces are put aside in source/ first (the small copy is only made when
      // missing) and put back, with collection.json, if the script fails.
      async function uploadCover(request: IncomingMessage, query: URLSearchParams) {
        const { catalog } = await readCatalog();
        const collection = catalog.collections.find((item) => item.id === id(query.get('collection'), 'colección')) ?? fail('colección: no existe', 404);
        if ((collection.kind ?? 'photobook') !== 'photobook') fail('Solo un fotolibro tiene portada y contraportada');
        const kind = query.get('kind');
        if (kind !== 'cover' && kind !== 'photobookBack') return fail('tipo: cover o photobookBack');
        const filename = plain(query.get('filename') ?? '', 'archivo', 200, true);
        const ext = path.extname(filename).slice(1).toLowerCase();
        if (!/^(jpe?g|png)$/.test(ext)) fail('Formato no admitido: jpg o png (scripts/optimize-images.mjs los convierte)');
        const body = await readBody(request, MAX_UPLOAD);
        checkKind(body, ext);
        const folder = path.join(publicDir, collection.id);
        await mkdir(folder, { recursive: true });
        const stem = kind === 'cover' ? 'cover' : 'photobook-back';
        const source = path.join(folder, `${stem}.${ext.replace('jpeg', 'jpg')}`);
        const aside = (kind === 'cover' ? ['cover', 'cover-small'] : ['photobook-back']).flatMap((name) => ['avif', 'webp'].map((format) => `${name}.${format}`));
        const asideDir = path.join(root, 'source', `.cms-old-${collection.id}`);
        const moved: string[] = [];
        const before = { [kind]: collection[kind], coverSmall: collection.coverSmall };
        let log = '';
        try {
          await mkdir(asideDir, { recursive: true });
          for (const name of aside) if (await exists(path.join(folder, name))) { await rename(path.join(folder, name), path.join(asideDir, name)); moved.push(name); }
          await writeFile(source, body);
          collection[kind] = path.basename(source);
          await writeCatalog(catalog);
          const result = await runProcess(process.versions.bun ? process.execPath : 'bun', [path.join(root, 'scripts', 'optimize-images.mjs'), collection.id], generatorTimeout(), (text) => { log += text; });
          if (result.code !== 0) fail(`scripts/optimize-images.mjs falló (${result.timedOut ? 'sin respuesta; cancelado' : result.error ?? log.trim().split('\n').at(-1) ?? `código ${result.code}`}); la ${kind === 'cover' ? 'portada' : 'contraportada'} queda como estaba.`, 500, { log });
        } catch (error) {
          await rm(source, { force: true });
          const kept: string[] = [];
          for (const name of moved) {
            await rm(path.join(folder, name), { force: true }).then(() => rename(path.join(asideDir, name), path.join(folder, name))).catch(() => kept.push(name));
          }
          const fresh = (await readCatalog()).catalog;
          const entry = fresh.collections.find((item) => item.id === collection.id);
          if (entry) for (const [key, value] of Object.entries(before)) { if (value === undefined) delete entry[key]; else entry[key] = value; }
          await writeCatalog(fresh);
          // Only once every old file is back: otherwise they stay there, named.
          if (!kept.length) await rm(asideDir, { recursive: true, force: true });
          else fail(`${error instanceof Error ? error.message : String(error)} No se pudieron devolver ${kept.join(', ')}: están en ${path.relative(root, asideDir)}.`, 500);
          throw error;
        }
        await rm(asideDir, { recursive: true, force: true });
        // The script removes the upload once converted, but on Windows sharp still held it open then; it is
        // our copy of it, already converted (and a .png would otherwise be published).
        await rm(source, { force: true });
        const entry = (await readCatalog()).catalog.collections.find((item) => item.id === collection.id);
        return { log, [kind]: entry?.[kind] ?? null, coverSmall: entry?.coverSmall ?? null };
      }

      // S17 Polaroids: a scan saved as public/polaroids/YYYY-name.<ext> (the site's own naming, vite.config.ts),
      // never over another photo with that year and name.
      async function uploadPolaroid(request: IncomingMessage, query: URLSearchParams) {
        const year = query.get('year') ?? '';
        if (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2100) fail('año: cuatro cifras, de 1900 a 2100');
        const name = plain(query.get('name') ?? '', 'nombre', LIMITS.artist, true);
        const words = name.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        const photoId = `${year}-${words.join('-')}`;
        if (!words.length || !POLAROID_ID.test(photoId)) fail('nombre: necesita letras o números');
        const filename = plain(query.get('filename') ?? '', 'archivo', 200, true);
        const ext = path.extname(filename).slice(1).toLowerCase();
        if (!POLAROID_EXT.includes(ext)) fail('Formato no admitido: jpg, png, webp o avif');
        if (options.scanPolaroids(() => {}, polaroidsDir).some((photo) => photo.id === photoId)) fail(`Ya hay una polaroid ${photoId}: elige otro nombre o quítala antes`, 409);
        const body = await readBody(request, MAX_UPLOAD);
        checkKind(body, ext);
        // R1-001: it is published, so re-encoded (upright first) in its own format at high quality: sharp keeps no
        // EXIF, GPS, XMP or ICC (converted to sRGB) unless asked.
        const sharp = (await import('sharp')).default;
        const image = sharp(body).rotate();
        const clean = await (ext === 'png' ? image.png() : ext === 'webp' ? image.webp({ quality: 95 }) : ext === 'avif' ? image.avif({ quality: 80 }) : image.jpeg({ quality: 95 })).toBuffer()
          .catch((error: Error) => fail(`No se puede leer la imagen (${error.message})`));
        await mkdir(polaroidsDir, { recursive: true });
        const file = `${photoId}.${ext.replace('jpeg', 'jpg')}`;
        await writeFile(path.join(polaroidsDir, file), clean, { flag: 'wx' });
        return { saved: `public/polaroids/${file}`, id: photoId };
      }

      // «Quitar»: the scan moves to source/.cms-rejected/polaroids/ (kept, never deleted) and leaves the hidden list.
      async function trashPolaroid(request: IncomingMessage) {
        const body = keysOnly(await readJson(request), ['file'], 'quitar polaroid');
        const photo = options.scanPolaroids(() => {}, polaroidsDir).find((item) => item.file === body.file) ?? fail('Esa polaroid no está en public/polaroids', 404);
        let target = path.join(rejectedDir, 'polaroids', photo.file);
        await mkdir(path.dirname(target), { recursive: true });
        if (await exists(target)) target = target.replace(/(\.[^.]+)$/, `-${Date.now()}$1`);
        await rename(path.join(polaroidsDir, photo.file), target);
        const { catalog } = await readCatalog();
        if (catalog.polaroids?.hidden?.includes(photo.id)) {
          catalog.polaroids.hidden = catalog.polaroids.hidden.filter((item) => item !== photo.id);
          await writeCatalog(catalog);
        }
        return { moved: path.relative(root, target).split(path.sep).join('/') };
      }

      // S17 /about: the photo, upright and cut to the size the page draws (2560 × 1920), as AVIF and WebP.
      async function aboutPhoto(request: IncomingMessage, query: URLSearchParams) {
        const filename = plain(query.get('filename') ?? '', 'archivo', 200, true);
        const ext = path.extname(filename).slice(1).toLowerCase();
        if (!UPLOAD_EXT.test(ext)) fail('Formato no admitido: jpg, jpeg, png, tif, tiff o webp');
        const body = await readBody(request, MAX_UPLOAD);
        checkKind(body, ext);
        const sharp = (await import('sharp')).default;
        const image = sharp(body).rotate().resize(HERO_SIZE.width, HERO_SIZE.height, { fit: 'cover' });
        const [avif, webp] = await Promise.all([image.clone().avif({ quality: HERO_SIZE.avif, effort: 4 }).toBuffer(), image.clone().webp({ quality: HERO_SIZE.webp, effort: 6 }).toBuffer()])
          .catch((error: Error) => fail(`No se puede leer la imagen (${error.message})`));
        const meta = await sharp(body).metadata();
        await mkdir(path.join(root, 'public', 'images'), { recursive: true });
        await writeAtomic(path.join(root, HERO[0]), avif);
        await writeAtomic(path.join(root, HERO[1]), webp);
        const { width = 0, height = 0 } = (meta as { autoOrient?: { width: number; height: number } }).autoOrient ?? meta;
        return { saved: HERO, original: [width, height], upscaled: width < HERO_SIZE.width || height < HERO_SIZE.height };
      }

      // The panel's pictures of the rest of the site: a Polaroid's scan or the about photo, small; made once per
      // version of the file (its time and size, also the ETag) and kept in memory, one per file.
      const thumbs = new Map<string, { etag: string; body: Promise<Buffer> }>();
      async function siteImage(query: URLSearchParams, request: IncomingMessage, response: ServerResponse) {
        const file = query.get('file') ?? '';
        const polaroid = file.startsWith('polaroids/') && options.scanPolaroids(() => {}, polaroidsDir).find((item) => `polaroids/${item.file}` === file);
        if (!polaroid && file !== 'images/about-hero.webp') fail('Ruta no válida', 403);
        const full = path.join(root, 'public', file);
        const info = await stat(full).catch(() => fail('No existe', 404));
        const etag = `"${Math.round(info.mtimeMs)}-${info.size}"`;
        if (thumbs.get(file)?.etag !== etag) {
          const sharp = (await import('sharp')).default;
          const body = readFile(full).then((source) => sharp(source).rotate().resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer());
          thumbs.set(file, { etag, body });
          body.catch(() => { if (thumbs.get(file)?.body === body) thumbs.delete(file); });
        }
        const headers = { 'Content-Type': 'image/webp', 'Cache-Control': 'no-cache', ETag: etag };
        if (request.headers['if-none-match'] === etag) { response.writeHead(304, headers); response.end(); return; }
        const body = await thumbs.get(file)!.body;
        response.writeHead(200, headers);
        response.end(body);
      }

      // «Descartar subida»: an upload the generator could not use goes to source/.cms-rejected/ (kept, out of
      // the collections) and out of the pending list; a new artist left without images leaves collection.json.
      // The collection stays pending, so the next Guardar regenerates it without that file.
      async function discard(request: IncomingMessage) {
        const body = keysOnly(await readJson(request), ['collection', 'file'], 'descartar');
        const collection = id(body.collection, 'colección');
        const files = pending.get(collection);
        if (!files || typeof body.file !== 'string' || !files.has(body.file)) return fail('Esa subida no está pendiente de regenerar', 404);
        const relative = body.file.slice('source/collections/'.length);
        let target = path.join(root, 'source', '.cms-rejected', relative);
        await mkdir(path.dirname(target), { recursive: true });
        if (await exists(target)) target = target.replace(/(\.[^.]+)$/, `-${Date.now()}$1`);
        await rename(path.join(sourceDir, relative), target);
        files.delete(body.file);
        const { catalog } = await readCatalog();
        const entry = catalog.collections.find((item) => item.id === collection);
        const artistId = relative.split('/')[1];
        const artist = entry?.artists?.find((item) => item.id === artistId);
        const left = await readdir(path.join(sourceDir, collection, artistId)).catch(() => []);
        if (entry?.artists && artist && !artist.photos.length && !left.some((name) => ORIGINAL.test(name))) {
          entry.artists.splice(entry.artists.indexOf(artist), 1);
          await writeCatalog(catalog);
        }
        return { moved: path.relative(root, target).split(path.sep).join('/') };
      }

      // Guardar: the changes into collection.json, then the generator for the collections they touched
      // (and those uploads went to), its output streamed back as lines of JSON.
      // The generator runs once per collection, so a failure names its collection, its reason (the error
      // line it printed) and the uploads waiting there, marked when sharp can't read them.
      async function save(request: IncomingMessage, response: ServerResponse) {
        const body = await readJson(request);
        const { catalog } = await readCatalog();
        const introBefore = new Map(catalog.collections.map((item) => [item.id, item.intro?.text]));
        const introCropBefore = new Map(catalog.collections.map((item) => [item.id, JSON.stringify(item.intro?.crop)]));
        const photosOf = () => catalog.collections.flatMap((c) => (c.artists ?? []).flatMap((a) => a.photos.map((p) => ({ c, a, p }))));
        const cropBefore = new Map(photosOf().map(({ p }) => [p, JSON.stringify(p.crop)]));
        const hiddenBefore = new Set(catalog.polaroids?.hidden ?? []);
        const { touched, reorders, letterPoem } = applyChanges(catalog, body);
        // R3-002/R4-002: only the ids being hidden now must be in the folder. Stored ids whose file is not here are
        // kept: a hidden file stays local (untracked), so another checkout lacks it, and dropping its id would unhide it.
        if (catalog.polaroids?.hidden?.length) {
          const ids = new Set(options.scanPolaroids(() => {}, polaroidsDir).map((photo) => photo.id));
          const unknown = catalog.polaroids.hidden.filter((item) => !ids.has(item) && !hiddenBefore.has(item));
          if (unknown.length) fail(`polaroids: no están en public/polaroids: ${unknown.join(', ')}`, 404);
        }
        const poemFile = letterPoem && letterFile(catalog, letterPoem.collection);
        // A changed crop must lie inside its original, or the generator would stop on it.
        for (const { c, a, p } of photosOf()) {
          if (p.crop && JSON.stringify(p.crop) !== cropBefore.get(p)) cropInside(p.crop, await original(c.id, a.id, p.file!), p.file!);
        }
        // A changed intro crop must lie inside its photo.
        for (const collection of catalog.collections) {
          const crop = collection.intro?.crop;
          if (crop && JSON.stringify(crop) !== introCropBefore.get(collection.id)) cropInside(crop, await introOriginal(collection), 'la foto de entrada');
        }
        // A changed intro text must fit its page, or the generator would stop on it.
        for (const collection of catalog.collections) {
          if (!touched.includes(collection.id) || !collection.intro || collection.intro.text === introBefore.get(collection.id)) continue;
          const fit = await measureIntro(collection.title, collection.intro.text ?? '', false);
          if (!fit.ok) fail(`texto de entrada de ${collection.id}: no cabe en su página (${fit.used} de ${fit.height} px); acórtalo`);
        }
        // S15: the originals renumbered, then each entry moved to its new file with its caption and framing
        // (and its old page paths, so the generator removes those pages); every rename undone on a failure.
        if (reorders.some((item) => pending.has(item.collection))) fail('Hay imágenes subidas sin regenerar: pulsa Guardar sin reordenar primero.', 409);
        renames = 0;
        undoRenames = 0;
        const undos: (() => Promise<string[]>)[] = [];
        if (reorders.length) { journal = { plans: [], moves: [] }; await writeJournal(); }
        try {
          for (const reorder of reorders) {
            const { stems, undo } = await renumber(reorder);
            undos.push(undo);
            const artist = catalog.collections.find((c) => c.id === reorder.collection)!.artists!.find((a) => a.id === reorder.artist)!;
            artist.photos = reorder.files.map((file) => artist.photos.find((photo) => photo.file === file)!);
            for (const photo of artist.photos) photo.file = stems.get(photo.file!) ?? photo.file;
          }
          await writeCatalog(catalog);
        } catch (error) {
          // R3-002/R4-002: every undo is tried, whatever failed before it, and every failure is reported.
          const failed = [...((error as { undoFailures?: string[] }).undoFailures ?? [])];
          for (const undo of undos.reverse()) failed.push(...(await undo()));
          const reason = error instanceof Error ? error.message : String(error);
          if (!reorders.length) throw error;
          if (failed.length) fail(`${reason} No se pudieron deshacer ${failed.length} renombrados: ${failed.join('; ')}. Pulsa «Recuperar nombres» (o reinicia el panel) antes de seguir; nada más se guarda hasta entonces.`, 500, { undoFailures: failed });
          journal = null;
          await rm(journalPath, { force: true });
          fail(`${reason.replace(/\.$/, '')}; los nombres quedan como estaban.`, error instanceof HttpError ? error.status : 500);
        }
        if (reorders.length) { journal = null; await rm(journalPath, { force: true }); }
        // The letter's text, beside collection.json (through a temporary file, as collection.json).
        if (poemFile && letterPoem) await writeAtomic(poemFile, `${letterPoem.text}\n`);
        const ids = [...new Set([...touched, ...pending.keys()])];
        const withSource = (await Promise.all(ids.map(async (item) => ((await hasSource(item)) ? item : null)))).filter((item): item is string => item !== null);
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
        // Never after the response ended (or the panel went away).
        const line = (value: object) => { if (!response.writableEnded && !response.destroyed) response.write(`${JSON.stringify(value)}\n`); };
        line({ type: 'log', text: `collection.json guardado (${ids.join(', ') || 'sin cambios'})\n` });
        for (const item of ids) if (!withSource.includes(item)) pending.delete(item);
        const minutes = generatorTimeout() / 60_000;
        for (const item of withSource) {
          line({ type: 'log', text: `bun scripts/build-photobook-pages.mjs ${item}\n` });
          let stderr = '';
          const result = await runProcess(process.versions.bun ? process.execPath : 'bun', [path.join(root, 'scripts', 'build-photobook-pages.mjs'), item], generatorTimeout(),
            (text, isError) => { if (isError) stderr += text; line({ type: 'log', text, ...(isError ? { error: true } : {}) }); });
          if (result.code === 0) { pending.delete(item); continue; }
          const lines = stderr.split('\n').map((text) => text.trim()).filter(Boolean);
          const reason = result.timedOut ? `el generador no terminó en ${minutes < 1 ? `${minutes * 60} s` : `${minutes} min`}; cancelado`
            : result.error ?? (lines.find((text) => /^(\w*Error|error)\b:?/.test(text)) ?? lines.at(-1) ?? `código ${result.code}`).slice(0, 300);
          const sharp = (await import('sharp')).default;
          const uploads = await Promise.all([...(pending.get(item) ?? [])].map(async (file) => ({ file, unreadable: await sharp(path.join(root, file)).stats().then(() => false, () => true) })));
          line({ type: 'done', ok: false, code: result.code, text: reason, failed: { collection: item, reason, uploads } });
          response.end();
          return;
        }
        line({ type: 'done', ok: true, code: 0 });
        response.end();
      }

      // The visible photo entries (and intros) whose generated pages are not there: Publicar would push a broken
      // photobook. A hidden photo's pages are not drawn by the generator, so they may be gone (the real data has one whose pages were removed).
      async function missingPages(catalog: Catalog) {
        const missing: string[] = [];
        for (const collection of catalog.collections) {
          const entries = [...(collection.intro ? [{ name: 'intro', pages: [collection.intro.left, collection.intro.right] }] : []),
            ...(collection.artists ?? []).flatMap((artist) => artist.photos.filter((photo) => !photo.hidden).map((photo) => ({ name: `${artist.id}/${photo.file ?? '(hecha a mano)'}`, pages: [photo.left, photo.right] })))];
          for (const entry of entries) {
            for (const page of entry.pages) if (typeof page === 'string' && !(await exists(path.join(publicDir, collection.id, page)))) missing.push(`${collection.id}/${entry.name}: falta ${page}`);
          }
        }
        return missing;
      }

      // «Salud»: warnings worth a look before publishing; only missing pages block Publicar. Nothing here changes a file.
      const metadataCache = new Map<string, { key: string; fields: string[] }>();
      async function health() {
        const { catalog } = await readCatalog();
        const items: { kind: 'caption' | 'pages' | 'size' | 'metadata'; text: string; block?: boolean }[] = [];
        for (const collection of catalog.collections) {
          const visible = (collection.artists ?? []).flatMap((artist) => artist.photos).filter((photo) => !photo.hidden);
          const without = visible.filter((photo) => !photo.caption?.trim()).length;
          if (without) items.push({ kind: 'caption', text: `${collection.title}: ${without} de ${visible.length} fotos visibles sin pie` });
        }
        for (const text of await missingPages(catalog)) items.push({ kind: 'pages', text, block: true });
        const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;
        const images = /\.(jpe?g|png|tiff?|webp|avif)$/i;
        for (const name of (await readdir(publicDir, { recursive: true }).catch(() => [])).filter((file) => images.test(file))) {
          const size = (await stat(path.join(publicDir, name)).catch(() => null))?.size ?? 0;
          if (size > HEALTH.page) items.push({ kind: 'size', text: `public/collections/${name.split(path.sep).join('/')}: ${Math.round(size / 1024)} KB (más de ${HEALTH.page / 1024} KB)` });
        }
        const sharp = (await import('sharp')).default;
        for (const name of (await readdir(sourceDir, { recursive: true }).catch(() => [])).filter((file) => images.test(file))) {
          const file = path.join(sourceDir, name);
          const shown = `source/collections/${name.split(path.sep).join('/')}`;
          const info = await stat(file).catch(() => null);
          if (!info) continue;
          if (info.size > HEALTH.original) items.push({ kind: 'size', text: `${shown}: ${mb(info.size)} (más de ${mb(HEALTH.original)})` });
          const key = `${info.size}:${info.mtimeMs}`;
          if (metadataCache.get(file)?.key !== key) {
            const meta = await sharp(file).metadata().catch(() => null);
            metadataCache.set(file, { key, fields: privateMetadata(meta?.exif, meta?.xmp) });
          }
          const fields = metadataCache.get(file)!.fields;
          if (fields.length) items.push({ kind: 'metadata', text: `${shown}: ${fields.join(', ')}` });
        }
        return { items, blocking: items.filter((item) => item.block).length };
      }

      // The GitHub Actions runs for a pushed commit: gh when it is installed and signed in, else the public
      // API without a token (60 requests an hour). CMS_DEPLOY_API replaces the API's URL and skips gh (check-cms.mjs mocks it).
      async function deploy(sha: string) {
        if (!/^[0-9a-f]{7,40}$/.test(sha)) fail('sha no válido');
        const api = process.env.CMS_DEPLOY_API;
        if (!api) {
          let out = '';
          const result = await runProcess('gh', ['run', 'list', '--repo', REPO, '--commit', sha, '--json', 'status,conclusion,url'], 20_000, (text, isError) => { if (!isError) out += text; });
          if (result.code === 0) {
            try { return { ...deployState(JSON.parse(out) as Run[]), source: 'gh' }; } catch { /* not gh's JSON: ask the API */ }
          }
        }
        const url = `${api || `https://api.github.com/repos/${REPO}/actions/runs`}?head_sha=${sha}`;
        const response = await fetch(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'bajoelencuadre-cms' }, signal: AbortSignal.timeout(10_000) })
          .catch((error: Error) => fail(`GitHub no responde: ${error.message}`, 502));
        if (!response.ok) fail(`GitHub respondió ${response.status}${response.status === 403 || response.status === 429 ? ' (límite de la API sin token; con gh instalado y gh auth login no lo hay)' : ''}`, 502);
        const runs = ((await response.json()) as { workflow_runs?: { status: string; conclusion: string | null; html_url: string }[] }).workflow_runs ?? [];
        return { ...deployState(runs.map((run) => ({ status: run.status, conclusion: run.conclusion, url: run.html_url }))), source: 'api' };
      }

      // What Publicar would commit: the content's changes only (not a hidden Polaroid's file: it stays on this
      // machine), and anything that stops it.
      async function publishStatus() {
        const status = await git('status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...CONTENT_SPECS);
        if (status.code) fail(`git status: ${status.out}`, 500);
        // R4-001: -z gives the names unquoted, each ending in NUL; a rename or copy is followed by its old name.
        const entries = status.stdout.split('\0');
        const files: { status: string; path: string; from?: string }[] = [];
        for (let i = 0; i < entries.length; i++) {
          const row = entries[i];
          if (!row) continue;
          files.push({ status: row.slice(0, 2).trim(), path: row.slice(3), ...(/[RC]/.test(row.slice(0, 2)) ? { from: entries[++i] } : {}) });
        }
        const hidden = new Set((await readCatalog()).catalog.polaroids?.hidden ?? []);
        const hiddenFiles = new Set(options.scanPolaroids(() => {}, polaroidsDir).filter((photo) => hidden.has(photo.id)).map((photo) => `public/polaroids/${photo.file}`));
        const staged = await git('diff', '--cached', '--name-only');
        // --diff-merges=first-parent: a merge commit's own changes count too (git log shows none by default).
        const ahead = await git('log', '--diff-merges=first-parent', '--name-only', '--format=', 'origin/main..HEAD');
        const commits = await git('log', '--format=%h %s', 'origin/main..HEAD');
        const outside = (out: string) => [...new Set(out.split('\n').filter((file) => file && !isContent(file)))];
        return {
          files: files.filter((file) => !hiddenFiles.has(file.path)),
          stagedOther: outside(staged.out),
          // Commits on this branch that main lacks would go out with the push; only content ones may
          // (such as a Publicar whose push failed after its commit).
          aheadOther: ahead.code ? [] : outside(ahead.out),
          ahead: commits.code ? [] : commits.out.split('\n').filter(Boolean),
          branch: (await git('rev-parse', '--abbrev-ref', 'HEAD')).out,
          pagesUrl: PAGES_URL,
        };
      }

      // S20: the content's last 30 commits on this branch: date, subject, how many files, whether origin/main
      // has it, and whether «Deshacer» can revert it (a non-merge touching public/collections only).
      // A commit that renamed, added or removed photos (a reorder or an upload) cannot be undone from here: the
      // originals in source/ are not in git, so the next Guardar would rebuild the list from them and drop the
      // entries' captions, framing and hidden.
      async function changesPhotos(sha: string) {
        const stems = async (ref: string) => {
          const shown = await git('show', `${ref}:${CONTENT}/collection.json`);
          return shown.code ? null : [...shown.out.matchAll(/"file":\s*"([^"]+)"/g)].map((match) => match[1]).sort().join('\n');
        };
        const [before, after] = [await stems(`${sha}^`), await stems(sha)];
        return before === null || after === null || before !== after;
      }

      async function history() {
        const log = await git('log', '-30', '--full-diff', '--name-only', '--format=%x1e%H%x1f%h%x1f%cI%x1f%P%x1f%s', '--', ...CONTENT_SPECS);
        if (log.code) fail(`git log: ${log.out}`, 500);
        const ahead = await git('rev-list', 'origin/main..HEAD');
        const unpushed = new Set(ahead.code ? [] : ahead.out.split('\n'));
        const commits = await Promise.all(log.out.split('\x1e').filter((chunk) => chunk.trim()).map(async (chunk) => {
          const [head, ...names] = chunk.trim().split('\n');
          const [sha, short, date, parents, subject] = head.split('\x1f');
          const files = names.filter(Boolean);
          const merge = parents.trim().split(' ').length > 1;
          const contentOnly = !merge && files.length > 0 && files.every(isContent);
          return { sha, short, date, subject, files: files.length, pushed: !ahead.code && !unpushed.has(sha), revertible: contentOnly && !(await changesPhotos(sha)) };
        }));
        return { commits, branch: (await git('rev-parse', '--abbrev-ref', 'HEAD')).out };
      }

      // «Deshacer»: git revert --no-edit of a content-only commit of this branch, as a new local commit Publicar
      // then pushes; a revert that does not apply cleanly is aborted, leaving everything as it was. Never reset or force.
      async function revert(request: IncomingMessage) {
        const body = keysOnly(await readJson(request), ['sha'], 'deshacer');
        if (typeof body.sha !== 'string' || !/^[0-9a-f]{7,40}$/.test(body.sha)) fail('sha no válido');
        if (pending.size) fail('Hay imágenes subidas sin regenerar: pulsa Guardar antes de deshacer.', 409);
        const resolved = await git('rev-parse', '--verify', '--quiet', `${body.sha}^{commit}`);
        if (resolved.code) fail('Ese commit no existe', 404);
        const sha = resolved.out;
        if ((await git('merge-base', '--is-ancestor', sha, 'HEAD')).code) fail('Ese commit no está en esta rama.', 409);
        if ((await git('rev-list', '--parents', '-n', '1', sha)).out.split(' ').length > 2) fail('Es un merge: no se deshace desde aquí.', 409);
        const files = (await git('diff-tree', '--root', '--no-commit-id', '--name-only', '-r', sha)).out.split('\n').filter(Boolean);
        const other = files.filter((file) => !isContent(file));
        if (!files.length || other.length) fail(`Ese commit toca otros archivos (${other.slice(0, 5).join(', ')}${other.length > 5 ? '…' : ''}): solo se deshacen desde aquí los de contenido (${CONTENT_SHOWN}).`, 409);
        if ((await publishStatus()).files.length) fail(`Hay cambios sin publicar en el contenido (${CONTENT_SHOWN}): publícalos antes de deshacer otro commit.`, 409);
        if ((await git('diff', '--cached', '--name-only')).out) fail('Hay archivos preparados (staged): sácalos del índice antes de deshacer.', 409);
        if (await changesPhotos(sha)) fail('Ese commit reordenó, añadió o quitó fotos: los originales de source/ no están en git, así que deshacerlo dejaría la lista desalineada y el siguiente Guardar perdería pies, encuadres y ocultas. Cámbialo desde el panel.', 409);
        const short = sha.slice(0, 7);
        const reverted = await git('revert', '--no-edit', sha);
        if (reverted.code) {
          const aborted = await git('revert', '--abort');
          fail(`No se puede deshacer ${short} limpiamente: choca con cambios posteriores (o ya estaba deshecho). Se ha cancelado; nada ha cambiado.${aborted.code ? ` Ojo: git revert --abort falló: ${aborted.out}` : ''}`, 409, { log: reverted.out });
        }
        const [commit, message] = (await git('log', '-1', '--format=%h%x1f%s')).out.split('\x1f');
        return { ok: true, commit, message, reverted: short };
      }

      async function publish(request: IncomingMessage) {
        const body = keysOnly(await readJson(request), ['summary'], 'publicar');
        const summary = plain(body.summary ?? '', 'resumen', LIMITS.summary) || 'actualiza las colecciones';
        if (pending.size) fail(`Hay imágenes subidas sin regenerar (${[...pending.keys()].join(', ')}): pulsa Guardar antes de publicar.`, 409);
        const missing = await missingPages((await readCatalog()).catalog);
        if (missing.length) fail(`Faltan páginas generadas (${missing.length}): ${missing.slice(0, 5).join('; ')}${missing.length > 5 ? '…' : ''}. Pulsa Guardar para regenerarlas. No se ha hecho commit ni push.`, 409);
        const before = await publishStatus();
        if (before.stagedOther.length) fail(`Hay archivos preparados (staged) que no son contenido: ${before.stagedOther.join(', ')}. Sácalos del índice (git restore --staged) y vuelve a intentarlo.`, 409);
        if (!before.files.length && !before.ahead.length) fail(`No hay nada que publicar: el contenido (${CONTENT_SHOWN}) no tiene cambios ni commits sin subir.`, 409);
        const fetched = await git('fetch', 'origin');
        if (fetched.code) fail(`git fetch falló: ${fetched.out}`, 502);
        if ((await git('merge-base', '--is-ancestor', 'origin/main', 'HEAD')).code) fail('No es fast-forward: origin/main tiene commits que tu copia no tiene. Trae los cambios (git pull --rebase origin main) y vuelve a publicar. No se ha hecho commit ni push.', 409);
        const ahead = (await git('log', '--diff-merges=first-parent', '--name-only', '--format=', 'origin/main..HEAD')).out.split('\n').filter((file) => file && !isContent(file));
        if (ahead.length) fail(`Esta rama (${before.branch}) tiene commits sin publicar que tocan otros archivos (${ahead.slice(0, 5).join(', ')}${ahead.length > 5 ? '…' : ''}); publica desde main al día. No se ha hecho commit ni push.`, 409);
        const steps: string[] = [];
        const run = async (args: string[], paths?: string[]) => {
          // R4-001/R4-005: paths on stdin, NUL-separated and literal, so no quoting and no command-line limit.
          const result = await gitWith(paths ? [...args, '--pathspec-from-file=-', '--pathspec-file-nul'] : args, paths?.map((file) => `:(literal)${file}\0`).join(''));
          steps.push(`$ git ${args.join(' ')}${paths ? ` (${paths.length} rutas)` : ''}\n${result.out}`);
          if (result.code) fail(`git ${args[0]} falló`, 500, { log: steps.join('\n') });
          return result.out;
        };
        if (before.files.length) {
          // The changed paths themselves: git add stops on a pathspec that matches nothing (no Polaroids yet, or a
          // rename's old name, already out of the index); the commit takes both names of a rename.
          await run(['add', '--all'], before.files.map((file) => file.path));
          await run(['commit', '-m', `content: ${summary}`], before.files.flatMap((file) => (file.from ? [file.path, file.from] : [file.path])));
        }
        const sha = await run(['rev-parse', 'HEAD']);
        const commit = sha.slice(0, 7);
        const message = await run(['log', '-1', '--format=%s']);
        const pushed = await git('push', 'origin', 'HEAD:main');
        steps.push(`$ git push origin HEAD:main\n${pushed.out}`);
        if (pushed.code) fail(`git push falló: el commit ${commit} quedó en local, sin subir. Vuelve a pulsar Publicar para subirlo (no hará otro commit). Mira el registro.`, 502, { log: steps.join('\n') });
        return { ok: true, commit, sha, message, files: before.files, ahead: before.ahead, log: steps.join('\n'), pagesUrl: PAGES_URL };
      }

      server.middlewares.use((request, response, next) => {
        if (request.url === '/admin') { response.writeHead(301, { Location: '/admin/' }); response.end(); return; }
        if (!request.url?.startsWith('/__cms/')) return next();
        const url = new URL(request.url, 'http://127.0.0.1');
        const route = `${request.method} ${url.pathname.slice('/__cms'.length)}`;
        const run = async () => {
          if (!isLoopback(request)) fail('Solo desde este equipo (127.0.0.1/localhost)', 403);
          if (route.startsWith('GET /img/')) return image(url.pathname.slice('/__cms/img/'.length), response);
          if (route === 'GET /state') return send(response, 200, await state());
          if (route === 'GET /publish') return send(response, 200, await publishStatus());
          if (route === 'GET /health') return send(response, 200, await health());
          if (route === 'GET /deploy') return send(response, 200, await deploy(url.searchParams.get('sha') ?? ''));
          if (route === 'POST /intro-preview') return send(response, 200, await introPreview(request));
          if (route === 'POST /frame-preview') return send(response, 200, await framePreview(request));
          if (route === 'GET /original') return await originalImage(url.searchParams, response);
          if (route === 'GET /history') return send(response, 200, await history());
          if (route === 'GET /site-img') return await siteImage(url.searchParams, request, response);
          if (!['POST /upload', 'POST /save', 'POST /publish', 'POST /discard', 'POST /revert', 'POST /collection', 'POST /cover', 'POST /polaroid', 'POST /polaroid-trash', 'POST /about-photo', 'POST /intro-photo', 'POST /recover'].includes(route)) fail('No existe', 404);
          if (busy) fail('Hay otra operación en curso; espera a que termine.', 409);
          busy = true;
          try {
            if (route === 'POST /recover') {
              const result = await recover();
              const left = await strays();
              if (result.failed.length || left.length) fail(`No se pudo recuperar todo: ${[...result.failed, ...left].join('; ')}. Renómbralos a mano (o muévelos) y vuelve a intentarlo.`, 500, { ...result, strays: left });
              return send(response, 200, result);
            }
            const blocked = await recovery();
            if (blocked) fail(`Hay una renumeración interrumpida${blocked.strays.length ? ` (${blocked.strays.join(', ')})` : ''}: pulsa «Recuperar nombres» antes de seguir.`, 409, { recovery: blocked });
            if (route === 'POST /collection') return send(response, 200, await createCollection(request));
            if (route === 'POST /cover') return send(response, 200, await uploadCover(request, url.searchParams));
            if (route === 'POST /polaroid') return send(response, 200, await uploadPolaroid(request, url.searchParams));
            if (route === 'POST /polaroid-trash') return send(response, 200, await trashPolaroid(request));
            if (route === 'POST /about-photo') return send(response, 200, await aboutPhoto(request, url.searchParams));
            if (route === 'POST /upload') return send(response, 200, await upload(request, url.searchParams));
            if (route === 'POST /intro-photo') return send(response, 200, await uploadIntroPhoto(request, url.searchParams));
            if (route === 'POST /save') return await save(request, response);
            if (route === 'POST /discard') return send(response, 200, await discard(request));
            if (route === 'POST /revert') return send(response, 200, await revert(request));
            return send(response, 200, await publish(request));
          } finally { busy = false; }
        };
        run().catch((error: unknown) => {
          const known = error instanceof HttpError;
          if (!known) server.config.logger.error(`CMS: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
          if (response.headersSent) { if (!response.writableEnded && !response.destroyed) response.end(`${JSON.stringify({ type: 'done', ok: false, text: String(error) })}\n`); return; }
          send(response, known ? error.status : 500, { error: error instanceof Error ? error.message : String(error), ...(known ? error.extra : {}) });
        });
      });
    },
  };
}
