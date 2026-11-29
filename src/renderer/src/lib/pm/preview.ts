/**
 * What an order would come to, for the ticket, from the book as it is now. An estimate only: the server builds the
 * real order from the book again, and the worst price it accepts, when it's placed.
 */
import type { Book, MarketRules } from "./data";

export interface Preview {
  /** Shares it would get (buy) or sell. */
  shares: number;
  /** Dollars it would spend (buy) or bring in before fees (sell). */
  dollars: number;
  /** The average price across the fill. */
  avgPrice: number | null;
  fee: number;
  /** The book can't fill all of it right now. */
  short: boolean;
  problem: string | null;
}

const feeOf = (shares: number, p: number, r: MarketRules) => (r.feeRate > 0 ? shares * r.feeRate * (p * (1 - p)) ** Math.max(1, r.feeExponent) : 0);
/** What Chance's orders add, on the order's dollars: as a taker, or resting until it's filled. */
const extraOf = (dollars: number, r: MarketRules, taker: boolean) => (dollars * ((taker ? r.takerBps : r.makerBps) ?? 0)) / 10_000;

/** A market order: `amount` is dollars for a buy, shares for a sell. */
export function previewMarket(side: "BUY" | "SELL", amount: number, book: Book | null, r: MarketRules | null): Preview {
  const empty: Preview = { shares: 0, dollars: 0, avgPrice: null, fee: 0, short: false, problem: null };
  if (!(amount > 0)) return empty;
  if (!book || !r) return { ...empty, problem: "Reading the book" };
  const levels = side === "BUY" ? book.asks : book.bids;
  if (!levels.length) return { ...empty, problem: side === "BUY" ? "Nobody is selling right now" : "Nobody is buying right now" };
  let left = amount, shares = 0, dollars = 0, fee = 0;
  for (const [p, size] of levels) {
    if (left <= 1e-9) break;
    if (side === "BUY") {
      const take = Math.min(size, left / p);
      shares += take; dollars += take * p; left -= take * p; fee += feeOf(take, p, r);
    } else {
      const take = Math.min(size, left);
      shares += take; dollars += take * p; left -= take; fee += feeOf(take, p, r);
    }
  }
  return { shares, dollars, avgPrice: shares > 0 ? dollars / shares : null, fee: fee + extraOf(dollars, r, true), short: left > 1e-6, problem: null };
}

/** A resting order at `price` for `shares`: the fee only applies if it fills by taking (a buy at or above the ask). */
export function previewLimit(side: "BUY" | "SELL", price: number, shares: number, book: Book | null, r: MarketRules | null): Preview {
  const dollars = price * shares;
  const takes = side === "BUY" ? (book?.asks[0]?.[0] ?? 2) <= price : (book?.bids[0]?.[0] ?? -1) >= price;
  return { shares, dollars, avgPrice: price, fee: r ? (takes ? feeOf(shares, price, r) : 0) + extraOf(dollars, r, takes) : 0, short: false, problem: null };
}

/** The most a market buy can spend from `balance` once the fee is set aside (the fee is paid on top). */
export function maxBuy(balance: number, book: Book | null, r: MarketRules | null): number {
  if (!(balance > 0) || !book?.asks.length || !r) return 0;
  // Worst case for the fee is the lowest price it fills at: the best ask.
  const p = book.asks[0][0];
  const perDollar = (r.feeRate > 0 ? r.feeRate * (p * (1 - p)) ** Math.max(1, r.feeExponent) / p : 0) + (r.takerBps ?? 0) / 10_000;
  return Math.floor((balance / (1 + perDollar)) * 100 - 1) / 100;
}

/**
 * The most shares a resting buy at `price` can be for from `balance`: Polymarket's fee if it fills by taking, and
 * Chance's on top at the higher of its two rates (it may fill either way).
 */
export function maxLimitBuy(balance: number, price: number, book: Book | null, r: MarketRules | null): number {
  if (!(balance > 0) || !(price > 0)) return 0;
  const takes = (book?.asks[0]?.[0] ?? 2) <= price;
  const perShare = price * (1 + Math.max(r?.takerBps ?? 0, r?.makerBps ?? 0) / 10_000) + (takes && r ? feeOf(1, price, r) : 0);
  return Math.floor((balance / perShare) * 100) / 100;
}
