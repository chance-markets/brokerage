/**
 * The Options account across its pools, as Derive's portfolio views send it (from either view, public or logged in):
 * each subaccount's pool, worth, USDC and what's free, every option held, and (logged in) every order waiting. Shared by
 * Options' screen and the desks' agents, so both trade from the same reading of the account.
 */
import { DERIVE } from "./constants";
import type { DvUnderlying } from "./market";

/** One of the account's subaccounts: its pool (risk universe; 0 is Derive's lost-and-found), worth, USDC and what's free. */
export interface DvSub { id: number; universe: number; value: number; usdc: number; free: number }
export interface DvPosition { sub: number; name: string; amount: number; averagePrice: number; markPrice: number; markValue: number; unrealized: number; delta: number }
/** An order resting on the book. `label` is the app's own mark (CLOSE_LABEL on a close that waits); `created` is unix ms. */
export interface DvOrder { sub: number; id: string; name: string; side: "buy" | "sell"; amount: number; filled: number; price: number; status: string; label: string; created: number }
/** The whole account across its pools: what it's worth, what's free, every position, and (trading on) every order. */
export interface DvPortfolio { value: number; free: number; subs: DvSub[]; positions: DvPosition[]; orders: DvOrder[] | null }
/** Where an underlying's options trade from: home, or its pool's subaccount (null until the pool is first used). */
export interface DvPool { universe: number; manager: number; home: boolean; sub: number | null; free: number; homeFree: number }
/**
 * What an order did: all of it filled; part filled (the rest resting at its price, or gone); resting untouched; or
 * nothing was there (a market order that found no one). Anything Derive refused is thrown, in words.
 */
export type DvPlaced =
  | { kind: "filled"; filled: number; avgPrice: number; trimmed?: number }
  | { kind: "part"; filled: number; avgPrice: number; rests: boolean; price: string; trimmed?: number }
  | { kind: "resting"; price: string }
  | { kind: "none" };
export type DvSide = "buy" | "sell";

/** Opening a pool's subaccount: Derive's $1 to open it, and its $5 least to hold. */
export const POOL_OPENING_FEE = 1;
export const POOL_OPEN_MIN = 6;
/** The mark on a close that waits on the book. */
export const CLOSE_LABEL = "bunker-close";

/**
 * Of the closes waiting on one option (one side, one subaccount), the ones beyond `room`, newest first: cancelling
 * them leaves the rest adding up to no more than is held.
 */
export function overRoom(waiting: DvOrder[], room: number): DvOrder[] {
  let kept = 0;
  const over: DvOrder[] = [];
  for (const w of [...waiting].sort((a, z) => a.created - z.created)) {
    const left = w.amount - w.filled;
    if (kept + left <= room + 1e-9) kept += left;
    else over.push(w);
  }
  return over;
}

/** What one subaccount holds of an option that orders on `side` can take off: a long for sells, a short for buys. */
export function heldFor(p: DvPortfolio, sub: number, name: string, side: DvSide): number {
  const amt = p.positions.find((x) => x.sub === sub && x.name === name)?.amount ?? 0;
  return side === "sell" ? Math.max(0, amt) : Math.max(0, -amt);
}

type Raw = Record<string, unknown>;
const n = (v: unknown) => { const x = typeof v === "string" || typeof v === "number" ? Number(v) : NaN; return Number.isFinite(x) ? x : 0; };
const readPositions = (rows: unknown, sub: number): DvPosition[] => (Array.isArray(rows) ? rows : [])
  .filter((p: Raw) => typeof p.instrument_name === "string" && /-[CP]$/.test(p.instrument_name as string) && n(p.amount) !== 0)
  .map((p: Raw) => ({
    sub, name: p.instrument_name as string, amount: n(p.amount), averagePrice: n(p.average_price), markPrice: n(p.mark_price),
    markValue: n(p.mark_value), unrealized: n(p.unrealized_pnl), delta: n(p.delta),
  }));
const readOrders = (rows: unknown, sub: number): DvOrder[] => (Array.isArray(rows) ? rows : [])
  .filter((o: Raw) => typeof o.order_id === "string")
  .map((o: Raw) => ({
    sub, id: o.order_id as string, name: String(o.instrument_name), side: o.direction === "sell" ? "sell" : "buy", amount: n(o.amount),
    filled: n(o.filled_amount), price: n(o.limit_price), status: String(o.order_status), label: String(o.label ?? ""), created: n(o.creation_timestamp),
  }));
const usdcOf = (rows: unknown) => n((Array.isArray(rows) ? rows : []).find((c: Raw) => c.asset_name === "USDC")?.amount);

/** Every subaccount's portfolio (Derive's own shape, from either view) as one account. */
export function readPortfolio(rows: unknown, withOrders: boolean): DvPortfolio {
  const subs: DvSub[] = [], positions: DvPosition[] = [], orders: DvOrder[] = [];
  for (const r of (Array.isArray(rows) ? rows : []) as Raw[]) {
    const id = n(r.subaccount_id);
    if (!(id > 0) || r.failed_to_fetch === true) continue;
    const universe = n(r.risk_universe_id), usdc = usdcOf(r.collaterals);
    subs.push({ id, universe, value: n(r.subaccount_value), usdc, free: Math.max(0, universe === 0 ? usdc : Math.min(usdc, n(r.initial_margin))) });
    positions.push(...readPositions(r.positions, id));
    if (withOrders) orders.push(...readOrders(r.open_orders, id));
  }
  return { value: subs.reduce((t, s) => t + s.value, 0), free: subs.reduce((t, s) => t + s.free, 0), subs, positions, orders: withOrders ? orders : null };
}

/** The pool an underlying's options trade in, and the subaccount they trade from (`u` from Derive's list of them). */
export function poolOf(u: DvUnderlying | undefined, home: number | null, portfolio: DvPortfolio | null): DvPool | null {
  if (!u || !home) return null;
  const homeFree = portfolio?.subs.find((s) => s.id === home)?.free ?? 0;
  if (u.universe === DERIVE.homeUniverse) return { universe: u.universe, manager: u.manager, home: true, sub: home, free: homeFree, homeFree };
  const s = portfolio?.subs.filter((x) => x.universe === u.universe && x.id !== home).sort((a, z) => z.value - a.value)[0] ?? null;
  return { universe: u.universe, manager: u.manager, home: false, sub: s?.id ?? null, free: s?.free ?? 0, homeFree };
}
