/**
 * Orders on HyperCore, signed by this device's agent key (./agent) with @nktkas/hyperliquid. Every price and size
 * goes through HL's rounding (formatPrice / formatSize) and every order carries a cloid, so an order whose answer
 * got lost can be looked up instead of sent twice.
 */
import { ApiRequestError, ExchangeClient, HttpRequestError, HttpTransport, HyperliquidError, InfoClient } from "@nktkas/hyperliquid";
import { formatPrice, formatSize } from "@nktkas/hyperliquid/utils";
import type { OrderParameters } from "@nktkas/hyperliquid/api/exchange";
import type { PrivateKeyAccount } from "viem/accounts";
import { info, type HlFill } from "./data";
import { MARKET_SLIPPAGE, TRIGGER_SLIPPAGE, closeSize, marketLimitPx, typedPrice } from "./preview";
import type { Address, OrderOutcome, OrderPreview, OrderRequest, TimeInForce } from "./types";

export { orderPreview } from "./preview";

export type OrderWire = OrderParameters["orders"][number];
export type Cloid = `0x${string}`;
/** The only actions the app lets the agent sign. It could sign more (vault moves, account mode); we never do. */
export type AgentActions = Pick<ExchangeClient, "order" | "cancel" | "updateLeverage" | "twapOrder" | "twapCancel">;
/** How orders sent together relate: none, an entry with its take profit and stop loss, or a position's TP/SL. */
export type Grouping = "na" | "normalTpsl" | "positionTpsl";
/** Chance's builder code on an order: the address and its fee in tenths of a basis point. */
export type Builder = { b: Address; f: number };
export type TwapWire = { a: number; b: boolean; s: string; r: boolean; m: number; t: boolean };
/** What an order needs from a market. A PerpMarket fits; `name` is accepted for the research-era shape and ignored. */
export interface Market { asset: number; szDecimals: number; name?: string }
/** HL's own UI: 8% through the mark, sells capped at 70% (see preview.marketLimitPx). */
export const DEFAULT_SLIPPAGE = MARKET_SLIPPAGE;

/** expiresAfter window: HL drops an action it hasn't executed by then (its own UI uses 15 s too). */
export const EXPIRES_MS = 15_000;
/**
 * Longer than the expiresAfter window (the SDK's default of 10 s isn't): when a request times out HL can no longer
 * execute it, so one orderStatus afterwards is final.
 */
export const transport = new HttpTransport({ timeout: EXPIRES_MS + 5_000 });
export const infoClient = new InfoClient({ transport });

/* ── Nonces: one agent key, several tabs ──────────────────── */

const NONCE_KEY = "bunker:hl:nonce";
function bumpNonce(atLeast: number): number {
  let last = 0;
  try { last = Number(localStorage.getItem(NONCE_KEY) ?? 0) || 0; } catch {}
  const n = Math.max(Date.now(), last + 1, atLeast);
  try { localStorage.setItem(NONCE_KEY, String(n)); } catch {}
  return n;
}
/** Strictly increasing across tabs: a Web Lock makes the read-then-write atomic. */
function nextNonce(): number | Promise<number> {
  if (typeof navigator !== "undefined" && navigator.locks) return navigator.locks.request(NONCE_KEY, () => bumpNonce(0));
  return bumpNonce(0);
}
/** On "Invalid nonce: nonce too low ... < N", jump past N before retrying (HL's own UI uses N + 100). */
export function skipNoncesPast(message: string): void {
  const n = Number(message.split(" < ")[1]?.match(/^\d+/)?.[0]);
  if (Number.isSafeInteger(n)) bumpNonce(n + 100);
}

/** HL server time minus ours. A clock 20 s slow would otherwise expire every action (and stale ones cost 5x). */
let skew = 0;
export const noteServerTime = (serverMs: number) => {
  if (Number.isFinite(serverMs) && serverMs > 0) skew = serverMs - Date.now();
};

export function agentClient(agent: PrivateKeyAccount): ExchangeClient {
  return new ExchangeClient({
    transport,
    wallet: agent, // a viem LocalAccount: L1 signing, source "a" on mainnet
    nonceManager: () => nextNonce(),
    defaultExpiresAfter: () => Date.now() + skew + EXPIRES_MS,
  });
}

