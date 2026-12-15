"use client";

/**
 * Hyperliquid perps for the terminal: Crypto (the main dex) and Tradfi (XYZ's), traded from one balance. Markets
 * stream for anyone on them; with a trading account X, also its positions, orders and fills on both, and the orders
 * themselves, signed by this browser's trading key (X approves it once, on the server; it can trade, never withdraw).
 * One socket for the tab: it opens while a screen reads perps and closes a minute after the last one goes, so the
 * rest of the app isn't streaming market data it doesn't show.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BASE_FEES, DEXES, HlSocket, balancesInSpot, bareCoin, byVolume, defaultLeverage, dexOf, info, loadCandles as loadHlCandles, loadDexState,
  loadFees, loadMarkets, loadMode, loadOpenOrders, mergeFills, parseActiveAsset, parseBook, parseFills, parseOrders, parseState, parseTwaps, spotUsdc,
  toCandle, withCtxs, withMids,
  type ActiveAsset, type HlActiveAssetData, type HlAssetCtx, type HlCandle, type HlClearinghouseState, type HlFill, type HlMeta,
  type HlOrder, type HlSpotBalance, type HlTwapState, type Markets,
} from "@/lib/hl/data";
import { marginModeOf, orderPreview, type PreviewAccount, type PreviewOptions } from "@/lib/hl/preview";
import { TradingSession } from "@/lib/hl/session";
import { noteServerTime } from "@/lib/hl/trade";
import type {
  Address, BookGroup, CancelOutcome, Candle, ChartInterval, MarginMode, OrderOutcome, OrderPreview, OrderRequest, PerpBook, PerpDex, PerpFill, PerpMarket, PerpOrder,
  PerpsApi, PerpTwap, Side, TpslOutcome, TradingState,
} from "@/lib/hl/types";
import type { ApproveAgent } from "@/lib/hl/agent";
import { useBunker } from "./BunkerProvider";

const COIN_KEY = "bunker:perps:coin";
/** Keep the socket this long after the last screen using perps unmounts: page hops and StrictMode don't churn it. */
const LINGER_MS = 60_000;
/** No market stream for this long: poll metaAndAssetCtxs (every 10 s) until it's back. */
const STREAM_STALE_MS = 15_000;
/** A market order is never priced off a mark older than this. */
const PX_STALE_MS = 30_000;
/** Account REST resync when no push arrived for this long (the socket normally pushes every ~5 s). */
const ACCT_STALE_MS = 30_000;
/** Live fills refresh the account at most this often (REST weight is per IP and shared). */
const FILL_REFRESH_MS = 5_000;
/** After we change a coin's leverage, a push sent before the change mustn't undo it. */
const LEV_HOLD_MS = 8_000;
/** Socket snapshots arrive up to ~1.5 s after HL takes them. */
const PUSH_LAG_MS = 2_000;
/** openOrders comes just before the clearinghouseState of the same snapshot: how long to wait for it. */
const PAIR_MS = 1_000;

const REACH = "Couldn't reach Hyperliquid. Trying again.";
const ADD_MONEY = "Add money to your trading account first.";
const NOT_ON = "Turn on trading first.";
const NO_MARKET = "That market isn't available right now.";
const STALE = "Prices are catching up. Try again in a moment.";
const SWITCHED = "You switched accounts. Nothing changed.";

type Leverage = { type: MarginMode; value: number };
type Spot = { total: number; hold: number };
type PerDex<T> = Record<PerpDex, T>;
const perDex = <T,>(v: T): PerDex<T> => ({ "": v, xyz: v });
interface AcctState {
  x: Address;
  /** Each dex's latest clearinghouseState by server time (REST and the socket race). */
  raw: PerDex<HlClearinghouseState | null>;
  /** Spot USDC: the one balance of unified and portfolio-margin accounts. */
  spot: Spot | null;
  /** Each dex's open orders and running TWAPs: its stream always sends that dex's whole list. */
  orders: PerDex<PerpOrder[] | null>;
  twaps: PerDex<PerpTwap[] | null>;
  fills: PerpFill[];
  mode: string | null;
  fees: { takerFee: number; makerFee: number } | null;
  error: string | null;
}
interface CandleReg { coin: string; interval: ChartInterval; onCandle: (c: Candle) => void; onReopen?: () => void; off?: () => void }
interface BookReg { coin: string; group: BookGroup | null; onBook: (b: PerpBook) => void; off?: () => void }
type AgentPhase = "unknown" | "none" | "live";

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
const fail = (message: string): OrderOutcome => ({ kind: "error", message });
const fresh = (x: Address): AcctState => ({ x, raw: perDex(null), spot: null, orders: perDex(null), twaps: perDex(null), fills: [], mode: null, fees: null, error: null });
const readable = (s: HlClearinghouseState | undefined): s is HlClearinghouseState => {
  try { return !!s && !!parseState([s]); } catch { return false; }
};
const spotOf = (balances: HlSpotBalance[] | undefined): Spot | null =>
  Array.isArray(balances) ? spotUsdc(balances) ?? { total: 0, hold: 0 } : null;
/** A per-dex subscription: the main dex's has no `dex` (as it always had), XYZ's names it. */
const onDex = (dex: PerpDex) => (dex ? { dex } : {});

/**
 * An order flow never rejects into the ticket. The session settles anything that might have left, so what's thrown
 * out here happened before sending (a size that rounds to nothing, our own refusal).
 */
const safe = (fn: () => Promise<OrderOutcome>): Promise<OrderOutcome> =>
  fn().catch((e: unknown) => fail(e instanceof Error && e.name === "HlRefused" ? e.message : "Couldn't place that. Nothing changed."));

