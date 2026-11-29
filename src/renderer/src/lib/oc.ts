/**
 * Spot: any token, on Solana or on an EVM network, bought with the balance (USDC in the account's wallet on Solana) and
 * sold back into it. Every trade starts or ends there. A token on Solana trades through Jupiter, straight from that
 * wallet; a token anywhere else through LI.FI: a buy leaves the wallet on Solana and lands in the account's EVM wallet
 * on the token's network, a sale leaves that wallet and lands in the balance. The person sees one Spot, never two
 * wallets.
 */
import { formatUsd, unitsToDecimal } from "./format";

export type OcChain = "ethereum" | "base" | "arbitrum" | "optimism" | "polygon" | "bsc" | "monad" | "arc" | "robinhood" | "solana";

/** Where Spot is. */
export const SPOT = { name: "Spot", href: "/spot" } as const;

export interface OcChainInfo {
  id: OcChain;
  name: string;
  /** LI.FI's id for it. */
  lifi: number;
  evm: boolean;
  /** Its own coin, as LI.FI names it, and the wrapped coin its markets trade (for prices and charts). */
  native: { address: string; symbol: string; name: string; decimals: number; wrapped: string };
  /** GeckoTerminal's name for it. */
  gt: string;
  explorer: string;
}

const EVM_NATIVE = "0x0000000000000000000000000000000000000000";
export const SOL_NATIVE = "11111111111111111111111111111111";

