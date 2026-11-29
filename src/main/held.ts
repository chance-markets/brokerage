/**
 * What this computer holds for the owner in turns it runs for their web chats (when they chose their own AI): a yes
 * or a question waiting here. Only this computer can take that answer, so the account is told of each, and the web
 * chat says where it waits and counts it: everything held, whenever that changes, and again every 15 seconds while
 * anything waits (the account forgets what isn't said again within 45). One word at a time, the latest winning, so
 * an older list never lands after a newer one.
 */
import type { HeldWait } from "@shared/contract";
import { request } from "./server";
import { secrets } from "./store";

const AGAIN_MS = 15_000;

const held = new Map<string, HeldWait & { turn: string }>();
/** The turns that held anything: only they wait for the account to hear they're over. */
const turns = new Set<string>();
let timer: ReturnType<typeof setInterval> | null = null;
/** The word on its way, and whether anything changed since it left. */
let sending: Promise<void> | null = null;
let changed = false;

/** Everything held now, oldest first, as the account is told it. */
export const heldNow = (): HeldWait[] => [...held.values()].map(({ turn: _turn, ...w }) => w);

/** Tell the account what's held now. Settles once that's been said (or couldn't be: the next word says it again). */
function tell(): Promise<void> {
  changed = true;
  if (!sending) {
    sending = (async () => {
      while (changed) {
        changed = false;
        if (!secrets.token()) continue;
        await request("/api/desktop/runner", { body: { waits: heldNow() }, timeoutMs: 8_000 }).catch(() => {});
      }
    })().finally(() => {
      sending = null;
      if (changed) void tell();
    });
  }
  return sending;
}

/** Said again every so often while anything waits, and no more once nothing does. */
function beat(): void {
  if (held.size && !timer) {
    timer = setInterval(() => void tell(), AGAIN_MS);
    timer.unref?.();
  } else if (!held.size && timer) {
    clearInterval(timer);
    timer = null;
  }
}

/** A turn for the web starts waiting on the owner. */
export function hold(w: HeldWait, turn: string): void {
  if (held.has(w.id)) return;
  held.set(w.id, { ...w, turn });
  turns.add(turn);
  beat();
  void tell();
}

/** It stopped waiting: answered, turned down, or the AI went on without it. */
export function release(id: string): void {
  if (!held.delete(id)) return;
  beat();
  void tell();
}

/**
 * A turn ended: whatever of it was still held goes. Settles once the account knows (a room reads what waits in it
 * straight after a turn, to know whether to go on).
 */
export function turnOver(turn: string): Promise<void> {
  if (!turns.delete(turn)) return Promise.resolve();
  let gone = 0;
  for (const [id, w] of held) if (w.turn === turn) { held.delete(id); gone++; }
  // Its yeses were all answered already: the word that said so may still be on its way.
  if (!gone) return sending ?? Promise.resolve();
  beat();
  return tell();
}
