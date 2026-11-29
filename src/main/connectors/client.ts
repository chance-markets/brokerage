/**
 * Talking to one connector: an MCP client over Streamable HTTP (falling back to the older SSE transport), with OAuth
 * when the server asks for it (a 401 pointing at its resource metadata), a key in a header, or a program on this
 * computer over stdio, started with the login shell's PATH. A sign-in opens the system browser and catches the
 * redirect on a one-off listener on 127.0.0.1 (its state checked, closed after). Nothing here opens a browser unless
 * the person asked for a sign-in: a check, or a call, only says one is needed.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { basename, isAbsolute } from "node:path";
import { UnauthorizedError, type OAuthClientProvider, type OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { FetchLike, Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolResultSchema, ErrorCode, McpError, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { envPath, findBin } from "../paths";
import type { OAuthState } from "./store";

const CONNECT_MS = 30_000;
/** A first `npx` or `uvx` run downloads the server before it answers. */
const STDIO_CONNECT_MS = 120_000;
const LIST_MS = 30_000;
const CALL_MS = 120_000;
const CALL_MOST_MS = 10 * 60_000;
const SIGN_IN_MS = 5 * 60_000;
const FETCH_MS = 30_000;

const CLIENT_INFO = { name: "chance-brokerage-desktop", title: "Chance Brokerage", version: "1.0.0" };

export interface Target {
  name: string;
  kind: "http" | "stdio";
  url?: string;
  /** A key, in its header. With one, no OAuth is tried. */
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  /** The transport that answered last time, tried first. */
  transport?: "streamable" | "sse";
}

export interface Hooks {
  oauth: { get(): OAuthState; set(next: OAuthState): void };
  /** Opens a sign-in page in the person's browser. */
  open(url: string): Promise<void> | void;
  /** The transport that answered, to try first next time. */
  onTransport?(kind: "streamable" | "sse"): void;
  /** The connection ended (the server closed it, or the program stopped). */
  onClose?(): void;
}

/** The connector wants the person to sign in (again). */
export class NeedsSignIn extends Error {
  constructor(message = "Sign in to use it.") {
    super(message);
    this.name = "NeedsSignIn";
  }
}

/** A failure already in the person's words. */
export class ConnectorError extends Error {
  constructor(message: string, readonly signIn = false) {
    super(message);
    this.name = "ConnectorError";
  }
}

/** The person stopped a sign-in: nothing went wrong, and nothing needs saying. */
export class SignInStopped extends ConnectorError {
  constructor() {
    super("The sign-in was stopped.", true);
    this.name = "SignInStopped";
  }
}

const isLoopback = (u: URL) => u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";

/** Waits on network calls that have no signal of their own (discovery, registration, tokens), but not forever. */
const timedFetch: FetchLike = (url, init) => fetch(url, init?.signal ? init : { ...init, signal: AbortSignal.timeout(FETCH_MS) });

function within<T>(p: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => {
        onTimeout();
        reject(new McpError(ErrorCode.RequestTimeout, "Timed out"));
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/* ── OAuth ── */

class Provider implements OAuthClientProvider {
  /** The sign-in page was opened. */
  redirected = false;
  /** The last transport made with this provider: it finishes the sign-in with what the server said. */
  transport: { finishAuth(code: string): Promise<void> } | null = null;

  constructor(private readonly hooks: Hooks, private readonly o: { interactive: boolean; redirect: string; state: string }) {}

  get redirectUrl(): string {
    return this.o.redirect;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Chance Brokerage",
      client_uri: "https://brokerage.chance.cc",
      redirect_uris: [this.o.redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  private get saved(): OAuthState {
    return this.hooks.oauth.get();
  }

  private save(p: Partial<OAuthState>): void {
    this.hooks.oauth.set({ ...this.saved, ...p });
  }

  state(): string {
    // Only a sign-in the person asked for goes on to the browser.
    if (!this.o.interactive) throw new NeedsSignIn();
    return this.o.state;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    const c = this.saved.client;
    // A check never registers this app with a server: the person's sign-in does.
    if (!c && !this.o.interactive) throw new NeedsSignIn();
    return c;
  }

  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.save({ client: info, redirect: this.o.redirect });
  }

  tokens(): OAuthTokens | undefined {
    return this.saved.tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    this.save({ tokens, verifier: undefined });
  }

  async redirectToAuthorization(url: URL): Promise<void> {
    if (!this.o.interactive) throw new NeedsSignIn();
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url))) throw new ConnectorError("Its sign-in page isn't a secure link.");
    this.redirected = true;
    await this.hooks.open(url.toString());
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.save({ verifier: codeVerifier });
  }

  codeVerifier(): string {
    const v = this.saved.verifier;
    if (!v) throw new ConnectorError("No sign-in is under way.");
    return v;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    const s = { ...this.saved };
    if (scope === "all" || scope === "client") delete s.client;
    if (scope === "all" || scope === "tokens") delete s.tokens;
    if (scope === "all" || scope === "verifier") delete s.verifier;
    if (scope === "all" || scope === "discovery") delete s.discovery;
    this.hooks.oauth.set(s);
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.save({ discovery: state });
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.saved.discovery;
  }
}

