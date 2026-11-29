/**
 * Connectors anyone can add with one press: makers' own remote MCP servers. Each is named in its maker's docs and
 * answers at its address (an OAuth 401 that points at its sign-in, or a 405 that takes POST):
 *
 *   Coinbase             docs.cdp.coinbase.com (Coinbase for Agents)      401, OAuth at login.coinbase.com (this computer
 *                                                                         only: an app that registers itself may return
 *                                                                         only to 127.0.0.1, never to the site)
 *   Robinhood            robinhood.com support (external agents)          405 POST only, OAuth
 *   CoinGecko            docs.coingecko.com (MCP server, free keyless)    405 POST only, no sign-in (this computer only)
 *   CoinMarketCap        coinmarketcap.com (AI agent hub, MCP)            OAuth at mcp.coinmarketcap.com
 *
 * Anything else goes in as a server of the person's own. Each mark is the maker's own published icon, in
 * src/renderer/public/marks; a service without one shows its letter.
 */
import type { CatalogEntry } from "@shared/ipc";

export const CATALOG: readonly CatalogEntry[] = [
  { id: "coinbase", name: "Coinbase", line: "See your portfolios and trade crypto", url: "https://agents.coinbase.com/mcp", auth: "oauth", mark: "coinbase.webp" },
  { id: "robinhood", name: "Robinhood", line: "Read your accounts, trade in the one you fund for agents", url: "https://agent.robinhood.com/mcp/trading", auth: "oauth", mark: "robinhood.webp" },
  { id: "coingecko", name: "CoinGecko", line: "Look up crypto prices and markets, no account needed", url: "https://mcp.api.coingecko.com/mcp", auth: "none", mark: "coingecko.webp" },
  { id: "coinmarketcap", name: "CoinMarketCap", line: "Coin prices, market caps, the whole market and its mood", url: "https://mcp.coinmarketcap.com/mcp", auth: "oauth", mark: "coinmarketcap.webp" },
];

export const catalogEntry = (id: string): CatalogEntry | null => CATALOG.find((c) => c.id === id) ?? null;
