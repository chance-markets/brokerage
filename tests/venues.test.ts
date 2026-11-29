import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

import { readVenues, orderOf, serves, BROKERAGE } from "../src/shared/harness/venues";
import { venueText } from "../src/main/local/guide";

describe("where an agent trades", () => {
  it("reads only known kinds, distinct ids, six at most", () => {
    expect(readVenues({ perps: ["c1", "brokerage", "c1"], other: ["x"] })).toEqual({ perps: ["c1", "brokerage"] });
    expect(readVenues({ spot: "c1" })).toBeNull();
    expect(readVenues({ stocks: ["a", "b", "c", "d", "e", "f", "g"] })?.stocks).toHaveLength(6);
  });

  it("falls back to Brokerage's own app, and knows what services trade", () => {
    expect(orderOf(undefined, "perps")).toEqual([BROKERAGE]);
    expect(serves("coinbase", "perps")).toBe(true);
    expect(serves("coingecko", "spot")).toBe(false);
    expect(serves(null, "predictions")).toBe(true);
  });

  it("writes the order with this computer's connectors named", () => {
    const text = venueText({ perps: ["c1", "brokerage"] }, [{ id: "c1", name: "Coinbase" }], "pc_");
    expect(text).toContain("Perps: Coinbase (its pc_ tools), then Brokerage Perps");
    expect(text).toContain("Spot: Brokerage Spot");
    expect(venueText(undefined, [], "pc_")).toBe("");
  });
});
