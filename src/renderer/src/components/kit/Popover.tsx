"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cx } from "@/lib/cx";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A small panel by the control that opened it, in a portal with fixed coordinates (tiles clip their overflow), as the
 * market switcher's menu is. It opens below, or above when there's more room there; it closes on a press outside it,
 * on Escape (focus goes back to the control), and when Tab leaves it the way it came.
 */
export function Popover({ anchor, open, onClose, width, align = "left", label, className, children }: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  /** `refocus`: hand focus back to the control (a key closed it), or leave it where the press went. */
  onClose: (refocus: boolean) => void;
  width: number;
  align?: "left" | "right";
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxH: number; w: number } | null>(null);

  const place = useCallback(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const w = Math.min(width, window.innerWidth - 32);
    const x = align === "right" ? r.right - w : r.left;
    const left = Math.max(16, Math.min(x, window.innerWidth - 16 - w));
    const below = window.innerHeight - r.bottom - 24, above = r.top - 24;
    if (below >= 300 || below >= above) setPos({ left, top: r.bottom + 8, maxH: Math.max(180, below), w });
    else setPos({ left, bottom: window.innerHeight - r.top + 8, maxH: Math.max(180, above), w });
  }, [anchor, width, align]);

  useLayoutEffect(() => {
    if (open) place();
    else setPos(null);
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) onClose(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose(true);
      }
    };
    // Follow the control when the page scrolls; scrolling inside the panel changes nothing.
    const scroll = (e: Event) => { if (!panel.current?.contains(e.target as Node)) place(); };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [open, place, onClose, anchor]);

  if (!open || !pos) return null;
  return createPortal(
    <div
      ref={panel}
      className={cx("menu", "sp-pop", className)}
      role="dialog"
      aria-label={label}
      style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.w, maxHeight: pos.maxH }}
      onKeyDown={(e) => {
        if (e.key !== "Tab" || !panel.current) return;
        // Tab moves through the panel; past its last control (or back before its first) it closes and carries on.
        const els = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0);
        const leaving = e.shiftKey ? document.activeElement === els[0] : document.activeElement === els[els.length - 1];
        if (!leaving) return;
        onClose(true);
        if (e.shiftKey) e.preventDefault();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
