"use client";

import Link from "next/link";
import { notFound } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconBack, IconFind } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useGuest } from "@/components/shell/guest";
import { cx } from "@/lib/cx";
import { HISTORY_RANGES, type HistoryRange } from "@/lib/pm/chart";
import { loadEvent } from "@/lib/pm/data";
import type { Quote } from "@/lib/pm/socket";
import type { PmEvent, PmMarket } from "@/lib/pm/types";
import { keep, seen, seenKey } from "@/lib/seen";
import { PmBets } from "./Bets";
import { ChartModeTabs, ResolutionRules, useChartMode } from "./ChartControls";
import { EventMark } from "./Find";
import { OrderBook } from "./OrderBook";
import { useBook, useBookOpen } from "./useBook";
import { PmAccountCard } from "./PmAccount";
import { ProbChart } from "./ProbChart";
import { PmTicket } from "./Ticket";
import { cents, chance, chanceNow, endsOn, volume } from "./format";
import { useLiveQuotes } from "./useLive";

const RANGES = HISTORY_RANGES.map((value) => ({ value, label: value === "max" ? "All" : value.toUpperCase() }));

/** Where an event is kept once read, so coming back to it shows it at once. */
const eventKey = (slug: string) => seenKey("market", "pm:event", slug);

/**
 * An event, read now and again every half minute (prices in it move; the live ones come from the socket). One seen
 * before shows at once, as it was, while it's read again.
 */
function useEvent(slug: string) {
  const [event, setEvent] = useState<PmEvent | null | undefined>(() => seen<PmEvent>(eventKey(slug)));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const k = eventKey(slug);
    setEvent(seen<PmEvent>(k));
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ctl = new AbortController();
    const read = async () => {
      try {
        const e = await loadEvent(slug, ctl.signal);
        if (!stop) { setEvent(e); setError(null); if (e) keep(k, e); }
      } catch (e) {
        if (!stop && !(e instanceof DOMException && e.name === "AbortError")) setError(e instanceof Error ? e.message : "Polymarket isn't answering right now.");
      }
      if (!stop) t = setTimeout(read, 30_000);
    };
    void read();
    return () => { stop = true; clearTimeout(t); ctl.abort(); };
  }, [slug]);
  return { event, error };
}

/** Live best bid, ask and last trade for tokens on screen, redrawn as they move (every 120 ms at most). */
export function useQuotes(tokenIds: string[]): Record<string, Quote> {
  const live = useLiveQuotes(tokenIds, 120);
  return useMemo(() => Object.fromEntries(live), [live]);
}

/** A market's chance of Yes now: the live book, else what Polymarket last showed. */
const chanceOf = (m: PmMarket, q?: Quote) => chanceNow(m, q);

/**
 * One event as a trading screen, laid out like Perps: its markets down the side (when it has more than one), the
 * chosen market's chance over time above your bets, and the account over the ticket.
 */
