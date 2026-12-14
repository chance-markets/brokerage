import { profileRanks, rankProgress } from "./profile-ranks";

/** A badge has one current rank. A pin follows the badge through promotions. */
export const badgeLimit = 3;
export const achievements = {
  volume: {
    name: "Volume", unit: "USD",
    goals: [100, 1_000, 10_000, 100_000, 500_000, 2_000_000, 10_000_000, 50_000_000, 250_000_000, 1_000_000_000],
    detail: "Your lifetime trading volume in Spot, Perps and Predictions. Both buys and sells count.",
  },
  trader: {
    name: "Trader", unit: "trade", goals: [1, 10, 50, 250, 1_000, 2_500, 10_000, 25_000, 50_000, 100_000],
    detail: "Each completed Spot trade, Perps fill or Predictions trade counts once, regardless of size.",
  },
  versatile: {
    name: "Versatile", unit: "USD",
    goals: [100, 500, 2_500, 10_000, 25_000, 100_000, 250_000, 500_000, 1_000_000, 5_000_000],
    detail: "Reach the target in each of Spot, Perps and Predictions. The lowest total sets your rank.",
  },
  spot: {
    name: "Spot", unit: "USD",
    goals: [50, 500, 5_000, 25_000, 100_000, 500_000, 2_000_000, 10_000_000, 25_000_000, 100_000_000],
    detail: "Your Spot volume includes the amount paid on buys and received on sells across all networks.",
  },
  perps: {
    name: "Perps", unit: "USD",
    goals: [1_000, 10_000, 100_000, 500_000, 2_000_000, 10_000_000, 50_000_000, 100_000_000, 500_000_000, 1_000_000_000],
    detail: "Each Perps fill counts at its full trade value, including opens, reductions and closes.",
  },
  predictions: {
    name: "Predictions", unit: "USD",
    goals: [25, 250, 1_000, 5_000, 25_000, 100_000, 500_000, 1_000_000, 5_000_000, 10_000_000],
    detail: "Buys and sells of prediction shares count toward volume. Collecting winnings, splits and merges don’t count.",
  },
  stars: {
    name: "Stars", unit: "USD", goals: [5, 25, 100, 250, 500, 1_000, 2_500, 5_000, 10_000, 25_000],
    detail: "Your total paid for Stars packs. Free Stars, bonuses and fees don’t count.",
  },
  signature: {
    name: "Signature", unit: "profile detail", goals: [1, 2, 3],
    detail: "Your nickname, username and Puff each earn one rank.",
  },
  voice: {
    name: "Voice", unit: "message", goals: [1, 5, 10, 100, 500, 2_500, 10_000, 25_000, 50_000, 100_000],
    detail: "Send messages in chats, rooms or groups. Only your own messages count.",
  },
  veteran: {
    name: "Veteran", unit: "day", goals: [1, 3, 7, 30, 90, 180, 365, 730, 1_095, 1_825],
    detail: "Each full day since you joined Chance counts, even when you’re away.",
  },
  builder: {
    name: "Builder", unit: "agent", goals: [1, 2, 5, 10, 20, 35, 50, 75, 100, 200],
    detail: "Create agents or add them from the marketplace. The starter team doesn’t count.",
  },
  host: {
    name: "Host", unit: "room", goals: [1, 3, 10, 25, 50, 100, 200, 350, 600, 1_000],
    detail: "Send a message in a room with multiple agents. Each room counts once.",
  },
  connector: {
    name: "Connector", unit: "accepted invite", goals: [1, 2, 3],
    detail: "Earn a rank each time a friend joins Chance through one of your personal invitations.",
  },
  explorer: {
    name: "Explorer", unit: "market", goals: [1, 2, 3],
    detail: "Spot, Perps and Predictions each count once, after your first completed trade there.",
  },
  collector: {
    name: "Collector", unit: "rank", goals: [2, 3, 6, 12, 25, 40, 55, 70, 90, 105],
    detail: "Collect ranks across your other badges. Every promotion, including the first unlock, counts once.",
  },
};

export type BadgeId = keyof typeof achievements;
export const badgeIds = Object.keys(achievements) as BadgeId[];
export const isBadgeId = (id: unknown): id is BadgeId => typeof id === "string" && Object.hasOwn(achievements, id);

export const badgeGroups: { name: string; ids: BadgeId[] }[] = [
  { name: "Trading", ids: ["volume", "trader", "versatile", "spot", "perps", "predictions"] },
  { name: "Profile & team", ids: ["voice", "builder", "host", "veteran", "stars", "collector"] },
  { name: "Getting started", ids: ["signature", "explorer", "connector"] },
];

export interface Badge {
  id: BadgeId;
  /** Number of milestones earned on this badge. Zero means locked. */
  rank: number;
}

export interface Achievement extends Badge {
  /** Private lifetime count in the same units as the goals. */
  value: number;
}

export const rankName = (rank: number) => rank ? profileRanks[rank][0] : "Locked";
export const badgeLabel = ({ id, rank }: Badge) => achievements[id].name + " · " + rankName(rank);

// Never round progress up to an unearned milestone.
const full = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, roundingMode: "trunc" });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1, roundingMode: "trunc" });

export function badgeAmount(id: BadgeId, value: number, short = false): string {
  const usd = achievements[id].unit === "USD";
  if (usd && value > 0 && value < 0.01) return "<$0.01";
  return (usd ? "$" : "") + (usd && short && value >= 1_000 ? compact : full).format(value);
}

export function goalLabel(id: BadgeId, goal: number): string {
  const { unit } = achievements[id];
  if (unit === "USD") return badgeAmount(id, goal) + (id === "versatile" ? " each" : "");
  return badgeAmount(id, goal) + " " + unit + (goal === 1 ? "" : "s");
}

export function badgeTally({ id, rank, value }: Achievement, separator = " / "): string {
  const next = achievements[id].goals[rank];
  return (next ? badgeAmount(id, value) + separator : "") + goalLabel(id, next ?? value);
}

export function badgeProgress({ id, rank, value }: Achievement) {
  const { goals } = achievements[id];
  // An old award can sit above the current total after a milestone is raised.
  return Math.max(0, rankProgress(value, goals[rank - 1] ?? 0, goals[rank]));
}
