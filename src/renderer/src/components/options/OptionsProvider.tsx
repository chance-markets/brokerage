"use client";

/**
 * Options, live: one socket to Derive (the door it opens to other sites) for the markets, this account's positions
 * and orders, and its trading; our server for what only the account may sign (its trading key, money in and out).
 * Before trading is on, the account is read from Derive's public margin view; after, from its own logged-in socket.
 *
 * Derive keeps its options in pools margined apart (ETH and BTC; HYPE; the alts; gold), and a subaccount trades in one
 * pool only. Here they're one account: money arrives home (the ETH and BTC pool), and a trade in another pool first
 * moves what it needs into that pool's own subaccount, opened the first time. It never leaves the account doing so.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useBunker } from "@/components/providers/BunkerProvider";
import { useToast, type ToastInput } from "@/components/providers/ToastProvider";
import { actionTypedData, inSeconds, orderAction, transferAction } from "@/lib/dv/action";
import { settlementKey, type DvHistory, type DvSettlementRow } from "@/lib/dv/history";
import { keyLogin, loadKey, newKey, type OptionsKey } from "@/lib/dv/key";
import { expiryDate, feeEstimate, maxFeePerContract, nameParts, readOption, readTicker, readUnderlyings, shortOf, snap, type DvOption, type DvTicker, type DvUnderlying } from "@/lib/dv/market";
import { CLOSE_LABEL, heldFor, overRoom, poolOf, POOL_OPEN_MIN, POOL_OPENING_FEE, readPortfolio, type DvOrder, type DvPlaced, type DvPool, type DvPortfolio, type DvSide } from "@/lib/dv/portfolio";
import { DeriveSocket, DvError } from "@/lib/dv/socket";
import { keep, seen, seenKey } from "@/lib/seen";
import { settledWords } from "./placed";

export type DvAccount = { opened: false } | { opened: true; owner: `0x${string}`; subaccountId: number | null };
/** needs-funds: no account until its first deposit. opening: that deposit is on its way. off: this browser can't trade yet. */
export type DvTrading = "checking" | "needs-funds" | "opening" | "off" | "turning-on" | "ready";

export type { DvOrder, DvPlaced, DvPool, DvPortfolio, DvPosition, DvSide, DvSub } from "@/lib/dv/portfolio";
/** One option's book: price levels and the size at each, best first on both sides. */
export interface DvBook { name: string; bids: [number, number][]; asks: [number, number][] }

export interface Options {
  account: DvAccount | null;
  accountError: string | null;
  live: "connecting" | "open" | "closed";
  /** Every underlying Derive lists options on, deepest first. */
  underlyings: DvUnderlying[];
  currency: string;
  setCurrency(c: string): void;
  /** Every live option of the currency, by expiry then strike. */
  options: DvOption[];
  expiries: number[];
  expiry: number | null;
  setExpiry(e: number): void;
  tickers: Map<string, DvTicker>;
  /** Whether `tickers` were read this visit: until they are, the chain shows the last ones seen, and nothing quotes. */
  priced: boolean;
  /** The picked option's book, live. */
  depth: DvBook | null;
  index: number | null;
  change24h: number | null;
  portfolio: DvPortfolio | null;
  pool(currency: string): DvPool | null;
  trading: DvTrading;
  tradingError: string | null;
  enable(): Promise<void>;
  /** The option the ticket is for: its side, the price a book level gave it (if one did), and when it was picked. */
  selected: { option: DvOption; side: DvSide; price?: number; at: number } | null;
  select(option: DvOption, side: DvSide, price?: number): void;
  /**
   * Place an order; resolves with what happened. `closes`: it only takes off what's held. At market Derive holds it to
   * that; a waiting one is marked as a close, so it never outlives what it closes (`trimmed`: closes that had to go).
   */
  place(o: { option: DvOption; side: DvSide; amount: string; price: string; type: "limit" | "market"; closes?: boolean }): Promise<DvPlaced>;
  /** Listen to one option's book; the returned function stops. */
  subscribeBook(name: string, fn: (book: DvBook) => void): () => void;
  cancel(o: DvOrder): Promise<void>;
  /** An option by name, from the chain on screen or asked of Derive (a position in another underlying). */
  optionNamed(name: string): Promise<DvOption | null>;
  /** Read the account again now (after a deposit lands). */
  refresh(): void;
  /** The account's past trades and expiries (null until read). */
  history: DvHistory | null;
  historyError: string | null;
}

