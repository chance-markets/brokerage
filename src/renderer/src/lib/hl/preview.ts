/**
 * The order ticket's numbers, before anything is signed: size rounded the way Hyperliquid wants it, notional, fee,
 * the worst price a market order will accept, an estimated liquidation price, and the one thing (if any) stopping the
 * order, in plain words. Pure: the same function prices the ticket and builds the order, so they can't disagree.
 */
import { formatPrice, formatSize } from "@nktkas/hyperliquid/utils";
import { parseUnits, unitsToDecimal } from "@/lib/format";
import { BASE_FEES, maintenanceMargin, maintTiers, solveLiquidationPx, type HlMeta } from "./data";
import type { MarginMode, OrderPreview, OrderRequest, PerpAccount, PerpMarket, PerpOrder, PerpPosition, Side } from "./types";

/** HL's own UI: market orders are IOC limits 8% through the mark; sells never below 30% of it. */
export const MARKET_SLIPPAGE = 0.08;
export const MAX_SELL_SLIPPAGE = 0.7;
/** HL rejects non-reduce-only orders worth less than this. */
export const MIN_ORDER_USD = 10;
/** A triggered market order (stops, take profits) fills at most this far through its trigger: HL's own TP/SL rule. */
export const TRIGGER_SLIPPAGE = 0.1;
/** HL's TWAP: 5 minutes to 24 hours, at least $100 in all. */
export const TWAP_MINUTES = { min: 5, max: 1440 } as const;
export const TWAP_MIN_USD = 100;
/** How many limit orders a scale ladder holds. */
export const SCALE_ORDERS = { min: 2, max: 20 } as const;

/** Worst price for a market order, on the tick. Throws (FormatError) for a price that rounds to 0. */
export function marketLimitPx(markPx: number, isBuy: boolean, szDecimals: number, slippage = MARKET_SLIPPAGE): string {
  return formatPrice(markPx * (isBuy ? 1 + slippage : 1 - Math.min(slippage, MAX_SELL_SLIPPAGE)), szDecimals);
}

/** Coins rounded DOWN to szDecimals ("0" when nothing is left). The tiny nudge stops 2.9999999 from losing a step. */
export function roundSize(coins: number, szDecimals: number): string {
  if (!(coins > 0) || !Number.isFinite(coins)) return "0";
  const step = 10 ** szDecimals;
  const units = Math.floor(coins * step * (1 + 1e-12));
  return units > 0 ? formatSize((units / step).toFixed(szDecimals), szDecimals) : "0";
}

/** What the user typed ("84,500", "0,0045") as an exact decimal string, or null. */
export function typedPrice(input: string | undefined): string | null {
  if (!input?.trim()) return null;
  const u = parseUnits(input, 12);
  return u && u > 0n ? unitsToDecimal(u, 12) : null;
}

/** The most margin an order can use when `free` must also cover its taker fee (for a "Max" button). */
export const maxMargin = (free: number, leverage: number, takerFee: number) =>
  Math.max(0, Math.floor((free / (1 + Math.trunc(leverage) * takerFee)) * 100) / 100);

/** What taking liquidity costs on this market, as a fraction of size: the account's rate at its scale, plus Chance's. */
export const takerRate = (market: Pick<PerpMarket, "feeScale">, account: Pick<PerpAccount, "takerFee" | "builderFee"> | null) =>
  (account?.takerFee ?? BASE_FEES.takerFee) * market.feeScale + (account?.builderFee ?? 0);

export interface PreviewOptions {
  /**
   * Margin free for this side, USD: activeAssetData.availableToTrade[long ? 0 : 1] (it counts what a reducing order
   * releases). Defaults to account.withdrawable.
   */
  free?: number;
  /** The market's own dex meta, for tiered markets above their first tier. Without it the first tier is used. */
  meta?: HlMeta | null;
  /** The coin's margin mode as Hyperliquid has it now (activeAssetData or the position), when the order doesn't pick one. */
  leverageType?: MarginMode;
}

