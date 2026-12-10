/**
 * When the browser has a moment: for work that can wait (fetching what's likely next), so it never holds up what's on
 * screen. Returns a way to call it off.
 */
export function whenIdle(fn: () => void, timeout = 3_000): () => void {
  if (typeof window === "undefined") return () => {};
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(fn, { timeout });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(fn, 1_200);
  return () => clearTimeout(id);
}

/** Whether to fetch ahead at all: not when the person asked to save data, or on a slow connection. */
export function fetchAheadOk(): boolean {
  if (typeof navigator === "undefined") return false;
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !c?.saveData && !/(^|-)2g$/.test(c?.effectiveType ?? "");
}
