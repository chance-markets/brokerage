"use client";

import { useRef, useState, type PointerEvent } from "react";

/** Press and hold to say yes: for money leaving the account. The fill runs the whole track, then it's sent. */
export function HoldButton({ label, onDone }: { label: string; onDone: () => void }) {
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = (e: PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setHeld(true);
    timer.current = setTimeout(() => { setHeld(false); onDone(); }, 900);
  };
  const end = () => { setHeld(false); if (timer.current) clearTimeout(timer.current); };
  return (
    <button
      type="button"
      className={`pill pill-ink hold${held ? " is-held" : ""}`}
      onPointerDown={start}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onDone(); } }}
    >
      <span className="hold-fill" aria-hidden="true" />
      <span className="hold-label">{label}</span>
    </button>
  );
}

