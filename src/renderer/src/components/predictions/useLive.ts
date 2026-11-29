"use client";

import { useEffect, useMemo, useState } from "react";
import { usePredictions } from "@/components/providers/PredictionsProvider";
import { marketSocket, shownPrice, type Quote } from "@/lib/pm/socket";
import type { PmPosition } from "@/lib/pm/types";

/** These outcomes' quotes from the market socket, as they move (redrawn at most every `ms`, four times a second by default). */
export function useLiveQuotes(tokenIds: string[], ms = 250): Map<string, Quote> {
  const key = [...tokenIds].sort().join(",");
  const [quotes, setQuotes] = useState<Map<string, Quote>>(() => new Map());
  useEffect(() => {
    if (!key) { setQuotes(new Map()); return; }
    const ids = new Set(key.split(","));
    const socket = marketSocket();
    const now = new Map<string, Quote>();
    for (const id of ids) { const q = socket.quote(id); if (q) now.set(id, q); }
    setQuotes(new Map(now));
    let due: ReturnType<typeof setTimeout> | undefined;
    const off = socket.follow([...ids], (id, q) => {
      if (!ids.has(id)) return;
      // Most of the socket's traffic is deeper in the book: only a new best bid, ask or trade redraws.
      const was = now.get(id);
      if (was && was.bid === q.bid && was.ask === q.ask && was.last === q.last) return;
      now.set(id, q);
      due ??= setTimeout(() => { due = undefined; setQuotes(new Map(now)); }, ms);
    });
    return () => { off(); clearTimeout(due); };
  }, [key, ms]);
  return quotes;
}

/** A holding priced as the market stands now: what it's worth and what it has made at the price Polymarket shows. */
function priced(p: PmPosition, q: Quote | undefined): PmPosition {
  const now = p.redeemable ? null : shownPrice(q);
  if (now == null) return p;
  const value = p.size * now, pnl = value - p.cost;
  return { ...p, price: now, value, pnl, pnlPct: p.cost > 0 ? (pnl / p.cost) * 100 : p.pnlPct };
}

/**
 * The account's holdings with live prices: Polymarket's data service says what's held, the market socket what it's
 * worth this moment. Resolved ones keep what they paid.
 */
export function useLivePositions(): PmPosition[] | null {
  const rows = usePredictions().positions;
  const open = useMemo(() => (rows ?? []).filter((p) => !p.redeemable && p.size > 0).map((p) => p.tokenId), [rows]);
  const quotes = useLiveQuotes(open);
  return useMemo(() => rows?.map((p) => priced(p, quotes.get(p.tokenId))) ?? null, [rows, quotes]);
}
