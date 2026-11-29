/**
 * The research every agent reads for free: market data, US companies' filings and public web pages, from public
 * sources that need no key and cost nothing to call. Anything more (web search, macro data, coin market caps, deeper
 * company data) is the owner's own research service, connected with their own account (Connectors). An agent carries
 * every source unless its owner picks a few (Agent.research). Plain data, shared by the web and the desktop app.
 */

export interface ResearchSource {
  id: string;
  /** What the owner picks it by. */
  name: string;
  /** Where its data comes from. */
  by: string;
  /** One line on what it answers. */
  line: string;
  /** The agent tools it brings. */
  tools: readonly string[];
}

export const RESEARCH_SOURCES = [
  {
    id: "markets",
    name: "Market data",
    by: "Hyperliquid and DexScreener",
    line: "Price bars and funding history for perps, and every DEX pair of a token: price, liquidity, volume and age.",
    tools: ["get_perps_candles", "get_perps_funding", "search_dex_pairs", "get_dex_token"],
  },
  {
    id: "filings",
    name: "Company filings",
    by: "SEC EDGAR",
    line: "US-listed companies' filings, and the revenue, profit, earnings per share and cash they report.",
    tools: ["get_company_filings", "get_company_financials"],
  },
  {
    id: "web",
    name: "Web pages",
    by: "Each page's own site",
    line: "Read any public page: an article, a filing, a project's docs, a feed.",
    tools: ["read_page"],
  },
] as const satisfies readonly ResearchSource[];

export type ResearchSourceId = (typeof RESEARCH_SOURCES)[number]["id"];
export const RESEARCH_IDS: readonly ResearchSourceId[] = RESEARCH_SOURCES.map((s) => s.id);
export const isResearchSource = (v: unknown): v is ResearchSourceId => typeof v === "string" && (RESEARCH_IDS as readonly string[]).includes(v);

const BY_TOOL = new Map<string, ResearchSource>(RESEARCH_SOURCES.flatMap((s) => s.tools.map((t) => [t, s] as const)));

/** The source a research tool belongs to; null for every other tool. */
export const sourceOfTool = (tool: string): ResearchSource | null => BY_TOOL.get(tool) ?? null;

/** Whether an agent carries a source: all of them unless it names a subset. */
export const carriesSource = (research: readonly string[] | undefined, id: string): boolean => research === undefined || research.includes(id);

/** Whether an agent may use a tool as far as research goes: any tool outside research, and those of its sources. */
export function mayResearch(research: readonly string[] | undefined, tool: string): boolean {
  const s = sourceOfTool(tool);
  return !s || carriesSource(research, s.id);
}

/** Every research tool: none costs anything to call, so a visitor trying the agents may use them too. */
export const FREE_RESEARCH_TOOLS: readonly string[] = RESEARCH_SOURCES.flatMap((s) => s.tools);

/** The sources an agent picked that still exist (a source can be retired). */
export const knownResearch = (research: readonly string[] | undefined | null): ResearchSourceId[] | null =>
  research ? RESEARCH_IDS.filter((id) => research.includes(id)) : null;

/** A subset as the owner sent it, the known ids only, in the list's order; null means all of them. */
export function readResearch(v: unknown): ResearchSourceId[] | null | undefined {
  if (v === null) return null;
  if (!Array.isArray(v)) return undefined;
  return RESEARCH_IDS.filter((id) => v.includes(id));
}