/**
 * The margin mode an order trades in: an open trade's own (Hyperliquid won't switch one that's open), else what was
 * picked, else the coin's setting, else cross. A market that only allows isolated is always isolated.
 */
export function marginModeOf(market: Pick<PerpMarket, "onlyIsolated">, open: MarginMode | null | undefined, picked?: MarginMode, current?: MarginMode): MarginMode {
  if (market.onlyIsolated) return "isolated";
  return open ?? picked ?? current ?? "cross";
}

/** A price as typed, if it's a real one: the exact string, and the tick's version of it (equal when it fits). */
function priceOf(input: string | undefined, szDecimals: number): { typed: string; onTick: string } | null {
  const typed = typedPrice(input);
  if (!typed) return null;
  let onTick: string;
  try { onTick = formatPrice(typed, szDecimals); } catch { return null; } // rounds to 0
  return Number(onTick) > 0 ? { typed, onTick } : null;
}

/** A price as Hyperliquid takes it (on the market's tick), or null when it isn't one. */
export function tickPx(input: string, szDecimals: number): string | null {
  return priceOf(input, szDecimals)?.onTick ?? null;
}

/** PerpAccount, optionally with parseState()'s cross numbers (spread its result in and they're used). */
export type PreviewAccount = PerpAccount & { crossAccountValue?: number; crossMaintenanceUsed?: number };

const fmtPx = (p: string) => Number(p).toLocaleString("en-US", { maximumFractionDigits: 8 });

