/**
 * The computer's connectors, in a file of their own in the app's data folder (0600). Whatever could open a door is
 * sealed with the system keychain (Electron safeStorage) and never written in clear: the link (a secret can sit in
 * its path or query), a key, a command's arguments and settings, OAuth tokens, the client registration and the PKCE
 * verifier. The window never sees any of it.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { app, safeStorage } from "electron";
import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { ConnectorTrust } from "@shared/ipc";

/** A tool as the connector last listed it. */
export interface CachedTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  idempotent: boolean;
}

export interface ConnectorRecord {
  id: string;
  name: string;
  /** The connector's part of its tools' names, unique on this computer. */
  slug: string;
  from: string | null;
  kind: "http" | "stdio";
  /** Where it answers, for the window: the link's host, or the program's name. */
  host: string;
  /** The header its key goes in. */
  header?: string;
  /** The program that starts it (its arguments and settings are sealed). */
  command?: string;
  trust: ConnectorTrust;
  /** The transport that answered last. */
  transport?: "streamable" | "sse";
  status: "ready" | "sign-in" | "error";
  error: string | null;
  tools: CachedTool[];
  checkedAt: number | null;
  createdAt: number;
  sealed: { url?: string; key?: string; launch?: string; oauth?: string };
}

export interface Launch { args: string[]; env: Record<string, string> }

export interface OAuthState {
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  verifier?: string;
  discovery?: OAuthDiscoveryState;
  /** The loopback address the client was registered with: the next sign-in listens there again when it can. */
  redirect?: string;
}

interface Saved {
  version: 1;
  connectors: ConnectorRecord[];
  /** Which connectors each agent may use, by agent id; an agent missing here may use them all. */
  agents: Record<string, string[]>;
}

const fresh = (): Saved => ({ version: 1, connectors: [], agents: {} });

let file = "";
let data: Saved | null = null;
/** OAuth state where the system can't seal it: it lasts until the app quits, and never touches the disk. */
const unsealedOAuth = new Map<string, OAuthState>();

function load(): Saved {
  if (data) return data;
  file = join(app.getPath("userData"), "connectors.json");
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>;
    data = { version: 1, connectors: Array.isArray(raw.connectors) ? raw.connectors : [], agents: raw.agents && typeof raw.agents === "object" ? raw.agents : {} };
  } catch {
    data = fresh();
  }
  return data;
}

function save(): void {
  const d = load();
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(d, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** Forget what's in memory, so the next read comes from the file (tests, and a fresh start). */
export function reload(): void {
  data = null;
  unsealedOAuth.clear();
}

export const canSeal = (): boolean => safeStorage.isEncryptionAvailable();

export function seal(v: unknown): string {
  if (!canSeal()) throw new Error("This computer can't keep secrets safely, so the connector wasn't saved.");
  return safeStorage.encryptString(JSON.stringify(v)).toString("base64");
}

export function unseal<T>(v: string | undefined): T | null {
  if (!v || !canSeal()) return null;
  try {
    return JSON.parse(safeStorage.decryptString(Buffer.from(v, "base64"))) as T;
  } catch {
    return null;
  }
}

export const records = (): ConnectorRecord[] => load().connectors;
export const record = (id: string): ConnectorRecord | null => load().connectors.find((c) => c.id === id) ?? null;

export function put(rec: ConnectorRecord): void {
  const d = load();
  const i = d.connectors.findIndex((c) => c.id === rec.id);
  if (i >= 0) d.connectors[i] = rec;
  else d.connectors.push(rec);
  save();
}

export function patch(id: string, p: Partial<ConnectorRecord>): ConnectorRecord | null {
  const rec = record(id);
  if (!rec) return null;
  const next = { ...rec, ...p };
  put(next);
  return next;
}

export function drop(id: string): void {
  const d = load();
  d.connectors = d.connectors.filter((c) => c.id !== id);
  for (const [agent, ids] of Object.entries(d.agents)) d.agents[agent] = ids.filter((x) => x !== id);
  unsealedOAuth.delete(id);
  save();
}

export const agentLists = (): Record<string, string[]> => load().agents;

export function setAgentList(agentId: string, ids: string[]): void {
  load().agents[agentId] = ids;
  save();
}

/* ── the sealed parts ── */

export const urlOf = (rec: ConnectorRecord): string | null => unseal<string>(rec.sealed.url);
export const keyOf = (rec: ConnectorRecord): string | null => unseal<string>(rec.sealed.key);
export const launchOf = (rec: ConnectorRecord): Launch => unseal<Launch>(rec.sealed.launch) ?? { args: [], env: {} };

export function oauthOf(id: string): OAuthState {
  const rec = record(id);
  if (!rec) return {};
  return unseal<OAuthState>(rec.sealed.oauth) ?? unsealedOAuth.get(id) ?? {};
}

export function setOAuth(id: string, state: OAuthState): void {
  const rec = record(id);
  if (!rec) return;
  const empty = !state.client && !state.tokens && !state.verifier && !state.discovery && !state.redirect;
  if (canSeal()) {
    const sealed = { ...rec.sealed };
    if (empty) delete sealed.oauth;
    else sealed.oauth = seal(state);
    put({ ...rec, sealed });
  } else if (empty) unsealedOAuth.delete(id);
  else unsealedOAuth.set(id, state);
}
