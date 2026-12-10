"use client";

/**
 * Spot's reads, all through Brokerage's own API and only while they're on screen: what the account holds (the balance
 * and its tokens on every network), one token's details, the token list (the popular ones, a search, a pasted
 * address), a token's price over time, and a live price for the trade being typed. Coming back, what the account, a
 * token, the popular tokens and a chart showed last shows at once while it's read again; searches and the live price
 * are always read new.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, useBunker } from "@/components/providers/BunkerProvider";
import { unitsToDecimal } from "@/lib/format";
import { OC_SLIPPAGE, isOcSlippage, type OcAccountView, type OcChain, type OcHit, type OcListing, type OcQuote, type OcToken } from "@/lib/oc";
import { keep, seen, seenKey } from "@/lib/seen";
import type { PriceCandle, SpotRange } from "@/lib/spot";

const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
/** The server is mid-update: seconds, not a fault, so reads just wait for the next try. */
const restarting = (e: unknown) => e instanceof ApiError && e.kind === "restarting";
const said = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** A trade in Spot: through Jupiter (a token on Solana) or through LI.FI (any other). */
export const isSpotTrade = (kind: string) => kind === "ocswap" || kind === "solswap";

/** Money arriving in the balance, from either kind of wallet: what Spot trades with. */
export const isSpotDeposit = (kind: string) => kind === "deposit" || kind === "sldeposit" || kind === "nideposit";

/** Where an account's last read of what Spot holds is kept: Spot and Home both show it at once, then read it again. */
export const spotSeen = (account: string | null | undefined) => seenKey(account, "oc", "account");

/**
 * Goes up each time a move finishes (or stops) while this screen is open. The ones that finished before it opened
 * don't count, so opening Spot takes the quick read.
 */
function useFinished(): number {
  const { moves, movesReady } = useBunker();
  const [n, setN] = useState(0);
  const was = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!movesReady) return;
    const before = was.current;
    was.current = new Map(moves.map((m) => [m.id, m.status]));
    if (before && moves.some((m) => (m.status === "done" || m.status === "failed") && before.get(m.id) !== m.status)) setN((x) => x + 1);
  }, [moves, movesReady]);
  return n;
}

/**
 * What Spot holds: as last seen, at once, then read now, every 15 s while the tab is visible, and again the moment a
 * move finishes while it's open (any move of the balance changes what it can buy), that time past the few seconds the
 * server keeps its read. What was last seen shows only until this screen's own first read lands; if that one fails,
 * the error shows instead.
 */
export function useOcAccount(): { account: OcAccountView | null; error: string | null } {
  const { api, status, trading, wallet } = useBunker();
  const key = spotSeen(trading ?? wallet);
  const finished = useFinished();
  const [got, setGot] = useState<{ key: string | null; account: OcAccountView } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (status !== "ready") return;
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async (fresh: boolean) => {
      if (visible()) {
        try {
          const a = await api<OcAccountView>(`/api/oc${fresh ? "?fresh=1" : ""}`);
          if (!stop) { keep(key, a); setGot({ key, account: a }); setError(null); }
        } catch (e) {
          if (!stop && !restarting(e)) setError(said(e, "Couldn't read your account."));
        }
      }
      if (!stop) t = setTimeout(() => void read(false), 15_000);
    };
    void read(finished > 0);
    return () => { stop = true; clearTimeout(t); };
  }, [api, status, finished, key]);
  const account = got?.key === key ? got.account : error ? null : seen<OcAccountView>(key) ?? null;
  return { account, error };
}

/** Where a token's details were last seen (the same for every account). */
const tokenSeen = (key: string) => seenKey("market", "oc", "token", key);

/**
 * One token as the screen shows it: its details and how it trades, read again every 20 s. A token seen before shows as
 * it was until its first read here lands (or fails); one never seen is null while it's read.
 */
