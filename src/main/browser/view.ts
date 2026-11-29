/**
 * The agents' browser itself: one web page in a view of its own, laid over the app's window exactly where the panel
 * keeps a place for it, in a session of its own kept only in memory (agent-browser), apart from the app's, and
 * emptied at the start of each agent's turn: no cookie or sign-in carries over. It's sandboxed, with no Node and no
 * preload; it asks for nothing (camera, microphone, location, notifications and the rest are refused), downloads
 * nothing, plays no sound, opens no other window (a new window opens here instead) and goes only to web pages off this
 * computer, by the addresses their names lead to, not only by the names. Google's sign-in opens in the person's own
 * browser when they click for it.
 *
 * Pages are driven through the debugger's Input domain, never its Runtime domain (a page can tell when that's on),
 * and read with scripts in an isolated world. Once it has been on screen, the view keeps working while hidden (behind
 * a dialog, or with the panel closed): it can't be pictured before that.
 */
import { lookup } from "node:dns/promises";
import { existsSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { BrowserWindow, WebContentsView, app, session, shell, type NativeImage, type Session, type WebContents } from "electron";
import type { BrowserRect } from "@shared/ipc";
import { WORLD } from "./page";
import { checkUrl, isGoogleSignIn, isLocalHost, mayRequest, userAgent } from "./rules";

const PARTITION = "agent-browser";
/** Where earlier versions kept it on disk: emptied once, as this one starts. */
const OLD_PARTITION = "persist:agent-browser";
/** How soon after the person's click Google's sign-in may open in their browser. */
const CLICK_OUTSIDE_MS = 5_000;
/** The live page's corners: the island's, as the panel draws its place (--radius-v2). */
export const RADIUS = 26;
/** A page that takes the keyboard this soon after the person clicked into it got it from them; else it goes back. */
const CLICK_FOCUS_MS = 1_500;

let view: WebContentsView | null = null;
let host: BrowserWindow | null = null;
/** Where it goes, and its size: the panel's place once measured, a panel-like size before. */
let bounds: BrowserRect = { x: 0, y: 0, width: 420, height: 760 };
/** Where the panel wants it now (null: it can't show, the panel is closed or covered). */
let wanted: { win: BrowserWindow; rect: BrowserRect } | null = null;
/** On screen now, and whether it ever was. */
let visible = false;
let everShown = false;
/** Placements in order, so a late hide never covers a newer show. */
let placing = 0;
/** Our own input is going in: mouse events in the page now are ours, not the person's. */
let synthetic = 0;
let personClickedAt = 0;
let outsideAt = 0;
let downloadAt = 0;
/** The page open now is a PDF (from its response), and when it last finished loading. */
let pdfUrl: string | null = null;
let stoppedAt = 0;
let lastStatus = 0;
let crashed = false;
let session_: Session | null = null;
let frameTimer: ReturnType<typeof setTimeout> | null = null;
const changes = new Set<() => void>();

/** Something the panel shows changed: the address, loading, or the page itself. */
export function onChange(fn: () => void): () => void {
  changes.add(fn);
  return () => { changes.delete(fn); };
}
const changed = () => { for (const fn of changes) fn(); };

/** The app's window: the one the view lives in. */
function appWindow(): BrowserWindow | null {
  return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null;
}

/**
 * Google's sign-in goes to the person's own browser, when they just clicked for it (and now and then at most, so no
 * page can keep opening it).
 */
function openOutside(url: string): void {
  if (Date.now() - personClickedAt > CLICK_OUTSIDE_MS || Date.now() - outsideAt < 10_000) return;
  outsideAt = Date.now();
  void shell.openExternal(url);
}

/** Each host's addresses, as looked up a moment ago: whether all of them are off this computer and its network. */
const looked = new Map<string, { ok: boolean; at: number }>();

/** A name may lead to this computer or its network (127.0.0.1.nip.io): the addresses it leads to are checked too. */
async function leadsOutside(url: string): Promise<boolean> {
  let host: string;
  try {
    const u = new URL(url);
    if (!/^(https?|wss?):$/.test(u.protocol)) return true;
    host = u.hostname.replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  if (isIP(host)) return !isLocalHost(host);
  const hit = looked.get(host);
  if (hit && Date.now() - hit.at < 60_000) return hit.ok;
  let ok: boolean;
  try {
    const all = await lookup(host, { all: true, verbatim: true });
    ok = all.every((a) => !isLocalHost(a.address));
  } catch {
    // Not found: the page fails to load by itself.
    ok = true;
  }
  if (looked.size > 500) looked.clear();
  looked.set(host, { ok, at: Date.now() });
  return ok;
}

/** Empty: no cookies, storage or cache from the pages before. */
export async function forget(): Promise<void> {
  const ses = prepareSession();
  await ses.clearStorageData().catch(() => {});
  await ses.clearCache().catch(() => {});
  looked.clear();
}

function prepareSession(): Session {
  if (session_) return session_;
  if (existsSync(join(app.getPath("userData"), "Partitions", OLD_PARTITION.replace(/^persist:/, "")))) void session.fromPartition(OLD_PARTITION).clearStorageData().catch(() => {});
  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(userAgent());
  // Nothing a page asks for is granted: camera, microphone, location, notifications, MIDI, the clipboard, devices.
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler((_request, callback) => callback(null));
  ses.on("will-download", (e) => { e.preventDefault(); downloadAt = Date.now(); });
  ses.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (d, callback) => {
    if (d.resourceType === "mainFrame" && isGoogleSignIn(d.url)) {
      openOutside(d.url);
      callback({ cancel: true });
      return;
    }
    if (!mayRequest(d.url, d.resourceType === "mainFrame")) { callback({ cancel: true }); return; }
    void leadsOutside(d.url).then((ok) => callback({ cancel: !ok }), () => callback({ cancel: true }));
  });
  // Which pages are PDFs: the browser's own viewer draws them a moment after they load.
  ses.webRequest.onHeadersReceived({ urls: ["<all_urls>"], types: ["mainFrame"] }, (d, callback) => {
    const type = Object.entries(d.responseHeaders ?? {}).find(([k]) => k.toLowerCase() === "content-type")?.[1]?.[0] ?? "";
    pdfUrl = /application\/pdf/i.test(type) ? d.url : null;
    callback({});
  });
  session_ = ses;
  return ses;
}

function create(): WebContentsView {
  prepareSession();
  const v = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      spellcheck: false,
      // A page's alert, confirm and prompt would stop it, and the person: they're off.
      disableDialogs: true,
      // The page keeps going (and counts as seen) while the panel is closed or covered.
      backgroundThrottling: false,
      autoplayPolicy: "document-user-activation-required",
    },
  });
  const wc = v.webContents;
  wc.setAudioMuted(true);
  v.setBorderRadius(RADIUS);
  // A new window opens here instead, when it's a page the browser may open.
  wc.setWindowOpenHandler(({ url }) => {
    const c = checkUrl(url);
    if (c.ok) setImmediate(() => { if (!wc.isDestroyed()) void wc.loadURL(c.url).catch(() => {}); });
    return { action: "deny" };
  });
  // Only web pages: a link to mail, a phone or an app's own scheme goes nowhere.
  wc.on("will-navigate", (e, url) => { if (!checkUrl(url).ok) e.preventDefault(); });
  wc.on("will-prevent-unload", (e) => e.preventDefault());
  wc.on("did-navigate", (_e, _url, code) => { lastStatus = code; apply(); changed(); });
  wc.on("did-navigate-in-page", () => changed());
  wc.on("did-start-loading", () => changed());
  wc.on("did-stop-loading", () => {
    stoppedAt = Date.now();
    changed();
    // A fresh picture for the panel, once the page settles.
    if (frameTimer) clearTimeout(frameTimer);
    frameTimer = setTimeout(() => { frameTimer = null; void frame(); }, 600);
  });
  wc.on("page-title-updated", () => changed());
  wc.on("render-process-gone", () => { crashed = true; changed(); });
  // The page never takes the keyboard from the app (an autofocus box, a script's focus()), unless the person clicked
  // into it.
  wc.on("before-mouse-event", (_e, m) => { if (!synthetic && m.type === "mouseDown") personClickedAt = Date.now(); });
  wc.on("focus", () => { if (Date.now() - personClickedAt > CLICK_FOCUS_MS) giveBackKeyboard(); });
  try { wc.debugger.attach("1.3"); } catch { /* attached before it's first needed */ }
  return v;
}

