/**
 * The Agent Client Protocol (ACP), how most AIs are driven here: the tool runs as an ACP server (`opencode acp`,
 * `kimi acp`, `cursor-agent acp`, `copilot --acp`) and the two talk newline-delimited JSON-RPC over stdio. This app is
 * the client. It opens a session in the agent's own empty folder with Brokerage's MCP server as its only server, sends
 * the turn, streams the reply, and answers the tool's permission requests itself: Brokerage's tools go ahead (each one
 * that moves money still asks the owner in the app), anything else (a shell, a file, the web) is refused. The tool is
 * offered no file system and no terminal of this app's, and a turn where it starts a tool of its own is stopped.
 */
import { spawn } from "node:child_process";
import type { TurnInput, TurnOutput } from "./types";

type Json = Record<string, unknown>;
interface Message { jsonrpc?: string; id?: number | string; method?: string; params?: Json; result?: Json; error?: { code: number; message: string; data?: unknown } }

/** What one ACP tool needs to run a turn. */
export interface AcpRun {
  /** The tool's name, for what the person reads ("Kimi stopped"). */
  name: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  /** Brokerage's tool names, as the bridge serves them: the only tools the agent may use. */
  tools: string[];
  /**
   * The other MCP servers the tool loads this turn (the person's own, read at turn start). A call that names one of
   * them is never Brokerage's, whatever its tool is called, and one that runs stops the turn.
   */
  otherServers?: string[];
  /** A session mode to switch to, when the tool offers modes (a Brokerage agent profile). */
  mode?: string;
  /** The config option ids this tool uses for its model and effort, when not the standard ones. */
  modelOption?: string;
  effortOption?: string;
}

/** Kinds of tool call that are the tool's own (ACP's ToolKind): never Brokerage's MCP tools. */
const OWN_KINDS = new Set(["read", "edit", "delete", "move", "search", "execute", "fetch"]);

class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) { super(message); }
}

/** One ACP connection to a spawned tool. */
export class AcpConnection {
  private next = 1;
  private pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  private buf = "";
  private stderr = "";
  private exited: Promise<number | null>;
  private child;
  onNotify: (method: string, params: Json) => void = () => {};
  onRequest: (method: string, params: Json) => Promise<Json> = async (method) => { throw new RpcError(-32601, `${method} isn't offered`); };

