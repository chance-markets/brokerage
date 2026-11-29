/**
 * Derive's option markets as the screen uses them: instruments (one per expiry, strike and side), their tickers
 * (best bid and ask, mark, implied volatility, greeks), and the rules an order has to meet (price steps, size steps,
 * fee cap). Derive sends every number as a decimal string.
 */
import { e18, wire18 } from "./action";

export interface DvOption {
  name: string;
  currency: string;
  /** Unix seconds; options settle at 08:00 UTC on their day. */
  expiry: number;
  strike: number;
  strikeText: string;
  call: boolean;
  active: boolean;
  tick: string;
  step: string;
  minAmount: number;
  maxAmount: number;
  takerFee: number;
  baseFee: number;
  asset: string;
  subId: string;
}

type Raw = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "string" || typeof v === "number" ? Number(v) : NaN);

export function readOption(r: Raw): DvOption | null {
  const d = r.option_details as Raw | null | undefined;
  if (!d || r.instrument_type !== "option" || typeof r.instrument_name !== "string") return null;
  const strike = num(d.strike);
  const expiry = num(d.expiry);
  if (!(strike > 0) || !(expiry > 0)) return null;
  return {
    name: r.instrument_name, currency: String(r.base_currency ?? ""), expiry, strike, strikeText: String(d.strike), call: d.option_type === "C",
    active: r.is_active === true, tick: String(r.tick_size ?? "0.1"), step: String(r.amount_step ?? "0.01"),
    minAmount: num(r.minimum_amount) || 0, maxAmount: num(r.maximum_amount) || Infinity,
    takerFee: num(r.taker_fee_rate) || 0, baseFee: num(r.base_fee) || 0,
    asset: String(r.base_asset_address ?? ""), subId: String(r.base_asset_sub_id ?? ""),
  };
}

export interface DvTicker {
  bid: number | null;
  ask: number | null;
  bidSize: number;
  askSize: number;
  mark: number | null;
  index: number | null;
  /** Implied volatility as a fraction (0.5 is 50%). */
  iv: number | null;
  delta: number | null;
  /** The band a price must sit in to match: an order outside it rests. */
  minPrice: number | null;
  maxPrice: number | null;
  openInterest: number;
}

const pos = (v: unknown) => { const n = num(v); return n > 0 ? n : null; };

export function readTicker(r: Raw): DvTicker {
  const p = (r.option_pricing ?? {}) as Raw;
  const s = (r.stats ?? {}) as Raw;
  return {
    bid: pos(r.b), ask: pos(r.a), bidSize: num(r.B) || 0, askSize: num(r.A) || 0, mark: pos(r.M ?? p.m), index: pos(r.I),
    iv: pos(p.i), delta: Number.isFinite(num(p.d)) ? num(p.d) : null, minPrice: pos(r.minp), maxPrice: pos(r.maxp), openInterest: num(s.oi) || 0,
  };
}

/**
 * An underlying with options on Derive, and the pool (risk universe) they trade in: Derive keeps ETH and BTC, HYPE, the
 * alts and gold apart, each margined on its own. `manager` is that pool's standard manager, which opens a subaccount
 * there.
 */
export interface DvUnderlying {
  currency: string;
  universe: number;
  manager: number;
  price: number | null;
  /** The price a day ago. */
  open: number | null;
  /** Open interest in its options, in dollars: the list runs deepest first. */
  oiUsd: number;
}

/** Derive's currencies (public/get_all_currencies) that have options, deepest first. */
export function readUnderlyings(rows: unknown): DvUnderlying[] {
  const out: DvUnderlying[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const c = row as Raw;
    const universes = (((c.option as Raw | null | undefined)?.universes ?? []) as Raw[]).filter((u) => num(u.risk_universe_id) > 0);
    const universe = universes.length ? num(universes[0].risk_universe_id) : NaN;
    if (typeof c.currency !== "string" || !(universe > 0)) continue;
    const manager = num(((c.managers ?? []) as Raw[]).find((m) => num(m.risk_universe_id) === universe)?.sm);
    if (!(manager > 0)) continue;
    const price = pos(c.spot_price);
    const oi = universes.reduce((t, u) => t + (num((u.oi as Raw | undefined)?.current_open_interest) || 0), 0);
    out.push({ currency: c.currency, universe, manager, price, open: pos(c.spot_price_24h), oiUsd: oi * (price ?? 0) });
  }
  return out.sort((a, b) => b.oiUsd - a.oiUsd);
}

/**
 * What `amount` fills at on average against a book side, taking levels from the best one on (`[price, size]`, best
 * first); null when the side holds less than that.
 */
export function bookFill(levels: [number, number][], amount: number): number | null {
  let left = amount, cost = 0;
  for (const [px, size] of levels) {
    const take = Math.min(left, size);
    cost += take * px;
    left -= take;
    if (left <= 1e-12) return cost / amount;
  }
  return null;
}

