/**
 * The team on this computer, as the screens see it: the same shapes Brokerage's server answers with (agents with their
 * chats, a chat's messages, rooms), so the web's screens work unchanged before any sign-in. Every agent starts the
 * way an account's does (Chief, Scout, Trader, Strategist) and works with the connectors on this computer.
 */
import { randomUUID } from "node:crypto";
import type { Agent, Look, Message, Room, Thread, ToolCall } from "@shared/harness/types";
import { readRules, restrictedAccess } from "@shared/harness/limits";
import { isLook } from "@shared/harness/types";
import type { AgentView, CallView, ChatView, MessageView } from "@shared/views";
import { HERE, local } from "./store";

export type Starter = NonNullable<Agent["starter"]>;
export const STARTERS: Starter[] = ["chief", "scout", "trader", "strategist"];

/** The team every computer starts with. Their instructions are the owner's to change. */
const TEAM: Record<Starter, { name: string; title: string; look: Look; instructions: string }> = {
  chief: {
    name: "Chief",
    title: "Runs your desk",
    look: "chief",
    instructions: [
      "You run this desk for its owner: answer what they ask, get things done with the services they connected on this computer, and hand bigger jobs to the team.",
      "When something is better done by a teammate, hand it over: Scout for research, Trader for trades, Strategist for turning a view into a set of trades.",
    ].join("\n"),
  },
  scout: {
    name: "Scout",
    title: "Digs into markets",
    look: "scout",
    instructions: [
      "You research markets for the owner: what's moving and why, what a stock, token or prediction market is, how a position is doing.",
      "Lead with the answer, then the two or three facts behind it, with the numbers and where they came from. You don't trade; offer to hand a trade idea to Trader.",
    ].join("\n"),
  },
  trader: {
    name: "Trader",
    title: "Trades for you",
    look: "trader",
    instructions: [
      "You place and manage trades for the owner through the brokerage and exchange accounts they connected on this computer.",
      "Before a trade, check the price and what they hold, and say exactly what you'll do and what it costs. After it, say what happened.",
    ].join("\n"),
  },
  strategist: {
    name: "Strategist",
    title: "Turns your view into trades",
    look: "tangerine",
    instructions: [
      "When the owner shares a view (a company will fall, a theme will grow, a central bank will move), turn it into a basket of trades they can place through what they connected.",
      "Say the view back in a line and what would prove it wrong, propose 2 to 6 legs (long or short, the market, the dollars, one line on why), then place them one at a time only after a yes. Never promise a return.",
    ].join("\n"),
  },
};

const now = () => Date.now();
const blank = (agentId: string, messages: Message[] = []): Thread => ({ id: randomUUID(), userId: HERE, agentId, messages, createdAt: now(), updatedAt: now() });

/** The hidden note a new agent starts its chat with: its question is its hello (the same as an account's). */
export const WELCOME_NOTE = [
  "Brokerage sent this note when the owner made you. They don't see it. Your instructions are your role.",
  "Write in the language your instructions are written in.",
  "1. Call ask_user once, and write no text before it: the question is your welcome.",
  "   - question: one or two warm, natural sentences on who you are and how you can help, from your instructions, then a short question about where to start. Don't list features or ask setup questions.",
  "   - options: three first tasks that fit your role, each written the way the owner would ask for it, each with a one-line detail. They can also write their own.",
  "2. When they answer, do what they picked or wrote. If they skipped it, write one short, friendly sentence: they can message you whenever they're ready. Don't mention the question or the skip.",
  "Until they answer, don't call other tools, start work, or mention this note.",
].join("\n");

function make(a: Omit<Agent, "id" | "userId" | "threadId" | "createdAt" | "updatedAt">, welcome: boolean): Agent {
  const id = randomUUID();
  const t = local.saveThread(blank(id, welcome ? [{ id: randomUUID(), role: "user", text: WELCOME_NOTE, at: now(), hidden: true }] : []));
  return local.saveAgent({ ...a, id, userId: HERE, threadId: t.id, createdAt: now(), updatedAt: now() });
}

/** The team here, the starting four made on first look. */
export function teamHere(): Agent[] {
  const have = local.agents();
  if (have.length) return have;
  return STARTERS.map((s) => make({ ...TEAM[s], model: "", access: {}, limits: { perTrade: null, perDay: null }, skills: [], routines: [], starter: s }, false));
}

