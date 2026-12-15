"use client";

/**
 * An outcome's chance over time. Both chart styles share the same history and live price buckets.
 * Coloured from the kit's tokens, read through a probe so both themes paint right. The host needs its height from
 * layout (flex: 1; min-height: 0).
 */
import { useEffect, useRef, useState } from "react";
import { AreaSeries, CandlestickSeries, ColorType, CrosshairMode, LineStyle, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { useResolvedTheme } from "@/components/providers/ThemeProvider";
import { shiftedView, watchHistory } from "@/components/trade/chartHistory";
import { addPrice, extendBars, HISTORY, HISTORY_RANGES, priceBars, regroupedView, type HistoryRange, type PriceBar } from "@/lib/pm/chart";
import type { Tick } from "@/lib/pm/crypto";
import { priceHistory } from "@/lib/pm/data";
import { marketSocket, shownPrice, type Quote } from "@/lib/pm/socket";
import { keep, seen, seenKey } from "@/lib/seen";
import type { ChartMode } from "./ChartControls";

/** Where a chart's points are kept once read, so coming back to it draws them at once. */
const pointsKey = (tokenId: string, range: HistoryRange) => seenKey("market", "pm:chart", tokenId, range);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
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
/** "64%", or "63.4%" where the axis steps finer than a point. */
const pct = (p: number) => `${Math.round(p * 1000) / 10}%`;
const candleColors = (c: ReturnType<typeof colors>) => ({ upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
const alpha = (color: string, a: number) => {
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(color);
  return rgb ? `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${a})` : color;
};

export function ProbChart({ tokenId, range, mode }: { tokenId: string; range: HistoryRange; mode: ChartMode }) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);
  const candles = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "empty" | "failed">(() => {
    const was = seen<Tick[]>(pointsKey(tokenId, range));
    return !was ? "loading" : was.length ? "ready" : "empty";
  });
  const theme = useResolvedTheme();

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const c = colors(el);
    const off = shift();
    const ch = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: c.text, fontFamily: getComputedStyle(el).getPropertyValue("--font-sans").trim() || "system-ui, sans-serif", fontSize: 13, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: c.grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, fixRightEdge: true, minBarSpacing: 0.05, lockVisibleTimeRangeOnResize: true, enableConflation: true },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: c.cross, style: LineStyle.Dashed, width: 1, labelBackgroundColor: c.ink },
        horzLine: { color: c.cross, style: LineStyle.Dashed, width: 1, labelBackgroundColor: c.ink },
      },
      localization: {
        priceFormatter: pct,
        timeFormatter: (t: number) => { const d = new Date((t - off) * 1000); return `${two(d.getDate())} ${MONTHS[d.getMonth()]} ${two(d.getHours())}:${two(d.getMinutes())}`; },
      },
      handleScale: { axisPressedMouseMove: false },
      handleScroll: { vertTouchDrag: false },
    });
    const priceFormat = { type: "custom" as const, formatter: pct, minMove: 0.001 };
    const s = ch.addSeries(AreaSeries, {
      lineColor: c.ink, lineWidth: 2, topColor: alpha(c.ink, 0.1), bottomColor: alpha(c.ink, 0), priceLineVisible: false,
      lastValueVisible: true, crosshairMarkerRadius: 4, priceFormat,
    });
    candles.current = ch.addSeries(CandlestickSeries, { ...candleColors(c), priceFormat, priceLineVisible: false, borderVisible: false, visible: false });
    s.priceScale().applyOptions({ autoScale: true });
    chart.current = ch;
    series.current = s;
    return () => { ch.remove(); chart.current = null; series.current = null; candles.current = null; };
  }, []);

  // Repaint when the theme changes.
  useEffect(() => {
    const el = host.current;
    if (!el || !chart.current || !series.current) return;
    const c = colors(el);
    chart.current.applyOptions({ layout: { textColor: c.text }, grid: { horzLines: { color: c.grid } }, crosshair: { vertLine: { color: c.cross, labelBackgroundColor: c.ink }, horzLine: { color: c.cross, labelBackgroundColor: c.ink } } });
    series.current.applyOptions({ lineColor: c.ink, topColor: alpha(c.ink, 0.1), bottomColor: alpha(c.ink, 0) });
    candles.current?.applyOptions(candleColors(c));
  }, [theme]);

  useEffect(() => {
    series.current?.applyOptions({ visible: mode === "line" });
    candles.current?.applyOptions({ visible: mode === "candle" });
  }, [mode]);

  useEffect(() => {
    const scale = chart.current?.timeScale(), line = series.current, sticks = candles.current;
    if (!scale || !line || !sticks) return;
    const ctl = new AbortController();
    const k = pointsKey(tokenId, range);
    const off = shift();
    const time = (bar: PriceBar) => (bar.time + off) as UTCTimestamp;
    let step = HISTORY[range].bar;
    const was = seen<Tick[]>(k);
    let bars = priceBars(was ?? [], step);
    let loaded = range;
    const draw = () => {
      sticks.setData(bars.map((bar) => ({ ...bar, time: time(bar) })));
      line.setData(bars.map((bar) => ({ time: time(bar), value: bar.close })));
    };
    scale.applyOptions({ fixLeftEdge: range === "max" });
    draw();
    if (bars.length) scale.fitContent();
    setState(bars.length ? "ready" : "loading");

    // Take each price from the shared socket before the screen throttles its redraws. An intervening
    // high or low belongs to the candle even when the quote goes back to its old price in the same frame.
    const socket = marketSocket();
    let pending: Tick[] | null = [];
    let latest = 0;
    const onQuote = (id: string, q: Quote) => {
      if (id !== tokenId || !q.time || q.time < latest) return;
      const value = shownPrice(q);
      if (value == null) return;
      latest = q.time;
      const point = { time: latest, value };
      const last = pending?.at(-1);
      if (pending && (!last || last.value !== value || Math.floor(last.time / step) !== Math.floor(latest / step))) pending.push(point);
      if (pending && !bars.length) return;
      const bar = addPrice(bars, point, step);
      if (!bar) return;
      sticks.update({ ...bar, time: time(bar) });
      line.update({ time: time(bar), value: bar.close });
      if (bars.length === 1) { scale.fitContent(); setState("ready"); }
    };
    const stop = socket.follow([tokenId], onQuote);
    const current = socket.quote(tokenId);
    if (current) onQuote(tokenId, current);

    let unwatch: (() => void) | undefined;
    const start = (points: Tick[], failed = false) => {
      if (ctl.signal.aborted) return;
      const view = bars.length ? scale.getVisibleLogicalRange() : null;
      const previous = bars;
      bars = priceBars(points, step);
      const last = points.at(-1)?.time ?? 0;
      for (const tick of pending ?? []) if (tick.time >= last) addPrice(bars, tick, step);
      pending = null;
      latest = Math.max(latest, last);
      draw();
      if (view && bars.length && previous[0].time === bars[0].time) {
        scale.setVisibleLogicalRange(shiftedView(view, view.to >= previous.length - 1 ? bars.length - previous.length : 0));
      } else if (bars.length) scale.fitContent();
      setState(bars.length ? "ready" : failed ? "failed" : "empty");
      if (range === "max") return;
      unwatch = watchHistory(scale, async (signal) => {
        const next = HISTORY_RANGES[HISTORY_RANGES.indexOf(loaded) + 1];
        if (!next) return "end";
        if (!bars.length) return "wait";
        const older = await priceHistory(tokenId, next, signal);
        if (signal.aborted) return "end";
        const view = scale.getVisibleLogicalRange();
        // The user may already be back in the finer range by the time the older prices arrive.
        if (!view || view.from >= -0.5) return "wait";
        const extended = extendBars(bars, step, older, HISTORY[next].sample);
        const end = !extended || next === "max";
        if (extended) {
          const nextView = extended.step === step ? shiftedView(view, extended.bars.length - bars.length) : regroupedView(view, bars, step, extended);
          bars = extended.bars;
          step = extended.step;
          loaded = next;
          draw();
          scale.setVisibleLogicalRange(nextView);
        }
        if (end) scale.applyOptions({ fixLeftEdge: true });
        return end ? "end" : "more";
      });
    };
    priceHistory(tokenId, range, ctl.signal).then((points) => {
      if (ctl.signal.aborted) return;
      keep(k, points);
      start(points);
    }, () => start(was ?? [], true));
    return () => { ctl.abort(); stop(); unwatch?.(); };
  }, [tokenId, range]);

  return (
    <div className="pc-host pm-chart" ref={host}>
      {state === "loading" ? <span className="skel pc-skel" aria-hidden /> : null}
      {state === "empty" ? <p className="pc-note" role="status">No trades in this range yet.</p> : null}
      {state === "failed" ? <p className="pc-note" role="status">The chart isn&apos;t loading right now.</p> : null}
    </div>
  );
}