function giveBackKeyboard(): void {
  if (host && !host.isDestroyed() && view && !view.webContents.isDestroyed() && view.webContents.isFocused()) host.webContents.focus();
}

/** The view, made and put in the app's window when it isn't there yet. Null with no window to put it in. */
function ensure(win: BrowserWindow | null = wanted?.win ?? appWindow()): WebContentsView | null {
  if (view && (view.webContents.isDestroyed() || crashed)) drop();
  if (!win || win.isDestroyed()) return view && host && !host.isDestroyed() ? view : null;
  if (!view) view = create();
  if (host !== win) {
    if (host && !host.isDestroyed()) host.contentView.removeChildView(view);
    host = win;
    win.contentView.addChildView(view);
    view.setBounds(bounds);
    view.setVisible(false);
    visible = false;
    win.once("closed", () => { if (host === win) { host = null; visible = false; } });
  }
  return view;
}

/** Forgets the view (its page stopped, or the app is closing). */
export function drop(): void {
  const v = view;
  const was = host;
  view = null;
  host = null;
  visible = false;
  everShown = false;
  crashed = false;
  lastFrame = null;
  if (!v) return;
  if (was && !was.isDestroyed()) was.contentView.removeChildView(v);
  if (!v.webContents.isDestroyed()) v.webContents.close();
  changed();
}

