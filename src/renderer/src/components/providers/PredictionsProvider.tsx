"use client";

/**
 * Predictions for the screens under /predictions: the Polymarket account (opened once, gas-free), what it holds, its
 * resting orders and recent activity, and the actions (orders, cancels, collecting winnings). Orders are made and
 * signed on the server; the browser only says what it wants.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadActivity, loadClosed, loadPositions } from "@/lib/pm/data";
import type { OrderAsk, OrderDone, PmAccount, PmActivity, PmClosed, PmOrder, PmPosition } from "@/lib/pm/types";
import { keep, seen, seenKey } from "@/lib/seen";
import { ApiError, useBunker } from "./BunkerProvider";

export interface Predictions {
  account: PmAccount | null;
  accountError: string | null;
  /** Open the Polymarket account (or carry on opening it). It opens by itself; this is for trying again. */
  openAccount(): Promise<void>;
  /** Why opening it didn't start, in words, until it's tried again. */
  openError: string | null;
  positions: PmPosition[] | null;
  orders: PmOrder[] | null;
  activity: PmActivity[] | null;
  /** Bets that are over, for their cards in History. */
  closed: PmClosed[] | null;
  refresh(): void;
  place(ask: OrderAsk): Promise<OrderDone>;
  cancel(ids: string[]): Promise<void>;
  collect(): Promise<{ markets: number; done: boolean }>;
  /** Split, merge or convert shares of one market (a gas-free batch). */
  shares(kind: "split" | "merge" | "convert", conditionId: string, tokenId: string, amount: string): Promise<{ done: boolean }>;
}

const Ctx = createContext<Predictions | null>(null);

export function usePredictions(): Predictions {
  const c = useContext(Ctx);
  if (!c) throw new Error("usePredictions outside PredictionsProvider");
  return c;
}

const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

/** The account's bets as they last showed, kept by its Polymarket wallet. */
type Holdings = { positions?: PmPosition[]; activity?: PmActivity[]; closed?: PmClosed[] };
type Part = "account" | "holdings" | "orders";

