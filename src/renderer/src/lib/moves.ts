/** The public receipt contract used by the API, agents, browser and desktop. */
import type { OcChain } from "./oc";

export type Network = "ethereum" | "arbitrum" | "base" | "optimism" | "monad" | "arc";
export type MoveKind = "deposit" | "sldeposit" | "nideposit" | "topup" | "withdraw" | "send" | "solsend" | "nisend" | "pmdeposit" | "pmwithdraw" | "ptdeposit" | "ptwithdraw" | "dvdeposit" | "dvwithdraw" | "ocdeposit" | "ocwithdraw" | "ocswap" | "solswap";
export type MoveStatus = "running" | "waiting" | "failed" | "done" | "cancelled";

export interface MoveStop {
  label: string;
  state: "done" | "active" | "todo" | "stopped";
  links: { label: string; href: string }[];
}

/** A token on one side of a trade: its address, symbol, decimals and network, and `usd` for the account's dollars. */
export interface SwapSide { token: string; symbol: string; decimals: number; chain?: OcChain; usd?: boolean }

export interface MoveView {
  id: string;
  kind: MoveKind;
  status: MoveStatus;
  retryable: boolean;
  amount6: string;
  lands6: string | null;
  network: Network | null;
  to: string | null;
  /** A transfer to a Chance profile shows the handle at send time. */
  toUsername?: string;
  /** Only waiting for the person's own wallet to send: nothing has moved yet, so it isn't listed anywhere. */
  awaitingWallet: boolean;
  /** A network fee the move charges, where it has one. */
  networkFee6: string | null;
  /** A payment to Chance for the agents: a month of an agent desk's hosting, or what `pays` says it bought. */
  desk?: boolean;
  /** What that payment bought: Stars, or a month of the 24/7 machine. */
  pays?: "stars" | "machine";
  /** A trade: what went in (base units), and what it bought, or the least it buys until it lands. */
  swap: { sell: SwapSide & { amount: string }; buy: SwapSide & { amount: string | null; least: string } } | null;
  /** A deposit from another network: the coin and where to send it while it waits, and where it goes back if it can't go through. */
  near?: NearDepositView | null;
  /** A send through NEAR Intents: the coin it arrives as, where, and how much (in words); `back` when it came back instead. */
  dest?: { symbol: string; chainName: string; icon: string; chainIcon: string; amount: string; back: boolean } | null;
  createdAt: number;
  updatedAt: number;
  note: string | null;
  stops: MoveStop[];
  /** Out of Options, while Derive's batch pays it: when that batch closes, and about when it lands on Ethereum (unix ms). */
  batch: { closes: number; lands: number } | null;
}

/** A deposit through NEAR Intents, as the browser shows it. */
export interface NearDepositView {
  symbol: string;
  chainName: string;
  icon: string;
  chainIcon: string;
  /** What to send, and the least that still goes through, both in the coin's own units, in words. */
  amountIn: string;
  minIn: string;
  /** What was deposited, in words, once it's seen and differs from what was asked. */
  deposited: string | null;
  address: string;
  memo: string | null;
  /** Until when the address takes deposits (ms). */
  deadline: number;
  /** Where it goes back if it can't go through, in words ("Spot", "Perps", or the address). */
  refund: string;
  refundAddress: boolean;
}

export interface Quote {
  amount6: string;
  fees6: string;
  parts: { label: string; amount6: string }[];
  lands6: string;
  debit6: string;
  max6?: string;
  /** A network fee the move charges, where it has one (also one of `parts`). */
  networkFee6?: string;
  /** A send through NEAR Intents: what arrives, in what coin, where and about when. */
  out?: { amount: string; usd6: string; symbol: string; chainName: string; seconds: number };
}

export const NETWORK_NAMES: Record<Network, string> = { ethereum: "Ethereum", arbitrum: "Arbitrum", base: "Base", optimism: "Optimism", monad: "Monad", arc: "Arc" };
export const CHAIN_IDS: Record<Network, number> = { ethereum: 1, arbitrum: 42161, base: 8453, optimism: 10, monad: 143, arc: 5042 };
/** What a wallet pays its gas in on each network: Arc's is USDC itself. */
export const GAS_COIN: Record<Network, string> = { ethereum: "ETH", arbitrum: "ETH", base: "ETH", optimism: "ETH", monad: "MON", arc: "USDC" };
export const USDC: Record<Network, `0x${string}`> = {
  ethereum: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  arbitrum: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  base: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  optimism: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
  monad: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603",
  arc: "0x3600000000000000000000000000000000000000",
};

/** Money in motion. A deposit still waiting on the person's own wallet isn't: nothing has left anywhere yet. */
export const isActive = (m: MoveView) => (m.status === "running" || m.status === "waiting") && !m.awaitingWallet;

/** What History and Home list: everything that happened, never a cancelled start or an unsent wallet request. */
export const isListed = (m: MoveView) => m.status !== "cancelled" && !m.awaitingWallet;

/** What each kind is called, as a person would say it. */
export function moveTitle(m: Pick<MoveView, "kind" | "network" | "toUsername"> & { swap?: MoveView["swap"]; desk?: boolean; pays?: MoveView["pays"]; near?: MoveView["near"]; dest?: MoveView["dest"] }): string {
  switch (m.kind) {
    case "deposit": return `Deposit from ${m.network ? NETWORK_NAMES[m.network] : "your wallet"}`;
    case "sldeposit": return "Deposit from Solana";
    case "nideposit": return m.near ? `Deposit ${m.near.symbol} from ${m.near.chainName}` : "Deposit from another network";
    case "topup": return "Add to Hyperliquid";
    case "withdraw": return "Withdraw from Hyperliquid";
    case "send": return `Send to ${m.network ? NETWORK_NAMES[m.network] : "a wallet"}`;
    case "solsend":
      if (m.toUsername) return `Send to @${m.toUsername}`;
      return m.pays === "stars" ? "Buy Stars" : m.pays === "machine" ? "24/7 machine" : m.desk ? "Agent desk hosting" : "Send on Solana";
    case "nisend": return m.dest ? `Send ${m.dest.symbol} on ${m.dest.chainName}` : "Send through NEAR Intents";
    case "pmdeposit": return "Add to Polymarket";
    case "pmwithdraw": return "Withdraw from Polymarket";
    case "ptdeposit": return "Add to Papertrade";
    case "ptwithdraw": return "Withdraw from Papertrade";
    case "dvdeposit": return "Add to Options";
    case "dvwithdraw": return "Withdraw from Options";
    case "ocdeposit": return "Add to Spot";
    case "ocwithdraw": return "Withdraw from Spot";
    case "ocswap":
    case "solswap": return !m.swap ? "Trade" : m.swap.sell.usd ? `Buy ${m.swap.buy.symbol}` : `Sell ${m.swap.sell.symbol}`;
  }
}
