# Polaroids

Drop the photos for the Polaroids page (`/polaroids`) here. Nothing else to edit: the page lists every
file in this folder named `YYYY-name` and ordered by year, then name.

- Names: `YYYY-name.jpg` (also `.png`, `.webp` or `.avif`), the year then the person or people, words
  joined by hyphens: `2024-maria.jpg`, `2025-juan-y-ana.jpg`. The name is shown as «Maria» and
  «Juan y Ana» (each word capitalised, `y`, `de`, `la`… kept lower-case inside a name); accents may be
  used (`2024-maría.jpg`). The year groups the photos in the grid, a row of its own per year.
- The file is the picture itself; the page draws the white Polaroid frame around it and crops it to
  the frame's square window. Crop a scan of a whole Polaroid to its picture first.
- Two files with the same year and name: the second is left out. A file named otherwise (no year,
  spaces) is left out too, with a warning in the dev server's or the build's output.
- The page draws each photo at 480 and 1200 px as AVIF with a WebP twin (made with `sharp`: on request
  by the dev server, in `dist/polaroids/img/` by the build); the originals don't go into the build.
  Any size works; 1600 px or more on the long side is plenty.
- Each photo has its own address: `/polaroids/2025-juan-y-ana`.

With fewer photos than the stream holds (about fifty), blank frames fill it.