export function orderPreview(market: PerpMarket, account: PreviewAccount | null, req: OrderRequest, opts: PreviewOptions = {}): OrderPreview {
  const isBuy = req.side === "long";
  const dir = isBuy ? 1 : -1;
  const mark = market.markPx ?? market.midPx;
  const mid = market.midPx ?? mark;
  const lev = Math.trunc(req.leverage);
  const margin = Number.isFinite(req.marginUsd) ? req.marginUsd : 0;
  const pos = account?.positions.find((p) => p.coin === market.coin) ?? null;
  const type = marginModeOf(market, pos?.leverage.type, req.margin, opts.leverageType);
  // Portfolio margin backs cross trades with more than USDC, so its liquidation can't be estimated from here. One
  // balance (unified) can: parseState gives the money that backs cross trades on every dex.
  const liqUnknown = type === "cross" && account?.mode === "portfolioMargin";
  const empty: OrderPreview = { size: "0", notionalUsd: 0, estPx: mark ?? 0, estLiquidationPx: null, liqUnknown, feeUsd: 0, problem: null };

  if (req.coin !== market.coin) return { ...empty, problem: "Pick a market" };
  if (!mark || !mid) return { ...empty, problem: "Waiting for a price" };
  if (lev > market.maxLeverage) return { ...empty, problem: `Up to ${market.maxLeverage}x on ${market.name}` };
  if (!(lev >= 1)) return { ...empty, problem: "Pick a leverage" };

  // Never nudge someone's price: formatPrice rounds down, which would make a sell more aggressive than they asked.
  let priceProblem: string | null = null;
  const typed = (input: string | undefined, what: string | null): string | null => {
    const p = priceOf(input, market.szDecimals);
    if (p && Number(p.onTick) !== Number(p.typed)) priceProblem ??= what ? `Try ${fmtPx(p.onTick)} for the ${what}` : `Try ${fmtPx(p.onTick)} instead`;
    return p?.typed ?? null;
  };

  // The price it's sized at (estPx) and the worst it can fill at (sentPx). Market orders fill near the mark and
  // send the worst price we'd accept; limits use exactly what was typed; a stop market fills near its trigger.
  let estPx = mark;
  let sentPx = mark;
  let worstPx: string | undefined;
  let triggerPx: string | undefined;
  let ladder: string[] | undefined;
  switch (req.type) {
    case "market":
      try { worstPx = marketLimitPx(mark, isBuy, market.szDecimals); } catch { return { ...empty, problem: "Waiting for a price" }; }
      sentPx = Number(worstPx);
      break;
    case "limit": {
      const px = typed(req.limitPx, null);
      if (!px) return { ...empty, problem: "Enter a limit price" };
      estPx = sentPx = Number(px);
      break;
    }
    case "stop-market":
    case "stop-limit": {
      const t = typed(req.triggerPx, "trigger");
      if (!t) return { ...empty, problem: "Enter a trigger price" };
      triggerPx = t;
      // HL's stops: a long one buys as the price rises through it, a short one sells as it falls.
      if (isBuy ? Number(t) <= mid : Number(t) >= mid) priceProblem ??= isBuy ? "A long stop goes above the price" : "A short stop goes below the price";
      if (req.type === "stop-limit") {
        const px = typed(req.limitPx, "limit");
        if (!px) return { ...empty, problem: "Enter a limit price" };
        estPx = sentPx = Number(px);
      } else {
        estPx = Number(t);
        try { worstPx = marketLimitPx(estPx, isBuy, market.szDecimals, TRIGGER_SLIPPAGE); } catch { return { ...empty, problem: "Enter a trigger price" }; }
        sentPx = Number(worstPx);
      }
      break;
    }
    case "twap":
      break; // slices at market, over time
    case "scale": {
      const from = typed(req.scaleFromPx, "first price"), to = typed(req.scaleToPx, "last price");
      if (!from || !to) return { ...empty, problem: "Enter the price range" };
      const n = Math.trunc(req.scaleCount ?? 0);
      if (!(n >= SCALE_ORDERS.min && n <= SCALE_ORDERS.max)) return { ...empty, problem: `Use ${SCALE_ORDERS.min} to ${SCALE_ORDERS.max} orders` };
      if (Number(from) === Number(to)) priceProblem ??= "Pick two different prices";
      // Evenly spaced from the first price to the last, each on the tick.
      ladder = Array.from({ length: n }, (_, i) => formatPrice(Number(from) + ((Number(to) - Number(from)) * i) / (n - 1), market.szDecimals));
      estPx = sentPx = ladder.reduce((t, px) => t + Number(px), 0) / n;
      break;
    }
  }

  // Scale: the same size at every rung, so the total is a whole number of rungs.
  const each = ladder ? roundSize((margin * lev) / estPx / ladder.length, market.szDecimals) : null;
  const size = each != null ? (Number(each) > 0 ? formatSize((Number(each) * ladder!.length).toFixed(market.szDecimals), market.szDecimals) : "0") : roundSize((margin * lev) / estPx, market.szDecimals);
  const coins = Number(size);
  const notionalUsd = ladder && each ? ladder.reduce((t, px) => t + Number(each) * Number(px), 0) : coins * estPx;
  const feeUsd = notionalUsd * takerRate(market, account);
  const estLiquidationPx = coins > 0 && !liqUnknown
    ? preTradeLiquidationPx({ market, account, side: req.side, size: coins, px: estPx, leverage: lev, type, meta: opts.meta })
    : null;

  // A take profit and stop loss sent with a market or limit order: on the right side of where it fills.
  let tp: OrderPreview["tp"];
  let sl: OrderPreview["sl"];
  if (req.type === "market" || req.type === "limit") {
    if (req.tpPx?.trim()) {
      const px = typed(req.tpPx, "take profit");
      if (!px) priceProblem ??= "Enter a take profit price";
      else {
        if ((Number(px) - estPx) * dir <= 0) priceProblem ??= isBuy ? "Take profit goes above the entry" : "Take profit goes below the entry";
        tp = { px, pnlUsd: (Number(px) - estPx) * coins * dir };
      }
    }
    if (req.slPx?.trim()) {
      const px = typed(req.slPx, "stop loss");
      if (!px) priceProblem ??= "Enter a stop loss price";
      else {
        if ((Number(px) - estPx) * dir >= 0) priceProblem ??= isBuy ? "Stop loss goes below the entry" : "Stop loss goes above the entry";
        else if (estLiquidationPx != null && (Number(px) - estLiquidationPx) * dir <= 0) priceProblem ??= "Stop loss is past the liquidation price";
        sl = { px, pnlUsd: (Number(px) - estPx) * coins * dir };
      }
    }
  }

  const out: OrderPreview = {
    size, notionalUsd, estPx, worstPx, estLiquidationPx, liqUnknown, feeUsd, triggerPx,
    ...(ladder && each ? { scale: { prices: ladder, each } } : {}), tp, sl, problem: null,
  };

  const problem = ((): string | null => {
    if (priceProblem) return priceProblem;
    if (!(margin > 0)) return "Enter an amount";
    if (req.type === "twap") {
      const mins = Math.trunc(req.twapMinutes ?? 0);
      if (!(mins >= TWAP_MINUTES.min && mins <= TWAP_MINUTES.max)) return "Run it for 5 minutes to 24 hours";
      if (notionalUsd < TWAP_MIN_USD) return `TWAP orders start at $${TWAP_MIN_USD}`;
    }
    if (req.reduceOnly) return coins > 0 ? null : "Enter an amount";
    if (ladder) {
      // HL measures the $10 on every order of the ladder.
      if (!each || ladder.some((px) => Number(each) * Number(px) < MIN_ORDER_USD)) return "Each order needs $10. Use fewer orders or more money";
    } else if (req.type !== "twap") {
      // HL measures the $10 on the order itself; a market sell is sent 8% under the mark, so it needs a little more.
      const needed = MIN_ORDER_USD * (estPx / Math.min(estPx, sentPx));
      if (coins * Math.min(estPx, sentPx) < MIN_ORDER_USD) return `Positions start at $${Math.ceil(needed - 1e-9)}`;
    }
    if (!account) return "Loading your trading account";
    const free = opts.free ?? account.withdrawable;
    // Margin plus the fee: HL takes the fee from the same money, so all of it has to be free.
    if (margin + feeUsd > free + 1e-9) return "More than you have free";
    return null;
  })();
  return { ...out, problem };
}

