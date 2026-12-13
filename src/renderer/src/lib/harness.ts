/**
 * The agent harness as the browser sees it: the shapes the /api/harness routes answer with, and the small helpers the
 * screens share (an agent's picture, the apps' names, money in words).
 */
import type { Access, Ask, Limits, Look, Routine, Schedule } from "@/harness/types";

export type { Access, Ask, Limits, Look, Routine, Schedule };

export interface AgentView {
  id: string;
  name: string;
  title: string;
  look: Look;
  instructions: string;
  model: string;
  access: Record<string, Access>;
  limits: Limits;
  /** The owner's own skills it carries (ids in their library). */
  skills: string[];
  /** The owner's connectors it may use. */
  connectors?: string[];
  /** The research sources it reads (none named: all of them). */
  research?: string[];
  /** Where it trades each kind of market, in order. */
  venues?: Partial<Record<"perps" | "spot" | "stocks" | "predictions", string[]>>;
  routines: Routine[];
  /** Its practice week: until when, and whether it said how it went. */
  practice?: { until: number; doneAt?: number };
  starter?: "chief" | "scout" | "trader" | "strategist";
  from?: { listingId: string; version: number };
  threadId: string;
  pinned?: boolean;
  timeZone?: string;
  createdAt: number;
  updatedAt: number;
  last: { text: string; at: number; mine: boolean } | null;
  unread: boolean;
  waiting: number;
  /** Its chats: the main one first, then side chats and routines (a visitor's agents have none). */
  chats?: ChatRef[];
}

/** One of an agent's chats, as the sidebar lists it. */
export interface ChatRef {
  id: string;
  title: string;
  main: boolean;
  routine?: string;
  at: number;
  last: { text: string; at: number; mine: boolean } | null;
  unread: boolean;
  waiting: number;
}

/** A room: one chat with several agents. */
export interface RoomView {
  id: string;
  name: string;
  members: { id: string; name: string; look: Look; title: string }[];
  at: number;
  last: { text: string; at: number; mine: boolean; name?: string } | null;
  unread: boolean;
  waiting: number;
  /** Who answers next, while the room is working. */
  next: string | null;
}

export interface CallView {
  id: string;
  name: string;
  title: string;
  app: string | null;
  summary: string | null;
  usd: number | null;
  decision: "auto" | "ask" | "blocked";
  state: "pending" | "running" | "done" | "refused" | "denied";
  result: string | null;
  /** What went in: each field's name and value (all of it while it waits on the owner's yes). */
  input?: [string, string][];
  /** The money moves it started. */
  moves?: string[];
  /** Where it happens when that's outside Brokerage: a connector's service, its server's host, or a page's site. */
  source?: string;
  /** Its yes is a press and hold. */
  hold?: boolean;
}

export interface MessageView {
  id: string;
  role: "user" | "assistant" | "tool";
  /** Pictures the owner put in: ids of sent ones, or data: addresses while they're on their way. */
  pictures?: string[];
  text: string;
  at: number;
  calls?: CallView[];
  ask?: Ask;
  routine?: string;
  /** Sent by a teammate (another agent), not the owner. */
  from?: { agentId: string; name: string; look: Look | null };
  /** In a room: the agent that said it. */
  by?: { agentId: string; name: string; look: Look | null };
  /** A routine's report: the trades it would have made in its practice week, for the owner to rate. */
  ideas?: IdeaView[];
  /** Chief's note that the AI credits run low, or ran out, with a top-up under it. */
  credits?: "low" | "out";
}

/** A trade an agent's routine would have made in its practice week, as its report shows it. */
export interface IdeaView {
  id: string;
  /** The trade in a sentence ("Long BTC with $25 at 3x"). */
  label: string;
  app: string;
  /** The price when it had the idea. */
  px: number | null;
  at: number;
  rating: "good" | "bad" | null;
}

/** An agent's practice week as its settings show it: days left, and how its ideas would have done by now. */
export interface PracticeView {
  practicing: boolean;
  started: boolean;
  daysLeft: number;
  until: number | null;
  ideas: { id: string; label: string; at: number; rating: "good" | "bad" | null; pnl: number | null }[];
  told: number;
  up: number;
  total: number;
}

export interface ChatView {
  id: string;
  /** A side chat's name, when the owner gave it one. */
  title?: string;
  messages: MessageView[];
  readAt: number | null;
  needsStep: boolean;
  /** The yeses and questions the owner's computer holds in this chat's turn: answered there, where the turn runs. */
  computer?: HeldView[];
  /** What teammates this chat handed work to wait on the owner for, in their own chats: answered here too. */
  teammates?: TeammateAsk[];
}

