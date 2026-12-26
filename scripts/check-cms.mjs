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
// connection, Host or Origin. Then T2 (odd/tasks/cms.md): a hung generator cut off, killed and waited
// for (S10), a failing regeneration naming its collection and «Descartar subida», a merge commit's
// changes in the publish guard, the intro text with its fit and preview (S11), the suggested captions
// and «Pegar pies» parsers (S12, S13), «Salud» (S18) and the deploy status against a mocked GitHub (S19).
// Screenshots of /admin/ (grid and table) at 1440 × 900 go to the system temp directory (Chrome; CHROME to override).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { planPaste, suggestCaption } from './cms/caption.ts';
import { matchArtist, slug } from './cms/match.ts';
import { deployState, isLoopback, privateMetadata } from './cms/plugin.ts';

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

// S12: captions suggested from the real data's file names; never a guess from a name that says nothing.
assert.equal(suggestCaption('25_07Jul_R2_Kentmere-400_03'), 'julio de 2025 · Kentmere 400');
assert.equal(suggestCaption('26_04Apr_Ilford-Delta-3200_09'), 'abril de 2026 · Ilford Delta 3200');
assert.equal(suggestCaption('01-25_06Jun_Eastman-Double-XX_09'), 'junio de 2025 · Eastman Double XX');
assert.equal(suggestCaption('04-26_02Feb_03Mar_Kentmere-400_19'), 'febrero y marzo de 2026 · Kentmere 400');
assert.equal(suggestCaption('25_08Aug_09Sep_R3_Kentmere-400_01.jpg'), 'agosto y septiembre de 2025 · Kentmere 400');
assert.equal(suggestCaption('25_10Oct_R2_Kodak-Cine-500T_36_upscayl_2x_ultramix-balanced-4x'), 'octubre de 2025 · Kodak Cine 500T');
assert.equal(suggestCaption('25_10Oct_Ektachrome-E100_21'), 'octubre de 2025 · Ektachrome E100');
for (const name of ['26938-4-scan-2', '18-26938-4-scan-2', '01-uno', '25_13Xyz_Kentmere-400_01', '25_07Jul', '', null]) assert.equal(suggestCaption(name), null, String(name));
ok('suggestCaption: month(s) and year in Spanish and the film from the scan names; null for a lab number');

// S13: «Pegar pies», one caption a line in row order.
assert.deepEqual(planPaste('uno\n\n  tres \r\n\n', 4), { captions: ['uno', null, 'tres', null], extra: 0, invalid: [] });
assert.deepEqual(planPaste('a\nb\nc', 2), { captions: ['a', 'b'], extra: 1, invalid: [] });
assert.deepEqual(planPaste(`${'x'.repeat(121)}\ncol1\tcol2\nbien`, 3).invalid, [0, 1]);
assert.deepEqual(planPaste('', 2), { captions: [null, null], extra: 0, invalid: [] });
ok('planPaste: blank lines keep the row, extra lines counted, lines the API would refuse flagged');

// S19: the runs of a commit as one state.
const run = (status, conclusion = null, url = `https://github.com/r/${status}`) => ({ status, conclusion, url });
assert.deepEqual(deployState([]), { state: 'waiting', url: null });
assert.deepEqual(deployState([run('queued')]), { state: 'queued', url: 'https://github.com/r/queued' });
assert.equal(deployState([run('completed', 'success'), run('in_progress')]).state, 'in_progress');
assert.equal(deployState([run('completed', 'success'), run('completed', 'skipped')]).state, 'success');
assert.deepEqual(deployState([run('in_progress'), run('completed', 'failure', 'https://github.com/r/f')]), { state: 'failure', url: 'https://github.com/r/f' });
assert.equal(deployState([run('completed', 'cancelled')]).state, 'failure');
ok('deployState: waiting, queued, in progress, success (skipped counts) and failure (a failed run wins)');

