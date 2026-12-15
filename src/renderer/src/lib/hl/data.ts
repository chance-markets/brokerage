/**
 * Hyperliquid perps data for the trade screen: /info reads, the one WebSocket, and the maths (price decimals, margin
 * tiers, liquidation price). Two perp dexes: the main one (Crypto) and XYZ's (Tradfi), HyperCore only. HL sends every
 * number as a decimal string; the parse helpers here turn its payloads into the contract types in ./types. Shapes are
 * as observed live (2026-09-25, Tradfi 2026-10-18), which differ from HL's docs in places (one candle per WS message,
 * no isSnapshot on live fills, a `dex` on every message of a per-dex channel).
 */
import { TRADFI_DEX, type Address, type Candle, type ChartInterval, type PerpBook, type PerpDex, type PerpFill, type PerpMarket, type PerpOrder, type PerpPosition, type PerpTwap } from "./types";

export const HL_API = "https://api.hyperliquid.xyz";
export const HL_WS = "wss://api.hyperliquid.xyz/ws";

/* ── Hyperliquid's own shapes ─────────────────────────────── */

export interface HlUniverseEntry {
  name: string;
  szDecimals: number;
  maxLeverage: number;
  /** < 50: one tier at maxLeverage. 50..56: tiered, see marginTables. */
  marginTableId: number;
  isDelisted?: true;
  onlyIsolated?: true;
  marginMode?: "strictIsolated" | "noCross";
  /** Builder-deployed (Tradfi) only: the deployer's fee share, and growth mode (fees cut by 90%). */
  deployerFeeScale?: string;
  growthMode?: "enabled";
}
/** Hyperliquid's own words for a market (perpConciseAnnotations): Tradfi markets carry them. */
interface HlAnnotation { category?: string; displayName?: string; keywords?: string[] }
export interface HlMarginTier { lowerBound: string; maxLeverage: number }
export interface HlMeta {
  universe: HlUniverseEntry[];
  marginTables: [number, { description: string; marginTiers: HlMarginTier[] }][];
  collateralToken: number;
}
export interface HlAssetCtx {
  /** Current hourly rate. */
  funding: string;
  /** In coins, not USD. */
  openInterest: string;
  prevDayPx: string;
  dayNtlVlm: string;
  premium: string | null;
  oraclePx: string;
  markPx: string;
  /** Null when the book is empty. Can carry one more decimal than the tick: never send it as a price. */
  midPx: string | null;
  impactPxs: [string, string] | null;
}
export interface HlCandle { t: number; T: number; s: string; i: string; o: string; c: string; h: string; l: string; v: string; n: number }
export interface HlMarginSummary { accountValue: string; totalNtlPos: string; totalRawUsd: string; totalMarginUsed: string }
export interface HlPosition {
  coin: string;
  szi: string;
  entryPx: string;
  positionValue: string;
  unrealizedPnl: string;
  returnOnEquity: string;
  liquidationPx: string | null;
  leverage: { type: "cross"; value: number } | { type: "isolated"; value: number; rawUsd: string };
  marginUsed: string;
  /** Can be higher than today's universe maxLeverage on older positions. */
  maxLeverage: number;
  cumFunding: { allTime: string; sinceOpen: string; sinceChange: string };
}
export interface HlClearinghouseState {
  marginSummary: HlMarginSummary;
  crossMarginSummary: HlMarginSummary;
  crossMaintenanceMarginUsed: string;
  withdrawable: string;
  assetPositions: { type: "oneWay"; position: HlPosition }[];
  /** Server time, ms. */
  time: number;
}
/** frontendOpenOrders (REST) and the openOrders WS channel. */
export interface HlOrder {
  coin: string;
  side: "B" | "A";
  limitPx: string;
  sz: string;
  origSz: string;
  oid: number;
  timestamp: number;
  triggerCondition: string;
  isTrigger: boolean;
  triggerPx: string;
  isPositionTpsl: boolean;
  reduceOnly: boolean;
  orderType: string;
  tif: string | null;
  cloid: string | null;
}
export interface HlFill {
  coin: string;
  px: string;
  sz: string;
  side: "B" | "A";
  time: number;
  startPosition: string;
  dir: string;
  closedPnl: string;
  hash: string;
  oid: number;
  crossed: boolean;
  /** Includes any builder fee. Negative = maker rebate. */
  fee: string;
  tid: number;
  feeToken: string;
  cloid?: string;
}
export interface HlActiveAssetData {
  user: string;
  coin: string;
  leverage: { type: "cross" | "isolated"; value: number; rawUsd?: string };
  /** [long, short] in coins at the current leverage. */
  maxTradeSzs: [string, string];
  /** [long, short] margin in USD. */
  availableToTrade: [string, string];
  markPx: string;
}
export interface HlUserFees { userCrossRate: string; userAddRate: string; activeReferralDiscount?: string }
export interface HlSpotBalance { coin: string; token: number; total: string; hold: string }

/* ── /info ────────────────────────────────────────────────── */

