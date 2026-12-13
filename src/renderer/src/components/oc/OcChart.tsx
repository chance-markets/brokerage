"use client";

import type { ReactNode } from "react";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useGuest } from "@/components/shell/guest";
import { MONTHS, PriceLine, RANGE_DAYS } from "./PriceLine";
import { fmtPct, toneOfPct } from "@/components/trade/format";
import { cx } from "@/lib/cx";
import { ocLabel, type OcHolding, type OcListing } from "@/lib/oc";
import { CHART_STYLES, SPOT_RANGES, usdPrice, type ChartStyle, type SpotRange } from "@/lib/spot";
import { OcMark } from "./OcMark";
import type { OcPick } from "./OcPicker";
import { useOcChart } from "./useOc";

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mh-stat">
      <span>{label}</span>
      {children}
    </div>
  );
}

/**
 * The token on screen: its mark and name, its price now, how it moved over the range, and what the account holds of it,
 * over its chart from its busiest market (candles, or a line), with the range and the chart's look under it.
 */
export function OcChart({ pick, listing, error, holding, range, onRange, style, onStyle }: {
  pick: OcPick | null;
  listing: OcListing | null;
  error: string | null;
  holding: OcHolding | null;
  range: SpotRange;
  onRange: (r: SpotRange) => void;
  style: ChartStyle;
  onStyle: (s: ChartStyle) => void;
}) {
  const guest = useGuest();
  const market = listing?.market ?? null;
  const { candles, failed, older } = useOcChart(pick, market?.pool ?? null, range);
  // The move over the range: from the first candle since it began (earlier ones read for a zoomed-out view don't count).
  const newest = candles?.length ? candles[candles.length - 1] : null;
  const since = newest ? newest.t - RANGE_DAYS[range] * 86_400 : 0;
  const start = candles?.find((c) => c.t >= since) ?? null;
  const last = market?.price ?? newest?.c ?? null;
  const change = start && newest && start !== newest && last != null ? ((last - start.o) / start.o) * 100 : null;
  const tone = toneOfPct(change);
  const r = SPOT_RANGES.find((x) => x.value === range)!;
  // A token younger than the range: its change is since its first price, and says so.
  const young = start != null && candles?.[0] === start && start.t * 1000 > Date.now() - RANGE_DAYS[range] * 86_400_000 + 2 * 86_400_000;
  const label = young ? `Since ${new Date(start.t * 1000).getDate()} ${MONTHS[new Date(start.t * 1000).getMonth()]}` : r.long;
  const token = listing?.token ?? pick;
  const key = pick && market?.pool ? `${pick.chain}:${pick.address}:${market.pool}:${range}` : "";

  let body: ReactNode;
  if (error) body = <div className="pc-host"><p className="pc-note" role="status">{error}</p></div>;
  else if (listing && !market?.pool) body = <div className="pc-host"><p className="pc-note" role="status">No chart for this token yet.</p></div>;
  else body = listing ? <PriceLine dataKey={key} candles={candles} style={style} range={range} daily={range === "1y"} failed={failed} onOlder={older} /> : <div className="pc-host"><span className="skel pc-skel" aria-hidden /></div>;

  return (
    <section className="tile sp-chart" aria-label={token ? `${token.name} price` : "Price"}>
      <div className="mh sp-mh">
        <div className="mh-id">
          <div className="sp-id">
            {token ? <OcMark token={token} size={34} /> : <Skeleton w={34} h={34} r={17} />}
            <span className="mh-title">
              <span className="mh-coin">{token?.symbol ?? <Skeleton w={64} h={20} />}</span>
              <small>{token?.name ?? ""}</small>
            </span>
          </div>
          <div className="mh-px">{last != null ? usdPrice(last) : error ? "" : <Skeleton w={124} h={30} r={10} />}</div>
        </div>
        <div className="mh-stats">
          {change != null ? <Stat label={label}><b className={cx(tone && "is-" + tone)}>{fmtPct(change)}</b></Stat>
            : error || (listing && !market?.pool) ? null : <Stat label={label}><Skeleton w={58} h={16} /></Stat>}
          {guest ? null : <Stat label="You hold">{holding ? <b>{ocLabel(BigInt(holding.amount), holding.token)}</b> : listing ? <b>None yet</b> : <Skeleton w={72} h={16} />}</Stat>}
        </div>
      </div>
      <div className="pc-row">{body}</div>
      <div className="tf">
        <div className="oc-tf">
          <Tabs value={range} options={SPOT_RANGES} onChange={onRange} label="Chart range" size="sm" />
          <Tabs value={style} options={CHART_STYLES} onChange={onStyle} label="Chart look" size="sm" />
        </div>
        <a className="tf-credit" href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">Charts by TradingView</a>
      </div>
    </section>
  );
}
