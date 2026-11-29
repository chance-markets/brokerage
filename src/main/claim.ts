/**
 * Signing in carries the computer's team into the account, once: the agents made here, their chats and the rooms go
 * to Brokerage (POST /api/desktop/claim), each agent's AI and connectors here follow it to its new id, and the team kept
 * here empties. If the account can't take it right now, the team stays here and it's tried at the next start.
 */
import { local } from "./local/store";
import { request } from "./server";
import { store } from "./store";

/** Moves what was kept under the computer's ids over to the account's. */
export const carryHooks = { rekey: (_map: Record<string, string>): void => {} };

let carrying = false;

export async function carryTeam(): Promise<{ agents: number; chats: number; rooms: number } | null> {
  if (carrying || !local.hasAnything()) return null;
  carrying = true;
  try {
    const all = local.all();
    const body = {
      agents: all.agents.map((a) => ({ id: a.id, starter: a.starter, name: a.name, title: a.title, look: a.look, instructions: a.instructions })),
      threads: all.threads.filter((t) => t.messages.some((m) => !m.hidden)).map((t) => ({
        id: t.id,
        agentId: t.agentId,
        main: all.agents.some((a) => a.threadId === t.id),
        ...(t.title ? { title: t.title } : {}),
        ...(t.room ? { room: { name: t.room.name, members: t.room.members } } : {}),
        messages: t.messages.filter((m) => !m.hidden && (m.role === "user" || m.role === "assistant")).map((m) => ({
          role: m.role, text: m.text, at: m.at,
          ...(m.by ? { by: m.by } : {}),
          ...(m.from ? { from: { agentId: m.from.agentId } } : {}),
          ...(m.calls?.length ? { calls: m.calls.filter((c) => c.state !== "pending" && c.state !== "running").map((c) => ({ name: c.name, args: c.args, state: c.state, summary: c.summary, result: c.result })) } : {}),
        })),
      })),
    };
    const r = await request<{ agents: Record<string, string>; chats: number; rooms: number }>("/api/desktop/claim", { body, timeoutMs: 60_000 });
    // Each agent's AI here follows it to its id on the account.
    const s = store.get();
    const agentAi = { ...s.agentAi };
    for (const [from, to] of Object.entries(r.agents)) {
      if (agentAi[from] && !agentAi[to]) agentAi[to] = agentAi[from];
      delete agentAi[from];
    }
    store.set({ agentAi });
    carryHooks.rekey(r.agents);
    local.clear();
    return { agents: Object.keys(r.agents).length, chats: r.chats, rooms: r.rooms };
  } catch {
    return null;
  } finally {
    carrying = false;
  }
}
