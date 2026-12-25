# Vista /about editorial (A24) con revelado de cuarto oscuro

Nueva página /about: título, créditos, fila TIME con reloj de Madrid, revelado escalonado, foto hero
apaisada con poema de Facundo Cabral y efecto WebGL «Revelado de Cuarto Oscuro». Sustituye la biografía.

## Specs

- S1 Imagen: «Convertirlo y optimizarlo a `.avif` y `.webp` de alta resolución (ancho `2560px`) dentro de `public/images/about-hero.avif` y `public/images/about-hero.webp` usando `sharp`.»
- S2 Estructura: «Replicar la estructura editorial minimalista y las animaciones de entrada escalonadas de `/production/backrooms` (A24 / Ravi Klaassens), conectada tras la animación de zoom del marco 3D». Decisión (L2): «Sustituirla por la nueva estructura» (la biografía actual desaparece).
- S3 Bloque superior: «Título principal centrado: `DIEGO BAJO` (tipografía serif principal, mayúsculas, gran escala).» «Créditos centrados justo debajo con jerarquía etiqueta/valor: `Directed by` **Diego Bajo** · `Written by` **Diego Bajo** / `Starring` **Diego Bajo**»
- S4 Fila TIME: «Contenedor de ancho completo con **borde superior negro (`1px solid`)** que se dibuja de izquierda a derecha (`transform: scaleX(0) -> scaleX(1)`).» «**Extremo izquierdo:** `TIME`» «**Extremo derecho:** Reloj en tiempo real en zona horaria **`Europe/Madrid`** (`Intl.DateTimeFormat` con `timeZone: 'Europe/Madrid'`, formato `HH:MM:SS`) seguido de `2026`.»
- S5 Revelado: «Cada línea de texto (`DIEGO BAJO`, créditos y fila `TIME`) debe revelarse mediante máscara de recorte (`overflow: hidden` + traslación vertical suave `translateY(100%) -> 0` con `cubic-bezier(0.16, 1, 0.3, 1)` y retraso escalonado `stagger`).»
- S6 Foto y poema: «Debajo de la fila `TIME`, desplegar la fotografía apaisada (`about-hero.avif` / `.webp`) a pantalla completa.» «Superponer en el **tercio superior derecho** (sobre la zona clara del cielo para garantizar contraste oscuro `#141414` sin cajas de fondo) el siguiente poema con alineación editorial limpia:» «Andar y andar, siempre andando, / nada más que por andar. / No vine a explicar al mundo, / solo lo vine a tocar. / No quiero juzgar al hombre, / al hombre quiero contar.» «— *Facundo Cabral* (en cursiva)»
- S7 Efecto: «Implementar un canvas/plano WebGL con un *fragment shader* de» «Revelado de Cuarto Oscuro (Darkroom Developer)»: «La foto entra ligeramente subexpuesta/lavada y, donde pasas el puntero, una máscara orgánica (con ruido Simplex líquido) "revela" el contraste profundo, el grano de plata y la nitidez real del blanco y negro.» «que aplique una máscara interactiva suave al hacer *scroll* y al mover el cursor sobre la fotografía, respetando el blanco y negro granuloso original y manteniendo 60 fps fluidos (con fallback a `<img>` estándar si el dispositivo reduce movimiento).»
- S8 Cambio de efecto (L5): «No me convence el efecto webgl y me parece que la imagen pierde resolucion... prueba otro de los efectos». Elegido por el coordinador: «Lente Anamórfica / Desplazamiento de Cristal (Glass Refraction)»: «Una máscara circular o rectangular suave sigue al cursor con inercia, provocando una micro-refracción óptica y aberración cromática mínima en los bordes (como mirar a través del visor óptico de la Fujica 6x9).» La foto fuera del visor debe conservar toda su resolución.
- S9 «completa el diseño de los textos y ytitulos y dejalos igual de tamaño que la web [Image #1] , añade el borde inferior debajo del nombre y deja fecha y añade encima año con el año a la derecha. Quita la X de cerrar en esta pagina» (referencia: captura de a24.raviklaassens.com/production/backrooms).
- S10 «cambia las fuentes, para el nombre usa ITC Fenice BT para que vaya todo en la misma linea y la J no se salga por abajo, sube el font weight de directed by, writte, year, time y starring y subelo de tamaño un poco todo»
- S11 «Pega la zona del titulo mucho mas arriba, hay demasiado espacio»
- S12 «quita el año del time» (sustituye a «seguido de `2026`» de S4; la fila YEAR conserva 2026)
- S13 «mete a la seccion de descripciojn un poco de padding para que al barra de scroll no atraviese las lineas y que la imagen ocupe todo el ancho sin padding ni margen y el sobrante del footer quitalo»
- S14 «mueve el nombre del autor del poema mas a la derecha»
- S15 «En vista movil que las lineas de los bordes de descripcion y titulos llegen al 100% ancho porque no hay scrollbar, haz que la imagen haga zoom hasta ocupa solo este ancho y haz mas pequeño el poema y superponlo igual que en tamaño desktop conm la imagen»
- S16 «se veria mejor en blanco la letral poema?» (pregunta, sin cambio)
- S17 New effects (L17): «Dame mas efectos webgl tipo mascara o algo para la imagen del /about. El efecto negativo de los carretes de invertir no me disgusta pero dame ese y mas opciones que no sea el actual de la lupa». Chosen to compare: «1 · Negativo de carrete» (the photo as a film negative — inverted greys, faint base — with an organic noise blob under the pointer revealing the positive; option to invert the roles), «2 · Película quemada» (the pointer burns a hole with glowing orange edges showing the negative behind; it heals away from the pointer), «3 · Fuga de luz» (warm red-orange leaks entering from the edge and following the pointer, the photo stays B&W; also on scrolling into view), «4 · Grano de plata» (the photo starts as coarse silver grain; it refines to the sharp photo under the pointer, and scrolling refines it overall). All as masks: outside the effect the full-resolution photo stays untouched. Switchable locally for comparison; production keeps the lens until the owner picks.

## Tasks

- T1 S1 — imagen hero optimizada — inline — hecho — commit: pendiente
- T2 S2–S6 — estructura, reloj, revelado escalonado, foto y poema — worker — hecho — commit: pendiente
- T3 S7 — shader de revelado de cuarto oscuro — worker (con T2) — hecho — commit: pendiente
- T4 S8 — sustituir el revelado por refracción de cristal sin pérdida de resolución — worker — hecho — commit: pendiente
- T5 — nav blanco en /about y flechas ocultas sin toques — inline — hecho (verificado en Chrome)
- T6 S9 — tipografía A24, raya bajo el nombre, fila YEAR, sin X — inline — commit: pendiente
- T7 S10 — nombre en Fenice, etiquetas más gruesas, todo algo mayor — inline — commit: pendiente
- T8 S11 — bloque del título arriba — inline — hecho (captura a 937 px) — commit: pendiente
- T9 S12 — fila TIME solo con el reloj — inline — commit: pendiente
- T10 S13 — padding del texto, foto a todo el ancho, sin banda inferior — inline — hecho (Chrome a 937 px) — commit: pendiente
- T12 S14 — firma alineada a la derecha del verso más largo — inline — hecho (481 px: 467 = 467 px)
- T13 S15 — móvil: rayas al 100 %, foto con zoom, poema sobre la foto — inline — hecho (captura a 481 px)
- T11 S17 — four switchable mask effects for comparison — worker — commit: pending

## Log

- L1 (petición original, literal): «# Tarea: Construcción de la Vista `/about` (Estilo Editorial A24 + Efecto WebGL)» secciones 1–3 (citadas en S1–S7), con la tabla de cuatro efectos y la nota «las animaciones son estas pero no como se ven».
- L2 Decisiones del usuario: efecto «1 · Revelado de cuarto oscuro (recomendado)»; lectura de la foto «Sí, leer solo ese archivo»; biografía «Sustituirla por la nueva estructura».
- L3 T1: original 5036 × 3777 px, blanco y negro guardado como RGB gris (diferencia máxima entre canales 0). Salida 2560 × 1920 px: AVIF q55 558 KB, WebP q80 1,2 MB, generada con el `sharp` del proyecto. Cielo gris medio en el tercio superior; el tercio superior derecho es nube algo más oscura en la esquina.
- L4 T2–T3: `.about.about-page` en main.tsx/style.css, `src/aboutHero.ts` (WebGL 1 crudo). La barra del menú sigue visible sobre /about, así que la fila TIME y el final de la página dejan libre su franja. En móvil (≤ 650 px) el poema va debajo de la foto. La textura se sube reescalada al tamaño del canvas (sin mipmaps en WebGL 1 la hierba se veía moteada). `scripts/check-about-page.mjs`: RED (no existía `.about-name`) y luego GREEN a 1440 y 390 px, con y sin movimiento.
- L5 (usuario, literal): «No me convence el efecto webgl y me parece que la imagen pierde resolucion... prueba otro de los efectos». Causas de la pérdida en T3: lavado y suavizado global, textura subida reducida al tamaño del canvas, DPR limitado a 1,5. Se elige el efecto 2 porque deja la `<img>` original intacta fuera del visor.
- L6 T4: `src/aboutHero.ts` reescrito como lente de cristal. El canvas es transparente (alfa 0 fuera de la lente); la textura es la foto decodificada entera, con mipmaps y anisotropía en WebGL 2; DPR hasta 2; aumento 1,32×. `check-about-page.mjs`: RED (el canvas opaco tenía 1 523 325 píxeles dibujados antes de que entrase el puntero) y luego GREEN a 1440 y 390 px. Las flechas de colección, invisibles, siguen captando toques sobre la foto en móvil (y ≈ 602–644 a 390 × 844); el check toca por encima de esa franja. Es un defecto anterior y queda fuera de T4.
- L7 T5: `.app-shell:has(.about.is-shown:not(.polaroids-page)) .site-nav::before { opacity: 1 }`; las flechas con `is-shown` imponían `visibility: visible` sobre la barra oculta y recibían toques: `.bottom-bar.is-leaving .collection-arrow { visibility: hidden }`.
- L8 T6: escala tomada de la captura (1908 px, u ≈ 15,9): título 6,3 u (mín. 52 px), créditos y valores 1,125 u Inter Tight (mín. 14 px), etiquetas 0,625 u Cormorant 700 tracking .2em (mín. 9 px), filas con raya superior dibujada; raya de lado a lado bajo el nombre con margen inferior en em (la J de Cormorant desciende). Fila «YEAR — 2026» sobre «TIME — reloj 2026» (etiqueta en inglés como TIME y los créditos). Sin «·» entre créditos, como A24. La X se oculta en /about (`closeShown` sin `aboutOpen`); al abrir con teclado el foco va a Índice.
- L9 T7: nombre en `Fenice` (la ITC Fenice del proyecto), una línea, J sobre la línea base; margen bajo el nombre .32em → .12em. Cormorant ya estaba en su peso máximo (700), así que las etiquetas llevan `-webkit-text-stroke: .025em currentColor`. Tamaños: título 6,3 → 7 u (mín. 58 px), valores 1,125 → 1,25 u (mín. 15 px), etiquetas 0,625 → 0,75 u (mín. 10,5 px). Verificado en captura a 937 px.
- L10 T8: `.about-intro` sin `min-height: 100svh`, arriba `max(56px, 5u)`; `.about-head` sin `flex: 1` y alineado al inicio. La foto sigue justo después de las filas.
- L11 T9: TIME muestra solo `HH:MM:SS`; `check-about-page` exige ahora `/^TIME ?\d\d:\d\d:\d\d$/`.
- L12 T10: `.about-intro` con padding lateral `max(16px, 1,5u)`; `.about.about-page` sin barra de scroll visible (`scrollbar-width: none` y `::-webkit-scrollbar`), sigue desplazándose con rueda, teclado y dedo; sin padding inferior. Medido: foto 0–937 px de 937, texto 16–921 px, foto acaba en 941/941 px.
- L13 T12: `.about-poem footer { text-align: right }` y caja ajustada al verso más largo (`width: max-content; max-width: 34%`; en móvil se anula el máximo).
- L14 T13 (≤650 px): `.about-intro` sin padding lateral, filas y nombre con 14 px dentro; `.about-hero` 80svh con `overflow: hidden`, `<img>` y canvas de la lente con la misma caja (alto 100 %, centrados con `left: 50%; translate: -50%`); poema absoluto arriba a la derecha a 13 px. El margen inferior móvil de T11 se retiró: el poema ya no es lo último. `check-about-page` sondea ahora la parte visible de la foto (la imagen móvil es más ancha que la pantalla).
- L15 S16 medido sobre la foto: cielo bajo el poema gris 188 (escritorio) / 194 (móvil). `#141414` da 9,7:1 / 10,4:1 de contraste medio; blanco 1,9:1 / 1,8:1 (1,2:1 en las nubes claras). Se mantiene oscuro.
- L16 (user, verbatim): «en el /about usa el formato de tiempo de 12 horas con pm y am». `en-US`, `hour12: true` → `05:48:47 PM`; `check-about-page` exige `/^TIME ?\d\d:\d\d:\d\d [AP]M$/`.
- L17 (user, verbatim): S17 request; options table shown; owner selected 1, 2, 3 and 4.
