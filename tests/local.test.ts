import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

const DATA = mkdtempSync(join(tmpdir(), "local-team-"));
vi.mock("electron", () => ({
  app: { getPath: () => DATA, getVersion: () => "0.0.0" },
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
  shell: { openExternal: async () => {} },
}));
let incomplete = false;
const sent: { path: string; body: unknown }[] = [];
vi.mock("../src/main/server", () => ({
  ApiFail: class ApiFail extends Error { constructor(message: string, readonly status: number, readonly kind?: string) { super(message); } },
  request: async (path: string, init: { body?: unknown } = {}) => {
    sent.push({ path, body: init.body });
    if (incomplete) return { agents: {}, chats: 0, rooms: 0 };
    const threads = (init.body as { threads: { room?: unknown }[] }).threads;
    return { agents: Object.fromEntries(((init.body as { agents: { id: string }[] }).agents).map((a, i) => [a.id, `acct-${i}`])), chats: threads.filter((t) => !t.room).length, rooms: threads.filter((t) => t.room).length };
  },
  whenSignedOut: () => {},
}));

let store: typeof import("../src/main/local/store");
let team: typeof import("../src/main/local/team");
let api: typeof import("../src/main/local/api");
let claim: typeof import("../src/main/claim");

beforeAll(async () => {
  store = await import("../src/main/local/store");
  team = await import("../src/main/local/team");
  api = await import("../src/main/local/api");
  claim = await import("../src/main/claim");
  (await import("../src/main/store")).loadStore();
  store.loadLocal();
});

