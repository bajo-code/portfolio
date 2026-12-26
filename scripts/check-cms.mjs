// bun scripts/check-cms.mjs
//
// The local CMS (scripts/cms/plugin.ts, src/cms/) end to end, never on the real data: a temporary copy
// of a tiny project (collection.json, two sample originals, the page generator and its font) in a git
// repository with a local bare remote, served by a Vite dev server of this project's config with
// CMS_ROOT pointing at the copy. Checks hide/show, captions added, edited and cleared, Borrar hiding
// without deleting files, title and subtitle, uploads (existing artist, near-duplicate name asked
// about, new artist created), Guardar regenerating the pages, Publicar committing only
// public/collections and pushing fast-forward, refusing a non-fast-forward, nothing to commit and
// staged non-content files and a branch with non-content commits ahead, retrying a push that failed
// (or timed out) after its commit, refusing to publish uploads not yet regenerated, a failed write
// leaving no temporary file, and the API refusing traversal, bad input and a non-loopback
// connection, Host or Origin.
// A screenshot of /admin/ at 1440 × 900 goes to the system temp directory (Chrome; CHROME to override).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { matchArtist, slug } from './cms/match.ts';
import { isLoopback } from './cms/plugin.ts';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(tmpdir(), 'cms-'));
const root = path.join(tmp, 'site');
const remote = path.join(tmp, 'remote.git');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const json = () => JSON.parse(readFileSync(path.join(root, 'public/collections/collection.json'), 'utf8'));
const jsonText = () => readFileSync(path.join(root, 'public/collections/collection.json'), 'utf8');
const muestra = () => json().collections.find((c) => c.id === 'muestra');
const photo = (file, artist = 'ana_perez') => muestra().artists.find((a) => a.id === artist).photos.find((p) => p.file === file);
let passed = 0;
const ok = (label) => { passed++; console.log(`  ✓ ${label}`); };

// --- The near-match rules, pure. ---
const artists = [{ id: 'ana_perez', name: 'Ana Pérez' }, { id: 'jose_insaciable', name: 'José Insaciable' }, { id: 'the_radions', name: 'The Radions' }];
assert.equal(matchArtist('jose  INSACIABLE', artists).exact?.id, 'jose_insaciable');
assert.equal(matchArtist('ana_perez', artists).exact?.id, 'ana_perez');
assert.deepEqual(matchArtist('Ana Perz', artists).near.map((a) => a.id), ['ana_perez']);
assert.deepEqual(matchArtist('Jose Insaciabel', artists).near.map((a) => a.id), ['jose_insaciable']);
assert.deepEqual(matchArtist('Radions', artists).near.map((a) => a.id), ['the_radions']);
assert.deepEqual(matchArtist('Lúa Gómez', artists), { exact: null, near: [] });
assert.equal(slug('Lúa Gómez & Co.'), 'lua_gomez_co');
ok('matchArtist: accents/case/spaces exact, near by edit distance and containment, new names alone');