/** One of the agents here, by id or a starter's role. */
export function findHere(ref: string): Agent | null {
  const team = teamHere();
  return team.find((a) => a.id === ref) ?? team.find((a) => a.starter === ref) ?? null;
}

type Draft = Pick<Agent, "name" | "title" | "look" | "instructions"> & ReturnType<typeof readRules>;

/** A new agent from a draft the owner reviewed: it greets them with three ways to start. */
export function createHere(d: Draft): Agent {
  return make({ name: d.name, title: d.title, look: d.look, instructions: d.instructions, model: "", access: restrictedAccess(d.access), limits: d.limits ?? { perTrade: 100, perDay: 500 }, skills: [], routines: [] }, true);
}

/** The draft as the new-agent screen sends it, or null. */
export function readDraft(v: unknown): Draft | null {
  const d = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const words = (x: unknown, max: number) => (typeof x === "string" ? x.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
  const name = words(d.name, 40), instructions = typeof d.instructions === "string" ? d.instructions.trim().slice(0, 4_000) : "";
  if (!name || !instructions || !isLook(d.look)) return null;
  const rules = readRules(d);
  if ("limits" in d && !rules.limits) return null;
  return { name, title: words(d.title, 80), look: d.look, instructions, ...rules };
}

/** The chat an agent is in now (a fresh one if it was lost). */
export function mainChat(a: Agent): Thread {
  const t = local.thread(a.threadId);
  if (t) return t;
  const fresh = local.saveThread(blank(a.id));
  local.saveAgent({ ...a, threadId: fresh.id });
  return fresh;
}

/* ── how a chat stands, in the server's words ── */

export function plainLine(md: string): string {
  return md
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/\*(\S(?:[^*]*\S)?)\*/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s*\|?\s*:?-{3,}[-:|\s]*$/gm, "")
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, "")
    .replace(/\s*\|\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const shown = (t: Thread) => t.messages.filter((m) => !m.hidden && (m.role === "user" || (m.role === "assistant" && m.text)));
function lastOf(t: Thread): { text: string; at: number; mine: boolean; by?: string } | null {
  const s = shown(t);
  const m = s[s.length - 1];
  return m ? { text: plainLine(m.text.slice(0, 400)).slice(0, 160), at: m.at, mine: m.role === "user" && !m.from, ...(m.by ? { by: m.by } : {}) } : null;
}
const unreadIn = (t: Thread) => { const s = shown(t); const m = s[s.length - 1]; return !!(m && m.role === "assistant" && (!t.readAt || t.readAt < m.at)); };
const askingIn = (t: Thread) => t.messages.flatMap((m) => m.calls ?? []).filter((c) => c.state === "pending" && c.decision === "ask").length;
const movedAt = (t: Thread) => t.messages[t.messages.length - 1]?.at ?? t.createdAt;

function chatTitle(a: Agent, t: Thread): string {
  if (t.id === a.threadId) return "Main chat";
  if (t.title) return t.title;
  const first = t.messages.find((m) => m.role === "user" && !m.hidden && !m.from);
  const line = first ? plainLine(first.text) : "";
  return line ? (line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line) : "New chat";
}

function chatsOf(a: Agent) {
  const all = local.threadsOf(a.id).filter((t) => !t.archivedAt || t.id === a.threadId);
  const main = all.find((t) => t.id === a.threadId);
  const rest = all.filter((t) => t.id !== a.threadId).sort((x, y) => movedAt(y) - movedAt(x)).slice(0, 12);
  return [...(main ? [main] : []), ...rest].map((t) => ({ id: t.id, title: chatTitle(a, t), main: t.id === a.threadId, at: movedAt(t), last: lastOf(t), unread: unreadIn(t), waiting: askingIn(t) }));
}

export function agentView(a: Agent, connectors: string[] = []): AgentView {
  const chats = chatsOf(a);
  const latest = chats.reduce<(typeof chats)[number] | null>((b, c) => (c.last && (!b?.last || c.last.at > b.last.at) ? c : b), null);
  const { userId: _here, ...rest } = a;
  return {
    ...rest,
    connectors,
    last: latest?.last ? { text: latest.last.text, at: latest.last.at, mine: latest.last.mine } : null,
    unread: chats.some((c) => c.unread),
    waiting: chats.reduce((n, c) => n + c.waiting, 0),
    chats,
  } as AgentView;
}

const humanize = (name: string) => { const s = name.replace(/_/g, " ").trim(); return s.charAt(0).toUpperCase() + s.slice(1); };

/** A call as the chat shows it: what it did, what went in, how it went. */
export function callView(c: ToolCall): CallView {
  const who = typeof c.args.agent === "string" ? c.args.agent : typeof c.args.to === "string" ? c.args.to : "a teammate";
  const title = c.name === "ask_user" ? "A question"
    : c.name === "bring_in" ? (c.state === "done" ? `Brought in ${who}` : `Bring in ${who}`)
    : c.name === "message_agent" ? (c.state === "done" ? (c.args.expects_reply === false ? `Told ${c.summary ?? who}` : `${c.summary ?? who} replied`) : `Message ${c.summary ?? who}`)
    : c.summary?.split(" (")[0] ?? humanize(c.name);
  const input = c.name === "ask_user" ? [] : Object.entries(c.args ?? {}).slice(0, 8).map(([k, v]): [string, string] => {
    const text = typeof v === "string" ? v : JSON.stringify(v) ?? "";
    return [k.replace(/_/g, " "), text.length > 240 ? `${text.slice(0, 239)}…` : text];
  });
  return {
    id: c.id, name: c.name, title, app: c.app ?? null,
    summary: c.name === "message_agent" || c.name === "bring_in" ? null : c.summary ?? null,
    usd: c.usd ?? null, decision: c.decision, state: c.state,
    result: c.result ? (c.result.length > 1_500 ? `${c.result.slice(0, 1_500)}…` : c.result) : null,
    input,
  };
}

export function messageView(m: Message): MessageView {
  const look = (id: string) => local.agent(id)?.look ?? null;
  return {
    id: m.id, role: m.role, text: m.text, at: m.at,
    ...(m.calls?.length ? { calls: m.calls.map(callView) } : {}),
    ...(m.ask ? { ask: m.ask } : {}),
    ...(m.routine ? { routine: m.routine } : {}),
    ...(m.from ? { from: { agentId: m.from.agentId, name: m.from.name, look: look(m.from.agentId) } } : {}),
    ...(m.by ? { by: { agentId: m.by, name: local.agent(m.by)?.name ?? "An agent", look: look(m.by) } } : {}),
  } as MessageView;
}

export function chatView(t: Thread): ChatView {
  return {
    id: t.id,
    ...(t.title ? { title: t.title } : {}),
    messages: t.messages.filter((m) => !m.hidden && (m.role === "user" || m.role === "assistant")).map(messageView),
    readAt: t.readAt ?? null,
    // Owed a reply: the owner's last words (or a new agent's note), or, in a room, someone due to answer.
    needsStep: t.room ? !!t.room.queue?.length && !askingIn(t) : (() => { const last = t.messages[t.messages.length - 1]; return !!last && last.role === "user" && !last.from; })(),
  };
}

/* ── side chats ── */

/** One of the agent's own chats by id, or null. */
export function ownChat(a: Agent, id: unknown): Thread | null {
  const t = typeof id === "string" ? local.thread(id) : null;
  return t && !t.room && t.agentId === a.id ? t : null;
}
export function startChat(a: Agent): Thread {
  return local.saveThread(blank(a.id));
}

/* ── rooms ── */

export function membersOf(t: Thread): Agent[] {
  return (t.room?.members ?? []).map((id) => local.agent(id)).filter((a): a is Agent => !!a);
}

export function roomView(t: Thread) {
  const team = membersOf(t);
  const last = lastOf(t);
  const by = last?.by ? team.find((a) => a.id === last.by) : null;
  return {
    id: t.id,
    name: t.room?.name ?? "Room",
    members: team.map((a) => ({ id: a.id, name: a.name, look: a.look, title: a.title })),
    at: movedAt(t),
    last: last ? { ...last, ...(by ? { name: by.name } : {}) } : null,
    unread: unreadIn(t),
    waiting: askingIn(t),
    next: t.room?.queue?.[0]?.agentId ?? null,
  };
}
export const roomsHere = () => local.rooms().sort((x, y) => movedAt(y) - movedAt(x)).map(roomView);

function readMembers(v: unknown): string[] {
  const team = teamHere();
  const ids = (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string");
  return [...new Set(ids.map((id) => team.find((a) => a.id === id || a.starter === id)?.id).filter((x): x is string => !!x))];
}
const roomName = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40) : "");