  constructor(path: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }) {
    this.child = spawn(path, args, { cwd: o.cwd, env: o.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.child.stdout.on("data", (d: Buffer) => this.read(d.toString("utf8")));
    this.child.stderr.on("data", (d: Buffer) => { this.stderr = (this.stderr + d.toString("utf8")).slice(-4_000); });
    this.child.stdin.on("error", () => {});
    this.exited = new Promise((resolve) => {
      this.child.on("error", (e) => { this.stderr += `\n${e.message}`; resolve(null); });
      this.child.on("close", (code) => {
        for (const p of this.pending.values()) p.reject(new RpcError(-1, "stopped"));
        this.pending.clear();
        resolve(code);
      });
    });
  }

  /** The end of what the tool said on stderr, for an error worth showing. */
  get said(): string { return this.stderr; }
  get done(): Promise<number | null> { return this.exited; }

  private read(chunk: string) {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let m: Message;
      try { m = JSON.parse(line) as Message; } catch { continue; }
      if (m.method && m.id != null) void this.answer(m.id, m.method, m.params ?? {});
      else if (m.method) this.onNotify(m.method, m.params ?? {});
      else if (typeof m.id === "number") {
        const p = this.pending.get(m.id);
        if (!p) continue;
        this.pending.delete(m.id);
        if (m.error) p.reject(new RpcError(m.error.code, m.error.message, m.error.data));
        else p.resolve(m.result ?? {});
      }
    }
  }

  private async answer(id: number | string, method: string, params: Json) {
    try {
      this.write({ jsonrpc: "2.0", id, result: await this.onRequest(method, params) });
    } catch (e) {
      const err = e instanceof RpcError ? e : new RpcError(-32603, e instanceof Error ? e.message : "failed");
      this.write({ jsonrpc: "2.0", id, error: { code: err.code, message: err.message } });
    }
  }

  private write(m: Json) {
    if (this.child.exitCode == null && this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(m)}\n`);
  }

  request(method: string, params: Json): Promise<Json> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: Json) { this.write({ jsonrpc: "2.0", method, params }); }

  close() {
    try { this.child.stdin.end(); } catch {}
    const t = setTimeout(() => { if (this.child.exitCode == null) this.child.kill("SIGTERM"); }, 1_500);
    void this.exited.then(() => clearTimeout(t));
  }

  kill() { if (this.child.exitCode == null) this.child.kill("SIGTERM"); }
}

/** The client's side of the handshake: no file system, no terminal; the tool's own sign-in runs elsewhere. */
export async function initialize(c: AcpConnection): Promise<Json> {
  return c.request("initialize", {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: "chance-brokerage", title: "Chance Brokerage", version: "1" },
  });
}

/** Brokerage's MCP server, as ACP describes one: the bridge on this computer, with its token. */
const mcpServers = (mcp: TurnInput["mcp"]) => [{ type: "http", name: "brokerage", url: mcp.url, headers: [{ name: "Authorization", value: `Bearer ${mcp.token}` }] }];

/**
 * The names a tool call goes by: whole words of its title and its other name fields (never what goes in, or comes
 * out), each also without the server's prefix the tools put on it ("mcp__brokerage__get_balances",
 * "brokerage_get_balances", "brokerage: get_balances").
 */
function namesOf(call: Json): Set<string> {
  const texts: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (typeof v === "string") texts.push(v);
    else if (v && typeof v === "object" && depth < 2) for (const [k, x] of Object.entries(v)) if (!SKIP.has(k)) walk(x, depth + 1);
  };
  walk(call, 0);
  const out = new Set<string>();
  for (const w of texts.flatMap((t) => t.toLowerCase().split(/[^a-z0-9_.-]+/))) {
    if (!w) continue;
    out.add(w);
    out.add(w.replace(/^(mcp__)?brokerage(__|_|-|\.)/, ""));
  }
  return out;
}
/** A tool call's parts that hold what goes in or comes out: an agent's words, never its name. */
const SKIP = new Set(["rawInput", "rawOutput", "content", "locations", "toolCallId", "status"]);

/**
 * A tool call that names an MCP server other than Brokerage's: "mcp__other__x", or one of the servers the tool loads
 * this turn, alone or as a prefix ("aws-mcp: x", "aws-mcp_x").
 */
export function fromOtherServer(call: Json, others: string[] = []): boolean {
  const names = namesOf(call);
  const theirs = others.map((o) => o.toLowerCase());
  for (const w of names) {
    const m = w.match(/^mcp__(.+?)__/);
    if (m && m[1] !== "brokerage") return true;
    if (theirs.some((o) => w === o || w.startsWith(`${o}_`) || w.startsWith(`${o}.`) || w.startsWith(`${o}-`))) return true;
  }
  return false;
}

/**
 * A tool call that's one of Brokerage's: not one of the tool's own kinds, not from another server, and named for one
 * of its tools exactly.
 */
export function isBrokerage(call: Json, tools: string[], others: string[] = []): boolean {
  if (OWN_KINDS.has(String(call.kind ?? "other"))) return false;
  if (fromOtherServer(call, others)) return false;
  const names = namesOf(call);
  return tools.some((t) => names.has(t.toLowerCase()));
}

/** The option to pick for a permission request: allow once for Brokerage's tools, refuse anything else. */
function choose(options: Json[], allow: boolean): string | null {
  const want = allow ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  for (const kind of want) {
    const o = options.find((x) => x.kind === kind);
    if (o) return String(o.optionId);
  }
  return null;
}

/** A config option the session offers (its model, its effort), and the value to set it to, when it has that value. */
function optionFor(options: Json[] | undefined, ids: string[], category: string, value: string): { configId: string; value: string } | null {
  if (!value || !options) return null;
  const o = options.find((x) => ids.includes(String(x.id)) || x.category === category);
  if (!o) return null;
  const values = (Array.isArray(o.options) ? o.options : []).flatMap((v) => {
    const r = v as Json;
    return Array.isArray(r.options) ? (r.options as Json[]) : [r];
  });
  return values.some((v) => String(v.value) === value) ? { configId: String(o.id), value } : null;
}

const authNeeded = (e: unknown) => e instanceof RpcError && (e.code === -32000 || /auth/i.test(e.message));

/** What an ACP tool's session offers, without a turn: its models and efforts (and whether it's signed in). */
export async function acpProbe(path: string, run: Pick<AcpRun, "args" | "env" | "modelOption" | "effortOption">, cwd: string): Promise<{ signedIn: boolean; models: { id: string; name: string }[]; efforts: string[] }> {
  const c = new AcpConnection(path, run.args, { cwd, env: run.env });
  const timer = setTimeout(() => c.kill(), 30_000);
  try {
    await initialize(c);
    const s = await c.request("session/new", { cwd, mcpServers: [] });
    const options = Array.isArray(s.configOptions) ? (s.configOptions as Json[]) : [];
    const flat = (o: Json | undefined) => (o && Array.isArray(o.options) ? (o.options as Json[]).flatMap((v) => (Array.isArray(v.options) ? (v.options as Json[]) : [v])) : []);
    const modelOpt = options.find((o) => o.id === (run.modelOption ?? "model") || o.category === "model");
    const effortOpt = options.find((o) => o.id === (run.effortOption ?? "thought_level") || o.category === "thought_level");
    let models = flat(modelOpt).map((v) => ({ id: String(v.value), name: String(v.name ?? v.value) }));
    // The older form: the session's models, apart from its config options.
    const legacy = s.models as Json | undefined;
    if (!models.length && legacy && Array.isArray(legacy.availableModels)) {
      models = (legacy.availableModels as Json[]).map((m) => ({ id: String(m.modelId), name: String(m.name ?? m.modelId) }));
    }
    const efforts = flat(effortOpt).map((v) => String(v.value));
    return { signedIn: true, models, efforts };
  } catch (e) {
    return { signedIn: !authNeeded(e), models: [], efforts: [] };
  } finally {
    clearTimeout(timer);
    c.close();
  }
}

/**
 * One turn on an ACP tool. A new session gets the agent's instructions with the first message; a known session is
 * loaded again when the tool can (its history replays, and is skipped here).
 */
export async function acpTurn(path: string, run: AcpRun, input: TurnInput): Promise<TurnOutput> {
  const c = new AcpConnection(path, run.args, { cwd: input.cwd, env: run.env });
  let sessionId: string | null = null;
  let replaying = false;
  let reply = "";
  let lastText = "";
  let foreign: string | null = null;

  c.onNotify = (method, params) => {
    if (method !== "session/update" || replaying) return;
    const u = (params.update ?? {}) as Json;
    const kind = String(u.sessionUpdate ?? "");
    if (kind === "agent_message_chunk") {
      const content = (u.content ?? {}) as Json;
      if (content.type === "text" && typeof content.text === "string") {
        reply += content.text;
        lastText += content.text;
        input.onText(content.text);
      }
    } else if (kind === "tool_call" || kind === "tool_call_update") {
      lastText = "";
      // A tool of its own got started without asking: the turn stops here.
      const status = String(u.status ?? "");
      const theirs = OWN_KINDS.has(String(u.kind ?? "")) || fromOtherServer(u, run.otherServers);
      if (!foreign && (status === "in_progress" || status === "completed") && theirs && !isBrokerage(u, run.tools, run.otherServers)) {
        foreign = String(u.title ?? u.kind);
        if (sessionId) c.notify("session/cancel", { sessionId });
        setTimeout(() => c.kill(), 1_500);
      }
    }
  };
  c.onRequest = async (method, params) => {
    if (method === "session/request_permission") {
      const call = (params.toolCall ?? {}) as Json;
      const options = Array.isArray(params.options) ? (params.options as Json[]) : [];
      const id = choose(options, isBrokerage(call, run.tools, run.otherServers));
      return id ? { outcome: { outcome: "selected", optionId: id } } : { outcome: { outcome: "cancelled" } };
    }
    // No file system, no terminal: the agent works only through Brokerage.
    throw new RpcError(-32601, `${method} isn't offered here`);
  };

  const stop = () => { if (sessionId) c.notify("session/cancel", { sessionId }); setTimeout(() => c.kill(), 2_000); };
  input.signal.addEventListener("abort", stop, { once: true });
  try {
    const init = await initialize(c);
    const caps = (init.agentCapabilities ?? {}) as Json;
    const mcpCaps = (caps.mcpCapabilities ?? {}) as Json;
    if (mcpCaps.http === false) return { reply: "", error: `This version of ${run.name} can't reach Brokerage's tools. Update it, then try again.`, session: null };
    let s: Json;
    if (input.resume && caps.loadSession === true) {
      replaying = true;
      try {
        s = await c.request("session/load", { sessionId: input.resume, cwd: input.cwd, mcpServers: mcpServers(input.mcp) });
        sessionId = input.resume;
      } catch {
        return { reply: "", error: "The session wasn't found.", session: null };
      } finally {
        replaying = false;
      }
    } else {
      s = await c.request("session/new", { cwd: input.cwd, mcpServers: mcpServers(input.mcp) });
      sessionId = String(s.sessionId ?? "");
    }
    input.onSession(sessionId!);
    const options = Array.isArray(s.configOptions) ? (s.configOptions as Json[]) : undefined;
    // A Brokerage agent profile, when the tool has one for it (its own tools turned off).
    if (run.mode) await c.request("session/set_mode", { sessionId, modeId: run.mode }).catch(() => undefined);
    const model = optionFor(options, [run.modelOption ?? "model"], "model", input.model);
    if (model) await c.request("session/set_config_option", { sessionId, ...model }).catch(() => undefined);
    else if (input.model) await c.request("session/set_model", { sessionId, modelId: input.model }).catch(() => undefined);
    const effort = optionFor(options, [run.effortOption ?? "thought_level"], "thought_level", input.effort);
    if (effort) await c.request("session/set_config_option", { sessionId, ...effort }).catch(() => undefined);
    const text = input.resume ? input.prompt : `<instructions>\n${input.system}\n</instructions>\n\n${input.prompt}`;
    const r = await c.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] });
    if (foreign) return { reply: reply.trim(), error: `${run.name} started a tool of its own (${foreign}), so the turn was stopped. Agents only use Brokerage's tools.`, session: sessionId };
    const why = String(r.stopReason ?? "end_turn");
    if (input.signal.aborted || why === "cancelled") return { reply: reply.trim(), error: "Stopped.", session: sessionId };
    if (why === "refusal") return { reply: reply.trim(), error: `${run.name} declined to answer.`, session: sessionId };
    // The reply is what it said after its last tool call; earlier words were said along the way and already shown.
    return { reply: lastText.trim(), error: null, session: sessionId };
  } catch (e) {
    if (input.signal.aborted) return { reply: reply.trim(), error: "Stopped.", session: sessionId };
    if (foreign) return { reply: reply.trim(), error: `${run.name} started a tool of its own (${foreign}), so the turn was stopped. Agents only use Brokerage's tools.`, session: sessionId };
    if (authNeeded(e)) return { reply: "", error: `${run.name} isn't signed in. Sign in to it in Settings.`, session: null };
    const said = c.said.trim().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 240);
    return { reply: reply.trim(), error: e instanceof Error && e.message !== "stopped" ? e.message : said || `${run.name} stopped.`, session: sessionId };
  } finally {
    input.signal.removeEventListener("abort", stop);
    c.close();
  }
}
