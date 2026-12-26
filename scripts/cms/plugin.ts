// The local CMS (odd/tasks/cms.md): the dev server's /admin/ panel (admin/index.html, src/cms/) and its
// JSON API under /__cms/. Dev server only (apply: 'serve'), so neither the panel nor the API is in the
// build. It edits public/collections/collection.json, saves uploads into source/collections/, runs
// scripts/build-photobook-pages.mjs and publishes the content with git. CMS_ROOT points it at another
// copy of the project (scripts/check-cms.mjs runs it against a temporary one).
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Plugin } from 'vite';
import { matchArtist, slug } from './match';

export const PAGES_URL = 'https://bajo-code.github.io/portfolio/';
const CONTENT = 'public/collections';
// Collection and artist ids (they name folders): no dots or slashes, so no way out of them.
const ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const ORIGINAL = /^(\d+)-.+\.(jpe?g|png|tiff?|webp)$/i;
const UPLOAD_EXT = /^(jpe?g|png|tiff?|webp)$/;
export const MAX_UPLOAD = 100 * 1024 * 1024;
const LIMITS = { title: 120, year: 60, caption: 120, artist: 80, summary: 100 };
const LOOPBACK = /^(127(\.\d{1,3}){3}|localhost|\[::1\])$/;
const LOOPBACK_ADDRESS = /^(::ffff:)?127(\.\d{1,3}){3}$|^::1$/;
// Subprocess limits: git (fetch/push talk to GitHub) and the page generator (many pages can take a while).
const gitTimeout = () => Number(process.env.CMS_GIT_TIMEOUT_MS) || 60_000; // the env override is for scripts/check-cms.mjs
const GENERATOR_TIMEOUT = 15 * 60_000;

type Photo = { file?: string; caption?: string; hidden?: boolean; left?: string; right?: string; [key: string]: unknown };
type Artist = { id: string; name: string; photos: Photo[] };
type Collection = { id: string; title: string; year?: string; kind?: string; soon?: boolean; artists?: Artist[]; [key: string]: unknown };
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
const id = (value: unknown, field: string) => (typeof value === 'string' && ID.test(value) ? value : fail(`${field}: id no válido`));
const keysOnly = (value: unknown, allowed: string[], field: string) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(`${field}: se esperaba un objeto`);
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) fail(`${field}: campos no permitidos (${extra.join(', ')})`);
  return value as Record<string, unknown>;
};

