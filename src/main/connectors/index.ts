/**
 * Connectors: MCP servers the person plugs in on this computer (Coinbase's, Robinhood's, others, or their own), for
 * their agents to use with no Brokerage account. Each agent sees a connector's tools as `pc_<connector>__<tool>`;
 * a call asks the owner first unless the connector runs on its own, or it's one of the catalog's services and the
 * tool only reads (any other server's word for that isn't enough), and its answer comes back as text marked as
 * outside data. A program only starts once the person said yes to it in a system dialog showing what it runs. Keys,
 * tokens and a command's settings stay sealed in the main process.
 */
import { randomBytes } from "node:crypto";
import { basename } from "node:path";
import { BrowserWindow, dialog, shell } from "electron";
import type { ToolSpec } from "@shared/contract";
import type { CatalogEntry, ConnectorInput, ConnectorTrust, ConnectorView } from "@shared/ipc";
import { CATALOG, catalogEntry } from "./catalog";
import { Connection, ConnectorError, SignInStopped, explain, type Target } from "./client";
import * as box from "./store";
import { cacheTools, nameTools, redact, resultText, specOf, uniqueSlug, type Named } from "./tools";
import { tourDir } from "../mode";

export type { CatalogEntry, ConnectorView } from "@shared/ipc";

/** A tool list older than this is read again, after the turn that found it. */
const STALE_MS = 10 * 60_000;
/** The longest a turn waits on a connector that has no tools listed yet. */
const FIRST_LOOK_MS = 8_000;
const SIGN_IN_WORDS = "Sign in to use it.";

const live = new Map<string, Connection>();
const checking = new Map<string, Promise<ConnectorView>>();
let names: Map<string, Named> | null = null;

/* ── what the window sees ── */

function view(rec: box.ConnectorRecord): ConnectorView {
  const busy = checking.has(rec.id);
  return {
    id: rec.id,
    name: rec.name,
    kind: rec.kind,
    host: rec.host,
    from: rec.from,
    status: busy ? "checking" : rec.status,
    error: busy ? null : rec.error,
    trust: rec.trust,
    keyed: !!rec.sealed.key,
    tools: rec.tools.map((t) => ({ name: t.name, description: t.description.slice(0, 300), readOnly: t.readOnly })),
    checkedAt: rec.checkedAt,
  };
}

function changed(): void {
  const all = list();
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("connectors", all);
}

function need(id: string): box.ConnectorRecord {
  const rec = box.record(String(id ?? ""));
  if (!rec) throw new ConnectorError("That connector isn't on this computer.");
  return rec;
}

/* ── reaching one ── */

function target(rec: box.ConnectorRecord): Target {
  if (rec.kind === "stdio") {
    const l = box.launchOf(rec);
    return { name: rec.name, kind: "stdio", command: rec.command, args: l.args, env: l.env };
  }
  const key = box.keyOf(rec);
  return { name: rec.name, kind: "http", url: box.urlOf(rec) ?? "", ...(key ? { headers: { [rec.header ?? "Authorization"]: key } } : {}), ...(rec.transport ? { transport: rec.transport } : {}) };
}

/** Everything of this connector's that must never be shown: blanked out of any words that leave here. */
function secretsOf(rec: box.ConnectorRecord): string[] {
  const out: string[] = [];
  const url = box.urlOf(rec);
  if (url) {
    out.push(url);
    try {
      const u = new URL(url);
      for (const part of [...u.pathname.split("/"), ...[...u.searchParams.values()]]) if (part.length >= 16) out.push(part);
    } catch { /* not a link */ }
  }
  const key = box.keyOf(rec);
  if (key) out.push(key, key.replace(/^Bearer\s+/i, ""));
  if (rec.kind === "stdio") {
    const l = box.launchOf(rec);
    out.push(...Object.values(l.env), ...l.args.filter((a) => a.length >= 16 && !a.includes("/")));
  }
  return out;
}

function words(rec: box.ConnectorRecord, e: unknown): { status: "sign-in" | "error"; message: string } {
  const x = explain(e, target(rec));
  return { status: x.status, message: redact(x.message, secretsOf(rec)) };
}

function connection(rec: box.ConnectorRecord): Connection {
  let c = live.get(rec.id);
  if (!c) {
    const id = rec.id;
    c = new Connection(target(rec), {
      oauth: { get: () => box.oauthOf(id), set: (s) => box.setOAuth(id, s) },
      open: (url) => shell.openExternal(url),
      onTransport: (kind) => { if (box.record(id)?.transport !== kind) box.patch(id, { transport: kind }); },
    });
    live.set(id, c);
  }
  return c;
}

/* ── adding ── */

