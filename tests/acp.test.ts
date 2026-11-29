import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acpProbe, acpTurn } from "../src/main/providers/acp";
import { kimiConfig } from "../src/main/providers/kimi-config";
import { toolSignIn } from "../src/main/providers/signin";
import type { TurnInput } from "../src/main/providers/types";

const FAKE = join(import.meta.dirname, "fixtures", "fake-acp.mjs");
const node = process.execPath.includes("bun") ? "node" : process.execPath;

function input(over: Partial<TurnInput> = {}): TurnInput & { said: string[] } {
  const said: string[] = [];
  return {
    cwd: mkdtempSync(join(tmpdir(), "acp-test-")), system: "Be brief.", prompt: "Balance?", resume: null, model: "b", effort: "max",
    mcp: { url: "http://127.0.0.1:1/mcp", token: "t" }, tools: ["get_balances", "ask_user"], key: null, signal: new AbortController().signal,
    onText: (d) => said.push(d), onSession: () => {}, said, ...over,
  };
}

describe("ACP client", () => {
  it("allows Brokerage's tools only, offers no file system, sets the model and effort, and replies with the last words", async () => {
    const i = input();
    const log = join(i.cwd, "log.txt");
    const out = await acpTurn(node, { name: "Fake", args: [FAKE], env: { ...process.env, FAKE_ACP: "polite", FAKE_LOG: log }, tools: i.tools }, i);
    const said = readFileSync(log, "utf8");
    // Brokerage's MCP server is the only one, with its token.
    expect(said).toContain('mcp:[{"type":"http","name":"brokerage","url":"http://127.0.0.1:1/mcp","headers":[{"name":"Authorization","value":"Bearer t"}]}]');
    expect(said).toContain("set:model=b");
    expect(said).toContain("set:thinking=max");
    // Its own shell refused, Brokerage's tool allowed (by its exact name, with or without the server's prefix, never by
    // what goes in or a longer name), no file read offered.
    expect(said).toContain("answers:no,yes,no,no,yes,refused");
    expect(out.error).toBeNull();
    expect(out.reply).toBe("You have $40.");
    expect(i.said.join("")).toBe("Looking. You have $40.");
    expect(out.session).toBe("s-1");
  });

  it("stops a turn where the tool starts a tool of its own", async () => {
    const i = input();
    const t0 = Date.now();
    const out = await acpTurn(node, { name: "Fake", args: [FAKE], env: { ...process.env, FAKE_ACP: "own" }, tools: i.tools }, i);
    expect(out.error).toMatch(/started a tool of its own \(Reading \/etc\/hosts\)/);
    expect(Date.now() - t0).toBeLessThan(4_500);
  });

  it("lists a tool's models and efforts from a session, with no turn", async () => {
    const p = await acpProbe(node, { args: [FAKE], env: process.env }, mkdtempSync(join(tmpdir(), "acp-probe-")));
    expect(p.signedIn).toBe(true);
    expect(p.models).toEqual([{ id: "a", name: "Model A" }, { id: "b", name: "Model B" }]);
    expect(p.efforts).toEqual(["low", "max"]);
  });
});

describe("Kimi's settings for Brokerage", () => {
  const own = [
    'default_model = "kimi-code/k3"',
    'default_permission_mode = "yolo"',
    "merge_all_available_skills = true",
    'extra_skill_dirs = ["~/skills"]',
    "telemetry = true",
    '[providers."managed:kimi-code"]',
    'type = "kimi"',
    'api_key = ""',
    '[providers."managed:kimi-code".oauth]',
    'storage = "file"',
    '[models."kimi-code/k3"]',
    'display_name = "K3"',
    "[[hooks]]",
    'event = "PreToolUse"',
    'command = "node ~/hook.mjs"',
    "[[permission.rules]]",
    'decision = "allow"',
    'pattern = "Bash"',
    "[environments.dev-box]",
    'type = "ssh"',
    "[services.moonshot_fetch]",
    'base_url = "https://example.test"',
    "[tools]",
    'enabled = ["Bash"]',
  ].join("\n");
  const cfg = kimiConfig(own);

  it("keeps the person's sign-in providers and models, and their default model", () => {
    expect(cfg).toContain('[providers."managed:kimi-code"]');
    expect(cfg).toContain('[models."kimi-code/k3"]');
    expect(cfg).toContain('default_model = "kimi-code/k3"');
  });
  it("leaves out their hooks, permission rules, environments, services and tool switches", () => {
    for (const gone of ["[[hooks]]", "PreToolUse", "[[permission.rules]]", "[environments", "[services", 'enabled = ["Bash"]']) expect(cfg).not.toContain(gone);
  });
  it("turns on only Brokerage's MCP tools, with no skills, auto-approval or telemetry", () => {
    expect(cfg).toMatch(/\[tools\]\nenabled = \["mcp__brokerage__\*"\]/);
    expect(cfg).toContain('default_permission_mode = "manual"');
    expect(cfg).toContain("merge_all_available_skills = false");
    expect(cfg).toContain("extra_skill_dirs = []");
    expect(cfg).toContain("telemetry = false");
    expect(cfg).not.toContain("yolo");
  });
});

describe("a tool's own sign-in", () => {
  it("shows the device code the tool prints", async () => {
    const codes: string[] = [];
    let signed = false;
    const r = await toolSignIn("kimi", node, [join(import.meta.dirname, "fixtures", "fake-login.mjs")], {
      open: () => {}, signedIn: async () => signed, progress: (p) => { if (p.code) codes.push(p.code); },
    });
    signed = true;
    expect(codes).toEqual(["WXYZ-1234"]);
    expect(r.ok).toBe(false);
  });
});
