import { ACCESS, type Access, type Limits } from "./types";

/** The apps a desk's agents act in, by the names the desk keeps its settings under. */
export const DESK_APPS = ["wallet", "perps", "predictions", "spot", "options"] as const;
export type DeskApp = (typeof DESK_APPS)[number];

/** Only an explicitly cleared limit means unlimited. Reject malformed or fractional cents. */
export function parseLimit(value: unknown): number | null | undefined {
  if (value === null || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim();
  if (!/^(?:\d+(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(text)) return undefined;
  const amount = Number(text.replace(",", "."));
  return amount > 0 && amount <= 1_000_000 ? amount : undefined;
}

/** Access and limits as sent, the ones that check out. */
export function readRules(o: Record<string, unknown>): { access?: Partial<Record<DeskApp, Access>>; limits?: Limits } {
  const out: { access?: Partial<Record<DeskApp, Access>>; limits?: Limits } = {};
  if (o.access && typeof o.access === "object") {
    const acc: Partial<Record<DeskApp, Access>> = {};
    for (const app of DESK_APPS) {
      const x = (o.access as Record<string, unknown>)[app];
      if (typeof x === "string" && (ACCESS as readonly string[]).includes(x)) acc[app] = x as Access;
    }
    out.access = acc;
  }
  if (o.limits && typeof o.limits === "object") {
    const l = o.limits as Record<string, unknown>;
    const perTrade = parseLimit(l.perTrade), perDay = parseLimit(l.perDay);
    if (perTrade !== undefined && perDay !== undefined) out.limits = { perTrade, perDay };
  }
  return out;
}

/** A choice made before linking an account cannot grant autonomous trading. */
export function restrictedAccess(access: Partial<Record<DeskApp, Access>> = {}) {
  const safe = { ...access };
  for (const app of DESK_APPS) if (safe[app] === "full") safe[app] = "ask";
  return safe;
}
