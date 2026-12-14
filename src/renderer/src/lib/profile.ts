import type { Achievement, Badge, BadgeId } from "./achievements";

/** Public fields are deliberately separate from account, invitation and progress data. */
export interface PuffAvatar {
  puff: number;
  mood: number;
  color: number;
  pattern: number;
  tilt: number;
  flip: boolean;
}

export interface Identity {
  nickname: string;
  username: string;
  avatar: PuffAvatar | null;
}

export interface ProfileSettings extends Identity {
  public: boolean;
  pinned?: BadgeId[];
}

export interface PublicProfile extends Identity {
  level: number;
  badges?: Badge[];
  stats: { trades: number; volume: number; agents: number; messages: number };
}

export interface MyProfile extends PublicProfile {
  public: boolean;
  progress: number;
  achievements: Achievement[];
  invites: { code: string; used: boolean }[];
  /** A venue timed out. The last confirmed totals are still available. */
  pending: boolean;
}

export type Invitation = Pick<Identity, "avatar" | "nickname"> & { used: boolean };
export const usernameFormat = /^[a-z0-9_]{3,20}$/;
export const usernameHints = {
  invalid: "3–20 letters, numbers or underscores.",
  reserved: "That username is reserved. Choose another one.",
  taken: "That username is taken.",
};

const reservedWords = [
  "chance", "chancecc", "chanceapp", "chancebrokerage", "chancemarkets", "chancebunker", "brokerage",
  "admin", "admins", "administrator", "administrators", "administration", "superadmin", "sysadmin",
  "root", "superuser", "webmaster", "owner", "founder", "ceo", "operator", "staff", "team", "official", "verified",
  "mod", "mods", "moderator", "moderators", "moderation", "support", "help", "helpdesk", "helpcenter", "techsupport",
  "customersupport", "customerservice", "customercare", "service", "agent", "contact", "security", "safety",
  "trustandsafety", "abuse", "fraud", "compliance", "kyc", "verification", "wallet", "payments", "billing", "legal",
  "system", "bot", "api", "auth", "status", "noreply", "notifications", "announcements", "username",
];
// Match only whole handles made up of reserved words, including numeric padding and common lookalikes.
const lookalikes: Record<string, string> = { a: "[a4]", e: "[e3]", i: "[i1]", o: "[o0]", s: "[s5]", t: "[t7]" };
const reservedWord = reservedWords.join("|").replace(/[a-z]/g, (letter) => lookalikes[letter] ?? letter);
const reservedUsername = new RegExp(`^\\d*(?:(?:${reservedWord})\\d*)+$`);

export function usernameIssue(username: string) {
  if (!usernameFormat.test(username)) return "invalid";
  return reservedUsername.test(username.replaceAll("_", "")) ? "reserved" : null;
}

export const defaultIdentity: Identity = { nickname: "", username: "", avatar: null };
export const badgeVersion = "2";
export const profileApi = "/api/profile?badges=" + badgeVersion;
export const publicProfileApi = (username: string) => "/api/profile/public/" + encodeURIComponent(username) + "?badges=" + badgeVersion;
export const profilePath = (username: string) => "/@" + username;
export const invitePath = (code: string) => "/i/" + code;
