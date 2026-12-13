import { unitsToDecimal } from "./format";
import { isListed, moveTitle, type MoveStatus, type MoveView } from "./moves";

export const HISTORY_FILTERS = ["all", "pending", "done", "failed"] as const;
export type HistoryFilter = (typeof HISTORY_FILTERS)[number];
export type HistoryPage = { moves: MoveView[]; next: string | null };
export const HISTORY_PAGE_SIZE = 50;
export const MAX_SEARCH = 120;

export function matchesStatus(status: MoveStatus, filter: HistoryFilter): boolean {
  if (filter === "pending") return status === "running" || status === "waiting";
  return filter === "all" || status === filter;
}

/** Match only information on a public receipt. Never search the private move record. */
export function matchesHistory(m: MoveView, filter: HistoryFilter, query: string): boolean {
  if (!isListed(m) || !matchesStatus(m.status, filter)) return false;
  if (!query) return true;
  return historyFields(m).some((value) => value.includes(query.toLowerCase()));
}

export function historyFields(m: MoveView): string[] {
  const fields = [moveTitle(m), m.id, m.to, m.network, m.near?.address, m.swap?.sell.symbol, m.swap?.buy.symbol,
    m.swap?.sell.chain, m.swap?.buy.chain, unitsToDecimal(BigInt(m.amount6), 6),
    ...m.stops.flatMap((s) => s.links.map((link) => link.href))];
  return fields.filter((v): v is string => !!v).map((v) => v.toLowerCase());
}

/** Merge overlapping pages without letting a delayed response roll a receipt back. */
export function mergeMoves(old: MoveView[], incoming: MoveView[]): MoveView[] {
  const byId = new Map(old.map((m) => [m.id, m]));
  for (const m of incoming) {
    const prev = byId.get(m.id);
    if (!prev || prev.updatedAt <= m.updatedAt) byId.set(m.id, m);
  }
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
}
