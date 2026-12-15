"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconBack } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import { useGuest } from "@/components/shell/guest";
import { CoinMark } from "@/components/trade/CoinMark";
import { cx } from "@/lib/cx";
import { COIN_NAMES, INTERVALS, INTERVAL_SECS, countdown, followPrice, windowLabel, windowSlug, windowStart, type Coin, type Interval, type Tick } from "@/lib/pm/crypto";
import { loadEvent } from "@/lib/pm/data";
import type { CryptoWindowInfo, PmEvent } from "@/lib/pm/types";
import { PmBets } from "./Bets";
import { ChartModeTabs, ResolutionRules, useChartMode } from "./ChartControls";
import { useQuotes } from "./EventScreen";
import { LiveChart } from "./LiveChart";
import { OrderBook } from "./OrderBook";
import { useBook, useBookOpen } from "./useBook";
import { PmAccountCard } from "./PmAccount";
import { PmTicket } from "./Ticket";
import { chance, chanceNow } from "./format";
import { priceDigits, useCryptoBoard, useNow } from "./useCrypto";

const INTERVAL_TABS = INTERVALS.map((v) => ({ value: v, label: v }));
const usdAt = (v: number, digits: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
const ZOOMS = [{ label: "30s", value: "30" }, { label: "1m", value: "60" }, { label: "5m", value: "300" }] as const;
type Zoom = (typeof ZOOMS)[number]["value"];
const ZOOM_KEY = "bunker:pm:zoom";
/** Keep this much of the live price in memory: enough for the widest view. */
const KEEP_SECS = 20 * 60;

/** The live Chainlink price of a coin (the 60-second TWAP the windows settle on): the feed's snapshot, then a point a second. */
function useLivePrice(coin: Coin) {
  const { token } = useBunker();
  const [points, setPoints] = useState<Tick[]>([]);
  const [open, setOpen] = useState(false);
  const buf = useRef<Tick[]>([]);
  useEffect(() => {
    buf.current = [];
    setPoints([]);
    const trim = (b: Tick[]) => { const cut = (b[b.length - 1]?.time ?? 0) - KEEP_SECS; while (b.length && b[0].time < cut) b.shift(); return b; };
    const stop = followPrice(coin, token, {
      // A snapshot can come after ticks (the server's own feed reconnected): merge it in, a point per second.
      snapshot: (ts) => {
        const byTime = new Map(buf.current.map((t) => [t.time, t]));
        for (const t of ts) byTime.set(t.time, t);
        buf.current = trim([...byTime.values()].sort((a, b) => a.time - b.time));
        setPoints([...buf.current]);
      },
      tick: (t) => {
        const b = buf.current;
        if (b.length && t.time <= b[b.length - 1].time) return;
        b.push(t);
        trim(b);
        setPoints([...b]);
      },
      state: setOpen,
    });
    return stop;
  }, [coin, token]);
  return { points, value: points.length ? points[points.length - 1].value : null, open };
}

/** How windows ended, by coin, interval and start. A result never changes, so the next window shows it straight away. */
const ENDED = new Map<string, "up" | "down">();
const endedKey = (coin: Coin, interval: Interval, start: number) => `${coin}:${interval}:${start}`;

/** The window's price to beat and the results before it, from Polymarket (through the server: it sends no CORS). */
function useWindowInfo(coin: Coin, interval: Interval, start: number, ended: boolean) {
  const { api } = useBunker();
  const [info, setInfo] = useState<CryptoWindowInfo | null>(null);
  useEffect(() => {
    setInfo(null);
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      let next = 3_000;
      try {
        const r = await api<CryptoWindowInfo>(`/api/pm/feed?view=crypto&symbol=${coin}&interval=${interval}&start=${start}`);
        if (stop) return;
        setInfo(r);
        // Quick until the price to beat is known, then slow; once the window has settled, not again.
        if (r.completed && r.closePrice != null) return;
        next = r.priceToBeat == null ? 3_000 : ended ? 4_000 : 15_000;
      } catch { /* the next read tries again */ }
      if (!stop) t = setTimeout(read, next);
    };
    void read();
    return () => { stop = true; clearTimeout(t); };
  }, [coin, interval, start, ended, api]);
  return info;
}

/**
 * A crypto window as a trading screen: the coins down the side, the live price against the price to beat with the
 * windows before and after it underneath, and the ticket. When the window ends it moves on to the next one by itself.
 */
