"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CoinbaseMark, DeriveMark, HyperliquidMark, KalshiMark, NearIntentsMark, NearMark, NetworkMark, PolymarketGlyph, RobinhoodMark } from "@/components/kit/Marks";

/** What the team trades on, each with its own mark, in the order the headline turns through them. */
const VENUES: { name: string; mark: ReactNode }[] = [
  { name: "Hyperliquid", mark: <HyperliquidMark size={64} /> },
  // Polymarket's file carries wide margins: its tight cut, in its own blue, sits at the size of the others.
  { name: "Polymarket", mark: <PolymarketGlyph size={64} style={{ color: "#1652f0" }} /> },
  { name: "Coinbase", mark: <CoinbaseMark size={64} /> },
  { name: "Options", mark: <DeriveMark size={64} /> },
  { name: "Kalshi", mark: <KalshiMark size={64} /> },
  { name: "Solana", mark: <NetworkMark chain="solana" size={64} /> },
  { name: "Robinhood", mark: <RobinhoodMark size={64} /> },
  { name: "NEAR Intents", mark: <NearIntentsMark size={64} /> },
  { name: "Base", mark: <NetworkMark chain="base" size={64} /> },
  { name: "NEAR", mark: <NearMark size={64} /> },
  { name: "Ethereum", mark: <NetworkMark chain="ethereum" size={64} /> },
];
const HOLD_MS = 2_600;

/** The venues in words, for screen readers: the turning slot itself is hidden from them. */
export const VENUE_NAMES = "Hyperliquid, Polymarket, Coinbase, options, Kalshi, Solana, Robinhood, NEAR Intents, Base, NEAR and Ethereum";

/**
 * The venue in a headline, turning: the next one rises in from below as the last one leaves upward, and the slot
 * eases to the new name's width. The first one simply stands there without motion (or JavaScript). It takes the
 * headline's size. `onTurn` hears each turn, with the slot, for whatever on the page reacts to it.
 */
export function Rotor({ onTurn }: { onTurn?: (slot: HTMLElement) => void }) {
  const [at, setAt] = useState(0);
  const [turned, setTurned] = useState(false);
  const [widths, setWidths] = useState<number[]>([]);
  const sizer = useRef<HTMLSpanElement>(null);
  const slot = useRef<HTMLSpanElement>(null);
  const heard = useRef(onTurn);
  useEffect(() => { heard.current = onTurn; });

  useLayoutEffect(() => {
    const el = sizer.current;
    if (!el) return;
    const measure = () => setWidths([...el.children].map((c) => Math.ceil((c as HTMLElement).getBoundingClientRect().width)));
    measure();
    void document.fonts?.ready.then(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => { setAt((i) => (i + 1) % VENUES.length); setTurned(true); }, HOLD_MS);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { if (turned && slot.current) heard.current?.(slot.current); }, [at, turned]);

  const prev = (at - 1 + VENUES.length) % VENUES.length;
  const item = (i: number) => (
    <span className="rotor-item">
      <span className="rotor-mark">{VENUES[i].mark}</span>
      <span className="rotor-name">{VENUES[i].name}</span>
    </span>
  );
  return (
    <span className="rotor" ref={slot} style={widths[at] ? { width: widths[at] } : undefined} aria-hidden="true">
      <span className="rotor-sizer" ref={sizer}>{VENUES.map((_, i) => <span key={i}>{item(i)}</span>)}</span>
      {turned ? <span key={`out-${at}`} className="rotor-slot is-out">{item(prev)}</span> : null}
      <span key={`in-${at}`} className={`rotor-slot${turned ? " is-in" : ""}`}>{item(at)}</span>
    </span>
  );
}
