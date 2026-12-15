/**
 * Polymarket's public data for the Predictions screens, read straight from the browser where Polymarket allows it
 * (Gamma for events, the order book through Chance's CLOB proxy, the data service for price history and holdings),
 * and shaped into the types in ./types. Search isn't here: Polymarket's search answers only its own site, so the
 * server reads it (src/server/pm/feed.ts). Nothing here can move money.
 */
import { HISTORY, type HistoryRange } from "./chart";
import type { Tick } from "./crypto";
import type { PmActivity, PmClosed, PmEvent, PmMarket, PmPosition } from "./types";

export const GAMMA = "https://gamma-api.polymarket.com";
export const CLOB = "https://polymarket-clob-v2.pzp.money";
export const DATA = "https://data-api.polymarket.com";

/* ── Reading Polymarket's shapes ─────────────────────────────── */

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
/** Gamma sends some arrays as JSON strings (outcomes, prices, token ids) and polymarket.com sends them as arrays. */
const list = (v: unknown): unknown[] => {
  if (Array.isArray(v)) return v;
  if (typeof v !== "string") return [];
  try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; }
};
const num = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
/** Images only from Polymarket's own bucket. */
const image = (v: unknown): string | null => { const s = str(v); return s && /^https:\/\/polymarket-upload\.s3\.us-east-2\.amazonaws\.com\//.test(s) ? s : null; };

export function parseMarket(m: Raw, fallbackImage: string | null = null): PmMarket | null {
  // Polymarket's placeholder outcomes ("Party A", "Other") are inactive and unpriced until they're used: not shown.
  if (m.active === false || m.archived === true) return null;
  const version = m.version === "v2" ? "v2" : "v1";
  const ids = list(version === "v2" ? m.positionIds : m.clobTokenIds).map(String);
  const outcomes = list(m.outcomes).map(String);
  const conditionId = str(m.conditionId);
  if (ids.length !== 2 || outcomes.length !== 2 || !conditionId) return null;
  const prices = list(m.outcomePrices).map(num);
  return {
    id: String(m.id ?? conditionId),
    conditionId,
    slug: str(m.slug) ?? "",
    question: str(m.question) ?? "",
    label: str(m.groupItemTitle) ?? str(m.question) ?? "",
    outcomes: [outcomes[0], outcomes[1]],
    tokenIds: [ids[0], ids[1]],
    prices: [prices[0] ?? null, prices[1] ?? null],
    bestBid: num(m.bestBid),
    bestAsk: num(m.bestAsk),
    volume: num(m.volumeNum) ?? num(m.volume),
    volume24: num(m.volume24hr),
    change24h: num(m.oneDayPriceChange),
    image: image(m.image) ?? image(m.icon) ?? fallbackImage,
    negRisk: m.negRisk === true,
    version,
    tick: num(m.orderPriceMinTickSize) ?? 0.01,
    minShares: num(m.orderMinSize) ?? 5,
    accepting: m.acceptingOrders !== false && m.active !== false && m.closed !== true,
    closed: m.closed === true,
    endDate: str(m.endDate),
    windowStart: str(m.eventStartTime),
    description: str(m.description),
    resolutionSource: str(m.resolutionSource),
  };
}

export function parseEvent(e: Raw): PmEvent | null {
  const slug = str(e.slug), title = str(e.title);
  if (!slug || !title) return null;
  const img = image(e.image) ?? image(e.icon);
  const markets = list(e.markets).map((m) => parseMarket(obj(m), img)).filter((m): m is PmMarket => !!m);
  return {
    id: String(e.id ?? slug), slug, title, image: img,
    volume: num(e.volume), volume24: num(e.volume24hr), liquidity: num(e.liquidity),
    endDate: str(e.endDate), negRisk: e.negRisk === true, closed: e.closed === true,
    description: str(e.description), resolutionSource: str(e.resolutionSource),
    seriesSlug: str(e.seriesSlug) ?? str(obj(list(e.series)[0]).slug),
    markets,
  };
}

/** Side markets in the same event can settle on quite different terms. */
export function resolutionRules(event: PmEvent, market: PmMarket) {
  return {
    text: market.description ?? event.description,
    eventOnly: !market.description && !!event.description && event.markets.length > 1,
    source: market.resolutionSource ?? event.resolutionSource,
  };
}

async function get(url: string, signal?: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { signal, cache: "no-store" });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new Error("Couldn't reach Polymarket. Check your connection.");
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Polymarket isn't answering right now. Trying again.");
  return res.json();
}

