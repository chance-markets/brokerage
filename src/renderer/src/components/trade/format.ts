import { formatUsd } from "@/lib/format";

/** Display-only number formats for the terminal. Nothing here goes back to Hyperliquid. */

const MINUS = "−";
const fixed = new Map<string, Intl.NumberFormat>();
const nf = (min: number, max: number) => {
  const k = min + ":" + max;
  let f = fixed.get(k);
  if (!f) fixed.set(k, (f = new Intl.NumberFormat("en-US", { minimumFractionDigits: min, maximumFractionDigits: max })));
  return f;
};

/** A price at the market's tick decimals: "63,540", "2,612.4", "0.2178". Empty when there's no price yet. */
export function fmtPx(px: number | null | undefined, decimals: number): string {
  if (px == null || !Number.isFinite(px)) return "";
  const d = Math.max(0, Math.min(8, decimals));
  return (px < 0 ? MINUS : "") + nf(d, d).format(Math.abs(px));
}

/** A size in coins, trimmed: "0.0123", "11,882". */
export function fmtSize(size: number, szDecimals: number): string {
  return nf(0, Math.max(0, Math.min(8, szDecimals))).format(size);
}

/** "66.6M", "1.9B", "812K": for volume and open interest. */
export function fmtCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "";
  const units = ["", "K", "M", "B", "T"];
  let n = Math.abs(v), i = 0;
  // Round first, then step up a unit if rounding reached 1,000 ("999.96K" reads as "1M").
  const round = (x: number) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10);
  while (i < units.length - 1 && round(n) >= 1000) { n /= 1000; i++; }
  const r = round(n);
  return (v < 0 ? MINUS : "") + (r >= 100 ? r.toFixed(0) : r.toFixed(1)).replace(/\.0$/, "") + units[i];
}

/** "+2.66%", "−0.41%", "0.00%". Sign only when the rounded value isn't zero. */
export function fmtPct(v: number | null | undefined, dp = 2): string {
  if (v == null || !Number.isFinite(v)) return "";
  const s = nf(dp, dp).format(Math.abs(v));
  const zero = Number(s.replace(/,/g, "")) === 0;
  return (zero ? "" : v > 0 ? "+" : MINUS) + s + "%";
}

/** Hourly funding as a percent with 4 decimals: 0.0000125 -> "+0.0013%". */
export const fmtFunding = (rate: number | null | undefined) => (rate == null ? "" : fmtPct(rate * 100, 4));

/** Money for button labels: "$250" when whole, "$250.50" otherwise. */
export function fmtUsdShort(v: number): string {
  return Number.isInteger(v) ? "$" + nf(0, 0).format(v) : formatUsd(v);
}

/** Tone for a signed number: long for up, short for down, none for zero or unknown. */
export const toneOf = (v: number | null | undefined): "long" | "short" | undefined =>
  v == null || !Number.isFinite(v) || v === 0 ? undefined : v > 0 ? "long" : "short";

/** Tone for a percent as fmtPct shows it: a change that reads "0.00%" isn't coloured. */
export const toneOfPct = (v: number | null | undefined, dp = 2): "long" | "short" | undefined =>
  toneOf(v == null ? v : Math.round(v * 10 ** dp) / 10 ** dp);

/** The market's name as the design writes it. */
export const perpName = (coin: string) => coin + "-PERP";

/**
 * Names people know the main markets by. Hyperliquid's API has none for its own perps, so this is a short
 * list of well-known ones; anything else just shows its ticker.
 */
const NAMES: Record<string, string> = {
  BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", HYPE: "Hyperliquid", ENA: "Ethena", DOGE: "Dogecoin",
  SUI: "Sui", AVAX: "Avalanche", LINK: "Chainlink", ARB: "Arbitrum", LTC: "Litecoin", ADA: "Cardano",
  BCH: "Bitcoin Cash", ZEC: "Zcash", NEAR: "Near", XMR: "Monero", UNI: "Uniswap", AAVE: "Aave",
  TRX: "Tron", DOT: "Polkadot", OP: "Optimism", APT: "Aptos", ATOM: "Cosmos", FIL: "Filecoin",
  TIA: "Celestia", INJ: "Injective", ETC: "Ethereum Classic", XLM: "Stellar", HBAR: "Hedera",
  ICP: "Internet Computer", LDO: "Lido", JUP: "Jupiter", WLD: "Worldcoin", ONDO: "Ondo", TAO: "Bittensor",
  kPEPE: "Pepe, per 1,000", kBONK: "Bonk, per 1,000", kSHIB: "Shiba Inu, per 1,000", PAXG: "PAX Gold", XAUT: "Tether Gold",
};

/**
 * What each Tradfi market is, from Hyperliquid's own description of it (perpAnnotation, read 2026-10-18), where the
 * name on screen doesn't already say it. A new listing shows its name alone until it's added here.
 */
