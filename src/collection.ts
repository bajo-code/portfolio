// Loads the catalog from public/collections/collection.json. Each collection's artwork is in its own
// folder beside it, public/collections/<id>/, and the paths in its entry are relative to that folder.
// The shapes below document the JSON (CatalogConfig, CollectionConfig) and what the page gets from it
// (Catalog, Collection).

export interface Theme {
  background: string;
  backgroundCenter: string;
  backgroundEdge: string;
  ink: string;
}

// Generated artwork when scans are missing.
type Motif = 'sun' | 'waves' | 'arches' | 'rings' | 'lines';

export interface CollectionConfig {
  id: string;
  // A mixed catalog can name the artist on each collection.
  artist?: string;
  title: string;
  year: string;
  // What the item in the row is: a photobook (photobook), the folded letter (letter, its poem and
  // images in an overlay) or the picture frame that opens /about (about-frame, last in the row).
  // Anything else is read as a photobook.
  kind: CollectionKind;
  // The photobook's cover; a letter and the frame have none.
  cover?: string;
  // A small copy of the cover (scripts/optimize-images.mjs), loaded first on phones so the row
  // shows sooner on a slow connection; the full size follows once it is up.
  coverSmall?: string;
  // The photobook's back page.
  photobookBack?: string;
  // An image for the spine, upright: as wide as the photobook is thick, as tall as the page. Without
  // one the spine is the collection's colour.
  spine?: string;
  // Some archived photobook backs are the left or right panel of an outer spread.
  photobookBackCrop?: 'left' | 'right';
  // Archived interior photobook scans; spreads are split into pages when the photobook opens.
  photobookScans?: string[];
  // Keep each complete scanned panel when artwork crosses a spread's centre.
  photobookFit?: 'cover' | 'contain';
  // Printed sides, including covers, known without downloading/decoding the interior scans.
  photobookPageCount?: number;
  color?: string;
  accent?: string;
  motif?: Motif;
  // bajoelencuadre: a collection still to come. Its photobook sits in the row with a "Próximamente"
  // cover and does not open; it is named «Próximamente» on the page (shownTitle).
  soon?: boolean;
  // bajoelencuadre: the artists of a concert collection, in date order, with the name the list
  // shows and their photos' pages in date order (made from the photos in public/collections/<id>/<folder>/);
  // the site lays the photobook out from them (artistPages in main.tsx). Without one picked, it holds
  // them all.
  artists?: Artist[];
  // bajoelencuadre: the intro spread, first after the cover in the photobook of every artist (not with one
  // picked): the photo on the left page, the text on the right, drawn by scripts/build-photobook-pages.mjs
  // (left, right). Until they are drawn the photobook starts with the artists.
  intro?: Intro;
  // kind 'letter': its poem, a plain-text file (blank lines between stanzas), and the images shown
  // beside it, each enlarged on a click.
  poem?: string;
  letterImages?: string[];
  // kind 'about-frame': the picture in the frame, and a .glb model of the frame to use instead of
  // the one the scene builds (loaded only when set; a mesh named photo, picture, image or avatar
  // takes the picture).
  avatar?: string;
  model?: string;
}

type CollectionKind = 'photobook' | 'letter' | 'about-frame';

interface Artist {
  id: string;
  name: string;
  photos: ArtistPhoto[];
}

// A photo's pages: a vertical's on a page of its own, as a left page and as a right one; a
// landscape's two halves of a spread at full bleed, and on a page of its own (single).
// Pages drawn by scripts/build-photobook-pages.mjs name their original (`file`, NN-name without the
// extension) and are each one page; `caption`, `focus` and `crop` are how it draws them, and `hidden`
// leaves the photo out of the photobook (the loader drops it).
interface ArtistPhoto {
  file?: string;
  caption?: string;
  focus?: [number, number];
  crop?: [number, number, number, number];
  hidden?: boolean;
  wide?: boolean;
  left: string;
  right: string;
  single?: string;
}

// `photo` names its original in source/collections/<id>/, `text` is the right page's (blank lines between
// paragraphs); caption, focus and crop as on a photo.
interface Intro {
  photo: string;
  text: string;
  caption?: string;
  focus?: [number, number];
  crop?: [number, number, number, number];
  left?: string;
  right?: string;
}

// The rest of the site's content, edited by the CMS (README, CMS): the Polaroids page's switch (closed until
// the owner opens it; ?stream opens it on the dev server) and the photos it leaves out (ids, YYYY-name;
// vite.config.ts, polaroids), and the about page's credits and poem.
export interface PolaroidsConfig {
  open?: boolean;
  hidden?: string[];
}
export interface AboutConfig {
  directedBy: string;
  writtenBy: string;
  starring: string;
  poem: string[];
  poemAuthor: string;
}

