import { mergeMoves } from "./history";
import type { MoveView } from "./moves";
import { sideLabel } from "./spot";

export type ReadAccount = <T>(path: string) => Promise<T>;
type Notice = { who: "chief"; pose: "cheer" | "oops"; title: string; body: string };
export type Activity = {
  balance6: bigint | null;
  balanceError: string | null;
  moves: MoveView[];
  movesReady: boolean;
  movesError: string | null;
};

const watching = (m: MoveView) => m.status === "running" || m.status === "waiting";
const fast = (m: MoveView) => watching(m) && (!m.awaitingWallet || Date.now() - m.createdAt < 30 * 60_000);

function completion(m: MoveView): Pick<Notice, "title" | "body"> {
  switch (m.kind) {
    case "deposit": case "sldeposit": case "nideposit":
      return { title: "Deposited", body: "It's in your balance." };
    case "withdraw": case "pmwithdraw": case "ptwithdraw": case "dvwithdraw": case "ocwithdraw":
      return { title: "Withdrawn", body: "It's back in your balance." };
    case "topup": return { title: "Topped up", body: "It's in your Hyperliquid account." };
    case "pmdeposit": return { title: "Added", body: "It's in your Polymarket account." };
    case "ptdeposit": return { title: "Added", body: "It's in your Papertrade account." };
    case "dvdeposit": return { title: "Added", body: "It's in your options account." };
    case "ocdeposit": return { title: "Added", body: "It's in Spot." };
    case "ocswap": case "solswap": {
      const where = m.swap?.buy.usd ? "your balance" : "Spot";
      return { title: m.swap?.sell.usd ? "Bought" : "Sold", body: m.swap?.buy.amount ? `${sideLabel(m.swap.buy.amount, m.swap.buy)} is in ${where}.` : `It's in ${where}.` };
    }
    case "nisend":
      if (m.dest?.back) return { title: "Back in your balance", body: m.note ?? "It couldn't be delivered, so it came back." };
      return { title: "Sent", body: m.dest?.amount ? `${m.dest.amount} ${m.dest.symbol} arrived on ${m.dest.chainName}.` : "It arrived." };
    case "solsend": case "send": return { title: "Sent", body: "It arrived." };
  }
}

/** At most one read and one timer per resource. A refresh during a read supersedes its answer
 * and requests a single follow-up, including when a write finished while the read was in flight. */
export function poll<T>(read: () => Promise<T>, accept: (v: T) => void, fail: () => void, delay: () => number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false, enabled = false, again = false;
  const refresh = async () => {
    if (!enabled) return;
    clearTimeout(timer);
    if (running) { again = true; return; }
    running = true;
    try {
      const data = await read();
      if (enabled && !again) accept(data);
    } catch {
      if (enabled && !again) fail();
    } finally {
      running = false;
      if (enabled) {
        if (again) { again = false; void refresh(); }
        else timer = setTimeout(refresh, delay());
      }
    }
  };
  return {
    refresh,
    enable(on: boolean) {
      enabled = on;
      if (on) void refresh();
      else { clearTimeout(timer); again = false; }
    },
  };
}

/** One instance per signed-in account. Transport, window lifecycle and notifications belong to the host. */
export function accountActivity(api: ReadAccount, notify: (notice: Notice) => void, initial: bigint | null) {
  let state: Activity = { balance6: initial, balanceError: null, moves: [], movesReady: false, movesError: null };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<Activity>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  let fresh = false;
  const balance = poll(
    async () => {
      const result = await api<{ balance6: string | null }>(fresh ? "/api/balance?fresh=1" : "/api/balance");
      if (typeof result.balance6 !== "string" || !/^\d+$/.test(result.balance6)) throw new Error("Missing balance");
      return BigInt(result.balance6);
    },
    (balance6) => { fresh = false; update({ balance6, balanceError: null }); },
    () => update({ balanceError: "Couldn't refresh your balance." }),
    () => state.balanceError ? 5_000 : 15_000,
  );
  const refreshBalance = () => { fresh = true; void balance.refresh(); };
  const feed = poll(
    async () => {
      const { moves } = await api<{ moves: MoveView[] }>("/api/moves");
      if (!Array.isArray(moves)) throw new Error("Missing activity");
      // A long-running move can finish outside the recent page. Get its final receipt once.
      const ids = new Set(moves.map((m) => m.id));
      const missing = state.moves.filter((m) => (watching(m) || m.retryable) && !ids.has(m.id));
      let incomplete = false;
      const final = await Promise.all(missing.map(async (m) => {
        try {
          const result = await api<{ move: MoveView }>(`/api/moves/${encodeURIComponent(m.id)}`);
          if (result.move?.id === m.id) return result.move;
        } catch { /* Retain the last receipt and retry on the next poll. */ }
        incomplete = true;
        return m;
      }));
      return { rows: mergeMoves(moves, final), incomplete };
    },
    ({ rows, incomplete }) => {
      const previous = new Map(state.moves.map((m) => [m.id, m]));
      const moves = rows.map((row) => {
        const old = previous.get(row.id);
        return old && old.updatedAt > row.updatedAt ? old : row;
      });
      let settled = false;
      for (const m of moves) {
        const old = previous.get(m.id);
        if (!old || old.status === m.status) continue;
        if (m.status === "done") {
          notify({ who: "chief", pose: "cheer", ...completion(m) });
          settled = true;
        } else if (m.status === "failed") {
          notify({ who: "chief", pose: "oops", title: "A move stopped", body: m.note ?? "Open History to see where it is." });
          settled = true;
        }
      }
      update({ moves, movesReady: true, movesError: incomplete ? "Couldn’t refresh every receipt." : null });
      if (settled) refreshBalance();
    },
    () => update({ movesError: "Couldn't refresh your activity." }),
    () => state.moves.some(fast) ? 3_000 : state.movesError ? 5_000 : 20_000,
  );
  function refresh() { refreshBalance(); void feed.refresh(); }
  return {
    snapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    enable(on: boolean) { balance.enable(on); feed.enable(on); },
    refresh,
    track(m: MoveView) {
      update({ moves: mergeMoves(state.moves, [m]) });
      refresh();
    },
  };
}
