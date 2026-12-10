/**
 * When a routine runs next, in the owner's own time zone. Plain Intl, no time-zone library: a local time is turned
 * into an instant by asking Intl what that instant looks like there, twice (so daylight-saving shifts land right).
 * An alert (a price crossing a level, or a market moving fast) has no next time of its own: it runs when the host's
 * watch sees it go off.
 */
import type { Routine, Schedule } from "./types";

/** The shortest gap between runs of an "every" routine, in minutes. */
export const MIN_EVERY = 15;

/** The windows a fast-move alert can look back over, in minutes. */
export const MOVE_WINDOWS = [15, 60, 240, 1440] as const;
/** A fast move it can watch for, in percent. */
export const MIN_MOVE = 0.5;
export const MAX_MOVE = 50;

/** An alert: a routine that runs when a market moves, not at a time. */
export const isAlert = (s: Schedule): s is Extract<Schedule, { kind: "price" | "move" }> => s.kind === "price" || s.kind === "move";

/** A market's name as people say it: "xyz:TSLA" is TSLA. */
export const coinName = (coin: string) => coin.slice(coin.indexOf(":") + 1);

/** A price in dollars, with the cents a small one needs. */
export function priceWords(n: number): string {
  const digits = n >= 1_000 ? 0 : n >= 1 ? 2 : n >= 0.01 ? 4 : 8;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: n >= 1_000 ? 0 : Math.min(2, digits), maximumFractionDigits: digits })}`;
}

/** A window of minutes in words: "an hour", "4 hours", "a day". */
export function windowWords(minutes: number): string {
  if (minutes === 1440) return "a day";
  if (minutes === 60) return "an hour";
  if (minutes % 60 === 0) return `${minutes / 60} hours`;
  return `${minutes} minutes`;
}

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
  if (isAlert(s)) return null;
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
    case "price": {
      const coin = readCoin(o.coin), level = Number(o.level);
      if (!coin || (o.when !== "above" && o.when !== "below") || !Number.isFinite(level) || level <= 0) return null;
      return { kind: "price", coin, when: o.when, level, ...(o.once === true ? { once: true } : {}) };
    }
    case "move": {
      const coin = readCoin(o.coin), pct = Number(o.pct), minutes = Number(o.minutes);
      if (!coin || !Number.isFinite(pct) || pct < MIN_MOVE || pct > MAX_MOVE || !(MOVE_WINDOWS as readonly number[]).includes(minutes)) return null;
      return { kind: "move", coin, pct: Math.round(pct * 10) / 10, minutes };
    }
    default: return null;
  }
}

/** A market's name as sent: letters, digits and a dex's prefix ("xyz:TSLA"). */
function readCoin(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  return /^[A-Za-z0-9][A-Za-z0-9:._-]{0,39}$/.test(s) ? s : null;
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
    case "price": return `When ${coinName(s.coin)} goes ${s.when} ${priceWords(s.level)}${s.once ? ", once" : ""}`;
    case "move": return `When ${coinName(s.coin)} moves ${s.pct}% within ${windowWords(s.minutes)}`;
  }
}

/** The same alert: one changed in its market, side, level or window starts afresh. */
const sameAlert = (a: Schedule, b: Schedule) => isAlert(a) && isAlert(b) && JSON.stringify({ ...a, once: undefined }) === JSON.stringify({ ...b, once: undefined });

/** A routine as sent, checked, with its next run worked out. Null when it isn't one. */
export function readRoutine(v: unknown, tz: string, keep?: Routine): Routine | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, 60) : "";
  const instruction = typeof o.instruction === "string" ? o.instruction.trim().slice(0, 2_000) : "";
  const schedule = readSchedule(o.schedule);
  if (!name || !instruction || !schedule) return null;
  const active = o.active !== false;
  // An alert kept as it was keeps where it stands: ready or not, and a run it already owes.
  const same = !!keep && sameAlert(keep.schedule, schedule);
  return {
    id: keep?.id ?? (typeof o.id === "string" && /^[\w-]{6,40}$/.test(o.id) ? o.id : crypto.randomUUID()),
    name, instruction, schedule, quiet: o.quiet === true, active,
    nextAt: !active ? null : isAlert(schedule) ? (same ? keep?.nextAt ?? null : null) : nextRun(schedule, tz),
    lastAt: keep?.lastAt ?? null,
    runs: keep?.runs ?? [],
    ...(keep?.threadId ? { threadId: keep.threadId } : {}),
    ...(same && keep?.hit ? { hit: keep.hit } : {}),
    ...(same && keep?.armed !== undefined ? { armed: keep.armed } : {}),
    ...(keep?.builtIn ? { builtIn: keep.builtIn } : {}),
  };
}

/** When a routine that just started runs next, and whether it stays on: a one-off, or an alert set to go off once, is done. */
export function afterStart(r: Routine, tz: string): Pick<Routine, "nextAt" | "active"> {
  const done = r.schedule.kind === "once" || (r.schedule.kind === "price" && !!r.schedule.once);
  return { nextAt: done ? null : nextRun(r.schedule, tz), active: done ? false : r.active };
}