export interface CatalogConfig {
  name: string;
  theme?: Partial<Theme>;
  polaroids?: PolaroidsConfig;
  about?: AboutConfig;
  collections: CollectionConfig[];
}

// Paths resolved to URLs, and the artist filled in (the scene prints it on generated spines and pages).
export interface Collection extends Omit<CollectionConfig, 'cover'> {
  cover?: string;
  artist: string;
}

export interface Catalog extends Omit<CatalogConfig, 'theme' | 'collections'> {
  theme: Theme;
  collections: Collection[];
}

// The name the page shows: a collection still to come keeps its own hidden, as «Próximamente».
export const shownTitle = (collection: Pick<CollectionConfig, 'title' | 'soon'>) => (collection.soon ? 'Próximamente' : collection.title);
// A collection's dates as the page shows them: «Próximamente» while it is still to come.
export function datesOf(collection: Pick<CollectionConfig, 'year' | 'soon'>) {
  return collection.soon ? 'Próximamente' : collection.year;
}
// The info table's rows (label, value) under the front collection's title: its dates and, only
// while its photobook is read, the artist picked (ARTISTA) or every artist (ARTISTAS «Todos»).
// Pure, so scripts/check-info-rows.mjs checks it without a browser.
export function infoRows(collection: Pick<CollectionConfig, 'year' | 'soon' | 'artists'>, reading: boolean, artist: string | null): [string, string][] {
  const rows: [string, string][] = [];
  const dates = datesOf(collection);
  if (dates) rows.push(['Año', dates]);
  const artists = collection.artists ?? [];
  if (artists.length && reading) rows.push(['Artista', artists.find((item) => item.id === artist)?.name ?? 'Todos']);
  return rows;
}

const defaultTheme: Theme = { background: '#efefef', backgroundCenter: '#f3f3f3', backgroundEdge: '#e8e8e8', ink: '#111111' };

// The site's base path, ending in /: the build's, or for a relative build (base './', as for a
// preview hosted at an address not known in advance) the folder the page was opened from, taken
// before the router changes the address.
export const siteBase = import.meta.env.BASE_URL.startsWith('.') ? new URL(import.meta.env.BASE_URL, window.location.href).pathname : import.meta.env.BASE_URL;

const collectionsUrl = (path: string) => new URL(`${siteBase}collections/${path}`, window.location.href);

// The artwork is stored as AVIF, with a WebP twin beside each file (scripts/optimize-images.mjs):
// a third smaller again, and widely decoded since 2023. Whether this browser decodes it, from a
// 2 × 2 probe; without it every artwork path is pointed at the .webp instead.
const avifProbe = 'data:image/avif;base64,AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAABsAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAjbWRhdBIACgc4ADbQENBpMg4ZQmMEwAA0AAAQkEDNQA==';
const avifSupported = new Promise<boolean>((resolve) => {
  const image = new Image();
  image.onload = () => resolve(image.width > 0);
  image.onerror = () => resolve(false);
  image.src = avifProbe;
});

// bajoelencuadre: the view as a path. The row is /collections and stays so while browsing it; a
// collection's photobook is /collections/<id>, the letter /amo, and the picture frame opens /about. Any
// other path goes to the gallery's start. The page keeps it up to date, so a link restores the gallery
// as it was. /about and /polaroids are pages shown over the gallery (the gallery stays as it was);
// /polaroids/<id> is one of the Polaroids page's photos.
// The server must answer every path with the page itself: Vite does in development, and the build
// copies index.html to 404.html for GitHub Pages.
export type GalleryMode = 'photobook' | 'letter';
export type GalleryLink = { collection: string | null; mode: GalleryMode | null; about: boolean; polaroids: boolean; polaroid: string | null };
export const aboutPath = '/about';
export const polaroidsPath = '/polaroids';
export const letterPath = '/amo';
export const collectionsPath = '/collections';

export function galleryLink(params: { collection?: string }, path: string, collections: { id: string; kind?: CollectionKind }[]): GalleryLink {
  const letter = path === letterPath;
  const collection = (letter ? collections.find((item) => item.kind === 'letter')?.id : params.collection) ?? null;
  const polaroid = path.startsWith(`${polaroidsPath}/`) ? decodeURIComponent(path.slice(polaroidsPath.length + 1)) : null;
  return { collection, mode: letter ? 'letter' : collection ? 'photobook' : null, about: path === aboutPath, polaroids: path === polaroidsPath || polaroid !== null, polaroid };
}

