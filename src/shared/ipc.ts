/**
 * The bridge between the window and the app's main process: everything the screens may ask for. The account's token
 * and any AI key never cross it; the main process adds them to the calls it makes.
 */
import type { CallView, MessageView, TeammateAsk } from "./views";
import type { DesktopMe, ProviderId } from "./contract";
import type { Look } from "./harness/types";

/** A venue with trading keys on this computer: Hyperliquid, and Derive (Options). */
export type TradeVenue = "hl" | "dv";
/** A trading key as the window knows it: its address (lowercase) and when it expires (each venue's own unit). */
export interface TradeKey { address: string; expiry: number }

/** What a chat is with: an agent (its main chat, or another of its chats), or a room of several. */
export type ChatTarget = { agent: string; thread?: string | null } | { room: string };

/** The key a chat's live steps go out under. */
export const chatKey = (t: ChatTarget): string => ("room" in t ? `room:${t.room}` : `agent:${t.agent}${t.thread ? `:${t.thread}` : ""}`);

/** One step of a live turn, as the chat shows it (the same events Brokerage's web chat reads). */
export type ChatEvent =
  | { type: "text"; delta: string }
  | { type: "message"; message: MessageView }
  | { type: "call"; messageId: string; call: CallView }
  /** In a room: whose turn it is now. */
  | { type: "speaker"; agentId: string }
  | { type: "done"; state: "done" | "waiting" }
  | { type: "error"; message: string; kind?: string }
  /** What teammates this chat handed work to wait on the owner for, in their own chats, all of it as it now stands. */
  | { type: "asks"; asks: TeammateAsk[] };

/** How much of an AI plan's limits is used, as the tool last said (Claude Code says it with each turn). */
export interface AiLimit {
  /** Allowed, close to the limit ("warning"), or used up ("out"). */
  status: "allowed" | "warning" | "out";
  /** When the limit that binds resets (ms), where the tool said. */
  resetsAt: number | null;
  /** Each window's share used (0 to 1) and when it resets (ms): the 5-hour session and the week. */
  session?: { used: number; resetsAt: number };
  week?: { used: number; resetsAt: number };
  /** When this was read (ms). */
  at: number;
}

export interface ProviderState {
  id: ProviderId;
  name: string;
  installed: boolean;
  version: string | null;
  /** null when the tool can't say without a run. */
  signedIn: boolean | null;
  /** How it signs in: the tool's own sign-in, or an API key the person gave this app. */
  auth: "account" | "key" | null;
  installing: boolean;
  /** What the install or sign-in last said, when it went wrong. */
  note: string | null;
  /** What its API key is called, when one can stand in for its sign-in; null when it takes none. */
  keyName: string | null;
  /** It runs free models with no account (OpenCode). */
  free?: boolean;
  /** Its plan's limits, as last read on this computer. */
  limit?: AiLimit | null;
}

/** A sign-in on its way: the code to enter on the page that opened, for tools that sign in with a device code. */
export interface SignInProgress { code: string | null; url: string | null }

export interface AiChoice {
  provider: ProviderId | null;
  /** The tool's model name or alias; empty for the tool's own default. */
  model: string;
  /** Reasoning effort; empty for the tool's own default. */
  effort: string;
}

/** One agent's AI on this computer: its own pick, or (own false) the app's default it follows. */
export interface AgentAi extends AiChoice {
  own: boolean;
}

export interface Session {
  importWarning?: string | null;
  /** Where this computer stands with the account. */
  phase: "welcome" | "linking" | "signed-in";
  server: string;
  account: DesktopMe["account"] | null;
  hosted: boolean;
  /** The balance in USDC base units, when the server said. */
  balance6: string | null;
  /** Signed in, the account's agents think on this computer's AI plans while it's on (connecting turns it on). */
  ownAi: boolean;
  ai: AiChoice;
  /** The first-run steps finished (signing in or skipping it, the AI). */
  onboarded: boolean;
  /** The app shows its notifications (Settings, General). */
  notify: boolean;
  /** A fake server answers instead of the real one (development). */
  mock: boolean;
  /** The account's sign-in id, signed in: what analytics know the person by. */
  accountId?: string | null;
  /** Analytics may run: a packaged app on the real server, never a stand-in or a walkthrough. */
  analytics?: boolean;
}

export interface LinkView { code: string; url: string; expiresAt: number }

/** The app's own version and a newer one, once one is out. */
export interface UpdateState {
  current: string;
  next: string | null;
  /**
   * none: nothing newer (or it hasn't looked yet). available: out, not downloaded. downloading. ready: downloaded,
   * opens with a restart. failed: the download stopped, and can be tried again.
   */
  phase: "none" | "checking" | "available" | "downloading" | "ready" | "failed";
  /** While downloading, how much of it is here (0 to 100). */
  percent: number | null;
  checkedAt: number | null;
  /** This build updates itself: a packaged Mac build. */
  can: boolean;
}

