/**
 * Routines on this computer: when the account's agents aren't hosted by Chance, their routines run here while the app
 * is open, each at its time in the owner's time zone. Brokerage keeps each routine's next time (a run from here moves
 * it on, as a hosted run does); this computer only remembers which run it started, so none starts twice. When the
 * agents are hosted, Chance's servers run the routines and this stays out of the way.
 */
import type { TeamView } from "@shared/views";
import type { Routine } from "@shared/harness/types";
import { nextRun } from "@shared/harness/schedule";
import { busy, startTurn } from "./agents";
import { request } from "./server";
import { aiFor, secrets, store } from "./store";
import { zoneHere } from "./zone";

const TICK = 30_000;
let team: { at: number; agents: TeamView["agents"] } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

async function agents(fresh = false): Promise<TeamView["agents"]> {
  if (!fresh && team && Date.now() - team.at < 60_000) return team.agents;
  const r = await request<TeamView>("/api/harness/agents");
  team = { at: Date.now(), agents: r.agents };
  return r.agents;
}

export const local = () => !!secrets.token() && (!store.get().hosted || !!store.get().ownAi);

/** When a routine runs next: Brokerage's time, unless that run already started here (then the one after it). */
function dueOf(r: Routine, tz: string, createdAt: number): number | null {
  const done = store.get().routineDone[r.id];
  const due = r.nextAt ?? nextRun(r.schedule, tz, r.lastAt ?? createdAt);
  if (due == null) return null;
  return done != null && due <= done ? nextRun(r.schedule, tz, done) : due;
}

async function tick(): Promise<void> {
  if (!local()) return;
  let list: TeamView["agents"];
  try { list = await agents(); } catch { return; }
  const now = Date.now();
  for (const a of list) {
    const tz = a.timeZone || zoneHere();
    // An agent with no AI here (none picked for it, and no default) can't run its routines on this computer.
    if (!aiFor(a.id).provider) continue;
    for (const r of a.routines ?? []) {
      if (!r.active) continue;
      const due = dueOf(r, tz, a.createdAt);
      // Missed while the app was closed: it runs once now, then on its schedule.
      if (due == null || due > now || busy(a.id)) continue;
      store.set({ routineDone: { ...store.get().routineDone, [r.id]: due } });
      // The same words a hosted run starts with.
      const started = startTurn(a.id, `Routine "${r.name}": ${r.instruction}`, { routine: r });
      const ran = [{ agent: a.name, routine: r.name, at: now, result: started.ok ? "started" : started.error ?? "didn't start" }, ...store.get().ran].slice(0, 30);
      store.set({ ran });
      // Brokerage moves the routine on once the run is in: read the team again soon after.
      team = null;
    }
  }
}

export function startRoutines(): void {
  if (timer) return;
  timer = setInterval(() => void tick(), TICK);
  setTimeout(() => void tick(), 5_000);
}

export async function routineStatus(): Promise<{ local: boolean; next: { agent: string; routine: string; at: number }[]; ran: { agent: string; routine: string; at: number; result: string }[] }> {
  const s = store.get();
  let list: TeamView["agents"] = [];
  try { if (secrets.token()) list = await agents(true); } catch { /* offline */ }
  const next = list.flatMap((a) => (a.routines ?? []).filter((r) => r.active).map((r) => ({ agent: a.name, routine: r.name, at: dueOf(r, a.timeZone || zoneHere(), a.createdAt) ?? 0 })))
    .filter((x) => x.at > 0).sort((x, y) => x.at - y.at).slice(0, 10);
  return { local: local(), next, ran: s.ran };
}
