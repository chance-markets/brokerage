<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-white.png">
    <img src="docs/brand/logo-black.png" alt="Chance" width="220">
  </picture>
</p>

<h1 align="center">Brokerage for Mac and Windows</h1>

<p align="center">
  A team of AI agents for your money. They dig into markets, trade with you,<br>
  and follow the permissions you set. They can use the AI plan you already pay for.
</p>

<p align="center">
  <a href="https://app.chance.cc/api/desktop/download/mac"><b>Download for Mac</b></a>
  &nbsp;·&nbsp; Windows coming soon<br>
  <sub>Apple silicon and Intel, macOS 13 or later</sub>
</p>

<p align="center">
  <img src="docs/screenshots/agents.png" alt="Trader checks what's free for Strategist, then asks for a yes before moving $25 into Predictions" width="900">
</p>

## What it does

- **A team that works for you.** Chief runs your desk, Scout researches, Trader places trades and Strategist turns a view into a set of trades. Make your own, or put a few in one room.
- **Use your AI plan.** Connect Claude Code, Codex, Grok or Kimi with your own account.
- **Explore before you sign in.** Browse Perps, Predictions, Options and Spot. Link an account to see your balance, search your history and trade.
- **Choose what agents can do.** Ask first requires approval. Full access allows eligible trades to run automatically. Sends out of your Brokerage account always require approval. You can set dollar limits per agent.
- **Your own tools.** Connect Coinbase, Robinhood, CoinGecko, CoinMarketCap or any MCP server, and watch agents research in a browser you can stop.

<p align="center">
  <img src="docs/screenshots/perps.png" alt="Perps: Bitcoin's chart, its order book and a long or short ticket" width="49%">
  <img src="docs/screenshots/ai.png" alt="Picking the AI your agents run on: Codex, Kimi, Claude or Grok" width="49%">
</p>

## Build it yourself

On a Mac with [Node.js 22](https://nodejs.org) and [Bun](https://bun.sh):

```bash
git clone https://github.com/chance-markets/brokerage.git
cd brokerage
bun install --frozen-lockfile
bun run dev
```

That opens the app. `bun run dist:mac` makes your own copy of it in `release/`.

## Connecting your account

Approve the link in your browser. A linked computer can trade and move money from your account.
Revoke a lost device in Settings. Local custom agents keep their limits and access restrictions when
imported. Enable Full access after signing in if you want an agent to trade on its own.

If an import is interrupted, the local team stays on the computer. Reopen the app with the same account
to retry. If the team or rooms are full, free space in the account first.

## Development checks

```bash
bun run typecheck
bun run test
bun run build
```

## Privacy

By default, the installed app sends usage events to PostHog, including pages viewed, clicks and features used.
When you sign in, the app associates these events with your account ID. Session recording is disabled.

To turn off analytics on this computer, choose **Settings → General → Usage data → Don't share**.
Development builds started with `bun run dev` have analytics disabled.

Found a security problem? See [SECURITY.md](SECURITY.md).

## License

Free to use, change and share for personal and other noncommercial purposes, under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md). Anything commercial needs Chance's permission first. The Chance
name, logo and characters aren't covered by the license.
