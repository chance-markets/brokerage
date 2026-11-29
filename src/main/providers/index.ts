/**
 * The AI tools an agent can run on, each driven the way its own docs describe:
 *   Claude Code  `claude -p --output-format stream-json`, MCP from --mcp-config, the person's own sign-in
 *                (`claude auth login`), or an Anthropic API key they give this app. This app never reads or touches
 *                Claude's credentials: it only starts the `claude` they installed.
 *   Codex        `codex exec --json`, MCP through -c overrides, its own sign-in (`codex login`) or a key.
 *   Grok Build   `grok --output-format streaming-messages-json`, MCP from the agent folder's .grok/config.toml,
 *                its own sign-in (`grok login`) or an xAI key.
 * An agent here works only through Brokerage: each tool runs with its built-in tools off (no shell, files, browser or
 * web), without the person's own MCP servers, plugins, hooks, rules or memory, and with only Brokerage's tools allowed.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProviderId } from "@shared/contract";
import { childEnv, findBin } from "../paths";
import { json, run, streamLines } from "../proc";
import { ACP_PROVIDERS } from "./acp-tools";
import { toolSignIn } from "./signin";
import { finish, freshState, readAnthropicLine, readCodexLine } from "./streams";
import type { Provider, TurnInput, TurnOutput } from "./types";

const win = process.platform === "win32";
/** How long a Brokerage call may wait on the owner (a yes, or an answer) before the AI gives up on it. */
const WAIT_SEC = 3600;

/** A file of the turn's own in the agent's folder (a command line can't hold long text everywhere), removed after. */
function turnFile(dir: string, name: string, text: string): string {
  const file = join(dir, name);
  writeFileSync(file, text, { mode: 0o600 });
  return file;
}

/** A picture as Claude's Messages format carries it, from its data: address. */
function pictureBlock(url: string) {
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(url);
  return m ? { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } } : null;
}

/** The first line a tool prints for --version. */
async function versionOf(path: string): Promise<string | null> {
  const r = await run(path, ["--version"], { env: childEnv(), timeoutMs: 15_000 });
  const line = (r.stdout || r.stderr).trim().split("\n")[0]?.trim();
  return r.code === 0 && line ? line.slice(0, 80) : null;
}

/** An install script or package manager, run in a login shell. */
async function shellInstall(script: string): Promise<{ ok: boolean; note: string | null }> {
  const r = win
    ? await run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], { env: childEnv(), timeoutMs: 10 * 60_000 })
    : await run(process.env.SHELL || "/bin/zsh", ["-lc", script], { env: childEnv(), timeoutMs: 10 * 60_000 });
  if (r.code === 0) return { ok: true, note: null };
  const tail = (r.stderr || r.stdout).trim().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 240);
  return { ok: false, note: tail || "The install didn't finish." };
}

/** Run a turn, streaming the reply, and stop the tool if the person stops it. */
async function streamTurn(path: string, args: string[], input: TurnInput, env: NodeJS.ProcessEnv, read: typeof readAnthropicLine, stdin?: string): Promise<TurnOutput> {
  const s = freshState();
  const p = streamLines(path, args, { cwd: input.cwd, env, input: stdin }, (line) => {
    const e = json(line);
    if (!e) return;
    const before = s.session;
    const text = read(e, s);
    if (s.session && s.session !== before) input.onSession(s.session);
    if (text) input.onText(text);
  });
  const stop = () => p.kill();
  input.signal.addEventListener("abort", stop, { once: true });
  const { code, stderr } = await p.done;
  input.signal.removeEventListener("abort", stop);
  if (input.signal.aborted) return { reply: (s.result ?? s.lastText).trim(), error: "Stopped.", session: s.session, limit: s.limit };
  const { reply, error } = finish(s, code, stderr);
  return { reply, error, session: s.session, limit: s.limit };
}

