/**
 * This browser's Options trading key: a random key the account registers with Derive for 30 days, for option orders
 * on all its subaccounts and moving money between them. It can never withdraw. Kept in the shared encrypted key store;
 * the registration is signed by the account on the server (POST /api/dv/key), which only ever hears the key's address
 * and expiry.
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { getAddress } from "viem";
import { keyStore, type StoredKey } from "../keystore";
import { loginMessage } from "./action";
import { DERIVE } from "./constants";

const DAY = 86_400_000;
const store = keyStore("bunker-dv");
// "key2": keys from before the pools were registered for the home subaccount alone, so they're left to expire.
const slot = (owner: string) => `key2:${owner.toLowerCase()}`;

export type OptionsKey = StoredKey;

export const loadKey = (owner: string) => store.load(slot(owner));

/** A fresh key, stored first, then registered. One registration at a time across tabs. */
export function newKey(owner: string, register: (key: string, expiry: number) => Promise<void>): Promise<OptionsKey> {
  const run = async () => {
    const key = generatePrivateKey();
    const account = privateKeyToAccount(key);
    const expiry = Math.floor((Date.now() + DERIVE.keyDays * DAY) / 1000) - 60;
    await store.save(slot(owner), key, expiry);
    await register(account.address, expiry);
    return { account, expiry };
  };
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(`bunker:dv:key:${owner.toLowerCase()}`, run) : run();
}

/** A login for Derive's socket, signed by the key (a key's login isn't timed, so one per page load does). */
export async function keyLogin(owner: string, key: OptionsKey) {
  const timestamp = loginMessage();
  return { wallet: getAddress(owner), timestamp, signature: await key.account.signMessage({ message: timestamp }) };
}
