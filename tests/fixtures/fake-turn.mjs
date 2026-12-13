#!/usr/bin/env node
// Exercise the real child process, per-turn MCP bridge, approval and streaming paths.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const config = process.argv[process.argv.indexOf("--mcp-config") + 1];
const bridge = JSON.parse(readFileSync(config)).mcpServers.brokerage;
const prompt = readFileSync(0, "utf8");
const rpc = (method, params = {}, headers = {}) => fetch(bridge.url, {
  method: "POST",
  headers: { "content-type": "application/json", ...bridge.headers, ...headers },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
});
const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).json();
assert.equal((await rpc("ping", {}, { Authorization: "Bearer other" })).status, 401);
assert.equal((await rpc("ping", {}, { Origin: "https://example.test" })).status, 401);
assert.equal((await call("not_in_this_turn", {})).error.code, -32602);
const tools = (await (await rpc("tools/list")).json()).result.tools;
console.log(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Working" } } }));
let reply = "OK";
if (prompt.includes("run-question") && !process.argv.includes("--resume")) {
  assert(tools.some(t => t.name === "ask_user"));
  reply = (await call("ask_user", { question: "Which color?", options: ["blue", "green"] })).result.content[0].text;
} else if (prompt.includes("run-approval")) {
  const result = await call("fixture_tool", { label: "example" });
  reply = result.result.isError ? "Refused" : result.result.content[0].text;
} else if (process.argv.includes("--resume")) {
  reply = "Resumed";
}
console.log(JSON.stringify({ type: "result", subtype: "success", session_id: "fixture-1", result: reply }));
