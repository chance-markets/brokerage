/**
 * A browser's trading keys for apps and venues (Papertrade, Options): random keys an account registers for a while,
 * which can trade but never withdraw. Kept in IndexedDB, encrypted under a non-extractable AES-GCM key, as the
 * Hyperliquid trading key is; that stops a key being copied out of storage files (not in-page code).
 */
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { Hex } from "viem";

const STORE = "kv";
const NO_STORAGE = "Trading can't stay on in this browser. Leave private browsing or try another browser.";

interface Stored { iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer; address: string; expiry: number }
export interface StoredKey { account: PrivateKeyAccount; expiry: number }

export function keyStore(name: string) {
  let db: Promise<IDBDatabase> | null = null;
  const idb = (): Promise<IDBDatabase> => {
    db ??= new Promise<IDBDatabase>((res, rej) => {
      if (typeof indexedDB === "undefined") return rej(new Error(NO_STORAGE));
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => {
        r.result.onversionchange = () => { r.result.close(); db = null; };
        res(r.result);
      };
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error(NO_STORAGE));
    }).catch((e) => { db = null; throw e; });
    return db;
  };
  const kv = async <T,>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> => {
    const d = await idb();
    return new Promise<T>((res, rej) => {
      const t = d.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => res(req.result as T);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error ?? new Error(NO_STORAGE));
    });
  };
  let wrapping: Promise<CryptoKey> | null = null;
  const wrapKey = (): Promise<CryptoKey> => {
    wrapping ??= (async () => {
      const k = await kv<CryptoKey | undefined>("readonly", (s) => s.get("wrap"));
      if (k) return k;
      const nk = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      await kv("readwrite", (s) => s.put(nk, "wrap"));
      return nk;
    })().catch((e) => { wrapping = null; throw e; });
    return wrapping;
  };

  return {
    /** The key kept under `slot`, if there is one and it decrypts to the address it was saved with. */
    async load(slot: string): Promise<StoredKey | null> {
      try {
        const rec = await kv<Stored | undefined>("readonly", (s) => s.get(slot));
        if (!rec) return null;
        const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv }, await wrapKey(), rec.ct);
        const account = privateKeyToAccount(new TextDecoder().decode(pt) as Hex);
        return account.address.toLowerCase() === rec.address.toLowerCase() ? { account, expiry: rec.expiry } : null;
      } catch {
        return null;
      }
    },
    async save(slot: string, key: Hex, expiry: number): Promise<void> {
      try {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await wrapKey(), new TextEncoder().encode(key));
        await kv("readwrite", (s) => s.put({ iv, ct, address: privateKeyToAccount(key).address.toLowerCase(), expiry } satisfies Stored, slot));
      } catch {
        throw new Error(NO_STORAGE);
      }
    },
  };
}
