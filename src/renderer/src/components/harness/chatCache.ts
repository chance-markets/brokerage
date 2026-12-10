import type { AgentView, ChatView, RoomView } from "@/lib/harness";

/**
 * The last read of each chat this window opened, so going back to one shows it at once, as it was, while it's read
 * again; a chat opened for the first time shows its agent (or room) from the team's list straight away, and its words
 * once they're read.
 */
export interface ChatSeen {
  agent: AgentView | null;
  room: RoomView | null;
  chat: ChatView | null;
  /** A visitor's messages left before signing in. */
  left?: number | null;
}

/** What a chat is with, as useChat takes it. */
type Target = { agent: string; thread?: string | null } | { room: string };

/** The most chats kept: the ones opened longest ago go first. */
const MOST = 24;
const seen = new Map<string, ChatSeen>();

/** One chat's place in the cache. */
export function chatKey(target: Target, visitor = false): string {
  return "room" in target ? `room:${target.room}` : `${visitor ? "visitor" : "agent"}:${target.agent}:${target.thread ?? ""}`;
}

export function seenChat(key: string): ChatSeen | null {
  return seen.get(key) ?? null;
}

export function keepChat(key: string, v: ChatSeen): void {
  seen.delete(key);
  seen.set(key, v);
  if (seen.size > MOST) seen.delete(seen.keys().next().value as string);
}

/** A chat about to open for the first time: its agent or room from the list beside it, so its head shows at once. */
export function seedChat(key: string, v: { agent?: AgentView | null; room?: RoomView | null }): void {
  if (seen.has(key)) return;
  keepChat(key, { agent: v.agent ?? null, room: v.room ?? null, chat: null });
}
