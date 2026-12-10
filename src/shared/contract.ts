/**
 * What the desktop app and Chance Brokerage's server say to each other. The server is the source of truth for the
 * account, its agents, their chats and every money move; this computer only runs the agent loop on the person's own AI.
 *
 *   1  POST /api/desktop/link          {name}             → a code to approve on the site, and how to ask about it
 *   2  POST /api/desktop/link/poll     {device, secret}   → pending, or the computer's token (410 once expired or denied)
 *   3  GET  /api/desktop/me                               → the account, and whether its agents are hosted
 *   4  GET  /api/harness/agents[/{ref}]                   → the team, or one agent and its chat (the web's own shapes)
 *   5  GET  /api/desktop/agents/{ref}/run                 → the agent's whole instructions and the tools it may use
 *   6  POST /api/desktop/agents/{ref}/call                → one tool call, decided and run by the server
 *   7  POST /api/desktop/agents/{ref}/turn                → one exchange, mirrored into the agent's thread
 *   8  GET  /api/improve, POST /api/improve/{id}         → lessons to approve, and the approved ones
 *   9  POST /api/desktop/claim                            → the team this computer kept before signing in, carried in once
 *  10  GET  /api/desktop/runner?wait=20                   → the next turn a web chat asks this computer for, or 204
 *      POST /api/desktop/runner     {job?, waits?}       → that turn is over; and/or every yes and question it holds now
 *
 * Runs, calls and turns take ?thread= / {thread} for an agent's other chats and for rooms (/api/harness/rooms/…).
 *
 *   –  DELETE /api/desktop/devices/{device}                → this computer signs itself out (its token stops working)
 *
 * Every call after the link carries `Authorization: Bearer cbk_…`. A 401 with kind "device" means the computer was
 * disconnected (from the site's Settings, or by signing out here); any other 401 is a route this token can't use.
 */

export const DEFAULT_SERVER = "https://brokerage.chance.cc";

/* 1 */
export interface LinkStart {
  code: string;
  device: string;
  secret: string;
  url: string;
  /** When the code stops working (ms). */
  expiresAt: number;
  /** How often to ask about it (seconds). */
  every: number;
}

/* 2 */
export type LinkPoll =
  | { status: "pending" }
  | { status: "ready"; token: string; account: { label: string | null; wallet: string | null } };

/* 3 */
export interface DesktopMe {
  /** The account's sign-in id, for analytics to know the person as the site does (never an email). */
  id?: string;
  account: { label: string | null; wallet: string | null; trading: string | null };
  hosting: { active: boolean };
  /** The balance in USDC base units (6 decimals), when the server gives it. */
  balance6?: string | null;
  /** Where the account's agents think: its own AI (this computer answers its web chats) or AI credits. */
  aiSource?: { own: boolean; fallback: "ask" | "credits" };
}

/* 5  ?timeZone=<IANA zone>, and ?routine=<id> for a routine's run */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  input_schema: Record<string, unknown>;
  /** A short title for the step line ("Read balances"), when the server gives one. */
  title?: string;
}
export interface RunSpec {
  system: string;
  tools: ToolSpec[];
  revision: string;
  /** In a group's chat: what the agent reads with the owner's latest words there (that message's id), as on the web. */
  note?: { id: string; text: string };
}

/* 6 */
export interface CallBody { callId: string; name: string; args: Record<string, unknown>; approved?: boolean; timeZone?: string }
export type CallAnswer =
  | { state: "done"; result: string }
  /** It needs the owner's yes: what its card shows (all that goes in, and where it goes when that's outside Brokerage). */
  | { state: "ask"; summary: string; usd?: number | null; app?: string | null; input?: [string, string][]; source?: string; hold?: boolean }
  | { state: "blocked"; result: string }
  /** message_agent: the teammate's turn runs on this computer, on its own AI; its reply is the call's answer. */
  | { state: "delegate"; to: { id: string; name: string }; text: string; expectsReply: boolean };

/* 7 */
export interface TurnCall {
  name: string;
  args: Record<string, unknown>;
  state: "done" | "refused" | "denied";
  summary?: string;
  result?: string;
}
export interface TurnBody {
  user?: string;
  reply?: string;
  calls?: TurnCall[];
  provider: ProviderId;
  model?: string;
  /** A routine's run: which routine it was (the reply is its report). */
  routine?: string;
  /** The routine ended quietly (no_update): nothing goes into the chat. */
  quiet?: boolean;
  /** The words came from a teammate (message_agent), not the owner: shown in the chat as that agent's. */
  from?: { agentId: string; name: string };
  /** Pictures the owner put in with their words (data: addresses), kept with the chat on this computer. */
  pictures?: string[];
  /** The chat's last message when the turn began: the exchange goes in after it, before anything the owner wrote meanwhile. */
  after?: string;
}

/* 8  GET /api/improve → ImproveView, POST /api/improve/{id} {action, text?} → {lesson}: the web's own shapes (views.ts). */

/* 10 */
/** A chat a web turn is for: one of an agent's chats (null: its main one), or a room. */
export type JobTarget = { agentId: string; threadId: string | null } | { roomId: string };
export interface RunnerJob { id: string; target: JobTarget }
/**
 * A yes or a question that a turn this computer runs for the web holds for the owner. The account is told of every
 * one whenever they change, and again every 15 seconds while any waits (its word lasts 45), so the web chat can say
 * where it waits and count it.
 */
export interface HeldWait {
  /** The call's id here. */
  id: string;
  kind: "yes" | "question";
  /** The agent asking. */
  agentId: string;
  /** What it wants: the move in its own words, or its question. */
  line: string;
  /** The chat its card is in. */
  place: JobTarget;
  /** The web chat whose turn it's part of (another chat when a teammate was brought in). */
  asked: JobTarget;
}

/** The AI command-line tools the app can run agents on. */
export type ProviderId = "claude" | "codex" | "grok" | "opencode" | "kimi" | "cursor" | "copilot";
