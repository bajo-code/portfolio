# Evolución: UI, limpieza y escena 3D
Especificación del dueño (L1). Orden: limpieza, UI, vuelo y `kind`, build.

## Specs
- S1-S5: secciones 1.1, 1.2, 1.3, 2 y 3 de L1, que se cita entera y manda.

## Tasks
- [x] T1 · Fase 2 limpieza (S4) · inline
- [x] T2 · 1.1 tipografía 500/600 y líneas izquierda→derecha (S1) · inline
- [x] T3 · 1.2 logo, menú, submenú, filtro, Cerrar (S2) · inline
- [x] T4 · 1.3 flechas y guía del cursor (S3) · inline
- [x] T5 · 3.1 levantamiento directo (S5) · inline
- [x] T6 · 3.2 kind booklet/letter/about-frame (S5) · inline; con marcadores hasta los materiales del dueño (poema, imágenes de la carta, avatar, .glb); el rediseño de portada y contraportada (3.2, punto 1) queda fuera
- [ ] T7 · Avatar animado dentro del marco (un GIF del dueño); pendiente del archivo. Ojo: una textura de canvas solo toma el primer fotograma del GIF; hay que decodificar los fotogramas o convertirlo a vídeo/hoja de sprites.

## Log
L1:
# Especificación de Refactorización, UI/UX y Nuevas Funcionalidades — `bajoelencuadre`

## Contexto del Proyecto
Portfolio de fotografía analógica (`bajo-code/portfolio`) construido con **Three.js + Solid + Vite** y **LeafThrough**. 
Actualmente deriva de *Discography* (Dmytro Barylo). Necesitamos limpiar los restos del proyecto musical (manteniendo únicamente el aviso legal requerido por la licencia PolyForm Noncommercial 1.0.0), corregir problemas visuales detectados tras el despliegue en producción y evolucionar la escena 3D hacia tres tipos de elementos en la fila principal: fotolibros, una carta plegada interactiva y un marco de fotos 3D para `/about`.

---

## FASE 1: Correcciones Críticas de UI/UX y Tipografía (Alta Prioridad)

### 1.1. Tipografía y Jerarquía Visual (`src/style.css`, `index.html`, `src/main.tsx`)
- **Sustitución de fuente Serif:** Reemplazar `PP Eiko` (de la que faltan pesos) por **Cormorant Garamond** (pesos `400`, `500`, `600`, regular e italic) en formato `.woff2` autoalojado en `public/fonts/`, manteniendo **Inter Tight** como fuente secundaria/UI.
- **Subtítulos:** Aplicar `font-weight: 500` o `600` a los subtítulos para mejorar la legibilidad y presencia sobre la escena.
- **Animación de bordes en títulos y subtítulos:** Añadir una transición donde los bordes/líneas divisorias de títulos y subtítulos se dibujen de **izquierda a derecha** (`transform: scaleX(0)` -> `scaleX(1)` con `transform-origin: left`) en cada cambio o iteración de colección.

### 1.2. Navegación, Menú e Índice (`src/main.tsx`, `src/style.css`)
- **Logo en el `<nav>`:** Diseñar e integrar un isotipo/logo SVG minimalista (forma circular inspirada en un objetivo/encuadre de cámara) para `bajoelencuadre` en la barra de navegación.
- **Unificación del menú y submenú:**
  - Hacer que el enlace **"Diego"** tenga exactamente el mismo estilo visual, espaciado y comportamiento que el resto de elementos del menú.
  - Eliminar el índice duplicado de colecciones dentro del submenú.
  - Aumentar el `font-size` de los elementos del submenú para mejorar su jerarquía y legibilidad.
  - Hacer la barra de scroll (`::-webkit-scrollbar` / `scrollbar-width`) del submenú ligeramente más ancha y visible.
- **Filtro de artistas / colecciones:** Corregir el bug del cursor personalizado en `:hover` (actualmente se fusiona blanco sobre blanco y desaparece) o rediseñar este componente para que herede exactamente la estética, contraste y comportamiento del `<nav>` principal.
- **Botón "Cerrar" (Vista de lectura):** Reubicar y rediseñar el botón de cerrar (por ejemplo, integrándolo de forma limpia en la esquina superior derecha alineado con la retícula del masthead o junto a la barra de control inferior, con área táctil clara y contraste garantizado sobre cualquier fotografía).

