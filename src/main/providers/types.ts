import type { ProviderId } from "@shared/contract";
import type { AiLimit } from "@shared/ipc";

/** One turn on the person's AI: their words in, the agent's reply out, Brokerage's tools reached through MCP. */
export interface TurnInput {
  /** The agent's own empty folder: no project files or rules come along. */
  cwd: string;
  /** The agent's whole instructions, from Brokerage. */
  system: string;
  prompt: string;
  /** The AI session to go on with, or null for a new one. */
  resume: string | null;
  model: string;
  effort: string;
  /** Brokerage's tools for this turn, served on this computer. */
  mcp: { url: string; token: string };
  /** Those tools' names: the only tools the agent may use. */
  tools: string[];
  /** An API key the person chose instead of the tool's own sign-in. */
  key: string | null;
  /** Pictures the owner put in with these words (data: addresses), for the tools that can see them. */
  pictures?: string[];
  signal: AbortSignal;
  /** The reply's words as they come. */
  onText(delta: string): void;
  onSession(id: string): void;
}

export interface TurnOutput {
  reply: string;
  error: string | null;
  session: string | null;
  /** The plan's limits, when the tool said them. */
  limit?: AiLimit | null;
}

export interface Provider {
  id: ProviderId;
  name: string;
  bin: string;
  /** What its API key is called, where one can stand in for the sign-in; null when it takes none. */
  keyName: string | null;
  /** It runs free models with no account. */
  free?: boolean;
  version(path: string): Promise<string | null>;
  /** null when it can't tell without trying a turn. */
  signedIn(path: string): Promise<boolean | null>;
  install(): Promise<{ ok: boolean; note: string | null }>;
  /** Its own sign-in. `progress` gets a device code to show, for tools that sign in with one. */
  signIn(path: string, open: (url: string) => void, progress?: (p: { code: string | null; url: string | null }) => void): Promise<{ ok: boolean; note: string | null }>;
  models(path: string): Promise<{ models: { id: string; name: string }[]; efforts: string[] }>;
  turn(path: string, input: TurnInput): Promise<TurnOutput>;
}
