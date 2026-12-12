/**
 * What this computer remembers: its token and the venues' trading keys (sealed by the system keychain), the Brokerage
 * they're for, the AI the person picked, each agent's AI session, and when routines last ran here. One small file in
 * the app's data folder.
 * Which Brokerage it talks to isn't kept there: the installed app always talks to Chance's, and only a development
 * build takes another (BROKERAGE_SERVER: https, or this computer's own address), for as long as it runs.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { app, safeStorage } from "electron";
import { DEFAULT_SERVER, type DesktopMe, type ProviderId } from "@shared/contract";
import type { AgentAi, AiChoice, AiLimit } from "@shared/ipc";
import { devBuild, devEnv } from "./mode";

export interface AgentSession {
  provider: ProviderId;
  id: string;
  revision: string;
  /** When this AI session last answered: what the chat got after that (from the web, say) is recapped to it. */
  seenAt?: number;
}

interface Saved {
  /** The Brokerage this computer talks to (worked out each start, never read from the file). */
  server: string;
  /** The computer's token, sealed, and the Brokerage it was given by: it's only ever sent there. */
  token?: string;
  tokenServer?: string;
  /** This computer's id on the account (from the link), to sign itself out with. */
  device?: string | null;
  account?: DesktopMe["account"] | null;
  hosted?: boolean;
  /** The account chose its own AI: this computer answers its web chats and runs its routines while it's open. */
  ownAi?: boolean;
  balance6?: string | null;
  /** The AI agents use unless they have their own. */
  ai: AiChoice;
  /** Agents with an AI, model and effort of their own, by agent id. */
  agentAi: Record<string, AiChoice>;
  /** API keys the person chose instead of a tool's own sign-in, sealed. */
  keys: Partial<Record<ProviderId, string>>;
  /** Each agent's conversation with this computer's AI, so a chat goes on where it was. */
  sessions: Record<string, AgentSession>;
  onboarded: boolean;
  mock: boolean;
  /** The app's notifications: off only once the person turned them off in Settings. */
  notify?: boolean;
  /** The run of each routine last started here (its due time, ms), by routine id, so one run never starts twice. */
  routineDone: Record<string, number>;
  ran: { agent: string; routine: string; at: number; result: string }[];
  /** The account's sign-in id, as the server last said. */
  accountId?: string | null;
  /** Each AI's plan limits, as last read here. */
  limits?: Partial<Record<ProviderId, AiLimit>>;
  /** The venues' trading keys (keys.ts), sealed, by venue and slot: they never reach the window. */
  tradeKeys?: Record<string, { key: string; address: string; expiry: number }>;
}

const FRESH: Saved = { server: DEFAULT_SERVER, ai: { provider: null, model: "", effort: "" }, agentAi: {}, keys: {}, sessions: {}, onboarded: false, mock: false, routineDone: {}, ran: [] };

let file = "";
let data: Saved = { ...FRESH };

export function loadStore(): void {
  file = join(app.getPath("userData"), "brokerage.json");
  try {
    data = { ...FRESH, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>) };
  } catch {
    data = { ...FRESH };
  }
  data.server = serverOf(devEnv("BROKERAGE_SERVER"));
  // The stand-in server: only a development build's choice.
  data.mock = devBuild && (data.mock || process.env.BROKERAGE_MOCK === "1");
}

/** Brokerage's address: Chance's, or a development build's own (https, or one on this computer). */
function serverOf(asked: string | null): string {
  if (!asked) return DEFAULT_SERVER;
  try {
    const u = new URL(asked);
    if (u.protocol === "https:" || (u.protocol === "http:" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname))) return u.origin;
  } catch { /* not an address */ }
  return DEFAULT_SERVER;
}

function save(): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const { server: _where, ...kept } = data;
  writeFileSync(tmp, JSON.stringify(kept, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}

export const store = {
  get: () => data,
  set(patch: Partial<Saved>): void {
    data = { ...data, ...patch };
    save();
  },
};

export const seal = (v: string) => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(v).toString("base64") : null);
export const unseal = (v: string | undefined) => {
  if (!v || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(v, "base64"));
  } catch {
    return null;
  }
};

/** The token only lives sealed on disk: where the system can't seal it, it lasts until the app quits. */
let tokenInMemory: string | null = null;

/** Brokerage's address before it moved to DEFAULT_SERVER: a sign-in given there is the same Brokerage's. */
const MOVED_FROM = "https://brokerage.chance.cc";
const where = (server: string) => (server === MOVED_FROM ? DEFAULT_SERVER : server);

export const secrets = {
  /** The token, for the Brokerage it was given by only (one from before that was noted was Chance's). */
  token: (): string | null => (where(data.tokenServer ?? DEFAULT_SERVER) === where(data.server) ? unseal(data.token) ?? tokenInMemory : null),
  setToken(v: string | null): void {
    tokenInMemory = v && !safeStorage.isEncryptionAvailable() ? v : null;
    store.set({ token: v ? seal(v) ?? undefined : undefined, tokenServer: v ? data.server : undefined });
  },
  key: (p: ProviderId): string | null => unseal(data.keys[p]),
  setKey(p: ProviderId, v: string | null): void {
    const keys = { ...data.keys };
    if (v) {
      const s = seal(v);
      if (!s) throw new Error("This computer can't keep a key safely, so it isn't saved.");
      keys[p] = s;
    } else delete keys[p];
    store.set({ keys });
  },
};

/** An empty folder of its own for each agent's AI to work in, so no project's files or rules come along. */
export function agentDir(ref: string): string {
  const dir = join(app.getPath("userData"), "agents", ref.replace(/[^\w-]/g, "_"));
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** An agent's AI: its own pick when it has one, else the app's default. */
export function aiFor(agentId: string): AgentAi {
  const own = data.agentAi[agentId];
  return own?.provider ? { ...own, own: true } : { ...data.ai, own: false };
}