export function CryptoScreen({ coin, interval, start }: { coin: Coin; interval: Interval; start: number }) {
  // A visitor has no bets or account here: the chart takes the column, and the ticket asks them to sign in.
  const guest = useGuest();
  const router = useRouter();
  const now = useNow();
  const secs = INTERVAL_SECS[interval];
  const ends = start + secs;
  const nowSec = now / 1000;
  const left = ends - nowSec;
  const current = windowStart(interval, nowSec);
  const ended = left <= 0;
  // Arriving on the live window (or one still to come) follows the windows on; a window from the past stays put.
  const following = useRef(start >= current);
  useEffect(() => { following.current = start >= windowStart(interval, Date.now() / 1000); }, [start, interval]);

  const [event, setEvent] = useState<PmEvent | null | undefined>(undefined);
  useEffect(() => {
    setEvent(undefined);
    const ctl = new AbortController();
    loadEvent(windowSlug(coin, interval, start), ctl.signal).then(setEvent, () => setEvent(null));
    return () => ctl.abort();
  }, [coin, interval, start]);
  const market = event?.markets[0] ?? null;
  const [outcome, setOutcome] = useState<0 | 1>(0);
  const book = useBook(market ? market.tokenIds[outcome] : null);
  const chartRow = useRef<HTMLDivElement>(null);
  const [bookOpen, setBookOpen] = useBookOpen(chartRow, !!market);
  const [limitAt, setLimitAt] = useState<{ price: number; n: number } | null>(null);

  const price = useLivePrice(coin);
  const info = useWindowInfo(coin, interval, start, ended);
  const board = useCryptoBoard(interval);
  const quotes = useQuotes(useMemo(() => (market ? [market.tokenIds[0]] : []), [market]));
  const q = market ? quotes[market.tokenIds[0]] : undefined;
  const up = market ? chanceNow(market, q) : null;

  // Following the live window: when it ends, show how it settled for a moment, then move on to the next one.
  useEffect(() => {
    if (!following.current || !ended) return;
    const t = setTimeout(() => router.replace(`/predictions/${windowSlug(coin, interval, windowStart(interval, Date.now() / 1000))}`), 2_500);
    return () => clearTimeout(t);
  }, [ended, coin, interval, router]);

  const [zoom, setZoom] = useState<Zoom>("60");
  const [mode, setMode] = useChartMode();
  useEffect(() => { try { const v = localStorage.getItem(ZOOM_KEY); if (v === "30" || v === "60" || v === "300") setZoom(v); } catch {} }, []);
  const pickZoom = (v: Zoom) => { setZoom(v); try { localStorage.setItem(ZOOM_KEY, v); } catch {} };

  const ptb = info?.priceToBeat ?? null;
  const p = ended && info?.closePrice != null ? info.closePrice : price.value;
  const diff = p != null && ptb != null ? p - ptb : null;
  const digits = priceDigits(ptb ?? p);
  const money = (v: number | null) => (v == null ? "" : usdAt(v, digits));
  const settled = ended && info?.completed && info.closePrice != null && ptb != null ? (info.closePrice >= ptb ? "Up" : "Down") : null;

  // The strip, always the same eight: the five windows before this one (how they ended, once known), this one and
  // the next two. Results are kept as they come, so the next window starts with them.
  for (const r of info?.past ?? []) {
    const t = Math.round(Date.parse(r.start) / 1000 / secs) * secs;
    if (r.outcome && Number.isFinite(t)) ENDED.set(endedKey(coin, interval, t), r.outcome);
  }
  if (settled) ENDED.set(endedKey(coin, interval, start), settled === "Up" ? "up" : "down");
  const strip = [-5, -4, -3, -2, -1, 0, 1, 2].map((k) => {
    const at = start + k * secs;
    const outcome = k <= 0 ? ENDED.get(endedKey(coin, interval, at)) ?? null : null;
    return { start: at, outcome, reading: k < 0 && !outcome && !info };
  });

  return (
    <div className={cx("term pm-term pm-crypto", guest && "is-guest")}>
      <section className="tile term-markets pm-outcomes" aria-label="Coins">
        <ul className="ml-rows" role="listbox" aria-label="Coins">
          {board.rows.map((r) => (
            <li key={r.coin} role="option" aria-selected={r.coin === coin} className="ml-row">
              <Link href={`/predictions/${r.slug}`} className="pm-coin-row" replace>
                <CoinMark coin={r.coin} size={24} />
                <span className="ml-name">{r.coin}<small>{r.price != null ? usdAt(r.price, r.price >= 1000 ? 0 : priceDigits(r.price)) : COIN_NAMES[r.coin]}</small></span>
                <span className="ml-px">
                  {r.up == null ? <Skeleton w={44} h={15} /> : <b className={r.up >= 0.5 ? "is-long" : "is-short"}>{chance(r.up >= 0.5 ? r.up : 1 - r.up)}</b>}
                  <small>{r.up == null ? "" : r.up >= 0.5 ? "Up" : "Down"}</small>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="tile term-chart pm-crypto-chart" aria-label="Chart">
        <div className="pm-crumbs">
          <Link href="/predictions" className="text-action is-quiet is-back"><IconBack />Predictions</Link>
          <Tabs value={interval} options={INTERVAL_TABS} onChange={(v) => router.replace(`/predictions/${windowSlug(coin, v, windowStart(v, Date.now() / 1000))}`)} label="Window length" size="sm" />
        </div>
        <div className="mh pm-mh">
          <div className="mh-id">
            <CoinMark coin={coin} size={34} />
            <span className="mh-title">
              <span className="pm-title-row">
                <span className="mh-coin">{COIN_NAMES[coin]} up or down</span>
                {event && market ? <ResolutionRules key={market.id} event={event} market={market} /> : null}
              </span>
              <small>{windowLabel(start, interval)}</small>
            </span>
          </div>
          <div className="pm-clockface" role="timer" aria-live="off">
            {settled ? <><b className={settled === "Up" ? "is-long" : "is-short"}>{settled}</b><span>it ended</span></> : ended ? <><b>Settling</b><span>{following.current ? "next window shortly" : "this window"}</span></> : start > nowSec ? <><b>{countdown(start - nowSec)}</b><span>until it starts</span></> : <><b>{countdown(left)}</b><span>left</span></>}
          </div>
          <div className="mh-stats">
            <div className="mh-stat"><span>Price to beat</span><b>{ptb != null ? money(ptb) : start > nowSec ? "Set at the start" : <Skeleton w={96} h={16} />}</b></div>
            <div className="mh-stat"><span>{ended ? "Final" : "Now"}</span><b className={cx(diff != null && (diff >= 0 ? "is-long" : "is-short"))}>{p != null ? money(p) : <Skeleton w={96} h={16} />}</b></div>
            <div className="mh-stat"><span>Difference</span><b className={cx(diff != null && (diff >= 0 ? "is-long" : "is-short"))}>{diff != null ? `${diff >= 0 ? "+" : "−"}${money(Math.abs(diff))}` : " "}</b></div>
            <div className="mh-stat"><span>Chance of Up</span><b>{up != null ? chance(up) : <Skeleton w={52} h={16} />}</b></div>
          </div>
        </div>
        <div className="pm-chart-row" ref={chartRow}>
          <LiveChart points={price.points} value={price.value} priceToBeat={ptb} windowSecs={Number(zoom)} digits={digits} mode={mode} />
          {bookOpen && market ? <OrderBook book={book} outcome={market.outcomes[outcome]} onPrice={(p) => setLimitAt((x) => ({ price: p, n: (x?.n ?? 0) + 1 }))} onClose={() => setBookOpen(false)} /> : null}
        </div>
        <div className="pm-strip" role="list" aria-label="Windows">
          {strip.map((w) => {
            const here = w.start === start;
            const live = w.start === current;
            return (
              <Link
                key={w.start}
                role="listitem"
                href={`/predictions/${windowSlug(coin, interval, w.start)}`}
                replace
                className={cx("pm-win", here && "is-here", w.outcome && `is-${w.outcome === "up" ? "long" : "short"}`)}
                aria-current={here ? "page" : undefined}
              >
                <span className="pm-win-bar" aria-hidden />
                <span className="pm-win-time">{windowLabel(w.start, interval).split("–")[0]}</span>
                <span className="pm-win-what">{w.reading ? <Skeleton w={40} h={15} /> : w.outcome ? (w.outcome === "up" ? "Up" : "Down") : live ? "Now" : w.start > current ? "Next" : ""}</span>
              </Link>
            );
          })}
        </div>
        <div className="tf">
          <Tabs value={zoom} options={ZOOMS.map((z) => ({ label: z.label, value: z.value }))} onChange={pickZoom} label="Chart span" size="sm" />
          <ChartModeTabs mode={mode} onChange={setMode} />
          {bookOpen || !market ? null : <button type="button" className="text-action is-quiet" onClick={() => setBookOpen(true)}>Order book</button>}
          {!price.open && !price.points.length ? <span className="tf-live" role="status">Connecting to the price feed</span> : null}
        </div>
      </section>

      {guest ? null : <section className="tile term-trades" aria-label="Your bets"><PmBets /></section>}
      <div className="term-side">
        {guest ? null : <PmAccountCard />}
        <PmTicket market={event === undefined ? null : market} outcome={outcome} onOutcome={setOutcome} book={book} limitAt={limitAt} />
      </div>
    </div>
  );
}
