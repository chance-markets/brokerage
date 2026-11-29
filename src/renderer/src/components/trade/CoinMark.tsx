"use client";

import type { ComponentType, CSSProperties, SVGProps } from "react";
import TokenAAVE from "@web3icons/react/icons/tokens/TokenAAVE";
import TokenADA from "@web3icons/react/icons/tokens/TokenADA";
import TokenAPT from "@web3icons/react/icons/tokens/TokenAPT";
import TokenARB from "@web3icons/react/icons/tokens/TokenARB";
import TokenATOM from "@web3icons/react/icons/tokens/TokenATOM";
import TokenAVAX from "@web3icons/react/icons/tokens/TokenAVAX";
import TokenBCH from "@web3icons/react/icons/tokens/TokenBCH";
import TokenBNB from "@web3icons/react/icons/tokens/TokenBNB";
import TokenBTC from "@web3icons/react/icons/tokens/TokenBTC";
import TokenDOGE from "@web3icons/react/icons/tokens/TokenDOGE";
import TokenDOT from "@web3icons/react/icons/tokens/TokenDOT";
import TokenETC from "@web3icons/react/icons/tokens/TokenETC";
import TokenETH from "@web3icons/react/icons/tokens/TokenETH";
import TokenFIL from "@web3icons/react/icons/tokens/TokenFIL";
import TokenHYPE from "@web3icons/react/icons/tokens/TokenHYPE";
import TokenINJ from "@web3icons/react/icons/tokens/TokenINJ";
import TokenLINK from "@web3icons/react/icons/tokens/TokenLINK";
import TokenLTC from "@web3icons/react/icons/tokens/TokenLTC";
import TokenNEAR from "@web3icons/react/icons/tokens/TokenNEAR";
import TokenOP from "@web3icons/react/icons/tokens/TokenOP";
import TokenSOL from "@web3icons/react/icons/tokens/TokenSOL";
import TokenSUI from "@web3icons/react/icons/tokens/TokenSUI";
import TokenTIA from "@web3icons/react/icons/tokens/TokenTIA";
import TokenTRX from "@web3icons/react/icons/tokens/TokenTRX";
import TokenUNI from "@web3icons/react/icons/tokens/TokenUNI";
import TokenXLM from "@web3icons/react/icons/tokens/TokenXLM";
import TokenXMR from "@web3icons/react/icons/tokens/TokenXMR";
import TokenXRP from "@web3icons/react/icons/tokens/TokenXRP";
import TokenZEC from "@web3icons/react/icons/tokens/TokenZEC";
import { cx } from "@/lib/cx";
import { bareCoin } from "@/lib/hl/data";

type Web3Icon = ComponentType<SVGProps<SVGSVGElement> & { size?: number | string; variant?: "branded" | "mono" | "background" }>;

/**
 * Real marks from the web3icons set (MIT), drawn single-colour in ink: colour in this app means state, so a
 * brand's orange or green can't sit in the market list. Only coins whose mark is unambiguous are listed;
 * the rest get a quiet letter, never an invented logo.
 */
const MARKS: Record<string, Web3Icon> = {
  AAVE: TokenAAVE, ADA: TokenADA, APT: TokenAPT, ARB: TokenARB, ATOM: TokenATOM, AVAX: TokenAVAX, BCH: TokenBCH,
  BNB: TokenBNB, BTC: TokenBTC, DOGE: TokenDOGE, DOT: TokenDOT, ETC: TokenETC, ETH: TokenETH, FIL: TokenFIL,
  HYPE: TokenHYPE, INJ: TokenINJ, LINK: TokenLINK, LTC: TokenLTC, NEAR: TokenNEAR, OP: TokenOP, SOL: TokenSOL,
  SUI: TokenSUI, TIA: TokenTIA, TRX: TokenTRX, UNI: TokenUNI, XLM: TokenXLM, XMR: TokenXMR, XRP: TokenXRP, ZEC: TokenZEC,
} as Record<string, Web3Icon>;

/**
 * Tradfi companies' own marks (public/marks/tradfi), drawn in ink like the crypto ones: each is Hyperliquid's icon for
 * the market with its coloured tile taken away, or Simple Icons' (CC0) where that one reads better. Only marks that
 * exist and still read at list size: a wordmark too wide to read, an icon made of a picture, a fund, an index, a
 * commodity and a company with no mark all keep the letter.
 */
const TRADFI_MARKS = new Set([
  "AAOI", "AAPL", "AMAT", "AMD", "AVGO", "BABA", "BB", "BX", "COIN", "COST", "CRCL", "CRWD", "CRWV", "CVX", "DELL", "DKNG", "EBAY",
  "GEV", "GME", "GOOGL", "HIMS", "HOOD", "HYUNDAI", "IBM", "INTC", "IREN", "LITE", "LLY", "META", "MINIMAX", "MRVL", "MSFT", "MSTR",
  "MU", "NBIS", "NET", "NFLX", "NOW", "NVDA", "ORCL", "OURA", "PLTR", "QCOM", "QNT", "RDDT", "RIVN", "RKLB", "SHAZ", "SKHX", "SKHY",
  "SNDK", "SOFTBANK", "SPCX", "TSLA", "TSM", "USAR", "WDC", "ZHIPU", "ZM",
]);
/** Strategy's preferred stock wears Strategy's mark. */
const SAME_MARK: Record<string, string> = { STRC: "MSTR" };

/**
 * The coin to draw for a symbol written in words ("@BTC", "@NVDA"), when it has a real mark: a crypto one as it is, a
 * Tradfi company's as its Hyperliquid market. Null when there's no mark (the words then stay words).
 */
export function coinWithMark(symbol: string): string | null {
  const t = symbol.trim().toUpperCase();
  if (MARKS[t]) return t;
  const tradfi = SAME_MARK[t] ?? t;
  return TRADFI_MARKS.has(tradfi) ? `xyz:${t}` : null;
}

/** `name` is what the market is called on screen ("WTIOIL" for xyz:CL): its letter is the one shown when there's no mark. */
export function CoinMark({ coin, name, size = 20, className }: { coin: string; name?: string; size?: number; className?: string }) {
  const Mark = MARKS[coin];
  if (Mark) return <Mark className={cx("coin-mark", className)} size={size} variant="mono" aria-hidden="true" />;
  const t = bareCoin(coin);
  const tradfi = t !== coin ? SAME_MARK[t] ?? t : null;
  if (tradfi && TRADFI_MARKS.has(tradfi)) {
    return <span className={cx("coin-mark", "is-tradfi", className)} style={{ width: size, height: size, "--mark": `url(/marks/tradfi/${tradfi}.svg)` } as CSSProperties} aria-hidden="true" />;
  }
  // "kPEPE" is PEPE per thousand: the letter is the coin's, not the k's. A Tradfi market's is its name's (WTIOIL, not CL).
  const shown = name ?? t;
  const letter = (/^k[A-Z]/.test(shown) ? shown[1] : shown[0] ?? "").toUpperCase();
  return <span className={cx("coin-mark", "letter", className)} style={{ width: size, height: size, fontSize: Math.round(size * 0.6) }} aria-hidden="true">{letter}</span>;
}
