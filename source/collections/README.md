# Originals of the photobook pages

The photos the photobook's pages are made from. They stay on this machine: git ignores everything
here but this README (keep a backup of your own). `scripts/build-photobook-pages.mjs` draws every page
from them in the layout measured on Fred Herzog's *Modern Color* (270 × 270 mm; it replaced the Photoshop
template): paper #F5F4F0, the photo on a 3:2 or 2:3 box toward the spine (so the left and right pages mirror), the
caption centred under it in Archivo, into
`public/collections/<collection>/artists/<artist>/`, which is what the site uses.

```
source/collections/
  <collection id>/          the collection's id in collection.json (it must be there already)
    intro.png               the intro spread's photo (optional; see below), any name its entry gives
    <artist id>/            one folder per artist: its name is the id the artist filter uses
      01-name.jpg           NN-name.jpg | .jpeg | .png | .tif | .tiff | .webp, NN giving the order
      02-other-name.tif
```

Then run, from the project folder:

```bash
bun scripts/build-photobook-pages.mjs              # every collection here
bun scripts/build-photobook-pages.mjs <collection>  # only that one
```

Each photo becomes one page, as a left and a right page (`01-name-l.webp`, `01-name-r.webp`, 1024 px),
and the artist's list in `public/collections/collection.json` is written from its folder. Only pages
whose photo or entry changed are drawn again (the cache is `.pages-cache.json` here).

## In collection.json

A new artist gets a name made from its folder (`los_torontos` → «Los Torontos»): change its `name`
there, the script never overwrites it. Each photo's entry is named by its file (without the
extension), and what you add to it is kept on every run:

```json
{ "file": "01-name", "caption": "Título de la fotografía, 2026", "left": "…", "right": "…" }
```

- `caption`: the text under the photo. Without one, the page has no caption.
- The photo is shown whole, its long side as long as its box's (wider than tall: as wide as the 3:2 box,
  2310 px of the 2800 sheet; taller or square: as tall as the 2:3 box, 2226 px), centred on the box, so
  a 4:3 or 3:4 photo is a little taller or wider than the box. One so nearly square that it would reach
  the caption is scaled down, and the run says so. To frame it yourself:
  - `"focus": [x, y]`: fills the box, cutting off what is outside it, kept as near that point as
    fits: `[0.5, 0.5]` the centre, `[0.5, 0]` the top, `[0, 0.5]` the left (each from 0 to 1).
  - `"crop": [left, top, width, height]`: cuts that part of the photo first (in its pixels, upright as
    it is shown), then fits it whole inside the box; its shape picks the box.
- `"hidden": true`: leaves the photo out of the photobook but keeps its original and entry; its pages
  are not drawn (any it has are left alone). Remove it to show the photo again: the next run draws them.

Run the script again after editing an entry: that page alone is redrawn.

## The intro spread

The first spread after the cover, in the photobook of every artist («Todos»; with an artist picked it
starts with that artist): the collection's title and a text on the left page, then the photo on the right.
Put the photo in the collection's folder (not an artist's) and give the collection, in collection.json:

```json
"intro": { "photo": "intro", "text": "First paragraph…\n\nSecond paragraph…" }
```

- `photo`: the photo's file name without the extension (`intro` for `intro.png`).
- `text`: the left page's text, a blank line (`\n\n`) between paragraphs; the script breaks the lines
  inside a left page's 2:3 box (the photo's box, mirrored), in Archivo. If it does not fit, the run stops and says so: shorten it.
- `caption`, `focus`, `crop`: as on a photo, for the photo; the caption goes under it on the right page only.

The pages are `public/collections/<collection>/intro-l.webp` (the text) and `intro-r.webp` (the photo);
the script adds their paths to the entry (`left`, `right`). Remove `intro` and run the script: its pages go.
The CMS edits the text, the photo's caption («Pie de foto», up to 120 characters, plain text), its framing («Encuadre…») and the photo itself («Cambiar foto de entrada…»:
saved here as `intro.<ext>`, the one it replaces moved to `source/.cms-rejected/<collection>/`, never deleted).

## Taking a photo out

Delete its original from the artist's folder and run the script: its pages and its entry go. An
artist whose folder is empty goes too. An entry moved to a renamed original (the CMS's «Reordenar»
renumbers the NN and moves each entry, its old page paths still on it) has the old pages removed. A collection or artist with no folder here is left as it is,
so a copy of the project without the originals changes nothing.

## The font

`source/fonts/Archivo-Regular.ttf` is Archivo Regular (Omnibus-Type, SIL Open Font License,
`source/fonts/OFL.txt`), from Google Fonts' repository for the family (googlefonts/Archivo, commit
b5d6398, `fonts/ttf/`). The script draws the captions from its outlines; the site does not load it.