/**
 * A teammate's yes or question, from work this chat handed it (message_agent): it waits in the teammate's own chat,
 * and shows in the chat that asked for the work too, where the owner answers it the same.
 */
export interface TeammateAsk {
  agentId: string;
  name: string;
  look: Look | null;
  /** The teammate's chat it waits in: its main one when null. */
  thread: string | null;
  /** The call waiting there: one needing a yes, or its question (with the answers it offers in `ask`). */
  call: CallView;
  ask?: Ask;
}

/** A yes or a question waiting in a turn on the owner's computer: who asks, and what for. */
export interface HeldView {
  id: string;
  kind: "yes" | "question";
  agentId: string;
  name: string;
  look: Look | null;
  line: string;
}

export interface HostingView {
  /** Whether Hosted can be bought yet (it's coming soon until then). */
  open?: boolean;
  active: boolean;
  periodEnd: number | null;
  renew: boolean;
  paying: string | null;
  price: number;
}

/**
 * The account's Stars, what its agents think on with Brokerage's AI: a cent of it each. Free ones (500 after signing
 * in, spent only by GLM 5.3) and bought ones (any model); a purchase on its way, and the packs one offers.
 */
export interface CreditsView {
  stars: number;
  freeLeft: number;
  freeGiven: number;
  bought: number;
  payingStars: number | null;
  firstTopUpBonusPct?: number;
  packs: { stars: number; usd: number; bonusStars?: number }[];
  /** Running low, or out: under what a few days of routines and alerts take. */
  low?: boolean;
  /** As before Stars had a name: dollars left, free messages (none now), a purchase's dollars, the packs' dollars. */
  usd: number;
  free: number;
  paying: number | null;
  amounts: number[];
  min: number;
}

/** What the Stars paid for over a span: the sum, each agent's share (most first) and each day's (oldest first). */
export interface UsageView {
  days: number;
  total: number;
  items: { on: string; usd: number; name: string; look: Look | null }[];
  perDay?: { day: string; usd: number }[];
}

/** Stars in dollars of AI: a Star is a cent. */
export const starsOf = (usdValue: number) => Math.round(usdValue * 100);
/** A count of Stars as people read it: 1,000. */
export const starCount = (n: number) => n.toLocaleString("en-US");

export interface TeamView {
  agents: AgentView[];
  rooms?: RoomView[];
  credits?: CreditsView;
  hosting: HostingView;
  /** Self Improvement: lessons waiting for the owner, and the ones the agents know. */
  improve?: { waiting: number; learned: number };
}

/** A lesson in Self Improvement, as /api/improve answers. */
export interface LessonView {
  id: string;
  agentId: string | null;
  agent: { name: string; look: Look } | null;
  kind: "correction" | "workflow" | "fix" | "preference";
  text: string;
  why: string;
  evidence: { label: string; at: number }[];
  status: "candidate" | "approved" | "rejected" | "retired";
  source: "web" | "hosted" | "desktop";
  createdAt: number;
  reviewedAt: number | null;
}

export interface ImproveView {
  candidates: LessonView[];
  lessons: LessonView[];
  looksLeft: number;
  found?: number;
  /** How many chats the last "Look at recent chats" looked at. */
  looked?: number;
  /** Turned down and retired lessons, latest first. */
  past?: LessonView[];
  settings?: ImproveSettings;
  looks?: LookView[];
}

/** Self Improvement's options: looking at quiet chats on its own, and how picky the evaluator is. */
export interface ImproveSettings {
  auto: boolean;
  bar: "open" | "balanced" | "strict";
}

/** One look at a chat, and what came of it (fixed words, never the chat). */
export interface LookView {
  at: number;
  agentId: string;
  agent: { name: string; look: Look } | null;
  routine: boolean;
  asked: boolean;
  outcome: "proposed" | "too-short" | "no-success" | "below-bar" | "no-lesson" | "no-evidence" | "known" | "full" | "failed";
  lessonId?: string;
}

/** One lesson, opened: the chat moments it rests on, who it reaches, and how it reads in an agent's prompt. */
export interface LessonDetailView {
  lesson: LessonView;
  scores: { success: number; reusable: number; supported: number } | null;
  moments: {
    label: string;
    at: number;
    agent: { name: string; look: Look } | null;
    messages: { id: string; role: "owner" | "agent"; text: string; at: number; calls: string[]; key: boolean }[];
  }[];
  reaches: { id: string; name: string; look: Look }[];
  preview: { agentId: string; name: string; head: string; lines: { text: string; mine: boolean }[]; fits: boolean; limit: number } | null;
}

