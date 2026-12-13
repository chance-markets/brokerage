"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { IconNext } from "@/components/kit/house-icons";
import { PolymarketMark } from "@/components/kit/Marks";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useMovesUI } from "@/components/moves/MovesUI";
import { useBunker } from "@/components/providers/BunkerProvider";
import { usePredictions } from "@/components/providers/PredictionsProvider";
import { useGuest } from "@/components/shell/guest";
import { CoinMark } from "@/components/trade/CoinMark";
import { cx } from "@/lib/cx";
import { formatUsd } from "@/lib/format";
import { COIN_NAMES, INTERVALS, INTERVAL_NAMES, countdown, type Interval } from "@/lib/pm/crypto";
import type { FeedEvent } from "@/lib/pm/types";
import { keep, seen, seenKey } from "@/lib/seen";
import { EventMark, FindEvents } from "./Find";
import { chance, toneOfOutcome, volume } from "./format";
import { priceDigits, useCryptoBoard, useNow } from "./useCrypto";

const INTERVAL_TABS = INTERVALS.map((v) => ({ value: v, label: v === "4h" ? "4 hours" : v === "15m" ? "15 min" : "5 min" }));
const KEY = "bunker:pm:interval";
/** Where what's hot is kept once read, so coming back shows it at once. */
const FEED = seenKey("market", "pm:feed");
type Feed = { hot: FeedEvent[]; trending: FeedEvent[] };
const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

/**
 * Predictions, the front: find anything on Polymarket, the fast crypto windows ticking live, and what's hot. Every
 * tile opens its event in the trading screen.
 */
export function PredictionsHome() {
  const guest = useGuest();
  const [interval, setIntervalPick] = useState<Interval>("5m");
  useEffect(() => {
    try { const v = localStorage.getItem(KEY); if (v === "5m" || v === "15m" || v === "4h") setIntervalPick(v); } catch {}
  }, []);
  const pick = (v: Interval) => { setIntervalPick(v); try { localStorage.setItem(KEY, v); } catch {} };

  return (
    <div className="pm-home">
      <div className="pm-home-top">
        <FindEvents big />
        {guest ? null : <AccountLine />}
      </div>
      <LiveCrypto interval={interval} onInterval={pick} />
      <HotEvents />
    </div>
  );
}

/** The Polymarket balance, one line, beside the search. */
function AccountLine() {
  const pm = usePredictions();
  const ui = useMovesUI();
  const a = pm.account;
  const cash = a?.pusd6 != null ? Number(BigInt(a.pusd6)) / 1e6 : null;
  const bets = (pm.positions ?? []).reduce((t, p) => t + p.value, 0);
  return (
    <div className="pm-acct-line">
      <PolymarketMark size={24} />
      {!a ? <Skeleton w={110} h={18} /> : a.phase !== "ready" ? <span className="pm-acct-sub">{a.phase === "stopped" || pm.openError ? "No account yet" : "Opening your account"}</span> : <span className="pm-acct-amt">{cash == null ? "" : formatUsd(cash + bets)}</span>}
      {a?.phase === "ready" ? <button type="button" className="pill pill-sm pill-tone" onClick={() => ui.open({ kind: "pmdeposit" })}>Add</button> : null}
    </div>
  );
}