describe("the team on this computer", () => {
  it("starts with the four, answers the team in the server's shapes, and keeps money for the account", async () => {
    const t = await api.localRequest<{ agents: { name: string; starter?: string; chats: { main: boolean }[] }[]; rooms: unknown[]; stepsLeft: number | null }>("/api/harness/agents");
    expect(t.agents.map((a) => a.name)).toEqual(["Chief", "Scout", "Trader", "Strategist"]);
    expect(t.agents[0].chats[0].main).toBe(true);
    expect(t.rooms).toEqual([]);
    expect(t.stepsLeft).toBeUndefined();
    await expect(api.localRequest("/api/balance")).rejects.toMatchObject({ status: 401, kind: "signed-out" });
    await expect(api.localRequest("/api/improve")).rejects.toMatchObject({ status: 401 });
  });

  it("makes an agent that owes its hello, and keeps side chats beside the main one", async () => {
    const { agent } = await api.localRequest<{ agent: { id: string; threadId: string } }>("/api/harness/agents", { body: { draft: { name: "Coinbase Watcher", title: "Watches my Coinbase", look: "lime", instructions: "Watch my Coinbase account." } } });
    const main = await api.localRequest<{ chat: { needsStep: boolean; messages: unknown[] } }>(`/api/harness/agents/${agent.id}`);
    // Its note is hidden; it owes its welcome.
    expect(main.chat.messages).toEqual([]);
    expect(main.chat.needsStep).toBe(true);
    const fresh = await api.localRequest<{ chat: { id: string } }>(`/api/harness/agents/${agent.id}/chat`, { body: { action: "fresh" } });
    const named = await api.localRequest<{ chat: { title: string } }>(`/api/harness/agents/${agent.id}/chat`, { body: { action: "rename", thread: fresh.chat.id, title: "BTC" } });
    expect(named.chat.title).toBe("BTC");
    await expect(api.localRequest(`/api/harness/agents/${agent.id}/chat`, { body: { action: "archive", thread: agent.threadId } })).rejects.toMatchObject({ status: 400 });
    const v = await api.localRequest<{ agent: { chats: { title: string }[] } }>(`/api/harness/agents/${agent.id}`);
    expect(v.agent.chats.map((c) => c.title)).toEqual(["Main chat", "BTC"]);
  });

  it("keeps local limits and restrictions through edits and a reload", async () => {
    const draft = { name: "Restricted", look: "lime", title: "Test", instructions: "Review.", access: { perps: "full", spot: "none" }, limits: { perTrade: 1, perDay: 30 } };
    const { agent } = await api.localRequest<{ agent: { id: string } }>("/api/harness/agents", { body: { draft } });
    const path = `/api/harness/agents/${agent.id}`;
    await api.localRequest(path, { method: "PATCH", body: { limits: { perTrade: "2,50", perDay: 30 } } });
    await expect(api.localRequest(path, { method: "PATCH", body: { limits: { perTrade: 0, perDay: 30 } } })).rejects.toMatchObject({ status: 400 });
    store.local.flush();
    store.loadLocal();
    expect(team.findHere(agent.id)).toMatchObject({ access: { perps: "ask", spot: "none" }, limits: { perTrade: 2.5, perDay: 30 } });
  });

  it("opens a room, names who answers, brings a member in and moves the line on", async () => {
    const r = await api.localRequest<{ room: { id: string; members: { name: string }[] } }>("/api/harness/rooms", { body: { members: ["chief", "scout", "trader"] } });
    expect(r.room.members.map((m) => m.name)).toEqual(["Chief", "Scout", "Trader"]);
    const t = store.local.thread(r.room.id)!;
    expect(team.queueFor(t, "@Scout what moved?").map((q) => store.local.agent(q.agentId)!.name)).toEqual(["Scout"]);
    expect(team.queueFor(t, "what moved?").map((q) => store.local.agent(q.agentId)!.name)).toEqual(["Chief"]);
    const after = team.roomAfterOwner(t, "what moved?");
    const chief = team.findHere("chief")!;
    const b = team.bringIn(chief, after, { agent: "Scout", task: "Check SOL" }, team.membersOf(after));
    expect(b.thread!.room!.queue!.map((q) => store.local.agent(q.agentId)!.name)).toEqual(["Chief", "Scout"]);
    const moved = team.roomAfterTurn(b.thread!, chief.id);
    expect(moved.room!.queue!.map((q) => store.local.agent(q.agentId)!.name)).toEqual(["Scout"]);
    expect(moved.room!.spoke).toBe(1);
  });

  it("carries everything into the account at sign-in, then starts again", async () => {
    const chief = team.findHere("chief")!;
    const main = team.mainChat(chief);
    store.local.saveThread({ ...main, messages: [...main.messages, { id: "m1", role: "user", text: "hello", at: 1 }, { id: "m2", role: "assistant", text: "Hi!", at: 2, calls: [{ id: "c1", name: "pc_coinbase__get_price", args: { product: "BTC-USD" }, decision: "auto", state: "done", result: "$90,000" }] }] });
    expect(store.local.hasAnything()).toBe(true);
    const { store: settings } = await import("../src/main/store");
    const account = { wallet: "test-wallet", label: "Test", trading: null };
    settings.set({ account });
    incomplete = true;
    expect(await claim.carryTeam()).toBeNull();
    expect(store.local.hasAnything()).toBe(true);
    expect(claim.importWarning()).toBeTruthy();
    store.loadLocal();
    settings.set({ account: { ...account, wallet: "other-wallet" } });
    incomplete = false;
    expect(await claim.carryTeam()).toBeNull();
    expect(sent).toHaveLength(1);
    settings.set({ account });
    const r = await claim.carryTeam();
    expect(r?.agents).toBeGreaterThan(4);
    const body = sent.find((s) => s.path === "/api/desktop/claim")!.body as { agents: { name: string }[]; threads: { main: boolean; messages: { text: string; calls?: unknown[] }[] }[] };
    expect(body.agents.map((a) => a.name)).toContain("Coinbase Watcher");
    expect(body.agents.find((a) => a.name === "Restricted")).toMatchObject({
      access: { perps: "ask", spot: "none" }, limits: { perTrade: 2.5, perDay: 30 },
    });
    const carried = body.threads.find((t) => t.messages.some((m) => m.text === "Hi!"))!;
    expect(carried.main).toBe(true);
    expect(carried.messages[1].calls).toHaveLength(1);
    expect(store.local.hasAnything()).toBe(false);
    expect(store.local.agents()).toEqual([]);
  });
});
