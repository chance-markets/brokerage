/**
 * The contract between the Hyperliquid library (src/lib/hl/*), the perps provider that runs it
 * (src/components/providers/PerpsProvider.tsx) and the trading screens (src/components/trade/*, the Trade page).
 * Hyperliquid sends every number as a string; the provider parses to numbers for display and keeps strings
 * wherever a value goes back to Hyperliquid (prices and sizes are formatted with its rounding rules, never floats).
 */

export type Address = `0x${string}`;
export type Side = "long" | "short";
/** Market and Limit, and Hyperliquid's Pro kinds: stops, TWAP (sliced over time) and scale (a ladder of limits). */
export type OrderType = "market" | "limit" | "stop-market" | "stop-limit" | "twap" | "scale";
/** Limit orders: Gtc rests until filled, Ioc fills now or not at all, Alo only ever rests (post only). */
export type TimeInForce = "Gtc" | "Ioc" | "Alo";
/** Chart intervals shown in the UI, as Hyperliquid names them. */
export type ChartInterval = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";
/** How a trade is margined: by the whole balance, or by only the money put into it. */
export type MarginMode = "cross" | "isolated";
/**
 * Which Hyperliquid perp dex a market trades on: "" is the main one (Crypto), "xyz" is XYZ's builder-deployed dex
 * (Tradfi: stocks, indices, commodities, currencies). One balance trades both.
 */
export type PerpDex = "" | "xyz";
export const TRADFI_DEX = "xyz";

/** One perp market, Crypto or Tradfi, with its live stats. */
export interface PerpMarket {
  /** Coin name as Hyperliquid spells it ("BTC", "kPEPE", "xyz:MU"). Exact case matters: a wrong name kills the socket. */
  coin: string;
  /** What it's called on screen: the ticker, or XYZ's own name for a Tradfi market ("S&P500", "WTIOIL"). */
  name: string;
  dex: PerpDex;
  /**
   * Asset id for orders. Crypto: the index in meta.universe, delisted entries included. Tradfi: 100000 + the dex's
   * index x 10000 + its index in the dex's universe.
   */
  asset: number;
  /** Its index in its own dex's universe: where assetCtxs put its stats. */
  index: number;
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated: boolean;
  marginTableId: number;
  /** Its fee as a multiple of the account's own rate (1 for Crypto; Tradfi depends on XYZ's fee share and growth mode). */
  feeScale: number;
  /** Words people search for it by, from Hyperliquid ("micron", "nasdaq"). Empty for Crypto. */
  keywords: string[];
  /** Live stats (from assetCtxs / allMids); null until the first tick. */
  markPx: number | null;
  midPx: number | null;
  prevDayPx: number | null;
  change24hPct: number | null;
  dayNtlVlm: number | null;
  openInterestUsd: number | null;
  /** Hourly funding rate as a fraction ("0.0000125" -> 0.0000125). Positive: longs pay shorts. */
  fundingHourly: number | null;
  /** Decimals to show prices with (Hyperliquid's tick rule: <= 5 significant figures, <= 6 - szDecimals decimals). */
  pxDecimals: number;
}

export interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number } // time in seconds

/** A market's order book, best price first on each side: [price, size in coins]. */
export interface PerpBook { coin: string; bids: [number, number][]; asks: [number, number][] }
/** How Hyperliquid groups a book's prices: to `nSigFigs` significant figures, and at 5 of them in steps of 2 or 5. */
export interface BookGroup { nSigFigs: 2 | 3 | 4 | 5; mantissa?: 2 | 5 }

export interface PerpPosition {
  coin: string;
  side: Side;
  /** Signed size in coins, as Hyperliquid sent it ("-0.5"). */
  szi: string;
  size: number;
  entryPx: number;
  markPx: number | null;
  positionValue: number;
  unrealizedPnl: number;
  returnOnEquity: number;
  liquidationPx: number | null;
  leverage: { type: "cross" | "isolated"; value: number };
  marginUsed: number;
}

