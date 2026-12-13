import { beforeAll, describe, expect, it, vi } from "vitest";
import { connectNative } from "../src/renderer/src/desktop/native";
import { invoke } from "@tauri-apps/api/core";

const events = new Map<string, (event: { payload: unknown[] }) => void>();
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: unknown[] }) => void) => {
    events.set(name, handler);
    return () => events.delete(name);
  },
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));

beforeAll(async () => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("document", { addEventListener: vi.fn() });
  await connectNative();
});

describe("the webview bridge", () => {
  it("subscribes before a feed can deliver its first chunk", async () => {
    const received = vi.fn();
    const off = window.brokerage.stream.onChunk(received);
    vi.mocked(invoke).mockImplementationOnce(async () => {
      events.get("stream")!({ payload: [1, "data: 123"] });
      return { id: 1 };
    });
    expect(await window.brokerage.stream.open("/api/pm/prices")).toEqual({ id: 1 });
    expect(received).toHaveBeenCalledWith(1, "data: 123");
    off();
    events.get("stream")!({ payload: [1, null] });
    expect(received).toHaveBeenCalledTimes(1);
  });

  it("preserves native API errors and cancellations", async () => {
    vi.mocked(invoke).mockRejectedValueOnce({ error: "Account changed", kind: "session-changed", status: 409 });
    await expect(window.brokerage.api("/api/harness/agents")).rejects.toMatchObject({
      message: "Account changed", kind: "session-changed", status: 409,
    });
  });

  it("keeps actions and their arguments together", async () => {
    const api = window.brokerage;
    await api.keys.signLogin("dv", "key", "1733000000000");
    expect(invoke).toHaveBeenLastCalledWith("keys", { request: { action: "signLogin", venue: "dv", slot: "key", message: "1733000000000" } });
    await api.chat.answer({ agent: "chief" }, "call-a", { approve: false });
    expect(invoke).toHaveBeenLastCalledWith("chat", { request: { action: "answer", target: { agent: "chief" }, callId: "call-a", answer: { approve: false } } });
    await api.connectors.setForAgent("a", ["b"]);
    expect(invoke).toHaveBeenLastCalledWith("connectors", { request: { action: "setForAgent", agentId: "a", ids: ["b"] } });
  });

  it("preserves two independent chat subscriptions", () => {
    const left = vi.fn(), right = vi.fn();
    const a = window.brokerage.chat.onEvent(left), b = window.brokerage.chat.onEvent(right);
    a();
    events.get("chat")!({ payload: ["agent:a", { type: "done" }] });
    expect(left).not.toHaveBeenCalled();
    expect(right).toHaveBeenCalledWith("agent:a", { type: "done" });
    b();
  });
});
