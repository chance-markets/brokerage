"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OC_POPULAR, SOL_NATIVE, isOcChain, sameToken, type OcChain, type OcHolding } from "@/lib/oc";
import { SPOT_RANGES, isChartStyle, type ChartStyle, type SpotRange } from "@/lib/spot";
import { useGuest } from "@/components/shell/guest";
import { cx } from "@/lib/cx";
import { OcChart } from "./OcChart";
import { OcAccount, OcHoldings } from "./OcHoldings";
import type { OcPick } from "./OcPicker";
import { OcTicket } from "./OcTicket";
import { OcTrades } from "./OcTrades";
import { useOcAccount, useOcListing, useOcSlippage, useOcTokens } from "./useOc";

const PICK_KEY = "bunker:spot:token";
const RANGE_KEY = "bunker:oc:range";
const STYLE_KEY = "bunker:oc:chart-style";
/** What Spot opens on: SOL, where the balance is. */
const first = (): OcPick => ({ ...OC_POPULAR.find((p) => p.chain === "solana" && p.address === SOL_NATIVE)!, logo: null });

/** The token on screen, the chart's range and its look (candles to start with), remembered on this device. */
function useRemembered(): [OcPick, (t: OcPick) => void, SpotRange, (r: SpotRange) => void, ChartStyle, (s: ChartStyle) => void] {
  const [pick, setPick] = useState<OcPick>(first);
  const [range, setRange] = useState<SpotRange>("1d");
  const [style, setStyle] = useState<ChartStyle>("candles");
  useEffect(() => {
    try {
      const t = JSON.parse(localStorage.getItem(PICK_KEY) ?? "null") as OcPick | null;
      if (t && isOcChain(t.chain) && typeof t.address === "string" && typeof t.symbol === "string" && typeof t.name === "string") setPick({ ...t, logo: typeof t.logo === "string" ? t.logo : null });
      const r = localStorage.getItem(RANGE_KEY);
      if (SPOT_RANGES.some((x) => x.value === r)) setRange(r as SpotRange);
      const s = localStorage.getItem(STYLE_KEY);
      if (isChartStyle(s)) setStyle(s);
    } catch {}
  }, []);
  const pickAndKeep = (t: OcPick) => {
    setPick(t);
    try { localStorage.setItem(PICK_KEY, JSON.stringify(t)); } catch {}
  };
  const rangeAndKeep = (r: SpotRange) => {
    setRange(r);
    try { localStorage.setItem(RANGE_KEY, r); } catch {}
  };
  const styleAndKeep = (s: ChartStyle) => {
    setStyle(s);
    try { localStorage.setItem(STYLE_KEY, s); } catch {}
  };
  return [pick, pickAndKeep, range, rangeAndKeep, style, styleAndKeep];
}

/**
 * Spot, as tiles on the page grey, laid out as an exchange: the token on screen over the tokens the account holds | the
 * trade, the account (what it's worth, the balance it trades with, Deposit) and the trades made. A token held is picked
 * to sell; one from the list, to buy. Which network a token lives on is shown on its mark; which wallet holds it,
 * nowhere.
 */
export function OcTerminal() {
  // A visitor holds nothing here: the chart and the ticket, which asks them to sign in to trade.
  const guest = useGuest();
  const { account, error } = useOcAccount();
  const [pick, setPick, range, setRange, style, setStyle] = useRemembered();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [slippage, setSlippage] = useOcSlippage();
  const { listing, error: tokenError } = useOcListing(pick);
  const { popular } = useOcTokens("");
  const input = useRef<HTMLInputElement>(null);
  // What it holds, wearing the marks the lists use where they have one (a wallet's own read can point at a host that
  // won't show it).
  const shownAccount = useMemo(() => account && {
    ...account,
    holdings: account.holdings?.map((h) => {
      const mark = popular?.find((p) => sameToken(p.token, h.token))?.token.logo ?? (listing && sameToken(listing.token, h.token) ? listing.token.logo : null);
      return mark ? { ...h, token: { ...h.token, logo: mark } } : h;
    }) ?? null,
  }, [account, popular, listing]);
  const holding = shownAccount?.holdings?.find((h) => sameToken(h.token, pick)) ?? null;
  const token = listing && sameToken(listing.token, pick) ? listing.token : null;

  const pickToken = (t: OcPick) => setPick({ chain: t.chain, address: t.address, symbol: t.symbol, name: t.name, logo: t.logo });
  const pickHeld = (h: OcHolding) => {
    pickToken(h.token);
    setSide("sell");
  };

  /** A token's mark wherever the page has seen it: what it holds, the popular list, the token on screen. */
  const logo = useCallback((t: { chain: OcChain; address: string }) =>
    shownAccount?.holdings?.find((h) => sameToken(h.token, t))?.token.logo
      ?? popular?.find((p) => sameToken(p.token, t))?.token.logo
      ?? (listing && sameToken(listing.token, t) ? listing.token.logo : null), [shownAccount, popular, listing]);
  const shown: OcPick = { ...pick, logo: pick.logo ?? logo(pick) };

  // Arriving at #trade: the ticket comes into view, ready to type into (where there's a real keyboard).
  useEffect(() => {
    if (window.location.hash !== "#trade") return;
    document.getElementById("trade")?.scrollIntoView({ block: "nearest" });
    if (window.matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className={cx("sp oc", guest && "is-guest")}>
      <div className="sp-main">
        <OcChart pick={shown} listing={token ? listing : null} error={tokenError} holding={holding} range={range} onRange={setRange} style={style} onStyle={setStyle} />
        {guest ? null : <OcHoldings account={shownAccount} error={error} picked={pick} onPick={pickHeld} />}
      </div>
      <div className="sp-side">
        <OcTicket side={side} onSide={setSide} pick={shown} token={token} account={shownAccount} onPick={pickToken} slippage={slippage} onSlippage={setSlippage} inputRef={input} />
        {guest ? null : <OcAccount account={shownAccount} error={error} />}
        {guest ? null : <OcTrades logo={logo} />}
      </div>
    </div>
  );
}