/** One event by its slug, with every market in it. Null if there's no such event. */
export async function loadEvent(slug: string, signal?: AbortSignal): Promise<PmEvent | null> {
  if (!/^[a-z0-9-]{1,200}$/.test(slug)) return null;
  const body = await get(`${GAMMA}/events/slug/${slug}`, signal);
  return body ? parseEvent(obj(body)) : null;
}

/* ── Prices ──────────────────────────────────────────────────── */

/**
 * Observations, oldest first. All uses the permanent 3-hour series, which can run to more than
 * one page. Only the last page carries the latest price, which can fall between buckets.
 */
export async function priceHistory(tokenId: string, range: HistoryRange, signal?: AbortSignal): Promise<Tick[]> {
  const params = new URLSearchParams({ token_id: tokenId, interval: range, bucket_seconds: String(HISTORY[range].sample) });
  const out: Tick[] = [];
  for (;;) {
    const body = obj(await get(`${DATA}/v2/prices-history?${params}`, signal));
    const start = out.length;
    for (const p of list(body.data)) {
      const t = num(obj(p).timestamp), v = num(obj(p).price);
      if (t && v != null && v >= 0 && v <= 1 && (!out.length || t > out[out.length - 1].time)) out.push({ time: t, value: v });
    }
    const next = str(obj(body.pagination).next_cursor);
    if (!next || next === params.get("cursor") || out.length === start) return out;
    params.set("cursor", next);
  }
}

export interface Book { bids: [number, number][]; asks: [number, number][] }

/** One outcome's book, best price first on each side: [price, shares]. */
export async function loadBook(tokenId: string, signal?: AbortSignal): Promise<Book> {
  const body = obj(await get(`${CLOB}/book?token_id=${tokenId}`, signal));
  const side = (rows: unknown[]) => rows.map((r) => [num(obj(r).price) ?? 0, num(obj(r).size) ?? 0] as [number, number]).filter(([p, s]) => p > 0 && p < 1 && s > 0);
  return {
    bids: side(list(body.bids)).sort((a, b) => b[0] - a[0]),
    asks: side(list(body.asks)).sort((a, b) => a[0] - b[0]),
  };
}

/* ── Holdings ────────────────────────────────────────────────── */

function parsePosition(x: unknown): PmPosition | null {
  const p = obj(x);
  const size = num(p.current_size) ?? num(p.size) ?? 0;
  if (!(size > 0.000001)) return null;
  return {
    tokenId: String(p.token_id ?? p.asset ?? ""),
    conditionId: String(p.condition_id ?? p.conditionId ?? ""),
    title: str(p.title) ?? "",
    slug: str(p.slug) ?? "",
    eventSlug: str(p.event_slug) ?? str(p.eventSlug) ?? "",
    image: image(p.icon),
    outcome: str(p.outcome) ?? "",
    outcomeIndex: num(p.outcome_index) ?? num(p.outcomeIndex) ?? 0,
    size,
    avgPrice: num(p.avg_price) ?? num(p.avgPrice) ?? 0,
    price: num(p.current_price) ?? num(p.curPrice) ?? 0,
    value: num(p.current_value) ?? num(p.currentValue) ?? 0,
    cost: num(p.total_cost_usdc) ?? num(p.initialValue) ?? 0,
    pnl: num(p.total_pnl) ?? num(p.cashPnl) ?? 0,
    pnlPct: num(p.percent_pnl) ?? num(p.percentPnl) ?? 0,
    redeemable: p.redeemable === true || p.status === "REDEEMABLE",
    negRisk: p.negative_risk === true || p.negativeRisk === true,
    endDate: str(p.end_date) ?? str(p.endDate),
  };
}