// R1-001: loopback Host and Origin headers are not enough; the connection itself must be local.
const fromAddress = (remoteAddress) => ({ headers: { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' }, socket: { remoteAddress } });
for (const address of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopback(fromAddress(address)), true, address);
for (const address of ['192.168.1.20', '10.0.0.2', '::ffff:10.0.0.2', 'fe80::1', '1127.0.0.1', '::ffff:127.0.0.1.evil', undefined]) assert.equal(isLoopback(fromAddress(address)), false, String(address));
ok('isLoopback: the connection must come from a loopback address, whatever Host and Origin say');
// A page served by another local server (another port) or an opaque origin must not drive the API.
const withOrigin = (origin) => ({ headers: { host: '127.0.0.1:5173', origin }, socket: { remoteAddress: '127.0.0.1' } });
assert.equal(isLoopback(withOrigin('http://localhost:5173')), true);
for (const origin of ['http://localhost:3000', 'http://127.0.0.1', 'null']) assert.equal(isLoopback(withOrigin(origin)), false, origin);
ok('isLoopback: the Origin must be on the same port as the panel');

// --- The temporary project. ---
mkdirSync(path.join(root, 'scripts'), { recursive: true });
mkdirSync(path.join(root, 'source/fonts'), { recursive: true });
mkdirSync(path.join(root, 'source/collections/muestra/ana_perez'), { recursive: true });
mkdirSync(path.join(root, 'public/collections'), { recursive: true });
copyFileSync(path.join(project, 'scripts/build-photobook-pages.mjs'), path.join(root, 'scripts/build-photobook-pages.mjs'));
copyFileSync(path.join(project, 'source/fonts/Archivo-Regular.ttf'), path.join(root, 'source/fonts/Archivo-Regular.ttf'));
symlinkSync(path.join(project, 'node_modules'), path.join(root, 'node_modules'), 'junction');
const sample = (width, height, color) => sharp({ create: { width, height, channels: 3, background: color } });
await sample(600, 400, '#a04030').jpeg().toFile(path.join(root, 'source/collections/muestra/ana_perez/01-uno.jpg'));
await sample(400, 600, '#3050a0').jpeg().toFile(path.join(root, 'source/collections/muestra/ana_perez/02-dos.jpg'));
const catalog = {
  name: 'prueba',
  collections: [
    { id: 'muestra', artist: 'Colección 01', title: 'Muestra', year: '2025', kind: 'photobook', cover: 'cover.avif', sources: { cover: 'x' }, artists: [{ id: 'ana_perez', name: 'Ana Pérez', photos: [] }] },
    { id: 'otra', title: 'Otra', year: '', kind: 'photobook', soon: true },
  ],
};
writeFileSync(path.join(root, 'public/collections/collection.json'), `${JSON.stringify(catalog, null, 2)}\n`);
writeFileSync(path.join(root, '.gitignore'), 'node_modules\nsource/collections/\n');
writeFileSync(path.join(root, 'README.md'), 'prueba\n');
const first = spawnSync(process.execPath, ['scripts/build-photobook-pages.mjs'], { cwd: root, encoding: 'utf8' });
assert.equal(first.status, 0, first.stderr);
git(tmp, 'init', '-q', '--bare', '-b', 'main', remote);
git(root, 'init', '-q', '-b', 'main');
git(root, 'config', 'user.email', 'cms@example.invalid');
git(root, 'config', 'user.name', 'CMS check');
git(root, 'add', '-A');
git(root, 'commit', '-q', '-m', 'start');
git(root, 'remote', 'add', 'origin', remote);
git(root, 'push', '-q', 'origin', 'main');
git(root, 'fetch', '-q', 'origin');

process.env.CMS_ROOT = root;
const { createServer } = await import('vite');
const server = await createServer({ configFile: path.join(project, 'vite.config.ts'), root: project, logLevel: 'warn', optimizeDeps: { noDiscovery: true, entries: [] }, server: { host: '127.0.0.1', port: 5190, open: false } });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const { port } = new URL(base);

// node:http, so Host and Origin can be anything.
const raw = (method, url, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: '127.0.0.1', port, method, path: url, headers }, (response) => {
    let text = '';
    response.setEncoding('utf8');
    response.on('data', (chunk) => { text += chunk; });
    response.on('end', () => resolve({ status: response.statusCode, text }));
  });
  request.on('error', reject);
  if (body) request.write(body);
  request.end();
});
const api = async (method, url, body, headers = {}) => {
  const response = await fetch(`${base}/__cms/${url}`, { method, headers: body && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json', ...headers } : headers, body: body instanceof Uint8Array ? body : body && JSON.stringify(body) });
  const text = await response.text();
  if (response.headers.get('content-type')?.includes('ndjson')) {
    const lines = text.trim().split('\n').map((line) => JSON.parse(line));
    return { status: response.status, lines, log: lines.filter((l) => l.type === 'log').map((l) => l.text).join(''), done: lines.find((l) => l.type === 'done') };
  }
  return { status: response.status, body: JSON.parse(text) };
};
const save = async (collections) => {
  const result = await api('POST', 'save', { collections });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.ok(result.done?.ok, `generator failed:\n${result.log}`);
  return result;
};
const rejects = async (label, promise, status, pattern) => {
  const before = jsonText();
  const result = await promise;
  assert.equal(result.status, status, `${label}: ${JSON.stringify(result.body ?? result.text)}`);
  if (pattern) assert.match(result.body?.error ?? result.text, pattern, label);
  assert.equal(jsonText(), before, `${label}: collection.json unchanged`);
};
const upload = (query, bytes) => api('POST', `upload?${new URLSearchParams(query)}`, bytes, { 'Content-Type': 'application/octet-stream' });
const png = new Uint8Array(await sample(500, 500, '#40a050').png().toBuffer());

try {
  console.log(`CMS on ${base}, data in ${root}`);
  const page = await fetch(`${base}/admin/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /src\/cms\/main\.tsx/);
  assert.equal((await fetch(`${base}/admin`, { redirect: 'manual' })).headers.get('location'), '/admin/');
  ok('/admin/ is served (and /admin redirects to it)');

  const state = await api('GET', 'state');
  assert.equal(state.status, 200);
  const m = state.body.collections.find((c) => c.id === 'muestra');
  assert.deepEqual(m.artists[0].photos.map((p) => p.file), ['01-uno', '02-dos']);
  const thumb = await fetch(`${base}${m.artists[0].photos[0].thumb}`);
  assert.equal(thumb.headers.get('content-type'), 'image/webp');
  ok('state lists the collections, artists and photos with their page thumbnails');

  // --- Security at the API boundary. ---
  await rejects('foreign Origin', raw('GET', '/__cms/state', { headers: { Origin: 'http://evil.example' } }), 403);
  await rejects('look-alike Origin', raw('POST', '/__cms/save', { headers: { Origin: 'http://127.0.0.1.evil.example', 'Content-Type': 'application/json' }, body: '{"collections":[]}' }), 403);
  await rejects('foreign Host', raw('GET', '/__cms/state', { headers: { Host: 'evil.example' } }), 403);
  const loopbackOrigin = await raw('GET', '/__cms/state', { headers: { Origin: `http://localhost:${port}` } });
  assert.equal(loopbackOrigin.status, 200);
  for (const url of ['/__cms/img/muestra/..%2F..%2F..%2FREADME.md', '/__cms/img/..%2F..%2Fscripts%2Fbuild-photobook-pages.mjs', '/__cms/img/muestra%2F..%2F..%2F..%2F.git%2Fconfig']) {
    const result = await raw('GET', url);
    assert.ok([403, 404].includes(result.status) && !result.text.includes('[core]') && !result.text.includes('prueba'), `${url}: ${result.status}`);
  }
  await rejects('traversal collection id', upload({ collection: '../muestra', artist: 'ana_perez', filename: 'a.png' }, png), 400, /colección/);
  await rejects('traversal artist id', upload({ collection: 'muestra', artist: '../../x', filename: 'a.png' }, png), 400, /artista/);
  await rejects('traversal artist in save', api('POST', 'save', { collections: [{ id: 'muestra', photos: [{ artist: '..', file: '01-uno', hidden: true }] }] }), 400);
  await rejects('unknown collection', api('POST', 'save', { collections: [{ id: 'nope', title: 'x' }] }), 404);
  await rejects('unknown photo', api('POST', 'save', { collections: [{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '../../01-uno', hidden: true }] }] }), 404);
  await rejects('empty title', api('POST', 'save', { collections: [{ id: 'muestra', title: '   ' }] }), 400, /vacío/);
  await rejects('caption with a newline', api('POST', 'save', { collections: [{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', caption: 'a\nb' }] }] }), 400, /texto plano/);
  await rejects('caption too long', api('POST', 'save', { collections: [{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', caption: 'x'.repeat(121) }] }] }), 400, /120/);
  await rejects('unknown field', api('POST', 'save', { collections: [{ id: 'muestra', cover: 'x.avif' }] }), 400, /no permitidos/);
  await rejects('hidden not boolean', api('POST', 'save', { collections: [{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', hidden: 'yes' }] }] }), 400);
  await rejects('not JSON', raw('POST', '/__cms/save', { headers: { 'Content-Type': 'text/plain' }, body: 'x' }), 415);
  await rejects('unsupported format', upload({ collection: 'muestra', artist: 'ana_perez', filename: 'a.gif' }, png), 400, /Formato/);
  await rejects('content not matching the extension', upload({ collection: 'muestra', artist: 'ana_perez', filename: 'a.jpg' }, png), 400, /contenido/);
  await rejects('upload to an unknown collection', upload({ collection: 'nope', artist: 'ana_perez', filename: 'a.png' }, png), 404);
  const huge = new Uint8Array(100 * 1024 * 1024 + 1);
  huge.set(png.subarray(0, 16));
  await rejects('too large', upload({ collection: 'muestra', artist: 'ana_perez', filename: 'a.png' }, huge), 413, /demasiado grande/);
  assert.ok(!existsSync(path.join(root, 'source/collections/x')) && !existsSync(path.join(tmp, 'x')));
  ok('API: non-loopback Origin/Host 403, traversal refused, ids/fields/captions/titles/uploads validated, collection.json untouched on refusal');

  // --- Hide, caption, title and subtitle; Guardar regenerates. ---
  const textBefore = jsonText();
  const pageBefore = statSync(path.join(root, 'public/collections/muestra/artists/ana_perez/02-dos-r.webp')).mtimeMs;
  let result = await save([{ id: 'muestra', title: 'Muestra editada', year: '2025 – 2026', photos: [{ artist: 'ana_perez', file: '01-uno', hidden: true }, { artist: 'ana_perez', file: '02-dos', caption: 'Hola «mundo»' }] }]);
  assert.match(result.log, /muestra\/ana_perez\/02-dos «Hola «mundo»»/);
  assert.equal(muestra().title, 'Muestra editada');
  assert.equal(muestra().year, '2025 – 2026');
  assert.equal(photo('01-uno').hidden, true);
  assert.equal(photo('02-dos').caption, 'Hola «mundo»');
  assert.ok(statSync(path.join(root, 'public/collections/muestra/artists/ana_perez/02-dos-r.webp')).mtimeMs > pageBefore, 'the captioned page was redrawn');
  assert.deepEqual(muestra().sources, { cover: 'x' });
  assert.deepEqual(json().collections[1], catalog.collections[1]);
  assert.equal(jsonText(), `${JSON.stringify(json(), null, 2)}\n`, '2-space format with a final newline');
  const oldLines = new Set(textBefore.split('\n'));
  const changedLines = jsonText().split('\n').filter((line) => !oldLines.has(line));
  assert.ok(changedLines.length <= 4, `only the edited lines change: ${changedLines.join(' | ')}`);
  assert.ok(!existsSync(`${path.join(root, 'public/collections/collection.json')}.${process.pid}.tmp`));
  ok('hide, caption add, title and subtitle saved; other fields and collections untouched; the page redrawn');

  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '02-dos', caption: 'Adiós' }] }]);
  assert.equal(photo('02-dos').caption, 'Adiós');
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '02-dos', caption: null }] }]);
  assert.ok(!('caption' in photo('02-dos')));
  ok('caption edited, then cleared (the field goes)');

  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', hidden: false }] }]);
  assert.ok(!('hidden' in photo('01-uno')));
  ok('Mostrar: hidden goes');

  // R4-004: a write that fails (collection.json read-only on Windows, its folder elsewhere) keeps the
  // file as it was and leaves no temporary file anywhere Publicar or the user could commit it.
  const dataFile = path.join(root, 'public/collections/collection.json');
  const locked = process.platform === 'win32' ? dataFile : path.dirname(dataFile);
  chmodSync(locked, process.platform === 'win32' ? 0o444 : 0o555);
  try {
    await rejects('collection.json not writable', api('POST', 'save', { collections: [{ id: 'muestra', title: 'No se escribe' }] }), 500);
  } finally { chmodSync(locked, process.platform === 'win32' ? 0o644 : 0o755); }
  assert.deepEqual([root, path.dirname(dataFile)].flatMap((dir) => readdirSync(dir).filter((name) => name.endsWith('.tmp'))), []);
  ok('a failed write leaves collection.json as it was and no temporary file behind');
  // Borrar sends the same change as Ocultar (src/cms/main.tsx): the photo hides, nothing is deleted.
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '02-dos', hidden: true }] }]);
  assert.equal(photo('02-dos').hidden, true);
  for (const file of ['source/collections/muestra/ana_perez/02-dos.jpg', 'public/collections/muestra/artists/ana_perez/02-dos-l.webp', 'public/collections/muestra/artists/ana_perez/02-dos-r.webp']) assert.ok(existsSync(path.join(root, file)), file);
  ok('Borrar hides: the original and its pages are kept');

  // --- Uploads. ---
  result = await upload({ collection: 'muestra', artist: 'ana_perez', filename: '../../tres foto.png' }, png);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.saved, 'source/collections/muestra/ana_perez/03-tres-foto.png');
  ok('upload to an existing artist: next NN, name made safe inside the artist folder');

  result = await upload({ collection: 'muestra', newArtist: 'Ana Perz', filename: 'cuatro.png' }, png);
  assert.equal(result.status, 409);
  assert.match(result.body.error, /¿Querías decir «Ana Pérez»\?/);
  assert.deepEqual(result.body.near.map((a) => a.id), ['ana_perez']);
  assert.ok(!existsSync(path.join(root, 'source/collections/muestra/ana_perz')));
  result = await upload({ collection: 'muestra', newArtist: 'ana  PÉREZ', filename: 'cuatro.png' }, png);
  assert.equal(result.body.saved, 'source/collections/muestra/ana_perez/04-cuatro.png');
  ok('near-duplicate name: «¿Querías decir…?» and nothing created; the same name normalised goes to the existing artist');

  result = await upload({ collection: 'muestra', newArtist: 'Lúa Gómez', filename: 'Lúa.JPG' }, new Uint8Array(await sample(300, 450, '#888').jpeg().toBuffer()));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.saved, 'source/collections/muestra/lua_gomez/01-Lua.jpg');
  assert.deepEqual(muestra().artists.find((a) => a.id === 'lua_gomez'), { id: 'lua_gomez', name: 'Lúa Gómez', photos: [] });
  result = await upload({ collection: 'muestra', newArtist: 'Ana Perz', confirmNew: '1', filename: 'cinco.webp' }, new Uint8Array(await sample(300, 300, '#222').webp().toBuffer()));
  assert.equal(result.body.saved, 'source/collections/muestra/ana_perz/01-cinco.webp');
  ok('new artist created (folder slug, name kept with its accents); a near match created only when confirmed');

  // R4-002: saved uploads wait for Guardar's regeneration (the panel counts them as unsaved, even after a
  // batch failed halfway) and Publicar refuses until it has run.
  assert.deepEqual((await api('GET', 'state')).body.pending, ['muestra']);
  await rejects('publish with uploads not regenerated', api('POST', 'publish', { summary: 'x' }), 409, /sin regenerar.*Guardar/);
  result = await save([]);
  assert.deepEqual((await api('GET', 'state')).body.pending, []);
  assert.deepEqual(muestra().artists.find((a) => a.id === 'ana_perez').photos.map((p) => p.file), ['01-uno', '02-dos', '03-tres-foto', '04-cuatro']);
  assert.equal(muestra().artists.find((a) => a.id === 'lua_gomez').name, 'Lúa Gómez');
  for (const file of ['ana_perez/03-tres-foto-r.webp', 'ana_perez/04-cuatro-l.webp', 'lua_gomez/01-Lua-r.webp', 'ana_perz/01-cinco-r.webp']) assert.ok(existsSync(path.join(root, 'public/collections/muestra/artists', file)), file);
  ok('Guardar regenerates the uploads\' pages and photo lists (pending until then, Publicar refused meanwhile)');

  // --- Publicar. ---
  writeFileSync(path.join(root, 'README.md'), 'cambiado sin preparar\n');
  let status = await api('GET', 'publish');
  assert.ok(status.body.files.length && status.body.files.every((f) => f.path.startsWith('public/collections/')), JSON.stringify(status.body.files));
  assert.deepEqual(status.body.stagedOther, []);
  result = await api('POST', 'publish', { summary: 'prueba del CMS' });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.pagesUrl, 'https://bajo-code.github.io/portfolio/');
  assert.equal(git(remote, 'log', '-1', '--format=%s', 'main'), 'content: prueba del CMS');
  assert.equal(git(remote, 'rev-parse', 'main'), git(root, 'rev-parse', 'HEAD'));
  const committed = git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n');
  assert.ok(committed.length && committed.every((file) => file.startsWith('public/collections/')), committed.join(', '));
  assert.equal(git(remote, 'show', 'main:README.md'), 'prueba');
  assert.match(git(root, 'status', '--porcelain'), /README\.md/);
  ok('Publicar: commits only public/collections (README left out), pushes fast-forward to main');

  await rejects('nothing to publish', api('POST', 'publish', { summary: 'x' }), 409, /nada que publicar/i);
  ok('Publicar with nothing to commit refuses');

  // R3-001: a push that fails after the commit leaves it local, says so, and Publicar then pushes it.
  const hook = path.join(remote, 'hooks', 'pre-receive');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n');
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '02-dos', caption: 'reintento' }] }]);
  const remoteBefore = git(remote, 'rev-parse', 'main');
  result = await api('POST', 'publish', { summary: 'reintento' });
  assert.equal(result.status, 502, JSON.stringify(result.body));
  assert.match(result.body.error, /push falló.*quedó en local.*Vuelve a pulsar Publicar/);
  assert.equal(git(remote, 'rev-parse', 'main'), remoteBefore, 'remote unchanged');
  const unpushed = git(root, 'log', '-1', '--format=%h %s');
  assert.equal(unpushed.split(' ').slice(1).join(' '), 'content: reintento');
  status = await api('GET', 'publish');
  assert.deepEqual(status.body.files, []);
  assert.deepEqual(status.body.ahead, [unpushed]);
  ok('Publicar: a push failing after the commit is explained, and the unpushed content commit is listed as publishable');

  // R4-003: a push that hangs is killed after the git timeout, reported, and the panel is free again.
  writeFileSync(hook, '#!/bin/sh\nsleep 8\nexit 1\n');
  process.env.CMS_GIT_TIMEOUT_MS = '3000';
  const started = Date.now();
  try { result = await api('POST', 'publish', { summary: 'x' }); } finally { delete process.env.CMS_GIT_TIMEOUT_MS; }
  assert.equal(result.status, 502, JSON.stringify(result.body));
  assert.match(result.body.log, /git push: sin respuesta en 3 s; cancelado/);
  assert.ok(Date.now() - started < 7000, `took ${Date.now() - started} ms`);
  assert.equal(git(remote, 'rev-parse', 'main'), remoteBefore, 'remote unchanged');
  writeFileSync(hook, '#!/bin/sh\nexit 0\n');
  result = await api('POST', 'publish', { summary: 'no se usa' });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(git(remote, 'rev-parse', 'main'), git(root, 'rev-parse', 'HEAD'));
  assert.equal(git(remote, 'log', '-1', '--format=%s', 'main'), 'content: reintento');
  assert.equal(git(root, 'rev-list', '--count', `${remoteBefore}..HEAD`), '1', 'no second commit');
  ok('Publicar: a hung push times out (reported, busy released); the retry pushes the local commit without another');

  // R3-002: a branch carrying an unpublished commit that touches other files is refused.
  git(root, 'commit', '-q', '-m', 'docs en local', 'README.md');
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '02-dos', caption: 'con docs' }] }]);
  const headWithDocs = git(root, 'rev-parse', 'HEAD');
  const remoteNow = git(remote, 'rev-parse', 'main');
  status = await api('GET', 'publish');
  assert.deepEqual(status.body.aheadOther, ['README.md']);
  result = await api('POST', 'publish', { summary: 'x' });
  assert.equal(result.status, 409, JSON.stringify(result.body));
  assert.match(result.body.error, /commits sin publicar que tocan otros archivos \(README\.md\)/);
  assert.equal(git(remote, 'rev-parse', 'main'), remoteNow, 'remote unchanged');
  assert.equal(git(root, 'rev-parse', 'HEAD'), headWithDocs, 'no local commit made');
  ok('Publicar refuses a branch with an unpublished non-content commit ahead of origin/main');
  // Reverted in a later commit, it still goes out in the history: still refused.
  git(root, 'revert', '--no-edit', 'HEAD');
  status = await api('GET', 'publish');
  assert.deepEqual(status.body.aheadOther, ['README.md']);
  result = await api('POST', 'publish', { summary: 'x' });
  assert.equal(result.status, 409, JSON.stringify(result.body));
  assert.equal(git(remote, 'rev-parse', 'main'), remoteNow, 'remote unchanged');
  ok('Publicar refuses a non-content commit even after its revert (it would still be pushed)');

  const other = path.join(tmp, 'other');
  git(tmp, 'clone', '-q', remote, other);
  git(other, 'config', 'user.email', 'other@example.invalid');
  git(other, 'config', 'user.name', 'Other');
  writeFileSync(path.join(other, 'otro.txt'), 'otro\n');
  git(other, 'add', 'otro.txt');
  git(other, 'commit', '-q', '-m', 'elsewhere');
  git(other, 'push', '-q', 'origin', 'main');
  const remoteHead = git(remote, 'rev-parse', 'main');
  const localHead = git(root, 'rev-parse', 'HEAD');
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', caption: 'nuevo' }] }]);
  result = await api('POST', 'publish', { summary: 'x' });
  assert.equal(result.status, 409);
  assert.match(result.body.error, /fast-forward/);
  assert.equal(git(remote, 'rev-parse', 'main'), remoteHead, 'remote unchanged');
  assert.equal(git(root, 'rev-parse', 'HEAD'), localHead, 'no local commit made');
  ok('Publicar refuses a non-fast-forward (no commit, no push, explained)');

  writeFileSync(path.join(root, 'notes.txt'), 'staged\n');
  git(root, 'add', 'notes.txt');
  status = await api('GET', 'publish');
  assert.deepEqual(status.body.stagedOther, ['notes.txt']);
  result = await api('POST', 'publish', { summary: 'x' });
  assert.equal(result.status, 409);
  assert.match(result.body.error, /notes\.txt/);
  assert.equal(git(remote, 'rev-parse', 'main'), remoteHead);
  ok('Publicar refuses while non-content files are staged');

  // --- A look at the panel. ---
  const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  if (existsSync(chrome)) {
    const shot = path.join(tmpdir(), 'cms-admin-1440.png');
    const profile = path.join(tmp, 'chrome');
    spawnSync(chrome, ['--headless=new', '--no-first-run', `--user-data-dir=${profile}`, '--window-size=1440,900', '--hide-scrollbars', '--virtual-time-budget=8000', `--screenshot=${shot}`, `${base}/admin/`], { stdio: 'ignore', timeout: 60000 });
    assert.ok(existsSync(shot), 'screenshot written');
    console.log(`  screenshot: ${shot}`);
  } else console.log(`  (no Chrome at ${chrome}: screenshot skipped)`);

  console.log(`check-cms: ${passed} checks passed.`);
} finally {
  await server.close();
  // The junction first, on its own, so removing the copy can never reach the real node_modules.
  try { unlinkSync(path.join(root, 'node_modules')); } catch { rmdirSync(path.join(root, 'node_modules')); }
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (error) { console.warn(`! could not remove ${tmp}: ${error.message}`); }
}
