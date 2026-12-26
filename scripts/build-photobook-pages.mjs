#!/usr/bin/env bun
// bun scripts/build-photobook-pages.mjs [collection id ...]
//
// Makes the photobook's interior pages from the originals in source/collections/<collection id>/<artist id>/
// (NN-name.jpg|jpeg|png|tif|tiff|webp, NN giving the order), one page a photo, in the layout measured on
// Fred Herzog's Modern Color (Hatje Cantz 2016, 270 × 270 mm; it replaced the owner's Photoshop template):
// a 2800 × 2800 sheet of #F5F4F0 paper, the photo on its 2:3 box (taller than wide or square) or its 3:2 box
// (wider) set toward the spine, whole and as long as the box's long side unless its entry says how to frame it, and the caption from
// collection.json in Archivo Regular centred under it. The box sits toward the spine, so the left and the
// right page are drawn each from its own sheet, mirrored, at 1024 px (-l/-r.webp, with the spine's shading
// the other pages have) in public/collections/<id>/artists/<artist>/.
//
// It rewrites each artist's photo list in collection.json from the folder, keeping what the owner wrote
// (the artist's name, and each photo's caption, focus, crop and hidden); a new artist gets a name made from its
// folder's. An original removed from a folder takes its pages and its entry with it, and an entry whose
// file was renamed (the CMS renumbering the NN, its old page paths still on it) has its old pages removed;
// an artist or collection without a folder here is left alone (so a clone without the originals changes
// nothing). A hidden photo's pages are not drawn (any it has are left alone; showing it again draws them).
// Pages whose original and entry are unchanged are skipped (source/collections/.pages-cache.json).
//
// A collection's `intro` ({ photo, text, caption?, focus?, crop? }) is its intro spread, first after the cover:
// the collection's title and the text set in Archivo inside a left page's 2:3 box, intro-l.webp, then the photo
// (source/collections/<id>/<photo>.jpg|…, beside the artists' folders) as a right page, intro-r.webp; the
// script adds their paths (left, right) to the entry. Without an `intro` its pages go.
// See source/collections/README.md.
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'source', 'collections');
const publicDir = path.join(root, 'public', 'collections');
const jsonPath = path.join(publicDir, 'collection.json');
const cachePath = path.join(sourceDir, '.pages-cache.json');

// Modern Color's layout on the sheet, in px (measured ±2 % on its right pages): each box's distance from the
// spine (`gutter`), top and size; the caption centred on the page, its baseline at 92 % of the height. Paper,
// caption size, tracking (1/1000 em) and colour are the Photoshop template's (26 pt at 72 ppi = 26 px).
export const LAYOUT = {
  size: 2800, paper: '#F5F4F0',
  portrait: { gutter: 616, top: 224, width: 1484, height: 2226 },
  landscape: { gutter: 196, top: 532, width: 2310, height: 1540 },
  caption: { x: 1400, baseline: 2576, size: 26, tracking: 20, color: '#2B2B2B' },
};
// A box on side 'l' (the spine on the sheet's right edge) or 'r' (on its left): left, top, width, height.
export function boxOn(kind, side) {
  const { gutter, top, width, height } = LAYOUT[kind];
  return { left: side === 'l' ? LAYOUT.size - gutter - width : gutter, top, width, height };
}
// The intro's text page, in the sheet's pixels: the title line, then the paragraphs set ragged right from the
// left page's 2:3 box's top left (the photo's box mirrored on the facing page), in the caption's colour.
export const INTRO = { title: { size: 40, tracking: 40 }, body: { size: 54, tracking: 0, leading: 84 }, gap: 2 };
// The page's size as drawn.
export const PAGE = 1024;
// The spine's shading on the existing pages, measured on them: darkening from the spine edge, per pixel at 1024.
const GUTTER = Array.from({ length: 28 }, (_, i) => 0.14 * Math.exp(-i / 10));
// Bump when the drawing changes, so every page is drawn again.
const VERSION = 3;
const ORIGINAL = /^(\d+)-.+\.(jpe?g|png|tiff?|webp)$/i;

// --- Archivo: the caption drawn as SVG paths from the font's outlines (librsvg loads no font files). ---