interface Spec {
  name: string;
  from: string | null;
  kind: "http" | "stdio";
  host: string;
  url?: string;
  header?: string;
  key?: string;
  command?: string;
  args: string[];
  env: Record<string, string>;
}

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** A key goes in its header as given; in Authorization, a bare key is sent as a bearer token. */
const headerValue = (header: string, key: string) => (header.toLowerCase() === "authorization" && !/\s/.test(key) ? `Bearer ${key}` : key);

function link(raw: unknown): URL {
  const s = clean(raw, 2_048);
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new ConnectorError("That isn't a link.");
  }
  const local = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new ConnectorError("Use a secure link (https).");
  if (u.username || u.password) throw new ConnectorError("Put a key in the key field, not in the link.");
  return u;
}

/** "mcp.example.com" is Example. */
function nameFromHost(host: string): string {
  const parts = host.replace(/:\d+$/, "").split(".").filter((p) => !/^(www|mcp|api|app|server)$/i.test(p));
  const main = parts.length > 1 ? parts[parts.length - 2] : parts[0] ?? host;
  return main ? main.charAt(0).toUpperCase() + main.slice(1) : host;
}

function spec(input: ConnectorInput): Spec {
  if (!input || typeof input !== "object") throw new ConnectorError("Nothing to add.");
  if ("catalog" in input) {
    const c = catalogEntry(String(input.catalog ?? ""));
    if (!c) throw new ConnectorError("There's no such connector.");
    const key = clean(input.key, 4_096);
    if (c.auth === "key" && !key) throw new ConnectorError(`${c.name} needs a key.`);
    const header = c.keyHeader ?? "Authorization";
    return { name: c.name, from: c.id, kind: "http", host: new URL(c.url).host, url: c.url, ...(c.auth === "key" ? { header, key: headerValue(header, key) } : {}), args: [], env: {} };
  }
  const name = clean(input.name, 60);
  if ("url" in input) {
    const u = link(input.url);
    const value = clean(input.value, 4_096);
    const header = clean(input.header, 64) || "Authorization";
    if (value && !/^[A-Za-z0-9-]+$/.test(header)) throw new ConnectorError("That header name won't work.");
    return { name: name || nameFromHost(u.host), from: null, kind: "http", host: u.host, url: u.toString(), ...(value ? { header, key: headerValue(header, value) } : {}), args: [], env: {} };
  }
  if ("command" in input) {
    const command = clean(input.command, 512);
    if (!command) throw new ConnectorError("Write the command that starts it.");
    const args = (Array.isArray(input.args) ? input.args : []).slice(0, 64).map((a) => String(a).slice(0, 2_048));
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.env && typeof input.env === "object" ? input.env : {}).slice(0, 64)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new ConnectorError(`${k.slice(0, 40)} can't be a setting's name.`);
      env[k] = String(v).slice(0, 4_096);
    }
    return { name: name || basename(command), from: null, kind: "stdio", host: basename(command), command, args, env };
  }
  throw new ConnectorError("Nothing to add.");
}

/* ── the API ── */

export function list(): ConnectorView[] {
  return box.records().map(view);
}

export function catalog(): CatalogEntry[] {
  return CATALOG.map((c) => ({ ...c }));
}

/**
 * Adds a connector and checks it before keeping it: a link that doesn't answer or a program that isn't there is
 * refused with words. One that wants a sign-in is kept, waiting for signIn(). A catalog entry already here is
 * handed back as it is.
 */
export async function add(input: ConnectorInput): Promise<ConnectorView> {
  const s = spec(input);
  if (s.kind === "stdio" && !(await mayRun(s.name, s.command ?? "", s.args, Object.keys(s.env)))) throw new ConnectorError("Not added: the program didn't start.");
  if (s.from) {
    const here = box.records().find((r) => r.from === s.from);
    if (here) return view(here);
  }
  const rec: box.ConnectorRecord = {
    id: `c_${randomBytes(6).toString("hex")}`,
    name: s.name,
    slug: uniqueSlug(s.name, box.records().map((r) => r.slug)),
    from: s.from,
    kind: s.kind,
    host: s.host,
    ...(s.header && s.key ? { header: s.header } : {}),
    ...(s.command ? { command: s.command } : {}),
    trust: "ask",
    status: "error",
    error: null,
    tools: [],
    checkedAt: null,
    createdAt: Date.now(),
    sealed: {
      ...(s.url ? { url: box.seal(s.url) } : {}),
      ...(s.key ? { key: box.seal(s.key) } : {}),
      ...(s.kind === "stdio" ? { launch: box.seal({ args: s.args, env: s.env } satisfies box.Launch) } : {}),
    },
  };
  box.put(rec);
  const conn = connection(rec);
  try {
    const tools = cacheTools(await conn.tools());
    box.patch(rec.id, { status: "ready", error: null, tools, checkedAt: Date.now() });
  } catch (e) {
    const x = words(rec, e);
    if (x.status !== "sign-in") {
      live.delete(rec.id);
      conn.kill();
      box.drop(rec.id);
      throw new ConnectorError(x.message);
    }
    box.patch(rec.id, { status: "sign-in", error: null, checkedAt: Date.now() });
  }
  names = null;
  changed();
  return view(need(rec.id));
}

