# Tipografía libre y mejoras de experiencia

Replace Apple Garamond with EB Garamond (OFL) paired with Instrument Sans, cut the page to two
families, and apply nine UX improvements from the design-skill review. Branch `feat/tipografia-ux`,
on top of `feat/nav-a24`; not pushed.

## Specs

- S1. Type, option chosen by the user: "1 · EB Garamond + Instrument Sans (libre)": EB Garamond
  (public/fonts/eb-garamond-400-normal/-400-italic/-500-normal/-500-italic.woff2, OFL, Fontsource
  latin) replaces Apple Garamond everywhere, italics and upright kept where they are now, sizes
  raised about 10–15% to match ITC Garamond's larger x-height where needed; Instrument Sans stays
  for the info table and the bar; DM Sans and DM Mono are removed and their uses (arrows, ×,
  bubble label, load error) move to Instrument Sans (or inline SVG for arrows/× if better). Two
  families, at most ~5 files loaded; preload only what the first view shows; font-display swap
  with metric-adjusted fallbacks (size-adjust / ascent-override) so the info table doesn't jump.
  Apple Garamond files are deleted (its web licence was never cleared). Docs agree with the CSS on
  sizes (info table, corner link).
- S2. "1–2 · Abrir con Tab y etiquetas en castellano": a Tab-reachable, named control opens the
  front booklet (e.g. the info-table title as a button "Abrir «título»"), focus moves to «Cerrar»
  when it opens and back when it closes; every accessible label and live text in Spanish
  (e.g. "Interactive album gallery", "Previous/Next album", "Loading albums", "Booklet pages … of").
- S3. "3–4 · «03 / 10» en la ficha y años en el Índice": the info table shows the front
  collection's position and the total (e.g. a row "COLECCIÓN 01 / 06"), tabular figures; the
  Índice list shows each collection's dates where it has them, and the list is navigable with the
  arrow keys, Escape returning focus to the Índice button.
- S4. "5–7 · Polaroids, zonas táctiles y respuesta al pulsar": «Polaroids», which has no content
  yet, is marked as not ready in the bar (kept discoverable, visibly «próximamente», not the same
  weight as the live sections); arrows, «Diego»/«Cerrar» and bar items get hit areas of at least
  44×44 px without changing how they look; buttons and links give press feedback (a slight
  scale on :active), with explicit transition properties.
- S5. "8–9 · Pista en móvil y movimiento reducido": on touch devices, a one-time quiet hint
  («Desliza · mantén para girar») that disappears after the first interaction and is not shown
  again (remembered locally); prefers-reduced-motion is honoured on phones too (shorter/no
  load-in flight and no decorative motion), instead of being ignored there.
- S7. "Texto Coming Soon en lugar de pronto en polaroids, quitar el numero de coleccion en la
  descripcio, quita la linea negra debajo de fecha. Oculta el nombre de las siguienrtes colecciones
  y el nav a ????? o proximamente": the Polaroids suffix reads «Coming Soon» instead of «pronto»;
  the COLECCIÓN 01 / 06 row is removed from the info table; no black line under the last row
  (FECHAS); collections without content yet ("soon") never show their name: the info-table title
  is «?????», their generated cover/back canvases in the row show «?????» instead of the title,
  the Índice list shows «?????» with «Próximamente» as its date, and nothing else on the page
  (document title, accessible labels, live region) reveals the name.
- S6. `bun run build` passes; README.md, specs/DECISIONS.md and public/fonts/README.md updated.

## Tasks

| ID | Specs | Route | Commit |
|---|---|---|---|
| T1 | S1, S6 | worker: fonts (style.css, index.html, public/fonts, docs) | 1a5ef00 |
| T2 | S2, S3, S4, S5, S6 | worker: UX improvements (main.tsx, style.css, scene.ts if needed, docs) | 90145ae |
| T3 | S1–S5 | parent: browser check desktop and phone | |
| T4 | S7, S6 | worker: Coming Soon, info rows, hidden upcoming names | 0ff531f, 4fd201a (neutral ids) |

## Log

- L1 (user): "busca una skill de diseño web y user experience para resolver las dudas respecto que
  fuentes serian las mejores para este proyecto y algunas opciones que mejoren la experiencia de
  usuario"
- L2 (evidence): explorer applied gentle-ui-design references (composition-and-feedback,
  browse-and-compare; its SKILL.md was blocked), frontend-design-direction and
  make-interfaces-feel-better. Findings: four families too many; Apple Garamond licence uncleared
  and the repo is public; rejected serifs already listed in DECISIONS (EB Garamond never tried);
  the old caption was the only Tab-reachable open control; English accessible labels on a
  lang="es" page; Índice hides years; Polaroids leads to «Próximamente»; small hit areas.
- L3 (user): type "1 · EB Garamond + Instrument Sans (libre)"; UX: all four groups selected
  (1–2, 3–4, 5–7, 8–9).
- L4 (parent): EB Garamond 400/500 normal/italic latin woff2 downloaded from Fontsource (OFL).
  Polaroids: marked «próximamente» rather than hidden (parent decision: keeps it discoverable).
