import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cancelLink, disconnect, refreshMe, session, startLink } from "../src/main/session";
import { openFeed, request } from "../src/main/server";
import { route } from "../src/main/api";

const state = vi.hoisted(() => ({
  token: null as string | null,
  saved: {} as Record<string, unknown>,
  opened: vi.fn(),
  carry: vi.fn(),
  transport: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "0.0" },
  BrowserWindow: { getAllWindows: () => [] },
  session: { defaultSession: { clearStorageData: async () => {} } },
  shell: { openExternal: state.opened },
}));
vi.mock("../src/main/store", () => ({
  secrets: { token: () => state.token, setToken: (v: string | null) => { state.token = v; } },
  store: { get: () => state.saved, set: (patch: object) => Object.assign(state.saved, patch) },
}));
vi.mock("../src/main/keys", () => ({ tradeKeys: { forgetAll: vi.fn() } }));
vi.mock("../src/main/claim", () => ({ carryTeam: state.carry, importWarning: () => null }));
vi.mock("../src/main/connector-routes", () => ({ connectorRoute: async () => undefined }));
vi.mock("../src/main/connectors", () => ({}));
vi.mock("../src/main/local/api", () => ({ localRequest: async () => { throw new Error("local only"); } }));

const code = () => Response.json({ url: "https://local.test/connect", device: "device", secret: "test",
  every: 1, code: "123", expiresAt: Date.now() + 30_000 });
function pending() {
  let reply!: (r: Response) => void;
  state.transport.mockReturnValueOnce(new Promise<Response>((resolve) => { reply = resolve; }));
  return reply;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", state.transport);
  state.token = null;
  state.saved = { server: "https://local.test", onboarded: true };
});
afterEach(() => {
  cancelLink();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("cancelling while the link starts prevents a late browser launch", async () => {
  const reply = pending();
  const link = startLink();
  cancelLink();
  reply(code());
  await expect(link).rejects.toMatchObject({ status: 409 });
  expect(state.opened).not.toHaveBeenCalled();
  expect(session().phase).toBe("welcome");
});

it("a late ready reply cannot reconnect a cancelled computer or carry its team", async () => {
  state.transport.mockResolvedValueOnce(code());
  const reply = pending();
  await startLink();
  await vi.advanceTimersByTimeAsync(1000);
  expect(state.transport).toHaveBeenCalledTimes(2);
  cancelLink();
  reply(Response.json({ status: "ready", token: "old", account: { wallet: "old" } }));
  await vi.advanceTimersByTimeAsync(1);
  expect(session().phase).toBe("welcome");
  expect(state.token).toBeNull();
  expect(state.carry).not.toHaveBeenCalled();
});

it("a superseded link cannot cancel a newer one", async () => {
  state.transport.mockResolvedValueOnce(code());
  const reply = pending();
  await startLink();
  await vi.advanceTimersByTimeAsync(1000);
  state.transport.mockResolvedValueOnce(code());
  await startLink();
  reply(Response.json({ error: "expired" }, { status: 410 }));
  await vi.advanceTimersByTimeAsync(1);
  expect(session().phase).toBe("linking");
});

it("forgetting an account wins over an in-flight profile read", async () => {
  state.token = "old";
  Object.assign(state.saved, { accountId: "old", device: "here" });
  const reply = pending();
  const profile = refreshMe();
  state.transport.mockResolvedValueOnce(Response.json({ ok: true }));
  await disconnect();
  reply(Response.json({ id: "old", account: { label: "old" }, balance6: "15" }));
  await profile;
  expect(state.saved).toMatchObject({ account: null, accountId: null, balance6: null, device: null });
});

it("a delayed device rejection is scoped to the token that made the request", async () => {
  state.token = "old";
  const reply = pending();
  const old = request("/api/balance");
  state.token = "new";
  reply(Response.json({ kind: "device" }, { status: 401 }));
  await expect(old).rejects.toMatchObject({ kind: "session-changed" });
  expect(state.token).toBe("new");
  state.transport.mockResolvedValueOnce(Response.json({ kind: "device" }, { status: 401 }));
  await expect(request("/api/balance")).rejects.toMatchObject({ kind: "signed-out" });
  expect(state.token).toBeNull();
});

it("only public market reads leave the computer before sign-in and no bearer token is attached", async () => {
  for (const path of ["/api/oc/tokens?q=ETH", "/api/oc/token", "/api/oc/chart", "/api/pm/feed"]) {
    state.transport.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(route(path)).resolves.toEqual({ ok: true });
  }
  for (const path of ["/api/balance", "/api/oc/tokens/private", "/api/moves", "/api/pm/account"]) {
    await expect(route(path)).rejects.toThrow("local only");
  }
  await expect(route("/api/pm/feed", { body: {} })).rejects.toThrow("local only");
  await expect(route("/api/pm/feed", { method: "DELETE" })).rejects.toThrow("local only");
  const signal = new AbortController().signal;
  await expect(openFeed("/api/balance", signal)).rejects.toMatchObject({ status: 403 });
  state.transport.mockResolvedValueOnce(new Response("data: prices"));
  expect((await openFeed("/api/pm/prices?ids=1", signal)).ok).toBe(true);
  expect(state.transport).toHaveBeenCalledTimes(5);
  for (const [, init] of state.transport.mock.calls) expect(init.headers).not.toHaveProperty("authorization");
});