/** Decimals in a step: "0.01" → 2, "1" → 0. */
export const stepDecimals = (step: string) => (step.includes(".") ? step.split(".")[1].replace(/0+$/, "").length : 0);

/** An option's price at its own tick: "9.5" (ETH), "926" (BTC), "0.000123" (PUMP); whole dollars from $1,000. */
export function optionPx(v: number | null | undefined, tick: string): string {
  if (v == null || !(v > 0)) return "";
  const d = v >= 1000 ? 0 : stepDecimals(tick);
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** A price whose tick isn't at hand, at the precision its size calls for: "2,364.10", "102.22", "1.2731", "0.004135". */
export function fmtPrice(v: number | null | undefined): string {
  if (v == null || !(v > 0)) return "";
  if (v < 1) return v.toLocaleString("en-US", { maximumSignificantDigits: 4 });
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: v >= 10 ? 2 : 4 });
}

/** Where the price sits among the strikes, compactly: "80,979", "2,364.1", "1.27", "0.00414". */
export function fmtLevel(v: number): string {
  if (v < 1) return v.toLocaleString("en-US", { maximumSignificantDigits: 3 });
  const d = v >= 10_000 ? 0 : v >= 100 ? 1 : 2;
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "30 Oct", or "30 Oct '27" past this year. The day is a UTC day: options settle at 08:00 UTC. */
export function expiryLabel(expiry: number, now = Date.now()): string {
  const d = new Date(expiry * 1000);
  const year = d.getUTCFullYear() !== new Date(now).getUTCFullYear() ? ` '${String(d.getUTCFullYear() % 100).padStart(2, "0")}` : "";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year}`;
}

/**
 * "ETH-20261030-2400-C" as people read it: its currency, strike, call or put, its day ("30 Oct"), and when it expires
 * (`at`, unix seconds: 08:00 UTC on that day). Null for a name that isn't an option's.
 */
export function nameParts(name: string): { currency: string; strike: string; call: boolean; expiry: string; at: number } | null {
  const m = /^([A-Z0-9]+)-(\d{4})(\d{2})(\d{2})-([\d_]+)-([CP])$/.exec(name);
  if (!m) return null;
  const at = Date.UTC(Number(m[2]), Number(m[3]) - 1, Number(m[4]), 8) / 1000;
  return { currency: m[1], strike: Number(m[5].replace("_", ".")).toLocaleString("en-US", { maximumFractionDigits: 4 }), call: m[6] === "C", expiry: expiryLabel(at), at };
}

/** "ETH 2,350 put": the option without its date (or the name as it is). */
export const shortOf = (name: string) => {
  const p = nameParts(name);
  return p ? `${p.currency} ${p.strike} ${p.call ? "call" : "put"}` : name;
};

/** The expiry date Derive filters tickers by: YYYYMMDD. */
export const expiryDate = (expiry: number) => {
  const d = new Date(expiry * 1000);
  return d.getUTCFullYear() * 10_000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
};

/** "ETH 2,400 call, 30 Oct" as people say it. */
export const optionWords = (o: Pick<DvOption, "currency" | "strike" | "call" | "expiry">) =>
  `${o.currency} ${o.strike.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${o.call ? "call" : "put"}, ${expiryLabel(o.expiry)}`;

/** "75.10" → "75.1", "100" stays "100": only zeros after a decimal point go. */
const trim = (t: string) => (t.includes(".") ? t.replace(/\.?0+$/, "") : t);

/** Round a decimal down (or up) to a multiple of `step`, as Derive's exact decimal string. */
export function snap(value: number, step: string, up = false): string {
  const s = e18(step, "step");
  if (s <= 0n || !Number.isFinite(value) || value <= 0) return "0";
  const v = e18(trim(value.toFixed(12)), "value");
  const k = up ? (v + s - 1n) / s : v / s;
  return trim(wire18(k * s)) || "0";
}

/**
 * The most an order may pay in fees per contract, as Derive's own SDK sets it: three times the taker rate on the
 * larger of index and price, plus the per-fill base fee spread over the smallest likely fill. Loose on purpose (a tiny
 * partial fill pays the whole base fee), and still a hard cap.
 */
export function maxFeePerContract(o: DvOption, index: number, price: number, amount: number): string {
  const basis = Math.max(index, price);
  const smallest = Math.max(Number(o.step), amount / 1000);
  return (3 * basis * o.takerFee + o.baseFee / smallest).toFixed(6);
}

/** What one fill costs in fees, by Derive's schedule: $0.50 plus the smaller of 0.03% of notional and 12.5% of premium. */
export function feeEstimate(o: DvOption, index: number, price: number, amount: number): number {
  return o.baseFee + Math.min(o.takerFee * index * amount, 0.125 * price * amount);
}
