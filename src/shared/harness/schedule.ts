/**
 * When a routine runs next, in the owner's own time zone. Plain Intl, no time-zone library: a local time is turned
 * into an instant by asking Intl what that instant looks like there, twice (so daylight-saving shifts land right).
 */
import type { Routine, Schedule } from "./types";

/** The shortest gap between runs of an "every" routine, in minutes. */
export const MIN_EVERY = 15;

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** How far `tz` is ahead of UTC at instant `t` (ms). */
function offset(t: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(t));
  const get = (k: string) => Number(parts.find((p) => p.type === k)?.value ?? 0);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second")) - (t - (t % 1000));
}

/** The instant a local date and time in `tz` falls on. */
function at(y: number, m: number, d: number, hh: number, mm: number, tz: string): number {
  const wall = Date.UTC(y, m, d, hh, mm);
  let t = wall - offset(wall, tz);
  t = wall - offset(t, tz);
  return t;
}

/** The local calendar date (and weekday, 0 Sunday) of instant `t` in `tz`. */
function localDay(t: number, tz: string): { y: number; m: number; d: number; wd: number } {
  const local = new Date(t + offset(t, tz));
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate(), wd: local.getUTCDay() };
}

/** The first run strictly after `after`, or null when there's none (a one-off already past). */
export function nextRun(s: Schedule, tz: string, after = Date.now()): number | null {
  if (s.kind === "once") return s.at > after ? s.at : null;
  if (s.kind === "every") return after + Math.max(MIN_EVERY, s.minutes) * 60_000;
  const [, hh, mm] = HHMM.exec(s.time) ?? [];
  if (hh == null) return null;
  const today = localDay(after, tz);
  for (let i = 0; i < 9; i++) {
    const base = Date.UTC(today.y, today.m, today.d + i);
    const day = new Date(base);
    const wd = day.getUTCDay();
    if (s.kind === "weekdays" && (wd === 0 || wd === 6)) continue;
    if (s.kind === "weekly" && wd !== s.day) continue;
    const t = at(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), Number(hh), Number(mm), tz);
    if (t > after) return t;
  }
  return null;
}

/** A schedule as sent, checked. Null when it isn't one. */
export function readSchedule(v: unknown): Schedule | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const time = typeof o.time === "string" && HHMM.test(o.time) ? o.time : null;
  switch (o.kind) {
    case "every": {
      const n = Number(o.minutes);
      return Number.isInteger(n) && n >= MIN_EVERY && n <= 7 * 24 * 60 ? { kind: "every", minutes: n } : null;
    }
    case "daily": return time ? { kind: "daily", time } : null;
    case "weekdays": return time ? { kind: "weekdays", time } : null;
    case "weekly": {
      const day = Number(o.day);
      return time && Number.isInteger(day) && day >= 0 && day <= 6 ? { kind: "weekly", day, time } : null;
    }
    case "once": {
      const t = Number(o.at);
      return Number.isFinite(t) && t > Date.now() - 60_000 ? { kind: "once", at: t } : null;
    }
    default: return null;
  }
}

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** A schedule in a few plain words: "Every day at 08:00". */
export function scheduleWords(s: Schedule): string {
  switch (s.kind) {
    case "every": return s.minutes % 60 === 0 ? `Every ${s.minutes / 60 === 1 ? "hour" : `${s.minutes / 60} hours`}` : `Every ${s.minutes} minutes`;
    case "daily": return `Every day at ${s.time}`;
    case "weekdays": return `Weekdays at ${s.time}`;
    case "weekly": return `${DAYS[s.day]} at ${s.time}`;
    case "once": return `Once, ${new Date(s.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`;
  }
}

/** A routine as sent, checked, with its next run worked out. Null when it isn't one. */
export function readRoutine(v: unknown, tz: string, keep?: Routine): Routine | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, 60) : "";
  const instruction = typeof o.instruction === "string" ? o.instruction.trim().slice(0, 2_000) : "";
  const schedule = readSchedule(o.schedule);
  if (!name || !instruction || !schedule) return null;
  const active = o.active !== false;
  return {
    id: keep?.id ?? (typeof o.id === "string" && /^[\w-]{6,40}$/.test(o.id) ? o.id : crypto.randomUUID()),
    name, instruction, schedule, quiet: o.quiet === true, active,
    nextAt: active ? nextRun(schedule, tz) : null,
    lastAt: keep?.lastAt ?? null,
    runs: keep?.runs ?? [],
  };
}
