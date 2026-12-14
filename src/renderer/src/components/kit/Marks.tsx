/**
 * Real marks only: the Chance wordmark, and the official network and token marks (web3icons, MIT), at one size per
 * use, bare (never on a tile).
 */
import ExchangeCoinbase from "@web3icons/react/icons/exchanges/ExchangeCoinbase";
import ExchangeHyperliquid from "@web3icons/react/icons/exchanges/ExchangeHyperliquid";
import ExchangeRobinhood from "@web3icons/react/icons/exchanges/ExchangeRobinhood";
import NetworkArbitrumOne from "@web3icons/react/icons/networks/NetworkArbitrumOne";
import NetworkArc from "@web3icons/react/icons/networks/NetworkArc";
import NetworkBase from "@web3icons/react/icons/networks/NetworkBase";
import NetworkBinanceSmartChain from "@web3icons/react/icons/networks/NetworkBinanceSmartChain";
import NetworkEthereum from "@web3icons/react/icons/networks/NetworkEthereum";
import NetworkMonad from "@web3icons/react/icons/networks/NetworkMonad";
import NetworkNearProtocol from "@web3icons/react/icons/networks/NetworkNearProtocol";
import NetworkOptimism from "@web3icons/react/icons/networks/NetworkOptimism";
import NetworkPolygon from "@web3icons/react/icons/networks/NetworkPolygon";
import NetworkRobinhood from "@web3icons/react/icons/networks/NetworkRobinhood";
import NetworkSolana from "@web3icons/react/icons/networks/NetworkSolana";
import TokenBNB from "@web3icons/react/icons/tokens/TokenBNB";
import TokenETH from "@web3icons/react/icons/tokens/TokenETH";
import TokenMON from "@web3icons/react/icons/tokens/TokenMON";
import TokenPOL from "@web3icons/react/icons/tokens/TokenPOL";
import TokenSOL from "@web3icons/react/icons/tokens/TokenSOL";
import TokenUSDC from "@web3icons/react/icons/tokens/TokenUSDC";
import type { ReactNode, SVGProps } from "react";
import { cx } from "@/lib/cx";
import { ChanceMark } from "./ChanceMark";
import type { Network } from "@/lib/moves";
import { OC_CHAINS, isOcChain, type OcChain } from "@/lib/oc";

/** The wordmark, cut from its artwork (2048 × 440) and filled with ink, so it reads in either theme. */
export function Wordmark({ height = 22, className }: { height?: number; className?: string }) {
  return <i role="img" aria-label="Chance" className={cx("wordmark", className)} style={{ width: Math.round((height * 2048) / 440), height }} />;
}

const NETWORK = { ethereum: NetworkEthereum, arbitrum: NetworkArbitrumOne, base: NetworkBase, optimism: NetworkOptimism, monad: NetworkMonad, arc: NetworkArc } as const;

export function ChainMark({ chain, size = 24, className }: { chain: Network; size?: number; className?: string }) {
  const Mark = NETWORK[chain];
  return <Mark size={size} variant="branded" className={className} aria-hidden="true" />;
}

const OC_NETWORK = { ethereum: NetworkEthereum, base: NetworkBase, arbitrum: NetworkArbitrumOne, optimism: NetworkOptimism, polygon: NetworkPolygon, bsc: NetworkBinanceSmartChain, monad: NetworkMonad, arc: NetworkArc, robinhood: NetworkRobinhood, solana: NetworkSolana } as const;

/** The mark of a network Spot trades on: in its own colours, or `mono`, one colour (the text's). */
export function NetworkMark({ chain, size = 16, className, mono }: { chain: OcChain; size?: number; className?: string; mono?: boolean }) {
  const Mark = OC_NETWORK[chain];
  return <Mark size={size} variant={mono ? "mono" : "branded"} className={className} aria-hidden="true" />;
}

/** Spot's mark: four of the networks it trades on, together, as the token picker shows "All networks". */
export function SpotMark({ className }: { className?: string }) {
  return (
    <span className={cx("spot-mark", className)} aria-hidden>
      {(["solana", "base", "ethereum", "arbitrum"] as const).map((c) => <NetworkMark key={c} chain={c} size={14} />)}
    </span>
  );
}

export function UsdcMark({ size = 24, className }: { size?: number; className?: string }) {
  return <TokenUSDC size={size} variant="branded" className={className} aria-hidden="true" />;
}

const NATIVE = { ETH: TokenETH, SOL: TokenSOL, BNB: TokenBNB, POL: TokenPOL, MON: TokenMON, USDC: TokenUSDC } as const;