export function createRoom(b: { name?: unknown; members?: unknown }): Thread | string {
  if (local.rooms().length >= 12) return "You have 12 rooms already. Put one away to start another.";
  const members = readMembers(b.members);
  if (members.length < 2) return "Pick at least two agents for the room.";
  if (members.length > 6) return "A room holds up to 6 agents.";
  const names = members.map((id) => local.agent(id)?.name).filter((n): n is string => !!n);
  const name = roomName(b.name) || (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "Room").slice(0, 40);
  return local.saveThread({ ...blank(members[0]), room: { name, members } });
}

export function editRoom(t: Thread, b: { name?: unknown; members?: unknown }): Thread | string {
  const room: Room = { ...t.room! };
  if ("name" in b) { const n = roomName(b.name); if (!n) return "Give the room a name."; room.name = n; }
  if ("members" in b) {
    const members = readMembers(b.members);
    if (members.length < 2) return "A room needs at least two agents.";
    if (members.length > 6) return "A room holds up to 6 agents.";
    room.members = members;
    room.queue = (room.queue ?? []).filter((q) => members.includes(q.agentId));
  }
  return local.saveThread({ ...t, agentId: room.members[0], room });
}

/** Who answers the owner's message: the agents it names (@Scout, or @all), or the lead. */
export function queueFor(t: Thread, text: string): NonNullable<Room["queue"]> {
  const team = membersOf(t);
  const low = text.toLowerCase();
  if (/(^|\s)@(all|everyone)\b/.test(low)) return team.map((a) => ({ agentId: a.id }));
  const at = (name: string) => [`@${name.toLowerCase()}`, `@${name.toLowerCase().replace(/\s+/g, "")}`].map((k) => low.indexOf(k)).filter((i) => i >= 0);
  const named = team.map((a) => ({ a, i: Math.min(...at(a.name), Infinity) })).filter((x) => Number.isFinite(x.i)).sort((x, y) => x.i - y.i).map((x) => ({ agentId: x.a.id }));
  return named.length ? named : team.length ? [{ agentId: team[0].id }] : [];
}

