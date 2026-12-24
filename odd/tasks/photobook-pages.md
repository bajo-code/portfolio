# Photobook page system and new avatar

Generate the photobook interior pages automatically from the owner's Photoshop template, from
original photos in per-artist folders, and swap the animated avatar in the /about frame.

## Specs

- S1 Request: «Queda pendiente cambiar el avatar animado, [Image #1] y renombralo al actual sin el v8... . Y montar todo el sistema de imagenes, para el cual tengo este script de photoshop que monta la plantilla» (files: `C:\Users\Diego B\Downloads\avatar-flash.mp4`, `C:\Users\Diego B\Desktop\crear_plantilla_fotolibro_interior.jsx`).
- S2 Avatar: replace the frame video with avatar-flash.mp4 under the current name `public/collections/about/portrait.mp4`; the still shown before playback / with reduced motion must be the new avatar too (the GLB's embedded `Portrait` image).
- S3 Template (from the .jsx, verbatim values): «Crear documento maestro (2400 x 2800 px, 72 ppp, RGB)»; «Capa de fondo: Blanco papel natural (#F5F4F0)»; «Grupo Vertical (3:4) -> 1620 x 2160 px (X: 390, Y: 210 a 2370)»; «Grupo Horizontal (4:3) -> 1920 x 1440 px (X: 240, Y: 570 a 2010)»; «Capa de Texto fija en el margen inferior (X: 1200, Y: 2610)», `textItem.size = 26`, `textItem.tracking = 20`, `Justification.CENTER`, color `2B2B2B`, sample «Título de la fotografía, 2026», font «Archivo Regular».
- S4 Decisions (L2): flow «Automático (recomendado)» — «Dejas las fotos en una carpeta y un script genera cada página con la plantilla: papel, caja 3:4 o 4:3 según la foto y pie de foto. Sin Photoshop.»; caption «De collection.json» — «Un título por foto escrito en el catálogo.»; scope «Sí, rehacerlas todas» (Entre tupés, creepers y rockabilly); font «Archivo (la de la plantilla)» — «Licencia libre (OFL); la añado al proyecto.»
- S5 Folders (L3): «Sí: source/collections/<colección>/<artista>/NN-nombre.jpg» — «Una subcarpeta por artista, originales fuera de public/ y sin subirlos a git; las páginas se generan en public/.» The folder name is the artist id for the filter; order by the NN prefix; display names and captions live in collection.json.
- S6 Page format (L5): «Plantilla centrada en página cuadrada (recomendado)» — «Mantengo todas tus medidas y añado papel a los lados (2800×2800); mismas sombras de lomo que hoy. El libro 3D no cambia.» (the photobook is square, 1024×1024 pages; L4 was wrong).
- S7 Manual control (L5, user question verbatim): «si quiero ajustar en caso de una imagen apaisada el encuadre, lo puedo hacer manual sin problema, o en caso de quiera quitar una imagen oprque no me convence o lo que sea?» — per-photo framing override in collection.json (focal point or exact crop); deleting the original removes its page and entry on the next run; an optional hidden flag hides a photo without deleting its original.
- S8 Polaroids (L5): «Vuelve a añadir el Proximamente y boton de cerrar en /polaroids , cuando las escanee ya desbloqueas la pagina con el carousel» — unlock «Manual, cuando me lo pidas» — «Próximamente» and the X until the owner asks to switch the stream on.
- S9 Avatar squeeze (L5): «Déjalo así» (the new video is 3% wider than the frame window; kept squeezed).

## Tasks

- T1 S2 — avatar video and GLB poster — worker — commit: 4f926ef
- T2 S3–S7 — page generator, folders, captions, Archivo font, framing/hidden/delete — worker — done (verified by parent)
- T3 S4 — regenerate Entre tupés pages from the originals — pending: waits for the owner's originals
- T4 S8 — Polaroids back to «Próximamente» + X, stream behind a manual switch — inline — commit: 90c47b7

## Log

- L1 Original request (verbatim): S1.
- L2 User decisions: «Automático (recomendado)»; «De collection.json»; «Sí, rehacerlas todas»; «Archivo (la de la plantilla)».
- L3 User asked «que es mejor, una carpeta con todas las imagenes juntas y que luego en base a una combinacion de nombre sirva para los filtros, o carpertas separadas?»; recommended per-artist subfolders outside public/; chose «Sí: source/collections/<colección>/<artista>/NN-nombre.jpg».
- L4 (corrected in L5) I wrote that current pages are 878 × 1024 (6:7); the worker measured all 392 artist pages at 1024 × 1024 and the photobook square (`pageAspect: 1`, 120 × 120 mm), with gutter shading baked into -l/-r.
- L5 User answers: page format «Plantilla centrada en página cuadrada (recomendado)»; Polaroids unlock «Manual, cuando me lo pidas»; avatar «Déjalo así». T1 done by its worker: portrait.mp4 = avatar-flash.mp4 (H.264, 1064×1478, 3 s), GLB still = its first frame (560×804 JPEG), checks green.
- L6 T2: scripts/build-photobook-pages.mjs (template master 2400×2800 centred on a 2800×2800 sheet, 1024×1024 -l/-r WebP with spine shading; caption as SVG paths from Archivo Regular, source/fonts/); collection.json photo entries `{file, caption?, focus?, crop?, hidden?, left, right}`; cache source/collections/.pages-cache.json. Parent re-ran check-photobook-pages, page-zoom, info-rows, legacy-links, polaroids, typecheck, lint, build: green. Caption ≈9.5 px at 1024 (no larger zoom copy yet). T3 will leave the old hand-made pages as orphans to delete.
