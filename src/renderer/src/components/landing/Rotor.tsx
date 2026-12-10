"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CoinbaseMark, DeriveMark, HyperliquidMark, KalshiMark, NearIntentsMark, NearMark, NetworkMark, PolymarketGlyph, RobinhoodMark } from "@/components/kit/Marks";

/** One name the rotor turns through, with its own mark. */
export interface RotorItem { name: string; mark: ReactNode }

/** What the team trades on, each with its own mark, in the order the headline turns through them. */
const VENUES: RotorItem[] = [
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
 * headline's size. `onTurn` hears each turn, with the slot, for whatever on the page reacts to it. `items` turns
 * through other names than the venues (the desktop app's page turns through the AIs); keep it the same list.
 */
export function Rotor({ onTurn, items = VENUES }: { onTurn?: (slot: HTMLElement) => void; items?: RotorItem[] }) {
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
  const count = items.length;
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => { setAt((i) => (i + 1) % count); setTurned(true); }, HOLD_MS);
    return () => clearInterval(t);
  }, [count]);
  useEffect(() => { if (turned && slot.current) heard.current?.(slot.current); }, [at, turned]);

  const prev = (at - 1 + count) % count;
  const item = (i: number) => (
    <span className="rotor-item">
      <span className="rotor-mark">{items[i].mark}</span>
      <span className="rotor-name">{items[i].name}</span>
    </span>
  );
  return (
    <span className="rotor" ref={slot} style={widths[at] ? { width: widths[at] } : undefined} aria-hidden="true">
      <span className="rotor-sizer" ref={sizer}>{items.map((_, i) => <span key={i}>{item(i)}</span>)}</span>
      {turned ? <span key={`out-${at}`} className="rotor-slot is-out">{item(prev)}</span> : null}
      <span key={`in-${at}`} className={`rotor-slot${turned ? " is-in" : ""}`}>{item(at)}</span>
    </span>
  );
}