export function loadFont(file) {
  return readFile(file).then((b) => {
    const u16 = (o) => b.readUInt16BE(o), i16 = (o) => b.readInt16BE(o), u32 = (o) => b.readUInt32BE(o);
    const t = {};
    for (let i = 0; i < u16(4); i++) t[b.toString('latin1', 12 + 16 * i, 16 + 16 * i)] = u32(20 + 16 * i);
    const unitsPerEm = u16(t.head + 18), longLoca = i16(t.head + 50) === 1, hMetrics = u16(t.hhea + 34);
    const advance = (g) => u16(t.hmtx + 4 * Math.min(g, hMetrics - 1));
    const loca = (g) => (longLoca ? u32(t.loca + 4 * g) : u16(t.loca + 2 * g) * 2);

    // cmap: a Unicode subtable, format 12 (full range) or 4 (BMP).
    let glyphOf = () => 0;
    for (let i = 0, n = u16(t.cmap + 2); i < n; i++) {
      const platform = u16(t.cmap + 4 + 8 * i), encoding = u16(t.cmap + 6 + 8 * i), s = t.cmap + u32(t.cmap + 8 + 8 * i);
      if (!(platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10)))) continue;
      if (u16(s) === 12) {
        glyphOf = (c) => {
          for (let g = 0, groups = u32(s + 12); g < groups; g++) {
            const o = s + 16 + 12 * g;
            if (c >= u32(o) && c <= u32(o + 4)) return u32(o + 8) + c - u32(o);
          }
          return 0;
        };
        break;
      }
      if (u16(s) === 4) {
        const seg = u16(s + 6), ends = s + 14, starts = ends + seg + 2, deltas = starts + seg, ranges = deltas + seg;
        glyphOf = (c) => {
          for (let k = 0; k < seg; k += 2) {
            if (c > u16(ends + k)) continue;
            if (c < u16(starts + k)) return 0;
            const range = u16(ranges + k);
            if (!range) return (c + u16(deltas + k)) & 0xffff;
            const g = u16(ranges + k + range + 2 * (c - u16(starts + k)));
            return g ? (g + u16(deltas + k)) & 0xffff : 0;
          }
          return 0;
        };
      }
    }

    // glyf: a glyph's contours as points {x, y, on}, components placed by their matrices.
    function contours(g, m = [1, 0, 0, 1, 0, 0], out = []) {
      if (loca(g) === loca(g + 1)) return out;
      const o = t.glyf + loca(g), count = i16(o);
      if (count < 0) {
        let p = o + 10, flags;
        do {
          flags = u16(p);
          const part = u16(p + 2);
          p += 4;
          // shortcut: offsets are read as x/y (ARGS_ARE_XY_VALUES), not point numbers; Archivo's Latin uses no other.
          const dx = flags & 1 ? i16(p) : b.readInt8(p), dy = flags & 1 ? i16(p + 2) : b.readInt8(p + 1);
          p += flags & 1 ? 4 : 2;
          let a = 1, bb = 0, c = 0, d = 1;
          const f2 = (q) => i16(q) / 16384;
          if (flags & 8) { a = d = f2(p); p += 2; }
          else if (flags & 0x40) { a = f2(p); d = f2(p + 2); p += 4; }
          else if (flags & 0x80) { a = f2(p); bb = f2(p + 2); c = f2(p + 4); d = f2(p + 6); p += 8; }
          const [A, B, C, D, E, F] = m;
          contours(part, [A * a + C * bb, B * a + D * bb, A * c + C * d, B * c + D * d, A * dx + C * dy + E, B * dx + D * dy + F], out);
        } while (flags & 0x20);
        return out;
      }
      const ends = Array.from({ length: count }, (_, i) => u16(o + 10 + 2 * i));
      const points = count ? ends[count - 1] + 1 : 0;
      // Past the contour ends and the instructions (their length, then their bytes).
      let p = o + 12 + 2 * count;
      p += u16(p - 2);
      const flags = [];
      while (flags.length < points) {
        const f = b[p++];
        flags.push(f);
        if (f & 8) for (let r = b[p++]; r > 0; r--) flags.push(f);
      }
      const read = (short, same) => {
        let v = 0;
        return flags.map((f) => {
          if (f & short) v += f & same ? b[p++] : -b[p++];
          else if (!(f & same)) { v += i16(p); p += 2; }
          return v;
        });
      };
      const xs = read(2, 16), ys = read(4, 32);
      let first = 0;
      for (const end of ends) {
        const contour = [];
        for (let i = first; i <= end; i++) contour.push({ x: m[0] * xs[i] + m[2] * ys[i] + m[4], y: m[1] * xs[i] + m[3] * ys[i] + m[5], on: Boolean(flags[i] & 1) });
        out.push(contour);
        first = end + 1;
      }
      return out;
    }

    // GPOS kerning: the pair adjustments (lookup type 2, or 9 wrapping it) of every 'kern' feature.
    const pairTables = [];
    if (t.GPOS) {
      const g = t.GPOS, features = g + u16(g + 6), lookups = g + u16(g + 8), wanted = new Set();
      for (let i = 0; i < u16(features); i++) {
        if (b.toString('latin1', features + 2 + 6 * i, features + 6 + 6 * i) !== 'kern') continue;
        const f = features + u16(features + 6 + 6 * i);
        for (let k = 0; k < u16(f + 2); k++) wanted.add(u16(f + 4 + 2 * k));
      }
      for (const index of [...wanted].sort((x, y) => x - y)) {
        const l = lookups + u16(lookups + 2 + 2 * index), subtables = [];
        for (let k = 0; k < u16(l + 4); k++) {
          let s = l + u16(l + 6 + 2 * k), type = u16(l);
          if (type === 9) { type = u16(s + 2); s += u32(s + 4); }
          if (type === 2) subtables.push(s);
        }
        pairTables.push(subtables);
      }
    }
    const coverage = (c, glyph) => {
      if (u16(c) === 1) { for (let i = 0; i < u16(c + 2); i++) if (u16(c + 4 + 2 * i) === glyph) return i; return -1; }
      for (let i = 0; i < u16(c + 2); i++) { const r = c + 4 + 6 * i; if (glyph >= u16(r) && glyph <= u16(r + 2)) return u16(r + 4) + glyph - u16(r); }
      return -1;
    };
    const classOf = (c, glyph) => {
      if (u16(c) === 1) { const start = u16(c + 2); return glyph >= start && glyph < start + u16(c + 4) ? u16(c + 6 + 2 * (glyph - start)) : 0; }
      for (let i = 0; i < u16(c + 2); i++) { const r = c + 4 + 6 * i; if (glyph >= u16(r) && glyph <= u16(r + 2)) return u16(r + 4); }
      return 0;
    };
    const bits = (v) => v.toString(2).replace(/0/g, '').length;
    // The first value's x advance: its fields come in bit order, x placement and y placement before it.
    const xAdvance = (format, at) => (format & 4 ? i16(at + 2 * bits(format & 3)) : 0);
    function kern(left, right) {
      let sum = 0;
      for (const subtables of pairTables) {
        for (const s of subtables) {
          const index = coverage(s + u16(s + 2), left);
          if (index < 0) continue;
          const f1 = u16(s + 4), f2 = u16(s + 6), size = 2 * (bits(f1) + bits(f2));
          if (u16(s) === 1) {
            const set = s + u16(s + 10 + 2 * index);
            let found = false;
            for (let i = 0; i < u16(set); i++) {
              const r = set + 2 + i * (2 + size);
              if (u16(r) === right) { sum += xAdvance(f1, r + 2); found = true; break; }
            }
            if (found) break;
            continue;
          }
          const c1 = classOf(s + u16(s + 8), left), c2 = classOf(s + u16(s + 10), right);
          sum += xAdvance(f1, s + 16 + (c1 * u16(s + 14) + c2) * size);
          break;
        }
      }
      return sum;
    }
    return { unitsPerEm, glyphOf, advance, contours, kern };
  });
}

