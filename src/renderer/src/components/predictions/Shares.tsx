"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePredictions } from "@/components/providers/PredictionsProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { SignInTo, useGuest } from "@/components/shell/guest";
import { cx } from "@/lib/cx";
import { formatUsd, parseUnits, unitsToDecimal } from "@/lib/format";
import type { PmMarket } from "@/lib/pm/types";
import { shares as fmtShares } from "./format";

export type ShareKind = "split" | "merge" | "convert";

/** What each does, in a few words, with the market's own outcome names. */
const say = (kind: ShareKind, a: string, b: string) =>
  kind === "split" ? `Dollars into ${a} and ${b} shares` : kind === "merge" ? `${a} and ${b} shares back into dollars` : `${b} here into ${a} on every other outcome`;

/**
 * The ticket's Pro side: working with shares directly. Split and merge for any market; convert where the event is
 * one-of-many (exactly one outcome wins). Each is one gas-free batch on Polymarket.
 */
export function PmShares({ market, oneOfMany, others }: { market: PmMarket | null; oneOfMany: boolean; others: number }) {
  const pm = usePredictions();
  const toast = useToast();
  const guest = useGuest();
  const id = useId();
  const [kind, setKind] = useState<ShareKind>("split");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  useEffect(() => { setAmount(""); setError(null); }, [market?.conditionId, kind]);
  useEffect(() => { if (!oneOfMany && kind === "convert") setKind("split"); }, [oneOfMany, kind]);

  const kinds: { value: ShareKind; label: string }[] = [
    { value: "split", label: "Split" },
    { value: "merge", label: "Merge" },
    ...(oneOfMany ? [{ value: "convert" as const, label: "Convert" }] : []),
  ];
  const [a, b] = market ? market.outcomes : ["Yes", "No"];
  const held = (i: 0 | 1) => (market ? (pm.positions ?? []).find((p) => p.tokenId === market.tokenIds[i])?.size ?? 0 : 0);
  const cash = pm.account?.free6 != null ? Number(BigInt(pm.account.free6)) / 1e6 : 0;
  const most = kind === "split" ? Math.floor(cash * 100) / 100 : kind === "merge" ? Math.floor(Math.min(held(0), held(1)) * 100) / 100 : Math.floor(held(1) * 100) / 100;
  const amt6 = parseUnits(amount, 6);
  const amt = amt6 == null ? 0 : Number(amt6) / 1e6;
  const ready = pm.account?.phase === "ready";

  const problem = !ready ? "Open your account first"
    : !market ? "Pick a market"
    : !amount.trim() ? (kind === "split" ? "Enter an amount" : "Enter how many shares")
    : amt6 == null || amt <= 0 ? "Enter a number"
    : amt > most + 1e-9 ? (kind === "split" ? (cash > 0 ? "More than you have" : "Add money first") : most > 0 ? `Up to ${fmtShares(most)}` : kind === "merge" ? `You need ${a} and ${b} shares` : `You need ${b} shares`)
    : null;

  const submit = async () => {
    if (inFlight.current || problem || !market || amt6 == null) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await pm.shares(kind, market.conditionId, market.tokenIds[0], unitsToDecimal(amt6, 6));
      const n = fmtShares(amt);
      toast(!r.done
        ? { who: "trader", title: "On its way", body: "Polymarket is finishing it. It shows in your bets in a moment." }
        : kind === "split" ? { who: "trader", pose: "cheer", title: "Split", body: `${n} ${a} and ${n} ${b} shares.` }
        : kind === "merge" ? { who: "trader", pose: "cheer", title: "Merged", body: `${formatUsd(amt)} back in your Polymarket balance.` }
        : { who: "trader", pose: "cheer", title: "Converted", body: `${n} ${b} shares became ${a} on the other ${others} outcome${others === 1 ? "" : "s"}.` });
      setAmount("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Polymarket didn't take this. Try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const unit = kind === "split" ? "$" : null;
  return (
    <>
      <div className="tk-kinds pm-share-kinds" role="radiogroup" aria-label="Pro">
        {kinds.map((k) => (
          <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} className="tk-kind" onClick={() => setKind(k.value)}>{k.label}</button>
        ))}
      </div>
      <p className="tk-note">{say(kind, a, b)}</p>
      <div className="tk-fields">
        <label className="tk-field" htmlFor={`${id}-amt`}>
          <span className="pm-field-head">
            <span className="tk-label">{kind === "split" ? "Amount" : kind === "merge" ? "Pairs" : `${b} shares`}</span>
            {most > 0 && ready ? (
              <button type="button" className="tk-free" onClick={() => { setAmount(String(most)); setError(null); }} title="Use all of it">
                {kind === "split" ? `Up to ${formatUsd(most)}` : `Up to ${fmtShares(most)}`}
              </button>
            ) : null}
          </span>
          <span className={cx("tk-money", !!amount.trim() && amt6 == null && "is-oops")}>
            {unit ? <span aria-hidden>{unit}</span> : null}
            <input id={`${id}-amt`} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => { setAmount(e.target.value); setError(null); }} autoComplete="off" />
            {unit ? null : <span className="tk-unit" aria-hidden>shares</span>}
          </span>
        </label>
      </div>
      <dl className="facts tk-facts">
        <dt>You give</dt>
        <dd>{kind === "split" ? formatUsd(amt) : kind === "merge" ? `${fmtShares(amt)} ${a} + ${fmtShares(amt)} ${b}` : `${fmtShares(amt)} ${b}`}</dd>
        <dt>You get</dt>
        <dd>{kind === "split" ? `${fmtShares(amt)} ${a} + ${fmtShares(amt)} ${b}` : kind === "merge" ? formatUsd(amt) : `${fmtShares(amt)} ${a} on ${others} other${others === 1 ? "" : "s"}`}</dd>
        <dt>Fee</dt>
        <dd>{formatUsd(0)}</dd>
      </dl>
      <div className="tk-go">
        {guest ? <SignInTo what="trade" /> : (
          <button type="button" className={cx("pill pill-lg pill-full", problem && !busy ? "pill-tone" : "pill-ink")} aria-disabled={busy || !!problem || undefined} aria-busy={busy || undefined} onClick={submit}>
            {busy ? <span className="spin" aria-hidden /> : null}
            {problem ?? (kind === "split" ? `Split ${formatUsd(amt)}` : kind === "merge" ? `Merge ${fmtShares(amt)} pairs` : `Convert ${fmtShares(amt)} ${b}`)}
          </button>
        )}
        {error ? <p className="field-note is-oops tk-err" role="alert">{error}</p> : null}
      </div>
    </>
  );
}
