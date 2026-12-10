/**
 * Moving between the app's screens with the window's own history (Back and Forward work, a reload stays put). A move
 * the app makes is a React transition, so the screen you leave fades and the next one rises in, as on the web; Back and
 * Forward land at once, where the window keeps their place.
 */
import { startTransition, useEffect, useState } from "react";

const listeners = new Set<(path: string) => void>();

/** Where the window is: the packaged app's file name counts as the start. */
const current = () => {
  const p = window.location.pathname;
  return p === "/index.html" || p === "" ? "/" : p;
};

/** The next screen starts at its top, as a page does on the web, unless the move said not to. */
let toTop = false;

/** Every screen that reads the path moves together. */
const emit = (swap: boolean) => {
  const p = current();
  const go = () => { for (const l of listeners) l(p); };
  if (swap) startTransition(go);
  else go();
};
window.addEventListener("popstate", () => {
  toTop = false;
  emit(false);
});

export const nav = {
  path: current,
  push(href: string, o: { scroll?: boolean } = {}): void {
    if (href === current() + window.location.search) return;
    window.history.pushState(null, "", href);
    toTop = o.scroll !== false;
    emit(true);
  },
  replace(href: string): void {
    window.history.replaceState(null, "", href);
    emit(true);
  },
  back(): void {
    window.history.back();
  },
};

/**
 * A move has landed (the app calls this as the new screen goes in): to the top, when the move asked for it and the
 * screen doesn't keep its own place (a chat opens at its latest words).
 */
export function landed(ownPlace: boolean): void {
  if (toTop && !ownPlace) window.scrollTo(0, 0);
  toTop = false;
}

export function usePath(): string {
  const [path, setPath] = useState(current);
  useEffect(() => {
    listeners.add(setPath);
    setPath(current());
    return () => {
      listeners.delete(setPath);
    };
  }, []);
  return path;
}