/* ── the browser's way back ── */

const PAGE = (title: string, line: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>
:root{color-scheme:light dark;--bg:#f5f5f5;--ink:#000;--hint:#6d6d6d}
@media (prefers-color-scheme:dark){:root{--bg:#0c0c0b;--ink:#f3f3ef;--hint:#8e8e89}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);font:16px/1.5 system-ui,-apple-system,sans-serif}
main{padding:24px;max-width:30rem;text-align:center}h1{margin:0;font-size:24px;font-weight:600;letter-spacing:-.01em;color:var(--ink);text-wrap:balance}p{margin:8px 0 0;color:var(--hint);text-wrap:balance}
</style></head><body><main><h1>${title}</h1><p>${line}</p></main></body></html>`;

export interface Loopback {
  /** Where the sign-in comes back: http://127.0.0.1:<port>/callback */
  url: string;
  port: number;
  /** The code the sign-in sent back with this state. */
  code(o: { signal?: AbortSignal; timeoutMs?: number }): Promise<string>;
  close(): void;
}

/**
 * A one-off listener on the loopback address for a sign-in's redirect. It takes the first answer that carries the
 * state it waits for, says so in the browser, and closes. Answers with another state are turned away.
 */
export async function loopback(state: string, port?: number): Promise<Loopback> {
  let settle: ((r: { code: string } | { error: string }) => void) | null = null;
  const result = new Promise<{ code: string } | { error: string }>((resolve) => { settle = resolve; });
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    // Every answer closes its connection, so the listener can go as soon as the page is out.
    const html = (status: number, title: string, line: string) => res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" }).end(PAGE(title, line));
    if (u.pathname !== "/callback") return void res.writeHead(404, { connection: "close" }).end();
    if (!settle || u.searchParams.get("state") !== state) {
      return void html(400, "This sign-in isn't the one we're waiting for", "Go back to Chance Brokerage and start the sign-in again.");
    }
    const code = u.searchParams.get("code");
    const error = u.searchParams.get("error");
    const done = settle;
    settle = null;
    if (code) {
      html(200, "You're signed in", "You can close this tab and go back to Chance Brokerage.");
      done({ code });
    } else {
      html(200, "The sign-in didn't finish", "Go back to Chance Brokerage to try again.");
      const why = (u.searchParams.get("error_description") || "").slice(0, 200);
      done({ error: error === "access_denied" ? "The sign-in was turned down." : why ? `The sign-in didn't finish: ${why}` : "The sign-in didn't finish." });
    }
  });
  const listen = (p: number) => new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(p, "127.0.0.1", () => { server.off("error", reject); resolve(); });
  });
  try {
    await listen(port && port > 0 && port < 65536 ? port : 0);
  } catch {
    await listen(0);
  }
  const { port: bound } = server.address() as AddressInfo;
  const close = () => {
    settle = null;
    server.close();
    server.closeIdleConnections?.();
  };
  return {
    url: `http://127.0.0.1:${bound}/callback`,
    port: bound,
    close,
    async code({ signal, timeoutMs = SIGN_IN_MS }) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;
      try {
        const r = await Promise.race([
          result,
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ConnectorError("The sign-in wasn't finished in time.", true)), timeoutMs); }),
          new Promise<never>((_, reject) => {
            onAbort = () => reject(new SignInStopped());
            if (signal?.aborted) onAbort();
            else signal?.addEventListener("abort", onAbort, { once: true });
          }),
        ]);
        if ("error" in r) throw new ConnectorError(r.error, true);
        return r.code;
      } finally {
        clearTimeout(timer);
        if (onAbort) signal?.removeEventListener("abort", onAbort);
        // Let the browser get its page before the listener goes.
        setTimeout(close, 300).unref?.();
      }
    },
  };
}

