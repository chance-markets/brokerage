import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const DATA = mkdtempSync(join(tmpdir(), "server-move-"));
vi.mock("electron", () => ({
  app: { getPath: () => DATA },
  // A stand-in keychain: sealed means not readable as it was.
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`sealed:${Buffer.from(s).toString("hex")}`),
    decryptString: (b: Buffer) => Buffer.from(b.toString().slice("sealed:".length), "hex").toString(),
  },
}));

const sealed = (s: string) => Buffer.from(`sealed:${Buffer.from(s).toString("hex")}`).toString("base64");

/** This computer's saved sign-in, as an earlier version of the app left it, then the app starting up. */
async function startWith(tokenServer: string | undefined) {
  writeFileSync(join(DATA, "brokerage.json"), JSON.stringify({ token: sealed("cbk_test"), ...(tokenServer ? { tokenServer } : {}) }));
  vi.resetModules();
  const store = await import("../src/main/store");
  store.loadStore();
  return store;
}

describe("Brokerage's move to app.chance.cc", () => {
  it("talks to app.chance.cc", async () => {
    const { store } = await startWith(undefined);
    expect(store.get().server).toBe("https://app.chance.cc");
  });

  it("keeps a computer signed in that was connected at brokerage.chance.cc", async () => {
    const { secrets } = await startWith("https://brokerage.chance.cc");
    expect(secrets.token()).toBe("cbk_test");
  });

  it("keeps one connected at app.chance.cc, and one from before the address was noted", async () => {
    expect((await startWith("https://app.chance.cc")).secrets.token()).toBe("cbk_test");
    expect((await startWith(undefined)).secrets.token()).toBe("cbk_test");
  });

  it("never hands a token from another server to Brokerage", async () => {
    const { secrets } = await startWith("https://example.com");
    expect(secrets.token()).toBeNull();
  });
});
