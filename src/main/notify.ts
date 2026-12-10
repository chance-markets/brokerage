/**
 * What waits on the owner, told outside the window. An agent waiting for their yes, or asking them something, rings a
 * notification at once, unless that very chat is in front of them; an agent's reply shows a quiet one while the app
 * isn't in front (answers to what they sent here, and routine reports). The dock counts what waits (on Windows, a
 * number over the taskbar button). Clicking a notification opens that chat, and a wait's notification is taken away
 * once it's answered, so none is left saying a yes is needed when it no longer is.
 *
 * Nothing here can answer: the yes is given in the chat, where a send still takes the hold.
 */
import { BrowserWindow, Notification, app, nativeImage, type NativeImage } from "electron";
import { plainLine } from "./local/team";

/** Where a chat is: an agent's (its main chat, or another of its own), or a room. */
export type ChatPlace = { agent: string; starter?: string | null; thread?: string | null } | { room: string };

/** A call waiting on the owner, as a running turn holds it. */
export interface Wait {
  /** The call's id. */
  id: string;
  /** The turn it's in: whatever still waits when that turn ends goes with it. */
  turn: string;
  kind: "yes" | "question";
  /** The agent asking. */
  who: string;
  /** What it wants: the move in its own words, or its question. */
  line: string;
  place: ChatPlace;
  /** The room it's asking in, by name. */
  room?: string;
}

/** An agent's reply that the owner may not have seen. */
export interface Reply {
  place: ChatPlace;
  who: string;
  /** The routine it reports for, or the room it answered in. */
  about?: string;
  text: string;
}

export interface Words { title: string; subtitle?: string; body: string }

/** What a shown notification can be asked to do: what the app keeps of one. */
export interface Note {
  close(): void;
  on(event: "click", fn: () => void): unknown;
}

