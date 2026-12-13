"use client";

import { useRise } from "@/components/kit/motion";
import { MoveRow } from "@/components/moves/MoveRow";
import { useMovesUIIfAny } from "@/components/moves/MovesUI";
import { useReceipt } from "@/components/moves/useReceipt";

/**
 * A money move an agent started, in its chat: what moved and where it stands, read again until it's through (done, or
 * not, with why). It opens to the move's journey, with each transaction.
 */
export function MoveCard({ id, arriving = false }: { id: string; arriving?: boolean }) {
  const { move: m, error, reload } = useReceipt(id);
  // Started while you watched: it settles into place once it's read.
  const ref = useRise<HTMLDivElement>(arriving, { y: 10, scale: 0.98, origin: "0% 0%" });
  const ui = useMovesUIIfAny();
  if (!m && error) return <button type="button" className="text-action" onClick={reload}>Try loading the receipt again</button>;
  if (!m || m.status === "cancelled") return null;
  return (
    <div ref={ref} className="venue-group move-card">
      <MoveRow m={m} onOpen={() => ui?.open({ kind: "move", id })} />
    </div>
  );
}
