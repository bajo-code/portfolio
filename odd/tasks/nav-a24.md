# Navegación al estilo de A24

Redesign the page chrome after a24.raviklaassens.com: site name and the booklet's info table at the
top left, Diego / Cerrar at the top right, the section nav as a bar at the bottom centre. Branch
`feat/nav-a24`, on top of `feat/librillos-sin-sobre`; not pushed.

## Specs

- S1. "Usa este estilo de la web de a24" (screenshot of a24.raviklaassens.com on a phone: film
  title in large uppercase serif top left, under it a small table of ruled rows with spaced
  small-caps labels on the left — DIRECTED BY, YEAR, STARRING — and values right-aligned; a light
  bar at the bottom centre with the logo and "Films · Television · Index ⌃", the current one with a
  dot under it; nothing else on the page but the tilted disc).
- S2. "Nav debajo": the section nav (Colecciones, Polaroids, Índice with its list of collections)
  is a bar at the bottom centre, as on A24; the current section marked with a dot; Índice opens
  upward. On phones too.
- S3. "Enlace superior nombre de la web que recarga la misma esquina sup izq": "bajoelencuadre" at
  the top left is a link that goes to the home page (reloads it).
- S4. "Diego y cerrar esquina sup derecha": "Diego" (about) at the top right on the row, and
  "Cerrar" in that same corner while a booklet is open (as today).
- S5. "Info de los libros debajo del nombre de la web": under the site name, the front booklet's
  info as A24's film table: its title, then ruled rows with small spaced labels and right-aligned
  values (the collection's dates from `year`; its artists; its pages — or "Próximamente" for
  collections without content). It replaces the caption under the booklet and changes with the
  front booklet. While a booklet is open, the chosen artist shows there as it does today in the
  caption's eyebrow.
- S6. Keep the site's own palette and type (no new fonts), accessibility (links/buttons, focus,
  Escape closes Índice, tap targets ≥ 44 px on phones), prev/next arrows reachable, and the 3D row
  unobstructed. Update README/DECISIONS where they describe the header, caption or nav; the
  "Rediseñar la navbar" decision is recorded with the A24 reference.

- S7. "Diferencia un poco la zona de descripcion debajo del nombre de la web y mi nombre, desde el
  punto de vista de diseño y user experience dale un toque mas diferente": the info table must read
  as a different layer from the brand corners ("bajoelencuadre" top left, "Diego" top right):
  brand = italic serif in the corners; info = A24's film-table register (title in large
  uppercase serif, labels in small spaced mono, values in sans, hairline rules), with clear space
  between the wordmark and the table.
- S8. "Deja el nav con el mismo estilo que a24": the bottom nav as A24's: a white rectangular bar
  (square corners), the site name at its left inside the bar, the current section in black with a
  small dot under it, the others in grey, "Índice" with an up chevron opening upward.
- S9. "cambia los colores de la web a los de a24, el color de fondo beige no me acaba de
  convencer": A24's palette: a light neutral grey page with a soft paper grain (no beige), near-black
  ink, grey for inactive items; the 3D scene's background/fog/ground and anything beige in the UI
  (setlist panel, preloader, about page) follow it, so no beige shows anywhere.

- S10. "sigo viendo muy tosco el diseño de la descripcion. Quizas aplicar una fuente que tenga buena
  sinergia con Apple Garamond, reducir el tamaño del titulo, seguir el grid que tiene a24 y quitar
  la linea de paginas: xxxx": the site serif becomes Apple Garamond (public/fonts/AppleGaramond*.woff2,
  restored from the stashed font change) for the brand and titles, keeping italics where they are;
  the info table uses Instrument Sans (public/fonts/instrument-sans-400/500/600.woff2, OFL) as its
  companion sans for labels and values; the collection title is smaller; the table follows A24's
  grid (equal row rhythm, a hairline above each row, label left in small spaced caps, value right,
  long values wrapping inside their row, everything on the wordmark's left edge); the "Páginas"
  row is removed.

## Tasks

| ID | Specs | Route | Commit |
|---|---|---|---|
| T1 | S1–S6 | worker: src/main.tsx, src/style.css, docs | see git log |
| T2 | S1–S6 | parent: browser check desktop and phone | |
| T4 | S10 | worker: Apple Garamond + Instrument Sans, refined A24 grid table, no pages row | pending |
| T3 | S7, S8, S9 | worker: info table register, A24 bar, A24 palette (UI and scene) | see git log |

## Log

- L1 (user, with a screenshot of A24 on a phone): "Usa este estilo de la web de a24 [Image #1] Nav
  debajo Enlace superior nombre de la web que recarga la misma esquina sup izq Diego y cerrar
  esquina sup derecha Info de los libros debajo del nombre de la web"
- L2 (context): four nav directions were shown first in design/nav-bajoelencuadre/ (01 floating
  pill, 02 colophon, 03 negative edge, 04 full-screen index); the user chose the A24 layout above.
  Earlier the user said the current nav "esta muy visto" and wanted it reviewed on desktop,
  tablet and phone.
- L3 (worker, T1): wordmark is `<a href={siteBase} target="_self">` (full reload, router skips it);
  info table (title + FECHAS / ARTISTAS / PÁGINAS, live region) under it replaces the caption;
  `.site-nav` is a `--bg-center` pill at the bottom centre, dot under the current item, Índice
  opens upward, hidden while a booklet is read; arrows level with it on desktop, just above it on
  phones (≤ 650 px). scene.ts untouched. `bun run build`: tsc + vite build green (built in 2.88 s).
  Not yet seen in a browser (T2).
- L4 (evidence, parent): browser at 1084×1272: wordmark and the info table top left (title, FECHAS
  2024 – 2026, ARTISTAS 16, PÁGINAS), Diego top right, the bar at the bottom centre with the dot
  under Colecciones, arrows at the screen sides level with the bar; no console errors. PÁGINAS
  showed 34 (bookletPageCount) while the bound booklet the scene draws has 162 (one page per photo
  plus covers); fixed to use the larger, as the scene's boundPageCount does. Phone (390×844) not
  seen: the iframe check timed out.
- L5 (user): "manten quizas las flechas en la zxona inferior, de cara a user experience que es
  mejor?" — answer: keep them at the bottom, beside the bar (controls grouped in one band, thumb
  reach on phones, they stay off the booklet); already so in T1.
