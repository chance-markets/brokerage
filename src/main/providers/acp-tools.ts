/**
 * The AIs driven over ACP, beyond Claude Code, Codex and Grok:
 *   OpenCode        `opencode acp`, its free models with no account. Brokerage's own OpenCode settings (a config home
 *                   of its own, so none of the person's MCP servers, plugins or rules load): every tool denied but
 *                   Brokerage's (`brokerage_*`), in a `brokerage` agent that's the default.
 *   Kimi Code       `kimi acp`, the person's Kimi sign-in. A Kimi home of Brokerage's own with their sign-in and models
 *                   linked in, and [tools] enabled = Brokerage's MCP tools only (Kimi's global allowlist).
 *   Cursor          `cursor-agent acp`, the person's Cursor sign-in or an API key. The agent's folder carries Cursor's
 *                   project permissions: no shell, no reading or writing files, no web.
 *   GitHub Copilot  `copilot --acp`, the person's Copilot sign-in or a GitHub token. Its shell, file writes and web
 *                   are denied, and its built-in and the person's own MCP servers are off.
 * Every one also runs under the ACP client's rules (acp.ts): no file system or terminal offered, permission only for
 * Brokerage's tools, and a turn where the tool starts one of its own is stopped.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ProviderId } from "@shared/contract";
import { childEnv, findBin } from "../paths";
import { run } from "../proc";
import { acpProbe, acpTurn } from "./acp";
import { toolSignIn } from "./signin";
import { kimiConfig } from "./kimi-config";
import type { Provider, TurnInput } from "./types";

const win = process.platform === "win32";

/** A tool's own home for Brokerage's agents: beside the agents' folders when there's a turn, else a temporary one. */
function homeFor(tool: string, cwd?: string): string {
  const dir = cwd ? join(dirname(dirname(cwd)), "ai", tool) : join(tmpdir(), "chance-brokerage-ai", tool);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

async function versionOf(path: string): Promise<string | null> {
  const r = await run(path, ["--version"], { env: childEnv(), timeoutMs: 15_000 });
  const line = (r.stdout || r.stderr).trim().split("\n")[0]?.trim();
  return r.code === 0 && line ? line.slice(0, 80) : null;
}

async function shellInstall(script: string): Promise<{ ok: boolean; note: string | null }> {
  const r = win
    ? await run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], { env: childEnv(), timeoutMs: 10 * 60_000 })
    : await run(process.env.SHELL || "/bin/zsh", ["-lc", script], { env: childEnv(), timeoutMs: 10 * 60_000 });
  if (r.code === 0) return { ok: true, note: null };
  const tail = (r.stderr || r.stdout).trim().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 240);
  return { ok: false, note: tail || "The install didn't finish." };
}

/** A tool's models and efforts, read from a session it opens without a turn; kept for ten minutes. */
const listed = new Map<string, { at: number; v: { models: { id: string; name: string }[]; efforts: string[] } }>();
async function probeModels(key: string, path: string, args: string[], env: NodeJS.ProcessEnv, cwd: string, def: string, efforts: string[] = []) {
  const hit = listed.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.v;
  const p = await acpProbe(path, { args, env }, cwd);
  const v = { models: [{ id: "", name: def }, ...p.models], efforts: p.efforts.length ? p.efforts : efforts };
  if (p.models.length) listed.set(key, { at: Date.now(), v });
  return v;
}

/* ── OpenCode ── */

const BROKERAGE_ONLY = [
  { action: "*", resource: "*", effect: "deny" },
  { action: "brokerage_*", resource: "*", effect: "allow" },
];
const OPENCODE_SETTINGS = {
  $schema: "https://opencode.ai/config.json",
  update: "disable",
  snapshots: false,
  default_agent: "brokerage",
  permissions: BROKERAGE_ONLY,
  agents: {
    brokerage: {
      description: "A Chance Brokerage agent: it works only through Brokerage's tools.",
      mode: "primary",
      permissions: BROKERAGE_ONLY,
    },
  },
};

/** OpenCode's environment for Brokerage: a config home of its own (the person's sign-ins stay where they are). */
function openCodeEnv(cwd?: string): NodeJS.ProcessEnv {
  const home = homeFor("opencode", cwd);
  const dir = join(home, "opencode");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "opencode.json"), JSON.stringify(OPENCODE_SETTINGS, null, 2), { mode: 0o600 });
  return childEnv({ XDG_CONFIG_HOME: home, OPENCODE_DISABLE_AUTOUPDATE: "1" });
}