/** A network's own coin by its own mark (web3icons): ETH, SOL, BNB, POL, MON, and Arc's USDC. Null for one it hasn't. */
export function NativeMark({ chain, size = 32, className }: { chain: OcChain; size?: number; className?: string }) {
  const Mark = NATIVE[OC_CHAINS[chain].native.symbol as keyof typeof NATIVE];
  return Mark ? <Mark size={size} variant="branded" className={className} aria-hidden="true" /> : null;
}

/**
 * Hyperliquid's mark, web3icons' cut of it unchanged and framed to its own bounds: in its mint on the dark page, in
 * Hyperliquid's own deep green on the light one, where the mint would wash out.
 */
export function HyperliquidMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="1.5 1.5 21 21" width={size} height={size} className={cx("mark-hyperliquid", className)} aria-hidden="true">
      <path fill="currentColor" d="M21 11.937a9.4 9.4 0 0 1-.901 4.112c-.867 1.863-2.947 3.387-4.846 1.765-1.55-1.322-1.837-4.005-4.157-4.398-3.07-.361-3.145 3.092-5.15 3.482-2.236.44-2.978-3.206-2.945-4.862s.487-3.984 2.43-3.984c2.236 0 2.386 3.283 5.224 3.105 2.81-.186 2.86-3.602 4.696-5.064 1.585-1.264 3.448-.337 4.381 1.184.865 1.406 1.245 3.057 1.265 4.66z" />
    </svg>
  );
}

