/**
 * The agent harness: a team of agents that talk with their owner and act through the host app's tools. This folder is
 * the harness itself and knows nothing of Brokerage: the host supplies its tools, its guide and a model, and keeps the
 * records. Everything here is plain data, the same in the browser and on the server.
 */

/** What an agent may do in one of the host's apps: nothing, ask its owner first each time, or act on its own. */
export type Access = "none" | "ask" | "full";
export const ACCESS: readonly Access[] = ["none", "ask", "full"];
export const ACCESS_LABEL: Record<Access, string> = { none: "No access", ask: "Ask first", full: "Full access" };

/**
 * Access as it was set before EVM Spot and Solana Spot became one Spot, carried over: Spot gets the stricter of the two
 * (an agent that asked first in either asks first in Spot), and the old two go. Anything else is kept as it is.
 */
export function withSpot<T extends Record<string, Access>>(access: T): T {
  const { evm, solana, ...rest } = access as Record<string, Access>;
  if (evm === undefined && solana === undefined) return access;
  const order = (x: Access | undefined) => (x === undefined ? 3 : ACCESS.indexOf(x));
  const spot = rest.spot ?? ACCESS[Math.min(order(evm), order(solana))];
  return { ...rest, spot } as unknown as T;
}

/** The faces an agent can wear: the cast, then the eight looks anyone can pick. */
export const LOOKS = ["chief", "scout", "trader", "tangerine", "lime", "jade", "cyan", "bubblegum", "peach", "sky", "lilac", "blank"] as const;
export type Look = (typeof LOOKS)[number];
export const isLook = (v: unknown): v is Look => typeof v === "string" && (LOOKS as readonly string[]).includes(v);

/** Spending limits in dollars: the most one call may put in, and the most in a day (null: no limit). */
export interface Limits { perTrade: number | null; perDay: number | null }

/** When a routine runs. Times are the owner's local time ("HH:MM"); days are 0 (Sunday) to 6. */
export type Schedule =
  | { kind: "every"; minutes: number }
  | { kind: "daily"; time: string }
  | { kind: "weekdays"; time: string }
  | { kind: "weekly"; day: number; time: string }
  | { kind: "once"; at: number }
  /**
   * An alert: when a market's price goes above or below a level (once it was on the other side). `coin` is the market
   * as the host names it. `once`: it turns itself off after it goes off the first time.
   */
  | { kind: "price"; coin: string; when: "above" | "below"; level: number; once?: boolean }
  /** An alert: when a market moves `pct` percent or more, up or down, within `minutes`. */
  | { kind: "move"; coin: string; pct: number; minutes: number };

/** A standing job: an instruction the agent runs on a schedule, or when a market moves (an alert). */
export interface Routine {
  id: string;
  name: string;
  instruction: string;
  schedule: Schedule;
  /** Quiet: a run with nothing new says nothing (the agent ends it with no_update). */
  quiet: boolean;
  active: boolean;
  nextAt: number | null;
  lastAt: number | null;
  /** The latest runs, newest first. */
  runs: { at: number; result: "posted" | "quiet" | "waiting" | "failed"; note?: string }[];
  /** The thread its runs work in, apart from the agent's chat. */
  threadId?: string;
  /** An alert's latest going off: when, and what happened, in words its run starts from. */
  hit?: { at: number; text: string };
  /** A price alert is ready to go off: the price was on the other side of its level when last looked at. */
  armed?: boolean;
  /** One the host gave the agent (the check-in), rather than one the owner or the agent wrote. */
  builtIn?: "check-in";
}

