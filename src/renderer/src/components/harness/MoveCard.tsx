"use client";

import { useEffect, useState } from "react";
import { useRise } from "@/components/kit/motion";
import { MoveRow } from "@/components/moves/MoveRow";
import { useMovesUIIfAny } from "@/components/moves/MovesUI";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { MoveView } from "@/lib/moves";

const moving = (m: MoveView) => m.status === "running" || m.status === "waiting";

/**
 * A money move an agent started, in its chat: what moved and where it stands, read again until it's through (done, or
 * not, with why). It opens to the move's journey, with each transaction.
 */
export function MoveCard({ id, arriving = false }: { id: string; arriving?: boolean }) {
  const { api } = useBunker();
  // Started while you watched: it settles into place once it's read.
  const ref = useRise<HTMLDivElement>(arriving, { y: 10, scale: 0.98, origin: "0% 0%" });
  const ui = useMovesUIIfAny();
  const [m, setM] = useState<MoveView | null>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const v = (await api<{ move: MoveView }>(`/api/moves/${encodeURIComponent(id)}`)).move;
        if (!live) return;
        setM(v);
        if (moving(v)) t = setTimeout(() => void read(), 4_000);
      } catch {
        if (live) setGone(true);
      }
    };
    void read();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, id]);
  if (gone || !m || m.status === "cancelled") return null;
  return (
    <div ref={ref} className="venue-group move-card">
      <MoveRow m={m} onOpen={() => ui?.open({ kind: "move", id })} />
    </div>
  );
}
