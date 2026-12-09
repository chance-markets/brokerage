/**
 * How this copy of the app runs. The app people install takes no overrides from its environment or its files: only a
 * development build (run from the source) reads ELECTRON_RENDERER_URL, BROKERAGE_SERVER, BROKERAGE_MOCK and
 * BROKERAGE_UPDATE_FEED.
 */
import { app } from "electron";

/** Run from the source, not the app people install. */
export const devBuild = !app.isPackaged;

/** A development build's setting from its environment; the installed app has none. */
export const devEnv = (name: string): string | null => (devBuild ? process.env[name]?.trim() || null : null);
