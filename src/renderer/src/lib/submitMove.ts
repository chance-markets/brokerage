import type { MoveView, Network } from "./moves";
import type { OcChain } from "./oc";

/** External wallet signatures stay with the wallet. These are the starts Brokerage performs. */
export type MoveOrder = { amount: string; maxDebit6?: string } & (
  | { kind: "topup" | "withdraw" | "pmdeposit" | "pmwithdraw" | "ptdeposit" | "ptwithdraw" | "dvdeposit" | "dvwithdraw" }
  | { kind: "solsend"; to: string }
  | { kind: "chancesend"; username: string; recipientKey: string; maxDebit6: string }
  | { kind: "send"; to: string; network: Network }
  | { kind: "nisend"; asset: string; to: string }
  | { kind: "nideposit"; asset: string; refund?: string }
  | { kind: "spot"; chain: OcChain; side: "buy" | "sell"; token: string; slippage: number; least: string }
);
type Api = <T>(path: string, init?: { body: unknown }) => Promise<T>;

const uncertain = () => new Error("Couldn't confirm this move. Check History. Trying the same details again will check for an existing receipt first.");

/** A retry may have a refreshed quote. Check the original intent before sending any new terms.
 * Store only an opaque ID and a hash in this tab, never an address, trade or amount. */
function intent(wallet: string, order: MoveOrder) {
  const identity = Object.entries(order).filter(([k, v]) => v !== undefined && !["maxDebit6", "slippage", "least"].includes(k)).sort();
  return JSON.stringify([wallet, identity]);
}

async function storageKey(identity: string) {
  const bytes = new TextEncoder().encode(identity);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "brokerage:pending:" + Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("");
}

export function moveSubmitter(api: Api) {
  const pending = new Map<string, string>();
  const sending = new Map<string, Promise<MoveView>>();
  const remember = (key: string, id: string | null) => {
    if (id) pending.set(key, id);
    else pending.delete(key);
    try {
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
    } catch { /* In-memory retries still work when storage is disabled. */ }
  };
  async function send(key: string, wallet: string, order: MoveOrder): Promise<MoveView> {
    let id = pending.get(key);
    try { id ??= sessionStorage.getItem(key) ?? undefined; } catch { /* storage disabled */ }
    if (id) {
      // A lookup is read-only. A timeout or an old server without lookup support never authorizes a second POST.
      const prior = await api<{ move: MoveView | null }>(`/api/moves?requestId=${encodeURIComponent(id)}`).catch(() => null);
      if (!prior || (prior.move !== null && !prior.move?.id)) throw uncertain();
      if (prior.move) {
        remember(key, null);
        return prior.move;
      }
    }
    id ??= crypto.randomUUID();
    remember(key, id);
    try {
      const result = await api<{ move: MoveView }>("/api/moves", { body: { ...order, wallet, requestId: id } });
      if (!result?.move?.id) throw uncertain();
      remember(key, null);
      return result.move;
    } catch (e) {
      const status = (e as { status?: number } | null)?.status;
      if (status && status >= 400 && status < 500 && status !== 408) {
        if (status === 400) remember(key, null);
        throw e;
      }
      throw uncertain();
    }
  }
  return async (wallet: string | null, order: MoveOrder) => {
    if (!wallet) throw new Error("Wait for your account to finish loading.");
    const key = intent(wallet, order);
    const active = sending.get(key);
    if (active) return active;
    const task = storageKey(key).then((hash) => send(hash, wallet, order)).finally(() => sending.delete(key));
    sending.set(key, task);
    return task;
  };
}
