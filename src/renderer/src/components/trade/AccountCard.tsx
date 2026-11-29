"use client";

import type { ReactNode } from "react";
import { Amount } from "@/components/kit/Amount";
import { IconNext, IconUpRight } from "@/components/kit/house-icons";
import { HyperliquidMark } from "@/components/kit/Marks";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { useMovesUI } from "@/components/moves/MovesUI";
import { usd6 } from "@/components/moves/money";
import { useBunker } from "@/components/providers/BunkerProvider";
import { usePerps } from "@/components/providers/PerpsProvider";
import { cx } from "@/lib/cx";
import { formatUsd, shortAddress } from "@/lib/format";
import { isActive } from "@/lib/moves";
import { toneOf } from "./format";

/** The Hyperliquid account this browser trades from: an address of its own, funded from the balance. */
export function AccountCard() {
  const p = usePerps();
  const b = useBunker();
  const ui = useMovesUI();
  const a = p.account;
  const moving = b.moves.filter((m) => (m.kind === "topup" || m.kind === "withdraw") && isActive(m));
  const pnl = toneOf(a?.unrealizedPnl);

  let line: ReactNode = null;
  if (!a) line = p.accountError;
  else if (a.positions.length) line = <>Open profit <b className={cx(pnl && "is-" + pnl)}>{formatUsd(a.unrealizedPnl, { sign: true })}</b>, {formatUsd(a.marginUsed)} in use</>;
  else if (a.accountValue > 0) line = <>{formatUsd(a.withdrawable)} free to trade or withdraw</>;
  else line = "Tops up from your balance";

  return (
    <section className="tile acct" aria-labelledby="acct-name">
      <div className="acct-head">
        <HyperliquidMark size={26} />
        <span className="acct-name" id="acct-name">Hyperliquid</span>
        {b.trading ? (
          <a className="acct-addr" href={`https://app.hyperliquid.xyz/explorer/address/${b.trading}`} target="_blank" rel="noopener noreferrer" title="This account on Hyperliquid's explorer">
            {shortAddress(b.trading)}
            <IconUpRight />
          </a>
        ) : null}
      </div>
      <div className="acct-value">
        {a ? <Amount value={formatUsd(a.accountValue)} /> : p.accountError ? <span className="acct-wait">Can&apos;t read it right now</span> : <Skeleton w={220} h={40} r={12} />}
      </div>
      {line ? <p className="acct-line">{line}</p> : null}
      {!a && p.accountError ? (
        <button type="button" className="pill pill-sm pill-tone acct-retry" onClick={p.refreshAccount}>Try again</button>
      ) : null}
      {moving.map((m) => (
        <button key={m.id} type="button" className="acct-move" onClick={() => ui.open({ kind: "move", id: m.id })}>
          <Puff who="chief" size={30} />
          <span>{m.kind === "topup" ? "Top up" : "Withdrawal"} of {usd6(m.amount6)} on its way</span>
          <IconNext className="row-chev" />
        </button>
      ))}
      {/* An empty account has one thing to do, and the ticket's button does it. */}
      {p.trading === "needs-funds" || p.trading === "off" ? null : (
        <div className="acct-actions">
          <button type="button" className="pill pill-sm pill-tone" onClick={() => ui.open({ kind: "topup" })}>Top up</button>
          <button type="button" className="pill pill-sm pill-tone" onClick={() => ui.open({ kind: "withdraw" })} disabled={!a || !(a.withdrawable > 0)}>Withdraw</button>
        </div>
      )}
    </section>
  );
}
