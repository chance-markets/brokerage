import { describe, expect, it } from "vitest";
import { optionsOf } from "../src/main/bridge";
import { grokConfig } from "../src/main/providers";

describe("the agent's own tools", () => {
  it("reads a question's answers in the web's shape, and plain labels too", () => {
    expect(optionsOf([{ label: "Check my balance", detail: "Everything, fresh" }, "Find movers", { detail: "no label" }, "fourth"]))
      .toEqual([{ label: "Check my balance", detail: "Everything, fresh" }, { label: "Find movers" }]);
    expect(optionsOf(undefined)).toEqual([]);
  });
});

describe("Grok's folder config", () => {
  it("serves Brokerage with the token from the environment and turns the person's other servers off", () => {
    const toml = grokConfig("http://127.0.0.1:5555/mcp", [
      { name: "liquid-co-invest", url: "https://coinvest.example/mcp" },
      { name: "files", command: "npx", args: ["-y", "server-filesystem", "/tmp"] },
      { name: "odd" },
    ]);
    expect(toml).toContain('[mcp_servers.brokerage]\nurl = "http://127.0.0.1:5555/mcp"');
    expect(toml).toContain('headers = { "Authorization" = "Bearer ${BROKERAGE_MCP_TOKEN}" }');
    expect(toml).toContain('[mcp_servers."liquid-co-invest"]\nurl = "https://coinvest.example/mcp"\nenabled = false');
    expect(toml).toContain('[mcp_servers."files"]\ncommand = "npx"\nargs = ["-y","server-filesystem","/tmp"]\nenabled = false');
    expect(toml).not.toContain("odd");
    expect(toml).not.toMatch(/cbk_|Bearer [A-Za-z0-9]/);
  });
});