export const OC_CHAINS: Record<OcChain, OcChainInfo> = {
  base: { id: "base", name: "Base", lifi: 8453, evm: true, native: { address: EVM_NATIVE, symbol: "ETH", name: "Ethereum", decimals: 18, wrapped: "0x4200000000000000000000000000000000000006" }, gt: "base", explorer: "https://basescan.org" },
  ethereum: { id: "ethereum", name: "Ethereum", lifi: 1, evm: true, native: { address: EVM_NATIVE, symbol: "ETH", name: "Ethereum", decimals: 18, wrapped: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" }, gt: "eth", explorer: "https://etherscan.io" },
  solana: { id: "solana", name: "Solana", lifi: 1151111081099710, evm: false, native: { address: SOL_NATIVE, symbol: "SOL", name: "Solana", decimals: 9, wrapped: "So11111111111111111111111111111111111111112" }, gt: "solana", explorer: "https://solscan.io" },
  arbitrum: { id: "arbitrum", name: "Arbitrum", lifi: 42161, evm: true, native: { address: EVM_NATIVE, symbol: "ETH", name: "Ethereum", decimals: 18, wrapped: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1" }, gt: "arbitrum", explorer: "https://arbiscan.io" },
  bsc: { id: "bsc", name: "BNB Chain", lifi: 56, evm: true, native: { address: EVM_NATIVE, symbol: "BNB", name: "BNB", decimals: 18, wrapped: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c" }, gt: "bsc", explorer: "https://bscscan.com" },
  optimism: { id: "optimism", name: "Optimism", lifi: 10, evm: true, native: { address: EVM_NATIVE, symbol: "ETH", name: "Ethereum", decimals: 18, wrapped: "0x4200000000000000000000000000000000000006" }, gt: "optimism", explorer: "https://optimistic.etherscan.io" },
  polygon: { id: "polygon", name: "Polygon", lifi: 137, evm: true, native: { address: EVM_NATIVE, symbol: "POL", name: "Polygon", decimals: 18, wrapped: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270" }, gt: "polygon_pos", explorer: "https://polygonscan.com" },
  monad: { id: "monad", name: "Monad", lifi: 143, evm: true, native: { address: EVM_NATIVE, symbol: "MON", name: "Monad", decimals: 18, wrapped: "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A" }, gt: "monad", explorer: "https://monadscan.com" },
  // Arc's own coin is USDC, which LI.FI names by its ERC-20 face (6 decimals): dollars, so never offered to buy.
  arc: { id: "arc", name: "Arc", lifi: 5042, evm: true, native: { address: "0x3600000000000000000000000000000000000000", symbol: "USDC", name: "USD Coin", decimals: 6, wrapped: "0x3600000000000000000000000000000000000000" }, gt: "arc", explorer: "https://explorer.arc.io" },
  robinhood: { id: "robinhood", name: "Robinhood Chain", lifi: 4663, evm: true, native: { address: EVM_NATIVE, symbol: "ETH", name: "Ethereum", decimals: 18, wrapped: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" }, gt: "robinhood", explorer: "https://robinhoodchain.blockscout.com" },
};

export const OC_CHAIN_IDS = Object.keys(OC_CHAINS) as OcChain[];
export const isOcChain = (v: unknown): v is OcChain => typeof v === "string" && v in OC_CHAINS;

/**
 * USDC on Base: dollars, never offered to buy. Before Spot was one place, EVM Spot kept its dollars in it; what an
 * account still holds of it shows among its tokens and sells back into the balance like any of them.
 */
export const OC_USDC = { chain: "base" as const, address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 };
/** Spot's dollars, the balance: USDC on Solana. Every buy pays with it and every sale lands in it. */
export const SOL_USDC = { chain: "solana" as const, address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 };

/** A token the account can hold: where it lives, and what it calls itself. */
export interface OcToken {
  chain: OcChain;
  /** Its address there; a network's own coin as LI.FI names it (0x0… on EVM, 111…1 on Solana). */
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  logo: string | null;
}

/** How a token is trading: from its busiest market. */
export interface OcMarket {
  price: number | null;
  /** Percent over the last day. */
  change: number | null;
  volume: number | null;
  liquidity: number | null;
  marketCap: number | null;
  /** The market its chart is read from. */
  pool: string | null;
}

export interface OcListing { token: OcToken; market: OcMarket | null }

/** A token found by search, before its details are read: decimals come with them. */
export interface OcHit { chain: OcChain; address: string; symbol: string; name: string; logo: string | null; market: OcMarket }

export const isEvmAddress = (v: string) => /^0x[0-9a-fA-F]{40}$/.test(v);
/** A Solana address by its shape (base58, 32 to 44 characters); the server checks it decodes to 32 bytes. */
export const isSolanaAddress = (v: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v);

/** One token's key, the same however its address is written. */
export const tokenKey = (t: { chain: OcChain; address: string }) => `${t.chain}:${OC_CHAINS[t.chain].evm ? t.address.toLowerCase() : t.address}`;
export const sameToken = (a: { chain: OcChain; address: string }, b: { chain: OcChain; address: string }) => tokenKey(a) === tokenKey(b);
export const isNative = (t: { chain: OcChain; address: string }) => sameToken(t, { chain: t.chain, address: OC_CHAINS[t.chain].native.address });

/** The address a token's markets trade under: its own, or the wrapped coin for a network's own. */
export const marketAddress = (t: { chain: OcChain; address: string }) => (isNative(t) ? OC_CHAINS[t.chain].native.wrapped : t.address);

/**
 * Monad keeps 10 MON in any wallet whose network fees someone else pays (every Brokerage wallet acting there), so a
 * sale of MON leaves that much behind.
 */
export const MONAD_KEEP = 10n * 10n ** 18n;
/** Whether some of what's held of this token has to stay in the wallet. */
export const keepsSome = (t: { chain: OcChain; address: string }) => t.chain === "monad" && isNative(t);
/** How much of `held` (base units) can be sold. */
export const sellable = (t: { chain: OcChain; address: string }, held: bigint): bigint =>
  keepsSome(t) ? (held > MONAD_KEEP ? held - MONAD_KEEP : 0n) : held;

/**
 * What Spot's token list opens on, in this order: the biggest first, wherever they live. Each EVM address was read back
 * from LI.FI, and each Solana one from Jupiter (symbol, name, decimals, a market cap that matches the real token),
 * before it went in. Ether is Base's own: what a buy of ETH lands as.
 */
export const OC_POPULAR: readonly Omit<OcToken, "logo">[] = [
  { chain: "base", address: EVM_NATIVE, symbol: "ETH", name: "Ethereum", decimals: 18 },
  { chain: "base", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", symbol: "cbBTC", name: "Bitcoin", decimals: 8 },
  { chain: "solana", address: SOL_NATIVE, symbol: "SOL", name: "Solana", decimals: 9 },
  { chain: "bsc", address: EVM_NATIVE, symbol: "BNB", name: "BNB", decimals: 18 },
  { chain: "ethereum", address: "0x514910771AF9Ca656af840dff83E8264EcF986CA", symbol: "LINK", name: "Chainlink", decimals: 18 },
  { chain: "ethereum", address: "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984", symbol: "UNI", name: "Uniswap", decimals: 18 },
  { chain: "ethereum", address: "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9", symbol: "AAVE", name: "Aave", decimals: 18 },
  { chain: "solana", address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", name: "Jupiter", decimals: 6 },
  { chain: "solana", address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", name: "Bonk", decimals: 5 },
  { chain: "ethereum", address: "0x6982508145454Ce325dDbE47a25d4ec3d2311933", symbol: "PEPE", name: "Pepe", decimals: 18 },
  { chain: "solana", address: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF", name: "dogwifhat", decimals: 6 },
  { chain: "solana", address: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv", symbol: "PENGU", name: "Pudgy Penguins", decimals: 6 },
  { chain: "solana", address: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN", symbol: "TRUMP", name: "Official Trump", decimals: 6 },
  { chain: "base", address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", symbol: "AERO", name: "Aerodrome", decimals: 18 },
  { chain: "base", address: "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", symbol: "VIRTUAL", name: "Virtuals Protocol", decimals: 18 },
  { chain: "arbitrum", address: "0x912CE59144191C1204E64559FE8253a0e49E6548", symbol: "ARB", name: "Arbitrum", decimals: 18 },
  { chain: "optimism", address: "0x4200000000000000000000000000000000000042", symbol: "OP", name: "Optimism", decimals: 18 },
  { chain: "solana", address: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", symbol: "JTO", name: "Jito", decimals: 9 },
  { chain: "solana", address: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", symbol: "PYTH", name: "Pyth Network", decimals: 6 },
  { chain: "solana", address: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", symbol: "RAY", name: "Raydium", decimals: 6 },
  { chain: "bsc", address: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", symbol: "CAKE", name: "PancakeSwap", decimals: 18 },
  { chain: "solana", address: "85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ", symbol: "W", name: "Wormhole", decimals: 6 },
  { chain: "solana", address: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", symbol: "FARTCOIN", name: "Fartcoin", decimals: 6 },
  { chain: "solana", address: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", symbol: "POPCAT", name: "Popcat", decimals: 9 },
];

/**
 * More of what each EVM network trades, for its own list in the picker after the ones above: each read back from LI.FI
 * (verified) and GeckoTerminal (over $400k in its pools on that network) before it went in. Ether on any network is
 * Base's, so it's only on Base's list.
 */
export const OC_LISTED: readonly Omit<OcToken, "logo">[] = [
  { chain: "base", address: "0x532f27101965dd16442E59d40670FaF5eBB142E4", symbol: "BRETT", name: "Brett", decimals: 18 },
  { chain: "base", address: "0x1111111111166b7FE7bd91427724B487980aFc69", symbol: "ZORA", name: "Zora", decimals: 18 },
  { chain: "base", address: "0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842", symbol: "MORPHO", name: "Morpho", decimals: 18 },
  { chain: "base", address: "0xAC1Bd2486aAf3B5C0fc3Fd868558b082a531B2B4", symbol: "TOSHI", name: "Toshi", decimals: 18 },
  { chain: "ethereum", address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", symbol: "WBTC", name: "Wrapped Bitcoin", decimals: 8 },
  { chain: "ethereum", address: "0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE", symbol: "SHIB", name: "Shiba Inu", decimals: 18 },
  { chain: "ethereum", address: "0x57e114B691Db790C35207b2e685D4A43181e6061", symbol: "ENA", name: "Ethena", decimals: 18 },
  { chain: "ethereum", address: "0xfAbA6f8e4a5E8Ab82F62fe7C39859FA577269BE3", symbol: "ONDO", name: "Ondo", decimals: 18 },
  { chain: "ethereum", address: "0x56072C95FAA701256059aa122697B133aDEd9279", symbol: "SKY", name: "Sky", decimals: 18 },
  { chain: "ethereum", address: "0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32", symbol: "LDO", name: "Lido DAO", decimals: 18 },
  { chain: "ethereum", address: "0x808507121B80c02388fAd14726482e061B8da827", symbol: "PENDLE", name: "Pendle", decimals: 18 },
  { chain: "arbitrum", address: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", symbol: "WBTC", name: "Wrapped Bitcoin", decimals: 8 },
  { chain: "arbitrum", address: "0xf97f4df75117a78c1A5a0DBb814Af92458539FB4", symbol: "LINK", name: "Chainlink", decimals: 18 },
  { chain: "arbitrum", address: "0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a", symbol: "GMX", name: "GMX", decimals: 18 },
  { chain: "arbitrum", address: "0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8", symbol: "PENDLE", name: "Pendle", decimals: 18 },
  { chain: "arbitrum", address: "0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0", symbol: "UNI", name: "Uniswap", decimals: 18 },
  { chain: "bsc", address: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", symbol: "BTCB", name: "Binance Bitcoin", decimals: 18 },
  { chain: "bsc", address: "0x000Ae314E2A2172a039B26378814C252734f556A", symbol: "ASTER", name: "Aster", decimals: 18 },
  { chain: "bsc", address: "0xfb5B838b6cfEEdC2873aB27866079AC55363D37E", symbol: "FLOKI", name: "Floki", decimals: 9 },
  { chain: "bsc", address: "0x4B0F1812e5Df2A09796481Ff14017e6005508003", symbol: "TWT", name: "Trust Wallet", decimals: 18 },
  { chain: "optimism", address: "0x68f180fcCe6836688e9084f035309E29Bf0A2095", symbol: "WBTC", name: "Wrapped Bitcoin", decimals: 8 },
  { chain: "optimism", address: "0x9560e827aF36c94D2Ac33a39bCE1Fe78631088Db", symbol: "VELO", name: "Velodrome", decimals: 18 },
  { chain: "polygon", address: EVM_NATIVE, symbol: "POL", name: "Polygon", decimals: 18 },
  { chain: "polygon", address: "0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6", symbol: "WBTC", name: "Wrapped Bitcoin", decimals: 8 },
  { chain: "polygon", address: "0xD6DF932A45C0f255f85145f286eA0b292B21C90B", symbol: "AAVE", name: "Aave", decimals: 18 },
  { chain: "polygon", address: "0x53E0bca35eC356BD5ddDFebbD1Fc0fD03FaBad39", symbol: "LINK", name: "Chainlink", decimals: 18 },
  { chain: "monad", address: EVM_NATIVE, symbol: "MON", name: "Monad", decimals: 18 },
  { chain: "monad", address: "0xd18B7EC58Cdf4876f6AFebd3Ed1730e4Ce10414b", symbol: "cbBTC", name: "Bitcoin", decimals: 8 },
  { chain: "monad", address: "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", symbol: "WBTC", name: "Wrapped Bitcoin", decimals: 8 },
  // Circle's own EURC on Arc (its EURC addresses page), not the busier token of the same name.
  { chain: "arc", address: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", symbol: "EURC", name: "Euro Coin", decimals: 6 },
  { chain: "robinhood", address: "0x117cc2133c37b721F49De2A7a74833232b3B4C0C", symbol: "SPY", name: "SPDR S&P 500 ETF", decimals: 18 },
  { chain: "robinhood", address: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", symbol: "NVDA", name: "NVIDIA", decimals: 18 },
  { chain: "robinhood", address: "0x4a0E65A3EcceC6dBe60AE065F2e7bb85Fae35eEa", symbol: "SPCX", name: "SpaceX", decimals: 18 },
  { chain: "robinhood", address: "0xD5f3879160bC7c32eBB4DC785F8A4F505888de68", symbol: "QQQ", name: "Invesco QQQ", decimals: 18 },
  { chain: "robinhood", address: "0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5", symbol: "CRCL", name: "Circle", decimals: 18 },
  { chain: "robinhood", address: "0x39dBED3a2bd333467115dE45665cC57F813C4571", symbol: "PONS", name: "Pons", decimals: 18 },
];

/**
 * Stocks: Coinbase's tokenized stocks on Base, each backed by a real share, as base.org/stocks lists them (match the
 * contract, it says: anything else isn't Coinbase's). Each read back from LI.FI (verified, 8 decimals) and GeckoTerminal
 * (a market on Base) before it went in. They show in Spot's list from the start, as stocks.
 */
export const OC_STOCKS: readonly Omit<OcToken, "logo">[] = [
  { chain: "base", address: "0xb20000000000000000000078ee7ce2fE4908108C", symbol: "NVDAc", name: "NVIDIA", decimals: 8 },
  { chain: "base", address: "0xb2000000000000000000001e800a7f5189430cD0", symbol: "TSLAc", name: "Tesla", decimals: 8 },
  { chain: "base", address: "0xb200000000000000000000C2e324d24d7eEcd1fb", symbol: "AAPLc", name: "Apple", decimals: 8 },
  { chain: "base", address: "0xB200000000000000000000Ab99cFa739E253872B", symbol: "MSFTc", name: "Microsoft", decimals: 8 },
  { chain: "base", address: "0xb200000000000000000000d9192b6B456483C2E8", symbol: "AMZNc", name: "Amazon", decimals: 8 },
  { chain: "base", address: "0xb2000000000000000000002D0BA3164cc74f58B7", symbol: "GOOGLc", name: "Alphabet", decimals: 8 },
  { chain: "base", address: "0xb2000000000000000000008bC8786B856E61707C", symbol: "METAc", name: "Meta", decimals: 8 },
  { chain: "base", address: "0xb2000000000000000000004884b426556b92883d", symbol: "MSTRc", name: "Strategy", decimals: 8 },
  { chain: "base", address: "0xb2000000000000000000007b9fcbd005511aCBd5", symbol: "SPCXc", name: "SpaceX", decimals: 8 },
  { chain: "base", address: "0xb200000000000000000000397293Cb8cda9a10c5", symbol: "SNDKc", name: "SanDisk", decimals: 8 },
];
export const isStock = (t: { chain: OcChain; address: string }) => OC_STOCKS.some((s) => sameToken(s, t));

/** A network's own list in the picker: the tokens above on it, then the ones listed for it, then its stocks. */
export const onNetwork = (chain: OcChain) => [...OC_POPULAR, ...OC_LISTED, ...OC_STOCKS].filter((p) => p.chain === chain);

/** One of the tokens the lists name themselves (a symbol and name that read better than its own), if it is one. */
export const listedToken = (t: { chain: OcChain; address: string }) => OC_POPULAR.find((p) => sameToken(p, t)) ?? OC_LISTED.find((p) => sameToken(p, t)) ?? OC_STOCKS.find((p) => sameToken(p, t));

/**
 * How far the price may move against a trade before it stops, in basis points: Auto (0, where everyone starts) picks it
 * for each trade from how its token trades now; set by hand, up to 40%, as Solana's newest tokens can need.
 */
export const OC_SLIPPAGE = { presets: [0, 100, 500, 1500], fallback: 0, min: 10, max: 4000, auto: true } as const;
/** The setting that picks each trade's own. */
export const OC_AUTO = 0;
export const isOcSlippage = (bps: unknown): bps is number => bps === OC_AUTO || (typeof bps === "number" && Number.isInteger(bps) && bps >= OC_SLIPPAGE.min && bps <= OC_SLIPPAGE.max);
/** A trade asks once before it goes when Auto picks more than `slippage` (bps), or it gets more than `under` below the market price. */
export const OC_HIGH = { slippage: 500, under: 0.1 } as const;

/** The least a trade may be worth, in dollars. */
export const OC_MIN_USD = 2;

const grouped = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * A token amount for reading, rounded down: four decimals from 1 up (two from 1,000, none from a million), six
 * significant digits below 1. Never shown as zero while there's some.
 */
export function ocAmount(units: bigint, decimals: number): string {
  const [w, f = ""] = unitsToDecimal(units < 0n ? -units : units, decimals).split(".");
  const whole = BigInt(w);
  const lead = f.search(/[1-9]/);
  const dp = whole >= 1_000_000n ? 0 : whole >= 1000n ? 2 : whole >= 1n ? 4 : lead < 0 ? 0 : lead + 6;
  const frac = f.slice(0, dp).replace(/0+$/, "");
  return (units < 0n ? "−" : "") + grouped(w) + (frac ? "." + frac : "");
}

export const ocLabel = (units: bigint, t: { decimals: number; symbol: string }) => `${ocAmount(units, t.decimals)} ${t.symbol}`;
export const usd6Label = (units: bigint | string) => formatUsd(Number(BigInt(units)) / 1e6);

/* ── what the API answers ── */

/** A token the account holds: how much (base units), and what it's worth now. */
export interface OcHolding {
  token: OcToken;
  amount: string;
  price: number | null;
  usd: number | null;
}

/** GET /api/oc: Spot, as the account holds it: its dollars (the balance) and every token, on any network, priced. */
export interface OcAccountView {
  /** Always true: Spot trades from the balance, with nothing to open first. */
  opened: boolean;
  /** The EVM wallet tokens on EVM networks land in, once the first one was bought; the wallet on Solana. */
  evm: string | null;
  sol: string | null;
  /** The balance (6 dp): USDC on Solana; null when it couldn't be read. */
  usd6: string | null;
  /** Null when the tokens couldn't be read. */
  holdings: OcHolding[] | null;
}

/** POST /api/quote, kind "spot": a trade, priced. What arrives is net of every cost; nothing else is shown. */
export interface OcQuote {
  side: "buy" | "sell";
  token: OcToken;
  /** What goes in: dollars (6 dp) for a buy, the token's base units for a sale. */
  amount: string;
  /** What arrives (base units of what's bought), and the least it can be with the slippage allowed. */
  out: string;
  least: string;
  /** How far the price may move on it (basis points): what Auto picked, when the setting is Auto. */
  slippageBps: number;
  /** What goes in and what arrives, in dollars at the token's market price, when they can be priced. */
  usd: { sell: number | null; buy: number | null };
  /** About how long it takes to arrive, in seconds. */
  seconds: number | null;
}