function approvalWords(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (/Must deposit/i.test(m)) return ADD_MONEY;
  if (/reject|denied|declin|cancel/i.test(m)) return "You cancelled this.";
  // agent.ts already speaks plainly ("Add money…", "Couldn't reach Hyperliquid…", "Trading can't stay on…").
  return m && m.length <= 110 && !/0x[0-9a-f]{12}|\{|json/i.test(m) ? m : "Couldn't turn on trading. Try again.";
}

function candleOf(k: HlCandle): Candle | null {
  const c = toCandle(k);
  return Number.isFinite(c.time) && Number.isFinite(c.close) ? c : null;
}

/* ── Context ─────────────────────────────────────────────────────────── */

const Ctx = createContext<{ api: PerpsApi; retain: () => () => void } | null>(null);

export function usePerps(): PerpsApi {
  const c = useContext(Ctx);
  if (!c) throw new Error("usePerps outside PerpsProvider");
  const { retain } = c;
  useEffect(() => retain(), [retain]); // the socket runs while any screen reads perps
  return c.api;
}

/** One market's live stats, or null until markets load (or for a coin Hyperliquid doesn't list). */
export function usePerpsMarket(coin: string | null | undefined): PerpMarket | null {
  const { markets } = usePerps();
  return useMemo(() => (coin ? markets.find((m) => m.coin === coin) ?? null : null), [markets, coin]);
}

export function PerpsProvider({ children }: { children: ReactNode }) {
  const bunker = useBunker();
  const x = bunker.status === "ready" ? bunker.trading : null;
  const apiRef = useRef(bunker.api);
  apiRef.current = bunker.api;
  /** Chance's builder code, as the server configures it (null: orders go without one). */
  const builderRef = useRef(bunker.builder);
  builderRef.current = bunker.builder;
  /** Stable: the trading account approves this browser's key on the server. */
  const sign = useCallback<ApproveAgent>(async (agent, validUntil) => {
    await apiRef.current("/api/hl/agent", { body: { agent, validUntil } });
  }, []);

  /* ── Demand: stream only while a screen shows perps ── */

  // A plain count: every table row calls usePerps(), and only crossing zero should re-render anything.
  const [on, setOn] = useState(false);
  const demand = useRef(0);
  const linger = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const retain = useCallback(() => {
    if (demand.current++ === 0) {
      clearTimeout(linger.current);
      setOn(true);
    }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--demand.current === 0) linger.current = setTimeout(() => setOn(false), LINGER_MS);
    };
  }, []);
  useEffect(() => () => clearTimeout(linger.current), []);

  /* ── Markets (for everyone) ── */

  const [markets, setMarkets] = useState<PerpMarket[]>([]);
  const [marketsReady, setMarketsReady] = useState(false);
  const [marketsError, setMarketsError] = useState<string | null>(null);
  const [coin, setCoin] = useState("BTC");
  const [live, setLive] = useState<PerpsApi["live"]>("connecting");
  const [sock, setSock] = useState<HlSocket | null>(null);
  const sockRef = useRef<HlSocket | null>(null);
  /** Live market names: the only coins that go near the socket (a bad name makes HL drop the whole connection). */
  const namesRef = useRef(new Set<string>());
  /** Every perp on both dexes, delisted too: asset ids for closing or cancelling on a market that has since gone. */
  const universeRef = useRef(new Map<string, PerpMarket>());
  const allNamesRef = useRef(new Set<string>());
  /** Each dex's meta (margin tables), and how many entries its universe has (more ctxs than that: a new listing). */
  const metasRef = useRef<PerDex<HlMeta | null>>(perDex(null));
  const sizesRef = useRef<PerDex<number>>(perDex(0));
  const reopenRef = useRef(new Set<() => void>());
  const candleRegs = useRef(new Set<CandleReg>());
  const bookRegs = useRef(new Set<BookReg>());
  const pxAtRef = useRef(0);
  const restoredRef = useRef(false);
  const marketsRef = useRef(markets);
  marketsRef.current = markets;

  useEffect(() => {
    if (!on) return;
    let dead = false;
    let s: HlSocket | null = null;
    let opens = 0;
    let streamAt = Date.now();
    let polling = false;
    let setupAt = 0;
    const offs: (() => void)[] = [];

    const setup = (r: Markets) => {
      universeRef.current = new Map(r.universe.map((m) => [m.coin, m]));
      allNamesRef.current = new Set(universeRef.current.keys());
      metasRef.current = r.metas;
      sizesRef.current = { "": r.universe.filter((m) => !m.dex).length, xyz: r.universe.filter((m) => m.dex).length };
      namesRef.current = r.names;
      s?.setCoins(r.names); // a new listing becomes subscribable on the same socket
      setupAt = Date.now();
      pxAtRef.current = setupAt;
      const sorted = [...r.markets].sort(byVolume);
      setMarkets(sorted);
      setMarketsReady(true);
      setMarketsError(null);
      let saved: string | null = null;
      if (!restoredRef.current) {
        restoredRef.current = true;
        try { saved = localStorage.getItem(COIN_KEY); } catch {}
      }
      setCoin((c) => (saved && r.names.has(saved) ? saved : r.names.has(c) ? c : sorted[0]?.coin ?? c));
    };

    const poll = async () => {
      if (polling || dead) return;
      polling = true;
      try {
        const r = await loadMarkets();
        if (dead) return;
        if (r.universe.length !== universeRef.current.size) setup(r); // a new listing, or Tradfi loading late
        else {
          const by = new Map(r.markets.map((m) => [m.coin, m]));
          pxAtRef.current = Date.now();
          setMarkets((prev) => prev.map((m) => by.get(m.coin) ?? m));
        }
      } catch {
        // The stream or the next poll catches up; `live` shows the socket state meanwhile.
      } finally {
        polling = false;
      }
    };

    void (async () => {
      for (let i = 0; ; i++) {
        try {
          const r = await loadMarkets();
          if (dead) return;
          setup(r);
          break;
        } catch {
          if (dead) return;
          setMarketsError("Couldn't reach Hyperliquid. Trying again.");
          await wait(Math.min(30_000, 2_000 * 2 ** i));
          if (dead) return;
        }
      }
      const sk = new HlSocket(namesRef.current, (st) => {
        if (dead) return;
        setLive(st);
        if (st !== "open" || ++opens === 1) return;
        // Back after a drop: pushes were missed (some channels send no snapshot), so everyone resyncs.
        for (const f of reopenRef.current) f();
        for (const r of candleRegs.current) if (r.off) r.onReopen?.();
      });
      s = sk;
      for (const dex of DEXES) {
        offs.push(
          sk.subscribe({ type: "assetCtxs", ...onDex(dex) }, (d: { dex?: string; ctxs?: HlAssetCtx[] }) => {
            const ctxs = d?.ctxs;
            if (!Array.isArray(ctxs) || (d.dex ?? "") !== dex) return;
            streamAt = Date.now();
            pxAtRef.current = streamAt;
            // ctxs line up with the dex's universe; more of them means a new listing (or Tradfi still to load):
            // reload meta, at most once a minute.
            if (ctxs.length > sizesRef.current[dex] && Date.now() - setupAt > 60_000) void poll();
            setMarkets((prev) => withCtxs(prev, ctxs, dex));
          }),
          sk.subscribe({ type: "allMids", ...onDex(dex) }, (d: { mids?: Record<string, string> }) => {
            const mids = d?.mids;
            if (!mids) return;
            setMarkets((prev) => {
              const next = withMids(prev, mids);
              return next.every((m, i) => m === prev[i]) ? prev : next;
            });
          }),
        );
      }
      sockRef.current = sk;
      // Charts that subscribed before the socket existed: attach now and let them refetch what they missed.
      for (const r of candleRegs.current) if (attachCandles(r, sk)) r.onReopen?.();
      for (const r of bookRegs.current) attachBook(r, sk);
      setSock(sk);
      sk.connect();
    })();

    const tick = setInterval(() => {
      if (s && visible() && Date.now() - streamAt > STREAM_STALE_MS) void poll();
    }, 10_000);
    const onVis = () => {
      if (s && visible() && Date.now() - streamAt > STREAM_STALE_MS) void poll();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      dead = true;
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVis);
      for (const r of candleRegs.current) { r.off?.(); r.off = undefined; }
      for (const r of bookRegs.current) { r.off?.(); r.off = undefined; }
      offs.forEach((f) => f());
      s?.close();
      sockRef.current = null;
      setSock(null);
      setLive("connecting");
    };
  }, [on]);

  // The selected market every second (assetCtxs is every ~5 s), so its price moves with the market.
  useEffect(() => {
    if (!sock || !namesRef.current.has(coin)) return;
    return sock.subscribe({ type: "activeAssetCtx", coin }, (d: { coin?: string; ctx?: HlAssetCtx }) => {
      const m = marketsRef.current.find((k) => k.coin === coin);
      if (d?.coin !== coin || !d.ctx || !m) return;
      pxAtRef.current = Date.now();
      const ctxs: HlAssetCtx[] = [];
      ctxs[m.index] = d.ctx;
      setMarkets((prev) => withCtxs(prev, ctxs, m.dex));
    });
  }, [sock, coin]);

  const select = useCallback((c: string) => {
    if (!namesRef.current.has(c)) return;
    setCoin(c);
    try { localStorage.setItem(COIN_KEY, c); } catch {}
  }, []);

  const selected = useMemo(() => markets.find((m) => m.coin === coin) ?? null, [markets, coin]);
  /** Stable: names don't change once the markets have loaded, and the screens re-render when they do. */
  const nameOf = useCallback((c: string) => universeRef.current.get(c)?.name ?? bareCoin(c), []);

  const subscribeCandles = useCallback<PerpsApi["subscribeCandles"]>((c, interval, onCandle, onReopen) => {
    if (namesRef.current.size && !namesRef.current.has(c)) return () => {};
    const reg: CandleReg = { coin: c, interval, onCandle, onReopen };
    candleRegs.current.add(reg);
    if (sockRef.current) attachCandles(reg, sockRef.current);
    return () => {
      candleRegs.current.delete(reg);
      reg.off?.();
      reg.off = undefined;
    };
  }, []);

  const loadCandles = useCallback<PerpsApi["loadCandles"]>(async (c, interval, bars, signal, before) => {
    if (namesRef.current.size && !namesRef.current.has(c)) throw new Error(NO_MARKET);
    try {
      return await loadHlCandles(c, interval, bars, signal, before);
    } catch {
      throw new Error("Couldn't reach Hyperliquid. Try again.");
    }
  }, []);

  /** The book on the socket: the snapshot comes on subscribing, and again after a reopen, so nothing needs resyncing. */
  const subscribeBook = useCallback<PerpsApi["subscribeBook"]>((c, onBook, group = null) => {
    if (namesRef.current.size && !namesRef.current.has(c)) return () => {};
    const reg: BookReg = { coin: c, group, onBook };
    bookRegs.current.add(reg);
    if (sockRef.current) attachBook(reg, sockRef.current);
    return () => {
      bookRegs.current.delete(reg);
      reg.off?.();
      reg.off = undefined;
    };
  }, []);

  /* ── The account (when X is known) ── */

  const [acct, setAcct] = useState<AcctState | null>(null);
  const acctRef = useRef(acct);
  acctRef.current = acct;
  const resyncRef = useRef<(() => void) | null>(null);
  /** The selected coin's activeAssetData: its leverage setting and what's free for each side. */
  const [active, setActive] = useState<{ x: Address; a: ActiveAsset; at: number } | null>(null);
  /** Leverage we set ourselves, and when. */
  const [lev, setLev] = useState<{ x: Address | null; by: Record<string, Leverage> }>({ x: null, by: {} });
  const levAt = useRef(new Map<string, number>());
  /** Orders this device cancelled (or found gone). HL never reuses an oid, so no snapshot may bring one back. */
  const goneRef = useRef(new Set<number>());
  /** TWAPs this device stopped: a snapshot from before the stop mustn't bring one back. */
  const stoppedRef = useRef(new Set<number>());
  /** The account the builder code is on for (its fee is part of what each trade costs). */
  const [builderOn, setBuilderOn] = useState<Address | null>(null);

  useEffect(() => {
    if (!sock || !x) return;
    const me = x;
    const user = me.toLowerCase();
    let dead = false;
    const lastTime = perDex(0);
    let freshAt = 0;
    let fillsAt = 0;
    let fillTimer: ReturnType<typeof setTimeout> | undefined;
    const patch = (f: (a: AcctState) => Partial<AcctState>) => {
      if (!dead) setAcct((a) => (a && a.x === me ? { ...a, ...f(a) } : a));
    };
    setAcct((a) => (a && a.x === me ? a : fresh(me)));

    const applyCh = (dex: PerpDex, raw: HlClearinghouseState | undefined): "ok" | "old" | "bad" => {
      // Keep what we had rather than show a balance we can't read; the newer server time wins the race.
      if (!readable(raw)) return "bad";
      if (raw.time < lastTime[dex]) return "old";
      lastTime[dex] = raw.time;
      if (!dex) freshAt = Date.now();
      noteServerTime(raw.time);
      patch((a) => ({ raw: { ...a.raw, [dex]: raw }, error: null }));
      return "ok";
    };

    // Orders race too, on each dex: the socket's snapshot lands ~1.5 s after it's taken, so it can arrive after a
    // fresher REST read and undo a cancel or hide a new order. Its time is on the clearinghouseState that follows it.
    const restOrdersAt = perDex(0);
    const wsOrders = perDex<{ orders: PerpOrder[]; at: number } | null>(null);
    const pairTimer = perDex<ReturnType<typeof setTimeout> | undefined>(undefined);
    const showOrders = (dex: PerpDex, orders: PerpOrder[]) =>
      patch((a) => ({ orders: { ...a.orders, [dex]: orders.filter((o) => !goneRef.current.has(o.oid)) } }));

    let inflight = false;
    let again = false;
    const resync = async () => {
      if (inflight) { again = true; return; }
      inflight = true;
      try {
        do {
          again = false;
          const a = acctRef.current?.x === me ? acctRef.current : null;
          const needMode = !a?.mode;
          const [main, tradfi, oo, sp, mode, fees] = await Promise.allSettled([
            loadDexState(me, ""),
            loadDexState(me, "xyz"),
            loadOpenOrders(me, allNamesRef.current),
            needMode || balancesInSpot(a?.mode ?? "") ? info<{ balances?: HlSpotBalance[] }>({ type: "spotClearinghouseState", user }) : null,
            needMode ? loadMode(me) : null,
            a?.fees ? null : loadFees(me),
          ]);
          if (dead) return;
          const at = {
            "": main.status === "fulfilled" ? applyCh("", main.value) : "bad",
            xyz: tradfi.status === "fulfilled" ? applyCh("xyz", tradfi.value) : "bad",
          } as const;
          // Read alongside a state older than the one shown: the orders shown are newer too.
          if (oo.status === "fulfilled") {
            for (const dex of DEXES) {
              if (at[dex] === "old") continue;
              restOrdersAt[dex] = Date.now();
              showOrders(dex, oo.value.filter((o) => dexOf(o.coin) === dex));
            }
          }
          const spot = sp.status === "fulfilled" ? spotOf(sp.value?.balances) : null;
          if (spot) patch(() => ({ spot }));
          // "disabled" (manual) and the retired "dexAbstraction" keep a meaningful perps state, like "default".
          if (mode.status === "fulfilled" && mode.value) patch(() => ({ mode: mode.value }));
          if (fees.status === "fulfilled" && fees.value) patch(() => ({ fees: fees.value }));
          if (main.status === "rejected" || mode.status === "rejected") {
            patch((s) => (s.raw[""] && s.mode ? {} : { error: "Couldn't load your trading account. Trying again." }));
          }
        } while (again && !dead);
      } finally {
        inflight = false;
      }
    };
    const kick = () => void resync().catch(() => undefined); // the next push, reopen or tick tries again
    // A live fill moved a position: refresh now rather than at the next push, but not once per fill.
    const soon = () => {
      if (fillTimer) return;
      fillTimer = setTimeout(() => { fillTimer = undefined; fillsAt = Date.now(); kick(); }, Math.max(500, fillsAt + FILL_REFRESH_MS - Date.now()));
    };

    const offs = [
      ...DEXES.flatMap((dex) => [
        sock.subscribe({ type: "clearinghouseState", user, ...onDex(dex) }, (d: { clearinghouseState?: HlClearinghouseState }) => {
          const r = applyCh(dex, d?.clearinghouseState);
          const o = wsOrders[dex];
          if (!o) return;
          wsOrders[dex] = null;
          clearTimeout(pairTimer[dex]);
          // Its snapshot is at least as new as what's shown; unreadable, it counts unless REST wrote since.
          if (r === "ok" || (r === "bad" && restOrdersAt[dex] < o.at)) showOrders(dex, o.orders);
        }),
        sock.subscribe({ type: "openOrders", user, ...onDex(dex) }, (d: { orders?: HlOrder[] }) => {
          if (!Array.isArray(d?.orders)) return;
          const o = { orders: parseOrders(d.orders, allNamesRef.current), at: Date.now() };
          wsOrders[dex] = o;
          clearTimeout(pairTimer[dex]);
          // Unpaired (right after subscribing the state comes first): use it unless a REST read landed since.
          pairTimer[dex] = setTimeout(() => {
            if (wsOrders[dex] !== o) return;
            wsOrders[dex] = null;
            if (restOrdersAt[dex] < o.at) showOrders(dex, o.orders);
          }, PAIR_MS);
        }),
        // Running TWAPs: every message is the dex's whole list.
        sock.subscribe({ type: "twapStates", user, ...onDex(dex) }, (d: { states?: [number, HlTwapState][] }) => {
          if (!Array.isArray(d?.states)) return;
          patch((a) => ({ twaps: { ...a.twaps, [dex]: parseTwaps(d.states, allNamesRef.current).filter((t) => !stoppedRef.current.has(t.id)) } }));
        }),
      ]),
      sock.subscribe({ type: "userFills", user }, (d: { isSnapshot?: boolean; fills?: HlFill[] }) => {
        const add = parseFills(d?.fills ?? [], allNamesRef.current); // user-wide: spot and other dexes' fills dropped
        if (add.length) patch((a) => ({ fills: mergeFills(a.fills, add) }));
        if (!d?.isSnapshot && add.length) soon(); // live messages carry no isSnapshot key at all
      }),
    ];
    reopenRef.current.add(kick);
    resyncRef.current = kick;
    kick();

    // A safety net for a stalled stream, and a retry until the first load lands. Only while visible.
    const tick = setInterval(() => {
      if (!visible()) return;
      const a = acctRef.current?.x === me ? acctRef.current : null;
      if (!a?.raw[""] || !a.mode || Date.now() - freshAt > ACCT_STALE_MS) kick();
    }, 10_000);
    const onVis = () => {
      if (visible() && Date.now() - freshAt > 10_000) kick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      dead = true;
      offs.forEach((f) => f());
      clearInterval(tick);
      clearTimeout(fillTimer);
      for (const dex of DEXES) clearTimeout(pairTimer[dex]);
      document.removeEventListener("visibilitychange", onVis);
      reopenRef.current.delete(kick);
      if (resyncRef.current === kick) resyncRef.current = null;
    };
  }, [sock, x]);

  // Unified and portfolio-margin accounts keep their one balance in spot.
  const mode = x && acct?.x === x ? acct.mode : null;
  const unified = balancesInSpot(mode ?? "");
  useEffect(() => {
    if (!sock || !x || !unified) return;
    const me = x;
    return sock.subscribe({ type: "spotState", user: me.toLowerCase() }, (d: { spotState?: { balances?: HlSpotBalance[] } }) => {
      const spot = spotOf(d?.spotState?.balances);
      if (spot) setAcct((a) => (a && a.x === me ? { ...a, spot } : a));
    });
  }, [sock, x, unified]);

  /*
   * One balance for Crypto and Tradfi: an account that isn't on it yet is moved over once, by the server (the account
   * signs it, and nothing is transferred). It needs money on Hyperliquid first. Until then Tradfi waits; Crypto trades on.
   */
  const hasMoney = !!x && acct?.x === x && Number(acct.raw[""]?.marginSummary?.accountValue ?? 0) > 0;
  const unifyRef = useRef<{ x: Address; busy: boolean; next: number; tries: number } | null>(null);
  const [unifyTry, setUnifyTry] = useState(0);
  useEffect(() => {
    if (!x || !mode || unified || !hasMoney) return;
    const me = x;
    const u = unifyRef.current?.x === me ? unifyRef.current : null;
    if (u && (u.busy || Date.now() < u.next)) return;
    const tries = (u?.tries ?? 0) + 1;
    unifyRef.current = { x: me, busy: true, next: 0, tries };
    let retry: ReturnType<typeof setTimeout> | undefined;
    apiRef.current<{ mode?: string }>("/api/hl/unified", { body: {} }).then(
      (r) => {
        unifyRef.current = { x: me, busy: false, next: Infinity, tries };
        if (xRef.current !== me) return;
        // Its money now sits in the one balance: read it fresh rather than show the old split.
        setAcct((a) => (a && a.x === me ? { ...a, mode: typeof r?.mode === "string" ? r.mode : "unifiedAccount", spot: null } : a));
        resyncRef.current?.();
      },
      () => {
        // A minute later, then less often. Nothing moved, so trying again is safe.
        const wait = Math.min(15 * 60_000, 60_000 * 2 ** (tries - 1));
        unifyRef.current = { x: me, busy: false, next: Date.now() + wait, tries };
        retry = setTimeout(() => setUnifyTry((n) => n + 1), wait);
      },
    );
    return () => clearTimeout(retry);
  }, [x, mode, unified, hasMoney, unifyTry]);
  const oneBalance = mode ? unified : null;

  // The selected coin's leverage (HL keeps one per coin, position or not) and the margin free for each side.
  useEffect(() => {
    if (!sock || !x || !namesRef.current.has(coin)) return;
    const me = x;
    return sock.subscribe({ type: "activeAssetData", user: me.toLowerCase(), coin }, (d: HlActiveAssetData) => {
      if (d?.coin !== coin || typeof d.leverage?.value !== "number") return;
      setActive({ x: me, a: parseActiveAsset(d), at: Date.now() });
    });
  }, [sock, x, coin]);

  const account = useMemo<PreviewAccount | null>(() => {
    if (!x || acct?.x !== x || !acct.raw[""] || !acct.mode) return null;
    const inSpot = balancesInSpot(acct.mode);
    if (inSpot && !acct.spot) return null;
    try {
      // One balance is spot USDC, and what's free is total minus hold: the same reading as the bridge's hlAccount.
      const st = parseState(DEXES.flatMap((dex) => (acct.raw[dex] ? [acct.raw[dex]!] : [])), inSpot ? acct.spot : null);
      const fees = acct.fees ?? BASE_FEES;
      return {
        ...st,
        orders: DEXES.flatMap((dex) => acct.orders[dex] ?? []).sort((a, b) => b.timestamp - a.timestamp),
        twaps: DEXES.flatMap((dex) => acct.twaps[dex] ?? []).sort((a, b) => b.startedAt - a.startedAt),
        fills: acct.fills,
        mode: acct.mode,
        takerFee: fees.takerFee,
        makerFee: fees.makerFee,
        // Chance's builder fee, once orders carry it (tenths of a basis point): part of what each trade costs.
        builderFee: builderOn === x && bunker.builder ? bunker.builder.f / 100_000 : 0,
      };
    } catch {
      return null;
    }
  }, [x, acct, builderOn, bunker.builder]);
  const accountError = x && acct?.x === x && !account ? acct.error : null;
  const accountLoading = !!x && !account && !accountError;

  /** Leverage HL has for this coin as far as we know (position, our own recent change, its setting); null if unknown. */
  const knownLeverage = useCallback((c: string): Leverage | null => {
    const pos = account?.positions.find((p) => p.coin === c);
    if (pos) return pos.leverage;
    const mine = lev.x === x ? lev.by[c] : undefined;
    const mineAt = levAt.current.get(c) ?? 0;
    if (mine && Date.now() - mineAt < LEV_HOLD_MS) return mine;
    // Only a push that arrived well after our change can overrule it (not one sent before it, nor a quiet socket's last).
    if (active?.x === x && active.a.coin === c && (!mine || active.at > mineAt + PUSH_LAG_MS)) return active.a.leverage;
    return mine ?? null;
  }, [account, lev, active, x]);

  /** The same options for the ticket's preview and the order, so they can't disagree. */
  const optsFor = useCallback((c: string, side: Side): PreviewOptions => ({
    free: active?.x === x && active.a.coin === c ? active.a.free[side === "long" ? 0 : 1] : undefined,
    meta: metasRef.current[dexOf(c)],
    leverageType: knownLeverage(c)?.type,
  }), [active, x, knownLeverage]);
  /** The "Free" the ticket shows: exactly what the order check compares against. */
  const freeFor = useCallback((c: string, side: Side): number | null => optsFor(c, side).free ?? account?.withdrawable ?? null, [optsFor, account]);

  /* ── Trading state: can this device place orders? ── */

  const [agent, setAgent] = useState<{ x: Address | null; phase: AgentPhase }>({ x: null, phase: "unknown" });
  const [checkTry, setCheckTry] = useState(0);
  const [approving, setApproving] = useState<Address | null>(null);
  const [tradingErr, setTradingErr] = useState<{ x: Address; msg: string } | null>(null);
  const sessionRef = useRef<{ x: Address; s: TradingSession } | null>(null);
  const approvingRef = useRef(false);
  const chanRef = useRef<BroadcastChannel | null>(null);
  const phase: AgentPhase = agent.x === x ? agent.phase : "unknown";

  // HL won't approve a key before the first deposit, and prunes keys once an account empties.
  const funded: boolean | null = !x ? null : account ? account.accountValue > 0 : null;
  const state: TradingState =
    !x ? "off"
    : approving === x ? "approving"
    : funded === null ? "off" // still reading the account: wait rather than flash the wrong step
    : !funded ? "needs-funds"
    : phase === "live" ? "ready"
    : phase === "none" ? "needs-approval"
    : "off"; // checking this device's key
  const tradingError = x && tradingErr?.x === x && state !== "ready" ? tradingErr.msg : null;

  const xRef = useRef(x);
  xRef.current = x;
  const fundedRef = useRef(funded);
  fundedRef.current = funded;
  const accountRef = useRef(account);
  accountRef.current = account;
  const knownRef = useRef(knownLeverage);
  knownRef.current = knownLeverage;
  const optsRef = useRef(optsFor);
  optsRef.current = optsFor;

  /** A session that reports when it waits on X's signature, including a silent re-approval in the middle of an order. */
  const newSession = useCallback((me: Address) => {
    const code = builderRef.current;
    return new TradingSession(me, sign, {
      onApproving: (busy) => {
        setApproving((a) => (busy ? me : a === me ? null : a));
        // A new key may have replaced X's old one on HL: other tabs check it rather than approve yet another.
        if (!busy) chanRef.current?.postMessage({ agent: me });
      },
      builder: code ? {
        code,
        approve: async () => { await apiRef.current("/api/hl/builder", { body: {} }); },
        onChange: (on) => setBuilderOn((cur) => (on ? me : cur === me ? null : cur)),
      } : null,
    });
  }, [sign]);
  /** One session per X. */
  const sessionFor = useCallback((me: Address): TradingSession => {
    if (sessionRef.current?.x === me) return sessionRef.current.s;
    const s = newSession(me);
    sessionRef.current = { x: me, s };
    return s;
  }, [newSession]);

  // A new X (or signed out): drop the old key and account from memory. "Ready" belonged to that key, so check again
  // when X comes back (signing out revokes it; a brief reconnect finds it still live).
  useEffect(() => {
    if (sessionRef.current && sessionRef.current.x !== x) {
      sessionRef.current = null;
      setAgent({ x: null, phase: "unknown" });
    }
    if (!x) setAcct(null);
  }, [x]);

  // Is this device's key X's live agent? Once per X (extraAgents, weight 20), never before every order.
  useEffect(() => {
    if (!on || !x || funded !== true || phase !== "unknown") return;
    const me = x;
    const s = sessionFor(me);
    let dead = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    s.check().then(
      (r) => {
        if (dead || sessionRef.current?.s !== s) return;
        setTradingErr((e) => (e?.x === me && e.msg === REACH ? null : e));
        setAgent({ x: me, phase: r === "ready" ? "live" : "none" });
      },
      () => {
        if (dead) return;
        setTradingErr({ x: me, msg: REACH });
        retry = setTimeout(() => setCheckTry((n) => n + 1), 10_000);
      },
    );
    return () => { dead = true; clearTimeout(retry); };
  }, [on, x, funded, phase, checkTry, sessionFor]);

  // Another tab approved a new key for X (replacing ours on HL): use it once HL confirms it, rather than approve again.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel("bunker:perps");
    chanRef.current = ch;
    ch.onmessage = (ev: MessageEvent<{ agent?: string }>) => {
      const me = xRef.current;
      if (!me || ev.data?.agent?.toLowerCase() !== me.toLowerCase()) return;
      const s = newSession(me);
      s.check().then((r) => {
        if (r !== "ready" || xRef.current !== me) return; // not live: keep ours, it heals itself if it's gone
        sessionRef.current = { x: me, s };
        setAgent({ x: me, phase: "live" });
      }, () => {});
    };
    return () => { ch.close(); chanRef.current = null; };
  }, [newSession]);

  const enableTrading = useCallback(async () => {
    const me = xRef.current;
    if (!me || approvingRef.current) return;
    if (fundedRef.current !== true) {
      setTradingErr({ x: me, msg: ADD_MONEY });
      return;
    }
    const s = sessionFor(me);
    approvingRef.current = true;
    setApproving(me);
    setTradingErr(null);
    try {
      await s.enable();
      if (xRef.current === me && sessionRef.current?.s === s) setAgent({ x: me, phase: "live" });
    } catch (e) {
      if (xRef.current !== me) return;
      const msg = approvalWords(e);
      setTradingErr({ x: me, msg });
      if (msg === ADD_MONEY) resyncRef.current?.();
    } finally {
      approvingRef.current = false;
      setApproving((a) => (a === me ? null : a));
    }
  }, [sessionFor]);

  /* ── Orders ── */

  /**
   * One order flow at a time: a leverage change and the order it's for never interleave with another's. A flow runs
   * for the account that asked: if another account signed in while it waited, it doesn't run.
   */
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const serial = useCallback(<T,>(onSwitch: T, fn: () => Promise<T>): Promise<T> => {
    const me = xRef.current;
    const job = () => (!xRef.current || xRef.current === me ? fn() : Promise.resolve(onSwitch));
    const run = queueRef.current.then(job, job);
    queueRef.current = run.catch(() => undefined);
    return run;
  }, []);

  /** X's session, once it holds an approved key. (Not `state`: that lags a render behind a silent re-approval.) */
  const readySession = useCallback((): { me: Address; s: TradingSession } | null => {
    const me = xRef.current;
    const cur = sessionRef.current;
    return me && cur?.x === me && cur.s.ready ? { me, s: cur.s } : null;
  }, []);

  const placeOrder = useCallback((req: OrderRequest) => serial(fail(SWITCHED), () => safe(async () => {
    const r = readySession();
    if (!r) return fail(NOT_ON);
    const m = marketsRef.current.find((c) => c.coin === req.coin);
    if (!m) return fail(NO_MARKET);
    if (req.type === "market" && Date.now() - pxAtRef.current > PX_STALE_MS) return fail(STALE);
    const current = knownRef.current(m.coin) ?? undefined;
    const out = await r.s.placeOrder(m, accountRef.current, req, {
      ...optsRef.current(m.coin, req.side), current,
      onLeverage: () => {
        // The server verifies the leverage itself. Never hold an order up for profile statistics.
        void apiRef.current("/api/profile/leverage", { body: { coin: m.coin } }).catch(() => {});
      },
    });
    if (!req.reduceOnly && out.kind !== "error" && xRef.current === r.me) {
      // It went through, so HL has this leverage now (the session set it first if it differed).
      const open = accountRef.current?.positions.find((p) => p.coin === m.coin)?.leverage.type;
      const l: Leverage = { type: marginModeOf(m, open, req.margin, current?.type), value: Math.trunc(req.leverage) };
      levAt.current.set(m.coin, Date.now());
      setLev((st) => ({ x: r.me, by: { ...(st.x === r.me ? st.by : {}), [m.coin]: l } }));
    }
    resyncRef.current?.();
    return out;
  })), [serial, readySession]);

  /** What's open on a coin now (not what the last push said), and the mark HL gave with it. */
  const openNow = useCallback(async (me: Address, c: string, m: PerpMarket) => {
    let pos = accountRef.current?.positions.find((p) => p.coin === c) ?? null;
    let mark = Date.now() - pxAtRef.current <= PX_STALE_MS ? m.markPx ?? m.midPx : null;
    try {
      const now = parseState([await loadDexState(me, m.dex)]);
      pos = now.positions.find((p) => p.coin === c) ?? null;
      mark = pos?.markPx ?? mark;
    } catch {
      // Use the last push and the live mark.
    }
    return { pos, mark };
  }, []);

  const closePosition = useCallback((c: string, how: { fraction?: number; limitPx?: string } = {}) => serial(fail(SWITCHED), () => safe(async () => {
    const r = readySession();
    if (!r) return fail(NOT_ON);
    const m = marketsRef.current.find((k) => k.coin === c) ?? universeRef.current.get(c);
    if (!m) return fail(NO_MARKET);
    const { pos, mark } = await openNow(r.me, c, m);
    if (!pos) return fail(`No open trade on ${m.name}.`);
    if (!how.limitPx && !mark) return fail(STALE);
    const out = await r.s.closePosition({ ...m, markPx: mark ?? m.markPx }, pos, how);
    resyncRef.current?.();
    return out;
  })), [serial, readySession, openNow]);

  const setPositionTpsl = useCallback((c: string, tp: string | null, sl: string | null) => serial<TpslOutcome>({ ok: false, message: SWITCHED }, async () => {
    const r = readySession();
    if (!r) return { ok: false, message: NOT_ON };
    const m = marketsRef.current.find((k) => k.coin === c) ?? universeRef.current.get(c);
    if (!m) return { ok: false, message: NO_MARKET };
    const { pos } = await openNow(r.me, c, m);
    if (!pos) return { ok: false, message: `No open trade on ${m.name}.` };
    try {
      // The orders as HL has them now, so what's replaced is what's really there.
      const orders = await loadOpenOrders(r.me, allNamesRef.current).catch(() => accountRef.current?.orders ?? []);
      return await r.s.setPositionTpsl(m, pos, { tp, sl }, orders);
    } catch (e) {
      return { ok: false, message: e instanceof Error && e.name === "HlRefused" ? e.message : "Couldn't save this. Nothing changed." };
    } finally {
      resyncRef.current?.();
    }
  }), [serial, readySession, openNow]);

  const stopTwap = useCallback(async (c: string, twapId: number): Promise<void> => {
    const r = readySession();
    if (!r) throw new Error(NOT_ON);
    const m = universeRef.current.get(c);
    if (!m) throw new Error(NO_MARKET);
    await r.s.stopTwap(m, twapId);
    stoppedRef.current.add(twapId);
    const dex = dexOf(c);
    setAcct((a) => (a && a.x === r.me && a.twaps[dex] ? { ...a, twaps: { ...a.twaps, [dex]: a.twaps[dex]!.filter((t) => t.id !== twapId) } } : a));
  }, [readySession]);

  const cancelOrder = useCallback(async (c: string, oid: number): Promise<CancelOutcome> => {
    const r = readySession();
    if (!r) throw new Error(NOT_ON);
    const m = universeRef.current.get(c);
    if (!m) throw new Error(NO_MARKET);
    try {
      const out = await r.s.cancelOrder(m, oid); // cancelled now, or it had filled or gone first: off the list either way
      goneRef.current.add(oid);
      const dex = dexOf(c);
      setAcct((a) => (a && a.x === r.me && a.orders[dex] ? { ...a, orders: { ...a.orders, [dex]: a.orders[dex]!.filter((o) => o.oid !== oid) } } : a));
      return out;
    } finally {
      resyncRef.current?.();
    }
  }, [readySession]);

  const preview = useCallback((req: OrderRequest): OrderPreview => {
    const m = markets.find((c) => c.coin === req.coin);
    const none: OrderPreview = { size: "0", notionalUsd: 0, estPx: 0, estLiquidationPx: null, feeUsd: 0, problem: "Pick a market" };
    if (!m) return none;
    try {
      return orderPreview(m, account, req, optsFor(req.coin, req.side));
    } catch {
      return { ...none, problem: "Enter an amount" };
    }
  }, [markets, account, optsFor]);

  const leverageFor = useCallback((c: string): Leverage => {
    const known = knownLeverage(c);
    if (known) return known;
    const m = markets.find((k) => k.coin === c) ?? universeRef.current.get(c);
    return m ? defaultLeverage(m) : { type: "cross", value: 1 };
  }, [knownLeverage, markets]);

  const refreshAccount = useCallback(() => resyncRef.current?.(), []);

  const coinLeverage = useCallback(async (c: string): Promise<number> => {
    const open = accountRef.current?.positions.find((x) => x.coin === c);
    if (open) return open.leverage.value;
    const me = xRef.current;
    try {
      if (me) {
        const d = await info<HlActiveAssetData>({ type: "activeAssetData", user: me.toLowerCase(), coin: c });
        if (typeof d?.leverage?.value === "number") return d.leverage.value;
      }
    } catch {
      // The setting this tab knows.
    }
    return leverageFor(c).value;
  }, [leverageFor]);

  const api = useMemo<PerpsApi>(() => ({
    markets, marketsReady, marketsError, selected, select, nameOf, oneBalance, live, subscribeCandles, loadCandles, subscribeBook,
    account, accountLoading, accountError,
    trading: state, tradingError, enableTrading,
    preview, placeOrder, closePosition, setPositionTpsl, cancelOrder, stopTwap, leverageFor, coinLeverage, freeFor, refreshAccount,
  }), [
    markets, marketsReady, marketsError, selected, select, nameOf, oneBalance, live, subscribeCandles, loadCandles, subscribeBook, account, accountLoading,
    accountError, state, tradingError, enableTrading, preview, placeOrder, closePosition, setPositionTpsl, cancelOrder, stopTwap, leverageFor,
    coinLeverage, freeFor, refreshAccount,
  ]);
  const value = useMemo(() => ({ api, retain }), [api, retain]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Candles for one chart on the socket; false for a coin HL doesn't list (never sent, so the socket survives). */
function attachCandles(reg: CandleReg, s: HlSocket): boolean {
  try {
    reg.off = s.subscribe({ type: "candle", coin: reg.coin, interval: reg.interval }, (k: HlCandle) => {
      const c = candleOf(k);
      if (c) reg.onCandle(c);
    });
    return true;
  } catch {
    reg.off = undefined;
    return false;
  }
}

/** A market's book on the socket; nothing for a coin HL doesn't list (never sent, so the socket survives). */
function attachBook(reg: BookReg, s: HlSocket): void {
  try {
    const group = reg.group ? { nSigFigs: reg.group.nSigFigs, ...(reg.group.mantissa ? { mantissa: reg.group.mantissa } : {}) } : {};
    reg.off = s.subscribe({ type: "l2Book", coin: reg.coin, ...group }, (d: { coin?: string; levels?: unknown }) => {
      const b = parseBook(d);
      if (b && b.coin === reg.coin) reg.onBook(b);
    });
  } catch {
    reg.off = undefined;
  }
}