/** A line cut to fit a notification: at a word, with an ellipsis. */
export function clip(text: string, max: number): string {
  const s = text.replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

export function waitWords(w: Wait): Words {
  return {
    title: w.kind === "yes" ? `${w.who} needs your yes` : `${w.who} asks`,
    ...(w.room ? { subtitle: w.room } : {}),
    body: clip(w.line, 240),
  };
}

export function replyWords(r: Reply): Words {
  return { title: r.who, ...(r.about ? { subtitle: r.about } : {}), body: clip(plainLine(r.text), 240) };
}

/** Where the window opens a chat: the web's own addresses (a starter by its role). */
export function hrefOf(p: ChatPlace): string {
  if ("room" in p) return `/agents/rooms/${encodeURIComponent(p.room)}`;
  return `/agents/${encodeURIComponent(p.starter ?? p.agent)}${p.thread ? `/${encodeURIComponent(p.thread)}` : ""}`;
}

/** One key per chat: a chat's newest reply takes the place of its last one. */
const keyOf = (p: ChatPlace) => ("room" in p ? `room:${p.room}` : `agent:${p.agent}:${p.thread ?? ""}`);

/** Whether the window's address is that chat. */
export function showing(path: string, p: ChatPlace): boolean {
  const room = path.match(/^\/agents\/rooms\/([^/]+)\/?$/);
  if ("room" in p) return !!room && decodeURIComponent(room[1]) === p.room;
  if (room) return false;
  const m = path.match(/^\/agents\/([^/]+)(?:\/([^/]+))?\/?$/);
  if (!m) return false;
  const ref = decodeURIComponent(m[1]);
  const chat = m[2] ? decodeURIComponent(m[2]) : null;
  return (ref === p.agent || (!!p.starter && ref === p.starter)) && chat === (p.thread ?? null);
}

/* ── the window, the system's notifications and the badge, as this module reaches them ── */

const supported = () => typeof Notification?.isSupported === "function" && Notification.isSupported();
const mac = process.platform === "darwin";

/**
 * Has the system ask the person, once, whether the app may notify them. Electron asks the moment the app first reaches
 * for notifications and doesn't wait for the answer, so if that moment were an agent's first yes, its notification
 * would be refused while macOS asks. The app asks once it's set up instead, and every start after that (macOS asks
 * only the first time).
 */
export function askOnce(): void {
  try { if (typeof Notification?.isSupported === "function") Notification.isSupported(); } catch { /* none on this system */ }
}

export const notifyHooks = {
  /** The person keeps the app's notifications on (Settings). Off, nothing rings; the dock still counts what waits. */
  enabled: (): boolean => true,
  /** The app's window, when it has one. */
  window: (): BrowserWindow | null => null,
  /** Show the window at a chat (made again first if it was closed). */
  open: (_href: string): void => {},
  /** The person has the app in front of them. */
  front(): boolean {
    const w = notifyHooks.window();
    return !!w && !w.isDestroyed() && w.isVisible() && !w.isMinimized() && w.isFocused();
  },
  /** Where the window is now. */
  path(): string | null {
    const w = notifyHooks.window();
    if (!w || w.isDestroyed()) return null;
    try { return new URL(w.webContents.getURL()).pathname; } catch { return null; }
  },
  /** Hand a notification to the system. Null when it can't show one. */
  show(words: Words, sound: boolean, group: string): Note | null {
    if (!supported()) return null;
    const n = new Notification({
      // Only macOS has a line under the title: elsewhere it joins the title.
      title: mac || !words.subtitle ? words.title : `${words.title} · ${words.subtitle}`,
      ...(mac && words.subtitle ? { subtitle: words.subtitle } : {}),
      body: words.body,
      silent: !sound,
      groupId: group,
    });
    n.show();
    return n;
  },
  /** Put the count on the dock (Linux: the launcher). Windows has the taskbar's overlay instead. */
  setBadge(n: number): void {
    if (typeof app.setBadgeCount === "function") app.setBadgeCount(n);
  },
};

/** The person is looking at that chat right now. */
const looking = (p: ChatPlace) => {
  if (!notifyHooks.front()) return false;
  const path = notifyHooks.path();
  return !!path && showing(path, p);
};

/* ── what waits, and what was shown ── */

const waits = new Map<string, { w: Wait; note: Note | null }>();
/** Each chat's latest reply notification. Kept, so the system doesn't drop it before it's read. */
const replies = new Map<string, { place: ChatPlace; note: Note }>();

/** How many calls wait on the owner now. */
export const waitingCount = () => waits.size;

function ring(words: Words, sound: boolean, place: ChatPlace, done: () => void): Note | null {
  if (!notifyHooks.enabled()) return null;
  let note: Note | null = null;
  try {
    note = notifyHooks.show(words, sound, keyOf(place));
  } catch {
    return null;
  }
  note?.on("click", () => {
    done();
    notifyHooks.open(hrefOf(place));
  });
  return note;
}

/** A call starts waiting on the owner. */
export function waiting(w: Wait): void {
  if (waits.has(w.id)) return;
  const entry: { w: Wait; note: Note | null } = { w, note: null };
  waits.set(w.id, entry);
  if (!looking(w.place)) entry.note = ring(waitWords(w), true, w.place, () => { entry.note = null; });
  badge();
}

/** It stopped waiting: answered, turned down, or its turn ended. */
export function answered(id: string): void {
  const e = waits.get(id);
  if (!e) return;
  waits.delete(id);
  try { e.note?.close(); } catch { /* already gone */ }
  badge();
}

/** A turn ended: anything of it still waiting goes. */
export function turnEnded(turn: string): void {
  for (const [id, e] of waits) if (e.w.turn === turn) answered(id);
}

/** An agent replied: a quiet notification, unless the person has the app in front of them. */
export function replied(r: Reply): void {
  if (!r.text.trim() || notifyHooks.front()) return;
  const key = keyOf(r.place);
  const before = replies.get(key);
  if (before) {
    replies.delete(key);
    try { before.note.close(); } catch { /* already gone */ }
  }
  const note = ring(replyWords(r), false, r.place, () => { if (replies.get(key)?.note === note) replies.delete(key); });
  if (note) replies.set(key, { place: r.place, note });
}

/** The person looked: replies from the chat in front of them are read, so their notifications go. */
export function seen(): void {
  const path = notifyHooks.path();
  if (!path || !notifyHooks.front()) return;
  for (const [key, r] of replies) {
    if (!showing(path, r.place)) continue;
    replies.delete(key);
    try { r.note.close(); } catch { /* already gone */ }
  }
}

/** A group's daily round, open for calls: its ping, with sound (two minutes is short). A click opens the group. */
export function roundPing(r: { group: string; name: string }): void {
  const href = `/groups/${r.group}`;
  // Turned off, or already looking at the group (its own clock says it).
  if (!notifyHooks.enabled() || (notifyHooks.front() && notifyHooks.path() === href)) return;
  try {
    const note = notifyHooks.show({ title: "Time to take a Chance", subtitle: r.name, body: "2 minutes to make your call and see your friends'." }, true, `round:${r.group}`);
    note?.on("click", () => notifyHooks.open(href));
  } catch {
    // The system said no: the app's own banner still shows it.
  }
}

/** The app is closing: every wait goes with its turn. */
export function clearWaits(): void {
  for (const id of [...waits.keys()]) answered(id);
}

/* ── the count ── */

let drawn = 0;

function badge(): void {
  const n = waits.size;
  if (process.platform === "win32") { void overlay(n); return; }
  try { notifyHooks.setBadge(n); } catch { /* no badge on this system */ }
}

/** Windows: the count over the taskbar button, drawn by the window (it has the fonts). */
async function overlay(n: number): Promise<void> {
  const w = notifyHooks.window();
  if (!w || w.isDestroyed()) return;
  const mine = ++drawn;
  if (!n) { w.setOverlayIcon(null, ""); return; }
  const img = await countImage(w, n).catch(() => null);
  if (mine !== drawn || w.isDestroyed() || !img || img.isEmpty()) return;
  w.setOverlayIcon(img, n === 1 ? "One thing waits for you" : `${n} things wait for you`);
}

/**
 * The count as a small round badge, drawn at 32 pixels for the taskbar to scale: white digits on red, the colour
 * every system's own badges use, centred on the digits' real height rather than the font's box.
 */
export async function countImage(w: BrowserWindow, n: number): Promise<NativeImage> {
  const label = n > 9 ? "9+" : String(n);
  const url: string = await w.webContents.executeJavaScript(`(() => {
    const c = document.createElement("canvas");
    c.width = 32; c.height = 32;
    const g = c.getContext("2d");
    g.fillStyle = "#d02a24";
    g.beginPath(); g.arc(16, 16, 15.5, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#ffffff";
    g.font = "700 ${label.length > 1 ? 16 : 20}px 'Segoe UI', system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    const m = g.measureText(${JSON.stringify(label)});
    const left = m.actualBoundingBoxLeft, right = m.actualBoundingBoxRight;
    const up = m.actualBoundingBoxAscent, down = m.actualBoundingBoxDescent;
    g.fillText(${JSON.stringify(label)}, 16 + (left - right) / 2, 16 + (up - down) / 2);
    return c.toDataURL("image/png");
  })()`);
  return nativeImage.createFromDataURL(url);
}