/* ── Order wires ──────────────────────────────────────────── */

/** 16 random bytes: lets orderStatus find an order whose response never arrived. */
export function newCloid(): Cloid {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * A market order as HL's own UI sends one: an IOC limit at mark x (1 ± slippage), on the tick. `markPx` is the
 * reference price (the mark, or a mid): it's rounded here, so its extra decimal never reaches HL.
 */
export function marketOrder(m: Market, isBuy: boolean, size: string, markPx: number, slippage = DEFAULT_SLIPPAGE, reduceOnly = false, cloid: Cloid = newCloid()): OrderWire {
  return { a: m.asset, b: isBuy, p: marketLimitPx(markPx, isBuy, m.szDecimals, slippage), s: formatSize(size, m.szDecimals), r: reduceOnly, t: { limit: { tif: "Ioc" } }, c: cloid };
}

/** A price exactly as typed, on the tick. Refuses one the tick rule would change rather than quietly moving it. */
function exactPx(m: Market, price: string): string {
  const p = formatPrice(price, m.szDecimals);
  if (Number(p) !== Number(price)) throw refused(`Use ${p} or another valid price.`);
  return p;
}

/** A limit order: resting (Gtc), now-or-never (Ioc) or post only (Alo). */
export function limitOrder(m: Market, isBuy: boolean, size: string, price: string, tif: TimeInForce = "Gtc", reduceOnly = false, cloid: Cloid = newCloid()): OrderWire {
  return { a: m.asset, b: isBuy, p: exactPx(m, price), s: formatSize(size, m.szDecimals), r: reduceOnly, t: { limit: { tif } }, c: cloid };
}

/**
 * A trigger order: unseen until the mark crosses `triggerPx`, then a market order (filling at most 10% through the
 * trigger, HL's own TP/SL rule) or a limit at `limitPx`. `tpsl` sets the direction: a sell "tp" or a buy "sl" fires
 * as the price rises to it, a sell "sl" or a buy "tp" as it falls.
 */
export function triggerOrder(m: Market, isBuy: boolean, size: string, triggerPx: string, o: { tpsl: "tp" | "sl"; limitPx?: string; reduceOnly?: boolean; cloid?: Cloid }): OrderWire {
  const t = exactPx(m, triggerPx);
  const p = o.limitPx ? exactPx(m, o.limitPx) : marketLimitPx(Number(t), isBuy, m.szDecimals, TRIGGER_SLIPPAGE);
  return { a: m.asset, b: isBuy, p, s: formatSize(size, m.szDecimals), r: !!o.reduceOnly, t: { trigger: { isMarket: !o.limitPx, triggerPx: t, tpsl: o.tpsl } }, c: o.cloid ?? newCloid() };
}

/** Close a whole position: reduce-only market order for |szi| on the other side (under $10 is fine for these). */
export function closeOrder(m: Market, szi: string, markPx: number): OrderWire {
  return marketOrder(m, !(Number(szi) > 0), szi.replace("-", ""), markPx, DEFAULT_SLIPPAGE, true);
}

/** Close `fraction` of a position (all from 99.99%): reduce-only, at market off `markPx`, or resting at `limitPx`. */
export function closeWire(m: Market, szi: string, fraction: number, how: { markPx: number } | { limitPx: string }): OrderWire {
  const size = closeSize(szi, fraction, m.szDecimals);
  if (!(Number(size) > 0)) throw refused("That's less than the smallest size this market trades.");
  const isBuy = !(Number(szi) > 0);
  return "limitPx" in how ? limitOrder(m, isBuy, size, how.limitPx, "Gtc", true) : marketOrder(m, isBuy, size, how.markPx, DEFAULT_SLIPPAGE, true);
}

/** A position's take profit and stop loss, for its whole size: HL resizes them as the position changes. */
export function positionTpslWires(m: Market, szi: string, tp: string | null, sl: string | null): OrderWire[] {
  const isBuy = !(Number(szi) > 0), size = szi.replace("-", "");
  return [
    ...(tp ? [triggerOrder(m, isBuy, size, tp, { tpsl: "tp", reduceOnly: true })] : []),
    ...(sl ? [triggerOrder(m, isBuy, size, sl, { tpsl: "sl", reduceOnly: true })] : []),
  ];
}

/** What a previewed order sends: the ticket's own numbers, nothing recomputed. */
export type Plan = { kind: "orders"; wires: OrderWire[]; grouping: Grouping } | { kind: "twap"; twap: TwapWire };

export function orderPlan(m: Market, req: OrderRequest, p: OrderPreview): Plan {
  const isBuy = req.side === "long";
  const r = !!req.reduceOnly;
  const one = (w: OrderWire): Plan => ({ kind: "orders", wires: [w], grouping: "na" });
  switch (req.type) {
    case "twap":
      return { kind: "twap", twap: { a: m.asset, b: isBuy, s: formatSize(p.size, m.szDecimals), r, m: Math.trunc(req.twapMinutes ?? 0), t: !!req.twapRandomize } };
    case "scale":
      if (!p.scale) throw refused("Enter the price range.");
      return { kind: "orders", wires: p.scale.prices.map((px) => limitOrder(m, isBuy, p.scale!.each, px, "Gtc", r)), grouping: "na" };
    case "stop-market":
    case "stop-limit": {
      if (!p.triggerPx) throw refused("Enter a trigger price.");
      const limitPx = req.type === "stop-limit" ? typedPrice(req.limitPx) ?? undefined : undefined;
      if (req.type === "stop-limit" && !limitPx) throw refused("Enter a limit price.");
      return one(triggerOrder(m, isBuy, p.size, p.triggerPx, { tpsl: "sl", limitPx, reduceOnly: r }));
    }
    default: {
      const entry = req.type === "market"
        ? marketOrder(m, isBuy, p.size, p.estPx, undefined, r) // the same mark the preview priced
        : limitOrder(m, isBuy, p.size, typedPrice(req.limitPx) ?? "", req.tif ?? "Gtc", r);
      // HL ties these to the entry: they wait for it to fill, then close what it opened.
      const kids = [
        ...(p.tp ? [triggerOrder(m, !isBuy, p.size, p.tp.px, { tpsl: "tp", reduceOnly: true })] : []),
        ...(p.sl ? [triggerOrder(m, !isBuy, p.size, p.sl.px, { tpsl: "sl", reduceOnly: true })] : []),
      ];
      return { kind: "orders", wires: [entry, ...kids], grouping: kids.length ? "normalTpsl" : "na" };
    }
  }
}

/* ── Errors: refused (nothing happened) vs unknown (it may have) ── */

/**
 * HL (or our own check before sending) said no: nothing was placed, so trying again can't double anything. `fromHl`
 * marks HL's own words: they stay in the message for matching, and reach the screen only through plainError.
 */
export function refused(message: string, fromHl = false): Error {
  const e = new Error(message);
  e.name = "HlRefused";
  if (fromHl) (e as { fromHl?: boolean }).fromHl = true;
  return e;
}
/** The request may have reached HL and we don't know what it did. */
export class UnknownOutcome extends Error {
  constructor(message = "Couldn't reach Hyperliquid.") { super(message); this.name = "UnknownOutcome"; }
}
/**
 * Only transport failures are unknown: a timeout, a dropped connection, a 5xx, or a reply we couldn't read. A 4xx is
 * HL refusing to parse the request. Everything else (validation, signing, a Privy cancel) fails before sending.
 */
export function isUnknownOutcome(e: unknown): boolean {
  if (e instanceof UnknownOutcome) return true;
  if (e instanceof HttpRequestError) {
    const s = e.response?.status;
    return !(s !== undefined && s >= 400 && s < 500);
  }
  return false;
}
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ── Placing ──────────────────────────────────────────────── */

export type Outcome =
  | { kind: "filled"; oid: number; totalSz: string; avgPx: string }
  | { kind: "resting"; oid: number }
  | { kind: "waiting"; why: string }
  | { kind: "error"; message: string };

type Status = { filled: { oid: number; totalSz: string; avgPx: string } } | { resting: { oid: number } } | { error: string } | string;
function toOutcome(s: Status): Outcome {
  if (typeof s === "string") return { kind: "waiting", why: s }; // waitingForFill / waitingForTrigger
  if (s && "filled" in s) return { kind: "filled", oid: s.filled.oid, totalSz: s.filled.totalSz, avgPx: s.filled.avgPx };
  if (s && "resting" in s) return { kind: "resting", oid: s.resting.oid };
  if (s && "error" in s) return { kind: "error", message: String(s.error) };
  throw new UnknownOutcome("Hyperliquid sent an answer we can't read.");
}

/**
 * One Outcome per order. The SDK throws ApiRequestError if ANY status is an error (even when others filled), so its
 * body is unwrapped here. A top-level {status:"err"} means nothing was placed: thrown as refused(). Anything else
 * thrown is an unknown outcome: settle() the cloids before saying anything, and never resend first.
 */
export async function place(ex: AgentActions, orders: OrderWire[], grouping: Grouping = "na", builder: Builder | null = null): Promise<Outcome[]> {
  let statuses: Status[] | undefined;
  try {
    const r = await ex.order({ orders, grouping, ...(builder ? { builder } : {}) });
    statuses = r?.response?.data?.statuses as Status[] | undefined;
  } catch (e) {
    if (!(e instanceof ApiRequestError)) throw e;
    const body = e.response as { status?: string; response?: unknown } | undefined;
    if (body?.status === "err") throw refused(String(body.response), true);
    statuses = (body?.response as { data?: { statuses?: Status[] } } | undefined)?.data?.statuses;
    if (!Array.isArray(statuses)) throw refused(e.message, true);
  }
  if (!Array.isArray(statuses) || !statuses.length) throw new UnknownOutcome("Hyperliquid sent an answer we can't read.");
  // HL docs: payload-level checks reject the whole batch with ONE status.
  if (statuses.length === 1 && orders.length > 1) statuses = orders.map(() => statuses![0]);
  return statuses.map(toOutcome);
}

/** Send closeOrder(): one Outcome. */
export const closePosition = (ex: AgentActions, m: Market, szi: string, markPx: number) => place(ex, [closeOrder(m, szi, markPx)]);

/** Cancels throw on "never placed, already canceled, or filled": for us that's done, not an error. */
export async function cancelOrder(ex: AgentActions, asset: number, oid: number): Promise<"canceled" | "gone"> {
  try {
    await ex.cancel({ cancels: [{ a: asset, o: oid }] });
    return "canceled";
  } catch (e) {
    if (e instanceof ApiRequestError && /never placed, already canceled, or filled/i.test(e.message)) return "gone";
    throw e;
  }
}

/** Start a TWAP. Its id, or refused() (nothing started); anything else thrown may have started it. */
export async function placeTwap(ex: AgentActions, twap: TwapWire): Promise<number> {
  try {
    const r = await ex.twapOrder({ twap });
    const st = r.response.data.status as { running?: { twapId: number }; error?: string };
    if (st.running) return st.running.twapId;
    throw refused(String(st.error ?? "Hyperliquid didn't accept this."), true);
  } catch (e) {
    if (e instanceof ApiRequestError) throw refused(e.message, true);
    throw e;
  }
}

/** Stop a TWAP. "gone" when it had already finished or stopped. */
export async function cancelTwap(ex: AgentActions, asset: number, twapId: number): Promise<"canceled" | "gone"> {
  try {
    await ex.twapCancel({ a: asset, t: twapId });
    return "canceled";
  } catch (e) {
    if (e instanceof ApiRequestError && /never placed|already|not found|does not exist|finished/i.test(e.message)) return "gone";
    throw e;
  }
}

/** Whole numbers only, 1..maxLeverage (checked by the caller). Wait for this before sending the order. */
export const setLeverage = (ex: AgentActions, asset: number, leverage: number, isCross: boolean) =>
  ex.updateLeverage({ asset, isCross, leverage: Math.trunc(leverage) });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * What happened to an order whose answer we lost. Only final once its expiresAfter has passed: after the 20 s timeout
 * it has, but a fast network error can leave it in flight. Pass `sentAt` and this waits that out itself; without it
 * the caller must have. "never": it didn't land and never will. The SDK stamps expiresAfter before it queues for the
 * nonce lock, so a wait there can't push it past sentAt + 15 s; the extra 3 s is margin for HL's block clock.
 */
export async function settle(user: Address, cloid: Cloid, sentAt?: number): Promise<"never" | { status: string; oid: number; size: number; filled: number }> {
  const wait = sentAt === undefined ? 0 : sentAt + EXPIRES_MS + 3_000 - Date.now();
  if (wait > 0) await sleep(wait);
  const r = await infoClient.orderStatus({ user: user.toLowerCase() as Address, oid: cloid });
  if (r.status === "unknownOid") return "never";
  const o = r.order.order;
  return { status: r.order.status, oid: o.oid, size: +o.origSz, filled: Math.max(0, +o.origSz - +o.sz) };
}

/** Average fill price of one order, from the last few minutes of fills. 0 when it can't be read. */
export async function avgFillPx(user: Address, oid: number, since: number): Promise<number> {
  try {
    const rows = await info<HlFill[]>({ type: "userFillsByTime", user: user.toLowerCase(), startTime: since - 60_000 });
    const mine = rows.filter((f) => f.oid === oid);
    const sz = mine.reduce((t, f) => t + +f.sz, 0);
    return sz > 0 ? mine.reduce((t, f) => t + +f.px * +f.sz, 0) / sz : 0;
  } catch {
    return 0;
  }
}

/* ── Plain words ──────────────────────────────────────────── */

const PLAIN: [RegExp, string][] = [
  [/minimum value of \$10/i, "Positions start at $10."],
  [/Insufficient margin/i, "Not enough free money for this trade."],
  [/Reduce only order would increase position/i, "There's nothing left to close."],
  [/could not immediately match|No liquidity available/i, "Nobody to trade with at that price right now. Nothing was placed."],
  [/divisible by tick size/i, "That price doesn't fit this market's steps."],
  [/too far from oracle|away from the reference price/i, "That price is too far from the market price."],
  [/open interest/i, "This market is full right now. You can only close trades in it."],
  [/margin tier limit/i, "Too big for this leverage. Lower the leverage or the amount."],
  [/Must deposit/i, "Add money to your trading account first."],
  // Seen only after run() has already turned trading back on silently and retried once; trying again does the same.
  [/User or API Wallet 0x[0-9a-fA-F]{40} does not exist/i, "Trading turned off in this browser. Try again."],
  [/Too many open orders|tooManyOpenOrders/i, "You have too many open orders. Cancel some first."],
  [/Post only order would have immediately matched/i, "Post only: this would have traded right away. Nothing was placed."],
  [/would immediately trigger|immediately trigger/i, "That trigger price has already been passed. Nothing was placed."],
  [/twap.*(minimum|too small)|minimum.*twap/i, "TWAP orders start at $100."],
];
const HL_SAID_NO = "Hyperliquid didn't accept this.";
/**
 * HL's order errors in plain words. Anything we don't recognise is logged, not shown: HL's own text can be technical
 * or carry a status code. Orders, cancels and leverage all come through here, so the fallback names none of them.
 */
export function plainOrderError(message: string): string {
  const hit = PLAIN.find(([re]) => re.test(message))?.[1];
  if (!hit && message.trim()) console.warn("[hl]", message);
  return hit ?? HL_SAID_NO;
}
/** Any agent-action error in plain words: HL's and the SDK's own (and refused(…, true)) translated, ours as written. */
export function plainError(e: unknown): string {
  const m = errorText(e);
  const fromHl = e instanceof HyperliquidError || (e as { fromHl?: boolean } | null)?.fromHl === true;
  return fromHl ? plainOrderError(m) : PLAIN.find(([re]) => re.test(m))?.[1] ?? (m.trim() || HL_SAID_NO);
}

/** place()'s first Outcome as the contract's OrderOutcome. */
export function toOrderOutcome(o: Outcome): OrderOutcome {
  if (o.kind === "filled") return { kind: "filled", size: +o.totalSz, avgPx: +o.avgPx, oid: o.oid };
  if (o.kind === "resting") return { kind: "resting", oid: o.oid };
  if (o.kind === "waiting") return { kind: "error", message: "Hyperliquid is still working on this. Check your orders in a moment." };
  return { kind: "error", message: plainOrderError(o.message) };
}
