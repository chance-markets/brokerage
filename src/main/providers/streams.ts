/**
 * Reading what the AI tools print during a turn. Claude Code's stream-json and Grok's streaming-messages-json are both
 * the Anthropic Messages shape (whole messages, plus `stream_event` deltas); Codex prints its own JSONL events.
 */

import type { AiLimit } from "@shared/ipc";

export interface StreamState {
  /** The plan's limits, when the tool said them during the turn. */
  limit: AiLimit | null;
  session: string | null;
  /** The last whole assistant text seen, the reply when the tool doesn't name one. */
  lastText: string;
  /** The final reply, when the tool says it. */
  result: string | null;
  error: string | null;
  /** Deltas came in, so whole messages aren't streamed again. */
  sawDeltas: boolean;
}

export const freshState = (): StreamState => ({ limit: null, session: null, lastText: "", result: null, error: null, sawDeltas: false });

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Claude Code's rate_limit_info: allowed, allowed_warning or rejected, when the limit that binds resets (Unix
 * seconds), and each window's share used (five_hour, seven_day).
 */
export function limitOf(info: unknown): AiLimit | null {
  const i = info as J | null;
  if (!i || typeof i !== "object") return null;
  const status = i.status === "rejected" ? "out" : i.status === "allowed_warning" ? "warning" : i.status === "allowed" ? "allowed" : null;
  if (!status) return null;
  const w = (i.unifiedWindows ?? {}) as J;
  const win = (x: unknown) => {
    const used = num((x as J | null)?.utilization), resets = num((x as J | null)?.resetsAt);
    return used != null && resets != null ? { used, resetsAt: resets * 1000 } : undefined;
  };
  let session = win(w.five_hour), week = win(w.seven_day);
  // Without the windows: the one the tool named.
  const used = num(i.utilization), resets = num(i.resetsAt);
  if (!session && !week && used != null && resets != null) {
    if (i.rateLimitType === "five_hour") session = { used, resetsAt: resets * 1000 };
    else if (typeof i.rateLimitType === "string" && i.rateLimitType.startsWith("seven_day")) week = { used, resetsAt: resets * 1000 };
  }
  return { status, resetsAt: resets != null ? resets * 1000 : null, ...(session ? { session } : {}), ...(week ? { week } : {}), at: Date.now() };
}

/**
 * A tool's own words for a plan used up (any tool), with when it opens again where they say: Claude's "resets 3pm" or
 * "|1786147200", Codex's "try again in 2 hours" or "try again at 5:00 PM". Null when they're about something else.
 */
export function outOfPlan(text: string, now = Date.now()): { resetsAt: number | null } | null {
  if (!/usage limit|limit reached|hit your (usage )?limit|reached your (usage )?limit|out of (usage|credits|quota)|quota (exceeded|exhausted)|exceeded your (current )?quota/i.test(text)) return null;
  const epoch = /\|(\d{10})\b/.exec(text);
  if (epoch) return { resetsAt: Number(epoch[1]) * 1000 };
  const inn = /try again in\s+(?:(\d+)\s*days?)?\s*(?:(\d+)\s*h(?:ours?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?/i.exec(text);
  if (inn && (inn[1] || inn[2] || inn[3])) return { resetsAt: now + ((Number(inn[1] ?? 0) * 24 + Number(inn[2] ?? 0)) * 60 + Number(inn[3] ?? 0)) * 60_000 };
  const at = /(?:resets?|try again at|until)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (at) {
    let h = Number(at[1]) % 12;
    if (!at[3] && Number(at[1]) === 12) h = 12;
    if (at[3]?.toLowerCase() === "pm") h += 12;
    if (!at[3] && Number(at[1]) > 12) h = Number(at[1]);
    const d = new Date(now);
    d.setHours(h, Number(at[2] ?? 0), 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return { resetsAt: d.getTime() };
  }
  return { resetsAt: null };
}

type J = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : null);

/** The text blocks of an Anthropic-format message. */
function textOf(message: unknown): string {
  const content = (message as J | null)?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => ((b as J)?.type === "text" ? str((b as J).text) ?? "" : "")).join("");
}

/**
 * One line of Claude Code (stream-json) or Grok (streaming-messages-json). Returns any reply text to stream.
 */
export function readAnthropicLine(e: J, s: StreamState): string {
  const sid = str(e.session_id) ?? str(e.sessionId);
  if (sid) s.session = sid;
  // The plan's limits, said along the way, or with an error that's about them.
  const said = e.type === "rate_limit_event" ? e.rate_limit_info : (e.api_error_params as J | undefined)?.rate_limit_info;
  if (said) s.limit = limitOf(said) ?? s.limit;
  switch (e.type) {
    case "stream_event": {
      const ev = e.event as J | undefined;
      const delta = ev?.delta as J | undefined;
      if (ev?.type === "content_block_delta" && delta?.type === "text_delta" && typeof delta.text === "string") {
        s.sawDeltas = true;
        return delta.text;
      }
      return "";
    }
    case "assistant":
    case "message": {
      const msg = (e.message as J | undefined) ?? e;
      if (((msg.role as string | undefined) ?? "assistant") !== "assistant") return "";
      const text = textOf(msg);
      if (text) s.lastText = text;
      // A tool that didn't stream deltas: the whole message is the stream.
      return s.sawDeltas ? "" : text;
    }
    case "result": {
      const r = str(e.result);
      if (r != null) s.result = r;
      if (e.is_error === true || (typeof e.subtype === "string" && e.subtype.startsWith("error"))) {
        // Grok lists what went wrong in `errors` ("Not signed in. …"): its first line is the reason.
        const listed = Array.isArray(e.errors) ? e.errors.map((x) => (typeof x === "string" ? x : str((x as J)?.message) ?? "")).find(Boolean) : null;
        const reason = listed?.split("\n")[0]?.trim();
        s.error = r || str(e.error) || reason?.match(/^[^.]+\./)?.[0] || reason || "The AI stopped with an error.";
      }
      return "";
    }
    case "error": {
      const err = e.error as J | string | undefined;
      s.error = (typeof err === "string" ? err : str((err as J | undefined)?.message)) ?? str(e.message) ?? "The AI stopped with an error.";
      return "";
    }
    default:
      return "";
  }
}

/** One JSONL event of `codex exec --json`. Returns any reply text to stream. */
export function readCodexLine(e: J, s: StreamState): string {
  switch (e.type) {
    case "thread.started": {
      const id = str(e.thread_id);
      if (id) s.session = id;
      return "";
    }
    case "item.completed": {
      const item = e.item as J | undefined;
      if (item?.type === "agent_message" && typeof item.text === "string") {
        s.lastText = item.text;
        return `${item.text}\n\n`;
      }
      return "";
    }
    case "turn.failed": {
      s.error = str((e.error as J | undefined)?.message) ?? "The AI couldn't finish this turn.";
      return "";
    }
    case "error": {
      s.error = str(e.message) ?? "The AI stopped with an error.";
      return "";
    }
    default:
      return "";
  }
}

/** What the turn came to: the reply, or why it stopped. */
export function finish(s: StreamState, code: number | null, stderr: string): { reply: string; error: string | null } {
  const reply = (s.result ?? s.lastText).trim();
  if (s.error) return { reply, error: s.error };
  if (code !== 0 && !reply) {
    const tail = stderr.trim().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300);
    return { reply, error: tail || "The AI stopped before it answered." };
  }
  return { reply, error: null };
}
