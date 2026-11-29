/**
 * Ready-made agents to start from when making one: each a look, a name, its line, what it should do (its
 * instructions, in the owner's words) and its rules. Picking one fills the form; anything can be changed before it's
 * made. Research ones can't trade.
 */
import type { Access, Limits, Look } from "@/harness/types";
import type { AppId } from "@/lib/harness";

export interface Template {
  id: string;
  name: string;
  title: string;
  look: Look;
  instructions: string;
  access: Record<AppId, Access>;
  limits: Limits;
  skills: string[];
}

const ALL: AppId[] = ["perps", "predictions", "options", "spot", "wallet"];
const only = (open: Partial<Record<AppId, Access>>): Record<AppId, Access> =>
  Object.fromEntries(ALL.map((a) => [a, open[a] ?? "none"])) as Record<AppId, Access>;
const RESEARCH = only({});
const ASK_ALL = only({ perps: "ask", predictions: "ask", options: "ask", spot: "ask", wallet: "ask" });
const LIMITS: Limits = { perTrade: 100, perDay: 500 };

export const TEMPLATES: Template[] = [
  {
    id: "dips",
    name: "Dip Hunter",
    title: "Finds the day's biggest falls",
    look: "tangerine",
    instructions: "Find the coins and stocks that fell the most on Hyperliquid today. For each one, tell me whether it looks like a bounce or a slide, with the price, funding and volume behind it.",
    access: RESEARCH, limits: LIMITS, skills: [],
  },
  {
    id: "brief",
    name: "Morning Brief",
    title: "Your markets on one screen",
    look: "sky",
    instructions: "Tell me what moved overnight in what I hold and trade, what changed on Polymarket, and one thing to watch today. On a quiet day, say it in one line.",
    access: RESEARCH, limits: LIMITS, skills: [],
  },
  {
    id: "basket",
    name: "Basket Builder",
    title: "Turns a view into trades",
    look: "lilac",
    instructions: "When I share a view, like a company falling or a theme taking off, find the markets that express it across Perps, Spot, Predictions and Options. Propose a small long and short basket with the dollars for each leg, and place nothing until I say yes.",
    access: ASK_ALL, limits: LIMITS, skills: [],
  },
  {
    id: "odds",
    name: "Odds Watcher",
    title: "Keeps up with Polymarket",
    look: "bubblegum",
    instructions: "Follow the prediction markets I care about on Polymarket. Tell me the odds now, what moved them, and the evidence on each side.",
    access: RESEARCH, limits: LIMITS, skills: [],
  },
  {
    id: "funding",
    name: "Funding Watcher",
    title: "Spots crowded trades",
    look: "cyan",
    instructions: "Look across Hyperliquid for markets where funding is unusually high or low. Tell me which side is crowded and what it costs to hold a position there.",
    access: RESEARCH, limits: LIMITS, skills: [],
  },
  {
    id: "tokens",
    name: "Token Checker",
    title: "Checks a token before you buy",
    look: "lime",
    instructions: "Check the Solana tokens I name, or the ones moving today: what each one is, its price, liquidity and volume, and any red flags, before I buy.",
    access: RESEARCH, limits: LIMITS, skills: [],
  },
  {
    id: "options",
    name: "Options Coach",
    title: "Explains options in plain words",
    look: "jade",
    instructions: "Help me use options on Derive. Read the chain, tell me what a call or a put would cost and pay at a few prices, and suggest protection for what I hold. Ask me before any trade.",
    access: only({ options: "ask" }), limits: LIMITS, skills: [],
  },
  {
    id: "swing",
    name: "Swing Trader",
    title: "Trades small, always with a stop",
    look: "peach",
    instructions: "Trade BTC, ETH and SOL perps in small sizes when a move confirms, and always set a stop loss. Tell me the plan before each trade and stay inside my limits.",
    access: only({ perps: "ask" }), limits: { perTrade: 50, perDay: 200 }, skills: [],
  },
];
