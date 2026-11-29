"use client";

import { useEffect, useRef, useState } from "react";

const HOLD_MS = 900;

/**
 * Press and hold to say yes: for money leaving the account, and for what an outside service is told to do. The fill
 * runs the whole track, then it's sent; let go first and nothing is. Space or Enter held down works the same way.
 */
export function HoldButton({ label, onDone }: { label: string; onDone: () => void }) {
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = () => {
    if (timer.current) return;
    setHeld(true);
    timer.current = setTimeout(() => { timer.current = null; setHeld(false); onDone(); }, HOLD_MS);
  };
  const end = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHeld(false);
  };
  // Gone mid-hold (answered somewhere else, or the page changed): nothing is sent.
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const isKey = (k: string) => k === "Enter" || k === " ";
  return (
    <button
      type="button"
      className={`pill pill-ink hold${held ? " is-held" : ""}`}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); start(); }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(e) => { if (!isKey(e.key)) return; e.preventDefault(); if (!e.repeat) start(); }}
      onKeyUp={(e) => { if (isKey(e.key)) { e.preventDefault(); end(); } }}
      onBlur={end}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="hold-fill" aria-hidden="true" />
      <span className="hold-label">{label}</span>
    </button>
  );
}
