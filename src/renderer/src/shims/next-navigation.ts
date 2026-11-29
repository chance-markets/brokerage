/** Next's navigation hooks, for Brokerage's screens. */
import { nav, usePath } from "@/router";

export function useRouter() {
  return { push: nav.push, replace: nav.replace, back: nav.back, refresh: () => {}, prefetch: () => {} };
}

export function usePathname(): string {
  return usePath();
}

export function useSearchParams(): URLSearchParams {
  usePath();
  return new URLSearchParams(window.location.search);
}

/** A screen saying what it shows isn't there (an event that's gone): the money places show it in place of the screen. */
export class NotFoundError extends Error {
  constructor() {
    super("This isn't here any more.");
    this.name = "NotFoundError";
  }
}

export function notFound(): never {
  throw new NotFoundError();
}

/** The routes whose screens read their place from the path, as Next's folders name it. */
const ROUTES: [RegExp, string[]][] = [[/^\/predictions\/([^/]+)\/?$/, ["slug"]]];

/** The path's own parts: /predictions/fed-decision → { slug: "fed-decision" }. */
export function useParams<T extends Record<string, string> = Record<string, string>>(): T {
  const path = usePath();
  for (const [re, names] of ROUTES) {
    const m = path.match(re);
    if (m) return Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) as T;
  }
  return {} as T;
}
