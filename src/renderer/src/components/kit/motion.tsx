"use client";

import { useCallback, useRef, useState, ViewTransition, type ReactNode } from "react";
import { cx } from "@/lib/cx";

/**
 * How things move in Brokerage. Nothing ever starts hidden: what arrives is on screen in full from its first frame and
 * only settles into place, so a page that never animates (a slow machine, a background tab, Reduce Motion) still shows
 * everything. Screens swap with the browser's View Transitions, which React starts for moves between pages and leaves
 * out of everything else (a streaming reply never waits on one).
 */

/** The house curve: quick off the mark, then settling. */
export const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** The person asked their system for less motion: things then simply appear where they go. */
export function stillMotion(): boolean {
  return typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface Rise {
  /** Where it comes from, in pixels from where it lands. */
  x?: number;
  y?: number;
  scale?: number;
  /** The point it grows from, as CSS transform-origin. */
  origin?: string;
  ms?: number;
}

/** Something new settling into place: a short way, from a touch smaller, never from out of sight. */
export function rise(el: Element | null | undefined, o: Rise = {}): void {
  if (!el || typeof (el as HTMLElement).animate !== "function" || stillMotion()) return;
  const origin = o.origin ?? "50% 100%";
  (el as HTMLElement).animate(
    [
      { transform: `translate(${o.x ?? 0}px, ${o.y ?? 10}px) scale(${o.scale ?? 1})`, transformOrigin: origin },
      { transform: "none", transformOrigin: origin },
    ],
    { duration: o.ms ?? 260, easing: EASE },
  );
}

/**
 * A ref that settles its element into place the first time it shows, when `on` was true as it was first rendered
 * (a row that came in while you watched, not one that was already there when the chat opened).
 */
export function useRise<T extends HTMLElement>(on: boolean, o?: Rise): (el: T | null) => void {
  const armed = useRef(on);
  const opts = useRef(o);
  return useCallback((el: T | null) => {
    if (!el || !armed.current) return;
    armed.current = false;
    rise(el, opts.current);
  }, []);
}

/**
 * Something that opens under its line (a turn's steps, what goes into a call): it grows open and folds shut instead of
 * snapping. What's inside is only made once it's first opened, then kept so it can fold away.
 */
export function Fold({ open, className, children }: { open: boolean; className?: string; children: ReactNode }) {
  const [made, setMade] = useState(open);
  if (open && !made) setMade(true);
  return (
    <div className={cx("fold", open && "is-open", className)} inert={!open || undefined}>
      <div className="fold-in">{made ? children : null}</div>
    </div>
  );
}

/** A screen of the app: moving to another, this one fades where it was and the next one rises into place. */
export function ScreenSwap({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="screen-in" exit="screen-out" default="none">
      {children}
    </ViewTransition>
  );
}

/**
 * A part that holds still while the screen around it changes (the agents down the side, a chat's head and its box):
 * only what changed in it crossfades.
 */
export function Steady({ name, children }: { name: string; children: ReactNode }) {
  return (
    <ViewTransition name={name} share="steady" default="none">
      {children}
    </ViewTransition>
  );
}
