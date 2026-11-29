import { formatUsd } from "@/lib/format";
import type { DvSettlementRow } from "@/lib/dv/history";
import { fmtPrice, nameParts, shortOf, type DvOption } from "@/lib/dv/market";
import type { DvPlaced, DvSide } from "./OptionsProvider";

const sized = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 5 });

/** Said when closes still waiting had to go, so they could never sell (or buy back) more than is held. */
const trimmedWords = (n?: number) => (!n ? "" : n === 1 ? " The close waiting in Orders was cancelled." : ` The ${n} closes waiting in Orders were cancelled.`);

/**
 * What an order did, as its toast says it: what filled and at what price, or that it's waiting in Orders. `held` is
 * what the order closes from (a close), so the title can say it closed all of it or part. Null when nothing was there:
 * the caller says so beside the button instead.
 */
export function placedWords(o: DvOption, side: DvSide, amount: number, out: DvPlaced, held?: number): { title: string; body: string; cheer?: boolean } | null {
  const name = shortOf(o.name);
  switch (out.kind) {
    case "filled": {
      const title = held != null ? (out.filled + 1e-12 < held ? `Closed part of your ${name}` : `Closed your ${name}`) : `${side === "buy" ? "Bought" : "Sold"} ${name}`;
      return { title, body: `${sized(out.filled)} ${o.currency} at ${fmtPrice(out.avgPrice)}.${trimmedWords(out.trimmed)}`, cheer: true };
    }
    case "part":
      return {
        title: held != null ? `Closed part of your ${name}` : `${side === "buy" ? "Bought" : "Sold"} part of it`,
        body: `${sized(out.filled)} of ${sized(amount)} ${o.currency} at ${fmtPrice(out.avgPrice)}. ${out.rests ? `The rest waits at ${out.price} in Orders.` : "The rest didn't fill."}${trimmedWords(out.trimmed)}`,
      };
    case "resting":
      return held != null
        ? { title: `Closing your ${name}`, body: `Your order to close ${sized(amount)} ${o.currency} at ${out.price} is in. It's in Orders.` }
        : { title: "Order placed", body: `${side === "buy" ? "Buy" : "Sell"} ${sized(amount)} ${o.currency} of the ${name} at ${out.price}. It fills when the price gets there.` };
    case "none":
      return null;
  }
}

/** Said beside the button when a market order found no one at its price. */
export const NOTHING_THERE = "Nothing was there at that price, so nothing was bought or sold.";

/**
 * What an expiry did, as its toast says it: where the underlying ended, and what that paid (or cost, for a short), or
 * that it paid nothing. Cheerful when it made money.
 */
export function settledWords(s: DvSettlementRow): { title: string; body: string; cheer: boolean } {
  const name = shortOf(s.name);
  const currency = nameParts(s.name)?.currency ?? "It";
  const ended = `${currency} ended at ${s.price.toLocaleString("en-US", { maximumFractionDigits: s.price < 10 ? 4 : 2 })}`;
  const overall = s.pnl == null ? "" : ` ${formatUsd(s.pnl, { sign: true })} overall.`;
  const cheer = (s.pnl ?? s.value) > 0;
  if (s.amount > 0) {
    return s.value > 0
      ? { title: `Your ${name} paid out`, body: `${ended}, so it paid ${formatUsd(s.value)}.${overall}`, cheer }
      : { title: `Your ${name} expired`, body: `${ended}, so it paid nothing.${overall}`, cheer };
  }
  return s.value < 0
    ? { title: `Your ${name} settled`, body: `${ended}, so it cost ${formatUsd(-s.value)}.${overall}`, cheer }
    : { title: `Your ${name} expired`, body: `${ended}, so you keep what it brought in.${overall}`, cheer };
}