/** The page's web contents, ready to drive; null when the app's window is closed. */
export function page(): WebContents | null {
  return ensure()?.webContents ?? null;
}

const live = () => (view && !view.webContents.isDestroyed() ? view.webContents : null);

export function current(): { url: string | null; title: string; loading: boolean; canGoBack: boolean; status: number } {
  const wc = live();
  const url = wc?.getURL() || null;
  return {
    url: url && /^https?:/.test(url) ? url : null,
    title: wc?.getTitle() ?? "",
    loading: !!wc?.isLoading(),
    canGoBack: !!wc?.navigationHistory.canGoBack(),
    status: lastStatus,
  };
}

/** The panel's place for the page in its window (null: it can't show now). */
export function place(win: BrowserWindow | null, rect: BrowserRect | null): void {
  wanted = win && rect ? { win, rect } : null;
  apply();
}

/** Where the view is now, for the tour to check against the panel. */
export const where = (): { bounds: BrowserRect; visible: boolean } => ({ bounds: { ...bounds }, visible });

function fit(win: BrowserWindow, r: BrowserRect): BrowserRect {
  const [w, h] = win.getContentSize();
  const x = Math.max(0, Math.min(Math.round(r.x), w - 40));
  const y = Math.max(0, Math.min(Math.round(r.y), h - 40));
  return { x, y, width: Math.max(40, Math.min(Math.round(r.width), w - x)), height: Math.max(40, Math.min(Math.round(r.height), h - y)) };
}

/** Shows the page where the panel wants it, once there is a page; else hides it (after a last picture). */
function apply(): void {
  const turn = ++placing;
  if (wanted && !wanted.win.isDestroyed()) {
    bounds = fit(wanted.win, wanted.rect);
    if (live() && current().url) {
      const v = ensure(wanted.win);
      if (!v) return;
      v.setBounds(bounds);
      if (!visible) {
        v.setVisible(true);
        visible = true;
        everShown = true;
        // Pictures taken before it was ever on screen came back empty: the panel gets one now.
        void frame();
      }
      return;
    }
    // Nothing open yet: the panel shows its own words; the page is sized for when one opens.
    view?.setBounds(bounds);
  }
  const v = view;
  if (!v || !visible) return;
  // A last picture first, so the panel has the page to show while it's away.
  void frame().finally(() => {
    if (turn !== placing || view !== v || v.webContents.isDestroyed()) return;
    v.setVisible(false);
    visible = false;
    giveBackKeyboard();
  });
}

