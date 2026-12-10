/**
 * The agent loop on this computer. A turn: the agent's whole instructions and tools are read (from Brokerage when the
 * computer is signed in, from the team kept here when it isn't), the person's AI answers with those tools served here,
 * every call is decided and run (by Brokerage, by a connector on this computer, or by the person's yes), and the
 * exchange is written into the chat it belongs to: the agent's main chat, another of its chats, or a room, where the
 * agents due to answer take their turns one after another. The window sees each step as it happens, in the web chat's
 * own shapes.
 */
import { randomUUID } from "node:crypto";
import { BrowserWindow } from "electron";
import type { CallAnswer, RunnerJob, RunSpec, ToolSpec, TurnBody, TurnCall } from "@shared/contract";
import { chatKey, type ChatEvent, type ChatTarget } from "@shared/ipc";
import type { AgentView, CallView, ChatView, MessageView, TeammateAsk } from "@shared/views";
import type { Ask, Look, Message, Routine, Thread, ToolCall } from "@shared/harness/types";
import { ASK_USER, NO_UPDATE, optionsOf, startBridge, type CallOut } from "./bridge";
import * as held from "./held";
import { BRING_IN, BROWSER_NOTE, MESSAGE_AGENT, localSystem, venueText } from "./local/guide";
import type { Venues } from "@shared/harness/venues";
import { local } from "./local/store";
import { agentView, bringIn, chatView, findHere, mainChat, membersOf, ownChat, roomAfterOwner, roomAfterTurn, roomView, teamHere, WELCOME_NOTE } from "./local/team";
import * as notify from "./notify";
import { findBin } from "./paths";
import { PROVIDERS } from "./providers";
import { outOfPlan } from "./providers/streams";

/** A time to wait for, in a few words: today's as a time, another day's with its weekday. */
function untilWords(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
}
import { ApiFail, request } from "./server";
import { agentDir, aiFor, secrets, store } from "./store";
import { zoneHere } from "./zone";

/** The owner's answer, or (moved) they wrote something else in the chat instead, as Brokerage takes it when they do. */
type Answer = { approve: boolean } | { reply: string } | { moved: true };
const MOVED_ON = "The owner moved on without approving this.";
const WROTE_INSTEAD = "The owner wrote something else instead.";
type RoomView = ReturnType<typeof roomView>;

/** The connectors on this computer, as the turn loop uses them (filled in when the app starts). */
export interface ConnectorTool { fn: string; spec: ToolSpec }
export const connectorHooks = {
  toolsFor: async (_agentId: string): Promise<ConnectorTool[]> => [],
  names: (_agentId: string): { id: string; name: string; tools: number }[] => [],
  decide: (_fn: string): "auto" | "ask" => "ask",
  summary: (_fn: string, _args: Record<string, unknown>): string | null => null,
  /** Where a call goes, whether its yes is held, and the order its tool lists what goes in. */
  card: (_fn: string): { source: string; hold: boolean; order: string[] } | null => null,
  call: async (_fn: string, _args: Record<string, unknown>, _signal?: AbortSignal): Promise<{ text: string; isError?: boolean }> => ({ text: "That connector isn't on this computer any more.", isError: true }),
};
const isConnector = (name: string) => name.startsWith("pc_");

/**
 * Signed in, the account writes the agent's order for each kind of market from what it knows (Brokerage's apps, the
 * account's connectors). An order that names this computer's connectors is said again here, with their names.
 */
function withLocalVenues(system: string, a: { id: string; venues?: Venues }): string {
  const here = connectorHooks.names(a.id);
  if (!a.venues || !here.some((c) => Object.values(a.venues ?? {}).some((ids) => ids?.includes(c.id)))) return system;
  return `${system}\n\n${venueText(a.venues, here, "pc_")}`;
}

/** One agent's turn, as the browser on this computer knows it: whose it is, and the agents waiting on its answer. */
export interface BrowserTurn { turn: string; agentId: string; name: string; look: Look | null; chain: string[] }
/** A browser call before it runs: its line in the chat, whether it waits for the owner's yes, or why it can't run. */
export interface BrowserPrep { ask: boolean; summary: string; input?: [string, string][]; refused?: string; source?: string }
/** What a browser call brought back: words for the agent (a picture too), and a short line for the chat. */
export interface BrowserOut extends CallOut { shown?: string }

/** The browser on this computer, as the turn loop uses it (filled in when the app starts). */
export const browserHooks = {
  tools: (): ToolSpec[] => [],
  prepare: async (_name: string, _args: Record<string, unknown>, _who: BrowserTurn, _signal?: AbortSignal): Promise<BrowserPrep> => ({ ask: false, summary: "", refused: "There's no browser on this computer." }),
  call: async (_name: string, _args: Record<string, unknown>, _who: BrowserTurn, _signal?: AbortSignal): Promise<BrowserOut> => ({ text: "There's no browser on this computer.", isError: true }),
  end: (_turn: string): void => {},
};
const isBrowser = (name: string) => name.startsWith("browser_");

interface Live {
  agentId: string | null;
  abort: AbortController;
  waiting: Map<string, (a: Answer) => void>;
}

/** The turns running now, by chat. */
const live = new Map<string, Live>();

/** What a running turn has shown so far: for a window that opens its chat partway through (to answer a yes, say). */
export interface LiveChat { messages: MessageView[]; draft: string; speaker: string | null; asks?: TeammateAsk[] }
const shown = new Map<string, LiveChat>();

/**
 * What turns handed work by another agent wait on the owner for, shown in the chats that handed it to them too (all
 * the way up the chain), where the owner answers them the same: by that chat's key, then the call's id.
 */
const relayed = new Map<string, Map<string, TeammateAsk>>();

/** A delegated turn's wait starts (an ask) or ends (null): the chats up its chain are told what waits now. */
function relay(keys: string[] | undefined, callId: string, ask: TeammateAsk | null): void {
  for (const k of keys ?? []) {
    const m = relayed.get(k) ?? new Map<string, TeammateAsk>();
    if (ask) m.set(callId, ask);
    else if (!m.delete(callId)) continue;
    if (m.size) relayed.set(k, m);
    else relayed.delete(k);
    emit(k, { type: "asks", asks: [...m.values()] });
  }
}

function keep(key: string, e: ChatEvent): void {
  if (e.type === "done") { shown.delete(key); return; }
  const s = shown.get(key);
  if (!s) return;
  if (e.type === "text") s.draft += e.delta;
  else if (e.type === "speaker") { s.speaker = e.agentId; s.draft = ""; }
  else if (e.type === "message") { s.draft = ""; s.messages = [...s.messages.filter((m) => m.id !== e.message.id), e.message]; }
  else if (e.type === "call") s.messages = s.messages.map((m) => (m.id === e.messageId && m.calls ? { ...m, calls: m.calls.map((c) => (c.id === e.call.id ? e.call : c)) } : m));
  else if (e.type === "asks") s.asks = e.asks;
}