/* ── in words ── */

const causeCode = (e: unknown): string => {
  const c = (e as { cause?: { code?: string; cause?: { code?: string } } })?.cause;
  return String(c?.code ?? c?.cause?.code ?? "");
};

/** Any failure, as a status and a sentence the person can act on. */
export function explain(e: unknown, t: Target): { status: "sign-in" | "error"; message: string } {
  const name = t.name;
  const host = t.url ? (() => { try { return new URL(t.url!).host; } catch { return name; } })() : name;
  if (e instanceof NeedsSignIn || e instanceof UnauthorizedError) return { status: "sign-in", message: "Sign in to use it." };
  if (e instanceof ConnectorError) return { status: e.signIn ? "sign-in" : "error", message: e.message };
  const msg = e instanceof Error ? e.message : String(e ?? "");
  if (e instanceof StreamableHTTPError) {
    const code = e.code ?? 0;
    if (code === 401) return t.headers ? { status: "error", message: `${name} didn't take the key.` } : { status: "sign-in", message: "Sign in to use it." };
    if (code === 403) return { status: "error", message: t.headers ? `${name} refused the key.` : `${name} refused this computer.` };
    if (code === 404) return { status: "error", message: `Nothing answers at that link on ${host}.` };
    if (code === 405 || code === 400 || code === 415 || code === -1) return { status: "error", message: "That link isn't a connector." };
    if (code === 429) return { status: "error", message: `${name} asked to slow down. Try again in a minute.` };
    if (code >= 500) return { status: "error", message: `${name} had a problem on its side. Try again in a moment.` };
  }
  if (/SSE error: Non-200 status code \((401|403)\)/.test(msg)) return t.headers ? { status: "error", message: `${name} didn't take the key.` } : { status: "sign-in", message: "Sign in to use it." };
  if (/SSE error: Non-200 status code \((404|405)\)/.test(msg)) return { status: "error", message: "That link isn't a connector." };
  if (e instanceof McpError && e.code === ErrorCode.RequestTimeout) return { status: "error", message: `${name} didn't answer in time.` };
  if (e instanceof Error && (e.name === "TimeoutError" || /aborted due to timeout/i.test(msg))) return { status: "error", message: `${name} didn't answer in time.` };
  if (e instanceof Error && e.name === "AbortError") return { status: "error", message: "Stopped." };
  const net = causeCode(e);
  if (net === "ENOTFOUND" || net === "EAI_AGAIN" || net === "ECONNREFUSED" || net === "ECONNRESET" || net === "EHOSTUNREACH" || net === "UND_ERR_CONNECT_TIMEOUT" || /fetch failed/i.test(msg)) {
    return { status: "error", message: `Couldn't reach ${host}.` };
  }
  if (/CERT|certificate/i.test(net + msg)) return { status: "error", message: `${host} has a certificate this computer doesn't trust.` };
  if (/does not support dynamic client registration/i.test(msg)) return { status: "error", message: `${name} doesn't let apps it doesn't know sign in yet.` };
  if (/does not support (response type|code challenge)/i.test(msg)) return { status: "error", message: `${name}'s sign-in doesn't work with this app.` };
  if (e instanceof McpError && e.code === ErrorCode.ConnectionClosed) return { status: "error", message: t.kind === "stdio" ? `${name} stopped.` : `${name} closed the connection.` };
  const short = msg.replace(/^(Streamable HTTP error|SSE error|MCP error -?\d+):\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 200);
  return { status: "error", message: short ? `${name}: ${short}` : `${name} didn't work just now.` };
}

/** The request never reached the tool (its session was gone), so trying it once more can't do anything twice. */
const neverRan = (e: unknown) => (e instanceof StreamableHTTPError && e.code === 404) || (e instanceof Error && /Not connected/i.test(e.message));
/** The connection dropped mid-way: safe to try again only for a tool that changes nothing (or the same thing). */
const dropped = (e: unknown) => (e instanceof McpError && e.code === ErrorCode.ConnectionClosed) || /fetch failed|ECONNRESET|socket/i.test(String((e as Error)?.message ?? ""));

/* ── one connector ── */

export class Connection {
  private client: Client | null = null;
  private transport: Transport | null = null;
  private opening: Promise<Client> | null = null;
  private signingIn: AbortController | null = null;
  private stderr = "";

