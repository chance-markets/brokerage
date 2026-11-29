"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { IconUpRight } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { usePredictions } from "@/components/providers/PredictionsProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { cx } from "@/lib/cx";
import { formatUsd, formatWhen } from "@/lib/format";
import type { PmActivity, PmClosed, PmOrder, PmPosition } from "@/lib/pm/types";
import { BetShareDialog, betCardOf, type BetCardData } from "./BetCard";
import { EventMark } from "./Find";
import { cents, shares, toneOfOutcome } from "./format";
import { useLivePositions } from "./useLive";

type Tab = "bets" | "orders" | "history";

/** Open bets, resting orders and past activity, under three tabs. Winnings that resolved are collected from here. */
export function PmBets() {
  const pm = usePredictions();
  const live = useLivePositions();
  const [tab, setTab] = useState<Tab>("bets");
  const ready = pm.account?.phase === "ready";
  const n = (k: number | undefined) => (k == null ? null : <span className="pt-count">{k}</span>);
  const tabs: { value: Tab; label: ReactNode; id: string; controls: string }[] = [
    { value: "bets", label: <>Your bets{n(pm.positions?.length)}</>, id: "pmtab-bets", controls: "pmtab-panel" },
    { value: "orders", label: <>Orders{n(pm.orders?.length)}</>, id: "pmtab-orders", controls: "pmtab-panel" },
    { value: "history", label: "History", id: "pmtab-history", controls: "pmtab-panel" },
  ];

  let body: ReactNode;
  if (!pm.account || (ready && ((tab === "bets" && !pm.positions) || (tab === "orders" && !pm.orders) || (tab === "history" && !pm.activity)))) {
    body = (
      <div className="pt-skel" aria-busy="true" aria-label="Reading your bets">
        {[0, 1].map((i) => (
          <div key={i} className="pt-skel-row"><Skeleton w={28} h={28} r={8} /><Skeleton w={180} h={15} /><Skeleton w={120} h={15} className="pt-skel-end" /></div>
        ))}
      </div>
    );
  } else if (!ready) {
    body = <p className="pt-note">Your bets show here once your Polymarket account is open.</p>;
  } else if (tab === "bets") {
    body = live?.length ? <Positions rows={live} /> : <p className="pt-note">Your open bets show here.</p>;
  } else if (tab === "orders") {
    body = pm.orders!.length ? <Orders rows={pm.orders!} /> : <p className="pt-note">Orders waiting to fill show here.</p>;
  } else {
    body = pm.activity!.length ? <History rows={pm.activity!} closed={pm.closed} /> : <p className="pt-note">Every trade and payout shows here.</p>;
  }

  return (
    <>
      <div className="pt-head">
        <Tabs value={tab} options={tabs} onChange={setTab} label="Your bets" role="tab" size="sm" />
      </div>
      <div className="pt-scroll" id="pmtab-panel" role="tabpanel" aria-labelledby={"pmtab-" + tab}>
        {body}
      </div>
    </>
  );
}

/** The bet's event, by its picture and question; a click opens it. */
function BetCell({ image, title, slug, children }: { image: string | null; title: string; slug: string; children?: ReactNode }) {
  return (
    <div className="pt-mkt">
      <EventMark src={image} size={28} />
      <span className="pt-mkt-text pm-bet-text">
        {slug ? <Link href={`/predictions/${slug}`} className="pt-coin pm-bet-title">{title}</Link> : <span className="pt-coin pm-bet-title">{title}</span>}
        {children}
      </span>
    </div>
  );
}

/** The fast up-or-down windows (5 and 15 minutes, hourly, 4 hours): their bets can be sold right from the list. */
const FAST = /-updown-(?:5m|15m|1h|4h)-\d+$|-up-or-down-[a-z]+-\d{1,2}(?:-\d{4})?-\d{1,2}(?:am|pm)-et$/;
const quickSells = (p: PmPosition) => !p.redeemable && p.size > 0 && FAST.test(p.eventSlug || p.slug);

