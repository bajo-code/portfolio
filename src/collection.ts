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

// What scripts/download-covers.sh needs; not used by the page.
export interface MusicBrainzSource {
  releaseGroup: string;
  release?: string;
  coverRelease?: string;
  backImage?: string;
  backHalf?: 'left' | 'right';
  bookletBack?: string;
}

// A track on the CD (scripts/fetch-tracks.mjs): its length in seconds and its Apple Music track
// ID, when Apple has it, for the 30-second preview.
export interface Track {
  title: string;
  length?: number;
  apple?: number;
}

export interface AlbumConfig {
  id: string;
  // A mixed collection can name the artist on each album.
  artist?: string;
  title: string;
  year: string;
  kind: string;
  cover: string;
  // Scan of the printed CD.
  disc?: string;
  // Small copies of the disc scan and the cover (scripts/optimize-images.mjs), loaded first on
  // phones so the row shows sooner on a slow connection; the full size follows once it is up.
  discSmall?: string;
  coverSmall?: string;
  // Back insert, ideally with its spines.
  back?: string;
  // The booklet's back page, seen inside the open lid.
  bookletBack?: string;
  // Some archived booklet backs are the left or right panel of an outer spread.
  bookletBackCrop?: 'left' | 'right';
  // Archived interior booklet scans; spreads are split into pages when the booklet opens.
  bookletScans?: string[];
  // Keep each complete scanned panel when artwork crosses a spread's centre.
  bookletFit?: 'cover' | 'contain';
  // Printed sides, including covers, known without downloading/decoding the interior scans.
  bookletPageCount?: number;
  tracks?: Track[];
  // The album on Apple Music (an iTunes collection ID), for previews and the store link.
  appleMusic?: number;
  // Storefront used for both album and track IDs; older entries use the US catalogue.
  appleMusicCountry?: string;
  // The album on Spotify (its album ID), for the link in the player.
  spotify?: string;
  // Where to buy the CD, when the artist's own shop sells it; otherwise the page searches Amazon.
  buy?: string;
  color?: string;
  accent?: string;
  motif?: Motif;
  // bajoelencuadre: a collection still to come. Its booklet sits in the row with a "Próximamente"
  // cover and does not open.
  soon?: boolean;
  // bajoelencuadre: the artists of a concert collection, in date order, with the name the list
  // shows and their photos' pages in date order (made from the photos in public/albums/<id>/<folder>/);
  // the site lays the booklet out from them (artistPages in main.tsx). Without one picked, it holds
  // them all.
  artists?: Artist[];
  musicbrainz?: MusicBrainzSource;
}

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

const defaultTheme: Theme = { background: '#ebe3d4', backgroundCenter: '#f6f0e5', backgroundEdge: '#e1d7c5', ink: '#252521' };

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

// bajoelencuadre: the album in front and its view, as a path: /collection/<id>, plus /booklet while
// its booklet is out (/open and /listen, from the CD version, open the booklet too). The page keeps
// it up to date, so a link restores the gallery as it was. /about and /polaroids are pages shown
// over the gallery (the gallery stays as it was). The server must answer every path with the page
// itself: Vite does in development, and the build copies index.html to 404.html for GitHub Pages.
export const galleryModes = ['open', 'listen', 'booklet'] as const;
export type GalleryMode = (typeof galleryModes)[number];
export type GalleryLink = { album: string | null; mode: GalleryMode | null; about: boolean; polaroids: boolean };
export const aboutPath = '/about';
export const polaroidsPath = '/polaroids';
export const collectionPrefix = '/collection';

export function galleryLink(params: { album?: string; mode?: string }, path: string): GalleryLink {
  return { album: params.album ?? null, mode: (params.mode as GalleryMode | undefined) ?? null, about: path === aboutPath, polaroids: path === polaroidsPath };
}

export function galleryPath(album: string, mode: GalleryMode | null = null): string {
  return `${collectionPrefix}/${encodeURIComponent(album)}${mode ? `/${mode}` : ''}`;
}

// The site's base path ('' at the root of the domain), for links written by hand.
export const sitePath = (path: string) => `${siteBase.replace(/\/$/, '')}${path}`;

// Older links still reach the page: the hash routes (#/<id>, #/<id>/booklet, #/about) and before
// them the query (?album=<id>&open), and the page's own file (/index.html). Moves them to the path at
// once, without adding a history entry.
// An unknown album is left to the router, which goes to the gallery's start.
export function moveLegacyLinks() {
  const { search, hash } = window.location;
  let path: string | null = null;
  if (hash.startsWith('#/')) {
    const [first, mode] = hash.slice(2).split('/');
    if (first === 'about') path = aboutPath;
    else if (first === 'polaroids') path = polaroidsPath;
    else path = first ? galleryPath(decodeURIComponent(first), (mode as GalleryMode | undefined) ?? null) : '/';
  } else if (new URLSearchParams(search).has('album')) {
    const params = new URLSearchParams(search);
    const album = params.get('album');
    const mode = params.has('listen') ? 'listen' : params.has('open') ? 'open' : null;
    path = album ? galleryPath(album, mode) : '/';
  } else if (window.location.pathname.endsWith('/index.html')) path = '/';
  if (path) window.history.replaceState(window.history.state, '', sitePath(path));
}

export async function loadCollection(): Promise<Collection> {
  const url = albumsUrl('collection.json');
  const [response, avif] = await Promise.all([fetch(url), avifSupported]);
  // Servers with a single-page fallback answer a missing file with the page itself, so a body that
  // isn't JSON also means there is no collection.
  const config: CollectionConfig | null = response.ok ? await response.json().catch(() => null) : null;
  if (!config?.albums?.length) throw new Error(`No collection with albums at ${url.pathname}`);
  return {
    ...config,
    theme: { ...defaultTheme, ...config.theme },
    albums: config.albums.map((album) => {
      // Paths are relative to the album's folder; .webp twins stand in where AVIF isn't decoded.
      const folder = albumsUrl(`${album.id}/`);
      const resolve = (path?: string) => (path ? new URL(avif ? path : path.replace(/\.avif$/i, '.webp'), folder).href : undefined);
      return {
        ...album,
        artist: album.artist || config.name,
        cover: resolve(album.cover),
        disc: resolve(album.disc),
        discSmall: resolve(album.discSmall),
        coverSmall: resolve(album.coverSmall),
        back: resolve(album.back),
        bookletBack: resolve(album.bookletBack),
        bookletScans: album.bookletScans?.map((path) => resolve(path)!),
        artists: album.artists?.map((artist) => ({
          ...artist,
          photos: artist.photos.map((photo) => ({ ...photo, left: resolve(photo.left)!, right: resolve(photo.right)!, single: resolve(photo.single) })),
        })),
      };
    }),
  };
}
