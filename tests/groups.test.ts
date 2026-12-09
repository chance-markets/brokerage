import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp", setBadgeCount: () => true, isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class { static isSupported() { return false; } },
  nativeImage: { createFromDataURL: () => ({ isEmpty: () => true }) },
  safeStorage: { isEncryptionAvailable: () => false },
}));

let notify: typeof import("../src/main/notify");
let groups: typeof import("../src/main/groups");

interface Shown { title: string; subtitle?: string; body: string; sound: boolean; group: string; click: () => void }
const shown: Shown[] = [];
const opened: string[] = [];
let front = false;
let path = "/home";

beforeAll(async () => {
  notify = await import("../src/main/notify");
  groups = await import("../src/main/groups");
  notify.notifyHooks.show = (words, sound, group) => {
    const s: Shown = { ...words, sound, group, click: () => {} };
    shown.push(s);
    return { close: () => {}, on: (_e, fn) => { s.click = fn; } };
  };
  notify.notifyHooks.front = () => front;
  notify.notifyHooks.path = () => path;
  notify.notifyHooks.open = (href) => { opened.push(href); };
});

beforeEach(() => {
  shown.length = 0;
  opened.length = 0;
  front = false;
  path = "/home";
});

const now = 1_000_000;
const round = (id: string, x: Partial<import("../src/main/groups").LiveRound> = {}) => ({ group: "g-1", name: "Night Owls", round: id, endsAt: now + 90_000, called: false, pings: true, ...x });

describe("a group's round, rung on this computer", () => {
  it("rings once per round, with sound, and a click opens the group", () => {
    expect(groups.ringFor(round("r-1"), now)).toBe(true);
    expect(groups.ringFor(round("r-1"), now + 20_000)).toBe(false);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ title: "Time to take a Chance", subtitle: "Night Owls", sound: true, group: "round:g-1" });
    shown[0].click();
    expect(opened).toEqual(["/groups/g-1"]);
  });

  it("never rings a round already called, one that's over, or a group whose ping is off", () => {
    expect(groups.ringFor(round("r-2", { called: true }), now)).toBe(false);
    expect(groups.ringFor(round("r-3", { endsAt: now - 1 }), now)).toBe(false);
    expect(groups.ringFor(round("r-4", { pings: false }), now)).toBe(false);
    expect(shown).toHaveLength(0);
  });

  it("stays quiet while the person is looking at that group", () => {
    front = true;
    path = "/groups/g-1";
    expect(groups.ringFor(round("r-5"), now)).toBe(true);
    expect(shown).toHaveLength(0);
    path = "/perps";
    expect(groups.ringFor(round("r-6"), now)).toBe(true);
    expect(shown).toHaveLength(1);
  });
});
