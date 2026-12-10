import type { AgentView, ChatView, RoomView } from "@/lib/harness";

/**
 * What the desk last showed: each chat this window opened and the team down the side. Going back to a chat shows it
 * at once, as it was, while it's read again; a chat opened for the first time shows its agent (or room) from the
 * team's list straight away, and a chat the pointer rests on is read before it's opened.
 *
 * It all belongs to one owner (an account, a computer that isn't signed in, a visitor): a different owner starts from
 * nothing, so one person's chats never show for another, not even for a moment. An account's last few chats and its
 * team stay on the device between reloads: in this tab's session on the web (gone when the tab closes), in the app's
 * own storage on the desktop. A visitor's stay nowhere.
 */
export interface ChatSeen {
  agent: AgentView | null;
  room: RoomView | null;
  chat: ChatView | null;
  /** A visitor's messages left before signing in. */
  left?: number | null;
  /** When it was read. */
  at?: number;
}

export interface TeamSeen {
  agents: AgentView[];
  rooms: RoomView[];
}

/** What a chat is with, as useChat takes it. */
type Target = { agent: string; thread?: string | null } | { room: string };

/** The most chats kept in memory: the ones opened longest ago go first. */
const MOST = 24;
/** Kept on the device: the latest few chats, each with its latest messages. */
const KEEP_CHATS = 8;
const KEEP_MESSAGES = 80;
/** A chat read this recently isn't read again before it's opened. */
const FRESH_MS = 20_000;
const SHELF = "brokerage:seen";

let owner: string | null = null;
const seen = new Map<string, ChatSeen>();
let team: TeamSeen | null = null;
const reading = new Set<string>();

/** One chat's place in the cache. */
export function chatKey(target: Target, visitor = false): string {
  return "room" in target ? `room:${target.room}` : `${visitor ? "visitor" : "agent"}:${target.agent}:${target.thread ?? ""}`;
}

/** Where an owner's last-seen chats stay between reloads (none for a visitor, or where storage is blocked). */
function shelf(): Storage | null {
  if (typeof window === "undefined" || !owner || owner === "visitor") return null;
  try {
    // The desktop app's window has its bridge to the app; a browser tab doesn't.
    const desktop = typeof (window as unknown as { brokerage?: unknown }).brokerage !== "undefined";
    return desktop ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Whose chats these are. A different owner starts from nothing, and finds only their own on the device. */
export function ownChats(who: string): void {
  if (who === owner) return;
  owner = who;
  seen.clear();
  team = null;
  reading.clear();
  if (who === "visitor") {
    // Signed out on the web: what the account left in this tab goes too.
    try { window.sessionStorage.removeItem(SHELF); } catch { /* nothing kept */ }
    return;
  }
  const s = shelf();
  if (!s) return;
  try {
    const kept = JSON.parse(s.getItem(SHELF) ?? "null") as { owner: string; team: TeamSeen | null; chats: [string, ChatSeen][] } | null;
    if (!kept || kept.owner !== who) return;
    team = kept.team;
    for (const [k, c] of kept.chats) seen.set(k, c);
  } catch { /* unreadable: start from nothing */ }
}

let saving: ReturnType<typeof setTimeout> | undefined;
/** Keep the latest on the device, a moment after it settles (a streaming reply isn't written out word by word). */
function save(): void {
  const s = shelf();
  if (!s) return;
  clearTimeout(saving);
  const who = owner;
  saving = setTimeout(() => {
    if (who !== owner) return;
    try {
      const chats = [...seen.entries()].filter(([, c]) => c.chat).slice(-KEEP_CHATS).map(([k, c]) => [k, {
        ...c,
        chat: c.chat && {
          ...c.chat,
          // Pictures on their way are kept as they are on the server, never as the picture itself.
          messages: c.chat.messages.slice(-KEEP_MESSAGES).map((m) => (m.pictures ? { ...m, pictures: m.pictures.filter((p) => !p.startsWith("data:")) } : m)),
        },
      }]);
      s.setItem(SHELF, JSON.stringify({ owner: who, team, chats }));
    } catch { /* full or blocked: it's a convenience */ }
  }, 1_000);
}

export function seenChat(key: string): ChatSeen | null {
  return seen.get(key) ?? null;
}

export function keepChat(key: string, v: ChatSeen): void {
  seen.delete(key);
  seen.set(key, { ...v, at: v.at ?? Date.now() });
  if (seen.size > MOST) seen.delete(seen.keys().next().value as string);
  save();
}

/** A chat about to open for the first time: its agent or room from the list beside it, so its head shows at once. */
export function seedChat(key: string, v: { agent?: AgentView | null; room?: RoomView | null }): void {
  if (seen.has(key)) return;
  seen.set(key, { agent: v.agent ?? null, room: v.room ?? null, chat: null, at: 0 });
}

/**
 * A chat about to be opened (the pointer rests on it, or it's one of the latest): read it now, so it opens at once.
 * One read at a time per chat, none for a chat read moments ago.
 */
export function prefetchChat(key: string, read: () => Promise<ChatSeen>): void {
  const was = seen.get(key);
  if (reading.has(key) || (was?.chat && Date.now() - (was.at ?? 0) < FRESH_MS)) return;
  const who = owner;
  reading.add(key);
  void read().then(
    (v) => { if (who === owner) keepChat(key, { ...v, at: Date.now() }); },
    () => { /* it's read again when it opens */ },
  ).finally(() => reading.delete(key));
}

export function seenTeam(): TeamSeen | null {
  return team;
}

export function keepTeam(v: TeamSeen): void {
  team = v;
  save();
}

/** Where the chat open last on this device is kept. */
const LAST = "brokerage:last-chat";

/** The chat open last on this device (Agents opens there), else Chief's. */
export function lastChat(): string {
  try {
    const v = localStorage.getItem(LAST);
    if (v && /^\/agents\/[\w-]+(\/[\w-]+)?$/.test(v)) return v;
  } catch { /* no storage here: Chief's */ }
  return "/agents/chief";
}
export function rememberChat(href: string): void {
  try { localStorage.setItem(LAST, href); } catch { /* a convenience only */ }
}
