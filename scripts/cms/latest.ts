// R4-004: of overlapping requests only the newest counts. Starting one aborts the one before (its fetch
// gets the AbortSignal), and a result that comes back after a newer request started is dropped, so an
// older preview never replaces a newer one. Pure, so scripts/check-cms.mjs checks it without a browser.
export type Latest = { run: <T>(request: (signal: AbortSignal) => Promise<T>) => Promise<{ value: T } | null>; cancel: () => void };
export function latest(): Latest {
  let current: AbortController | null = null;
  const cancel = () => { current?.abort(); current = null; };
  return {
    cancel,
    async run(request) {
      cancel();
      const mine = new AbortController();
      current = mine;
      try {
        const value = await request(mine.signal);
        return current === mine ? { value } : null;
      } catch (error) {
        if (current !== mine) return null;
        throw error;
      }
    },
  };
}