- L5 (evidence): T1 worker: EB Garamond 400/500 · normal/italic and Instrument Sans 400/500 are
  the only @font-face files; metric fallbacks from the files' own hhea/hmtx (Georgia 85.9% /
  italic 81.6%, Arial 102.6%); preloads EB 400 italic, EB 400 upright, Instrument Sans 400; arrows
  as inline SVG (neither family has ← →); serif sizes +8–10% (bar mark 16 px kept at ≤440 px:
  estimated bar 347 px at 360 px). `bun run build` green; no Apple Garamond/DM Sans/DM Mono left
  in src/ or index.html. The worker may not delete files: AppleGaramond*.woff2 (6),
  dm-sans/dm-mono-400/dm-mono-500.woff2 and instrument-sans-600.woff2 left for the parent.
- L6 (evidence, parent): deleted the leftover AppleGaramond*.woff2, dm-sans, dm-mono-400/500 and
  instrument-sans-600 files (unreferenced). Browser at 1084 px: loaded faces are only EB Garamond
  400 normal/italic and Instrument Sans 400/500; title on two lines, Diego and the bar name in EB
  Garamond italic, thin SVG arrows; build green.
- L7 (evidence): T2 worker reapplied the interrupted worker's patch (git apply --3way, clean; it
  also staged src/main.tsx and src/scene.ts) on top of 59338f1 (no ARTISTAS row on the row kept) and
  finished it: the title is a <button> «Abrir «título»» (disabled for «soon»), focus to «Cerrar»
  and back to it from the keyboard; COLECCIÓN «01 / 06» row; Índice shows dates and takes
  Arrow/Home/End/Escape; Spanish accessible names and live text; Polaroids greyer with «PRONTO»
  (dropped ≤500 px, estimated, not measured), aria-label «Polaroids, próximamente»; 44 px hit
  boxes (::before), :active scale .97 with explicit transitions; one-time touch hint
  (localStorage, guarded); prefers-reduced-motion on every screen (scene.ts and a global CSS
  rule leaving .15 s opacity fades). `bun run build` green. Not checked in a browser (T3).
- L8 (evidence, parent): browser at 1084 px, no console errors: the title is a button labelled
  «Abrir «Entre tupés, creepers y rockabilly»»; info rows COLECCIÓN 01 / 06 and FECHAS 2024 – 2026;
  bar "bajoelencuadre · Colecciones · Polaroids PRONTO · Índice"; the gallery region is labelled
  «Galería interactiva de colecciones». The load error in src/collection.ts translated too. Phone
  (360/441/500 px), keyboard focus handoff, Índice keys, touch hint and reduced motion not seen.
- L9 (user): "Sigue con las tareas, me gusta como va quedando. Añade de cambios: Texto Coming Soon en
  lugar de pronto en polaroids, quitar el numero de coleccion en la descripcio, quita la linea negra
  debajo de fecha. Oculta el nombre de las siguienrtes colecciones y el nav a ????? o proximamente"
- L10 (parent): the reviewed slice-1 fix (c46c57e) was rebased into the branch chain; every replayed
  commit builds; final tree identical to before; branch refs moved (backup/tipografia-ux kept).
- L11 (evidence): T4 worker: bar suffix «Coming Soon» (same .nav-soon style, still hidden ≤500 px,
  estimated ~465 px bar at 501 px, not measured; aria-label kept); COLECCIÓN row and its code
  removed, no hairline under the last row; `shownTitle` (collection.ts) gives «?????» for soon
  collections in the info title, Índice (date «Próximamente»), tab title and generated art; title
  button named «Colección próximamente»; the soon covers/backs are image files with the title
  baked in, so scene.ts (`hideSoonTitle`) paints the title band in the sampled paper tone and sets
  «?????» in EB Garamond italic (band positions read from the files, not seen in a browser). Still
  leaking: ids (slugs) in the address and Índice hrefs, public collection.json and image files,
  vite.config.ts preloads. `bun run build` exit 0, no ts-ignore. Not checked in a browser.
- L12 (evidence, parent): browser at 1084 px on /collection/una-semana-en-el-sur (soon): the cover
  shows «?????» in place of the title with no visible patch, info table «????? · FECHAS
  Próximamente» with no line under the last row, bar «Polaroids COMING SOON», document.title
  «bajoelencuadre»; no console errors. Still revealing names: the URL slug and Índice hrefs (ids are
  name slugs), and the public collection.json and image files.
- L13 (parent): 4fd201a renamed the five upcoming collections' ids to neutral ones (`coleccion-02`
  … `coleccion-06`), their folders under public/albums/ with them, so the address and the Índice
  links no longer reveal the names; old /collection/<old-slug> links no longer resolve (intended,
  seguimiento-revisiones F49). Still revealing: the `title` in the public collection.json and the
  image files. T rows filled from git log (T1 1a5ef00, T2 90145ae, T4 0ff531f + 4fd201a).

