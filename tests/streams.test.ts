import { describe, expect, it } from "vitest";
import { finish, freshState, readAnthropicLine, readCodexLine } from "../src/main/providers/streams";

describe("Claude Code / Grok stream (Anthropic message shape)", () => {
  it("streams text deltas, keeps the session, and takes the result as the reply", () => {
    const s = freshState();
    const out: string[] = [];
    const lines = [
      { type: "system", subtype: "init", session_id: "sess-1" },
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "**$250**" } } },
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: " in your balance." } } },
      { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "**$250** in your balance." }] } },
      { type: "result", subtype: "success", is_error: false, result: "**$250** in your balance.", session_id: "sess-1" },
    ];
    for (const l of lines) { const t = readAnthropicLine(l, s); if (t) out.push(t); }
    expect(out.join("")).toBe("**$250** in your balance.");
    expect(s.session).toBe("sess-1");
    expect(finish(s, 0, "")).toEqual({ reply: "**$250** in your balance.", error: null });
  });

  it("streams whole messages when the tool sends no deltas", () => {
    const s = freshState();
    expect(readAnthropicLine({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Hi." }] } }, s)).toBe("Hi.");
    expect(finish(s, 0, "").reply).toBe("Hi.");
  });

  it("says why a turn failed", () => {
    const s = freshState();
    readAnthropicLine({ type: "result", subtype: "error_during_execution", is_error: true, result: "Overloaded" }, s);
    expect(finish(s, 1, "").error).toBe("Overloaded");
    expect(finish(freshState(), 1, "line one\nNot logged in").error).toBe("line one Not logged in");
  });
});

describe("Codex exec --json", () => {
  it("reads the thread id and the agent's messages", () => {
    const s = freshState();
    const out: string[] = [];
    for (const l of [
      { type: "thread.started", thread_id: "th-9" },
      { type: "turn.started" },
      { type: "item.completed", item: { id: "i1", type: "mcp_tool_call", server: "brokerage", tool: "get_balances" } },
      { type: "item.completed", item: { id: "i2", type: "agent_message", text: "Done." } },
      { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 3 } },
    ]) { const t = readCodexLine(l, s); if (t) out.push(t); }
    expect(s.session).toBe("th-9");
    expect(out.join("")).toBe("Done.\n\n");
    expect(finish(s, 0, "").reply).toBe("Done.");
  });

  it("reports a failed turn", () => {
    const s = freshState();
    readCodexLine({ type: "turn.failed", error: { message: "rate limited" } }, s);
    expect(finish(s, 1, "").error).toBe("rate limited");
  });

  it("names Grok's reason when it stops before answering", () => {
    const s = freshState();
    readAnthropicLine({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["Not signed in. To authenticate without a browser, run:\n  grok login --device-code"] }, s);
    expect(finish(s, 1, "").error).toBe("Not signed in.");
  });
});
