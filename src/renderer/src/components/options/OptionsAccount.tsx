"use client";

import { Amount } from "@/components/kit/Amount";
import { IconNext } from "@/components/kit/house-icons";
import { DeriveGlyph } from "@/components/kit/Marks";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { useMovesUI } from "@/components/moves/MovesUI";
import { usd6 } from "@/components/moves/money";
import { useBunker } from "@/components/providers/BunkerProvider";
import { toneOf } from "@/components/trade/format";
import { cx } from "@/lib/cx";
import { formatUsd } from "@/lib/format";
import { isActive } from "@/lib/moves";
import { useOptions } from "./OptionsProvider";

/**
 * The options account: a wallet of its own on Derive, opened by its first deposit and only ever funded from the
 * balance. What it's worth across its pools, what's free, and money on its way in or out.
 */
export function OptionsAccount() {
  const o = useOptions();
  const b = useBunker();
  const ui = useMovesUI();
  const p = o.portfolio;
  const moving = b.moves.filter((m) => (m.kind === "dvdeposit" || m.kind === "dvwithdraw") && isActive(m));
  const open = p ? p.positions.reduce((t, x) => t + x.unrealized, 0) : 0;
  const tone = toneOf(open);
  const free = p?.free ?? 0;

  let line = null;
  if (o.trading === "needs-funds") line = "Adds from your balance";
  else if (o.trading === "opening") line = "Opens when your first deposit lands";
  else if (p && p.positions.length) line = <>Open profit <b className={cx(tone && "is-" + tone)}>{formatUsd(open, { sign: true })}</b>, {formatUsd(free)} free</>;
  else if (p) line = <>{formatUsd(free)} free to trade or withdraw</>;

  const hasValue = o.account !== null && (o.trading === "needs-funds" || o.trading === "opening" || !!p);
  return (
    <section className="tile acct" aria-labelledby="dv-acct-name">
      <div className="acct-head">
        <DeriveGlyph size={26} className="acct-glyph" />
        <span className="acct-name" id="dv-acct-name">Options</span>
      </div>
      <div className="acct-value">
        {hasValue ? <Amount value={formatUsd(p?.value ?? 0)} /> : o.accountError ? <span className="acct-wait">Can&apos;t read it right now</span> : <Skeleton w={220} h={40} r={12} />}
      </div>
      {line ? <p className="acct-line">{line}</p> : null}
      {moving.map((m) => (
        <button key={m.id} type="button" className="acct-move" onClick={() => ui.open({ kind: "move", id: m.id })}>
          <Puff who="chief" size={30} />
          <span>{m.kind === "dvdeposit" ? `${usd6(m.amount6)} on its way in` : `Withdrawal of ${usd6(m.amount6)} on its way`}</span>
          <IconNext className="row-chev" />
        </button>
      ))}
      {/* An empty account has one thing to do, and the ticket's button does it. */}
      {o.trading === "needs-funds" || o.trading === "opening" || !p ? null : (
        <div className="acct-actions">
          <button type="button" className="pill pill-sm pill-tone" onClick={() => ui.open({ kind: "dvdeposit" })}>Add money</button>
          <button type="button" className="pill pill-sm pill-tone" onClick={() => ui.open({ kind: "dvwithdraw" })} disabled={!(free >= 3)}>Withdraw</button>
        </div>
      )}
    </section>
  );
}
