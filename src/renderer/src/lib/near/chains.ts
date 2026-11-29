/**
 * The networks NEAR Intents reaches, as Brokerage shows them: a name, the kind of address to ask for (a refund's, for
 * a deposit; the recipient's, for a send), and where a deposit's refund lands when it can come back into the account
 * itself. Shared by the server (which lists what can be deposited, and where a send can go) and the two forms.
 */
import type { OcChain } from "@/lib/oc";

/** `to`: what to ask for when sending there, where it differs from `address`. */
export interface NearChain { name: string; address: string; to?: string; evm?: boolean }

export const NEAR_CHAINS: Record<string, NearChain> = {
  eth: { name: "Ethereum", address: "Ethereum address", evm: true },
  base: { name: "Base", address: "Base address", evm: true },
  arb: { name: "Arbitrum", address: "Arbitrum address", evm: true },
  op: { name: "Optimism", address: "Optimism address", evm: true },
  pol: { name: "Polygon", address: "Polygon address", evm: true },
  bsc: { name: "BNB Chain", address: "BNB Chain address", evm: true },
  avax: { name: "Avalanche", address: "Avalanche C-Chain address", evm: true },
  gnosis: { name: "Gnosis", address: "Gnosis address", evm: true },
  bera: { name: "Berachain", address: "Berachain address", evm: true },
  monad: { name: "Monad", address: "Monad address", evm: true },
  xlayer: { name: "X Layer", address: "X Layer address", evm: true },
  scroll: { name: "Scroll", address: "Scroll address", evm: true },
  abs: { name: "Abstract", address: "Abstract address", evm: true },
  hood: { name: "Robinhood Chain", address: "Robinhood Chain address", evm: true },
  plasma: { name: "Plasma", address: "Plasma address", evm: true },
  adi: { name: "ADI Chain", address: "ADI Chain address", evm: true },
  hypercore: { name: "Hyperliquid", address: "Hyperliquid address", evm: true },
  sol: { name: "Solana", address: "Solana address" },
  btc: { name: "Bitcoin", address: "Bitcoin address" },
  zec: { name: "Zcash", address: "Zcash transparent address (t1…)" },
  doge: { name: "Dogecoin", address: "Dogecoin address" },
  ltc: { name: "Litecoin", address: "Litecoin address" },
  bch: { name: "Bitcoin Cash", address: "Bitcoin Cash address" },
  dash: { name: "Dash", address: "Dash address" },
  tron: { name: "Tron", address: "Tron address (T…)" },
  ton: { name: "TON", address: "TON address" },
  sui: { name: "Sui", address: "Sui address" },
  aptos: { name: "Aptos", address: "Aptos address" },
  movement: { name: "Movement", address: "Movement address" },
  near: { name: "NEAR", address: "NEAR account (name.near or 64 hex)" },
  stellar: { name: "Stellar", address: "Stellar address (G…)" },
  xrp: { name: "XRP Ledger", address: "XRP address", to: "XRP address (an X-address for exchanges)" },
  cardano: { name: "Cardano", address: "Cardano address (addr1…)" },
  aleo: { name: "Aleo", address: "Aleo address (aleo1…)" },
};

/**
 * Where a deposit that can't go through comes back. Into the account itself where Brokerage shows what lands there:
 * Spot for coins on Solana (the account's own wallet) and on Spot's EVM networks (its EVM wallet, one address on every
 * network), Perps for Hyperliquid (the trading account). From anywhere else, to an address the person gives.
 */
export type NearRefund = "solana" | "evm" | "perps" | "address";

/** 1Click's EVM networks that Spot shows, by Spot's own name for them. */
export const NEAR_OC: Partial<Record<string, OcChain>> = {
  eth: "ethereum", base: "base", arb: "arbitrum", op: "optimism", pol: "polygon", bsc: "bsc", monad: "monad", hood: "robinhood",
};

export function refundOf(chain: string): NearRefund {
  if (chain === "sol") return "solana";
  if (chain === "hypercore") return "perps";
  return NEAR_OC[chain] ? "evm" : "address";
}

/** Where a refund into the account shows up. */
export const REFUND_PLACE: Record<Exclude<NearRefund, "address">, string> = { solana: "Spot", evm: "Spot", perps: "Perps" };

/** What most people deposit, first in the list. */
export const POPULAR: [chain: string, symbol: string][] = [
  ["eth", "ETH"], ["btc", "BTC"], ["base", "ETH"], ["arb", "ETH"], ["sol", "SOL"], ["tron", "USDT"], ["eth", "USDT"],
  ["eth", "USDC"], ["base", "USDC"], ["arb", "USDC"], ["bsc", "USDT"], ["zec", "ZEC"],
];

/** One coin a deposit can start from, as the form lists it. */
export interface NearOrigin {
  assetId: string;
  symbol: string;
  chain: string;
  chainName: string;
  decimals: number;
  price: number | null;
  icon: string;
  chainIcon: string;
  popular: boolean;
  /** Where it comes back if it can't go through. */
  refund: NearRefund;
  /** What to ask for when the refund needs an address. */
  addressHint: string;
}

/** One place a send can arrive, as the send form lists it: a coin on its network. */
export interface NearDestination {
  assetId: string;
  symbol: string;
  chain: string;
  chainName: string;
  decimals: number;
  price: number | null;
  icon: string;
  chainIcon: string;
  popular: boolean;
  /** What to ask for in the address field. */
  addressHint: string;
}

/** What a send through NEAR Intents comes to, besides the usual quote: what arrives, in what, where, and about when. */
export interface NearSendOut {
  /** In the coin's own words ("0.0123"), and in dollars (6 dp). */
  amount: string;
  usd6: string;
  symbol: string;
  chainName: string;
  /** About how long from the send landing to delivery (seconds). */
  seconds: number;
}

/** What a deposit comes to, before anything is sent: in dollars (6 dp), the least the quote allows, and how long. */
export interface NearDepositQuote {
  /** What to send, in the coin's units and in words ("0.01"), and the least that still goes through. */
  amountIn: string;
  amountInFormatted: string;
  minInFormatted: string;
  inUsd: number;
  /** USDC that lands (6 dp), and the least it can be. */
  lands6: string;
  least6: string;
  /** About how long from the deposit landing to the balance (seconds). */
  seconds: number;
}

/** An amount NEAR Intents reports ("0.040989100661718871"), shortened for reading: four decimals, or four significant digits under 1. */
export function formatOut(s: string | null | undefined): string {
  const n = Number(s);
  if (!s || !Number.isFinite(n) || n <= 0) return s ?? "";
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (n >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return String(Number(n.toPrecision(4)));
}
