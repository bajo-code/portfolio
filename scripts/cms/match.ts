// The CMS's artist matching, shared by the panel (suggestions as you type) and the API (which refuses
// to create an artist that is a near match of an existing one unless asked to). Pure: no DOM, no fs.

export type ArtistRef = { id: string; name: string };

// Accents, case, punctuation and spacing ignored: «José  Insaciable» = «jose insaciable» = «jose_insaciable».
export const normalize = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// A folder id as the existing ones (mfc_chicken, jose_insaciable): ASCII, lower case, words joined by _.
export const slug = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

export function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// The artist the typed name already is (same name or id once normalised), or else the near ones: a
// small edit distance (1 under 8 letters, 2 from there; none under 4) or one name inside the other.
export function matchArtist(typed: string, artists: ArtistRef[]): { exact: ArtistRef | null; near: ArtistRef[] } {
  const n = normalize(typed);
  if (!n) return { exact: null, near: [] };
  const keys = (artist: ArtistRef) => [normalize(artist.name), normalize(artist.id)];
  const exact = artists.find((artist) => keys(artist).includes(n) || artist.id === slug(typed)) ?? null;
  if (exact) return { exact, near: [] };
  const limit = n.length < 4 ? 0 : n.length < 8 ? 1 : 2;
  const scored = artists.map((artist) => {
    const score = Math.min(...keys(artist).map((key) => (n.length >= 4 && (key.includes(n) || (key.length >= 4 && n.includes(key))) ? 0.5 : distance(n, key))));
    return { artist, score };
  });
  return { exact: null, near: scored.filter((item) => item.score === 0.5 || item.score <= limit).sort((a, b) => a.score - b.score).slice(0, 5).map((item) => item.artist) };
}
