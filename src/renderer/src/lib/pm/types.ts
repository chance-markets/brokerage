/**
 * Polymarket as the Predictions screens hold it. An event is what people talk about ("Fed decision in October"); its
 * markets are the yes-or-no questions inside it ("50+ bps cut?"), each with two outcomes that trade between 0 and $1.
 * A single-market event is just one question.
 */

export type Address = `0x${string}`;

export interface PmMarket {
  id: string;
  conditionId: string;
  slug: string;
  question: string;
  /** How the market reads inside its event ("50+ bps cut"), or the question. */
  label: string;
  /** Two outcomes, index 0 first ("Yes", "No"; "Up", "Down"; two teams). */
  outcomes: [string, string];
  /** The outcome tokens, by the market's ledger (v2 markets trade position ids). */
  tokenIds: [string, string];
  /** Last prices Polymarket shows (0..1). */
  prices: [number | null, number | null];
  bestBid: number | null;
  bestAsk: number | null;
  volume: number | null;
  volume24: number | null;
  change24h: number | null;
  image: string | null;
  negRisk: boolean;
  version: "v1" | "v2";
  tick: number;
  minShares: number;
  accepting: boolean;
  closed: boolean;
  endDate: string | null;
  /** The window a crypto up-or-down market covers. */
  windowStart: string | null;
  description: string | null;
  resolutionSource: string | null;
}

export interface PmEvent {
  id: string;
  slug: string;
  title: string;
  image: string | null;
  volume: number | null;
  volume24: number | null;
  liquidity: number | null;
  endDate: string | null;
  negRisk: boolean;
  closed: boolean;
  description: string | null;
  resolutionSource: string | null;
  /** Recurring series ("btc-up-or-down-5m"), for the crypto windows. */
  seriesSlug: string | null;
  markets: PmMarket[];
}

/** What the server's feed sends for the home page. */
export interface FeedEvent {
  slug: string;
  title: string;
  label: string | null;
  image: string | null;
  kind: "sports" | "multi" | "updown" | "single";
  volume: number | null;
  endDate: string | null;
  live: boolean;
  score: string | null;
  outcomes: { label: string; price: number | null }[];
}

/** An event Polymarket's search finds: enough to list it and open it (its page loads every market). */
export interface FoundEvent {
  id: string;
  slug: string;
  title: string;
  image: string | null;
  volume: number | null;
  endDate: string | null;
  /** The outcome its row shows, with its chance: the market the search named, else what leads the event. */
  outcome: { label: string; price: number | null } | null;
}

export interface CryptoWindowInfo {
  priceToBeat: number | null;
  closePrice: number | null;
  completed: boolean;
  past: { start: string; end: string; open: number | null; close: number | null; outcome: "up" | "down" | null }[];
}

/** A holding, from Polymarket's data service. */
export interface PmPosition {
  tokenId: string;
  conditionId: string;
  title: string;
  slug: string;
  eventSlug: string;
  image: string | null;
  outcome: string;
  outcomeIndex: number;
  size: number;
  avgPrice: number;
  price: number;
  value: number;
  cost: number;
  pnl: number;
  pnlPct: number;
  redeemable: boolean;
  negRisk: boolean;
  endDate: string | null;
}

export interface PmOrder {
  id: string;
  market: string;
  tokenId: string;
  side: "BUY" | "SELL";
  price: string;
  originalSize: string;
  matched: string;
  outcome: string;
  createdAt: number;
  type: string;
}

export interface PmActivity {
  executionId?: string;
  type: string;
  /** The outcome token traded or redeemed, and its market. */
  tokenId: string;
  conditionId: string;
  side: string;
  size: number;
  usd: number;
  price: number;
  outcome: string;
  title: string;
  eventSlug: string;
  image: string | null;
  time: number;
  tx: string | null;
}

/** A bet that's over (sold, or collected or cleared), from Polymarket's data service. */
export interface PmClosed {
  tokenId: string;
  conditionId: string;
  title: string;
  slug: string;
  outcome: string;
  avgPrice: number;
  /** Shares bought over the bet's life. */
  bought: number;
  /** Profit taken, all told. */
  realized: number;
  /** Where the market stands now (1 or 0 once it has settled). */
  price: number;
  time: number;
}

/** The account as the server reports it. */
export interface PmAccount {
  phase: "new" | "opening" | "ready" | "stopped";
  error: string | null;
  wallet: Address | null;
  /** The key that owns it (a wallet of its own), which Settings can export. */
  signer: Address | null;
  pusd6: string | null;
  free6: string | null;
}

export interface OrderAsk {
  conditionId: string;
  tokenId: string;
  side: "BUY" | "SELL";
  kind: "market" | "limit";
  amount: string;
  price?: string;
}

export interface OrderDone {
  kind: "filled" | "resting" | "pending";
  orderId: string;
  shares: number;
  dollars: number;
  note?: string;
}