export function PolymarketMark({ size = 32, className }: { size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/marks/polymarket.svg" alt="" width={size} height={size} className={className} draggable={false} />;
}

/** NEAR Intents' own mark. */
export function NearIntentsMark({ size = 32, className }: { size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/marks/near-intents.webp" alt="" width={size} height={size} className={className} draggable={false} />;
}

/** Coinbase's mark in its own blue (web3icons). */
export function CoinbaseMark({ size = 32, className }: { size?: number; className?: string }) {
  return <ExchangeCoinbase size={size} variant="branded" className={className} aria-hidden="true" />;
}

/** Robinhood's feather (web3icons): its own lime on dark, in ink on light, where the lime would vanish. */
export function RobinhoodMark({ size = 32, className }: { size?: number; className?: string }) {
  return <ExchangeRobinhood size={size} variant="mono" className={cx("mark-robinhood", className)} aria-hidden="true" />;
}

/** NEAR's mark in its own green (web3icons). */
export function NearMark({ size = 32, className }: { size?: number; className?: string }) {
  return <NetworkNearProtocol size={size} variant="branded" className={className} aria-hidden="true" />;
}

/** Kalshi's own app icon, as kalshi.com serves it. */
export function KalshiMark({ size = 32, className }: { size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/marks/kalshi.webp" alt="" width={size} height={size} className={className} draggable={false} />;
}

/** Derive's own mark in its own colours, as derive.xyz publishes it (one colour, for the sidebar: DeriveGlyph). */
export function DeriveMark({ size = 32, className }: { size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/marks/derive.svg" alt="" width={size} height={size} className={className} draggable={false} />;
}

/** Papertrade's own app icon, as it publishes it (its letters drawn as paths, so it never depends on a font). */
export function PapertradeMark({ size = 32, className }: { size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/marks/papertrade.svg" alt="" width={size} height={size} className={className} draggable={false} />;
}

/** The services a connector's call can go to that have a mark of their own, found by their name or their address. */
const SERVICES: { test: RegExp; mark: (size: number) => ReactNode }[] = [
  { test: /coinbase/i, mark: (s) => <CoinbaseMark size={s} /> },
  { test: /robinhood/i, mark: (s) => <RobinhoodMark size={s} /> },
  // eslint-disable-next-line @next/next/no-img-element
  { test: /coingecko/i, mark: (s) => <img src="/marks/coingecko.webp" alt="" width={s} height={s} draggable={false} /> },
  // eslint-disable-next-line @next/next/no-img-element
  { test: /coinmarketcap/i, mark: (s) => <img src="/marks/coinmarketcap.webp" alt="" width={s} height={s} draggable={false} /> },
];

/**
 * Where an agent's move takes the money, as that place's own mark: Hyperliquid for Perps, Polymarket for predictions,
 * Derive for options, the network a Spot trade is on, the coin a send moves (or NEAR Intents, which carries a send to
 * another network), or the outside service a connector's call goes to. Nothing for a place without a mark of its own.
 */
export function WhereMark({ app, tool, source, chain, size = 16 }: { app: string | null; tool?: string; source?: string | null; chain?: string; size?: number }) {
  if (source) return SERVICES.find((s) => s.test.test(source))?.mark(size) ?? null;
  switch (app) {
    case "perps": return <HyperliquidMark size={size} />;
    case "predictions": return <PolymarketGlyph size={size} style={{ color: "#1652f0" }} />;
    case "options": return <DeriveMark size={size} />;
    case "spot": return isOcChain(chain) ? <NetworkMark chain={chain} size={size} /> : null;
    case "wallet":
      if (tool === "send_chance") return <ChanceMark size={size} className="send-chance-mark" />;
      if (tool === "send_usdc") return <UsdcMark size={size} />;
      if (tool === "send_solana") return <NativeMark chain="solana" size={size} />;
      if (tool === "send_to_another_network") return <NearIntentsMark size={size} />;
      return null;
    default: return null;
  }
}

/*
 * Glyphs: the same real marks in one colour. Each takes the colour of the text around it, so beside the house icons
 * (the sidebar) it greys out with them; each box leaves the room the house icons leave.
 */
type GlyphProps = SVGProps<SVGSVGElement> & { size?: number };

/** Hyperliquid's mark, in web3icons' one-colour cut. */
export function HyperliquidGlyph({ size = 24, ...props }: GlyphProps) {
  return <ExchangeHyperliquid size={size} variant="mono" aria-hidden="true" {...props} />;
}

/** Ethereum's mark, in web3icons' one-colour cut. */
export function EthereumGlyph({ size = 24, ...props }: GlyphProps) {
  return <NetworkEthereum size={size} variant="mono" aria-hidden="true" {...props} />;
}

/** Solana's mark, in web3icons' one-colour cut. */
export function SolanaGlyph({ size = 24, ...props }: GlyphProps) {
  return <NetworkSolana size={size} variant="mono" aria-hidden="true" {...props} />;
}

/** Polymarket's mark: the published shape of /marks/polymarket.svg, unchanged, framed to its own bounds. */
export function PolymarketGlyph({ size = 24, ...props }: GlyphProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="276 321 1533 1533" width={size} height={size} fill="currentColor" aria-hidden {...props}>
      <path transform="translate(0 2184) scale(0.1 -0.1)" d="M10445 15709 c-2667 -764 -4860 -1391 -4872 -1394 l-23 -5 0 -3345 0 -3344 23 -7 c79 -25 9722 -2782 9724 -2780 2 1 2 2761 1 6133 l-3 6129 -4850 -1387z m3915 -1910 c0 -1939 -1 -2041 -17 -2037 -160 43 -7100 2032 -7105 2037 -7 6 7068 2037 7105 2040 16 1 17 -102 17 -2040z m-4263 -1806 c1976 -565 3591 -1028 3590 -1029 -4 -4 -7141 -2045 -7169 -2051 l-28 -5 0 2056 c0 1131 3 2056 8 2056 4 0 1623 -462 3599 -1027z m4263 -3864 l0 -2041 -27 5 c-16 3 -1617 460 -3560 1016 -1942 556 -3535 1011 -3539 1011 -4 0 -4 3 0 7 5 6 7095 2040 7119 2042 4 1 7 -918 7 -2040z" />
    </svg>
  );
}

/** Derive's mark, as derive.xyz publishes it (its two shapes, unchanged). */
export function DeriveGlyph({ size = 24, ...props }: GlyphProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="-16 -21.5 161 161" width={size} height={size} fill="currentColor" aria-hidden {...props}>
      <path d="M126.145 70.335 79.778.19c-.23-.34-.758-.2-.778.21-.11 1.778-1.608 11.256-12.29 11.256-8.667 0-12.67-1.558-21.596-1.558-3.085 0-6.76 1.748-8.687 4.674l-3.644 5.513L67.668 73.04h13.648c4.024 0 7.778 2.018 9.994 5.374l8.327 12.614h28.375V76.527c0-2.197-.649-4.355-1.867-6.192m-38.05-30.043c-5.6-2.267-9.964-12.215-9.964-12.215 11.322 0 18.95 13.493 18.95 13.493s-3.375.989-8.976-1.278z" />
      <path d="M84.181 117.995H32.943a10.95 10.95 0 0 1-9.146-4.914L1.992 80.092a11.99 11.99 0 0 1 0-13.234l24.261-36.665h.01l57.918 87.812z" />
    </svg>
  );
}