### 1.3. Controles del Libro y Cursor Creativo (`src/main.tsx`, `src/scene.ts`)
- **Flechas en vista normal:** Revisar y estilizar las flechas de anterior/siguiente en la vista normal para que tengan trazo fino (`1px`), buena alineación y estética editorial (eliminando los iconos actuales).
- **Cursor guía sobre páginas:** Cuando el puntero se sitúa sobre las páginas izquierda/derecha y muestra la guía flotante ("Anterior" / "Siguiente" o similar), cambiar su tipografía a la **fuente secundaria (`Inter Tight`)** en lugar de la serif, con tracking limpio y buen contraste sobre las fotos.

---

## FASE 2: Limpieza del Repositorio Heredado (Prioridad Media-Alta)

Eliminar toda referencia funcional o documental a *Discography* / música sin romper la lógica de enrutamiento ni el build:
1. **Scripts y archivos obsoletos:** Eliminar `scripts/download-covers.sh`, `scripts/check-booklet.mjs` y `scripts/check-album.mjs`. Limpiar `README.md` y `package.json` dejando únicamente la documentación de `bajoelencuadre` y el aviso de copyright obligatorio.
2. **Rutas y metadatos (`src/collection.ts`, `src/main.tsx`, `public/albums/collection.json`):**
   - Eliminar alias de rutas heredadas de CD (`/listen`, `/open`, `?album=`). Mantener `/collection/<id>`, `/collection/<id>/booklet`, `/collection/<id>/letter` y `/about`.
   - Limpiar el campo `musicbrainz` del esquema TypeScript y de `collection.json`.

---

## FASE 3: Evolución de la Escena 3D y Arte (Prioridad Media)

### 3.1. Ajuste de la animación de vuelo de los fotolibros (`src/scene.ts`)
- Revisar el objeto de configuración `C` en `src/scene.ts` para eliminar el movimiento de "extracción lateral de caja de CD" (*jewel case*) heredado.
- Ajustar la trayectoria hacia un **levantamiento directo y fluido** hacia la cámara (*Direct Lift*), más natural para un fotolibro físico.

### 3.2. Nuevos tipos de ítems en la fila (`kind` en `collection.json` y `src/scene.ts`)
Refactorizar la instanciación de elementos en `GalleryScene` para soportar 3 valores en `album.kind`:
1. **`"booklet"` (Fotolibros):** Comportamiento estándar con vista avanzada y diseño renovado de portada y contraportada (aplicando la nueva jerarquía tipográfica de Cormorant Garamond + Inter Tight y estética de fotolibro editorial).
2. **`"letter"` (Colección especial: Carta plegada):**
   - Malla 3D articulada en 3 secciones (tríptico con 2 bisagras `THREE.Group`, sin usar el shader de enrollado de `LeafThrough`).
   - En la fila aparece plegada; al hacer clic (`/collection/<id>/letter`), vuela al centro y despliega sus paneles hasta quedar plana.
   - Superponer una capa interactiva limpia en Solid con el poema tipografiado e imágenes interactivas clicables.
3. **`"about-frame"` (Marco de fotos final -> `/about`):**
   - Situar al final de la lista de colecciones un modelo 3D `.glb` de un marco de fotos de sobremesa negro con soporte trasero (tipo *Standing Picture Frame 01*).
   - Cargar en su plano interior la textura de un **avatar estilo sketch de un esqueleto rockabilly con tupé/peinado y cámara analógica**.
   - Al hacer clic sobre el marco, animar la cámara en `GalleryScene` haciendo un *zoom* suave hacia el marco mientras se despliega la vista `/about` (y retroceder la cámara al cerrarla).

---

## Orden de Ejecución Sugerido para el Orquestador
1. **Paso 1:** Ejecutar Fase 2 (limpieza de archivos muertos y metadatos musicales) + verificación con `bun run typecheck`.
2. **Paso 2:** Ejecutar Fase 1 completa (fuentes, animación de bordes de izquierda a derecha, rediseño de nav/submenú/filtro de artistas, cursor con fuente secundaria, flechas y botón cerrar).
3. **Paso 3:** Ajustar la curva de vuelo en `src/scene.ts` (Fase 3.1) y preparar la arquitectura `kind` para el marco 3D (`/about`) y la carta plegada (Fase 3.2).
4. **Paso 4:** Validar build de producción con `bun run build`.
