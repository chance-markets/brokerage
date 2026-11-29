"use client";

import { Amount } from "@/components/kit/Amount";
import { IconCoins } from "@/components/kit/bunker-icons";
import { IconNext } from "@/components/kit/house-icons";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { useMovesUI } from "@/components/moves/MovesUI";
import { usd6 } from "@/components/moves/money";
import { useBunker } from "@/components/providers/BunkerProvider";
import { formatUsd } from "@/lib/format";
import { isActive } from "@/lib/moves";
import { ocLabel, sameToken, type OcAccountView, type OcHolding, type OcToken } from "@/lib/oc";
import { usdPrice } from "@/lib/spot";
import { OcMark } from "./OcMark";
import { isSpotDeposit } from "./useOc";

/**
 * The account in Spot, beside the trade: what it's worth, the balance it trades with and what's in tokens, money on its
 * way in, and Deposit. Spot trades from the balance itself, so money comes in with a deposit and a sale is how it goes
 * back.
 */
export function OcAccount({ account, error }: { account: OcAccountView | null; error: string | null }) {
  const b = useBunker();
  const ui = useMovesUI();
  const moving = b.moves.filter((m) => isSpotDeposit(m.kind) && isActive(m));
  const dollars = account?.usd6 != null ? Number(BigInt(account.usd6)) / 1e6 : null;
  const held = account?.holdings ?? null;
  const tokens = held ? held.reduce((t, h) => t + (h.usd ?? 0), 0) : null;
  const total = dollars != null && tokens != null ? dollars + tokens : null;

  const line = !account ? null
    : dollars === 0 && !held?.length ? "Deposit to your balance to trade"
    : dollars != null && tokens != null && held?.length ? (dollars > 0 ? `${formatUsd(dollars)} to trade, ${formatUsd(tokens)} in tokens` : `${formatUsd(tokens)} in tokens`)
    : dollars != null ? `${formatUsd(dollars)} to trade` : null;

  return (
    <section className="tile oc-acct" aria-labelledby="oc-acct-label">
      <span className="sp-hold-label" id="oc-acct-label"><IconCoins />Your account</span>
      <div className="oc-acct-row">
        <span className="oc-acct-total">
          {total != null ? <Amount value={formatUsd(total)} /> : error ? <span className="acct-wait">Can&apos;t read it right now</span> : <Skeleton w={150} h={32} r={10} />}
        </span>
        <button type="button" className="pill pill-sm pill-tone" onClick={() => ui.open({ kind: "deposit" })}>Deposit</button>
      </div>
      <p className="oc-acct-line">{line ?? (error ? "" : <Skeleton w={170} h={14} />)}</p>
      {moving.map((m) => (
        <button key={m.id} type="button" className="acct-move" onClick={() => ui.open({ kind: "move", id: m.id })}>
          <Puff who="chief" size={30} />
          <span>Adding {usd6(m.amount6)}, on its way</span>
          <IconNext className="row-chev" />
        </button>
      ))}
    </section>
  );
}

/**
 * The tokens the account holds, under the chart as an exchange keeps them: each with its amount, its price and what
 * it's worth. A token held is picked to look at, and to sell. Where the tile is narrow, each reads as its worth over its
 * amount.
 */
export function OcHoldings({ account, error, picked, onPick }: {
  account: OcAccountView | null;
  error: string | null;
  picked: { chain: OcToken["chain"]; address: string } | null;
  onPick: (h: OcHolding) => void;
}) {
  const held = account?.holdings ?? null;
  // The columns are named over rows to name: tokens held, or the rows reading.
  const named = held ? held.length > 0 : !error;
  return (
    <section className="tile sp-hold oc-hold" aria-label="Your tokens">
      {named ? (
        <div className="oc-held-cols" aria-hidden>
          <span>Token</span>
          <span>Amount</span>
          <span>Price</span>
          <span>Value</span>
        </div>
      ) : null}
      <div className="sp-hold-list">
        {!held ? (
          error ? <p className="oc-hold-note">Your tokens can&apos;t be read right now.</p> : (
            <ul className="sp-rows" aria-busy="true" aria-label="Your tokens">
              {[0, 1].map((i) => (
                <li key={i} className="sp-row oc-held is-skel" aria-hidden>
                  <Skeleton w={32} h={32} r={16} />
                  <span className="sp-row-name"><Skeleton w={56} h={15} /><Skeleton w={88} h={12} /></span>
                  <span className="oc-held-num"><Skeleton w={64} h={14} /></span>
                  <span className="oc-held-num"><Skeleton w={48} h={14} /></span>
                  <span className="sp-row-amt"><Skeleton w={72} h={15} /><Skeleton w={52} h={12} /></span>
                </li>
              ))}
            </ul>
          )
        ) : held.length ? (
          <ul className="sp-rows" aria-label="Your tokens">
            {held.map((h) => {
              const amount = ocLabel(BigInt(h.amount), h.token);
              return (
                <li key={`${h.token.chain}:${h.token.address}`}>
                  <button type="button" className="sp-row oc-held" aria-pressed={!!picked && sameToken(picked, h.token)} onClick={() => onPick(h)} title={`Look at ${h.token.symbol}`}>
                    <OcMark token={h.token} size={32} />
                    <span className="sp-row-name">{h.token.symbol}<small>{h.token.name}</small></span>
                    <span className="oc-held-num">{amount}</span>
                    <span className="oc-held-num">{h.price != null ? usdPrice(h.price) : ""}</span>
                    <span className="sp-row-amt">
                      {h.usd != null ? formatUsd(h.usd) : amount}
                      {h.usd != null ? <small>{amount}</small> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="sp-swaps-empty oc-hold-empty">
            <Puff who="chief" pose="idle" size={56} />
            <p className="t-small">Tokens you buy show up here.</p>
          </div>
        )}
      </div>
    </section>
  );
}