export function useOcListing(pick: { chain: OcChain; address: string } | null): { listing: OcListing | null; error: string | null } {
  const { api, status } = useBunker();
  const key = pick ? `${pick.chain}:${pick.address}` : "";
  const [got, setGot] = useState<{ key: string; listing: OcListing } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  useEffect(() => {
    if (!pick || status !== "ready") return;
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (visible()) {
        try {
          const r = await api<{ listing: OcListing }>(`/api/oc/token?chain=${pick.chain}&address=${encodeURIComponent(pick.address)}`);
          if (!stop) { keep(tokenSeen(key), r.listing); setGot({ key, listing: r.listing }); setError(null); }
        } catch (e) {
          if (!stop && !restarting(e)) setError({ key, message: said(e, "This token can't be read right now.") });
        }
      }
      if (!stop) t = setTimeout(() => void read(), 20_000);
    };
    void read();
    return () => { stop = true; clearTimeout(t); };
    // `key` stands for the pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, status, key]);
  const failed = error?.key === key ? error.message : null;
  const listing = got?.key === key ? got.listing : failed || !key ? null : seen<OcListing>(tokenSeen(key)) ?? null;
  return { listing, error: failed };
}

/** Spot's popular tokens, and each network's own list, shared by every list on the page and kept a minute. */
const popularRead: Record<string, { at: number; v: Promise<OcListing[]> }> = {};
/** Where each list was last seen: back on screen, it shows at once while it's read again. */
const popularSeen = (list: string) => seenKey("market", "oc", "popular", list);

/**
 * Spot's token list for what's typed: the popular ones for nothing, else a search (a name, a symbol, or a contract
 * address), debounced, only the latest answer counting. `chain` narrows the list and a typed name to one network; a
 * pasted address is found on whichever network it lives.
 */
export function useOcTokens(q: string, chain: OcChain | null = null): { popular: OcListing[] | null; hits: OcHit[] | null; loading: boolean; error: string | null } {
  const { api, status } = useBunker();
  const [popular, setPopular] = useState<{ key: string; list: OcListing[] } | null>(null);
  const [hits, setHits] = useState<{ key: string; hits: OcHit[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const query = q.trim();
  const list = chain ?? "all";
  const on = chain ? `chain=${chain}` : "";

  useEffect(() => {
    if (status !== "ready") return;
    let stop = false;
    let read = popularRead[list];
    if (!read || Date.now() - read.at > 60_000) {
      const v = api<{ popular: OcListing[] }>(`/api/oc/tokens${on ? `?${on}` : ""}`).then((r) => { keep(popularSeen(list), r.popular); return r.popular; });
      read = popularRead[list] = { at: Date.now(), v };
      v.catch(() => { if (popularRead[list]?.v === v) delete popularRead[list]; });
    }
    read.v.then((p) => { if (!stop) setPopular({ key: list, list: p }); }, (e) => { if (!stop) setError(said(e, "Tokens can't be listed right now.")); });
    return () => { stop = true; };
  }, [api, status, list, on]);

  useEffect(() => {
    const mine = ++seq.current;
    if (!query || status !== "ready") { setLoading(false); setError(null); return; }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await api<{ hits: OcHit[] }>(`/api/oc/tokens?${on ? `${on}&` : ""}q=${encodeURIComponent(query)}`);
        if (mine === seq.current) { setHits({ key: `${list}:${query}`, hits: r.hits }); setError(null); }
      } catch (e) {
        if (mine === seq.current) setError(said(e, "Tokens can't be looked up right now."));
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [api, status, query, list, on]);

  return { popular: popular?.key === list ? popular.list : seen<OcListing[]>(popularSeen(list)) ?? null, hits: hits?.key === `${list}:${query}` ? hits.hits : null, loading, error };
}

/** How often each range's newest candles are read again while its chart is on screen. */
const REREAD: Record<SpotRange, number> = { "1d": 60_000, "1w": 5 * 60_000, "1m": 10 * 60_000, "1y": 30 * 60_000 };
/** How many earlier stretches one chart reads at most (each a few hundred candles). */
const MOST_OLDER = 12;
/** How many of a chart's newest candles are kept for coming back to it: a range's own read (a year of days at most). */
const KEPT = 400;
/** Where a chart (a token, its market and a range) was last seen, the same for every account. */
const chartSeen = (key: string) => seenKey("market", "oc", "chart", key);

/** Candles by their open time, the later read winning. */
function merged(a: PriceCandle[], b: PriceCandle[]): PriceCandle[] {
  const by = new Map<number, PriceCandle>();
  for (const c of a) by.set(c.t, c);
  for (const c of b) by.set(c.t, c);
  return [...by.values()].sort((x, y) => x.t - y.t);
}

/**
 * A token's candles over a range, from its busiest market: the range now, its newest candles read again while it's
 * on screen (out of sight, they wait, and are read the moment it's seen again), and earlier stretches when `older()`
 * asks (the chart zoomed out past its first candle), one at a time, until there are no more. A chart seen before draws
 * as it was at once, and the first read joins on where the two meet; one never seen is null while it's read.
 */
export function useOcChart(token: { chain: OcChain; address: string } | null, pool: string | null, range: SpotRange): { candles: PriceCandle[] | null; failed: boolean; older: () => void; all: boolean } {
  const { api, status } = useBunker();
  const key = token && pool ? `${token.chain}:${token.address}:${pool}:${range}` : "";
  const url = token && pool ? `/api/oc/chart?chain=${token.chain}&address=${encodeURIComponent(token.address)}&pool=${encodeURIComponent(pool)}&range=${range}` : "";
  const [got, setGot] = useState<{ key: string; candles: PriceCandle[]; all: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const now = useRef(got);
  now.current = got;
  const reading = useRef(false);
  const pages = useRef(0);

  // What's on screen is kept, its newest candles only, for coming back to this chart.
  useEffect(() => { if (got) keep(chartSeen(got.key), got.candles.slice(-KEPT)); }, [got]);

  useEffect(() => {
    if (!key || status !== "ready") return;
    let stop = false;
    let missed = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    reading.current = false;
    pages.current = 0;
    setFailed(false);
    const read = async (attempt = 0) => {
      if (!visible()) { missed = true; return; }
      try {
        const r = await api<{ candles: PriceCandle[] }>(url);
        if (stop) return;
        // Read again, the newest candles join what's there (earlier stretches stay); back on a chart seen before, they
        // join what it showed when the two meet.
        setGot((had) => {
          if (had?.key === key) return { ...had, candles: merged(had.candles, r.candles) };
          const was = seen<PriceCandle[]>(chartSeen(key));
          const meet = !!was?.length && !!r.candles.length && was[was.length - 1].t >= r.candles[0].t;
          return { key, candles: meet ? merged(was, r.candles) : r.candles, all: false };
        });
        setFailed(false);
        t = setTimeout(() => void read(), REREAD[range]);
      } catch {
        if (stop) return;
        setFailed(true);
        t = setTimeout(() => void read(attempt + 1), Math.min(60_000, 5_000 * 2 ** attempt));
      }
    };
    const seenAgain = () => {
      if (!missed || !visible()) return;
      missed = false;
      void read();
    };
    document.addEventListener("visibilitychange", seenAgain);
    void read();
    return () => { stop = true; clearTimeout(t); document.removeEventListener("visibilitychange", seenAgain); };
    // `key` and `url` stand for the token, its market and the range.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, status, key]);

  const older = useCallback(() => {
    const had = now.current;
    if (!had || had.key !== key || had.all || reading.current || !had.candles.length) return;
    if (pages.current >= MOST_OLDER) { setGot({ ...had, all: true }); return; }
    reading.current = true;
    pages.current += 1;
    api<{ candles: PriceCandle[] }>(`${url}&before=${had.candles[0].t}`).then(
      (r) => {
        reading.current = false;
        setGot((cur) => (cur?.key === key ? { key, candles: merged(r.candles, cur.candles), all: r.candles.length === 0 } : cur));
      },
      // It couldn't be read: the next zoom asks again, after a pause.
      () => { pages.current -= 1; setTimeout(() => { reading.current = false; }, 5_000); },
    );
  }, [api, key, url]);

  const mine = got?.key === key ? got : null;
  const kept = mine || !key ? null : seen<PriceCandle[]>(chartSeen(key)) ?? null;
  return { candles: mine?.candles ?? kept, failed: failed && !mine && !kept, older, all: !!mine?.all };
}

/**
 * A live price for the trade typed: debounced, only the latest answer counting, and read again every 20 s while it's on
 * screen. Errors come back in the server's own words ("You have $12.40.").
 */
export function useOcQuote(side: "buy" | "sell", token: OcToken | null, units: bigint | null, slippage: number) {
  const { api, status } = useBunker();
  const [quote, setQuote] = useState<OcQuote | null>(null);
  const [error, setError] = useState<{ message: string; kind: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [again, setAgain] = useState(0);
  const seq = useRef(0);
  const lastKey = useRef("");

  useEffect(() => {
    const mine = ++seq.current;
    const key = `${side}:${token?.chain}:${token?.address}:${units ?? ""}:${slippage}`;
    // A new trade clears the old answer; a refresh of the same one keeps it on screen until the new one lands.
    if (key !== lastKey.current) {
      lastKey.current = key;
      setQuote(null);
      setError(null);
    }
    if (!token || !units || status !== "ready") { setLoading(false); return; }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const amount = unitsToDecimal(units, side === "buy" ? 6 : token.decimals);
        const r = await api<{ trade: OcQuote }>("/api/quote", { body: { kind: "spot", side, chain: token.chain, token: token.address, amount, slippage } });
        if (mine === seq.current) { setQuote(r.trade); setError(null); }
      } catch (e) {
        if (mine === seq.current) setError({ message: said(e, "Couldn't price this. Try again."), kind: e instanceof ApiError ? e.kind ?? null : null });
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    }, 450);
    return () => clearTimeout(t);
  }, [api, status, side, token, units, slippage, again]);

  useEffect(() => {
    if (!quote) return;
    const t = setTimeout(() => setAgain((n) => n + 1), 20_000);
    return () => clearTimeout(t);
  }, [quote]);

  /** What the button says while the quote refuses. */
  const blocked = error ? (error.kind === "unavailable" ? "Not available right now" : error.kind === "amount" ? "Change the amount" : "Try again in a moment") : null;
  return { quote, error: error?.message ?? null, blocked, loading };
}

const SLIPPAGE_KEY = "bunker:oc:slippage-v2";

/** How far the price may move against a trade, in basis points, remembered on this device. */
export function useOcSlippage(): [number, (bps: number) => void] {
  const [bps, setBps] = useState<number>(OC_SLIPPAGE.fallback);
  useEffect(() => {
    try {
      const v = Number(localStorage.getItem(SLIPPAGE_KEY));
      if (isOcSlippage(v)) setBps(v);
    } catch {}
  }, []);
  const set = (v: number) => {
    if (!isOcSlippage(v)) return;
    setBps(v);
    try { localStorage.setItem(SLIPPAGE_KEY, String(v)); } catch {}
  };
  return [bps, set];
}
