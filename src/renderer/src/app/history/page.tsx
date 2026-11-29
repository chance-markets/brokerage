"use client";

import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { MoveRow } from "@/components/moves/MoveRow";
import { useMovesUI } from "@/components/moves/MovesUI";
import { useBunker } from "@/components/providers/BunkerProvider";
import { isListed } from "@/lib/moves";

/** Every move, newest first. Each opens its journey: where the money went, with the receipts. */
export default function HistoryPage() {
  const b = useBunker();
  const ui = useMovesUI();
  const moves = b.moves.filter(isListed);
  return (
    <div className="page">
      <h1 className="t-title">History</h1>
      {!b.movesReady && !moves.length ? (
        <div className="venue-group" aria-busy="true" aria-label="Reading your history">
          {[0, 1, 2].map((i) => (
            <div key={i} className="row">
              <Skeleton w={32} h={32} r={16} />
              <span className="row-text"><Skeleton w={190} h={16} /><Skeleton w={120} h={13} /></span>
              <Skeleton w={72} h={16} />
            </div>
          ))}
        </div>
      ) : moves.length ? (
        <div className="venue-group">
          {moves.map((m) => <MoveRow key={m.id} m={m} onOpen={() => ui.open({ kind: "move", id: m.id })} />)}
        </div>
      ) : (
        <div className="empty history-empty">
          <Puff who="chief" pose="idle" size={150} />
          <p className="t-line">Deposits, top ups and withdrawals show here, with every step they took.</p>
          <button type="button" className="pill pill-ink" onClick={() => ui.open({ kind: "deposit" })}>Deposit</button>
        </div>
      )}
    </div>
  );
}
