"use client";

import { useState, type ReactNode } from "react";
import { useBunker } from "@/components/providers/BunkerProvider";

/**
 * Groups is still being built: its pages open once the account turns on experimental features, in Settings or here
 * with one press. A friend's link isn't held back by this: joining from it turns them on.
 */
export function ExperimentalGate({ children }: { children: ReactNode }) {
  const b = useBunker();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (b.experimental) return <>{children}</>;
  // The account isn't read yet: nothing, rather than a screen that may be wrong.
  if (b.experimental === null) return null;
  const turnOn = async () => {
    setBusy(true);
    setErr(null);
    try {
      await b.setExperimental(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
      setBusy(false);
    }
  };
  return (
    <div className="page g-join">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="g-join-art" src="/puffs/groups-together.webp" alt="" width={360} height={106} draggable={false} />
      <div className="g-join-head">
        <h1 className="t-title">Groups is still being built</h1>
      </div>
      <button type="button" className="pill pill-ink" disabled={busy} aria-busy={busy || undefined} onClick={() => void turnOn()}>
        {busy ? <span className="spin" aria-hidden /> : null}Turn on experimental features
      </button>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
    </div>
  );
}
