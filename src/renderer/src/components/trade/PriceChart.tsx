"use client";

/**
 * Candles for one perp: the ones it last showed for that market and interval at once, then the REST snapshot, then
 * live candles from the provider's one socket (the version that never freezes after a failed refetch). Coloured from
 * the kit's tokens: long and short for the candles, quiet greys for everything else.
 *
 * The host needs a real height from layout (flex: 1; min-height: 0), never from its content: autoSize follows it.
 */
import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineStyle, TickMarkType, createChart,
  type CandlestickData, type HistogramData, type IChartApi, type IPriceLine, type ISeriesApi, type Time, type UTCTimestamp,
} from "lightweight-charts";
import { usePerps } from "@/components/providers/PerpsProvider";
import { useResolvedTheme } from "@/components/providers/ThemeProvider";
import { INTERVAL_MS } from "@/lib/hl/data";
import type { Candle, ChartInterval, PerpOrder, Side } from "@/lib/hl/types";
import { keep, seen, seenKey } from "@/lib/seen";
import { shiftedView, watchHistory } from "./chartHistory";
import { fmtPx } from "./format";
import { orderLevels } from "./orderLevels";

const BARS = 500;
const MIN_SPACING = 0.15;
const ordered = (rows: Candle[]) => [...rows].sort((a, b) => a.time - b.time).filter((c, i, a) => i === 0 || c.time !== a[i - 1].time);
const FALLBACK_FONT = "system-ui, sans-serif";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
/** This device's UTC offset right now, in seconds. */
const localOffset = () => -new Date().getTimezoneOffset() * 60;

/**
 * The crosshair's time. Intraday: the real moment in this device's zone, with the offset that applied on that date,
 * so bars from before a clock change read right. Daily: HL's day is a UTC day, so its UTC date and no time.
 */
