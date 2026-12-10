/**
 * The window: Brokerage's frame (a sidebar and the island) around the same screens the web shows: the agents (Self
 * Improvement among them), Home with the balance, the markets (Perps, Predictions, Options, Spot), History and Groups
 * (once the account turns on experimental features), plus this computer's settings. Until the account is connected
 * and the AI picked, the first-run steps take the whole window. A money place on a computer that isn't connected asks
 * it to sign in. Beside the island, while an agent browses the web (or when the person opens it from the sidebar), the
 * agents' browser.
 */
import { lazy, Suspense, useEffect, useLayoutEffect, useState, type ComponentType, type ReactNode } from "react";
import Link from "next/link";
import { Desk, lastChat, Team, useNarrowDesk } from "@/components/harness/Desk";
import { ExperimentalGate } from "@/components/groups/ExperimentalGate";
import { RoundBanner } from "@/components/groups/RoundBanner";
import { whenIdle } from "@/lib/idle";
import { IconBunker, IconCoins, IconGroups, IconMarket } from "@/components/kit/bunker-icons";
import { ChanceMark, StarMark } from "@/components/kit/ChanceMark";
import { useCredits } from "@/components/harness/Credits";
import { ScreenSwap } from "@/components/kit/motion";
import { IconArrowDown, IconBrowser, IconDesk, IconHistory, IconRefresh, IconSettings } from "@/components/kit/house-icons";
import { DeriveGlyph, HyperliquidGlyph, PolymarketGlyph } from "@/components/kit/Marks";
import { SideMenu } from "@/components/kit/SideMenu";
import { useBunker } from "@/components/providers/BunkerProvider";
import { SearchMarkets } from "@/components/trade/SearchMarkets";
import { lookSrc, starCount } from "@/lib/harness";
import type { BrowserState, UpdateState } from "@shared/ipc";
import { UpdatePlace, isNew, useUpdate } from "@/desktop/AppUpdate";
import { BrowserPanel, BrowserPlace, useBrowser } from "@/desktop/BrowserPanel";
import { Connectors } from "@/desktop/Connectors";
import { MoneyGate } from "@/desktop/MoneyGate";
import { Onboarding } from "@/desktop/Onboarding";
import { Settings } from "@/desktop/Settings";
import { SignOutDialog } from "@/desktop/SignOut";
import { landed, nav, usePath } from "@/router";

/**
 * A screen that loads the first time it's opened (the money places, Groups, the team's own pages), so the window starts
 * with only what it shows first. Once the app has settled they're all fetched, and one that's in is handed over at
 * once, so moving to it never waits on an empty frame.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function screen<C extends ComponentType<any>>(load: () => Promise<{ default: C }>) {
  let ready: { default: C } | null = null;
  const fetch = () => load().then((m) => (ready = m));
  const Lazy = lazy(() => (ready ? ({ then: (done: (m: { default: C }) => void) => done(ready!) } as unknown as Promise<{ default: C }>) : fetch()));
  return { Lazy, fetch };
}
const SCREENS = {
  home: screen(() => import("@/app/page")),
  perps: screen(() => import("@/app/perps/page")),
  predictionsLayout: screen(() => import("@/app/predictions/layout")),
  predictions: screen(() => import("@/app/predictions/page")),
  prediction: screen(() => import("@/app/predictions/[slug]/page")),
  spot: screen(() => import("@/app/spot/page")),
  options: screen(() => import("@/app/options/page")),
  history: screen(() => import("@/app/history/page")),
  improve: screen(() => import("@/components/harness/Improve").then((m) => ({ default: m.Improve }))),
  market: screen(() => import("@/components/harness/Market").then((m) => ({ default: m.Market }))),
  plans: screen(() => import("@/components/harness/Plans").then((m) => ({ default: m.Plans }))),
  newAgent: screen(() => import("@/components/harness/NewAgent").then((m) => ({ default: m.NewAgent }))),
  groupsHome: screen(() => import("@/components/groups/GroupsHome").then((m) => ({ default: m.GroupsHome }))),
  groupChat: screen(() => import("@/components/groups/GroupChat").then((m) => ({ default: m.GroupChat }))),
  joinGroup: screen(() => import("@/components/groups/JoinGroup").then((m) => ({ default: m.JoinGroup }))),
};
const Home = SCREENS.home.Lazy, HistoryPage = SCREENS.history.Lazy, OptionsPage = SCREENS.options.Lazy, PerpsPage = SCREENS.perps.Lazy, SpotPage = SCREENS.spot.Lazy;
const PredictionsLayout = SCREENS.predictionsLayout.Lazy, PredictionsPage = SCREENS.predictions.Lazy, PredictionPage = SCREENS.prediction.Lazy;
const Improve = SCREENS.improve.Lazy, Market = SCREENS.market.Lazy, Plans = SCREENS.plans.Lazy, NewAgent = SCREENS.newAgent.Lazy;
const GroupChat = SCREENS.groupChat.Lazy, GroupsHome = SCREENS.groupsHome.Lazy, JoinGroup = SCREENS.joinGroup.Lazy;

type Glyph = ComponentType<{ size?: number }>;
interface Place { label: string; href: string; Icon: Glyph; on: (path: string) => boolean }

const under = (href: string) => (p: string) => p === href || p.startsWith(`${href}/`);
const HOME: Place = { label: "Home", href: "/home", Icon: IconBunker, on: under("/home") };
const IMPROVE: Place = { label: "Self Improvement", href: "/agents/improve", Icon: IconRefresh, on: under("/agents/improve") };
/** The agents people published, with the team's own places, as on the web. A computer that isn't connected is asked to sign in. */
const MARKET: Place = { label: "Marketplace", href: "/agents/market", Icon: IconMarket, on: under("/agents/market") };
/** The services this computer connected for its agents (Coinbase, Robinhood, your own). */
const CONNECTORS: Place = { label: "Connectors", href: "/connectors", Icon: IconBrowser, on: under("/connectors") };
/**
 * Group chats with friends, where each person's own agent trades their calls: right after Connectors, as on the web.
 * Still being built, so it's there only once the account turns on experimental features.
 */
