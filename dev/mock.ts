/**
 * A stand-in for Chance Brokerage's server, for development and screenshots (BROKERAGE_MOCK=1, or the switch in
 * Settings in a development build). It answers the same paths with the same shapes and the same refusals, with a
 * made-up account and team. Nothing it says is real, and nothing reaches Brokerage while it's on.
 */
import { publicMarketRead } from "../src/shared/harness/markets";
import { achievements, badgeIds, badgeLimit, isBadgeId, type BadgeId } from "../src/renderer/src/lib/achievements";
import { randomUUID } from "node:crypto";
import type { CallAnswer, HeldWait, LinkPoll, LinkStart, RunnerJob, RunSpec, TurnBody } from "../src/shared/contract";
import type { AgentView, CallView, ImproveView, LessonView, ListingView, MessageView } from "../src/shared/views";

type Res = { status: number; json: unknown };
const ok = (json: unknown, status = 200): Res => ({ status, json });
const no = (error: string, status = 400, kind?: string): Res => ({ status, json: { error, kind } });

const now = Date.now();
const agent = (id: string, starter: AgentView["starter"], name: string, title: string, look: AgentView["look"], line: string, i: number): AgentView => ({
  id, name, title, look, starter, instructions: line, model: "", threadId: `t-${id}`, createdAt: now - (10 - i) * 86_400_000, updatedAt: now,
  access: { perps: "ask", predictions: "ask", options: "ask", spot: "ask", wallet: "ask" }, limits: { perTrade: 100, perDay: 500 },
  skills: ["evidence", "movers"], routines: [], last: null, unread: false, waiting: 0, timeZone: "Europe/Warsaw",
});

const agents: AgentView[] = [
  agent("a-chief", "chief", "Chief", "Runs your desk", "chief", "Your main agent: answers most things and hands bigger jobs to the team.", 0),
  agent("a-scout", "scout", "Scout", "Research", "scout", "Finds what's moving and why.", 1),
  agent("a-trader", "trader", "Trader", "Trades and moves money", "trader", "Places trades and moves money between apps.", 2),
  agent("a-strategist", "strategist", "Strategist", "Turns a view into trades", "tangerine", "Turns a view into a long/short basket.", 3),
];
agents[1].routines = [{
  id: "r-morning", name: "Morning brief", instruction: "Every weekday morning: what moved overnight in my positions and the markets I follow.",
  schedule: { kind: "weekdays", time: "08:30" }, quiet: true, active: true, nextAt: now + 3_600_000, lastAt: null, runs: [],
}];
const chats = new Map<string, MessageView[]>();
// Trader got a message from Strategist (another agent), and answered it.
chats.set("a-trader", [
  { id: "t1", role: "user", text: "Check what's free in Predictions and tell me if there's room for a $25 YES on the Fed cut.", at: now - 3_600_000, from: { agentId: "a-strategist", name: "Strategist", look: "tangerine" } },
  { id: "t2", role: "assistant", text: "There's **$31.20** free in Predictions: enough for a $25 YES. Want me to place it once the owner says yes?", at: now - 3_590_000, calls: [{ id: "tc1", name: "get_balances", title: "Read balances", app: null, summary: null, usd: null, decision: "auto", state: "done", result: "Predictions $31.20 free" }] },
]);
chats.set("a-chief", [
  { id: "m1", role: "user", text: "What's my balance?", at: now - 3_600_000 },
  { id: "m2", role: "assistant", text: "", at: now - 3_599_000, calls: [{ id: "c1", name: "get_balances", title: "Read balances", app: null, summary: null, usd: null, decision: "auto", state: "done", result: "Balance $250.00" }] },
  { id: "m3", role: "assistant", text: "**$250.00** in your balance. Nothing in Perps or Predictions yet.", at: now - 3_598_000 },
]);
for (const a of agents) {
  const m = chats.get(a.id);
  const last = m?.[m.length - 1];
  if (last) a.last = { text: last.text, at: last.at, mine: last.role === "user" };
}

const find = (ref: string) => agents.find((a) => a.id === ref || a.starter === ref) ?? null;

let link: { start: number; device: string; secret: string } | null = null;
/** Computers that signed out: their tokens answer 401 "device", as the server's do. */
const revoked = new Set<string>();
const devices = new Map<string, string>();
/** New agents start with Brokerage's hidden welcome note, so they owe a first step. */
const welcome = new Set<string>();

/** Where the stand-in account's agents think. */
const aiSource: { own: boolean; fallback: "ask" | "credits" } = { own: false, fallback: "ask" };

/** The account's Stars, as the stand-in has them: some of the free ones used, none bought. */
const CREDITS = {
  stars: 420, freeLeft: 420, freeGiven: 500, bought: 0, payingStars: null, low: false,
  firstTopUpBonusPct: 10,
  packs: [500, 1_000, 2_500].map((stars) => ({ stars, usd: stars / 100, bonusStars: stars / 10 })),
  usd: 4.2, free: 0, paying: null, amounts: [5, 10, 25], min: 5,
};

// Session-only, like the other stand-in data. These codes are never valid invitations on Chance.
const volumes = { spot: 20_000, perps: 800_000, predictions: 4_250 };
const profile = {
  nickname: "", username: "", public: false, avatar: null, level: 8, progress: 62, pending: false,
  stats: { trades: 1284, volume: volumes.spot + volumes.perps + volumes.predictions, messages: 2415, agents: agents.length },
  invites: [1, 2, 3].map((i) => ({ code: "example-invite-" + i, used: false })),
};
const available = (name: string) => /^[a-z0-9_]{3,20}$/.test(name) && name !== "chance";
let pins: BadgeId[] = [];
let details = 0;