const opencode: Provider = {
  id: "opencode",
  name: "OpenCode",
  bin: "opencode",
  keyName: null,
  free: true,
  version: versionOf,
  // Its free models need no account.
  signedIn: async () => true,
  install: () => shellInstall(win ? "npm install -g @opencode/cli" : "curl -fsSL https://opencode.ai/v2/install | bash"),
  signIn: async () => ({ ok: true, note: null }),
  models: (path) => probeModels("opencode", path, ["acp"], openCodeEnv(), homeFor("opencode-probe"), "OpenCode's default"),
  turn: (path, input: TurnInput) =>
    acpTurn(path, { name: "OpenCode", args: ["acp"], env: openCodeEnv(input.cwd), tools: input.tools }, input),
};

/* ── Kimi Code ── */

const kimiOwnHome = () => process.env.KIMI_CODE_HOME?.trim() || join(homedir(), ".kimi-code");

/** A link to the person's own file, or a copy where links can't be made. */
function linkIn(src: string, dst: string): void {
  if (!existsSync(src)) return;
  try { lstatSync(dst); return; } catch {}
  const dir = statSync(src).isDirectory();
  try {
    symlinkSync(src, dst, dir ? (win ? "junction" : "dir") : "file");
  } catch {
    if (!dir) copyFileSync(src, dst);
  }
}

/** Kimi's home for Brokerage: the person's sign-in linked in, and Brokerage's settings made from theirs. */
function kimiHome(cwd?: string): string {
  const home = homeFor("kimi", cwd);
  const own = kimiOwnHome();
  for (const f of ["credentials", "device_id", "region"]) linkIn(join(own, f), join(home, f));
  let cfg = "";
  try { cfg = readFileSync(join(own, "config.toml"), "utf8"); } catch {}
  writeFileSync(join(home, "config.toml"), kimiConfig(cfg), { mode: 0o600 });
  return home;
}

/** The person's Kimi models and efforts, from their own settings. */
function kimiModels(): { models: { id: string; name: string }[]; efforts: string[] } {
  let cfg = "";
  try { cfg = readFileSync(join(kimiOwnHome(), "config.toml"), "utf8"); } catch {}
  const models: { id: string; name: string }[] = [{ id: "", name: "Kimi's default" }];
  const efforts = new Set<string>();
  for (const block of cfg.split(/\n(?=\[)/)) {
    const id = block.match(/^\[\s*models\.(?:"([^"]+)"|([\w.-]+))\s*\]/)?.slice(1).find(Boolean);
    if (!id) continue;
    models.push({ id, name: block.match(/^\s*display_name\s*=\s*"([^"]+)"/m)?.[1] ?? id });
    for (const e of block.match(/^\s*support_efforts\s*=\s*\[([^\]]*)\]/m)?.[1].match(/"([^"]+)"/g) ?? []) efforts.add(e.replace(/"/g, ""));
  }
  return { models, efforts: [...efforts] };
}

const kimi: Provider = {
  id: "kimi",
  name: "Kimi",
  bin: "kimi",
  keyName: null,
  version: versionOf,
  async signedIn() {
    return existsSync(join(kimiOwnHome(), "credentials", "kimi-code.json"));
  },
  install: () => shellInstall(win ? "irm https://code.kimi.com/kimi-code/install.ps1 | iex" : "curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash"),
  async signIn(path, open, progress) {
    return toolSignIn("kimi", path, ["login"], { open, progress, signedIn: () => this.signedIn(path), env: { KIMI_CLI_NO_AUTO_UPDATE: "1" } });
  },
  models: async () => kimiModels(),
  turn: (path, input) =>
    acpTurn(path, { name: "Kimi", args: ["acp"], env: childEnv({ KIMI_CODE_HOME: kimiHome(input.cwd), KIMI_CLI_NO_AUTO_UPDATE: "1" }), tools: input.tools }, input),
};

/* ── Cursor ── */

/** The MCP servers Cursor would load for an agent besides Brokerage's: the person's own, and any in the folder. */
export function cursorOtherServers(cwd: string, home = homedir()): string[] {
  const names = new Set<string>();
  for (const file of [join(home, ".cursor", "mcp.json"), join(cwd, ".cursor", "mcp.json")]) {
    try {
      const v = JSON.parse(readFileSync(file, "utf8")) as { mcpServers?: Record<string, unknown> };
      for (const n of Object.keys(v.mcpServers ?? {})) if (n !== "brokerage") names.add(n);
    } catch { /* none there */ }
  }
  return [...names];
}

/**
 * Cursor's project permissions for a turn, made from the tool list it will have: Brokerage's tools allowed, every
 * other MCP server's tools denied by name (Cursor loads the person's own), and no shell, files or web.
 */
