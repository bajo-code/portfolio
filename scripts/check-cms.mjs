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
// Then T3: the history and «Deshacer» (S20: refusing a commit touching other files, unpublished content
// changes and a revert that conflicts, which is aborted; a clean one published), hidden photos' pages not
// drawn again, the framing (S14: the original, a preview drawn by the generator without writing, focus and
// crop validated, saved and cleared) and the reorder (S15: originals renumbered, a failure halfway rolled
// back, captions and framing following their photo, the old pages removed, the artists' order).
// Then S2 of odd/tasks/site-tweaks-2.md: the intro spread as text (intro-l) then photo (intro-r), the intro
// photo's framing, «Cambiar foto de entrada» (the old photo moved to source/.cms-rejected/) and its caption (on intro-r only).
// Screenshots of /admin/ (grid, table, framing and the intro's framing) at 1440 × 900 go to the system temp directory (Chrome; CHROME to override).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { planPaste, suggestCaption } from './cms/caption.ts';
import { latest } from './cms/latest.ts';
import { matchArtist, slug } from './cms/match.ts';
import { deployState, isContent, isLoopback, privateMetadata, renumberPlan, rowOrder } from './cms/plugin.ts';
import { shownPolaroids } from '../vite.config.ts';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(tmpdir(), 'cms-'));
const root = path.join(tmp, 'site');
const remote = path.join(tmp, 'remote.git');
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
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

// S15: the renumbering plan: NN from 01 in the new order, the rest of each name kept; only the folder's originals.
assert.deepEqual(renumberPlan(['01-a.jpg', '02-b.png', 'notes.txt', '.cms-x.tmp'], ['02-b', '01-a']), [{ file: '02-b', from: '02-b.png', to: '01-b.png', stem: '01-b' }, { file: '01-a', from: '01-a.jpg', to: '02-a.jpg', stem: '02-a' }]);
assert.equal(renumberPlan(['01-a.jpg', '02-b.png'], ['01-a']), null, 'an original left out');
assert.equal(renumberPlan(['01-a.jpg'], ['01-a', '02-b']), null, 'a file with no original');
assert.equal(renumberPlan(['01-a.jpg', '01-a.png'], ['01-a', '01-a']), null, 'two originals with one stem');
assert.equal(renumberPlan(Array.from({ length: 100 }, (_, i) => `${i + 1}-x${i}.jpg`), Array.from({ length: 100 }, (_, i) => `${i + 1}-x${i}`))[0].to, '001-x0.jpg');
ok('renumberPlan: new NN in the given order, names kept, a folder that does not match refused, 3 digits from 100 photos');