// S18: GPS and personal EXIF fields, read from what sharp writes.
const tagged = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#777' } }).jpeg()
  .withExif({ IFD0: { Artist: 'Diego Bajo', Make: 'Nikon' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 25/1 0/1' } }).toBuffer();
assert.deepEqual(privateMetadata((await sharp(tagged).metadata()).exif), ['Artist', 'GPS']);
const plainExif = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#777' } }).jpeg().withExif({ IFD0: { Make: 'Nikon', Software: 'scan' } }).toBuffer();
assert.deepEqual(privateMetadata((await sharp(plainExif).metadata()).exif), []);
assert.deepEqual(privateMetadata(undefined, Buffer.from('<x exif:GPSLatitude="40,25N"/>')), ['GPS']);
assert.deepEqual(privateMetadata(Buffer.from('Exif\0\0II*\0\xff\xff\xff\x7f', 'latin1')), []);
ok('privateMetadata: GPS and Artist found, camera make and software not; XMP GPS; a broken block reads as nothing');

// --- The temporary project. ---
mkdirSync(path.join(root, 'scripts'), { recursive: true });
mkdirSync(path.join(root, 'source/fonts'), { recursive: true });
mkdirSync(path.join(root, 'source/collections/muestra/ana_perez'), { recursive: true });
mkdirSync(path.join(root, 'public/collections/muestra'), { recursive: true });
copyFileSync(path.join(project, 'scripts/build-photobook-pages.mjs'), path.join(root, 'scripts/build-photobook-pages.mjs'));
copyFileSync(path.join(project, 'source/fonts/Archivo-Regular.ttf'), path.join(root, 'source/fonts/Archivo-Regular.ttf'));
symlinkSync(path.join(project, 'node_modules'), path.join(root, 'node_modules'), 'junction');
const sample = (width, height, color) => sharp({ create: { width, height, channels: 3, background: color } });
await sample(600, 400, '#a04030').jpeg().toFile(path.join(root, 'source/collections/muestra/ana_perez/01-uno.jpg'));
await sample(400, 600, '#3050a0').jpeg().toFile(path.join(root, 'source/collections/muestra/ana_perez/02-dos.jpg'));
// The intro's photo carries GPS and an Artist, for «Salud».
writeFileSync(path.join(root, 'source/collections/muestra/intro.jpg'), await sample(400, 600, '#556b2f').jpeg().withExif({ IFD0: { Artist: 'Diego Bajo' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 25/1 0/1' } }).toBuffer());
const catalog = {
  name: 'prueba',
  collections: [
    { id: 'muestra', artist: 'Colección 01', title: 'Muestra', year: '2025', kind: 'photobook', cover: 'cover.avif', sources: { cover: 'x' }, intro: { photo: 'intro', text: 'Primer párrafo de prueba.\n\nSegundo.' }, artists: [{ id: 'ana_perez', name: 'Ana Pérez', photos: [] }] },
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
  const response = await fetch(`${base}/__cms/${url}`, { method, signal: AbortSignal.timeout(90_000), headers: body && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json', ...headers } : headers, body: body instanceof Uint8Array ? body : body && JSON.stringify(body) });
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
  assert.deepEqual(muestra().intro, { ...catalog.collections[0].intro, left: 'intro-l.webp', right: 'intro-r.webp' });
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

  // R4-004: a write that fails keeps the file as it was and leaves no temporary file anywhere Publicar or
  // the user could commit it. R3-003: a folder where the temporary file goes fails the write even as root
  // (who ignores permissions); the read-only variant (collection.json on Windows, its folder elsewhere)
  // runs when not root, and proves the temporary file is removed.
  const dataFile = path.join(root, 'public/collections/collection.json');
  const tempPath = path.join(root, `.cms-collection.json.${process.pid}.tmp`);
  mkdirSync(tempPath);
  try {
    await rejects('temporary file path taken by a folder', api('POST', 'save', { collections: [{ id: 'muestra', title: 'No se escribe' }] }), 500);
  } finally { rmdirSync(tempPath); }
  if (process.getuid?.() !== 0) {
    const locked = process.platform === 'win32' ? dataFile : path.dirname(dataFile);
    chmodSync(locked, process.platform === 'win32' ? 0o444 : 0o555);
    try {
      await rejects('collection.json not writable', api('POST', 'save', { collections: [{ id: 'muestra', title: 'No se escribe' }] }), 500);
    } finally { chmodSync(locked, process.platform === 'win32' ? 0o644 : 0o755); }
  }
  assert.deepEqual([root, path.dirname(dataFile)].flatMap((dir) => readdirSync(dir).filter((name) => name.endsWith('.tmp'))), []);
  ok('a failed write leaves collection.json as it was and no temporary file behind (also as root)');

  // R3-001/R4-001/R3-002: a generator that outlives its timeout, ignores SIGTERM and leaves a grandchild
  // writing to its pipes: its output is cut off, nothing is written after the response ends, the
  // generator is gone before the response ends, and the panel is free again.
  const generatorPath = path.join(root, 'scripts/build-photobook-pages.mjs');
  const realGenerator = readFileSync(generatorPath);
  const pidsFile = path.join(tmp, 'pids.json');
  writeFileSync(generatorPath, `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
process.on('SIGTERM', () => {});
const child = spawn(process.execPath, ['-e', "setInterval(() => console.log('tarde'), 50)"], { stdio: ['ignore', 'inherit', 'inherit'] });
writeFileSync(${JSON.stringify(pidsFile)}, JSON.stringify([process.pid, child.pid]));
setInterval(() => console.log('generando'), 50);
`);
  process.env.CMS_GENERATOR_TIMEOUT_MS = '1500';
  process.env.CMS_KILL_GRACE_MS = '1000';
  let hung;
  try { hung = await api('POST', 'save', { collections: [{ id: 'muestra' }] }); } finally {
    delete process.env.CMS_GENERATOR_TIMEOUT_MS;
    delete process.env.CMS_KILL_GRACE_MS;
    writeFileSync(generatorPath, realGenerator);
  }
  const [generatorPid, grandchildPid] = JSON.parse(readFileSync(pidsFile, 'utf8'));
  try {
    assert.equal(hung.status, 200);
    assert.match(hung.log, /generando/);
    assert.equal(hung.done.ok, false);
    assert.match(hung.done.text, /no terminó en 1\.5 s; cancelado/);
    assert.equal(hung.done.failed.collection, 'muestra');
    assert.equal(hung.lines.at(-1).type, 'done', 'nothing after the final line');
    assert.throws(() => process.kill(generatorPid, 0), 'the generator is gone by the time the response ends');
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal((await api('GET', 'state')).status, 200, 'the server is still up');
    await save([]);
  } finally { try { process.kill(grandchildPid); } catch { /* already gone */ } }
  ok('a hung generator: output cut off at the timeout, killed and waited for, nothing written after the end, panel free');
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

  // R4-002: an upload the generator can't read fails Guardar naming the collection and why, and
  // «Descartar subida» moves it to source/.cms-rejected/ so Guardar, then Publicar, can go on.
  const broken = new Uint8Array([...png.subarray(0, 40), ...new Uint8Array(4000).fill(7)]);
  assert.equal((await upload({ collection: 'muestra', artist: 'ana_perez', filename: 'roto.png' }, broken)).body.saved, 'source/collections/muestra/ana_perez/05-roto.png');
  assert.equal((await upload({ collection: 'muestra', newArtist: 'Rota Nueva', filename: 'rota.png' }, broken)).body.saved, 'source/collections/muestra/rota_nueva/01-rota.png');
  result = await api('POST', 'save', { collections: [] });
  assert.equal(result.done.ok, false, result.log);
  assert.equal(result.done.failed.collection, 'muestra');
  assert.ok(result.done.failed.reason && !result.done.failed.reason.startsWith('código'), result.done.failed.reason);
  assert.equal(result.done.text, result.done.failed.reason);
  assert.deepEqual(result.done.failed.uploads, [{ file: 'source/collections/muestra/ana_perez/05-roto.png', unreadable: true }, { file: 'source/collections/muestra/rota_nueva/01-rota.png', unreadable: true }]);
  assert.deepEqual((await api('GET', 'state')).body.pending, ['muestra']);
  await rejects('publish while a broken upload waits', api('POST', 'publish', { summary: 'x' }), 409, /sin regenerar/);
  await rejects('discard a file that is not a pending upload', api('POST', 'discard', { collection: 'muestra', file: 'source/collections/muestra/ana_perez/01-uno.jpg' }), 404);
  await rejects('discard by traversal', api('POST', 'discard', { collection: 'muestra', file: 'source/collections/muestra/ana_perez/../../../../README.md' }), 404);
  await rejects('discard with a bad collection', api('POST', 'discard', { collection: '../muestra', file: 'x' }), 400);
  result = await api('POST', 'discard', { collection: 'muestra', file: 'source/collections/muestra/ana_perez/05-roto.png' });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.moved, 'source/.cms-rejected/muestra/ana_perez/05-roto.png');
  assert.ok(existsSync(path.join(root, result.body.moved)) && !existsSync(path.join(root, 'source/collections/muestra/ana_perez/05-roto.png')));
  result = await api('POST', 'discard', { collection: 'muestra', file: 'source/collections/muestra/rota_nueva/01-rota.png' });
  assert.equal(result.body.moved, 'source/.cms-rejected/muestra/rota_nueva/01-rota.png');
  assert.ok(!muestra().artists.some((a) => a.id === 'rota_nueva'), 'the artist made for the discarded upload goes');
  assert.deepEqual((await api('GET', 'state')).body.pending, ['muestra'], 'still to regenerate');
  await save([]);
  assert.deepEqual((await api('GET', 'state')).body.pending, []);
  assert.deepEqual(muestra().artists.find((a) => a.id === 'ana_perez').photos.map((p) => p.file), ['01-uno', '02-dos', '03-tres-foto', '04-cuatro']);
  ok('a failing regeneration names its collection and reason; «Descartar subida» moves the file aside and Guardar then clears pending');

  // --- S11: the intro text. ---
  let stateMuestra = (await api('GET', 'state')).body.collections.find((c) => c.id === 'muestra');
  assert.equal(stateMuestra.intro.text, 'Primer párrafo de prueba.\n\nSegundo.');
  assert.match(stateMuestra.intro.thumb, /^\/__cms\/img\/muestra\/intro-r\.webp\?v=\d+$/);
  assert.equal((await fetch(`${base}${stateMuestra.intro.thumb}`)).headers.get('content-type'), 'image/webp');
  assert.equal((await api('GET', 'state')).body.collections.find((c) => c.id === 'otra').intro, null);
  const introPage = path.join(root, 'public/collections/muestra/intro-r.webp');
  const introTime = statSync(introPage).mtimeMs;
  const textBeforePreview = jsonText();
  let preview = await api('POST', 'intro-preview', { collection: 'muestra', text: 'Un texto corto.\n\nDos párrafos.' });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.ok, true);
  assert.ok(preview.body.used > 0 && preview.body.used < preview.body.height / 2, JSON.stringify({ used: preview.body.used }));
  assert.equal(preview.body.height, 2226);
  assert.match(preview.body.image, /^data:image\/webp;base64,/);
  const longIntro = Array.from({ length: 60 }, () => 'palabra larga para llenar la página entera').join(' ');
  preview = await api('POST', 'intro-preview', { collection: 'muestra', text: longIntro });
  assert.equal(preview.body.ok, false);
  assert.ok(preview.body.used > preview.body.height);
  assert.equal(jsonText(), textBeforePreview, 'a preview writes nothing');
  assert.equal(statSync(introPage).mtimeMs, introTime, 'nor draws the page');
  await rejects('intro preview of an unknown collection', api('POST', 'intro-preview', { collection: 'nope', text: 'x' }), 404);
  await rejects('intro too long for its page', api('POST', 'save', { collections: [{ id: 'muestra', intro: { text: longIntro } }] }), 400, /no cabe en su página/);
  await rejects('intro on a collection without one', api('POST', 'save', { collections: [{ id: 'otra', intro: { text: 'x' } }] }), 400, /no tiene página de entrada/);
  await rejects('intro with a control character', api('POST', 'save', { collections: [{ id: 'muestra', intro: { text: 'a\u0007b' } }] }), 400, /texto plano/);
  await rejects('intro over 3000 characters', api('POST', 'save', { collections: [{ id: 'muestra', intro: { text: 'x'.repeat(3001) } }] }), 400, /3000/);
  await rejects('intro with another field', api('POST', 'save', { collections: [{ id: 'muestra', intro: { text: 'x', photo: 'otra' } }] }), 400, /no permitidos/);
  await save([{ id: 'muestra', intro: { text: '  Nuevo texto.\r\n\r\nOtro párrafo.  ' } }]);
  assert.deepEqual(muestra().intro, { photo: 'intro', text: 'Nuevo texto.\n\nOtro párrafo.', left: 'intro-l.webp', right: 'intro-r.webp' });
  assert.ok(statSync(introPage).mtimeMs > introTime, 'the intro page was redrawn');
  ok('intro text: state, a preview drawn by the generator without writing (fit measured), validated, saved and redrawn');

  // --- S18: «Salud». ---
  const big = path.join(root, 'source/collections/otra/grande.jpg');
  mkdirSync(path.dirname(big));
  writeFileSync(big, Buffer.concat([await sample(10, 10, '#000').jpeg().toBuffer(), Buffer.alloc(51 * 1024 * 1024)]));
  const bigPage = path.join(root, 'public/collections/muestra/grande.webp');
  writeFileSync(bigPage, Buffer.alloc(410 * 1024));
  let health = (await api('GET', 'health')).body;
  assert.equal(health.blocking, 0, JSON.stringify(health));
  const texts = (kind) => health.items.filter((item) => item.kind === kind).map((item) => item.text);
  assert.deepEqual(texts('caption'), ['Muestra editada: 5 de 5 fotos visibles sin pie']);
  assert.deepEqual(texts('metadata'), ['source/collections/muestra/intro.jpg: Artist, GPS']);
  assert.deepEqual(texts('size').sort(), ['public/collections/muestra/grande.webp: 410 KB (más de 400 KB)', 'source/collections/otra/grande.jpg: 51.0 MB (más de 50.0 MB)']);
  unlinkSync(big);
  unlinkSync(bigPage);
  const missingPage = path.join(root, 'public/collections/muestra/artists/ana_perez/01-uno-l.webp');
  copyFileSync(missingPage, path.join(tmp, 'page.webp'));
  unlinkSync(missingPage);
  // 02-dos is hidden: its pages may go (never drawn) without blocking.
  const hiddenPage = path.join(root, 'public/collections/muestra/artists/ana_perez/02-dos-r.webp');
  copyFileSync(hiddenPage, path.join(tmp, 'hidden.webp'));
  unlinkSync(hiddenPage);
  try {
    health = (await api('GET', 'health')).body;
    assert.equal(health.blocking, 1);
    assert.deepEqual(texts('pages'), ['muestra/ana_perez/01-uno: falta artists/ana_perez/01-uno-l.webp']);
    await rejects('publish with a page missing', api('POST', 'publish', { summary: 'x' }), 409, /Faltan páginas generadas \(1\): muestra\/ana_perez\/01-uno/);
  } finally { copyFileSync(path.join(tmp, 'page.webp'), missingPage); copyFileSync(path.join(tmp, 'hidden.webp'), hiddenPage); }
  assert.ok(existsSync(path.join(root, 'source/collections/muestra/intro.jpg')), 'Salud changes no file');
  ok('Salud: captions missing, big originals and pages, GPS/Artist metadata as warnings; a visible photo\'s missing page blocks Publicar, a hidden one\'s not');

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
  assert.equal(result.body.sha, git(root, 'rev-parse', 'HEAD'));
  ok('Publicar: commits only public/collections (README left out), pushes fast-forward to main');

  // --- S19: the deploy status, against a mocked GitHub API. ---
  const pushedSha = result.body.sha;
  const replies = [[], [{ status: 'queued' }], [{ status: 'in_progress' }], [{ status: 'completed', conclusion: 'success' }], [{ status: 'completed', conclusion: 'failure' }], 403];
  const asked = [];
  const github = http.createServer((request, response) => {
    asked.push(new URL(request.url, 'http://x').searchParams.get('head_sha'));
    const reply = replies.shift();
    if (reply === 403) { response.writeHead(403); response.end('{}'); return; }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ workflow_runs: reply.map((r) => ({ ...r, conclusion: r.conclusion ?? null, html_url: `https://github.com/bajo-code/portfolio/actions/runs/1` })) }));
  });
  await new Promise((resolve) => github.listen(0, '127.0.0.1', resolve));
  process.env.CMS_DEPLOY_API = `http://127.0.0.1:${github.address().port}/runs`;
  try {
    const states = [];
    for (let i = 0; i < 5; i++) states.push((await api('GET', `deploy?sha=${pushedSha}`)).body);
    assert.deepEqual(states.map((s) => s.state), ['waiting', 'queued', 'in_progress', 'success', 'failure']);
    assert.equal(states[3].url, 'https://github.com/bajo-code/portfolio/actions/runs/1');
    assert.deepEqual(asked, Array(5).fill(pushedSha));
    result = await api('GET', `deploy?sha=${pushedSha}`);
    assert.equal(result.status, 502);
    assert.match(result.body.error, /403.*límite/);
    await rejects('deploy with a bad sha', api('GET', 'deploy?sha=HEAD%3Brm'), 400, /sha/);
  } finally { delete process.env.CMS_DEPLOY_API; github.close(); }
  ok('deploy status: the pushed sha polled, waiting → queued → in progress → success, failure, a rate limit explained');

  await rejects('nothing to publish', api('POST', 'publish', { summary: 'x' }), 409, /nada que publicar/i);
  ok('Publicar with nothing to commit refuses');

  // R1-001: a merge commit's own changes (here README, edited while merging) count in the publish guard.
  git(root, 'checkout', '-q', '-b', 'lado');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'lado');
  git(root, 'checkout', '-q', 'main');
  git(root, 'merge', '-q', '--no-ff', '--no-commit', 'lado');
  git(root, 'add', 'README.md');
  git(root, 'commit', '-q', '-m', 'merge con README');
  status = await api('GET', 'publish');
  assert.deepEqual(status.body.aheadOther, ['README.md']);
  await rejects('publish with a merge commit touching README', api('POST', 'publish', { summary: 'x' }), 409, /README\.md/);
  git(root, 'reset', '-q', 'origin/main');
  git(root, 'branch', '-q', '-D', 'lado');
  assert.match(git(root, 'status', '--porcelain'), /README\.md/);
  ok('Publicar counts a merge commit\'s own changes (--diff-merges=first-parent)');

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
    for (const [name, query] of [['cms-admin-1440.png', ''], ['cms-admin-table-1440.png', '?vista=tabla']]) {
      const shot = path.join(tmpdir(), name);
      const profile = path.join(tmp, 'chrome');
      spawnSync(chrome, ['--headless=new', '--no-first-run', `--user-data-dir=${profile}`, '--window-size=1440,900', '--hide-scrollbars', '--virtual-time-budget=8000', `--screenshot=${shot}`, `${base}/admin/${query}`], { stdio: 'ignore', timeout: 60000 });
      assert.ok(existsSync(shot), 'screenshot written');
      console.log(`  screenshot: ${shot}`);
    }
  } else console.log(`  (no Chrome at ${chrome}: screenshot skipped)`);

  console.log(`check-cms: ${passed} checks passed.`);
} finally {
  await server.close();
  // The junction first, on its own, so removing the copy can never reach the real node_modules.
  try { unlinkSync(path.join(root, 'node_modules')); } catch { rmdirSync(path.join(root, 'node_modules')); }
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (error) { console.warn(`! could not remove ${tmp}: ${error.message}`); }
}
