/**
 * Brokerage's agent routes, answered on this computer while it isn't signed in: the screens ask the same paths they
 * ask the server, and the team kept here answers in the server's own shapes. What only an account has (markets,
 * money, lessons, the marketplace, hosting) answers "sign in first".
 */
import type { Agent } from "@shared/harness/types";
import { readRules, restrictedAccess } from "@shared/harness/limits";
import { isLook } from "@shared/harness/types";
import { readResearch } from "@shared/harness/research";
import { readVenues } from "@shared/harness/venues";
import { ApiFail } from "../server";
import { local } from "./store";
import {
  agentView, chatView, createHere, createRoom, editRoom, findHere, mainChat, ownChat, readDraft, roomView, roomsHere, startChat, teamHere,
} from "./team";

export interface LocalInit { method?: string; body?: unknown }

/** Which of the computer's connectors each agent may use, kept by the connectors themselves (wired in at start). */
export const connectorsOf = { get: (_agentId: string): string[] => [], set: (_agentId: string, _ids: string[]): void => {} };

const signIn = () => new ApiFail("Sign in to Brokerage for this.", 401, "signed-out");
const notFound = (what: string) => new ApiFail(`That ${what} isn't here.`, 404);
const words = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max) : null);

const view = (a: Agent) => agentView(a, connectorsOf.get(a.id));

function team() {
  const agents = teamHere();
  return {
    agents: agents.map(view),
    rooms: roomsHere(),
    hosting: { active: false, periodEnd: null, renew: false, paying: null, price: 19 },
  };
}

function patchAgent(a: Agent, b: Record<string, unknown>): Agent {
  const next: Agent = { ...a };
  if ("name" in b) { const v = words(b.name, 40); if (!v) throw new ApiFail("Give it a name.", 400); next.name = v; }
  if ("title" in b) next.title = words(b.title, 80) ?? next.title;
  if ("instructions" in b) { const v = words(b.instructions, 4_000); if (!v) throw new ApiFail("Its instructions can't be empty.", 400); next.instructions = v; }
  if ("look" in b) { if (!isLook(b.look)) throw new ApiFail("That look isn't one of the puffs.", 400); next.look = b.look; }
  if ("venues" in b) { const v = readVenues(b.venues); if (!v) throw new ApiFail("Unreadable venues.", 400); next.venues = v; }
  // Its research sources, kept for when this computer signs in (Brokerage's research tools come with the account).
  if ("research" in b) { const r = readResearch(b.research); if (r === undefined) throw new ApiFail("Unreadable research sources.", 400); if (r === null) delete next.research; else next.research = r; }
  if ("pinned" in b) next.pinned = b.pinned === true;
  if ("connectors" in b && Array.isArray(b.connectors)) connectorsOf.set(a.id, b.connectors.filter((x): x is string => typeof x === "string").slice(0, 10));
  if ("access" in b || "limits" in b) {
    if (a.starter) throw signIn();
    const rules = readRules(b);
    if ("limits" in b && !rules.limits) throw new ApiFail("Enter a positive dollar limit, or clear it for no limit.", 400);
    if (rules.limits) next.limits = rules.limits;
    if (rules.access) next.access = { ...a.access, ...restrictedAccess(rules.access) };
  }
  if (Array.isArray(b.routines) && b.routines.length) throw signIn();
  return local.saveAgent(next);
}

export async function localRequest<T>(path: string, init: LocalInit = {}): Promise<T> {
  const url = new URL(path, "http://here");
  const p = url.pathname.replace(/\/+$/, "");
  const method = (init.method ?? (init.body !== undefined ? "POST" : "GET")).toUpperCase();
  const b = (init.body && typeof init.body === "object" ? init.body : {}) as Record<string, unknown>;
  const out = (v: unknown) => v as T;

  if (p === "/api/harness/agents") {
    if (method === "GET") return out(team());
    if (method === "POST") {
      const d = readDraft(b.draft);
      if (!d) throw new ApiFail("Give it a name, a look and its instructions.", 400);
      if (teamHere().length >= 24) throw new ApiFail("Your team is full: 24 agents at most. Remove one to add another.", 400);
      return out({ agent: view(createHere(d)) });
    }
  }

  const agent = p.match(/^\/api\/harness\/agents\/([^/]+)(\/chat)?$/);
  if (agent) {
    const a = findHere(decodeURIComponent(agent[1]));
    if (!a) throw notFound("agent");
    if (agent[2]) {
      const action = b.action;
      if (action === "read") {
        const t = b.thread ? ownChat(a, b.thread) : mainChat(a);
        if (t) local.saveThread({ ...t, readAt: Date.now() });
        return out({ ok: true });
      }
      if (action === "fresh") return out({ agent: view(a), chat: chatView(startChat(a)) });
      if (action === "rename") {
        const t = ownChat(a, b.thread);
        const title = words(b.title, 60);
        if (!t || !title) throw new ApiFail("Give the chat a name.", 400);
        return out({ agent: view(a), chat: chatView(local.saveThread({ ...t, title })) });
      }
      if (action === "archive") {
        const t = ownChat(a, b.thread);
        if (!t) throw notFound("chat");
        if (t.id === a.threadId) throw new ApiFail("The main chat stays. Start a new one instead.", 400);
        local.saveThread({ ...t, archivedAt: Date.now() });
        return out({ agent: view(a) });
      }
      throw new ApiFail("Read, fresh, rename or archive.", 400);
    }
    if (method === "GET") {
      const thread = url.searchParams.get("thread");
      const t = thread ? ownChat(a, thread) : mainChat(a);
      if (!t) throw notFound("chat");
      return out({ agent: view(a), chat: chatView(t) });
    }
    if (method === "PATCH") return out({ agent: view(patchAgent(a, b)) });
    if (method === "DELETE") {
      if (a.starter === "chief") throw new ApiFail("Chief runs your desk, so it stays.", 400);
      local.saveAgent({ ...a, deletedAt: Date.now() });
      return out({ ok: true });
    }
  }

  if (p === "/api/harness/rooms") {
    if (method === "GET") return out({ rooms: roomsHere() });
    const t = createRoom(b);
    if (typeof t === "string") throw new ApiFail(t, 400);
    return out({ room: roomView(t), chat: chatView(t) });
  }
  const room = p.match(/^\/api\/harness\/rooms\/([^/]+)(\/chat)?$/);
  if (room) {
    const t = local.thread(decodeURIComponent(room[1]));
    if (!t?.room || t.archivedAt) throw notFound("room");
    if (room[2]) { local.saveThread({ ...t, readAt: Date.now() }); return out({ ok: true }); }
    if (method === "GET") return out({ room: roomView(t), chat: chatView(t) });
    if (method === "PATCH") {
      const n = editRoom(t, b);
      if (typeof n === "string") throw new ApiFail(n, 400);
      return out({ room: roomView(n) });
    }
    if (method === "DELETE") { local.saveThread({ ...t, archivedAt: Date.now() }); return out({ ok: true }); }
  }

  // The owner's skill library lives with an account; here there's none to pick from yet.
  if (p === "/api/harness/skills" && method === "GET") return out({ skills: [] });
  // Markets for @ come from Brokerage's own data.
  if (p === "/api/harness/suggest") return out({ markets: [] });

  throw signIn();
}
