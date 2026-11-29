"use client";

import { useEffect, useRef, useState } from "react";
import { IconClose } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { cx } from "@/lib/cx";
import type { Book } from "@/lib/pm/data";
import { cents, shares } from "./format";

/** Heights in px, kept in step with predictions.css: one row, and the head, column names and spread together. */
const ROW = 24;
const CHROME = 82;

/**
 * One outcome's order book beside the chart: the cheapest asks just above the spread, the best bids just below,
 * each with how deep the book is to that price. A price clicked becomes the ticket's limit price.
 */
export function OrderBook({ book, outcome, onPrice, onClose }: {
  book: Book | null;
  /** The outcome it's the book of ("Yes", "Up", a team). */
  outcome: string;
  onPrice: (price: number) => void;
  onClose: () => void;
}) {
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
  // Depth: what's on offer up to each price, as a share of the deeper side's total on screen.
  const run = (rows: [number, number][]) => rows.reduce<number[]>((acc, [, s]) => [...acc, (acc[acc.length - 1] ?? 0) + s], []);
  const askDepth = run(asks), bidDepth = run(bids);
  const most = Math.max(askDepth[askDepth.length - 1] ?? 0, bidDepth[bidDepth.length - 1] ?? 0) || 1;
  const spread = asks[0] && bids[0] ? asks[0][0] - bids[0][0] : null;

  const row = (side: "ask" | "bid", [price, size]: [number, number], depth: number) => (
    <li key={`${side}${price}`}>
      <button type="button" className={cx("pm-book-row", side === "ask" ? "is-ask" : "is-bid")} onClick={() => onPrice(price)} title={`Limit at ${cents(price)}`}>
        <span className="pm-book-depth" style={{ width: `${Math.max(2, Math.round((depth / most) * 100))}%` }} aria-hidden />
        <span className="pm-book-px">{cents(price)}</span>
        <span>{shares(size)}</span>
        <span>{`$${(price * size).toLocaleString("en-US", price * size < 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`}</span>
      </button>
    </li>
  );

  return (
    <aside ref={host} className="pm-book" aria-label={`Order book for ${outcome}`}>
      <div className="pm-book-head">
        <span className="pm-book-title">Book <span>{outcome}</span></span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close the order book"><IconClose /></button>
      </div>
      <div className="pm-book-cols" aria-hidden><span>Price</span><span>Shares</span><span>Total</span></div>
      {!book ? (
        <div className="pm-book-wait" aria-busy="true">{Array.from({ length: levels * 2 }, (_, i) => <Skeleton key={i} w="100%" h={18} r={7} />)}</div>
      ) : (
        <>
          {/* Asks run up from the spread: the cheapest sits lowest, nearest the bids. */}
          <ol className="pm-book-side is-asks" aria-label="Asks">{asks.map((l, i) => row("ask", l, askDepth[i])).reverse()}</ol>
          <div className="pm-book-mid">{spread != null ? <>Spread <b>{cents(spread)}</b></> : asks.length || bids.length ? "One-sided book" : "Nobody's trading this yet"}</div>
          <ol className="pm-book-side" aria-label="Bids">{bids.map((l, i) => row("bid", l, bidDepth[i]))}</ol>
        </>
      )}
    </aside>
  );
}
