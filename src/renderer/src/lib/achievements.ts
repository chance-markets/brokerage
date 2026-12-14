import { profileRanks, rankProgress } from "./profile-ranks";

/** A badge has one current rank. A pin follows the badge through promotions. */
export const badgeLimit = 3;
export const achievements = {
  signature: {
    name: "Signature", unit: "profile detail", goals: [1, 2, 3],
    detail: "Earn one rank for each detail on your profile — your nickname, username and Puff.",
  },
  voice: {
    name: "Voice", unit: "message", goals: [1, 5, 10, 50, 100, 250, 500, 1_000, 2_500, 5_000],
    detail: "Send messages in chats, rooms or groups. Only your own messages count.",
  },
  veteran: {
    name: "Veteran", unit: "day", goals: [1, 3, 7, 30, 90, 180, 365, 730, 1_095, 1_825],
    detail: "Each full day since you joined Chance counts, even when you’re away.",
  },
  builder: {
    name: "Builder", unit: "agent", goals: [1, 2, 3, 4, 5, 7, 10, 12, 15, 20],
    detail: "Create agents or add them from the marketplace. The starter team doesn’t count.",
  },
  host: {
    name: "Host", unit: "room", goals: [1, 2, 3, 4, 5, 10, 15, 25, 50, 100],
    detail: "Send a message in a room with multiple agents. Each room counts once.",
  },
  connector: {
    name: "Connector", unit: "accepted invite", goals: [1, 2, 3],
    detail: "Earn a rank each time a friend joins Chance through one of your personal invitations.",
  },
  trader: {
    name: "Trader", unit: "trade", goals: [1, 2, 5, 10, 25, 50, 100, 250, 500, 1_000],
    detail: "Completed Spot, Perps and Predictions trades count, regardless of size.",
  },
  explorer: {
    name: "Explorer", unit: "market", goals: [1, 2, 3],
    detail: "Spot, Perps and Predictions each count once, after your first completed trade there.",
  },
  collector: {
    name: "Collector", unit: "rank", goals: [2, 3, 6, 10, 15, 20, 25, 30, 36, 45],
    detail: "Collect ranks across your other badges. Every promotion, including the first unlock, counts once.",
  },
};

export type BadgeId = keyof typeof achievements;
export const badgeIds = Object.keys(achievements) as BadgeId[];
export const isBadgeId = (id: unknown): id is BadgeId => typeof id === "string" && Object.hasOwn(achievements, id);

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

export function goalLabel(id: BadgeId, goal: number): string {
  const { unit } = achievements[id];
  return goal.toLocaleString("en-US") + " " + unit + (goal === 1 ? "" : "s");
}

export function badgeProgress({ id, rank, value }: Achievement) {
  const { goals } = achievements[id];
  return rankProgress(value, goals[rank - 1] ?? 0, goals[rank]);
}
