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
// Collection and artist ids (they name folders): no dots or slashes, so no way out of them.
const ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const ORIGINAL = /^(\d+)-.+\.(jpe?g|png|tiff?|webp)$/i;
const UPLOAD_EXT = /^(jpe?g|png|tiff?|webp)$/;
export const MAX_UPLOAD = 100 * 1024 * 1024;
const LIMITS = { title: 120, year: 60, caption: 120, artist: 80, summary: 100, intro: 3000 };
// «Salud»: files this big are worth a look (the generated pages are ~100–200 KB, the scans up to ~30 MB).
export const HEALTH = { original: 50 * 1024 * 1024, page: 400 * 1024 };
const LOOPBACK = /^(127(\.\d{1,3}){3}|localhost|\[::1\])$/;
const LOOPBACK_ADDRESS = /^(::ffff:)?127(\.\d{1,3}){3}$|^::1$/;
// Subprocess limits: git (fetch/push talk to GitHub) and the page generator (many pages can take a while).
const gitTimeout = () => Number(process.env.CMS_GIT_TIMEOUT_MS) || 60_000; // the env override is for scripts/check-cms.mjs
const generatorTimeout = () => Number(process.env.CMS_GENERATOR_TIMEOUT_MS) || 15 * 60_000;
// After a timeout: SIGTERM, then SIGKILL after this grace, then give up waiting after another.
const killGrace = () => Number(process.env.CMS_KILL_GRACE_MS) || 5_000;
// scripts/check-cms.mjs only: the renumbering fails after this many renames, to prove the rollback.
const failRenameAfter = () => Number(process.env.CMS_FAIL_RENAME_AFTER) || Infinity;

