import { describe, expect, it } from "vitest";
import { optionsOf } from "../src/main/bridge";
import { windowMay } from "../src/main/window-routes";

describe("what the window may call", () => {
  it("calls Brokerage's routes as they're written", () => {
    for (const p of ["/api/harness/agents", "/api/harness/agents/abc/chat?thread=x", "/api/balance", "/api/pm/markets/will-it-rain%20today"]) expect(windowMay(p), p).toBe(true);
  });

  it("never the desktop's own routes, however they're spelled", () => {
    const no = [
      "/api/desktop/agents/a/call", "/api/desktop/link", "/api/Desktop/me", "/api/desktop",
      "/api/harness/../desktop/agents/a/call", "/api/harness/%2e%2e/desktop/me", "/api/harness/.%2E/desktop/me", "/api/./desktop/me",
      "/api//desktop/me", "/api/harness%2f..%2fdesktop/me", "/api\\desktop\\me",
      "/admin", "//evil.example/api/x", "https://evil.example/api/x", "", "api/harness/agents",
    ];
    for (const p of no) expect(windowMay(p), p).toBe(false);
    expect(windowMay(42)).toBe(false);
  });
});

describe("an agent's question", () => {
  it("never offers an approval card's buttons as answers", () => {
    expect(optionsOf([{ label: "Allow" }, { label: "Allow it to run" }, "Yes, go ahead"])).toEqual([{ label: "Allow it to run" }, { label: "Yes, go ahead" }]);
    expect(optionsOf(["Deny.", { label: "hold to send" }])).toEqual([]);
  });
});