export interface Agent {
  id: string;
  userId: string;
  name: string;
  /** One line under the name: what it does. */
  title: string;
  look: Look;
  /** Its standing instructions, in the owner's words. */
  instructions: string;
  model: string;
  /** Per app of the host: what the agent may do there. Apps it isn't listed for are "ask". */
  access: Record<string, Access>;
  limits: Limits;
  /** The owner's own skills it carries (ids in their library). The host's built-in playbooks come with every agent. */
  skills: string[];
  /** The owner's connectors (MCP servers) whose tools it may use. */
  connectors?: string[];
  /** Where it trades each kind of market, in order (`brokerage` or a connector's id); unset means Brokerage's own app. */
  venues?: Venues;
  /** The research sources it reads (ids in ./research); none named: all of them. */
  research?: string[];
  routines: Routine[];
  /** One of the team every account starts with, by its role. */
  starter?: "chief" | "scout" | "trader" | "strategist";
  /** Installed from the marketplace: which listing and version. */
  from?: { listingId: string; version: number };
  /** The chat it's in now; older ones are kept. */
  threadId: string;
  pinned?: boolean;
  /** The owner's time zone, for its routines' times. */
  timeZone?: string;
  /** Dollars its calls put in today, against its daily limit. */
  spent?: { day: string; usd: number };
  /** Trades its routines made on their own today, against the most a day. */
  ownTrades?: { day: string; n: number };
  /**
   * Its practice week: from its first routine run, its routines' trades aren't placed but kept as ideas the owner rates,
   * until `until`. `doneAt`: when it said how the week went. An agent whose routines ran before practice came along
   * starts with it done.
   */
  practice?: { until: number; doneAt?: number };
  /** The routines the host gave it once, so one the owner removed doesn't come back. */
  seeded?: string[];
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

/**
 * A trade an agent's routine would have made during its practice week: what it was, and the price then, so how it
 * went can be told later. The owner rates it (a good call, or not for them), and the agent leans on what they said.
 */
export interface PracticeIdea {
  id: string;
  userId: string;
  agentId: string;
  /** The routine whose run it came from. */
  routine?: string;
  /** The tool it would have called, and the app. */
  tool: string;
  app: string;
  /** The trade in a sentence, as its approval reads ("Long BTC with $25 at 3x"). */
  label: string;
  /** What it trades: a perp's coin, an outcome's token id, or chain:address for a token. */
  market: string;
  side: "long" | "short" | "buy" | "sell";
  /** Dollars it would have put in (null when the call didn't say). */
  usd: number | null;
  leverage?: number;
  /** The price when it had the idea (null when it couldn't be read). */
  px: number | null;
  rating?: "good" | "bad";
  createdAt: number;
  updatedAt: number;
}

/** What one tool call needs before it runs: nothing, the owner's yes, or it can't run at all here. */
export type Decision = "auto" | "ask" | "blocked";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Filled in by the host: the app it acts in, the sentence its approval shows, the dollars it puts in. */
  app?: string;
  summary?: string;
  usd?: number | null;
  /** Server-side constraints from the approved quote. Never supplied by the model. */
  terms?: { maxDebit6: string; bonusStars?: number; chance?: { username: string; recipientKey: string; wallet: string; amount: string } }
    | { least: string; slippageBps: number };
  decision: Decision;
  state: "pending" | "running" | "done" | "refused" | "denied";
  /** What came back, in plain words (the model reads it too). */
  result?: string;
  /** When it started, for a call that waits (on a move landing, or a teammate's reply) across steps. */
  at?: number;
  /** A message to a teammate: the delivery its reply comes back on. */
  delivery?: string;
  /** The money moves it started, for the chat to follow each to the end. */
  moves?: string[];
  /** Where it happens when that's outside Brokerage: a connector's service, or its server's host. */
  source?: string;
  /** Its yes is a press and hold: an outside service told to change something. */
  hold?: boolean;
}

/** A question the agent puts to its owner, with up to three answers to pick (or their own words). */
export interface Ask {
  question: string;
  options: { label: string; detail?: string }[];
}

export interface Message {
  id: string;
  role: "user" | "assistant" | "tool";
  text: string;
  at: number;
  /** An assistant's tool calls, in order. */
  calls?: ToolCall[];
  /** A tool message answers this call. */
  callId?: string;
  /** Written for the agent, not shown in the chat (a setup note, a routine's instruction). */
  hidden?: boolean;
  /** Added by the host to what the owner wrote, for the agent alone: it reads it with the message; the chat never shows it. */
  note?: string;
  /** Where it came from when not the owner typing: a routine run. */
  routine?: string;
  ask?: Ask;
  /** Written on another client and mirrored here: "desktop:codex", "desktop:claude". Such a turn is complete as it is. */
  via?: string;
  /** Sent by a teammate (message_agent), not typed by the owner: who, and the delivery its reply goes back on. */
  from?: { agentId: string; name: string; delivery: string };
  /** In a room: the agent that wrote it. */
  by?: string;
  /** It started a turn Chance gives (an agent's hello; before Stars, a free message): its model calls cost nothing. */
  free?: boolean;
  /** Pictures the owner put in with it, by id (kept in their own table; see server/harness/pictures). */
  pictures?: string[];
  /** A routine's report: the trades it would have made in its practice week, by id, for the owner to rate. */
  ideas?: string[];
  /** A note from the host that the Stars run low, or ran out, with the ways to go on. */
  credits?: "low" | "out";
}

/**
 * A room: one chat with several of the owner's agents. The agents the owner names answer (the lead when nobody is
 * named), one after another, and an agent can bring another member in with a note on what to do.
 */
export interface Room {
  name: string;
  /** Its agents, the lead first. */
  members: string[];
  /** Who answers next, in order: the owner named them, or a member brought them in. */
  queue?: { agentId: string; note?: string; by?: string }[];
  /** Turns the agents took on the owner's latest message. */
  spoke?: number;
}

export const fromOwner = (m: Message) => m.role === "user" && !m.from && !m.routine && !m.hidden;

export interface Thread {
  /** Owner messages that have aged out of the chat transcript. */
  trimmedMessages?: number;
  id: string;
  userId: string;
  /** The agent whose chat it is (a room's lead). */
  agentId: string;
  messages: Message[];
  createdAt: number;
  updatedAt: number;
  /** A side chat's name, when the owner gave it one. */
  title?: string;
  /** A room's members and who answers next. */
  room?: Room;
  /** A chat the agent keeps for a group it trades in: the group, and the call it's working on now. */
  group?: { groupId: string; postId?: string; roundId?: string; day?: string; closesAt?: number };
  /** Put away by the owner: kept, but out of the lists. */
  archivedAt?: number;
  /** The owner read up to this message. */
  readAt?: number;
  /** Self-improvement looked at the chat up to this message's time. */
  learnedAt?: number;
}