/** What the account holds: open positions, and resolved ones that pay out (to collect). */
export async function loadPositions(wallet: string, signal?: AbortSignal): Promise<PmPosition[]> {
  const read = async (status: string) => list(obj(await get(`${DATA}/v2/positions?user=${wallet}&status=${status}&limit=100&sort_by=CURRENT_VALUE&sort_direction=DESC`, signal)).data);
  const [open, won] = await Promise.all([read("OPEN"), read("REDEEMABLE")]);
  // The open list carries the resolved ones too: each holding once.
  const out = new Map<string, PmPosition>();
  for (const p of [...won, ...open].map(parsePosition)) if (p && !out.has(p.tokenId)) out.set(p.tokenId, p);
  return [...out.values()];
}

/** Trades, payouts and the rest, newest first. */
export async function loadActivity(wallet: string, signal?: AbortSignal): Promise<PmActivity[]> {
  return (await activityPage(wallet, null, 50, signal)).items;
}

export async function activityPage(wallet: string, cursor: string | null, limit: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ user: wallet, limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  const body = obj(await get(`${DATA}/v2/activity?${params}`, signal));
  const items = list(body.data).flatMap((x) => {
    const a = obj(x);
    const type = str(a.type) ?? "";
    const owner = str(a.proxy_wallet);
    if (!type || type === "MAKER_REBATE" || (owner && owner.toLowerCase() !== wallet.toLowerCase())) return [];
    return [{
      executionId: str(a.id) ?? (a.log_index != null && a.transaction_hash ? a.transaction_hash + ":" + a.log_index : undefined),
      type, tokenId: str(a.token_id) ?? str(a.asset) ?? "", conditionId: str(a.condition_id) ?? "",
      side: str(a.side) ?? "", size: num(a.size) ?? 0, usd: num(a.usdc_size) ?? 0, price: num(a.price) ?? 0,
      outcome: str(a.outcome) ?? "", title: str(a.title) ?? "", eventSlug: str(a.event_slug) ?? "", image: image(a.icon),
      time: (num(a.timestamp) ?? 0) * 1000, tx: str(a.transaction_hash),
    }];
  });
  return { items, cursor: str(obj(body.pagination).next_cursor) };
}

/** Bets that are over, newest first: what each cost and what it made, all told. */
export async function loadClosed(wallet: string, signal?: AbortSignal): Promise<PmClosed[]> {
  const body = obj(await get(`${DATA}/v2/positions?user=${wallet}&status=CLOSED&limit=50&sort_by=TIMESTAMP&sort_direction=DESC`, signal));
  // An account that owns other wallets gets their closed bets too: only this wallet's, like its holdings.
  const me = wallet.toLowerCase();
  return list(body.data).flatMap((x) => {
    const c = obj(x);
    const tokenId = str(c.token_id) ?? "", bought = num(c.total_size) ?? 0, owner = str(c.proxy_wallet);
    if (!tokenId || !(bought > 0) || (owner && owner.toLowerCase() !== me)) return [];
    return [{
      tokenId, conditionId: str(c.condition_id) ?? "", title: str(c.title) ?? "", slug: str(c.event_slug) ?? str(c.slug) ?? "",
      outcome: str(c.outcome) ?? "", avgPrice: num(c.avg_price) ?? 0, bought, realized: num(c.realized_pnl) ?? 0, price: num(c.current_price) ?? 0,
      time: (num(c.last_event_at) ?? 0) * 1000,
    }];
  });
}

/** The CLOB's word on a market's fees and steps (taker fee = rate x shares x (p(1 - p))^exponent). */
/** A market's fee and order rules; `takerBps`/`makerBps` are what Chance's orders add on top, on the order's dollars. */
export interface MarketRules { feeRate: number; feeExponent: number; tick: number; minShares: number; accepting: boolean; takerBps?: number; makerBps?: number }

const rules = new Map<string, Promise<MarketRules>>();
export function loadRules(conditionId: string): Promise<MarketRules> {
  let p = rules.get(conditionId);
  if (!p) {
    p = (async () => {
      const o = obj(await get(`${CLOB}/clob-markets/${conditionId}`));
      const fd = obj(o.fd);
      return { feeRate: num(fd.r) ?? 0, feeExponent: num(fd.e) ?? 1, tick: num(o.mts) ?? 0.01, minShares: num(o.mos) ?? 5, accepting: o.ao !== false };
    })();
    p.catch(() => rules.delete(conditionId));
    rules.set(conditionId, p);
  }
  return p;
}
