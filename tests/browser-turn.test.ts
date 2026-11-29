import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolSpec } from "../src/shared/contract";
import type { ChatEvent } from "../src/shared/ipc";

const DATA = mkdtempSync(join(tmpdir(), "browser-turn-"));
const events: ChatEvent[] = [];
/** The system's notifications as the turn handed them over, and the dock's count. */
const notes: { title: string; body: string; silent: boolean; closed: boolean }[] = [];
const dock = { count: 0 };
vi.mock("electron", () => ({
  app: { getPath: () => DATA, getVersion: () => "0.0.0", setBadgeCount: (n: number) => { dock.count = n; return true; } },
  BrowserWindow: { getAllWindows: () => [{ webContents: { send: (_channel: string, _key: string, e: ChatEvent) => events.push(e) } }] },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
  shell: { openExternal: async () => {} },
  Notification: class {
    static isSupported() { return true; }
    private note: (typeof notes)[number];
    constructor(o: { title: string; body: string; silent: boolean }) { this.note = { title: o.title, body: o.body, silent: o.silent, closed: false }; notes.push(this.note); }
    show() {}
    close() { this.note.closed = true; }
    on() { return this; }
  },
  nativeImage: {},
}));
vi.mock("../src/main/server", () => ({
  ApiFail: class ApiFail extends Error { constructor(message: string, readonly status: number, readonly kind?: string) { super(message); } },
  request: async () => { throw new Error("No server in this test."); },
  whenSignedOut: () => {},
}));
vi.mock("../src/main/paths", () => ({ findBin: () => "/bin/echo" }));

/** The AI on this computer, stood in for: it calls the tools it's given here, through the bridge, as a real one does. */
const ai = { calls: [] as [string, Record<string, unknown>][], system: "", tools: [] as string[], results: [] as { content: unknown; isError?: unknown }[] };
vi.mock("../src/main/providers", () => ({
  PROVIDERS: {
    claude: {
      id: "claude",
      name: "Claude",
      bin: "claude",
      turn: async (_path: string, input: { system: string; tools: string[]; mcp: { url: string; token: string } }) => {
        ai.system = input.system;
        ai.tools = input.tools;
        const client = new Client({ name: "stand-in", version: "1.0.0" });
        await client.connect(new StreamableHTTPClientTransport(new URL(input.mcp.url), { requestInit: { headers: { Authorization: `Bearer ${input.mcp.token}` } } }));
        for (const [name, args] of ai.calls) ai.results.push((await client.callTool({ name, arguments: args })) as { content: unknown; isError?: unknown });
        await client.close();
        return { reply: "Done.", error: null, session: null };
      },
    },
  },
}));

let agents: typeof import("../src/main/agents");

beforeAll(async () => {
  const store = await import("../src/main/store");
  store.loadStore();
  store.store.set({ ai: { provider: "claude", model: "", effort: "" } });
  (await import("../src/main/local/store")).loadLocal();
  agents = await import("../src/main/agents");
});

const spec = (name: string): ToolSpec => ({ name, title: name, description: name, input_schema: { type: "object", properties: {} } });
type Run = typeof agents.browserHooks.call;

/** The browser's hooks for a turn: typing asks first, opening doesn't; `run` is what actually touches the page. */
function wire(run: Run) {
  agents.browserHooks.tools = () => [spec("browser_open"), spec("browser_type"), spec("browser_screenshot")];
  agents.browserHooks.prepare = async (name, args) => (name === "browser_type"
    ? { ask: true, summary: `Type "${String(args.text)}" into the search box on example.com`, input: [["Words", String(args.text)]] }
    : { ask: false, summary: "Open example.com" });
  agents.browserHooks.call = run;
  const ended: string[] = [];
  agents.browserHooks.end = (turn) => { ended.push(turn); };
  return ended;
}

async function until<T>(find: () => T | undefined, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = find();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("It never came.");
}

