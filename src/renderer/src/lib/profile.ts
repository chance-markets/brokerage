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
}

export interface PublicProfile extends Identity {
  level: number;
  stats: { trades: number; volume: number; agents: number; messages: number };
}

export interface MyProfile extends PublicProfile {
  public: boolean;
  progress: number;
  invites: { code: string; used: boolean }[];
  /** A venue timed out. The last confirmed totals are still available. */
  pending: boolean;
}

export type Invitation = Pick<Identity, "avatar" | "nickname"> & { used: boolean };
export const usernameFormat = /^[a-z0-9_]{3,20}$/;
export const usernameHint = "3–20 letters, numbers or underscores.";
export const defaultIdentity: Identity = { nickname: "", username: "", avatar: null };
export const profilePath = (username: string) => "/@" + username;
export const invitePath = (code: string) => "/i/" + code;