export interface PerpOrder {
  coin: string;
  oid: number;
  cloid?: string;
  side: Side;
  /** "Limit", "Stop Market", "Take Profit Market", ... as Hyperliquid names it. */
  orderType: string;
  limitPx: number;
  size: number;
  origSize: number;
  reduceOnly: boolean;
  isTrigger: boolean;
  triggerPx: number | null;
  /** Hyperliquid's own words for when a trigger fires ("Price above 3000"), or null. */
  triggerCondition: string | null;
  /** A take profit or stop loss tied to the position (it follows the position's size). */
  isPositionTpsl: boolean;
  timestamp: number;
}

/** A TWAP still running: Hyperliquid slices it into the market every 30 seconds. */
export interface PerpTwap {
  id: number;
  coin: string;
  side: Side;
  size: number;
  executedSize: number;
  executedUsd: number;
  minutes: number;
  reduceOnly: boolean;
  startedAt: number;
}

export interface PerpFill {
  coin: string;
  side: Side;
  /** "Open Long", "Close Short", ... */
  dir: string;
  px: number;
  size: number;
  fee: number;
  closedPnl: number;
  /** The position's signed size just before this fill: what a flip ("Long > Short") closed. */
  startPosition: number;
  time: number;
  hash: string;
  oid: number;
  tid: number;
}

export interface PerpAccount {
  /** Perps account value, margin in use and what can be withdrawn or used for new orders (USD). */
  accountValue: number;
  marginUsed: number;
  withdrawable: number;
  unrealizedPnl: number;
  positions: PerpPosition[];
  orders: PerpOrder[];
  twaps: PerpTwap[];
  fills: PerpFill[];
  /** Hyperliquid account mode ("default", "disabled", "unifiedAccount", "portfolioMargin", "dexAbstraction"). */
  mode: string;
  /** The account's own taker / maker rates as fractions (0.00045 = 4.5 bps), before a market's feeScale. */
  takerFee: number;
  makerFee: number;
  /** What each trade adds on top, as a fraction of its size, once orders carry it (0 until then). */
  builderFee: number;
}

/**
 * Whether this device can trade:
 *   off            no trading account yet (TradingApi status isn't "ready")
 *   needs-funds    the account holds nothing; Hyperliquid refuses agent approval before a deposit
 *   needs-approval funded, but this device has no approved trading key
 *   approving      waiting for the Privy wallet's one signature
 *   ready          orders can be placed
 */
export type TradingState = "off" | "needs-funds" | "needs-approval" | "approving" | "ready";

export interface OrderRequest {
  coin: string;
  side: Side;
  type: OrderType;
  /** Margin the user puts in, in USD. Position = margin x leverage. */
  marginUsd: number;
  leverage: number;
  /** Cross or isolated, as picked. An open trade keeps its own (Hyperliquid won't switch one that's open). */
  margin?: MarginMode;
  /** Limit and stop limit: the UI string the user typed (formatted to the tick before sending). */
  limitPx?: string;
  /** Stop market and stop limit: the price that sets it off. */
  triggerPx?: string;
  /** Limit only. Default Gtc. */
  tif?: TimeInForce;
  reduceOnly?: boolean;
  /** Market and limit: a take profit and a stop loss sent with the order, each for its whole size. */
  tpPx?: string;
  slPx?: string;
  /** TWAP: how long it runs (5 minutes to 24 hours) and whether Hyperliquid varies the slices' timing. */
  twapMinutes?: number;
  twapRandomize?: boolean;
  /** Scale: the first and last price of the ladder, and how many limit orders sit on it. */
  scaleFromPx?: string;
  scaleToPx?: string;
  scaleCount?: number;
}

/**
 * What a cancel found: "canceled" (it was still open), "filled" (it filled or triggered before the cancel landed),
 * "unknown" (it had already gone and Hyperliquid couldn't say how).
 */
export type CancelOutcome = "canceled" | "filled" | "unknown";

/**
 * What happened to an order, in words the ticket can show. "waiting": a stop is in, waiting for its price. "twap":
 * running. "scaled": how many of a ladder's orders went in. `note` says what went wrong beside it (a take profit
 * that didn't go in with the order it was for).
 */
export type OrderOutcome =
  | { kind: "filled"; size: number; avgPx: number; oid: number; note?: string }
  | { kind: "resting"; oid: number; note?: string }
  | { kind: "waiting"; note?: string }
  | { kind: "twap"; twapId: number }
  | { kind: "scaled"; placed: number; of: number; note?: string }
  | { kind: "error"; message: string };

