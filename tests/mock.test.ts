import { describe, expect, it } from "vitest";
import { mockRequest } from "../dev/mock";

const T = "cbk_test_token";

/** Link a computer the way the app does and hand back its token and device id. */
async function linked(): Promise<{ token: string; device: string }> {
  const start = (await mockRequest("/api/desktop/link", "POST", { name: "test" })).json as { device: string; secret: string };
  await new Promise((r) => setTimeout(r, 5_100));
  const ready = (await mockRequest("/api/desktop/link/poll", "POST", { device: start.device, secret: start.secret })).json as { token: string };
  return { token: ready.token, device: start.device };
}

describe("the stand-in server", () => {
  it("shows a private profile, three invites and the same Stars offer in a connected window", async () => {
    const read = async (path: string) => (await mockRequest(path, "GET", undefined, T)).json;
    expect(await read("/api/profile?quick=1")).toMatchObject({ public: false, invites: [{ used: false }, { used: false }, { used: false }] });
    expect(await read("/api/profile/available?username=chance")).toEqual({ available: false });
    await mockRequest("/api/profile", "PATCH", { username: "test_user", nickname: "Test", level: 10 }, T);
    expect(await read("/api/profile")).toMatchObject({ username: "test_user", nickname: "Test", level: 8 });
    expect(await read("/api/harness/credits")).toMatchObject({ credits: { firstTopUpBonusPct: 10, packs: [
      { usd: 5, bonusStars: 50 }, { usd: 10, bonusStars: 100 }, { usd: 25, bonusStars: 250 },
    ] } });
  });

  it("keeps the owner's badge pins in order and rejects locked, duplicate and forged ranks", async () => {
    const pin = (pinned: unknown) => mockRequest("/api/profile", "PATCH", { pinned }, T);
    const badges = [{ id: "trader", rank: 5 }, { id: "voice", rank: 5 }, { id: "perps", rank: 4 }];
    expect((await pin(["trader", "voice", "perps"])).json).toMatchObject({ badges });
    for (const invalid of [["connector"], ["voice", "voice"], ["unknown"], ["voice", "trader", "veteran", "collector"], badges]) {
      expect((await pin(invalid)).status).toBe(400);
    }
    expect((await mockRequest("/api/profile?badges=2&quick=1", "GET", undefined, T)).json).toMatchObject({
      badges, achievements: expect.arrayContaining([
        { id: "voice", value: 2415, rank: 5 }, { id: "volume", value: 824250, rank: 5 },
        { id: "versatile", value: 4250, rank: 3 }, { id: "stars", value: 0, rank: 0 },
      ]),
    });
    expect((await pin([])).json).toMatchObject({ badges: [] });
  });

  it("links a computer only with the device's own secret", async () => {
    const start = await mockRequest("/api/desktop/link", "POST", { name: "test" });
    expect(start.status).toBe(201);
    const s = start.json as { device: string; secret: string; code: string };
    expect(s.code).toMatch(/^MOCK-/);
    const wrong = await mockRequest("/api/desktop/link/poll", "POST", { device: s.device, secret: "nope" });
    expect(wrong.status).toBe(410);
    const pending = await mockRequest("/api/desktop/link/poll", "POST", { device: s.device, secret: s.secret });
    expect(pending.json).toEqual({ status: "pending" });
  });

  it("refuses a computer without a token, and one that signed out, as the server does", async () => {
    const none = await mockRequest("/api/desktop/me", "GET", undefined, null);
    expect(none.status).toBe(401);
    expect((none.json as { kind: string }).kind).toBe("device");
    const { token, device } = await linked();
    expect((await mockRequest("/api/desktop/me", "GET", undefined, token)).status).toBe(200);
    expect((await mockRequest(`/api/desktop/devices/${device}`, "DELETE", undefined, token)).status).toBe(200);
    const after = await mockRequest("/api/desktop/me", "GET", undefined, token);
    expect(after.status).toBe(401);
    expect((after.json as { kind: string }).kind).toBe("device");
  }, 10_000);

  it("asks for the owner's yes before money moves, and holds the agent's limit", async () => {
    const ask = (await mockRequest("/api/desktop/agents/trader/call", "POST", { callId: "c", name: "place_prediction", args: { market: "Fed cut", outcome: "yes", amount: "25" } }, T)).json as { state: string; summary: string };
    expect(ask.state).toBe("ask");
    expect(ask.summary).toContain("$25.00");
    const done = (await mockRequest("/api/desktop/agents/trader/call", "POST", { callId: "c", name: "place_prediction", args: { market: "Fed cut", outcome: "yes", amount: "25" }, approved: true }, T)).json as { state: string };
    expect(done.state).toBe("done");
    const over = (await mockRequest("/api/desktop/agents/trader/call", "POST", { callId: "d", name: "place_prediction", args: { amount: "500" } }, T)).json as { state: string };
    expect(over.state).toBe("blocked");
  });

  it("writes a turn into the agent's chat, and a quiet routine run into nothing", async () => {
    await mockRequest("/api/desktop/agents/scout/turn", "POST", { user: "What moved?", reply: "HYPE led.", calls: [{ name: "get_perps_movers", args: {}, state: "done", result: "HYPE +12%" }], provider: "claude" }, T);
    await mockRequest("/api/desktop/agents/scout/turn", "POST", { calls: [{ name: "no_update", args: {}, state: "done" }], provider: "codex", routine: "r-morning", quiet: true }, T);
    const r = (await mockRequest("/api/harness/agents/scout", "GET", undefined, T)).json as { chat: { messages: { role: string; text: string }[]; needsStep: boolean } };
    const texts = r.chat.messages.map((m) => `${m.role}:${m.text}`);
    expect(texts).toContain("user:What moved?");
    expect(texts[texts.length - 1]).toBe("assistant:HYPE led.");
    expect(r.chat.needsStep).toBe(false);
  });

  it("has a new agent owe its welcome, and a starter not", async () => {
    const starter = (await mockRequest("/api/harness/agents/strategist", "GET", undefined, T)).json as { chat: { needsStep: boolean } };
    expect(starter.chat.needsStep).toBe(false);
    const made = (await mockRequest("/api/harness/agents", "POST", { draft: { name: "Odds", title: "Predictions", look: "lilac", instructions: "Finds mispriced markets." } }, T)).json as { agent: { id: string } };
    const fresh = (await mockRequest(`/api/harness/agents/${made.agent.id}`, "GET", undefined, T)).json as { chat: { needsStep: boolean } };
    expect(fresh.chat.needsStep).toBe(true);
  });

  it("keeps Self Improvement in the web's shapes and rules", async () => {
    const v = (await mockRequest("/api/improve", "GET", undefined, T)).json as { candidates: { id: string; agent: unknown; source: string }[]; looksLeft: number };
    expect(v.candidates[0].agent).toEqual({ name: "Trader", look: "trader" });
    expect(v.looksLeft).toBeGreaterThan(0);
    const id = v.candidates[0].id;
    expect((await mockRequest(`/api/improve/${id}`, "POST", { action: "approve", text: "short" }, T)).status).toBe(400);
    const approved = (await mockRequest(`/api/improve/${id}`, "POST", { action: "approve" }, T)).json as { lesson: { status: string; reviewedAt: number } };
    expect(approved.lesson.status).toBe("approved");
    expect((await mockRequest(`/api/improve/${id}`, "POST", { action: "reject" }, T)).status).toBe(409);
    const proposed = (await mockRequest("/api/desktop/agents/chief/call", "POST", { callId: "p", name: "propose_lesson", args: { text: "Say amounts in dollars first.", why: "Asked twice." } }, T)).json as { state: string };
    expect(proposed.state).toBe("done");
    const after = (await mockRequest("/api/improve", "GET", undefined, T)).json as { candidates: { source: string }[] };
    expect(after.candidates[0].source).toBe("desktop");
  });
});
