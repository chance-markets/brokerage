#!/usr/bin/env node
/**
 * Brings Chance Brokerage's screens into the desktop app, as they are on the web: the agent screens (the harness
 * screens, the kit they use, the portable harness core) and the money screens (Home with the balance, Perps, Spot,
 * Predictions, Options and History, with the dialogs that move money), their styles, the Star Puffs and the marks.
 * Read from a git ref of a Brokerage checkout (not its working tree), so a half-made change never comes over.
 *
 *   node scripts/sync-brokerage-ui.mjs [path to chance-brokerage] [ref]     (defaults: ../chance-brokerage origin/main)
 *
 * The money screens come over as their pages and everything those import, so a piece the web adds comes with them.
 * The desktop owns a few files the screens import, and this never writes them:
 *   src/renderer/src/components/harness/useChat.ts         the chat loop, run on this computer
 *   src/renderer/src/components/harness/AgentEngine.tsx    each agent's AI here (the web's shows nothing)
 *   src/renderer/src/components/providers/BunkerProvider.tsx  the account, through the desktop's main process
 *   src/renderer/src/components/home/HomePrompt.tsx        one constant the chat reads
 *   src/renderer/src/lib/keystore.ts, lib/hl/agent.ts, lib/dv/key.ts  the venues' trading keys, kept by the main process
 *   src/renderer/src/shims/*                                next/link, next/navigation and Privy's wallet hooks
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, "..");
const repo = resolve(process.argv[2] ?? resolve(app, "../chance-brokerage"));
const ref = process.argv[3] ?? "origin/main";

const git = (...args) => execFileSync("git", ["-C", repo, ...args], { maxBuffer: 64 * 1024 * 1024 });
const read = (path) => git("show", `${ref}:${path}`);
/** Every file under a folder at the ref, in its subfolders too. */
const tree = (dir) => git("ls-tree", "-r", "--name-only", ref, "--", dir).toString().split("\n").filter(Boolean);

const web = join(app, "src/renderer/src");
const pub = join(app, "src/renderer/public");
const shared = join(app, "src/shared/harness");

/** A Brokerage source file → where it lives here: the portable core is shared with the main process. */
const target = (path) => (path.startsWith("src/harness/") ? join(shared, path.slice("src/harness/".length)) : join(web, path.slice("src/".length)));

/** The agent screens, by name. */
const FILES = [
  ...["Chat.tsx", "Desk.tsx", "Rooms.tsx", "Credits.tsx", "Hold.tsx", "AgentSettings.tsx", "NewAgent.tsx", "Market.tsx", "Improve.tsx", "Plans.tsx", "Mentions.tsx", "Md.tsx", "templates.ts", "ConnectorBits.tsx", "ConnectorsPage.tsx", "AiSource.tsx", "AiSettings.tsx", "MoveCard.tsx", "Pictures.tsx", "AnalyticsChoice.tsx"]
    .map((f) => `src/components/harness/${f}`),
  ...["live.ts", "LivePuffArt.tsx", "Puff.tsx", "Tabs.tsx", "Dialog.tsx", "Popover.tsx", "Check.tsx", "Skeleton.tsx", "house-icons.tsx", "ChanceMark.tsx"]
    .map((f) => `src/components/kit/${f}`),
  "src/lib/harness.ts",
  "src/lib/analytics.ts",
  "src/lib/cx.ts",
  "src/lib/format.ts",
  // The portable core: no Brokerage imports, shared with the main process (routines are scheduled there).
  "src/harness/types.ts",
  "src/harness/venues.ts",
  "src/harness/research.ts",
  "src/harness/schedule.ts",
];

/** The money screens: each page, and what wraps them on the web (the providers), with everything they import. */
const MONEY = [
  "src/app/page.tsx",
  "src/app/history/page.tsx",
  "src/app/perps/page.tsx",
  "src/app/spot/page.tsx",
  "src/app/options/page.tsx",
  "src/app/predictions/page.tsx",
  "src/app/predictions/layout.tsx",
  "src/app/predictions/[slug]/page.tsx",
  "src/components/providers/ThemeProvider.tsx",
  "src/components/providers/ToastProvider.tsx",
  "src/components/providers/PerpsProvider.tsx",
  "src/components/moves/MovesUI.tsx",
];

