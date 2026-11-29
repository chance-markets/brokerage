"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Puff } from "@/components/kit/Puff";
import { Tabs } from "@/components/kit/Tabs";
import { useMovesUI } from "@/components/moves/MovesUI";
import { useBunker } from "@/components/providers/BunkerProvider";
import { usePredictions } from "@/components/providers/PredictionsProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { cx } from "@/lib/cx";
import { formatUsd, parseUnits, unitsToDecimal } from "@/lib/format";
import { isActive } from "@/lib/moves";
import { loadRules, type Book, type MarketRules } from "@/lib/pm/data";
import { maxBuy, maxLimitBuy, previewLimit, previewMarket, type Preview } from "@/lib/pm/preview";
import type { PmMarket } from "@/lib/pm/types";
import { cents, shares as fmtShares, toneOfOutcome } from "./format";
import { PmShares } from "./Shares";

type Kind = "market" | "limit" | "pro";
const KINDS: { label: string; value: Kind }[] = [{ label: "Market", value: "market" }, { label: "Limit", value: "limit" }, { label: "Pro", value: "pro" }];
const SIDES: { label: string; value: "BUY" | "SELL" }[] = [{ label: "Buy", value: "BUY" }, { label: "Sell", value: "SELL" }];

/**
 * The bet ticket: which outcome, buy or sell, market or limit, how much, what it comes to, and one button. Until the
 * account can trade, the button is the step that gets it there: open the account, then add money. Pro works with
 * shares directly (split, merge, convert).
 */
