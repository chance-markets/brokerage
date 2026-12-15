import type { Tick } from "./crypto";

export const HISTORY_RANGES = ["1h", "6h", "1d", "1w", "1m", "max"] as const;
export type HistoryRange = typeof HISTORY_RANGES[number];

/** Seconds per observation from Polymarket and per candle on the opening chart. */
export const HISTORY: Record<HistoryRange, { sample: number; bar: number }> = {
  "1h": { sample: 60, bar: 120 },
  "6h": { sample: 60, bar: 300 },
  "1d": { sample: 60, bar: 900 },
  "1w": { sample: 300, bar: 1800 },
  "1m": { sample: 600, bar: 10800 },
  max: { sample: 10800, bar: 43200 },
};

export interface PriceBar { time: number; open: number; high: number; low: number; close: number }
const bucket = (time: number, seconds: number) => Math.floor(time / seconds) * seconds;

/** Ordered observations, including multiple quotes per second. Never invent prices for quiet periods. */
export function addPrice(bars: PriceBar[], point: Tick, seconds: number) {
  const time = bucket(point.time, seconds);
  const last = bars.at(-1);
  const price = point.value;
  if (!last || time > last.time) {
    const bar = { time, open: price, high: price, low: price, close: price };
    bars.push(bar);
    return bar;
  }
  if (time < last.time || price === last.close) return;
  last.high = Math.max(last.high, price);
  last.low = Math.min(last.low, price);
  last.close = price;
  return last;
}

export function priceBars(points: readonly Tick[], seconds: number) {
  const bars: PriceBar[] = [];
  for (const point of points) addPrice(bars, point, seconds);
  return bars;
}

/** Wider presets overlap the current chart. Keep the more detailed bars, including every live high and low.
 * If older observations are too far apart, group the whole chart at a consistent multiple of its current step. */
export function extendBars(current: PriceBar[], seconds: number, points: Tick[], sample: number) {
  if (!current.length) return null;
  const step = Math.max(seconds, Math.ceil(2 * sample / seconds) * seconds);
  const start = bucket(current[0].time, step);
  const bars = priceBars(points.filter((p) => p.time < start), step);
  if (!bars.length) return null;
  if (step === seconds) return { bars: bars.concat(current), step };
  for (const bar of current) {
    const time = bucket(bar.time, step);
    const last = bars.at(-1)!;
    if (time !== last.time) bars.push({ ...bar, time });
    else {
      last.high = Math.max(last.high, bar.high);
      last.low = Math.min(last.low, bar.low);
      last.close = bar.close;
    }
  }
  return { bars, step };
}

/** Match the last visible time and the duration of a panned view after regrouping into wider bars. */
export function regroupedView(view: { from: number; to: number }, current: PriceBar[], seconds: number, extended: { bars: PriceBar[]; step: number }) {
  const { bars, step } = extended;
  const anchor = Math.max(0, Math.min(current.length - 1, Math.round(view.to)));
  const time = bucket(current[anchor].time, step);
  const index = bars.findIndex((b) => b.time === time);
  const to = index + (view.to - anchor) * seconds / step;
  const count = Math.max(2, (view.to - view.from + 1) * seconds / step);
  return { from: to - count + 1, to };
}