const claude: Provider = {
  id: "claude",
  name: "Claude",
  bin: "claude",
  keyName: "Anthropic API key",
  version: versionOf,
  async signedIn(path) {
    const r = await run(path, ["auth", "status"], { env: childEnv(), timeoutMs: 15_000 });
    return r.code === 0;
  },
  install: () => shellInstall(win ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash"),
  signIn(path, open, progress) {
    return toolSignIn("claude", path, ["auth", "login", "--claudeai"], {
      open,
      progress,
      signedIn: () => this.signedIn(path),
      pageThroughBrowserOnly: true,
      failure: (said) => (/couldn.t save your login/i.test(said) ? "Claude Code couldn't save your sign-in. Try again, or use an API key." : null),
    });
  },
  async models() {
    return {
      models: [{ id: "", name: "Claude Code's default" }, { id: "opus", name: "Opus" }, { id: "sonnet", name: "Sonnet" }, { id: "haiku", name: "Haiku" }, { id: "fable", name: "Fable" }],
      efforts: ["low", "medium", "high", "xhigh", "max"],
    };
  },
  async turn(path, input) {
    const system = turnFile(input.cwd, ".brokerage-system.md", input.system);
    // The bridge's key goes in a file only this person can read, never on the command line other programs can see.
    const mcp = turnFile(input.cwd, ".brokerage-mcp.json", JSON.stringify({ mcpServers: { brokerage: { type: "http", url: input.mcp.url, headers: { Authorization: `Bearer ${input.mcp.token}` } } } }));
    const args = [
      // With pictures, the words go in as one stream-json message that carries them.
      "-p", "--input-format", input.pictures?.length ? "stream-json" : "text", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
      "--system-prompt-file", system,
      // Only Brokerage's server; none of the person's settings, hooks, plugins, memory files, skills or commands.
      "--mcp-config", mcp, "--strict-mcp-config",
      "--setting-sources=", "--disable-slash-commands",
      "--tools", "",
      "--allowedTools", "mcp__brokerage",
      "--permission-mode", "dontAsk",
      ...(input.model ? ["--model", input.model] : []),
      ...(input.effort ? ["--effort", input.effort] : []),
      ...(input.resume ? ["--resume", input.resume] : []),
    ];
    // A call can wait on the owner (a yes, an answer): the tool call waits with it.
    const env = childEnv({ MCP_TOOL_TIMEOUT: String(WAIT_SEC * 1000), ANTHROPIC_API_KEY: input.key ?? undefined });
    try {
      const pictures = (input.pictures ?? []).map(pictureBlock).filter(Boolean);
      const stdin = pictures.length
        ? `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: input.prompt }, ...pictures] } })}\n`
        : input.prompt;
      return await streamTurn(path, args, input, env, readAnthropicLine, stdin);
    } finally {
      rmSync(system, { force: true });
      rmSync(mcp, { force: true });
    }
  },
};

const codex: Provider = {
  id: "codex",
  name: "Codex",
  bin: "codex",
  keyName: "OpenAI API key",
  version: versionOf,
  async signedIn(path) {
    const r = await run(path, ["login", "status"], { env: childEnv(), timeoutMs: 15_000 });
    return r.code === 0;
  },
  async install() {
    if (findBin("npm")) return shellInstall("npm install -g @openai/codex");
    if (findBin("brew")) return shellInstall("brew install --cask codex");
    return { ok: false, note: "Codex installs with npm (Node.js) or Homebrew. Install one of them, then try again." };
  },
  signIn(path, open, progress) {
    return toolSignIn(this.id, path, ["login"], { open, progress, signedIn: () => this.signedIn(path) });
  },
  async models() {
    return { models: [{ id: "", name: "Codex's default" }], efforts: ["low", "medium", "high", "xhigh"] };
  },
  turn(path, input) {
    const toml = (v: string) => JSON.stringify(v);
    // Codex's built-in tools that reach past Brokerage, all off (unknown names are ignored by older versions).
    const off = ["shell_tool", "unified_exec", "apps", "plugins", "browser_use", "computer_use", "in_app_browser", "image_generation", "multi_agent", "view_image", "memories"];
    const opts = [
      // The person's own config (their MCP servers, plugins, profiles) stays out; the sign-in still works.
      "--json", "--skip-git-repo-check", "--ignore-user-config", "-s", "read-only", "-C", input.cwd,
      "-c", `approval_policy=${toml("never")}`,
      "-c", `web_search=${toml("disabled")}`,
      ...off.flatMap((f) => ["-c", `features.${f}=false`]),
      "-c", `mcp_servers.brokerage.url=${toml(input.mcp.url)}`,
      "-c", `mcp_servers.brokerage.bearer_token_env_var=${toml("BROKERAGE_MCP_TOKEN")}`,
      "-c", `mcp_servers.brokerage.default_tools_approval_mode=${toml("approve")}`,
      "-c", `mcp_servers.brokerage.tool_timeout_sec=${WAIT_SEC}`,
      ...(input.model ? ["-m", input.model] : []),
      ...(input.effort ? ["-c", `model_reasoning_effort=${toml(input.effort)}`] : []),
    ];
    // Codex has no system prompt flag: a new session starts with the agent's instructions.
    const prompt = input.resume ? input.prompt : `<instructions>\n${input.system}\n</instructions>\n\n${input.prompt}`;
    // Pictures go to Codex as files of the turn's own in the agent's folder (-i), removed after.
    const files = (input.pictures ?? []).flatMap((url, i) => {
      const m = /^data:image\/(png|jpeg|webp|gif);base64,(.+)$/.exec(url);
      if (!m) return [];
      const file = join(input.cwd, `.brokerage-picture-${i + 1}.${m[1] === "jpeg" ? "jpg" : m[1]}`);
      writeFileSync(file, Buffer.from(m[2], "base64"), { mode: 0o600 });
      return [file];
    });
    const args = ["exec", ...opts, ...files.flatMap((f) => ["-i", f]), ...(input.resume ? ["resume", input.resume] : []), "-"];
    const env = childEnv({ BROKERAGE_MCP_TOKEN: input.mcp.token, CODEX_API_KEY: input.key ?? undefined });
    return streamTurn(path, args, input, env, readCodexLine, prompt).finally(() => {
      for (const f of files) rmSync(f, { force: true });
    });
  },
};

const grok: Provider = {
  id: "grok",
  name: "Grok",
  bin: "grok",
  keyName: "xAI API key",
  version: versionOf,
  async signedIn(path) {
    // Grok has no status command: its model list says when it isn't signed in (and still exits 0).
    const r = await run(path, ["models"], { env: childEnv(), timeoutMs: 20_000 });
    return r.code === 0 && !/not (authenticated|signed in|logged in)/i.test(`${r.stdout}\n${r.stderr}`);
  },
  install: () => shellInstall(win ? "irm https://x.ai/cli/install.ps1 | iex" : "curl -fsSL https://x.ai/cli/install.sh | bash"),
  signIn(path, open, progress) {
    return toolSignIn(this.id, path, ["login"], { open, progress, signedIn: () => this.signedIn(path) });
  },
  async models(path) {
    const r = await run(path, ["models"], { env: childEnv(), timeoutMs: 20_000 });
    const ids = r.code === 0 ? [...new Set((r.stdout.match(/\bgrok-[\w.-]+/g) ?? []))].slice(0, 20) : [];
    return { models: [{ id: "", name: "Grok's default" }, ...ids.map((id) => ({ id, name: id }))], efforts: ["low", "medium", "high"] };
  },
  async turn(path, input) {
    // Grok reads MCP servers from the folder it works in; the token comes from the environment, never the file.
    const dir = join(input.cwd, ".grok");
    mkdirSync(dir, { recursive: true });
    const config = join(dir, "config.toml");
    writeFileSync(config, grokConfig(input.mcp.url, await grokServers(path, input.cwd)), { mode: 0o600 });
    const prompt = turnFile(input.cwd, ".brokerage-prompt.md", input.prompt);
    const args = [
      "--prompt-file", prompt, "--output-format", "streaming-messages-json", "--include-partial-messages",
      "--cwd", input.cwd, "--system-prompt-override", input.system,
      // No shell, files, web or helpers: a harmless built-in stands in for "none", and only Brokerage's tools may run.
      "--tools", "todo_write", "--disable-web-search", "--no-subagents",
      "--permission-mode", "dontAsk", "--allow", "MCPTool(brokerage__*)",
      ...(input.model ? ["-m", input.model] : []),
      ...(input.effort ? ["--reasoning-effort", input.effort] : []),
      ...(input.resume ? ["-r", input.resume] : []),
    ];
    const env = childEnv({ BROKERAGE_MCP_TOKEN: input.mcp.token, XAI_API_KEY: input.key ?? undefined, ...GROK_QUIET });
    try {
      return await streamTurn(path, args, input, env, readAnthropicLine);
    } finally {
      rmSync(config, { force: true });
      rmSync(prompt, { force: true });
    }
  },
};

/** What Grok would otherwise bring along from Claude and Cursor (their rules, memory files, hooks, servers, skills). */
const GROK_QUIET: Record<string, string> = {
  GROK_MEMORY: "0",
  ...Object.fromEntries(["CLAUDE", "CURSOR"].flatMap((v) => ["AGENTS", "HOOKS", "MCPS", "RULES", "SKILLS"].map((k) => [`GROK_${v}_${k}_ENABLED`, "false"]))),
};

interface GrokServer { name?: unknown; url?: unknown; command?: unknown; args?: unknown; enabled?: unknown }

/** The person's own Grok MCP servers, to switch off in the agent's folder. */
async function grokServers(path: string, cwd: string): Promise<GrokServer[]> {
  const r = await run(path, ["mcp", "list", "--json"], { cwd, env: childEnv(GROK_QUIET), timeoutMs: 20_000 });
  try {
    const list = JSON.parse(r.stdout) as unknown;
    return Array.isArray(list) ? (list as GrokServer[]).filter((x) => x && typeof x.name === "string" && x.name !== "brokerage" && x.enabled !== false) : [];
  } catch {
    return [];
  }
}

/** Brokerage's server for this turn, and every other server named again here, switched off. */
export function grokConfig(url: string, others: GrokServer[]): string {
  const q = (v: string) => JSON.stringify(v);
  const out = [`[mcp_servers.brokerage]`, `url = ${q(url)}`, `headers = { "Authorization" = "Bearer \${BROKERAGE_MCP_TOKEN}" }`, `tool_timeout_sec = ${WAIT_SEC}`, ""];
  for (const x of others) {
    const name = String(x.name);
    const how = typeof x.url === "string" ? [`url = ${q(x.url)}`]
      : typeof x.command === "string" ? [`command = ${q(x.command)}`, ...(Array.isArray(x.args) ? [`args = ${JSON.stringify(x.args.map(String))}`] : [])]
      : null;
    if (!how) continue;
    out.push(`[mcp_servers.${q(name)}]`, ...how, "enabled = false", "");
  }
  return out.join("\n");
}

export const PROVIDERS = { claude, codex, grok, ...ACP_PROVIDERS } as Record<ProviderId, Provider>;
/** In the order the app lists them: the three it began with, then the others (the free one first). */
export const PROVIDER_IDS: ProviderId[] = ["claude", "codex", "grok", "opencode", "kimi", "cursor", "copilot"];
export { cancelSignIn } from "./signin";
