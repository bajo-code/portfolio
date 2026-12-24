// The Polaroids page's photos, from public/polaroids (vite.config.ts, polaroids): ordered by year,
// then name. avif and webp are srcsets at the sizes made for the page; src and large, the small and
// large WebP.
declare module 'virtual:polaroids' {
  export interface Polaroid { id: string; year: number; name: string; avif: string; webp: string; src: string; large: string }
  const polaroids: Polaroid[];
  export default polaroids;
}