  constructor(private readonly target: Target, private readonly hooks: Hooks) {}

  get connected(): boolean {
    return !!this.client;
  }

  private provider(interactive: boolean, redirect?: string, state = ""): Provider {
    return new Provider(this.hooks, { interactive, redirect: redirect ?? this.hooks.oauth.get().redirect ?? "http://127.0.0.1/callback", state });
  }

  /** Connected, connecting first if need be, without a browser. */
  open(): Promise<Client> {
    if (this.client) return Promise.resolve(this.client);
    this.opening ??= (async () => {
      const made = this.target.kind === "stdio" ? await this.stdio() : await this.http(this.target.headers ? undefined : this.provider(false));
      return this.adopt(made);
    })().finally(() => { this.opening = null; });
    return this.opening;
  }

  private adopt({ client, transport }: { client: Client; transport: Transport }): Client {
    this.client = client;
    this.transport = transport;
    client.onclose = () => {
      if (this.client !== client) return;
      this.client = null;
      this.transport = null;
      this.hooks.onClose?.();
    };
    return client;
  }

  private async attempt(kind: "streamable" | "sse", provider: Provider | undefined): Promise<{ client: Client; transport: Transport }> {
    const url = new URL(this.target.url!);
    const requestInit = this.target.headers ? { headers: this.target.headers } : undefined;
    const transport = kind === "sse"
      ? new SSEClientTransport(url, { authProvider: provider, requestInit, fetch: timedFetch })
      : new StreamableHTTPClientTransport(url, { authProvider: provider, requestInit, fetch: timedFetch });
    if (provider) provider.transport = transport;
    const client = new Client(CLIENT_INFO, { capabilities: {} });
    try {
      await within(client.connect(transport, { timeout: CONNECT_MS }), CONNECT_MS + 5_000, () => void transport.close());
    } catch (e) {
      await client.close().catch(() => {});
      throw e;
    }
    this.hooks.onTransport?.(kind);
    return { client, transport };
  }

  private async http(provider: Provider | undefined): Promise<{ client: Client; transport: Transport }> {
    const first = this.target.transport === "sse" ? "sse" : "streamable";
    try {
      return await this.attempt(first, provider);
    } catch (e) {
      if (e instanceof UnauthorizedError || e instanceof NeedsSignIn || e instanceof ConnectorError) throw e;
      // A server on the older transport turns a POST to its address away (405 or 404, sometimes 400).
      const older = first === "streamable" && e instanceof StreamableHTTPError && (e.code ?? 0) >= 400 && (e.code ?? 0) < 500 && e.code !== 401 && e.code !== 403 && e.code !== 429;
      // It moved to Streamable HTTP since last time.
      const newer = first === "sse";
      if (!older && !newer) throw e;
      try {
        return await this.attempt(first === "sse" ? "streamable" : "sse", provider);
      } catch (e2) {
        if (e2 instanceof UnauthorizedError || e2 instanceof NeedsSignIn) throw e2;
        throw e;
      }
    }
  }

  private async stdio(): Promise<{ client: Client; transport: Transport }> {
    const t = this.target;
    const given = t.command ?? "";
    const command = isAbsolute(given) ? given : findBin(given);
    if (!command) throw new ConnectorError(`There's no ${basename(given) || "such program"} on this computer.`);
    const transport = new StdioClientTransport({
      command,
      args: t.args ?? [],
      env: { PATH: envPath(), ...(t.env ?? {}) },
      cwd: homedir(),
      stderr: "pipe",
    });
    this.stderr = "";
    transport.stderr?.on("data", (d: Buffer) => { this.stderr = (this.stderr + d.toString("utf8")).slice(-4_000); });
    const client = new Client(CLIENT_INFO, { capabilities: {} });
    try {
      await within(client.connect(transport, { timeout: STDIO_CONNECT_MS }), STDIO_CONNECT_MS + 5_000, () => void transport.close());
    } catch (e) {
      await client.close().catch(() => {});
      const code = (e as { code?: string })?.code;
      if (code === "ENOENT") throw new ConnectorError(`There's no ${basename(given)} on this computer.`);
      if (code === "EACCES") throw new ConnectorError(`${basename(given)} isn't allowed to run.`);
      if (e instanceof McpError && e.code === ErrorCode.ConnectionClosed) {
        const said = this.stderr.split("\n").map((l) => l.trim()).filter(Boolean).pop();
        throw new ConnectorError(said ? `It stopped before it was ready: ${said.slice(0, 200)}` : "It stopped before it was ready.");
      }
      throw e;
    }
    return { client, transport };
  }

