"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconDown } from "@/components/kit/house-icons";
import type { PerpMarket } from "@/lib/hl/types";
import { CoinMark } from "./CoinMark";
import { MarketList } from "./MarketList";
import { coinName } from "./format";

/**
 * Where the market column is folded away, the market's name is a button that opens the list as a menu. The menu
 * lives in a portal with fixed coordinates, because the tiles clip their overflow.
 */
export function MarketSwitcher({ market, open, onOpenChange }: { market: PerpMarket | null; open: boolean; onOpenChange: (v: boolean) => void }) {
  const coin = market?.coin ?? null;
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxH: number } | null>(null);

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const top = r.bottom + 8;
    const width = Math.min(360, window.innerWidth - 32);
    setPos({ top, left: Math.max(16, Math.min(r.left, window.innerWidth - 16 - width)), maxH: Math.max(220, Math.min(480, window.innerHeight - top - 16)) });
  };

  useLayoutEffect(() => {
    if (!open) return;
    place();
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !pos) return;
    // A phone keyboard would cover the list, so only focus the search where there's a real pointer.
    if (window.matchMedia("(pointer: fine)").matches) search.current?.focus();
  }, [open, pos != null]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !btn.current?.contains(t)) onOpenChange(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) close(); };
    // Follow the button when the page scrolls; scrolling the list itself changes nothing.
    const scroll = (e: Event) => { if (!menu.current?.contains(e.target as Node)) place(); };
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
  });

  const close = () => {
    const inside = menu.current?.contains(document.activeElement);
    onOpenChange(false);
    if (inside) btn.current?.focus();
  };

  const name = coin ? coinName(coin) : null;
  return (
    <>
      <button ref={btn} type="button" className="ms-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        {coin ? <CoinMark coin={coin} name={market?.name} size={30} /> : null}
        <span className="mh-title">
          <span className="mh-coin">{market?.name ?? "Markets"}</span>
          {name ? <small>{name}</small> : null}
        </span>
        <IconDown className="ms-chev" />
      </button>
      {open && pos ? createPortal(
        <div
          ref={menu}
          className="menu ms-menu"
          style={{ top: pos.top, left: pos.left, maxHeight: pos.maxH }}
          role="dialog"
          aria-label="Markets"
          // Tab leaves the menu the way it came: close it and carry on from the button.
          onKeyDown={(e) => {
            if (e.key !== "Tab") return;
            onOpenChange(false);
            btn.current?.focus();
            if (e.shiftKey) e.preventDefault();
          }}
        >
          <MarketList variant="menu" searchRef={search} onPicked={close} onEscape={close} />
        </div>,
        document.body,
      ) : null}
    </>
  );
}