/** The coins a close takes: `fraction` of the position, or all of it (exactly) from 99.99%. "0" when it rounds away. */
export function closeSize(szi: string, fraction: number, szDecimals: number): string {
  const all = szi.replace("-", "");
  if (!(fraction > 0)) return "0";
  return fraction >= 0.9999 ? all : roundSize(Number(all) * fraction, szDecimals);
}

/**
 * Why a position's take profit or stop loss can't be set as typed, or null. A take profit sits on the winning side of
 * the price and a stop loss on the losing side (or it would fire at once); a stop loss past liquidation never fires.
 */
/**
 * A position's take profit and stop loss: the reduce-only triggers on the other side of it. HL names take profits
 * "Take Profit …" and stop losses "Stop …". With several, the one nearest the price is the one that fires first.
 */
export function tpslOf(orders: PerpOrder[], pos: PerpPosition): { tp: number | null; sl: number | null } {
  const closing = pos.side === "long" ? "short" : "long";
  const mine = orders.filter((o) => o.coin === pos.coin && o.isTrigger && o.reduceOnly && o.side === closing && o.triggerPx != null);
  const mark = pos.markPx ?? pos.entryPx;
  const nearest = (os: PerpOrder[]) => os.map((o) => o.triggerPx!).sort((x, y) => Math.abs(x - mark) - Math.abs(y - mark))[0] ?? null;
  return { tp: nearest(mine.filter((o) => /take profit/i.test(o.orderType))), sl: nearest(mine.filter((o) => !/take profit/i.test(o.orderType))) };
}