const Ctx = createContext<Options | null>(null);

export function useOptions(): Options {
  const c = useContext(Ctx);
  if (!c) throw new Error("useOptions outside OptionsProvider");
  return c;
}

const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const NO_OPTIONS: DvOption[] = [];
const NO_TICKERS = new Map<string, DvTicker>();
const NO_UNDERLYINGS: DvUnderlying[] = [];
const CURRENCY_KEY = "bunker:options:currency";
/** Expiries this device has already told about, per account. */
const SEEN_KEY = (owner: string) => `bunker:options:settled:${owner.toLowerCase()}`;
/** Where Derive's markets were last seen (the same for every account): back on Options, they show at once while read again. */
const UNDERLYINGS_SEEN = seenKey("market", "dv:underlyings");
const chainSeen = (currency: string) => seenKey("market", "dv:chain", currency);
const pricesSeen = (book: string) => seenKey("market", "dv:prices", book);

/**
 * Tell about expiries this device hasn't told about yet: what each paid, or that it paid nothing. The first time on a
 * device only the last day's count as new (the rest are history already); after that, any from the last week.
 */
function tellSettled(owner: string, list: DvSettlementRow[], toast: (t: ToastInput) => void) {
  let seen: string[] | null = null;
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY(owner)) ?? "null") as unknown;
    if (Array.isArray(raw)) seen = raw.filter((x): x is string => typeof x === "string");
  } catch {}
  const told = new Set(seen ?? []);
  const now = Date.now() / 1000;
  const fresh = list.filter((x) => !told.has(settlementKey(x)) && now - x.expiry < (seen ? 7 : 1) * 86_400);
  try { localStorage.setItem(SEEN_KEY(owner), JSON.stringify([...new Set([...(seen ?? []), ...list.map(settlementKey)])].slice(-500))); } catch {}
  for (const x of fresh.slice(0, 3)) {
    const w = settledWords(x);
    toast({ who: "trader", pose: w.cheer ? "cheer" : "idle", title: w.title, body: w.body });
  }
}

/** Derive's refusals in words. */
function orderWords(e: unknown): string {
  if (e instanceof DvError) {
    if (e.code === 11000) return "There isn't enough free in your options account for that.";
    if (e.code === 11023) return "Fees moved. Try again.";
    if (e.code === 11024) return "That can only close what you hold.";
    if (e.code === -32000) return "Derive is busy. Try again in a moment.";
    if (e.code === -1) return "Derive didn't answer. Check your orders before trying again.";
    return e.message ? `Derive didn't take that. ${e.message}`.slice(0, 160) : "Derive didn't take that. Try again.";
  }
  return e instanceof Error ? e.message : "Couldn't reach Derive. Nothing was placed.";
}

type Raw = Record<string, unknown>;
const n = (v: unknown) => { const x = typeof v === "string" || typeof v === "number" ? Number(v) : NaN; return Number.isFinite(x) ? x : 0; };
/** A book as Derive's socket sends it (`[price, size]` strings), best first on both sides. */
function readBook(name: string, data: unknown): DvBook {
  const r = (data ?? {}) as Raw;
  const side = (rows: unknown, asc: boolean): [number, number][] => (Array.isArray(rows) ? rows : [])
    .map((l) => [n((l as unknown[])[0]), n((l as unknown[])[1])] as [number, number])
    .filter(([px, amt]) => px > 0 && amt > 0)
    .sort((a, z) => (asc ? a[0] - z[0] : z[0] - a[0]));
  return { name, bids: side(r.bids, false), asks: side(r.asks, true) };
}

