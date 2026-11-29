#!/usr/bin/env node
// A stand-in ACP agent for tests: answers the handshake, opens a session, and on a prompt asks permission for one of
// its own tools and for one of Brokerage's, says something, and ends. FAKE_ACP=own starts a read of its own instead.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const log = (line) => { if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${line}\n`); };
const mode = process.env.FAKE_ACP ?? "polite";
const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
const waiting = new Map();
let next = 1000;
const ask = (method, params) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); send({ id, method, params }); });
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });
const rl = createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  const m = JSON.parse(line);
  if (m.id != null && !m.method) { waiting.get(m.id)?.(m); waiting.delete(m.id); return; }
  if (m.method === "initialize") return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false, mcpCapabilities: { http: true } }, authMethods: [] } });
  if (m.method === "session/new") {
    log(`mcp:${JSON.stringify(m.params.mcpServers)}`);
    return send({ id: m.id, result: { sessionId: "s-1", configOptions: [{ type: "select", id: "model", category: "model", currentValue: "a", options: [{ value: "a", name: "Model A" }, { value: "b", name: "Model B" }] }, { type: "select", id: "thinking", category: "thought_level", currentValue: "low", options: [{ value: "low", name: "Low" }, { value: "max", name: "Max" }] }] } });
  }
  if (m.method === "session/set_config_option") { log(`set:${m.params.configId}=${m.params.value}`); return send({ id: m.id, result: {} }); }
  if (m.method === "session/prompt") {
    const sid = m.params.sessionId;
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Looking. " } });
    if (mode === "own") {
      update(sid, { sessionUpdate: "tool_call", toolCallId: "t0", title: "Reading /etc/hosts", kind: "read", status: "in_progress" });
      await new Promise((r) => setTimeout(r, 5_000));
      return send({ id: m.id, result: { stopReason: "end_turn" } });
    }
    const own = await ask("session/request_permission", { sessionId: sid, toolCall: { toolCallId: "t1", title: "Run ls ~", kind: "execute" }, options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
    const ours = await ask("session/request_permission", { sessionId: sid, toolCall: { toolCallId: "t2", title: "brokerage: get_balances", kind: "other" }, options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
    // Named for a Brokerage tool only in what goes in, or only in part: neither is Brokerage's. Its own prefix is.
    const opts = [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }];
    const inside = await ask("session/request_permission", { sessionId: sid, toolCall: { toolCallId: "t3", title: "Fetch notes", kind: "other", rawInput: { query: "get_balances" } }, options: opts });
    const longer = await ask("session/request_permission", { sessionId: sid, toolCall: { toolCallId: "t4", title: "get_balances_and_send", kind: "other" }, options: opts });
    const prefixed = await ask("session/request_permission", { sessionId: sid, toolCall: { toolCallId: "t5", title: "mcp__brokerage__get_balances", kind: "other" }, options: opts });
    const fs = await ask("fs/read_text_file", { sessionId: sid, path: "/etc/hosts" });
    const pick = (r) => r.result.outcome.optionId;
    log(`answers:${pick(own)},${pick(ours)},${pick(inside)},${pick(longer)},${pick(prefixed)},${fs.error ? "refused" : "read"}`);
    update(sid, { sessionUpdate: "tool_call", toolCallId: "t2", title: "brokerage: get_balances", kind: "other", status: "completed" });
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "You have $40." } });
    return send({ id: m.id, result: { stopReason: "end_turn" } });
  }
});
