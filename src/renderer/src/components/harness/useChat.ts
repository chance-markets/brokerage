/**
 * A chat, with its turns run on this computer: the owner's words go to the app's main process, which runs the agents
 * on the person's own AI and streams each step back in the web chat's own shapes. A chat is with one agent (its main
 * chat or another of its chats) or a room of several, kept on the account once the computer is signed in, or here
 * until then. When a turn ends the chat is read again from where it's kept, so every screen shows one conversation;
 * a chat opened while a turn runs in it shows that turn as it stands (a yes it waits on included).
 *
 * The desktop's own copy of Brokerage's useChat (the sync never overwrites it): same state, same calls.
 */
import { track } from "@/lib/analytics";
import { useCallback, useEffect, useRef, useState } from "react";
import { chatKey, type ChatTarget } from "@shared/ipc";
import { ApiError, desktopApi, useBunker } from "@/components/providers/BunkerProvider";
import { zone, type AgentView, type CallView, type ChatView, type MessageView, type RoomView, type TeammateAsk } from "@/lib/harness";
import { chatKey as seenKey, keepChat, seenChat } from "./chatCache";

export type { ChatTarget };

/** A message the owner wrote while the agents were working: it goes once they're done. */
export interface Queued { id: string; text: string; pictures: string[] }

/** Something in the chat waits for the owner's yes or answer: what they queued waits for it too. */
const asking = (chat: ChatView | null) => !!chat?.messages.some((m) => m.calls?.some((k) => k.state === "pending" && k.decision === "ask"));

export interface ChatState {
  agent: AgentView | null;
  room: RoomView | null;
  chat: ChatView | null;
  /** The agent's words as they arrive, before its message is saved. */
  draft: string;
  /** A turn is running. */
  working: boolean;
  /** In a room: whose turn it is while the room works. */
  speaker: string | null;
  error: string | null;
  /** What kind of trouble, when the screen answers it with something of its own. */
  errorKind: string | null;
  notFound: boolean;
  /** A visitor's messages left (never on the desktop). */
  left: number | null;
  /** What the owner wrote while the agents were working, in order: sent one at a time once they're done. */
  queued: Queued[];
}

/** The web's visitor calls; the desktop answers them itself, signed in or not. */
export const visitorApi = <T,>(path: string, init?: { method?: string; body?: unknown }) => desktopApi<T>(path, init);

/**
 * What teammates wait on the owner for in this chat: the ones turns here relay (newest list), then the ones the
 * account says its own runs wait on.
 */
const teammatesOf = (here: TeammateAsk[], account: TeammateAsk[]) => [...here, ...account.filter((t) => !here.some((x) => x.call.id === t.call.id))];

/** A call answered: the chat with that call as it now stands. */
const withCall = (chat: ChatView | null, call: CallView): ChatView | null =>
  chat ? { ...chat, messages: chat.messages.map((m) => (m.calls?.some((c) => c.id === call.id) ? { ...m, calls: m.calls.map((c) => (c.id === call.id ? call : c)) } : m)) } : chat;

