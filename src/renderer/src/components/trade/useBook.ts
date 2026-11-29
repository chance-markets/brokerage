"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { usePerps } from "@/components/providers/PerpsProvider";
import type { BookGroup, PerpBook } from "@/lib/hl/types";

/**
 * A market's order book, live off the socket (the whole book on every change), or null until its first snapshot of
 * this grouping.
 */
export function usePerpBook(coin: string | null, group: BookGroup | null): PerpBook | null {
  const { subscribeBook } = usePerps();
  const [book, setBook] = useState<{ key: string; b: PerpBook } | null>(null);
  const key = `${coin}:${group?.nSigFigs ?? ""}:${group?.mantissa ?? ""}`;
  useEffect(() => {
    setBook(null);
    if (!coin) return;
    return subscribeBook(coin, (b) => setBook({ key, b }), group);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return book?.key === key && book.b.coin === coin ? book.b : null;
}

/** One way the book can group its prices: the price step, and what Hyperliquid needs to group by it (none: as is). */
export interface BookStep { step: number; group: BookGroup | null }

/**
 * The steps a market's book can be grouped by, finest first, as Hyperliquid offers them: the market's own tick, then
 * 2x and 5x of the fifth significant figure, then the fourth, third and second (BTC near 81,000: 1, 2, 5, 10, 100,
 * 1000). Only steps coarser than the tick are offered. They follow the price's size, not every move of it.
 */
export function bookSteps(px: number, szDecimals: number): BookStep[] {
  if (!(px > 0)) return [];
  const mag = Math.floor(Math.log10(px));
  const sig = (k: number) => Number((10 ** (mag - k + 1)).toPrecision(1));
  // Hyperliquid's tick: at most five significant figures, and at most 6 - szDecimals decimals.
  const tick = Math.max(Number((10 ** -(6 - szDecimals)).toPrecision(1)), sig(5));
  const all: BookStep[] = [
    { step: tick, group: null },
    { step: sig(5) * 2, group: { nSigFigs: 5, mantissa: 2 } },
    { step: sig(5) * 5, group: { nSigFigs: 5, mantissa: 5 } },
    { step: sig(4), group: { nSigFigs: 4 } },
    { step: sig(3), group: { nSigFigs: 3 } },
    { step: sig(2), group: { nSigFigs: 2 } },
  ];
  const out: BookStep[] = [];
  for (const s of all) if (s === all[0] || (s.step > tick * (1 + 1e-9) && !out.some((o) => Math.abs(o.step - s.step) <= s.step * 1e-9))) out.push(s);
  return out;
}

/** A step as the book's picker shows it: "0.001", "5", "1000". */
export const stepLabel = (step: number) => step.toLocaleString("en-US", { maximumFractionDigits: Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)), useGrouping: false });

const UNIT_KEY = "bunker:perps:book-unit";
/** What the book counts sizes in: dollars, or the market's own units. Remembered on this device. */
export function useBookUnit(): ["usd" | "coin", (v: "usd" | "coin") => void] {
  const [unit, setUnit] = useState<"usd" | "coin">("usd");
  useEffect(() => {
    try { if (localStorage.getItem(UNIT_KEY) === "coin") setUnit("coin"); } catch {}
  }, []);
  const set = (v: "usd" | "coin") => { setUnit(v); try { localStorage.setItem(UNIT_KEY, v); } catch {} };
  return [unit, set];
}

const KEY = "bunker:perps:book";
/** The chart row's width (px) from which the book starts open beside the chart, on a desktop terminal. */
const ROOMY = 520;

/**
 * Whether the order book is open beside the chart (or Options' chain, remembered under its own `key`). Once it's opened
 * or closed, that's remembered on this device; until then it starts open only where the chart has room to share (a wide
 * desktop terminal), and closed elsewhere. That's judged once a market is in (`ready`), when the terminal has its final
 * columns.
 */
export function useBookOpen(row: RefObject<HTMLElement | null>, ready: boolean, key: string = KEY): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(false);
  const judged = useRef(false);
  useEffect(() => {
    if (!ready || judged.current) return;
    judged.current = true;
    let saved: string | null = null;
    try { saved = localStorage.getItem(key); } catch {}
    if (saved === "1" || saved === "0") setOpen(saved === "1");
    else setOpen((row.current?.clientWidth ?? 0) >= ROOMY && window.matchMedia("(min-width: 1180px)").matches);
  }, [row, ready, key]);
  const set = (v: boolean) => { setOpen(v); try { localStorage.setItem(key, v ? "1" : "0"); } catch {} };
  return [open, set];
}
