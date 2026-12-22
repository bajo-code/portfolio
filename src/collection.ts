// Loads the collection from public/albums/collection.json. Each album's artwork is in its own
// folder beside it, public/albums/<id>/, and the paths in its entry are relative to that folder.
// The shapes below document the JSON (CollectionConfig, AlbumConfig) and what the page gets from it
// (Collection, Album).

export interface Theme {
  background: string;
  backgroundCenter: string;
  backgroundEdge: string;
  ink: string;
}

// Generated artwork when scans are missing.
export type Motif = 'sun' | 'waves' | 'arches' | 'rings' | 'lines';

export interface AlbumConfig {
  id: string;
  // A mixed collection can name the artist on each album.
  artist?: string;
  title: string;
  year: string;
  // What the item in the row is: a photobook (booklet), the folded letter (letter, its poem and
  // images in an overlay) or the picture frame that opens /about (about-frame, last in the row).
  // Anything else is read as a booklet.
  kind: AlbumKind;
  // The booklet's cover; a letter and the frame have none.
  cover?: string;
  // A small copy of the cover (scripts/optimize-images.mjs), loaded first on phones so the row
  // shows sooner on a slow connection; the full size follows once it is up.
  coverSmall?: string;
  // The booklet's back page.
  bookletBack?: string;
  // An image for the spine, upright: as wide as the booklet is thick, as tall as the page. Without
  // one the spine is the album's colour.
  spine?: string;
  // Some archived booklet backs are the left or right panel of an outer spread.
  bookletBackCrop?: 'left' | 'right';
  // Archived interior booklet scans; spreads are split into pages when the booklet opens.
  bookletScans?: string[];
  // Keep each complete scanned panel when artwork crosses a spread's centre.
  bookletFit?: 'cover' | 'contain';
  // Printed sides, including covers, known without downloading/decoding the interior scans.
  bookletPageCount?: number;
  color?: string;
  accent?: string;
  motif?: Motif;
  // bajoelencuadre: a collection still to come. Its booklet sits in the row with a "Próximamente"
  // cover and does not open; it is named «Próximamente» on the page (shownTitle).
  soon?: boolean;
  // bajoelencuadre: the artists of a concert collection, in date order, with the name the list
  // shows and their photos' pages in date order (made from the photos in public/albums/<id>/<folder>/);
  // the site lays the booklet out from them (artistPages in main.tsx). Without one picked, it holds
  // them all.
  artists?: Artist[];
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

export type AlbumKind = 'booklet' | 'letter' | 'about-frame';

export interface Artist {
  id: string;
  name: string;
  photos: ArtistPhoto[];
}

// A photo's pages: a vertical's on a page of its own, as a left page and as a right one; a
// landscape's two halves of a spread at full bleed, and on a page of its own (single).
export interface ArtistPhoto {
  wide?: boolean;
  left: string;
  right: string;
  single?: string;
}

export interface CollectionConfig {
  name: string;
  theme?: Partial<Theme>;
  albums: AlbumConfig[];
}

// Paths resolved to URLs, and the artist filled in (the scene prints it on generated spines and pages).
export interface Album extends Omit<AlbumConfig, 'cover'> {
  cover?: string;
  artist: string;
}

export interface Collection extends Omit<CollectionConfig, 'theme' | 'albums'> {
  theme: Theme;
  albums: Album[];
}

// The name the page shows: a collection still to come keeps its own hidden, as «Próximamente».
export const shownTitle = (album: Pick<AlbumConfig, 'title' | 'soon'>) => (album.soon ? 'Próximamente' : album.title);
// A collection's dates as the page shows them: «Próximamente» while it is still to come.
export function datesOf(album: Pick<AlbumConfig, 'year' | 'soon'>) {
  return album.soon ? 'Próximamente' : album.year;
}
// The info table's rows (label, value) under the front collection's title: its dates and, only
// while its booklet is read, the artist picked (ARTISTA) or every artist (ARTISTAS «Todos»).
// Pure, so scripts/check-info-rows.mjs checks it without a browser.
export function infoRows(album: Pick<AlbumConfig, 'year' | 'soon' | 'artists'>, reading: boolean, artist: string | null): [string, string][] {
  const rows: [string, string][] = [];
  const dates = datesOf(album);
  if (dates) rows.push(['Año', dates]);
  const artists = album.artists ?? [];
  if (artists.length && reading) rows.push(['Artista', artists.find((item) => item.id === artist)?.name ?? 'Todos']);
  return rows;
}

const defaultTheme: Theme = { background: '#efefef', backgroundCenter: '#f3f3f3', backgroundEdge: '#e8e8e8', ink: '#111111' };

// The site's base path, ending in /: the build's, or for a relative build (base './', as for a
// preview hosted at an address not known in advance) the folder the page was opened from, taken
// before the router changes the address.
export const siteBase = import.meta.env.BASE_URL.startsWith('.') ? new URL(import.meta.env.BASE_URL, window.location.href).pathname : import.meta.env.BASE_URL;

const albumsUrl = (path: string) => new URL(`${siteBase}albums/${path}`, window.location.href);

// The artwork is stored as AVIF, with a WebP twin beside each file (scripts/optimize-images.mjs):
// a third smaller again, and widely decoded since 2023. Whether this browser decodes it, from a
// 2 × 2 probe; without it every artwork path is pointed at the .webp instead.
const avifProbe = 'data:image/avif;base64,AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAABsAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAjbWRhdBIACgc4ADbQENBpMg4ZQmMEwAA0AAAQkEDNQA==';
export const avifSupported = new Promise<boolean>((resolve) => {
  const image = new Image();
  image.onload = () => resolve(image.width > 0);
  image.onerror = () => resolve(false);
  image.src = avifProbe;
});

// bajoelencuadre: the view as a path. The row is /collections and stays so while browsing it; a
// collection's booklet is /collections/<id>, the letter /amo, and the picture frame opens /about. Any
// other path goes to the gallery's start. The page keeps it up to date, so a link restores the gallery
// as it was. /about and /polaroids are pages shown over the gallery (the gallery stays as it was).
// The server must answer every path with the page itself: Vite does in development, and the build
// copies index.html to 404.html for GitHub Pages.
export type GalleryMode = 'booklet' | 'letter';
export type GalleryLink = { album: string | null; mode: GalleryMode | null; about: boolean; polaroids: boolean };
export const aboutPath = '/about';
export const polaroidsPath = '/polaroids';
export const amoPath = '/amo';
export const collectionsPath = '/collections';

export function galleryLink(params: { album?: string }, path: string, albums: { id: string; kind?: AlbumKind }[]): GalleryLink {
  const amo = path === amoPath;
  const album = (amo ? albums.find((item) => item.kind === 'letter')?.id : params.album) ?? null;
  return { album, mode: amo ? 'letter' : album ? 'booklet' : null, about: path === aboutPath, polaroids: path === polaroidsPath };
}

export function albumPath(album: { id: string; kind?: AlbumKind }): string {
  if (album.kind === 'letter') return amoPath;
  if (album.kind === 'about-frame') return aboutPath;
  return `${collectionsPath}/${encodeURIComponent(album.id)}`;
}

// The site's base path ('' at the root of the domain), for links written by hand.
export const sitePath = (path: string) => `${siteBase.replace(/\/$/, '')}${path}`;

// Older links still reach the page: the hash routes (#/<id>, #/<id>/booklet, #/about), the former
// /collection/<id> paths and the page's own file (/index.html), and a path with a trailing slash
// (GitHub Pages redirects /amo to the folder /amo/ the build writes for it; the routes have none).
// Moves them to today's path at once, without adding a history entry. An unknown album is left to
// the router, which goes to the start.
export function moveLegacyLinks() {
  const { hash, pathname } = window.location;
  const rest = pathname.slice(siteBase.replace(/\/$/, '').length);
  const old = rest.match(/^\/collection\/([^/]+)(\/booklet|\/letter)?\/?$/);
  const view = (id: string, mode?: string) => mode === 'letter' ? amoPath : mode ? `${collectionsPath}/${id}` : collectionsPath;
  let path: string | null = null;
  if (hash.startsWith('#/')) {
    const [first, mode] = hash.slice(2).split('/');
    path = first === 'about' ? aboutPath : first === 'polaroids' ? polaroidsPath : view(first, mode);
  } else if (old) path = view(old[1], old[2]?.slice(1));
  else if (pathname.endsWith('/index.html')) path = '/';
  else if (rest.length > 1 && rest.endsWith('/')) path = rest.replace(/\/+$/, '') || '/';
  if (path) window.history.replaceState(window.history.state, '', sitePath(path));
}

const rank = (album: { kind?: AlbumKind }) => ({ booklet: 0, letter: 1, 'about-frame': 2 })[album.kind ?? 'booklet'];

export async function loadCollection(): Promise<Collection> {
  const url = albumsUrl('collection.json');
  const [response, avif] = await Promise.all([fetch(url), avifSupported]);
  // Servers with a single-page fallback answer a missing file with the page itself, so a body that
  // isn't JSON also means there is no collection.
  const config: CollectionConfig | null = response.ok ? await response.json().catch(() => null) : null;
  if (!config?.albums?.length) throw new Error(`No hay ninguna colección en ${url.pathname}`);
  return {
    ...config,
    theme: { ...defaultTheme, ...config.theme },
    // The letter is always next to last and the frame last, wherever the file has them.
    albums: [...config.albums].sort((a, b) => rank(a) - rank(b)).map((album) => {
      // Paths are relative to the album's folder; .webp twins stand in where AVIF isn't decoded.
      const folder = albumsUrl(`${album.id}/`);
      const resolve = (path?: string) => (path ? new URL(avif ? path : path.replace(/\.avif$/i, '.webp'), folder).href : undefined);
      return {
        ...album,
        artist: album.artist || config.name,
        cover: resolve(album.cover),
        coverSmall: resolve(album.coverSmall),
        bookletBack: resolve(album.bookletBack),
        spine: resolve(album.spine),
        bookletScans: album.bookletScans?.map((path) => resolve(path)!),
        poem: resolve(album.poem),
        letterImages: album.letterImages?.map((path) => resolve(path)!),
        avatar: resolve(album.avatar),
        model: resolve(album.model),
        artists: album.artists?.map((artist) => ({
          ...artist,
          photos: artist.photos.map((photo) => ({ ...photo, left: resolve(photo.left)!, right: resolve(photo.right)!, single: resolve(photo.single) })),
        })),
      };
    }),
  };
}
