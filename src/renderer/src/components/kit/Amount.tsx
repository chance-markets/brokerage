"use client";

import { useLayoutEffect, useRef, useState } from "react";

/**
 * A money amount that settles digit by digit when it changes: each digit rises a few pixels into place. Only
 * position moves, never opacity, so the number is readable in every frame, including the first.
 */
export function Amount({ value, className }: { value: string; className?: string }) {
  const prev = useRef(value);
  const [run, setRun] = useState(0);
  useLayoutEffect(() => {
    if (prev.current === value) return;
    prev.current = value;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setRun((n) => n + 1);
  }, [value]);
  if (!run) return <span className={className}>{value}</span>;
  const chars = value.split("");
  return (
    <span className={className}>
      <span className="sr-only">{value}</span>
      <span className="digits" aria-hidden key={run}>
        {chars.map((c, i) => (
          <span key={i} className="digit" style={{ animationDelay: `${Math.min(6, chars.length - 1 - i) * -40 + 240}ms` }}>
            {c}
          </span>
        ))}
      </span>
    </span>
  );
}
