/**
 * The desktop's own version (the UI sync never writes it). This computer's trading key: a random secp256k1 key the
 * trading account approves as a named Hyperliquid agent. It signs orders, cancels and leverage changes; Hyperliquid
 * never lets an agent withdraw. Made and kept by the app's main process (lib/keystore), which signs with it only
 * Hyperliquid's trading actions; this window has its address and asks for signatures.
 *
 * The approval itself is signed by the trading account on the server (POST /api/hl/agent): the app only names its
 * key's public address and expiry, never handles the account's signature.
 */
import type { PrivateKeyAccount } from "viem/accounts";
import { keyStore } from "../keystore";
import { info } from "./data";
import type { Address } from "./types";

/** Matches the server's name: a new approval replaces the last, and sign-out revokes by it. */
export const AGENT_NAME = "bunker";
const DAY = 86_400_000;
export const AGENT_DAYS = 30;
const RENEW_BEFORE = 2 * DAY;
const ZERO: Address = "0x0000000000000000000000000000000000000000";

/* ── Storage, in the main process ─────────────────────────── */

const store = keyStore("bunker-hl");
const slot = (x: Address) => `agent:${x.toLowerCase()}`;

export async function loadAgent(x: Address): Promise<{ account: PrivateKeyAccount; validUntil: number } | null> {
  const k = await store.load(slot(x));
  return k ? { account: k.account, validUntil: k.expiry } : null;
}
export async function forgetAgent(x: Address): Promise<void> {
  await store.forget(slot(x));
}

/* ── Status on HyperCore ──────────────────────────────────── */

export interface ExtraAgent { name: string; address: string; validUntil: number }
export const extraAgents = (x: Address) => info<ExtraAgent[]>({ type: "extraAgents", user: x.toLowerCase() });

/** "ready": this computer's key is the account's live agent for at least two more days. */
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
 * A fresh key for this computer, valid 30 days. Kept first, then approved, so Hyperliquid never holds an approval for
 * a key we lost. One approval at a time across windows.
 */
export function approve(x: Address, approveOnServer: ApproveAgent): Promise<PrivateKeyAccount> {
  const run = async () => {
    const validUntil = Date.now() + AGENT_DAYS * DAY;
    const key = await store.create(slot(x), validUntil); // a new address every time: never reuse an agent address
    await approveOnServer(key.account.address as Address, validUntil);
    return key.account;
  };
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(`bunker:hl:approve:${x.toLowerCase()}`, run) : run();
}

/** Signing out on this computer: deregister the agent, then drop the key. */
export async function revoke(x: Address, approveOnServer: ApproveAgent): Promise<void> {
  await approveOnServer(ZERO, null);
  await forgetAgent(x);
}