/** The approval card for typing, once the chat shows it. */
const typingCard = () => until(() => {
  for (const e of events) if (e.type === "message") for (const c of e.message.calls ?? []) if (c.name === "browser_type" && c.state === "pending") return c;
  return undefined;
});

const turn = (text: string) => new Promise<{ reply: string; error?: string }>((resolve) => {
  const started = agents.startTurn({ agent: "chief" }, text, { done: resolve });
  if (!started.ok) resolve({ reply: "", error: started.error });
});

beforeEach(() => {
  events.length = 0;
  notes.length = 0;
  ai.results = [];
});

describe("the browser in an agent's turn", () => {
  it("asks the owner before typing into a page, and types only after the yes", async () => {
    const run = vi.fn<Run>(async (name) => ({ text: name === "browser_type" ? "Typed." : "Opened.", shown: name === "browser_type" ? 'Typed "bitcoin"' : "Opened example.com" }));
    const ended = wire(run);
    ai.calls = [["browser_open", { url: "https://example.com" }], ["browser_type", { ref: 3, text: "bitcoin", submit: true }]];
    const done = turn("Search the web for bitcoin");
    const card = await typingCard();
    expect(card).toMatchObject({ decision: "ask", state: "pending", summary: 'Type "bitcoin" into the search box on example.com', input: [["Words", "bitcoin"]] });
    // Opening ran at once; typing waits.
    expect(run.mock.calls.map((c) => c[0])).toEqual(["browser_open"]);
    // The owner hears of it outside the window too, with a sound, and the dock counts it.
    expect(notes).toEqual([{ title: "Chief needs your yes", body: 'Type "bitcoin" into the search box on example.com', silent: false, closed: false }]);
    expect(dock.count).toBe(1);
    expect(agents.answer({ agent: "chief" }, card.id, { approve: true })).toBe(true);
    expect((await done).reply).toBe("Done.");
    // Answered: its notification is taken away and the count goes; the reply shows quietly (the app isn't in front).
    expect(notes[0].closed).toBe(true);
    expect(dock.count).toBe(0);
    expect(notes[1]).toEqual({ title: "Chief", body: "Done.", silent: true, closed: false });
    expect(run.mock.calls.map((c) => c[0])).toEqual(["browser_open", "browser_type"]);
    expect(ai.results[1]).toMatchObject({ content: [{ type: "text", text: "Typed." }] });
    const last = events.filter((e) => e.type === "call" && e.call.id === card.id).pop();
    expect(last).toMatchObject({ call: { state: "done", summary: 'Typed "bitcoin"' } });
    // The browser was told when the turn ended, and the agent was told about the browser.
    expect(ended).toHaveLength(1);
    expect(ai.tools).toEqual(expect.arrayContaining(["browser_open", "browser_type", "browser_screenshot", "ask_user"]));
    expect(ai.system).toContain("THE BROWSER");
  });

  it("types nothing when the owner says no", async () => {
    const run = vi.fn<Run>(async () => ({ text: "Opened." }));
    wire(run);
    ai.calls = [["browser_type", { ref: 3, text: "my email" }]];
    const done = turn("Fill in the form");
    const card = await typingCard();
    expect(agents.answer({ agent: "chief" }, card.id, { approve: false })).toBe(true);
    await done;
    expect(run).not.toHaveBeenCalled();
    expect(ai.results[0]).toMatchObject({ content: [{ type: "text", text: "The owner said no." }], isError: true });
  });

  it("hands the AI a picture of the page when it asks for one", async () => {
    wire(vi.fn<Run>(async () => ({ text: "A picture of example.com as it shows now.", image: { data: "/9j/AAAA", mimeType: "image/jpeg" }, shown: "Looked at example.com" })));
    ai.calls = [["browser_screenshot", {}]];
    await turn("What does the page look like?");
    expect(ai.results[0]).toMatchObject({ content: [{ type: "text", text: "A picture of example.com as it shows now." }, { type: "image", data: "/9j/AAAA", mimeType: "image/jpeg" }] });
  });
});
