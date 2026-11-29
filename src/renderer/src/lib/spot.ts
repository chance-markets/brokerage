/**
 * What Spot's trades share: how far a trade's price may move, token amounts and prices as they read, and the price
 * chart's ranges and points.
 */
import { formatUsd, unitsToDecimal } from "./format";

/** How far the price may move against a swap before it stops, in basis points: presets, the default, the bounds. */
export const SLIPPAGE = { presets: [10, 50, 100], fallback: 50, min: 1, max: 500 } as const;
export const isSlippage = (bps: unknown): bps is number => typeof bps === "number" && Number.isInteger(bps) && bps >= SLIPPAGE.min && bps <= SLIPPAGE.max;
/** "0.5%", "0.25%", "1%". */
export const slippageText = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

const MINUS = "−";
const grouped = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * A token amount for reading, rounded down: dollars to the cent, anything else to four decimals from 1 up (two from
 * 1,000), and six significant digits below 1. Never shown as zero while there's some.
 */
export function tokenAmount(units: bigint, t: { decimals: number; stable?: boolean }): string {
  const neg = units < 0n;
  const [w, f = ""] = unitsToDecimal(neg ? -units : units, t.decimals).split(".");
  const whole = BigInt(w);
  const lead = f.search(/[1-9]/);
  let frac: string;
  if (t.stable) {
    frac = whole === 0n && lead >= 2 ? f.slice(0, lead + 2).replace(/0+$/, "") : f.slice(0, 2).padEnd(2, "0");
  } else {
    const dp = whole >= 1000n ? 2 : whole >= 1n ? 4 : lead < 0 ? 0 : lead + 6;
    frac = f.slice(0, dp).replace(/0+$/, "");
  }
  return (neg && units !== 0n ? MINUS : "") + grouped(w) + (frac ? "." + frac : "");
}

/** "0.5 ETH", "1,234.50 USDC". */
export const tokenLabel = (units: bigint, t: { decimals: number; stable?: boolean; symbol: string }) => `${tokenAmount(units, t)} ${t.symbol}`;

/** One side of a trade, as a move shows it: "0.5 ETH", or "$12.40" for the account's dollars. */
export const sideLabel = (units: string | bigint, side: { token: string; symbol: string; decimals: number; usd?: boolean }) =>
  side.usd ? formatUsd(Number(BigInt(units)) / 10 ** side.decimals) : tokenLabel(BigInt(units), { decimals: side.decimals, symbol: side.symbol });

/** A price without its sign: "2,370.65" from a dollar up, four significant digits below ("0.06163"). */
export function priceText(p: number): string {
  if (!Number.isFinite(p)) return "";
  if (Math.abs(p) >= 1) return p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return p.toLocaleString("en-US", { maximumSignificantDigits: 4, minimumSignificantDigits: 2 });
}
export const usdPrice = (p: number) => (Number.isFinite(p) ? "$" + priceText(p) : "");

/* ── the price chart ── */

export type SpotRange = "1d" | "1w" | "1m" | "1y";
export const SPOT_RANGES: { value: SpotRange; label: string; long: string }[] = [
  { value: "1d", label: "1D", long: "1 day" },
  { value: "1w", label: "1W", long: "1 week" },
  { value: "1m", label: "1M", long: "1 month" },
  { value: "1y", label: "1Y", long: "1 year" },
];
export const isSpotRange = (v: unknown): v is SpotRange => SPOT_RANGES.some((r) => r.value === v);

export interface PricePoint {
  /** Unix seconds. */
  t: number;
  /** Dollars. */
  v: number;
}

/** One candle: its open time (unix seconds) and its open, high, low and close, in dollars. */
export interface PriceCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

/** How the chart draws the price: candles, or one line over a soft fill. */
export type ChartStyle = "candles" | "area";
export const CHART_STYLES: { value: ChartStyle; label: string }[] = [
  { value: "candles", label: "Candles" },
  { value: "area", label: "Area" },
];
export const isChartStyle = (v: unknown): v is ChartStyle => v === "candles" || v === "area";

/**
 * A price feed without its bad prints: a point far from the middle of its neighbours (more than four spreads of them,
 * and more than 2% off) is a misread trade, not the market, so it's left out. A move that holds stays in. At either
 * end the neighbours are the nearest ones on the one side, so the first and last points are judged as well.
 */
export function withoutSpikes(points: PricePoint[], half = 3): PricePoint[] {
  const values = points.map((x) => x.v);
  return points.filter((p, i) => !spiked(values, i, p.v, half));
}

/**
 * Candles without their bad prints, the same way: one whose close is a misread trade is left out, and a wick that
 * reaches that far (a single trade far off the market) is drawn to the candle's body instead.
 */
export function tamedCandles(candles: PriceCandle[], half = 3): PriceCandle[] {
  const closes = candles.map((x) => x.c);
  const kept = candles.filter((x, i) => !spiked(closes, i, x.c, half));
  const near = kept.map((x) => x.c);
  return kept.map((x, i) => {
    const top = Math.max(x.o, x.c), bottom = Math.min(x.o, x.c);
    return { ...x, h: spiked(near, i, x.h, half) ? top : Math.max(x.h, top), l: spiked(near, i, x.l, half) ? bottom : Math.min(x.l, bottom) };
  });
}

/** Whether `v`, at `i`, is far from the middle of its neighbours in `values`: more than four spreads, and more than 2%. */
function spiked(values: number[], i: number, v: number, half: number): boolean {
  const width = 2 * half + 1;
  const from = Math.max(0, Math.min(i - half, values.length - width));
  const near = values.slice(from, from + width).sort((a, b) => a - b);
  const mid = near[Math.floor(near.length / 2)];
  if (!(mid > 0)) return !(v > 0);
  const spread = near.map((x) => Math.abs(x - mid)).sort((a, b) => a - b)[Math.floor(near.length / 2)] * 1.4826;
  const off = Math.abs(v - mid);
  return off > 4 * spread && off > 0.02 * mid;
}
