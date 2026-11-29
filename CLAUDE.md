# Working on Chance Brokerage for desktop

- Changes land by pull request: a branch for each change, never a push to `main`.
- A commit message says what changed for the person using the app, in one plain sentence.
- No secrets in the repo: keys, tokens and passwords live in the system keychain or the environment, never in files.
- Money moves only through Brokerage's server, which asks the person for their yes. The app never moves money on its own.
- The installed app takes no overrides: settings from the environment or its files (another server, the stand-in,
  another update feed, the dev server's window) only work in a development build (`src/main/mode.ts`). It has no
  developer tools, won't start with a debugging port, and its fuses keep it from running anything but its own code.
- The window calls Brokerage only through `windowMay` (`src/main/window-routes.ts`), never the desktop's own routes.
- Anything outside Brokerage that changes something (a connector's tool, a page's form) waits for a held yes that
  shows where it goes and everything that goes in. A program a connector starts runs only after the system dialog.
- The screens shared with the website are copied from it (`bun run sync:ui`): fix them there, then sync.
- Build on ideas, not on other products' code or names.
- Before a pull request: `bun run typecheck`, `bun run test` and `bun run build`.
- A release: raise `version` in `package.json`, run `bash scripts/dist-mac.sh` (signed and notarized), then
  `bash scripts/release-mac.sh` (uploads it; the site's download and the app's updates pick it up).
