"use client";

/**
 * A token's dollar price over time, for Spot's chart: candles (long and short in the kit's colours, as Perps draws
 * them), or one ink line over a soft fill. It opens on the range picked; zoomed or scrolled out past its first candle,
 * it asks for the stretch before (`onOlder`) and keeps the view where it was as those candles come in. Coloured from
 * the kit's tokens through a probe, so both themes paint right. The host takes its height from layout (flex: 1;
 * min-height: 0).
 */
import { useEffect, useRef } from "react";
import {
  AreaSeries, CandlestickSeries, ColorType, CrosshairMode, LineStyle, createChart,
  type IChartApi, type ISeriesApi, type Time, type UTCTimestamp,
} from "lightweight-charts";
import { useResolvedTheme } from "@/components/providers/ThemeProvider";
import { shiftedView, watchHistory } from "@/components/trade/chartHistory";
import { priceText, type ChartStyle, type PriceCandle, type SpotRange } from "@/lib/spot";

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
/** This device's UTC offset now, in seconds: the chart lays out in UTC, so times are shifted to read as local. */
const shift = () => -new Date().getTimezoneOffset() * 60;

function colors(el: HTMLElement) {
  const probe = document.createElement("span");
  probe.style.display = "none";
  el.appendChild(probe);
  const cs = getComputedStyle(probe);
  const v = (name: string, fallback: string) => { probe.style.color = `var(${name}, ${fallback})`; return cs.color || fallback; };
  const c = {
    ink: v("--color-ink", "#000"), grid: v("--color-surface-2", "#f2f2f2"), text: v("--color-ink-3", "#605f5f"), cross: v("--color-edge-3", "#c4c4c4"),
    up: v("--color-long", "#0b7a52"), down: v("--color-short", "#b0122c"),
  };
  probe.remove();
  return c;
}
const alpha = (color: string, a: number) => {
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(color);
  return rgb ? `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${a})` : color;
};
export const RANGE_DAYS: Record<SpotRange, number> = { "1d": 1, "1w": 7, "1m": 30, "1y": 365 };

/** The axis step for a price: cents from a dollar up, four significant digits below. */
const stepFor = (p: number) => (p >= 1 ? 0.01 : 10 ** (Math.floor(Math.log10(p)) - 3));
/** Bars of room after the newest candle. */
const RIGHT = 3;
const MIN_SPACING = 0.25;

/** What the chart last drew: for which token and range, from which candle, and how many. */
interface Drawn { key: string; first: number; n: number }

