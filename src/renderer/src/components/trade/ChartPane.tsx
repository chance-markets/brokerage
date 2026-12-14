"use client";

import { useEffect, useRef, useState } from "react";
import { Tabs } from "@/components/kit/Tabs";
import { usePerps } from "@/components/providers/PerpsProvider";
import type { ChartInterval } from "@/lib/hl/types";
import { MarketHeader } from "./MarketHeader";
import { OrderBook } from "./OrderBook";
import { PriceChart } from "./PriceChart";
import { useBookOpen } from "./useBook";

const INTERVALS: { label: string; value: ChartInterval }[] = [
  { label: "1m", value: "1m" }, { label: "5m", value: "5m" }, { label: "15m", value: "15m" },
  { label: "1h", value: "1h" }, { label: "4h", value: "4h" }, { label: "1d", value: "1d" },
];
const KEY = "bunker:perps:interval";

/** The chosen interval, remembered on this device. */
function useInterval() {
  const [iv, setIv] = useState<ChartInterval>("1h");
  useEffect(() => {
    try {
      const v = localStorage.getItem(KEY);
      if (v && INTERVALS.some((i) => i.value === v)) setIv(v as ChartInterval);
    } catch {}
  }, []);
  const set = (v: ChartInterval) => { setIv(v); try { localStorage.setItem(KEY, v); } catch {} };
  return [iv, set] as const;
}

/**
 * A quiet "Reconnecting" once the socket has been open and dropped, or if it hasn't opened after a while (a network
 * that blocks it), so a chart that isn't moving says why. A normal first load never shows it.
 */
function useReconnecting(live: "connecting" | "open" | "closed") {
  const was = useRef(false);
  const [slow, setSlow] = useState(false);
  if (live === "open") was.current = true;
  const down = live !== "open";
  useEffect(() => {
    if (!down) return;
    const t = setTimeout(() => setSlow(true), 10_000);
    return () => { clearTimeout(t); setSlow(false); };
  }, [down]);
  return down && (was.current || slow);
}

/** The market's header, its candles beside its order book (closable), and the interval row. */
export function ChartPane({ switcherOpen, onSwitcher, onPrice }: { switcherOpen: boolean; onSwitcher: (v: boolean) => void; onPrice: (price: number) => void }) {
  const p = usePerps();
  const m = p.selected;
  const [iv, setIv] = useInterval();
  const reconnecting = useReconnecting(p.live);
  const pos = m ? p.account?.positions.find((x) => x.coin === m.coin) ?? null : null;
  const row = useRef<HTMLDivElement>(null);
  const [bookOpen, setBookOpen] = useBookOpen(row, !!m);

  return (
    <>
      <MarketHeader market={m} switcherOpen={switcherOpen} onSwitcher={onSwitcher} />
      <div className="pc-row" ref={row}>
        <div className="pc-host">
          {m ? (
            <PriceChart
              coin={m.coin}
              interval={iv}
              pxDecimals={m.pxDecimals}
              orders={p.account?.orders}
              entry={pos ? { price: pos.entryPx, side: pos.side } : null}
              liquidation={pos?.liquidationPx ?? null}
            />
          ) : p.marketsError ? <p className="pc-note" role="status">{p.marketsError}</p> : <span className="skel pc-skel" aria-hidden />}
        </div>
        {bookOpen && m ? <OrderBook market={m} onPrice={onPrice} onClose={() => setBookOpen(false)} /> : null}
      </div>
      <div className="tf">
        <Tabs value={iv} options={INTERVALS} onChange={setIv} label="Chart interval" size="sm" />
        {bookOpen || !m ? null : <button type="button" className="text-action is-quiet" onClick={() => setBookOpen(true)}>Order book</button>}
        {reconnecting && m ? <span className="tf-live" role="status">Reconnecting</span> : null}
        <a className="tf-credit" href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">Charts by TradingView</a>
      </div>
    </>
  );
}
