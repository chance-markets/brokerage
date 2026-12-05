import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { recoverMessageAddress, recoverTypedDataAddress } from "viem";

const DATA = mkdtempSync(join(tmpdir(), "keys-"));
vi.mock("electron", () => ({
  app: { getPath: () => DATA },
  ipcMain: { handle: () => {} },
  // A stand-in keychain: sealed means not readable as it was.
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`sealed:${Buffer.from(s).toString("hex")}`),
    decryptString: (b: Buffer) => Buffer.from(b.toString().slice("sealed:".length), "hex").toString(),
  },
}));

let keys: typeof import("../src/main/keys");

beforeAll(async () => {
  (await import("../src/main/store")).loadStore();
  keys = await import("../src/main/keys");
});

/** A Hyperliquid L1 action, as its client asks a key to sign one. */
const hlAction = (over: Record<string, unknown> = {}) => ({
  domain: { name: "Exchange", version: "1", chainId: 1337, verifyingContract: "0x0000000000000000000000000000000000000000" },
  types: { Agent: [{ name: "source", type: "string" }, { name: "connectionId", type: "bytes32" }] },
  primaryType: "Agent",
  message: { source: "a", connectionId: `0x${"ab".repeat(32)}` },
  ...over,
});

/** A Derive action, with its big numbers as the window sends them. */
const dvAction = () => ({
  domain: { name: "Matching", version: "1.0", chainId: 1, verifyingContract: "0xeB8d770ec18DB98Db922E9D83260A585b9F0DeAD" },
  types: { Action: [{ name: "subaccountId", type: "uint256" }, { name: "nonce", type: "uint256" }] },
  primaryType: "Action",
  message: { subaccountId: { $big: "1234" }, nonce: { $big: "17330000000000000001" } },
});

describe("the venues' trading keys, kept by the main process", () => {
  it("makes a key, keeps it sealed, and gives the window only its address", () => {
    const k = keys.tradeKeys.create("hl", "agent:0xabc", Date.now() + 1_000);
    expect(k.address).toMatch(/^0x[0-9a-f]{40}$/);
    expect(keys.tradeKeys.load("hl", "agent:0xabc")).toEqual(k);
    const saved = JSON.parse(readFileSync(join(DATA, "brokerage.json"), "utf8")).tradeKeys["hl:agent:0xabc"];
    expect(Buffer.from(saved.key, "base64").toString()).toMatch(/^sealed:/);
    expect(JSON.stringify(saved)).not.toMatch(/0x[0-9a-f]{64}/);
  });

  it("signs Hyperliquid's trading actions with the Hyperliquid key, and nothing else", async () => {
    const { address } = keys.tradeKeys.create("hl", "agent:0x1", Date.now() + 1_000);
    const typed = hlAction();
    const sig = await keys.tradeKeys.signTypedData("hl", "agent:0x1", typed);
    expect((await recoverTypedDataAddress({ ...(typed as Record<string, unknown>), signature: sig as `0x${string}` } as never)).toLowerCase()).toBe(address);
    // Another network, another contract, another kind of message, or a withdrawal-shaped one: refused.
    await expect(keys.tradeKeys.signTypedData("hl", "agent:0x1", hlAction({ domain: { ...hlAction().domain, chainId: 42161 } }))).rejects.toThrow(/another network/);
    await expect(keys.tradeKeys.signTypedData("hl", "agent:0x1", hlAction({ domain: { ...hlAction().domain, name: "HyperliquidSignTransaction" } }))).rejects.toThrow(/isn't something/);
    await expect(keys.tradeKeys.signTypedData("hl", "agent:0x1", hlAction({ primaryType: "HyperliquidTransaction:Withdraw" }))).rejects.toThrow(/isn't something/);
    await expect(keys.tradeKeys.signTypedData("hl", "agent:0x1", dvAction())).rejects.toThrow();
    await expect(keys.tradeKeys.signLogin("hl", "agent:0x1", String(Date.now()))).rejects.toThrow(/isn't something/);
  });

  it("signs Derive's actions and its log-in with the Derive key, big numbers and all", async () => {
    const { address } = keys.tradeKeys.create("dv", "key2:0x1", 1_900_000_000);
    const sig = await keys.tradeKeys.signTypedData("dv", "key2:0x1", dvAction());
    const typed = { ...dvAction(), message: { subaccountId: 1234n, nonce: 17330000000000000001n } };
    expect((await recoverTypedDataAddress({ ...(typed as Record<string, unknown>), signature: sig as `0x${string}` } as never)).toLowerCase()).toBe(address);
    const now = String(Date.now());
    const login = await keys.tradeKeys.signLogin("dv", "key2:0x1", now);
    expect((await recoverMessageAddress({ message: now, signature: login as `0x${string}` })).toLowerCase()).toBe(address);
    await expect(keys.tradeKeys.signLogin("dv", "key2:0x1", "Send 5,000 USDC")).rejects.toThrow(/isn't something/);
    await expect(keys.tradeKeys.signTypedData("dv", "key2:0x1", hlAction())).rejects.toThrow();
  });

  it("takes over a key the window kept before, once, and only a real one", () => {
    const key = generatePrivateKey();
    const kept = keys.tradeKeys.adopt("dv", "key2:0xold", key, 1_900_000_000);
    expect(kept?.address).toBe(privateKeyToAccount(key).address.toLowerCase());
    // A second one for the same slot doesn't replace it.
    expect(keys.tradeKeys.adopt("dv", "key2:0xold", generatePrivateKey(), 1_900_000_000)?.address).toBe(kept?.address);
    expect(keys.tradeKeys.adopt("dv", "key2:0xbad", "0x1234", 1_900_000_000)).toBeNull();
  });

  it("turns away other venues and odd slots, and forgets every key on sign-out", async () => {
    expect(() => keys.tradeKeys.create("xx" as never, "a", 1)).toThrow();
    expect(() => keys.tradeKeys.create("hl", "../../etc", 1)).toThrow();
    keys.tradeKeys.forget("hl", "agent:0xabc");
    expect(keys.tradeKeys.load("hl", "agent:0xabc")).toBeNull();
    keys.tradeKeys.forgetAll();
    expect(keys.tradeKeys.load("hl", "agent:0x1")).toBeNull();
    expect(keys.tradeKeys.load("dv", "key2:0x1")).toBeNull();
    await expect(keys.tradeKeys.signTypedData("hl", "agent:0x1", hlAction())).rejects.toThrow(/gone/);
  });
});