  /** Every tool it offers (a long list comes in pages). Reconnects once when the connection was gone. */
  async tools(): Promise<Tool[]> {
    const read = async () => {
      const client = await this.open();
      const all: Tool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await client.listTools(cursor ? { cursor } : undefined, { timeout: LIST_MS });
        all.push(...r.tools);
        cursor = r.nextCursor;
        if (!cursor) break;
      }
      return all;
    };
    try {
      return await read();
    } catch (e) {
      if (!(neverRan(e) || dropped(e)) || e instanceof UnauthorizedError) throw e;
      await this.close();
      return read();
    }
  }

  /**
   * One call. A call that can't have run (the session was gone) is sent again on a fresh connection; one that may
   * have run is sent again only when it's safe to repeat.
   */
  async call(name: string, args: Record<string, unknown>, o: { signal?: AbortSignal; repeatable?: boolean } = {}): Promise<CallToolResult> {
    const once = async () => {
      const client = await this.open();
      return client.callTool({ name, arguments: args }, CallToolResultSchema, {
        signal: o.signal,
        timeout: CALL_MS,
        resetTimeoutOnProgress: true,
        maxTotalTimeout: CALL_MOST_MS,
        onprogress: () => {},
      }) as Promise<CallToolResult>;
    };
    try {
      return await once();
    } catch (e) {
      if (o.signal?.aborted || e instanceof UnauthorizedError || e instanceof NeedsSignIn) throw e;
      if (neverRan(e) || (o.repeatable && dropped(e))) {
        await this.close();
        return once();
      }
      throw e;
    }
  }

  /**
   * A sign-in the person asked for: the server's sign-in page opens in their browser, and the code it sends back to
   * the loopback listener becomes tokens. A server that wants none simply connects.
   */
  async signIn(): Promise<void> {
    if (this.target.kind !== "http" || this.target.headers) {
      await this.close();
      await this.open();
      return;
    }
    this.signingIn?.abort();
    const stop = new AbortController();
    this.signingIn = stop;
    await this.close();
    const state = randomBytes(24).toString("base64url");
    const before = this.hooks.oauth.get();
    const lastPort = (() => { try { return before.redirect ? Number(new URL(before.redirect).port) : undefined; } catch { return undefined; } })();
    const lb = await loopback(state, lastPort);
    try {
      // A registration made for another address may not take this one: this app registers again.
      const uris = (before.client as { redirect_uris?: string[] } | undefined)?.redirect_uris;
      const keepClient = !!before.client && (!uris || uris.includes(lb.url));
      // Whatever tokens there were, this is a fresh sign-in.
      this.hooks.oauth.set({ ...before, ...(keepClient ? {} : { client: undefined }), tokens: undefined, verifier: undefined, redirect: keepClient ? before.redirect : lb.url });
      const provider = this.provider(true, lb.url, state);
      try {
        const made = await this.http(provider);
        try {
          await made.client.listTools(undefined, { timeout: LIST_MS });
        } catch (e) {
          await made.client.close().catch(() => {});
          throw e;
        }
        // It answered without a sign-in. Keep the connection, but as the computer (no browser from here on).
        await made.client.close().catch(() => {});
        await this.open();
        return;
      } catch (e) {
        if (!(e instanceof UnauthorizedError) || !provider.redirected || !provider.transport) throw e;
      }
      const code = await lb.code({ signal: stop.signal });
      await provider.transport.finishAuth(code);
      // A connection an agent's call began meanwhile, without the tokens, ends first; this one has them.
      await this.opening?.catch(() => {});
      await this.close();
      await this.open();
    } finally {
      lb.close();
      if (this.signingIn === stop) this.signingIn = null;
    }
  }

  cancelSignIn(): void {
    this.signingIn?.abort();
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.transport = null;
    if (client) await client.close().catch(() => {});
  }

  /** The app is quitting: the program goes now, not when it gets round to it. */
  kill(): void {
    this.signingIn?.abort();
    const t = this.transport;
    if (t instanceof StdioClientTransport && t.pid) {
      try { process.kill(t.pid, "SIGTERM"); } catch { /* already gone */ }
    }
    void this.close();
  }
}
