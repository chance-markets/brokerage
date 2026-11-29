/**
 * The routes the app's window may call through this process: Brokerage's own, as written. Pure, so it's tested alone.
 */

/**
 * Whether the window may call this route: one of Brokerage's, written plainly (no "." or ".." however it's spelled,
 * no doubled or encoded slashes), and never the desktop's own (the link, a tool call and its yes, the runner), which
 * only this process calls.
 */
export function windowMay(path: unknown): path is string {
  if (typeof path !== "string" || path.length > 4_000) return false;
  const raw = path.split(/[?#]/)[0];
  if (!raw.startsWith("/api/") || /\/\/|\\|%2f|%5c/i.test(raw)) return false;
  if (raw.split("/").some((s) => /^(\.|%2e){1,2}$/i.test(s))) return false;
  return !/^\/api\/desktop(\/|$)/i.test(raw);
}
