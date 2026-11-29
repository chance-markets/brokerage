/**
 * This browser's trading key: a random secp256k1 key the trading account approves as a named Hyperliquid agent. It
 * signs orders, cancels and leverage changes; Hyperliquid never lets an agent withdraw. Kept in IndexedDB, encrypted
 * under a non-extractable AES-GCM key, which stops it being copied out of storage files (not in-page code).
 *
 * The approval itself is signed by the trading account on the server (POST /api/hl/agent): the browser only names
 * its key's public address and expiry, never handles the account's signature.
 */
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { Hex } from "viem";
import { info } from "./data";
import type { Address } from "./types";

/** Matches the server's name: a new approval replaces the last, and sign-out revokes by it. */
export const AGENT_NAME = "bunker";
const DAY = 86_400_000;
export const AGENT_DAYS = 30;
const RENEW_BEFORE = 2 * DAY;
const ZERO: Address = "0x0000000000000000000000000000000000000000";

/* ── Storage ──────────────────────────────────────────────── */

interface Stored { iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer; address: Address; validUntil: number }
const DB = "bunker-hl";
const STORE = "kv";
const NO_STORAGE = "Trading can't stay on in this browser. Leave private browsing or try another browser.";

let db: Promise<IDBDatabase> | null = null;
function idb(): Promise<IDBDatabase> {
  db ??= new Promise<IDBDatabase>((res, rej) => {
    if (typeof indexedDB === "undefined") return rej(new Error(NO_STORAGE));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); db = null; };
      res(r.result);
    };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error(NO_STORAGE));
  }).catch((e) => { db = null; throw e; });
  return db;
}
async function kv<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await idb();
  return new Promise<T>((res, rej) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => res(req.result as T);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error ?? new Error(NO_STORAGE));
  });
}
let wrapping: Promise<CryptoKey> | null = null;
function wrapKey(): Promise<CryptoKey> {
  wrapping ??= (async () => {
    const k = await kv<CryptoKey | undefined>("readonly", (s) => s.get("wrap"));
    if (k) return k;
    const nk = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await kv("readwrite", (s) => s.put(nk, "wrap"));
    return nk;
  })().catch((e) => { wrapping = null; throw e; });
  return wrapping;
}
const slot = (x: Address) => `agent:${x.toLowerCase()}`;

export async function loadAgent(x: Address): Promise<{ account: PrivateKeyAccount; validUntil: number } | null> {
  try {
    const rec = await kv<Stored | undefined>("readonly", (s) => s.get(slot(x)));
    if (!rec) return null;
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv }, await wrapKey(), rec.ct);
    const account = privateKeyToAccount(new TextDecoder().decode(pt) as Hex);
    return account.address.toLowerCase() === rec.address.toLowerCase() ? { account, validUntil: rec.validUntil } : null;
  } catch {
    return null;
  }
}
async function saveAgent(x: Address, key: Hex, validUntil: number): Promise<void> {
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await wrapKey(), new TextEncoder().encode(key));
    const address = privateKeyToAccount(key).address.toLowerCase() as Address;
    await kv("readwrite", (s) => s.put({ iv, ct, address, validUntil } satisfies Stored, slot(x)));
  } catch {
    throw new Error(NO_STORAGE);
  }
}
export async function forgetAgent(x: Address): Promise<void> {
  try { await kv("readwrite", (s) => s.delete(slot(x))); } catch { /* nothing stored */ }
}

/* ── Status on HyperCore ──────────────────────────────────── */

export interface ExtraAgent { name: string; address: string; validUntil: number }
export const extraAgents = (x: Address) => info<ExtraAgent[]>({ type: "extraAgents", user: x.toLowerCase() });

/** "ready": this browser's key is the account's live agent for at least two more days. */
export async function agentState(x: Address): Promise<{ state: "ready"; account: PrivateKeyAccount; validUntil: number } | { state: "needs-approval" }> {
  const local = await loadAgent(x);
  if (!local) return { state: "needs-approval" };
  const list = await extraAgents(x);
  const mine = Array.isArray(list) ? list.find((a) => a.address?.toLowerCase() === local.account.address.toLowerCase()) : undefined;
  if (!mine || mine.validUntil < Date.now() + RENEW_BEFORE) return { state: "needs-approval" };
  return { state: "ready", account: local.account, validUntil: mine.validUntil };
}

/* ── Approval, signed by the trading account on the server ── */

export type ApproveAgent = (agent: Address, validUntil: number | null) => Promise<void>;

/**
 * A fresh key for this browser, valid 30 days. Stored first, then approved, so Hyperliquid never holds an approval
 * for a key we lost. One approval at a time across tabs.
 */
export function approve(x: Address, approveOnServer: ApproveAgent): Promise<PrivateKeyAccount> {
  const run = async () => {
    const key = generatePrivateKey(); // never reuse an agent address
    const account = privateKeyToAccount(key);
    const validUntil = Date.now() + AGENT_DAYS * DAY;
    await saveAgent(x, key, validUntil);
    await approveOnServer(account.address, validUntil);
    return account;
  };
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(`bunker:hl:approve:${x.toLowerCase()}`, run) : run();
}

/** Sign-out on this browser: deregister the agent, then drop the key. */
export async function revoke(x: Address, approveOnServer: ApproveAgent): Promise<void> {
  await approveOnServer(ZERO, null);
  await forgetAgent(x);
}