const GROUPS: Place = { label: "Groups", href: "/groups", Icon: IconGroups, on: (p) => under("/groups")(p) || p.startsWith("/g/") };
/** The markets, in the web's order. */
const MARKETS: Place[] = [
  { label: "Perps", href: "/perps", Icon: HyperliquidGlyph, on: under("/perps") },
  { label: "Predictions", href: "/predictions", Icon: PolymarketGlyph, on: under("/predictions") },
  { label: "Options", href: "/options", Icon: DeriveGlyph, on: under("/options") },
  { label: "Spot", href: "/spot", Icon: IconCoins, on: under("/spot") },
];
const LOWER: Place[] = [
  { label: "History", href: "/history", Icon: IconHistory, on: under("/history") },
  { label: "Settings", href: "/settings", Icon: IconSettings, on: under("/settings") },
];
/** The places that need the account, which ask a computer that isn't connected to sign in. */
const MONEY = /^\/(home|history|perps|predictions|options|spot|groups|g)(\/|$)/;
/** Every place the app has; anywhere else goes Home (signed in) or to Chief's chat. */
const KNOWN = /^\/(agents|settings|signin|connectors|home|history|perps|predictions|options|spot|groups|g)(\/|$)/;
/** A chat (an agent's or a room's): the desk stays as you move between them, and the chat keeps to its latest words. */
const DESK = /^\/agents\/(?!(new|market|improve|plans)$)[^/]+(\/[^/]+)?$/;
/**
 * Which screen a place is, for moving between them: each swaps in as a screen of its own, except that the chats share
 * the desk (it swaps the chat beside the agents itself) and Predictions keeps its markets while a market swaps in.
 */
const screenOf = (path: string) => (DESK.test(path) ? "desk" : /^\/predictions(\/|$)/.test(path) ? "predictions" : path);
/** The faces Agents wears in the sidebar: the team every desk starts with. */
const TEAM_FACES = ["chief", "scout", "trader"] as const;

function PlaceRow({ p, path }: { p: Place; path: string }) {
  return (
    <Link href={p.href} className="place" aria-current={p.on(path) ? "page" : undefined}>
      <p.Icon size={20} />
      <span>{p.label}</span>
    </Link>
  );
}

/** Stars, with how many are left after it: the way to Plans and usage, in the same spot as on the web. */
function StarsPlace({ on }: { on: boolean }) {
  const { credits } = useCredits({ quiet: true });
  return (
    <Link href="/agents/plans" className="place place-stars" aria-current={on ? "page" : undefined}>
      <StarMark size={20} />
      <span>Stars</span>
      <span className="place-count">{credits ? starCount(credits.stars) : null}</span>
    </Link>
  );
}