const TRADFI: Record<string, string> = {
  // Stocks
  "xyz:AAOI": "Applied Optoelectronics", "xyz:AAPL": "Apple", "xyz:AMAT": "Applied Materials", "xyz:AMD": "Advanced Micro Devices",
  "xyz:AMZN": "Amazon", "xyz:ARM": "Arm", "xyz:AVGO": "Broadcom", "xyz:BABA": "Alibaba", "xyz:BB": "BlackBerry", "xyz:BE": "Bloom Energy",
  "xyz:BIRD": "Smartbird", "xyz:BMNR": "BitMine", "xyz:BOT": "RoboStrategy", "xyz:BX": "Blackstone", "xyz:CBRS": "Cerebras",
  "xyz:COIN": "Coinbase", "xyz:COST": "Costco", "xyz:CRCL": "Circle", "xyz:CRWD": "CrowdStrike", "xyz:CRWV": "CoreWeave",
  "xyz:CVX": "Chevron", "xyz:DELL": "Dell Technologies", "xyz:DKNG": "DraftKings", "xyz:EBAY": "eBay", "xyz:GEV": "GE Vernova",
  "xyz:GIGADEV": "GigaDevice", "xyz:GLW": "Corning", "xyz:GME": "GameStop", "xyz:GOOGL": "Alphabet", "xyz:HIMS": "Hims & Hers",
  "xyz:HOOD": "Robinhood", "xyz:HYUNDAI": "Hyundai Motor", "xyz:IBM": "International Business Machines", "xyz:INTC": "Intel",
  "xyz:KIOXIA": "Kioxia", "xyz:LITE": "Lumentum", "xyz:LLY": "Eli Lilly", "xyz:LRCX": "Lam Research", "xyz:META": "Meta",
  "xyz:MINIMAX": "MiniMax", "xyz:MRNA": "Moderna", "xyz:MRVL": "Marvell", "xyz:MSFT": "Microsoft", "xyz:MSTR": "Strategy",
  "xyz:MU": "Micron", "xyz:NBIS": "Nebius", "xyz:NET": "Cloudflare", "xyz:NFLX": "Netflix", "xyz:NOK": "Nokia",
  "xyz:NOW": "ServiceNow", "xyz:NVDA": "Nvidia", "xyz:ORCL": "Oracle", "xyz:OURA": "Oura, before its listing",
  "xyz:PLTR": "Palantir", "xyz:PURRDAT": "Hyperliquid Strategies", "xyz:QCOM": "Qualcomm", "xyz:QNT": "Quantinuum",
  "xyz:RDDT": "Reddit", "xyz:RIVN": "Rivian", "xyz:RKLB": "Rocket Lab", "xyz:SHAZ": "Sharon AI", "xyz:SKHX": "SK hynix",
  "xyz:SKHY": "SK hynix, US shares", "xyz:SMSN": "Samsung Electronics", "xyz:SNDK": "Sandisk", "xyz:SOFTBANK": "SoftBank Group",
  "xyz:SPCX": "SpaceX", "xyz:STRC": "Strategy preferred shares", "xyz:TSLA": "Tesla", "xyz:TSM": "TSMC", "xyz:TWST": "Twist Bioscience",
  "xyz:UMC": "United Microelectronics", "xyz:UNITREE": "Unitree Robotics", "xyz:USAR": "USA Rare Earth", "xyz:WDC": "Western Digital",
  "xyz:ZHIPU": "Zhipu AI", "xyz:ZM": "Zoom",
  // Funds
  "xyz:DRAM": "Memory fund", "xyz:EWJ": "Japan fund", "xyz:EWT": "Taiwan fund", "xyz:EWY": "South Korea fund", "xyz:EWZ": "Brazil fund",
  "xyz:KORU": "3x leveraged South Korea fund", "xyz:KSTR": "China STAR 50 fund", "xyz:LYTE": "Photonics fund", "xyz:MAGS": "Magnificent Seven fund",
  "xyz:NCLD": "Neocloud fund", "xyz:SMH": "Semiconductor fund", "xyz:SNXX": "2x leveraged Sandisk fund", "xyz:SOXL": "3x leveraged chip fund",
  "xyz:TLT": "20+ year Treasuries", "xyz:URNM": "Uranium miners", "xyz:XBI": "Biotech fund", "xyz:XLE": "US energy fund",
  // Indices, commodities, currencies
  "xyz:XYZ100": "Index of 100 big US stocks", "xyz:SP500": "S&P 500 index", "xyz:JP225": "Japan 225 index", "xyz:KR200": "Korea 200 index",
  "xyz:CL": "WTI crude oil", "xyz:BRENTOIL": "Brent crude oil", "xyz:NATGAS": "Natural gas", "xyz:HO": "Ultra-low sulfur diesel",
  "xyz:GOLD": "Gold, per ounce", "xyz:SILVER": "Silver, per ounce", "xyz:PLATINUM": "Platinum, per ounce", "xyz:PALLADIUM": "Palladium, per ounce",
  "xyz:COPPER": "Copper, per pound", "xyz:JPY": "Yen per dollar", "xyz:EUR": "Dollars per euro", "xyz:GBP": "Dollars per pound",
};
export const coinName = (coin: string): string | null => NAMES[coin] ?? TRADFI[coin] ?? null;
