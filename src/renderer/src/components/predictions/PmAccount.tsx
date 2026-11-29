"use client";

import { useState, type ReactNode } from "react";
import { Amount } from "@/components/kit/Amount";
import { IconNext, IconUpRight } from "@/components/kit/house-icons";
import { PolymarketMark } from "@/components/kit/Marks";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { useMovesUI } from "@/components/moves/MovesUI";
import { usd6 } from "@/components/moves/money";
import { useBunker } from "@/components/providers/BunkerProvider";
import { usePredictions } from "@/components/providers/PredictionsProvider";
import { cx } from "@/lib/cx";
import { formatUsd, shortAddress } from "@/lib/format";
import { isActive } from "@/lib/moves";
import { useLivePositions } from "./useLive";

/** The Polymarket account this screen trades from: like the Hyperliquid one, an account of its own, funded from the balance. */
export function PmAccountCard() {
  const pm = usePredictions();
  const b = useBunker();
  const ui = useMovesUI();
  const a = pm.account;
  const [busy, setBusy] = useState(false);
  const moving = b.moves.filter((m) => (m.kind === "pmdeposit" || m.kind === "pmwithdraw") && isActive(m));
  const value = (useLivePositions() ?? []).reduce((t, p) => t + p.value, 0);
  const cash = a?.pusd6 != null ? Number(BigInt(a.pusd6)) / 1e6 : null;

  const open = async () => {
    if (busy) return;
    setBusy(true);
    // A refusal comes back as pm.openError, in words.
    try { await pm.openAccount(); } catch { /* shown below */ } finally { setBusy(false); }
  };

  let body: ReactNode;
  if (!a) {
    body = pm.accountError
      ? <p className="acct-line">{pm.accountError}</p>
      : <div className="acct-value"><Skeleton w={200} h={40} r={12} /></div>;
  } else if (a.phase !== "ready") {
    // It opens by itself: a new account is already on its way unless that just failed.
    const working = a.phase === "opening" || busy || (a.phase === "new" && !pm.openError);
    body = (
      <>
        <div className="tk-step pm-open">
          <Puff who="chief" pose={working ? "box" : "pouch"} size={56} />
          <p>{working ? "Opening your Polymarket account. This takes about a minute." : a.phase === "stopped" ? a.error ?? "Opening your account stopped." : "An account of its own, opened without gas."}</p>
        </div>
        {working ? null : (
          <button type="button" className="pill pill-lg pill-full pill-ink" onClick={open}>{a.phase === "stopped" ? "Try again" : "Open Polymarket account"}</button>
        )}
        {pm.openError && !working ? <p className="field-note is-oops" role="alert">{pm.openError}</p> : null}
      </>
    );
  } else {
    const free = a.free6 != null ? Number(BigInt(a.free6)) / 1e6 : null;
    body = (
      <>
        <div className="acct-value">{cash != null ? <Amount value={formatUsd(cash + value)} /> : <Skeleton w={200} h={40} r={12} />}</div>
        <p className="acct-line">
          {cash == null ? " " : value > 0 ? <>{formatUsd(cash)} cash, {formatUsd(value)} in bets</> : cash > 0 ? <>{formatUsd(free ?? cash)} free to bet or withdraw</> : "Add money from your balance"}
        </p>
        {moving.map((m) => (
          <button key={m.id} type="button" className="acct-move" onClick={() => ui.open({ kind: "move", id: m.id })}>
            <Puff who="chief" size={30} />
            <span>{m.kind === "pmdeposit" ? "Adding" : "Withdrawing"} {usd6(m.amount6)}, on its way</span>
            <IconNext className="row-chev" />
          </button>
        ))}
        <div className="acct-actions">
          <button type="button" className="pill pill-sm pill-tone" onClick={() => ui.open({ kind: "pmdeposit" })}>Add</button>
          <button type="button" className="pill pill-sm pill-tone" onClick={() => ui.open({ kind: "pmwithdraw" })} disabled={!(free && free > 0)}>Withdraw</button>
        </div>
      </>
    );
  }

  return (
    <section className={cx("tile acct", a?.phase !== "ready" && "is-opening")} aria-labelledby="pm-acct-name">
      <div className="acct-head">
        <PolymarketMark size={26} />
        <span className="acct-name" id="pm-acct-name">Polymarket</span>
        {a?.wallet ? (
          <a className="acct-addr" href={`https://polygonscan.com/address/${a.wallet}`} target="_blank" rel="noopener noreferrer" title="This account on Polygonscan">
            {shortAddress(a.wallet)}
            <IconUpRight />
          </a>
        ) : null}
      </div>
      {body}
    </section>
  );
}