export interface Draft {
  name: string;
  title: string;
  look: Look;
  instructions: string;
  access?: Partial<Record<AppId, Access>>;
  limits?: Limits;
  skills?: string[];
}

export interface ListingView {
  id: string;
  by: string;
  name: string;
  title: string;
  look: Look;
  instructions: string;
  category: string;
  skills: string[];
  routines: Pick<Routine, "name" | "instruction" | "schedule" | "quiet">[];
  installs: number;
  featured: boolean;
  version: number;
  updatedAt: number;
  status?: "pending" | "approved" | "rejected" | "hidden";
  note?: string | null;
  pending?: boolean;
  /** Your own listing: the agent it was published from. */
  agentId?: string | null;
  /** Your own listing (and a reviewer's view): the skills that travel with it. */
  skillDocs?: { name: string; description: string; body: string }[];
}

/** A skill in the owner's library. */
export interface SkillView { id: string; name: string; description: string; source: string | null; size: number; updatedAt: number }

/** A connector the owner added (an MCP server): never its key, only whether it has one. */
export interface ConnectorView {
  id: string;
  name: string;
  host: string;
  keyed: boolean;
  trust: "ask" | "auto";
  tools: { name: string; description: string; readOnly: boolean }[];
  checkedAt: number | null;
  error: string | null;
  /** The catalog service it is (its mark), when it was added as one. */
  from?: string | null;
  /** Ready, waiting on the owner's sign-in to its service, or failing (error says why). */
  status?: "ready" | "sign-in" | "checking" | "error";
  /** Kept on the account (every client of it uses it) or on one computer (the desktop app's own). */
  where?: "account" | "computer";
}

/** A service an account can connect with one press, through its own sign-in. */
export interface ConnectorCatalogEntry { id: string; name: string; line: string }

/** The connectors route's answer: the owner's connectors, the services to add, and the page where they're added. */
export interface ConnectorsAnswer { connectors: ConnectorView[]; catalog?: ConnectorCatalogEntry[]; more?: string }

/** The apps an agent has rules for, in the order the settings list them. */
export const APPS = [
  { id: "perps", name: "Perps", line: "Hyperliquid" },
  { id: "predictions", name: "Prediction markets", line: "Polymarket" },
  { id: "options", name: "Options", line: "Derive" },
  { id: "spot", name: "Spot", line: "Tokens on Solana, Base and more" },
  { id: "wallet", name: "Sending money", line: "Out of your account: always asks you" },
] as const;
export type AppId = (typeof APPS)[number]["id"];
export const appName = (id: string | null) => APPS.find((a) => a.id === id)?.name ?? "Chance";

/** Where an agent's chat opens: its main chat, or another of its chats by id. */
export const agentHref = (a: Pick<AgentView, "id" | "starter">, chatId?: string | null) => `/agents/${a.starter ?? a.id}${chatId ? `/${chatId}` : ""}`;
/** Where a room opens. */
export const roomHref = (id: string) => `/agents/rooms/${id}`;

/** A time as a chat list shows it: the hour today, the day before that. */
export function whenShort(t: number): string {
  const d = new Date(t), now = new Date();
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** Names in a sentence: "Chief", "Chief and Scout", "Chief, Scout and Trader". */
export function namesLine(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** An agent's picture: the cast keep their own faces, every other look is one of the picks. */
export function lookSrc(look: Look): string {
  if (look === "chief" || look === "scout" || look === "trader") return `/puffs/avatar-${look}.webp`;
  if (look === "blank") return "/puffs/avatar-blank.webp";
  return `/puffs/avatar-pick-${look}.webp`;
}
/** The standing figure, for bigger places. */
export function lookFigure(look: Look): string {
  if (look === "chief" || look === "scout" || look === "trader") return `/puffs/${look}-idle.webp`;
  if (look === "blank") return "/puffs/blank-tada.webp";
  return `/puffs/pick-${look}-idle.webp`;
}

export const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** The owner's time zone, as the routes take it. */
export const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

/** An agent's text as separate bubbles: every blank line starts a new one, the way they text. */
export const bubbles = (text: string) => text.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);

/** An agent's rules in a few words, for its header and settings: "Asks before it trades · up to $100 a trade". */
export function rulesWords(a: AgentView): string {
  const acting = APPS.filter((x) => x.id !== "wallet" && (a.access[x.id] ?? "ask") !== "none");
  if (!acting.length) return "Research only";
  const own = acting.every((x) => a.access[x.id] === "full");
  const limit = a.limits.perTrade != null ? ` · up to ${usd(a.limits.perTrade)} a trade` : "";
  return `${own ? "Trades on its own" : "Asks before it trades"}${limit}`;
}