export function EventScreen({ slug }: { slug: string }) {
  // A visitor has no bets or account here: the chart takes the column, and the ticket asks them to sign in.
  const guest = useGuest();
  const { event, error } = useEvent(slug);
  const [selected, setSelected] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<0 | 1>(0);
  const [range, setRange] = useState<HistoryRange>("1w");
  const [mode, setMode] = useChartMode();
  const [q, setQ] = useState("");

  // One-of-many events (candidates, ranges) read best by chance; anything else (a match and its side bets) keeps
  // Polymarket's own order, which puts the main market first.
  const markets = useMemo(() => {
    const all = (event?.markets ?? []).filter((m) => !m.closed || (event?.markets.length ?? 0) === 1);
    return all.length > 1 && event?.negRisk ? [...all].sort((a, b) => (b.prices[0] ?? 0) - (a.prices[0] ?? 0)) : all;
  }, [event]);
  const market = markets.find((m) => m.id === selected) ?? markets[0] ?? null;
  const many = markets.length > 1;
  const quotes = useQuotes(useMemo(() => {
    const ids = markets.slice(0, 40).map((m) => m.tokenIds[0]);
    if (market && !ids.includes(market.tokenIds[0])) ids.push(market.tokenIds[0]);
    return ids;
  }, [markets, market]));
  const live = market ? chanceOf(market, quotes[market.tokenIds[0]]) : null;
  const pick = (m: PmMarket) => { setSelected(m.id); setOutcome(0); };
  const book = useBook(market ? market.tokenIds[outcome] : null);
  const chartRow = useRef<HTMLDivElement>(null);
  const [bookOpen, setBookOpen] = useBookOpen(chartRow, !!market);
  const [limitAt, setLimitAt] = useState<{ price: number; n: number } | null>(null);

  if (event === null) notFound();
  const shown = q.trim() ? markets.filter((m) => m.label.toLowerCase().includes(q.trim().toLowerCase())) : markets;

  return (
    <div className={cx("term pm-term", !many && "is-single", guest && "is-guest")}>
      {many ? (
        <section className="tile term-markets pm-outcomes" aria-label="Markets in this event">
          {markets.length > 8 ? (
            <div className="ml-search input-wrap">
              <IconFind />
              <input className="input" type="text" aria-label="Find a market" placeholder="Find a market" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" spellCheck={false} />
            </div>
          ) : null}
          <ul className="ml-rows" role="listbox" aria-label="Markets">
            {shown.map((m) => {
              const c = chanceOf(m, quotes[m.tokenIds[0]]);
              return (
                <li key={m.id} role="option" aria-selected={m.id === market?.id} className="ml-row pm-out-row" onClick={() => pick(m)}>
                  <span className="ml-name pm-out-name">{m.label}<small>{volume(m.volume)}</small></span>
                  <span className="ml-px"><b className="pm-out-chance">{chance(c)}</b><small>{m.outcomes[0]} {cents(c)}</small></span>
                </li>
              );
            })}
            {!shown.length ? <li className="ml-note">No market matches {q.trim()}.</li> : null}
          </ul>
        </section>
      ) : null}

      <section className="tile term-chart" aria-label="Chart">
        <div className="pm-crumbs">
          <Link href="/predictions" className="text-action is-quiet is-back"><IconBack />Predictions</Link>
        </div>
        <div className="mh pm-mh">
          <div className="mh-id">
            {event ? <EventMark src={event.image} size={44} /> : <Skeleton w={44} h={44} r={12} />}
            <span className="mh-title">
              <span className="pm-title-row">
                <span className="mh-coin pm-mh-title">{event?.title ?? <Skeleton w={260} h={20} />}</span>
                {event && market ? <ResolutionRules key={market.id} event={event} market={market} /> : null}
              </span>
              {many && market ? <small>{market.label}</small> : event ? <small>{market?.question !== event.title ? market?.question : `Ends ${endsOn(market?.endDate ?? event.endDate)}`}</small> : null}
            </span>
          </div>
          <div className="pm-mh-chance">
            {live != null ? <><b>{chance(live)}</b><span>chance{market ? ` of ${market.outcomes[0]}` : ""}</span></> : <Skeleton w={110} h={30} r={10} />}
          </div>
          <div className="mh-stats">
            <div className="mh-stat"><span>Volume</span><b>{volume(event?.volume) || <Skeleton w={58} h={16} />}</b></div>
            <div className="mh-stat"><span>Ends</span><b>{endsOn(market?.endDate ?? event?.endDate) || "Open"}</b></div>
            {many ? <div className="mh-stat"><span>Markets</span><b>{markets.length}</b></div> : null}
          </div>
        </div>
        <div className="pm-chart-row" ref={chartRow}>
          {market ? <ProbChart key={market.tokenIds[0]} tokenId={market.tokenIds[0]} range={range} mode={mode} /> : error ? <div className="pc-host"><p className="pc-note" role="status">{error}</p></div> : <div className="pc-host"><span className="skel pc-skel" aria-hidden /></div>}
          {bookOpen && market ? <OrderBook book={book} outcome={market.outcomes[outcome]} onPrice={(price) => setLimitAt((x) => ({ price, n: (x?.n ?? 0) + 1 }))} onClose={() => setBookOpen(false)} /> : null}
        </div>
        <div className="tf">
          <Tabs value={range} options={RANGES} onChange={setRange} label="Chart range" size="sm" />
          <ChartModeTabs mode={mode} onChange={setMode} />
          {bookOpen || !market ? null : <button type="button" className="text-action is-quiet" onClick={() => setBookOpen(true)}>Order book</button>}
          <a className="tf-credit" href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">Charts by TradingView</a>
        </div>
      </section>

      {guest ? null : <section className="tile term-trades" aria-label="Your bets"><PmBets /></section>}
      <div className="term-side">
        {guest ? null : <PmAccountCard />}
        <PmTicket market={market} outcome={outcome} onOutcome={setOutcome} book={book} limitAt={limitAt} oneOfMany={!!event?.negRisk && markets.length > 1} others={Math.max(0, markets.length - 1)} />
      </div>
    </div>
  );
}
