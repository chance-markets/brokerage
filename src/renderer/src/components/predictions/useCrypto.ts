"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useBunker } from "@/components/providers/BunkerProvider";
import { COINS, INTERVAL_SECS, followAll, windowSlug, windowStart, type Coin, type Interval } from "@/lib/pm/crypto";
import { loadEvent } from "@/lib/pm/data";
import type { PmMarket } from "@/lib/pm/types";
import { chanceNow } from "./format";
import { useLiveQuotes } from "./useLive";

/** The current second, ticking: for countdowns and for noticing a window has rolled over. */
export function useNow(ms = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export interface CoinRow {
  coin: Coin;
  slug: string;
  market: PmMarket | null;
  /** The chance it ends up, from the live book. */
  up: number | null;
  /** The live Chainlink price. */
  price: number | null;
}

/**
 * Every coin's current window for an interval: its market, its live chance of ending up, and the coin's live price.
 * Follows the windows as they roll over.
 */
export function useCryptoBoard(interval: Interval): { rows: CoinRow[]; start: number; ends: number } {
  const { token } = useBunker();
  const now = useNow();
  const start = windowStart(interval, now / 1000);
  const [markets, setMarkets] = useState<Partial<Record<Coin, PmMarket | null>>>({});
  const [prices, setPrices] = useState<Partial<Record<Coin, number>>>({});

  useEffect(() => {
    const ctl = new AbortController();
    setMarkets({});
    for (const coin of COINS) {
      loadEvent(windowSlug(coin, interval, start), ctl.signal)
        .then((e) => setMarkets((m) => ({ ...m, [coin]: e?.markets[0] ?? null })))
        .catch(() => setMarkets((m) => ({ ...m, [coin]: null })));
    }
    return () => ctl.abort();
  }, [interval, start]);

  const ups = useMemo(() => COINS.flatMap((c) => (markets[c] ? [markets[c]!.tokenIds[0]] : [])), [markets]);
  const quotes = useLiveQuotes(ups);

  // Prices from the feed, applied at most a few times a second.
  const pending = useRef<Partial<Record<Coin, number>>>({});
  useEffect(() => {
    const stop = followAll(token, (coin, t) => { pending.current[coin] = t.value; });
    const flush = setInterval(() => {
      if (!Object.keys(pending.current).length) return;
      const next = pending.current;
      pending.current = {};
      setPrices((p) => ({ ...p, ...next }));
    }, 500);
    return () => { stop(); clearInterval(flush); };
  }, [token]);

  const rows = COINS.map((coin) => {
    const m = markets[coin] ?? null;
    const q = m ? quotes.get(m.tokenIds[0]) : undefined;
    return { coin, slug: windowSlug(coin, interval, start), market: m, up: m ? chanceNow(m, q) : null, price: prices[coin] ?? null };
  });
  return { rows, start, ends: start + INTERVAL_SECS[interval] };
}

/** Decimals a coin's price reads with: cents for the big ones, more for the small. */
export const priceDigits = (p: number | null) => (p == null ? 2 : p >= 1000 ? 2 : p >= 1 ? 4 : 5);
