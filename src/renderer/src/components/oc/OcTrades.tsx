"use client";

import Link from "next/link";
import { IconNext } from "@/components/kit/house-icons";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { useMovesUI } from "@/components/moves/MovesUI";
import { usd6 } from "@/components/moves/money";
import { useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";
import { formatAgo } from "@/lib/format";
import { isListed, type MoveView } from "@/lib/moves";
import type { OcChain } from "@/lib/oc";
import { sideLabel } from "@/lib/spot";
import { OcMark } from "./OcMark";
import { isSpotTrade } from "./useOc";

function TradeRow({ m, logo, onOpen }: { m: MoveView; logo: (t: { chain: OcChain; address: string }) => string | null; onOpen: () => void }) {
  const s = m.swap!;
  const bought = !!s.sell.usd;
  const own = bought ? s.buy : s.sell;
  const chain = own.chain ?? "base";
  const line = m.status === "done"
    ? `${s.buy.amount ? `Got ${sideLabel(s.buy.amount, s.buy)}` : "Done"} · ${formatAgo(m.updatedAt)}`
    : m.status === "failed" ? (m.note ?? "Stopped") : "On its way";
  return (
    <button type="button" className="row sp-swap" onClick={onOpen}>
      <span className="row-mark sp-swap-mark"><OcMark token={{ chain, address: own.token, symbol: own.symbol, logo: logo({ chain, address: own.token }) }} size={32} /></span>
      <span className="row-text">
        <span className="row-name">{m.status === "done" ? (bought ? "Bought" : "Sold") : m.status === "failed" ? (bought ? "Buy" : "Sell") : bought ? "Buying" : "Selling"} {own.symbol}</span>
        <span className={cx("row-sub", m.status === "failed" && "loss")}>{line}</span>
      </span>
      <span className="row-end">
        <span className="row-value">{usd6(m.amount6)}</span>
        <IconNext className="row-chev" />
      </span>
    </button>
  );
}

/** The trades made in Spot, on every network, newest first; each opens its journey. */
export function OcTrades({ logo }: { logo: (t: { chain: OcChain; address: string }) => string | null }) {
  const b = useBunker();
  const ui = useMovesUI();
  const trades = b.moves.filter((m) => isSpotTrade(m.kind) && m.swap && isListed(m)).slice(0, 8);
  return (
    <section className="tile sp-swaps" aria-labelledby="oc-trades-title">
      <div className="sp-swaps-head">
        <h2 className="t-label" id="oc-trades-title">Your trades</h2>
        {trades.length ? <Link href="/history" className="text-action is-quiet">All history</Link> : null}
      </div>
      {!b.movesReady && !trades.length ? (
        <div className="sp-swap-rows" aria-busy="true" aria-label="Reading your trades">
          {[0, 1].map((i) => (
            <div key={i} className="row sp-swap is-skel">
              <Skeleton w={32} h={32} r={16} />
              <span className="row-text"><Skeleton w={150} h={16} /><Skeleton w={110} h={13} /></span>
              <Skeleton w={72} h={16} />
            </div>
          ))}
        </div>
      ) : trades.length ? (
        <div className="sp-swap-rows">
          {trades.map((m) => <TradeRow key={m.id} m={m} logo={logo} onOpen={() => ui.open({ kind: "move", id: m.id })} />)}
        </div>
      ) : (
        <div className="sp-swaps-empty">
          <Puff who="chief" pose="idle" size={64} />
          <p className="t-small">Trades you make show up here.</p>
        </div>
      )}
    </section>
  );
}
