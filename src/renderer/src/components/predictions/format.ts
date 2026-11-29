import { fmtCompact } from "@/components/trade/format";
import { shownPrice, type Quote } from "@/lib/pm/socket";
import type { PmMarket } from "@/lib/pm/types";

/** Display-only formats for Predictions. A price is a probability: 0.54 reads "54¢" on a ticket and "54%" as a chance. */

/** "54¢", "4.5¢", "<1¢", "99.9¢". Empty when there's no price. */
export function cents(p: number | null | undefined): string {
  if (p == null || !Number.isFinite(p)) return "";
  const c = p * 100;
  if (c > 0 && c < 1) return c < 0.1 ? "<0.1¢" : `${c.toFixed(1)}¢`;
  if (c > 99 && c < 100) return `${c.toFixed(1)}¢`;
  return `${Number.isInteger(Math.round(c * 10) / 10) ? Math.round(c) : c.toFixed(1)}¢`;
}

/** "54%", "<1%", ">99%". */
export function chance(p: number | null | undefined): string {
  if (p == null || !Number.isFinite(p)) return "";
  const c = p * 100;
  if (c > 0 && c < 1) return "<1%";
  if (c > 99 && c < 100) return ">99%";
  return `${Math.round(c)}%`;
}

/** "$1.9M Vol." style volume, without the label: "$1.9M". */
export const volume = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "" : "$" + fmtCompact(v));

/** A market's probability now: midpoint of the book when there is one, else the last price Polymarket shows. */
export function midOf(bid: number | null | undefined, ask: number | null | undefined, last: number | null | undefined): number | null {
  if (bid != null && ask != null && ask >= bid && ask - bid <= 0.1) return (bid + ask) / 2;
  return last ?? null;
}

/**
 * A market's chance of its first outcome: the live book once it has arrived, else what Polymarket showed at load. A
 * side of the live book that's empty stays empty: the page's old price never fills it in.
 */
export function chanceNow(m: PmMarket, q?: Quote): number | null {
  return (q ? shownPrice(q) : null) ?? midOf(m.bestBid, m.bestAsk, m.prices[0]);
}

/** "Oct 29", "Oct 29, 2027" past this year. */
export function endsOn(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Shares as people read them: "12.5", "1,204". */
export function shares(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 2 : n < 1000 ? 1 : 0 });
}

/** Which way an outcome leans, for its colour: Yes and Up are long, No and Down short, anything else (a team) ink. */
export function toneOfOutcome(label: string): "long" | "short" | undefined {
  const l = label.toLowerCase();
  if (l === "yes" || l === "up") return "long";
  if (l === "no" || l === "down") return "short";
  return undefined;
}
