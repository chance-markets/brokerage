import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { HeldWait, ToolSpec } from "../src/shared/contract";
import type { ChatEvent } from "../src/shared/ipc";

const DATA = mkdtempSync(join(tmpdir(), "web-turn-"));
const events: [string, ChatEvent][] = [];
vi.mock("electron", () => ({
  app: { getPath: () => DATA, getVersion: () => "0.0.0", setBadgeCount: () => true },
  BrowserWindow: { getAllWindows: () => [{ webContents: { send: (_channel: string, key: string, e: ChatEvent) => events.push([key, e]) } }] },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
  shell: { openExternal: async () => {} },
  Notification: class { static isSupported() { return false; } },
  nativeImage: {},
}));

type Msg = { id: string; role: "user" | "assistant"; text: string; at: number; calls?: Record<string, unknown>[] };
/** The account, stood in for: its chats, and everything this computer told it. */
const account = {
  chats: new Map<string, { messages: Msg[]; needsStep: boolean }>(),
  waits: [] as HeldWait[][],
  turns: [] as Record<string, unknown>[],
};
const NAMES: Record<string, string> = { "a-chief": "Chief", "a-trader": "Trader", "a-nova": "Nova" };
const spec = (name: string): ToolSpec => ({ name, title: name === "fund_app" ? "Fund an app" : name, description: name, input_schema: { type: "object", properties: {} } });
const agentView = (id: string) => ({
  id, name: NAMES[id], title: "", look: "chief", starter: NAMES[id].toLowerCase(), instructions: "", model: "", access: {}, limits: { perTrade: 100, perDay: 500 },
  skills: [], routines: [], threadId: `t-${id}`, createdAt: 0, updatedAt: 0, last: null, unread: false, waiting: 0,
});
async function serve(path: string, body: Record<string, unknown> | undefined): Promise<unknown> {
  const p = new URL(path, "http://account").pathname;
  if (p === "/api/desktop/runner") {
    if (Array.isArray(body?.waits)) account.waits.push(body.waits as HeldWait[]);
    return { ok: true };
  }
  const chat = p.match(/^\/api\/harness\/agents\/([^/]+)$/);
  if (chat) {
    const c = account.chats.get(chat[1]) ?? { messages: [], needsStep: false };
    return { agent: agentView(chat[1]), chat: { id: `t-${chat[1]}`, messages: c.messages, readAt: null, needsStep: c.needsStep } };
  }
  const desk = p.match(/^\/api\/desktop\/agents\/([^/]+)\/(run|call|turn)$/);
  if (desk?.[2] === "run") return { system: `You are ${NAMES[desk[1]]}.`, tools: [spec("fund_app"), spec("message_agent")], revision: "r1" };
  if (desk?.[2] === "call" && body) {
    if (body.name === "fund_app") return body.approved ? { state: "done", result: "Started. In Predictions: $25.00." } : { state: "ask", summary: "Move $25.00 into Predictions", usd: 25, app: "predictions" };
    if (body.name === "message_agent") return { state: "delegate", to: { id: "a-trader", name: "Trader" }, text: String((body.args as Record<string, unknown>).text ?? ""), expectsReply: true };
  }
  if (desk?.[2] === "turn") { account.turns.push({ agent: desk[1], ...body }); return { ok: true }; }
  throw new Error(`The stand-in account has no ${p}.`);
}
vi.mock("../src/main/server", () => ({
  ApiFail: class ApiFail extends Error { constructor(message: string, readonly status: number, readonly kind?: string) { super(message); } },
  request: (path: string, init: { body?: Record<string, unknown> } = {}) => serve(path, init.body),
  whenSignedOut: () => {},
}));
vi.mock("../src/main/paths", () => ({ findBin: () => "/bin/echo" }));

/** The AI on this computer, stood in for: each agent does what its plan says, through the bridge, as a real one would. */
const ai = { prompts: [] as string[], plans: {} as Record<string, (client: Client) => Promise<string>> };
vi.mock("../src/main/providers", () => ({
  PROVIDERS: {
    claude: {
      id: "claude",
      name: "Claude",
      bin: "claude",
      turn: async (_path: string, input: { system: string; prompt: string; mcp: { url: string; token: string } }) => {
        ai.prompts.push(input.prompt);
        const who = /You are (\w+)/.exec(input.system)?.[1] ?? "";
        const client = new Client({ name: "stand-in", version: "1.0.0" });
        await client.connect(new StreamableHTTPClientTransport(new URL(input.mcp.url), { requestInit: { headers: { Authorization: `Bearer ${input.mcp.token}` } } }));
        const reply = await (ai.plans[who] ?? (async () => "Done."))(client);
        await client.close();
        return { reply, error: null, session: null };
      },
    },
  },
}));

