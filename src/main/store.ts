/**
 * What this computer remembers: which Brokerage it talks to, its token (sealed by the system keychain), the AI the
 * person picked, each agent's AI session, and when routines last ran here. One small file in the app's data folder.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { app, safeStorage } from "electron";
import { DEFAULT_SERVER, type DesktopMe, type ProviderId } from "@shared/contract";
import type { AgentAi, AiChoice, AiLimit } from "@shared/ipc";

export interface AgentSession {
  provider: ProviderId;
  id: string;
  revision: string;
  /** When this AI session last answered: what the chat got after that (from the web, say) is recapped to it. */
  seenAt?: number;
}

interface Saved {
  server: string;
  /** The computer's token, sealed. */
  token?: string;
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
  /** The run of each routine last started here (its due time, ms), by routine id, so one run never starts twice. */
  routineDone: Record<string, number>;
  ran: { agent: string; routine: string; at: number; result: string }[];
  /** The account's sign-in id, as the server last said. */
  accountId?: string | null;
  /** Each AI's plan limits, as last read here. */
  limits?: Partial<Record<ProviderId, AiLimit>>;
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
  if (process.env.BROKERAGE_SERVER) data.server = process.env.BROKERAGE_SERVER;
  if (process.env.BROKERAGE_MOCK === "1") data.mock = true;
}

function save(): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}

export const store = {
  get: () => data,
  set(patch: Partial<Saved>): void {
    data = { ...data, ...patch };
    save();
  },
};

const seal = (v: string) => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(v).toString("base64") : null);
const unseal = (v: string | undefined) => {
  if (!v || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(v, "base64"));
  } catch {
    return null;
  }
};

/** The token only lives sealed on disk: where the system can't seal it, it lasts until the app quits. */
let tokenInMemory: string | null = null;

export const secrets = {
  token: (): string | null => unseal(data.token) ?? tokenInMemory,
  setToken(v: string | null): void {
    tokenInMemory = v && !safeStorage.isEncryptionAvailable() ? v : null;
    store.set({ token: v ? seal(v) ?? undefined : undefined });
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
