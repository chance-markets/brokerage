"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** Two bars, the second shorter, that cross into a close mark when the menu is open. */
function MenuGlyph({ open }: { open: boolean }) {
  return (
    <svg className="side-menu-glyph" data-open={open || undefined} width={22} height={22} viewBox="0 0 24 24" aria-hidden>
      <line x1="4.5" y1="8.5" x2="19.5" y2="8.5" />
      <line x1="4.5" y1="15.5" x2="19.5" y2="15.5" />
    </svg>
  );
}

/**
 * Where the sidebar becomes a bar along the top (a phone, the desktop app's smallest window), the places at its foot
 * (Stars, History, Settings, the account) sit behind this, top right. Each app gives its own rows. It closes on a pick,
 * a press outside it, or Escape (which hands focus back to the button).
 */
export function SideMenu({ children }: { children: (close: () => void) => ReactNode }) {
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div className="side-menu" ref={wrap}>
      <button ref={btn} type="button" className="side-menu-btn" aria-expanded={open} aria-controls={id} aria-label="Menu" onClick={() => setOpen((o) => !o)}>
        <MenuGlyph open={open} />
      </button>
      {open ? <div className="menu side-menu-panel" id={id}>{children(() => setOpen(false))}</div> : null}
    </div>
  );
}