/** Agents, right under Home and set apart: in full ink, with the team's faces after it, as on the web. */
function AgentsPlace({ path }: { path: string }) {
  const on = path.startsWith("/agents") && !IMPROVE.on(path) && !MARKET.on(path) && !under("/agents/plans")(path);
  return (
    <Link href="/agents" className="place place-agents" aria-current={on ? "page" : undefined}>
      <IconDesk size={20} />
      <span>Agents</span>
      <span className="place-team" aria-hidden>
        {TEAM_FACES.map((f) => <img key={f} src={lookSrc(f)} alt="" width={24} height={24} />)}
      </span>
    </Link>
  );
}

/**
 * In the smallest window the sidebar is a bar along the top: what sits at its foot (a new version, Stars, History,
 * Settings, the account) is behind the menu, top right, as on a phone on the web.
 */
function NarrowMenu({ path, update, onSignOut }: { path: string; update: UpdateState | null; onSignOut: () => void }) {
  const b = useBunker();
  const signedIn = b.session?.phase === "signed-in";
  const here = (href: string) => (under(href)(path) ? "page" : undefined);
  return (
    <SideMenu>
      {(close) => (
        <>
          {signedIn && b.label ? <p className="side-menu-who">{b.label}</p> : null}
          {isNew(update) ? <Link href="/settings" className="menu-item"><IconArrowDown size={20} />{update.phase === "ready" ? "Update ready" : "New version"}</Link> : null}
          {signedIn ? <Link href="/agents/plans" className="menu-item" aria-current={here("/agents/plans")}><StarMark size={20} />Plans and usage</Link> : null}
          <Link href="/history" className="menu-item" aria-current={here("/history")}><IconHistory size={20} />History</Link>
          <Link href="/settings" className="menu-item" aria-current={here("/settings")}><IconSettings size={20} />Settings</Link>
          {signedIn
            ? <button type="button" className="menu-item side-menu-out" onClick={() => { close(); onSignOut(); }}>Sign out</button>
            : <Link href="/signin" className="menu-item side-menu-out">Sign in</Link>}
        </>
      )}
    </SideMenu>
  );
}

function Side({ path, browser }: { path: string; browser: BrowserState | null }) {
  const b = useBunker();
  const update = useUpdate();
  const signedIn = b.session?.phase === "signed-in";
  const [leaving, setLeaving] = useState(false);
  return (
    <aside className="side">
      <div className="side-drag" aria-hidden />
      <Link href={signedIn ? "/home" : "/agents/chief"} className="side-brand" aria-label="Chance Brokerage">
        <ChanceMark size={20} />
        <span>Brokerage</span>
      </Link>
      <NarrowMenu path={path} update={update} onSignOut={() => setLeaving(true)} />
      {/* Signed out, a market picked here opens Perps, which asks this computer to sign in first. */}
      <SearchMarkets />
      <nav className="places" aria-label="Brokerage">
        <PlaceRow p={HOME} path={path} />
        <AgentsPlace path={path} />
        {signedIn ? <PlaceRow p={IMPROVE} path={path} /> : null}
        <PlaceRow p={MARKET} path={path} />
        <PlaceRow p={CONNECTORS} path={path} />
        {signedIn && b.experimental ? <PlaceRow p={GROUPS} path={path} /> : null}
        <BrowserPlace state={browser} />
        <div className="places-label">Markets</div>
        {MARKETS.map((p) => <PlaceRow key={p.href} p={p} path={path} />)}
      </nav>
      <div className="side-foot">
        <nav className="places" aria-label="More">
          <UpdatePlace u={update} />
          {signedIn ? <StarsPlace on={under("/agents/plans")(path)} /> : null}
          {LOWER.map((p) => <PlaceRow key={p.href} p={p} path={path} />)}
        </nav>
        {signedIn ? (
          <div className="side-account">
            <span title={b.label ?? undefined}>{b.label ?? "Signed in"}</span>
            <button type="button" className="text-action is-quiet" onClick={() => setLeaving(true)}>Sign out</button>
          </div>
        ) : b.session?.onboarded ? <SignInNudge /> : null}
      </div>
      <SignOutDialog open={leaving} onClose={() => setLeaving(false)} />
    </aside>
  );
}

/** Signed out, the way in sits at the foot of the sidebar: the same button the site shows a visitor. */
function SignInNudge() {
  return (
    <div className="side-account">
      <Link href="/signin" className="pill pill-chance side-in"><ChanceMark size={16} />Sign in</Link>
    </div>
  );
}

