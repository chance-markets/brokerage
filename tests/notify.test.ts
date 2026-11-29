import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp", setBadgeCount: () => true },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class { static isSupported() { return false; } },
  nativeImage: { createFromDataURL: () => ({ isEmpty: () => true }) },
}));

let notify: typeof import("../src/main/notify");

/** What the system was handed, and what the app did with it. */
interface Shown { title: string; subtitle?: string; body: string; sound: boolean; group: string; closed: boolean; click: () => void }
const shown: Shown[] = [];
const badge: number[] = [];
const opened: string[] = [];
let front = false;
let path = "/home";

beforeAll(async () => {
  notify = await import("../src/main/notify");
  notify.notifyHooks.show = (words, sound, group) => {
    const s: Shown = { ...words, sound, group, closed: false, click: () => {} };
    shown.push(s);
    return { close: () => { s.closed = true; }, on: (_e, fn) => { s.click = fn; } };
  };
  notify.notifyHooks.setBadge = (n) => { badge.push(n); };
  notify.notifyHooks.front = () => front;
  notify.notifyHooks.path = () => path;
  notify.notifyHooks.open = (href) => { opened.push(href); };
});

beforeEach(() => {
  notify.clearWaits();
  shown.length = 0;
  badge.length = 0;
  opened.length = 0;
  front = false;
  path = "/home";
});

const trader = { agent: "a-trader", starter: "trader", thread: null };
const yes = (id: string, place: import("../src/main/notify").ChatPlace = trader, turn = "turn-1"): import("../src/main/notify").Wait =>
  ({ id, turn, kind: "yes", who: "Trader", line: "Move $25.00 from your balance to Predictions. It lands about $25.00.", place });

describe("where a chat is", () => {
  it("opens a starter by its role, another chat and a room by their ids", () => {
    expect(notify.hrefOf(trader)).toBe("/agents/trader");
    expect(notify.hrefOf({ agent: "a-1", thread: "t-9" })).toBe("/agents/a-1/t-9");
    expect(notify.hrefOf({ room: "r-1" })).toBe("/agents/rooms/r-1");
  });

  it("knows the chat on screen by the agent's id or role, and its chat", () => {
    expect(notify.showing("/agents/trader", trader)).toBe(true);
    expect(notify.showing("/agents/a-trader", trader)).toBe(true);
    expect(notify.showing("/agents/trader/t-2", trader)).toBe(false);
    expect(notify.showing("/agents/a-1/t-9", { agent: "a-1", thread: "t-9" })).toBe(true);
    expect(notify.showing("/agents/rooms/r-1", { room: "r-1" })).toBe(true);
    expect(notify.showing("/agents/rooms/r-1", trader)).toBe(false);
    expect(notify.showing("/perps", trader)).toBe(false);
  });
});

describe("the words", () => {
  it("says who needs the yes and what for, as the chat's card does", () => {
    expect(notify.waitWords(yes("c1"))).toEqual({ title: "Trader needs your yes", body: "Move $25.00 from your balance to Predictions. It lands about $25.00." });
    expect(notify.waitWords({ ...yes("c2"), kind: "question", who: "Chief", line: "Place the three legs now?", room: "Fed week" }))
      .toEqual({ title: "Chief asks", subtitle: "Fed week", body: "Place the three legs now?" });
  });

  it("gives a reply as plain words, cut at a word", () => {
    const w = notify.replyWords({ place: trader, who: "Scout", about: "Morning brief", text: `**BTC** is up 3% overnight. ${"Your SOL long holds. ".repeat(20)}` });
    expect(w.title).toBe("Scout");
    expect(w.subtitle).toBe("Morning brief");
    expect(w.body.startsWith("BTC is up 3% overnight.")).toBe(true);
    expect(w.body.length).toBeLessThanOrEqual(240);
    expect(w.body.endsWith("…")).toBe(true);
    expect(w.body).not.toMatch(/\s…$/);
  });
});

describe("waiting on the owner", () => {
  it("rings with sound, counts it, opens its chat on a click, and takes it away once answered", () => {
    notify.waiting(yes("c1"));
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ title: "Trader needs your yes", sound: true });
    expect(badge.at(-1)).toBe(1);
    shown[0].click();
    expect(opened).toEqual(["/agents/trader"]);
    notify.waiting(yes("c2"));
    expect(badge.at(-1)).toBe(2);
    notify.answered("c2");
    expect(shown[1].closed).toBe(true);
    expect(badge.at(-1)).toBe(1);
    notify.answered("c1");
    expect(badge.at(-1)).toBe(0);
    expect(notify.waitingCount()).toBe(0);
  });

  it("rings nothing for the chat in front of the person, but still counts it", () => {
    front = true;
    path = "/agents/trader";
    notify.waiting(yes("c1"));
    expect(shown).toHaveLength(0);
    expect(badge.at(-1)).toBe(1);
    // In the app, on another screen: it rings.
    path = "/perps";
    notify.waiting(yes("c2"));
    expect(shown).toHaveLength(1);
    // The chat on screen, but the app isn't in front: it rings.
    front = false;
    path = "/agents/trader";
    notify.waiting(yes("c3"));
    expect(shown).toHaveLength(2);
  });

  it("lets go of everything a turn left waiting when it ends", () => {
    notify.waiting(yes("c1", trader, "turn-a"));
    notify.waiting(yes("c2", trader, "turn-b"));
    notify.turnEnded("turn-a");
    expect(notify.waitingCount()).toBe(1);
    expect(shown[0].closed).toBe(true);
    expect(shown[1].closed).toBe(false);
  });

  it("asks once per call", () => {
    notify.waiting(yes("c1"));
    notify.waiting(yes("c1"));
    expect(shown).toHaveLength(1);
    expect(notify.waitingCount()).toBe(1);
  });
});

describe("asking the system", () => {
  it("reaches for notifications once set up, so macOS asks before an agent's first yes", async () => {
    const { Notification } = await import("electron");
    const asked = vi.spyOn(Notification, "isSupported");
    notify.askOnce();
    expect(asked).toHaveBeenCalledTimes(1);
    asked.mockRestore();
  });
});

describe("replies", () => {
  const brief = { place: { agent: "a-scout", starter: "scout" }, who: "Scout", about: "Morning brief", text: "BTC is up 3% overnight." };

  it("show quietly while the app isn't in front, one per chat", () => {
    notify.replied(brief);
    expect(shown[0]).toMatchObject({ title: "Scout", subtitle: "Morning brief", sound: false });
    notify.replied({ ...brief, text: "And ETH is flat." });
    expect(shown[0].closed).toBe(true);
    expect(shown).toHaveLength(2);
    expect(badge).toHaveLength(0);
  });

  it("show nothing while the app is in front", () => {
    front = true;
    notify.replied(brief);
    expect(shown).toHaveLength(0);
  });

  it("go once the person opens that chat", () => {
    notify.replied(brief);
    notify.replied({ place: trader, who: "Trader", text: "Placed." });
    front = true;
    path = "/agents/scout";
    notify.seen();
    expect(shown[0].closed).toBe(true);
    expect(shown[1].closed).toBe(false);
  });
});
