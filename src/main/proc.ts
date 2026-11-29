/** Running the AI tools: once for an answer, or streamed line by line for a turn. */
import { spawn } from "node:child_process";

export interface Ran { code: number | null; stdout: string; stderr: string }

/** Run a command to the end (or until the timeout) and keep what it printed. */
export function run(cmd: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; input?: string } = {}): Promise<Ran> {
  return new Promise((resolve) => {
    let stdout = "", stderr = "", settled = false;
    const child = spawn(cmd, args, { cwd: o.cwd, env: o.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const finish = (code: number | null) => { if (!settled) { settled = true; clearTimeout(timer); resolve({ code, stdout, stderr }); } };
    const timer = setTimeout(() => { child.kill("SIGTERM"); finish(null); }, o.timeoutMs ?? 30_000);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (e) => { stderr += String(e.message); finish(null); });
    child.on("close", (code) => finish(code));
    if (o.input != null) child.stdin.end(o.input);
    else child.stdin.end();
  });
}

export interface Streamed {
  /** Resolves when the process ends: its exit code and the end of what it said on stderr. */
  done: Promise<{ code: number | null; stderr: string }>;
  kill(): void;
}

/** Start a command and hand each line of its output to `onLine` as it comes. */
export function streamLines(cmd: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string; noInput?: boolean; stderrLines?: boolean }, onLine: (line: string) => void): Streamed {
  const child = spawn(cmd, args, { cwd: o.cwd, env: o.env, stdio: [o.noInput ? "ignore" : "pipe", "pipe", "pipe"], windowsHide: true });
  let buf = "", stderr = "";
  child.stdout?.on("data", (d: Buffer) => {
    buf += d.toString("utf8");
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
  });
  let errBuf = "";
  child.stderr?.on("data", (d: Buffer) => {
    const text = d.toString("utf8");
    stderr = (stderr + text).slice(-4_000);
    if (!o.stderrLines) return;
    errBuf += text;
    let j: number;
    while ((j = errBuf.indexOf("\n")) >= 0) {
      const line = errBuf.slice(0, j).trim();
      errBuf = errBuf.slice(j + 1);
      if (line) onLine(line);
    }
  });
  if (child.stdin) {
    if (o.input != null) child.stdin.end(o.input);
    else child.stdin.end();
  }
  const done = new Promise<{ code: number | null; stderr: string }>((resolve) => {
    child.on("error", (e) => resolve({ code: null, stderr: `${stderr}\n${e.message}` }));
    child.on("close", (code) => {
      if (buf.trim()) onLine(buf.trim());
      resolve({ code, stderr });
    });
  });
  return { done, kill: () => { if (child.exitCode == null) child.kill("SIGTERM"); } };
}

/** JSON from one line, or null. */
export function json(line: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(line);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