const within = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_r, reject) => setTimeout(() => reject(new Error("timed out")), ms))]);

/**
 * The page as it shows now; null when it can't be pictured (never on screen yet, or the window is away). `settle`
 * gives a page that was only just opened a moment to reach the screen, as the panel puts it there.
 */
export async function picture(settle = false): Promise<NativeImage | null> {
  for (let i = 0; settle && !everShown && i < 30; i++) await new Promise((r) => setTimeout(r, 100));
  const wc = live();
  if (!wc || !everShown || !current().url) return null;
  // A PDF's viewer draws its pages a moment after the page loads.
  const pdfWait = pdfUrl && pdfUrl === wc.getURL() ? stoppedAt + 2_000 - Date.now() : 0;
  if (settle && pdfWait > 0) await new Promise((r) => setTimeout(r, pdfWait));
  // Just put on screen, the page may not have painted yet: a moment more, a few times.
  for (let i = 0; i < 4; i++) {
    const img = await within(wc.capturePage(), 4_000).catch(() => null);
    if (img && !img.isEmpty()) return img;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

let lastFrame: string | null = null;
const frames = new Set<(f: string | null) => void>();

/** The page's last picture, for the panel to show while the live page is away. */
export function onFrame(fn: (f: string | null) => void): () => void {
  frames.add(fn);
  return () => { frames.delete(fn); };
}
export const lastPicture = () => lastFrame;

/** Takes a fresh picture for the panel, at the size it shows it. */
export async function frame(): Promise<void> {
  const img = await picture();
  if (!img) return;
  const { width } = img.getSize();
  const small = width > bounds.width * 2 ? img.resize({ width: bounds.width * 2, quality: "good" }) : img;
  lastFrame = `data:image/jpeg;base64,${small.toJPEG(76).toString("base64")}`;
  for (const fn of frames) fn(lastFrame);
}

/** One debugger command (Input, Emulation, Page), attaching first when it isn't. */
async function send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const wc = page();
  if (!wc) throw new Error("The app's window is closed.");
  if (!wc.debugger.isAttached()) wc.debugger.attach("1.3");
  return within(wc.debugger.sendCommand(method, params), 8_000);
}

/** Runs our own input: the page's mouse events meanwhile aren't the person's. */
async function asAgent<T>(fn: () => Promise<T>): Promise<T> {
  synthetic++;
  try {
    // The page acts as if it has the keyboard without taking it from the app, and a file picker never opens.
    await send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
    await send("Page.setInterceptFileChooserDialog", { enabled: true }).catch(() => {});
    return await fn();
  } finally {
    synthetic--;
  }
}

/** A left click at a point of the page's view, as a person's would land. */
export function clickAt(x: number, y: number): Promise<void> {
  return asAgent(async () => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  });
}

export function typeText(text: string): Promise<void> {
  return asAgent(async () => { await send("Input.insertText", { text }); });
}

export function pressEnter(): Promise<void> {
  return asAgent(async () => {
    const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
    await send("Input.dispatchKeyEvent", { type: "char", ...key, text: "\r", unmodifiedText: "\r" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  });
}

/** A turn of the mouse wheel at a point of the view. */
export function wheel(x: number, y: number, deltaY: number): Promise<void> {
  return asAgent(async () => { await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY }); });
}

/** Runs one of page.ts's scripts in the isolated world. */
export async function run<T>(code: string, ms = 12_000): Promise<T> {
  const wc = page();
  if (!wc) throw new Error("The app's window is closed.");
  return within(wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]) as Promise<T>, ms);
}

/** The page stops loading (the owner stopped the agent's browsing). */
export function stopLoading(): void {
  live()?.stop();
}

/** Google's sign-in went to the person's browser since then. */
export const outsideSince = (t: number) => outsideAt >= t;
/** A file download was turned away since then. */
export const downloadSince = (t: number) => downloadAt >= t;