export function PredictionsProvider({ children }: { children: ReactNode }) {
  const b = useBunker();
  const { api } = b;
  const who = b.trading ?? b.wallet;
  // Coming back shows what Predictions last showed this account, at once, while all of it is read again. Only an
  // account that was ready to trade is carried over.
  const [last] = useState(() => {
    const account = seen<PmAccount>(seenKey(who, "pm:account"));
    if (account?.phase !== "ready" || !account.wallet) return null;
    return { account, holdings: seen<Holdings>(seenKey(who, "pm:holdings", account.wallet)), orders: seen<PmOrder[]>(seenKey(who, "pm:orders")) };
  });
  const [account, setAccount] = useState<PmAccount | null>(last?.account ?? null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [positions, setPositions] = useState<PmPosition[] | null>(last?.holdings?.positions ?? null);
  const [orders, setOrders] = useState<PmOrder[] | null>(last?.orders ?? null);
  const [activity, setActivity] = useState<PmActivity[] | null>(last?.holdings?.activity ?? null);
  const [closed, setClosed] = useState<PmClosed[] | null>(last?.holdings?.closed ?? null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  // What was carried over is only for looking at: until this visit has read again what an action goes by (the account,
  // its holdings, its orders), anything that sends an order or moves money waits for it. That's a moment, a few
  // seconds at most, and the server checks every amount against the chain either way.
  const carried = useRef<Record<Part, boolean>>({ account: !!last, holdings: !!last?.holdings?.positions, orders: !!last?.orders });
  const caughtUp = useCallback(async (...parts: Part[]) => {
    for (let i = 0; i < 50 && parts.some((p) => carried.current[p]); i++) await new Promise((go) => setTimeout(go, 100));
  }, []);

  // The account: quick while it's being opened, slow once it's ready.
  const opening = account?.phase === "opening";
  useEffect(() => {
    if (b.status !== "ready") return;
    const k = seenKey(who, "pm:account");
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (visible()) {
        try {
          const r = await api<PmAccount>("/api/pm/account");
          if (!stop) { setAccount(r); setAccountError(null); keep(k, r); carried.current.account = false; }
        } catch (e) {
          if (!stop && !(e instanceof ApiError && e.kind === "restarting")) setAccountError(e instanceof Error ? e.message : "Couldn't read your Polymarket account.");
        }
      }
      if (!stop) t = setTimeout(read, opening ? 2_500 : 15_000);
    };
    void read();
    return () => { stop = true; clearTimeout(t); };
  }, [b.status, who, api, opening, tick]);

  // Holdings, activity and finished bets, straight from Polymarket's data service, by the account's public address:
  // every 12 seconds, and every 2 for half a minute after a trade, so what it did shows as soon as the service has it.
  const wallet = account?.wallet ?? null;
  const fastUntil = useRef(0);
  useEffect(() => {
    if (!wallet) { setPositions(null); setActivity(null); setClosed(null); return; }
    const k = seenKey(who, "pm:holdings", wallet);
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ctl = new AbortController();
    const read = async () => {
      if (visible()) {
        const [p, a, c] = await Promise.allSettled([loadPositions(wallet, ctl.signal), loadActivity(wallet, ctl.signal), loadClosed(wallet, ctl.signal)]);
        if (stop) return;
        const shown: Holdings = { ...seen<Holdings>(k) };
        if (p.status === "fulfilled") { setPositions(p.value); shown.positions = p.value; carried.current.holdings = false; }
        if (a.status === "fulfilled") { setActivity(a.value); shown.activity = a.value; }
        if (c.status === "fulfilled") { setClosed(c.value); shown.closed = c.value; }
        keep(k, shown);
      }
      if (!stop) t = setTimeout(read, Date.now() < fastUntil.current ? 2_000 : 12_000);
    };
    void read();
    return () => { stop = true; clearTimeout(t); ctl.abort(); };
  }, [who, wallet, tick]);

  // Resting orders (signed reads, so through the server), while the account trades.
  const ready = account?.phase === "ready";
  useEffect(() => {
    if (!ready) { setOrders(null); return; }
    const k = seenKey(who, "pm:orders");
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (visible()) {
        try {
          const r = await api<{ orders: PmOrder[] }>("/api/pm/orders");
          if (!stop) { setOrders(r.orders); keep(k, r.orders); carried.current.orders = false; }
        } catch { /* the next read tries again */ }
      }
      if (!stop) t = setTimeout(read, 15_000);
    };
    void read();
    return () => { stop = true; clearTimeout(t); };
  }, [ready, who, api, tick]);

  // Money arriving or leaving through a move changes the balance: read again when one finishes.
  const doneMoves = b.moves.filter((m) => (m.kind === "pmdeposit" || m.kind === "pmwithdraw") && m.status === "done").length;
  const seenDone = useRef(doneMoves);
  useEffect(() => {
    if (doneMoves !== seenDone.current) { seenDone.current = doneMoves; refresh(); }
  }, [doneMoves, refresh]);

  const [openError, setOpenError] = useState<string | null>(null);
  const openAccount = useCallback(async () => {
    setOpenError(null);
    try {
      const r = await api<PmAccount>("/api/pm/account", { body: {} });
      setAccount(r);
      setAccountError(null);
    } catch (e) {
      setOpenError(e instanceof Error ? e.message : "Couldn't open it. Try again.");
      throw e;
    }
  }, [api]);
  // The account opens by itself (signing in starts it too): nobody has to press anything. If it can't, the account
  // card says why and keeps a button to try again.
  const autoOpen = useRef(false);
  useEffect(() => {
    if (account?.phase !== "new" || autoOpen.current) return;
    autoOpen.current = true;
    openAccount().catch(() => {});
  }, [account?.phase, openAccount]);

  const place = useCallback(async (ask: OrderAsk) => {
    await caughtUp("account", "holdings");
    const r = await api<OrderDone>("/api/pm/order", { body: ask });
    // Fills show up in Polymarket's data service a moment later: read it quickly until they do.
    fastUntil.current = Date.now() + 30_000;
    setTimeout(refresh, 1_000);
    return r;
  }, [api, caughtUp, refresh]);

  const cancel = useCallback(async (ids: string[]) => {
    await caughtUp("orders");
    await api("/api/pm/orders", { body: { cancel: ids } });
    setOrders((o) => (o ? o.filter((x) => !ids.includes(x.id)) : o));
    refresh();
  }, [api, caughtUp, refresh]);

  const collect = useCallback(async () => {
    await caughtUp("holdings");
    const r = await api<{ markets: number; done: boolean }>("/api/pm/collect", { body: {} });
    refresh();
    return r;
  }, [api, caughtUp, refresh]);

  const shares = useCallback(async (kind: "split" | "merge" | "convert", conditionId: string, tokenId: string, amount: string) => {
    await caughtUp("account", "holdings");
    const r = await api<{ done: boolean }>("/api/pm/shares", { body: { kind, conditionId, tokenId, amount } });
    refresh();
    setTimeout(refresh, 5_000);
    return r;
  }, [api, caughtUp, refresh]);

  const value = useMemo<Predictions>(() => ({
    account, accountError, openAccount, openError, positions, orders, activity, closed, refresh, place, cancel, collect, shares,
  }), [account, accountError, openAccount, openError, positions, orders, activity, closed, refresh, place, cancel, collect, shares]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