function crossLabel(time: Time, s: ChartState): string {
  if (typeof time !== "number") return "";
  const d = new Date((time - s.shift) * 1000);
  if (s.daily) return `${two(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} '${two(d.getUTCFullYear() % 100)}`;
  return `${two(d.getDate())} ${MONTHS[d.getMonth()]} '${two(d.getFullYear() % 100)} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Axis times, like the crosshair, as the real local clock. Day, month and year marks keep the chart's own labels. */
function tickLabel(time: Time, type: TickMarkType, s: ChartState): string | null {
  if (typeof time !== "number" || s.daily || (type !== TickMarkType.Time && type !== TickMarkType.TimeWithSeconds)) return null;
  const d = new Date((time - s.shift) * 1000);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

type Colors = { up: string; down: string; grid: string; text: string; cross: string; label: string; font: string };

/**
 * The kit's token values as the host paints them. A token is light-dark(light, dark), so it's read through a probe's
 * computed colour (resolved for the page's theme), never as the token's text.
 */
function readColors(el: HTMLElement): Colors {
  const probe = document.createElement("span");
  probe.style.display = "none";
  el.appendChild(probe);
  const cs = getComputedStyle(probe);
  const v = (name: string, fallback: string) => {
    probe.style.color = `var(${name}, ${fallback})`;
    return cs.color || fallback;
  };
  const colors = {
    up: v("--color-long", "#0b7a52"),
    down: v("--color-short", "#b0122c"),
    grid: v("--color-surface-2", "#f2f2f2"),
    text: v("--color-ink-3", "#605f5f"),
    cross: v("--color-edge-3", "#c4c4c4"),
    label: v("--color-ink", "#000000"),
    font: getComputedStyle(el).getPropertyValue("--font-sans").trim() || FALLBACK_FONT,
  };
  probe.remove();
  return colors;
}

/** A resolved colour ("rgb(r, g, b)" or "#rrggbb") at an alpha. Anything else is returned as is. */
function withAlpha(color: string, a: number): string {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (hex) return `rgba(${parseInt(hex[1], 16)}, ${parseInt(hex[2], 16)}, ${parseInt(hex[3], 16)}, ${a})`;
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(color);
  return rgb ? `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${a})` : color;
}

function themeOptions(c: Colors) {
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: c.text },
    grid: { vertLines: { visible: false }, horzLines: { color: c.grid } },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: c.cross, style: LineStyle.Dashed, width: 1 as const, labelBackgroundColor: c.label },
      horzLine: { color: c.cross, style: LineStyle.Dashed, width: 1 as const, labelBackgroundColor: c.label },
    },
  };
}

const candleColors = (c: Colors) => ({ upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down, borderVisible: false });

type ChartState = {
  chart: IChartApi;
  candles: ISeriesApi<"Candlestick">;
  orderLines: Map<number, IPriceLine>;
  vol: ISeriesApi<"Histogram"> | null;
  colors: Colors;
  /**
   * Seconds added to every candle time so the chart (which lays out in UTC) puts its day and hour marks on local ones.
   * One offset per snapshot, taken when it loads: per-bar offsets repeat an hour when clocks go back, which the chart
   * can't draw. The labels undo it per bar (crossLabel, tickLabel), so they stay right across a clock change.
   */
  shift: number;
  /** 1d: HL's candles are UTC days, so no shift and no time of day. */
  daily: boolean;
};

// On a tight ladder the chart stacks labels far from their lines. Leave one row (18px) between repeated
// labels as the price scale changes. Keep every line and let distinct labels like stop loss and limit coexist.
function spaceOrderLabels({ candles, orderLines }: ChartState) {
  if (!orderLines.size) return;
  const height = candles.getPane().getHeight();
  const last = new Map<string, number>();
  for (const [price, line] of orderLines) {
    const y = candles.priceToCoordinate(price);
    if (y == null) continue;
    const { title, axisLabelVisible } = line.options();
    const previous = last.get(title);
    const show = y >= 0 && y <= height && (previous == null || y - previous >= 18);
    if (show) last.set(title, y);
    if (show !== axisLabelVisible) line.applyOptions({ axisLabelVisible: show });
  }
}

export interface PriceChartProps {
  /** Exact coin name from the universe ("BTC", "kPEPE"). */
  coin: string;
  interval: ChartInterval;
  /** Decimals to label prices with (PerpMarket.pxDecimals). */
  pxDecimals: number;
  /** Open orders from this terminal's account. Papertrade shares the chart without them. */
  orders?: readonly PerpOrder[];
  /** Dashed line at the open position's entry, in the side's colour. */
  entry?: { price: number; side: Side } | null;
  /** A quiet line where the open position would be liquidated. */
  liquidation?: number | null;
  /** Volume bars under the candles. Read once, when the chart mounts. */
  volume?: boolean;
  className?: string;
}

export function PriceChart({ coin, interval, pxDecimals, orders, entry, liquidation, volume = true, className }: PriceChartProps) {
  const perps = usePerps();
  // The provider's functions may change identity between renders; the data effect should only follow coin and interval.
  const src = useRef(perps);
  src.current = perps;
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<ChartState | null>(null);
  const [failed, setFailed] = useState(false);
  const theme = useResolvedTheme();

  // Create once. StrictMode's mount / unmount / mount is fine: remove() fully disposes the first chart.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const colors = readColors(el);
    // Canvas text caches its widths per font string. If our font isn't ready yet, start on the fallback and switch
    // when it is, so the axis re-measures.
    const fontReady = document.fonts ? document.fonts.check(`11px ${colors.font}`) : true;
    const chart = createChart(el, {
      autoSize: true,
      ...themeOptions(colors),
      layout: {
        ...themeOptions(colors).layout,
        fontSize: 11,
        fontFamily: fontReady ? colors.font : FALLBACK_FONT,
        // The credit is a link under the chart (the licence asks for one or the other).
        attributionLogo: false,
      },
      // entireTextOnly: an axis label that would be cut by the chart's edge isn't drawn at all.
      rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.1, bottom: volume ? 0.25 : 0.1 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 4, rightBarStaysOnScroll: true, minBarSpacing: MIN_SPACING, enableConflation: true },
      // A vertical swipe on a phone scrolls the page, not the price axis.
      handleScroll: { vertTouchDrag: false },
    });
    const candles = chart.addSeries(CandlestickSeries, { ...candleColors(colors), priceLineStyle: LineStyle.Dotted });
    let vol: ISeriesApi<"Histogram"> | null = null;
    if (volume) {
      vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    }
    const state: ChartState = { chart, candles, orderLines: new Map(), vol, colors, shift: 0, daily: false };
    stateRef.current = state;
    candles.attachPrimitive({ updateAllViews: () => spaceOrderLabels(state) });
    chart.applyOptions({
      localization: { timeFormatter: (t: Time) => crossLabel(t, state) },
      timeScale: { tickMarkFormatter: (t: Time, type: TickMarkType) => tickLabel(t, type, state) },
    });

    if (!fontReady) {
      document.fonts.load(`11px ${colors.font}`).then(() => {
        if (stateRef.current === state) chart.applyOptions({ layout: { fontFamily: colors.font } });
      }, () => {});
    }

    return () => {
      chart.remove();
      if (stateRef.current === state) stateRef.current = null;
    };
    // volume is read once, at mount, on purpose.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The theme changed: repaint in its colours. Volume bars carry their own colour, so they're recoloured in place.
  useEffect(() => {
    const s = stateRef.current, el = hostRef.current;
    if (!s || !el) return;
    const was = s.colors;
    const c = readColors(el);
    if (c.up === was.up && c.down === was.down && c.grid === was.grid && c.text === was.text && c.cross === was.cross && c.label === was.label) return;
    s.colors = c;
    s.chart.applyOptions(themeOptions(c));
    s.candles.applyOptions(candleColors(c));
    if (s.vol) {
      const upWas = withAlpha(was.up, 0.26);
      s.vol.setData(s.vol.data().map((b) => {
        const bar = b as HistogramData<Time>;
        return bar.color === undefined ? bar : { ...bar, color: withAlpha(bar.color === upWas ? c.up : c.down, 0.26) };
      }));
    }
  }, [theme]);

  // Price labels at the market's tick, grouped like every other price on the page ("84,310", not "84310").
  // minMove stays: the axis steps are built from it, so a sub-cent market still gets its ticks.
  useEffect(() => {
    const d = Math.max(0, Math.min(8, pxDecimals));
    stateRef.current?.candles.applyOptions({ priceFormat: { type: "custom", formatter: (px: number) => fmtPx(px, d), minMove: 1 / 10 ** d } });
  }, [pxDecimals, coin]);

  // Data: the candles last shown here, then snapshot + live candles. Re-runs on market or interval change.
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    const { chart, candles } = s;
    const scale = chart.timeScale();
    const ctl = new AbortController();
    let unwatch: (() => void) | undefined;
    const key = seenKey("market", "perps:candles", coin, interval);
    let alive = true;
    let seq = 0;
    let hasData = false; // a snapshot is on screen
    let seeded = false; // the candles last shown here are on screen, until a snapshot replaces them
    let inFlight = false; // a snapshot request is running
    let lastT = 0; // open time (s) of the newest candle on screen
    let lastClose = 0; // and its close
    let shown: Candle[] = []; // what's on screen, oldest first: kept for the next visit
    const step = INTERVAL_MS[interval] / 1000;
    let pending = new Map<number, Candle>(); // live candles seen while a snapshot is in flight, newest per open time
    let retry: ReturnType<typeof setTimeout> | undefined;

    const bar = (c: Candle): CandlestickData<Time> => ({ time: (c.time + s.shift) as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close });
    const volBar = (c: Candle): HistogramData<Time> => ({
      time: (c.time + s.shift) as UTCTimestamp, value: c.volume,
      color: withAlpha(c.close >= c.open ? s.colors.up : s.colors.down, 0.26),
    });
    const draw = (rows: Candle[]) => {
      shown = rows;
      candles.setData(rows.map(bar));
      s.vol?.setData(rows.map(volBar));
    };
    const older = async (signal: AbortSignal) => {
      const before = shown[0]?.time;
      if (!before) return "wait";
      const got = await src.current.loadCandles(coin, interval, BARS, signal, before);
      if (signal.aborted) return "end";
      const rows = ordered(got).filter((c) => c.time < shown[0].time);
      if (!rows.length) {
        scale.applyOptions({ minBarSpacing: Math.max(MIN_SPACING, scale.width() / (shown.length + 4)) });
        return "end";
      }
      // Take the view and the live tail at response time. Both may have moved during the read.
      const view = scale.getVisibleLogicalRange();
      draw([...rows, ...shown]);
      if (view) scale.setVisibleLogicalRange(shiftedView(view, rows.length));
      return "more";
    };
    const put = (c: Candle) => {
      candles.update(bar(c));
      s.vol?.update(volBar(c));
      if (shown[shown.length - 1]?.time === c.time) shown[shown.length - 1] = c;
      else shown.push(c);
    };
    const apply = (c: Candle) => {
      if (c.time < lastT) return; // older than what's on screen: update() would throw
      // The socket only sends buckets that traded; HL's snapshot fills quiet ones flat at the last close. Do the same,
      // or a quiet stretch collapses into one gap (bars are laid out by index, not time). At most a chart's worth.
      if (lastT && c.time > lastT + step) {
        for (let t = Math.max(lastT + step, c.time - BARS * step); t < c.time; t += step) {
          put({ time: t, open: lastClose, high: lastClose, low: lastClose, close: lastClose, volume: 0 });
        }
      }
      lastT = c.time;
      lastClose = c.close;
      put(c);
    };
    // First load, and again after every reconnect. A failed refetch keeps the old candles moving on live data and
    // retries with backoff, so the chart never freezes on a network blip.
    const load = async (attempt = 0) => {
      clearTimeout(retry);
      const mine = ++seq;
      inFlight = true;
      pending = new Map();
      try {
        const got = await src.current.loadCandles(coin, interval, BARS, ctl.signal);
        if (!alive || mine !== seq) return;
        // The production build of the chart doesn't check order: sort and drop repeats so bad data can't draw wrong.
        const rows = ordered(got);
        s.shift = s.daily ? 0 : localOffset(); // a reload after a clock change picks up the new offset
        // A reconnect replaces the recent snapshot, leaving the history the user loaded in place.
        const earlier = hasData ? shown.filter((c) => !rows.length || c.time < rows[0].time) : [];
        draw([...earlier, ...rows]);
        lastT = shown.at(-1)?.time ?? 0;
        lastClose = shown.at(-1)?.close ?? 0;
        // Over the last candles shown here, the chart is already framed on the latest ones and keeps that framing.
        const first = !hasData && !seeded;
        hasData = true;
        inFlight = false;
        [...pending.values()].sort((a, b) => a.time - b.time).forEach(apply);
        pending.clear();
        if (first) chart.timeScale().scrollToRealTime(); // a refetch keeps the user's scroll
        unwatch ??= watchHistory(scale, older);
        setFailed(false);
      } catch {
        if (!alive || mine !== seq) return;
        inFlight = false;
        pending.clear();
        setFailed(true);
        retry = setTimeout(() => { if (alive) void load(attempt + 1); }, Math.min(30_000, 2_000 * 2 ** attempt));
      }
    };

    s.daily = interval === "1d";
    s.shift = s.daily ? 0 : localOffset();
    chart.applyOptions({ timeScale: { timeVisible: !s.daily, minBarSpacing: MIN_SPACING } });
    // Clear the old market first so its candles never sit under the new name. The ones this chart last showed for the
    // new one come back at once, framed on the latest as a first load is, while the snapshot loads to replace them.
    draw([]);
    const last = seen<Candle[]>(key);
    if (last?.length) {
      draw(last.slice());
      lastT = shown[shown.length - 1].time;
      lastClose = shown[shown.length - 1].close;
      seeded = true;
      chart.timeScale().scrollToRealTime();
    }
    setFailed(false);
    const unsubscribe = src.current.subscribeCandles(coin, interval, (c) => {
      if (!alive) return;
      if (inFlight) pending.set(c.time, c); // replayed on top of the snapshot when it lands
      // Keep the chart moving meanwhile. Over the last candles shown here, only a candle that carries straight on from
      // them: filling the gap to a later one would draw the time away as a flat line.
      if (hasData || (seeded && c.time <= lastT + step)) apply(c);
    }, () => { if (alive) void load(); });
    void load();

    return () => {
      alive = false;
      ctl.abort();
      unwatch?.();
      clearTimeout(retry);
      unsubscribe();
      // Kept at a snapshot's length: a chart left open for hours has grown past it.
      if (hasData || seeded) keep(key, shown.slice(-BARS));
    };
  }, [coin, interval]);

  // Account snapshots replace the whole list. Keep unchanged lines on the series until their orders leave.
  useEffect(() => {
    const s = stateRef.current;
    if (!s || (!orders?.length && !s.orderLines.size)) return;
    const levels = orderLevels(coin, orders ?? []);
    const next = new Map<number, IPriceLine>();
    // Top to bottom for spaceOrderLabels, regardless of the order the levels arrived in.
    for (const [price, { title, tone }] of [...levels].sort(([a], [b]) => b - a)) {
      const ink = s.colors[tone];
      const options = { title, color: withAlpha(ink, 0.7), axisLabelColor: ink };
      const line = s.orderLines.get(price);
      if (line) {
        const current = line.options();
        if (current.title !== title || current.axisLabelColor !== ink) line.applyOptions(options);
        next.set(price, line);
      } else {
        next.set(price, s.candles.createPriceLine({
          ...options, price, lineWidth: 1, lineStyle: LineStyle.LargeDashed, axisLabelVisible: true,
        }));
      }
    }
    for (const [price, line] of s.orderLines) if (!next.has(price)) s.candles.removePriceLine(line);
    s.orderLines = next;
  }, [coin, orders, theme]);

  // Entry line, in the side's colour.
  const entryPrice = entry?.price;
  const entrySide = entry?.side;
  useEffect(() => {
    const s = stateRef.current;
    if (!s || entryPrice == null || !entrySide) return;
    const line = s.candles.createPriceLine({
      price: entryPrice,
      color: entrySide === "long" ? s.colors.up : s.colors.down,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: "Entry",
    });
    return () => { stateRef.current?.candles.removePriceLine(line); };
  }, [entryPrice, entrySide, theme]);

  // Liquidation line: quiet, in the axis colour.
  useEffect(() => {
    const s = stateRef.current;
    if (!s || liquidation == null || !(liquidation > 0)) return;
    const line = s.candles.createPriceLine({
      price: liquidation,
      color: s.colors.text,
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      axisLabelVisible: true,
      title: "Liquidation",
    });
    return () => { stateRef.current?.candles.removePriceLine(line); };
  }, [liquidation, theme]);

  return (
    <div className={className} style={{ position: "relative", width: "100%", height: "100%", minHeight: 0 }}>
      <div ref={hostRef} style={{ position: "absolute", inset: 0 }} />
      {failed ? <p className="pc-note" role="status">Couldn&apos;t load the chart. Trying again.</p> : null}
    </div>
  );
}
