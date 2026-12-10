/**
 * What a screen last showed, kept in memory while the window is open: going back to a screen shows it at once, as it
 * was, while it's read again. Every key starts with the account it belongs to (seenKey), so another account signing in
 * in the same window never sees it. Money numbers shown from here are replaced by the next read (seconds at most), and
 * nothing that places an order or moves money reads from here.
 */

/** The most screens' worth kept: the ones seen longest ago go first. */
const MOST = 80;
const shelf = new Map<string, unknown>();

/** A key for what one account's screen showed: the account first, then what it is ("pm:event", slug...). */
export function seenKey(account: string | null | undefined, ...parts: (string | number)[]): string | null {
  return account ? [account, ...parts].join("|") : null;
}

/** What was last shown under this key, if anything. */
export function seen<T>(key: string | null): T | undefined {
  return key ? (shelf.get(key) as T | undefined) : undefined;
}

/** Keep what's shown now under this key. */
export function keep<T>(key: string | null, value: T): void {
  if (!key) return;
  shelf.delete(key);
  shelf.set(key, value);
  if (shelf.size > MOST) shelf.delete(shelf.keys().next().value as string);
}
