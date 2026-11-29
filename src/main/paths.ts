/**
 * Finding the AI tools the way a terminal would. An app opened from the Dock doesn't get the shell's PATH, so it's
 * read once from the person's login shell, with the usual install places added (and Codex inside the ChatGPT app).
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const home = homedir();
const win = process.platform === "win32";

const EXTRA = win
  ? [join(home, "AppData/Roaming/npm"), join(home, ".local/bin"), join(home, ".grok/bin"), join(home, ".kimi-code/bin"), join(home, ".opencode/bin")]
  : [join(home, ".local/bin"), join(home, ".grok/bin"), join(home, ".kimi-code/bin"), join(home, ".opencode/bin"), join(home, ".bun/bin"), join(home, ".claude/local"), join(home, ".npm-global/bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];

/** Tools that ship inside another app, where its own copy is good enough. */
const BUNDLED: Record<string, string[]> = {
  codex: ["/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex", "/Applications/Codex.app/Contents/Resources/codex"],
};

let shellPath: string[] = [];

/** Read the login shell's PATH (once, at start). Never fails: without it the usual places are searched. */
export async function loadShellPath(): Promise<void> {
  if (win) return;
  const shell = process.env.SHELL || "/bin/zsh";
  const out = await new Promise<string>((resolve) => {
    execFile(shell, ["-ilc", 'printf "__PATH__%s__PATH__" "$PATH"'], { timeout: 5_000, env: { ...process.env, TERM: "dumb" } }, (_e, stdout) => resolve(String(stdout ?? "")));
  });
  const m = out.match(/__PATH__(.*)__PATH__/);
  if (m) shellPath = m[1].split(":").filter(Boolean);
}

export function pathDirs(): string[] {
  return [...new Set([...shellPath, ...(process.env.PATH ?? "").split(delimiter), ...EXTRA].filter(Boolean))];
}

export function envPath(): string {
  return pathDirs().join(delimiter);
}

/** Where a tool is, or null. */
export function findBin(name: string): string | null {
  const names = win ? [`${name}.exe`, `${name}.cmd`, name] : [name];
  for (const dir of pathDirs()) for (const n of names) if (existsSync(join(dir, n))) return join(dir, n);
  for (const p of BUNDLED[name] ?? []) if (existsSync(p)) return p;
  return null;
}

/** The environment a tool runs in: this app's, with the shell's PATH, plus anything given. */
export function childEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: envPath() };
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}