let agents: typeof import("../src/main/agents");

beforeAll(async () => {
  const store = await import("../src/main/store");
  store.loadStore();
  store.store.set({ ai: { provider: "claude", model: "", effort: "" } });
  store.secrets.setToken("cbk_test_token");
  (await import("../src/main/local/store")).loadLocal();
  agents = await import("../src/main/agents");
});

async function until<T>(find: () => T | undefined, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = find();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("It never came.");
}

const lastWaits = () => account.waits[account.waits.length - 1];
const fund = (client: Client) => client.callTool({ name: "fund_app", arguments: { app: "predictions", amount: "25" } });

beforeEach(() => {
  events.length = 0;
  account.waits.length = 0;
  account.turns.length = 0;
  ai.prompts.length = 0;
  ai.plans = {};
});

describe("a turn this computer runs for a web chat", () => {
  it("tells the account of a yes it waits on, shows it to a chat opened partway through, and takes it back once answered", async () => {
    account.chats.set("a-trader", { messages: [{ id: "u1", role: "user", text: "Move $25 into Predictions", at: 1 }], needsStep: true });
    ai.plans.Trader = async (client) => { await fund(client); return "Moved $25 into Predictions."; };
    const done = agents.answerFromWeb({ id: "job-1", target: { agentId: "a-trader", threadId: null } });
    const told = await until(() => (lastWaits()?.length ? lastWaits() : undefined));
    expect(told).toEqual([{ id: expect.any(String), kind: "yes", agentId: "a-trader", line: "Move $25.00 into Predictions", place: { agentId: "a-trader", threadId: null }, asked: { agentId: "a-trader", threadId: null } }]);
    // The chat opened now (by its role or its id) shows the turn as it stands, the yes it waits on included.
    const live = agents.liveChat(["agent:trader", "agent:a-trader"]);
    expect(live?.messages.flatMap((m) => m.calls ?? []).find((c) => c.state === "pending")).toMatchObject({ id: told[0].id, decision: "ask", summary: "Move $25.00 into Predictions" });
    expect(agents.answer({ agent: "a-trader" }, told[0].id, { approve: true })).toBe(true);
    await done;
    // Answered: the account hears nothing waits here any more before the turn is over, and the turn is written in.
    expect(lastWaits()).toEqual([]);
    expect(agents.liveChat(["agent:a-trader"])).toBeNull();
    expect(account.turns).toEqual([expect.objectContaining({ agent: "a-trader", reply: "Moved $25 into Predictions.", calls: [expect.objectContaining({ name: "fund_app", state: "done" })] })]);
  });

  it("tells a teammate's yes too, in the teammate's chat, as part of the web chat's turn", async () => {
    account.chats.set("a-chief", { messages: [{ id: "u2", role: "user", text: "Have Trader move $25 into Predictions", at: 1 }], needsStep: true });
    ai.plans.Chief = async (client) => { await client.callTool({ name: "message_agent", arguments: { to: "Trader", text: "Move $25 into Predictions" } }); return "Trader moved it."; };
    ai.plans.Trader = async (client) => { await fund(client); return "Moved."; };
    const done = agents.answerFromWeb({ id: "job-2", target: { agentId: "a-chief", threadId: null } });
    const told = await until(() => (lastWaits()?.length ? lastWaits() : undefined));
    expect(told).toEqual([expect.objectContaining({ kind: "yes", agentId: "a-trader", place: { agentId: "a-trader", threadId: null }, asked: { agentId: "a-chief", threadId: null } })]);
    // Chief's chat, which handed Trader the work, shows Trader's yes too, as it stands: a window opening it now included.
    const shownToChief = events.filter(([k, e]) => k === "agent:a-chief" && e.type === "asks").map(([, e]) => (e as Extract<ChatEvent, { type: "asks" }>).asks);
    expect(shownToChief.at(-1)).toEqual([expect.objectContaining({ agentId: "a-trader", name: "Trader", thread: null, call: expect.objectContaining({ id: told[0].id, decision: "ask", state: "pending", summary: "Move $25.00 into Predictions" }) })]);
    expect(agents.liveChat(["agent:a-chief"])?.asks).toEqual([expect.objectContaining({ call: expect.objectContaining({ id: told[0].id }) })]);
    // Answered from Chief's chat (by Trader's call): Trader's turn takes it, and Chief's chat shows nothing waits.
    expect(agents.answer({ agent: "a-trader" }, told[0].id, { approve: false })).toBe(true);
    await done;
    expect(lastWaits()).toEqual([]);
    const after = events.filter(([k, e]) => k === "agent:a-chief" && e.type === "asks").map(([, e]) => (e as Extract<ChatEvent, { type: "asks" }>).asks);
    expect(after.at(-1)).toEqual([]);
  });
});