// A line of text set in the font: its glyphs, each one's pen position and the line's width, in px.
function setLine(font, text, size, tracking) {
  const glyphs = [...text.normalize('NFC')].map((char) => font.glyphOf(char.codePointAt(0)));
  const scale = size / font.unitsPerEm, track = (tracking / 1000) * size;
  const at = [];
  let pen = 0;
  glyphs.forEach((glyph, i) => {
    at.push(pen);
    pen += font.advance(glyph) * scale + (i < glyphs.length - 1 ? track + font.kern(glyph, glyphs[i + 1]) * scale : 0);
  });
  return { glyphs, at, width: pen, scale };
}

// The caption as an SVG path, centred on x (or starting there, align 'left') with its baseline at y, in px; '' when there is none.
// shortcut: no ligatures or other GSUB substitutions (Photoshop's default 'liga' joins fi and fl); add GSUB if a caption shows the difference.
export function captionPath(font, text, { x, baseline, size, tracking, align = 'center' }) {
  for (const char of text.normalize('NFC')) if (!font.glyphOf(char.codePointAt(0)) && char.trim()) console.warn(`  ! Archivo has no glyph for «${char}»`);
  const { glyphs, at, width, scale } = setLine(font, text, size, tracking);
  const left = align === 'left' ? x : x - width / 2, n = (v) => Math.round(v * 100) / 100;
  let d = '';
  glyphs.forEach((glyph, i) => {
    for (const contour of font.contours(glyph)) {
      const pt = (q) => `${n(left + at[i] + q.x * scale)} ${n(baseline - q.y * scale)}`;
      const mid = (a, c) => ({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, on: true });
      // Start on a point on the curve (between the first two if neither is).
      const start = contour.findIndex((q) => q.on);
      const ring = start < 0 ? [mid(contour[0], contour[1]), ...contour.slice(1), contour[0]] : [...contour.slice(start), ...contour.slice(0, start)];
      d += `M${pt(ring[0])}`;
      for (let k = 1; k <= ring.length; k++) {
        const q = ring[k % ring.length];
        if (q.on) { d += `L${pt(q)}`; continue; }
        const next = ring[(k + 1) % ring.length];
        d += `Q${pt(q)} ${pt(next.on ? next : mid(q, next))}`;
        if (next.on) k++;
      }
      d += 'Z';
    }
  });
  return d;
}