/* ── connectors: MCP servers the person plugs in on this computer ── */

/** Ask first: anything that isn't a plain read waits for the owner's yes. Auto: every call runs on its own. */
export type ConnectorTrust = "ask" | "auto";

export interface ConnectorTool {
  name: string;
  description: string;
  /** The server marks it as only reading (its annotations): it runs without a yes. */
  readOnly: boolean;
}

/** One of the computer's connectors, as the window sees it: never a key, a token, a secret link or a command's settings. */
export interface ConnectorView {
  id: string;
  name: string;
  kind: "http" | "stdio";
  /** Where it answers: the link's host, or the program that starts it. */
  host: string;
  /** The catalog entry it came from. */
  from: string | null;
  status: "ready" | "sign-in" | "checking" | "error";
  /** What went wrong last, in words. */
  error: string | null;
  trust: ConnectorTrust;
  /** It was given a key. */
  keyed: boolean;
  tools: ConnectorTool[];
  /** When it was last checked (ms). */
  checkedAt: number | null;
}

/** A connector anyone can add with one press: a maker's own remote MCP server. */
export interface CatalogEntry {
  id: string;
  name: string;
  /** One plain sentence: what agents can do with it. */
  line: string;
  /** Its official remote MCP endpoint. */
  url: string;
  auth: "oauth" | "key" | "none";
  /** The header a key goes in, for auth "key". */
  keyHeader?: string;
  /** Its icon, a file in src/renderer/public/marks/, where there is one (its first letter otherwise). */
  mark?: string;
}

export type ConnectorInput =
  | { catalog: string; key?: string }
  | { name: string; url: string; header?: string; value?: string }
  | { name: string; command: string; args?: string[]; env?: Record<string, string> };

/* ── the agents' browser: web pages they open for research, which the person can watch ── */

export interface BrowserState {
  /** The panel shows: an agent started browsing, or the person opened it. */
  open: boolean;
  /** The agent browsing now. */
  agent: { id: string; name: string; look: Look | null } | null;
  /** A step of its is running right now. */
  busy: boolean;
  /** The page's address, once one is open. */
  url: string | null;
  loading: boolean;
}

/** Where the live page sits in the window, in its pixels. */
export interface BrowserRect { x: number; y: number; width: number; height: number }

export interface DesktopApi {
  session(): Promise<Session>;
  onSession(fn: (s: Session) => void): () => void;
  /** The account's routes, called as the signed-in computer. Errors come back as { error, status, kind }. */
  api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T>;

  link: {
    start(): Promise<LinkView>;
    /** Opens the approval page again in the browser. */
    open(): Promise<void>;
    cancel(): Promise<void>;
    disconnect(): Promise<void>;
  };

  /**
   * The venues' trading keys, kept by the main process: the window gets a key's address and signatures, never the
   * key. Each signs only its own venue's trading messages. Big numbers in a message cross as { $big: "123" }.
   */
  keys: {
    create(venue: TradeVenue, slot: string, expiry: number): Promise<TradeKey>;
    /** Hands over a key the window kept before keys moved to the main process (once; the window forgets it). */
    adopt(venue: TradeVenue, slot: string, key: string, expiry: number): Promise<TradeKey | null>;
    load(venue: TradeVenue, slot: string): Promise<TradeKey | null>;
    signTypedData(venue: TradeVenue, slot: string, typed: unknown): Promise<string>;
    /** Derive's log-in: the time in milliseconds, signed. */
    signLogin(venue: TradeVenue, slot: string, message: string): Promise<string>;
    forget(venue: TradeVenue, slot: string): Promise<void>;
  };

  ai: {
    providers(): Promise<ProviderState[]>;
    install(id: ProviderId): Promise<ProviderState>;
    /** Runs the tool's own sign-in (it opens the browser). */
    signIn(id: ProviderId): Promise<ProviderState>;
    /** Stops a sign-in still waiting on the browser. */
    cancelSignIn(id: ProviderId): Promise<void>;
    /** A sign-in's progress, while it runs: the device code to enter, when the tool gives one. */
    onProgress(fn: (id: ProviderId, p: SignInProgress) => void): () => void;
    /** Uses an API key instead of the tool's sign-in (null forgets it). */
    setKey(id: ProviderId, key: string | null): Promise<ProviderState>;
    models(id: ProviderId): Promise<{ models: { id: string; name: string }[]; efforts: string[] }>;
    /** The AI agents use unless they have their own. */
    choose(choice: AiChoice): Promise<Session>;
    /** An agent's AI: its own pick, or the default. */
    forAgent(agentId: string): Promise<AgentAi>;
    /** Give an agent its own AI, model and effort (null: back to the default). Its next message starts fresh. */
    chooseForAgent(agentId: string, choice: AiChoice | null): Promise<AgentAi>;
  };