export function OptionsProvider({ children }: { children: ReactNode }) {
  const b = useBunker();
  const toast = useToast();
  const { api } = b;
  const who = b.trading ?? b.wallet;

  // The account, read again whenever a move into or out of it finishes. Coming back, it shows as it was last time at
  // once; nothing trades on that until this visit's own read lands (`checked`).
  const [account, setAccount] = useState<DvAccount | null>(() => seen<DvAccount>(seenKey(who, "dv:account")) ?? null);
  const [checked, setChecked] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const settled = b.moves.filter((m) => (m.kind === "dvdeposit" || m.kind === "dvwithdraw") && m.status === "done").length;
  const opening = b.moves.some((m) => m.kind === "dvdeposit" && (m.status === "running" || m.status === "waiting"));
  useEffect(() => {
    if (b.status !== "ready") return;
    let dead = false;
    api<DvAccount>("/api/dv").then((a) => { if (!dead) { setAccount(a); setChecked(true); setAccountError(null); keep(seenKey(who, "dv:account"), a); } }, (e) => { if (!dead) setAccountError(e instanceof Error ? e.message : "Couldn't read your options account."); });
    return () => { dead = true; };
  }, [api, b.status, who, settled, tick]);
  const owner = account?.opened ? account.owner : null;
  const home = account?.opened ? account.subaccountId : null;

  // One socket for everything on this screen.
  const [socket, setSocket] = useState<DeriveSocket | null>(null);
  const [live, setLive] = useState<Options["live"]>("connecting");
  useEffect(() => {
    const s = new DeriveSocket();
    s.onStatus = setLive;
    setSocket(s);
    return () => s.close();
  }, []);

  // Every underlying with options, its pool and its day: one read for all of them, every half minute. Until this
  // visit's first lands they show as last seen; only this visit's own (`freshUnderlyings`) ever prices or opens a pool.
  const [freshUnderlyings, setUnderlyings] = useState<DvUnderlying[] | null>(null);
  useEffect(() => {
    if (!socket) return;
    let dead = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const list = readUnderlyings(await socket.call<unknown>("public/get_all_currencies", {}));
        if (!dead && list.length) { setUnderlyings(list); keep(UNDERLYINGS_SEEN, list); }
      } catch { /* the next read tries again */ }
      if (!dead) t = setTimeout(read, 30_000);
    };
    void read();
    return () => { dead = true; clearTimeout(t); };
  }, [socket]);
  const underlyings = freshUnderlyings ?? seen<DvUnderlying[]>(UNDERLYINGS_SEEN) ?? NO_UNDERLYINGS;

  // The underlying looked at last, set before the first paint (the server, which can't know it, renders ETH); one
  // Derive no longer lists falls back to ETH once the list arrives.
  const [picked, setPicked] = useState("ETH");
  useLayoutEffect(() => {
    try { const v = localStorage.getItem(CURRENCY_KEY); if (v) setPicked(v); } catch {}
  }, []);
  const currency = underlyings.length && !underlyings.some((u) => u.currency === picked) ? "ETH" : picked;
  const setCurrency = useCallback((c: string) => { setPicked(c); try { localStorage.setItem(CURRENCY_KEY, c); } catch {} }, []);

  // The currency's options (new listings appear daily: read again every few minutes). Each read carries what it was
  // for, so a switch never shows the last currency's chain under the new one's name. Until one lands, the chain shows
  // as it was last seen, less what's expired since.
  const [listed, setListed] = useState<{ currency: string; list: DvOption[] } | null>(null);
  useEffect(() => {
    if (!socket) return;
    let dead = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const r = await socket.call<{ instruments?: Raw[] }>("public/get_all_instruments", { instrument_type: "option", currency, expired: false, page_size: 1000 });
        const list = (r.instruments ?? []).map(readOption).filter((o): o is DvOption => !!o && o.active);
        list.sort((a, b) => a.expiry - b.expiry || a.strike - b.strike || Number(a.call) - Number(b.call));
        if (!dead) { setListed({ currency, list }); keep(chainSeen(currency), list); }
      } catch { /* the next read tries again */ }
      if (!dead) t = setTimeout(read, 5 * 60_000);
    };
    void read();
    return () => { dead = true; clearTimeout(t); };
  }, [socket, currency]);
  const options = listed?.currency === currency ? listed.list : seen<DvOption[]>(chainSeen(currency))?.filter((o) => o.expiry * 1000 > Date.now()) ?? NO_OPTIONS;

  const expiries = useMemo(() => [...new Set(options.map((o) => o.expiry))], [options]);
  const [expiryPick, setExpiry] = useState<number | null>(null);
  // Start on the first expiry at least two days out (a weekly, usually), and keep the pick only while it's listed.
  const expiry = expiryPick && expiries.includes(expiryPick) ? expiryPick : expiries.find((e) => e * 1000 - Date.now() > 2 * 86_400_000) ?? expiries[0] ?? null;

  // The expiry's tickers, every few seconds while the tab is visible. Until this visit's first read lands, the chain
  // shows the prices last seen for it; only this visit's own (`freshTickers`) ever quote or go into an order.
  const bookKey = expiry ? `${currency}:${expiry}` : "";
  const [book, setBook] = useState<{ key: string; tickers: Map<string, DvTicker> } | null>(null);
  useEffect(() => {
    if (!socket || !expiry) return;
    let dead = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const key = `${currency}:${expiry}`;
    const read = async () => {
      if (visible()) {
        try {
          const r = await socket.call<{ tickers?: Record<string, Raw> }>("public/get_tickers", { instrument_type: "option", currency, expiry_date: expiryDate(expiry) });
          const tickers = new Map(Object.entries(r.tickers ?? {}).map(([k, v]) => [k, readTicker(v)]));
          if (!dead) { setBook({ key, tickers }); keep(pricesSeen(key), tickers); }
        } catch { /* the next read tries again */ }
      }
      if (!dead) t = setTimeout(read, 4_000);
    };
    void read();
    return () => { dead = true; clearTimeout(t); };
  }, [socket, currency, expiry]);
  const freshTickers = book?.key === bookKey ? book.tickers : null;
  const tickers = freshTickers ?? (bookKey ? seen<Map<string, DvTicker>>(pricesSeen(bookKey)) : undefined) ?? NO_TICKERS;

  const under = underlyings.find((u) => u.currency === currency) ?? null;
  const firstIndex = [...tickers.values()].find((x) => x.index)?.index ?? null;
  const index = firstIndex ?? under?.price ?? null;
  const change24h = under?.open && index ? ((index - under.open) / under.open) * 100 : null;

  // This browser's key, and whether Derive takes its login.
  const [key, setKey] = useState<OptionsKey | null>(null);
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);
  const [turningOn, setTurningOn] = useState(false);
  const [tradingError, setTradingError] = useState<string | null>(null);
  useEffect(() => {
    setKey(null);
    setLoggedIn(null);
    if (!socket || !owner || !home) return;
    let dead = false;
    (async () => {
      const k = await loadKey(owner);
      // A key with under a day left is renewed rather than used.
      if (!k || k.expiry < Date.now() / 1000 + 86_400) { if (!dead) setLoggedIn(false); return; }
      try {
        await socket.setLogin(await keyLogin(owner, k));
        if (!dead) { setKey(k); setLoggedIn(true); }
      } catch {
        if (!dead) setLoggedIn(false);
      }
    })();
    return () => { dead = true; };
  }, [socket, owner, home]);

  const enable = useCallback(async () => {
    if (!socket || !owner || !checked || turningOn) return;
    setTurningOn(true);
    setTradingError(null);
    try {
      const k = await newKey(owner, async (address, expiry) => { await api("/api/dv/key", { body: { key: address, expiry } }); });
      await socket.setLogin(await keyLogin(owner, k));
      setKey(k);
      setLoggedIn(true);
    } catch (e) {
      setTradingError(e instanceof Error ? e.message : "Couldn't turn trading on. Try again.");
    } finally {
      setTurningOn(false);
    }
  }, [socket, owner, checked, api, turningOn]);

  // The account across its pools: its own socket once logged in (with live orders), Derive's public margin view before.
  // It waits to know which, so one view never gives way to the other on screen, and a new read never blanks the last.
  // Coming back, it shows as it was last time at once; only this visit's own reads (`freshPortfolio`) ever trade.
  const portfolioSeen = seenKey(who, "dv:portfolio");
  const [got, setGot] = useState<{ owner: string; p: DvPortfolio } | null>(null);
  const freshPortfolio = got && got.owner === owner ? got.p : null;
  const portfolio = freshPortfolio ?? seen<DvPortfolio>(portfolioSeen) ?? null;
  useEffect(() => { if (freshPortfolio) keep(portfolioSeen, freshPortfolio); }, [freshPortfolio, portfolioSeen]);
  const readNow = useRef<() => void>(() => {});
  const readAll = useCallback(async (s: DeriveSocket, wallet: string, withOrders: boolean): Promise<DvPortfolio> => {
    if (withOrders) return readPortfolio(await s.call<unknown>("private/get_all_portfolios", { wallet }), true);
    const r = await s.call<{ subaccount_ids?: number[] }>("public/get_subaccounts", { wallet });
    const ids = (r.subaccount_ids ?? []).filter((x) => Number.isSafeInteger(x) && x > 0);
    return readPortfolio(await Promise.all(ids.map((id) => s.call<Raw>("public/margin_watch", { subaccount_id: id }).then((w) => ({ ...w, subaccount_id: id })))), false);
  }, []);
  useEffect(() => {
    if (!socket || !owner || !home || loggedIn === null) return;
    let dead = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    // The first read goes even while the tab is out of view: trading waits for it.
    const read = async (first?: boolean) => {
      clearTimeout(t);
      if (first || visible()) {
        try {
          const p = await readAll(socket, owner, loggedIn);
          if (!dead) { setGot({ owner, p }); if (loggedIn) sweep.current(p); }
        } catch { /* the next read tries again */ }
      }
      if (!dead) t = setTimeout(read, loggedIn ? 15_000 : 10_000);
    };
    readNow.current = () => { clearTimeout(t); t = setTimeout(read, 300); };
    void read(true);
    return () => { dead = true; clearTimeout(t); };
  }, [socket, owner, home, loggedIn, tick, readAll]);
  // Logged in: every order, fill or balance change in any pool reads the account again.
  const subIds = freshPortfolio?.subs.map((s) => s.id).join(",") ?? "";
  useEffect(() => {
    if (!socket || !loggedIn || !subIds) return;
    const stops = subIds.split(",").flatMap((id) => [`${id}.orders`, `${id}.trades`, `${id}.balances`].map((c) => socket.subscribe(c, () => readNow.current())));
    return () => stops.forEach((s) => s());
  }, [socket, loggedIn, subIds]);
  // The account as last read this visit, for an order to see what was held and waiting just before it went.
  const latest = useRef<DvPortfolio | null>(null);
  useEffect(() => { latest.current = freshPortfolio; }, [freshPortfolio]);

  // Nothing trades on what showed from last time: until this visit has read the account, its pools and Derive's
  // markets itself, it's still being checked, and the ticket's button waits as it does on a first visit.
  const trading: DvTrading = account === null ? "checking" : !account.opened ? (opening ? "opening" : "needs-funds") : !home ? "opening"
    : !checked || !freshPortfolio || !freshUnderlyings ? "checking" : turningOn ? "turning-on" : loggedIn === null ? "checking" : loggedIn ? "ready" : "off";

  // Closes left waiting must never add up to more than is held, or one would open the other way once what it closed
  // is gone (closed some other way). One found over on two reads a few seconds apart is cancelled, and said so.
  const sweep = useRef<(p: DvPortfolio) => void>(() => {});
  const suspects = useRef(new Map<string, number>());
  useEffect(() => {
    sweep.current = (p) => {
      if (!socket || !p.orders) return;
      const groups = new Map<string, DvOrder[]>();
      for (const x of p.orders) {
        if (x.label !== CLOSE_LABEL) continue;
        const k = `${x.sub}:${x.name}:${x.side}`;
        groups.set(k, [...(groups.get(k) ?? []), x]);
      }
      const over = [...groups.values()].flatMap((list) => overRoom(list, heldFor(p, list[0].sub, list[0].name, list[0].side)));
      const seen = suspects.current, now = Date.now();
      for (const id of [...seen.keys()]) if (!over.some((x) => x.id === id)) seen.delete(id);
      let fresh = false;
      for (const x of over) {
        const since = seen.get(x.id);
        if (since == null) { seen.set(x.id, now); fresh = true; continue; }
        if (now - since < 4_000) continue;
        seen.delete(x.id);
        socket.call("private/cancel", { subaccount_id: x.sub, order_id: x.id, instrument_name: x.name }).then(() => {
          toast({ who: "trader", title: "Close cancelled", body: `It was for more of the ${shortOf(x.name)} than you hold now.` });
          readNow.current();
        }, () => {});
      }
      if (fresh) setTimeout(() => readNow.current(), 5_000);
    };
  });

  // The account's past (trades and expiries), from our server: read when the screen opens, and again when what's held
  // changes (a fill, or an expiry Derive has settled). An expiry that's just gone and isn't in it yet is asked again.
  // Coming back, it shows as it was last time while it's read.
  const historySeen = seenKey(who, "dv:history");
  const [history, setHistory] = useState<DvHistory | null>(() => seen<DvHistory>(historySeen) ?? null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyTick, setHistoryTick] = useState(0);
  const heldKey = freshPortfolio ? freshPortfolio.positions.map((x) => `${x.sub}:${x.name}:${x.amount}`).sort().join("|") : null;
  const expiredHeld = useRef(new Set<string>());
  const retries = useRef(0);
  useEffect(() => {
    for (const x of freshPortfolio?.positions ?? []) {
      const at = nameParts(x.name)?.at;
      if (at && at * 1000 <= Date.now()) expiredHeld.current.add(settlementKey(x));
    }
  }, [freshPortfolio]);
  useEffect(() => {
    if (!owner || heldKey == null) return;
    let dead = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    const t = setTimeout(() => {
      api<DvHistory>("/api/dv/history").then((h) => {
        if (dead) return;
        setHistory(h);
        setHistoryError(null);
        keep(historySeen, h);
        tellSettled(owner, h.settlements, toast);
        const done = new Set(h.settlements.map(settlementKey));
        const held = new Set((latest.current?.positions ?? []).map((x) => settlementKey(x)));
        const waiting = [...expiredHeld.current].filter((k) => !done.has(k) && !held.has(k));
        for (const k of [...expiredHeld.current]) if (done.has(k)) expiredHeld.current.delete(k);
        if (waiting.length && retries.current < 6) { retries.current += 1; again = setTimeout(() => setHistoryTick((n) => n + 1), 20_000); }
        else retries.current = 0;
      }, (e) => { if (!dead) setHistoryError(e instanceof Error ? e.message : "Couldn't read your history."); });
    }, 800);
    return () => { dead = true; clearTimeout(t); clearTimeout(again); };
  }, [api, owner, heldKey, historyTick, toast, historySeen]);

  const pool = useCallback((c: string): DvPool | null => poolOf(underlyings.find((x) => x.currency === c), home, portfolio), [underlyings, home, portfolio]);

  const [selected, setSelected] = useState<Options["selected"]>(null);
  const picks = useRef(0);
  const select = useCallback((option: DvOption, side: DvSide, price?: number) => setSelected({ option, side, price, at: ++picks.current }), []);

  // The picked option's book, from Derive's public socket: every level at the option's own tick, as it changes.
  const pickedName = selected?.option.name ?? null;
  const [levels, setLevels] = useState<DvBook | null>(null);
  const subscribeBook = useCallback((name: string, fn: (book: DvBook) => void) => {
    if (!socket) return () => {};
    return socket.subscribe(`orderbook.${name}.1.20`, (d) => fn(readBook(name, d)));
  }, [socket]);
  useEffect(() => (pickedName ? subscribeBook(pickedName, setLevels) : undefined), [subscribeBook, pickedName]);
  const depth = levels?.name === pickedName ? levels : null;
  // Nothing picked (or a pick from another currency or expiry): the call nearest the money, once the price is known.
  useEffect(() => {
    if (!expiry || !options.length || !index) return;
    if (selected && selected.option.currency === currency && selected.option.expiry === expiry) return;
    const at = options.filter((o) => o.expiry === expiry && o.call);
    if (!at.length) return;
    const near = at.reduce((x, y) => (Math.abs(y.strike - index) < Math.abs(x.strike - index) ? y : x));
    setSelected({ option: near, side: selected?.side ?? "buy", at: ++picks.current });
  }, [expiry, options, currency, index, selected]);

  /**
   * Move `amount` (USDC) from home into a pool: into its subaccount, or into a new one the first time (Derive takes
   * its opening fee then). Signed by this browser's key, which may only move money between the account's own
   * subaccounts. Resolves once the money shows there, with the pool's subaccount and the account as it is now.
   */
  const moveIn = useCallback(async (p: DvPool, amount: number): Promise<{ sub: number; now: DvPortfolio }> => {
    if (!socket || !owner || !home || !key) throw new Error("Turn trading on first.");
    const cents = Math.ceil(amount * 100) / 100;
    if (cents > p.homeFree + 1e-9) throw new Error("There isn't enough free in your options account for that.");
    const before = p.sub ? (await readAll(socket, owner, true)).subs.find((s) => s.id === p.sub)?.usdc ?? 0 : 0;
    const a = transferAction({
      owner, signer: key.account.address, subaccountId: home, toSubaccountId: p.sub ?? 0, newManager: p.sub ? 0 : p.manager,
      amount: cents.toFixed(2), maxFeeUsd: p.sub ? "0" : String(POOL_OPENING_FEE), expiry: inSeconds(600),
    });
    try {
      await socket.call("private/transfer_spot", a.wire(await key.account.signTypedData(actionTypedData(a.message))));
    } catch (e) {
      // A lost answer may still have gone: the wait below tells. A refusal didn't.
      if (!(e instanceof DvError && e.code === -1)) throw new Error(orderWords(e));
    }
    const want = p.sub ? before + cents - 0.001 : cents - POOL_OPENING_FEE - 0.011;
    for (let i = 0; i < 30; i++) {
      await sleep(1_000);
      const pf = await readAll(socket, owner, true).catch(() => null);
      const s = pf?.subs.filter((x) => (p.sub ? x.id === p.sub : x.universe === p.universe && x.id !== home)).sort((x, z) => z.usdc - x.usdc)[0];
      if (pf && s && s.usdc >= want) {
        setGot({ owner, p: pf });
        return { sub: s.id, now: pf };
      }
    }
    throw new Error("Your money is still moving inside Options. Try again in a moment.");
  }, [socket, owner, home, key, readAll]);

  const place = useCallback<Options["place"]>(async ({ option: shown, side, amount, price, type, closes }) => {
    if (!socket || !owner || !home || !key || !checked) throw new Error("Turn trading on first.");
    // An order goes only by what this visit read itself, never by what showed from last time: the option as Derive
    // lists it now, then its own book and price, even for one of another underlying than the one on screen (closing).
    const option = listed?.list.find((x) => x.name === shown.name)
      ?? await socket.call<Raw>("public/get_instrument", { instrument_name: shown.name }).then(readOption).catch(() => null);
    if (!option) throw new Error("Waiting for Derive's markets. Try again in a moment.");
    const t = freshTickers?.get(option.name) ?? readTicker(await socket.call<Raw>("public/get_ticker", { instrument_name: option.name }));
    const idx = t.index ?? freshUnderlyings?.find((u) => u.currency === option.currency)?.price ?? null;
    if (!idx) throw new Error("Waiting for a price. Try again in a moment.");
    const amt = snap(Number(amount), option.step);
    if (Number(amt) < option.minAmount) throw new Error(`The smallest order is ${option.minAmount.toLocaleString("en-US")} ${option.currency}.`);
    const band = side === "buy" ? t.maxPrice : t.minPrice;
    const limit = type === "market"
      ? (band ? snap(band, option.tick, side === "sell") : "0")
      : snap(Number(price), option.tick, side === "sell");
    if (!(Number(limit) > 0)) throw new Error("Enter a price.");

    // The pool it trades in. Away from home, it gets what this order needs first: a new pool opens with enough for a
    // buy, then Derive's own margin check says what the order still leaves short, and that much more moves in.
    const p = freshUnderlyings && freshPortfolio ? poolOf(freshUnderlyings.find((x) => x.currency === option.currency), home, freshPortfolio) : null;
    if (!p) throw new Error("Waiting for Derive's markets. Try again in a moment.");
    let sub = p.sub;
    if (!p.home && !closes) {
      const premium = Number(amt) * Number(limit), fee = feeEstimate(option, idx, Number(limit), Number(amt));
      let homeFree = p.homeFree;
      if (!sub) {
        const opened = await moveIn(p, Math.max(POOL_OPEN_MIN, (side === "buy" ? premium + fee : 0) * 1.02 + POOL_OPENING_FEE + 0.1));
        sub = opened.sub;
        homeFree = opened.now.subs.find((s) => s.id === home)?.free ?? 0;
      }
      const m = await socket.call<{ post_initial_margin?: string }>("private/get_margin", {
        subaccount_id: sub,
        simulated_position_changes: [{ instrument_name: option.name, amount: side === "buy" ? amt : `-${amt}` }],
        simulated_collateral_changes: [{ asset_name: "USDC", amount: (side === "buy" ? -(premium + fee) : premium - fee).toFixed(6) }],
      });
      const short = -n(m.post_initial_margin);
      if (short > 0) sub = (await moveIn({ ...p, sub, homeFree }, short * 1.02 + 0.1)).sub;
    }
    if (!sub) throw new Error("Nothing of this option is in your account to close.");
    // What was held and waiting just before it goes, for tidying up after a close at market.
    const before = latest.current;

    const now = Math.floor(Date.now() / 1000);
    const rests = type === "limit";
    const expiry = BigInt(rests ? Math.min(now + 30 * 86_400, key.expiry - 3600) : now + 60);
    const a = orderAction({
      owner, signer: key.account.address, subaccountId: sub, instrument: { instrument_name: option.name, base_asset_address: option.asset, base_asset_sub_id: option.subId },
      direction: side, amount: amt, limitPrice: limit, maxFee: maxFeePerContract(option, idx, Number(limit), Number(amt)), expiry,
    });
    const signature = await key.account.signTypedData(actionTypedData(a.message));
    let r: { order?: Raw };
    try {
      // Derive holds only an order that doesn't wait to "only close"; one that waits carries the close mark instead.
      r = await socket.call<{ order?: Raw }>("private/order", a.wire(signature, rests ? "gtc" : "ioc", rests ? "limit" : "market", !!closes && !rests, closes && rests ? CLOSE_LABEL : undefined));
    } catch (e) {
      throw new Error(orderWords(e));
    } finally {
      readNow.current();
    }
    const o = r.order ?? {};
    const filled = n(o.filled_amount), avgPrice = n(o.average_price);
    const status = String(o.order_status ?? "");
    // A close at market leaves less held: closes still waiting may not add up to more than what's left.
    let trimmed = 0;
    if (closes && !rests && filled > 0 && before?.orders) {
      const waiting = before.orders.filter((x) => x.sub === sub && x.name === option.name && x.side === side && x.label === CLOSE_LABEL);
      const over = overRoom(waiting, Math.max(0, heldFor(before, sub, option.name, side) - filled));
      const gone = await Promise.all(over.map((x) => socket.call("private/cancel", { subaccount_id: x.sub, order_id: x.id, instrument_name: x.name }).then(() => true, () => false)));
      trimmed = gone.filter(Boolean).length;
      if (trimmed) readNow.current();
    }
    if (status === "filled") return { kind: "filled", filled, avgPrice, trimmed };
    if (status === "open") return filled > 0 ? { kind: "part", filled, avgPrice, rests: true, price: limit, trimmed } : { kind: "resting", price: limit };
    if (filled > 0) return { kind: "part", filled, avgPrice, rests: false, price: limit, trimmed };
    if (status === "cancelled") return { kind: "none" };
    throw new Error(`Derive didn't take that (${String(o.cancel_reason ?? status)}).`);
  }, [socket, owner, home, key, checked, listed, freshTickers, freshUnderlyings, freshPortfolio, moveIn]);

  const cancel = useCallback(async (o: DvOrder) => {
    if (!socket) return;
    try {
      await socket.call("private/cancel", { subaccount_id: o.sub, order_id: o.id, instrument_name: o.name });
    } catch (e) {
      throw new Error(orderWords(e));
    } finally {
      readNow.current();
    }
  }, [socket]);

  const optionNamed = useCallback(async (name: string): Promise<DvOption | null> => {
    const here = options.find((x) => x.name === name);
    if (here || !socket) return here ?? null;
    try {
      return readOption(await socket.call<Raw>("public/get_instrument", { instrument_name: name }));
    } catch {
      return null;
    }
  }, [options, socket]);

  const refresh = useCallback(() => setTick((x) => x + 1), []);

  const priced = !!freshTickers;
  const value = useMemo<Options>(() => ({
    account, accountError, live, underlyings, currency, setCurrency, options, expiries, expiry, setExpiry, tickers, priced, depth, index, change24h, portfolio, pool,
    trading, tradingError, enable, selected, select, place, subscribeBook, cancel, optionNamed, refresh, history, historyError,
  }), [account, accountError, live, underlyings, currency, setCurrency, options, expiries, expiry, tickers, priced, depth, index, change24h, portfolio, pool, trading, tradingError, enable, selected, select, place, subscribeBook, cancel, optionNamed, refresh, history, historyError]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** One option's book, live while a screen asks for it (null until its first answer). */
export function useLiveBook(name: string | null): DvBook | null {
  const { subscribeBook } = useOptions();
  const [book, setBook] = useState<DvBook | null>(null);
  useEffect(() => (name ? subscribeBook(name, setBook) : undefined), [name, subscribeBook]);
  return book?.name === name ? book : null;
}
