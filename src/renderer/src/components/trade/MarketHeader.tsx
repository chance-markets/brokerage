"use client";

import { Skeleton } from "@/components/kit/Skeleton";
import { cx } from "@/lib/cx";
import type { PerpMarket } from "@/lib/hl/types";
import { CoinMark } from "./CoinMark";
import { MarketSwitcher } from "./MarketSwitcher";
import { coinName, fmtCompact, fmtFunding, fmtPct, fmtPx, toneOfPct } from "./format";

function Stat({ label, value, tone }: { label: string; value: string; tone?: "long" | "short" }) {
  return (
    <div className="mh-stat">
      <span>{label}</span>
      {value ? <b className={cx(tone && "is-" + tone)}>{value}</b> : <Skeleton w={58} h={16} />}
    </div>
  );
}

/**
 * The market's name, price and day over the chart. Where the market column is folded away, the name is the
 * switcher.
 */
export function MarketHeader({ market, switcherOpen, onSwitcher }: { market: PerpMarket | null; switcherOpen: boolean; onSwitcher: (v: boolean) => void }) {
  const m = market;
  const name = m ? coinName(m.coin) : null;
  return (
    <div className="mh">
      <div className="mh-id">
        <div className="mh-static">
          {m ? <CoinMark coin={m.coin} name={m.name} size={30} /> : null}
          <span className="mh-title">
            <span className="mh-coin">{m?.name ?? <Skeleton w={56} h={20} />}</span>
            {name ? <small>{name}</small> : null}
          </span>
        </div>
        <div className="mh-switch">
          <MarketSwitcher market={m} open={switcherOpen} onOpenChange={onSwitcher} />
        </div>
        <div className="mh-px">{m?.markPx != null ? fmtPx(m.markPx, m.pxDecimals) : <Skeleton w={124} h={30} r={10} />}</div>
      </div>
      <div className="mh-stats">
        <Stat label="24h" value={fmtPct(m?.change24hPct)} tone={toneOfPct(m?.change24hPct)} />
        <Stat label="Volume" value={m?.dayNtlVlm != null ? "$" + fmtCompact(m.dayNtlVlm) : ""} />
        <Stat label="Open interest" value={m?.openInterestUsd != null ? "$" + fmtCompact(m.openInterestUsd) : ""} />
        <Stat label="Funding 1h" value={fmtFunding(m?.fundingHourly)} tone={toneOfPct(m?.fundingHourly == null ? null : m.fundingHourly * 100, 4)} />
      </div>
    </div>
  );
}
