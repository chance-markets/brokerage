/**
 * Groups' daily round, told outside the window: while this computer is signed in, it asks Brokerage every 20 seconds
 * which of the person's groups take calls now, and each round they haven't called yet rings once (a click opens the
 * group). A round already called or over, or a group they turned the ping off for, never rings.
 */
import { roundPing } from "./notify";
import { request } from "./server";
import { secrets } from "./store";

/** A round taking calls, as /api/groups/live has it. */
export interface LiveRound {
  group: string;
  name: string;
  round: string;
  endsAt: number;
  called: boolean;
  pings?: boolean;
}

const EVERY_MS = 20_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Rounds already rung, so each rings once however often it's seen. */
const rung = new Set<string>();
let started = false;

export function startGroupPings(): void {
  if (started) return;
  started = true;
  void loop();
}

async function loop(): Promise<void> {
  for (;;) {
    if (secrets.token()) {
      try {
        const r = await request<{ live?: LiveRound[] }>("/api/groups/live", { timeoutMs: 15_000 });
        for (const x of r?.live ?? []) ringFor(x);
      } catch {
        // Brokerage away, or the account's agents off: the next look tries again.
      }
    }
    await pause(EVERY_MS);
  }
}

/** Ring a round once, while it takes calls and theirs isn't in. True when it rang. */
export function ringFor(x: LiveRound, now = Date.now()): boolean {
  if (x.called || x.pings === false || x.endsAt <= now || rung.has(x.round)) return false;
  rung.add(x.round);
  if (rung.size > 200) rung.delete(rung.values().next().value!);
  roundPing(x);
  return true;
}
