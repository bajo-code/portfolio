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

## Tasks

| ID | Specs | Route | Commit |
|---|---|---|---|
| T1 | S1–S6 | worker: src/main.tsx, src/style.css, docs | see git log |
| T2 | S1–S6 | parent: browser check desktop and phone | |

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

