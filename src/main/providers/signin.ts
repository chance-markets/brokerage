/**
 * A tool's own sign-in: its own command with nothing typed into it, its page opened once by
 * this app (captureBrowser), done as soon as the tool says it's signed in, and stoppable while it waits.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderId } from "@shared/contract";
import { childEnv } from "../paths";
import { streamLines } from "../proc";

const win = process.platform === "win32";
const URL_RE = /https:\/\/[^\s"'<>]+/g;

/**
 * Where a tool's sign-in page goes. The tool is told to use a tiny script as its browser ($BROWSER): the script writes
 * the address to a file, and this app opens it, once, itself. So the tool never opens a page of its own, and no
 * address is guessed from its output (that's how two different sign-in pages ended up open, and the one the tool
 * wasn't waiting on failed).
 */
export function captureBrowser(open: (url: string) => void): { env: Record<string, string>; opened: () => boolean; stop: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "brokerage-sign-in-"));
  const page = join(dir, "page");
  const script = join(dir, win ? "browser.cmd" : "browser.sh");
  writeFileSync(
    script,
    win
      ? `@echo off\r\nsetlocal EnableDelayedExpansion\r\nset "address=%~1"\r\n>>"%~dp0page" echo(!address!\r\n`
      : `#!/bin/sh\nprintf '%s\\n' "$1" >> '${page.replaceAll("'", "'\\''")}'\n`,
    { mode: 0o700 },
  );
  let opened = false;
  const look = setInterval(() => {
    if (opened) return;
    let text = "";
    try { text = readFileSync(page, "utf8"); } catch { return; }
    for (const line of text.split(/\r?\n/)) {
      let url: URL | null = null;
      try { url = new URL(line.trim()); } catch { continue; }
      if (url.protocol === "https:" && !url.username && !url.password) {
        opened = true;
        open(url.toString());
        return;
      }
    }
  }, 250);
  return {
    env: { BROWSER: script },
    opened: () => opened,
    stop: () => { clearInterval(look); rmSync(dir, { recursive: true, force: true }); },
  };
}

/** Each tool's sign-in while it runs, so the person can stop it. */
const signing = new Map<ProviderId, () => void>();

/** Stop a tool's sign-in that's still waiting (the person closed the page, or wants to try again). */
export function cancelSignIn(id: ProviderId): void {
  signing.get(id)?.();
}

/**
 * A tool's own sign-in: its own command, nothing typed into it, its page opened by this app (see captureBrowser).
 * It's done when the tool says it's signed in, whether or not the command has ended yet. Tools that open a page of
 * their own and ignore $BROWSER get the first address they print, once, if none came through the script.
 */
export async function toolSignIn(id: ProviderId, path: string, args: string[], o: {
  open: (url: string) => void;
  signedIn: () => Promise<boolean | null>;
  env?: Record<string, string>;
  /** A device code the tool prints (and where to enter it), for the app to show while it waits. */
  progress?: (p: { code: string | null; url: string | null }) => void;
  /** The page only ever comes through $BROWSER: what the tool prints is never opened. */
  pageThroughBrowserOnly?: boolean;
  /** The tool's own words for a failure worth telling the person. */
  failure?: (said: string) => string | null;
}): Promise<{ ok: boolean; note: string | null }> {
  cancelSignIn(id);
  const page = captureBrowser(o.open);
  let said = "";
  let printed: string | null = null;
  let deviceCode: string | null = null;
  const s = streamLines(path, args, { env: childEnv({ ...o.env, ...page.env }), noInput: true, stderrLines: true }, (line) => {
    said = `${said}\n${line}`.slice(-4_000);
    printed ??= line.match(URL_RE)?.[0] ?? null;
    // A device code ("ABCD-1234"): the person types it on the page that opened.
    const found = line.replace(URL_RE, " ").match(/\b([A-Z0-9]{4,5}-[A-Z0-9]{4,5})\b/)?.[1] ?? null;
    if (found && found !== deviceCode) {
      deviceCode = found;
      o.progress?.({ code: deviceCode, url: printed });
    }
  });
  let stopped = false, done = false, checking = false;
  signing.set(id, () => { stopped = true; s.kill(); });
  const fallback = o.pageThroughBrowserOnly ? null : setTimeout(() => { if (!page.opened() && printed) o.open(printed); }, 4_000);
  const watch = setInterval(() => {
    if (checking) return;
    checking = true;
    void o.signedIn().then((yes) => { if (yes) { done = true; s.kill(); } }, () => {}).finally(() => { checking = false; });
  }, 3_000);
  const limit = setTimeout(() => s.kill(), 10 * 60_000);
  const { code, stderr } = await s.done;
  clearInterval(watch);
  clearTimeout(limit);
  if (fallback) clearTimeout(fallback);
  page.stop();
  signing.delete(id);
  if (done || (code === 0 && (await o.signedIn().catch(() => null)) !== false)) return { ok: true, note: null };
  if (stopped) return { ok: false, note: null };
  return { ok: false, note: o.failure?.(`${said}\n${stderr}`) ?? "The sign-in didn't finish. Try again." };
}

