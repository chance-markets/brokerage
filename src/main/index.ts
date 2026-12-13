/**
 * Chance Brokerage on the desktop: one window with the agent screens and the money screens, the account through a
 * device link, the agent loop on the person's own AI. The window gets nothing but the bridge in the preload; the token
 * and any key stay here.
 */
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BrowserWindow, Menu, app, ipcMain, nativeTheme, net, protocol, session as sessions, shell, type MenuItemConstructorOptions, type WebContents } from "electron";
import type { ProviderId } from "@shared/contract";
import { chatKey, type AiChoice, type ChatTarget, type ConnectorInput, type ConnectorTrust, type ProviderState } from "@shared/ipc";
import { answer, forget, liveChat, resumeTurn, startTurn, stop, stopAll } from "./agents";
import { route } from "./api";
import { windowMay } from "./window-routes";
import { closeBrowser, wireBrowser } from "./browser";
import { keyHandlers } from "./keys";
import { carryTeam } from "./claim";
import { wireConnectors } from "./connector-routes";
import * as connectors from "./connectors";
import { loadLocal } from "./local/store";
import { devBuild, devEnv } from "./mode";
import * as notify from "./notify";
import { loadShellPath, findBin } from "./paths";
import { PROVIDERS, PROVIDER_IDS, cancelSignIn } from "./providers";
import { routineStatus, startRoutines } from "./routines";
import { startRunner } from "./runner";
import { startGroupPings } from "./groups";
import { ApiFail, openFeed } from "./server";
import { checkUpdate, downloadUpdate, installUpdate, startUpdates, updateState } from "./update";
import { broadcast, cancelLink, disconnect, openLink, refreshMe, session, startLink } from "./session";
import { loadStore, secrets, store, aiFor } from "./store";

const here = fileURLToPath(new URL(".", import.meta.url));
/** Development: the window comes from the dev server (only a development build takes that address). */
const rendererUrl = devEnv("ELECTRON_RENDERER_URL")?.replace(/\/$/, "") ?? null;
const dev = !!rendererUrl;
const rendererDir = join(here, "../renderer");

// The app people install can't be driven from outside: it won't start with a debugging port or an inspector (its
// fuses turn off Node's inspector, NODE_OPTIONS and running as plain Node too), and nothing in its environment turns
// off checking that Brokerage's servers are who they say.
if (app.isPackaged) {
  if (["remote-debugging-port", "remote-debugging-pipe", "inspect", "inspect-brk", "inspect-port"].some((s) => app.commandLine.hasSwitch(s))) process.exit(1);
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
}

// Vite's module scripts load in CORS mode, so the app's own scheme has to allow it. Its scripts are compiled once and
// kept (V8's code cache, in the app's own data folder), so later launches start without compiling them again.
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();
// Windows shows a notification only for an app it knows by this name: the one the installer gives the app's shortcut.
if (process.platform === "win32") app.setAppUserModelId("cc.chance.brokerage");

let win: BrowserWindow | null = null;

/** The window, at `path` when it opens there (a chat a notification named). */
function createWindow(path = ""): void {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 620,
    title: "Chance",
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0c0c0b" : "#f5f5f5",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: {
      preload: join(here, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // No developer tools in the app people install: nobody can be talked into pasting code into its console.
      devTools: devBuild,
    },
  });
  win.once("ready-to-show", () => win?.show());
  if (dev) {
    win.webContents.on("console-message", (e) => { if (e.level === "error" || e.level === "warning") console.log(`[window ${e.level}] ${e.message}`); });
    win.webContents.on("did-fail-load", (_e, code, desc, url) => console.log(`[window failed to load] ${code} ${desc} ${url}`));
  }
  // Links leave for the browser; the window never opens another or navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    const mine = rendererUrl ? url.startsWith(rendererUrl) : url.startsWith("app://brokerage/");
    if (!mine) {
      e.preventDefault();
      if (/^https:\/\//.test(url)) void shell.openExternal(url);
    }
  });
  void win.loadURL(rendererUrl ? `${rendererUrl}${path}` : path ? `app://brokerage${path}` : "app://brokerage/index.html");
  // Replies from the chat the person comes back to are read: their notifications go.
  win.on("focus", () => notify.seen());
  win.webContents.on("did-navigate-in-page", () => notify.seen());
  win.on("closed", () => { win = null; });
}

