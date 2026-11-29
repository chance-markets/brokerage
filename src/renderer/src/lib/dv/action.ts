/**
 * What Derive signs: one EIP-712 `Action` (domain "Matching" 1.0, chain 1) around a module's ABI-encoded data. The
 * account (on the server, through Privy) signs its trading key's registration and withdrawals; this browser's trading
 * key signs orders and moves between the account's own subaccounts. Ported from the reference checked against Derive's
 * own servers (see the research spec): Derive's decoder read these bytes back, and a withdrawal's hash matched its
 * debug endpoint exactly. Transfers follow Derive's own SDK byte for byte.
 */
import { encodeAbiParameters, formatUnits, getAddress, hashTypedData, parseUnits, type Address, type Hex } from "viem";
import { DERIVE } from "./constants";

export const ACTION_DOMAIN = { name: "Matching", version: "1.0", chainId: DERIVE.chainId, verifyingContract: DERIVE.matching } as const;
export const ACTION_TYPES = {
  Action: [
    { name: "subaccountId", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "module", type: "address" },
    { name: "data", type: "bytes" },
    { name: "expiry", type: "uint256" },
    { name: "owner", type: "address" },
    { name: "signer", type: "address" },
  ],
} as const;

/**
 * What a trading key may do (signed code, wire name): option orders on the book, and moving the account's money
 * between its own subaccounts, existing or new. Never out of the wallet: withdrawing stays the account's alone.
 */
export const KEY_SCOPES = [[6, "trade:orderbook:option"], [12, "transfer:existing_subaccount"], [13, "transfer:new_subaccount"]] as const;

/** Human decimal → e18 word. Derive keeps 12 decimals and refuses anything finer, so this does too. */
export function e18(value: string, field = "value"): bigint {
  const t = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new Error(`${field}: not a plain decimal`);
  const v = parseUnits(t, 18);
  if (v % 1_000_000n !== 0n) throw new Error(`${field}: more than 12 decimals`);
  return v;
}
/** e18 word → the decimal Derive re-derives the signed bytes from. */
export const wire18 = (v: bigint) => formatUnits(v, 18);
export const inSeconds = (s: number) => BigInt(Math.floor(Date.now() / 1000) + s);

let lastNonce = 0n;
/** UTC nanoseconds (ms × 1e6 + six random digits), strictly increasing here: withdrawals and keys need that per wallet. */
export function nextNonce(nowMs = Date.now()): bigint {
  const n = BigInt(nowMs) * 1_000_000n + BigInt(Math.floor(Math.random() * 1_000_000));
  lastNonce = n > lastNonce ? n : lastNonce + 1n;
  return lastNonce;
}

export interface ActionMessage { subaccountId: bigint; nonce: bigint; module: Address; data: Hex; expiry: bigint; owner: Address; signer: Address }

/** For viem (a local key's signTypedData, hashing, recovery). */
export const actionTypedData = (m: ActionMessage) => ({
  domain: ACTION_DOMAIN, types: ACTION_TYPES, primaryType: "Action" as const,
  message: { ...m, module: getAddress(m.module), owner: getAddress(m.owner), signer: getAddress(m.signer) },
});

/** The same typed data with integers as decimal strings, for signers that take JSON (it hashes identically). */
export const actionTypedDataJson = (m: ActionMessage) => ({
  domain: { ...ACTION_DOMAIN },
  types: { Action: ACTION_TYPES.Action.map((f) => ({ ...f })) },
  primaryType: "Action",
  message: {
    subaccountId: m.subaccountId.toString(), nonce: m.nonce.toString(), module: getAddress(m.module), data: m.data,
    expiry: m.expiry.toString(), owner: getAddress(m.owner), signer: getAddress(m.signer),
  },
});
export const actionDigest = (m: ActionMessage) => hashTypedData(actionTypedData(m));

/* ── Orders: signed by this browser's trading key ── */

export interface DvOrderInstrument { instrument_name: string; base_asset_address: string; base_asset_sub_id: string }

export function orderAction(p: {
  owner: Address; signer: Address; subaccountId: number; instrument: DvOrderInstrument; direction: "buy" | "sell";
  amount: string; limitPrice: string; maxFee: string; expiry: bigint;
}) {
  const amountE18 = e18(p.amount, "amount"), limitPriceE18 = e18(p.limitPrice, "limit_price"), maxFeeE18 = e18(p.maxFee, "max_fee");
  if (amountE18 <= 0n) throw new Error("amount must be positive");
  const sub = BigInt(p.subaccountId);
  const message: ActionMessage = {
    subaccountId: sub, nonce: nextNonce(), module: DERIVE.modules.trade, expiry: p.expiry, owner: p.owner, signer: p.signer,
    data: encodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "int256" }, { type: "int256" }, { type: "uint256" }, { type: "uint256" }, { type: "bool" }],
      [getAddress(p.instrument.base_asset_address), BigInt(p.instrument.base_asset_sub_id), limitPriceE18, amountE18, maxFeeE18, sub, p.direction === "buy"],
    ),
  };
  // The builder hook stays off for now: referral_code and extra_fee would ride here, unsigned.
  // A label is Derive's free text on the order (unsigned): it comes back on the order as it rests.
  const wire = (signature: Hex, tif: "gtc" | "ioc" | "fok" | "post_only", orderType: "limit" | "market", reduceOnly?: boolean, label?: string) => ({
    subaccount_id: p.subaccountId, instrument_name: p.instrument.instrument_name, direction: p.direction,
    amount: wire18(amountE18), limit_price: wire18(limitPriceE18), max_fee: wire18(maxFeeE18),
    nonce: message.nonce.toString(), signer: getAddress(p.signer), signature, signature_expiry_sec: Number(p.expiry),
    order_type: orderType, time_in_force: tif, ...(reduceOnly ? { reduce_only: true } : {}), ...(label ? { label } : {}),
  });
  return { message, wire };
}

