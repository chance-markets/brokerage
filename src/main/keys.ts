/**
 * The venues' trading keys, kept here and never in the window: the random keys an account registers with Hyperliquid
 * (its agent) and Derive (its Options key), which can trade but never withdraw. They're made here, sealed by the
 * system keychain on disk, and used here: the window asks for a key's address and a signature, never the key.
 *
 * Each key signs only what its venue takes: a Hyperliquid key, Hyperliquid's L1 actions (domain "Exchange", chain 1337);
 * a Derive key, Derive's actions (domain "Matching" on its contract) and the time it logs in with. So a window that
 * went wrong still can't use a key for anything but trading on that one venue. Signing out forgets them all.
 */
import { ipcMain } from "electron";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { seal, store, unseal } from "./store";

export type Venue = "hl" | "dv";

const VENUES = new Set<Venue>(["hl", "dv"]);
const ZERO = "0x0000000000000000000000000000000000000000";

/** What each venue's key may sign: its EIP-712 domain and type, as the venue defines them. */
const DOMAINS: Record<Venue, { name: string; version?: string; chainId: number; verifyingContract: string; primaryType: string }> = {
  hl: { name: "Exchange", version: "1", chainId: 1337, verifyingContract: ZERO, primaryType: "Agent" },
  dv: { name: "Matching", version: "1.0", chainId: 1, verifyingContract: "0xeb8d770ec18db98db922e9d83260a585b9f0dead", primaryType: "Action" },
};

/** Where the system can't seal a key, it lasts until the app quits. */
const inMemory = new Map<string, Hex>();

const idOf = (venue: unknown, slot: unknown): string | null =>
  typeof venue === "string" && VENUES.has(venue as Venue) && typeof slot === "string" && /^[A-Za-z0-9:_-]{1,100}$/.test(slot) ? `${venue}:${slot}` : null;

function keyOf(id: string): Hex | null {
  const rec = store.get().tradeKeys?.[id];
  if (!rec) return null;
  const key = (unseal(rec.key) ?? inMemory.get(id) ?? null) as Hex | null;
  if (!key) return null;
  try {
    return privateKeyToAccount(key).address.toLowerCase() === rec.address ? key : null;
  } catch {
    return null;
  }
}

function keep(id: string, key: Hex, expiry: number): { address: string; expiry: number } {
  const address = privateKeyToAccount(key).address.toLowerCase();
  const sealed = seal(key);
  if (sealed) inMemory.delete(id);
  else inMemory.set(id, key);
  store.set({ tradeKeys: { ...store.get().tradeKeys, [id]: { key: sealed ?? "", address, expiry } } });
  return { address, expiry };
}

const expiryIn = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1e14 ? Math.floor(v) : null);

/** Big numbers cross the bridge as { $big: "…" }: put them back. */
function revive(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Object.keys(o).length === 1 && typeof o.$big === "string" && /^-?\d{1,80}$/.test(o.$big)) return BigInt(o.$big);
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, revive(x)]));
  }
  return v;
}

/** Why a typed message isn't one this venue's key signs, or null when it is. */
export function refusal(venue: Venue, typed: unknown): string | null {
  const t = (typed && typeof typed === "object" ? typed : {}) as Record<string, unknown>;
  const d = (t.domain && typeof t.domain === "object" ? t.domain : {}) as Record<string, unknown>;
  const want = DOMAINS[venue];
  if (d.name !== want.name) return "That isn't something this trading key signs.";
  if (want.version && d.version !== want.version) return "That isn't something this trading key signs.";
  if (Number(d.chainId) !== want.chainId) return "That's for another network.";
  if (String(d.verifyingContract ?? "").toLowerCase() !== want.verifyingContract) return "That's for another contract.";
  if (t.primaryType !== want.primaryType) return "That isn't something this trading key signs.";
  if (!t.types || typeof t.types !== "object" || !t.message || typeof t.message !== "object") return "That isn't a message to sign.";
  return null;
}

