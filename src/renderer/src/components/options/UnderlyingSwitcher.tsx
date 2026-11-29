"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { IconDown } from "@/components/kit/house-icons";
import { CoinMark } from "@/components/trade/CoinMark";
import { coinName, fmtPct, toneOfPct } from "@/components/trade/format";
import { cx } from "@/lib/cx";
import { fmtPrice } from "@/lib/dv/market";
import { useOptions } from "./OptionsProvider";

/**
 * Which underlying's options are on screen: its name is a button that opens every underlying Derive lists, deepest
 * first, as a menu (Perps' market switcher, without the search a dozen names don't need). The menu lives in a portal
 * with fixed coordinates, because the tiles clip their overflow.
 */
export function UnderlyingSwitcher() {
  const o = useOptions();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxH: number } | null>(null);
  const rows = o.underlyings;
  const chosen = rows.findIndex((u) => u.currency === o.currency);
  const [active, setActive] = useState(0);

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const top = r.bottom + 8;
    const width = Math.min(320, window.innerWidth - 32);
    setPos({ top, left: Math.max(16, Math.min(r.left, window.innerWidth - 16 - width)), maxH: Math.max(220, Math.min(520, window.innerHeight - top - 16)) });
  };

  useLayoutEffect(() => {
    if (!open) return;
    place();
    setActive(Math.max(0, chosen));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Open: the list takes the keyboard, on the underlying shown.
  useLayoutEffect(() => {
    if (open && pos) list.current?.focus();
  }, [open, pos != null]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const scroll = (e: Event) => { if (!menu.current?.contains(e.target as Node)) place(); };
    window.addEventListener("pointerdown", away);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", scroll, true);
    };
  });

  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  const pick = (i: number) => {
    const u = rows[i];
    if (!u) return;
    o.setCurrency(u.currency);
    close();
  };
  // Keep the active row in view by scrolling the list only.
  const reveal = (i: number) => {
    const l = list.current, row = l?.children[i] as HTMLElement | undefined;
    if (!l || !row) return;
    if (row.offsetTop < l.scrollTop) l.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > l.scrollTop + l.clientHeight) l.scrollTop = row.offsetTop + row.offsetHeight - l.clientHeight;
  };
  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
      setActive(next);
      reveal(next);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      // Tab leaves the menu the way it came: close it and carry on from the button.
      setOpen(false);
      btn.current?.focus();
      if (e.shiftKey) e.preventDefault();
    }
  };

  const name = coinName(o.currency);
  const listId = "options-underlyings";
  return (
    <>
      <button ref={btn} type="button" className="ms-btn" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen(!open)}>
        <CoinMark coin={o.currency} size={30} />
        <span className="mh-title">
          <span className="mh-coin">{o.currency}</span>
          {name ? <small>{name}</small> : null}
        </span>
        <IconDown className="ms-chev" />
      </button>
      {open && pos ? createPortal(
        <div ref={menu} className="menu ms-menu" style={{ top: pos.top, left: pos.left, maxHeight: pos.maxH }}>
          <div className="ml ml-menu">
            <ul
              ref={list}
              id={listId}
              role="listbox"
              aria-label="Underlying"
              aria-activedescendant={rows[active] ? `${listId}-${rows[active].currency}` : undefined}
              className="ml-rows"
              tabIndex={-1}
              onKeyDown={onKey}
            >
              {rows.map((u, i) => {
                const day = u.open && u.price ? ((u.price - u.open) / u.open) * 100 : null;
                const tone = toneOfPct(day);
                return (
                  <li
                    key={u.currency}
                    id={`${listId}-${u.currency}`}
                    role="option"
                    aria-selected={u.currency === o.currency}
                    className={cx("ml-row", i === active && "is-active")}
                    onClick={() => pick(i)}
                    onMouseMove={() => { if (active !== i) setActive(i); }}
                  >
                    <CoinMark coin={u.currency} size={24} />
                    <span className="ml-name">
                      {u.currency}
                      <small>{coinName(u.currency) ?? ""}</small>
                    </span>
                    <span className="ml-px">
                      {fmtPrice(u.price)}
                      <small className={cx(tone && "is-" + tone)}>{fmtPct(day)}</small>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