function profileView(change: Record<string, unknown> = {}) {
  const next = { ...profile };
  for (const key of ["nickname", "username", "avatar", "public"]) if (key in change) Object.assign(next, { [key]: change[key] });
  const values = {
    ...volumes, volume: next.stats.volume, versatile: Math.min(...Object.values(volumes)), stars: 0,
    signature: Math.max(details, [next.nickname, next.username, next.avatar].filter(Boolean).length),
    voice: next.stats.messages, veteran: 120, builder: agents.filter((a) => !a.starter).length,
    host: 0, connector: 0, trader: next.stats.trades, explorer: 3,
  };
  const score = (id: BadgeId, value: number) => ({ id, value, rank: achievements[id].goals.filter((n) => n <= value).length });
  const items = badgeIds.filter((id) => id !== "collector").map((id) => score(id, values[id]));
  items.push(score("collector", items.reduce((sum, item) => sum + item.rank, 0)));
  const ids = "pinned" in change ? change.pinned : pins;
  if (!Array.isArray(ids) || ids.length > badgeLimit || !ids.every(isBadgeId) || new Set(ids).size !== ids.length) {
    return no(`Choose up to ${badgeLimit} different badges.`);
  }
  const badges = ids.map((id) => ({ id, rank: items.find((item) => item.id === id)!.rank }));
  if (badges.some((badge) => !badge.rank)) return no("You can only pin badges you’ve earned.");
  pins = ids;
  details = values.signature;
  Object.assign(profile, next);
  return ok({ ...next, achievements: items, badges });
}