/** The keys this computer holds: made, read, used and forgotten here. */
export const tradeKeys = {
  /** A fresh key for the slot, replacing any there: its address and expiry. */
  create(venue: Venue, slot: string, expiry: number): { address: string; expiry: number } {
    const id = idOf(venue, slot);
    const e = expiryIn(expiry);
    if (!id || !e) throw new Error("That trading key can't be made.");
    return keep(id, generatePrivateKey(), e);
  },
  /** A key the window held before keys moved here, taken over once (the window forgets its copy). */
  adopt(venue: Venue, slot: string, key: string, expiry: number): { address: string; expiry: number } | null {
    const id = idOf(venue, slot);
    const e = expiryIn(expiry);
    if (!id || !e || typeof key !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(key)) return null;
    if (keyOf(id)) return tradeKeys.load(venue, slot);
    return keep(id, key as Hex, e);
  },
  load(venue: Venue, slot: string): { address: string; expiry: number } | null {
    const id = idOf(venue, slot);
    if (!id || !keyOf(id)) return null;
    const rec = store.get().tradeKeys![id];
    return { address: rec.address, expiry: rec.expiry };
  },
  async signTypedData(venue: Venue, slot: string, typed: unknown): Promise<string> {
    const id = idOf(venue, slot);
    const key = id ? keyOf(id) : null;
    if (!key) throw new Error("This computer's trading key is gone. Turn trading on again.");
    const t = revive(typed) as Parameters<ReturnType<typeof privateKeyToAccount>["signTypedData"]>[0];
    const no = refusal(venue, t);
    if (no) throw new Error(no);
    return privateKeyToAccount(key).signTypedData(t);
  },
  /** Derive's log-in: the time, in milliseconds, and nothing else. */
  async signLogin(venue: Venue, slot: string, message: unknown): Promise<string> {
    const id = idOf(venue, slot);
    const key = id ? keyOf(id) : null;
    if (!key) throw new Error("This computer's trading key is gone. Turn trading on again.");
    if (venue !== "dv" || typeof message !== "string" || !/^\d{12,14}$/.test(message)) throw new Error("That isn't something this trading key signs.");
    return privateKeyToAccount(key).signMessage({ message });
  },
  forget(venue: Venue, slot: string): void {
    const id = idOf(venue, slot);
    if (!id) return;
    inMemory.delete(id);
    const { [id]: _gone, ...rest } = store.get().tradeKeys ?? {};
    store.set({ tradeKeys: rest });
  },
  /** Signing out: every key goes. */
  forgetAll(): void {
    inMemory.clear();
    store.set({ tradeKeys: {} });
  },
};

type Out<T> = { ok: true; data: T } | { ok: false; error: string; status: number };
async function settle<T>(fn: () => T | Promise<T>): Promise<Out<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "The trading key couldn't do that.", status: 400 };
  }
}

export function keyHandlers(): void {
  ipcMain.handle("keys.create", (_e, venue: Venue, slot: string, expiry: number) => settle(() => tradeKeys.create(venue, slot, expiry)));
  ipcMain.handle("keys.adopt", (_e, venue: Venue, slot: string, key: string, expiry: number) => settle(() => tradeKeys.adopt(venue, slot, key, expiry)));
  ipcMain.handle("keys.load", (_e, venue: Venue, slot: string) => settle(() => tradeKeys.load(venue, slot)));
  ipcMain.handle("keys.signTypedData", (_e, venue: Venue, slot: string, typed: unknown) => settle(() => tradeKeys.signTypedData(venue, slot, typed)));
  ipcMain.handle("keys.signLogin", (_e, venue: Venue, slot: string, message: string) => settle(() => tradeKeys.signLogin(venue, slot, message)));
  ipcMain.handle("keys.forget", (_e, venue: Venue, slot: string) => settle(() => tradeKeys.forget(venue, slot)));
}