- L6 (user): "Diferencia un poco la zona de descripcion debajo del nombre de la web y mi nombre,
  desde el punto de vista de diseño y user experience dale un toque mas diferente. - Deja el nav con
  el mismo estilo que a24 - cambia los colores de la web a los de a24, el color de fondo beige no me
  acaba de convencer"
- L7 (worker, T3): S7 info title upright uppercase serif (tight), DM Mono labels 10 px .2em, DM Sans
  values 13 px, black hairlines, 34 px under the wordmark (24 phones). S8 `.site-nav` white, square,
  soft neutral shadow, DM Sans links, decorative `aria-hidden` "bajoelencuadre" mark at its left
  (hidden ≤ 440 px), current ink + dot, others #666, Índice ink as A24's Index, white square
  panel. S9 CSS tokens --bg #efefef / --bg-center #f3f3f3 / --bg-edge #e8e8e8 / --ink #111111,
  setlist tab/panel white, warm shadows neutral, theme-color and `C.fogColor` #efefef; booklet
  paper and the phone setlist (stage floor, sheet) kept. Open: the runtime theme still comes from
  public/albums/collection.json `theme` (beige; applyTheme sets the CSS vars, the meta and the fog
  from it) and src/collection.ts defaultTheme, both outside T3's surfaces, as is the beige
  public/favicon.svg. `bun run build`: tsc + vite green (built in 3.69 s). Not seen in a browser.
- L8 (evidence, parent): the beige came from data (collection.json theme, collection.ts
  defaultTheme, favicon); switched to #efefef / #f3f3f3 / #e8e8e8 / #111111. Browser at 1084 px:
  --bg #efefef, --ink #111111; info table in its own register (uppercase serif title, mono
  labels, sans values, black hairlines); white square bar with the site name, Colecciones with the
  dot, Polaroids grey, Índice ⌃; while reading: bar hidden, ARTISTA row shows the picked artist,
  arrows at the bottom; no beige visible. Phone not seen.
- L9 (user): "sigo viendo muy tosco el diseño de la descripcion. Quizas aplicar una fuente que tenga
  buena sinergia con Apple Garamond, reducir el tamaño del titulo, seguir el grid que tiene a24 y
  quitar la linea de paginas: xxxx"
- L10 (parent): Apple Garamond woff2 restored from stash@{0} (licence still to confirm before
  publishing, see public/fonts/README.md in the stash); Instrument Sans 400/500/600 latin woff2
  downloaded from fontsource (OFL, same family as Instrument Serif).
- L11 (worker, T4): S10 the serif stack is `'Apple Garamond', Georgia, serif` everywhere (16
  places in style.css, italics unchanged; @font-face 300/400/700 each with italic); Instrument Sans
  400/500/600 @font-face; Atelier Fleur faces, unicode-range hack and preloads gone, index.html
  preloads AppleGaramond, AppleGaramond-Italic and instrument-sans-400; atelier-fleur-*.otf and
  instrument-serif*.woff2 deleted (no references left). Info table: title upright normal case 24 px
  (20 phones/short landscape), 30 px rows (28 phones) with a hairline above each and under the
  last, labels Instrument Sans 500 10.5 px .12em caps at 65% ink, values Instrument Sans 400
  13.5 px right-aligned, up to three artists one a line (`white-space: pre-line`), 30 px under the
  wordmark; Páginas row and its derivation removed. Menu bar in Instrument Sans. scene.ts
  untouched (its canvases use Georgia/Arial, not the site stack). `bun run build`: tsc + vite green
  (built in 2.34 s); no Atelier Fleur / Instrument Serif left in src/ or index.html. Not seen in a
  browser.
- L12 (evidence, parent): browser at 1084 px: fonts loaded Apple Garamond 400 normal/italic and
  Instrument Sans 400/500; wordmark and Diego in Garamond italic; title "Entre tupés, creepers y
  rockabilly" in upright Garamond ~24 px on one line; rows FECHAS 2024 – 2026 and ARTISTAS 16 in
  Instrument Sans between hairlines, no Páginas row; the bottom bar in Instrument Sans. Phone not
  seen.

