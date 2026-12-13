"use client";

import { useEffect, useState } from "react";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { MoveView } from "@/lib/moves";

/** The feed covers current activity. A receipt can also be opened from any historical page or chat. */
export function useReceipt(id: string | null) {
  const { moves, movesReady, movesError, api, refresh } = useBunker();
  const live = moves.find((m) => m.id === id);
  const [last, setLast] = useState<MoveView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const inFeed = !!live;
  useEffect(() => { if (live) setLast(live); }, [live]);
  useEffect(() => {
    setError(null);
    if (!id || inFeed || (!movesReady && !movesError)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const { move } = await api<{ move: MoveView }>(`/api/moves/${encodeURIComponent(id)}`);
        if (!active) return;
        if (move?.id !== id) throw new Error("Missing receipt");
        setLast(move);
        if (move.status === "running" || move.status === "waiting") timer = setTimeout(read, 4_000);
      } catch {
        if (active) setError("Couldn't load this receipt.");
      }
    };
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, [id, api, inFeed, movesReady, movesError, attempt]);
  return {
    move: live ?? (last?.id === id || !id ? last : null),
    error: inFeed ? movesError : error,
    reload: inFeed ? refresh : () => setAttempt((n) => n + 1),
  };
}
