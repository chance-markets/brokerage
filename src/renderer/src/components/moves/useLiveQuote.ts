"use client";

import { useEffect, useState } from "react";
import { ApiError, useBunker } from "@/components/providers/BunkerProvider";

type Answer<T> = { key: string; quote: T | null; error: string | null; kind?: string };

/** The serialized order is both the dependency and the payload. A render with new inputs cannot submit
 * yesterday's price while an effect is still waiting to run. Only read-only quotes refresh automatically. */
export function useLiveQuote<T>(path: string, order: object | null, interval = 30_000) {
  const { api, status } = useBunker();
  const key = order && status === "ready" ? JSON.stringify(order) : null;
  const [answer, setAnswer] = useState<Answer<T> | null>(null);
  useEffect(() => {
    setAnswer(null);
    if (!key) return;
    let live = true;
    const read = async () => {
      try {
        const quote = await api<T>(path, { body: JSON.parse(key) });
        if (!live) return;
        setAnswer({ key, quote, error: null });
        timer = setTimeout(read, interval);
      } catch (e) {
        if (!live) return;
        const kind = e instanceof ApiError ? e.kind : undefined;
        setAnswer({ key, quote: null, error: e instanceof Error ? e.message : "Couldn't price this.", kind });
        if (!(e instanceof ApiError) || !e.status || e.status >= 500 || e.status === 429 || kind === "unavailable") {
          timer = setTimeout(read, 10_000);
        }
      }
    };
    let timer = setTimeout(read, 450);
    return () => { live = false; clearTimeout(timer); };
  }, [api, path, key, interval]);

  const result = answer?.key === key ? answer : null;
  const error = result?.error ?? null;
  const blocked = !error ? null : result?.kind === "unavailable" ? "Not available right now"
    : result?.kind === "address" ? "Check the address" : result?.kind === "amount" ? "Change the amount" : "Try again in a moment";
  return { quote: result?.quote ?? null, error, kind: result?.kind, blocked, loading: !!key && !result };
}