/**
 * USDC from one of the account's subaccounts to another: an existing one (`toSubaccountId`), or a new one under
 * `newManager`. Moves between existing subaccounts are free; opening one costs Derive's fee, capped by `maxFeeUsd`.
 */
export function transferAction(p: {
  owner: Address; signer: Address; subaccountId: number; toSubaccountId: number; newManager: number; amount: string; maxFeeUsd: string; expiry: bigint;
}) {
  if (!p.toSubaccountId === !p.newManager) throw new Error("transfer: an existing subaccount, or a manager for a new one");
  const amountE18 = e18(p.amount, "amount"), maxFeeE18 = e18(p.maxFeeUsd, "max_fee_usd");
  if (amountE18 <= 0n) throw new Error("amount must be positive");
  const message: ActionMessage = {
    subaccountId: BigInt(p.subaccountId), nonce: nextNonce(), module: DERIVE.modules.transfer, expiry: p.expiry, owner: p.owner, signer: p.signer,
    data: encodeAbiParameters(
      [{ type: "uint256" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
      [BigInt(p.toSubaccountId), BigInt(p.newManager), getAddress(DERIVE.usdc.asset), 0n, amountE18, maxFeeE18],
    ),
  };
  const wire = (signature: Hex) => ({
    subaccount_id: p.subaccountId, to_subaccount_id: p.toSubaccountId, new_subaccount_manager: p.newManager, asset_name: "USDC", sub_id: 0,
    amount: wire18(amountE18), max_fee_usd: wire18(maxFeeE18),
    nonce: message.nonce.toString(), signer: getAddress(p.signer), signature, signature_expiry_sec: Number(p.expiry),
  });
  return { message, wire };
}

/* ── What the account signs (on the server) ── */

/** A withdrawal of `amount` USDC (human, 6 decimals) to `recipient`, Derive's fee capped at `maxFeeUsd`. */
export function withdrawAction(p: { owner: Address; subaccountId: number; amount: string; recipient: Address; maxFeeUsd: string; expiry: bigint }) {
  if (!/^\d+(\.\d{1,6})?$/.test(p.amount)) throw new Error("amount: USDC with at most 6 decimals");
  const amountNative = parseUnits(p.amount, DERIVE.usdc.decimals);
  if (amountNative <= 0n) throw new Error("amount must be positive");
  const recipient = getAddress(p.recipient);
  const message: ActionMessage = {
    subaccountId: BigInt(p.subaccountId), nonce: nextNonce(), module: DERIVE.modules.withdraw, expiry: p.expiry, owner: p.owner, signer: p.owner,
    data: encodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "bool" }],
      [getAddress(DERIVE.usdc.asset), e18(p.maxFeeUsd, "max_fee_usd"), recipient, amountNative, false],
    ),
  };
  // The amount goes on the wire in human units ("12.5"): Derive scales it itself.
  const wire = (signature: Hex) => ({
    subaccount_id: p.subaccountId, asset_name: "USDC", amount_in_underlying: formatUnits(amountNative, DERIVE.usdc.decimals),
    max_fee_usd: p.maxFeeUsd, force_batch: false, recipient,
    nonce: message.nonce.toString(), signer: getAddress(p.owner), signature, signature_expiry_sec: Number(p.expiry),
  });
  return { message, wire };
}

/**
 * Register a trading key until `keyExpirySec`, for every subaccount the account has or opens (an empty list signs as
 * "all"): each pool of options trades from a subaccount of its own. A wallet-level action.
 */
export function sessionKeyAction(p: { owner: Address; sessionKey: Address; keyExpirySec: bigint; expiry: bigint }) {
  const message: ActionMessage = {
    subaccountId: 0n, nonce: nextNonce(), module: DERIVE.modules.setSessionKey, expiry: p.expiry, owner: p.owner, signer: p.owner,
    data: encodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "uint256[]" }, { type: "uint256[]" }],
      [getAddress(p.sessionKey), p.keyExpirySec, KEY_SCOPES.map(([code]) => BigInt(code)), []],
    ),
  };
  const wire = (signature: Hex) => ({
    wallet: getAddress(p.owner), public_session_key: getAddress(p.sessionKey), expiry_sec: Number(p.keyExpirySec),
    subaccount_ids: null, protocol_scopes: KEY_SCOPES.map(([, name]) => name), offchain_scopes: ["account_info"], label: "bunker",
    nonce: message.nonce.toString(), signer: getAddress(p.owner), signature, signature_expiry_sec: Number(p.expiry),
  });
  return { message, wire };
}

/** A login: the current time in milliseconds, signed (EIP-191) by the account or a trading key. */
export const loginMessage = (nowMs = Date.now()) => nowMs.toString();