/** A money place: the web's screen, once this computer is connected to the account. */
const money = (place: string, screen: ReactNode) => <MoneyGate place={place}>{screen}</MoneyGate>;

/** Agents opens straight into a chat: the one open last, else Chief's. */
function ToChat() {
  useEffect(() => { nav.replace(lastChat()); }, []);
  return null;
}

/** Agents: straight into a chat, or, in a window too narrow for the team beside a chat, the team, where a row opens its chat. */
function Agents() {
  const narrow = useNarrowDesk();
  useEffect(() => { if (narrow === false) nav.replace(lastChat()); }, [narrow]);
  return narrow ? <Team /> : null;
}

function Screen({ path }: { path: string }) {
  if (path === "/agents") return <Agents />;
  if (path === "/connectors") return <Connectors />;
  if (path === "/agents/new") return <NewAgent />;
  if (path === "/agents/market") return money("market", <Market />);
  if (path === "/agents/improve") return money("improve", <Improve />);
  if (path === "/agents/plans") return money("plans", <Plans />);
  if (path === "/signin") return money("signin", <ToChat />);
  const room = path.match(/^\/agents\/rooms\/([^/]+)$/);
  if (room) return <Desk at={{ room: decodeURIComponent(room[1]) }} />;
  const agent = path.match(/^\/agents\/([^/]+)(?:\/([^/]+))?$/);
  if (agent) return <Desk at={{ agent: decodeURIComponent(agent[1]), chat: agent[2] ? decodeURIComponent(agent[2]) : null }} />;
  if (path === "/settings") return <Settings />;
  if (path === "/home") return money("home", <Home />);
  if (path === "/history") return money("history", <HistoryPage />);
  if (path === "/perps") return money("perps", <PerpsPage />);
  if (path === "/spot") return money("spot", <SpotPage />);
  if (path === "/options") return money("options", <OptionsPage />);
  if (path === "/predictions") return money("predictions", <PredictionsLayout><ScreenSwap key={path}><PredictionsPage /></ScreenSwap></PredictionsLayout>);
  if (/^\/predictions\/[^/]+$/.test(path)) return money("predictions", <PredictionsLayout><ScreenSwap key={path}><PredictionPage /></ScreenSwap></PredictionsLayout>);
  if (path === "/groups") return money("groups", <ExperimentalGate><GroupsHome /></ExperimentalGate>);
  const group = path.match(/^\/groups\/([^/]+)$/);
  if (group) return money("groups", <ExperimentalGate><GroupChat id={decodeURIComponent(group[1])} /></ExperimentalGate>);
  const link = path.match(/^\/g\/([^/]+)$/);
  if (link) return money("groups", <JoinGroup code={decodeURIComponent(link[1])} />);
  return null;
}

export function App() {
  const b = useBunker();
  const path = usePath();
  const browser = useBrowser();
  const s = b.session;
  // Set up, signed in or not: the agents work either way, and a money place asks a computer that isn't to sign in.
  const inApp = !!s && s.onboarded && s.phase !== "linking";
  const gated = !!s && s.onboarded && MONEY.test(path);

  // The start, and any place the app doesn't have: Home once signed in, as on the web, else Chief's chat.
  const signedIn = s?.phase === "signed-in";
  useEffect(() => {
    if (inApp && !KNOWN.test(path)) nav.replace(signedIn ? "/home" : "/agents/chief");
  }, [inApp, path, signedIn]);
  // A notification the person clicked: its chat.
  useEffect(() => window.brokerage.onNavigate((href) => nav.push(href)), []);
  // A move landed: the new screen starts at its top, while a chat keeps to its latest words.
  useLayoutEffect(() => { landed(DESK.test(path)); }, [path]);
  // Once the window has settled, every other screen is fetched, so the first move to each is instant.
  useEffect(() => whenIdle(() => { for (const s of Object.values(SCREENS)) void s.fetch(); }, 4_000), []);

  if (!s) return <div className="boot" aria-busy="true" />;
  if (!inApp && !gated) return <Onboarding session={s} />;
  return (
    <div className="window">
      <Side path={path} browser={browser} />
      <main className="island">
        {/* A group's round taking calls: only people in groups, with experimental features on, ever see it. */}
        {s.phase === "signed-in" && b.experimental ? <RoundBanner on /> : null}
        <ScreenSwap key={screenOf(path)}>
          <Suspense fallback={null}>
            <Screen path={path} />
          </Suspense>
        </ScreenSwap>
      </main>
      {browser?.open ? <BrowserPanel state={browser} /> : null}
    </div>
  );
}
