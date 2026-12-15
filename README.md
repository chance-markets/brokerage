<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-white.png">
    <img src="docs/brand/logo-black.png" alt="Chance" width="220">
  </picture>
</p>

<h1 align="center">Chance Brokerage for Mac</h1>

<p align="center">
  A team of AI agents for your money. They dig into markets, trade with you,<br>
  and follow the permissions you set. They can use the AI plan you already pay for.
</p>

<p align="center">
  <a href="https://app.chance.cc/api/desktop/download/mac">Download for Mac</a><br>
  <sub>Apple silicon and Intel · macOS 13 or later</sub>
</p>

<p align="center">
  <img src="docs/screenshots/agents.png" alt="Trader checks what's free for Strategist, then asks for a yes before moving $25 into Predictions" width="900">
</p>

## What it does

- **A team that works for you.** Chief runs your desk, Scout researches, Trader places trades and Strategist turns a view into a set of trades. Make your own, or put a few in one room.
- **Use your AI plan.** Connect Claude Code, Codex, Grok or Kimi with your own account.
- **Explore before you sign in.** Browse Perps, Predictions, Options and Spot. Link an account to see your balance, search your history and trade.
- **Show your achievements.** Open Profile → Badges to see your progress and pin up to three earned badges. Visitors to a public profile can see the pinned ranks. Progress stays private.
- **Choose what agents can do.** Ask first requires approval. Full access allows eligible trades to run automatically. Sends out of your Brokerage account always require approval. You can set dollar limits per agent.
- **Your own tools.** Connect Coinbase, Robinhood, CoinGecko, CoinMarketCap or any MCP server, and watch agents research in a browser you can stop.

<p align="center">
  <img src="docs/screenshots/perps.png" alt="Perps: Bitcoin's chart, its order book and a long or short ticket" width="49%">
  <img src="docs/screenshots/ai.png" alt="Picking the AI your agents run on: Codex, Kimi, Claude or Grok" width="49%">
</p>

## Build it yourself

Chance Brokerage 0.1.13 uses a Tauri 2 host written in Rust.
The shared React screens run in the system webview. Vite builds the assets. Installed builds run
without Node, Bun or a local web server. The bundle identifier is `cc.chance.brokerage.tauri`.

Install Rust 1.94 or later, Node 22 or later for test fixtures, Bun 1.3.14 and the native build tools
for your platform. On macOS use Xcode Command Line Tools. Windows needs the MSVC C++ build tools and
WebView2. The checks workflow lists the packages for Ubuntu.

```bash
bun install --frozen-lockfile
bun run dev
```

Run these commands from the desktop repo. For the development stand-in, run
`BROKERAGE_MOCK=1 bun run dev`. This replaces the account API. Public market data and any AI tools or
connectors you enable can still use the network. A debug build can point `BROKERAGE_SERVER` at an
HTTPS origin or loopback HTTP. Release builds ignore these overrides.

`bun run dist:mac:local` builds an ad hoc signed app and DMG for this Mac. Find the bundles in
`src-tauri/target/release/bundle/`. Use `bun run dist:mac` for the configured Mac signing identity
or `bun run dist:win` on Windows for NSIS. Packaged Mac builds check a dedicated Tauri feed. The app verifies the update signature and signed version before installation.

### Native host

- The renderer uses the typed interface in `src/shared/ipc.ts` through `src/renderer/src/desktop/native.ts`.
  Native commands and window policy live in `src-tauri/src/main.rs`. Only the main webview has capabilities.
- The host binds API calls and agent turns to the connected device. It keeps authenticated, encrypted
  snapshots under app data with the encryption key in the OS keychain. If the keychain is unavailable
  the app stops and preserves the snapshot. Debug and release data are separate.
- Provider CLIs run locally. Per-turn tool calls go through a temporary, authenticated loopback MCP
  endpoint. Local MCP programs require confirmation. Approve only programs and services you trust.
- Agent research uses an installed Chrome, Chromium or Edge in a temporary profile. The native host
  sends page snapshots to the panel after each action. Other parts of the app work without that browser.

## Connecting your account

If you use Electron 0.1.10 or earlier, quit it, download the Mac installer above and drag Chance
Brokerage to Applications. Open it and link the computer once. The new app uses a separate local
profile. Existing local chats, credentials, settings and keys stay in the Electron profile.
Account data is available after linking. Reconnect any local tools you want to use.
A linked computer can trade and move money from your account.
Revoke a lost device in Settings. Local custom agents keep their limits and access restrictions when
imported. Enable Full access after signing in if you want an agent to trade on its own.

If an import is interrupted, the local team stays on the computer. Reopen the app with the same account
to retry. If the team or rooms are full, free space in the account first.

## Development checks

```bash
bun run typecheck
bun run test
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
bun run build
```

Run `bun run test:native:full` to also test an installed Chrome, Chromium or Edge offline and a
disposable OS keychain entry. On macOS, launch the packaged app once first so Launch Services
recognizes the bundle used by the notification registration test.
See [the benchmark](bench/README.md) for the comparison,
its limitations and the commands for reproducing it.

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