// S18: GPS and personal EXIF fields, read from what sharp writes.
const tagged = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#777' } }).jpeg()
  .withExif({ IFD0: { Artist: 'Diego Bajo', Make: 'Nikon' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 25/1 0/1' } }).toBuffer();
assert.deepEqual(privateMetadata((await sharp(tagged).metadata()).exif), ['Artist', 'GPS']);
const plainExif = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#777' } }).jpeg().withExif({ IFD0: { Make: 'Nikon', Software: 'scan' } }).toBuffer();
assert.deepEqual(privateMetadata((await sharp(plainExif).metadata()).exif), []);
assert.deepEqual(privateMetadata(undefined, Buffer.from('<x exif:GPSLatitude="40,25N"/>')), ['GPS']);
assert.deepEqual(privateMetadata(Buffer.from('Exif\0\0II*\0\xff\xff\xff\x7f', 'latin1')), []);
ok('privateMetadata: GPS and Artist found, camera make and software not; XMP GPS; a broken block reads as nothing');

// R4-004: only the newest preview counts: a newer request aborts the older, whose late answer is dropped.
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
const previews = latest();
const [late, fresh] = [deferred(), deferred()];
let oldSignal;
const older = previews.run((signal) => { oldSignal = signal; return late.promise; });
const newer = previews.run(() => fresh.promise);
assert.equal(oldSignal.aborted, true, 'the older request is aborted');
fresh.resolve('nueva');
late.resolve('vieja');
assert.deepEqual([await older, await newer], [null, { value: 'nueva' }], 'the older answer, arriving last, is dropped');
await assert.rejects(previews.run(() => Promise.reject(new Error('falla'))), /falla/, 'the current request\'s error is reported');
const cancelled = deferred();
const gone = previews.run(() => cancelled.promise);
previews.cancel();
cancelled.resolve('tarde');
assert.equal(await gone, null, 'nothing after cancel (the dialog closed)');
ok('latest: a newer preview aborts the older one, an out-of-order answer is dropped, cancel drops the last');

// S16-S17: what Publicar commits (and Deshacer reverts): content only, never code or docs.
for (const file of ['public/collections/collection.json', 'public/collections/x/cover.avif', 'public/polaroids/2024-maría.jpg', 'public/polaroids/2023-ana.AVIF', 'public/images/about-hero.avif', 'public/images/about-hero.webp']) assert.equal(isContent(file), true, file);
for (const file of ['public/polaroids/README.md', 'public/polaroids/sub/2024-x.jpg', 'public/polaroids/x.js', 'public/images/logo.png', 'public/collections', 'src/main.tsx', 'vite.config.ts', 'README.md', 'public/site.json']) assert.equal(isContent(file), false, file);
ok('isContent: collections, Polaroid images and the about photo; not the Polaroids README, other images, code or docs');

// R3-003: the CMS writes the row in the site's order (photobooks, letter, frame); the real data already is, so a write moves nothing.
const realCollections = JSON.parse(readFileSync(path.join(project, 'public/collections/collection.json'), 'utf8')).collections;
assert.deepEqual(rowOrder(realCollections).map((c) => c.id), realCollections.map((c) => c.id));
ok('rowOrder: the real collection.json is already in row order (a CMS write keeps it)');

// --- The temporary project. ---
mkdirSync(path.join(root, 'scripts'), { recursive: true });
mkdirSync(path.join(root, 'source/fonts'), { recursive: true });
mkdirSync(path.join(root, 'source/collections/muestra/ana_perez'), { recursive: true });
mkdirSync(path.join(root, 'public/collections/muestra'), { recursive: true });
copyFileSync(path.join(project, 'scripts/build-photobook-pages.mjs'), path.join(root, 'scripts/build-photobook-pages.mjs'));
copyFileSync(path.join(project, 'scripts/optimize-images.mjs'), path.join(root, 'scripts/optimize-images.mjs'));
// S17: the letter's text, the Polaroids' folder and the about photo.
mkdirSync(path.join(root, 'public/collections/letter'), { recursive: true });
writeFileSync(path.join(root, 'public/collections/letter/poem.txt'), 'Texto pendiente\n');
mkdirSync(path.join(root, 'public/polaroids'), { recursive: true });
writeFileSync(path.join(root, 'public/polaroids/README.md'), 'polaroids\n');
mkdirSync(path.join(root, 'public/images'), { recursive: true });
for (const format of ['avif', 'webp']) await sharp({ create: { width: 64, height: 48, channels: 3, background: '#666' } })[format]().toFile(path.join(root, `public/images/about-hero.${format}`));
copyFileSync(path.join(project, 'source/fonts/Archivo-Regular.ttf'), path.join(root, 'source/fonts/Archivo-Regular.ttf'));
symlinkSync(path.join(project, 'node_modules'), path.join(root, 'node_modules'), 'junction');
const sample = (width, height, color) => sharp({ create: { width, height, channels: 3, background: color } });
await sample(600, 400, '#a04030').jpeg().toFile(path.join(root, 'source/collections/muestra/ana_perez/01-uno.jpg'));
await sample(400, 600, '#3050a0').jpeg().toFile(path.join(root, 'source/collections/muestra/ana_perez/02-dos.jpg'));
// The intro's photo carries GPS and an Artist, for «Salud».
writeFileSync(path.join(root, 'source/collections/muestra/intro.jpg'), await sample(400, 600, '#556b2f').jpeg().withExif({ IFD0: { Artist: 'Diego Bajo' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 25/1 0/1' } }).toBuffer());
const about = { poem: ['Andar y andar,', 'nada más.'], poemAuthor: 'Facundo Cabral' };
const catalog = {
  name: 'prueba',
  polaroids: { open: false, hidden: [] },
  about,
  collections: [
    { id: 'muestra', artist: 'Colección 01', title: 'Muestra', year: '2025', kind: 'photobook', cover: 'cover.avif', sources: { cover: 'x' }, intro: { photo: 'intro', text: 'Primer párrafo de prueba.\n\nSegundo.' }, artists: [{ id: 'ana_perez', name: 'Ana Pérez', photos: [] }] },
    { id: 'otra', title: 'Otra', year: '', kind: 'photobook', soon: true },
    { id: 'letter', title: 'Carta', year: '', kind: 'letter', soon: true, poem: 'poem.txt' },
    { id: 'about', title: 'Sobre mí', year: '', kind: 'about-frame' },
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
// Its own dependency cache: the shared node_modules/.vite would be rewritten without the site's deps
// (noDiscovery), and a dev server already running on the project would answer 504 for them.
const server = await createServer({ configFile: path.join(project, 'vite.config.ts'), root: project, cacheDir: path.join(tmp, 'vite-cache'), logLevel: 'warn', optimizeDeps: { noDiscovery: true, entries: [] }, server: { host: '127.0.0.1', port: 5190, open: false } });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const { port } = new URL(base);
// R4-004: what the dev server tells the open tabs.
const sent = [];
const wsSend = server.ws.send.bind(server.ws);
server.ws.send = (...args) => { sent.push(args[0]); return wsSend(...args); };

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
const save = async (collections, extra = {}) => {
  const result = await api('POST', 'save', { collections, ...extra });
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

  // R4-004: collection.json touched without a change to `polaroids` (a caption saved) reloads no tab; a change to
  // the Polaroids reloads only the pages that loaded their list (the site's), never a full reload of /admin.
  server.watcher.emit('all', 'change', path.join(project, 'public/collections/collection.json'));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(sent, [], 'nothing sent for collection.json without a Polaroids change');
  server.watcher.emit('all', 'add', path.join(project, 'public/polaroids/2099-prueba.jpg'));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(sent.map((message) => message.event ?? message.type), ['polaroids:changed']);
  sent.length = 0;
  const virtualPolaroids = await (await fetch(`${base}/@id/__x00__virtual:polaroids`)).text();
  assert.match(virtualPolaroids, /polaroids:changed[\s\S]*location\.reload/, 'the site\'s list reloads its own page');
  ok('R4-004: no reload for collection.json without a Polaroids change; a Polaroids change only reloads pages showing them (not /admin)');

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
  try {
    const saving = api('POST', 'save', { collections: [{ id: 'muestra' }] });
    // R3-004: while Guardar runs (it may be renaming the originals) the framing refuses rather than read them.
    await new Promise((resolve) => setTimeout(resolve, 400));
    const during = await api('POST', 'frame-preview', { collection: 'muestra', artist: 'ana_perez', file: '01-uno' });
    assert.equal(during.status, 409, JSON.stringify(during.body));
    assert.match(during.body.error, /Se está guardando/);
    assert.equal((await raw('GET', '/__cms/original?collection=muestra&artist=ana_perez&file=01-uno')).status, 409);
    hung = await saving;
  } finally {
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
  ok('R3-004: frame-preview and /original refuse (409) while Guardar runs');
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
  assert.match(stateMuestra.intro.thumb, /^\/__cms\/img\/muestra\/intro-l\.webp\?v=\d+$/, 'the text page is the left one (S2 of site-tweaks-2)');
  assert.equal((await fetch(`${base}${stateMuestra.intro.thumb}`)).headers.get('content-type'), 'image/webp');
  assert.equal((await api('GET', 'state')).body.collections.find((c) => c.id === 'otra').intro, null);
  const introPage = path.join(root, 'public/collections/muestra/intro-l.webp');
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
    // Guardar redraws the visible photo's missing page, not the hidden one's (L7: la_perra_blanco).
    await save([{ id: 'muestra' }]);
    assert.ok(existsSync(missingPage), 'the visible photo\'s page is drawn again');
    assert.ok(!existsSync(hiddenPage), 'the hidden photo\'s deleted page is not drawn again');
  } finally { copyFileSync(path.join(tmp, 'page.webp'), missingPage); copyFileSync(path.join(tmp, 'hidden.webp'), hiddenPage); }
  assert.ok(existsSync(path.join(root, 'source/collections/muestra/intro.jpg')), 'Salud changes no file');
  ok('Salud: captions missing, big originals and pages, GPS/Artist metadata as warnings; a visible photo\'s missing page blocks Publicar, a hidden one\'s not');

  // --- S16: collections. ---
  const ids = () => json().collections.map((c) => c.id);
  await rejects('new collection with a bad id', api('POST', 'collection', { id: '../x', title: 'X' }), 400, /id/);
  await rejects('new collection with an id taken', api('POST', 'collection', { id: 'muestra', title: 'X' }), 409, /Ya hay una colección/);
  await rejects('new collection without a title', api('POST', 'collection', { id: 'nueva', title: '  ' }), 400, /vacío/);
  await rejects('new collection past the photobooks', api('POST', 'collection', { id: 'nueva', title: 'X', position: 3 }), 400, /posición: de 0 a 2/);
  await rejects('new collection with another field', api('POST', 'collection', { id: 'nueva', title: 'X', cover: 'x.avif' }), 400, /no permitidos/);
  result = await api('POST', 'collection', { id: 'nueva', title: 'Nueva colección', year: '2027', position: 0 });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(ids(), ['nueva', 'muestra', 'otra', 'letter', 'about'], 'at its position, the letter and the frame still last');
  assert.deepEqual(json().collections[0], { id: 'nueva', title: 'Nueva colección', year: '2027', kind: 'photobook', color: '#efece5', accent: '#26231f', soon: true, photobookPageCount: 4, artists: [] });
  assert.ok(statSync(path.join(root, 'public/collections/nueva')).isDirectory());
  ok('Nueva colección: validated, created locked at its position with its folder; the letter and the frame stay last');

  const coverUpload = (query, bytes) => api('POST', `cover?${new URLSearchParams(query)}`, bytes, { 'Content-Type': 'application/octet-stream' });
  const red = new Uint8Array(await sample(1200, 1200, '#c03020').jpeg().toBuffer());
  await rejects('cover in another format', coverUpload({ collection: 'nueva', kind: 'cover', filename: 'p.webp' }, red), 400, /jpg o png/);
  await rejects('cover whose content is not its format', coverUpload({ collection: 'nueva', kind: 'cover', filename: 'p.png' }, red), 400, /contenido/);
  await rejects('cover of the letter', coverUpload({ collection: 'letter', kind: 'cover', filename: 'p.jpg' }, red), 400, /fotolibro/);
  await rejects('cover of an unknown kind', coverUpload({ collection: 'nueva', kind: 'spine', filename: 'p.jpg' }, red), 400, /tipo/);
  result = await coverUpload({ collection: 'nueva', kind: 'cover', filename: 'portada.JPG' }, red);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const nueva = () => json().collections.find((c) => c.id === 'nueva');
  assert.deepEqual([nueva().cover, nueva().coverSmall], ['cover.avif', 'cover-small.avif']);
  const nuevaDir = path.join(root, 'public/collections/nueva');
  assert.deepEqual(readdirSync(nuevaDir).sort(), ['cover-small.avif', 'cover-small.webp', 'cover.avif', 'cover.webp'], 'converted, the jpg removed');
  // Read from buffers: sharp keeps a file it opened by name open, and on Windows the next upload could not move it.
  const image = (file) => sharp(readFileSync(path.join(nuevaDir, file)));
  assert.deepEqual([(await image('cover.avif').metadata()).width, (await image('cover-small.webp').metadata()).width], [1024, 640]);
  const smallColour = async () => [...(await image('cover-small.webp').raw().toBuffer()).subarray(0, 3)];
  assert.ok((await smallColour())[0] > 150, 'the small copy is the red cover');
  result = await coverUpload({ collection: 'nueva', kind: 'cover', filename: 'otra.png' }, new Uint8Array(await sample(800, 800, '#2040c0').png().toBuffer()));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.ok((await smallColour())[2] > 150, 'a new cover gets a new small copy (optimize-images makes it only when missing)');
  result = await coverUpload({ collection: 'nueva', kind: 'photobookBack', filename: 'atras.jpg' }, red);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(nueva().photobookBack, 'photobook-back.avif');
  assert.ok(existsSync(path.join(nuevaDir, 'photobook-back.webp')));
  // A failing script: collection.json, the cover and its small copy as they were, nothing left behind.
  const optimizer = path.join(root, 'scripts/optimize-images.mjs');
  const realOptimizer = readFileSync(optimizer);
  const coverBytes = readFileSync(path.join(nuevaDir, 'cover.avif'));
  writeFileSync(optimizer, "import { writeFileSync } from 'node:fs'; writeFileSync(new URL('../public/collections/nueva/cover.avif', import.meta.url), 'a medias'); console.error('Error: fallo de prueba'); process.exit(1);\n");
  try {
    await rejects('a failing optimize-images', coverUpload({ collection: 'nueva', kind: 'cover', filename: 'p.jpg' }, red), 500, /optimize-images\.mjs falló.*queda como estaba/);
  } finally { writeFileSync(optimizer, realOptimizer); }
  assert.ok(readFileSync(path.join(nuevaDir, 'cover.avif')).equals(coverBytes), 'the cover is put back');
  assert.deepEqual(readdirSync(nuevaDir).sort(), ['cover-small.avif', 'cover-small.webp', 'cover.avif', 'cover.webp', 'photobook-back.avif', 'photobook-back.webp']);
  assert.ok(!readdirSync(path.join(root, 'source')).some((name) => name.startsWith('.cms-old')), 'nothing set aside is left');
  ok('cover and back page: jpg/png validated, converted by optimize-images (AVIF, WebP, a new small copy); a failure puts everything back');

  await rejects('order naming the letter', api('POST', 'save', { collections: [], order: ['muestra', 'otra', 'nueva', 'letter'] }), 400, /orden de colecciones/);
  await rejects('order missing one', api('POST', 'save', { collections: [], order: ['muestra', 'otra'] }), 400, /orden de colecciones/);
  await save([], { order: ['muestra', 'otra', 'nueva'] });
  assert.deepEqual(ids(), ['muestra', 'otra', 'nueva', 'letter', 'about']);
  // R3-003: a collection.json with the letter first (edited by hand) is put in row order on write, not refused.
  const shuffled = json();
  shuffled.collections = [shuffled.collections[3], ...shuffled.collections.filter((_, i) => i !== 3)];
  writeFileSync(path.join(root, 'public/collections/collection.json'), `${JSON.stringify(shuffled, null, 2)}\n`);
  await save([{ id: 'otra', title: 'Otra' }]);
  assert.deepEqual(ids(), ['muestra', 'otra', 'nueva', 'letter', 'about']);
  await rejects('lock the frame', api('POST', 'save', { collections: [{ id: 'about', soon: true }] }), 400, /marco/);
  await rejects('lock not a boolean', api('POST', 'save', { collections: [{ id: 'nueva', soon: 'no' }] }), 400, /próximamente/);
  await save([{ id: 'nueva', soon: false }, { id: 'letter', soon: false }]);
  assert.ok(!('soon' in nueva()) && !('soon' in json().collections.find((c) => c.id === 'letter')), 'unlocked: soon goes');
  await save([{ id: 'nueva', soon: true }, { id: 'letter', soon: true }]);
  assert.equal(nueva().soon, true);
  assert.deepEqual((await api('GET', 'state')).body.collections.map((c) => [c.id, c.soon]), [['muestra', false], ['otra', true], ['nueva', true], ['letter', true], ['about', false]]);
  ok('order of the row (photobooks only; the letter and the frame pinned) and the «Próximamente» lock (not the frame) saved');

  // --- S17: Polaroids, the letter, /about. ---
  const polaroid = (query, bytes) => api('POST', `polaroid?${new URLSearchParams(query)}`, bytes, { 'Content-Type': 'application/octet-stream' });
  const scan = new Uint8Array(await sample(400, 400, '#777').jpeg().toBuffer());
  const polaroidsDir = path.join(root, 'public/polaroids');
  await rejects('polaroid with a bad year', polaroid({ year: '20x4', name: 'Ana', filename: 'a.jpg' }, scan), 400, /año/);
  await rejects('polaroid without a name', polaroid({ year: '2024', name: '¡!', filename: 'a.jpg' }, scan), 400, /letras o números/);
  await rejects('polaroid in another format', polaroid({ year: '2024', name: 'Ana', filename: 'a.gif' }, scan), 400, /Formato/);
  await rejects('polaroid whose content is not its format', polaroid({ year: '2024', name: 'Ana', filename: 'a.png' }, scan), 400, /contenido/);
  result = await polaroid({ year: '2024', name: 'María  José', filename: 'IMG_1.JPG' }, scan);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result.body, { saved: 'public/polaroids/2024-maría-josé.jpg', id: '2024-maría-josé' });
  await rejects('a second polaroid with that year and name', polaroid({ year: '2024', name: 'maría josé', filename: 'b.jpg' }, scan), 409, /Ya hay una polaroid/);
  assert.equal((await polaroid({ year: '2023', name: 'Ana', filename: 'ana.avif' }, new Uint8Array(await sample(300, 300, '#999').avif().toBuffer()))).status, 200);
  let site = (await api('GET', 'state')).body.polaroids;
  assert.deepEqual(site.files.map((p) => [p.id, p.name, p.year, p.hidden]), [['2023-ana', 'Ana', 2023, false], ['2024-maría-josé', 'María José', 2024, false]]);
  assert.equal((await fetch(`${base}${site.files[1].thumb}`)).headers.get('content-type'), 'image/webp');
  // R4-006: the thumbnail is made once per file version and revalidated by its ETag.
  const thumbEtag = (await fetch(`${base}${site.files[1].thumb}`)).headers.get('etag');
  assert.ok(thumbEtag, 'an ETag');
  assert.equal((await fetch(`${base}${site.files[1].thumb}`, { headers: { 'If-None-Match': thumbEtag } })).status, 304);
  // R1-001: an upload loses its EXIF (GPS, Artist), turned upright first.
  const withGps = await sample(400, 200, '#777').jpeg().withExif({ IFD0: { Artist: 'Diego Bajo' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 25/1 0/1' } }).toBuffer();
  const rotated = await sharp(withGps).keepExif().withMetadata({ orientation: 6 }).jpeg().toBuffer();
  assert.deepEqual(privateMetadata((await sharp(rotated).metadata()).exif).sort(), ['Artist', 'GPS'], 'the sample carries them');
  result = await polaroid({ year: '2021', name: 'Con GPS', filename: 'gps.jpg' }, new Uint8Array(rotated));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const stripped = await sharp(readFileSync(path.join(polaroidsDir, '2021-con-gps.jpg'))).metadata();
  assert.deepEqual([stripped.format, stripped.exif, stripped.xmp, stripped.width, stripped.height, stripped.orientation], ['jpeg', undefined, undefined, 200, 400, undefined]);
  site = (await api('GET', 'state')).body.polaroids;
  await rejects('a site image outside the list', raw('GET', '/__cms/site-img?file=..%2F..%2FREADME.md'), 403);
  await rejects('hide an unknown polaroid', api('POST', 'save', { collections: [], polaroids: { hidden: ['2020-nadie'] } }), 404, /2020-nadie/);
  await rejects('hide by a bad id', api('POST', 'save', { collections: [], polaroids: { hidden: ['../x'] } }), 400, /hidden/);
  await rejects('open not a boolean', api('POST', 'save', { collections: [], polaroids: { open: 'yes' } }), 400, /open/);
  await save([], { polaroids: { open: true, hidden: ['2024-maría-josé'] } });
  assert.deepEqual(json().polaroids, { open: true, hidden: ['2024-maría-josé'] });
  assert.deepEqual(shownPolaroids(() => {}, polaroidsDir, path.join(root, 'public/collections/collection.json')).map((p) => p.id), ['2021-con-gps', '2023-ana'], 'the site leaves the hidden one out');
  await rejects('remove a file that is not a polaroid', api('POST', 'polaroid-trash', { file: 'README.md' }), 404);
  await rejects('remove by traversal', api('POST', 'polaroid-trash', { file: '../collections/collection.json' }), 404);
  result = await api('POST', 'polaroid-trash', { file: '2024-maría-josé.jpg' });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.moved, 'source/.cms-rejected/polaroids/2024-maría-josé.jpg');
  assert.ok(existsSync(path.join(root, result.body.moved)) && !existsSync(path.join(polaroidsDir, '2024-maría-josé.jpg')), 'moved, not deleted');
  assert.deepEqual(json().polaroids.hidden, [], 'and out of the hidden list');
  // R3-002/R4-002: a hidden id whose file is not here (another checkout) no longer stops Guardar and is kept, so the photo stays hidden; a new unknown id still refused.
  const staleHidden = json();
  staleHidden.polaroids.hidden = ['2019-perdida'];
  writeFileSync(path.join(root, 'public/collections/collection.json'), `${JSON.stringify(staleHidden, null, 2)}\n`);
  await rejects('hide an unknown polaroid beside a stale one', api('POST', 'save', { collections: [], polaroids: { hidden: ['2019-perdida', '2020-nadie'] } }), 404, /2020-nadie/);
  await save([{ id: 'otra', title: 'Otra' }]);
  assert.deepEqual(json().polaroids.hidden, ['2019-perdida'], 'the absent id kept (still hidden)');
  ok('Polaroids: uploads named YYYY-name (validated, no duplicate), listed, hidden from the site, removed to source/.cms-rejected, opened');

  await rejects('letter poem with a control character', api('POST', 'save', { collections: [], letter: { poem: 'a\u0007b' } }), 400, /texto plano/);
  await rejects('letter poem too long', api('POST', 'save', { collections: [], letter: { poem: 'x'.repeat(5001) } }), 400, /5000/);
  await save([], { letter: { poem: '  Verso uno\r\nverso dos\r\n\r\nOtra estrofa  ' } });
  assert.equal(readFileSync(path.join(root, 'public/collections/letter/poem.txt'), 'utf8'), 'Verso uno\nverso dos\n\nOtra estrofa\n');
  assert.equal((await api('GET', 'state')).body.collections.find((c) => c.id === 'letter').poem, 'Verso uno\nverso dos\n\nOtra estrofa');
  ok('the letter: its poem file written (plain text, stanzas kept), locked by default and unlockable');

  await rejects('about with an empty author', api('POST', 'save', { collections: [], about: { poemAuthor: ' ' } }), 400, /vacío/);
  await rejects('about with the removed credits', api('POST', 'save', { collections: [], about: { starring: 'X' } }), 400, /no permitidos/);
  await rejects('about poem too long', api('POST', 'save', { collections: [], about: { poem: Array(21).fill('v') } }), 400, /de 1 a 20 versos/);
  await rejects('about poem line with a newline', api('POST', 'save', { collections: [], about: { poem: ['a\nb'] } }), 400, /texto plano/);
  await rejects('about with another field', api('POST', 'save', { collections: [], about: { photo: 'x' } }), 400, /no permitidos/);
  await save([], { about: { poem: ['Un verso,', 'otro verso.'], poemAuthor: 'Alguien' } });
  assert.deepEqual(json().about, { ...about, poem: ['Un verso,', 'otro verso.'], poemAuthor: 'Alguien' });
  const heroUpload = (filename, bytes) => api('POST', `about-photo?${new URLSearchParams({ filename })}`, bytes, { 'Content-Type': 'application/octet-stream' });
  await rejects('about photo in another format', heroUpload('a.gif', scan), 400, /Formato/);
  await rejects('about photo whose content is not its format', heroUpload('a.png', scan), 400, /contenido/);
  result = await heroUpload('retrato.jpg', new Uint8Array(await sample(1600, 900, '#806040').jpeg().toBuffer()));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual([result.body.original, result.body.upscaled], [[1600, 900], true]);
  for (const format of ['avif', 'webp']) {
    const meta = await sharp(readFileSync(path.join(root, `public/images/about-hero.${format}`))).metadata();
    assert.deepEqual([meta.width, meta.height, meta.format === 'heif' ? 'avif' : meta.format], [2560, 1920, format]);
  }
  assert.ok(!readdirSync(path.join(root, 'source')).some((name) => name.endsWith('.tmp')), 'no temporary file left');
  ok('/about: poem and author validated and saved; the photo cut to 2560 × 1920 as AVIF and WebP');

  // --- Publicar. ---
  // R4-001: a Polaroid with accents (git C-quotes it in porcelain); R4-005: hundreds of paths (past Windows'
  // command line); R1-001: a hidden Polaroid stays local.
  assert.equal((await polaroid({ year: '2024', name: 'María José', filename: 'mj.jpg' }, scan)).status, 200);
  assert.equal((await polaroid({ year: '2022', name: 'Oculta', filename: 'o.jpg' }, scan)).status, 200);
  await save([], { polaroids: { hidden: ['2022-oculta'] } });
  const newThumb = (await api('GET', 'state')).body.polaroids.files.find((p) => p.id === '2024-maría-josé').thumb;
  assert.notEqual((await fetch(`${base}${newThumb}`)).headers.get('etag'), thumbEtag, 'a new file, a new ETag');
  const bulkDir = path.join(root, 'public/collections/muestra/bulk');
  mkdirSync(bulkDir);
  const bulk = Array.from({ length: 500 }, (_, i) => `public/collections/muestra/bulk/un-nombre-largo-de-archivo-para-pasar-del-limite-de-la-linea-de-ordenes-${String(i).padStart(3, '0')}.txt`);
  for (const file of bulk) writeFileSync(path.join(root, file), 'x\n');
  writeFileSync(path.join(root, 'README.md'), 'cambiado sin preparar\n');
  writeFileSync(path.join(polaroidsDir, 'README.md'), 'cambiado\n');
  let status = await api('GET', 'publish');
  assert.ok(status.body.files.length && status.body.files.every((f) => isContent(f.path)), JSON.stringify(status.body.files));
  for (const file of ['public/polaroids/2023-ana.avif', 'public/polaroids/2024-maría-josé.jpg', 'public/images/about-hero.avif', 'public/images/about-hero.webp', 'public/collections/letter/poem.txt', bulk[0]]) assert.ok(status.body.files.some((f) => f.path === file), `${file} listed`);
  assert.ok(!status.body.files.some((f) => f.path.includes('2022-oculta')), 'the hidden Polaroid is not listed');
  assert.deepEqual(status.body.stagedOther, []);
  result = await api('POST', 'publish', { summary: 'prueba del CMS' });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.pagesUrl, 'https://bajo-code.github.io/portfolio/');
  assert.equal(git(remote, 'log', '-1', '--format=%s', 'main'), 'content: prueba del CMS');
  assert.equal(git(remote, 'rev-parse', 'main'), git(root, 'rev-parse', 'HEAD'));
  const committed = git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n');
  assert.ok(committed.length && committed.every(isContent), committed.join(', '));
  for (const file of ['public/polaroids/2023-ana.avif', 'public/polaroids/2024-maría-josé.jpg', 'public/polaroids/2021-con-gps.jpg', 'public/images/about-hero.webp', ...bulk]) assert.ok(committed.includes(file), `${file} committed`);
  assert.ok(!committed.includes('public/polaroids/2022-oculta.jpg'), 'the hidden Polaroid not committed');
  assert.match(git(root, 'status', '--porcelain', '--', 'public/polaroids'), /^\?\? public\/polaroids\/2022-oculta\.jpg$/m, 'it stays local, untracked');
  assert.equal(git(remote, 'show', 'main:README.md'), 'prueba');
  assert.equal(git(remote, 'show', 'main:public/polaroids/README.md'), 'polaroids');
  assert.match(git(root, 'status', '--porcelain'), /README\.md/);
  writeFileSync(path.join(polaroidsDir, 'README.md'), 'polaroids\n');
  assert.equal(result.body.sha, git(root, 'rev-parse', 'HEAD'));
  ok('Publicar: commits only content (collections, Polaroids, the about photo; README and the Polaroids README left out), pushes fast-forward to main');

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

  // --- S20: history and «Deshacer». ---
  let history = (await api('GET', 'history')).body.commits;
  // It added the uploaded photos, so it is not offered for Deshacer (their originals are outside git).
  assert.deepEqual([history[0].subject, history[0].pushed, history[0].revertible], ['content: prueba del CMS', true, false]);
  assert.equal(history[0].files, git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n').length);
  assert.ok(!Number.isNaN(Date.parse(history[0].date)));
  const startCommit = history.at(-1);
  assert.deepEqual([startCommit.subject, startCommit.revertible], ['start', false]);
  await rejects('revert a commit touching other files', api('POST', 'revert', { sha: startCommit.sha }), 409, /otros archivos \(.*README\.md/);
  await rejects('revert by a bad sha', api('POST', 'revert', { sha: 'HEAD~1' }), 400, /sha/);
  await rejects('revert an unknown commit', api('POST', 'revert', { sha: '0'.repeat(40) }), 404);
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', caption: 'A' }] }]);
  await rejects('revert with unpublished content changes', api('POST', 'revert', { sha: history[0].sha }), 409, /cambios sin publicar/);
  git(root, 'add', '--', 'public/collections');
  git(root, 'commit', '-q', '-m', 'content: a');
  const commitA = git(root, 'rev-parse', 'HEAD');
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', caption: 'B' }] }]);
  git(root, 'add', '--', 'public/collections');
  git(root, 'commit', '-q', '-m', 'content: b');
  const commitB = git(root, 'rev-parse', 'HEAD');
  history = (await api('GET', 'history')).body.commits;
  assert.deepEqual(history.slice(0, 3).map((c) => [c.subject, c.pushed]), [['content: b', false], ['content: a', false], ['content: prueba del CMS', true]]);
  // Compared without line endings: with core.autocrlf (Windows) the abort checks the file out again as CRLF, the same content to git.
  const beforeConflict = jsonText().replace(/\r\n/g, '\n');
  result = await api('POST', 'revert', { sha: commitA });
  assert.equal(result.status, 409, JSON.stringify(result.body));
  assert.match(result.body.error, /No se puede deshacer .* limpiamente.*nada ha cambiado/);
  assert.equal(jsonText().replace(/\r\n/g, '\n'), beforeConflict, 'collection.json as it was');
  assert.equal(git(root, 'rev-parse', 'HEAD'), commitB, 'no commit made');
  assert.equal(git(root, 'status', '--porcelain', '--', 'public/collections'), '', 'the revert was aborted, nothing left');
  assert.ok(!existsSync(path.join(root, '.git', 'REVERT_HEAD')), 'no revert in progress');
  result = await api('POST', 'revert', { sha: commitB.slice(0, 7) });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.message, 'Revert "content: b"');
  assert.equal(git(root, 'rev-parse', 'HEAD~1'), commitB, 'a new commit on top, nothing reset');
  assert.equal(photo('01-uno').caption, 'A');
  assert.deepEqual(git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n').filter((f) => !f.startsWith('public/collections/')), []);
  history = (await api('GET', 'history')).body.commits;
  assert.deepEqual([history[0].subject, history[0].pushed, history[0].revertible], ['Revert "content: b"', false, true]);
  status = await api('GET', 'publish');
  assert.equal(status.body.ahead.length, 3);
  result = await api('POST', 'publish', { summary: 'no se usa' });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(git(remote, 'rev-parse', 'main'), git(root, 'rev-parse', 'HEAD'));
  assert.equal(git(remote, 'log', '-1', '--format=%s', 'main'), 'Revert "content: b"');
  ok('history: content commits with date, files and pushed; Deshacer refuses other files, unpublished changes and a conflict (aborted), reverts cleanly as a new commit Publicar pushes');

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

  // --- S14: framing. ---
  const pagesDir = path.join(root, 'public/collections/muestra/artists/ana_perez');
  const original = await fetch(`${base}/__cms/original?collection=muestra&artist=ana_perez&file=01-uno`);
  assert.equal(original.headers.get('content-type'), 'image/webp');
  const originalMeta = await sharp(Buffer.from(await original.arrayBuffer())).metadata();
  assert.deepEqual([originalMeta.width, originalMeta.height], [600, 400]);
  await rejects('original by traversal', raw('GET', '/__cms/original?collection=muestra&artist=ana_perez&file=..%2F..%2F..%2FREADME'), 404);
  await rejects('original of a bad artist id', raw('GET', '/__cms/original?collection=muestra&artist=..&file=01-uno'), 400);
  const unoPage = path.join(pagesDir, '01-uno-r.webp');
  const unoTime = statSync(unoPage).mtimeMs;
  const textBeforeFrame = jsonText();
  // The right page at 480 px: the 600 × 400 photo (#a04030) fills the 3:2 box (sheet x 196–2506, so 34–430);
  // cut to a 200 × 400 strip it fits the 2:3 box whole, 1113 wide round x 1358 (so about 137–328).
  const pagePixel = async (dataUrl, x, y) => { const { data, info } = await sharp(Buffer.from(dataUrl.split(',')[1], 'base64')).raw().toBuffer({ resolveWithObject: true }); return [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)]; };
  const isPhoto = (rgb) => Math.abs(rgb[0] - 160) < 20 && Math.abs(rgb[1] - 64) < 20 && Math.abs(rgb[2] - 48) < 20;
  let frame = await api('POST', 'frame-preview', { collection: 'muestra', artist: 'ana_perez', file: '01-uno' });
  assert.equal(frame.status, 200, JSON.stringify(frame.body));
  assert.deepEqual([frame.body.width, frame.body.height, frame.body.boxes], [600, 400, { landscape: [2310, 1540], portrait: [1484, 2226] }]);
  assert.ok(isPhoto(await pagePixel(frame.body.pages.r, 60, 240)), 'whole: the photo fills the 3:2 box');
  frame = await api('POST', 'frame-preview', { collection: 'muestra', artist: 'ana_perez', file: '01-uno', crop: [0, 0, 200, 400], focus: null });
  assert.equal(frame.status, 200, JSON.stringify(frame.body));
  assert.ok(!isPhoto(await pagePixel(frame.body.pages.r, 60, 240)) && isPhoto(await pagePixel(frame.body.pages.r, 230, 240)), 'the crop drawn in the 2:3 box');
  assert.ok(isPhoto(await pagePixel(frame.body.pages.l, 250, 240)) && !isPhoto(await pagePixel(frame.body.pages.l, 140, 240)), 'mirrored on the left page');
  assert.equal(jsonText(), textBeforeFrame, 'a preview writes nothing');
  assert.equal(statSync(unoPage).mtimeMs, unoTime, 'nor draws the page');
  await rejects('preview with a crop outside the photo', api('POST', 'frame-preview', { collection: 'muestra', artist: 'ana_perez', file: '01-uno', crop: [500, 0, 200, 100] }), 400, /se sale de la foto \(600 × 400\)/);
  await rejects('preview with a bad focus', api('POST', 'frame-preview', { collection: 'muestra', artist: 'ana_perez', file: '01-uno', focus: [2, 0] }), 400, /focus/);
  await rejects('preview of an unknown photo', api('POST', 'frame-preview', { collection: 'muestra', artist: 'ana_perez', file: 'nope' }), 404);
  const frameEdit = (change) => api('POST', 'save', { collections: [{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', ...change }] }] });
  await rejects('focus out of range', frameEdit({ focus: [1.5, 0] }), 400, /focus/);
  await rejects('focus not a pair', frameEdit({ focus: [0.5] }), 400, /focus/);
  await rejects('crop not in whole pixels', frameEdit({ crop: [0, 0, 10.5, 10] }), 400, /crop/);
  await rejects('crop of zero width', frameEdit({ crop: [0, 0, 0, 10] }), 400, /crop/);
  await rejects('crop outside the original', frameEdit({ crop: [500, 0, 200, 100] }), 400, /se sale de la foto/);
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', focus: [0.25, 0.5], crop: [0, 0, 400, 400] }] }]);
  assert.deepEqual([photo('01-uno').focus, photo('01-uno').crop], [[0.25, 0.5], [0, 0, 400, 400]]);
  const statePhoto = (await api('GET', 'state')).body.collections.find((c) => c.id === 'muestra').artists.find((a) => a.id === 'ana_perez').photos.find((p) => p.file === '01-uno');
  assert.deepEqual([statePhoto.focus, statePhoto.crop], [[0.25, 0.5], [0, 0, 400, 400]]);
  assert.ok(statSync(unoPage).mtimeMs > unoTime, 'Guardar redrew the page');
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', focus: null, crop: null }] }]);
  assert.ok(!('focus' in photo('01-uno')) && !('crop' in photo('01-uno')), '«Quitar encuadre» clears both');
  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '01-uno', crop: [0, 0, 200, 400] }] }]);
  ok('framing: the original upright, a preview drawn by the generator (both sides) without writing, focus and crop validated, saved, shown in state and cleared');

  // --- S15: reorder. ---
  const artistDir = path.join(root, 'source/collections/muestra/ana_perez');
  const order = { artist: 'ana_perez', files: ['04-cuatro', '01-uno', '03-tres-foto', '02-dos'] };
  await rejects('photo order missing a photo', api('POST', 'save', { collections: [{ id: 'muestra', photoOrder: [{ artist: 'ana_perez', files: ['01-uno', '02-dos'] }] }] }), 400, /cada uno una vez/);
  await rejects('photo order with a repeat', api('POST', 'save', { collections: [{ id: 'muestra', photoOrder: [{ artist: 'ana_perez', files: ['01-uno', '01-uno', '02-dos', '03-tres-foto'] }] }] }), 400, /cada uno una vez/);
  await rejects('artist order not every artist', api('POST', 'save', { collections: [{ id: 'muestra', artistOrder: ['ana_perez'] }] }), 400, /orden de artistas/);
  await rejects('photo order of an unknown artist', api('POST', 'save', { collections: [{ id: 'muestra', photoOrder: [{ artist: 'nadie', files: [] }] }] }), 404);
  // R3-002/R4-002, R4-003: two artists renumbered, the second failing halfway, and one undo rename failing in
  // each: every other undo is still made, both failures are reported, the journal stays and nothing saves
  // until «Recuperar nombres» puts every name back.
  const betoDir = path.join(root, 'source/collections/muestra/beto');
  mkdirSync(betoDir);
  for (const name of ['01-a.jpg', '02-b.jpg']) await sample(300, 200, '#335').jpeg().toFile(path.join(betoDir, name));
  const withBeto = json();
  withBeto.collections.find((c) => c.id === 'muestra').artists.push({ id: 'beto', name: 'Beto', photos: [{ file: '01-a', left: 'x', right: 'x' }, { file: '02-b', left: 'x', right: 'x' }] });
  writeFileSync(path.join(root, 'public/collections/collection.json'), `${JSON.stringify(withBeto, null, 2)}\n`);
  const anaBefore = readdirSync(artistDir).sort();
  const betoBefore = readdirSync(betoDir).sort();
  const journalFile = path.join(root, 'source/collections/.cms-reorder-journal.json');
  process.env.CMS_FAIL_RENAME_AFTER = '8';
  process.env.CMS_FAIL_UNDO = '2,7';
  try {
    result = await api('POST', 'save', { collections: [{ id: 'muestra', photoOrder: [{ artist: 'beto', files: ['02-b', '01-a'] }, order] }] });
  } finally { delete process.env.CMS_FAIL_RENAME_AFTER; delete process.env.CMS_FAIL_UNDO; }
  assert.equal(result.status, 500, JSON.stringify(result.body));
  assert.match(result.body.error, /No se pudo renumerar muestra\/ana_perez .*No se pudieron deshacer 2 renombrados: .*muestra\/ana_perez\/.*muestra\/beto\/.*Recuperar nombres/);
  assert.equal(result.body.undoFailures.length, 2, 'the six other undos were made');
  assert.ok(existsSync(journalFile), 'the journal stays');
  let recovery = (await api('GET', 'state')).body.recovery;
  assert.equal(recovery.journal, true);
  assert.ok(recovery.strays.length >= 1, JSON.stringify(recovery));
  await rejects('save before recovering', api('POST', 'save', { collections: [{ id: 'muestra', title: 'x' }] }), 409, /Recuperar nombres/);
  await rejects('upload before recovering', upload({ collection: 'muestra', artist: 'ana_perez', filename: 'r.png' }, png), 409, /Recuperar nombres/);
  result = await api('POST', 'recover', {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual([readdirSync(artistDir).sort(), readdirSync(betoDir).sort()], [anaBefore, betoBefore], 'every name back');
  assert.ok(!existsSync(journalFile));
  assert.equal((await api('GET', 'state')).body.recovery, null);
  // A temporary name with no journal (a crash of an older panel) is shown and blocks too, until it is moved.
  const stray = path.join(artistDir, '.cms-reorder-999-0.tmp');
  writeFileSync(stray, 'x');
  assert.deepEqual((await api('GET', 'state')).body.recovery, { journal: false, strays: ['source/collections/muestra/ana_perez/.cms-reorder-999-0.tmp'] });
  await rejects('recover a stray without a journal', api('POST', 'recover', {}), 500, /cms-reorder-999-0\.tmp.*a mano/);
  await rejects('save with a stray', api('POST', 'save', { collections: [] }), 409, /cms-reorder-999-0/);
  unlinkSync(stray);
  // R4-003: a journal cut off mid-write can't be read: «Recuperar nombres» falls back to the temporary names,
  // which carry the original's name, puts them back, sets the journal aside and says so.
  renameSync(path.join(artistDir, '03-tres-foto.png'), path.join(artistDir, '.cms-reorder-999-0-03-tres-foto.png.tmp'));
  writeFileSync(journalFile, '{"plans":[{"coll');
  assert.equal((await api('GET', 'state')).body.recovery.journal, true);
  await rejects('save with a corrupt journal', api('POST', 'save', { collections: [] }), 409, /Recuperar nombres/);
  result = await api('POST', 'recover', {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.match(result.body.warning, /ilegible.*1 nombre/);
  assert.deepEqual(readdirSync(artistDir).sort(), anaBefore, 'the name back');
  assert.ok(!existsSync(journalFile), 'the journal set aside');
  assert.equal((await api('GET', 'state')).body.recovery, null);
  ok('R4-003: a corrupt journal is recovered from the temporary names, with a clear message, instead of blocking');
  rmSync(betoDir, { recursive: true });
  const withoutBeto = json();
  withoutBeto.collections.find((c) => c.id === 'muestra').artists = withoutBeto.collections.find((c) => c.id === 'muestra').artists.filter((a) => a.id !== 'beto');
  writeFileSync(path.join(root, 'public/collections/collection.json'), `${JSON.stringify(withoutBeto, null, 2)}\n`);
  ok('R3-002/R4-002: every undo tried and all failures reported; R4-003: the journal blocks saving until «Recuperar nombres» restores every name; a stray temporary name shown and blocking');

  const namesBefore = readdirSync(artistDir).sort();
  const pagesBefore = readdirSync(pagesDir).sort();
  // Three renames to make, through temporary names: the fifth of six fails, in the second phase.
  process.env.CMS_FAIL_RENAME_AFTER = '5';
  try {
    await rejects('a renumbering failing halfway', api('POST', 'save', { collections: [{ id: 'muestra', photoOrder: [order] }] }), 500, /No se pudo renumerar muestra\/ana_perez.*quedan como estaban/);
  } finally { delete process.env.CMS_FAIL_RENAME_AFTER; }
  assert.deepEqual(readdirSync(artistDir).sort(), namesBefore, 'every rename undone');
  assert.deepEqual(readdirSync(pagesDir).sort(), pagesBefore, 'no page touched');
  ok('reorder: orders validated; a renumbering that fails halfway is rolled back, collection.json and the pages untouched');

  const tresTime = statSync(path.join(pagesDir, '03-tres-foto-r.webp')).mtimeMs;
  const artistsBefore = muestra().artists.map((a) => a.id);
  result = await save([{ id: 'muestra', artistOrder: [...artistsBefore].reverse(), photoOrder: [order], photos: [{ artist: 'ana_perez', file: '01-uno', caption: 'Uno' }] }]);
  assert.deepEqual(readdirSync(artistDir).sort(), ['01-cuatro.png', '02-uno.jpg', '03-tres-foto.png', '04-dos.jpg']);
  assert.deepEqual(muestra().artists.map((a) => a.id), [...artistsBefore].reverse(), 'the artists in their new order');
  const ana = muestra().artists.find((a) => a.id === 'ana_perez').photos;
  assert.deepEqual(ana.map((p) => [p.file, p.caption, p.hidden, p.crop]), [['01-cuatro', undefined, undefined, undefined], ['02-uno', 'Uno', undefined, [0, 0, 200, 400]], ['03-tres-foto', undefined, undefined, undefined], ['04-dos', 'con docs', true, undefined]], 'captions, framing and hidden follow their photo');
  assert.deepEqual(ana.map((p) => p.right), ana.map((p) => `artists/ana_perez/${p.file}-r.webp`));
  const pagesNow = readdirSync(pagesDir).filter((name) => /^0\d-/.test(name)).sort();
  assert.deepEqual(pagesNow, ['01-cuatro-l.webp', '01-cuatro-r.webp', '02-uno-l.webp', '02-uno-r.webp', '03-tres-foto-l.webp', '03-tres-foto-r.webp'], 'the old names\' pages removed, the hidden photo\'s not drawn');
  assert.equal(statSync(path.join(pagesDir, '03-tres-foto-r.webp')).mtimeMs, tresTime, 'a photo whose name did not change is not redrawn');
  assert.match(result.log, /02-uno: renamed, old pages removed \(artists\/ana_perez\/01-uno-l\.webp/);
  const cacheKeys = Object.keys(JSON.parse(readFileSync(path.join(root, 'source/collections/.pages-cache.json'), 'utf8'))).filter((key) => key.startsWith('muestra/ana_perez/')).sort();
  assert.deepEqual(cacheKeys, ['muestra/ana_perez/01-cuatro', 'muestra/ana_perez/02-uno', 'muestra/ana_perez/03-tres-foto']);
  assert.ok(!readdirSync(artistDir).some((name) => name.startsWith('.')), 'no temporary name left');
  assert.ok(!readdirSync(path.join(root, 'source')).some((name) => name.endsWith('.tmp')), 'nor a journal\'s temporary file');
  assert.equal((await api('GET', 'health')).body.blocking, 0);
  ok('reorder: originals renumbered, entries moved with their caption, framing and hidden, old pages and cache keys gone, the artists reordered');
  // R3-001/R4-001: the reorder's commit cannot be undone (the originals keep their new names outside git).
  git(root, 'add', '--all', '--', 'public/collections');
  git(root, 'commit', '-q', '-m', 'content: reorder', '--', 'public/collections');
  const reorderSha = git(root, 'rev-parse', 'HEAD');
  const reorderEntry = (await api('GET', 'history')).body.commits.find((commit) => commit.sha === reorderSha);
  assert.equal(reorderEntry.revertible, false, 'a reorder is not offered for Deshacer');
  const stagedNow = git(root, 'diff', '--cached', '--name-only');
  if (stagedNow) git(root, 'restore', '--staged', '--', ...stagedNow.split('\n'));
  await rejects('undoing a reorder', api('POST', 'revert', { sha: reorderSha }), 409, /reordenó, añadió o quitó fotos/);
  if (stagedNow) git(root, 'add', '--', ...stagedNow.split('\n'));
  assert.equal(git(root, 'rev-parse', 'HEAD'), reorderSha, 'no revert commit');
  ok('Deshacer refuses a commit that renamed photos (reorder), and history does not offer it');

  await save([{ id: 'muestra', photos: [{ artist: 'ana_perez', file: '04-dos', hidden: false }] }]);
  assert.ok(['l', 'r'].every((side) => existsSync(path.join(pagesDir, `04-dos-${side}.webp`))), 'shown again, its pages are drawn');
  ok('a hidden photo shown again gets its pages on the next Guardar');

  // --- S2 (odd/tasks/site-tweaks-2.md): the intro spread is the text (intro-l), then the photo (intro-r); the photo
  // is framed like any other and replaced with «Cambiar foto de entrada…», the old one moved aside, never deleted. ---
  const introDir = path.join(root, 'source/collections/muestra');
  const introPhotoFile = path.join(root, 'public/collections/muestra/intro-r.webp');
  const introState = async () => (await api('GET', 'state')).body.collections.find((c) => c.id === 'muestra').intro;
  const intro = await introState();
  assert.match(intro.thumb, /^\/__cms\/img\/muestra\/intro-l\.webp\?v=\d+$/);
  assert.match(intro.photo, /^\/__cms\/img\/muestra\/intro-r\.webp\?v=\d+$/);
  assert.deepEqual([intro.focus, intro.crop, intro.hasPhoto], [null, null, true]);
  assert.equal((await api('GET', 'state')).body.collections.find((c) => c.id === 'otra').intro, null);
  const introOriginal = await fetch(`${base}/__cms/original?collection=muestra&intro=1`);
  assert.equal(introOriginal.headers.get('content-type'), 'image/webp');
  const introMeta = await sharp(Buffer.from(await introOriginal.arrayBuffer())).metadata();
  assert.deepEqual([introMeta.width, introMeta.height], [400, 600]);
  // The 400 × 600 photo (#556b2f) on the right page at 480: as tall as the 2:3 box, centred 1358 px from the spine (so about 106–360).
  const isIntro = (rgb) => Math.abs(rgb[0] - 0x55) < 20 && Math.abs(rgb[1] - 0x6b) < 20 && Math.abs(rgb[2] - 0x2f) < 20;
  const introTextBefore = muestra().intro.text;
  const textBeforeIntroFrame = jsonText();
  frame = await api('POST', 'frame-preview', { collection: 'muestra', intro: true });
  assert.equal(frame.status, 200, JSON.stringify(frame.body));
  assert.deepEqual([frame.body.width, frame.body.height], [400, 600]);
  assert.ok(isIntro(await pagePixel(frame.body.pages.r, 230, 240)) && !isIntro(await pagePixel(frame.body.pages.r, 60, 240)), 'the intro photo drawn on the right page, toward the spine');
  assert.equal(jsonText(), textBeforeIntroFrame, 'an intro preview writes nothing');
  await rejects('intro preview naming a photo too', api('POST', 'frame-preview', { collection: 'muestra', intro: true, artist: 'ana_perez' }), 400, /intro debe ser true/);
  await rejects('intro preview with a crop outside its photo', api('POST', 'frame-preview', { collection: 'muestra', intro: true, crop: [300, 0, 200, 100] }), 400, /se sale de la foto \(400 × 600\)/);
  await rejects('intro preview of a collection without one', api('POST', 'frame-preview', { collection: 'otra', intro: true }), 404);
  await rejects('intro original of a collection without one', raw('GET', '/__cms/original?collection=otra&intro=1'), 404);
  await rejects('intro crop outside its photo', api('POST', 'save', { collections: [{ id: 'muestra', intro: { crop: [300, 0, 200, 100] } }] }), 400, /se sale de la foto/);
  await rejects('intro focus out of range', api('POST', 'save', { collections: [{ id: 'muestra', intro: { focus: [2, 0] } }] }), 400, /focus/);
  let introPhotoTime = statSync(introPhotoFile).mtimeMs;
  await save([{ id: 'muestra', intro: { focus: [0.5, 0.25] } }]);
  assert.deepEqual([muestra().intro.focus, muestra().intro.text], [[0.5, 0.25], introTextBefore], 'the framing saved, the text kept');
  assert.deepEqual((await introState()).focus, [0.5, 0.25]);
  assert.ok(statSync(introPhotoFile).mtimeMs > introPhotoTime, 'the photo page redrawn');
  ok('intro photo framing: state (text page intro-l, photo page intro-r), the original, a right-page preview without writing, validated, saved and redrawn');

  const introUpload = (query, bytes) => api('POST', `intro-photo?${new URLSearchParams(query)}`, bytes, { 'Content-Type': 'application/octet-stream' });
  await rejects('intro photo for a collection without an intro', introUpload({ collection: 'otra', filename: 'a.png' }, png), 400, /no tiene página de entrada/);
  await rejects('intro photo in an unsupported format', introUpload({ collection: 'muestra', filename: 'a.gif' }, png), 400, /Formato no admitido/);
  await rejects('intro photo whose bytes are not its extension', introUpload({ collection: 'muestra', filename: 'a.jpg' }, png), 400, /no es una imagen/);
  await rejects('intro photo of a bad collection id', introUpload({ collection: '../muestra', filename: 'a.png' }, png), 400);
  assert.ok(existsSync(path.join(introDir, 'intro.jpg')), 'a refused upload moves nothing');
  result = await introUpload({ collection: 'muestra', filename: 'Nueva foto.png' }, png);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result.body, { saved: 'source/collections/muestra/intro.png', moved: ['source/.cms-rejected/muestra/intro.jpg'] });
  assert.ok(existsSync(path.join(root, 'source/.cms-rejected/muestra/intro.jpg')) && !existsSync(path.join(introDir, 'intro.jpg')) && existsSync(path.join(introDir, 'intro.png')), 'the old photo moved aside, the new one in its place');
  assert.deepEqual(muestra().intro, { photo: 'intro', text: introTextBefore, left: 'intro-l.webp', right: 'intro-r.webp' }, 'the old photo\'s framing goes');
  assert.deepEqual((await api('GET', 'state')).body.pending, ['muestra']);
  await rejects('publish before the new intro photo is drawn', api('POST', 'publish', { summary: 'x' }), 409, /sin regenerar/);
  introPhotoTime = statSync(introPhotoFile).mtimeMs;
  await save([]);
  assert.deepEqual((await api('GET', 'state')).body.pending, []);
  assert.ok(statSync(introPhotoFile).mtimeMs > introPhotoTime, 'Guardar redrew the photo page');
  {
    // The new 500 × 500 photo (#40a050) on the 1024 px right page, round sheet x 1358 (497).
    // From a buffer: sharp would keep the file open, and Windows cannot replace an open file.
    const { data, info } = await sharp(readFileSync(introPhotoFile)).raw().toBuffer({ resolveWithObject: true });
    const at = (x, y) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    assert.ok(Math.abs(at(497, 512)[0] - 0x40) < 20 && Math.abs(at(497, 512)[1] - 0xa0) < 20, `the new photo on intro-r (${at(497, 512)})`);
  }
  result = await introUpload({ collection: 'muestra', filename: 'otra.jpg' }, new Uint8Array(await sample(300, 450, '#a04030').jpeg().toBuffer()));
  assert.deepEqual(result.body, { saved: 'source/collections/muestra/intro.jpg', moved: ['source/.cms-rejected/muestra/intro.png'] });
  assert.ok(['intro.jpg', 'intro.png'].every((name) => existsSync(path.join(root, 'source/.cms-rejected/muestra', name))), 'every replaced photo kept');
  await save([]);
  assert.deepEqual((await api('GET', 'state')).body.pending, []);
  ok('«Cambiar foto de entrada»: validated, saved as intro.<ext>, the old one moved to source/.cms-rejected (never deleted), its framing cleared, pending until Guardar redraws intro-r');

  // The intro photo's caption («Pie de foto»): the photo captions' rules, on the photo page (intro-r) only, where the
  // other pages have theirs (centred, baseline at 92 %: about y 942 of 1024, 442 of a 480 preview).
  const captionInk = (data, info, y0, y1) => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = Math.round(info.width * 0.3); x < info.width * 0.7; x++) if (data[(y * info.width + x) * info.channels] < 200) n++;
    return n;
  };
  const pageInk = async (side) => { const { data, info } = await sharp(readFileSync(path.join(root, `public/collections/muestra/intro-${side}.webp`))).raw().toBuffer({ resolveWithObject: true }); return captionInk(data, info, 905, 950); };
  assert.equal((await introState()).caption, '');
  assert.equal((await introState()).file, 'intro');
  assert.deepEqual([await pageInk('l'), await pageInk('r')], [0, 0], 'no caption, no ink under the photo');
  await rejects('intro caption with a newline', api('POST', 'save', { collections: [{ id: 'muestra', intro: { caption: 'a\nb' } }] }), 400, /texto plano/);
  await rejects('intro caption too long', api('POST', 'save', { collections: [{ id: 'muestra', intro: { caption: 'x'.repeat(121) } }] }), 400, /120/);
  await rejects('intro caption not text', api('POST', 'save', { collections: [{ id: 'muestra', intro: { caption: 5 } }] }), 400, /debe ser texto/);
  await rejects('intro caption on a collection without an intro', api('POST', 'save', { collections: [{ id: 'otra', intro: { caption: 'x' } }] }), 400, /no tiene página de entrada/);
  frame = await api('POST', 'frame-preview', { collection: 'muestra', intro: true, caption: 'Vista previa, 2026' });
  assert.equal(frame.status, 200, JSON.stringify(frame.body));
  {
    const { data, info } = await sharp(Buffer.from(frame.body.pages.r.split(',')[1], 'base64')).raw().toBuffer({ resolveWithObject: true });
    assert.ok(captionInk(data, info, 425, 446) > 20, 'the preview draws the caption under the intro photo');
  }
  assert.equal(muestra().intro.caption, undefined, 'a preview writes nothing');
  introPhotoTime = statSync(introPhotoFile).mtimeMs;
  await save([{ id: 'muestra', intro: { caption: '  Diego, 2026  ' } }]);
  assert.deepEqual(muestra().intro, { photo: 'intro', text: introTextBefore, caption: 'Diego, 2026', left: 'intro-l.webp', right: 'intro-r.webp' }, 'added, trimmed, the rest kept');
  assert.equal((await introState()).caption, 'Diego, 2026');
  assert.ok(statSync(introPhotoFile).mtimeMs > introPhotoTime, 'Guardar redrew the photo page');
  const added = await pageInk('r');
  assert.ok(added > 20, `the caption under the intro photo (${added} inked pixels)`);
  assert.equal(await pageInk('l'), 0, 'and not on the text page');
  await save([{ id: 'muestra', intro: { caption: 'Diego Bajo, año 2026 · Kentmere 400' } }]);
  assert.equal(muestra().intro.caption, 'Diego Bajo, año 2026 · Kentmere 400', 'edited');
  assert.ok((await pageInk('r')) > added, 'the longer caption redrawn');
  await save([{ id: 'muestra', intro: { caption: '' } }]);
  assert.ok(!('caption' in muestra().intro), 'cleared with an empty text');
  assert.equal(await pageInk('r'), 0, 'the cleared caption gone from intro-r');
  await save([{ id: 'muestra', intro: { caption: 'Otra' } }]);
  await save([{ id: 'muestra', intro: { caption: null } }]);
  assert.deepEqual(muestra().intro, { photo: 'intro', text: introTextBefore, left: 'intro-l.webp', right: 'intro-r.webp' }, 'cleared with null');
  ok('intro photo caption: state, validated, previewed without writing, added, edited and cleared, Guardar redraws it on intro-r only');

  // --- A look at the panel. ---
  const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  if (existsSync(chrome)) {
    for (const [name, query] of [['cms-admin-1440.png', ''], ['cms-admin-table-1440.png', '?vista=tabla'], ['cms-admin-frame-1440.png', '?encuadre=muestra/ana_perez/02-uno'], ['cms-admin-intro-frame-1440.png', '?encuadre=muestra/intro']]) {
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