/** Sell a whole bet at market from the list, in one tap: the fast windows move too quickly to ask twice. */
function QuickSell({ p }: { p: PmPosition }) {
  const pm = usePredictions();
  const toast = useToast();
  const [step, setStep] = useState<"idle" | "selling" | "sold" | "sent">("idle");
  // What didn't fill stays in the list with fewer shares: it can be sold again.
  useEffect(() => { setStep((x) => (x === "sold" || x === "sent" ? "idle" : x)); }, [p.size]);
  const sell = async () => {
    if (step !== "idle") return;
    setStep("selling");
    try {
      const done = await pm.place({ conditionId: p.conditionId, tokenId: p.tokenId, side: "SELL", kind: "market", amount: "all" });
      setStep(done.kind === "filled" ? "sold" : "sent");
      toast(done.kind === "filled"
        ? { who: "trader", pose: "cheer", title: `Sold ${p.outcome}`, body: `${shares(done.shares)} shares for ${formatUsd(done.dollars)}.${done.note ? ` ${done.note}` : ""}` }
        : { who: "trader", title: "Sell sent", body: "Polymarket is matching it. It shows in your bets in a moment." });
    } catch (e) {
      setStep("idle");
      toast({ who: "chief", pose: "oops", title: "Not sold", body: e instanceof Error ? e.message : "Try again." });
    }
  };
  return (
    <span className="pm-sell-slot">
      {step === "sold" || step === "sent" ? <span className="pm-sold">{step === "sold" ? "Sold" : "Sent"}</span> : (
        <button type="button" className="pill pill-sm pill-ink pm-sell" onClick={sell} aria-busy={step === "selling" || undefined} aria-label={`Quicksell ${shares(p.size)} ${p.outcome} shares at market`}>
          {step === "selling" ? <span className="spin" aria-hidden /> : null}Quicksell
        </button>
      )}
    </span>
  );
}