function emit(key: string, e: ChatEvent): void {
  keep(key, e);
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("chat", key, e);
}

/** The turn running in a chat (asked for by any of its keys), as it stands: null when none is. */
export function liveChat(keys: string[]): LiveChat | null {
  for (const k of keys) {
    const s = shown.get(k);
    if (s) return { messages: s.messages, draft: s.draft, speaker: s.speaker, asks: [...(relayed.get(k)?.values() ?? [])] };
  }
  return null;
}

const humanize = (name: string) => {
  const s = name.replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** The chat so far, for an AI session that wasn't there: short, newest last. In a room, who said what. */
function recap(messages: MessageView[], me: string | null): string {
  const lines: string[] = [];
  for (const m of messages.slice(-30)) {
    const text = m.text.trim();
    if (!text || (m.role !== "user" && m.role !== "assistant")) continue;
    const who = m.role === "user" ? (m.from ? m.from.name : "Owner") : m.by && m.by.agentId !== me ? m.by.name : "You";
    lines.push(`${who}: ${text.length > 600 ? `${text.slice(0, 600)}…` : text}`);
  }
  const out = lines.join("\n");
  return out.length > 10_000 ? out.slice(-10_000) : out;
}

/** An agent (or a chat) busy with a turn. */
export function busy(ref: string): boolean {
  if (live.has(ref)) return true;
  for (const l of live.values()) if (l.agentId === ref) return true;
  return false;
}

/* ── where the turn's records are: the account, or this computer ── */

interface Host {
  kind: "server" | "local";
  load(ref: string, thread: string | null): Promise<{ agent: AgentView; chat: ChatView }>;
  room(id: string): Promise<{ room: RoomView; chat: ChatView }>;
  roomSay(id: string, text: string): Promise<void>;
  spec(agent: AgentView, o: { routine: Routine | null; thread: string | null; timeZone: string }): Promise<RunSpec>;
  /** One tool call; `routine`: the routine whose run it's in (Brokerage holds such a call to the rules for acting alone). */
  call(agent: AgentView, b: { callId: string; name: string; args: Record<string, unknown>; timeZone: string; approved?: boolean; thread: string | null; routine?: string | null }): Promise<CallAnswer>;
  save(agent: AgentView, body: TurnBody & { thread?: string | null }): Promise<void>;
}

const enc = encodeURIComponent;

const serverHost: Host = {
  kind: "server",
  load: (ref, thread) => request(`/api/harness/agents/${enc(ref)}${thread ? `?thread=${enc(thread)}` : ""}`),
  room: (id) => request(`/api/harness/rooms/${enc(id)}`),
  roomSay: async (id, text) => { await request(`/api/harness/rooms/${enc(id)}/say`, { body: { text } }); },
  spec: (agent, o) => request(`/api/desktop/agents/${enc(agent.id)}/run?${new URLSearchParams({ timeZone: o.timeZone, ...(o.routine ? { routine: o.routine.id } : {}), ...(o.thread ? { thread: o.thread } : {}) })}`),
  call: (agent, b) => request(`/api/desktop/agents/${enc(agent.id)}/call`, { body: { callId: b.callId, name: b.name, args: b.args, timeZone: b.timeZone, ...(b.approved ? { approved: true } : {}), ...(b.thread ? { thread: b.thread } : {}), ...(b.routine ? { routine: b.routine } : {}) }, timeoutMs: 5 * 60_000 }),
  save: async (agent, body) => { await request(`/api/desktop/agents/${enc(agent.id)}/turn`, { body }); },
};

const at = () => Date.now();

const localHost: Host = {
  kind: "local",
  async load(ref, thread) {
    const a = findHere(ref);
    if (!a) throw new ApiFail("That agent isn't here.", 404);
    const t = thread ? ownChat(a, thread) ?? local.thread(thread) : mainChat(a);
    if (!t) throw new ApiFail("That chat isn't here.", 404);
    return { agent: agentView(a), chat: chatView(t) };
  },
  async room(id) {
    const t = local.thread(id);
    if (!t?.room) throw new ApiFail("That room isn't here.", 404);
    return { room: roomView(t), chat: chatView(t) };
  },
  async roomSay(id, text) {
    const t = local.thread(id);
    if (!t?.room) throw new ApiFail("That room isn't here.", 404);
    const msg: Message = { id: randomUUID(), role: "user", text: text.slice(0, 8_000), at: at() };
    local.saveThread(roomAfterOwner({ ...t, messages: [...t.messages, msg] }, text));
  },
  async spec(agent, o) {
    const a = findHere(agent.id);
    if (!a) throw new ApiFail("That agent isn't here.", 404);
    const t = o.thread ? local.thread(o.thread) : null;
    const head = t?.room?.queue?.[0];
    const room = t?.room ? { thread: t, note: head?.agentId === a.id ? head.note ?? null : null, by: head?.by ? local.agent(head.by)?.name ?? null : null } : null;
    const system = localSystem(a, { team: teamHere(), connectors: connectorHooks.names(a.id), browser: browserHooks.tools().length > 0, room, timeZone: o.timeZone });
    const tools: ToolSpec[] = [MESSAGE_AGENT, ...(room ? [BRING_IN] : [])];
    return { system, tools, revision: `here-${a.updatedAt}` };
  },
  async call(agent, b) {
    if (b.name === "message_agent") {
      const team = teamHere().filter((x) => x.id !== agent.id);
      const want = String(b.args.to ?? "").trim().toLowerCase().replace(/^@/, "");
      const to = team.find((x) => x.name.toLowerCase() === want) ?? team.find((x) => x.starter === want) ?? team.find((x) => x.id === b.args.to);
      const text = typeof b.args.text === "string" ? b.args.text.trim().slice(0, 8_000) : "";
      if (!to) return { state: "blocked", result: `There's no agent called ${String(b.args.to ?? "").slice(0, 40)} on the team. It has: ${team.map((x) => x.name).join(", ")}.` };
      if (!text) return { state: "blocked", result: "Say what you want it to do." };
      return { state: "delegate", to: { id: to.id, name: to.name }, text, expectsReply: b.args.expects_reply !== false };
    }
    if (b.name === "bring_in") {
      const t = b.thread ? local.thread(b.thread) : null;
      if (!t?.room) return { state: "blocked", result: "bring_in only works in a room." };
      const r = bringIn({ id: agent.id }, t, b.args, membersOf(t));
      if (!r.thread) return { state: "blocked", result: r.result };
      local.saveThread(r.thread);
      return { state: "done", result: r.result };
    }
    return { state: "blocked", result: `There's no tool called ${b.name} here.` };
  },
  async save(agent, body) {
    const t = body.thread ? local.thread(body.thread) : (() => { const a = findHere(agent.id); return a ? mainChat(a) : null; })();
    if (!t) return;
    const room = !!t.room;
    const out: Message[] = [];
    const calls: ToolCall[] = (body.calls ?? []).map((c) => ({ id: randomUUID(), name: c.name, args: c.args, decision: c.state === "denied" ? "ask" : "auto", state: c.state, ...(c.summary ? { summary: c.summary } : {}), ...(c.result ? { result: c.result } : {}) }));
    const from = body.from ? { agentId: body.from.agentId, name: body.from.name, delivery: randomUUID() } : undefined;
    if (body.user && !room) out.push({ id: randomUUID(), role: "user", text: body.user.slice(0, 8_000), at: at(), ...(from ? { from } : {}), ...(body.pictures?.length ? { pictures: body.pictures } : {}) });
    if (body.reply || calls.length) out.push({ id: randomUUID(), role: "assistant", text: body.reply ?? "", at: at() + 1, ...(calls.length ? { calls } : {}), ...(room ? { by: agent.id } : {}), ...(body.routine ? { routine: body.routine } : {}) });
    const cur = local.thread(t.id) ?? t;
    const next: Thread = { ...cur, messages: [...cur.messages, ...out] };
    local.saveThread(room ? roomAfterTurn(next, agent.id) : next);
  },
};

/** Where this computer's turns go now: the account once it's signed in, else the team kept here. */
export const host = (): Host => (secrets.token() ? serverHost : localHost);

/* ── starting, answering, stopping ── */

export interface TurnOptions {
  /** The words are already in the chat (a reply that didn't finish, or the note a new agent starts with). */
  quietUser?: boolean;
  routine?: Routine;
  /** The words are a teammate's (message_agent): who sent them, with its face for the chat. */
  from?: { agentId: string; name: string; look: string | null };
  /** The agents already waiting on this request, so nobody is asked back. */
  chain?: string[];
  /** The chats that handed this turn its work, up the chain: what it waits on the owner for shows there too. */
  askIn?: string[];
  /** The owner's web chat asked this computer for the turn: its reply shows there, so it isn't told here. */
  web?: boolean;
  /** The web's ask, for a turn that answers it (a teammate's it brought in too): what it waits on is told there. */
  job?: RunnerJob;
  /** Told how the turn ended: its reply, or what stopped it. */
  done?: (r: { reply: string; error?: string }) => void;
  /** Pictures the owner put in with the words (data: addresses). */
  pictures?: string[];
}

/** The tools that see pictures; the rest are told in a line that the owner put some in. */
const SEES_PICTURES = new Set(["claude", "codex"]);

/** The most agents one request may pass through. */
const MOST_CHAIN = 3;

const targetOf = (t: ChatTarget | string): ChatTarget => (typeof t === "string" ? { agent: t } : t);

/**
 * A teammate's turn for a message from another agent, run here on the teammate's own AI, and its reply. It waits a
 * little for a teammate that's busy with another message.
 */
async function delegate(to: { id: string; name: string }, text: string, from: NonNullable<TurnOptions["from"]>, chain: string[], expectsReply: boolean, job: RunnerJob | undefined, askIn: string[]): Promise<{ ok: boolean; result: string }> {
  for (let i = 0; i < 60 && busy(to.id); i++) await new Promise((r) => setTimeout(r, 1_000));
  return new Promise((resolve) => {
    const started = startTurn({ agent: to.id }, text, {
      from,
      chain,
      askIn,
      ...(job ? { job } : {}),
      done: (r) => {
        if (!expectsReply) return;
        if (r.error && !r.reply) resolve({ ok: false, result: `${to.name} couldn't finish: ${r.error}` });
        else resolve({ ok: true, result: `${to.name} replied (in its own chat; the owner can see it there): ${r.reply || "(it finished without a word)"}` });
      },
    });
    if (!started.ok) resolve({ ok: false, result: `${to.name} couldn't take it: ${started.error ?? "it's busy"}` });
    else if (!expectsReply) resolve({ ok: true, result: `Sent to ${to.name}. It won't reply.` });
  });
}

function canRun(agentId: string): string | null {
  const ai = aiFor(agentId);
  if (!ai.provider) return "Pick the AI your agents run on first, in Settings.";
  const provider = PROVIDERS[ai.provider];
  if (!findBin(provider.bin)) return `${provider.name} isn't installed on this computer. Install it in Settings.`;
  return null;
}

/**
 * Start a turn in a chat: the agent's (main, or another of its chats), or a room (the agents due to answer, one after
 * another). It runs on, streaming to the window. Refused (with words) when it can't start.
 */
export function startTurn(t: ChatTarget | string, text: string, o: TurnOptions = {}): { ok: boolean; error?: string } {
  const target = targetOf(t);
  const key = chatKey(target);
  if (live.has(key) || ("agent" in target && busy(target.agent))) return { ok: false, error: "Your agent is still on the last message." };
  if ("agent" in target) {
    const no = canRun(target.agent);
    if (no) return { ok: false, error: no };
  }
  const l: Live = { agentId: null, abort: new AbortController(), waiting: new Map() };
  live.set(key, l);
  shown.set(key, { messages: [], draft: "", speaker: null });
  const run = "room" in target ? runRoom(target.room, text, o, l, key) : runTurn(target.agent, target.thread ?? null, text, o, l, key);
  void run.then((r) => o.done?.(r), (e) => o.done?.({ reply: "", error: e instanceof Error ? e.message : "The turn stopped." })).finally(() => {
    for (const resolve of l.waiting.values()) resolve({ approve: false });
    live.delete(key);
    shown.delete(key);
  });
  return { ok: true };
}

const settled = (c: CallView) => c.state !== "pending" && c.state !== "running";

/** A call's words, cut for the agent to read. */
const cut = (v: string | null | undefined, max = 600) => {
  const s = (v ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
};

/**
 * A step Brokerage ran (a web turn on AI credits) stopped to wait on the owner, and they've answered: what came of
 * each of its calls, for the agent to go on from here. This computer's AI didn't see that step, so it's told.
 */
function wentOn(m: MessageView): string {
  const lines = (m.calls ?? []).map((c) => {
    const what = c.name === ASK_USER.name ? `You asked${m.ask?.question ? ` "${cut(m.ask.question, 200)}"` : " the owner something"}` : c.summary || c.title;
    const how = cut(c.result) || (c.state === "done" ? "Done." : c.state === "denied" ? "The owner said no." : "It didn't run.");
    return `- ${what}: ${how}`;
  });
  return `[Not the owner's words. Your last step in this chat ran on Brokerage and waited on the owner, who has answered. What came of it:]\n${lines.join("\n")}\n\nGo on from here: finish what the owner asked, or tell them how it went.`;
}

/**
 * The words a turn here starts from, in a chat on the account that owes a reply: the owner's last words, what came of
 * a step Brokerage ran once the owner answered what it waited on, or a new agent's hello (the note it starts with).
 * Null when there's nothing for this computer to do (nothing owed, or the step still runs there: a move landing, a
 * teammate answering).
 */
function owedIn(chat: ChatView, main: boolean): string | null {
  if (!chat.needsStep) return null;
  const last = chat.messages[chat.messages.length - 1];
  // A new agent: its main chat holds only the hidden note it starts with, so its hello is owed.
  if (!last) return main ? WELCOME_NOTE : null;
  if (last.role === "assistant") return last.calls?.length && last.calls.every(settled) ? wentOn(last) : null;
  const words = chat.messages.filter((m) => m.text.trim() && (m.role === "user" || m.role === "assistant"));
  const said = words[words.length - 1];
  return said?.role === "user" && !said.from ? said.text : null;
}

/**
 * The agent owes a reply in a chat: the owner's last words, the rest of a step Brokerage ran once the owner answered
 * what it waited on (here, or on the web), or (a new agent, nothing said yet) its welcome.
 */
export async function resumeTurn(t: ChatTarget | string): Promise<{ ok: boolean; error?: string }> {
  const target = targetOf(t);
  try {
    const h = host();
    if ("room" in target) {
      const { room } = await h.room(target.room);
      return room.next && !room.waiting ? startTurn(target, "", { quietUser: true }) : { ok: true };
    }
    const { chat } = await h.load(target.agent, target.thread ?? null);
    if (h.kind === "server") {
      const words = owedIn(chat, !target.thread);
      return words === null ? { ok: true } : startTurn(target, words, { quietUser: true });
    }
    const shown = chat.messages.filter((m) => m.text.trim() && (m.role === "user" || m.role === "assistant"));
    const last = shown[shown.length - 1];
    if (last?.role === "user" && !last.from) return startTurn(target, last.text, { quietUser: true });
    if (!shown.length && !target.thread) {
      // A new agent: its main chat holds only the note it starts with.
      const a = findHere(target.agent);
      const main = a ? local.thread(a.threadId) : null;
      if (main?.messages.some((m) => m.hidden && m.text === WELCOME_NOTE) && !main.messages.some((m) => m.role === "assistant")) return startTurn(target, WELCOME_NOTE, { quietUser: true });
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't read the chat." };
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A turn the owner's web chat asked this computer for (they chose their own AI): the reply their last words in that
 * chat (or the room's next agent) owe, or the rest of a step Brokerage ran once they answered what it waited on, run
 * here as a turn started here would be. Done when the turn is.
 */
export async function answerFromWeb(job: RunnerJob): Promise<void> {
  const t = job.target;
  const target: ChatTarget = "roomId" in t ? { room: t.roomId } : { agent: t.agentId, thread: t.threadId };
  const h = host();
  if (h.kind !== "server") return;
  // A turn started here comes first: this one waits for it (up to five minutes).
  for (let i = 0; i < 150 && (live.has(chatKey(target)) || ("agent" in target && busy(target.agent))); i++) await pause(2_000);
  const o: TurnOptions = { quietUser: true, web: true, job };
  if ("room" in target) {
    const { room } = await h.room(target.room);
    if (!room.next || room.waiting) return;
    await new Promise<void>((resolve) => { if (!startTurn(target, "", { ...o, done: () => resolve() }).ok) resolve(); });
    return;
  }
  const { chat } = await h.load(target.agent, target.thread ?? null);
  const words = owedIn(chat, !target.thread);
  if (words === null) return;
  await new Promise<void>((resolve) => { if (!startTurn(target, words, { ...o, done: () => resolve() }).ok) resolve(); });
}

export function answer(t: ChatTarget | string, callId: string, a: Answer): boolean {
  const key = chatKey(targetOf(t));
  const l = live.get(key) ?? [...live.values()].find((x) => x.waiting.has(callId));
  const resolve = l?.waiting.get(callId);
  if (!resolve) return false;
  l!.waiting.delete(callId);
  resolve(a);
  return true;
}

export function stop(t: ChatTarget | string): void {
  live.get(chatKey(targetOf(t)))?.abort.abort();
}

/** The app is closing: every running turn stops (its AI with it). */
export function stopAll(): void {
  for (const l of live.values()) l.abort.abort();
}

/** Start an agent's conversations over with this computer's AI. */
export function forget(agentId: string): void {
  const sessions = Object.fromEntries(Object.entries(store.get().sessions).filter(([k]) => k !== agentId && !k.startsWith(`${agentId}:`)));
  store.set({ sessions });
}

/* ── a room: whoever's due answers, one after another ── */

async function runRoom(id: string, text: string, o: TurnOptions, l: Live, key: string): Promise<{ reply: string; error?: string }> {
  const h = host();
  let last: Ended = { reply: "" };
  /** The room's name, and the last answer in it: the one the owner is told about. */
  let name = "";
  let said: { who: string; text: string } | null = null;
  try {
    if (!o.quietUser && text.trim()) await h.roomSay(id, text);
    for (let turns = 0; turns < 10 && !l.abort.signal.aborted; turns++) {
      const { room } = await h.room(id);
      name = room.name;
      const next = room.next;
      if (!next) break;
      const no = canRun(next);
      if (no) { emit(key, { type: "error", message: no }); break; }
      emit(key, { type: "speaker", agentId: next });
      l.agentId = next;
      last = await runTurn(next, id, "", { quietUser: true, ...(o.job ? { job: o.job } : {}) }, l, key, true);
      if (last.reply && last.by) said = { who: last.by, text: last.reply };
      if (last.error && !last.reply) break;
      // Waiting on the owner (a question, or a yes), or nothing moved the line on: the room stops here.
      const after = await h.room(id);
      if (after.room.waiting || after.room.next === next) break;
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : "The room stopped.";
    emit(key, { type: "error", message: error });
    last = { reply: "", error };
  } finally {
    emit(key, { type: "done", state: "done" });
    // One quiet word for the room, with its last answer: the rest is in the room.
    if (said && !o.web) notify.replied({ place: { room: id }, who: said.who, about: name || undefined, text: said.text });
  }
  return last;
}

/** How a turn ended: its reply (and, in a room, who gave it), or what stopped it. */
type Ended = { reply: string; error?: string; by?: string };

/* ── one agent's turn ── */

async function runTurn(ref: string, thread: string | null, text: string, o: TurnOptions, l: Live, key: string, inRoom = false): Promise<Ended> {
  const routine = o.routine ?? null;
  const timeZone = zoneHere();
  const h = host();
  const calls: TurnCall[] = [];
  /** Calls waiting on the owner (a question, or a yes), written in as unanswered if the AI stops first. */
  const pending = new Map<string, { messageId: string; call: CallView; turn: TurnCall }>();
  let quiet = false;
  let segment = "";
  let spec: RunSpec;
  let agent: AgentView;
  let chat: ChatView;
  /** The room's name, when the turn is one agent's in a room. */
  let roomName = "";
  const finish = (r: { reply: string; error?: string }) => { if (!inRoom) emit(key, { type: "done", state: "done" }); return r; };
  try {
    if (inRoom) {
      const r = await h.room(thread!);
      chat = r.chat;
      roomName = r.room.name;
      agent = (await h.load(ref, null)).agent;
    } else {
      ({ agent, chat } = await h.load(ref, thread));
    }
    spec = await h.spec(agent, { routine, thread, timeZone });
  } catch (e) {
    const error = e instanceof Error ? e.message : "Couldn't reach Brokerage.";
    emit(key, { type: "error", message: error });
    return finish({ reply: "", error });
  }
  l.agentId = agent.id;
  /** What the chat held when the turn began: its exchange goes in after them, and the owner's words since are news. */
  const began = new Set(chat.messages.map((m) => m.id));
  const after = chat.messages[chat.messages.length - 1]?.id ?? null;
  /** This turn, as the browser knows it: one turn at a time holds the browser, and lets go when it ends. */
  const turnId = randomUUID();
  // This agent's own AI, model and effort (or the app's default).
  const ai = aiFor(agent.id);
  const providerId = ai.provider;
  const provider = providerId ? PROVIDERS[providerId] : null;
  const path = provider ? findBin(provider.bin) : null;
  if (!providerId || !provider || !path) {
    const error = provider ? `${provider.name} isn't installed on this computer. Install it in Settings.` : "Pick the AI this agent runs on first.";
    emit(key, { type: "error", message: error });
    return finish({ reply: "", error });
  }
  const by = inRoom ? { by: { agentId: agent.id, name: agent.name, look: agent.look } } : {};
  // A teammate's message shows in this agent's chat as that agent's, as it starts.
  if (o.from) emit(key, { type: "message", message: { id: `from-${Date.now()}`, role: "user", text, at: Date.now(), from: { agentId: o.from.agentId, name: o.from.name, look: (o.from.look ?? null) as never } } });
  // The connectors this agent may use on this computer, beside what it was given.
  const plugged = await connectorHooks.toolsFor(agent.id).catch(() => [] as ConnectorTool[]);
  // In a group's chat Brokerage gives the quiet ending too: words that aren't a call get no reply there.
  const quietHere = routine ? undefined : spec.tools.find((t) => t.name === NO_UPDATE.name);
  const own: ToolSpec[] = routine ? [NO_UPDATE] : [ASK_USER, ...(quietHere ? [quietHere] : [])];
  // The browser on this computer, for research: its tools, a few lines on it for a signed-in turn (a turn here gets
  // them in its own instructions), and a revision of its own, so a conversation begun without it starts over with it.
  const web = browserHooks.tools();
  const system = web.length && h.kind === "server" ? `${spec.system}\n\n${BROWSER_NOTE}` : spec.system;
  const revision = web.length ? `${spec.revision}+browser` : spec.revision;
  const tools = [...spec.tools.filter((t) => t.name !== ASK_USER.name && t.name !== NO_UPDATE.name && !isConnector(t.name) && !isBrowser(t.name)), ...plugged.map((x) => x.spec), ...web, ...own];
  const title = (name: string) => tools.find((t) => t.name === name)?.title ?? humanize(name);
  const tag = routine ? { routine: routine.id } : {};

  /** Wait for the owner's answer (a stop, or a routine, answers no at once). */
  const wait = (callId: string) => new Promise<Answer>((resolve) => {
    if (routine || l.abort.signal.aborted) { resolve({ approve: false }); return; }
    l.waiting.set(callId, resolve);
  });
  /** Where this chat is, for the owner to be taken back to it. */
  const place: notify.ChatPlace = inRoom ? { room: thread! } : { agent: agent.id, starter: agent.starter ?? null, thread };
  /**
   * A call starts waiting on the owner: kept until it's answered, and told outside the window. A routine never waits
   * (it's answered no at once), so it tells nobody.
   */
  const hold = (callId: string, p: { messageId: string; call: CallView; turn: TurnCall; ask?: Ask }, kind: "yes" | "question", line: string) => {
    pending.set(callId, p);
    if (routine || l.abort.signal.aborted) return;
    relay(o.askIn, callId, { agentId: agent.id, name: agent.name, look: (agent.look ?? null) as Look | null, thread: thread ?? null, call: p.call, ...(kind === "question" && p.ask ? { ask: p.ask } : {}) });
    notify.waiting({ id: callId, turn: turnId, kind, who: agent.name, line, place, ...(roomName ? { room: roomName } : {}) });
    // A turn for the owner's web chat: the account is told, so that chat says it waits here, and counts it.
    if (o.job) {
      held.hold({ id: callId, kind, agentId: agent.id, line, place: inRoom ? { roomId: thread! } : { agentId: agent.id, threadId: thread }, asked: o.job.target }, turnId);
      watch();
    }
  };
  /** The owner answered in time: false when the turn already wrote the call in as unanswered. */
  const settle = (callId: string) => { notify.answered(callId); held.release(callId); relay(o.askIn, callId, null); return pending.delete(callId); };
  /**
   * A turn for the owner's web chat: while it waits on them here, that chat is read every few seconds, and once they've
   * written something else in it, what waits is set aside, as Brokerage does when they write there.
   */
  let watching: ReturnType<typeof setInterval> | null = null;
  let looking = false;
  const unwatch = () => { if (watching) clearInterval(watching); watching = null; };
  const watch = () => {
    if (watching || h.kind !== "server") return;
    watching = setInterval(() => {
      if (looking) return;
      if (!pending.size) { unwatch(); return; }
      looking = true;
      void (inRoom ? h.room(thread!) : h.load(agent.id, thread))
        .then((r) => {
          if (!r.chat.messages.some((m) => m.role === "user" && !m.from && !began.has(m.id))) return;
          unwatch();
          for (const id of [...pending.keys()]) {
            const resolve = l.waiting.get(id);
            l.waiting.delete(id);
            resolve?.({ moved: true });
          }
        }, () => {})
        .finally(() => { looking = false; });
    }, 5_000);
    watching.unref?.();
  };
  /**
   * What goes into a call, as the owner reads it: each field's name and value. One waiting on their yes shows all of
   * it (up to 40 fields of 4,000 characters); others, a few words of the first eight. Whatever is left out says so.
   */
  const inputOf = (args: Record<string, unknown>, whole = false): [string, string][] => {
    const [fields, chars] = whole ? [40, 4_000] : [8, 240];
    const all = Object.entries(args);
    const rows = all.slice(0, fields).map(([k, v]): [string, string] => {
      const text = typeof v === "string" ? v : JSON.stringify(v) ?? "";
      const label = k.replace(/_/g, " ").slice(0, 60);
      if (text.length <= chars) return [label, text];
      return [label, whole ? `${text.slice(0, chars)}… (${(text.length - chars).toLocaleString("en-US")} more characters)` : `${text.slice(0, chars - 1)}…`];
    });
    if (all.length > fields) rows.push(["…", `${all.length - fields} more`]);
    return rows;
  };
  /** A call's arguments in the order its tool lists them (any others after). */
  const inOrder = (args: Record<string, unknown>, order: string[]) => {
    const rank = (k: string) => { const i = order.indexOf(k); return i < 0 ? order.length : i; };
    return Object.fromEntries(Object.entries(args).sort((x, y) => rank(x[0]) - rank(y[0])));
  };

  /** A connector on this computer: run at once, or after the owner's yes. */
  const connectorCall = async (callId: string, messageId: string, name: string, args: Record<string, unknown>): Promise<CallOut> => {
    const summary = connectorHooks.summary(name, args) ?? title(name);
    const card = connectorHooks.card(name);
    const asks = connectorHooks.decide(name) === "ask";
    // Its card names where it goes and shows all that goes in; one that changes things is held to say yes.
    const shownArgs = card ? inOrder(args, card.order) : args;
    let call: CallView = {
      id: callId, name, title: title(name), app: null, summary, usd: null, decision: "auto", state: "running", result: null,
      input: inputOf(shownArgs, asks), ...(card ? { source: card.source, ...(card.hold ? { hold: true } : {}) } : {}),
    };
    const update = (c: CallView) => emit(key, { type: "call", messageId, call: c });
    if (asks) {
      call = { ...call, decision: "ask", state: "pending" };
      update(call);
      hold(callId, { messageId, call, turn: { name, args, state: "denied", summary, result: "No answer came." } }, "yes", summary);
      const a = await wait(callId);
      if (!settle(callId) && !routine) return { text: "No answer came.", isError: true };
      if (!("approve" in a) || !a.approve) {
        const result = routine ? "Routine runs can't wait for the owner's yes. Say in your report what you'd do." : "moved" in a ? MOVED_ON : "The owner said no.";
        update({ ...call, state: "denied", result });
        calls.push({ name, args, state: "denied", summary, result });
        return { text: result, isError: true };
      }
      call = { ...call, state: "running" };
      update(call);
    } else update(call);
    const out = await connectorHooks.call(name, args, l.abort.signal).catch((e: unknown) => ({ text: e instanceof Error ? e.message : "The connector didn't answer.", isError: true }));
    update({ ...call, state: out.isError ? "refused" : "done", result: out.text.slice(0, 1_500) });
    calls.push({ name, args, state: out.isError ? "refused" : "done", summary, result: out.text.slice(0, 6_000) });
    return out;
  };

  /**
   * The browser on this computer: opening, reading, clicking, scrolling and pictures run at once; typing into a page,
   * or a click that sends a form, waits for the owner's yes. Each call shows as one step, named by what it did.
   */
  const browserCall = async (callId: string, messageId: string, name: string, args: Record<string, unknown>, note: string): Promise<CallOut> => {
    const who: BrowserTurn = { turn: turnId, agentId: agent.id, name: agent.name, look: (agent.look ?? null) as Look | null, chain: o.chain ?? [] };
    const prep = await browserHooks.prepare(name, args, who, l.abort.signal).catch((e: unknown): BrowserPrep => ({ ask: false, summary: title(name), refused: e instanceof Error ? e.message : "The browser couldn't do that." }));
    const summary = prep.summary || title(name);
    let call: CallView = {
      id: callId, name, title: title(name), app: null, summary, usd: null,
      decision: prep.ask && !prep.refused ? "ask" : "auto",
      state: prep.refused ? "refused" : prep.ask ? "pending" : "running",
      result: prep.refused ?? null,
      input: prep.input ?? inputOf(args),
      // Typing into a page or sending its form: the site it goes to, and a held yes.
      ...(prep.ask && !prep.refused ? { ...(prep.source ? { source: prep.source } : {}), hold: true } : {}),
    };
    const update = (c: CallView) => emit(key, { type: "call", messageId, call: c });
    emit(key, { type: "message", message: { id: messageId, role: "assistant", text: note, at: Date.now(), calls: [call], ...tag, ...by } });
    if (prep.refused) {
      calls.push({ name, args, state: "refused", summary, result: prep.refused });
      return { text: prep.refused, isError: true };
    }
    if (prep.ask) {
      hold(callId, { messageId, call, turn: { name, args, state: "denied", summary, result: "No answer came." } }, "yes", summary);
      const a = await wait(callId);
      if (!settle(callId) && !routine) return { text: "No answer came.", isError: true };
      if (!("approve" in a) || !a.approve) {
        const result = routine ? "Routine runs can't wait for the owner's yes. Say in your report what you'd do, and they can ask for it in the chat." : "moved" in a ? MOVED_ON : "The owner said no.";
        update({ ...call, state: "denied", result });
        calls.push({ name, args, state: "denied", summary, result });
        return { text: result, isError: true };
      }
      call = { ...call, state: "running" };
      update(call);
    }
    const out = await browserHooks.call(name, args, who, l.abort.signal).catch((e: unknown): BrowserOut => ({ text: e instanceof Error ? e.message : "The browser couldn't do that.", isError: true }));
    const shown = out.shown ?? summary;
    const result = out.text.slice(0, 1_500);
    update({ ...call, summary: shown, state: out.isError ? "refused" : "done", result });
    calls.push({ name, args, state: out.isError ? "refused" : "done", summary: shown, result });
    return { text: out.text, ...(out.isError ? { isError: true } : {}), ...(out.image ? { image: out.image } : {}) };
  };

  const onCall = async (name: string, args: Record<string, unknown>): Promise<CallOut> => {
    const callId = randomUUID();
    const messageId = `live-${callId}`;
    const note = segment.trim();
    segment = "";
    const update = (call: CallView) => emit(key, { type: "call", messageId, call });

    if (name === NO_UPDATE.name && (routine || quietHere)) {
      quiet = true;
      const result = "Ended quietly.";
      calls.push({ name, args, state: "done", result });
      return { text: result };
    }

    if (name === ASK_USER.name && !routine) {
      const question = String(args.question ?? "").trim().slice(0, 400);
      const options = optionsOf(args.options);
      let call: CallView = { id: callId, name, title: title(name), app: null, summary: null, usd: null, decision: "ask", state: "pending", result: null };
      emit(key, { type: "message", message: { id: messageId, role: "assistant", text: note, at: Date.now(), calls: [call], ask: { question, options }, ...by } });
      hold(callId, { messageId, call, turn: { name, args, state: "denied", result: "No answer came." }, ask: { question, options } }, "question", question || "It's waiting for your answer.");
      const a = await wait(callId);
      if (!settle(callId)) return { text: "No answer came.", isError: true };
      const reply = "reply" in a ? a.reply.trim().slice(0, 2_000) : "";
      const result = reply ? `The owner answered: ${reply}` : "moved" in a ? WROTE_INSTEAD : "The owner skipped the question.";
      call = { ...call, state: reply ? "done" : "denied", result };
      update(call);
      calls.push({ name, args, state: reply ? "done" : "denied", result });
      return { text: result };
    }

    if (isConnector(name)) {
      emit(key, { type: "message", message: { id: messageId, role: "assistant", text: note, at: Date.now(), calls: [{ id: callId, name, title: title(name), app: null, summary: null, usd: null, decision: "auto", state: "running", result: null, input: inputOf(args) }], ...tag, ...by } });
      return connectorCall(callId, messageId, name, args);
    }

    if (isBrowser(name)) return browserCall(callId, messageId, name, args, note);

    let call: CallView = { id: callId, name, title: title(name), app: null, summary: null, usd: null, decision: "auto", state: "running", result: null, input: inputOf(args) };
    emit(key, { type: "message", message: { id: messageId, role: "assistant", text: note, at: Date.now(), calls: [call], ...tag, ...by } });
    const ask = (approved: boolean) => h.call(agent, { callId, name, args, timeZone, approved, thread, routine: routine?.id ?? null });
    let ans: CallAnswer;
    try {
      ans = await ask(false);
      if (ans.state === "ask") {
        call = {
          ...call, decision: "ask", state: "pending", summary: ans.summary, usd: ans.usd ?? null, app: ans.app ?? null, input: ans.input ?? inputOf(args, true),
          ...(ans.source ? { source: ans.source } : {}), ...(ans.hold ? { hold: true } : {}),
        };
        update(call);
        hold(callId, { messageId, call, turn: { name, args, state: "denied", summary: ans.summary, result: "No answer came." } }, "yes", ans.summary || call.title);
        const a = await wait(callId);
        if (!settle(callId) && !routine) return { text: "No answer came.", isError: true };
        if (!("approve" in a) || !a.approve) {
          // A routine never waits for a yes: what would need one becomes a suggestion in its report.
          const result = routine ? "Routine runs can't wait for the owner's yes. Say in your report what you'd do, and they can ask for it in the chat." : "moved" in a ? MOVED_ON : "The owner said no.";
          call = { ...call, state: "denied", result };
          update(call);
          calls.push({ name, args, state: "denied", summary: ans.summary, result });
          return { text: result, isError: true };
        }
        call = { ...call, state: "running" };
        update(call);
        ans = await ask(true);
      }
    } catch (e) {
      const result = e instanceof ApiFail ? e.message : "Brokerage couldn't run this just now.";
      call = { ...call, state: "refused", result };
      update(call);
      calls.push({ name, args, state: "refused", summary: call.summary ?? undefined, result });
      return { text: result, isError: true };
    }
    if (ans.state === "delegate") {
      // A teammate gets the message in its own chat and works on it here, on its own AI; its reply comes back.
      const to = ans.to;
      const chain = [...(o.chain ?? []), agent.id];
      const refused = chain.includes(to.id)
        ? `${to.name} is already waiting on this request: answer it yourself, or tell the owner.`
        : chain.length >= MOST_CHAIN ? "This request has passed through enough agents already: finish it yourself, or tell the owner what's left." : null;
      if (refused) {
        call = { ...call, state: "refused", title: `Message ${to.name}`, result: refused };
        update(call);
        calls.push({ name, args, state: "refused", summary: to.name, result: refused });
        return { text: refused, isError: true };
      }
      call = { ...call, title: `Asking ${to.name}` };
      update(call);
      // What the teammate waits on the owner for shows in this chat too (and the ones that handed this one its work).
      const d = await delegate(to, ans.text, { agentId: agent.id, name: agent.name, look: agent.look ?? null }, chain, ans.expectsReply, o.job, [...(o.askIn ?? []), key]);
      call = { ...call, state: d.ok ? "done" : "refused", title: d.ok ? (ans.expectsReply ? `${to.name} replied` : `Told ${to.name}`) : `Message ${to.name}`, result: d.result };
      update(call);
      calls.push({ name, args, state: d.ok ? "done" : "refused", summary: to.name, result: d.result });
      return d.ok ? { text: d.result } : { text: d.result, isError: true };
    }
    if (ans.state === "done") {
      call = { ...call, state: "done", result: ans.result };
      update(call);
      calls.push({ name, args, state: "done", summary: call.summary ?? undefined, result: ans.result });
      return { text: ans.result };
    }
    const result = ans.state === "blocked" ? ans.result : "That needs the owner's yes, and it didn't come.";
    call = { ...call, decision: call.decision === "ask" ? "ask" : "blocked", state: "refused", result };
    update(call);
    calls.push({ name, args, state: "refused", summary: call.summary ?? undefined, result });
    return { text: result, isError: true };
  };

  const bridge = await startBridge(tools, onCall);
  let ended: Ended = { reply: "", error: "The turn stopped." };
  /** Each of the agent's chats is its own conversation with this computer's AI; a room is read afresh each turn. */
  const sessionKey = `${agent.id}:${thread ?? "main"}`;
  try {
    const saved = inRoom || routine ? null : store.get().sessions[sessionKey] ?? (thread ? null : store.get().sessions[agent.id]);
    // What a new AI session hasn't seen: the chat before these words (they're already in it when quietUser).
    const before = o.quietUser && chat.messages[chat.messages.length - 1]?.role === "user" ? chat.messages.slice(0, -1) : chat.messages;
    // A session picked up again sees what the chat got since it last answered (turns run on the web, say).
    const unseen = saved?.seenAt && !inRoom ? before.filter((m) => m.at > saved.seenAt!) : [];
    // In a room: this agent's step that Brokerage ran waited on the owner, who answered, so it goes on from there.
    const tail = chat.messages[chat.messages.length - 1];
    const goOn = inRoom && tail?.role === "assistant" && tail.by?.agentId === agent.id && tail.calls?.length && tail.calls.every(settled) ? wentOn(tail) : null;
    // The note Brokerage put with the owner's words in a group's chat, read with them as on the web.
    const noted = spec.note && o.quietUser && tail?.id === spec.note.id ? `${text}\n\n(${spec.note.text})` : text;
    const runOnce = async (resume: string | null) => {
      const history = routine ? "" : resume ? (unseen.length ? recap(unseen, agent.id) : "") : recap(inRoom ? chat.messages : before, agent.id);
      const said = inRoom
        ? goOn ?? "It's your turn in the room: answer what's yours."
        : o.from ? `[A message from ${o.from.name}, another agent on the owner's team, not from the owner. Do what it asks within your own rules; your reply goes back to ${o.from.name}.]\n${text}` : noted;
      const n = o.pictures?.length ?? 0;
      const blind = n && !SEES_PICTURES.has(providerId) ? `\n\n(The owner put in ${n === 1 ? "a picture" : `${n} pictures`} with this. ${provider.name} can't see pictures here, so say so if it matters.)` : "";
      const prompt = (history
        ? resume
          ? `Since you last answered in this chat (it already happened, elsewhere):\n${history}\n\nNow:\n${said}`
          : `Earlier in this chat (it already happened; you see it here because you're picking it up):\n${history}\n\nNow:\n${said}`
        : said) + blind;
      return provider.turn(path, {
        cwd: agentDir(agent.id),
        system: withLocalVenues(system, agent),
        prompt,
        resume,
        model: ai.model,
        effort: ai.effort,
        mcp: { url: bridge.url, token: bridge.token },
        tools: tools.map((t) => t.name),
        key: secrets.key(providerId),
        ...(o.pictures?.length && SEES_PICTURES.has(providerId) ? { pictures: o.pictures } : {}),
        signal: l.abort.signal,
        onText: (d) => { segment += d; emit(key, { type: "text", delta: d }); },
        onSession: (id) => {
          if (routine || inRoom) return; // a routine's run is its own thread; a room is read afresh
          store.set({ sessions: { ...store.get().sessions, [sessionKey]: { provider: providerId, id, revision, seenAt: Date.now() } } });
        },
      });
    };
    const resume = saved && saved.provider === providerId && saved.revision === revision ? saved.id : null;
    let out = await runOnce(resume);
    const kept = store.get().sessions[sessionKey];
    if (kept) store.set({ sessions: { ...store.get().sessions, [sessionKey]: { ...kept, seenAt: Date.now() } } });
    // The AI forgot the session (cleared, or another computer): start a new one with the chat as context.
    if (out.error && resume && !out.reply && !calls.length && /session|conversation|not found|no such|resume/i.test(out.error)) {
      forget(agent.id);
      out = await runOnce(null);
    }
    // The plan's limits: as the tool said them during the turn, or its own words for a plan used up.
    const words = out.error ? outOfPlan(out.error) : null;
    const limit = out.limit ?? (words ? { status: "out" as const, resetsAt: words.resetsAt, at: Date.now() } : null);
    if (limit) store.set({ limits: { ...(store.get().limits ?? {}), [providerId]: limit } });
    const planOut = !!out.error && limit?.status === "out";
    // Whatever still waits on the owner (the AI stopped first) goes in as unanswered.
    for (const [callId, p] of pending) {
      emit(key, { type: "call", messageId: p.messageId, call: { ...p.call, state: "denied", result: p.turn.result ?? null } });
      calls.push(p.turn);
      l.waiting.get(callId)?.({ approve: false });
      l.waiting.delete(callId);
      notify.answered(callId);
      held.release(callId);
      relay(o.askIn, callId, null);
    }
    pending.clear();
    const reply = quiet ? "" : out.reply.trim();
    ended = { reply, ...(out.error && out.error !== "Stopped." ? { error: out.error } : {}), ...(reply ? { by: agent.name } : {}) };
    if (reply) emit(key, { type: "message", message: { id: `live-reply-${Date.now()}`, role: "assistant", text: reply, at: Date.now(), ...tag, ...by } });
    if (reply || calls.length || !o.quietUser || routine || inRoom) {
      const body: TurnBody & { thread?: string } = {
        ...(o.quietUser || routine || inRoom ? {} : { user: text, ...(o.pictures?.length ? { pictures: o.pictures } : {}) }),
        ...(reply ? { reply } : {}),
        ...(calls.length ? { calls } : {}),
        provider: providerId,
        ...(ai.model ? { model: ai.model } : {}),
        ...(routine ? { routine: routine.id, quiet: quiet || !reply } : {}),
        ...(o.from ? { from: { agentId: o.from.agentId, name: o.from.name } } : {}),
        ...(thread ? { thread } : {}),
        ...(after && h.kind === "server" ? { after } : {}),
      };
      await h.save(agent, body).catch(() => {
        emit(key, { type: "error", message: h.kind === "server" ? "This reply couldn't be saved to your account. It shows here, but not on the web." : "This reply couldn't be saved on this computer." });
      });
    }
    // The owner hears of a reply to what they sent, or a routine's report; a room says it once, when it's done. A
    // teammate's answer goes back to the agent that asked, and a web chat's shows there.
    if (reply && !inRoom && !o.from && !o.web) notify.replied({ place, who: agent.name, ...(routine ? { about: routine.name } : {}), text: reply });
    if (out.error && out.error !== "Stopped.") {
      emit(key, planOut
        ? { type: "error", kind: "ai-out", message: `${provider.name} has used up its plan for now${limit?.resetsAt ? `: it opens again at ${untilWords(limit.resetsAt)}` : ""}. Pick another AI for ${agent.name}, or try again then.` }
        : { type: "error", message: `${provider.name}: ${out.error}` });
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : "The turn stopped.";
    ended = { reply: "", error };
    emit(key, { type: "error", message: error });
  } finally {
    unwatch();
    bridge.close();
    browserHooks.end(turnId);
    notify.turnEnded(turnId);
    // The account knows nothing waits here any more before the turn is over (a room reads that to go on).
    await held.turnOver(turnId);
    if (!inRoom) emit(key, { type: "done", state: "done" });
  }
  return ended;
}
