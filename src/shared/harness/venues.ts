/**
 * Where an agent trades each kind of market, in order: Brokerage's own app, or a connector the agent may use (a
 * Coinbase, a Robinhood, a server of the owner's own). The first that lists the market trades it; the next only when
 * it doesn't. With nothing set, a kind of market goes to Brokerage's own app.
 */
import type { VenueCategory, Venues } from "./types";

export type { VenueCategory, Venues };

/** Brokerage's own app, in a venue list. */
export const BROKERAGE = "brokerage";

/** The kinds of market, in the order the settings list them, each with what Brokerage's own app for it is called. */
export const VENUE_CATEGORIES: readonly { id: VenueCategory; name: string; brokerage: string }[] = [
  { id: "perps", name: "Perps", brokerage: "Brokerage Perps" },
  { id: "spot", name: "Spot", brokerage: "Brokerage Spot" },
  { id: "stocks", name: "Stocks", brokerage: "Brokerage stock perps" },
  { id: "predictions", name: "Predictions", brokerage: "Brokerage Predictions" },
];

/**
 * What each catalog service can trade. A service missing here (a server of the owner's own) can go in any list; a
 * data service (search, market data) trades nothing.
 */
const SERVES: Record<string, readonly VenueCategory[]> = {
  coinbase: ["spot", "perps"],
  robinhood: ["stocks", "spot"],
  coingecko: [],
  coinmarketcap: [],
};

/** The kinds of market a known service trades (none for a data service); null for a service we don't know. */
export const tradesOf = (maker: string | null | undefined): readonly VenueCategory[] | null => (maker && maker in SERVES ? SERVES[maker] : null);

/** Whether a connector (by the catalog service it is, if any) can trade this kind of market. */
export const serves = (from: string | null | undefined, cat: VenueCategory): boolean => (from && from in SERVES ? SERVES[from].includes(cat) : true);

/** An agent's order for one kind of market: Brokerage's own app alone unless it was set. */
export const orderOf = (venues: Venues | undefined, cat: VenueCategory): string[] => (venues?.[cat]?.length ? venues[cat]! : [BROKERAGE]);

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Venues as sent: known kinds only, each a list of up to six distinct ids (Brokerage's own, or a connector's). */
export function readVenues(v: unknown): Venues | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Venues = {};
  for (const { id } of VENUE_CATEGORIES) {
    const list = (v as Record<string, unknown>)[id];
    if (list === undefined) continue;
    if (!Array.isArray(list)) return null;
    const ids = [...new Set(list.filter((x): x is string => typeof x === "string" && ID.test(x)))].slice(0, 6);
    if (ids.length) out[id] = ids;
  }
  return out;
}