/**
 * Signs in through the person's browser. How it went is in the view: ready, or still waiting with the reason (none
 * when the person stopped it).
 */
export async function signIn(id: string): Promise<ConnectorView> {
  const rec = need(id);
  const conn = connection(rec);
  try {
    await conn.signIn();
    const tools = cacheTools(await conn.tools());
    box.patch(rec.id, { status: "ready", error: null, tools, checkedAt: Date.now() });
  } catch (e) {
    const x = words(rec, e);
    const quiet = e instanceof SignInStopped || x.message === SIGN_IN_WORDS;
    if (box.record(rec.id)) box.patch(rec.id, { status: x.status, error: quiet ? null : x.message, checkedAt: Date.now() });
  }
  names = null;
  changed();
  return view(need(rec.id));
}

/** Stops a sign-in still waiting on the browser. */
export function cancelSignIn(id: string): void {
  live.get(String(id ?? ""))?.cancelSignIn();
}

/** Reads its tools again (connecting if it isn't). One check at a time per connector. */
export function check(id: string): Promise<ConnectorView> {
  const rec = need(id);
  const running = checking.get(rec.id);
  if (running) return running;
  const p = (async () => {
    try {
      const tools = cacheTools(await connection(rec).tools());
      box.patch(rec.id, { status: "ready", error: null, tools, checkedAt: Date.now() });
    } catch (e) {
      const x = words(rec, e);
      // The tools it had stay listed: one bad moment shouldn't take them from the agents.
      if (box.record(rec.id)) box.patch(rec.id, { status: x.status, error: x.message === SIGN_IN_WORDS ? null : x.message, checkedAt: Date.now() });
    }
  })()
    .finally(() => {
      checking.delete(rec.id);
      names = null;
      changed();
    })
    .then(() => view(need(rec.id)));
  checking.set(rec.id, p);
  changed();
  return p;
}

export function setTrust(id: string, trust: ConnectorTrust): ConnectorView {
  const rec = need(id);
  const next = box.patch(rec.id, { trust: trust === "auto" ? "auto" : "ask" }) ?? rec;
  changed();
  return view(next);
}

export async function remove(id: string): Promise<void> {
  const rec = need(id);
  const c = live.get(rec.id);
  live.delete(rec.id);
  if (c) {
    c.cancelSignIn();
    await c.close();
  }
  box.drop(rec.id);
  names = null;
  changed();
}

/** The computer's connectors an agent may use: every one, until the agent has a list of its own. */
export function forAgent(agentId: string): string[] {
  const ids = box.records().map((r) => r.id);
  const own = box.agentLists()[String(agentId ?? "")];
  return own ? own.filter((id) => ids.includes(id)) : ids;
}

export function setForAgent(agentId: string, ids: string[]): void {
  const agent = String(agentId ?? "").slice(0, 80);
  if (!agent) return;
  const here = new Set(box.records().map((r) => r.id));
  box.setAgentList(agent, [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter((id) => here.has(id)));
}

function naming(): Map<string, Named> {
  names ??= nameTools(box.records().map((r) => ({ connectorId: r.id, slug: r.slug, tools: r.tools })));
  return names;
}

/** An agent's connector tools, ready for its turn. A connector waiting for a sign-in offers none. */
export async function toolsFor(agentId: string): Promise<{ fn: string; connectorId: string; tool: string; readOnly: boolean; spec: ToolSpec }[]> {
  const allowed = new Set(forAgent(agentId));
  const mine = () => box.records().filter((r) => allowed.has(r.id));
  const stale = (r: box.ConnectorRecord) => Date.now() - (r.checkedAt ?? 0) > STALE_MS;
  // Never listed (or found nothing last time, a while ago): a short look now.
  const first = mine().filter((r) => r.status !== "sign-in" && !r.tools.length && stale(r));
  if (first.length) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(first.map((r) => check(r.id).catch(() => null))),
      new Promise((r) => { timer = setTimeout(r, FIRST_LOOK_MS); }),
    ]);
    clearTimeout(timer);
  }
  // An old list is read again after this turn starts, for the next one.
  for (const r of mine()) if (r.status === "ready" && r.tools.length && stale(r)) void check(r.id).catch(() => {});

  const out: { fn: string; connectorId: string; tool: string; readOnly: boolean; spec: ToolSpec }[] = [];
  for (const [fn, m] of naming()) {
    if (!allowed.has(m.connectorId)) continue;
    const rec = box.record(m.connectorId);
    const tool = rec?.tools.find((t) => t.name === m.tool);
    if (!rec || !tool || rec.status === "sign-in") continue;
    out.push({ fn, connectorId: rec.id, tool: tool.name, readOnly: tool.readOnly, spec: specOf(rec.name, fn, tool) });
  }
  return out;
}