/** A notification's chat, in front: the window shown and taken there (made again, at that chat, if it was closed). */
function openAt(href: string): void {
  if (!win || win.isDestroyed()) { createWindow(href); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.send("navigate", href);
}

/**
 * What the window may reach besides its own files: the venues the money screens read and trade on directly, as they
 * do on the web (Hyperliquid, Polymarket's market data and live book, Derive's options). Brokerage itself is only ever
 * reached through the main process.
 */
const VENUES = [
  "https://api.hyperliquid.xyz", "wss://api.hyperliquid.xyz",
  "https://gamma-api.polymarket.com", "https://data-api.polymarket.com", "https://polymarket-clob-v2.pzp.money", "wss://ws-subscriptions-clob.polymarket.com",
  "wss://api.derive.xyz",
];
const POLICY = `default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self' ${VENUES.join(" ")} https://us.i.posthog.com; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'`;

/** The window's own files: a route without a file extension is the page itself. */
function serveApp(): void {
  protocol.handle("app", (req) => {
    const url = new URL(req.url);
    let path = decodeURIComponent(url.pathname);
    if (path === "/" || !extname(path)) path = "/index.html";
    const file = normalize(join(rendererDir, path));
    if (!file.startsWith(normalize(rendererDir) + sep)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString()).then((res) => {
      if (!file.endsWith("index.html")) return res;
      const headers = new Headers(res.headers);
      headers.set("Content-Security-Policy", POLICY);
      return new Response(res.body, { status: res.status, headers });
    });
  });
}

/**
 * The installed app's menus: the app (with Settings, at the shortcut every app uses for it), editing (copy and paste
 * need it), zoom and the window. No reload and no developer tools; a development build keeps Electron's own menus.
 */
function setMenus(): void {
  if (devBuild) return;
  app.setAboutPanelOptions({ applicationName: "Chance" });
  const settings: MenuItemConstructorOptions = { label: process.platform === "darwin" ? "Settings…" : "Settings", accelerator: "CmdOrCtrl+,", click: () => openAt("/settings") };
  const appMenu: MenuItemConstructorOptions = process.platform === "darwin"
    ? { label: "Chance", submenu: [{ role: "about", label: "About Chance" }, { type: "separator" }, settings, { type: "separator" }, { role: "services" }, { type: "separator" }, { role: "hide", label: "Hide Chance" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit", label: "Quit Chance" }] }
    : { label: "File", submenu: [settings, { type: "separator" }, { role: "quit" }] };
  const template: MenuItemConstructorOptions[] = [
    appMenu,
    { role: "editMenu" },
    { label: "View", submenu: [{ role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * The window asks for nothing but to copy: no camera, microphone, location, notifications (those come from this
 * process), reading the clipboard or the rest.
 */
function guardWindowSession(): void {
  const s = sessions.defaultSession;
  const may = (permission: string) => permission === "clipboard-sanitized-write";
  s.setPermissionRequestHandler((_wc, permission, callback) => callback(may(permission)));
  s.setPermissionCheckHandler((_wc, permission) => may(permission));
  s.setDevicePermissionHandler(() => false);
  s.setDisplayMediaRequestHandler((_request, callback) => callback(null));
}

/* ── live feeds, passed on to the window as they arrive ── */

const feeds = new Map<number, AbortController>();
let nextFeed = 1;

async function openStream(to: WebContents, path: string): Promise<{ id: number; status: number; error?: string }> {
  if (!windowMay(path)) return { id: 0, status: 403, error: "That isn't a route the app can open." };
  const ctl = new AbortController();
  let res: Response;
  try {
    res = await openFeed(String(path ?? ""), ctl.signal);
  } catch (e) {
    return { id: 0, status: e instanceof ApiFail ? e.status : 502, error: e instanceof Error ? e.message : "The feed didn't open." };
  }
  const id = nextFeed++;
  feeds.set(id, ctl);
  const pass = (chunk: string | null) => { if (!to.isDestroyed()) to.send("stream", id, chunk); };
  // A window that goes away takes its feeds with it.
  const gone = () => ctl.abort();
  to.once("destroyed", gone);
  void (async () => {
    try {
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pass(value);
      }
    } catch { /* closed, or the connection dropped: the window opens it again */ }
    feeds.delete(id);
    if (!to.isDestroyed()) to.off("destroyed", gone);
    pass(null);
  })();
  return { id, status: 200 };
}

/* ── the AI tools ── */

const installing = new Set<ProviderId>();
const notes: Partial<Record<ProviderId, string | null>> = {};

async function providerState(id: ProviderId): Promise<ProviderState> {
  const p = PROVIDERS[id];
  const path = findBin(p.bin);
  const key = secrets.key(id);
  const [version, signed] = await Promise.all([path ? p.version(path) : null, key ? true : path ? p.signedIn(path) : false]);
  // Its plan's limits as last read here, while they still say something: a used-up plan until it opens, a window until it resets.
  const l = store.get().limits?.[id] ?? null;
  const now = Date.now();
  const limit = !l ? null
    : l.status === "out" ? (l.resetsAt == null || l.resetsAt > now ? l : null)
    : [l.session, l.week].some((w) => w && w.resetsAt > now) ? l : null;
  return { id, name: p.name, installed: !!path, version, signedIn: signed, auth: key ? "key" : signed ? "account" : null, installing: installing.has(id), note: notes[id] ?? null, keyName: p.keyName, ...(p.free ? { free: true } : {}), limit };
}

/* ── the bridge to the window ── */

type Out<T> = { ok: true; data: T } | { ok: false; error: string; status: number; kind?: string };
async function settle<T>(p: Promise<T>): Promise<Out<T>> {
  try {
    return { ok: true, data: await p };
  } catch (e) {
    if (e instanceof ApiFail) return { ok: false, error: e.message, status: e.status, kind: e.kind };
    return { ok: false, error: e instanceof Error ? e.message : "Something went wrong.", status: 500 };
  }
}

/** A chat target from the window, as plain strings of a sane length. */
function targetIn(t: unknown): ChatTarget {
  const o = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
  const id = (v: unknown) => (typeof v === "string" ? v.slice(0, 80) : "");
  if (typeof o.room === "string") return { room: id(o.room) };
  return { agent: id(o.agent), ...(typeof o.thread === "string" ? { thread: id(o.thread) } : {}) };
}

function handlers(): void {
  ipcMain.handle("session", () => session());
  ipcMain.handle("api", (_e, path: string, init?: { method?: string; body?: unknown }) => settle(route(path, init ?? {})));
  ipcMain.handle("stream.open", (e, path: string) => openStream(e.sender, path));
  ipcMain.handle("stream.close", (_e, id: number) => { feeds.get(id)?.abort(); feeds.delete(id); });

  ipcMain.handle("link.start", () => settle(startLink()));
  ipcMain.handle("link.open", () => openLink());
  ipcMain.handle("link.cancel", () => cancelLink());
  ipcMain.handle("link.disconnect", () => disconnect());
  keyHandlers();

  ipcMain.handle("ai.providers", () => Promise.all(PROVIDER_IDS.map(providerState)));
  ipcMain.handle("ai.install", async (_e, id: ProviderId) => {
    if (!PROVIDERS[id] || installing.has(id)) return providerState(id);
    installing.add(id);
    notes[id] = null;
    try {
      await loadShellPath();
      const r = await PROVIDERS[id].install();
      await loadShellPath();
      notes[id] = r.ok ? null : r.note;
    } finally {
      installing.delete(id);
    }
    return providerState(id);
  });
  ipcMain.handle("ai.signIn", async (_e, id: ProviderId) => {
    const p = PROVIDERS[id];
    const path = p && findBin(p.bin);
    if (!path) return providerState(id);
    const r = await p.signIn(
      path,
      (url) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); },
      (progress) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send("ai.progress", id, progress); },
    );
    notes[id] = r.ok ? null : r.note;
    return providerState(id);
  });
  ipcMain.handle("ai.cancelSignIn", (_e, id: ProviderId) => { if (PROVIDERS[id]) cancelSignIn(id); });
  ipcMain.handle("ai.setKey", async (_e, id: ProviderId, key: string | null) => {
    try {
      secrets.setKey(id, key?.trim() ? key.trim() : null);
      notes[id] = null;
    } catch (e) {
      notes[id] = e instanceof Error ? e.message : "The key wasn't saved.";
    }
    return providerState(id);
  });
  ipcMain.handle("ai.models", async (_e, id: ProviderId) => {
    const p = PROVIDERS[id];
    const path = p && findBin(p.bin);
    return path ? p.models(path) : { models: [], efforts: [] };
  });
  ipcMain.handle("ai.forAgent", (_e, agentId: string) => aiFor(String(agentId ?? "")));
  ipcMain.handle("ai.chooseForAgent", (_e, agentId: string, choice: AiChoice | null) => {
    const id = String(agentId ?? "").slice(0, 80);
    if (!id) return aiFor(id);
    const before = aiFor(id);
    const agentAi = { ...store.get().agentAi };
    const provider = choice?.provider && PROVIDERS[choice.provider] ? choice.provider : null;
    if (provider) agentAi[id] = { provider, model: String(choice?.model ?? "").slice(0, 80), effort: String(choice?.effort ?? "").slice(0, 20) };
    else delete agentAi[id];
    store.set({ agentAi });
    // Another AI can't go on with the last one's conversation: the agent's next message starts fresh here.
    if (aiFor(id).provider !== before.provider) forget(id);
    return aiFor(id);
  });
  ipcMain.handle("ai.choose", (_e, choice: AiChoice) => {
    const provider = choice.provider && PROVIDERS[choice.provider] ? choice.provider : null;
    const changed = provider !== store.get().ai.provider;
    // Another AI can't go on with the last one's sessions.
    store.set({ ai: { provider, model: String(choice.model ?? "").slice(0, 80), effort: String(choice.effort ?? "").slice(0, 20) }, ...(changed ? { sessions: {} } : {}) });
    broadcast();
    return session();
  });

  ipcMain.handle("chat.send", (_e, target: ChatTarget, text: string, pictures?: unknown) => {
    // At most four pictures, each a picture's data: address of about a megabyte at most (the window makes them small).
    const shown = Array.isArray(pictures) ? pictures.filter((p): p is string => typeof p === "string" && /^data:image\/(png|jpeg|webp|gif);base64,/.test(p) && p.length <= 1_400_000).slice(0, 4) : [];
    return startTurn(targetIn(target), String(text ?? "").slice(0, 20_000), shown.length ? { pictures: shown } : {});
  });
  ipcMain.handle("chat.resume", (_e, target: ChatTarget) => resumeTurn(targetIn(target)));
  ipcMain.handle("chat.answer", (_e, target: ChatTarget, callId: string, a: { approve: boolean } | { reply: string }) => ({ ok: answer(targetIn(target), callId, a) }));
  ipcMain.handle("chat.live", (_e, target: ChatTarget, agentId?: unknown) => {
    const t = targetIn(target);
    const byId = typeof agentId === "string" && "agent" in t ? [chatKey({ agent: agentId.slice(0, 80), ...(t.thread ? { thread: t.thread } : {}) })] : [];
    return liveChat([chatKey(t), ...byId]);
  });
  ipcMain.handle("chat.stop", (_e, target: ChatTarget) => stop(targetIn(target)));
  ipcMain.handle("chat.fresh", (_e, agentId: string) => forget(agentId));

  ipcMain.handle("routines.status", () => routineStatus());

  // Connectors: the window gets views only, never a key, a token, a secret link or a command's settings.
  ipcMain.handle("connectors.list", () => connectors.list());
  ipcMain.handle("connectors.catalog", () => connectors.catalog());
  ipcMain.handle("connectors.add", (_e, input: ConnectorInput) => settle(connectors.add(input)));
  ipcMain.handle("connectors.signIn", (_e, id: string) => settle(connectors.signIn(String(id ?? ""))));
  ipcMain.handle("connectors.cancelSignIn", (_e, id: string) => connectors.cancelSignIn(String(id ?? "")));
  ipcMain.handle("connectors.check", (_e, id: string) => settle(connectors.check(String(id ?? ""))));
  ipcMain.handle("connectors.setTrust", (_e, id: string, trust: ConnectorTrust) => settle(Promise.resolve().then(() => connectors.setTrust(String(id ?? ""), trust))));
  ipcMain.handle("connectors.remove", (_e, id: string) => settle(connectors.remove(String(id ?? ""))));
  ipcMain.handle("connectors.forAgent", (_e, agentId: string) => connectors.forAgent(String(agentId ?? "")));
  ipcMain.handle("connectors.setForAgent", (_e, agentId: string, ids: string[]) => {
    connectors.setForAgent(String(agentId ?? ""), Array.isArray(ids) ? ids.map(String) : []);
    return connectors.forAgent(String(agentId ?? ""));
  });

  ipcMain.handle("update.state", () => updateState());
  ipcMain.handle("update.check", () => checkUpdate());
  ipcMain.handle("update.download", () => downloadUpdate());
  ipcMain.handle("update.install", () => installUpdate());

  ipcMain.handle("openExternal", (_e, url: string) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); });
  ipcMain.handle("setOnboarded", (_e, done: boolean) => {
    store.set({ onboarded: !!done });
    broadcast();
    // Set up: the system may ask about notifications now, before an agent first needs a yes.
    if (done) notify.askOnce();
    return session();
  });
  ipcMain.handle("setNotify", (_e, on: boolean) => {
    store.set({ notify: !!on });
    broadcast();
    return session();
  });
  ipcMain.handle("setMock", async (_e, on: boolean) => {
    // Development only: the installed app always talks to Brokerage itself.
    if (!devBuild) return session();
    // Another server: this computer signs in again there.
    await disconnect();
    store.set({ mock: !!on });
    broadcast();
    return session();
  });
}

app.on("second-instance", () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.whenReady().then(async () => {
  loadStore();
  loadLocal();
  notify.notifyHooks.window = () => win;
  notify.notifyHooks.open = openAt;
  notify.notifyHooks.enabled = () => store.get().notify !== false;
  wireConnectors();
  wireBrowser();
  await loadShellPath();
  setMenus();
  guardWindowSession();
  if (!dev) serveApp();
  handlers();
  createWindow();
  if (store.get().onboarded) notify.askOnce();
  startRoutines();
  startRunner();
  // Groups' daily round, as a notification on this computer.
  startGroupPings();
  startUpdates({ window: () => win });
  const startupToken = secrets.token();
  if (startupToken) void refreshMe().then(async () => {
    if (startupToken !== secrets.token()) return;
    await carryTeam();
    broadcast();
  });
  // The account can change while the app is open (hosting bought on the web): read it now and then.
  setInterval(() => { if (secrets.token()) void refreshMe(); }, 5 * 60_000);
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

// A closing app leaves no AI, no connector's program and no agent's page running behind it.
app.on("before-quit", () => {
  stopAll();
  connectors.stopAll();
  closeBrowser();
  // The yeses and questions end with their turns: nothing is left saying one waits.
  notify.clearWaits();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
