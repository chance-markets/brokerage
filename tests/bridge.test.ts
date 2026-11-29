import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it } from "vitest";
import { ASK_USER, startBridge, type Bridge } from "../src/main/bridge";

let bridge: Bridge | null = null;
afterEach(() => { bridge?.close(); bridge = null; });

const connect = async (b: Bridge, token = b.token) => {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(b.url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
};

describe("the bridge to Brokerage's tools", () => {
  it("lists the tools and hands each call to the agent loop", async () => {
    const seen: [string, Record<string, unknown>][] = [];
    bridge = await startBridge(
      [{ name: "get_balances", title: "Read balances", description: "The balance.", input_schema: { type: "object", properties: {} } }, ASK_USER],
      async (name, args) => { seen.push([name, args]); return { text: name === "get_balances" ? "Balance $250.00" : "nope", isError: name !== "get_balances" }; },
    );
    const client = await connect(bridge);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["get_balances", "ask_user"]);
    const r = await client.callTool({ name: "get_balances", arguments: {} });
    expect(r.content).toEqual([{ type: "text", text: "Balance $250.00" }]);
    expect(r.isError).toBeFalsy();
    const no = await client.callTool({ name: "ask_user", arguments: { question: "Which?" } });
    expect(no.isError).toBe(true);
    expect(seen).toEqual([["get_balances", {}], ["ask_user", { question: "Which?" }]]);
    await client.close();
  });

  it("turns away anyone without its token", async () => {
    bridge = await startBridge([ASK_USER], async () => ({ text: "x" }));
    const res = await fetch(bridge.url, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer wrong" }, body: "{}" });
    expect(res.status).toBe(401);
    expect(bridge.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  });
});
