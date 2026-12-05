/**
 * The desktop's own version (the UI sync never writes it): the venues' trading keys live in the app's main process,
 * sealed by the system keychain, and never in this window. A key here is its address and a way to ask the main
 * process for a signature, which it gives only for that key's own venue.
 *
 * Keys this window kept in IndexedDB before (encrypted under a non-extractable AES-GCM key, as on the web) are handed
 * to the main process the first time they're looked for, and their copy here is deleted.
 */
import { toAccount, type PrivateKeyAccount } from "viem/accounts";
import { getAddress, type Hex } from "viem";
import type { TradeVenue } from "@shared/ipc";

export interface StoredKey { account: PrivateKeyAccount; expiry: number }

const NO_KEYS = "This computer couldn't keep a trading key. Restart the app and try again.";

/** Big numbers cross the bridge as { $big: "…" } (the main process puts them back). */
function toWire(v: unknown): unknown {
  if (typeof v === "bigint") return { $big: v.toString() };
  if (Array.isArray(v)) return v.map(toWire);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toWire(x)]));
  return v;
}

/**
 * A key kept by the main process, as the venues' code uses one: its address, and signing that the main process does.
 * viem's own account shape, so the venues' clients take it as they take a local key.
 */
export function remoteAccount(venue: TradeVenue, slot: string, address: string): PrivateKeyAccount {
  const keys = window.brokerage.keys;
  const account = toAccount({
    address: getAddress(address),
    async signMessage({ message }) {
      if (typeof message !== "string") throw new Error("That isn't something this trading key signs.");
      return (await keys.signLogin(venue, slot, message)) as Hex;
    },
    async signTypedData(typed) {
      return (await keys.signTypedData(venue, slot, toWire(typed))) as Hex;
    },
    async signTransaction() {
      throw new Error("This trading key doesn't sign transactions.");
    },
  });
  // It signs what a local key signs for its venue (messages and typed data); nothing here asks it for more.
  return account as unknown as PrivateKeyAccount;
}

/* ── keys from before: IndexedDB in this window, read once and handed over ── */

interface Legacy { iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer; address: string; expiry?: number; validUntil?: number }

const exists = async (db: string) => {
  try {
    return (await indexedDB.databases()).some((d) => d.name === db);
  } catch {
    return false;
  }
};

function open(db: string): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(db, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error("blocked"));
  });
}

function kv<T>(d: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((res, rej) => {
    const t = d.transaction("kv", mode);
    const req = fn(t.objectStore("kv"));
    t.oncomplete = () => res(req.result as T);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

/** The key this window kept under `slot` of `db`, if any: handed to the main process, then deleted here. */
async function handOver(venue: TradeVenue, db: string, slot: string): Promise<StoredKey | null> {
  if (typeof indexedDB === "undefined" || !(await exists(db))) return null;
  let d: IDBDatabase | null = null;
  try {
    d = await open(db);
    const rec = await kv<Legacy | undefined>(d, "readonly", (s) => s.get(slot));
    if (!rec) return null;
    const wrap = await kv<CryptoKey | undefined>(d, "readonly", (s) => s.get("wrap"));
    if (!wrap) return null;
    const key = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv }, wrap, rec.ct));
    const expiry = rec.expiry ?? rec.validUntil ?? 0;
    const kept = await window.brokerage.keys.adopt(venue, slot, key, expiry);
    if (!kept || kept.address !== rec.address.toLowerCase()) return null;
    await kv(d, "readwrite", (s) => s.delete(slot));
    return { account: remoteAccount(venue, slot, kept.address), expiry: kept.expiry };
  } catch {
    return null;
  } finally {
    d?.close();
  }
}

/* ── the store ── */

/** The venue a store's keys are for, by the name the web gives it. */
const VENUE_OF: Record<string, TradeVenue> = { "bunker-dv": "dv", "bunker-hl": "hl" };

export function keyStore(name: string) {
  const venue = VENUE_OF[name];
  const keys = () => {
    if (!venue) throw new Error(NO_KEYS);
    return window.brokerage.keys;
  };
  return {
    /** The key kept under `slot`, if there is one (one this window kept before is handed over first). */
    async load(slot: string): Promise<StoredKey | null> {
      try {
        const k = await keys().load(venue, slot);
        if (k) return { account: remoteAccount(venue, slot, k.address), expiry: k.expiry };
        return await handOver(venue, name, slot);
      } catch {
        return null;
      }
    },
    /** A fresh key under `slot`, made by the main process. */
    async create(slot: string, expiry: number): Promise<StoredKey> {
      const k = await keys().create(venue, slot, expiry).catch(() => { throw new Error(NO_KEYS); });
      return { account: remoteAccount(venue, slot, k.address), expiry: k.expiry };
    },
    /** A key made in this window: handed straight to the main process (nothing here makes one any more). */
    async save(slot: string, key: Hex, expiry: number): Promise<void> {
      const k = await keys().adopt(venue, slot, key, expiry).catch(() => null);
      if (!k) throw new Error(NO_KEYS);
    },
    async forget(slot: string): Promise<void> {
      await keys().forget(venue, slot).catch(() => undefined);
    },
  };
}