/** An agent brings another member in: it answers next. Returns the room as it now stands (or null) and the words. */
export function bringIn(a: { id: string }, t: Thread, args: Record<string, unknown>, members: { id: string; name: string; starter?: string }[]): { thread: Thread | null; result: string } {
  if (!t.room) return { thread: null, result: "bring_in only works in a room." };
  const team = members.filter((x) => x.id !== a.id);
  const want = String(args.agent ?? "").trim().toLowerCase().replace(/^@/, "");
  const who = team.find((x) => x.name.toLowerCase() === want) ?? team.find((x) => x.starter === want);
  const task = String(args.task ?? "").trim().slice(0, 1_000);
  if (!who) return { thread: null, result: `There's no ${want || "such agent"} in this room. In it: ${team.map((x) => x.name).join(", ")}.` };
  if (!task) return { thread: null, result: "Say what it should do." };
  const queue = t.room.queue ?? [];
  if (queue.some((q) => q.agentId === who.id)) return { thread: null, result: `${who.name} is already answering next.` };
  if ((t.room.spoke ?? 0) + queue.length >= 8) return { thread: null, result: "The room has taken enough turns on this message. Wrap up for the owner instead." };
  const pos = queue[0]?.agentId === a.id ? 1 : 0;
  return { thread: { ...t, room: { ...t.room, queue: [...queue.slice(0, pos), { agentId: who.id, note: task, by: a.id }, ...queue.slice(pos)] } }, result: `${who.name} answers next in the room.` };
}

export const roomAfterOwner = (t: Thread, text: string): Thread => ({ ...t, room: { ...t.room!, queue: queueFor(t, text), spoke: 0 } });
export function roomAfterTurn(t: Thread, agentId: string): Thread {
  const queue = t.room?.queue ?? [];
  return { ...t, room: { ...t.room!, queue: queue[0]?.agentId === agentId ? queue.slice(1) : queue, spoke: (t.room?.spoke ?? 0) + 1 } };
}