export function collectionPath(collection: { id: string; kind?: CollectionKind }): string {
  if (collection.kind === 'letter') return letterPath;
  if (collection.kind === 'about-frame') return aboutPath;
  return `${collectionsPath}/${encodeURIComponent(collection.id)}`;
}

// The site's base path ('' at the root of the domain), for links written by hand.
export const sitePath = (path: string) => `${siteBase.replace(/\/$/, '')}${path}`;

// The collection ids before they were renamed to English, and today's, so links with the old ones
// reach the same collection.
const renamedIds = new Map([['carta', 'letter'], ['diego', 'about'], ...[2, 3, 4, 5, 6].map((n) => [`coleccion-0${n}`, `collection-0${n}`] as [string, string])]);

// Older links still reach the page: the hash routes (#/<id>, #/<id>/booklet, #/about), the former
// /collection/<id> paths, a collection's former id (/collections/coleccion-02) and the page's own
// file (/index.html), and a path with a trailing slash (GitHub Pages redirects /amo to the folder
// /amo/ the build writes for it; the routes have none). Moves them to today's path at once, without
// adding a history entry. An unknown collection is left to the router, which goes to the start.
export function moveLegacyLinks() {
  const { hash, pathname } = window.location;
  const rest = pathname.slice(siteBase.replace(/\/$/, '').length);
  const old = rest.match(/^\/collection\/([^/]+)(\/booklet|\/letter)?\/?$/);
  const renamed = rest.match(/^\/collections\/([^/]+)\/?$/)?.[1];
  const view = (id: string, mode?: string) => mode === 'letter' ? letterPath : mode ? `${collectionsPath}/${renamedIds.get(id) ?? id}` : collectionsPath;
  let path: string | null = null;
  if (hash.startsWith('#/')) {
    const [first, mode] = hash.slice(2).split('/');
    path = first === 'about' ? aboutPath : first === 'polaroids' ? polaroidsPath : view(first, mode);
  } else if (old) path = view(old[1], old[2]?.slice(1));
  else if (renamed && renamedIds.has(renamed)) path = view(renamed, 'booklet');
  else if (pathname.endsWith('/index.html')) path = '/';
  else if (rest.length > 1 && rest.endsWith('/')) path = rest.replace(/\/+$/, '') || '/';
  if (path) window.history.replaceState(window.history.state, '', sitePath(path));
}

const rank = (collection: { kind?: CollectionKind }) => ({ photobook: 0, letter: 1, 'about-frame': 2 })[collection.kind ?? 'photobook'];

export async function loadCatalog(): Promise<Catalog> {
  const url = collectionsUrl('collection.json');
  const [response, avif] = await Promise.all([fetch(url), avifSupported]);
  // Servers with a single-page fallback answer a missing file with the page itself, so a body that
  // isn't JSON also means there is no collection.
  const config: CatalogConfig | null = response.ok ? await response.json().catch(() => null) : null;
  if (!config?.collections?.length) throw new Error(`No hay ninguna colección en ${url.pathname}`);
  return {
    ...config,
    theme: { ...defaultTheme, ...config.theme },
    // The letter is always next to last and the frame last, wherever the file has them.
    collections: [...config.collections].sort((a, b) => rank(a) - rank(b)).map((collection) => {
      // Paths are relative to the collection's folder; .webp twins stand in where AVIF isn't decoded.
      const folder = collectionsUrl(`${collection.id}/`);
      const resolve = (path?: string) => (path ? new URL(avif ? path : path.replace(/\.avif$/i, '.webp'), folder).href : undefined);
      return {
        ...collection,
        artist: collection.artist || config.name,
        cover: resolve(collection.cover),
        coverSmall: resolve(collection.coverSmall),
        photobookBack: resolve(collection.photobookBack),
        spine: resolve(collection.spine),
        photobookScans: collection.photobookScans?.map((path) => resolve(path)!),
        poem: resolve(collection.poem),
        letterImages: collection.letterImages?.map((path) => resolve(path)!),
        avatar: resolve(collection.avatar),
        model: resolve(collection.model),
        intro: collection.intro && { ...collection.intro, left: resolve(collection.intro.left), right: resolve(collection.intro.right) },
        artists: collection.artists?.map((artist) => ({
          ...artist,
          photos: artist.photos.filter((photo) => !photo.hidden).map((photo) => ({ ...photo, left: resolve(photo.left)!, right: resolve(photo.right)!, single: resolve(photo.single) })),
        })),
      };
    }),
  };
}
