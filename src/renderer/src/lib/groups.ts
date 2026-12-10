/**
 * Groups as the browser sees them (the server's views in ../server/groups): a member is a name and a key of their own
 * in the group, never an account id.
 */
import type { Look } from "@/harness/types";

export type Risk = "careful" | "balanced" | "bold";
export type GroupRole = "host" | "admin" | "member";

export interface MemberView {
  key: string;
  name: string;
  role: GroupRole;
  you: boolean;
  agent: { name: string; look: Look | null } | null;
  /** Posted in today's round (while it runs). */
  called: boolean;
}

export interface RoundView {
  id: string;
  state: "open" | "live";
  endsAt: number;
  closesAt: number;
  /** How many have posted in it, and whether you have. */
  calls: number;
  called: boolean;
}

export interface LinkView {
  id: string;
  code: string;
  once: boolean;
  uses: number;
  works: boolean;
  at: number;
}

export interface GroupView {
  id: string;
  name: string;
  round: boolean;
  paused: boolean;
  members: MemberView[];
  you: { key: string; role: GroupRole; name: string; perCall: number; risk: Risk; pings: boolean; agent: { id: string; name: string; look: Look; thread: string | null } | null };
  today: RoundView | null;
  links: LinkView[];
  last: { at: number; text: string } | null;
  unread: number;
  updatedAt: number;
}

export interface LiveRound {
  group: string;
  name: string;
  round: string;
  endsAt: number;
  called: boolean;
  /** They want the group's ping outside the page (the desktop's notification, the browser's). */
  pings: boolean;
}

export interface TradeLine {
  id: string;
  app: string | null;
  summary: string | null;
  usd: number | null;
  state: "pending" | "running" | "done" | "refused" | "denied";
  /** Waiting for its owner's yes. */
  asks: boolean;
  /** What came back, for its owner only. */
  result: string | null;
}

export interface ResultsView {
  roundId: string;
  day: string;
  usd: number;
  pnl: number;
  calls: { key: string; name: string; text: string; usd: number; pnl: number; you: boolean }[];
}

export type PostView =
  | {
      kind: "post";
      id: string;
      at: number;
      by: string | null;
      name: string | null;
      you: boolean;
      text: string;
      hidden?: boolean;
      /** Their agent traded it: a call (and the one for a round). */
      call?: { round: boolean };
      event?: "created" | "joined" | "left" | "removed" | "round" | "round-over" | "results" | "renamed";
      results?: ResultsView;
    }
  | {
      kind: "agent";
      id: string;
      at: number;
      by: string;
      name: string;
      you: boolean;
      agent: { name: string; look: Look };
      text: string;
      trades: TradeLine[];
    };

export interface ScoreView {
  key?: string;
  name?: string;
  you?: boolean;
  calls: number;
  usd: number;
  pnl: number;
  ret: number;
  wins: number;
  closed: number;
  best: { pnl: number; text: string } | null;
  streak: number;
}

export interface ScoresView {
  period: "week" | "month" | "all";
  by: "usd" | "pct";
  people: (ScoreView & { key: string; name: string; you: boolean })[];
  group: ScoreView;
}

export type FeedItem =
  | { kind: "call"; id: string; at: number; group: { id: string; name: string }; name: string | null; you: boolean; text: string }
  | { kind: "results"; id: string; at: number; group: { id: string; name: string }; results: { usd: number; pnl: number; calls: number } }
  | { kind: "trade"; id: string; at: number; group: { id: string; name: string }; name: string; you: boolean; label: string; side: "long" | "short" | "buy"; venue: "perps" | "predictions" | "spot"; usd: number; closed: boolean; pnl: number | null };

export const RISK_WORDS: Record<Risk, { name: string; line: string }> = {
  careful: { name: "Careful", line: "1x on Perps, out at about +5% or -3%." },
  balanced: { name: "Balanced", line: "Up to 2x, out at about +8% or -5%." },
  bold: { name: "Bold", line: "Up to 5x, out at about +15% or -10%." },
};

/** Dollars, signed when it's a result: +$1.20, -$0.20. */
export function signedUsd(n: number): string {
  const s = `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return n > 0.004 ? `+${s}` : n < -0.004 ? `-${s}` : s;
}

export function signedPct(n: number): string {
  const p = Math.abs(n * 100);
  const s = `${p.toLocaleString("en-US", { maximumFractionDigits: p < 10 ? 1 : 0 })}%`;
  return n > 0.0005 ? `+${s}` : n < -0.0005 ? `-${s}` : s;
}

/** "Ana, Dev and you", from a group's members. */
export function peopleLine(members: MemberView[]): string {
  const names = [...members.filter((m) => !m.you).map((m) => m.name), ...(members.some((m) => m.you) ? ["you"] : [])];
  if (names.length <= 1) return names[0] === "you" ? "Just you so far" : names[0] ?? "";
  if (names.length <= 4) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

/** Seconds left as m:ss. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const groupHref = (id: string) => `/groups/${id}`;
export const linkOf = (code: string) => (typeof window !== "undefined" ? `${window.location.origin}/g/${code}` : `/g/${code}`);