function resolve(fn: string): { rec: box.ConnectorRecord; tool: box.CachedTool } | null {
  const m = naming().get(String(fn ?? ""));
  const rec = m ? box.record(m.connectorId) : null;
  const tool = rec?.tools.find((t) => t.name === m!.tool);
  return rec && tool ? { rec, tool } : null;
}

/** One of the catalog's services, at the catalog's own address. */
const fromCatalog = (rec: box.ConnectorRecord) => !!rec.from && rec.kind === "http" && catalogEntry(rec.from)?.url === box.urlOf(rec);

/**
 * Whether a call runs on its own or waits for the owner's yes: it asks unless the connector is trusted, or it's one of
 * the catalog's services and the tool only reads.
 */
export function decide(fn: string): "auto" | "ask" {
  const r = resolve(fn);
  if (!r) return "ask";
  return r.rec.trust === "auto" || (r.tool.readOnly && fromCatalog(r.rec)) ? "auto" : "ask";
}

/**
 * What a call's yes shows besides its words: where it goes (the service, the server's host, or the program on this
 * computer), whether it's held to say yes (anything that changes things), and the order the tool lists what goes in.
 */
export function card(fn: string): { source: string; hold: boolean; order: string[] } | null {
  const r = resolve(fn);
  if (!r) return null;
  const source = fromCatalog(r.rec) ? r.rec.name : r.rec.kind === "stdio" ? `${r.rec.host} on this computer` : r.rec.host;
  const props = (r.tool.inputSchema as { properties?: unknown }).properties;
  return { source, hold: !r.tool.readOnly, order: props && typeof props === "object" ? Object.keys(props) : [] };
}

/**
 * The person's yes to a program a connector starts, in a system dialog the app's window can't answer for them: what
 * runs, with what (the names of its settings, never their values). The tour says yes for itself.
 */
async function mayRun(name: string, command: string, args: string[], settings: string[]): Promise<boolean> {
  if (tourDir) return true;
  const line = [command, ...args].map((a) => (/[\s"'\\$`]/.test(a) ? JSON.stringify(a) : a)).join(" ");
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
  const ask = {
    type: "warning" as const,
    message: `Let ${name} run a program on this computer?`,
    detail: `It runs with your access to this computer, each time an agent uses it:\n\n${line.slice(0, 1_500)}${settings.length ? `\n\nWith these settings: ${settings.join(", ")}` : ""}\n\nAdd it only if you know what it does.`,
    buttons: ["Cancel", "Run it"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const { response } = win ? await dialog.showMessageBox(win, ask) : await dialog.showMessageBox(ask);
  return response === 1;
}

/** One call to a connector's tool. Its answer is text marked as outside data; a failure says what happened. */
export async function call(fn: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ text: string; isError?: boolean }> {
  const r = resolve(fn);
  if (!r) return { text: `There's no tool called ${String(fn).slice(0, 80)} on this computer.`, isError: true };
  const { rec, tool } = r;
  try {
    const out = await connection(rec).call(tool.name, args && typeof args === "object" ? args : {}, { signal, repeatable: tool.idempotent });
    if (rec.status !== "ready") {
      box.patch(rec.id, { status: "ready", error: null });
      changed();
    }
    return resultText(rec.name, out, secretsOf(rec));
  } catch (e) {
    if (signal?.aborted) return { text: "Stopped.", isError: true };
    const x = words(rec, e);
    if (x.status === "sign-in") {
      box.patch(rec.id, { status: "sign-in", error: null });
      changed();
      return { text: `${rec.name} needs the owner to sign in again (in the app's Connectors). Tell them.`, isError: true };
    }
    return { text: x.message.startsWith(rec.name) ? x.message : `${rec.name}: ${x.message}`, isError: true };
  }
}

/** The app is quitting: every connection closes and every program it started stops. */
export function stopAll(): void {
  for (const c of live.values()) c.kill();
  live.clear();
}