function LiveCrypto({ interval, onInterval }: { interval: Interval; onInterval: (v: Interval) => void }) {
  const { rows, ends } = useCryptoBoard(interval);
  const now = useNow();
  const left = ends - now / 1000;
  return (
    <section className="pm-sec" aria-labelledby="pm-live-title">
      <div className="pm-sec-head">
        <h2 id="pm-live-title" className="t-name">Up or down</h2>
        <span className="pm-sec-sub">Each coin, the next {INTERVAL_NAMES[interval]}. <span className="pm-clock">{countdown(left)}</span> left in this one.</span>
        <Tabs value={interval} options={INTERVAL_TABS} onChange={onInterval} label="Window" size="sm" className="pm-sec-tabs" />
      </div>
      <div className="pm-coins">
        {rows.map((r) => {
          const up = r.up;
          const lead = up == null ? null : up >= 0.5 ? "long" : "short";
          return (
            <Link key={r.coin} href={`/predictions/${r.slug}`} className="pm-coin">
              <span className="pm-coin-head">
                <CoinMark coin={r.coin} size={26} />
                <span className="pm-coin-name">{COIN_NAMES[r.coin]}<small>{r.price != null ? r.price.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: priceDigits(r.price), maximumFractionDigits: priceDigits(r.price) }) : <Skeleton w={70} h={13} />}</small></span>
              </span>
              <span className="pm-coin-odds">
                {up == null ? <Skeleton w={84} h={26} r={8} /> : <><b className={cx(lead && `is-${lead}`)}>{chance(up >= 0.5 ? up : 1 - up)}</b><span>{up >= 0.5 ? "Up" : "Down"}</span></>}
              </span>
              <span className="pm-split" aria-hidden><span className="pm-split-up" style={{ width: `${Math.round((up ?? 0.5) * 100)}%` }} /></span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function HotEvents() {
  const b = useBunker();
  const { api } = b;
  // What it showed last time, at once, while it's read again.
  const [feed, setFeed] = useState<Feed | null>(() => seen<Feed>(FEED) ?? null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    // Read again every 45 seconds while the tab shows; one skipped while it was hidden is made as soon as it's back.
    let missed = false;
    const read = async (always = false) => {
      if (always || visible()) {
        missed = false;
        try {
          const r = await api<Feed>("/api/pm/feed?view=home");
          if (!stop) { setFeed(r); setError(null); keep(FEED, r); }
        } catch (e) {
          if (!stop) setError(e instanceof Error ? e.message : "Polymarket isn't answering right now.");
        }
      } else missed = true;
      if (!stop) t = setTimeout(() => void read(), 45_000);
    };
    const back = () => { if (missed && visible()) { clearTimeout(t); void read(); } };
    document.addEventListener("visibilitychange", back);
    void read(true);
    return () => { stop = true; clearTimeout(t); document.removeEventListener("visibilitychange", back); };
  }, [api]);

  // Six: two even rows of three (or three of two), never a ragged last row.
  const hot = (feed?.hot ?? []).filter((e) => e.kind !== "updown").slice(0, 6);
  const hotSlugs = new Set(hot.map((e) => e.slug));
  const busy = (feed?.trending ?? []).filter((e) => e.kind !== "updown" && !hotSlugs.has(e.slug)).slice(0, 10);

  return (
    <>
      {/* Loaded with nothing hot (Polymarket's front page didn't answer): no heading over an empty space. */}
      {feed && !hot.length ? null : (
        <section className="pm-sec" aria-labelledby="pm-hot-title">
          <div className="pm-sec-head"><h2 id="pm-hot-title" className="t-name">Hot on Polymarket</h2></div>
          {!feed && error ? <p className="pt-note">{error}</p> : null}
          <div className="pm-grid">
            {!feed && !error ? [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="pm-ev is-skel" aria-hidden><Skeleton w={44} h={44} r={12} /><Skeleton w="80%" h={18} /><Skeleton w="60%" h={14} /><Skeleton w="70%" h={14} /></div>) : null}
            {hot.map((e) => <EventTile key={e.slug} e={e} />)}
          </div>
        </section>
      )}
      {busy.length ? (
        <section className="pm-sec" aria-labelledby="pm-busy-title">
          <div className="pm-sec-head"><h2 id="pm-busy-title" className="t-name">Busiest today</h2></div>
          <div className="venue-group pm-list">
            {busy.map((e) => (
              <Link key={e.slug} href={`/predictions/${e.slug}`} className="row pm-row">
                <EventMark src={e.image} size={36} />
                <span className="row-text">
                  <span className="row-name">{e.title}</span>
                  <span className="row-sub">{lead(e)}</span>
                </span>
                <span className="row-end">
                  <span className="pm-row-vol">{volume(e.volume)} today</span>
                  <IconNext className="row-chev" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}

/** The line under an event: a match's favourite, a group's leader (they come sorted), a question's Yes. */
function lead(e: FeedEvent): string {
  const o = e.kind === "sports" ? [...e.outcomes].sort((a, b) => (b.price ?? 0) - (a.price ?? 0))[0] : e.outcomes[0];
  return o ? `${o.label} ${chance(o.price)}` : "";
}

/** One hot event: its picture, its question, and its leading outcomes with their chances. */
function EventTile({ e }: { e: FeedEvent }) {
  const sub = e.live ? "Live" : e.label && e.label !== e.title ? e.label : null;
  return (
    <Link href={`/predictions/${e.slug}`} className="pm-ev">
      <span className="pm-ev-head">
        <EventMark src={e.image} size={44} />
        <span className="pm-ev-title">{e.title}</span>
      </span>
      <span className="pm-ev-outs">
        {e.outcomes.slice(0, 3).map((o) => {
          const tone = toneOfOutcome(o.label);
          return (
            <span key={o.label} className="pm-ev-out">
              <span className={cx("pm-ev-label", tone && `is-${tone}`)}>{o.label}</span>
              <b>{chance(o.price)}</b>
            </span>
          );
        })}
      </span>
      <span className="pm-ev-foot">
        {sub ? <span className={cx(e.live && "is-live")}>{sub}</span> : null}
        <span>{volume(e.volume)}</span>
      </span>
    </Link>
  );
}
