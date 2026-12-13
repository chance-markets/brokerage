"use client";

import { useEffect, useState } from "react";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { MoveRow } from "@/components/moves/MoveRow";
import { useMovesUI } from "@/components/moves/MovesUI";
import { useBunker } from "@/components/providers/BunkerProvider";
import { matchesHistory, MAX_SEARCH, mergeMoves, type HistoryFilter, type HistoryPage } from "@/lib/history";
import type { MoveView } from "@/lib/moves";

const filters: TabOption<HistoryFilter>[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "In progress" },
  { value: "done", label: "Completed" },
  { value: "failed", label: "Stopped" },
];

export default function History() {
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [search, setSearch] = useState("");
  const q = search.trim();
  return (
    <div className="page">
      <h1 className="t-title">History</h1>
      <div className="history-tools">
        <input className="input" type="search" value={search} maxLength={MAX_SEARCH} onChange={(e) => setSearch(e.target.value)}
          aria-label="Search history by market, token, amount, address or transaction" placeholder="Search moves, tokens or addresses" />
        <Tabs<HistoryFilter> value={filter} options={filters} onChange={setFilter} label="Move status" size="sm" />
      </div>
      <Results key={`${filter}:${q}`} filter={filter} q={q} clear={() => { setSearch(""); setFilter("all"); }} />
    </div>
  );
}

function Results({ filter, q, clear }: { filter: HistoryFilter; q: string; clear: () => void }) {
  const { api, status, moves, movesError, refresh } = useBunker();
  const ui = useMovesUI();
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [request, setRequest] = useState<{ before?: string }>({});
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(true);
  const filtered = !!q || filter !== "all";

  useEffect(() => {
    if (status !== "ready") return;
    let live = true;
    const params = new URLSearchParams({ history: filter });
    if (q) params.set("q", q);
    if (request.before) params.set("before", request.before);
    const t = setTimeout(async () => {
      try {
        const result = await api<HistoryPage>(`/api/moves?${params}`);
        if (!live) return;
        if (!Array.isArray(result.moves)) throw new Error("Missing history");
        setPage((old) => ({ moves: mergeMoves(old?.moves ?? [], result.moves), next: result.next ?? null }));
      } catch {
        if (live) setError(true);
      } finally {
        if (live) setBusy(false);
      }
    }, q && !request.before ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [api, status, filter, q, request]);

  // Keep the loaded range live. A new move arriving doesn't shift the next page's cursor.
  useEffect(() => {
    setPage((old) => {
      if (!old) return old;
      const cutoff = old.next ? old.moves.at(-1)?.createdAt ?? 0 : 0;
      const current = moves.filter((m) => m.createdAt >= cutoff || old.moves.some((x) => x.id === m.id));
      return { ...old, moves: mergeMoves(old.moves, current) };
    });
  }, [moves, page?.next]);

  const shown = page?.moves.filter((m) => matchesHistory(m, filter, q)) ?? [];
  const days = new Map<string, MoveView[]>();
  for (const m of shown) {
    const day = new Date(m.createdAt).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(m);
  }
  const load = (before?: string) => { setBusy(true); setError(false); setRequest({ before }); };
  return (
    <>
      {movesError && page ? <p className="history-notice" role="status">Live updates paused. <button className="text-action" type="button" onClick={refresh}>Refresh</button></p> : null}
      {!page && busy ? (
        <div className="venue-group" aria-busy="true" aria-label="Reading your history">
          {[0, 1, 2].map((i) => (
            <div key={i} className="row">
              <Skeleton w={32} h={32} r={16} />
              <span className="row-text"><Skeleton w={190} h={16} /><Skeleton w={120} h={13} /></span>
              <Skeleton w={72} h={16} />
            </div>
          ))}
        </div>
      ) : null}
      {[...days].map(([day, rows]) => (
        <section className="history-day" key={day}>
          <h2 className="t-small">{day}</h2>
          <div className="venue-group">
            {rows.map((m) => <MoveRow key={m.id} m={m} history onOpen={() => ui.open({ kind: "move", id: m.id })} />)}
          </div>
        </section>
      ))}
      {error ? (
        <div role="alert" className="history-notice">
          Couldn&apos;t load {page ? "older moves" : "your history"}.
          <button type="button" className="text-action" onClick={() => load(request.before)}>Try again</button>
        </div>
      ) : page?.next ? (
        <button type="button" className="pill pill-tone history-more" disabled={busy} aria-busy={busy} onClick={() => load(page.next!)}>
          {busy ? "Loading…" : "Show older moves"}
        </button>
      ) : !busy && !shown.length ? (
        <div className="empty history-empty">
          <Puff who="chief" pose="idle" size={130} />
          <p className="t-line" role="status">{filtered ? "No matching moves" : "Nothing here yet"}</p>
          {filtered ? <button type="button" className="pill pill-tone" onClick={clear}>Clear filters</button>
            : <button type="button" className="pill pill-ink" onClick={() => ui.open({ kind: "deposit" })}>Deposit</button>}
        </div>
      ) : null}
    </>
  );
}