/** POST /info. Calm errors: HL answers bad input with 422 text or 500 `null`, and over budget with 429 or `null`. */
export async function info<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(15_000);
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${HL_API}/info`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: !signal ? timeout : typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeout]) : signal,
    });
    text = await res.text();
  } catch (e) {
    if (signal?.aborted) throw e; // the caller cancelled: let them see the AbortError
    throw new Error("Couldn't reach Hyperliquid. Try again.");
  }
  if (res.status === 429) throw new Error("Hyperliquid is busy. Try again in a minute.");
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* plain-text error */ }
  if (!res.ok || json === null) throw new Error("Couldn't reach Hyperliquid. Try again.");
  return json as T;
}

const lower = (x: Address) => x.toLowerCase() as Address;
/** HL decimal string to a number, or null when it's missing or not a number. */
const num = (v: string | number | null | undefined): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* ── Markets ──────────────────────────────────────────────── */

/**
 * Price decimals under HL's tick rule: at most 5 significant figures and at most 6 - szDecimals decimals (integers are
 * always valid). Read from the digits, not log10, so 1000 and 0.001 don't land on the wrong side of a boundary.
 */
export function pxDecimals(px: string | number, szDecimals: number): number {
  const maxDec = Math.max(0, 6 - szDecimals);
  const p = Math.abs(Number(px));
  if (!(p > 0)) return maxDec;
  const [int, frac = ""] = p.toFixed(12).split(".");
  const intDigits = int === "0" ? -(frac.match(/^0*/)![0].length) : int.length; // 0.004465 -> -2, 84676 -> 5
  return Math.min(maxDec, Math.max(0, 5 - intDigits));
}

type Stats = Pick<PerpMarket, "markPx" | "midPx" | "prevDayPx" | "change24hPct" | "dayNtlVlm" | "openInterestUsd" | "fundingHourly" | "pxDecimals">;
/** 24h change and open interest use the mark price (HL has no change field; OI arrives in coins). */
function stats(c: HlAssetCtx | undefined, szDecimals: number): Stats {
  const markPx = num(c?.markPx), prevDayPx = num(c?.prevDayPx), oi = num(c?.openInterest);
  return {
    markPx,
    midPx: num(c?.midPx),
    prevDayPx,
    change24hPct: markPx !== null && prevDayPx ? ((markPx - prevDayPx) / prevDayPx) * 100 : null,
    dayNtlVlm: num(c?.dayNtlVlm),
    openInterestUsd: markPx !== null && oi !== null ? oi * markPx : null,
    fundingHourly: num(c?.funding),
    pxDecimals: markPx ? pxDecimals(c!.markPx, szDecimals) : Math.max(0, 6 - szDecimals),
  };
}

/** A coin without its dex ("xyz:MU" -> "MU"): a Tradfi market's name when Hyperliquid gives none. */
export const bareCoin = (coin: string) => coin.slice(coin.indexOf(":") + 1);

/**
 * A Tradfi market's fee as a multiple of the account's own rate, by HL's formula (Trading > Fees): XYZ's fee share
 * doubles it at a share of 1, and growth mode takes 90% off. USDC isn't an aligned quote asset, so no discount there.
 */
export function tradfiFeeScale(u: Pick<HlUniverseEntry, "deployerFeeScale" | "growthMode">): number {
  const s = Number(u.deployerFeeScale ?? 1);
  const share = Number.isFinite(s) && s >= 0 ? (s < 1 ? s + 1 : s * 2) : 2;
  return share * (u.growthMode === "enabled" ? 0.1 : 1);
}

export interface Markets {
  /** Each dex's meta (its universe and margin tables). Tradfi's is null when XYZ's markets couldn't load. */
  metas: Record<PerpDex, HlMeta | null>;
  /** Live markets, Crypto then Tradfi, each in universe order. */
  markets: PerpMarket[];
  /** Every market, delisted included: asset ids for closing or cancelling on a market that has since gone. */
  universe: PerpMarket[];
  /** Exact coin names of the live markets: the only coins the socket may subscribe to. */
  names: Set<string>;
}

function readMeta(r: unknown): { meta: HlMeta; ctxs: HlAssetCtx[] } {
  const [meta, ctxs] = Array.isArray(r) ? (r as [HlMeta, HlAssetCtx[]]) : [];
  if (!Array.isArray(meta?.universe) || !Array.isArray(ctxs) || ctxs.length !== meta.universe.length) {
    throw new Error("Hyperliquid sent markets we can't read.");
  }
  return { meta, ctxs };
}

/** One dex's universe as markets (delisted included), with ids from `base` and names from HL's annotations. */
function marketsOf(dex: PerpDex, meta: HlMeta, ctxs: HlAssetCtx[], base: number, notes?: Map<string, HlAnnotation>): { m: PerpMarket; live: boolean }[] {
  return meta.universe.map((u, index) => {
    const note = notes?.get(u.name);
    const keywords = Array.isArray(note?.keywords) ? note.keywords.filter((k): k is string => typeof k === "string").slice(0, 8) : [];
    return {
      m: {
        coin: u.name,
        name: (typeof note?.displayName === "string" && note.displayName.trim()) || bareCoin(u.name),
        dex,
        asset: base + index,
        index,
        szDecimals: u.szDecimals,
        maxLeverage: u.maxLeverage,
        onlyIsolated: !!u.onlyIsolated || u.marginMode === "strictIsolated" || u.marginMode === "noCross",
        marginTableId: u.marginTableId,
        feeScale: dex ? tradfiFeeScale(u) : 1,
        keywords,
        ...stats(ctxs[index], u.szDecimals),
      },
      // Main-dex names never contain ":" (that's a builder-deployed dex's).
      live: !u.isDelisted && (!!dex || !u.name.includes(":")),
    };
  });
}

/** Where XYZ's dex sits (its asset ids start at 100000 + index x 10000) and its markets' names, read once. */
let tradfiInfo: { base: number; notes: Map<string, HlAnnotation> } | null = null;
async function tradfiBase(signal?: AbortSignal): Promise<{ base: number; notes: Map<string, HlAnnotation> }> {
  if (tradfiInfo) return tradfiInfo;
  const [dexs, notes] = await Promise.all([
    info<({ name?: string } | null)[]>({ type: "perpDexs" }, signal),
    info<[string, HlAnnotation][]>({ type: "perpConciseAnnotations" }, signal).catch(() => null),
  ]);
  const i = Array.isArray(dexs) ? dexs.findIndex((d) => d?.name === TRADFI_DEX) : -1;
  if (i < 1) throw new Error("XYZ's markets aren't listed.");
  const named = Array.isArray(notes) ? notes.filter((n): n is [string, HlAnnotation] => Array.isArray(n) && typeof n[0] === "string" && !!n[1]) : [];
  const out = { base: 100_000 + i * 10_000, notes: new Map(named) };
  if (named.length) tradfiInfo = out; // without names, ask again next time
  return out;
}

/**
 * metaAndAssetCtxs for both dexes (weight 20 each; the dex list and names are read once). Asset ids index the FULL
 * universe, delisted included, so filter after indexing. Tradfi is XYZ's dex: Crypto never waits on it or fails with it.
 */
export async function loadMarkets(signal?: AbortSignal): Promise<Markets> {
  const loadTradfi = async () => {
    const [r, t] = await Promise.all([info<unknown>({ type: "metaAndAssetCtxs", dex: TRADFI_DEX }, signal), tradfiBase(signal)]);
    const { meta, ctxs } = readMeta(r);
    return { meta, all: marketsOf(TRADFI_DEX, meta, ctxs, t.base, t.notes) };
  };
  const [main, tradfi] = await Promise.all([info<unknown>({ type: "metaAndAssetCtxs" }, signal).then(readMeta), loadTradfi().catch(() => null)]);
  const all = [...marketsOf("", main.meta, main.ctxs, 0), ...(tradfi?.all ?? [])];
  const markets = all.filter((x) => x.live).map((x) => x.m);
  return { metas: { "": main.meta, xyz: tradfi?.meta ?? null }, markets, universe: all.map((x) => x.m), names: new Set(markets.map((m) => m.coin)) };
}

/** Apply index-aligned ctxs for one dex (the assetCtxs WS push, or a metaAndAssetCtxs poll) to the market list. */
export function withCtxs(markets: PerpMarket[], ctxs: HlAssetCtx[], dex: PerpDex = ""): PerpMarket[] {
  if (!Array.isArray(ctxs)) return markets;
  return markets.map((m) => (m.dex === dex && ctxs[m.index] ? { ...m, ...stats(ctxs[m.index], m.szDecimals) } : m));
}

/** Apply allMids (a flat map that also holds spot "@N" and outcome "#N" keys; only our coins are read). */
export function withMids(markets: PerpMarket[], mids: Record<string, string>): PerpMarket[] {
  if (!mids || typeof mids !== "object") return markets;
  return markets.map((m) => {
    const mid = num(mids[m.coin]);
    return mid === null || mid === m.midPx ? m : { ...m, midPx: mid };
  });
}

/** Busiest first. */
export const byVolume = (a: PerpMarket, b: PerpMarket) => (b.dayNtlVlm ?? 0) - (a.dayNtlVlm ?? 0);

/** What HL uses for a coin this account has never set: cross at min(20, max). */
export const defaultLeverage = (m: PerpMarket): { type: "cross" | "isolated"; value: number } => ({
  type: m.onlyIsolated ? "isolated" : "cross",
  value: Math.min(20, m.maxLeverage),
});

/** Next funding payment: HL pays on every hour. */
export const nextFundingMs = (now = Date.now()) => Math.ceil((now + 1) / 3_600_000) * 3_600_000;

/* ── Candles ──────────────────────────────────────────────── */

export const INTERVAL_MS: Record<ChartInterval, number> = {
  "1m": 60_000, "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000,
};

export const toCandle = (k: HlCandle): Candle => ({ time: k.t / 1000, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v });

/**
 * candleSnapshot, oldest first, up to now or strictly before a candle's open time (seconds).
 * HL keeps about 5,000 bars per interval, so asking further back returns fewer (or []).
 */
export async function loadCandles(coin: string, interval: ChartInterval, bars = 300, signal?: AbortSignal, before?: number): Promise<Candle[]> {
  const step = INTERVAL_MS[interval];
  if (!step) throw new Error("That chart interval isn't available.");
  const until = before == null ? Date.now() : before * 1000;
  const endTime = before == null ? until : until - 1;
  const rows = await info<HlCandle[]>({ type: "candleSnapshot", req: { coin, interval, startTime: until - bars * step, endTime } }, signal);
  if (!Array.isArray(rows)) throw new Error("Hyperliquid sent a chart we can't read.");
  return (before == null ? rows : rows.filter((row) => row.t < until)).map(toCandle);
}

/**
 * Merge one live candle (the WS sends one object per message, no history): same bucket replaces the last bar, a newer
 * one appends and flat-fills any quiet buckets in between, an older one is stale and ignored.
 */
export function mergeCandle(series: Candle[], bar: Candle, interval: ChartInterval): Candle[] {
  const last = series[series.length - 1];
  if (!last || bar.time > last.time) {
    const out = series.slice();
    const step = INTERVAL_MS[interval] / 1000;
    if (last) for (let t = last.time + step; t < bar.time; t += step) out.push({ time: t, open: last.close, high: last.close, low: last.close, close: last.close, volume: 0 });
    out.push(bar);
    return out;
  }
  if (bar.time === last.time) return [...series.slice(0, -1), bar];
  return series;
}

/* ── Order book ───────────────────────────────────────────── */

export interface HlBookLevel { px: string; sz: string; n: number }

/** The l2Book channel (up to 20 levels a side, the whole book each time): bids first, then asks, best first. */
export function parseBook(d: { coin?: string; levels?: unknown }): PerpBook | null {
  const [bids, asks] = Array.isArray(d?.levels) ? (d.levels as HlBookLevel[][]) : [];
  if (typeof d?.coin !== "string" || !Array.isArray(bids) || !Array.isArray(asks)) return null;
  const side = (rows: HlBookLevel[]) => rows.flatMap((l): [number, number][] => {
    const px = num(l?.px), sz = num(l?.sz);
    return px !== null && sz !== null && px > 0 && sz > 0 ? [[px, sz]] : [];
  });
  return { coin: d.coin, bids: side(bids), asks: side(asks) };
}

/* ── Margin tiers and liquidation ─────────────────────────── */

export interface MaintTier { lowerBound: number; mmr: number; deduction: number }

/**
 * Maintenance tiers (HL "Margin tiers"): mmr = 1 / (2 x tier max leverage), margin = notional x mmr - deduction.
 * Tables below 50 are one tier: pass the POSITION's maxLeverage for an open position (older positions keep a higher
 * one after HL cuts leverage), the market's for a new one.
 */
export function maintTiers(meta: HlMeta | null | undefined, marginTableId: number, maxLeverage: number): MaintTier[] {
  const table = meta?.marginTables?.find(([id]) => id === marginTableId)?.[1];
  if (!table?.marginTiers?.length) return [{ lowerBound: 0, mmr: 1 / (2 * maxLeverage), deduction: 0 }];
  let deduction = 0, prev = 0;
  return table.marginTiers.map((t, i) => {
    const mmr = 1 / (2 * t.maxLeverage);
    if (i > 0) deduction += +t.lowerBound * (mmr - prev);
    prev = mmr;
    return { lowerBound: +t.lowerBound, mmr, deduction };
  });
}
const tierAt = (tiers: MaintTier[], ntl: number) => tiers.reduce((a, t) => (ntl >= t.lowerBound ? t : a), tiers[0]);
export const maintenanceMargin = (tiers: MaintTier[], ntl: number) => { const t = tierAt(tiers, ntl); return ntl * t.mmr - t.deduction; };

/**
 * Solve equity(P) = otherMM + |szi| x P x mmr - deduction, where equity(P) = e0 + szi x P, with the tier picked by the
 * notional AT P (HL's rule). Null when there's no positive price, as HL reports it.
 */
export function solveLiquidationPx(e0: number, otherMM: number, szi: number, tiers: MaintTier[]): number | null {
  const abs = Math.abs(szi);
  if (!abs || !Number.isFinite(e0) || !Number.isFinite(otherMM)) return null;
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i], next = tiers[i + 1]?.lowerBound ?? Infinity;
    const p = (otherMM - t.deduction - e0) / (szi - abs * t.mmr);
    if (p > 0 && Number.isFinite(p) && abs * p >= t.lowerBound && abs * p < next) return p;
  }
  return null;
}

/**
 * Liquidation price of an open position, for when HL's own is missing. HL's value is the one to show: this matched
 * it on 54 of 55 live positions; the miss was a unified account, where HL says null because the margin sits in spot.
 */
export function liquidationPx(p: HlPosition, s: HlClearinghouseState, meta: HlMeta | null, marginTableId: number): number | null {
  const szi = +p.szi, abs = Math.abs(szi);
  if (!abs) return null;
  const mark = +p.positionValue / abs;
  const tiers = maintTiers(meta, marginTableId, p.maxLeverage);
  if (p.leverage.type === "isolated") return solveLiquidationPx(+p.leverage.rawUsd, 0, szi, tiers);
  const e0 = +s.crossMarginSummary.accountValue - szi * mark;
  const otherMM = +s.crossMaintenanceMarginUsed - maintenanceMargin(tiers, +p.positionValue);
  return solveLiquidationPx(e0, otherMM, szi, tiers);
}

/* ── Account ──────────────────────────────────────────────── */

/** The clearinghouse part of PerpAccount, plus the cross numbers the liquidation estimate needs. */
export interface AccountState {
  accountValue: number;
  marginUsed: number;
  withdrawable: number;
  unrealizedPnl: number;
  positions: PerpPosition[];
  crossAccountValue: number;
  crossMaintenanceUsed: number;
  /** HL server time of this snapshot, ms (feed trade.noteServerTime). */
  time: number;
}

export function toPosition(p: HlPosition): PerpPosition {
  const szi = Number(p.szi), size = Math.abs(szi);
  return {
    coin: p.coin,
    side: szi < 0 ? "short" : "long",
    szi: p.szi,
    size,
    entryPx: +p.entryPx,
    markPx: size ? +p.positionValue / size : null,
    positionValue: +p.positionValue,
    unrealizedPnl: +p.unrealizedPnl,
    returnOnEquity: +p.returnOnEquity,
    liquidationPx: num(p.liquidationPx),
    leverage: { type: p.leverage.type, value: p.leverage.value },
    marginUsed: +p.marginUsed,
  };
}

/** USDC in spot, where unified and portfolio-margin accounts keep their money. */
export function spotUsdc(balances: HlSpotBalance[] | null | undefined): { total: number; hold: number } | null {
  const b = Array.isArray(balances) ? balances.find((x) => x.coin === "USDC") : undefined;
  return b ? { total: num(b.total) ?? 0, hold: num(b.hold) ?? 0 } : null;
}
export const balancesInSpot = (mode: string) => mode === "unifiedAccount" || mode === "portfolioMargin";

/**
 * Each dex's clearinghouseState (REST, or WS data.clearinghouseState; Crypto's first) to the account numbers, with
 * every dex's positions. On one balance (unified and portfolio-margin accounts) a dex's own summary isn't meaningful
 * (HL docs): pass the spot USDC and it becomes the value and what's free, the same rule hlAccount() uses for the
 * bridge. It also backs every cross trade on every dex, less what isolated trades hold: HL's own unified account
 * ratio, which reproduced its liquidation prices on live unified accounts (11 of 12, 2026-10-18).
 */
export function parseState(states: HlClearinghouseState[], spot?: { total: number; hold: number } | null): AccountState {
  const main = states[0];
  if (!main || states.some((s) => !s?.marginSummary || !Array.isArray(s.assetPositions))) throw new Error("Hyperliquid sent an account we can't read.");
  const positions = states.flatMap((s) => s.assetPositions.map((a) => a.position).filter((p) => p && Number(p.szi) !== 0).map(toPosition));
  const sum = (f: (s: HlClearinghouseState) => string | undefined) => states.reduce((t, s) => t + (num(f(s)) ?? 0), 0);
  const isolated = positions.filter((p) => p.leverage.type === "isolated").reduce((t, p) => t + p.marginUsed, 0);
  return {
    accountValue: spot ? spot.total : num(main.marginSummary.accountValue) ?? 0,
    withdrawable: spot ? Math.max(0, spot.total - spot.hold) : num(main.withdrawable) ?? 0,
    marginUsed: sum((s) => s.marginSummary.totalMarginUsed),
    unrealizedPnl: positions.reduce((t, p) => t + (Number.isFinite(p.unrealizedPnl) ? p.unrealizedPnl : 0), 0),
    positions,
    crossAccountValue: spot ? spot.total - isolated : num(main.crossMarginSummary?.accountValue) ?? 0,
    crossMaintenanceUsed: spot ? sum((s) => s.crossMaintenanceMarginUsed) : num(main.crossMaintenanceMarginUsed) ?? 0,
    time: Math.max(...states.map((s) => (typeof s.time === "number" ? s.time : 0))) || Date.now(),
  };
}

/** The dex a coin trades on: "xyz:MU" is XYZ's, a bare name the main dex's. */
export const dexOf = (coin: string): PerpDex => (coin.startsWith(TRADFI_DEX + ":") ? TRADFI_DEX : "");
/** Both dexes, Crypto first: the order every per-dex read and subscription goes in. */
export const DEXES: readonly PerpDex[] = ["", TRADFI_DEX];

/** Open orders, newest first. `names` drops anything that isn't a perp we list (the main dex's list carries spot too). */
export function parseOrders(rows: HlOrder[], names?: Set<string>): PerpOrder[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((o) => !names || names.has(o.coin))
    .map((o) => ({
      coin: o.coin,
      oid: o.oid,
      cloid: o.cloid ?? undefined,
      side: o.side === "B" ? "long" : "short",
      orderType: o.orderType,
      limitPx: +o.limitPx,
      size: +o.sz,
      origSize: +o.origSz,
      reduceOnly: !!o.reduceOnly,
      isTrigger: !!o.isTrigger,
      triggerPx: o.isTrigger ? num(o.triggerPx) : null,
      triggerCondition: o.isTrigger && o.triggerCondition && o.triggerCondition !== "N/A" ? o.triggerCondition : null,
      isPositionTpsl: !!o.isPositionTpsl,
      timestamp: o.timestamp,
    }) satisfies PerpOrder)
    .sort((a, b) => b.timestamp - a.timestamp);
}

/** One running TWAP as the twapStates stream sends it. */
export interface HlTwapState {
  coin: string;
  side: "B" | "A";
  sz: string;
  executedSz: string;
  executedNtl: string;
  minutes: number;
  reduceOnly: boolean;
  timestamp: number;
}

/** Running TWAPs on perps we list, newest first. Unreadable rows are dropped. */
export function parseTwaps(states: [number, HlTwapState][] | undefined, names?: Set<string>): PerpTwap[] {
  if (!Array.isArray(states)) return [];
  const out: PerpTwap[] = [];
  for (const row of states) {
    const [id, t] = Array.isArray(row) ? row : [];
    if (typeof id !== "number" || !t || (names && !names.has(t.coin))) continue;
    const size = num(t.sz);
    if (size == null) continue;
    out.push({
      id, coin: t.coin, side: t.side === "B" ? "long" : "short", size,
      executedSize: num(t.executedSz) ?? 0, executedUsd: num(t.executedNtl) ?? 0,
      minutes: t.minutes, reduceOnly: !!t.reduceOnly, startedAt: t.timestamp,
    });
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

/**
 * Fills, newest first. User-wide streams also carry spot ("@107") and other builder dexes' fills: pass `names` to keep
 * the Crypto and Tradfi perps we list. side is the fill's own side: "long" bought, "short" sold ("Close Long" is a sell).
 */
export function parseFills(rows: HlFill[], names?: Set<string>): PerpFill[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((f) => !names || names.has(f.coin))
    .map((f) => ({
      coin: f.coin,
      side: f.side === "B" ? "long" : "short",
      dir: f.dir,
      px: +f.px,
      size: +f.sz,
      fee: +f.fee,
      closedPnl: +f.closedPnl,
      startPosition: num(f.startPosition) ?? 0,
      time: f.time,
      hash: f.hash,
      oid: f.oid,
      tid: f.tid,
    }) satisfies PerpFill)
    .sort((a, b) => b.time - a.time || b.tid - a.tid);
}

/** Add live fills to what we have: dedupe on tid (the WS snapshot overlaps REST), newest first, capped. */
export function mergeFills(have: PerpFill[], incoming: PerpFill[], keep = 200): PerpFill[] {
  const seen = new Set<number>();
  return [...incoming, ...have]
    .filter((f) => (seen.has(f.tid) ? false : (seen.add(f.tid), true)))
    .sort((a, b) => b.time - a.time || b.tid - a.tid)
    .slice(0, keep);
}

/** HL's base rates when userFees can't be read: never show a fee lower than it could be. */
export const BASE_FEES = { takerFee: 0.00045, makerFee: 0.00015 };
export function parseFees(f: HlUserFees | null | undefined): { takerFee: number; makerFee: number } {
  const taker = num(f?.userCrossRate), maker = num(f?.userAddRate);
  return {
    takerFee: taker !== null && taker >= 0 ? taker : BASE_FEES.takerFee,
    makerFee: maker !== null ? maker : BASE_FEES.makerFee,
  };
}

export interface ActiveAsset {
  coin: string;
  leverage: { type: "cross" | "isolated"; value: number };
  /** Margin free for a new order, USD: [long, short]. Counts what a reducing order releases. */
  free: [number, number];
  /** Largest order in coins at this leverage: [long, short]. */
  maxSize: [number, number];
  markPx: number | null;
}
/** activeAssetData (REST, or its WS channel, ~5 s). The source for "Free $X" and this coin's current leverage. */
export function parseActiveAsset(d: HlActiveAssetData): ActiveAsset {
  return {
    coin: d.coin,
    leverage: { type: d.leverage?.type === "isolated" ? "isolated" : "cross", value: d.leverage?.value },
    free: [num(d.availableToTrade?.[0]) ?? 0, num(d.availableToTrade?.[1]) ?? 0],
    maxSize: [num(d.maxTradeSzs?.[0]) ?? 0, num(d.maxTradeSzs?.[1]) ?? 0],
    markPx: num(d.markPx),
  };
}

/* ── Account reads (REST) ─────────────────────────────────── */

/** "default", "disabled", "unifiedAccount", "portfolioMargin" or "dexAbstraction". Weight 20: once per session. */
export async function loadMode(x: Address, signal?: AbortSignal): Promise<string> {
  const m = await info<unknown>({ type: "userAbstraction", user: lower(x) }, signal);
  return typeof m === "string" ? m : "default";
}

/** One dex's clearinghouseState (weight 2). */
export const loadDexState = (x: Address, dex: PerpDex, signal?: AbortSignal) =>
  info<HlClearinghouseState>({ type: "clearinghouseState", user: lower(x), ...(dex ? { dex } : {}) }, signal);

/** Both dexes' clearinghouseState, plus spot USDC for unified and portfolio-margin accounts. */
export async function loadAccountState(x: Address, mode: string, signal?: AbortSignal): Promise<AccountState> {
  const [states, spot] = await Promise.all([
    Promise.all(DEXES.map((dex) => loadDexState(x, dex, signal))),
    balancesInSpot(mode) ? info<{ balances?: HlSpotBalance[] }>({ type: "spotClearinghouseState", user: lower(x) }, signal) : null,
  ]);
  return parseState(states, spot ? spotUsdc(spot.balances) ?? { total: 0, hold: 0 } : null);
}

/** frontendOpenOrders on both dexes (weight 20 each): has orderType, reduceOnly and trigger fields, unlike openOrders. */
export async function loadOpenOrders(x: Address, names?: Set<string>, signal?: AbortSignal): Promise<PerpOrder[]> {
  const rows = await Promise.all(DEXES.map((dex) => info<HlOrder[]>({ type: "frontendOpenOrders", user: lower(x), ...(dex ? { dex } : {}) }, signal)));
  return parseOrders(rows.flatMap((r) => (Array.isArray(r) ? r : [])), names);
}

/** Recent fills, newest first (at most 2,000; weight 20 + 1 per 20 rows). */
export async function loadFills(x: Address, names?: Set<string>, signal?: AbortSignal): Promise<PerpFill[]> {
  return parseFills(await info<HlFill[]>({ type: "userFills", user: lower(x) }, signal), names);
}

/** Fee rates (weight 20). Falls back to HL's base rates if the answer is unreadable. */
export async function loadFees(x: Address, signal?: AbortSignal): Promise<{ takerFee: number; makerFee: number }> {
  return parseFees(await info<HlUserFees>({ type: "userFees", user: lower(x) }, signal));
}

/** activeAssetData (weight 20). Prefer the WS channel while a coin is selected. */
export async function loadActiveAsset(x: Address, coin: string, signal?: AbortSignal): Promise<ActiveAsset> {
  return parseActiveAsset(await info<HlActiveAssetData>({ type: "activeAssetData", user: lower(x), coin }, signal));
}

/* ── One WebSocket for everything ─────────────────────────── */

export type WsSub = Record<string, unknown> & { type: string };
type Handler = (data: any) => void;
export type SocketStatus = "connecting" | "open" | "closed";

const PING_MS = 15_000;
/** Nothing at all (not even a pong) for this long: the socket is dead even if the browser still says it's open. */
const SILENT_MS = 30_000;
const HANDSHAKE_MS = 15_000;

const subKey = (s: WsSub) => JSON.stringify(Object.keys(s).sort().map((k) => [k, s[k]]));
const channelOf = (s: WsSub) => (s.type === "userEvents" ? "user" : s.type);

/**
 * The app's one socket to HL. Subscriptions are ref-counted per key (two screens can share one), resent on every
 * reopen, and every coin is checked against the live universe first: HL acks an unknown or wrong-case coin, then
 * drops the WHOLE socket ~1 s later. Backoff resets only after 10 s up, so a socket HL keeps killing can't burn
 * through its 30 new connections a minute per IP. A ping every 15 s beats the 60 s idle close and keeps a quiet socket
 * answering; one that stays silent for 30 s (a stalled server, a half-open connection after a network change) or never
 * finishes its handshake is dropped and reopened, so the reopen resync runs. orderUpdates and
 * userEvents have no snapshot: resync from REST whenever the status turns "open".
 */
export class HlSocket {
  private ws: WebSocket | null = null;
  private subs = new Map<string, { sub: WsSub; handlers: Set<Handler> }>();
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private watchTimer: ReturnType<typeof setInterval> | undefined;
  private handshakeTimer: ReturnType<typeof setTimeout> | undefined;
  private lastRx = 0;
  private retry = 0;
  private closed = true;
  status: SocketStatus = "closed";

  constructor(private coins: Set<string>, private readonly onStatus?: (s: SocketStatus) => void) {}

  /** Replace the valid coin set after the markets reload. Existing subscriptions stay. */
  setCoins(coins: Set<string>) { this.coins = coins; }
  isKnownCoin(coin: string) { return this.coins.has(coin); }

  connect() {
    if (!this.closed || typeof WebSocket === "undefined") return;
    this.closed = false;
    this.open();
  }

  private setStatus(s: SocketStatus) {
    if (this.status === s) return;
    this.status = s;
    this.onStatus?.(s);
  }

  private open() {
    this.setStatus("connecting");
    const ws = new WebSocket(HL_WS);
    this.ws = ws;
    clearTimeout(this.handshakeTimer);
    this.handshakeTimer = setTimeout(() => { if (ws.readyState !== 1) this.drop(ws); }, HANDSHAKE_MS);
    ws.onopen = () => {
      if (this.ws !== ws) return;
      clearTimeout(this.handshakeTimer);
      for (const { sub } of this.subs.values()) ws.send(JSON.stringify({ method: "subscribe", subscription: sub }));
      this.lastRx = Date.now();
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => ws.readyState === 1 && ws.send('{"method":"ping"}'), PING_MS);
      clearInterval(this.watchTimer);
      this.watchTimer = setInterval(() => { if (Date.now() - this.lastRx > SILENT_MS) this.drop(ws); }, 5_000);
      clearTimeout(this.stableTimer);
      this.stableTimer = setTimeout(() => { this.retry = 0; }, 10_000);
      this.setStatus("open");
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastRx = Date.now(); // any frame counts, pongs included
      let m: { channel?: string; data?: unknown };
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (!m?.channel || m.channel === "pong" || m.channel === "subscriptionResponse") return;
      if (m.channel === "error") { console.warn("Hyperliquid socket:", m.data); return; }
      for (const { sub, handlers } of [...this.subs.values()]) {
        if (channelOf(sub) !== m.channel || !this.matches(sub, m.data)) continue;
        for (const h of [...handlers]) {
          try { h(m.data); } catch (e) { console.error(e); } // one bad handler mustn't starve the others
        }
      }
    };
    ws.onclose = () => this.drop(ws);
  }

  /**
   * Let go of a socket that closed, went silent or never opened, and reopen with backoff. It's detached before it's
   * closed, so a half-open socket's slow close can't hold up the reconnect and its late onclose does nothing.
   */
  private drop(ws: WebSocket) {
    if (this.ws !== ws) return;
    this.ws = null;
    clearInterval(this.pingTimer); clearInterval(this.watchTimer); clearTimeout(this.stableTimer); clearTimeout(this.handshakeTimer);
    try { ws.close(); } catch { /* already closing */ }
    this.setStatus("closed");
    if (this.closed) return;
    const wait = Math.min(30_000, 1000 * 2 ** this.retry++) + Math.random() * 500;
    this.reconnectTimer = setTimeout(() => { if (!this.closed) this.open(); }, wait);
  }

  private matches(sub: WsSub, d: any): boolean {
    // Per-dex channels (assetCtxs, allMids, clearinghouseState, openOrders, twapStates) name their dex on every
    // message, "" for the main one: each subscription takes only its own dex's.
    if (typeof d?.dex === "string" || sub.dex !== undefined) {
      if ((typeof d?.dex === "string" ? d.dex : "") !== ((sub.dex as string | undefined) ?? "")) return false;
    }
    if (sub.coin !== undefined) {
      const coin = d?.coin ?? d?.s ?? (Array.isArray(d) ? d[0]?.coin : undefined);
      if (coin !== undefined && coin !== sub.coin) return false;
    }
    if (sub.interval !== undefined && d?.i !== undefined && d.i !== sub.interval) return false;
    if (sub.user !== undefined && d?.user !== undefined && String(d.user).toLowerCase() !== sub.user) return false;
    return true;
  }

  /** Returns an unsubscribe. Throws for a coin that isn't a live market (validate before calling). */
  subscribe(sub: WsSub, handler: Handler): () => void {
    if (typeof sub.coin === "string" && !this.coins.has(sub.coin)) throw new Error(`Unknown market ${sub.coin}`);
    const s: WsSub = typeof sub.user === "string" ? { ...sub, user: sub.user.toLowerCase() } : sub; // HL echoes users lowercase
    const k = subKey(s);
    let entry = this.subs.get(k);
    if (!entry) {
      entry = { sub: s, handlers: new Set() };
      this.subs.set(k, entry);
      if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ method: "subscribe", subscription: s }));
    }
    entry.handlers.add(handler);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const e = this.subs.get(k);
      if (!e || !e.handlers.delete(handler) || e.handlers.size) return;
      this.subs.delete(k);
      if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ method: "unsubscribe", subscription: e.sub }));
    };
  }

  close() {
    this.closed = true;
    clearTimeout(this.reconnectTimer); clearTimeout(this.stableTimer); clearInterval(this.pingTimer);
    clearInterval(this.watchTimer); clearTimeout(this.handshakeTimer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.setStatus("closed");
  }
}
