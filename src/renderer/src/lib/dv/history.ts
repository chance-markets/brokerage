/**
 * The options account's past, as Options' History shows it: its trades (what each closing one made) and its expiries
 * (what each paid, or didn't). Derive keeps both; our server reads them with the account's own login.
 */

export interface DvTradeRow {
  id: string;
  sub: number;
  name: string;
  side: "buy" | "sell";
  amount: number;
  price: number;
  fee: number;
  /** What it made or lost, fees in: 0 for a trade that only opened something. */
  pnl: number;
  /** The same before fees: with the price, it gives what the closed part had cost. */
  pnlExFees: number;
  /** Unix ms. */
  at: number;
}

export interface DvSettlementRow {
  sub: number;
  name: string;
  /** What was held when it expired: positive long, negative short. */
  amount: number;
  /** Unix seconds: 08:00 UTC on its day. */
  expiry: number;
  /** The underlying's price it settled at. */
  price: number;
  /** What it paid out: negative for a short that had to pay. */
  value: number;
  /** What it made or lost against what it cost, fees in; null where Derive can't tell. */
  pnl: number | null;
}

export interface DvHistory { trades: DvTradeRow[]; settlements: DvSettlementRow[] }

type Raw = Record<string, unknown>;
const num = (v: unknown) => { const x = typeof v === "string" || typeof v === "number" ? Number(v) : NaN; return Number.isFinite(x) ? x : 0; };
const isOption = (name: unknown): name is string => typeof name === "string" && /-[CP]$/.test(name);
const rows = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((r): r is Raw => !!r && typeof r === "object") : []);

/** Option trades from `private/get_trade_history`, newest first (moves between the account's own pools left out). */
export function readTrades(v: unknown): DvTradeRow[] {
  return rows(v)
    .filter((t) => isOption(t.instrument_name) && t.is_transfer !== true && num(t.trade_amount) > 0)
    .map((t) => ({
      id: String(t.trade_id ?? ""), sub: num(t.subaccount_id), name: t.instrument_name as string, side: t.direction === "sell" ? "sell" as const : "buy" as const,
      amount: num(t.trade_amount), price: num(t.trade_price), fee: num(t.trade_fee), pnl: num(t.realized_pnl), pnlExFees: num(t.realized_pnl_excl_fees),
      at: num(t.timestamp),
    }))
    .sort((a, z) => z.at - a.at);
}

/** Expiries from `private/get_option_settlement_history`, newest first. */
export function readSettlements(v: unknown): DvSettlementRow[] {
  return rows(v)
    .filter((s) => isOption(s.instrument_name) && num(s.amount) !== 0)
    .map((s) => ({
      sub: num(s.subaccount_id), name: s.instrument_name as string, amount: num(s.amount), expiry: num(s.expiry), price: num(s.settlement_price),
      value: num(s.settlement_value), pnl: s.option_settlement_pnl == null ? null : num(s.option_settlement_pnl),
    }))
    .sort((a, z) => z.expiry - a.expiry);
}

/** One expiry, as a key that stays the same every time it's read (a subaccount holds an option once when it settles). */
export const settlementKey = (s: Pick<DvSettlementRow, "sub" | "name">) => `${s.sub}:${s.name}`;