/**
 * A skill in the owner's library, in the Agent Skills shape (a SKILL.md: a name, one line on when to use it, and the
 * playbook): imported from a link or pasted, then carried by whichever agents the owner gives it to.
 */
export interface CustomSkill {
  id: string;
  userId: string;
  name: string;
  /** When to use it, in a line: what the agent reads before it loads the playbook. */
  description: string;
  body: string;
  /** Where it came from, when it was imported from a link. */
  source?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

/** A skill as it travels with a marketplace listing: the playbook itself, so an install carries it. */
export type SkillDoc = Pick<CustomSkill, "name" | "description" | "body">;

/**
 * A connector: an MCP server the owner added. Its tools become tools for the agents they give it to. Calls ask the
 * owner first unless they trust it to run on its own. A header (an API key) stays on the server and is never shown back.
 */
export interface Connector {
  id: string;
  userId: string;
  name: string;
  url: string;
  auth?: { header: string; value: string };
  /** The service it was added as, from the catalog (its mark, its sign-in). */
  catalog?: string;
  /**
   * Its service's sign-in (OAuth), sealed on the server and never sent to a browser: Brokerage's registration with
   * the service, the tokens, and a sign-in under way (its state's digest and when it began).
   */
  oauth?: { client?: string; tokens?: string; obtainedAt?: number; verifier?: string; discovery?: string; state?: string; stateAt?: number; back?: "site" | "app" };
  /** Waiting on the owner to sign in to its service (the first time, or again). */
  status?: "sign-in";
  trust: "ask" | "auto";
  /** Its tools as it listed them when last checked. */
  tools: ConnectorTool[];
  checkedAt?: number;
  /** Why the last check failed, in plain words. */
  error?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}
export interface ConnectorTool { name: string; description: string; input: Record<string, unknown>; readOnly?: boolean }

/** The kinds of market an agent may be told where to trade first. */
export type VenueCategory = "perps" | "spot" | "stocks" | "predictions";
/** Per kind of market, the venues in the order to try them: `brokerage` (Brokerage's own app) or a connector's id. */
export type Venues = Partial<Record<VenueCategory, string[]>>;

/**
 * Something an agent learned from a chat, the way Beacon turns sessions into memory: proposed from what happened
 * (a correction the owner gave, a way of working that got there, a fix after a failure, a standing preference), with
 * the messages it rests on. Nothing changes how agents act until the owner approves it; then every agent it's for
 * reads it, on every client of the account.
 */
export interface Lesson {
  id: string;
  userId: string;
  /** The agent it's for; none: the whole team. */
  agentId?: string;
  status: "candidate" | "approved" | "rejected" | "retired";
  kind: "correction" | "workflow" | "fix" | "preference";
  /** The lesson as the agents read it: one or two plain sentences. */
  text: string;
  /** What happened that taught it, for the owner reviewing it. */
  why: string;
  /** The chat and messages it rests on, with a short quote. */
  evidence: { threadId: string; messageIds: string[]; at: number; quote?: string }[];
  /** How sure the evaluator was: the task went well, it's worth reusing, the chat shows it (0 to 1). */
  scores?: { success: number; reusable: number; supported: number };
  /** Where the chat ran. */
  source: "web" | "hosted" | "desktop";
  createdAt: number;
  updatedAt: number;
  reviewedAt?: number;
  /** How often agents leaned on it, and when last. */
  uses?: number;
  usedAt?: number;
  deletedAt?: number;
}

/** A listing in the marketplace: an agent anyone may add to their team, once it's been reviewed. */
export interface Listing {
  id: string;
  ownerId: string;
  /** The name its publisher shows, never an email. */
  by: string;
  status: "pending" | "approved" | "rejected" | "hidden";
  version: number;
  name: string;
  title: string;
  look: Look;
  instructions: string;
  category: string;
  /** Its skills' names, for the listing to show. */
  skills: string[];
  /** The skills themselves, added to the installer's library. */
  skillDocs?: SkillDoc[];
  /** Routines that come with it (they only run on hosted accounts). */
  routines: Pick<Routine, "name" | "instruction" | "schedule" | "quiet">[];
  installs: number;
  featured: boolean;
  /** A reviewer's note to the publisher when it was turned down. */
  note?: string;
  /** The publisher's agent it was made from. */
  agentId?: string;
  /** A newer version waiting for review; the listed one stays until it's approved. */
  draft?: Pick<Listing, "name" | "title" | "look" | "instructions" | "category" | "skills" | "skillDocs" | "routines" | "version">;
  submittedAt: number;
  reviewedAt?: number;
  updatedAt: number;
}

export const CATEGORIES = ["Research", "Trading", "Predictions", "Portfolio", "News", "Other"] as const;
