#!/usr/bin/env bun
// bun scripts/optimize-images.mjs [collection id ...]
//
// Converts the collections' artwork to the sizes the page draws and to AVIF, with a WebP twin for
// browsers without AVIF (collection.ts picks the format). Run it after adding JPEG artwork,
// which is two to five times larger than needed. Paths in
// collection.json (relative to each collection's folder, public/collections/<id>/) are rewritten to the .avif
// files, and a JPEG inside that folder is removed once converted; a source elsewhere is left alone.
// Already converted collections are skipped. The cover also gets a small copy (cover-small.avif, with a
// .webp twin), recorded as coverSmall: phones load it first, so the row shows sooner on a slow
// connection, and the full size once it is up (scene.ts, setCollections). Needs Node 18+ and the sharp dev dependency (bun install).
import sharp from 'sharp';
import { readFile, writeFile, unlink, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.slice(2);
const dir = path.join(root, 'public', 'collections');
const jsonPath = path.join(dir, 'collection.json');
const config = JSON.parse(await readFile(jsonPath, 'utf8'));

// Largest size the page uses for each kind (scene.ts draws square art into 1024 px canvases;
// main.tsx splits a photobook spread into two 1024 px pages), and the encoder quality.
const KINDS = {
  cover: { size: 1024, avif: 62, webp: 86 },
  photobookBack: { size: 1024, avif: 60, webp: 85 },
  spine: { size: 1024, avif: 60, webp: 85 },
  photobookScans: { size: 2048, avif: 52, webp: 78 },
};
const SOURCES = /\.(jpe?g|png)$/i;
// The small copy: the cover at 640 px, which a phone's front photobook draws at about 700 device
// pixels.
const SMALL = {
  cover: { size: 640, avif: 62, webp: 86, key: 'coverSmall' },
};

const size = async (file) => (await stat(file).catch(() => null))?.size ?? 0;
const totals = {};
const add = (kind, key, bytes) => { (totals[kind] ??= { before: 0, after: 0, files: 0 })[key] += bytes; };

// Converts one of a collection's images; returns the collection.json path to use for it.
async function convert(collectionDir, relative, kind) {
  const settings = KINDS[kind];
  const source = path.resolve(collectionDir, relative);
  const base = source.replace(/\.[^.]+$/, '');
  const avif = `${base}.avif`;
  const webp = `${base}.webp`;
  const relativeAvif = relative.replace(/\.[^.]+$/, '.avif');
  if (!SOURCES.test(source)) {
    if (!(await size(avif)) || !(await size(webp))) console.warn(`  ! ${relative}: no source to convert and ${!(await size(avif)) ? 'no .avif' : 'no .webp'} beside it`);
    return relative;
  }
  const before = await size(source);
  if (!before) {
    console.warn(`  ! ${relative}: missing`);
    return relative;
  }
  const image = sharp(source).rotate().resize({ width: settings.size, height: settings.size, fit: 'inside', withoutEnlargement: true });
  await image.clone().avif({ quality: settings.avif, effort: 4, chromaSubsampling: '4:4:4' }).toFile(avif);
  await image.clone().webp({ quality: settings.webp, effort: 6, smartSubsample: true }).toFile(webp);
  const after = await size(avif);
  add(kind, 'before', before);
  add(kind, 'after', after);
  totals[kind].files += 1;
  const inside = !path.relative(collectionDir, source).startsWith('..');
  if (inside) await unlink(source).catch(() => {});
  console.log(`  ${relative} -> .avif ${(after / 1024).toFixed(0)} KB (was ${(before / 1024).toFixed(0)} KB)${inside ? '' : ', source kept'}`);
  return relativeAvif;
}

// Makes the small copy of a converted image, unless both files are there; returns its path.
async function shrink(collectionDir, relative, kind) {
  const settings = SMALL[kind];
  const source = path.resolve(collectionDir, relative);
  const base = source.replace(/\.[^.]+$/, '-small');
  const relativeSmall = relative.replace(/\.[^.]+$/, '-small.avif');
  if ((await size(`${base}.avif`)) && (await size(`${base}.webp`))) return relativeSmall;
  if (!(await size(source))) {
    console.warn(`  ! ${relative}: missing, no small copy`);
    return undefined;
  }
  const image = sharp(source).resize({ width: settings.size, height: settings.size, fit: 'inside', withoutEnlargement: true });
  await image.clone().avif({ quality: settings.avif, effort: 4, chromaSubsampling: '4:4:4' }).toFile(`${base}.avif`);
  await image.clone().webp({ quality: settings.webp, effort: 6, smartSubsample: true }).toFile(`${base}.webp`);
  console.log(`  ${relativeSmall} ${((await size(`${base}.avif`)) / 1024).toFixed(0)} KB`);
  return relativeSmall;
}

// Puts `key` right after `after` in the collection's entry, so collection.json reads in order.
function placeAfter(collection, after, key, value) {
  const entries = Object.entries(collection).filter(([name]) => name !== key);
  const at = entries.findIndex(([name]) => name === after);
  if (value !== undefined) entries.splice(at + 1, 0, [key, value]);
  return Object.fromEntries(entries);
}

for (let i = 0; i < config.collections.length; i++) {
  let collection = config.collections[i];
  if (only.length && !only.includes(collection.id)) continue;
  console.log(collection.id);
  const collectionDir = path.join(dir, collection.id);
  for (const kind of ['cover', 'photobookBack', 'spine']) {
    if (collection[kind]) collection[kind] = await convert(collectionDir, collection[kind], kind);
  }
  if (collection.cover) collection = placeAfter(collection, 'cover', SMALL.cover.key, await shrink(collectionDir, collection.cover, 'cover'));
  config.collections[i] = collection;
  if (collection.photobookScans) collection.photobookScans = await Promise.all(collection.photobookScans.map((scan) => convert(collectionDir, scan, 'photobookScans')));
}
await writeFile(jsonPath, `${JSON.stringify(config, null, 2)}\n`);

let before = 0, after = 0;
for (const [kind, t] of Object.entries(totals)) {
  before += t.before;
  after += t.after;
  console.log(`${kind.padEnd(12)} ${String(t.files).padStart(3)} files  ${(t.before / 1048576).toFixed(1).padStart(6)} MB -> ${(t.after / 1048576).toFixed(1).padStart(5)} MB (avif)`);
}
if (before) console.log(`total        ${(before / 1048576).toFixed(1)} MB -> ${(after / 1048576).toFixed(1)} MB; collection.json updated`);
