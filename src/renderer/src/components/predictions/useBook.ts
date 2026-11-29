"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { loadBook, type Book } from "@/lib/pm/data";
import { marketSocket } from "@/lib/pm/socket";

const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

/** How often the book on screen catches up with the socket: live, without redrawing on each of its many changes. */
const PAINT_MS = 120;

/**
 * One outcome's live book: Polymarket's market socket keeps it level by level, and the screen catches up every
 * moment it moves. Until the socket's own book arrives, one read of the book stands in. Shared by the order book and
 * the ticket, so both show the same prices.
 */
export function useBook(tokenId: string | null): Book | null {
  const [book, setBook] = useState<Book | null>(null);
  useEffect(() => {
    setBook(null);
    if (!tokenId) return;
    const sock = marketSocket();
    let stop = false;
    let paint: ReturnType<typeof setTimeout> | undefined;
    loadBook(tokenId).then((b) => { if (!stop && !sock.book(tokenId)) setBook(b); }, () => { /* the socket's book comes anyway */ });
    const off = sock.followBook(tokenId, () => {
      if (paint || !visible()) return;
      paint = setTimeout(() => {
        paint = undefined;
        const b = sock.book(tokenId);
        if (!stop && b) setBook(b);
      }, PAINT_MS);
    });
    // Back on the tab: catch up at once (changes while it was hidden weren't painted).
    const shown = () => { if (visible()) { const b = sock.book(tokenId); if (!stop && b) setBook(b); } };
    document.addEventListener("visibilitychange", shown);
    return () => { stop = true; clearTimeout(paint); off(); document.removeEventListener("visibilitychange", shown); };
  }, [tokenId]);
  return book;
}

const KEY = "bunker:pm:book";
/** The chart row's width (px) from which the book starts open beside the chart, on a desktop terminal. */
const ROOMY = 520;

/**
 * Whether the order book is open beside the chart. Once it's opened or closed, that's remembered on this device;
 * until then it starts open only where the chart has room to share (a wide desktop terminal), and closed elsewhere.
 * That's judged once the market is in (`ready`), when the screen has its final columns.
 */
export function useBookOpen(row: RefObject<HTMLElement | null>, ready: boolean): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(false);
  const judged = useRef(false);
  useEffect(() => {
    if (!ready || judged.current) return;
    judged.current = true;
    let saved: string | null = null;
    try { saved = localStorage.getItem(KEY); } catch {}
    if (saved === "1" || saved === "0") setOpen(saved === "1");
    else setOpen((row.current?.clientWidth ?? 0) >= ROOMY && window.matchMedia("(min-width: 1180px)").matches);
  }, [row, ready]);
  const set = (v: boolean) => { setOpen(v); try { localStorage.setItem(KEY, v ? "1" : "0"); } catch {} };
  return [open, set];
}