type Photo = { file?: string; caption?: string; hidden?: boolean; focus?: number[]; crop?: number[]; left?: string; right?: string; [key: string]: unknown };
type Artist = { id: string; name: string; photos: Photo[] };
type Intro = { photo?: string; text?: string; left?: string; right?: string; [key: string]: unknown };
type Collection = { id: string; title: string; year?: string; kind?: string; soon?: boolean; intro?: Intro; artists?: Artist[]; [key: string]: unknown };
type Catalog = { collections: Collection[]; [key: string]: unknown };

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
const introText = (value: unknown) => {
  if (typeof value !== 'string') return fail('texto de entrada: debe ser texto');
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (/[^\P{Cc}\n]/u.test(text)) return fail('texto de entrada: solo texto plano y saltos de línea');
  if (text.length > LIMITS.intro) return fail(`texto de entrada: como mucho ${LIMITS.intro} caracteres`);
  return text;
};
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
export function applyChanges(catalog: Catalog, body: unknown): { touched: string[]; reorders: Reorder[] } {
  const { collections } = keysOnly(body, ['collections'], 'cambios');
  if (!Array.isArray(collections)) return fail('cambios: falta la lista de colecciones');
  const touched: string[] = [];
  const reorders: Reorder[] = [];
  for (const raw of collections) {
    const change = keysOnly(raw, ['id', 'title', 'year', 'intro', 'photos', 'artistOrder', 'photoOrder'], 'colección');
    const collection = catalog.collections.find((item) => item.id === id(change.id, 'colección')) ?? fail(`colección ${String(change.id)}: no existe`, 404);
    if ('title' in change) collection.title = plain(change.title, 'título', LIMITS.title, true);
    if ('year' in change) collection.year = plain(change.year, 'subtítulo', LIMITS.year);
    if ('intro' in change) {
      const intro = keysOnly(change.intro, ['text'], 'entrada');
      if (!collection.intro || typeof collection.intro !== 'object') fail(`${collection.id}: no tiene página de entrada (intro)`);
      collection.intro!.text = introText(intro.text);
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
  return { touched, reorders };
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

export function cms(): Plugin {
  return {
    name: 'cms',
    apply: 'serve',
    configureServer(server) {
      const root = path.resolve(process.env.CMS_ROOT || server.config.root);
      const jsonPath = path.join(root, CONTENT, 'collection.json');
      const sourceDir = path.join(root, 'source', 'collections');
      const publicDir = path.join(root, CONTENT);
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
        const temp = path.join(root, `.cms-collection.json.${process.pid}.tmp`);
        try {
          await writeFile(temp, `${JSON.stringify(catalog, null, 2)}\n`);
          await rename(temp, jsonPath);
        } catch (error) {
          await rm(temp, { force: true }).catch(() => {});
          throw error;
        }
      };
      // A photo's original in source/collections/<collection>/<artist>/, by its stem (the entry's file), and
      // its size upright, as the generator measures it.
      async function original(collection: string, artist: string, file: string) {
        const dir = path.join(sourceDir, collection, artist);
        const name = (await readdir(dir).catch(() => [] as string[])).find((item) => ORIGINAL.test(item) && item.replace(/\.[^.]+$/, '') === file);
        if (!name) return fail(`${collection}/${artist}/${file}: no está su original en source/collections (en este equipo)`, 404);
        const sharp = (await import('sharp')).default;
        const meta = await sharp(path.join(dir, name)).metadata();
        const { width, height } = (meta as { autoOrient?: { width: number; height: number } }).autoOrient ?? meta;
        return { path: path.join(dir, name), width: width ?? 0, height: height ?? 0 };
      }
      const cropInside = (crop: number[] | null | undefined, size: { width: number; height: number }, what: string) => {
        if (crop && (crop[0] + crop[2] > size.width || crop[1] + crop[3] > size.height)) fail(`encuadre de ${what}: el recorte se sale de la foto (${size.width} × ${size.height})`);
      };
      // A photo entry named by collection, artist and file, from the request.
      const findPhoto = (catalog: Catalog, body: Record<string, unknown>) => {
        const collection = catalog.collections.find((item) => item.id === id(body.collection, 'colección')) ?? fail('colección: no existe', 404);
        const artist = collection.artists?.find((item) => item.id === id(body.artist, 'artista')) ?? fail('artista: no existe', 404);
        const photo = artist.photos.find((item) => typeof body.file === 'string' && item.file === body.file) ?? fail('foto: no existe', 404);
        return { collection, artist, photo, file: photo.file! };
      };

      // Renames an artist's originals into the order given, in two phases through temporary names (dot
      // names the generator ignores) so no name collides, undoing every rename done if one fails; returns
      // the stems renamed (old → new) and how to undo it all, for a later failure.
      let renames = 0;
      async function renumber({ collection, artist, files }: Reorder) {
        const dir = path.join(sourceDir, collection, artist);
        const plan = renumberPlan(await readdir(dir).catch(() => [] as string[]), files);
        if (!plan) return fail(`${collection}/${artist}: los originales de la carpeta no coinciden con collection.json; pulsa Guardar sin reordenar y vuelve a intentarlo`, 409);
        const steps = plan.filter((step) => step.from !== step.to);
        const done: [string, string][] = [];
        const move = async (from: string, to: string) => {
          if (++renames > failRenameAfter()) throw new Error('fallo de prueba (CMS_FAIL_RENAME_AFTER)');
          await rename(path.join(dir, from), path.join(dir, to));
          done.push([from, to]);
        };
        const undo = async () => {
          const failed: string[] = [];
          for (const [from, to] of done.reverse()) await rename(path.join(dir, to), path.join(dir, from)).catch(() => failed.push(`${to} → ${from}`));
          done.length = 0;
          if (failed.length) fail(`No se pudo deshacer el renombrado en source/collections/${collection}/${artist}: ${failed.join(', ')}. Renómbralos a mano antes de seguir.`, 500);
        };
        try {
          const temp = (i: number) => `.cms-reorder-${process.pid}-${i}.tmp`;
          for (const [i, step] of steps.entries()) await move(step.from, temp(i));
          for (const [i, step] of steps.entries()) {
            if (await exists(path.join(dir, step.to))) throw new Error(`ya existe ${step.to}`);
            await move(temp(i), step.to);
          }
        } catch (error) {
          await undo();
          fail(`No se pudo renumerar ${collection}/${artist} (${error instanceof Error ? error.message : String(error)}); los nombres quedan como estaban.`, 500);
        }
        return { stems: new Map(steps.map((step) => [step.file, step.stem])), undo };
      }

      const hasSource = (collection: string) => stat(path.join(sourceDir, collection)).then((s) => s.isDirectory(), () => false);
      // A subprocess, settled once on close or error. Past `ms` its output is cut off (a grandchild holding
      // the pipes can't write into a finished response), it gets SIGTERM, SIGKILL after a grace period, and
      // the promise settles when it has exited (or after a second grace, if even SIGKILL is not seen), so
      // the busy flag is freed only once it is gone.
      const runProcess = (command: string, args: string[], ms: number, onOutput: (text: string, isError: boolean) => void) =>
        new Promise<{ code: number; timedOut: boolean; error?: string }>((resolve) => {
          const child = spawn(command, args, { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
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
      const git = async (...args: string[]) => {
        let stdout = '';
        let stderr = '';
        const ms = gitTimeout();
        const result = await runProcess('git', ['-c', 'core.quotepath=false', ...args], ms, (text, isError) => { if (isError) stderr += text; else stdout += text; });
        if (result.error) stderr += `\n${result.error}`;
        if (result.timedOut) stderr += `\ngit ${args[0]}: sin respuesta en ${ms / 1000} s; cancelado.`;
        return { code: result.code, out: `${stdout}${stderr}`.trimEnd() }; // not trimStart: porcelain's first column can be a space
      };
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

      async function state() {
        const { catalog } = await readCatalog();
        return {
          pagesUrl: PAGES_URL,
          maxUpload: MAX_UPLOAD,
          pending: [...pending.keys()],
          collections: await Promise.all(catalog.collections.map(async (collection) => ({
            id: collection.id, title: collection.title, year: collection.year ?? '', kind: collection.kind ?? 'photobook', soon: Boolean(collection.soon),
            hasSource: await hasSource(collection.id),
            intro: collection.intro && typeof collection.intro === 'object' ? { text: collection.intro.text ?? '', thumb: await introThumb(collection) } : null,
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

      // The intro's text page as generated, versioned by its time so a redrawn page is fetched again.
      async function introThumb(collection: Collection) {
        const page = collection.intro?.right;
        if (typeof page !== 'string') return null;
        const time = await stat(path.join(publicDir, collection.id, page)).then((s) => Math.round(s.mtimeMs), () => null);
        return time === null ? null : `/__cms/img/${collection.id}/${page}?v=${time}`;
      }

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
        const box = gen.boxOn('portrait', 'r');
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
      async function framePreview(request: IncomingMessage) {
        const body = keysOnly(await readJson(request), ['collection', 'artist', 'file', 'focus', 'crop', 'caption'], 'vista previa');
        const { collection, artist, photo, file } = findPhoto((await readCatalog()).catalog, body);
        const focus = body.focus === undefined ? photo.focus ?? null : focusOf(body.focus);
        const crop = body.crop === undefined ? photo.crop ?? null : cropOf(body.crop);
        const caption = body.caption === undefined ? photo.caption ?? '' : plain(body.caption, 'pie de foto', LIMITS.caption);
        const source = await original(collection.id, artist.id, file);
        cropInside(crop, source, file);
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
        const { collection, artist, file } = findPhoto((await readCatalog()).catalog, { collection: query.get('collection'), artist: query.get('artist'), file: query.get('file') });
        const source = await original(collection.id, artist.id, file);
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
        const magic = body.subarray(0, 12);
        const kind = magic[0] === 0xff && magic[1] === 0xd8 ? 'jpg' : magic.toString('latin1', 1, 4) === 'PNG' ? 'png'
          : ['II*\0', 'MM\0*'].includes(magic.toString('latin1', 0, 4)) ? 'tif' : magic.toString('latin1', 0, 4) === 'RIFF' && magic.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null;
        if (!kind || kind !== ext.replace('jpeg', 'jpg').replace('tiff', 'tif')) fail('El contenido del archivo no es una imagen de ese formato');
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
        const photosOf = () => catalog.collections.flatMap((c) => (c.artists ?? []).flatMap((a) => a.photos.map((p) => ({ c, a, p }))));
        const cropBefore = new Map(photosOf().map(({ p }) => [p, JSON.stringify(p.crop)]));
        const { touched, reorders } = applyChanges(catalog, body);
        // A changed crop must lie inside its original, or the generator would stop on it.
        for (const { c, a, p } of photosOf()) {
          if (p.crop && JSON.stringify(p.crop) !== cropBefore.get(p)) cropInside(p.crop, await original(c.id, a.id, p.file!), p.file!);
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
        const undos: (() => Promise<void>)[] = [];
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
          for (const undo of undos.reverse()) await undo();
          throw error;
        }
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

      // What Publicar would commit: the content's changes only, and anything that stops it.
      async function publishStatus() {
        const status = await git('status', '--porcelain=v1', '--untracked-files=all', '--', CONTENT);
        if (status.code) fail(`git status: ${status.out}`, 500);
        const staged = await git('diff', '--cached', '--name-only');
        // --diff-merges=first-parent: a merge commit's own changes count too (git log shows none by default).
        const ahead = await git('log', '--diff-merges=first-parent', '--name-only', '--format=', 'origin/main..HEAD');
        const commits = await git('log', '--format=%h %s', 'origin/main..HEAD');
        const outside = (out: string) => [...new Set(out.split('\n').filter((file) => file && !file.startsWith(`${CONTENT}/`)))];
        return {
          files: status.out.split('\n').filter(Boolean).map((row) => ({ status: row.slice(0, 2).trim(), path: row.slice(3) })),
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
        const log = await git('log', '-30', '--full-diff', '--name-only', '--format=%x1e%H%x1f%h%x1f%cI%x1f%P%x1f%s', '--', CONTENT);
        if (log.code) fail(`git log: ${log.out}`, 500);
        const ahead = await git('rev-list', 'origin/main..HEAD');
        const unpushed = new Set(ahead.code ? [] : ahead.out.split('\n'));
        const commits = await Promise.all(log.out.split('\x1e').filter((chunk) => chunk.trim()).map(async (chunk) => {
          const [head, ...names] = chunk.trim().split('\n');
          const [sha, short, date, parents, subject] = head.split('\x1f');
          const files = names.filter(Boolean);
          const merge = parents.trim().split(' ').length > 1;
          const contentOnly = !merge && files.length > 0 && files.every((file) => file.startsWith(`${CONTENT}/`));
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
        const other = files.filter((file) => !file.startsWith(`${CONTENT}/`));
        if (!files.length || other.length) fail(`Ese commit toca otros archivos (${other.slice(0, 5).join(', ')}${other.length > 5 ? '…' : ''}): solo se deshacen desde aquí los de public/collections.`, 409);
        if ((await git('status', '--porcelain', '--untracked-files=all', '--', CONTENT)).out) fail('Hay cambios sin publicar en public/collections: publícalos antes de deshacer otro commit.', 409);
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
        if (!before.files.length && !before.ahead.length) fail('No hay nada que publicar: public/collections no tiene cambios ni commits sin subir.', 409);
        const fetched = await git('fetch', 'origin');
        if (fetched.code) fail(`git fetch falló: ${fetched.out}`, 502);
        if ((await git('merge-base', '--is-ancestor', 'origin/main', 'HEAD')).code) fail('No es fast-forward: origin/main tiene commits que tu copia no tiene. Trae los cambios (git pull --rebase origin main) y vuelve a publicar. No se ha hecho commit ni push.', 409);
        const ahead = (await git('log', '--diff-merges=first-parent', '--name-only', '--format=', 'origin/main..HEAD')).out.split('\n').filter((file) => file && !file.startsWith(`${CONTENT}/`));
        if (ahead.length) fail(`Esta rama (${before.branch}) tiene commits sin publicar que tocan otros archivos (${ahead.slice(0, 5).join(', ')}${ahead.length > 5 ? '…' : ''}); publica desde main al día. No se ha hecho commit ni push.`, 409);
        const steps: string[] = [];
        const run = async (...args: string[]) => {
          const result = await git(...args);
          steps.push(`$ git ${args.join(' ')}\n${result.out}`);
          if (result.code) fail(`git ${args[0]} falló`, 500, { log: steps.join('\n') });
          return result.out;
        };
        if (before.files.length) {
          await run('add', '--all', '--', CONTENT);
          await run('commit', '-m', `content: ${summary}`, '--', CONTENT);
        }
        const sha = await run('rev-parse', 'HEAD');
        const commit = sha.slice(0, 7);
        const message = await run('log', '-1', '--format=%s');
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
          if (!['POST /upload', 'POST /save', 'POST /publish', 'POST /discard', 'POST /revert'].includes(route)) fail('No existe', 404);
          if (busy) fail('Hay otra operación en curso; espera a que termine.', 409);
          busy = true;
          try {
            if (route === 'POST /upload') return send(response, 200, await upload(request, url.searchParams));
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
