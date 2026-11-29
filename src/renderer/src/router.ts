/** Moving between the app's screens with the window's own history (Back and Forward work, a reload stays put). */
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
window.addEventListener("popstate", emit);

/** Where the window is: the packaged app's file name counts as the start. */
const current = () => {
  const p = window.location.pathname;
  return p === "/index.html" || p === "" ? "/" : p;
};

export const nav = {
  path: current,
  push(href: string): void {
    if (href === current() + window.location.search) return;
    window.history.pushState(null, "", href);
    emit();
    window.scrollTo(0, 0);
  },
  replace(href: string): void {
    window.history.replaceState(null, "", href);
    emit();
  },
  back(): void {
    window.history.back();
  },
};

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function usePath(): string {
  return useSyncExternalStore(subscribe, current);
}