export function PmTicket({ market, outcome, onOutcome, book, limitAt, words, oneOfMany = false, others = 0 }: {
  market: PmMarket | null;
  outcome: 0 | 1;
  onOutcome: (i: 0 | 1) => void;
  /** The chosen outcome's book (shared with the order book on screen). */
  book: Book | null;
  /** A price picked on the order book: the ticket turns into a limit order there. `n` tells two picks apart. */
  limitAt?: { price: number; n: number } | null;
  /** How this market's outcomes read ("Up", "Down"), where they differ from the market's own. */
  words?: [string, string];
  /** The event is one-of-many (exactly one outcome wins), so No shares can be converted; `others` outcomes besides this. */
  oneOfMany?: boolean;
  others?: number;
}) {
  const pm = usePredictions();
  const b = useBunker();
  const ui = useMovesUI();
  const toast = useToast();
  const id = useId();
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [kind, setKind] = useState<Kind>("market");
  const [amount, setAmount] = useState("");
  const [limit, setLimit] = useState("");
  const [marketRules, setRules] = useState<MarketRules | null>(null);
  // What Chance's orders add on top of Polymarket's fee: read once, and folded into the ticket's fee and its most.
  const [extra, setExtra] = useState<{ takerBps: number; makerBps: number } | null>(null);
  useEffect(() => {
    let dead = false;
    b.api<{ takerBps: number; makerBps: number }>("/api/pm/feed?view=fees").then((f) => { if (!dead) setExtra(f); }, () => undefined);
    return () => { dead = true; };
  }, [b.api]);
  const rules = marketRules && extra ? { ...marketRules, takerBps: extra.takerBps, makerBps: extra.makerBps } : marketRules;
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const tokenId = market ? market.tokenIds[outcome] : null;
  // A price picked on the book: a limit order there.
  useEffect(() => {
    if (!limitAt) return;
    setKind("limit");
    setLimit(String(Math.round(limitAt.price * 1000) / 10));
    setError(null);
  }, [limitAt?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setRules(null);
    if (!market) return;
    let dead = false;
    loadRules(market.conditionId).then((r) => { if (!dead) setRules(r); }, () => undefined);
    return () => { dead = true; };
  }, [market?.conditionId]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new market or outcome starts clean.
  useEffect(() => { setAmount(""); setLimit(""); setError(null); }, [tokenId]);

  const names: [string, string] = words ?? (market ? market.outcomes : ["Yes", "No"]);
  const ask = (i: 0 | 1) => {
    if (!market) return null;
    // Until the live book arrives, what Polymarket showed when the page loaded.
    if (!book) return market.prices[i];
    const a = book.asks[0]?.[0], b = book.bids[0]?.[0];
    // The other side's price is one minus this side's best bid (they're one book, seen from two ends). With one side
    // of the book empty, the price on the side there is: never the page's old price against a live book.
    if (i === outcome) return a ?? b ?? null;
    return b != null ? 1 - b : a != null ? 1 - a : null;
  };
  const outcomes = ([0, 1] as const).map((i) => {
    const tone = toneOfOutcome(names[i]);
    return { value: String(i) as "0" | "1", label: <>{names[i]} <span className="pm-tab-px">{cents(ask(i))}</span></>, className: tone ? `is-${tone}` : undefined };
  });

  const account = pm.account;
  const balance = account?.free6 != null ? Number(BigInt(account.free6)) / 1e6 : 0;
  const held = (pm.positions ?? []).find((p) => p.tokenId === tokenId)?.size ?? 0;
  const amt6 = parseUnits(amount, 6);
  const amt = amt6 == null ? 0 : Number(amt6) / 1e6;
  const lim6 = kind === "limit" ? parseUnits(limit, 4) : null;
  const limPrice = lim6 == null ? null : Number(lim6) / 1e4 / 100;

  let pv: Preview | null = null;
  if (market && amt > 0) pv = kind === "market" ? previewMarket(side, amt, book, rules) : limPrice != null ? previewLimit(side, limPrice, amt, book, rules) : null;
  const cost = pv ? (side === "BUY" ? pv.dollars + pv.fee : pv.dollars - pv.fee) : 0;

  const tick = rules?.tick ?? market?.tick ?? 0.01;
  const problem = (() => {
    if (!market) return "Pick a market";
    if (market.closed || rules?.accepting === false) return "This market isn't taking bets";
    if (!amount.trim()) return side === "BUY" && kind === "market" ? "Enter an amount" : "Enter how many shares";
    if (amt6 == null || amt <= 0) return "Enter a number";
    if (kind === "limit") {
      if (limPrice == null) return "Enter a price in cents";
      if (limPrice <= 0 || limPrice >= 1) return "Prices are between 0¢ and 100¢";
      if (Math.abs(Math.round(limPrice / tick) * tick - limPrice) > 1e-9) return `Prices move in steps of ${cents(tick)}`;
      if (amt < (rules?.minShares ?? market.minShares)) return `At least ${rules?.minShares ?? market.minShares} shares`;
    }
    if (pv?.problem) return pv.problem;
    if (side === "BUY" && kind === "market" && amt < 1) return "At least $1";
    if (side === "BUY" && cost > balance + 1e-9) return balance > 0 ? "More than you have" : "Add money first";
    // A hair over what's held (8.13 typed for 8.129) sells all of it: the server takes it that way.
    if (side === "SELL" && (held <= 0 || amt - held >= 0.01 - 1e-9)) return held > 0 ? `You have ${fmtShares(held)} shares` : "You don't hold any";
    return null;
  })();

  const submit = async () => {
    if (inFlight.current || problem || !market || !tokenId || account?.phase !== "ready" || kind === "pro") return;
    inFlight.current = true;
    setPlacing(true);
    setError(null);
    try {
      const done = await pm.place({
        conditionId: market.conditionId, tokenId, side, kind,
        amount: unitsToDecimal(amt6!, 6),
        ...(kind === "limit" && limPrice != null ? { price: String(Math.round(limPrice * 1e4) / 1e4) } : {}),
      });
      const what = names[outcome];
      if (done.kind === "filled") {
        toast({
          who: "trader", pose: "cheer",
          title: side === "BUY" ? `Bought ${what}` : `Sold ${what}`,
          body: `${fmtShares(done.shares)} shares${done.shares > 0 ? ` at ${cents(done.dollars / done.shares)}` : ""}.${done.note ? ` ${done.note}` : ""}`,
        });
      } else if (done.kind === "resting") {
        toast({ who: "trader", title: "Order placed", body: `${side === "BUY" ? "Buy" : "Sell"} ${fmtShares(done.shares)} ${what} at ${cents(limPrice)}. It fills when the price gets there.` });
      } else {
        toast({ who: "trader", title: "Order sent", body: "Polymarket is matching it. It shows in your bets in a moment." });
      }
      setAmount("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Polymarket didn't take this. Try again.");
    } finally {
      inFlight.current = false;
      setPlacing(false);
    }
  };

  /** A limit starts where the book is: the best bid for a buy, the best ask for a sell. */
  const startLimit = () => {
    const p = side === "BUY" ? book?.bids[0]?.[0] : book?.asks[0]?.[0];
    if (p) setLimit(String(Math.round(p * 1000) / 10));
  };

  // The quick amounts: all of what's free (buy) or held (sell).
  const most = side === "BUY" ? (kind === "market" ? maxBuy(balance, book, rules) : limPrice ? maxLimitBuy(balance, limPrice, book, rules) : 0) : Math.floor(held * 100) / 100;
  const adding = b.moves.find((m) => m.kind === "pmdeposit" && isActive(m)) ?? null;
  const ready = account?.phase === "ready";
  const broke = ready && balance <= 0 && side === "BUY";

  let action: ReactNode;
  let note: ReactNode = null;
  if (!account || !ready) {
    // It opens by itself; only a failed opening needs the button above.
    const stuck = account?.phase === "stopped" || !!pm.openError;
    note = stuck ? <p className="tk-why">Open your Polymarket account first. It takes a minute and costs nothing.</p> : null;
    action = (
      <button type="button" className="pill pill-lg pill-full pill-tone" disabled aria-busy={!stuck || undefined}>
        {stuck ? null : <span className="spin" aria-hidden />}{stuck ? "Open the account above" : "Opening your account"}
      </button>
    );
  } else if (broke) {
    note = (
      <div className="tk-step">
        <Puff who="chief" pose={adding ? "box" : "pouch"} size={56} />
        <p>{adding ? "Your money is on its way. You can bet when it lands." : "Add money from your balance to bet here."}</p>
      </div>
    );
    action = adding
      ? <button type="button" className="pill pill-lg pill-full pill-tone" onClick={() => ui.open({ kind: "move", id: adding.id })}>See where it is</button>
      : <button type="button" className="pill pill-lg pill-full pill-ink" onClick={() => ui.open({ kind: "pmdeposit" })}>Add money to bet</button>;
  } else {
    const tone = toneOfOutcome(names[outcome]);
    const label = problem ?? `${side === "BUY" ? "Buy" : "Sell"} ${names[outcome]} · ${side === "BUY" ? formatUsd(cost) : `${fmtShares(amt)} shares`}`;
    action = (
      <button
        type="button"
        className={cx("pill pill-lg pill-full", problem && !placing ? "pill-tone" : tone === "short" ? "pill-short" : tone === "long" ? "pill-long" : "pill-ink")}
        aria-disabled={placing || !!problem || undefined}
        aria-busy={placing || undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onClick={submit}
      >
        {placing ? <span className="spin" aria-hidden /> : null}
        {label}
      </button>
    );
  }

  const amountLabel = side === "BUY" && kind === "market" ? "Amount" : "Shares";
  const payout = pv && pv.shares > 0 ? (side === "BUY" ? pv.shares : null) : null;

  return (
    <section className="tile tk pm-tk" aria-label="Bet">
      {kind === "pro" ? null : <Tabs value={String(outcome) as "0" | "1"} options={outcomes} onChange={(v) => { onOutcome(v === "1" ? 1 : 0); setError(null); }} label="Outcome" fill />}
      <div className={cx("tk-type", kind === "pro" && "pm-type-pro")}>
        {kind === "pro" ? null : <Tabs value={side} options={SIDES} onChange={(s) => { setSide(s); setAmount(""); setError(null); }} label="Buy or sell" size="sm" />}
        <Tabs value={kind} options={KINDS} onChange={(k) => { setKind(k); setError(null); if (k === "limit" && !limit) startLimit(); }} label="Order type" size="sm" />
      </div>
      {kind === "pro" ? <PmShares market={market} oneOfMany={oneOfMany} others={others} /> : <>
      <div className="tk-fields">
        {kind === "limit" ? (
          <label className="tk-field" htmlFor={`${id}-px`}>
            <span className="tk-label">Limit price</span>
            <span className={cx("tk-money", !!limit.trim() && lim6 == null && "is-oops")}>
              <input id={`${id}-px`} inputMode="decimal" placeholder="0" value={limit} onChange={(e) => { setLimit(e.target.value); setError(null); }} autoComplete="off" />
              <span className="tk-unit" aria-hidden>¢</span>
            </span>
          </label>
        ) : null}
        <label className="tk-field" htmlFor={`${id}-amt`}>
          <span className="pm-field-head">
            <span className="tk-label">{amountLabel}</span>
            {most > 0 && ready ? (
              <button type="button" className="tk-free" onClick={() => { setAmount(String(most)); setError(null); }} title="Use all of it">
                {side === "BUY" ? (kind === "market" ? `Up to ${formatUsd(most)}` : `Up to ${fmtShares(most)} shares`) : `${fmtShares(held)} held`}
              </button>
            ) : null}
          </span>
          <span className={cx("tk-money", !!amount.trim() && amt6 == null && "is-oops")}>
            {amountLabel === "Amount" ? <span aria-hidden>$</span> : null}
            <input id={`${id}-amt`} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => { setAmount(e.target.value); setError(null); }} autoComplete="off" />
            {amountLabel === "Shares" ? <span className="tk-unit" aria-hidden>shares</span> : null}
          </span>
        </label>
      </div>
      <dl className="facts tk-facts">
        <dt>Average price</dt>
        <dd>{cents(pv?.avgPrice ?? (kind === "limit" ? limPrice : side === "BUY" ? book?.asks[0]?.[0] : book?.bids[0]?.[0])) || <span className="is-quiet">None</span>}</dd>
        <dt>{side === "BUY" ? "Shares" : "You get"}</dt>
        <dd>{pv ? (side === "BUY" ? fmtShares(pv.shares) : formatUsd(Math.max(0, cost))) : side === "BUY" ? "0" : formatUsd(0)}</dd>
        {side === "BUY" ? (
          <>
            <dt>Pays if {names[outcome]}</dt>
            <dd className={cx(payout ? "gain" : "is-quiet")}>{formatUsd(payout ?? 0)}</dd>
          </>
        ) : null}
        <dt>Fee</dt>
        <dd>{formatUsd(pv?.fee ?? 0)}</dd>
      </dl>
      {pv?.short && kind === "market" ? <p className="tk-why">The book can&apos;t fill all of it right now. What it can fills; the rest is left.</p> : null}
      <div className="tk-go">
        {note}
        {action}
        {error ? <p className="field-note is-oops tk-err" id={`${id}-err`} role="alert">{error}</p> : null}
      </div>
      </>}
    </section>
  );
}
