/**
 * How this copy of the app runs. The app people install takes no overrides from its environment or its files: only a
 * development build (run from the source) reads ELECTRON_RENDERER_URL, BROKERAGE_SERVER, BROKERAGE_MOCK and
 * BROKERAGE_UPDATE_FEED. The tour (BROKERAGE_TOUR) runs in any build, on the stand-in server in a throwaway data
 * folder, so it never sees the person's account.
 */
import { app } from "electron";

/** Run from the source, not the app people install. */
export const devBuild = !app.isPackaged;

/** The walk through the screens: the folder its pictures go to. */
export const tourDir = process.env.BROKERAGE_TOUR?.trim() || null;

/** A development build's setting from its environment; the installed app has none. */
export const devEnv = (name: string): string | null => (devBuild ? process.env[name]?.trim() || null : null);
