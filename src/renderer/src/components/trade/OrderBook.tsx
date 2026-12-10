"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IconClose } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { cx } from "@/lib/cx";
import type { PerpMarket } from "@/lib/hl/types";
import { fmtCompact, fmtPx, fmtSize } from "./format";
import { bookSteps, stepLabel, useBookUnit, usePerpBook } from "./useBook";

/** Heights in px, kept in step with the book's styles: one row, and the head, filters, column names and spread together. */
const ROW = 24;
const CHROME = 114;

/** Dollars: cents under $100, whole dollars to $100K, then short ("$1.2M"). */
const usd = (v: number) =>
  v < 100 ? `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  : v < 100_000 ? `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
  : `$${fmtCompact(v)}`;

/**
 * A market's order book beside the chart, drawn like the one on Predictions: the lowest asks just above the spread,
 * the best bids just below, each with how deep the book is to that price. Its prices can be grouped into coarser steps
 * (Hyperliquid adds the levels up), and its sizes counted in dollars or in the market's own units, Total running up from
 * the spread. A price clicked becomes the ticket's limit price, once the book is live: the one last shown, there at
 * once while the live one comes, is only to look at.
 */
export function OrderBook({ market, onPrice, onClose }: { market: PerpMarket; onPrice: (price: number) => void; onClose: () => void }) {
  const id = useId();
  // Grouping starts at the market's own tick on every market; the steps follow the price's size, not its every move.
  const mag = market.markPx ? Math.floor(Math.log10(market.markPx)) : null;
  const steps = useMemo(() => (market.markPx ? bookSteps(market.markPx, market.szDecimals) : []), [mag, market.szDecimals]); // eslint-disable-line react-hooks/exhaustive-deps
  const [stepAt, setStepAt] = useState(0);
  useEffect(() => { setStepAt(0); }, [market.coin]);
  const step = steps[Math.min(stepAt, steps.length - 1)] ?? null;
  const [unit, setUnit] = useBookUnit();
  const { book, live } = usePerpBook(market.coin, step?.group ?? null);

  // As many whole levels a side as the height allows (never a row cut in half): at least one, at most ten. Measured
  // before the first paint, so a book that's there at once opens at its full height.
  const host = useRef<HTMLElement>(null);
  const [levels, setLevels] = useState(4);
  useLayoutEffect(() => {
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
  // Each level in the unit shown, and the running total from the spread out; depth is that total against the deeper side's.
  const amount = ([price, size]: [number, number]) => (unit === "usd" ? price * size : size);
  const run = (rows: [number, number][]) => rows.reduce<number[]>((acc, l) => [...acc, (acc[acc.length - 1] ?? 0) + amount(l)], []);
  const askTotal = run(asks), bidTotal = run(bids);
  const most = Math.max(askTotal[askTotal.length - 1] ?? 0, bidTotal[bidTotal.length - 1] ?? 0) || 1;
  const spread = asks[0] && bids[0] ? asks[0][0] - bids[0][0] : null;
  const mid = asks[0] && bids[0] ? (asks[0][0] + bids[0][0]) / 2 : null;
  // Grouped prices show the step's decimals ("91", not "91.000"); as they are, the market's own.
  const dec = step?.group ? Math.max(0, Math.ceil(-Math.log10(step.step) - 1e-9)) : market.pxDecimals;
  const px = (p: number) => fmtPx(p, dec);
  const count = (v: number) => (unit === "usd" ? usd(v) : v < 100_000 ? fmtSize(v, market.szDecimals) : fmtCompact(v));

  const row = (side: "ask" | "bid", level: [number, number], total: number) => (
    <li key={`${side}${level[0]}`}>
      <button type="button" className={cx("pm-book-row", side === "ask" ? "is-ask" : "is-bid")} onClick={() => onPrice(level[0])} disabled={!live} title={`Limit at ${px(level[0])}`}>
        <span className="pm-book-depth" style={{ width: `${Math.max(2, Math.round((total / most) * 100))}%` }} aria-hidden />
        <span className="pm-book-px">{px(level[0])}</span>
        <span>{count(amount(level))}</span>
        <span>{count(total)}</span>
      </button>
    </li>
  );

  return (
    <aside ref={host} className="pm-book" aria-label={`Order book for ${market.name}`}>
      <div className="pm-book-head">
        <span className="pm-book-title">Book <span>{market.name}</span></span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close the order book"><IconClose /></button>
      </div>
      <div className="pb-filters">
        <label className="pb-pick" htmlFor={id + "-step"}>
          <span className="sr-only">Group prices by</span>
          <select id={id + "-step"} value={Math.min(stepAt, Math.max(0, steps.length - 1))} onChange={(e) => setStepAt(Number(e.target.value))} disabled={steps.length < 2}>
            {steps.length ? steps.map((s, i) => <option key={s.step} value={i}>{stepLabel(s.step)}</option>) : <option value={0}>–</option>}
          </select>
        </label>
        <label className="pb-pick" htmlFor={id + "-unit"}>
          <span className="sr-only">Count sizes in</span>
          <select id={id + "-unit"} value={unit} onChange={(e) => setUnit(e.target.value === "coin" ? "coin" : "usd")}>
            <option value="usd">USD</option>
            <option value="coin">{market.name}</option>
          </select>
        </label>
      </div>
      <div className="pm-book-cols" aria-hidden><span>Price</span><span>Size</span><span>Total</span></div>
      {!book ? (
        <div className="pm-book-wait" aria-busy="true">{Array.from({ length: levels * 2 }, (_, i) => <Skeleton key={i} w="100%" h={18} r={7} />)}</div>
      ) : (
        <>
          {/* Asks run up from the spread: the lowest sits lowest, nearest the bids. */}
          <ol className="pm-book-side is-asks" aria-label="Asks">{asks.map((l, i) => row("ask", l, askTotal[i])).reverse()}</ol>
          <div className="pm-book-mid">
            {spread != null && mid ? <>Spread <b>{px(spread)}</b><span className="pb-pct">{`${((spread / mid) * 100).toFixed(3)}%`}</span></>
              : asks.length || bids.length ? "One-sided book" : "Nobody's trading this right now"}
          </div>
          <ol className="pm-book-side" aria-label="Bids">{bids.map((l, i) => row("bid", l, bidTotal[i]))}</ol>
        </>
      )}
    </aside>
  );
}
