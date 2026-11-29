"use client";

import { useEffect, useRef, useState } from "react";
import { IconClose } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { fmtCompact } from "@/components/trade/format";
import { cx } from "@/lib/cx";
import { optionPx, optionWords, stepDecimals, type DvOption } from "@/lib/dv/market";
import { useOptions } from "./OptionsProvider";

/** Heights in px, kept in step with the book's styles: one row, and the head, column names and spread together. */
const ROW = 24;
const CHROME = 82;

/**
 * The picked option's order book beside the chain, drawn like the one beside Perps' chart: the lowest asks just above
 * the spread, the best bids just below, each with what's on offer there and how deep the book runs from the spread. A
 * price tapped becomes the ticket's: an ask buys at it, a bid sells. Each side keeps its rows when the book is thinner,
 * so the spread stays put as quotes come and go.
 */
export function OptionBook({ option, onClose }: { option: DvOption; onClose: () => void }) {
  const o = useOptions();
  const book = o.depth;

  // As many whole levels a side as the height allows (never a row cut in half): at least one, at most ten.
  const host = useRef<HTMLElement>(null);
  const [levels, setLevels] = useState(4);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const fit = () => setLevels(Math.max(1, Math.min(10, Math.floor((el.clientHeight - CHROME) / 2 / ROW))));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const asks = (book?.asks ?? []).slice(0, levels);
  const bids = (book?.bids ?? []).slice(0, levels);
  const run = (rows: [number, number][]) => rows.reduce<number[]>((acc, [, amt]) => [...acc, (acc[acc.length - 1] ?? 0) + amt], []);
  const askTotal = run(asks), bidTotal = run(bids);
  const most = Math.max(askTotal[askTotal.length - 1] ?? 0, bidTotal[bidTotal.length - 1] ?? 0) || 1;
  const spread = asks[0] && bids[0] ? asks[0][0] - bids[0][0] : null;
  const mid = asks[0] && bids[0] ? (asks[0][0] + bids[0][0]) / 2 : null;
  const dec = stepDecimals(option.step);
  const size = (v: number) => (v >= 100_000 ? fmtCompact(v) : v.toLocaleString("en-US", { maximumFractionDigits: dec }));
  const px = (v: number) => optionPx(v, option.tick);
  const strike = `${option.strike.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${option.call ? "call" : "put"}`;

  const row = (side: "ask" | "bid", level: [number, number], total: number) => (
    <li key={`${side}${level[0]}`}>
      <button
        type="button"
        className={cx("pm-book-row", side === "ask" ? "is-ask" : "is-bid")}
        onClick={() => o.select(option, side === "ask" ? "buy" : "sell", level[0])}
        aria-label={`${side === "ask" ? "Buy" : "Sell"} at ${px(level[0])}: ${size(level[1])} ${option.currency} there`}
      >
        <span className="pm-book-depth" style={{ width: `${Math.max(2, Math.round((total / most) * 100))}%` }} aria-hidden />
        <span className="pm-book-px">{px(level[0])}</span>
        <span>{size(level[1])}</span>
        <span>{size(total)}</span>
      </button>
    </li>
  );
  const pad = (have: number, side: string) => Array.from({ length: Math.max(0, levels - have) }, (_, i) => <li key={`${side}-${i}`} className="ob-pad" aria-hidden />);
  const waiting = (side: string) => Array.from({ length: levels }, (_, i) => <li key={`${side}-${i}`} className="ob-pad"><Skeleton w="100%" h={16} r={6} /></li>);

  return (
    <aside ref={host} className="pm-book ob" aria-label={`Order book for the ${optionWords(option)}`} aria-busy={!book || undefined}>
      <div className="pm-book-head">
        <span className="pm-book-title">Book <span>{strike}</span></span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close the order book"><IconClose /></button>
      </div>
      <div className="pm-book-cols" aria-hidden><span>Price</span><span>Size</span><span>Total</span></div>
      {/* Asks run up from the spread: the lowest sits lowest, nearest the bids. */}
      <ol className="pm-book-side" aria-label="Asks">{book ? [...pad(asks.length, "a"), ...asks.map((l, i) => row("ask", l, askTotal[i])).reverse()] : waiting("a")}</ol>
      <div className="pm-book-mid">
        {!book ? <Skeleton w={110} h={14} />
          : spread != null && mid ? <>Spread <b>{px(spread)}</b><span className="pb-pct">{`${((spread / mid) * 100).toFixed(1)}%`}</span></>
          : asks.length || bids.length ? "One-sided book" : "Nobody's quoting this right now"}
      </div>
      <ol className="pm-book-side" aria-label="Bids">{book ? [...bids.map((l, i) => row("bid", l, bidTotal[i])), ...pad(bids.length, "b")] : waiting("b")}</ol>
    </aside>
  );
}