/** The models the stand-in offers, and the one picked (the default). */
const MODELS = [
  { id: "z-ai/glm-5.3", name: "GLM 5.3", maker: "Z.ai", cost: 1, pictures: false, default: true },
  { id: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", maker: "DeepSeek", cost: 1, pictures: true, default: false },
  { id: "openai/gpt-6-luna", name: "GPT-6 Luna", maker: "OpenAI", cost: 1, pictures: true, default: false },
  { id: "anthropic/claude-sonnet-5.5", name: "Claude Sonnet 5.5", maker: "Anthropic", cost: 3, pictures: true, default: false },
  { id: "anthropic/claude-opus-5.5", name: "Claude Opus 5.5", maker: "Anthropic", cost: 4, pictures: true, default: false },
];
let model = "z-ai/glm-5.3";
/** Experimental features (Groups), as the account keeps them: off until they're turned on in Settings. */
let experimental = false;

/**
 * The turns web chats ask this computer for (handed out one at a time as it asks), and everything it last said it
 * holds for the web.
 */
const mockHooks = { jobs: [] as RunnerJob[], waits: [] as HeldWait[] };
/** When each job handed out was taken, to queue its chat again when the owner wrote there meanwhile, as the server does. */
const taken = new Map<string, { job: RunnerJob; at: number }>();

/** What the desktop wrote into a chat (its turns ran there): the stand-in never steps after one, as the server doesn't. */
const mirrored = new Set<string>();
/** The calls a step on the web left waiting for the owner, with what they'd run once they're answered. */
const pendingArgs = new Map<string, { name: string; args: Record<string, unknown> }>();

/** What waits on the owner in an agent's main chat: its own yeses and questions, and what this computer holds there. */
const waitingIn = (a: AgentView) =>
  (chats.get(a.id) ?? []).flatMap((m) => m.calls ?? []).filter((c) => c.state === "pending" && c.decision === "ask").length
  + mockHooks.waits.filter((w) => "agentId" in w.place && w.place.agentId === a.id && !w.place.threadId).length;

/** An agent as the team lists it: its main chat (the stand-in keeps one chat per agent). */
function withChats(a: AgentView): AgentView {
  const messages = chats.get(a.id) ?? [];
  const last = [...messages].reverse().find((m) => m.text);
  const line = last ? { text: last.text.slice(0, 160), at: last.at, mine: last.role === "user" } : null;
  const waiting = waitingIn(a);
  return { ...a, waiting, chats: [{ id: a.threadId, title: "Main chat", main: true, at: last?.at ?? a.createdAt, last: line, unread: false, waiting }] };
}

function make(d: Partial<AgentView>): AgentView {
  const a = agent(`a-${randomUUID().slice(0, 8)}`, undefined, String(d.name ?? "New agent"), String(d.title ?? ""), (d.look ?? "blank") as AgentView["look"], String(d.instructions ?? ""), agents.length);
  a.createdAt = Date.now();
  agents.push(a);
  welcome.add(a.id);
  return a;
}

const who = (id: string | null) => { const a = id ? agents.find((x) => x.id === id) : null; return a ? { name: a.name, look: a.look } : null; };
const lesson = (id: string, agentId: string | null, kind: LessonView["kind"], text: string, why: string, evidence: LessonView["evidence"], status: LessonView["status"], ago: number): LessonView =>
  ({ id, agentId, agent: who(agentId), kind, text, why, evidence, status, source: "web", createdAt: now - ago, reviewedAt: status === "approved" ? now - ago + 3_600_000 : null });

const improve: ImproveView = {
  candidates: [
    lesson("l1", "a-trader", "workflow", "Before a Polymarket bet, fund Predictions from the balance and wait until the move is done, then place the bet.", "On Nov 25 a bet failed because the Polymarket account was empty; the next try funded it first and went through.", [{ label: "Bet refused: not enough in Predictions", at: now - 86_400_000 }, { label: "Funded Predictions $25, then bought YES", at: now - 86_000_000 }], "candidate", 80_000_000),
    lesson("l2", null, "preference", "The owner wants amounts in dollars first, coins second.", "Corrected twice: tell me in dollars.", [{ label: "Asked for dollars instead of SOL", at: now - 172_800_000 }], "candidate", 170_000_000),
  ],
  lessons: [
    lesson("l0", "a-scout", "workflow", "Check the day's movers with get_perps_movers before searching token by token.", "Approved Nov 20.", [], "approved", 6 * 86_400_000),
  ],
  past: [
    lesson("l9", "a-chief", "preference", "Send the morning brief as three short lines.", "Asked once.", [], "rejected", 8 * 86_400_000),
  ],
  settings: { auto: true, bar: "balanced" },
  looks: [
    { at: now - 3 * 3_600_000, agentId: "a-trader", agent: null, routine: false, asked: false, outcome: "proposed", lessonId: "l1" },
    { at: now - 9 * 3_600_000, agentId: "a-scout", agent: null, routine: true, asked: false, outcome: "no-lesson" },
  ],
  looksLeft: 3,
};
for (const k of improve.looks ?? []) k.agent = who(k.agentId);

/** One lesson, opened: a stand-in chat moment, who it reaches, and its prompt preview. */
function lessonDetail(l: LessonView, forAgent?: string | null) {
  const reaches = (l.agentId ? agents.filter((a) => a.id === l.agentId) : agents).map((a) => ({ id: a.id, name: a.name, look: a.look }));
  const a = reaches.find((x) => x.id === forAgent) ?? reaches[0] ?? null;
  const known = improve.lessons.filter((x) => x.id !== l.id && (!x.agentId || x.agentId === a?.id));
  return {
    lesson: l,
    scores: { success: 0.9, reusable: 0.8, supported: 0.85 },
    moments: l.evidence.length ? [{
      label: l.evidence[0].label, at: l.evidence[0].at, agent: l.agent,
      messages: [
        { id: "x1", role: "owner", text: "Bet yes on the Fed cut with $25", at: l.evidence[0].at - 60_000, calls: [], key: false },
        { id: "x2", role: "agent", text: "Placing it.", at: l.evidence[0].at, calls: ["Place a prediction, refused"], key: true },
        { id: "x3", role: "agent", text: "Funding Predictions first, then I'll place it.", at: l.evidence[0].at + 20_000, calls: ["Fund an app", "Wait for the move"], key: false },
      ],
    }] : [],
    reaches,
    preview: a ? { agentId: a.id, name: a.name, head: "WHAT YOU'VE LEARNED (lessons the owner approved from earlier chats: follow them.)", lines: [{ text: `- ${l.text}`, mine: true }, ...known.map((x) => ({ text: `- ${x.text}`, mine: false }))], fits: true, limit: 16 } : null,
  };
}

const listings: ListingView[] = [
  { id: "ls1", by: "Chance", name: "Macro Max", title: "Fed and rates", look: "sky", instructions: "Follows the Fed and turns rate views into trades.", category: "Trading", skills: ["thesis"], routines: [], installs: 120, featured: true, version: 1, updatedAt: now },
  { id: "ls2", by: "Chance", name: "Odds Owl", title: "Prediction markets", look: "lilac", instructions: "Finds mispriced prediction markets.", category: "Predictions", skills: ["prediction"], routines: [], installs: 64, featured: false, version: 1, updatedAt: now },
];

const SKILLS = [
  { id: "evidence", name: "Evidence brief", line: "Every claim with its source and date." },
  { id: "movers", name: "Market movers", line: "What moved the most and why." },
  { id: "brief", name: "Morning brief", line: "One screen on the owner's money and markets." },
  { id: "prediction", name: "Prediction check", line: "The odds, what decides it, the evidence each way." },
  { id: "token", name: "Token check", line: "What a token is and the red flags." },
  { id: "thesis", name: "Thesis map", line: "From a view to what it moves." },
];

const TOOLS: RunSpec["tools"] = [
  { name: "get_balances", title: "Read balances", description: "The balance and every app, fresh.", input_schema: { type: "object", properties: {} } },
  { name: "get_perps_movers", title: "Read the day's movers", description: "The day's biggest gainers and falls on Hyperliquid.", input_schema: { type: "object", properties: { count: { type: "number", description: "How many." } } } },
  { name: "fund_app", title: "Fund an app", description: "Move dollars from the balance into an app.", input_schema: { type: "object", properties: { app: { type: "string", enum: ["perps", "predictions", "options"] }, amount: { type: "string" } }, required: ["app", "amount"] } },
  { name: "place_prediction", title: "Place a prediction", description: "Buy or sell shares on Polymarket.", input_schema: { type: "object", properties: { market: { type: "string" }, outcome: { type: "string" }, amount: { type: "string" } }, required: ["market", "outcome", "amount"] } },
  { name: "propose_lesson", title: "Propose a lesson", description: "When the owner corrects you, propose the lesson for them to approve in Self Improvement.", input_schema: { type: "object", properties: { text: { type: "string" }, why: { type: "string" } }, required: ["text", "why"] } },
];

function call(a: AgentView, name: string, args: Record<string, unknown>, approved: boolean): CallAnswer {
  if (name === "propose_lesson") {
    improve.candidates.unshift({ ...lesson(`l-${randomUUID().slice(0, 6)}`, a.id, "correction", String(args.text ?? "").slice(0, 300), String(args.why ?? "").slice(0, 300), [], "candidate", 0), source: "desktop" });
    return { state: "done", result: "Proposed. It waits for the owner in Self Improvement." };
  }
  if (name === "get_balances") return { state: "done", result: "Balance: $250.00 (USDC on Solana). Perps: $0.00. Predictions: $40.00 free." };
  if (name === "get_perps_movers") return { state: "done", result: "Gainers: HYPE +12.4%, SOL +6.1%. Falls: DOGE -5.2%, PEPE -4.9%." };
  if (name === "fund_app" || name === "place_prediction") {
    const usd = Number(String(args.amount ?? "0").replace(/[$,]/g, "")) || 0;
    if (usd > 100) return { state: "blocked", result: "That's over this agent's $100 limit per trade." };
    if (!approved) {
      const summary = name === "fund_app" ? `Move $${usd.toFixed(2)} into ${String(args.app)}` : `Buy $${usd.toFixed(2)} of ${String(args.outcome).toUpperCase()} on "${String(args.market)}"`;
      // The app the money goes to ("wallet" is a send out of Brokerage, which the chat asks to hold).
      return { state: "ask", summary, usd, app: name === "fund_app" ? String(args.app ?? "predictions") : "predictions" };
    }
    return { state: "done", result: name === "fund_app" ? "Started. Add to Polymarket: $25.00, done." : "Bought 42.1 YES at 59¢ for $25.00." };
  }
  return { state: "done", result: "Done." };
}

function mirror(a: AgentView, b: TurnBody): void {
  welcome.delete(a.id);
  if (b.routine && (b.quiet || !b.reply)) return;
  const list = chats.get(a.id) ?? [];
  const out: MessageView[] = [];
  const at = Date.now();
  if (b.user) out.push({ id: randomUUID(), role: "user", text: b.user, at });
  for (const c of b.calls ?? []) {
    const view: CallView = { id: randomUUID(), name: c.name, title: TOOLS.find((t) => t.name === c.name)?.title ?? c.name, app: null, summary: c.summary ?? null, usd: null, decision: c.summary ? "ask" : "auto", state: c.state, result: c.result ?? null };
    out.push({ id: randomUUID(), role: "assistant", text: "", at, calls: [view], ...(b.routine ? { routine: b.routine } : {}) });
  }
  if (b.reply) out.push({ id: randomUUID(), role: "assistant", text: b.reply, at, ...(b.routine ? { routine: b.routine } : {}) });
  for (const m of out) mirrored.add(m.id);
  // Where the turn began: before anything the owner wrote while it ran, as the server puts it.
  const began = b.after ? list.findIndex((m) => m.id === b.after) : -1;
  const meanwhile = began >= 0 ? list.findIndex((m, i) => i > began && m.role === "user" && !m.from) : -1;
  const next = meanwhile >= 0 ? [...list.slice(0, meanwhile), ...out, ...list.slice(meanwhile)] : [...list, ...out];
  chats.set(a.id, next);
  const last = next[next.length - 1];
  if (last) a.last = { text: last.text, at: last.at, mine: last.role === "user" };
}

/* ── the money screens: the made-up account's balance, its moves, Spot, Predictions, Perps and Options ── */

const WALLET = "7Xb9qkLmP3vRt8sWzN2cY4dHf6JgA1eKuQ5oTiBnCx2E";
const TRADING = "0x5A3c9e1B7d2F40a8C6e91b3D4f7a2E8c0B1d9F63";
const PM_WALLET = "0x8d2E5a71C9b04F3e6A1d7B2c9E0f4A3b6C5d8E71";
const USDC = { token: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", decimals: 6, chain: "solana", usd: true } as const;

type Token = { chain: string; address: string; symbol: string; name: string; decimals: number; logo: string | null };
const tok = (chain: string, address: string, symbol: string, name: string, decimals: number): Token => ({ chain, address, symbol, name, decimals, logo: null });
const SOL = tok("solana", "11111111111111111111111111111111", "SOL", "Solana", 9);
const SPOT: { token: Token; price: number; change: number }[] = [
  { token: SOL, price: 181.42, change: 3.1 },
  { token: tok("base", "0x0000000000000000000000000000000000000000", "ETH", "Ethereum", 18), price: 3012.4, change: 2.4 },
  { token: tok("base", "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", "cbBTC", "Bitcoin", 8), price: 91240, change: 1.8 },
  { token: tok("solana", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "JUP", "Jupiter", 6), price: 0.61, change: -2.2 },
  { token: tok("solana", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", "BONK", "Bonk", 5), price: 0.0000241, change: 6.7 },
  { token: tok("ethereum", "0x514910771AF9Ca656af840dff83E8264EcF986CA", "LINK", "Chainlink", 18), price: 14.83, change: -0.9 },
];
const market = (s: (typeof SPOT)[number]) => ({ price: s.price, change: s.change, volume: s.price * 9.1e6, liquidity: s.price * 2.4e6, marketCap: s.price * 5.2e8, pool: `mock-${s.token.symbol.toLowerCase()}` });
const spotOf = (chain: string | null, address: string | null) => SPOT.find((s) => s.token.chain === chain && s.token.address.toLowerCase() === (address ?? "").toLowerCase()) ?? null;

/**
 * Candles that wander the way a price does, the same every time for the same token and range, ending at today's price:
 * walked back from now, so the last close is the price and nothing jumps to meet it.
 */
function candles(price: number, seed: string, range: string): { t: number; o: number; h: number; l: number; c: number }[] {
  const step = { "1d": 900, "1w": 3600, "1m": 4 * 3600, "1y": 86400 }[range] ?? 900;
  let r = [...seed].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const rnd = () => { r = (r * 1103515245 + 12345) >>> 0; return r / 2 ** 32; };
  const end = Math.floor(Date.now() / 1000 / step) * step;
  const out = [];
  let c = price;
  for (let i = 0; i < 96; i++) {
    const o = c * (1 + (rnd() - 0.5) * 0.016);
    out.push({ t: end - i * step, o, h: Math.max(o, c) * (1 + rnd() * 0.005), l: Math.min(o, c) * (1 - rnd() * 0.005), c });
    c = o;
  }
  return out.reverse();
}

const day = 86_400_000;
const stop = (label: string): { label: string; state: "done"; links: [] } => ({ label, state: "done", links: [] });
const moves = [
  { id: "mv-swap", kind: "ocswap", status: "done", retryable: false, amount6: "50000000", lands6: null, network: null, to: null, awaitingWallet: false, networkFee6: null, swap: { sell: { ...USDC, amount: "50000000" }, buy: { token: SOL.address, symbol: "SOL", decimals: 9, chain: "solana", amount: "275600000", least: "274200000" } }, createdAt: now - 3 * 3_600_000, updatedAt: now - 3 * 3_600_000, note: null, stops: [stop("Bought"), stop("In Spot")], batch: null },
  { id: "mv-pm", kind: "pmdeposit", status: "done", retryable: false, amount6: "40000000", lands6: "40000000", network: null, to: null, awaitingWallet: false, networkFee6: null, swap: null, createdAt: now - day, updatedAt: now - day, note: null, stops: [stop("Left your balance"), stop("In your Polymarket account")], batch: null },
  { id: "mv-topup", kind: "topup", status: "done", retryable: false, amount6: "60000000", lands6: "60000000", network: null, to: null, awaitingWallet: false, networkFee6: null, swap: null, createdAt: now - 2 * day, updatedAt: now - 2 * day, note: null, stops: [stop("Left your balance"), stop("In your Hyperliquid account")], batch: null },
  { id: "mv-dep", kind: "deposit", status: "done", retryable: false, amount6: "400000000", lands6: "399800000", network: "base", to: null, awaitingWallet: false, networkFee6: null, swap: null, createdAt: now - 3 * day, updatedAt: now - 3 * day, note: null, stops: [stop("Sent from your wallet on Base"), stop("In your balance")], batch: null },
];

/** Made-up markets with made-up odds (their pages aren't Polymarket's, so opening one says it isn't there). */
const feed = (slug: string, title: string, label: string, outcomes: [string, number][], volume: number, days: number) => ({
  slug, title, label, image: null, kind: outcomes.length > 2 ? "multi" : "single", volume, endDate: new Date(now + days * day).toISOString(), live: false, score: null,
  outcomes: outcomes.map(([l, price]) => ({ label: l, price })),
});
const FEED = {
  hot: [
    feed("mock-fed-december", "Fed decision in December?", "Economy", [["25 bps cut", 0.62], ["No change", 0.35], ["50+ bps cut", 0.03]], 41_200_000, 14),
    feed("mock-btc-100k", "Bitcoin above $100k on Dec 31?", "Crypto", [["Yes", 0.38], ["No", 0.62]], 18_900_000, 34),
    feed("mock-eth-flip", "ETH outperforms BTC in December?", "Crypto", [["Yes", 0.44], ["No", 0.56]], 3_400_000, 34),
  ],
  trending: [
    feed("mock-snow-warsaw", "Snow in Warsaw on Christmas Day?", "Weather", [["Yes", 0.27], ["No", 0.73]], 820_000, 28),
    feed("mock-sol-etf", "Solana ETF inflows top $1B by March?", "Crypto", [["Yes", 0.51], ["No", 0.49]], 2_100_000, 120),
    feed("mock-gold-3k", "Gold above $3,000 at year end?", "Markets", [["Yes", 0.71], ["No", 0.29]], 5_600_000, 34),
  ],
};

/** Made-up live prices for Predictions' up-or-down windows: each wanders a little every second. */
const LIVE: Record<string, number> = { BTC: 59_780, ETH: 2_214.6, SOL: 181.42, XRP: 1.92, DOGE: 0.171, HYPE: 31.84, BNB: 702.3 };

/**
 * The live price feed, streamed as the server streams it (server-sent events): one coin's last stretch then a tick a
 * second, or (coin=all) every coin's ticks, each carrying its coin. Null for any other feed.
 */
export function mockFeed(path: string, signal: AbortSignal): Response | null {
  const url = new URL(path, "https://mock.local");
  const coin = (url.searchParams.get("coin") ?? "").toUpperCase();
  if (url.pathname !== "/api/pm/prices" || (coin !== "ALL" && !LIVE[coin])) return null;
  const enc = new TextEncoder();
  const price = { ...LIVE };
  const secs = () => Math.floor(Date.now() / 1000);
  let timer: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(out) {
      const event = (name: string, data: unknown) => { try { out.enqueue(enc.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { clearInterval(timer); } };
      const t0 = secs();
      if (coin === "ALL") for (const c of Object.keys(price)) event("tick", { coin: c, time: t0, value: price[c] });
      else event("snapshot", Array.from({ length: 300 }, (_, i) => ({ time: t0 - 300 + i, value: LIVE[coin] * (1 + Math.sin(i / 23) * 0.0015) })));
      timer = setInterval(() => {
        const t = secs();
        for (const c of Object.keys(price)) price[c] *= 1 + (Math.random() - 0.5) * 0.0006;
        if (coin === "ALL") for (const c of Object.keys(price)) event("tick", { coin: c, time: t, value: price[c] });
        else event("tick", { time: t, value: price[coin] });
      }, 1000);
      signal.addEventListener("abort", () => { clearInterval(timer); try { out.close(); } catch { /* closed */ } }, { once: true });
    },
    cancel() { clearInterval(timer); },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/** The money screens' reads, or null when the path isn't one of theirs. */
function money(p: string, method: string, q: URLSearchParams): Res | null {
  if (p === "/api/me") return ok({ account: { trading: TRADING, wallet: WALLET, ready: true }, label: "you@example.com", builder: null, agents: true, experimental });
  if (p === "/api/balance") return ok({ balance6: "250000000" });
  if (p === "/api/moves" && method === "GET") {
    if (q.has("requestId")) return ok({ move: null });
    const filter = q.get("history");
    if (!filter) return ok({ moves });
    const search = q.get("q")?.toLowerCase() ?? "";
    return ok({ moves: moves.filter((m) =>
      (filter === "all" || (filter === "pending" ? ["running", "waiting"].includes(m.status) : m.status === filter))
      && JSON.stringify(m).toLowerCase().includes(search)), next: null });
  }
  const move = p.match(/^\/api\/moves\/([^/]+)$/);
  if (move && method === "GET") {
    const m = moves.find((x) => x.id === move[1]);
    return m ? ok({ move: m }) : no("That move isn't here.", 404);
  }
  if (p === "/api/oc") {
    const held = [{ s: SPOT[0], amount: "1240000000", n: 1.24 }, { s: SPOT[3], amount: "295000000", n: 295 }];
    return ok({ opened: true, evm: null, sol: WALLET, usd6: "250000000", holdings: held.map((h) => ({ token: h.s.token, amount: h.amount, price: h.s.price, usd: Math.round(h.n * h.s.price * 100) / 100 })) });
  }
  if (p === "/api/oc/tokens") {
    const query = (q.get("q") ?? "").trim().toLowerCase();
    if (query) return ok({ hits: SPOT.filter((s) => `${s.token.symbol} ${s.token.name}`.toLowerCase().includes(query)).map((s) => ({ ...s.token, market: market(s) })) });
    return ok({ popular: SPOT.map((s) => ({ token: s.token, market: market(s) })) });
  }
  if (p === "/api/oc/token") {
    const s = spotOf(q.get("chain"), q.get("address"));
    return s ? ok({ listing: { token: s.token, market: market(s) } }) : no("That token isn't on the stand-in server.", 404);
  }
  if (p === "/api/oc/chart") {
    const s = spotOf(q.get("chain"), q.get("address"));
    if (!s) return no("That token isn't on the stand-in server.", 404);
    // The stand-in has one stretch of each range: nothing earlier.
    return ok({ candles: q.get("before") ? [] : candles(s.price, s.token.symbol, q.get("range") ?? "1d") });
  }
  if (p === "/api/pm/account") return ok({ phase: "ready", error: null, wallet: PM_WALLET, signer: TRADING, pusd6: "31200000", free6: "31200000" });
  if (p === "/api/pm/orders" && method === "GET") return ok({ orders: [] });
  if (p === "/api/pm/feed") {
    const view = q.get("view");
    if (view === "home") return ok(FEED);
    if (view === "fees") return ok({ takerBps: 0, makerBps: 0 });
    if (view === "search") {
      // Its own made-up events whose title holds a word typed.
      const words = (q.get("q") ?? "").toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
      const events = [...FEED.hot, ...FEED.trending]
        .filter((e) => words.some((w) => e.title.toLowerCase().includes(w)))
        .map((e) => ({ id: e.slug, slug: e.slug, title: e.title, image: e.image, volume: e.volume, endDate: e.endDate, outcome: e.outcomes[0] ?? null }));
      return ok({ events });
    }
    return no("The stand-in server has no live windows.", 404);
  }
  if (p === "/api/dv" || p === "/api/dv/history") return ok({ opened: false });
  if (p === "/api/hl/unified") return ok({ mode: "unifiedAccount" });
  if (p === "/api/hl/agent" || p === "/api/hl/builder") return no("The stand-in server doesn't trade. Nothing here is real.", 409);
  return null;
}

export async function mockRequest(path: string, method: string, body: unknown, token: string | null = null): Promise<Res> {
  await new Promise((r) => setTimeout(r, 120));
  const url = new URL(path, "https://mock.local");
  const p = url.pathname;
  const b = (body ?? {}) as Record<string, unknown>;

  if (p === "/api/desktop/link" && method === "POST") {
    link = { start: Date.now(), device: randomUUID(), secret: randomUUID() };
    const code = "MOCK-" + Math.random().toString(36).slice(2, 6).toUpperCase();
    return ok({ code, device: link.device, secret: link.secret, url: `https://app.chance.cc/connect?code=${code}`, expiresAt: Date.now() + 10 * 60_000, every: 2 } satisfies LinkStart, 201);
  }
  if (p === "/api/desktop/link/poll") {
    if (!link || b.device !== link.device || b.secret !== link.secret) return no("That sign-in ran out. Start again.", 410);
    if (Date.now() - link.start < 5_000) return ok({ status: "pending" } satisfies LinkPoll);
    const t = `cbk_mock_${randomUUID()}`;
    devices.set(link.device, t);
    link = null;
    // As on Brokerage: a computer connected, the agents think on its AI while it's on, credits standing in.
    if (!aiSource.own) Object.assign(aiSource, { own: true, fallback: "credits" });
    return ok({ status: "ready", token: t, account: { label: "you@example.com", wallet: "7Xb9qkLmP3vRt8sWzN2cY4dHf6JgA1eKuQ5oTiBnCx2E" } } satisfies LinkPoll);
  }
  if (!token && publicMarketRead(path, method, body)) return money(p, method, url.searchParams) ?? no("Unknown market.", 404);
  if (!token || !token.startsWith("cbk_") || revoked.has(token)) return no("This computer was disconnected from your account. Connect it again.", 401, "device");
  const device = p.match(/^\/api\/desktop\/devices\/([^/]+)$/);
  if (device && method === "DELETE") {
    if (devices.get(device[1]) !== token) return no("That computer isn't connected.", 404);
    revoked.add(token);
    devices.delete(device[1]);
    return ok({ ok: true });
  }
  if (p === "/api/desktop/me") return ok({ account: { label: "you@example.com", wallet: "7Xb9qkLmP3vRt8sWzN2cY4dHf6JgA1eKuQ5oTiBnCx2E", trading: "0x5A3c9e1B7d2F40a8C6e91b3D4f7a2E8c0B1d9F63" }, hosting: { active: false }, balance6: "250000000", aiSource });
  if (p === "/api/me" && method === "PATCH") {
    if (typeof b.experimental !== "boolean") return no("Say whether experimental features are on.", 400);
    experimental = b.experimental;
    return ok({ experimental });
  }
  const cash = money(p, method, url.searchParams);
  if (cash) return cash;
  if (p === "/api/profile/available" && method === "GET") return ok({ available: available(url.searchParams.get("username") ?? "") });
  if (p === "/api/profile" && method === "PATCH") {
    if (typeof b.username === "string" && !available(b.username)) return no("Choose a different username.", 409);
    return profileView(b);
  }
  if (p === "/api/profile" && method === "GET") return profileView();
  if (p === "/api/harness/agents" && method === "GET") return ok({ agents: agents.map(withChats), rooms: [], credits: CREDITS, hosting: { active: false, periodEnd: null, renew: false, paying: null, price: 19 }, improve: { waiting: improve.candidates.length, learned: improve.lessons.length } });
  if (p === "/api/harness/rooms" && method === "GET") return ok({ rooms: [] });
  // Where the agents think: the stand-in keeps the choice for the run; no web chat ever asks this computer for a turn.
  if (p === "/api/harness/ai-source" && method === "GET") return ok({ ...aiSource, computer: true });
  if (p === "/api/harness/ai-source" && method === "PATCH") {
    if (typeof b.own === "boolean") aiSource.own = b.own;
    if (b.fallback === "ask" || b.fallback === "credits") aiSource.fallback = b.fallback;
    return ok({ ...aiSource, computer: true });
  }
  // The runner: the next turn a web chat asks of this computer (one asked again after the owner wrote, else none), and
  // what it says: a turn over, and what it holds for the web now.
  if (p === "/api/desktop/runner" && method === "GET") {
    const job = mockHooks.jobs.shift();
    if (job) taken.set(job.id, { job, at: Date.now() });
    return ok(job ? { job } : {});
  }
  if (p === "/api/desktop/runner" && method === "POST") {
    if (Array.isArray(b.waits)) mockHooks.waits = b.waits as HeldWait[];
    if (typeof b.job === "string") {
      // The owner wrote in that chat while this computer was on it, and it still owes them a reply: asked again.
      const was = taken.get(b.job);
      taken.delete(b.job);
      const t = was && "agentId" in was.job.target ? was.job.target : null;
      const list = t ? chats.get(t.agentId) ?? [] : [];
      const last = list[list.length - 1];
      if (t && was && last?.role === "user" && !mirrored.has(last.id) && list.some((m) => m.role === "user" && !m.from && m.at > was.at)) {
        mockHooks.jobs.push({ id: randomUUID(), target: t });
      }
    }
    return ok({ ok: true });
  }
  // The account's connectors: one signed in, and the services to add (nothing here signs in for real).
  if (p === "/api/harness/connectors" && method === "GET") return ok({
    connectors: [{ id: "4f1c2a9e-0000-4000-8000-00000000c0b1", name: "Robinhood", host: "agent.robinhood.com", keyed: true, trust: "ask", tools: [{ name: "get_accounts", description: "", readOnly: true }, { name: "place_order", description: "", readOnly: false }], checkedAt: Date.now(), error: null, from: "robinhood", status: "ready" }],
    catalog: [
      { id: "robinhood", name: "Robinhood", line: "Read your accounts, trade in the one you fund for agents" },
      { id: "coinmarketcap", name: "CoinMarketCap", line: "Coin prices, market caps, the whole market and its mood" },
    ],
    more: "/connectors",
  });
  if (p === "/api/harness/connectors" && method === "POST") return no("The stand-in server doesn't sign in to services. Nothing here is real.", 409);
  if (p === "/api/harness/credits" && method === "GET") {
    const days = Number(url.searchParams.get("usage"));
    if (!days) return ok({ credits: CREDITS });
    // What the Stars paid for: made up, a share for each of the first two agents, and a little most days.
    const items = agents.slice(0, 2).map((a, i) => ({ on: a.id, usd: (i ? 0.58 : 1.72) * (days / 30), name: a.name, look: a.look }));
    const total = items.reduce((t, x) => t + x.usd, 0);
    const weights = Array.from({ length: days }, (_, i) => [0, 2, 5, 1, 3, 0, 4][i % 7]);
    const sum = weights.reduce((t, w) => t + w, 0) || 1;
    const perDay = weights.map((w, i) => ({ day: new Date(Date.now() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10), usd: (total * w) / sum }));
    return ok({ credits: CREDITS, usage: { days, total, items, perDay } });
  }
  if (p === "/api/harness/ai-model" && method === "GET") return ok({ model, models: MODELS, free: "z-ai/glm-5.3", bought: false });
  if (p === "/api/harness/ai-model" && method === "PATCH") {
    if (typeof b.model !== "string" || !MODELS.some((m) => m.id === b.model)) return no("The stand-in knows only the models it lists.", 400);
    model = b.model;
    return ok({ model, models: MODELS, free: "z-ai/glm-5.3", bought: false });
  }
  if (p === "/api/harness/credits" && method === "POST") return no("The stand-in server doesn't take payments. Nothing here is real.", 409);
  // A computer's team carried in at sign-in: the starters join the account's, the rest join the team.
  if (p === "/api/desktop/claim" && method === "POST") {
    const map: Record<string, string> = {};
    let chatsIn = 0;
    for (const x of (Array.isArray(b.agents) ? b.agents : []) as { id: string; starter?: string; name: string; title: string; look: string; instructions: string }[]) {
      const mine = x.starter ? agents.find((a) => a.starter === x.starter) : make({ name: x.name, title: x.title, look: x.look as AgentView["look"], instructions: x.instructions });
      if (mine) map[x.id] = mine.id;
    }
    for (const t of (Array.isArray(b.threads) ? b.threads : []) as { agentId: string; messages: { role: "user" | "assistant"; text: string; at: number }[] }[]) {
      const id = map[t.agentId];
      if (!id || !t.messages?.length) continue;
      chats.set(id, [...(chats.get(id) ?? []), ...t.messages.map((m, i) => ({ id: `carried-${Date.now()}-${i}`, role: m.role, text: m.text, at: m.at }))]);
      chatsIn++;
    }
    return ok({ agents: map, chats: chatsIn, rooms: 0 });
  }
  if (p === "/api/harness/agents" && method === "POST") return ok({ agent: make((b.draft ?? {}) as Partial<AgentView>) }, 201);
  if (p === "/api/harness/skills") return ok({ skills: SKILLS });
  if (p === "/api/harness/hosting") return ok({ hosting: { active: false, periodEnd: null, renew: false, paying: null, price: 19 } });
  if (p === "/api/harness/market" && method === "GET") return ok({ listings, mine: [], categories: ["Research", "Trading", "Predictions", "Portfolio", "News", "Other"] });
  const install = p.match(/^\/api\/harness\/market\/([^/]+)\/install$/);
  if (install && method === "POST") {
    const l = listings.find((x) => x.id === install[1]);
    if (!l) return no("That listing is gone.", 404);
    return ok({ agent: make({ name: l.name, title: l.title, look: l.look, instructions: l.instructions }) }, 201);
  }
  if (p === "/api/harness/suggest") {
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const all = [
      { kind: "perp", label: "BTC", sub: "Perp · $91,240 · +1.8%", insert: "@BTC", logo: null, coin: "BTC" },
      { kind: "perp", label: "ETH", sub: "Perp · $3,012.4 · +2.4%", insert: "@ETH", logo: null, coin: "ETH" },
      { kind: "perp", label: "HYPE", sub: "Perp · $38.21 · -0.6%", insert: "@HYPE", logo: null, coin: "HYPE" },
      { kind: "stock", label: "NVDA", sub: "Stock perp · $151.4 · +1.2%", insert: "@NVDA", logo: null, coin: "xyz:NVDA" },
      { kind: "prediction", label: "Fed Decision in December?", sub: "Prediction · ends Dec 10", insert: '@"Fed Decision in December?"', logo: null },
    ];
    return ok({ markets: all.filter((m) => !q || m.label.toLowerCase().includes(q)) });
  }
  if (p === "/api/improve" && method === "GET") return ok(improve);
  if (p === "/api/improve" && method === "POST") {
    if (b.settings && typeof b.settings === "object") {
      improve.settings = { ...improve.settings!, ...(b.settings as Partial<NonNullable<ImproveView["settings"]>>) };
      return ok(improve);
    }
    if (b.look !== true) return no("Look, or change the options.");
    if (improve.looksLeft <= 0) return no("That's today's looks. More tomorrow.", 429);
    improve.looksLeft -= 1;
    const id = typeof b.agentId === "string" ? b.agentId : "a-chief";
    improve.looks = [{ at: Date.now(), agentId: id, agent: who(id), routine: false, asked: true, outcome: "no-lesson" }, ...(improve.looks ?? [])];
    return ok({ ...improve, found: 0, looked: 1 });
  }
  /** Where a lesson now belongs. */
  const place = (l: LessonView) => {
    improve.candidates = improve.candidates.filter((x) => x.id !== l.id);
    improve.lessons = improve.lessons.filter((x) => x.id !== l.id);
    improve.past = (improve.past ?? []).filter((x) => x.id !== l.id);
    if (l.status === "candidate") improve.candidates.unshift(l);
    if (l.status === "approved") improve.lessons.unshift(l);
    if (l.status === "rejected" || l.status === "retired") improve.past.unshift(l);
  };
  if (p === "/api/improve/bulk" && method === "POST") {
    const ids = Array.isArray(b.ids) ? (b.ids as string[]) : [];
    let done = 0;
    for (const l of [...improve.candidates]) {
      if (!ids.includes(l.id)) continue;
      l.status = b.action === "approve" ? "approved" : "rejected";
      l.reviewedAt = Date.now();
      place(l);
      done++;
    }
    return ok({ ...improve, done });
  }
  const one = p.match(/^\/api\/improve\/([^/]+)$/);
  const findLesson = (id: string) => [...improve.candidates, ...improve.lessons, ...(improve.past ?? [])].find((x) => x.id === id);
  if (one && method === "GET") {
    const l = findLesson(one[1]);
    return l ? ok(lessonDetail(l, url.searchParams.get("agent"))) : no("That lesson is gone.", 404);
  }
  if (one && method === "POST") {
    const l = findLesson(one[1]);
    if (!l) return no("That lesson is gone.", 404);
    const action = String(b.action);
    const text = typeof b.text === "string" ? b.text.trim() : "";
    if (text && (text.length < 12 || text.length > 300)) return no("A lesson is 12 to 300 characters.");
    if ((action === "approve" || action === "reject") && l.status !== "candidate") return no("That one was already answered.", 409);
    if (action === "retire" && l.status !== "approved") return no("Only a lesson your agents know can be retired.", 409);
    if (!["approve", "reject", "retire", "edit", "restore", "delete", "scope"].includes(action)) return no("Approve, reject, retire, restore, move, edit or delete.");
    if (action === "delete") {
      improve.candidates = improve.candidates.filter((x) => x.id !== l.id);
      improve.lessons = improve.lessons.filter((x) => x.id !== l.id);
      improve.past = (improve.past ?? []).filter((x) => x.id !== l.id);
      return ok({ deleted: true, id: l.id });
    }
    if (action === "scope") {
      const to = typeof b.agentId === "string" ? b.agentId : null;
      l.agentId = to;
      l.agent = who(to);
      return ok({ lesson: l });
    }
    if (text) l.text = text;
    if (action === "restore") l.status = l.status === "rejected" ? "candidate" : "approved";
    else if (action !== "edit") l.status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "retired";
    if (action !== "edit") {
      l.reviewedAt = l.status === "candidate" ? null : Date.now();
      place(l);
    }
    return ok({ lesson: l });
  }

  const m = p.match(/^\/api\/(harness|desktop)\/agents\/([^/]+)(?:\/(.+))?$/);
  if (m) {
    const a = find(m[2]);
    if (!a) return no("That agent isn't on your team.", 404);
    const rest = m[3] ?? "";
    if (m[1] === "harness" && !rest && method === "GET") {
      const messages = chats.get(a.id) ?? [];
      const last = messages[messages.length - 1];
      // A step owed: the owner's last words, or a step whose calls have all come back (a yes given since). Never
      // after a turn the desktop wrote in: it ran there.
      const answered = last?.role === "assistant" && !!last.calls?.length && last.calls.every((c) => c.state !== "pending" && c.state !== "running");
      const needsStep = welcome.has(a.id) || (!!last && !mirrored.has(last.id) && (last.role === "user" || answered));
      return ok({ agent: withChats(a), chat: { id: a.threadId, messages, readAt: Date.now(), needsStep } });
    }
    // The owner's answer to a call a step on the web left waiting: it runs (or doesn't), as the server's would.
    const answering = m[1] === "harness" && method === "POST" ? rest.match(/^calls\/([^/]+)$/) : null;
    if (answering) {
      const id = decodeURIComponent(answering[1]);
      const list = chats.get(a.id) ?? [];
      const msg = [...list].reverse().find((x) => x.calls?.some((c) => c.id === id));
      const c = msg?.calls?.find((x) => x.id === id);
      if (!msg || !c) return no("That's no longer waiting.", 404);
      if (c.state !== "pending") return ok({ call: c, next: false });
      const run = pendingArgs.get(id);
      const ran = b.approve === true && run ? call(a, run.name, run.args, true) : null;
      const out: CallView = c.name === "ask_user"
        ? (typeof b.reply === "string" && b.reply.trim() ? { ...c, state: "done", result: `The owner answered: ${b.reply.trim()}` } : { ...c, state: "denied", result: "The owner skipped the question." })
        : ran ? { ...c, state: ran.state === "done" ? "done" : "refused", result: "result" in ran ? ran.result : null }
        : { ...c, state: "denied", result: "The owner said no." };
      const next = list.map((x) => (x === msg ? { ...x, calls: x.calls!.map((k) => (k.id === id ? out : k)) } : x));
      chats.set(a.id, next);
      return ok({ call: out, next: !next.some((x) => x.calls?.some((k) => k.state === "pending")) });
    }
    if (m[1] === "harness" && !rest && method === "PATCH") { Object.assign(a, b, { updatedAt: Date.now() }); return ok({ agent: a }); }
    if (m[1] === "harness" && !rest && method === "DELETE") { agents.splice(agents.indexOf(a), 1); return ok({ ok: true }); }
    if (m[1] === "harness" && rest === "chat") {
      if (b.action === "fresh") { chats.set(a.id, []); a.last = null; return ok({ agent: a, chat: { id: a.threadId, messages: [], readAt: Date.now(), needsStep: false } }); }
      return ok({ ok: true });
    }
    if (m[1] === "desktop" && rest === "run") {
      if (url.searchParams.get("routine") && !a.routines.some((r) => r.id === url.searchParams.get("routine"))) return no("That routine isn't this agent's.", 404);
      return ok({ system: `You are ${a.name}, ${a.title}, on the owner's Chance desk (a stand-in server: nothing here is real).\n${a.instructions}\nReply in short Markdown. Read balances fresh with get_balances whenever money comes up.`, tools: TOOLS, revision: `mock-${a.updatedAt}` } satisfies RunSpec);
    }
    if (m[1] === "desktop" && rest === "call") return ok(call(a, String(b.name), (b.args ?? {}) as Record<string, unknown>, b.approved === true));
    if (m[1] === "desktop" && rest === "turn") { mirror(a, b as unknown as TurnBody); return ok({ ok: true }); }
  }
  return no(`The stand-in server doesn't know ${method} ${p}.`, 404);
}
