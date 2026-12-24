# Polaroids page (after instant.ryanyee.me)

Replace the «Próximamente» /polaroids page with a copy of instant.ryanyee.me: a 3D spiral stream of
Polaroids and a grid mode with a row break at each change of year, fed from a drop-in folder.

## Specs

- S1 Request: «Siguiente bloque, pagina de polaroids. Quiero hacer exactamente esta pagina https://instant.ryanyee.me/ . Salvo usar las fuentes de mi proyecto, y yusar mis polaroid, crea una carpeta al que subir las polaroid con año + nombre para ordenarlas, el modo grid mostrara las filas por año cuando haya una salto de año, habra un salto de fila, lo unico que no tengo tantas polaroid, en total calculo unas 20 quizas.»
- S2 Folder (L2): «Plano: public/polaroids/2024-nombre.jpg» — «Una sola carpeta; año y nombre en el archivo (2024-maria.jpg, 2025-juan-y-ana.jpg).» The index is generated automatically: dropping a file is enough.
- S3 Menu (L2): «Ocultarlo, como la referencia» — «Solo la cabecera de la referencia; añado un enlace a inicio en ella.»
- S4 Theme (L2): «El gris claro de tu web» — «Coherente con el resto; el botón pasa a oscuro.»
- S5 Photos (L2): «Todavía no» — «Creo la carpeta y la página con marcos vacíos; al subir fotos aparecen solas.»
- S6 Grid: «el modo grid mostrara las filas por año cuando haya una salto de año, habra un salto de fila» (photos ordered by year then name).
- S7 Scope change (L4, supersedes the grid of S1/S6, the header of S3 and the toggle of S4): «desarolla esto en /polaroids para asi no interactuar por error con la home y las colecciones. Añade la X de cerrar y elimina el modo grid y el boton para modo slider. Siempre sera un slider y elimina el numero del año y el logo del nav. Deja solo la X de cerrar para volver a la home» — stream only, no grid or its toggle, no year label, no home logo/link, no theme toggle (only the X remains), site light grey; the X returns home; the gallery scene must not receive any input while /polaroids is shown. Photos still ordered by year then name.

## Tasks

- T1 S1–S7 — polaroids folder, index, stream, detail, X home, gallery inert (grid removed by S7) — worker — commit: pending

## Log

- L1 Original request (verbatim): S1.
- L2 User decisions: folder «Plano: public/polaroids/2024-nombre.jpg»; menu «Ocultarlo, como la referencia»; theme «El gris claro de tu web»; photos «Todavía no».
- L3 Reference study (headless Chrome, 1440×900; screenshots `%TEMP%/gpnKKq7a/ref-1-rest.jpg`, `ref-2-scrolled.jpg`, `ref-3-grid.jpg`, `ref-4-grid-scrolled.jpg`, `ref-5-open.jpg`, `ref-6-light.jpg`): Next.js, no canvas; each Polaroid is `button.stream-item` with its own JS-computed `matrix3d` (perspective in the matrix), child `span.stream-card` with its own `matrix3d`, then `picture > img.graded`. A long 3D spiral/ribbon of cards crossing the screen; blank dark Polaroid frames fill the spiral; the wheel advances the stream without moving `scrollY`. Header: year («2026») top left in Space Grotesk; top right a grid toggle (`aria-label="show the grid"`, hand-drawn SVG icon) and a light/dark toggle (`aria-label="Switch between light and dark"`, a dot). Grid: 7 columns of upright Polaroids, centred title «Polaroid portraits by Ryan Yee», photos appear "developing" (dark blue tint fading in like real instant film), page scrolls normally. Clicking a photo opens its own route (`/076`, «Portrait of Meg»). Photo buttons are named by the person; there are ~100 photos.
- L4 (user, verbatim): S7. Sent to the running worker before it finished.
- L5 Worker (T1): built S1, S2, S5, S7 (with S3's hidden menu and S4's light grey); S6, the grid, the year label, the home link and the theme toggle were built, then removed by S7. Reference source read: its two Catmull-Rom paths and tuning (drift .012, wheel 22e-5/px, hover .08, coast .5 s, intro 2.25 s, 48 cards per speed unit) are copied in `src/polaroids.tsx`; its "blank" frames on the far arc are the cards' black backs. The photo is cropped into a CSS-drawn print (files are pictures, not scans of whole Polaroids). Found and fixed: the gallery's masthead (opacity 0, not inert) took clicks over the Polaroids page; stream cards' z-index covered a photo's view; sharp opening files by name kept them locked on Windows (two stale dev servers, PIDs 23168/29088, were killed with the user's approval). `scripts/check-polaroids.mjs` RED on the «Próximamente» page, GREEN after.
- L6 (user, verbatim): «Reduce el slider en 30 imagenes, añade la textura de la pagina original para la parte trasera de la polaroid y añadela ami proyecto». `M.fewer = 30` (18 cards a cycle on an upright phone, verified in Chrome); `public/polaroid-back.webp` downloaded from instant.ryanyee.me (987 × 1200, 18 KB) as `.stream-back`'s background, verified in a screenshot.
- L7 (user, verbatim): «añade la taextura frontal para solo añadir la imagen recortada». The reference has no separate front texture (its photos are whole scans, 2205 × 2700; its dark cards are backs). `public/polaroid-front.webp` cut from one of its scans: window detected at 5.5 / 4.9 / 4.75 / 19.8 % and made transparent; the photo sits under it. check-polaroids green at 1440, 390, reduced motion and with no photos; build ships both textures.
