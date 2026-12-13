/**
 * Where this computer stands with the account, told to the window whenever it changes: signed out, waiting for the
 * person to approve the link on the site, or signed in (and whether the account's agents are hosted by Chance).
 */
import { hostname } from "node:os";
import { app, BrowserWindow, session as sessions, shell } from "electron";
import type { DesktopMe, LinkPoll, LinkStart } from "@shared/contract";
import type { LinkView, Session } from "@shared/ipc";
import { ApiFail, request, whenSignedOut } from "./server";
import { carryTeam, importWarning } from "./claim";
import { tradeKeys } from "./keys";
import { secrets, store } from "./store";

let generation = 0;
let linking: { start: LinkStart; timer: ReturnType<typeof setTimeout> | null } | null = null;

export function session(): Session {
  const s = store.get();
  const signed = !!secrets.token();
  return {
    phase: signed ? "signed-in" : linking ? "linking" : "welcome",
    server: s.server,
    importWarning: signed ? importWarning() : null,
    account: signed ? s.account ?? null : null,
    hosted: signed ? !!s.hosted : false,
    balance6: signed ? s.balance6 ?? null : null,
    ownAi: signed ? !!s.ownAi : false,
    ai: s.ai,
    onboarded: s.onboarded,
    notify: s.notify !== false,
    mock: s.mock,
    accountId: signed ? s.accountId ?? null : null,
    analytics: app.isPackaged && !s.mock,
  };
}

export function broadcast(): void {
  const s = session();
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("session", s);
}

/**
 * Forget the computer's token (the server already did, or the person disconnected), and what the window kept for the
 * account: the venues' trading keys go with it.
 */
function signOut(): void {
  stopLinking();
  secrets.setToken(null);
  tradeKeys.forgetAll();
  void sessions.defaultSession.clearStorageData({ storages: ["indexdb"] }).catch(() => {});
  store.set({ device: null, account: null, accountId: null, hosted: false, ownAi: false, balance6: null, sessions: {} });
  broadcast();
}
whenSignedOut(signOut);

/** Read the account again: its label, wallet, and whether its agents are hosted. */
export async function refreshMe(): Promise<void> {
  const token = secrets.token();
  if (!token) return;
  try {
    const me = await request<DesktopMe>("/api/desktop/me");
    if (token !== secrets.token()) return;
    store.set({ account: me.account, accountId: typeof me.id === "string" ? me.id : null, hosted: !!me.hosting?.active, ownAi: !!me.aiSource?.own, balance6: typeof me.balance6 === "string" ? me.balance6 : null });
    broadcast();
  } catch { /* signed out, or offline: the next read tries again */ }
}

function stopLinking(): void {
  generation++;
  if (linking?.timer) clearTimeout(linking.timer);
  linking = null;
}

/** The page where the code is typed: on Brokerage itself, whatever address came back with the link. */
function connectPage(url: unknown): string {
  const server = new URL(store.get().server);
  try {
    const u = new URL(String(url));
    if (u.origin === server.origin) return u.toString();
  } catch { /* not an address */ }
  return new URL("/connect", server).toString();
}

/** A new link code: shown in the app, typed in on the site (the page opens in the browser). */
export async function startLink(): Promise<LinkView> {
  stopLinking();
  const attempt = generation;
  if (secrets.token()) throw new ApiFail("This computer is already connected.", 409);
  const got = await request<LinkStart>("/api/desktop/link", { auth: false, body: { name: `Chance Brokerage on ${hostname().replace(/\.local$/, "")}` } });
  if (attempt !== generation) throw new ApiFail("This sign-in was cancelled.", 409);
  const start = { ...got, url: connectPage(got.url) };
  linking = { start, timer: null };
  broadcast();
  void shell.openExternal(start.url);
  const poll = async () => {
    if (!linking || linking.start !== start) return;
    if (Date.now() > start.expiresAt) { stopLinking(); broadcast(); return; }
    try {
      const r = await request<LinkPoll>("/api/desktop/link/poll", { auth: false, body: { device: start.device, secret: start.secret } });
      if (attempt !== generation) return;
      if (r.status === "ready") {
        stopLinking();
        secrets.setToken(r.token);
        store.set({ device: start.device, accountId: null, account: { label: r.account.label, wallet: r.account.wallet, trading: null } });
        await refreshMe();
        if (secrets.token() !== r.token) return;
        // What the computer kept before signing in goes into the account with it.
        await carryTeam();
        broadcast();
        return;
      }
    } catch (e) {
      if (attempt !== generation) return;
      // Expired or turned down on the site: back to the start.
      if (e instanceof ApiFail && (e.status === 410 || e.status === 404)) { stopLinking(); broadcast(); return; }
    }
    if (linking && linking.start === start) linking.timer = setTimeout(() => void poll(), Math.max(1, start.every) * 1000);
  };
  linking.timer = setTimeout(() => void poll(), Math.max(1, start.every) * 1000);
  return { code: start.code, url: start.url, expiresAt: start.expiresAt };
}

export function openLink(): void {
  if (linking) void shell.openExternal(linking.start.url);
}

export function cancelLink(): void {
  stopLinking();
  broadcast();
}

/** Sign this computer out: the server forgets its token first (when it can be reached), then this computer does. */
export async function disconnect(): Promise<void> {
  stopLinking();
  const device = store.get().device;
  const token = secrets.token();
  if (token && device) {
    await request(`/api/desktop/devices/${encodeURIComponent(device)}`, { method: "DELETE", timeoutMs: 10_000 }).catch(() => {
      // Offline, or already disconnected: the site's Settings can still remove this computer.
    });
  }
  if (token === secrets.token() && device === store.get().device) signOut();
}
