# Site tweaks — about rows, intro order, artist separators, AMO glassine

Four owner requests in one message (L1); the last sentence was cut off after «y».

## Specs
- S1 (L1) «quita los subtitulos con el año, el tiempo y el borde negro del subtittulo que se quedo» — on /about remove the YEAR and TIME rows and the leftover black hairline border.
- S2 (L1) «en la primera coleccion, añade primero el texto del principio y luego mi foto al principio, Hazlo editable igual que las demas desde el CMS» — the first collection's intro spread shows the text first, then the owner's photo; both editable from the CMS like the rest (text already; photo replaceable).
- S3 (L1) «necesito que en version desktop y tablet de la primera coleccion, cuando estes an artistas All, cuando se acaben las imagenes de los artistas, añadas una pagina en blanco para separar losa rtistas, en mobile da igual porque solo se muestra una pagina.»
- S4 (L1) «Aplica el papel cristal a la coleccion especial de AMO» — the letter (/amo) gets the glassine jacket.

## Tasks
- T1 S1, S3, S4 — site: about rows, separators, AMO glassine — worker — done (L2–L6) — commit: pending
- T2 S2 — generator + CMS: intro order and editable intro photo — worker — commit: pending

## Log
- L1 (user, verbatim): «1. quita los subtitulos  con el año, el tiempo y el borde negro del subtittulo que se quedo 2 en la primera coleccion, añade primero el texto del principio y luego mi foto al principio, Hazlo editable igual que las demas desde el CMS 3 necesito que en version desktop y tablet de la primera coleccion, cuando estes an artistas All, cuando se acaben las imagenes de los artistas, añadas una pagina en blanco para separar losa rtistas, en mobile da igual porque solo se muestra una pagina. 4 Aplica el papel cristal a la coleccion especial de AMO y»
- L2 (user, verbatim, S4): «a esta seccion no puedes quitale el candado y añadirle el papel cristal?» — the letter's padlock, keyhole and locked shade removed; it keeps `soon` (no title, doesn't open).
- L3 (user, verbatim, S1): «haz que ocupe hasta final de pagina la imagen» — the /about photo runs to the page's end (no paper strip under it), cropped at the sides on taller screens.
- L4 (user, verbatim, S1): «sube un poco la fuente de Diego de tamaño y métele al poema un efecto máquina de escribir» — title about 13% larger; the poem types out when it first comes into view (caret, attribution after, no reflow, whole text for screen readers and the fluid canvas, none with reduced motion).
- L5 (user, verbatim, S1): «bájale la velocidad al efecto máquina escribir del poema, que sea más lento» — 80 ms a character, 900 ms at a line's end (was 34 and 420), in `TYPEWRITER` (main.tsx).
- L6 (worker) T1 done: S1 the YEAR and TIME rows, Madrid's clock and every first-screen hairline (the title's too, read as the border «que se quedó») removed; S3 a blank paper page after each artist but the last in «Todos» spreads (desktop, tablet), none on phones or with one artist (check-separators); S4 the letter in the glassine (check-glassine). DECISIONS and README updated.