function Positions({ rows }: { rows: PmPosition[] }) {
  const pm = usePredictions();
  const toast = useToast();
  const [collecting, setCollecting] = useState(false);
  const [card, setCard] = useState<BetCardData | null>(null);
  // Ended bets settle together: winnings collect, lost ones clear, in one gas-free batch.
  const ended = rows.filter((p) => p.redeemable);
  const wonUsd = ended.reduce((t, p) => t + (p.value > 0.004 ? p.value : 0), 0);
  const lost = ended.filter((p) => !(p.value > 0.004)).length;
  const anyQuick = rows.some(quickSells);
  const collect = async () => {
    if (collecting) return;
    setCollecting(true);
    try {
      const r = await pm.collect();
      if (!wonUsd) {
        toast(r.done
          ? { who: "trader", title: "Cleared", body: `${lost} lost bet${lost === 1 ? " is" : "s are"} off your list.` }
          : { who: "trader", title: "Clearing", body: "They leave your list in a moment." });
        return;
      }
      toast(r.done
        ? { who: "trader", pose: "cheer", title: "Winnings collected", body: `${r.markets} market${r.markets === 1 ? "" : "s"} paid into your Polymarket balance.` }
        : { who: "trader", title: "Collecting", body: "Polymarket is paying it out. It shows in your balance in a moment." });
    } catch (e) {
      toast({ who: "chief", pose: "oops", title: "Couldn't collect yet", body: e instanceof Error ? e.message : "Try again in a moment." });
    } finally {
      setCollecting(false);
    }
  };
  return (
    <>
      {ended.length ? (
        <div className="pm-collect">
          <span>{wonUsd ? `${formatUsd(wonUsd)} won and ready to collect` : `${lost} lost bet${lost === 1 ? "" : "s"} to clear`}</span>
          <button type="button" className="pill pill-sm pill-ink" aria-busy={collecting || undefined} onClick={collect}>{collecting ? <span className="spin" aria-hidden /> : null}{wonUsd ? "Collect" : "Clear"}</button>
        </div>
      ) : null}
      <table className="pt pm-pos">
        <thead>
          <tr><th>Bet</th><th className="n pm-col-shares">Shares</th><th className="n pm-col-avg">Average</th><th className="n pm-col-now">Now</th><th className="n">Value</th><th className="n">Profit</th>{anyQuick ? <th className="pt-act pm-sell-col" /> : null}</tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const tone = toneOfOutcome(p.outcome);
            const pnl = p.pnl;
            return (
              <tr key={p.tokenId}>
                <td data-label="Bet">
                  <BetCell image={p.image} title={p.title} slug={p.eventSlug}>
                    <small className={cx(tone && `is-${tone}`)}>{p.outcome}{p.redeemable ? (p.value > 0 ? ", won" : ", lost") : ""}</small>
                  </BetCell>
                </td>
                <td className="n pm-col-shares" data-label="Shares">{shares(p.size)}</td>
                <td className="n pm-col-avg" data-label="Average">{cents(p.avgPrice)}</td>
                <td className="n pm-col-now" data-label="Now">{cents(p.price)}</td>
                <td className="n" data-label="Value">{formatUsd(p.value)}</td>
                <td className={cx("n", pnl > 0.004 ? "is-long" : pnl < -0.004 ? "is-short" : undefined)} data-label="Profit">
                  <button type="button" className="pt-pnl" title="Share this bet" aria-label={`Share your ${p.outcome} bet: ${formatUsd(pnl, { sign: true })}`} onClick={() => setCard(betCardOf(p))}>
                    <IconUpRight className="pt-pnl-go" aria-hidden />
                    {formatUsd(pnl, { sign: true })}
                    <small>{p.pnlPct ? `${p.pnlPct > 0 ? "+" : ""}${p.pnlPct.toFixed(1)}%` : ""}</small>
                  </button>
                </td>
                {anyQuick ? <td className="pt-act pm-sell-col n">{quickSells(p) ? <QuickSell p={p} /> : null}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      <BetShareDialog data={card} onClose={() => setCard(null)} />
    </>
  );
}

function Orders({ rows }: { rows: PmOrder[] }) {
  const pm = usePredictions();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const cancel = async (ids: string[]) => {
    if (busy) return;
    setBusy(ids.length > 1 ? "all" : ids[0]);
    try {
      await pm.cancel(ids);
    } catch (e) {
      toast({ who: "chief", pose: "oops", title: "Not cancelled", body: e instanceof Error ? e.message : "Try again." });
    } finally {
      setBusy(null);
    }
  };
  return (
    <table className="pt">
      <thead>
        <tr><th>Order</th><th className="n">Price</th><th className="n">Filled</th><th className="n">Placed</th><th className="pt-act n">{rows.length > 1 ? <button type="button" className="pt-close" onClick={() => cancel(rows.map((o) => o.id))} aria-busy={busy === "all" || undefined}>{busy === "all" ? <span className="spin" aria-hidden /> : null}Cancel all</button> : null}</th></tr>
      </thead>
      <tbody>
        {rows.map((o) => {
          const tone = toneOfOutcome(o.outcome);
          return (
            <tr key={o.id}>
              <td data-label="Order">
                <span className="pm-order-what">{o.side === "BUY" ? "Buy" : "Sell"} <b className={cx(tone && `is-${tone}`)}>{o.outcome}</b></span>
                <small>{shares(Number(o.originalSize))} shares</small>
              </td>
              <td className="n" data-label="Price">{cents(Number(o.price))}</td>
              <td className="n" data-label="Filled">{shares(Number(o.matched))}</td>
              <td className="n pt-when" data-label="Placed">{o.createdAt ? formatWhen(o.createdAt) : ""}</td>
              <td className="pt-act n">
                <button type="button" className="pt-close" onClick={() => cancel([o.id])} aria-busy={busy === o.id || undefined}>{busy === o.id ? <span className="spin" aria-hidden /> : null}Cancel</button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const ACTIVITY: Record<string, string> = { TRADE: "", REDEEM: "Collected", SPLIT: "Split", MERGE: "Merged", REWARD: "Reward", CONVERSION: "Converted" };

/** A finished bet as a card: sold, or settled and then collected or cleared. */
function closedCard(c: PmClosed, sold: boolean): BetCardData {
  const won = c.price >= 0.5;
  const cost = c.avgPrice * c.bought;
  return {
    title: c.title, outcome: c.outcome, state: sold ? "sold" : won ? "won" : "lost",
    pnlUsd: c.realized, ret: cost > 0 ? c.realized / cost : 0, avgPx: c.avgPrice,
    lastPx: sold ? Math.min(1, Math.max(0, c.avgPrice + c.realized / c.bought)) : won ? 1 : 0, slug: c.slug,
  };
}

function History({ rows, closed }: { rows: PmActivity[]; closed: PmClosed[] | null }) {
  const [card, setCard] = useState<BetCardData | null>(null);
  // A finished bet's result sits on the row that finished it (its newest sale or payout), once.
  const over = new Map((closed ?? []).map((c) => [c.tokenId, c]));
  const seen = new Set<string>();
  return (
    <>
      <table className="pt pm-hist">
        <thead>
          <tr><th>What</th><th className="n pm-col-shares">Shares</th><th className="n pm-col-avg">Price</th><th className="n">Amount</th><th className="n">Profit</th><th className="n">When</th></tr>
        </thead>
        <tbody>
          {rows.map((a, i) => {
            const tone = toneOfOutcome(a.outcome);
            const word = a.type === "TRADE" ? (a.side === "SELL" ? "Sold" : "Bought") : a.type === "REDEEM" && !a.usd ? "Cleared" : ACTIVITY[a.type] ?? a.type.toLowerCase();
            const ends = (a.type === "TRADE" && a.side === "SELL") || a.type === "REDEEM";
            const c = ends && a.tokenId && !seen.has(a.tokenId) ? over.get(a.tokenId) : undefined;
            if (ends && a.tokenId) seen.add(a.tokenId);
            const result = c?.realized ?? 0;
            return (
              <tr key={(a.tx ?? "") + i}>
                <td data-label="What">
                  <BetCell image={a.image} title={a.title || word} slug={a.eventSlug}>
                    <small>{word}{a.outcome ? <> <span className={cx(tone && `is-${tone}`)}>{a.outcome}</span></> : null}</small>
                  </BetCell>
                </td>
                <td className="n pm-col-shares" data-label="Shares">{a.size ? shares(a.size) : ""}</td>
                <td className="n pm-col-avg" data-label="Price">{a.type === "TRADE" ? cents(a.price) : ""}</td>
                <td className="n" data-label="Amount">{a.usd ? formatUsd(a.usd) : ""}</td>
                <td className={cx("n", c && (result > 0.004 ? "is-long" : result < -0.004 ? "is-short" : undefined))} data-label="Profit">
                  {c ? (
                    <button type="button" className="pt-pnl" title="Share this bet" aria-label={`Share your ${c.outcome} bet: ${formatUsd(result, { sign: true })}`} onClick={() => setCard(closedCard(c, a.type === "TRADE"))}>
                      <IconUpRight className="pt-pnl-go" aria-hidden />
                      {formatUsd(result, { sign: true })}
                    </button>
                  ) : ""}
                </td>
                <td className="n pt-when" data-label="When">
                  {a.tx ? <a className="pm-tx" href={`https://polygonscan.com/tx/${a.tx}`} target="_blank" rel="noopener noreferrer">{formatWhen(a.time)}</a> : formatWhen(a.time)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <BetShareDialog data={card} onClose={() => setCard(null)} />
    </>
  );
}