export function PriceLine({ dataKey, candles, style, range, daily, failed, onOlder }: {
  /** The token, its market and the range: a new one opens on the range again, the same one keeps the view. */
  dataKey: string;
  candles: PriceCandle[] | null;
  style: ChartStyle;
  range: SpotRange;
  daily: boolean;
  failed: boolean;
  /** Asked for when the view reaches past the first candle. */
  onOlder: (signal: AbortSignal) => Promise<"wait" | "end">;
}) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const bars = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const line = useRef<ISeriesApi<"Area"> | null>(null);
  const dailyRef = useRef(daily);
  dailyRef.current = daily;
  const drawn = useRef<Drawn | null>(null);
  /** Room left of the first candle when the range opens (for its time label): reaching past that asks for more. */
  const lead = useRef(0);
  const fit = useRef<() => void>(() => {});
  const theme = useResolvedTheme();

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const c = colors(el);
    const ch = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: c.text, fontFamily: getComputedStyle(el).getPropertyValue("--font-sans").trim() || "system-ui, sans-serif", fontSize: 12, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: c.grid } },
      rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.12, bottom: 0.08 } },
      // Free to drag anywhere, the future too; zooming keeps the newest candle where it is rather than opening a gap.
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: RIGHT, rightBarStaysOnScroll: true, minBarSpacing: MIN_SPACING, enableConflation: true },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: c.cross, style: LineStyle.Dashed, width: 1, labelBackgroundColor: c.ink },
        horzLine: { color: c.cross, style: LineStyle.Dashed, width: 1, labelBackgroundColor: c.ink },
      },
      localization: {
        timeFormatter: (t: Time) => {
          if (typeof t !== "number") return "";
          const d = new Date((t - (dailyRef.current ? 0 : shift())) * 1000);
          return dailyRef.current ? `${two(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} '${two(d.getUTCFullYear() % 100)}` : `${two(d.getDate())} ${MONTHS[d.getMonth()]} ${two(d.getHours())}:${two(d.getMinutes())}`;
        },
      },
      // A vertical swipe on a phone scrolls the page, not the price axis. Both axes stretch when dragged (the price axis
      // then stops fitting itself, and the chart drags up and down too); a double click on an axis puts it back.
      handleScroll: { vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
    });
    const format = { type: "custom" as const, formatter: priceText, minMove: 0.01 };
    const b = ch.addSeries(CandlestickSeries, {
      upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down, borderVisible: false,
      priceLineVisible: false, lastValueVisible: true, priceFormat: format,
    });
    const l = ch.addSeries(AreaSeries, {
      lineColor: c.ink, lineWidth: 2, topColor: alpha(c.ink, 0.1), bottomColor: alpha(c.ink, 0), priceLineVisible: false,
      lastValueVisible: true, crosshairMarkerRadius: 4, priceFormat: format, visible: false,
    });
    chart.current = ch;
    bars.current = b;
    line.current = l;
    // The range is laid out again once the chart knows its width, and whenever that changes before it's touched.
    const onSize = () => fit.current();
    ch.timeScale().subscribeSizeChange(onSize);
    return () => {
      ch.timeScale().unsubscribeSizeChange(onSize);
      ch.remove();
      chart.current = null; bars.current = null; line.current = null; drawn.current = null;
    };
  }, []);

  // Repaint when the theme changes.
  useEffect(() => {
    const el = host.current;
    if (!el || !chart.current || !bars.current || !line.current) return;
    const c = colors(el);
    chart.current.applyOptions({ layout: { textColor: c.text }, grid: { horzLines: { color: c.grid } }, crosshair: { vertLine: { color: c.cross, labelBackgroundColor: c.ink }, horzLine: { color: c.cross, labelBackgroundColor: c.ink } } });
    bars.current.applyOptions({ upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
    line.current.applyOptions({ lineColor: c.ink, topColor: alpha(c.ink, 0.1), bottomColor: alpha(c.ink, 0) });
  }, [theme]);

  // Candles or the line: one shows, both keep their data.
  useEffect(() => {
    bars.current?.applyOptions({ visible: style === "candles" });
    line.current?.applyOptions({ visible: style === "area" });
  }, [style]);

  useEffect(() => {
    const b = bars.current, l = line.current, ch = chart.current;
    if (!b || !l || !ch) return;
    if (!candles?.length) {
      b.setData([]);
      l.setData([]);
      drawn.current = null;
      fit.current = () => {};
      return;
    }
    const off = daily ? 0 : shift();
    const last = candles[candles.length - 1];
    const format = { type: "custom" as const, formatter: priceText, minMove: stepFor(last.c) };
    b.applyOptions({ priceFormat: format });
    l.applyOptions({ priceFormat: format });
    ch.applyOptions({ timeScale: { timeVisible: !daily } });
    const ts = ch.timeScale();
    const was = drawn.current;
    const view = ts.getVisibleLogicalRange();
    b.setData(candles.map((x) => ({ time: (x.t + off) as UTCTimestamp, open: x.o, high: x.h, low: x.l, close: x.c })));
    l.setData(candles.map((x) => ({ time: (x.t + off) as UTCTimestamp, value: x.c })));
    const n = candles.length;
    if (was && was.key === dataKey && view) {
      // The same chart, read again: candles put in front shift the view by as many; new ones at the end are followed
      // when the view was at the end.
      const front = Math.max(0, candles.findIndex((x) => x.t === was.first));
      const behind = n - was.n - front;
      const atEnd = view.to >= was.n - 1;
      if (front > 0) lead.current = 0;
      ts.setVisibleLogicalRange(shiftedView(view, front + (atEnd ? Math.max(0, behind) : 0)));
      fit.current = () => {};
    } else {
      // A new chart: the range itself (its candles since the range began), room at the left for the first time label.
      const since = last.t - RANGE_DAYS[range] * 86_400;
      const inRange = Math.max(2, n - candles.findIndex((x) => x.t >= since));
      ts.applyOptions({ minBarSpacing: MIN_SPACING });
      fit.current = () => {
        const w = ts.width();
        if (w <= 0) return;
        lead.current = Math.ceil((28 / w) * inRange);
        ts.setVisibleLogicalRange({ from: n - inRange - lead.current, to: n - 1 + RIGHT });
      };
      fit.current();
    }
    drawn.current = { key: dataKey, first: candles[0].t, n };
  }, [candles, dataKey, daily, range]);

  useEffect(() => {
    const ts = chart.current!.timeScale();
    return watchHistory(ts, async (signal) => {
      const result = await onOlder(signal);
      if (result === "end" && !signal.aborted && drawn.current) {
        const n = drawn.current.n + lead.current + RIGHT;
        ts.applyOptions({ minBarSpacing: Math.max(MIN_SPACING, ts.width() / n) });
      }
      return result;
    }, () => lead.current);
  }, [onOlder]);

  // Once the view is moved by hand, a resize keeps it.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const stop = () => { fit.current = () => {}; };
    el.addEventListener("wheel", stop, { passive: true });
    el.addEventListener("pointerdown", stop, { passive: true });
    return () => { el.removeEventListener("wheel", stop); el.removeEventListener("pointerdown", stop); };
  }, []);

  return (
    <div className="pc-host sp-line" ref={host}>
      {!candles && !failed ? <span className="skel pc-skel" aria-hidden /> : null}
      {!candles && failed ? <p className="pc-note" role="status">The chart isn&apos;t loading right now. Trying again.</p> : null}
      {candles && !candles.length ? <p className="pc-note" role="status">No trades in this range yet.</p> : null}
    </div>
  );
}
