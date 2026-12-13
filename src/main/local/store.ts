/**
 * The team on this computer while it isn't signed in to a Brokerage account: its agents, their chats and its rooms,
 * kept in one file in the app's data folder. Signing in carries them into the account (../claim), and this empties.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { app } from "electron";
import type { Agent, Thread } from "@shared/harness/types";

/** Whose records these are: nobody's account, this computer's. */
export const HERE = "this-computer";

interface Saved { agents: Agent[]; threads: Thread[]; claimWallet?: string }

let file = "";
let data: Saved = { agents: [], threads: [] };

export function loadLocal(): void {
  file = join(app.getPath("userData"), "team.json");
  try {
    const j = JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>;
    data = { agents: Array.isArray(j.agents) ? j.agents : [], threads: Array.isArray(j.threads) ? j.threads : [], claimWallet: j.claimWallet };
  } catch {
    data = { agents: [], threads: [] };
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Written a moment after the last change (a turn saves often), and at once when asked. */
function save(now = false): void {
  if (timer) clearTimeout(timer);
  const write = () => {
    timer = null;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, file);
  };
  if (now) write();
  else timer = setTimeout(write, 250);
}

const MOST_MESSAGES = 400;

export const local = {
  /** The agents, the removed left out, in the order they were made. */
  agents: (): Agent[] => data.agents.filter((a) => !a.deletedAt).sort((a, b) => a.createdAt - b.createdAt),
  agent: (id: string): Agent | null => data.agents.find((a) => a.id === id && !a.deletedAt) ?? null,
  saveAgent(a: Agent): Agent {
    const next = { ...a, updatedAt: Date.now() };
    data.agents = [...data.agents.filter((x) => x.id !== a.id), next];
    save();
    return next;
  },
  thread: (id: string): Thread | null => data.threads.find((t) => t.id === id) ?? null,
  /** An agent's own chats (rooms left out). */
  threadsOf: (agentId: string): Thread[] => data.threads.filter((t) => t.agentId === agentId && !t.room),
  rooms: (): Thread[] => data.threads.filter((t) => !!t.room && !t.archivedAt),
  saveThread(t: Thread): Thread {
    const next = { ...t, messages: t.messages.slice(-MOST_MESSAGES), updatedAt: Date.now() };
    data.threads = [...data.threads.filter((x) => x.id !== t.id), next];
    save();
    return next;
  },
  /** Anything worth carrying into an account: an agent of the owner's own, or a word said in any chat. */
  hasAnything: (): boolean => data.agents.some((a) => !a.deletedAt && !a.starter) || data.threads.some((t) => t.messages.some((m) => !m.hidden)),
  /** Everything, as it stands (for carrying it into the account). */
  all: (): Saved => ({ agents: data.agents.filter((a) => !a.deletedAt), threads: data.threads.filter((t) => !t.archivedAt) }),
  /** A retry belongs to the account that first attempted this import. */
  reserveImport(wallet: string): boolean {
    if (data.claimWallet && data.claimWallet !== wallet) return false;
    data.claimWallet = wallet;
    save(true);
    return true;
  },
  /** Carried into the account: this computer starts again with a fresh team when it's next signed out. */
  clear(): void {
    data = { agents: [], threads: [] };
    save(true);
  },
  flush: (): void => { if (timer) save(true); },
};