describe("a web chat's turn on this computer, and the owner writing again meanwhile", () => {
  it("says a new agent's hello when the web asks, starting from the note it starts with", async () => {
    account.chats.set("a-nova", { messages: [], needsStep: true });
    ai.plans.Nova = async () => "Hi, I'm Nova. I follow the Fed.";
    await agents.answerFromWeb({ id: "job-4", target: { agentId: "a-nova", threadId: null } });
    expect(ai.prompts[0]).toContain("Brokerage sent this note when the owner made you.");
    expect(account.turns[0]).toMatchObject({ agent: "a-nova", reply: "Hi, I'm Nova. I follow the Fed." });
    expect(account.turns[0]).not.toHaveProperty("user");
  });

  it("says where the turn began, so its reply goes in before anything written meanwhile", async () => {
    account.chats.set("a-trader", { messages: [{ id: "u5", role: "user", text: "What's free in Predictions?", at: 1 }], needsStep: true });
    ai.plans.Trader = async () => "$31.20 is free.";
    await agents.answerFromWeb({ id: "job-5", target: { agentId: "a-trader", threadId: null } });
    expect(account.turns[0]).toMatchObject({ reply: "$31.20 is free.", after: "u5" });
  });

  it("sets a yes it holds aside once the owner writes something else on the web, as Brokerage does", async () => {
    account.chats.set("a-trader", { messages: [{ id: "u6", role: "user", text: "Move $25 into Predictions", at: 1 }], needsStep: true });
    let result = "";
    ai.plans.Trader = async (client) => {
      const r = (await fund(client)) as { content: { text: string }[] };
      result = r.content[0]?.text ?? "";
      return "Okay, I left it.";
    };
    const done = agents.answerFromWeb({ id: "job-6", target: { agentId: "a-trader", threadId: null } });
    await until(() => (lastWaits()?.length ? lastWaits() : undefined));
    // The owner writes again in that chat on the web, without answering here.
    account.chats.get("a-trader")!.messages.push({ id: "u7", role: "user", text: "Actually, what's my balance?", at: 2 });
    await done;
    expect(result).toBe("The owner moved on without approving this.");
    expect(lastWaits()).toEqual([]);
    expect(account.turns[0]).toMatchObject({ reply: "Okay, I left it.", after: "u6", calls: [expect.objectContaining({ name: "fund_app", state: "denied", result: "The owner moved on without approving this." })] });
  }, 15_000);
});

describe("a step Brokerage ran, answered since", () => {
  const step = (state: string, result: string | null): Msg[] => [
    { id: "u3", role: "user", text: "Move $25 into Predictions", at: 1 },
    { id: "s3", role: "assistant", text: "", at: 2, calls: [{ id: "c3", name: "fund_app", title: "Fund an app", app: "predictions", summary: "Move $25.00 into Predictions", usd: 25, decision: "ask", state, result }] },
  ];

  it("goes on here from what came of it, never asking the owner's words again", async () => {
    account.chats.set("a-trader", { messages: step("done", "Started. In Predictions: $25.00."), needsStep: true });
    ai.plans.Trader = async () => "It's in: $25.00 in Predictions.";
    expect(await agents.resumeTurn({ agent: "a-trader" })).toEqual({ ok: true });
    await until(() => account.turns[0]);
    const now = ai.prompts[0].split("Now:\n")[1];
    expect(now.startsWith("[Not the owner's words.")).toBe(true);
    expect(now).toContain("- Move $25.00 into Predictions: Started. In Predictions: $25.00.");
    expect(account.turns[0]).toMatchObject({ reply: "It's in: $25.00 in Predictions." });
    expect(account.turns[0]).not.toHaveProperty("user");
  });

  it("goes on the same way when the web asks this computer for it", async () => {
    account.chats.set("a-trader", { messages: step("denied", "The owner said no."), needsStep: true });
    ai.plans.Trader = async () => "Okay, I left it.";
    await agents.answerFromWeb({ id: "job-3", target: { agentId: "a-trader", threadId: null } });
    expect(ai.prompts[0].split("Now:\n")[1]).toContain("- Move $25.00 into Predictions: The owner said no.");
    expect(account.turns[0]).toMatchObject({ reply: "Okay, I left it." });
  });

  it("starts nothing while the step still waits or runs there", async () => {
    account.chats.set("a-trader", { messages: step("pending", null), needsStep: false });
    expect(await agents.resumeTurn({ agent: "a-trader" })).toEqual({ ok: true });
    account.chats.set("a-trader", { messages: step("running", null), needsStep: true });
    expect(await agents.resumeTurn({ agent: "a-trader" })).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 200));
    expect(ai.prompts).toEqual([]);
    expect(agents.liveChat(["agent:a-trader"])).toBeNull();
  });
});