  chat: {
    /** Send the owner's words to a chat; the turns run here and stream back through onEvent, under the chat's key. */
    send(target: ChatTarget, text: string, pictures?: string[]): Promise<{ ok: boolean; error?: string }>;
    /** The chat owes a reply (a new agent's hello, a turn that didn't finish, someone due in a room). */
    resume(target: ChatTarget): Promise<{ ok: boolean; error?: string }>;
    /** The owner's yes or no, or a reply to an agent's question, for a turn running here (false: none holds it). */
    answer(target: ChatTarget, callId: string, a: { approve: boolean } | { reply: string }): Promise<{ ok: boolean }>;
    /**
     * The turn running in a chat, as it stands (what it has shown so far, for a chat opened partway through), or
     * null when none is. `agentId`: the agent's id, when the chat was opened by a starter's role.
     */
    live(target: ChatTarget, agentId?: string): Promise<{ messages: MessageView[]; draft: string; speaker: string | null; asks?: TeammateAsk[] } | null>;
    stop(target: ChatTarget): Promise<void>;
    /** Start an agent's conversations over with this computer's AI. */
    fresh(agentId: string): Promise<void>;
    onEvent(fn: (key: string, e: ChatEvent) => void): () => void;
  };

  routines: {
    /** What's scheduled to run here, and what ran. */
    status(): Promise<{ local: boolean; next: { agent: string; routine: string; at: number }[]; ran: { agent: string; routine: string; at: number; result: string }[] }>;
  };

  /** One of the account's live feeds (server-sent events), passed on piece by piece as it arrives. */
  stream: {
    /** Opens it as the signed-in computer: its id, or (id 0) the server's status and words for why not. */
    open(path: string): Promise<{ id: number; status: number; error?: string }>;
    close(id: number): void;
    /** Each piece of an open feed as it arrives; null once it ended. */
    onChunk(fn: (id: number, chunk: string | null) => void): () => void;
  };

  /** MCP servers on this computer that agents may use. Keys, tokens and a command's settings never cross. */
  connectors: {
    list(): Promise<ConnectorView[]>;
    catalog(): Promise<CatalogEntry[]>;
    /** Adds one and checks it. Refused (with words) when it can't be reached; a sign-in it needs comes after. */
    add(input: ConnectorInput): Promise<ConnectorView>;
    /** Signs in through the browser (the page opens there). Whatever happened is in the view it returns. */
    signIn(id: string): Promise<ConnectorView>;
    /** Stops a sign-in still waiting on the browser. */
    cancelSignIn(id: string): Promise<void>;
    /** Connects again and reads its tools. */
    check(id: string): Promise<ConnectorView>;
    setTrust(id: string, trust: ConnectorTrust): Promise<ConnectorView>;
    remove(id: string): Promise<void>;
    /** The connectors an agent may use: all of them until it has its own list. */
    forAgent(agentId: string): Promise<string[]>;
    setForAgent(agentId: string, ids: string[]): Promise<string[]>;
    /** The connectors, whenever one changes (a sign-in that finished, a check, a call that found it signed out). */
    onChange(fn: (list: ConnectorView[]) => void): () => void;
  };

  /** The agents' browser on this computer. */
  browser: {
    state(): Promise<BrowserState>;
    onState(fn: (s: BrowserState) => void): () => void;
    /** The page's last picture (a data: URL), shown while something covers the live page. */
    picture(): Promise<string | null>;
    onPicture(fn: (p: string | null) => void): () => void;
    /** Opens the panel; it stays until the person closes it. */
    open(): Promise<void>;
    /** Closes the panel. An agent that's browsing goes on, out of sight. */
    close(): Promise<void>;
    /** Ends the agent's browsing for the rest of its turn. */
    stop(): Promise<void>;
    /** Where the live page goes, or null when it can't show (the panel is closed, or something covers it). */
    place(rect: BrowserRect | null): void;
    /** Opens the page in the person's own browser. */
    openOutside(): Promise<void>;
  };

  /** New versions of the app: the one that's out, downloaded when the person asks and opened by a restart. */
  update: {
    state(): Promise<UpdateState>;
    onState(fn: (s: UpdateState) => void): () => void;
    check(): Promise<UpdateState>;
    download(): Promise<UpdateState>;
    install(): Promise<void>;
  };

  openExternal(url: string): Promise<void>;
  setOnboarded(done: boolean): Promise<Session>;
  setMock(on: boolean): Promise<Session>;
  /** Turns the app's notifications on or off on this computer. */
  setNotify(on: boolean): Promise<Session>;
  /** A place the window is sent to from outside it: the chat a notification the person clicked is about. */
  onNavigate(fn: (href: string) => void): () => void;
}
