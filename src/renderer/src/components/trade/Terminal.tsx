"use client";

import { useEffect, useRef, useState } from "react";
import { useGuest } from "@/components/shell/guest";
import { cx } from "@/lib/cx";
import { AccountCard } from "./AccountCard";
import { ChartPane } from "./ChartPane";
import { MarketList } from "./MarketList";
import { OrderTicket } from "./OrderTicket";
import { PositionsPanel } from "./PositionsPanel";

/**
 * The terminal, as white tiles on the page grey: markets, the chart over your trades, and the account that funds it
 * over the order ticket. Narrower windows fold the market column into the switcher on the market's name; phones
 * stack chart, account, ticket and trades.
 */
export function Terminal() {
  // A visitor has no trades or account here: the chart takes the column, and the ticket asks them to sign in.
  const guest = useGuest();
  const [switcher, setSwitcher] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  // A price picked on the order book: the ticket turns it into a limit order there.
  const [limitAt, setLimitAt] = useState<{ price: number; n: number } | null>(null);

  // "/" or ⌘K finds a market: the column's search where it shows, the switcher where the column is folded away.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cmdK = (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k";
      const slash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey;
      if ((!cmdK && !slash) || document.querySelector(".scrim")) return;
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      if (slash && typing) return;
      e.preventDefault();
      const input = search.current;
      if (input && input.offsetParent !== null) { input.focus(); input.select(); } else setSwitcher(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className={cx("term", guest && "is-guest")}>
      <section className="tile term-markets" aria-label="Markets"><MarketList variant="pane" searchRef={search} /></section>
      <section className="tile term-chart" aria-label="Chart">
        <ChartPane switcherOpen={switcher} onSwitcher={setSwitcher} onPrice={(price) => setLimitAt((x) => ({ price, n: (x?.n ?? 0) + 1 }))} />
      </section>
      {guest ? null : <section className="tile term-trades" aria-label="Your trades"><PositionsPanel /></section>}
      <div className="term-side">
        {guest ? null : <AccountCard />}
        <OrderTicket limitAt={limitAt} />
      </div>
    </div>
  );
}