export function cursorPermissions(others: string[]) {
  return {
    permissions: {
      allow: ["Mcp(brokerage:*)"],
      deny: ["Shell(*)", "Read(**)", "Write(**)", "WebFetch(*)", ...others.map((n) => `Mcp(${n}:*)`)],
    },
  };
}

const cursor: Provider = {
  id: "cursor",
  name: "Cursor",
  bin: "cursor-agent",
  keyName: "Cursor API key",
  version: versionOf,
  async signedIn(path) {
    const r = await run(path, ["status"], { env: childEnv(), timeoutMs: 20_000 });
    const said = `${r.stdout}\n${r.stderr}`;
    if (/not (logged|signed) in|log ?in required|unauthenticated/i.test(said)) return false;
    return /logged in|signed in/i.test(said) ? true : r.code === 0 ? null : false;
  },
  install: () => shellInstall(win ? "irm 'https://cursor.com/install?win32=true' | iex" : "curl https://cursor.com/install -fsS | bash"),
  async signIn(path, open, progress) {
    return toolSignIn("cursor", path, ["login"], { open, progress, signedIn: () => this.signedIn(path) });
  },
  models: (path) => probeModels("cursor", path, ["acp"], childEnv(), homeFor("cursor-probe"), "Cursor's default"),
  turn(path, input) {
    // Cursor's project permissions, in the agent's own folder, from the servers it would load this turn.
    const others = cursorOtherServers(input.cwd);
    mkdirSync(join(input.cwd, ".cursor"), { recursive: true });
    writeFileSync(join(input.cwd, ".cursor", "cli.json"), JSON.stringify(cursorPermissions(others), null, 2));
    return acpTurn(path, { name: "Cursor", args: ["acp"], env: childEnv({ CURSOR_API_KEY: input.key ?? undefined }), tools: input.tools, otherServers: others }, input);
  },
};

/* ── GitHub Copilot ── */

const copilotHome = () => process.env.COPILOT_HOME?.trim() || join(homedir(), ".copilot");

/** The person's own MCP servers for Copilot, by name, so each can be switched off for an agent's run. */
function copilotOwnServers(): string[] {
  try {
    const v = JSON.parse(readFileSync(join(copilotHome(), "mcp-config.json"), "utf8")) as { mcpServers?: Record<string, unknown> };
    return Object.keys(v.mcpServers ?? {}).filter((n) => /^[\w .-]{1,80}$/.test(n));
  } catch {
    return [];
  }
}

const copilotArgs = (effort: string) => [
  "--acp",
  "--no-auto-update",
  "--disable-builtin-mcps",
  ...copilotOwnServers().map((n) => `--disable-mcp-server=${n}`),
  "--deny-tool=shell",
  "--deny-tool=write",
  "--deny-tool=url",
  ...(effort ? [`--effort=${effort}`] : []),
];

const copilot: Provider = {
  id: "copilot",
  name: "GitHub Copilot",
  bin: "copilot",
  keyName: "GitHub token",
  version: versionOf,
  async signedIn() {
    if (process.env.COPILOT_GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN) return true;
    try {
      const cfg = readFileSync(join(copilotHome(), "config.json"), "utf8");
      return /"logged_in_users"\s*:\s*\[\s*\{/.test(cfg) || /"last_logged_in_user"\s*:\s*\{/.test(cfg);
    } catch {
      return false;
    }
  },
  install: () => shellInstall(win || findBin("npm") ? "npm install -g @github/copilot" : "curl -fsSL https://gh.io/copilot-install | bash"),
  async signIn(path, open, progress) {
    return toolSignIn("copilot", path, ["login"], { open, progress, signedIn: () => this.signedIn(path), env: { COPILOT_AUTO_UPDATE: "false" } });
  },
  models: (path) => probeModels("copilot", path, copilotArgs(""), childEnv({ COPILOT_AUTO_UPDATE: "false" }), homeFor("copilot-probe"), "Copilot's default", ["low", "medium", "high", "xhigh"]),
  turn: (path, input) =>
    acpTurn(path, {
      name: "GitHub Copilot",
      args: copilotArgs(input.effort),
      env: childEnv({ COPILOT_AUTO_UPDATE: "false", COPILOT_GITHUB_TOKEN: input.key ?? undefined }),
      tools: input.tools,
      otherServers: copilotOwnServers(),
    }, { ...input, effort: "" }),
};

export const ACP_PROVIDERS: Partial<Record<ProviderId, Provider>> = { opencode, kimi, cursor, copilot };