/** The desktop's own versions: never written, and their imports aren't followed. */
const OWN = new Set([
  "src/components/harness/useChat.ts",
  "src/components/harness/AgentEngine.tsx",
  "src/components/providers/BunkerProvider.tsx",
  "src/components/home/HomePrompt.tsx",
  // The venues' trading keys live in the main process (src/main/keys.ts), never in the window.
  "src/lib/keystore.ts",
  "src/lib/hl/agent.ts",
  "src/lib/dv/key.ts",
]);

/** Packages the screens import that the desktop doesn't need to install: stood in for by its shims. */
const SHIMMED = new Set(["next", "@privy-io/react-auth"]);

/** The style sheets the screens use (the landing's stays behind). */
const STYLES = ["frame.css", "moves.css", "home.css", "terminal.css", "predictions.css", "apps.css", "spot.css", "oc.css", "agents.css", "live.css", "desk.css", "new-agent.css", "improve.css", "plans.css"];

/** Pictures the screens show: the Star Puffs, the brand, the venues' and tokens' marks, the PnL cards. */
const PUBLIC = ["public/puffs", "public/brand", "public/marks", "public/near", "public/pnl"];

const at = new Set(tree("src"));
const EXT = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"];
const resolveIn = (spec, from) => {
  const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : posix.normalize(posix.join(posix.dirname(from), spec));
  return EXT.map((e) => base + e).find((p) => at.has(p)) ?? null;
};

/** The money screens and everything they import, but the desktop's own files; and the packages they need. */
function closure(entries) {
  const files = new Set();
  const packages = new Set();
  const walk = (path) => {
    if (files.has(path) || OWN.has(path)) return;
    files.add(path);
    const src = read(path).toString();
    const re = /(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|^\s*import\s+["']([^"']+)["']/gm;
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (spec.startsWith("@/") || spec.startsWith(".")) {
        const p = resolveIn(spec, path);
        if (!p) throw new Error(`${path} imports ${spec}, which isn't at ${ref}.`);
        walk(p);
      } else {
        packages.add(spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);
      }
    }
  };
  for (const e of entries) walk(e);
  return { files, packages };
}

let n = 0;
const put = (to, bytes) => {
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
  n++;
};

const head = git("rev-parse", "--short", ref).toString().trim();
const money = closure(MONEY);
for (const path of new Set([...FILES, ...money.files])) put(target(path), read(path));
for (const s of STYLES) put(join(web, "styles", s), read(`src/styles/${s}`));

// globals.css: Brokerage's tokens and base, importing only the sheets that came over.
const globals = read("src/app/globals.css").toString()
  .split("\n")
  .filter((line) => !/^@import "\.\.\/styles\/(.+)\.css";/.test(line) || STYLES.includes(line.match(/styles\/(.+\.css)/)?.[1] ?? ""))
  .join("\n");
put(join(web, "app/globals.css"), globals);

for (const dir of PUBLIC) for (const f of tree(dir)) put(join(pub, f.slice("public/".length)), read(f));

// Packages the screens import that this app hasn't installed yet: named, so they're added at the web's versions.
const own = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
const webPkg = JSON.parse(read("package.json").toString());
const missing = [...money.packages].filter((p) => !SHIMMED.has(p) && !own.dependencies?.[p] && !own.devDependencies?.[p]);

put(join(app, "src/renderer/src/BROKERAGE_UI.txt"), `Synced from chance-brokerage ${ref} (${head}) by scripts/sync-brokerage-ui.mjs. Edit there, then sync again.\n`);
console.log(`Synced ${n} files from chance-brokerage ${ref} (${head}).`);
if (missing.length) {
  console.log(`The screens now import packages this app doesn't have. Add them at the web's versions:`);
  for (const p of missing) console.log(`  bun add ${p}@${webPkg.dependencies?.[p] ?? "latest"}`);
  process.exitCode = 1;
}