// --- The page ---

// The 2800 × 2800 sheet of side 'l' or 'r' as raw RGB.
// The photo goes whole on its box's centre, its long side the box's (a landscape 2310 wide, a portrait or square
// 2226 tall; the other side from its ratio, so it can pass the box's short sides), kept 80 px from the sheet's edges
// and 120 px above the caption's baseline; or as its entry asks: `crop` [left, top, width, height] in the
// original's pixels (upright) cut first and fitted whole in the box, `focus` [x, y] (0–1) filling the box, cut round that point.
export async function composePage(file, photo, font, side) {
  const meta = await sharp(file).metadata();
  const { width, height } = meta.autoOrient ?? meta;
  let image = sharp(file).rotate();
  const crop = photo.crop;
  if (crop !== undefined) {
    const [left, top, w, h] = Array.isArray(crop) ? crop : [];
    if (![left, top, w, h].every(Number.isInteger) || left < 0 || top < 0 || w < 1 || h < 1 || left + w > width || top + h > height) throw new Error(`${file}: "crop" must be [left, top, width, height] in whole pixels inside the ${width} × ${height} photo`);
    // Cut to a buffer first: sharp would otherwise resize before it extracts.
    image = sharp(await image.extract({ left, top, width: w, height: h }).toBuffer());
  }
  const [w, h] = crop ? [crop[2], crop[3]] : [width, height];
  const box = boxOn(w > h ? 'landscape' : 'portrait', side);
  const focus = photo.focus;
  if (focus !== undefined && !(Array.isArray(focus) && focus.length === 2 && focus.every((v) => typeof v === 'number' && v >= 0 && v <= 1))) throw new Error(`${file}: "focus" must be [x, y], each from 0 to 1`);
  let resized;
  if (focus) {
    // Cover: the scaled photo is at least the box; slide the cut so the focal point is as near its centre as fits.
    const scale = Math.max(box.width / w, box.height / h), sw = Math.round(w * scale), sh = Math.round(h * scale);
    const clamp = (v, max) => Math.min(Math.max(0, Math.round(v)), max);
    const scaled = await image.resize(sw, sh).toBuffer();
    resized = sharp(scaled).extract({ left: clamp(focus[0] * sw - box.width / 2, sw - box.width), top: clamp(focus[1] * sh - box.height / 2, sh - box.height), width: box.width, height: box.height });
  } else if (crop) resized = image.resize(box.width, box.height, { fit: 'inside' });
  else {
    let [pw, ph] = w > h ? [box.width, (h * box.width) / w] : [(w * box.height) / h, box.height];
    const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
    const fit = Math.min(1, (Math.min(cx, LAYOUT.size - cx) - 80) / (pw / 2), Math.min(cy - 80, LAYOUT.caption.baseline - 120 - cy) / (ph / 2));
    if (fit < 1) {
      [pw, ph] = [pw * fit, ph * fit];
      console.warn(`  ! ${path.basename(file)}: scaled to ${(fit * 100).toFixed(1)} % to keep clear of the sheet's edges and the caption`);
    }
    resized = image.resize(Math.round(pw), Math.round(ph), { fit: 'fill' });
  }
  const { data, info } = await resized.toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const layers = [{ input: data, raw: { width: info.width, height: info.height, channels: info.channels }, left: box.left + Math.round((box.width - info.width) / 2), top: box.top + Math.round((box.height - info.height) / 2) }];
  const caption = typeof photo.caption === 'string' ? photo.caption.trim() : '';
  if (caption) {
    const { color, ...rest } = LAYOUT.caption;
    const d = captionPath(font, caption, rest);
    layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${LAYOUT.size}" height="${LAYOUT.size}"><path d="${d}" fill="${color}"/></svg>`), left: 0, top: 0 });
  }
  return sharp({ create: { width: LAYOUT.size, height: LAYOUT.size, channels: 3, background: LAYOUT.paper } }).composite(layers).removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

// The intro's text page: a left page's sheet with the title line and the text, its paragraphs split at blank
// lines and wrapped at spaces to its 2:3 box's width. Throws when the text does not fit the box.
// shortcut: no hyphenation or justification; a word wider than the box runs out of it (none is, in prose).
export function introTextPage(font, title, text) {
  const box = boxOn('portrait', 'l'), x = box.left, { body } = INTRO;
  const lines = [];
  let baseline = box.top + INTRO.title.size;
  if (title?.trim()) {
    lines.push({ text: title.trim(), baseline, ...INTRO.title });
    baseline += body.leading * INTRO.gap;
  } else baseline = box.top + body.size;
  const paragraphs = String(text ?? '').trim().split(/\n\s*\n/).map((p) => p.split(/\s+/).filter(Boolean)).filter((words) => words.length);
  for (const words of paragraphs) {
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && setLine(font, next, body.size, body.tracking).width > box.width) {
        lines.push({ text: line, baseline, ...body });
        baseline += body.leading;
        line = word;
      } else line = next;
    }
    lines.push({ text: line, baseline, ...body });
    baseline += body.leading * 1.5;
  }
  // The last line's descenders stay inside the box.
  const bottom = (lines.at(-1)?.baseline ?? box.top) + body.size * 0.25;
  if (bottom > box.top + box.height) throw new Error(`the intro text is too long for its page: ${Math.round(bottom - box.top)} of ${box.height} px; shorten it`);
  const d = lines.map((l) => captionPath(font, l.text, { x, baseline: l.baseline, size: l.size, tracking: l.tracking, align: 'left' })).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${LAYOUT.size}" height="${LAYOUT.size}"><path d="${d}" fill="${LAYOUT.caption.color}"/></svg>`;
  return sharp({ create: { width: LAYOUT.size, height: LAYOUT.size, channels: 3, background: LAYOUT.paper } }).composite([{ input: Buffer.from(svg), left: 0, top: 0 }]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

// A side's sheet drawn at PAGE px as its page, shaded along its spine edge (the right edge on 'l', the left on 'r').
async function writePage(sheet, file, side) {
  const page = await sharp(sheet.data, { raw: sheet.info }).resize(PAGE, PAGE, { kernel: 'lanczos3' }).raw().toBuffer();
  const spineRight = side === 'l', strip = Buffer.alloc(GUTTER.length * PAGE * 4);
  for (let y = 0; y < PAGE; y++) GUTTER.forEach((alpha, i) => { strip[(y * GUTTER.length + (spineRight ? GUTTER.length - 1 - i : i)) * 4 + 3] = Math.round(alpha * 255); });
  const shade = { input: strip, raw: { width: GUTTER.length, height: PAGE, channels: 4 }, left: spineRight ? PAGE - GUTTER.length : 0, top: 0 };
  await sharp(page, { raw: { width: PAGE, height: PAGE, channels: 3 } }).composite([shade]).webp({ quality: 85, effort: 6, smartSubsample: true }).toFile(file);
}

// --- The run ---

const placeholderName = (id) => id.split(/[_-]+/).filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
const folders = async (dir) => (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => e.name).sort();
// Fields the script writes on a photo; anything else on it (caption, focus, crop, hidden) is the owner's.
const OWN = new Set(['file', 'left', 'right', 'wide', 'single']);

async function main() {
  const only = process.argv.slice(2);
  const text = await readFile(jsonPath, 'utf8');
  const config = JSON.parse(text);
  const cache = JSON.parse(await readFile(cachePath, 'utf8').catch(() => '{}'));
  const font = await loadFont(path.join(root, 'source', 'fonts', 'Archivo-Regular.ttf'));
  let drawn = 0, skipped = 0, removed = 0, hidden = 0;
  for (const collectionId of await folders(sourceDir)) {
    if (only.length && !only.includes(collectionId)) continue;
    const collection = config.collections.find((item) => item.id === collectionId);
    if (!collection) { console.warn(`! ${collectionId}: not in collection.json; add the collection there first`); continue; }
    console.log(collectionId);
    // The intro spread: drawn when its photo or entry (or the title it prints) changed; its pages go with its entry.
    const introKey = `${collectionId}/intro`, introPages = ['intro-l.webp', 'intro-r.webp'];
    const introOutputs = introPages.map((page) => path.join(publicDir, collectionId, page));
    if (collection.intro) {
      // Its pages' paths are the script's; the rest is the owner's.
      const { left: _left, right: _right, ...owner } = collection.intro;
      const name = (await readdir(path.join(sourceDir, collectionId))).find((n) => /\.(jpe?g|png|tiff?|webp)$/i.test(n) && n.replace(/\.[^.]+$/, '') === owner.photo);
      if (!name) console.warn(`  ! intro: no original «${owner.photo}» (.jpg|jpeg|png|tif|tiff|webp) in source/collections/${collectionId}/, left alone`);
      else {
        collection.intro = { ...owner, left: introPages[0], right: introPages[1] };
        const original = path.join(sourceDir, collectionId, name);
        // 'text-photo': the spread's order (text left, photo right), so a spread cached in the old order is redrawn alone.
        const hash = createHash('sha1').update(`${VERSION}\ntext-photo\n${collection.title}\n${JSON.stringify(owner)}\n`).update(await readFile(original)).digest('hex');
        if (cache[introKey] === hash && (await Promise.all(introOutputs.map((out) => readFile(out).then(() => true, () => false)))).every(Boolean)) skipped++;
        else {
          await writePage(await introTextPage(font, collection.title, owner.text), introOutputs[0], 'l');
          await writePage(await composePage(original, owner, font, 'r'), introOutputs[1], 'r');
          cache[introKey] = hash;
          drawn++;
          console.log(`  ${introKey}`);
        }
      }
    } else {
      const gone = (await Promise.all(introOutputs.map((out) => unlink(out).then(() => true, () => false)))).some(Boolean);
      delete cache[introKey];
      if (gone) { removed++; console.log(`  - ${introKey}: no intro in collection.json, its pages removed`); }
    }
    collection.artists ??= [];
    for (const artistId of await folders(path.join(sourceDir, collectionId))) {
      const names = (await readdir(path.join(sourceDir, collectionId, artistId))).filter((name) => !name.startsWith('.'));
      for (const name of names.filter((n) => !ORIGINAL.test(n))) console.warn(`  ! ${artistId}/${name}: not NN-name.jpg|jpeg|png|tif|tiff|webp, left out`);
      const originals = names.filter((n) => ORIGINAL.test(n)).sort((a, b) => Number(a.match(ORIGINAL)[1]) - Number(b.match(ORIGINAL)[1]) || a.localeCompare(b));
      let artist = collection.artists.find((item) => item.id === artistId);
      if (!originals.length && !artist?.photos.some((photo) => photo.file)) { console.warn(`  ! ${artistId}: no originals yet, left alone`); continue; }
      if (!artist) collection.artists.push((artist = { id: artistId, name: placeholderName(artistId), photos: [] }));
      const outDir = path.join(publicDir, collectionId, 'artists', artistId);
      await mkdir(outDir, { recursive: true });
      const photos = [];
      for (const name of originals) {
        const file = name.replace(/\.[^.]+$/, '');
        if (photos.some((photo) => photo.file === file)) throw new Error(`${collectionId}/${artistId}: two originals named ${file}`);
        const before = artist.photos.find((photo) => photo.file === file) ?? {};
        const owner = Object.fromEntries(Object.entries(before).filter(([key]) => !OWN.has(key)));
        const photo = { file, ...owner, left: `artists/${artistId}/${file}-l.webp`, right: `artists/${artistId}/${file}-r.webp` };
        photos.push(photo);
        const original = path.join(sourceDir, collectionId, artistId, name);
        const key = `${collectionId}/${artistId}/${file}`;
        const hash = createHash('sha1').update(`${VERSION}\n${JSON.stringify(owner)}\n`).update(await readFile(original)).digest('hex');
        const outputs = [photo.left, photo.right].map((page) => path.join(publicDir, collectionId, page));
        if (owner.hidden) { hidden++; continue; }
        if (cache[key] === hash && (await Promise.all(outputs.map((out) => readFile(out).then(() => true, () => false)))).every(Boolean)) { skipped++; continue; }
        for (const [i, side] of ['l', 'r'].entries()) await writePage(await composePage(original, owner, font, side), outputs[i], side);
        cache[key] = hash;
        drawn++;
        console.log(`  ${key}${owner.caption ? ` «${owner.caption}»` : ''}`);
      }
      // Generated photos whose original is gone: their pages and entries go. An entry renamed to a new file
      // still names its old pages: those go too, unless a photo of the new list uses that path.
      const kept = new Set(photos.flatMap((photo) => [photo.left, photo.right]));
      for (const old of artist.photos.filter((photo) => photo.file)) {
        const gone = !photos.some((photo) => photo.file === old.file);
        const stale = [old.left, old.right].filter((page) => typeof page === 'string' && page.startsWith(`artists/${artistId}/`) && !kept.has(page));
        if (!gone && !stale.length) continue;
        for (const page of stale) await unlink(path.join(publicDir, collectionId, page)).catch(() => {});
        removed++;
        console.log(`  - ${collectionId}/${artistId}/${old.file}: ${gone ? 'original removed, pages and entry removed' : `renamed, old pages removed (${stale.join(', ')})`}`);
      }
      for (const key of Object.keys(cache)) if (key.startsWith(`${collectionId}/${artistId}/`) && !photos.some((photo) => key === `${collectionId}/${artistId}/${photo.file}`)) delete cache[key];
      // With a folder, the artist's photos are its originals: earlier hand-made entries (no "file") leave the list, their files stay.
      const handMade = artist.photos.filter((photo) => !photo.file).length;
      if (handMade) console.warn(`  ! ${artistId}: ${handMade} earlier pages replaced by the folder's (their files are kept)`);
      artist.photos = photos;
      if (!artist.photos.length) collection.artists.splice(collection.artists.indexOf(artist), 1);
    }
  }
  const next = `${JSON.stringify(config, null, 2)}\n`;
  if (next !== text) await writeFile(jsonPath, next);
  await writeFile(cachePath, `${JSON.stringify(cache, null, 2)}\n`);
  console.log(`${drawn} pages drawn, ${skipped} unchanged, ${removed} removed${hidden ? `, ${hidden} hidden (not drawn)` : ''}${next !== text ? '; collection.json updated' : ''}`);
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) await main();