export function tpslProblem(market: PerpMarket, position: { side: Side; liquidationPx: number | null }, tp: string | null, sl: string | null): string | null {
  const mark = market.markPx ?? market.midPx;
  if (!mark) return "Waiting for a price";
  const dir = position.side === "long" ? 1 : -1;
  const check = (input: string | null, what: string): { px: number } | string | null => {
    if (input == null || !input.trim()) return null;
    const p = priceOf(input, market.szDecimals);
    if (!p) return `Enter a ${what} price`;
    if (Number(p.onTick) !== Number(p.typed)) return `Try ${fmtPx(p.onTick)} for the ${what}`;
    return { px: Number(p.typed) };
  };
  const t = check(tp, "take profit"), s = check(sl, "stop loss");
  if (typeof t === "string") return t;
  if (typeof s === "string") return s;
  const long = position.side === "long";
  if (t && (t.px - mark) * dir <= 0) return long ? "Take profit goes above the price" : "Take profit goes below the price";
  if (s && (s.px - mark) * dir >= 0) return long ? "Stop loss goes below the price" : "Stop loss goes above the price";
  if (s && position.liquidationPx != null && (s.px - position.liquidationPx) * dir <= 0) return "Stop loss is past the liquidation price";
  return null;
}

/**
 * Estimated liquidation price for the position this order would leave, with HL's solve (see data.solveLiquidationPx).
 * Cross: the whole cross account backs it, so it depends on the account, not the margin typed. If the account can't
 * cover the order's initial margin, HL's estimate assumes it's topped up to exactly that; so does this. Isolated: the
 * order's own margin backs it. Adds to (or flips) an existing position on the coin. An estimate: HL's own may differ.
 */
export function preTradeLiquidationPx(a: {
  market: PerpMarket;
  account: PreviewAccount | null;
  side: Side;
  size: number;
  px: number;
  leverage: number;
  type: "cross" | "isolated";
  meta?: HlMeta | null;
}): number | null {
  const { market, account, px, leverage } = a;
  const delta = (a.side === "long" ? 1 : -1) * a.size;
  const pos = account?.positions.find((p) => p.coin === market.coin) ?? null;
  const oldSzi = pos ? Number(pos.szi) : 0;
  const oldMark = pos?.markPx ?? px;
  const szi = oldSzi + delta;
  if (!szi || !(px > 0) || !(leverage >= 1)) return null;
  const tiers = maintTiers(a.meta, market.marginTableId, market.maxLeverage);
  const newMargin = (a.size * px) / leverage;

  if (a.type === "isolated") {
    // Isolated equity = rawUsd + szi x P, and rawUsd = margin - szi x mark.
    const oldRaw = pos && pos.leverage.type === "isolated" ? pos.marginUsed - oldSzi * oldMark : 0;
    return solveLiquidationPx(oldRaw + newMargin - delta * px, 0, szi, tiers);
  }

  const crossPositions = (account?.positions ?? []).filter((p) => p.leverage.type === "cross");
  const isolatedEquity = (account?.positions ?? []).filter((p) => p.leverage.type === "isolated").reduce((t, p) => t + p.marginUsed, 0);
  const crossValue = account?.crossAccountValue ?? (account ? account.accountValue - isolatedEquity : 0);
  const crossInUse = crossPositions.reduce((t, p) => t + p.marginUsed, 0);
  const value = Math.max(crossValue, crossInUse + newMargin); // "topped up to the initial margin requirement"
  const oldCross = pos && pos.leverage.type === "cross";
  // Everyone else's maintenance: HL's total minus this coin's, or (without it) half their margin, which never
  // understates it because leverage is at most the max and maintenance is half the initial margin at max leverage.
  const otherMM = account?.crossMaintenanceUsed !== undefined
    ? account.crossMaintenanceUsed - (oldCross ? maintenanceMargin(tiers, pos.positionValue) : 0)
    : crossPositions.filter((p) => p.coin !== market.coin).reduce((t, p) => t + p.marginUsed / 2, 0);
  const e0 = value - (oldCross ? oldSzi * oldMark : 0) - delta * px;
  return solveLiquidationPx(e0, Math.max(0, otherMM), szi, tiers);
}