/** What saving a position's take profit and stop loss did. */
export type TpslOutcome = { ok: true; note?: string } | { ok: false; message: string };

export interface OrderPreview {
  /** Base size that will be sent (already rounded to szDecimals), and its notional. */
  size: string;
  notionalUsd: number;
  /** Estimated fill price (market: mark/mid; limit: the limit price) and the worst price sent for a market order. */
  estPx: number;
  worstPx?: string;
  estLiquidationPx: number | null;
  /** No estimate can be made: cross margin on an account whose collateral sits in spot (unified, portfolio margin). */
  liqUnknown?: boolean;
  feeUsd: number;
  /** Stops: the trigger price as sent. */
  triggerPx?: string;
  /** Scale: every order's price, and the size of each. */
  scale?: { prices: string[]; each: string };
  /** A take profit or stop loss sent with the order: its price and the profit (or loss) there, before fees. */
  tp?: { px: string; pnlUsd: number };
  sl?: { px: string; pnlUsd: number };
  /** Why it can't be placed, in plain words ("Positions start at $10", "More than you have free"), or null. */
  problem: string | null;
}

export interface PerpsApi {
  markets: PerpMarket[];
  marketsReady: boolean;
  /** Set when market data can't load; the screens show it calmly. */
  marketsError: string | null;
  selected: PerpMarket | null;
  select(coin: string): void;
  /** A coin's name on screen ("BTC", "S&P500"), for markets that may have been delisted since. */
  nameOf(coin: string): string;
  /**
   * Whether the account trades Crypto and Tradfi from one balance (Hyperliquid's unified account). Null until known;
   * an account that isn't yet is moved over once, by the server, and Tradfi waits for it.
   */
  oneBalance: boolean | null;
  /** Live socket status, for a quiet "Reconnecting" hint. */
  live: "connecting" | "open" | "closed";
  /** Subscribe to candles for the chart: returns an unsubscribe. The provider validates the coin first. */
  subscribeCandles(coin: string, interval: ChartInterval, onCandle: (c: Candle) => void, onReopen?: () => void): () => void;
  loadCandles(coin: string, interval: ChartInterval, bars?: number, signal?: AbortSignal, before?: number): Promise<Candle[]>;
  /**
   * Follow a market's order book: the whole book on every change, its prices grouped into coarser steps by
   * Hyperliquid itself when `group` says so (see BookStep). Returns an unsubscribe.
   */
  subscribeBook(coin: string, onBook: (b: PerpBook) => void, group?: BookGroup | null): () => void;

  account: PerpAccount | null;
  accountLoading: boolean;
  accountError: string | null;

  trading: TradingState;
  tradingError: string | null;
  /** One Privy signature approving this device's trading key (it can trade, never withdraw). */
  enableTrading(): Promise<void>;

  preview(req: OrderRequest): OrderPreview;
  placeOrder(req: OrderRequest): Promise<OrderOutcome>;
  /**
   * Close some or all of a position: `fraction` of what's open when it goes (default all), at market, or resting at
   * `limitPx`. Reduce-only, so it can never open anything.
   */
  closePosition(coin: string, how?: { fraction?: number; limitPx?: string }): Promise<OrderOutcome>;
  /** Set, move or clear a position's take profit and stop loss (null clears). They follow the position's size. */
  setPositionTpsl(coin: string, tp: string | null, sl: string | null): Promise<TpslOutcome>;
  cancelOrder(coin: string, oid: number): Promise<CancelOutcome>;
  stopTwap(coin: string, twapId: number): Promise<void>;
  /** The leverage Hyperliquid has set for a coin now, read fresh (for a closed trade's card); falls back to leverageFor. */
  coinLeverage(coin: string): Promise<number>;
  /** Current leverage for a coin (from the position, or Hyperliquid's default for this account). */
  leverageFor(coin: string): { type: MarginMode; value: number };
  /** Margin free for a new order on this coin and side (the number the order check uses), or null until known. */
  freeFor(coin: string, side: Side): number | null;
  refreshAccount(): void;
}