// The changes the panel sends on Guardar, checked and applied to the catalog in place; returns the ids
// of the collections they touched.
// shortcut: photos are named by `file`, so hand-made entries without one can't be edited here; add a key if one ever needs it.
export function applyChanges(catalog: Catalog, body: unknown): string[] {
  const { collections } = keysOnly(body, ['collections'], 'cambios');
  if (!Array.isArray(collections)) return fail('cambios: falta la lista de colecciones');
  const touched: string[] = [];
  for (const raw of collections) {
    const change = keysOnly(raw, ['id', 'title', 'year', 'photos'], 'colección');
    const collection = catalog.collections.find((item) => item.id === id(change.id, 'colección')) ?? fail(`colección ${String(change.id)}: no existe`, 404);
    if ('title' in change) collection.title = plain(change.title, 'título', LIMITS.title, true);
    if ('year' in change) collection.year = plain(change.year, 'subtítulo', LIMITS.year);
    const photos = change.photos ?? [];
    if (!Array.isArray(photos)) fail('fotos: se esperaba una lista');
    for (const rawPhoto of photos as unknown[]) {
      const edit = keysOnly(rawPhoto, ['artist', 'file', 'hidden', 'caption'], 'foto');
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
    }
    touched.push(collection.id);
  }
  return touched;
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
      // Collections with uploads whose pages and photo lists Guardar has not regenerated yet.
      // shortcut: kept in memory, so a dev-server restart forgets it; derive it from source/ if that ever bites.
      const pending = new Set<string>();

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
      const hasSource = (collection: string) => stat(path.join(sourceDir, collection)).then((s) => s.isDirectory(), () => false);
      // A subprocess killed if it outlasts `ms`; it settles on close, error or the timeout, whichever comes
      // first, so a hung child (or a grandchild holding its pipes) never leaves the busy flag set.
      const runProcess = (command: string, args: string[], ms: number, onOutput: (text: string, isError: boolean) => void) =>
        new Promise<{ code: number; timedOut: boolean; error?: string }>((resolve) => {
          const child = spawn(command, args, { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
          const timer = setTimeout(() => { child.kill(); resolve({ code: -1, timedOut: true }); }, ms);
          const finish = (result: { code: number; timedOut: boolean; error?: string }) => { clearTimeout(timer); resolve(result); };
          child.stdout.setEncoding('utf8').on('data', (text: string) => onOutput(text, false));
          child.stderr.setEncoding('utf8').on('data', (text: string) => onOutput(text, true));
          child.on('error', (error) => finish({ code: -1, timedOut: false, error: error.message }));
          child.on('close', (code) => finish({ code: code ?? -1, timedOut: false }));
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
          pending: [...pending],
          collections: await Promise.all(catalog.collections.map(async (collection) => ({
            id: collection.id, title: collection.title, year: collection.year ?? '', kind: collection.kind ?? 'photobook', soon: Boolean(collection.soon),
            hasSource: await hasSource(collection.id),
            artists: (collection.artists ?? []).map((artist) => ({
              id: artist.id, name: artist.name,
              photos: artist.photos.map((photo) => ({ file: photo.file ?? null, caption: photo.caption ?? '', hidden: Boolean(photo.hidden), thumb: photo.right ? `/__cms/img/${collection.id}/${photo.right}` : null })),
            })),
          }))),
        };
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
        pending.add(collection.id);
        if (!artists.includes(artist)) { artists.push(artist); await writeCatalog(catalog); }
        return { saved: `source/collections/${collection.id}/${artist.id}/${name}`, artist: { id: artist.id, name: artist.name } };
      }

      // Guardar: the changes into collection.json, then the generator for the collections they touched
      // (and those uploads went to), its output streamed back as lines of JSON.
      async function save(request: IncomingMessage, response: ServerResponse) {
        const body = await readJson(request);
        const { catalog } = await readCatalog();
        const touched = applyChanges(catalog, body);
        await writeCatalog(catalog);
        const ids = [...new Set([...touched, ...pending])];
        const withSource = (await Promise.all(ids.map(async (item) => ((await hasSource(item)) ? item : null)))).filter((item): item is string => item !== null);
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
        const line = (value: object) => response.write(`${JSON.stringify(value)}\n`);
        line({ type: 'log', text: `collection.json guardado (${ids.join(', ') || 'sin cambios'})\n` });
        const finished = () => { for (const item of ids) pending.delete(item); };
        if (!withSource.length) { finished(); line({ type: 'done', ok: true, code: 0 }); response.end(); return; }
        line({ type: 'log', text: `bun scripts/build-photobook-pages.mjs ${withSource.join(' ')}\n` });
        const result = await runProcess(process.versions.bun ? process.execPath : 'bun', [path.join(root, 'scripts', 'build-photobook-pages.mjs'), ...withSource], GENERATOR_TIMEOUT,
          (text, isError) => line({ type: 'log', text, ...(isError ? { error: true } : {}) }));
        if (result.code === 0) finished();
        line({ type: 'done', ok: result.code === 0, code: result.code, ...(result.timedOut ? { text: `el generador no terminó en ${GENERATOR_TIMEOUT / 60_000} min; cancelado` } : result.error ? { text: result.error } : {}) });
        response.end();
      }

      // What Publicar would commit: the content's changes only, and anything that stops it.
      async function publishStatus() {
        const status = await git('status', '--porcelain=v1', '--untracked-files=all', '--', CONTENT);
        if (status.code) fail(`git status: ${status.out}`, 500);
        const staged = await git('diff', '--cached', '--name-only');
        const ahead = await git('log', '--name-only', '--format=', 'origin/main..HEAD');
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

      async function publish(request: IncomingMessage) {
        const body = keysOnly(await readJson(request), ['summary'], 'publicar');
        const summary = plain(body.summary ?? '', 'resumen', LIMITS.summary) || 'actualiza las colecciones';
        if (pending.size) fail(`Hay imágenes subidas sin regenerar (${[...pending].join(', ')}): pulsa Guardar antes de publicar.`, 409);
        const before = await publishStatus();
        if (before.stagedOther.length) fail(`Hay archivos preparados (staged) que no son contenido: ${before.stagedOther.join(', ')}. Sácalos del índice (git restore --staged) y vuelve a intentarlo.`, 409);
        if (!before.files.length && !before.ahead.length) fail('No hay nada que publicar: public/collections no tiene cambios ni commits sin subir.', 409);
        const fetched = await git('fetch', 'origin');
        if (fetched.code) fail(`git fetch falló: ${fetched.out}`, 502);
        if ((await git('merge-base', '--is-ancestor', 'origin/main', 'HEAD')).code) fail('No es fast-forward: origin/main tiene commits que tu copia no tiene. Trae los cambios (git pull --rebase origin main) y vuelve a publicar. No se ha hecho commit ni push.', 409);
        const ahead = (await git('log', '--name-only', '--format=', 'origin/main..HEAD')).out.split('\n').filter((file) => file && !file.startsWith(`${CONTENT}/`));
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
        const commit = await run('rev-parse', '--short', 'HEAD');
        const message = await run('log', '-1', '--format=%s');
        const pushed = await git('push', 'origin', 'HEAD:main');
        steps.push(`$ git push origin HEAD:main\n${pushed.out}`);
        if (pushed.code) fail(`git push falló: el commit ${commit} quedó en local, sin subir. Vuelve a pulsar Publicar para subirlo (no hará otro commit). Mira el registro.`, 502, { log: steps.join('\n') });
        return { ok: true, commit, message, files: before.files, ahead: before.ahead, log: steps.join('\n'), pagesUrl: PAGES_URL };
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
          if (!['POST /upload', 'POST /save', 'POST /publish'].includes(route)) fail('No existe', 404);
          if (busy) fail('Hay otra operación en curso; espera a que termine.', 409);
          busy = true;
          try {
            if (route === 'POST /upload') return send(response, 200, await upload(request, url.searchParams));
            if (route === 'POST /save') return await save(request, response);
            return send(response, 200, await publish(request));
          } finally { busy = false; }
        };
        run().catch((error: unknown) => {
          const known = error instanceof HttpError;
          if (!known) server.config.logger.error(`CMS: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
          if (response.headersSent) { response.end(`${JSON.stringify({ type: 'done', ok: false, text: String(error) })}\n`); return; }
          send(response, known ? error.status : 500, { error: error instanceof Error ? error.message : String(error), ...(known ? error.extra : {}) });
        });
      });
    },
  };
}
