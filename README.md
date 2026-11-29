<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-white.png">
    <img src="docs/brand/logo-black.png" alt="Chance" width="220">
  </picture>
</p>

<h1 align="center">Brokerage for Mac and Windows</h1>

<p align="center">
  A team of AI agents for your money. They dig into markets, trade with you,<br>
  and ask before anything moves. They think with the AI plan you already pay for.
</p>

<p align="center">
  <a href="https://brokerage.chance.cc/api/desktop/download/mac"><b>Download for Mac</b></a>
  &nbsp;·&nbsp; Windows coming soon<br>
  <sub>Apple silicon and Intel, macOS 13 or later</sub>
</p>

<p align="center">
  <img src="docs/screenshots/agents.png" alt="Trader checks what's free for Strategist, then asks for a yes before moving $25 into Predictions" width="900">
</p>

## What it does

- **A team that works for you.** Chief runs your desk, Scout researches, Trader places trades and Strategist turns a view into a set of trades. Make your own, or put a few in one room.
- **Your AI, not credits.** Agents run on Claude Code, Codex, Grok or Kimi, signed in with your own account.
- **Every market in one place.** Perps, predictions, options and spot, with the same balance, agents and chats as on the web.
- **Nothing moves without you.** Agents ask for your yes before a trade or a transfer, inside limits you set for each one.
- **Your own tools.** Connect Coinbase, Robinhood, CoinGecko, CoinMarketCap or any MCP server, and watch agents research in a browser you can stop.

<p align="center">
  <img src="docs/screenshots/perps.png" alt="Perps: Bitcoin's chart, its order book and a long or short ticket" width="49%">
  <img src="docs/screenshots/ai.png" alt="Picking the AI your agents run on: Codex, Kimi, Claude or Grok" width="49%">
</p>

## Build it yourself

On a Mac with [Node.js 22](https://nodejs.org) and [Bun](https://bun.sh):

```bash
git clone https://github.com/chance-markets/brokerage-desktop.git
cd brokerage-desktop
bun install --frozen-lockfile
bun run dev
```

That opens the app. `bun run dist:mac` makes your own copy of it in `release/`.

## Privacy

The app sends usage data (pages and clicks, never your money or chats) so we can see what gets used. Turn it off in
Settings, under Privacy. Running it from source with `bun run dev` sends nothing.

Found a security problem? See [SECURITY.md](SECURITY.md).

## License

Free to use, change and share for personal and other noncommercial purposes, under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md). Anything commercial needs Chance's permission first. The Chance
name, logo and characters aren't covered by the license.