export function useChat(target: ChatTarget, _visitor = false, onSettled?: () => void) {
  const { api, status, session } = useBunker();
  const signedIn = session?.phase === "signed-in";
  const room = "room" in target ? target.room : null;
  const thread = "agent" in target ? target.thread ?? null : null;
  const ref = "agent" in target ? target.agent : "";
  const base = room ? `/api/harness/rooms/${room}` : `/api/harness/agents/${ref}`;
  const key = chatKey(room ? { room } : { agent: ref, ...(thread ? { thread } : {}) });
  /** The same chat by the agent's id (the window may have named it by a starter's role). */
  const keyById = useRef<string | null>(null);
  // A chat opened before shows at once as it was last seen, while it's read again (the web's cache, shared).
  const cacheKey = seenKey(target, _visitor);
  const [s, setS] = useState<ChatState>(() => {
    const was = seenChat(cacheKey);
    return { agent: was?.agent ?? null, room: was?.room ?? null, chat: was?.chat ?? null, draft: "", working: false, speaker: null, error: null, errorKind: null, notFound: false, left: null, queued: [] };
  });
  useEffect(() => {
    if (s.chat || s.agent || s.room) keepChat(cacheKey, { agent: s.agent, room: s.room, chat: s.chat });
  }, [cacheKey, s.agent, s.room, s.chat]);
  /** The queue as it is now (the state lags a render behind), and whether one of it is on its way. */
  const queue = useRef<Queued[]>([]);
  const flushing = useRef(false);
  /** A queued message didn't go: the rest wait until the owner sends or takes one out. */
  const stuck = useRef(false);
  /** The chat is read again after a turn: what's queued waits for it, so that reading never drops its message. */
  const [reading, setReading] = useState(false);
  /** A turn runs in this chat on this computer now. */
  const running = useRef(false);
  /** The teammates' waits the account told of when the chat was last read, and the ones turns here relay. */
  const accountAsks = useRef<TeammateAsk[]>([]);
  const hereAsks = useRef<TeammateAsk[]>([]);
  const alive = useRef(true);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const set = useCallback((patch: Partial<ChatState> | ((cur: ChatState) => Partial<ChatState>)) => {
    if (!alive.current) return;
    setS((cur) => ({ ...cur, ...(typeof patch === "function" ? patch(cur) : patch) }));
  }, []);

  const target2 = useCallback((): ChatTarget => (room ? { room } : { agent: ref, ...(thread ? { thread } : {}) }), [room, ref, thread]);

  /**
   * The chat from where it's kept, with any turn running in it here as it stands so far: its steps, its words, a yes
   * it waits on. What this computer holds for the web shows as those cards here, so the web's line about them isn't.
   */
  const load = useCallback(async () => {
    try {
      const r = await api<{ agent?: AgentView; room?: RoomView; chat: ChatView }>(thread ? `${base}?thread=${encodeURIComponent(thread)}` : base);
      if (r.agent) keyById.current = chatKey({ agent: r.agent.id, ...(thread ? { thread } : {}) });
      const turn = await window.brokerage.chat.live(target2(), r.agent?.id).catch(() => null);
      running.current = !!turn;
      const { computer: _held, ...kept } = r.chat;
      const messages = turn ? [...kept.messages, ...turn.messages.filter((m) => !kept.messages.some((k) => k.id === m.id))] : kept.messages;
      accountAsks.current = kept.teammates ?? [];
      hereAsks.current = turn?.asks ?? [];
      const teammates = teammatesOf(hereAsks.current, accountAsks.current);
      set({
        agent: r.agent ?? null, room: r.room ?? null, chat: { ...kept, messages, ...(teammates.length ? { teammates } : { teammates: undefined }) }, notFound: false,
        ...(turn ? { working: true, draft: turn.draft, speaker: turn.speaker } : {}),
      });
      return r;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) set({ notFound: true });
      else set({ error: e instanceof Error ? e.message : "The chat can't be read right now." });
      return null;
    }
  }, [api, base, thread, set, target2]);

  // Each step of a turn on this computer (one the owner started here, a routine that came due, a teammate's message).
  useEffect(() => window.brokerage.chat.onEvent((k, e) => {
    if (k !== key && k !== keyById.current) return;
    if (e.type === "text" || e.type === "speaker" || e.type === "message") running.current = true;
    if (e.type === "text") set((cur) => ({ working: true, draft: cur.draft + e.delta }));
    else if (e.type === "speaker") set({ working: true, speaker: e.agentId, draft: "" });
    else if (e.type === "message") {
      set((cur) => ({
        working: true,
        draft: "",
        chat: cur.chat ? { ...cur.chat, messages: [...cur.chat.messages.filter((m) => m.id !== e.message.id), e.message] } : cur.chat,
      }));
    } else if (e.type === "call") {
      set((cur) => ({
        chat: cur.chat ? {
          ...cur.chat,
          messages: cur.chat.messages.map((m) => (m.id === e.messageId && m.calls ? { ...m, calls: m.calls.map((c: CallView) => (c.id === e.call.id ? e.call : c)) } : m)),
        } : cur.chat,
      }));
    } else if (e.type === "asks") {
      // A teammate this chat handed work to waits on the owner now, or no longer.
      hereAsks.current = e.asks;
      const teammates = teammatesOf(e.asks, accountAsks.current);
      set((cur) => ({ chat: cur.chat ? { ...cur.chat, teammates: teammates.length ? teammates : undefined } : cur.chat }));
    } else if (e.type === "error") set({ error: e.message, errorKind: e.kind ?? null });
    else if (e.type === "done") {
      running.current = false;
      setReading(true);
      set({ working: false, draft: "", speaker: null });
      void load().then(() => {
        setReading(false);
        void api(`${base}/chat`, { body: { action: "read", ...(thread ? { thread } : {}) } }).catch(() => {});
        settled.current?.();
      });
    }
  }), [key, base, thread, api, load, set]);

  /** Let the chat go on: a reply owed (the owner's last words, a new agent's hello, someone due in a room). */
  // The web's chat can hand a turn to the owner's computer, or answer with AI credits when it's off; here, this
  // computer is the one, so the options are accepted and change nothing.
  const drive = useCallback(async (_o: { credits?: boolean } = {}) => {
    set({ error: null });
    const r = await window.brokerage.chat.resume(target2());
    if (!r.ok) set({ error: r.error ?? "Your agent couldn't start." });
  }, [target2, set]);

  const setQueue = useCallback((q: Queued[]) => { queue.current = q; set({ queued: q }); }, [set]);

  /** The owner's message goes to this computer's turn now. */
  const post = useCallback(async (words: string, pictures: string[]) => {
    const mine: MessageView = { id: `local-${Date.now()}`, role: "user", text: words, at: Date.now(), ...(pictures.length ? { pictures } : {}) };
    set((cur) => ({ error: null, working: true, chat: cur.chat ? { ...cur.chat, messages: [...cur.chat.messages, mine] } : cur.chat }));
    const r = await window.brokerage.chat.send(target2(), words, pictures);
    if (r.ok) track("agent message sent", { room: "room" in target2(), pictures: pictures.length, visitor: false });
    if (!r.ok) {
      set((cur) => ({ working: false, error: r.error ?? "That didn't send.", chat: cur.chat ? { ...cur.chat, messages: cur.chat.messages.filter((m) => m.id !== mine.id) } : cur.chat }));
      return false;
    }
    return true;
  }, [set, target2]);

  /** The owner's message, with any pictures: now, or (the agents are working) once they're done. */
  const send = useCallback(async (text: string, pictures: string[] = []) => {
    const words = text.trim();
    if (!words && !pictures.length) return false;
    if (s.working || running.current || flushing.current) {
      setQueue([...queue.current, { id: `queued-${Date.now()}-${queue.current.length}`, text: words, pictures }]);
      return true;
    }
    stuck.current = false;
    return post(words, pictures);
  }, [post, s.working, setQueue]);

  /** Take a queued message out before it goes. */
  const unqueue = useCallback((id: string) => {
    stuck.current = false;
    setQueue(queue.current.filter((q) => q.id !== id));
  }, [setQueue]);

  // Once the agents are done, and nothing waits for the owner's yes or answer, the next queued message goes.
  useEffect(() => {
    if (s.working || reading || !s.queued.length || flushing.current || running.current || stuck.current || asking(s.chat)) return;
    const [first, ...rest] = queue.current;
    if (!first) return;
    flushing.current = true;
    setQueue(rest);
    void post(first.text, first.pictures).then((ok) => {
      flushing.current = false;
      if (!ok) { stuck.current = true; setQueue([first, ...queue.current]); }
    });
  }, [s.working, reading, s.queued, s.chat, post, setQueue]);

  /**
   * The owner's answer: a yes or no, or a reply to an agent's question. A turn running here takes it and goes on by
   * itself. Otherwise, signed in, it was a step Brokerage ran (a web chat on AI credits) that waits in the chat on
   * the account: it's answered there, as the web answers it, and the agent goes on here.
   */
  const answer = useCallback(async (callId: string, a: { approve: boolean } | { reply: string }) => {
    const here = await window.brokerage.chat.answer(target2(), callId, a);
    if (here.ok) return;
    if (!signedIn) { set({ error: "That question isn't waiting any more." }); return; }
    try {
      const r = await api<{ call: CallView; next: boolean }>(`${base}/calls/${encodeURIComponent(callId)}`, { body: { ...a, timeZone: zone(), ...(thread ? { thread } : {}) } });
      set((cur) => ({ error: null, chat: withCall(cur.chat, r.call) }));
      if (r.next && !running.current) void drive();
    } catch (e) {
      set({ error: e instanceof Error ? e.message : "That didn't go through." });
    }
  }, [api, base, drive, set, signedIn, target2, thread]);

  /**
   * The owner's answer to a teammate's yes or question from work this chat handed it. A teammate's turn running here
   * takes it and goes on (its reply comes back to this chat's agent, which waits for it); signed in, one Brokerage
   * runs is answered on the account, as the web answers it.
   */
  const answerTeammate = useCallback(async (t: TeammateAsk, a: { approve: boolean } | { reply: string }) => {
    const at: ChatTarget = { agent: t.agentId, ...(t.thread ? { thread: t.thread } : {}) };
    const here = await window.brokerage.chat.answer(at, t.call.id, a);
    if (here.ok) return;
    if (!signedIn) { set({ error: "That isn't waiting any more." }); return; }
    try {
      await api(`/api/harness/agents/${encodeURIComponent(t.agentId)}/calls/${encodeURIComponent(t.call.id)}`, { body: { ...a, timeZone: zone(), ...(t.thread ? { thread: t.thread } : {}) } });
      accountAsks.current = accountAsks.current.filter((x) => x.call.id !== t.call.id);
      const teammates = teammatesOf(hereAsks.current, accountAsks.current);
      set((cur) => ({ error: null, chat: cur.chat ? { ...cur.chat, teammates: teammates.length ? teammates : undefined } : cur.chat }));
    } catch (e) {
      set({ error: e instanceof Error ? e.message : "That didn't go through." });
    }
  }, [api, set, signedIn]);

  /** A new chat with the agent, beside its main one: its id, for the page to open. */
  const fresh = useCallback(async (): Promise<string | null> => {
    if (room) return null;
    const r = await api<{ agent: AgentView; chat: ChatView }>(`${base}/chat`, { body: { action: "fresh" } });
    set({ agent: r.agent });
    return r.chat.id;
  }, [api, base, room, set]);

  // First look: the chat, then any reply still owed, unless a turn here is on it already. The account's screens wait
  // for it; the computer's are always here.
  const ready = status === "ready" || status === "signed-out";
  useEffect(() => {
    if (!ready) return;
    let dead = false;
    void load().then((r) => { if (!dead && r?.chat.needsStep && !running.current) void drive(); });
    return () => { dead = true; };
  }, [ready, load, drive]);

  return { ...s, away: null as "answering" | "waiting" | null, waitForComputer: () => {}, load, send, unqueue, answer, answerTeammate, drive, fresh, setAgent: (agent: AgentView) => set({ agent }), setRoom: (room: RoomView) => set({ room }) };
}
