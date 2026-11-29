/**
 * New versions of the app. Chance publishes each one beside the downloads, and the app looks for one a little after
 * it opens and every few hours after that. A newer one shows in the sidebar; Settings downloads it when the person
 * presses Download, then restarts into it. A downloaded version also goes in the next time the app quits. Only a
 * packaged Mac build updates itself, from Chance's downloads, and only to a version signed by Chance. A development
 * build can be pointed at another feed (BROKERAGE_UPDATE_FEED) to look for versions there; a release is tried first
 * by building it with that feed's address in place of Chance's.
 */
import { app, type BrowserWindow } from "electron";
import updater from "electron-updater";
import type { UpdateState } from "@shared/ipc";
import { devEnv } from "./mode";

const { autoUpdater } = updater;
const FIRST = 15_000;
const EVERY = 4 * 60 * 60_000;
const feed = devEnv("BROKERAGE_UPDATE_FEED");

let state: UpdateState = { current: app.getVersion(), next: null, phase: "none", percent: null, checkedAt: null, can: false };
let windowOf: () => BrowserWindow | null = () => null;

function set(s: Partial<UpdateState>): void {
  state = { ...state, ...s };
  const w = windowOf();
  if (w && !w.isDestroyed()) w.webContents.send("update", state);
}

export const updateState = (): UpdateState => state;
/** The phase now: events change it while a look or a download is under way. */
const phase = (): UpdateState["phase"] => state.phase;

/** Looks now, unless a version is already on its way in or nothing here updates itself. */
export async function checkUpdate(): Promise<UpdateState> {
  if (!state.can || state.phase === "checking" || state.phase === "downloading" || state.phase === "ready") return state;
  // A version already found stays in view while it looks again.
  if (state.phase === "none") set({ phase: "checking" });
  try {
    const r = await autoUpdater.checkForUpdates();
    // The events have said what came of it; a look that found nothing or failed ends quietly here.
    if (!r?.isUpdateAvailable && phase() === "checking") set({ phase: "none", next: null, checkedAt: Date.now() });
  } catch {
    if (phase() === "checking") set({ phase: state.next ? "available" : "none" });
  }
  return state;
}

/** Downloads the newer version the person asked for. */
export async function downloadUpdate(): Promise<UpdateState> {
  if (!state.can || !state.next || (state.phase !== "available" && state.phase !== "failed")) return state;
  set({ phase: "downloading", percent: 0 });
  try {
    await autoUpdater.downloadUpdate();
  } catch {
    if (phase() === "downloading") set({ phase: "failed", percent: null });
  }
  return state;
}

/** Quits and opens the downloaded version. */
export function installUpdate(): void {
  if (state.phase === "ready") autoUpdater.quitAndInstall();
}

export function startUpdates(o: { window: () => BrowserWindow | null; tour: boolean }): void {
  windowOf = o.window;
  const can = process.platform === "darwin" && !o.tour && (app.isPackaged || !!feed);
  state = { ...state, can };
  if (!can) return;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  if (feed) {
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.setFeedURL({ provider: "generic", url: feed });
  }
  autoUpdater.on("update-available", (info) => {
    if (state.phase === "downloading" || state.phase === "ready") return;
    set({ phase: "available", next: info.version, checkedAt: Date.now() });
  });
  autoUpdater.on("update-not-available", () => {
    if (state.phase === "checking" || state.phase === "available" || state.phase === "failed") set({ phase: "none", next: null, checkedAt: Date.now() });
  });
  autoUpdater.on("download-progress", (p) => set({ phase: "downloading", percent: Math.max(0, Math.min(100, Math.round(p.percent))) }));
  autoUpdater.on("update-downloaded", (info) => set({ phase: "ready", next: info.version, percent: null }));
  autoUpdater.on("error", () => {
    if (state.phase === "downloading") set({ phase: "failed", percent: null });
  });
  setTimeout(() => void checkUpdate(), FIRST);
  setInterval(() => void checkUpdate(), EVERY);
}
